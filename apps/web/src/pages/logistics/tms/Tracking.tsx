import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataTable, Field, Loading, PageHead, useAction } from '../../../components/ui';
import { post } from '../../../lib/api';
import { today } from '../../../lib/format';
import { Bar } from '../common';
import { LiveTrips } from './Dashboard';
import { OrdersList } from './Orders';
import { dhm, hhmm, INCIDENTS, KIND_ICON, kgf, MiniMap, minf, ORDER_KINDS, Section, TripLink, TSt, tLabel, useTms, useTmsRefresh } from './common';

/** GPS: viaturas no mapa */
export function GpsTracking() {
  const { data } = useTms<any[]>('/tms/trips/live');
  const [geo, setGeo] = useState('');
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const [tripId, setTripId] = useState('');
  const sendHere = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) =>
        run(async () => {
          const r = await post<any>(`/tms/trips/${tripId}/position`, {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            speedKmh: p.coords.speed ? Math.round(p.coords.speed * 3.6) : undefined,
          });
          refresh();
          setGeo(r.events?.length ? r.events.map((e: any) => e.kind).join(', ') : 'Posição enviada');
        }),
      (e) => setGeo(`Sem localização: ${e.message}`),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  return (
    <>
      <PageHead
        title="🛰️ Localização GPS"
        sub="Última posição de cada viatura em rota. A posição chega pelo telemóvel/iPad do motorista (ePOD) ou por integração com o GPS da frota."
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <MiniMap
            height={440}
            points={data
              .filter((t) => t.lastLat)
              .map((t) => ({ lat: t.lastLat, lng: t.lastLng, label: `${t.plate ?? `V${t.number}`} ${hhmm(t.lastPositionAt)}`, color: t.late ? '#c62828' : '#257de0', big: true }))}
          />
          <Bar>
            <Field label="Enviar a posição deste aparelho para a viagem">
              <select value={tripId} onChange={(e) => setTripId(e.target.value)}>
                <option value="">—</option>
                {data
                  .filter((t) => t.status === 'EXECUCAO')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      V{t.number} · {t.plate}
                    </option>
                  ))}
              </select>
            </Field>
            <button className="btn" disabled={busy || !tripId} onClick={sendHere} style={{ alignSelf: 'flex-end' }}>
              📍 Enviar posição
            </button>
            {geo && (
              <span className="muted small" style={{ alignSelf: 'center' }}>
                {geo}
              </span>
            )}
          </Bar>
          <LiveTrips rows={data} />
        </>
      )}
    </>
  );
}

