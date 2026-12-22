import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, openFile, post, put, qs } from '../lib/api';
import { fmtKg, LoadMeter } from '../components/Load';
import { OrderPreview } from '../components/OrderPreview';
import { DELIVERY, DOC_NAMES, dmy, dmyhm, eur, MOVEMENT_TYPES, qty, STATUS } from '../lib/format';
import { Badge, DataTable, Field, Loading, PageHead, PrintPage, useAction } from '../components/ui';

/** Lista de documentos de transporte */
export function Guides() {
  const nav = useNavigate();
  const [f, setF] = useState({ type: MOVEMENT_TYPES.join(','), q: '', from: '', to: '' });
  const { data } = useQuery({ queryKey: ['guides', f], queryFn: () => get('/documents' + qs(f)) });
  return (
    <>
      <PageHead title="Guias de transporte" sub="GT, GR, GA e GD: assinadas, com ATCUD e exportadas no SAF-T (MovementOfGoods)">
        <Link className="btn" to="/vendas/novo?type=GA">
          + Transferência (GA)
        </Link>
        <Link className="btn" to="/vendas/novo?type=GD">
          + Devolução a fornecedor (GD)
        </Link>
        <Link className="btn primary" to="/vendas/novo?type=GT">
          + Guia de transporte
        </Link>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Tipo">
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value={MOVEMENT_TYPES.join(',')}>Todas</option>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t} · {DOC_NAMES[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pesquisa">
            <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Número ou destinatário" />
          </Field>
          <Field label="De">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
        </div>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
          rowClass={(d: any) => (d.status === 'A' ? 'cancelled' : '')}
          columns={[
            { h: 'Número', r: (d: any) => <strong>{d.fullNumber}</strong> },
            { h: 'Data', r: (d: any) => dmy(d.date) },
            { h: 'Destinatário', r: (d: any) => d.customerName },
            { h: 'Início', r: (d: any) => dmyhm(d.movementStartTime) },
            { h: 'Matrícula', r: (d: any) => d.vehiclePlate },
            { h: 'Código AT', r: (d: any) => d.atDocCodeId ?? <span className="muted">por comunicar</span> },
            { h: 'Entrega', r: (d: any) => <Badge value={d.deliveryStatus} label={DELIVERY[d.deliveryStatus]} /> },
            { h: 'Estado', r: (d: any) => <Badge value={d.status} label={STATUS[d.status]} /> },
          ]}
        />
      </div>
    </>
  );
}

/** Quadro de entregas: guias por estado de entrega */
export function Deliveries() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [day, setDay] = useState('');
  const { data = [] } = useQuery({
    queryKey: ['deliveries', day],
    queryFn: () => get('/documents' + qs({ type: 'GT,GR,GA,GD', status: undefined, from: day || undefined, to: day || undefined })),
  });
  const active = data.filter((d: any) => d.status !== 'A');
  const move = (id: string, status: string) =>
    run(async () => {
      await post(`/documents/${id}/delivery`, { status });
      qc.invalidateQueries();
    });
  const columns: Array<[string, string]> = [
    ['PENDING', 'Por expedir'],
    ['IN_TRANSIT', 'Em trânsito'],
    ['DELIVERED', 'Entregues'],
    ['FAILED', 'Não entregues'],
  ];
  const next: Record<string, Array<[string, string]>> = {
    PENDING: [['IN_TRANSIT', 'Expedir']],
    IN_TRANSIT: [
      ['DELIVERED', 'Entregue'],
      ['FAILED', 'Falhou'],
    ],
    FAILED: [['IN_TRANSIT', 'Reenviar']],
    DELIVERED: [],
  };
  return (
    <>
      <PageHead title="Entregas" sub="Acompanhamento das guias desde a expedição até à entrega">
        <Field label="Dia da guia">
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      </PageHead>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {columns.map(([k, label]) => {
          const items = active.filter((d: any) => d.deliveryStatus === k);
          return (
            <div key={k} className="card" style={{ background: 'var(--page)', boxShadow: 'none', border: '1px solid var(--line)' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0 }}>{label}</h3>
                <Badge value={k} label={String(items.length)} />
              </div>
              {items.length === 0 && <div className="muted small mt">Sem guias</div>}
              {items.map((d: any) => (
                <div key={d.id} className="card mt" style={{ padding: 12 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <Link to={`/vendas/documentos/${d.id}`}>
                      <strong>{d.fullNumber}</strong>
                    </Link>
                    <span className="muted small">{dmyhm(d.movementStartTime)}</span>
                  </div>
                  <div>{d.customerName}</div>
                  <div className="muted small">
                    {(d.shipTo as any)?.address}, {(d.shipTo as any)?.city}
                  </div>
                  <div className="muted small">
                    {d.vehiclePlate || 'sem matrícula'} · {d.atDocCodeId ? `AT ${d.atDocCodeId}` : <span style={{ color: '#a24e00' }}>sem código AT</span>}
                  </div>
                  {next[k].length > 0 && (
                    <div className="row" style={{ marginTop: 8 }}>
                      {next[k].map(([s, l]) => (
                        <button key={s} className="btn small" disabled={busy} onClick={() => move(d.id, s)}>
                          {l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ───────────────────────── Picking ─────────────────────────

const MODES: Record<string, string> = { TOTAL: 'Quantidade total', ORDER: 'Encomenda a encomenda' };
const PICK_STATUS: Record<string, string> = { OPEN: 'Em preparação', DONE: 'Concluída', CANCELLED: 'Cancelada' };
const PICK_COLORS: Record<string, string> = { OPEN: 'orange', DONE: 'green', CANCELLED: 'red' };
const STOCK_COLORS: Record<string, string> = { COMPLETA: 'green', PARCIAL: 'orange', 'SEM STOCK': 'red' };

/** Encomendas de clientes por separar: escolher as encomendas e o modo de picking */
export function Picking() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'TOTAL' | 'ORDER'>('TOTAL');
  const [preview, setPreview] = useState<string | null>(null);
  const { data: orders } = useQuery({ queryKey: ['picking-orders'], queryFn: () => get<any[]>('/picking/orders') });
  const { data: lists } = useQuery({ queryKey: ['picking-lists'], queryFn: () => get<any[]>('/picking') });
  const canPick = (o: any) => (!o.picking || o.picking.status !== 'OPEN') && !o.ready && Number(o.ordered) > 0;
  const free = (orders ?? []).filter(canPick);
  const toggle = (id: string) => setSel((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));
  const create = () =>
    run(async () => {
      const l = await post<any>('/picking', { mode, documentIds: [...sel] });
      qc.invalidateQueries();
      nav(`/logistica/picking/${l.id}`);
    });
  const reserve = () =>
    run(async () => {
      await post('/picking/reserve', {});
      qc.invalidateQueries();
    }, 'Reservas atualizadas com o stock disponível');
  return (
    <>
      {preview && <OrderPreview id={preview} onClose={() => setPreview(null)} />}
      <PageHead title="Picking" sub="O stock das notas de encomenda fica reservado ao gravar. Escolha as encomendas a separar e o modo de picking.">
        <button className="btn" disabled={busy} onClick={reserve} title="Reserva o stock que entretanto entrou para as encomendas incompletas (as mais antigas primeiro)">
          Atribuir stock em falta
        </button>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="pick-modes">
          {(['TOTAL', 'ORDER'] as const).map((m) => (
            <label key={m} className={`pick-mode ${mode === m ? 'on' : ''}`}>
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              <span>
                <strong>{MODES[m]}</strong>
                <span className="muted small">
                  {m === 'TOTAL'
                    ? 'Uma lista por artigo com a soma de todas as encomendas. Separa-se tudo de uma vez e distribui-se depois.'
                    : 'Uma lista por encomenda. Separa-se e confere-se cada encomenda de seguida.'}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
          <div className="row">
            <button className="btn small" onClick={() => setSel(new Set(free.map((o) => o.id)))}>
              Escolher todas
            </button>
            <button className="btn small" onClick={() => setSel(new Set())}>
              Limpar
            </button>
            <span className="muted small">{sel.size} encomenda(s) escolhida(s)</span>
          </div>
          <button className="btn primary" disabled={busy || sel.size === 0} onClick={create}>
            Criar lista de picking
          </button>
        </div>
      </div>
      <div className="card flush" style={{ marginBottom: 16 }}>
        <DataTable
          rows={orders}
          empty="Não há notas de encomenda em aberto."
          onRow={(o: any) => (canPick(o) ? toggle(o.id) : nav(o.picking ? `/logistica/picking/${o.picking.id}` : `/vendas/documentos/${o.id}`))}
          columns={[
            {
              h: '',
              w: 36,
              r: (o: any) => <input type="checkbox" disabled={!canPick(o)} checked={sel.has(o.id)} onChange={() => toggle(o.id)} onClick={(e) => e.stopPropagation()} />,
            },
            { h: 'Encomenda', r: (o: any) => <strong>{o.fullNumber}</strong> },
            {
              h: 'Ver',
              w: 44,
              r: (o: any) => (
                <button
                  className="btn small icon"
                  title="Ver a nota de encomenda"
                  aria-label={`Ver a nota de encomenda ${o.fullNumber}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreview(o.id);
                  }}
                >
                  📄
                </button>
              ),
            },
            { h: 'Data', r: (o: any) => dmy(o.date) },
            { h: 'Cliente', r: (o: any) => o.customerName },
            { h: 'Localidade', r: (o: any) => o.customerCity },
            { h: 'Por entregar', num: true, r: (o: any) => qty(o.ordered) },
            { h: 'Reservado', num: true, r: (o: any) => qty(o.reserved) },
            { h: 'Stock', r: (o: any) => <Badge label={o.stock.toLowerCase()} color={STOCK_COLORS[o.stock] ?? ''} /> },
            {
              h: 'Situação',
              r: (o: any) =>
                o.ready ? (
                  <Badge label={`Pronta a faturar · picking n.º ${o.picking?.number ?? ''}`} color="green" />
                ) : o.picking?.status === 'OPEN' ? (
                  <Badge label={`Em picking · n.º ${o.picking.number}`} color="orange" />
                ) : o.waiting || o.incomplete ? (
                  <>
                    <Badge label="Em espera" color="orange" />
                    <div className="muted small">{o.waiting ? 'parte já faturada' : 'à espera de stock'}</div>
                  </>
                ) : (
                  <span className="muted">Por separar</span>
                ),
            },
          ]}
        />
      </div>
      <h3>Listas de picking</h3>
      <div className="card flush">
        <DataTable
          rows={lists}
          empty="Ainda não há listas de picking."
          onRow={(l: any) => nav(`/logistica/picking/${l.id}`)}
          columns={[
            { h: 'N.º', r: (l: any) => <strong>{l.number}</strong> },
            { h: 'Modo', r: (l: any) => MODES[l.mode] },
            { h: 'Encomendas', num: true, r: (l: any) => l.orders },
            { h: 'Criada', r: (l: any) => dmyhm(l.createdAt) },
            { h: 'Concluída', r: (l: any) => dmyhm(l.completedAt) },
            { h: 'Estado', r: (l: any) => <Badge label={PICK_STATUS[l.status]} color={PICK_COLORS[l.status]} /> },
          ]}
        />
      </div>
    </>
  );
}

/** Lista de picking: separar (por artigo ou por encomenda), imprimir e concluir */
export function PickingView() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: p } = useQuery({ queryKey: ['picking', id], queryFn: () => get<any>(`/picking/${id}`) });
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<{ order: string; message: string }[]>([]);
  const { data: invoices = [] } = useQuery({ queryKey: ['picking-invoices', id], queryFn: () => get<any[]>(`/picking/${id}/invoices`), enabled: p?.status === 'DONE' });
  const { data: vehicles = [] } = useQuery<any[]>({ queryKey: ['vehicles'], queryFn: () => get('/vehicles') });
  const [preview, setPreview] = useState<string | null>(null);
  if (!p) return <Loading />;
  const setVehicle = (vehicleId: string) =>
    run(async () => {
      const r = await put<any>(`/picking/${id}/vehicle`, { vehicleId: vehicleId || null });
      await qc.invalidateQueries({ queryKey: ['picking', id] });
      if (r.load?.level === 'over') window.alert(`⚠ ${r.load.message}`);
    });
  const toInvoice = p.orders.filter((o: any) => o.ready).length;
  const printInvoices = () => run(() => openFile(`/picking/${id}/invoices.pdf`));
  const needsVehicle = vehicles.length > 0 && !p.vehicleId;
  const invoiceAll = (documentType: 'FT' | 'GT' = 'FT') =>
    run(async () => {
      if (needsVehicle) throw new Error('Atribua primeiro a viatura');
      const what = documentType === 'FT' ? `${toInvoice} fatura(s)` : `${toInvoice} guia(s) de transporte`;
      if (!window.confirm(`Emitir ${what} com as quantidades separadas?`)) return;
      let force = false;
      if (p.load?.level === 'over') {
        if (!window.confirm(`⚠ ${p.load.message}.\n\nQuer emitir assim mesmo?`)) return;
        force = true;
      }
      const r = await post<{ invoices: any[]; errors: { order: string; message: string }[] }>(`/picking/${id}/invoice`, { documentType, force });
      setErrors(r.errors);
      await qc.invalidateQueries();
      return r;
    });
  const open = p.status === 'OPEN';
  const val = (key: string, reserved: string, done: string | null) => (open ? (picked[key] ?? String(Number(reserved))) : String(Number(done ?? 0)));
  const complete = () =>
    run(async () => {
      const body =
        p.mode === 'TOTAL'
          ? { products: p.products.map((x: any) => ({ productId: x.productId, picked: val(x.productId, x.reserved, null) || '0' })) }
          : {
              lines: p.orders.flatMap((o: any) =>
                o.lines.filter((l: any) => l.reservationId).map((l: any) => ({ reservationId: l.reservationId, picked: val(l.reservationId, l.reserved, null) || '0' })),
              ),
            };
      await post(`/picking/${id}/complete`, body);
      qc.invalidateQueries();
    }, 'Picking concluído');
  const cancel = () =>
    run(async () => {
      if (!window.confirm('Cancelar esta lista de picking? As encomendas voltam a ficar por separar.')) return;
      await post(`/picking/${id}/cancel`, {});
      qc.invalidateQueries();
      nav('/logistica/picking');
    });
  const qtyInput = (key: string, reserved: string, done: string | null) =>
    open ? (
      <input
        className="pick-qty"
        type="number"
        inputMode="decimal"
        min={0}
        max={Number(reserved)}
        step="any"
        value={val(key, reserved, done)}
        onChange={(e) => setPicked({ ...picked, [key]: e.target.value })}
      />
    ) : (
      <strong>{qty(done)}</strong>
    );
  const short = (reserved: string, ordered: string) => Number(reserved) < Number(ordered) && <span className="pick-short">faltam {qty(Number(ordered) - Number(reserved))}</span>;
  /** Aberta: o que há para separar (reservado). Concluída: o que ficou por entregar. */
  const toPick = (reserved: string | null, ordered: string, done: string | null, unit: string) =>
    open ? (
      <>
        <strong>
          {qty(reserved)} {unit}
        </strong>
        {short(reserved ?? '0', ordered)}
      </>
    ) : Number(ordered) - Number(done ?? 0) > 0 ? (
      <span className="pick-short">{qty(Number(ordered) - Number(done ?? 0))}</span>
    ) : (
      <span className="muted">—</span>
    );
  return (
    <>
      {preview && <OrderPreview id={preview} onClose={() => setPreview(null)} />}
      <PageHead
        title={`Picking n.º ${p.number}`}
        sub={
          <>
            {MODES[p.mode]} · {p.orders.length} encomenda(s) · criada {dmyhm(p.createdAt)} · <Badge label={PICK_STATUS[p.status]} color={PICK_COLORS[p.status]} />
          </>
        }
      >
        <Link className="btn" to="/logistica/picking">
          Voltar
        </Link>
        <PrintPage />
        {open && (
          <>
            <button className="btn" disabled={busy} onClick={cancel}>
              Cancelar lista
            </button>
            <button className="btn primary" disabled={busy} onClick={complete}>
              Concluir picking
            </button>
          </>
        )}
      </PageHead>
      {open && (
        <div className="sim-banner" style={{ marginBottom: 12 }}>
          Indique as quantidades separadas (por omissão, tudo o que está reservado). O que não for encontrado deixa de ficar reservado.
          {p.mode === 'TOTAL' && ' Cada artigo é distribuído pelas encomendas mais antigas primeiro.'}
        </div>
      )}
      {p.mode === 'TOTAL' ? (
        <div className="card flush">
          <table className="pick-table">
            <thead>
              <tr>
                <th>Localização</th>
                <th>Artigo</th>
                <th>Descrição</th>
                <th className="num">Encomendado</th>
                <th className="num">{open ? 'A separar' : 'Em falta'}</th>
                <th className="num">Separado</th>
                <th>Por encomenda</th>
              </tr>
            </thead>
            <tbody>
              {p.products.map((x: any) => (
                <tr key={x.productId}>
                  <td className="pick-loc">{x.location || <span className="muted">—</span>}</td>
                  <td>
                    <strong>{x.code}</strong>
                  </td>
                  <td>{x.description}</td>
                  <td className="num">{qty(x.ordered)}</td>
                  <td className="num">{toPick(x.reserved, x.ordered, x.picked, x.unit)}</td>
                  <td className="num">{qtyInput(x.productId, x.reserved, x.picked)}</td>
                  <td className="small">
                    {x.orders.map((o: any) => (
                      <div key={o.documentId}>
                        <button className="linkish" onClick={() => setPreview(o.documentId)} title="Ver a nota de encomenda">
                          {o.fullNumber}
                        </button>{' '}
                        · {o.customerName}: {qty(open ? o.reserved : (o.picked ?? 0))}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        p.orders.map((o: any) => (
          <div key={o.id} className="card pick-order" style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>
                {o.fullNumber} · {o.customerName}
                {o.siteName && <span className="muted small"> · 🏪 {o.siteName}</span>}
              </h3>
              <span className="row" style={{ gap: 8 }}>
                <span className="muted small">
                  {dmy(o.date)} · {o.customerCity}
                </span>
                <button className="btn small" onClick={() => setPreview(o.id)}>
                  📄 Ver encomenda
                </button>
              </span>
            </div>
            <table className="pick-table">
              <thead>
                <tr>
                  <th>Localização</th>
                  <th>Artigo</th>
                  <th>Descrição</th>
                  <th className="num">Encomendado</th>
                  <th className="num">{open ? 'A separar' : 'Em falta'}</th>
                  <th className="num">Separado</th>
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l: any) => (
                  <tr key={l.lineId}>
                    <td className="pick-loc">{l.location || <span className="muted">—</span>}</td>
                    <td>
                      <strong>{l.code}</strong>
                    </td>
                    <td>{l.description}</td>
                    <td className="num">{qty(l.ordered)}</td>
                    <td className="num">{toPick(l.reserved, l.ordered, l.picked, l.unit)}</td>
                    <td className="num">{l.reservationId ? qtyInput(l.reservationId, l.reserved, l.picked) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
      {p.status !== 'CANCELLED' && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0 }}>🚚 Viatura e carga</h3>
            <select className="no-print" aria-label="Viatura" value={p.vehicleId ?? ''} onChange={(e) => setVehicle(e.target.value)} disabled={busy} style={{ maxWidth: 320 }}>
              <option value="">— escolher viatura —</option>
              {vehicles.map((v: any) => (
                <option key={v.id} value={v.id}>
                  {v.plate} · {v.description} · carga útil {fmtKg(v.capacityKg)}
                </option>
              ))}
            </select>
          </div>
          {vehicles.length === 0 && <p className="muted small">Sem viaturas registadas. Registe a frota em Logística › TMS › Gestão de frota para controlar a carga.</p>}
          <div className="mt">
            <LoadMeter
              weight={Number(p.load?.weightKg ?? 0)}
              vehicle={p.vehicle ? { ...p.vehicle, capacityKg: p.load?.payloadKg ?? '0' } : null}
              missing={p.load?.missingWeight ?? 0}
            />
          </div>
          <p className="muted small">
            {open ? 'Peso calculado com as quantidades reservadas; ao concluir, passa a contar o que foi separado.' : 'Peso das quantidades separadas.'} O peso de cada artigo vem
            da ficha do artigo (peso bruto por unidade).
          </p>
        </div>
      )}
      {p.status === 'DONE' && (
        <div className="card no-print" style={{ marginTop: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0 }}>Faturar / emitir guias</h3>
            <div className="row">
              {invoices.length > 0 && (
                <button className="btn" disabled={busy} onClick={printInvoices}>
                  Imprimir faturas ({invoices.length})
                </button>
              )}
              {invoices.length > 0 && (
                <Link className="btn" to="/logistica/mapas" title="Juntar este picking (e outros) num mapa de entregas ordenado pela rota">
                  🗺️ Mapa de entregas
                </Link>
              )}
              {toInvoice > 0 && (
                <>
                  <button className="btn" disabled={busy || needsVehicle} onClick={() => invoiceAll('GT')}>
                    Guias de transporte
                  </button>
                  <button className="btn primary" disabled={busy || needsVehicle} onClick={() => invoiceAll('FT')}>
                    Faturar {toInvoice === 1 ? 'a encomenda' : `as ${toInvoice} encomendas`}
                  </button>
                </>
              )}
            </div>
          </div>
          <p className="muted small">
            As faturas saem com as quantidades separadas no picking e o stock sai nesse momento. Se faltou alguma coisa, a encomenda fica «Em espera» com o resto, que volta a ser
            reservado quando entrar stock.
            {invoices.length > 0 && ' Depois de faturar, toque em «Imprimir faturas» para as abrir todas num só PDF.'}
          </p>
          {needsVehicle && toInvoice > 0 && <div className="scan-warn">Atribua a viatura (acima) antes de emitir as faturas ou guias.</div>}
          {p.load?.level === 'over' && <div className="scan-warn">⚠ {p.load.message}</div>}
          {errors.map((e) => (
            <div key={e.order} className="scan-warn">
              {e.order}: {e.message}
            </div>
          ))}
          <DataTable
            rows={p.orders}
            columns={[
              {
                h: 'Encomenda',
                r: (o: any) => (
                  <button className="linkish" onClick={() => setPreview(o.id)} title="Ver a nota de encomenda">
                    {o.fullNumber}
                  </button>
                ),
              },
              { h: 'Cliente', r: (o: any) => o.customerName },
              {
                h: 'Estado',
                r: (o: any) =>
                  o.ready ? (
                    <Badge label="Pronta a faturar" color="green" />
                  ) : o.status === 'N' ? (
                    <Badge label="Em espera" color="orange" />
                  ) : o.status === 'F' ? (
                    <Badge label="Faturada" color="blue" />
                  ) : (
                    <Badge label="Anulada" color="red" />
                  ),
              },
              {
                h: 'Fatura',
                r: (o: any) => {
                  const invs = invoices.filter((i: any) => i.originDocumentId === o.id);
                  return invs.length ? (
                    invs.map((inv: any) => (
                      <div key={inv.id}>
                        <Link to={`/vendas/documentos/${inv.id}`}>
                          {inv.fullNumber} · {eur(inv.grossTotal)}
                        </Link>
                      </div>
                    ))
                  ) : (
                    <span className="muted">—</span>
                  );
                },
              },
              {
                h: '',
                r: (o: any) =>
                  o.ready && (
                    <div className="row">
                      <Link className="btn small" to={`/vendas/novo?type=FT&from=${o.id}`} title="Abrir a fatura para rever antes de emitir">
                        Rever fatura
                      </Link>
                      <Link className="btn small" to={`/vendas/novo?type=GT&from=${o.id}`}>
                        Só guia
                      </Link>
                    </div>
                  ),
              },
            ]}
          />
        </div>
      )}
    </>
  );
}
