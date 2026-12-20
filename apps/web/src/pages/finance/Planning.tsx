import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur } from '../../lib/format';
import { BarList, C_BAD, C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { FamilySelect, useFamilies } from '../../components/families';
import { DataTable, Field, Loading, Modal, SupplierPicker, type SupplierRef, useAction } from '../../components/ui';
import { DEPARTMENTS } from '../hr-roles';
import { Change, FinHead, KeyTable, Money, MONTHS, n, Note, pctTxt, thisYear, useFin, usePeriod } from './common';

const num = (v: string) => n(String(v).replace(/\s/g, '').replace(',', '.'));

// ───────────── Orçamentos (anual e mensal) ─────────────

export function Budgets() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data: list } = useFin<any[]>('/finance/budgets');
  const [id, setId] = useState<string | null>(null);
  const [gen, setGen] = useState<any>(null);
  const [grid, setGrid] = useState<any>(null);
  const { data: rep } = useFin(`/finance/budgets/${id}`, {}, !!id);
  useEffect(() => {
    if (!id && list?.length) setId(list[0].id);
  }, [list, id]);
  useEffect(() => {
    if (rep && rep.id === id)
      setGrid({
        name: rep.name,
        year: rep.year,
        notes: rep.notes,
        lines: Object.fromEntries(
          rep.accounts.map(([a]: [string]) => [a, (rep.rows.find((r: any) => r.account === a)?.budget ?? Array(12).fill(0)).map((v: number) => (v ? String(v) : ''))]),
        ),
      });
  }, [rep, id]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  const accounts: Array<[string, string, string]> = rep?.accounts ?? [];
  const sumRow = (a: string) => (grid?.lines[a] ?? []).reduce((x: number, v: string) => x + num(v), 0);
  const monthResult = (i: number) => accounts.reduce((x, [a, , t]) => x + (t === 'R' ? 1 : -1) * num(grid?.lines[a]?.[i] ?? ''), 0);
  return (
    <>
      <FinHead title="📋 Orçamentos" sub="Orçamento anual por rubrica, distribuído mês a mês. Pode criá-lo a partir do real do ano anterior com uma taxa de crescimento.">
        {list && list.length > 0 && (
          <select value={id ?? ''} onChange={(e) => setId(e.target.value)} aria-label="Orçamento">
            {list.map((b) => (
              <option key={b.id} value={b.id}>
                {b.year} · {b.name}
              </option>
            ))}
          </select>
        )}
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setGen({ year: thisYear() + 1, name: `Orçamento ${thisYear() + 1}`, revenueGrowth: '5', costGrowth: '3' })}>
            + Novo orçamento
          </button>
        )}
      </FinHead>
      {list && !list.length && <Note>Ainda não há orçamentos. Crie o primeiro a partir do real do ano anterior.</Note>}
      {grid && rep && (
        <section className="card">
          <div className="form-grid" style={{ marginBottom: 8 }}>
            <Field label="Nome">
              <input value={grid.name} onChange={(e) => setGrid({ ...grid, name: e.target.value })} disabled={!can('MANAGER')} />
            </Field>
            <Field label="Ano">
              <input type="number" value={grid.year} onChange={(e) => setGrid({ ...grid, year: Number(e.target.value) })} disabled={!can('MANAGER')} />
            </Field>
            <Field label="Notas" className="span-2">
              <input value={grid.notes} onChange={(e) => setGrid({ ...grid, notes: e.target.value })} disabled={!can('MANAGER')} />
            </Field>
          </div>
          <div className="table-wrap">
            <table className="compact">
              <thead>
                <tr>
                  <th>Rubrica</th>
                  {MONTHS.map((m) => (
                    <th key={m} className="num">
                      {m}
                    </th>
                  ))}
                  <th className="num">Ano</th>
                  <th className="num">Real {grid.year - 1}</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map(([a, name, t]) => {
                  const last = (rep.rows.find((r: any) => r.account === a)?.lastYear ?? []).reduce((x: number, v: number) => x + v, 0);
                  return (
                    <tr key={a}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span className="muted">{a}</span> {name} <span className="muted small">{t === 'R' ? '(rend.)' : ''}</span>
                      </td>
                      {Array.from({ length: 12 }, (_, i) => (
                        <td key={i} className="num">
                          <input
                            className="num"
                            style={{ width: 82 }}
                            value={grid.lines[a]?.[i] ?? ''}
                            disabled={!can('MANAGER')}
                            onChange={(e) =>
                              setGrid({
                                ...grid,
                                lines: { ...grid.lines, [a]: (grid.lines[a] ?? Array(12).fill('')).map((v: string, j: number) => (j === i ? e.target.value : v)) },
                              })
                            }
                          />
                        </td>
                      ))}
                      <td className="num">
                        <strong>{eur(sumRow(a))}</strong>
                      </td>
                      <td className="num muted">{eur(last)}</td>
                    </tr>
                  );
                })}
                <tr className="strong">
                  <td>
                    <strong>Resultado orçamentado</strong>
                  </td>
                  {Array.from({ length: 12 }, (_, i) => (
                    <td key={i} className="num">
                      <Money v={monthResult(i)} strong />
                    </td>
                  ))}
                  <td className="num">
                    <Money v={Array.from({ length: 12 }, (_, i) => monthResult(i)).reduce((x, y) => x + y, 0)} strong />
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          {can('MANAGER') && (
            <div className="row" style={{ marginTop: 12, gap: 8 }}>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const lines = Object.entries(grid.lines as Record<string, string[]>)
                      .filter(([, m]) => m.some((v) => num(v)))
                      .map(([account, m]) => ({ account, monthly: m.map((v) => String(num(v))) }));
                    await put(`/finance/budgets/${id}`, { year: grid.year, name: grid.name, notes: grid.notes, lines });
                    refresh();
                  }, 'Orçamento gravado')
                }
              >
                Gravar
              </button>
              <button
                className="btn danger"
                disabled={busy}
                onClick={() =>
                  confirm('Apagar este orçamento?') &&
                  run(async () => {
                    await del(`/finance/budgets/${id}`);
                    setId(null);
                    setGrid(null);
                    refresh();
                  }, 'Orçamento apagado')
                }
              >
                Apagar
              </button>
            </div>
          )}
        </section>
      )}
      {id && !rep && <Loading />}
      {gen && (
        <Modal
          title="Novo orçamento"
          onClose={() => setGen(null)}
          footer={
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const b = await post('/finance/budgets', { year: Number(gen.year), name: gen.name, lines: [] });
                    setGen(null);
                    refresh();
                    setId(b.id);
                  }, 'Orçamento criado')
                }
              >
                Criar em branco
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const b = await post('/finance/budgets/from-actual', {
                      year: Number(gen.year),
                      name: gen.name,
                      revenueGrowth: String(num(gen.revenueGrowth)),
                      costGrowth: String(num(gen.costGrowth)),
                    });
                    setGen(null);
                    refresh();
                    setId(b.id);
                  }, 'Orçamento criado a partir do real')
                }
              >
                Criar a partir do real de {Number(gen.year) - 1}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Ano">
              <input type="number" value={gen.year} onChange={(e) => setGen({ ...gen, year: e.target.value })} />
            </Field>
            <Field label="Nome" className="span-2">
              <input value={gen.name} onChange={(e) => setGen({ ...gen, name: e.target.value })} />
            </Field>
            <Field label="Crescimento dos rendimentos (%)">
              <input value={gen.revenueGrowth} onChange={(e) => setGen({ ...gen, revenueGrowth: e.target.value })} />
            </Field>
            <Field label="Crescimento dos gastos (%)">
              <input value={gen.costGrowth} onChange={(e) => setGen({ ...gen, costGrowth: e.target.value })} />
            </Field>
          </div>
          <div className="muted small">O real de cada mês do ano anterior é multiplicado pelo crescimento; mantém a sazonalidade.</div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Real vs. orçamentado e previsão ─────────────

