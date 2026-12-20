import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { compact, eur, qty } from '../lib/format';
import { Exportable } from './ui';

/**
 * Kit de gráficos das análises (SVG/HTML, sem bibliotecas).
 * Cores: série atual oliva #6a7d1e e comparação azul #2f6fb0 (par validado para daltonismo);
 * várias categorias pela paleta validada (ordem fixa); intensidades numa só cor (oliva claro → escuro).
 * Cada gráfico tem tooltip e vista em tabela (exportável para Excel/PDF).
 */
export const C_CUR = '#6a7d1e';
export const C_PREV = '#2f6fb0';
export const CATEGORICAL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const C_GOOD = '#2e7d32';
export const C_BAD = '#c62828';
const GRID = '#e7e9e1';
const AXIS = '#c2c6b8';

export type Fmt = (v: number) => string;
export const fmtEur: Fmt = (v) => eur(v);
export const fmtEur0: Fmt = (v) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v)} €`;
export const fmtQty: Fmt = (v) => qty(v);
export const fmtPct: Fmt = (v) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(v)}%`;
export const fmtInt: Fmt = (v) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v);
export const fmtDays: Fmt = (v) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v)} d.`;

function useWidth<T extends HTMLElement>(initial = 640) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setW(ref.current.clientWidth || initial);
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [initial]);
  return [ref, w] as const;
}

function niceStep(raw: number) {
  if (raw <= 0 || !isFinite(raw)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
export function scale(values: number[], count = 4) {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const step = niceStep((hi - lo || 1) / count);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step || step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { min, max, ticks };
}

/** Variação em % com seta e sinal (nunca só cor) */
export function Delta({ cur, prev, invert, suffix, abs }: { cur: number; prev: number | null | undefined; invert?: boolean; suffix?: string; abs?: boolean }) {
  if (prev == null || (!prev && !cur)) return <span className="delta muted">—</span>;
  if (abs) {
    const d = cur - prev;
    const good = invert ? d < 0 : d > 0;
    return (
      <span className={`delta ${d === 0 ? '' : good ? 'up' : 'down'}`}>
        {d > 0 ? '▲' : d < 0 ? '▼' : '='} {d > 0 ? '+' : ''}
        {new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(d)}
        {suffix ?? ' p.p.'}
      </span>
    );
  }
  if (!prev) return <span className="delta up">novo</span>;
  const g = ((cur - prev) / Math.abs(prev)) * 100;
  const good = invert ? g < 0 : g > 0;
  return (
    <span className={`delta ${Math.abs(g) < 0.05 ? '' : good ? 'up' : 'down'}`}>
      {g > 0 ? '▲' : g < 0 ? '▼' : '='} {g > 0 ? '+' : ''}
      {new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(g)}%{suffix ?? ''}
    </span>
  );
}

export function Sparkline({ values, color = C_CUR, w = 110, h = 30 }: { values: number[]; color?: string; w?: number; h?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i: number) => (i / (values.length - 1)) * (w - 4) + 2;
  const y = (v: number) => h - 3 - ((v - min) / (max - min || 1)) * (h - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg width={w} height={h} className="spark" aria-hidden>
      <path d={`${d}L${x(values.length - 1)},${h}L${x(0)},${h}Z`} fill={color} opacity={0.1} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.4} fill={color} />
    </svg>
  );
}

/** Mosaico de indicador: valor, variação face à comparação e minigráfico */
export function Kpi({
  label,
  value,
  prev,
  fmt = fmtEur0,
  spark,
  invert,
  sub,
  deltaAbs,
  hint,
  onClick,
  tone,
}: {
  label: string;
  value: number | null | undefined;
  prev?: number | null;
  fmt?: Fmt;
  spark?: number[];
  invert?: boolean;
  sub?: ReactNode;
  deltaAbs?: boolean;
  hint?: string;
  onClick?: () => void;
  tone?: 'warn' | 'bad' | 'good';
}) {
  return (
    <div className={`kpi ${onClick ? 'clickable' : ''} ${tone ?? ''}`} onClick={onClick} title={hint}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value == null ? '—' : fmt(value)}</div>
      <div className="kpi-foot">
        {prev !== undefined && <Delta cur={value ?? 0} prev={prev} invert={invert} abs={deltaAbs} />}
        {sub && <span className="muted small">{sub}</span>}
      </div>
      {spark && spark.length > 1 && (
        <div className="kpi-spark">
          <Sparkline values={spark} />
        </div>
      )}
    </div>
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return <div className="kpi-grid">{children}</div>;
}

type Col<T> = { h: string; r: (t: T) => ReactNode; num?: boolean };
/** Cartão de gráfico com título, ações e alternância gráfico ⇄ tabela (exportável) */
export function ChartCard<T>({
  title,
  sub,
  actions,
  children,
  table,
  span,
  minHeight,
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  table?: { rows: T[]; columns: Col<T>[]; title?: string };
  span?: 1 | 2 | 3;
  minHeight?: number;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`card chart-card span-${span ?? 1}`} style={{ minHeight }}>
      <header className="chart-head">
        <div>
          <h3>{title}</h3>
          {sub && <div className="muted small">{sub}</div>}
        </div>
        <div className="row no-print" style={{ gap: 6 }}>
          {actions}
          {table && (
            <button className="btn small ghost" onClick={() => setAsTable((v) => !v)} title={asTable ? 'Ver gráfico' : 'Ver os dados em tabela'}>
              {asTable ? '📈 Gráfico' : '▦ Tabela'}
            </button>
          )}
        </div>
      </header>
      {asTable && table ? (
        <Exportable title={table.title ?? (typeof title === 'string' ? title : undefined)}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c.h} className={c.num ? 'num' : ''}>
                      {c.h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {table.columns.map((c) => (
                      <td key={c.h} className={c.num ? 'num' : ''}>
                        {c.r(r)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Exportable>
      ) : (
        <>
          {children}
          {table && (
            // dados do gráfico, invisíveis, para a exportação da análise completa para Excel
            <div hidden className="xl-src" data-xl-title={table.title ?? (typeof title === 'string' ? title : '')}>
              <table>
                <thead>
                  <tr>
                    {table.columns.map((c) => (
                      <th key={c.h} className={c.num ? 'num' : ''}>
                        {c.h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((r, i) => (
                    <tr key={i}>
                      {table.columns.map((c) => (
                        <td key={c.h} className={c.num ? 'num' : ''}>
                          {c.r(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function Legend({ items }: { items: Array<{ label: string; color: string; dashed?: boolean }> }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label}>
          <i
            style={{
              background: i.dashed ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` : i.color,
              height: i.dashed ? 3 : 10,
              verticalAlign: i.dashed ? 2 : -1,
            }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

