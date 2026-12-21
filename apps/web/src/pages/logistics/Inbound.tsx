import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DataTable, Field, Loading, Modal, PageHead, PrintPage, ProductPicker, type ProductRef, SupplierPicker, type SupplierRef, Tabs, useAction } from '../../components/ui';
import { get, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, localDateTime, toDate } from '../../lib/format';
import { Bar, d2, hm, q2, St, useWarehouses, useWms, useWmsRefresh, WhSelect } from './common';

const FLOW = ['PREVISTA', 'AGENDADA', 'DESCARGA', 'CONFERIDA', 'QUALIDADE', 'ARRUMACAO', 'FECHADA'];

// ───────────── Receções previstas ─────────────

export function ExpectedReceipts() {
  const nav = useNavigate();
  const { data } = useWms('/wms/inbound/expected');
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const whs = useWarehouses();
  const fromOrder = (o: any) =>
    run(async () => {
      const r = await post<any>('/wms/inbound/receipts', { orderId: o.id, warehouseId: o.warehouseId || whs[0]?.id });
      refresh();
      nav(`/logistica/rececoes/${r.id}`);
    }, `Receção criada a partir da encomenda ${o.number}`);
  return (
    <>
      <PageHead title="📅 Receções previstas" sub="Encomendas a fornecedores ainda por receber e receções em curso. Crie a receção (ASN) a partir da encomenda." />
      <h3>Encomendas por receber</h3>
      <DataTable
        rows={data?.orders}
        empty="Não há encomendas a fornecedores em aberto."
        rowClass={(o: any) => (o.late ? 'warn' : '')}
        columns={[
          { h: 'Encomenda', r: (o: any) => <strong>{o.number}</strong> },
          { h: 'Fornecedor', r: (o: any) => o.supplier },
          { h: 'Data', r: (o: any) => d2(o.date) },
          {
            h: 'Prevista',
            r: (o: any) => (
              <span>
                {d2(o.expectedDate)}
                {o.late ? ' ⚠️ atrasada' : ''}
              </span>
            ),
          },
          { h: 'Estado', r: (o: any) => (o.stage === 'SHIPPED' ? '🚚 Expedida pelo fornecedor' : (o.stage ?? '')) },
          { h: 'Linhas', r: (o: any) => o.lines, num: true },
          { h: 'Por receber', r: (o: any) => q2(o.pending), num: true },
          { h: 'Valor', r: (o: any) => eur(o.value), num: true },
          {
            h: '',
            r: (o: any) => (
              <button className="btn small primary" disabled={busy} onClick={() => fromOrder(o)}>
                Criar receção
              </button>
            ),
          },
        ]}
      />
      <h3>Receções em curso</h3>
      <ReceiptTable rows={data?.receipts} />
    </>
  );
}

function ReceiptTable({ rows }: { rows: any[] | undefined }) {
  const nav = useNavigate();
  return (
    <DataTable
      rows={rows}
      empty="Sem receções."
      exportTitle="Receções"
      onRow={(r: any) => nav(`/logistica/rececoes/${r.id}`)}
      rowClass={(r: any) => (r.status === 'ANULADA' ? 'cancelled' : '')}
      columns={[
        { h: 'N.º', r: (r: any) => <strong>{r.number}</strong> },
        { h: 'Estado', r: (r: any) => <St s={r.status} /> },
        { h: 'Fornecedor', r: (r: any) => r.supplier ?? '' },
        { h: 'ASN / guia', r: (r: any) => r.asnRef ?? '' },
        { h: 'Encomenda', r: (r: any) => r.order ?? '' },
        { h: 'Armazém', r: (r: any) => r.warehouse },
        { h: 'Prevista / agendada', r: (r: any) => (r.scheduledAt ? `${hm(r.scheduledAt)}${r.dock ? ` · ${r.dock}` : ''}` : d2(r.expectedDate)) },
        { h: 'Linhas', r: (r: any) => r.lines, num: true },
        { h: 'Previsto', r: (r: any) => q2(r.expected), num: true },
        { h: 'Recebido', r: (r: any) => q2(r.received), num: true },
        { h: 'Danos', r: (r: any) => (r.damaged ? q2(r.damaged) : ''), num: true },
        { h: 'Arrumado', r: (r: any) => q2(r.stored), num: true },
        { h: 'Entrada', r: (r: any) => r.entry ?? '' },
      ]}
    />
  );
}

