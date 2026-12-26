import { emptyResp, ResponsibleFields, type Resp } from '../components/Responsible';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { LossesReport, StockCountList } from './StockCounts';
import { get, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dmy, eur, n2, qty, today } from '../lib/format';
import { UNIT_PRESETS, unitName, useUnitPresets } from '../lib/units';
import { FamilySelect } from '../components/families';
import { Badge, DataTable, Field, Modal, PageHead, ProductPicker, type ProductRef, Tabs, useAction, useForm } from '../components/ui';

const locLabel = (l: any) => [l.aisle && `Corredor ${l.aisle}`, l.rack && `Rack ${l.rack}`, l.level && `Nível ${l.level}`].filter(Boolean).join(' · ');

const PRODUCT_TYPES: Record<string, string> = { P: 'Produto', S: 'Serviço', O: 'Outro', E: 'Imposto especial', I: 'Imposto/taxa' };
const MOVE_TYPES: Record<string, string> = {
  IN: 'Entrada',
  OUT: 'Saída',
  ADJUST: 'Acerto',
  INV: 'Inventário',
  TRANSFER: 'Transferência',
  SALE: 'Venda',
  SHIP: 'Guia',
  PURCHASE: 'Compra',
  PRET: 'Dev. fornecedor',
  RETURN: 'Devolução',
  CANCEL: 'Estorno',
};

