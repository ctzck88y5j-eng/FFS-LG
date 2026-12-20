import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, openFile, post, put, qs } from '../lib/api';
import { dmy, eur } from '../lib/format';
import { Badge, DataTable, Field, Modal, ProductPicker, type ProductRef, useAction } from '../components/ui';
import { FamilySelect, useFamilies } from '../components/families';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const STATUS: Record<string, [string, string]> = {
  OPEN: ['Em curso', 'orange'],
  CLOSED: ['Fechado · a pagar', 'blue'],
  PAID: ['Pago', 'green'],
};
const pct = (v: number) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%`;

/** Comissões de vendas: só depois do recebimento */
export function Commissions() {
  const [view, setView] = useState<'mapa' | 'planos'>('mapa');
  return (
    <>
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <button className={`btn${view === 'mapa' ? ' primary' : ''}`} onClick={() => setView('mapa')}>
          📊 Mapa de comissões
        </button>
        <button className={`btn${view === 'planos' ? ' primary' : ''}`} onClick={() => setView('planos')}>
          📐 Planos de comissões
        </button>
      </div>
      {view === 'mapa' ? <Statement /> : <Plans />}
    </>
  );
}

function Statement() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const prev = new Date();
  prev.setDate(0);
  const [year, setYear] = useState(prev.getFullYear());
  const [month, setMonth] = useState(prev.getMonth() + 1);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['commissions', year, month], queryFn: () => get<any>('/commissions/statement' + qs({ year, month })) });
  const { data: months = [] } = useQuery({ queryKey: ['commission-months'], queryFn: () => get<any[]>('/commissions/months') });
  const refresh = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('commission') });
  const closeMonth = () =>
    run(async () => {
      await post('/commissions/close', { year, month });
      refresh();
    }, 'Mês fechado: as comissões entram no próximo processamento salarial');
  const reopen = () =>
    window.confirm('Reabrir o mês? O mapa volta a ser calculado com os recebimentos atuais.') &&
    run(async () => {
      await post('/commissions/reopen', { year, month });
      refresh();
    }, 'Mês reaberto');
  const people: any[] = data?.people ?? [];
  const closed = people.some((p) => p.status !== 'OPEN');
  const years = [prev.getFullYear() - 1, prev.getFullYear(), new Date().getFullYear()].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <>
      <div className="card">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Mês dos recebimentos">
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ano">
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </Field>
          <div className="grow" />
          {data?.open && (
            <button className="btn primary" disabled={busy} onClick={closeMonth} title="Congela o mapa do mês; o processamento salarial passa a incluir estas comissões">
              🔒 Fechar mês
            </button>
          )}
          {closed && (
            <button className="btn" disabled={busy} onClick={reopen}>
              Reabrir mês
            </button>
          )}
          <button className="btn" onClick={() => run(() => openFile(`/commissions/statement.csv?year=${year}&month=${month}`, `comissoes_${year}_${month}.csv`))}>
            ⤓ Detalhe (CSV)
          </button>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          A comissão só nasce quando a fatura é <strong>recebida</strong> (recibo ou venda a pronto), na proporção do valor recebido. As notas de crédito usadas nos recibos
          descontam e um recibo anulado depois de comissionado é estornado no mês seguinte.
        </p>
      </div>

      {data && (
        <div className="kpi-grid mt">
          <div className="kpi">
            <div className="label">Recebido de vendas</div>
            <div className="value">{eur(data.totals.received)}</div>
            <div className="delta">com IVA, {data.label}</div>
          </div>
          <div className="kpi">
            <div className="label">Comissões</div>
            <div className="value">{eur(data.totals.commission)}</div>
            <div className="delta">antes dos aceleradores</div>
          </div>
          <div className="kpi">
            <div className="label">Estornos</div>
            <div className="value">{eur(data.totals.clawback)}</div>
          </div>
          <div className="kpi">
            <div className="label">Total a pagar</div>
            <div className="value">{eur(data.totals.total)}</div>
            <div className="delta">{closed ? 'mês fechado' : 'em curso (ainda pode mudar)'}</div>
          </div>
        </div>
      )}

      <DataTable
        exportTitle={`Comissões ${data?.label ?? ''}`}
        rows={data ? people : undefined}
        empty="Sem vendedores. Na ficha do colaborador, escreva «Vendedor» na função."
        onRow={(p) => setOpen(open === p.salespersonId ? null : p.salespersonId)}
        columns={[
          {
            h: 'Vendedor',
            r: (p) => (
              <>
                <strong>{p.name}</strong> <span className="muted small">{p.code}</span>
                {p.warnings.map((w: string) => (
                  <div key={w} className="small" style={{ color: '#a24e00' }}>
                    ⚠ {w}
                  </div>
                ))}
              </>
            ),
          },
          { h: 'Plano', r: (p) => p.planName || <span className="muted">—</span> },
          { h: 'Recebido', num: true, r: (p) => eur(p.received) },
          { h: 'Base', num: true, r: (p) => eur(p.base) },
          { h: 'Comissão', num: true, r: (p) => eur(p.commission) },
          { h: 'Objetivo', num: true, r: (p) => (Number(p.target) ? eur(p.target) : '—') },
          {
            h: 'Cumprimento',
            num: true,
            r: (p) => (Number(p.target) ? <span style={{ color: p.attainmentPct >= 100 ? 'var(--green)' : undefined }}>{pct(p.attainmentPct)}</span> : '—'),
          },
          { h: 'Acelerador', num: true, r: (p) => (p.multiplier !== 100 ? <Badge color="green" label={`×${(p.multiplier / 100).toLocaleString('pt-PT')}`} /> : '—') },
          { h: 'Estornos', num: true, r: (p) => (Number(p.clawback) ? eur(p.clawback) : '—') },
          { h: 'Total', num: true, r: (p) => <strong>{eur(p.total)}</strong> },
          { h: 'Estado', r: (p) => <Badge color={STATUS[p.status]?.[1]} label={STATUS[p.status]?.[0]} /> },
          { h: '', r: (p) => <span className="muted small">{p.lines.length ? (open === p.salespersonId ? '▲' : `▼ ${p.lines.length}`) : ''}</span> },
        ]}
      />

      {people
        .filter((p) => p.salespersonId === open)
        .map((p) => (
          <div key={p.salespersonId} className="card mt">
            <h3 style={{ marginTop: 0 }}>
              {p.name} · {data.label}
            </h3>
            <DataTable
              exportTitle={`Comissões ${p.name} ${data.label}`}
              rows={p.lines}
              empty="Sem recebimentos neste mês"
              rowClass={(l: any) => (l.kind === 'CLAWBACK' ? 'muted' : '')}
              columns={[
                { h: 'Recebido em', r: (l: any) => dmy(l.date) },
                { h: 'Cliente', r: (l: any) => l.customerName },
                { h: 'Fatura', r: (l: any) => l.documentNumber },
                { h: 'Recibo', r: (l: any) => l.receiptNumber },
                { h: 'Recebido', num: true, r: (l: any) => eur(l.received) },
                { h: 'Base', num: true, r: (l: any) => eur(l.base) },
                { h: 'Taxa', num: true, r: (l: any) => pct(Number(l.rate)) },
                { h: 'Atraso', num: true, r: (l: any) => (l.daysLate ? `${l.daysLate} d` : '—') },
                { h: 'Fator', num: true, r: (l: any) => (Number(l.factorPct) !== 100 ? pct(Number(l.factorPct)) : '—') },
                { h: 'Comissão', num: true, r: (l: any) => <strong>{eur(l.commission)}</strong> },
                {
                  h: 'Notas',
                  r: (l: any) => (
                    <span className="small muted">
                      {l.kind === 'CLAWBACK' ? '↩ ' : ''}
                      {l.notes}
                    </span>
                  ),
                },
              ]}
            />
            {Number(p.target) > 0 && (
              <div className="muted small mt">
                Objetivo {eur(p.target)} · cumprimento {pct(p.attainmentPct)} · acelerador ×{(p.multiplier / 100).toLocaleString('pt-PT')} aplicado às comissões do mês (
                {eur(p.commission)} → {eur((Number(p.commission) * p.multiplier) / 100)})
              </div>
            )}
          </div>
        ))}

      {months.length > 0 && (
        <>
          <h3 className="mt">Meses fechados</h3>
          <DataTable
            noExport
            rows={months}
            onRow={(m: any) => (setYear(m.year), setMonth(m.month))}
            columns={[
              { h: 'Mês', r: (m: any) => `${MONTHS[m.month - 1]} ${m.year}` },
              { h: 'Vendedores', num: true, r: (m: any) => m.people },
              { h: 'Total', num: true, r: (m: any) => eur(m.total) },
              {
                h: 'Estado',
                r: (m: any) =>
                  m.paid ? (
                    <Badge color="green" label="Pago" />
                  ) : m.in_payroll ? (
                    <Badge color="blue" label="No processamento salarial" />
                  ) : (
                    <Badge color="orange" label="A pagar" />
                  ),
              },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── planos ─────────────

type Plan = {
  id?: string;
  name: string;
  basis: 'NET' | 'MARGIN';
  rate: string;
  notes: string;
  active: boolean;
  rules: {
    categoryRates: Array<{ kind: 'family' | 'brand' | 'product'; id: string; label?: string; rate: string }>;
    tiers: Array<{ fromPct: number; multiplier: number }>;
    late: Array<{ afterDays: number; factorPct: number }>;
    newCustomerBonusPct: string;
    newCustomerMonths: number;
    minMarginPct: string | null;
  };
};
const blankPlan = (): Plan => ({
  name: '',
  basis: 'NET',
  rate: '3',
  notes: '',
  active: true,
  rules: {
    categoryRates: [],
    tiers: [
      { fromPct: 0, multiplier: 100 },
      { fromPct: 100, multiplier: 125 },
      { fromPct: 120, multiplier: 150 },
    ],
    late: [
      { afterDays: 30, factorPct: 75 },
      { afterDays: 90, factorPct: 50 },
      { afterDays: 180, factorPct: 0 },
    ],
    newCustomerBonusPct: '1',
    newCustomerMonths: 12,
    minMarginPct: '10',
  },
});

function Plans() {
  const { data } = useQuery({ queryKey: ['commission-plans'], queryFn: () => get<any[]>('/commissions/plans') });
  const [edit, setEdit] = useState<Plan | null>(null);
  return (
    <>
      <div className="alert info" style={{ marginBottom: 12 }}>
        Cada vendedor tem o seu plano (na ficha do colaborador). O plano define a taxa base sobre o valor recebido (s/ IVA) ou sobre a margem, taxas próprias por família, marca ou
        artigo, bónus para clientes novos, margem mínima, redução quando o cliente paga tarde e aceleradores quando o vendedor ultrapassa o objetivo.
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn primary" onClick={() => setEdit(blankPlan())}>
          + Novo plano
        </button>
      </div>
      <DataTable
        rows={data}
        empty="Ainda não há planos de comissões"
        onRow={(p: any) => setEdit({ ...blankPlan(), ...p, rules: { ...blankPlan().rules, ...p.rules } })}
        columns={[
          { h: 'Plano', r: (p: any) => <strong>{p.name}</strong> },
          { h: 'Base', r: (p: any) => (p.basis === 'MARGIN' ? 'Margem bruta' : 'Vendas s/ IVA') },
          { h: 'Taxa base', num: true, r: (p: any) => pct(Number(p.rate)) },
          { h: 'Taxas especiais', num: true, r: (p: any) => p.rules?.categoryRates?.length ?? 0 },
          {
            h: 'Aceleradores',
            r: (p: any) =>
              (p.rules?.tiers ?? [])
                .filter((t: any) => t.multiplier !== 100)
                .map((t: any) => `≥${t.fromPct}% ×${t.multiplier / 100}`)
                .join(' · ') || '—',
          },
          { h: 'Vendedores', num: true, r: (p: any) => p.people },
          { h: '', r: (p: any) => (p.active ? null : <Badge label="Inativo" />) },
        ]}
      />
      {edit && <PlanForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function PlanForm({ initial, onClose }: { initial: Plan; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [p, setP] = useState<Plan>(initial);
  const [kind, setKind] = useState<'family' | 'brand' | 'product'>('family');
  const [pick, setPick] = useState<{ id: string; label: string } | null>(null);
  const { data: fams = [] } = useFamilies();
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => get<any[]>('/brands') });
  const r = p.rules;
  const setR = (patch: Partial<Plan['rules']>) => setP({ ...p, rules: { ...r, ...patch } });
  const save = () =>
    run(async () => {
      const body = { ...p, rules: { ...r, minMarginPct: r.minMarginPct === '' ? null : r.minMarginPct } };
      delete (body as any).id;
      for (const k of ['companyId', 'createdAt', 'people']) delete (body as any)[k];
      if (p.id) await put(`/commissions/plans/${p.id}`, body);
      else await post('/commissions/plans', body);
      qc.invalidateQueries({ queryKey: ['commission-plans'] });
      qc.invalidateQueries({ queryKey: ['commissions'] });
      onClose();
    }, 'Plano guardado');
  const remove = () =>
    window.confirm('Apagar este plano?') &&
    run(async () => {
      await del(`/commissions/plans/${p.id}`);
      qc.invalidateQueries({ queryKey: ['commission-plans'] });
      onClose();
    }, 'Plano apagado');
  const kindLabel = { family: 'Família', brand: 'Marca', product: 'Artigo' };
  return (
    <Modal
      wide
      title={p.id ? p.name : 'Novo plano de comissões'}
      onClose={onClose}
      footer={
        <>
          {p.id && (
            <button className="btn danger" disabled={busy} onClick={remove} style={{ marginRight: 'auto' }}>
              Apagar
            </button>
          )}
          <button className="btn primary" disabled={busy || !p.name} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Nome do plano" className="span-2">
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} placeholder="ex.: Comercial Horeca" />
        </Field>
        <Field label="Comissão sobre">
          <select value={p.basis} onChange={(e) => setP({ ...p, basis: e.target.value as Plan['basis'] })}>
            <option value="NET">Vendas recebidas s/ IVA</option>
            <option value="MARGIN">Margem bruta recebida</option>
          </select>
        </Field>
        <Field label="Taxa base %">
          <input inputMode="decimal" value={p.rate} onChange={(e) => setP({ ...p, rate: e.target.value.replace(',', '.') })} />
        </Field>
        <Field label="Margem mínima % (abaixo não comissiona)">
          <input inputMode="decimal" value={r.minMarginPct ?? ''} onChange={(e) => setR({ minMarginPct: e.target.value.replace(',', '.') })} placeholder="sem mínimo" />
        </Field>
        <Field label="Bónus cliente novo (+ pontos %)">
          <input inputMode="decimal" value={r.newCustomerBonusPct} onChange={(e) => setR({ newCustomerBonusPct: e.target.value.replace(',', '.') })} />
        </Field>
        <Field label="Cliente novo durante (meses)">
          <input type="number" min={1} max={36} value={r.newCustomerMonths} onChange={(e) => setR({ newCustomerMonths: Number(e.target.value) || 12 })} />
        </Field>
        <label className="field check">
          <input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Ativo
        </label>
      </div>

      <h3 className="mt">Taxas especiais</h3>
      <p className="muted small">Prevalece a mais específica: artigo › marca › família (a taxa de uma família vale para as subfamílias).</p>
      {r.categoryRates.length > 0 && (
        <table className="mt">
          <tbody>
            {r.categoryRates.map((c, i) => (
              <tr key={c.kind + c.id}>
                <td style={{ width: 90 }}>{kindLabel[c.kind]}</td>
                <td>{c.label}</td>
                <td style={{ width: 110 }}>
                  <input
                    className="right"
                    inputMode="decimal"
                    aria-label="Taxa %"
                    value={c.rate}
                    onChange={(e) => setR({ categoryRates: r.categoryRates.map((x, j) => (j === i ? { ...x, rate: e.target.value.replace(',', '.') } : x)) })}
                  />
                </td>
                <td style={{ width: 40 }}>%</td>
                <td style={{ width: 40 }}>
                  <button className="btn small" aria-label="Retirar" onClick={() => setR({ categoryRates: r.categoryRates.filter((_, j) => j !== i) })}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row mt" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="Tipo">
          <select value={kind} onChange={(e) => (setKind(e.target.value as any), setPick(null))}>
            <option value="family">Família</option>
            <option value="brand">Marca</option>
            <option value="product">Artigo</option>
          </select>
        </Field>
        <div style={{ minWidth: 260 }} className="grow">
          {kind === 'family' && (
            <Field label="Família">
              <FamilySelect value={pick?.id ?? ''} empty="— escolha —" onChange={(id) => setPick(id ? { id, label: fams.find((f) => f.id === id)?.path ?? '' } : null)} />
            </Field>
          )}
          {kind === 'brand' && (
            <Field label="Marca">
              <select
                value={pick?.id ?? ''}
                onChange={(e) => setPick(e.target.value ? { id: e.target.value, label: brands.find((b) => b.id === e.target.value)?.name ?? '' } : null)}
              >
                <option value="">— escolha —</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === 'product' && (
            <Field label="Artigo">
              <ProductPicker value={null} onChange={(x: ProductRef | null) => setPick(x ? { id: x.id, label: `${x.code} · ${x.description}` } : null)} />
            </Field>
          )}
        </div>
        <button
          className="btn"
          disabled={!pick || r.categoryRates.some((c) => c.kind === kind && c.id === pick.id)}
          onClick={() => {
            setR({ categoryRates: [...r.categoryRates, { kind, id: pick!.id, label: pick!.label, rate: p.rate }] });
            setPick(null);
          }}
        >
          + Acrescentar
        </button>
      </div>

      <div className="grid mt" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div>
          <h3>Aceleradores (objetivo mensal)</h3>
          <p className="muted small">Multiplica as comissões do mês conforme o cumprimento do objetivo do vendedor (vendas recebidas s/ IVA).</p>
          <RuleRows
            rows={r.tiers.map((t) => [t.fromPct, t.multiplier])}
            a="A partir de (% do objetivo)"
            b="Multiplicador (%)"
            onChange={(rows) => setR({ tiers: rows.map(([fromPct, multiplier]) => ({ fromPct, multiplier })) })}
            blank={[100, 125]}
          />
        </div>
        <div>
          <h3>Recebimento tardio</h3>
          <p className="muted small">Reduz a comissão quando o cliente paga depois do vencimento (incentiva a cobrança).</p>
          <RuleRows
            rows={r.late.map((t) => [t.afterDays, t.factorPct])}
            a="Mais de (dias de atraso)"
            b="Paga (% da comissão)"
            onChange={(rows) => setR({ late: rows.map(([afterDays, factorPct]) => ({ afterDays, factorPct })) })}
            blank={[60, 50]}
          />
        </div>
      </div>
      <Field label="Notas" className="mt">
        <textarea value={p.notes} onChange={(e) => setP({ ...p, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

function RuleRows({
  rows,
  a,
  b,
  onChange,
  blank,
}: {
  rows: Array<[number, number]>;
  a: string;
  b: string;
  onChange: (r: Array<[number, number]>) => void;
  blank: [number, number];
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>{a}</th>
          <th>{b}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map(([x, y], i) => (
          <Fragment key={i}>
            <tr>
              <td>
                <input type="number" min={0} aria-label={a} value={x} onChange={(e) => onChange(rows.map((r, j) => (j === i ? [Number(e.target.value), r[1]] : r)))} />
              </td>
              <td>
                <input type="number" min={0} aria-label={b} value={y} onChange={(e) => onChange(rows.map((r, j) => (j === i ? [r[0], Number(e.target.value)] : r)))} />
              </td>
              <td>
                <button className="btn small" aria-label="Retirar" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                  ×
                </button>
              </td>
            </tr>
          </Fragment>
        ))}
        <tr>
          <td colSpan={3}>
            <button className="btn small" onClick={() => onChange([...rows, blank])}>
              + Linha
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
