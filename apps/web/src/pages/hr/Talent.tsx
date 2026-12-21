import { useMemo, useState } from 'react';
import { fmtEur0, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { today } from '../../lib/format';
import { CrudPage, dd, EmpLink, EmpSelect, money, n1, nn, type Row, Section, St, Toolbar, useEmployees, useHr, useHrRefresh, year0, YearPick } from './common';

// ───────────── desempenho ─────────────

export function Goals() {
  return (
    <CrudPage
      entity="goals"
      title="🎯 Objetivos"
      sub="Objetivos individuais e de equipa, com meta, realizado e peso na avaliação"
      filters={['employee', 'year', { k: 'status', label: 'Estado', options: { ABERTO: 'Aberto', CUMPRIDO: 'Cumprido', PARCIAL: 'Parcial', FALHADO: 'Falhado' } }]}
      newLabel="➕ Novo objetivo"
      fields={[
        { k: 'employeeId', label: 'Colaborador (vazio = objetivo de equipa)', type: 'emp' },
        { k: 'department', label: 'Departamento (objetivo de equipa)' },
        { k: 'year', label: 'Ano', type: 'number', req: true, def: year0() },
        { k: 'title', label: 'Objetivo', req: true, span: true },
        { k: 'metric', label: 'Unidade', hint: 'ex.: €, %, n.º' },
        { k: 'target', label: 'Meta', type: 'number' },
        { k: 'actual', label: 'Realizado', type: 'number' },
        { k: 'weight', label: 'Peso (%)', type: 'number' },
        { k: 'dueDate', label: 'Prazo', type: 'date' },
        { k: 'status', label: 'Estado', type: 'select', options: { ABERTO: 'Aberto', CUMPRIDO: 'Cumprido', PARCIAL: 'Parcial', FALHADO: 'Falhado' }, req: true },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      columns={[
        { h: 'Ano', r: (g) => g.year },
        { h: 'Quem', r: (g) => (g.employeeId ? <EmpLink id={g.employeeId} name={g.employeeName} /> : <span className="badge">{g.department || 'Empresa'}</span>) },
        { h: 'Objetivo', r: (g) => g.title },
        { h: 'Meta', r: (g) => `${n1(g.target)} ${g.metric}`, num: true },
        { h: 'Realizado', r: (g) => `${n1(g.actual)} ${g.metric}`, num: true },
        {
          h: 'Cumprimento',
          r: (g) => {
            const p = nn(g.target) ? (nn(g.actual) / nn(g.target)) * 100 : null;
            return p == null ? '—' : <span className={p >= 100 ? 'pos' : p < 80 ? 'neg' : ''}>{Math.round(p)}%</span>;
          },
          num: true,
        },
        { h: 'Peso', r: (g) => (g.weight ? `${g.weight}%` : ''), num: true },
        { h: 'Estado', r: (g) => <St s={g.status} /> },
      ]}
    />
  );
}

function ReviewForm({ r, onClose }: { r: Row | null; onClose: () => void }) {
  const { data: s } = useHr('/hr/intel/settings');
  const crit: string[] = s?.rules?.reviewCriteria ?? [];
  const [f, setF] = useState<Row>(
    r ?? { employeeId: '', year: year0(), period: 'ANUAL', reviewer: '', scores: {}, performance: 2, potential: 2, strengths: '', improvements: '', status: 'RASCUNHO' },
  );
  const scores: Record<string, number> = typeof f.scores === 'string' ? JSON.parse(f.scores) : (f.scores ?? {});
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const avg = Object.values(scores).filter((x) => x > 0);
  const save = () =>
    run(async () => {
      const body = {
        employeeId: f.employeeId,
        year: Number(f.year),
        period: f.period,
        reviewer: f.reviewer,
        scores,
        performance: Number(f.performance),
        potential: Number(f.potential),
        strengths: f.strengths,
        improvements: f.improvements,
        status: f.status,
      };
      if (r) await put(`/hr/p/reviews/${r.id}`, body);
      else await post('/hr/p/reviews', body);
      refresh();
      onClose();
    }, 'Avaliação guardada');
  return (
    <Modal
      wide
      title={r ? `Avaliação ${r.year} · ${r.employeeName}` : 'Nova avaliação'}
      onClose={onClose}
      footer={
        can('MANAGER') && (
          <>
            {r && (
              <button
                className="btn danger"
                onClick={() =>
                  confirm('Apagar esta avaliação?') &&
                  run(async () => {
                    await del(`/hr/p/reviews/${r.id}`);
                    refresh();
                    onClose();
                  })
                }
              >
                Apagar
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button className="btn primary" disabled={busy} onClick={save}>
              Guardar
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        {!r && <EmpSelect value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} />}
        <Field label="Ano">
          <input type="number" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} />
        </Field>
        <Field label="Período">
          <select value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })}>
            <option value="ANUAL">Anual</option>
            <option value="S1">1.º semestre</option>
            <option value="S2">2.º semestre</option>
            <option value="EXPERIMENTAL">Período experimental</option>
          </select>
        </Field>
        <Field label="Avaliador">
          <input value={f.reviewer} onChange={(e) => setF({ ...f, reviewer: e.target.value })} />
        </Field>
      </div>
      <h4>Critérios (1 = insuficiente · 5 = excelente)</h4>
      <div className="form-grid">
        {crit.map((c) => (
          <Field key={c} label={c}>
            <select value={scores[c] ?? 0} onChange={(e) => setF({ ...f, scores: { ...scores, [c]: Number(e.target.value) } })}>
              <option value={0}>—</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Field label="Média">
          <strong>{avg.length ? n1(avg.reduce((a, b) => a + b, 0) / avg.length) : '—'}</strong>
        </Field>
      </div>
      <h4>Talent matrix</h4>
      <div className="form-grid">
        <Field label="Desempenho">
          <select value={f.performance} onChange={(e) => setF({ ...f, performance: e.target.value })}>
            <option value={1}>1 · Abaixo do esperado</option>
            <option value={2}>2 · Cumpre</option>
            <option value={3}>3 · Supera</option>
          </select>
        </Field>
        <Field label="Potencial">
          <select value={f.potential} onChange={(e) => setF({ ...f, potential: e.target.value })}>
            <option value={1}>1 · Na função atual</option>
            <option value={2}>2 · Pode crescer</option>
            <option value={3}>3 · Alto potencial</option>
          </select>
        </Field>
        <Field label="Pontos fortes" className="span-2">
          <textarea rows={2} value={f.strengths} onChange={(e) => setF({ ...f, strengths: e.target.value })} />
        </Field>
        <Field label="A melhorar / plano de desenvolvimento" className="span-2">
          <textarea rows={2} value={f.improvements} onChange={(e) => setF({ ...f, improvements: e.target.value })} />
        </Field>
        <Field label="Estado">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="RASCUNHO">Rascunho</option>
            <option value="CONCLUIDA">Concluída</option>
          </select>
        </Field>
      </div>
    </Modal>
  );
}

export function Reviews() {
  const [year, setYear] = useState(year0());
  const { data } = useHr<Row[]>('/hr/p/reviews', { year });
  const [edit, setEdit] = useState<Row | null | undefined>(undefined);
  const { can } = useAuth();
  const done = (data ?? []).filter((r) => r.status === 'CONCLUIDA');
  return (
    <>
      <PageHead title="📋 Avaliações de desempenho" sub="Avaliação por critérios, desempenho e potencial (alimenta a Talent Matrix)">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(null)}>
            ➕ Nova avaliação
          </button>
        )}
      </PageHead>
      <Toolbar>
        <YearPick value={year} onChange={setYear} />
      </Toolbar>
      <KpiGrid>
        <Kpi label="Concluídas" value={done.length} fmt={fmtInt} />
        <Kpi label="Em rascunho" value={(data ?? []).length - done.length} fmt={fmtInt} />
        <Kpi label="Nota média" value={done.length ? done.reduce((t, r) => t + nn(r.overall), 0) / done.length : null} fmt={(v) => n1(v)} />
      </KpiGrid>
      <DataTable
        rows={data}
        onRow={setEdit}
        columns={[
          { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
          { h: 'Função', r: (r) => r.employeeJobTitle },
          { h: 'Período', r: (r) => r.period },
          { h: 'Avaliador', r: (r) => r.reviewer },
          { h: 'Nota', r: (r) => n1(r.overall), num: true },
          { h: 'Desempenho', r: (r) => r.performance, num: true },
          { h: 'Potencial', r: (r) => r.potential, num: true },
          { h: 'Estado', r: (r) => <St s={r.status} /> },
        ]}
      />
      {edit !== undefined && <ReviewForm r={edit} onClose={() => setEdit(undefined)} />}
    </>
  );
}

const BOX: Record<string, [string, string]> = {
  '3-3': ['⭐ Estrela', '#b7e1b5'],
  '2-3': ['🚀 Alto potencial', '#cde8c4'],
  '1-3': ['💎 Diamante por lapidar', '#e6efd0'],
  '3-2': ['🏅 Forte desempenho', '#cde8c4'],
  '2-2': ['👍 Pilar', '#eef2e0'],
  '1-2': ['🧩 Inconsistente', '#f6ebd2'],
  '3-1': ['🎯 Especialista', '#e6efd0'],
  '2-1': ['⚙️ Profissional eficaz', '#f6ebd2'],
  '1-1': ['⚠️ Risco', '#f5d6d3'],
};
/** Talent Matrix (9-box): desempenho × potencial da última avaliação */
export function TalentMatrix() {
  const [year, setYear] = useState(year0());
  const { data } = useHr<Row[]>('/hr/p/reviews', { year });
  const last = useMemo(() => {
    const m = new Map<string, Row>();
    for (const r of data ?? []) if (!m.has(r.employeeId) || r.status === 'CONCLUIDA') m.set(r.employeeId, r);
    return [...m.values()];
  }, [data]);
  return (
    <>
      <PageHead title="🧭 Talent Matrix" sub="Matriz 9-box: desempenho (horizontal) × potencial (vertical), a partir das avaliações do ano" />
      <Toolbar>
        <YearPick value={year} onChange={setYear} />
      </Toolbar>
      {!data ? (
        <Loading />
      ) : (
        <div className="nine-box">
          {[3, 2, 1].map((pot) =>
            [1, 2, 3].map((perf) => {
              const [label, bg] = BOX[`${perf}-${pot}`];
              const ppl = last.filter((r) => r.performance === perf && r.potential === pot);
              return (
                <div key={`${perf}-${pot}`} className="nine-cell" style={{ background: bg }}>
                  <div className="small">
                    <strong>{label}</strong> <span className="muted">({ppl.length})</span>
                  </div>
                  {ppl.map((r) => (
                    <div key={r.id} className="small">
                      <EmpLink id={r.employeeId} name={r.employeeName} />
                    </div>
                  ))}
                </div>
              );
            }),
          )}
        </div>
      )}
      <p className="muted small">↑ Potencial · Desempenho →. Pessoas sem avaliação no ano não aparecem.</p>
    </>
  );
}

/** Carreiras: percursos entre funções, bandas e quem ocupa cada função */
export function Careers() {
  const { data: pos } = useHr<Row[]>('/hr/p/positions');
  const emps = useEmployees();
  if (!pos) return <Loading />;
  const byId = new Map(pos.map((p) => [p.id, p]));
  const targets = new Set(pos.map((p) => p.nextPositionId).filter(Boolean));
  const starts = pos.filter((p) => !targets.has(p.id));
  const path = (p: Row) => {
    const out: Row[] = [p];
    let x = p;
    while (x.nextPositionId && byId.has(x.nextPositionId) && out.length < 10) {
      x = byId.get(x.nextPositionId)!;
      out.push(x);
    }
    return out;
  };
  const depts = [...new Set(pos.map((p) => p.department || 'Geral'))];
  return (
    <>
      <PageHead title="🪜 Carreiras" sub="Percursos de carreira entre funções (defina a 'função seguinte' em Organização › Funções)" />
      {depts.map((d) => (
        <Section key={d} title={d}>
          {starts
            .filter((p) => (p.department || 'Geral') === d)
            .map((p) => (
              <div key={p.id} className="career-path">
                {path(p).map((x, i) => (
                  <span key={x.id} className="row" style={{ gap: 6, alignItems: 'center' }}>
                    {i > 0 && <span className="muted">→</span>}
                    <span className="career-step">
                      <strong>{x.name}</strong> {x.keyRole && <span className="badge red">crítica</span>}
                      <div className="muted small">
                        Nível {x.level} · {nn(x.maxSalary) ? `${fmtEur0(nn(x.minSalary))}–${fmtEur0(nn(x.maxSalary))}` : 'sem banda'}
                      </div>
                      <div className="small">
                        {emps
                          .filter((e) => e.jobTitle === x.name)
                          .map((e) => e.name)
                          .join(', ') || <span className="muted">por ocupar</span>}
                      </div>
                    </span>
                  </span>
                ))}
              </div>
            ))}
        </Section>
      ))}
    </>
  );
}

export function Succession() {
  return (
    <CrudPage
      entity="succession"
      title="♟️ Planos de sucessão"
      sub="Sucessores para as funções críticas, prontidão e risco de saída do titular"
      newLabel="➕ Novo sucessor"
      fields={[
        { k: 'positionId', label: 'Função', type: 'ref', ref: 'positions' },
        { k: 'holderId', label: 'Titular atual', type: 'emp' },
        { k: 'successorId', label: 'Sucessor', type: 'emp', req: true },
        { k: 'readiness', label: 'Prontidão', type: 'select', options: { PRONTO: 'Pronto agora', '1_2_ANOS': '1 a 2 anos', '3_ANOS': '3 ou mais anos' }, req: true },
        { k: 'risk', label: 'Risco de perda do titular', type: 'select', options: { BAIXO: 'Baixo', MEDIO: 'Médio', ALTO: 'Alto' }, req: true },
        { k: 'notes', label: 'Plano de desenvolvimento', type: 'textarea' },
      ]}
      columns={[
        { h: 'Função', r: (s) => s.positionName ?? '—' },
        { h: 'Titular', r: (s) => (s.holderId ? <EmpLink id={s.holderId} name={s.holderName} /> : <span className="badge orange">por ocupar</span>) },
        { h: 'Sucessor', r: (s) => <EmpLink id={s.successorId} name={s.successorName} /> },
        { h: 'Função atual do sucessor', r: (s) => s.successorJobTitle },
        { h: 'Prontidão', r: (s) => <St s={s.readiness} /> },
        { h: 'Risco', r: (s) => <St s={s.risk} /> },
        { h: 'Plano', r: (s) => s.notes },
      ]}
    />
  );
}

// ───────────── formação ─────────────

function Attendees({ t }: { t: Row }) {
  const { data = [] } = useHr<Row[]>('/hr/p/attendees', { trainingId: t.id });
  const emps = useEmployees();
  const [add, setAdd] = useState('');
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const setSt = (a: Row, status: string) =>
    run(async () => {
      await put(`/hr/p/attendees/${a.id}`, { status, certificate: status === 'CONCLUIU' ? true : a.certificate });
      refresh();
    });
  return (
    <div style={{ marginTop: 12 }}>
      <h4>Formandos ({data.length})</h4>
      <DataTable
        rows={data}
        noExport
        empty="Ainda sem formandos."
        columns={[
          { h: 'Colaborador', r: (a) => a.employeeName },
          { h: 'Estado', r: (a) => <St s={a.status} /> },
          {
            h: '',
            r: (a) =>
              can('MANAGER') && (
                <span className="row" style={{ gap: 4 }}>
                  {a.status !== 'CONCLUIU' && (
                    <button className="btn small" disabled={busy} onClick={() => setSt(a, 'CONCLUIU')}>
                      ✓ Concluiu
                    </button>
                  )}
                  {a.status !== 'FALTOU' && (
                    <button className="btn small ghost" disabled={busy} onClick={() => setSt(a, 'FALTOU')}>
                      Faltou
                    </button>
                  )}
                  <button
                    className="btn small ghost"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await del(`/hr/p/attendees/${a.id}`);
                        refresh();
                      })
                    }
                  >
                    ✕
                  </button>
                </span>
              ),
          },
        ]}
      />
      {can('MANAGER') && (
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <select value={add} onChange={(e) => setAdd(e.target.value)}>
            <option value="">Inscrever…</option>
            {emps
              .filter((e) => !data.some((a) => a.employeeId === e.id))
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
          </select>
          <button
            className="btn small"
            disabled={!add || busy}
            onClick={() =>
              run(async () => {
                await post('/hr/p/attendees', { trainingId: t.id, employeeId: add, status: 'INSCRITO' });
                setAdd('');
                refresh();
              })
            }
          >
            Inscrever
          </button>
          <button
            className="btn small ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                for (const e of emps.filter((x) => !data.some((a) => a.employeeId === x.id)))
                  await post('/hr/p/attendees', { trainingId: t.id, employeeId: e.id, status: 'INSCRITO' });
                refresh();
              }, 'Todos inscritos')
            }
          >
            Inscrever todos
          </button>
        </div>
      )}
    </div>
  );
}