export function BudgetControl() {
  const [sp, setSp] = useSearchParams();
  const { data: list } = useFin<any[]>('/finance/budgets');
  const id = sp.get('id') || list?.find((b) => b.year === thisYear())?.id || list?.[0]?.id;
  const { data: r } = useFin(`/finance/budgets/${id}`, {}, !!id);
  const [acc, setAcc] = useState<string>('RES');
  if (list && !list.length) return <Note>Ainda não há orçamentos. Crie um em Orçamentos.</Note>;
  if (!r) return <Loading />;
  const row = r.rows.find((x: any) => x.account === acc);
  const bud = row ? row.budget : r.result.budget;
  const act = row ? row.actual : r.result.actual;
  const closed = r.closedMonths;
  return (
    <>
      <FinHead
        title="🎯 Real vs. orçamentado"
        sub={`${r.name} — meses fechados: ${closed}. A previsão de fecho junta o real dos meses fechados ao orçamento dos restantes, ajustado pelo desvio acumulado.`}
      >
        <select value={id} onChange={(e) => setSp({ id: e.target.value }, { replace: true })} aria-label="Orçamento">
          {(list ?? []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.year} · {b.name}
            </option>
          ))}
        </select>
      </FinHead>
      <KpiGrid>
        <Kpi label="Resultado orçamentado (meses fechados)" value={r.result.ytdBudget} />
        <Kpi label="Resultado real (meses fechados)" value={r.result.ytdReal} prev={r.result.ytdBudget} tone={r.result.ytdReal >= r.result.ytdBudget ? 'good' : 'warn'} />
        <Kpi label="Orçamento do ano" value={r.result.year} />
        <Kpi label="Previsão de fecho (forecast)" value={r.result.forecast} prev={r.result.year} tone={r.result.forecast >= r.result.year ? 'good' : 'warn'} />
      </KpiGrid>
      <div className="card" style={{ marginBottom: 16 }}>
        <DataTable
          rows={r.rows}
          onRow={(x: any) => setAcc(x.account)}
          rowClass={(x: any) => (x.account === acc ? 'selected' : '')}
          columns={[
            { h: 'Rubrica', r: (x: any) => `${x.account} · ${x.name}` },
            { h: 'Orçamento (fechado)', r: (x: any) => eur(x.ytdBudget), num: true },
            { h: 'Real', r: (x: any) => eur(x.ytdReal), num: true },
            { h: 'Desvio', r: (x: any) => <span style={{ color: x.favourable ? 'var(--green)' : 'var(--red)' }}>{eur(x.variance)}</span>, num: true },
            { h: 'Desvio %', r: (x: any) => <span style={{ color: x.favourable ? 'var(--green)' : 'var(--red)' }}>{pctTxt(x.variancePct)}</span>, num: true },
            { h: 'Orçamento do ano', r: (x: any) => eur(x.year), num: true },
            { h: 'Previsão de fecho', r: (x: any) => <strong>{eur(x.forecast)}</strong>, num: true },
          ]}
          footer={
            <tr className="strong" onClick={() => setAcc('RES')} style={{ cursor: 'pointer' }}>
              <td>
                <strong>Resultado</strong>
              </td>
              <td className="num">
                <Money v={r.result.ytdBudget} strong />
              </td>
              <td className="num">
                <Money v={r.result.ytdReal} strong />
              </td>
              <td className="num">
                <Money v={r.result.ytdReal - r.result.ytdBudget} strong />
              </td>
              <td className="num">
                <Change cur={r.result.ytdReal} prev={r.result.ytdBudget} />
              </td>
              <td className="num">
                <Money v={r.result.year} strong />
              </td>
              <td className="num">
                <Money v={r.result.forecast} strong />
              </td>
            </tr>
          }
        />
      </div>
      <ChartCard title={row ? `${row.account} · ${row.name}` : 'Resultado'} sub="Orçamento vs. real por mês (toque numa rubrica da tabela para mudar)">
        <ColumnChart
          labels={MONTHS}
          series={[
            { name: 'Orçamento', values: bud, color: C_PREV },
            { name: 'Real', values: act.map((v: number, i: number) => (i < closed || v ? v : null)), color: C_CUR },
          ]}
        />
      </ChartCard>
    </>
  );
}

