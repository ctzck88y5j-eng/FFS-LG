import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarList, C_CUR, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtEur0, Kpi, KpiGrid, LineChart } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, Tabs, useAction } from '../../components/ui';
import { put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur } from '../../lib/format';
import { MONTHS, pctTxt, useFin, usePeriod } from '../finance/common';
import { channelName } from './common';

const growthCell = (v: number | null) => (v == null ? '—' : <span style={{ color: v >= 0 ? '#2e7d32' : '#c62828' }}>{`${v > 0 ? '+' : ''}${pctTxt(v)}`}</span>);

// ───────────── Rentabilidade ─────────────

const DIMS: Array<[string, string]> = [
  ['customer', 'Clientes'],
  ['product', 'Artigos'],
  ['family', 'Famílias'],
  ['brand', 'Marcas'],
  ['salesperson', 'Vendedores'],
  ['channel', 'Canais'],
];

export function Profitability() {
  const nav = useNavigate();
  const p = usePeriod();
  const [dim, setDim] = useState('customer');
  const { data } = useFin('/commercial/profitability', { from: p.from, to: p.to, dim });
  const label = (r: any) => (dim === 'channel' ? channelName(r.id === '-' ? '' : r.id) : r.label);
  return (
    <>
      <PageHead
        title="💹 Análise de rentabilidade"
        sub="Margem bruta (vendas − custo das mercadorias) por cliente, artigo, família, marca, vendedor e canal, com o custo dos descontos e ofertas"
      />
      {p.bar}
      <Tabs value={dim} onChange={setDim} tabs={DIMS} />
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Vendas líquidas" value={data.totals.net} />
            <Kpi label="Margem bruta" value={data.totals.margin} sub={pctTxt(data.totals.marginPct)} />
            <Kpi label="Descontos concedidos" value={data.totals.discount} invert />
            <Kpi label="Custo das ofertas" value={data.totals.offersCost} invert />
          </KpiGrid>
          <ChartGrid>
            <ChartCard title="Mais margem">
              <BarList
                items={data.rows
                  .slice()
                  .sort((a: any, b: any) => b.margin - a.margin)
                  .slice(0, 12)
                  .map((r: any) => ({ id: r.id, label: label(r), value: r.margin, sub: pctTxt(r.marginPct) }))}
                showDelta={false}
              />
            </ChartCard>
            <ChartCard title="Menor margem %">
              <BarList
                items={data.rows
                  .filter((r: any) => r.net > 0)
                  .sort((a: any, b: any) => (a.marginPct ?? 0) - (b.marginPct ?? 0))
                  .slice(0, 12)
                  .map((r: any) => ({ id: r.id, label: label(r), value: r.net, sub: `margem ${pctTxt(r.marginPct)}` }))}
                showDelta={false}
              />
            </ChartCard>
          </ChartGrid>
          <DataTable
            rows={data.rows}
            exportTitle="Rentabilidade"
            onRow={(r: any) => dim === 'customer' && nav(`/clientes/${r.id}`)}
            columns={[
              { h: DIMS.find(([k]) => k === dim)![1].replace(/s$/, ''), r: (r: any) => <strong>{label(r)}</strong> },
              { h: 'Vendas', r: (r: any) => eur(r.net), num: true },
              { h: 'Custo', r: (r: any) => eur(r.cost), num: true },
              { h: 'Margem', r: (r: any) => eur(r.margin), num: true },
              { h: 'Margem %', r: (r: any) => <span style={{ color: (r.marginPct ?? 100) < 10 ? '#c62828' : undefined }}>{pctTxt(r.marginPct)}</span>, num: true },
              { h: 'Descontos', r: (r: any) => eur(r.discount), num: true },
              { h: 'Ofertas (custo)', r: (r: any) => (r.offersCost ? eur(r.offersCost) : ''), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Mercados e canais ─────────────

const MARKET_DIMS: Array<[string, string]> = [
  ['channel', 'Canais'],
  ['segment', 'Segmentos'],
  ['group', 'Grupos de clientes'],
  ['territory', 'Territórios'],
  ['distrito', 'Distritos'],
  ['concelho', 'Concelhos'],
  ['city', 'Localidades'],
  ['country', 'Países'],
];

const ConcelhoMap = lazy(() => import('../../components/ConcelhoMap').then((m) => ({ default: m.ConcelhoMap })));

export function Markets() {
  const p = usePeriod();
  const [dim, setDim] = useState('channel');
  const { data } = useFin('/commercial/markets', { from: p.from, to: p.to });
  const rows: any[] = data?.[dim] ?? [];
  const label = (r: any) => (dim === 'channel' ? channelName(r.label === 'Sem canal' ? '' : r.label) : r.label);
  return (
    <>
      <PageHead title="🌍 Análise de mercados e canais" sub="Onde se vende: canais, segmentos, grupos, territórios e geografia, comparado com o mesmo período do ano anterior" />
      {p.bar}
      <Tabs value={dim} onChange={setDim} tabs={MARKET_DIMS} />
      {!data ? (
        <Loading />
      ) : (
        <>
          {(dim === 'concelho' || dim === 'distrito') && (
            <ChartCard
              title={`🗺️ Mapa de vendas por ${dim}`}
              sub="Vendas pelo código postal do estabelecimento do documento (sem estabelecimento, o da sede do cliente). Toque num concelho para ver os valores e aproximar o distrito."
            >
              <Suspense fallback={<div className="muted small">A carregar o mapa…</div>}>
                <ConcelhoMap rows={rows} mode={dim} />
              </Suspense>
            </ChartCard>
          )}
          <ChartGrid>
            <ChartCard title="Vendas vs ano anterior">
              <BarList items={rows.map((r) => ({ id: r.label, label: label(r), value: r.net, prev: r.prev, sub: `${r.customers} clientes` }))} />
            </ChartCard>
            <ChartCard title="Crescimento">
              <BarList
                items={rows
                  .filter((r) => r.growth != null)
                  .sort((a, b) => b.growth - a.growth)
                  .map((r) => ({ id: r.label, label: label(r), value: r.net - r.prev, sub: `${r.growth > 0 ? '+' : ''}${pctTxt(r.growth)}` }))}
                showDelta={false}
              />
            </ChartCard>
          </ChartGrid>
          <DataTable
            rows={rows}
            exportTitle="Mercados e canais"
            columns={[
              { h: MARKET_DIMS.find(([k]) => k === dim)![1], r: (r: any) => <strong>{label(r)}</strong> },
              ...(dim === 'concelho' ? [{ h: 'Distrito', r: (r: any) => r.distrito }] : []),
              { h: 'Vendas', r: (r: any) => eur(r.net), num: true },
              { h: 'Ano anterior', r: (r: any) => eur(r.prev), num: true },
              { h: 'Variação', r: (r: any) => growthCell(r.growth), num: true },
              { h: 'Clientes', r: (r: any) => r.customers, num: true },
              { h: 'Por cliente', r: (r: any) => (r.customers ? eur(r.net / r.customers) : '—'), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Simulação de cenários ─────────────

const SLIDERS: Array<{ k: 'price' | 'volume' | 'customers' | 'discount' | 'cost'; label: string; min: number; max: number; hint: string }> = [
  { k: 'price', label: 'Preço médio', min: -20, max: 20, hint: 'Subida ou descida dos preços de venda' },
  { k: 'volume', label: 'Volume por cliente', min: -30, max: 30, hint: 'Quantidades compradas por cada cliente' },
  { k: 'customers', label: 'Número de clientes', min: -30, max: 30, hint: 'Clientes ganhos ou perdidos' },
  { k: 'discount', label: 'Descontos (pontos %)', min: -10, max: 10, hint: 'Mais ou menos desconto sobre o preço' },
  { k: 'cost', label: 'Custo das mercadorias', min: -20, max: 20, hint: 'Variação dos preços de compra' },
];

export function ScenarioSimulator() {
  const { data } = useFin('/commercial/baseline');
  const [v, setV] = useState({ price: 0, volume: 0, customers: 0, discount: 0, cost: 0 });
  const sim = useMemo(() => {
    if (!data) return null;
    const qtyF = (1 + v.volume / 100) * (1 + v.customers / 100);
    const priceF = (1 + v.price / 100) * (1 - v.discount / 100);
    const net = data.net * qtyF * priceF;
    const cost = data.cost * qtyF * (1 + v.cost / 100);
    return { net, cost, margin: net - cost, marginPct: net ? ((net - cost) / net) * 100 : 0 };
  }, [data, v]);
  if (!data || !sim) return <Loading />;
  const months = data.monthly.map((m: any) => `${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(2, 4)}`);
  const factor = data.net ? sim.net / data.net : 1;
  return (
    <>
      <PageHead
        title="🧪 Simulação de cenários"
        sub="E se…? Ajuste preços, volumes, clientes, descontos e custos e veja o efeito nas vendas e na margem dos próximos 12 meses (base: últimos 12 meses)"
      >
        <button className="btn" onClick={() => setV({ price: 0, volume: 0, customers: 0, discount: 0, cost: 0 })}>
          Repor
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Vendas simuladas" value={sim.net} prev={data.net} />
        <Kpi label="Margem simulada" value={sim.margin} prev={data.margin} />
        <Kpi label="Margem %" value={sim.marginPct} prev={data.marginPct} fmt={(x) => pctTxt(x)} deltaAbs />
        <Kpi label="Diferença de margem" value={sim.margin - data.margin} tone={sim.margin >= data.margin ? undefined : 'bad'} />
      </KpiGrid>
      <div className="card">
        {SLIDERS.map((s) => (
          <div key={s.k} className="row" style={{ gap: 12, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ flex: '0 0 220px' }}>
              <strong>{s.label}</strong>
              <div className="muted small">{s.hint}</div>
            </div>
            <input type="range" min={s.min} max={s.max} step={0.5} value={v[s.k]} onChange={(e) => setV({ ...v, [s.k]: Number(e.target.value) })} style={{ flex: 1 }} />
            <strong style={{ width: 70, textAlign: 'right' }}>
              {v[s.k] > 0 ? '+' : ''}
              {v[s.k]}%
            </strong>
          </div>
        ))}
      </div>
      <ChartCard title="Vendas mensais: últimos 12 meses e cenário">
        <LineChart
          labels={months}
          series={[
            { name: 'Últimos 12 meses', values: data.monthly.map((m: any) => m.net), color: C_PREV },
            { name: 'Cenário', values: data.monthly.map((m: any) => m.net * factor), color: C_CUR, dashed: true },
          ]}
        />
      </ChartCard>
      <p className="muted small">
        O cenário aplica as variações às vendas e custos dos últimos 12 meses ({eur(data.net)} de vendas, {pctTxt(data.marginPct)} de margem). Não considera elasticidade da
        procura: combine preço e volume para a simular.
      </p>
    </>
  );
}

// ───────────── Plano de crescimento ─────────────

type Action = { title: string; area: string; owner: string; due: string; target: string; status: string };
const STATUS: Array<[string, string]> = [
  ['TODO', 'Por iniciar'],
  ['DOING', 'Em curso'],
  ['DONE', 'Concluída'],
];
const AREAS = ['Novos clientes', 'Clientes atuais', 'Novos produtos', 'Novos mercados', 'Preço e margem', 'Equipa', 'Marketing'];

export function GrowthPlan() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin('/commercial/growth-plan');
  const [plan, setPlan] = useState<Action[] | null>(null);
  useEffect(() => data && setPlan(data.plan as Action[]), [data]);
  if (!data || !plan) return <Loading />;
  const set = (i: number, k: keyof Action, val: string) => setPlan(plan.map((a, j) => (j === i ? { ...a, [k]: val } : a)));
  const done = plan.filter((a) => a.status === 'DONE').length;
  return (
    <>
      <PageHead title="🚀 Plano de crescimento" sub="As ações comerciais para crescer este ano, com responsável, prazo e meta — e o ponto de situação face ao ano anterior">
        {can('MANAGER') && (
          <>
            <button className="btn" onClick={() => setPlan([...plan, { title: '', area: AREAS[0], owner: '', due: '', target: '', status: 'TODO' }])}>
              + Ação
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put('/commercial/settings', { growthPlan: plan.filter((a) => a.title.trim()) });
                  qc.invalidateQueries({ queryKey: ['fin'] });
                }, 'Plano guardado')
              }
            >
              Guardar
            </button>
          </>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Vendas do ano" value={data.ytd.net} prev={data.prev.net} />
        <Kpi label="Margem do ano" value={data.ytd.margin} prev={data.prev.margin} />
        <Kpi label="Clientes novos este ano" value={data.newCustomers} fmt={(x) => String(x)} />
        <Kpi label="Ações concluídas" value={done} fmt={(x) => `${x} / ${plan.length}`} />
      </KpiGrid>
      <ChartCard title="Este ano vs ano anterior (mesmo período)">
        <ColumnChart
          labels={['Vendas', 'Margem']}
          series={[
            { name: 'Ano anterior', values: [data.prev.net, data.prev.margin], color: C_PREV },
            { name: 'Este ano', values: [data.ytd.net, data.ytd.margin], color: C_CUR },
          ]}
          fmt={fmtEur0}
        />
      </ChartCard>
      <div className="card flush">
        <table className="table">
          <thead>
            <tr>
              <th>Ação</th>
              <th>Área</th>
              <th>Responsável</th>
              <th>Prazo</th>
              <th>Meta</th>
              <th>Estado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {!plan.length && (
              <tr>
                <td colSpan={7} className="muted">
                  Sem ações. Acrescente, por exemplo, «Abrir 20 clientes Horeca no Porto» ou «Lançar a gama de espumantes na distribuição».
                </td>
              </tr>
            )}
            {plan.map((a, i) => (
              <tr key={i}>
                <td>
                  <input value={a.title} disabled={!can('MANAGER')} onChange={(e) => set(i, 'title', e.target.value)} style={{ minWidth: 220 }} />
                </td>
                <td>
                  <select value={a.area} disabled={!can('MANAGER')} onChange={(e) => set(i, 'area', e.target.value)}>
                    {AREAS.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input value={a.owner} disabled={!can('MANAGER')} onChange={(e) => set(i, 'owner', e.target.value)} />
                </td>
                <td>
                  <input type="date" value={a.due} disabled={!can('MANAGER')} onChange={(e) => set(i, 'due', e.target.value)} />
                </td>
                <td>
                  <input value={a.target} disabled={!can('MANAGER')} onChange={(e) => set(i, 'target', e.target.value)} placeholder="ex.: +50 000 €" />
                </td>
                <td>
                  <select value={a.status} disabled={!can('MANAGER')} onChange={(e) => set(i, 'status', e.target.value)}>
                    {STATUS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {can('MANAGER') && (
                    <button className="btn small danger" onClick={() => setPlan(plan.filter((_, j) => j !== i))}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Field label="">
        <span className="muted small">
          O orçamento e os objetivos de vendas estão em «Orçamento de vendas»; as oportunidades concretas em «Inteligência artificial › Oportunidades de crescimento».
        </span>
      </Field>
    </>
  );
}
