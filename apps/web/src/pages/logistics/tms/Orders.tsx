import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DataTable, Field, Loading, Modal, PageHead, useAction } from '../../../components/ui';
import { post, put } from '../../../lib/api';
import { eur, today } from '../../../lib/format';
import { Bar } from '../common';
import { dd, dhm, hhmm, INCIDENTS, KIND_ICON, kgf, kmf, ORDER_KINDS, Section, TripLink, TSt, useTms, useTmsRefresh } from './common';

const blank = (kind: string) => ({
  kind,
  date: today(),
  priority: 3,
  destName: '',
  destAddress: '',
  destPostalCode: '',
  destCity: '',
  originName: '',
  originAddress: '',
  originPostalCode: '',
  originCity: '',
  contact: '',
  phone: '',
  windowStart: '',
  windowEnd: '',
  weightKg: '',
  volumeM3: '',
  pallets: 0,
  packages: 0,
  value: '',
  price: '',
  reference: '',
  notes: '',
});

/** Formulário de uma ordem de transporte (nova ou alterar) */
export function OrderForm({ order, onClose }: { order: any; onClose: () => void }) {
  const [f, setF] = useState<any>(() => ({ ...blank(order.kind ?? 'ENTREGA'), ...order }));
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const numStr = (v: any) => (v === '' || v == null ? undefined : String(v));
  const save = () =>
    run(async () => {
      const body: any = {};
      for (const k of Object.keys(blank('ENTREGA'))) body[k] = f[k];
      for (const k of ['weightKg', 'volumeM3', 'value', 'price']) body[k] = numStr(f[k]);
      body.priority = Number(f.priority) || 3;
      body.pallets = Number(f.pallets) || 0;
      body.packages = Number(f.packages) || 0;
      await (f.id ? put(`/tms/orders/${f.id}`, body) : post('/tms/orders', body));
      refresh();
      onClose();
    }, 'Ordem guardada');
  const pickup = ['RECOLHA', 'DEVOLUCAO', 'EMBALAGENS'].includes(f.kind);
  const addr = (p: 'origin' | 'dest', title: string) => (
    <>
      <h4 style={{ gridColumn: '1 / -1', margin: '8px 0 0' }}>{title}</h4>
      <Field label="Nome">
        <input value={f[`${p}Name`] ?? ''} onChange={set(`${p}Name`)} />
      </Field>
      <Field label="Morada">
        <input value={f[`${p}Address`] ?? ''} onChange={set(`${p}Address`)} />
      </Field>
      <Field label="Código postal">
        <input value={f[`${p}PostalCode`] ?? ''} onChange={set(`${p}PostalCode`)} placeholder="0000-000" />
      </Field>
      <Field label="Localidade">
        <input value={f[`${p}City`] ?? ''} onChange={set(`${p}City`)} />
      </Field>
    </>
  );
  return (
    <Modal
      wide
      title={f.id ? `Ordem ${f.number}` : 'Nova ordem de transporte'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !(pickup ? f.originName || f.originCity : f.destName || f.destCity)} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Tipo">
          <select value={f.kind} onChange={set('kind')} disabled={!!f.id}>
            {Object.entries(ORDER_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {KIND_ICON[k]} {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Data">
          <input type="date" value={String(f.date ?? '').slice(0, 10)} onChange={set('date')} />
        </Field>
        <Field label="Prioridade">
          <select value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })}>
            <option value={1}>1 · Urgente</option>
            <option value={2}>2 · Alta</option>
            <option value={3}>3 · Normal</option>
          </select>
        </Field>
        <Field label="Referência">
          <input value={f.reference ?? ''} onChange={set('reference')} placeholder="Encomenda, guia…" />
        </Field>
        {pickup ? addr('origin', '📍 Recolher em') : addr('dest', '📍 Entregar em')}
        {pickup && f.kind !== 'RECOLHA' ? null : pickup ? addr('dest', '🏁 Entregar em (por omissão, o armazém)') : null}
        <Field label="Contacto">
          <input value={f.contact ?? ''} onChange={set('contact')} />
        </Field>
        <Field label="Telefone">
          <input value={f.phone ?? ''} onChange={set('phone')} inputMode="tel" />
        </Field>
        <Field label="Janela horária — de">
          <input type="time" value={f.windowStart ?? ''} onChange={set('windowStart')} />
        </Field>
        <Field label="até">
          <input type="time" value={f.windowEnd ?? ''} onChange={set('windowEnd')} />
        </Field>
        <Field label="Peso (kg)">
          <input value={f.weightKg ?? ''} onChange={set('weightKg')} inputMode="decimal" />
        </Field>
        <Field label="Volume (m³)">
          <input value={f.volumeM3 ?? ''} onChange={set('volumeM3')} inputMode="decimal" />
        </Field>
        <Field label="Paletes">
          <input type="number" min={0} value={f.pallets ?? 0} onChange={set('pallets')} />
        </Field>
        <Field label="Volumes">
          <input type="number" min={0} value={f.packages ?? 0} onChange={set('packages')} />
        </Field>
        <Field label="Valor da mercadoria (€)">
          <input value={f.value ?? ''} onChange={set('value')} inputMode="decimal" />
        </Field>
        <Field label="Portes cobrados (€)">
          <input value={f.price ?? ''} onChange={set('price')} inputMode="decimal" />
        </Field>
        <Field label="Notas" className="span-2">
          <textarea value={f.notes ?? ''} onChange={set('notes')} rows={2} />
        </Field>
      </div>
    </Modal>
  );
}

