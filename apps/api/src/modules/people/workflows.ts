import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import type { Tx } from '../../database/database.module';
import { HrService } from '../hr/hr.service';
import { ABSENCE_TYPES, eachDay, isBusinessDay } from '../hr/payroll-calc';
import { camelRow, EXIT_REASONS, iso, num, PeopleCore, pgArr, type Row, r2 } from './core';
import { PeopleCrudService } from './crud';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/** Ficheiros aceites (documentos, CV, recibos de despesas) */
const FILES: Record<string, { table: string; data: string; name: string; mime: string; size?: string }> = {
  documents: { table: 'hr_documents', data: 'file', name: 'file_name', mime: 'mime', size: 'size' },
  contracts: { table: 'hr_contracts', data: 'file', name: 'file_name', mime: 'file_mime', size: 'file_size' },
  candidates: { table: 'hr_candidates', data: 'cv', name: 'cv_name', mime: 'cv_mime' },
  expenses: { table: 'hr_expenses', data: 'receipt', name: 'receipt_name', mime: 'receipt_mime' },
};
const MIMES = /^(application\/pdf|image\/(jpeg|png|webp|heic)|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/msword)$/;

/** Transições de estado permitidas */
const FLOW: Record<string, { table: string; from: Record<string, string[]> }> = {
  overtime: { table: 'hr_overtime', from: { APROVADO: ['PEDIDO', 'REJEITADO'], REJEITADO: ['PEDIDO', 'APROVADO'], PEDIDO: ['APROVADO', 'REJEITADO'] } },
  bonuses: { table: 'hr_bonuses', from: { APROVADO: ['PROPOSTO', 'REJEITADO'], REJEITADO: ['PROPOSTO', 'APROVADO'], PROPOSTO: ['APROVADO', 'REJEITADO'] } },
  travel: { table: 'hr_travel', from: { APROVADO: ['PEDIDO', 'REJEITADO'], REJEITADO: ['PEDIDO', 'APROVADO'], PEDIDO: ['APROVADO', 'REJEITADO'], PAGO: ['APROVADO'] } },
  expenses: {
    table: 'hr_expenses',
    from: { APROVADA: ['SUBMETIDA', 'REJEITADA'], REJEITADA: ['SUBMETIDA', 'APROVADA'], SUBMETIDA: ['APROVADA', 'REJEITADA'], PAGA: ['APROVADA'] },
  },
};

@Injectable()
export class PeopleWorkflowService {
  constructor(
    private readonly core: PeopleCore,
    private readonly crud: PeopleCrudService,
    private readonly hr: HrService,
  ) {}

  private async emp(companyId: string, id: string, tx?: Tx) {
    const e = await this.core.employee(companyId, id, tx);
    if (!e) throw notFound('Colaborador');
    return e;
  }

  // ───────────── colaborador 360° ─────────────

