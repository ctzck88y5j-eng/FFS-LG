import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtPct, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { DataTable, Loading, PageHead, Tabs } from '../../components/ui';
import { BODY, d0, Dot, e0, ExCrud, Go, i0, k0, KV, Note, o, p1, PERSP, Progress, ref, type Row, SEV_ICON, sl, St, Section, unitFmt, useEx, x2 } from './common';

const fmtE = (v: number) => k0(v);
const fmtX = (v: number) => x2(v);

// ───────────── EXECUTIVE DASHBOARD ─────────────

export function GlobalView() {
  const { data: t } = useEx<Row>('tower');
  const nav = useNavigate();
  if (!t) return <Loading />;
  const k = t.kpis;
  return (
    <>
      <PageHead title="🌐 Visão global da empresa" sub={`${t.company?.name ?? ''} · últimos 12 meses até ${t.at}`} />
      <KpiGrid>
        <Kpi label="Vendas (12 meses)" value={k.sales} fmt={fmtE} spark={t.spark.sales} sub={`${p1(k.salesYoY)} vs. ano anterior`} onClick={() => nav('/executive/fin/income')} />
        <Kpi
          label="EBITDA"
          value={k.ebitda}
          fmt={fmtE}
          spark={t.spark.ebitda}
          sub={`margem ${p1(k.ebitdaPct)}`}
          tone={k.ebitda < 0 ? 'bad' : undefined}
          onClick={() => nav('/executive/fin/ebitda')}
        />
        <Kpi label="Resultado líquido" value={k.result} fmt={fmtE} sub={`margem ${p1(k.netMarginPct)}`} tone={k.result < 0 ? 'bad' : undefined} />
        <Kpi label="Fluxo de caixa livre" value={k.fcf} fmt={fmtE} tone={k.fcf < 0 ? 'warn' : undefined} onClick={() => nav('/executive/fin/cashflow')} />
        <Kpi label="Caixa" value={k.cash} fmt={fmtE} sub={`dívida líquida ${k0(k.netDebt)}`} onClick={() => nav('/executive/fin/debt')} />
        <Kpi label="Dívida líquida / EBITDA" value={k.netDebtToEbitda} fmt={fmtX} invert tone={k.netDebtToEbitda > 3.5 ? 'bad' : undefined} />
        <Kpi label="ROE" value={k.roe} fmt={fmtPct} sub={`ROIC ${p1(k.roic)}`} onClick={() => nav('/executive/fin/returns')} />
        <Kpi
          label="EVA (valor criado)"
          value={k.eva}
          fmt={fmtE}
          tone={k.eva < 0 ? 'bad' : 'good'}
          hint="Resultado operacional após imposto menos o custo de todo o capital investido"
        />
        <Kpi label="Valor estimado da empresa" value={k.equityValue} fmt={fmtE} sub="fluxos de caixa descontados" onClick={() => nav('/executive/assets/valuation')} />
        <Kpi label="Ciclo de caixa" value={k.ccc} fmt={(v) => d0(v)} invert />
        <Kpi label="Dívida vencida de clientes" value={k.overdue} fmt={fmtE} tone={k.overdue > 0 ? 'warn' : undefined} onClick={() => nav('/executive/risk/commercial')} />
        <Kpi
          label="Executive Scorecard"
          value={k.score}
          fmt={(v) => `${i0(v)}/100`}
          tone={k.score < 50 ? 'bad' : k.score < 75 ? 'warn' : 'good'}
          onClick={() => nav('/executive/dash/scorecard')}
        />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Vendas e EBITDA por mês"
          sub="Últimos 12 meses e previsão dos próximos 3 (tracejado)"
          span={2}
          table={{
            rows: t.months,
            columns: [
              { h: 'Mês', r: (m: Row) => m.label },
              { h: 'Vendas', r: (m: Row) => e0(m.sales), num: true },
              { h: 'EBITDA', r: (m: Row) => e0(m.ebitda), num: true },
              { h: '', r: (m: Row) => (m.forecast ? 'previsão' : '') },
            ],
          }}
        >
          <ColumnChart
            labels={t.months.map((m: Row) => m.label)}
            series={[
              { name: 'Vendas', values: t.months.map((m: Row) => (m.forecast ? null : m.sales)), color: C_CUR },
              { name: 'Previsão de vendas', values: t.months.map((m: Row) => (m.forecast ? m.sales : null)), color: '#b7c38a' },
              { name: 'EBITDA', values: t.months.map((m: Row) => m.ebitda), color: C_PREV },
            ]}
          />
        </ChartCard>
        <Section title={`🚨 Alertas críticos (${t.alertCount.CRITICO + t.alertCount.ALTO + t.alertCount.MEDIO})`} actions={<Go to="/executive/dash/alerts">Ver todos</Go>}>
          <AlertRows items={t.alerts.slice(0, 8)} />
        </Section>
        <Section title="🎯 Balanced Scorecard" actions={<Go to="/executive/strategy/bsc">Abrir</Go>}>
          {t.perspectives.map((p: Row) => (
            <div key={p.perspective} style={{ marginBottom: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>{PERSP[p.perspective]}</span>
                <b>{p.score == null ? '—' : `${i0(p.score)}/100`}</b>
              </div>
              <Progress v={p.score} tone={p.score < 50 ? 'bad' : p.score < 75 ? 'warn' : 'good'} />
              <span className="muted small">
                🟢 {p.green} · 🟡 {p.yellow} · 🔴 {p.red}
              </span>
            </div>
          ))}
        </Section>
        <Section title="⏳ Decisões pendentes" actions={<Go to="/executive/decisions/pending">Abrir</Go>}>
          <DataTable
            noExport
            rows={t.decisions}
            columns={[
              { h: 'Decisão', r: (d: Row) => d.title },
              { h: 'Valor', r: (d: Row) => e0(d.amount), num: true },
              { h: 'Prazo', r: (d: Row) => <span className={d.overdue ? 'neg' : ''}>{d.dueDate ?? '—'}</span> },
            ]}
            empty="Sem decisões pendentes."
          />
        </Section>
        <Section title="⚠️ Principais riscos" actions={<Go to="/executive/risk/matrix">Matriz</Go>}>
          <DataTable
            noExport
            rows={t.risks}
            columns={[
              { h: 'Risco', r: (r: Row) => r.title },
              { h: 'Categoria', r: (r: Row) => sl(r.category) },
              { h: 'Nível', r: (r: Row) => <St s={r.level} /> },
              { h: 'P×I', r: (r: Row) => r.score, num: true },
            ]}
          />
        </Section>
        <Section title="🚀 Projetos estratégicos" actions={<Go to="/executive/projects/current">Abrir</Go>}>
          <DataTable
            noExport
            rows={t.projects}
            columns={[
              { h: '', r: (p: Row) => <Dot s={p.health} /> },
              { h: 'Projeto', r: (p: Row) => p.name },
              { h: 'Progresso', r: (p: Row) => <Progress v={p.progress} /> },
              { h: 'Fim', r: (p: Row) => p.endDate ?? '—' },
            ]}
          />
        </Section>
      </ChartGrid>
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <Go to="/">📋 Painel operacional (vendas do dia, encomendas, stocks)</Go>
      </div>
    </>
  );
}

function AlertRows({ items }: { items: Row[] }) {
  if (!items.length) return <div className="muted small">Sem alertas críticos. 👍</div>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {items.map((a, i) => (
        <div key={i} className="alert-item row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <span>{SEV_ICON[a.severity]}</span>
          <div style={{ flex: 1 }}>
            <span className="muted small">{a.area} · </span>
            <Go to={a.link}>{a.title}</Go>
            <div className="muted small">{a.detail}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Alerts() {
  const { data = [] } = useEx<Row[]>('alerts');
  const [f, setF] = useState('');
  const areas = [...new Set(data.map((a) => a.area))];
  const rows = data.filter((a) => !f || a.area === f || a.severity === f);
  return (
    <>
      <PageHead title="🚨 Alertas críticos" sub="Resultados, dívida, liquidez, clientes, riscos, contratos, licenças, seguros, obrigações, RGPD e projetos" />
      <KpiGrid>
        <Kpi label="Críticos" value={data.filter((a) => a.severity === 'CRITICO').length} fmt={i0} tone="bad" onClick={() => setF('CRITICO')} />
        <Kpi label="Altos" value={data.filter((a) => a.severity === 'ALTO').length} fmt={i0} tone="warn" onClick={() => setF('ALTO')} />
        <Kpi label="Médios" value={data.filter((a) => a.severity === 'MEDIO').length} fmt={i0} onClick={() => setF('MEDIO')} />
      </KpiGrid>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <button className={`btn small ${!f ? 'primary' : ''}`} onClick={() => setF('')}>
          Todos
        </button>
        {areas.map((a) => (
          <button key={a} className={`btn small ${f === a ? 'primary' : ''}`} onClick={() => setF(a)}>
            {a}
          </button>
        ))}
      </div>
      <DataTable
        rows={rows}
        exportTitle="Alertas críticos"
        columns={[
          { h: 'Nível', r: (a: Row) => <St s={a.severity} /> },
          { h: 'Área', r: (a: Row) => a.area },
          { h: 'Alerta', r: (a: Row) => <Go to={a.link}>{a.title}</Go> },
          { h: 'Detalhe', r: (a: Row) => <span className="small">{a.detail}</span> },
        ]}
        empty="Sem alertas. 👍"
      />
    </>
  );
}

export function Indicators() {
  const { data } = useEx<Row>('indicators');
  const [tab, setTab] = useState<'kpi' | 'eff' | 'trend'>('kpi');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="📌 Indicadores estratégicos" sub="Valores dos últimos 12 meses comparados com os 12 meses anteriores" />
      <Tabs
        tabs={[
          ['kpi', 'Indicadores'],
          ['eff', 'Eficiência mensal'],
          ['trend', 'Tendências'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'kpi' && (
        <ChartGrid>
          {data.groups.map((g: Row) => (
            <Section key={g.title} title={g.title}>
              <DataTable
                noExport
                rows={g.rows}
                columns={[
                  { h: 'Indicador', r: (r: Row) => r.label },
                  { h: 'Atual', r: (r: Row) => <b>{unitFmt(r.value, r.unit)}</b>, num: true },
                  { h: 'Anterior', r: (r: Row) => unitFmt(r.prev, r.unit), num: true },
                  {
                    h: 'Variação',
                    r: (r: Row) =>
                      r.delta == null ? (
                        ''
                      ) : (
                        <span className={(r.direction === 'DESCER' ? -r.delta : r.delta) >= 0 ? 'pos' : 'neg'}>
                          {r.delta > 0 ? '+' : ''}
                          {unitFmt(r.delta, r.unit)}
                        </span>
                      ),
                    num: true,
                  },
                ]}
              />
            </Section>
          ))}
        </ChartGrid>
      )}
      {tab === 'eff' && (
        <ChartGrid>
          <ChartCard
            title="Vendas por colaborador (mês)"
            table={{
              rows: data.efficiency,
              columns: [
                { h: 'Mês', r: (m: Row) => m.label },
                { h: 'Colaboradores', r: (m: Row) => m.headcount, num: true },
                { h: 'Vendas/colaborador', r: (m: Row) => e0(m.salesPerHead), num: true },
              ],
            }}
          >
            <ColumnChart labels={data.efficiency.map((m: Row) => m.label)} series={[{ name: 'Vendas por colaborador', values: data.efficiency.map((m: Row) => m.salesPerHead) }]} />
          </ChartCard>
          <ChartCard title="Gastos operacionais em % das vendas">
            <LineChart
              fmt={fmtPct}
              labels={data.efficiency.map((m: Row) => m.label)}
              series={[
                { name: 'Pessoal', values: data.efficiency.map((m: Row) => m.staffPct) },
                { name: 'FSE', values: data.efficiency.map((m: Row) => m.fsePct), color: C_PREV },
                { name: 'Margem bruta', values: data.efficiency.map((m: Row) => m.grossPct), color: C_GOOD, dashed: true },
              ]}
            />
          </ChartCard>
        </ChartGrid>
      )}
      {tab === 'trend' && <TrendTable t={data.trends} />}
    </>
  );
}

export function TrendTable({ t }: { t: Row }) {
  return (
    <ChartGrid>
      {t.series.map((s: Row) => (
        <ChartCard
          key={s.key}
          title={`${s.direction === 'SUBIR' ? '📈' : s.direction === 'DESCER' ? '📉' : '➡️'} ${s.label}`}
          sub={`12 meses: ${e0(s.last12)} · homólogo ${p1(s.yoy)} · último trimestre ${p1(s.last3YoY)} · inclinação ${p1(s.slopePct)}/mês`}
        >
          <LineChart
            labels={t.labels}
            series={[
              { name: s.label, values: s.values, area: true },
              { name: 'Média móvel 3 meses', values: s.ma3, color: C_PREV, dashed: true },
            ]}
            height={180}
          />
        </ChartCard>
      ))}
    </ChartGrid>
  );
}

export function Consolidated() {
  const [y, setY] = useState(new Date().getFullYear());
  const { data } = useEx<Row>('consolidated', { year: y });
  if (!data) return <Loading />;
  const c = data.consolidated;
  return (
    <>
      <PageHead title="🧩 Resultados consolidados" sub="Grupo: empresas pelo método integral, equivalência patrimonial e eliminações entre empresas">
        <select value={y} onChange={(e) => setY(Number(e.target.value))}>
          {[0, 1, 2].map((i) => (
            <option key={i}>{new Date().getFullYear() - i}</option>
          ))}
        </select>
      </PageHead>
      <KpiGrid>
        <Kpi label="Vendas consolidadas" value={c.revenue} fmt={fmtE} sub={`eliminado ${k0(c.intercompanyEliminated)} intragrupo`} />
        <Kpi label="EBITDA consolidado" value={c.ebitda} fmt={fmtE} sub={c.revenue ? `margem ${p1((c.ebitda / c.revenue) * 100)}` : ''} />
        <Kpi label="Resultado atribuível ao grupo" value={c.netIncomeGroup} fmt={fmtE} sub={`interesses que não controlam ${k0(c.minorityInterest)}`} />
        <Kpi label="Equivalência patrimonial" value={c.equityMethodIncome} fmt={fmtE} />
        <Kpi label="Ativo consolidado" value={c.totalAssets} fmt={fmtE} />
        <Kpi label="Capital próprio" value={c.equity} fmt={fmtE} sub={`dos quais minoritários ${k0(c.minorityEquity)}`} />
        <Kpi label="Dívida líquida do grupo" value={c.netDebt} fmt={fmtE} invert />
        <Kpi label="Colaboradores do grupo" value={c.employees} fmt={i0} />
      </KpiGrid>
      <DataTable
        rows={data.rows}
        exportTitle="Resultados por empresa"
        columns={[
          {
            h: 'Empresa',
            r: (r: Row) => (
              <>
                {r.name} {r.live && <span className="badge green">dados do ERP</span>}
              </>
            ),
          },
          { h: 'Tipo', r: (r: Row) => sl(r.kind) },
          { h: '% detida', r: (r: Row) => p1(r.ownershipPct), num: true },
          { h: 'Método', r: (r: Row) => <St s={r.consolidation} /> },
          { h: 'Ano', r: (r: Row) => r.year ?? '—' },
          { h: 'Vendas', r: (r: Row) => e0(r.revenue), num: true },
          { h: 'EBITDA', r: (r: Row) => e0(r.ebitda), num: true },
          { h: 'Margem', r: (r: Row) => p1(r.ebitdaPct), num: true },
          { h: 'Resultado', r: (r: Row) => e0(r.netIncome), num: true },
          { h: 'Atribuível', r: (r: Row) => e0(r.attributable), num: true },
          { h: 'ROE', r: (r: Row) => p1(r.roe), num: true },
          { h: 'Dívida líquida', r: (r: Row) => e0(r.netDebt), num: true },
        ]}
      />
      <Note>{data.note} As contas das outras empresas são registadas em Gestão empresarial › Empresas e participações.</Note>
    </>
  );
}

export function Scorecard() {
  const { data } = useEx<Row>('scorecard');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🏁 Executive Scorecard" sub="Todos os KPIs e OKRs com semáforo face à meta">
        <Go to="/executive/strategy/kpis">✏️ Gerir KPIs</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Pontuação global" value={data.score} fmt={(v) => `${i0(v)}/100`} tone={data.score < 50 ? 'bad' : data.score < 75 ? 'warn' : 'good'} />
        <Kpi label="🟢 Na meta" value={data.kpis.filter((k: Row) => k.status === 'VERDE').length} fmt={i0} />
        <Kpi label="🟡 Atenção" value={data.kpis.filter((k: Row) => k.status === 'AMARELO').length} fmt={i0} />
        <Kpi label="🔴 Fora da meta" value={data.kpis.filter((k: Row) => k.status === 'VERMELHO').length} fmt={i0} />
      </KpiGrid>
      <DataTable
        rows={data.kpis}
        exportTitle="Executive Scorecard"
        columns={[
          { h: '', r: (k: Row) => <Dot s={k.status} /> },
          { h: 'Código', r: (k: Row) => k.code },
          {
            h: 'Indicador',
            r: (k: Row) => (
              <>
                {k.name} {k.kind === 'KR' && <span className="badge teal">OKR</span>}
              </>
            ),
          },
          { h: 'Perspetiva', r: (k: Row) => PERSP[k.perspective] },
          { h: 'Valor', r: (k: Row) => <b>{unitFmt(k.value, k.unit)}</b>, num: true },
          { h: 'Meta', r: (k: Row) => unitFmt(k.target, k.unit), num: true },
          {
            h: 'Progresso',
            r: (k: Row) => (k.progress == null ? '—' : <Progress v={k.progress} tone={k.status === 'VERDE' ? 'good' : k.status === 'AMARELO' ? 'warn' : 'bad'} />),
          },
          { h: 'Fonte', r: (k: Row) => (k.auto ? <span className="small">ERP: {k.metricLabel}</span> : <span className="small muted">manual</span>) },
          { h: 'Responsável', r: (k: Row) => k.owner },
        ]}
      />
    </>
  );
}

// ───────────── GESTÃO EMPRESARIAL ─────────────

const KIND = o(['MAE', 'SUBSIDIARIA', 'ASSOCIADA', 'PARTICIPADA', 'EMPREENDIMENTO_CONJUNTO', 'SUCURSAL']);
const CONS = o(['INTEGRAL', 'EQUIVALENCIA', 'CUSTO', 'NAO_CONSOLIDA']);

export function Entities() {
  const [tab, setTab] = useState<'e' | 'f'>('e');
  return tab === 'e' ? (
    <ExCrud
      entity="entities"
      title="🏢 Empresas e participações"
      sub="Empresas do grupo, participadas e associadas, com a % detida e o método de consolidação"
      head={
        <Tabs
          tabs={
            [
              ['e', 'Empresas'],
              ['f', 'Contas anuais'],
            ] as Array<['e' | 'f', string]>
          }
          value={tab}
          onChange={setTab}
        />
      }
      filters={['q', { k: 'kind', label: 'Tipo', options: KIND }]}
      newLabel="➕ Nova empresa"
      columns={[
        {
          h: 'Empresa',
          r: (r) => (
            <>
              {r.name} {r.isCurrent && <span className="badge green">esta empresa</span>}
            </>
          ),
        },
        { h: 'NIF', r: (r) => r.taxId },
        { h: 'Tipo', r: (r) => <St s={r.kind} /> },
        { h: 'Detida por', r: (r) => r.parentName || '—' },
        { h: '% capital', r: (r) => p1(r.ownershipPct), num: true },
        { h: '% votos', r: (r) => p1(r.votingPct), num: true },
        { h: 'Consolidação', r: (r) => sl(r.consolidation) },
        { h: 'Atividade', r: (r) => <span className="small">{r.activity}</span> },
        { h: 'Custo de aquisição', r: (r) => e0(r.acquisitionCost), num: true },
      ]}
      fields={[
        { k: 'name', label: 'Denominação', req: true, span: true },
        { k: 'taxId', label: 'NIF' },
        { k: 'kind', label: 'Tipo', type: 'select', options: KIND, req: true },
        { k: 'parentId', label: 'Detida por', ...ref('entities') },
        { k: 'ownershipPct', label: '% do capital detida', type: 'number' },
        { k: 'votingPct', label: '% dos direitos de voto', type: 'number' },
        {
          k: 'consolidation',
          label: 'Método de consolidação',
          type: 'select',
          options: CONS,
          req: true,
          hint: 'Integral: controlo (>50%); equivalência: influência significativa (20–50%); custo: participação financeira',
        },
        { k: 'country', label: 'País' },
        { k: 'activity', label: 'Atividade' },
        { k: 'cae', label: 'CAE' },
        { k: 'shareCapital', label: 'Capital social', type: 'number' },
        { k: 'acquisitionDate', label: 'Data de aquisição', type: 'date' },
        { k: 'acquisitionCost', label: 'Custo de aquisição', type: 'number' },
        { k: 'dividendsReceived', label: 'Dividendos recebidos (último ano)', type: 'number' },
        { k: 'isCurrent', label: 'É a empresa deste ERP', type: 'bool', hint: 'Os valores vêm da contabilidade' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  ) : (
    <ExCrud
      entity="entityFinancials"
      title="🏢 Contas anuais das participadas"
      sub="Valores das demonstrações financeiras de cada empresa (as desta empresa vêm da contabilidade)"
      head={
        <Tabs
          tabs={
            [
              ['e', 'Empresas'],
              ['f', 'Contas anuais'],
            ] as Array<['e' | 'f', string]>
          }
          value={tab}
          onChange={setTab}
        />
      }
      newLabel="➕ Novas contas"
      columns={[
        { h: 'Empresa', r: (r) => r.entityName },
        { h: 'Ano', r: (r) => r.year },
        { h: 'Vendas', r: (r) => e0(r.revenue), num: true },
        { h: 'EBITDA', r: (r) => e0(r.ebitda), num: true },
        { h: 'Resultado', r: (r) => e0(r.netIncome), num: true },
        { h: 'Ativo', r: (r) => e0(r.totalAssets), num: true },
        { h: 'Capital próprio', r: (r) => e0(r.equity), num: true },
        { h: 'Dívida líquida', r: (r) => e0(r.netDebt), num: true },
        { h: 'Vendas intragrupo', r: (r) => e0(r.intercompanySales), num: true },
      ]}
      fields={[
        { k: 'entityId', label: 'Empresa', ...ref('entities'), req: true },
        { k: 'year', label: 'Ano', type: 'number', req: true, def: new Date().getFullYear() - 1 },
        { k: 'revenue', label: 'Vendas e serviços', type: 'number' },
        { k: 'ebitda', label: 'EBITDA', type: 'number' },
        { k: 'ebit', label: 'EBIT', type: 'number' },
        { k: 'netIncome', label: 'Resultado líquido', type: 'number' },
        { k: 'totalAssets', label: 'Total do ativo', type: 'number' },
        { k: 'equity', label: 'Capital próprio', type: 'number' },
        { k: 'netDebt', label: 'Dívida líquida', type: 'number' },
        { k: 'employees', label: 'Colaboradores', type: 'number' },
        { k: 'intercompanySales', label: 'Vendas a empresas do grupo', type: 'number', hint: 'Eliminadas na consolidação' },
      ]}
    />
  );
}

const SITE_KIND = { SEDE: 'Sede', LOJA: 'Loja', ARMAZEM: 'Armazém', ESCRITORIO: 'Escritório', FABRICA: 'Fábrica', FILIAL: 'Filial', OUTRO: 'Outro' };
export function Sites() {
  return (
    <ExCrud
      entity="sites"
      title="📍 Estabelecimentos"
      sub="Sede, lojas, armazéns e filiais, com área, pessoas, custo de ocupação e objetivo de vendas"
      filters={['q', { k: 'kind', label: 'Tipo', options: SITE_KIND }]}
      newLabel="➕ Novo estabelecimento"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Estabelecimentos" value={rows.length} fmt={i0} />
          <Kpi label="Área total" value={rows.reduce((t, r) => t + (Number(r.areaM2) || 0), 0)} fmt={(v) => `${i0(v)} m²`} />
          <Kpi label="Rendas anuais" value={rows.reduce((t, r) => t + (Number(r.monthlyRent) || 0) * 12, 0)} fmt={fmtE} />
          <Kpi label="Pessoas" value={rows.reduce((t, r) => t + (Number(r.employees) || 0), 0)} fmt={i0} />
        </KpiGrid>
      )}
      columns={[
        { h: 'Estabelecimento', r: (r) => r.name },
        { h: 'Tipo', r: (r) => SITE_KIND[r.kind as keyof typeof SITE_KIND] ?? r.kind },
        { h: 'Localidade', r: (r) => r.city },
        { h: 'Empresa', r: (r) => r.entityName },
        { h: 'Unidade', r: (r) => r.unitName },
        { h: 'Área', r: (r) => (r.areaM2 ? `${i0(r.areaM2)} m²` : '—'), num: true },
        { h: 'Pessoas', r: (r) => r.employees ?? '—', num: true },
        { h: 'Ocupação', r: (r) => sl(r.ownership) || r.ownership },
        { h: 'Renda/mês', r: (r) => e0(r.monthlyRent), num: true },
        { h: 'Objetivo de vendas', r: (r) => e0(r.revenueTarget), num: true },
      ]}
      fields={[
        { k: 'name', label: 'Nome', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: SITE_KIND, req: true },
        { k: 'entityId', label: 'Empresa', ...ref('entities') },
        { k: 'unitId', label: 'Unidade de negócio', ...ref('units') },
        { k: 'address', label: 'Morada', span: true },
        { k: 'postalCode', label: 'Código postal' },
        { k: 'city', label: 'Localidade' },
        { k: 'areaM2', label: 'Área (m²)', type: 'number' },
        { k: 'employees', label: 'Pessoas', type: 'number' },
        { k: 'ownership', label: 'Ocupação', type: 'select', options: { PROPRIO: 'Próprio', ARRENDADO: 'Arrendado', LEASING: 'Leasing', CEDIDO: 'Cedido' }, req: true },
        { k: 'monthlyRent', label: 'Renda mensal', type: 'number' },
        { k: 'revenueTarget', label: 'Objetivo de vendas anual', type: 'number' },
        { k: 'manager', label: 'Responsável' },
        { k: 'openedAt', label: 'Abertura', type: 'date' },
        { k: 'active', label: 'Ativo', type: 'bool', def: true },
      ]}
    />
  );
}

export function Units() {
  return (
    <ExCrud
      entity="units"
      title="🧭 Unidades de negócio"
      sub="Cada unidade agrupa centros de lucro/custo do Controlo de gestão: os valores reais vêm daí"
      newLabel="➕ Nova unidade"
      columns={[
        { h: 'Código', r: (r) => r.code },
        { h: 'Unidade', r: (r) => r.name },
        { h: 'Empresa', r: (r) => r.entityName },
        { h: 'Responsável', r: (r) => r.manager },
        { h: 'Centros', r: (r) => (r.centerCodes ?? []).join(', ') },
        { h: 'Objetivo de vendas', r: (r) => e0(r.revenueTarget), num: true },
        { h: 'Objetivo de EBITDA', r: (r) => e0(r.ebitdaTarget), num: true },
      ]}
      fields={[
        { k: 'code', label: 'Código', req: true },
        { k: 'name', label: 'Nome', req: true },
        { k: 'entityId', label: 'Empresa', ...ref('entities') },
        { k: 'manager', label: 'Responsável' },
        { k: 'centerCodes', label: 'Códigos dos centros (separados por ;)', hint: 'Ex.: CL1; CL4 — ver Financeiro › Controlo de gestão › Centros' },
        { k: 'revenueTarget', label: 'Objetivo de vendas', type: 'number' },
        { k: 'ebitdaTarget', label: 'Objetivo de EBITDA', type: 'number' },
        { k: 'description', label: 'Descrição', type: 'textarea' },
      ]}
    >
      <Note>
        Os resultados por unidade estão em <Go to="/executive/perf/units">Business Performance › Desempenho por unidade de negócio</Go>.
      </Note>
    </ExCrud>
  );
}

export function RespCenters() {
  const K = { CUSTO: 'Centro de custo', PROVEITO: 'Centro de proveitos', RESULTADO: 'Centro de resultados', INVESTIMENTO: 'Centro de investimento' };
  return (
    <ExCrud
      entity="respCenters"
      title="🎯 Centros de responsabilidade"
      sub="Quem responde por custos, proveitos, resultados ou investimentos, e com que orçamento"
      newLabel="➕ Novo centro"
      columns={[
        { h: 'Código', r: (r) => r.code },
        { h: 'Centro', r: (r) => r.name },
        { h: 'Tipo', r: (r) => K[r.kind as keyof typeof K] },
        { h: 'Unidade', r: (r) => r.unitName },
        { h: 'Depende de', r: (r) => r.parentName },
        { h: 'Responsável', r: (r) => r.manager },
        { h: 'Centro no controlo de gestão', r: (r) => r.centerCode },
        { h: 'Orçamento', r: (r) => e0(r.budget), num: true },
      ]}
      fields={[
        { k: 'code', label: 'Código', req: true },
        { k: 'name', label: 'Nome', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: K, req: true },
        { k: 'unitId', label: 'Unidade de negócio', ...ref('units') },
        { k: 'parentId', label: 'Depende de', ...ref('respCenters') },
        { k: 'manager', label: 'Responsável' },
        { k: 'centerCode', label: 'Código do centro no controlo de gestão' },
        { k: 'budget', label: 'Orçamento anual', type: 'number' },
      ]}
    />
  );
}

function Tree({ nodes, parent, render }: { nodes: Row[]; parent: string | null; render: (n: Row) => React.ReactNode }) {
  const kids = nodes.filter((n) => (n.parentId ?? null) === parent);
  if (!kids.length) return null;
  return (
    <ul className="org-tree">
      {kids.map((n) => (
        <li key={n.id}>
          <div className="org-node">{render(n)}</div>
          <Tree nodes={nodes} parent={n.id} render={render} />
        </li>
      ))}
    </ul>
  );
}

export function Structure() {
  const { data: ents = [] } = useEx<Row[]>('/exec/r/entities');
  const ids = new Set(ents.map((e) => e.id));
  const roots = ents.map((e) => (e.parentId && ids.has(e.parentId) ? e : { ...e, parentId: null }));
  return (
    <>
      <PageHead title="🏛️ Estrutura societária" sub="Quem detém quem, com a % do capital e o método de consolidação">
        <Go to="/executive/org/entities">✏️ Empresas e participações</Go>
      </PageHead>
      <section className="card" style={{ overflowX: 'auto' }}>
        <Tree
          nodes={roots}
          parent={null}
          render={(n) => (
            <>
              <b>{n.name}</b>
              <div className="small">
                <St s={n.kind} /> {n.ownershipPct != null && <b>{p1(n.ownershipPct)}</b>}
              </div>
              <div className="muted small">
                {sl(n.consolidation)}
                {n.taxId ? ` · NIF ${n.taxId}` : ''}
              </div>
            </>
          )}
        />
        {!ents.length && <div className="muted">Registe as empresas em Empresas e participações.</div>}
      </section>
      <ChartGrid>
        <ChartCard title="Peso das participações (custo de aquisição)">
          <MixBar parts={ents.filter((e) => e.acquisitionCost).map((e) => ({ label: e.name, value: Number(e.acquisitionCost) }))} />
        </ChartCard>
        <Section title="Por método de consolidação">
          <KV rows={Object.entries(CONS).map(([k, v]) => [v, ents.filter((e) => e.consolidation === k).length])} />
        </Section>
      </ChartGrid>
    </>
  );
}

export function CorporateChart() {
  const { data: ents = [] } = useEx<Row[]>('/exec/r/entities');
  const { data: units = [] } = useEx<Row[]>('/exec/r/units');
  const { data: sites = [] } = useEx<Row[]>('/exec/r/sites');
  const { data: bodies = [] } = useEx<Row[]>('/exec/r/bodies');
  const { data: rcs = [] } = useEx<Row[]>('/exec/r/respCenters');
  const me = ents.find((e) => e.isCurrent);
  const active = bodies.filter((b) => !b.endDate || b.endDate >= new Date().toISOString().slice(0, 10));
  return (
    <>
      <PageHead title="🗂️ Organograma empresarial" sub="Órgãos sociais, unidades de negócio, centros de responsabilidade e estabelecimentos" />
      <section className="card" style={{ overflowX: 'auto' }}>
        <ul className="org-tree">
          <li>
            <div className="org-node">
              <b>{me?.name ?? 'Empresa'}</b>
              <div className="muted small">
                {active
                  .filter((b) => ['GERENCIA', 'CONSELHO_ADMINISTRACAO'].includes(b.body))
                  .map((b) => b.name)
                  .join(' · ')}
              </div>
            </div>
            <ul className="org-tree">
              {[...new Set(active.filter((b) => !['GERENCIA', 'CONSELHO_ADMINISTRACAO'].includes(b.body)).map((b) => b.body))].map((b) => (
                <li key={b}>
                  <div className="org-node">
                    <b>{BODY[b] ?? b}</b>
                    {active
                      .filter((x) => x.body === b)
                      .map((x) => (
                        <div key={x.id} className="muted small">
                          {x.name}
                        </div>
                      ))}
                  </div>
                </li>
              ))}
              {units
                .filter((u) => !u.entityId || u.entityId === me?.id)
                .map((u) => (
                  <li key={u.id}>
                    <div className="org-node">
                      <b>{u.name}</b>
                      <div className="muted small">{u.manager}</div>
                    </div>
                    <ul className="org-tree">
                      {rcs
                        .filter((r) => r.unitId === u.id && !r.parentId)
                        .map((r) => (
                          <li key={r.id}>
                            <div className="org-node">
                              🎯 {r.name}
                              <div className="muted small">{r.manager}</div>
                            </div>
                          </li>
                        ))}
                      {sites
                        .filter((s) => s.unitId === u.id)
                        .map((s) => (
                          <li key={s.id}>
                            <div className="org-node">
                              📍 {s.name}
                              <div className="muted small">
                                {s.city} · {s.employees ?? 0} pessoas
                              </div>
                            </div>
                          </li>
                        ))}
                    </ul>
                  </li>
                ))}
            </ul>
          </li>
        </ul>
      </section>
      <Note>
        O organograma das pessoas está em <Go to="/rh/organizacao/organograma">Recursos humanos › Organograma</Go>.
      </Note>
    </>
  );
}