/** Importar ordens a partir de guias/faturas por expedir e de encomendas a fornecedores */
function ImportModal({ onClose }: { onClose: () => void }) {
  const { data } = useTms<any[]>('/tms/orders/candidates');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [date, setDate] = useState(today());
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const chosen = (data ?? []).filter((c) => sel[c.id]);
  const go = () =>
    run(
      async () => {
        const r = await post<{ created: number }>('/tms/orders/import', { date, items: chosen.map((c) => ({ source: c.source, id: c.id })) });
        refresh();
        onClose();
        return r;
      },
      (r) => `${r?.created ?? 0} ordem(ns) criada(s)`,
    );
  return (
    <Modal
      wide
      title="📥 Criar ordens a partir de documentos"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !chosen.length} onClick={go}>
          Criar {chosen.length || ''} ordem(ns)
        </button>
      }
    >
      <p className="muted small">
        Guias e faturas de venda ainda por expedir e encomendas a fornecedores para recolher. As ordens ficam com a morada, o peso e o valor do documento.
      </p>
      <Field label="Data das ordens">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <DataTable
        rows={data}
        empty="Não há documentos por expedir sem ordem de transporte."
        noExport
        onRow={(c: any) => setSel({ ...sel, [c.id]: !sel[c.id] })}
        columns={[
          { h: '', r: (c: any) => <input type="checkbox" checked={!!sel[c.id]} readOnly />, w: 30 },
          { h: 'Origem', r: (c: any) => (c.source === 'DOC' ? '📦 Venda' : '🏭 Compra') },
          { h: 'Documento', r: (c: any) => <strong>{c.number}</strong> },
          { h: 'Data', r: (c: any) => dd(c.date) },
          { h: 'Cliente / fornecedor', r: (c: any) => `${c.name}${c.siteName ? ` · ${c.siteName}` : ''}` },
          { h: 'Localidade', r: (c: any) => c.city ?? '' },
          { h: 'Peso', r: (c: any) => kgf(c.weightKg), num: true },
          { h: 'Valor', r: (c: any) => eur(c.value), num: true },
        ]}
      />
    </Modal>
  );
}

