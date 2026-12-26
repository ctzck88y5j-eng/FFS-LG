import { Body, Controller, Get, Injectable, Post, Put, Query } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { todayIso } from '../../common/util';
import { hrPeopleSettings } from '../../database/schema';
import { ABSENCE_TYPES, eachDay, isBusinessDay } from '../hr/payroll-calc';
import { camelRow, DEFAULT_AUTOMATIONS, DEFAULT_RULES, EXIT_REASONS, iso, num, PeopleCore, pct, type Row, r1, r2 } from './core';
import { PeopleWorkflowService } from './workflows';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (d: string, n: number) => {
  const x = new Date(`${d.slice(0, 7)}-01T12:00:00Z`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x.toISOString().slice(0, 10);
};
const ym = (d: string) => d.slice(0, 7);
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mlabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`;
const norm = (s: string) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

type Alert = { level: 'bad' | 'warn' | 'info'; area: string; title: string; sub?: string; link?: string };

/**
 * Principais regras do Código do Trabalho e legislação conexa, como referência rápida.
 * Não substitui a consulta da lei em vigor (pode ter sido alterada).
 */
const LEGISLATION = [
  {
    area: 'Contratos',
    title: 'Período experimental',
    text: '90 dias na generalidade; 180 dias em cargos técnicos complexos, de confiança, 1.º emprego ou desempregados de longa duração; 240 dias para direção. Termo: 30 dias (≥ 6 meses) ou 15 dias.',
    ref: 'CT art. 112.º',
  },
  {
    area: 'Contratos',
    title: 'Contrato a termo certo',
    text: 'Até 3 renovações e duração total máxima de 2 anos; a soma das renovações não pode exceder a duração inicial.',
    ref: 'CT arts. 148.º e 149.º',
  },
  { area: 'Contratos', title: 'Contrato a termo incerto', text: 'Duração máxima de 4 anos.', ref: 'CT art. 148.º' },
  { area: 'Tempo de trabalho', title: 'Limites do período normal de trabalho', text: '8 horas por dia e 40 horas por semana.', ref: 'CT art. 203.º' },
  {
    area: 'Tempo de trabalho',
    title: 'Intervalo de descanso',
    text: 'Intervalo de 1 a 2 horas, de modo a não haver mais de 5 horas seguidas de trabalho. Descanso diário mínimo de 11 horas seguidas.',
    ref: 'CT arts. 213.º e 214.º',
  },
  {
    area: 'Tempo de trabalho',
    title: 'Trabalho suplementar — limites',
    text: '175 horas por ano em micro e pequenas empresas; 150 horas em médias e grandes; 2 horas por dia normal de trabalho.',
    ref: 'CT art. 228.º',
  },
  {
    area: 'Tempo de trabalho',
    title: 'Trabalho suplementar — pagamento',
    text: 'Dia útil: +25% na 1.ª hora e +37,5% nas seguintes; dia de descanso ou feriado: +50%. Acima de 100 horas por ano: +50%, +75% e +100%.',
    ref: 'CT art. 268.º (Lei 13/2023)',
  },
  {
    area: 'Tempo de trabalho',
    title: 'Registo dos tempos de trabalho',
    text: 'O empregador mantém o registo dos tempos de trabalho, com início e fim, em local acessível, durante 5 anos.',
    ref: 'CT art. 202.º',
  },
  {
    area: 'Férias',
    title: 'Direito a férias',
    text: '22 dias úteis por ano. No ano da admissão: 2 dias úteis por cada mês completo, até 20 dias, gozados após 6 meses completos.',
    ref: 'CT arts. 238.º e 239.º',
  },
  { area: 'Férias', title: 'Mapa de férias', text: 'Elaborado até 15 de abril e afixado entre essa data e 31 de outubro.', ref: 'CT art. 241.º' },
  {
    area: 'Retribuição',
    title: 'Subsídio de férias',
    text: 'Valor igual à retribuição base e prestações complementares; pago antes do início das férias (salvo acordo, ex.: duodécimos).',
    ref: 'CT art. 264.º',
  },
  {
    area: 'Retribuição',
    title: 'Subsídio de Natal',
    text: 'Valor igual a um mês de retribuição, pago até 15 de dezembro; proporcional no ano de admissão e de cessação.',
    ref: 'CT art. 263.º',
  },
  { area: 'Retribuição', title: 'Valor hora', text: '(Retribuição mensal × 12) ÷ (52 × período normal de trabalho semanal).', ref: 'CT art. 271.º' },
  {
    area: 'Retribuição',
    title: 'Retribuição mínima mensal garantida',
    text: 'Fixada anualmente por decreto-lei: confirme o valor em vigor (valor de referência nas regras de RH).',
    ref: 'CT art. 273.º',
  },
  {
    area: 'Formação',
    title: 'Formação contínua',
    text: 'Mínimo de 40 horas de formação certificada por ano (proporcional nos contratos a termo ≥ 3 meses). As horas não dadas convertem-se em crédito durante 3 anos.',
    ref: 'CT arts. 131.º e 132.º',
  },
  {
    area: 'Parentalidade',
    title: 'Licença parental inicial',
    text: '120 ou 150 dias seguidos (podendo ser alargada em caso de partilha). Licença exclusiva do pai: 28 dias.',
    ref: 'CT arts. 40.º e 43.º',
  },
  {
    area: 'Faltas',
    title: 'Faltas justificadas',
    text: 'Casamento (15 dias seguidos), falecimento de familiares (até 20, 5 ou 2 dias), provas escolares, doença, assistência à família, entre outras.',
    ref: 'CT art. 249.º',
  },
  {
    area: 'Cessação',
    title: 'Aviso prévio do trabalhador',
    text: '30 dias (até 2 anos de antiguidade) ou 60 dias (mais de 2 anos). Nos contratos a termo: 30 dias (≥ 6 meses) ou 15 dias.',
    ref: 'CT arts. 400.º e 401.º',
  },
  {
    area: 'Cessação',
    title: 'Compensação por caducidade do termo',
    text: '24 dias de retribuição base e diuturnidades por cada ano completo de antiguidade.',
    ref: 'CT art. 344.º (Lei 13/2023)',
  },
  {
    area: 'Segurança e saúde',
    title: 'Exames de saúde',
    text: 'Exame de admissão, periódicos (anuais para menores e maiores de 50 anos; de 2 em 2 anos nos restantes) e ocasionais.',
    ref: 'Lei 102/2009, art. 108.º',
  },
  {
    area: 'Segurança e saúde',
    title: 'Acidente de trabalho',
    text: 'Participação à seguradora; acidentes mortais ou graves comunicados à ACT nas 24 horas seguintes.',
    ref: 'Lei 98/2009; Lei 102/2009, art. 111.º',
  },
  {
    area: 'Segurança Social',
    title: 'Comunicação de admissão',
    text: 'Nas 24 horas anteriores ao início de funções (ou, excecionalmente, nas 24 horas seguintes).',
    ref: 'Código Contributivo, art. 29.º',
  },
  {
    area: 'Segurança Social',
    title: 'Taxas contributivas (regime geral)',
    text: '23,75% a cargo da entidade empregadora e 11% a cargo do trabalhador.',
    ref: 'Código Contributivo, art. 53.º',
  },
  {
    area: 'Proteção de dados',
    title: 'Dados dos trabalhadores',
    text: 'Tratamento limitado ao necessário; videovigilância e geolocalização sujeitas a regras próprias; conservação apenas pelo prazo necessário.',
    ref: 'RGPD; Lei 58/2019, art. 28.º',
  },
];

@Injectable()
export class PeopleIntelService {
  constructor(
    private readonly core: PeopleCore,
    private readonly wf: PeopleWorkflowService,
  ) {}

  private active(companyId: string, at = todayIso()) {
    return this.core.rows<Row>(
      sql`select * from employees where company_id = ${companyId} and active and hire_date <= ${at} and (termination_date is null or termination_date >= ${at}) order by name`,
    );
  }

  /** Custo mensal estimado de um colaborador: base × (1 + TSU empregador) × 14/12 + subsídio de refeição */
  private monthlyCost(e: Row) {
    return num(e.base_salary) * (1 + num(e.employer_social_security_rate) / 100) * (14 / 12) + num(e.meal_allowance_daily) * 22;
  }

  // ───────────── dashboard ─────────────

  async tower(companyId: string) {
    const today = todayIso();
    const year = today.slice(0, 4);
    const from12 = addMonths(today, -11);
    const [emps, all, absToday, pend, jobs, iv, runs, enps, tasksOpen, flows, absMonth, trainingH] = await Promise.all([
      this.active(companyId),
      this.core.rows<Row>(sql`select id, hire_date, termination_date, exit_reason, department from employees where company_id = ${companyId}`),
      this.core.rows<Row>(
        sql`select a.type, e.name, e.department, a.end_date from absences a join employees e on e.id = a.employee_id where a.company_id = ${companyId} and ${today} between a.start_date and a.end_date order by e.name`,
      ),
      this.core.rows<Row>(sql`select
          (select count(*) from hr_leave_requests where company_id = ${companyId} and status = 'PEDIDO')::int leave,
          (select count(*) from hr_overtime where company_id = ${companyId} and status = 'PEDIDO')::int overtime,
          (select count(*) from hr_bonuses where company_id = ${companyId} and status = 'PROPOSTO')::int bonuses,
          (select count(*) from hr_expenses where company_id = ${companyId} and status = 'SUBMETIDA')::int expenses,
          (select count(*) from hr_travel where company_id = ${companyId} and status = 'PEDIDO')::int travel`),
      this.core.rows<Row>(
        sql`select count(*) filter (where status in ('ABERTA','EM_CURSO'))::int open, coalesce(sum(openings) filter (where status in ('ABERTA','EM_CURSO')), 0)::int openings,
            (select count(*) from hr_candidates c where c.company_id = ${companyId} and c.stage in ('TRIAGEM','ENTREVISTA','PROPOSTA'))::int pipeline from hr_jobs where company_id = ${companyId}`,
      ),
      this.core.rows<Row>(
        sql`select i.at, i.kind, c.name, j.title from hr_interviews i join hr_candidates c on c.id = i.candidate_id left join hr_jobs j on j.id = c.job_id
            where i.company_id = ${companyId} and i.status = 'AGENDADA' and i.at >= now() - interval '1 hour' and i.at < now() + interval '7 days' order by i.at limit 8`,
      ),
      this.core.rows<Row>(
        sql`select year, month, status, gross_total::float gross, employer_ss_total::float employer, net_total::float net from payroll_runs where company_id = ${companyId} order by year desc, month desc limit 12`,
      ),
      this.core.rows<Row>(
        sql`select s.title, s.opened_at, count(r.*)::int n, count(*) filter (where r.enps >= 9)::int pro, count(*) filter (where r.enps <= 6)::int det
            from hr_surveys s left join hr_survey_responses r on r.survey_id = s.id and r.enps is not null where s.company_id = ${companyId}
            group by s.id order by s.opened_at desc limit 1`,
      ),
      this.core.rows<Row>(
        sql`select kind, count(*)::int n, count(*) filter (where due_date < ${today})::int late from hr_tasks where company_id = ${companyId} and done_at is null group by kind`,
      ),
      this.core.rows<Row>(
        sql`select to_char(d, 'YYYY-MM') k,
            (select count(*) from employees e where e.company_id = ${companyId} and to_char(e.hire_date, 'YYYY-MM') = to_char(d, 'YYYY-MM'))::int hires,
            (select count(*) from employees e where e.company_id = ${companyId} and to_char(e.termination_date, 'YYYY-MM') = to_char(d, 'YYYY-MM'))::int exits
            from generate_series(${from12}::date, ${today}::date, interval '1 month') d`,
      ),
      this.absenteeismMonth(companyId, ym(today)),
      this.core.rows<Row>(
        sql`select coalesce(sum(case when a.hours > 0 then a.hours else t.hours end), 0)::float h from hr_training_attendees a join hr_trainings t on t.id = a.training_id
            where a.company_id = ${companyId} and a.status = 'CONCLUIU' and extract(year from coalesce(t.end_date, t.start_date)) = ${Number(year)}`,
      ),
    ]);
    const s = await this.core.settings(companyId);
    const headcount = emps.length;
    const fte = r1(emps.reduce((t, e) => t + (num(e.weekly_hours) || 40) / 40, 0));
    const exits12 = all.filter((e) => e.termination_date && iso(e.termination_date) >= from12 && iso(e.termination_date) <= today).length;
    const hiresYtd = all.filter((e) => iso(e.hire_date).startsWith(year)).length;
    const exitsYtd = all.filter((e) => e.termination_date && iso(e.termination_date).startsWith(year) && iso(e.termination_date) <= today).length;
    const cost = emps.reduce((t, e) => t + this.monthlyCost(e), 0);
    const byDept = new Map<string, number>();
    for (const e of emps) byDept.set(e.department || 'Sem departamento', (byDept.get(e.department || 'Sem departamento') ?? 0) + 1);
    const birthdays = emps
      .filter((e) => e.birth_date && iso(e.birth_date).slice(5, 7) === today.slice(5, 7))
      .map((e) => ({ name: e.name, day: iso(e.birth_date).slice(8, 10) }))
      .sort((a, b) => a.day.localeCompare(b.day));
    const p = pend[0];
    const ev = enps[0];
    const alerts = await this.alerts(companyId);
    return {
      headcount,
      fte,
      hiresYtd,
      exitsYtd,
      turnover12: pct(exits12, headcount || 1),
      monthlyCost: r2(cost),
      avgCost: headcount ? r2(cost / headcount) : 0,
      absentToday: absToday.map(camelRow),
      onVacation: absToday.filter((a) => a.type === 'FERIAS').length,
      pending: { ...p, total: num(p.leave) + num(p.overtime) + num(p.bonuses) + num(p.expenses) + num(p.travel) },
      recruitment: { ...jobs[0], interviews: iv.map(camelRow) },
      payroll: runs.map(camelRow).reverse(),
      flows: flows.map((f) => ({ key: f.k, label: mlabel(f.k), hires: f.hires, exits: f.exits })),
      byDepartment: [...byDept].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      absenteeism: absMonth,
      training: { hours: r1(num(trainingH[0]?.h)), target: headcount * s.rules.trainingHoursYear },
      enps: ev && ev.n ? { title: ev.title, score: Math.round(((ev.pro - ev.det) / ev.n) * 100), n: ev.n } : null,
      tasks: tasksOpen.map(camelRow),
      birthdays,
      alerts: alerts.slice(0, 12),
      alertsTotal: alerts.length,
    };
  }

  /** Taxa de absentismo de um mês: dias úteis de ausência (exceto férias) ÷ dias úteis × efetivo */
  async absenteeismMonth(companyId: string, month: string) {
    const from = `${month}-01`;
    const to = addDays(addMonths(from, 1), -1);
    const hol = await this.core.holidays(companyId, [Number(month.slice(0, 4))]);
    const days = eachDay(from, to).filter((d) => isBusinessDay(d, hol));
    const [emps, abs] = await Promise.all([
      this.core.rows<Row>(
        sql`select id, hire_date, termination_date from employees where company_id = ${companyId} and active and hire_date <= ${to} and (termination_date is null or termination_date >= ${from})`,
      ),
      this.core.rows<Row>(
        sql`select employee_id, type, start_date, end_date from absences where company_id = ${companyId} and type <> 'FERIAS' and end_date >= ${from} and start_date <= ${to}`,
      ),
    ]);
    let possible = 0;
    for (const e of emps) possible += days.filter((d) => d >= iso(e.hire_date) && (!e.termination_date || d <= iso(e.termination_date))).length;
    const set = new Set(days);
    let lost = 0;
    const byType: Record<string, number> = {};
    for (const a of abs) {
      const n = eachDay(iso(a.start_date) < from ? from : iso(a.start_date), iso(a.end_date) > to ? to : iso(a.end_date)).filter((d) => set.has(d)).length;
      lost += n;
      byType[a.type] = (byType[a.type] ?? 0) + n;
    }
    return { month, rate: pct(lost, possible) ?? 0, lostDays: lost, possibleDays: possible, byType };
  }

  async kpis(companyId: string) {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const [t, months, rev, ot, reviews, training] = await Promise.all([
      this.tower(companyId),
      Promise.all(Array.from({ length: 12 }, (_, i) => this.absenteeismMonth(companyId, ym(addMonths(today, i - 11))))),
      this.core.rows<Row>(
        sql`select coalesce(sum(case when document_type = 'NC' then -net_total else net_total end), 0)::float v from documents
            where company_id = ${companyId} and status = 'N' and document_type in ('FT','FS','FR','ND','NC') and date > ${today}::date - 365`,
      ),
      this.core.rows<Row>(
        sql`select coalesce(sum(hours), 0)::float h, coalesce(sum(amount), 0)::float v from hr_overtime where company_id = ${companyId} and status <> 'REJEITADO' and date >= ${`${year}-01-01`}`,
      ),
      this.core.rows<Row>(sql`select count(*)::int n, avg(overall)::float avg from hr_reviews where company_id = ${companyId} and year = ${year} and status = 'CONCLUIDA'`),
      this.core.rows<Row>(
        sql`select coalesce(sum(cost), 0)::float c from hr_trainings where company_id = ${companyId} and status <> 'CANCELADA' and extract(year from coalesce(start_date, created_at::date)) = ${year}`,
      ),
    ]);
    const revenue = num(rev[0]?.v);
    const yearCost = t.monthlyCost * 12;
    return {
      headcount: t.headcount,
      fte: t.fte,
      turnover12: t.turnover12,
      absenteeism: months[months.length - 1].rate,
      absenteeismAvg: r1(months.reduce((s, m) => s + num(m.rate), 0) / months.length),
      absenteeismMonths: months.map((m) => ({ label: mlabel(m.month), value: m.rate })),
      revenuePerFte: t.fte ? r2(revenue / t.fte) : 0,
      laborCostPct: pct(yearCost, revenue),
      monthlyCost: t.monthlyCost,
      avgCost: t.avgCost,
      overtimeHours: r1(num(ot[0]?.h)),
      overtimeCost: r2(num(ot[0]?.v)),
      reviewsDone: reviews[0]?.n ?? 0,
      reviewAvg: reviews[0]?.avg ? r2(reviews[0].avg) : null,
      trainingHoursPerHead: t.headcount ? r1(t.training.hours / t.headcount) : 0,
      trainingCost: r2(num(training[0]?.c)),
      enps: t.enps,
      hiresYtd: t.hiresYtd,
      exitsYtd: t.exitsYtd,
    };
  }

  // ───────────── alertas ─────────────

  async alerts(companyId: string): Promise<Alert[]> {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const s = await this.core.settings(companyId);
    const R = s.rules;
    const [emps, docs, certs, exams, pend, ot, acc, tasks, assets, pol, train] = await Promise.all([
      this.active(companyId),
      this.core.rows<Row>(
        sql`select d.name, d.expires, e.name emp, e.id eid from hr_documents d join employees e on e.id = d.employee_id
            where d.company_id = ${companyId} and d.expires is not null and d.expires <= ${addDays(today, R.docAlertDays)} and e.active and e.termination_date is null order by d.expires`,
      ),
      this.core.rows<Row>(
        sql`select c.name, c.expires, e.name emp, e.id eid from hr_certifications c join employees e on e.id = c.employee_id
            where c.company_id = ${companyId} and c.expires is not null and c.expires <= ${addDays(today, 60)} and e.active and e.termination_date is null order by c.expires`,
      ),
      this.core.rows<Row>(
        sql`select employee_id, max(date) last, max(next_date) next from hr_safety where company_id = ${companyId} and kind = 'EXAME_MEDICO' group by employee_id`,
      ),
      this.core.rows<Row>(sql`select
          (select count(*) from hr_leave_requests where company_id = ${companyId} and status = 'PEDIDO')::int leave,
          (select count(*) from hr_overtime where company_id = ${companyId} and status = 'PEDIDO')::int overtime,
          (select count(*) from hr_expenses where company_id = ${companyId} and status = 'SUBMETIDA')::int expenses,
          (select count(*) from hr_travel where company_id = ${companyId} and status = 'PEDIDO')::int travel,
          (select count(*) from hr_bonuses where company_id = ${companyId} and status = 'PROPOSTO')::int bonuses`),
      this.core.rows<Row>(
        sql`select o.employee_id, e.name, sum(o.hours)::float h from hr_overtime o join employees e on e.id = o.employee_id
            where o.company_id = ${companyId} and o.status <> 'REJEITADO' and o.date >= ${`${year}-01-01`} group by 1, 2`,
      ),
      this.core.rows<Row>(sql`select count(*)::int n from hr_safety where company_id = ${companyId} and kind in ('ACIDENTE','INCIDENTE') and status = 'ABERTO'`),
      this.core.rows<Row>(sql`select count(*)::int n from hr_tasks where company_id = ${companyId} and done_at is null and due_date < ${today}`),
      this.core.rows<Row>(
        sql`select a.description, e.name from hr_assets a join employees e on e.id = a.employee_id
            where a.company_id = ${companyId} and a.returned_at is null and e.termination_date is not null and e.termination_date < ${today}`,
      ),
      this.core.rows<Row>(
        sql`select p.title, (select count(*) from employees e where e.company_id = ${companyId} and e.active and e.termination_date is null)::int - count(a.*)::int missing
            from hr_policies p left join hr_policy_acks a on a.policy_id = p.id where p.company_id = ${companyId} and p.active and p.requires_ack group by p.id having
            (select count(*) from employees e where e.company_id = ${companyId} and e.active and e.termination_date is null) > count(a.*)`,
      ),
      this.core.rows<Row>(
        sql`select a.employee_id, coalesce(sum(case when a.hours > 0 then a.hours else t.hours end), 0)::float h from hr_training_attendees a join hr_trainings t on t.id = a.training_id
            where a.company_id = ${companyId} and a.status = 'CONCLUIU' and extract(year from coalesce(t.end_date, t.start_date)) = ${year} group by 1`,
      ),
    ]);
    const out: Alert[] = [];
    const exam = new Map(exams.map((x) => [x.employee_id, x]));
    const th = new Map(train.map((x) => [x.employee_id, num(x.h)]));
    for (const e of emps) {
      const hire = iso(e.hire_date);
      if (e.contract_end_date) {
        const end = iso(e.contract_end_date);
        if (end >= today && end <= addDays(today, R.contractAlertDays))
          out.push({
            level: end <= addDays(today, 15) ? 'bad' : 'warn',
            area: 'Contratos',
            title: `${e.name}: contrato termina a ${end}`,
            sub: 'Renovar, converter ou comunicar a caducidade (15 dias de antecedência no termo certo)',
            link: `/rh/colaboradores/360?id=${e.id}`,
          });
      }
      const probEnd = addDays(hire, e.contract_type === 'SEM_TERMO' ? R.probationDays : 30);
      if (probEnd >= today && probEnd <= addDays(today, 15))
        out.push({
          level: 'warn',
          area: 'Contratos',
          title: `${e.name}: período experimental termina a ${probEnd}`,
          sub: 'Avaliar antes do fim',
          link: `/rh/colaboradores/360?id=${e.id}`,
        });
      if (num(e.base_salary) > 0 && num(e.base_salary) < R.minimumWage && num(e.weekly_hours) >= 40)
        out.push({ level: 'bad', area: 'Salários', title: `${e.name}: vencimento abaixo do salário mínimo (${R.minimumWage} €)`, link: `/rh/colaboradores/360?id=${e.id}` });
      if (!e.tax_id || !e.social_security_number || !e.iban)
        out.push({
          level: 'info',
          area: 'Ficha',
          title: `${e.name}: falta ${[!e.tax_id && 'NIF', !e.social_security_number && 'NISS', !e.iban && 'IBAN'].filter(Boolean).join(', ')}`,
          link: `/rh?tab=colaboradores`,
        });
      const x = exam.get(e.id);
      const due = x?.next ? iso(x.next) : x?.last ? addMonths(iso(x.last), R.medicalExamMonths) : addDays(hire, 15);
      if (due <= addDays(today, 30))
        out.push({
          level: due < today ? 'warn' : 'info',
          area: 'Segurança e saúde',
          title: `${e.name}: exame de medicina do trabalho ${due < today ? 'em atraso' : `a ${due}`}`,
          link: '/rh/bem-estar/seguranca',
        });
      if (Number(today.slice(5, 7)) >= 10 && (th.get(e.id) ?? 0) < R.trainingHoursYear && hire < `${year}-01-01`)
        out.push({ level: 'info', area: 'Formação', title: `${e.name}: ${th.get(e.id) ?? 0} de ${R.trainingHoursYear} horas de formação em ${year}`, link: '/rh/formacao/plano' });
    }
    for (const d of docs)
      out.push({
        level: iso(d.expires) < today ? 'bad' : 'warn',
        area: 'Documentos',
        title: `${d.emp}: ${d.name} ${iso(d.expires) < today ? 'caducado' : 'caduca'} a ${iso(d.expires)}`,
        link: `/rh/colaboradores/documentos`,
      });
    for (const c of certs)
      out.push({
        level: iso(c.expires) < today ? 'bad' : 'warn',
        area: 'Certificações',
        title: `${c.emp}: ${c.name} ${iso(c.expires) < today ? 'caducada' : 'caduca'} a ${iso(c.expires)}`,
        link: '/rh/formacao/certificacoes',
      });
    for (const o of ot)
      if (o.h >= R.overtimeAnnualLimit * 0.8)
        out.push({
          level: o.h >= R.overtimeAnnualLimit ? 'bad' : 'warn',
          area: 'Tempos',
          title: `${o.name}: ${r1(o.h)} h de trabalho suplementar em ${year} (limite ${R.overtimeAnnualLimit} h)`,
          link: '/rh/tempos/horas-extra',
        });
    const p = pend[0];
    if (p.leave) out.push({ level: 'warn', area: 'Aprovações', title: `${p.leave} pedido(s) de férias/ausência por decidir`, link: '/rh/ferias/pedidos' });
    if (p.overtime) out.push({ level: 'info', area: 'Aprovações', title: `${p.overtime} registo(s) de horas extra por aprovar`, link: '/rh/tempos/horas-extra' });
    if (p.expenses) out.push({ level: 'info', area: 'Aprovações', title: `${p.expenses} despesa(s) por aprovar`, link: '/rh/despesas/despesas' });
    if (p.travel) out.push({ level: 'info', area: 'Aprovações', title: `${p.travel} deslocação(ões) por aprovar`, link: '/rh/despesas/ajudas-custo' });
    if (p.bonuses) out.push({ level: 'info', area: 'Aprovações', title: `${p.bonuses} prémio(s) propostos por aprovar`, link: '/rh/salarios/premios' });
    if (acc[0]?.n) out.push({ level: 'warn', area: 'Segurança e saúde', title: `${acc[0].n} acidente(s)/incidente(s) em aberto`, link: '/rh/bem-estar/seguranca' });
    if (tasks[0]?.n) out.push({ level: 'warn', area: 'Acolhimento', title: `${tasks[0].n} tarefa(s) de acolhimento/saída em atraso`, link: '/rh/recrutamento/onboarding' });
    for (const a of assets) out.push({ level: 'warn', area: 'Equipamentos', title: `${a.name} saiu e ainda tem: ${a.description}`, link: '/rh/despesas/equipamentos' });
    for (const x of pol) out.push({ level: 'info', area: 'Políticas', title: `${x.title}: faltam ${x.missing} tomada(s) de conhecimento`, link: '/rh/compliance/politicas' });
    if (Number(today.slice(5, 7)) >= 10) {
      const bal = await this.wf.balances(companyId, year);
      for (const b of bal.filter((x) => x.balance > 10))
        out.push({ level: 'info', area: 'Férias', title: `${b.name}: ${b.balance} dias de férias por marcar em ${year}`, link: '/rh/ferias/saldos' });
    }
    const rank = { bad: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  // ───────────── People Intelligence ─────────────

  async costs(companyId: string) {
    const today = todayIso();
    const from = addMonths(today, -11);
    const [runs, emps, ben, ot, exp, tr, cc] = await Promise.all([
      this.core.rows<Row>(
        sql`select year, month, gross_total::float gross, employer_ss_total::float employer, net_total::float net, irs_total::float irs, ss_total::float ss
            from payroll_runs where company_id = ${companyId} and make_date(year, month, 1) >= ${`${ym(from)}-01`}::date order by year, month`,
      ),
      this.active(companyId),
      this.core.rows<Row>(
        sql`select employee_id, kind, (monthly_cost - employee_share)::float c from hr_benefits where company_id = ${companyId} and (end_date is null or end_date >= ${today})`,
      ),
      this.core.rows<Row>(
        sql`select to_char(date, 'YYYY-MM') k, sum(amount)::float v from hr_overtime where company_id = ${companyId} and status in ('APROVADO','PROCESSADO') and date >= ${`${ym(from)}-01`} group by 1`,
      ),
      this.core.rows<Row>(
        sql`select to_char(date, 'YYYY-MM') k, sum(amount)::float v from hr_expenses where company_id = ${companyId} and status in ('APROVADA','PAGA') and date >= ${`${ym(from)}-01`} group by 1`,
      ),
      this.core.rows<Row>(
        sql`select to_char(end_date, 'YYYY-MM') k, sum(allowance + km_amount)::float v from hr_travel where company_id = ${companyId} and status in ('APROVADO','PAGO') and end_date >= ${`${ym(from)}-01`} group by 1`,
      ),
      this.core.rows<Row>(sql`select id, code, name from hr_cost_centers where company_id = ${companyId}`),
    ]);
    const benefitsMonth = ben.reduce((t, b) => t + num(b.c), 0);
    const mk = (rows: Row[]) => new Map(rows.map((r) => [r.k, num(r.v)]));
    const otM = mk(ot);
    const exM = mk(exp);
    const trM = mk(tr);
    const months = Array.from({ length: 12 }, (_, i) => ym(addMonths(today, i - 11))).map((k) => {
      const r = runs.find((x) => `${x.year}-${String(x.month).padStart(2, '0')}` === k);
      return {
        key: k,
        label: mlabel(k),
        gross: r2(num(r?.gross)),
        employer: r2(num(r?.employer)),
        benefits: r2(benefitsMonth),
        overtime: r2(otM.get(k) ?? 0),
        expenses: r2((exM.get(k) ?? 0) + (trM.get(k) ?? 0)),
        total: r2(num(r?.gross) + num(r?.employer) + benefitsMonth + (exM.get(k) ?? 0) + (trM.get(k) ?? 0)),
        processed: !!r,
      };
    });
    const benByEmp = new Map<string, number>();
    for (const b of ben) benByEmp.set(b.employee_id, (benByEmp.get(b.employee_id) ?? 0) + num(b.c));
    const group = (key: (e: Row) => string) => {
      const m = new Map<string, { label: string; people: number; cost: number; base: number }>();
      for (const e of emps) {
        const k = key(e) || 'Sem atribuição';
        const g = m.get(k) ?? { label: k, people: 0, cost: 0, base: 0 };
        g.people++;
        g.cost += this.monthlyCost(e) + (benByEmp.get(e.id) ?? 0);
        g.base += num(e.base_salary);
        m.set(k, g);
      }
      return [...m.values()].map((g) => ({ ...g, cost: r2(g.cost), base: r2(g.base), avg: r2(g.cost / g.people) })).sort((a, b) => b.cost - a.cost);
    };
    const ccName = new Map(cc.map((c) => [c.id, `${c.code} · ${c.name}`]));
    return {
      months,
      byDepartment: group((e) => e.department),
      byCostCenter: group((e) => ccName.get(e.cost_center_id) ?? ''),
      byPosition: group((e) => e.job_title).slice(0, 25),
      monthlyEstimate: r2(emps.reduce((t, e) => t + this.monthlyCost(e) + (benByEmp.get(e.id) ?? 0), 0)),
      benefitsMonth: r2(benefitsMonth),
      headcount: emps.length,
    };
  }

  async productivity(companyId: string) {
    const today = todayIso();
    const from = `${ym(addMonths(today, -11))}-01`;
    const [rev, heads, att, ot, sp, brk, dmg] = await Promise.all([
      this.core.rows<Row>(
        sql`select to_char(date, 'YYYY-MM') k, sum(case when document_type = 'NC' then -net_total else net_total end)::float v from documents
            where company_id = ${companyId} and status = 'N' and document_type in ('FT','FS','FR','ND','NC') and date >= ${from} group by 1`,
      ),
      this.core.rows<Row>(
        sql`select to_char(d, 'YYYY-MM') k, (select count(*) from employees e where e.company_id = ${companyId} and e.active and e.hire_date <= (d + interval '1 month - 1 day')::date
              and (e.termination_date is null or e.termination_date >= d::date))::int n
            from generate_series(${from}::date, ${today}::date, interval '1 month') d`,
      ),
      this.core.rows<Row>(
        sql`select to_char(date, 'YYYY-MM') k, sum(worked_min)::float w, sum(expected_min)::float x, count(*) filter (where status = 'ATRASO')::int late, count(*)::int n
            from hr_attendance where company_id = ${companyId} and date >= ${from} group by 1`,
      ),
      this.core.rows<Row>(
        sql`select to_char(date, 'YYYY-MM') k, sum(hours)::float h from hr_overtime where company_id = ${companyId} and status <> 'REJEITADO' and date >= ${from} group by 1`,
      ),
      this.core
        .rows<Row>(
          sql`select e.name, e.department, coalesce(sum(case when d.document_type = 'NC' then -d.net_total else d.net_total end), 0)::float v from employees e
            join salespeople s on s.employee_id = e.id left join documents d on d.salesperson_id = s.id and d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC') and d.date >= ${from}
            where e.company_id = ${companyId} and e.active group by e.id order by v desc limit 15`,
        )
        .catch(() => [] as Row[]),
      // quebras e faltas de stock por responsável (12 meses)
      this.core.rows<Row>(
        sql`select e.id, e.name, e.department, count(*)::int n, round(sum(-m.quantity * m.unit_cost), 2)::float v from stock_movements m join employees e on e.id = m.responsible_id
            where m.company_id = ${companyId} and m.quantity < 0 and m.date >= ${from} group by e.id order by v desc limit 15`,
      ),
      // danos e acidentes com bens da empresa por colaborador (12 meses), custo sem o que o seguro pagou
      this.core.rows<Row>(
        sql`select e.id, e.name, e.department, count(*)::int n, count(*) filter (where d.fault = 'CULPA')::int culpa, sum(d.cost - d.insurance)::float v
            from hr_damages d join employees e on e.id = d.employee_id where d.company_id = ${companyId} and d.date >= ${from} group by e.id order by v desc limit 15`,
      ),
    ]);
    const r = new Map(rev.map((x) => [x.k, num(x.v)]));
    const a = new Map(att.map((x) => [x.k, x]));
    const o = new Map(ot.map((x) => [x.k, num(x.h)]));
    const months = heads.map((h) => {
      const v = r.get(h.k) ?? 0;
      const at = a.get(h.k);
      return {
        key: h.k,
        label: mlabel(h.k),
        revenue: r2(v),
        headcount: h.n,
        revenuePerHead: h.n ? r2(v / h.n) : 0,
        overtimeHours: r1(o.get(h.k) ?? 0),
        attendancePct: at?.x ? pct(num(at.w), num(at.x)) : null,
        latePct: at?.n ? pct(at.late, at.n) : null,
      };
    });
    return { months, salespeople: sp.map(camelRow), breakages: brk.map(camelRow), damages: dmg.map(camelRow) };
  }

  async absenteeism(companyId: string) {
    const today = todayIso();
    const from = addMonths(today, -11);
    const [months, abs, emps] = await Promise.all([
      Promise.all(Array.from({ length: 12 }, (_, i) => this.absenteeismMonth(companyId, ym(addMonths(today, i - 11))))),
      this.core.rows<Row>(
        sql`select a.employee_id, a.type, a.start_date, a.end_date, e.name, e.department from absences a join employees e on e.id = a.employee_id
            where a.company_id = ${companyId} and a.type <> 'FERIAS' and a.end_date >= ${from}`,
      ),
      this.active(companyId),
    ]);
    // Fator de Bradford: S² × D (S = n.º de ausências, D = dias) nos últimos 12 meses
    const per = new Map<string, { name: string; department: string; spells: number; days: number }>();
    const byDept = new Map<string, number>();
    const byType: Record<string, number> = {};
    for (const x of abs) {
      const d = eachDay(iso(x.start_date) < from ? from : iso(x.start_date), iso(x.end_date) > today ? today : iso(x.end_date)).length;
      if (d <= 0) continue;
      const p = per.get(x.employee_id) ?? { name: x.name, department: x.department, spells: 0, days: 0 };
      p.spells++;
      p.days += d;
      per.set(x.employee_id, p);
      byDept.set(x.department || 'Sem departamento', (byDept.get(x.department || 'Sem departamento') ?? 0) + d);
      byType[x.type] = (byType[x.type] ?? 0) + d;
    }
    const heads = new Map<string, number>();
    for (const e of emps) heads.set(e.department || 'Sem departamento', (heads.get(e.department || 'Sem departamento') ?? 0) + 1);
    return {
      months: months.map((m) => ({ label: mlabel(m.month), rate: m.rate, days: m.lostDays })),
      current: months[months.length - 1].rate,
      average: r1(months.reduce((s, m) => s + num(m.rate), 0) / 12),
      byType: Object.entries(byType)
        .map(([k, v]) => ({ label: ABSENCE_TYPES[k as keyof typeof ABSENCE_TYPES] ?? k, value: v }))
        .sort((a, b) => b.value - a.value),
      byDepartment: [...byDept].map(([label, days]) => ({ label, days, perHead: r1(days / (heads.get(label) || 1)) })).sort((a, b) => b.perHead - a.perHead),
      bradford: [...per.entries()]
        .map(([id, p]) => ({ employeeId: id, ...p, score: p.spells * p.spells * p.days }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 20),
    };
  }

  async retention(companyId: string) {
    const today = todayIso();
    const from12 = addMonths(today, -11);
    const [all, emps] = await Promise.all([
      this.core.rows<Row>(sql`select id, name, department, hire_date, termination_date, exit_reason, birth_date, gender from employees where company_id = ${companyId}`),
      this.active(companyId),
    ]);
    const exits = all.filter((e) => e.termination_date && iso(e.termination_date) >= from12 && iso(e.termination_date) <= today);
    const hires = all.filter((e) => iso(e.hire_date) >= from12 && iso(e.hire_date) <= today);
    const years = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86400000);
    const tenureBands = [
      ['< 1 ano', 0, 1],
      ['1–3 anos', 1, 3],
      ['3–5 anos', 3, 5],
      ['5–10 anos', 5, 10],
      ['≥ 10 anos', 10, 99],
    ] as const;
    const ageBands = [
      ['< 25', 0, 25],
      ['25–34', 25, 35],
      ['35–44', 35, 45],
      ['45–54', 45, 55],
      ['≥ 55', 55, 120],
    ] as const;
    const reasons = new Map<string, number>();
    for (const e of exits) reasons.set(EXIT_REASONS[e.exit_reason] ?? 'Não indicado', (reasons.get(EXIT_REASONS[e.exit_reason] ?? 'Não indicado') ?? 0) + 1);
    const earlyExits = all.filter((e) => e.termination_date && iso(e.termination_date) >= from12 && years(iso(e.hire_date), iso(e.termination_date)) < 1).length;
    const voluntary = exits.filter((e) => ['DENUNCIA', 'PERIODO_EXPERIMENTAL'].includes(e.exit_reason)).length;
    const avgHead = (emps.length + emps.length + exits.length - hires.length) / 2 || 1;
    return {
      headcount: emps.length,
      hires: hires.length,
      exits: exits.length,
      turnover: pct(exits.length, avgHead),
      voluntaryTurnover: pct(voluntary, avgHead),
      earlyTurnover: pct(earlyExits, hires.length || 1),
      avgTenure: emps.length ? r1(emps.reduce((t, e) => t + years(iso(e.hire_date), today), 0) / emps.length) : 0,
      tenure: tenureBands.map(([label, a, b]) => ({ label, value: emps.filter((e) => years(iso(e.hire_date), today) >= a && years(iso(e.hire_date), today) < b).length })),
      age: ageBands.map(([label, a, b]) => ({
        label,
        value: emps.filter((e) => e.birth_date && years(iso(e.birth_date), today) >= a && years(iso(e.birth_date), today) < b).length,
      })),
      gender: [
        { label: 'Mulheres', value: emps.filter((e) => e.gender === 'F').length },
        { label: 'Homens', value: emps.filter((e) => e.gender === 'M').length },
        { label: 'Não indicado', value: emps.filter((e) => !e.gender).length },
      ],
      reasons: [...reasons].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      exitList: exits.map((e) => ({
        name: e.name,
        department: e.department,
        date: iso(e.termination_date),
        reason: EXIT_REASONS[e.exit_reason] ?? '—',
        tenure: r1(years(iso(e.hire_date), iso(e.termination_date))),
      })),
      risk: (await this.attritionRisk(companyId)).slice(0, 10),
    };
  }

  async planning(companyId: string) {
    const today = todayIso();
    const [pos, emps, jobs] = await Promise.all([
      this.core.rows<Row>(sql`select * from hr_positions where company_id = ${companyId} and active order by department, level desc, name`),
      this.active(companyId),
      this.core.rows<Row>(sql`select title, department, openings, status, target_date from hr_jobs where company_id = ${companyId} and status in ('ABERTA','EM_CURSO')`),
    ]);
    const years = (a: string) => (Date.parse(today) - Date.parse(a)) / (365.25 * 86400000);
    const rows = pos.map((p) => {
      const people = emps.filter((e) => e.job_title === p.name);
      const open = jobs.filter((j) => j.title === p.name).reduce((t, j) => t + num(j.openings), 0);
      const ending = people.filter((e) => e.contract_end_date && iso(e.contract_end_date) <= addDays(today, 180)).length;
      const retiring = people.filter((e) => e.birth_date && years(iso(e.birth_date)) >= 65).length;
      return {
        id: p.id,
        name: p.name,
        department: p.department,
        planned: p.headcount,
        actual: people.length,
        gap: p.headcount - people.length,
        open,
        ending,
        retiring,
        keyRole: p.key_role,
        need: Math.max(0, p.headcount - people.length - open) + ending + retiring,
      };
    });
    const unplanned = [...new Set(emps.map((e) => e.job_title).filter((t) => t && !pos.some((p) => p.name === t)))].map((t) => ({
      name: t,
      actual: emps.filter((e) => e.job_title === t).length,
    }));
    return {
      positions: rows,
      unplanned,
      totals: {
        planned: rows.reduce((t, r) => t + r.planned, 0),
        actual: emps.length,
        open: jobs.reduce((t, j) => t + num(j.openings), 0),
        need: rows.reduce((t, r) => t + r.need, 0),
      },
    };
  }

  async budget(companyId: string, year: number) {
    const [b, runs, c] = await Promise.all([
      this.core.rows<Row>(
        sql`select b.*, cc.code, cc.name cc_name from hr_budget b left join hr_cost_centers cc on cc.id = b.cost_center_id where b.company_id = ${companyId} and b.year = ${year} order by b.department`,
      ),
      this.core.rows<Row>(sql`select month, (gross_total + employer_ss_total)::float v from payroll_runs where company_id = ${companyId} and year = ${year} order by month`),
      this.costs(companyId),
    ]);
    const budget = b.reduce((t, x) => t + num(x.amount), 0);
    const actual = runs.reduce((t, r) => t + num(r.v), 0);
    const done = runs.length;
    const projected = actual + c.monthlyEstimate * Math.max(0, 12 - done) + (done < 6 ? c.monthlyEstimate * (12 / 14) : 0) + (done < 11 ? c.monthlyEstimate * (12 / 14) : 0);
    const deptActual = new Map(c.byDepartment.map((d) => [d.label, d.cost * 12]));
    return {
      year,
      budget: r2(budget),
      actual: r2(actual),
      projected: r2(projected),
      variance: r2(budget - projected),
      months: Array.from({ length: 12 }, (_, i) => ({
        label: MONTHS[i],
        budget: r2(budget / 12),
        actual: r2(num(runs.find((r) => r.month === i + 1)?.v)),
      })),
      lines: b.map((x) => ({
        ...camelRow(x),
        amount: num(x.amount),
        estimate: r2(deptActual.get(x.department) ?? 0),
      })),
    };
  }

  // ───────────── IA ─────────────

  /** Risco de saída (0-100) por colaborador: sinais de antiguidade, remuneração, desempenho, absentismo e carga */
  async attritionRisk(companyId: string) {
    const today = todayIso();
    const [emps, sal, rev, abs, ot, pos] = await Promise.all([
      this.active(companyId),
      this.core.rows<Row>(sql`select employee_id, max(date) last from hr_salary_changes where company_id = ${companyId} and reason <> 'ADMISSAO' group by 1`),
      this.core.rows<Row>(
        sql`select distinct on (employee_id) employee_id, overall::float, performance, potential from hr_reviews where company_id = ${companyId} order by employee_id, year desc`,
      ),
      this.core.rows<Row>(
        sql`select employee_id, count(*)::int n, sum(end_date - start_date + 1)::int d from absences where company_id = ${companyId} and type <> 'FERIAS' and end_date >= ${addMonths(today, -12)} group by 1`,
      ),
      this.core.rows<Row>(
        sql`select employee_id, sum(hours)::float h from hr_overtime where company_id = ${companyId} and status <> 'REJEITADO' and date >= ${addMonths(today, -3)} group by 1`,
      ),
      this.core.rows<Row>(sql`select name, min_salary::float mn, max_salary::float mx from hr_positions where company_id = ${companyId}`),
    ]);
    const m = <T>(rows: Row[]) => new Map<string, T>(rows.map((r) => [r.employee_id, r as T]));
    const S = m<Row>(sal);
    const RV = m<Row>(rev);
    const A = m<Row>(abs);
    const O = m<Row>(ot);
    const P = new Map(pos.map((p) => [p.name, p]));
    return emps
      .map((e) => {
        const reasons: string[] = [];
        let score = 10;
        const tenure = (Date.parse(today) - Date.parse(iso(e.hire_date))) / (365.25 * 86400000);
        if (tenure < 1) {
          score += 15;
          reasons.push('menos de 1 ano na empresa');
        } else if (tenure > 2 && tenure < 4) score += 5;
        const last = S.get(e.id)?.last ? iso(S.get(e.id)!.last) : iso(e.hire_date);
        if (last < addMonths(today, -18)) {
          score += 20;
          reasons.push('sem aumento há mais de 18 meses');
        }
        const p = P.get(e.job_title);
        if (p?.mn && num(e.base_salary) > 0 && num(e.base_salary) < p.mn) {
          score += 15;
          reasons.push('abaixo da banda salarial da função');
        }
        const r = RV.get(e.id);
        if (r && r.performance === 3 && r.potential >= 2) {
          score += 10;
          reasons.push('alto desempenho (procurado no mercado)');
        }
        if (r && r.overall && r.overall < 2.5) {
          score += 10;
          reasons.push('avaliação baixa');
        }
        const a = A.get(e.id);
        if (a && (a.n >= 4 || a.d >= 10)) {
          score += 10;
          reasons.push(`${a.n} ausências nos últimos 12 meses`);
        }
        const o = O.get(e.id);
        if (o && o.h > 40) {
          score += 10;
          reasons.push(`${r1(o.h)} h extra em 3 meses`);
        }
        if (e.contract_end_date && iso(e.contract_end_date) <= addDays(today, 120)) {
          score += 10;
          reasons.push('contrato a termo a terminar');
        }
        return {
          employeeId: e.id,
          name: e.name,
          department: e.department,
          jobTitle: e.job_title,
          score: Math.min(95, score),
          level: score >= 50 ? 'ALTO' : score >= 30 ? 'MEDIO' : 'BAIXO',
          reasons,
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  async forecasts(companyId: string) {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const s = await this.core.settings(companyId);
    const [emps, absHist, risk] = await Promise.all([this.active(companyId), this.absenteeism(companyId), this.attritionRisk(companyId)]);
    // custos dos próximos 12 meses com o efetivo atual (subsídios de férias e Natal nos meses configurados)
    const base = emps.reduce((t, e) => t + num(e.base_salary), 0);
    const employer = emps.reduce((t, e) => t + num(e.base_salary) * (num(e.employer_social_security_rate) / 100), 0);
    const meal = emps.reduce((t, e) => t + num(e.meal_allowance_daily) * 22, 0);
    const [hs] = await this.core.rows<Row>(sql`select holiday_subsidy_month h, christmas_subsidy_month c from hr_settings where company_id = ${companyId}`);
    const hm = hs?.h ?? 6;
    const cm = hs?.c ?? 11;
    const months = Array.from({ length: 12 }, (_, i) => {
      const k = ym(addMonths(today, i + 1));
      const mo = Number(k.slice(5, 7));
      const inc = Number(k.slice(0, 4)) > year ? 1 + s.rules.salaryIncreasePct / 100 : 1;
      const mult = 1 + (mo === hm ? 1 : 0) + (mo === cm ? 1 : 0);
      return { label: mlabel(k), cost: r2((base + employer) * inc * mult + meal) };
    });
    const avgAbs = absHist.average;
    const seasonal = absHist.months.map((m) => m.rate);
    const absFc = Array.from({ length: 6 }, (_, i) => {
      const k = ym(addMonths(today, i + 1));
      const sameMonthLastYear = seasonal[(i + 1) % 12] ?? avgAbs;
      return { label: mlabel(k), rate: r1(sameMonthLastYear * 0.5 + avgAbs * 0.5) };
    });
    const expectedExits = r1(risk.reduce((t, r) => t + r.score / 100, 0) * 0.35);
    return {
      costs: months,
      yearCost: r2(months.reduce((t, m) => t + m.cost, 0)),
      absenteeism: absFc,
      expectedExits,
      risk: risk.slice(0, 15),
      notes: [
        'Custos: vencimento base, TSU da empresa e subsídio de refeição, com os subsídios de férias e de Natal nos meses configurados e o aumento de referência a partir do próximo ano.',
        'Absentismo: média entre o mesmo mês do ano anterior e a média dos últimos 12 meses.',
        'Saídas esperadas: soma das probabilidades de saída calibrada com uma taxa base de 35%.',
      ],
    };
  }

  async optimization(companyId: string) {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const s = await this.core.settings(companyId);
    const [ot, vac, emps, gaps, pos] = await Promise.all([
      this.core.rows<Row>(
        sql`select e.department, sum(o.hours)::float h, sum(o.amount)::float v, count(distinct o.employee_id)::int people from hr_overtime o join employees e on e.id = o.employee_id
            where o.company_id = ${companyId} and o.status <> 'REJEITADO' and o.date >= ${addMonths(today, -3)} group by 1 order by 2 desc`,
      ),
      this.core.rows<Row>(
        sql`select e.department, d::date as dd, count(*)::int n from absences a join employees e on e.id = a.employee_id cross join lateral generate_series(a.start_date, a.end_date, interval '1 day') d
            where a.company_id = ${companyId} and a.type = 'FERIAS' and a.end_date >= ${today} and a.start_date <= ${addDays(today, 180)} and extract(isodow from d) < 6 group by 1, 2`,
      ),
      this.active(companyId),
      this.core.rows<Row>(
        sql`select e.name, e.job_title, c.name comp, x.level from hr_employee_competencies x join employees e on e.id = x.employee_id join hr_competencies c on c.id = x.competency_id
            where x.company_id = ${companyId}`,
      ),
      this.core.rows<Row>(sql`select name, competencies, min_salary::float mn, max_salary::float mx from hr_positions where company_id = ${companyId}`),
    ]);
    const heads = new Map<string, number>();
    for (const e of emps) heads.set(e.department || '', (heads.get(e.department || '') ?? 0) + 1);
    const suggestions: Array<{ area: string; title: string; text: string; impact?: number }> = [];
    for (const o of ot) {
      const monthly = o.h / 3;
      const fteEq = monthly / (s.rules.dailyHours * 22 || 176);
      if (fteEq >= 0.5) {
        const avgSal = emps.filter((e) => e.department === o.department).reduce((t, e, _, a) => t + num(e.base_salary) / a.length, 0);
        const hireCost = avgSal * 1.2375 * (14 / 12);
        suggestions.push({
          area: 'Trabalho suplementar',
          title: `${o.department || 'Sem departamento'}: ${r1(monthly)} h extra por mês (≈ ${r1(fteEq)} pessoas)`,
          text:
            hireCost && o.v / 3 > hireCost * 0.8
              ? `O custo das horas extra (${r2(o.v / 3)} €/mês) aproxima-se de uma contratação (${r2(hireCost)} €/mês). Avalie contratar ou reorganizar turnos.`
              : 'Reveja a distribuição do trabalho e as escalas; considere contratação temporária nos picos.',
          impact: r2(o.v / 3),
        });
      }
    }
    const peaks = vac.filter((v) => v.n / (heads.get(v.department ?? '') || 1) > 0.34);
    const seen = new Set<string>();
    for (const p of peaks) {
      const k = `${p.department}:${iso(p.dd).slice(0, 7)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      suggestions.push({
        area: 'Férias',
        title: `${p.department || 'Sem departamento'}: ${p.n} de ${heads.get(p.department ?? '') ?? 0} pessoas de férias a ${iso(p.dd)}`,
        text: 'Mais de um terço da equipa ausente: confirme a cobertura ou reparta as férias.',
      });
    }
    for (const p of pos) {
      for (const e of emps.filter((x) => x.job_title === p.name)) {
        if (p.mx && num(e.base_salary) > p.mx)
          suggestions.push({
            area: 'Remunerações',
            title: `${e.name}: acima da banda de ${p.name}`,
            text: `Vencimento ${num(e.base_salary)} € > máximo ${p.mx} €. Reveja a banda ou a função (eventual promoção).`,
          });
        if (p.mn && num(e.base_salary) > 0 && num(e.base_salary) < p.mn)
          suggestions.push({
            area: 'Remunerações',
            title: `${e.name}: abaixo da banda de ${p.name}`,
            text: `Vencimento ${num(e.base_salary)} € < mínimo ${p.mn} €. Risco de saída e de desigualdade salarial.`,
            impact: r2(p.mn - num(e.base_salary)),
          });
      }
      const req = ((p.competencies as any[]) ?? []).filter((c) => c.level > 0);
      if (!req.length) continue;
    }
    const low = gaps.filter((g) => g.level > 0 && g.level <= 2);
    const byComp = new Map<string, number>();
    for (const g of low) byComp.set(g.comp, (byComp.get(g.comp) ?? 0) + 1);
    for (const [c, n] of [...byComp].sort((a, b) => b[1] - a[1]).slice(0, 5))
      suggestions.push({ area: 'Formação', title: `${c}: ${n} pessoa(s) com nível ≤ 2`, text: 'Inclua uma ação de formação no plano para esta competência.' });
    const balances = await this.wf.balances(companyId, year);
    const highBal = balances.filter((b) => b.balance > 12);
    if (highBal.length && Number(today.slice(5, 7)) >= 6)
      suggestions.push({
        area: 'Férias',
        title: `${highBal.length} pessoa(s) com mais de 12 dias por marcar`,
        text: 'Planeie já as férias para evitar acumulação e ausências em simultâneo no fim do ano.',
      });
    return { suggestions };
  }

  /** Simulação de cenários: aumentos, contratações, saídas e trabalho suplementar */
  async simulate(
    companyId: string,
    b: {
      raisePct?: number;
      raiseFromMonth?: number;
      hires?: Array<{ salary: number; count: number; month: number }>;
      exits?: number;
      overtimeChangePct?: number;
      minimumWage?: number;
    },
  ) {
    const emps = await this.active(companyId);
    const tsu = 0.2375;
    const annual = (salary: number, months = 12) => salary * (1 + tsu) * (months * (14 / 12));
    const baseline = emps.reduce((t, e) => t + annual(num(e.base_salary)), 0);
    const raise = Math.max(-50, Math.min(100, Number(b.raisePct) || 0)) / 100;
    const fromM = Math.max(1, Math.min(12, Number(b.raiseFromMonth) || 1));
    const raiseCost = emps.reduce((t, e) => t + annual(num(e.base_salary) * raise, 13 - fromM), 0);
    const minWage = Number(b.minimumWage) || 0;
    const minCost = minWage ? emps.reduce((t, e) => t + (num(e.base_salary) < minWage && num(e.weekly_hours) >= 40 ? annual(minWage - num(e.base_salary)) : 0), 0) : 0;
    const hires = (b.hires ?? [])
      .slice(0, 20)
      .reduce((t, h) => t + annual(Math.max(0, Number(h.salary) || 0), 13 - Math.max(1, Math.min(12, Number(h.month) || 1))) * Math.max(0, Math.min(500, Number(h.count) || 0)), 0);
    const avg = emps.length ? baseline / emps.length : 0;
    const exits = -Math.max(0, Math.min(emps.length, Number(b.exits) || 0)) * avg * 0.5;
    const [ot] = await this.core.rows<Row>(
      sql`select coalesce(sum(amount), 0)::float v from hr_overtime where company_id = ${companyId} and status <> 'REJEITADO' and date >= current_date - 365`,
    );
    const otDelta = num(ot?.v) * ((Number(b.overtimeChangePct) || 0) / 100) * (1 + tsu);
    const scenario = baseline + raiseCost + minCost + hires + exits + otDelta;
    return {
      baseline: r2(baseline),
      scenario: r2(scenario),
      delta: r2(scenario - baseline),
      deltaPct: pct(scenario - baseline, baseline || 1),
      parts: [
        { label: 'Aumentos', value: r2(raiseCost) },
        { label: 'Salário mínimo', value: r2(minCost) },
        { label: 'Contratações', value: r2(hires) },
        { label: 'Saídas (meio ano)', value: r2(exits) },
        { label: 'Trabalho suplementar', value: r2(otDelta) },
      ],
      headcount: emps.length + (b.hires ?? []).reduce((t, h) => t + (Number(h.count) || 0), 0) - (Number(b.exits) || 0),
    };
  }

  /** Assistente de RH: responde a perguntas frequentes com os dados da empresa */
  async ask(companyId: string, question: string) {
    const q = norm(question).trim();
    if (!q) throw bad('Escreva uma pergunta');
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const emps = await this.active(companyId);
    const named = emps.filter((e) =>
      norm(e.name)
        .split(' ')
        .some((w) => w.length > 2 && q.split(/\s+/).includes(w)),
    );
    const has = (...w: string[]) => w.some((x) => q.includes(x));
    const table = (cols: string[], rows: unknown[][]) => ({ cols, rows });

    if (has('ferias', 'ausente', 'ausencia', 'falt') && has('hoje', 'agora', 'quem')) {
      const t = await this.tower(companyId);
      return {
        answer: t.absentToday.length ? `Hoje estão ausentes ${t.absentToday.length} pessoa(s).` : 'Hoje não há ninguém ausente.',
        table: table(
          ['Colaborador', 'Departamento', 'Motivo', 'Até'],
          t.absentToday.map((a: Row) => [a.name, a.department, ABSENCE_TYPES[a.type as keyof typeof ABSENCE_TYPES] ?? a.type, iso(a.endDate)]),
        ),
        link: '/rh/ferias/mapa',
      };
    }
    if (has('saldo', 'dias de ferias', 'quantos dias')) {
      const bal = await this.wf.balances(companyId, year);
      const rows = named.length ? bal.filter((b) => named.some((n) => n.id === b.employeeId)) : bal;
      return {
        answer: named.length
          ? `${rows.map((r) => `${r.name}: ${r.balance} dias por marcar (direito ${r.entitled}, gozados ${r.taken}, marcados ${r.planned})`).join('; ')}.`
          : `Saldos de férias de ${year}:`,
        table: table(
          ['Colaborador', 'Direito', 'Gozados', 'Marcados', 'Saldo'],
          rows.map((r) => [r.name, r.entitled, r.taken, r.planned, r.balance]),
        ),
        link: '/rh/ferias/saldos',
      };
    }
    if (has('aniversari')) {
      const t = await this.tower(companyId);
      return {
        answer: t.birthdays.length ? `Este mês fazem anos ${t.birthdays.length} pessoa(s).` : 'Ninguém faz anos este mês (ou faltam as datas de nascimento).',
        table: table(
          ['Colaborador', 'Dia'],
          t.birthdays.map((b: Row) => [b.name, b.day]),
        ),
      };
    }
    if (has('contrato') && has('termin', 'acab', 'caduc', 'renov', 'fim')) {
      const rows = emps
        .filter((e) => e.contract_end_date && iso(e.contract_end_date) >= today && iso(e.contract_end_date) <= addDays(today, 120))
        .sort((a, b) => iso(a.contract_end_date).localeCompare(iso(b.contract_end_date)));
      return {
        answer: rows.length ? `${rows.length} contrato(s) terminam nos próximos 4 meses.` : 'Nenhum contrato termina nos próximos 4 meses.',
        table: table(
          ['Colaborador', 'Função', 'Fim'],
          rows.map((e) => [e.name, e.job_title, iso(e.contract_end_date)]),
        ),
        link: '/rh/colaboradores/contratos',
      };
    }
    if (has('custo', 'quanto custa', 'vencimento', 'salario', 'ordenado')) {
      if (named.length)
        return {
          answer:
            named
              .map(
                (e) =>
                  `${e.name}: vencimento base ${num(e.base_salary).toFixed(2)} €; custo mensal estimado para a empresa ${r2(this.monthlyCost(e)).toFixed(2)} € (com TSU, subsídios em duodécimos e refeição)`,
              )
              .join('. ') + '.',
          link: `/rh/colaboradores/360?id=${named[0].id}`,
        };
      const c = await this.costs(companyId);
      return {
        answer: `O custo mensal estimado do pessoal é ${c.monthlyEstimate.toFixed(2)} € para ${c.headcount} pessoas.`,
        table: table(
          ['Departamento', 'Pessoas', 'Custo/mês'],
          c.byDepartment.map((d) => [d.label, d.people, d.cost]),
        ),
        link: '/rh/intelligence/custos',
      };
    }
    if (has('quantos', 'efetivo', 'headcount', 'colaboradores')) {
      const t = await this.tower(companyId);
      return {
        answer: `A empresa tem ${t.headcount} colaboradores ativos (${t.fte} ETI). Entradas em ${year}: ${t.hiresYtd}; saídas: ${t.exitsYtd}.`,
        table: table(
          ['Departamento', 'Pessoas'],
          t.byDepartment.map((d: Row) => [d.label, d.value]),
        ),
        link: '/rh/organizacao/organograma',
      };
    }
    if (has('vaga', 'recrut', 'candidat')) {
      const rows = await this.core.rows<Row>(
        sql`select j.number, j.title, j.status, (select count(*) from hr_candidates c where c.job_id = j.id)::int n from hr_jobs j where j.company_id = ${companyId} and j.status in ('ABERTA','EM_CURSO') order by j.number`,
      );
      return {
        answer: rows.length ? `Há ${rows.length} vaga(s) abertas.` : 'Não há vagas abertas.',
        table: table(
          ['N.º', 'Vaga', 'Estado', 'Candidatos'],
          rows.map((r) => [r.number, r.title, r.status, r.n]),
        ),
        link: '/rh/recrutamento/vagas',
      };
    }
    if (has('extra', 'suplementar')) {
      const rows = await this.core.rows<Row>(
        sql`select e.name, sum(o.hours)::float h, sum(o.amount)::float v from hr_overtime o join employees e on e.id = o.employee_id where o.company_id = ${companyId} and o.status <> 'REJEITADO' and o.date >= ${`${year}-01-01`} group by 1 order by 2 desc`,
      );
      return {
        answer: `Trabalho suplementar em ${year}: ${r1(rows.reduce((t, r) => t + r.h, 0))} horas.`,
        table: table(
          ['Colaborador', 'Horas', 'Valor'],
          rows.map((r) => [r.name, r1(r.h), r2(r.v)]),
        ),
        link: '/rh/tempos/horas-extra',
      };
    }
    if (has('formacao', 'formaca')) {
      const t = await this.tower(companyId);
      return { answer: `Formação concluída em ${year}: ${t.training.hours} horas de ${t.training.target} exigidas (${t.headcount} × 40 h).`, link: '/rh/formacao/plano' };
    }
    if (has('rotatividade', 'turnover', 'saidas', 'saiu')) {
      const r = await this.retention(companyId);
      return {
        answer: `Nos últimos 12 meses saíram ${r.exits} pessoa(s) (rotatividade ${r.turnover ?? 0}%, voluntária ${r.voluntaryTurnover ?? 0}%).`,
        table: table(
          ['Colaborador', 'Saída', 'Motivo'],
          r.exitList.map((x) => [x.name, x.date, x.reason]),
        ),
        link: '/rh/intelligence/retencao',
      };
    }
    if (has('risco', 'sair', 'saida')) {
      const r = await this.attritionRisk(companyId);
      return {
        answer: 'Colaboradores com maior risco de saída:',
        table: table(
          ['Colaborador', 'Risco', 'Motivos'],
          r.slice(0, 10).map((x) => [x.name, `${x.score}%`, x.reasons.join('; ')]),
        ),
        link: '/rh/ia/previsoes',
      };
    }
    if (has('absentismo', 'baixa')) {
      const a = await this.absenteeism(companyId);
      return {
        answer: `Absentismo: ${a.current}% este mês; média de 12 meses ${a.average}%.`,
        table: table(
          ['Motivo', 'Dias'],
          a.byType.map((x) => [x.label, x.value]),
        ),
        link: '/rh/intelligence/absentismo',
      };
    }
    if (has('documento', 'caduc', 'valid')) {
      const al = (await this.alerts(companyId)).filter((x) => ['Documentos', 'Certificações'].includes(x.area));
      return {
        answer: al.length ? `${al.length} documento(s)/certificação(ões) a caducar ou caducados.` : 'Não há documentos a caducar.',
        table: table(
          ['Aviso'],
          al.map((x) => [x.title]),
        ),
        link: '/rh/colaboradores/documentos',
      };
    }
    if (named.length) {
      const e = named[0];
      return {
        answer: `${e.name} — ${e.job_title || 'sem função'} em ${e.department || 'sem departamento'}, admitido(a) a ${iso(e.hire_date)}.`,
        link: `/rh/colaboradores/360?id=${e.id}`,
      };
    }
    return {
      answer: 'Não percebi a pergunta. Experimente, por exemplo:',
      suggestions: [
        'Quem está de férias hoje?',
        'Saldo de férias da Ana',
        'Que contratos terminam?',
        'Quanto custa o pessoal?',
        'Quem faz anos este mês?',
        'Quem tem risco de saída?',
        'Horas extra este ano',
        'Vagas abertas',
      ],
    };
  }

  // ───────────── compliance ─────────────

  legislation() {
    return LEGISLATION;
  }

  /** Calendário de obrigações legais do ano (com o que já foi marcado como cumprido) */
  async obligations(companyId: string, year: number) {
    const done = new Map(
      (await this.core.rows<Row>(sql`select key, done_at from hr_obligations_done where company_id = ${companyId} and key like ${`%:${year}%`}`)).map((r) => [r.key, r.done_at]),
    );
    const list: Array<{ key: string; date: string; title: string; entity: string; text: string }> = [];
    for (let m = 1; m <= 12; m++) {
      const p = `${year}-${String(m).padStart(2, '0')}`;
      const next = addMonths(`${p}-01`, 1);
      list.push({
        key: `DMR:${p}`,
        date: `${next.slice(0, 7)}-10`,
        title: `Declaração Mensal de Remunerações (AT) — ${mlabel(p)}`,
        entity: 'AT',
        text: 'Rendimentos, retenções de IRS e contribuições do mês.',
      });
      list.push({
        key: `DRSS:${p}`,
        date: `${next.slice(0, 7)}-10`,
        title: `Declaração de remunerações (Segurança Social) — ${mlabel(p)}`,
        entity: 'Segurança Social',
        text: 'Remunerações e tempos de trabalho do mês.',
      });
      list.push({
        key: `TSU:${p}`,
        date: `${next.slice(0, 7)}-20`,
        title: `Pagamento das contribuições (TSU) — ${mlabel(p)}`,
        entity: 'Segurança Social',
        text: 'Entre os dias 10 e 20 do mês seguinte.',
      });
      list.push({
        key: `IRS:${p}`,
        date: `${next.slice(0, 7)}-20`,
        title: `Entrega das retenções de IRS — ${mlabel(p)}`,
        entity: 'AT',
        text: 'Guia de retenções na fonte, até ao dia 20 do mês seguinte.',
      });
    }
    list.push({
      key: `DRT:${year}`,
      date: `${year}-01-20`,
      title: `Declaração de rendimentos aos trabalhadores (ano ${year - 1})`,
      entity: 'Trabalhadores',
      text: 'Rendimentos, retenções e contribuições do ano anterior (art. 119.º CIRS).',
    });
    list.push({ key: `RU:${year}`, date: `${year}-04-15`, title: `Relatório Único (ano ${year - 1})`, entity: 'GEP / ACT', text: 'Entregue entre 16 de março e 15 de abril.' });
    list.push({
      key: `MF:${year}`,
      date: `${year}-04-15`,
      title: 'Mapa de férias elaborado e afixado',
      entity: 'Interno',
      text: 'Até 15 de abril, afixado até 31 de outubro (art. 241.º CT).',
    });
    list.push({ key: `SN:${year}`, date: `${year}-12-15`, title: 'Pagamento do subsídio de Natal', entity: 'Trabalhadores', text: 'Até 15 de dezembro (art. 263.º CT).' });
    list.push({
      key: `FC:${year}`,
      date: `${year}-12-31`,
      title: 'Formação contínua (40 horas por trabalhador)',
      entity: 'Interno',
      text: 'Verificar as horas dadas; as não dadas passam a crédito (art. 131.º CT).',
    });
    list.push({
      key: `SAT:${year}`,
      date: `${year}-12-31`,
      title: 'Renovação do seguro de acidentes de trabalho',
      entity: 'Seguradora',
      text: 'Confirmar as retribuições declaradas à seguradora.',
    });
    list.push({
      key: `SST:${year}`,
      date: `${year}-12-31`,
      title: 'Relatório anual de segurança e saúde no trabalho',
      entity: 'Interno',
      text: 'Incluído no Relatório Único (Anexo D).',
    });
    const today = todayIso();
    return list
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((o) => ({
        ...o,
        done: done.has(o.key),
        doneAt: done.get(o.key) ?? null,
        status: done.has(o.key) ? 'FEITO' : o.date < today ? 'ATRASO' : o.date <= addDays(today, 15) ? 'BREVE' : 'FUTURO',
      }));
  }

  async setObligation(ctx: CompanyContext, user: AuthUser, key: string, done: boolean) {
    if (!/^[A-Z]{2,5}:\d{4}(-\d{2})?$/.test(key ?? '')) throw bad('Obrigação inválida');
    await this.core.rows(
      done
        ? sql`insert into hr_obligations_done (company_id, key, user_id) values (${ctx.companyId}, ${key}, ${user.id}) on conflict do nothing`
        : sql`delete from hr_obligations_done where company_id = ${ctx.companyId} and key = ${key}`,
    );
    await this.core.log(ctx, user, done ? 'done' : 'undone', 'obligation', ctx.companyId, { key });
    return { ok: true };
  }

  async audit(companyId: string, q: { from?: string; to?: string; entity?: string }) {
    const rows = await this.core.rows<Row>(
      sql`select a.created_at, a.action, a.entity, a.entity_id, a.data, u.name user_name from audit_logs a left join users u on u.id = a.user_id
          where a.company_id = ${companyId} and (a.entity like 'rh.%' or a.entity in ('employee', 'payroll', 'payroll_run', 'absence'))
          ${q.from ? sql`and a.created_at >= ${q.from}` : sql``} ${q.to ? sql`and a.created_at < ${addDays(q.to, 1)}` : sql``}
          ${q.entity ? sql`and a.entity = ${q.entity}` : sql``}
          order by a.created_at desc limit 1000`,
    );
    return rows.map(camelRow);
  }

  // ───────────── regras ─────────────

  async getSettings(companyId: string) {
    return { ...(await this.core.settings(companyId)), defaults: { rules: DEFAULT_RULES, automations: DEFAULT_AUTOMATIONS } };
  }

  async saveSettings(ctx: CompanyContext, user: AuthUser, b: { rules?: Record<string, unknown>; automations?: Record<string, unknown>; reset?: boolean }) {
    if (b.reset) {
      await this.core.db.delete(hrPeopleSettings).where(eq(hrPeopleSettings.companyId, ctx.companyId));
      await this.core.log(ctx, user, 'reset', 'settings', ctx.companyId);
      return this.getSettings(ctx.companyId);
    }
    const cur = await this.core.settings(ctx.companyId);
    const rules: Record<string, unknown> = { ...cur.rules };
    for (const [k, v] of Object.entries(b.rules ?? {})) {
      const d = (DEFAULT_RULES as Record<string, unknown>)[k];
      if (d === undefined) continue;
      if (typeof d === 'number') {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 100000) throw bad(`Valor inválido: ${k}`);
        rules[k] = n;
      } else if (typeof d === 'string') {
        if (typeof v !== 'string' || v.length > 20) throw bad(`Valor inválido: ${k}`);
        rules[k] = v;
      } else if (Array.isArray(d)) {
        if (!Array.isArray(v) || v.length > 60 || JSON.stringify(v).length > 20000) throw bad(`Lista inválida: ${k}`);
        rules[k] = v;
      }
    }
    const automations: Record<string, unknown> = { ...cur.automations };
    for (const [k, v] of Object.entries(b.automations ?? {})) if (k in DEFAULT_AUTOMATIONS) automations[k] = v === true;
    await this.core.db
      .insert(hrPeopleSettings)
      .values({ companyId: ctx.companyId, rules, automations })
      .onConflictDoUpdate({ target: hrPeopleSettings.companyId, set: { rules, automations, updatedAt: new Date() } });
    await this.core.log(ctx, user, 'update', 'settings', ctx.companyId);
    return this.getSettings(ctx.companyId);
  }
}

