import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtEur, fmtInt, fmtQty, Kpi, KpiGrid } from '../../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, useAction } from '../../../components/ui';
import { post, put } from '../../../lib/api';
import { eur, today } from '../../../lib/format';
import { Bar, PctBar } from '../common';
import {
  CarrierSelect,
  dd,
  dhm,
  DriverSelect,
  hhmm,
  KIND_ICON,
  kgf,
  kmf,
  MiniMap,
  minf,
  n1,
  ORDER_KINDS,
  Section,
  TripLink,
  TSt,
  useTms,
  useTmsRefresh,
  useVehicles,
  VehicleSelect,
} from './common';

const tomorrow = () => new Date(Date.now() + 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function DateBar({ date, setDate, children }: { date: string; setDate: (d: string) => void; children?: any }) {
  return (
    <Bar>
      <Field label="Dia">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <button className={`btn small${date === today() ? ' primary' : ''}`} onClick={() => setDate(today())} style={{ alignSelf: 'flex-end' }}>
        Hoje
      </button>
      <button className={`btn small${date === tomorrow() ? ' primary' : ''}`} onClick={() => setDate(tomorrow())} style={{ alignSelf: 'flex-end' }}>
        Amanhã
      </button>
      {children}
    </Bar>
  );
}

/** Tabela de viagens */
export function TripsTable({ rows, empty = 'Sem viagens.' }: { rows: any[] | undefined; empty?: string }) {
  const nav = useNavigate();
  return (
    <DataTable
      rows={rows}
      empty={empty}
      exportTitle="Viagens"
      onRow={(t: any) => nav(`/logistica/tms/viagens/${t.id}`)}
      columns={[
        { h: 'Viagem', r: (t: any) => <strong>V{t.number}</strong> },
        { h: 'Dia', r: (t: any) => dd(t.date) },
        { h: 'Estado', r: (t: any) => <TSt s={t.status} /> },
        { h: 'Zona', r: (t: any) => t.zoneName ?? '—' },
        { h: 'Viatura', r: (t: any) => t.plate ?? (t.carrierName ? `🤝 ${t.carrierName}` : <span className="neg">por atribuir</span>) },
        { h: 'Motorista', r: (t: any) => t.driverName ?? (t.carrierName ? '' : <span className="neg">por atribuir</span>) },
        { h: 'Saída', r: (t: any) => hhmm(t.startedAt ?? t.plannedStart) },
        { h: 'Regresso', r: (t: any) => hhmm(t.finishedAt ?? t.plannedEnd) },
        { h: 'Paragens', r: (t: any) => (t.status === 'CONCLUIDA' || t.status === 'EXECUCAO' ? `${t.done}/${t.stops}` : t.stops), num: true },
        { h: 'Km', r: (t: any) => n1(t.plannedKm), num: true },
        { h: 'Peso', r: (t: any) => kgf(t.weightKg), num: true },
        { h: 'Carga', r: (t: any) => <PctBar value={t.loadPct} warn={95} bad={101} />, w: 120 },
      ]}
    />
  );
}

/** Resultado de um planeamento (real ou simulado) */
function PlanResult({ r }: { r: any }) {
  const vs = useVehicles();
  return (
    <>
      <KpiGrid>
        <Kpi label="Ordens" value={r.orders} fmt={fmtInt} sub={`${r.planned} planeadas · ${r.unplanned.length} por planear`} tone={r.unplanned.length ? 'warn' : 'good'} />
        <Kpi label="Viagens" value={r.trips} fmt={fmtInt} sub={`${r.vehiclesFree} viatura(s) livres`} />
        <Kpi label="Quilómetros" value={r.km} fmt={fmtInt} />
        <Kpi label="Custo estimado" value={r.cost} fmt={fmtEur} />
        <Kpi label="CO₂ (kg)" value={r.co2Kg} fmt={fmtQty} />
      </KpiGrid>
      <DataTable
        rows={r.routes}
        noExport
        empty="Nenhuma rota."
        columns={[
          { h: 'Viatura', r: (x: any) => x.plate ?? vs.find((v) => v.id === x.vehicleId)?.plate ?? '—' },
          { h: 'Zona', r: (x: any) => x.zone ?? '—' },
          { h: 'Paragens', r: (x: any) => x.stops, num: true },
          { h: 'Peso', r: (x: any) => kgf(x.weightKg), num: true },
          { h: 'Carga', r: (x: any) => <PctBar value={x.loadPct} warn={95} bad={101} />, w: 120 },
          { h: 'Km', r: (x: any) => n1(x.km), num: true },
          { h: 'Duração', r: (x: any) => minf(x.minutes), num: true },
          { h: 'Horas extra', r: (x: any) => (x.overtime ? <span className="neg">Sim</span> : 'Não') },
          { h: 'Custo', r: (x: any) => eur(x.cost), num: true },
        ]}
      />
      {r.unplanned.length > 0 && (
        <div className="alert warn mt">Por planear: {r.unplanned.map((u: any) => `${u.number} (${u.city ?? ''}, ${Math.round(u.weightKg ?? 0)} kg)`).join(' · ')}</div>
      )}
    </>
  );
}

/** Planeamento diário */
export function DailyPlan() {
  const [date, setDate] = useState(tomorrow());
  const [byZone, setByZone] = useState(true);
  const [result, setResult] = useState<any>(null);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const { data: trips } = useTms<any[]>('/tms/trips', { date });
  const { data: pend } = useTms<any[]>('/tms/orders', { status: 'PENDENTE', to: date });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const nav = useNavigate();
  const plan = (dryRun: boolean) =>
    run(
      async () => {
        const r = await post('/tms/trips/plan', { date, byZone, dryRun });
        setResult({ ...r, dryRun });
        if (!dryRun) refresh();
        return r;
      },
      dryRun ? undefined : (r: any) => `${r.planned} ordem(ns) planeadas em ${r.trips} viagem(ns)`,
    );
  const chosen = (pend ?? []).filter((o) => sel[o.id]).map((o) => o.id);
  const manual = () =>
    run(async () => {
      const t = await post<any>('/tms/trips', { date, orderIds: chosen });
      setSel({});
      refresh();
      nav(`/logistica/tms/viagens/${t.id}`);
    }, 'Viagem criada');
  return (
    <>
      <PageHead
        title="📅 Planeamento diário"
        sub="As ordens pendentes do dia agrupam-se por zona em viagens, respeitando a capacidade, as janelas horárias e o tempo de condução"
      />
      <DateBar date={date} setDate={setDate}>
        <label className="check" style={{ alignSelf: 'center' }}>
          <input type="checkbox" checked={byZone} onChange={(e) => setByZone(e.target.checked)} /> Agrupar por zona
        </label>
        <button className="btn" disabled={busy} onClick={() => plan(true)} style={{ alignSelf: 'flex-end' }}>
          🧪 Simular
        </button>
        <button className="btn primary" disabled={busy} onClick={() => plan(false)} style={{ alignSelf: 'flex-end' }}>
          ⚡ Planear automaticamente
        </button>
      </DateBar>
      {result && (
        <Section
          title={result.dryRun ? '🧪 Simulação (nada foi gravado)' : '⚡ Planeamento feito'}
          actions={
            <button className="btn small ghost" onClick={() => setResult(null)}>
              Fechar
            </button>
          }
        >
          <PlanResult r={result} />
        </Section>
      )}
      <Section title={`🚚 Viagens de ${dd(date)}`}>
        <TripsTable rows={trips} empty="Ainda não há viagens para este dia. Use «Planear automaticamente» ou crie uma viagem com as ordens escolhidas." />
      </Section>
      <Section
        title="⏳ Ordens pendentes até este dia"
        actions={
          <button className="btn small primary" disabled={busy || !chosen.length} onClick={manual}>
            + Viagem com {chosen.length || ''} ordem(ns)
          </button>
        }
      >
        <DataTable
          rows={pend}
          empty="Não há ordens pendentes. 👍"
          noExport
          onRow={(o: any) => setSel({ ...sel, [o.id]: !sel[o.id] })}
          columns={[
            { h: '', r: (o: any) => <input type="checkbox" checked={!!sel[o.id]} readOnly />, w: 30 },
            { h: 'Nº', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Tipo', r: (o: any) => KIND_ICON[o.kind] },
            { h: 'Data', r: (o: any) => <span className={o.date < date ? 'neg' : ''}>{dd(o.date)}</span> },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Zona', r: (o: any) => o.zoneCode ?? '—' },
            { h: 'Janela', r: (o: any) => (o.windowStart ? `${o.windowStart}–${o.windowEnd}` : '—') },
            { h: 'Prior.', r: (o: any) => o.priority, num: true },
            { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
          ]}
        />
      </Section>
    </>
  );
}

/** Otimização automática de rotas */
export function RouteOptimization() {
  const { data } = useTms('/tms/intel/ai/routes');
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <PageHead
        title="🧠 Otimização automática de rotas"
        sub="Ordem das paragens calculada pelo vizinho mais próximo + 2-opt, a partir das coordenadas das localidades e códigos postais"
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <DataTable
            rows={data.trips}
            empty="Sem viagens por sair."
            exportTitle="Otimização de rotas"
            columns={[
              { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
              { h: 'Dia', r: (t: any) => dd(t.date) },
              { h: 'Viatura', r: (t: any) => t.plate ?? '—' },
              { h: 'Paragens', r: (t: any) => t.stops, num: true },
              { h: 'Km atuais', r: (t: any) => n1(t.currentKm), num: true },
              { h: 'Km otimizados', r: (t: any) => n1(t.optimizedKm), num: true },
              { h: 'Poupança', r: (t: any) => (t.savingKm > 0 ? <strong className="pos">{`${n1(t.savingKm)} km (${n1(t.savingPct)}%)`}</strong> : '—'), num: true },
              {
                h: '',
                r: (t: any) =>
                  t.savingKm > 0 ? (
                    <button className="btn small primary" disabled={busy} onClick={() => run(async () => (await post(`/tms/trips/${t.id}/optimize`), refresh()), 'Rota otimizada')}>
                      Otimizar
                    </button>
                  ) : null,
              },
            ]}
          />
          {data.plan && (
            <Section title={`🧪 Proposta para amanhã (${dd(data.tomorrow)})`}>
              <PlanResult r={data.plan} />
            </Section>
          )}
        </>
      )}
    </>
  );
}

/** Consolidação de cargas */
export function Consolidation() {
  const { data } = useTms('/tms/trips/consolidation');
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const nav = useNavigate();
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🧩 Consolidação de cargas" sub="Ordens pendentes para o mesmo destino ou a mesma zona que podem seguir juntas na mesma viagem" />
      <Section title="📍 Mesmo destino">
        <DataTable
          rows={data.byDest}
          empty="Não há ordens repetidas para o mesmo destino."
          noExport
          columns={[
            { h: 'Dia', r: (d: any) => dd(d.date) },
            { h: 'Destino', r: (d: any) => `${d.destName} · ${d.destCity}` },
            { h: 'Ordens', r: (d: any) => d.numbers.join(', ') },
            { h: 'Peso', r: (d: any) => kgf(d.weightKg), num: true },
            { h: 'Paletes', r: (d: any) => d.pallets, num: true },
            {
              h: '',
              r: (d: any) => (
                <button
                  className="btn small primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const t = await post<any>('/tms/trips', { date: String(d.date).slice(0, 10), orderIds: d.ids });
                      refresh();
                      nav(`/logistica/tms/viagens/${t.id}`);
                    }, 'Consolidadas numa viagem')
                  }
                >
                  Juntar numa viagem
                </button>
              ),
            },
          ]}
        />
      </Section>
      <Section title="🗺️ Por zona">
        <DataTable
          rows={data.byZone}
          empty="Sem ordens pendentes por zona."
          noExport
          columns={[
            { h: 'Zona', r: (z: any) => z.zone ?? 'Sem zona' },
            { h: 'Ordens', r: (z: any) => z.orders, num: true },
            { h: 'Localidades', r: (z: any) => z.cities, num: true },
            { h: 'Peso', r: (z: any) => kgf(z.weightKg), num: true },
            { h: 'Volume', r: (z: any) => `${n1(z.volumeM3)} m³`, num: true },
            { h: 'Paletes', r: (z: any) => z.pallets, num: true },
            { h: 'Desde', r: (z: any) => dd(z.firstDate) },
          ]}
        />
      </Section>
    </>
  );
}