  async employee360(companyId: string, id: string) {
    const e = camelRow(await this.emp(companyId, id));
    const year = Number(todayIso().slice(0, 4));
    const q = (s: ReturnType<typeof sql>) => this.core.rows<Row>(s).then((r) => r.map(camelRow));
    const [
      contracts,
      documents,
      absences,
      payslips,
      benefits,
      assets,
      trainings,
      certifications,
      competencies,
      goals,
      reviews,
      salary,
      recognitions,
      tasks,
      overtime,
      expenses,
      manager,
      reports,
      balance,
    ] = await Promise.all([
      q(
        sql`select id, kind, start_date, end_date, trial_days, job_title, department, base_salary, weekly_hours, renewals, status, reason, notes, file_name, file_size, created_at
              from hr_contracts where employee_id = ${id} order by start_date desc`,
      ),
      q(sql`select id, kind, name, issued, expires, file_name, mime, size, notes, created_at from hr_documents where employee_id = ${id} order by created_at desc`),
      q(sql`select * from absences where employee_id = ${id} and end_date >= ${`${year - 1}-01-01`} order by start_date desc`),
      q(sql`select p.id, p.run_id, r.year, r.month, r.status, p.gross_total, p.net, p.irs, p.ss, p.employer_ss from payslips p join payroll_runs r on r.id = p.run_id
              where p.employee_id = ${id} order by r.year desc, r.month desc limit 14`),
      q(sql`select * from hr_benefits where employee_id = ${id} order by start_date desc`),
      q(sql`select a.*, v.plate vehicle_plate from hr_assets a left join vehicles v on v.id = a.vehicle_id where a.employee_id = ${id} order by a.assigned_at desc nulls last`),
      q(sql`select a.status, a.hours, a.score, a.certificate, t.title, t.start_date, t.end_date, t.hours planned_hours, t.mandatory from hr_training_attendees a
              join hr_trainings t on t.id = a.training_id where a.employee_id = ${id} order by t.start_date desc nulls last`),
      q(sql`select * from hr_certifications where employee_id = ${id} order by expires nulls last`),
      q(
        sql`select c.name, c.category, x.level, x.assessed_at from hr_employee_competencies x join hr_competencies c on c.id = x.competency_id where x.employee_id = ${id} order by c.category, c.name`,
      ),
      q(sql`select * from hr_goals where employee_id = ${id} order by year desc, title`),
      q(sql`select * from hr_reviews where employee_id = ${id} order by year desc`),
      q(sql`select * from hr_salary_changes where employee_id = ${id} order by date desc, created_at desc`),
      q(sql`select * from hr_recognitions where employee_id = ${id} order by date desc limit 20`),
      q(sql`select * from hr_tasks where employee_id = ${id} order by kind, seq`),
      q(sql`select * from hr_overtime where employee_id = ${id} and date >= ${`${year}-01-01`} order by date desc`),
      q(sql`select id, number, date, category, description, amount, status from hr_expenses where employee_id = ${id} order by date desc limit 30`),
      e.managerId ? q(sql`select id, name, job_title from employees where id = ${e.managerId}`) : Promise.resolve([]),
      q(sql`select id, name, job_title from employees where manager_id = ${id} and active and termination_date is null order by name`),
      this.balances(companyId, year, id),
    ]);
    // quebras / faltas de stock de que é responsável: indicador para a avaliação (na contabilidade são perdas em inventários, 684)
    const damages = await q(
      sql`select d.*, a.description asset_name, v.plate vehicle_plate from hr_damages d left join hr_assets a on a.id = d.asset_id left join vehicles v on v.id = d.vehicle_id
          where d.company_id = ${companyId} and d.employee_id = ${id} order by d.date desc limit 200`,
    );
    const breakages = await q(
      sql`select m.id, m.date, m.reason, m.notes, m.reference, -m.quantity::float quantity, m.unit_cost::float unit_cost, round(-m.quantity * m.unit_cost, 2)::float value,
            p.code, p.description, w.code warehouse
          from stock_movements m join products p on p.id = m.product_id join warehouses w on w.id = m.warehouse_id
          where m.company_id = ${companyId} and m.responsible_id = ${id} and m.quantity < 0 order by m.date desc, m.created_at desc limit 200`,
    );
    const today = todayIso();
    const alerts: Array<{ level: string; text: string }> = [];
    if (e.contractEndDate && e.contractEndDate >= today && e.contractEndDate <= addDays(today, 60))
      alerts.push({ level: 'warn', text: `O contrato termina a ${e.contractEndDate}` });
    for (const d of documents)
      if (d.expires && d.expires <= addDays(today, 30)) alerts.push({ level: d.expires < today ? 'bad' : 'warn', text: `${d.name}: válido até ${iso(d.expires)}` });
    for (const c of certifications)
      if (c.expires && iso(c.expires) <= addDays(today, 60))
        alerts.push({ level: iso(c.expires) < today ? 'bad' : 'warn', text: `Certificação ${c.name} válida até ${iso(c.expires)}` });
    const hours = trainings.filter((t) => t.status === 'CONCLUIU' && String(iso(t.startDate)).startsWith(String(year))).reduce((s, t) => s + num(t.hours || t.plannedHours), 0);
    const s = await this.core.settings(companyId);
    if (hours < s.rules.trainingHoursYear) alerts.push({ level: 'info', text: `Formação em ${year}: ${hours} de ${s.rules.trainingHoursYear} horas` });
    const tenureDays = Math.max(0, (Date.parse(e.terminationDate ?? today) - Date.parse(e.hireDate)) / 86400000);
    const benefitCost = benefits.filter((b) => !b.endDate || iso(b.endDate) >= today).reduce((t, b) => t + num(b.monthlyCost) - num(b.employeeShare), 0);
    const monthlyCost = num(e.baseSalary) * (1 + num(e.employerSocialSecurityRate) / 100) * (14 / 12) + benefitCost;
    return {
      employee: e,
      manager: manager[0] ?? null,
      reports,
      tenureYears: Math.round((tenureDays / 365.25) * 10) / 10,
      monthlyCost: r2(monthlyCost),
      trainingHours: hours,
      balance: balance[0] ?? null,
      breakages,
      damages,
      damageYear: (() => {
        const y = damages.filter((d) => String(iso(d.date)).startsWith(String(year)));
        return {
          count: y.length,
          atFault: y.filter((d) => d.fault === 'CULPA').length,
          cost: r2(y.reduce((t, d) => t + num(d.cost), 0)),
          net: r2(y.reduce((t, d) => t + num(d.cost) - num(d.insurance), 0)),
        };
      })(),
      breakageYear: (() => {
        const y = breakages.filter((b) => String(iso(b.date)).startsWith(String(year)));
        const prev = breakages.filter((b) => String(iso(b.date)).startsWith(String(year - 1)));
        return {
          value: r2(y.reduce((t, b) => t + num(b.value), 0)),
          count: y.length,
          prevValue: r2(prev.reduce((t, b) => t + num(b.value), 0)),
          prevCount: prev.length,
        };
      })(),
      contracts,
      documents,
      absences,
      payslips,
      benefits,
      assets,
      trainings,
      certifications,
      competencies,
      goals,
      reviews,
      salary,
      recognitions,
      tasks,
      overtime,
      expenses,
      alerts,
    };
  }

  /** Chefia, centro de custo e género (organograma e relatórios) */
  async setOrg(ctx: CompanyContext, user: AuthUser, id: string, b: { managerId?: string | null; costCenterId?: string | null; gender?: string }) {
    await this.emp(ctx.companyId, id);
    if (b.managerId === id) throw bad('Um colaborador não pode ser chefia de si próprio');
    if (b.managerId) await this.emp(ctx.companyId, b.managerId);
    if (b.costCenterId) {
      const [cc] = await this.core.rows(sql`select 1 from hr_cost_centers where id = ${b.costCenterId} and company_id = ${ctx.companyId}`);
      if (!cc) throw bad('Centro de custo inexistente');
    }
    if (b.gender !== undefined && !['', 'M', 'F'].includes(b.gender)) throw bad('Género inválido');
    // evita ciclos na hierarquia
    if (b.managerId) {
      let cur: string | null = b.managerId;
      for (let i = 0; cur && i < 50; i++) {
        if (cur === id) throw bad('Esta chefia criaria um ciclo no organograma');
        const [r]: Row[] = await this.core.rows<Row>(sql`select manager_id from employees where id = ${cur}`);
        cur = r?.manager_id ?? null;
      }
    }
    await this.core.rows(
      sql`update employees set
        manager_id = ${b.managerId === undefined ? sql.raw('manager_id') : (b.managerId ?? null)},
        cost_center_id = ${b.costCenterId === undefined ? sql.raw('cost_center_id') : (b.costCenterId ?? null)},
        gender = ${b.gender === undefined ? sql.raw('gender') : b.gender || null},
        updated_at = now() where id = ${id}`,
    );
    await this.core.log(ctx, user, 'org', 'employee', id, b);
    return { ok: true };
  }

  /** Organograma: departamentos e hierarquia */
  async org(companyId: string) {
    const [emps, depts] = await Promise.all([
      this.core.rows<Row>(
        sql`select e.id, e.number, e.name, e.job_title, e.department, e.manager_id, e.cost_center_id, e.hire_date, e.gender, e.base_salary::float, cc.code cc_code
            from employees e left join hr_cost_centers cc on cc.id = e.cost_center_id
            where e.company_id = ${companyId} and e.active and (e.termination_date is null or e.termination_date >= current_date) order by e.name`,
      ),
      this.crud.list(companyId, 'departments', {}),
    ]);
    return { employees: emps.map(camelRow), departments: depts };
  }

