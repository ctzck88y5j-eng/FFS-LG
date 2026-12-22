import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import iconv from 'iconv-lite';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { create } from 'xmlbuilder2';
import { validateSaft } from './fiscal/saft-validate';
import type { XMLBuilder } from 'xmlbuilder2/lib/interfaces';
import { bad } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { config } from '../../config';
import { type Database, InjectDb } from '../../database/database.module';
import { companies, customers, documentLines, documents, products, receiptLines, receipts, suppliers, taxRates, users } from '../../database/schema';
import { DOCUMENT_TYPES, type DocumentType } from './fiscal/document-types';
import { formatSystemEntryDate } from './fiscal/signature';

const a2 = (v: Decimal.Value) => new Decimal(v).toFixed(2);
const a6 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(6).toString();
const TAX_DESC: Record<string, string> = { NOR: 'Taxa normal', INT: 'Taxa intermédia', RED: 'Taxa reduzida', ISE: 'Isento', OUT: 'Outros' };

/**
 * Ficheiro SAF-T (PT) versão 1.04_01 — faturação (TaxAccountingBasis "F").
 * Codificação Windows-1252, conforme exigido pela AT.
 */
@Injectable()
export class SaftService {
  constructor(@InjectDb() private readonly db: Database) {}

  async generate(companyId: string, from: string, to: string): Promise<{ filename: string; content: Buffer; xml: string }> {
    if (!from || !to || from > to) throw bad('Período inválido');
    if (from.slice(0, 4) !== to.slice(0, 4)) throw bad('O período tem de estar dentro do mesmo ano fiscal');

    const [company] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    if (company.isSandbox) throw bad('A empresa de testes não exporta SAF-T: os documentos emitidos nela não têm valor fiscal.');
    const docs = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.imported, false), gte(documents.date, from), lte(documents.date, to)))
      .orderBy(documents.documentType, documents.seriesId, documents.number);
    const docIds = docs.map((d) => d.id);
    const lines = docIds.length ? await this.db.select().from(documentLines).where(inArray(documentLines.documentId, docIds)).orderBy(documentLines.lineNumber) : [];
    const linesByDoc = new Map<string, typeof lines>();
    lines.forEach((l) => linesByDoc.set(l.documentId, [...(linesByDoc.get(l.documentId) ?? []), l]));
    const rcs = await this.db
      .select()
      .from(receipts)
      .where(and(eq(receipts.companyId, companyId), gte(receipts.date, from), lte(receipts.date, to)))
      .orderBy(receipts.seriesId, receipts.number);
    const rcLines = rcs.length
      ? await this.db
          .select({ receiptId: receiptLines.receiptId, amount: receiptLines.amount, fullNumber: documents.fullNumber, date: documents.date, documentType: documents.documentType })
          .from(receiptLines)
          .innerJoin(documents, eq(documents.id, receiptLines.documentId))
          .where(
            inArray(
              receiptLines.receiptId,
              rcs.map((r) => r.id),
            ),
          )
      : [];

    const customerIds = [...new Set([...docs.map((d) => d.customerId), ...rcs.map((r) => r.customerId)].filter((x): x is string => !!x))];
    const custRows = customerIds.length ? await this.db.select().from(customers).where(inArray(customers.id, customerIds)) : [];
    const custCode = new Map(custRows.map((c) => [c.id, c.code]));
    const supplierIds = [...new Set(docs.map((d) => d.supplierId).filter((x): x is string => !!x))];
    const supRows = supplierIds.length ? await this.db.select().from(suppliers).where(inArray(suppliers.id, supplierIds)) : [];
    const supCode = new Map(supRows.map((x) => [x.id, x.code]));
    /** GA sem cliente: a própria empresa como destinatário */
    const OWN = 'EMPRESA';
    const needsOwn = docs.some((d) => !d.customerId && !d.supplierId);
    const customerIdOf = (id: string | null) => (id ? (custCode.get(id) ?? 'CF') : OWN);
    const productIds = [...new Set(lines.map((l) => l.productId).filter((x): x is string => !!x))];
    const prodRows = productIds.length ? await this.db.select().from(products).where(inArray(products.id, productIds)) : [];
    const rates = await this.db.select().from(taxRates).where(eq(taxRates.companyId, companyId));
    const userRows = await this.db.select({ id: users.id, email: users.email }).from(users);
    const sourceId = (id?: string | null) => (userRows.find((u) => u.id === id)?.email ?? 'Sistema').slice(0, 30);
    const dt = (d: Date | null | undefined) => formatSystemEntryDate(d ?? new Date());

    const root = create({ version: '1.0', encoding: 'Windows-1252' }).ele('AuditFile', { xmlns: 'urn:OECD:StandardAuditFile-Tax:PT_1.04_01' });

    // Header
    const h = root.ele('Header');
    h.ele('AuditFileVersion').txt('1.04_01');
    h.ele('CompanyID').txt(company.commercialRegistry ? `${company.commercialRegistry} ${company.taxId}`.slice(0, 50) : company.taxId);
    h.ele('TaxRegistrationNumber').txt(company.taxId);
    h.ele('TaxAccountingBasis').txt('F');
    h.ele('CompanyName').txt(company.name);
    this.address(h.ele('CompanyAddress'), company.address, company.city, company.postalCode, company.country, false);
    h.ele('FiscalYear').txt(from.slice(0, 4));
    h.ele('StartDate').txt(from);
    h.ele('EndDate').txt(to);
    h.ele('CurrencyCode').txt('EUR');
    h.ele('DateCreated').txt(todayIso());
    h.ele('TaxEntity').txt('Global');
    h.ele('ProductCompanyTaxID').txt(config.software.producerTaxId);
    h.ele('SoftwareCertificateNumber').txt(config.software.certificateNumber || '0');
    h.ele('ProductID').txt(`${config.software.name}/${config.software.name}`);
    h.ele('ProductVersion').txt(config.software.version);
    if (company.phone) h.ele('Telephone').txt(company.phone.slice(0, 20));
    if (company.email) h.ele('Email').txt(company.email);
    if (company.website) h.ele('Website').txt(company.website);

    // MasterFiles
    const mf = root.ele('MasterFiles');
    for (const c of custRows.sort((a, b) => a.code.localeCompare(b.code))) {
      const ce = mf.ele('Customer');
      ce.ele('CustomerID').txt(c.code);
      ce.ele('AccountID').txt('Desconhecido');
      ce.ele('CustomerTaxID').txt(c.taxId);
      ce.ele('CompanyName').txt(c.name);
      this.address(ce.ele('BillingAddress'), c.address, c.city, c.postalCode, c.country, true);
      if (c.phone) ce.ele('Telephone').txt(c.phone.slice(0, 20));
      if (c.email) ce.ele('Email').txt(c.email);
      ce.ele('SelfBillingIndicator').txt('0');
    }
    if (needsOwn) {
      const ce = mf.ele('Customer');
      ce.ele('CustomerID').txt(OWN);
      ce.ele('AccountID').txt('Desconhecido');
      ce.ele('CustomerTaxID').txt(company.taxId);
      ce.ele('CompanyName').txt(company.name);
      this.address(ce.ele('BillingAddress'), company.address, company.city, company.postalCode, company.country, true);
      ce.ele('SelfBillingIndicator').txt('0');
    }
    for (const x of supRows.sort((a, b) => a.code.localeCompare(b.code))) {
      const se = mf.ele('Supplier');
      se.ele('SupplierID').txt(x.code);
      se.ele('AccountID').txt('Desconhecido');
      se.ele('SupplierTaxID').txt(x.taxId || '999999990');
      se.ele('CompanyName').txt(x.name);
      this.address(se.ele('BillingAddress'), x.address, x.city, x.postalCode, x.country, true);
      if (x.phone) se.ele('Telephone').txt(x.phone.slice(0, 20));
      if (x.email) se.ele('Email').txt(x.email);
      se.ele('SelfBillingIndicator').txt('0');
    }
    for (const p of prodRows.sort((a, b) => a.code.localeCompare(b.code))) {
      const pe = mf.ele('Product');
      pe.ele('ProductType').txt(p.type);
      pe.ele('ProductCode').txt(p.code);
      if (p.family) pe.ele('ProductGroup').txt(p.family.slice(0, 50));
      pe.ele('ProductDescription').txt(p.description);
      pe.ele('ProductNumberCode').txt(p.barcode || p.code);
    }
    const tt = mf.ele('TaxTable');
    for (const r of rates) {
      const te = tt.ele('TaxTableEntry');
      te.ele('TaxType').txt('IVA');
      te.ele('TaxCountryRegion').txt(r.region);
      te.ele('TaxCode').txt(r.code);
      te.ele('Description').txt(r.description || TAX_DESC[r.code]);
      te.ele('TaxPercentage').txt(a2(r.percentage));
    }

    const sd = root.ele('SourceDocuments');

    // SalesInvoices
    const invoices = docs.filter((d) => DOCUMENT_TYPES[d.documentType as DocumentType]?.category === 'invoice');
    const working = docs.filter((d) => DOCUMENT_TYPES[d.documentType as DocumentType]?.category === 'working');
    const movements = docs.filter((d) => DOCUMENT_TYPES[d.documentType as DocumentType]?.category === 'movement');
    const sums = (list: typeof docs) => {
      let debit = new Decimal(0);
      let credit = new Decimal(0);
      for (const d of list) {
        if (d.status === 'A') continue;
        if (d.documentType === 'NC') debit = debit.plus(d.netTotal);
        else credit = credit.plus(d.netTotal);
      }
      return { debit, credit };
    };
    const docRef = new Map(docs.map((d) => [d.id, d]));
    const originOf = async (id: string | null) => {
      if (!id) return null;
      if (docRef.has(id)) return docRef.get(id)!;
      const [o] = await this.db.select().from(documents).where(eq(documents.id, id));
      if (o) docRef.set(id, o);
      return o ?? null;
    };

    if (invoices.length) {
      const si = sd.ele('SalesInvoices');
      const s = sums(invoices);
      si.ele('NumberOfEntries').txt(String(invoices.length));
      si.ele('TotalDebit').txt(a2(s.debit));
      si.ele('TotalCredit').txt(a2(s.credit));
      for (const d of invoices) {
        const inv = si.ele('Invoice');
        inv.ele('InvoiceNo').txt(d.fullNumber);
        inv.ele('ATCUD').txt(d.atcud);
        const st = inv.ele('DocumentStatus');
        st.ele('InvoiceStatus').txt(d.status);
        st.ele('InvoiceStatusDate').txt(dt(d.cancelledAt ?? d.systemEntryDate));
        if (d.status === 'A' && d.cancelReason) st.ele('Reason').txt(d.cancelReason.slice(0, 50));
        st.ele('SourceID').txt(sourceId(d.cancelledBy ?? d.createdBy));
        st.ele('SourceBilling').txt(d.sourceBilling || 'P');
        inv.ele('Hash').txt(d.hash);
        inv.ele('HashControl').txt(d.hashControl);
        inv.ele('Period').txt(String(Number(d.date.slice(5, 7))));
        inv.ele('InvoiceDate').txt(d.date);
        inv.ele('InvoiceType').txt(d.documentType);
        const sr = inv.ele('SpecialRegimes');
        sr.ele('SelfBillingIndicator').txt('0');
        sr.ele('CashVATSchemeIndicator').txt('0');
        sr.ele('ThirdPartiesBillingIndicator').txt('0');
        inv.ele('SourceID').txt(sourceId(d.createdBy));
        inv.ele('SystemEntryDate').txt(dt(d.systemEntryDate));
        inv.ele('CustomerID').txt(customerIdOf(d.customerId));
        const origin = await originOf(d.originDocumentId);
        for (const l of linesByDoc.get(d.id) ?? []) {
          this.line(inv, d, l, origin, d.documentType === 'NC' ? 'DebitAmount' : 'CreditAmount', true);
        }
        const tot = inv.ele('DocumentTotals');
        tot.ele('TaxPayable').txt(a2(d.taxTotal));
        tot.ele('NetTotal').txt(a2(d.netTotal));
        tot.ele('GrossTotal').txt(a2(d.grossTotal));
        if (d.paymentMethod && (d.documentType === 'FR' || d.documentType === 'FS')) {
          const pay = tot.ele('Payment');
          pay.ele('PaymentMechanism').txt(d.paymentMethod);
          pay.ele('PaymentAmount').txt(a2(d.grossTotal));
          pay.ele('PaymentDate').txt(d.date);
        }
      }
    }

    // MovementOfGoods (documentos de transporte)
    if (movements.length) {
      const mg = sd.ele('MovementOfGoods');
      const valid = movements.filter((d) => d.status !== 'A');
      const validLines = valid.flatMap((d) => linesByDoc.get(d.id) ?? []);
      mg.ele('NumberOfMovementLines').txt(String(validLines.length));
      mg.ele('TotalQuantityIssued').txt(validLines.reduce((acc, l) => acc.plus(l.quantity), new Decimal(0)).toString());
      for (const d of movements) {
        const m = mg.ele('StockMovement');
        m.ele('DocumentNumber').txt(d.fullNumber);
        m.ele('ATCUD').txt(d.atcud);
        const st = m.ele('DocumentStatus');
        st.ele('MovementStatus').txt(d.status === 'F' ? 'F' : d.status);
        st.ele('MovementStatusDate').txt(dt(d.cancelledAt ?? d.systemEntryDate));
        if (d.status === 'A' && d.cancelReason) st.ele('Reason').txt(d.cancelReason.slice(0, 50));
        st.ele('SourceID').txt(sourceId(d.cancelledBy ?? d.createdBy));
        st.ele('SourceBilling').txt(d.sourceBilling || 'P');
        m.ele('Hash').txt(d.hash);
        m.ele('HashControl').txt(d.hashControl);
        m.ele('Period').txt(String(Number(d.date.slice(5, 7))));
        m.ele('MovementDate').txt(d.date);
        m.ele('MovementType').txt(d.documentType);
        m.ele('SystemEntryDate').txt(dt(d.systemEntryDate));
        if (d.supplierId) m.ele('SupplierID').txt(supCode.get(d.supplierId) ?? 'Desconhecido');
        else m.ele('CustomerID').txt(customerIdOf(d.customerId));
        m.ele('SourceID').txt(sourceId(d.createdBy));
        if (d.notes) m.ele('MovementComments').txt(d.notes.slice(0, 60));
        const addr = (el: XMLBuilder, a: unknown) => {
          const x = (a ?? {}) as { address?: string; city?: string; postalCode?: string; country?: string };
          this.address(el.ele('Address'), x.address ?? '', x.city ?? '', x.postalCode ?? '', x.country ?? 'PT', true);
        };
        addr(m.ele('ShipTo'), d.shipTo);
        addr(m.ele('ShipFrom'), d.shipFrom);
        if (d.movementEndTime) m.ele('MovementEndTime').txt(dt(d.movementEndTime));
        m.ele('MovementStartTime').txt(dt(d.movementStartTime ?? d.systemEntryDate));
        if (d.atDocCodeId) m.ele('ATDocCodeID').txt(d.atDocCodeId);
        const origin = await originOf(d.originDocumentId);
        for (const l of linesByDoc.get(d.id) ?? []) this.line(m, d, l, origin, 'CreditAmount', false, true);
        const tot = m.ele('DocumentTotals');
        tot.ele('TaxPayable').txt(a2(d.taxTotal));
        tot.ele('NetTotal').txt(a2(d.netTotal));
        tot.ele('GrossTotal').txt(a2(d.grossTotal));
      }
    }

    // WorkingDocuments
    if (working.length) {
      const wd = sd.ele('WorkingDocuments');
      const s = sums(working);
      wd.ele('NumberOfEntries').txt(String(working.length));
      wd.ele('TotalDebit').txt(a2(s.debit));
      wd.ele('TotalCredit').txt(a2(s.credit));
      for (const d of working) {
        const w = wd.ele('WorkDocument');
        w.ele('DocumentNumber').txt(d.fullNumber);
        w.ele('ATCUD').txt(d.atcud);
        const st = w.ele('DocumentStatus');
        st.ele('WorkStatus').txt(d.status);
        st.ele('WorkStatusDate').txt(dt(d.cancelledAt ?? d.systemEntryDate));
        if (d.status === 'A' && d.cancelReason) st.ele('Reason').txt(d.cancelReason.slice(0, 50));
        st.ele('SourceID').txt(sourceId(d.cancelledBy ?? d.createdBy));
        st.ele('SourceBilling').txt(d.sourceBilling || 'P');
        w.ele('Hash').txt(d.hash);
        w.ele('HashControl').txt(d.hashControl);
        w.ele('Period').txt(String(Number(d.date.slice(5, 7))));
        w.ele('WorkDate').txt(d.date);
        w.ele('WorkType').txt(d.documentType);
        w.ele('SourceID').txt(sourceId(d.createdBy));
        w.ele('SystemEntryDate').txt(dt(d.systemEntryDate));
        w.ele('CustomerID').txt(customerIdOf(d.customerId));
        for (const l of linesByDoc.get(d.id) ?? []) this.line(w, d, l, null, 'CreditAmount', false);
        const tot = w.ele('DocumentTotals');
        tot.ele('TaxPayable').txt(a2(d.taxTotal));
        tot.ele('NetTotal').txt(a2(d.netTotal));
        tot.ele('GrossTotal').txt(a2(d.grossTotal));
      }
    }

    // Payments
    if (rcs.length) {
      const pm = sd.ele('Payments');
      let debit = new Decimal(0);
      let credit = new Decimal(0);
      for (const r of rcs) {
        if (r.status === 'A') continue;
        for (const l of rcLines.filter((x) => x.receiptId === r.id)) {
          if (dec(l.amount).lt(0)) debit = debit.plus(dec(l.amount).abs());
          else credit = credit.plus(l.amount);
        }
      }
      pm.ele('NumberOfEntries').txt(String(rcs.length));
      pm.ele('TotalDebit').txt(a2(debit));
      pm.ele('TotalCredit').txt(a2(credit));
      for (const r of rcs) {
        const p = pm.ele('Payment');
        p.ele('PaymentRefNo').txt(r.fullNumber);
        p.ele('ATCUD').txt(r.atcud);
        p.ele('Period').txt(String(Number(r.date.slice(5, 7))));
        p.ele('TransactionDate').txt(r.date);
        // RC só no regime de IVA de caixa (CashVATSchemeIndicator = 0): os restantes recibos são RG
        p.ele('PaymentType').txt('RG');
        const st = p.ele('DocumentStatus');
        st.ele('PaymentStatus').txt(r.status);
        st.ele('PaymentStatusDate').txt(dt(r.cancelledAt ?? r.systemEntryDate));
        if (r.status === 'A' && r.cancelReason) st.ele('Reason').txt(r.cancelReason.slice(0, 50));
        st.ele('SourceID').txt(sourceId(r.createdBy));
        st.ele('SourcePayment').txt('P');
        // meios de pagamento do valor liquidado: dinheiro e, se houver, compensação com créditos anteriores (CS).
        // O valor recebido a mais não liquida nenhum documento: fica como crédito do cliente, fora do recibo fiscal.
        const used = dec(r.creditUsed ?? 0);
        const paid = dec(r.amount).minus(used);
        const methods: Array<[string, Decimal]> = [];
        if (paid.gt(0)) methods.push([r.paymentMethod === 'CS' && used.gt(0) ? 'OU' : r.paymentMethod, paid]);
        if (used.gt(0)) methods.push(['CS', used]);
        if (!methods.length) methods.push([r.paymentMethod, dec(r.amount)]);
        for (const [mech, val] of methods) {
          const meth = p.ele('PaymentMethod');
          meth.ele('PaymentMechanism').txt(mech);
          meth.ele('PaymentAmount').txt(a2(val));
          meth.ele('PaymentDate').txt(r.date);
        }
        p.ele('SourceID').txt(sourceId(r.createdBy));
        p.ele('SystemEntryDate').txt(dt(r.systemEntryDate));
        p.ele('CustomerID').txt(customerIdOf(r.customerId));
        rcLines
          .filter((x) => x.receiptId === r.id)
          .forEach((l, i) => {
            const le = p.ele('Line');
            le.ele('LineNumber').txt(String(i + 1));
            const sdi = le.ele('SourceDocumentID');
            sdi.ele('OriginatingON').txt(l.fullNumber);
            sdi.ele('InvoiceDate').txt(l.date);
            if (dec(l.amount).lt(0)) le.ele('DebitAmount').txt(a2(dec(l.amount).abs()));
            else le.ele('CreditAmount').txt(a2(l.amount));
          });
        const tot = p.ele('DocumentTotals');
        tot.ele('TaxPayable').txt('0.00');
        tot.ele('NetTotal').txt(a2(r.amount));
        tot.ele('GrossTotal').txt(a2(r.amount));
      }
    }

    const xml = root.end({ prettyPrint: true });
    const filename = `SAFT-PT_${company.taxId}_${from}_${to}.xml`;
    return { filename, content: iconv.encode(xml, 'win1252'), xml };
  }

  /** Gera o ficheiro e valida-o contra o XSD oficial da AT */
  async check(companyId: string, from: string, to: string) {
    const { filename, xml } = await this.generate(companyId, from, to);
    const r = await validateSaft(xml.replace(/encoding="[^"]+"/i, 'encoding="UTF-8"'));
    return { filename, ...r, size: Buffer.byteLength(xml) };
  }

  private address(el: XMLBuilder, address: string, city: string, postalCode: string, country: string, allowUnknown: boolean) {
    const unk = allowUnknown ? 'Desconhecido' : '';
    el.ele('AddressDetail').txt(address || unk || 'N/D');
    el.ele('City').txt(city || unk || 'N/D');
    el.ele('PostalCode').txt(postalCode || unk || '0000-000');
    el.ele('Country').txt(country || 'PT');
  }

  private line(
    parent: XMLBuilder,
    d: typeof documents.$inferSelect,
    l: typeof documentLines.$inferSelect,
    origin: typeof documents.$inferSelect | null,
    amountTag: 'DebitAmount' | 'CreditAmount',
    withReferences: boolean,
    isMovement = false,
  ) {
    const le = parent.ele('Line');
    le.ele('LineNumber').txt(String(l.lineNumber));
    if (origin && ['OR', 'NE'].includes(origin.documentType)) {
      const or = le.ele('OrderReferences');
      or.ele('OriginatingON').txt(origin.fullNumber);
      or.ele('OrderDate').txt(origin.date);
    }
    le.ele('ProductCode').txt(l.productCode);
    le.ele('ProductDescription').txt(l.description);
    le.ele('Quantity').txt(new Decimal(l.quantity).toString());
    le.ele('UnitOfMeasure').txt(l.unit);
    // Preço unitário líquido de descontos de linha
    le.ele('UnitPrice').txt(a6(new Decimal(l.netAmount).div(l.quantity)));
    if (!isMovement) le.ele('TaxPointDate').txt(d.date);
    if (withReferences && origin && ['NC', 'ND'].includes(d.documentType)) {
      const ref = le.ele('References');
      ref.ele('Reference').txt(origin.fullNumber);
      if (d.reason) ref.ele('Reason').txt(d.reason.slice(0, 50));
    }
    le.ele('Description').txt(l.description);
    le.ele(amountTag).txt(a2(l.netAmount));
    const tax = le.ele('Tax');
    tax.ele('TaxType').txt('IVA');
    tax.ele('TaxCountryRegion').txt(l.taxRegion);
    tax.ele('TaxCode').txt(l.taxCode);
    tax.ele('TaxPercentage').txt(a2(l.taxPercentage));
    if (l.exemptionCode) {
      le.ele('TaxExemptionReason').txt((l.exemptionReason ?? '').slice(0, 60));
      le.ele('TaxExemptionCode').txt(l.exemptionCode);
    }
    if (!new Decimal(l.discountAmount).isZero()) le.ele('SettlementAmount').txt(a2(l.discountAmount));
  }
}
