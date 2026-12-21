import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtEur0, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, useAction } from '../../components/ui';
import { openFile, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, today } from '../../lib/format';
import { CrudPage, dd, EmpLink, money, nn, type Row, Section, St, StatusBtn, Toolbar, useEmployees, useHr, useHrRefresh } from './common';
import { SalaryModal } from './People';

const RUN_ST: Record<string, string> = { DRAFT: 'Rascunho', CLOSED: 'Fechado', PAID: 'Pago' };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Processamento salarial: o que entra no mês vindo de RH (horas extra, prémios, ajudas de custo) + acesso ao processamento */
export function PayrollHub() {
  const [ym, setYm] = useState(today().slice(0, 7));
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const { data: feed } = useHr('/hr/people/payroll-feed', { year, month });
  const { data: runs = [] } = useHr<Row[]>('/hr/payroll');
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const total = feed
    ? feed.overtime.reduce((t: number, o: Row) => t + nn(o.amount), 0) +
      feed.bonuses.reduce((t: number, o: Row) => t + nn(o.amount), 0) +
      feed.travel.reduce((t: number, o: Row) => t + nn(o.allowance) + nn(o.kmAmount), 0)
    : 0;
  return (
    <>
      <PageHead title="💰 Processamento salarial" sub="Recibos com IRS e Segurança Social, subsídios e abonos — e o que vem de RH para cada mês">
        <Link className="btn primary" to="/rh?tab=processamento">
          Abrir processamento
        </Link>
        <Link className="btn" to="/rh?tab=parametros">
          ⚙️ Parâmetros e tabelas IRS
        </Link>
        <Link className="btn" to="/rh?tab=simulador">
          🧮 Simulador
        </Link>
      </PageHead>
      <Section
        title="📥 A incluir no processamento"
        sub="Horas extra, prémios e ajudas de custo aprovados e ainda não pagos. Ao incluir, entram como acertos no recibo (o processamento tem de estar em rascunho)."
        actions={
          <Toolbar>
            <Field label="Mês">
              <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} />
            </Field>
            {can('MANAGER') && feed?.run?.status === 'DRAFT' && total > 0 && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(
                    async () => {
                      const r = await post<{ lines: number }>('/hr/people/payroll-feed', { year, month });
                      refresh();
                      return r;
                    },
                    (r) => `${r.lines} linhas incluídas nos recibos`,
                  )
                }
              >
                Incluir no processamento de {MONTHS[month - 1]}
              </button>
            )}
          </Toolbar>
        }
      >
        {!feed ? (
          <Loading />
        ) : (
          <>
            <p className="small">
              Processamento de {MONTHS[month - 1]} {year}:{' '}
              {feed.run ? <strong>{RUN_ST[feed.run.status] ?? feed.run.status}</strong> : <span className="muted">ainda não criado</span>} · total a incluir{' '}
              <strong>{eur(total)}</strong>
            </p>
            <DataTable
              noExport
              rows={[
                ...feed.overtime.map((o: Row) => ({ ...o, what: `⏱️ Horas extra ${dd(o.date)} (${o.hours} h)`, v: o.amount })),
                ...feed.bonuses.map((o: Row) => ({ ...o, what: `🏆 ${o.description || o.kind}`, v: o.amount })),
                ...feed.travel.map((o: Row) => ({ ...o, what: `✈️ Ajudas de custo ${o.destination ?? ''}`, v: nn(o.allowance) + nn(o.kmAmount) })),
              ]}
              empty="Nada aprovado para incluir neste mês."
              columns={[
                { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.name} /> },
                { h: 'Descrição', r: (r) => r.what },
                { h: 'Valor', r: (r) => money(r.v), num: true },
              ]}
            />
          </>
        )}
      </Section>
      <Section title="📚 Processamentos">
        <DataTable
          rows={runs}
          columns={[
            { h: 'Mês', r: (r) => `${MONTHS[r.month - 1]} ${r.year}` },
            { h: 'Estado', r: (r) => RUN_ST[r.status] ?? r.status },
            { h: 'Ilíquido', r: (r) => money(r.grossTotal), num: true },
            { h: 'IRS', r: (r) => money(r.irsTotal), num: true },
            { h: 'SS trabalhador', r: (r) => money(r.ssTotal), num: true },
            { h: 'SS empresa', r: (r) => money(r.employerSsTotal), num: true },
            { h: 'Líquido', r: (r) => money(r.netTotal), num: true },
            { h: 'Pagamento', r: (r) => dd(r.paymentDate) },
          ]}
        />
      </Section>
    </>
  );
}

