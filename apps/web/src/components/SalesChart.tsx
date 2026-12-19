import { useRef, useState } from 'react';
import { Exportable } from './ui';
import { compact, eur, monthName } from '../lib/format';

/**
 * Colunas agrupadas: vendas líquidas por mês (12 meses) vs. mesmo mês do ano anterior.
 * Paleta validada (oliva #6a7d1e, azul #2f6fb0). Tooltip por mês e vista em tabela.
 */
export function SalesChart({ data }: { data: Array<{ month: string; net: string; prev: string }> }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const [asTable, setAsTable] = useState(false);
  const W = 720;
  const H = 240;
  const m = { t: 10, r: 8, b: 26, l: 48 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const vals = data.flatMap((d) => [Number(d.net), Number(d.prev)]);
  const rawMax = Math.max(1, ...vals);
  const step = niceStep(rawMax / 4);
  const max = Math.ceil(rawMax / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const band = iw / data.length;
  const bw = Math.min(16, (band - 10) / 2);
  const y = (v: number) => m.t + ih - (Math.max(0, v) / max) * ih;
  const bar = (x: number, v: number) => {
    const top = y(v);
    const h = m.t + ih - top;
    if (h <= 0) return '';
    const r = Math.min(4, h, bw / 2);
    return `M${x},${m.t + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${m.t + ih} Z`;
  };

  return (
    <div className="chart" ref={ref}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="legend">
          <span>
            <i style={{ background: '#6a7d1e' }} />
            Últimos 12 meses
          </span>
          <span>
            <i style={{ background: '#2f6fb0' }} />
            Mesmo mês do ano anterior
          </span>
        </div>
        <button className="btn small" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Ver gráfico' : 'Ver tabela'}
        </button>
      </div>
      {asTable ? (
        <Exportable>
          <table>
            <thead>
              <tr>
                <th>Mês</th>
                <th className="num">Vendas</th>
                <th className="num">Ano anterior</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.month}>
                  <td>{d.month}</td>
                  <td className="num">{eur(d.net)}</td>
                  <td className="num">{eur(d.prev)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Exportable>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Vendas líquidas por mês" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} />
              <text className="axis-label" x={m.l - 8} y={y(t) + 4} textAnchor="end">
                {compact(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x0 = m.l + i * band + (band - (bw * 2 + 2)) / 2;
            return (
              <g key={d.month}>
                {hover?.i === i && <rect x={m.l + i * band} y={m.t} width={band} height={ih} fill="#eef1e4" />}
                <path d={bar(x0, Number(d.net))} fill="#6a7d1e" />
                <path d={bar(x0 + bw + 2, Number(d.prev))} fill="#2f6fb0" />
                <text className="axis-label" x={m.l + i * band + band / 2} y={H - 8} textAnchor="middle">
                  {monthName(d.month)}
                </text>
                <rect
                  x={m.l + i * band}
                  y={m.t}
                  width={band}
                  height={ih + m.b}
                  fill="transparent"
                  onMouseMove={(e) => {
                    const r = ref.current!.getBoundingClientRect();
                    setHover({ i, x: e.clientX - r.left, y: e.clientY - r.top });
                  }}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover && !asTable && (
        <div className="tooltip" style={{ left: Math.min(hover.x + 12, (ref.current?.clientWidth ?? 600) - 190), top: hover.y - 10 }}>
          <b>{data[hover.i].month}</b>
          <div>
            <i style={{ display: 'inline-block', width: 8, height: 8, background: '#6a7d1e', borderRadius: 2, marginRight: 6 }} />
            Vendas: {eur(data[hover.i].net)}
          </div>
          <div>
            <i style={{ display: 'inline-block', width: 8, height: 8, background: '#2f6fb0', borderRadius: 2, marginRight: 6 }} />
            Ano anterior: {eur(data[hover.i].prev)}
          </div>
        </div>
      )}
    </div>
  );
}

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
