import { Injectable } from '@nestjs/common';
import { customerInPortfolio } from '../../common/portfolio';
import Decimal from 'decimal.js';
import { and, desc, eq, getTableColumns, gte, ilike, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, forbidden, notFound } from '../../common/errors';
import { resolvePrices, type ResolvedPrice } from './pricing';
import { loadSalesSettings } from './sales-settings';
import { addDays, dec, likePattern, s2, s4, s6, todayIso } from '../../common/util';
import { lineUnit } from '../../common/units';
import { config } from '../../config';
import { type Database, InjectDb, type Tx, withTx } from '../../database/database.module';
import {
  companies,
  customers,
  customerCreditMoves,
  customerCredits,
  customerSites,
  salespeople,
  customerPrices,
  carriers,
  vehicles,
  documentLines,
  documents,
  documentSeries,
  exemptionReasons,
  products,
  receiptLines,
  receipts,
  suppliers,
  taxRates,
  warehouses,
  stockReservations,
} from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { type ChequeInput, TreasuryService } from '../treasury/treasury.service';
import { buildAtcud, buildFullNumber } from './fiscal/atcud';
import { DELIVERY_STATUS, DOCUMENT_TYPES, type DocumentType, FINAL_CONSUMER_TAX_ID, FS_LIMIT, isMovement, PAYMENT_METHODS } from './fiscal/document-types';
import { buildQrCodeString } from './fiscal/qrcode';
import { buildHashMessage, hashExcerpt } from './fiscal/signature';
import { computeTotals } from './fiscal/totals';
import { SigningService } from './signing.service';
import { loadCheck } from '../master-data/vehicles';
import { AtService, INVOICE_TYPES, TRANSPORT_TYPES } from './at/at.service';
import { software } from '../../common/software';

export interface IssueLineInput {
  productId: string;
  description?: string;
  quantity: string;
  /** Unidade da linha (caixa, palete…); por omissão a predefinida de venda do artigo */
  unit?: string;
  unitPrice?: string;
  discountPct?: string;
  discount2Pct?: string;
  taxRateId?: string;
  exemptionCode?: string;
  originLineId?: string;
  /** Oferta do mesmo artigo (sai a 100% de desconto) */
  isOffer?: boolean;
}

