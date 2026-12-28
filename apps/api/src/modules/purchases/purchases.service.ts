import { assignAfterPurchase } from './supplier-partner';
import { checkInvoices } from './invoice-check';
import { createIssue } from './issues';
import { loadPurchaseSettings, userApprovalLimit } from './purchase-settings';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, likePattern, s2, s4, s6, todayIso } from '../../common/util';
import { lineUnit } from '../../common/units';
import { type Database, InjectDb, type Tx, withTx } from '../../database/database.module';
import {
  companies,
  products,
  purchaseDocuments,
  purchaseFiles,
  purchaseLines,
  supplierPaymentLines,
  supplierPayments,
  supplierProducts,
  suppliers,
  taxRates,
} from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { PAYMENT_METHODS } from '../sales/fiscal/document-types';
import { TreasuryService } from '../treasury/treasury.service';

export type PurchaseType = 'ECF' | 'VGR' | 'VFT' | 'VFR' | 'VND' | 'VNC' | 'VDF';

/** Tipos de compra. VFR e VND ficam gravados como VFT (série própria em `subtype`), para entrarem em todas as contas como faturas. */
export const PURCHASE_TYPES: Record<
  PurchaseType,
  { code: PurchaseType; name: string; stockEffect: -1 | 0 | 1; payable: boolean; dbType: string; subtype: string; origins: string[] }
> = {
  ECF: { code: 'ECF', name: 'Encomenda a fornecedor', stockEffect: 0, payable: false, dbType: 'ECF', subtype: '', origins: [] },
  VGR: { code: 'VGR', name: 'Receção de mercadoria', stockEffect: 1, payable: false, dbType: 'VGR', subtype: '', origins: ['ECF'] },
  VFT: { code: 'VFT', name: 'Fatura de fornecedor', stockEffect: 1, payable: true, dbType: 'VFT', subtype: '', origins: ['ECF', 'VGR'] },
  VFR: { code: 'VFR', name: 'Fatura-recibo de fornecedor', stockEffect: 1, payable: true, dbType: 'VFT', subtype: 'VFR', origins: ['ECF', 'VGR'] },
  VND: { code: 'VND', name: 'Nota de débito de fornecedor', stockEffect: 0, payable: true, dbType: 'VFT', subtype: 'VND', origins: ['VFT'] },
  VNC: { code: 'VNC', name: 'Nota de crédito de fornecedor', stockEffect: -1, payable: false, dbType: 'VNC', subtype: '', origins: ['VFT', 'VDF'] },
  VDF: { code: 'VDF', name: 'Devolução a fornecedor', stockEffect: -1, payable: false, dbType: 'VDF', subtype: '', origins: ['VFT', 'VGR'] },
};
/** Código visível do documento (VFR/VND em vez de VFT) */
export const docCode = (d: { documentType: string; subtype?: string | null }) => (d.subtype || d.documentType) as PurchaseType;

export interface PurchaseLineInput {
  productId: string;
  description?: string;
  quantity: string;
  /** Unidade da linha; por omissão a predefinida de compra do artigo (nas linhas com origem, a da origem) */
  unit?: string;
  unitCost?: string;
  discountPct?: string;
  taxPercentage?: string;
  /** IVA da linha como vem na fatura: aceite se diferir do calculado até 0,05 € ou 0,2 % (arredondamentos do fornecedor) */
  taxAmount?: string;
  originLineId?: string | null;
  /** Receção: quantidade indicada no documento de transporte; `quantity` é a recebida */
  documentQuantity?: string | null;
  differenceReason?: string;
  differenceNote?: string;
}

export const DIFFERENCE_REASONS = ['Partida', 'Em falta', 'A mais', 'Recusada', 'Outro'] as const;

export interface PurchaseInput {
  documentType: PurchaseType;
  supplierId: string;
  supplierReference?: string;
  date?: string;
  dueDate?: string;
  expectedDate?: string;
  warehouseId?: string | null;
  originId?: string | null;
  /** VNC: retira a mercadoria do stock (devolução). Por omissão: sim. */
  returnStock?: boolean;
  /** Devolução a fornecedor de mercadoria decidida na logística inversa (devolução de cliente / danificada) */
  wmsReturnId?: string;
  /** VFR: pagamento no ato */
  paymentMethod?: string;
  accountId?: string | null;
  notes?: string;
  lines: PurchaseLineInput[];
  /** Documento digitalizado (guia de transporte ou fatura) a guardar com o lançamento */
  file?: { name: string; mimeType: string; data: string } | null;
}

/** Totais de compra: líquido por linha arredondado a 2 casas; IVA por linha. */
export function purchaseTotals(
  lines: Array<{ quantity: Decimal.Value; unitCost: Decimal.Value; discountPct: Decimal.Value; taxPercentage: Decimal.Value; taxAmount?: Decimal.Value | null }>,
) {
  let net = new Decimal(0);
  let tax = new Decimal(0);
  let discount = new Decimal(0);
  const out = lines.map((l) => {
    const gross = dec(l.quantity).mul(l.unitCost);
    const lineNet = gross.mul(new Decimal(100).minus(l.discountPct)).div(100).toDecimalPlaces(2);
    let lineTax = lineNet.mul(l.taxPercentage).div(100).toDecimalPlaces(2);
    // IVA indicado na fatura (o fornecedor arredonda linha a linha): aceite com tolerância de 0,05 € ou 0,2 %
    if (
      l.taxAmount != null &&
      l.taxAmount !== '' &&
      dec(l.taxAmount)
        .minus(lineTax)
        .abs()
        .lte(Decimal.max(0.05, lineTax.abs().mul(0.002)))
    )
      lineTax = dec(l.taxAmount).toDecimalPlaces(2);
    net = net.plus(lineNet);
    tax = tax.plus(lineTax);
    discount = discount.plus(gross.toDecimalPlaces(2).minus(lineNet));
    return { netAmount: lineNet, taxAmount: lineTax };
  });
  return { lines: out, netTotal: net, taxTotal: tax, grossTotal: net.plus(tax), discountTotal: Decimal.max(discount, 0) };
}