/** Estado das entregas do dia */
export function DeliveryStatus() {
  const [date, setDate] = useState(today());
  const nav = useNavigate();
  const { data } = useTms<any[]>('/tms/orders', { from: date, to: date });
  const count = (s: string[]) => (data ?? []).filter((o) => s.includes(o.status)).length;
  return (
    <>
      <PageHead title="📦 Estado das entregas" sub="Todas as ordens do dia e em que ponto estão" />
      <Bar>
        <Field label="Dia">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <span className="muted" style={{ alignSelf: 'center' }}>
          ⏳ {count(['PENDENTE', 'PLANEADA', 'ATRIBUIDA'])} por sair · 🚚 {count(['EXECUCAO'])} em trânsito · ✅ {count(['ENTREGUE'])} entregues · ⚠️{' '}
          {count(['PARCIAL', 'RECUSADA', 'FALHADA'])} com problemas
        </span>
      </Bar>
      <DataTable
        rows={data}
        exportTitle="Estado das entregas"
        empty="Sem ordens neste dia."
        onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
        columns={[
          { h: 'Ordem', r: (o: any) => `${KIND_ICON[o.kind] ?? ''} ${o.number}` },
          { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Viagem', r: (o: any) => (o.carrierName ? `🤝 ${o.carrierName}` : <TripLink id={o.tripId} number={o.tripNumber} />) },
          { h: 'Paragem', r: (o: any) => o.seq || '—', num: true },
          { h: 'ETA', r: (o: any) => hhmm(o.eta) },
          { h: 'Entregue', r: (o: any) => hhmm(o.deliveredAt) },
          { h: 'Recebido por', r: (o: any) => o.receivedBy || '' },
          { h: 'ePOD', r: (o: any) => `${o.hasSignature ? '✍️' : ''}${o.hasPhoto ? '📷' : ''}` },
        ]}
      />
    </>
  );
}

/** ETA e previsão de atrasos */
export function EtaPage() {
  const { data } = useTms<any[]>('/tms/intel/ai/delays');
  const nav = useNavigate();
  return (
    <>
      <PageHead title="⏰ ETA — hora prevista de chegada" sub="ETA de cada paragem por fazer, recalculada com a posição e o histórico de atrasos do cliente e da zona" />
      <DataTable
        rows={data}
        exportTitle="ETA"
        empty="Sem paragens por fazer."
        onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
        columns={[
          { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Viagem', r: (o: any) => <TripLink id={o.tripId} number={o.tripNumber} /> },
          { h: 'Paragem', r: (o: any) => o.seq, num: true },
          { h: 'ETA', r: (o: any) => dhm(o.eta) },
          { h: 'Janela até', r: (o: any) => o.windowEnd || '—' },
          { h: 'Atraso esperado', r: (o: any) => (o.expectedDelayMin ? minf(o.expectedDelayMin) : '—'), num: true },
          {
            h: 'Risco de atraso',
            r: (o: any) => <span className={`badge ${o.risk >= 60 ? 'red' : o.risk >= 30 ? 'orange' : 'green'}`}>{o.risk}%</span>,
            num: true,
          },
          { h: 'Risco de falha', r: (o: any) => `${o.failRisk}%`, num: true },
        ]}
      />
    </>
  );
}

/** Histórico de percursos */
export function PathHistory() {
  const [date, setDate] = useState(today());
  const { data: trips } = useTms<any[]>('/tms/trips', { date });
  const [tripId, setTripId] = useState('');
  const id = tripId || trips?.[0]?.id;
  const { data: t } = useTms(`/tms/trips/${id}`, {}, !!id);
  const gps = ((t?.events ?? []) as any[]).filter((e) => e.lat).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return (
    <>
      <PageHead title="🧭 Histórico de percursos" sub="Percurso planeado (tracejado) e posições recebidas de cada viagem" />
      <Bar>
        <Field label="Dia">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Viagem">
          <select value={id ?? ''} onChange={(e) => setTripId(e.target.value)}>
            {(trips ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                V{x.number} · {x.plate ?? x.carrierName ?? '—'} · {tLabel(x.status).toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
      </Bar>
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
            paths={[
              { pts: (t.path as any[]).map((p) => [p.lat, p.lng] as [number, number]) },
              ...(gps.length > 1 ? [{ pts: gps.map((e) => [e.lat, e.lng] as [number, number]), color: '#257de0' }] : []),
            ]}
            points={[
              ...(t.path as any[]).map((p, i) => ({ lat: p.lat, lng: p.lng, label: i === 0 ? '🏠' : String(i), color: i === 0 ? '#333' : undefined })),
              ...gps.map((e) => ({ lat: e.lat, lng: e.lng, color: '#257de0' })),
            ]}
          />
          <DataTable
            rows={t.events}
            noExport
            empty="Sem eventos."
            columns={[
              { h: 'Quando', r: (e: any) => dhm(e.at) },
              { h: 'Evento', r: (e: any) => e.kind },
              { h: 'Posição', r: (e: any) => (e.lat ? `${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}` : '') },
              { h: 'Vel.', r: (e: any) => (e.speedKmh ? `${e.speedKmh} km/h` : ''), num: true },
              { h: 'Notas', r: (e: any) => e.notes },
            ]}
          />
        </div>
      )}
    </>
  );
}

/** Geofencing: chegadas e saídas automáticas dos clientes */
export function Geofencing() {
  const { data: s } = useTms('/tms/settings');
  const { data } = useTms('/tms/intel/ops');
  const geo = ((data?.events ?? []) as any[]).filter((e) => ['CHEGADA', 'GEOFENCE_IN', 'DESVIO'].includes(e.kind));
  return (
    <>
      <PageHead
        title="📍 Geofencing"
        sub={`Quando a viatura entra num raio de ${s?.rules.geofenceRadiusM ?? 250} m da próxima paragem, a chegada fica registada sozinha e o cliente pode ser avisado. Fora do percurso, gera um alerta de desvio.`}
      />
      <Section title="Últimos eventos">
        <DataTable
          rows={data ? geo : undefined}
          empty="Sem eventos de geofencing recentes. Aparecem quando as viaturas enviam a posição."
          exportTitle="Geofencing"
          columns={[
            { h: 'Quando', r: (e: any) => dhm(e.at) },
            { h: 'Evento', r: (e: any) => e.kind },
            { h: 'Viagem', r: (e: any) => (e.tripNumber ? `V${e.tripNumber}` : '—') },
            { h: 'Ordem', r: (e: any) => e.orderNumber ?? '—' },
            { h: 'Notas', r: (e: any) => e.notes },
          ]}
        />
      </Section>
      <p className="muted small">O raio muda-se em Configurações TMS › Regras de transporte.</p>
    </>
  );
}

/** Alertas de desvios e atrasos */
export function Deviations() {
  const { data } = useTms('/tms/trips/deviations', { from: new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10), to: today() });
  const nav = useNavigate();
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🚨 Alertas de desvios e atrasos" sub="Entregas atrasadas face à ETA e desvios, falhas e ocorrências dos últimos 7 dias" />
      <Section title="⏰ Atrasadas agora">
        <DataTable
          rows={data.late}
          empty="Nenhuma entrega atrasada. 👍"
          noExport
          onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
          columns={[
            { h: 'Ordem', r: (o: any) => <strong>{o.number}</strong> },
            { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
            { h: 'Viagem', r: (o: any) => <TripLink id={o.tripId} number={o.tripNumber} /> },
            { h: 'Viatura', r: (o: any) => o.plate ?? '—' },
            { h: 'ETA', r: (o: any) => dhm(o.eta) },
            { h: 'Janela até', r: (o: any) => o.windowEnd || '—' },
            { h: 'Atraso', r: (o: any) => <span className="neg">{minf(o.delayMin)}</span>, num: true },
          ]}
        />
      </Section>
      <Section title="⚠️ Desvios e ocorrências">
        <DataTable
          rows={data.events}
          empty="Sem desvios."
          exportTitle="Desvios e ocorrências"
          columns={[
            { h: 'Quando', r: (e: any) => dhm(e.at) },
            { h: 'Evento', r: (e: any) => e.kind },
            { h: 'Viagem', r: (e: any) => <TripLink id={e.tripId} number={e.tripNumber} /> },
            { h: 'Viatura', r: (e: any) => e.plate ?? '—' },
            { h: 'Ordem', r: (e: any) => e.orderNumber ?? '—' },
            { h: 'Notas', r: (e: any) => e.notes },
          ]}
        />
      </Section>
    </>
  );
}

// ───────────── ePOD ─────────────

/** Quadro de assinatura com o dedo ou caneta (iPad) */
function SignaturePad({ onChange }: { onChange: (dataUrl: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1b1f14';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
  }, []);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = ref.current!.getContext('2d')!;
    const [x, y] = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const moveP = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current!.getContext('2d')!;
    const [x, y] = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    dirty.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (dirty.current) onChange(ref.current!.toDataURL('image/png'));
  };
  const clear = () => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.restore();
    dirty.current = false;
    onChange('');
  };
  return (
    <div>
      <canvas
        ref={ref}
        onPointerDown={down}
        onPointerMove={moveP}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
        style={{ width: '100%', height: 180, border: '1px dashed var(--line)', borderRadius: 8, touchAction: 'none', background: '#fff', display: 'block' }}
      />
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
        <span className="muted small">Assine com o dedo ou a caneta</span>
        <button className="btn small ghost" type="button" onClick={clear}>
          Limpar
        </button>
      </div>
    </div>
  );
}