const TR_ST = { PLANEADA: 'Planeada', EM_CURSO: 'Em curso', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };
export function TrainingPlan() {
  const { data: k } = useHr('/hr/intel/tower');
  return (
    <CrudPage
      entity="trainings"
      title="📚 Plano de formação"
      sub="Ações de formação, formandos e horas — mínimo de 40 horas de formação certificada por trabalhador e ano (art. 131.º CT)"
      filters={[{ k: 'status', label: 'Estado', options: TR_ST }, 'q']}
      newLabel="➕ Nova ação"
      summary={(rows) => {
        const y = String(year0());
        const ry = rows.filter((r) => String(r.startDate ?? '').startsWith(y));
        return (
          <KpiGrid>
            <Kpi label="Ações no ano" value={ry.length} fmt={fmtInt} />
            <Kpi label="Custo no ano" value={ry.filter((r) => r.status !== 'CANCELADA').reduce((t, r) => t + nn(r.cost), 0)} fmt={fmtEur0} />
            <Kpi label="Horas concluídas" value={k?.training?.hours ?? null} fmt={(v) => `${n1(v)} h`} sub={k ? `de ${k.training.target} h obrigatórias` : undefined} />
          </KpiGrid>
        );
      }}
      fields={[
        { k: 'title', label: 'Ação de formação', req: true, span: true },
        { k: 'area', label: 'Área' },
        { k: 'provider', label: 'Entidade formadora' },
        { k: 'kind', label: 'Tipo', type: 'select', options: { INTERNA: 'Interna', EXTERNA: 'Externa', ELEARNING: 'E-learning' }, req: true },
        { k: 'hours', label: 'Horas', type: 'number' },
        { k: 'cost', label: 'Custo', type: 'number' },
        { k: 'startDate', label: 'Início', type: 'date' },
        { k: 'endDate', label: 'Fim', type: 'date' },
        { k: 'status', label: 'Estado', type: 'select', options: TR_ST, req: true },
        { k: 'mandatory', label: 'Obrigatória', type: 'bool' },
        { k: 'competencyId', label: 'Competência desenvolvida', type: 'ref', ref: 'competencies' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      formExtra={(t) => (t ? <Attendees t={t} /> : <p className="muted small">Grave a ação para inscrever os formandos.</p>)}
      columns={[
        { h: 'Início', r: (t) => dd(t.startDate) },
        {
          h: 'Ação',
          r: (t) => (
            <>
              {t.title} {t.mandatory && <span className="badge orange">obrigatória</span>}
            </>
          ),
        },
        { h: 'Área', r: (t) => t.area },
        { h: 'Entidade', r: (t) => t.provider },
        { h: 'Horas', r: (t) => n1(t.hours), num: true },
        { h: 'Formandos', r: (t) => `${t.completed}/${t.attendees}`, num: true },
        { h: 'Custo', r: (t) => money(t.cost), num: true },
        { h: 'Estado', r: (t) => <St s={t.status} /> },
      ]}
    />
  );
}

const COMP_CAT = { TECNICA: 'Técnica', COMPORTAMENTAL: 'Comportamental', LIDERANCA: 'Liderança', IDIOMA: 'Idioma', DIGITAL: 'Digital', SEGURANCA: 'Segurança' };
/** Matriz de competências: nível (0–5) de cada pessoa em cada competência */
export function Competencies() {
  const [tab, setTab] = useState<'matriz' | 'lista'>('matriz');
  const { data } = useHr('/hr/people/competencies/matrix');
  const { run } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const lv = useMemo(() => new Map<string, number>((data?.levels ?? []).map((l: Row) => [`${l.employeeId}|${l.competencyId}`, l.level])), [data]);
  const set = (employeeId: string, competencyId: string, level: number) =>
    run(async () => {
      await put(`/hr/people/competencies/${employeeId}`, { levels: { [competencyId]: level } });
      refresh();
    });
  const colors = ['', '#f5d6d3', '#f6ebd2', '#eef2e0', '#cde8c4', '#9fd49a'];
  return (
    <>
      <Tabs
        tabs={[
          ['matriz', '🧩 Matriz'],
          ['lista', '📖 Catálogo de competências'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'lista' ? (
        <CrudPage
          entity="competencies"
          title="📖 Catálogo de competências"
          newLabel="➕ Nova competência"
          fields={[
            { k: 'name', label: 'Competência', req: true },
            { k: 'category', label: 'Categoria', type: 'select', options: COMP_CAT, req: true },
            { k: 'description', label: 'Descrição', type: 'textarea' },
            { k: 'active', label: 'Ativa', type: 'bool', def: true },
          ]}
          columns={[
            { h: 'Competência', r: (c) => c.name },
            { h: 'Categoria', r: (c) => COMP_CAT[c.category as keyof typeof COMP_CAT] ?? c.category },
            { h: 'Pessoas', r: (c) => c.people, num: true },
            { h: 'Nível médio', r: (c) => n1(c.avgLevel), num: true },
          ]}
        />
      ) : (
        <>
          <PageHead title="🧩 Competências" sub="Nível de 0 (não aplicável) a 5 (referência) — os níveis baixos aparecem em Otimização como necessidades de formação" />
          {!data ? (
            <Loading />
          ) : (
            <div className="table-wrap">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>Colaborador</th>
                    {data.competencies.map((c: Row) => (
                      <th key={c.id} title={COMP_CAT[c.category as keyof typeof COMP_CAT]}>
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.employees.map((e: Row) => (
                    <tr key={e.id}>
                      <td className="nowrap">
                        <EmpLink id={e.id} name={e.name} />
                        <div className="muted small">{e.jobTitle}</div>
                      </td>
                      {data.competencies.map((c: Row) => {
                        const l = lv.get(`${e.id}|${c.id}`) ?? 0;
                        return (
                          <td key={c.id} style={{ background: colors[l], textAlign: 'center', padding: 2 }}>
                            {can('MANAGER') ? (
                              <select className="roster-sel" value={l} onChange={(ev) => set(e.id, c.id, Number(ev.target.value))}>
                                {[0, 1, 2, 3, 4, 5].map((n) => (
                                  <option key={n} value={n}>
                                    {n || '·'}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              l || '·'
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

export function Certifications() {
  return (
    <CrudPage
      entity="certifications"
      title="🎓 Certificações"
      sub="Certificados, cartas e habilitações com validade (CAM, ADR, empilhadores, primeiros socorros…)"
      filters={['employee', 'q']}
      newLabel="➕ Nova certificação"
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'name', label: 'Certificação', req: true },
        { k: 'issuer', label: 'Entidade emissora' },
        { k: 'number', label: 'N.º' },
        { k: 'issued', label: 'Emitida em', type: 'date' },
        { k: 'expires', label: 'Válida até', type: 'date' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      columns={[
        { h: 'Colaborador', r: (c) => <EmpLink id={c.employeeId} name={c.employeeName} /> },
        { h: 'Certificação', r: (c) => c.name },
        { h: 'Entidade', r: (c) => c.issuer },
        { h: 'N.º', r: (c) => c.number },
        { h: 'Emitida', r: (c) => dd(c.issued) },
        {
          h: 'Validade',
          r: (c) => {
            if (!c.expires) return '—';
            const d = Math.round((Date.parse(String(c.expires).slice(0, 10)) - Date.parse(today())) / 86400000);
            return <span className={`badge ${d < 0 ? 'red' : d <= 60 ? 'orange' : 'green'}`}>{dd(c.expires)}</span>;
          },
        },
      ]}
    />
  );
}