/** Lista de ordens de transporte (com filtros por tipo/estado) */
export function OrdersList({
  title,
  sub,
  params = {},
  kinds,
  newKind = 'ENTREGA',
  showImport,
  extra,
  filter,
}: {
  title: string;
  sub?: string;
  params?: Record<string, string>;
  kinds?: string[];
  newKind?: string;
  showImport?: boolean;
  extra?: (o: any) => any;
  filter?: (o: any) => boolean;
}) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [imp, setImp] = useState(false);
  const { data: raw } = useTms<any[]>('/tms/orders', { ...params, kind: kind || params.kind || (kinds ? kinds.join(',') : undefined), q: q || undefined });
  const data = raw && filter ? raw.filter(filter) : raw;
  const totals = (data ?? []).reduce((a, o) => ({ kg: a.kg + (o.weightKg ?? 0), n: a.n + 1, pal: a.pal + (o.pallets ?? 0) }), { kg: 0, n: 0, pal: 0 });
  return (
    <>
      <PageHead title={title} sub={sub}>
        {showImport && (
          <button className="btn" onClick={() => setImp(true)}>
            📥 Dos documentos
          </button>
        )}
        <button className="btn primary" onClick={() => setEdit({ kind: newKind })}>
          + Ordem
        </button>
      </PageHead>
      <Bar>
        <Field label="Procurar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nº, destino, referência, localidade" />
        </Field>
        {(!kinds || kinds.length > 1) && (
          <Field label="Tipo">
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(ORDER_KINDS)
                .filter(([k]) => !kinds || kinds.includes(k))
                .map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <span className="muted small" style={{ alignSelf: 'center' }}>
          {totals.n} ordens · {kgf(totals.kg)} · {totals.pal} paletes
        </span>
      </Bar>
      <DataTable
        rows={data}
        exportTitle={title}
        empty="Sem ordens."
        onRow={(o: any) => nav(`/logistica/tms/ordens/${o.id}`)}
        rowClass={(o: any) => (o.priority === 1 ? 'warn' : '')}
        columns={[
          { h: 'Nº', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Tipo', r: (o: any) => `${KIND_ICON[o.kind] ?? ''} ${ORDER_KINDS[o.kind] ?? o.kind}` },
          { h: 'Data', r: (o: any) => dd(o.date) },
          { h: 'Estado', r: (o: any) => <TSt s={o.status} /> },
          { h: 'Origem', r: (o: any) => (['RECOLHA', 'DEVOLUCAO', 'EMBALAGENS'].includes(o.kind) ? `${o.originName} · ${o.originCity}` : o.originCity) },
          { h: 'Destino', r: (o: any) => `${o.destName} · ${o.destCity}` },
          { h: 'Zona', r: (o: any) => o.zoneCode ?? '—' },
          { h: 'Janela', r: (o: any) => (o.windowStart ? `${o.windowStart}–${o.windowEnd}` : '—') },
          { h: 'Peso', r: (o: any) => kgf(o.weightKg), num: true },
          { h: 'Pal.', r: (o: any) => o.pallets, num: true },
          { h: 'Doc.', r: (o: any) => o.documentNumber ?? o.purchaseNumber ?? o.reference ?? '' },
          { h: 'Viagem', r: (o: any) => (o.carrierName ? `🤝 ${o.carrierName}` : <TripLink id={o.tripId} number={o.tripNumber} />) },
          ...(extra ? [{ h: '', r: extra }] : []),
        ]}
      />
      {edit && <OrderForm order={edit} onClose={() => setEdit(null)} />}
      {imp && <ImportModal onClose={() => setImp(false)} />}
    </>
  );
}

/** Ficha da ordem de transporte, com comprovativo de entrega */
export function OrderView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: o } = useTms(`/tms/orders/${id}`);
  const [edit, setEdit] = useState(false);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  if (!o) return <Loading />;
  const open = ['PENDENTE', 'PLANEADA', 'ATRIBUIDA', 'EXECUCAO'].includes(o.status);
  return (
    <>
      <PageHead title={`${KIND_ICON[o.kind] ?? ''} Ordem ${o.number}`} sub={`${ORDER_KINDS[o.kind]} · ${dd(o.date)}`}>
        <button className="btn" onClick={() => nav(-1)}>
          ← Voltar
        </button>
        {open && (
          <>
            <button className="btn" onClick={() => setEdit(true)}>
              ✏️ Alterar
            </button>
            {o.tripId && (
              <button className="btn primary" onClick={() => nav(`/logistica/tms/epod?trip=${o.tripId}&order=${o.id}`)}>
                ✍️ Registar entrega (ePOD)
              </button>
            )}
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => confirm('Anular esta ordem de transporte?') && run(async () => (await post(`/tms/orders/${o.id}/cancel`), refresh()), 'Ordem anulada')}
            >
              Anular
            </button>
          </>
        )}
        {['FALHADA', 'RECUSADA', 'PARCIAL'].includes(o.status) && !o.children?.length && (
          <button className="btn primary" disabled={busy} onClick={() => run(async () => (await post(`/tms/orders/${o.id}/reattempt`), refresh()), 'Reentrega criada')}>
            🔁 Criar reentrega
          </button>
        )}
      </PageHead>
      <div className="grid-2">
        <Section title="Estado">
          <p>
            <TSt s={o.status} /> {o.priority === 1 && <span className="badge red">Urgente</span>} {o.zoneName && <span className="badge">{o.zoneName}</span>}
          </p>
          <p>
            Viagem: {o.carrierName ? `🤝 subcontratada a ${o.carrierName}${o.trackingNumber ? ` (${o.trackingNumber})` : ''}` : <TripLink id={o.tripId} number={o.tripNumber} />}
            {o.seq ? ` · paragem ${o.seq}` : ''}
          </p>
          <p>
            ETA: {dhm(o.eta)} · Janela: {o.windowStart ? `${o.windowStart}–${o.windowEnd}` : '—'} · Tentativas: {o.attempts}
          </p>
          <p>
            Documento: {o.documentNumber ?? o.purchaseNumber ?? '—'} {o.reference && `· Ref. ${o.reference}`}
          </p>
          {o.notes && <p className="muted">{o.notes}</p>}
        </Section>
        <Section title="Origem → Destino">
          <p>
            <strong>📍 {o.originName}</strong>
            <br />
            {[o.originAddress, o.originPostalCode, o.originCity].filter(Boolean).join(', ')}
          </p>
          <p>
            <strong>🏁 {o.destName}</strong>
            <br />
            {[o.destAddress, o.destPostalCode, o.destCity].filter(Boolean).join(', ')}
            {o.phone && (
              <>
                <br />
                📞 <a href={`tel:${o.phone}`}>{o.phone}</a> {o.contact}
              </>
            )}
          </p>
          <p className="muted">
            {kgf(o.weightKg)} · {o.volumeM3} m³ · {o.pallets} paletes · {o.packages} volumes · {eur(o.value)} · troço {kmf(o.legKm)}
          </p>
        </Section>
      </div>
      {(o.deliveredAt || o.arrivedAt || o.incident || o.signature || o.photo) && (
        <Section title="✍️ Comprovativo de entrega (ePOD)">
          <div className="grid-2">
            <div>
              <p>
                Chegada: {dhm(o.arrivedAt)} · Entrega: {dhm(o.deliveredAt)}
              </p>
              <p>Recebido por: {o.receivedBy || '—'}</p>
              {o.deliveredQtyPct != null && o.deliveredQtyPct < 100 && <p>Entregue: {o.deliveredQtyPct}% da mercadoria</p>}
              {o.incident && (
                <p className="alert warn" style={{ margin: 0 }}>
                  {INCIDENTS[o.incident] ?? o.incident} {o.incidentNotes && `— ${o.incidentNotes}`}
                </p>
              )}
              {(o.returnPallets > 0 || o.returnPackages > 0) && (
                <p>
                  Retorno: {o.returnPallets} paletes · {o.returnPackages} vasilhame/volumes
                </p>
              )}
              {o.podLat && (
                <p className="muted small">
                  📍 {o.podLat.toFixed(5)}, {o.podLng.toFixed(5)}
                </p>
              )}
            </div>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              {o.signature && (
                <img src={o.signature} alt="Assinatura" style={{ maxWidth: 260, maxHeight: 140, border: '1px solid var(--line)', borderRadius: 6, background: '#fff' }} />
              )}
              {o.photo && <img src={o.photo} alt="Fotografia" style={{ maxWidth: 260, maxHeight: 200, borderRadius: 6 }} />}
            </div>
          </div>
        </Section>
      )}
      {o.children?.length > 0 && (
        <Section title="🔁 Reentregas">
          {o.children.map((c: any) => (
            <p key={c.id}>
              <a onClick={() => nav(`/logistica/tms/ordens/${c.id}`)} style={{ cursor: 'pointer' }}>
                Ordem {c.number}
              </a>{' '}
              · {dd(c.date)} · <TSt s={c.status} />
            </p>
          ))}
        </Section>
      )}
      <Section title="🛰️ Histórico">
        <DataTable
          rows={o.events}
          empty="Sem eventos."
          noExport
          columns={[
            { h: 'Quando', r: (e: any) => dhm(e.at) },
            { h: 'Evento', r: (e: any) => e.kind },
            { h: 'Notas', r: (e: any) => e.notes },
            { h: 'Hora', r: (e: any) => hhmm(e.at) },
          ]}
        />
      </Section>
      {edit && <OrderForm order={o} onClose={() => setEdit(false)} />}
    </>
  );
}
