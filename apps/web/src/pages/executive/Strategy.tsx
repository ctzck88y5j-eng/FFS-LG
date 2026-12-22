import { useState } from 'react';
import { ChartCard, Kpi, KpiGrid, LineChart } from '../../components/charts';
import { Loading, PageHead, Tabs } from '../../components/ui';
import { Dot, e0, ExCrud, Go, i0, Note, o, PERSP, Progress, ref, type Row, Section, sl, St, unitFmt, useEx } from './common';

export function StrategicPlan() {
  return (
    <ExCrud
      entity="plans"
      title="🧭 Plano estratégico"
      sub="Visão, missão, valores e ambição para o horizonte do plano"
      newLabel="➕ Novo plano"
      columns={[
        { h: 'Plano', r: (r) => <b>{r.title}</b> },
        { h: 'Horizonte', r: (r) => `${r.fromYear ?? ''}–${r.toYear ?? ''}` },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
        { h: 'Ambição', r: (r) => <span className="small">{r.ambition}</span> },
      ]}
      fields={[
        { k: 'title', label: 'Título', req: true, span: true },
        { k: 'fromYear', label: 'Ano inicial', type: 'number', def: new Date().getFullYear() },
        { k: 'toYear', label: 'Ano final', type: 'number', def: new Date().getFullYear() + 2 },
        { k: 'status', label: 'Estado', type: 'select', options: o(['RASCUNHO', 'APROVADO', 'EM_EXECUCAO', 'CONCLUIDO']), req: true },
        { k: 'vision', label: 'Visão', type: 'textarea' },
        { k: 'mission', label: 'Missão', type: 'textarea' },
        { k: 'values', label: 'Valores', type: 'textarea' },
        { k: 'ambition', label: 'Ambição e metas globais', type: 'textarea' },
      ]}
    >
      <PlanCards />
    </ExCrud>
  );
}

function PlanCards() {
  const { data: plans = [] } = useEx<Row[]>('/exec/r/plans');
  const { data: obj = [] } = useEx<Row[]>('/exec/r/objectives');
  const p = plans.find((x) => x.status === 'EM_EXECUCAO') ?? plans[0];
  if (!p) return null;
  return (
    <div className="chart-grid cols-2" style={{ marginBottom: 16 }}>
      <Section title={`🔭 ${p.title}`}>
        <p>
          <b>Visão.</b> {p.vision}
        </p>
        <p>
          <b>Missão.</b> {p.mission}
        </p>
        <p>
          <b>Valores.</b> {p.values}
        </p>
        <p>
          <b>Ambição.</b> {p.ambition}
        </p>
      </Section>
      <Section title="Objetivos do plano" actions={<Go to="/executive/strategy/objectives">Abrir</Go>}>
        {Object.entries(PERSP).map(([k, label]) => (
          <div key={k} style={{ marginBottom: 8 }}>
            <b>{label}</b>
            {obj
              .filter((x) => x.perspective === k && (!x.planId || x.planId === p.id))
              .map((x) => (
                <div key={x.id} className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <span style={{ flex: 1 }} className="small">
                    {x.title}
                  </span>
                  <span style={{ width: 120 }}>
                    <Progress v={x.progress} tone={x.status === 'EM_RISCO' ? 'warn' : x.status === 'FALHADO' ? 'bad' : 'good'} />
                  </span>
                </div>
              ))}
          </div>
        ))}
      </Section>
    </div>
  );
}

