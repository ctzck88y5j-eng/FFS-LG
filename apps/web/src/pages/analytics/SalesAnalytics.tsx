import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../../lib/api';
import { dmy, eur } from '../../lib/format';
import { CustomerPicker, DataTable, PageHead, Tabs } from '../../components/ui';
import { CMP_LABEL, DimSelect, Insights, PeriodBar, SectionTitle, useAnalyticsParams } from '../../components/analytics';
import {
  BarList,
  C_CUR,
  C_PREV,
  ChartCard,
  ChartGrid,
  CohortGrid,
  ColumnChart,
  Delta,
  fmtEur0,
  fmtInt,
  fmtPct,
  fmtQty,
  Heatmap,
  Kpi,
  KpiGrid,
  LineChart,
  MixBar,
  ParetoCurve,
  Scatter,
  seqColor,
  Sparkline,
  Waterfall,
} from '../../components/charts';

const KEYS = ['customerId', 'salespersonId', 'productId', 'familyId', 'brandId', 'partnerId', 'segment', 'city', 'siteId', 'siteType'] as const;
type Key = (typeof KEYS)[number];
const NAMES: Record<Key, string> = {
  customerId: 'Cliente',
  salespersonId: 'Vendedor',
  productId: 'Artigo',
  familyId: 'Família',
  brandId: 'Marca',
  partnerId: 'Parceiro',
  segment: 'Segmento',
  city: 'Localidade',
  siteId: 'Estabelecimento',
  siteType: 'Tipo de estabelecimento',
};
const DIMS: Array<{ k: string; label: string; key: Key }> = [
  { k: 'customer', label: 'Clientes', key: 'customerId' },
  { k: 'product', label: 'Artigos', key: 'productId' },
  { k: 'family', label: 'Famílias', key: 'familyId' },
  { k: 'brand', label: 'Marcas', key: 'brandId' },
  { k: 'partner', label: 'Parceiros', key: 'partnerId' },
  { k: 'salesperson', label: 'Vendedores', key: 'salespersonId' },
  { k: 'city', label: 'Localidades', key: 'city' },
  { k: 'segment', label: 'Segmentos', key: 'segment' },
  { k: 'site', label: 'Estabelecimentos', key: 'siteId' },
  { k: 'siteType', label: 'Tipos de estabelecimento', key: 'siteType' },
];
type Tab = 'geral' | 'rankings' | 'evolucao' | 'clientes' | 'artigos' | 'previsao';
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function SalesAnalytics() {
  const a = useAnalyticsParams(KEYS);
  const tab = (a.tab || 'geral') as Tab;
  const { data: opts } = useQuery({ queryKey: ['an-options'], queryFn: () => get('/analytics/options') });
  const { data, isFetching } = useQuery({ queryKey: ['an-sales', a.query], queryFn: () => get('/analytics/sales' + qs(a.query)), placeholderData: (p) => p });
  const cmp = CMP_LABEL[a.compare];
  return (
    <>
      <PageHead title="Análise de vendas" sub={`Indicadores, tendências e rankings com filtro cruzado · comparação com o ${cmp}${isFetching ? ' · a atualizar…' : ''}`} />
      <PeriodBar a={a} names={NAMES} title="Análise de vendas">
        {opts && (
          <>
            <div className="an-cust">
              Cliente
              <CustomerPicker
                value={a.filters.customerId ? ({ id: a.filters.customerId, name: a.labels.customerId || 'Cliente' } as any) : null}
                onChange={(c) => a.setFilter('customerId', c?.id ?? null, c?.name)}
                placeholder="Todos os clientes"
              />
            </div>
            <DimSelect
              label="Parceiro"
              value={a.filters.partnerId}
              options={[...(opts.partners ?? []), { id: 'none', name: '(sem parceiro)' }]}
              onChange={(id, n) => a.setFilter('partnerId', id, n)}
            />
            <DimSelect
              label="Vendedor"
              value={a.filters.salespersonId}
              options={[...opts.salespeople, { id: 'none', name: '(sem vendedor)' }]}
              onChange={(id, n) => a.setFilter('salespersonId', id, n)}
            />
            <DimSelect
              label="Família"
              value={a.filters.familyId}
              options={opts.families.map((f: any) => ({ id: f.id, name: `${'  '.repeat(f.level)}${f.name.split(' > ').pop()}` }))}
              onChange={(id) => a.setFilter('familyId', id, opts.families.find((f: any) => f.id === id)?.name)}
              all="Todas"
            />
            <DimSelect label="Marca" value={a.filters.brandId} options={opts.brands} onChange={(id, n) => a.setFilter('brandId', id, n)} all="Todas" />
            <DimSelect
              label="Segmento"
              value={a.filters.segment}
              options={opts.segments.map((s: string) => ({ id: s, name: s }))}
              onChange={(id, n) => a.setFilter('segment', id, n)}
            />
            <DimSelect
              label="Tipo de estab."
              value={a.filters.siteType}
              options={(opts.siteTypes ?? []).map((s: string) => ({ id: s, name: s }))}
              onChange={(id, n) => a.setFilter('siteType', id, n)}
            />
          </>
        )}
      </PeriodBar>
      <Tabs<Tab>
        value={tab}
        onChange={(t) => a.update({ tab: t === 'geral' ? null : t })}
        tabs={[
          ['geral', 'Visão geral'],
          ['rankings', 'Rankings'],
          ['evolucao', 'Evolução'],
          ['clientes', 'Clientes (RFM e retenção)'],
          ['artigos', 'Artigos, margem e ABC'],
          ['previsao', 'Previsão'],
        ]}
      />
      {tab === 'evolucao' ? (
        <Evolution a={a} />
      ) : !data ? (
        <div className="card muted">A calcular…</div>
      ) : (
        <>
          {tab === 'geral' && <Overview d={data} a={a} />}
          {tab === 'rankings' && <Rankings d={data} a={a} />}
          {tab === 'clientes' && <Customers d={data} a={a} />}
          {tab === 'artigos' && <Products d={data} a={a} />}
          {tab === 'previsao' && <Forecast a={a} />}
        </>
      )}
    </>
  );
}

