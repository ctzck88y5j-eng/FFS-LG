import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import type { Tx } from '../../database/database.module';
import { ABSENCE_TYPES } from '../hr/payroll-calc';
import { camelRow, CONTRACT_KINDS, hm2min, num, PeopleCore, type Row, r2, snake } from './core';

type FType = 'str' | 'text' | 'int' | 'num' | 'date' | 'bool' | 'uuid' | 'json' | 'ts' | 'time' | 'period';
type F = { t: FType; max?: number; req?: boolean; in?: string[]; min?: number; maxv?: number; ref?: string; def?: unknown };
type Entity = {
  table: string;
  fields: Record<string, F>;
  /** colunas só de leitura incluídas na lista */
  ro?: string[];
  order: string;
  /** colunas extra (SQL) e joins para mostrar nomes */
  sel?: string;
  join?: string;
  /** filtros permitidos (?campo=) além de employeeId/status/kind/year/from/to/q */
  dateField?: string;
  search?: string[];
  numbered?: boolean;
  /** só leitura pela API genérica (alterações por ações próprias) */
  readOnly?: boolean;
};

const S = (max: number, extra: Partial<F> = {}): F => ({ t: 'str', max, ...extra });
const E = (vals: string[], def?: string): F => ({ t: 'str', max: 20, in: vals, def });
const EMP: F = { t: 'uuid', ref: 'employees', req: true };
const EMP_OPT: F = { t: 'uuid', ref: 'employees' };
const EMPJ = `left join employees e on e.id = t.employee_id`;
const EMPS = `, e.name "employeeName", e.active "employeeActive", e.number "employeeNumber", e.department "employeeDepartment", e.job_title "employeeJobTitle"`;