  // ───────────── admissão, contratos, saída ─────────────

  /** Candidato → colaborador (cria a ficha, o contrato, a remuneração inicial e o acolhimento) */
  async hire(ctx: CompanyContext, user: AuthUser, b: Record<string, any>) {
    const [c] = await this.core.rows<Row>(sql`select * from hr_candidates where id = ${b.candidateId} and company_id = ${ctx.companyId}`);
    if (!c) throw notFound('Candidato');
    if (c.employee_id) throw bad('Este candidato já foi contratado');
    const [job] = c.job_id ? await this.core.rows<Row>(sql`select * from hr_jobs where id = ${c.job_id}`) : [];
    if (!b.hireDate || !/^\d{4}-\d{2}-\d{2}$/.test(b.hireDate)) throw bad('Indique a data de admissão');
    const e = await this.hr.saveEmployee(ctx, user, null, {
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.city,
      hireDate: b.hireDate,
      jobTitle: b.jobTitle ?? job?.title ?? '',
      department: b.department ?? job?.department ?? '',
      contractType: b.contractType || job?.contract_type || 'SEM_TERMO',
      contractEndDate: b.contractEndDate || null,
      baseSalary: String(num(b.baseSalary) || num(c.expected_salary) || 0),
    } as any);
    await this.core.db.transaction(async (tx) => {
      await this.core.rows(sql`update hr_candidates set stage = 'CONTRATADO', employee_id = ${e.id}, updated_at = now() where id = ${c.id}`, tx);
      if (job) {
        const [{ n }] = await this.core.rows<Row>(sql`select count(*)::int n from hr_candidates where job_id = ${job.id} and stage = 'CONTRATADO'`, tx);
        if (n >= job.openings) await this.core.rows(sql`update hr_jobs set status = 'PREENCHIDA' where id = ${job.id}`, tx);
      }
      const s = await this.core.settings(ctx.companyId, tx);
      if (s.automations.onboardingOnHire) await this.tasksFromTemplate(ctx.companyId, e.id, 'ONBOARDING', b.hireDate, tx);
    });
    await this.core.log(ctx, user, 'hire', 'candidate', c.id, { employeeId: e.id });
    return { employeeId: e.id };
  }

  async tasksFromTemplate(companyId: string, employeeId: string, kind: 'ONBOARDING' | 'OFFBOARDING', base: string, tx: Tx = this.core.db) {
    const s = await this.core.settings(companyId, tx);
    const tpl = kind === 'ONBOARDING' ? s.rules.onboarding : s.rules.offboarding;
    const [{ n }] = await this.core.rows<Row>(sql`select count(*)::int n from hr_tasks where employee_id = ${employeeId} and kind = ${kind}`, tx);
    if (n) return 0;
    for (const [i, t] of tpl.entries())
      await this.core.rows(
        sql`insert into hr_tasks (company_id, employee_id, kind, seq, title, owner, due_date) values (${companyId}, ${employeeId}, ${kind}, ${i + 1}, ${t.title}, ${t.owner}, ${addDays(base, Number(t.offset) || 0)})`,
        tx,
      );
    return tpl.length;
  }

  async startTasks(ctx: CompanyContext, user: AuthUser, employeeId: string, kind: 'ONBOARDING' | 'OFFBOARDING') {
    const e = await this.emp(ctx.companyId, employeeId);
    const base = kind === 'ONBOARDING' ? iso(e.hire_date) : iso(e.termination_date ?? todayIso());
    const n = await this.tasksFromTemplate(ctx.companyId, employeeId, kind, base);
    if (!n) throw bad('Este colaborador já tem tarefas deste tipo');
    await this.core.log(ctx, user, 'tasks', 'employee', employeeId, { kind });
    return { created: n };
  }

  async toggleTask(ctx: CompanyContext, id: string, done: boolean) {
    const r = await this.core.rows(sql`update hr_tasks set done_at = ${done ? new Date().toISOString() : null} where id = ${id} and company_id = ${ctx.companyId} returning id`);
    if (!r.length) throw notFound('Tarefa');
    return { ok: true };
  }

  /** Registar a saída de um colaborador */
  async exit(ctx: CompanyContext, user: AuthUser, id: string, b: { date: string; reason: string; notes?: string }) {
    const e = await this.emp(ctx.companyId, id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) throw bad('Indique a data de saída');
    if (!(b.reason in EXIT_REASONS)) throw bad('Indique o motivo de saída');
    if (b.date < iso(e.hire_date)) throw bad('A data de saída é anterior à admissão');
    await this.core.db.transaction(async (tx) => {
      await this.core.rows(
        sql`update employees set termination_date = ${b.date}, exit_reason = ${b.reason},
            notes = case when ${b.notes ?? ''} = '' then notes else trim(notes || E'\n' || ${`Saída: ${b.notes ?? ''}`}) end, updated_at = now() where id = ${id}`,
        tx,
      );
      await this.core.rows(
        sql`update hr_contracts set status = 'TERMINADO', end_date = coalesce(least(end_date, ${b.date}), ${b.date}), reason = ${EXIT_REASONS[b.reason]} where employee_id = ${id} and status = 'ATIVO'`,
        tx,
      );
      const s = await this.core.settings(ctx.companyId, tx);
      if (s.automations.offboardingOnExit) await this.tasksFromTemplate(ctx.companyId, id, 'OFFBOARDING', b.date, tx);
    });
    await this.core.log(ctx, user, 'exit', 'employee', id, b);
    return { ok: true };
  }

