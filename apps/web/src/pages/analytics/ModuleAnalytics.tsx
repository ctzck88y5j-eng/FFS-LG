import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, qs } from '../../lib/api';
import { eur, qty } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import { DataTable, PageHead } from '../../components/ui';
import { CMP_LABEL, Insights, PeriodBar, SectionTitle, useAnalyticsParams } from '../../components/analytics';
import {
  BarList,
  C_BAD,
  C_CUR,
  C_PREV,
  CATEGORICAL,
  ChartCard,
  ChartGrid,
  ColumnChart,
  Delta,
  fmtDays,
  fmtEur0,
  fmtInt,
  fmtPct,
  Funnel,
  Kpi,
  KpiGrid,
  LineChart,
  MixBar,
} from '../../components/charts';

const NO_KEYS = [] as const;
const fmtKg = (v: number) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v)} kg`;
const fmtX = (v: number) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(v)}×`;
const fmtYears = (v: number) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(v)} anos`;

/** Carrega uma análise de módulo com o período e a comparação escolhidos */
function useModule(path: string) {
  const a = useAnalyticsParams(NO_KEYS);
  const q = useQuery({ queryKey: ['an-mod', path, a.query], queryFn: () => get(`/analytics/${path}` + qs(a.query)), placeholderData: (p) => p });
  return { a, d: q.data as any, busy: q.isFetching };
}

function Shell({ title, sub, a, busy, children, ready }: { title: string; sub: string; a: any; busy: boolean; children: React.ReactNode; ready: boolean }) {
  return (
    <>
      <PageHead title={title} sub={`${sub} · comparação com o ${CMP_LABEL[a.compare]}${busy ? ' · a atualizar…' : ''}`} />
      <PeriodBar a={a} title={title} />
      {ready ? children : <div className="card muted">A calcular…</div>}
    </>
  );
}

// ───────────────────────── Stocks ─────────────────────────
export function StockAnalytics() {
  const { a, d, busy } = useModule('stock');
  const { rights } = useAuth();
  const k = d?.kpis;
  return (
    <Shell title="Análise de stocks" sub="Valor, rotação, cobertura, ruturas e stock parado" a={a} busy={busy} ready={!!d && rights.costs}>
      {k && (
        <>
          <KpiGrid>
            <Kpi label="Valor em stock" value={k.value} sub={`${k.items} artigos com stock controlado`} hint="Quantidade × custo médio, hoje" />
            <Kpi label="Custo das vendas" value={k.cogs} prev={k.prevCogs} hint="Custo médio das saídas por venda no período" />
            <Kpi label="Rotação anual" value={k.turnover} fmt={fmtX} hint="Custo das vendas anualizado ÷ valor em stock" />
            <Kpi label="Dias de stock" value={k.dio} fmt={fmtDays} hint="Valor em stock ÷ custo das vendas por dia" />
            <Kpi label="Ruturas" value={k.stockouts} fmt={fmtInt} tone={k.stockouts ? 'bad' : undefined} sub={`${k.lowSoon} em falta próxima`} />
            <Kpi
              label="Stock parado ≥ 90 dias"
              value={k.deadValue}
              tone={k.deadPct > 10 ? 'warn' : undefined}
              sub={k.deadPct != null ? `${fmtPct(k.deadPct)} do valor` : undefined}
            />
            <Kpi label="Entradas (valor)" value={k.inflow} prev={k.prevInflow} />
            <Kpi label="Quebras e ajustes" value={k.losses} prev={k.prevLosses} invert />
          </KpiGrid>
          <Insights
            items={[
              k.stockouts > 0 && { icon: '⚠️', text: `${k.stockouts} artigos estão em rutura e tiveram vendas nos últimos 90 dias.` },
              k.dio != null && { icon: '⏱️', text: `O stock atual cobre cerca de ${k.dio} dias de vendas ao ritmo do período.` },
              k.deadValue > 0 && { icon: '🧊', text: `${fmtEur0(k.deadValue)} estão parados há 90 dias ou mais. Veja a lista em Stocks › Stock parado.` },
            ]}
          />
          <ChartGrid>
            <ChartCard
              title="Entradas e saídas"
              sub="Valor ao custo"
              table={{
                rows: d.flows,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Entradas', num: true, r: (t: any) => fmtEur0(t.in) },
                  { h: 'Saídas', num: true, r: (t: any) => fmtEur0(t.out) },
                  { h: 'Custo das vendas', num: true, r: (t: any) => fmtEur0(t.cogs) },
                ],
              }}
            >
              <ColumnChart
                labels={d.flows.map((t: any) => t.label)}
                series={[
                  { name: 'Entradas', values: d.flows.map((t: any) => t.in), color: C_CUR },
                  { name: 'Saídas', values: d.flows.map((t: any) => t.out), color: CATEGORICAL[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Custo das vendas"
              sub="Atual vs comparação"
              table={{
                rows: d.flows,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Atual', num: true, r: (t: any) => fmtEur0(t.cogs) },
                  { h: 'Comparação', num: true, r: (t: any) => fmtEur0(t.prevCogs) },
                ],
              }}
            >
              <LineChart
                labels={d.flows.map((t: any) => t.label)}
                series={[
                  { name: 'Atual', values: d.flows.map((t: any) => t.cogs), color: C_CUR, area: true },
                  { name: 'Comparação', values: d.flows.map((t: any) => t.prevCogs), color: C_PREV, dashed: true },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Estado do stock"
              sub="Valor por situação"
              table={{
                rows: d.status,
                columns: [
                  { h: 'Situação', r: (s: any) => s.label },
                  { h: 'Artigos', num: true, r: (s: any) => fmtInt(s.items) },
                  { h: 'Valor', num: true, r: (s: any) => fmtEur0(s.value) },
                ],
              }}
            >
              <BarList items={d.status.map((s: any) => ({ id: s.label, label: s.label, value: s.value, sub: `${s.items} artigos` }))} />
            </ChartCard>
            <ChartCard
              title="Classes ABC"
              sub="A = 80% do consumo, B = 15%, C = restante"
              table={{
                rows: d.abc,
                columns: [
                  { h: 'Classe', r: (s: any) => s.label },
                  { h: 'Artigos', num: true, r: (s: any) => fmtInt(s.items) },
                  { h: 'Valor em stock', num: true, r: (s: any) => fmtEur0(s.value) },
                ],
              }}
            >
              <MixBar parts={d.abc.map((s: any) => ({ label: `Classe ${s.label} (${s.items} art.)`, value: s.value }))} />
            </ChartCard>
          </ChartGrid>
          <SectionTitle title="Stock por parceiro" sub="Valor, e quanto está parado há 90 dias ou mais">
            <Link className="btn small" to="/stocks?tab=parado">
              Ver stock parado
            </Link>
          </SectionTitle>
          <div className="card flush">
            <DataTable
              rows={d.partners}
              exportTitle="Stock_por_parceiro"
              columns={[
                { h: 'Parceiro', r: (p: any) => p.label },
                { h: 'Artigos', num: true, r: (p: any) => fmtInt(p.items) },
                { h: 'Valor', num: true, r: (p: any) => eur(p.value) },
                { h: 'Parado ≥ 90 d.', num: true, r: (p: any) => eur(p.dead) },
                { h: '% parado', num: true, r: (p: any) => (p.deadPct == null ? '—' : fmtPct(p.deadPct)) },
              ]}
            />
          </div>
          <SectionTitle title="Artigos com mais valor em stock" />
          <div className="card flush">
            <DataTable
              rows={d.top}
              exportTitle="Artigos_mais_valor_stock"
              columns={[
                { h: 'Código', r: (r: any) => r.code },
                { h: 'Artigo', r: (r: any) => r.description },
                { h: 'Stock', num: true, r: (r: any) => qty(r.stock) },
                { h: 'Valor', num: true, r: (r: any) => eur(r.value) },
                { h: 'Cobertura', num: true, r: (r: any) => (r.coverageDays == null ? '—' : fmtDays(r.coverageDays)) },
                { h: 'Situação', r: (r: any) => r.status },
              ]}
            />
          </div>
        </>
      )}
      {d && !rights.costs && <div className="card muted">O seu perfil não permite ver custos.</div>}
    </Shell>
  );
}

// ───────────────────────── Tesouraria ─────────────────────────
export function TreasuryAnalytics() {
  const { a, d, busy } = useModule('treasury');
  const k = d?.kpis;
  return (
    <Shell title="Análise de tesouraria" sub="Fluxos de caixa, saldos, prazos de recebimento e pagamento" a={a} busy={busy} ready={!!d}>
      {k && (
        <>
          <KpiGrid>
            <Kpi label="Saldo disponível" value={k.balance} tone={k.balance < 0 ? 'bad' : undefined} sub={`${d.accounts.length} contas`} />
            <Kpi label="Recebimentos" value={k.inflow} prev={k.prevInflow} />
            <Kpi label="Pagamentos" value={k.outflow} prev={k.prevOutflow} invert />
            <Kpi label="Fluxo líquido" value={k.net} prev={k.prevNet} tone={k.net < 0 ? 'bad' : 'good'} />
            <Kpi label="A receber de clientes" value={k.receivables} sub={`${fmtEur0(k.receivablesOverdue)} vencido`} tone={k.receivablesOverdue > 0 ? 'warn' : undefined} />
            <Kpi label="A pagar a fornecedores" value={k.payables} sub={`${fmtEur0(k.payablesOverdue)} vencido`} />
            <Kpi label="Prazo médio de recebimento" value={k.dso} fmt={fmtDays} hint="Saldo de clientes ÷ vendas por dia (últimos 90 dias)" />
            <Kpi label="Prazo médio de pagamento" value={k.dpo} fmt={fmtDays} hint="Saldo de fornecedores ÷ compras por dia (últimos 90 dias)" />
          </KpiGrid>
          <Insights
            items={[
              k.dso != null && k.dpo != null && { icon: '🔁', text: `Recebe em ${k.dso} dias e paga em ${k.dpo}: o ciclo financeiro é de ${k.dso - k.dpo} dias.` },
              k.receivablesOverdue > 0 && { icon: '⏰', text: `${fmtEur0(k.receivablesOverdue)} de clientes já passaram o vencimento.` },
              { icon: '💼', text: `Fundo de maneio (caixa + clientes − fornecedores): ${fmtEur0(k.workingCapital)}.` },
            ]}
          />
          <ChartGrid>
            <ChartCard
              title="Recebimentos e pagamentos"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Recebimentos', num: true, r: (t: any) => fmtEur0(t.inflow) },
                  { h: 'Pagamentos', num: true, r: (t: any) => fmtEur0(t.outflow) },
                  { h: 'Líquido', num: true, r: (t: any) => fmtEur0(t.net) },
                ],
              }}
            >
              <ColumnChart
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Recebimentos', values: d.trend.map((t: any) => t.inflow), color: C_CUR },
                  { name: 'Pagamentos', values: d.trend.map((t: any) => t.outflow), color: CATEGORICAL[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Saldo no fim de cada período"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Saldo', num: true, r: (t: any) => fmtEur0(t.balance) },
                ],
              }}
            >
              <LineChart labels={d.trend.map((t: any) => t.label)} series={[{ name: 'Saldo', values: d.trend.map((t: any) => t.balance), color: C_CUR, area: true }]} />
            </ChartCard>
            <ChartCard
              title="Fluxo líquido"
              sub="Atual vs comparação"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Atual', num: true, r: (t: any) => fmtEur0(t.net) },
                  { h: 'Comparação', num: true, r: (t: any) => fmtEur0(t.prevNet) },
                ],
              }}
            >
              <LineChart
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Atual', values: d.trend.map((t: any) => t.net), color: C_CUR },
                  { name: 'Comparação', values: d.trend.map((t: any) => t.prevNet), color: C_PREV, dashed: true },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Pagamentos por categoria"
              table={{
                rows: d.categories,
                columns: [
                  { h: 'Categoria', r: (c: any) => c.label },
                  { h: 'Valor', num: true, r: (c: any) => fmtEur0(c.value) },
                ],
              }}
            >
              <BarList items={d.categories.slice(0, 10).map((c: any) => ({ id: c.label, label: c.label, value: c.value }))} />
            </ChartCard>
          </ChartGrid>
          <SectionTitle title="Contas" sub="Saldo no fim do período" />
          <div className="card flush">
            <DataTable
              rows={d.accounts}
              exportTitle="Saldos_contas"
              columns={[
                { h: 'Conta', r: (c: any) => c.name },
                { h: 'Tipo', r: (c: any) => c.type },
                { h: 'Saldo', num: true, r: (c: any) => <b>{eur(c.balance)}</b> },
              ]}
            />
          </div>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────── CRM ─────────────────────────
export function CrmAnalytics() {
  const { a, d, busy } = useModule('crm');
  const k = d?.kpis;
  return (
    <Shell title="Análise comercial (CRM)" sub="Visitas, taxa de encomenda, funil de leads e propostas" a={a} busy={busy} ready={!!d}>
      {k && (
        <>
          <KpiGrid>
            <Kpi label="Visitas" value={k.visits} prev={k.prevVisits} fmt={fmtInt} spark={d.trend.map((t: any) => t.visits)} />
            <Kpi label="Visitas com encomenda" value={k.hitRate} prev={k.prevHitRate} fmt={fmtPct} deltaAbs />
            <Kpi label="Novas leads" value={k.newLeads} prev={k.prevNewLeads} fmt={fmtInt} />
            <Kpi label="Leads convertidas" value={k.converted} prev={k.prevConverted} fmt={fmtInt} />
            <Kpi label="Pipeline em aberto" value={k.pipeline} hint="Potencial das leads ainda não convertidas nem perdidas" />
            <Kpi label="Propostas" value={k.proposalsValue} sub={`${k.proposals} propostas`} />
            <Kpi label="Taxa de sucesso" value={k.winRate} fmt={fmtPct} sub={`${fmtEur0(k.acceptedValue)} aceites`} hint="Aceites ÷ (aceites + recusadas)" />
            <Kpi label="Tarefas em atraso" value={k.tasksOverdue} fmt={fmtInt} tone={k.tasksOverdue ? 'warn' : undefined} sub={`${k.tasksOpen} em aberto`} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Visitas"
              sub="Atual vs comparação"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Visitas', num: true, r: (t: any) => fmtInt(t.visits) },
                  { h: 'Com encomenda', num: true, r: (t: any) => fmtInt(t.ordered) },
                  { h: 'Comparação', num: true, r: (t: any) => fmtInt(t.prevVisits) },
                ],
              }}
            >
              <LineChart
                fmt={fmtInt}
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Visitas', values: d.trend.map((t: any) => t.visits), color: C_CUR, area: true },
                  { name: 'Com encomenda', values: d.trend.map((t: any) => t.ordered), color: CATEGORICAL[2] },
                  { name: 'Comparação', values: d.trend.map((t: any) => t.prevVisits), color: C_PREV, dashed: true },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Funil de leads"
              sub="Estado atual de todas as leads"
              table={{
                rows: d.funnel,
                columns: [
                  { h: 'Estado', r: (f: any) => f.label },
                  { h: 'Leads', num: true, r: (f: any) => fmtInt(f.value) },
                  { h: 'Potencial', num: true, r: (f: any) => fmtEur0(f.potential) },
                ],
              }}
            >
              <Funnel stages={d.funnel.map((f: any) => ({ label: f.label, value: f.value, sub: `potencial ${fmtEur0(f.potential)}` }))} />
            </ChartCard>
            <ChartCard
              title="Propostas por estado"
              table={{
                rows: d.proposals,
                columns: [
                  { h: 'Estado', r: (p: any) => p.label },
                  { h: 'Quantidade', num: true, r: (p: any) => fmtInt(p.count) },
                  { h: 'Valor', num: true, r: (p: any) => fmtEur0(p.value) },
                ],
              }}
            >
              <BarList items={d.proposals.map((p: any) => ({ id: p.label, label: p.label, value: p.value, sub: `${p.count} propostas` }))} />
            </ChartCard>
            <ChartCard title="Visitas por vendedor" sub="Comparação no traço">
              <BarList
                fmt={fmtInt}
                items={d.salespeople.map((s: any) => ({ id: s.label, label: s.label, value: s.visits, prev: s.prev, sub: `${fmtPct(s.hitRate ?? 0)} com encomenda` }))}
              />
            </ChartCard>
          </ChartGrid>
          <SectionTitle title="Desempenho por vendedor" />
          <div className="card flush">
            <DataTable
              rows={d.salespeople}
              exportTitle="CRM_por_vendedor"
              columns={[
                { h: 'Vendedor', r: (s: any) => s.label },
                { h: 'Visitas', num: true, r: (s: any) => fmtInt(s.visits) },
                { h: 'A prospects', num: true, r: (s: any) => fmtInt(s.prospects) },
                { h: 'Com encomenda', num: true, r: (s: any) => fmtInt(s.ordered) },
                { h: 'Taxa', num: true, r: (s: any) => (s.hitRate == null ? '—' : fmtPct(s.hitRate)) },
                { h: 'Comparação', num: true, r: (s: any) => fmtInt(s.prev) },
                { h: 'Variação', num: true, r: (s: any) => <Delta cur={s.visits} prev={s.prev} /> },
              ]}
            />
          </div>
          <SectionTitle title="Visitas e dias da semana" sub="Porque não há encomenda, em que dias se vende mais e como está distribuída a carteira pelos dias de visita" />
          <ChartGrid>
            <ChartCard
              title="Motivos de não encomenda"
              sub="Visitas sem encomenda · comparação no traço"
              table={{
                rows: d.noOrderReasons ?? [],
                columns: [
                  { h: 'Motivo', r: (r: any) => r.label },
                  { h: 'Visitas', num: true, r: (r: any) => fmtInt(r.value) },
                  { h: 'Comparação', num: true, r: (r: any) => fmtInt(r.prev) },
                ],
              }}
            >
              {d.noOrderReasons?.length ? (
                <BarList fmt={fmtInt} items={d.noOrderReasons.map((r: any) => ({ id: r.label, label: r.label, value: r.value, prev: r.prev }))} />
              ) : (
                <div className="muted">Sem visitas sem encomenda neste período.</div>
              )}
            </ChartCard>
            <ChartCard
              title="Vendas por dia da semana"
              sub="Vendas líquidas pela data do documento"
              table={{
                rows: d.weekdays ?? [],
                columns: [
                  { h: 'Dia', r: (r: any) => r.label },
                  { h: 'Vendas', num: true, r: (r: any) => fmtEur0(r.net) },
                  { h: 'Comparação', num: true, r: (r: any) => fmtEur0(r.prev) },
                  { h: 'Documentos', num: true, r: (r: any) => fmtInt(r.docs) },
                  { h: 'Ticket médio', num: true, r: (r: any) => fmtEur0(r.avgTicket) },
                  { h: 'Visitas', num: true, r: (r: any) => fmtInt(r.visits) },
                  { h: 'Com encomenda', num: true, r: (r: any) => (r.hitRate == null ? '—' : fmtPct(r.hitRate)) },
                ],
              }}
            >
              <ColumnChart
                labels={(d.weekdays ?? []).map((r: any) => r.label)}
                series={[
                  { name: 'Período', values: (d.weekdays ?? []).map((r: any) => r.net), color: C_CUR },
                  { name: 'Comparação', values: (d.weekdays ?? []).map((r: any) => r.prev), color: C_PREV },
                ]}
              />
            </ChartCard>
          </ChartGrid>
          <SectionTitle title="Clientes por dia de visita" sub="Clientes ativos com cada dia de visita na ficha, quantos compraram no período e quanto" />
          <div className="card flush">
            <DataTable
              rows={d.visitDays ?? []}
              exportTitle="Clientes_por_dia_de_visita"
              columns={[
                { h: 'Dia de visita', r: (r: any) => <strong>{r.label}</strong> },
                { h: 'Clientes', num: true, r: (r: any) => fmtInt(r.customers) },
                { h: 'Compraram', num: true, r: (r: any) => fmtInt(r.buying) },
                { h: '% a comprar', num: true, r: (r: any) => (r.share == null ? '—' : fmtPct(r.share)) },
                { h: 'Vendas', num: true, r: (r: any) => fmtEur0(r.net) },
                { h: 'Por cliente', num: true, r: (r: any) => (r.buying ? fmtEur0(r.net / r.buying) : '—') },
              ]}
            />
          </div>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────── Logística ─────────────────────────
export function LogisticsAnalytics() {
  const { a, d, busy } = useModule('logistics');
  const k = d?.kpis;
  return (
    <Shell title="Análise de logística" sub="Expedições, entregas, tempo de serviço, picking e transportadores" a={a} busy={busy} ready={!!d}>
      {k && (
        <>
          <KpiGrid>
            <Kpi label="Guias emitidas" value={k.shipments} prev={k.prevShipments} fmt={fmtInt} />
            <Kpi label="Peso expedido" value={k.kg} prev={k.prevKg} fmt={fmtKg} />
            <Kpi label="Entregues" value={k.deliveredPct} fmt={fmtPct} sub={`${k.failed} não entregues`} tone={k.failed ? 'warn' : undefined} />
            <Kpi
              label="Tempo encomenda → expedição"
              value={k.leadDays}
              prev={k.prevLeadDays}
              fmt={fmtDays}
              invert
              sub={k.leadP90 != null ? `90% em ≤ ${fmtDays(k.leadP90)}` : undefined}
            />
            <Kpi label="Servidas em ≤ 1 dia" value={k.sameDayPct} fmt={fmtPct} />
            <Kpi label="Listas de picking" value={k.pickingLists} fmt={fmtInt} sub={`${k.pickingDone} concluídas · ${k.pickingOpen} em aberto`} />
            <Kpi label="Encomendas por satisfazer" value={k.backorders} fmt={fmtInt} sub={fmtEur0(k.backorderValue)} tone={k.backorders ? 'warn' : undefined} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Guias por período"
              sub="Atual vs comparação"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Guias', num: true, r: (t: any) => fmtInt(t.docs) },
                  { h: 'Peso', num: true, r: (t: any) => fmtKg(t.kg) },
                  { h: 'Comparação', num: true, r: (t: any) => fmtInt(t.prevDocs) },
                ],
              }}
            >
              <ColumnChart
                fmt={fmtInt}
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Atual', values: d.trend.map((t: any) => t.docs), color: C_CUR },
                  { name: 'Comparação', values: d.trend.map((t: any) => t.prevDocs), color: C_PREV },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Estado das entregas"
              table={{
                rows: d.status,
                columns: [
                  { h: 'Estado', r: (s: any) => s.label },
                  { h: 'Guias', num: true, r: (s: any) => fmtInt(s.value) },
                ],
              }}
            >
              <MixBar fmt={fmtInt} parts={d.status} />
            </ChartCard>
            <ChartCard
              title="Por transportador"
              table={{
                rows: d.carriers,
                columns: [
                  { h: 'Transportador', r: (c: any) => c.label },
                  { h: 'Guias', num: true, r: (c: any) => fmtInt(c.docs) },
                  { h: 'Peso', num: true, r: (c: any) => fmtKg(c.kg) },
                ],
              }}
            >
              <BarList fmt={fmtInt} items={d.carriers.map((c: any) => ({ id: c.label, label: c.label, value: c.docs, sub: fmtKg(c.kg) }))} />
            </ChartCard>
            <ChartCard
              title="Por viatura"
              table={{
                rows: d.vehicles,
                columns: [
                  { h: 'Matrícula', r: (c: any) => c.label },
                  { h: 'Guias', num: true, r: (c: any) => fmtInt(c.docs) },
                  { h: 'Peso', num: true, r: (c: any) => fmtKg(c.kg) },
                ],
              }}
            >
              <BarList fmt={fmtInt} items={d.vehicles.map((c: any) => ({ id: c.label, label: c.label, value: c.docs, sub: fmtKg(c.kg) }))} />
            </ChartCard>
          </ChartGrid>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────── Recursos humanos ─────────────────────────
export function HrAnalytics() {
  const { a, d, busy } = useModule('hr');
  const k = d?.kpis;
  return (
    <Shell title="Análise de recursos humanos" sub="Efetivo, rotatividade, custo com pessoal e absentismo" a={a} busy={busy} ready={!!d}>
      {k && (
        <>
          <KpiGrid>
            <Kpi label="Colaboradores" value={k.headcount} fmt={fmtInt} sub={`${k.headStart} no início do período`} />
            <Kpi label="Entradas / saídas" value={k.hires} fmt={fmtInt} sub={`${k.exits} saídas`} />
            <Kpi label="Rotatividade" value={k.turnover} fmt={fmtPct} hint="Saídas ÷ efetivo médio" />
            <Kpi label="Custo com pessoal" value={k.payrollCost} prev={k.prevPayrollCost} invert hint="Remunerações ilíquidas + Segurança Social da entidade" />
            <Kpi label="Líquido pago" value={k.payrollNet} />
            <Kpi label="Vencimento base médio" value={k.avgSalary} sub={`${fmtEur0(k.monthlyBase)} / mês no total`} />
            <Kpi label="Absentismo" value={k.absenteeism} fmt={fmtPct} sub={`${k.absenceDays} dias de ausência (com férias)`} hint="Ausências sem férias ÷ dias úteis do efetivo" />
            <Kpi label="Antiguidade média" value={k.tenure} fmt={fmtYears} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Custo com pessoal por mês"
              sub="Processamentos fechados"
              table={{
                rows: d.payroll,
                columns: [
                  { h: 'Mês', r: (p: any) => p.label },
                  { h: 'Ilíquido', num: true, r: (p: any) => fmtEur0(p.gross) },
                  { h: 'SS entidade', num: true, r: (p: any) => fmtEur0(p.employer) },
                  { h: 'Líquido', num: true, r: (p: any) => fmtEur0(p.net) },
                ],
              }}
            >
              <ColumnChart
                stacked
                labels={d.payroll.map((p: any) => p.label)}
                series={[
                  { name: 'Ilíquido', values: d.payroll.map((p: any) => p.gross), color: C_CUR },
                  { name: 'SS entidade', values: d.payroll.map((p: any) => p.employer), color: CATEGORICAL[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Ausências por tipo"
              sub="Dias no período"
              table={{
                rows: d.absences,
                columns: [
                  { h: 'Tipo', r: (x: any) => x.label },
                  { h: 'Dias', num: true, r: (x: any) => fmtInt(x.days) },
                  { h: 'Colaboradores', num: true, r: (x: any) => fmtInt(x.employees) },
                ],
              }}
            >
              <BarList fmt={fmtInt} items={d.absences.map((x: any) => ({ id: x.label, label: x.label, value: x.days, sub: `${x.employees} colaboradores` }))} />
            </ChartCard>
            <ChartCard
              title="Efetivo por departamento"
              table={{
                rows: d.departments,
                columns: [
                  { h: 'Departamento', r: (x: any) => x.label },
                  { h: 'Colaboradores', num: true, r: (x: any) => fmtInt(x.head) },
                  { h: 'Massa salarial base', num: true, r: (x: any) => fmtEur0(x.salary) },
                ],
              }}
            >
              <BarList fmt={fmtInt} items={d.departments.map((x: any) => ({ id: x.label, label: x.label, value: x.head, sub: `${fmtEur0(x.salary)} / mês` }))} />
            </ChartCard>
            <ChartCard
              title="Tipo de contrato"
              table={{
                rows: d.contracts,
                columns: [
                  { h: 'Contrato', r: (x: any) => x.label },
                  { h: 'Colaboradores', num: true, r: (x: any) => fmtInt(x.value) },
                ],
              }}
            >
              <MixBar fmt={fmtInt} parts={d.contracts} />
            </ChartCard>
          </ChartGrid>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────── Painel executivo ─────────────────────────
export function ExecutiveAnalytics() {
  const { a, d, busy } = useModule('executive');
  const { rights } = useAuth();
  const k = d?.kpis;
  const tone = { bad: C_BAD, warn: '#b26a00', good: C_CUR };
  return (
    <Shell title="Painel executivo" sub="Os indicadores-chave de toda a empresa numa só página" a={a} busy={busy} ready={!!d}>
      {k && (
        <>
          {d.alerts.length > 0 && (
            <div className="card" style={{ marginBottom: 12 }}>
              {d.alerts.map((x: any, i: number) => (
                <div key={i} style={{ display: 'flex', gap: 8, padding: '4px 0', color: tone[x.tone as 'bad'] }}>
                  <span aria-hidden>{x.icon}</span>
                  <span>{x.text}</span>
                </div>
              ))}
            </div>
          )}
          <SectionTitle title="Vendas e rentabilidade" />
          <KpiGrid>
            <Kpi label="Vendas líquidas" value={k.sales} prev={k.prevSales} spark={d.trend.map((t: any) => t.sales)} />
            {rights.costs && <Kpi label="Margem bruta" value={k.margin} prev={k.prevMargin} sub={k.marginPct != null ? `${fmtPct(k.marginPct)} das vendas` : undefined} />}
            <Kpi label="Compras" value={k.purchases} prev={k.prevPurchases} invert />
            <Kpi label="Vendas por colaborador" value={k.salesPerHead} sub={`${k.headcount} colaboradores`} />
          </KpiGrid>
          <SectionTitle title="Tesouraria e fundo de maneio" />
          <KpiGrid>
            <Kpi label="Saldo disponível" value={k.cash} tone={k.cash < 0 ? 'bad' : undefined} />
            <Kpi label="A receber" value={k.receivables} sub={k.dso != null ? `prazo médio ${k.dso} dias` : undefined} />
            <Kpi label="A pagar" value={k.payables} />
            <Kpi label="Fundo de maneio" value={k.workingCapital} hint="Caixa + clientes − fornecedores" />
          </KpiGrid>
          <SectionTitle title="Operações" />
          <KpiGrid>
            {rights.costs && <Kpi label="Valor em stock" value={k.stockValue} sub={k.dio != null ? `${k.dio} dias de stock` : undefined} />}
            <Kpi label="Custo com pessoal" value={k.payrollCost} prev={k.prevPayrollCost} invert />
            <Kpi label="Visitas comerciais" value={k.visits} fmt={fmtInt} sub={k.hitRate != null ? `${fmtPct(k.hitRate)} com encomenda` : undefined} />
            <Kpi label="Guias emitidas" value={k.shipments} fmt={fmtInt} sub={k.deliveredPct != null ? `${fmtPct(k.deliveredPct)} entregues` : undefined} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Vendas"
              sub="Atual vs comparação"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Vendas', num: true, r: (t: any) => fmtEur0(t.sales) },
                  { h: 'Comparação', num: true, r: (t: any) => fmtEur0(t.prevSales) },
                  { h: 'Compras', num: true, r: (t: any) => fmtEur0(t.purchases) },
                ],
              }}
            >
              <LineChart
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Vendas', values: d.trend.map((t: any) => t.sales), color: C_CUR, area: true },
                  { name: 'Comparação', values: d.trend.map((t: any) => t.prevSales), color: C_PREV, dashed: true },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Vendas e compras"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Vendas', num: true, r: (t: any) => fmtEur0(t.sales) },
                  { h: 'Compras', num: true, r: (t: any) => fmtEur0(t.purchases) },
                ],
              }}
            >
              <ColumnChart
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Vendas', values: d.trend.map((t: any) => t.sales), color: C_CUR },
                  { name: 'Compras', values: d.trend.map((t: any) => t.purchases), color: CATEGORICAL[1] },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Saldo de tesouraria"
              sub="No fim de cada período"
              span={2}
              table={{
                rows: d.cash,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Saldo', num: true, r: (t: any) => fmtEur0(t.balance) },
                  { h: 'Fluxo líquido', num: true, r: (t: any) => fmtEur0(t.net) },
                ],
              }}
            >
              <LineChart labels={d.cash.map((t: any) => t.label)} series={[{ name: 'Saldo', values: d.cash.map((t: any) => t.balance), color: C_CUR, area: true }]} />
            </ChartCard>
          </ChartGrid>
          <SectionTitle title="Análises detalhadas" />
          <div className="card" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {[
              ['/vendas/analise', 'Vendas'],
              ['/compras/analise', 'Compras'],
              ['/analise/stocks', 'Stocks'],
              ['/financeiro/tesouraria/analise', 'Tesouraria'],
              ['/analise/crm', 'CRM'],
              ['/analise/logistica', 'Logística'],
              ['/analise/rh', 'Recursos humanos'],
            ].map(([to, l]) => (
              <Link key={to} className="btn small" to={to + `?p=${a.preset}`}>
                {l} →
              </Link>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}