function ProductForm({ initial, onClose }: { initial?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: rates = [] } = useQuery({ queryKey: ['taxes'], queryFn: () => get('/taxes') });
  const { data: exemptions = [] } = useQuery({ queryKey: ['exemptions'], queryFn: () => get('/taxes/exemptions') });
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get('/brands') });
  const { data: supRaw = [] } = useQuery({ queryKey: ['suppliers', ''], queryFn: () => get<any>('/suppliers') });
  const suppliers: any[] = supRaw.rows ?? supRaw.items ?? supRaw;
  const presets = useUnitPresets();
  const [otherUnit, setOtherUnit] = useState(!!initial?.unit && !UNIT_PRESETS.some(([c]) => c === initial.unit));
  useEffect(() => {
    if (initial?.unit && presets.some(([c]) => c === initial.unit)) setOtherUnit(false);
  }, [presets.length]); // eslint-disable-line
  const { data: warehouses = [] } = useQuery({ queryKey: ['/inventory/warehouses'], queryFn: () => get('/inventory/warehouses') });
  // localização por armazém: lida do artigo completo
  const [locs, setLocs] = useState<Record<string, { aisle: string; rack: string; level: string }> | null>(initial?.id ? null : {});
  // artigo já usado em documentos: código, descrição, tipo, unidades e custo ficam bloqueados
  const [used, setUsed] = useState(false);
  const [usedUnitCodes, setUsedUnitCodes] = useState<string[]>([]);
  useEffect(() => {
    if (initial?.id)
      get(`/products/${initial.id}`).then((d: any) => {
        setLocs(Object.fromEntries((d.locations ?? []).map((l: any) => [l.warehouseId, l])));
        setUsed(!!d.used);
        setUsedUnitCodes(d.usedUnits ?? []);
      });
  }, [initial?.id]);
  const lockedUnits = new Set<string>(usedUnitCodes);
  const setLoc = (wh: string, k: 'aisle' | 'rack' | 'level', v: string) => setLocs((x) => ({ ...(x ?? {}), [wh]: { aisle: '', rack: '', level: '', ...(x?.[wh] ?? {}), [k]: v } }));
  const activeWh = warehouses.filter((w: any) => w.active !== false);
  const [units, setUnits] = useState<Array<{ unit: string; name: string; factor: string; barcode: string }>>(
    (initial?.units ?? []).map((u: any) => ({ unit: u.unit, name: u.name ?? '', factor: String(u.factor), barcode: u.barcode ?? '' })),
  );
  const f = useForm({
    code: '',
    description: '',
    type: 'P',
    unit: 'UN',
    saleUnit: '',
    purchaseUnit: '',
    barcode: '',
    familyId: '',
    brandId: '',
    supplierId: '',
    price: '0',
    taxRateId: '',
    exemptionCode: '',
    trackStock: true,
    minStock: '0',
    averageCost: '0',
    weightKg: '0',
    active: true,
    ...(initial ?? {}),
  });
  const rate = rates.find((r: any) => r.id === f.values.taxRateId);
  const exempt = rate && (rate.code === 'ISE' || rate.code === 'OUT');
  return (
    <Modal
      title={initial?.id ? `Artigo ${initial.code}` : 'Novo artigo'}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const v = f.values;
              const body = {
                code: v.code,
                description: v.description,
                type: v.type,
                unit: v.unit,
                barcode: v.barcode,
                units: units.filter((u) => u.unit.trim()).map((u) => ({ ...u, unit: u.unit.trim().toUpperCase(), factor: String(u.factor).replace(',', '.') || '0' })),
                saleUnit: v.saleUnit || '',
                purchaseUnit: v.purchaseUnit || '',
                familyId: v.familyId || null,
                brandId: v.brandId || null,
                supplierId: v.supplierId || null,
                price: String(v.price).replace(',', '.'),
                taxRateId: v.taxRateId,
                exemptionCode: exempt ? v.exemptionCode || null : null,
                trackStock: v.type === 'P' && v.trackStock,
                minStock: String(v.minStock).replace(',', '.'),
                weightKg: String(v.weightKg || '0').replace(',', '.'),
                averageCost: String(v.averageCost).replace(',', '.'),
                active: v.active,
                ...(locs
                  ? { locations: activeWh.map((w: any) => ({ warehouseId: w.id, aisle: locs[w.id]?.aisle ?? '', rack: locs[w.id]?.rack ?? '', level: locs[w.id]?.level ?? '' })) }
                  : {}),
              };
              if (initial?.id) await put(`/products/${initial.id}`, body);
              else await post('/products', body);
              qc.invalidateQueries({ queryKey: ['/products'] });
              qc.invalidateQueries({ queryKey: ['products'] });
              onClose();
            }, 'Artigo guardado')
          }
        >
          Guardar
        </button>
      }
    >
      {used && (
        <div className="alert" style={{ marginBottom: 12 }}>
          🔒 Este artigo já foi usado em documentos: o código, a descrição, o tipo, a unidade base, as embalagens já usadas e o custo médio não podem ser alterados. Pode
          acrescentar embalagens novas. Preços, IVA, família, fornecedor, stock mínimo e localizações continuam editáveis. Se precisar de outro artigo, crie um novo e inative este.
        </div>
      )}
      <div className="form-grid">
        <Field label="Código">
          <input autoFocus={!used} {...f.bind('code')} disabled={used} />
        </Field>
        <Field label="Descrição" className="span-2">
          <input {...f.bind('description')} disabled={used} />
        </Field>
        <Field label="Tipo">
          <select {...f.bind('type')} disabled={used}>
            {Object.entries(PRODUCT_TYPES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Unidade base (stock)">
          <select
            disabled={used}
            value={otherUnit ? '__other' : (f.values.unit || 'UN').toUpperCase()}
            onChange={(e) => {
              if (e.target.value === '__other') {
                setOtherUnit(true);
                f.set('unit', '');
              } else {
                setOtherUnit(false);
                f.set('unit', e.target.value);
              }
            }}
          >
            {presets.map(([c, n]) => (
              <option key={c} value={c}>
                {c} · {n}
              </option>
            ))}
            {otherUnit && <option value="__other">{f.values.unit}</option>}
          </select>
          <span className="muted small">Falta uma unidade? Crie-a em Logística › Unidades e embalagens.</span>
        </Field>
        <Field label={`Preço de venda s/ IVA (por ${f.values.unit || 'unidade'})`}>
          <input inputMode="decimal" {...f.bind('price')} />
        </Field>
        <Field label="Taxa de IVA">
          <select {...f.bind('taxRateId')}>
            <option value="">—</option>
            {rates
              .filter((r: any) => r.active)
              .map((r: any) => (
                <option key={r.id} value={r.id}>
                  {r.description} ({n2(r.percentage)}% · {r.region})
                </option>
              ))}
          </select>
        </Field>
        {exempt && (
          <Field label="Motivo de isenção" className="span-2">
            <select {...f.bind('exemptionCode')}>
              <option value="">—</option>
              {exemptions.map((x: any) => (
                <option key={x.code} value={x.code}>
                  {x.code} · {x.description} ({x.legalReference})
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Marca">
          <select {...f.bind('brandId')}>
            <option value="">—</option>
            {brands.map((b: any) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fornecedor">
          <select {...f.bind('supplierId')}>
            <option value="">—</option>
            {suppliers.map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.isPartner ? ' (parceiro)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Família">
          <FamilySelect value={f.values.familyId ?? ''} onChange={(v) => f.set('familyId', v)} />
        </Field>
        <Field label="Código de barras">
          <input {...f.bind('barcode')} />
        </Field>
        <Field label="Stock mínimo">
          <input inputMode="decimal" {...f.bind('minStock')} />
        </Field>
        <Field label="Peso bruto por unidade (kg)">
          <input inputMode="decimal" {...f.bind('weightKg')} placeholder="Ex.: 1,3 (garrafa 75cl)" />
        </Field>
        <Field label="Custo médio">
          <input inputMode="decimal" {...f.bind('averageCost')} disabled={used} />
        </Field>
      </div>
      <UnitsEditor base={(f.values.unit || 'UN').toUpperCase()} units={units} setUnits={setUnits} price={f.values.price} weight={f.values.weightKg} locked={lockedUnits} />
      {units.some((u) => u.unit.trim()) && (
        <div className="form-grid">
          {(
            [
              ['saleUnit', 'Unidade predefinida nas vendas'],
              ['purchaseUnit', 'Unidade predefinida nas compras'],
            ] as const
          ).map(([k, label]) => (
            <Field key={k} label={label}>
              <select value={(f.values as any)[k] ?? ''} onChange={(e) => f.set(k, e.target.value)}>
                <option value="">{(f.values.unit || 'UN').toUpperCase()} (base)</option>
                {units
                  .filter((u) => u.unit.trim())
                  .map((u) => (
                    <option key={u.unit} value={u.unit.trim().toUpperCase()}>
                      {u.unit.trim().toUpperCase()}
                      {u.name ? ` · ${u.name}` : ''} ({u.factor} {(f.values.unit || 'UN').toUpperCase()})
                    </option>
                  ))}
              </select>
            </Field>
          ))}
        </div>
      )}
      {f.values.type === 'P' && activeWh.length > 0 && (
        <div className="locations mt">
          <h4>Localização no armazém</h4>
          {activeWh.map((w: any) => (
            <div key={w.id} className="loc-row">
              {activeWh.length > 1 && <span className="loc-wh">{w.name}</span>}
              {(
                [
                  ['aisle', 'Corredor'],
                  ['rack', 'Rack / estante'],
                  ['level', 'Nível / prateleira'],
                ] as const
              ).map(([k, label]) => (
                <Field key={k} label={label}>
                  <input
                    disabled={!locs}
                    value={locs?.[w.id]?.[k] ?? ''}
                    onChange={(e) => setLoc(w.id, k, e.target.value)}
                    placeholder={k === 'aisle' ? 'ex.: 1' : k === 'rack' ? 'ex.: 3' : 'ex.: B'}
                  />
                </Field>
              ))}
            </div>
          ))}
        </div>
      )}
      <div className="row mt">
        <label className="field check">
          <input type="checkbox" {...f.check('trackStock')} disabled={used || f.values.type !== 'P'} /> Controla stock
        </label>
        <label className="field check">
          <input type="checkbox" {...f.check('active')} /> Ativo
        </label>
      </div>
    </Modal>
  );
}

export function Products() {
  const { can, rights } = useAuth();
  const [q, setQ] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const { data } = useQuery({ queryKey: ['products', q, familyId], queryFn: () => get('/products' + qs({ q, all: 1, familyId })) });
  return (
    <>
      <PageHead title="Artigos" sub="Produtos e serviços, preços, IVA e stock">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({})}>
            + Novo artigo
          </button>
        )}
      </PageHead>
      <div className="card row" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
        <input style={{ maxWidth: 400 }} placeholder="Pesquisar por código, descrição ou código de barras" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ maxWidth: 300 }}>
          <FamilySelect value={familyId} onChange={setFamilyId} empty="Todas as famílias" showPath={false} />
        </div>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={
            can('MANAGER')
              ? (p: any) =>
                  setEdit({
                    ...p,
                    price: String(Number(p.price)),
                    minStock: String(Number(p.minStock)),
                    weightKg: String(Number(p.weightKg ?? 0)),
                    averageCost: String(Number(p.averageCost)),
                    brandId: p.brandId ?? '',
                    supplierId: p.supplierId ?? '',
                    familyId: p.familyId ?? '',
                    exemptionCode: p.exemptionCode ?? '',
                  })
              : undefined
          }
          rowClass={(p: any) => (p.active ? '' : 'cancelled')}
          columns={[
            {
              h: 'Código',
              r: (p: any) => (
                <>
                  <strong style={{ whiteSpace: 'nowrap' }}>{p.code}</strong>
                  {p.type !== 'P' && <div className="muted family-path">{PRODUCT_TYPES[p.type]}</div>}
                </>
              ),
            },
            {
              h: 'Descrição',
              r: (p: any) => (
                <div style={{ minWidth: 220 }}>
                  {p.description}
                  {p.family && <div className="muted family-path">{p.family.split(' > ').join(' › ')}</div>}
                  {p.location && <div className="muted family-path">{locLabel(p.location)}</div>}
                </div>
              ),
            },
            { h: 'Marca', r: (p: any) => p.brandName ?? '' },
            { h: 'Fornecedor', r: (p: any) => p.supplierName ?? '' },
            { h: 'Preço', num: true, r: (p: any) => eur(p.price) },
            { h: 'IVA', num: true, r: (p: any) => `${n2(p.taxPercentage)}%` },
            ...(rights.costs ? [{ h: 'Custo médio', num: true, r: (p: any) => (p.trackStock ? eur(p.averageCost) : '') }] : []),
            { h: 'Stock', num: true, r: (p: any) => (p.trackStock ? `${qty(p.stock)} ${p.unit}` : '—') },
          ]}
        />
      </div>
      {edit && <ProductForm initial={edit.id ? edit : undefined} onClose={() => setEdit(null)} />}
    </>
  );
}

type StockTab = 'analise' | 'parado' | 'saldos' | 'movimentos' | 'inventario' | 'quebras';
const STOCK_TABS: StockTab[] = ['analise', 'parado', 'saldos', 'movimentos', 'inventario', 'quebras'];

export function Stock() {
  const { can, rights } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (STOCK_TABS.find((t) => t === params.get('tab')) ?? 'analise') as StockTab;
  const setTab = (t: StockTab) => setParams(t === 'analise' ? {} : { tab: t }, { replace: true });
  const [status, setStatus] = useState('');
  const [move, setMove] = useState<'move' | 'transfer' | null>(null);
  const [flt, setFlt] = useState<StockFilter>({ partnerId: '', supplierId: '', brandId: '', familyId: '' });
  const { data: analysis } = useQuery({ queryKey: ['stock-analysis', flt], queryFn: () => get('/inventory/analysis' + qs(flt)), enabled: tab === 'analise' || tab === 'parado' });
  const { data: levels } = useQuery({ queryKey: ['stock-levels'], queryFn: () => get('/inventory/levels'), enabled: tab === 'saldos' });
  const { data: moves } = useQuery({ queryKey: ['stock-moves'], queryFn: () => get('/inventory/movements'), enabled: tab === 'movimentos' });
  const rows = (analysis ?? []).filter((r: any) => !status || r.status === status);
  const total = rows.reduce((s: number, r: any) => s + Number(r.value), 0);
  return (
    <>
      <PageHead title="Stocks" sub="Saldos por armazém, valorização ao custo médio ponderado e cobertura de vendas">
        {can('MANAGER') && (
          <>
            <button className="btn" onClick={() => setMove('transfer')}>
              Transferência
            </button>
            <button className="btn primary" onClick={() => setMove('move')}>
              + Movimento
            </button>
          </>
        )}
      </PageHead>
      <Tabs<StockTab>
        value={tab}
        onChange={setTab}
        tabs={[
          ['analise', 'Análise e alertas'],
          ['parado', 'Stock parado'],
          ['saldos', 'Saldos por armazém'],
          ['movimentos', 'Movimentos'],
          ['inventario', 'Inventário'],
          ['quebras', 'Resumo de quebras'],
        ]}
      />
      {(tab === 'analise' || tab === 'parado') && <StockFilters value={flt} onChange={setFlt} />}
      {tab === 'parado' && <DeadStock rows={analysis} costs={rights.costs} />}
      {tab === 'analise' && (
        <>
          <div className="card row" style={{ marginBottom: 16 }}>
            {['', 'Rutura', 'Falta próxima', 'Abaixo do mínimo', 'Excesso', 'Parado', 'OK'].map((s) => (
              <button key={s} className={`btn small ${status === s ? 'primary' : ''}`} onClick={() => setStatus(s)}>
                {s || 'Todos'} {s && `(${(analysis ?? []).filter((r: any) => r.status === s).length})`}
              </button>
            ))}
            <span className="grow" />
            <span className="muted">
              Valor: <strong>{eur(total)}</strong>
            </span>
          </div>
          <div className="card flush">
            <DataTable
              rows={analysis ? rows : undefined}
              columns={[
                { h: 'Código', r: (r: any) => <strong>{r.code}</strong> },
                { h: 'Artigo', r: (r: any) => r.description },
                { h: 'Marca', r: (r: any) => r.brand ?? '' },
                { h: 'Parceiro', r: (r: any) => r.partner ?? '' },
                { h: 'Fornecedor', r: (r: any) => r.supplier ?? '' },
                { h: 'Stock', num: true, r: (r: any) => `${qty(r.stock)} ${r.unit}` },
                ...(rights.costs
                  ? [
                      { h: 'Custo médio', num: true, r: (r: any) => eur(r.averageCost) },
                      { h: 'Valor', num: true, r: (r: any) => eur(r.value) },
                    ]
                  : []),
                { h: 'Vendido 90 d.', num: true, r: (r: any) => qty(r.sold) },
                { h: 'Última venda', r: (r: any) => dmy(r.lastSale) },
                { h: 'Cobertura', num: true, r: (r: any) => (r.coverageDays == null ? '—' : `${r.coverageDays} d.`) },
                { h: 'Estado', r: (r: any) => <Badge value={r.status} /> },
              ]}
            />
          </div>
          <p className="muted small">
            Rutura: sem stock e com vendas · Falta próxima: cobertura até 15 dias · Excesso: mais de 180 dias · Parado: com stock e sem vendas em 90 dias.
          </p>
        </>
      )}
      {tab === 'saldos' && (
        <div className="card flush">
          <DataTable
            rows={levels}
            columns={[
              { h: 'Código', r: (r: any) => r.code },
              { h: 'Artigo', r: (r: any) => r.description },
              { h: 'Armazém', r: (r: any) => r.warehouse },
              { h: 'Quantidade', num: true, r: (r: any) => `${qty(r.quantity)} ${r.unit}` },
              { h: 'Reservado', num: true, r: (r: any) => (Number(r.reserved) ? qty(r.reserved) : <span className="muted">—</span>) },
              { h: 'Disponível', num: true, r: (r: any) => <strong>{qty(Number(r.quantity) - Number(r.reserved))}</strong> },
              { h: 'Valor', num: true, r: (r: any) => eur(r.value) },
            ]}
          />
        </div>
      )}
      {tab === 'movimentos' && (
        <div className="card flush">
          <DataTable
            rows={moves}
            columns={[
              { h: 'Data', r: (m: any) => dmy(m.date) },
              { h: 'Tipo', r: (m: any) => <Badge color={Number(m.quantity) > 0 ? 'green' : 'orange'} label={MOVE_TYPES[m.type] ?? m.type} /> },
              { h: 'Artigo', r: (m: any) => `${m.code} · ${m.description}` },
              { h: 'Armazém', r: (m: any) => m.warehouse },
              { h: 'Qtd.', num: true, r: (m: any) => qty(m.quantity) },
              { h: 'Custo', num: true, r: (m: any) => eur(m.unitCost) },
              { h: 'Motivo', r: (m: any) => m.reason || <span className="muted">—</span> },
              { h: 'Responsável', r: (m: any) => (m.responsibleName ? `${m.responsibleName}${m.chargeResponsible ? ' (imputado)' : ''}` : <span className="muted">—</span>) },
              { h: 'Referência', r: (m: any) => m.reference },
              { h: 'Notas', r: (m: any) => m.notes },
            ]}
          />
        </div>
      )}
      {tab === 'inventario' && <StockCountList />}
      {tab === 'quebras' && <LossesReport />}
      {move && <MovementForm kind={move} onClose={() => setMove(null)} />}
    </>
  );
}

function MovementForm({ kind, onClose }: { kind: 'move' | 'transfer'; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => get('/inventory/warehouses') });
  const [product, setProduct] = useState<ProductRef | null>(null);
  const def = warehouses.find((w: any) => w.isDefault)?.id ?? warehouses[0]?.id ?? '';
  const { data: reasons } = useQuery({ queryKey: ['stock-reasons'], queryFn: () => get('/inventory/reasons') });
  const f = useForm({ type: 'IN', warehouseId: '', toWarehouseId: '', quantity: '', unitCost: '', date: today(), reference: '', notes: '', reason: '' });
  const reasonList: string[] = reasons?.manual?.[f.values.type] ?? [];
  const reason = reasonList.includes(f.values.reason) ? f.values.reason : '';
  const [resp, setResp] = useState<Resp>(emptyResp());
  // saídas e acertos (que podem ser negativos) têm responsável, exceto correções de registo
  const needsResp = kind === 'move' && (f.values.type === 'OUT' || f.values.type === 'ADJUST') && reason !== 'Correção de registo';
  const wh = f.values.warehouseId || def;
  return (
    <Modal
      title={kind === 'transfer' ? 'Transferência entre armazéns' : 'Movimento de stock'}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !product || !f.values.quantity || (kind === 'move' && !reason)}
          onClick={() =>
            run(async () => {
              const v = f.values;
              if (kind === 'transfer')
                await post('/inventory/transfers', {
                  productId: product!.id,
                  fromWarehouseId: wh,
                  toWarehouseId: v.toWarehouseId,
                  quantity: v.quantity.replace(',', '.'),
                  date: v.date,
                  notes: v.notes,
                });
              else
                await post('/inventory/movements', {
                  productId: product!.id,
                  warehouseId: wh,
                  type: v.type,
                  quantity: v.quantity.replace(',', '.'),
                  unitCost: v.unitCost ? v.unitCost.replace(',', '.') : undefined,
                  date: v.date,
                  reference: v.reference,
                  notes: v.notes,
                  reason,
                  ...(needsResp && resp.responsibleId ? resp : {}),
                });
              qc.invalidateQueries();
              onClose();
            }, 'Movimento registado')
          }
        >
          Registar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Artigo" className="span-2">
          <ProductPicker value={product} onChange={setProduct} autoFocus />
        </Field>
        {kind === 'move' && (
          <Field label="Tipo">
            <select {...f.bind('type')}>
              <option value="IN">Entrada</option>
              <option value="OUT">Saída</option>
              <option value="ADJUST">Inventário (quantidade contada)</option>
            </select>
          </Field>
        )}
        {kind === 'move' && (
          <Field label="Motivo">
            <select value={reason} onChange={(e) => f.set('reason', e.target.value)} aria-label="Motivo">
              <option value="">— escolha o motivo —</option>
              {reasonList.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
        )}
        {needsResp && <ResponsibleFields value={resp} onChange={setResp} />}
        <Field label={kind === 'transfer' ? 'Do armazém' : 'Armazém'}>
          <select value={wh} onChange={(e) => f.set('warehouseId', e.target.value)}>
            {warehouses.map((w: any) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        {kind === 'transfer' && (
          <Field label="Para o armazém">
            <select {...f.bind('toWarehouseId')}>
              <option value="">—</option>
              {warehouses
                .filter((w: any) => w.id !== wh)
                .map((w: any) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label={f.values.type === 'ADJUST' && kind === 'move' ? 'Quantidade contada' : 'Quantidade'}>
          <input inputMode="decimal" {...f.bind('quantity')} />
        </Field>
        {kind === 'move' && f.values.type === 'IN' && (
          <Field label="Custo unitário (atualiza o custo médio)">
            <input inputMode="decimal" {...f.bind('unitCost')} />
          </Field>
        )}
        <Field label="Data">
          <input type="date" {...f.bind('date')} />
        </Field>
        {kind === 'move' && (
          <Field label="Referência (ex.: guia do fornecedor)">
            <input {...f.bind('reference')} />
          </Field>
        )}
        <Field label="Notas" className="span-2">
          <input {...f.bind('notes')} />
        </Field>
      </div>
    </Modal>
  );
}

type StockFilter = { partnerId: string; supplierId: string; brandId: string; familyId: string };

function StockFilters({ value, onChange }: { value: StockFilter; onChange: (v: StockFilter) => void }) {
  const { data: partners = [] } = useQuery({ queryKey: ['/partners'], queryFn: () => get('/partners') });
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers', ''], queryFn: () => get('/suppliers') });
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get('/brands') });
  const set = (k: keyof StockFilter) => (e: React.ChangeEvent<HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  const any = Object.values(value).some(Boolean);
  return (
    <div className="card row stock-filters" style={{ marginBottom: 12, alignItems: 'flex-end' }}>
      <Field label="Parceiro">
        <select className="an-sel" value={value.partnerId} onChange={set('partnerId')}>
          <option value="">Todos</option>
          <option value="none">(sem parceiro)</option>
          {partners.map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Fornecedor">
        <select className="an-sel" value={value.supplierId} onChange={set('supplierId')}>
          <option value="">Todos</option>
          {(suppliers.rows ?? suppliers).map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Marca">
        <select className="an-sel" value={value.brandId} onChange={set('brandId')}>
          <option value="">Todas</option>
          {brands.map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Família">
        <FamilySelect value={value.familyId} onChange={(v: string) => onChange({ ...value, familyId: v })} empty="Todas" />
      </Field>
      {any && (
        <button className="btn small" onClick={() => onChange({ partnerId: '', supplierId: '', brandId: '', familyId: '' })}>
          Limpar filtros
        </button>
      )}
    </div>
  );
}

const BUCKETS: Array<[string, number, number]> = [
  ['90 a 179 dias', 90, 180],
  ['180 a 364 dias', 180, 365],
  ['1 ano ou mais', 365, Infinity],
];

function DeadStock({ rows, costs }: { rows?: any[]; costs: boolean }) {
  const [minDays, setMinDays] = useState(90);
  const stocked = (rows ?? []).filter((r) => Number(r.stock) > 0);
  const dead = stocked.filter((r) => r.idleDays != null && r.idleDays >= minDays).sort((a, b) => b.idleDays - a.idleDays);
  const val = (arr: any[]) => arr.reduce((s, r) => s + Number(r.value), 0);
  const totalValue = val(stocked);
  const byPartner = new Map<string, { name: string; total: number; b: number[] }>();
  for (const r of stocked) {
    const k = r.partner ?? '(sem parceiro)';
    const e = byPartner.get(k) ?? { name: k, total: 0, b: [0, 0, 0] };
    e.total += Number(r.value);
    BUCKETS.forEach(([, lo, hi], i) => r.idleDays != null && r.idleDays >= lo && r.idleDays < hi && (e.b[i] += Number(r.value)));
    byPartner.set(k, e);
  }
  const partners = [...byPartner.values()].filter((p) => p.b.some((x) => x > 0)).sort((a, b) => b.b.reduce((s, x) => s + x, 0) - a.b.reduce((s, x) => s + x, 0));
  const money = (v: number) => (costs ? eur(v) : '—');
  return (
    <>
      <div className="kpi-row">
        {BUCKETS.map(([label, lo, hi]) => {
          const arr = stocked.filter((r) => r.idleDays != null && r.idleDays >= lo && r.idleDays < hi);
          return (
            <button key={label} className={`kpi-tile ${minDays === lo ? 'on' : ''}`} onClick={() => setMinDays(lo)}>
              <span className="muted small">Sem saídas há {label}</span>
              <strong>{money(val(arr))}</strong>
              <span className="muted small">
                {arr.length} artigos{costs && totalValue ? ` · ${((val(arr) / totalValue) * 100).toFixed(1).replace('.', ',')}% do stock` : ''}
              </span>
            </button>
          );
        })}
      </div>
      {partners.length > 0 && (
        <div className="card flush" style={{ marginBottom: 12 }}>
          <h3 style={{ padding: '12px 12px 0' }}>Stock parado por parceiro</h3>
          <DataTable
            rows={partners}
            columns={[
              { h: 'Parceiro', r: (p: any) => <strong>{p.name}</strong> },
              { h: 'Stock total', num: true, r: (p: any) => money(p.total) },
              ...BUCKETS.map(([label], i) => ({ h: label, num: true, r: (p: any) => money(p.b[i]) })),
              { h: 'Parado (90+ dias)', num: true, r: (p: any) => <strong>{money(p.b.reduce((s: number, x: number) => s + x, 0))}</strong> },
              { h: '% parado', num: true, r: (p: any) => (p.total ? `${((p.b.reduce((s: number, x: number) => s + x, 0) / p.total) * 100).toFixed(0)}%` : '') },
            ]}
          />
        </div>
      )}
      <div className="card row" style={{ marginBottom: 8 }}>
        <span>Artigos sem saídas há pelo menos</span>
        {[90, 180, 365].map((d) => (
          <button key={d} className={`btn small ${minDays === d ? 'primary' : ''}`} onClick={() => setMinDays(d)}>
            {d} dias
          </button>
        ))}
        <span className="grow" />
        <span className="muted">
          {dead.length} artigos · <strong>{money(val(dead))}</strong>
        </span>
      </div>
      <div className="card flush">
        <DataTable
          rows={rows ? dead : undefined}
          columns={[
            { h: 'Código', r: (r: any) => <strong>{r.code}</strong> },
            { h: 'Artigo', r: (r: any) => r.description },
            { h: 'Parceiro', r: (r: any) => r.partner ?? '' },
            { h: 'Fornecedor', r: (r: any) => r.supplier ?? '' },
            { h: 'Stock', num: true, r: (r: any) => `${qty(r.stock)} ${r.unit}` },
            ...(costs ? [{ h: 'Valor', num: true, r: (r: any) => eur(r.value) }] : []),
            { h: 'Última saída', r: (r: any) => (r.lastOut ? dmy(r.lastOut) : <span className="muted">nunca</span>) },
            { h: 'Última entrada', r: (r: any) => dmy(r.lastIn) },
            { h: 'Dias parado', num: true, r: (r: any) => <Badge color={r.idleDays >= 365 ? 'red' : r.idleDays >= 180 ? 'orange' : 'yellow'} label={`${r.idleDays} d.`} /> },
          ]}
        />
      </div>
      <p className="muted small">Dias parado: desde a última saída do artigo (venda, guia, consumo ou quebra); se nunca saiu, desde a última entrada.</p>
    </>
  );
}

/** Unidades alternativas do artigo (caixa, palete…) e quantas unidades base tem cada uma */
function UnitsEditor({
  base,
  units,
  setUnits,
  price,
  weight,
  locked = new Set<string>(),
}: {
  locked?: Set<string>;
  base: string;
  units: Array<{ unit: string; name: string; factor: string; barcode: string }>;
  setUnits: (u: Array<{ unit: string; name: string; factor: string; barcode: string }>) => void;
  price: string;
  weight: string;
}) {
  const presets = useUnitPresets();
  const upd = (i: number, k: 'unit' | 'name' | 'factor' | 'barcode', v: string) => setUnits(units.map((u, j) => (j === i ? { ...u, [k]: v } : u)));
  const num = (v: string) => Number(String(v ?? '').replace(',', '.')) || 0;
  return (
    <div className="locations mt">
      <h4>Unidades de medida</h4>
      <p className="muted small" style={{ margin: '0 0 8px' }}>
        O stock conta-se sempre na unidade base ({base}). Acrescente as embalagens em que vende ou compra e quantas {base} tem cada uma — ex.: CX = 6, PAL = 600.
      </p>
      {units.length > 0 && (
        <table className="table compact">
          <thead>
            <tr>
              <th>Unidade</th>
              <th>Nome</th>
              <th className="num">N.º de {base}</th>
              <th>Código de barras</th>
              <th className="num">Preço</th>
              <th className="num">Peso</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {units.map((u, i) => {
              const lk = locked.has(u.unit);
              return (
                <tr key={i}>
                  <td>
                    <select
                      disabled={lk}
                      value={u.unit}
                      onChange={(e) => {
                        const v = e.target.value;
                        setUnits(units.map((x, j) => (j === i ? { ...x, unit: v, name: presets.find(([c]) => c === v)?.[1] || unitName(v) || '' } : x)));
                      }}
                      style={{ width: 130 }}
                      aria-label="Unidade"
                    >
                      {!presets.some(([c]) => c === u.unit) && <option value={u.unit}>{u.unit}</option>}
                      {presets
                        .filter(([c]) => c === u.unit || (c !== base && !units.some((x) => x.unit === c)))
                        .map(([c, n]) => (
                          <option key={c} value={c}>
                            {c} · {n}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td>
                    <input value={u.name} onChange={(e) => upd(i, 'name', e.target.value)} placeholder="Caixa" aria-label="Nome da unidade" />
                  </td>
                  <td className="num">
                    <input
                      inputMode="decimal"
                      disabled={lk}
                      value={u.factor}
                      onChange={(e) => upd(i, 'factor', e.target.value)}
                      placeholder="6"
                      style={{ width: 80, textAlign: 'right' }}
                      aria-label="Fator"
                    />
                  </td>
                  <td>
                    <input value={u.barcode} onChange={(e) => upd(i, 'barcode', e.target.value)} placeholder="EAN da embalagem" aria-label="Código de barras" />
                  </td>
                  <td className="num muted">{n2(num(price) * num(u.factor))} €</td>
                  <td className="num muted">{num(weight) ? `${n2(num(weight) * num(u.factor))} kg` : ''}</td>
                  <td>
                    {!lk && (
                      <button className="btn small" onClick={() => setUnits(units.filter((_, j) => j !== i))} aria-label="Remover unidade">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <button
        className="btn small"
        onClick={() => {
          const free = presets.find(([c]) => c !== base && !units.some((x) => x.unit === c) && c !== 'UN') ?? ['', ''];
          setUnits([...units, { unit: free[0], name: free[1], factor: '', barcode: '' }]);
        }}
      >
        + Unidade
      </button>
    </div>
  );
}