/** Rotas multi-destino: todas as viagens do dia num mapa, com as paragens */
export function MultiStop() {
  const [date, setDate] = useState(today());
  const { data: trips } = useTms<any[]>('/tms/trips', { date });
  const [tripId, setTripId] = useState('');
  const id = tripId || trips?.[0]?.id;
  const { data: t } = useTms(`/tms/trips/${id}`, {}, !!id);
  const COLORS = ['#6a7d1e', '#257de0', '#f47230', '#6a4ce2', '#00b894', '#ec4647'];
  return (
    <>
      <PageHead title="🗺️ Planeamento multi-destino" sub="Cada viagem com várias paragens, pela ordem planeada, no mapa" />
      <DateBar date={date} setDate={setDate}>
        <Field label="Viagem">
          <select value={id ?? ''} onChange={(e) => setTripId(e.target.value)}>
            {(trips ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                V{x.number} · {x.plate ?? x.carrierName ?? 'sem viatura'} · {x.stops} paragens
              </option>
            ))}
          </select>
        </Field>
      </DateBar>
      {!trips ? (
        <Loading />
      ) : !trips.length ? (
        <div className="muted">Sem viagens neste dia.</div>
      ) : !t ? (
        <Loading />
      ) : (
        <div className="grid-2">
          <MiniMap
            height={420}
            paths={[{ pts: (t.path as any[]).map((p) => [p.lat, p.lng] as [number, number]), color: COLORS[0] }]}
            points={(t.path as any[]).map((p, i) => ({ lat: p.lat, lng: p.lng, label: i === 0 ? '🏠' : String(i), color: i === 0 ? '#333' : COLORS[0] }))}
          />
          <StopsTable trip={t} />
        </div>
      )}
    </>
  );
}