/** Remunerações: vencimentos face às bandas das funções e histórico de alterações */
export function Compensation() {
  const emps = useEmployees();
  const { data: pos = [] } = useHr<Row[]>('/hr/p/positions');
  const { data: hist } = useHr<Row[]>('/hr/p/salaryChanges');
  const { data: s } = useHr('/hr/intel/settings');
  const [edit, setEdit] = useState<Row | null>(null);
  const { can } = useAuth();
  const band = new Map(pos.map((p) => [p.name, p]));
  const min = s?.rules?.minimumWage ?? 0;
  const paid = emps.filter((e) => nn(e.baseSalary) > 0);
  const avg = paid.length ? paid.reduce((t, e) => t + nn(e.baseSalary), 0) / paid.length : 0;
  const sorted = paid.map((e) => nn(e.baseSalary)).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  return (
    <>
      <PageHead title="💶 Remunerações" sub="Vencimento base de cada pessoa face à banda salarial da função, ao salário mínimo e ao histórico" />
      <KpiGrid>
        <Kpi label="Massa salarial (base mensal)" value={paid.reduce((t, e) => t + nn(e.baseSalary), 0)} fmt={fmtEur0} />
        <Kpi label="Vencimento médio" value={avg} fmt={fmtEur0} />
        <Kpi label="Mediana" value={median} fmt={fmtEur0} />
        <Kpi label="Salário mínimo de referência" value={min} fmt={fmtEur0} sub="confirme o valor em vigor" />
      </KpiGrid>
      <Section title="Vencimentos e bandas">
        <DataTable
          rows={emps}
          columns={[
            { h: 'Colaborador', r: (e) => <EmpLink id={e.id} name={e.name} /> },
            { h: 'Função', r: (e) => e.jobTitle },
            { h: 'Vencimento base', r: (e) => money(e.baseSalary), num: true },
            {
              h: 'Banda',
              r: (e) => {
                const p = band.get(e.jobTitle);
                return p && nn(p.maxSalary) ? `${money(p.minSalary)} – ${money(p.maxSalary)}` : '—';
              },
            },
            {
              h: 'Posição na banda',
              r: (e) => {
                const p = band.get(e.jobTitle);
                const v = nn(e.baseSalary);
                if (!v) return <span className="muted">sem vencimento</span>;
                if (min && v < min && nn(e.weeklyHours) >= 40) return <span className="badge red">abaixo do mínimo</span>;
                if (!p || !nn(p.maxSalary)) return '—';
                if (v < nn(p.minSalary)) return <span className="badge orange">abaixo</span>;
                if (v > nn(p.maxSalary)) return <span className="badge purple">acima</span>;
                const pct = ((v - nn(p.minSalary)) / (nn(p.maxSalary) - nn(p.minSalary) || 1)) * 100;
                return <span className="badge green">{Math.round(pct)}%</span>;
              },
            },
            {
              h: '',
              r: (e) =>
                can('MANAGER') && (
                  <button
                    className="btn small"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setEdit(e);
                    }}
                  >
                    💶 Alterar
                  </button>
                ),
            },
          ]}
        />
      </Section>
      <Section title="Histórico de alterações">
        <DataTable
          rows={hist}
          empty="Sem alterações registadas."
          columns={[
            { h: 'Data', r: (h) => dd(h.date) },
            { h: 'Colaborador', r: (h) => <EmpLink id={h.employeeId} name={h.employeeName} /> },
            { h: 'Anterior', r: (h) => money(h.oldSalary), num: true },
            { h: 'Novo', r: (h) => money(h.newSalary), num: true },
            { h: 'Variação', r: (h) => (nn(h.oldSalary) ? `${(((nn(h.newSalary) - nn(h.oldSalary)) / nn(h.oldSalary)) * 100).toFixed(1).replace('.', ',')}%` : '—'), num: true },
            { h: 'Motivo', r: (h) => h.reason },
            { h: 'Notas', r: (h) => h.notes },
          ]}
        />
      </Section>
      {edit && <SalaryModal emp={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

const BONUS_KIND = {
  DESEMPENHO: 'Desempenho',
  OBJETIVOS: 'Objetivos',
  ASSIDUIDADE: 'Assiduidade',
  PRODUTIVIDADE: 'Produtividade',
  GRATIFICACAO: 'Gratificação',
  BALANCO: 'Gratificação de balanço',
  OUTRO: 'Outro',
};
export function Bonuses() {
  return (
    <CrudPage
      entity="bonuses"
      title="🏆 Prémios"
      sub="Prémios propostos e aprovados — os aprovados entram no processamento do mês"
      filters={[
        'employee',
        'period',
        { k: 'status', label: 'Estado', options: { PROPOSTO: 'Proposto', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', PROCESSADO: 'No vencimento' } },
      ]}
      newLabel="➕ Propor prémio"
      editable={(b) => b.status !== 'PROCESSADO'}
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Aprovados" value={rows.filter((r) => ['APROVADO', 'PROCESSADO'].includes(r.status)).reduce((t, r) => t + nn(r.amount), 0)} fmt={fmtEur0} />
          <Kpi label="Propostos" value={rows.filter((r) => r.status === 'PROPOSTO').reduce((t, r) => t + nn(r.amount), 0)} fmt={fmtEur0} />
          <Kpi label="N.º de prémios" value={rows.length} fmt={fmtInt} />
        </KpiGrid>
      )}
      rowActions={(b) =>
        b.status === 'PROPOSTO' && (
          <span className="row" style={{ gap: 4 }}>
            <StatusBtn entity="bonuses" id={b.id} to="APROVADO" label="✓ Aprovar" />
            <StatusBtn entity="bonuses" id={b.id} to="REJEITADO" label="✕" cls="small ghost" />
          </span>
        )
      }
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'period', label: 'Mês a pagar', type: 'period', req: true, def: today().slice(0, 7) },
        { k: 'kind', label: 'Tipo', type: 'select', options: BONUS_KIND, req: true },
        { k: 'description', label: 'Descrição' },
        { k: 'amount', label: 'Valor', type: 'number', req: true },
        { k: 'irs', label: 'Sujeito a IRS', type: 'bool', def: true },
        { k: 'ss', label: 'Sujeito a Segurança Social', type: 'bool', def: true },
      ]}
      columns={[
        { h: 'Mês', r: (b) => b.period },
        { h: 'Colaborador', r: (b) => <EmpLink id={b.employeeId} name={b.employeeName} /> },
        { h: 'Tipo', r: (b) => BONUS_KIND[b.kind as keyof typeof BONUS_KIND] ?? b.kind },
        { h: 'Descrição', r: (b) => b.description },
        { h: 'Valor', r: (b) => money(b.amount), num: true },
        { h: 'Estado', r: (b) => <St s={b.status} /> },
      ]}
    />
  );
}