type Tip = { x: number; y: number; i: number } | null;
function Tooltip({ tip, width, children }: { tip: Tip; width: number; children: ReactNode }) {
  if (!tip) return null;
  return (
    <div className="tooltip" style={{ left: Math.max(4, Math.min(tip.x + 14, width - 220)), top: Math.max(0, tip.y - 12) }}>
      {children}
    </div>
  );
}
const Swatch = ({ c, dashed }: { c: string; dashed?: boolean }) => (
  <i style={{ display: 'inline-block', width: 10, height: dashed ? 3 : 10, background: c, borderRadius: 2, marginRight: 6, verticalAlign: dashed ? 2 : -1 }} />
);

export type Series = { name: string; values: Array<number | null>; color?: string; dashed?: boolean; area?: boolean };

/** Linhas (com área opcional), cruz de leitura e tooltip com todas as séries */
export function LineChart({ labels, series, fmt = fmtEur0, height = 240, yFmt }: { labels: string[]; series: Series[]; fmt?: Fmt; height?: number; yFmt?: Fmt }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const m = { t: 12, r: 12, b: 26, l: 54 };
  const iw = W - m.l - m.r;
  const ih = height - m.t - m.b;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const sc = scale(all.length ? all : [0]);
  const x = (i: number) => m.l + (labels.length <= 1 ? iw / 2 : (i / (labels.length - 1)) * iw);
  const y = (v: number) => m.t + ih - ((v - sc.min) / (sc.max - sc.min || 1)) * ih;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(iw / 58))));
  const path = (vals: Array<number | null>) => {
    let d = '';
    let pen = false;
    vals.forEach((v, i) => {
      if (v == null) return void (pen = false);
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s.name, color: s.color ?? CATEGORICAL[i], dashed: s.dashed }))} />}
      <svg
        width={W}
        height={height}
        role="img"
        onMouseLeave={() => setTip(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const px = e.clientX - r.left;
          const i = Math.max(0, Math.min(labels.length - 1, Math.round(((px - m.l) / (iw || 1)) * (labels.length - 1))));
          setTip({ x: px, y: e.clientY - r.top, i });
        }}
      >
        {sc.ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
            <text className="axis-label" x={m.l - 8} y={y(t) + 4} textAnchor="end">
              {(yFmt ?? compact)(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % every === 0 ? (
            <text key={i} className="axis-label" x={x(i)} y={height - 8} textAnchor="middle">
              {l}
            </text>
          ) : null,
        )}
        {series.map((s, si) => {
          const c = s.color ?? CATEGORICAL[si];
          const d = path(s.values);
          const firstI = s.values.findIndex((v) => v != null);
          let lastI = -1;
          s.values.forEach((v, i) => v != null && (lastI = i));
          return (
            <g key={s.name}>
              {s.area && d && <path d={`${d}L${x(lastI)},${y(Math.max(sc.min, 0))}L${x(firstI)},${y(Math.max(sc.min, 0))}Z`} fill={c} opacity={0.1} />}
              <path d={d} fill="none" stroke={c} strokeWidth={2} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })}
        {tip && (
          <g>
            <line x1={x(tip.i)} x2={x(tip.i)} y1={m.t} y2={m.t + ih} stroke={AXIS} />
            {series.map((s, si) =>
              s.values[tip.i] != null ? <circle key={s.name} cx={x(tip.i)} cy={y(s.values[tip.i]!)} r={4} fill={s.color ?? CATEGORICAL[si]} stroke="#fff" strokeWidth={2} /> : null,
            )}
          </g>
        )}
      </svg>
      <Tooltip tip={tip} width={W}>
        {tip && (
          <>
            <b>{labels[tip.i]}</b>
            {series.map((s, si) => (
              <div key={s.name}>
                <Swatch c={s.color ?? CATEGORICAL[si]} dashed={s.dashed} />
                {s.name}: <strong>{s.values[tip.i] == null ? '—' : fmt(s.values[tip.i]!)}</strong>
              </div>
            ))}
          </>
        )}
      </Tooltip>
    </div>
  );
}

