import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, ColumnChart, fmtEur, fmtInt, fmtPct, fmtQty, Kpi, KpiGrid, LineChart, MixBar } from '../../../components/charts';
import { DataTable, Field, Loading, PageHead, Tabs } from '../../../components/ui';
import { eur, monthName } from '../../../lib/format';
import { usePeriod } from '../../finance/common';
import { Bar } from '../common';
import { PlanResult } from './Planning';
import { dd, FUELS, kgf, kmf, n1, Section, TripLink, useTms, WEEKDAYS } from './common';

const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
type Dim = 'byTrip' | 'byVehicle' | 'byDriver' | 'byCustomer' | 'byZone';

/** Custos por rota, viatura, motorista, cliente e zona */
export function TransportCosts({ dim = 'byTrip', title = '💶 Custos por rota' }: { dim?: Dim; title?: string }) {
  const { from, to, bar } = usePeriod(ago(30));
  const { data: c } = useTms('/tms/intel/costs', { from, to });
  const [tab, setTab] = useState<Dim>(dim);
  const nav = useNavigate();
  return (
    <>
      <PageHead title={title} sub="Combustível/energia, portagens, motorista e viatura (custo por hora e por dia), manutenção por km e transportadores externos" />
      {bar}
      {!c ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Custo total" value={c.total} fmt={fmtEur} />
            <Kpi label="Combustível / energia" value={c.parts.fuel} fmt={fmtEur} />
            <Kpi label="Portagens" value={c.parts.tolls} fmt={fmtEur} />
            <Kpi label="Motorista e viatura" value={c.parts.staffAndVehicle} fmt={fmtEur} />
            <Kpi label="Transportadores" value={c.parts.carriers} fmt={fmtEur} sub={`${c.subcontracted.n} ordens subcontratadas`} />
          </KpiGrid>
          <Section title="Composição">
            <MixBar
              parts={[
                { label: 'Combustível', value: c.parts.fuel },
                { label: 'Portagens', value: c.parts.tolls },
                { label: 'Motorista e viatura', value: c.parts.staffAndVehicle },
                { label: 'Transportadores', value: c.parts.carriers },
                { label: 'Outros', value: c.parts.other },
              ]}
            />
          </Section>
          <Tabs
            tabs={[
              ['byTrip', 'Por rota'],
              ['byVehicle', 'Por viatura'],
              ['byDriver', 'Por motorista'],
              ['byCustomer', 'Por cliente'],
              ['byZone', 'Por zona'],
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'byTrip' ? (
            <DataTable
              rows={c.byTrip}
              exportTitle="Custos por rota"
              onRow={(t: any) => nav(`/logistica/tms/viagens/${t.id}`)}
              columns={[
                { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
                { h: 'Dia', r: (t: any) => dd(t.date) },
                { h: 'Viatura', r: (t: any) => t.plate ?? t.carrier ?? '—' },
                { h: 'Motorista', r: (t: any) => t.driver ?? '—' },
                { h: 'Km', r: (t: any) => n1(t.km), num: true },
                { h: 'Paragens', r: (t: any) => t.stops, num: true },
                { h: 'Combustível', r: (t: any) => eur(t.fuel), num: true },
                { h: 'Portagens', r: (t: any) => eur(t.tolls), num: true },
                { h: 'Custo', r: (t: any) => <strong>{eur(t.cost)}</strong>, num: true },
                { h: '€/entrega', r: (t: any) => eur(t.delivered ? t.cost / t.delivered : 0), num: true },
                { h: '% do valor', r: (t: any) => `${n1(t.costPct)}%`, num: true },
              ]}
            />
          ) : tab === 'byCustomer' ? (
            <DataTable
              rows={c.byCustomer}
              exportTitle="Custos por cliente"
              columns={[
                { h: 'Cliente', r: (x: any) => <strong>{x.label}</strong> },
                { h: 'Entregas', r: (x: any) => x.deliveries, num: true },
                { h: 'Kg', r: (x: any) => kgf(x.kg), num: true },
                { h: 'Valor entregue', r: (x: any) => eur(x.value), num: true },
                { h: 'Custo', r: (x: any) => eur(x.cost), num: true },
                { h: '€/entrega', r: (x: any) => eur(x.costPerDelivery), num: true },
                { h: '% do valor', r: (x: any) => `${n1(x.costPct)}%`, num: true },
                { h: 'Portes cobrados', r: (x: any) => eur(x.charged), num: true },
                { h: 'Margem portes', r: (x: any) => <span className={x.margin < 0 ? 'neg' : 'pos'}>{eur(x.margin)}</span>, num: true },
              ]}
            />
          ) : (
            <DataTable
              rows={c[tab]}
              exportTitle={`Custos ${tab}`}
              columns={[
                { h: tab === 'byVehicle' ? 'Viatura' : tab === 'byDriver' ? 'Motorista' : 'Zona', r: (x: any) => <strong>{x.label}</strong> },
                { h: 'Viagens', r: (x: any) => x.trips, num: true },
                { h: 'Km', r: (x: any) => kmf(x.km), num: true },
                { h: 'Entregas', r: (x: any) => x.deliveries, num: true },
                { h: 'Combustível', r: (x: any) => eur(x.fuel), num: true },
                { h: 'Portagens', r: (x: any) => eur(x.tolls), num: true },
                { h: 'Custo', r: (x: any) => eur(x.cost), num: true },
                { h: '€/km', r: (x: any) => eur(x.costPerKm), num: true },
                { h: '€/entrega', r: (x: any) => eur(x.costPerDelivery), num: true },
                { h: '% do valor', r: (x: any) => `${n1(x.costPct)}%`, num: true },
              ]}
            />
          )}
        </>
      )}
    </>
  );
}

/** Portagens e combustível */
export function TollsFuel() {
  const { from, to, bar } = usePeriod(ago(90));
  const { data: c } = useTms('/tms/intel/costs', { from, to });
  const { data: f } = useTms('/tms/fleet/fuel', { from, to });
  return (
    <>
      <PageHead title="🛣️ Portagens e combustível" sub="Quanto se gasta em portagens e combustível por viatura e por viagem" />
      {bar}
      {!c || !f ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Combustível / energia" value={c.parts.fuel} fmt={fmtEur} />
            <Kpi label="Portagens" value={c.parts.tolls} fmt={fmtEur} />
            <Kpi
              label="Por km"
              value={c.byVehicle.reduce((a: number, v: any) => a + v.km, 0) ? (c.parts.fuel + c.parts.tolls) / c.byVehicle.reduce((a: number, v: any) => a + v.km, 0) : 0}
              fmt={fmtEur}
            />
          </KpiGrid>
          <DataTable
            rows={c.byVehicle}
            exportTitle="Portagens e combustível por viatura"
            columns={[
              { h: 'Viatura', r: (v: any) => <strong>{v.label}</strong> },
              { h: 'Km', r: (v: any) => kmf(v.km), num: true },
              { h: 'Combustível', r: (v: any) => eur(v.fuel), num: true },
              { h: 'Portagens', r: (v: any) => eur(v.tolls), num: true },
              { h: 'Consumo real', r: (v: any) => n1(f.byVehicle.find((x: any) => x.plate === v.label)?.real), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

/** Sustentabilidade */
export function Sustainability({ focus }: { focus?: 'co2' | 'energy' | 'empty' | 'load' | 'delivery' }) {
  const { from, to, bar } = usePeriod(ago(90));
  const { data: s } = useTms('/tms/intel/sustainability', { from, to });
  const titles: Record<string, string> = {
    co2: '🌍 Emissões de CO₂',
    energy: '🔋 Consumo energético',
    empty: '🚫 Km em vazio',
    load: '📦 Eficiência de carga',
    delivery: '👣 Pegada por entrega',
  };
  return (
    <>
      <PageHead
        title={titles[focus ?? 'co2']}
        sub="Emissões calculadas a partir do combustível (2,64 kg CO₂/L gasóleo · 2,31 gasolina) ou da eletricidade; km em vazio = regresso sem carga"
      />
      {bar}
      {!s ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="CO₂ total (kg)" value={s.co2Kg} fmt={fmtInt} />
            <Kpi label="CO₂ por entrega (kg)" value={s.co2PerDelivery} fmt={fmtQty} />
            <Kpi label="g CO₂ por tonelada-km" value={s.gCo2PerTonKm} fmt={fmtInt} />
            <Kpi label="Energia (L / kWh)" value={s.energyL} fmt={fmtInt} />
            <Kpi label="Km em vazio" value={s.emptyKmPct} fmt={fmtPct} sub={kmf(s.emptyKm)} invert />
            <Kpi label="Ocupação da carga" value={s.loadFactorPct} fmt={fmtPct} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard
              title="Por mês"
              table={{
                rows: s.monthly,
                columns: [
                  { h: 'Mês', r: (m: any) => m.ym },
                  { h: 'CO₂', r: (m: any) => n1(m.co2), num: true },
                  { h: 'Km', r: (m: any) => m.km, num: true },
                  { h: 'Vazio', r: (m: any) => n1(m.emptyKm), num: true },
                  { h: 'Entregas', r: (m: any) => m.deliveries, num: true },
                ],
              }}
            >
              {focus === 'empty' ? (
                <ColumnChart
                  labels={s.monthly.map((m: any) => monthName(m.ym))}
                  stacked
                  fmt={fmtInt}
                  series={[
                    { name: 'Com carga', values: s.monthly.map((m: any) => m.km - m.emptyKm), color: '#6a7d1e' },
                    { name: 'Em vazio', values: s.monthly.map((m: any) => m.emptyKm), color: '#c62828' },
                  ]}
                />
              ) : focus === 'load' ? (
                <LineChart labels={s.monthly.map((m: any) => monthName(m.ym))} fmt={fmtPct} series={[{ name: 'Ocupação %', values: s.monthly.map((m: any) => m.loadPct) }]} />
              ) : focus === 'energy' ? (
                <ColumnChart labels={s.monthly.map((m: any) => monthName(m.ym))} fmt={fmtInt} series={[{ name: 'L / kWh', values: s.monthly.map((m: any) => m.fuel) }]} />
              ) : focus === 'delivery' ? (
                <LineChart
                  labels={s.monthly.map((m: any) => monthName(m.ym))}
                  fmt={fmtQty}
                  series={[{ name: 'kg CO₂ por entrega', values: s.monthly.map((m: any) => (m.deliveries ? m.co2 / m.deliveries : 0)) }]}
                />
              ) : (
                <ColumnChart labels={s.monthly.map((m: any) => monthName(m.ym))} fmt={fmtInt} series={[{ name: 'kg CO₂', values: s.monthly.map((m: any) => m.co2) }]} />
              )}
            </ChartCard>
            <ChartCard title="Por viatura" sub="kg CO₂ por entrega">
              <BarList
                items={s.byVehicle.map((v: any) => ({ id: v.label, label: v.label, value: v.perDelivery, sub: `${n1(v.co2)} kg · ${kmf(v.km)}` }))}
                fmt={fmtQty}
                showDelta={false}
              />
            </ChartCard>
          </ChartGrid>
          <Section title="Frota por energia">
            <p>{s.fleetMix.map((m: any) => `${FUELS[m.fuel] ?? m.fuel}: ${m.n}`).join(' · ')}</p>
          </Section>
        </>
      )}
    </>
  );
}

/** Transport Intelligence */
export function TransportIntel({ view }: { view: 'distribution' | 'routes' | 'deliveries' | 'fleet' | 'carriers' | 'service' }) {
  const { from, to, bar } = usePeriod(ago(90));
  const { data: x } = useTms('/tms/intel/intelligence', { from, to });
  const { data: ev } = useTms<any[]>('/tms/carriers/evaluation', { from, to });
  const nav = useNavigate();
  const titles = {
    distribution: '🗺️ Análise de distribuição',
    routes: '💰 Rentabilidade de rotas',
    deliveries: '📦 Rentabilidade de entregas',
    fleet: '🚛 Desempenho da frota',
    carriers: '🤝 Desempenho de transportadores',
    service: '🎯 Nível de serviço',
  };
  return (
    <>
      <PageHead title={titles[view]} sub="Transport Intelligence" />
      {bar}
      {!x ? (
        <Loading />
      ) : view === 'distribution' ? (
        <ChartGrid>
          <ChartCard title="Ordens por região" span={2}>
            <BarList
              items={x.distribution.map((d: any) => ({ id: d.label, label: d.label, value: d.orders, sub: `${kgf(d.kg)} · ${eur(d.value)} · ${d.failed} falhadas` }))}
              fmt={fmtInt}
              showDelta={false}
              limit={15}
            />
          </ChartCard>
          <ChartCard title="Por dia da semana">
            <ColumnChart labels={x.byWeekday.map((d: any) => WEEKDAYS[d.wd])} fmt={fmtInt} series={[{ name: 'Ordens', values: x.byWeekday.map((d: any) => d.orders) }]} />
          </ChartCard>
          <ChartCard title="Entregas por hora">
            <ColumnChart labels={x.byHour.map((d: any) => `${d.h}h`)} fmt={fmtInt} series={[{ name: 'Entregas', values: x.byHour.map((d: any) => d.n) }]} />
          </ChartCard>
        </ChartGrid>
      ) : view === 'routes' ? (
        <DataTable
          rows={x.routes}
          exportTitle="Rentabilidade de rotas"
          onRow={(t: any) => nav(`/logistica/tms/viagens/${t.id}`)}
          columns={[
            { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
            { h: 'Dia', r: (t: any) => dd(t.date) },
            { h: 'Viatura', r: (t: any) => t.plate ?? t.carrier ?? '—' },
            { h: 'Entregas', r: (t: any) => t.delivered, num: true },
            { h: 'Km', r: (t: any) => n1(t.km), num: true },
            { h: 'Valor entregue', r: (t: any) => eur(t.value), num: true },
            { h: 'Custo', r: (t: any) => eur(t.cost), num: true },
            { h: 'Custo/valor', r: (t: any) => <span className={t.costPct > 8 ? 'neg' : ''}>{n1(t.costPct)}%</span>, num: true },
            { h: 'Portes', r: (t: any) => eur(t.charged), num: true },
            { h: 'Ocupação', r: (t: any) => `${n1(t.payloadKg ? (t.weightKg / t.payloadKg) * 100 : 0)}%`, num: true },
          ]}
        />
      ) : view === 'deliveries' ? (
        <DataTable
          rows={x.byCustomer}
          exportTitle="Rentabilidade de entregas"
          columns={[
            { h: 'Cliente', r: (c: any) => <strong>{c.label}</strong> },
            { h: 'Entregas', r: (c: any) => c.deliveries, num: true },
            { h: 'Kg', r: (c: any) => kgf(c.kg), num: true },
            { h: 'Valor', r: (c: any) => eur(c.value), num: true },
            { h: 'Custo', r: (c: any) => eur(c.cost), num: true },
            { h: '€/entrega', r: (c: any) => eur(c.costPerDelivery), num: true },
            { h: 'Custo/valor', r: (c: any) => <span className={c.costPct > 8 ? 'neg' : ''}>{n1(c.costPct)}%</span>, num: true },
            { h: 'Portes cobrados', r: (c: any) => eur(c.charged), num: true },
            { h: 'Margem portes', r: (c: any) => <span className={c.margin < 0 ? 'neg' : 'pos'}>{eur(c.margin)}</span>, num: true },
          ]}
        />
      ) : view === 'fleet' ? (
        <DataTable
          rows={x.fleet}
          exportTitle="Desempenho da frota"
          onRow={(v: any) => nav(`/logistica/tms/viatura-360?id=${v.id}`)}
          columns={[
            { h: 'Viatura', r: (v: any) => <strong>{v.plate}</strong> },
            { h: 'Km 30 d', r: (v: any) => kmf(v.km30), num: true },
            { h: 'Utilização', r: (v: any) => `${n1(v.usePct)}%`, num: true },
            { h: 'Ocupação', r: (v: any) => `${n1(v.loadPct30)}%`, num: true },
            { h: 'Consumo real', r: (v: any) => n1(v.realConsumption), num: true },
            { h: 'Nominal', r: (v: any) => n1(v.consumption), num: true },
            { h: 'Alertas', r: (v: any) => v.alerts, num: true },
          ]}
        />
      ) : view === 'carriers' ? (
        <DataTable
          rows={ev}
          exportTitle="Desempenho de transportadores"
          columns={[
            { h: 'Transportador', r: (c: any) => <strong>{c.name}</strong> },
            { h: 'Nota', r: (c: any) => c.grade },
            { h: 'Ordens', r: (c: any) => c.orders, num: true },
            { h: 'A tempo', r: (c: any) => (c.onTimePct != null ? `${n1(c.onTimePct)}%` : '—'), num: true },
            { h: 'Falhas', r: (c: any) => (c.failPct != null ? `${n1(c.failPct)}%` : '—'), num: true },
            { h: 'Custo', r: (c: any) => eur(c.cost), num: true },
          ]}
        />
      ) : (
        <ChartGrid>
          <ChartCard
            title="Nível de serviço por mês"
            span={2}
            table={{
              rows: x.serviceMonthly,
              columns: [
                { h: 'Mês', r: (m: any) => m.ym },
                { h: 'Entregues', r: (m: any) => m.delivered, num: true },
                { h: 'Falhadas', r: (m: any) => m.failed, num: true },
                { h: 'A tempo %', r: (m: any) => n1(m.onTimePct), num: true },
                { h: 'Sucesso %', r: (m: any) => n1(m.successPct), num: true },
              ],
            }}
          >
            <LineChart
              labels={x.serviceMonthly.map((m: any) => monthName(m.ym))}
              fmt={fmtPct}
              series={[
                { name: 'A tempo', values: x.serviceMonthly.map((m: any) => m.onTimePct) },
                { name: 'Sucesso', values: x.serviceMonthly.map((m: any) => m.successPct), color: '#257de0' },
              ]}
            />
          </ChartCard>
        </ChartGrid>
      )}
    </>
  );
}

// ───────────── IA ─────────────

export function AiRoutes() {
  const { data } = useTms('/tms/intel/ai/routes');
  return (
    <>
      <PageHead
        title="🧠 Otimização preditiva de rotas"
        sub="Poupança possível nas viagens em aberto e proposta de planeamento para amanhã, com a procura e as janelas conhecidas"
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <DataTable
            rows={data.trips}
            noExport
            empty="Sem viagens em aberto."
            columns={[
              { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
              { h: 'Viatura', r: (t: any) => t.plate ?? '—' },
              { h: 'Km atuais', r: (t: any) => n1(t.currentKm), num: true },
              { h: 'Km otimizados', r: (t: any) => n1(t.optimizedKm), num: true },
              { h: 'Poupança', r: (t: any) => `${n1(t.savingKm)} km (${n1(t.savingPct)}%)`, num: true },
            ]}
          />
          {data.plan && (
            <Section title={`Proposta para ${dd(data.tomorrow)}`}>
              <PlanResult r={data.plan} />
            </Section>
          )}
        </>
      )}
    </>
  );
}

export function AiDelays() {
  const { data } = useTms<any[]>('/tms/intel/ai/delays');
  return (
    <>
      <PageHead title="⏰ Previsão de atrasos" sub="Risco de atraso e de falha de cada entrega em aberto, pelo histórico do cliente e da zona, a hora prevista e a janela" />
      <DataTable
        rows={data?.slice().sort((a, b) => b.risk - a.risk)}
        exportTitle="Previsão de atrasos"
        empty="Sem entregas em aberto."
        columns={[
          { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Viagem', r: (o: any) => <TripLink id={o.tripId} number={o.tripNumber} /> },
          { h: 'Risco de atraso', r: (o: any) => <span className={`badge ${o.risk >= 60 ? 'red' : o.risk >= 30 ? 'orange' : 'green'}`}>{o.risk}%</span>, num: true },
          { h: 'Atraso esperado', r: (o: any) => (o.expectedDelayMin ? `${o.expectedDelayMin} min` : '—'), num: true },
          { h: 'Risco de falha', r: (o: any) => `${o.failRisk}%`, num: true },
          { h: 'Histórico', r: (o: any) => `${o.history} entregas`, num: true },
        ]}
      />
    </>
  );
}

export function AiCosts() {
  const { data } = useTms('/tms/intel/ai/costs');
  if (!data) return <Loading />;
  const labels = [...data.history.map((h: any) => h.ym), ...data.forecast.map((f: any) => f.ym)];
  return (
    <>
      <PageHead title="📈 Previsão de custos de transporte" sub="Tendência dos últimos meses e projeção dos próximos três; sensibilidade ao preço do combustível" />
      <KpiGrid>
        <Kpi label="Próximo mês (previsto)" value={data.forecast[0]?.cost} fmt={fmtEur} />
        <Kpi label="Tendência mensal" value={data.trendPerMonth} fmt={fmtEur} />
        <Kpi label="+10 cênt./L no combustível" value={data.fuelSensitivity} fmt={fmtEur} sub={`por mês · preço atual ${data.fuelPrice.toLocaleString('pt-PT')} €/L`} />
      </KpiGrid>
      <ChartCard
        title="Custo por mês"
        table={{
          rows: [...data.history, ...data.forecast],
          columns: [
            { h: 'Mês', r: (m: any) => m.ym },
            { h: 'Custo', r: (m: any) => eur(m.cost), num: true },
          ],
        }}
      >
        <LineChart
          labels={labels.map(monthName)}
          series={[
            { name: 'Real', values: [...data.history.map((h: any) => h.cost), ...data.forecast.map(() => null)] },
            {
              name: 'Previsto',
              values: [...data.history.map((_: any, i: number) => (i === data.history.length - 1 ? data.history[i].cost : null)), ...data.forecast.map((f: any) => f.cost)],
              dashed: true,
              color: '#257de0',
            },
          ]}
        />
      </ChartCard>
    </>
  );
}

export function AiMaintenance() {
  const { data } = useTms<any[]>('/tms/intel/ai/maintenance');
  const nav = useNavigate();
  return (
    <>
      <PageHead title="🔧 Manutenção preditiva" sub="Data provável da próxima revisão ao ritmo atual, avarias nos últimos 12 meses e subida de consumo" />
      <DataTable
        rows={data?.slice().sort((a, b) => b.risk - a.risk)}
        exportTitle="Manutenção preditiva"
        onRow={(v: any) => nav(`/logistica/tms/viatura-360?id=${v.id}`)}
        columns={[
          { h: 'Viatura', r: (v: any) => <strong>{v.plate}</strong> },
          { h: 'Km/dia', r: (v: any) => n1(v.kmDay), num: true },
          { h: 'Revisão em', r: (v: any) => kmf(v.serviceKmLeft), num: true },
          { h: 'Data prevista', r: (v: any) => dd(v.predictedServiceDate) },
          { h: 'Avarias 12 m', r: (v: any) => v.breakdowns12m, num: true },
          { h: 'Consumo', r: (v: any) => `${v.consumptionUpPct > 0 ? '+' : ''}${n1(v.consumptionUpPct)}%`, num: true },
          { h: 'Risco', r: (v: any) => <span className={`badge ${v.risk >= 60 ? 'red' : v.risk >= 30 ? 'orange' : 'green'}`}>{v.risk}</span>, num: true },
          { h: 'Recomendação', r: (v: any) => v.advice },
        ]}
      />
    </>
  );
}

export function AiFleet() {
  const { data } = useTms('/tms/intel/ai/fleet');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="📏 Dimensionamento da frota" sub="Quantas viaturas são precisas em cada dia da semana, pela carga e pelas paragens dos últimos meses" />
      <KpiGrid>
        <Kpi label="Viaturas atuais" value={data.vehicles} fmt={fmtInt} />
        <Kpi label="Pico necessário" value={data.peakNeed} fmt={fmtInt} tone={data.peakNeed > data.vehicles ? 'warn' : 'good'} />
        <Kpi label="Carga útil média" value={data.avgPayloadKg} fmt={(v) => kgf(v)} />
      </KpiGrid>
      <div className="alert info">{data.advice}</div>
      <DataTable
        rows={data.byWeekday.map((d: any) => ({ ...d, id: String(d.wd) }))}
        noExport
        columns={[
          { h: 'Dia', r: (d: any) => WEEKDAYS[d.wd] },
          { h: 'Dias analisados', r: (d: any) => d.days, num: true },
          { h: 'Paragens (média)', r: (d: any) => n1(d.avgStops), num: true },
          { h: 'Kg (média)', r: (d: any) => kgf(d.avgKg), num: true },
          { h: 'Viaturas (média)', r: (d: any) => n1(d.avgNeed), num: true },
          { h: 'Viaturas (dias de pico)', r: (d: any) => d.p90Need, num: true },
        ]}
      />
    </>
  );
}

/** Simulação de cenários: combustível, velocidade, paragem, frota */
export function AiScenarios() {
  const { data: c } = useTms('/tms/intel/costs', { from: ago(30), to: ago(0) });
  const { data: s } = useTms('/tms/settings');
  const { data: k } = useTms('/tms/intel/kpis', { from: ago(30), to: ago(0) });
  const [fuel, setFuel] = useState<number | null>(null);
  const [km, setKm] = useState(0);
  const [load, setLoad] = useState(0);
  if (!c || !s || !k) return <Loading />;
  const price = fuel ?? s.costs.fuelPricePerL;
  const liters = c.parts.fuel / s.costs.fuelPricePerL;
  const base = c.total;
  // custos que variam com os km: combustível, portagens e desgaste; melhor ocupação = menos viagens para a mesma carga
  const variable = c.parts.fuel + c.parts.tolls + k.km * s.costs.maintenancePerKm;
  const fuelDelta = liters * (price - s.costs.fuelPricePerL) * (1 + km / 100);
  const scen = (base + variable * (km / 100) + fuelDelta) * (k.loadFactorPct ? k.loadFactorPct / (k.loadFactorPct + load) : 1);
  return (
    <>
      <PageHead title="🧪 Simulação de cenários" sub="E se o combustível subir, os quilómetros mudarem ou a carga for melhor aproveitada? Estimativa sobre os últimos 30 dias." />
      <Bar>
        <Field label={`Preço do combustível: ${price.toLocaleString('pt-PT')} €/L`}>
          <input type="range" min={1} max={2.5} step={0.05} value={price} onChange={(e) => setFuel(Number(e.target.value))} />
        </Field>
        <Field label={`Quilómetros: ${km > 0 ? '+' : ''}${km}%`}>
          <input type="range" min={-30} max={30} step={5} value={km} onChange={(e) => setKm(Number(e.target.value))} />
        </Field>
        <Field label={`Melhor ocupação da carga: +${load} p.p.`}>
          <input type="range" min={0} max={30} step={5} value={load} onChange={(e) => setLoad(Number(e.target.value))} />
        </Field>
      </Bar>
      <KpiGrid>
        <Kpi label="Custo atual (30 dias)" value={base} fmt={fmtEur} />
        <Kpi label="Custo no cenário" value={scen} fmt={fmtEur} tone={scen > base ? 'bad' : 'good'} />
        <Kpi label="Diferença" value={scen - base} fmt={fmtEur} />
        <Kpi label="Custo por entrega" value={k.deliveries ? scen / k.deliveries : 0} fmt={fmtEur} />
      </KpiGrid>
      <p className="muted small">Para simular rotas concretas (viaturas, paragens, tempo por paragem), use Planeamento › Simulação de rotas.</p>
    </>
  );
}