@Injectable()
export class PurchasesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly treasury: TreasuryService,
    private readonly audit: AuditService,
  ) {}

  /** Numeração interna sequencial por tipo e ano (protegida por lock transacional). */
  private async nextNumber(tx: Tx, companyId: string, type: string, year: number, table: 'docs' | 'payments', subtype = '') {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:${type}${subtype}:${year}`}))`);
    if (table === 'payments') {
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${supplierPayments.number}), 0)::int` })
        .from(supplierPayments)
        .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.year, year)));
      return n + 1;
    }
    const [{ n }] = await tx
      .select({ n: sql<number>`coalesce(max(${purchaseDocuments.number}), 0)::int` })
      .from(purchaseDocuments)
      .where(and(eq(purchaseDocuments.companyId, companyId), eq(purchaseDocuments.documentType, type), eq(purchaseDocuments.subtype, subtype), eq(purchaseDocuments.year, year)));
    return n + 1;
  }

  list(companyId: string, f: { type?: string; supplierId?: string; status?: string; from?: string; to?: string; q?: string; open?: boolean }) {
    const conds: SQL[] = [eq(purchaseDocuments.companyId, companyId)];
    if (f.type) {
      const codes = f.type.split(',').filter((c) => PURCHASE_TYPES[c as PurchaseType]);
      // "VFT*" = todas as faturas (incluindo faturas-recibo e notas de débito)
      const all = f.type.split(',').includes('VFT*');
      conds.push(
        or(
          ...(all ? [eq(purchaseDocuments.documentType, 'VFT')] : []),
          ...codes.map((c) => {
            const t = PURCHASE_TYPES[c as PurchaseType];
            return and(eq(purchaseDocuments.documentType, t.dbType), eq(purchaseDocuments.subtype, t.subtype))!;
          }),
          sql`false`,
        )!,
      );
    }
    if (f.supplierId) conds.push(eq(purchaseDocuments.supplierId, f.supplierId));
    if (f.status) conds.push(eq(purchaseDocuments.status, f.status));
    if (f.from) conds.push(gte(purchaseDocuments.date, f.from));
    if (f.to) conds.push(lte(purchaseDocuments.date, f.to));
    if (f.open) conds.push(ne(purchaseDocuments.openAmount, '0'), eq(purchaseDocuments.status, 'N'));
    if (f.q) {
      const p = likePattern(f.q);
      conds.push(or(ilike(purchaseDocuments.fullNumber, p), ilike(purchaseDocuments.supplierName, p), ilike(purchaseDocuments.supplierReference, p))!);
    }
    return this.db
      .select()
      .from(purchaseDocuments)
      .where(and(...conds))
      .orderBy(desc(purchaseDocuments.date), desc(purchaseDocuments.createdAt))
      .limit(2000);
  }

  async get(companyId: string, id: string, tx: Tx = this.db) {
    const [d] = await tx
      .select()
      .from(purchaseDocuments)
      .where(and(eq(purchaseDocuments.companyId, companyId), eq(purchaseDocuments.id, id)));
    if (!d) throw notFound('Documento de compra');
    const lines = await tx.select().from(purchaseLines).where(eq(purchaseLines.documentId, id)).orderBy(purchaseLines.lineNumber);
    let origin: { id: string; fullNumber: string } | null = null;
    if (d.originId) {
      const [o] = await tx.select({ id: purchaseDocuments.id, fullNumber: purchaseDocuments.fullNumber }).from(purchaseDocuments).where(eq(purchaseDocuments.id, d.originId));
      origin = o ?? null;
    }
    const related = await tx
      .select({
        id: purchaseDocuments.id,
        fullNumber: purchaseDocuments.fullNumber,
        documentType: purchaseDocuments.documentType,
        subtype: purchaseDocuments.subtype,
        date: purchaseDocuments.date,
        grossTotal: purchaseDocuments.grossTotal,
        status: purchaseDocuments.status,
      })
      .from(purchaseDocuments)
      .where(eq(purchaseDocuments.originId, id));
    const payments = await tx
      .select({
        id: supplierPayments.id,
        fullNumber: supplierPayments.fullNumber,
        date: supplierPayments.date,
        amount: supplierPaymentLines.amount,
        status: supplierPayments.status,
      })
      .from(supplierPaymentLines)
      .innerJoin(supplierPayments, eq(supplierPayments.id, supplierPaymentLines.paymentId))
      .where(eq(supplierPaymentLines.documentId, id));
    const files = await tx
      .select({ id: purchaseFiles.id, name: purchaseFiles.name, mimeType: purchaseFiles.mimeType, size: purchaseFiles.size })
      .from(purchaseFiles)
      .where(eq(purchaseFiles.documentId, id));
    return { ...d, lines, origin, related, payments, files };
  }

  async file(companyId: string, fileId: string) {
    const [f] = await this.db
      .select()
      .from(purchaseFiles)
      .where(and(eq(purchaseFiles.companyId, companyId), eq(purchaseFiles.id, fileId)));
    if (!f) throw notFound('Ficheiro');
    return f;
  }

  /** Dados para criar um documento a partir de outro (encomenda → receção/fatura, receção → fatura, fatura → NC). */
  async returnHint(companyId: string, productId: string) {
    const r = await this.db.execute(sql`
      select coalesce(p.supplier_id, (select d.supplier_id from purchase_lines l join purchase_documents d on d.id = l.document_id
          where l.product_id = p.id and d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('VFT', 'VGR') order by d.date desc limit 1)) "supplierId",
        coalesce(t.percentage, 0) "taxPercentage"
      from products p left join tax_rates t on t.id = p.tax_rate_id where p.company_id = ${companyId} and p.id = ${productId}`);
    return r.rows[0] ?? { supplierId: null, taxPercentage: 0 };
  }

  /** Documentos do fornecedor com mercadoria que se pode devolver: faturas (e receções ainda por faturar), mais recentes primeiro */
  async returnable(companyId: string, supplierId: string, productId?: string) {
    if (productId && !/^[0-9a-f-]{36}$/i.test(productId)) throw bad('Artigo inválido');
    const r = await this.db.execute(sql`
      select d.id, d.full_number "fullNumber", coalesce(nullif(d.subtype, ''), d.document_type) "documentType", d.supplier_reference "supplierReference",
        d.date::text date, d.gross_total "grossTotal", d.status,
        l.id "lineId", l.unit_cost "unitCost", l.discount_pct "discountPct", l.tax_percentage "taxPercentage", l.quantity, l.unit
      from purchase_documents d
      ${productId ? sql`join lateral (select * from purchase_lines x where x.document_id = d.id and x.product_id = ${productId} order by x.line_number limit 1) l on true` : sql`left join lateral (select null::uuid id, null::numeric unit_cost, null::numeric discount_pct, null::numeric tax_percentage, null::numeric quantity, null::text unit) l on true`}
      where d.company_id = ${companyId} and d.supplier_id = ${supplierId} and d.status <> 'A'
        and (d.document_type = 'VFT' or (d.document_type = 'VGR' and d.status = 'N'))
      order by d.date desc, d.full_number desc limit 60`);
    return r.rows;
  }

  async template(companyId: string, id: string, target: PurchaseType) {
    if (!PURCHASE_TYPES[target]) throw bad('Tipo de documento inválido');
    const d = await this.get(companyId, id);
    const fromOrder = d.documentType === 'ECF';
    return {
      documentType: target,
      supplierId: d.supplierId,
      originId: d.id,
      warehouseId: d.warehouseId,
      lines: d.lines
        .map((l) => ({
          productId: l.productId,
          description: l.description,
          quantity: fromOrder ? Decimal.max(dec(l.quantity).minus(l.receivedQty), 0).toString() : l.quantity,
          unit: l.unit,
          unitCost: l.unitCost,
          discountPct: l.discountPct,
          taxPercentage: l.taxPercentage,
          originLineId: l.id,
        }))
        .filter((l) => dec(l.quantity).gt(0)),
    };
  }

  async issue(ctx: CompanyContext, user: AuthUser, input: PurchaseInput, outer?: Tx) {
    const info = PURCHASE_TYPES[input.documentType];
    if (!info) throw bad('Tipo de documento inválido');
    if (!input.lines?.length) throw bad('O documento tem de ter pelo menos uma linha');
    const date = input.date || todayIso();
    if (date > todayIso() && input.documentType !== 'ECF') throw bad('A data não pode ser futura');
    const isInvoice = info.dbType === 'VFT';
    if (isInvoice && !input.supplierReference?.trim()) throw bad(`Indique o número do documento do fornecedor (${info.name.toLowerCase()})`);
    if (input.documentType === 'VFR' && !input.paymentMethod) throw bad('Indique o meio de pagamento da fatura-recibo');

    return withTx(this.db, outer, async (tx) => {
      const settings = await loadPurchaseSettings(tx, ctx.companyId);
      if (settings.types[input.documentType] && !settings.types[input.documentType].enabled)
        throw bad(`O tipo de documento «${info.name}» está desativado nas configurações de compras`);
      if (settings.types[input.documentType]?.requireFile && !input.file?.data) throw bad(`Anexe o documento digitalizado (obrigatório para ${info.name.toLowerCase()})`);
      const [company] = await tx.select().from(companies).where(eq(companies.id, ctx.companyId));
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, input.supplierId)));
      if (!supplier) throw notFound('Fornecedor');
      if (!supplier.active) throw bad('Fornecedor inativo');

      if (isInvoice && input.supplierReference) {
        const [dup] = await tx
          .select({ n: purchaseDocuments.fullNumber })
          .from(purchaseDocuments)
          .where(
            and(
              eq(purchaseDocuments.companyId, ctx.companyId),
              eq(purchaseDocuments.supplierId, supplier.id),
              eq(purchaseDocuments.documentType, 'VFT'),
              eq(purchaseDocuments.subtype, info.subtype),
              eq(purchaseDocuments.supplierReference, input.supplierReference.trim()),
              ne(purchaseDocuments.status, 'A'),
            ),
          );
        if (dup) throw bad(`O documento ${input.supplierReference} deste fornecedor já foi registado (${dup.n})`);
      }

      // Documento de origem
      let origin: typeof purchaseDocuments.$inferSelect | undefined;
      let originLines = new Map<string, typeof purchaseLines.$inferSelect>();
      if (input.originId) {
        [origin] = await tx
          .select()
          .from(purchaseDocuments)
          .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, input.originId)))
          .for('update');
        if (!origin) throw notFound('Documento de origem');
        // devoluções e notas de débito podem referir documentos já concluídos (receção faturada)
        const closedOk = (input.documentType === 'VDF' || input.documentType === 'VND') && origin.status === 'F';
        if (origin.status !== 'N' && !closedOk) throw bad(`O documento de origem ${origin.fullNumber} não está em aberto`);
        if (origin.supplierId !== supplier.id) throw bad('O documento de origem é de outro fornecedor');
        if (!info.origins.includes(origin.documentType)) throw bad(`${info.name} não pode ser criada a partir de ${PURCHASE_TYPES[docCode(origin)]?.name ?? origin.documentType}`);
        if (origin.documentType === 'ECF' && origin.approvalStatus === 'P') throw bad(`A encomenda ${origin.fullNumber} ainda não foi aprovada`);
        if (origin.documentType === 'ECF' && origin.approvalStatus === 'R') throw bad(`A encomenda ${origin.fullNumber} foi recusada`);
        originLines = new Map((await tx.select().from(purchaseLines).where(eq(purchaseLines.documentId, origin.id))).map((l) => [l.id, l]));
      }

      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const prodRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ctx.companyId), inArray(products.id, productIds)));
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      const rates = new Map((await tx.select().from(taxRates).where(eq(taxRates.companyId, ctx.companyId))).map((r) => [r.id, r]));

      const prepared = input.lines.map((l, i) => {
        const p = prodMap.get(l.productId);
        if (!p) throw bad(`Linha ${i + 1}: artigo inexistente`);
        const qty = dec(l.quantity);
        const docQty = l.documentQuantity != null && l.documentQuantity !== '' ? dec(l.documentQuantity) : null;
        const isReception = input.documentType === 'VGR';
        // na receção pode chegar zero (ex.: tudo partido), desde que o documento de transporte trouxesse quantidade
        if (qty.lt(0) || (qty.isZero() && !(isReception && docQty?.gt(0)))) throw bad(`Linha ${i + 1}: quantidade tem de ser positiva`);
        if (docQty && docQty.lt(0)) throw bad(`Linha ${i + 1}: quantidade do documento inválida`);
        const differs = isReception && docQty !== null && !docQty.eq(qty);
        const reason = differs ? (l.differenceReason ?? '').trim() : '';
        if (differs && !(DIFFERENCE_REASONS as readonly string[]).includes(reason))
          throw bad(`Linha ${i + 1}: indique o motivo da diferença entre o documento (${docQty!.toString()}) e o recebido (${qty.toString()})`);
        const originLine0 = l.originLineId ? originLines.get(l.originLineId) : undefined;
        // linhas com origem mantêm a unidade da origem (as quantidades pendentes estão nessa unidade)
        const { unit, factor } = originLine0 ? { unit: originLine0.unit, factor: dec(originLine0.unitFactor) } : lineUnit(p, l.unit, 'purchase');
        // sem custo indicado: o da linha de origem (encomenda/receção) ou o último custo do artigo
        const unitCost = dec(l.unitCost ?? originLine0?.unitCost ?? dec(p.lastCost).times(factor));
        if (unitCost.lt(0)) throw bad(`Linha ${i + 1}: custo não pode ser negativo`);
        const discountPct = dec(l.discountPct ?? (l.unitCost == null ? originLine0?.discountPct : null) ?? 0);
        if (discountPct.lt(0) || discountPct.gt(100)) throw bad(`Linha ${i + 1}: desconto inválido`);
        const rate = p.taxRateId ? rates.get(p.taxRateId) : undefined;
        const taxPercentage = dec(l.taxPercentage ?? rate?.percentage ?? 0);
        const originLine = l.originLineId ? originLines.get(l.originLineId) : undefined;
        if (l.originLineId && !originLine) throw bad(`Linha ${i + 1}: linha de origem não pertence ao documento de origem`);
        if (originLine && origin?.documentType === 'ECF') {
          const pending = dec(originLine.quantity).minus(originLine.receivedQty);
          if (qty.gt(pending)) throw bad(`Linha ${i + 1}: quantidade superior à pendente da encomenda (${pending.toString()})`);
        }
        return {
          product: p,
          qty,
          unit,
          factor,
          unitCost,
          discountPct,
          taxPercentage,
          taxAmount: l.taxAmount ?? null,
          description: (l.description || p.description).slice(0, 200),
          originLine,
          docQty: isReception ? docQty : null,
          reason,
          note: differs ? (l.differenceNote ?? '').trim().slice(0, 200) : '',
        };
      });
      const totals = purchaseTotals(
        prepared.map((l) => ({ quantity: l.qty, unitCost: l.unitCost, discountPct: l.discountPct, taxPercentage: l.taxPercentage, taxAmount: l.taxAmount })),
      );

      // NC de fornecedor: crédito limitado ao valor da fatura de origem
      let creditApplied = new Decimal(0);
      if (input.documentType === 'VNC' && origin) {
        const [{ credited }] = await tx
          .select({ credited: sql<string>`coalesce(sum(${purchaseDocuments.grossTotal}), 0)` })
          .from(purchaseDocuments)
          .where(and(eq(purchaseDocuments.originId, origin.id), eq(purchaseDocuments.documentType, 'VNC'), eq(purchaseDocuments.status, 'N')));
        const available = dec(origin.grossTotal).minus(credited);
        if (totals.grossTotal.gt(available)) throw bad(`O crédito excede o valor disponível da fatura (${available.toFixed(2)} €)`);
        creditApplied = Decimal.min(totals.grossTotal, Decimal.max(dec(origin.openAmount), 0));
      }

      const year = Number(date.slice(0, 4));
      const number = await this.nextNumber(tx, ctx.companyId, info.dbType, year, 'docs', info.subtype);
      const fullNumber = `${input.documentType} ${year}/${number}`;
      const fromReception = isInvoice && origin?.documentType === 'VGR';
      const stockSign = fromReception || origin?.documentType === 'VDF' || (input.documentType === 'VNC' && input.returnStock === false) ? 0 : info.stockEffect;
      const warehouseId =
        stockSign !== 0 || input.documentType === 'ECF'
          ? (input.warehouseId ?? origin?.warehouseId ?? (await this.inventory.defaultWarehouse(ctx.companyId, tx)).id)
          : (input.warehouseId ?? null);
      const openAmount = info.payable ? totals.grossTotal : input.documentType === 'VNC' ? totals.grossTotal.minus(creditApplied).neg() : new Decimal(0);
      // aprovação das encomendas
      let approvalStatus = '';
      if (input.documentType === 'ECF' && settings.policies.approvalEnabled) {
        const needs = totals.grossTotal.gte(dec(settings.policies.approvalThreshold || 0));
        const within = settings.automations.approveWithinUserLimit && totals.grossTotal.lte(userApprovalLimit(settings, user.id, ctx.role));
        approvalStatus = needs && !within ? 'P' : 'A';
      }
      const sent = input.documentType === 'ECF' && approvalStatus !== 'P' && settings.automations.markOrdersSent;

      const [doc] = await tx
        .insert(purchaseDocuments)
        .values({
          companyId: ctx.companyId,
          documentType: info.dbType,
          subtype: info.subtype,
          year,
          number,
          fullNumber,
          approvalStatus,
          approvedBy: approvalStatus === 'A' ? user.id : null,
          approvedAt: approvalStatus === 'A' ? new Date() : null,
          approvalNote: approvalStatus === 'A' && totals.grossTotal.gte(dec(settings.policies.approvalThreshold || 0)) ? 'Dentro do limite de autorização' : '',
          stage: sent ? 'SENT' : '',
          stageDate: sent ? date : null,
          supplierReference: (input.supplierReference ?? '').trim().slice(0, 60),
          date,
          dueDate: info.payable ? (input.documentType === 'VFR' ? date : input.dueDate || addDays(date, supplier.paymentTermsDays)) : null,
          expectedDate: input.documentType === 'ECF' ? input.expectedDate || addDays(date, supplier.leadTimeDays) : null,
          supplierId: supplier.id,
          supplierName: supplier.name,
          supplierTaxId: supplier.taxId,
          warehouseId,
          originId: origin?.id ?? null,
          netTotal: s2(totals.netTotal),
          taxTotal: s2(totals.taxTotal),
          grossTotal: s2(totals.grossTotal),
          discountTotal: s2(totals.discountTotal),
          openAmount: s2(openAmount),
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();

      await tx.insert(purchaseLines).values(
        prepared.map((l, i) => ({
          documentId: doc.id,
          lineNumber: i + 1,
          productId: l.product.id,
          productCode: l.product.code,
          description: l.description,
          quantity: s4(l.qty),
          unit: l.unit,
          unitFactor: l.factor.toString(),
          unitCost: s6(l.unitCost),
          discountPct: s2(l.discountPct),
          netAmount: s2(totals.lines[i].netAmount),
          taxPercentage: s2(l.taxPercentage),
          taxAmount: s2(totals.lines[i].taxAmount),
          originLineId: l.originLine?.id ?? null,
          documentQuantity: l.docQty ? s4(l.docQty) : null,
          differenceReason: l.reason,
          differenceNote: l.note,
        })),
      );
      if (input.wmsReturnId) {
        if (input.documentType !== 'VDF') throw bad('Só a devolução a fornecedor se liga a uma devolução da logística');
        const linked = await tx.execute(sql`update wms_returns set purchase_document_id = ${doc.id}
          where company_id = ${ctx.companyId} and id = ${input.wmsReturnId} and status <> 'ANULADA' and purchase_document_id is null returning id`);
        if (!linked.rows.length) throw bad('Essa devolução já tem devolução ao fornecedor');
      }

      // Guia de transporte / fatura digitalizada
      if (input.file?.data) {
        const data = Buffer.from(input.file.data.replace(/^data:[^,]*,/, ''), 'base64');
        if (data.length > 15 * 1024 * 1024) throw bad('Ficheiro demasiado grande (máximo 15 MB)');
        if (data.length)
          await tx.insert(purchaseFiles).values({
            companyId: ctx.companyId,
            documentId: doc.id,
            name: input.file.name.replace(/[\\/]/g, '_').slice(0, 200) || 'documento',
            mimeType: (input.file.mimeType || 'application/octet-stream').slice(0, 100),
            size: data.length,
            data,
          });
      }

      // Encomenda: quantidades recebidas e conclusão
      if (origin?.documentType === 'ECF') {
        for (const l of prepared) {
          if (!l.originLine) continue;
          await tx
            .update(purchaseLines)
            .set({ receivedQty: sql`${purchaseLines.receivedQty} + ${s4(l.qty)}::numeric` })
            .where(eq(purchaseLines.id, l.originLine.id));
        }
        await this.refreshOrderStatus(tx, origin.id);
      }
      if (fromReception) await tx.update(purchaseDocuments).set({ status: 'F' }).where(eq(purchaseDocuments.id, origin!.id));
      // devolução creditada
      if (input.documentType === 'VNC' && origin?.documentType === 'VDF') await tx.update(purchaseDocuments).set({ status: 'F' }).where(eq(purchaseDocuments.id, origin.id));
      if (input.documentType === 'VNC' && origin && creditApplied.gt(0)) {
        await tx
          .update(purchaseDocuments)
          .set({ openAmount: s2(dec(origin.openAmount).minus(creditApplied)) })
          .where(eq(purchaseDocuments.id, origin.id));
      }

      // Stock (custo = líquido da linha / quantidade) e último preço por fornecedor
      for (const [i, l] of prepared.entries()) {
        if (l.qty.isZero()) continue; // nada recebido nesta linha
        // custo por unidade base (a de stock)
        const netCost = totals.lines[i].netAmount.div(l.qty.times(l.factor));
        if (stockSign !== 0 && warehouseId && l.product.trackStock) {
          await this.inventory.applyMovement(tx, {
            companyId: ctx.companyId,
            productId: l.product.id,
            warehouseId,
            date,
            type: stockSign > 0 ? 'PURCHASE' : 'PRET',
            quantity: l.qty.times(l.factor).mul(stockSign),
            unitCost: stockSign > 0 ? netCost : null,
            updateCost: stockSign > 0,
            documentId: doc.id,
            reference: `${fullNumber}${input.supplierReference ? ` (${input.supplierReference})` : ''}`,
            userId: user.id,
          });
        } else if (stockSign > 0 && !l.product.trackStock) {
          await tx
            .update(products)
            .set({ lastCost: s6(netCost) })
            .where(eq(products.id, l.product.id));
        }
        if (['VGR', 'VFT', 'VFR', 'ECF'].includes(input.documentType)) {
          const base = s6(l.unitCost.div(l.factor));
          // tabela do fornecedor: preço e desconto das faturas (automatismo)
          const cat =
            settings.automations.updateCatalogFromInvoices && (input.documentType === 'VFT' || input.documentType === 'VFR')
              ? { listPrice: base, discountPct: s2(l.discountPct) }
              : {};
          await tx
            .insert(supplierProducts)
            .values({ companyId: ctx.companyId, supplierId: supplier.id, productId: l.product.id, lastPrice: base, lastDate: date, ...cat })
            .onConflictDoUpdate({ target: [supplierProducts.supplierId, supplierProducts.productId], set: { lastPrice: base, lastDate: date, ...cat } });
        }
      }
      // não conformidades nas diferenças da receção (automatismo)
      if (input.documentType === 'VGR' && settings.automations.ncOnReceptionDifferences) {
        const lineRows = await tx.select({ id: purchaseLines.id, lineNumber: purchaseLines.lineNumber }).from(purchaseLines).where(eq(purchaseLines.documentId, doc.id));
        const byNo = new Map(lineRows.map((r) => [r.lineNumber, r.id]));
        for (const [i, l] of prepared.entries()) {
          if (!l.reason || !l.docQty) continue;
          const diff = l.docQty.minus(l.qty).abs();
          await createIssue(tx, {
            companyId: ctx.companyId,
            kind: 'NC',
            date,
            supplierId: supplier.id,
            documentId: doc.id,
            lineId: byNo.get(i + 1) ?? null,
            productId: l.product.id,
            reason: l.reason,
            description: `${l.description} — documento ${l.docQty.toString()}, recebido ${l.qty.toString()}.${l.note ? ` ${l.note}` : ''}`,
            quantity: s4(diff),
            value: s2(diff.mul(l.unitCost).mul(new Decimal(100).minus(l.discountPct)).div(100)),
            createdBy: user.id,
          });
        }
      }
      // fatura-recibo: pagamento no ato
      if (input.documentType === 'VFR') {
        await this.pay(
          ctx,
          user,
          {
            supplierId: supplier.id,
            date,
            paymentMethod: input.paymentMethod!,
            accountId: input.accountId ?? null,
            notes: `Fatura-recibo ${input.supplierReference ?? ''}`.trim(),
            lines: [{ documentId: doc.id, amount: s2(totals.grossTotal) }],
          },
          tx,
        );
      }
      // conferência automática das faturas dentro da tolerância
      if (isInvoice && input.documentType !== 'VND' && settings.automations.autoCheckInvoices) {
        const chk = (await checkInvoices(tx, ctx.companyId, [doc.id], settings.policies)).get(doc.id);
        if (chk?.status === 'OK') await tx.update(purchaseDocuments).set({ checkedAt: new Date(), checkNote: 'Conferida automaticamente' }).where(eq(purchaseDocuments.id, doc.id));
      }
      if (['VGR', 'VFT', 'VFR', 'ECF'].includes(input.documentType))
        await assignAfterPurchase(
          tx,
          supplier.id,
          prepared.map((l) => l.product.id),
        );
      void company;
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'ISSUE', entity: 'purchase', entityId: doc.id, data: { fullNumber, grossTotal: s2(totals.grossTotal) } },
        tx,
      );
      return this.get(ctx.companyId, doc.id, tx);
    });
  }

  private async refreshOrderStatus(tx: Tx, orderId: string) {
    const lines = await tx.select().from(purchaseLines).where(eq(purchaseLines.documentId, orderId));
    const done = lines.every((l) => dec(l.receivedQty).gte(l.quantity));
    await tx
      .update(purchaseDocuments)
      .set({ status: done ? 'F' : 'N' })
      .where(and(eq(purchaseDocuments.id, orderId), ne(purchaseDocuments.status, 'A')));
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string, reason: string, outer?: Tx) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return withTx(this.db, outer, async (tx) => {
      const [d] = await tx
        .select()
        .from(purchaseDocuments)
        .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, id)))
        .for('update');
      if (!d) throw notFound('Documento de compra');
      if (d.status === 'A') throw bad('O documento já está anulado');
      const [{ n: related }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(purchaseDocuments)
        .where(and(eq(purchaseDocuments.originId, id), ne(purchaseDocuments.status, 'A')));
      if (related > 0) throw bad('Existem documentos criados a partir deste. Anule-os primeiro.');
      const [{ n: paid }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(supplierPaymentLines)
        .innerJoin(supplierPayments, eq(supplierPayments.id, supplierPaymentLines.paymentId))
        .where(and(eq(supplierPaymentLines.documentId, id), eq(supplierPayments.status, 'N')));
      if (paid > 0) throw bad('O documento tem pagamentos registados. Anule primeiro os pagamentos.');

      if (d.originId) {
        const [o] = await tx.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, d.originId)).for('update');
        if (o?.documentType === 'ECF') {
          const lines = await tx.select().from(purchaseLines).where(eq(purchaseLines.documentId, id));
          for (const l of lines) {
            if (l.originLineId)
              await tx
                .update(purchaseLines)
                .set({ receivedQty: sql`greatest(${purchaseLines.receivedQty} - ${l.quantity}::numeric, 0)` })
                .where(eq(purchaseLines.id, l.originLineId));
          }
          await this.refreshOrderStatus(tx, o.id);
        } else if (o?.documentType === 'VGR') {
          await tx
            .update(purchaseDocuments)
            .set({ status: 'N' })
            .where(and(eq(purchaseDocuments.id, o.id), eq(purchaseDocuments.status, 'F')));
        } else if (o?.documentType === 'VDF' && d.documentType === 'VNC') {
          await tx
            .update(purchaseDocuments)
            .set({ status: 'N' })
            .where(and(eq(purchaseDocuments.id, o.id), eq(purchaseDocuments.status, 'F')));
        } else if (o && d.documentType === 'VNC') {
          const applied = dec(d.grossTotal).plus(dec(d.openAmount));
          if (applied.gt(0))
            await tx
              .update(purchaseDocuments)
              .set({ openAmount: sql`${purchaseDocuments.openAmount} + ${s2(applied)}::numeric` })
              .where(eq(purchaseDocuments.id, o.id));
        }
      }
      await this.inventory.reverseDocument(tx, ctx.companyId, id, d.fullNumber, user.id);
      await tx
        .update(purchaseDocuments)
        .set({ status: 'A', openAmount: '0', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date() })
        .where(eq(purchaseDocuments.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'purchase', entityId: id, data: { fullNumber: d.fullNumber, reason } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }

  // ───────────── pagamentos ─────────────

  openDocuments(companyId: string, supplierId: string) {
    return this.db
      .select({
        id: purchaseDocuments.id,
        fullNumber: purchaseDocuments.fullNumber,
        supplierReference: purchaseDocuments.supplierReference,
        documentType: purchaseDocuments.documentType,
        subtype: purchaseDocuments.subtype,
        date: purchaseDocuments.date,
        dueDate: purchaseDocuments.dueDate,
        grossTotal: purchaseDocuments.grossTotal,
        openAmount: purchaseDocuments.openAmount,
      })
      .from(purchaseDocuments)
      .where(
        and(
          eq(purchaseDocuments.companyId, companyId),
          eq(purchaseDocuments.supplierId, supplierId),
          eq(purchaseDocuments.status, 'N'),
          inArray(purchaseDocuments.documentType, ['VFT', 'VNC']),
          ne(purchaseDocuments.openAmount, '0'),
        ),
      )
      .orderBy(purchaseDocuments.dueDate, purchaseDocuments.date);
  }

  listPayments(companyId: string, f: { supplierId?: string; from?: string; to?: string }) {
    const conds: SQL[] = [eq(supplierPayments.companyId, companyId)];
    if (f.supplierId) conds.push(eq(supplierPayments.supplierId, f.supplierId));
    if (f.from) conds.push(gte(supplierPayments.date, f.from));
    if (f.to) conds.push(lte(supplierPayments.date, f.to));
    return this.db
      .select()
      .from(supplierPayments)
      .where(and(...conds))
      .orderBy(desc(supplierPayments.date), desc(supplierPayments.createdAt))
      .limit(1000);
  }

  async getPayment(companyId: string, id: string, tx: Tx = this.db) {
    const [p] = await tx
      .select()
      .from(supplierPayments)
      .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.id, id)));
    if (!p) throw notFound('Pagamento');
    const lines = await tx
      .select({
        id: supplierPaymentLines.id,
        documentId: supplierPaymentLines.documentId,
        amount: supplierPaymentLines.amount,
        fullNumber: purchaseDocuments.fullNumber,
        supplierReference: purchaseDocuments.supplierReference,
        date: purchaseDocuments.date,
        documentType: purchaseDocuments.documentType,
      })
      .from(supplierPaymentLines)
      .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, supplierPaymentLines.documentId))
      .where(eq(supplierPaymentLines.paymentId, id));
    return { ...p, lines };
  }

  async pay(
    ctx: CompanyContext,
    user: AuthUser,
    input: { supplierId: string; date?: string; paymentMethod: string; accountId?: string | null; notes?: string; lines: Array<{ documentId: string; amount: string }> },
    outer?: Tx,
  ) {
    if (!input.lines?.length) throw bad('Selecione os documentos a pagar');
    if (!PAYMENT_METHODS[input.paymentMethod]) throw bad('Meio de pagamento inválido');
    const date = input.date || todayIso();
    if (date > todayIso()) throw bad('A data não pode ser futura');
    return withTx(this.db, outer, async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, input.supplierId)));
      if (!supplier) throw notFound('Fornecedor');
      const ids = input.lines.map((l) => l.documentId);
      if (new Set(ids).size !== ids.length) throw bad('Documento repetido');
      const docs = new Map(
        (
          await tx
            .select()
            .from(purchaseDocuments)
            .where(and(eq(purchaseDocuments.companyId, ctx.companyId), inArray(purchaseDocuments.id, ids)))
            .for('update')
        ).map((d) => [d.id, d]),
      );
      let total = new Decimal(0);
      const prepared = input.lines.map((l) => {
        const d = docs.get(l.documentId);
        if (!d) throw notFound('Documento');
        if (d.supplierId !== supplier.id) throw bad(`${d.fullNumber} é de outro fornecedor`);
        if (d.status !== 'N' || !['VFT', 'VNC'].includes(d.documentType)) throw bad(`${d.fullNumber} não pode ser pago`);
        const open = dec(d.openAmount);
        let amount = dec(l.amount);
        if (d.documentType === 'VNC') {
          amount = amount.abs().neg();
          if (amount.lt(open)) throw bad(`${d.fullNumber}: crédito disponível ${open.abs().toFixed(2)} €`);
        } else {
          if (amount.lte(0)) throw bad(`${d.fullNumber}: valor inválido`);
          if (amount.gt(open)) throw bad(`${d.fullNumber}: valor superior ao pendente (${open.toFixed(2)} €)`);
        }
        total = total.plus(amount);
        return { d, amount };
      });
      if (total.lte(0)) throw bad('O total do pagamento tem de ser positivo');
      const year = Number(date.slice(0, 4));
      const number = await this.nextNumber(tx, ctx.companyId, 'PAG', year, 'payments');
      const fullNumber = `PAG ${year}/${number}`;
      const account = input.accountId ? await this.treasury.getAccount(ctx.companyId, input.accountId, tx) : await this.treasury.accountFor(tx, ctx.companyId, input.paymentMethod);
      const [p] = await tx
        .insert(supplierPayments)
        .values({
          companyId: ctx.companyId,
          year,
          number,
          fullNumber,
          date,
          supplierId: supplier.id,
          supplierName: supplier.name,
          paymentMethod: input.paymentMethod,
          accountId: account.id,
          amount: s2(total),
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      await tx.insert(supplierPaymentLines).values(prepared.map((x) => ({ paymentId: p.id, documentId: x.d.id, amount: s2(x.amount) })));
      for (const x of prepared)
        await tx
          .update(purchaseDocuments)
          .set({ openAmount: s2(dec(x.d.openAmount).minus(x.amount)) })
          .where(eq(purchaseDocuments.id, x.d.id));
      await this.treasury.record(tx, {
        companyId: ctx.companyId,
        accountId: account.id,
        date,
        amount: total.neg(),
        description: `${fullNumber} · ${supplier.name}`,
        paymentMethod: input.paymentMethod,
        originType: 'SUPPLIER_PAYMENT',
        originId: p.id,
        reference: prepared.map((x) => x.d.supplierReference || x.d.fullNumber).join(', '),
        category: 'Pagamento a fornecedores',
        userId: user.id,
      });
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'ISSUE', entity: 'supplier_payment', entityId: p.id, data: { fullNumber, amount: s2(total) } }, tx);
      return this.getPayment(ctx.companyId, p.id, tx);
    });
  }

  async cancelPayment(ctx: CompanyContext, user: AuthUser, id: string, reason: string, outer?: Tx) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return withTx(this.db, outer, async (tx) => {
      const [p] = await tx
        .select()
        .from(supplierPayments)
        .where(and(eq(supplierPayments.companyId, ctx.companyId), eq(supplierPayments.id, id)))
        .for('update');
      if (!p) throw notFound('Pagamento');
      if (p.status === 'A') throw bad('O pagamento já está anulado');
      const lines = await tx.select().from(supplierPaymentLines).where(eq(supplierPaymentLines.paymentId, id));
      for (const l of lines)
        await tx
          .update(purchaseDocuments)
          .set({ openAmount: sql`${purchaseDocuments.openAmount} + ${l.amount}::numeric` })
          .where(eq(purchaseDocuments.id, l.documentId));
      await this.treasury.reverse(tx, ctx.companyId, 'SUPPLIER_PAYMENT', id, user.id);
      await tx
        .update(supplierPayments)
        .set({ status: 'A', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date() })
        .where(eq(supplierPayments.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'supplier_payment', entityId: id, data: { reason } }, tx);
      return this.getPayment(ctx.companyId, id, tx);
    });
  }

  // ───────────── conta corrente e sugestão de encomenda ─────────────

  /** Saldos de conta corrente de todos os fornecedores num período (o que devemos: faturas − notas de crédito − pagamentos). */
  async balances(companyId: string, from: string, to: string, q?: string) {
    const today = todayIso();
    const r = await this.db.execute<Record<string, string>>(sql`
      with mv as (
        select supplier_id as sid, date, case when document_type = 'VFT' then gross_total else -gross_total end as v
          from purchase_documents where company_id = ${companyId} and status = 'N' and document_type in ('VFT','VNC')
        union all
        select supplier_id, date, -amount from supplier_payments where company_id = ${companyId} and status = 'N'
      ), agg as (
        select sid,
          coalesce(sum(v) filter (where date < ${from}), 0) as opening,
          coalesce(-sum(v) filter (where date between ${from} and ${to} and v < 0), 0) as debit,
          coalesce(sum(v) filter (where date between ${from} and ${to} and v > 0), 0) as credit,
          coalesce(sum(v) filter (where date <= ${to}), 0) as balance,
          count(*) filter (where date between ${from} and ${to}) as movs,
          max(date) filter (where date <= ${to}) as last_date
        from mv group by sid
      )
      select s.id, s.code, s.name, s.tax_id as "taxId", a.opening, a.debit, a.credit, a.balance, a.movs, a.last_date as "lastDate",
        coalesce((select sum(open_amount) from purchase_documents d where d.supplier_id = s.id and d.company_id = ${companyId} and d.status = 'N' and d.document_type = 'VFT' and d.open_amount > 0 and d.due_date < ${today}), 0) as overdue
      from agg a join suppliers s on s.id = a.sid
      where (a.balance <> 0 or a.movs > 0)
        ${q ? sql`and (s.name ilike ${'%' + q + '%'} or s.code ilike ${'%' + q + '%'} or s.tax_id ilike ${'%' + q + '%'})` : sql``}
      order by a.balance desc`);
    return r.rows;
  }

  async statement(companyId: string, supplierId: string, from?: string, to?: string) {
    const docs = await this.db
      .select()
      .from(purchaseDocuments)
      .where(
        and(
          eq(purchaseDocuments.companyId, companyId),
          eq(purchaseDocuments.supplierId, supplierId),
          eq(purchaseDocuments.status, 'N'),
          inArray(purchaseDocuments.documentType, ['VFT', 'VNC']),
        ),
      );
    const pays = await this.db
      .select()
      .from(supplierPayments)
      .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.supplierId, supplierId), eq(supplierPayments.status, 'N')));
    type Mov = { id: string; date: string; fullNumber: string; reference: string; type: string; debit: string; credit: string; dueDate: string | null; at: number };
    const movs: Mov[] = [
      // perspetiva do fornecedor: faturas = crédito (devemos), pagamentos e NC = débito
      ...docs.map((d) => ({
        id: d.id,
        date: d.date,
        fullNumber: d.fullNumber,
        reference: d.supplierReference,
        type: d.documentType,
        debit: d.documentType === 'VNC' ? s2(d.grossTotal) : '0.00',
        credit: d.documentType === 'VFT' ? s2(d.grossTotal) : '0.00',
        dueDate: d.dueDate,
        at: d.createdAt.getTime(),
      })),
      ...pays.map((p) => ({
        id: p.id,
        date: p.date,
        fullNumber: p.fullNumber,
        reference: '',
        type: 'PAG',
        debit: s2(p.amount),
        credit: '0.00',
        dueDate: null,
        at: p.createdAt.getTime(),
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at);
    let balance = new Decimal(0);
    const today = todayIso();
    const overdue = docs.filter((d) => d.documentType === 'VFT' && d.dueDate && d.dueDate < today).reduce((s, d) => s.plus(d.openAmount), new Decimal(0));
    let opening = new Decimal(0);
    const out: Array<Omit<Mov, 'at'> & { balance: string }> = [];
    for (const { at: _a, ...m } of movs) {
      balance = balance.plus(m.credit).minus(m.debit);
      if (from && m.date < from) {
        opening = balance;
        continue;
      }
      if (to && m.date > to) continue;
      out.push({ ...m, balance: s2(balance) });
    }
    return { openingBalance: s2(opening), balance: s2(balance), overdue: s2(overdue), movements: out };
  }

  /**
   * Sugestão de encomenda: artigos em rutura, falta próxima ou abaixo do mínimo.
   * Quantidade = consumo médio diário × (prazo de entrega + 30 dias de cobertura) ou o dobro do mínimo,
   * menos o stock atual e as quantidades já encomendadas e por receber.
   */
  async reorderSuggestions(companyId: string, supplierId?: string) {
    const analysis = await this.inventory.analysis(companyId, {}, 90);
    const onOrderRows = await this.db.execute<{ product_id: string; qty: string }>(sql`
      select pl.product_id, sum((pl.quantity - pl.received_qty) * pl.unit_factor) as qty
      from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id
      where pd.company_id = ${companyId} and pd.document_type = 'ECF' and pd.status = 'N'
      group by pl.product_id`);
    const onOrder = new Map(onOrderRows.rows.map((r) => [r.product_id, dec(r.qty)]));
    const supRows = await this.db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.companyId, companyId), eq(suppliers.active, true)));
    const prefRows = await this.db
      .select({ productId: supplierProducts.productId, supplierId: supplierProducts.supplierId, lastPrice: supplierProducts.lastPrice, lastDate: supplierProducts.lastDate })
      .from(supplierProducts)
      .where(eq(supplierProducts.companyId, companyId))
      .orderBy(desc(supplierProducts.lastDate));
    const prodBrand = new Map(
      (
        await this.db
          .select({ id: products.id, brandId: products.brandId, lastCost: products.lastCost, unit: products.unit })
          .from(products)
          .where(eq(products.companyId, companyId))
      ).map((p) => [p.id, p]),
    );
    const out = [];
    for (const a of analysis) {
      if (!['Rutura', 'Falta próxima', 'Abaixo do mínimo'].includes(a.status)) continue;
      const pref = prefRows.find((p) => p.productId === a.productId);
      const p = prodBrand.get(a.productId);
      const sup = (pref && supRows.find((s) => s.id === pref.supplierId)) ?? supRows.find((s) => s.brandId && s.brandId === p?.brandId) ?? null;
      if (supplierId && sup?.id !== supplierId) continue;
      const perDay = dec(a.sold).div(90);
      const lead = sup?.leadTimeDays ?? 7;
      const target = Decimal.max(perDay.mul(lead + 30), dec(a.minStock).mul(2));
      const ordered = onOrder.get(a.productId) ?? new Decimal(0);
      const qty = Decimal.max(target.minus(dec(a.stock)).minus(ordered), 0).ceil();
      if (qty.lte(0)) continue;
      out.push({
        productId: a.productId,
        code: a.code,
        description: a.description,
        status: a.status,
        stock: a.stock,
        minStock: a.minStock,
        soldLast90: a.sold,
        onOrder: ordered.toString(),
        suggestedQty: qty.toString(),
        supplierId: sup?.id ?? null,
        supplierName: sup?.name ?? null,
        unit: p?.unit ?? 'UN',
        unitCost: s6(pref?.lastPrice ?? p?.lastCost ?? 0),
      });
    }
    return out;
  }
}
