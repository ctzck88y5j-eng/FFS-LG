import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { EffectsView, type Simulation } from '../components/Effects';
import { CustomerPicker, type CustomerRef, Empty, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, useAction } from '../components/ui';
import { get, post, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DELIVERY, DOC_NAMES, dmy, eur, localDateTime, PAYMENT, qty, today } from '../lib/format';

type WizardKey = 'invoice' | 'receipt' | 'duplicate' | 'stock' | 'guide' | 'delivery' | 'invoice-guides';

const WIZARDS: Array<{ key: WizardKey; title: string; text: string; area: string }> = [
  { key: 'invoice', area: 'Vendas', title: 'Fatura errada', text: 'Cliente, quantidades ou preços errados: anula ou credita e emite a fatura correta.' },
  { key: 'receipt', area: 'Vendas', title: 'Recibo errado', text: 'Recibo no cliente errado, com outro valor ou outra data: anula e emite o correto.' },
  {
    key: 'duplicate',
    area: 'Vendas e compras',
    title: 'Recebimento ou pagamento em duplicado',
    text: 'O mesmo valor lançado duas vezes: anula o registo a mais e acerta a tesouraria.',
  },
  { key: 'stock', area: 'Stocks', title: 'Stock desacertado', text: 'Conte os artigos e acerte o saldo (inclui stock negativo).' },
  {
    key: 'guide',
    area: 'Logística',
    title: 'Guia errada ou entrega falhada',
    text: 'Destino, artigos ou matrícula errados, ou entrega que não se fez: anula e, se quiser, emite a guia correta.',
  },
  { key: 'delivery', area: 'Logística', title: 'Estado de entrega errado', text: 'Guia marcada como entregue (ou falhada) por engano.' },
  { key: 'invoice-guides', area: 'Logística', title: 'Faturar guias', text: 'Guias já entregues que ficaram por faturar. A fatura não volta a tirar stock.' },
];
const TITLES = Object.fromEntries(WIZARDS.map((w) => [w.key, w.title])) as Record<WizardKey, string>;
const SEVERITY: Record<string, string> = { high: 'Urgente', medium: 'Importante', low: 'A rever' };

