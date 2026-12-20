import { sql, type SQL } from 'drizzle-orm';
import { addDays, todayIso } from '../../common/util';
import type { Database } from '../../database/database.module';

/** Filtro de período das análises, com período de comparação (homólogo ou anterior). */
export interface Period {
  from: string;
  to: string;
  pfrom: string;
  pto: string;
  compare: 'yoy' | 'prev' | 'none';
  /** day até ~2 meses, month acima */
  grain: 'day' | 'month';
}

const shiftYear = (iso: string, n: number) => {
  const y = Number(iso.slice(0, 4)) + n;
  const md = iso.slice(5);
  return md === '02-29' ? `${y}-02-28` : `${y}-${md}`;
};
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function parsePeriod(q: { from?: string; to?: string; compare?: string }): Period {
  const t = todayIso();
  const iso = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const to = iso(q.to) ?? t;
  const from = iso(q.from) ?? `${to.slice(0, 4)}-01-01`;
  const compare = q.compare === 'prev' || q.compare === 'none' ? q.compare : 'yoy';
  const len = daysBetween(from, to);
  const [pfrom, pto] = compare === 'prev' ? [addDays(from, -len - 1), addDays(from, -1)] : [shiftYear(from, -1), shiftYear(to, -1)];
  return { from, to, pfrom, pto, compare, grain: len <= 62 ? 'day' : 'month' };
}

/** Rótulos dos períodos de tendência (dias ou meses) do período atual, com a chave equivalente no de comparação. */
export function buckets(p: Period) {
  const out: Array<{ key: string; prevKey: string; label: string }> = [];
  if (p.grain === 'day') {
    for (let i = 0; i <= daysBetween(p.from, p.to); i++) {
      const d = addDays(p.from, i);
      out.push({ key: d, prevKey: addDays(p.pfrom, i), label: `${d.slice(8)}/${d.slice(5, 7)}` });
    }
  } else {
    let y = Number(p.from.slice(0, 4));
    let m = Number(p.from.slice(5, 7));
    let py = Number(p.pfrom.slice(0, 4));
    let pm = Number(p.pfrom.slice(5, 7));
    const end = p.to.slice(0, 7);
    const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    for (let guard = 0; guard < 120; guard++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (key > end) break;
      out.push({ key, prevKey: `${py}-${String(pm).padStart(2, '0')}`, label: `${MONTHS[m - 1]} ${String(y).slice(2)}` });
      m++;
      if (m > 12) ((m = 1), y++);
      pm++;
      if (pm > 12) ((pm = 1), py++);
    }
  }
  return out;
}

export const bucketOf = (p: Period, date: string) => (p.grain === 'day' ? date : date.slice(0, 7));

export async function rows<T = Record<string, any>>(db: Database, q: SQL) {
  const r = await db.execute(q);
  return r.rows as T[];
}

export const n = (v: unknown) => (v == null ? 0 : Number(v));
export const round2 = (v: number) => Math.round(v * 100) / 100;
export const pct = (a: number, b: number) => (b ? round2((a / b) * 100) : null);
export const growth = (cur: number, prev: number) => (prev ? round2(((cur - prev) / Math.abs(prev)) * 100) : null);

/** Soma por chave */
export class Agg<T extends Record<string, number>> {
  map = new Map<string, T>();
  constructor(private readonly zero: () => T) {}
  add(key: string, v: Partial<T>) {
    const cur = this.map.get(key) ?? this.zero();
    for (const k in v) (cur as any)[k] += v[k] ?? 0;
    this.map.set(key, cur);
    return cur;
  }
  get(key: string) {
    return this.map.get(key) ?? this.zero();
  }
  entries() {
    return [...this.map.entries()];
  }
}

export const inList = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );
