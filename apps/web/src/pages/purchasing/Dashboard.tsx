import { useNavigate } from 'react-router-dom';
import { BarList, C_CUR, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtDays, fmtEur0, fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { Loading, PageHead } from '../../components/ui';
import { dmy, eur } from '../../lib/format';
import { MONTHS, Note, numTxt, pctTxt, useFin, usePeriod } from '../finance/common';

const LEVEL: Record<string, [string, string]> = { red: ['🔴', 'error'], orange: ['🟠', 'warn'], blue: ['🔵', 'info'] };

function AlertList({ items, empty }: { items: any[]; empty: string }) {
  const nav = useNavigate();
  if (!items.length) return <div className="muted">{empty}</div>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {items.map((a: any, i: number) => (
        <div key={i} className={`alert ${LEVEL[a.level][1]}`} style={{ margin: 0, cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'baseline' }} onClick={() => nav(a.to)}>
          <span aria-hidden>{a.task ? '☐' : LEVEL[a.level][0]}</span>
          <strong style={{ minWidth: 110 }}>{a.area}</strong>
          <span style={{ flex: 1 }}>{a.text}</span>
          {a.amount != null && <strong style={{ whiteSpace: 'nowrap' }}>{eur(a.amount)}</strong>}
          <span className="muted">›</span>
        </div>
      ))}
    </div>
  );
}