// ───────────── Receções (ASN) ─────────────

export function Receipts() {
  const [st, setSt] = useState<'open' | 'all' | string>('open');
  const { data } = useWms<any[]>('/wms/inbound/receipts', st === 'open' ? { open: '1' } : st === 'all' ? {} : { status: st });
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHead title="📦 Receções (ASN)" sub="Aviso de expedição, agendamento, descarga, conferência, qualidade, entrada em stock e arrumação">
        <button className="btn primary" onClick={() => setAdd(true)}>
          + Receção
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['open', 'Em curso'],
          ['AGENDADA', 'Agendadas'],
          ['DESCARGA', 'Em descarga'],
          ['QUALIDADE', 'Qualidade'],
          ['ARRUMACAO', 'Por arrumar'],
          ['FECHADA', 'Fechadas'],
          ['all', 'Todas'],
        ]}
        value={st}
        onChange={setSt}
      />
      <ReceiptTable rows={data} />
      {add && <NewReceipt onClose={() => setAdd(false)} />}
    </>
  );
}

function NewReceipt({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const whs = useWarehouses();
  const [f, setF] = useState<any>({ warehouseId: '', supplier: null as SupplierRef | null, asnRef: '', carrier: '', plate: '', expectedDate: '', pallets: '', notes: '' });
  const [lines, setLines] = useState<Array<{ product: ProductRef | null; expectedQty: string; lotCode: string; harvest: string; expiryDate: string }>>([
    { product: null, expectedQty: '', lotCode: '', harvest: '', expiryDate: '' },
  ]);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  useEffect(() => {
    if (!f.warehouseId && whs[0]) setF((x: any) => ({ ...x, warehouseId: whs[0].id }));
  }, [whs, f.warehouseId]);
  const ok = lines.filter((l) => l.product && Number(l.expectedQty) > 0);
  const save = () =>
    run(async () => {
      const r = await post<any>('/wms/inbound/receipts', {
        warehouseId: f.warehouseId,
        supplierId: f.supplier?.id ?? null,
        asnRef: f.asnRef,
        carrier: f.carrier,
        plate: f.plate,
        expectedDate: f.expectedDate || null,
        pallets: Number(f.pallets) || 0,
        notes: f.notes,
        lines: ok.map((l) => ({
          productId: l.product!.id,
          expectedQty: l.expectedQty.replace(',', '.'),
          lotCode: l.lotCode,
          harvest: l.harvest,
          expiryDate: l.expiryDate || null,
        })),
      });
      refresh();
      onClose();
      nav(`/logistica/rececoes/${r.id}`);
    }, 'Receção criada');
  const upd = (i: number, k: string, v: unknown) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <Modal
      title="Nova receção (aviso de expedição)"
      wide
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !ok.length || !f.warehouseId} onClick={save}>
          Criar receção
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Armazém">
          <select value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}>
            {whs.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fornecedor">
          <SupplierPicker value={f.supplier} onChange={(s) => setF({ ...f, supplier: s })} />
        </Field>
        <Field label="N.º ASN / guia do fornecedor">
          <input value={f.asnRef} onChange={(e) => setF({ ...f, asnRef: e.target.value })} />
        </Field>
        <Field label="Data prevista">
          <input type="date" value={f.expectedDate} onChange={(e) => setF({ ...f, expectedDate: e.target.value })} />
        </Field>
        <Field label="Transportador">
          <input value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} />
        </Field>
        <Field label="Matrícula">
          <input value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Paletes">
          <input inputMode="numeric" value={f.pallets} onChange={(e) => setF({ ...f, pallets: e.target.value })} />
        </Field>
      </div>
      <h3>Artigos</h3>
      {lines.map((l, i) => (
        <div key={i} className="form-grid" style={{ marginBottom: 8, alignItems: 'end' }}>
          <Field label="Artigo" className="span-2">
            <ProductPicker value={l.product} onChange={(p) => upd(i, 'product', p)} />
          </Field>
          <Field label="Quantidade">
            <input inputMode="decimal" value={l.expectedQty} onChange={(e) => upd(i, 'expectedQty', e.target.value)} />
          </Field>
          <Field label="Lote">
            <input value={l.lotCode} onChange={(e) => upd(i, 'lotCode', e.target.value)} />
          </Field>
          <Field label="Colheita">
            <input value={l.harvest} onChange={(e) => upd(i, 'harvest', e.target.value)} />
          </Field>
          <Field label="Validade">
            <input type="date" value={l.expiryDate} onChange={(e) => upd(i, 'expiryDate', e.target.value)} />
          </Field>
        </div>
      ))}
      <button className="btn small" onClick={() => setLines([...lines, { product: null, expectedQty: '', lotCode: '', harvest: '', expiryDate: '' }])}>
        + artigo
      </button>
    </Modal>
  );
}