export function Corrections() {
  const { company } = useAuth();
  const { data: checks, refetch, isFetching } = useQuery({ queryKey: ['checks'], queryFn: () => get<any[]>('/corrections/checks') });
  const [wizard, setWizard] = useState<{ key: WizardKey; params?: any } | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const total = checks?.reduce((s, c) => s + c.items.length, 0) ?? 0;

  return (
    <>
      <PageHead title="Verificação e correções" sub="Encontre problemas e corrija-os com segurança: cada correção é simulada e só é gravada quando a confirmar.">
        <button className="btn" disabled={isFetching} onClick={() => refetch()}>
          {isFetching ? 'A verificar…' : 'Verificar de novo'}
        </button>
      </PageHead>
      {!company?.isSandbox && (
        <div className="alert info" style={{ marginBottom: 16 }}>
          Quer treinar primeiro? Use a <Link to="/configuracao?tab=testes">empresa de testes</Link>: é uma cópia da empresa onde pode experimentar sem consequências.
        </div>
      )}

      <h2>Problemas encontrados {checks && <span className="muted">({total})</span>}</h2>
      {!checks ? (
        <Loading />
      ) : !checks.length ? (
        <div className="card empty">✔ Não foram encontrados problemas.</div>
      ) : (
        <div className="check-group">
          {checks.map((c) => {
            const isOpen = open[c.code] ?? c.severity === 'high';
            return (
              <div className="issue" key={c.code}>
                <header onClick={() => setOpen({ ...open, [c.code]: !isOpen })}>
                  <span className={`sev ${c.severity}`}>{SEVERITY[c.severity]}</span>
                  <h3>
                    <button className="linklike" aria-expanded={isOpen}>
                      {c.title}
                    </button>
                  </h3>
                  <span className="badge">{c.items.length}</span>
                  <span className="muted small" style={{ marginLeft: 'auto' }}>
                    {c.area}
                  </span>
                </header>
                {isOpen && (
                  <>
                    <div className="hint">{c.hint}</div>
                    <div className="check-items">
                      {c.items.map((it: any) => (
                        <div key={it.id}>
                          <span style={{ flex: 1 }}>
                            <strong>{it.label}</strong> <span className="muted">{it.detail}</span>
                          </span>
                          {it.amount && <span className="num">{eur(it.amount)}</span>}
                          {it.link && (
                            <Link className="btn small" to={it.link}>
                              Abrir
                            </Link>
                          )}
                          {it.fix && (
                            <button className="btn small primary" onClick={() => setWizard({ key: it.fix.wizard, params: it.fix.params })}>
                              Corrigir
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <h2 style={{ marginTop: 28 }}>Assistentes de correção</h2>
      <div className="wizards">
        {WIZARDS.map((w) => (
          <button key={w.key} className="wizard-card" onClick={() => setWizard({ key: w.key })}>
            <span className="muted small">{w.area}</span>
            <strong>{w.title}</strong>
            <span>{w.text}</span>
          </button>
        ))}
      </div>

      {wizard && (
        <Wizard
          k={wizard.key}
          params={wizard.params}
          onClose={() => {
            setWizard(null);
            refetch();
          }}
        />
      )}
    </>
  );
}

// ───────────── moldura comum: formulário → simular → aplicar ─────────────

function Wizard({ k, params, onClose }: { k: WizardKey; params?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [body, setBody] = useState<any>(null);
  const [sim, setSim] = useState<Simulation | null>(null);
  // qualquer alteração ao formulário invalida a simulação
  const onBody = (b: any) => {
    setBody(b);
    setSim((s) => (s?.committed ? s : null));
  };
  const simulate = () => run(async () => setSim(await post<Simulation>(`/corrections/${k}`, { ...body, commit: false })));
  const apply = () =>
    run(async () => {
      const r = await post<Simulation>(`/corrections/${k}`, { ...body, commit: true });
      setSim(r);
      qc.invalidateQueries();
    }, 'Correção aplicada');

  const Form = FORMS[k];
  return (
    <Modal
      wide
      title={TITLES[k]}
      onClose={onClose}
      footer={
        sim?.committed ? (
          <button className="btn primary" onClick={onClose}>
            Fechar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn" disabled={busy || !body} onClick={simulate}>
              Simular
            </button>
            <button className="btn primary" disabled={busy || !sim} onClick={apply} title={sim ? '' : 'Simule primeiro'}>
              Aplicar correção
            </button>
          </>
        )
      }
    >
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={sim?.committed ? { pointerEvents: 'none', opacity: 0.6 } : undefined}>
          <Form params={params} onBody={onBody} />
        </div>
        {sim && <EffectsView effects={sim.effects} steps={sim.result?.steps} committed={sim.committed} provisional={!sim.committed} />}
        {!sim && body && <p className="muted small">Carregue em Simular para ver exatamente o que vai mudar antes de aplicar.</p>}
      </div>
    </Modal>
  );
}

type FormProps = { params?: any; onBody: (b: any) => void };

/** Atualiza o corpo do pedido sempre que o formulário muda (null = incompleto). */
function useBody(onBody: (b: any) => void, body: any, deps: unknown[]) {
  useEffect(() => onBody(body), deps); // eslint-disable-line react-hooks/exhaustive-deps
}

function Reason({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <Field label="Motivo (fica registado no documento e no registo de atividade)">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </Field>
  );
}

/** Lista pesquisável de documentos de venda/guias */
function DocChooser({ types, status, value, onChange, label }: { types: string; status?: string; value: string; onChange: (id: string) => void; label: string }) {
  const [q, setQ] = useState('');
  const { data } = useQuery({ queryKey: ['docs-choose', types, status, q], queryFn: () => get<any[]>(`/documents${qs({ type: types, status, q: q || undefined })}`) });
  return (
    <Field label={label}>
      <div style={{ display: 'grid', gap: 6 }}>
        <input placeholder="Pesquisar número, cliente ou NIF" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={value} onChange={(e) => onChange(e.target.value)} size={6}>
          {(data ?? []).slice(0, 80).map((d) => (
            <option key={d.id} value={d.id}>
              {d.fullNumber} · {dmy(d.date)} · {d.customerName} · {eur(d.grossTotal)}
              {d.deliveryStatus ? ` · ${DELIVERY[d.deliveryStatus]}` : ''}
            </option>
          ))}
        </select>
      </div>
    </Field>
  );
}

interface EditLine {
  productId: string;
  code: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
}

function LinesEditor({ lines, onChange, prices = true }: { lines: EditLine[]; onChange: (l: EditLine[]) => void; prices?: boolean }) {
  const [adding, setAdding] = useState<ProductRef | null>(null);
  const set = (i: number, k: keyof EditLine, v: string) => onChange(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <table className="compact">
        <thead>
          <tr>
            <th>Artigo</th>
            <th className="num" style={{ width: 100 }}>
              Qtd.
            </th>
            {prices && (
              <>
                <th className="num" style={{ width: 110 }}>
                  Preço
                </th>
                <th className="num" style={{ width: 80 }}>
                  Desc. %
                </th>
              </>
            )}
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                {l.code} <span className="muted">{l.description}</span>
              </td>
              <td>
                <input aria-label={`Quantidade ${l.code}`} className="num" inputMode="decimal" value={l.quantity} onChange={(e) => set(i, 'quantity', e.target.value)} />
              </td>
              {prices && (
                <>
                  <td>
                    <input aria-label={`Preço ${l.code}`} className="num" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, 'unitPrice', e.target.value)} />
                  </td>
                  <td>
                    <input aria-label={`Desconto ${l.code}`} className="num" inputMode="decimal" value={l.discountPct} onChange={(e) => set(i, 'discountPct', e.target.value)} />
                  </td>
                </>
              )}
              <td>
                <button className="btn icon" aria-label={`Remover ${l.code}`} onClick={() => onChange(lines.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <div style={{ flex: 1 }}>
          <ProductPicker value={adding} onChange={setAdding} placeholder="Acrescentar artigo" />
        </div>
        <button
          className="btn small"
          disabled={!adding}
          onClick={() => {
            if (!adding) return;
            onChange([...lines, { productId: adding.id, code: adding.code, description: adding.description, quantity: '1', unitPrice: adding.price, discountPct: '0' }]);
            setAdding(null);
          }}
        >
          + Linha
        </button>
      </div>
    </div>
  );
}

const toEdit = (l: any): EditLine => ({
  productId: l.productId,
  code: l.productCode,
  description: l.description,
  quantity: String(Number(l.quantity)),
  unitPrice: String(Number(l.unitPrice)),
  discountPct: String(Number(l.discountPct)),
});
const toInput = (l: EditLine, prices = true) => ({
  productId: l.productId,
  description: l.description,
  quantity: l.quantity,
  ...(prices ? { unitPrice: l.unitPrice, discountPct: l.discountPct } : {}),
});

// ───────────── formulários ─────────────

function InvoiceForm({ params, onBody }: FormProps) {
  const [documentId, setDocumentId] = useState<string>(params?.documentId ?? '');
  const { data: doc } = useQuery({ queryKey: ['doc', documentId], queryFn: () => get(`/documents/${documentId}`), enabled: !!documentId });
  const [mode, setMode] = useState<'cancel' | 'credit'>('credit');
  const [reason, setReason] = useState('');
  const [replace, setReplace] = useState(true);
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [lines, setLines] = useState<EditLine[]>([]);
  const hasReceipts = !!doc?.payments?.some((p: any) => p.status === 'N');
  const linked = (doc?.related ?? []).filter((r: any) => r.status !== 'A');
  const cannotCancel = hasReceipts ? 'tem recibos' : linked.length ? `tem documentos ligados (${linked.map((r: any) => r.fullNumber).join(', ')})` : '';
  const fullyCredited = !!doc && linked.some((r: any) => r.documentType === 'NC') && Number(doc.openAmount) <= 0 && !hasReceipts;
  useEffect(() => {
    if (!doc) return;
    setLines(doc.lines.map(toEdit));
    setCustomer(null);
    const blocked = doc.payments?.some((p: any) => p.status === 'N') || (doc.related ?? []).some((r: any) => r.status !== 'A');
    setMode(blocked ? 'credit' : 'cancel');
  }, [doc]);
  const body =
    doc && reason.trim().length >= 3 && (!replace || lines.length)
      ? { documentId, mode, reason, replacement: replace ? { customerId: customer?.id, lines: lines.map((l) => toInput(l)) } : null }
      : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <DocChooser types="FT,FS,FR,ND" status="N" label="Documento errado" value={documentId} onChange={setDocumentId} />
      {doc && (
        <>
          <div className="alert info">
            <strong>{doc.fullNumber}</strong> · {doc.customerName} · {dmy(doc.date)} · {eur(doc.grossTotal)} · em aberto {eur(doc.openAmount)}
            {doc.origin && ` · origem ${doc.origin.fullNumber}`}
          </div>
          {fullyCredited && <div className="alert">Este documento já tem notas de crédito. Só pode creditar o que ainda não foi creditado.</div>}
          <fieldset className="plain">
            <legend>Como corrigir</legend>
            <label className="field check">
              <input type="radio" name="mode" checked={mode === 'cancel'} disabled={!!cannotCancel} onChange={() => setMode('cancel')} /> Anular o documento
              {cannotCancel && <span className="muted"> — não é possível: {cannotCancel}</span>}
            </label>
            <label className="field check">
              <input type="radio" name="mode" checked={mode === 'credit'} onChange={() => setMode('credit')} /> Emitir nota de crédito total (recomendado se o cliente já recebeu a
              fatura ou já pagou)
            </label>
          </fieldset>
          <Reason value={reason} onChange={setReason} placeholder="Ex.: quantidade faturada a mais" />
          <label className="field check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Emitir o documento correto ({DOC_NAMES[doc.documentType]})
          </label>
          {replace && (
            <>
              <Field label={`Cliente (vazio = ${doc.customerName})`}>
                <CustomerPicker value={customer} onChange={setCustomer} placeholder={doc.customerName} />
              </Field>
              <LinesEditor lines={lines} onChange={setLines} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function ReceiptForm({ onBody }: FormProps) {
  const { data: list } = useQuery({ queryKey: ['receipts-fix'], queryFn: () => get<any[]>('/receipts') });
  const [receiptId, setReceiptId] = useState('');
  const rc = list?.find((r) => r.id === receiptId);
  const [reason, setReason] = useState('');
  const [reissue, setReissue] = useState(true);
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const custId = customer?.id ?? rc?.customerId;
  const { data: open } = useQuery({ queryKey: ['open-fix', custId], queryFn: () => get<any[]>(`/receipts/open/${custId}`), enabled: reissue && !!custId });
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => {
    if (rc) setAmount(String(Number(rc.amount)));
  }, [rc]);
  useEffect(() => setChosen([]), [custId]);
  const body =
    rc && reason.trim().length >= 3 && (!reissue || (custId && Number(amount) > 0))
      ? { receiptId, reason, reissue: reissue ? { customerId: custId, amount, date, documentIds: chosen.length ? chosen : undefined } : null }
      : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  const active = (list ?? []).filter((r) => r.status === 'N');
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Field label="Recibo errado">
        <select size={6} value={receiptId} onChange={(e) => setReceiptId(e.target.value)}>
          {active.map((r) => (
            <option key={r.id} value={r.id}>
              {r.fullNumber} · {dmy(r.date)} · {r.customerName} · {eur(r.amount)} · {PAYMENT[r.paymentMethod] ?? r.paymentMethod}
            </option>
          ))}
        </select>
      </Field>
      {rc && (
        <>
          <Reason value={reason} onChange={setReason} placeholder="Ex.: recebimento registado no cliente errado" />
          <label className="field check">
            <input type="checkbox" checked={reissue} onChange={(e) => setReissue(e.target.checked)} /> Emitir o recibo correto
          </label>
          {reissue && (
            <>
              <div className="form-grid">
                <Field label={`Cliente (vazio = ${rc.customerName})`}>
                  <CustomerPicker value={customer} onChange={setCustomer} placeholder={rc.customerName} />
                </Field>
                <Field label="Valor (€)">
                  <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
                <Field label="Data">
                  <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
                </Field>
              </div>
              <Field label="Documentos a liquidar (sem escolha: dos mais antigos para os mais recentes)">
                {!open ? (
                  <Loading />
                ) : (
                  <div className="check-items" style={{ border: '1px solid var(--line)', borderRadius: 6 }}>
                    {open
                      .filter((d) => d.documentType !== 'NC')
                      .map((d) => (
                        <div key={d.id}>
                          <label className="field check" style={{ flex: 1 }}>
                            <input
                              type="checkbox"
                              checked={chosen.includes(d.id)}
                              onChange={(e) => setChosen(e.target.checked ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))}
                            />
                            {d.fullNumber} · {dmy(d.date)}
                          </label>
                          <span className="num">{eur(d.openAmount)}</span>
                        </div>
                      ))}
                    {!open.length && <Empty>O cliente não tem documentos em aberto (depois de anular o recibo, os que ele liquidava voltam a ficar em aberto).</Empty>}
                  </div>
                )}
              </Field>
            </>
          )}
        </>
      )}
    </div>
  );
}

function DuplicateForm({ params, onBody }: FormProps) {
  const [kind, setKind] = useState<'receipt' | 'supplier_payment'>(params?.kind ?? 'receipt');
  const [id, setId] = useState<string>(params?.id ?? '');
  const [reason, setReason] = useState('Lançado em duplicado');
  const { data: list } = useQuery({ queryKey: ['dup-list', kind], queryFn: () => get<any[]>(kind === 'receipt' ? '/receipts' : '/purchases/payments') });
  const body = id && reason.trim().length >= 3 ? { kind, id, reason } : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Field label="Tipo">
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as typeof kind);
            setId('');
          }}
        >
          <option value="receipt">Recibo de cliente</option>
          <option value="supplier_payment">Pagamento a fornecedor</option>
        </select>
      </Field>
      <Field label="Registo a anular (o que está a mais)">
        <select size={8} value={id} onChange={(e) => setId(e.target.value)}>
          {(list ?? [])
            .filter((r) => r.status === 'N')
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.fullNumber} · {dmy(r.date)} · {r.customerName ?? r.supplierName} · {eur(r.amount)}
              </option>
            ))}
        </select>
      </Field>
      <Reason value={reason} onChange={setReason} />
      <p className="muted small">Confirme no extrato bancário ou na caixa que o valor entrou (ou saiu) só uma vez.</p>
    </div>
  );
}

function StockForm({ params, onBody }: FormProps) {
  const { data: whs } = useQuery({ queryKey: ['warehouses'], queryFn: () => get<any[]>('/inventory/warehouses') });
  const [warehouseId, setWarehouseId] = useState<string>(params?.warehouseId ?? '');
  useEffect(() => {
    if (!warehouseId && whs?.length) setWarehouseId((whs.find((w) => w.isDefault) ?? whs[0]).id);
  }, [whs, warehouseId]);
  const { data: levels } = useQuery({ queryKey: ['levels-fix', warehouseId], queryFn: () => get<any[]>(`/inventory/levels?warehouseId=${warehouseId}`), enabled: !!warehouseId });
  const [rows, setRows] = useState<Array<{ productId: string; code: string; description: string; counted: string }>>([]);
  const [adding, setAdding] = useState<ProductRef | null>(null);
  const [reason, setReason] = useState('Contagem física');
  const inited = useMemo(() => ({ done: false }), []);
  useEffect(() => {
    if (inited.done || !levels) return;
    inited.done = true;
    const pre = params?.productId ? levels.filter((l) => l.productId === params.productId) : levels.filter((l) => Number(l.quantity) < 0);
    setRows(pre.map((l) => ({ productId: l.productId, code: l.code, description: l.description, counted: '' })));
  }, [levels, params, inited]);
  const current = (pid: string) => levels?.find((l) => l.productId === pid)?.quantity ?? '0';
  const valid = rows.filter((r) => r.counted !== '' && Number(r.counted) >= 0);
  const body = warehouseId && valid.length && reason.trim().length >= 3 ? { warehouseId, reason, lines: valid.map((r) => ({ productId: r.productId, counted: r.counted })) } : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="form-grid">
        <Field label="Armazém">
          <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {(whs ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        <Reason value={reason} onChange={setReason} />
      </div>
      <table className="compact">
        <thead>
          <tr>
            <th>Artigo</th>
            <th className="num">No sistema</th>
            <th className="num" style={{ width: 130 }}>
              Contado
            </th>
            <th style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.productId}>
              <td>
                {r.code} <span className="muted">{r.description}</span>
              </td>
              <td className="num">{qty(current(r.productId))}</td>
              <td>
                <input
                  aria-label={`Quantidade contada de ${r.code}`}
                  className="num"
                  inputMode="decimal"
                  value={r.counted}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, counted: e.target.value } : x)))}
                />
              </td>
              <td>
                <button className="btn icon" aria-label={`Remover ${r.code}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="muted">
                Acrescente os artigos contados.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row">
        <div style={{ flex: 1 }}>
          <ProductPicker value={adding} onChange={setAdding} placeholder="Acrescentar artigo" />
        </div>
        <button
          className="btn small"
          disabled={!adding}
          onClick={() => {
            if (adding && !rows.some((r) => r.productId === adding.id))
              setRows([...rows, { productId: adding.id, code: adding.code, description: adding.description, counted: '' }]);
            setAdding(null);
          }}
        >
          + Artigo
        </button>
      </div>
    </div>
  );
}

function GuideForm({ params, onBody }: FormProps) {
  const [documentId, setDocumentId] = useState<string>(params?.documentId ?? '');
  const { data: g } = useQuery({ queryKey: ['doc', documentId], queryFn: () => get(`/documents/${documentId}`), enabled: !!documentId });
  const [reason, setReason] = useState('');
  const [replace, setReplace] = useState(true);
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [ship, setShip] = useState({ address: '', postalCode: '', city: '' });
  const [plate, setPlate] = useState('');
  const [start, setStart] = useState(localDateTime(new Date(Date.now() + 5 * 60000)));
  const [lines, setLines] = useState<EditLine[]>([]);
  useEffect(() => {
    if (!g) return;
    setLines(g.lines.map(toEdit));
    setShip({ address: g.shipTo?.address ?? '', postalCode: g.shipTo?.postalCode ?? '', city: g.shipTo?.city ?? '' });
    setPlate(g.vehiclePlate ?? '');
    setCustomer(null);
  }, [g]);
  const blocked = g && (g.status !== 'N' || g.deliveryStatus === 'DELIVERED');
  const body =
    g && !blocked && reason.trim().length >= 3 && (!replace || lines.length)
      ? {
          documentId,
          reason,
          replacement: replace
            ? {
                customerId: customer?.id,
                shipTo: ship.address ? ship : null,
                vehiclePlate: plate,
                movementStartTime: new Date(start).toISOString(),
                lines: lines.map((l) => toInput(l, false)),
              }
            : null,
        }
      : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <DocChooser types="GT,GR,GA,GD" status="N" label="Guia" value={documentId} onChange={setDocumentId} />
      {g && (
        <>
          <div className={`alert ${blocked ? '' : 'info'}`}>
            <strong>{g.fullNumber}</strong> · {g.customerName} · {DELIVERY[g.deliveryStatus] ?? ''} · {g.shipTo?.address} {g.shipTo?.city} · {g.vehiclePlate || 'sem matrícula'}
            {g.atDocCodeId && ` · código AT ${g.atDocCodeId}`}
            {g.deliveryStatus === 'DELIVERED' && <div>Esta guia foi entregue: a mercadoria está no cliente. Se o problema for de faturação, use "Fatura errada".</div>}
          </div>
          {!blocked && (
            <>
              <Reason value={reason} onChange={setReason} placeholder="Ex.: morada de descarga errada" />
              {g.atDocCodeId && <p className="muted small">A guia já foi comunicada à AT: anule-a também no Portal das Finanças.</p>}
              <label className="field check">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Emitir a guia correta (sem isto, a guia é só anulada e a mercadoria volta
                ao armazém)
              </label>
              {replace && (
                <>
                  <div className="form-grid">
                    {(g.documentType === 'GT' || g.documentType === 'GR') && (
                      <Field label={`Cliente (vazio = ${g.customerName})`}>
                        <CustomerPicker value={customer} onChange={setCustomer} placeholder={g.customerName} />
                      </Field>
                    )}
                    <Field label="Matrícula">
                      <input value={plate} autoCapitalize="characters" onChange={(e) => setPlate(e.target.value.toUpperCase())} />
                    </Field>
                    <Field label="Início do transporte">
                      <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
                    </Field>
                    <Field label="Local de descarga" className="span-2">
                      <input value={ship.address} onChange={(e) => setShip({ ...ship, address: e.target.value })} />
                    </Field>
                    <Field label="Código postal">
                      <input value={ship.postalCode} onChange={(e) => setShip({ ...ship, postalCode: e.target.value })} />
                    </Field>
                    <Field label="Localidade">
                      <input value={ship.city} onChange={(e) => setShip({ ...ship, city: e.target.value })} />
                    </Field>
                  </div>
                  <LinesEditor lines={lines} onChange={setLines} prices={false} />
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function DeliveryForm({ params, onBody }: FormProps) {
  const [documentId, setDocumentId] = useState<string>(params?.documentId ?? '');
  const { data: g } = useQuery({ queryKey: ['doc', documentId], queryFn: () => get(`/documents/${documentId}`), enabled: !!documentId });
  const [status, setStatus] = useState('IN_TRANSIT');
  const [notes, setNotes] = useState('');
  const body = g && status !== g.deliveryStatus ? { documentId, status, notes: notes || undefined } : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <DocChooser types="GT,GR,GA,GD" status="N" label="Guia" value={documentId} onChange={setDocumentId} />
      {g && (
        <div className="form-grid">
          <Field label={`Estado atual: ${DELIVERY[g.deliveryStatus] ?? '—'}. Novo estado`}>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              {Object.entries(DELIVERY).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Nota" className="span-2">
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: marcada como entregue por engano" />
          </Field>
        </div>
      )}
    </div>
  );
}

function InvoiceGuidesForm({ params, onBody }: FormProps) {
  const { data: guides } = useQuery({ queryKey: ['guides-uninvoiced'], queryFn: () => get<any[]>('/documents?type=GT,GR&status=N') });
  const [chosen, setChosen] = useState<string[]>(params?.documentIds ?? []);
  const [date, setDate] = useState(today());
  const list = (guides ?? []).filter((g) => g.customerId);
  const body = chosen.length ? { documentIds: chosen, date } : null;
  useBody(onBody, body, [JSON.stringify(body)]);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Field label="Data das faturas">
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="check-items" style={{ border: '1px solid var(--line)', borderRadius: 6 }}>
        {list.map((g) => (
          <div key={g.id}>
            <label className="field check" style={{ flex: 1 }}>
              <input type="checkbox" checked={chosen.includes(g.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, g.id] : chosen.filter((x) => x !== g.id))} />
              {g.fullNumber} · {dmy(g.date)} · {g.customerName}
            </label>
            <span className="muted small">{DELIVERY[g.deliveryStatus]}</span>
            <span className="num">{eur(g.grossTotal)}</span>
          </div>
        ))}
        {guides && !list.length && <Empty>Não há guias por faturar.</Empty>}
      </div>
    </div>
  );
}

const FORMS: Record<WizardKey, (p: FormProps) => ReactNode> = {
  invoice: InvoiceForm,
  receipt: ReceiptForm,
  duplicate: DuplicateForm,
  stock: StockForm,
  guide: GuideForm,
  delivery: DeliveryForm,
  'invoice-guides': InvoiceGuidesForm,
};