/** Colunas agrupadas ou empilhadas */
export function ColumnChart({
  labels,
  series,
  fmt = fmtEur0,
  height = 240,
  stacked,
  onSelect,
  selected,
}: {
  labels: string[];
  series: Series[];
  fmt?: Fmt;
  height?: number;
  stacked?: boolean;
  onSelect?: (i: number) => void;
  selected?: number | null;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const m = { t: 12, r: 8, b: 26, l: 54 };
  const iw = W - m.l - m.r;
  const ih = height - m.t - m.b;
  const totals = labels.map((_, i) =>
    (stacked
      ? [series.reduce((s, x) => s + Math.max(0, x.values[i] ?? 0), 0), series.reduce((s, x) => s + Math.min(0, x.values[i] ?? 0), 0)]
      : series.map((s) => s.values[i] ?? 0)
    ).flat(),
  );
  const sc = scale(totals.flat());
  const y = (v: number) => m.t + ih - ((v - sc.min) / (sc.max - sc.min || 1)) * ih;
  const band = iw / Math.max(1, labels.length);
  const groups = stacked ? 1 : series.length;
  const bw = Math.max(2, Math.min(28, (band * 0.72 - (groups - 1) * 2) / groups));
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(iw / 50))));
  const rect = (x0: number, v0: number, v1: number, round: boolean) => {
    const top = y(Math.max(v0, v1));
    const bot = y(Math.min(v0, v1));
    const h = bot - top;
    if (h <= 0.2) return '';
    const r = round ? Math.min(4, h, bw / 2) : 0;
    if (v1 >= v0) return `M${x0},${bot} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${bot} Z`;
    return `M${x0},${top} V${bot - r} Q${x0},${bot} ${x0 + r},${bot} H${x0 + bw - r} Q${x0 + bw},${bot} ${x0 + bw},${bot - r} V${top} Z`;
  };
  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s.name, color: s.color ?? CATEGORICAL[i] }))} />}
      <svg width={W} height={height} role="img" onMouseLeave={() => setTip(null)}>
        {sc.ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
            <text className="axis-label" x={m.l - 8} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) => {
          const gx = m.l + i * band + (band - (bw * groups + (groups - 1) * 2)) / 2;
          let pos = 0;
          let neg = 0;
          return (
            <g key={i}>
              {(tip?.i === i || selected === i) && <rect x={m.l + i * band} y={m.t} width={band} height={ih} fill={selected === i ? '#e3e9cf' : '#f1f3ea'} />}
              {series.map((s, si) => {
                const v = s.values[i] ?? 0;
                const c = s.color ?? CATEGORICAL[si];
                if (stacked) {
                  const base = v >= 0 ? pos : neg;
                  const next = base + v;
                  if (v >= 0) pos = next;
                  else neg = next;
                  const isTop = si === series.length - 1 || series.slice(si + 1).every((x) => !(x.values[i] ?? 0) || Math.sign(x.values[i] ?? 0) !== Math.sign(v));
                  return <path key={s.name} d={rect(gx, base, next, isTop)} fill={c} stroke="#fff" strokeWidth={stacked ? 1 : 0} />;
                }
                return <path key={s.name} d={rect(gx + si * (bw + 2), 0, v, true)} fill={c} />;
              })}
              {i % every === 0 && (
                <text className="axis-label" x={m.l + i * band + band / 2} y={height - 8} textAnchor="middle">
                  {l}
                </text>
              )}
              <rect
                x={m.l + i * band}
                y={m.t}
                width={band}
                height={ih + m.b}
                fill="transparent"
                style={{ cursor: onSelect ? 'pointer' : undefined }}
                onClick={() => onSelect?.(i)}
                onMouseMove={(e) => {
                  const r = (e.currentTarget.ownerSVGElement as SVGElement).getBoundingClientRect();
                  setTip({ x: e.clientX - r.left, y: e.clientY - r.top, i });
                }}
              />
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} width={W}>
        {tip && (
          <>
            <b>{labels[tip.i]}</b>
            {series.map((s, si) => (
              <div key={s.name}>
                <Swatch c={s.color ?? CATEGORICAL[si]} />
                {s.name}: <strong>{fmt(s.values[tip.i] ?? 0)}</strong>
              </div>
            ))}
            {stacked && series.length > 1 && (
              <div>
                Total: <strong>{fmt(series.reduce((a, s) => a + (s.values[tip.i] ?? 0), 0))}</strong>
              </div>
            )}
          </>
        )}
      </Tooltip>
    </div>
  );
}

