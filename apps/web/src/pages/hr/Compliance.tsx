import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { lazyNamed } from '../../lib/lazy';
import { today } from '../../lib/format';
import { CrudPage, dd, dhm, type Row, Section, St, Toolbar, useHr, useHrRefresh, year0, YearPick } from './common';

const ProfilesTab = lazyNamed(() => import('../settings/Users'), 'ProfilesTab');

export function Legislation() {
  const { data } = useHr<Row[]>('/hr/intel/legislation');
  const [q, setQ] = useState('');
  if (!data) return <Loading />;
  const rows = data.filter((l) => !q || `${l.area} ${l.title} ${l.text} ${l.ref}`.toLowerCase().includes(q.toLowerCase()));
  const areas = [...new Set(rows.map((l) => l.area))];
  return (
    <>
      <PageHead
        title="⚖️ Legislação laboral"
        sub="Resumo das regras do Código do Trabalho e legislação conexa usadas pelo ERP. Confirme sempre a versão em vigor no Diário da República."
      />
      <Toolbar>
        <input placeholder="Procurar…" value={q} onChange={(e) => setQ(e.target.value)} />
      </Toolbar>
      {areas.map((a) => (
        <Section key={a} title={a}>
          {rows
            .filter((l) => l.area === a)
            .map((l) => (
              <div key={l.title} className="alert-item">
                <strong>{l.title}</strong> <span className="badge">{l.ref}</span>
                <div className="small">{l.text}</div>
              </div>
            ))}
        </Section>
      ))}
    </>
  );
}

export function Obligations() {
  const [year, setYear] = useState(year0());
  const { data } = useHr<Row[]>('/hr/intel/obligations', { year });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const [show, setShow] = useState<'all' | 'open'>('open');
  const rows = (data ?? []).filter((o) => show === 'all' || o.status !== 'FEITO');
  const n = (s: string) => (data ?? []).filter((o) => o.status === s).length;
  return (
    <>
      <PageHead title="📅 Obrigações legais" sub="Calendário de declarações, pagamentos e obrigações de RH (AT, Segurança Social, ACT/GEP)" />
      <Toolbar>
        <YearPick value={year} onChange={setYear} />
        <select value={show} onChange={(e) => setShow(e.target.value as 'all' | 'open')}>
          <option value="open">Por cumprir</option>
          <option value="all">Todas</option>
        </select>
      </Toolbar>
      <KpiGrid>
        <Kpi label="Em atraso" value={n('ATRASO')} fmt={fmtInt} tone={n('ATRASO') ? 'bad' : 'good'} />
        <Kpi label="Nos próximos 15 dias" value={n('BREVE')} fmt={fmtInt} tone={n('BREVE') ? 'warn' : undefined} />
        <Kpi label="Cumpridas" value={n('FEITO')} fmt={fmtInt} sub={`de ${(data ?? []).length}`} />
      </KpiGrid>
      <DataTable
        rows={rows}
        exportTitle={`Obrigações legais ${year}`}
        columns={[
          { h: 'Prazo', r: (o) => dd(o.date) },
          {
            h: 'Obrigação',
            r: (o) => (
              <>
                {o.title}
                <div className="muted small">{o.text}</div>
              </>
            ),
          },
          { h: 'Entidade', r: (o) => o.entity },
          { h: 'Estado', r: (o) => <St s={o.status} /> },
          {
            h: '',
            r: (o) =>
              can('MANAGER') && (
                <label className="row small" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={o.done}
                    disabled={busy}
                    onChange={(e) =>
                      run(async () => {
                        await post('/hr/intel/obligations', { key: o.key, done: e.target.checked });
                        refresh();
                      })
                    }
                  />
                  cumprida {o.doneAt && <span className="muted">{dd(o.doneAt)}</span>}
                </label>
              ),
          },
        ]}
      />
    </>
  );
}

function Acks({ p }: { p: Row }) {
  const { data } = useHr<Row[]>(`/hr/people/policies/${p.id}/acks`);
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  if (!data) return <Loading />;
  const missing = data.filter((a) => !a.at);
  const set = (ids: string[], on: boolean) =>
    run(async () => {
      await post(`/hr/people/policies/${p.id}/acks`, { employeeIds: ids, on });
      refresh();
    });
  return (
    <div style={{ marginTop: 12 }}>
      <h4>
        Tomadas de conhecimento: {data.length - missing.length}/{data.length}
      </h4>
      {can('MANAGER') && missing.length > 0 && (
        <button
          className="btn small"
          disabled={busy}
          onClick={() =>
            set(
              missing.map((a) => a.employeeId),
              true,
            )
          }
        >
          Marcar todos como lidos
        </button>
      )}
      <DataTable
        rows={data}
        noExport
        columns={[
          { h: 'Colaborador', r: (a) => a.name },
          { h: 'Departamento', r: (a) => a.department },
          { h: 'Leu em', r: (a) => (a.at ? dhm(a.at) : <span className="badge orange">em falta</span>) },
          {
            h: '',
            r: (a) =>
              can('MANAGER') && (
                <button className="btn small ghost" disabled={busy} onClick={() => set([a.employeeId], !a.at)}>
                  {a.at ? 'Anular' : '✓ Leu'}
                </button>
              ),
          },
        ]}
      />
    </div>
  );
}

