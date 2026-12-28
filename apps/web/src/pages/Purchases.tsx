import { useEffect, useRef, useState } from 'react';
import { PostalCodeField } from '../components/PostalCodeField';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, openFile, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { prepareAttachment, scanInvoiceFile } from '../lib/invoiceScan';
import { EffectsView, type Simulation } from '../components/Effects';
import { DocTrace } from '../components/DocTrace';
import { NifField } from '../components/NifField';
import { DOC_NAMES, dmy, eur, n2, PAYMENT, pcode, purchaseStatus, qty, today } from '../lib/format';
import {
  Badge,
  DataTable,
  Field,
  Loading,
  Modal,
  PageHead,
  ProductPicker,
  type ProductRef,
  SupplierPicker,
  type SupplierRef,
  useAction,
  useForm,
  UnitSelect,
  factorOf,
} from '../components/ui';

export const PTYPES = ['ECF', 'VGR', 'VFT', 'VFR', 'VND', 'VNC', 'VDF'];
const INVOICE_TYPES = ['VFT', 'VFR', 'VND'];
export const STAGES: Record<string, string> = { '': 'Por enviar', SENT: 'Enviada', CONFIRMED: 'Confirmada', SHIPPED: 'Em trânsito' };

// ───────────────────────── Fornecedores ─────────────────────────

export function SupplierForm({ initial, onClose, onSaved }: { initial?: any; onClose: () => void; onSaved?: (s: any) => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get('/brands') });
  const f = useForm({
    code: '',
    name: '',
    taxId: '',
    country: 'PT',
    address: '',
    postalCode: '',
    city: '',
    email: '',
    phone: '',
    iban: '',
    paymentTermsDays: '30',
    leadTimeDays: '7',
    brandId: '',
    isPartner: false,
    partnerPrefix: '',
    notes: '',
    active: true,
    ...(initial ?? {}),
  });
  const save = () =>
    run(
      async () => {
        const v = f.values;
        const body = { ...v, code: v.code || undefined, paymentTermsDays: Number(v.paymentTermsDays), leadTimeDays: Number(v.leadTimeDays), brandId: v.brandId || null };
        delete (body as any).id;
        delete (body as any).companyId;
        delete (body as any).createdAt;
        delete (body as any).updatedAt;
        delete (body as any).balance;
        delete (body as any).contacts;
        delete (body as any).partnerId;
        if (!body.partnerPrefix && initial?.id && !('partnerPrefix' in initial)) delete (body as any).partnerPrefix;
        const s: any = initial?.id ? await put(`/suppliers/${initial.id}`, body) : await post('/suppliers', body);
        qc.invalidateQueries();
        onSaved?.(s);
        onClose();
        return s;
      },
      (s: any) => (s?.partner?.assigned ? `Fornecedor guardado · ${s.partner.assigned} artigo(s) atribuídos ao parceiro` : 'Fornecedor guardado'),
    );
  return (
    <Modal
      title={initial?.id ? `Editar ${initial.name}` : 'Novo fornecedor'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.values.name} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <NifField form={f} kind="supplier" currentId={initial?.id} />
        <Field label="Nome" className="span-2">
          <input autoFocus={!!initial?.id} {...f.bind('name')} />
        </Field>
        <Field label="Código (automático se vazio)">
          <input {...f.bind('code')} />
        </Field>
        <Field label="Morada" className="span-2">
          <input {...f.bind('address')} />
        </Field>
        <PostalCodeField form={f} label="Código postal" />
        <Field label="Localidade">
          <input {...f.bind('city')} />
        </Field>
        <Field label="Email">
          <input {...f.bind('email')} />
        </Field>
        <Field label="Telefone">
          <input {...f.bind('phone')} />
        </Field>
        <Field label="IBAN" className="span-2">
          <input {...f.bind('iban')} />
        </Field>
        <Field label="Prazo de pagamento (dias)">
          <input type="number" min={0} {...f.bind('paymentTermsDays')} />
        </Field>
        <Field label="Prazo de entrega (dias)">
          <input type="number" min={0} {...f.bind('leadTimeDays')} />
        </Field>
        <Field label="Marca representada">
          <select {...f.bind('brandId')}>
            <option value="">—</option>
            {brands.map((b: any) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <label className="field check">
          <input type="checkbox" {...f.check('active')} /> Ativo
        </label>
        <div className="partner-box">
          <label className="field check">
            <input type="checkbox" {...f.check('isPartner')} /> <strong>Parceiro</strong> — este fornecedor também é parceiro
          </label>
          {f.values.isPartner ? (
            <>
              <div className="muted small">
                Os artigos deste fornecedor (já comprados a ele, da marca representada ou com o prefixo abaixo) passam a ter este parceiro e entram no mapa de reposições, nas
                análises e nos filtros por parceiro. As compras seguintes atribuem automaticamente os artigos novos. Artigos que já tenham outro parceiro não são alterados.
              </div>
              <Field label="Prefixo do código dos artigos (opcional, ex.: U81)">
                <input {...f.bind('partnerPrefix')} style={{ textTransform: 'uppercase' }} autoCapitalize="characters" />
              </Field>
            </>
          ) : (
            initial?.isPartner && <div className="muted small">Ao desmarcar, o parceiro fica inativo; os artigos e o histórico mantêm-se.</div>
          )}
        </div>
        <Field label="Notas" className="span-2">
          <textarea {...f.bind('notes')} />
        </Field>
      </div>
    </Modal>
  );
}

export function SupplierList() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const { data } = useQuery({ queryKey: ['suppliers', q], queryFn: () => get('/suppliers' + qs({ q })) });
  return (
    <>
      <PageHead title="Fornecedores" sub="Ficha, conta corrente e condições de compra">
        <button className="btn primary" onClick={() => setEdit({})}>
          + Novo fornecedor
        </button>
      </PageHead>
      <div className="card row" style={{ marginBottom: 16 }}>
        <input className="grow" style={{ maxWidth: 400 }} placeholder="Pesquisar por nome, NIF ou código" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(s: any) => nav(`/compras/fornecedores/${s.id}`)}
          columns={[
            { h: 'Código', r: (s: any) => s.code },
            {
              h: 'Nome',
              r: (s: any) => (
                <>
                  <strong>{s.name}</strong> {s.isPartner && <Badge color="blue" label="Parceiro" />}
                </>
              ),
            },
            { h: 'NIF', r: (s: any) => s.taxId },
            { h: 'Localidade', r: (s: any) => s.city },
            { h: 'Prazo pag.', num: true, r: (s: any) => `${s.paymentTermsDays} d` },
            { h: 'Em dívida', num: true, r: (s: any) => eur(s.balance) },
          ]}
        />
      </div>
      {edit && <SupplierForm initial={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={(s) => nav(`/compras/fornecedores/${s.id}`)} />}
    </>
  );
}

export function SupplierView() {
  const { id } = useParams();
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);
  const { data: s } = useQuery({ queryKey: ['supplier', id], queryFn: () => get(`/suppliers/${id}`) });
  const { data: st } = useQuery({ queryKey: ['supplier-statement', id], queryFn: () => get(`/purchases/statement/${id}`) });
  if (!s) return <Loading />;
  return (
    <>
      <PageHead title={s.name} sub={`${s.code} · NIF ${s.taxId || '—'} · ${[s.address, s.postalCode, s.city].filter(Boolean).join(', ')}`}>
        <button className="btn" onClick={() => setEdit(true)}>
          Editar
        </button>
        <Link className="btn" to={`/compras/novo?type=ECF&supplier=${s.id}`}>
          Encomenda
        </Link>
        <Link className="btn" to={`/compras/novo?type=VFT&supplier=${s.id}`}>
          Registar fatura
        </Link>
        <button className="btn primary" onClick={() => setPay(true)}>
          Pagar
        </button>
      </PageHead>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">Em dívida</div>
          <div className="value">{eur(st?.balance)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Vencido</div>
          <div className="value" style={{ color: Number(st?.overdue) > 0 ? 'var(--red)' : undefined }}>
            {eur(st?.overdue)}
          </div>
        </div>
        <div className="card kpi">
          <div className="label">Condições</div>
          <div className="value" style={{ fontSize: 16 }}>
            {s.paymentTermsDays} dias · entrega {s.leadTimeDays} dias
          </div>
          <div className="delta">{s.iban || 'IBAN não indicado'}</div>
        </div>
      </div>
      <div className="card flush mt">
        <h2>Conta corrente</h2>
        <DataTable
          rows={st?.movements}
          empty="Sem movimentos"
          columns={[
            { h: 'Data', r: (m: any) => dmy(m.date) },
            { h: 'Documento', r: (m: any) => (m.type === 'PAG' ? m.fullNumber : <Link to={`/compras/documentos/${m.id}`}>{m.fullNumber}</Link>) },
            { h: 'Ref. fornecedor', r: (m: any) => m.reference },
            { h: 'Vencimento', r: (m: any) => dmy(m.dueDate) },
            { h: 'Débito', num: true, r: (m: any) => (Number(m.debit) ? eur(m.debit) : '') },
            { h: 'Crédito', num: true, r: (m: any) => (Number(m.credit) ? eur(m.credit) : '') },
            { h: 'Saldo', num: true, r: (m: any) => eur(m.balance) },
          ]}
        />
      </div>
      {edit && <SupplierForm initial={s} onClose={() => setEdit(false)} />}
      {pay && <PaymentForm initialSupplier={s} onClose={() => setPay(false)} />}
    </>
  );
}