// ───────────── Simulação de cenários ─────────────

export function Scenarios() {
  const { data: b } = useFin('/finance/scenario-base');
  const [s, setS] = useState({ volume: 0, price: 0, cogs: 0, fixed: 0, staff: 0, interest: 0 });
  const sim = useMemo(() => {
    if (!b) return null;
    const is = b.is;
    const staffVar = 0;
    const sales = is.sales * (1 + s.volume / 100) * (1 + s.price / 100);
    const cogs = is.cogs * (1 + s.volume / 100) * (1 + s.cogs / 100);
    const varOther = b.variable - is.cogs; // gastos variáveis além do custo das vendas
    const variableOther = varOther * (1 + s.volume / 100);
    const fixedNoStaff = b.fixed - is.staff - is.dep - is.finExp;
    const fixed = Math.max(0, fixedNoStaff) * (1 + s.fixed / 100) + is.staff * (1 + s.staff / 100) + staffVar;
    const ebitda = sales - cogs - variableOther - fixed + is.otherInc;
    const ebit = ebitda - is.dep;
    const rai = ebit + is.finInc - is.finExp * (1 + s.interest / 100);
    const st = b.settings;
    const tax =
      rai <= 0
        ? 0
        : (st.isSme ? Math.min(rai, st.smeLimit) * (st.smeRate / 100) + Math.max(0, rai - st.smeLimit) * (st.ircRate / 100) : rai * (st.ircRate / 100)) +
          (rai * st.derramaPct) / 100;
    const cm = sales ? (sales - cogs - variableOther) / sales : 0;
    const fixedAll = fixed + is.dep + is.finExp * (1 + s.interest / 100);
    return { sales, cogs, gross: sales - cogs, ebitda, ebit, rai, tax, result: rai - tax, breakEven: cm > 0 ? fixedAll / cm : null, cm: cm * 100 };
  }, [b, s]);
  if (!b || !sim) return <Loading />;
  const base = b.is;
  const slider = (k: keyof typeof s, label: string, min = -30, max = 30) => (
    <Field label={`${label}: ${s[k] > 0 ? '+' : ''}${s[k]}%`}>
      <input type="range" min={min} max={max} step={1} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} />
    </Field>
  );
  const rows: Array<[string, number, number]> = [
    ['Vendas', base.sales, sim.sales],
    ['Custo das vendas', base.cogs, sim.cogs],
    ['Margem bruta', base.gross, sim.gross],
    ['EBITDA', base.ebitda, sim.ebitda],
    ['EBIT', base.ebit, sim.ebit],
    ['Resultado antes de impostos', base.rai, sim.rai],
    ['IRC estimado', base.tax, sim.tax],
    ['Resultado líquido', base.result, sim.result],
  ];
  return (
    <>
      <FinHead title="🧪 Simulação de cenários" sub="Parta dos últimos 12 meses e veja o efeito no resultado de mudanças nas vendas, preços, custos e juros">
        <button className="btn" onClick={() => setS({ volume: 0, price: 0, cogs: 0, fixed: 0, staff: 0, interest: 0 })}>
          Repor
        </button>
      </FinHead>
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="form-grid">
          {slider('volume', 'Quantidades vendidas')}
          {slider('price', 'Preços de venda', -20, 20)}
          {slider('cogs', 'Preços de compra', -20, 20)}
          {slider('fixed', 'Gastos fixos (sem pessoal)')}
          {slider('staff', 'Gastos com pessoal')}
          {slider('interest', 'Juros', -50, 100)}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn small" onClick={() => setS({ volume: -15, price: 0, cogs: 3, fixed: 0, staff: 0, interest: 20 })}>
            Pessimista
          </button>
          <button className="btn small" onClick={() => setS({ volume: 5, price: 2, cogs: 2, fixed: 3, staff: 4, interest: 0 })}>
            Base com inflação
          </button>
          <button className="btn small" onClick={() => setS({ volume: 15, price: 3, cogs: 1, fixed: 5, staff: 8, interest: 0 })}>
            Otimista
          </button>
        </div>
      </section>
      <KpiGrid>
        <Kpi label="Vendas simuladas" value={sim.sales} prev={base.sales} />
        <Kpi label="EBITDA simulado" value={sim.ebitda} prev={base.ebitda} tone={sim.ebitda < 0 ? 'bad' : undefined} />
        <Kpi label="Resultado líquido simulado" value={sim.result} prev={base.result} tone={sim.result < 0 ? 'bad' : undefined} />
        <Kpi label="Ponto de equilíbrio" value={sim.breakEven} prev={b.breakEven} invert sub={`margem de contribuição ${pctTxt(sim.cm)}`} />
      </KpiGrid>
      <section className="card">
        <KeyTable
          head={['', 'Últimos 12 meses', 'Cenário', 'Diferença']}
          rows={rows.map(([l, a, c]) => [l, eur(a), <strong key="c">{eur(c)}</strong>, <Money key="d" v={c - a} />])}
        />
        <div className="muted small">
          Base: {b.from.split('-').reverse().join('/')} a {b.to.split('-').reverse().join('/')}. Os gastos variáveis acompanham as quantidades; os fixos só mudam com as alterações
          indicadas.
        </div>
      </section>
    </>
  );
}