export type BarItem = { id: string; label: string; value: number; prev?: number; sub?: ReactNode; extra?: ReactNode };
/** Ranking em barras horizontais; clicar numa barra filtra a página (filtro cruzado) */
export function BarList({
  items,
  fmt = fmtEur0,
  onSelect,
  selected,
  limit = 10,
  color = C_CUR,
  showDelta = true,
  invert,
}: {
  items: BarItem[];
  fmt?: Fmt;
  onSelect?: (it: BarItem) => void;
  selected?: string | null;
  limit?: number;
  color?: string;
  showDelta?: boolean;
  invert?: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  const max = Math.max(1e-9, ...items.map((i) => Math.abs(i.value)), ...(showDelta ? items.map((i) => Math.abs(i.prev ?? 0)) : []));
  if (!items.length)
    return (
      <div className="muted small" style={{ padding: 12 }}>
        Sem dados no período.
      </div>
    );
  return (
    <div className="barlist">
      {shown.map((it, idx) => (
        <div
          key={it.id}
          className={`barlist-row ${onSelect ? 'clickable' : ''} ${selected === it.id ? 'selected' : ''}`}
          onClick={() => onSelect?.(it)}
          title={onSelect ? 'Clique para filtrar por este item' : undefined}
        >
          <div className="barlist-label">
            <span className="muted small">{idx + 1}.</span> {it.label}
            {it.sub && <div className="muted small">{it.sub}</div>}
          </div>
          <div className="barlist-bar">
            <div className="bar" style={{ width: `${(Math.abs(it.value) / max) * 100}%`, background: it.value < 0 ? C_BAD : color }} />
            {showDelta && it.prev != null && it.prev !== 0 && (
              <div className="bar-prev" style={{ left: `${(Math.abs(it.prev) / max) * 100}%` }} title={`Comparação: ${fmt(it.prev)}`} />
            )}
          </div>
          <div className="barlist-value">
            <strong>{fmt(it.value)}</strong>
            {showDelta && it.prev !== undefined && (
              <div>
                <Delta cur={it.value} prev={it.prev} invert={invert} />
              </div>
            )}
          </div>
          {it.extra && <div className="barlist-extra">{it.extra}</div>}
        </div>
      ))}
      {items.length > limit && (
        <button className="btn small ghost" onClick={() => setAll((v) => !v)}>
          {all ? 'Mostrar menos' : `Mostrar todos (${items.length})`}
        </button>
      )}
      {showDelta && items.some((i) => i.prev) && (
        <div className="muted small" style={{ marginTop: 6 }}>
          <span className="bar-prev-key" /> traço = valor no período de comparação
        </div>
      )}
    </div>
  );
}

/** Intensidade numa só cor (oliva claro → escuro) */
export function seqColor(t: number) {
  const a = [238, 241, 228];
  const b = [47, 58, 26];
  const k = Math.max(0, Math.min(1, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
}

/** Mapa de calor (linhas × colunas) */
export function Heatmap({ rows, cols, values, fmt = fmtEur0, sub }: { rows: string[]; cols: string[]; values: number[][]; fmt?: Fmt; sub?: (r: number, c: number) => string }) {
  const max = Math.max(1e-9, ...values.flat());
  if (!cols.length) return <div className="muted small">Sem dados no período.</div>;
  return (
    <div className="heatmap" style={{ gridTemplateColumns: `56px repeat(${cols.length}, minmax(26px, 1fr))` }}>
      <div />
      {cols.map((c) => (
        <div key={c} className="hm-col">
          {c}
        </div>
      ))}
      {rows.map((r, ri) => (
        <div key={r} style={{ display: 'contents' }}>
          <div className="hm-row">{r}</div>
          {cols.map((c, ci) => {
            const v = values[ri]?.[ci] ?? 0;
            const t = v / max;
            return (
              <div
                key={c}
                className="hm-cell"
                style={{ background: v ? seqColor(0.08 + t * 0.92) : '#f7f8f3', color: t > 0.55 ? '#fff' : 'var(--text)' }}
                title={`${r} · ${c}: ${fmt(v)}${sub ? ` · ${sub(ri, ci)}` : ''}`}
              >
                {v && cols.length <= 12 ? compact(v) : ''}
              </div>
            );
          })}
        </div>
      ))}
      <div className="hm-scale" style={{ gridColumn: `1 / span ${cols.length + 1}` }}>
        <span className="muted small">menos</span>
        <span className="hm-ramp" />
        <span className="muted small">mais</span>
      </div>
    </div>
  );
}

/** Cascata (ponte entre dois totais) */
export function Waterfall({ steps, fmt = fmtEur0, height = 240 }: { steps: Array<{ label: string; value: number; total?: boolean }>; fmt?: Fmt; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const m = { t: 18, r: 8, b: 34, l: 54 };
  const iw = W - m.l - m.r;
  const ih = height - m.t - m.b;
  let run = 0;
  const bars = steps.map((s) => {
    const start = s.total ? 0 : run;
    const end = s.total ? s.value : run + s.value;
    run = end;
    return { ...s, start, end };
  });
  const sc = scale(bars.flatMap((b) => [b.start, b.end]));
  const y = (v: number) => m.t + ih - ((v - sc.min) / (sc.max - sc.min || 1)) * ih;
  const band = iw / steps.length;
  const bw = Math.min(56, band * 0.62);
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={height} role="img" onMouseLeave={() => setTip(null)}>
        {sc.ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
            <text className="axis-label" x={m.l - 8} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x0 = m.l + i * band + (band - bw) / 2;
          const top = y(Math.max(b.start, b.end));
          const h = Math.max(1, Math.abs(y(b.start) - y(b.end)));
          const c = b.total ? C_PREV : b.value >= 0 ? C_GOOD : C_BAD;
          return (
            <g key={b.label} onMouseMove={(e) => setTip({ x: e.clientX - (e.currentTarget.ownerSVGElement as SVGElement).getBoundingClientRect().left, y: top, i })}>
              <rect x={x0} y={top} width={bw} height={h} rx={3} fill={c} />
              {i < bars.length - 1 && <line x1={x0 + bw} x2={x0 + band} y1={y(b.end)} y2={y(b.end)} stroke={AXIS} strokeDasharray="3 3" />}
              <text className="axis-label" x={x0 + bw / 2} y={top - 5} textAnchor="middle" style={{ fill: 'var(--text)', fontWeight: 600 }}>
                {b.total ? compact(b.value) : `${b.value >= 0 ? '+' : ''}${compact(b.value)}`}
              </text>
              <text className="axis-label" x={x0 + bw / 2} y={height - 18} textAnchor="middle">
                {b.label.length > 14 ? b.label.slice(0, 13) + '…' : b.label}
              </text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} width={W}>
        {tip && (
          <>
            <b>{steps[tip.i].label}</b>
            <div>{fmt(steps[tip.i].value)}</div>
          </>
        )}
      </Tooltip>
    </div>
  );
}

/** Funil de conversão */
export function Funnel({ stages, fmt = fmtInt }: { stages: Array<{ label: string; value: number; sub?: string }>; fmt?: Fmt }) {
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <div className="funnel">
      {stages.map((s, i) => (
        <div key={s.label} className="funnel-row">
          <div className="funnel-label">{s.label}</div>
          <div className="funnel-track">
            <div className="funnel-bar" style={{ width: `${Math.max(2, (s.value / max) * 100)}%`, background: seqColor(0.35 + (i / Math.max(1, stages.length - 1)) * 0.5) }}>
              <span>{fmt(s.value)}</span>
            </div>
          </div>
          <div className="funnel-conv muted small">{i > 0 && stages[i - 1].value ? `${Math.round((s.value / stages[i - 1].value) * 100)}% do anterior` : (s.sub ?? '')}</div>
        </div>
      ))}
    </div>
  );
}

/** Curva ABC / Pareto: % acumulado do valor vs % dos itens (eixo único em %) */
export function ParetoCurve({ points, height = 220 }: { points: Array<{ x: number; y: number }>; height?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const m = { t: 10, r: 12, b: 28, l: 40 };
  const iw = W - m.l - m.r;
  const ih = height - m.t - m.b;
  const x = (v: number) => m.l + (v / 100) * iw;
  const y = (v: number) => m.t + ih - (v / 100) * ih;
  const pts = [{ x: 0, y: 0 }, ...points];
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const a = points.find((p) => p.y >= 80);
  return (
    <div className="chart" ref={ref}>
      <svg
        width={W}
        height={height}
        onMouseLeave={() => setTip(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left - m.l) / iw) * 100;
          let i = points.findIndex((p) => p.x >= px);
          if (i < 0) i = points.length - 1;
          setTip({ x: e.clientX - r.left, y: e.clientY - r.top, i });
        }}
      >
        {[0, 20, 40, 60, 80, 100].map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
            <text className="axis-label" x={m.l - 6} y={y(t) + 4} textAnchor="end">
              {t}%
            </text>
            <text className="axis-label" x={x(t)} y={height - 10} textAnchor="middle">
              {t}%
            </text>
          </g>
        ))}
        <rect x={x(0)} y={m.t} width={a ? x(a.x) - x(0) : 0} height={ih} fill="#eef1e4" />
        <line x1={x(0)} y1={y(0)} x2={x(100)} y2={y(100)} stroke={AXIS} strokeDasharray="4 4" />
        <line x1={m.l} x2={W - m.r} y1={y(80)} y2={y(80)} stroke={C_PREV} strokeDasharray="3 3" />
        <text className="axis-label" x={W - m.r} y={y(80) - 4} textAnchor="end" style={{ fill: C_PREV }}>
          80% do valor
        </text>
        <path d={d} fill="none" stroke={C_CUR} strokeWidth={2.2} />
        {a && (
          <text className="axis-label" x={x(a.x) + 6} y={y(a.y) + 16} style={{ fill: 'var(--text)', fontWeight: 600 }}>
            {Math.round(a.x)}% dos itens fazem 80%
          </text>
        )}
        {tip && <circle cx={x(points[tip.i].x)} cy={y(points[tip.i].y)} r={4} fill={C_CUR} stroke="#fff" strokeWidth={2} />}
      </svg>
      <Tooltip tip={tip} width={W}>
        {tip && (
          <>
            <b>{fmtPct(points[tip.i].x)} dos itens</b>
            <div>{fmtPct(points[tip.i].y)} do valor</div>
          </>
        )}
      </Tooltip>
      <div className="muted small">Eixo horizontal: % dos itens (do maior para o menor). Eixo vertical: % acumulado do valor.</div>
    </div>
  );
}