/** Dashboard de compras · visão global */
export function PurchasingDashboard() {
  const nav = useNavigate();
  const { data: d } = useFin('/purchasing/dashboard');
  if (!d) return <Loading />;
  const k = d.kpis;
  const y = Number(d.today.slice(0, 4));
  const o = d.orders;
  return (
    <>
      <PageHead title="🛍️ Dashboard de compras" sub={`Situação a ${dmy(d.today)} — comparação com o período homólogo de ${y - 1}`} />
      <KpiGrid>
        <Kpi label="Compras do mês" value={k.month} prev={k.monthPrev} invert onClick={() => nav('/compras/analises/custos')} />
        <Kpi label="Compras acumuladas do ano" value={k.ytd} prev={k.ytdPrev} invert sub={`${k.suppliers} fornecedores · ${k.invoices} faturas`} />
        {k.budgetYtd > 0 ? (
          <Kpi
            label="Orçamento de compras (até hoje)"
            value={k.budgetYtd}
            sub={`${pctTxt(k.budgetUse)} utilizado`}
            tone={k.budgetUse > 105 ? 'bad' : k.budgetUse > 95 ? 'warn' : 'good'}
            onClick={() => nav('/compras/planeamento/orcamento')}
          />
        ) : (
          <Kpi label="Orçamento de compras" value={null} sub="Defina um objetivo de compra global" onClick={() => nav('/compras/planeamento/orcamento')} />
        )}
        <Kpi label="Descontos obtidos no ano" value={k.discount} sub={`${pctTxt(k.discountPct)} do valor bruto`} tone="good" />
      </KpiGrid>
      <KpiGrid>
        <Kpi
          label="Encomendas em curso"
          value={o.openValue}
          sub={`${o.open} encomenda(s)${o.late ? ` · ${o.late} em atraso` : ''}`}
          tone={o.late ? 'warn' : undefined}
          onClick={() => nav('/compras/encomendas/pendentes')}
        />
        <Kpi label="Em trânsito" value={o.inTransitValue} sub={`${o.inTransit} encomenda(s)`} onClick={() => nav('/compras/encomendas/transito')} />
        <Kpi
          label="Por aprovar"
          value={o.pendingApprovalValue}
          sub={`${o.pendingApproval} encomenda(s)`}
          tone={o.pendingApproval ? 'warn' : undefined}
          onClick={() => nav('/compras/aprovacoes/pendentes')}
        />
        <Kpi
          label="Para encomendar"
          value={d.planning.toOrderValue}
          sub={`${d.planning.toOrder} artigo(s)${d.planning.ruptures ? ` · ${d.planning.ruptures} em rutura` : ''}`}
          tone={d.planning.ruptures ? 'bad' : undefined}
          onClick={() => nav('/compras/planeamento/sugestoes')}
        />
        <Kpi
          label="Fornecedores a pagar"
          value={d.payables.total}
          sub={d.payables.overdue > 0 ? `${eur(d.payables.overdue)} vencido` : `${eur(d.payables.week)} nos próximos 7 dias`}
          tone={d.payables.overdue > 0 ? 'bad' : undefined}
          onClick={() => nav('/financeiro/pagar/pendentes')}
        />
        <Kpi
          label="Créditos por receber"
          value={d.credits.returnsValue + d.credits.credits}
          sub={`${d.credits.returns} devolução(ões) por creditar`}
          onClick={() => nav('/compras/devolucoes/creditos')}
        />
      </KpiGrid>
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>⚠️ Alertas e tarefas</h3>
        <AlertList items={d.alerts.slice(0, 8)} empty="Sem alertas. Está tudo em dia." />
        {d.alerts.length > 8 && (
          <button className="btn small mt" onClick={() => nav('/compras/alertas')}>
            Ver todos ({d.alerts.length})
          </button>
        )}
      </section>
      <ChartGrid>
        <ChartCard
          title="Compras por mês"
          sub={`${y} vs. ${y - 1} (líquido de notas de crédito, sem IVA)`}
          table={{
            rows: MONTHS.map((m, i) => ({ m, c: d.monthly.cur[i], p: d.monthly.prev[i] })),
            columns: [
              { h: 'Mês', r: (r: any) => r.m },
              { h: String(y), r: (r: any) => eur(r.c), num: true },
              { h: String(y - 1), r: (r: any) => eur(r.p), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={MONTHS}
            series={[
              { name: String(y), values: d.monthly.cur.map((v: number, i: number) => (i + 1 > d.month ? null : v)), color: C_CUR },
              { name: String(y - 1), values: d.monthly.prev, color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard title="Principais fornecedores" sub={`Compras de ${y}`}>
          <BarList
            items={d.topSuppliers.map((s: any) => ({ id: s.id, label: s.label, value: s.value }))}
            showDelta={false}
            onSelect={(it) => nav(`/compras/fornecedores/${it.id}`)}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

const indicator = (v: number | null | undefined, good: number, bad: number, higherIsBetter = true): 'good' | 'warn' | 'bad' | undefined => {
  if (v == null) return undefined;
  if (higherIsBetter) return v >= good ? 'good' : v <= bad ? 'bad' : 'warn';
  return v <= good ? 'good' : v >= bad ? 'bad' : 'warn';
};

/** Indicadores de desempenho do aprovisionamento */
export function PurchasingKpis() {
  const p = usePeriod(new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10));
  const { data: d } = useFin('/purchasing/performance', { from: p.from, to: p.to });
  const { data: dash } = useFin('/purchasing/dashboard');
  return (
    <>
      <PageHead title="🎯 Indicadores de desempenho" sub="Como está a funcionar o aprovisionamento: prazos, cumprimento, qualidade, conferência e pagamentos" />
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <h3>Fornecimento</h3>
          <KpiGrid>
            <Kpi
              label="Entregas a tempo (OTD)"
              value={d.onTimePct}
              fmt={fmtPct}
              tone={indicator(d.onTimePct, 95, 80)}
              hint="Encomendas cuja primeira receção chegou até à data prevista"
              sub={`${d.orders} encomenda(s)`}
            />
            <Kpi label="Prazo médio de entrega" value={d.leadTimeDays} fmt={fmtDays} hint="Da encomenda à primeira receção" />
            <Kpi label="Taxa de cumprimento (fill rate)" value={d.fillRatePct} fmt={fmtPct} tone={indicator(d.fillRatePct, 98, 90)} hint="Quantidade recebida face à encomendada" />
            <Kpi
              label="Fornecedores ativos"
              value={d.suppliers}
              fmt={fmtInt}
              sub={`3 maiores = ${pctTxt(d.top3SharePct)} das compras`}
              tone={indicator(d.top3SharePct, 60, 80, false)}
            />
          </KpiGrid>
          <h3>Qualidade e conferência</h3>
          <KpiGrid>
            <Kpi label="Linhas com não conformidade" value={d.ncRatePct} fmt={fmtPct} tone={indicator(d.ncRatePct, 2, 5, false)} sub={`${d.ncCount} não conformidade(s)`} />
            <Kpi label="Reclamações a fornecedores" value={d.claims} fmt={fmtInt} />
            <Kpi label="Tempo médio de resolução" value={d.resolveDays} fmt={fmtDays} tone={indicator(d.resolveDays, 7, 20, false)} />
            <Kpi
              label="Faturas sem diferenças"
              value={d.invoiceAccuracyPct}
              fmt={fmtPct}
              tone={indicator(d.invoiceAccuracyPct, 95, 85)}
              sub={`${d.invoicesChecked} faturas conferidas`}
              hint="Faturas cujo preço e quantidade coincidem com a encomenda/receção (dentro da tolerância)"
            />
          </KpiGrid>
          <h3>Pagamentos e custos</h3>
          <KpiGrid>
            <Kpi label="Prazo médio de pagamento (real)" value={d.payDays} fmt={fmtDays} sub={d.termsDays != null ? `acordado: ${numTxt(d.termsDays, 0)} dias` : undefined} />
            {dash && (
              <>
                <Kpi label="Descontos obtidos (ano)" value={dash.kpis.discount} fmt={fmtEur0} sub={`${pctTxt(dash.kpis.discountPct)} do valor bruto`} tone="good" />
                <Kpi label="Valor médio por fatura" value={dash.kpis.avgInvoice} fmt={fmtEur0} />
                <Kpi
                  label="Artigos com subida de preço"
                  value={dash.priceIncreases.length}
                  fmt={fmtInt}
                  tone={dash.priceIncreases.length ? 'warn' : 'good'}
                  sub="últimos 90 dias vs. 12 meses anteriores"
                />
              </>
            )}
          </KpiGrid>
          <Note>
            Valores de referência: entregas a tempo ≥ 95%, cumprimento ≥ 98%, não conformidades ≤ 2% e faturas sem diferenças ≥ 95%. A cor de cada indicador compara-o com estes
            valores.
          </Note>
        </>
      )}
    </>
  );
}

/** Alertas e tarefas de compras */
export function PurchasingAlerts() {
  const { data: d } = useFin('/purchasing/dashboard');
  if (!d) return <Loading />;
  const alerts = d.alerts.filter((a: any) => !a.task);
  const tasks = d.alerts.filter((a: any) => a.task);
  return (
    <>
      <PageHead title="🔔 Alertas e tarefas" sub="O que precisa de atenção nas compras — toque numa linha para abrir" />
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>☑️ Tarefas</h3>
        <AlertList items={tasks} empty="Sem tarefas pendentes." />
      </section>
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>⚠️ Alertas</h3>
        <AlertList items={alerts} empty="Sem alertas." />
      </section>
      {d.priceIncreases.length > 0 && (
        <ChartCard title="Subidas de preço" sub="Último preço de compra (últimos 90 dias) face à média dos 12 meses anteriores, por unidade base">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Artigo</th>
                  <th>Fornecedor</th>
                  <th>Data</th>
                  <th className="num">Preço anterior</th>
                  <th className="num">Último preço</th>
                  <th className="num">Variação</th>
                </tr>
              </thead>
              <tbody>
                {d.priceIncreases.map((r: any) => (
                  <tr key={r.productId}>
                    <td>
                      {r.code} · {r.description}
                    </td>
                    <td>{r.supplier}</td>
                    <td>{dmy(r.date)}</td>
                    <td className="num">{eur(r.previous)}</td>
                    <td className="num">{eur(r.last)}</td>
                    <td className="num" style={{ color: 'var(--red)' }}>
                      +{pctTxt(r.change)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ChartCard>
      )}
    </>
  );
}

export { ChartGrid };