  /** Renovar um contrato a termo */
  async renew(ctx: CompanyContext, user: AuthUser, id: string, b: { endDate: string }) {
    const [c] = await this.core.rows<Row>(sql`select * from hr_contracts where id = ${id} and company_id = ${ctx.companyId}`);
    if (!c) throw notFound('Contrato');
    if (!['TERMO_CERTO', 'TERMO_INCERTO', 'ESTAGIO'].includes(c.kind)) throw bad('Só os contratos a termo são renovados');
    if (!b.endDate || (c.end_date && b.endDate <= iso(c.end_date))) throw bad('A nova data de fim tem de ser posterior à atual');
    // Termo certo: até 3 renovações e 2 anos no total (art. 149.º e 148.º, após a Lei 93/2019) — aviso, não bloqueio
    const warn =
      c.renewals + 1 > 3
        ? 'Atenção: ultrapassa o número máximo de renovações'
        : Date.parse(b.endDate) - Date.parse(iso(c.start_date)) > 2 * 366 * 86400000
          ? 'Atenção: ultrapassa a duração máxima de 2 anos'
          : '';
    await this.core.db.transaction(async (tx) => {
      await this.core.rows(sql`update hr_contracts set end_date = ${b.endDate}, renewals = renewals + 1 where id = ${id}`, tx);
      await this.core.rows(sql`update employees set contract_end_date = ${b.endDate}, updated_at = now() where id = ${c.employee_id}`, tx);
    });
    await this.core.log(ctx, user, 'renew', 'contract', id, b);
    return { ok: true, warning: warn };
  }