/** Dispersão com quadrantes (ex.: margem vs volume) */
export function Scatter({
  points,
  xLabel,
  yLabel,
  fmtX = fmtEur0,
  fmtY = fmtPct,
  height = 300,
  xRef,
  yRef,
  quadrants,
  onSelect,
}: {
  points: Array<{ id: string; label: string; x: number; y: number; r?: number; color?: string }>;
  xLabel: string;
  yLabel: string;
  fmtX?: Fmt;
  fmtY?: Fmt;
  height?: number;
  xRef?: number;
  yRef?: number;
  quadrants?: [string, string, string, string];
  onSelect?: (id: string) => void;
}) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const m = { t: 16, r: 16, b: 40, l: 58 };
  const iw = W - m.l - m.r;
  const ih = height - m.t - m.b;
  const sx = scale(points.map((p) => p.x));
  const sy = scale(points.map((p) => p.y));
  const x = (v: number) => m.l + ((v - sx.min) / (sx.max - sx.min || 1)) * iw;
  const y = (v: number) => m.t + ih - ((v - sy.min) / (sy.max - sy.min || 1)) * ih;
  const rmax = Math.max(1, ...points.map((p) => p.r ?? 1));
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={height} onMouseLeave={() => setTip(null)}>
        {sy.ticks.map((t) => (
          <g key={'y' + t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text className="axis-label" x={m.l - 6} y={y(t) + 4} textAnchor="end">
              {fmtY(t)}
            </text>
          </g>
        ))}
        {sx.ticks.map((t) => (
          <text key={'x' + t} className="axis-label" x={x(t)} y={m.t + ih + 16} textAnchor="middle">
            {compact(t)}
          </text>
        ))}
        <text className="axis-label" x={m.l + iw / 2} y={height - 4} textAnchor="middle" style={{ fontWeight: 600 }}>
          {xLabel}
        </text>
        <text className="axis-label" transform={`translate(12 ${m.t + ih / 2}) rotate(-90)`} textAnchor="middle" style={{ fontWeight: 600 }}>
          {yLabel}
        </text>
        {xRef != null && <line x1={x(xRef)} x2={x(xRef)} y1={m.t} y2={m.t + ih} stroke={AXIS} strokeDasharray="4 4" />}
        {yRef != null && <line x1={m.l} x2={W - m.r} y1={y(yRef)} y2={y(yRef)} stroke={AXIS} strokeDasharray="4 4" />}
        {quadrants && xRef != null && yRef != null && (
          <g className="axis-label" style={{ fontWeight: 600 }}>
            <text x={W - m.r - 4} y={m.t + 12} textAnchor="end">
              {quadrants[0]}
            </text>
            <text x={m.l + 4} y={m.t + 12}>
              {quadrants[1]}
            </text>
            <text x={m.l + 4} y={m.t + ih - 6}>
              {quadrants[2]}
            </text>
            <text x={W - m.r - 4} y={m.t + ih - 6} textAnchor="end">
              {quadrants[3]}
            </text>
          </g>
        )}
        {points.map((p, i) => (
          <circle
            key={p.id}
            cx={x(p.x)}
            cy={y(p.y)}
            r={4 + Math.sqrt((p.r ?? 1) / rmax) * 10}
            fill={p.color ?? C_CUR}
            fillOpacity={0.55}
            stroke="#fff"
            strokeWidth={2}
            style={{ cursor: onSelect ? 'pointer' : undefined }}
            onClick={() => onSelect?.(p.id)}
            onMouseMove={(e) => setTip({ x: e.clientX - (e.currentTarget.ownerSVGElement as SVGElement).getBoundingClientRect().left, y: y(p.y), i })}
          />
        ))}
      </svg>
      <Tooltip tip={tip} width={W}>
        {tip && (
          <>
            <b>{points[tip.i].label}</b>
            <div>
              {xLabel}: {fmtX(points[tip.i].x)}
            </div>
            <div>
              {yLabel}: {fmtY(points[tip.i].y)}
            </div>
          </>
        )}
      </Tooltip>
    </div>
  );
}

