import { useEffect, useMemo, useRef, useState } from 'react';
import { eur } from '../lib/format';
import { seqColor } from './charts';

type MapData = { w: number; h: number; boxes: Record<string, [number, number, number, number]>; f: Array<{ c: string; n: string; r: string; d: string }> };
type Row = { label: string; code?: string; net: number; prev: number; customers: number; growth: number | null; distrito?: string };

let cache: Promise<MapData> | null = null;
/** Contornos dos 308 concelhos (CAOP, Direção-Geral do Território), carregados só quando o mapa abre */
const loadMap = () => (cache ??= import('../data/pt-concelhos.json').then((m: any) => (m.default ?? m) as MapData));

const title = (s: string) =>
  s
    .toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
    .replace(/\b(De|Do|Da|Dos|Das|E)\b/g, (w) => w.toLowerCase());
const pct = (v: number | null) => (v == null ? '' : ` · ${v > 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')}% vs ano anterior`);

/**
 * Mapa de Portugal por concelho (ou por distrito): cada concelho pintado pelas vendas do período,
 * numa só cor do claro ao escuro. Toque num concelho para ver os valores e aproximar o distrito.
 */
export function ConcelhoMap({ rows, mode }: { rows: Row[]; mode: 'concelho' | 'distrito' }) {
  const [map, setMap] = useState<MapData | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; code: string } | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    loadMap().then(setMap);
  }, []);
  const byCode = useMemo(() => new Map(rows.filter((r) => r.code).map((r) => [r.code!, r])), [rows]);
  const keyOf = (c: string) => (mode === 'concelho' ? c : c.slice(0, 2));
  const max = Math.max(1, ...rows.filter((r) => r.code).map((r) => r.net));
  // Escala por raiz quadrada: um concelho grande não apaga os restantes
  const fill = (c: string) => {
    const r = byCode.get(keyOf(c));
    return r && r.net > 0 ? seqColor(0.12 + 0.88 * Math.sqrt(r.net / max)) : '#e4e4df';
  };
  useEffect(() => {
    if (!zoom || !svg.current) return setView(null);
    const els = Array.from(svg.current.querySelectorAll<SVGPathElement>(`path[data-d="${zoom}"]`));
    if (!els.length) return setView(null);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const e of els) {
      const b = e.getBBox();
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.width);
      y1 = Math.max(y1, b.y + b.height);
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.08;
    setView(`${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  }, [zoom, map]);
  if (!map) return <div className="muted small">A carregar o mapa…</div>;
  const t = tip ? map.f.find((f) => f.c === tip.code) : null;
  const tr = t ? byCode.get(keyOf(t.c)) : null;
  const legend = [0, 0.25, 0.5, 0.75, 1];
  const w = wrap.current?.clientWidth ?? 400;
  return (
    <div ref={wrap} style={{ position: 'relative' }} onMouseLeave={() => setTip(null)}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <div className="row small muted" style={{ gap: 4, alignItems: 'center' }}>
          <span>0 €</span>
          {legend.map((v) => (
            <span key={v} style={{ display: 'inline-block', width: 22, height: 10, background: seqColor(0.12 + 0.88 * v), borderRadius: 2 }} />
          ))}
          <span>{eur(max)}</span>
          <span style={{ display: 'inline-block', width: 14, height: 10, background: '#e4e4df', marginLeft: 8, borderRadius: 2 }} /> sem vendas
        </div>
        {zoom && (
          <button className="btn small" onClick={() => setZoom(null)}>
            Ver o país todo
          </button>
        )}
      </div>
      <svg
        ref={svg}
        viewBox={view ?? `0 0 ${map.w} ${map.h}`}
        style={{ width: '100%', maxHeight: 640, display: 'block', touchAction: 'manipulation' }}
        role="img"
        aria-label={`Mapa de vendas por ${mode}`}
      >
        {!view &&
          Object.entries(map.boxes).map(([k, [x, y, bw, bh]]) => (
            <g key={k}>
              <rect x={x} y={y} width={bw} height={bh} fill="none" stroke="#c9cbbf" strokeDasharray="4 3" rx={6} />
              <text x={x + 8} y={y + bh - 8} fontSize={13} fill="#8a8d80">
                {k === 'A' ? 'Açores' : 'Madeira'}
              </text>
            </g>
          ))}
        {map.f.map((f) => (
          <path
            key={f.c}
            d={f.d}
            data-d={f.c.slice(0, 2)}
            fill={fill(f.c)}
            stroke={tip?.code === f.c ? '#1d2410' : '#fff'}
            strokeWidth={tip?.code === f.c ? 1.6 : 0.6}
            vectorEffect="non-scaling-stroke"
            style={{ cursor: 'pointer' }}
            onMouseMove={(e) => {
              const b = wrap.current!.getBoundingClientRect();
              setTip({ x: e.clientX - b.left, y: e.clientY - b.top, code: f.c });
            }}
            onClick={(e) => {
              const b = wrap.current!.getBoundingClientRect();
              setTip({ x: e.clientX - b.left, y: e.clientY - b.top, code: f.c });
              if (!zoom) setZoom(f.c.slice(0, 2));
            }}
          />
        ))}
      </svg>
      {t && tip && (
        <div className="tooltip" style={{ left: Math.max(4, Math.min(tip.x + 14, w - 230)), top: Math.max(0, tip.y - 12) }}>
          <b>{mode === 'concelho' ? (tr?.label ?? title(t.n)) : (tr?.label ?? `${title(t.n)} (distrito)`)}</b>
          {mode === 'concelho' && tr?.distrito ? <div className="muted">Distrito de {tr.distrito}</div> : null}
          {tr ? (
            <>
              <div>
                Vendas: <b>{eur(tr.net)}</b>
                {pct(tr.growth)}
              </div>
              <div>Ano anterior: {eur(tr.prev)}</div>
              <div>
                {tr.customers} {tr.customers === 1 ? 'cliente' : 'clientes'}
              </div>
            </>
          ) : (
            <div className="muted">Sem vendas no período</div>
          )}
        </div>
      )}
    </div>
  );
}
