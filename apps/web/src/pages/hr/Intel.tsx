import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, ColumnChart, fmtEur0, fmtInt, fmtPct, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { post } from '../../lib/api';
import { CrudPage, EmpLink, money, n1, nn, pctf, type Row, Section, Toolbar, useHr, year0, YearPick } from './common';

const bars = (xs: Array<{ label: string; value: number; sub?: string }> = []) => xs.map((x) => ({ id: x.label, label: x.label, value: x.value, sub: x.sub }));

// ───────────── People Intelligence ─────────────

export function Costs() {
  const { data: c } = useHr('/hr/intel/costs');
  const [by, setBy] = useState<'byDepartment' | 'byCostCenter' | 'byPosition'>('byDepartment');
  if (!c) return <Loading />;
  const L = c.months.map((m: Row) => m.label);
  const groupCols = [
    { h: 'Grupo', r: (g: Row) => g.label },
    { h: 'Pessoas', r: (g: Row) => g.people, num: true },
    { h: 'Vencimentos base', r: (g: Row) => money(g.base), num: true },
    { h: 'Custo/mês', r: (g: Row) => money(g.cost), num: true },
    { h: 'Médio por pessoa', r: (g: Row) => money(g.avg), num: true },
  ];
  return (
    <>
      <PageHead title="💶 Custos com pessoal" sub="Remunerações processadas, encargos da empresa (TSU 23,75%), benefícios, horas extra e despesas" />
      <KpiGrid>
        <Kpi label="Custo mensal estimado" value={c.monthlyEstimate} sub={`${c.headcount} pessoas`} hint="Base + TSU + subsídios em duodécimos + refeição + benefícios" />
        <Kpi label="Custo médio por pessoa" value={c.headcount ? c.monthlyEstimate / c.headcount : null} />
        <Kpi label="Custo anual estimado" value={c.monthlyEstimate * 12} />
        <Kpi label="Benefícios por mês" value={c.benefitsMonth} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          span={2}
          title="Custo mensal (últimos 12 meses)"
          sub="Meses sem processamento aparecem só com benefícios e despesas"
          table={{
            rows: c.months,
            columns: [
              { h: 'Mês', r: (m: Row) => m.label },
              { h: 'Bruto', r: (m: Row) => money(m.gross), num: true },
              { h: 'TSU empresa', r: (m: Row) => money(m.employer), num: true },
              { h: 'Benefícios', r: (m: Row) => money(m.benefits), num: true },
              { h: 'Despesas', r: (m: Row) => money(m.expenses), num: true },
              { h: 'Total', r: (m: Row) => money(m.total), num: true },
            ],
          }}
        >
          <ColumnChart
            stacked
            labels={L}
            series={[
              { name: 'Remunerações brutas', values: c.months.map((m: Row) => m.gross) },
              { name: 'TSU da empresa', values: c.months.map((m: Row) => m.employer) },
              { name: 'Benefícios', values: c.months.map((m: Row) => m.benefits) },
              { name: 'Despesas e ajudas', values: c.months.map((m: Row) => m.expenses) },
            ]}
          />
        </ChartCard>
        <ChartCard
          span={2}
          title="Distribuição do custo mensal"
          actions={
            <select value={by} onChange={(e) => setBy(e.target.value as typeof by)}>
              <option value="byDepartment">Por departamento</option>
              <option value="byCostCenter">Por centro de custo</option>
              <option value="byPosition">Por função</option>
            </select>
          }
          table={{ rows: c[by], columns: groupCols }}
        >
          <MixBar parts={c[by].map((g: Row) => ({ label: g.label, value: g.cost }))} />
          <DataTable rows={c[by]} noExport columns={groupCols} />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

export function Productivity() {
  const { data: p } = useHr('/hr/intel/productivity');
  if (!p) return <Loading />;
  const L = p.months.map((m: Row) => m.label);
  const last = p.months[p.months.length - 1] ?? {};
  return (
    <>
      <PageHead title="📈 Produtividade" sub="Faturação por colaborador, assiduidade e trabalho suplementar" />
      <KpiGrid>
        <Kpi label="Faturação por pessoa (mês)" value={last.revenuePerHead} spark={p.months.map((m: Row) => m.revenuePerHead)} />
        <Kpi label="Presença no horário" value={last.attendancePct} fmt={fmtPct} />
        <Kpi label="Entradas com atraso" value={last.latePct} fmt={fmtPct} invert />
        <Kpi label="Horas extra (mês)" value={last.overtimeHours} fmt={(v) => `${n1(v)} h`} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Faturação líquida por colaborador"
          table={{
            rows: p.months,
            columns: [
              { h: 'Mês', r: (m: Row) => m.label },
              { h: 'Faturação', r: (m: Row) => money(m.revenue), num: true },
              { h: 'Pessoas', r: (m: Row) => m.headcount, num: true },
              { h: 'Por pessoa', r: (m: Row) => money(m.revenuePerHead), num: true },
            ],
          }}
        >
          <ColumnChart labels={L} series={[{ name: 'Por pessoa', values: p.months.map((m: Row) => m.revenuePerHead) }]} />
        </ChartCard>
        <ChartCard title="Horas extra por mês">
          <ColumnChart labels={L} fmt={(v) => `${n1(v)} h`} series={[{ name: 'Horas', values: p.months.map((m: Row) => m.overtimeHours) }]} />
        </ChartCard>
        <ChartCard title="Assiduidade (%)">
          <LineChart
            labels={L}
            fmt={fmtPct}
            series={[
              { name: 'Presença no horário', values: p.months.map((m: Row) => m.attendancePct) },
              { name: 'Atrasos', values: p.months.map((m: Row) => m.latePct), dashed: true },
            ]}
          />
        </ChartCard>
        {p.breakages?.length > 0 && (
          <ChartCard title="Quebras e faltas de stock por responsável (12 meses)">
            <BarList
              items={p.breakages.map((s: Row) => ({ id: s.id, label: s.name, value: s.v, sub: `${s.n} ocorrência(s)${s.department ? ` · ${s.department}` : ''}` }))}
              showDelta={false}
            />
          </ChartCard>
        )}
        {p.damages?.length > 0 && (
          <ChartCard title="Danos e acidentes com bens da empresa por colaborador (12 meses, sem seguro)">
            <BarList items={p.damages.map((s: Row) => ({ id: s.id, label: s.name, value: s.v, sub: `${s.n} ocorrência(s) · ${s.culpa} com culpa` }))} showDelta={false} />
          </ChartCard>
        )}
        {p.salespeople.length > 0 && (
          <ChartCard title="Vendas por vendedor (12 meses)">
            <BarList items={p.salespeople.map((s: Row) => ({ id: s.name, label: s.name, value: s.v, sub: s.department }))} showDelta={false} />
          </ChartCard>
        )}
      </ChartGrid>
    </>
  );
}

export function Absenteeism() {
  const { data: a } = useHr('/hr/intel/absenteeism');
  if (!a) return <Loading />;
  return (
    <>
      <PageHead title="🤒 Absentismo" sub="Dias úteis perdidos por ausências (exceto férias) sobre os dias úteis possíveis" />
      <KpiGrid>
        <Kpi label="Taxa do mês" value={a.current} fmt={fmtPct} invert tone={a.current > 4 ? 'bad' : undefined} />
        <Kpi label="Média de 12 meses" value={a.average} fmt={fmtPct} />
        <Kpi label="Dias perdidos (12 meses)" value={a.months.reduce((t: number, m: Row) => t + nn(m.days), 0)} fmt={fmtInt} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          span={2}
          title="Taxa de absentismo mensal"
          table={{
            rows: a.months,
            columns: [
              { h: 'Mês', r: (m: Row) => m.label },
              { h: 'Taxa', r: (m: Row) => pctf(m.rate), num: true },
              { h: 'Dias', r: (m: Row) => n1(m.days), num: true },
            ],
          }}
        >
          <ColumnChart labels={a.months.map((m: Row) => m.label)} fmt={fmtPct} series={[{ name: 'Taxa', values: a.months.map((m: Row) => m.rate) }]} />
        </ChartCard>
        <ChartCard title="Por motivo (dias)">
          <BarList items={bars(a.byType)} fmt={fmtInt} showDelta={false} />
        </ChartCard>
        <ChartCard title="Por departamento (dias por pessoa)">
          <BarList items={a.byDepartment.map((d: Row) => ({ id: d.label, label: d.label, value: d.perHead, sub: `${n1(d.days)} dias` }))} fmt={(v) => n1(v)} showDelta={false} />
        </ChartCard>
      </ChartGrid>
      <Section
        title="Fator de Bradford"
        sub="Episódios² × dias, nos últimos 12 meses: penaliza as ausências curtas e frequentes. Acima de 250 justifica conversa; acima de 500, acompanhamento."
      >
        <DataTable
          rows={a.bradford}
          columns={[
            { h: 'Colaborador', r: (b: Row) => <EmpLink id={b.employeeId} name={b.name} /> },
            { h: 'Departamento', r: (b: Row) => b.department },
            { h: 'Episódios', r: (b: Row) => b.spells, num: true },
            { h: 'Dias', r: (b: Row) => n1(b.days), num: true },
            { h: 'Fator', r: (b: Row) => <span className={`badge ${b.score >= 500 ? 'red' : b.score >= 250 ? 'orange' : ''}`}>{fmtInt(b.score)}</span>, num: true },
          ]}
        />
      </Section>
    </>
  );
}

const RiskTable = ({ rows }: { rows: Row[] }) => (
  <DataTable
    rows={rows}
    empty="Sem sinais de risco."
    columns={[
      { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.name} /> },
      { h: 'Departamento', r: (r) => r.department },
      { h: 'Função', r: (r) => r.jobTitle },
      { h: 'Risco', r: (r) => <span className={`badge ${r.level === 'ALTO' ? 'red' : r.level === 'MEDIO' ? 'orange' : 'green'}`}>{r.score}%</span>, num: true },
      { h: 'Sinais', r: (r) => r.reasons.join(' · ') },
    ]}
  />
);

export function Retention() {
  const { data: r } = useHr('/hr/intel/retention');
  if (!r) return <Loading />;
  return (
    <>
      <PageHead title="🔁 Retenção" sub="Rotatividade, antiguidade, demografia e risco de saída (12 meses)" />
      <KpiGrid>
        <Kpi label="Rotatividade" value={r.turnover} fmt={fmtPct} invert sub={`${r.exits} saídas · ${r.hires} entradas`} />
        <Kpi label="Rotatividade voluntária" value={r.voluntaryTurnover} fmt={fmtPct} invert />
        <Kpi label="Saídas no 1.º ano" value={r.earlyTurnover} fmt={fmtPct} invert hint="Das pessoas admitidas nos últimos 12 meses" />
        <Kpi label="Antiguidade média" value={r.avgTenure} fmt={(v) => `${n1(v)} anos`} />
      </KpiGrid>
      <ChartGrid cols={3}>
        <ChartCard title="Antiguidade">
          <BarList items={bars(r.tenure)} fmt={fmtInt} showDelta={false} />
        </ChartCard>
        <ChartCard title="Idade">
          <BarList items={bars(r.age)} fmt={fmtInt} showDelta={false} />
        </ChartCard>
        <ChartCard title="Género">
          <MixBar parts={r.gender} fmt={fmtInt} />
        </ChartCard>
      </ChartGrid>
      <ChartGrid>
        <Section title="Motivos de saída">
          <BarList items={bars(r.reasons)} fmt={fmtInt} showDelta={false} />
        </Section>
        <Section title="Saídas (12 meses)">
          <DataTable
            rows={r.exitList}
            noExport
            empty="Sem saídas."
            columns={[
              { h: 'Colaborador', r: (x: Row) => x.name },
              { h: 'Data', r: (x: Row) => x.date },
              { h: 'Motivo', r: (x: Row) => x.reason },
              { h: 'Antiguidade', r: (x: Row) => `${n1(x.tenure)} anos`, num: true },
            ]}
          />
        </Section>
      </ChartGrid>
      <Section title="⚠️ Risco de saída" sub="Modelo de sinais: antiguidade, remuneração face à banda, avaliação, absentismo, horas extra e tempo sem aumento">
        <RiskTable rows={r.risk} />
      </Section>
    </>
  );
}

export function Planning() {
  const { data: p } = useHr('/hr/intel/planning');
  if (!p) return <Loading />;
  return (
    <>
      <PageHead title="🗺️ Planeamento de efetivos" sub="Efetivo planeado (em Organização › Funções) face ao real, vagas abertas, contratos a terminar (6 meses) e reformas" />
      <KpiGrid>
        <Kpi label="Planeado" value={p.totals.planned} fmt={fmtInt} />
        <Kpi label="Atual" value={p.totals.actual} fmt={fmtInt} />
        <Kpi label="Vagas abertas" value={p.totals.open} fmt={fmtInt} />
        <Kpi label="Necessidade de recrutamento" value={p.totals.need} fmt={fmtInt} tone={p.totals.need ? 'warn' : 'good'} />
      </KpiGrid>
      <DataTable
        rows={p.positions}
        exportTitle="Planeamento de efetivos"
        columns={[
          {
            h: 'Função',
            r: (x: Row) => (
              <>
                {x.name} {x.keyRole && <span className="badge red">crítica</span>}
              </>
            ),
          },
          { h: 'Departamento', r: (x: Row) => x.department },
          { h: 'Planeado', r: (x: Row) => x.planned, num: true },
          { h: 'Atual', r: (x: Row) => x.actual, num: true },
          {
            h: 'Diferença',
            r: (x: Row) => <span className={x.gap > 0 ? 'neg' : x.gap < 0 ? 'pos' : ''}>{x.gap > 0 ? `−${x.gap}` : x.gap < 0 ? `+${-x.gap}` : '0'}</span>,
            num: true,
          },
          { h: 'Vagas', r: (x: Row) => x.open || '', num: true },
          { h: 'Contratos a terminar', r: (x: Row) => x.ending || '', num: true },
          { h: 'Reformas', r: (x: Row) => x.retiring || '', num: true },
          { h: 'A recrutar', r: (x: Row) => (x.need ? <strong>{x.need}</strong> : ''), num: true },
        ]}
      />
      {p.unplanned.length > 0 && (
        <p className="muted small">
          Funções na ficha dos colaboradores que não existem em Funções: {p.unplanned.map((u: Row) => `${u.name} (${u.actual})`).join(', ')}.{' '}
          <Link to="/rh/organizacao/funcoes">Criar funções</Link>
        </p>
      )}
    </>
  );
}

export function Budget() {
  const [year, setYear] = useState(year0());
  const { data: b } = useHr('/hr/intel/budget', { year });
  return (
    <>
      <PageHead title="📊 Orçamento de pessoal" sub="Orçamento por departamento / centro de custo face ao realizado (processamentos) e à projeção do ano" />
      <Toolbar>
        <YearPick value={year} onChange={setYear} />
      </Toolbar>
      {!b ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Orçamento" value={b.budget} />
            <Kpi label="Realizado" value={b.actual} sub={b.budget ? pctf((b.actual / b.budget) * 100) : undefined} />
            <Kpi label="Projeção do ano" value={b.projected} hint="Realizado + custo mensal estimado nos meses que faltam + subsídios por pagar" />
            <Kpi label="Desvio previsto" value={b.variance} tone={b.variance < 0 ? 'bad' : 'good'} sub={b.variance < 0 ? 'acima do orçamento' : 'dentro do orçamento'} />
          </KpiGrid>
          <ChartCard title="Orçamento vs realizado por mês">
            <ColumnChart
              labels={b.months.map((m: Row) => m.label)}
              series={[
                { name: 'Orçamento', values: b.months.map((m: Row) => m.budget) },
                { name: 'Realizado', values: b.months.map((m: Row) => m.actual) },
              ]}
            />
          </ChartCard>
        </>
      )}
      <CrudPage
        entity="budget"
        title="Linhas do orçamento"
        params={{ year }}
        newLabel="➕ Nova linha"
        fields={[
          { k: 'year', label: 'Ano', type: 'number', req: true, def: year },
          { k: 'department', label: 'Departamento' },
          { k: 'costCenterId', label: 'Centro de custo', type: 'ref', ref: 'costCenters', refLabel: (c) => `${c.code} · ${c.name}` },
          { k: 'headcount', label: 'Efetivo orçamentado', type: 'number' },
          { k: 'amount', label: 'Montante anual', type: 'number' },
          { k: 'notes', label: 'Notas' },
        ]}
        columns={[
          { h: 'Departamento', r: (l) => l.department || '—' },
          { h: 'Centro de custo', r: (l) => (l.costCenterCode ? `${l.costCenterCode} · ${l.costCenterName}` : '') },
          { h: 'Efetivo', r: (l) => n1(l.headcount), num: true },
          { h: 'Orçamento', r: (l) => money(l.amount), num: true },
          {
            h: 'Estimativa anual',
            r: (l) => {
              const e = b?.lines.find((x: Row) => x.id === l.id)?.estimate;
              return e == null ? '—' : <span className={e > nn(l.amount) ? 'neg' : ''}>{money(e)}</span>;
            },
            num: true,
          },
        ]}
      />
    </>
  );
}