export function Policies() {
  return (
    <CrudPage
      entity="policies"
      title="📜 Políticas e regulamentos"
      sub="Regulamento interno, código de conduta, RGPD, assédio (obrigatório com 7 ou mais trabalhadores — art. 127.º CT), teletrabalho, segurança… com registo de tomada de conhecimento"
      filters={['q']}
      newLabel="➕ Nova política"
      fields={[
        { k: 'title', label: 'Título', req: true, span: true },
        { k: 'category', label: 'Categoria', hint: 'Conduta, RGPD, SST, Tempo de trabalho…' },
        { k: 'version', label: 'Versão' },
        { k: 'effective', label: 'Em vigor desde', type: 'date', def: today() },
        { k: 'requiresAck', label: 'Requer tomada de conhecimento', type: 'bool', def: true },
        { k: 'active', label: 'Ativa', type: 'bool', def: true },
        { k: 'body', label: 'Texto / resumo', type: 'textarea' },
      ]}
      formExtra={(p) => (p && p.requiresAck ? <Acks p={p} /> : null)}
      columns={[
        { h: 'Política', r: (p) => p.title },
        { h: 'Categoria', r: (p) => p.category },
        { h: 'Versão', r: (p) => p.version },
        { h: 'Em vigor', r: (p) => dd(p.effective) },
        { h: 'Lida por', r: (p) => (p.requiresAck ? p.acks : '—'), num: true },
        { h: 'Estado', r: (p) => (p.active ? <span className="badge green">ativa</span> : <span className="badge">inativa</span>) },
      ]}
    />
  );
}

export function Permissions() {
  return (
    <>
      <PageHead
        title="🔐 Permissões"
        sub="Perfis de acesso por módulo. Recursos humanos: leitura para utilizadores com acesso ao módulo; criar e aprovar exige Gestor; regras e automatismos exigem Administrador."
      />
      <ProfilesTab />
      <p className="muted small">
        Utilizadores e respetivos perfis: <Link to="/configuracao">Configuração › Utilizadores</Link>. Dados de saúde, salários e documentos pessoais são dados pessoais (RGPD): dê
        acesso apenas a quem precisa.
      </p>
    </>
  );
}

const ENT: Record<string, string> = { employee: 'Colaborador', payroll: 'Processamento', payroll_run: 'Processamento', absence: 'Ausência' };
export function Audit() {
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(today());
  const { data } = useHr<Row[]>('/hr/intel/audit', { from, to });
  return (
    <>
      <PageHead title="🕵️ Auditoria de RH" sub="Quem fez o quê: alterações a fichas, contratos, remunerações, aprovações e configurações" />
      <Toolbar>
        <Field label="De">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </Toolbar>
      <DataTable
        rows={data}
        exportTitle="Auditoria RH"
        columns={[
          { h: 'Quando', r: (a) => dhm(a.createdAt) },
          { h: 'Utilizador', r: (a) => a.userName ?? '—' },
          { h: 'Ação', r: (a) => a.action },
          { h: 'Área', r: (a) => ENT[a.entity] ?? String(a.entity).replace(/^rh\./, '') },
          { h: 'Detalhe', r: (a) => <span className="small muted">{a.data ? JSON.stringify(a.data).slice(0, 160) : ''}</span> },
        ]}
      />
    </>
  );
}