export function ReceiptView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: r } = useWms(`/wms/inbound/receipts/${id}`);
  const docks = (useWms<any[]>('/wms/docks').data ?? []).filter((d) => d.active && d.type !== 'OUT');
  const [lines, setLines] = useState<any[]>([]);
  const [sched, setSched] = useState<any>(null);
  const [labels, setLabels] = useState<any>(null);
  const [pallets, setPallets] = useState('');
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  useEffect(() => {
    if (r)
      setLines(
        r.lines.map((l: any) => ({
          ...l,
          receivedQty: l.receivedQty ?? l.expectedQty,
          damagedQty: l.damagedQty ?? 0,
          lotCode: l.lotCode ?? '',
          harvest: l.harvest ?? '',
          expiryDate: l.expiryDate ?? '',
          qcStatus: l.qcStatus || 'OK',
          qcNote: l.qcNote ?? '',
        })),
      );
    if (r) setPallets(String(r.pallets ?? ''));
  }, [r]);
  if (!r) return <Loading />;
  const act = (path: string, body: unknown, msg: string) =>
    run(async () => {
      await post(`/wms/inbound/receipts/${id}/${path}`, body);
      refresh();
    }, msg);
  const upd = (i: number, k: string, v: unknown) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const canCheck = ['PREVISTA', 'AGENDADA', 'DESCARGA', 'CONFERIDA', 'QUALIDADE'].includes(r.status);
  const canQc = ['CONFERIDA', 'QUALIDADE'].includes(r.status);
  const step = FLOW.indexOf(r.status);
  return (
    <>
      <PageHead
        title={`Receção n.º ${r.number}`}
        sub={`${r.supplier ?? 'Sem fornecedor'} · ${r.warehouse}${r.asnRef ? ` · ASN ${r.asnRef}` : ''}${r.order ? ` · encomenda ${r.order}` : ''}`}
      >
        <button className="btn" onClick={() => nav('/logistica/rececoes')}>
          ← Receções
        </button>
        <button className="btn" onClick={() => run(async () => setLabels(await get(`/wms/inbound/receipts/${id}/labels`)))}>
          🏷️ Etiquetas
        </button>
      </PageHead>
      <div className="card row" style={{ gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {r.status === 'ANULADA' ? (
          <St s="ANULADA" />
        ) : (
          FLOW.map((s, i) => (
            <span key={s} style={{ opacity: i <= step ? 1 : 0.4 }}>
              {i > 0 && ' → '}
              {i === step ? (
                <St s={s} />
              ) : (
                <span className="small">
                  {i < step ? '✓ ' : ''}
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </span>
              )}
            </span>
          ))
        )}
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Prevista">
            <div>{d2(r.expectedDate)}</div>
          </Field>
          <Field label="Agendada">
            <div>
              {r.scheduledAt ? hm(r.scheduledAt) : '—'} {r.dock ? `· cais ${r.dock}` : ''}
            </div>
          </Field>
          <Field label="Chegada">
            <div>{hm(r.arrivedAt)}</div>
          </Field>
          <Field label="Conferida">
            <div>{hm(r.checkedAt)}</div>
          </Field>
          <Field label="Transporte">
            <div>{[r.carrier, r.plate].filter(Boolean).join(' · ') || '—'}</div>
          </Field>
          <Field label="Entrada de stock">
            <div>{r.entry ?? '—'}</div>
          </Field>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {['PREVISTA', 'AGENDADA'].includes(r.status) && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() => setSched({ scheduledAt: r.scheduledAt ? localDateTime(toDate(r.scheduledAt)) : localDateTime(), dockId: r.dockId ?? '', durationMin: 60 })}
              >
                📅 Agendar descarga
              </button>
              <button className="btn primary" disabled={busy} onClick={() => act('arrive', {}, 'Chegada registada: em descarga')}>
                🚛 Chegou: iniciar descarga
              </button>
            </>
          )}
          {r.status === 'CONFERIDA' && can('MANAGER') && (
            <button className="btn primary" disabled={busy} onClick={() => act('receive', {}, 'Entrada em stock feita: pronta para arrumar')}>
              ✅ Dar entrada em stock
            </button>
          )}
          {r.status === 'ARRUMACAO' && (
            <button className="btn primary" onClick={() => nav('/logistica/arrumacao')}>
              📥 Arrumar
            </button>
          )}
          {!['FECHADA', 'ANULADA', 'ARRUMACAO'].includes(r.status) && can('MANAGER') && (
            <button className="btn" disabled={busy} onClick={() => confirm('Anular esta receção?') && act('cancel', {}, 'Receção anulada')}>
              Anular
            </button>
          )}
        </div>
      </div>
      <h3>{canCheck ? 'Descarga e conferência' : 'Linhas'}</h3>
      <DataTable
        rows={lines}
        noExport
        columns={[
          { h: 'Artigo', r: (l: any) => `${l.code} ${l.description}` },
          { h: 'Previsto', r: (l: any) => q2(l.expectedQty), num: true },
          {
            h: 'Recebido',
            r: (l: any) =>
              canCheck ? (
                <input style={{ width: 70 }} inputMode="decimal" value={l.receivedQty} onChange={(e) => upd(lines.indexOf(l), 'receivedQty', e.target.value)} />
              ) : (
                q2(l.receivedQty)
              ),
          },
          {
            h: 'Danificado',
            r: (l: any) =>
              canCheck ? (
                <input style={{ width: 60 }} inputMode="decimal" value={l.damagedQty} onChange={(e) => upd(lines.indexOf(l), 'damagedQty', e.target.value)} />
              ) : (
                q2(l.damagedQty)
              ),
          },
          {
            h: 'Lote',
            r: (l: any) =>
              canCheck ? (
                <input style={{ width: 90 }} placeholder={l.lotControl ? 'obrigatório' : ''} value={l.lotCode} onChange={(e) => upd(lines.indexOf(l), 'lotCode', e.target.value)} />
              ) : (
                l.lotCode
              ),
          },
          {
            h: 'Colheita',
            r: (l: any) => (canCheck ? <input style={{ width: 60 }} value={l.harvest} onChange={(e) => upd(lines.indexOf(l), 'harvest', e.target.value)} /> : l.harvest),
          },
          {
            h: 'Validade',
            r: (l: any) => (canCheck ? <input type="date" value={l.expiryDate ?? ''} onChange={(e) => upd(lines.indexOf(l), 'expiryDate', e.target.value)} /> : d2(l.expiryDate)),
          },
          {
            h: 'Qualidade',
            r: (l: any) =>
              canQc ? (
                <select value={l.qcStatus} onChange={(e) => upd(lines.indexOf(l), 'qcStatus', e.target.value)}>
                  <option value="OK">OK</option>
                  <option value="QUARENTENA">Quarentena</option>
                  <option value="REJEITADO">Rejeitado</option>
                </select>
              ) : (
                l.qcStatus || ''
              ),
          },
          { h: 'Arrumado', r: (l: any) => q2(l.putawayQty + l.crossDockQty), num: true },
        ]}
      />
      <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'end' }}>
        {canCheck && (
          <>
            <Field label="Paletes">
              <input style={{ width: 70 }} inputMode="numeric" value={pallets} onChange={(e) => setPallets(e.target.value)} />
            </Field>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                act(
                  'check',
                  {
                    pallets: Number(pallets) || 0,
                    lines: lines.map((l) => ({
                      id: l.id,
                      receivedQty: String(l.receivedQty || 0).replace(',', '.'),
                      damagedQty: String(l.damagedQty || 0).replace(',', '.'),
                      lotCode: l.lotCode,
                      harvest: l.harvest,
                      expiryDate: l.expiryDate || null,
                    })),
                  },
                  'Conferência registada',
                )
              }
            >
              ✔️ Registar conferência
            </button>
          </>
        )}
        {canQc && (
          <button
            className="btn"
            disabled={busy}
            onClick={() => act('qc', { lines: lines.map((l) => ({ id: l.id, qcStatus: l.qcStatus, qcNote: l.qcNote })) }, 'Controlo de qualidade registado')}
          >
            🔬 Registar controlo de qualidade
          </button>
        )}
      </div>
      {sched && (
        <Modal
          title="Agendar descarga"
          onClose={() => setSched(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post(`/wms/inbound/receipts/${id}/schedule`, {
                    scheduledAt: new Date(sched.scheduledAt).toISOString(),
                    dockId: sched.dockId || null,
                    durationMin: Number(sched.durationMin) || 60,
                  });
                  setSched(null);
                  refresh();
                }, 'Descarga agendada')
              }
            >
              Agendar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Data e hora">
              <input type="datetime-local" value={sched.scheduledAt} onChange={(e) => setSched({ ...sched, scheduledAt: e.target.value })} />
            </Field>
            <Field label="Cais">
              <select value={sched.dockId} onChange={(e) => setSched({ ...sched, dockId: e.target.value })}>
                <option value="">(a definir)</option>
                {docks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.warehouse} · {d.code} {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Duração (min)">
              <input inputMode="numeric" value={sched.durationMin} onChange={(e) => setSched({ ...sched, durationMin: e.target.value })} />
            </Field>
          </div>
          <p className="muted small">A marcação aparece também no parque (YMS) e o cais fica reservado.</p>
        </Modal>
      )}
      {labels && <LabelSheet data={labels} onClose={() => setLabels(null)} />}
    </>
  );
}

