import { useNavigate } from 'react-router-dom';
import { ChartCard, ChartGrid, ColumnChart, fmtEur, fmtInt, fmtPct, fmtQty, Kpi, KpiGrid } from '../../../components/charts';
import { DataTable, Loading, PageHead } from '../../../components/ui';
import { usePeriod } from '../../finance/common';
import { dd, dhm, hhmm, kmf, MiniMap, minf, Progress, Section, TmsAlerts, TripLink, TSt, useTms } from './common';

/** Transport Control Tower */
export function TmsTower() {
  const nav = useNavigate();
  const { data: t } = useTms('/tms/intel/tower');
  if (!t) return <Loading />;
  return (
    <>
      <PageHead title="🗼 Transport Control Tower" sub="O transporte em tempo real: ordens, viagens, frota, entregas e alertas" />
      <KpiGrid>
        <Kpi
          label="Ordens pendentes"
          value={t.orders.pending}
          fmt={fmtInt}
          sub={`${t.orders.pendingLate} em atraso · ${t.orders.pickups} recolhas`}
          tone={t.orders.pendingLate ? 'warn' : undefined}
          onClick={() => nav('/logistica/tms/pendentes')}
        />
        <Kpi
          label="Entregas hoje"
          value={t.orders.today}
          fmt={fmtInt}
          sub={`${t.orders.deliveredToday} entregues · ${t.orders.failedToday} falhadas`}
          onClick={() => nav('/logistica/tms/estado-entregas')}
        />
        <Kpi label="Em trânsito" value={t.orders.inTransit} fmt={fmtInt} sub="paragens ainda por fazer" onClick={() => nav('/logistica/tms/gps')} />
        <Kpi
          label="Viagens hoje"
          value={t.trips.today}
          fmt={fmtInt}
          sub={`${t.trips.running} em curso · ${t.trips.waiting} por sair · ${kmf(t.trips.km)}`}
          onClick={() => nav('/logistica/tms/rotas-hoje')}
        />
        <Kpi
          label="Frota"
          value={t.fleet.vehicles}
          fmt={fmtInt}
          sub={`${t.fleet.free} livres · ${t.fleet.onRoute} em rota · ${t.fleet.workshop} na oficina`}
          onClick={() => nav('/logistica/tms/disponibilidade')}
        />
        <Kpi label="Motoristas" value={t.fleet.drivers} fmt={fmtInt} onClick={() => nav('/logistica/tms/motoristas')} />
        <Kpi label="Alertas" value={t.alertsCount} fmt={fmtInt} tone={t.alertsCount ? 'warn' : 'good'} onClick={() => nav('/logistica/tms/alertas')} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="🛰️ Viaturas em rota" sub="Última posição conhecida" span={1}>
          <MiniMap
            height={320}
            points={(t.live as any[])
              .filter((v) => v.lastLat)
              .map((v) => ({ lat: v.lastLat, lng: v.lastLng, label: v.plate ?? v.carrierName ?? `V${v.number}`, color: v.late ? '#c62828' : undefined, big: true }))}
          />
        </ChartCard>
        <ChartCard
          title="Entregas por dia"
          sub="Últimas duas semanas"
          table={{
            rows: t.week,
            columns: [
              { h: 'Dia', r: (d: any) => dd(d.day) },
              { h: 'Entregues', r: (d: any) => d.delivered, num: true },
              { h: 'Falhadas', r: (d: any) => d.failed, num: true },
            ],
          }}
        >
          <ColumnChart
            labels={(t.week as any[]).map((d) => dd(d.day).slice(0, 5))}
            series={[
              { name: 'Entregues', values: t.week.map((d: any) => d.delivered), color: '#6a7d1e' },
              { name: 'Falhadas', values: t.week.map((d: any) => d.failed), color: '#c62828' },
            ]}
            stacked
            fmt={fmtInt}
          />
        </ChartCard>
      </ChartGrid>
      <Section title="🚚 Viagens em curso e de hoje">
        <LiveTrips rows={t.live} />
      </Section>
      <Section title="🔔 Alertas e ocorrências">
        <TmsAlerts items={t.alerts} />
      </Section>
    </>
  );
}

export function LiveTrips({ rows }: { rows: any[] | undefined }) {
  const nav = useNavigate();
  return (
    <DataTable
      rows={rows}
      empty="Sem viagens em curso."
      exportTitle="Viagens em curso"
      onRow={(v: any) => nav(`/logistica/tms/viagens/${v.id}`)}
      columns={[
        { h: 'Viagem', r: (v: any) => <TripLink id={v.id} number={v.number} /> },
        { h: 'Estado', r: (v: any) => <TSt s={v.status} /> },
        { h: 'Viatura', r: (v: any) => v.plate ?? v.carrierName ?? '—' },
        { h: 'Motorista', r: (v: any) => v.driverName ?? '—' },
        { h: 'Paragens', r: (v: any) => `${v.done}/${v.stops}`, num: true },
        { h: 'Progresso', r: (v: any) => <Progress value={v.progressPct ?? 0} />, w: 110 },
        { h: 'Próxima', r: (v: any) => (v.next ? `${v.next.destName} (${v.next.destCity}) · ETA ${hhmm(v.next.eta)}` : '—') },
        { h: 'Atraso', r: (v: any) => (v.delayMin ? <span className="neg">{minf(v.delayMin)}</span> : '—'), num: true },
        { h: 'Carga', r: (v: any) => `${Math.round(v.loadPct ?? 0)}%`, num: true },
        { h: 'Última posição', r: (v: any) => dhm(v.lastPositionAt) },
      ]}
    />
  );
}