export const BENEFIT_KIND: Record<string, string> = {
  SEGURO_SAUDE: 'Seguro de saúde',
  SEGURO_VIDA: 'Seguro de vida',
  TELEMOVEL: 'Telemóvel',
  VIATURA: 'Viatura',
  COMBUSTIVEL: 'Cartão combustível',
  CRECHE: 'Creche / jardim de infância',
  EDUCACAO: 'Educação',
  PPR: 'PPR / fundo de pensões',
  GINASIO: 'Ginásio',
  FORMACAO: 'Formação',
  TELETRABALHO: 'Teletrabalho (compensação)',
  OUTRO: 'Outro',
};
export function Benefits() {
  return (
    <CrudPage
      entity="benefits"
      title="🎁 Benefícios"
      sub="Benefícios por colaborador e o seu custo mensal para a empresa"
      filters={['employee', { k: 'kind', label: 'Benefício', options: BENEFIT_KIND }]}
      newLabel="➕ Novo benefício"
      summary={(rows) => {
        const act = rows.filter((r) => !r.endDate || String(r.endDate) >= today());
        return (
          <KpiGrid>
            <Kpi label="Custo mensal para a empresa" value={act.reduce((t, r) => t + nn(r.monthlyCost) - nn(r.employeeShare), 0)} fmt={fmtEur0} />
            <Kpi label="Benefícios ativos" value={act.length} fmt={fmtInt} />
            <Kpi label="Pessoas abrangidas" value={new Set(act.map((r) => r.employeeId)).size} fmt={fmtInt} />
          </KpiGrid>
        );
      }}
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'kind', label: 'Benefício', type: 'select', options: BENEFIT_KIND, req: true },
        { k: 'description', label: 'Descrição' },
        { k: 'provider', label: 'Fornecedor' },
        { k: 'monthlyCost', label: 'Custo mensal', type: 'number' },
        { k: 'employeeShare', label: 'Comparticipação do colaborador', type: 'number' },
        { k: 'taxable', label: 'Rendimento em espécie (tributável)', type: 'bool' },
        { k: 'startDate', label: 'Início', type: 'date', req: true, def: today() },
        { k: 'endDate', label: 'Fim', type: 'date' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      columns={[
        { h: 'Colaborador', r: (b) => <EmpLink id={b.employeeId} name={b.employeeName} /> },
        { h: 'Benefício', r: (b) => BENEFIT_KIND[b.kind] ?? b.kind },
        { h: 'Descrição', r: (b) => b.description },
        { h: 'Fornecedor', r: (b) => b.provider },
        { h: 'Custo mensal', r: (b) => money(b.monthlyCost), num: true },
        { h: 'Em espécie', r: (b) => (b.taxable ? 'Sim' : '') },
        { h: 'Desde', r: (b) => dd(b.startDate) },
        { h: 'Até', r: (b) => dd(b.endDate) },
      ]}
    />
  );
}

