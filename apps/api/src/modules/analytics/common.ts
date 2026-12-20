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

/** Janela de N meses terminada no mês de `to`, e a mesma janela no ano anterior (29/02 tratado). */
export function evoWindow(to: string, monthsParam?: string) {
  const nMonths = Math.min(Math.max(Number(monthsParam) || 12, 3), 36);
  const [ey, em] = to.slice(0, 7).split('-').map(Number);
  const months: string[] = [];
  for (let i = nMonths - 1; i >= 0; i--) months.push(new Date(Date.UTC(ey, em - 1 - i, 1)).toISOString().slice(0, 7));
  const from = `${months[0]}-01`;
  const pfrom = `${Number(months[0].slice(0, 4)) - 1}${months[0].slice(4)}-01`;
  const [ty, tm, td] = to.split('-').map(Number);
  const pto = new Date(Date.UTC(ty - 1, tm - 1, Math.min(td, new Date(Date.UTC(ty - 1, tm, 0)).getUTCDate()))).toISOString().slice(0, 10);
  return { months, from, to, pfrom, pto };
}

export type EvoItem = { id: string; label: string; m: string; v: number };

/** Matriz entidade × mês, com o ano anterior, tendência (mínimos quadrados) e quem mais sobe/desce. */
export function evoBuild(months: string[], items: EvoItem[]) {
  const nMonths = months.length;
  const byKey = new Map<string, { id: string; label: string; cur: Map<string, number>; prev: Map<string, number> }>();
  for (const it of items) {
    const e = byKey.get(it.id) ?? { id: it.id, label: it.label, cur: new Map(), prev: new Map() };
    if (!e.label && it.label) e.label = it.label;
    const isCur = it.m >= months[0];
    const mm = isCur ? it.m : `${Number(it.m.slice(0, 4)) + 1}${it.m.slice(4)}`;
    const target = isCur ? e.cur : e.prev;
    target.set(mm, (target.get(mm) ?? 0) + it.v);
    byKey.set(it.id, e);
  }
  const half = Math.floor(nMonths / 2);
  const out = [...byKey.values()].map((e) => {
    const values = months.map((m) => round2(e.cur.get(m) ?? 0));
    const prevValues = months.map((m) => round2(e.prev.get(m) ?? 0));
    const total = values.reduce((a, b) => a + b, 0);
    const prevTotal = prevValues.reduce((a, b) => a + b, 0);
    const mean = total / nMonths;
    const xm = (nMonths - 1) / 2;
    let num = 0;
    let den = 0;
    values.forEach((y, x) => {
      num += (x - xm) * (y - mean);
      den += (x - xm) ** 2;
    });
    const slope = den ? num / den : 0;
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const idx = values.map((v, i) => (v !== 0 ? i : -1)).filter((i) => i >= 0);
    return {
      id: e.id,
      label: e.label || e.id,
      values,
      prevValues,
      total: round2(total),
      prevTotal: round2(prevTotal),
      growth: growth(total, prevTotal),
      trendPct: mean ? round2((slope / mean) * 100) : null,
      last3vsPrev3: growth(sum(values.slice(-3)), sum(values.slice(-6, -3))),
      halfGrowth: growth(sum(values.slice(half)), sum(values.slice(0, half))),
      activeMonths: idx.length,
      lastActive: idx.length ? months[idx[idx.length - 1]] : null,
    };
  });
  out.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const grand = months.map((_, i) => round2(out.reduce((s, r) => s + r.values[i], 0)));
  const grandPrev = months.map((_, i) => round2(out.reduce((s, r) => s + r.prevValues[i], 0)));
  const total = grand.reduce((a, b) => a + b, 0);
  const prevTotal = grandPrev.reduce((a, b) => a + b, 0);
  const movers = out.filter((r) => r.prevTotal !== 0 || r.total !== 0).map((r) => ({ id: r.id, label: r.label, delta: round2(r.total - r.prevTotal), growth: r.growth }));
  return {
    months,
    rows: out.slice(0, 200),
    count: out.length,
    total: { values: grand, prevValues: grandPrev, total: round2(total), prevTotal: round2(prevTotal), growth: growth(total, prevTotal) },
    risers: [...movers]
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 8)
      .filter((r) => r.delta > 0),
    fallers: [...movers]
      .sort((a, b) => a.delta - b.delta)
      .slice(0, 8)
      .filter((r) => r.delta < 0),
  };
}
