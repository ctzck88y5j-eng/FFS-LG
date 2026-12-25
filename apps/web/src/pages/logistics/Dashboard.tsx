import { useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, fmtInt, fmtPct, fmtQty, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Loading, PageHead } from '../../components/ui';
import { eur } from '../../lib/format';
import { usePeriod } from '../finance/common';
import { hm, MOVE_KINDS, PctBar, q2, St, TASK_KINDS, useWms, WmsAlerts } from './common';

const fmtH = (v: number) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} h`;

/** Control Tower: o estado de todo o armazém num ecrã */
export function ControlTower() {
  const nav = useNavigate();
  const { data: t } = useWms('/wms/intel/tower');
  if (!t) return <Loading />;
  const rec = Object.entries(t.inbound as Record<string, number>).reduce((a, [, n]) => a + n, 0);
  return (
    <>
      <PageHead title="🗼 Control Tower" sub="O armazém em tempo real: stock, ocupação, receções, preparação, expedição, parque, tarefas e alertas" />
      <KpiGrid>
        <Kpi label="Valor em stock" value={t.stock.value} sub={`${t.stock.skus} artigos · ${q2(t.stock.units)} unid.`} onClick={() => nav('/logistica/stocks')} />
        <Kpi
          label="Ocupação das posições"
          value={t.bins.occupancyPct}
          fmt={fmtPct}
          sub={`${t.bins.used} de ${t.bins.total}${t.bins.blocked ? ` · ${t.bins.blocked} bloqueadas` : ''}`}
          onClick={() => nav('/logistica/capacidade')}
          tone={t.bins.occupancyPct > 90 ? 'warn' : undefined}
        />
        <Kpi label="Receções em curso" value={rec} fmt={fmtInt} sub={`${t.putaway.lines} linha(s) por arrumar`} onClick={() => nav('/logistica/rececoes')} />
        <Kpi label="Encomendas por preparar" value={t.ordersToPrepare.n} fmt={fmtInt} sub={eur(t.ordersToPrepare.value)} onClick={() => nav('/logistica/encomendas')} />
        <Kpi
          label="Picking"
          value={t.picking.waiting + t.picking.running}
          fmt={fmtInt}
          sub={`${t.picking.running} em curso · ${t.picking.to_pack} por embalar`}
          onClick={() => nav('/logistica/picking-wms')}
        />
        <Kpi
          label="Expedições hoje"
          value={Object.values(t.shipments as Record<string, number>).reduce((a, n) => a + n, 0)}
          fmt={fmtInt}
          sub={`${t.shipments.EXPEDIDA ?? 0} expedidas`}
          onClick={() => nav('/logistica/expedicoes')}
        />
        <Kpi
          label="Parque"
          value={t.yard.parked + t.yard.docked}
          fmt={fmtInt}
          sub={`${t.yard.docked} no cais · ${t.yard.expected} previstas hoje`}
          onClick={() => nav('/logistica/parque')}
        />
        <Kpi
          label="Tarefas em aberto"
          value={t.tasks.open}
          fmt={fmtInt}
          sub={`${t.tasks.unassigned} por atribuir · ${t.tasks.done_today} feitas hoje`}
          tone={t.tasks.late ? 'warn' : undefined}
          onClick={() => nav('/logistica/tarefas')}
        />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title={`🔔 Alertas (${t.alerts.total})`}>
          <WmsAlerts items={t.alerts.top} />
          {t.alerts.total > t.alerts.top.length && (
            <button className="btn small" style={{ marginTop: 8 }} onClick={() => nav('/logistica/alertas')}>
              Ver todos
            </button>
          )}
        </ChartCard>
        <ChartCard title="Movimentos de hoje">
          <BarList
            fmt={fmtQty}
            showDelta={false}
            items={Object.entries(t.today as Record<string, { n: number; qty: number }>).map(([k, v]) => ({
              id: k,
              label: MOVE_KINDS[k] ?? k,
              value: v.qty,
              sub: `${v.n} movimento(s)`,
            }))}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

/** Operações em tempo real: tarefas em curso, operadores, picking e cais */
export function LiveOps() {
  const { data } = useWms('/wms/intel/live');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="⚡ Operações em tempo real" sub={`Atualizado às ${new Date(data.at).toLocaleTimeString('pt-PT')}`} />
      <ChartGrid>
        <ChartCard title="Carga por operador (minutos padrão)">
          <BarList
            fmt={fmtInt}
            showDelta={false}
            items={data.byOperator.map((o: any) => ({ id: o.operator, label: o.operator, value: o.minutes, sub: `${o.running} em curso · ${o.assigned} atribuídas` }))}
          />
        </ChartCard>
        <ChartCard title="Cais">
          <DataTable
            rows={data.docks}
            noExport
            empty="Sem cais. Crie-os em Armazéns e localizações."
            columns={[
              { h: 'Cais', r: (d: any) => <strong>{d.code}</strong> },
              { h: 'Viatura', r: (d: any) => d.plate ?? <span className="muted">livre</span> },
              { h: 'Operação', r: (d: any) => (d.kind ? (d.kind === 'CARGA' ? 'Carga' : 'Descarga') : '') },
              { h: 'Desde', r: (d: any) => (d.dockedAt ? hm(d.dockedAt) : '') },
            ]}
          />
        </ChartCard>
      </ChartGrid>
      <h3>Picking em preparação</h3>
      <DataTable
        rows={data.pickings}
        empty="Nenhuma lista em preparação."
        columns={[
          { h: 'N.º', r: (p: any) => p.number },
          { h: 'Estratégia', r: (p: any) => p.strategy || '—' },
          { h: 'Onda', r: (p: any) => p.waveCode || '' },
          { h: 'Encomendas', r: (p: any) => p.orders, num: true },
          { h: 'Operador', r: (p: any) => p.operator ?? '—' },
          { h: 'Início', r: (p: any) => hm(p.startedAt) },
        ]}
      />
      <h3>Tarefas em aberto</h3>
      <DataTable
        rows={data.tasks}
        empty="Sem tarefas em aberto."
        rowClass={(t: any) => (t.late ? 'warn' : '')}
        columns={[
          { h: 'Tipo', r: (t: any) => TASK_KINDS[t.kind] ?? t.kind },
          { h: 'Tarefa', r: (t: any) => t.title },
          { h: 'Estado', r: (t: any) => <St s={t.status} /> },
          { h: 'Operador', r: (t: any) => t.operator ?? '—' },
          { h: 'Há', r: (t: any) => (t.ageMin != null ? `${t.ageMin} min` : ''), num: true },
        ]}
      />
      <h3>Últimos movimentos</h3>
      <DataTable
        rows={data.moves}
        columns={[
          { h: 'Hora', r: (m: any) => hm(m.createdAt) },
          { h: 'Tipo', r: (m: any) => MOVE_KINDS[m.kind] ?? m.kind },
          { h: 'Artigo', r: (m: any) => `${m.code} ${m.description}` },
          { h: 'Lote', r: (m: any) => m.lot ?? '' },
          { h: 'De', r: (m: any) => m.from ?? '' },
          { h: 'Para', r: (m: any) => m.to ?? '' },
          { h: 'Qtd.', r: (m: any) => q2(m.quantity), num: true },
          { h: 'Operador', r: (m: any) => m.operator ?? '' },
        ]}
      />
    </>
  );
}

/** Indicadores do armazém (KPI) */
export function WmsKpis() {
  const p = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const { data: k } = useWms('/wms/intel/kpis', { from: p.from, to: p.to });
  return (
    <>
      <PageHead title="🎯 Indicadores" sub="Tempos, exatidão, nível de serviço, produtividade e custo da operação" />
      {p.bar}
      {!k ? (
        <Loading />
      ) : (
        <KpiGrid>
          <Kpi label="Dock-to-stock" value={k.dockToStockHours} fmt={fmtH} sub={`${k.receipts} receções fechadas`} hint="Da chegada à arrumação completa" invert />
          <Kpi label="Ciclo da encomenda" value={k.orderCycleHours} fmt={fmtH} sub={`${k.pickings} listas de picking`} hint="Da criação do picking ao embalamento" invert />
          <Kpi
            label="Encomendas satisfeitas"
            value={k.ordersSatisfiedPct}
            fmt={fmtPct}
            sub={`${k.ordersPicked} encomendas separadas`}
            hint="Encomendas separadas completas, sem faltas (as faltas pendentes ou canceladas contam como não satisfeitas)"
          />
          <Kpi
            label="Linhas satisfeitas"
            value={k.linesSatisfiedPct}
            fmt={fmtPct}
            sub={`${k.linesCancelled} cancelada(s) · ${k.linesKept} pendente(s)`}
            hint="Linhas separadas sem faltas"
          />
          <Kpi label="Taxa de satisfação (fill rate)" value={k.fillRatePct} fmt={fmtPct} hint="Quantidade separada face à encomendada" />
          <Kpi label="Exatidão do inventário" value={k.inventoryAccuracyPct} fmt={fmtPct} hint="Linhas contadas sem diferença" />
          <Kpi label="Expedições a horas" value={k.onTimeShippingPct} fmt={fmtPct} sub={`${k.shipments} expedições`} />
          <Kpi label="Linhas por hora" value={k.linesPerHour} fmt={(v) => v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} />
          <Kpi label="Desempenho vs. padrão" value={k.performancePct} fmt={fmtPct} hint="Tempo padrão / tempo real" />
          <Kpi label="Ocupação" value={k.occupancyPct} fmt={fmtPct} />
          <Kpi label="Custo por encomenda" value={k.costPerOrder} hint="Configure os custos em Configurações → Regras" />
          <Kpi label="Custo por linha" value={k.costPerLine} />
        </KpiGrid>
      )}
    </>
  );
}

export function WmsAlertsPage() {
  const { data } = useWms<any[]>('/wms/intel/alerts');
  return (
    <>
      <PageHead title="🔔 Alertas e tarefas" sub="Ruturas, validades, quarentena, receções atrasadas, tarefas, manutenção, cais e diferenças de stock" />
      {!data ? <Loading /> : <WmsAlerts items={data} />}
    </>
  );
}

export { PctBar };