/** Barra de progresso face a um objetivo */
export function Meter({ value, max, label, fmt = fmtEur0 }: { value: number; max: number; label?: string; fmt?: Fmt }) {
  const p = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="meter">
      <div className="meter-track">
        <div className="meter-bar" style={{ width: `${p}%` }} />
      </div>
      <div className="muted small">
        {label ?? ''} {fmt(value)} de {fmt(max)} ({Math.round(p)}%)
      </div>
    </div>
  );
}

/** Barra 100% (composição) */
export function MixBar({ parts, fmt = fmtEur0 }: { parts: Array<{ label: string; value: number }>; fmt?: Fmt }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  const shown = parts.length > 8 ? [...parts.slice(0, 7), { label: 'Outros', value: parts.slice(7).reduce((s, p) => s + p.value, 0) }] : parts;
  return (
    <div>
      <div className="mixbar">
        {shown.map((p, i) => (
          <div
            key={p.label}
            style={{ width: `${(Math.max(0, p.value) / total) * 100}%`, background: CATEGORICAL[i % 8] }}
            title={`${p.label}: ${fmt(p.value)} (${fmtPct((p.value / total) * 100)})`}
          />
        ))}
      </div>
      <Legend items={shown.map((p, i) => ({ label: `${p.label} ${fmtPct((p.value / total) * 100)}`, color: CATEGORICAL[i % 8] }))} />
    </div>
  );
}