export const ENTITIES: Record<string, Entity> = {
  costCenters: {
    table: 'hr_cost_centers',
    fields: { code: S(20, { req: true }), name: S(100, { req: true }), budget: { t: 'num' }, active: { t: 'bool', def: true } },
    order: 't.code',
    sel: `, (select count(*) from employees x where x.cost_center_id = t.id and x.active and x.termination_date is null)::int "headcount"`,
    search: ['code', 'name'],
  },
  departments: {
    table: 'hr_departments',
    fields: {
      code: S(20),
      name: S(100, { req: true }),
      parentId: { t: 'uuid', ref: 'hr_departments' },
      managerId: { t: 'uuid', ref: 'employees' },
      costCenterId: { t: 'uuid', ref: 'hr_cost_centers' },
      color: S(7),
      active: { t: 'bool', def: true },
    },
    order: 't.name',
    sel: `, m.name "managerName", p.name "parentName", cc.code "costCenterCode", cc.name "costCenterName",
      (select count(*) from employees x where x.company_id = t.company_id and x.department = t.name and x.active and (x.termination_date is null or x.termination_date >= current_date))::int "headcount"`,
    join: `left join employees m on m.id = t.manager_id left join hr_departments p on p.id = t.parent_id left join hr_cost_centers cc on cc.id = t.cost_center_id`,
    search: ['name', 'code'],
  },
  positions: {
    table: 'hr_positions',
    fields: {
      name: S(100, { req: true }),
      department: S(100),
      level: { t: 'int', min: 1, maxv: 10, def: 1 },
      grade: S(20),
      minSalary: { t: 'num' },
      maxSalary: { t: 'num' },
      headcount: { t: 'int', min: 0, maxv: 9999, def: 1 },
      nextPositionId: { t: 'uuid', ref: 'hr_positions' },
      keyRole: { t: 'bool' },
      description: { t: 'text' },
      competencies: { t: 'json', def: [] },
      active: { t: 'bool', def: true },
    },
    order: 't.department, t.level desc, t.name',
    sel: `, n.name "nextPositionName",
      (select count(*) from employees x where x.company_id = t.company_id and x.job_title = t.name and x.active and (x.termination_date is null or x.termination_date >= current_date))::int "actual",
      (select coalesce(avg(x.base_salary), 0)::float from employees x where x.company_id = t.company_id and x.job_title = t.name and x.active and x.termination_date is null) "avgSalary"`,
    join: `left join hr_positions n on n.id = t.next_position_id`,
    search: ['name', 'department'],
  },
  contracts: {
    table: 'hr_contracts',
    fields: {
      employeeId: EMP,
      kind: E(Object.keys(CONTRACT_KINDS), 'SEM_TERMO'),
      startDate: { t: 'date', req: true },
      endDate: { t: 'date' },
      trialDays: { t: 'int', min: 0, maxv: 365 },
      jobTitle: S(100),
      department: S(100),
      baseSalary: { t: 'num' },
      weeklyHours: { t: 'num', def: '40' },
      renewals: { t: 'int', min: 0, maxv: 10 },
      status: E(['ATIVO', 'TERMINADO'], 'ATIVO'),
      reason: S(200),
      notes: { t: 'text' },
    },
    ro: ['file_name', 'file_size'],
    order: 't.start_date desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'start_date',
  },
  documents: {
    table: 'hr_documents',
    fields: {
      employeeId: EMP,
      kind: S(20, { req: true }),
      name: S(200, { req: true }),
      issued: { t: 'date' },
      expires: { t: 'date' },
      notes: { t: 'text' },
    },
    ro: ['file_name', 'mime', 'size', 'created_at'],
    order: 't.created_at desc',
    sel: EMPS,
    join: EMPJ,
    search: ['name'],
  },
  jobs: {
    table: 'hr_jobs',
    numbered: true,
    fields: {
      title: S(150, { req: true }),
      department: S(100),
      positionId: { t: 'uuid', ref: 'hr_positions' },
      openings: { t: 'int', min: 1, maxv: 999, def: 1 },
      status: E(['ABERTA', 'EM_CURSO', 'PREENCHIDA', 'SUSPENSA', 'CANCELADA'], 'ABERTA'),
      openedAt: { t: 'date', req: true },
      targetDate: { t: 'date' },
      contractType: S(20),
      location: S(100),
      salaryMin: { t: 'num' },
      salaryMax: { t: 'num' },
      channels: S(300),
      description: { t: 'text' },
    },
    ro: ['number', 'created_at'],
    order: 't.number desc',
    sel: `, (select count(*) from hr_candidates c where c.job_id = t.id)::int "candidates",
      (select count(*) from hr_candidates c where c.job_id = t.id and c.stage = 'CONTRATADO')::int "hired",
      (select count(*) from hr_candidates c where c.job_id = t.id and c.stage in ('ENTREVISTA','PROPOSTA'))::int "inProcess"`,
    search: ['title', 'department'],
    dateField: 'opened_at',
  },
  candidates: {
    table: 'hr_candidates',
    fields: {
      jobId: { t: 'uuid', ref: 'hr_jobs' },
      name: S(150, { req: true }),
      email: S(200),
      phone: S(50),
      city: S(100),
      source: S(30),
      stage: E(['NOVO', 'TRIAGEM', 'ENTREVISTA', 'PROPOSTA', 'CONTRATADO', 'REJEITADO', 'DESISTIU'], 'NOVO'),
      rating: { t: 'int', min: 0, maxv: 5 },
      expectedSalary: { t: 'num' },
      availableFrom: { t: 'date' },
      notes: { t: 'text' },
    },
    ro: ['employee_id', 'cv_name', 'created_at', 'updated_at'],
    order: 't.updated_at desc',
    sel: `, j.title "jobTitle", j.number "jobNumber", (t.cv is not null) "hasCv",
      (select count(*) from hr_interviews i where i.candidate_id = t.id)::int "interviews",
      (select avg(nullif(i.score, 0))::float from hr_interviews i where i.candidate_id = t.id) "interviewScore"`,
    join: `left join hr_jobs j on j.id = t.job_id`,
    search: ['name', 'email', 'city'],
  },
  interviews: {
    table: 'hr_interviews',
    fields: {
      candidateId: { t: 'uuid', ref: 'hr_candidates', req: true },
      at: { t: 'ts', req: true },
      kind: E(['TELEFONE', 'PRESENCIAL', 'VIDEO', 'TECNICA', 'FINAL'], 'PRESENCIAL'),
      interviewer: S(100),
      score: { t: 'int', min: 0, maxv: 5 },
      status: E(['AGENDADA', 'REALIZADA', 'CANCELADA'], 'AGENDADA'),
      notes: { t: 'text' },
    },
    order: 't.at desc',
    sel: `, c.name "candidateName", c.stage "candidateStage", j.title "jobTitle"`,
    join: `join hr_candidates c on c.id = t.candidate_id left join hr_jobs j on j.id = c.job_id`,
    dateField: 'at',
  },
  tasks: {
    table: 'hr_tasks',
    fields: {
      employeeId: EMP,
      kind: E(['ONBOARDING', 'OFFBOARDING'], 'ONBOARDING'),
      seq: { t: 'int', min: 0, maxv: 999 },
      title: S(200, { req: true }),
      owner: S(100),
      dueDate: { t: 'date' },
      doneAt: { t: 'ts' },
    },
    order: 'e.name, t.seq, t.due_date',
    sel: EMPS + `, e.hire_date "hireDate", e.termination_date "terminationDate"`,
    join: EMPJ,
  },
  shifts: {
    table: 'hr_shifts',
    fields: {
      code: S(10, { req: true }),
      name: S(100, { req: true }),
      startTime: { t: 'time', req: true },
      endTime: { t: 'time', req: true },
      breakMin: { t: 'int', min: 0, maxv: 240, def: 60 },
      color: S(7),
      active: { t: 'bool', def: true },
    },
    order: 't.start_time, t.code',
  },
  attendance: {
    table: 'hr_attendance',
    fields: {
      employeeId: EMP,
      date: { t: 'date', req: true },
      clockIn: { t: 'time' },
      clockOut: { t: 'time' },
      breakMin: { t: 'int', min: 0, maxv: 600 },
      source: E(['MANUAL', 'PONTO', 'APP'], 'MANUAL'),
      notes: S(300),
    },
    ro: ['worked_min', 'expected_min', 'late_min', 'status'],
    order: 't.date desc, e.name',
    sel: EMPS,
    join: EMPJ,
    dateField: 'date',
  },
  overtime: {
    table: 'hr_overtime',
    fields: {
      employeeId: EMP,
      date: { t: 'date', req: true },
      hours: { t: 'num', req: true },
      kind: E(['DIA_UTIL', 'DESCANSO', 'FERIADO'], 'DIA_UTIL'),
      reason: S(300),
      status: E(['PEDIDO', 'APROVADO', 'REJEITADO', 'PROCESSADO'], 'PEDIDO'),
    },
    ro: ['amount', 'payroll_run_id', 'created_at'],
    order: 't.date desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'date',
  },
  leaveRequests: {
    table: 'hr_leave_requests',
    fields: {
      employeeId: EMP,
      type: E(Object.keys(ABSENCE_TYPES), 'FERIAS'),
      startDate: { t: 'date', req: true },
      endDate: { t: 'date', req: true },
      notes: { t: 'text' },
    },
    ro: ['days', 'status', 'decision_notes', 'decided_at', 'absence_id', 'created_at'],
    order: 't.created_at desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'start_date',
  },
  bonuses: {
    table: 'hr_bonuses',
    fields: {
      employeeId: EMP,
      period: { t: 'period', req: true },
      kind: E(['DESEMPENHO', 'OBJETIVOS', 'ASSIDUIDADE', 'PRODUTIVIDADE', 'GRATIFICACAO', 'BALANCO', 'OUTRO'], 'DESEMPENHO'),
      description: S(100),
      amount: { t: 'num', req: true },
      irs: { t: 'bool', def: true },
      ss: { t: 'bool', def: true },
      status: E(['PROPOSTO', 'APROVADO', 'REJEITADO'], 'PROPOSTO'),
    },
    ro: ['payroll_run_id', 'created_at'],
    order: 't.period desc, e.name',
    sel: EMPS,
    join: EMPJ,
  },
  benefits: {
    table: 'hr_benefits',
    fields: {
      employeeId: EMP,
      kind: E(['SEGURO_SAUDE', 'SEGURO_VIDA', 'TELEMOVEL', 'VIATURA', 'COMBUSTIVEL', 'CRECHE', 'EDUCACAO', 'PPR', 'GINASIO', 'FORMACAO', 'TELETRABALHO', 'OUTRO'], 'SEGURO_SAUDE'),
      description: S(150),
      provider: S(100),
      monthlyCost: { t: 'num' },
      employeeShare: { t: 'num' },
      taxable: { t: 'bool' },
      startDate: { t: 'date', req: true },
      endDate: { t: 'date' },
      notes: { t: 'text' },
    },
    order: 'e.name, t.kind',
    sel: EMPS,
    join: EMPJ,
  },
  salaryChanges: {
    table: 'hr_salary_changes',
    readOnly: true,
    fields: { employeeId: EMP },
    ro: ['date', 'old_salary', 'new_salary', 'reason', 'notes', 'created_at'],
    order: 't.date desc, t.created_at desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'date',
  },
  goals: {
    table: 'hr_goals',
    fields: {
      employeeId: EMP_OPT,
      department: S(100),
      year: { t: 'int', min: 2000, maxv: 2100, req: true },
      title: S(200, { req: true }),
      metric: S(100),
      target: { t: 'num' },
      actual: { t: 'num' },
      weight: { t: 'int', min: 0, maxv: 100 },
      dueDate: { t: 'date' },
      status: E(['ABERTO', 'CUMPRIDO', 'PARCIAL', 'FALHADO'], 'ABERTO'),
      notes: { t: 'text' },
    },
    order: 't.year desc, e.name nulls first, t.title',
    sel: EMPS,
    join: EMPJ,
  },
  reviews: {
    table: 'hr_reviews',
    fields: {
      employeeId: EMP,
      year: { t: 'int', min: 2000, maxv: 2100, req: true },
      period: S(20),
      reviewer: S(100),
      scores: { t: 'json', def: {} },
      performance: { t: 'int', min: 1, maxv: 3, def: 2 },
      potential: { t: 'int', min: 1, maxv: 3, def: 2 },
      strengths: { t: 'text' },
      improvements: { t: 'text' },
      status: E(['RASCUNHO', 'CONCLUIDA'], 'RASCUNHO'),
    },
    ro: ['overall', 'created_at'],
    order: 't.year desc, e.name',
    sel: EMPS,
    join: EMPJ,
  },
  succession: {
    table: 'hr_succession',
    fields: {
      positionId: { t: 'uuid', ref: 'hr_positions' },
      holderId: { t: 'uuid', ref: 'employees' },
      successorId: { t: 'uuid', ref: 'employees', req: true },
      readiness: E(['PRONTO', '1_2_ANOS', '3_ANOS'], '1_2_ANOS'),
      risk: E(['BAIXO', 'MEDIO', 'ALTO'], 'MEDIO'),
      notes: { t: 'text' },
    },
    order: 'p.name, t.readiness',
    sel: `, p.name "positionName", h.name "holderName", s.name "successorName", s.job_title "successorJobTitle"`,
    join: `left join hr_positions p on p.id = t.position_id left join employees h on h.id = t.holder_id left join employees s on s.id = t.successor_id`,
  },
  competencies: {
    table: 'hr_competencies',
    fields: {
      name: S(100, { req: true }),
      category: E(['TECNICA', 'COMPORTAMENTAL', 'LIDERANCA', 'IDIOMA', 'DIGITAL', 'SEGURANCA'], 'TECNICA'),
      description: { t: 'text' },
      active: { t: 'bool', def: true },
    },
    order: 't.category, t.name',
    sel: `, (select count(*) from hr_employee_competencies x where x.competency_id = t.id and x.level > 0)::int "people",
      (select avg(x.level)::float from hr_employee_competencies x where x.competency_id = t.id and x.level > 0) "avgLevel"`,
    search: ['name'],
  },
  trainings: {
    table: 'hr_trainings',
    fields: {
      title: S(200, { req: true }),
      area: S(60),
      provider: S(100),
      kind: E(['INTERNA', 'EXTERNA', 'ELEARNING'], 'INTERNA'),
      hours: { t: 'num' },
      cost: { t: 'num' },
      startDate: { t: 'date' },
      endDate: { t: 'date' },
      status: E(['PLANEADA', 'EM_CURSO', 'CONCLUIDA', 'CANCELADA'], 'PLANEADA'),
      mandatory: { t: 'bool' },
      competencyId: { t: 'uuid', ref: 'hr_competencies' },
      notes: { t: 'text' },
    },
    order: 't.start_date desc nulls last',
    sel: `, c.name "competencyName", (select count(*) from hr_training_attendees a where a.training_id = t.id)::int "attendees",
      (select count(*) from hr_training_attendees a where a.training_id = t.id and a.status = 'CONCLUIU')::int "completed"`,
    join: `left join hr_competencies c on c.id = t.competency_id`,
    dateField: 'start_date',
    search: ['title', 'area', 'provider'],
  },
  attendees: {
    table: 'hr_training_attendees',
    fields: {
      trainingId: { t: 'uuid', ref: 'hr_trainings', req: true },
      employeeId: EMP,
      status: E(['INSCRITO', 'CONCLUIU', 'FALTOU'], 'INSCRITO'),
      hours: { t: 'num' },
      score: { t: 'num' },
      certificate: { t: 'bool' },
    },
    order: 'e.name',
    sel: EMPS + `, tr.title "trainingTitle", tr.start_date "trainingDate"`,
    join: EMPJ + ` join hr_trainings tr on tr.id = t.training_id`,
  },
  certifications: {
    table: 'hr_certifications',
    fields: {
      employeeId: EMP,
      name: S(150, { req: true }),
      issuer: S(100),
      number: S(60),
      issued: { t: 'date' },
      expires: { t: 'date' },
      notes: { t: 'text' },
    },
    order: 't.expires nulls last',
    sel: EMPS,
    join: EMPJ,
    search: ['name', 'issuer'],
  },
  surveys: {
    table: 'hr_surveys',
    fields: {
      title: S(150, { req: true }),
      kind: E(['ENPS', 'CLIMA', 'PULSO'], 'CLIMA'),
      status: E(['ABERTO', 'FECHADO'], 'ABERTO'),
      openedAt: { t: 'date', req: true },
      closedAt: { t: 'date' },
      questions: { t: 'json', def: [] },
    },
    order: 't.opened_at desc',
    sel: `, (select count(*) from hr_survey_responses r where r.survey_id = t.id)::int "responses"`,
  },
  surveyResponses: {
    table: 'hr_survey_responses',
    fields: {
      surveyId: { t: 'uuid', ref: 'hr_surveys', req: true },
      department: S(100),
      enps: { t: 'int', min: 0, maxv: 10 },
      scores: { t: 'json', def: [] },
      comment: { t: 'text' },
    },
    ro: ['created_at'],
    order: 't.created_at desc',
  },
  announcements: {
    table: 'hr_announcements',
    fields: { title: S(200, { req: true }), body: { t: 'text' }, audience: S(100), pinned: { t: 'bool' }, author: S(100), expires: { t: 'date' } },
    ro: ['published_at'],
    order: 't.pinned desc, t.published_at desc',
  },
  recognitions: {
    table: 'hr_recognitions',
    fields: { employeeId: EMP, fromName: S(100), value: S(40), message: { t: 'text' }, points: { t: 'int', min: 0, maxv: 1000, def: 10 }, date: { t: 'date', req: true } },
    order: 't.date desc, t.created_at desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'date',
  },
  safety: {
    table: 'hr_safety',
    fields: {
      employeeId: EMP_OPT,
      kind: E(['ACIDENTE', 'INCIDENTE', 'EXAME_MEDICO', 'FORMACAO_SST', 'EPI', 'AVALIACAO_RISCO'], 'ACIDENTE'),
      date: { t: 'date', req: true },
      severity: E(['', 'LEVE', 'MODERADO', 'GRAVE'], ''),
      daysLost: { t: 'int', min: 0, maxv: 3650 },
      nextDate: { t: 'date' },
      status: E(['ABERTO', 'FECHADO'], 'ABERTO'),
      description: { t: 'text' },
    },
    order: 't.date desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'date',
  },
  expenses: {
    table: 'hr_expenses',
    numbered: true,
    fields: {
      employeeId: EMP,
      date: { t: 'date', req: true },
      category: E(['REFEICAO', 'ALOJAMENTO', 'TRANSPORTE', 'COMBUSTIVEL', 'PORTAGENS', 'ESTACIONAMENTO', 'KM', 'MATERIAL', 'REPRESENTACAO', 'OUTRO'], 'REFEICAO'),
      description: S(200),
      amount: { t: 'num' },
      vat: { t: 'num' },
      km: { t: 'num' },
    },
    ro: ['number', 'status', 'decision_notes', 'paid_at', 'receipt_name', 'created_at'],
    order: 't.number desc',
    sel: EMPS + `, (t.receipt is not null) "hasReceipt"`,
    join: EMPJ,
    dateField: 'date',
  },
  assets: {
    table: 'hr_assets',
    fields: {
      kind: E(['VIATURA', 'PORTATIL', 'TELEMOVEL', 'TABLET', 'CARTAO', 'FARDAMENTO', 'EPI', 'CHAVE', 'OUTRO'], 'PORTATIL'),
      description: S(150, { req: true }),
      serial: S(60),
      plate: S(20),
      vehicleId: { t: 'uuid', ref: 'vehicles' },
      value: { t: 'num' },
      employeeId: EMP_OPT,
      assignedAt: { t: 'date' },
      returnedAt: { t: 'date' },
      privateUse: { t: 'bool' },
      status: E(['DISPONIVEL', 'ATRIBUIDO', 'REPARACAO', 'ABATIDO'], 'DISPONIVEL'),
      notes: { t: 'text' },
    },
    order: 't.kind, t.description',
    sel: EMPS + `, v.plate "vehiclePlate"`,
    join: EMPJ + ` left join vehicles v on v.id = t.vehicle_id`,
    search: ['description', 'serial', 'plate'],
  },
  damages: {
    table: 'hr_damages',
    fields: {
      employeeId: EMP,
      date: { t: 'date', req: true },
      kind: E(['VIATURA', 'TELEMOVEL', 'IMPRESSORA', 'TABLET', 'PORTATIL', 'MAQUINA', 'OUTRO'], 'VIATURA'),
      assetId: { t: 'uuid', ref: 'hr_assets' },
      vehicleId: { t: 'uuid', ref: 'vehicles' },
      description: S(200, { req: true }),
      cost: { t: 'num' },
      insurance: { t: 'num' },
      fault: E(['A_APURAR', 'CULPA', 'SEM_CULPA'], 'A_APURAR'),
      status: E(['ABERTO', 'RESOLVIDO'], 'ABERTO'),
      notes: { t: 'text' },
    },
    order: 't.date desc',
    sel: EMPS + `, a.description "assetName", a.serial "assetSerial", v.plate "vehiclePlate"`,
    join: EMPJ + ` left join hr_assets a on a.id = t.asset_id left join vehicles v on v.id = t.vehicle_id`,
    search: ['description'],
    dateField: 'date',
  },
  travel: {
    table: 'hr_travel',
    numbered: true,
    fields: {
      employeeId: EMP,
      purpose: S(200),
      destination: S(150),
      international: { t: 'bool' },
      startDate: { t: 'date', req: true },
      endDate: { t: 'date', req: true },
      days: { t: 'num' },
      dailyRate: { t: 'num' },
      km: { t: 'num' },
      kmRate: { t: 'num' },
      notes: { t: 'text' },
    },
    ro: ['number', 'allowance', 'km_amount', 'status', 'payroll_run_id', 'created_at'],
    order: 't.number desc',
    sel: EMPS,
    join: EMPJ,
    dateField: 'start_date',
  },
  policies: {
    table: 'hr_policies',
    fields: {
      title: S(200, { req: true }),
      category: S(40),
      version: S(10),
      effective: { t: 'date' },
      body: { t: 'text' },
      requiresAck: { t: 'bool', def: true },
      active: { t: 'bool', def: true },
    },
    order: 't.category, t.title',
    sel: `, (select count(*) from hr_policy_acks a where a.policy_id = t.id)::int "acks"`,
  },
  budget: {
    table: 'hr_budget',
    fields: {
      year: { t: 'int', min: 2000, maxv: 2100, req: true },
      costCenterId: { t: 'uuid', ref: 'hr_cost_centers' },
      department: S(100),
      headcount: { t: 'num' },
      amount: { t: 'num' },
      notes: S(300),
    },
    order: 't.year desc, t.department',
    sel: `, cc.code "costCenterCode", cc.name "costCenterName"`,
    join: `left join hr_cost_centers cc on cc.id = t.cost_center_id`,
  },
};

