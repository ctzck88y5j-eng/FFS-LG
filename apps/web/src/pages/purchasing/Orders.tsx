import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, SupplierPicker, type SupplierRef, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { dmy, eur, qty, today } from '../../lib/format';
import { n, pctTxt, useFin, usePeriod } from '../finance/common';
import { STAGES } from '../Purchases';

const STAGE_COLOR: Record<string, string> = { '': 'orange', SENT: 'blue', CONFIRMED: 'teal', SHIPPED: 'purple' };

function StageBadge({ r }: { r: any }) {
  if (r.approvalStatus === 'P') return <Badge color="orange" label="Por aprovar" />;
  if (r.approvalStatus === 'R') return <Badge color="red" label="Recusada" />;
  if (r.status === 'F') return <Badge color="green" label="Recebida" />;
  if (r.status === 'A') return <Badge color="red" label="Anulada" />;
  return <Badge color={STAGE_COLOR[r.stage] ?? ''} label={STAGES[r.stage] ?? r.stage} />;
}

function StageModal({ row, onClose }: { row: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [stage, setStage] = useState(row.stage || 'SENT');
  const [date, setDate] = useState(today());
  const [eta, setEta] = useState(row.expectedDate ?? '');
  const [tracking, setTracking] = useState(row.tracking ?? '');
  const save = () =>
    run(async () => {
      await post(`/purchasing/orders/${row.id}/stage`, { stage, date, expectedDate: eta || undefined, tracking });
      qc.invalidateQueries();
      onClose();
    }, 'Encomenda atualizada');
  return (
    <Modal
      title={`Seguimento · ${row.fullNumber}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="seg" style={{ marginBottom: 12 }}>
        {Object.entries(STAGES).map(([k, l]) => (
          <button key={k} className={stage === k ? 'active' : ''} onClick={() => setStage(k)}>
            {l}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <Field label="Data">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Entrega prevista">
          <input type="date" value={eta} onChange={(e) => setEta(e.target.value)} />
        </Field>
        <Field label="Transportadora / n.º de seguimento">
          <input value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={100} />
        </Field>
      </div>
    </Modal>
  );
}

/** Lista de encomendas a fornecedor por fase */
export function OrdersView({ view }: { view: 'pending' | 'transit' | 'history' }) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const p = usePeriod(`${today().slice(0, 4)}-01-01`);
  const params = view === 'history' ? { view, from: p.from, to: p.to } : { view };
  const { data } = useFin('/purchasing/orders', params);
  const [stageRow, setStageRow] = useState<any>(null);
  const late = sp.get('late') === '1';
  const stage = sp.get('stage');
  const all: any[] | undefined = data;
  const rows = all?.filter((r) => (!late || r.isLate) && (stage !== 'none' || (!r.stage && r.approvalStatus !== 'P' && r.approvalStatus !== 'R')));
  const toggle = (k: string, v: string) => {
    const x = new URLSearchParams(sp);
    if (x.get(k) === v) x.delete(k);
    else x.set(k, v);
    setSp(x, { replace: true });
  };
  const title = { pending: '⏳ Encomendas pendentes', transit: '🚚 Encomendas em trânsito', history: '🗂️ Histórico de encomendas' }[view];
  const sub = {
    pending: 'Encomendas a fornecedor com mercadoria por receber — por aprovar, por enviar, enviadas ou confirmadas (as já expedidas estão em «Encomendas em trânsito»)',
    transit: 'Encomendas que o fornecedor já expediu: siga a entrega prevista e registe a receção quando chegar',
    history: 'Todas as encomendas a fornecedor do período, com o prazo real de entrega e a percentagem recebida',
  }[view];
  return (
    <>
      <PageHead title={title} sub={sub}>
        <Link className="btn primary" to="/compras/novo?type=ECF">
          + Nova encomenda
        </Link>
      </PageHead>
      {view === 'history' && p.bar}
      {all && view !== 'history' && (
        <KpiGrid>
          <Kpi label="Encomendas" value={all.length} fmt={fmtInt} sub={eur(all.reduce((a, r) => a + n(r.pending), 0)) + ' por receber'} />
          <Kpi
            label="Em atraso"
            value={all.filter((r) => r.isLate).length}
            fmt={fmtInt}
            tone={all.some((r) => r.isLate) ? 'bad' : 'good'}
            onClick={() => toggle('late', '1')}
            hint="Entrega prevista ultrapassada"
          />
          {view === 'pending' && (
            <>
              <Kpi
                label="Por enviar ao fornecedor"
                value={all.filter((r) => !r.stage && !['P', 'R'].includes(r.approvalStatus)).length}
                fmt={fmtInt}
                onClick={() => toggle('stage', 'none')}
              />
              <Kpi label="Por aprovar" value={all.filter((r) => r.approvalStatus === 'P').length} fmt={fmtInt} onClick={() => nav('/compras/aprovacoes/pendentes')} />
            </>
          )}
        </KpiGrid>
      )}
      {(late || stage) && (
        <div className="row" style={{ gap: 6, marginBottom: 8 }}>
          {late && (
            <button className="btn small primary" onClick={() => toggle('late', '1')}>
              Só em atraso ✕
            </button>
          )}
          {stage === 'none' && (
            <button className="btn small primary" onClick={() => toggle('stage', 'none')}>
              Só por enviar ✕
            </button>
          )}
        </div>
      )}
      <DataTable
        rows={rows}
        empty={view === 'transit' ? 'Nenhuma encomenda em trânsito.' : 'Sem encomendas.'}
        onRow={(r: any) => nav(`/compras/documentos/${r.id}`)}
        rowClass={(r: any) => (r.isLate ? 'row-warn' : '')}
        columns={[
          { h: 'Número', r: (r: any) => r.fullNumber },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          {
            h: 'Entrega prevista',
            r: (r: any) =>
              r.expectedDate ? (
                <span style={{ color: r.isLate ? 'var(--red)' : undefined }}>
                  {dmy(r.expectedDate)}
                  {r.isLate ? ` (+${r.lateDays} d)` : ''}
                </span>
              ) : (
                '—'
              ),
          },
          { h: 'Estado', r: (r: any) => <StageBadge r={r} /> },
          { h: 'Seguimento', r: (r: any) => r.tracking || '—' },
          { h: 'Total', r: (r: any) => eur(r.grossTotal), num: true },
          { h: 'Recebido', r: (r: any) => pctTxt(r.receivedPct, 0), num: true },
          ...(view === 'history'
            ? [
                { h: 'Última receção', r: (r: any) => (r.lastReception ? dmy(r.lastReception) : '—') },
                { h: 'Prazo real', r: (r: any) => (r.leadDays != null && r.lastReception ? `${r.leadDays} d` : '—'), num: true },
              ]
            : [
                { h: 'Por receber', r: (r: any) => eur(r.pending), num: true },
                {
                  h: '',
                  r: (r: any) =>
                    r.status === 'N' && !['P', 'R'].includes(r.approvalStatus) ? (
                      <span className="row" style={{ gap: 4 }}>
                        <button
                          className="btn small"
                          onClick={(e) => {
                            e.stopPropagation();
                            setStageRow(r);
                          }}
                        >
                          Seguimento
                        </button>
                        <button
                          className="btn small primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            nav(`/compras/novo?type=VGR&from=${r.id}`);
                          }}
                        >
                          Receber
                        </button>
                      </span>
                    ) : null,
                },
              ]),
        ]}
      />
      {stageRow && <StageModal row={stageRow} onClose={() => setStageRow(null)} />}
    </>
  );
}

// ───────────── Receção de mercadorias ─────────────

export function PendingReceptions() {
  const nav = useNavigate();
  const { data } = useFin('/purchasing/receptions/pending');
  const rows: any[] | undefined = data;
  const orders = new Map<string, any[]>();
  (rows ?? []).forEach((r) => orders.set(r.id, [...(orders.get(r.id) ?? []), r]));
  return (
    <>
      <PageHead title="📦 Receções pendentes" sub="Artigos encomendados que ainda não chegaram, por encomenda — toque em Receber para registar a guia do fornecedor" />
      {rows && (
        <KpiGrid>
          <Kpi label="Encomendas por receber" value={orders.size} fmt={fmtInt} />
          <Kpi label="Linhas pendentes" value={rows.length} fmt={fmtInt} />
          <Kpi label="Valor por receber" value={rows.reduce((a, r) => a + n(r.value), 0)} />
          <Kpi label="Linhas em atraso" value={rows.filter((r) => r.lateDays > 0).length} fmt={fmtInt} tone={rows.some((r) => r.lateDays > 0) ? 'bad' : 'good'} />
        </KpiGrid>
      )}
      {!rows ? (
        <Loading />
      ) : !rows.length ? (
        <div className="card empty">Não há mercadoria por receber.</div>
      ) : (
        [...orders.values()].map((ls) => {
          const o = ls[0];
          return (
            <section key={o.id} className="card" style={{ marginBottom: 12 }}>
              <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Link to={`/compras/documentos/${o.id}`}>
                  <strong>{o.fullNumber}</strong>
                </Link>
                <span>{o.supplierName}</span>
                <span className="muted small">
                  encomendada a {dmy(o.date)}
                  {o.expectedDate ? ` · prevista ${dmy(o.expectedDate)}` : ''}
                  {o.tracking ? ` · ${o.tracking}` : ''}
                </span>
                {o.lateDays > 0 && <Badge color="red" label={`${o.lateDays} dias de atraso`} />}
                {o.stage && <Badge color={STAGE_COLOR[o.stage]} label={STAGES[o.stage]} />}
                <span style={{ flex: 1 }} />
                <button className="btn small primary" onClick={() => nav(`/compras/novo?type=VGR&from=${o.id}`)}>
                  Receber
                </button>
                <button className="btn small" onClick={() => nav(`/compras/novo?type=VFT&from=${o.id}`)}>
                  Fatura direta
                </button>
              </div>
              <table className="mt">
                <thead>
                  <tr>
                    <th>Artigo</th>
                    <th className="num">Encomendado</th>
                    <th className="num">Recebido</th>
                    <th className="num">Falta</th>
                    <th className="num">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {ls.map((l) => (
                    <tr key={l.lineId}>
                      <td>
                        {l.code} · {l.description}
                      </td>
                      <td className="num">
                        {qty(l.ordered)} {l.unit}
                      </td>
                      <td className="num">{qty(l.received)}</td>
                      <td className="num">
                        <strong>{qty(l.pending)}</strong>
                      </td>
                      <td className="num">{eur(l.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })
      )}
    </>
  );
}

export function GoodsCheck() {
  const nav = useNavigate();
  const p = usePeriod(new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10));
  const { data: d } = useFin('/purchasing/receptions/check', { from: p.from, to: p.to });
  const [onlyDiff, setOnlyDiff] = useState(true);
  const [nc, setNc] = useState<any>(null);
  return (
    <>
      <PageHead title="🔎 Conferência de mercadorias" sub="Quantidade recebida face à guia do fornecedor e à encomenda — as diferenças geram não conformidades" />
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Receções" value={d.totals.documents} fmt={fmtInt} />
            <Kpi
              label="Com diferenças"
              value={d.totals.withDiffs}
              fmt={fmtInt}
              tone={d.totals.withDiffs ? 'warn' : 'good'}
              sub={`${d.totals.diffLines} de ${d.totals.lines} linhas`}
            />
            <Kpi label="Valor das diferenças" value={d.totals.diffValue} tone={d.totals.diffValue ? 'warn' : undefined} />
            <Kpi
              label="Receções sem diferenças"
              value={d.totals.documents ? ((d.totals.documents - d.totals.withDiffs) / d.totals.documents) * 100 : null}
              fmt={(v) => pctTxt(v, 0)}
            />
          </KpiGrid>
          <label className="row" style={{ gap: 6, marginBottom: 8 }}>
            <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Só receções com diferenças
          </label>
          {d.rows
            .filter((r: any) => !onlyDiff || r.diffs)
            .map((r: any) => (
              <section key={r.id} className="card" style={{ marginBottom: 12 }}>
                <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Link to={`/compras/documentos/${r.id}`}>
                    <strong>{r.fullNumber}</strong>
                  </Link>
                  <span>{r.supplierName}</span>
                  <span className="muted small">
                    {dmy(r.date)}
                    {r.supplierReference ? ` · guia ${r.supplierReference}` : ''}
                    {r.orderNumber ? ` · ${r.orderNumber}` : ''}
                  </span>
                  {r.diffs ? <Badge color="orange" label={`${r.diffs} diferença(s) · ${eur(r.diffValue)}`} /> : <Badge color="green" label="Conforme" />}
                </div>
                <table className="mt">
                  <thead>
                    <tr>
                      <th>Artigo</th>
                      <th className="num">Encomendado</th>
                      <th className="num">Na guia</th>
                      <th className="num">Recebido</th>
                      <th>Motivo</th>
                      <th>Não conformidade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lines
                      .filter((l: any) => !onlyDiff || l.diffDoc || l.diffOrder || l.reason)
                      .map((l: any) => (
                        <tr key={l.lineNumber}>
                          <td>
                            {l.code} · {l.description}
                          </td>
                          <td className="num" style={{ color: l.diffOrder ? 'var(--red)' : undefined }}>
                            {l.ordered != null ? qty(l.ordered) : '—'}
                          </td>
                          <td className="num" style={{ color: l.diffDoc ? 'var(--red)' : undefined }}>
                            {l.documentQty != null ? qty(l.documentQty) : '—'}
                          </td>
                          <td className="num">
                            <strong>{qty(l.received)}</strong> {l.unit}
                          </td>
                          <td>{[l.reason, l.note].filter(Boolean).join(' — ') || '—'}</td>
                          <td>
                            {l.issueId ? (
                              <button className="btn small" onClick={() => nav('/compras/rececao/nao-conformidades')}>
                                <Badge value={l.issueStatus} label={ISSUE_STATUS[l.issueStatus]?.[0] ?? l.issueStatus} color={ISSUE_STATUS[l.issueStatus]?.[1]} />
                              </button>
                            ) : l.diffDoc || l.diffOrder ? (
                              <button className="btn small" onClick={() => setNc({ doc: r, line: l })}>
                                + Registar
                              </button>
                            ) : (
                              ''
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </section>
            ))}
        </>
      )}
      {nc && (
        <IssueForm
          kind="NC"
          initial={{
            supplierId: nc.doc.supplierId,
            supplierName: nc.doc.supplierName,
            documentId: nc.doc.id,
            reason: nc.line.reason || 'Em falta',
            description: `${nc.line.description} — documento ${qty(nc.line.documentQty ?? nc.line.ordered)}, recebido ${qty(nc.line.received)}.`,
            value: String(nc.line.diffValue),
          }}
          onClose={() => setNc(null)}
        />
      )}
    </>
  );
}

// ───────────── Não conformidades e reclamações ─────────────

export const ISSUE_STATUS: Record<string, [string, string]> = {
  OPEN: ['Em aberto', 'orange'],
  PROGRESS: ['Em tratamento', 'blue'],
  RESOLVED: ['Resolvida', 'green'],
  REJECTED: ['Rejeitada', 'red'],
};
const RESOLUTION: Record<string, string> = {
  '': '—',
  CREDIT: 'Nota de crédito',
  REPLACE: 'Substituição da mercadoria',
  RETURN: 'Devolução',
  DISCOUNT: 'Desconto na próxima compra',
  NONE: 'Sem compensação',
};

function IssueForm({ kind, initial, onClose }: { kind: 'NC' | 'CLAIM'; initial?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: reasons } = useFin('/purchasing/issues/reasons');
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  const [product, setProduct] = useState<ProductRef | null>(null);
  const [f, setF] = useState({
    date: today(),
    reason: initial?.reason ?? '',
    description: initial?.description ?? '',
    quantity: '',
    value: initial?.value ?? '',
  });
  const save = () =>
    run(
      async () => {
        await post('/purchasing/issues', {
          kind,
          supplierId: supplier?.id ?? initial?.supplierId,
          date: f.date,
          documentId: initial?.documentId ?? null,
          productId: product?.id ?? null,
          issueId: initial?.issueId ?? null,
          reason: f.reason || 'Outro',
          description: f.description,
          quantity: f.quantity ? String(n(f.quantity)) : undefined,
          value: f.value ? String(n(f.value)) : undefined,
        });
        qc.invalidateQueries();
        onClose();
      },
      kind === 'NC' ? 'Não conformidade registada' : 'Reclamação registada',
    );
  const supplierOk = !!supplier || !!initial?.supplierId;
  return (
    <Modal
      title={kind === 'NC' ? 'Nova não conformidade' : 'Nova reclamação ao fornecedor'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !supplierOk} onClick={save}>
            Registar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Fornecedor">
          {initial?.supplierName && !supplier ? <input value={initial.supplierName} disabled /> : <SupplierPicker value={supplier} onChange={setSupplier} />}
        </Field>
        <Field label="Data">
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Motivo">
          <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
            <option value="">— escolher —</option>
            {(reasons?.[kind] ?? []).map((r: string) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        {!initial?.documentId && (
          <Field label="Artigo (opcional)">
            <ProductPicker value={product} onChange={setProduct} />
          </Field>
        )}
        <Field label="Quantidade">
          <input inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        </Field>
        <Field label="Valor em causa (€)">
          <input inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
        </Field>
      </div>
      <Field label="Descrição">
        <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Field>
    </Modal>
  );
}

function IssueResolve({ row, onClose }: { row: any; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const [f, setF] = useState({
    status: row.status === 'OPEN' ? 'PROGRESS' : row.status,
    resolutionType: row.resolution_type ?? '',
    resolution: row.resolution ?? '',
    value: String(n(row.value)),
  });
  const save = () =>
    run(async () => {
      await put(`/purchasing/issues/${row.id}`, { ...f, value: String(n(f.value)) });
      qc.invalidateQueries();
      onClose();
    }, 'Atualizado');
  return (
    <Modal
      title={`${row.kind === 'NC' ? 'NC' : 'RF'} ${row.year}/${row.number} · ${row.supplier}`}
      onClose={onClose}
      footer={
        <>
          {row.kind === 'NC' && row.status !== 'RESOLVED' && (
            <button className="btn" style={{ marginRight: 'auto' }} onClick={() => nav('/compras/devolucoes/reclamacoes?from=' + row.id)}>
              Reclamar ao fornecedor
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Fechar
          </button>
          <button className="btn primary" disabled={busy} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <p>
        <strong>{row.reason}</strong> — {row.description || 'sem descrição'}
      </p>
      <p className="muted small">
        {row.document ? `Documento ${row.document} · ` : ''}
        {row.product ? `${row.product_code} · ${row.product} · ` : ''}
        {n(row.quantity) ? `${qty(row.quantity)} un. · ` : ''}registada por {row.created_by_name} a {dmy(row.date)}
      </p>
      <div className="seg" style={{ marginBottom: 12 }}>
        {Object.entries(ISSUE_STATUS).map(([k, [l]]) => (
          <button key={k} className={f.status === k ? 'active' : ''} onClick={() => setF({ ...f, status: k })}>
            {l}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <Field label="Resolução">
          <select value={f.resolutionType} onChange={(e) => setF({ ...f, resolutionType: e.target.value })}>
            {Object.entries(RESOLUTION).map(([k, l]) => (
              <option key={k} value={k}>
                {k ? l : '— escolher —'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Valor (€)">
          <input inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
        </Field>
      </div>
      <Field label="Notas da resolução">
        <textarea rows={3} value={f.resolution} onChange={(e) => setF({ ...f, resolution: e.target.value })} />
      </Field>
      {f.resolutionType === 'CREDIT' && (
        <p className="muted small">
          Registe a nota de crédito do fornecedor em <Link to="/compras/documentos/notas-credito">Documentos de compra › Notas de crédito</Link>; o valor fica nos créditos
          pendentes até lá.
        </p>
      )}
    </Modal>
  );
}

/** Não conformidades (receção) ou reclamações a fornecedores */
export function Issues({ kind }: { kind: 'NC' | 'CLAIM' }) {
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState<string>('open');
  const { data } = useFin('/purchasing/issues', { kind });
  const [form, setForm] = useState<any | null | false>(sp.get('from') ? null : false);
  const [edit, setEdit] = useState<any>(null);
  const all: any[] | undefined = data;
  const fromNc = sp.get('from');
  const { data: ncs } = useFin('/purchasing/issues', { kind: 'NC' }, !!fromNc && kind === 'CLAIM');
  const src = fromNc ? (ncs as any[] | undefined)?.find((x) => x.id === fromNc) : null;
  const rows = all?.filter((r) => status === 'all' || (status === 'open' ? ['OPEN', 'PROGRESS'].includes(r.status) : r.status === status));
  const close = () => {
    setForm(false);
    if (fromNc) setSp({}, { replace: true });
  };
  return (
    <>
      <PageHead
        title={kind === 'NC' ? '⚠️ Não conformidades' : '📣 Reclamações a fornecedores'}
        sub={
          kind === 'NC'
            ? 'Mercadoria partida, em falta, a mais ou errada detetada na receção — criadas automaticamente quando a receção tem diferenças'
            : 'Reclamações feitas aos fornecedores (danos, atrasos, erros de faturação) e a compensação obtida'
        }
      >
        <button className="btn primary" onClick={() => setForm(null)}>
          + {kind === 'NC' ? 'Não conformidade' : 'Reclamação'}
        </button>
      </PageHead>
      {all && (
        <KpiGrid>
          <Kpi label="Em aberto" value={all.filter((r) => r.status === 'OPEN').length} fmt={fmtInt} tone={all.some((r) => r.status === 'OPEN') ? 'warn' : 'good'} />
          <Kpi label="Em tratamento" value={all.filter((r) => r.status === 'PROGRESS').length} fmt={fmtInt} />
          <Kpi label="Valor em aberto" value={all.filter((r) => ['OPEN', 'PROGRESS'].includes(r.status)).reduce((a, r) => a + n(r.value), 0)} />
          <Kpi label="Resolvidas" value={all.filter((r) => r.status === 'RESOLVED').length} fmt={fmtInt} tone="good" />
        </KpiGrid>
      )}
      <div className="seg" style={{ marginBottom: 10 }}>
        {[
          ['open', 'Por resolver'],
          ['RESOLVED', 'Resolvidas'],
          ['REJECTED', 'Rejeitadas'],
          ['all', 'Todas'],
        ].map(([k, l]) => (
          <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>
            {l}
          </button>
        ))}
      </div>
      <DataTable
        rows={rows}
        empty={kind === 'NC' ? 'Sem não conformidades.' : 'Sem reclamações.'}
        onRow={(r: any) => setEdit(r)}
        columns={[
          { h: 'Número', r: (r: any) => `${kind === 'NC' ? 'NC' : 'RF'} ${r.year}/${r.number}` },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplier },
          { h: 'Motivo', r: (r: any) => r.reason },
          { h: 'Artigo / documento', r: (r: any) => [r.product_code, r.document].filter(Boolean).join(' · ') || '—' },
          { h: 'Descrição', r: (r: any) => <span className="small">{r.description}</span> },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
          { h: 'Estado', r: (r: any) => <Badge color={ISSUE_STATUS[r.status][1]} label={ISSUE_STATUS[r.status][0]} /> },
          { h: 'Resolução', r: (r: any) => RESOLUTION[r.resolution_type ?? ''] ?? '—' },
          ...(kind === 'NC' ? [{ h: 'Reclamação', r: (r: any) => r.related ?? '—' }] : [{ h: 'Origem', r: (r: any) => r.related ?? '—' }]),
        ]}
      />
      {form !== false && (!fromNc || src) && (
        <IssueForm
          kind={kind}
          initial={
            src
              ? {
                  supplierId: src.supplier_id,
                  supplierName: src.supplier,
                  documentId: src.document_id,
                  issueId: src.id,
                  reason: src.reason === 'Partida' ? 'Mercadoria danificada' : src.reason === 'Em falta' ? 'Falta de mercadoria' : 'Outro',
                  description: src.description,
                  value: String(n(src.value)),
                }
              : undefined
          }
          onClose={close}
        />
      )}
      {edit && <IssueResolve row={edit} onClose={() => setEdit(null)} />}
    </>
  );
}
