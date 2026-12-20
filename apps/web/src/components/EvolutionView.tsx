import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../lib/api';
import { DataTable } from './ui';
import { SectionTitle } from './analytics';
import { C_CUR, C_PREV, ChartCard, ChartGrid, Delta, fmtEur0, fmtInt, fmtPct, fmtQty, LineChart, seqColor, Sparkline } from './charts';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

function Trend({ pct }: { pct: number | null }) {
  if (pct == null) return <span className="muted">—</span>;
  const up = pct > 2;
  const down = pct < -2;
  return (
    <span className={`delta ${up ? 'up' : down ? 'down' : 'muted'}`} title="Tendência mensal (regressão linear)">
      {up ? '▲' : down ? '▼' : '▶'} {pct > 0 ? '+' : ''}
      {fmtPct(pct)}/mês
    </span>
  );
}

export type EvoDim = { k: string; label: string; key: string };

/** Evolução mensal por entidade (matriz com cores, tendência e quem sobe/desce). Comum às análises de vendas e de compras. */
export function EvolutionView({
  endpoint,
  query,
  dims,
  metrics,
  onPick,
}: {
  endpoint: string;
  query: Record<string, string>;
  dims: EvoDim[];
  metrics: Array<[string, string]>;
  onPick: (key: string, id: string, label: string) => void;
}) {
  const [dim, setDim] = useState(dims[0].k);
  const [metric, setMetric] = useState(metrics[0][0]);
  const [months, setMonths] = useState(12);
  const [view, setView] = useState<'abs' | 'heat'>('heat');
  const def = dims.find((x) => x.k === dim)!;
  const q = { ...query, dim, metric, months: String(months) };
  delete (q as any).from;
  delete (q as any).compare;
  const { data: e, isFetching } = useQuery({ queryKey: ['an-evo', endpoint, q], queryFn: () => get(endpoint + qs(q)), placeholderData: (p) => p });
  const fmt = metric === 'qty' ? fmtQty : fmtEur0;
  const mName = (metrics.find((x) => x[0] === metric)?.[1] ?? '').replace(/ \(.*\)$/, '');
  if (!e) return <div className="card muted">A calcular…</div>;
  const labels: string[] = e.months.map(mLabel);
  const max = Math.max(1, ...e.rows.flatMap((r: any) => r.values.map((v: number) => Math.abs(v))));
  const rowMax = (r: any) => Math.max(1, ...r.values.map((v: number) => Math.abs(v)));
  const pick = (r: any) => r.id && onPick(def.key, r.id, r.label);
  return (
    <>
      <div className="an-tabs">
        {dims.map((x) => (
          <button key={x.k} className={`btn small ${dim === x.k ? 'primary' : ''}`} onClick={() => setDim(x.k)}>
            {x.label}
          </button>
        ))}
        <span className="grow" />
        <select className="an-sel" value={metric} onChange={(ev) => setMetric(ev.target.value)} aria-label="Indicador">
          {metrics.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select className="an-sel" value={months} onChange={(ev) => setMonths(Number(ev.target.value))} aria-label="Meses">
          <option value={6}>Últimos 6 meses</option>
          <option value={12}>Últimos 12 meses</option>
          <option value={24}>Últimos 24 meses</option>
        </select>
      </div>
      <div className="muted small" style={{ marginBottom: 8 }}>
        Meses até {mLabel(e.months[e.months.length - 1])}, comparados com os mesmos meses do ano anterior. Os filtros da barra aplicam-se.{isFetching ? ' A atualizar…' : ''}
      </div>
      <ChartGrid>
        <ChartCard
          title={`${mName} por mês`}
          sub={
            <>
              Total {fmt(e.total.total)} · ano anterior {fmt(e.total.prevTotal)} <Delta cur={e.total.total} prev={e.total.prevTotal} />
            </>
          }
          table={{
            rows: e.months.map((m: string, i: number) => ({ m: mLabel(m), v: e.total.values[i], p: e.total.prevValues[i] })),
            columns: [
              { h: 'Mês', r: (x: any) => x.m },
              { h: mName, num: true, r: (x: any) => fmt(x.v) },
              { h: 'Ano anterior', num: true, r: (x: any) => fmt(x.p) },
            ],
          }}
        >
          <LineChart
            labels={labels}
            fmt={fmt}
            series={[
              { name: 'Atual', values: e.total.values, color: C_CUR, area: true },
              { name: 'Ano anterior', values: e.total.prevValues, color: C_PREV, dashed: true },
            ]}
          />
        </ChartCard>
        <ChartCard title="Quem mais sobe e mais desce" sub={`Variação absoluta face ao ano anterior · ${def.label.toLowerCase()}`}>
          <div className="evo-movers">
            <div>
              <div className="evo-h up">▲ A crescer</div>
              {e.risers.length ? (
                e.risers.map((r: any) => (
                  <button key={r.id ?? r.label} className="evo-mv" onClick={() => pick(r)}>
                    <span>{r.label}</span>
                    <b className="delta up">
                      +{fmt(r.delta)}
                      {r.growth != null && <small> ({fmtPct(r.growth)})</small>}
                    </b>
                  </button>
                ))
              ) : (
                <div className="muted small">Sem subidas.</div>
              )}
            </div>
            <div>
              <div className="evo-h down">▼ A cair</div>
              {e.fallers.length ? (
                e.fallers.map((r: any) => (
                  <button key={r.id ?? r.label} className="evo-mv" onClick={() => pick(r)}>
                    <span>{r.label}</span>
                    <b className="delta down">{fmt(r.delta)}</b>
                  </button>
                ))
              ) : (
                <div className="muted small">Sem descidas.</div>
              )}
            </div>
          </div>
        </ChartCard>
      </ChartGrid>
      <SectionTitle
        title={`Evolução mensal — ${def.label}`}
        sub={`${e.count} com movimento · ${e.rows.length < e.count ? `os ${e.rows.length} maiores` : 'todos'} · clique numa linha para filtrar`}
      >
        <select className="an-sel" value={view} onChange={(ev) => setView(ev.target.value as any)} aria-label="Cores">
          <option value="heat">Cor relativa a cada linha</option>
          <option value="abs">Cor relativa ao total</option>
        </select>
      </SectionTitle>
      <div className="card flush evo-wrap">
        {e.rows.length === 0 ? (
          <div className="muted" style={{ padding: 16 }}>
            Sem vendas nos últimos {months} meses com estes filtros.
          </div>
        ) : (
          <DataTable
            rows={e.rows}
            exportTitle={`Evolucao_${def.label}`}
            onRow={pick}
            columns={[
              { h: def.label.replace(/s$/, ''), r: (r: any) => <span className="evo-name">{r.label}</span> },
              ...e.months.map((m: string, i: number) => ({
                h: mLabel(m),
                num: true,
                r: (r: any) => {
                  const v = r.values[i];
                  const t = Math.abs(v) / (view === 'heat' ? rowMax(r) : max);
                  return v ? (
                    <span
                      className="evo-cell"
                      style={{ background: seqColor(t * 0.85), color: t > 0.55 ? '#fff' : undefined }}
                      title={`${mLabel(m)}: ${fmt(v)} · ano anterior ${fmt(r.prevValues[i])}`}
                    >
                      {fmtInt(v)}
                    </span>
                  ) : (
                    <span className="muted">·</span>
                  );
                },
                x: (r: any) => r.values[i],
              })),
              { h: 'Tendência', r: (r: any) => <Sparkline values={r.values} w={80} h={22} /> },
              { h: 'Total', num: true, r: (r: any) => <b>{fmt(r.total)}</b> },
              { h: 'Ano ant.', num: true, r: (r: any) => fmt(r.prevTotal) },
              { h: 'Δ homólogo', num: true, r: (r: any) => <Delta cur={r.total} prev={r.prevTotal} /> },
              { h: 'Últ. 3m vs 3m ant.', num: true, r: (r: any) => (r.last3vsPrev3 == null ? '—' : `${r.last3vsPrev3 > 0 ? '+' : ''}${fmtPct(r.last3vsPrev3)}`) },
              { h: 'Ritmo', r: (r: any) => <Trend pct={r.trendPct} /> },
              { h: 'Meses ativos', num: true, r: (r: any) => `${r.activeMonths}/${months}` },
            ]}
          />
        )}
      </div>
    </>
  );
}
