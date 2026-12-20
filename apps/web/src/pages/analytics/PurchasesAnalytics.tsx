import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../../lib/api';
import { dmy, eur } from '../../lib/format';
import { DataTable, PageHead, Tabs } from '../../components/ui';
import { CMP_LABEL, DimSelect, Insights, PeriodBar, SectionTitle, useAnalyticsParams } from '../../components/analytics';
import { EvolutionView } from '../../components/EvolutionView';
import {
  BarList,
  C_CUR,
  C_PREV,
  ChartCard,
  ChartGrid,
  ColumnChart,
  Delta,
  fmtDays,
  fmtEur0,
  fmtInt,
  fmtPct,
  fmtQty,
  Kpi,
  KpiGrid,
  LineChart,
  MixBar,
  ParetoCurve,
} from '../../components/charts';

const KEYS = ['supplierId', 'productId', 'familyId', 'brandId', 'partnerId'] as const;
type Key = (typeof KEYS)[number];
const NAMES: Record<Key, string> = { supplierId: 'Fornecedor', productId: 'Artigo', familyId: 'Família', brandId: 'Marca', partnerId: 'Parceiro' };
const DIMS: Array<{ k: string; label: string; key: Key }> = [
  { k: 'supplier', label: 'Fornecedores', key: 'supplierId' },
  { k: 'product', label: 'Artigos', key: 'productId' },
  { k: 'family', label: 'Famílias', key: 'familyId' },
  { k: 'brand', label: 'Marcas', key: 'brandId' },
  { k: 'partner', label: 'Parceiros', key: 'partnerId' },
];
type Tab = 'geral' | 'rankings' | 'precos' | 'evolucao' | 'pagamentos';
type A = ReturnType<typeof useAnalyticsParams<Key>>;
type P = { d: any; a: A };
const fmtEur2 = (v: number) => eur(v);

const TABS: Array<[Tab, string]> = [
  ['geral', 'Visão geral'],
  ['rankings', 'Fornecedores e rankings'],
  ['precos', 'Preços de compra'],
  ['evolucao', 'Evolução'],
  ['pagamentos', 'Dívida e receções'],
];

/** Análise de compras; `only` limita os separadores (o primeiro é o predefinido) */
export function PurchasesAnalytics({ only, title = 'Análise de compras', sub }: { only?: Tab[]; title?: string; sub?: string } = {}) {
  const a = useAnalyticsParams(KEYS);
  const tabs = only ? TABS.filter(([k]) => only.includes(k)) : TABS;
  const first = tabs[0][0];
  const tab = (tabs.some(([k]) => k === a.tab) ? a.tab : first) as Tab;
  const { data: opts } = useQuery({ queryKey: ['an-p-options'], queryFn: () => get('/analytics/purchases/options') });
  const { data, isFetching } = useQuery({ queryKey: ['an-purch', a.query], queryFn: () => get('/analytics/purchases' + qs(a.query)), placeholderData: (p) => p });
  return (
    <>
      <PageHead title={title} sub={`${sub ?? 'Fornecedores, preços, dívida e receções'} · comparação com o ${CMP_LABEL[a.compare]}${isFetching ? ' · a atualizar…' : ''}`} />
      <PeriodBar a={a} names={NAMES} title={title}>
        {opts && (
          <>
            <DimSelect label="Fornecedor" value={a.filters.supplierId} options={opts.suppliers} onChange={(id, n) => a.setFilter('supplierId', id, n)} />
            <DimSelect
              label="Família"
              value={a.filters.familyId}
              options={opts.families.map((f: any) => ({ id: f.id, name: `${'  '.repeat(f.level)}${f.name.split(' > ').pop()}` }))}
              onChange={(id) => a.setFilter('familyId', id, opts.families.find((f: any) => f.id === id)?.name)}
              all="Todas"
            />
            <DimSelect label="Marca" value={a.filters.brandId} options={opts.brands} onChange={(id, n) => a.setFilter('brandId', id, n)} all="Todas" />
            <DimSelect
              label="Parceiro"
              value={a.filters.partnerId}
              options={[...opts.partners, { id: 'none', name: '(sem parceiro)' }]}
              onChange={(id, n) => a.setFilter('partnerId', id, n)}
            />
          </>
        )}
      </PeriodBar>
      {tabs.length > 1 && <Tabs<Tab> value={tab} onChange={(t) => a.update({ tab: t === first ? null : t })} tabs={tabs} />}
      {tab === 'evolucao' ? (
        <EvolutionView
          endpoint="/analytics/purchases/evolution"
          query={a.query}
          dims={DIMS}
          metrics={[
            ['net', 'Compras (€)'],
            ['qty', 'Quantidade'],
          ]}
          onPick={(key, id, label) => a.toggleFilter(key as Key, id, label)}
        />
      ) : !data ? (
        <div className="card muted">A calcular…</div>
      ) : (
        <>
          {tab === 'geral' && <Overview d={data} a={a} />}
          {tab === 'rankings' && <Rankings d={data} a={a} />}
          {tab === 'precos' && <Prices d={data} a={a} />}
          {tab === 'pagamentos' && <Payables d={data} a={a} />}
        </>
      )}
    </>
  );
}