/** Recibos de vencimento de um processamento, com PDF individual */
export function Payslips() {
  const { data: runs } = useHr<Row[]>('/hr/payroll');
  const [id, setId] = useState('');
  const runId = id || runs?.[0]?.id || '';
  const { data: r } = useHr(`/hr/payroll/${runId}`, {}, !!runId);
  return (
    <>
      <PageHead title="🧾 Recibos de vencimento" sub="Recibos de cada processamento, em PDF (um a um ou todos)">
        {runId && (
          <button className="btn" onClick={() => openFile(`/hr/payroll/${runId}/pdf`)}>
            📄 Todos os recibos (PDF)
          </button>
        )}
      </PageHead>
      <Toolbar>
        <Field label="Processamento">
          <select value={runId} onChange={(e) => setId(e.target.value)}>
            {(runs ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                {MONTHS[x.month - 1]} {x.year} · {RUN_ST[x.status] ?? x.status}
              </option>
            ))}
          </select>
        </Field>
      </Toolbar>
      {!runs ? (
        <Loading />
      ) : !runs.length ? (
        <div className="empty">Ainda não há processamentos.</div>
      ) : !r ? (
        <Loading />
      ) : (
        <DataTable
          rows={r.payslips as Row[]}
          exportTitle={`Recibos ${r.month}-${r.year}`}
          columns={[
            { h: 'N.º', r: (p) => p.employeeNumber },
            { h: 'Colaborador', r: (p) => <EmpLink id={p.employeeId} name={p.employeeName} /> },
            { h: 'Dias', r: (p) => p.workedDays, num: true },
            { h: 'Ilíquido', r: (p) => money(p.grossTotal), num: true },
            { h: 'IRS', r: (p) => money(p.irs), num: true },
            { h: 'SS', r: (p) => money(p.ss), num: true },
            { h: 'Líquido', r: (p) => <strong>{money(p.net)}</strong>, num: true },
            { h: 'SS empresa', r: (p) => money(p.employerSs), num: true },
            {
              h: '',
              r: (p) => (
                <button
                  className="btn small"
                  onClick={(e) => {
                    e.stopPropagation();
                    openFile(`/hr/payroll/${runId}/pdf?payslip=${p.id}`);
                  }}
                >
                  📄 PDF
                </button>
              ),
            },
          ]}
        />
      )}
    </>
  );
}
