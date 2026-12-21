import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { hrPeopleSettings, hrSettings } from '../../database/schema';
import { eachDay, isBusinessDay, nationalHolidays } from '../hr/payroll-calc';

export type Row = Record<string, any>;
export const num = (v: unknown) => Number(v ?? 0) || 0;
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
export const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
export const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
export const camelRow = (r: Row) => Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v]));

/** Array JS → array Postgres (o drizzle expande arrays em listas ($1,$2), não em arrays). */
export const pgArr = (xs: readonly unknown[] | null | undefined, type: 'uuid' | 'text' = 'text'): SQL =>
  xs && xs.length
    ? sql`array[${sql.join(
        xs.map((x) => sql`${x}`),
        sql`, `,
      )}]::${sql.raw(type)}[]`
    : sql`array[]::${sql.raw(type)}[]`;

export const hm2min = (s: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const min2hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.round(n % 60)).padStart(2, '0')}`;

/**
 * Regras por omissão. Os valores legais (ajudas de custo, km, limites) devem ser confirmados com a legislação em vigor
 * e podem ser alterados em RH › Compliance e configurações.
 */
export const DEFAULT_RULES = {
  workdayStart: '09:00',
  dailyHours: 8,
  toleranceMin: 10,
  /** Trabalho suplementar (Código do Trabalho, art. 268.º): dia útil 25% na 1.ª hora e 37,5% nas seguintes; descanso e feriado 50% */
  overtimeFirstHourPct: 25,
  overtimeNextHoursPct: 37.5,
  overtimeRestDayPct: 50,
  /** Acima de 100 horas por ano (Lei 13/2023 — Agenda do Trabalho Digno): 50% / 75% em dia útil e 100% em descanso ou feriado */
  overtimeHighThreshold: 100,
  overtimeHighFirstPct: 50,
  overtimeHighNextPct: 75,
  overtimeHighRestPct: 100,
  /** Limite anual de trabalho suplementar (art. 228.º): 175 h em micro e pequenas empresas, 150 h em médias e grandes */
  overtimeAnnualLimit: 175,
  /** Ajudas de custo por dia (valores de referência isentos até ao limite legal) e compensação por km em viatura própria */
  travelDailyNational: 50.2,
  travelDailyIntl: 89.35,
  kmRate: 0.4,
  /** Formação contínua mínima por ano (art. 131.º) */
  trainingHoursYear: 40,
  /** Período experimental por omissão (art. 112.º): 90 dias */
  probationDays: 90,
  contractAlertDays: 60,
  docAlertDays: 30,
  /** Exames de saúde periódicos (meses) */
  medicalExamMonths: 24,
  /** Aumento salarial de referência para as simulações (%) */
  salaryIncreasePct: 3,
  // RMMG de referência (confirmar o valor em vigor no decreto-lei anual)
  minimumWage: 920,
  reviewCriteria: ['Qualidade do trabalho', 'Produtividade', 'Trabalho em equipa', 'Iniciativa', 'Assiduidade e pontualidade', 'Orientação para o cliente'],
  companyValues: ['Rigor', 'Espírito de equipa', 'Foco no cliente', 'Inovação', 'Integridade'],
  onboarding: [
    { title: 'Contrato de trabalho assinado', owner: 'RH', offset: -3 },
    { title: 'Comunicação de admissão à Segurança Social', owner: 'RH', offset: -1 },
    { title: 'Inscrição no seguro de acidentes de trabalho', owner: 'RH', offset: -1 },
    { title: 'Posto de trabalho, equipamento e acessos preparados', owner: 'Chefia', offset: -1 },
    { title: 'Receção e apresentação à equipa', owner: 'Chefia', offset: 0 },
    { title: 'Entrega do regulamento interno e políticas', owner: 'RH', offset: 0 },
    { title: 'Formação de segurança e saúde no trabalho', owner: 'SST', offset: 2 },
    { title: 'Exame de admissão (medicina do trabalho)', owner: 'SST', offset: 10 },
    { title: 'Ponto de situação do 1.º mês', owner: 'Chefia', offset: 30 },
    { title: 'Avaliação do período experimental', owner: 'Chefia', offset: 80 },
  ],
  offboarding: [
    { title: 'Carta de cessação / acordo registado', owner: 'RH', offset: -15 },
    { title: 'Cálculo de férias, subsídios e créditos finais', owner: 'RH', offset: -5 },
    { title: 'Devolução de equipamentos e viatura', owner: 'Chefia', offset: 0 },
    { title: 'Cancelar acessos e contas', owner: 'Informática', offset: 0 },
    { title: 'Entrevista de saída', owner: 'RH', offset: 0 },
    { title: 'Declaração de situação de desemprego / certificado de trabalho', owner: 'RH', offset: 5 },
  ],
};
export const DEFAULT_AUTOMATIONS = {
  /** Ao aprovar um pedido de férias/ausência, cria a ausência (entra no processamento salarial) */
  leaveToAbsence: true,
  /** Ao contratar (candidato → colaborador), cria as tarefas de acolhimento */
  onboardingOnHire: true,
  /** Ao registar a saída, cria as tarefas de saída */
  offboardingOnExit: true,
  /** Regista o contrato e a remuneração inicial na admissão */
  contractOnHire: true,
  /** Trabalho suplementar, prémios e ajudas de custo aprovados entram no processamento do mês */
  overtimeToPayroll: true,
  bonusesToPayroll: true,
  travelToPayroll: true,
  /** Mantém o histórico de remunerações quando o vencimento muda na ficha */
  salaryHistory: true,
  /** Assiduidade calculada pelo turno da escala */
  attendanceFromRoster: true,
};
export type PeopleSettings = { rules: typeof DEFAULT_RULES; automations: typeof DEFAULT_AUTOMATIONS };

export const CONTRACT_KINDS: Record<string, string> = {
  SEM_TERMO: 'Sem termo',
  TERMO_CERTO: 'Termo certo',
  TERMO_INCERTO: 'Termo incerto',
  ESTAGIO: 'Estágio',
  TEMPO_PARCIAL: 'Tempo parcial',
  OUTRO: 'Outro',
};
export const EXIT_REASONS: Record<string, string> = {
  DENUNCIA: 'Denúncia pelo trabalhador',
  MUTUO_ACORDO: 'Revogação por mútuo acordo',
  FIM_CONTRATO: 'Caducidade (fim do contrato a termo)',
  DESPEDIMENTO: 'Despedimento',
  PERIODO_EXPERIMENTAL: 'Denúncia no período experimental',
  REFORMA: 'Reforma',
  OUTRO: 'Outro',
};

@Injectable()
export class PeopleCore {
  constructor(
    @InjectDb() readonly db: Database,
    readonly audit: AuditService,
  ) {}

  rows<T = any>(q: SQL, tx: Tx = this.db): Promise<T[]> {
    return tx.execute(q).then((r) => r.rows as T[]);
  }

  log(ctx: CompanyContext, user: AuthUser, action: string, entity: string, entityId: string, data?: Record<string, unknown>) {
    return this.audit.log({ companyId: ctx.companyId, userId: user.id, action, entity: `rh.${entity}`, entityId, data });
  }

  async settings(companyId: string, tx: Tx = this.db): Promise<PeopleSettings> {
    const [s] = await tx.select().from(hrPeopleSettings).where(eq(hrPeopleSettings.companyId, companyId));
    return {
      rules: { ...DEFAULT_RULES, ...((s?.rules as any) ?? {}) },
      automations: { ...DEFAULT_AUTOMATIONS, ...((s?.automations as any) ?? {}) },
    };
  }

  async nextNumber(tx: Tx, table: string, companyId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:${table}`}))`);
    const [{ n }] = await this.rows<{ n: number }>(sql`select coalesce(max(number), 0)::int + 1 n from ${sql.raw(table)} where company_id = ${companyId}`, tx);
    return n;
  }

  /** Feriados nacionais + feriados adicionais da empresa (municipais…) */
  async holidays(companyId: string, years: number[], tx: Tx = this.db) {
    const [s] = await tx.select({ extra: hrSettings.extraHolidays }).from(hrSettings).where(eq(hrSettings.companyId, companyId));
    return new Set<string>([...years.flatMap((y) => nationalHolidays(y)), ...(((s?.extra as string[]) ?? []) as string[])]);
  }

  /** Dias úteis entre duas datas (inclusive) */
  async businessDays(companyId: string, from: string, to: string, tx: Tx = this.db) {
    if (!from || !to || to < from) return 0;
    const years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])];
    const hol = await this.holidays(companyId, years, tx);
    return eachDay(from, to).filter((d) => isBusinessDay(d, hol)).length;
  }

  /** Valor hora: (retribuição mensal × 12) / (52 × horas semanais) — art. 271.º do Código do Trabalho */
  hourlyRate(baseSalary: unknown, weeklyHours: unknown) {
    const h = num(weeklyHours) || 40;
    return (num(baseSalary) * 12) / (52 * h);
  }

  /** Valor do trabalho suplementar */
  overtimeAmount(s: PeopleSettings, hourly: number, hours: number, kind: string, hoursBeforeInYear = 0) {
    const R = s.rules;
    const high = hoursBeforeInYear >= R.overtimeHighThreshold;
    if (kind === 'DESCANSO' || kind === 'FERIADO') return r2(hours * hourly * (1 + (high ? R.overtimeHighRestPct : R.overtimeRestDayPct) / 100));
    // dia útil: 1.ª hora com um acréscimo, as seguintes com outro (aplicado por dia)
    const first = Math.min(1, hours);
    const rest = Math.max(0, hours - 1);
    const p1 = high ? R.overtimeHighFirstPct : R.overtimeFirstHourPct;
    const p2 = high ? R.overtimeHighNextPct : R.overtimeNextHoursPct;
    return r2(first * hourly * (1 + p1 / 100) + rest * hourly * (1 + p2 / 100));
  }

  /** Colaborador da empresa (ou erro) */
  async employee(companyId: string, id: string, tx: Tx = this.db) {
    const [e] = await this.rows<Row>(sql`select * from employees where id = ${id} and company_id = ${companyId}`, tx);
    return e ?? null;
  }
}