type P = { d: any; a: ReturnType<typeof useAnalyticsParams<Key>> };

const EVO_DIMS: Array<{ k: string; label: string; key: Key }> = [
  { k: 'customer', label: 'Clientes', key: 'customerId' },
  { k: 'partner', label: 'Parceiros', key: 'partnerId' },
  { k: 'brand', label: 'Marcas', key: 'brandId' },
  { k: 'family', label: 'Famílias', key: 'familyId' },
  { k: 'salesperson', label: 'Vendedores', key: 'salespersonId' },
  { k: 'site', label: 'Estabelecimentos', key: 'siteId' },
  { k: 'product', label: 'Artigos', key: 'productId' },
  { k: 'city', label: 'Localidades', key: 'city' },
  { k: 'siteType', label: 'Tipos de estab.', key: 'siteType' },
];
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

function Evolution({ a }: { a: ReturnType<typeof useAnalyticsParams<Key>> }) {
  const [dim, setDim] = useState('customer');
  const [metric, setMetric] = useState<'net' | 'margin' | 'qty'>('net');
  const [months, setMonths] = useState(12);
  const [view, setView] = useState<'abs' | 'heat'>('heat');
  const def = EVO_DIMS.find((x) => x.k === dim)!;
  const { query } = a;
  const q = { ...query, dim, metric, months: String(months) };
  delete (q as any).from;
  delete (q as any).compare;
  const { data: e, isFetching } = useQuery({ queryKey: ['an-evo', q], queryFn: () => get('/analytics/sales/evolution' + qs(q)), placeholderData: (p) => p });
  const fmt = metric === 'qty' ? fmtQty : fmtEur0;
  const mName = metric === 'net' ? 'Vendas' : metric === 'margin' ? 'Margem' : 'Quantidade';
  if (!e) return <div className="card muted">A calcular…</div>;
  const labels: string[] = e.months.map(mLabel);
  const max = Math.max(1, ...e.rows.flatMap((r: any) => r.values.map((v: number) => Math.abs(v))));
  const rowMax = (r: any) => Math.max(1, ...r.values.map((v: number) => Math.abs(v)));
  const pick = (r: any) => r.id && a.toggleFilter(def.key, r.id, r.label);
  return (
    <>
      <div className="an-tabs">
        {EVO_DIMS.map((x) => (
          <button key={x.k} className={`btn small ${dim === x.k ? 'primary' : ''}`} onClick={() => setDim(x.k)}>
            {x.label}
          </button>
        ))}
        <span className="grow" />
        <select className="an-sel" value={metric} onChange={(ev) => setMetric(ev.target.value as any)} aria-label="Indicador">
          <option value="net">Vendas (€)</option>
          <option value="margin">Margem (€)</option>
          <option value="qty">Quantidade</option>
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

function Overview({ d, a }: P) {
  const [metric, setMetric] = useState<'net' | 'margin' | 'qty'>('net');
  const [cum, setCum] = useState(false);
  const c = d.kpis.cur;
  const p = d.kpis.prev;
  const t = d.trend;
  const fmt = metric === 'qty' ? fmtQty : fmtEur0;
  const curName = 'Período atual';
  const prevName = `Comparação (${CMP_LABEL[a.compare]})`;
  const series = cum
    ? [
        { name: curName, values: d.cumulative.map((x: any) => x.net), color: C_CUR, area: true },
        { name: prevName, values: d.cumulative.map((x: any) => x.prev), color: C_PREV, dashed: true },
      ]
    : [
        { name: curName, values: t.map((x: any) => (metric === 'net' ? x.net : metric === 'margin' ? x.margin : x.qty)), color: C_CUR, area: true },
        { name: prevName, values: t.map((x: any) => (metric === 'net' ? x.prev : metric === 'margin' ? x.prevMargin : x.prevQty)), color: C_PREV, dashed: true },
      ];
  const topFam = d.rankings.family[0];
  const bestGrowth = [...d.rankings.product].filter((x: any) => x.prev > 0 && x.net > 1000).sort((x: any, y: any) => (y.growth ?? 0) - (x.growth ?? 0))[0];
  const worst = [...d.rankings.product].filter((x: any) => x.prev > 0).sort((x: any, y: any) => x.net - x.prev - (y.net - y.prev))[0];
  const g = p.net ? ((c.net - p.net) / Math.abs(p.net)) * 100 : null;
  const bestDay = [...d.weekday].sort((x: any, y: any) => y.net - x.net)[0];
  const v = d.variance;
  return (
    <>
      <KpiGrid>
        <Kpi label="Vendas líquidas" value={c.net} prev={p.net} spark={d.sparks.net} />
        <Kpi label="Margem bruta" value={c.margin} prev={p.margin} spark={d.sparks.margin} sub={c.marginPct != null ? `${fmtPct(c.marginPct)} das vendas` : undefined} />
        <Kpi label="Margem %" value={c.marginPct} prev={p.marginPct} fmt={fmtPct} deltaAbs />
        <Kpi label="N.º de faturas" value={c.docs} prev={p.docs} fmt={fmtInt} />
        <Kpi label="Ticket médio" value={c.avgTicket} prev={p.avgTicket} fmt={(x) => eur(x)} />
        <Kpi label="Clientes ativos" value={c.customers} prev={p.customers} fmt={fmtInt} sub={`${c.newCustomers} novos`} />
        <Kpi label="Venda por cliente" value={c.perCustomer} prev={p.perCustomer} />
        <Kpi label="Quantidade vendida" value={c.qty} prev={p.qty} fmt={fmtQty} spark={d.sparks.qty} />
        <Kpi label="Média por dia" value={c.perDay} prev={p.perDay} />
        <Kpi label="Descontos concedidos" value={c.discount} prev={p.discount} invert sub={c.discountPct != null ? `${fmtPct(c.discountPct)} do bruto` : undefined} />
        <Kpi
          label="Devoluções (NC)"
          value={c.returns}
          prev={p.returns}
          invert
          sub={c.returnsPct != null ? `${fmtPct(c.returnsPct)} das vendas` : undefined}
          tone={(c.returnsPct ?? 0) > 3 ? 'warn' : undefined}
        />
        <Kpi label="Linhas por fatura" value={c.linesPerDoc} prev={p.linesPerDoc} fmt={(x) => x.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} />
      </KpiGrid>
      <div className="card" style={{ marginBottom: 14 }}>
        <Insights
          items={[
            g != null && {
              icon: g >= 0 ? '📈' : '📉',
              text: (
                <>
                  Vendas {g >= 0 ? 'cresceram' : 'caíram'} <strong>{fmtPct(Math.abs(g))}</strong> face ao {CMP_LABEL[a.compare]} ({fmtEur0(c.net - p.net)}).
                </>
              ),
            },
            v &&
              (v.volume || v.price) && {
                icon: '🧮',
                text: (
                  <>
                    A variação explica-se por <strong>{fmtEur0(v.volume)}</strong> de efeito volume, <strong>{fmtEur0(v.price)}</strong> de efeito preço, {fmtEur0(v.newItems)} de
                    artigos novos e {fmtEur0(v.lostItems)} de artigos que deixaram de vender.
                  </>
                ),
              },
            topFam && {
              icon: '🏷️',
              text: (
                <>
                  A família <strong>{topFam.label}</strong> representa {fmtPct(topFam.share ?? 0)} das vendas, com margem de {fmtPct(topFam.marginPct ?? 0)}.
                </>
              ),
            },
            bestGrowth && {
              icon: '🚀',
              text: (
                <>
                  Maior crescimento: <strong>{bestGrowth.label}</strong> (<Delta cur={bestGrowth.net} prev={bestGrowth.prev} />
                  ).
                </>
              ),
            },
            worst &&
              worst.net < worst.prev && {
                icon: '⚠️',
                text: (
                  <>
                    Maior queda: <strong>{worst.label}</strong> ({fmtEur0(worst.net - worst.prev)}).
                  </>
                ),
              },
            c.lostCustomers > 0 && {
              icon: '👋',
              text: (
                <>
                  <strong>{c.lostCustomers}</strong> clientes compraram no período de comparação e ainda não compraram neste — veja o separador Clientes.
                </>
              ),
            },
            bestDay?.net > 0 && {
              icon: '📅',
              text: (
                <>
                  O dia da semana com mais vendas é <strong>{bestDay.label}</strong>.
                </>
              ),
            },
          ]}
        />
      </div>
      <ChartGrid>
        <ChartCard
          span={2}
          title="Evolução das vendas"
          sub={`${cum ? 'Acumulado' : d.period.grain === 'day' ? 'Por dia' : 'Por mês'} · atual vs ${CMP_LABEL[a.compare]}`}
          actions={
            <>
              {!cum && (
                <select className="an-sel" value={metric} onChange={(e) => setMetric(e.target.value as any)} aria-label="Indicador">
                  <option value="net">Vendas líquidas</option>
                  <option value="margin">Margem bruta</option>
                  <option value="qty">Quantidade</option>
                </select>
              )}
              <button className={`btn small ${cum ? 'primary' : ''}`} onClick={() => setCum((x) => !x)}>
                Acumulado
              </button>
            </>
          }
          table={{
            rows: t,
            columns: [
              { h: 'Período', r: (x: any) => x.label },
              { h: 'Vendas', num: true, r: (x: any) => eur(x.net) },
              { h: 'Comparação', num: true, r: (x: any) => eur(x.prev) },
              { h: 'Var.', num: true, r: (x: any) => <Delta cur={x.net} prev={x.prev} /> },
              { h: 'Margem', num: true, r: (x: any) => eur(x.margin) },
              { h: 'Quantidade', num: true, r: (x: any) => fmtQty(x.qty) },
            ],
          }}
        >
          <LineChart labels={t.map((x: any) => x.label)} series={series} fmt={fmt} height={260} />
        </ChartCard>
        <ChartCard
          title="De onde vem a variação"
          sub="Ponte entre o período de comparação e o atual (por artigo)"
          table={{
            rows: [v],
            columns: [
              { h: 'Comparação', num: true, r: (x: any) => eur(x.prev) },
              { h: 'Volume', num: true, r: (x: any) => eur(x.volume) },
              { h: 'Preço', num: true, r: (x: any) => eur(x.price) },
              { h: 'Novos', num: true, r: (x: any) => eur(x.newItems) },
              { h: 'Perdidos', num: true, r: (x: any) => eur(x.lostItems) },
              { h: 'Atual', num: true, r: (x: any) => eur(x.cur) },
            ],
          }}
        >
          <Waterfall
            steps={[
              { label: 'Comparação', value: v.prev, total: true },
              { label: 'Volume', value: v.volume },
              { label: 'Preço', value: v.price },
              { label: 'Artigos novos', value: v.newItems },
              { label: 'Art. perdidos', value: v.lostItems },
              { label: 'Atual', value: v.cur, total: true },
            ]}
          />
        </ChartCard>
        <ChartCard title="Composição por família" sub="Peso de cada família nas vendas do período" table={{ rows: d.rankings.family, columns: famCols }}>
          <MixBar parts={d.rankings.family.map((f: any) => ({ label: f.label, value: f.net }))} />
          <BarList
            items={d.rankings.family.map((f: any) => ({ id: f.id, label: f.label, value: f.net, prev: f.prev, sub: `margem ${fmtPct(f.marginPct ?? 0)}` }))}
            onSelect={(it) => a.toggleFilter('familyId', it.id, it.label)}
            selected={a.filters.familyId}
            limit={6}
          />
        </ChartCard>
        <ChartCard
          title="Vendas por dia da semana"
          table={{
            rows: d.weekday,
            columns: [
              { h: 'Dia', r: (x: any) => x.label },
              { h: 'Vendas', num: true, r: (x: any) => eur(x.net) },
              { h: 'Faturas', num: true, r: (x: any) => x.docs },
            ],
          }}
        >
          <ColumnChart labels={d.weekday.map((x: any) => x.label)} series={[{ name: 'Vendas', values: d.weekday.map((x: any) => x.net), color: C_CUR }]} height={220} />
        </ChartCard>
        <ChartCard title="Mapa de calor: dia × hora" sub="Quando se fatura (hora de emissão das faturas)">
          <Heatmap rows={d.heatmap.rows} cols={d.heatmap.cols} values={d.heatmap.values} sub={(r, cc) => `${d.heatmap.docs[r][cc]} faturas`} />
        </ChartCard>
        <ChartCard title="Melhores clientes" sub="Clique para filtrar" table={{ rows: d.rankings.customer, columns: rankCols }}>
          <BarList
            items={d.rankings.customer.map((x: any) => ({ id: x.id, label: x.label, value: x.net, prev: x.prev }))}
            onSelect={(it) => a.toggleFilter('customerId', it.id, it.label)}
            selected={a.filters.customerId}
            limit={8}
          />
        </ChartCard>
        <ChartCard title="Artigos mais vendidos" sub="Clique para filtrar" table={{ rows: d.rankings.product, columns: rankCols }}>
          <BarList
            items={d.rankings.product.map((x: any) => ({ id: x.id, label: x.label, value: x.net, prev: x.prev }))}
            onSelect={(it) => a.toggleFilter('productId', it.id, it.label)}
            selected={a.filters.productId}
            limit={8}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

const rankCols = [
  { h: 'Nome', r: (x: any) => x.label },
  { h: 'Vendas', num: true, r: (x: any) => eur(x.net) },
  { h: 'Comparação', num: true, r: (x: any) => eur(x.prev) },
  { h: 'Var. %', num: true, r: (x: any) => (x.growth == null ? '—' : fmtPct(x.growth)) },
  { h: 'Peso %', num: true, r: (x: any) => (x.share == null ? '—' : fmtPct(x.share)) },
  { h: 'Margem', num: true, r: (x: any) => eur(x.margin) },
  { h: 'Margem %', num: true, r: (x: any) => (x.marginPct == null ? '—' : fmtPct(x.marginPct)) },
  { h: 'Quantidade', num: true, r: (x: any) => fmtQty(x.qty) },
  { h: 'Desc. %', num: true, r: (x: any) => (x.discountPct == null ? '—' : fmtPct(x.discountPct)) },
];
const famCols = rankCols;

function Rankings({ d, a }: P) {
  const [dim, setDim] = useState('customer');
  const [sort, setSort] = useState<'net' | 'margin' | 'growth' | 'marginPct'>('net');
  const def = DIMS.find((x) => x.k === dim)!;
  const list = [...(d.rankings[dim] ?? [])].sort((x: any, y: any) => (y[sort] ?? -1e12) - (x[sort] ?? -1e12));
  const val = (x: any) => (sort === 'margin' ? x.margin : sort === 'growth' ? (x.growth ?? 0) : sort === 'marginPct' ? (x.marginPct ?? 0) : x.net);
  const fmt = sort === 'growth' || sort === 'marginPct' ? fmtPct : fmtEur0;
  return (
    <>
      <div className="an-tabs">
        {DIMS.map((x) => (
          <button key={x.k} className={`btn small ${dim === x.k ? 'primary' : ''}`} onClick={() => setDim(x.k)}>
            {x.label} <span className="muted">({d.counts[x.k]})</span>
          </button>
        ))}
        <span className="grow" />
        <select value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Ordenar por">
          <option value="net">Ordenar por vendas</option>
          <option value="margin">Ordenar por margem (€)</option>
          <option value="marginPct">Ordenar por margem %</option>
          <option value="growth">Ordenar por crescimento</option>
        </select>
      </div>
      {dim === 'family' && d.familyLevel > 0 && (
        <div className="alert info" style={{ marginBottom: 10 }}>
          A mostrar as subfamílias da família filtrada. Clique numa subfamília para descer mais um nível.
        </div>
      )}
      <ChartGrid>
        <ChartCard title={`${def.label} — ranking`} sub="Clique numa barra para filtrar toda a análise">
          <BarList
            items={list.map((x: any) => ({
              id: x.id,
              label: x.label,
              value: val(x),
              prev: sort === 'net' ? x.prev : undefined,
              sub: sort === 'net' ? `${fmtPct(x.share ?? 0)} · margem ${fmtPct(x.marginPct ?? 0)}` : undefined,
            }))}
            fmt={fmt}
            showDelta={sort === 'net'}
            onSelect={(it) => a.toggleFilter(def.key, it.id, it.label)}
            selected={a.filters[def.key]}
            limit={15}
          />
        </ChartCard>
        <ChartCard title="Concentração" sub="Quanto pesam os maiores">
          <ParetoCurve
            points={
              list.length
                ? (d.rankings[dim] as any[])
                    .filter((x) => x.net > 0)
                    .map((x, i, arr) => ({ x: ((i + 1) / arr.length) * 100, y: (arr.slice(0, i + 1).reduce((s, z) => s + z.net, 0) / arr.reduce((s, z) => s + z.net, 0)) * 100 }))
                : []
            }
          />
          <MixBar parts={(d.rankings[dim] as any[]).slice(0, 12).map((x) => ({ label: x.label, value: x.net }))} />
        </ChartCard>
      </ChartGrid>
      <div className="card flush">
        <DataTable
          rows={list}
          exportTitle={`Ranking_${def.label}`}
          onRow={(x: any) => a.toggleFilter(def.key, x.id, x.label)}
          columns={[
            ...rankCols,
            ...(dim === 'customer' || dim === 'salesperson' ? [{ h: 'Faturas', num: true, r: (x: any) => x.docs }] : [{ h: 'Linhas', num: true, r: (x: any) => x.docs }]),
          ]}
        />
      </div>
    </>
  );
}

function Customers({ d, a }: P) {
  const { data: rfm } = useQuery({ queryKey: ['an-rfm', a.query], queryFn: () => get('/analytics/sales/rfm' + qs(a.query)) });
  const { data: coh } = useQuery({ queryKey: ['an-coh', a.query], queryFn: () => get('/analytics/sales/cohorts' + qs(a.query)) });
  const [seg, setSeg] = useState('');
  const mv = d.customerMoves;
  const custs = (rfm?.customers ?? []).filter((c: any) => !seg || c.segment === seg);
  return (
    <>
      <KpiGrid>
        <Kpi label="Clientes ativos" value={d.kpis.cur.customers} prev={d.kpis.prev.customers} fmt={fmtInt} />
        <Kpi label="Clientes novos" value={d.kpis.cur.newCustomers} prev={d.kpis.prev.newCustomers} fmt={fmtInt} hint="1.ª compra dentro do período" />
        <Kpi
          label="Sem compras no período"
          value={d.kpis.cur.lostCustomers}
          fmt={fmtInt}
          tone={d.kpis.cur.lostCustomers ? 'warn' : undefined}
          hint="Compraram no período de comparação e não neste"
        />
        <Kpi label="Venda média por cliente" value={d.kpis.cur.perCustomer} prev={d.kpis.prev.perCustomer} />
        <Kpi
          label="Concentração (top 20%)"
          value={d.abcCustomers.curve.find((p: any) => p.x >= 20)?.y ?? null}
          fmt={fmtPct}
          hint="% das vendas feitas pelos 20% maiores clientes"
        />
      </KpiGrid>
      <SectionTitle title="Segmentação RFM" sub={rfm ? `Recência, frequência e valor nos 12 meses até ${dmy(rfm.to)} · clique num segmento` : ''} />
      {rfm && (
        <>
          <div className="seg-grid" style={{ marginBottom: 14 }}>
            {rfm.segments.map((s: any) => (
              <div key={s.key} className={`seg-card ${seg === s.key ? 'selected' : ''}`} onClick={() => setSeg(seg === s.key ? '' : s.key)} title={s.hint}>
                <div className="muted small">{s.key}</div>
                <div className="big">{s.count}</div>
                <div className="small">
                  {fmtEur0(s.net)} · {fmtPct(s.share ?? 0)}
                </div>
                <div className="muted small">{s.hint}</div>
              </div>
            ))}
          </div>
          <div className="card flush" style={{ marginBottom: 14 }}>
            <DataTable
              rows={custs}
              exportTitle={`Clientes_RFM${seg ? '_' + seg : ''}`}
              onRow={(c: any) => a.setFilter('customerId', c.id, c.name)}
              columns={[
                { h: 'Cliente', r: (c: any) => <strong>{c.name}</strong> },
                { h: 'Localidade', r: (c: any) => c.city },
                { h: 'Segmento RFM', r: (c: any) => c.segment },
                { h: 'Última compra', r: (c: any) => `${dmy(c.last)} (${c.recency} d.)` },
                { h: 'Compras 12 m', num: true, r: (c: any) => c.freq },
                { h: 'Vendas 12 m', num: true, r: (c: any) => eur(c.net) },
                { h: 'Margem', num: true, r: (c: any) => eur(c.margin) },
                { h: 'R · F · M', num: true, r: (c: any) => `${c.r} · ${c.f} · ${c.m}` },
              ]}
            />
          </div>
        </>
      )}
      <SectionTitle title="Ganhos e perdas de clientes" sub={`Atual vs ${CMP_LABEL[a.compare]}`} />
      <ChartGrid>
        <ChartCard title="🆕 Clientes ganhos" sub="Compraram agora e não no período de comparação">
          <BarList
            items={mv.gained.map((x: any) => ({ id: x.id, label: x.label, value: x.net }))}
            showDelta={false}
            onSelect={(it) => a.toggleFilter('customerId', it.id, it.label)}
          />
        </ChartCard>
        <ChartCard title="👋 Clientes perdidos" sub="Compraram no período de comparação e não agora">
          <BarList
            items={mv.lost.map((x: any) => ({ id: x.id, label: x.label, value: x.prev }))}
            showDelta={false}
            color={C_PREV}
            onSelect={(it) => a.toggleFilter('customerId', it.id, it.label)}
          />
        </ChartCard>
        <ChartCard title="📈 Maiores subidas">
          <BarList
            items={mv.up.map((x: any) => ({ id: x.id, label: x.label, value: x.delta, sub: `${fmtEur0(x.prev)} → ${fmtEur0(x.net)}` }))}
            showDelta={false}
            onSelect={(it) => a.toggleFilter('customerId', it.id, it.label)}
          />
        </ChartCard>
        <ChartCard title="📉 Maiores descidas">
          <BarList
            items={mv.down.map((x: any) => ({ id: x.id, label: x.label, value: x.delta, sub: `${fmtEur0(x.prev)} → ${fmtEur0(x.net)}` }))}
            showDelta={false}
            onSelect={(it) => a.toggleFilter('customerId', it.id, it.label)}
          />
        </ChartCard>
      </ChartGrid>
      <SectionTitle title="Retenção por coorte" sub="Clientes agrupados pelo mês da 1.ª compra: % que voltou a comprar em cada mês seguinte (M0 = mês de entrada)" />
      <div className="card">{coh ? <CohortGrid cohorts={coh.cohorts} /> : <span className="muted">A calcular…</span>}</div>
    </>
  );
}

function Products({ d, a }: P) {
  const abc = d.abcProducts;
  const [cls, setCls] = useState('');
  const items = abc.items.filter((x: any) => !cls || x.cls === cls);
  const prods = d.rankings.product.filter((x: any) => x.net > 0);
  const avgNet = prods.length ? prods.reduce((s: number, x: any) => s + x.net, 0) / prods.length : 0;
  const avgM = d.kpis.cur.marginPct ?? 0;
  const lowMargin = [...prods]
    .filter((x: any) => (x.marginPct ?? 0) < avgM - 8)
    .sort((x: any, y: any) => y.net - x.net)
    .slice(0, 8);
  return (
    <>
      <ChartGrid>
        <ChartCard title="Curva ABC dos artigos" sub="A: 80% das vendas · B: os 15% seguintes · C: os últimos 5%">
          <ParetoCurve points={abc.curve} />
        </ChartCard>
        <ChartCard
          title="Classes ABC"
          table={{
            rows: abc.summary,
            columns: [
              { h: 'Classe', r: (x: any) => x.cls },
              { h: 'Artigos', num: true, r: (x: any) => x.count },
              { h: '% artigos', num: true, r: (x: any) => fmtPct(x.countPct ?? 0) },
              { h: 'Vendas', num: true, r: (x: any) => eur(x.net) },
              { h: '% vendas', num: true, r: (x: any) => fmtPct(x.netPct ?? 0) },
            ],
          }}
        >
          <div className="seg-grid">
            {abc.summary.map((s: any) => (
              <div key={s.cls} className={`seg-card ${cls === s.cls ? 'selected' : ''}`} onClick={() => setCls(cls === s.cls ? '' : s.cls)}>
                <div className="muted small">Classe {s.cls}</div>
                <div className="big">{s.count} artigos</div>
                <div className="small">
                  {fmtPct(s.countPct ?? 0)} dos artigos · {fmtPct(s.netPct ?? 0)} das vendas
                </div>
              </div>
            ))}
          </div>
          <p className="muted small">Classe A merece stock garantido e acompanhamento de preço; classe C é candidata a revisão de gama ou a encomenda só por pedido.</p>
        </ChartCard>
        <ChartCard span={2} title="Matriz margem × vendas" sub="Cada bolha é um artigo (tamanho = quantidade). Linhas a tracejado: médias. Clique para filtrar">
          <Scatter
            points={prods.slice(0, 80).map((x: any) => ({ id: x.id, label: x.label, x: x.net, y: x.marginPct ?? 0, r: x.qty }))}
            xLabel="Vendas líquidas"
            yLabel="Margem %"
            xRef={avgNet}
            yRef={avgM}
            quadrants={['⭐ Estrelas', '💎 Nicho rentável', '🔍 A rever', '📦 Volume (margem baixa)']}
            onSelect={(id) => a.toggleFilter('productId', id, prods.find((p: any) => p.id === id)?.label)}
          />
        </ChartCard>
        {lowMargin.length > 0 && (
          <ChartCard title="⚠️ Margem abaixo da média" sub={`Artigos com margem 8 p.p. abaixo da média (${fmtPct(avgM)})`}>
            <BarList
              items={lowMargin.map((x: any) => ({ id: x.id, label: x.label, value: x.marginPct ?? 0, sub: `vendas ${fmtEur0(x.net)}` }))}
              fmt={fmtPct}
              showDelta={false}
              color="#b3261e"
              onSelect={(it) => a.toggleFilter('productId', it.id, it.label)}
            />
          </ChartCard>
        )}
        <ChartCard title="Margem por família" table={{ rows: d.rankings.family, columns: rankCols }}>
          <BarList
            items={d.rankings.family.map((x: any) => ({ id: x.id, label: x.label, value: x.marginPct ?? 0, sub: `margem ${fmtEur0(x.margin)}` }))}
            fmt={fmtPct}
            showDelta={false}
            onSelect={(it) => a.toggleFilter('familyId', it.id, it.label)}
          />
        </ChartCard>
      </ChartGrid>
      <div className="card flush">
        <DataTable
          rows={items}
          exportTitle="Artigos_ABC"
          onRow={(x: any) => a.toggleFilter('productId', x.id, x.label)}
          columns={[
            { h: '#', num: true, r: (x: any) => x.rank },
            { h: 'Artigo', r: (x: any) => x.label },
            { h: 'Classe', r: (x: any) => <span className={`badge ${x.cls === 'A' ? 'green' : x.cls === 'B' ? 'orange' : ''}`}>{x.cls}</span> },
            { h: 'Vendas', num: true, r: (x: any) => eur(x.net) },
            { h: 'Margem', num: true, r: (x: any) => eur(x.margin) },
            { h: '% acumulada', num: true, r: (x: any) => fmtPct(x.cumPct) },
          ]}
        />
      </div>
    </>
  );
}

function Forecast({ a }: { a: ReturnType<typeof useAnalyticsParams<Key>> }) {
  const { data } = useQuery({ queryKey: ['an-fc', a.query], queryFn: () => get('/analytics/sales/forecast' + qs(a.query)) });
  if (!data) return <div className="card muted">A calcular…</div>;
  const m = data.months;
  return (
    <>
      <KpiGrid>
        <Kpi label={`Vendas ${data.year} até hoje`} value={data.ytd} />
        <Kpi label={`Previsão para ${data.year}`} value={data.forecast} prev={data.lastYearTotal} sub={`ano anterior: ${fmtEur0(data.lastYearTotal)}`} />
        <Kpi
          label="Ritmo face ao ano anterior"
          value={data.ratio}
          fmt={(x) => `${x > 0 ? '+' : ''}${fmtPct(x)}`}
          hint="Variação do acumulado do ano face ao mesmo período do ano anterior"
        />
        <Kpi label="Falta faturar (previsão)" value={Math.max(0, data.forecast - data.ytd)} />
      </KpiGrid>
      <ChartCard
        title={`Previsão mensal de ${data.year}`}
        sub="Meses fechados: real · meses seguintes: mesmo mês do ano anterior × ritmo de crescimento do ano"
        table={{
          rows: m,
          columns: [
            { h: 'Mês', r: (x: any) => MONTHS[x.month - 1] },
            { h: 'Real', num: true, r: (x: any) => (x.actual == null ? '—' : eur(x.actual)) },
            { h: 'Previsto', num: true, r: (x: any) => (x.projected == null ? '—' : eur(x.projected)) },
            { h: 'Ano anterior', num: true, r: (x: any) => eur(x.lastYear) },
          ],
        }}
      >
        <ColumnChart
          labels={m.map((x: any) => MONTHS[x.month - 1])}
          series={[
            { name: 'Real', values: m.map((x: any) => x.actual), color: C_CUR },
            { name: 'Previsto (a faturar)', values: m.map((x: any) => (x.projected == null ? null : Math.max(0, x.projected - (x.actual ?? 0)))), color: '#b9c58f' },
            { name: 'Ano anterior', values: m.map((x: any) => x.lastYear), color: C_PREV },
          ]}
          height={280}
        />
      </ChartCard>
      <p className="muted small">
        A previsão é uma estimativa simples (sazonalidade do ano anterior ajustada ao crescimento do ano). Não substitui objetivos definidos pela gestão.
      </p>
    </>
  );
}