@Controller('hr/intel')
export class PeopleIntelController {
  constructor(private readonly svc: PeopleIntelService) {}

  @Get('tower') tower(@Company() c: CompanyContext) {
    return this.svc.tower(c.companyId);
  }
  @Get('kpis') kpis(@Company() c: CompanyContext) {
    return this.svc.kpis(c.companyId);
  }
  @Get('alerts') alerts(@Company() c: CompanyContext) {
    return this.svc.alerts(c.companyId);
  }
  @Get('costs') costs(@Company() c: CompanyContext) {
    return this.svc.costs(c.companyId);
  }
  @Get('productivity') productivity(@Company() c: CompanyContext) {
    return this.svc.productivity(c.companyId);
  }
  @Get('absenteeism') absenteeism(@Company() c: CompanyContext) {
    return this.svc.absenteeism(c.companyId);
  }
  @Get('retention') retention(@Company() c: CompanyContext) {
    return this.svc.retention(c.companyId);
  }
  @Get('planning') planning(@Company() c: CompanyContext) {
    return this.svc.planning(c.companyId);
  }
  @Get('budget') budget(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.budget(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Get('risk') risk(@Company() c: CompanyContext) {
    return this.svc.attritionRisk(c.companyId);
  }
  @Get('forecasts') forecasts(@Company() c: CompanyContext) {
    return this.svc.forecasts(c.companyId);
  }
  @Get('optimization') optimization(@Company() c: CompanyContext) {
    return this.svc.optimization(c.companyId);
  }
  @Post('simulate') simulate(@Company() c: CompanyContext, @Body() b: any) {
    return this.svc.simulate(c.companyId, b ?? {});
  }
  @Post('ask') ask(@Company() c: CompanyContext, @Body() b: { question?: string }) {
    return this.svc.ask(c.companyId, String(b?.question ?? '').slice(0, 500));
  }
  @Get('legislation') legislation() {
    return this.svc.legislation();
  }
  @Get('obligations') obligations(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.obligations(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Roles('MANAGER') @Post('obligations') setObligation(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: { key: string; done?: boolean }) {
    return this.svc.setObligation(c, u, String(b?.key ?? ''), b?.done !== false);
  }
  @Roles('MANAGER') @Get('audit') audit(@Company() c: CompanyContext, @Query() q: Record<string, string>) {
    return this.svc.audit(c.companyId, q);
  }
  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.svc.getSettings(c.companyId);
  }
  @Roles('ADMIN') @Put('settings') save(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: any) {
    return this.svc.saveSettings(c, u, b ?? {});
  }
}