/** Fotografia reduzida para ~1280 px (JPEG), para não pesar no envio */
function readPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = reject;
    img.src = url;
  });
}

const STATUS_BTNS: Array<[string, string, string]> = [
  ['ENTREGUE', '✅ Entregue', 'primary'],
  ['PARCIAL', '🟠 Parcial', ''],
  ['RECUSADA', '⛔ Recusada', ''],
  ['FALHADA', '❌ Não entregue', ''],
];

/** ePOD: ecrã do motorista para registar cada entrega (iPad / telemóvel) */
export function EPod() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const { data: trips } = useTms<any[]>('/tms/trips', { date: today() });
  const { data: running } = useTms<any[]>('/tms/trips', { status: 'EXECUCAO' });
  const pool = [...(running ?? []), ...(trips ?? []).filter((t) => !(running ?? []).some((r) => r.id === t.id) && ['ATRIBUIDA', 'CARREGADA', 'EXECUCAO'].includes(t.status))];
  const tripId = sp.get('trip') || pool[0]?.id;
  const { data: t } = useTms(`/tms/trips/${tripId}`, {}, !!tripId);
  const { data: s } = useTms('/tms/settings');
  const orderId = sp.get('order');
  const stop = t?.stops?.find((x: any) => x.id === orderId);
  const [f, setF] = useState<any>({
    status: 'ENTREGUE',
    receivedBy: '',
    signature: '',
    photo: '',
    deliveredQtyPct: 100,
    incident: '',
    incidentNotes: '',
    returnPallets: 0,
    returnPackages: 0,
    reattempt: true,
  });
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  useEffect(() => {
    if (!orderId) return;
    setF({
      status: 'ENTREGUE',
      receivedBy: '',
      signature: '',
      photo: '',
      deliveredQtyPct: 100,
      incident: '',
      incidentNotes: '',
      returnPallets: 0,
      returnPackages: 0,
      reattempt: true,
    });
    navigator.geolocation?.getCurrentPosition(
      (p) => setGeo({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => setGeo(null),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, [orderId]);
  const open = (o: any) => ['PLANEADA', 'ATRIBUIDA', 'EXECUCAO', 'PENDENTE'].includes(o.status);
  const sigRequired = s?.automations.podSignatureRequired && ['ENTREGUE', 'PARCIAL'].includes(f.status);
  const photoRequired = s?.automations.podPhotoRequired && ['ENTREGUE', 'PARCIAL'].includes(f.status);
  const canSave = !busy && (!sigRequired || f.signature) && (!photoRequired || f.photo) && (f.status === 'ENTREGUE' || f.status === 'PARCIAL' ? true : !!f.incident);
  const save = () =>
    run(async () => {
      await post(`/tms/orders/${stop.id}/pod`, {
        status: f.status,
        receivedBy: f.receivedBy || undefined,
        signature: f.signature || undefined,
        photo: f.photo || undefined,
        deliveredQtyPct: f.status === 'PARCIAL' ? Number(f.deliveredQtyPct) : undefined,
        incident: f.incident || undefined,
        incidentNotes: f.incidentNotes || undefined,
        returnPallets: Number(f.returnPallets) || 0,
        returnPackages: Number(f.returnPackages) || 0,
        lat: geo?.lat,
        lng: geo?.lng,
        reattempt: f.status === 'FALHADA' ? !!f.reattempt : undefined,
      });
      refresh();
      setSp({ trip: tripId! });
    }, 'Entrega registada');
  return (
    <>
      <PageHead title="✍️ ePOD — comprovativo de entrega" sub="No iPad ou telemóvel do motorista: assinatura, fotografia, localização, entregas parciais, recusas e incidências" />
      <Bar>
        <Field label="Viagem">
          <select value={tripId ?? ''} onChange={(e) => setSp({ trip: e.target.value })}>
            {pool.map((x) => (
              <option key={x.id} value={x.id}>
                V{x.number} · {x.plate ?? x.carrierName ?? '—'} · {x.driverName ?? ''} ({tLabel(x.status).toLowerCase()})
              </option>
            ))}
          </select>
        </Field>
        {t && ['ATRIBUIDA', 'CARREGADA', 'PLANEADA'].includes(t.status) && (
          <button
            className="btn primary"
            style={{ alignSelf: 'flex-end' }}
            disabled={busy}
            onClick={() => run(async () => (await post(`/tms/trips/${t.id}/start`, {}), refresh()), 'Boa viagem!')}
          >
            ▶ Iniciar viagem
          </button>
        )}
      </Bar>
      {!pool.length && trips && running ? (
        <div className="muted">Não há viagens de hoje atribuídas ou em curso.</div>
      ) : !t ? (
        <Loading />
      ) : !stop ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {(t.stops as any[]).map((o) => (
            <button
              key={o.id}
              className="card"
              style={{ textAlign: 'left', cursor: open(o) ? 'pointer' : 'default', opacity: open(o) ? 1 : 0.6, border: '1px solid var(--line)', padding: 14 }}
              onClick={() => open(o) && setSp({ trip: t.id, order: o.id })}
            >
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>
                  {o.seq}. {KIND_ICON[o.kind]} {['RECOLHA', 'DEVOLUCAO', 'EMBALAGENS'].includes(o.kind) ? o.originName : o.destName}
                </strong>
                <TSt s={o.status} />
              </div>
              <div className="muted small">
                {['RECOLHA', 'DEVOLUCAO', 'EMBALAGENS'].includes(o.kind) ? o.originCity : [o.destAddress, o.destPostalCode, o.destCity].filter(Boolean).join(', ')} · ETA{' '}
                {hhmm(o.eta)}
                {o.windowStart ? ` · janela ${o.windowStart}–${o.windowEnd}` : ''} · {kgf(o.weightKg)} · {o.packages} vol.
              </div>
            </button>
          ))}
          <button className="btn" onClick={() => nav(`/logistica/tms/viagens/${t.id}`)}>
            Ver a viagem completa
          </button>
        </div>
      ) : (
        <div className="card" style={{ maxWidth: 720 }}>
          <button className="btn small ghost" onClick={() => setSp({ trip: t.id })}>
            ← Paragens
          </button>
          <h2 style={{ margin: '8px 0' }}>
            {KIND_ICON[stop.kind]} {stop.destName}
          </h2>
          <p className="muted">
            {ORDER_KINDS[stop.kind]} · Ordem {stop.number} {stop.documentNumber && `· ${stop.documentNumber}`}
            <br />
            {[stop.destAddress, stop.destPostalCode, stop.destCity].filter(Boolean).join(', ')}
            {stop.phone && (
              <>
                {' '}
                · 📞 <a href={`tel:${stop.phone}`}>{stop.phone}</a>
              </>
            )}
          </p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
            {STATUS_BTNS.map(([k, l]) => (
              <button
                key={k}
                className={`btn ${f.status === k ? 'primary' : ''}`}
                style={{ minHeight: 48, flex: '1 1 140px' }}
                onClick={() => setF({ ...f, status: k, incident: k === 'RECUSADA' ? 'RECUSA' : k === 'FALHADA' ? 'AUSENTE' : f.incident })}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="form-grid">
            {['ENTREGUE', 'PARCIAL'].includes(f.status) && (
              <Field label="Recebido por">
                <input value={f.receivedBy} onChange={(e) => setF({ ...f, receivedBy: e.target.value })} placeholder="Nome de quem recebe" />
              </Field>
            )}
            {f.status === 'PARCIAL' && (
              <Field label={`Entregue: ${f.deliveredQtyPct}%`}>
                <input type="range" min={0} max={100} step={5} value={f.deliveredQtyPct} onChange={(e) => setF({ ...f, deliveredQtyPct: Number(e.target.value) })} />
              </Field>
            )}
            <Field label={f.status === 'ENTREGUE' ? 'Incidência (opcional)' : 'Motivo'}>
              <select value={f.incident} onChange={(e) => setF({ ...f, incident: e.target.value })}>
                <option value="">—</option>
                {Object.entries(INCIDENTS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            {(f.incident || f.status !== 'ENTREGUE') && (
              <Field label="Notas da incidência / danos">
                <input value={f.incidentNotes} onChange={(e) => setF({ ...f, incidentNotes: e.target.value })} />
              </Field>
            )}
            <Field label="Paletes recolhidas">
              <input type="number" min={0} value={f.returnPallets} onChange={(e) => setF({ ...f, returnPallets: e.target.value })} />
            </Field>
            <Field label="Vasilhame / volumes recolhidos">
              <input type="number" min={0} value={f.returnPackages} onChange={(e) => setF({ ...f, returnPackages: e.target.value })} />
            </Field>
            {f.status === 'FALHADA' && (
              <label className="check">
                <input type="checkbox" checked={f.reattempt} onChange={(e) => setF({ ...f, reattempt: e.target.checked })} /> Criar reentrega no próximo dia útil
              </label>
            )}
          </div>
          {['ENTREGUE', 'PARCIAL'].includes(f.status) && (
            <>
              <h4>Assinatura {sigRequired && <span className="neg">*</span>}</h4>
              <SignaturePad onChange={(v) => setF((x: any) => ({ ...x, signature: v }))} />
            </>
          )}
          <h4>Fotografia {photoRequired && <span className="neg">*</span>}</h4>
          <label className="btn" style={{ display: 'inline-block' }}>
            📷 {f.photo ? 'Mudar fotografia' : 'Tirar fotografia'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) setF({ ...f, photo: await readPhoto(file) });
              }}
            />
          </label>
          {f.photo && <img src={f.photo} alt="Fotografia" style={{ display: 'block', maxWidth: '100%', maxHeight: 240, marginTop: 8, borderRadius: 6 }} />}
          <p className="muted small mt">
            {geo ? `📍 Localização: ${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}` : '📍 Sem localização (autorize a localização no Safari para a gravar com a entrega)'}
          </p>
          <button className="btn primary" style={{ width: '100%', minHeight: 52, fontSize: 18 }} disabled={!canSave} onClick={save}>
            Confirmar
          </button>
          {sigRequired && !f.signature && <p className="muted small">Falta a assinatura.</p>}
          {f.status !== 'ENTREGUE' && f.status !== 'PARCIAL' && !f.incident && <p className="muted small">Indique o motivo.</p>}
        </div>
      )}
    </>
  );
}

/** Lista de comprovativos (todos, parciais, recusadas, incidências) */
export function Proofs({ title, sub, params }: { title: string; sub: string; params: Record<string, string> }) {
  return <OrdersList title={title} sub={sub} params={params} extra={(o: any) => `${o.hasSignature ? '✍️' : ''}${o.hasPhoto ? '📷' : ''} ${o.receivedBy ?? ''}`} />;
}