// ───────────── IA ─────────────

type Msg = { q?: string; a?: Row };
export function Assistant() {
  const [q, setQ] = useState('');
  const [log, setLog] = useState<Msg[]>([]);
  const { run, busy } = useAction();
  const ask = (text: string) =>
    text.trim() &&
    run(async () => {
      const a = await post<Row>('/hr/intel/ask', { question: text });
      setLog((l) => [...l, { q: text, a }]);
      setQ('');
    });
  const starters = [
    'Quem está de férias hoje?',
    'Que contratos terminam?',
    'Quanto custa o pessoal?',
    'Quem tem risco de saída?',
    'Horas extra este ano',
    'Vagas abertas',
    'Absentismo',
    'Documentos a caducar',
  ];
  return (
    <>
      <PageHead title="🤖 Assistente RH" sub="Pergunte em linguagem simples — as respostas vêm dos dados da empresa" />
      <div className="chat">
        {log.length === 0 && (
          <div className="muted small">
            Experimente:{' '}
            {starters.map((s) => (
              <button key={s} className="btn small ghost" onClick={() => ask(s)} style={{ margin: 2 }}>
                {s}
              </button>
            ))}
          </div>
        )}
        {log.map((m, i) => (
          <div key={i} className="chat-turn">
            <div className="chat-q">{m.q}</div>
            <div className="chat-a">
              <div>{m.a?.answer}</div>
              {m.a?.table && m.a.table.rows.length > 0 && (
                <DataTable
                  noExport
                  rows={m.a.table.rows}
                  columns={m.a.table.cols.map((h: string, k: number) => ({
                    h,
                    r: (r: unknown[]) => (typeof r[k] === 'number' ? (r[k] as number).toLocaleString('pt-PT', { maximumFractionDigits: 2 }) : String(r[k] ?? '')),
                    num: typeof m.a!.table.rows[0]?.[k] === 'number',
                  }))}
                />
              )}
              {m.a?.suggestions && (
                <div>
                  {m.a.suggestions.map((s: string) => (
                    <button key={s} className="btn small ghost" onClick={() => ask(s)} style={{ margin: 2 }}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {m.a?.link && (
                <Link to={m.a.link} className="small">
                  Abrir →
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>
      <form
        className="row"
        style={{ gap: 6, marginTop: 10 }}
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        <input style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: saldo de férias da Ana" autoFocus />
        <button className="btn primary" disabled={busy || !q.trim()}>
          Perguntar
        </button>
      </form>
    </>
  );
}

export function Forecasts() {
  const { data: f } = useHr('/hr/intel/forecasts');
  if (!f) return <Loading />;
  return (
    <>
      <PageHead title="🔮 Previsões" sub="Custos, absentismo e saídas esperadas para os próximos meses" />
      <KpiGrid>
        <Kpi label="Custo nos próximos 12 meses" value={f.yearCost} />
        <Kpi label="Absentismo previsto (próximo mês)" value={f.absenteeism[0]?.rate ?? null} fmt={fmtPct} />
        <Kpi label="Saídas esperadas (12 meses)" value={f.expectedExits} fmt={(v) => n1(v)} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Custo mensal previsto" sub="Os picos são os subsídios de férias e de Natal">
          <ColumnChart labels={f.costs.map((m: Row) => m.label)} series={[{ name: 'Custo', values: f.costs.map((m: Row) => m.cost) }]} />
        </ChartCard>
        <ChartCard title="Absentismo previsto">
          <LineChart labels={f.absenteeism.map((m: Row) => m.label)} fmt={fmtPct} series={[{ name: 'Taxa', values: f.absenteeism.map((m: Row) => m.rate), area: true }]} />
        </ChartCard>
      </ChartGrid>
      <Section title="Risco de saída por colaborador">
        <RiskTable rows={f.risk} />
      </Section>
      <ul className="muted small">
        {f.notes.map((n: string) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </>
  );
}

export function Optimization() {
  const { data } = useHr('/hr/intel/optimization');
  if (!data) return <Loading />;
  const areas = [...new Set<string>(data.suggestions.map((s: Row) => s.area))];
  return (
    <>
      <PageHead title="⚙️ Otimização" sub="Sugestões automáticas: escalas, horas extra, férias, remunerações, formação e custos" />
      {!data.suggestions.length && <p className="muted">Sem sugestões neste momento. 👍</p>}
      {areas.map((a) => (
        <Section key={a} title={a}>
          {data.suggestions
            .filter((s: Row) => s.area === a)
            .map((s: Row, i: number) => (
              <div key={i} className="alert-item">
                <strong>{s.title}</strong>
                <div className="small muted">{s.text}</div>
                {s.saving != null && <div className="small pos">Poupança estimada: {money(s.saving)}</div>}
                {s.link && (
                  <Link to={s.link} className="small">
                    Abrir →
                  </Link>
                )}
              </div>
            ))}
        </Section>
      ))}
    </>
  );
}

export function Simulations() {
  const { data: s } = useHr('/hr/intel/settings');
  const [f, setF] = useState({ raisePct: 3, raiseFromMonth: 1, exits: 0, overtimeChangePct: 0, minimumWage: 0, hires: [{ salary: 1000, count: 0, month: 1 }] });
  const [r, setR] = useState<Row | null>(null);
  const { run, busy } = useAction();
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  const go = () =>
    run(async () => {
      setR(await post<Row>('/hr/intel/simulate', f));
    });
  return (
    <>
      <PageHead title="🧪 Simulações" sub="Impacto anual de aumentos, salário mínimo, contratações, saídas e horas extra (com TSU de 23,75% e 14 meses)" />
      <Section title="Cenário">
        <div className="form-grid">
          <Field label="Aumento geral (%)">
            <input type="number" step="0.1" value={f.raisePct} onChange={num('raisePct')} />
          </Field>
          <Field label="A partir do mês">
            <input type="number" min={1} max={12} value={f.raiseFromMonth} onChange={num('raiseFromMonth')} />
          </Field>
          <Field label={`Novo salário mínimo (atual de referência ${money(s?.rules?.minimumWage)})`}>
            <input type="number" value={f.minimumWage || ''} placeholder="sem alteração" onChange={num('minimumWage')} />
          </Field>
          <Field label="Saídas previstas (pessoas)">
            <input type="number" min={0} value={f.exits} onChange={num('exits')} />
          </Field>
          <Field label="Variação de horas extra (%)">
            <input type="number" value={f.overtimeChangePct} onChange={num('overtimeChangePct')} />
          </Field>
        </div>
        <h4>Contratações</h4>
        {f.hires.map((h, i) => (
          <div key={i} className="row" style={{ gap: 6, marginBottom: 4 }}>
            <Field label="Pessoas">
              <input
                type="number"
                min={0}
                value={h.count}
                onChange={(e) => setF({ ...f, hires: f.hires.map((x, j) => (j === i ? { ...x, count: Number(e.target.value) } : x)) })}
              />
            </Field>
            <Field label="Vencimento base">
              <input type="number" value={h.salary} onChange={(e) => setF({ ...f, hires: f.hires.map((x, j) => (j === i ? { ...x, salary: Number(e.target.value) } : x)) })} />
            </Field>
            <Field label="Mês de entrada">
              <input
                type="number"
                min={1}
                max={12}
                value={h.month}
                onChange={(e) => setF({ ...f, hires: f.hires.map((x, j) => (j === i ? { ...x, month: Number(e.target.value) } : x)) })}
              />
            </Field>
          </div>
        ))}
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small ghost" onClick={() => setF({ ...f, hires: [...f.hires, { salary: 1000, count: 1, month: 1 }] })}>
            ➕ Outra contratação
          </button>
          <span style={{ flex: 1 }} />
          <button className="btn primary" disabled={busy} onClick={go}>
            Simular
          </button>
        </div>
      </Section>
      {r && (
        <>
          <KpiGrid>
            <Kpi label="Custo anual atual" value={r.baseline} />
            <Kpi label="Custo anual no cenário" value={r.scenario} />
            <Kpi label="Diferença" value={r.delta} tone={r.delta > 0 ? 'warn' : 'good'} sub={pctf(r.deltaPct)} />
            <Kpi label="Efetivo no cenário" value={r.headcount} fmt={fmtInt} />
          </KpiGrid>
          <ChartCard title="De onde vem a diferença">
            <BarList items={bars(r.parts.filter((p: Row) => p.value))} fmt={fmtEur0} showDelta={false} />
          </ChartCard>
        </>
      )}
    </>
  );
}
