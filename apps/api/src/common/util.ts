import Decimal from 'decimal.js';

export const todayIso = (timeZone = 'Europe/Lisbon') =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const addDays = (iso: string, days: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const dec = (v: Decimal.Value | null | undefined) => new Decimal(v ?? 0);
export const s2 = (v: Decimal.Value) => new Decimal(v).toFixed(2);
export const s4 = (v: Decimal.Value) => new Decimal(v).toFixed(4);
export const s6 = (v: Decimal.Value) => new Decimal(v).toFixed(6);

/** Pesquisa simples sem acentos para ILIKE */
export const likePattern = (q: string) => `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