/** Janelas horárias: ETA face à janela pedida pelo cliente */
export function TimeWindows() {
  const [date, setDate] = useState(today());
  const { data } = useTms<any[]>('/tms/orders', { from: date, to: date });
  const rows = (data ?? []).filter((o) => o.windowStart || o.windowEnd);
  const etaHm = (o: any) => (o.eta ? hhmm(o.eta) : '');
  const state = (o: any) => {
    const e = etaHm(o);
    if (!e || !o.windowEnd) return '—';
    if (o.windowStart && e < o.windowStart) return <span className="badge blue">Chega cedo (espera)</span>;
    if (e > o.windowEnd) return <span className="badge red">Fora da janela</span>;
    return <span className="badge green">Dentro</span>;
  };
  return (
    <>
      <PageHead title="🕘 Janelas horárias" sub="A hora prevista de chegada (ETA) de cada entrega face à janela pedida. O planeamento espera pela abertura da janela." />
      <DateBar date={date} setDate={setDate} />
      <DataTable
        rows={data ? rows : undefined}
        empty="Sem entregas com janela horária neste dia."
        exportTitle="Janelas horárias"
        columns={[
          { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Janela', r: (o: any) => `${o.windowStart || '…'}–${o.windowEnd || '…'}` },
          { h: 'ETA', r: (o: any) => etaHm(o) || '—' },
          { h: 'Entregue', r: (o: any) => hhmm(o.deliveredAt) },
          { h: 'Situação', r: state },
          { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
          { h: 'Viagem', r: (o: any) => <TripLink id={o.tripId} number={o.tripNumber} /> },
        ]}
      />
    </>
  );
}

/** Simulação de rotas: e se tivesse mais/menos viaturas, outra duração de paragem, outro máximo de paragens? */
export function RouteSimulation() {
  const vs = useVehicles();
  const [date, setDate] = useState(tomorrow());
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [extra, setExtra] = useState(0);
  const [stopMinutes, setStopMinutes] = useState(12);
  const [maxStops, setMaxStops] = useState(20);
  const [byZone, setByZone] = useState(true);
  const [res, setRes] = useState<any[]>([]);
  const { run, busy } = useAction();
  const sim = () =>
    run(async () => {
      const r = await post<any>('/tms/trips/plan', {
        date,
        dryRun: true,
        byZone,
        stopMinutes,
        maxStops,
        extraVehicles: extra,
        vehicleIds: vehicleIds.length ? vehicleIds : undefined,
      });
      setRes(
        [
          {
            ...r,
            label: `${vehicleIds.length || 'Todas as'} viaturas${extra ? ` + ${extra}` : ''} · ${stopMinutes} min/paragem · máx. ${maxStops} · ${byZone ? 'por zona' : 'sem zonas'}`,
          },
          ...res,
        ].slice(0, 6),
      );
    });
  return (
    <>
      <PageHead title="🧪 Simulação de rotas" sub="Compare cenários sem gravar nada: número de viaturas, viaturas extra, tempo por paragem e paragens por viagem" />
      <DateBar date={date} setDate={setDate}>
        <Field label="Viaturas extra">
          <input type="number" min={0} max={20} value={extra} onChange={(e) => setExtra(Number(e.target.value))} style={{ width: 70 }} />
        </Field>
        <Field label="Min. por paragem">
          <input type="number" min={5} max={120} value={stopMinutes} onChange={(e) => setStopMinutes(Number(e.target.value))} style={{ width: 70 }} />
        </Field>
        <Field label="Máx. paragens">
          <input type="number" min={1} max={60} value={maxStops} onChange={(e) => setMaxStops(Number(e.target.value))} style={{ width: 70 }} />
        </Field>
        <label className="check" style={{ alignSelf: 'center' }}>
          <input type="checkbox" checked={byZone} onChange={(e) => setByZone(e.target.checked)} /> Por zona
        </label>
        <button className="btn primary" disabled={busy} onClick={sim} style={{ alignSelf: 'flex-end' }}>
          ▶ Simular
        </button>
      </DateBar>
      <Section title="Viaturas a usar (nenhuma escolhida = todas)">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          {vs.map((v) => (
            <label key={v.id} className="check">
              <input
                type="checkbox"
                checked={vehicleIds.includes(v.id)}
                onChange={(e) => setVehicleIds(e.target.checked ? [...vehicleIds, v.id] : vehicleIds.filter((x) => x !== v.id))}
              />{' '}
              {v.plate} ({v.payloadKg} kg)
            </label>
          ))}
        </div>
      </Section>
      {res.length > 0 && (
        <Section title="Comparação de cenários">
          <DataTable
            rows={res.map((r, i) => ({ ...r, id: String(i) }))}
            noExport
            columns={[
              { h: 'Cenário', r: (r: any) => r.label },
              { h: 'Viagens', r: (r: any) => r.trips, num: true },
              { h: 'Planeadas', r: (r: any) => `${r.planned}/${r.orders}`, num: true },
              { h: 'Km', r: (r: any) => n1(r.km), num: true },
              { h: 'Custo', r: (r: any) => eur(r.cost), num: true },
              { h: 'CO₂ kg', r: (r: any) => n1(r.co2Kg), num: true },
              { h: 'Horas extra', r: (r: any) => r.routes.filter((x: any) => x.overtime).length, num: true },
            ]}
          />
          <h4>Último cenário</h4>
          <PlanResult r={res[0]} />
        </Section>
      )}
    </>
  );
}

/** Planeamento de cargas: peso, volume, paletes e sequência de carregamento por viatura */
export function LoadPlanning({ title = '📦 Planeamento de cargas', sub }: { title?: string; sub?: string }) {
  const [date, setDate] = useState(today());
  const { data: trips } = useTms<any[]>('/tms/trips', { date });
  const [tripId, setTripId] = useState('');
  const id = tripId || trips?.[0]?.id;
  return (
    <>
      <PageHead title={title} sub={sub ?? 'Ocupação de cada viatura e a sequência de carregamento (a última entrega entra primeiro)'} />
      <DateBar date={date} setDate={setDate} />
      <Section title="Viaturas do dia">
        <DataTable
          rows={trips}
          empty="Sem viagens neste dia."
          noExport
          onRow={(t: any) => setTripId(t.id)}
          rowClass={(t: any) => (t.id === id ? 'selected' : '')}
          columns={[
            { h: 'Viagem', r: (t: any) => <strong>V{t.number}</strong> },
            { h: 'Viatura', r: (t: any) => t.plate ?? t.carrierName ?? '—' },
            { h: 'Peso', r: (t: any) => `${kgf(t.weightKg)} / ${kgf(t.payloadKg)}`, num: true },
            { h: 'Peso %', r: (t: any) => <PctBar value={t.loadPct} warn={95} bad={101} />, w: 120 },
            { h: 'Volume %', r: (t: any) => <PctBar value={t.volumePct} warn={95} bad={101} />, w: 120 },
            { h: 'Paletes %', r: (t: any) => <PctBar value={t.palletPct} warn={95} bad={101} />, w: 120 },
          ]}
        />
      </Section>
      {id && <LoadCheck id={id} />}
    </>
  );
}

export function LoadCheck({ id }: { id: string }) {
  const { data: c } = useTms(`/tms/trips/${id}/load-check`);
  const [ok, setOk] = useState<Record<string, boolean>>({});
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  if (!c) return <Loading />;
  const all = c.loadingSequence?.length && c.loadingSequence.every((s: any) => ok[s.number]);
  return (
    <Section
      title={`🧾 V${c.number} · sequência de carregamento e conferência`}
      actions={
        ['PLANEADA', 'ATRIBUIDA'].includes(c.status) && (
          <button
            className="btn small primary"
            disabled={busy || !all || !c.ok}
            onClick={() => run(async () => (await post(`/tms/trips/${id}/load`), refresh()), 'Carga conferida')}
          >
            ✔ Carga conferida
          </button>
        )
      }
    >
      {c.issues?.length > 0 && (
        <div className="alert error">
          {c.issues.map((i: string) => (
            <div key={i}>⚠️ {i}</div>
          ))}
        </div>
      )}
      <DataTable
        rows={c.loadingSequence}
        noExport
        empty="Viagem sem paragens."
        onRow={(s: any) => setOk({ ...ok, [s.number]: !ok[s.number] })}
        columns={[
          { h: '✔', r: (s: any) => <input type="checkbox" checked={!!ok[s.number]} readOnly />, w: 30 },
          { h: 'Carregar', r: (s: any) => `${s.order}º`, num: true },
          { h: 'Paragem', r: (s: any) => s.stop, num: true },
          { h: 'Ordem', r: (s: any) => <strong>{s.number}</strong> },
          { h: 'Destino', r: (s: any) => s.destName },
          { h: 'Peso', r: (s: any) => kgf(s.weightKg), num: true },
          { h: 'Paletes', r: (s: any) => s.pallets, num: true },
        ]}
      />
      <p className="muted small">Toque em cada linha quando a mercadoria estiver na viatura. Com tudo conferido, a viagem passa a «Carregada».</p>
    </Section>
  );
}

/** Paragens de uma viagem */
function StopsTable({ trip, onReorder, onRemove, busy }: { trip: any; onReorder?: (ids: string[]) => void; onRemove?: (id: string) => void; busy?: boolean }) {
  const nav = useNavigate();
  const stops: any[] = trip.stops ?? [];
  const move = (i: number, d: number) => {
    const ids = stops.map((s) => s.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    onReorder?.(ids);
  };
  return (
    <DataTable
      rows={stops}
      empty="Viagem sem paragens."
      exportTitle={`Viagem ${trip.number}`}
      onRow={(s: any) => nav(`/logistica/tms/ordens/${s.id}`)}
      columns={[
        { h: '#', r: (s: any) => s.seq, num: true },
        { h: 'Ordem', r: (s: any) => `${KIND_ICON[s.kind] ?? ''} ${s.number}` },
        { h: 'Estado', r: (s: any) => <TSt s={s.status} /> },
        { h: 'Destino', r: (s: any) => (['RECOLHA', 'DEVOLUCAO', 'EMBALAGENS'].includes(s.kind) ? `${s.originName} · ${s.originCity}` : `${s.destName} · ${s.destCity}`) },
        { h: 'Janela', r: (s: any) => (s.windowStart ? `${s.windowStart}–${s.windowEnd}` : '—') },
        { h: 'ETA', r: (s: any) => hhmm(s.eta) },
        { h: 'Feito', r: (s: any) => hhmm(s.deliveredAt ?? s.arrivedAt) },
        { h: 'Troço', r: (s: any) => kmf(s.legKm), num: true },
        { h: 'Peso', r: (s: any) => kgf(s.weightKg), num: true },
        ...(onReorder
          ? [
              {
                h: '',
                r: (s: any) => {
                  const i = stops.indexOf(s);
                  return (
                    <span className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                      <button className="btn small ghost" disabled={busy || i === 0} onClick={() => move(i, -1)} title="Subir">
                        ▲
                      </button>
                      <button className="btn small ghost" disabled={busy || i === stops.length - 1} onClick={() => move(i, 1)} title="Descer">
                        ▼
                      </button>
                      {onRemove && (
                        <button className="btn small ghost" disabled={busy} onClick={() => onRemove(s.id)} title="Tirar da viagem">
                          ✕
                        </button>
                      )}
                    </span>
                  );
                },
              },
            ]
          : []),
      ]}
    />
  );
}

/** Ficha da viagem: paragens, atribuição, carga, partida, chegada, eventos e percurso */
export function TripView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: t } = useTms(`/tms/trips/${id}`);
  const { data: pend } = useTms<any[]>('/tms/orders', { status: 'PENDENTE' });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const [assign, setAssign] = useState<any>(null);
  const [finish, setFinish] = useState<any>(null);
  const [add, setAdd] = useState(false);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [ev, setEv] = useState<any>(null);
  if (!t) return <Loading />;
  const planning = ['PLANEADA', 'ATRIBUIDA', 'CARREGADA'].includes(t.status);
  const act = (path: string, body: any, ok: string) => run(async () => (await post(`/tms/trips/${t.id}/${path}`, body), refresh()), ok);
  return (
    <>
      <PageHead
        title={`🚚 Viagem V${t.number}`}
        sub={`${dd(t.date)} · ${t.zoneName ?? 'sem zona'} · ${t.plate ?? t.carrierName ?? 'viatura por atribuir'} · ${t.driverName ?? ''}`}
      >
        <button className="btn" onClick={() => nav(-1)}>
          ← Voltar
        </button>
        {planning && (
          <>
            <button
              className="btn"
              onClick={() =>
                setAssign({
                  vehicleId: t.vehicleId ?? '',
                  driverId: t.driverId ?? '',
                  carrierId: t.carrierId ?? '',
                  date: t.date,
                  startTime: hhmm(t.plannedStart),
                  carrierCost: String(t.carrierCost ?? ''),
                  notes: t.notes ?? '',
                })
              }
            >
              👤 Atribuir / alterar
            </button>
            <button className="btn" disabled={busy} onClick={() => act('optimize', {}, 'Rota otimizada')}>
              🧠 Otimizar ordem
            </button>
            <button className="btn" onClick={() => setAdd(true)}>
              + Ordens
            </button>
            <button className="btn primary" disabled={busy || (!t.vehicleId && !t.carrierId)} onClick={() => act('start', { odometer: undefined }, 'Viagem iniciada')}>
              ▶ Saída
            </button>
          </>
        )}
        {t.status === 'EXECUCAO' && (
          <>
            <button className="btn" onClick={() => nav(`/logistica/tms/epod?trip=${t.id}`)}>
              ✍️ ePOD
            </button>
            <button className="btn" onClick={() => setEv({ kind: 'NOTA', notes: '' })}>
              📝 Ocorrência
            </button>
            <button className="btn primary" onClick={() => setFinish({ odometer: '', fuelL: '', fuelCost: '', tolls: '', otherCosts: '', notes: '' })}>
              🏁 Chegada
            </button>
          </>
        )}
        {planning && (
          <button className="btn danger" disabled={busy} onClick={() => confirm('Anular a viagem? As ordens voltam a ficar pendentes.') && act('cancel', {}, 'Viagem anulada')}>
            Anular
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Estado" value={null} sub={<TSt s={t.status} />} />
        <Kpi label="Paragens" value={t.stops.length} fmt={fmtInt} sub={`${t.done} feitas · ${t.failed} falhadas · ${t.late} atrasadas`} />
        <Kpi label="Km previstos" value={t.plannedKm} fmt={fmtInt} sub={`${kmf(t.emptyKm)} em vazio`} />
        <Kpi label="Carga" value={t.loadPct} fmt={(v) => `${n1(v)}%`} sub={`${kgf(t.weightKg)} de ${kgf(t.payloadKg)}`} tone={t.loadPct > 100 ? 'bad' : undefined} />
        <Kpi label="Saída → regresso" value={null} sub={`${dhm(t.startedAt ?? t.plannedStart)} → ${dhm(t.finishedAt ?? t.plannedEnd)}`} />
        <Kpi label="CO₂ (kg)" value={t.co2Kg} fmt={fmtQty} />
        {t.status === 'CONCLUIDA' && (
          <Kpi
            label="Custos"
            value={(t.fuelCost ?? 0) + (t.tolls ?? 0) + (t.otherCosts ?? 0) + (t.carrierCost ?? 0)}
            fmt={fmtEur}
            sub={`${n1(t.fuelL)} L · portagens ${eur(t.tolls)}`}
          />
        )}
      </KpiGrid>
      <div className="grid-2">
        <Section title="📍 Paragens">
          <StopsTable
            trip={t}
            busy={busy}
            onReorder={planning ? (ids) => run(async () => (await put(`/tms/trips/${t.id}/order`, { orderIds: ids }), refresh()), 'Ordem das paragens alterada') : undefined}
            onRemove={planning ? (oid) => run(async () => (await post('/tms/trips/move', { orderId: oid, toTripId: null }), refresh()), 'Ordem retirada da viagem') : undefined}
          />
        </Section>
        <Section title="🗺️ Percurso">
          <MiniMap
            height={380}
            paths={[{ pts: (t.path as any[]).map((p) => [p.lat, p.lng] as [number, number]) }]}
            points={[
              ...(t.path as any[]).map((p, i) => ({ lat: p.lat, lng: p.lng, label: i === 0 ? '🏠' : String(i), color: i === 0 ? '#333' : undefined })),
              ...(t.lastLat ? [{ lat: t.lastLat, lng: t.lastLng, label: `🚚 ${hhmm(t.lastPositionAt)}`, color: '#257de0', big: true }] : []),
            ]}
          />
        </Section>
      </div>
      {planning && <LoadCheck id={t.id} />}
      <Section title="🛰️ Eventos">
        <DataTable
          rows={t.events}
          empty="Sem eventos."
          noExport
          columns={[
            { h: 'Quando', r: (e: any) => dhm(e.at) },
            { h: 'Evento', r: (e: any) => e.kind },
            { h: 'Notas', r: (e: any) => e.notes },
            { h: 'Posição', r: (e: any) => (e.lat ? `${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}${e.speedKmh ? ` · ${e.speedKmh} km/h` : ''}` : '') },
          ]}
        />
      </Section>
      {assign && (
        <Modal
          title={`Atribuir V${t.number}`}
          onClose={() => setAssign(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put(`/tms/trips/${t.id}`, {
                    vehicleId: assign.vehicleId || null,
                    driverId: assign.driverId || null,
                    carrierId: assign.carrierId || null,
                    date: String(assign.date).slice(0, 10),
                    startTime: assign.startTime && assign.startTime !== '—' ? assign.startTime : undefined,
                    carrierCost: assign.carrierCost || undefined,
                    notes: assign.notes,
                  });
                  setAssign(null);
                  refresh();
                }, 'Viagem atualizada')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <VehicleSelect value={assign.vehicleId} onChange={(v) => setAssign({ ...assign, vehicleId: v })} />
            <DriverSelect value={assign.driverId} onChange={(v) => setAssign({ ...assign, driverId: v })} />
            <CarrierSelect value={assign.carrierId} onChange={(v) => setAssign({ ...assign, carrierId: v })} label="ou transportador externo" />
            <Field label="Custo do transportador (€)">
              <input value={assign.carrierCost} onChange={(e) => setAssign({ ...assign, carrierCost: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Dia">
              <input type="date" value={String(assign.date).slice(0, 10)} onChange={(e) => setAssign({ ...assign, date: e.target.value })} />
            </Field>
            <Field label="Hora de saída">
              <input type="time" value={assign.startTime === '—' ? '' : assign.startTime} onChange={(e) => setAssign({ ...assign, startTime: e.target.value })} />
            </Field>
            <Field label="Notas" className="span-2">
              <textarea rows={2} value={assign.notes} onChange={(e) => setAssign({ ...assign, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {finish && (
        <Modal
          title={`Chegada da V${t.number}`}
          onClose={() => setFinish(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const b: any = { notes: finish.notes };
                  if (finish.odometer) b.odometer = Number(finish.odometer);
                  for (const k of ['fuelL', 'fuelCost', 'tolls', 'otherCosts']) if (finish[k]) b[k] = String(finish[k]).replace(',', '.');
                  await post(`/tms/trips/${t.id}/finish`, b);
                  setFinish(null);
                  refresh();
                }, 'Viagem concluída')
              }
            >
              Concluir viagem
            </button>
          }
        >
          <p className="muted small">As paragens ainda em aberto voltam a ficar pendentes para replanear.</p>
          <div className="form-grid">
            <Field label={`Conta-quilómetros (saída: ${t.startOdometer ?? '—'})`}>
              <input type="number" value={finish.odometer} onChange={(e) => setFinish({ ...finish, odometer: e.target.value })} />
            </Field>
            <Field label="Combustível (L / kWh)">
              <input value={finish.fuelL} onChange={(e) => setFinish({ ...finish, fuelL: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Custo do combustível (€)">
              <input value={finish.fuelCost} onChange={(e) => setFinish({ ...finish, fuelCost: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Portagens (€)">
              <input value={finish.tolls} onChange={(e) => setFinish({ ...finish, tolls: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Outros custos (€)">
              <input value={finish.otherCosts} onChange={(e) => setFinish({ ...finish, otherCosts: e.target.value })} inputMode="decimal" />
            </Field>
            <Field label="Notas" className="span-2">
              <textarea rows={2} value={finish.notes} onChange={(e) => setFinish({ ...finish, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {ev && (
        <Modal
          title="Registar ocorrência"
          onClose={() => setEv(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => run(async () => (await post(`/tms/trips/${t.id}/event`, ev), setEv(null), refresh()), 'Ocorrência registada')}
            >
              Registar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Tipo">
              <select value={ev.kind} onChange={(e) => setEv({ ...ev, kind: e.target.value })}>
                {[
                  ['NOTA', 'Nota'],
                  ['INCIDENCIA', 'Incidência'],
                  ['ATRASO', 'Atraso'],
                  ['DESVIO', 'Desvio'],
                  ['AVARIA', 'Avaria'],
                  ['PAUSA', 'Pausa'],
                ].map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notas" className="span-2">
              <textarea rows={3} value={ev.notes} onChange={(e) => setEv({ ...ev, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {add && (
        <Modal
          wide
          title={`Juntar ordens à V${t.number}`}
          onClose={() => setAdd(false)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !Object.values(sel).some(Boolean)}
              onClick={() =>
                run(async () => {
                  await post(`/tms/trips/${t.id}/orders`, { orderIds: Object.keys(sel).filter((k) => sel[k]) });
                  setSel({});
                  setAdd(false);
                  refresh();
                }, 'Ordens juntadas')
              }
            >
              Juntar
            </button>
          }
        >
          <DataTable
            rows={pend}
            noExport
            empty="Não há ordens pendentes."
            onRow={(o: any) => setSel({ ...sel, [o.id]: !sel[o.id] })}
            columns={[
              { h: '', r: (o: any) => <input type="checkbox" checked={!!sel[o.id]} readOnly />, w: 30 },
              { h: 'Nº', r: (o: any) => o.number },
              { h: 'Tipo', r: (o: any) => ORDER_KINDS[o.kind] },
              { h: 'Data', r: (o: any) => dd(o.date) },
              { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
              { h: 'Zona', r: (o: any) => o.zoneCode ?? '' },
              { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
            ]}
          />
        </Modal>
      )}
    </>
  );
}

/** Lista de viagens (rotas de hoje, saídas programadas, em execução, histórico) */
export function TripsList({ title, sub, params = {}, dated }: { title: string; sub?: string; params?: Record<string, string>; dated?: boolean }) {
  const [date, setDate] = useState(today());
  const { data } = useTms<any[]>('/tms/trips', dated ? { ...params, date } : params);
  return (
    <>
      <PageHead title={title} sub={sub} />
      {dated && <DateBar date={date} setDate={setDate} />}
      <TripsTable rows={data} />
    </>
  );
}

/** Atribuição de viaturas e motoristas às viagens do dia */
export function Assignments({ mode }: { mode: 'vehicle' | 'driver' }) {
  const [date, setDate] = useState(today());
  const { data } = useTms<any[]>('/tms/trips', { date });
  const { data: av } = useTms('/tms/fleet/availability', { date });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const save = (t: any, body: any) => run(async () => (await put(`/tms/trips/${t.id}`, body), refresh()), 'Atribuição guardada');
  const pool: any[] = (mode === 'vehicle' ? av?.vehicles : av?.drivers) ?? [];
  return (
    <>
      <PageHead
        title={mode === 'vehicle' ? '🚛 Atribuição de viaturas' : '🧑‍✈️ Atribuição de motoristas'}
        sub={
          mode === 'vehicle'
            ? 'Escolha a viatura de cada viagem. A capacidade e a disponibilidade são verificadas.'
            : 'Escolha o motorista de cada viagem, conforme o horário e a disponibilidade'
        }
      />
      <DateBar date={date} setDate={setDate} />
      <DataTable
        rows={data?.filter((t) => t.status !== 'ANULADA')}
        empty="Sem viagens neste dia."
        noExport
        columns={[
          { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
          { h: 'Estado', r: (t: any) => <TSt s={t.status} /> },
          { h: 'Zona', r: (t: any) => t.zoneName ?? '—' },
          { h: 'Paragens', r: (t: any) => t.stops, num: true },
          { h: 'Peso', r: (t: any) => kgf(t.weightKg), num: true },
          {
            h: mode === 'vehicle' ? 'Viatura' : 'Motorista',
            r: (t: any) => (
              <select
                disabled={busy || !['PLANEADA', 'ATRIBUIDA', 'CARREGADA'].includes(t.status)}
                value={(mode === 'vehicle' ? t.vehicleId : t.driverId) ?? ''}
                onChange={(e) => save(t, mode === 'vehicle' ? { vehicleId: e.target.value || null } : { driverId: e.target.value || null })}
              >
                <option value="">— por atribuir</option>
                {pool.map((p) => (
                  <option key={p.id} value={p.id}>
                    {mode === 'vehicle' ? `${p.plate} · ${p.payloadKg} kg` : p.name}
                    {p.status !== 'DISPONIVEL' ? ` (${p.status.toLowerCase()})` : ''}
                    {p.trips?.length ? ` · ${p.trips.length} viagem(ns)` : ''}
                  </option>
                ))}
              </select>
            ),
          },
          { h: 'Carga', r: (t: any) => <PctBar value={t.loadPct} warn={95} bad={101} />, w: 120 },
        ]}
      />
    </>
  );
}

/** Replaneamento / distribuição dinâmica: passar ordens entre viagens */
export function Replan({ title = '🔀 Replaneamento', sub }: { title?: string; sub?: string }) {
  const [date, setDate] = useState(today());
  const { data: trips } = useTms<any[]>('/tms/trips', { date });
  const open = (trips ?? []).filter((t) => ['PLANEADA', 'ATRIBUIDA', 'CARREGADA', 'EXECUCAO'].includes(t.status));
  const { data: orders } = useTms<any[]>('/tms/orders', { open: '1', from: date, to: date });
  const { data: late } = useTms<any[]>('/tms/orders', { status: 'PENDENTE', to: date });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const all = [...(orders ?? []), ...(late ?? []).filter((o) => !(orders ?? []).some((x) => x.id === o.id))];
  return (
    <>
      <PageHead title={title} sub={sub ?? 'Mude ordens de viagem, mesmo com as viaturas na estrada (as ETA são recalculadas)'} />
      <DateBar date={date} setDate={setDate} />
      <DataTable
        rows={orders && late ? all : undefined}
        empty="Sem ordens em aberto neste dia."
        noExport
        columns={[
          { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Zona', r: (o: any) => o.zoneCode ?? '—' },
          { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
          {
            h: 'Viagem',
            r: (o: any) => (
              <select
                disabled={busy}
                value={o.tripId ?? ''}
                onChange={(e) => run(async () => (await post('/tms/trips/move', { orderId: o.id, toTripId: e.target.value || null }), refresh()), 'Ordem mudada de viagem')}
              >
                <option value="">— sem viagem (pendente)</option>
                {open.map((t) => (
                  <option key={t.id} value={t.id}>
                    V{t.number} · {t.plate ?? t.carrierName ?? 'sem viatura'} · {t.zoneName ?? ''} ({t.status.toLowerCase()})
                  </option>
                ))}
              </select>
            ),
          },
        ]}
      />
    </>
  );
}

/** Conferência de carga (todas as viagens do dia por conferir) */
export function LoadConference() {
  return <LoadPlanning title="✅ Conferência de carga" sub="Confira, paragem a paragem, o que entra em cada viatura antes da saída" />;
}

/** Distribuição por viatura (peso/volume/paletes) */
export function LoadByVehicle() {
  return <LoadPlanning title="🚛 Distribuição por viatura" sub="Quanto leva cada viatura do dia face à sua capacidade de peso, volume e paletes" />;
}

/** Exporta para uso noutras páginas */
export { PlanResult };