// ───────────────────────── Documentos de compra ─────────────────────────

/** Lista de documentos de compra. Com `fixedType` mostra só esse tipo (páginas do menu de compras). */
export function PurchaseList({ fixedType, title, sub, newLabel }: { fixedType?: string; title?: string; sub?: string; newLabel?: string } = {}) {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [f, setF] = useState({ type: '', q: '', from: '', to: '', open: '', status: sp.get('status') ?? '' });
  const query = { ...f, type: fixedType ?? f.type };
  const { data } = useQuery({ queryKey: ['purchases', query], queryFn: () => get('/purchases' + qs(query)) });
  const showOpen = !fixedType || ['VFT', 'VND', 'VNC'].includes(fixedType);
  return (
    <>
      <PageHead title={title ?? 'Compras'} sub={sub ?? 'Encomendas, receções, faturas e notas de crédito de fornecedores'}>
        {fixedType === 'VDF' && (
          <Link className="btn primary" to="/compras/novo?type=VDF">
            + Devolução
          </Link>
        )}
        {fixedType ? (
          fixedType !== 'VDF' &&
          fixedType !== 'VNC' &&
          fixedType !== 'VND' && (
            <Link className="btn primary" to={`/compras/novo?type=${fixedType}`}>
              + {newLabel ?? DOC_NAMES[fixedType]}
            </Link>
          )
        ) : (
          <>
            <Link className="btn" to="/compras/novo?type=ECF">
              + Encomenda
            </Link>
            <Link className="btn" to="/compras/novo?type=VGR">
              + Receção
            </Link>
            <Link className="btn primary" to="/compras/novo?type=VFT">
              + Fatura de fornecedor
            </Link>
          </>
        )}
        {fixedType && ['VDF', 'VNC', 'VND'].includes(fixedType) && (
          <span className="muted small" style={{ alignSelf: 'center' }}>
            {fixedType === 'VND'
              ? 'Crie a partir da fatura (botão «Nota de débito»)'
              : fixedType === 'VNC'
                ? 'Crie a partir da fatura ou da devolução'
                : 'Ou a partir da receção / fatura (botão «Devolver»)'}
          </span>
        )}
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          {!fixedType && (
            <Field label="Tipo">
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                <option value="">Todos</option>
                {PTYPES.map((t) => (
                  <option key={t} value={t}>
                    {t} · {DOC_NAMES[t]}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {fixedType && ['VGR', 'VDF', 'ECF'].includes(fixedType) && (
            <Field label="Estado">
              <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
                <option value="">Todos</option>
                <option value="N">{fixedType === 'VGR' ? 'Por faturar' : fixedType === 'VDF' ? 'Por creditar' : 'Em aberto'}</option>
                <option value="F">{fixedType === 'VGR' ? 'Faturadas' : fixedType === 'VDF' ? 'Creditadas' : 'Concluídas'}</option>
                <option value="A">Anulados</option>
              </select>
            </Field>
          )}
          <Field label="Pesquisa">
            <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Número, fornecedor, ref." />
          </Field>
          <Field label="De">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          {showOpen && (
            <label className="field check">
              <input type="checkbox" checked={!!f.open} onChange={(e) => setF({ ...f, open: e.target.checked ? '1' : '' })} />{' '}
              {fixedType === 'VNC' ? 'Só com crédito por usar' : 'Só por pagar'}
            </label>
          )}
        </div>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(d: any) => nav(`/compras/documentos/${d.id}`)}
          rowClass={(d: any) => (d.status === 'A' ? 'cancelled' : '')}
          columns={[
            { h: 'Número', r: (d: any) => <strong>{d.fullNumber}</strong> },
            { h: 'Data', r: (d: any) => dmy(d.date) },
            { h: 'Fornecedor', r: (d: any) => d.supplierName },
            { h: 'Ref. fornecedor', r: (d: any) => d.supplierReference },
            { h: 'Vencimento', r: (d: any) => dmy(d.dueDate ?? d.expectedDate) },
            { h: 'Total', num: true, r: (d: any) => eur(d.grossTotal) },
            { h: 'Em dívida', num: true, r: (d: any) => (Number(d.openAmount) ? eur(d.openAmount) : '') },
            {
              h: 'Estado',
              r: (d: any) => (
                <>
                  <Badge value={d.status} label={purchaseStatus(d)} />
                  {d.documentType === 'VFT' && d.subtype !== 'VND' && d.status !== 'A' && !d.checkedAt && <Badge color="orange" label="Por conferir" />}
                </>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

type PLine = {
  key: number;
  product: ProductRef | null;
  productId: string;
  description: string;
  quantity: string;
  unitCost: string;
  discountPct: string;
  taxPercentage: string;
  /** Unidade da linha (base ou alternativa: caixa, palete…) */
  unit?: string;
  originLineId?: string | null;
  scanned?: boolean;
  /** Receção: quantidade que vinha na guia (a recebida é `quantity`) */
  docQty?: string;
  /** IVA da linha como vem na fatura (totais do QR): acerta os arredondamentos do fornecedor */
  taxAmount?: string;
  reason?: string;
  note?: string;
  /** Devolução: fatura de onde vem o preço de compra */
  buyRef?: string;
  /** Devolução vinda da logística: falta ir buscar o preço ao fornecedor escolhido */
  needPrice?: boolean;
};
const REASONS = ['Partida', 'Em falta', 'A mais', 'Recusada', 'Outro'];
/** Há diferença entre a guia e o que foi recebido? */
const differs = (l: PLine) => l.docQty !== undefined && l.docQty !== '' && Number(l.docQty) !== Number(l.quantity);
let pKey = 1;
const emptyPLine = (): PLine => ({ key: pKey++, product: null, productId: '', description: '', quantity: '1', unitCost: '0', discountPct: '0', taxPercentage: '0' });

interface ReadResult {
  aiAvailable: boolean;
  aiUsed: boolean;
  qr: { issuerTaxId: string; fullNumber: string; atcud: string; date: string; grossTotal: string } | null;
  supplier: { id: string; name: string; taxId: string } | null;
  supplierTaxId: string | null;
  supplierName: string | null;
  reference: string | null;
  date: string | null;
  dueDate: string | null;
  lines: Array<{
    productId: string | null;
    productCode: string | null;
    productDescription: string | null;
    match: string | null;
    code: string | null;
    description: string;
    quantity: string;
    unitCost: string;
    discountPct: string;
    taxPercentage: string;
  }>;
  expected: { taxes: Array<{ region: string; code: string; base: string; tax: string }>; grossTotal: string } | null;
  warnings: string[];
}
/** Taxas de IVA por espaço fiscal, para comparar as bases do QR com as linhas */
const QR_RATES: Record<string, Record<string, number>> = {
  PT: { NOR: 23, INT: 13, RED: 6, ISE: 0 },
  'PT-AC': { NOR: 16, INT: 9, RED: 4, ISE: 0 },
  'PT-MA': { NOR: 22, INT: 12, RED: 4, ISE: 0 },
};

export function PurchaseForm() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const { run, busy } = useAction();
  const [type, setType] = useState(params.get('type') ?? 'VFT');
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [returnStock, setReturnStock] = useState(true);
  const [payMethod, setPayMethod] = useState('TB');
  const [accountId, setAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const [origin, setOrigin] = useState<{ id: string; fullNumber: string } | null>(null);
  const [wmsReturn, setWmsReturn] = useState<{ id: string; number: number } | null>(null);
  const [lines, setLines] = useState<PLine[]>([emptyPLine()]);
  const [scan, setScan] = useState<ReadResult | null>(null);
  const [scanning, setScanning] = useState('');
  const [file, setFile] = useState<{ name: string; mimeType: string; data: string } | null>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const attachRef = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(false);
  const { data: readerStatus } = useQuery({ queryKey: ['read-invoice-status'], queryFn: () => get<{ aiAvailable: boolean }>('/purchases/read-invoice'), staleTime: 300_000 });
  const { data: aiCount } = useQuery({
    queryKey: ['read-invoice-usage'],
    queryFn: () => get<{ reads: number; included: number; limit: number; billable: number; price: string; amount: string }>('/purchases/read-invoice/usage'),
    enabled: !!readerStatus?.aiAvailable,
    staleTime: 60_000,
  });
  const attachOnly = (f: File) =>
    run(async () => {
      try {
        setFile(await prepareAttachment(f));
        setManual(true);
      } finally {
        if (attachRef.current) attachRef.current.value = '';
      }
    }, 'Ficheiro anexado');
  const isVGR = type === 'VGR';
  const isInvoice = INVOICE_TYPES.includes(type);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => get('/inventory/warehouses') });
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts'), enabled: type === 'VFR' });
  /** Tabela de preços do fornecedor (preço por unidade base e desconto), proposta nas novas linhas */
  const { data: catalog = [] } = useQuery({
    queryKey: ['purchasing-prices', supplier?.id],
    queryFn: () => get<any[]>(`/purchasing/prices/${supplier!.id}`),
    enabled: !!supplier && !origin,
  });

  /** Carrega um documento de origem (encomenda, guia…): fornecedor, armazém e linhas pendentes */
  const loadOrigin = async (from: string) => {
    const tpl = await get(`/purchases/${from}/template/${type}`);
    const src = await get(`/purchases/${from}`);
    setSupplier(await get(`/suppliers/${tpl.supplierId}`));
    setOrigin({ id: src.id, fullNumber: src.fullNumber + (src.supplierReference ? ` · fatura do fornecedor ${src.supplierReference}` : '') });
    if (tpl.warehouseId) setWarehouseId(tpl.warehouseId);
    setLines(
      tpl.lines.map((l: any) => ({
        key: pKey++,
        product: null,
        productId: l.productId,
        description: l.description,
        quantity: String(Number(l.quantity)),
        unitCost: String(Number(l.unitCost)),
        discountPct: String(Number(l.discountPct)),
        taxPercentage: String(Number(l.taxPercentage)),
        unit: l.unit ?? '',
        originLineId: l.originLineId,
        docQty: type === 'VGR' ? String(Number(l.quantity)) : undefined,
      })),
    );
  };
  /** Liga a fatura à nossa encomenda ao fornecedor. Se já houver linhas (lidas da fatura), mantém-nas e só as associa às da encomenda. */
  const linkOrder = (id: string) =>
    run(async () => {
      if (!id) {
        setOrigin(null);
        setLines((ls) => ls.map((l) => ({ ...l, originLineId: null })));
        return;
      }
      const filled = lines.filter((l) => l.productId);
      if (!filled.length || window.confirm('Substituir as linhas pelas da encomenda?\n\nCancelar = manter as linhas atuais (lidas da fatura) e só ligar à encomenda.')) {
        await loadOrigin(id);
        return;
      }
      const tpl = await get(`/purchases/${id}/template/${type}`);
      const src = await get(`/purchases/${id}`);
      setOrigin({ id: src.id, fullNumber: src.fullNumber });
      const used = new Set<string>();
      setLines((ls) =>
        ls.map((l) => {
          const m = tpl.lines.find((t: any) => t.productId === l.productId && t.originLineId && !used.has(t.originLineId));
          if (m) used.add(m.originLineId);
          return { ...l, originLineId: m?.originLineId ?? null };
        }),
      );
    });
  const { data: returnable = [] } = useQuery({
    queryKey: ['returnable', supplier?.id],
    queryFn: () => get<any[]>(`/purchases/returnable/${supplier!.id}`),
    enabled: !!supplier && type === 'VDF' && !params.get('from'),
  });
  const pickReturnInvoice = (id: string) =>
    run(async () => {
      if (!id) {
        setOrigin(null);
        setLines((ls) => ls.map((l) => ({ ...l, originLineId: null })));
        return;
      }
      if (lines.some((l) => l.productId) && !window.confirm('Substituir as linhas pelas da fatura escolhida?')) return;
      await loadOrigin(id);
      setLines((ls) => [...ls.map((l) => ({ ...l, buyRef: 'preço da fatura' })), emptyPLine()]);
    });
  const { data: supplierOrders = [] } = useQuery({
    queryKey: ['supplier-orders', supplier?.id],
    queryFn: () => get<any[]>(`/purchases?type=ECF&supplierId=${supplier!.id}`),
    enabled: !!supplier && (isInvoice || isVGR) && !params.get('from'),
  });

  useEffect(() => {
    const sid = params.get('supplier');
    if (sid) get(`/suppliers/${sid}`).then(setSupplier);
    const from = params.get('from');
    if (from) loadOrigin(from).catch(() => {});
    // devolução ao fornecedor decidida na inspeção de uma devolução (logística inversa)
    const dev = params.get('devolucao');
    if (dev && type === 'VDF')
      run(async () => {
        const r = await get<any>(`/wms/returns/${dev}`);
        const ls = r.lines.filter((l: any) => l.decision === 'DEVOLVER_FORNECEDOR');
        const prods = await Promise.all(ls.map((l: any) => get<any>(`/products/${l.productId}`)));
        const hints = await Promise.all(ls.map((l: any) => get<any>(`/purchases/return-hint/${l.productId}`).catch(() => ({}))));
        setWmsReturn({ id: r.id, number: r.number });
        if (r.warehouseId) setWarehouseId(r.warehouseId);
        setNotes(`Devolução n.º ${r.number}${r.reason ? ` · ${r.reason}` : ''}`);
        const sup = hints.find((h) => h.supplierId)?.supplierId;
        if (sup) setSupplier(await get(`/suppliers/${sup}`));
        setLines([
          ...ls.map((l: any, i: number) => ({
            ...emptyPLine(),
            product: prods[i] as ProductRef,
            productId: l.productId,
            description: prods[i].description,
            unit: prods[i].unit,
            quantity: String(Number(l.quantity)),
            unitCost: String(Number(prods[i].lastCost ?? 0)),
            taxPercentage: String(Number(hints[i].taxPercentage ?? 0)),
            needPrice: true,
          })),
        ]);
      });
  }, []); // eslint-disable-line
  // preço de compra da última fatura do fornecedor para as linhas vindas da devolução
  useEffect(() => {
    if (type !== 'VDF' || !supplier || origin) return;
    const todo = lines.filter((l) => l.needPrice && l.productId);
    if (!todo.length) return;
    todo.forEach((l) =>
      get<any[]>(`/purchases/returnable/${supplier.id}?productId=${l.productId}`)
        .then((rs) => {
          const r = rs.find((x) => x.documentType !== 'VGR') ?? rs[0];
          const full = l.product as any;
          if (!r) return setLine(l.key, { needPrice: false, buyRef: 'sem compras deste artigo a este fornecedor' });
          const cost = (Number(r.unitCost) / factorOf(full, r.unit || full?.unit)) * factorOf(full, l.unit || full?.unit);
          setLine(l.key, {
            needPrice: false,
            unitCost: String(+cost.toFixed(4)),
            discountPct: String(Number(r.discountPct)),
            taxPercentage: String(Number(r.taxPercentage)),
            buyRef: `${r.fullNumber}${r.supplierReference ? ` · fatura ${r.supplierReference}` : ''} · ${dmy(r.date)}`,
          });
        })
        .catch(() => setLine(l.key, { needPrice: false })),
    );
  }, [supplier?.id, lines.length]); // eslint-disable-line

  const readInvoice = (file: File) =>
    run(async () => {
      try {
        setScanning('A procurar o código QR…');
        const f = await scanInvoiceFile(file);
        // o ficheiro fica guardado com o documento (as fotografias vão reduzidas, em JPEG)
        setFile({ name: f.mediaType === 'application/pdf' ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg', mimeType: f.mediaType, data: f.data });
        setScanning(f.qr ? 'QR lido. A preparar o lançamento…' : isVGR ? 'A ler a guia…' : 'A ler a fatura…');
        const r = await post<ReadResult>('/purchases/read-invoice', { ...f, kind: isVGR ? 'transport' : 'invoice' });
        setScan(r);
        if (r.aiUsed) qc.invalidateQueries({ queryKey: ['read-invoice-usage'] });
        if (r.reference) setRef(r.reference);
        if (r.date) setDate(r.date);
        if (r.dueDate) setDueDate(r.dueDate);
        if (r.supplier) setSupplier(await get<SupplierRef>(`/suppliers/${r.supplier.id}`));
        if (r.lines.length) {
          // sem preço na guia: usa o último custo do artigo
          const costs = await Promise.all(
            r.lines.map((l) => (l.productId && (l.unitCost === '' || l.taxPercentage === '') ? get(`/products/${l.productId}`).catch(() => null) : Promise.resolve(null))),
          );
          setLines([
            ...r.lines.map((l, i) => ({
              key: pKey++,
              product: l.productId ? ({ id: l.productId, code: l.productCode ?? '', description: l.productDescription ?? l.description } as ProductRef) : null,
              productId: l.productId ?? '',
              description: l.productDescription ?? l.description,
              quantity: String(Number(l.quantity)),
              unitCost: l.unitCost === '' ? String(Number(costs[i]?.lastCost ?? 0)) : String(Number(l.unitCost)),
              discountPct: String(Number(l.discountPct)),
              taxPercentage: l.taxPercentage === '' ? String(Number(costs[i]?.taxPercentage ?? 0)) : String(Number(l.taxPercentage)),
              scanned: true,
              docQty: isVGR ? String(Number(l.quantity)) : undefined,
            })),
            emptyPLine(),
          ]);
        }
      } finally {
        setScanning('');
        if (fileRef.current) fileRef.current.value = '';
        if (camRef.current) camRef.current.value = '';
      }
    });
  const createScannedSupplier = () =>
    run(async () => {
      if (!scan?.supplierTaxId) return;
      const name = window.prompt('Nome do fornecedor', scan.supplierName ?? '')?.trim();
      if (!name) return;
      const sup = await post<{ id: string }>('/suppliers', { name, taxId: scan.supplierTaxId });
      setSupplier(await get<SupplierRef>(`/suppliers/${sup.id}`));
      setScan({ ...scan, supplier: { id: sup.id, name, taxId: scan.supplierTaxId }, warnings: scan.warnings.filter((w) => !w.includes('ainda não existe')) });
    }, 'Fornecedor criado');

  /** Sem linhas lidas: lança o que falta por taxa de IVA (totais do QR) num artigo genérico de serviço, sem stock */
  const fillFromTotals = (missing: Array<{ rate: number; base: number; tax?: number }>) =>
    run(async () => {
      const item = await post<{ id: string; code: string; description: string }>('/purchases/read-invoice/generic-item', {});
      const add: PLine[] = missing
        .filter((m) => Math.abs(m.base) >= 0.01)
        .map((m) => ({
          ...emptyPLine(),
          key: pKey++,
          product: { id: item.id, code: item.code, description: item.description } as ProductRef,
          productId: item.id,
          description: `Compras diversas — IVA ${m.rate}% (fatura ${ref || scan?.reference || ''})`.trim(),
          quantity: '1',
          unitCost: m.base.toFixed(2),
          discountPct: '0',
          taxPercentage: String(m.rate),
          taxAmount: m.tax != null ? m.tax.toFixed(2) : undefined,
          scanned: true,
        }));
      setLines((ls) => [...ls.filter((l) => l.productId), ...add, emptyPLine()]);
    }, 'Linhas preenchidas com os totais da fatura');
  const setLine = (key: number, patch: Partial<PLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (key: number, p: ProductRef | null) => {
    if (!p) return;
    get(`/products/${p.id}`).then((full) => {
      const scanned = lines.find((l) => l.key === key)?.scanned;
      const cat = catalog.find((c: any) => c.productId === p.id);
      const unit = full.purchaseUnit || p.unit;
      const baseCost = cat ? Number(cat.listPrice) : Number(full.lastCost ?? 0);
      setLine(
        key,
        scanned
          ? { product: { ...p, units: full.units, purchaseUnit: full.purchaseUnit }, productId: p.id, description: p.description, unit: p.unit }
          : {
              product: { ...p, units: full.units, purchaseUnit: full.purchaseUnit },
              productId: p.id,
              description: p.description,
              unit,
              unitCost: String(+(baseCost * factorOf(full, unit)).toFixed(4)),
              ...(cat ? { discountPct: String(Number(cat.discountPct)) } : {}),
              taxPercentage: String(Number(p.taxPercentage)),
            },
      );
      setLines((ls) => (ls[ls.length - 1].productId ? [...ls, emptyPLine()] : ls));
      // devolução sem fatura escolhida: preço de compra da última fatura deste fornecedor com o artigo
      if (type === 'VDF' && supplier && !origin && !scanned)
        get<any[]>(`/purchases/returnable/${supplier.id}?productId=${p.id}`)
          .then((rs) => {
            const r = rs.find((x) => x.documentType !== 'VGR') ?? rs[0];
            if (!r) return setLine(key, { buyRef: 'sem compras deste artigo a este fornecedor' });
            const cost = (Number(r.unitCost) / factorOf(full, r.unit || p.unit)) * factorOf(full, unit);
            setLine(key, {
              unitCost: String(+cost.toFixed(4)),
              discountPct: String(Number(r.discountPct)),
              taxPercentage: String(Number(r.taxPercentage)),
              buyRef: `${r.fullNumber}${r.supplierReference ? ` · fatura ${r.supplierReference}` : ''} · ${dmy(r.date)}`,
            });
          })
          .catch(() => {});
    });
  };
  const calc = lines
    .filter((l) => l.productId)
    .map((l) => {
      const net = Math.round(Number(l.quantity || 0) * Number(l.unitCost) * (1 - Number(l.discountPct) / 100) * 100) / 100;
      const calcTax = Math.round(net * Number(l.taxPercentage)) / 100;
      const tax = l.taxAmount != null && Math.abs(Number(l.taxAmount) - calcTax) <= Math.max(0.05, Math.abs(calcTax) * 0.002) ? Number(l.taxAmount) : calcTax;
      return { ...l, net, tax };
    });
  const net = calc.reduce((s, l) => s + l.net, 0);
  const tax = calc.reduce((s, l) => s + l.tax, 0);

  const payload = () => {
    if (!supplier) throw new Error('Escolha o fornecedor');
    return {
      documentType: type,
      supplierId: supplier.id,
      supplierReference: ref || undefined,
      date,
      dueDate: dueDate || undefined,
      expectedDate: type === 'ECF' && dueDate ? dueDate : undefined,
      warehouseId: warehouseId || undefined,
      originId: origin?.id,
      wmsReturnId: wmsReturn?.id,
      returnStock: type === 'VNC' ? returnStock : undefined,
      paymentMethod: type === 'VFR' ? payMethod : undefined,
      accountId: type === 'VFR' && accountId ? accountId : undefined,
      notes: notes || undefined,
      lines: calc.map((l) => ({
        productId: l.productId,
        description: l.description,
        quantity: String(Number(l.quantity || 0)),
        unitCost: l.unitCost,
        unit: l.unit || undefined,
        discountPct: l.discountPct,
        taxPercentage: l.taxPercentage,
        taxAmount: l.taxAmount || undefined,
        originLineId: l.originLineId || undefined,
        ...(isVGR && l.docQty !== undefined && l.docQty !== ''
          ? { documentQuantity: String(Number(l.docQty)), differenceReason: differs(l) ? (l.reason ?? '') : '', differenceNote: differs(l) ? (l.note ?? '') : '' }
          : {}),
      })),
      file: file ?? undefined,
    };
  };
  const [preview, setPreview] = useState<Simulation | null>(null);
  const missingReason = isVGR ? calc.findIndex((l) => differs(l) && !l.reason) : -1;
  const simulate = () => run(async () => setPreview(await post<Simulation>('/purchases/preview', payload())));

  const submit = () =>
    run(async () => {
      const d = await post('/purchases', payload());
      qc.invalidateQueries();
      nav(`/compras/documentos/${d.id}`);
    }, 'Documento registado');

  return (
    <>
      <PageHead
        title={`Novo · ${DOC_NAMES[type]}`}
        sub={
          type === 'VFT' || type === 'VFR'
            ? `Registe a ${type === 'VFR' ? 'fatura-recibo (fica paga no ato)' : 'fatura'} recebida do fornecedor. Se não vier de uma receção, dá entrada do stock ao custo indicado.`
            : type === 'VND'
              ? 'Nota de débito do fornecedor (portes, acertos de preço…): aumenta a dívida, não mexe no stock.'
              : type === 'VDF'
                ? 'Devolução de mercadoria ao fornecedor: sai do stock e fica à espera da nota de crédito.'
                : type === 'ECF'
                  ? 'Os preços e descontos são propostos a partir da tabela de preços do fornecedor. Acima do limite de autorização, a encomenda fica por aprovar.'
                  : isVGR
                    ? 'Fotografe ou escolha o PDF da guia de transporte: as linhas são preenchidas. Antes de registar, corrija o que foi recebido (ex.: unidades partidas na descarga).'
                    : undefined
        }
      >
        <button className="btn" onClick={() => nav(-1)}>
          Cancelar
        </button>
        {(isInvoice || type === 'VNC' || isVGR) && (
          <>
            <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => e.target.files?.[0] && readInvoice(e.target.files[0])} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && readInvoice(e.target.files[0])} />
            <input ref={attachRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => e.target.files?.[0] && attachOnly(e.target.files[0])} />
            {(isVGR || file || manual || scan) && (
              <button className={`btn${isVGR && !file ? ' primary' : ''}`} disabled={busy} onClick={() => fileRef.current?.click()}>
                {scanning ? 'A ler…' : isVGR ? '📷 Guia de transporte (foto ou PDF)' : file ? 'Ler outro ficheiro' : 'Ler fatura (foto ou PDF)'}
              </button>
            )}
            {!isVGR && (file || manual || scan) && (
              <button className="btn" disabled={busy} onClick={() => attachRef.current?.click()}>
                📎 {file ? 'Trocar anexo' : 'Anexar ficheiro'}
              </button>
            )}
          </>
        )}
        <button className="btn" disabled={busy || !supplier || !calc.length || missingReason >= 0} onClick={simulate}>
          Pré-visualizar
        </button>
        <button className="btn primary" disabled={busy || !supplier || !calc.length || missingReason >= 0} onClick={submit}>
          Registar
        </button>
      </PageHead>
      {missingReason >= 0 && (
        <div className="alert error" style={{ marginBottom: 12 }}>
          Linha {lines.findIndex((l) => l.key === calc[missingReason].key) + 1}: a quantidade recebida é diferente da guia — indique o motivo.
        </div>
      )}
      {file && (
        <div className="sim-banner" style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
          📎 <strong>{file.name}</strong> fica guardado com o documento.
          <button className="btn small" onClick={() => setFile(null)}>
            Retirar
          </button>
        </div>
      )}
      {preview && (
        <Modal
          wide
          title={`Pré-visualização · ${DOC_NAMES[type]} ${preview.result.fullNumber}`}
          onClose={() => setPreview(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPreview(null)}>
                Voltar e corrigir
              </button>
              <button className="btn primary" disabled={busy} onClick={submit}>
                Registar
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            <strong>{preview.result.supplierName}</strong> · {dmy(preview.result.date)} · total <strong>{eur(preview.result.grossTotal)}</strong>
          </p>
          <EffectsView effects={preview.effects} provisional />
        </Modal>
      )}
      {scanning && <div className="sim-banner">{scanning}</div>}
      {scan && (
        <ScanPanel transport={isVGR} scan={scan} lines={calc} onCreateSupplier={createScannedSupplier} onFillTotals={fillFromTotals} onClose={() => setScan(null)} busy={busy} />
      )}
      {(isInvoice || type === 'VNC') && !file && !manual && !scan && !scanning && (
        <div className="card entry-choice">
          <h3 style={{ marginTop: 0 }}>Como quer registar {type === 'VNC' ? 'a nota de crédito' : 'a fatura'}?</h3>
          <div className="entry-options">
            <button className="entry-option" disabled={busy} onClick={() => camRef.current?.click()}>
              <span className="entry-ico">📷</span>
              <strong>Tirar fotografia</strong>
              <span className="muted small">Fotografe o documento: os campos são lidos e preenchidos automaticamente.</span>
            </button>
            <button className="entry-option" disabled={busy} onClick={() => fileRef.current?.click()}>
              <span className="entry-ico">📄</span>
              <strong>Ler ficheiro</strong>
              <span className="muted small">Escolha o PDF ou a imagem recebida por email: lê e preenche os campos.</span>
            </button>
            <button className="entry-option" disabled={busy} onClick={() => attachRef.current?.click()}>
              <span className="entry-ico">✍️</span>
              <strong>Registar à mão e anexar</strong>
              <span className="muted small">Preenche os campos e o ficheiro (PDF, JPG, PNG) fica anexado ao documento.</span>
            </button>
          </div>
          <div className="row mt" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <span className="muted small">
              {readerStatus?.aiAvailable
                ? 'A leitura preenche fornecedor, número, datas, linhas (artigo, quantidade, preço, desconto, IVA) e confere os totais com o QR da AT.'
                : 'A leitura usa o código QR da AT: fornecedor, número, data e totais por taxa de IVA. A leitura das linhas fica disponível quando a chave da API Claude estiver configurada no servidor.'}
              {aiCount && (
                <>
                  <br />
                  Leituras automáticas este mês: <strong>{aiCount.reads}</strong>
                  {aiCount.limit ? ` de ${aiCount.limit}` : ''}
                  {aiCount.included ? ` · ${aiCount.included} incluídas` : ''}
                  {Number(aiCount.price) > 0 && ` · a debitar ${aiCount.billable} × ${eur(aiCount.price)} = ${eur(aiCount.amount)} (sem IVA)`}
                </>
              )}
            </span>
            <button className="btn small" onClick={() => setManual(true)}>
              Registar à mão sem anexo
            </button>
          </div>
        </div>
      )}
      <div className="card">
        <div className="form-grid">
          <Field label="Tipo">
            <select value={type} onChange={(e) => setType(e.target.value)} disabled={!!origin}>
              {PTYPES.map((t) => (
                <option key={t} value={t}>
                  {t} · {DOC_NAMES[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Fornecedor" className="span-2">
            <SupplierPicker
              value={supplier}
              onChange={setSupplier}
              placeholder="Nome ou NIF"
              autoFocus={!supplier && (manual || !!file || !!scan || !(isInvoice || type === 'VNC'))}
            />
          </Field>
          <Field label={isInvoice ? 'N.º do documento do fornecedor *' : 'Referência do fornecedor'}>
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={isInvoice ? 'Obrigatório' : ''} />
          </Field>
          <Field label="Data">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {type === 'VFR' && (
            <>
              <Field label="Meio de pagamento">
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                  {Object.entries(PAYMENT).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Conta">
                <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Por omissão</option>
                  {accounts.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {(type === 'VFT' || type === 'VND' || type === 'ECF') && (
            <Field label={type === 'ECF' ? 'Entrega prevista' : 'Vencimento'}>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} title={type === 'ECF' ? undefined : 'Vazio = prazo de pagamento do fornecedor'} />
            </Field>
          )}
          <Field label="Armazém">
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Por omissão</option>
              {warehouses.map((w: any) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </Field>
          {type === 'VDF' && supplier && !params.get('from') ? (
            <Field label="Fatura do fornecedor com a mercadoria" className="span-2">
              <select value={origin?.id ?? ''} onChange={(e) => pickReturnInvoice(e.target.value)}>
                <option value="">— Escolher artigo a artigo (preço da última compra) —</option>
                {returnable.map((o: any) => (
                  <option key={o.id} value={o.id}>
                    {o.supplierReference ? `${o.documentType === 'VGR' ? 'Guia' : 'Fatura'} ${o.supplierReference} · ` : ''}
                    {o.fullNumber} · {dmy(o.date)} · {eur(o.grossTotal)}
                    {o.documentType === 'VGR' ? ' · receção por faturar' : ''}
                  </option>
                ))}
              </select>
            </Field>
          ) : (isInvoice || isVGR) && supplier && !params.get('from') ? (
            <Field label="N/ encomenda ao fornecedor (opcional)" className="span-2">
              <select value={origin?.id ?? ''} onChange={(e) => linkOrder(e.target.value)}>
                <option value="">— Sem encomenda —</option>
                {(Array.isArray(supplierOrders) ? supplierOrders : ((supplierOrders as any).items ?? []))
                  .filter((o: any) => o.status !== 'A')
                  .map((o: any) => (
                    <option key={o.id} value={o.id}>
                      {o.fullNumber} · {dmy(o.date)} · {eur(o.grossTotal)}
                      {o.status === 'F' ? ' · já faturada' : ''}
                    </option>
                  ))}
              </select>
            </Field>
          ) : (
            origin && (
              <Field label="Documento de origem">
                <input value={origin.fullNumber} disabled />
              </Field>
            )
          )}
          {type === 'VNC' && (
            <label className="field check">
              <input type="checkbox" checked={returnStock} onChange={(e) => setReturnStock(e.target.checked)} /> Devolução de mercadoria (retira do stock)
            </label>
          )}
        </div>
      </div>
      <div className="card mt">
        <h2>Linhas</h2>
        <div className="table-wrap">
          <table className="lines">
            <thead>
              <tr>
                <th style={{ minWidth: 240 }}>Artigo</th>
                <th>Descrição</th>
                {isVGR && (
                  <th className="num" style={{ width: 90 }} title="Quantidade indicada na guia de transporte">
                    Qtd. guia
                  </th>
                )}
                <th className="num" style={{ width: 90 }}>
                  {isVGR ? 'Recebida' : 'Qtd.'}
                </th>
                <th style={{ width: 80 }}>Un.</th>
                {isVGR && <th style={{ width: 190 }}>Diferença</th>}
                <th className="num" style={{ width: 110 }}>
                  Custo unit.
                </th>
                <th className="num" style={{ width: 80 }}>
                  Desc. %
                </th>
                <th className="num" style={{ width: 80 }}>
                  IVA %
                </th>
                <th className="num" style={{ width: 110 }}>
                  Total s/ IVA
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const c = calc.find((x) => x.key === l.key);
                return (
                  <tr key={l.key}>
                    <td>
                      {l.product || !l.productId ? (
                        <ProductPicker value={l.product} onChange={(p) => pick(l.key, p)} placeholder="Código ou descrição" />
                      ) : (
                        <span className="muted">{l.description}</span>
                      )}
                    </td>
                    <td>
                      <input value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} />
                      {l.buyRef && (
                        <div className="muted small" style={{ marginTop: 2 }}>
                          🧾 {l.buyRef}
                        </div>
                      )}
                    </td>
                    {isVGR && (
                      <td>
                        <input
                          className="right"
                          inputMode="decimal"
                          value={l.docQty ?? ''}
                          placeholder={l.productId ? l.quantity : ''}
                          onChange={(e) => setLine(l.key, { docQty: e.target.value.replace(',', '.') })}
                          aria-label="Quantidade na guia"
                        />
                      </td>
                    )}
                    <td>
                      <input
                        className="right"
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(',', '.') })}
                        aria-label={isVGR ? 'Quantidade recebida' : 'Quantidade'}
                        style={isVGR && differs(l) ? { borderColor: 'var(--orange, #c77700)', background: '#fff6e5' } : undefined}
                      />
                    </td>
                    <td>
                      <UnitSelect
                        product={l.product}
                        value={l.unit || l.product?.unit || ''}
                        onChange={(unit, f, prev) => setLine(l.key, { unit, unitCost: String(+((Number(l.unitCost) / prev) * f).toFixed(4)) })}
                      />
                    </td>
                    {isVGR && (
                      <td>
                        {differs(l) ? (
                          <>
                            <div className="small" style={{ color: Number(l.quantity) < Number(l.docQty) ? 'var(--red)' : 'var(--text-2)', fontWeight: 600 }}>
                              {Number(l.quantity) - Number(l.docQty) > 0 ? '+' : ''}
                              {qty(Number(l.quantity) - Number(l.docQty))}
                            </div>
                            <select
                              value={l.reason ?? ''}
                              onChange={(e) => setLine(l.key, { reason: e.target.value })}
                              aria-label="Motivo"
                              style={!l.reason ? { borderColor: 'var(--red)' } : undefined}
                            >
                              <option value="">Motivo…</option>
                              {REASONS.map((x) => (
                                <option key={x}>{x}</option>
                              ))}
                            </select>
                            <input
                              value={l.note ?? ''}
                              onChange={(e) => setLine(l.key, { note: e.target.value })}
                              placeholder="Observação (ex.: partido na descarga)"
                              style={{ marginTop: 4 }}
                              aria-label="Observação"
                            />
                          </>
                        ) : (
                          <span className="muted small">{l.productId ? 'Conforme' : ''}</span>
                        )}
                      </td>
                    )}
                    <td>
                      <input className="right" inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(l.key, { unitCost: e.target.value.replace(',', '.') })} />
                    </td>
                    <td>
                      <input className="right" inputMode="decimal" value={l.discountPct} onChange={(e) => setLine(l.key, { discountPct: e.target.value.replace(',', '.') })} />
                    </td>
                    <td>
                      <input className="right" inputMode="decimal" value={l.taxPercentage} onChange={(e) => setLine(l.key, { taxPercentage: e.target.value.replace(',', '.') })} />
                    </td>
                    <td className="num">{c ? eur(c.net) : ''}</td>
                    <td>
                      {lines.length > 1 && (
                        <button className="btn icon danger" aria-label="Remover linha" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="row mt" style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div className="grow" style={{ maxWidth: 520 }}>
            <button className="btn small" onClick={() => setLines((ls) => [...ls, emptyPLine()])}>
              + Linha
            </button>
            <Field label="Notas internas">
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          <div className="totals-box">
            <div>
              <span>Total sem IVA</span>
              <span>{eur(net)}</span>
            </div>
            <div>
              <span>IVA</span>
              <span>{eur(tax)}</span>
            </div>
            <div className="grand">
              <span>Total</span>
              <span>{eur(net + tax)}</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function PurchaseView() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  const { data: d } = useQuery({ queryKey: ['purchase', id], queryFn: () => get(`/purchases/${id}`) });
  if (!d) return <Loading />;
  return (
    <>
      <PageHead
        title={`${DOC_NAMES[pcode(d)]} ${d.fullNumber}`}
        sub={
          <span className="row">
            <Badge value={d.status} label={purchaseStatus(d)} /> {d.supplierReference && `Ref. fornecedor ${d.supplierReference}`}
          </span>
        }
      >
        {d.status === 'N' && d.documentType === 'ECF' && !['P', 'R'].includes(d.approvalStatus) && (
          <>
            <Link className="btn" to={`/compras/novo?type=VGR&from=${d.id}`}>
              Receber mercadoria
            </Link>
            <Link className="btn primary" to={`/compras/novo?type=VFT&from=${d.id}`}>
              Registar fatura
            </Link>
          </>
        )}
        {d.status === 'N' && d.documentType === 'VGR' && (
          <>
            <Link className="btn" to={`/compras/novo?type=VFR&from=${d.id}`}>
              Fatura-recibo
            </Link>
            <Link className="btn primary" to={`/compras/novo?type=VFT&from=${d.id}`}>
              Registar fatura
            </Link>
          </>
        )}
        {d.status !== 'A' && (d.documentType === 'VGR' || (d.documentType === 'VFT' && d.subtype !== 'VND')) && (
          <Link className="btn" to={`/compras/novo?type=VDF&from=${d.id}`}>
            Devolver
          </Link>
        )}
        {d.status === 'N' && d.documentType === 'VFT' && (
          <>
            {d.subtype !== 'VND' && (
              <Link className="btn" to={`/compras/novo?type=VND&from=${d.id}`}>
                Nota de débito
              </Link>
            )}
            <Link className="btn" to={`/compras/novo?type=VNC&from=${d.id}`}>
              Nota de crédito
            </Link>
          </>
        )}
        {d.status === 'N' && d.documentType === 'VDF' && (
          <Link className="btn primary" to={`/compras/novo?type=VNC&from=${d.id}`}>
            Registar nota de crédito
          </Link>
        )}
        {d.status !== 'A' && can('MANAGER') && (
          <button className="btn danger" onClick={() => setCancel(true)}>
            Anular
          </button>
        )}
      </PageHead>
      <div className="grid grid-3">
        <div className="card">
          <h3>Fornecedor</h3>
          <Link to={`/compras/fornecedores/${d.supplierId}`}>
            <strong>{d.supplierName}</strong>
          </Link>
          <div className="muted">NIF {d.supplierTaxId || '—'}</div>
        </div>
        <div className="card">
          <h3>Datas</h3>
          <div>Data: {dmy(d.date)}</div>
          {d.dueDate && <div>Vencimento: {dmy(d.dueDate)}</div>}
          {d.expectedDate && <div>Entrega prevista: {dmy(d.expectedDate)}</div>}
          {d.origin && (
            <div>
              Origem: <Link to={`/compras/documentos/${d.origin.id}`}>{d.origin.fullNumber}</Link>
            </div>
          )}
        </div>
        <div className="card">
          <div className="totals-box">
            <div>
              <span>Sem IVA</span>
              <span>{eur(d.netTotal)}</span>
            </div>
            <div>
              <span>IVA</span>
              <span>{eur(d.taxTotal)}</span>
            </div>
            <div className="grand">
              <span>Total</span>
              <span>{eur(d.grossTotal)}</span>
            </div>
            {['VFT', 'VNC'].includes(d.documentType) && (
              <div>
                <span>Em aberto</span>
                <strong>{eur(d.openAmount)}</strong>
              </div>
            )}
          </div>
        </div>
      </div>
      {d.status === 'A' && <div className="alert error mt">Anulado: {d.cancelReason}</div>}
      {d.documentType === 'ECF' && d.status !== 'A' && <OrderWorkflow d={d} />}
      {d.documentType === 'VFT' && d.subtype !== 'VND' && d.status !== 'A' && (
        <div className="card mt row" style={{ justifyContent: 'space-between' }}>
          <span>
            <strong>Conferência:</strong>{' '}
            {d.checkedAt ? (
              <>
                <Badge color="green" label="Conferida" /> {new Date(d.checkedAt).toLocaleDateString('pt-PT')} {d.checkNote && `· ${d.checkNote}`}
              </>
            ) : (
              <Badge color="orange" label="Por conferir" />
            )}
          </span>
          <Link className="btn small" to="/compras/documentos/conferencia">
            Conferência de faturas
          </Link>
        </div>
      )}
      <div className="card flush mt">
        <DataTable
          rows={d.lines}
          columns={[
            { h: 'Código', r: (l: any) => l.productCode },
            { h: 'Descrição', r: (l: any) => l.description },
            ...(d.documentType === 'VGR' && d.lines.some((l: any) => l.documentQuantity != null)
              ? [{ h: 'Qtd. guia', num: true, r: (l: any) => (l.documentQuantity != null ? qty(l.documentQuantity) : '') }]
              : []),
            { h: d.documentType === 'VGR' ? 'Recebida' : 'Qtd.', num: true, r: (l: any) => `${qty(l.quantity)} ${l.unit}` },
            ...(d.lines.some((l: any) => l.differenceReason)
              ? [
                  {
                    h: 'Diferença',
                    r: (l: any) =>
                      l.differenceReason ? (
                        <span>
                          <Badge
                            color={Number(l.quantity) < Number(l.documentQuantity) ? 'red' : 'orange'}
                            label={`${Number(l.quantity) - Number(l.documentQuantity) > 0 ? '+' : ''}${qty(Number(l.quantity) - Number(l.documentQuantity))} · ${l.differenceReason}`}
                          />
                          {l.differenceNote && <div className="muted small">{l.differenceNote}</div>}
                        </span>
                      ) : (
                        ''
                      ),
                  },
                ]
              : []),
            ...(d.documentType === 'ECF' ? [{ h: 'Recebido', num: true, r: (l: any) => qty(l.receivedQty) }] : []),
            { h: 'Custo', num: true, r: (l: any) => eur(l.unitCost) },
            { h: 'Desc.', num: true, r: (l: any) => (Number(l.discountPct) ? `${n2(l.discountPct)}%` : '') },
            { h: 'IVA', num: true, r: (l: any) => `${n2(l.taxPercentage)}%` },
            { h: 'Total s/ IVA', num: true, r: (l: any) => eur(l.netAmount) },
          ]}
        />
      </div>
      {d.lines.some((l: any) => l.differenceReason) && (
        <div className="alert mt" style={{ background: '#fff6e5', border: '1px solid #f0c36d', color: '#6b4a00' }}>
          <strong>Diferenças na receção:</strong>{' '}
          {d.lines
            .filter((l: any) => l.differenceReason)
            .map((l: any) => `${l.productCode} ${qty(Number(l.quantity) - Number(l.documentQuantity))} (${l.differenceReason.toLowerCase()})`)
            .join(' · ')}
          . Só entrou em stock o que foi recebido. Ao registar a fatura, confirme que o fornecedor não cobra o que não chegou (ou peça nota de crédito).
        </div>
      )}
      {d.files?.length > 0 && (
        <div className="card mt">
          <h3>{d.documentType === 'VGR' ? 'Guia de transporte' : 'Documento digitalizado'}</h3>
          {d.files.map((f: any) => (
            <div key={f.id} className="row">
              <a href="#" onClick={(e) => (e.preventDefault(), run(() => openFile(`/purchases/files/${f.id}`)))}>
                {f.mimeType === 'application/pdf' ? '📄' : '🖼️'} {f.name}
              </a>
              <span className="muted small">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              <button className="btn small" onClick={() => run(() => openFile(`/purchases/files/${f.id}?download=1`, f.name))}>
                ⤓ Descarregar
              </button>
            </div>
          ))}
        </div>
      )}
      <DocTrace kind="pdoc" id={d.id} />
      {d.notes && <div className="card mt">{d.notes}</div>}
      {cancel && (
        <Modal
          title={`Anular ${d.fullNumber}`}
          onClose={() => setCancel(false)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !reason.trim()}
              onClick={() =>
                run(async () => {
                  await post(`/purchases/${d.id}/cancel`, { reason });
                  qc.invalidateQueries();
                  setCancel(false);
                }, 'Documento anulado')
              }
            >
              Confirmar anulação
            </button>
          }
        >
          <p>Os movimentos de stock são estornados e a encomenda/receção de origem volta a ficar em aberto.</p>
          <Field label="Motivo">
            <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </>
  );
}

/** Aprovação e acompanhamento (envio, confirmação, trânsito) de uma encomenda a fornecedor */
function OrderWorkflow({ d }: { d: any }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [note, setNote] = useState('');
  const [tracking, setTracking] = useState(d.tracking ?? '');
  const act = (url: string, body: any, msg: string) =>
    run(async () => {
      await post(url, body);
      qc.invalidateQueries();
    }, msg);
  const steps = ['', 'SENT', 'CONFIRMED', 'SHIPPED'];
  return (
    <div className="card mt">
      <h3>Aprovação e acompanhamento</h3>
      {d.approvalStatus === 'P' ? (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Badge color="orange" label="Por aprovar" />
          <span className="muted">Valor acima do limite de autorização de quem a registou.</span>
          {can('MANAGER') && (
            <>
              <input placeholder="Observação (obrigatória para recusar)" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 240 }} />
              <button className="btn primary small" disabled={busy} onClick={() => act(`/purchasing/orders/${d.id}/approve`, { decision: 'A', note }, 'Encomenda aprovada')}>
                Aprovar
              </button>
              <button
                className="btn danger small"
                disabled={busy || !note.trim()}
                onClick={() => act(`/purchasing/orders/${d.id}/approve`, { decision: 'R', note }, 'Encomenda recusada')}
              >
                Recusar
              </button>
            </>
          )}
        </div>
      ) : d.approvalStatus === 'R' ? (
        <div>
          <Badge color="red" label="Recusada" /> {d.approvalNote}
        </div>
      ) : (
        <>
          {d.approvalStatus === 'A' && (
            <div className="muted small" style={{ marginBottom: 8 }}>
              ✓ Aprovada {d.approvedAt && `em ${new Date(d.approvedAt).toLocaleDateString('pt-PT')}`} {d.approvalNote && `· ${d.approvalNote}`}
            </div>
          )}
          <div className="seg" style={{ marginBottom: 8 }}>
            {steps.map((s) => (
              <button
                key={s}
                className={d.stage === s ? 'active' : ''}
                disabled={busy || d.status !== 'N'}
                onClick={() => act(`/purchasing/orders/${d.id}/stage`, { stage: s, tracking }, `Encomenda: ${STAGES[s].toLowerCase()}`)}
              >
                {STAGES[s]}
              </button>
            ))}
          </div>
          {d.status === 'N' && (
            <div className="row" style={{ gap: 8 }}>
              <input placeholder="Transportadora / n.º de seguimento" value={tracking} onChange={(e) => setTracking(e.target.value)} style={{ minWidth: 260 }} />
              <button
                className="btn small"
                disabled={busy || tracking === (d.tracking ?? '')}
                onClick={() => act(`/purchasing/orders/${d.id}/stage`, { stage: d.stage, tracking }, 'Seguimento guardado')}
              >
                Guardar
              </button>
              {d.stageDate && <span className="muted small">desde {dmy(d.stageDate)}</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ───────────────────────── Pagamentos ─────────────────────────

export function SupplierPayments() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [params] = useSearchParams();
  const sid = params.get('supplier');
  const [form, setForm] = useState(!!sid);
  const { data } = useQuery({ queryKey: ['supplier-payments'], queryFn: () => get('/purchases/payments') });
  // vindo dos pendentes: abre o pagamento já com o fornecedor escolhido
  const { data: preSupplier, isFetched } = useQuery({ queryKey: ['supplier', sid], queryFn: () => get(`/suppliers/${sid}`), enabled: !!sid });
  return (
    <>
      <PageHead title="Pagamentos a fornecedores" sub="Cada pagamento liquida faturas e créditos e regista a saída na tesouraria">
        <button className="btn primary" onClick={() => setForm(true)}>
          + Novo pagamento
        </button>
      </PageHead>
      <div className="card flush">
        <DataTable
          rows={data}
          rowClass={(p: any) => (p.status === 'A' ? 'cancelled' : '')}
          columns={[
            { h: 'Número', r: (p: any) => <strong>{p.fullNumber}</strong> },
            { h: 'Data', r: (p: any) => dmy(p.date) },
            { h: 'Fornecedor', r: (p: any) => <Link to={`/compras/fornecedores/${p.supplierId}`}>{p.supplierName}</Link> },
            { h: 'Meio', r: (p: any) => PAYMENT[p.paymentMethod] },
            { h: 'Valor', num: true, r: (p: any) => eur(p.amount) },
            {
              h: '',
              r: (p: any) =>
                p.status === 'N' && (
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={() => {
                      const reason = prompt(`Motivo da anulação de ${p.fullNumber}`);
                      if (reason)
                        run(async () => {
                          await post(`/purchases/payments/${p.id}/cancel`, { reason });
                          qc.invalidateQueries();
                        }, 'Pagamento anulado');
                    }}
                  >
                    Anular
                  </button>
                ),
            },
          ]}
        />
      </div>
      {form && (!sid || isFetched) && <PaymentForm initialSupplier={preSupplier} onClose={() => setForm(false)} />}
    </>
  );
}

export function PaymentForm({ initialSupplier, onClose }: { initialSupplier?: SupplierRef; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [supplier, setSupplier] = useState<SupplierRef | null>(initialSupplier ?? null);
  const [method, setMethod] = useState('TB');
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(today());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const { data: open = [] } = useQuery({ queryKey: ['purchase-open', supplier?.id], queryFn: () => get(`/purchases/open/${supplier!.id}`), enabled: !!supplier });
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts') });
  useEffect(() => setAmounts(Object.fromEntries(open.map((d: any) => [d.id, '']))), [open]);
  const signed = open.reduce((s: number, d: any) => s + (d.documentType === 'VNC' ? -Math.abs(Number(amounts[d.id] || 0)) : Number(amounts[d.id] || 0)), 0);
  return (
    <Modal
      wide
      title="Pagamento a fornecedor"
      onClose={onClose}
      footer={
        <>
          <strong style={{ marginRight: 'auto' }}>Total: {eur(signed)}</strong>
          <button
            className="btn primary"
            disabled={busy || !supplier || signed <= 0}
            onClick={() =>
              run(async () => {
                await post('/purchases/payments', {
                  supplierId: supplier!.id,
                  paymentMethod: method,
                  accountId: accountId || undefined,
                  date,
                  lines: open.filter((d: any) => Number(amounts[d.id])).map((d: any) => ({ documentId: d.id, amount: String(Math.abs(Number(amounts[d.id]))) })),
                });
                qc.invalidateQueries();
                onClose();
              }, 'Pagamento registado')
            }
          >
            Registar pagamento
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Fornecedor" className="span-2">
          <SupplierPicker value={supplier} onChange={setSupplier} autoFocus={!supplier} />
        </Field>
        <Field label="Data">
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Meio de pagamento">
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {Object.entries(PAYMENT).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Conta">
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Por omissão</option>
            {accounts.map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {supplier && (
        <div className="mt">
          <DataTable
            rows={open}
            empty="Sem documentos em aberto"
            columns={[
              { h: 'Documento', r: (d: any) => `${d.fullNumber}${d.supplierReference ? ` (${d.supplierReference})` : ''}` },
              { h: 'Data', r: (d: any) => dmy(d.date) },
              { h: 'Vencimento', r: (d: any) => dmy(d.dueDate) },
              { h: 'Em aberto', num: true, r: (d: any) => eur(d.openAmount) },
              {
                h: 'A pagar',
                num: true,
                r: (d: any) => (
                  <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                    <input
                      className="right"
                      style={{ width: 110 }}
                      inputMode="decimal"
                      value={amounts[d.id] ?? ''}
                      onChange={(e) => setAmounts({ ...amounts, [d.id]: e.target.value.replace(',', '.') })}
                    />
                    <button className="btn small" onClick={() => setAmounts({ ...amounts, [d.id]: String(Math.abs(Number(d.openAmount))) })}>
                      Tudo
                    </button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}
    </Modal>
  );
}

// ───────────────────────── Sugestão de encomenda ─────────────────────────

export function Reorder() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['reorder'], queryFn: () => get('/purchases/reorder') });
  const [qtys, setQtys] = useState<Record<string, string>>({});
  useEffect(() => data && setQtys(Object.fromEntries(data.map((r: any) => [r.productId, r.suggestedQty]))), [data]);
  const groups = new Map<string, any[]>();
  (data ?? []).forEach((r: any) => groups.set(r.supplierId ?? '', [...(groups.get(r.supplierId ?? '') ?? []), r]));
  const order = (supplierId: string, rows: any[]) =>
    run(async () => {
      const d = await post('/purchases', {
        documentType: 'ECF',
        supplierId,
        lines: rows.filter((r) => Number(qtys[r.productId]) > 0).map((r) => ({ productId: r.productId, quantity: qtys[r.productId], unitCost: r.unitCost })),
      });
      qc.invalidateQueries();
      nav(`/compras/documentos/${d.id}`);
    }, 'Encomenda criada');
  return (
    <>
      <PageHead
        title="Sugestão de encomenda"
        sub="Artigos em rutura, falta próxima ou abaixo do mínimo. Quantidade = consumo médio × (prazo de entrega + 30 dias), descontando o stock e o já encomendado."
      />
      {!data ? (
        <Loading />
      ) : !data.length ? (
        <div className="card empty">Nada a encomendar: todos os artigos têm cobertura suficiente.</div>
      ) : (
        [...groups.entries()].map(([sid, rows]) => (
          <div className="card flush mt" key={sid}>
            <div className="row" style={{ justifyContent: 'space-between', padding: '12px 16px' }}>
              <h2 style={{ margin: 0 }}>{rows[0].supplierName ?? 'Sem fornecedor associado'}</h2>
              {sid && (
                <button className="btn primary" disabled={busy} onClick={() => order(sid, rows)}>
                  Criar encomenda
                </button>
              )}
            </div>
            <DataTable
              rows={rows}
              columns={[
                { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
                { h: 'Estado', r: (r: any) => <Badge value={r.status} /> },
                { h: 'Stock', num: true, r: (r: any) => qty(r.stock) },
                { h: 'Mínimo', num: true, r: (r: any) => qty(r.minStock) },
                { h: 'Vendas 90 d', num: true, r: (r: any) => qty(r.soldLast90) },
                { h: 'Encomendado', num: true, r: (r: any) => qty(r.onOrder) },
                { h: 'Custo', num: true, r: (r: any) => eur(r.unitCost) },
                {
                  h: 'Encomendar',
                  num: true,
                  r: (r: any) => (
                    <input
                      className="right"
                      style={{ width: 90 }}
                      value={qtys[r.productId] ?? ''}
                      onChange={(e) => setQtys({ ...qtys, [r.productId]: e.target.value.replace(',', '.') })}
                    />
                  ),
                },
              ]}
            />
          </div>
        ))
      )}
    </>
  );
}

/** Resultado da leitura da fatura: avisos, origem dos dados e conferência dos totais com o QR. */
function ScanPanel({
  scan,
  lines,
  onCreateSupplier,
  onFillTotals,
  onClose,
  busy,
  transport,
}: {
  transport?: boolean;
  scan: ReadResult;
  lines: Array<{ net: number; tax: number; taxPercentage: string }>;
  onCreateSupplier: () => void;
  onFillTotals?: (missing: Array<{ rate: number; base: number; tax?: number }>) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const net = lines.reduce((s, l) => s + l.net, 0);
  const tax = lines.reduce((s, l) => s + l.tax, 0);
  const gross = Math.round((net + tax) * 100) / 100;
  const expected = scan.expected ? Number(scan.expected.grossTotal) : null;
  const diff = expected == null ? null : Math.round((expected - gross) * 100) / 100;
  const byRate = new Map<number, number>();
  const taxByRate = new Map<number, number>();
  for (const t of scan.expected?.taxes ?? []) {
    const rate = QR_RATES[t.region]?.[t.code] ?? 0;
    byRate.set(rate, (byRate.get(rate) ?? 0) + Number(t.base));
    taxByRate.set(rate, (taxByRate.get(rate) ?? 0) + Number(t.tax || 0));
  }
  const linesByRate = new Map<number, number>();
  for (const l of lines) linesByRate.set(Number(l.taxPercentage), (linesByRate.get(Number(l.taxPercentage)) ?? 0) + l.net);
  return (
    <div className="card scan-panel">
      <div className="scan-head">
        <h3>{transport ? 'Lido da guia de transporte' : 'Lido da fatura'}</h3>
        <button className="btn sm" onClick={onClose}>
          Fechar
        </button>
      </div>
      <p className="muted" style={{ margin: '0 0 8px' }}>
        {scan.qr ? `Código QR da AT: ${scan.qr.fullNumber} · NIF ${scan.qr.issuerTaxId} · ${dmy(scan.qr.date)}. ` : 'Sem código QR. '}
        {scan.aiUsed ? `Linhas lidas automaticamente: ${scan.lines.length}. Confira-as antes de registar.` : ''}
      </p>
      {scan.warnings.map((w) => (
        <div key={w} className="scan-warn">
          {w}
        </div>
      ))}
      {!scan.supplier && scan.supplierTaxId && (
        <button className="btn" disabled={busy} onClick={onCreateSupplier}>
          Criar fornecedor com NIF {scan.supplierTaxId}
        </button>
      )}
      {expected != null && (
        <div className={`scan-check ${diff === 0 ? 'ok' : ''}`}>
          <strong>{diff === 0 ? 'Os totais conferem com a fatura.' : `Total da fatura ${eur(expected)} · total das linhas ${eur(gross)} · diferença ${eur(diff ?? 0)}`}</strong>
          {byRate.size > 0 && diff !== 0 && (
            <ul>
              {[...byRate.entries()].map(([rate, base]) => {
                const got = Math.round((linesByRate.get(rate) ?? 0) * 100) / 100;
                return (
                  <li key={rate}>
                    IVA {rate}%: base na fatura {eur(base)}, nas linhas {eur(got)}
                    {Math.abs(base - got) >= 0.01 ? ` (faltam ${eur(base - got)})` : ' ✓'}
                  </li>
                );
              })}
            </ul>
          )}
          {byRate.size > 0 && diff !== 0 && onFillTotals && !transport && (
            <div style={{ marginTop: 8 }}>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  onFillTotals(
                    [...byRate.entries()].map(([rate, base]) => {
                      const got = linesByRate.get(rate) ?? 0;
                      // sem linhas nesta taxa: o IVA da linha é o da fatura (acerta os arredondamentos do fornecedor)
                      return { rate, base: Math.round((base - got) * 100) / 100, tax: got === 0 ? taxByRate.get(rate) : undefined };
                    }),
                  )
                }
              >
                Lançar pelos totais da fatura (uma linha por taxa de IVA)
              </button>
              <div className="muted small" style={{ marginTop: 4 }}>
                Usa o artigo «Compras diversas» (serviço, sem stock). Para dar entrada de artigos em stock, escolha-os nas linhas.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
