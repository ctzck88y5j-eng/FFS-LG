import { unitCode } from '../lib/units';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, onDataChanged, openFile, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { EffectsView, type Simulation } from '../components/Effects';
import { DocTrace } from '../components/DocTrace';
import { siteAddress, useSites } from '../components/CustomerSites';
import { fmtKg, LoadMeter } from '../components/Load';
import { emptyPay, PaymentFields, payMissing, payPayload, type PayState } from '../components/Payment';
import { DELIVERY, DOC_NAMES, dmy, dmyhm, eur, localDateTime, MOVEMENT_TYPES, n2, PAYMENT, qty, STATUS, today } from '../lib/format';
import {
  Badge,
  CustomerPicker,
  type CustomerRef,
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
  PrintPdf,
  UnitSelect,
  factorOf,
} from '../components/ui';

const TYPES = ['FT', 'FR', 'FS', 'NC', 'ND', 'OR', 'NE', 'GT', 'GR', 'GA', 'GD'];

// ───────────────────────── Lista de documentos ─────────────────────────
/** Lista de documentos de venda. Com `fixedType` mostra só esse(s) tipo(s) (páginas do menu de vendas). */
export function DocumentList({ fixedType, title, sub, newLabel }: { fixedType?: string; title?: string; sub?: string; newLabel?: string } = {}) {
  const nav = useNavigate();
  const [f, setF] = useState({ type: '', q: '', from: '', to: '', status: '', open: '' });
  const query = { ...f, type: fixedType ?? f.type };
  const { data } = useQuery({ queryKey: ['documents', query], queryFn: () => get('/documents' + qs(query)) });
  const single = fixedType && !fixedType.includes(',') ? fixedType : null;
  const fromOrigin = single === 'NC' || single === 'ND';
  const totals = useMemo(() => {
    const ok = (data ?? []).filter((d: any) => d.status !== 'A');
    const sign = (d: any) => (d.documentType === 'NC' ? -1 : ['OR', 'NE'].includes(d.documentType) ? 0 : 1);
    return {
      net: ok.reduce((s: number, d: any) => s + sign(d) * Number(d.netTotal), 0),
      gross: ok.reduce((s: number, d: any) => s + sign(d) * Number(d.grossTotal), 0),
      open: ok.reduce((s: number, d: any) => s + Number(d.openAmount), 0),
    };
  }, [data]);
  return (
    <>
      <PageHead title={title ?? 'Documentos de venda'} sub={sub ?? 'Faturas, notas de crédito/débito, orçamentos e encomendas'}>
        <Link className="btn primary" to={single ? `/vendas/novo?type=${single}` : '/vendas/novo'}>
          + {newLabel ?? (single ? DOC_NAMES[single] : 'Novo documento')}
        </Link>
      </PageHead>
      {fromOrigin && (
        <div className="card muted small" style={{ marginBottom: 12 }}>
          {single === 'NC'
            ? 'A nota de crédito refere sempre a fatura de origem — escolha-a ao criar, ou abra a fatura e use «Nota de crédito».'
            : 'A nota de débito refere sempre a fatura de origem — escolha-a ao criar, ou abra a fatura e use «Nota de débito».'}
        </div>
      )}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          <Field label="Pesquisar">
            <input placeholder="Número, cliente ou NIF" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </Field>
          {!fixedType && (
            <Field label="Tipo">
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                <option value="">Todos</option>
                <option value="FT,FS,FR,ND,NC">Só faturação</option>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t} · {DOC_NAMES[t]}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="De">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label="Estado">
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="">Todos</option>
              <option value="N">Normal</option>
              <option value="A">Anulado</option>
              <option value="F">Faturado</option>
            </select>
          </Field>
          <Field label="Pagamento">
            <select value={f.open} onChange={(e) => setF({ ...f, open: e.target.value })}>
              <option value="">Todos</option>
              <option value="1">Só em aberto</option>
            </select>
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
            { h: 'Cliente', r: (d: any) => d.customerName },
            { h: 'NIF', r: (d: any) => d.customerTaxId },
            { h: 'Sem IVA', num: true, r: (d: any) => eur(d.netTotal) },
            { h: 'Total', num: true, r: (d: any) => eur(d.grossTotal) },
            { h: 'Em aberto', num: true, r: (d: any) => (Number(d.openAmount) ? eur(d.openAmount) : '') },
            { h: 'Estado', r: (d: any) => (d.waiting ? <Badge label="Em espera" color="orange" /> : <Badge value={d.status} label={STATUS[d.status]} />) },
          ]}
          footer={
            data?.length ? (
              <tr className="total">
                <td colSpan={4}>{data.length} documentos (anulados e orçamentos/encomendas excluídos dos totais; notas de crédito a subtrair)</td>
                <td className="num">{eur(totals.net)}</td>
                <td className="num">{eur(totals.gross)}</td>
                <td className="num">{eur(totals.open)}</td>
                <td />
              </tr>
            ) : undefined
          }
        />
      </div>
    </>
  );
}

// ───────────────────────── Novo documento ─────────────────────────
interface Line {
  key: number;
  product: ProductRef | null;
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  discount2Pct: string;
  code: string;
  unit: string;
  taxPercentage: string;
  exemptionCode: string | null;
  originLineId?: string | null;
  needsExemption?: boolean;
  /** Oferta do mesmo artigo (100% de desconto, reposta pelo parceiro) */
  isOffer?: boolean;
  /** Devolução do cliente: quantidade da fatura ainda por devolver */
  maxQty?: number;
}

/** 13% · 6% · 7,5% */
const pct = (v: any) => `${Number(v).toLocaleString('pt-PT', { maximumFractionDigits: 2 })}%`;

let lineKey = 1;
const emptyLine = (): Line => ({
  key: lineKey++,
  product: null,
  productId: '',
  description: '',
  quantity: '1',
  unitPrice: '0',
  discountPct: '0',
  discount2Pct: '0',
  code: '',
  unit: '',
  taxPercentage: '0',
  exemptionCode: null,
});

