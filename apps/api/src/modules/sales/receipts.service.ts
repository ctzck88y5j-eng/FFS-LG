import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, s2, todayIso } from '../../common/util';
import { config } from '../../config';
import { type Database, InjectDb, type Tx, withTx } from '../../database/database.module';
import { customers, documents, documentSeries, receiptLines, receipts } from '../../database/schema';
import { buildAtcud, buildFullNumber } from './fiscal/atcud';
import { TreasuryService } from '../treasury/treasury.service';
import { FINAL_CONSUMER_TAX_ID, PAYMENT_METHODS } from './fiscal/document-types';

export interface IssueReceiptInput {
  customerId: string;
  seriesId?: string;
  date?: string;
  paymentMethod: string;
  /** Conta de tesouraria onde entra o valor (por omissão: caixa para numerário, banco para os restantes) */
  accountId?: string | null;
  notes?: string;
  lines: Array<{ documentId: string; amount: string }>;
}

@Injectable()
export class ReceiptsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly treasury: TreasuryService,
  ) {}

  list(companyId: string, f: { customerId?: string; from?: string; to?: string }) {
    const conds: SQL[] = [eq(receipts.companyId, companyId)];
    if (f.customerId) conds.push(eq(receipts.customerId, f.customerId));
    if (f.from) conds.push(gte(receipts.date, f.from));
    if (f.to) conds.push(lte(receipts.date, f.to));
    return this.db
      .select()
      .from(receipts)
      .where(and(...conds))
      .orderBy(desc(receipts.date), desc(receipts.systemEntryDate))
      .limit(1000);
  }

  async get(companyId: string, id: string, tx: Tx = this.db) {
    const [r] = await tx
      .select()
      .from(receipts)
      .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)));
    if (!r) throw notFound('Recibo');
    const lines = await tx
      .select({
        id: receiptLines.id,
        documentId: receiptLines.documentId,
        amount: receiptLines.amount,
        fullNumber: documents.fullNumber,
        date: documents.date,
        grossTotal: documents.grossTotal,
        documentType: documents.documentType,
      })
      .from(receiptLines)
      .innerJoin(documents, eq(documents.id, receiptLines.documentId))
      .where(eq(receiptLines.receiptId, id));
    return { ...r, lines };
  }

  /** Documentos em aberto do cliente (faturas/ND por pagar e créditos de NC por utilizar). */
  openDocuments(companyId: string, customerId: string) {
    return this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        documentType: documents.documentType,
        date: documents.date,
        dueDate: documents.dueDate,
        grossTotal: documents.grossTotal,
        openAmount: documents.openAmount,
      })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.customerId, customerId), eq(documents.status, 'N'), inArray(documents.documentType, ['FT', 'ND', 'NC'])))
      .orderBy(documents.date)
      .then((rows) => rows.filter((r) => !dec(r.openAmount).isZero()));
  }

  async issue(ctx: CompanyContext, user: AuthUser, input: IssueReceiptInput, outer?: Tx) {
    if (!input.lines?.length) throw bad('Selecione os documentos a liquidar');
    if (!PAYMENT_METHODS[input.paymentMethod]) throw bad('Meio de pagamento inválido');
    return withTx(this.db, outer, async (tx) => {
      const seriesCond = input.seriesId
        ? and(eq(documentSeries.id, input.seriesId), eq(documentSeries.companyId, ctx.companyId))
        : and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, 'RC'), eq(documentSeries.active, true));
      const [series] = await tx.select().from(documentSeries).where(seriesCond).orderBy(desc(documentSeries.isDefault)).limit(1).for('update');
      if (!series || series.documentType !== 'RC') throw bad('Não existe série de recibos ativa');
      if (!series.active) throw bad(`A série ${series.code} está inativa ou finalizada`);
      if (!series.validationCode && config.fiscalStrict) throw bad(`A série ${series.code} não tem código de validação AT`);

      const today = todayIso();
      const date = input.date || today;
      if (date > today) throw bad('A data do recibo não pode ser futura');
      if (series.lastDate && date < series.lastDate) throw bad(`A data não pode ser anterior à do último recibo da série (${series.lastDate})`);

      const [customer] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, input.customerId)));
      if (!customer) throw notFound('Cliente');

      const ids = input.lines.map((l) => l.documentId);
      if (new Set(ids).size !== ids.length) throw bad('Documento repetido no recibo');
      const docs = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), inArray(documents.id, ids)))
        .for('update');
      const docMap = new Map(docs.map((d) => [d.id, d]));
      let total = new Decimal(0);
      const prepared = input.lines.map((l) => {
        const d = docMap.get(l.documentId);
        if (!d) throw notFound('Documento');
        if (d.customerId !== customer.id) throw bad(`${d.fullNumber} é de outro cliente`);
        if (d.status !== 'N') throw bad(`${d.fullNumber} está anulado`);
        const open = dec(d.openAmount);
        let amount = dec(l.amount);
        if (d.documentType === 'NC') {
          // crédito: valor negativo, limitado ao crédito disponível
          amount = amount.abs().neg();
          if (amount.lt(open)) throw bad(`${d.fullNumber}: crédito disponível ${open.abs().toFixed(2)} €`);
        } else {
          if (amount.lte(0)) throw bad(`${d.fullNumber}: valor inválido`);
          if (amount.gt(open)) throw bad(`${d.fullNumber}: valor superior ao pendente (${open.toFixed(2)} €)`);
        }
        total = total.plus(amount);
        return { d, amount };
      });
      if (total.lte(0)) throw bad('O total do recibo tem de ser positivo');

      const number = series.nextNumber;
      const fullNumber = buildFullNumber('RC', series.code, number);
      let systemEntryDate = new Date(Math.floor(Date.now() / 1000) * 1000);
      if (series.lastSystemEntry && systemEntryDate < series.lastSystemEntry) systemEntryDate = new Date(series.lastSystemEntry.getTime() + 1000);

      const [r] = await tx
        .insert(receipts)
        .values({
          companyId: ctx.companyId,
          seriesId: series.id,
          number,
          fullNumber,
          atcud: buildAtcud(series.validationCode ?? '0', number),
          date,
          systemEntryDate,
          customerId: customer.id,
          customerName: customer.name,
          customerTaxId: customer.taxId || FINAL_CONSUMER_TAX_ID,
          paymentMethod: input.paymentMethod,
          amount: s2(total),
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      await tx.insert(receiptLines).values(prepared.map((p) => ({ receiptId: r.id, documentId: p.d.id, amount: s2(p.amount) })));
      for (const p of prepared) {
        await tx
          .update(documents)
          .set({ openAmount: s2(dec(p.d.openAmount).minus(p.amount)) })
          .where(eq(documents.id, p.d.id));
      }
      await tx
        .update(documentSeries)
        .set({ nextNumber: number + 1, lastDate: date, lastSystemEntry: systemEntryDate })
        .where(eq(documentSeries.id, series.id));
      await this.treasury.record(tx, {
        companyId: ctx.companyId,
        date,
        amount: total,
        description: `${fullNumber} · ${customer.name}`,
        paymentMethod: input.paymentMethod,
        accountId: input.accountId,
        originType: 'RECEIPT',
        originId: r.id,
        reference: fullNumber,
        category: 'Recebimento de clientes',
        userId: user.id,
      });
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'ISSUE', entity: 'receipt', entityId: r.id, data: { fullNumber, amount: s2(total) } }, tx);
      return this.get(ctx.companyId, r.id, tx);
    });
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string, reason: string, outer?: Tx) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return withTx(this.db, outer, async (tx) => {
      const [r] = await tx
        .select()
        .from(receipts)
        .where(and(eq(receipts.companyId, ctx.companyId), eq(receipts.id, id)))
        .for('update');
      if (!r) throw notFound('Recibo');
      if (r.status === 'A') throw bad('O recibo já está anulado');
      const lines = await tx.select().from(receiptLines).where(eq(receiptLines.receiptId, id));
      for (const l of lines) {
        const [d] = await tx.select().from(documents).where(eq(documents.id, l.documentId)).for('update');
        await tx
          .update(documents)
          .set({ openAmount: s2(dec(d.openAmount).plus(l.amount)) })
          .where(eq(documents.id, d.id));
      }
      await this.treasury.reverse(tx, ctx.companyId, 'RECEIPT', id, user.id);
      await tx
        .update(receipts)
        .set({ status: 'A', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date() })
        .where(eq(receipts.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'receipt', entityId: id, data: { reason } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }
}
