import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, put } from '../lib/api';
import { dmy, eur, today } from '../lib/format';
import { Badge, DataTable, Field, Loading, PageHead, PrintPdf, useAction } from '../components/ui';

const ROUTE_STATUS: Record<string, [string, string]> = {
  OPEN: ['Em aberto', 'orange'],
  DONE: ['Concluído', 'green'],
  CANCELLED: ['Anulado', 'red'],
};
const STOP_STATUS: Record<string, [string, string]> = {
  PENDING: ['Por entregar', 'orange'],
  DELIVERED: ['Entregue', 'green'],
  FAILED: ['Não entregue', 'red'],
};
const BY: Record<string, string> = {
  GOOGLE: '🗺️ Rota otimizada pelo Google Maps',
  POSTAL: '📍 Rota aproximada (pelas localidades)',
  MANUAL: '✋ Ordem definida à mão',
};

type Stop = {
  id: string;
  seq: number;
  documentId: string;
  address: string;
  postalCode: string;
  city: string;
  status: string;
  notes: string;
  fullNumber: string;
  customerName: string;
  grossTotal: string;
  openAmount: string;
  paymentStatus: string;
  phone: string | null;
};
const addr = (s: { address: string; postalCode: string; city: string }) => [s.address, [s.postalCode, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/**
 * Ligações do Google Maps com a rota pela ordem do mapa (sem chave). O Google aceita até 9 paragens
 * intermédias por ligação: rotas maiores dividem-se em troços.
 */
function mapsLinks(origin: string, places: string[], roundTrip: boolean) {
  const all = [...places, ...(roundTrip && origin ? [origin] : [])];
  const links: string[] = [];
  let from = origin;
  for (let i = 0; i < all.length; i += 10) {
    const chunk = all.slice(i, i + 10);
    const dest = chunk[chunk.length - 1];
    const mids = chunk.slice(0, -1);
    const u = new URL('https://www.google.com/maps/dir/');
    u.searchParams.set('api', '1');
    if (from) u.searchParams.set('origin', from);
    u.searchParams.set('destination', dest);
    if (mids.length) u.searchParams.set('waypoints', mids.join('|'));
    u.searchParams.set('travelmode', 'driving');
    links.push(u.toString());
    from = dest;
  }
  return links;
}

/** Mapas de entregas: lista e criação a partir das listas de picking concluídas */
export function DeliveryRoutes() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [date, setDate] = useState(today());
  const { data: pickings } = useQuery({ queryKey: ['route-pickings'], queryFn: () => get<any[]>('/delivery-routes/pickings') });
  const { data: routes } = useQuery({ queryKey: ['delivery-routes'], queryFn: () => get<any[]>('/delivery-routes') });
  const free = (pickings ?? []).filter((p) => !p.routeId);
  const toggle = (id: string) => setSel((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));
  const chosen = free.filter((p) => sel.has(p.id));
  const create = () =>
    run(async () => {
      const r = await post<any>('/delivery-routes', { pickingIds: [...sel], date });
      qc.invalidateQueries();
      nav(`/logistica/mapas/${r.id}`);
    });
  return (
    <>
      <PageHead title="Mapas de entregas" sub="Junte uma ou mais listas de picking já preparadas e faturadas num mapa, ordenado pela rota de entrega." />
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
          <h3 style={{ margin: 0 }}>Pickings preparados</h3>
          <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
            <Field label="Data da entrega">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <button className="btn primary" disabled={busy || !sel.size} onClick={create}>
              🗺️ Criar mapa de entregas{sel.size ? ` (${sel.size} picking${sel.size > 1 ? 's' : ''})` : ''}
            </button>
          </div>
        </div>
        <p className="muted small">Só aparecem as listas de picking concluídas. As faturas (ou guias) emitidas a partir delas são as paragens do mapa.</p>
        {!pickings ? (
          <Loading />
        ) : (
          <DataTable
            noExport
            rows={pickings}
            empty="Ainda não há listas de picking concluídas"
            rowClass={(p) => (p.routeId ? 'muted' : sel.has(p.id) ? 'selected' : '')}
            onRow={(p) => (p.routeId ? nav(`/logistica/mapas/${p.routeId}`) : p.invoices ? toggle(p.id) : undefined)}
            columns={[
              {
                h: '',
                w: 36,
                r: (p) =>
                  p.routeId ? null : (
                    <input
                      type="checkbox"
                      aria-label={`Picking ${p.number}`}
                      disabled={!p.invoices}
                      checked={sel.has(p.id)}
                      onChange={() => toggle(p.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  ),
              },
              { h: 'Picking', r: (p) => <strong>n.º {p.number}</strong> },
              { h: 'Concluído', r: (p) => dmy(p.completedAt?.slice(0, 10)) },
              { h: 'Viatura', r: (p) => p.vehiclePlate ?? '—' },
              { h: 'Clientes', r: (p) => <span className="small">{p.customers.join(', ') || <span className="muted">por faturar</span>}</span> },
              { h: 'Faturas', num: true, r: (p) => p.invoices },
              { h: 'Valor', num: true, r: (p) => eur(p.total) },
              {
                h: 'Mapa',
                r: (p) =>
                  p.routeId ? (
                    <Badge color="blue" label={`Mapa n.º ${p.routeNumber}`} />
                  ) : p.invoices ? (
                    <span className="muted small">livre</span>
                  ) : (
                    <span className="muted small">sem faturas</span>
                  ),
              },
            ]}
          />
        )}
        {chosen.length > 0 && (
          <div className="muted small mt">
            Selecionados: {chosen.reduce((s, p) => s + p.invoices, 0)} faturas · {eur(chosen.reduce((s, p) => s + Number(p.total), 0))}
          </div>
        )}
        {free.length === 0 && pickings && pickings.length > 0 && <div className="muted small mt">Todos os pickings concluídos já estão em mapas.</div>}
      </div>

      <h3 className="mt">Mapas</h3>
      <DataTable
        rows={routes}
        empty="Ainda não há mapas de entregas"
        onRow={(r) => nav(`/logistica/mapas/${r.id}`)}
        columns={[
          { h: 'Mapa', r: (r) => <strong>n.º {r.number}</strong> },
          { h: 'Data', r: (r) => dmy(r.date) },
          { h: 'Picking', r: (r) => r.pickings },
          { h: 'Viatura', r: (r) => [r.vehiclePlate, r.driver].filter(Boolean).join(' · ') || '—' },
          { h: 'Entregas', num: true, r: (r) => `${r.delivered}/${r.stops}` },
          { h: 'Valor', num: true, r: (r) => eur(r.total) },
          {
            h: 'Rota',
            r: (r) => (r.distanceKm ? `${Number(r.distanceKm).toLocaleString('pt-PT')} km · ${r.durationMin} min` : <span className="muted small">{BY[r.optimizedBy] ?? ''}</span>),
          },
          { h: 'Estado', r: (r) => <Badge color={ROUTE_STATUS[r.status]?.[1]} label={ROUTE_STATUS[r.status]?.[0] ?? r.status} /> },
        ]}
      />
    </>
  );
}

/** Um mapa de entregas: paragens pela ordem da rota, otimização, Google Maps, impressão e registo das entregas */
export function DeliveryRouteView() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [warning, setWarning] = useState('');
  const [roundTrip, setRoundTrip] = useState(true);
  const [adding, setAdding] = useState(false);
  const key = ['delivery-route', id];
  const { data: r } = useQuery({ queryKey: key, queryFn: () => get<any>(`/delivery-routes/${id}`) });
  const { data: pickings } = useQuery({ queryKey: ['route-pickings'], queryFn: () => get<any[]>('/delivery-routes/pickings'), enabled: adding });
  const { data: vehicles = [] } = useQuery({ queryKey: ['vehicles'], queryFn: () => get<any[]>('/vehicles') });
  if (!r) return <Loading />;
  const open = r.status === 'OPEN';
  const set = (data: any) => {
    qc.setQueryData(key, data);
    qc.invalidateQueries({ queryKey: ['delivery-routes'] });
    qc.invalidateQueries({ queryKey: ['route-pickings'] });
  };
  const act = (fn: () => Promise<any>, ok?: string) =>
    run(async () => {
      const d = await fn();
      setWarning(d?.warning ?? '');
      set(d);
    }, ok);
  const stops: Stop[] = r.stops;
  // paragens = moradas diferentes (várias faturas para o mesmo sítio contam como uma)
  const places: string[] = [];
  const placeNo = new Map<string, number>();
  for (const s of stops) {
    const a = addr(s);
    const k = a.toLowerCase();
    if (a && !placeNo.has(k)) {
      places.push(a);
      placeNo.set(k, places.length);
    }
  }
  const links = mapsLinks(r.origin, places, roundTrip);
  const move = (i: number, d: number) => {
    const ids = stops.map((s) => s.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    act(() => put(`/delivery-routes/${id}/order`, { stopIds: ids }));
  };
  const toCollect = stops.filter((s) => s.paymentStatus !== 'PAGO').reduce((a, s) => a + Number(s.openAmount), 0);
  const delivered = stops.filter((s) => s.status === 'DELIVERED').length;
  const free = (pickings ?? []).filter((p) => !p.routeId && p.invoices);

  return (
    <>
      <PageHead title={`Mapa de entregas n.º ${r.number}`} sub={`${dmy(r.date)} · Picking ${r.pickings.map((p: any) => `n.º ${p.number}`).join(', ')}`}>
        <Badge color={ROUTE_STATUS[r.status]?.[1]} label={ROUTE_STATUS[r.status]?.[0]} />
        <PrintPdf path={`/delivery-routes/${id}/pdf`} fileName={`mapa_entregas_${r.number}.pdf`} />
        {open && (
          <button className="btn" disabled={busy} onClick={() => act(() => post(`/delivery-routes/${id}/done`), 'Mapa concluído')}>
            ✓ Concluir
          </button>
        )}
        {r.status === 'DONE' && (
          <button className="btn" disabled={busy} onClick={() => act(() => post(`/delivery-routes/${id}/reopen`))}>
            Reabrir
          </button>
        )}
        {open && (
          <button
            className="btn danger"
            disabled={busy}
            onClick={() => window.confirm('Anular este mapa? Os pickings ficam livres para outro mapa.') && act(() => post(`/delivery-routes/${id}/cancel`))}
          >
            Anular
          </button>
        )}
      </PageHead>

      <div className="kpi-grid mt">
        <div className="kpi">
          <div className="label">Paragens</div>
          <div className="value">{places.length}</div>
          <div className="muted small">{stops.length} documentos</div>
        </div>
        <div className="kpi">
          <div className="label">Valor total</div>
          <div className="value">{eur(r.total)}</div>
          <div className="muted small">a receber {eur(toCollect)}</div>
        </div>
        <div className="kpi">
          <div className="label">Entregues</div>
          <div className="value">
            {delivered}/{stops.length}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Rota</div>
          <div className="value">{r.distanceKm ? `${Number(r.distanceKm).toLocaleString('pt-PT')} km` : '—'}</div>
          <div className="muted small">
            {r.durationMin ? `~${Math.floor(r.durationMin / 60)}h${String(r.durationMin % 60).padStart(2, '0')} de condução` : (BY[r.optimizedBy] ?? '')}
          </div>
        </div>
      </div>

      <div className="card mt">
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <Field label={`Ponto de partida${r.warehouseName ? ` · ${r.warehouseName}` : ''}`}>
            <input value={r.origin || '—'} readOnly disabled title="A rota parte sempre da morada do armazém onde foram feitos os pickings" />
          </Field>
          <Field label="Data">
            <input
              type="date"
              defaultValue={r.date}
              disabled={!open}
              onBlur={(e) => e.target.value && e.target.value !== r.date && act(() => put(`/delivery-routes/${id}`, { date: e.target.value }))}
            />
          </Field>
          <Field label="Viatura">
            <select value={r.vehicleId ?? ''} disabled={!open} onChange={(e) => act(() => put(`/delivery-routes/${id}`, { vehicleId: e.target.value || null }))}>
              <option value="">—</option>
              {vehicles.map((v: any) => (
                <option key={v.id} value={v.id}>
                  {v.plate} {v.description}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Motorista">
            <input defaultValue={r.driver} disabled={!open} onBlur={(e) => e.target.value !== r.driver && act(() => put(`/delivery-routes/${id}`, { driver: e.target.value }))} />
          </Field>
        </div>
        <div className="row mt" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {open && (
            <button className="btn primary" disabled={busy} onClick={() => act(() => post(`/delivery-routes/${id}/optimize`, { roundTrip }), 'Rota ordenada')}>
              🧭 Ordenar pela melhor rota
            </button>
          )}
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={roundTrip} onChange={(e) => setRoundTrip(e.target.checked)} /> Regressar ao armazém no fim
          </label>
          {links.map((l, i) => (
            <a key={l} className="btn" href={l} target="_blank" rel="noreferrer">
              📍 Abrir no Google Maps{links.length > 1 ? ` (troço ${i + 1}/${links.length})` : ''}
            </a>
          ))}
          {open && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() => act(() => post(`/delivery-routes/${id}/refresh`), 'Mapa atualizado')}
                title="Acrescenta as faturas emitidas depois de criar o mapa"
              >
                ↻ Atualizar faturas
              </button>
              <button className="btn" onClick={() => setAdding((a) => !a)}>
                + Juntar picking
              </button>
            </>
          )}
        </div>
        <div className="muted small mt">
          {BY[r.optimizedBy] ?? ''}
          {r.optimizedBy !== 'GOOGLE' &&
            !r.googleAvailable &&
            ' · Para a rota real pelas estradas (km e tempo), configure a chave do Google Maps no servidor (GOOGLE_MAPS_API_KEY).'}
        </div>
        {r.originFromCompany && (
          <div className="alert warn mt">
            O armazém{r.warehouseName ? ` ${r.warehouseName}` : ''} não tem morada: a rota está a partir da morada da empresa. Indique a morada do armazém em Configuração ›
            Armazéns e volte a ordenar.
          </div>
        )}
        {warning && <div className="alert warn mt">{warning}</div>}
        {adding && (
          <div className="mt">
            {!pickings ? (
              <Loading />
            ) : free.length === 0 ? (
              <div className="muted small">Não há outros pickings concluídos e faturados livres.</div>
            ) : (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {free.map((p) => (
                  <button
                    key={p.id}
                    className="btn small"
                    disabled={busy}
                    onClick={() => act(() => post(`/delivery-routes/${id}/pickings`, { pickingIds: [p.id] }), `Picking n.º ${p.number} acrescentado`)}
                  >
                    + Picking n.º {p.number} · {p.invoices} fat. · {eur(p.total)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <DataTable
        exportTitle={`Mapa de entregas ${r.number}`}
        rows={stops}
        empty="Sem faturas nas listas de picking deste mapa"
        rowClass={(s) => (s.status === 'DELIVERED' ? 'muted' : '')}
        columns={[
          { h: 'Ordem', w: 60, r: (s) => <strong>{placeNo.get(addr(s).toLowerCase()) ?? '—'}</strong> },
          { h: 'Cliente', r: (s) => <strong>{s.customerName}</strong> },
          {
            h: 'Morada de entrega',
            r: (s) => (
              <span className="small">
                {addr(s) || <span style={{ color: 'var(--red)' }}>sem morada</span>}
                {s.phone && <div className="muted">☎ {s.phone}</div>}
              </span>
            ),
          },
          {
            h: 'Fatura',
            r: (s) => (
              <Link to={`/vendas/documentos/${s.documentId}`} onClick={(e) => e.stopPropagation()}>
                {s.fullNumber}
              </Link>
            ),
          },
          { h: 'Valor', num: true, r: (s) => eur(s.grossTotal) },
          { h: 'A receber', num: true, r: (s) => (s.paymentStatus === 'PAGO' ? <span className="muted small">pago</span> : eur(s.openAmount)) },
          {
            h: 'Entrega',
            r: (s) =>
              open ? (
                <select
                  aria-label="Estado da entrega"
                  value={s.status}
                  onChange={(e) => {
                    const status = e.target.value;
                    const notes = status === 'FAILED' ? (window.prompt('Motivo (ex.: cliente fechado)', s.notes) ?? '') : undefined;
                    act(() => post(`/delivery-routes/${id}/stops/${s.id}`, { status, notes }));
                  }}
                >
                  {Object.entries(STOP_STATUS).map(([k, [l]]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              ) : (
                <Badge color={STOP_STATUS[s.status]?.[1]} label={STOP_STATUS[s.status]?.[0]} />
              ),
          },
          ...(open
            ? [
                {
                  h: 'Mover',
                  w: 80,
                  r: (s: Stop) => {
                    const i = stops.indexOf(s);
                    return (
                      <span className="row" style={{ gap: 4 }}>
                        <button className="btn small" aria-label="Subir" disabled={busy || i === 0} onClick={() => move(i, -1)}>
                          ▲
                        </button>
                        <button className="btn small" aria-label="Descer" disabled={busy || i === stops.length - 1} onClick={() => move(i, 1)}>
                          ▼
                        </button>
                      </span>
                    );
                  },
                },
              ]
            : []),
        ]}
        footer={
          <tr>
            <td colSpan={4}>
              <strong>Total</strong>
            </td>
            <td className="num">
              <strong>{eur(r.total)}</strong>
            </td>
            <td className="num">
              <strong>{eur(toCollect)}</strong>
            </td>
            <td colSpan={open ? 2 : 1} />
          </tr>
        }
      />
    </>
  );
}
