import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ColumnChart, fmtQty, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, useAction } from '../../components/ui';
import { del, get, post, put } from '../../lib/api';
import { UNIT_PRESETS, type UnitType, useUnitPresets } from '../../lib/units';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth';
import { eur, monthName } from '../../lib/format';
import { Bar, d2, hm, MOVE_KINDS, q2, St, TASK_KINDS, useWms, useWmsRefresh } from './common';

// ───────────── Product 360° ─────────────

export function Product360() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const id = params.get('id');
  const [pick, setPick] = useState<ProductRef | null>(null);
  const { data } = useWms(`/wms/products/${id}`, {}, !!id);
  const p = data?.product;
  return (
    <>
      <PageHead title="🪪 Ficha de artigo 360°" sub="Tudo sobre um artigo no armazém: stock por armazém e posição, lotes, movimentos, rotação e tarefas" />
      <Bar>
        <div style={{ minWidth: 320, flex: 1 }}>
          <ProductPicker
            value={pick}
            onChange={(v) => {
              setPick(v);
              if (v) setParams({ id: v.id });
            }}
            placeholder="Procurar artigo por código, descrição ou código de barras"
          />
        </div>
      </Bar>
      {!id ? (
        <div className="muted">Escolha um artigo.</div>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <h2 style={{ marginTop: 0 }}>
            {p.code} · {p.description}
          </h2>
          <KpiGrid>
            <Kpi label="Stock total" value={data.kpis.total} fmt={fmtQty} sub={p.unit} />
            <Kpi label="Disponível" value={data.stock.reduce((a: number, s: any) => a + s.available, 0)} fmt={fmtQty} />
            <Kpi label="Cobertura" value={data.kpis.coverDays} fmt={(v) => `${v} dias`} sub={`${q2(data.kpis.daily)} / dia (90 dias)`} />
            <Kpi label="Rotação anual" value={data.kpis.turnover} fmt={(v) => `${v}×`} sub={`Classe ABC: ${p.cls ?? '—'}`} />
            <Kpi label="Custo médio" value={p.averageCost} sub={`Valor ${eur(data.kpis.total * p.averageCost)}`} />
          </KpiGrid>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="form-grid">
              <Field label="Unidade base">
                <div>{p.unit}</div>
              </Field>
              <Field label="Embalagens">
                <div>{(p.units ?? []).map((u: any) => `${u.unit} = ${u.factor}`).join(' · ') || '—'}</div>
              </Field>
              <Field label="Código de barras">
                <div>{p.barcode || '—'}</div>
              </Field>
              <Field label="Dimensões (cm)">
                <div>
                  {p.lengthCm} × {p.widthCm} × {p.heightCm} · {q2(p.volumeL)} L
                </div>
              </Field>
              <Field label="Peso">
                <div>{q2(p.weightKg)} kg</div>
              </Field>
              <Field label="Por palete">
                <div>{p.unitsPerPallet || '—'}</div>
              </Field>
              <Field label="Mín. / Segurança / Máx.">
                <div>
                  {q2(p.minStock)} / {q2(p.safetyStock)} / {q2(p.maxStock)}
                </div>
              </Field>
              <Field label="Controlo">
                <div>
                  {[p.lotControl && 'Lotes', p.expiryControl && 'Validade', p.serialControl && 'Séries'].filter(Boolean).join(' · ') || 'Sem lotes'} ·{' '}
                  {p.rotation || 'rotação geral'}
                </div>
              </Field>
              <Field label="Fornecedor / marca">
                <div>{[p.supplier, p.brand].filter(Boolean).join(' · ') || '—'}</div>
              </Field>
            </div>
            <button className="btn small" style={{ marginTop: 8 }} onClick={() => nav(`/logistica/artigos-logistica?q=${encodeURIComponent(p.code)}`)}>
              Editar dados logísticos
            </button>
          </div>
          {data.monthly.length > 0 && (
            <div className="card" style={{ marginBottom: 16 }}>
              <h3>Entradas e saídas (12 meses)</h3>
              <ColumnChart
                labels={data.monthly.map((m: any) => monthName(m.month))}
                series={[
                  { name: 'Entradas', values: data.monthly.map((m: any) => m.in ?? 0), color: '#2f6fb0' },
                  { name: 'Saídas', values: data.monthly.map((m: any) => m.out ?? 0), color: '#6a7d1e' },
                ]}
                fmt={fmtQty}
              />
            </div>
          )}
          <h3>Stock por armazém</h3>
          <DataTable
            rows={data.stock}
            columns={[
              { h: 'Armazém', r: (s: any) => s.warehouse },
              { h: 'Stock', r: (s: any) => q2(s.stock), num: true },
              { h: 'Reservado', r: (s: any) => q2(s.reserved), num: true },
              { h: 'Bloqueado', r: (s: any) => q2(s.blocked), num: true },
              { h: 'Disponível', r: (s: any) => <strong>{q2(s.available)}</strong>, num: true },
              { h: 'Por arrumar', r: (s: any) => q2(s.toPutaway), num: true },
              { h: 'Em trânsito', r: (s: any) => q2(s.inTransit), num: true },
              { h: 'Encomendado', r: (s: any) => q2(s.onOrder), num: true },
              { h: 'Estado', r: (s: any) => s.status },
            ]}
          />
          <h3>Posições e lotes</h3>
          <DataTable
            rows={data.bins}
            empty="Sem stock nas posições."
            columns={[
              { h: 'Armazém', r: (b: any) => b.warehouse },
              { h: 'Posição', r: (b: any) => <strong>{b.bin}</strong> },
              { h: 'Zona', r: (b: any) => b.zone ?? '' },
              { h: 'Lote', r: (b: any) => b.lot ?? '' },
              { h: 'Validade', r: (b: any) => d2(b.expiryDate) },
              { h: 'Entrada', r: (b: any) => d2(b.receivedAt) },
              { h: 'Qtd.', r: (b: any) => q2(b.quantity), num: true },
            ]}
          />
          {data.tasks.length > 0 && (
            <>
              <h3>Tarefas em aberto</h3>
              <DataTable
                rows={data.tasks}
                columns={[
                  { h: 'Tipo', r: (t: any) => TASK_KINDS[t.kind] ?? t.kind },
                  { h: 'Tarefa', r: (t: any) => t.title },
                  { h: 'Estado', r: (t: any) => <St s={t.status} /> },
                ]}
              />
            </>
          )}
          <h3>Últimos movimentos</h3>
          <DataTable
            rows={data.moves}
            columns={[
              { h: 'Data', r: (m: any) => d2(m.date) },
              { h: 'Armazém', r: (m: any) => m.warehouse },
              { h: 'Motivo', r: (m: any) => m.reason || m.type },
              { h: 'Referência', r: (m: any) => m.reference },
              { h: 'Qtd.', r: (m: any) => q2(m.quantity), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Catálogo logístico (unidades, embalagens, códigos, dimensões, lotes) ─────────────

type CatalogView = 'unidades' | 'dimensoes' | 'lotes' | 'codigos';

export function LogisticCatalog({ view, title, sub }: { view: CatalogView; title: string; sub: string }) {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const { data } = useWms<any[]>('/wms/catalog', { q });
  const [edits, setEdits] = useState<Record<string, any>>({});
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const rows = data ?? undefined;
  const val = (p: any, k: string) => (edits[p.id]?.[k] !== undefined ? edits[p.id][k] : p[k]);
  const set = (p: any, k: string, v: unknown) => setEdits((e) => ({ ...e, [p.id]: { ...e[p.id], [k]: v } }));
  const num = (p: any, k: string, w = 70) => (
    <input disabled={!can('MANAGER')} style={{ width: w }} inputMode="decimal" value={val(p, k) ?? ''} onChange={(e) => set(p, k, e.target.value)} />
  );
  const chk = (p: any, k: string) => <input type="checkbox" disabled={!can('MANAGER')} checked={!!val(p, k)} onChange={(e) => set(p, k, e.target.checked)} />;
  const save = () =>
    run(
      async () => {
        const out = Object.entries(edits).map(([id, e]) => {
          const r: any = { id };
          for (const [k, v] of Object.entries(e)) {
            if (typeof v === 'boolean' || k === 'units' || k === 'rotation' || k === 'barcode') r[k] = v;
            else if (k === 'shelfLifeDays') r[k] = Number(v) || 0;
            else r[k] = String(v ?? '0').replace(',', '.') || '0';
          }
          return r;
        });
        const res = await put('/wms/catalog', { rows: out });
        setEdits({});
        refresh();
        return res;
      },
      (r: any) => `${r.updated} artigo(s) atualizado(s)`,
    );
  const cols: Record<CatalogView, any[]> = {
    unidades: [
      { h: 'Unidade base', r: (p: any) => p.unit },
      {
        h: 'Embalagens (unidade = fator)',
        r: (p: any) => <UnitsEditor value={val(p, 'units') ?? []} onChange={(u) => set(p, 'units', u)} disabled={!can('MANAGER')} />,
      },
      { h: 'Por palete', r: (p: any) => num(p, 'unitsPerPallet') },
    ],
    dimensoes: [
      { h: 'Comp. (cm)', r: (p: any) => num(p, 'lengthCm', 60) },
      { h: 'Larg. (cm)', r: (p: any) => num(p, 'widthCm', 60) },
      { h: 'Alt. (cm)', r: (p: any) => num(p, 'heightCm', 60) },
      { h: 'Volume (L)', r: (p: any) => q2((Number(val(p, 'lengthCm')) * Number(val(p, 'widthCm')) * Number(val(p, 'heightCm'))) / 1000), num: true },
      { h: 'Peso (kg)', r: (p: any) => num(p, 'weightKg', 60) },
      { h: 'Por palete', r: (p: any) => num(p, 'unitsPerPallet', 60) },
    ],
    lotes: [
      { h: 'Lotes', r: (p: any) => chk(p, 'lotControl') },
      { h: 'Validade', r: (p: any) => chk(p, 'expiryControl') },
      { h: 'Séries', r: (p: any) => chk(p, 'serialControl') },
      { h: 'Vida útil (dias)', r: (p: any) => num(p, 'shelfLifeDays', 60) },
      {
        h: 'Rotação',
        r: (p: any) => (
          <select disabled={!can('MANAGER')} value={val(p, 'rotation') ?? ''} onChange={(e) => set(p, 'rotation', e.target.value)}>
            <option value="">Geral</option>
            <option>FEFO</option>
            <option>FIFO</option>
            <option>LIFO</option>
          </select>
        ),
      },
      { h: 'Mínimo', r: (p: any) => num(p, 'minStock', 60) },
      { h: 'Segurança', r: (p: any) => num(p, 'safetyStock', 60) },
      { h: 'Máximo', r: (p: any) => num(p, 'maxStock', 60) },
    ],
    codigos: [
      {
        h: 'Código de barras (unidade)',
        r: (p: any) => <input disabled={!can('MANAGER')} style={{ width: 150 }} value={val(p, 'barcode') ?? ''} onChange={(e) => set(p, 'barcode', e.target.value)} />,
      },
      { h: 'Embalagens', r: (p: any) => <UnitsEditor value={val(p, 'units') ?? []} onChange={(u) => set(p, 'units', u)} disabled={!can('MANAGER')} barcodes /> },
    ],
  };
  const changed = Object.keys(edits).length;
  return (
    <>
      <PageHead title={title} sub={sub}>
        {can('MANAGER') && (
          <button className="btn primary" disabled={!changed || busy} onClick={save}>
            Guardar {changed ? `(${changed})` : ''}
          </button>
        )}
      </PageHead>
      {view === 'codigos' && <ScanBox />}
      {view === 'unidades' && <UnitTypesCard />}
      <Bar>
        <input style={{ maxWidth: 360 }} placeholder="Pesquisar artigo" value={q} onChange={(e) => setQ(e.target.value)} />
      </Bar>
      <DataTable
        rows={rows}
        exportTitle={title}
        columns={[
          {
            h: 'Artigo',
            r: (p: any) => (
              <span style={{ whiteSpace: 'nowrap' }}>
                <strong>{p.code}</strong> {p.description}
              </span>
            ),
          },
          ...cols[view],
        ]}
      />
    </>
  );
}

function UnitsEditor({ value, onChange, disabled, barcodes }: { value: any[]; onChange: (v: any[]) => void; disabled?: boolean; barcodes?: boolean }) {
  const presets = useUnitPresets();
  const upd = (i: number, k: string, v: string) =>
    onChange(value.map((u, j) => (j === i ? { ...u, [k]: v, ...(k === 'unit' ? { name: presets.find(([c]) => c === v)?.[1] ?? u.name } : {}) } : u)));
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {value.map((u, i) => (
        <div key={i} className="row" style={{ gap: 4 }}>
          <select disabled={disabled} style={{ width: 110 }} value={u.unit} onChange={(e) => upd(i, 'unit', e.target.value)}>
            {!presets.some(([c]) => c === u.unit) && <option value={u.unit}>{u.unit}</option>}
            {presets
              .filter(([c]) => c === u.unit || !value.some((x) => x.unit === c))
              .map(([c, n]) => (
                <option key={c} value={c}>
                  {c} · {n}
                </option>
              ))}
          </select>
          <span>=</span>
          <input disabled={disabled} style={{ width: 55 }} inputMode="decimal" value={u.factor} onChange={(e) => upd(i, 'factor', e.target.value)} />
          {barcodes && (
            <input disabled={disabled} style={{ width: 140 }} placeholder="código de barras" value={u.barcode ?? ''} onChange={(e) => upd(i, 'barcode', e.target.value)} />
          )}
          {!disabled && (
            <button className="btn small" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              ✕
            </button>
          )}
        </div>
      ))}
      {!disabled && (
        <button className="btn small" style={{ justifySelf: 'start' }} onClick={() => onChange([...value, { unit: 'CX', name: 'Caixa', factor: '6', barcode: '' }])}>
          + embalagem
        </button>
      )}
    </div>
  );
}

/** Leitor de códigos (artigo, embalagem, posição, lote ou série) */
export function ScanBox() {
  const [code, setCode] = useState('');
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState('');
  const go = async () => {
    setErr('');
    setRes(null);
    try {
      setRes(await get(`/wms/scan/${encodeURIComponent(code.trim())}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ gap: 8 }}>
        <input
          style={{ maxWidth: 320 }}
          placeholder="Leia ou escreva um código (EAN, QR, posição, lote, série)"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && code.trim() && go()}
        />
        <button className="btn" disabled={!code.trim()} onClick={go}>
          🔍 Identificar
        </button>
      </div>
      {err && (
        <div className="alert error" style={{ marginTop: 8 }}>
          {err}
        </div>
      )}
      {res && (
        <div className="alert info" style={{ marginTop: 8 }}>
          <strong>{res.kind}</strong>: {res.code} {res.description ?? res.product ?? ''}{' '}
          {res.unit ? `· ${res.unit}${res.factor && res.factor !== 1 ? ` (${res.factor} un.)` : ''}` : ''}
          {res.warehouse ? ` · armazém ${res.warehouse}` : ''}
        </div>
      )}
    </div>
  );
}

// ───────────── Lotes, colheitas e séries ─────────────

export function Lots() {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const [expiring, setExpiring] = useState(false);
  const { data } = useWms<any[]>('/wms/lots', { status, expiring: expiring ? '1' : '' });
  const [edit, setEdit] = useState<any>(null);
  const [trace, setTrace] = useState<string | null>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, product, ...b } = edit;
      await (id ? put(`/wms/lots/${id}`, b) : post('/wms/lots', b));
      setEdit(null);
      refresh();
    }, 'Lote guardado');
  const setSt = (l: any, s: string) =>
    run(async () => {
      await post(`/wms/lots/${l.id}/status`, { status: s });
      refresh();
    }, `Lote ${l.code}: ${s.toLowerCase()}`);
  return (
    <>
      <PageHead title="🍇 Lotes, colheitas e validades" sub="Cada lote com a colheita, validade, estado, posições e quantidades; rastreabilidade completa">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', harvest: '', expiryDate: '', product: null })}>
            + Lote
          </button>
        )}
      </PageHead>
      <Bar>
        <Field label="Estado">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todos</option>
            <option value="LIBERADO">Liberados</option>
            <option value="QUARENTENA">Em quarentena</option>
            <option value="BLOQUEADO">Bloqueados</option>
          </select>
        </Field>
        <label className="field check">
          <input type="checkbox" checked={expiring} onChange={(e) => setExpiring(e.target.checked)} /> Só a expirar (com stock)
        </label>
      </Bar>
      <DataTable
        rows={data}
        empty="Sem lotes. Os lotes são criados nas receções (ou aqui)."
        rowClass={(l: any) => (l.daysLeft != null && l.daysLeft < 0 && l.stock > 0 ? 'warn' : '')}
        columns={[
          { h: 'Lote', r: (l: any) => <strong>{l.code}</strong> },
          { h: 'Artigo', r: (l: any) => `${l.product} ${l.description}` },
          { h: 'Colheita', r: (l: any) => l.harvest },
          { h: 'Validade', r: (l: any) => (l.expiryDate ? `${d2(l.expiryDate)}${l.daysLeft != null ? ` (${l.daysLeft} d)` : ''}` : '—') },
          { h: 'Estado', r: (l: any) => <St s={l.status} /> },
          { h: 'Fornecedor', r: (l: any) => l.supplier ?? '' },
          { h: 'Posições', r: (l: any) => l.bins ?? '' },
          { h: 'Stock', r: (l: any) => q2(l.stock), num: true },
          { h: 'Expedido', r: (l: any) => q2(l.shipped), num: true },
          {
            h: '',
            r: (l: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <button className="btn small" onClick={() => setTrace(l.id)}>
                  Rastrear
                </button>
                {can('MANAGER') && l.status !== 'LIBERADO' && (
                  <button className="btn small" disabled={busy} onClick={() => setSt(l, 'LIBERADO')}>
                    Liberar
                  </button>
                )}
                {can('MANAGER') && l.status === 'LIBERADO' && (
                  <button className="btn small" disabled={busy} onClick={() => setSt(l, 'BLOQUEADO')}>
                    Bloquear
                  </button>
                )}
              </span>
            ),
          },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Lote ${edit.code}` : 'Novo lote'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !(edit.productId || edit.product)} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            {!edit.id && (
              <Field label="Artigo" className="span-2">
                <ProductPicker value={edit.product} onChange={(p) => setEdit({ ...edit, product: p, productId: p?.id })} />
              </Field>
            )}
            <Field label="Código do lote">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Colheita / ano">
              <input value={edit.harvest} onChange={(e) => setEdit({ ...edit, harvest: e.target.value })} />
            </Field>
            <Field label="Produção">
              <input type="date" value={edit.productionDate ?? ''} onChange={(e) => setEdit({ ...edit, productionDate: e.target.value || null })} />
            </Field>
            <Field label="Validade">
              <input type="date" value={edit.expiryDate ?? ''} onChange={(e) => setEdit({ ...edit, expiryDate: e.target.value || null })} />
            </Field>
          </div>
        </Modal>
      )}
      {trace && <LotTrace id={trace} onClose={() => setTrace(null)} />}
    </>
  );
}

export function LotTrace({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useWms(`/wms/lots/${id}/trace`);
  return (
    <Modal title={data ? `Rastreabilidade do lote ${data.lot.code}` : 'Rastreabilidade'} onClose={onClose} wide>
      {!data ? (
        <Loading />
      ) : (
        <>
          <p>
            <strong>
              {data.lot.product} {data.lot.description}
            </strong>
            {data.lot.harvest && ` · colheita ${data.lot.harvest}`} {data.lot.expiry_date && ` · validade ${d2(data.lot.expiry_date)}`}
            <br />
            Origem: {data.lot.supplier ?? 'sem fornecedor'}
            {data.lot.receipt && ` · receção n.º ${data.lot.receipt}`} {data.lot.asnRef && ` · ASN ${data.lot.asnRef}`}
          </p>
          <h3>Onde está</h3>
          <DataTable
            rows={data.stock}
            noExport
            empty="Já não há stock deste lote."
            columns={[
              { h: 'Armazém', r: (b: any) => b.warehouse },
              { h: 'Posição', r: (b: any) => b.bin },
              { h: 'Qtd.', r: (b: any) => q2(b.quantity), num: true },
            ]}
          />
          <h3>Clientes que o receberam</h3>
          <DataTable
            rows={data.customers}
            noExport
            empty="Ainda não saiu para clientes."
            columns={[
              { h: 'Cliente', r: (c: any) => c.customer },
              { h: 'Documentos', r: (c: any) => c.documents },
              { h: 'Qtd.', r: (c: any) => q2(c.quantity), num: true },
            ]}
          />
          <h3>Movimentos</h3>
          <DataTable
            rows={data.moves}
            noExport
            columns={[
              { h: 'Quando', r: (m: any) => hm(m.at) },
              { h: 'Tipo', r: (m: any) => MOVE_KINDS[m.kind] ?? m.kind },
              { h: 'De → para', r: (m: any) => `${m.from ?? ''} → ${m.to ?? ''}` },
              { h: 'Documento', r: (m: any) => m.document ?? m.reference },
              { h: 'Qtd.', r: (m: any) => q2(m.quantity), num: true },
            ]}
          />
        </>
      )}
    </Modal>
  );
}

export function Serials() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const { data } = useWms<any[]>('/wms/serials', { q });
  const [add, setAdd] = useState<{ product: ProductRef | null; text: string } | null>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const list = useMemo(() => (add?.text ?? '').split(/[\s,;]+/).filter(Boolean), [add]);
  return (
    <>
      <PageHead title="🔢 Números de série" sub="Séries por artigo e lote, com o estado (em stock, expedido, devolvido)">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setAdd({ product: null, text: '' })}>
            + Séries
          </button>
        )}
      </PageHead>
      <Bar>
        <input style={{ maxWidth: 320 }} placeholder="Procurar série ou artigo" value={q} onChange={(e) => setQ(e.target.value)} />
      </Bar>
      <DataTable
        rows={data}
        empty="Sem números de série."
        columns={[
          { h: 'Série', r: (s: any) => <strong>{s.serial}</strong> },
          { h: 'Artigo', r: (s: any) => `${s.product} ${s.description}` },
          { h: 'Lote', r: (s: any) => s.lot ?? '' },
          { h: 'Estado', r: (s: any) => s.status },
          { h: 'Criado', r: (s: any) => d2(s.createdAt) },
        ]}
      />
      {add && (
        <Modal
          title="Registar números de série"
          onClose={() => setAdd(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !add.product || !list.length}
              onClick={() =>
                run(async () => {
                  const r = await post('/wms/serials', { productId: add.product!.id, serials: list });
                  setAdd(null);
                  refresh();
                  return r;
                }, `${list.length} série(s) registada(s)`)
              }
            >
              Registar {list.length || ''}
            </button>
          }
        >
          <Field label="Artigo">
            <ProductPicker value={add.product} onChange={(p) => setAdd({ ...add, product: p })} />
          </Field>
          <Field label="Séries (uma por linha ou separadas por vírgulas)">
            <textarea rows={6} value={add.text} onChange={(e) => setAdd({ ...add, text: e.target.value })} />
          </Field>
        </Modal>
      )}
    </>
  );
}

/** Unidades de medida e embalagens: as habituais e as criadas pela empresa (com «+ Nova») */
function UnitTypesCard() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: custom = [] } = useQuery({ queryKey: ['unit-types'], queryFn: () => get<UnitType[]>('/unit-types') });
  const empty = { code: '', name: '', kind: 'embalagem', lengthCm: '', widthCm: '', heightCm: '', tareKg: '' };
  const [edit, setEdit] = useState<(typeof empty & { id?: string }) | null>(null);
  const [open, setOpen] = useState(false);
  const save = () =>
    run(async () => {
      const body = { ...edit!, code: edit!.code.trim().toUpperCase() } as any;
      for (const k of ['lengthCm', 'widthCm', 'heightCm', 'tareKg']) body[k] = String(body[k] ?? '').replace(',', '.') || undefined;
      delete body.id;
      if (edit!.id) await put(`/unit-types/${edit!.id}`, body);
      else await post('/unit-types', body);
      qc.invalidateQueries({ queryKey: ['unit-types'] });
      setEdit(null);
    }, 'Unidade guardada');
  const remove = (u: UnitType) =>
    window.confirm(`Apagar a unidade ${u.code}?`) &&
    run(async () => {
      await del(`/unit-types/${u.id}`);
      qc.invalidateQueries({ queryKey: ['unit-types'] });
    }, 'Unidade apagada');
  const dims = (u: UnitType) => [u.lengthCm, u.widthCm, u.heightCm].every((x) => x) && `${Number(u.lengthCm)}×${Number(u.widthCm)}×${Number(u.heightCm)} cm`;
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>Tipos de unidade e embalagem</h3>
          <div className="muted small">
            {UNIT_PRESETS.length} habituais (UN, CX, PAL…) e {custom.length} criada(s) pela empresa. As novas ficam logo disponíveis nas fichas dos artigos.
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn" onClick={() => setOpen((v) => !v)}>
            {open ? 'Esconder lista' : 'Ver lista'}
          </button>
          {can('MANAGER') && (
            <button className="btn primary" onClick={() => setEdit({ ...empty })}>
              + Nova unidade / embalagem
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="mt">
          <DataTable
            rows={[
              ...custom.map((u) => ({ ...u, own: true })),
              ...UNIT_PRESETS.filter(([c]) => !custom.some((u) => u.code === c)).map(([code, name]) => ({ id: code, code, name, own: false })),
            ]}
            columns={[
              { h: 'Código', r: (u: any) => <strong>{u.code}</strong> },
              { h: 'Nome', r: (u: any) => u.name },
              { h: 'Tipo', r: (u: any) => (u.own ? (u.kind === 'unidade' ? 'Unidade de medida' : 'Embalagem') : 'Habitual') },
              { h: 'Dimensões', r: (u: any) => (u.own ? dims(u) || '' : '') },
              { h: 'Tara', num: true, r: (u: any) => (u.own && u.tareKg ? `${Number(u.tareKg)} kg` : '') },
              { h: 'Artigos', num: true, r: (u: any) => (u.own ? u.products : '') },
              {
                h: '',
                r: (u: any) =>
                  u.own && can('MANAGER') ? (
                    <span className="row" style={{ gap: 4 }}>
                      <button
                        className="btn small"
                        onClick={() =>
                          setEdit({
                            id: u.id,
                            code: u.code,
                            name: u.name,
                            kind: u.kind,
                            lengthCm: u.lengthCm ? String(Number(u.lengthCm)) : '',
                            widthCm: u.widthCm ? String(Number(u.widthCm)) : '',
                            heightCm: u.heightCm ? String(Number(u.heightCm)) : '',
                            tareKg: u.tareKg ? String(Number(u.tareKg)) : '',
                          })
                        }
                      >
                        Editar
                      </button>
                      {!u.products && (
                        <button className="btn small danger" onClick={() => remove(u)}>
                          Apagar
                        </button>
                      )}
                    </span>
                  ) : null,
              },
            ]}
          />
        </div>
      )}
      {edit && (
        <Modal
          title={edit.id ? `Unidade ${edit.code}` : 'Nova unidade ou embalagem'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code.trim() || !edit.name.trim()} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código (curto, vai nos documentos)">
              <input
                value={edit.code}
                maxLength={10}
                disabled={!!edit.id}
                autoCapitalize="characters"
                placeholder="Ex.: CX12, BIB, GRB"
                onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
              />
            </Field>
            <Field label="Nome">
              <input value={edit.name} maxLength={60} placeholder="Ex.: Caixa de 12, Bag-in-box" onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Tipo">
              <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                <option value="embalagem">Embalagem (caixa, grade, palete…)</option>
                <option value="unidade">Unidade de medida (kg, litro…)</option>
              </select>
            </Field>
            {edit.kind === 'embalagem' && (
              <>
                <Field label="Comprimento (cm)">
                  <input inputMode="decimal" value={edit.lengthCm} onChange={(e) => setEdit({ ...edit, lengthCm: e.target.value })} />
                </Field>
                <Field label="Largura (cm)">
                  <input inputMode="decimal" value={edit.widthCm} onChange={(e) => setEdit({ ...edit, widthCm: e.target.value })} />
                </Field>
                <Field label="Altura (cm)">
                  <input inputMode="decimal" value={edit.heightCm} onChange={(e) => setEdit({ ...edit, heightCm: e.target.value })} />
                </Field>
                <Field label="Tara — peso da embalagem vazia (kg)">
                  <input inputMode="decimal" value={edit.tareKg} onChange={(e) => setEdit({ ...edit, tareKg: e.target.value })} />
                </Field>
              </>
            )}
          </div>
          <p className="muted small">
            Quantas unidades leva a embalagem define-se em cada artigo (ex.: CX12 = 12 garrafas), na coluna «Embalagens» desta página ou na ficha do artigo.
          </p>
        </Modal>
      )}
    </div>
  );
}
