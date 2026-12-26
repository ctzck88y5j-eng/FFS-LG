import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChartGrid, fmtEur0, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { openFile, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, today } from '../../lib/format';
import {
  ABSENCE,
  AlertList,
  CONTRACTS,
  CrudPage,
  dd,
  EmpLink,
  EmpSelect,
  EXIT,
  type FieldSpec,
  FileBox,
  money,
  n1,
  type Row,
  Section,
  St,
  useEmployees,
  useHr,
  useHrRefresh,
} from './common';
import { DAMAGE_FAULT, DAMAGE_KIND } from './Care';

const SALARY_REASONS: Record<string, string> = {
  PROMOCAO: 'Promoção',
  MERITO: 'Mérito',
  ATUALIZACAO: 'Atualização anual',
  SALARIO_MINIMO: 'Salário mínimo',
  REVISAO: 'Revisão',
  OUTRO: 'Outro',
};

export function SalaryModal({ emp, onClose }: { emp: Row; onClose: () => void }) {
  const [f, setF] = useState({ date: today(), newSalary: String(emp.baseSalary ?? ''), reason: 'MERITO', notes: '' });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      title={`Alterar remuneração · ${emp.name}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post('/hr/people/salary', { employeeId: emp.id, ...f });
              refresh();
              onClose();
            }, 'Remuneração atualizada')
          }
        >
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Vencimento atual">
          <span>{eur(emp.baseSalary)}</span>
        </Field>
        <Field label="Novo vencimento base">
          <input type="number" step="any" value={f.newSalary} onChange={(e) => setF({ ...f, newSalary: e.target.value })} />
        </Field>
        <Field label="Data de efeito">
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Motivo">
          <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
            {Object.entries(SALARY_REASONS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notas" className="span-2">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

export function ExitModal({ emp, onClose }: { emp: Row; onClose: () => void }) {
  const [f, setF] = useState({ date: today(), reason: 'DENUNCIA', notes: '' });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      title={`Registar saída · ${emp.name}`}
      onClose={onClose}
      footer={
        <button
          className="btn danger"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await post(`/hr/people/employees/${emp.id}/exit`, f);
              refresh();
              onClose();
            }, 'Saída registada: tarefas de saída criadas')
          }
        >
          Registar saída
        </button>
      }
    >
      <p className="muted small">Fecha os contratos ativos, regista o motivo e cria a lista de tarefas de saída (devolução de equipamentos, acessos, documentos finais).</p>
      <div className="form-grid">
        <Field label="Último dia de trabalho">
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Motivo">
          <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
            {Object.entries(EXIT).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notas" className="span-2">
          <textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function OrgModal({ emp, onClose }: { emp: Row; onClose: () => void }) {
  const [f, setF] = useState({ managerId: emp.managerId ?? '', costCenterId: emp.costCenterId ?? '', gender: emp.gender ?? '' });
  const { data: ccs = [] } = useHr<Row[]>('/hr/p/costCenters');
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      title={`Organização · ${emp.name}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await put(`/hr/people/employees/${emp.id}/org`, { managerId: f.managerId || null, costCenterId: f.costCenterId || null, gender: f.gender });
              refresh();
              onClose();
            }, 'Guardado')
          }
        >
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <EmpSelect label="Chefia direta" value={f.managerId} onChange={(v) => setF({ ...f, managerId: v })} all="Sem chefia" />
        <Field label="Centro de custo">
          <select value={f.costCenterId} onChange={(e) => setF({ ...f, costCenterId: e.target.value })}>
            <option value="">—</option>
            {ccs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Género (Relatório Único)">
          <select value={f.gender} onChange={(e) => setF({ ...f, gender: e.target.value })}>
            <option value="">Não indicado</option>
            <option value="F">Feminino</option>
            <option value="M">Masculino</option>
          </select>
        </Field>
      </div>
    </Modal>
  );
}

type T360 = 'resumo' | 'contrato' | 'tempo' | 'desenvolvimento' | 'documentos' | 'quebras' | 'recibos';