// ───────────── Centros de custo / lucro e rentabilidade ─────────────

export function CostCenters() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin<any[]>('/finance/cost-centers');
  const { data: families = [] } = useFamilies();
  const [edit, setEdit] = useState<any>(null);
  const [sup, setSup] = useState<SupplierRef | null>(null);
  const [fam, setFam] = useState('');
  const famName = (id: string) =>
    families
      .find((f) => f.id === id)
      ?.path.split(' > ')
      .join(' › ') ?? '…';
  return (
    <>
      <FinHead
        title="🏷️ Centros de custo e de lucro"
        sub="Imputação automática: vendas e custo das vendas pela família do artigo, salários pelo departamento do colaborador, fornecimentos pelo fornecedor"
      >
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() => setEdit({ code: '', name: '', type: 'PROFIT', familyIds: [], departments: [], supplierIds: [], supplierNames: {}, active: true })}
          >
            + Novo centro
          </button>
        )}
      </FinHead>
      <div className="card">
        <DataTable
          rows={data}
          empty="Sem centros. Crie, por exemplo, um centro de lucro por família de produtos e centros de custo para a logística e a administração."
          onRow={can('MANAGER') ? (c: any) => setEdit({ ...c, supplierNames: {} }) : undefined}
          columns={[
            { h: 'Código', r: (c: any) => c.code },
            { h: 'Centro', r: (c: any) => c.name },
            { h: 'Tipo', r: (c: any) => (c.type === 'PROFIT' ? 'Lucro' : 'Custo') },
            { h: 'Famílias', r: (c: any) => c.familyIds.map(famName).join(', ') },
            { h: 'Departamentos', r: (c: any) => c.departments.join(', ') },
            { h: 'Fornecedores', r: (c: any) => (c.supplierIds.length ? `${c.supplierIds.length}` : '') },
            { h: '', r: (c: any) => (c.active ? '' : <span className="muted">inativo</span>) },
          ]}
        />
      </div>
      {edit && (
        <Modal
          title={edit.id ? `Centro ${edit.code}` : 'Novo centro'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este centro?') &&
                    run(async () => {
                      await del(`/finance/cost-centers/${edit.id}`);
                      setEdit(null);
                      qc.invalidateQueries({ queryKey: ['fin'] });
                    }, 'Centro apagado')
                  }
                >
                  Apagar
                </button>
              )}
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const body = {
                      code: edit.code,
                      name: edit.name,
                      type: edit.type,
                      familyIds: edit.familyIds,
                      departments: edit.departments,
                      supplierIds: edit.supplierIds,
                      active: edit.active,
                    };
                    if (edit.id) await put(`/finance/cost-centers/${edit.id}`, body);
                    else await post('/finance/cost-centers', body);
                    setEdit(null);
                    qc.invalidateQueries({ queryKey: ['fin'] });
                  }, 'Centro gravado')
                }
              >
                Gravar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Nome" className="span-2">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Tipo">
              <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                <option value="PROFIT">Centro de lucro (tem vendas)</option>
                <option value="COST">Centro de custo</option>
              </select>
            </Field>
            <Field label="Famílias de artigos (inclui as subfamílias)" className="span-2">
              <div className="row" style={{ gap: 6 }}>
                <FamilySelect value={fam} onChange={setFam} empty="— escolher —" showPath={false} />
                <button
                  className="btn small"
                  disabled={!fam}
                  onClick={() => {
                    if (!edit.familyIds.includes(fam)) setEdit({ ...edit, familyIds: [...edit.familyIds, fam] });
                    setFam('');
                  }}
                >
                  Adicionar
                </button>
              </div>
              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                {edit.familyIds.map((f: string) => (
                  <button key={f} className="btn small ghost" onClick={() => setEdit({ ...edit, familyIds: edit.familyIds.filter((x: string) => x !== f) })}>
                    {famName(f)} ✕
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Departamentos (salários)" className="span-2">
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                {Object.keys(DEPARTMENTS).map((d) => (
                  <label key={d} className="check">
                    <input
                      type="checkbox"
                      checked={edit.departments.includes(d)}
                      onChange={(e) => setEdit({ ...edit, departments: e.target.checked ? [...edit.departments, d] : edit.departments.filter((x: string) => x !== d) })}
                    />{' '}
                    {d}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Fornecedores (fornecimentos e serviços)" className="span-2">
              <div className="row" style={{ gap: 6 }}>
                <SupplierPicker value={sup} onChange={setSup} placeholder="Procurar fornecedor…" />
                <button
                  className="btn small"
                  disabled={!sup}
                  onClick={() => {
                    if (sup && !edit.supplierIds.includes(sup.id))
                      setEdit({ ...edit, supplierIds: [...edit.supplierIds, sup.id], supplierNames: { ...edit.supplierNames, [sup.id]: sup.name } });
                    setSup(null);
                  }}
                >
                  Adicionar
                </button>
              </div>
              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                {edit.supplierIds.map((s: string) => (
                  <button key={s} className="btn small ghost" onClick={() => setEdit({ ...edit, supplierIds: edit.supplierIds.filter((x: string) => x !== s) })}>
                    {edit.supplierNames[s] ?? 'Fornecedor'} ✕
                  </button>
                ))}
              </div>
            </Field>
            <label className="check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Profitability() {
  const p = usePeriod();
  const { data } = useFin('/finance/management/profitability', { from: p.from, to: p.to });
  return (
    <>
      <FinHead
        title="💹 Rentabilidade por unidade de negócio"
        sub="Margem e resultado por centro. Os gastos sem centro (custos indiretos) são repartidos pelos centros de lucro na proporção das vendas."
      />
      {p.bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          {!data.centers.length && <Note>Ainda não há centros definidos: tudo aparece como "sem centro". Crie-os em Centros de custo.</Note>}
          <KpiGrid>
            <Kpi label="Custos diretos (inclui custo das vendas)" value={data.directCosts} />
            <Kpi label="Custos indiretos repartidos" value={data.indirectCosts} sub={`${pctTxt(data.indirectPct)} do total`} />
            <Kpi label="Resultado (antes de impostos)" value={data.result} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard title="Resultado por centro">
              <BarList
                items={data.rows.map((r: any) => ({ id: r.id, label: r.name, value: r.result, sub: r.revenue ? `${pctTxt(r.resultPct)} das vendas` : 'centro de custo' }))}
              />
            </ChartCard>
            <ChartCard title="Custos indiretos por conta">
              <BarList items={data.indirectByAccount.map((r: any) => ({ id: r.account, label: r.account, value: r.amount }))} />
            </ChartCard>
          </ChartGrid>
          <div className="card" style={{ marginTop: 16 }}>
            <DataTable
              rows={data.rows}
              columns={[
                { h: 'Centro', r: (r: any) => `${r.code} · ${r.name}` },
                { h: 'Vendas', r: (r: any) => eur(r.revenue), num: true },
                { h: 'Custo das vendas', r: (r: any) => eur(r.cogs), num: true },
                { h: 'Margem bruta', r: (r: any) => eur(r.gross), num: true },
                { h: '%', r: (r: any) => pctTxt(r.grossPct), num: true },
                { h: 'Custos diretos', r: (r: any) => eur(r.direct), num: true },
                { h: 'Contribuição', r: (r: any) => <Money v={r.contribution} />, num: true },
                { h: 'Indiretos', r: (r: any) => eur(r.allocated), num: true },
                { h: 'Resultado', r: (r: any) => <Money v={r.result} strong />, num: true },
                { h: '% vendas', r: (r: any) => pctTxt(r.resultPct), num: true },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

// ───────────── Estrutura de custos e ponto de equilíbrio ─────────────

export function CostStructure() {
  const p = usePeriod();
  const { data } = useFin('/finance/management/fixed-variable', { from: p.from, to: p.to });
  const { data: pr } = useFin('/finance/management/profitability', { from: p.from, to: p.to });
  return (
    <>
      <FinHead
        title="🧱 Custos fixos e variáveis, diretos e indiretos"
        sub="A parte variável de cada conta vem do plano de contas (% variável, editável). Diretos: imputados a um centro; indiretos: sem centro."
      />
      {p.bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Vendas" value={data.revenue} />
            <Kpi label="Custos variáveis" value={data.variable} sub={pctTxt(data.revenue ? (data.variable / data.revenue) * 100 : null) + ' das vendas'} />
            <Kpi label="Custos fixos" value={data.fixed} />
            <Kpi label="Margem de contribuição" value={data.contribution} sub={pctTxt(data.contributionPct)} />
            {pr && <Kpi label="Custos diretos" value={pr.directCosts} />}
            {pr && <Kpi label="Custos indiretos" value={pr.indirectCosts} sub={pctTxt(pr.indirectPct)} />}
          </KpiGrid>
          <div className="card" style={{ marginBottom: 16 }}>
            <MixBar
              parts={[
                { label: 'Variáveis', value: data.variable },
                { label: 'Fixos', value: data.fixed },
              ]}
            />
          </div>
          <div className="card">
            <DataTable
              rows={data.costs}
              columns={[
                { h: 'Conta', r: (c: any) => `${c.account} · ${c.name}` },
                { h: 'Total', r: (c: any) => eur(c.total), num: true },
                { h: 'Variável', r: (c: any) => eur(c.variable), num: true },
                { h: 'Fixo', r: (c: any) => eur(c.fixed), num: true },
                { h: '% variável', r: (c: any) => pctTxt(c.variablePct, 0), num: true },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

export function BreakEven() {
  const p = usePeriod();
  const { data } = useFin('/finance/management/fixed-variable', { from: p.from, to: p.to });
  if (!data) return <Loading />;
  const max = Math.max(data.revenue, data.breakEven ?? 0) * 1.25;
  const steps = Array.from({ length: 11 }, (_, i) => (max * i) / 10);
  const vr = data.revenue ? data.variable / data.revenue : 0;
  return (
    <>
      <FinHead title="⚖️ Ponto de equilíbrio" sub="Vendas necessárias para cobrir todos os custos fixos com a margem de contribuição atual" />
      {p.bar}
      <KpiGrid>
        <Kpi label="Ponto de equilíbrio (vendas)" value={data.breakEven} />
        <Kpi label="Vendas do período" value={data.revenue} />
        <Kpi label="Margem de segurança" value={data.safetyMargin} sub={pctTxt(data.safetyMarginPct)} tone={(data.safetyMargin ?? 0) < 0 ? 'bad' : 'good'} />
        <Kpi label="Atingido ao dia" value={data.breakEvenDay} fmt={(v) => `${v} de ${data.days}`} sub="com vendas uniformes" />
        <Kpi label="Margem de contribuição" value={data.contributionPct} fmt={(v) => pctTxt(v)} />
        <Kpi label="Custos fixos do período" value={data.fixed} />
      </KpiGrid>
      <ChartCard title="Vendas vs. custos totais" sub="O ponto de equilíbrio é onde as linhas se cruzam">
        <LineChart
          labels={steps.map((v) => `${Math.round(v / 1000)}k`)}
          series={[
            { name: 'Vendas', values: steps, color: C_GOOD },
            { name: 'Custos totais', values: steps.map((v) => data.fixed + v * vr), color: C_BAD },
            { name: 'Custos fixos', values: steps.map(() => data.fixed), color: C_PREV, dashed: true },
          ]}
        />
      </ChartCard>
      <Note>
        Com uma margem de contribuição de {pctTxt(data.contributionPct)}, cada 1 000 € de vendas cobre {eur((data.contributionPct ?? 0) * 10)} de custos fixos. Para melhorar o
        ponto de equilíbrio: subir a margem (preços, compras) ou reduzir custos fixos.
      </Note>
    </>
  );
}
