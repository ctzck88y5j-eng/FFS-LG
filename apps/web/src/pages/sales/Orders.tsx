import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, Tabs, useAction } from '../../components/ui';
import { get, post, put, qs } from '../../lib/api';
import { dmy, dmyhm, eur, today } from '../../lib/format';
import { pctTxt, useFin, usePeriod } from '../finance/common';

const ORDER_STATE: Record<string, string> = { Pendente: 'orange', Parcial: 'blue', 'Em preparação': 'blue', 'Pronta a expedir': 'green', Concluída: 'gray', Anulada: 'red' };
const DELIVERY: Record<string, [string, string]> = {
  READY: ['Pronta a expedir', 'blue'],
  PENDING: ['Por expedir', 'orange'],
  IN_TRANSIT: ['Em trânsito', 'blue'],
  FAILED: ['Entrega falhada', 'red'],
  DELIVERED: ['Entregue', 'green'],
};

// ───────────── Encomendas ─────────────

export function SalesOrders({ view }: { view: 'pending' | 'prep' | 'history' }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const p = usePeriod();
  const params = view === 'history' ? { view, from: p.from, to: p.to } : { view };
  const { data } = useFin<any[]>('/commercial/orders', params);
  const { data: settings } = useFin('/commercial/settings');
  const late = Number(settings?.policies?.lateOrderDays ?? 3);
  const setPrep = (id: string, status: string) =>
    run(
      async () => {
        await post(`/commercial/orders/${id}/prep`, { status });
        qc.invalidateQueries({ queryKey: ['fin', '/commercial/orders'] });
      },
      status === 'READY' ? 'Encomenda pronta a expedir' : status === 'PREP' ? 'Encomenda em preparação' : 'Encomenda devolvida a pendente',
    );
  const TITLES = {
    pending: ['⏳ Encomendas pendentes', 'Encomendas de clientes por servir — ainda sem preparação. Passe-as a preparação ou crie o picking.'],
    prep: ['📦 Encomendas em preparação', 'Encomendas em picking ou em preparação no armazém, e as prontas a expedir'],
    history: ['🗂️ Histórico de encomendas', 'Todas as encomendas de clientes do período, com o grau de satisfação'],
  } as const;
  const rows = data ?? [];
  return (
    <>
      <PageHead title={TITLES[view][0]} sub={TITLES[view][1]}>
        <Link className="btn primary" to="/vendas/novo?type=NE">
          + Nova encomenda
        </Link>
        {view !== 'history' && (
          <Link className="btn" to="/logistica/picking">
            Picking
          </Link>
        )}
      </PageHead>
      {view === 'history' && p.bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Encomendas" value={rows.length} fmt={fmtInt} />
            <Kpi label={view === 'history' ? 'Valor encomendado' : 'Valor por servir'} value={rows.reduce((a, o) => a + (view === 'history' ? o.netTotal : o.pendingValue), 0)} />
            {view === 'pending' && <Kpi label={`Atrasadas (> ${late} dias)`} value={rows.filter((o) => o.ageDays > late).length} fmt={fmtInt} tone="warn" />}
            {view === 'prep' && <Kpi label="Prontas a expedir" value={rows.filter((o) => o.prepStatus === 'READY').length} fmt={fmtInt} />}
            {view === 'history' && <Kpi label="Concluídas" value={rows.filter((o) => o.state === 'Concluída').length} fmt={fmtInt} />}
          </KpiGrid>
          <DataTable
            rows={rows}
            empty={view === 'pending' ? 'Sem encomendas pendentes.' : view === 'prep' ? 'Nenhuma encomenda em preparação.' : 'Sem encomendas no período.'}
            onRow={(o: any) => nav(`/vendas/documentos/${o.id}`)}
            rowClass={(o: any) => (view === 'pending' && o.ageDays > late ? 'row-warn' : '')}
            exportTitle={TITLES[view][0]}
            columns={[
              { h: 'Encomenda', r: (o: any) => <strong>{o.fullNumber}</strong> },
              { h: 'Data', r: (o: any) => dmy(o.date) },
              { h: 'Cliente', r: (o: any) => o.customerName },
              { h: 'Vendedor', r: (o: any) => o.salesperson ?? '' },
              { h: 'Dias', r: (o: any) => o.ageDays, num: true },
              { h: 'Total', r: (o: any) => eur(o.netTotal), num: true },
              { h: 'Por servir', r: (o: any) => eur(o.pendingValue), num: true },
              { h: 'Servido', r: (o: any) => pctTxt(o.servedPct, 0), num: true },
              { h: 'Estado', r: (o: any) => <Badge color={ORDER_STATE[o.state] ?? 'gray'} label={o.state} /> },
              ...(view !== 'history'
                ? [
                    {
                      h: '',
                      r: (o: any) => (
                        <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                          {view === 'pending' && (
                            <button className="btn small" disabled={busy} onClick={() => setPrep(o.id, 'PREP')}>
                              Preparar
                            </button>
                          )}
                          {view === 'prep' && o.prepStatus !== 'READY' && (
                            <button className="btn small primary" disabled={busy} onClick={() => setPrep(o.id, 'READY')}>
                              Pronta
                            </button>
                          )}
                          {view === 'prep' && o.prepStatus && (
                            <button className="btn small" disabled={busy} onClick={() => setPrep(o.id, '')}>
                              ↩
                            </button>
                          )}
                          <Link className="btn small" to={`/vendas/novo?type=GT&from=${o.id}`}>
                            Guia
                          </Link>
                          <Link className="btn small" to={`/vendas/novo?type=FT&from=${o.id}`}>
                            Faturar
                          </Link>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Entregas ─────────────

export function DeliveriesPending() {
  const nav = useNavigate();
  const { data } = useFin<any[]>('/commercial/deliveries', { view: 'pending' });
  const [proof, setProof] = useState<any | null>(null);
  if (!data) return <Loading />;
  const count = (s: string) => data.filter((d) => d.deliveryStatus === s).length;
  return (
    <>
      <PageHead title="🚚 Entregas pendentes" sub="Encomendas prontas a expedir, guias por expedir, em trânsito ou com entrega falhada">
        <Link className="btn" to="/logistica/mapas">
          Planear distribuição
        </Link>
      </PageHead>
      <KpiGrid>
        <Kpi label="Prontas a expedir" value={count('READY')} fmt={fmtInt} />
        <Kpi label="Por expedir" value={count('PENDING')} fmt={fmtInt} />
        <Kpi label="Em trânsito" value={count('IN_TRANSIT')} fmt={fmtInt} />
        <Kpi label="Falhadas" value={count('FAILED')} fmt={fmtInt} tone={count('FAILED') ? 'bad' : undefined} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Nada por entregar."
        onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
        exportTitle="Entregas pendentes"
        columns={[
          { h: 'Documento', r: (d: any) => <strong>{d.fullNumber}</strong> },
          { h: 'Data', r: (d: any) => dmy(d.date) },
          { h: 'Cliente', r: (d: any) => d.customerName },
          { h: 'Morada de entrega', r: (d: any) => d.shipTo?.address ?? d.shipTo?.city ?? '' },
          { h: 'Viatura', r: (d: any) => d.vehiclePlate ?? '' },
          { h: 'Dias', r: (d: any) => d.ageDays ?? '', num: true },
          { h: 'Total', r: (d: any) => eur(d.grossTotal), num: true },
          { h: 'Estado', r: (d: any) => <Badge color={DELIVERY[d.deliveryStatus]?.[1]} label={DELIVERY[d.deliveryStatus]?.[0] ?? d.deliveryStatus} /> },
          {
            h: '',
            r: (d: any) =>
              d.documentType === 'NE' ? (
                <Link className="btn small" to={`/vendas/novo?type=GT&from=${d.id}`} onClick={(e) => e.stopPropagation()}>
                  Emitir guia
                </Link>
              ) : (
                <button
                  className="btn small primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    setProof(d);
                  }}
                >
                  Entregue
                </button>
              ),
          },
        ]}
      />
      {proof && <ProofForm doc={proof} onClose={() => setProof(null)} />}
    </>
  );
}

function SignaturePad({ onChange }: { onChange: (data: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    c.width = c.offsetWidth * 2;
    c.height = c.offsetHeight * 2;
    ctx.scale(2, 2);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1b2a1b';
  }, []);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <div>
      <canvas
        ref={ref}
        className="signature"
        style={{ width: '100%', height: 160, border: '1px dashed var(--line)', borderRadius: 8, touchAction: 'none', background: '#fff' }}
        onPointerDown={(e) => {
          drawing.current = true;
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          const ctx = ref.current!.getContext('2d')!;
          const [x, y] = pos(e);
          ctx.beginPath();
          ctx.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current!.getContext('2d')!;
          const [x, y] = pos(e);
          ctx.lineTo(x, y);
          ctx.stroke();
          dirty.current = true;
        }}
        onPointerUp={() => {
          drawing.current = false;
          if (dirty.current) onChange(ref.current!.toDataURL('image/png'));
        }}
      />
      <button
        type="button"
        className="btn small"
        onClick={() => {
          const c = ref.current!;
          c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
          dirty.current = false;
          onChange(null);
        }}
      >
        Limpar assinatura
      </button>
    </div>
  );
}

function ProofForm({ doc, onClose }: { doc: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [f, setF] = useState({ receivedBy: doc.receivedBy ?? '', notes: doc.deliveryNotes ?? '' });
  const [sig, setSig] = useState<string | null>(null);
  return (
    <Modal
      title={`Comprovativo de entrega · ${doc.fullNumber}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !f.receivedBy.trim()}
          onClick={() =>
            run(async () => {
              await post(`/commercial/deliveries/${doc.id}/proof`, { receivedBy: f.receivedBy, notes: f.notes, signature: sig ?? undefined });
              qc.invalidateQueries();
              onClose();
            }, 'Entrega registada')
          }
        >
          Confirmar entrega
        </button>
      }
    >
      <p className="muted small">
        {doc.customerName} · {eur(doc.grossTotal)}
      </p>
      <div className="form-grid">
        <Field label="Recebido por" className="span-2">
          <input value={f.receivedBy} onChange={(e) => setF({ ...f, receivedBy: e.target.value })} placeholder="Nome de quem recebeu" />
        </Field>
        <Field label="Notas" className="span-2">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Ex.: falta 1 caixa, recebido no armazém" />
        </Field>
      </div>
      <Field label="Assinatura do cliente (com o dedo ou o lápis)">
        <SignaturePad onChange={setSig} />
      </Field>
    </Modal>
  );
}

export function DeliveryProofs() {
  const nav = useNavigate();
  const p = usePeriod();
  const { data } = useFin<any[]>('/commercial/deliveries', { view: 'proofs', from: p.from, to: p.to });
  const [show, setShow] = useState<any | null>(null);
  const { data: proof } = useQuery({ queryKey: ['proof', show?.id], queryFn: () => get<any>(`/commercial/deliveries/${show.id}/proof`), enabled: !!show });
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <PageHead title="✍️ Comprovativos de entrega" sub="Entregas confirmadas: quem recebeu, quando e a assinatura do cliente" />
      {p.bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Entregas" value={data.length} fmt={fmtInt} />
            <Kpi label="Com assinatura" value={data.filter((d) => d.hasSignature).length} fmt={fmtInt} />
            <Kpi label="Sem comprovativo" value={data.filter((d) => !d.receivedBy && !d.hasSignature).length} fmt={fmtInt} tone="warn" />
          </KpiGrid>
          <DataTable
            rows={data}
            empty="Sem entregas no período."
            onRow={(d: any) => setShow(d)}
            exportTitle="Comprovativos de entrega"
            columns={[
              { h: 'Documento', r: (d: any) => <strong>{d.fullNumber}</strong> },
              { h: 'Cliente', r: (d: any) => d.customerName },
              { h: 'Entregue em', r: (d: any) => (d.deliveredAt ? dmyhm(d.deliveredAt) : '') },
              { h: 'Recebido por', r: (d: any) => d.receivedBy || <span className="muted">—</span> },
              { h: 'Assinatura', r: (d: any) => (d.hasSignature ? <Badge color="green" label="Sim" /> : <Badge label="Não" />) },
              { h: 'Notas', r: (d: any) => d.deliveryNotes ?? '' },
            ]}
          />
        </>
      )}
      {show && (
        <Modal
          title={`Comprovativo · ${show.fullNumber}`}
          onClose={() => setShow(null)}
          footer={
            <>
              <button className="btn" onClick={() => nav(`/vendas/documentos/${show.id}`)}>
                Abrir documento
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  setEdit(show);
                  setShow(null);
                }}
              >
                Alterar
              </button>
            </>
          }
        >
          {!proof ? (
            <Loading />
          ) : (
            <>
              <table className="kv">
                <tbody>
                  <tr>
                    <th>Cliente</th>
                    <td>{show.customerName}</td>
                  </tr>
                  <tr>
                    <th>Entregue em</th>
                    <td>{proof.deliveredAt ? dmyhm(proof.deliveredAt) : '—'}</td>
                  </tr>
                  <tr>
                    <th>Recebido por</th>
                    <td>{proof.receivedBy || '—'}</td>
                  </tr>
                  <tr>
                    <th>Notas</th>
                    <td>{proof.notes || '—'}</td>
                  </tr>
                </tbody>
              </table>
              {proof.signature ? (
                <img src={proof.signature} alt="Assinatura" style={{ maxWidth: '100%', border: '1px solid #ddd', borderRadius: 8, marginTop: 12, background: '#fff' }} />
              ) : (
                <p className="muted">Sem assinatura.</p>
              )}
            </>
          )}
        </Modal>
      )}
      {edit && <ProofForm doc={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

// ───────────── Devoluções, reclamações e não conformidades ─────────────

const ISSUE_STATUS: Record<string, [string, string]> = {
  OPEN: ['Aberta', 'orange'],
  PROGRESS: ['Em análise', 'blue'],
  RESOLVED: ['Resolvida', 'green'],
  REJECTED: ['Rejeitada', 'gray'],
};
const RESOLUTION: Record<string, string> = { '': '—', CREDIT: 'Crédito (nota de crédito)', REPLACE: 'Substituição', DISCOUNT: 'Desconto na próxima', NONE: 'Sem compensação' };
const ISSUE_TITLE: Record<string, [string, string]> = {
  RET: ['↩️ Devoluções de clientes', 'Mercadoria devolvida pelos clientes — a creditar com nota de crédito (ou a substituir)'],
  CLAIM: ['📣 Reclamações', 'Reclamações de clientes: motivo, tratamento e resolução'],
  NC: ['⚠️ Não conformidades', 'Problemas de qualidade, entrega ou serviço detetados nas vendas'],
};

function IssueForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: meta } = useQuery({ queryKey: ['issue-meta'], queryFn: () => get<any>('/commercial/issues/meta'), staleTime: Infinity });
  const [i, setI] = useState<any>(initial);
  const [cust, setCust] = useState<CustomerRef | null>(initial.customerId ? ({ id: initial.customerId, name: initial.customerName } as CustomerRef) : null);
  const [prod, setProd] = useState<ProductRef | null>(initial.productId ? ({ id: initial.productId, code: '', description: initial.product } as ProductRef) : null);
  const { data: docs = [] } = useQuery({
    queryKey: ['documents', 'issue', cust?.id],
    queryFn: () => get<any[]>('/documents' + qs({ customerId: cust!.id, type: 'FT,FS,FR,GT,GR' })),
    enabled: !!cust && !i.id,
  });
  const { data: ncs = [] } = useQuery({
    queryKey: ['documents', 'nc', i.customerId],
    queryFn: () => get<any[]>('/documents' + qs({ customerId: i.customerId, type: 'NC' })),
    enabled: !!i.id,
  });
  const set = (k: string, v: any) => setI((x: any) => ({ ...x, [k]: v }));
  const save = () =>
    run(async () => {
      if (i.id)
        await put(`/commercial/issues/${i.id}`, {
          status: i.status,
          reason: i.reason,
          description: i.description,
          value: String(Number(String(i.value).replace(',', '.')) || 0),
          resolutionType: i.resolutionType ?? '',
          resolution: i.resolution ?? '',
          creditDocumentId: i.creditDocumentId || null,
        });
      else
        await post('/commercial/issues', {
          kind: i.kind,
          date: i.date,
          customerId: cust!.id,
          documentId: i.documentId || undefined,
          productId: prod?.id,
          reason: i.reason,
          description: i.description,
          quantity: String(Number(String(i.quantity).replace(',', '.')) || 0),
          value: String(Number(String(i.value).replace(',', '.')) || 0),
        });
      qc.invalidateQueries({ queryKey: ['fin'] });
      onClose();
    }, 'Registo guardado');
  return (
    <Modal
      wide
      title={i.id ? `${i.ref} · ${i.customerName}` : `Nova ${ISSUE_TITLE[i.kind][0].replace(/^\S+ /, '').replace(/s$/, '').toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          {i.id && i.kind === 'RET' && !i.creditDocumentId && i.documentId && (
            <Link className="btn" to={`/vendas/novo?type=NC&from=${i.documentId}`}>
              Emitir nota de crédito
            </Link>
          )}
          <button className="btn primary" disabled={busy || (!i.id && !cust)} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        {!i.id && (
          <>
            <Field label="Cliente" className="span-2">
              <CustomerPicker value={cust} onChange={setCust} />
            </Field>
            <Field label="Data">
              <input type="date" value={i.date} onChange={(e) => set('date', e.target.value)} />
            </Field>
            <Field label="Documento de venda">
              <select value={i.documentId ?? ''} onChange={(e) => set('documentId', e.target.value)} disabled={!cust}>
                <option value="">—</option>
                {docs.slice(0, 200).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullNumber} · {dmy(d.date)} · {eur(d.grossTotal)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Artigo" className="span-2">
              <ProductPicker value={prod} onChange={setProd} />
            </Field>
            <Field label="Quantidade">
              <input inputMode="decimal" value={i.quantity} onChange={(e) => set('quantity', e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Motivo">
          <select value={i.reason} onChange={(e) => set('reason', e.target.value)}>
            <option value="">—</option>
            {(meta?.reasons ?? []).map((r: string) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Valor €">
          <input inputMode="decimal" value={i.value} onChange={(e) => set('value', e.target.value)} />
        </Field>
        <Field label="Descrição" className="span-2">
          <textarea value={i.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        {i.id && (
          <>
            <Field label="Estado">
              <select value={i.status} onChange={(e) => set('status', e.target.value)}>
                {Object.entries(ISSUE_STATUS).map(([k, [l]]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Resolução">
              <select value={i.resolutionType ?? ''} onChange={(e) => set('resolutionType', e.target.value)}>
                {Object.entries(RESOLUTION).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Nota de crédito">
              <select value={i.creditDocumentId ?? ''} onChange={(e) => set('creditDocumentId', e.target.value)}>
                <option value="">—</option>
                {ncs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullNumber} · {eur(d.grossTotal)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tratamento / resolução" className="span-2">
              <textarea value={i.resolution ?? ''} onChange={(e) => set('resolution', e.target.value)} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

export function SalesIssues({ kind }: { kind: 'RET' | 'CLAIM' | 'NC' }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState('OPEN,PROGRESS');
  const { data } = useFin<any[]>('/commercial/issues', { kind, status });
  const [edit, setEdit] = useState<any | null>(null);
  const customer = params.get('customer');
  const rows = (data ?? []).filter((i) => !customer || i.customerId === customer);
  const blank = () => ({ kind, date: today(), reason: '', description: '', quantity: '1', value: '0' });
  return (
    <>
      <PageHead title={ISSUE_TITLE[kind][0]} sub={ISSUE_TITLE[kind][1]}>
        {kind === 'RET' && (
          <Link className="btn" to="/vendas/novo?type=GD">
            Guia de devolução
          </Link>
        )}
        <button className="btn primary" onClick={() => setEdit(blank())}>
          + Registar
        </button>
      </PageHead>
      <Tabs
        value={status}
        onChange={setStatus}
        tabs={[
          ['OPEN,PROGRESS', 'Em aberto'],
          ['RESOLVED,REJECTED', 'Fechadas'],
          ['', 'Todas'],
        ]}
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Registos" value={rows.length} fmt={fmtInt} />
            <Kpi label="Valor" value={rows.reduce((a, i) => a + i.value, 0)} invert />
            <Kpi label="Há mais de 15 dias" value={rows.filter((i) => ['OPEN', 'PROGRESS'].includes(i.status) && i.ageDays > 15).length} fmt={fmtInt} tone="warn" />
          </KpiGrid>
          <DataTable
            rows={rows}
            empty="Sem registos."
            onRow={(i: any) => setEdit({ ...i, value: String(i.value) })}
            exportTitle={ISSUE_TITLE[kind][0]}
            columns={[
              { h: 'Nº', r: (i: any) => <strong>{i.ref}</strong> },
              { h: 'Data', r: (i: any) => dmy(i.date) },
              { h: 'Cliente', r: (i: any) => i.customerName },
              { h: 'Documento', r: (i: any) => i.docNumber ?? '' },
              { h: 'Artigo', r: (i: any) => i.product },
              { h: 'Motivo', r: (i: any) => i.reason },
              { h: 'Valor', r: (i: any) => eur(i.value), num: true },
              { h: 'Estado', r: (i: any) => <Badge color={ISSUE_STATUS[i.status][1]} label={ISSUE_STATUS[i.status][0]} /> },
              { h: 'Resolução', r: (i: any) => (i.creditNumber ? `NC ${i.creditNumber}` : (RESOLUTION[i.resolutionType ?? ''] ?? '')) },
            ]}
          />
        </>
      )}
      {edit && <IssueForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function SalesCredits() {
  const nav = useNavigate();
  const { data } = useFin('/commercial/credits');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="💳 Créditos pendentes" sub="O que há a creditar aos clientes e as notas de crédito por regularizar" />
      <KpiGrid>
        <Kpi label="Ocorrências a creditar" value={data.issues.reduce((a: number, i: any) => a + i.value, 0)} sub={`${data.issues.length} registos`} invert />
        <Kpi label="Devoluções sem nota de crédito" value={data.returnGuides.reduce((a: number, d: any) => a + d.grossTotal, 0)} sub={`${data.returnGuides.length} guias`} invert />
        <Kpi
          label="Notas de crédito por regularizar"
          value={data.creditNotes.reduce((a: number, d: any) => a + Math.abs(d.openAmount), 0)}
          sub={`${data.creditNotes.length} documentos`}
        />
      </KpiGrid>
      <h3>Devoluções e reclamações a creditar</h3>
      <DataTable
        rows={data.issues}
        empty="Nada a creditar."
        onRow={(i: any) => nav(`/vendas/devolucoes${i.kind === 'RET' ? '' : i.kind === 'CLAIM' ? '/reclamacoes' : '/nao-conformidades'}?customer=${i.customerId}`)}
        columns={[
          { h: 'Nº', r: (i: any) => i.ref },
          { h: 'Data', r: (i: any) => dmy(i.date) },
          { h: 'Cliente', r: (i: any) => i.customerName },
          { h: 'Documento', r: (i: any) => i.docNumber ?? '' },
          { h: 'Motivo', r: (i: any) => i.reason },
          { h: 'Valor', r: (i: any) => eur(i.value), num: true },
          {
            h: '',
            r: (i: any) =>
              i.documentId && (
                <Link className="btn small" to={`/vendas/novo?type=NC&from=${i.documentId}`} onClick={(e) => e.stopPropagation()}>
                  Nota de crédito
                </Link>
              ),
          },
        ]}
      />
      <h3>Guias de devolução sem nota de crédito</h3>
      <DataTable
        rows={data.returnGuides}
        empty="Todas as devoluções estão creditadas."
        onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
        columns={[
          { h: 'Guia', r: (d: any) => d.fullNumber },
          { h: 'Data', r: (d: any) => dmy(d.date) },
          { h: 'Cliente', r: (d: any) => d.customerName },
          { h: 'Valor', r: (d: any) => eur(d.grossTotal), num: true },
        ]}
      />
      <h3>Notas de crédito por regularizar</h3>
      <DataTable
        rows={data.creditNotes}
        empty="Sem notas de crédito por regularizar."
        onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
        columns={[
          { h: 'Nota de crédito', r: (d: any) => d.fullNumber },
          { h: 'Data', r: (d: any) => dmy(d.date) },
          { h: 'Cliente', r: (d: any) => d.customerName },
          { h: 'Valor', r: (d: any) => eur(d.grossTotal), num: true },
          { h: 'Por regularizar', r: (d: any) => eur(Math.abs(d.openAmount)), num: true },
        ]}
      />
    </>
  );
}