export interface ShipAddress {
  address?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

export interface IssueDocumentInput {
  documentType: DocumentType;
  seriesId?: string;
  /** Recuperação de documento manual (série de recuperação): série/número do original, ex.: «abc/00995» */
  manualRef?: string | null;
  /** M emitido à mão (inoperacionalidade), D emitido em duplicado (livro de faturas tipográficas) */
  manualKind?: 'M' | 'D' | null;
  /** Obrigatório exceto em GA (ativos próprios) e GD (devolução a fornecedor) */
  customerId?: string | null;
  /** GD: fornecedor a quem se devolve */
  supplierId?: string | null;
  date?: string;
  dueDate?: string;
  salespersonId?: string | null;
  warehouseId?: string | null;
  originDocumentId?: string | null;
  reason?: string;
  paymentMethod?: string;
  notes?: string;
  /** N.º da ordem de compra do cliente */
  customerOrderRef?: string;
  /** NC: devolve as quantidades ao stock (devolução de mercadoria). Por omissão: sim. */
  returnToStock?: boolean;
  /** NC a partir de uma guia de devolução do cliente: o stock já entrou com a guia */
  sourceGuideId?: string;
  /** FR/FS: conta de tesouraria onde entra o valor (banco da transferência / Multibanco) */
  accountId?: string | null;
  /** FR/FS pagas com cheque: banco, número e data */
  cheque?: ChequeInput | null;
  // documentos de transporte
  shipFrom?: ShipAddress | null;
  shipTo?: ShipAddress | null;
  /** Estabelecimento do cliente (local de entrega). Por omissão: o estabelecimento principal, se houver. */
  siteId?: string | null;
  /** Viatura (frota): define a matrícula e permite controlar a carga */
  vehicleId?: string | null;
  /** Início do transporte (ISO). Por omissão: agora. Não pode ser anterior à emissão. */
  movementStartTime?: string | null;
  vehiclePlate?: string;
  /** Transporte por terceiros (transportador / operador logístico). Por omissão: o operador do armazém de saída. */
  carrierId?: string | null;
  trackingNumber?: string;
  /** GA: armazém de destino */
  toWarehouseId?: string | null;
  /** Uso interno (correções): não movimenta stock (ex.: fatura de substituição de uma fatura feita a partir de guia) */
  noStock?: boolean;
  /** Nota de crédito de uma devolução registada (logística inversa): a mercadoria já entrou, não mexe no stock */
  wmsReturnId?: string;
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
  deliveryStatus?: string;
  limit?: number;
}

@Injectable()
export class DocumentsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly signing: SigningService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
    private readonly treasury: TreasuryService,
    private readonly at: AtService,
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
    if (f.deliveryStatus) conds.push(inArray(documents.deliveryStatus, f.deliveryStatus.split(',')));
    if (f.open) conds.push(ne(documents.openAmount, '0'), eq(documents.status, 'N'));
    if (f.q) {
      const p = likePattern(f.q);
      conds.push(or(ilike(documents.fullNumber, p), ilike(documents.customerName, p), ilike(documents.customerTaxId, p))!);
    }
    return this.db
      .select({
        ...getTableColumns(documents),
        /** NE em espera: já faturada/expedida em parte, com o resto por entregar */
        waiting: sql<boolean>`(${documents.documentType} = 'NE' and ${documents.status} = 'N' and exists (select 1 from documents c where c.origin_document_id = ${sql.raw('"documents"."id"')} and c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR')))`,
      })
      .from(documents)
      .where(and(...conds))
      .orderBy(desc(documents.date), desc(documents.systemEntryDate))
      .limit(Math.min(f.limit ?? 500, 5000));
  }

  /** Encomendas em espera: já faturadas/expedidas em parte, com o resto por entregar. */
  async close(ctx: CompanyContext, user: AuthUser, id: string) {
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id)))
        .for('update');
      if (!d) throw notFound('Documento');
      if (d.documentType !== 'NE' || d.status !== 'N') throw bad('Só se dão por concluídas notas de encomenda em aberto');
      await this.inventory.releaseDocument(tx, id);
      await tx.execute(sql`delete from picking_list_orders o using picking_lists p where o.picking_id = p.id and p.status = 'OPEN' and o.document_id = ${id}`);
      await tx.update(documents).set({ status: 'F' }).where(eq(documents.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'document', entityId: id, data: { fullNumber: d.fullNumber, closed: true } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }

  async get(companyId: string, id: string, tx: Tx = this.db) {
    const [d] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.id, id)));
    if (!d) throw notFound('Documento');
    const lines = await tx.select().from(documentLines).where(eq(documentLines.documentId, id)).orderBy(documentLines.lineNumber);
    let origin: { id: string; fullNumber: string; date: string } | null = null;
    if (d.originDocumentId) {
      const [o] = await tx.select({ id: documents.id, fullNumber: documents.fullNumber, date: documents.date }).from(documents).where(eq(documents.id, d.originDocumentId));
      origin = o ?? null;
    }
    const related = await tx
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        documentType: documents.documentType,
        date: documents.date,
        grossTotal: documents.grossTotal,
        status: documents.status,
      })
      .from(documents)
      .where(or(eq(documents.originDocumentId, id), eq(documents.sourceGuideId, id)));
    const payments = await tx
      .select({ id: receipts.id, fullNumber: receipts.fullNumber, date: receipts.date, amount: receiptLines.amount, status: receipts.status })
      .from(receiptLines)
      .innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
      .where(eq(receiptLines.documentId, id));
    const reservations =
      d.documentType === 'NE'
        ? await tx
            .select({
              lineId: stockReservations.lineId,
              ordered: stockReservations.ordered,
              quantity: stockReservations.quantity,
              pickedQuantity: stockReservations.pickedQuantity,
            })
            .from(stockReservations)
            .where(eq(stockReservations.documentId, id))
        : [];
    const pending = d.documentType === 'NE' ? Object.fromEntries([...(await this.inventory.pendingByLine(tx, id)).entries()].map(([k, v]) => [k, v.toString()])) : {};
    const waiting = d.documentType === 'NE' && d.status === 'N' && related.some((r) => r.status !== 'A' && ['FT', 'FS', 'FR', 'GT', 'GR'].includes(r.documentType));
    const [vehicle] = d.vehicleId ? await tx.select().from(vehicles).where(eq(vehicles.id, d.vehicleId)) : [];
    const load = loadCheck(d.weightKg, vehicle);
    const [site] = d.siteId ? await tx.select().from(customerSites).where(eq(customerSites.id, d.siteId)) : [];
    // dados para o cabeçalho: vendedor, n.º de cliente, encomendas de origem e ordem de compra do cliente
    const [sp] = d.salespersonId ? await tx.select({ name: salespeople.name }).from(salespeople).where(eq(salespeople.id, d.salespersonId)) : [];
    const [cu] = d.customerId ? await tx.select({ code: customers.code }).from(customers).where(eq(customers.id, d.customerId)) : [];
    const anc = (
      await tx.execute(sql`
      with recursive anc(id) as (
        select ${id}::uuid
        union
        select x.oid from anc cross join lateral (
          select o.origin_document_id as oid from documents o where o.id = anc.id and o.origin_document_id is not null
          union
          select ol.document_id from document_lines l join document_lines ol on ol.id = l.origin_line_id where l.document_id = anc.id
        ) x
      )
      select a.full_number as "fullNumber", a.document_type as "type", a.customer_order_ref as "ref", a.date::text as date
      from anc join documents a on a.id = anc.id where a.id <> ${id} and a.status <> 'A' order by a.date, a.full_number`)
    ).rows as Array<{ fullNumber: string; type: string; ref: string; date: string }>;
    const orderNumbers = anc.filter((a) => a.type === 'NE').map((a) => a.fullNumber);
    const guideNumbers = anc.filter((a) => ['GT', 'GR'].includes(a.type)).map((a) => a.fullNumber);
    const customerOrderRefs = [...new Set([d.customerOrderRef, ...anc.map((a) => a.ref)].map((r) => (r ?? '').trim()).filter(Boolean))];
    return {
      ...d,
      lines,
      origin,
      related,
      payments,
      reservations,
      pending,
      waiting,
      vehicle: vehicle ?? null,
      load,
      site: site ?? null,
      salespersonName: sp?.name ?? '',
      customerCode: cu?.code ?? '',
      orderNumbers,
      guideNumbers,
      customerOrderRefs,
    };
  }

  // ───────────────────────── emissão ─────────────────────────

  async issue(ctx: CompanyContext, user: AuthUser, input: IssueDocumentInput, outer?: Tx) {
    const doc = await this.issueDocument(ctx, user, input, outer);
    // comunicação à AT "na hora" (se configurada)
    if (INVOICE_TYPES.includes(input.documentType) || TRANSPORT_TYPES.includes(input.documentType)) this.at.kick(ctx.companyId);
    return doc;
  }

  private async issueDocument(ctx: CompanyContext, user: AuthUser, input: IssueDocumentInput, outer?: Tx) {
    const info = DOCUMENT_TYPES[input.documentType];
    const rights = ctx.perms?.rights;
    // Regras comerciais do perfil: só em documentos de venda emitidos pelo utilizador
    const rules = !!rights && ['FT', 'FS', 'FR', 'ND', 'OR', 'NE'].includes(input.documentType);
    if (!info) throw bad('Tipo de documento inválido');
    if (!input.lines?.length) throw bad('O documento tem de ter pelo menos uma linha');
    if (input.wmsReturnId) {
      if (input.documentType !== 'NC') throw bad('Uma devolução de cliente só dá origem a uma nota de crédito');
      input = { ...input, returnToStock: false };
    }

    return withTx(this.db, outer, async (tx) => {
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
      if (series.seriesKind === 'F' && !company.isSandbox) throw bad('Séries de formação só na empresa de testes');

      // Recuperação de documentos manuais: série própria (tipo R), com a data e a referência do original
      const manualRaw = input.manualRef?.trim().replace(/\s+/g, ' ') ?? '';
      if (series.seriesKind === 'R' && !manualRaw) throw bad('Série de recuperação: indique a série e o número do documento manual (ex.: abc/00995)');
      if (manualRaw && series.seriesKind !== 'R') throw bad('Os documentos manuais recuperam-se numa série de recuperação (tipo R)');
      if (manualRaw && !/^[^/]{1,30}\/\d{1,10}$/.test(manualRaw)) throw bad('Referência do documento manual inválida: use série/número (ex.: abc/00995)');
      const manualRef = manualRaw ? `${input.documentType}${input.manualKind === 'D' ? 'D' : 'M'} ${manualRaw}` : null;
      if (manualRef) {
        const [dup] = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.companyId, ctx.companyId), eq(documents.manualRef, manualRef)));
        if (dup) throw bad(`O documento manual ${manualRef} já foi recuperado`);
      }

      // Data
      const today = todayIso();
      const date = input.date || today;
      if (date > today) throw bad('A data do documento não pode ser futura');
      if (series.lastDate && date < series.lastDate) throw bad(`A data não pode ser anterior à do último documento da série (${series.lastDate})`);

      // Destinatário: cliente; fornecedor (GD a fornecedor); a própria empresa (GA)
      // A GD pode ser devolução AO fornecedor (sai stock) ou devolução DO cliente (entra stock, refere a fatura)
      const movement = isMovement(input.documentType);
      let customer: typeof customers.$inferSelect | null = null;
      let supplier: typeof suppliers.$inferSelect | null = null;
      const customerReturn = input.documentType === 'GD' && !!input.customerId;
      if (input.documentType === 'GD' && !customerReturn) {
        if (!input.supplierId) throw bad('Indique o fornecedor a quem é feita a devolução');
        [supplier] = await tx
          .select()
          .from(suppliers)
          .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, input.supplierId)));
        if (!supplier) throw notFound('Fornecedor');
      } else if (input.documentType !== 'GA' || input.customerId) {
        if (!input.customerId) throw bad('Indique o cliente');
        [customer] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, input.customerId)));
        if (!customer) throw notFound('Cliente');
        if (!customer.active) throw bad('Cliente inativo');
        if (rules && rights?.portfolio && !ctx.salespersonId)
          throw forbidden('O seu perfil só permite vender à sua carteira, mas o utilizador não tem ficha de vendedor associada');
      }
      const recipient = customer
        ? {
            name: customer.name,
            taxId: customer.taxId || FINAL_CONSUMER_TAX_ID,
            address: customer.address,
            postalCode: customer.postalCode,
            city: customer.city,
            country: customer.country,
          }
        : supplier
          ? {
              name: supplier.name,
              taxId: supplier.taxId || FINAL_CONSUMER_TAX_ID,
              address: supplier.address,
              postalCode: supplier.postalCode,
              city: supplier.city,
              country: supplier.country,
            }
          : { name: company.name, taxId: company.taxId, address: company.address, postalCode: company.postalCode, city: company.city, country: company.country };
      // Estabelecimento: tem de ser do cliente; por omissão o principal
      let site: typeof customerSites.$inferSelect | null = null;
      if (customer && input.siteId) {
        [site] = await tx
          .select()
          .from(customerSites)
          .where(and(eq(customerSites.companyId, ctx.companyId), eq(customerSites.id, input.siteId)));
        if (!site || site.customerId !== customer.id) throw bad('O estabelecimento não pertence a este cliente');
        if (!site.active) throw bad(`Estabelecimento inativo: ${site.name}`);
      } else if (customer && input.siteId === undefined) {
        [site] = await tx
          .select()
          .from(customerSites)
          .where(and(eq(customerSites.customerId, customer.id), eq(customerSites.active, true), eq(customerSites.isDefault, true)));
        site ??= null;
      }
      // Carteira: o estabelecimento pode ter vendedor próprio, diferente do vendedor do cliente
      if (customer && rules && rights?.portfolio) {
        const owner = site?.salespersonId ?? customer.salespersonId;
        if (owner !== ctx.salespersonId)
          throw forbidden(site ? `O estabelecimento ${site.name} (${customer.name}) não pertence à sua carteira` : `O cliente ${customer.name} não pertence à sua carteira`);
      }
      const siteAddress = site?.address ? { address: site.address, postalCode: site.postalCode, city: site.city, country: site.country } : null;
      let vehicle: typeof vehicles.$inferSelect | null = null;
      if (input.vehicleId) {
        [vehicle] = await tx
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.id, input.vehicleId)));
        if (!vehicle) throw notFound('Viatura');
      }
      if (movement && recipient.taxId === FINAL_CONSUMER_TAX_ID && input.documentType !== 'GA') {
        // permitido (ex.: venda a consumidor final com entrega), mas a morada de descarga é obrigatória
        if (!input.shipTo?.address && !recipient.address && !siteAddress) throw bad('Indique a morada de descarga');
      }

      // Documento de origem
      let origin: typeof documents.$inferSelect | undefined;
      if (input.originDocumentId) {
        [origin] = await tx
          .select()
          .from(documents)
          .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, input.originDocumentId)))
          .for('update');
        if (!origin) throw notFound('Documento de origem');
        if (origin.status !== 'N') throw bad(`O documento de origem ${origin.fullNumber} não está em estado normal`);
        if (origin.customerId !== (customer?.id ?? null)) throw bad('O documento de origem é de outro cliente');
        if (input.documentType === 'NC' && !['FT', 'FS', 'FR', 'ND'].includes(origin.documentType)) throw bad('A nota de crédito tem de referir uma fatura');
        if (input.documentType === 'ND' && !['FT', 'FS', 'FR'].includes(origin.documentType)) throw bad('A nota de débito tem de referir uma fatura');
        if (['FT', 'FS', 'FR'].includes(input.documentType) && !['OR', 'NE', 'GT', 'GR'].includes(origin.documentType))
          throw bad('Só orçamentos, encomendas e guias podem ser convertidos em fatura');
        if (['OR', 'NE'].includes(input.documentType) && origin.documentType !== 'OR') throw bad('Só orçamentos podem ser convertidos em encomenda');
        if (['GT', 'GR'].includes(input.documentType) && !['OR', 'NE'].includes(origin.documentType)) throw bad('Só orçamentos e encomendas podem dar origem a uma guia');
        if (input.documentType === 'GA' || (input.documentType === 'GD' && !customerReturn)) throw bad('Esta guia não tem documento de origem');
        if (customerReturn && !['FT', 'FS', 'FR'].includes(origin.documentType)) throw bad('A devolução do cliente tem de referir uma fatura desse cliente');
      }
      if (customerReturn && !origin) throw bad('Indique a fatura do cliente a que se refere a devolução');
      if (info.requiresOrigin && !origin) throw bad(`${info.name} exige o documento de origem`);
      // NC a partir de guia de devolução do cliente: a guia tem de ser deste cliente, da mesma fatura e ainda sem crédito
      let sourceGuide: typeof documents.$inferSelect | undefined;
      if (input.sourceGuideId) {
        if (input.documentType !== 'NC') throw bad('Só a nota de crédito pode referir uma guia de devolução');
        [sourceGuide] = await tx
          .select()
          .from(documents)
          .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, input.sourceGuideId)))
          .for('update');
        if (!sourceGuide || sourceGuide.documentType !== 'GD' || sourceGuide.status === 'A') throw bad('Guia de devolução inválida');
        if (sourceGuide.customerId !== (customer?.id ?? null) || sourceGuide.originDocumentId !== (origin?.id ?? null))
          throw bad('A guia de devolução é de outro cliente ou de outra fatura');
        const [dup] = await tx
          .select({ n: documents.fullNumber })
          .from(documents)
          .where(and(eq(documents.sourceGuideId, sourceGuide.id), eq(documents.documentType, 'NC'), ne(documents.status, 'A')));
        if (dup) throw bad(`A guia ${sourceGuide.fullNumber} já foi creditada na ${dup.n}`);
      }
      if ((input.documentType === 'NC' || input.documentType === 'ND') && !input.reason?.trim()) throw bad('Indique o motivo da emissão');

      // Pagamento (documentos já pagos)
      let paymentMethod: string | null = null;
      if (info.paid) {
        paymentMethod = input.paymentMethod || 'NU';
        if (!PAYMENT_METHODS[paymentMethod]) throw bad('Meio de pagamento inválido');
        // cartões passam a Multibanco; numerário e cheques entram na caixa
        const pay = await this.treasury.paymentAccount(tx, ctx.companyId, paymentMethod, input.accountId);
        paymentMethod = pay.method;
        input.accountId = pay.accountId;
        if (paymentMethod === 'CH' && (!input.cheque?.bank?.trim() || !input.cheque?.number?.trim() || !input.cheque?.date))
          throw bad('Indique o banco, o número e a data do cheque');
      }

      // Linhas
      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const prodRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.companyId, ctx.companyId), inArray(products.id, productIds)));
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      const rates = await tx.select().from(taxRates).where(eq(taxRates.companyId, ctx.companyId));
      const rateMap = new Map(rates.map((r) => [r.id, r]));
      const exemptions = new Map((await tx.select().from(exemptionReasons)).map((e) => [e.code, e]));

      // Preços e descontos das condições comerciais (para validar alteração de preços e descontos pelo perfil)
      const contracted = rules && rights ? await resolvePrices(tx, ctx.companyId, customer?.id, productIds, date) : new Map<string, ResolvedPrice>();

      const prepared = input.lines.map((l, i) => {
        const p = prodMap.get(l.productId);
        if (!p) throw bad(`Linha ${i + 1}: artigo inexistente`);
        const qty = dec(l.quantity);
        if (qty.lte(0)) throw bad(`Linha ${i + 1}: quantidade tem de ser positiva`);
        const { unit, factor } = lineUnit(p, l.unit, 'sale');
        const unitPrice = dec(l.unitPrice ?? dec(input.documentType === 'GA' || input.documentType === 'GD' ? p.averageCost : p.price).times(factor));
        if (unitPrice.lt(0)) throw bad(`Linha ${i + 1}: preço não pode ser negativo`);
        const discountPct = l.isOffer ? dec(100) : dec(l.discountPct ?? customer?.defaultDiscountPct ?? 0);
        if (discountPct.lt(0) || discountPct.gt(100)) throw bad(`Linha ${i + 1}: desconto inválido`);
        const discount2Pct = l.isOffer ? dec(0) : dec(l.discount2Pct ?? 0);
        if (discount2Pct.lt(0) || discount2Pct.gt(100)) throw bad(`Linha ${i + 1}: 2.º desconto inválido`);
        if (rules && rights && !l.isOffer && !l.originLineId) {
          const cp = contracted.get(p.id);
          if (
            !rights.prices &&
            l.unitPrice !== undefined &&
            !unitPrice.toDecimalPlaces(4).eq(
              dec(cp?.price ?? p.price)
                .times(factor)
                .toDecimalPlaces(4),
            )
          )
            throw forbidden(`Linha ${i + 1}: o seu perfil não permite alterar preços (${p.code})`);
          const eff = dec(1)
            .minus(
              dec(1)
                .minus(discountPct.div(100))
                .times(dec(1).minus(discount2Pct.div(100))),
            )
            .times(100);
          const allowed = Decimal.max(dec(rights.discountMax), dec(cp?.discountPct ?? 0), dec(customer?.defaultDiscountPct ?? 0));
          if (eff.gt(allowed.plus(0.005))) throw forbidden(`Linha ${i + 1}: desconto de ${eff.toFixed(2)}% acima do máximo permitido ao seu perfil (${allowed.toFixed(2)}%)`);
        }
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
        return {
          product: p,
          qty,
          unit,
          factor,
          /** quantidade na unidade base (stock) */
          baseQty: qty.times(factor),
          unitPrice,
          discountPct,
          discount2Pct,
          rate,
          exemptionCode,
          exemptionReason,
          description: (l.description || p.description).slice(0, 200),
          originLineId: l.originLineId ?? null,
          isOffer: !!l.isOffer,
        };
      });

      // Devolução do cliente: cada linha refere uma linha da fatura e não pode devolver mais do que foi faturado
      if (customerReturn && origin) {
        const oLines = await tx.select().from(documentLines).where(eq(documentLines.documentId, origin.id));
        const done = await tx
          .select({ originLineId: documentLines.originLineId, q: sql<string>`sum(${documentLines.quantity} * ${documentLines.unitFactor})` })
          .from(documentLines)
          .innerJoin(documents, eq(documents.id, documentLines.documentId))
          .where(and(eq(documents.originDocumentId, origin.id), eq(documents.status, 'N'), eq(documents.documentType, 'GD')))
          .groupBy(documentLines.originLineId);
        const left = new Map(oLines.map((o) => [o.id, dec(o.quantity).times(o.unitFactor ?? 1)]));
        done.forEach((r) => r.originLineId && left.set(r.originLineId, (left.get(r.originLineId) ?? dec(0)).minus(r.q)));
        for (const l of prepared) {
          const o = oLines.find((x) => x.id === l.originLineId);
          if (!o || o.productId !== l.product.id) throw bad(`O artigo ${l.product.code} não está na fatura ${origin.fullNumber}`);
          left.set(o.id, left.get(o.id)!.minus(l.baseQty));
          if (left.get(o.id)!.lt(0)) throw bad(`${l.product.code}: devolve mais do que foi faturado em ${origin.fullNumber} (ou já devolvido)`);
        }
      }

      const totals = computeTotals(
        prepared.map((l) => ({
          quantity: l.qty,
          unitPrice: l.unitPrice,
          discountPct: l.discountPct,
          discount2Pct: l.discount2Pct,
          taxPercentage: l.rate.percentage,
          taxCode: l.rate.code,
          taxRegion: l.rate.region,
        })),
      );
      if (totals.grossTotal.lt(0)) throw bad('Total negativo');

      if (input.documentType === 'FS' && totals.grossTotal.gt(FS_LIMIT)) throw bad(`Fatura simplificada limitada a ${FS_LIMIT} €`);
      // Controlo de crédito (política comercial): bloqueio manual, dívida vencida e limite de crédito
      if (customer && ['FT', 'ND', 'NE'].includes(input.documentType)) {
        const { policies } = await loadSalesSettings(tx, ctx.companyId);
        if (policies.creditControl === 'BLOCK') {
          if (customer.creditBlocked) throw bad(`Cliente ${customer.name} bloqueado por crédito: peça o desbloqueio em Vendas › Aprovações › Limites de crédito`);
          const [bal] = await tx
            .execute(
              sql`select coalesce(sum(open_amount), 0) open,
              coalesce(sum(open_amount) filter (where open_amount > 0 and due_date < ${date}::date - ${Number(policies.overdueBlockDays) || 100000}::int), 0) late
            from documents where company_id = ${ctx.companyId} and customer_id = ${customer.id} and status = 'N' and open_amount <> 0`,
            )
            .then((r) => r.rows as Array<{ open: string; late: string }>);
          if (Number(policies.overdueBlockDays) > 0 && dec(bal.late).gt(0))
            throw bad(`Cliente com ${dec(bal.late).toFixed(2)} € vencidos há mais de ${policies.overdueBlockDays} dias: regularize ou peça aprovação`);
          if (dec(customer.creditLimit).gt(0) && dec(bal.open).plus(totals.grossTotal).gt(customer.creditLimit))
            throw bad(
              `Excede o limite de crédito do cliente (${dec(customer.creditLimit).toFixed(2)} €; em dívida ${dec(bal.open).toFixed(2)} €). Peça aprovação em Vendas › Aprovações`,
            );
        }
      }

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

      // Transporte
      let toWarehouse: typeof warehouses.$inferSelect | null = null;
      if (input.documentType === 'GA') {
        if (!input.toWarehouseId) throw bad('Indique o armazém de destino');
        [toWarehouse] = await tx
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.companyId, ctx.companyId), eq(warehouses.id, input.toWarehouseId)));
        if (!toWarehouse) throw notFound('Armazém de destino');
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
        customerTaxId: recipient.taxId,
        customerCountry: recipient.country,
        documentType: input.documentType,
        status: 'N',
        date,
        fullNumber,
        atcud,
        taxes: totals.taxes,
        taxTotal: totals.taxTotal,
        grossTotal: totals.grossTotal,
        hashExcerpt: hashExcerpt(hash),
        certificateNumber: software().certificateNumber,
      });

      const warehouseId = info.stockEffect !== 0 || movement ? (input.warehouseId ?? (await this.inventory.defaultWarehouse(ctx.companyId, tx)).id) : (input.warehouseId ?? null);
      // Transportador / operador logístico
      let carrier: typeof carriers.$inferSelect | null = null;
      if (input.carrierId) {
        [carrier] = await tx
          .select()
          .from(carriers)
          .where(and(eq(carriers.companyId, ctx.companyId), eq(carriers.id, input.carrierId)));
        if (!carrier) throw notFound('Transportador');
      } else if (input.carrierId === undefined && warehouseId && (movement || info.stockEffect === -1)) {
        const [w] = await tx.select({ carrierId: warehouses.carrierId }).from(warehouses).where(eq(warehouses.id, warehouseId));
        if (w?.carrierId) [carrier] = await tx.select().from(carriers).where(eq(carriers.id, w.carrierId));
        carrier ??= null;
      }
      if (toWarehouse && toWarehouse.id === warehouseId) throw bad('O armazém de destino tem de ser diferente do de origem');
      const dueDate = info.receivable ? input.dueDate || addDays(date, customer?.paymentTermsDays ?? 0) : null;

      let transport: Partial<typeof documents.$inferInsert> = {};
      if (movement) {
        const start = input.movementStartTime ? new Date(input.movementStartTime) : new Date(systemEntryDate.getTime() + 60_000);
        if (Number.isNaN(start.getTime())) throw bad('Data/hora de início do transporte inválida');
        if (start.getTime() < systemEntryDate.getTime() - 60_000) throw bad('O início do transporte não pode ser anterior à emissão da guia');
        const [fromWh] = await tx.select().from(warehouses).where(eq(warehouses.id, warehouseId!));
        const shipFrom = {
          address: company.address,
          postalCode: company.postalCode,
          city: company.city,
          country: company.country,
          ...(fromWh?.address ? { address: fromWh.address } : {}),
          ...clean(input.shipFrom),
        };
        const shipTo = {
          address: recipient.address,
          postalCode: recipient.postalCode,
          city: recipient.city,
          country: recipient.country,
          ...(siteAddress ?? {}),
          ...(toWarehouse?.address ? { address: toWarehouse.address } : {}),
          ...clean(input.shipTo),
        };
        if (customerReturn) {
          // devolução do cliente: a mercadoria vem do cliente (carga) para o nosso armazém (descarga)
          const ours = {
            address: company.address,
            postalCode: company.postalCode,
            city: company.city,
            country: company.country,
            ...(fromWh?.address ? { address: fromWh.address } : {}),
          };
          const theirs = {
            address: recipient.address,
            postalCode: recipient.postalCode,
            city: recipient.city,
            country: recipient.country,
            ...(siteAddress ?? {}),
            ...clean(input.shipTo),
          };
          Object.assign(shipFrom, theirs);
          Object.assign(shipTo, ours, clean(input.shipFrom));
        }
        if (!shipFrom.address || !shipFrom.city) throw bad('Morada de carga incompleta (morada e localidade)');
        if (!shipTo.address || !shipTo.city) throw bad('Morada de descarga incompleta (morada e localidade)');
        transport = {
          shipFrom,
          shipTo,
          movementStartTime: start,
          vehiclePlate: (input.vehiclePlate || vehicle?.plate || '').toUpperCase().slice(0, 20),
          deliveryStatus: 'PENDING',
          toWarehouseId: toWarehouse?.id ?? null,
          supplierId: supplier?.id ?? null,
        };
      }
      // Fatura a partir de guia: o stock já saiu com a guia
      const fromGuide = !!origin && ['GT', 'GR'].includes(origin.documentType);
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
          customerId: customer?.id ?? null,
          customerName: recipient.name,
          customerTaxId: recipient.taxId,
          customerAddress: recipient.address,
          customerPostalCode: recipient.postalCode,
          customerCity: recipient.city,
          customerCountry: recipient.country,
          siteId: site?.id ?? null,
          siteName: site ? `${site.code} · ${site.name}`.slice(0, 200) : '',
          salespersonId: rules && rights?.portfolio ? ctx.salespersonId! : (input.salespersonId ?? site?.salespersonId ?? customer?.salespersonId ?? ctx.salespersonId ?? null),
          warehouseId,
          vehicleId: vehicle?.id ?? null,
          vehiclePlate: (input.vehiclePlate || vehicle?.plate || '').toUpperCase().slice(0, 20),
          carrierId: carrier?.id ?? null,
          carrierName: carrier?.name ?? '',
          carrierTaxId: carrier?.taxId ?? '',
          trackingNumber: (input.trackingNumber ?? '').trim().slice(0, 60),
          weightKg: s2(prepared.reduce((t, l) => t.plus(l.baseQty.times(dec(l.product.weightKg))), new Decimal(0))),
          originDocumentId: origin?.id ?? null,
          sourceGuideId: sourceGuide?.id ?? null,
          reason: input.reason?.trim() ?? '',
          paymentMethod,
          netTotal: s2(totals.netTotal),
          taxTotal: s2(totals.taxTotal),
          grossTotal: grossStr,
          discountTotal: s2(totals.discountTotal),
          openAmount: s2(openAmount),
          hash,
          hashControl: manualRef ? `${this.signing.keyVersion}-${manualRef}` : this.signing.keyVersion,
          sourceBilling: manualRef ? 'M' : 'P',
          manualRef,
          qrCode,
          notes: input.notes ?? '',
          customerOrderRef: (input.customerOrderRef ?? '').trim().slice(0, 60),
          ...transport,
          createdBy: user.id,
        })
        .returning();
      if (input.wmsReturnId) {
        const linked = await tx.execute(sql`update wms_returns set credit_document_id = ${doc.id}
          where company_id = ${ctx.companyId} and id = ${input.wmsReturnId} and kind = 'CLIENTE' and status <> 'ANULADA'
            and credit_document_id is null and document_id = ${input.originDocumentId ?? null} returning id`);
        if (!linked.rows.length) throw bad('A devolução não é desta fatura ou já tem nota de crédito');
      }

      await tx.insert(documentLines).values(
        prepared.map((l, i) => ({
          documentId: doc.id,
          lineNumber: i + 1,
          productId: l.product.id,
          productCode: l.product.code,
          description: l.description,
          quantity: s4(l.qty),
          unit: l.unit,
          unitFactor: l.factor.toString(),
          unitPrice: s6(l.unitPrice),
          discountPct: s2(l.discountPct),
          discount2Pct: s2(l.discount2Pct),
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
          isOffer: l.isOffer,
          unitCost: s6(dec(l.product.averageCost).times(l.factor)),
        })),
      );
      if (input.documentType === 'NE') await this.inventory.reserveDocument(tx, ctx.companyId, doc.id);

      await tx
        .update(documentSeries)
        .set({ nextNumber: number + 1, lastHash: hash, lastDate: date, lastSystemEntry: systemEntryDate })
        .where(eq(documentSeries.id, series.id));

      // Efeitos no documento de origem
      let backorderId: string | null = null;
      if (origin) {
        if (input.documentType === 'NC' && creditApplied.gt(0)) {
          await tx
            .update(documents)
            .set({ openAmount: s2(dec(origin.openAmount).minus(creditApplied)) })
            .where(eq(documents.id, origin.id));
        }
        if (origin.documentType === 'NE') {
          // Encomenda: o stock reservado passa para este documento. Se as linhas referem a encomenda e
          // fica alguma coisa por entregar, a encomenda continua aberta ("em espera") só com o resto.
          await this.inventory.releaseDocument(tx, origin.id);
          const originLines = new Set((await tx.select({ id: documentLines.id }).from(documentLines).where(eq(documentLines.documentId, origin.id))).map((l) => l.id));
          const linked = prepared.some((l) => l.originLineId && originLines.has(l.originLineId));
          const pending = linked ? await this.inventory.pendingByLine(tx, origin.id) : new Map();
          if ([...pending.values()].some((q) => q.gt(0))) backorderId = origin.id;
          else await tx.update(documents).set({ status: 'F' }).where(eq(documents.id, origin.id));
        } else if (['OR', 'GT', 'GR'].includes(origin.documentType)) {
          await tx.update(documents).set({ status: 'F' }).where(eq(documents.id, origin.id));
        }
      }

      // Stock
      const stockSign =
        (input.documentType === 'NC' && (input.returnToStock === false || !!input.sourceGuideId)) || fromGuide || input.noStock ? 0 : customerReturn ? 1 : info.stockEffect;
      if (toWarehouse && warehouseId) {
        // GA: transferência entre armazéns próprios
        for (const l of prepared) {
          if (!l.product.trackStock) continue;
          const base = { companyId: ctx.companyId, productId: l.product.id, date, type: 'TRANSFER' as const, documentId: doc.id, reference: fullNumber, userId: user.id };
          await this.inventory.applyMovement(tx, { ...base, warehouseId, quantity: l.baseQty.neg() });
          await this.inventory.applyMovement(tx, { ...base, warehouseId: toWarehouse.id, quantity: l.baseQty });
        }
      }
      if (stockSign !== 0 && warehouseId) {
        for (const l of prepared) {
          if (!l.product.trackStock) continue;
          await this.inventory.applyMovement(tx, {
            companyId: ctx.companyId,
            productId: l.product.id,
            warehouseId,
            date,
            type: customerReturn ? 'RETURN' : input.documentType === 'GD' ? 'PRET' : movement ? 'SHIP' : stockSign < 0 ? 'SALE' : 'RETURN',
            quantity: l.baseQty.mul(stockSign),
            documentId: doc.id,
            reference: fullNumber,
            userId: user.id,
          });
        }
      }

      // O que ficou por entregar volta a ser reservado (depois de o stock sair com este documento)
      if (backorderId) await this.inventory.reserveDocument(tx, ctx.companyId, backorderId);

      // Tesouraria: documentos pagos no ato
      if (info.paid) {
        const mv = await this.treasury.record(tx, {
          companyId: ctx.companyId,
          date,
          amount: totals.grossTotal,
          description: `${fullNumber} · ${recipient.name}`,
          paymentMethod,
          accountId: input.accountId,
          originType: 'SALE',
          originId: doc.id,
          reference: fullNumber,
          category: 'Vendas a pronto',
          userId: user.id,
        });
        if (paymentMethod === 'CH')
          await this.treasury.registerCheque(tx, {
            companyId: ctx.companyId,
            originType: 'SALE',
            originId: doc.id,
            originNumber: fullNumber,
            movementId: mv?.id,
            customerId: input.customerId ?? null,
            customerName: recipient.name,
            amount: totals.grossTotal,
            receivedDate: date,
            cheque: input.cheque,
          });
      }

      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'ISSUE', entity: 'document', entityId: doc.id, data: { fullNumber, grossTotal: grossStr } }, tx);
      return this.get(ctx.companyId, doc.id, tx);
    });
  }

  // ───────────────────────── anulação ─────────────────────────

  async cancel(ctx: CompanyContext, user: AuthUser, id: string, reason: string, outer?: Tx) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return withTx(this.db, outer, async (tx) => {
      const [d] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id)))
        .for('update');
      if (!d) throw notFound('Documento');
      if (d.imported) throw bad('Documento importado de outro programa: a anulação faz-se nesse programa (use uma nota de crédito para corrigir valores)');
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
      if (d.originDocumentId && ['FT', 'FS', 'FR', 'NE', 'GT', 'GR'].includes(d.documentType)) {
        await tx
          .update(documents)
          .set({ status: 'N' })
          .where(and(eq(documents.id, d.originDocumentId), eq(documents.status, 'F')));
      }

      if (d.deliveryStatus === 'DELIVERED') throw bad('Guia já entregue: não pode ser anulada');
      await this.inventory.reverseDocument(tx, ctx.companyId, id, d.fullNumber, user.id);
      await this.treasury.reverse(tx, ctx.companyId, 'SALE', id, user.id);
      // Reservas: a encomenda anulada liberta o stock; anular o documento que a converteu volta a reservá-lo
      if (d.documentType === 'NE') {
        await this.inventory.releaseDocument(tx, id);
        await tx.execute(sql`delete from picking_list_orders o using picking_lists p where o.picking_id = p.id and p.status = 'OPEN' and o.document_id = ${id}`);
      }

      await tx
        .update(documents)
        .set({ status: 'A', openAmount: '0', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date(), cancelledBy: user.id })
        .where(eq(documents.id, id));
      // a encomenda de origem volta a reservar o que ficou outra vez por entregar
      if (d.originDocumentId) await this.inventory.reserveDocument(tx, ctx.companyId, d.originDocumentId);
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'document', entityId: id, data: { fullNumber: d.fullNumber, reason } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }

  /** Dados para criar um documento a partir de outro (converter orçamento, creditar fatura, duplicar). */
  async template(companyId: string, id: string, targetType: DocumentType) {
    const d = await this.get(companyId, id);
    // devolução do cliente (GD a partir da fatura): como o crédito, só o que ainda não foi devolvido
    const isReturn = targetType === 'GD' && ['FT', 'FS', 'FR'].includes(d.documentType);
    // NC a partir da guia de devolução do cliente: credita a fatura de origem com as quantidades devolvidas
    if (targetType === 'NC' && d.documentType === 'GD' && d.customerId && d.originDocumentId) {
      const [inv] = await this.db.select({ fullNumber: documents.fullNumber }).from(documents).where(eq(documents.id, d.originDocumentId));
      return {
        documentType: targetType,
        customerId: d.customerId,
        originDocumentId: d.originDocumentId,
        originNumber: inv?.fullNumber ?? '',
        sourceGuideId: d.id,
        sourceGuideNumber: d.fullNumber,
        reason: `Devolução de mercadoria (${d.fullNumber})`,
        supplierId: null,
        salespersonId: d.salespersonId,
        siteId: d.siteId,
        customerOrderRef: d.customerOrderRef ?? '',
        warehouseId: d.warehouseId,
        lines: d.lines.map((l) => ({
          productId: l.productId,
          productCode: l.productCode,
          unit: l.unit,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountPct: l.discountPct,
          discount2Pct: l.discount2Pct,
          exemptionCode: l.exemptionCode,
          originLineId: l.originLineId,
          isOffer: l.isOffer,
        })),
      };
    }
    const isCredit = targetType === 'NC' || isReturn;
    const creditedByLine = new Map<string, Decimal>();
    if (isCredit) {
      const rows = await this.db
        .select({ originLineId: documentLines.originLineId, q: sql<string>`sum(${documentLines.quantity} * ${documentLines.unitFactor})` })
        .from(documentLines)
        .innerJoin(documents, eq(documents.id, documentLines.documentId))
        .where(and(eq(documents.originDocumentId, id), eq(documents.status, 'N'), eq(documents.documentType, isReturn ? 'GD' : 'NC')))
        .groupBy(documentLines.originLineId);
      rows.forEach((r) => r.originLineId && creditedByLine.set(r.originLineId, dec(r.q)));
    }
    // Encomenda com picking concluído: a guia/fatura sai com as quantidades separadas
    const picked = new Map<string, string>();
    const fromOrder = d.documentType === 'NE' && targetType !== 'NE' && !isCredit;
    let pending = new Map<string, Decimal>();
    const trackLines = new Set<string>();
    if (fromOrder) {
      const res = await this.db.select().from(stockReservations).where(eq(stockReservations.documentId, id));
      res.forEach((r) => r.pickedQuantity != null && picked.set(r.lineId, r.pickedQuantity));
      pending = await this.inventory.pendingByLine(this.db, id);
      res.forEach((r) => trackLines.add(r.lineId));
    }
    return {
      documentType: targetType,
      customerId: d.customerId,
      originDocumentId:
        (['NC', 'ND'].includes(targetType) && ['FT', 'FS', 'FR', 'ND'].includes(d.documentType)) ||
        isReturn ||
        (['FT', 'FS', 'FR', 'NE'].includes(targetType) && ['OR', 'NE'].includes(d.documentType) && d.documentType !== targetType) ||
        (['FT', 'FS', 'FR'].includes(targetType) && ['GT', 'GR'].includes(d.documentType)) ||
        (['GT', 'GR'].includes(targetType) && ['OR', 'NE'].includes(d.documentType))
          ? d.id
          : null,
      supplierId: d.supplierId,
      salespersonId: d.salespersonId,
      siteId: d.siteId,
      customerOrderRef: d.customerOrderRef || (d as { customerOrderRefs?: string[] }).customerOrderRefs?.[0] || '',
      vehicleId: d.vehicleId,
      carrierId: d.carrierId,
      warehouseId: d.warehouseId,
      shipTo: isMovement(targetType) ? d.shipTo : undefined,
      lines: d.lines
        .map((l) => {
          // reservas, picking e créditos estão na unidade base: convertem-se para a unidade da linha
          const f = dec(l.unitFactor ?? 1);
          const toLine = (v: Decimal | string) => dec(v).div(f).toDecimalPlaces(4).toString();
          return {
            productId: l.productId,
            productCode: l.productCode,
            unit: l.unit,
            unitFactor: String(l.unitFactor ?? 1),
            description: l.description,
            quantity: isCredit
              ? dec(l.quantity)
                  .minus(dec(creditedByLine.get(l.id) ?? 0).div(f))
                  .toDecimalPlaces(4)
                  .toString()
              : fromOrder
                ? // depois do picking só vai o que foi separado (as linhas de stock não separadas ficam em espera)
                  picked.has(l.id)
                  ? toLine(picked.get(l.id)!)
                  : picked.size && trackLines.has(l.id)
                    ? '0'
                    : pending.has(l.id)
                      ? toLine(pending.get(l.id)!)
                      : l.quantity
                : l.quantity,
            unitPrice: l.unitPrice,
            discountPct: l.discountPct,
            discount2Pct: l.discount2Pct,
            exemptionCode: l.exemptionCode,
            isOffer: l.isOffer,
            originLineId: isCredit || fromOrder ? l.id : null,
          };
        })
        .filter((l) => dec(l.quantity).gt(0)),
    };
  }

  // ───────────────────────── logística ─────────────────────────

  /** Estado da entrega de uma guia (quadro de entregas). Não altera dados fiscais. */
  async updateDelivery(ctx: CompanyContext, user: AuthUser, id: string, dto: { status: string; notes?: string; vehiclePlate?: string }, outer?: Tx) {
    const db = outer ?? this.db;
    if (!DELIVERY_STATUS[dto.status]) throw bad('Estado de entrega inválido');
    const [d] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id)));
    if (!d) throw notFound('Documento');
    if (!isMovement(d.documentType)) throw bad('Só as guias têm estado de entrega');
    if (d.status === 'A') throw bad('Guia anulada');
    const now = new Date();
    // a hora de fim nunca é anterior ao início do transporte declarado
    const end = d.movementStartTime && d.movementStartTime > now ? d.movementStartTime : now;
    await db
      .update(documents)
      .set({
        deliveryStatus: dto.status,
        deliveredAt: dto.status === 'DELIVERED' ? now : null,
        movementEndTime: dto.status === 'DELIVERED' ? end : d.movementEndTime,
        deliveryNotes: dto.notes ?? d.deliveryNotes,
        ...(dto.vehiclePlate != null ? { vehiclePlate: dto.vehiclePlate.toUpperCase().slice(0, 20) } : {}),
      })
      .where(eq(documents.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELIVERY', entity: 'document', entityId: id, data: dto }, db);
    return this.get(ctx.companyId, id, db);
  }

  /** Regista o código de identificação devolvido pela AT na comunicação do documento de transporte. */
  async setAtCode(ctx: CompanyContext, user: AuthUser, id: string, code: string) {
    const [d] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id)));
    if (!d) throw notFound('Documento');
    if (!isMovement(d.documentType)) throw bad('Só os documentos de transporte são comunicados à AT');
    if (d.atDocCodeId) throw bad('O código AT já foi registado');
    const v = code.trim();
    if (!/^[A-Za-z0-9]{1,200}$/.test(v)) throw bad('Código AT inválido');
    await this.db.update(documents).set({ atDocCodeId: v }).where(eq(documents.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'AT_CODE', entity: 'document', entityId: id, data: { code: v } });
    return this.get(ctx.companyId, id);
  }

  /** Saldos de conta corrente de todos os clientes num período (saldo inicial, débitos, créditos, saldo final e vencido). */
  async customerBalances(companyId: string, from: string, to: string, salespersonId?: string, q?: string) {
    const today = todayIso();
    const r = await this.db.execute<Record<string, string>>(sql`
      with mv as (
        select customer_id as cid, date, case when document_type in ('FT','ND') then gross_total when document_type = 'NC' then -gross_total else 0 end as v
          from documents where company_id = ${companyId} and status = 'N' and document_type in ('FT','ND','NC','FR','FS') and customer_id is not null
        union all
        select customer_id, date, -amount from receipts where company_id = ${companyId} and status = 'N'
        union all
        -- valores recebidos a mais (crédito do cliente) e a sua utilização ou devolução
        select customer_id, date, -amount from customer_credits where company_id = ${companyId} and status = 'N'
        union all
        select customer_id, date, amount from customer_credit_moves where company_id = ${companyId} and status = 'N'
      ), agg as (
        select cid,
          coalesce(sum(v) filter (where date < ${from}), 0) as opening,
          coalesce(sum(v) filter (where date between ${from} and ${to} and v > 0), 0) as debit,
          coalesce(-sum(v) filter (where date between ${from} and ${to} and v < 0), 0) as credit,
          coalesce(sum(v) filter (where date <= ${to}), 0) as balance,
          count(*) filter (where date between ${from} and ${to}) as movs,
          max(date) filter (where date <= ${to}) as last_date
        from mv group by cid
      )
      select c.id, c.code, c.name, c.tax_id as "taxId", a.opening, a.debit, a.credit, a.balance, a.movs, a.last_date as "lastDate",
        coalesce((select sum(open_amount) from documents d where d.customer_id = c.id and d.company_id = ${companyId} and d.status = 'N' and d.open_amount > 0 and d.due_date < ${today}), 0) as overdue
      from agg a join customers c on c.id = a.cid
      where (a.balance <> 0 or a.movs > 0)
        ${salespersonId ? sql`and ${customerInPortfolio(salespersonId)}` : sql``}
        ${q ? sql`and (c.name ilike ${'%' + q + '%'} or c.code ilike ${'%' + q + '%'} or c.tax_id ilike ${'%' + q + '%'})` : sql``}
      order by a.balance desc`);
    return r.rows;
  }

  /** Conta corrente do cliente (documentos e recibos por ordem cronológica, com saldo). */
  async customerStatement(companyId: string, customerId: string, from?: string, to?: string) {
    const docConds: SQL[] = [
      eq(documents.companyId, companyId),
      eq(documents.customerId, customerId),
      eq(documents.status, 'N') as SQL,
      inArray(documents.documentType, ['FT', 'ND', 'NC', 'FR', 'FS']),
    ];
    const rcConds: SQL[] = [eq(receipts.companyId, companyId), eq(receipts.customerId, customerId), eq(receipts.status, 'N')];
    const docs = await this.db
      .select({
        id: documents.id,
        date: documents.date,
        fullNumber: documents.fullNumber,
        type: documents.documentType,
        gross: documents.grossTotal,
        due: documents.dueDate,
        open: documents.openAmount,
        entry: documents.systemEntryDate,
      })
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
      if (d.type === 'FT' || d.type === 'ND')
        movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: g.toFixed(2), credit: '0.00', dueDate: d.due, openAmount: d.open, entry: d.entry });
      else if (d.type === 'NC')
        movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: '0.00', credit: g.toFixed(2), dueDate: null, openAmount: d.open, entry: d.entry });
      else {
        // FR/FS: débito e crédito simultâneos (pago no ato)
        movs.push({ id: d.id, date: d.date, fullNumber: d.fullNumber, type: d.type, debit: g.toFixed(2), credit: g.toFixed(2), dueDate: null, openAmount: '0.00', entry: d.entry });
      }
    }
    for (const r of rcs)
      movs.push({ id: r.id, date: r.date, fullNumber: r.fullNumber, type: 'RC', debit: '0.00', credit: dec(r.amount).toFixed(2), dueDate: null, openAmount: null, entry: r.entry });
    // valores recebidos a mais: crédito do cliente (sem IVA), depois compensado num recibo ou devolvido
    const crs = await this.db
      .select({ c: customerCredits, rc: receipts.fullNumber, rcEntry: receipts.systemEntryDate })
      .from(customerCredits)
      .leftJoin(receipts, eq(receipts.id, customerCredits.receiptId))
      .where(and(eq(customerCredits.companyId, companyId), eq(customerCredits.customerId, customerId), eq(customerCredits.status, 'N')));
    for (const { c, rc, rcEntry } of crs)
      movs.push({
        id: c.receiptId ?? c.id,
        date: c.date,
        fullNumber: `Valor recebido a mais${rc ? ` (${rc})` : ''}`,
        type: 'CR',
        debit: '0.00',
        credit: dec(c.amount).toFixed(2),
        dueDate: null,
        openAmount: dec(c.openAmount).neg().toFixed(2),
        entry: new Date((rcEntry ?? c.createdAt).getTime() + 1),
      });
    const cms = await this.db
      .select({ m: customerCreditMoves, rc: receipts.fullNumber, rcEntry: receipts.systemEntryDate })
      .from(customerCreditMoves)
      .leftJoin(receipts, eq(receipts.id, customerCreditMoves.receiptId))
      .where(and(eq(customerCreditMoves.companyId, companyId), eq(customerCreditMoves.customerId, customerId), eq(customerCreditMoves.status, 'N')));
    for (const { m, rc, rcEntry } of cms)
      movs.push({
        id: m.receiptId ?? m.id,
        date: m.date,
        fullNumber: m.kind === 'USE' ? `Crédito compensado${rc ? ` no ${rc}` : ''}` : 'Devolução ao cliente',
        type: m.kind === 'USE' ? 'CS' : 'DV',
        debit: dec(m.amount).toFixed(2),
        credit: '0.00',
        dueDate: null,
        openAmount: null,
        entry: new Date((rcEntry ?? m.createdAt).getTime() + 1),
      });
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
    const creditAvailable = crs.reduce((a, x) => a.plus(x.c.openAmount), new Decimal(0));
    return { openingBalance: opening.toFixed(2), balance: balance.toFixed(2), overdue: overdue.toFixed(2), creditAvailable: creditAvailable.toFixed(2), movements: out };
  }
}

function clean(a?: ShipAddress | null): ShipAddress {
  if (!a) return {};
  return Object.fromEntries(
    Object.entries(a)
      .filter(([, v]) => typeof v === 'string' && v.trim() !== '')
      .map(([k, v]) => [k, (v as string).trim()]),
  );
}
