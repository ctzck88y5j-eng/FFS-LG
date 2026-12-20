import { sql } from 'drizzle-orm';
import type { Tx } from '../../database/database.module';
import type { PurchasePolicies } from './purchase-settings';

type Row = Record<string, any>;
const rows = async (tx: Tx, q: ReturnType<typeof sql>): Promise<Row[]> => ((await tx.execute(q)) as any).rows;
const r2 = (v: number) => Math.round(v * 100) / 100;

export type InvoiceCheck = {
  documentId: string;
  /** OK, DIFF (diferenças fora da tolerância), NOORDER (sem encomenda/receção, quando a política o exige) */
  status: 'OK' | 'DIFF' | 'NOORDER';
  origin: string | null;
  priceDiff: number;
  qtyDiff: number;
  lines: Array<{
    lineNumber: number;
    code: string;
    description: string;
    unit: string;
    qty: number;
    refQty: number | null;
    price: number;
    refPrice: number | null;
    pricePct: number | null;
    qtyPct: number | null;
    value: number;
    issue: string;
  }>;
};

/**
 * Conferência de faturas (3 vias): cada linha é comparada com a linha de origem (receção ou encomenda)
 * em preço líquido por unidade base e quantidade. As diferenças fora da tolerância marcam a fatura.
 */
export async function checkInvoices(tx: Tx, companyId: string, documentIds: string[], pol: PurchasePolicies): Promise<Map<string, InvoiceCheck>> {
  const out = new Map<string, InvoiceCheck>();
  if (!documentIds.length) return out;
  const ids = sql.join(
    documentIds.map((i) => sql`${i}::uuid`),
    sql`, `,
  );
  const ls = await rows(
    tx,
    sql`select l.document_id, l.line_number, l.product_code, l.description, l.unit, l.quantity::float8 q, l.unit_factor::float8 f,
          (l.unit_cost * (100 - l.discount_pct) / 100)::float8 p, l.difference_reason,
          o.quantity::float8 oq, o.unit_factor::float8 ofac, (o.unit_cost * (100 - o.discount_pct) / 100)::float8 op,
          od.document_type odt, od.full_number ofn, d.origin_id
        from purchase_lines l join purchase_documents d on d.id = l.document_id
        left join purchase_lines o on o.id = l.origin_line_id
        left join purchase_documents od on od.id = o.document_id
        where d.company_id = ${companyId} and d.id in (${ids})
        order by l.line_number`,
  );
  const docs = await rows(tx, sql`select d.id, (select full_number from purchase_documents o where o.id = d.origin_id) ofn from purchase_documents d where d.id in (${ids})`);
  const tolP = Number(pol.priceTolerancePct) || 0;
  const tolQ = Number(pol.qtyTolerancePct) || 0;
  for (const d of docs) out.set(d.id, { documentId: d.id, status: 'OK', origin: d.ofn ?? null, priceDiff: 0, qtyDiff: 0, lines: [] });
  for (const l of ls) {
    const c = out.get(l.document_id)!;
    const baseQ = l.q * l.f;
    const baseP = l.f ? l.p / l.f : l.p;
    let refQ: number | null = null;
    let refP: number | null = null;
    if (l.oq != null) {
      refQ = l.oq * l.ofac;
      refP = l.ofac ? l.op / l.ofac : l.op;
    }
    const pricePct = refP ? ((baseP - refP) / refP) * 100 : null;
    const qtyPct = refQ ? ((baseQ - refQ) / refQ) * 100 : null;
    const issues: string[] = [];
    let value = 0;
    if (pricePct != null && Math.abs(pricePct) > tolP + 1e-9) {
      issues.push(pricePct > 0 ? 'Preço acima do acordado' : 'Preço abaixo do acordado');
      value += (baseP - refP!) * baseQ;
      c.priceDiff += (baseP - refP!) * baseQ;
    }
    if (qtyPct != null && Math.abs(qtyPct) > tolQ + 1e-9) {
      issues.push(qtyPct > 0 ? 'Faturado a mais' : 'Faturado a menos');
      value += (baseQ - refQ!) * (refP ?? baseP);
      c.qtyDiff += (baseQ - refQ!) * (refP ?? baseP);
    }
    if (l.oq == null && !l.origin_id && pol.requireOrderForInvoice) issues.push('Sem encomenda nem receção');
    if (l.difference_reason) issues.push(`Diferença: ${l.difference_reason}`);
    c.lines.push({
      lineNumber: l.line_number,
      code: l.product_code,
      description: l.description,
      unit: l.unit,
      qty: l.q,
      refQty: refQ != null && l.f ? refQ / l.f : null,
      price: l.p,
      refPrice: refP != null ? refP * l.f : null,
      pricePct: pricePct != null ? r2(pricePct) : null,
      qtyPct: qtyPct != null ? r2(qtyPct) : null,
      value: r2(value),
      issue: issues.join(' · '),
    });
  }
  for (const c of out.values()) {
    c.priceDiff = r2(c.priceDiff);
    c.qtyDiff = r2(c.qtyDiff);
    if (c.lines.some((l) => l.issue && !l.issue.startsWith('Sem encomenda'))) c.status = 'DIFF';
    else if (c.lines.some((l) => l.issue.startsWith('Sem encomenda'))) c.status = 'NOORDER';
  }
  return out;
}