const RULES: Array<[string, string, string?]> = [
  ['workdayStart', 'Hora de entrada de referência', 'time'],
  ['dailyHours', 'Horas por dia'],
  ['toleranceMin', 'Tolerância de atraso (min)'],
  ['overtimeFirstHourPct', 'Hora extra em dia útil — 1.ª hora (%)'],
  ['overtimeNextHoursPct', 'Hora extra em dia útil — seguintes (%)'],
  ['overtimeRestDayPct', 'Hora extra em descanso/feriado (%)'],
  ['overtimeHighThreshold', 'Limiar anual para acréscimo majorado (h)'],
  ['overtimeHighFirstPct', 'Acima do limiar — 1.ª hora (%)'],
  ['overtimeHighNextPct', 'Acima do limiar — seguintes (%)'],
  ['overtimeHighRestPct', 'Acima do limiar — descanso/feriado (%)'],
  ['overtimeAnnualLimit', 'Limite anual de horas extra (h)'],
  ['travelDailyNational', 'Ajuda de custo diária — nacional (€)'],
  ['travelDailyIntl', 'Ajuda de custo diária — estrangeiro (€)'],
  ['kmRate', 'Compensação por km (€)'],
  ['trainingHoursYear', 'Formação mínima por ano (h)'],
  ['probationDays', 'Período experimental por omissão (dias)'],
  ['contractAlertDays', 'Alerta de fim de contrato (dias antes)'],
  ['docAlertDays', 'Alerta de documentos a caducar (dias antes)'],
  ['medicalExamMonths', 'Periodicidade dos exames de saúde (meses)'],
  ['salaryIncreasePct', 'Aumento de referência nas previsões (%)'],
  ['minimumWage', 'Salário mínimo de referência (€)'],
];
const AUTOS: Record<string, string> = {
  leaveToAbsence: 'Pedido de férias/ausência aprovado cria a ausência (entra no processamento)',
  onboardingOnHire: 'Contratar um candidato cria as tarefas de acolhimento',
  offboardingOnExit: 'Registar a saída cria as tarefas de saída',
  contractOnHire: 'Admissão regista o contrato e a remuneração inicial',
  overtimeToPayroll: 'Horas extra aprovadas entram no processamento do mês',
  bonusesToPayroll: 'Prémios aprovados entram no processamento do mês',
  travelToPayroll: 'Ajudas de custo aprovadas entram no processamento do mês',
  salaryHistory: 'Guardar o histórico quando o vencimento muda na ficha',
  attendanceFromRoster: 'Assiduidade calculada pelo turno da escala',
};
export function HrSettings() {
  const { data } = useHr('/hr/intel/settings');
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const [edit, setEdit] = useState<Row | null>(null);
  const cur = useMemo(() => edit ?? (data ? { rules: { ...data.rules }, automations: { ...data.automations } } : null), [edit, data]);
  if (!data || !cur) return <Loading />;
  const admin = can('ADMIN');
  const setRule = (k: string, v: unknown) => setEdit({ ...cur, rules: { ...cur.rules, [k]: v } });
  const list = (k: 'reviewCriteria' | 'companyValues') => (cur.rules[k] ?? []).join('\n');
  return (
    <>
      <PageHead
        title="🛠️ Regras e automatismos de RH"
        sub="Parâmetros legais e da empresa usados no cálculo de horas extra, ajudas de custo, alertas e previsões. O processamento salarial tem os seus parâmetros próprios."
      >
        <Link className="btn" to="/rh?tab=parametros">
          Parâmetros do processamento
        </Link>
      </PageHead>
      <Section title="Regras">
        <div className="form-grid">
          {RULES.map(([k, label, t]) => (
            <Field key={k} label={label}>
              <input
                type={t === 'time' ? 'time' : 'number'}
                step="any"
                disabled={!admin}
                value={cur.rules[k] ?? ''}
                onChange={(e) => setRule(k, t === 'time' ? e.target.value : Number(e.target.value))}
              />
            </Field>
          ))}
          <Field label="Critérios de avaliação (um por linha)">
            <textarea rows={5} disabled={!admin} value={list('reviewCriteria')} onChange={(e) => setRule('reviewCriteria', e.target.value.split('\n'))} />
          </Field>
          <Field label="Valores da empresa (um por linha)">
            <textarea rows={5} disabled={!admin} value={list('companyValues')} onChange={(e) => setRule('companyValues', e.target.value.split('\n'))} />
          </Field>
        </div>
      </Section>
      <Section title="Automatismos">
        {Object.entries(AUTOS).map(([k, label]) => (
          <label key={k} className="row" style={{ gap: 6, marginBottom: 4 }}>
            <input
              type="checkbox"
              disabled={!admin}
              checked={!!cur.automations[k]}
              onChange={(e) => setEdit({ ...cur, automations: { ...cur.automations, [k]: e.target.checked } })}
            />
            {label}
          </label>
        ))}
      </Section>
      {admin ? (
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn ghost"
            disabled={busy}
            onClick={() =>
              confirm('Repor todas as regras e automatismos nos valores por omissão?') &&
              run(async () => {
                await put('/hr/intel/settings', { reset: true });
                setEdit(null);
                refresh();
              }, 'Valores repostos')
            }
          >
            Repor valores por omissão
          </button>
          <span style={{ flex: 1 }} />
          <button
            className="btn primary"
            disabled={busy || !edit}
            onClick={() =>
              run(async () => {
                const rules = {
                  ...cur.rules,
                  reviewCriteria: (cur.rules.reviewCriteria ?? []).map((x: string) => x.trim()).filter(Boolean),
                  companyValues: (cur.rules.companyValues ?? []).map((x: string) => x.trim()).filter(Boolean),
                };
                await put('/hr/intel/settings', { rules, automations: cur.automations });
                setEdit(null);
                refresh();
              }, 'Regras guardadas')
            }
          >
            Guardar
          </button>
        </div>
      ) : (
        <p className="muted small">Só administradores podem alterar as regras.</p>
      )}
    </>
  );
}