function LabelSheet({ data, onClose }: { data: any; onClose: () => void }) {
  return (
    <Modal title={`Etiquetas da receção ${data.receipt}`} wide onClose={onClose} footer={<PrintPage title={`Etiquetas ${data.receipt}`} />}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
        {data.labels.map((l: any, i: number) => (
          <div key={i} style={{ border: '2px solid #333', borderRadius: 6, padding: 10, breakInside: 'avoid', background: '#fff', color: '#000' }}>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{l.code}</div>
            <div className="small">{l.description}</div>
            <div style={{ fontSize: 22, fontWeight: 700, margin: '6px 0' }}>
              {q2(l.quantity)} {l.unit}
            </div>
            <div className="small">
              {l.lot && <>Lote {l.lot} · </>}
              {l.harvest && <>Colheita {l.harvest} · </>}
              {l.expiryDate && <>Val. {d2(l.expiryDate)}</>}
            </div>
            <div style={{ fontFamily: 'monospace', letterSpacing: 2, fontSize: 13, marginTop: 6 }}>||| {l.sscc} |||</div>
            <div className="small muted">
              Receção {l.receipt} · {l.index} {l.supplier ? `· ${l.supplier}` : ''}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ───────────── Arrumação (putaway) ─────────────

export function Putaway() {
  const { data } = useWms<any[]>('/wms/inbound/putaway');
  const [wh, setWh] = useState('');
  const [sel, setSel] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const rows = (data ?? []).filter((r) => !wh || r.warehouseId === wh);
  const go = (r: any, toBinId: string, quantity: string) =>
    run(async () => {
      await post('/wms/inbound/putaway', {
        warehouseId: r.warehouseId,
        productId: r.productId,
        lotId: r.lotId,
        fromBinId: r.binId,
        toBinId,
        quantity: quantity.replace(',', '.'),
        receiptLineId: r.receiptLineId,
        taskId: r.taskId,
      });
      setSel(null);
      refresh();
    }, `${r.code} arrumado`);
  const all = () =>
    run(
      async () => {
        let n = 0;
        for (const r of rows.filter((x) => x.suggestion)) {
          await post('/wms/inbound/putaway', {
            warehouseId: r.warehouseId,
            productId: r.productId,
            lotId: r.lotId,
            fromBinId: r.binId,
            toBinId: r.suggestion.binId,
            quantity: String(r.quantity),
            receiptLineId: r.receiptLineId,
            taskId: r.taskId,
          });
          n++;
        }
        refresh();
        return n;
      },
      (n) => `${n} linha(s) arrumada(s) nas posições sugeridas`,
    );
  return (
    <>
      <PageHead title="📥 Arrumação (putaway)" sub="O que está na zona de receção e a posição sugerida pela estratégia de arrumação (ABC, proximidade, consolidação, posição fixa)">
        {rows.some((r) => r.suggestion) && (
          <button className="btn primary" disabled={busy} onClick={all}>
            Arrumar tudo nas sugeridas
          </button>
        )}
      </PageHead>
      <Bar>
        <WhSelect value={wh} onChange={setWh} />
      </Bar>
      <DataTable
        rows={data ? rows : undefined}
        empty="Nada por arrumar. 👍"
        columns={[
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Lote', r: (r: any) => r.lot ?? '' },
          { h: 'Validade', r: (r: any) => d2(r.expiryDate) },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          { h: 'Há', r: (r: any) => `${r.days} d`, num: true },
          {
            h: 'Sugestão',
            r: (r: any) =>
              r.suggestion ? (
                <span>
                  <strong>{r.suggestion.code}</strong> <span className="muted small">{r.suggestion.why}</span>
                </span>
              ) : (
                <span className="muted">sem posição livre</span>
              ),
          },
          {
            h: '',
            r: (r: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                {r.suggestion && (
                  <button className="btn small primary" disabled={busy} onClick={() => go(r, r.suggestion.binId, String(r.quantity))}>
                    Arrumar
                  </button>
                )}
                <button className="btn small" onClick={() => setSel({ r, toBinId: r.suggestion?.binId ?? '', quantity: String(r.quantity) })}>
                  Outra…
                </button>
              </span>
            ),
          },
        ]}
      />
      {sel && <PutawayModal sel={sel} setSel={setSel} busy={busy} go={go} />}
    </>
  );
}

function PutawayModal({ sel, setSel, busy, go }: { sel: any; setSel: (v: any) => void; busy: boolean; go: (r: any, to: string, q: string) => void }) {
  const bins = useWms<any[]>('/wms/bins', { warehouseId: sel.r.warehouseId }).data ?? [];
  return (
    <Modal
      title={`Arrumar ${sel.r.code}`}
      onClose={() => setSel(null)}
      footer={
        <button className="btn primary" disabled={busy || !sel.toBinId || !(Number(sel.quantity) > 0)} onClick={() => go(sel.r, sel.toBinId, sel.quantity)}>
          Arrumar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Posição de destino">
          <select value={sel.toBinId} onChange={(e) => setSel({ ...sel, toBinId: e.target.value })}>
            <option value="">—</option>
            {bins
              .filter((b) => b.type !== 'ESPECIAL' && !b.blocked && b.active)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.zoneName ?? ''} {b.items ? `(${b.items})` : '(livre)'}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Quantidade">
          <input inputMode="decimal" value={sel.quantity} onChange={(e) => setSel({ ...sel, quantity: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

// ───────────── Cross-docking ─────────────

export function CrossDock() {
  const { data } = useWms<any[]>('/wms/inbound/cross-dock');
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <PageHead
        title="🔀 Cross-docking"
        sub="Mercadoria acabada de chegar que já tem encomendas de clientes à espera: passa diretamente da receção para a expedição, sem arrumar"
      />
      <DataTable
        rows={data}
        empty="Nada para cross-docking: não há encomendas à espera dos artigos recebidos."
        columns={[
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Lote', r: (r: any) => r.lot ?? '' },
          { h: 'Na receção', r: (r: any) => q2(r.available), num: true },
          { h: 'Em espera', r: (r: any) => q2(r.waiting), num: true },
          { h: 'Encomendas', r: (r: any) => <span className="small">{r.orders}</span> },
          { h: 'Clientes', r: (r: any) => <span className="small">{r.customers}</span> },
          { h: 'Desde', r: (r: any) => d2(r.since) },
          {
            h: '',
            r: (r: any) => (
              <button
                className="btn small primary"
                disabled={busy}
                onClick={() =>
                  run(
                    async () => {
                      await post('/wms/inbound/cross-dock', {
                        warehouseId: r.warehouseId,
                        productId: r.productId,
                        lotId: r.lotId,
                        quantity: String(r.suggested),
                        receiptLineId: r.receiptLineId,
                      });
                      refresh();
                    },
                    `${q2(r.suggested)} × ${r.code} passados para a expedição e reservados`,
                  )
                }
              >
                Passar {q2(r.suggested)} para expedição
              </button>
            ),
          },
        ]}
      />
    </>
  );
}
