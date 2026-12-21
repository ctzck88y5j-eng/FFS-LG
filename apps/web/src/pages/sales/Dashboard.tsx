import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { BarList, C_CUR, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtDays, fmtEur0, fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Loading, PageHead } from '../../components/ui';
import { get, qs } from '../../lib/api';
import { eur } from '../../lib/format';
import { MONTHS, pctTxt, useFin, usePeriod } from '../finance/common';
import { AlertList } from './common';

const mLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

/** Dashboard comercial · visão global de vendas */
export function SalesDashboard() {
  const nav = useNavigate();
  const p = usePeriod();
  const { data: d } = useFin('/commercial/dashboard', { from: p.from, to: p.to });
  const { data: alerts } = useFin('/commercial/alerts');
  if (!d) return <Loading />;
  const c = d.cur;
  return (
    <>
      <PageHead title="📊 Dashboard comercial" sub="Visão global das vendas, comparada com o mesmo período do ano anterior" />
      {p.bar}
      <KpiGrid>
        <Kpi label="Vendas líquidas" value={c.net} prev={d.prev.net} onClick={() => nav('/vendas/inteligencia/vendas')} />
        <Kpi label="Margem bruta" value={c.margin} prev={d.prev.margin} sub={pctTxt(c.marginPct)} onClick={() => nav('/vendas/inteligencia/rentabilidade')} />
        <Kpi label="Clientes com compras" value={c.customers} prev={d.prev.customers} fmt={fmtInt} sub={`${d.newCustomers} novos`} />
        <Kpi label="Valor médio por documento" value={c.avgTicket} prev={d.prev.avgTicket} sub={`${c.docs} documentos`} />
      </KpiGrid>
      <KpiGrid>
        <Kpi label="Encomendas por satisfazer" value={d.openOrders.value} sub={`${d.openOrders.count} encomenda(s)`} onClick={() => nav('/vendas/encomendas/pendentes')} />
        <Kpi
          label="Pipeline ponderado"
          value={d.pipeline.weighted}
          sub={`${d.pipeline.count} oportunidade(s) · ${eur(d.pipeline.value)}`}
          onClick={() => nav('/vendas/crm/pipeline')}
        />
        <Kpi
          label="Em dívida de clientes"
          value={d.receivables.open}
          sub={d.receivables.overdue > 0 ? `${eur(d.receivables.overdue)} vencido` : 'nada vencido'}
          tone={d.receivables.overdue > 0 ? 'warn' : 'good'}
          onClick={() => nav('/financeiro/receber')}
        />
        <Kpi
          label="Conversão de orçamentos"
          value={d.quotes.rate}
          fmt={fmtPct}
          sub={`${d.quotes.converted} de ${d.quotes.count}`}
          onClick={() => nav('/vendas/encomendas/propostas')}
        />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Vendas por mês"
          sub="Últimos 12 meses e o mesmo mês do ano anterior"
          table={{
            rows: d.series.labels.map((m: string, i: number) => ({ m, cur: d.series.cur[i], prev: d.series.prev[i] })),
            columns: [
              { h: 'Mês', r: (r: any) => mLabel(r.m) },
              { h: 'Vendas', r: (r: any) => eur(r.cur), num: true },
              { h: 'Ano anterior', r: (r: any) => eur(r.prev), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={d.series.labels.map(mLabel)}
            series={[
              { name: 'Vendas', values: d.series.cur, color: C_CUR },
              { name: 'Ano anterior', values: d.series.prev, color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Vendas por vendedor"
          table={{
            rows: d.bySalesperson,
            columns: [
              { h: 'Vendedor', r: (r: any) => r.label },
              { h: 'Vendas', r: (r: any) => eur(r.value), num: true },
            ],
          }}
        >
          <BarList items={d.bySalesperson} showDelta={false} onSelect={() => nav('/vendas/equipa/vendedores')} />
        </ChartCard>
        <ChartCard
          title="Principais clientes"
          table={{
            rows: d.topCustomers,
            columns: [
              { h: 'Cliente', r: (r: any) => r.label },
              { h: 'Vendas', r: (r: any) => eur(r.value), num: true },
            ],
          }}
        >
          <BarList items={d.topCustomers} showDelta={false} onSelect={(i) => nav(`/clientes/${i.id}`)} />
        </ChartCard>
        <ChartCard
          title="Principais artigos"
          table={{
            rows: d.topProducts,
            columns: [
              { h: 'Artigo', r: (r: any) => r.label },
              { h: 'Vendas', r: (r: any) => eur(r.value), num: true },
            ],
          }}
        >
          <BarList items={d.topProducts} showDelta={false} />
        </ChartCard>
      </ChartGrid>
      <h3>🔔 Alertas</h3>
      {alerts ? <AlertList items={alerts.slice(0, 8)} empty="Sem alertas. Está tudo em ordem." /> : <Loading />}
    </>
  );
}

const FMT: Record<string, (v: number) => string> = { eur: fmtEur0, pct: fmtPct, int: fmtInt, days: fmtDays };

/** Indicadores de desempenho comercial */
export function SalesKpis() {
  const p = usePeriod();
  const { data: d } = useFin('/commercial/kpis', { from: p.from, to: p.to });
  return (
    <>
      <PageHead title="🎯 Indicadores de desempenho" sub="Os números que medem a saúde comercial, face ao mesmo período do ano anterior" />
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            {d.rows.slice(0, 8).map((r: any) => (
              <Kpi key={r.key} label={r.label} value={r.value} prev={r.prev} fmt={FMT[r.fmt]} invert={r.invert} hint={r.hint} deltaAbs={r.fmt === 'pct'} />
            ))}
          </KpiGrid>
          <DataTable
            rows={d.rows}
            columns={[
              { h: 'Indicador', r: (r: any) => <strong title={r.hint}>{r.label}</strong> },
              { h: 'Período', r: (r: any) => (r.value == null ? '—' : FMT[r.fmt](r.value)), num: true },
              { h: 'Ano anterior', r: (r: any) => (r.prev == null ? '—' : FMT[r.fmt](r.prev)), num: true },
              {
                h: 'Variação',
                num: true,
                r: (r: any) => {
                  if (r.value == null || r.prev == null) return '—';
                  const diff = r.fmt === 'pct' ? r.value - r.prev : r.prev ? ((r.value - r.prev) / Math.abs(r.prev)) * 100 : null;
                  if (diff == null) return '—';
                  const good = r.invert ? diff <= 0 : diff >= 0;
                  return (
                    <span
                      style={{ color: good ? 'var(--good, #2e7d32)' : 'var(--bad, #c62828)' }}
                    >{`${diff > 0 ? '+' : ''}${diff.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}${r.fmt === 'pct' ? ' p.p.' : '%'}`}</span>
                  );
                },
              },
              { h: 'Nota', r: (r: any) => <span className="muted small">{r.hint}</span> },
            ]}
          />
        </>
      )}
    </>
  );
}

/** Objetivos e resultados: todos os objetivos de vendas do ano com o realizado */
export function SalesTargetsOverview() {
  const nav = useNavigate();
  const year = new Date().getFullYear();
  const { data: rows } = useQuery({ queryKey: ['targets', 'SALES', year], queryFn: () => get<any[]>('/sales-targets' + qs({ year })) });
  if (!rows) return <Loading />;
  const value = rows.filter((r) => r.measure === 'VALUE');
  const global = value.find((r) => r.scope === 'Todos os artigos');
  const sum = (k: string) => value.reduce((a, r) => a + Number(r[k] || 0), 0);
  return (
    <>
      <PageHead title="🏁 Objetivos e resultados" sub={`Como estão as vendas de ${year} face ao orçamento e aos objetivos definidos`}>
        <button className="btn" onClick={() => nav('/vendas/planeamento/orcamento')}>
          Gerir objetivos
        </button>
      </PageHead>
      {!rows.length ? (
        <div className="alert info">
          Ainda não há objetivos de vendas para {year}. Crie o orçamento de vendas em <strong>Planeamento › Orçamento de vendas</strong> (objetivo global) e os objetivos por
          vendedor, família ou marca.
        </div>
      ) : (
        <>
          <KpiGrid>
            {global ? (
              <>
                <Kpi label="Orçamento de vendas" value={Number(global.amount)} />
                <Kpi label="Realizado" value={Number(global.actual)} sub={`${pctTxt(global.attainmentPct)} do orçamento`} tone={global.paceRatio < 90 ? 'warn' : 'good'} />
                <Kpi label="Devia estar feito até hoje" value={Number(global.expected)} />
                <Kpi label="Previsão de fecho" value={Number(global.forecast)} tone={Number(global.forecast) >= Number(global.amount) ? 'good' : 'warn'} />
              </>
            ) : (
              <>
                <Kpi label="Soma dos objetivos" value={sum('amount')} />
                <Kpi label="Realizado" value={sum('actual')} />
                <Kpi label="Previsão de fecho" value={sum('forecast')} />
              </>
            )}
          </KpiGrid>
          <DataTable
            rows={rows}
            onRow={() => nav('/vendas/planeamento/orcamento')}
            columns={[
              { h: 'Objetivo', r: (r: any) => <strong>{r.name}</strong> },
              { h: 'Âmbito', r: (r: any) => <span className="small">{r.scope}</span> },
              { h: 'Objetivo', r: (r: any) => (r.measure === 'QTY' ? fmtInt(Number(r.amount)) : eur(r.amount)), num: true },
              { h: 'Realizado', r: (r: any) => (r.measure === 'QTY' ? fmtInt(Number(r.actual)) : eur(r.actual)), num: true },
              {
                h: 'Progresso',
                r: (r: any) => (
                  <div className="meter" style={{ minWidth: 120 }}>
                    <div className="meter-track">
                      <div className="meter-bar" style={{ width: `${Math.min(100, r.attainmentPct ?? 0)}%`, background: (r.paceRatio ?? 100) < 90 ? '#e0a100' : undefined }} />
                    </div>
                    <span className="small">{pctTxt(r.attainmentPct)}</span>
                  </div>
                ),
              },
              { h: 'Previsão', r: (r: any) => (r.measure === 'QTY' ? fmtInt(Number(r.forecast)) : eur(r.forecast)), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

/** Alertas inteligentes */
export function SalesAlerts() {
  const { data } = useFin('/commercial/alerts');
  return (
    <>
      <PageHead
        title="🔔 Alertas inteligentes"
        sub="O programa vigia crédito, encomendas, entregas, propostas, contratos, clientes em risco e aprovações. Toque num alerta para tratar."
      />
      {data ? <AlertList items={data} empty="Sem alertas. Está tudo em ordem." /> : <Loading />}
    </>
  );
}
