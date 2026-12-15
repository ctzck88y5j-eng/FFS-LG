import Decimal from 'decimal.js';
import type { TaxSummary } from './totals';

/**
 * Conteúdo do código QR (Portaria 195/2020, especificações técnicas da AT).
 */
export interface QrInput {
  issuerTaxId: string;
  customerTaxId: string;
  customerCountry: string;
  documentType: string;
  status: string;
  date: string; // AAAA-MM-DD
  fullNumber: string;
  atcud: string;
  taxes: TaxSummary[];
  taxTotal: Decimal.Value;
  grossTotal: Decimal.Value;
  hashExcerpt: string;
  certificateNumber: string;
  otherInfo?: string;
}

const f = (v: Decimal.Value) => new Decimal(v).toFixed(2);

export function buildQrCodeString(q: QrInput): string {
  const parts: string[] = [
    `A:${q.issuerTaxId}`,
    `B:${q.customerTaxId || '999999990'}`,
    `C:${q.customerCountry || 'PT'}`,
    `D:${q.documentType}`,
    `E:${q.status}`,
    `F:${q.date.replace(/-/g, '')}`,
    `G:${q.fullNumber}`,
    `H:${q.atcud}`,
  ];

  // Agrupar por espaço fiscal (I = PT, J = PT-AC, K = PT-MA)
  const regions: Array<[string, string]> = [['PT', 'I'], ['PT-AC', 'J'], ['PT-MA', 'K']];
  let anyTax = false;
  const vatTaxes = q.taxes.filter((x) => x.taxCode !== 'OUT');
  for (const [region, letter] of regions) {
    const t = vatTaxes.filter((x) => x.taxRegion === region);
    if (!t.length) continue;
    anyTax = true;
    const sum = (code: string, field: 'base' | 'tax') =>
      t.filter((x) => x.taxCode === code).reduce((s, x) => s.plus(x[field]), new Decimal(0));
    parts.push(`${letter}1:${region}`);
    const ise = sum('ISE', 'base');
    const fields: Array<[number, Decimal]> = [
      [2, ise],
      [3, sum('RED', 'base')],
      [4, sum('RED', 'tax')],
      [5, sum('INT', 'base')],
      [6, sum('INT', 'tax')],
      [7, sum('NOR', 'base')],
      [8, sum('NOR', 'tax')],
    ];
    for (const [n, v] of fields) if (!v.isZero()) parts.push(`${letter}${n}:${f(v)}`);
  }
  if (!anyTax) parts.push('I1:0');
  // L: não sujeito / não tributável em IVA
  const notSubject = q.taxes.filter((x) => x.taxCode === 'OUT').reduce((s, x) => s.plus(x.base), new Decimal(0));
  if (!notSubject.isZero()) parts.push(`L:${f(notSubject)}`);

  parts.push(`N:${f(q.taxTotal)}`, `O:${f(q.grossTotal)}`, `Q:${q.hashExcerpt || '0'}`, `R:${q.certificateNumber || '0'}`);
  if (q.otherInfo) parts.push(`S:${q.otherInfo}`);
  return parts.join('*');
}
