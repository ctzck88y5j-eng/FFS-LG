import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, likePattern, s2, s4, s6, todayIso } from '../../common/util';
import { config } from '../../config';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import {
  companies,
  customers,
  documentLines,
  documents,
  documentSeries,
  exemptionReasons,
  products,
  receiptLines,
  receipts,
  taxRates,
} from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { buildAtcud, buildFullNumber } from './fiscal/atcud';
import { DOCUMENT_TYPES, type DocumentType, FINAL_CONSUMER_TAX_ID, FS_LIMIT, PAYMENT_METHODS } from './fiscal/document-types';
import { buildQrCodeString } from './fiscal/qrcode';
import { buildHashMessage, hashExcerpt } from './fiscal/signature';
import { computeTotals } from './fiscal/totals';
import { SigningService } from './signing.service';

export interface IssueLineInput {
  productId: string;
  description?: string;
  quantity: string;
  unitPrice?: string;
  discountPct?: string;
  taxRateId?: string;
  exemptionCode?: string;
  originLineId?: string;
}

export interface IssueDocumentInput {
  documentType: DocumentType;
  seriesId?: string;
  customerId: string;
  date?: string;
  dueDate?: string;
  salespersonId?: string | null;
  warehouseId?: string | null;
  originDocumentId?: string | null;
  reason?: string;
  paymentMethod?: string;
  notes?: string;
  /** NC: devolve as quantidades ao stock (devolução de mercadoria). Por omissão: sim. */
  returnToStock?: boolean;
  lines: IssueLineInput[];
}

export interface DocumentFilters {
  type?: string;
  customerId?: string;
  status?: string;
  from?: string;
  to?: string;
  q?: string;
  open?: boolean;
  salespersonId?: string;
  limit?: number;
}