export function Objectives() {
  return (
    <ExCrud
      entity="objectives"
      title="🎯 Objetivos empresariais"
      sub="Objetivos estratégicos por perspetiva do Balanced Scorecard"
      filters={[
        'q',
        { k: 'perspective', label: 'Perspetiva', options: PERSP },
        { k: 'status', label: 'Estado', options: o(['NAO_INICIADO', 'EM_CURSO', 'EM_RISCO', 'ATINGIDO', 'FALHADO']) },
      ]}
      newLabel="➕ Novo objetivo"
      columns={[
        { h: 'Perspetiva', r: (r) => PERSP[r.perspective] },
        { h: 'Objetivo', r: (r) => r.title },
        { h: 'Responsável', r: (r) => r.owner },
        { h: 'Peso', r: (r) => (r.weight ? `${r.weight}%` : '—'), num: true },
        { h: 'Prazo', r: (r) => r.dueDate ?? '—' },
        { h: 'Progresso', r: (r) => <Progress v={r.progress} tone={r.status === 'EM_RISCO' ? 'warn' : r.status === 'FALHADO' ? 'bad' : 'good'} /> },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
      fields={[
        { k: 'planId', label: 'Plano estratégico', ...ref('plans', (r) => r.title) },
        { k: 'perspective', label: 'Perspetiva', type: 'select', options: PERSP, req: true },
        { k: 'title', label: 'Objetivo', req: true, span: true },
        { k: 'description', label: 'Descrição', type: 'textarea' },
        { k: 'owner', label: 'Responsável' },
        { k: 'weight', label: 'Peso (%)', type: 'number' },
        { k: 'dueDate', label: 'Prazo', type: 'date' },
        { k: 'progress', label: 'Progresso (%)', type: 'number', def: 0 },
        { k: 'status', label: 'Estado', type: 'select', options: o(['NAO_INICIADO', 'EM_CURSO', 'EM_RISCO', 'ATINGIDO', 'FALHADO']), req: true },
      ]}
    />
  );
}

export function KpisOkrs() {
  const { data: meta } = useEx<Row>('settings');
  const { data: sc } = useEx<Row>('scorecard');
  const [tab, setTab] = useState<'list' | 'values'>('list');
  const metrics = Object.fromEntries(Object.entries((meta?.metrics ?? {}) as Record<string, Row>).map(([k, v]) => [k, `${v.label}${v.unit ? ` (${v.unit})` : ''}`]));
  const val = new Map((sc?.kpis ?? []).map((k: Row) => [k.id, k]));
  const tabs = (
    <Tabs
      tabs={
        [
          ['list', 'KPIs e OKRs'],
          ['values', 'Valores manuais'],
        ] as Array<['list' | 'values', string]>
      }
      value={tab}
      onChange={setTab}
    />
  );
  if (tab === 'values')
    return (
      <ExCrud
        entity="kpiValues"
        title="📏 Valores dos KPIs"
        sub="Registo mensal dos KPIs que não são calculados pelo ERP (ex.: NPS, OTIF)"
        head={tabs}
        newLabel="➕ Novo valor"
        columns={[
          { h: 'KPI', r: (r) => r.kpiName },
          { h: 'Período', r: (r) => r.period },
          { h: 'Valor', r: (r) => r.value, num: true },
          { h: 'Meta', r: (r) => r.target ?? '—', num: true },
          { h: 'Comentário', r: (r) => r.comment },
        ]}
        fields={[
          { k: 'kpiId', label: 'KPI', ...ref('kpis'), req: true },
          { k: 'period', label: 'Mês', type: 'period', req: true },
          { k: 'value', label: 'Valor', type: 'number' },
          { k: 'target', label: 'Meta do mês', type: 'number' },
          { k: 'comment', label: 'Comentário', span: true },
        ]}
      />
    );
  return (
    <ExCrud
      entity="kpis"
      title="📈 KPIs e OKRs"
      sub="Indicadores-chave e resultados-chave (Key Results) ligados aos objetivos. Escolha uma métrica do ERP para o valor ser calculado automaticamente."
      head={tabs}
      filters={['q', { k: 'perspective', label: 'Perspetiva', options: PERSP }, { k: 'kind', label: 'Tipo', options: { KPI: 'KPI', KR: 'OKR (resultado-chave)' } }]}
      newLabel="➕ Novo KPI"
      columns={[
        { h: '', r: (r) => <Dot s={(val.get(r.id) as Row)?.status} /> },
        { h: 'Código', r: (r) => r.code },
        { h: 'Indicador', r: (r) => r.name },
        { h: 'Tipo', r: (r) => (r.kind === 'KR' ? 'OKR' : 'KPI') },
        { h: 'Perspetiva', r: (r) => PERSP[r.perspective] },
        { h: 'Objetivo', r: (r) => <span className="small">{r.objectiveName}</span> },
        { h: 'Valor atual', r: (r) => <b>{unitFmt((val.get(r.id) as Row)?.value, r.unit)}</b>, num: true },
        { h: 'Meta', r: (r) => unitFmt(r.target, r.unit), num: true },
        { h: 'Fonte', r: (r) => (r.metric ? <span className="small">ERP</span> : <span className="small muted">manual</span>) },
        { h: 'Responsável', r: (r) => r.owner },
      ]}
      fields={[
        { k: 'code', label: 'Código' },
        { k: 'name', label: 'Indicador', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: { KPI: 'KPI', KR: 'OKR — resultado-chave' }, req: true },
        { k: 'perspective', label: 'Perspetiva', type: 'select', options: PERSP, req: true },
        { k: 'objectiveId', label: 'Objetivo', ...ref('objectives', (r) => r.title) },
        { k: 'metric', label: 'Métrica do ERP (cálculo automático)', type: 'select', options: metrics, hint: 'Deixe vazio para registar os valores à mão' },
        { k: 'unit', label: 'Unidade', hint: '€, %, x, dias, h…' },
        { k: 'direction', label: 'Melhor quando', type: 'select', options: { SUBIR: 'Sobe', DESCER: 'Desce' }, req: true },
        { k: 'baseline', label: 'Valor de partida', type: 'number' },
        { k: 'target', label: 'Meta', type: 'number' },
        { k: 'tolerancePct', label: 'Tolerância para "atenção" (%)', type: 'number', def: 10 },
        { k: 'frequency', label: 'Frequência', type: 'select', options: { MENSAL: 'Mensal', TRIMESTRAL: 'Trimestral', ANUAL: 'Anual' }, req: true },
        { k: 'owner', label: 'Responsável' },
        { k: 'manualValue', label: 'Valor atual (manual)', type: 'number' },
      ]}
    />
  );
}

export function BalancedScorecard() {
  const { data } = useEx<Row>('scorecard');
  const [sel, setSel] = useState<Row | null>(null);
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="⚖️ Balanced Scorecard" sub="As quatro perspetivas (Kaplan e Norton) com objetivos, indicadores e semáforos">
        <Go to="/executive/strategy/kpis">✏️ KPIs</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Pontuação global" value={data.score} fmt={(v) => `${i0(v)}/100`} tone={data.score < 50 ? 'bad' : data.score < 75 ? 'warn' : 'good'} />
        {data.perspectives.map((p: Row) => (
          <Kpi key={p.perspective} label={PERSP[p.perspective]} value={p.score} fmt={(v) => `${i0(v)}/100`} sub={`🟢${p.green} 🟡${p.yellow} 🔴${p.red}`} />
        ))}
      </KpiGrid>
      <div className="bsc-grid">
        {data.perspectives.map((p: Row) => (
          <section key={p.perspective} className="card">
            <h3>{PERSP[p.perspective]}</h3>
            {p.objectives.map((ob: Row) => (
              <div key={ob.id} style={{ marginBottom: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <b className="small">🎯 {ob.title}</b>
                  <St s={ob.status} />
                </div>
                <Progress v={ob.progress} />
              </div>
            ))}
            <table className="kv">
              <tbody>
                {p.kpis.map((k: Row) => (
                  <tr key={k.id} className="clickable" onClick={() => setSel(k)}>
                    <th>
                      <Dot s={k.status} /> {k.name}
                    </th>
                    <td className="num">
                      <b>{unitFmt(k.value, k.unit)}</b>
                    </td>
                    <td className="muted small">meta {unitFmt(k.target, k.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!p.kpis.length && <div className="muted small">Sem KPIs nesta perspetiva.</div>}
          </section>
        ))}
      </div>
      {sel && (
        <ChartCard
          title={`📈 ${sel.name}`}
          sub={`${sl(sel.status)} · meta ${unitFmt(sel.target, sel.unit)}${sel.auto ? ` · calculado pelo ERP (${sel.metricLabel})` : ''}`}
          actions={
            <button className="btn small" onClick={() => setSel(null)}>
              Fechar
            </button>
          }
        >
          {sel.history.length > 1 ? (
            <LineChart
              fmt={(v) => unitFmt(v, sel.unit)}
              labels={sel.history.map((h: Row) => h.label)}
              series={[
                { name: sel.name, values: sel.history.map((h: Row) => h.value), area: true },
                { name: 'Meta', values: sel.history.map((h: Row) => h.target), dashed: true, color: '#c62828' },
              ]}
            />
          ) : (
            <div className="muted small">Sem histórico registado (os KPIs automáticos mostram o valor atual; registe valores mensais em KPIs e OKRs › Valores manuais).</div>
          )}
        </ChartCard>
      )}
      <Note>Pontuação: verde 100, amarelo 60, vermelho 20, média dos indicadores com dados.</Note>
    </>
  );
}

const ACT_ST = o(['PLANEADA', 'EM_CURSO', 'CONCLUIDA', 'ATRASADA', 'CANCELADA']);
export function ActionPlans() {
  return (
    <ExCrud
      entity="actions"
      title="✅ Planos de ação"
      sub="Ações para cumprir os objetivos, mitigar riscos e responder a auditorias"
      filters={[
        'q',
        { k: 'status', label: 'Estado', options: ACT_ST },
        { k: 'origin', label: 'Origem', options: { OBJETIVO: 'Objetivo', RISCO: 'Risco', AUDITORIA: 'Auditoria', SWOT: 'SWOT', DECISAO: 'Decisão', OUTRO: 'Outro' } },
      ]}
      newLabel="➕ Nova ação"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Ações" value={rows.length} fmt={i0} />
          <Kpi label="Em curso" value={rows.filter((r) => r.status === 'EM_CURSO').length} fmt={i0} />
          <Kpi label="Em atraso" value={rows.filter((r) => r.late).length} fmt={i0} tone={rows.some((r) => r.late) ? 'bad' : undefined} />
          <Kpi label="Concluídas" value={rows.filter((r) => r.status === 'CONCLUIDA').length} fmt={i0} />
          <Kpi label="Custo previsto" value={rows.reduce((t, r) => t + (Number(r.cost) || 0), 0)} fmt={e0} />
        </KpiGrid>
      )}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Ação', r: (r) => r.title },
        { h: 'Origem', r: (r) => <span className="small">{r.objectiveName || r.riskName || r.projectName || sl(r.origin)}</span> },
        { h: 'Responsável', r: (r) => r.owner },
        { h: 'Prazo', r: (r) => <span className={r.late ? 'neg' : ''}>{r.dueDate ?? '—'}</span> },
        { h: 'Custo', r: (r) => e0(r.cost), num: true },
        { h: 'Progresso', r: (r) => <Progress v={r.progress} tone={r.late ? 'bad' : 'good'} /> },
        { h: 'Estado', r: (r) => <St s={r.late && r.status !== 'ATRASADA' ? 'ATRASADA' : r.status} /> },
      ]}
      fields={[
        { k: 'title', label: 'Ação', req: true, span: true },
        {
          k: 'origin',
          label: 'Origem',
          type: 'select',
          options: { OBJETIVO: 'Objetivo', RISCO: 'Risco', AUDITORIA: 'Auditoria', SWOT: 'SWOT', DECISAO: 'Decisão', OUTRO: 'Outro' },
          req: true,
        },
        { k: 'objectiveId', label: 'Objetivo', ...ref('objectives', (r) => r.title) },
        { k: 'riskId', label: 'Risco', ...ref('risks', (r) => r.title) },
        { k: 'projectId', label: 'Projeto', ...ref('projects') },
        { k: 'owner', label: 'Responsável' },
        { k: 'startDate', label: 'Início', type: 'date' },
        { k: 'dueDate', label: 'Prazo', type: 'date' },
        { k: 'cost', label: 'Custo previsto', type: 'number' },
        { k: 'progress', label: 'Progresso (%)', type: 'number', def: 0 },
        { k: 'status', label: 'Estado', type: 'select', options: ACT_ST, req: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}

const SWOT: Record<string, [string, string]> = {
  FORCA: ['💪 Forças', 'Internas, positivas'],
  FRAQUEZA: ['⚠️ Fraquezas', 'Internas, negativas'],
  OPORTUNIDADE: ['🌱 Oportunidades', 'Externas, positivas'],
  AMEACA: ['⛈️ Ameaças', 'Externas, negativas'],
};
export function Swot() {
  const { data: rows = [] } = useEx<Row[]>('/exec/r/swot');
  return (
    <ExCrud
      entity="swot"
      title="🧩 Análise SWOT"
      sub="Forças, fraquezas, oportunidades e ameaças, com o impacto de cada uma (1 a 5)"
      newLabel="➕ Novo ponto"
      head={
        <div className="swot-grid">
          {Object.entries(SWOT).map(([k, [t, s]]) => (
            <section key={k} className={`card swot-${k.toLowerCase()}`}>
              <h3 style={{ margin: 0 }}>{t}</h3>
              <div className="muted small">{s}</div>
              <ul>
                {rows
                  .filter((r) => r.kind === k)
                  .sort((a, b) => b.impact - a.impact)
                  .map((r) => (
                    <li key={r.id}>
                      {r.text} <span className="muted small">{'●'.repeat(r.impact ?? 0)}</span>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      }
      columns={[
        { h: 'Quadrante', r: (r) => SWOT[r.kind]?.[0] },
        { h: 'Ponto', r: (r) => r.text },
        { h: 'Impacto', r: (r) => r.impact, num: true },
        { h: 'Notas', r: (r) => <span className="small">{r.notes}</span> },
      ]}
      fields={[
        { k: 'planId', label: 'Plano', ...ref('plans', (r) => r.title) },
        { k: 'kind', label: 'Quadrante', type: 'select', options: Object.fromEntries(Object.entries(SWOT).map(([k, v]) => [k, v[0]])), req: true },
        { k: 'text', label: 'Ponto', req: true, span: true },
        { k: 'impact', label: 'Impacto (1 a 5)', type: 'number', def: 3 },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}