export function DocumentForm() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const { run, busy } = useAction();
  const { rights, access } = useAuth();
  const [type, setType] = useState(params.get('type') ?? 'FT');
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [date, setDate] = useState(today());
  const [seriesId, setSeriesId] = useState('');
  const [manualRef, setManualRef] = useState('');
  const [manualKind, setManualKind] = useState<'M' | 'D'>('M');
  const [salespersonId, setSalespersonId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('NU');
  const [pay, setPay] = useState<PayState>(emptyPay());
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [customerOrderRef, setCustomerOrderRef] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [returnToStock, setReturnToStock] = useState(false);
  /** Nota de crédito de uma devolução registada (logística inversa): só o devolvido, sem mexer no stock */
  const [wmsReturn, setWmsReturn] = useState<{ id: string; number: number } | null>(null);
  // NC a partir de uma guia de devolução do cliente (o stock já entrou com a guia)
  const [sourceGuide, setSourceGuide] = useState<{ id: string; fullNumber: string } | null>(null);
  const [origin, setOrigin] = useState<{ id: string; fullNumber: string } | null>(null);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  // documentos de transporte
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  // guia de devolução: do cliente (entra stock, refere a fatura) ou ao fornecedor (sai stock)
  const [gdFrom, setGdFrom] = useState<'C' | 'S'>('C');
  const custReturn = type === 'GD' && gdFrom === 'C';
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [shipTo, setShipTo] = useState({ address: '', postalCode: '', city: '' });
  const [startTime, setStartTime] = useState(localDateTime(new Date(Date.now() + 5 * 60000)));
  const [plate, setPlate] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [carrierId, setCarrierId] = useState('');
  const [tracking, setTracking] = useState('');
  const movement = MOVEMENT_TYPES.includes(type);
  // estabelecimento do cliente (local de entrega)
  const [siteId, setSiteId] = useState<string | null>(null);
  const { data: sites = [] } = useSites(customer?.id);
  // vendedor com carteira restrita: só os estabelecimentos que acompanha (o vendedor do estabelecimento ou, sem ele, o do cliente)
  const mySp = rights.portfolio ? (access?.salespersonId ?? null) : null;
  const siteOwner = (x: { salespersonId: string | null }) => x.salespersonId ?? customer?.salespersonId ?? null;
  useEffect(() => {
    if (siteId !== null || !sites.length) return;
    const def = (mySp && sites.find((x) => siteOwner(x) === mySp)) || sites.find((x) => x.isDefault);
    if (def) {
      setSiteId(def.id);
      setSalespersonId(def.salespersonId ?? customer?.salespersonId ?? '');
    }
  }, [sites, siteId]); // eslint-disable-line
  const site = sites.find((s) => s.id === siteId) ?? null;
  const { data: vehicles = [] } = useQuery<any[]>({ queryKey: ['vehicles'], queryFn: () => get('/vehicles') });
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null;
  const { data: carriersList = [] } = useQuery<any[]>({ queryKey: ['/carriers'], queryFn: () => get('/carriers') });
  const { data: weightList = [] } = useQuery<any[]>({ queryKey: ['products', 'weights'], queryFn: () => get('/products'), enabled: movement || !!vehicleId, staleTime: 300_000 });

  const { data: series = [] } = useQuery({ queryKey: ['series'], queryFn: () => get('/series') });
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => get('/inventory/warehouses') });
  const { data: exemptions = [] } = useQuery({ queryKey: ['exemptions'], queryFn: () => get('/taxes/exemptions') });
  const typeSeries = series.filter((s: any) => s.documentType === type && s.active);
  const recovery = typeSeries.find((s: any) => s.id === seriesId)?.seriesKind === 'R';

  useEffect(() => {
    const def = typeSeries.find((s: any) => s.isDefault) ?? typeSeries[0];
    setSeriesId(def?.id ?? '');
  }, [type, series.length]); // eslint-disable-line

  // Cliente pré-escolhido (ficha do cliente, agenda)
  useEffect(() => {
    const cid = params.get('customer');
    if (cid && !params.get('from'))
      get(`/customers/${cid}`).then((c) => {
        setCustomer(c);
        if (c.salespersonId) setSalespersonId(c.salespersonId);
      });
  }, []); // eslint-disable-line

  // Criar a partir de outro documento (converter, creditar, duplicar)
  useEffect(() => {
    const from = params.get('from');
    if (!from) return;
    (async () => {
      const tpl = await get(`/documents/${from}/template/${type}`);
      const src = await get(`/documents/${from}`);
      if (tpl.customerId) setCustomer(await get(`/customers/${tpl.customerId}`));
      if (tpl.supplierId) setSupplier(await get(`/suppliers/${tpl.supplierId}`));
      setSiteId(tpl.siteId ?? '');
      if (tpl.vehicleId) setVehicleId(tpl.vehicleId);
      if (tpl.carrierId) setCarrierId(tpl.carrierId);
      if (tpl.shipTo) setShipTo({ address: tpl.shipTo.address ?? '', postalCode: tpl.shipTo.postalCode ?? '', city: tpl.shipTo.city ?? '' });
      setSalespersonId(tpl.salespersonId ?? '');
      setCustomerOrderRef(tpl.customerOrderRef ?? '');
      if (tpl.originDocumentId)
        setOrigin(tpl.originDocumentId === src.id ? { id: src.id, fullNumber: src.fullNumber } : { id: tpl.originDocumentId, fullNumber: tpl.originNumber });
      if (tpl.sourceGuideId) {
        setSourceGuide({ id: tpl.sourceGuideId, fullNumber: tpl.sourceGuideNumber });
        setReturnToStock(false);
        setReason(tpl.reason ?? '');
      }
      if (type === 'GD') setGdFrom(tpl.supplierId ? 'S' : 'C');
      const devId = params.get('devolucao');
      if (devId && type === 'NC') {
        const dev = await get<any>(`/wms/returns/${devId}`);
        // quantidades devolvidas (unidade base) por linha da fatura → unidade da linha da nota de crédito
        const back = new Map<string, number>();
        for (const l of dev.lines) {
          const k = l.originLineId || l.productId;
          back.set(k, (back.get(k) ?? 0) + Number(l.quantity));
        }
        const ls = linesFromTemplate(tpl, src)
          .map((l, i) => {
            const t = tpl.lines[i];
            const q = back.get(l.originLineId ?? '') ?? (dev.lines.some((x: any) => x.originLineId) ? 0 : (back.get(l.productId) ?? 0));
            return { ...l, quantity: String(+(q / Number(t.unitFactor || 1)).toFixed(4)) };
          })
          .filter((l) => Number(l.quantity) > 0);
        setWmsReturn({ id: dev.id, number: dev.number });
        setReturnToStock(false);
        setReason(`Devolução de mercadoria (devolução n.º ${dev.number}${dev.reason ? ` · ${dev.reason}` : ''})`);
        setLines(ls);
        return;
      }
      setLines(linesFromTemplate(tpl, src));
    })().catch(() => {});
  }, []); // eslint-disable-line

  // Devolução do cliente: escolhida a fatura, as linhas passam a ser as dessa fatura (o que ainda falta devolver)
  const pickReturnInvoice = (o: { id: string; fullNumber: string } | null) => {
    setOrigin(o);
    if (!o) return setLines([emptyLine()]);
    run(async () => {
      const [tpl, src] = await Promise.all([get(`/documents/${o.id}/template/GD`), get(`/documents/${o.id}`)]);
      const ls = linesFromTemplate(tpl, src).filter((l: Line) => Number(l.quantity) > 0);
      if (!ls.length) throw new Error(`Os artigos da fatura ${o.fullNumber} já foram todos devolvidos`);
      setLines(ls);
    });
  };
  function linesFromTemplate(tpl: any, src: any): Line[] {
    const gd = tpl.documentType === 'GD' && !!tpl.originDocumentId;
    return tpl.lines.map((l: any) => {
      const sl = src.lines.find((x: any) => x.productId === l.productId);
      return {
        key: lineKey++,
        product: null,
        productId: l.productId,
        description: l.description,
        quantity: String(Number(l.quantity)),
        unitPrice: String(Number(l.unitPrice)),
        discountPct: String(Number(l.discountPct)),
        discount2Pct: String(Number(l.discount2Pct ?? 0)),
        code: l.productCode ?? sl?.productCode ?? '',
        unit: l.unit ?? sl?.unit ?? '',
        taxPercentage: sl?.taxPercentage ?? '0',
        exemptionCode: l.exemptionCode,
        originLineId: l.originLineId,
        isOffer: !!l.isOffer,
        maxQty: gd ? Number(l.quantity) : undefined,
      };
    });
  }

  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Gravou-se noutra janela (ex.: fatura de fornecedor) ou voltou-se a esta: atualiza o stock dos artigos das linhas
  useEffect(() => {
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const ids = [...new Set(lines.filter((l) => l.product?.trackStock).map((l) => l.productId))];
      if (!ids.length) return;
      const fresh = await Promise.all(ids.map((id) => get<ProductRef>(`/products/${id}`).catch(() => null)));
      const stock = new Map(fresh.filter(Boolean).map((p) => [p!.id, p!.stock]));
      setLines((ls) => ls.map((l) => (l.product && stock.has(l.product.id) ? { ...l, product: { ...l.product, stock: stock.get(l.product.id)! } } : l)));
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const off = onDataChanged(refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      off();
    };
  }, [lines]);
  // Oferta: nova linha do mesmo artigo, logo abaixo, a 100% de desconto
  const canOffer = ['NE', 'OR', 'FT', 'FS', 'FR'].includes(type);
  const addOffer = (key: number) =>
    setLines((ls) => {
      const i = ls.findIndex((x) => x.key === key);
      const src = ls[i];
      if (!src?.productId) return ls;
      const offer: Line = { ...src, key: lineKey++, quantity: '1', discountPct: '100', discount2Pct: '0', isOffer: true, originLineId: null };
      return [...ls.slice(0, i + 1), offer, ...ls.slice(i + 1)];
    });

  const pickProduct = async (key: number, p: ProductRef | null) => {
    if (!p) return;
    const price = await get(`/products/${p.id}/price` + qs({ customerId: customer?.id }));
    setLine(key, {
      product: p,
      productId: p.id,
      code: p.code,
      unit: p.saleUnit || p.unit,
      description: p.description,
      unitPrice: String(+(Number(price.price) * factorOf(p, p.saleUnit || p.unit)).toFixed(4)),
      discountPct: price.discountPct != null ? String(Number(price.discountPct)) : String(Number(customer?.defaultDiscountPct ?? 0)),
      discount2Pct: '0',
      taxPercentage: p.taxPercentage,
      exemptionCode: p.exemptionCode,
      needsExemption: Number(p.taxPercentage) === 0,
    });
    setLines((ls) => (ls[ls.length - 1].productId ? [...ls, emptyLine()] : ls));
  };

  // Sugestões: os artigos que o cliente costuma comprar (toque para acrescentar com a última quantidade)
  const suggestFor = customer && ['FT', 'FS', 'FR', 'NE', 'OR', 'GT', 'GR'].includes(type) ? customer.id : undefined;
  const { data: suggestions = [] } = useQuery<ProductRef[]>({
    queryKey: ['suggestions', suggestFor],
    queryFn: () => get('/products/suggestions' + qs({ customerId: suggestFor })),
    enabled: !!suggestFor,
  });
  const notInLines = suggestions.filter((p) => !lines.some((l) => l.productId === p.id));
  const addSuggested = async (p: ProductRef) => {
    let key = lines.find((l) => !l.productId)?.key;
    if (key == null) {
      const nl = emptyLine();
      key = nl.key;
      setLines((ls) => [...ls, nl]);
    }
    await pickProduct(key, p);
    if (p.history?.lastQty) setLine(key, { quantity: String(Number(p.history.lastQty)) });
  };

  const calc = lines
    .filter((l) => l.productId && (!custReturn || Number(l.quantity) > 0))
    .map((l) => {
      const gross = Math.round(Number(l.quantity) * Number(l.unitPrice) * 100) / 100;
      // 2.º desconto em cascata, sobre o valor já com o 1.º desconto
      const keep = ((100 - Number(l.discountPct || 0)) * (100 - Number(l.discount2Pct || 0))) / 10000;
      const disc = Math.round((gross - gross * keep) * 100) / 100;
      return { ...l, net: gross - disc, disc };
    });
  // Carga (peso bruto) das linhas, para controlar a carga útil da viatura
  const weightOf = new Map<string, number>(weightList.map((p: any) => [p.id, Number(p.weightKg ?? 0)]));
  let loadKg = 0;
  let missingWeight = 0;
  for (const l of lines) {
    if (!l.productId) continue;
    const w = Number(l.product?.weightKg ?? weightOf.get(l.productId) ?? 0);
    if (!w) missingWeight++;
    loadKg += w * Number(l.quantity || 0) * factorOf(l.product, l.unit);
  }
  const byRate = new Map<string, number>();
  calc.forEach((l) => byRate.set(l.taxPercentage, (byRate.get(l.taxPercentage) ?? 0) + l.net));
  const net = calc.reduce((s, l) => s + l.net, 0);
  const tax = [...byRate.entries()].reduce((s, [p, b]) => s + Math.round(b * Number(p)) / 100, 0);
  const discount = calc.reduce((s, l) => s + l.disc, 0);

  const needsOrigin = type === 'NC' || type === 'ND';
  const paid = type === 'FR' || type === 'FS';

  const payload = () => {
    if (!customer && type !== 'GA' && !(type === 'GD' && !custReturn)) throw new Error('Escolha o cliente');
    if (type === 'GD' && !custReturn && !supplier) throw new Error('Escolha o fornecedor');
    if (custReturn && !origin) throw new Error('Escolha a fatura do cliente');
    const payMiss = paid ? payMissing(paymentMethod, { ...pay, chequeDate: pay.chequeDate || date }) : null;
    if (payMiss) throw new Error(payMiss);
    if (custReturn) {
      const over = lines.find((l) => l.maxQty != null && Number(l.quantity) > l.maxQty);
      if (over) throw new Error(`${over.code}: só pode devolver até ${over.maxQty}`);
    }
    return {
      documentType: type,
      seriesId: seriesId || undefined,
      manualRef: recovery ? manualRef : undefined,
      manualKind: recovery ? manualKind : undefined,
      customerId: type === 'GD' && !custReturn ? undefined : customer?.id,
      supplierId: type === 'GD' && !custReturn ? supplier?.id : undefined,
      toWarehouseId: type === 'GA' ? toWarehouseId || undefined : undefined,
      shipTo: movement && (shipTo.address || shipTo.city) ? shipTo : undefined,
      movementStartTime: movement ? new Date(startTime).toISOString() : undefined,
      vehiclePlate: movement ? (vehicle ? vehicle.plate : plate) : undefined,
      vehicleId: vehicleId || undefined,
      carrierId: carrierId === 'none' ? null : carrierId || undefined,
      trackingNumber: carrierId && carrierId !== 'none' ? tracking : undefined,
      siteId: (type === 'GD' && !custReturn) || !customer ? undefined : siteId || null,
      date,
      salespersonId: salespersonId || undefined,
      warehouseId: warehouseId || undefined,
      originDocumentId: origin?.id,
      reason: reason || undefined,
      paymentMethod: paid ? paymentMethod : undefined,
      ...(paid ? payPayload(paymentMethod, { ...pay, chequeDate: pay.chequeDate || date }) : {}),
      notes: notes || undefined,
      customerOrderRef: customerOrderRef.trim() || undefined,
      dueDate: ['FT', 'ND'].includes(type) && dueDate ? dueDate : undefined,
      returnToStock: type === 'NC' ? returnToStock && !sourceGuide && !wmsReturn : undefined,
      wmsReturnId: wmsReturn?.id,
      sourceGuideId: type === 'NC' ? sourceGuide?.id : undefined,
      lines: calc.map((l) => ({
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unit: l.unit || undefined,
        discountPct: l.discountPct || '0',
        discount2Pct: l.discount2Pct || '0',
        exemptionCode: l.exemptionCode || undefined,
        originLineId: l.originLineId || undefined,
        isOffer: l.isOffer || undefined,
      })),
    };
  };

  const [preview, setPreview] = useState<Simulation | null>(null);
  const simulate = () =>
    run(async () => {
      setPreview(await post<Simulation>('/documents/preview', payload()));
    });

  const submit = () =>
    run(async () => {
      const doc = await post('/documents', payload());
      qc.invalidateQueries();
      nav(`/vendas/documentos/${doc.id}`);
      return doc;
    }, 'Documento emitido');

  return (
    <>
      <PageHead title={`Novo documento · ${DOC_NAMES[type]}`} sub="Depois de emitido, o documento fica assinado e não pode ser alterado — apenas anulado.">
        <button className="btn" onClick={() => nav(-1)}>
          Cancelar
        </button>
        <button className="btn" disabled={busy || (!customer && type !== 'GA' && !(type === 'GD' && !custReturn && supplier)) || !calc.length} onClick={simulate}>
          Pré-visualizar
        </button>
        <button className="btn primary" disabled={busy || (!customer && type !== 'GA' && !(type === 'GD' && !custReturn && supplier)) || !calc.length} onClick={submit}>
          Emitir {type}
        </button>
      </PageHead>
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
                Emitir {type}
              </button>
            </>
          }
        >
          <DocPreview doc={preview.result} />
          <EffectsView effects={preview.effects} provisional />
        </Modal>
      )}
      <div className="card">
        <div className="form-grid">
          <Field label="Tipo de documento">
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {t} · {DOC_NAMES[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Série">
            <select value={seriesId} onChange={(e) => setSeriesId(e.target.value)}>
              {typeSeries.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.code} — próximo n.º {s.nextNumber}
                  {s.seriesKind === 'R' ? ' · recuperação' : ''}
                  {s.validationCode ? '' : ' (sem código AT)'}
                </option>
              ))}
            </select>
          </Field>
          {recovery && (
            <>
              <Field label="Documento manual a recuperar (série/número)">
                <input value={manualRef} placeholder="ex.: abc/00995" onChange={(e) => setManualRef(e.target.value)} />
              </Field>
              <Field label="Origem do documento">
                <select value={manualKind} onChange={(e) => setManualKind(e.target.value as 'M' | 'D')}>
                  <option value="M">Emitido à mão (programa inoperacional)</option>
                  <option value="D">Livro de faturas em duplicado (tipografia)</option>
                </select>
              </Field>
              <p className="muted small span-2">
                Use a data do documento manual. O documento fica com a menção «Cópia do documento original-{type}
                {manualKind} {manualRef || 'série/número'}».
              </p>
            </>
          )}
          {type === 'GD' && (
            <Field label="Devolução">
              <select
                value={gdFrom}
                onChange={(e) => {
                  setGdFrom(e.target.value as 'C' | 'S');
                  setOrigin(null);
                  setLines([emptyLine()]);
                }}
              >
                <option value="C">Do cliente (entrada em stock)</option>
                <option value="S">Ao fornecedor (saída de stock)</option>
              </select>
            </Field>
          )}
          {type === 'GD' && !custReturn ? (
            <Field label="Fornecedor (devolução)" className="span-2">
              <SupplierPicker value={supplier} onChange={setSupplier} placeholder="Nome ou NIF do fornecedor" autoFocus />
            </Field>
          ) : type === 'GA' ? (
            <Field label="Armazém de destino" className="span-2">
              <select value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}>
                <option value="">Escolha o armazém / viatura de destino</option>
                {warehouses.map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Cliente" className="span-2">
              <CustomerPicker
                value={customer}
                onChange={(c) => {
                  setCustomer(c);
                  setSiteId(null);
                  if (custReturn) {
                    setOrigin(null);
                    setLines([emptyLine()]);
                  }
                  if (c?.salespersonId) setSalespersonId(c.salespersonId);
                }}
                placeholder="Nome, NIF ou código"
                autoFocus
              />
            </Field>
          )}
          {customer && sites.length > 0 && (type !== 'GD' || custReturn) && (
            <Field label="Estabelecimento (local de entrega)" className="span-2">
              <select
                value={siteId ?? ''}
                onChange={(e) => {
                  setSiteId(e.target.value);
                  const s = sites.find((x) => x.id === e.target.value);
                  setSalespersonId(s?.salespersonId ?? customer.salespersonId ?? '');
                }}
              >
                <option value="">— sede do cliente —</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id} disabled={!!mySp && siteOwner(s) !== mySp}>
                    {s.code} · {s.name} {s.type ? `· ${s.type}` : ''} {s.city ? `(${s.city})` : ''}
                  </option>
                ))}
              </select>
              {site && (
                <span className="muted small">
                  {siteAddress(site)}
                  {site.deliveryNotes ? ` · ${site.deliveryNotes}` : ''}
                </span>
              )}
            </Field>
          )}
          <Field label="Data">
            <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Vendedor">
            <select value={salespersonId} onChange={(e) => setSalespersonId(e.target.value)}>
              <option value="">—</option>
              {salespeople.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="V/ ordem de compra (n.º do cliente)">
            <input value={customerOrderRef} maxLength={60} placeholder="Ex.: PO-2026-0153" onChange={(e) => setCustomerOrderRef(e.target.value)} />
          </Field>
          {['FT', 'ND'].includes(type) && (
            <Field label="Vencimento">
              <input type="date" value={dueDate} min={date} title="Vazio = segundo o prazo de pagamento do cliente" onChange={(e) => setDueDate(e.target.value)} />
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
          {paid && <PaymentFields method={paymentMethod} onMethod={setPaymentMethod} pay={{ ...pay, chequeDate: pay.chequeDate || date }} onPay={setPay} date={date} />}
          {custReturn ? (
            <Field label="Fatura do cliente (documento de origem)" className="span-2">
              <OriginPicker customerId={customer?.id} type={type} value={origin} onChange={pickReturnInvoice} />
            </Field>
          ) : (
            (needsOrigin || origin) && (
              <Field label="Documento de origem">
                <OriginPicker customerId={customer?.id} type={type} value={origin} onChange={setOrigin} />
              </Field>
            )
          )}
          {needsOrigin && (
            <Field label="Motivo (obrigatório)" className="span-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: devolução de mercadoria, acerto de preço" />
            </Field>
          )}
          {movement && (
            <>
              <Field label="Início do transporte">
                <input type="datetime-local" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </Field>
              {vehicles.length > 0 && (
                <Field label="Viatura">
                  <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                    <option value="">— outra (indicar matrícula) —</option>
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plate} · {v.description} ({fmtKg(v.capacityKg)})
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {!vehicle && (
                <Field label="Matrícula">
                  <input value={plate} autoCapitalize="characters" onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="AA-00-BB" />
                </Field>
              )}
              {carriersList.length > 0 && (
                <Field label="Transportador / operador logístico">
                  <select value={carrierId} onChange={(e) => setCarrierId(e.target.value)}>
                    <option value="">— o do armazém (ou frota própria) —</option>
                    <option value="none">Frota própria</option>
                    {carriersList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.isOperator ? ' (operador)' : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {carrierId && carrierId !== 'none' && (
                <Field label="N.º de expedição (opcional)">
                  <input value={tracking} maxLength={60} onChange={(e) => setTracking(e.target.value)} />
                </Field>
              )}
              <LoadMeter weight={loadKg} vehicle={vehicle} missing={missingWeight} />
              <Field
                label={
                  custReturn
                    ? `Local de carga, no cliente (vazio = ${site ? site.name : 'morada do cliente'})`
                    : site
                      ? `Local de descarga (vazio = ${site.name})`
                      : 'Local de descarga (vazio = morada do destinatário)'
                }
                className="span-2"
              >
                <input value={shipTo.address} onChange={(e) => setShipTo({ ...shipTo, address: e.target.value })} placeholder="Morada" />
              </Field>
              <Field label="Código postal">
                <input value={shipTo.postalCode} onChange={(e) => setShipTo({ ...shipTo, postalCode: e.target.value })} />
              </Field>
              <Field label="Localidade">
                <input value={shipTo.city} onChange={(e) => setShipTo({ ...shipTo, city: e.target.value })} />
              </Field>
            </>
          )}
          {type === 'NC' && sourceGuide && (
            <p className="muted small span-2">
              Nota de crédito da guia de devolução <strong>{sourceGuide.fullNumber}</strong>: a mercadoria já entrou em stock com a guia, por isso não volta a entrar.
            </p>
          )}
          {type === 'NC' && wmsReturn && (
            <p className="muted small span-2">
              Nota de crédito da devolução n.º <strong>{wmsReturn.number}</strong>: só os artigos devolvidos. A mercadoria já entrou no stock quando a devolução foi registada, por
              isso não volta a entrar.
            </p>
          )}
          {type === 'NC' && !sourceGuide && !wmsReturn && (
            <div className="span-2">
              <label className="field check">
                <input type="checkbox" checked={returnToStock} onChange={(e) => setReturnToStock(e.target.checked)} /> Devolver as quantidades ao stock (sem inspeção)
              </label>
              <div className="muted small">
                Se o cliente devolveu mercadoria, registe primeiro a <Link to="/vendas/devolucoes">devolução de cliente</Link>: entra na zona de devoluções para inspeção e a nota
                de crédito cria-se a partir dela.
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card mt">
        <h2>Linhas</h2>
        <div className="table-wrap">
          <table className="lines lines-cards">
            <thead>
              <tr>
                <th style={{ width: 110 }}>Código</th>
                <th>Artigo</th>
                <th className="num" style={{ width: 70 }}>
                  Qtd.
                </th>
                <th style={{ width: 52 }}>Un.</th>
                <th className="num" style={{ width: 92 }}>
                  Preço
                </th>
                <th className="num" style={{ width: 74 }}>
                  Desc. 1
                </th>
                <th className="num" style={{ width: 74 }}>
                  Desc. 2
                </th>
                <th className="num" style={{ width: 58 }}>
                  IVA
                </th>
                <th className="num" style={{ width: 104 }}>
                  Total s/ IVA
                </th>
                <th style={{ width: 84 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const c = calc.find((x) => x.key === l.key);
                const lowStock = l.product?.trackStock && ['FT', 'FR', 'FS'].includes(type) && Number(l.product.stock) < Number(l.quantity) * factorOf(l.product, l.unit);
                return (
                  <tr key={l.key}>
                    {!l.productId ? (
                      // linha vazia: uma caixa larga para procurar pelo código ou por parte do nome
                      <td colSpan={2} data-label="Artigo" className="lc-pick">
                        <ProductPicker value={null} onChange={(p) => pickProduct(l.key, p)} placeholder="Código ou parte do nome do artigo" customerId={suggestFor} />
                      </td>
                    ) : (
                      <>
                        <td data-label="Código" className="lc-0">
                          {custReturn ? (
                            <strong>{l.code}</strong>
                          ) : (
                            <ProductPicker
                              codeOnly
                              value={l.product ?? ({ id: l.productId, code: l.code, description: l.description } as ProductRef)}
                              onChange={(p) => pickProduct(l.key, p)}
                              placeholder="Trocar artigo"
                              customerId={suggestFor}
                            />
                          )}
                        </td>
                        <td data-label="Artigo" className="lc-1">
                          <input value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} aria-label="Nome do artigo" />
                          {l.isOffer && <span className="offer-tag">🎁 Oferta · reposta pelo parceiro</span>}
                          {lowStock && (
                            <div className="small" style={{ color: 'var(--red)' }}>
                              Stock insuficiente (disponível: {qty(l.product!.stock)}) — o stock não pode ficar negativo
                            </div>
                          )}
                          {Number(l.taxPercentage) === 0 && (
                            <select value={l.exemptionCode ?? ''} onChange={(e) => setLine(l.key, { exemptionCode: e.target.value || null })} style={{ marginTop: 4 }}>
                              <option value="">Motivo de isenção…</option>
                              {exemptions.map((x: any) => (
                                <option key={x.code} value={x.code}>
                                  {x.code} · {x.description}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                      </>
                    )}
                    <td data-label="Qtd." className="lc-2">
                      <input className="right" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value.replace(',', '.') })} />
                      {l.maxQty != null && (
                        <div className="small" style={{ color: Number(l.quantity) > l.maxQty ? 'var(--red)' : undefined }}>
                          de {qty(l.maxQty)}
                        </div>
                      )}
                    </td>
                    <td data-label="Un." className="lc-3">
                      {custReturn ? (
                        <span>{unitCode(l.unit)}</span>
                      ) : (
                        <UnitSelect
                          product={l.product}
                          value={l.unit}
                          onChange={(unit, f, prev) => setLine(l.key, { unit, unitPrice: String(+((Number(l.unitPrice) / prev) * f).toFixed(4)) })}
                        />
                      )}
                    </td>
                    <td data-label="Preço" className="lc-4">
                      <input
                        className="right"
                        inputMode="decimal"
                        disabled={custReturn}
                        value={l.unitPrice}
                        onChange={(e) => setLine(l.key, { unitPrice: e.target.value.replace(',', '.') })}
                      />
                    </td>
                    <td data-label="Desc. 1 %" className="lc-5">
                      <input
                        className="right"
                        inputMode="decimal"
                        aria-label="Desconto 1 %"
                        disabled={l.isOffer || custReturn}
                        value={l.discountPct}
                        onChange={(e) => setLine(l.key, { discountPct: e.target.value.replace(',', '.') })}
                      />
                    </td>
                    <td data-label="Desc. 2 %" className="lc-6">
                      <input
                        className="right"
                        inputMode="decimal"
                        aria-label="Desconto 2 %"
                        disabled={l.isOffer || custReturn}
                        value={l.discount2Pct}
                        onChange={(e) => setLine(l.key, { discount2Pct: e.target.value.replace(',', '.') })}
                      />
                    </td>
                    <td className="num lc-iva" data-label="IVA">
                      {l.productId ? pct(l.taxPercentage) : ''}
                    </td>
                    <td className="num lc-total" data-label="Total s/ IVA">
                      {c ? eur(c.net) : ''}
                    </td>
                    <td className="line-acts">
                      {canOffer && !custReturn && l.productId && !l.isOffer && (
                        <button className="btn icon offer-btn" title="Acrescentar uma oferta deste artigo" aria-label="Oferta" onClick={() => addOffer(l.key)}>
                          🎁
                        </button>
                      )}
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
        {notInLines.length > 0 && (
          <div className="suggest">
            <span className="suggest-title">Costuma comprar:</span>
            {notInLines.map((p) => (
              <button key={p.id} type="button" className="suggest-chip" onClick={() => addSuggested(p)} title={`Comprou ${p.history?.count} vez(es) nos últimos 12 meses`}>
                + {p.description}
                <small>
                  {qty(p.history?.lastQty)} × {eur(p.history?.lastPrice)}
                </small>
              </button>
            ))}
          </div>
        )}
        <div className="row mt" style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div className="grow" style={{ maxWidth: 520 }}>
            {custReturn ? (
              origin && (
                <div className="row">
                  <span className="muted small">Indique as quantidades a devolver (0 = não devolve).</span>
                  <button className="btn small" onClick={() => setLines((ls) => ls.map((l) => ({ ...l, quantity: String(l.maxQty ?? l.quantity) })))}>
                    Devolver tudo
                  </button>
                  <button className="btn small" onClick={() => setLines((ls) => ls.map((l) => ({ ...l, quantity: '0' })))}>
                    Pôr tudo a 0
                  </button>
                </div>
              )
            ) : (
              <button className="btn small" onClick={() => setLines((ls) => [...ls, emptyLine()])}>
                + Linha
              </button>
            )}
            <Field label="Observações (impressas no documento)">
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          <div className="totals-box">
            <div>
              <span>Descontos</span>
              <span>{eur(discount)}</span>
            </div>
            <div>
              <span>Total sem IVA</span>
              <span>{eur(net)}</span>
            </div>
            {[...byRate.entries()].map(([p, b]) => (
              <div key={p} className="muted small">
                <span>
                  IVA {n2(p)}% s/ {eur(b)}
                </span>
                <span>{eur(Math.round(b * Number(p)) / 100)}</span>
              </div>
            ))}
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

function OriginPicker({
  customerId,
  type,
  value,
  onChange,
}: {
  customerId?: string;
  type: string;
  value: { id: string; fullNumber: string } | null;
  onChange: (v: { id: string; fullNumber: string } | null) => void;
}) {
  const types = type === 'GD' ? 'FT,FS,FR' : type === 'NC' || type === 'ND' ? 'FT,FS,FR,ND' : ['GT', 'GR', 'NE'].includes(type) ? 'OR,NE' : 'OR,NE,GT,GR';
  const { data = [] } = useQuery({
    queryKey: ['origin', customerId, types],
    queryFn: () => get('/documents' + qs({ customerId, type: types, status: 'N' })),
    enabled: !!customerId,
  });
  return (
    <select value={value?.id ?? ''} onChange={(e) => onChange(data.find((d: any) => d.id === e.target.value) ?? null)} disabled={!customerId}>
      <option value="">{customerId ? 'Escolha o documento' : 'Escolha primeiro o cliente'}</option>
      {data.map((d: any) => (
        <option key={d.id} value={d.id}>
          {d.fullNumber} · {dmy(d.date)} · {eur(d.grossTotal)}
        </option>
      ))}
    </select>
  );
}

// ───────────────────────── Ver documento ─────────────────────────
export function DocumentView() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const { data: d } = useQuery({ queryKey: ['document', id], queryFn: () => get(`/documents/${id}`) });
  if (!d) return <Loading />;
  const isInvoice = ['FT', 'FS', 'FR', 'ND'].includes(d.documentType);
  const isMovement = MOVEMENT_TYPES.includes(d.documentType);
  const pdf = (copy: number) => run(() => openFile(`/documents/${d.id}/pdf?copy=${copy}`));

  return (
    <>
      <PageHead
        title={`${DOC_NAMES[d.documentType]} ${d.fullNumber}`}
        sub={
          <span className="row">
            {d.waiting ? <Badge label="Em espera" color="orange" /> : <Badge value={d.status} label={STATUS[d.status]} />} ATCUD {d.atcud} · emitido em{' '}
            {new Date(d.systemEntryDate).toLocaleString('pt-PT')}
            {d.printCount ? ` · impresso ${d.printCount}× (reimpressões saem como 2.ª via)` : ' · ainda não impresso'}
            {d.manualRef ? ` · recuperação de ${d.manualRef}` : ''}
          </span>
        }
      >
        <PrintPdf
          path={`/documents/${d.id}/pdf`}
          fileName={`${d.fullNumber.replace(/[\\/ ]+/g, '_')}.pdf`}
          label={d.printCount ? 'Imprimir 2.ª via' : 'Imprimir'}
          onDone={() => qc.invalidateQueries({ queryKey: ['document', id] })}
        />
        <button className="btn" onClick={() => pdf(2)} title="Só o duplicado">
          Duplicado
        </button>
        {d.status === 'N' && isInvoice && (
          <Link className="btn" to={`/vendas/novo?type=NC&from=${d.id}`}>
            Nota de crédito
          </Link>
        )}
        {d.status === 'N' && d.documentType === 'GD' && d.customerId && d.origin && !d.related?.some((r: any) => r.documentType === 'NC' && r.status !== 'A') && (
          <Link className="btn primary" to={`/vendas/novo?type=NC&from=${d.id}`}>
            Emitir nota de crédito
          </Link>
        )}
        {d.status === 'N' && ['GT', 'GR'].includes(d.documentType) && (
          <Link className="btn primary" to={`/vendas/novo?type=FT&from=${d.id}`}>
            Faturar guia
          </Link>
        )}
        {d.status === 'N' && ['OR', 'NE'].includes(d.documentType) && (
          <>
            <Link className="btn" to={`/vendas/novo?type=GT&from=${d.id}`}>
              Guia de transporte
            </Link>
            {d.documentType === 'OR' && (
              <Link className="btn" to={`/vendas/novo?type=NE&from=${d.id}`}>
                Converter em encomenda
              </Link>
            )}
            <Link className="btn primary" to={`/vendas/novo?type=FT&from=${d.id}`}>
              Faturar
            </Link>
          </>
        )}
        {d.documentType === 'NE' && d.status === 'N' && d.waiting && (
          <button
            className="btn"
            disabled={busy}
            title="O cliente já não quer o resto: a encomenda fecha e o stock reservado fica livre"
            onClick={() =>
              window.confirm('Dar a encomenda por concluída? O que falta entregar deixa de estar em espera e o stock reservado fica livre.') &&
              run(async () => {
                await post(`/documents/${d.id}/close`, {});
                qc.invalidateQueries();
              }, 'Encomenda concluída')
            }
          >
            Dar por concluída
          </button>
        )}
        {d.documentType === 'FT' && d.status === 'N' && Number(d.openAmount) > 0 && (
          <Link className="btn primary" to={`/vendas/recibos?customer=${d.customerId}`}>
            Receber
          </Link>
        )}
        {d.status !== 'A' && !d.imported && can('MANAGER') && (
          <button className="btn danger" onClick={() => setCancelOpen(true)}>
            Anular
          </button>
        )}
      </PageHead>

      <div className="grid grid-3">
        <div className="card">
          <h3>{d.supplierId ? 'Fornecedor' : isMovement ? 'Destinatário' : 'Cliente'}</h3>
          {d.customerId ? (
            <Link to={`/clientes/${d.customerId}`}>
              <strong>{d.customerName}</strong>
            </Link>
          ) : (
            <strong>{d.customerName}</strong>
          )}
          <div className="muted">NIF {d.customerTaxId}</div>
          <div className="muted small">
            {d.customerAddress} {d.customerPostalCode} {d.customerCity}
          </div>
          {d.siteName && (
            <div className="mt small">
              🏪 <strong>{d.siteName}</strong>
              {d.site && <div className="muted">{siteAddress(d.site)}</div>}
            </div>
          )}
        </div>
        <div className="card">
          <h3>Dados do documento</h3>
          <div>Data: {dmy(d.date)}</div>
          {d.dueDate && (
            <div>
              Vencimento: <strong>{dmy(d.dueDate)}</strong>
            </div>
          )}
          {d.paymentMethod && <div>Pagamento: {PAYMENT[d.paymentMethod]}</div>}
          {d.customerCode && <div>N.º de cliente: {d.customerCode}</div>}
          {d.salespersonName && <div>Vendedor: {d.salespersonName}</div>}
          {d.orderNumbers?.length > 0 && d.documentType !== 'NE' && <div>N/ encomenda: {d.orderNumbers.join(', ')}</div>}
          {d.customerOrderRefs?.length > 0 && <div>V/ ordem de compra: {d.customerOrderRefs.join(', ')}</div>}
          {d.guideNumbers?.length > 0 && <div>Guia(s): {d.guideNumbers.join(', ')}</div>}
          {d.origin && (
            <div>
              Origem: <Link to={`/vendas/documentos/${d.origin.id}`}>{d.origin.fullNumber}</Link>
            </div>
          )}
          {d.reason && <div className="muted">Motivo: {d.reason}</div>}
        </div>
        <div className="card">
          <h3>Totais</h3>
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
            {isInvoice && d.documentType !== 'FR' && d.documentType !== 'FS' && (
              <div>
                <span>Em aberto</span>
                <strong>{eur(d.openAmount)}</strong>
              </div>
            )}
          </div>
        </div>
      </div>

      {isMovement && <TransportCard d={d} />}

      {d.imported && (
        <div className="alert info mt">
          Documento emitido noutro programa e importado como histórico: não entra no SAF-T nem na comunicação à AT e não pode ser anulado aqui. A impressão é uma cópia informativa.
        </div>
      )}

      {d.status === 'A' && (
        <div className="alert error mt">
          Anulado em {new Date(d.cancelledAt).toLocaleString('pt-PT')}: {d.cancelReason}
        </div>
      )}

      {d.waiting && (
        <div className="sim-banner mt">
          Em espera: parte desta encomenda já foi faturada ou expedida. O que falta entregar continua reservado à medida que entra stock e volta ao picking em Logística → Picking.
        </div>
      )}
      <div className="card flush mt">
        <DataTable
          rows={d.lines}
          columns={[
            { h: '#', r: (l: any) => l.lineNumber },
            { h: 'Código', r: (l: any) => l.productCode },
            {
              h: 'Descrição',
              r: (l: any) => (
                <>
                  {l.description}
                  {l.exemptionCode && (
                    <div className="muted small">
                      {l.exemptionCode} · {l.exemptionReason}
                    </div>
                  )}
                </>
              ),
            },
            { h: 'Qtd.', num: true, r: (l: any) => qty(l.quantity) },
            { h: 'Un.', r: (l: any) => l.unit },
            { h: 'Preço', num: true, r: (l: any) => eur(l.unitPrice) },
            { h: 'Desc. 1', num: true, r: (l: any) => (l.isOffer ? <span className="offer-tag">🎁 Oferta</span> : Number(l.discountPct) ? pct(l.discountPct) : '') },
            { h: 'Desc. 2', num: true, r: (l: any) => (Number(l.discount2Pct) ? pct(l.discount2Pct) : '') },
            { h: 'IVA', num: true, r: (l: any) => pct(l.taxPercentage) },
            { h: 'Total s/ IVA', num: true, r: (l: any) => eur(l.netAmount) },
            ...(d.documentType === 'NE' && d.lines.some((l: any) => Number(l.cancelledQuantity) > 0)
              ? [
                  {
                    h: 'Cancelado',
                    num: true,
                    r: (l: any) =>
                      Number(l.cancelledQuantity) > 0 ? (
                        <span style={{ color: 'var(--red)' }} title={l.cancelReason}>
                          {qty(l.cancelledQuantity)}
                        </span>
                      ) : (
                        ''
                      ),
                  },
                ]
              : []),
            ...(d.documentType === 'NE' && d.status === 'N'
              ? [
                  {
                    h: 'Por entregar',
                    num: true,
                    r: (l: any) => (Number(d.pending?.[l.id] ?? 0) > 0 ? <strong>{qty(d.pending[l.id])}</strong> : <span className="muted">—</span>),
                  },
                  {
                    h: 'Reservado',
                    num: true,
                    r: (l: any) => {
                      const r = d.reservations?.find((x: any) => x.lineId === l.id);
                      return r ? qty(r.quantity) : <span className="muted">—</span>;
                    },
                  },
                ]
              : []),
          ]}
        />
      </div>

      <DocTrace kind="doc" id={d.id} />
      {d.notes && <div className="card mt">{d.notes}</div>}
      {!d.imported && (
        <div className="muted small mt">
          Hash (assinatura): {d.hash.slice(0, 40)}… · versão da chave {d.hashControl}
        </div>
      )}

      {cancelOpen && (
        <Modal
          title={`Anular ${d.fullNumber}`}
          onClose={() => setCancelOpen(false)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !cancelReason.trim()}
              onClick={() =>
                run(async () => {
                  await post(`/documents/${d.id}/cancel`, { reason: cancelReason });
                  qc.invalidateQueries();
                  setCancelOpen(false);
                }, 'Documento anulado')
              }
            >
              Confirmar anulação
            </button>
          }
        >
          <p>O documento fica com estado "Anulado", mantém a numeração e é exportado no SAF-T. Os movimentos de stock são estornados.</p>
          <Field label="Motivo da anulação">
            <input autoFocus value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          </Field>
        </Modal>
      )}
      <button className="btn mt" onClick={() => nav('/vendas/documentos')}>
        ← Voltar à lista
      </button>
    </>
  );
}

function TransportCard({ d }: { d: any }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [code, setCode] = useState('');
  const addr = (a: any) => [a?.address, [a?.postalCode, a?.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const setStatus = (status: string) =>
    run(async () => {
      await post(`/documents/${d.id}/delivery`, { status });
      qc.invalidateQueries();
    }, `Estado: ${DELIVERY[status]}`);
  return (
    <div className="card mt">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>Transporte</h3>
        <Badge value={d.deliveryStatus} label={DELIVERY[d.deliveryStatus] ?? '—'} />
      </div>
      <div className="grid grid-3 mt">
        <div>
          <div className="muted small">Local de carga</div>
          {addr(d.shipFrom)}
        </div>
        <div>
          <div className="muted small">Local de descarga</div>
          {addr(d.shipTo)}
        </div>
        <div>
          <div className="muted small">Início · fim · matrícula</div>
          {dmyhm(d.movementStartTime)} {d.movementEndTime && `→ ${dmyhm(d.movementEndTime)}`} · {d.vehiclePlate || 'sem matrícula'}
        </div>
      </div>
      <CarrierLine d={d} />
      {Number(d.weightKg) > 0 && (
        <div className="mt">
          <LoadMeter weight={Number(d.weightKg)} vehicle={d.vehicle ? { ...d.vehicle, capacityKg: d.load?.payloadKg ?? '0' } : null} />
        </div>
      )}
      <div className="row mt">
        <span className="muted small">Código AT:</span>
        {d.atDocCodeId ? (
          <strong>{d.atDocCodeId}</strong>
        ) : d.status !== 'A' && can('MANAGER') ? (
          <>
            <input style={{ maxWidth: 220 }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código devolvido pela AT" />
            <button
              className="btn small"
              disabled={busy || !code.trim()}
              onClick={() =>
                run(async () => {
                  await post(`/documents/${d.id}/at-code`, { code });
                  qc.invalidateQueries();
                }, 'Código AT registado')
              }
            >
              Registar
            </button>
            <button
              className="btn small"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const r = await post<any>(`/at/documents/${d.id}`, {});
                  qc.invalidateQueries();
                  window.alert(
                    r.status === 'OK'
                      ? `Aceite pela AT${r.atCode ? ` — código ${r.atCode}` : ''}`
                      : r.status === 'SIMULATED'
                        ? 'Simulação: nada foi enviado à AT (ver Configuração › Comunicação AT).'
                        : `AT: ${r.message}`,
                  );
                })
              }
            >
              Comunicar à AT
            </button>
            <span className="muted small">Comunique a guia antes do início do transporte (webservice ou Portal das Finanças).</span>
          </>
        ) : (
          <span className="muted">por comunicar</span>
        )}
      </div>
      {d.status !== 'A' && (
        <div className="row mt">
          {Object.entries(DELIVERY)
            .filter(([k]) => k !== d.deliveryStatus)
            .map(([k, v]) => (
              <button key={k} className="btn small" disabled={busy} onClick={() => setStatus(k)}>
                {v}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Recibos ─────────────────────────
export function Receipts() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [open, setOpen] = useState(!!params.get('customer'));
  const { data } = useQuery({ queryKey: ['receipts'], queryFn: () => get('/receipts') });
  const [view, setView] = useState<any>(null);
  return (
    <>
      <PageHead title="Recibos" sub="Liquidação de faturas e notas de débito, com utilização de créditos de notas de crédito">
        <button className="btn primary" onClick={() => setOpen(true)}>
          + Novo recibo
        </button>
      </PageHead>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(r: any) => get(`/receipts/${r.id}`).then(setView)}
          rowClass={(r: any) => (r.status === 'A' ? 'cancelled' : '')}
          columns={[
            { h: 'Número', r: (r: any) => <strong>{r.fullNumber}</strong> },
            { h: 'Data', r: (r: any) => dmy(r.date) },
            { h: 'Cliente', r: (r: any) => r.customerName },
            { h: 'Pagamento', r: (r: any) => PAYMENT[r.paymentMethod] },
            { h: 'Valor', num: true, r: (r: any) => eur(r.amount) },
            { h: 'Estado', r: (r: any) => <Badge value={r.status} label={STATUS[r.status]} /> },
          ]}
        />
      </div>
      {open && <ReceiptForm initialCustomer={params.get('customer')} onClose={() => setOpen(false)} />}
      {view && (
        <Modal
          title={`Recibo ${view.fullNumber}`}
          onClose={() => setView(null)}
          footer={
            <>
              <PrintPdf path={`/receipts/${view.id}/pdf`} fileName={`${view.fullNumber.replace(/[\\/ ]+/g, '_')}.pdf`} />
              {view.status === 'N' && can('MANAGER') && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() => {
                    const reason = prompt('Motivo da anulação do recibo');
                    if (reason)
                      run(async () => {
                        await post(`/receipts/${view.id}/cancel`, { reason });
                        qc.invalidateQueries();
                        setView(null);
                      }, 'Recibo anulado');
                  }}
                >
                  Anular
                </button>
              )}
            </>
          }
        >
          <p>
            {view.customerName} · {dmy(view.date)} · {PAYMENT[view.paymentMethod]}
            {view.account && ['TB', 'MB'].includes(view.paymentMethod) ? ` · ${view.account.name}` : ''}
            {view.cheque ? ` · cheque n.º ${view.cheque.number} (${view.cheque.bank}, ${dmy(view.cheque.chequeDate)})` : ''} · ATCUD {view.atcud}
          </p>
          <DataTable
            rows={view.lines}
            columns={[
              { h: 'Documento', r: (l: any) => l.fullNumber },
              { h: 'Data', r: (l: any) => dmy(l.date) },
              { h: 'Total doc.', num: true, r: (l: any) => eur(l.grossTotal) },
              { h: 'Liquidado', num: true, r: (l: any) => eur(l.amount) },
            ]}
          />
          <p className="right">
            <strong>Total: {eur(view.amount)}</strong>
          </p>
        </Modal>
      )}
    </>
  );
}

/** Novo recibo. Com initialDocs, só esses documentos vêm selecionados (ex.: escolhidos na ficha do cliente). */
export function ReceiptForm({ initialCustomer, initialDocs, onClose }: { initialCustomer: string | null; initialDocs?: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [customer, setCustomer] = useState<CustomerRef | null>(null);
  const [method, setMethod] = useState('TB');
  const [pay, setPay] = useState<PayState>(emptyPay());
  const [date, setDate] = useState(today());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (initialCustomer) get(`/customers/${initialCustomer}`).then(setCustomer);
  }, [initialCustomer]);
  const { data: docs } = useQuery({ queryKey: ['open', customer?.id], queryFn: () => get(`/receipts/open/${customer!.id}`), enabled: !!customer });
  useEffect(() => {
    if (docs)
      setAmounts(
        Object.fromEntries(
          docs
            .filter((d: any) => Number(d.openAmount) !== 0 && (initialDocs ? initialDocs.includes(d.id) : Number(d.openAmount) > 0))
            .map((d: any) => [d.id, String(Math.abs(Number(d.openAmount)))]),
        ),
      );
  }, [docs]);
  const total = Object.entries(amounts).reduce((s, [id, v]) => {
    const d = docs?.find((x: any) => x.id === id);
    return s + (d?.documentType === 'NC' ? -Math.abs(Number(v)) : Number(v || 0));
  }, 0);
  // créditos do cliente (valores recebidos a mais em recibos anteriores)
  const { data: credits = [] } = useQuery<any[]>({
    queryKey: ['credits', customer?.id],
    queryFn: () => get(`/receipts/credits?open=1&customerId=${customer!.id}`),
    enabled: !!customer,
  });
  const creditAvail = credits.reduce((a, c) => a + Number(c.openAmount), 0);
  const [useCredit, setUseCredit] = useState(true);
  const creditUse = useCredit ? Math.min(creditAvail, Math.max(total, 0)) : 0;
  const due = Math.round((total - creditUse) * 100) / 100;
  // valor efetivamente recebido (por omissão, o que falta pagar)
  const [received, setReceived] = useState<string | null>(null);
  const got = received === null ? due : Number(received.replace(',', '.')) || 0;
  const excess = Math.round((got - due) * 100) / 100;
  const allocCredits = () => {
    let left = creditUse;
    return credits
      .map((c) => {
        const a = Math.min(left, Number(c.openAmount));
        left = Math.round((left - a) * 100) / 100;
        return { creditId: c.id, amount: a.toFixed(2) };
      })
      .filter((c) => Number(c.amount) > 0);
  };
  return (
    <Modal
      wide
      title="Novo recibo"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !customer || total <= 0 || excess < 0}
          onClick={() =>
            run(async () => {
              const p = { ...pay, chequeDate: pay.chequeDate || date };
              const miss = got > 0 ? payMissing(method, p) : null;
              if (miss) throw new Error(miss);
              await post('/receipts', {
                customerId: customer!.id,
                paymentMethod: method,
                ...(got > 0 ? payPayload(method, p) : {}),
                date,
                lines: Object.entries(amounts)
                  .filter(([, v]) => Number(v) !== 0)
                  .map(([documentId, amount]) => ({ documentId, amount: String(Math.abs(Number(amount))) })),
                excessAmount: excess > 0 ? excess.toFixed(2) : undefined,
                credits: creditUse > 0 ? allocCredits() : undefined,
              });
              qc.invalidateQueries();
              onClose();
            }, 'Recibo emitido')
          }
        >
          Emitir recibo de {eur(total)}
          {excess > 0 ? ` (recebido ${eur(got)})` : ''}
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Cliente" className="span-2">
          <CustomerPicker value={customer} onChange={setCustomer} autoFocus={!initialCustomer} />
        </Field>
        <Field label="Data">
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Valor recebido €">
          <input inputMode="decimal" value={received ?? due.toFixed(2)} onChange={(e) => setReceived(e.target.value)} onFocus={(e) => e.target.select()} />
        </Field>
        <PaymentFields method={method} onMethod={setMethod} pay={{ ...pay, chequeDate: pay.chequeDate || date }} onPay={setPay} date={date} />
      </div>
      {creditAvail > 0 && (
        <label className="row mt" style={{ gap: 8 }}>
          <input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />
          Descontar o crédito do cliente ({eur(creditAvail)} recebidos a mais em recibos anteriores) — compensação de saldos
        </label>
      )}
      {excess > 0 && customer?.taxId === '999999990' && (
        <div className="alert error mt">O consumidor final não identificado não pode ficar com valor a crédito: devolva o troco ou identifique o cliente com NIF.</div>
      )}
      {excess > 0 && customer?.taxId !== '999999990' && (
        <div className="alert info mt">
          O cliente pagou <strong>{eur(got)}</strong> e o recibo liquida <strong>{eur(due)}</strong>. Os <strong>{eur(excess)}</strong> a mais não liquidam nenhuma fatura: ficam
          como <strong>crédito do cliente na conta corrente</strong> (sem IVA), para descontar numa próxima fatura ou devolver. A tesouraria regista a entrada de {eur(got)}.
          {creditUse > 0 ? ' Para deixar novo crédito, desligue o desconto do crédito anterior.' : ''}
        </div>
      )}
      {excess < 0 && (
        <div className="alert error mt">
          O valor recebido ({eur(got)}) é inferior ao valor a liquidar ({eur(due)}). Reduza o valor «A liquidar» das faturas (pagamento parcial).
        </div>
      )}
      {customer && (
        <div className="mt">
          <DataTable
            rows={docs}
            empty="Este cliente não tem documentos em aberto."
            columns={[
              {
                h: '',
                r: (d: any) => (
                  <input
                    type="checkbox"
                    checked={d.id in amounts}
                    onChange={(e) =>
                      setAmounts((a) => {
                        const n = { ...a };
                        if (e.target.checked) n[d.id] = String(Math.abs(Number(d.openAmount)));
                        else delete n[d.id];
                        return n;
                      })
                    }
                  />
                ),
              },
              { h: 'Documento', r: (d: any) => d.fullNumber },
              { h: 'Data', r: (d: any) => dmy(d.date) },
              { h: 'Vencimento', r: (d: any) => (d.dueDate ? <span style={{ color: d.dueDate < today() ? 'var(--red)' : undefined }}>{dmy(d.dueDate)}</span> : '') },
              { h: 'Total', num: true, r: (d: any) => eur(d.grossTotal) },
              { h: 'Em aberto', num: true, r: (d: any) => eur(d.openAmount) },
              {
                h: 'A liquidar',
                num: true,
                r: (d: any) =>
                  d.id in amounts ? (
                    <input
                      className="right"
                      style={{ width: 110 }}
                      value={amounts[d.id]}
                      onChange={(e) => setAmounts((a) => ({ ...a, [d.id]: e.target.value.replace(',', '.') }))}
                    />
                  ) : (
                    ''
                  ),
              },
            ]}
          />
        </div>
      )}
    </Modal>
  );
}

/** Documento provisório devolvido pela pré-visualização */
export function DocPreview({ doc }: { doc: any }) {
  return (
    <div className="doc-preview">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <strong>{doc.customerName}</strong> <span className="muted">NIF {doc.customerTaxId}</span>
        </div>
        <div className="muted">
          {dmy(doc.date)}
          {doc.dueDate && ` · vence ${dmy(doc.dueDate)}`}
        </div>
      </div>
      <table className="compact">
        <thead>
          <tr>
            <th>Artigo</th>
            <th className="num">Qtd.</th>
            <th className="num">Preço</th>
            <th className="num">Desc.</th>
            <th className="num">IVA</th>
            <th className="num">Total s/ IVA</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l: any) => (
            <tr key={l.id}>
              <td>
                {l.productCode} <span className="muted">{l.description}</span>
              </td>
              <td className="num">
                {qty(l.quantity)} {l.unit}
              </td>
              <td className="num">{eur(l.unitPrice)}</td>
              <td className="num">
                {[l.discountPct, l.discount2Pct]
                  .filter((x) => Number(x))
                  .map(pct)
                  .join(' + ')}
              </td>
              <td className="num">{n2(l.taxPercentage)} %</td>
              <td className="num">{eur(l.netAmount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 24 }}>
        <span>Sem IVA {eur(doc.netTotal)}</span>
        <span>IVA {eur(doc.taxTotal)}</span>
        <strong>Total {eur(doc.grossTotal)}</strong>
      </div>
    </div>
  );
}

function CarrierLine({ d }: { d: any }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<string | null>(null);
  const { data: carriersList = [] } = useQuery<any[]>({ queryKey: ['/carriers'], queryFn: () => get('/carriers') });
  const c = carriersList.find((x) => x.id === d.carrierId);
  if (!d.carrierName && !carriersList.length) return null;
  const url = c?.trackingUrl && d.trackingNumber ? c.trackingUrl.replace('{tracking}', encodeURIComponent(d.trackingNumber)) : '';
  return (
    <div className="row mt" style={{ flexWrap: 'wrap' }}>
      <span className="muted small">Transportador:</span>
      {d.carrierName ? (
        <strong>
          {d.carrierName}
          {d.carrierTaxId && <span className="muted"> · NIF {d.carrierTaxId}</span>}
        </strong>
      ) : (
        <span className="muted">frota própria</span>
      )}
      {d.sentToCarrierAt && <Badge color="blue" label={`Enviada ao operador ${dmyhm(d.sentToCarrierAt)}`} />}
      {d.carrierName &&
        (edit === null ? (
          <>
            <span className="muted small">N.º expedição:</span>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {d.trackingNumber}
              </a>
            ) : (
              <span>{d.trackingNumber || '—'}</span>
            )}
            {d.status !== 'A' && (
              <button className="btn small" onClick={() => setEdit(d.trackingNumber ?? '')}>
                Alterar
              </button>
            )}
          </>
        ) : (
          <>
            <input style={{ maxWidth: 200 }} value={edit} maxLength={60} onChange={(e) => setEdit(e.target.value)} placeholder="N.º de expedição" />
            <button
              className="btn small primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put(`/carriers/documents/${d.id}`, { trackingNumber: edit });
                  qc.invalidateQueries();
                  setEdit(null);
                }, 'Guardado')
              }
            >
              Guardar
            </button>
          </>
        ))}
    </div>
  );
}