function Overview({ d, a }: P) {
  const k = d.kpis;
  const labels = d.trend.map((t: any) => t.label);
  const go = (tab: Tab) => a.update({ tab });
  return (
    <>
      <Insights items={d.insights} />
      <KpiGrid>
        <Kpi label="Compras (sem IVA)" value={k.net} prev={k.prevNet} spark={d.trend.map((t: any) => t.cur)} invert />
        <Kpi label="Faturas de fornecedor" value={k.docs} prev={k.prevDocs} fmt={fmtInt} sub={`${k.lines} linhas`} />
        <Kpi label="Fornecedores ativos" value={k.suppliers} prev={k.prevSuppliers} fmt={fmtInt} onClick={() => go('rankings')} />
        <Kpi label="Fatura média" value={k.avgDoc} prev={k.prevAvgDoc} />
        <Kpi
          label="Desconto obtido"
          value={k.discPct}
          prev={k.prevDiscPct}
          fmt={fmtPct}
          deltaAbs
          sub={fmtEur0(k.discount)}
          hint="Desconto comercial nas faturas, em % do valor bruto"
        />
        <Kpi
          label="Variação de preços"
          value={k.inflation}
          fmt={(v) => `${v > 0 ? '+' : ''}${fmtPct(v)}`}
          tone={k.inflation > 2 ? 'warn' : k.inflation < 0 ? 'good' : undefined}
          sub={k.priceImpact ? `${k.priceImpact > 0 ? '+' : ''}${fmtEur0(k.priceImpact)} de impacto` : 'mesmo cabaz de artigos'}
          hint="Preço médio dos mesmos artigos face ao período de comparação, ponderado pela quantidade comprada"
          onClick={() => go('precos')}
        />
        <Kpi
          label="Compras / custo das vendas"
          value={k.coverageRatio}
          fmt={fmtPct}
          sub={`custo das vendas ${fmtEur0(k.cogs)}`}
          hint="Acima de 100%: comprou mais do que vendeu (stock a aumentar); abaixo: stock a baixar"
        />
        <Kpi
          label="Dívida a fornecedores"
          value={k.open}
          sub={k.overdue ? `${fmtEur0(k.overdue)} vencida` : 'nada vencido'}
          tone={k.overdue > 0 ? 'warn' : undefined}
          onClick={() => go('pagamentos')}
        />
        <Kpi
          label="Prazo médio de pagamento"
          value={k.dpo}
          fmt={fmtDays}
          sub={k.avgTerms != null ? `contratado ${k.avgTerms} d.` : undefined}
          tone={k.dpo != null && k.avgTerms != null && k.dpo > k.avgTerms + 10 ? 'warn' : undefined}
          hint="Dívida atual ÷ compras com IVA dos últimos 90 dias × 90"
        />
        <Kpi
          label="Encomendas por receber"
          value={k.pendingOrders}
          sub={`${k.pendingDocs} encomendas${k.lateOrders ? ` · ${k.lateOrders} atrasadas` : ''}`}
          tone={k.lateOrders ? 'warn' : undefined}
        />
        <Kpi
          label="Receções com diferenças"
          value={k.diffRate}
          fmt={fmtPct}
          sub={`${k.diffLines} de ${k.recvLines} linhas · ${fmtEur0(k.diffValue)}`}
          tone={k.diffRate > 3 ? 'warn' : undefined}
          onClick={() => go('pagamentos')}
        />
        <Kpi label="Peso do maior fornecedor" value={k.top1} fmt={fmtPct} sub={`3 maiores: ${k.top3 == null ? '—' : fmtPct(k.top3)}`} tone={k.top1 >= 35 ? 'warn' : undefined} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Compras por período"
          sub={`Atual vs ${CMP_LABEL[a.compare]}`}
          table={{
            rows: d.trend,
            columns: [
              { h: 'Período', r: (t: any) => t.label },
              { h: 'Compras', num: true, r: (t: any) => fmtEur0(t.cur) },
              { h: 'Comparação', num: true, r: (t: any) => fmtEur0(t.prev) },
              { h: 'Variação', num: true, r: (t: any) => <Delta cur={t.cur} prev={t.prev} invert /> },
            ],
          }}
        >
          <LineChart
            labels={labels}
            series={[
              { name: 'Atual', values: d.trend.map((t: any) => t.cur), color: C_CUR, area: true },
              ...(a.compare === 'none' ? [] : [{ name: 'Comparação', values: d.trend.map((t: any) => t.prev), color: C_PREV, dashed: true }]),
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Compras vs custo das vendas"
          sub="Quando as compras ficam acima, o stock cresce"
          table={{
            rows: d.trend,
            columns: [
              { h: 'Período', r: (t: any) => t.label },
              { h: 'Compras', num: true, r: (t: any) => fmtEur0(t.cur) },
              { h: 'Custo das vendas', num: true, r: (t: any) => fmtEur0(t.cogs) },
              { h: 'Diferença', num: true, r: (t: any) => fmtEur0(t.cur - t.cogs) },
            ],
          }}
        >
          <ColumnChart
            labels={labels}
            series={[
              { name: 'Compras', values: d.trend.map((t: any) => t.cur), color: C_CUR },
              { name: 'Custo das vendas', values: d.trend.map((t: any) => t.cogs), color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard title="Maiores fornecedores" sub="Clique para filtrar">
          <BarList
            items={d.rankings.supplier.map((x: any) => ({ id: x.id, label: x.label, value: x.net, prev: x.prev, sub: `${fmtPct(x.share ?? 0)} · ${x.docs} faturas` }))}
            onSelect={(it) => a.toggleFilter('supplierId', it.id, it.label)}
            selected={a.filters.supplierId}
            invert
            limit={8}
          />
        </ChartCard>
        <ChartCard title={d.familyLevel ? 'Subfamílias' : 'Famílias'} sub="Clique para filtrar ou descer um nível">
          <BarList
            items={d.rankings.family.map((x: any) => ({ id: x.id, label: x.label, value: x.net, prev: x.prev, sub: fmtPct(x.share ?? 0) }))}
            onSelect={(it) => a.toggleFilter('familyId', it.id, it.label)}
            selected={a.filters.familyId}
            invert
            limit={8}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

function Rankings({ d, a }: P) {
  const [dim, setDim] = useState('supplier');
  const [sort, setSort] = useState<'net' | 'growth' | 'discPct'>('net');
  const def = DIMS.find((x) => x.k === dim)!;
  const list = [...(d.rankings[dim] ?? [])].sort((x: any, y: any) => (y[sort] ?? -1e12) - (x[sort] ?? -1e12));
  const pos = (d.rankings[dim] as any[]).filter((x) => x.net > 0);
  const posTot = pos.reduce((s, x) => s + x.net, 0);
  const k = d.kpis;
  return (
    <>
      {dim === 'supplier' && (
        <KpiGrid>
          <Kpi label="Peso do maior fornecedor" value={k.top1} fmt={fmtPct} tone={k.top1 >= 35 ? 'warn' : undefined} />
          <Kpi label="Peso dos 3 maiores" value={k.top3} fmt={fmtPct} />
          <Kpi
            label="Índice de concentração (HHI)"
            value={k.hhi}
            fmt={fmtInt}
            sub={k.hhi == null ? undefined : k.hhi > 2500 ? 'muito concentrado' : k.hhi > 1500 ? 'concentrado' : 'diversificado'}
            tone={k.hhi > 2500 ? 'warn' : undefined}
            hint="Soma dos quadrados das quotas (0–10 000). Acima de 2500 há forte dependência."
          />
          <Kpi
            label="Artigos com um só fornecedor"
            value={k.singleSource}
            fmt={fmtInt}
            sub={`de ${k.products} comprados`}
            hint="Risco de abastecimento: não há alternativa no período"
          />
        </KpiGrid>
      )}
      <div className="an-tabs">
        {DIMS.map((x) => (
          <button key={x.k} className={`btn small ${dim === x.k ? 'primary' : ''}`} onClick={() => setDim(x.k)}>
            {x.label} <span className="muted">({d.rankings[x.k]?.length ?? 0})</span>
          </button>
        ))}
        <span className="grow" />
        <select className="an-sel" value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Ordenar por">
          <option value="net">Ordenar por compras</option>
          <option value="growth">Ordenar por crescimento</option>
          <option value="discPct">Ordenar por desconto obtido</option>
        </select>
      </div>
      <ChartGrid>
        <ChartCard title={`${def.label} — ranking`} sub="Clique numa barra para filtrar toda a análise">
          <BarList
            items={list.map((x: any) => ({
              id: x.id,
              label: x.label,
              value: sort === 'growth' ? (x.growth ?? 0) : sort === 'discPct' ? (x.discPct ?? 0) : x.net,
              prev: sort === 'net' ? x.prev : undefined,
              sub: sort === 'net' ? `${fmtPct(x.share ?? 0)} · ${fmtQty(x.qty)} un.` : undefined,
            }))}
            fmt={sort === 'net' ? fmtEur0 : fmtPct}
            showDelta={sort === 'net'}
            invert
            onSelect={(it) => a.toggleFilter(def.key, it.id, it.label)}
            selected={a.filters[def.key]}
            limit={15}
          />
        </ChartCard>
        <ChartCard title="Concentração" sub="Quanto pesam os maiores (curva de Pareto)">
          <ParetoCurve points={pos.map((x, i) => ({ x: ((i + 1) / pos.length) * 100, y: (pos.slice(0, i + 1).reduce((s, z) => s + z.net, 0) / posTot) * 100 }))} />
          <MixBar parts={pos.slice(0, 12).map((x) => ({ label: x.label, value: x.net }))} />
        </ChartCard>
      </ChartGrid>
      <div className="card flush">
        <DataTable
          rows={list}
          exportTitle={`Compras_${def.label}`}
          onRow={(x: any) => a.toggleFilter(def.key, x.id, x.label)}
          columns={[
            { h: def.label.replace(/s$/, ''), r: (x: any) => x.label },
            { h: 'Compras', num: true, r: (x: any) => <b>{fmtEur0(x.net)}</b> },
            { h: 'Comparação', num: true, r: (x: any) => fmtEur0(x.prev) },
            { h: 'Variação', num: true, r: (x: any) => <Delta cur={x.net} prev={x.prev} invert /> },
            { h: 'Quota', num: true, r: (x: any) => (x.share == null ? '—' : fmtPct(x.share)) },
            { h: 'Quantidade', num: true, r: (x: any) => fmtQty(x.qty) },
            { h: 'Preço médio', num: true, r: (x: any) => (x.avgPrice == null ? '—' : fmtEur2(x.avgPrice)) },
            { h: 'Desconto', num: true, r: (x: any) => (x.discPct == null ? '—' : fmtPct(x.discPct)) },
            { h: 'Faturas', num: true, r: (x: any) => x.docs },
          ]}
        />
      </div>
    </>
  );
}

function Prices({ d, a }: P) {
  const [only, setOnly] = useState<'all' | 'up' | 'down'>('all');
  const k = d.kpis;
  const list = (d.prices as any[]).filter((x) => (only === 'up' ? (x.change ?? 0) > 0 : only === 'down' ? (x.change ?? 0) < 0 : true));
  const byImpact = (d.prices as any[]).filter((x) => x.impact != null).sort((x, y) => Math.abs(y.impact) - Math.abs(x.impact));
  const idx = d.priceIndex.filter((x: any) => x.value != null);
  return (
    <>
      <KpiGrid>
        <Kpi
          label="Variação de preços (cabaz)"
          value={k.inflation}
          fmt={(v) => `${v > 0 ? '+' : ''}${fmtPct(v)}`}
          tone={k.inflation > 2 ? 'warn' : k.inflation < 0 ? 'good' : undefined}
          hint="Mesmos artigos, ponderados pela quantidade comprada agora"
        />
        <Kpi
          label="Impacto no custo"
          value={k.priceImpact}
          tone={k.priceImpact > 0 ? 'warn' : 'good'}
          sub={k.priceImpact > 0 ? 'pago a mais pelos aumentos' : 'poupado com as descidas'}
        />
        <Kpi label="Artigos a subir" value={(d.prices as any[]).filter((x) => (x.change ?? 0) > 0.5).length} fmt={fmtInt} sub={`de ${k.products} comprados`} />
        <Kpi label="Artigos a descer" value={(d.prices as any[]).filter((x) => (x.change ?? 0) < -0.5).length} fmt={fmtInt} />
        <Kpi label="Desconto médio obtido" value={k.discPct} prev={k.prevDiscPct} fmt={fmtPct} deltaAbs />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Variação dos preços de compra por mês"
          sub="Face ao preço médio de cada artigo no período de comparação (índice 100 = 0%)"
          table={{
            rows: idx,
            columns: [
              { h: 'Mês', r: (x: any) => x.key },
              { h: 'Índice', num: true, r: (x: any) => x.value.toFixed(1) },
              { h: 'Variação', num: true, r: (x: any) => `${x.value >= 100 ? '+' : ''}${fmtPct(x.value - 100)}` },
            ],
          }}
        >
          <LineChart
            labels={idx.map((x: any) => x.key.slice(5) + '/' + x.key.slice(2, 4))}
            series={[{ name: 'Variação', values: idx.map((x: any) => Math.round((x.value - 100) * 10) / 10), color: C_CUR, area: true }]}
            fmt={(v) => `${v > 0 ? '+' : ''}${fmtPct(v)}`}
            yFmt={(v) => `${v}%`}
          />
        </ChartCard>
        <ChartCard title="Maior impacto no custo" sub="(preço atual − anterior) × quantidade comprada · clique para filtrar">
          <BarList
            items={byImpact.map((x) => ({
              id: x.id,
              label: x.label,
              value: x.impact,
              sub: `${x.change > 0 ? '+' : ''}${fmtPct(x.change)} · ${fmtEur2(x.prevAvg)} → ${fmtEur2(x.avg)}`,
            }))}
            showDelta={false}
            onSelect={(it) => a.toggleFilter('productId', it.id, it.label)}
            limit={10}
          />
        </ChartCard>
      </ChartGrid>
      <SectionTitle title="Preço de compra por artigo" sub="Preço médio líquido (com desconto), mínimo e máximo no período, e a última compra">
        <select className="an-sel" value={only} onChange={(e) => setOnly(e.target.value as any)} aria-label="Mostrar">
          <option value="all">Todos os artigos</option>
          <option value="up">Só os que subiram</option>
          <option value="down">Só os que desceram</option>
        </select>
      </SectionTitle>
      <div className="card flush">
        <DataTable
          rows={list}
          exportTitle="Precos_de_compra"
          onRow={(x: any) => a.toggleFilter('productId', x.id, x.label)}
          columns={[
            { h: 'Artigo', r: (x: any) => x.label },
            { h: 'Preço médio', num: true, r: (x: any) => <b>{fmtEur2(x.avg)}</b> },
            { h: 'Anterior', num: true, r: (x: any) => (x.prevAvg == null ? '—' : fmtEur2(x.prevAvg)) },
            { h: 'Variação', num: true, r: (x: any) => <Delta cur={x.avg} prev={x.prevAvg} invert /> },
            { h: 'Mínimo', num: true, r: (x: any) => fmtEur2(x.min) },
            { h: 'Máximo', num: true, r: (x: any) => fmtEur2(x.max) },
            { h: 'Amplitude', num: true, r: (x: any) => fmtPct(x.spread) },
            { h: 'Última compra', r: (x: any) => (x.last == null ? '—' : `${fmtEur2(x.last)} · ${dmy(x.lastDate)}`) },
            { h: 'Fornecedor', r: (x: any) => `${x.lastSupplier ?? ''}${x.suppliers > 1 ? ` (+${x.suppliers - 1})` : ''}` },
            { h: 'Quantidade', num: true, r: (x: any) => fmtQty(x.qty) },
            { h: 'Compras', num: true, r: (x: any) => fmtEur0(x.net) },
          ]}
        />
      </div>
    </>
  );
}

function Payables({ d, a }: P) {
  const k = d.kpis;
  const p = d.payables;
  const r = d.receptions;
  return (
    <>
      <KpiGrid>
        <Kpi label="Dívida a fornecedores" value={k.open} />
        <Kpi label="Vencida" value={k.overdue} tone={k.overdue > 0 ? 'warn' : 'good'} sub={k.open ? `${fmtPct((k.overdue / k.open) * 100)} da dívida` : undefined} />
        <Kpi label="A pagar nos próximos 7 dias" value={p.weeks[0]?.amount ?? 0} />
        <Kpi label="Prazo médio de pagamento" value={k.dpo} fmt={fmtDays} sub={k.avgTerms != null ? `contratado ${k.avgTerms} d.` : undefined} />
        <Kpi label="Receções com diferenças" value={k.diffRate} fmt={fmtPct} sub={`${k.diffLines} linhas · ${fmtEur0(k.diffValue)}`} tone={k.diffRate > 3 ? 'warn' : undefined} />
        <Kpi label="Prazo de entrega real" value={k.leadDays} fmt={fmtDays} sub={k.onTimePct != null ? `${fmtPct(k.onTimePct)} dentro do prazo` : 'encomenda → receção'} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Antiguidade da dívida"
          sub="Por dias de atraso face ao vencimento (hoje)"
          table={{
            rows: p.aging,
            columns: [
              { h: 'Escalão', r: (x: any) => x.label },
              { h: 'Valor', num: true, r: (x: any) => fmtEur0(x.amount) },
            ],
          }}
        >
          <ColumnChart labels={p.aging.map((x: any) => x.label)} series={[{ name: 'Dívida', values: p.aging.map((x: any) => x.amount), color: C_CUR }]} />
        </ChartCard>
        <ChartCard
          title="Pagamentos a vencer"
          sub="Próximas 4 semanas"
          table={{
            rows: p.weeks,
            columns: [
              { h: 'Semana', r: (x: any) => `${dmy(x.from)} a ${dmy(x.to)}` },
              { h: 'Valor', num: true, r: (x: any) => fmtEur0(x.amount) },
            ],
          }}
        >
          <ColumnChart labels={p.weeks.map((x: any) => `${dmy(x.from).slice(0, 5)}`)} series={[{ name: 'A pagar', values: p.weeks.map((x: any) => x.amount), color: C_PREV }]} />
        </ChartCard>
      </ChartGrid>
      <SectionTitle title="Dívida por fornecedor" sub="Clique para filtrar a análise pelo fornecedor" />
      <div className="card flush">
        <DataTable
          rows={p.suppliers}
          exportTitle="Divida_fornecedores"
          empty="Sem dívida a fornecedores."
          onRow={(x: any) => a.toggleFilter('supplierId', x.id, x.label)}
          columns={[
            { h: 'Fornecedor', r: (x: any) => x.label },
            { h: 'Em dívida', num: true, r: (x: any) => <b>{fmtEur0(x.open)}</b> },
            ...p.aging.map((g: any) => ({ h: g.label, num: true, r: (x: any) => (x.buckets[g.k] ? fmtEur0(x.buckets[g.k]) : <span className="muted">·</span>) })),
          ]}
        />
      </div>
      <div style={{ height: 14 }} />
      <ChartGrid>
        <ChartCard title="Diferenças nas receções — motivos" sub="Linhas recebidas com quantidade diferente do documento do fornecedor">
          {r.reasons.length ? (
            <BarList items={r.reasons.map((x: any) => ({ id: x.reason, label: x.reason, value: x.lines, sub: fmtEur0(x.value) }))} fmt={fmtInt} showDelta={false} />
          ) : (
            <div className="muted">Sem diferenças no período.</div>
          )}
        </ChartCard>
        <ChartCard title="Diferenças por fornecedor" sub="Clique para filtrar">
          {r.suppliers.length ? (
            <BarList
              items={r.suppliers.map((x: any) => ({ id: x.id, label: x.label, value: x.lines, sub: fmtEur0(x.value) }))}
              fmt={fmtInt}
              showDelta={false}
              onSelect={(it) => a.toggleFilter('supplierId', it.id, it.label)}
            />
          ) : (
            <div className="muted">Sem diferenças no período.</div>
          )}
        </ChartCard>
      </ChartGrid>
      {r.lead.length > 0 && (
        <>
          <SectionTitle title="Prazos de entrega" sub="Da encomenda (ECF) à receção (VGR)" />
          <div className="card flush">
            <DataTable
              rows={r.lead}
              exportTitle="Prazos_de_entrega"
              columns={[
                { h: 'Fornecedor', r: (x: any) => x.label },
                { h: 'Receções', num: true, r: (x: any) => x.n },
                { h: 'Dias (média)', num: true, r: (x: any) => x.days.toFixed(1) },
                { h: 'Dentro do prazo', num: true, r: (x: any) => (x.onTimePct == null ? '—' : fmtPct(x.onTimePct)) },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}