  /** Alteração de remuneração (atualiza a ficha e guarda o histórico) */
  async salaryChange(ctx: CompanyContext, user: AuthUser, b: { employeeId: string; date: string; newSalary: string; reason: string; notes?: string }) {
    const e = await this.emp(ctx.companyId, b.employeeId);
    const n = num(b.newSalary);
    if (!(n > 0)) throw bad('Indique o novo vencimento');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) throw bad('Indique a data');
    const reasons = ['PROMOCAO', 'MERITO', 'ATUALIZACAO', 'SALARIO_MINIMO', 'REVISAO', 'OUTRO'];
    if (!reasons.includes(b.reason)) throw bad('Motivo inválido');
    await this.core.db.transaction(async (tx) => {
      await this.core.rows(
        sql`insert into hr_salary_changes (company_id, employee_id, date, old_salary, new_salary, reason, notes, created_by)
            values (${ctx.companyId}, ${e.id}, ${b.date}, ${e.base_salary}, ${String(n)}, ${b.reason}, ${(b.notes ?? '').slice(0, 300)}, ${user.id})`,
        tx,
      );
      await this.core.rows(sql`update employees set base_salary = ${String(n)}, updated_at = now() where id = ${e.id}`, tx);
    });
    await this.core.log(ctx, user, 'salary', 'employee', e.id, { from: e.base_salary, to: n });
    return { ok: true };
  }

  // ───────────── férias e ausências ─────────────

  /**
   * Saldos de férias. Direito: os dias da ficha (22 por omissão). No ano da admissão: 2 dias úteis por mês completo, até 20 (art. 239.º).
   * Gozados: ausências de férias até hoje; marcados: aprovados no futuro; pendentes: pedidos por decidir.
   */
  async balances(companyId: string, year: number, employeeId?: string) {
    const emps = await this.core.rows<Row>(
      sql`select id, number, name, department, hire_date, termination_date, vacation_days from employees
          where company_id = ${companyId} and active and (termination_date is null or termination_date >= ${`${year}-01-01`})
          and hire_date <= ${`${year}-12-31`} ${employeeId ? sql`and id = ${employeeId}` : sql``} order by name`,
    );
    const hol = await this.core.holidays(companyId, [year]);
    const today = todayIso();
    const abs = await this.core.rows<Row>(
      sql`select employee_id, type, start_date, end_date from absences where company_id = ${companyId} and end_date >= ${`${year}-01-01`} and start_date <= ${`${year}-12-31`}`,
    );
    const req = await this.core.rows<Row>(
      sql`select employee_id, sum(days)::int d from hr_leave_requests where company_id = ${companyId} and status = 'PEDIDO' and type = 'FERIAS' group by 1`,
    );
    const pending = new Map(req.map((r) => [r.employee_id, r.d]));
    return emps.map((e) => {
      const hire = iso(e.hire_date);
      let entitled = Number(e.vacation_days) || 22;
      if (hire.slice(0, 4) === String(year)) {
        const months = Math.max(0, 12 - Number(hire.slice(5, 7)) + (hire.slice(8) === '01' ? 1 : 0));
        entitled = Math.min(20, months * 2);
      }
      let taken = 0;
      let planned = 0;
      const other: Record<string, number> = {};
      for (const a of abs.filter((x) => x.employee_id === e.id)) {
        const days = eachDay(
          iso(a.start_date) < `${year}-01-01` ? `${year}-01-01` : iso(a.start_date),
          iso(a.end_date) > `${year}-12-31` ? `${year}-12-31` : iso(a.end_date),
        ).filter((d) => isBusinessDay(d, hol));
        if (a.type === 'FERIAS') {
          taken += days.filter((d) => d <= today).length;
          planned += days.filter((d) => d > today).length;
        } else other[a.type] = (other[a.type] ?? 0) + days.length;
      }
      const p = pending.get(e.id) ?? 0;
      return {
        employeeId: e.id,
        number: e.number,
        name: e.name,
        department: e.department,
        entitled,
        taken,
        planned,
        pending: p,
        balance: entitled - taken - planned,
        available: entitled - taken - planned - p,
        other,
      };
    });
  }

  async decideLeave(ctx: CompanyContext, user: AuthUser, id: string, action: 'approve' | 'reject' | 'cancel', notes = '') {
    const [r] = await this.core.rows<Row>(sql`select * from hr_leave_requests where id = ${id} and company_id = ${ctx.companyId}`);
    if (!r) throw notFound('Pedido');
    if (action === 'cancel') {
      if (!['PEDIDO', 'APROVADO'].includes(r.status)) throw bad('Este pedido já não pode ser cancelado');
      if (r.absence_id) await this.hr.deleteAbsence(ctx.companyId, r.absence_id);
      await this.core.rows(
        sql`update hr_leave_requests set status = 'CANCELADO', absence_id = null, decided_by = ${user.id}, decided_at = now(), decision_notes = ${notes.slice(0, 300)} where id = ${id}`,
      );
    } else {
      if (r.status !== 'PEDIDO') throw bad('Este pedido já foi decidido');
      let absenceId: string | null = null;
      if (action === 'approve') {
        const s = await this.core.settings(ctx.companyId);
        if (s.automations.leaveToAbsence) {
          const a = await this.hr.createAbsence(ctx.companyId, {
            employeeId: r.employee_id,
            type: r.type,
            startDate: iso(r.start_date),
            endDate: iso(r.end_date),
            notes: r.notes || 'Pedido aprovado',
          });
          absenceId = (a as Row).id;
        }
      }
      await this.core.rows(
        sql`update hr_leave_requests set status = ${action === 'approve' ? 'APROVADO' : 'REJEITADO'}, absence_id = ${absenceId}, decided_by = ${user.id}, decided_at = now(), decision_notes = ${notes.slice(0, 300)} where id = ${id}`,
      );
    }
    await this.core.log(ctx, user, action, 'leave', id);
    return { ok: true };
  }

  /** Licenças e ausências prolongadas (baixas, parentalidade, outras) */
  async leaves(companyId: string, year: number) {
    const rows = await this.core.rows<Row>(
      sql`select a.*, e.name employee_name, e.number employee_number, e.department, (a.end_date - a.start_date + 1)::int days
          from absences a join employees e on e.id = a.employee_id
          where a.company_id = ${companyId} and a.type <> 'FERIAS' and a.end_date >= ${`${year}-01-01`} and a.start_date <= ${`${year}-12-31`}
          order by a.start_date desc`,
    );
    return { types: ABSENCE_TYPES, rows: rows.map(camelRow) };
  }

  // ───────────── estados (aprovações) ─────────────

  async setStatus(ctx: CompanyContext, user: AuthUser, entity: string, id: string, status: string, notes = '') {
    const f = FLOW[entity];
    if (!f) throw notFound('Área');
    const [r] = await this.core.rows<Row>(sql`select * from ${sql.raw(f.table)} where id = ${id} and company_id = ${ctx.companyId}`);
    if (!r) throw notFound('Registo');
    if (!(f.from[status] ?? []).includes(r.status)) throw bad(`Não é possível passar de ${r.status} para ${status}`);
    if (r.payroll_run_id) throw bad('Já foi processado no vencimento');
    const extra = entity === 'expenses' ? sql`, decision_notes = ${notes.slice(0, 300)}, decided_by = ${user.id}, paid_at = ${status === 'PAGA' ? todayIso() : null}` : sql``;
    await this.core.rows(sql`update ${sql.raw(f.table)} set status = ${status} ${extra} where id = ${id}`);
    await this.core.log(ctx, user, status.toLowerCase(), entity, id, notes ? { notes } : undefined);
    return { ok: true };
  }

  // ───────────── ligação ao processamento salarial ─────────────

  /** O que vai entrar no processamento do mês: trabalho suplementar, prémios e ajudas de custo aprovados */
  async payrollFeed(companyId: string, year: number, month: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw bad('Indique o ano e o mês');
    const from = `${year}-${String(month).padStart(2, '0')}-01`;
    const to = monthEnd(year, month);
    const [ot, bon, tr, [run]] = await Promise.all([
      this.core.rows<Row>(
        sql`select o.id, o.employee_id, e.name, o.date, o.hours::float, o.kind, o.amount::float from hr_overtime o join employees e on e.id = o.employee_id
            where o.company_id = ${companyId} and o.status = 'APROVADO' and o.payroll_run_id is null and o.date <= ${to} order by e.name, o.date`,
      ),
      this.core.rows<Row>(
        sql`select b.id, b.employee_id, e.name, b.period, b.kind, b.description, b.amount::float, b.irs, b.ss from hr_bonuses b join employees e on e.id = b.employee_id
            where b.company_id = ${companyId} and b.status = 'APROVADO' and b.payroll_run_id is null and b.period <= ${from.slice(0, 7)} order by e.name`,
      ),
      this.core.rows<Row>(
        sql`select t.id, t.employee_id, e.name, t.number, t.destination, t.end_date, t.allowance::float, t.km_amount::float from hr_travel t join employees e on e.id = t.employee_id
            where t.company_id = ${companyId} and t.status = 'APROVADO' and t.payroll_run_id is null and t.end_date <= ${to} order by e.name`,
      ),
      this.core.rows<Row>(sql`select id, status from payroll_runs where company_id = ${companyId} and year = ${year} and month = ${month}`),
    ]);
    void from;
    return { run: run ?? null, overtime: ot.map(camelRow), bonuses: bon.map(camelRow), travel: tr.map(camelRow) };
  }

  /** Acrescenta ao processamento (em rascunho) as linhas aprovadas e marca-as como processadas */
  async applyPayrollFeed(ctx: CompanyContext, user: AuthUser, year: number, month: number) {
    const feed = await this.payrollFeed(ctx.companyId, year, month);
    if (!feed.run) throw bad('Crie primeiro o processamento salarial deste mês');
    if (feed.run.status !== 'DRAFT') throw bad('O processamento deste mês já está fechado');
    const run = await this.hr.getRun(ctx.companyId, feed.run.id);
    const s = await this.core.settings(ctx.companyId);
    const byEmp = new Map<string, Array<{ description: string; amount: string; irs: boolean; ss: boolean }>>();
    const add = (emp: string, a: { description: string; amount: number; irs: boolean; ss: boolean }) => {
      if (!(a.amount > 0)) return;
      byEmp.set(emp, [...(byEmp.get(emp) ?? []), { ...a, amount: a.amount.toFixed(2) }]);
    };
    const used = { overtime: [] as string[], bonuses: [] as string[], travel: [] as string[] };
    if (s.automations.overtimeToPayroll)
      for (const o of feed.overtime) {
        add(o.employeeId, { description: `Trabalho suplementar ${iso(o.date)} (${o.hours} h)`, amount: o.amount, irs: true, ss: true });
        used.overtime.push(o.id);
      }
    if (s.automations.bonusesToPayroll)
      for (const b of feed.bonuses) {
        add(b.employeeId, { description: (b.description || `Prémio ${b.kind.toLowerCase()}`).slice(0, 100), amount: b.amount, irs: b.irs, ss: b.ss });
        used.bonuses.push(b.id);
      }
    if (s.automations.travelToPayroll)
      for (const t of feed.travel) {
        // dentro dos limites legais não estão sujeitas a IRS nem a TSU (o excesso deve ser lançado à parte)
        add(t.employeeId, { description: `Ajudas de custo — desl. ${t.number} ${t.destination}`.slice(0, 100), amount: t.allowance, irs: false, ss: false });
        add(t.employeeId, { description: `Km em viatura própria — desl. ${t.number}`.slice(0, 100), amount: t.kmAmount, irs: false, ss: false });
        used.travel.push(t.id);
      }
    const missing: string[] = [];
    for (const [emp, adds] of byEmp) {
      const slip = run.payslips.find((p) => p.employeeId === emp);
      if (!slip) {
        missing.push(emp);
        continue;
      }
      const current = ((slip.adjustments as any[]) ?? []).map((a) => ({ description: a.description, amount: String(a.amount), irs: !!a.irs, ss: !!a.ss }));
      await this.hr.setAdjustments(ctx, run.id, slip.id, [...current, ...adds]);
    }
    const skip = new Set(missing);
    const mark = async (table: string, ids: string[], rows: Row[], status: string) => {
      const ok = ids.filter((id) => !skip.has(rows.find((r) => r.id === id)?.employeeId));
      if (ok.length) await this.core.rows(sql`update ${sql.raw(table)} set status = ${status}, payroll_run_id = ${run.id} where id = any(${pgArr(ok, 'uuid')})`);
      return ok.length;
    };
    const n =
      (await mark('hr_overtime', used.overtime, feed.overtime, 'PROCESSADO')) +
      (await mark('hr_bonuses', used.bonuses, feed.bonuses, 'PROCESSADO')) +
      (await mark('hr_travel', used.travel, feed.travel, 'PAGO'));
    await this.core.log(ctx, user, 'payroll-feed', 'payroll', run.id, { lines: n });
    return { lines: n, employees: byEmp.size - missing.length, missing: missing.length };
  }

  // ───────────── escalas e assiduidade ─────────────

  async rosters(companyId: string, from: string, to: string) {
    const [emps, shifts, rows, abs] = await Promise.all([
      this.core.rows<Row>(
        sql`select id, number, name, department, job_title from employees where company_id = ${companyId} and active and hire_date <= ${to}
            and (termination_date is null or termination_date >= ${from}) order by department, name`,
      ),
      this.crud.list(companyId, 'shifts', { active: '1' }),
      this.core.rows<Row>(sql`select employee_id, date, shift_id, note from hr_rosters where company_id = ${companyId} and date between ${from} and ${to}`),
      this.core.rows<Row>(sql`select employee_id, type, start_date, end_date from absences where company_id = ${companyId} and end_date >= ${from} and start_date <= ${to}`),
    ]);
    const hol = await this.core.holidays(companyId, [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])]);
    return {
      days: eachDay(from, to).map((d) => ({ date: d, workday: isBusinessDay(d, hol), holiday: hol.has(d) })),
      employees: emps.map(camelRow),
      shifts,
      cells: rows.map((r) => ({ employeeId: r.employee_id, date: iso(r.date), shiftId: r.shift_id, note: r.note })),
      absences: abs.map((a) => ({ employeeId: a.employee_id, type: a.type, from: iso(a.start_date), to: iso(a.end_date) })),
    };
  }

  async setRoster(ctx: CompanyContext, b: { employeeId: string; date: string; shiftId?: string | null; note?: string }) {
    await this.emp(ctx.companyId, b.employeeId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) throw bad('Data inválida');
    if (b.shiftId) {
      const [s] = await this.core.rows(sql`select 1 from hr_shifts where id = ${b.shiftId} and company_id = ${ctx.companyId}`);
      if (!s) throw bad('Turno inexistente');
    }
    if (b.shiftId === undefined) {
      await this.core.rows(sql`delete from hr_rosters where employee_id = ${b.employeeId} and date = ${b.date}`);
      return { ok: true };
    }
    await this.core.rows(
      sql`insert into hr_rosters (company_id, employee_id, date, shift_id, note) values (${ctx.companyId}, ${b.employeeId}, ${b.date}, ${b.shiftId ?? null}, ${(b.note ?? '').slice(0, 100)})
          on conflict (employee_id, date) do update set shift_id = excluded.shift_id, note = excluded.note`,
    );
    return { ok: true };
  }

  /** Preenche a escala de um período: turno por dia da semana (1=seg … 7=dom; vazio = folga) */
  async fillRoster(
    ctx: CompanyContext,
    user: AuthUser,
    b: { from: string; to: string; employeeIds: string[]; pattern: Record<string, string | null>; skipHolidays?: boolean; overwrite?: boolean },
  ) {
    if (!b.from || !b.to || b.to < b.from) throw bad('Período inválido');
    if (eachDay(b.from, b.to).length > 93) throw bad('No máximo 3 meses de cada vez');
    const ids = (b.employeeIds ?? []).slice(0, 500);
    if (!ids.length) throw bad('Escolha os colaboradores');
    const ok = await this.core.rows<Row>(sql`select id from employees where company_id = ${ctx.companyId} and id = any(${pgArr(ids, 'uuid')})`);
    const shifts = new Set((await this.core.rows<Row>(sql`select id from hr_shifts where company_id = ${ctx.companyId}`)).map((r) => r.id));
    const hol = await this.core.holidays(ctx.companyId, [Number(b.from.slice(0, 4)), Number(b.to.slice(0, 4))]);
    let n = 0;
    await this.core.db.transaction(async (tx) => {
      for (const e of ok)
        for (const d of eachDay(b.from, b.to)) {
          const wd = new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
          let sh = b.pattern?.[String(wd)] ?? null;
          if (sh && !shifts.has(sh)) sh = null;
          if (b.skipHolidays !== false && hol.has(d)) sh = null;
          await this.core.rows(
            b.overwrite === false
              ? sql`insert into hr_rosters (company_id, employee_id, date, shift_id) values (${ctx.companyId}, ${e.id}, ${d}, ${sh}) on conflict do nothing`
              : sql`insert into hr_rosters (company_id, employee_id, date, shift_id) values (${ctx.companyId}, ${e.id}, ${d}, ${sh})
                    on conflict (employee_id, date) do update set shift_id = excluded.shift_id`,
            tx,
          );
          n++;
        }
    });
    await this.core.log(ctx, user, 'fill', 'roster', ctx.companyId, { from: b.from, to: b.to, employees: ok.length });
    return { cells: n };
  }

  /** Assiduidade de um dia: escala, picagens e ausências de cada colaborador */
  async attendanceDay(companyId: string, date: string) {
    const rows = await this.core.rows<Row>(
      sql`select e.id employee_id, e.number, e.name, e.department, s.code shift_code, s.name shift_name, s.start_time, s.end_time, r.id roster_id,
            a.id, a.clock_in, a.clock_out, a.break_min, a.worked_min, a.expected_min, a.late_min, a.status, a.source, a.notes,
            (select ab.type from absences ab where ab.employee_id = e.id and ${date} between ab.start_date and ab.end_date limit 1) absence
          from employees e
          left join hr_rosters r on r.employee_id = e.id and r.date = ${date}
          left join hr_shifts s on s.id = r.shift_id
          left join hr_attendance a on a.employee_id = e.id and a.date = ${date}
          where e.company_id = ${companyId} and e.active and e.hire_date <= ${date} and (e.termination_date is null or e.termination_date >= ${date})
          order by e.department, e.name`,
    );
    const hol = await this.core.holidays(companyId, [Number(date.slice(0, 4))]);
    const workday = isBusinessDay(date, hol);
    return rows.map((r) => {
      const x = camelRow(r);
      const off = r.roster_id ? !r.shift_code : !workday;
      x.situation = r.absence ? 'AUSENTE' : off ? 'FOLGA' : r.status ? r.status : date < todayIso() ? 'SEM_REGISTO' : 'POR_PICAR';
      return x;
    });
  }

  /** Picagem de entrada ou saída (hora atual de Lisboa, ou a indicada) */
  async clock(ctx: CompanyContext, user: AuthUser, b: { employeeId: string; kind: 'in' | 'out'; time?: string; date?: string }) {
    await this.emp(ctx.companyId, b.employeeId);
    const now = new Date();
    const lis = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
    const time = b.time && /^\d{2}:\d{2}$/.test(b.time) ? b.time : lis;
    const date = b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : todayIso();
    const [cur] = await this.core.rows<Row>(sql`select id, clock_in, clock_out, break_min from hr_attendance where employee_id = ${b.employeeId} and date = ${date}`);
    const body = {
      employeeId: b.employeeId,
      date,
      clockIn: b.kind === 'in' ? time : (cur?.clock_in ?? ''),
      clockOut: b.kind === 'out' ? time : (cur?.clock_out ?? ''),
      source: 'APP',
    };
    return cur ? this.crud.update(ctx, user, 'attendance', cur.id, body) : this.crud.create(ctx, user, 'attendance', body);
  }

  // ───────────── competências ─────────────

  async competencyMatrix(companyId: string) {
    const [emps, comps, levels, positions] = await Promise.all([
      this.core.rows<Row>(
        sql`select id, number, name, department, job_title from employees where company_id = ${companyId} and active and (termination_date is null or termination_date >= current_date) order by department, name`,
      ),
      this.crud.list(companyId, 'competencies', { active: '1' }),
      this.core.rows<Row>(sql`select employee_id, competency_id, level from hr_employee_competencies where company_id = ${companyId}`),
      this.core.rows<Row>(sql`select name, competencies from hr_positions where company_id = ${companyId}`),
    ]);
    const req = new Map(positions.map((p) => [p.name, new Map(((p.competencies as any[]) ?? []).map((c) => [c.competencyId, Number(c.level) || 0]))]));
    return {
      employees: emps.map(camelRow),
      competencies: comps,
      levels: levels.map((l) => ({ employeeId: l.employee_id, competencyId: l.competency_id, level: l.level })),
      required: emps.map((e) => ({ employeeId: e.id, levels: Object.fromEntries(req.get(e.job_title) ?? new Map()) })),
    };
  }

  async setCompetencies(ctx: CompanyContext, user: AuthUser, employeeId: string, levels: Record<string, number>) {
    await this.emp(ctx.companyId, employeeId);
    const comps = new Set((await this.core.rows<Row>(sql`select id from hr_competencies where company_id = ${ctx.companyId}`)).map((r) => r.id));
    await this.core.db.transaction(async (tx) => {
      for (const [cid, lv] of Object.entries(levels ?? {})) {
        if (!comps.has(cid)) continue;
        const l = Math.max(0, Math.min(5, Math.round(Number(lv) || 0)));
        await this.core.rows(
          sql`insert into hr_employee_competencies (company_id, employee_id, competency_id, level, assessed_at) values (${ctx.companyId}, ${employeeId}, ${cid}, ${l}, ${todayIso()})
              on conflict (employee_id, competency_id) do update set level = excluded.level, assessed_at = excluded.assessed_at`,
          tx,
        );
      }
    });
    await this.core.log(ctx, user, 'competencies', 'employee', employeeId);
    return { ok: true };
  }

  // ───────────── políticas ─────────────

  async acks(companyId: string, policyId: string) {
    return this.core
      .rows<Row>(
        sql`select e.id employee_id, e.number, e.name, e.department, a.at from employees e
            left join hr_policy_acks a on a.employee_id = e.id and a.policy_id = ${policyId}
            where e.company_id = ${companyId} and e.active and (e.termination_date is null or e.termination_date >= current_date) order by a.at nulls first, e.name`,
      )
      .then((r) => r.map(camelRow));
  }

  async ack(ctx: CompanyContext, user: AuthUser, policyId: string, employeeIds: string[], on = true) {
    const [p] = await this.core.rows(sql`select 1 from hr_policies where id = ${policyId} and company_id = ${ctx.companyId}`);
    if (!p) throw notFound('Política');
    const ok = await this.core.rows<Row>(sql`select id from employees where company_id = ${ctx.companyId} and id = any(${pgArr((employeeIds ?? []).slice(0, 1000), 'uuid')})`);
    for (const e of ok)
      await this.core.rows(
        on
          ? sql`insert into hr_policy_acks (company_id, policy_id, employee_id) values (${ctx.companyId}, ${policyId}, ${e.id}) on conflict do nothing`
          : sql`delete from hr_policy_acks where policy_id = ${policyId} and employee_id = ${e.id}`,
      );
    await this.core.log(ctx, user, on ? 'ack' : 'unack', 'policy', policyId, { n: ok.length });
    return { ok: true, n: ok.length };
  }

  // ───────────── ficheiros ─────────────

  async upload(ctx: CompanyContext, user: AuthUser, entity: string, id: string, b: { name: string; mime: string; data: string }) {
    const f = FILES[entity];
    if (!f) throw notFound('Área');
    const mime = String(b.mime ?? '').toLowerCase();
    if (!MIMES.test(mime)) throw bad('Formato não aceite (PDF, JPG, PNG, WEBP, HEIC ou Word)');
    if (entity === 'contracts' && mime !== 'application/pdf') throw bad('O contrato tem de ser um ficheiro PDF');
    const buf = Buffer.from(String(b.data ?? '').replace(/^data:[^,]*,/, ''), 'base64');
    if (!buf.length) throw bad('Ficheiro vazio');
    if (buf.length > 8 * 1024 * 1024) throw bad('Ficheiro demasiado grande (máximo 8 MB)');
    const name = String(b.name ?? 'ficheiro')
      .replace(/[\\/\r\n"]/g, '_')
      .slice(0, 200);
    const r = await this.core.rows(
      sql`update ${sql.raw(f.table)} set ${sql.raw(f.data)} = ${buf}, ${sql.raw(f.name)} = ${name}, ${sql.raw(f.mime)} = ${mime}
          ${f.size ? sql`, ${sql.raw(f.size)} = ${buf.length}` : sql``} where id = ${id} and company_id = ${ctx.companyId} returning id`,
    );
    if (!r.length) throw notFound('Registo');
    await this.core.log(ctx, user, 'upload', entity, id, { name, size: buf.length });
    return { ok: true };
  }

  async download(companyId: string, entity: string, id: string) {
    const f = FILES[entity];
    if (!f) throw notFound('Área');
    const [r] = await this.core.rows<Row>(
      sql`select ${sql.raw(f.data)} data, ${sql.raw(f.name)} name, ${sql.raw(f.mime)} mime from ${sql.raw(f.table)} where id = ${id} and company_id = ${companyId}`,
    );
    if (!r?.data) throw notFound('Ficheiro');
    return { data: r.data as Buffer, name: r.name || 'ficheiro', mime: r.mime || 'application/octet-stream' };
  }
}

@Controller('hr/people')
export class PeopleWorkflowController {
  constructor(private readonly svc: PeopleWorkflowService) {}

  @Get('employee360/:id') e360(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.employee360(c.companyId, id);
  }
  @Get('org') org(@Company() c: CompanyContext) {
    return this.svc.org(c.companyId);
  }
  @Roles('MANAGER') @Put('employees/:id/org') setOrg(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.svc.setOrg(c, u, id, b ?? {});
  }
  @Roles('MANAGER') @Post('hire') hire(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.hire(c, u, b ?? {});
  }
  @Roles('MANAGER') @Post('employees/:id/exit') exit(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.svc.exit(c, u, id, b ?? {});
  }
  @Roles('MANAGER') @Post('employees/:id/tasks/:kind') tasks(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind') kind: string,
  ) {
    return this.svc.startTasks(c, u, id, kind === 'OFFBOARDING' ? 'OFFBOARDING' : 'ONBOARDING');
  }
  @Roles('MANAGER') @Post('tasks/:id/done') done(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() b: { done?: boolean }) {
    return this.svc.toggleTask(c, id, b?.done !== false);
  }
  @Roles('MANAGER') @Post('contracts/:id/renew') renew(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.svc.renew(c, u, id, b ?? {});
  }
  @Roles('MANAGER') @Post('salary') salary(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.salaryChange(c, u, b ?? {});
  }
  @Get('balances') balances(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.balances(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Get('leaves') leaves(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.leaves(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Roles('MANAGER') @Post('leave/:id/:action') leave(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() b: any,
  ) {
    if (!['approve', 'reject', 'cancel'].includes(action)) throw bad('Ação inválida');
    return this.svc.decideLeave(c, u, id, action as 'approve', String(b?.notes ?? ''));
  }
  @Roles('MANAGER') @Post('status/:entity/:id') status(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('entity') entity: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: { status: string; notes?: string },
  ) {
    return this.svc.setStatus(c, u, entity, id, String(b?.status ?? ''), String(b?.notes ?? ''));
  }
  @Get('payroll-feed') feed(@Company() c: CompanyContext, @Query('year') year: string, @Query('month') month: string) {
    return this.svc.payrollFeed(c.companyId, Number(year) || Number(todayIso().slice(0, 4)), Number(month) || Number(todayIso().slice(5, 7)));
  }
  @Roles('MANAGER') @Post('payroll-feed') applyFeed(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: { year: number; month: number }) {
    return this.svc.applyPayrollFeed(c, u, Number(b?.year), Number(b?.month));
  }
  @Get('rosters') rosters(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string) {
    if (!from || !to || to < from || eachDay(from, to).length > 62) throw bad('Período inválido (máximo 2 meses)');
    return this.svc.rosters(c.companyId, from, to);
  }
  @Roles('MANAGER') @Put('rosters') setRoster(@Company() c: CompanyContext, @Body() b: any) {
    return this.svc.setRoster(c, b ?? {});
  }
  @Roles('MANAGER') @Post('rosters/fill') fill(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.fillRoster(c, u, b ?? {});
  }
  @Get('attendance/day') day(@Company() c: CompanyContext, @Query('date') date?: string) {
    return this.svc.attendanceDay(c.companyId, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIso());
  }
  @Roles('MANAGER') @Post('attendance/clock') clock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.clock(c, u, b ?? {});
  }
  @Get('competencies/matrix') matrix(@Company() c: CompanyContext) {
    return this.svc.competencyMatrix(c.companyId);
  }
  @Roles('MANAGER') @Put('competencies/:employeeId') setComp(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('employeeId', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.svc.setCompetencies(c, u, id, b?.levels ?? {});
  }
  @Get('policies/:id/acks') acks(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.acks(c.companyId, id);
  }
  @Roles('MANAGER') @Post('policies/:id/acks') ack(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: any) {
    return this.svc.ack(c, u, id, b?.employeeIds ?? [], b?.on !== false);
  }
  @Roles('MANAGER') @Post('files/:entity/:id') upload(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('entity') entity: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: any,
  ) {
    return this.svc.upload(c, u, entity, id, b ?? {});
  }
  @Get('files/:entity/:id') async download(@Company() c: CompanyContext, @Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.svc.download(c.companyId, entity, id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }
}