/** Ficha 360° do colaborador: tudo o que diz respeito a uma pessoa */
export function Employee360() {
  const [sp, setSp] = useSearchParams();
  const emps = useEmployees(true);
  const id = sp.get('id') || emps[0]?.id || '';
  const { data: x } = useHr(`/hr/people/employee360/${id}`, {}, !!id);
  const [tab, setTab] = useState<T360>('resumo');
  const [modal, setModal] = useState<'' | 'salary' | 'exit' | 'org'>('');
  const { can } = useAuth();
  const e = x?.employee;
  return (
    <>
      <PageHead title="🔭 Employee 360°" sub="Contrato, remuneração, tempos, desenvolvimento, documentos e recibos de cada pessoa">
        <EmpSelect label="" value={id} onChange={(v) => setSp({ id: v }, { replace: true })} includeLeft />
      </PageHead>
      {!x || !e ? (
        <Loading />
      ) : (
        <>
          <section className="card" style={{ marginBottom: 16 }}>
            <div className="row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <div
                className="avatar"
                style={{ width: 56, height: 56, borderRadius: 28, display: 'grid', placeItems: 'center', background: 'var(--accent-soft, #e6eef6)', fontSize: 22, fontWeight: 600 }}
              >
                {e.name
                  .split(' ')
                  .filter((w: string) => w && w[0] !== '(')
                  .slice(0, 2)
                  .map((w: string) => w[0])
                  .join('')}
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <h2 style={{ margin: 0 }}>{e.name}</h2>
                <div className="muted">
                  {e.jobTitle || 'Sem função'} · {e.department || 'Sem departamento'} · n.º {e.number}
                </div>
                <div className="muted small">
                  Chefia: {x.manager ? <EmpLink id={x.manager.id} name={x.manager.name} /> : '—'} · {CONTRACTS[e.contractType] ?? e.contractType}
                  {e.contractEndDate ? ` até ${dd(e.contractEndDate)}` : ''} · admitido(a) a {dd(e.hireDate)}
                  {e.terminationDate ? ` · saiu a ${dd(e.terminationDate)}` : ''}
                </div>
              </div>
              {can('MANAGER') && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <Link className="btn small" to="/rh?tab=colaboradores">
                    ✏️ Ficha
                  </Link>
                  <button className="btn small" onClick={() => setModal('org')}>
                    🏛️ Organização
                  </button>
                  <button className="btn small" onClick={() => setModal('salary')}>
                    💶 Remuneração
                  </button>
                  {!e.terminationDate && (
                    <button className="btn small danger" onClick={() => setModal('exit')}>
                      🚪 Saída
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
          <KpiGrid>
            <Kpi label="Antiguidade" value={x.tenureYears} fmt={(v) => `${n1(v)} anos`} />
            <Kpi label="Vencimento base" value={Number(e.baseSalary)} fmt={fmtEur0} />
            <Kpi label="Custo mensal para a empresa" value={x.monthlyCost} fmt={fmtEur0} sub="com TSU, subsídios e refeição" />
            <Kpi
              label="Férias por marcar"
              value={x.balance?.balance ?? null}
              fmt={fmtInt}
              sub={x.balance ? `direito ${x.balance.entitled} · gozados ${x.balance.taken}` : undefined}
            />
            <Kpi label="Formação no ano (h)" value={x.trainingHours} fmt={(v) => n1(v)} />
            <Kpi
              label="Quebras no ano"
              value={x.breakageYear?.value ?? 0}
              invert
              sub={`${x.breakageYear?.count ?? 0} ocorrência(s) · ano anterior ${money(x.breakageYear?.prevValue ?? 0)}`}
              tone={x.breakageYear?.count ? 'warn' : undefined}
            />
            <Kpi
              label="Danos e acidentes no ano"
              value={x.damageYear?.net ?? 0}
              invert
              sub={`${x.damageYear?.count ?? 0} ocorrência(s) · ${x.damageYear?.atFault ?? 0} com culpa · sem seguro`}
              tone={x.damageYear?.atFault ? 'warn' : undefined}
            />
          </KpiGrid>
          <Tabs
            tabs={[
              ['resumo', 'Resumo'],
              ['contrato', 'Contrato e remuneração'],
              ['tempo', 'Tempos e ausências'],
              ['desenvolvimento', 'Desenvolvimento'],
              ['documentos', 'Documentos e equipamentos'],
              [
                'quebras',
                `Quebras e danos${(x?.breakageYear?.count ?? 0) + (x?.damageYear?.count ?? 0) ? ` (${(x?.breakageYear?.count ?? 0) + (x?.damageYear?.count ?? 0)})` : ''}`,
              ],
              ['recibos', 'Recibos'],
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'resumo' && (
            <ChartGrid>
              <Section title="Avisos">
                <AlertList items={x.alerts} empty="Sem avisos." />
              </Section>
              <Section title="Contactos e dados">
                <div className="stack small" style={{ gap: 4 }}>
                  <div>
                    NIF: {e.taxId || '—'} · NISS: {e.socialSecurityNumber || '—'}
                  </div>
                  <div>
                    E-mail: {e.email || '—'} · Telefone: {e.phone || '—'}
                  </div>
                  <div>
                    Morada: {e.address || '—'} {e.postalCode} {e.city}
                  </div>
                  <div>IBAN: {e.iban || '—'}</div>
                  <div>Data de nascimento: {dd(e.birthDate)}</div>
                </div>
              </Section>
              <Section title="Equipa direta">
                {x.reports.length ? (
                  x.reports.map((r: Row) => (
                    <div key={r.id}>
                      <EmpLink id={r.id} name={r.name} /> <span className="muted small">{r.jobTitle}</span>
                    </div>
                  ))
                ) : (
                  <div className="muted small">Sem subordinados diretos.</div>
                )}
              </Section>
              <Section title="Tarefas de acolhimento / saída">
                {x.tasks.length ? (
                  x.tasks.map((t: Row) => (
                    <div key={t.id} className="row" style={{ gap: 6 }}>
                      <span>{t.doneAt ? '✅' : '⬜'}</span>
                      <span>{t.title}</span>
                      <span className="muted small">{dd(t.dueDate)}</span>
                    </div>
                  ))
                ) : (
                  <div className="muted small">Sem tarefas.</div>
                )}
              </Section>
              <Section title="Reconhecimentos">
                {x.recognitions.length ? (
                  x.recognitions.map((r: Row) => (
                    <div key={r.id}>
                      ⭐ {r.value} · {r.message}{' '}
                      <span className="muted small">
                        {r.fromName} · {dd(r.date)}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="muted small">Ainda sem reconhecimentos.</div>
                )}
              </Section>
            </ChartGrid>
          )}
          {tab === 'contrato' && (
            <>
              <Section title="Contratos">
                <DataTable
                  rows={x.contracts}
                  noExport
                  empty="Sem contratos registados."
                  columns={[
                    { h: 'Tipo', r: (c: Row) => CONTRACTS[c.kind] ?? c.kind },
                    { h: 'Início', r: (c: Row) => dd(c.startDate) },
                    { h: 'Fim', r: (c: Row) => dd(c.endDate) },
                    { h: 'Renovações', r: (c: Row) => c.renewals, num: true },
                    { h: 'Vencimento', r: (c: Row) => money(c.baseSalary), num: true },
                    { h: 'Estado', r: (c: Row) => <St s={c.status} /> },
                    {
                      h: 'Contrato (PDF)',
                      r: (c: Row) =>
                        can('MANAGER') ? (
                          <FileBox entity="contracts" id={c.id} name={c.fileName || null} accept="application/pdf,.pdf" label="📎 Anexar PDF" compact />
                        ) : c.fileName ? (
                          <button className="btn small" onClick={() => openFile(`/hr/people/files/contracts/${c.id}`)}>
                            📎 Abrir
                          </button>
                        ) : (
                          '—'
                        ),
                    },
                  ]}
                />
              </Section>
              <Section title="Histórico de remunerações">
                <DataTable
                  rows={x.salary}
                  noExport
                  empty="Sem alterações registadas."
                  columns={[
                    { h: 'Data', r: (s: Row) => dd(s.date) },
                    { h: 'Anterior', r: (s: Row) => money(s.oldSalary), num: true },
                    { h: 'Novo', r: (s: Row) => money(s.newSalary), num: true },
                    { h: 'Motivo', r: (s: Row) => SALARY_REASONS[s.reason] ?? (s.reason === 'ADMISSAO' ? 'Admissão' : s.reason) },
                    { h: 'Notas', r: (s: Row) => s.notes },
                  ]}
                />
              </Section>
              <Section title="Benefícios">
                <DataTable
                  rows={x.benefits}
                  noExport
                  empty="Sem benefícios."
                  columns={[
                    { h: 'Benefício', r: (b: Row) => b.description || b.kind },
                    { h: 'Fornecedor', r: (b: Row) => b.provider },
                    { h: 'Custo mensal', r: (b: Row) => money(b.monthlyCost), num: true },
                    { h: 'Desde', r: (b: Row) => dd(b.startDate) },
                  ]}
                />
              </Section>
            </>
          )}
          {tab === 'tempo' && (
            <>
              <Section title="Ausências">
                <DataTable
                  rows={x.absences}
                  noExport
                  empty="Sem ausências."
                  columns={[
                    { h: 'Tipo', r: (a: Row) => ABSENCE[a.type] ?? a.type },
                    { h: 'De', r: (a: Row) => dd(a.startDate) },
                    { h: 'A', r: (a: Row) => dd(a.endDate) },
                    { h: 'Notas', r: (a: Row) => a.notes },
                  ]}
                />
              </Section>
              <Section title="Trabalho suplementar">
                <DataTable
                  rows={x.overtime}
                  noExport
                  empty="Sem horas extra."
                  columns={[
                    { h: 'Data', r: (o: Row) => dd(o.date) },
                    { h: 'Horas', r: (o: Row) => n1(o.hours), num: true },
                    { h: 'Valor', r: (o: Row) => money(o.amount), num: true },
                    { h: 'Motivo', r: (o: Row) => o.reason },
                    { h: 'Estado', r: (o: Row) => <St s={o.status} /> },
                  ]}
                />
              </Section>
              <Section title="Despesas">
                <DataTable
                  rows={x.expenses}
                  noExport
                  empty="Sem despesas."
                  columns={[
                    { h: 'N.º', r: (o: Row) => o.number },
                    { h: 'Data', r: (o: Row) => dd(o.date) },
                    { h: 'Descrição', r: (o: Row) => o.description },
                    { h: 'Valor', r: (o: Row) => money(o.amount), num: true },
                    { h: 'Estado', r: (o: Row) => <St s={o.status} /> },
                  ]}
                />
              </Section>
            </>
          )}
          {tab === 'desenvolvimento' && (
            <>
              <Section title="Objetivos">
                <DataTable
                  rows={x.goals}
                  noExport
                  empty="Sem objetivos."
                  columns={[
                    { h: 'Ano', r: (g: Row) => g.year },
                    { h: 'Objetivo', r: (g: Row) => g.title },
                    { h: 'Meta', r: (g: Row) => `${n1(g.target)} ${g.metric}`, num: true },
                    { h: 'Realizado', r: (g: Row) => `${n1(g.actual)} ${g.metric}`, num: true },
                    { h: 'Estado', r: (g: Row) => <St s={g.status} /> },
                  ]}
                />
              </Section>
              <Section title="Avaliações">
                <p className="muted small">
                  Indicadores do ano: quebras de stock {money(x.breakageYear?.value ?? 0)} ({x.breakageYear?.count ?? 0}) · danos e acidentes {x.damageYear?.count ?? 0} (
                  {x.damageYear?.atFault ?? 0} com culpa, {money(x.damageYear?.net ?? 0)}) · formação {n1(x.trainingHours)} h
                </p>
                <DataTable
                  rows={x.reviews}
                  noExport
                  empty="Sem avaliações."
                  columns={[
                    { h: 'Ano', r: (g: Row) => g.year },
                    { h: 'Avaliador', r: (g: Row) => g.reviewer },
                    { h: 'Nota', r: (g: Row) => n1(g.overall), num: true },
                    { h: 'Desempenho / potencial', r: (g: Row) => `${g.performance} / ${g.potential}` },
                    { h: 'Estado', r: (g: Row) => <St s={g.status} /> },
                  ]}
                />
              </Section>
              <Section title="Formação">
                <DataTable
                  rows={x.trainings}
                  noExport
                  empty="Sem formação."
                  columns={[
                    { h: 'Ação', r: (t: Row) => t.title },
                    { h: 'Data', r: (t: Row) => dd(t.startDate) },
                    { h: 'Horas', r: (t: Row) => n1(Number(t.hours) || t.plannedHours), num: true },
                    { h: 'Estado', r: (t: Row) => <St s={t.status} /> },
                  ]}
                />
              </Section>
              <Section title="Competências">
                <DataTable
                  rows={x.competencies}
                  noExport
                  empty="Sem competências avaliadas."
                  columns={[
                    { h: 'Competência', r: (c: Row) => c.name },
                    { h: 'Nível', r: (c: Row) => '●'.repeat(c.level) + '○'.repeat(Math.max(0, 5 - c.level)) },
                  ]}
                />
              </Section>
              <Section title="Certificações">
                <DataTable
                  rows={x.certifications}
                  noExport
                  empty="Sem certificações."
                  columns={[
                    { h: 'Certificação', r: (c: Row) => c.name },
                    { h: 'Entidade', r: (c: Row) => c.issuer },
                    { h: 'Validade', r: (c: Row) => dd(c.expires) },
                  ]}
                />
              </Section>
            </>
          )}
          {tab === 'documentos' && (
            <>
              <Section title="Documentos">
                <DataTable
                  rows={x.documents}
                  noExport
                  empty="Sem documentos."
                  columns={[
                    { h: 'Documento', r: (d: Row) => d.name },
                    { h: 'Emitido', r: (d: Row) => dd(d.issued) },
                    { h: 'Validade', r: (d: Row) => dd(d.expires) },
                    {
                      h: 'Ficheiro',
                      r: (d: Row) =>
                        d.fileName ? (
                          <button className="btn small" onClick={() => openFile(`/hr/people/files/documents/${d.id}`)}>
                            📎 Abrir
                          </button>
                        ) : (
                          '—'
                        ),
                    },
                  ]}
                />
              </Section>
              <Section title="Equipamentos atribuídos">
                <DataTable
                  rows={x.assets}
                  noExport
                  empty="Sem equipamentos."
                  columns={[
                    { h: 'Equipamento', r: (a: Row) => a.description },
                    { h: 'N.º série / matrícula', r: (a: Row) => a.serial || a.plate },
                    { h: 'Desde', r: (a: Row) => dd(a.assignedAt) },
                    { h: 'Devolvido', r: (a: Row) => dd(a.returnedAt) },
                  ]}
                />
              </Section>
            </>
          )}
          {tab === 'quebras' && (
            <>
              <Section title="Danos e acidentes com bens da empresa">
                <p className="muted small">
                  Viaturas, telemóveis, impressoras, tablets e outros equipamentos. Este ano: {x.damageYear?.count ?? 0} ocorrência(s), {x.damageYear?.atFault ?? 0} com culpa,
                  custo {money(x.damageYear?.cost ?? 0)} ({money(x.damageYear?.net ?? 0)} sem o que o seguro pagou). Registar em Recursos humanos › Despesas e equipamentos › Danos
                  e acidentes.
                </p>
                <DataTable
                  rows={x.damages ?? []}
                  exportTitle={`Danos ${e?.name ?? ''}`}
                  empty="Sem danos ou acidentes registados."
                  columns={[
                    { h: 'Data', r: (d: Row) => dd(d.date) },
                    {
                      h: 'Bem',
                      r: (d: Row) =>
                        `${DAMAGE_KIND[d.kind as keyof typeof DAMAGE_KIND] ?? d.kind}${d.vehiclePlate ? ` ${d.vehiclePlate}` : d.assetName ? ` · ${d.assetName}` : ''}`,
                    },
                    { h: 'O que aconteceu', r: (d: Row) => d.description },
                    { h: 'Custo', r: (d: Row) => money(d.cost), num: true },
                    { h: 'Seguro', r: (d: Row) => money(d.insurance), num: true },
                    { h: 'Culpa', r: (d: Row) => DAMAGE_FAULT[d.fault as keyof typeof DAMAGE_FAULT] ?? d.fault },
                    { h: 'Estado', r: (d: Row) => <St s={d.status} /> },
                  ]}
                />
              </Section>
              <Section title="Quebras e faltas de stock de que é responsável">
                <p className="muted small">
                  Indicador para a avaliação do colaborador. Este ano: <strong>{money(x.breakageYear?.value ?? 0)}</strong> em {x.breakageYear?.count ?? 0} ocorrência(s) (ano
                  anterior: {money(x.breakageYear?.prevValue ?? 0)}). Na contabilidade estes valores são quebras de stock (perdas em inventários, conta 684).
                </p>
                <DataTable
                  rows={x.breakages ?? []}
                  exportTitle={`Quebras ${e?.name ?? ''}`}
                  empty="Sem quebras registadas com este responsável."
                  columns={[
                    { h: 'Data', r: (b: Row) => dd(b.date) },
                    { h: 'Artigo', r: (b: Row) => `${b.code} ${b.description}` },
                    { h: 'Armazém', r: (b: Row) => b.warehouse },
                    { h: 'Motivo', r: (b: Row) => b.reason },
                    { h: 'Notas', r: (b: Row) => b.notes || b.reference },
                    { h: 'Qtd.', r: (b: Row) => b.quantity, num: true },
                    { h: 'Valor', r: (b: Row) => money(b.value), num: true },
                  ]}
                />
              </Section>
            </>
          )}
          {tab === 'recibos' && (
            <Section title="Recibos de vencimento">
              <DataTable
                rows={x.payslips}
                noExport
                empty="Sem recibos."
                columns={[
                  { h: 'Mês', r: (p: Row) => `${String(p.month).padStart(2, '0')}/${p.year}` },
                  { h: 'Ilíquido', r: (p: Row) => money(p.grossTotal), num: true },
                  { h: 'IRS', r: (p: Row) => money(p.irs), num: true },
                  { h: 'SS', r: (p: Row) => money(p.ss), num: true },
                  { h: 'Líquido', r: (p: Row) => money(p.net), num: true },
                  {
                    h: '',
                    r: (p: Row) => (
                      <button className="btn small" onClick={() => openFile(`/hr/payroll/${p.runId}/pdf?payslip=${p.id}`)}>
                        📄 PDF
                      </button>
                    ),
                  },
                ]}
              />
            </Section>
          )}
          {modal === 'salary' && <SalaryModal emp={e} onClose={() => setModal('')} />}
          {modal === 'exit' && <ExitModal emp={e} onClose={() => setModal('')} />}
          {modal === 'org' && <OrgModal emp={e} onClose={() => setModal('')} />}
        </>
      )}
    </>
  );
}

const CONTRACT_FIELDS: FieldSpec[] = [
  { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true, createOnly: true },
  { k: 'kind', label: 'Tipo de contrato', type: 'select', options: CONTRACTS, req: true },
  { k: 'startDate', label: 'Início', type: 'date', req: true },
  { k: 'endDate', label: 'Fim (contratos a termo)', type: 'date' },
  { k: 'trialDays', label: 'Período experimental (dias)', type: 'number' },
  { k: 'jobTitle', label: 'Função' },
  { k: 'department', label: 'Departamento' },
  { k: 'baseSalary', label: 'Vencimento base', type: 'number' },
  { k: 'weeklyHours', label: 'Horas semanais', type: 'number', def: '40' },
  { k: 'renewals', label: 'Renovações', type: 'number' },
  { k: 'status', label: 'Estado', type: 'select', options: { ATIVO: 'Ativo', TERMINADO: 'Terminado' }, req: true },
  { k: 'reason', label: 'Motivo do termo / observação', span: true, hint: 'Nos contratos a termo, o motivo justificativo é obrigatório (art. 140.º e 141.º CT).' },
  { k: 'notes', label: 'Notas', type: 'textarea' },
];

function RenewBtn({ c }: { c: Row }) {
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  if (c.status !== 'ATIVO' || !['TERMO_CERTO', 'TERMO_INCERTO', 'ESTAGIO'].includes(c.kind)) return null;
  return (
    <button
      className="btn small"
      disabled={busy}
      onClick={() => {
        const endDate = prompt('Nova data de fim (AAAA-MM-DD)', c.endDate ? String(c.endDate).slice(0, 10) : today());
        if (!endDate) return;
        run(
          async () => {
            const r = await post<{ warning: string }>(`/hr/people/contracts/${c.id}/renew`, { endDate });
            refresh();
            return r;
          },
          (r) => r.warning || 'Contrato renovado',
        );
      }}
    >
      🔁 Renovar
    </button>
  );
}

export function Contracts() {
  return (
    <CrudPage
      entity="contracts"
      title="📄 Contratos"
      sub="Contratos de trabalho, renovações e termos (até 3 renovações e 2 anos no termo certo)"
      filters={['employee', { k: 'status', label: 'Estado', options: { ATIVO: 'Ativo', TERMINADO: 'Terminado' } }, { k: 'kind', label: 'Tipo', options: CONTRACTS }]}
      fields={CONTRACT_FIELDS}
      formExtra={(r) =>
        r ? (
          <FileBox entity="contracts" id={r.id} name={r.fileName} accept="application/pdf,.pdf" label="📎 Anexar contrato (PDF)" />
        ) : (
          <p className="muted small">Grave o contrato para anexar o PDF.</p>
        )
      }
      newLabel="➕ Novo contrato"
      rowActions={(c) => <RenewBtn c={c} />}
      columns={[
        { h: 'Colaborador', r: (c) => <EmpLink id={c.employeeId} name={c.employeeName} /> },
        { h: 'Tipo', r: (c) => CONTRACTS[c.kind] ?? c.kind },
        { h: 'Início', r: (c) => dd(c.startDate) },
        { h: 'Fim', r: (c) => dd(c.endDate) },
        { h: 'Renov.', r: (c) => c.renewals, num: true },
        { h: 'Função', r: (c) => c.jobTitle },
        { h: 'Vencimento', r: (c) => money(c.baseSalary), num: true },
        { h: 'Estado', r: (c) => <St s={c.status} /> },
        { h: 'PDF', r: (c) => (c.fileName ? '📎' : '') },
      ]}
    />
  );
}

const DOC_KINDS: Record<string, string> = {
  IDENTIFICACAO: 'Identificação',
  CONTRATO: 'Contrato / adenda',
  CERTIFICADO: 'Certificado / habilitações',
  MEDICO: 'Ficha de aptidão médica',
  DECLARACAO: 'Declaração',
  DISCIPLINAR: 'Processo disciplinar',
  OUTRO: 'Outro',
};
export function Documents() {
  return (
    <CrudPage
      entity="documents"
      title="🗂️ Documentos"
      sub="Documentos de cada colaborador, com validade e ficheiro anexado"
      filters={['employee', { k: 'kind', label: 'Tipo', options: DOC_KINDS }, 'q']}
      newLabel="➕ Novo documento"
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: DOC_KINDS, req: true },
        { k: 'name', label: 'Documento', req: true },
        { k: 'issued', label: 'Emitido em', type: 'date' },
        { k: 'expires', label: 'Válido até', type: 'date' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      formExtra={(r) => (r ? <FileBox entity="documents" id={r.id} name={r.fileName} /> : <p className="muted small">Grave o documento para anexar o ficheiro.</p>)}
      columns={[
        { h: 'Colaborador', r: (d) => <EmpLink id={d.employeeId} name={d.employeeName} /> },
        { h: 'Tipo', r: (d) => DOC_KINDS[d.kind] ?? d.kind },
        { h: 'Documento', r: (d) => d.name },
        { h: 'Validade', r: (d) => (d.expires ? <span className={String(d.expires) < today() ? 'neg' : ''}>{dd(d.expires)}</span> : '—') },
        { h: 'Ficheiro', r: (d) => (d.fileName ? '📎' : '') },
      ]}
    />
  );
}

/** Admissões e saídas: quem entrou e quem saiu, com o acolhimento e a saída */
export function Movements() {
  const emps = useEmployees(true);
  const { data: tasks = [] } = useHr<Row[]>('/hr/p/tasks');
  const [exit, setExit] = useState<Row | null>(null);
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const hires = emps.filter((e) => e.hireDate >= since).sort((a, b) => b.hireDate.localeCompare(a.hireDate));
  const exits = emps.filter((e) => e.terminationDate && e.terminationDate >= since).sort((a, b) => b.terminationDate.localeCompare(a.terminationDate));
  const prog = (id: string, kind: string) => {
    const t = tasks.filter((x) => x.employeeId === id && x.kind === kind);
    return t.length ? `${t.filter((x) => x.doneAt).length}/${t.length}` : '—';
  };
  return (
    <>
      <PageHead title="🔄 Admissões e saídas" sub="Últimos 12 meses — contratar a partir de um candidato em Recrutamento › Candidatos">
        <Link className="btn primary" to="/rh/recrutamento/candidatos">
          ➕ Contratar candidato
        </Link>
        <Link className="btn" to="/rh?tab=colaboradores">
          👥 Nova ficha
        </Link>
      </PageHead>
      <KpiGrid>
        <Kpi label="Admissões (12 meses)" value={hires.length} fmt={fmtInt} />
        <Kpi label="Saídas (12 meses)" value={exits.length} fmt={fmtInt} invert />
        <Kpi label="Saldo" value={hires.length - exits.length} fmt={fmtInt} />
      </KpiGrid>
      <Section title="📥 Admissões">
        <DataTable
          rows={hires}
          empty="Sem admissões."
          columns={[
            { h: 'Colaborador', r: (e) => <EmpLink id={e.id} name={e.name} /> },
            { h: 'Admissão', r: (e) => dd(e.hireDate) },
            { h: 'Função', r: (e) => e.jobTitle },
            { h: 'Contrato', r: (e) => CONTRACTS[e.contractType] ?? e.contractType },
            { h: 'Acolhimento', r: (e) => <Link to="/rh/recrutamento/onboarding">{prog(e.id, 'ONBOARDING')}</Link> },
          ]}
        />
      </Section>
      <Section title="📤 Saídas">
        <DataTable
          rows={exits}
          empty="Sem saídas."
          columns={[
            { h: 'Colaborador', r: (e) => <EmpLink id={e.id} name={e.name} /> },
            { h: 'Saída', r: (e) => dd(e.terminationDate) },
            { h: 'Motivo', r: (e) => EXIT[e.exitReason] ?? '—' },
            { h: 'Tarefas de saída', r: (e) => <Link to="/rh/recrutamento/onboarding?kind=OFFBOARDING">{prog(e.id, 'OFFBOARDING')}</Link> },
          ]}
        />
      </Section>
      <Section title="🚪 Registar uma saída">
        <DataTable
          rows={emps.filter((e) => !e.terminationDate && e.active)}
          noExport
          columns={[
            { h: 'Colaborador', r: (e) => e.name },
            { h: 'Função', r: (e) => e.jobTitle },
            {
              h: '',
              r: (e) => (
                <button className="btn small danger" onClick={() => setExit(e)}>
                  Registar saída
                </button>
              ),
            },
          ]}
        />
      </Section>
      {exit && <ExitModal emp={exit} onClose={() => setExit(null)} />}
    </>
  );
}
