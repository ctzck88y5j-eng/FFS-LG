import { sql } from 'drizzle-orm';
import { type AuthUser, type CompanyContext, type Role } from '../common/auth.decorators';
import { addDays } from '../common/util';
import { HrService } from '../modules/hr/hr.service';
import { isBusinessDay } from '../modules/hr/payroll-calc';
import { iso, PeopleCore, type Row } from '../modules/people/core';
import { PeopleCrudService } from '../modules/people/crud';
import { PeopleWorkflowService } from '../modules/people/workflows';

export type PeopleDemoDeps = { core: PeopleCore; crud: PeopleCrudService; wf: PeopleWorkflowService; hr: HrService };

function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return { next, int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)), pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}

/** Exemplos de RH: organização, recrutamento, tempos, férias, desempenho, formação, bem-estar, despesas e compliance */
export async function seedPeople(d: PeopleDemoDeps, companyId: string, user: AuthUser, today: string) {
  const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
  const [{ n }] = await d.core.rows<Row>(sql`select count(*)::int n from hr_departments where company_id = ${companyId}`);
  if (n) return { skipped: true };
  const R = rng(20261222);
  const C = (entity: string, body: Record<string, unknown>) => d.crud.create(ctx, user, entity, body);
  // ausências do passado (meses já processados): gravadas diretamente, sem as regras de meses fechados
  const absence = async (employeeId: string, type: string, start: string, end: string, notes: string) => {
    const [o] = await d.core.rows<Row>(sql`select id from absences where employee_id = ${employeeId} and start_date <= ${end} and end_date >= ${start}`);
    if (o) return null;
    const [a] = await d.core.rows<Row>(
      sql`insert into absences (company_id, employee_id, type, start_date, end_date, notes) values (${companyId}, ${employeeId}, ${type}, ${start}, ${end}, ${notes}) returning id`,
    );
    return a.id as string;
  };
  const approve = async (lr: Row) => {
    const id = await absence(lr.employeeId, lr.type, iso(lr.startDate), iso(lr.endDate), lr.notes || 'Pedido aprovado');
    await d.core.rows(sql`update hr_leave_requests set status = 'APROVADO', absence_id = ${id}, decided_by = ${user.id}, decided_at = now() where id = ${lr.id}`);
  };
  const year = Number(today.slice(0, 4));
  const emps = await d.core.rows<Row>(
    sql`select * from employees where company_id = ${companyId} and active and (termination_date is null or termination_date >= ${today}) order by hire_date, name`,
  );
  if (!emps.length) return { skipped: true };
  // vendedores criados sem remuneração: vencimento base realista (acima do salário mínimo)
  for (const [i, e] of emps.entries())
    if (!Number(e.base_salary)) {
      e.base_salary = 980 + ((i * 37) % 6) * 25;
      await d.core.rows(sql`update employees set base_salary = ${e.base_salary} where id = ${e.id}`);
    }
  const hol = await d.core.holidays(companyId, [year - 1, year, year + 1]);
  const bdays = (from: string, to: string) => {
    const out: string[] = [];
    for (let x = from; x <= to; x = addDays(x, 1)) if (isBusinessDay(x, hol)) out.push(x);
    return out;
  };

  // ── organização ──
  const deptNames = [...new Set(emps.map((e) => e.department || 'Geral'))];
  const ccIds: Record<string, string> = {};
  const ccDefs: Array<[string, string]> = [['CC00', 'Direção e serviços gerais'], ...deptNames.map((x, i) => [`CC${String(i + 1).padStart(2, '0')}`, x] as [string, string])];
  for (const [code, name] of ccDefs) ccIds[name] = (await C('costCenters', { code, name, budget: 0 })).id;
  const dir = await C('departments', { code: 'DIR', name: 'Direção', costCenterId: ccIds['Direção e serviços gerais'], color: '#6b7a99' });
  const deptIds: Record<string, string> = {};
  const colors = ['#7aa6c2', '#c29b7a', '#a9b58a', '#b58aa9', '#8ab5ad'];
  for (const [i, name] of deptNames.entries()) {
    const members = emps.filter((e) => (e.department || 'Geral') === name);
    const mgr = members.reduce((a, b) => (Number(b.base_salary) > Number(a.base_salary) ? b : a), members[0]);
    deptIds[name] = (
      await C('departments', { code: name.slice(0, 3).toUpperCase(), name, parentId: dir.id, managerId: mgr.id, costCenterId: ccIds[name], color: colors[i % colors.length] })
    ).id;
    for (const e of members) {
      await d.wf.setOrg(ctx, user, e.id, { managerId: e.id === mgr.id ? null : mgr.id, costCenterId: ccIds[name], gender: R.pick(['M', 'F']) });
    }
  }

  // funções e bandas salariais
  const titles = [...new Set(emps.map((e) => e.job_title).filter(Boolean))];
  const posIds: Record<string, string> = {};
  for (const t of titles) {
    const members = emps.filter((e) => e.job_title === t);
    const paid = members.filter((e) => Number(e.base_salary) > 0);
    const avg = paid.length ? paid.reduce((s, e) => s + Number(e.base_salary), 0) / paid.length : 1000;
    posIds[t] = (
      await C('positions', {
        name: t,
        department: members[0].department,
        level: 2,
        grade: 'B',
        minSalary: Math.round(avg * 0.85),
        maxSalary: Math.round(avg * 1.3),
        headcount: members.length + (/vendedor/i.test(t) ? 1 : 0),
        description: `Função ${t.toLowerCase()} do departamento ${members[0].department || 'geral'}.`,
      })
    ).id;
  }
  const lead = await C('positions', {
    name: 'Diretor comercial',
    department: 'Comercial',
    level: 5,
    grade: 'E',
    minSalary: 2200,
    maxSalary: 3200,
    headcount: 1,
    keyRole: true,
    description: 'Responsável pela equipa comercial e objetivos de vendas.',
  });
  const logLead = await C('positions', {
    name: 'Responsável de logística',
    department: emps.find((e) => /log/i.test(e.department ?? ''))?.department ?? 'Logística',
    level: 4,
    grade: 'D',
    minSalary: 1500,
    maxSalary: 2100,
    headcount: 1,
    keyRole: true,
  });
  for (const t of titles.filter((x) => /vendedor/i.test(x))) await d.crud.update(ctx, user, 'positions', posIds[t], { nextPositionId: lead.id });

  // ── tempos e horários ──
  const shM = await C('shifts', { code: 'M', name: 'Manhã', startTime: '07:00', endTime: '16:00', breakMin: 60, color: '#a9c7e0' });
  const shT = await C('shifts', { code: 'T', name: 'Tarde', startTime: '14:00', endTime: '22:00', breakMin: 30, color: '#e0c7a9' });
  const shA = await C('shifts', { code: 'A', name: 'Administrativo', startTime: '09:00', endTime: '18:00', breakMin: 60, color: '#c7e0a9' });
  const logistics = emps.filter((e) => /log|armaz|motor/i.test(`${e.department} ${e.job_title}`));
  const office = emps.filter((e) => !logistics.includes(e));
  const rosterFrom = addDays(today, -30);
  const rosterTo = addDays(today, 40);
  const week = (s: string) => ({ 1: s, 2: s, 3: s, 4: s, 5: s, 6: null, 7: null });
  if (office.length) await d.wf.fillRoster(ctx, user, { from: rosterFrom, to: rosterTo, employeeIds: office.map((e) => e.id), pattern: week(shA.id) });
  for (const [i, e] of logistics.entries()) await d.wf.fillRoster(ctx, user, { from: rosterFrom, to: rosterTo, employeeIds: [e.id], pattern: week(i % 2 ? shT.id : shM.id) });
  // sábado de inventário
  const sat = (() => {
    let x = addDays(today, 5);
    while (new Date(`${x}T12:00:00Z`).getUTCDay() !== 6) x = addDays(x, 1);
    return x;
  })();
  for (const e of logistics) await d.wf.setRoster(ctx, { employeeId: e.id, date: sat, shiftId: shM.id, note: 'Inventário' });

  // picagens das últimas duas semanas
  const ros = await d.core.rows<Row>(
    sql`select r.employee_id, r.date, s.start_time, s.end_time from hr_rosters r join hr_shifts s on s.id = r.shift_id where r.company_id = ${companyId} and r.date between ${addDays(today, -14)} and ${addDays(today, -1)}`,
  );
  const hm = (t: string, m: number) => {
    const [h, mm] = t.split(':').map(Number);
    const x = h * 60 + mm + m;
    return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  };
  for (const r of ros) {
    const p = R.next();
    if (p < 0.03) continue; // falta de picagem
    await C('attendance', {
      employeeId: r.employee_id,
      date: iso(r.date),
      clockIn: hm(String(r.start_time).slice(0, 5), p < 0.12 ? R.int(12, 35) : R.int(-8, 6)),
      clockOut: p > 0.97 ? null : hm(String(r.end_time).slice(0, 5), R.int(-3, 25)),
      source: R.pick(['PONTO', 'PONTO', 'APP']),
    });
  }
  // trabalho suplementar
  const otRows: Array<[Row, number, string, string, string]> = [];
  for (const [i, e] of logistics.entries()) {
    for (let k = 0; k < 6 + i * 3; k++)
      otRows.push([
        e,
        R.pick([1, 1.5, 2, 2, 3]),
        addDays(today, -R.int(5, 330)),
        R.pick(['DIA_UTIL', 'DIA_UTIL', 'DIA_UTIL', 'DESCANSO']),
        R.pick(['Receção de contentores', 'Expedição urgente', 'Inventário', 'Cobertura de ausência']),
      ]);
  }
  if (office[0]) otRows.push([office[0], 2, addDays(today, -3), 'DIA_UTIL', 'Fecho de campanha']);
  otRows.sort((a, b) => a[2].localeCompare(b[2]));
  for (const [e, hours, date, kind, reason] of otRows) {
    const o = await C('overtime', { employeeId: e.id, date, hours, kind, reason });
    if (date < addDays(today, -10)) await d.wf.setStatus(ctx, user, 'overtime', o.id, 'APROVADO');
  }

  await d.core.rows(sql`update hr_overtime set status = 'PROCESSADO' where company_id = ${companyId} and status = 'APROVADO' and date < ${`${today.slice(0, 7)}-01`}`);

  // ── férias e ausências ──
  for (const [i, e] of emps.filter((x) => iso(x.hire_date) < `${year}-06-01`).entries()) {
    const start = bdays(`${year}-07-${String(1 + ((i * 5) % 20)).padStart(2, '0')}`, `${year}-08-31`)[0];
    const end = bdays(start, `${year}-09-30`)[9];
    const lr = await C('leaveRequests', { employeeId: e.id, type: 'FERIAS', startDate: start, endDate: end, notes: 'Férias de verão' });
    await approve(lr);
    if (i % 3 === 0) {
      const s2 = bdays(`${year}-04-0${1 + (i % 5)}`, `${year}-04-30`)[0];
      const l2 = await C('leaveRequests', { employeeId: e.id, type: 'FERIAS', startDate: s2, endDate: bdays(s2, `${year}-05-31`)[3] });
      await approve(l2);
    }
  }
  // dezembro: uma pessoa de férias hoje e pedidos pendentes para o ano seguinte
  const todayOff = emps[emps.length - 1];
  const tf = await C('leaveRequests', { employeeId: todayOff.id, type: 'FERIAS', startDate: addDays(today, -1), endDate: addDays(today, 9), notes: 'Natal' });
  await approve(tf);
  for (const e of emps.slice(0, 4)) {
    const s = bdays(`${year + 1}-0${2 + (emps.indexOf(e) % 3)}-02`, `${year + 1}-06-30`)[0];
    await C('leaveRequests', { employeeId: e.id, type: 'FERIAS', startDate: s, endDate: bdays(s, `${year + 1}-07-31`)[4], notes: 'Pedido para o próximo ano' });
  }
  await C('leaveRequests', { employeeId: emps[1].id, type: 'FALTA_JUSTIFICADA', startDate: addDays(today, 3), endDate: addDays(today, 3), notes: 'Consulta médica' });
  // baixas e licenças
  for (const [i, e] of emps.slice(0, 6).entries()) {
    const s = addDays(today, -R.int(20, 320));
    await absence(
      e.id,
      i === 2 ? 'LICENCA_PARENTAL' : i % 2 ? 'BAIXA' : 'FALTA_JUSTIFICADA',
      s,
      addDays(s, i === 2 ? 27 : R.int(0, 4)),
      i === 2 ? 'Licença parental exclusiva' : 'Demonstração',
    );
    if (i === 1)
      for (let k = 1; k <= 3; k++) {
        const s2 = addDays(today, -R.int(30, 300));
        await absence(e.id, 'BAIXA', s2, addDays(s2, R.int(1, 3)), 'Doença');
      }
  }

  // ── salários e benefícios ──
  for (const e of emps.slice(0, 5)) {
    await C('benefits', {
      employeeId: e.id,
      kind: 'SEGURO_SAUDE',
      description: 'Seguro de saúde de grupo',
      provider: 'Seguradora (demo)',
      monthlyCost: 32.5,
      employeeShare: 0,
      startDate: iso(e.hire_date) > `${year - 1}-01-01` ? iso(e.hire_date) : `${year - 1}-01-01`,
    });
  }
  for (const e of office.slice(0, 4))
    await C('benefits', {
      employeeId: e.id,
      kind: 'TELEMOVEL',
      description: 'Telemóvel e plano de dados',
      provider: 'Operador (demo)',
      monthlyCost: 18,
      startDate: `${year}-01-01`,
    });
  for (const e of office.filter((x) => /vend/i.test(x.job_title ?? '')).slice(0, 2))
    await C('benefits', { employeeId: e.id, kind: 'VIATURA', description: 'Viatura de serviço com uso pessoal', monthlyCost: 380, taxable: true, startDate: `${year}-03-01` });
  const lastPeriod = `${today.slice(0, 7)}`;
  for (const [i, e] of office.slice(0, 4).entries()) {
    const b = await C('bonuses', {
      employeeId: e.id,
      period: lastPeriod,
      kind: i < 2 ? 'OBJETIVOS' : 'DESEMPENHO',
      description: i < 2 ? 'Objetivos de vendas do 2.º semestre' : 'Prémio anual',
      amount: 150 + i * 75,
    });
    if (i < 2) await d.wf.setStatus(ctx, user, 'bonuses', b.id, 'APROVADO');
  }
  // histórico de revisões salariais
  for (const e of emps.filter((x) => iso(x.hire_date) < `${year - 1}-01-01`).slice(0, 4)) {
    const cur = Number(e.base_salary);
    await d.core.rows(
      sql`insert into hr_salary_changes (company_id, employee_id, date, old_salary, new_salary, reason, notes, created_by) values
          (${companyId}, ${e.id}, ${`${year - 1}-01-01`}, ${String(Math.round(cur / 1.03 / 1.025))}, ${String(Math.round(cur / 1.03))}, 'ATUALIZACAO', 'Atualização anual', ${user.id}),
          (${companyId}, ${e.id}, ${`${year}-01-01`}, ${String(Math.round(cur / 1.03))}, ${String(cur)}, 'ATUALIZACAO', 'Atualização anual', ${user.id})`,
    );
  }

  // ── recrutamento ──
  const job1 = await C('jobs', {
    title: logistics[0]?.job_title || 'Operador de armazém',
    department: logistics[0]?.department || 'Logística',
    positionId: logistics[0] ? posIds[logistics[0].job_title] : null,
    openings: 1,
    status: 'EM_CURSO',
    openedAt: addDays(today, -40),
    targetDate: addDays(today, 30),
    contractType: 'TERMO_CERTO',
    location: 'Armazém',
    salaryMin: 900,
    salaryMax: 1050,
    channels: 'Portal de emprego, IEFP, LinkedIn',
    description: 'Reforço da equipa para o aumento de volume.',
  });
  const job2 = await C('jobs', {
    title: 'Diretor comercial',
    department: 'Comercial',
    positionId: lead.id,
    openings: 1,
    status: 'ABERTA',
    openedAt: addDays(today, -15),
    targetDate: addDays(today, 75),
    contractType: 'SEM_TERMO',
    location: 'Sede',
    salaryMin: 2200,
    salaryMax: 3000,
    channels: 'Headhunter, LinkedIn',
  });
  const job3 = await C('jobs', {
    title: 'Técnico administrativo',
    department: emps.find((e) => /finan/i.test(e.department ?? ''))?.department || 'Administrativo',
    openings: 1,
    status: 'ABERTA',
    openedAt: addDays(today, -5),
    contractType: 'SEM_TERMO',
    salaryMin: 950,
    salaryMax: 1150,
  });
  const cands: Array<[Row, string, string, number, number]> = [
    [job1, 'Tiago Moreira (demo)', 'PROPOSTA', 4, 980],
    [job1, 'Marta Silva (demo)', 'ENTREVISTA', 3, 1000],
    [job1, 'Pedro Alves (demo)', 'TRIAGEM', 0, 950],
    [job1, 'Rita Gomes (demo)', 'REJEITADO', 2, 1100],
    [job2, 'Nuno Teixeira (demo)', 'ENTREVISTA', 4, 2800],
    [job2, 'Sofia Martins (demo)', 'ENTREVISTA', 5, 2900],
    [job2, 'João Ribeiro (demo)', 'NOVO', 0, 2600],
    [job3, 'Inês Fonseca (demo)', 'NOVO', 0, 1000],
    [job3, 'Luís Carvalho (demo)', 'TRIAGEM', 3, 1050],
  ];
  for (const [i, [job, name, stage, rating, sal]] of cands.entries()) {
    const c = await C('candidates', {
      jobId: job.id,
      name,
      email: `candidato${i + 1}@exemplo.pt`,
      phone: `91${String(1000000 + i * 1373).slice(0, 7)}`,
      city: R.pick(['Lisboa', 'Porto', 'Setúbal', 'Coimbra', 'Braga']),
      source: R.pick(['LINKEDIN', 'PORTAL', 'REFERENCIA', 'IEFP', 'ESPONTANEA']),
      stage,
      rating,
      expectedSalary: sal,
      availableFrom: addDays(today, 30),
    });
    if (['ENTREVISTA', 'PROPOSTA', 'REJEITADO'].includes(stage))
      await C('interviews', {
        candidateId: c.id,
        at: `${addDays(today, -R.int(3, 20))}T10:00:00`,
        kind: 'TELEFONE',
        interviewer: 'RH',
        score: rating,
        status: 'REALIZADA',
        notes: 'Primeira conversa',
      });
    if (stage === 'ENTREVISTA')
      await C('interviews', {
        candidateId: c.id,
        at: `${addDays(today, R.int(1, 6))}T${R.pick(['10', '11', '15', '16'])}:00:00`,
        kind: job === job2 ? 'FINAL' : 'PRESENCIAL',
        interviewer: 'Direção',
        status: 'AGENDADA',
      });
  }
  // uma contratação recente com acolhimento em curso
  const hired = await C('candidates', {
    jobId: job1.id,
    name: 'Ricardo Neves (demo)',
    email: 'candidato10@exemplo.pt',
    city: 'Lisboa',
    source: 'IEFP',
    stage: 'PROPOSTA',
    rating: 4,
    expectedSalary: 960,
  });
  const h = await d.wf.hire(ctx, user, {
    candidateId: hired.id,
    hireDate: addDays(today, -12),
    contractType: 'TERMO_CERTO',
    contractEndDate: addDays(today, 353),
    baseSalary: '960',
  });
  await d.core.rows(sql`update hr_jobs set status = 'EM_CURSO', openings = 2 where id = ${job1.id}`);
  const tasks = await d.core.rows<Row>(sql`select id, due_date from hr_tasks where employee_id = ${h.employeeId} order by seq`);
  for (const t of tasks) if (iso(t.due_date) < addDays(today, -1)) await d.wf.toggleTask(ctx, t.id, true);
  await d.core.rows(sql`update employees set tax_id = '299999990', social_security_number = '12345678901' where id = ${h.employeeId}`);

  // ── desempenho e talento ──
  const s = await d.core.settings(companyId);
  for (const e of emps) {
    const perf = R.pick([1, 2, 2, 2, 3, 3]);
    const pot = R.pick([1, 2, 2, 3]);
    const scores = Object.fromEntries(s.rules.reviewCriteria.map((c) => [c, Math.max(1, Math.min(5, perf + 1 + R.pick([-1, 0, 0, 1])))]));
    await C('reviews', {
      employeeId: e.id,
      year: year - 1,
      period: 'ANUAL',
      reviewer: 'Chefia direta',
      scores,
      performance: perf,
      potential: pot,
      status: 'CONCLUIDA',
      strengths: 'Compromisso e conhecimento da função.',
      improvements: 'Planeamento e partilha de informação.',
    });
    if (R.next() < 0.7)
      await C('reviews', {
        employeeId: e.id,
        year,
        period: 'ANUAL',
        reviewer: 'Chefia direta',
        scores: Object.fromEntries(s.rules.reviewCriteria.map((c) => [c, R.int(2, 5)])),
        performance: R.pick([2, 2, 3, 1]),
        potential: pot,
        status: R.next() < 0.6 ? 'CONCLUIDA' : 'RASCUNHO',
      });
    await C('goals', {
      employeeId: e.id,
      year,
      title: /vend/i.test(e.job_title ?? '')
        ? 'Volume de vendas anual'
        : /log|armaz|motor/i.test(`${e.department}${e.job_title}`)
          ? 'Erros de expedição abaixo de 0,5%'
          : 'Fecho mensal até ao dia 5',
      metric: /vend/i.test(e.job_title ?? '') ? '€' : '%',
      target: /vend/i.test(e.job_title ?? '') ? 250000 : 100,
      actual: /vend/i.test(e.job_title ?? '') ? R.int(180000, 290000) : R.int(70, 110),
      weight: 60,
      dueDate: `${year}-12-31`,
      status: 'ABERTO',
    });
  }
  for (const dn of deptNames)
    await C('goals', {
      department: dn,
      year: year + 1,
      title: `Plano de ${dn.toLowerCase()} para ${year + 1}`,
      metric: '%',
      target: 100,
      weight: 100,
      dueDate: `${year + 1}-12-31`,
    });
  const sellers = emps.filter((e) => /vend/i.test(e.job_title ?? ''));
  if (sellers[0])
    await C('succession', {
      positionId: lead.id,
      successorId: sellers[0].id,
      readiness: '1_2_ANOS',
      risk: 'ALTO',
      notes: 'Função por preencher: sucessor interno em desenvolvimento.',
    });
  if (sellers[1]) await C('succession', { positionId: lead.id, successorId: sellers[1].id, readiness: '3_ANOS', risk: 'ALTO' });
  if (logistics[0] && logistics[1]) await C('succession', { positionId: logLead.id, holderId: logistics[0].id, successorId: logistics[1].id, readiness: 'PRONTO', risk: 'MEDIO' });

  // ── formação ──
  const comps: Record<string, string> = {};
  for (const [name, category] of [
    ['Técnicas de venda', 'TECNICA'],
    ['Negociação', 'COMPORTAMENTAL'],
    ['Gestão de armazém', 'TECNICA'],
    ['Condução de empilhadores', 'SEGURANCA'],
    ['Excel e análise de dados', 'DIGITAL'],
    ['Inglês', 'IDIOMA'],
    ['Liderança de equipas', 'LIDERANCA'],
    ['Comunicação', 'COMPORTAMENTAL'],
    ['Faturação e normas fiscais', 'TECNICA'],
  ] as const)
    comps[name] = (await C('competencies', { name, category })).id;
  for (const e of emps) {
    const lv: Record<string, number> = {};
    const isLog = logistics.includes(e);
    for (const [name, id] of Object.entries(comps)) {
      const rel = isLog ? ['Gestão de armazém', 'Condução de empilhadores', 'Comunicação'].includes(name) : !['Gestão de armazém', 'Condução de empilhadores'].includes(name);
      if (rel) lv[id] = R.int(1, 4);
    }
    await d.wf.setCompetencies(ctx, user, e.id, lv);
  }
  const trDefs: Array<[string, string, string, number, number, string, string, string | null, boolean]> = [
    ['Segurança e saúde no trabalho', 'SST', 'INTERNA', 8, 0, addDays(today, -200), 'CONCLUIDA', null, true],
    ['Condução segura de empilhadores', 'Logística', 'EXTERNA', 16, 450, addDays(today, -120), 'CONCLUIDA', comps['Condução de empilhadores'], true],
    ['Técnicas de negociação', 'Comercial', 'EXTERNA', 14, 900, addDays(today, -60), 'CONCLUIDA', comps['Negociação'], false],
    ['Excel avançado', 'Digital', 'ELEARNING', 12, 240, addDays(today, -20), 'EM_CURSO', comps['Excel e análise de dados'], false],
    ['Liderança para chefias', 'Gestão', 'EXTERNA', 21, 1200, addDays(today, 40), 'PLANEADA', comps['Liderança de equipas'], false],
    ['RGPD e proteção de dados', 'Compliance', 'ELEARNING', 3, 0, addDays(today, 25), 'PLANEADA', null, true],
  ];
  for (const [title, area, kind, hours, cost, start, status, competencyId, mandatory] of trDefs) {
    const t = await C('trainings', {
      title,
      area,
      provider: kind === 'INTERNA' ? 'Interna' : 'Entidade formadora (demo)',
      kind,
      hours,
      cost,
      startDate: start,
      endDate: addDays(start, Math.ceil(hours / 7) - 1),
      status,
      competencyId,
      mandatory,
    });
    const who = area === 'Logística' ? logistics : area === 'Comercial' ? sellers : area === 'Gestão' ? emps.slice(0, 3) : emps;
    for (const e of who)
      await C('attendees', {
        trainingId: t.id,
        employeeId: e.id,
        status: status === 'CONCLUIDA' ? (R.next() < 0.9 ? 'CONCLUIU' : 'FALTOU') : 'INSCRITO',
        certificate: status === 'CONCLUIDA',
      });
  }
  for (const [i, e] of logistics.entries()) {
    await C('certifications', {
      employeeId: e.id,
      name: 'Certificado de operador de empilhador',
      issuer: 'Entidade formadora (demo)',
      number: `EMP-${2024 + i}-${100 + i}`,
      issued: addDays(today, -700),
      expires: i === 0 ? addDays(today, 25) : addDays(today, 400),
    });
    if (/motor/i.test(e.job_title ?? '')) {
      await C('certifications', {
        employeeId: e.id,
        name: 'Certificado de Aptidão de Motorista (CAM)',
        issuer: 'IMT',
        number: `CAM-${500 + i}`,
        issued: addDays(today, -1500),
        expires: addDays(today, 45),
      });
      await C('certifications', { employeeId: e.id, name: 'Carta de condução C+E', issuer: 'IMT', issued: addDays(today, -3000), expires: addDays(today, 900) });
    }
  }

  // documentos
  for (const [i, e] of emps.entries()) {
    await C('documents', {
      employeeId: e.id,
      kind: 'IDENTIFICACAO',
      name: 'Cartão de Cidadão',
      issued: addDays(today, -1800 + i * 90),
      expires: i === 1 ? addDays(today, 18) : i === 3 ? addDays(today, -10) : addDays(today, 400 + i * 120),
    });
    await C('documents', { employeeId: e.id, kind: 'CONTRATO', name: 'Contrato de trabalho', issued: iso(e.hire_date) });
  }

  // ── bem-estar ──
  const sv = await C('surveys', {
    title: `Clima organizacional ${year}`,
    kind: 'ENPS',
    status: 'ABERTO',
    openedAt: addDays(today, -21),
    questions: [
      'Sinto-me reconhecido pelo meu trabalho',
      'Tenho os meios necessários',
      'A comunicação interna é clara',
      'Vejo oportunidades de crescimento',
      'Existe equilíbrio entre trabalho e vida pessoal',
    ],
  });
  for (let k = 0; k < Math.max(6, emps.length - 2); k++)
    await C('surveyResponses', {
      surveyId: sv.id,
      department: R.pick(deptNames),
      enps: R.pick([6, 7, 8, 9, 9, 9, 10, 10, 9, 10]),
      scores: [R.int(2, 5), R.int(3, 5), R.int(2, 4), R.int(2, 5), R.int(3, 5)],
      comment: R.pick(['', '', 'Mais formação, por favor.', 'Bom ambiente de equipa.', 'Melhorar a comunicação entre departamentos.']),
    });
  await C('announcements', {
    title: 'Horário de funcionamento no Natal e Ano Novo',
    body: 'Nos dias 24 e 31 de dezembro a empresa encerra às 13:00. Boas festas!',
    audience: 'Todos',
    pinned: true,
    author: 'Direção',
  });
  await C('announcements', { title: 'Inquérito de clima organizacional', body: 'Responda até ao fim do mês: as respostas são anónimas.', audience: 'Todos', author: 'RH' });
  await C('announcements', {
    title: 'Plano de férias do próximo ano',
    body: 'Submeta os pedidos de férias até 31 de março para elaborarmos o mapa de férias até 15 de abril.',
    audience: 'Todos',
    author: 'RH',
  });
  for (let k = 0; k < 8; k++) {
    const e = R.pick(emps);
    await C('recognitions', {
      employeeId: e.id,
      fromName: R.pick(['Direção', 'Equipa comercial', 'Chefia', 'Colega']),
      value: R.pick(s.rules.companyValues),
      message: R.pick([
        'Obrigado pela ajuda no fecho do mês!',
        'Excelente atendimento ao cliente.',
        'Grande esforço na expedição de Natal.',
        'Ótima iniciativa na organização do armazém.',
      ]),
      points: R.pick([10, 20, 50]),
      date: addDays(today, -R.int(1, 90)),
    });
  }
  for (const [i, e] of emps.entries())
    await C('safety', {
      employeeId: e.id,
      kind: 'EXAME_MEDICO',
      date: i === 2 ? addDays(today, -760) : addDays(today, -R.int(30, 600)),
      nextDate: i === 2 ? addDays(today, -30) : null,
      status: 'FECHADO',
      description: 'Exame periódico de medicina do trabalho',
    });
  if (logistics[0])
    await C('safety', {
      employeeId: logistics[0].id,
      kind: 'ACIDENTE',
      date: addDays(today, -9),
      severity: 'LEVE',
      daysLost: 2,
      status: 'ABERTO',
      description: 'Entorse no tornozelo ao descer do cais de carga. Participado à seguradora.',
    });
  await C('safety', {
    kind: 'AVALIACAO_RISCO',
    date: addDays(today, -150),
    nextDate: addDays(today, 215),
    status: 'FECHADO',
    description: 'Avaliação de riscos do armazém e escritórios',
  });
  await C('safety', { kind: 'EPI', date: addDays(today, -40), status: 'FECHADO', description: 'Entrega de calçado de segurança e coletes refletores à equipa de armazém' });

  // ── despesas e equipamentos ──
  for (const [i, e] of office.slice(0, 4).entries()) {
    const ex1 = await C('expenses', {
      employeeId: e.id,
      date: addDays(today, -R.int(2, 25)),
      category: 'REFEICAO',
      description: 'Almoço com cliente',
      amount: 38.5 + i * 7,
      vat: 5 + i,
    });
    if (i % 2) await d.wf.setStatus(ctx, user, 'expenses', ex1.id, 'APROVADA');
    await C('expenses', { employeeId: e.id, date: addDays(today, -R.int(2, 25)), category: 'KM', description: 'Visitas a clientes (viatura própria)', km: 120 + i * 45 });
    const ex3 = await C('expenses', { employeeId: e.id, date: addDays(today, -R.int(30, 60)), category: 'PORTAGENS', description: 'Portagens', amount: 12.4 + i, vat: 2.3 });
    await d.wf.setStatus(ctx, user, 'expenses', ex3.id, 'APROVADA');
    await d.wf.setStatus(ctx, user, 'expenses', ex3.id, 'PAGA');
  }
  for (const [i, e] of sellers.slice(0, 3).entries()) {
    const t = await C('travel', {
      employeeId: e.id,
      purpose: R.pick(['Visita a clientes da zona Norte', 'Feira do setor', 'Reunião com fornecedor']),
      destination: R.pick(['Porto', 'Braga', 'Madrid']),
      international: i === 2,
      startDate: addDays(today, -R.int(10, 40)),
      endDate: addDays(today, -R.int(5, 9)),
      km: i === 2 ? 0 : 320,
    });
    if (i < 2) await d.wf.setStatus(ctx, user, 'travel', t.id, 'APROVADO');
  }
  const veh = await d.core.rows<Row>(sql`select id, plate from vehicles where company_id = ${companyId} order by plate limit 2`);
  for (const [i, e] of emps.entries()) {
    if (i < 6)
      await C('assets', {
        kind: 'PORTATIL',
        description: `Portátil ${R.pick(['14"', '15"'])}`,
        serial: `SN${100200 + i * 37}`,
        value: 850,
        employeeId: logistics.includes(e) ? null : e.id,
        assignedAt: logistics.includes(e) ? null : iso(e.hire_date),
      });
    if (!logistics.includes(e))
      await C('assets', { kind: 'TELEMOVEL', description: 'Smartphone', serial: `IMEI35${2000000 + i * 113}`, value: 320, employeeId: e.id, assignedAt: iso(e.hire_date) });
    else await C('assets', { kind: 'EPI', description: 'Calçado de segurança e colete', value: 85, employeeId: e.id, assignedAt: addDays(today, -40) });
  }
  for (const [i, v] of veh.entries())
    await C('assets', {
      kind: 'VIATURA',
      description: `Viatura ${v.plate}`,
      plate: v.plate,
      vehicleId: v.id,
      value: 28000,
      employeeId: sellers[i]?.id ?? null,
      privateUse: !!sellers[i],
    });
  // saída com equipamento por devolver
  const leaver = await d.core.rows<Row>(sql`select id from employees where company_id = ${companyId} and termination_date is not null and termination_date < ${today} limit 1`);
  if (leaver[0]) {
    await d.core.rows(sql`update employees set exit_reason = 'FIM_CONTRATO' where id = ${leaver[0].id}`);
    await C('assets', { kind: 'CARTAO', description: 'Cartão de combustível', serial: 'FC-0042', employeeId: leaver[0].id, assignedAt: addDays(today, -500) });
  }

  // ── compliance ──
  const pols: Array<[string, string, string]> = [
    ['Regulamento interno', 'Geral', 'Regras de funcionamento, horários, assiduidade e utilização de equipamentos.'],
    ['Código de boa conduta para prevenção do assédio', 'Ética', 'Obrigatório em empresas com 7 ou mais trabalhadores (art. 127.º, n.º 1, al. k) do CT).'],
    ['Política de proteção de dados dos colaboradores', 'RGPD', 'Que dados são tratados, para quê, durante quanto tempo e como exercer os direitos.'],
    ['Política de teletrabalho', 'Organização', 'Elegibilidade, horário, equipamentos e compensação de despesas (art. 168.º CT).'],
    ['Política de despesas e deslocações', 'Financeiro', 'Limites, aprovações e documentos necessários para reembolso.'],
  ];
  for (const [i, [title, category, body]] of pols.entries()) {
    const p = await C('policies', { title, category, version: '1.0', effective: `${year - (i < 2 ? 1 : 0)}-0${1 + i}-01`, body, requiresAck: true });
    await d.wf.ack(
      ctx,
      user,
      p.id,
      emps.slice(0, Math.max(1, emps.length - i * 2)).map((e) => e.id),
    );
  }
  for (let m = 1; m < Number(today.slice(5, 7)); m++) {
    const p = `${year}-${String(m).padStart(2, '0')}`;
    for (const k of ['DMR', 'DRSS', 'TSU', 'IRS'])
      await d.core.rows(sql`insert into hr_obligations_done (company_id, key, user_id) values (${companyId}, ${`${k}:${p}`}, ${user.id}) on conflict do nothing`);
  }
  for (const k of [`DRT:${year}`, `RU:${year}`, `MF:${year}`, `SN:${year}`])
    await d.core.rows(sql`insert into hr_obligations_done (company_id, key, user_id) values (${companyId}, ${k}, ${user.id}) on conflict do nothing`);

  // orçamento de pessoal
  for (const dn of deptNames) {
    const members = emps.filter((e) => (e.department || 'Geral') === dn);
    const cost = members.reduce((t, e) => t + Number(e.base_salary) * 1.2375 * 14 + Number(e.meal_allowance_daily ?? 0) * 22 * 11, 0);
    for (const y of [year, year + 1])
      await C('budget', { year: y, costCenterId: ccIds[dn], department: dn, headcount: members.length + (y > year ? 1 : 0), amount: Math.round(cost * (y > year ? 1.08 : 1.02)) });
  }
  return { departments: deptNames.length + 1, positions: titles.length + 2, candidates: cands.length + 1 };
}
