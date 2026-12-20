import { useState } from 'react';
import { DEPARTMENTS, departmentOf, isSalesRole } from './hr-roles';
import { AllowancesEditor } from './HrAllowances';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, openFile, post, put, qs } from '../lib/api';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { dmy, eur, today } from '../lib/format';
import { Commissions } from './HrCommissions';
import { Badge, DataTable, Exportable, Field, Loading, Modal, PageHead, PrintPdf, Tabs, useAction, useForm } from '../components/ui';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const RUN_STATUS: Record<string, string> = { DRAFT: 'Rascunho', CLOSED: 'Fechado', PAID: 'Pago' };
const CONTRACTS: Record<string, string> = { SEM_TERMO: 'Sem termo', TERMO_CERTO: 'Termo certo', TERMO_INCERTO: 'Termo incerto', ESTAGIO: 'Estágio', OUTRO: 'Outro' };

export function Hr() {
  type Tab = 'colaboradores' | 'ausencias' | 'processamento' | 'comissoes' | 'parametros' | 'simulador';
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'processamento';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  return (
    <>
      <PageHead title="Recursos humanos" sub="Colaboradores, férias e faltas, processamento salarial e recibos de vencimento" />
      <Tabs
        tabs={[
          ['processamento', 'Processamento salarial'],
          ['colaboradores', 'Colaboradores'],
          ['ausencias', 'Férias e ausências'],
          ['comissoes', 'Comissões'],
          ['parametros', 'Parâmetros e tabelas IRS'],
          ['simulador', 'Simulador salarial'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'colaboradores' && <Employees />}
      {tab === 'ausencias' && <Absences />}
      {tab === 'processamento' && <Payroll />}
      {tab === 'comissoes' && <Commissions />}
      {tab === 'parametros' && <HrSettings />}
      {tab === 'simulador' && <PayrollSimulator />}
    </>
  );
}

/** A função decide se é vendedor (igual ao servidor) */
export { isSalesRole };

// ───────────── Colaboradores ─────────────

function Employees() {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const { data } = useQuery({ queryKey: ['employees', q, all], queryFn: () => get('/hr/employees' + qs({ q, all: all ? 1 : undefined })) });
  return (
    <>
      <div className="card row" style={{ marginBottom: 16 }}>
        <input className="grow" style={{ maxWidth: 360 }} placeholder="Pesquisar por nome, número ou NIF" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="field check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Incluir inativos
        </label>
        <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={() => setEdit({})}>
          + Novo colaborador
        </button>
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={setEdit}
          columns={[
            { h: 'N.º', r: (e: any) => e.number },
            { h: 'Nome', r: (e: any) => <strong>{e.name}</strong> },
            {
              h: 'Função',
              r: (e: any) => (
                <>
                  {e.jobTitle}
                  {e.department ? ` · ${e.department}` : ''} {e.isSalesperson && <Badge color="blue" label="Vendedor" />}
                </>
              ),
            },
            { h: 'Contrato', r: (e: any) => CONTRACTS[e.contractType] },
            { h: 'Admissão', r: (e: any) => dmy(e.hireDate) },
            { h: 'Vencimento', num: true, r: (e: any) => eur(e.baseSalary) },
            { h: 'Sub. refeição', num: true, r: (e: any) => `${eur(e.mealAllowanceDaily)}/dia` },
            { h: 'IRS', r: (e: any) => (e.irsFixedRate ? `Taxa ${e.irsFixedRate}%` : `Tabela ${e.irsTable} · ${e.irsDependents} dep.`) },
            { h: '', r: (e: any) => (e.terminationDate ? <Badge color="red" label={`Saída ${dmy(e.terminationDate)}`} /> : e.active ? null : <Badge label="Inativo" />) },
          ]}
        />
      </div>
      {edit && <EmployeeForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function EmployeeForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({
    number: '',
    name: '',
    taxId: '',
    socialSecurityNumber: '',
    birthDate: '',
    address: '',
    postalCode: '',
    city: '',
    email: '',
    phone: '',
    iban: '',
    jobTitle: '',
    department: '',
    contractType: 'SEM_TERMO',
    hireDate: today(),
    contractEndDate: '',
    terminationDate: '',
    baseSalary: '0',
    weeklyHours: '40',
    mealAllowanceDaily: '0',
    mealAllowanceType: 'CARD',
    irsTable: 'I',
    irsDependents: '0',
    irsFixedRate: '',
    socialSecurityRate: '11',
    employerSocialSecurityRate: '23.75',
    subsidyMode: 'FULL',
    vacationDays: '22',
    salesCode: '',
    commissionPlanId: '',
    monthlySalesTarget: '0',
    allowances: [] as any[],
    notes: '',
    active: true,
    ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])),
  });
  const { data: plans = [] } = useQuery({ queryKey: ['commission-plans'], queryFn: () => get<any[]>('/commissions/plans') });
  const save = () =>
    run(async () => {
      const v: any = { ...f.values };
      ['id', 'companyId', 'createdAt', 'updatedAt'].forEach((k) => delete v[k]);
      for (const k of ['birthDate', 'contractEndDate', 'terminationDate']) v[k] = v[k] || null;
      v.irsFixedRate = v.irsFixedRate === '' ? null : String(v.irsFixedRate);
      v.irsDependents = Number(v.irsDependents);
      v.vacationDays = Number(v.vacationDays);
      for (const k of ['baseSalary', 'weeklyHours', 'mealAllowanceDaily', 'socialSecurityRate', 'employerSocialSecurityRate']) v[k] = String(v[k]);
      if (!v.number) delete v.number;
      delete v.isSalesperson;
      v.commissionPlanId = v.commissionPlanId || null;
      v.monthlySalesTarget = String(v.monthlySalesTarget || '0');
      v.allowances = (v.allowances || [])
        .filter((a: any) => Number(String(a.amount).replace(',', '.')) > 0)
        .map((a: any) => ({ ...a, amount: String(a.amount).replace(',', '.') }));
      if (initial.id) await put(`/hr/employees/${initial.id}`, v);
      else await post('/hr/employees', v);
      qc.invalidateQueries();
      onClose();
    }, 'Colaborador guardado');
  return (
    <Modal
      wide
      title={initial.id ? `${initial.number} · ${initial.name}` : 'Novo colaborador'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.values.name || !f.values.hireDate} onClick={save}>
          Guardar
        </button>
      }
    >
      <h3>Identificação</h3>
      <div className="form-grid">
        <Field label="Nome" className="span-2">
          <input autoFocus {...f.bind('name')} />
        </Field>
        <Field label="N.º (automático)">
          <input {...f.bind('number')} />
        </Field>
        <Field label="NIF">
          <input {...f.bind('taxId')} />
        </Field>
        <Field label="NISS">
          <input {...f.bind('socialSecurityNumber')} />
        </Field>
        <Field label="Data de nascimento">
          <input type="date" {...f.bind('birthDate')} />
        </Field>
        <Field label="Morada" className="span-2">
          <input {...f.bind('address')} />
        </Field>
        <Field label="Código postal">
          <input {...f.bind('postalCode')} />
        </Field>
        <Field label="Localidade">
          <input {...f.bind('city')} />
        </Field>
        <Field label="Email">
          <input {...f.bind('email')} />
        </Field>
        <Field label="Telefone">
          <input {...f.bind('phone')} />
        </Field>
        <Field label="IBAN (para transferência)" className="span-2">
          <input {...f.bind('iban')} />
        </Field>
      </div>
      <h3 className="mt">Contrato</h3>
      <div className="form-grid">
        <Field label="Departamento">
          <input list="hr-departments" {...f.bind('department')} placeholder="ex.: Comercial" />
          <datalist id="hr-departments">
            {Object.keys(DEPARTMENTS).map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
        <Field label="Função">
          <input
            list="job-titles"
            value={f.values.jobTitle ?? ''}
            placeholder="ex.: Vendedor"
            onChange={(e) => {
              const jobTitle = e.target.value;
              const dept = departmentOf(jobTitle);
              f.setValues((v: any) => ({ ...v, jobTitle, department: dept ?? v.department }));
            }}
          />
          <datalist id="job-titles">
            {(DEPARTMENTS[f.values.department ?? ''] ?? Object.values(DEPARTMENTS).flat()).map((j) => (
              <option key={j} value={j} />
            ))}
          </datalist>
        </Field>
        <Field label="Tipo de contrato">
          <select {...f.bind('contractType')}>
            {Object.entries(CONTRACTS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Admissão">
          <input type="date" {...f.bind('hireDate')} />
        </Field>
        <Field label="Fim do contrato (termo)">
          <input type="date" {...f.bind('contractEndDate')} />
        </Field>
        <Field label="Data de cessação">
          <input type="date" {...f.bind('terminationDate')} />
        </Field>
        <Field label="Horas semanais">
          <input inputMode="decimal" {...f.bind('weeklyHours')} />
        </Field>
        <Field label="Dias de férias / ano">
          <input type="number" {...f.bind('vacationDays')} />
        </Field>
      </div>
      {isSalesRole(f.values.jobTitle) ? (
        <>
          <h3 className="mt">Vendedor</h3>
          <div className="alert info">
            Com a função «{f.values.jobTitle}», este colaborador fica disponível como vendedor em clientes, documentos de venda, CRM, carteiras e análises. Se mudar a função ou
            cessar o contrato, deixa de aparecer para novos registos (os antigos mantêm-no).
          </div>
          <div className="form-grid mt">
            <Field label="Código de vendedor">
              <input {...f.bind('salesCode')} placeholder={`V${f.values.number || 'n.º'}`} style={{ textTransform: 'uppercase' }} />
            </Field>
            <Field label="Plano de comissões">
              <select {...f.bind('commissionPlanId')}>
                <option value="">— sem comissões —</option>
                {plans.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Objetivo mensal (vendas recebidas s/ IVA)">
              <input inputMode="decimal" {...f.bind('monthlySalesTarget')} />
            </Field>
          </div>
        </>
      ) : (
        <div className="muted small mt">
          Para este colaborador aparecer como vendedor, escolha uma função comercial (Vendedor, Chefe de vendas, Gestor de mercado, Key account manager, Diretor comercial…).
        </div>
      )}
      <h3 className="mt">Remuneração e descontos</h3>
      <div className="form-grid">
        <Field label="Vencimento base mensal">
          <input inputMode="decimal" {...f.bind('baseSalary')} />
        </Field>
        <Field label="Subsídio de refeição (€/dia)">
          <input inputMode="decimal" {...f.bind('mealAllowanceDaily')} />
        </Field>
        <Field label="Pago em">
          <select {...f.bind('mealAllowanceType')}>
            <option value="CARD">Cartão / vale</option>
            <option value="CASH">Dinheiro</option>
          </select>
        </Field>
        <Field label="Subsídios de férias e Natal">
          <select {...f.bind('subsidyMode')}>
            <option value="FULL">Por inteiro</option>
            <option value="TWELFTHS">Em duodécimos</option>
          </select>
        </Field>
        <Field label="Tabela de retenção IRS">
          <input {...f.bind('irsTable')} />
        </Field>
        <Field label="Dependentes">
          <input type="number" min={0} {...f.bind('irsDependents')} />
        </Field>
        <Field label="Taxa fixa de IRS % (opcional)">
          <input inputMode="decimal" {...f.bind('irsFixedRate')} />
        </Field>
        <Field label="TSU trabalhador %">
          <input inputMode="decimal" {...f.bind('socialSecurityRate')} />
        </Field>
        <Field label="TSU empresa %">
          <input inputMode="decimal" {...f.bind('employerSocialSecurityRate')} />
        </Field>
        <label className="field check">
          <input type="checkbox" {...f.check('active')} /> Ativo
        </label>
      </div>
      <h3 className="mt">Subsídios e abonos (contrato coletivo)</h3>
      <div className="muted small" style={{ marginBottom: 8 }}>
        Ative só os que se aplicam a este colaborador. Entram automaticamente no processamento salarial, com o IRS e a Segurança Social de cada um; os valores dependem do contrato
        coletivo aplicável.
      </div>
      <AllowancesEditor
        value={f.values.allowances as any[]}
        onChange={(v) => f.set('allowances', v)}
        baseSalary={String(f.values.baseSalary)}
        weeklyHours={String(f.values.weeklyHours)}
      />
      <div className="form-grid mt">
        <Field label="Notas" className="span-2">
          <textarea {...f.bind('notes')} />
        </Field>
      </div>
    </Modal>
  );
}

// ───────────── Ausências ─────────────

function Absences() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const year = new Date().getFullYear();
  const [y, setY] = useState(year);
  const [form, setForm] = useState(false);
  const { data: types = {} } = useQuery({ queryKey: ['absence-types'], queryFn: () => get('/hr/absence-types') });
  const { data: list } = useQuery({ queryKey: ['absences', y], queryFn: () => get('/hr/absences' + qs({ from: `${y}-01-01`, to: `${y}-12-31` })) });
  const { data: vac } = useQuery({ queryKey: ['vacations', y], queryFn: () => get(`/hr/vacations/${y}`) });
  return (
    <>
      <div className="row" style={{ marginBottom: 16 }}>
        <select value={y} onChange={(e) => setY(Number(e.target.value))} style={{ width: 'auto' }} aria-label="Ano">
          {[year - 1, year, year + 1].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button className="btn primary" onClick={() => setForm(true)}>
          + Registar ausência
        </button>
      </div>
      <div className="grid grid-2">
        <div className="card flush">
          <h2>Mapa de férias {y}</h2>
          <DataTable
            rows={vac}
            columns={[
              { h: 'Colaborador', r: (v: any) => `${v.number} · ${v.name}` },
              { h: 'Direito', num: true, r: (v: any) => v.entitled },
              { h: 'Gozados', num: true, r: (v: any) => v.used },
              { h: 'Saldo', num: true, r: (v: any) => <strong style={{ color: v.balance < 0 ? 'var(--red)' : undefined }}>{v.balance}</strong> },
            ]}
          />
        </div>
        <div className="card flush">
          <h2>Ausências registadas</h2>
          <DataTable
            rows={list}
            columns={[
              { h: 'Colaborador', r: (a: any) => a.employeeName },
              { h: 'Tipo', r: (a: any) => types[a.type] ?? a.type },
              { h: 'Período', r: (a: any) => (a.startDate === a.endDate ? dmy(a.startDate) : `${dmy(a.startDate)} – ${dmy(a.endDate)}`) },
              {
                h: '',
                r: (a: any) => (
                  <button
                    className="btn small danger"
                    disabled={busy}
                    onClick={() =>
                      confirm('Apagar esta ausência?') &&
                      run(async () => {
                        await del(`/hr/absences/${a.id}`);
                        qc.invalidateQueries();
                      }, 'Ausência apagada')
                    }
                  >
                    Apagar
                  </button>
                ),
              },
            ]}
          />
        </div>
      </div>
      {form && <AbsenceForm types={types} onClose={() => setForm(false)} />}
    </>
  );
}

function AbsenceForm({ types, onClose }: { types: Record<string, string>; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: emps = [] } = useQuery({ queryKey: ['employees', '', false], queryFn: () => get('/hr/employees') });
  const f = useForm({ employeeId: '', type: 'FERIAS', startDate: today(), endDate: today(), notes: '' });
  return (
    <Modal
      title="Registar ausência"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !f.values.employeeId}
          onClick={() =>
            run(async () => {
              await post('/hr/absences', f.values);
              qc.invalidateQueries();
              onClose();
            }, 'Ausência registada')
          }
        >
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Colaborador" className="span-2">
          <select {...f.bind('employeeId')}>
            <option value="">Escolha…</option>
            {emps.map((e: any) => (
              <option key={e.id} value={e.id}>
                {e.number} · {e.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo">
          <select {...f.bind('type')}>
            {Object.entries(types).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="De">
          <input type="date" {...f.bind('startDate')} />
        </Field>
        <Field label="Até">
          <input type="date" {...f.bind('endDate')} />
        </Field>
        <Field label="Notas" className="span-2">
          <input {...f.bind('notes')} />
        </Field>
      </div>
      <p className="muted small">
        Faltas injustificadas descontam 1/30 do vencimento por dia útil; baixa e licença parental por dia de calendário. Nenhuma ausência dá direito a subsídio de refeição.
      </p>
    </Modal>
  );
}

// ───────────── Processamento salarial ─────────────

function Payroll() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [sel, setSel] = useState<string | null>(null);
  const { data: runs } = useQuery({ queryKey: ['payroll-runs'], queryFn: () => get('/hr/payroll') });
  const current = sel ?? runs?.[0]?.id ?? null;
  return (
    <>
      <div className="card row" style={{ marginBottom: 16 }}>
        <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 'auto' }} aria-label="Mês">
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
        <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 100 }} aria-label="Ano" />
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const r = await post('/hr/payroll', { year, month });
              qc.invalidateQueries();
              setSel(r.id);
            }, 'Processamento criado')
          }
        >
          Processar mês
        </button>
        <span className="grow" />
        {runs?.length ? (
          <select value={current ?? ''} onChange={(e) => setSel(e.target.value)} style={{ width: 'auto' }} aria-label="Processamento">
            {runs.map((r: any) => (
              <option key={r.id} value={r.id}>
                {MONTHS[r.month - 1]} {r.year} · {RUN_STATUS[r.status]}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {current ? (
        <PayrollRun id={current} onDeleted={() => setSel(null)} />
      ) : (
        <div className="card empty">Ainda não há processamentos. Escolha o mês e clique em "Processar mês".</div>
      )}
    </>
  );
}

function PayrollRun({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [adj, setAdj] = useState<any>(null);
  const [pay, setPay] = useState(false);
  const [decl, setDecl] = useState<any>(null);
  const { data: r } = useQuery({ queryKey: ['payroll-run', id], queryFn: () => get(`/hr/payroll/${id}`) });
  if (!r) return <Loading />;
  const act = (path: string, ok: string, body?: unknown) =>
    run(async () => {
      await post(`/hr/payroll/${id}/${path}`, body);
      qc.invalidateQueries();
    }, ok);
  const warnings = r.payslips.flatMap((p: any) => p.warnings.map((w: string) => `${p.employeeName}: ${w}`));
  return (
    <>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">
            {MONTHS[r.month - 1]} {r.year} <Badge value={r.status} label={RUN_STATUS[r.status]} />
          </div>
          <div className="value">{eur(r.netTotal)}</div>
          <div className="delta">líquido a pagar · {r.payslips.length} recibos</div>
        </div>
        <div className="card kpi">
          <div className="label">Remunerações ilíquidas</div>
          <div className="value">{eur(r.grossTotal)}</div>
        </div>
        <div className="card kpi">
          <div className="label">IRS retido</div>
          <div className="value">{eur(r.irsTotal)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Segurança Social</div>
          <div className="value">{eur(Number(r.ssTotal) + Number(r.employerSsTotal))}</div>
          <div className="delta">
            trabalhador {eur(r.ssTotal)} · empresa {eur(r.employerSsTotal)}
          </div>
        </div>
      </div>
      <div className="row mt">
        {r.status === 'DRAFT' && (
          <>
            <button className="btn" disabled={busy} onClick={() => act('recalculate', 'Recalculado')}>
              Recalcular
            </button>
            <button className="btn primary" disabled={busy} onClick={() => act('close', 'Processamento fechado')}>
              Fechar processamento
            </button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                confirm('Apagar este processamento?') &&
                run(async () => {
                  await del(`/hr/payroll/${id}`);
                  qc.invalidateQueries();
                  onDeleted();
                }, 'Apagado')
              }
            >
              Apagar
            </button>
          </>
        )}
        {r.status === 'CLOSED' && (
          <>
            <button className="btn primary" disabled={busy} onClick={() => setPay(true)}>
              Registar pagamento
            </button>
            {can('ADMIN') && (
              <button className="btn" disabled={busy} onClick={() => act('reopen', 'Reaberto')}>
                Reabrir
              </button>
            )}
          </>
        )}
        {r.status === 'PAID' && can('ADMIN') && (
          <button className="btn" disabled={busy} onClick={() => confirm('Anular o pagamento? O movimento de tesouraria é estornado.') && act('unpay', 'Pagamento anulado')}>
            Anular pagamento
          </button>
        )}
        <span className="grow" />
        <PrintPdf path={`/hr/payroll/${id}/pdf`} fileName={`recibos_${r.year}_${String(r.month).padStart(2, '0')}.pdf`} label="Imprimir recibos" />
        <button className="btn" onClick={() => run(() => openFile(`/hr/payroll/${id}/transfers`, `transferencias_${r.year}_${String(r.month).padStart(2, '0')}.csv`))}>
          Ficheiro de transferências
        </button>
        <button className="btn" onClick={() => run(async () => setDecl(await get(`/hr/payroll/${id}/declarations`)))}>
          Declarações SS / DMR
        </button>
      </div>
      {warnings.length > 0 && (
        <div className="alert mt">
          {warnings.map((w: string) => (
            <div key={w}>⚠ {w}</div>
          ))}
        </div>
      )}
      <div className="card flush mt">
        <DataTable
          rows={r.payslips}
          onRow={r.status === 'DRAFT' ? setAdj : undefined}
          columns={[
            { h: 'N.º', r: (p: any) => p.employeeNumber },
            { h: 'Colaborador', r: (p: any) => <strong>{p.employeeName}</strong> },
            { h: 'Dias', num: true, r: (p: any) => p.workedDays },
            { h: 'Ilíquido', num: true, r: (p: any) => eur(p.grossTotal) },
            { h: 'IRS', num: true, r: (p: any) => eur(p.irs) },
            { h: 'SS', num: true, r: (p: any) => eur(p.ss) },
            { h: 'Outros desc.', num: true, r: (p: any) => (Number(p.otherDeductions) ? eur(p.otherDeductions) : '') },
            { h: 'Líquido', num: true, r: (p: any) => <strong>{eur(p.net)}</strong> },
            { h: 'TSU empresa', num: true, r: (p: any) => eur(p.employerSs) },
            {
              h: '',
              r: (p: any) => (
                <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <PrintPdf
                    small
                    path={`/hr/payroll/${id}/pdf?payslip=${p.id}`}
                    fileName={`recibo_${r.year}_${String(r.month).padStart(2, '0')}_${(p.name ?? 'funcionario').replace(/\s+/g, '_')}.pdf`}
                    label=""
                  />
                </span>
              ),
            },
          ]}
        />
      </div>
      {r.status === 'DRAFT' && <p className="muted small">Clique num recibo para acrescentar prémios, horas extra, adiantamentos ou outros abonos e descontos.</p>}
      {adj && <AdjustmentsForm runId={id} slip={adj} onClose={() => setAdj(null)} />}
      {pay && <PayForm runId={id} onClose={() => setPay(false)} />}
      {decl && <Declarations d={decl} onClose={() => setDecl(null)} />}
    </>
  );
}

function AdjustmentsForm({ runId, slip, onClose }: { runId: string; slip: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const [rows, setRows] = useState<any[]>(slip.adjustments.length ? slip.adjustments : []);
  const set = (i: number, patch: any) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Modal
      wide
      title={`Recibo de ${slip.employeeName}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await put(`/hr/payroll/${runId}/payslips/${slip.id}/adjustments`, {
                adjustments: rows.filter((r) => r.description && Number(r.amount)).map((r) => ({ ...r, amount: String(r.amount) })),
              });
              qc.invalidateQueries();
              onClose();
            }, 'Recibo recalculado')
          }
        >
          Guardar e recalcular
        </button>
      }
    >
      <DataTable
        rows={slip.items}
        columns={[
          { h: 'Rubrica', r: (i: any) => <span className={i.kind === 'INFO' ? 'muted' : ''}>{i.description}</span> },
          { h: 'Qtd.', num: true, r: (i: any) => i.quantity ?? '' },
          { h: 'Abonos', num: true, r: (i: any) => (i.kind === 'EARNING' ? eur(i.amount) : '') },
          { h: 'Descontos', num: true, r: (i: any) => (i.kind === 'DEDUCTION' ? eur(i.amount) : '') },
        ]}
      />
      <h3 className="mt">Abonos e descontos adicionais</h3>
      {rows.map((r, i) => (
        <div className="row" key={i} style={{ marginBottom: 6 }}>
          <input style={{ maxWidth: 260 }} placeholder="Descrição" value={r.description} onChange={(e) => set(i, { description: e.target.value })} />
          <input
            style={{ width: 110 }}
            className="right"
            inputMode="decimal"
            placeholder="Valor (− desconto)"
            value={r.amount}
            onChange={(e) => set(i, { amount: e.target.value.replace(',', '.') })}
          />
          <label className="field check">
            <input type="checkbox" checked={r.irs} onChange={(e) => set(i, { irs: e.target.checked })} /> IRS
          </label>
          <label className="field check">
            <input type="checkbox" checked={r.ss} onChange={(e) => set(i, { ss: e.target.checked })} /> TSU
          </label>
          <button className="btn icon danger" aria-label="Remover" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <div className="row">
        <button className="btn small" onClick={() => setRows([...rows, { description: 'Prémio', amount: '', irs: true, ss: true }])}>
          + Abono
        </button>
        <button className="btn small" onClick={() => setRows([...rows, { description: 'Adiantamento', amount: '-', irs: false, ss: false }])}>
          + Desconto
        </button>
      </div>
      <p className="muted small">Valores negativos sem IRS nem TSU são descontos no líquido (ex.: adiantamentos, penhoras).</p>
    </Modal>
  );
}

function PayForm({ runId, onClose }: { runId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/treasury/accounts') });
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(today());
  return (
    <Modal
      title="Pagamento dos vencimentos"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post(`/hr/payroll/${runId}/pay`, { accountId: accountId || undefined, paymentDate: date });
              qc.invalidateQueries();
              onClose();
            }, 'Pagamento registado na tesouraria')
          }
        >
          Confirmar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Conta">
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Banco por omissão</option>
            {accounts.map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Data">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function Declarations({ d, onClose }: { d: any; onClose: () => void }) {
  return (
    <Modal wide title={`Declarações ${d.period}`} onClose={onClose}>
      <div className="grid grid-2">
        <div>
          <h3>Segurança Social (declaração de remunerações)</h3>
          <div className="totals-box">
            <div>
              <span>Remunerações declaradas</span>
              <span>{eur(d.socialSecurity.remunerations)}</span>
            </div>
            <div>
              <span>Trabalhadores (11 %)</span>
              <span>{eur(d.socialSecurity.employee)}</span>
            </div>
            <div>
              <span>Entidade empregadora</span>
              <span>{eur(d.socialSecurity.employer)}</span>
            </div>
            <div className="grand">
              <span>A pagar</span>
              <span>{eur(d.socialSecurity.total)}</span>
            </div>
          </div>
        </div>
        <div>
          <h3>AT — Declaração Mensal de Remunerações</h3>
          <div className="totals-box">
            <div>
              <span>Rendimentos (categoria A)</span>
              <span>{eur(d.tax.income)}</span>
            </div>
            <div className="grand">
              <span>IRS retido a entregar</span>
              <span>{eur(d.tax.withholding)}</span>
            </div>
          </div>
        </div>
      </div>
      <DataTable
        rows={d.tax.workers}
        columns={[
          { h: 'Trabalhador', r: (w: any) => w.name },
          { h: 'NIF', r: (w: any) => w.taxId || <span style={{ color: 'var(--red)' }}>em falta</span> },
          { h: 'Rendimento', num: true, r: (w: any) => eur(w.income) },
          { h: 'IRS', num: true, r: (w: any) => eur(w.withholding) },
          { h: 'Seg. Social', num: true, r: (w: any) => eur(w.socialSecurity) },
        ]}
      />
      <p className="muted small">Valores para preencher as declarações nos portais da Segurança Social Direta e das Finanças.</p>
    </Modal>
  );
}

// ───────────── Parâmetros ─────────────

function HrSettings() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data: s } = useQuery({ queryKey: ['hr-settings'], queryFn: () => get('/hr/settings') });
  const { data: tables } = useQuery({ queryKey: ['irs', year], queryFn: () => get(`/hr/irs/${year}`) });
  const [csv, setCsv] = useState('');
  if (!s) return <Loading />;
  return (
    <div className="grid grid-2">
      <SettingsForm s={s} disabled={!can('ADMIN')} />
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Tabelas de retenção de IRS</h2>
          <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 100 }} aria-label="Ano" />
        </div>
        {!tables?.length && <div className="alert mt">Sem tabelas para {year}. Sem tabela, o IRS não é retido (a não ser com taxa fixa no colaborador).</div>}
        {tables?.map((t: any) => (
          <div key={t.table} className="mt">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>Tabela {t.table}</strong>
              {can('ADMIN') && (
                <button
                  className="btn small danger"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Apagar a tabela ${t.table}?`) &&
                    run(async () => {
                      await del(`/hr/irs/${year}/${encodeURIComponent(t.table)}`);
                      qc.invalidateQueries();
                    })
                  }
                >
                  Apagar
                </button>
              )}
            </div>
            <DataTable
              rows={t.brackets}
              columns={[
                { h: 'Até', num: true, r: (b: any) => (b.upTo ? eur(b.upTo) : 'superior') },
                { h: 'Taxa', num: true, r: (b: any) => `${Number(b.rate)}%` },
                { h: 'Parcela a abater', num: true, r: (b: any) => eur(b.deduction) },
                { h: 'Por dependente', num: true, r: (b: any) => eur(b.dependentDeduction) },
              ]}
            />
          </div>
        ))}
        {can('ADMIN') && (
          <>
            <Field label={`Importar tabelas ${year} (CSV: tabela;ate;taxa;parcela;dependente)`}>
              <textarea
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
                placeholder={'tabela;ate;taxa;parcela;dependente\nI;920;0;0;0\nI;1042;12,5;115;21,43\n…\nI;;48;…;21,43'}
                style={{ minHeight: 120, fontFamily: 'monospace' }}
              />
            </Field>
            <button
              className="btn mt"
              disabled={busy || !csv.trim()}
              onClick={() =>
                run(async () => {
                  const r = await post(`/hr/irs/${year}`, { csv });
                  qc.invalidateQueries();
                  setCsv('');
                  return r;
                }, 'Tabelas importadas')
              }
            >
              Importar
            </button>
            <p className="muted small">
              Copie os escalões do despacho anual das tabelas de retenção na fonte (continente, Açores ou Madeira, conforme a empresa). Escalões com parcela a abater variável devem
              ser verificados.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function SettingsForm({ s, disabled }: { s: any; disabled: boolean }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const f = useForm({
    mealExemptCash: s.mealExemptCash,
    mealExemptCard: s.mealExemptCard,
    holidaySubsidyMonth: String(s.holidaySubsidyMonth),
    christmasSubsidyMonth: String(s.christmasSubsidyMonth),
    extraHolidays: (s.extraHolidays ?? []).join(', '),
  });
  return (
    <div className="card">
      <h2>Parâmetros de processamento</h2>
      <div className="form-grid">
        <Field label="Isenção sub. refeição em dinheiro (€/dia)">
          <input disabled={disabled} {...f.bind('mealExemptCash')} />
        </Field>
        <Field label="Isenção sub. refeição em cartão (€/dia)">
          <input disabled={disabled} {...f.bind('mealExemptCard')} />
        </Field>
        <Field label="Mês do subsídio de férias">
          <select disabled={disabled} {...f.bind('holidaySubsidyMonth')}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Mês do subsídio de Natal">
          <select disabled={disabled} {...f.bind('christmasSubsidyMonth')}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Feriados municipais e outros (AAAA-MM-DD, separados por vírgula)" className="span-2">
          <input disabled={disabled} {...f.bind('extraHolidays')} placeholder="2026-06-13" />
        </Field>
      </div>
      {!disabled && (
        <button
          className="btn primary mt"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const v = f.values;
              await put('/hr/settings', {
                mealExemptCash: String(v.mealExemptCash),
                mealExemptCard: String(v.mealExemptCard),
                holidaySubsidyMonth: Number(v.holidaySubsidyMonth),
                christmasSubsidyMonth: Number(v.christmasSubsidyMonth),
                extraHolidays: String(v.extraHolidays)
                  .split(/[,\s]+/)
                  .filter(Boolean),
              });
              qc.invalidateQueries();
            }, 'Parâmetros guardados')
          }
        >
          Guardar
        </button>
      )}
      <p className="muted small">
        Confirme anualmente os limites de isenção do subsídio de refeição. Os feriados nacionais (incluindo Sexta-feira Santa, Páscoa e Corpo de Deus) são calculados
        automaticamente.
      </p>
    </div>
  );
}

// ───────────── simulador salarial ─────────────

const SIM_ABSENCES: Array<[string, string]> = [
  ['FALTA_INJUSTIFICADA', 'Faltas injustificadas (dias úteis)'],
  ['FALTA_JUSTIFICADA', 'Faltas justificadas (dias úteis)'],
  ['BAIXA', 'Baixa médica (dias seguidos)'],
  ['LICENCA_PARENTAL', 'Licença parental (dias seguidos)'],
  ['FERIAS', 'Férias (dias úteis)'],
];

/** Simula recibos sem gravar: para um colaborador (com alterações) ou valores livres; procura o bruto para um líquido. */
function PayrollSimulator() {
  const now = new Date();
  const { data: employees = [] } = useQuery({ queryKey: ['employees-sim'], queryFn: () => get<any[]>('/hr/employees') });
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const f = useForm({
    baseSalary: '1000',
    mealAllowanceDaily: '6.00',
    mealAllowanceType: 'CARD',
    irsTable: 'I',
    irsDependents: '0',
    irsFixedRate: '',
    subsidyMode: 'FULL',
    hireDate: `${now.getFullYear() - 1}-01-01`,
  });
  const [useRecorded, setUseRecorded] = useState(true);
  const [absenceDays, setAbsenceDays] = useState<Record<string, string>>({});
  const [adjustments, setAdjustments] = useState<Array<{ description: string; amount: string; irs: boolean; ss: boolean }>>([]);
  const [targetNet, setTargetNet] = useState('');
  const [result, setResult] = useState<any>(null);
  const { run, busy } = useAction();

  const pickEmployee = (id: string) => {
    setEmployeeId(id);
    const e = employees.find((x) => x.id === id);
    if (e)
      f.setValues({
        baseSalary: e.baseSalary,
        mealAllowanceDaily: e.mealAllowanceDaily,
        mealAllowanceType: e.mealAllowanceType,
        irsTable: e.irsTable,
        irsDependents: String(e.irsDependents),
        irsFixedRate: e.irsFixedRate ?? '',
        subsidyMode: e.subsidyMode,
        hireDate: e.hireDate,
      });
    setResult(null);
  };

  const simulate = () =>
    run(async () => {
      const v = f.values;
      const r = await post('/hr/simulate', {
        year: Number(year),
        month: Number(month),
        employeeId: employeeId || undefined,
        useRecordedAbsences: !!employeeId && useRecorded,
        overrides: { ...v, irsDependents: Number(v.irsDependents) || 0, irsFixedRate: v.irsFixedRate || null },
        absenceDays: Object.fromEntries(
          Object.entries(absenceDays)
            .filter(([, n]) => Number(n) > 0)
            .map(([k, n]) => [k, Number(n)]),
        ),
        adjustments: adjustments.filter((a) => Number(a.amount)),
        targetNet: targetNet || undefined,
      });
      setResult(r);
    });

  const r = result?.result;
  return (
    <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 420px) 1fr', gap: 16, alignItems: 'start' }}>
      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <div className="alert info">Simulação: nada é gravado. Use-a para confirmar um recibo, preparar uma proposta salarial ou ver o efeito de faltas e prémios.</div>
        <Field label="Colaborador">
          <select value={employeeId} onChange={(e) => pickEmployee(e.target.value)}>
            <option value="">— Valores livres (proposta, novo colaborador) —</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.number} · {e.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-grid">
          <Field label="Mês">
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ano">
            <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} />
          </Field>
          <Field label="Vencimento base (€)">
            <input inputMode="decimal" {...f.bind('baseSalary')} />
          </Field>
          <Field label="Subsídios">
            <select {...f.bind('subsidyMode')}>
              <option value="FULL">Por inteiro (jun./nov.)</option>
              <option value="TWELFTHS">Em duodécimos</option>
            </select>
          </Field>
          <Field label="Sub. refeição / dia (€)">
            <input inputMode="decimal" {...f.bind('mealAllowanceDaily')} />
          </Field>
          <Field label="Pago em">
            <select {...f.bind('mealAllowanceType')}>
              <option value="CARD">Cartão</option>
              <option value="CASH">Dinheiro</option>
            </select>
          </Field>
          <Field label="Tabela IRS">
            <input {...f.bind('irsTable')} />
          </Field>
          <Field label="Dependentes">
            <input type="number" min={0} {...f.bind('irsDependents')} />
          </Field>
          <Field label="Taxa fixa IRS (%)">
            <input inputMode="decimal" placeholder="vazio = tabela" {...f.bind('irsFixedRate')} />
          </Field>
          <Field label="Admissão">
            <input type="date" {...f.bind('hireDate')} />
          </Field>
        </div>
        <fieldset className="plain">
          <legend>Ausências a simular</legend>
          {employeeId && (
            <label className="field check">
              <input type="checkbox" checked={useRecorded} onChange={(e) => setUseRecorded(e.target.checked)} /> Incluir as ausências já registadas
            </label>
          )}
          <div className="form-grid">
            {SIM_ABSENCES.map(([k, label]) => (
              <Field key={k} label={label}>
                <input type="number" min={0} value={absenceDays[k] ?? ''} onChange={(e) => setAbsenceDays({ ...absenceDays, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
        </fieldset>
        <fieldset className="plain">
          <legend>Prémios, horas extra e descontos</legend>
          {adjustments.map((a, i) => (
            <div key={i} className="row" style={{ alignItems: 'end' }}>
              <Field label="Descrição">
                <input value={a.description} onChange={(e) => setAdjustments(adjustments.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              </Field>
              <Field label="Valor (€, negativo = desconto)">
                <input inputMode="decimal" value={a.amount} onChange={(e) => setAdjustments(adjustments.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              </Field>
              <label className="field check">
                <input
                  type="checkbox"
                  checked={a.irs && a.ss}
                  onChange={(e) => setAdjustments(adjustments.map((x, j) => (j === i ? { ...x, irs: e.target.checked, ss: e.target.checked } : x)))}
                />{' '}
                IRS/SS
              </label>
              <button className="btn icon" aria-label="Remover" onClick={() => setAdjustments(adjustments.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <button className="btn small" onClick={() => setAdjustments([...adjustments, { description: 'Prémio', amount: '', irs: true, ss: true }])}>
            + Adicionar
          </button>
        </fieldset>
        <Field label="Líquido pretendido (opcional: calcula o vencimento base necessário)">
          <input inputMode="decimal" value={targetNet} onChange={(e) => setTargetNet(e.target.value)} placeholder="ex.: 1200" />
        </Field>
        <button className="btn primary" disabled={busy} onClick={simulate}>
          Simular
        </button>
      </div>

      <div style={{ display: 'grid', gap: 16 }}>
        {!r ? (
          <div className="card empty">Preencha os dados e carregue em Simular.</div>
        ) : (
          <>
            {result.solvedBaseSalary && (
              <div className="alert info">
                Para um líquido de <strong>{eur(targetNet)}</strong> em {MONTHS[month - 1]}, o vencimento base tem de ser <strong>{eur(result.solvedBaseSalary)}</strong>.
              </div>
            )}
            {!result.hasIrsTable && !f.values.irsFixedRate && (
              <div className="alert">
                Não há tabela de IRS {f.values.irsTable} para {year}: importe-a em Parâmetros e tabelas IRS (a retenção aparece a zero).
              </div>
            )}
            {r.warnings.map((w: string) => (
              <div className="alert" key={w}>
                {w}
              </div>
            ))}
            <div className="kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
              {[
                ['Ilíquido', r.grossTotal],
                ['IRS', r.irs],
                ['Seg. Social', r.ss],
                ['Líquido', r.net],
                ['Custo empresa', result.companyCost],
              ].map(([k, v]) => (
                <div className="card kpi" key={k}>
                  <div className="label">{k}</div>
                  <div className="value">{eur(v)}</div>
                </div>
              ))}
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0 }}>
                Recibo simulado · {MONTHS[month - 1]} {year}
              </h2>
              <Exportable>
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Descrição</th>
                      <th className="num">Qtd.</th>
                      <th className="num">Abonos</th>
                      <th className="num">Descontos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.items
                      .filter((it: any) => it.kind !== 'INFO' || it.code === 'FERIAS' || it.code === 'SREF_TRIB')
                      .map((it: any, i: number) => (
                        <tr key={i} className={it.kind === 'INFO' ? 'muted' : ''}>
                          <td>{it.description}</td>
                          <td className="num">{it.quantity ?? ''}</td>
                          <td className="num">{it.kind === 'EARNING' ? eur(it.amount) : it.code === 'SREF_TRIB' ? `(${eur(it.amount)})` : ''}</td>
                          <td className="num">{it.kind === 'DEDUCTION' ? eur(it.amount) : ''}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </Exportable>
              <p className="muted small">
                Dias úteis trabalhados: {r.workedDays} · Base TSU {eur(r.ssBase)} · Rendimento sujeito a IRS {eur(r.irsBase)} · TSU da empresa {eur(r.employerSs)}
              </p>
            </div>
            <div className="card">
              <h2 style={{ marginTop: 0 }}>Projeção anual (sem ausências nem prémios)</h2>
              <Exportable>
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th className="num">Ilíquido</th>
                      <th className="num">IRS</th>
                      <th className="num">Líquido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.annual.months.map((m: any) => (
                      <tr key={m.month}>
                        <td>{MONTHS[m.month - 1]}</td>
                        <td className="num">{eur(m.gross)}</td>
                        <td className="num">{eur(m.irs)}</td>
                        <td className="num">{eur(m.net)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td>
                        <strong>Ano</strong>
                      </td>
                      <td className="num">
                        <strong>{eur(result.annual.grossTotal)}</strong>
                      </td>
                      <td className="num">{eur(result.annual.irs)}</td>
                      <td className="num">
                        <strong>{eur(result.annual.net)}</strong>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </Exportable>
              <p className="muted small">
                Segurança Social do trabalhador {eur(result.annual.ss)} · TSU da empresa {eur(result.annual.employerSs)} ·{' '}
                <strong>custo anual para a empresa {eur(result.annual.companyCost)}</strong>
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