/** Operações em tempo real */
export function TmsOps() {
  const nav = useNavigate();
  const { data } = useTms('/tms/intel/ops');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="⏱️ Operações em tempo real" sub="Viagens em curso, entregas de hoje e últimos eventos (posição, chegadas, ePOD, ocorrências)" />
      <Section title="🚚 Viagens">
        <LiveTrips rows={data.live} />
      </Section>
      <Section title="📦 Entregas de hoje">
        <DataTable
          rows={data.orders}
          empty="Sem entregas hoje."
          exportTitle="Entregas de hoje"
          onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
          columns={[
            { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Janela', r: (o: any) => (o.windowStart ? `${o.windowStart}–${o.windowEnd}` : '—') },
            { h: 'ETA', r: (o: any) => hhmm(o.eta) },
            { h: 'Entregue', r: (o: any) => hhmm(o.deliveredAt) },
            { h: 'Viagem', r: (o: any) => <TripLink id={o.tripId} number={o.tripNumber} /> },
            { h: 'Viatura', r: (o: any) => o.plate ?? '—' },
            { h: 'Atraso', r: (o: any) => (o.delayMin ? <span className="neg">{minf(o.delayMin)}</span> : '—'), num: true },
          ]}
        />
      </Section>
      <Section title="🛰️ Últimos eventos">
        <DataTable
          rows={data.events}
          empty="Sem eventos."
          noExport
          columns={[
            { h: 'Quando', r: (e: any) => dhm(e.at) },
            { h: 'Evento', r: (e: any) => e.kind },
            { h: 'Viagem', r: (e: any) => (e.tripNumber ? `V${e.tripNumber}` : '—') },
            { h: 'Ordem', r: (e: any) => e.orderNumber ?? '—' },
            { h: 'Notas', r: (e: any) => e.notes },
          ]}
        />
      </Section>
    </>
  );
}

/** Indicadores de transporte */
export function TmsKpis() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const { data: k } = useTms('/tms/intel/kpis', { from, to });
  return (
    <>
      <PageHead title="🎯 Indicadores de transporte" sub="Nível de serviço, produtividade, custos e ambiente do período" />
      {bar}
      {!k ? (
        <Loading />
      ) : (
        <>
          <h3>Nível de serviço</h3>
          <KpiGrid>
            <Kpi label="OTIF (a tempo e completo)" value={k.otifPct} fmt={fmtPct} tone={k.otifPct < 90 ? 'warn' : 'good'} />
            <Kpi label="Entregas a tempo" value={k.onTimePct} fmt={fmtPct} hint="Entregue até à hora prevista (ETA) + tolerância" />
            <Kpi label="Dentro da janela horária" value={k.inWindowPct} fmt={fmtPct} />
            <Kpi label="Entregas com sucesso" value={k.successPct} fmt={fmtPct} sub={`${k.deliveries} entregas · ${k.failed} falhadas`} />
            <Kpi label="Com comprovativo (ePOD)" value={k.podPct} fmt={fmtPct} />
            <Kpi label="Com danos" value={k.damagePct} fmt={fmtPct} invert />
          </KpiGrid>
          <h3>Produtividade</h3>
          <KpiGrid>
            <Kpi label="Viagens" value={k.trips} fmt={fmtInt} />
            <Kpi label="Quilómetros" value={k.km} fmt={fmtInt} />
            <Kpi label="Paragens por viagem" value={k.stopsPerTrip} fmt={fmtQty} />
            <Kpi label="Km por paragem" value={k.kmPerStop} fmt={fmtQty} />
            <Kpi label="Ocupação da carga" value={k.loadFactorPct} fmt={fmtPct} />
            <Kpi label="Km em vazio" value={k.emptyKmPct} fmt={fmtPct} invert />
          </KpiGrid>
          <h3>Custos e ambiente</h3>
          <KpiGrid>
            <Kpi label="Custo total" value={k.cost} fmt={fmtEur} />
            <Kpi label="Custo por km" value={k.costPerKm} fmt={fmtEur} />
            <Kpi label="Custo por entrega" value={k.costPerDelivery} fmt={fmtEur} />
            <Kpi label="Custo por kg" value={k.costPerKg} fmt={fmtEur} />
            <Kpi label="CO₂ (kg)" value={k.co2Kg} fmt={fmtInt} />
            <Kpi label="CO₂ por entrega (kg)" value={k.co2PerDelivery} fmt={fmtQty} />
          </KpiGrid>
        </>
      )}
    </>
  );
}

export function TmsAlertsPage() {
  const { data } = useTms<any[]>('/tms/intel/alerts');
  return (
    <>
      <PageHead title="🔔 Alertas e ocorrências" sub="Atrasos, entregas falhadas, desvios, documentos a expirar, revisões, tempos de condução e faturas divergentes" />
      {!data ? <Loading /> : <TmsAlerts items={data} />}
    </>
  );
}