/** Grelha de coortes (retenção) */
export function CohortGrid({ cohorts }: { cohorts: Array<{ cohort: string; size: number; cells: Array<{ pct: number | null; count: number; net: number } | null> }> }) {
  return (
    <div className="table-wrap">
      <table className="cohort">
        <thead>
          <tr>
            <th>1.ª compra</th>
            <th className="num">Clientes</th>
            {Array.from({ length: 12 }, (_, i) => (
              <th key={i} className="num">
                M{i}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.cohort}>
              <td>{`${c.cohort.slice(5)}/${c.cohort.slice(0, 4)}`}</td>
              <td className="num">{c.size}</td>
              {c.cells.map((x, i) => (
                <td
                  key={i}
                  className="num hm-cell"
                  style={x && c.size ? { background: seqColor(0.05 + ((x.pct ?? 0) / 100) * 0.9), color: (x.pct ?? 0) > 55 ? '#fff' : undefined } : undefined}
                  title={x ? `${x.count} clientes · ${eur(x.net)}` : ''}
                >
                  {x && c.size ? `${Math.round(x.pct ?? 0)}%` : ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Grelha de cartões de gráficos */
export function ChartGrid({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) {
  return <div className={`chart-grid cols-${cols}`}>{children}</div>;
}

/** Hook: valor memorizado de tendência para sparklines */
export const useSpark = (vals: number[] | undefined) => useMemo(() => vals ?? [], [vals]);

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}
