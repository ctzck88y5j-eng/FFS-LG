import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { today } from '../../lib/format';
import { CONTRACTS, CrudPage, dd, dhm, EmpLink, type FieldSpec, FileBox, money, nn, RecordForm, type Row, Section, St, Toolbar, useHr, useHrRefresh } from './common';

// ───────────── organização ─────────────

function OrgNode({ e, all, depth }: { e: Row; all: Row[]; depth: number }) {
  const kids = all.filter((x) => x.managerId === e.id);
  const [open, setOpen] = useState(depth < 2);
  return (
    <li>
      <div className="org-node">
        {kids.length > 0 && (
          <button className="btn icon small" onClick={() => setOpen(!open)} aria-label={open ? 'Fechar' : 'Abrir'}>
            {open ? '▾' : '▸'}
          </button>
        )}
        <div>
          <EmpLink id={e.id} name={e.name} />
          <div className="muted small">
            {e.jobTitle || '—'} · {e.department || '—'}
            {kids.length ? ` · ${kids.length} na equipa` : ''}
          </div>
        </div>
      </div>
      {open && kids.length > 0 && (
        <ul>
          {kids.map((k) => (
            <OrgNode key={k.id} e={k} all={all} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function DeptNode({ d, all, emps }: { d: Row; all: Row[]; emps: Row[] }) {
  const kids = all.filter((x) => x.parentId === d.id);
  const members = emps.filter((e) => e.department === d.name);
  return (
    <li>
      <div className="org-node" style={{ borderLeft: `4px solid ${d.color || '#999'}` }}>
        <div>
          <strong>{d.name}</strong> <span className="muted small">· {d.headcount} pessoas</span>
          <div className="muted small">
            Responsável: {d.managerName ?? '—'}
            {d.costCenterCode ? ` · ${d.costCenterCode}` : ''}
          </div>
          {members.length > 0 && <div className="small">{members.map((m) => m.name).join(', ')}</div>}
        </div>
      </div>
      {kids.length > 0 && (
        <ul>
          {kids.map((k) => (
            <DeptNode key={k.id} d={k} all={all} emps={emps} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function OrgChart() {
  const { data } = useHr('/hr/people/org');
  const [view, setView] = useState<'pessoas' | 'departamentos'>('pessoas');
  if (!data) return <Loading />;
  const ids = new Set(data.employees.map((e: Row) => e.id));
  const roots = data.employees.filter((e: Row) => !e.managerId || !ids.has(e.managerId));
  const droots = data.departments.filter((d: Row) => !d.parentId);
  return (
    <>
      <PageHead title="🏛️ Organograma" sub="Hierarquia de chefias e estrutura de departamentos (a chefia de cada pessoa define-se no Employee 360°)" />
      <Tabs
        tabs={[
          ['pessoas', 'Por chefias'],
          ['departamentos', 'Por departamentos'],
        ]}
        value={view}
        onChange={setView}
      />
      <section className="card">
        <ul className="org-tree">
          {view === 'pessoas'
            ? roots.map((e: Row) => <OrgNode key={e.id} e={e} all={data.employees} depth={0} />)
            : droots.map((d: Row) => <DeptNode key={d.id} d={d} all={data.departments} emps={data.employees} />)}
        </ul>
        {view === 'departamentos' && !droots.length && <div className="muted small">Crie os departamentos em Organização › Departamentos.</div>}
      </section>
    </>
  );
}

export function Departments() {
  return (
    <CrudPage
      entity="departments"
      title="🏢 Departamentos"
      sub="Estrutura, responsáveis e centros de custo. O nome deve coincidir com o departamento das fichas."
      filters={['q']}
      newLabel="➕ Novo departamento"
      fields={[
        { k: 'code', label: 'Código' },
        { k: 'name', label: 'Nome', req: true },
        { k: 'parentId', label: 'Depende de', type: 'ref', ref: 'departments' },
        { k: 'managerId', label: 'Responsável', type: 'emp' },
        { k: 'costCenterId', label: 'Centro de custo', type: 'ref', ref: 'costCenters', refLabel: (c) => `${c.code} · ${c.name}` },
        { k: 'color', label: 'Cor', hint: 'ex.: #7aa6c2' },
        { k: 'active', label: 'Ativo', type: 'bool', def: true },
      ]}
      columns={[
        { h: 'Código', r: (d) => d.code },
        { h: 'Departamento', r: (d) => <span style={{ borderLeft: `4px solid ${d.color || 'transparent'}`, paddingLeft: 6 }}>{d.name}</span> },
        { h: 'Depende de', r: (d) => d.parentName ?? '—' },
        { h: 'Responsável', r: (d) => <EmpLink id={d.managerId} name={d.managerName} /> },
        { h: 'Centro de custo', r: (d) => (d.costCenterCode ? `${d.costCenterCode} · ${d.costCenterName}` : '—') },
        { h: 'Pessoas', r: (d) => d.headcount, num: true },
      ]}
    />
  );
}

export const POSITION_FIELDS: FieldSpec[] = [
  { k: 'name', label: 'Função', req: true },
  { k: 'department', label: 'Departamento' },
  { k: 'level', label: 'Nível (1–10)', type: 'number', def: 1 },
  { k: 'grade', label: 'Escalão / categoria' },
  { k: 'minSalary', label: 'Banda salarial — mínimo', type: 'number' },
  { k: 'maxSalary', label: 'Banda salarial — máximo', type: 'number' },
  { k: 'headcount', label: 'Lugares previstos', type: 'number', def: 1 },
  { k: 'nextPositionId', label: 'Função seguinte na carreira', type: 'ref', ref: 'positions' },
  { k: 'keyRole', label: 'Função crítica', type: 'bool' },
  { k: 'active', label: 'Ativa', type: 'bool', def: true },
  { k: 'description', label: 'Descrição e responsabilidades', type: 'textarea' },
];
export function Positions() {
  return (
    <CrudPage
      entity="positions"
      title="🧩 Funções"
      sub="Funções, níveis, bandas salariais e lugares previstos face aos ocupados"
      filters={['q']}
      newLabel="➕ Nova função"
      fields={POSITION_FIELDS}
      columns={[
        {
          h: 'Função',
          r: (p) => (
            <>
              {p.name} {p.keyRole && <span className="badge red">crítica</span>}
            </>
          ),
        },
        { h: 'Departamento', r: (p) => p.department },
        { h: 'Nível', r: (p) => p.level, num: true },
        { h: 'Banda salarial', r: (p) => (nn(p.maxSalary) ? `${money(p.minSalary)} – ${money(p.maxSalary)}` : '—') },
        { h: 'Média atual', r: (p) => money(p.avgSalary), num: true },
        { h: 'Previstos', r: (p) => p.headcount, num: true },
        { h: 'Ocupados', r: (p) => <span className={p.actual < p.headcount ? 'neg' : ''}>{p.actual}</span>, num: true },
        { h: 'Carreira →', r: (p) => p.nextPositionName ?? '—' },
      ]}
    />
  );
}

export function CostCenters() {
  return (
    <CrudPage
      entity="costCenters"
      title="🎯 Centros de custo"
      sub="Para repartir os custos de pessoal (o centro de custo de cada pessoa define-se no Employee 360°)"
      newLabel="➕ Novo centro de custo"
      fields={[
        { k: 'code', label: 'Código', req: true },
        { k: 'name', label: 'Nome', req: true },
        { k: 'budget', label: 'Orçamento anual', type: 'number' },
        { k: 'active', label: 'Ativo', type: 'bool', def: true },
      ]}
      columns={[
        { h: 'Código', r: (c) => c.code },
        { h: 'Centro de custo', r: (c) => c.name },
        { h: 'Pessoas', r: (c) => c.headcount, num: true },
        { h: 'Orçamento', r: (c) => money(c.budget), num: true },
        { h: 'Ativo', r: (c) => (c.active ? 'Sim' : 'Não') },
      ]}
    />
  );
}

// ───────────── recrutamento ─────────────

const JOB_ST = { ABERTA: 'Aberta', EM_CURSO: 'Em curso', PREENCHIDA: 'Preenchida', SUSPENSA: 'Suspensa', CANCELADA: 'Cancelada' };
export function Jobs() {
  return (
    <CrudPage
      entity="jobs"
      title="📢 Vagas"
      sub="Vagas de emprego, candidatos e estado do recrutamento"
      filters={[{ k: 'status', label: 'Estado', options: JOB_ST }, 'q']}
      newLabel="➕ Nova vaga"
      fields={[
        { k: 'title', label: 'Vaga', req: true },
        { k: 'department', label: 'Departamento' },
        { k: 'positionId', label: 'Função', type: 'ref', ref: 'positions' },
        { k: 'openings', label: 'Lugares', type: 'number', def: 1 },
        { k: 'status', label: 'Estado', type: 'select', options: JOB_ST, req: true },
        { k: 'openedAt', label: 'Aberta em', type: 'date', req: true, def: today() },
        { k: 'targetDate', label: 'Preencher até', type: 'date' },
        { k: 'contractType', label: 'Tipo de contrato', type: 'select', options: CONTRACTS },
        { k: 'location', label: 'Local' },
        { k: 'salaryMin', label: 'Salário de', type: 'number' },
        { k: 'salaryMax', label: 'Salário até', type: 'number' },
        { k: 'channels', label: 'Canais de divulgação', span: true },
        { k: 'description', label: 'Descrição e requisitos', type: 'textarea' },
      ]}
      columns={[
        { h: 'N.º', r: (j) => j.number, num: true },
        { h: 'Vaga', r: (j) => j.title },
        { h: 'Departamento', r: (j) => j.department },
        { h: 'Aberta', r: (j) => dd(j.openedAt) },
        { h: 'Até', r: (j) => dd(j.targetDate) },
        { h: 'Candidatos', r: (j) => j.candidates, num: true },
        { h: 'Em processo', r: (j) => j.inProcess, num: true },
        { h: 'Contratados', r: (j) => `${j.hired}/${j.openings}`, num: true },
        { h: 'Estado', r: (j) => <St s={j.status} /> },
      ]}
    />
  );
}

const STAGES = ['NOVO', 'TRIAGEM', 'ENTREVISTA', 'PROPOSTA', 'CONTRATADO', 'REJEITADO', 'DESISTIU'];
const SOURCES: Record<string, string> = {
  LINKEDIN: 'LinkedIn',
  PORTAL: 'Portal de emprego',
  REFERENCIA: 'Referência interna',
  IEFP: 'IEFP',
  ESPONTANEA: 'Candidatura espontânea',
  SITE: 'Site da empresa',
  OUTRO: 'Outro',
};
const CAND_FIELDS: FieldSpec[] = [
  { k: 'jobId', label: 'Vaga', type: 'ref', ref: 'jobs', refLabel: (j) => `${j.number} · ${j.title}` },
  { k: 'name', label: 'Nome', req: true },
  { k: 'email', label: 'E-mail' },
  { k: 'phone', label: 'Telefone' },
  { k: 'city', label: 'Localidade' },
  { k: 'source', label: 'Origem', type: 'select', options: SOURCES },
  { k: 'stage', label: 'Fase', type: 'select', options: Object.fromEntries(STAGES.map((s) => [s, s[0] + s.slice(1).toLowerCase()])), req: true },
  { k: 'rating', label: 'Avaliação (0–5)', type: 'number' },
  { k: 'expectedSalary', label: 'Pretensão salarial', type: 'number' },
  { k: 'availableFrom', label: 'Disponível a partir de', type: 'date' },
  { k: 'notes', label: 'Notas', type: 'textarea' },
];

function HireModal({ c, onClose }: { c: Row; onClose: () => void }) {
  const [f, setF] = useState({ hireDate: today(), baseSalary: String(c.expectedSalary ?? ''), contractType: 'SEM_TERMO', contractEndDate: '' });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      title={`Contratar ${c.name}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post('/hr/people/hire', { candidateId: c.id, ...f, contractEndDate: f.contractEndDate || null });
              refresh();
              onClose();
            }, 'Colaborador criado, com contrato e tarefas de acolhimento')
          }
        >
          Contratar
        </button>
      }
    >
      <p className="muted small">
        Cria a ficha do colaborador com os dados do candidato, regista o contrato e a remuneração inicial e prepara as tarefas de acolhimento. Complete depois o NIF, NISS e IBAN na
        ficha.
      </p>
      <div className="form-grid">
        <Field label="Data de admissão">
          <input type="date" value={f.hireDate} onChange={(e) => setF({ ...f, hireDate: e.target.value })} />
        </Field>
        <Field label="Vencimento base">
          <input type="number" step="any" value={f.baseSalary} onChange={(e) => setF({ ...f, baseSalary: e.target.value })} />
        </Field>
        <Field label="Contrato">
          <select value={f.contractType} onChange={(e) => setF({ ...f, contractType: e.target.value })}>
            {Object.entries(CONTRACTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fim do contrato (termo)">
          <input type="date" value={f.contractEndDate} onChange={(e) => setF({ ...f, contractEndDate: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function CandForm({ c, onClose }: { c: Row | null; onClose: () => void }) {
  return (
    <RecordForm
      entity="candidates"
      fields={CAND_FIELDS}
      row={c}
      title={c ? c.name : 'Novo candidato'}
      onClose={onClose}
      extra={c ? <FileBox entity="candidates" id={c.id} name={c.cvName} /> : <p className="muted small">Grave o candidato para anexar o CV.</p>}
    />
  );
}

/** Candidatos em quadro por fase (pipeline) */
export function Candidates() {
  const [sp] = useSearchParams();
  const [jobId, setJobId] = useState(sp.get('jobId') ?? '');
  const { data: jobs = [] } = useHr<Row[]>('/hr/p/jobs');
  const { data } = useHr<Row[]>('/hr/p/candidates', { jobId });
  const [edit, setEdit] = useState<Row | null | undefined>(undefined);
  const [hire, setHire] = useState<Row | null>(null);
  const { run } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const move = (c: Row, stage: string) =>
    run(async () => {
      await put(`/hr/p/candidates/${c.id}`, { stage });
      refresh();
    });
  return (
    <>
      <PageHead title="🧑‍💼 Candidatos" sub="Pipeline de recrutamento: avance cada candidato de fase até à contratação">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(null)}>
            ➕ Novo candidato
          </button>
        )}
      </PageHead>
      <Toolbar>
        <Field label="Vaga">
          <select value={jobId} onChange={(e) => setJobId(e.target.value)}>
            <option value="">Todas</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.number} · {j.title}
              </option>
            ))}
          </select>
        </Field>
      </Toolbar>
      {!data ? (
        <Loading />
      ) : (
        <div className="kanban">
          {STAGES.map((s, i) => {
            const list = data.filter((c) => c.stage === s);
            return (
              <div key={s} className="kanban-col">
                <div className="kanban-head">
                  <St s={s} /> <span className="muted small">{list.length}</span>
                </div>
                {list.map((c) => (
                  <div key={c.id} className="kanban-card" onClick={() => setEdit(c)}>
                    <strong>{c.name}</strong>
                    <div className="muted small">
                      {c.jobTitle ?? 'Sem vaga'} · {c.city || '—'}
                    </div>
                    <div className="small">
                      {'★'.repeat(c.rating || 0)}
                      {'☆'.repeat(Math.max(0, 5 - (c.rating || 0)))} {c.expectedSalary ? `· ${money(c.expectedSalary)}` : ''} {c.hasCv ? '· 📎 CV' : ''}
                    </div>
                    {can('MANAGER') && !['CONTRATADO'].includes(s) && (
                      <div className="row" style={{ gap: 4, marginTop: 6, flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
                        {i > 0 && i < 5 && (
                          <button className="btn small ghost" onClick={() => move(c, STAGES[i - 1])}>
                            ◀
                          </button>
                        )}
                        {i < 3 && (
                          <button className="btn small" onClick={() => move(c, STAGES[i + 1])}>
                            ▶ {STAGES[i + 1][0] + STAGES[i + 1].slice(1).toLowerCase()}
                          </button>
                        )}
                        {['ENTREVISTA', 'PROPOSTA'].includes(s) && (
                          <button className="btn small primary" onClick={() => setHire(c)}>
                            ✅ Contratar
                          </button>
                        )}
                        {i < 4 && (
                          <button className="btn small ghost" onClick={() => move(c, 'REJEITADO')}>
                            ✕
                          </button>
                        )}
                      </div>
                    )}
                    {s === 'CONTRATADO' && c.employeeId && (
                      <div className="small" onClick={(e) => e.stopPropagation()}>
                        <EmpLink id={c.employeeId} name="Ver ficha 360°" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {edit !== undefined && <CandForm c={edit} onClose={() => setEdit(undefined)} />}
      {hire && <HireModal c={hire} onClose={() => setHire(null)} />}
    </>
  );
}

const IV_KINDS = { TELEFONE: 'Telefónica', PRESENCIAL: 'Presencial', VIDEO: 'Vídeo', TECNICA: 'Técnica', FINAL: 'Final' };
export function Interviews() {
  return (
    <CrudPage
      entity="interviews"
      title="🗓️ Entrevistas"
      sub="Agenda de entrevistas e avaliação de cada uma"
      filters={[{ k: 'status', label: 'Estado', options: { AGENDADA: 'Agendada', REALIZADA: 'Realizada', CANCELADA: 'Cancelada' } }]}
      newLabel="➕ Agendar entrevista"
      fields={[
        { k: 'candidateId', label: 'Candidato', type: 'ref', ref: 'candidates', req: true, refLabel: (c) => `${c.name}${c.jobTitle ? ` · ${c.jobTitle}` : ''}` },
        { k: 'at', label: 'Data e hora', type: 'datetime', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: IV_KINDS, req: true },
        { k: 'interviewer', label: 'Entrevistador' },
        { k: 'status', label: 'Estado', type: 'select', options: { AGENDADA: 'Agendada', REALIZADA: 'Realizada', CANCELADA: 'Cancelada' }, req: true },
        { k: 'score', label: 'Avaliação (0–5)', type: 'number' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      columns={[
        { h: 'Data', r: (i) => dhm(i.at) },
        { h: 'Candidato', r: (i) => i.candidateName },
        { h: 'Vaga', r: (i) => i.jobTitle ?? '—' },
        { h: 'Tipo', r: (i) => IV_KINDS[i.kind as keyof typeof IV_KINDS] ?? i.kind },
        { h: 'Entrevistador', r: (i) => i.interviewer },
        { h: 'Nota', r: (i) => (i.score ? '★'.repeat(i.score) : '—') },
        { h: 'Estado', r: (i) => <St s={i.status} /> },
      ]}
    />
  );
}

/** Acolhimento (onboarding) e saída (offboarding): listas de tarefas por pessoa */
export function Onboarding() {
  const [sp, setSp] = useSearchParams();
  const kind = sp.get('kind') === 'OFFBOARDING' ? 'OFFBOARDING' : 'ONBOARDING';
  const [showDone, setShowDone] = useState(false);
  const { data } = useHr<Row[]>('/hr/p/tasks', { kind });
  const { run } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const toggle = (t: Row) =>
    run(async () => {
      await post(`/hr/people/tasks/${t.id}/done`, { done: !t.doneAt });
      refresh();
    });
  const groups = new Map<string, Row[]>();
  for (const t of data ?? []) groups.set(t.employeeId, [...(groups.get(t.employeeId) ?? []), t]);
  const list = [...groups.values()].filter((g) => showDone || g.some((t) => !t.doneAt));
  return (
    <>
      <PageHead
        title={kind === 'ONBOARDING' ? '🎒 Onboarding' : '🚪 Offboarding'}
        sub="Tarefas criadas automaticamente ao contratar e ao registar a saída (o modelo edita-se em Compliance › Regras)"
      />
      <Toolbar>
        <Tabs
          tabs={[
            ['ONBOARDING', '🎒 Acolhimento'],
            ['OFFBOARDING', '🚪 Saída'],
          ]}
          value={kind}
          onChange={(k) => setSp({ kind: k }, { replace: true })}
        />
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Mostrar concluídos
        </label>
      </Toolbar>
      {!data ? (
        <Loading />
      ) : !list.length ? (
        <div className="empty">Sem processos em curso.</div>
      ) : (
        list.map((g) => {
          const done = g.filter((t) => t.doneAt).length;
          return (
            <Section
              key={g[0].employeeId}
              title={<EmpLink id={g[0].employeeId} name={g[0].employeeName} />}
              sub={`${g[0].employeeJobTitle || ''} · ${kind === 'ONBOARDING' ? `admissão ${dd(g[0].hireDate)}` : `saída ${dd(g[0].terminationDate)}`} · ${done}/${g.length} concluídas`}
            >
              <div className="stack" style={{ gap: 4 }}>
                {g.map((t) => (
                  <label key={t.id} className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <input type="checkbox" checked={!!t.doneAt} disabled={!can('MANAGER')} onChange={() => toggle(t)} />
                    <span style={{ flex: 1, textDecoration: t.doneAt ? 'line-through' : undefined }}>{t.title}</span>
                    <span className="muted small">{t.owner}</span>
                    <span className={`small ${!t.doneAt && String(t.dueDate) < today() ? 'neg' : 'muted'}`}>{dd(t.dueDate)}</span>
                  </label>
                ))}
              </div>
            </Section>
          );
        })
      )}
    </>
  );
}
