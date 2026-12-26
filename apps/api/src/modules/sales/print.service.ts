import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { notFound } from '../../common/errors';
import { PDFDocument } from 'pdf-lib';
import { AuditService } from '../../common/audit.service';
import { type Database, InjectDb } from '../../database/database.module';
import { documents, receipts } from '../../database/schema';
import { CompaniesService } from '../../core/companies';
import { DocumentsService } from './documents.service';
import { type DocExtras, PdfService } from './pdf.service';
import { ReceiptsService } from './receipts.service';
import { DEFAULT_COPIES, loadSalesSettings } from './sales-settings';

export const COPY_LABELS = ['Original', 'Duplicado', 'Triplicado', 'Quadruplicado'];
export const REPRINT = '2.ª via';

/**
 * Impressão dos documentos certificados: imprime as cópias definidas para cada tipo (Original, Duplicado, …)
 * e regista cada impressão. A primeira impressão é a original; qualquer reimpressão leva «2.ª via»
 * (Portaria n.º 363/2010 e Despacho n.º 8632/2014).
 */
@Injectable()
export class PrintService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly pdf: PdfService,
    private readonly docs: DocumentsService,
    private readonly receipts: ReceiptsService,
    private readonly companies: CompaniesService,
    private readonly audit: AuditService,
  ) {}

  async copiesFor(companyId: string, type: string) {
    const s = await loadSalesSettings(this.db, companyId);
    const n = Number((s.types[type] as { copies?: number } | undefined)?.copies ?? DEFAULT_COPIES[type] ?? 1);
    return Math.min(4, Math.max(1, n || 1));
  }

  /** copy = 1..4 imprime só essa cópia; sem copy imprime todas as cópias definidas para o tipo */
  private async labels(companyId: string, type: string, copy?: string) {
    const one = Number(copy);
    if (one >= 1 && one <= 4) return [COPY_LABELS[one - 1]];
    return COPY_LABELS.slice(0, await this.copiesFor(companyId, type));
  }

  private async merge(parts: Buffer[]) {
    if (parts.length === 1) return parts[0];
    const out = await PDFDocument.create();
    for (const b of parts) {
      const src = await PDFDocument.load(b);
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
    }
    return Buffer.from(await out.save());
  }

  /** Regista a impressão e diz se é reimpressão (2.ª via) */
  private async mark(kind: 'document' | 'receipt', id: string) {
    const t = kind === 'document' ? documents : receipts;
    const [r] = await this.db
      .update(t)
      .set({ printCount: sql`${t.printCount} + 1`, firstPrintedAt: sql`coalesce(${t.firstPrintedAt}, now())` })
      .where(eq(t.id, id))
      .returning({ n: t.printCount });
    return (r?.n ?? 1) > 1;
  }

  async document(companyId: string, userId: string | null, id: string, copy?: string) {
    const d = await this.docs.get(companyId, id);
    const company = await this.companies.get(companyId);
    const labels = await this.labels(companyId, d.documentType, copy);
    const reprint = (await this.mark('document', id)) && !(d as { imported?: boolean }).imported;
    const parts: Buffer[] = [];
    const extra = await this.docExtras(companyId, id);
    for (const l of labels) parts.push(await this.pdf.document(company, d, reprint ? `${l} · ${REPRINT}` : l, extra));
    await this.audit.log({ companyId, userId, action: 'PRINT', entity: 'document', entityId: id, data: { copies: labels, reprint } });
    return { buf: await this.merge(parts), doc: d };
  }

  /** Peso bruto dos artigos e conta bancária principal, para a impressão */
  private async docExtras(companyId: string, id: string): Promise<DocExtras> {
    const r = await this.db.execute(sql`
      select (select coalesce(sum(l.quantity * l.unit_factor * p.weight_kg), 0)::text from document_lines l join products p on p.id = l.product_id
                where l.document_id = ${id}) as "weightKg",
             (select json_build_object('name', a.name, 'iban', a.iban, 'swift', a.swift) from treasury_accounts a
                where a.company_id = ${companyId} and a.type = 'BANK' and a.active and a.iban <> '' order by a.is_default desc, a.code limit 1) as bank`);
    const row = (r.rows[0] ?? {}) as DocExtras;
    return { weightKg: row.weightKg ?? '0', bank: row.bank ?? null };
  }

  async receipt(companyId: string, userId: string | null, id: string, copy?: string) {
    const r = await this.receipts.get(companyId, id);
    const company = await this.companies.get(companyId);
    const labels = await this.labels(companyId, 'RC', copy);
    const reprint = await this.mark('receipt', id);
    const parts: Buffer[] = [];
    for (const l of labels) parts.push(await this.pdf.receipt(company, r, reprint ? `${l} · ${REPRINT}` : l));
    await this.audit.log({ companyId, userId, action: 'PRINT', entity: 'receipt', entityId: id, data: { copies: labels, reprint } });
    return { buf: await this.merge(parts), doc: r };
  }

  /** Pré-visualização do layout de impressão com a última fatura da empresa (não conta como impressão) */
  async sample(companyId: string, overrides: Record<string, unknown>) {
    const [last] = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), inArray(documents.documentType, ['FT', 'FR', 'FS']), eq(documents.status, 'N')))
      .orderBy(desc(documents.systemEntryDate))
      .limit(1);
    if (!last) throw notFound('Fatura para a pré-visualização (emita uma fatura primeiro)');
    const d = await this.docs.get(companyId, last.id);
    const company = await this.companies.get(companyId);
    const printSettings = { ...((company.printSettings ?? {}) as object), ...overrides };
    return this.pdf.document({ ...company, printSettings }, d, 'Pré-visualização');
  }

  /** Vários documentos num só PDF (ex.: faturas de uma lista de picking) */
  async many(companyId: string, userId: string | null, ids: string[]) {
    const parts: Buffer[] = [];
    for (const id of ids) parts.push((await this.document(companyId, userId, id)).buf);
    return this.merge(parts);
  }
}
