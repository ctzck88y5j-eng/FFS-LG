import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { eur, qty } from '../lib/format';
import { Badge, DataTable, Empty, Field, Modal, PageHead, ProductPicker, type ProductRef, SupplierPicker, type SupplierRef, useAction } from '../components/ui';
import { FamilySelect, useFamilies } from '../components/families';
import { C_CUR, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtEur0, fmtQty, Kpi, KpiGrid, LineChart } from '../components/charts';

type Kind = 'PURCHASE' | 'SALES';
const BASE: Record<Kind, string> = { PURCHASE: '/purchase-targets', SALES: '/sales-targets' };
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const SPLITS: Array<[string, string]> = [
  ['EQUAL', 'Igual por todos os meses'],
  ['LAST_YEAR', 'Sazonalidade do ano anterior'],
  ['MANUAL', 'Manual (mês a mês)'],
];
const p1 = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%`);
const fmtOf = (measure: string) => (measure === 'QTY' ? (v: unknown) => `${qty(v)} un.` : eur);

/** Ritmo: realizado face ao que já devia estar feito nesta altura do ano */
function Pace({ ratio }: { ratio: number | null }) {
  if (ratio == null) return <span className="muted">—</span>;
  if (ratio >= 100) return <Badge color="green" label={`No ritmo · ${p1(ratio)}`} />;
  if (ratio >= 85) return <Badge color="orange" label={`Ligeiro atraso · ${p1(ratio)}`} />;
  return <Badge color="red" label={`Atrasado · ${p1(ratio)}`} />;
}

function Progress({ pct }: { pct: number | null }) {
  const v = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="meter">
      <div className="meter-track">
        <div className="meter-bar" style={{ width: `${v}%`, background: (pct ?? 0) >= 100 ? '#2e7d32' : undefined }} />
      </div>
      <div className="muted small">{p1(pct)} do objetivo</div>
    </div>
  );
}

/** Objetivos de compra (Compras) ou de vendas (Vendas): por fornecedor, família/subfamília, marca/sub-marca e artigo */
export function Targets({ kind, individual, title, sub }: { kind: Kind; individual?: boolean; title?: string; sub?: string }) {
  const { can } = useAuth();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [edit, setEdit] = useState<any | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { data: all } = useQuery({ queryKey: ['targets', kind, year], queryFn: () => get<any[]>(BASE[kind] + qs({ year })) });
  const rows = individual ? all?.filter((r) => r.salespersonIds?.length) : all;
  const isP = kind === 'PURCHASE';
  const tot = (rows ?? []).filter((r) => r.measure === 'VALUE');
  const sum = (k: string) => tot.reduce((a, r) => a + Number(r[k] || 0), 0);
  return (
    <>
      <PageHead
        title={title ?? (isP ? '💶 Orçamento e objetivos de compra' : '🎯 Objetivos de vendas')}
        sub={
          sub ??
          (isP
            ? 'Orçamento de compras do ano: um objetivo global (sem filtros) é o orçamento da empresa e aparece no dashboard de compras. Defina objetivos por um ou mais fornecedores, famílias e subfamílias, marcas e sub-marcas, até ao artigo. Depois pode transportá-los para as vendas, com ou sem incremento.'
            : 'Orçamento de vendas: um objetivo global é o orçamento da empresa. Defina também objetivos por vendedor, fornecedor, família, marca ou artigo, ou transporte-os de um objetivo de compra.')
        }
      >
        <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {[thisYear - 2, thisYear - 1, thisYear, thisYear + 1].map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() =>
              setEdit({
                name: '',
                year,
                measure: 'VALUE',
                amount: '',
                split: 'LAST_YEAR',
                monthly: Array(12).fill(''),
                supplierIds: [],
                familyIds: [],
                brandIds: [],
                productIds: [],
                salespersonIds: [],
                notes: '',
                refs: {},
              })
            }
          >
            + Novo objetivo
          </button>
        )}
      </PageHead>
      {tot.length > 0 && (
        <KpiGrid>
          <Kpi label={`Objetivos ${year} (valor)`} value={sum('amount')} />
          <Kpi label="Realizado" value={sum('actual')} sub={p1(sum('amount') ? (sum('actual') / sum('amount')) * 100 : null) + ' do objetivo'} />
          <Kpi label="Devia estar feito até hoje" value={sum('expected')} tone={sum('actual') < sum('expected') * 0.85 ? 'warn' : undefined} />
          <Kpi label="Previsão de fecho do ano" value={sum('forecast')} tone={sum('forecast') >= sum('amount') ? 'good' : 'warn'} />
        </KpiGrid>
      )}
      <div className="card">
        <DataTable
          rows={rows}
          empty={`Sem objetivos de ${isP ? 'compra' : 'vendas'} para ${year}.`}
          exportTitle={`Objetivos de ${isP ? 'compra' : 'vendas'} ${year}`}
          onRow={(r) => setOpen(r.id)}
          columns={[
            { h: 'Objetivo', r: (r) => <strong>{r.name}</strong> },
            { h: 'Âmbito', r: (r) => <span className="small">{r.scope}</span> },
            { h: 'Objetivo', num: true, r: (r) => fmtOf(r.measure)(r.amount) },
            { h: 'Realizado', num: true, r: (r) => fmtOf(r.measure)(r.actual) },
            { h: 'Progresso', w: 170, r: (r) => <Progress pct={r.attainmentPct} /> },
            { h: 'Ritmo', r: (r) => <Pace ratio={r.paceRatio} /> },
            { h: 'Previsão do ano', num: true, r: (r) => fmtOf(r.measure)(r.forecast) },
            ...(isP
              ? [
                  {
                    h: 'Vendas',
                    r: (r: any) =>
                      r.salesTarget ? (
                        <Badge color="blue" label={`Transportado${Number(r.salesTarget.incrementPct) ? ` +${Number(r.salesTarget.incrementPct)}%` : ''}`} />
                      ) : (
                        <span className="muted small">—</span>
                      ),
                  },
                ]
              : [{ h: 'Origem', r: (r: any) => (r.sourceTargetId ? <Badge color="blue" label="Da compra" /> : <span className="muted small">—</span>) }]),
          ]}
        />
      </div>
      {open && <TargetView kind={kind} id={open} onClose={() => setOpen(null)} onEdit={(t) => (setOpen(null), setEdit(t))} />}
      {edit && <TargetForm kind={kind} initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function TargetView({ kind, id, onClose, onEdit }: { kind: Kind; id: string; onClose: () => void; onEdit: (t: any) => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [toSales, setToSales] = useState(false);
  const { data: t } = useQuery({ queryKey: ['target', kind, id], queryFn: () => get<any>(`${BASE[kind]}/${id}`) });
  if (!t) return null;
  const f = fmtOf(t.measure);
  const cf = t.measure === 'QTY' ? fmtQty : fmtEur0;
  const remove = () =>
    window.confirm(`Apagar o objetivo «${t.name}»?`) &&
    run(async () => {
      await del(`${BASE[kind]}/${id}`);
      qc.invalidateQueries({ queryKey: ['targets'] });
      onClose();
    }, 'Objetivo apagado');
  return (
    <Modal
      wide
      title={`🎯 ${t.name} · ${t.year}`}
      onClose={onClose}
      footer={
        can('MANAGER') && (
          <>
            <button className="btn danger" disabled={busy} onClick={remove}>
              Apagar
            </button>
            <div className="grow" />
            {kind === 'PURCHASE' && (
              <button className="btn" onClick={() => setToSales(true)}>
                {t.salesTarget ? '🔁 Atualizar objetivo de vendas' : '➡️ Transportar para vendas'}
              </button>
            )}
            <button className="btn primary" onClick={() => onEdit({ ...t, monthly: t.monthly })}>
              Editar
            </button>
          </>
        )
      }
    >
      <p className="muted">
        {t.scope} · {t.measure === 'QTY' ? 'quantidade' : 'valor sem IVA'}
        {t.source && (
          <>
            {' '}
            · criado a partir do objetivo de compra «{t.source.name}»{Number(t.incrementPct) ? ` com +${Number(t.incrementPct)}%` : ' sem incremento'}
          </>
        )}
        {t.salesTarget && (
          <>
            {' '}
            · transportado para vendas: «{t.salesTarget.name}» ({f(t.salesTarget.amount)})
          </>
        )}
      </p>
      <KpiGrid>
        <Kpi
          label="Objetivo"
          value={Number(t.amount)}
          fmt={cf}
          sub={t.growthVsLastYearPct != null ? `${t.growthVsLastYearPct >= 0 ? '+' : ''}${p1(t.growthVsLastYearPct)} face a ${t.year - 1}` : undefined}
        />
        <Kpi label="Realizado" value={t.actual} fmt={cf} sub={`${p1(t.attainmentPct)} do objetivo`} />
        <Kpi label="Devia estar feito até hoje" value={t.expected} fmt={cf} sub={<Pace ratio={t.paceRatio} />} />
        <Kpi label="Falta" value={Math.max(0, t.gap)} fmt={cf} tone={t.gap <= 0 ? 'good' : undefined} />
        <Kpi label="Previsão de fecho" value={t.forecast} fmt={cf} tone={t.forecast >= Number(t.amount) ? 'good' : 'warn'} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Mês a mês"
          sub={`Objetivo, realizado e ${t.year - 1}`}
          table={{
            rows: t.months,
            title: `${t.name} — mensal`,
            columns: [
              { h: 'Mês', r: (m: any) => m.label },
              { h: 'Objetivo', num: true, r: (m: any) => f(m.target) },
              { h: 'Realizado', num: true, r: (m: any) => f(m.actual) },
              { h: '%', num: true, r: (m: any) => p1(m.pct) },
              { h: String(t.year - 1), num: true, r: (m: any) => f(m.lastYear) },
              { h: 'Acumulado objetivo', num: true, r: (m: any) => f(m.cumTarget) },
              { h: 'Acumulado realizado', num: true, r: (m: any) => f(m.cumActual) },
            ],
          }}
        >
          <ColumnChart
            labels={MONTHS}
            fmt={cf}
            series={[
              { name: 'Objetivo', values: t.months.map((m: any) => m.target), color: '#c9d1a8' },
              { name: 'Realizado', values: t.months.map((m: any) => m.actual), color: C_CUR },
              { name: String(t.year - 1), values: t.months.map((m: any) => m.lastYear), color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard title="Acumulado" sub="Objetivo acumulado vs realizado acumulado">
          <LineChart
            labels={MONTHS}
            fmt={cf}
            series={[
              { name: 'Objetivo acumulado', values: t.months.map((m: any) => m.cumTarget), color: '#8a8f7a', dashed: true },
              { name: 'Realizado acumulado', values: t.months.map((m: any) => m.cumActual), color: C_CUR, area: true },
            ]}
          />
        </ChartCard>
      </ChartGrid>
      <h3 className="mt-s">Artigos que mais contribuem ({t.year})</h3>
      {t.products.length ? (
        <DataTable
          rows={t.products}
          exportTitle={`${t.name} — artigos`}
          columns={[
            { h: 'Código', r: (p: any) => p.code },
            { h: 'Artigo', r: (p: any) => p.description },
            { h: 'Quantidade', num: true, r: (p: any) => qty(p.qty) },
            { h: 'Valor', num: true, r: (p: any) => eur(p.value) },
            {
              h: '% do realizado',
              num: true,
              r: (p: any) => p1(t.measure === 'QTY' ? (t.actual ? (p.qty / t.actual) * 100 : null) : t.actual ? (p.value / t.actual) * 100 : null),
            },
          ]}
        />
      ) : (
        <Empty>Ainda sem {kind === 'PURCHASE' ? 'compras' : 'vendas'} neste âmbito.</Empty>
      )}
      {toSales && <ToSales target={t} onClose={() => setToSales(false)} />}
    </Modal>
  );
}

function ToSales({ target, onClose }: { target: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [inc, setInc] = useState(target.salesTarget ? String(Number(target.salesTarget.incrementPct)) : '0');
  const [name, setName] = useState('');
  const f = fmtOf(target.measure);
  const total = Number(target.amount) * (1 + (Number(inc.replace(',', '.')) || 0) / 100);
  return (
    <Modal
      title="➡️ Transportar objetivo para vendas"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !Number.isFinite(Number(inc.replace(',', '.')))}
          onClick={() =>
            run(
              async () => {
                const r = await post<any>(`${BASE.PURCHASE}/${target.id}/to-sales`, { incrementPct: String(Number(inc.replace(',', '.')) || 0), name: name.trim() || undefined });
                qc.invalidateQueries({ queryKey: ['targets'] });
                qc.invalidateQueries({ queryKey: ['target'] });
                onClose();
                return r;
              },
              (r: any) => (r?.updated ? `Objetivo de vendas atualizado: ${f(r.amount)}` : `Objetivo de vendas criado: ${f(r?.amount)} (em Vendas › Objetivos de vendas)`),
            )
          }
        >
          {target.salesTarget ? 'Atualizar' : 'Transportar'}
        </button>
      }
    >
      <p className="muted">
        O objetivo de vendas fica com o mesmo âmbito ({target.scope}) e a mesma repartição mensal. Pode aplicar um incremento (ex.: a margem ou o crescimento que quer nas vendas)
        ou deixar 0%.
      </p>
      <div className="form-grid">
        <Field label="Incremento (%)">
          <input inputMode="decimal" value={inc} onChange={(e) => setInc(e.target.value)} />
        </Field>
        <Field label="Nome do objetivo de vendas (opcional)">
          <input value={name} placeholder={target.salesTarget ? 'Automático (indica o incremento)' : `${target.name} (vendas)`} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <div className="alert info mt-s">
        Compra: <strong>{f(target.amount)}</strong> → Vendas: <strong>{f(total)}</strong>
        {target.salesTarget && <> · já existe um objetivo de vendas ligado e vai ser atualizado</>}
      </div>
    </Modal>
  );
}

export function Chips({ items, onRemove }: { items: Array<{ id: string; label: string }>; onRemove: (id: string) => void }) {
  if (!items.length) return <span className="muted small">Todos</span>;
  return (
    <div className="chips">
      {items.map((i) => (
        <span key={i.id} className="chip">
          {i.label}
          <button type="button" onClick={() => onRemove(i.id)} aria-label="Retirar">
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

function TargetForm({ kind, initial, onClose }: { kind: Kind; initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [t, setT] = useState<any>({ ...initial, monthly: (initial.monthly ?? Array(12).fill('')).map((v: any) => (v === '' ? '' : String(Number(v)))) });
  const [sup, setSup] = useState<Array<{ id: string; label: string }>>((initial.refs?.suppliers ?? []).map((s: any) => ({ id: s.id, label: s.name })));
  const [prods, setProds] = useState<Array<{ id: string; label: string }>>((initial.refs?.products ?? []).map((p: any) => ({ id: p.id, label: `${p.code} · ${p.description}` })));
  const [fam, setFam] = useState('');
  const [sps, setSps] = useState<string[]>(initial.salespersonIds ?? []);
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get<any[]>('/salespeople'), enabled: kind === 'SALES' });
  const { data: families = [] } = useFamilies();
  const { data: brands = [] } = useQuery({ queryKey: ['/brands'], queryFn: () => get<any[]>('/brands') });
  const set = (k: string, v: any) => setT((o: any) => ({ ...o, [k]: v }));
  // marcas com as sub-marcas indentadas por baixo
  const brandTree = useMemo(() => {
    const out: Array<{ id: string; name: string; level: number }> = [];
    const add = (parent: string | null, level: number) =>
      brands
        .filter((b) => (b.parentId ?? null) === parent)
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((b) => {
          out.push({ id: b.id, name: b.name, level });
          if (level < 5) add(b.id, level + 1);
        });
    add(null, 0);
    return out;
  }, [brands]);
  const famLabel = (id: string) =>
    families
      .find((f) => f.id === id)
      ?.path.split(' > ')
      .join(' › ') ?? '…';
  const brandLabel = (id: string) => {
    const b = brands.find((x) => x.id === id);
    const p = b?.parentId && brands.find((x) => x.id === b.parentId);
    return b ? (p ? `${p.name} › ${b.name}` : b.name) : '…';
  };
  const manual = t.split === 'MANUAL';
  const manualSum = t.monthly.reduce((a: number, v: string) => a + (Number(String(v).replace(',', '.')) || 0), 0);
  const save = () =>
    run(async () => {
      const body = {
        name: t.name,
        year: Number(t.year),
        measure: t.measure,
        split: t.split,
        amount: manual ? manualSum.toFixed(2) : String(Number(String(t.amount).replace(',', '.')) || 0),
        monthly: manual ? t.monthly.map((v: string) => String(Number(String(v).replace(',', '.')) || 0)) : undefined,
        supplierIds: sup.map((s) => s.id),
        familyIds: t.familyIds,
        brandIds: t.brandIds,
        productIds: prods.map((p) => p.id),
        ...(kind === 'SALES' ? { salespersonIds: sps } : {}),
        notes: t.notes,
      };
      if (t.id) await put(`${BASE[kind]}/${t.id}`, body);
      else await post(BASE[kind], body);
      qc.invalidateQueries({ queryKey: ['targets'] });
      qc.invalidateQueries({ queryKey: ['target'] });
      onClose();
    }, 'Objetivo guardado');
  return (
    <Modal
      wide
      title={t.id ? `Editar objetivo` : kind === 'PURCHASE' ? 'Novo objetivo de compra' : 'Novo objetivo de vendas'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !t.name.trim()} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Nome">
          <input value={t.name} placeholder="ex.: Vinhos tintos Mateus 2027" onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Ano">
          <input type="number" value={t.year} onChange={(e) => set('year', e.target.value)} />
        </Field>
        <Field label="Medida">
          <select value={t.measure} onChange={(e) => set('measure', e.target.value)}>
            <option value="VALUE">Valor (€ sem IVA)</option>
            <option value="QTY">Quantidade (unidades)</option>
          </select>
        </Field>
        <Field label="Repartição pelos meses">
          <select value={t.split} onChange={(e) => set('split', e.target.value)}>
            {SPLITS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {!manual && (
          <Field label={t.measure === 'QTY' ? 'Objetivo anual (unidades)' : 'Objetivo anual (€)'}>
            <input inputMode="decimal" value={t.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
        )}
      </div>
      {manual && (
        <>
          <div className="month-grid mt-s">
            {MONTHS.map((m, i) => (
              <Field key={m} label={m}>
                <input
                  inputMode="decimal"
                  value={t.monthly[i]}
                  onChange={(e) =>
                    set(
                      'monthly',
                      t.monthly.map((v: string, j: number) => (j === i ? e.target.value : v)),
                    )
                  }
                />
              </Field>
            ))}
          </div>
          <p className="muted small">Total anual: {fmtOf(t.measure)(manualSum)}</p>
        </>
      )}
      <h3 className="mt-s">Âmbito</h3>
      <p className="muted small">
        Os critérios combinam-se (ex.: Família Vinhos › Tintos + Marca Mateus). Uma família inclui as subfamílias e uma marca inclui as sub-marcas. Sem critérios, conta tudo.
      </p>
      <div className="target-scope">
        {kind === 'SALES' && (
          <Field label="Vendedores (objetivo individual)">
            <select value="" onChange={(e) => e.target.value && !sps.includes(e.target.value) && setSps([...sps, e.target.value])}>
              <option value="">Adicionar vendedor…</option>
              {salespeople.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Chips items={sps.map((id) => ({ id, label: salespeople.find((s: any) => s.id === id)?.name ?? '…' }))} onRemove={(id) => setSps(sps.filter((x) => x !== id))} />
          </Field>
        )}
        <Field label="Fornecedores">
          <SupplierPicker
            value={null}
            placeholder="Adicionar fornecedor…"
            onChange={(s: SupplierRef | null) => s && !sup.some((x) => x.id === s.id) && setSup([...sup, { id: s.id, label: s.name }])}
          />
          <Chips items={sup} onRemove={(id) => setSup(sup.filter((x) => x.id !== id))} />
        </Field>
        <Field label="Famílias / subfamílias">
          <FamilySelect
            value={fam}
            empty="Adicionar família…"
            showPath={false}
            onChange={(v) => {
              setFam('');
              if (v && !t.familyIds.includes(v)) set('familyIds', [...t.familyIds, v]);
            }}
          />
          <Chips
            items={t.familyIds.map((id: string) => ({ id, label: famLabel(id) }))}
            onRemove={(id) =>
              set(
                'familyIds',
                t.familyIds.filter((x: string) => x !== id),
              )
            }
          />
        </Field>
        <Field label="Marcas / sub-marcas">
          <select value="" onChange={(e) => e.target.value && !t.brandIds.includes(e.target.value) && set('brandIds', [...t.brandIds, e.target.value])}>
            <option value="">Adicionar marca…</option>
            {brandTree.map((b) => (
              <option key={b.id} value={b.id}>
                {'\u00a0\u00a0\u00a0'.repeat(b.level)}
                {b.level ? '└ ' : ''}
                {b.name}
              </option>
            ))}
          </select>
          <Chips
            items={t.brandIds.map((id: string) => ({ id, label: brandLabel(id) }))}
            onRemove={(id) =>
              set(
                'brandIds',
                t.brandIds.filter((x: string) => x !== id),
              )
            }
          />
        </Field>
        <Field label="Artigos">
          <ProductPicker
            value={null}
            placeholder="Adicionar artigo…"
            onChange={(p: ProductRef | null) => p && !prods.some((x) => x.id === p.id) && setProds([...prods, { id: p.id, label: `${p.code} · ${p.description}` }])}
          />
          <Chips items={prods} onRemove={(id) => setProds(prods.filter((x) => x.id !== id))} />
        </Field>
      </div>
      <Field label="Notas">
        <textarea rows={2} value={t.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </Modal>
  );
}
