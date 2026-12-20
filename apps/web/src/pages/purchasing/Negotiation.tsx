import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { useFamilies } from '../../components/families';
import { Badge, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, SupplierPicker, type SupplierRef, Tabs, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, qty, today } from '../../lib/format';
import { Rebates } from '../analytics/Rebates';
import { n, numTxt, pctTxt, useFin } from '../finance/common';

const price = (v: unknown) => Number(v).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const addDays = (iso: string, d: number) => new Date(new Date(iso).getTime() + d * 86_400_000).toISOString().slice(0, 10);

const RFQ_STATUS: Record<string, [string, string]> = {
  OPEN: ['Aberto', 'blue'],
  CLOSED: ['Fechado', 'orange'],
  AWARDED: ['Adjudicado', 'green'],
  CANCELLED: ['Cancelado', 'red'],
};
const QUOTE_STATUS: Record<string, [string, string]> = { INVITED: ['Por responder', 'orange'], RECEIVED: ['Recebida', 'green'], DECLINED: ['Recusou', 'red'] };

// ───────────── Pedidos de cotação ─────────────

function RfqForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { data: s } = useFin('/purchasing/settings');
  const [title, setTitle] = useState('');
  const [deadline, setDeadline] = useState(addDays(today(), 7));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ product: ProductRef; quantity: string }>>([]);
  const [suppliers, setSuppliers] = useState<SupplierRef[]>([]);
  const [p, setP] = useState<ProductRef | null>(null);
  const [q, setQ] = useState('1');
  const days = s?.policies?.rfqDays;
  const save = () =>
    run(async () => {
      const r = await post('/purchasing/rfqs', {
        title,
        deadline: deadline || null,
        notes,
        lines: lines.map((l) => ({ productId: l.product.id, quantity: String(n(l.quantity)), unit: l.product.unit })),
        supplierIds: suppliers.map((x) => x.id),
      });
      qc.invalidateQueries();
      nav(`/compras/negociacao/comparacao?id=${r.id}`);
    }, 'Pedido de cotação criado');
  return (
    <Modal
      wide
      title="Novo pedido de cotação"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !title || !lines.length || !suppliers.length} onClick={save}>
            Criar e pedir cotações
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Assunto">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex.: Vinhos para a época de Natal" maxLength={200} />
        </Field>
        <Field label={`Prazo de resposta${days ? ` (predefinição ${days} dias)` : ''}`}>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
      </div>
      <h4>Artigos</h4>
      <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
        <Field label="Artigo" className="grow">
          <ProductPicker value={p} onChange={setP} />
        </Field>
        <Field label="Quantidade">
          <input inputMode="decimal" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 100 }} />
        </Field>
        <button
          className="btn"
          disabled={!p || !(n(q) > 0)}
          onClick={() => {
            setLines([...lines.filter((l) => l.product.id !== p!.id), { product: p!, quantity: q }]);
            setP(null);
            setQ('1');
          }}
        >
          + Adicionar
        </button>
      </div>
      {lines.length > 0 && (
        <table className="mt">
          <tbody>
            {lines.map((l) => (
              <tr key={l.product.id}>
                <td>
                  {l.product.code} · {l.product.description}
                </td>
                <td className="num">
                  {qty(l.quantity)} {l.product.unit}
                </td>
                <td>
                  <button className="btn small danger" onClick={() => setLines(lines.filter((x) => x !== l))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4>Fornecedores a consultar</h4>
      <SupplierPicker value={null} onChange={(x) => x && !suppliers.some((y) => y.id === x.id) && setSuppliers([...suppliers, x])} placeholder="Adicionar fornecedor…" />
      <div className="row mt" style={{ gap: 6, flexWrap: 'wrap' }}>
        {suppliers.map((x) => (
          <button key={x.id} className="btn small" onClick={() => setSuppliers(suppliers.filter((y) => y !== x))} title="Retirar">
            {x.name} ✕
          </button>
        ))}
      </div>
      <Field label="Notas para os fornecedores">
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function Rfqs() {
  const nav = useNavigate();
  const { data } = useFin('/purchasing/rfqs');
  const [form, setForm] = useState(false);
  const rows: any[] | undefined = data;
  return (
    <>
      <PageHead
        title="📨 Pedidos de cotação"
        sub="Peça preços a vários fornecedores para os mesmos artigos, compare as propostas e adjudique — a encomenda é criada automaticamente"
      >
        <button className="btn primary" onClick={() => setForm(true)}>
          + Pedido de cotação
        </button>
      </PageHead>
      {rows && (
        <KpiGrid>
          <Kpi label="Em aberto" value={rows.filter((r) => r.status === 'OPEN').length} fmt={fmtInt} />
          <Kpi
            label="Prazo ultrapassado"
            value={rows.filter((r) => r.status === 'OPEN' && r.deadline && r.deadline < today()).length}
            fmt={fmtInt}
            tone={rows.some((r) => r.status === 'OPEN' && r.deadline && r.deadline < today()) ? 'warn' : undefined}
          />
          <Kpi label="Adjudicados" value={rows.filter((r) => r.status === 'AWARDED').length} fmt={fmtInt} tone="good" />
        </KpiGrid>
      )}
      <DataTable
        rows={rows}
        empty="Ainda não há pedidos de cotação."
        onRow={(r: any) => nav(`/compras/negociacao/comparacao?id=${r.id}`)}
        columns={[
          { h: 'Número', r: (r: any) => `PC ${r.year}/${r.number}` },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Assunto', r: (r: any) => r.title },
          { h: 'Artigos', r: (r: any) => r.lines, num: true },
          { h: 'Respostas', r: (r: any) => `${r.received}/${r.invited}`, num: true },
          {
            h: 'Prazo',
            r: (r: any) => (r.deadline ? <span style={{ color: r.status === 'OPEN' && r.deadline < today() ? 'var(--red)' : undefined }}>{dmy(r.deadline)}</span> : '—'),
          },
          { h: 'Estado', r: (r: any) => <Badge color={RFQ_STATUS[r.status][1]} label={RFQ_STATUS[r.status][0]} /> },
          { h: 'Adjudicado a', r: (r: any) => (r.awarded ? `${r.awarded}${r.orderNumber ? ` · ${r.orderNumber}` : ''}` : '—') },
        ]}
      />
      {form && <RfqForm onClose={() => setForm(false)} />}
    </>
  );
}

// ───────────── Comparação de propostas ─────────────

function QuoteForm({ rfq, quote, onClose }: { rfq: any; quote: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const cmp = rfq.comparison.find((c: any) => c.quoteId === quote.id);
  const [h, setH] = useState({
    status: quote.status === 'INVITED' ? 'RECEIVED' : quote.status,
    receivedDate: quote.received_date ?? today(),
    leadTimeDays: String(quote.lead_time_days ?? quote.default_lead ?? ''),
    paymentTermsDays: String(quote.payment_terms_days ?? quote.default_terms ?? ''),
    validUntil: quote.valid_until ?? '',
    shippingCost: String(n(quote.shipping_cost)),
    notes: quote.notes ?? '',
  });
  const [ls, setLs] = useState<Record<string, { unitCost: string; discountPct: string; available: boolean }>>(
    Object.fromEntries(
      rfq.lines.map((l: any) => {
        const p = cmp?.prices[l.id];
        return [l.id, { unitCost: p ? String(p.unitCost) : '', discountPct: p ? String(p.discountPct) : '0', available: p ? p.available : true }];
      }),
    ),
  );
  const save = () =>
    run(async () => {
      await put(`/purchasing/rfqs/${rfq.id}/quotes/${quote.supplier_id}`, {
        status: h.status,
        receivedDate: h.status === 'RECEIVED' ? h.receivedDate || today() : null,
        leadTimeDays: h.leadTimeDays === '' ? null : Number(h.leadTimeDays),
        paymentTermsDays: h.paymentTermsDays === '' ? null : Number(h.paymentTermsDays),
        validUntil: h.validUntil || null,
        shippingCost: String(n(h.shippingCost)),
        notes: h.notes,
        lines:
          h.status === 'RECEIVED'
            ? Object.entries(ls)
                .filter(([, v]) => v.unitCost !== '')
                .map(([rfqLineId, v]) => ({ rfqLineId, unitCost: String(n(v.unitCost)), discountPct: String(n(v.discountPct)), available: v.available }))
            : [],
      });
      qc.invalidateQueries();
      onClose();
    }, 'Proposta guardada');
  return (
    <Modal
      wide
      title={`Proposta · ${quote.supplier}`}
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
        {Object.entries(QUOTE_STATUS).map(([k, [l]]) => (
          <button key={k} className={h.status === k ? 'active' : ''} onClick={() => setH({ ...h, status: k })}>
            {l}
          </button>
        ))}
      </div>
      {h.status === 'RECEIVED' && (
        <>
          <div className="form-grid">
            <Field label="Recebida em">
              <input type="date" value={h.receivedDate} onChange={(e) => setH({ ...h, receivedDate: e.target.value })} />
            </Field>
            <Field label="Prazo de entrega (dias)">
              <input inputMode="numeric" value={h.leadTimeDays} onChange={(e) => setH({ ...h, leadTimeDays: e.target.value })} />
            </Field>
            <Field label="Prazo de pagamento (dias)">
              <input inputMode="numeric" value={h.paymentTermsDays} onChange={(e) => setH({ ...h, paymentTermsDays: e.target.value })} />
            </Field>
            <Field label="Portes (€)">
              <input inputMode="decimal" value={h.shippingCost} onChange={(e) => setH({ ...h, shippingCost: e.target.value })} />
            </Field>
            <Field label="Válida até">
              <input type="date" value={h.validUntil} onChange={(e) => setH({ ...h, validUntil: e.target.value })} />
            </Field>
          </div>
          <table className="mt">
            <thead>
              <tr>
                <th>Artigo</th>
                <th className="num">Qtd.</th>
                <th>Preço unit.</th>
                <th>Desc. %</th>
                <th>Tem</th>
              </tr>
            </thead>
            <tbody>
              {rfq.lines.map((l: any) => (
                <tr key={l.id}>
                  <td>
                    {l.code} · {l.description}
                  </td>
                  <td className="num">
                    {qty(l.quantity)} {l.unit}
                  </td>
                  <td>
                    <input
                      inputMode="decimal"
                      style={{ width: 100 }}
                      value={ls[l.id].unitCost}
                      onChange={(e) => setLs({ ...ls, [l.id]: { ...ls[l.id], unitCost: e.target.value } })}
                    />
                  </td>
                  <td>
                    <input
                      inputMode="decimal"
                      style={{ width: 70 }}
                      value={ls[l.id].discountPct}
                      onChange={(e) => setLs({ ...ls, [l.id]: { ...ls[l.id], discountPct: e.target.value } })}
                    />
                  </td>
                  <td>
                    <input type="checkbox" checked={ls[l.id].available} onChange={(e) => setLs({ ...ls, [l.id]: { ...ls[l.id], available: e.target.checked } })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Field label="Notas">
        <textarea rows={2} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

function RfqDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { data: r } = useFin(`/purchasing/rfqs/${id}`);
  const [quote, setQuote] = useState<any>(null);
  if (!r) return <Loading />;
  const open = r.status === 'OPEN' || r.status === 'CLOSED';
  const byQuote = new Map<string, any>(r.comparison.map((c: any) => [c.quoteId, c]));
  const min = Math.min(...r.comparison.filter((c: any) => c.score != null).map((c: any) => c.total));
  const status = (s: string) =>
    run(async () => {
      await post(`/purchasing/rfqs/${id}/status`, { status: s });
      qc.invalidateQueries();
    }, 'Estado atualizado');
  const award = (supplierId: string, name: string) =>
    confirm(`Adjudicar a ${name} e criar a encomenda?`) &&
    run(async () => {
      const x = await post(`/purchasing/rfqs/${id}/award`, { supplierId, createOrder: true });
      qc.invalidateQueries();
      if (x?.orderId) nav(`/compras/documentos/${x.orderId}`);
    }, 'Adjudicado — encomenda criada');
  return (
    <>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <strong>
            PC {r.year}/{r.number} · {r.title}
          </strong>
          <Badge color={RFQ_STATUS[r.status][1]} label={RFQ_STATUS[r.status][0]} />
          <span className="muted small">
            Pedido a {dmy(r.date)}
            {r.deadline ? ` · responder até ${dmy(r.deadline)}` : ''}
          </span>
          <span style={{ flex: 1 }} />
          {r.status === 'OPEN' && (
            <button className="btn small" disabled={busy} onClick={() => status('CLOSED')}>
              Fechar receção de propostas
            </button>
          )}
          {r.status === 'CLOSED' && (
            <button className="btn small" disabled={busy} onClick={() => status('OPEN')}>
              Reabrir
            </button>
          )}
          {open && (
            <button className="btn small danger" disabled={busy} onClick={() => confirm('Cancelar este pedido de cotação?') && status('CANCELLED')}>
              Cancelar
            </button>
          )}
          {r.orderId && (
            <Link className="btn small" to={`/compras/documentos/${r.orderId}`}>
              Ver encomenda
            </Link>
          )}
        </div>
        {r.notes && <p className="muted small">{r.notes}</p>}
      </div>
      <div className="table-wrap card">
        <table>
          <thead>
            <tr>
              <th>Artigo</th>
              <th className="num">Qtd.</th>
              {r.quotes.map((q: any) => (
                <th key={q.id} className="num" style={{ minWidth: 140 }}>
                  {q.supplier}
                  <div>
                    <Badge color={QUOTE_STATUS[q.status][1]} label={QUOTE_STATUS[q.status][0]} />
                    {r.recommended === q.supplier_id && <Badge color="green" label="★ Recomendado" />}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l: any) => (
              <tr key={l.id}>
                <td>
                  {l.code} · {l.description}
                </td>
                <td className="num">
                  {qty(l.quantity)} {l.unit}
                </td>
                {r.quotes.map((q: any) => {
                  const p = byQuote.get(q.id)?.prices[l.id];
                  const best = r.bestByLine[l.id] === q.supplier_id;
                  return (
                    <td key={q.id} className="num" style={best ? { background: 'var(--green-bg, #e8f3ea)', fontWeight: 600 } : undefined}>
                      {!p ? <span className="muted">—</span> : !p.available ? <span className="muted">não tem</span> : price(p.net)}
                      {p?.discountPct ? <div className="muted small">{pctTxt(p.discountPct)} desc.</div> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total (com portes)</td>
              {r.quotes.map((q: any) => {
                const c = byQuote.get(q.id);
                return (
                  <td key={q.id} className="num">
                    <strong style={{ color: c?.score != null && c.total === min ? 'var(--green)' : undefined }}>{c && q.status === 'RECEIVED' ? eur(c.total) : '—'}</strong>
                    {c && q.status === 'RECEIVED' && c.covered < r.lines.length && (
                      <div className="muted small">
                        só {c.covered} de {r.lines.length} artigos
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
            <tr>
              <td colSpan={2}>Prazo de entrega / pagamento</td>
              {r.quotes.map((q: any) => (
                <td key={q.id} className="num">
                  {q.status === 'RECEIVED' ? `${q.lead_time_days ?? q.default_lead ?? '?'} d / ${q.payment_terms_days ?? q.default_terms ?? '?'} d` : '—'}
                </td>
              ))}
            </tr>
            <tr>
              <td colSpan={2}>
                Pontuação <span className="muted small">(preço 60%, prazo 25%, pagamento 15%)</span>
              </td>
              {r.quotes.map((q: any) => (
                <td key={q.id} className="num">
                  <strong>{byQuote.get(q.id)?.score ?? '—'}</strong>
                </td>
              ))}
            </tr>
            <tr>
              <td colSpan={2} />
              {r.quotes.map((q: any) => (
                <td key={q.id} className="num">
                  <div className="row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {open && (
                      <button className="btn small" onClick={() => setQuote(q)}>
                        {q.status === 'INVITED' ? 'Registar proposta' : 'Editar'}
                      </button>
                    )}
                    {open && q.status === 'RECEIVED' && (
                      <button className="btn small primary" disabled={busy} onClick={() => award(q.supplier_id, q.supplier)}>
                        Adjudicar
                      </button>
                    )}
                    {r.awardedSupplierId === q.supplier_id && <Badge color="green" label="Adjudicado" />}
                  </div>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted small">A verde: melhor preço líquido de cada artigo e o menor total. Ao adjudicar, os preços passam para o catálogo do fornecedor.</p>
      {quote && <QuoteForm rfq={r} quote={quote} onClose={() => setQuote(null)} />}
    </>
  );
}

export function QuoteComparison() {
  const [sp, setSp] = useSearchParams();
  const { data } = useFin('/purchasing/rfqs');
  const list: any[] = data ?? [];
  const id = sp.get('id') ?? list.find((r) => r.status === 'OPEN')?.id ?? list[0]?.id;
  return (
    <>
      <PageHead title="⚖️ Comparação de propostas" sub="Registe as respostas dos fornecedores e compare preço, prazo de entrega e condições de pagamento lado a lado">
        <Link className="btn" to="/compras/negociacao/cotacoes">
          Pedidos de cotação
        </Link>
      </PageHead>
      {!data ? (
        <Loading />
      ) : !list.length ? (
        <div className="card empty">
          Ainda não há pedidos de cotação. <Link to="/compras/negociacao/cotacoes">Criar o primeiro</Link>.
        </div>
      ) : (
        <>
          <div className="card row" style={{ marginBottom: 12 }}>
            <Field label="Pedido de cotação">
              <select value={id} onChange={(e) => setSp({ id: e.target.value })}>
                {list.map((r) => (
                  <option key={r.id} value={r.id}>
                    PC {r.year}/{r.number} · {r.title} ({RFQ_STATUS[r.status][0]})
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {id && <RfqDetail id={id} key={id} />}
        </>
      )}
    </>
  );
}

// ───────────── Contratos e acordos ─────────────

const KIND: Record<string, string> = { CONTRACT: 'Contrato', AGREEMENT: 'Acordo comercial', RAPPEL: 'Rappel' };
const STATE_COLOR: Record<string, string> = { 'Em vigor': 'green', 'A terminar': 'orange', Terminado: '', Inativo: '', Futuro: 'blue' };

function ContractForm({ row, kind, onClose }: { row: any | null; kind?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: fams } = useFamilies();
  const { data: brands } = useFin('/brands');
  const [supplier, setSupplier] = useState<SupplierRef | null>(row ? ({ id: row.supplier_id, name: row.supplier } as SupplierRef) : null);
  const [f, setF] = useState({
    kind: row?.kind ?? kind ?? 'AGREEMENT',
    reference: row?.reference ?? '',
    title: row?.title ?? '',
    startDate: row?.start_date ?? `${today().slice(0, 4)}-01-01`,
    endDate: row?.end_date ?? `${today().slice(0, 4)}-12-31`,
    paymentTermsDays: row?.payment_terms_days != null ? String(row.payment_terms_days) : '',
    discountPct: row ? String(n(row.discount_pct)) : '0',
    minValue: row ? String(n(row.min_value)) : '0',
    familyId: row?.family_id ?? '',
    brandId: row?.brand_id ?? '',
    rebateReceived: row ? String(n(row.rebate_received)) : '0',
    autoRenew: !!row?.auto_renew,
    active: row ? !!row.active : true,
    notes: row?.notes ?? '',
  });
  const [tiers, setTiers] = useState<Array<{ from: string; pct: string }>>(row?.rappel_tiers?.map((t: any) => ({ from: String(t.from), pct: String(t.pct) })) ?? []);
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = () =>
    run(async () => {
      const body = {
        ...f,
        supplierId: supplier!.id,
        endDate: f.endDate || null,
        paymentTermsDays: f.paymentTermsDays === '' ? null : Number(f.paymentTermsDays),
        discountPct: String(n(f.discountPct)),
        minValue: String(n(f.minValue)),
        rebateReceived: String(n(f.rebateReceived)),
        familyId: f.familyId || null,
        brandId: f.brandId || null,
        rappelTiers: tiers.filter((t) => t.from !== '' && t.pct !== '').map((t) => ({ from: String(n(t.from)), pct: String(n(t.pct)) })),
      };
      if (row) await put(`/purchasing/contracts/${row.id}`, body);
      else await post('/purchasing/contracts', body);
      qc.invalidateQueries();
      onClose();
    }, 'Guardado');
  const remove = () =>
    confirm('Apagar este contrato/acordo?') &&
    run(async () => {
      await del(`/purchasing/contracts/${row.id}`);
      qc.invalidateQueries();
      onClose();
    }, 'Apagado');
  return (
    <Modal
      wide
      title={row ? `${KIND[row.kind]} · ${row.title}` : 'Novo contrato ou acordo'}
      onClose={onClose}
      footer={
        <>
          {row && (
            <button className="btn danger" onClick={remove} style={{ marginRight: 'auto' }}>
              Apagar
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !supplier || !f.title || !f.startDate} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="seg" style={{ marginBottom: 12 }}>
        {Object.entries(KIND).map(([k, l]) => (
          <button key={k} className={f.kind === k ? 'active' : ''} onClick={() => setF({ ...f, kind: k })}>
            {l}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <Field label="Fornecedor">
          <SupplierPicker value={supplier} onChange={setSupplier} />
        </Field>
        <Field label="Título">
          <input value={f.title} onChange={set('title')} maxLength={200} />
        </Field>
        <Field label="Referência">
          <input value={f.reference} onChange={set('reference')} maxLength={60} />
        </Field>
        <Field label="Início">
          <input type="date" value={f.startDate} onChange={set('startDate')} />
        </Field>
        <Field label="Fim">
          <input type="date" value={f.endDate} onChange={set('endDate')} />
        </Field>
        <Field label="Prazo de pagamento acordado (dias)">
          <input inputMode="numeric" value={f.paymentTermsDays} onChange={set('paymentTermsDays')} />
        </Field>
        <Field label="Desconto acordado %">
          <input inputMode="decimal" value={f.discountPct} onChange={set('discountPct')} />
        </Field>
        <Field label="Compromisso de compra (€)">
          <input inputMode="decimal" value={f.minValue} onChange={set('minValue')} />
        </Field>
        <Field label="Só a família">
          <select value={f.familyId} onChange={set('familyId')}>
            <option value="">Todas</option>
            {(fams ?? []).map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.path ?? x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Só a marca">
          <select value={f.brandId} onChange={set('brandId')}>
            <option value="">Todas</option>
            {((brands as any[]) ?? []).map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Rappel já recebido (€)">
          <input inputMode="decimal" value={f.rebateReceived} onChange={set('rebateReceived')} />
        </Field>
      </div>
      <div className="row" style={{ gap: 16 }}>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.autoRenew} onChange={set('autoRenew')} /> Renovação automática
        </label>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.active} onChange={set('active')} /> Ativo
        </label>
      </div>
      <h4>Escalões de rappel</h4>
      <p className="muted small">Percentagem devolvida pelo fornecedor sobre o total comprado no período, a partir de cada valor.</p>
      {tiers.map((t, i) => (
        <div key={i} className="row" style={{ gap: 8, marginBottom: 6 }}>
          <Field label="A partir de (€)">
            <input inputMode="decimal" value={t.from} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
          </Field>
          <Field label="Rappel %">
            <input inputMode="decimal" value={t.pct} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))} />
          </Field>
          <button className="btn small danger" style={{ alignSelf: 'flex-end' }} onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button className="btn small" onClick={() => setTiers([...tiers, { from: '', pct: '' }])}>
        + Escalão
      </button>
      <Field label="Notas">
        <textarea rows={2} value={f.notes} onChange={set('notes')} />
      </Field>
    </Modal>
  );
}

function Progress({ pct, color }: { pct: number | null; color?: string }) {
  const v = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="meter" style={{ minWidth: 120 }}>
      <div className="meter-track">
        <div className="meter-bar" style={{ width: `${v}%`, background: color }} />
      </div>
    </div>
  );
}

export function Contracts() {
  const { can } = useAuth();
  const { data } = useFin('/purchasing/contracts');
  const [edit, setEdit] = useState<any | null | false>(false);
  const [onlyActive, setOnlyActive] = useState(true);
  const rows = (data as any[] | undefined)?.filter((r) => !onlyActive || r.active);
  return (
    <>
      <PageHead
        title="📜 Contratos e acordos comerciais"
        sub="Acordos de preço, descontos, prazos e compromissos de compra por fornecedor — com o progresso face ao compromisso e aviso antes do fim"
      >
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /> Só ativos
        </label>
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(null)}>
            + Contrato / acordo
          </button>
        )}
      </PageHead>
      {rows && (
        <KpiGrid>
          <Kpi label="Em vigor" value={rows.filter((r) => r.state === 'Em vigor' || r.state === 'A terminar').length} fmt={fmtInt} />
          <Kpi label="A terminar" value={rows.filter((r) => r.state === 'A terminar').length} fmt={fmtInt} tone={rows.some((r) => r.state === 'A terminar') ? 'warn' : undefined} />
          <Kpi label="Compras abrangidas" value={rows.filter((r) => r.state !== 'Terminado').reduce((a, r) => a + n(r.purchased), 0)} />
          <Kpi label="Rappel ganho" value={rows.reduce((a, r) => a + n(r.rebateEarned), 0)} tone="good" />
        </KpiGrid>
      )}
      <DataTable
        rows={rows}
        empty="Sem contratos ou acordos registados."
        onRow={can('MANAGER') ? (r: any) => setEdit(r) : undefined}
        columns={[
          { h: 'Tipo', r: (r: any) => KIND[r.kind] },
          { h: 'Fornecedor', r: (r: any) => r.supplier },
          { h: 'Título', r: (r: any) => `${r.title}${r.reference ? ` (${r.reference})` : ''}` },
          { h: 'Âmbito', r: (r: any) => [r.family, r.brand].filter(Boolean).join(' · ') || 'Todos os artigos' },
          { h: 'Período', r: (r: any) => `${dmy(r.start_date)} – ${r.end_date ? dmy(r.end_date) : 'sem fim'}` },
          {
            h: 'Condições',
            r: (r: any) =>
              [n(r.discount_pct) ? `${pctTxt(n(r.discount_pct))} desc.` : '', r.payment_terms_days != null ? `${r.payment_terms_days} d` : ''].filter(Boolean).join(' · ') || '—',
          },
          { h: 'Comprado', r: (r: any) => eur(r.purchased), num: true },
          {
            h: 'Compromisso',
            r: (r: any) =>
              n(r.min_value) > 0 ? (
                <div>
                  <Progress pct={r.commitmentPct} color={r.commitmentPct >= 100 ? '#2e7d32' : undefined} />
                  <span className="muted small">
                    {pctTxt(r.commitmentPct, 0)} de {eur(r.min_value)}
                  </span>
                </div>
              ) : (
                '—'
              ),
          },
          { h: 'Estado', r: (r: any) => <Badge color={STATE_COLOR[r.state] ?? ''} label={`${r.state}${r.state === 'A terminar' ? ` (${r.daysLeft} d)` : ''}`} /> },
        ]}
      />
      {edit !== false && <ContractForm row={edit} onClose={() => setEdit(false)} />}
    </>
  );
}

// ───────────── Rappel e incentivos ─────────────

function RappelProgress() {
  const { can } = useAuth();
  const { data } = useFin('/purchasing/contracts');
  const [edit, setEdit] = useState<any | null | false>(false);
  const rows = (data as any[] | undefined)?.filter((r) => r.active && (r.kind === 'RAPPEL' || r.rappel_tiers?.length));
  if (!rows) return <Loading />;
  return (
    <>
      <KpiGrid>
        <Kpi label="Rappel ganho até hoje" value={rows.reduce((a, r) => a + n(r.rebateEarned), 0)} tone="good" />
        <Kpi label="Rappel previsto no fim do período" value={rows.reduce((a, r) => a + n(r.projectedRebate), 0)} sub="ao ritmo de compra atual" />
        <Kpi label="Já recebido" value={rows.reduce((a, r) => a + n(r.rebate_received), 0)} />
        <Kpi label="Por receber" value={rows.reduce((a, r) => a + Math.max(0, n(r.rebateEarned) - n(r.rebate_received)), 0)} tone="warn" />
      </KpiGrid>
      {can('MANAGER') && (
        <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}>
          <button className="btn primary" onClick={() => setEdit(null)}>
            + Acordo de rappel
          </button>
        </div>
      )}
      {!rows.length ? (
        <div className="card empty">Sem acordos de rappel. Crie um acordo com escalões (ex.: 1% a partir de 10 000 €, 2% a partir de 50 000 €).</div>
      ) : (
        <div className="grid grid-2">
          {rows.map((r) => {
            const tiers = [...(r.rappel_tiers ?? [])].map((t: any) => ({ from: n(t.from), pct: n(t.pct) })).sort((a, b) => a.from - b.from);
            const top = Math.max(n(r.purchased), n(r.projected), ...tiers.map((t) => t.from)) * 1.05 || 1;
            return (
              <section key={r.id} className="card" style={{ cursor: can('MANAGER') ? 'pointer' : undefined }} onClick={() => can('MANAGER') && setEdit(r)}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <strong>{r.supplier}</strong>
                  <Badge color={STATE_COLOR[r.state] ?? ''} label={r.state} />
                </div>
                <div className="muted small">
                  {r.title} · {dmy(r.start_date)} – {r.end_date ? dmy(r.end_date) : 'sem fim'}
                  {[r.family, r.brand].filter(Boolean).length ? ` · ${[r.family, r.brand].filter(Boolean).join(' · ')}` : ''}
                </div>
                <div style={{ position: 'relative', height: 26, margin: '14px 0 22px', background: 'var(--bg-soft, #f1f1ee)', borderRadius: 4 }}>
                  <div style={{ position: 'absolute', inset: 0, width: `${(n(r.projected) / top) * 100}%`, background: 'var(--primary)', opacity: 0.18, borderRadius: 4 }} />
                  <div style={{ position: 'absolute', inset: 0, width: `${(n(r.purchased) / top) * 100}%`, background: 'var(--primary)', borderRadius: 4 }} />
                  {tiers.map((t) => (
                    <div key={t.from} style={{ position: 'absolute', left: `${(t.from / top) * 100}%`, top: -4, bottom: -18, borderLeft: '2px dashed var(--text-muted, #777)' }}>
                      <span className="small" style={{ position: 'absolute', top: 30, left: 2, whiteSpace: 'nowrap' }}>
                        {pctTxt(t.pct, 1)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="row small" style={{ gap: 16, flexWrap: 'wrap' }}>
                  <span>
                    Comprado <strong>{eur(r.purchased)}</strong>
                  </span>
                  <span>
                    Escalão <strong>{r.reachedTier ? pctTxt(n(r.reachedTier.pct)) : 'nenhum'}</strong>
                  </span>
                  <span>
                    Ganho <strong>{eur(r.rebateEarned)}</strong>
                  </span>
                  <span className="muted">
                    Previsto {eur(r.projected)} → {eur(r.projectedRebate)}
                  </span>
                </div>
                {r.nextTier && (
                  <div className="alert info" style={{ margin: '8px 0 0' }}>
                    Faltam <strong>{eur(r.missingForNext)}</strong> para o escalão de {pctTxt(n(r.nextTier.pct))}
                    {r.daysLeft != null ? ` (${r.daysLeft} dias até ao fim)` : ''}.
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      {edit !== false && <ContractForm row={edit} kind="RAPPEL" onClose={() => setEdit(false)} />}
    </>
  );
}

export function RappelIncentives() {
  const [tab, setTab] = useState<'rappel' | 'parceiros'>('rappel');
  return (
    <>
      <PageHead title="🎁 Rappel e incentivos" sub="Descontos de volume por escalões acordados com os fornecedores e reposições de mercadoria dos parceiros" />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['rappel', 'Rappel por escalões'],
          ['parceiros', 'Reposições de parceiros'],
        ]}
      />
      {tab === 'rappel' ? <RappelProgress /> : <Rebates />}
    </>
  );
}

export { numTxt };
