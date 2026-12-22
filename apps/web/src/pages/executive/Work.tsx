import { useState } from 'react';
import { C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtPct, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { DataTable, Field, Loading, PageHead } from '../../components/ui';
import { post } from '../../lib/api';
import { BODY, Dot, e0, ExCrud, ExFile, Go, i0, k0, KV, Note, o, p1, PERSP, Progress, ref, RISK_CAT, type Row, Section, sl, St, unitFmt, useEx, x2 } from './common';
import { TrendTable } from './Dash';

const fE = (v: number) => k0(v);
const today = () => new Date().toISOString().slice(0, 10);

// ───────────── PROJETOS ESTRATÉGICOS ─────────────

const PRJ_ST = o(['PROPOSTO', 'APROVADO', 'EM_CURSO', 'SUSPENSO', 'CONCLUIDO', 'CANCELADO']);
const HEALTH = { VERDE: '🟢 No caminho', AMARELO: '🟡 Atenção', VERMELHO: '🔴 Em risco' };
const prjFields = [
  { k: 'code', label: 'Código' },
  { k: 'name', label: 'Projeto', req: true, span: true },
  { k: 'objectiveId', label: 'Objetivo estratégico', ...ref('objectives', (r) => r.title) },
  { k: 'unitId', label: 'Unidade de negócio', ...ref('units') },
  { k: 'sponsor', label: 'Patrocinador' },
  { k: 'manager', label: 'Gestor do projeto' },
  { k: 'team', label: 'Equipa', span: true },
  { k: 'startDate', label: 'Início', type: 'date' as const },
  { k: 'endDate', label: 'Fim previsto', type: 'date' as const },
  { k: 'budget', label: 'Orçamento total (€)', type: 'number' as const },
  { k: 'capex', label: 'Do qual CAPEX (€)', type: 'number' as const },
  { k: 'expectedBenefit', label: 'Benefício anual esperado (€)', type: 'number' as const },
  { k: 'actualBenefit', label: 'Benefício anual obtido (€)', type: 'number' as const },
  { k: 'status', label: 'Estado', type: 'select' as const, options: PRJ_ST, req: true },
  { k: 'progress', label: 'Progresso (%)', type: 'number' as const, def: 0 },
  { k: 'health', label: 'Saúde', type: 'select' as const, options: HEALTH, req: true },
  { k: 'goals', label: 'Objetivos do projeto', type: 'textarea' as const },
  { k: 'results', label: 'Resultados obtidos', type: 'textarea' as const },
  { k: 'description', label: 'Descrição', type: 'textarea' as const },
];

function useProjects() {
  const { data: projects = [] } = useEx<Row[]>('/exec/r/projects');
  const { data: costs = [] } = useEx<Row[]>('/exec/r/projectCosts');
  const { data: ms = [] } = useEx<Row[]>('/exec/r/milestones');
  return projects.map((p): Row => {
    const c = costs.filter((x) => x.projectId === p.id);
    const m = ms.filter((x) => x.projectId === p.id);
    const spent = c.reduce((t, x) => t + (Number(x.amount) || 0), 0);
    return {
      ...p,
      spent,
      capexSpent: c.filter((x) => x.kind === 'CAPEX').reduce((t, x) => t + (Number(x.amount) || 0), 0),
      budgetUsed: p.budget ? (spent / p.budget) * 100 : null,
      milestones: m.length,
      milestonesDone: m.filter((x) => x.doneDate).length,
      milestonesLate: m.filter((x) => x.late).length,
    };
  });
}

export function CurrentProjects() {
  const rows = useProjects();
  const live = rows.filter((p) => !['CONCLUIDO', 'CANCELADO'].includes(p.status));
  return (
    <ExCrud
      entity="projects"
      title="🚀 Projetos estratégicos em curso"
      sub="Carteira de projetos ligados aos objetivos do plano estratégico"
      newLabel="➕ Novo projeto"
      filters={['q', { k: 'status', label: 'Estado', options: PRJ_ST }]}
      head={
        <KpiGrid>
          <Kpi label="Projetos ativos" value={live.length} fmt={i0} />
          <Kpi label="Em risco" value={live.filter((p) => p.health === 'VERMELHO').length} fmt={i0} tone={live.some((p) => p.health === 'VERMELHO') ? 'bad' : 'good'} />
          <Kpi label="Orçamento ativo" value={live.reduce((t, p) => t + (Number(p.budget) || 0), 0)} fmt={fE} />
          <Kpi label="Gasto" value={live.reduce((t, p) => t + p.spent, 0)} fmt={fE} />
          <Kpi label="Benefício anual esperado" value={live.reduce((t, p) => t + (Number(p.expectedBenefit) || 0), 0)} fmt={fE} />
        </KpiGrid>
      }
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Projeto', r: (r) => <b>{r.name}</b> },
        { h: 'Objetivo', r: (r) => <span className="small">{r.objectiveName}</span> },
        { h: 'Gestor', r: (r) => r.manager },
        { h: 'Fim', r: (r) => r.endDate ?? '—' },
        { h: 'Orçamento', r: (r) => e0(r.budget), num: true },
        { h: 'Progresso', r: (r) => <Progress v={r.progress} tone={r.health === 'VERMELHO' ? 'bad' : r.health === 'AMARELO' ? 'warn' : 'good'} /> },
        { h: 'Saúde', r: (r) => HEALTH[r.health as keyof typeof HEALTH] },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
      fields={prjFields}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

export function Timeline() {
  const rows = useProjects().filter((p) => p.startDate && p.endDate && p.status !== 'CANCELADO');
  const { data: ms = [] } = useEx<Row[]>('/exec/r/milestones');
  if (!rows.length)
    return (
      <>
        <PageHead title="🗓️ Cronogramas" />
        <div className="card muted">Registe projetos com datas de início e fim.</div>
      </>
    );
  const min = Math.min(...rows.map((p) => Date.parse(p.startDate)));
  const max = Math.max(...rows.map((p) => Date.parse(p.endDate)), Date.now());
  const pos = (d: string | number) => ((Number(typeof d === 'string' ? Date.parse(d) : d) - min) / (max - min || 1)) * 100;
  const years: number[] = [];
  for (let y = new Date(min).getFullYear(); y <= new Date(max).getFullYear(); y++) years.push(y);
  return (
    <>
      <PageHead title="🗓️ Cronogramas" sub="Calendário dos projetos estratégicos com os marcos (◆) e a data de hoje" />
      <div className="card gantt">
        <div className="gantt-head">
          {years.map((y) => (
            <span key={y} style={{ left: `${Math.max(0, pos(`${y}-01-01`))}%` }}>
              {y}
            </span>
          ))}
        </div>
        {rows.map((p) => (
          <div key={p.id} className="gantt-row">
            <div className="gantt-label small">
              <Dot s={p.health} /> {p.name}
            </div>
            <div className="gantt-track">
              <div
                className={`gantt-bar h-${String(p.health).toLowerCase()}`}
                style={{ left: `${pos(p.startDate)}%`, width: `${Math.max(1, pos(p.endDate) - pos(p.startDate))}%` }}
              >
                <span style={{ width: `${p.progress ?? 0}%` }} />
              </div>
              {ms
                .filter((m) => m.projectId === p.id && m.dueDate)
                .map((m) => (
                  <i
                    key={m.id}
                    className={`gantt-ms ${m.doneDate ? 'done' : m.late ? 'late' : ''}`}
                    style={{ left: `${pos(m.dueDate)}%` }}
                    title={`${m.title} · ${m.dueDate}${m.doneDate ? ' ✔' : ''}`}
                  />
                ))}
              <b className="gantt-today" style={{ left: `${pos(Date.now())}%` }} />
            </div>
          </div>
        ))}
      </div>
      <Note>A barra mostra a duração prevista; o preenchimento, o progresso. Marcos: ◆ verde concluído, vermelho em atraso.</Note>
    </>
  );
}

export function Owners() {
  const rows = useProjects();
  const by = new Map<string, Row>();
  for (const p of rows) {
    const k = p.manager || '(sem gestor)';
    const x = by.get(k) ?? { manager: k, projects: 0, active: 0, budget: 0, red: 0, late: 0, list: [] as string[] };
    x.projects++;
    if (!['CONCLUIDO', 'CANCELADO'].includes(p.status)) x.active++;
    x.budget += Number(p.budget) || 0;
    if (p.health === 'VERMELHO') x.red++;
    x.late += p.milestonesLate;
    x.list.push(p.name);
    by.set(k, x);
  }
  return (
    <>
      <PageHead title="👤 Responsáveis" sub="Carga de projetos por gestor e patrocinador" />
      <DataTable
        rows={[...by.values()]}
        exportTitle="Responsáveis dos projetos"
        columns={[
          { h: 'Gestor', r: (x: Row) => <b>{x.manager}</b> },
          { h: 'Projetos', r: (x: Row) => x.projects, num: true },
          { h: 'Ativos', r: (x: Row) => x.active, num: true },
          { h: 'Orçamento', r: (x: Row) => e0(x.budget), num: true },
          { h: 'Em risco', r: (x: Row) => x.red || '—', num: true },
          { h: 'Marcos em atraso', r: (x: Row) => x.late || '—', num: true },
          { h: 'Projetos', r: (x: Row) => <span className="small">{x.list.join(' · ')}</span> },
        ]}
      />
      <h3>Patrocinadores e equipas</h3>
      <DataTable
        rows={rows}
        noExport
        columns={[
          { h: 'Projeto', r: (p: Row) => p.name },
          { h: 'Patrocinador', r: (p: Row) => p.sponsor },
          { h: 'Gestor', r: (p: Row) => p.manager },
          { h: 'Equipa', r: (p: Row) => <span className="small">{p.team}</span> },
          { h: 'Unidade', r: (p: Row) => p.unitName },
        ]}
      />
    </>
  );
}

export function ProjectBudgets() {
  const rows = useProjects();
  return (
    <ExCrud
      entity="projectCosts"
      title="💶 Orçamentos dos projetos"
      sub="Orçamento vs. gasto (CAPEX e OPEX) de cada projeto"
      newLabel="➕ Novo custo"
      head={
        <>
          <ChartCard title="Orçamento vs. gasto">
            <ColumnChart
              labels={rows.map((p) => p.code || p.name.slice(0, 18))}
              series={[
                { name: 'Orçamento', values: rows.map((p) => p.budget), color: C_PREV },
                { name: 'Gasto', values: rows.map((p) => p.spent), color: C_CUR },
              ]}
            />
          </ChartCard>
          <DataTable
            rows={rows}
            exportTitle="Orçamentos dos projetos"
            columns={[
              { h: 'Projeto', r: (p: Row) => p.name },
              { h: 'Orçamento', r: (p: Row) => e0(p.budget), num: true },
              { h: 'Gasto', r: (p: Row) => e0(p.spent), num: true },
              { h: 'Do qual CAPEX', r: (p: Row) => e0(p.capexSpent), num: true },
              { h: 'Por gastar', r: (p: Row) => e0((Number(p.budget) || 0) - p.spent), num: true },
              { h: 'Execução', r: (p: Row) => <Progress v={p.budgetUsed} tone={p.budgetUsed > 100 ? 'bad' : p.budgetUsed > (p.progress ?? 0) + 15 ? 'warn' : 'good'} /> },
              { h: 'Progresso', r: (p: Row) => p1(p.progress), num: true },
            ]}
          />
          <h3>Custos registados</h3>
        </>
      }
      columns={[
        { h: 'Data', r: (r) => r.date },
        { h: 'Projeto', r: (r) => r.projectName },
        { h: 'Descrição', r: (r) => r.description },
        { h: 'Tipo', r: (r) => r.kind },
        { h: 'Valor', r: (r) => e0(r.amount), num: true },
      ]}
      fields={[
        { k: 'projectId', label: 'Projeto', ...ref('projects'), req: true },
        { k: 'date', label: 'Data', type: 'date', def: today() },
        { k: 'description', label: 'Descrição', span: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: { CAPEX: 'CAPEX — investimento', OPEX: 'OPEX — gasto operacional' }, req: true },
        { k: 'amount', label: 'Valor (€)', type: 'number' },
      ]}
    />
  );
}

export function ProjectResults() {
  const rows = useProjects();
  return (
    <>
      <PageHead title="🎯 Objetivos e resultados" sub="O que cada projeto se propôs alcançar e o que já entregou" />
      <KpiGrid>
        <Kpi label="Benefício anual esperado" value={rows.reduce((t, p) => t + (Number(p.expectedBenefit) || 0), 0)} fmt={fE} />
        <Kpi label="Benefício anual obtido" value={rows.reduce((t, p) => t + (Number(p.actualBenefit) || 0), 0)} fmt={fE} />
        <Kpi label="Concluídos" value={rows.filter((p) => p.status === 'CONCLUIDO').length} fmt={i0} />
      </KpiGrid>
      <DataTable
        rows={rows}
        exportTitle="Objetivos e resultados dos projetos"
        columns={[
          { h: 'Projeto', r: (p: Row) => <b>{p.name}</b> },
          { h: 'Objetivo estratégico', r: (p: Row) => <span className="small">{p.objectiveName}</span> },
          { h: 'Objetivos do projeto', r: (p: Row) => <span className="small">{p.goals}</span> },
          { h: 'Resultados', r: (p: Row) => <span className="small">{p.results || '—'}</span> },
          { h: 'Benefício esperado', r: (p: Row) => e0(p.expectedBenefit), num: true },
          { h: 'Obtido', r: (p: Row) => e0(p.actualBenefit), num: true },
          { h: 'Retorno', r: (p: Row) => p1(p.budget && p.actualBenefit ? (p.actualBenefit / p.budget) * 100 : null), num: true },
          { h: 'Estado', r: (p: Row) => <St s={p.status} /> },
        ]}
      />
    </>
  );
}

export function Milestones() {
  return (
    <ExCrud
      entity="milestones"
      title="🏁 Marcos e prazos"
      sub="Entregáveis intermédios dos projetos com data prevista e data de conclusão"
      newLabel="➕ Novo marco"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Marcos" value={rows.length} fmt={i0} />
          <Kpi label="Concluídos" value={rows.filter((r) => r.doneDate).length} fmt={i0} />
          <Kpi label="Em atraso" value={rows.filter((r) => r.late).length} fmt={i0} tone={rows.some((r) => r.late) ? 'bad' : 'good'} />
          <Kpi
            label="Nos próximos 30 dias"
            value={rows.filter((r) => !r.doneDate && r.dueDate && r.dueDate >= today() && Date.parse(r.dueDate) - Date.now() <= 30 * 86400000).length}
            fmt={i0}
          />
        </KpiGrid>
      )}
      columns={[
        { h: 'Prazo', r: (r) => <span className={r.late ? 'neg' : ''}>{r.dueDate ?? '—'}</span> },
        { h: 'Marco', r: (r) => r.title },
        { h: 'Projeto', r: (r) => r.projectName },
        { h: 'Entregável', r: (r) => <span className="small">{r.deliverable}</span> },
        { h: 'Responsável', r: (r) => r.owner },
        { h: 'Concluído', r: (r) => (r.doneDate ? `✅ ${r.doneDate}` : r.late ? <span className="badge red">Em atraso</span> : '—') },
      ]}
      fields={[
        { k: 'projectId', label: 'Projeto', ...ref('projects'), req: true },
        { k: 'title', label: 'Marco', req: true, span: true },
        { k: 'dueDate', label: 'Data prevista', type: 'date' },
        { k: 'doneDate', label: 'Data de conclusão', type: 'date' },
        { k: 'owner', label: 'Responsável' },
        { k: 'deliverable', label: 'Entregável', span: true },
      ]}
    />
  );
}

// ───────────── DECISÕES E APROVAÇÕES ─────────────

const DEC_KIND = o(['INVESTIMENTO', 'FINANCEIRA', 'ESTRATEGICA', 'COMERCIAL', 'RH', 'OPERACIONAL', 'SOCIETARIA']);
const DEC_ST = o(['PENDENTE', 'APROVADA', 'REJEITADA', 'ADIADA']);
const decFields = (kind?: string) => [
  { k: 'title', label: 'Decisão / pedido', req: true, span: true },
  { k: 'kind', label: 'Tipo', type: 'select' as const, options: DEC_KIND, req: true, def: kind },
  { k: 'amount', label: 'Montante (€)', type: 'number' as const },
  { k: 'requestedBy', label: 'Pedido por' },
  { k: 'requestedAt', label: 'Data do pedido', type: 'date' as const, def: today() },
  { k: 'dueDate', label: 'Decidir até', type: 'date' as const },
  { k: 'approver', label: 'Quem aprova' },
  { k: 'options', label: 'Alternativas e fundamentação do pedido', type: 'textarea' as const },
  { k: 'status', label: 'Estado', type: 'select' as const, options: DEC_ST, req: true },
  { k: 'decidedAt', label: 'Data da decisão', type: 'date' as const },
  { k: 'rationale', label: 'Fundamento da decisão', type: 'textarea' as const },
  { k: 'meetingId', label: 'Reunião / ata', ...ref('meetings', (r) => `${r.date} ${r.title}`) },
  { k: 'investmentId', label: 'Investimento', ...ref('investments') },
  { k: 'projectId', label: 'Projeto', ...ref('projects') },
];
const decCols = [
  { h: 'N.º', r: (r: Row) => r.number },
  { h: 'Decisão', r: (r: Row) => r.title },
  { h: 'Tipo', r: (r: Row) => sl(r.kind) },
  { h: 'Montante', r: (r: Row) => e0(r.amount), num: true },
  { h: 'Pedido por', r: (r: Row) => r.requestedBy },
  { h: 'Aprovador', r: (r: Row) => r.approver },
  { h: 'Prazo', r: (r: Row) => <span className={r.overdue ? 'neg' : ''}>{r.dueDate ?? '—'}</span> },
  { h: 'Estado', r: (r: Row) => <St s={r.status} /> },
];
function DecisionPage(p: { title: string; sub: string; params?: Record<string, string>; kind?: string; extraCols?: typeof decCols }) {
  return (
    <ExCrud
      entity="decisions"
      title={p.title}
      sub={p.sub}
      params={p.params}
      filters={[
        'q',
        'year',
        ...(p.params?.status ? [] : [{ k: 'status', label: 'Estado', options: DEC_ST }]),
        ...(p.params?.kind ? [] : [{ k: 'kind', label: 'Tipo', options: DEC_KIND }]),
      ]}
      newLabel="➕ Novo pedido de decisão"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Registos" value={rows.length} fmt={i0} />
          <Kpi label="Pendentes" value={rows.filter((r) => r.status === 'PENDENTE').length} fmt={i0} />
          <Kpi label="Fora de prazo" value={rows.filter((r) => r.overdue).length} fmt={i0} tone={rows.some((r) => r.overdue) ? 'bad' : undefined} />
          <Kpi label="Montante" value={rows.reduce((t, r) => t + (Number(r.amount) || 0), 0)} fmt={fE} />
        </KpiGrid>
      )}
      columns={[...decCols, ...(p.extraCols ?? [])]}
      fields={decFields(p.kind)}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

export const PendingDecisions = () => (
  <DecisionPage title="⏳ Decisões pendentes" sub="Pedidos que aguardam decisão da gerência ou da administração" params={{ status: 'PENDENTE' }} />
);
export const InvestmentApprovals = () => (
  <DecisionPage
    title="💼 Autorizações de investimento"
    sub="Pedidos de aprovação de investimentos, com a análise VAL/TIR do projeto"
    params={{ kind: 'INVESTIMENTO' }}
    kind="INVESTIMENTO"
    extraCols={[{ h: 'Investimento', r: (r: Row) => (r.investmentName ? <Go to="/executive/assets/investments">{r.investmentName}</Go> : '—') }]}
  />
);
export const FinancialApprovals = () => (
  <DecisionPage
    title="💶 Aprovações financeiras"
    sub="Financiamentos, garantias, limites de crédito, dividendos e despesas acima do limite"
    params={{ kind: 'FINANCEIRA' }}
    kind="FINANCEIRA"
  />
);
export const Resolutions = () => (
  <DecisionPage
    title="📌 Deliberações"
    sub="Decisões aprovadas e respetiva fundamentação"
    params={{ status: 'APROVADA' }}
    extraCols={[
      { h: 'Decidido em', r: (r: Row) => r.decidedAt ?? '—' },
      { h: 'Ata', r: (r: Row) => <span className="small">{r.meetingName}</span> },
    ]}
  />
);

export function DecisionHistory() {
  const { data: rows = [] } = useEx<Row[]>('/exec/r/decisions');
  const done = rows.filter((r) => r.status !== 'PENDENTE').sort((a, b) => String(b.decidedAt ?? b.requestedAt).localeCompare(String(a.decidedAt ?? a.requestedAt)));
  const lead = done.filter((r) => r.decidedAt && r.requestedAt).map((r) => (Date.parse(r.decidedAt) - Date.parse(r.requestedAt)) / 86400000);
  return (
    <>
      <PageHead title="📚 Histórico de decisões" sub="Todas as decisões tomadas, com o tempo de decisão" />
      <KpiGrid>
        <Kpi label="Decisões tomadas" value={done.length} fmt={i0} />
        <Kpi label="Aprovadas" value={done.filter((r) => r.status === 'APROVADA').length} fmt={i0} />
        <Kpi label="Rejeitadas" value={done.filter((r) => r.status === 'REJEITADA').length} fmt={i0} />
        <Kpi label="Tempo médio de decisão" value={lead.length ? lead.reduce((a, b) => a + b, 0) / lead.length : null} fmt={(v) => `${i0(v)} dias`} />
      </KpiGrid>
      <ChartCard title="Por tipo">
        <MixBar
          parts={Object.keys(DEC_KIND)
            .map((k) => ({ label: DEC_KIND[k], value: done.filter((r) => r.kind === k).length }))
            .filter((x) => x.value)}
        />
      </ChartCard>
      <DataTable
        rows={done}
        exportTitle="Histórico de decisões"
        columns={[
          { h: 'Decidido', r: (r: Row) => r.decidedAt ?? '—' },
          ...decCols.slice(1),
          { h: 'Fundamento', r: (r: Row) => <span className="small">{r.rationale}</span> },
          { h: 'Ata', r: (r: Row) => <span className="small">{r.meetingName}</span> },
        ]}
      />
    </>
  );
}

export function Minutes() {
  return (
    <ExCrud
      entity="meetings"
      title="📝 Atas de reuniões"
      sub="Assembleias gerais, reuniões da gerência/administração e comités, com ordem de trabalhos e ata (CSC, art. 63.º)"
      newLabel="➕ Nova reunião"
      filters={[
        'year',
        { k: 'body', label: 'Órgão', options: { ...BODY, DIRECAO: 'Direção', COMITE: 'Comité' } },
        { k: 'status', label: 'Estado', options: o(['AGENDADA', 'REALIZADA', 'ATA_APROVADA']) },
      ]}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Data', r: (r) => r.date },
        { h: 'Órgão', r: (r) => BODY[r.body] ?? sl(r.body) },
        { h: 'Reunião', r: (r) => r.title },
        { h: 'Local', r: (r) => r.location },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
        { h: '📎', r: (r) => (r.fileName ? '📎' : '') },
      ]}
      fields={[
        { k: 'body', label: 'Órgão', type: 'select', options: { ...BODY, DIRECAO: 'Direção', COMITE: 'Comité' }, req: true },
        { k: 'title', label: 'Reunião', req: true },
        { k: 'date', label: 'Data', type: 'date' },
        { k: 'location', label: 'Local' },
        { k: 'participants', label: 'Participantes', span: true },
        { k: 'agenda', label: 'Ordem de trabalhos', type: 'textarea' },
        { k: 'minutes', label: 'Ata (texto)', type: 'textarea' },
        { k: 'status', label: 'Estado', type: 'select', options: o(['AGENDADA', 'REALIZADA', 'ATA_APROVADA']), req: true },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

// ───────────── SUSTENTABILIDADE (ESG) ─────────────

function useEsg() {
  return useEx<Row>('esg/environment').data;
}
export function EnvIndicators() {
  const e = useEsg();
  if (!e) return <Loading />;
  const c = e.current;
  const p = e.years.find((y: Row) => y.year !== c.year);
  return (
    <ExCrud
      entity="esg"
      title="🌿 Indicadores ambientais"
      sub="Registo mensal de energia, combustíveis, água e resíduos por estabelecimento"
      newLabel="➕ Novo registo mensal"
      head={
        <>
          <KpiGrid>
            <Kpi label={`Água ${c.year} (m³)`} value={c.waterM3} prev={p?.waterM3} fmt={i0} invert />
            <Kpi label="Resíduos (kg)" value={c.wasteKg} prev={p?.wasteKg} fmt={i0} invert />
            <Kpi label="Taxa de reciclagem" value={c.recyclingPct} prev={p?.recyclingPct} fmt={fmtPct} />
            <Kpi label="Energia renovável" value={c.renewablePct} prev={p?.renewablePct} fmt={fmtPct} />
            <Kpi label="Emissões (t CO₂e)" value={c.total} prev={p?.total} fmt={(v) => v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} invert />
          </KpiGrid>
        </>
      }
      columns={[
        { h: 'Mês', r: (r) => r.period },
        { h: 'Estabelecimento', r: (r) => r.siteName },
        { h: 'Eletricidade (kWh)', r: (r) => i0(r.electricityKwh), num: true },
        { h: 'Renovável', r: (r) => p1(r.renewablePct), num: true },
        { h: 'Gasóleo (l)', r: (r) => i0(r.dieselL), num: true },
        { h: 'Gasolina (l)', r: (r) => i0(r.gasolineL), num: true },
        { h: 'Água (m³)', r: (r) => i0(r.waterM3), num: true },
        { h: 'Resíduos (kg)', r: (r) => i0(r.wasteKg), num: true },
        { h: 'Reciclados (kg)', r: (r) => i0(r.recycledKg), num: true },
        { h: 'Custo energia', r: (r) => e0(r.energyCost), num: true },
      ]}
      fields={[
        { k: 'period', label: 'Mês', type: 'period', req: true },
        { k: 'siteId', label: 'Estabelecimento', ...ref('sites') },
        { k: 'electricityKwh', label: 'Eletricidade (kWh)', type: 'number' },
        { k: 'renewablePct', label: 'Eletricidade renovável (%)', type: 'number' },
        { k: 'naturalGasKwh', label: 'Gás natural (kWh)', type: 'number' },
        { k: 'dieselL', label: 'Gasóleo (litros)', type: 'number' },
        { k: 'gasolineL', label: 'Gasolina (litros)', type: 'number' },
        { k: 'lpgKg', label: 'GPL (kg)', type: 'number' },
        { k: 'waterM3', label: 'Água (m³)', type: 'number' },
        { k: 'wasteKg', label: 'Resíduos produzidos (kg)', type: 'number' },
        { k: 'recycledKg', label: 'Resíduos reciclados (kg)', type: 'number' },
        { k: 'flightKm', label: 'Viagens de avião (km)', type: 'number' },
        { k: 'energyCost', label: 'Custo da energia (€)', type: 'number' },
      ]}
    />
  );
}

const SOC_KIND = {
  DONATIVO: 'Donativo',
  VOLUNTARIADO: 'Voluntariado',
  PATROCINIO: 'Patrocínio',
  COMUNIDADE: 'Comunidade',
  FORMACAO_EXTERNA: 'Formação externa',
  AMBIENTE: 'Ambiente',
  OUTRO: 'Outro',
};
export function SocialResponsibility() {
  const { data } = useEx<Row>('esg/social');
  const s = data?.social;
  return (
    <ExCrud
      entity="social"
      title="🤲 Responsabilidade social"
      sub="Indicadores sociais (a partir de Recursos humanos) e ações junto da comunidade"
      newLabel="➕ Nova ação"
      head={
        s && (
          <KpiGrid>
            <Kpi label="Colaboradores" value={s.headcount} fmt={i0} />
            <Kpi label="Rotatividade" value={s.turnover} fmt={fmtPct} invert />
            <Kpi label="Mulheres" value={s.womenPct} fmt={fmtPct} />
            <Kpi
              label="Formação por pessoa"
              value={s.trainingPerHead}
              fmt={(v) => `${v.toLocaleString('pt-PT')} h`}
              hint="Mínimo legal: 40 horas por ano (Código do Trabalho, art. 131.º)"
            />
            <Kpi label="Acidentes de trabalho" value={s.accidents} fmt={i0} invert sub={`${s.daysLost} dias perdidos`} />
            <Kpi label="Donativos e patrocínios" value={s.donations} fmt={e0} />
            <Kpi label="Horas de voluntariado" value={s.volunteerHours} fmt={i0} />
            <Kpi label="Beneficiários" value={s.beneficiaries} fmt={i0} />
          </KpiGrid>
        )
      }
      columns={[
        { h: 'Data', r: (r) => r.date },
        { h: 'Tipo', r: (r) => SOC_KIND[r.kind as keyof typeof SOC_KIND] },
        { h: 'Ação', r: (r) => r.title },
        { h: 'Beneficiário', r: (r) => r.beneficiary },
        { h: 'Valor', r: (r) => e0(r.amount), num: true },
        { h: 'Horas', r: (r) => i0(r.hours), num: true },
        { h: 'Pessoas', r: (r) => i0(r.people), num: true },
      ]}
      fields={[
        { k: 'date', label: 'Data', type: 'date', def: today() },
        { k: 'kind', label: 'Tipo', type: 'select', options: SOC_KIND, req: true },
        { k: 'title', label: 'Ação', req: true, span: true },
        { k: 'beneficiary', label: 'Beneficiário' },
        { k: 'amount', label: 'Valor (€)', type: 'number', hint: 'Donativos a entidades do art. 62.º do EBF podem ser majorados em IRC' },
        { k: 'hours', label: 'Horas de voluntariado', type: 'number' },
        { k: 'people', label: 'Pessoas abrangidas', type: 'number' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}

export function EsgGovernance() {
  const { data } = useEx<Row>('esg/social');
  const { data: ctl } = useEx<Row>('controls/checks');
  const { data: gd = [] } = useEx<Row[]>('/exec/r/gdprRequests');
  const { data: au = [] } = useEx<Row[]>('/exec/r/findings');
  if (!data) return <Loading />;
  const g = data.governance;
  return (
    <>
      <PageHead title="🏛️ Governação (ESG)" sub="O pilar G: composição dos órgãos, ética, controlo e conformidade" />
      <KpiGrid>
        <Kpi label="Membros dos órgãos sociais" value={g.members} fmt={i0} />
        <Kpi label="Independentes" value={g.independentPct} fmt={fmtPct} />
        <Kpi label="Mulheres nos órgãos" value={g.womenPct} fmt={fmtPct} hint="Lei 62/2017: mínimo de 33,3% nas empresas públicas e cotadas" />
        <Kpi label="Executivos" value={g.executivePct} fmt={fmtPct} />
        <Kpi label="Políticas e certificações" value={g.policies} fmt={i0} />
        <Kpi label="Exceções de controlo interno" value={(ctl?.checks ?? []).filter((c: Row) => c.result === 'EXCECAO').length} fmt={i0} invert />
        <Kpi label="Pedidos RGPD fora de prazo" value={gd.filter((r) => r.overdue).length} fmt={i0} invert />
        <Kpi label="Constatações de auditoria abertas" value={au.filter((r) => r.status !== 'FECHADA').length} fmt={i0} invert />
      </KpiGrid>
      <Note>
        Detalhe em <Go to="/executive/gov/governance">Governação empresarial</Go>, <Go to="/executive/gov/controls">Controlo interno</Go>,{' '}
        <Go to="/executive/gov/audit">Auditoria interna</Go> e <Go to="/executive/gov/gdpr">RGPD</Go>.
      </Note>
    </>
  );
}

export function Energy() {
  const e = useEsg();
  if (!e) return <Loading />;
  const m: Row[] = e.monthly;
  return (
    <>
      <PageHead title="⚡ Consumo energético" sub="Eletricidade e combustíveis, custo e peso das renováveis" />
      <KpiGrid>
        {e.years.map((y: Row) => (
          <Kpi
            key={y.year}
            label={`Energia ${y.year}`}
            value={y.energyMwh}
            fmt={(v) => `${v.toLocaleString('pt-PT')} MWh`}
            sub={`${e0(y.energyCost)} · ${p1(y.renewablePct)} renovável`}
          />
        ))}
        <Kpi label="Frota (litros no ano)" value={e.fleet.fuelL} fmt={i0} sub={`${i0(e.fleet.co2Kg)} kg CO₂ (TMS)`} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Eletricidade por mês (kWh)"
          table={{
            rows: m,
            columns: [
              { h: 'Mês', r: (x: Row) => x.label },
              { h: 'kWh', r: (x: Row) => i0(x.electricityKwh), num: true },
              { h: 'Custo', r: (x: Row) => e0(x.energyCost), num: true },
            ],
          }}
        >
          <ColumnChart labels={m.map((x) => x.label)} series={[{ name: 'kWh', values: m.map((x) => x.electricityKwh) }]} fmt={(v) => i0(v)} />
        </ChartCard>
        <ChartCard title="Custo da energia">
          <LineChart labels={m.map((x) => x.label)} series={[{ name: 'Custo', values: m.map((x) => x.energyCost), area: true }]} />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

export function Carbon() {
  const e = useEsg();
  if (!e) return <Loading />;
  const c = e.current;
  const m: Row[] = e.monthly;
  return (
    <>
      <PageHead title="🌍 Pegada de carbono" sub="Emissões de gases com efeito de estufa por âmbito (GHG Protocol)">
        <Go to="/executive/gov/settings">⚙️ Fatores de emissão</Go>
      </PageHead>
      <KpiGrid>
        {e.years.map((y: Row) => (
          <Kpi
            key={y.year}
            label={`Emissões ${y.year}`}
            value={y.total}
            fmt={(v) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} t CO₂e`}
            sub={`${i0(y.intensity)} t por M€ de vendas`}
          />
        ))}
        <Kpi label="Âmbito 1 — combustíveis" value={c.scope1} fmt={(v) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} t`} />
        <Kpi label="Âmbito 2 — eletricidade" value={c.scope2} fmt={(v) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} t`} />
        <Kpi label="Âmbito 3 — viagens" value={c.scope3} fmt={(v) => `${v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} t`} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Emissões por âmbito">
          <MixBar
            parts={[
              { label: 'Âmbito 1', value: c.scope1 },
              { label: 'Âmbito 2', value: c.scope2 },
              { label: 'Âmbito 3', value: c.scope3 },
            ]}
          />
        </ChartCard>
        <ChartCard title="CO₂ por mês (t)">
          <ColumnChart
            labels={m.map((x) => x.label)}
            series={[{ name: 't CO₂e', values: m.map((x) => x.co2), color: C_GOOD }]}
            fmt={(v) => v.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}
          />
        </ChartCard>
      </ChartGrid>
      <Note>
        Fatores usados (kg CO₂e): eletricidade {e.factors.electricityKwh}/kWh × parte não renovável, gasóleo {e.factors.dieselL}/l, gasolina {e.factors.gasolineL}/l, gás natural{' '}
        {e.factors.naturalGasKwh}/kWh, GPL {e.factors.lpgKg}/kg, avião {e.factors.flightKm}/km. São valores de referência: confirme com o comercializador de energia e com a APA.
      </Note>
    </>
  );
}

// ───────────── ASSISTENTE AI ─────────────

const SUGGEST = [
  'Como estão as vendas e o EBITDA?',
  'Qual é a situação da dívida?',
  'Temos problemas de liquidez?',
  'Quais são os maiores riscos?',
  'Que clientes pesam mais nas vendas?',
  'Que obrigações legais estão a chegar?',
  'Como estão os projetos?',
  'Quanto vale a empresa?',
];
export function Assistant() {
  const [q, setQ] = useState('');
  const [chat, setChat] = useState<Array<{ q: string; a?: string; link?: string; err?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const ask = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    setChat((c) => [...c, { q: text }]);
    setQ('');
    try {
      const r = await post<Row>('/exec/ai/ask', { question: text });
      setChat((c) => c.map((x, i) => (i === c.length - 1 ? { ...x, a: r.answer, link: r.link } : x)));
    } catch (e) {
      setChat((c) => c.map((x, i) => (i === c.length - 1 ? { ...x, err: (e as Error).message } : x)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHead title="🤖 Assistente de administração" sub="Pergunte sobre o desempenho da empresa: as respostas são calculadas com os dados reais do ERP" />
      <div className="card ai-chat">
        {!chat.length && <div className="muted">Escolha uma pergunta ou escreva a sua.</div>}
        {chat.map((c, i) => (
          <div key={i}>
            <div className="ai-q">🧑 {c.q}</div>
            <div className="ai-a">
              {c.err ? <span className="neg">{c.err}</span> : c.a == null ? <span className="muted">a analisar…</span> : c.a.split('\n').map((l, j) => <p key={j}>{l}</p>)}
              {c.link && <Go to={c.link}>Abrir detalhe →</Go>}
            </div>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
        {SUGGEST.map((s) => (
          <button key={s} className="btn small" onClick={() => ask(s)} disabled={busy}>
            {s}
          </button>
        ))}
      </div>
      <form
        className="row"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        <input style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: qual é o ROE e como compara com o setor?" />
        <button className="btn primary" disabled={busy}>
          Perguntar
        </button>
      </form>
      <Note>
        O assistente responde a partir dos indicadores calculados pelo ERP (vendas, margens, rentabilidade, dívida, liquidez, riscos, obrigações, projetos e avaliação), sem enviar
        dados para fora.
      </Note>
    </>
  );
}

export function ResultsForecast() {
  const { data } = useEx<Row>('ai/forecast');
  if (!data) return <Loading />;
  const all = [...data.history, ...data.forecast];
  return (
    <>
      <PageHead title="🔮 Previsão de resultados" sub="Projeção das vendas e do EBITDA para os próximos 12 meses, com sazonalidade e tendência" />
      <KpiGrid>
        <Kpi label={`Vendas previstas ${data.year} (fecho)`} value={data.yearEnd.sales} fmt={fE} />
        <Kpi label={`EBITDA previsto ${data.year}`} value={data.yearEnd.ebitda} fmt={fE} />
        <Kpi label="Vendas — próximos 12 meses" value={data.next12.sales} prev={data.last12.sales} fmt={fE} />
        <Kpi label="EBITDA — próximos 12 meses" value={data.next12.ebitda} prev={data.last12.ebitda} fmt={fE} />
        <Kpi label="Tendência" value={data.trendPct} fmt={fmtPct} sub={`confiança ${sl(data.confidence).toLowerCase() || data.confidence.toLowerCase()}`} />
      </KpiGrid>
      <ChartCard title="Histórico e previsão">
        <LineChart
          labels={all.map((m) => m.label)}
          series={[
            { name: 'Vendas', values: all.map((m) => (m.forecast ? null : m.sales)), area: true },
            { name: 'Vendas previstas', values: all.map((m, i) => (m.forecast || all[i + 1]?.forecast ? m.sales : null)), dashed: true, color: C_PREV },
            { name: 'EBITDA', values: all.map((m) => m.ebitda), color: C_GOOD },
          ]}
        />
      </ChartCard>
      <Note>{data.method}</Note>
    </>
  );
}

export function TrendAnalysis() {
  const { data } = useEx<Row>('ai/trends');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="📈 Análise de tendências" sub="Evolução dos principais indicadores nos últimos 24 meses (média móvel de 3 meses e declive)" />
      <KpiGrid>
        {data.series.map((s: Row) => (
          <Kpi
            key={s.key}
            label={s.label}
            value={s.yoy}
            fmt={(v) => `${v > 0 ? '+' : ''}${p1(v)}`}
            sub={`últimos 3 meses ${s.last3YoY > 0 ? '+' : ''}${p1(s.last3YoY)} · ${s.direction === 'SUBIR' ? '↗' : s.direction === 'DESCER' ? '↘' : '→'}`}
          />
        ))}
      </KpiGrid>
      <TrendTable t={data} />
    </>
  );
}

export function Anomalies() {
  const { data } = useEx<Row>('ai/anomalies');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🚨 Deteção de anomalias" sub="Valores fora do padrão habitual nas contas, nos documentos e nos rácios" />
      <KpiGrid>
        <Kpi label="Contas com valores anómalos" value={data.accounts.length} fmt={i0} />
        <Kpi label="Faturas fora do padrão (60 dias)" value={data.documents.length} fmt={i0} />
        <Kpi label="Notas de crédito / vendas" value={data.ratios.creditNotesPct} fmt={fmtPct} invert />
        <Kpi label="Documentos anulados (90 dias)" value={data.ratios.cancelled90} fmt={i0} invert />
      </KpiGrid>
      <h3>Contas da contabilidade</h3>
      <DataTable
        rows={data.accounts}
        exportTitle="Anomalias nas contas"
        columns={[
          { h: 'Mês', r: (a: Row) => a.label },
          { h: 'Conta', r: (a: Row) => `${a.account} ${a.name}` },
          { h: 'Tipo', r: (a: Row) => (a.kind === 'GASTO' ? 'Gasto' : 'Rendimento') },
          { h: 'Valor do mês', r: (a: Row) => e0(a.value), num: true },
          { h: 'Média habitual', r: (a: Row) => e0(a.mean), num: true },
          {
            h: 'Desvio',
            r: (a: Row) => (
              <span className={Math.abs(a.z) >= 3 ? 'neg' : ''}>
                {a.z > 0 ? '+' : ''}
                {a.z.toLocaleString('pt-PT')} σ
              </span>
            ),
            num: true,
          },
        ]}
        empty="Sem anomalias nos últimos três meses fechados."
      />
      <h3>Faturas de valor invulgar</h3>
      <DataTable
        rows={data.documents}
        noExport
        columns={[
          { h: 'Documento', r: (d: Row) => d.number },
          { h: 'Data', r: (d: Row) => d.date },
          { h: 'Cliente', r: (d: Row) => d.customer },
          { h: 'Valor', r: (d: Row) => e0(d.value), num: true },
          { h: 'Desvio', r: (d: Row) => `${d.z.toLocaleString('pt-PT')} σ`, num: true },
        ]}
        empty="Sem faturas fora do padrão."
      />
      <Note>{data.method}</Note>
    </>
  );
}

type Opt = { name: string; capex: string; flows: string; pricePct: string; volumePct: string; newHires: string };
const emptyOpt = (n: number): Opt => ({ name: `Opção ${n}`, capex: '', flows: '', pricePct: '', volumePct: '', newHires: '' });
export function DecisionSimulator() {
  const [opts, setOpts] = useState<Opt[]>([
    { name: 'Comprar viatura elétrica', capex: '45000', flows: '9000; 9000; 9000; 9000; 9000; 9000', pricePct: '', volumePct: '', newHires: '' },
    { name: 'Contratar um vendedor', capex: '', flows: '', pricePct: '', volumePct: '6', newHires: '1' },
  ]);
  const [res, setRes] = useState<Row | null>(null);
  const run = async () => {
    const num = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : undefined);
    const body = {
      options: opts.map((o) => ({
        name: o.name,
        capex: num(o.capex),
        cashFlows: o.flows.trim()
          ? o.flows
              .split(/[;\n]/)
              .map((x) => Number(x.trim().replace(',', '.')))
              .filter((x) => Number.isFinite(x))
          : undefined,
        whatIf: o.pricePct || o.volumePct || o.newHires ? { pricePct: num(o.pricePct), volumePct: num(o.volumePct), newHires: num(o.newHires), hireCost: 1200 } : undefined,
      })),
    };
    setRes(await post<Row>('/exec/ai/simulate', body));
  };
  const set = (i: number, k: keyof Opt, v: string) => setOpts(opts.map((o, j) => (j === i ? { ...o, [k]: v } : o)));
  return (
    <>
      <PageHead title="🧭 Simulação de decisões" sub="Compare alternativas: investimento (VAL, TIR, payback) e efeito nos resultados (what-if)">
        <button className="btn" onClick={() => setOpts([...opts, emptyOpt(opts.length + 1)])} disabled={opts.length >= 5}>
          ➕ Opção
        </button>
        <button className="btn primary" onClick={run}>
          ▶️ Comparar
        </button>
      </PageHead>
      <div className="chart-grid cols-2">
        {opts.map((o, i) => (
          <Section
            key={i}
            title={`Alternativa ${i + 1}`}
            actions={
              opts.length > 1 && (
                <button className="btn small" onClick={() => setOpts(opts.filter((_, j) => j !== i))}>
                  ✕
                </button>
              )
            }
          >
            <div className="form-grid">
              <Field label="Nome" className="span-2">
                <input value={o.name} onChange={(e) => set(i, 'name', e.target.value)} />
              </Field>
              <Field label="Investimento (€)">
                <input type="number" value={o.capex} onChange={(e) => set(i, 'capex', e.target.value)} />
              </Field>
              <Field label="Fluxos anuais (;)">
                <input value={o.flows} onChange={(e) => set(i, 'flows', e.target.value)} placeholder="10000; 12000; 12000" />
              </Field>
              <Field label="Preços (%)">
                <input type="number" value={o.pricePct} onChange={(e) => set(i, 'pricePct', e.target.value)} />
              </Field>
              <Field label="Volume (%)">
                <input type="number" value={o.volumePct} onChange={(e) => set(i, 'volumePct', e.target.value)} />
              </Field>
              <Field label="Contratações">
                <input type="number" value={o.newHires} onChange={(e) => set(i, 'newHires', e.target.value)} />
              </Field>
            </div>
          </Section>
        ))}
      </div>
      {res && (
        <>
          <h3>Comparação {res.best && <span className="badge green">Melhor: {res.best}</span>}</h3>
          <DataTable
            noExport
            rows={res.options}
            columns={[
              { h: 'Alternativa', r: (r: Row) => <b>{r.name}</b> },
              { h: 'Investimento', r: (r: Row) => e0(r.capex), num: true },
              { h: `VAL (${p1(res.rate)})`, r: (r: Row) => <span className={r.npv < 0 ? 'neg' : 'pos'}>{e0(r.npv)}</span>, num: true },
              { h: 'TIR', r: (r: Row) => p1(r.irr), num: true },
              { h: 'Payback', r: (r: Row) => (r.payback == null ? '—' : `${r.payback.toLocaleString('pt-PT')} anos`), num: true },
              { h: 'Δ EBITDA/ano', r: (r: Row) => e0(r.ebitdaDelta), num: true },
              { h: 'Δ resultado/ano', r: (r: Row) => e0(r.resultDelta), num: true },
              { h: 'ROE no cenário', r: (r: Row) => p1(r.roe), num: true },
              { h: 'Dívida líq./EBITDA', r: (r: Row) => x2(r.netDebtToEbitda), num: true },
            ]}
          />
          <Note>VAL calculado ao custo médio do capital (WACC). As alternativas sem fluxos de investimento são avaliadas pelo efeito anual no EBITDA e no resultado.</Note>
        </>
      )}
    </>
  );
}

export function Recommendations() {
  const { data } = useEx<Row>('ai/recommendations');
  if (!data) return <Loading />;
  const icon = { ALTA: '🔴', MEDIA: '🟡', BAIXA: '🟢' } as Record<string, string>;
  return (
    <>
      <PageHead title="💡 Recomendações estratégicas" sub="Sugestões geradas a partir dos indicadores, riscos e desvios detetados" />
      {!data.items.length && <div className="card">Sem recomendações: os indicadores estão dentro das referências.</div>}
      <div className="epm-grid">
        {data.items.map((r: Row, i: number) => (
          <div key={i} className="card epm-card">
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span className="small muted">{r.area}</span>
              <span className="small">
                {icon[r.priority]} prioridade {sl(r.priority).toLowerCase() || r.priority.toLowerCase()}
              </span>
            </div>
            <b>{r.title}</b>
            <div className="small">📏 {r.evidence}</div>
            <div className="small">👉 {r.action}</div>
            <div className="small muted">Impacto: {r.impact}</div>
            {r.link && <Go to={r.link}>Ver detalhe →</Go>}
          </div>
        ))}
      </div>
    </>
  );
}

// ───────────── REPORTING ─────────────

const SECTIONS: Record<string, string> = {
  summary: 'Sumário executivo',
  results: 'Demonstração de resultados',
  balance: 'Balanço',
  cash: 'Cash flow e fundo de maneio',
  ratios: 'Rácios',
  budget: 'Real vs. orçamento',
  forecast: 'Previsão',
  kpis: 'KPIs',
  risks: 'Principais riscos',
  projects: 'Projetos estratégicos',
  decisions: 'Decisões',
  esg: 'Sustentabilidade',
  recommendations: 'Recomendações',
  consolidated: 'Grupo (consolidado)',
  proposal: 'Proposta de aplicação de resultados',
  legal: 'Declarações legais',
};

function ReportView({ kind, sections }: { kind: string; sections?: string[] }) {
  const { data: r } = useEx<Row>(`report/${kind}`, sections ? { sections: sections.join(',') } : {});
  if (!r) return <Loading />;
  const has = (s: string) => r.sections.includes(s);
  const is = r.is;
  const ip = r.isPrev;
  const line = (l: string, a: number, b: number, strong = false) => ({ l, a, b, strong });
  return (
    <div className="report card">
      <div className="report-head">
        <div>
          <h2 style={{ margin: 0 }}>{r.title}</h2>
          <div>
            {r.company?.name ?? r.company}
            {r.company?.taxId ? ` · NIF ${r.company.taxId}` : ''}
          </div>
          <div className="muted small">
            {r.period} · gerado em {new Date(r.generatedAt).toLocaleString('pt-PT')}
          </div>
        </div>
        <button className="btn no-print" onClick={() => window.print()}>
          🖨️ Imprimir / PDF
        </button>
      </div>
      {has('summary') && (
        <section>
          <h3>Sumário executivo</h3>
          <ul>
            {r.summary.map((s: string, i: number) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </section>
      )}
      {has('results') && (
        <section>
          <h3>Demonstração de resultados (12 meses)</h3>
          <DataTable
            noExport
            rows={[
              line('Vendas e serviços', is.sales, ip.sales, true),
              line('Margem bruta', is.gross, ip.gross),
              line('Fornecimentos e serviços externos', -is.fse, -ip.fse),
              line('Gastos com o pessoal', -is.staff, -ip.staff),
              line('EBITDA', is.ebitda, ip.ebitda, true),
              line('Depreciações', -is.dep, -ip.dep),
              line('EBIT', is.ebit, ip.ebit, true),
              line('Resultado financeiro', is.finInc - is.finExp, ip.finInc - ip.finExp),
              line('Imposto', -is.tax, -ip.tax),
              line('Resultado líquido', is.result, ip.result, true),
            ]}
            columns={[
              { h: '', r: (x: Row) => (x.strong ? <b>{x.l}</b> : x.l) },
              { h: 'Atual', r: (x: Row) => e0(x.a), num: true },
              { h: 'Anterior', r: (x: Row) => e0(x.b), num: true },
              { h: 'Var.', r: (x: Row) => p1(x.b ? ((x.a - x.b) / Math.abs(x.b)) * 100 : null), num: true },
            ]}
          />
        </section>
      )}
      {has('balance') && (
        <section>
          <h3>Balanço</h3>
          <KV
            rows={[
              ['Ativo não corrente', e0(r.bs.totalAssets - r.bs.currentAssets), e0(r.bsPrev ? r.bsPrev.totalAssets - r.bsPrev.currentAssets : null)],
              ['Ativo corrente', e0(r.bs.currentAssets), e0(r.bsPrev?.currentAssets)],
              [<b key="a">Total do ativo</b>, <b key="b">{e0(r.bs.totalAssets)}</b>, e0(r.bsPrev?.totalAssets)],
              ['Capital próprio', e0(r.bs.totalEquity), e0(r.bsPrev?.totalEquity)],
              ['Passivo', e0(r.bs.totalLiab), e0(r.bsPrev?.totalLiab)],
            ]}
          />
        </section>
      )}
      {has('cash') && (
        <section>
          <h3>Cash flow e fundo de maneio</h3>
          <KV
            rows={[
              ['Fluxo de caixa operacional', e0(r.cash.operating)],
              ['CAPEX', e0(r.cash.capex)],
              ['Fluxo de caixa livre', e0(r.cash.fcf)],
              ['Fundo de maneio', e0(r.cash.workingCapital)],
              ['Ciclo de conversão de caixa', r.cash.ccc == null ? '—' : `${r.cash.ccc} dias`],
            ]}
          />
        </section>
      )}
      {has('ratios') && (
        <section>
          <h3>Rácios</h3>
          <KV
            rows={[
              ['ROE / ROA', `${p1(r.ratios.returns.roe)} / ${p1(r.ratios.returns.roa)}`],
              ['ROIC / WACC', `${p1(r.ratios.returns.roic)} / ${p1(r.ratios.returns.wacc)}`],
              ['EVA', e0(r.ratios.returns.eva)],
              ['Liquidez geral / reduzida', `${x2(r.ratios.liquidity.current)} / ${x2(r.ratios.liquidity.quick)}`],
              ['Autonomia financeira', p1(r.ratios.debt.equityRatio)],
              ['Dívida líquida / EBITDA', x2(r.ratios.debt.netDebtToEbitda)],
              ['DSCR', x2(r.ratios.debt.dscr)],
            ]}
          />
        </section>
      )}
      {has('budget') && r.budget && (
        <section>
          <h3>Real vs. orçamento — {r.budget.name}</h3>
          <KV
            rows={[
              ['Resultado orçado até à data', e0(r.budget.result.ytdBudget)],
              ['Resultado real até à data', e0(r.budget.result.ytdReal)],
              ['Desvio', e0(r.budget.result.ytdReal - r.budget.result.ytdBudget)],
              ['Previsão de fecho', e0(r.budget.result.forecast)],
            ]}
          />
        </section>
      )}
      {has('forecast') && (
        <section>
          <h3>Previsão</h3>
          <KV
            rows={[
              ['Vendas — fecho do ano', e0(r.forecast.yearEnd.sales)],
              ['EBITDA — fecho do ano', e0(r.forecast.yearEnd.ebitda)],
              ['Vendas — próximos 12 meses', e0(r.forecast.next12.sales)],
              ['Tendência', p1(r.forecast.trendPct)],
            ]}
          />
        </section>
      )}
      {has('kpis') && (
        <section>
          <h3>KPIs</h3>
          <DataTable
            noExport
            rows={r.kpis}
            columns={[
              { h: '', r: (k: Row) => <Dot s={k.status} /> },
              { h: 'Indicador', r: (k: Row) => k.name },
              { h: 'Perspetiva', r: (k: Row) => PERSP[k.perspective] },
              { h: 'Valor', r: (k: Row) => unitFmt(k.value, k.unit), num: true },
              { h: 'Meta', r: (k: Row) => unitFmt(k.target, k.unit), num: true },
            ]}
          />
        </section>
      )}
      {has('risks') && (
        <section>
          <h3>Principais riscos</h3>
          <DataTable
            noExport
            rows={r.risks}
            columns={[
              { h: 'Risco', r: (x: Row) => x.title },
              { h: 'Categoria', r: (x: Row) => RISK_CAT[x.category] },
              { h: 'Pontuação', r: (x: Row) => x.score, num: true },
              { h: 'Mitigação', r: (x: Row) => <span className="small">{x.mitigation}</span> },
            ]}
          />
        </section>
      )}
      {has('projects') && (
        <section>
          <h3>Projetos estratégicos</h3>
          <DataTable
            noExport
            rows={r.projects}
            columns={[
              { h: 'Projeto', r: (x: Row) => x.name },
              { h: 'Estado', r: (x: Row) => sl(x.status) },
              { h: 'Progresso', r: (x: Row) => p1(x.progress), num: true },
              { h: 'Saúde', r: (x: Row) => <Dot s={x.health} /> },
              { h: 'Orçamento', r: (x: Row) => e0(x.budget), num: true },
            ]}
          />
        </section>
      )}
      {has('decisions') && (
        <section>
          <h3>Decisões</h3>
          <DataTable
            noExport
            rows={r.decisions}
            columns={[
              { h: 'Decisão', r: (x: Row) => x.title },
              { h: 'Estado', r: (x: Row) => sl(x.status) },
              { h: 'Data', r: (x: Row) => x.decidedAt ?? '—' },
              { h: 'Montante', r: (x: Row) => e0(x.amount), num: true },
            ]}
          />
        </section>
      )}
      {has('esg') && r.esg && (
        <section>
          <h3>Sustentabilidade</h3>
          <KV
            rows={[
              ['Emissões (t CO₂e)', r.esg.total?.toLocaleString('pt-PT')],
              ['Intensidade (t por M€)', i0(r.esg.intensity)],
              ['Energia renovável', p1(r.esg.renewablePct)],
              ['Reciclagem', p1(r.esg.recyclingPct)],
            ]}
          />
        </section>
      )}
      {has('consolidated') && (
        <section>
          <h3>Grupo</h3>
          <KV
            rows={[
              [
                'Vendas consolidadas (após eliminações)',
                e0(r.consolidated.consolidated.revenue),
                `eliminadas ${e0(r.consolidated.consolidated.intercompanyEliminated)} intragrupo`,
              ],
              ['EBITDA consolidado', e0(r.consolidated.consolidated.ebitda)],
              ['Resultado atribuível ao grupo', e0(r.consolidated.consolidated.netIncomeGroup), `interesses minoritários ${e0(r.consolidated.consolidated.minorityInterest)}`],
              ['Capital próprio', e0(r.consolidated.consolidated.equity)],
              ['Dívida líquida', e0(r.consolidated.consolidated.netDebt)],
              ['Empresas', i0(r.consolidated.rows.length)],
            ]}
          />
        </section>
      )}
      {has('recommendations') && (
        <section>
          <h3>Recomendações</h3>
          <ul>
            {r.recommendations.map((x: Row, i: number) => (
              <li key={i}>
                <b>{x.title}</b> — {x.action}
              </li>
            ))}
          </ul>
        </section>
      )}
      {has('proposal') && (
        <section>
          <h3>Proposta de aplicação de resultados ({r.proposal.year})</h3>
          <KV
            rows={[
              ['Resultado líquido do exercício', e0(r.proposal.result)],
              ['Reserva legal', e0(r.proposal.legalReserve)],
              ['Resultados transitados / distribuição', e0(r.proposal.retained)],
            ]}
          />
          <p className="small muted">{r.proposal.note}</p>
        </section>
      )}
      {has('legal') && (
        <section>
          <h3>Declarações</h3>
          <ul className="small">
            {r.legal.map((l: string, i: number) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export const MonthlyReport = () => (
  <>
    <PageHead title="🗓️ Relatório mensal de gestão" sub="Resultados, tesouraria, orçamento, KPIs, riscos, projetos e recomendações" />
    <ReportView kind="monthly" />
  </>
);
export const BoardReport = () => (
  <>
    <PageHead title="🏛️ Relatório de administração" sub="Base para o relatório de gestão anual (CSC, art. 65.º e 66.º)" />
    <ReportView kind="board" />
  </>
);
export const ShareholdersReport = () => (
  <>
    <PageHead title="👥 Relatório para sócios" sub="Resultados, situação patrimonial, decisões e proposta de aplicação de resultados" />
    <ReportView kind="shareholders" />
  </>
);
export const ConsolidatedReport = () => (
  <>
    <PageHead title="🏢 Relatório consolidado" sub="Visão do grupo: empresas, participações e resultados agregados" />
    <ReportView kind="consolidated" />
  </>
);

export function CustomReports() {
  const [sel, setSel] = useState<string[] | null>(null);
  const [pick, setPick] = useState<string[]>(['summary', 'results', 'cash']);
  if (sel)
    return (
      <>
        <PageHead title="🧩 Relatório personalizado">
          <button className="btn no-print" onClick={() => setSel(null)}>
            ← Voltar
          </button>
        </PageHead>
        <ReportView kind="custom" sections={sel} />
      </>
    );
  return (
    <ExCrud
      entity="reports"
      title="🧩 Relatórios personalizados"
      sub="Escolha as secções e gere o relatório; guarde modelos para usar todos os meses"
      newLabel="➕ Guardar modelo"
      head={
        <Section title="Gerar agora">
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {Object.entries(SECTIONS).map(([k, l]) => (
              <label key={k} className="row" style={{ gap: 4 }}>
                <input type="checkbox" checked={pick.includes(k)} onChange={(e) => setPick(e.target.checked ? [...pick, k] : pick.filter((x) => x !== k))} /> {l}
              </label>
            ))}
          </div>
          <button className="btn primary" style={{ marginTop: 8 }} disabled={!pick.length} onClick={() => setSel(pick)}>
            📄 Gerar relatório
          </button>
        </Section>
      }
      rowActions={(r) => (
        <button className="btn small" onClick={() => setSel(r.sections ?? [])}>
          📄 Gerar
        </button>
      )}
      columns={[
        { h: 'Modelo', r: (r) => r.title },
        { h: 'Destinatário', r: (r) => r.audience },
        { h: 'Período', r: (r) => sl(r.period) },
        { h: 'Secções', r: (r) => <span className="small">{(r.sections ?? []).map((s: string) => SECTIONS[s] ?? s).join(' · ')}</span> },
      ]}
      fields={[
        { k: 'title', label: 'Nome do modelo', req: true },
        { k: 'audience', label: 'Destinatário' },
        { k: 'period', label: 'Período', type: 'select', options: { MES: 'Mês', TRIMESTRE: 'Trimestre', ANO: 'Ano', ULTIMOS_12M: 'Últimos 12 meses' }, req: true },
        { k: 'sections', label: `Secções (separadas por ;): ${Object.keys(SECTIONS).join(', ')}`, type: 'list', span: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}