/** Valida e converte um campo vindo do formulário */
function convert(name: string, f: F, v: unknown): unknown {
  if (v === undefined) return undefined;
  const empty = v === null || v === '';
  if (empty) {
    if (f.req) throw bad(`Preencha: ${name}`);
    if (f.t === 'str' || f.t === 'text' || f.t === 'time') return '';
    if (f.t === 'bool') return false;
    if (f.t === 'num' || f.t === 'int') return f.t === 'num' ? '0' : 0;
    if (f.t === 'json') return f.def ?? null;
    return null;
  }
  switch (f.t) {
    case 'str':
    case 'text': {
      const s = String(v).trim();
      if (f.max && s.length > f.max) throw bad(`${name}: máximo ${f.max} caracteres`);
      if (f.t === 'text' && s.length > 20000) throw bad(`${name}: texto demasiado longo`);
      if (f.in && !f.in.includes(s)) throw bad(`${name}: valor inválido`);
      return s;
    }
    case 'int': {
      const n = Number(v);
      if (!Number.isInteger(n)) throw bad(`${name}: número inteiro inválido`);
      if (f.min != null && n < f.min) throw bad(`${name}: mínimo ${f.min}`);
      if (f.maxv != null && n > f.maxv) throw bad(`${name}: máximo ${f.maxv}`);
      return n;
    }
    case 'num': {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw bad(`${name}: número inválido`);
      return String(n);
    }
    case 'bool':
      return v === true || v === 'true' || v === 1;
    case 'date':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v)))) throw bad(`${name}: data inválida`);
      return String(v);
    case 'period':
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v))) throw bad(`${name}: período inválido (AAAA-MM)`);
      return String(v);
    case 'time':
      if (hm2min(String(v)) == null) throw bad(`${name}: hora inválida (HH:MM)`);
      return String(v).padStart(5, '0');
    case 'ts': {
      const d = new Date(String(v));
      if (Number.isNaN(d.getTime())) throw bad(`${name}: data/hora inválida`);
      return d.toISOString();
    }
    case 'uuid':
      if (!/^[0-9a-f-]{36}$/i.test(String(v))) throw bad(`${name}: identificador inválido`);
      return String(v);
    case 'json':
      if (typeof v !== 'object') throw bad(`${name}: formato inválido`);
      if (JSON.stringify(v).length > 50000) throw bad(`${name}: demasiado grande`);
      return JSON.stringify(v);
  }
}