@Injectable()
export class DocumentsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly signing: SigningService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  // ───────────────────────── consultas ─────────────────────────

  list(companyId: string, f: DocumentFilters) {
    const conds: SQL[] = [eq(documents.companyId, companyId)];
    if (f.type) conds.push(inArray(documents.documentType, f.type.split(',')));
    if (f.customerId) conds.push(eq(documents.customerId, f.customerId));
    if (f.status) conds.push(eq(documents.status, f.status));
    if (f.from) conds.push(gte(documents.date, f.from));
    if (f.to) conds.push(lte(documents.date, f.to));
    if (f.salespersonId) conds.push(eq(documents.salespersonId, f.salespersonId));
    if (f.open) conds.push(ne(documents.openAmount, '0'), eq(documents.status, 'N'));
    if (f.q) {
      const p = likePattern(f.q);
      conds.push(or(ilike(documents.fullNumber, p), ilike(documents.customerName, p), ilike(documents.customerTaxId, p))!);
    }
    return this.db
      .select()
      .from(documents)
      .where(and(...conds))
      .orderBy(desc(documents.date), desc(documents.systemEntryDate))
      .limit(Math.min(f.limit ?? 500, 5000));
  }

  async get(companyId: string, id: string, tx: Tx = this.db) {
    const [d] = await tx.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.id, id)));
    if (!d) throw notFound('Documento');
    const lines = await tx.select().from(documentLines).where(eq(documentLines.documentId, id)).orderBy(documentLines.lineNumber);
    let origin: { id: string; fullNumber: string; date: string } | null = null;
    if (d.originDocumentId) {
      const [o] = await tx.select({ id: documents.id, fullNumber: documents.fullNumber, date: documents.date }).from(documents).where(eq(documents.id, d.originDocumentId));
      origin = o ?? null;
    }
    const related = await tx
      .select({ id: documents.id, fullNumber: documents.fullNumber, documentType: documents.documentType, date: documents.date, grossTotal: documents.grossTotal, status: documents.status })
      .from(documents)
      .where(eq(documents.originDocumentId, id));
    const payments = await tx
      .select({ id: receipts.id, fullNumber: receipts.fullNumber, date: receipts.date, amount: receiptLines.amount, status: receipts.status })
      .from(receiptLines)
      .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
      .where(eq(receiptLines.documentId, id));
    return { ...d, lines, origin, related, payments };
  }

  // ───────────────────────── emissão ─────────────────────────

  async issue(ctx: CompanyContext, user: AuthUser, input: IssueDocumentInput) {
    const info = DOCUMENT_TYPES[input.documentType];
    if (!info) throw bad('Tipo de documento inválido');
    if (!input.lines?.length) throw bad('O documento tem de ter pelo menos uma linha');

    return this.db.transaction(async (tx) => {
      const [company] = await tx.select().from(companies).where(eq(companies.id, ctx.companyId));

      // Série (bloqueada para numeração sequencial e encadeamento do hash)
      const seriesCond = input.seriesId
        ? and(eq(documentSeries.id, input.seriesId), eq(documentSeries.companyId, ctx.companyId))
        : and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, input.documentType), eq(documentSeries.active, true));
      const [series] = await tx.select().from(documentSeries).where(seriesCond).orderBy(desc(documentSeries.isDefault)).limit(1).for('update');
      if (!series) throw bad(`Não existe série ativa para ${info.name}`);
      if (series.documentType !== input.documentType) throw bad('A série não corresponde ao tipo de documento');
      if (!series.active) throw bad('Série inativa');
      if (!series.validationCode && config.fiscalStrict) throw bad(`A série ${series.code} não tem código de validação AT (ATCUD). Comunique a série à AT.`);

      // Data
      const today = todayIso();
      const date = input.date || today;
      if (date > today) throw bad('A data do documento não pode ser futura');
      if (series.lastDate && date < series.lastDate) throw bad(`A data não pode ser anterior à do último documento da série (${series.lastDate})`);

      // Cliente
      const [customer] = await tx.select().from(customers).where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, input.customerId)));
      if (!customer) throw notFound('Cliente');
      if (!customer.active) throw bad('Cliente inativo');

      // Documento de origem
      let origin: typeof documents.$inferSelect | undefined;
      if (input.originDocumentId) {
        [origin] = await tx.select().from(documents).where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, input.originDocumentId))).for('update');
        if (!origin) throw notFound('Documento de origem');
        if (origin.status !== 'N') throw bad(`O documento de origem ${origin.fullNumber} não está em estado normal`);
        if (origin.customerId !== customer.id) throw bad('O documento de origem é de outro cliente');
        if (input.documentType === 'NC' && !['FT', 'FS', 'FR', 'ND'].includes(origin.documentType)) throw bad('A nota de crédito tem de referir uma fatura');
        if (input.documentType === 'ND' && !['FT', 'FS', 'FR'].includes(origin.documentType)) throw bad('A nota de débito tem de referir uma fatura');
        if (['FT', 'FS', 'FR'].includes(input.documentType) && !['OR', 'NE'].includes(origin.documentType)) throw bad('Só orçamentos e encomendas podem ser convertidos em fatura');
        if (['OR', 'NE'].includes(input.documentType) && origin.documentType !== 'OR') throw bad('Só orçamentos podem ser convertidos em encomenda');
      }
      if (info.requiresOrigin && !origin) throw bad(`${info.name} exige o documento de origem`);
      if ((input.documentType === 'NC' || input.documentType === 'ND') && !input.reason?.trim()) throw bad('Indique o motivo da emissão');

      // Pagamento (documentos já pagos)
      let paymentMethod: string | null = null;
      if (info.paid) {
        paymentMethod = input.paymentMethod || 'NU';
        if (!PAYMENT_METHODS[paymentMethod]) throw bad('Meio de pagamento inválido');
      }

      // Linhas
      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const prodRows = await tx.select().from(products).where(and(eq(products.companyId, ctx.companyId), inArray(products.id, productIds)));
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      const rates = await tx.select().from(taxRates).where(eq(taxRates.companyId, ctx.companyId));
      const rateMap = new Map(rates.map((r) => [r.id, r]));
      const exemptions = new Map((await tx.select().from(exemptionReasons)).map((e) => [e.code, e]));

      const prepared = input.lines.map((l, i) => {
        const p = prodMap.get(l.productId);
        if (!p) throw bad(`Linha ${i + 1}: artigo inexistente`);
        const qty = dec(l.quantity);
        if (qty.lte(0)) throw bad(`Linha ${i + 1}: quantidade tem de ser positiva`);
        const unitPrice = dec(l.unitPrice ?? p.price);
        if (unitPrice.lt(0)) throw bad(`Linha ${i + 1}: preço não pode ser negativo`);
        const discountPct = dec(l.discountPct ?? customer.defaultDiscountPct);
        if (discountPct.lt(0) || discountPct.gt(100)) throw bad(`Linha ${i + 1}: desconto inválido`);
        const rate = rateMap.get(l.taxRateId ?? p.taxRateId ?? '');
        if (!rate) throw bad(`Linha ${i + 1}: artigo ${p.code} sem taxa de IVA`);
        let exemptionCode: string | null = null;
        let exemptionReason: string | null = null;
        if (rate.code === 'ISE' || rate.code === 'OUT' || dec(rate.percentage).isZero()) {
          exemptionCode = l.exemptionCode ?? p.exemptionCode ?? null;
          const ex = exemptionCode ? exemptions.get(exemptionCode) : undefined;
          if (!ex) throw bad(`Linha ${i + 1}: falta o motivo de isenção de IVA`);
          exemptionReason = `${ex.description} (${ex.legalReference})`.slice(0, 200);
        }
        return { product: p, qty, unitPrice, discountPct, rate, exemptionCode, exemptionReason, description: (l.description || p.description).slice(0, 200), originLineId: l.originLineId ?? null };
      });

      const totals = computeTotals(
        prepared.map((l) => ({ quantity: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, taxPercentage: l.rate.percentage, taxCode: l.rate.code, taxRegion: l.rate.region })),
      );
      if (totals.grossTotal.lt(0)) throw bad('Total negativo');

      if (input.documentType === 'FS' && totals.grossTotal.gt(FS_LIMIT)) throw bad(`Fatura simplificada limitada a ${FS_LIMIT} €`);

      // Nota de crédito: não pode exceder o valor por creditar do documento de origem
      let creditApplied = new Decimal(0);
      if (input.documentType === 'NC' && origin) {
        const [{ credited }] = await tx
          .select({ credited: sql<string>`coalesce(sum(${documents.grossTotal}), 0)` })
          .from(documents)
          .where(and(eq(documents.originDocumentId, origin.id), eq(documents.documentType, 'NC'), eq(documents.status, 'N')));
        const available = dec(origin.grossTotal).minus(dec(credited));
        if (totals.grossTotal.gt(available)) throw bad(`O crédito excede o valor disponível do documento de origem (${available.toFixed(2)} €)`);
        creditApplied = Decimal.min(totals.grossTotal, Decimal.max(dec(origin.openAmount), 0));
      }

      // Numeração, ATCUD e assinatura
      const number = series.nextNumber;
      const fullNumber = buildFullNumber(input.documentType, series.code, number);
      const atcud = buildAtcud(series.validationCode ?? '0', number);
      let systemEntryDate = new Date(Math.floor(Date.now() / 1000) * 1000);
      if (series.lastSystemEntry && systemEntryDate < series.lastSystemEntry) systemEntryDate = new Date(series.lastSystemEntry.getTime() + 1000);
      const grossStr = s2(totals.grossTotal);
      const hash = this.signing.sign(buildHashMessage({ date, systemEntryDate, fullNumber, grossTotal: grossStr, previousHash: series.lastHash }));
      const qrCode = buildQrCodeString({
        issuerTaxId: company.taxId,
        customerTaxId: customer.taxId || FINAL_CONSUMER_TAX_ID,
        customerCountry: customer.country,
        documentType: input.documentType,
        status: 'N',
        date,
        fullNumber,
        atcud,
        taxes: totals.taxes,
        taxTotal: totals.taxTotal,
        grossTotal: totals.grossTotal,
        hashExcerpt: hashExcerpt(hash),
        certificateNumber: config.software.certificateNumber,
      });

      const warehouseId = info.stockEffect !== 0 ? (input.warehouseId ?? (await this.inventory.defaultWarehouse(ctx.companyId, tx)).id) : (input.warehouseId ?? null);
      const dueDate = info.receivable ? input.dueDate || addDays(date, customer.paymentTermsDays) : null;
      const openAmount = info.receivable ? totals.grossTotal : input.documentType === 'NC' ? totals.grossTotal.minus(creditApplied).neg() : new Decimal(0);

      const [doc] = await tx
        .insert(documents)
        .values({
          companyId: ctx.companyId,
          seriesId: series.id,
          documentType: input.documentType,
          number,
          fullNumber,
          atcud,
          status: 'N',
          date,
          dueDate,
          systemEntryDate,
          customerId: customer.id,
          customerName: customer.name,
          customerTaxId: customer.taxId || FINAL_CONSUMER_TAX_ID,
          customerAddress: customer.address,
          customerPostalCode: customer.postalCode,
          customerCity: customer.city,
          customerCountry: customer.country,
          salespersonId: input.salespersonId ?? customer.salespersonId ?? ctx.salespersonId ?? null,
          warehouseId,
          originDocumentId: origin?.id ?? null,
          reason: input.reason?.trim() ?? '',
          paymentMethod,
          netTotal: s2(totals.netTotal),
          taxTotal: s2(totals.taxTotal),
          grossTotal: grossStr,
          discountTotal: s2(totals.discountTotal),
          openAmount: s2(openAmount),
          hash,
          hashControl: this.signing.keyVersion,
          qrCode,
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();

      await tx.insert(documentLines).values(
        prepared.map((l, i) => ({
          documentId: doc.id,
          lineNumber: i + 1,
          productId: l.product.id,
          productCode: l.product.code,
          description: l.description,
          quantity: s4(l.qty),
          unit: l.product.unit,
          unitPrice: s6(l.unitPrice),
          discountPct: s2(l.discountPct),
          grossAmount: s2(totals.lines[i].grossAmount),
          discountAmount: s2(totals.lines[i].discountAmount),
          netAmount: s2(totals.lines[i].netAmount),
          taxCode: l.rate.code,
          taxRegion: l.rate.region,
          taxPercentage: l.rate.percentage,
          taxAmount: s2(totals.lines[i].taxAmount),
          exemptionCode: l.exemptionCode,
          exemptionReason: l.exemptionReason,
          originLineId: l.originLineId,
        })),
      );

      await tx
        .update(documentSeries)
        .set({ nextNumber: number + 1, lastHash: hash, lastDate: date, lastSystemEntry: systemEntryDate })
        .where(eq(documentSeries.id, series.id));

      // Efeitos no documento de origem
      if (origin) {
        if (input.documentType === 'NC' && creditApplied.gt(0)) {
          await tx.update(documents).set({ openAmount: s2(dec(origin.openAmount).minus(creditApplied)) }).where(eq(documents.id, origin.id));
        }
        if (['OR', 'NE'].includes(origin.documentType)) {
          await tx.update(documents).set({ status: 'F' }).where(eq(documents.id, origin.id));
        }
      }

      // Stock
      const stockSign = input.documentType === 'NC' && input.returnToStock === false ? 0 : info.stockEffect;
      if (stockSign !== 0 && warehouseId) {
        for (const l of prepared) {
          if (!l.product.trackStock) continue;
          await this.inventory.applyMovement(tx, {
            companyId: ctx.companyId,
            productId: l.product.id,
            warehouseId,
            date,
            type: stockSign < 0 ? 'SALE' : 'RETURN',
            quantity: l.qty.mul(stockSign),
            documentId: doc.id,
            reference: fullNumber,
            userId: user.id,
          });
        }
      }

      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'ISSUE', entity: 'document', entityId: doc.id, data: { fullNumber, grossTotal: grossStr } }, tx);
      return this.get(ctx.companyId, doc.id, tx);
    });
  }

  // ───────────────────────── anulação ─────────────────────────

  async cancel(ctx: CompanyContext, user: AuthUser, id: string, reason: string) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(documents).where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id))).for('update');
      if (!d) throw notFound('Documento');
      if (d.status === 'A') throw bad('O documento já está anulado');
      if (d.status === 'F') throw bad('Documento já faturado: anule primeiro a fatura');

      const [{ n: related }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(documents)
        .where(and(eq(documents.originDocumentId, id), ne(documents.status, 'A')));
      if (related > 0) throw bad('Existem documentos que referem este documento (ex.: notas de crédito). Anule-os primeiro.');

      const [{ n: paid }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(receiptLines)
        .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
        .where(and(eq(receiptLines.documentId, id), eq(receipts.status, 'N')));
      if (paid > 0) throw bad('O documento tem recibos emitidos. Anule primeiro os recibos.');

      // Nota de crédito anulada: repõe o valor em dívida do documento de origem
      if (d.documentType === 'NC' && d.originDocumentId) {
        const applied = dec(d.grossTotal).plus(dec(d.openAmount)); // openAmount da NC é ≤ 0
        if (applied.gt(0)) {
          await tx
            .update(documents)
            .set({ openAmount: sql`${documents.openAmount} + ${s2(applied)}::numeric` })
            .where(eq(documents.id, d.originDocumentId));
        }
      }
      // Fatura de orçamento/encomenda anulada: origem volta a estado normal
      if (d.originDocumentId && ['FT', 'FS', 'FR', 'NE'].includes(d.documentType)) {
        await tx
          .update(documents)
          .set({ status: 'N' })
          .where(and(eq(documents.id, d.originDocumentId), eq(documents.status, 'F')));
      }

      await this.inventory.reverseDocument(tx, ctx.companyId, id, d.fullNumber, user.id);

      await tx
        .update(documents)
        .set({ status: 'A', openAmount: '0', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date(), cancelledBy: user.id })
        .where(eq(documents.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'document', entityId: id, data: { fullNumber: d.fullNumber, reason } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }

  /** Dados para criar um documento a partir de outro (converter orçamento, creditar fatura, duplicar). */
  async template(companyId: string, id: string, targetType: DocumentType) {
    const d = await this.get(companyId, id);
    const isCredit = targetType === 'NC';
    const creditedByLine = new Map<string, Decimal>();
    if (isCredit) {
      const rows = await this.db
        .select({ originLineId: documentLines.originLineId, q: sql<string>`sum(${documentLines.quantity})` })
        .from(documentLines)
        .innerJoin(documents, eq(documents.id, documentLines.documentId))
        .where(and(eq(documents.originDocumentId, id), eq(documents.status, 'N'), eq(documents.documentType, 'NC')))
        .groupBy(documentLines.originLineId);
      rows.forEach((r) => r.originLineId && creditedByLine.set(r.originLineId, dec(r.q)));
    }
    return {
      documentType: targetType,
      customerId: d.customerId,
      originDocumentId:
        (['NC', 'ND'].includes(targetType) && ['FT', 'FS', 'FR', 'ND'].includes(d.documentType)) ||
        (['FT', 'FS', 'FR', 'NE'].includes(targetType) && ['OR', 'NE'].includes(d.documentType) && d.documentType !== targetType)
          ? d.id
          : null,
      salespersonId: d.salespersonId,
      warehouseId: d.warehouseId,
      lines: d.lines
        .map((l) => ({
          productId: l.productId,
          description: l.description,
          quantity: isCredit ? dec(l.quantity).minus(creditedByLine.get(l.id) ?? 0).toString() : l.quantity,
          unitPrice: l.unitPrice,
          discountPct: l.discountPct,
          exemptionCode: l.exemptionCode,
          originLineId: isCredit ? l.id : null,
        }))
        .filter((l) => dec(l.quantity).gt(0)),
    };
  }

  /** Conta corrente do cliente (documentos e recibos por ordem cronológica, com saldo). */
  async customerStatement(companyId: string, customerId: string, from?: string, to?: string) {
    const docConds: SQL[] = [eq(documents.companyId, companyId), eq(documents.customerId, customerId), eq(documents.status, 'N') as SQL, inArray(documents.documentType, ['FT', 'ND', 'NC', 'FR', 'FS'])];
    const rcConds: SQL[] = [eq(receipts.companyId, companyId), eq(receipts.customerId, customerId), eq(receipts.status, 'N')];
    const docs = await this.db
      .select({ id: documents.id, date: documents.date, fullNumber: documents.fullNumber, type: documents.documentType, gross: documents.grossTotal, due: documents.dueDate, open: documents.openAmount, entry: documents.systemEntryDate })
      .from(documents)
      .where(and(...docConds));
    const rcs = await this.db
      .select({ id: receipts.id, date: receipts.date, fullNumber: receipts.fullNumber, amount: receipts.amount, entry: receipts.systemEntryDate })
      .from(receipts)
      .where(and(...rcConds));
    type Mov = { id: string; date: string; fullNumber: string; type: string; debit: string; credit: string; dueDate: string | null; openAmount: string | null; entry: Date };
    const movs: Mov[] = [];
    for (const d of docs) {
      const g = dec(d.gross);
      if (d.type === 'FT' || d.type === 'ND') movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: g.toFixed(2), credit: '0.00', dueDate: d.due, openAmount: d.open, entry: d.entry });
      else if (d.type === 'NC') movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: '0.00', credit: g.toFixed(2), dueDate: null, openAmount: d.open, entry: d.entry });
      else {
        // FR/FS: débito e crédito simultâneos (pago no ato)
        movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: g.toFixed(2), credit: g.toFixed(2), dueDate: null, openAmount: '0.00', entry: d.entry });
      }
    }
    for (const r of rcs) movs.push({ id: r.id, date: r.date, fullNumber: r.fullNumber, type: 'RC', debit: '0.00', credit: dec(r.amount).toFixed(2), dueDate: null, openAmount: null, entry: r.entry });
    movs.sort((a, b) => a.date.localeCompare(b.date) || a.entry.getTime() - b.entry.getTime());

    let balance = new Decimal(0);
    let opening = new Decimal(0);
    const out: Array<Omit<Mov, 'entry'> & { balance: string }> = [];
    for (const m of movs) {
      balance = balance.plus(m.debit).minus(m.credit);
      if (from && m.date < from) {
        opening = balance;
        continue;
      }
      if (to && m.date > to) continue;
      const { entry: _e, ...rest } = m;
      out.push({ ...rest, balance: balance.toFixed(2) });
    }
    const today = todayIso();
    const openDocs = docs.filter((d) => !dec(d.open).isZero());
    const overdue = openDocs.filter((d) => d.due && d.due < today && dec(d.open).gt(0)).reduce((s, d) => s.plus(d.open), new Decimal(0));
    return { openingBalance: opening.toFixed(2), balance: balance.toFixed(2), overdue: overdue.toFixed(2), movements: out };
  }
}
