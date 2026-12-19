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

// ─────────────── leitura (faturas de fornecedores) ───────────────

export interface ParsedQr {
  issuerTaxId: string;
  customerTaxId: string;
  documentType: string;
  status: string;
  date: string; // AAAA-MM-DD
  fullNumber: string;
  atcud: string;
  /** Bases e IVA por espaço fiscal e taxa (RED/INT/NOR/ISE) */
  taxes: Array<{ region: string; code: 'ISE' | 'RED' | 'INT' | 'NOR'; base: string; tax: string }>;
  notSubject: string;
  taxTotal: string;
  grossTotal: string;
}

/** Lê o conteúdo de um código QR de fatura português (A:…*B:…*…). Devolve null se não for um QR da AT. */
export function parseQrCodeString(raw: string): ParsedQr | null {
  const map = new Map<string, string>();
  for (const part of (raw ?? '').trim().split('*')) {
    const i = part.indexOf(':');
    if (i > 0) map.set(part.slice(0, i).trim().toUpperCase(), part.slice(i + 1).trim());
  }
  const need = ['A', 'B', 'D', 'F', 'G', 'O'];
  if (need.some((k) => !map.has(k))) return null;
  const n = (v?: string) => {
    const d = new Decimal((v ?? '0').replace(',', '.') || '0');
    return d.toFixed(2);
  };
  const ymd = map.get('F')!;
  if (!/^\d{8}$/.test(ymd)) return null;
  const taxes: ParsedQr['taxes'] = [];
  for (const letter of ['I', 'J', 'K']) {
    const region = map.get(`${letter}1`);
    if (!region || region === '0') continue;
    const add = (code: ParsedQr['taxes'][number]['code'], b: number, t?: number) => {
      const base = map.get(`${letter}${b}`);
      if (base == null) return;
      taxes.push({ region, code, base: n(base), tax: t ? n(map.get(`${letter}${t}`)) : '0.00' });
    };
    add('ISE', 2);
    add('RED', 3, 4);
    add('INT', 5, 6);
    add('NOR', 7, 8);
  }
  try {
    return {
      issuerTaxId: map.get('A')!,
      customerTaxId: map.get('B')!,
      documentType: map.get('D')!,
      status: map.get('E') ?? 'N',
      date: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
      fullNumber: map.get('G')!,
      atcud: map.get('H') ?? '',
      taxes,
      notSubject: n(map.get('L')),
      taxTotal: n(map.get('N')),
      grossTotal: n(map.get('O')),
    };
  } catch {
    return null;
  }
}