@Injectable()
export class PeopleCrudService {
  constructor(private readonly core: PeopleCore) {}

  ent(name: string) {
    const e = ENTITIES[name];
    if (!e) throw notFound('Área');
    return e;
  }

  private cols(e: Entity) {
    return ['t.id', ...Object.keys(e.fields).map((k) => `t.${snake(k)}`), ...(e.ro ?? []).map((c) => `t.${c}`)].join(', ');
  }

  async list(companyId: string, name: string, q: Record<string, string>) {
    const e = this.ent(name);
    const where: SQL[] = [sql`t.company_id = ${companyId}`];
    const has = (k: string) => k in e.fields || (e.ro ?? []).includes(snake(k));
    if (q.employeeId && has('employeeId')) where.push(sql`t.employee_id = ${q.employeeId}`);
    if (q.status && has('status')) where.push(sql`t.status = any(string_to_array(${q.status}, ','))`);
    if (q.kind && has('kind')) where.push(sql`t.kind = any(string_to_array(${q.kind}, ','))`);
    if (q.stage && has('stage')) where.push(sql`t.stage = any(string_to_array(${q.stage}, ','))`);
    if (q.category && has('category')) where.push(sql`t.category = any(string_to_array(${q.category}, ','))`);
    if (q.type && has('type')) where.push(sql`t.type = any(string_to_array(${q.type}, ','))`);
    if (q.year && has('year')) where.push(sql`t.year = ${Number(q.year)}`);
    else if (q.year && e.dateField && Number(q.year)) where.push(sql`extract(year from ${sql.raw(`t.${e.dateField}`)}) = ${Number(q.year)}`);
    if (q.period && has('period')) where.push(sql`t.period like ${q.period + '%'}`);
    for (const k of ['jobId', 'candidateId', 'trainingId', 'surveyId', 'positionId', 'costCenterId']) if (q[k] && has(k)) where.push(sql`${sql.raw(`t.${snake(k)}`)} = ${q[k]}`);
    if (e.dateField && q.from) where.push(sql`${sql.raw(`t.${e.dateField}`)} >= ${q.from}`);
    if (e.dateField && q.to) where.push(sql`${sql.raw(`t.${e.dateField}`)} <= ${q.to + (e.dateField === 'at' ? 'T23:59:59' : '')}`);
    if (q.active === '1' && has('active')) where.push(sql`t.active`);
    if (q.q && e.search?.length)
      where.push(
        sql`(${sql.join(
          e.search.map((c) => sql`${sql.raw(`t.${c}`)} ilike ${'%' + q.q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'}`),
          sql` or `,
        )})`,
      );
    const limit = Math.min(Number(q.limit) || 1000, 5000);
    const rows = await this.core.rows<Row>(
      sql`select ${sql.raw(this.cols(e) + (e.sel ?? ''))} from ${sql.raw(e.table)} t ${sql.raw(e.join ?? '')}
          where ${sql.join(where, sql` and `)} order by ${sql.raw(e.order)} limit ${limit}`,
    );
    return rows.map(camelRow);
  }

  async get(companyId: string, name: string, id: string, tx: Tx = this.core.db) {
    const e = this.ent(name);
    const [r] = await this.core.rows<Row>(
      sql`select ${sql.raw(this.cols(e) + (e.sel ?? ''))} from ${sql.raw(e.table)} t ${sql.raw(e.join ?? '')} where t.id = ${id} and t.company_id = ${companyId}`,
      tx,
    );
    if (!r) throw notFound('Registo');
    return camelRow(r);
  }

  /** Converte o corpo do pedido nos valores das colunas (só os campos conhecidos) */
  async values(companyId: string, e: Entity, body: Record<string, unknown>, creating: boolean, tx: Tx) {
    const out: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(e.fields)) {
      let v = body[k];
      if (v === undefined && creating) v = f.def;
      if (v === undefined && creating && f.req) throw bad(`Preencha: ${k}`);
      const c = convert(k, f, v);
      if (c === undefined) continue;
      if (f.ref && c) {
        const [ok] = await this.core.rows(sql`select 1 from ${sql.raw(f.ref)} where id = ${c} and company_id = ${companyId}`, tx);
        if (!ok) throw bad(`${k}: registo inexistente`);
      }
      out[snake(k)] = c;
    }
    return out;
  }

  async create(ctx: CompanyContext, user: AuthUser, name: string, body: Record<string, unknown>, tx?: Tx): Promise<Row> {
    const e = this.ent(name);
    if (e.readOnly) throw bad('Registo só de leitura');
    const run = async (t: Tx) => {
      const v = await this.values(ctx.companyId, e, body, true, t);
      await this.hook(ctx.companyId, name, v, null, t);
      v.company_id = ctx.companyId;
      if (e.numbered) v.number = await this.core.nextNumber(t, e.table, ctx.companyId);
      const cols = Object.keys(v);
      const [r] = await this.core.rows<Row>(
        sql`insert into ${sql.raw(e.table)} (${sql.raw(cols.join(', '))}) values (${sql.join(
          cols.map((c) => (typeof v[c] === 'string' && e.fields[camelKey(c)]?.t === 'json' ? sql`${v[c]}::jsonb` : sql`${v[c]}`)),
          sql`, `,
        )}) returning id`,
        t,
      );
      await this.after(ctx.companyId, name, r.id, t);
      await this.core.log(ctx, user, 'create', name, r.id);
      return this.get(ctx.companyId, name, r.id, t);
    };
    return tx ? run(tx) : this.core.db.transaction(run);
  }

  async update(ctx: CompanyContext, user: AuthUser, name: string, id: string, body: Record<string, unknown>) {
    const e = this.ent(name);
    if (e.readOnly) throw bad('Registo só de leitura');
    return this.core.db.transaction(async (t) => {
      const [old] = await this.core.rows<Row>(sql`select * from ${sql.raw(e.table)} where id = ${id} and company_id = ${ctx.companyId} for update`, t);
      if (!old) throw notFound('Registo');
      const v = await this.values(ctx.companyId, e, body, false, t);
      if (!Object.keys(v).length) return this.get(ctx.companyId, name, id, t);
      await this.hook(ctx.companyId, name, v, old, t);
      await this.core.rows(
        sql`update ${sql.raw(e.table)} set ${sql.join(
          Object.keys(v).map((c) => sql`${sql.raw(c)} = ${e.fields[camelKey(c)]?.t === 'json' ? sql`${v[c]}::jsonb` : sql`${v[c]}`}`),
          sql`, `,
        )} where id = ${id} and company_id = ${ctx.companyId}`,
        t,
      );
      await this.after(ctx.companyId, name, id, t);
      await this.core.log(ctx, user, 'update', name, id, { fields: Object.keys(v) });
      return this.get(ctx.companyId, name, id, t);
    });
  }

  async remove(ctx: CompanyContext, user: AuthUser, name: string, id: string) {
    const e = this.ent(name);
    if (e.readOnly) throw bad('Registo só de leitura');
    const [old] = await this.core.rows<Row>(sql`select * from ${sql.raw(e.table)} where id = ${id} and company_id = ${ctx.companyId}`);
    if (!old) throw notFound('Registo');
    if (old.payroll_run_id) throw bad('Já foi processado no vencimento: não pode ser apagado');
    if (old.status === 'PAGA' || old.status === 'PAGO') throw bad('Já foi pago: não pode ser apagado');
    if (name === 'leaveRequests' && old.status === 'APROVADO') throw bad('Pedido aprovado: cancele-o em vez de o apagar');
    await this.core.rows(sql`delete from ${sql.raw(e.table)} where id = ${id} and company_id = ${ctx.companyId}`);
    await this.core.log(ctx, user, 'delete', name, id);
    return { ok: true };
  }

  /** Regras próprias de cada área antes de gravar */
  private async hook(companyId: string, name: string, v: Row, old: Row | null, tx: Tx) {
    const cur = { ...(old ?? {}), ...v };
    switch (name) {
      case 'contracts':
      case 'leaveRequests':
      case 'travel':
        if (cur.end_date && cur.start_date && cur.end_date < cur.start_date) throw bad('A data de fim é anterior ao início');
        break;
      case 'positions':
        if (num(cur.max_salary) && num(cur.min_salary) > num(cur.max_salary)) throw bad('O salário mínimo da banda é superior ao máximo');
        break;
      case 'departments':
        if (old && cur.parent_id === old.id) throw bad('Um departamento não pode depender de si próprio');
        break;
    }
    if (name === 'leaveRequests') {
      if (old && old.status !== 'PEDIDO') throw bad('Só pode alterar pedidos por decidir');
      v.days = await this.core.businessDays(companyId, cur.start_date, cur.end_date, tx);
    }
    if (name === 'overtime') {
      if (old && old.status === 'PROCESSADO') throw bad('Já processado no vencimento');
      const emp = await this.core.employee(companyId, cur.employee_id, tx);
      const s = await this.core.settings(companyId, tx);
      const [{ h }] = await this.core.rows<{ h: number }>(
        sql`select coalesce(sum(hours), 0)::float h from hr_overtime where employee_id = ${cur.employee_id} and status <> 'REJEITADO'
            and extract(year from date) = ${Number(String(cur.date).slice(0, 4))} and date < ${cur.date} and id <> ${old?.id ?? '00000000-0000-0000-0000-000000000000'}`,
        tx,
      );
      v.amount = String(this.core.overtimeAmount(s, this.core.hourlyRate(emp?.base_salary, emp?.weekly_hours), num(cur.hours), cur.kind, h));
    }
    if (name === 'bonuses' && old?.status === 'PROCESSADO') throw bad('Já processado no vencimento');
    if (name === 'expenses') {
      if (old && old.status !== 'SUBMETIDA') throw bad('Só pode alterar despesas por aprovar');
      if (cur.category === 'KM') {
        const s = await this.core.settings(companyId, tx);
        v.amount = String(r2(num(cur.km) * s.rules.kmRate));
        v.vat = '0';
      }
    }
    if (name === 'travel') {
      if (old && old.status !== 'PEDIDO') throw bad('Só pode alterar deslocações por aprovar');
      const s = await this.core.settings(companyId, tx);
      const days = v.days != null && num(v.days) > 0 ? num(v.days) : Math.max(1, Math.round((Date.parse(cur.end_date) - Date.parse(cur.start_date)) / 86400000) + 1);
      const rate = v.daily_rate != null && num(v.daily_rate) > 0 ? num(v.daily_rate) : cur.international ? s.rules.travelDailyIntl : s.rules.travelDailyNational;
      const kmRate = v.km_rate != null && num(v.km_rate) > 0 ? num(v.km_rate) : s.rules.kmRate;
      Object.assign(v, { days: String(days), daily_rate: String(rate), km_rate: String(kmRate), allowance: String(r2(days * rate)), km_amount: String(r2(num(cur.km) * kmRate)) });
    }
    if (name === 'reviews') {
      const sc = Object.values((typeof cur.scores === 'string' ? JSON.parse(cur.scores) : cur.scores) ?? {})
        .map(Number)
        .filter((x) => x > 0);
      v.overall = String(sc.length ? Math.round((sc.reduce((a, b) => a + b, 0) / sc.length) * 100) / 100 : 0);
    }
    if (name === 'assets') {
      if (cur.employee_id && !cur.returned_at && cur.status !== 'REPARACAO' && cur.status !== 'ABATIDO') v.status = 'ATRIBUIDO';
      if ((!cur.employee_id || cur.returned_at) && cur.status === 'ATRIBUIDO') v.status = 'DISPONIVEL';
      if (cur.employee_id && !cur.assigned_at) v.assigned_at = new Date().toISOString().slice(0, 10);
    }
    if (name === 'attendance') {
      const s = await this.core.settings(companyId, tx);
      const [ros] = await this.core.rows<Row>(
        sql`select s.start_time, s.end_time, s.break_min from hr_rosters r join hr_shifts s on s.id = r.shift_id where r.employee_id = ${cur.employee_id} and r.date = ${cur.date}`,
        tx,
      );
      const start = hm2min(ros?.start_time ?? s.rules.workdayStart) ?? 540;
      const end = ros ? hm2min(ros.end_time) : null;
      const expected = ros && end != null ? ((end - start + 1440) % 1440) - num(ros.break_min) : s.rules.dailyHours * 60;
      const i = hm2min(cur.clock_in);
      const o = hm2min(cur.clock_out);
      const brk = cur.break_min ?? (ros ? num(ros.break_min) : 60);
      const worked = i != null && o != null ? Math.max(0, ((o - i + 1440) % 1440) - brk) : 0;
      const late = i != null ? Math.max(0, i - start) : 0;
      v.worked_min = worked;
      v.expected_min = expected;
      v.late_min = late > s.rules.toleranceMin ? late : 0;
      v.status = i == null && o == null ? 'FALTA' : i == null || o == null ? 'INCOMPLETO' : late > s.rules.toleranceMin ? 'ATRASO' : 'OK';
      if (v.break_min == null) v.break_min = brk;
    }
  }

  /** Efeitos depois de gravar */
  private async after(companyId: string, name: string, id: string, tx: Tx) {
    if (name === 'surveyResponses') {
      const [r] = await this.core.rows<Row>(sql`select s.status from hr_survey_responses x join hr_surveys s on s.id = x.survey_id where x.id = ${id}`, tx);
      if (r?.status !== 'ABERTO') throw bad('O inquérito está fechado');
    }
    void companyId;
  }
}

const camelKey = (c: string) => c.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase());

/** API genérica das áreas de RH: /hr/p/:area */
@Controller('hr/p')
export class PeopleCrudController {
  constructor(private readonly svc: PeopleCrudService) {}

  @Get(':entity') list(@Company() c: CompanyContext, @Param('entity') entity: string, @Query() q: Record<string, string>) {
    return this.svc.list(c.companyId, entity, q);
  }
  @Get(':entity/:id') get(@Company() c: CompanyContext, @Param('entity') entity: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, entity, id);
  }
  @Roles('MANAGER') @Post(':entity') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('entity') entity: string, @Body() body: Record<string, unknown>) {
    return this.svc.create(c, u, entity, body ?? {});
  }
  @Roles('MANAGER') @Put(':entity/:id') update(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('entity') entity: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.svc.update(c, u, entity, id, body ?? {});
  }
  @Roles('MANAGER') @Delete(':entity/:id') remove(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('entity') entity: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.svc.remove(c, u, entity, id);
  }
}
