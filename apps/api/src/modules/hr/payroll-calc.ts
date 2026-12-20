/**
 * Cálculo do recibo de vencimento (Portugal) — função pura, sem acesso à base de dados.
 *
 * Regras implementadas (simplificadas; confirmar com o contabilista certificado):
 *  - Vencimento base; admissão/cessação a meio do mês → proporcional (base/30 por dia de calendário).
 *  - Faltas injustificadas: desconto de base/30 por dia útil. Baixa e licença parental: base/30 por dia de calendário
 *    (a remuneração é paga pela Segurança Social).
 *  - Subsídio de refeição por dia útil efetivamente trabalhado (excluem-se feriados, férias e ausências);
 *    a parte acima do limite diário de isenção é sujeita a IRS e TSU.
 *  - Subsídio de férias (mês configurável, por omissão junho) e de Natal (por omissão novembro), ou em duodécimos.
 *    No ano de admissão são proporcionais aos meses de trabalho.
 *  - TSU: trabalhador 11 %, entidade empregadora 23,75 % (configuráveis por colaborador).
 *  - Retenção de IRS (modelo em vigor desde 2023): R × taxa − parcela a abater − dependentes × parcela por dependente.
 *    Subsídios pagos por inteiro: retenção autónoma (tabela aplicada ao valor do subsídio).
 *    Duodécimos: taxa efetiva da remuneração mensal aplicada ao duodécimo.
 *    Taxa fixa opcional por colaborador.
 */
import Decimal from 'decimal.js';

export type AbsenceType = 'FERIAS' | 'FALTA_JUSTIFICADA' | 'FALTA_INJUSTIFICADA' | 'BAIXA' | 'LICENCA_PARENTAL' | 'OUTRA';

export const ABSENCE_TYPES: Record<AbsenceType, string> = {
  FERIAS: 'Férias',
  FALTA_JUSTIFICADA: 'Falta justificada',
  FALTA_INJUSTIFICADA: 'Falta injustificada',
  BAIXA: 'Baixa médica',
  LICENCA_PARENTAL: 'Licença parental',
  OUTRA: 'Outra',
};

export interface IrsBracket {
  upTo: Decimal.Value | null;
  rate: Decimal.Value;
  deduction: Decimal.Value;
  dependentDeduction: Decimal.Value;
}

export interface PayrollEmployee {
  baseSalary: Decimal.Value;
  mealAllowanceDaily: Decimal.Value;
  mealAllowanceType: 'CASH' | 'CARD' | string;
  irsDependents: number;
  irsFixedRate: Decimal.Value | null;
  socialSecurityRate: Decimal.Value;
  employerSocialSecurityRate: Decimal.Value;
  subsidyMode: 'FULL' | 'TWELFTHS' | string;
  hireDate: string;
  terminationDate: string | null;
  weeklyHours?: Decimal.Value;
  /** Subsídios e abonos fixos mensais (contrato coletivo / contrato individual) */
  allowances?: EmployeeAllowance[] | null;
}

// ─────────────── subsídios e abonos (CCT) ───────────────

export type AllowanceCode = 'FALHAS' | 'IHT' | 'DIUT' | 'TURNO' | 'NOTURNO' | 'RISCO' | 'FRIO' | 'CHEFIA' | 'ASSID' | 'TRANSP' | 'OUTRO';

export interface EmployeeAllowance {
  code: AllowanceCode | string;
  /** Valor mensal (nas diuturnidades: valor de cada diuturnidade) */
  amount: string;
  /** Diuturnidades: quantas */
  quantity?: number;
  /** IHT: SEM_LIMITES | ALARGAMENTO | ACORDADO (art. 219.º CT) */
  modality?: string;
  /** Outro: descrição e sujeição */
  description?: string;
  irs?: boolean;
  ss?: boolean;
  /** Prémio de assiduidade: perde-se com faltas injustificadas no mês */
  lostOnUnjustified?: boolean;
}

export interface AllowanceType {
  code: AllowanceCode;
  label: string;
  irs: boolean;
  ss: boolean;
  /** IRS: isento até esta % da remuneração mensal fixa */
  irsExemptPctOfBase?: number;
  /** Entra na base do subsídio de férias (art. 264.º, n.º 2 CT: prestações do modo específico de execução do trabalho) */
  inHoliday: boolean;
  /** Entra na base do subsídio de Natal (art. 262.º, n.º 1 CT: retribuição base e diuturnidades) */
  inChristmas: boolean;
  legal: string;
  hint: string;
}

export const ALLOWANCE_TYPES: AllowanceType[] = [
  {
    code: 'FALHAS',
    label: 'Abono para falhas (quebras de caixa)',
    irs: true,
    ss: true,
    irsExemptPctOfBase: 5,
    inHoliday: true,
    inChristmas: false,
    legal: 'CIRS art. 2.º, n.º 3, al. c): só é tributado em IRS na parte que exceda 5% da remuneração mensal fixa.',
    hint: 'Para quem movimenta dinheiro (cobranças a clientes, caixa, tesouraria). O valor costuma estar fixado no contrato coletivo.',
  },
  {
    code: 'IHT',
    label: 'Isenção de horário de trabalho',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal:
      'CT arts. 218.º, 219.º e 265.º: exige acordo escrito; sem valor no contrato coletivo, mínimo de 1 hora suplementar por dia (2 horas por semana no período normal acordado).',
    hint: 'O mínimo legal é calculado com o valor-hora do art. 271.º CT [(base × 12) ÷ (52 × horas semanais)] e o acréscimo de 25% da 1.ª hora suplementar.',
  },
  {
    code: 'DIUT',
    label: 'Diuturnidades',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: true,
    legal: 'CT art. 262.º, n.º 2, al. b): prestação por antiguidade prevista no contrato coletivo; integra os subsídios de férias e de Natal.',
    hint: 'Indique quantas diuturnidades já venceu e o valor de cada uma (o contrato coletivo define os anos e o valor).',
  },
  {
    code: 'TURNO',
    label: 'Subsídio de turno',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal: 'CT arts. 220.º a 222.º: trabalho por turnos rotativos; valor fixado no contrato coletivo.',
    hint: 'Normalmente uma percentagem do vencimento base, conforme o regime de turnos.',
  },
  {
    code: 'NOTURNO',
    label: 'Trabalho noturno (fixo mensal)',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal: 'CT art. 266.º: acréscimo de 25% sobre o trabalho prestado em período noturno, salvo regime do contrato coletivo.',
    hint: 'Use quando o trabalho noturno é regular; horas pontuais lançam-se no processamento como ajuste.',
  },
  {
    code: 'RISCO',
    label: 'Subsídio de risco / penosidade',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal: 'Previsto em contratos coletivos para funções perigosas, insalubres ou penosas.',
    hint: 'Ex.: manuseamento de produtos perigosos, trabalho em altura.',
  },
  {
    code: 'FRIO',
    label: 'Subsídio de frio (câmaras frigoríficas)',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal: 'Previsto nos contratos coletivos do comércio e da distribuição alimentar para trabalho em câmaras frigoríficas.',
    hint: 'Para quem trabalha regularmente em frio negativo ou refrigerado.',
  },
  {
    code: 'CHEFIA',
    label: 'Subsídio de chefia / função',
    irs: true,
    ss: true,
    inHoliday: true,
    inChristmas: false,
    legal: 'Retribuição pelo exercício de funções de chefia ou coordenação (contrato coletivo ou individual).',
    hint: 'Ex.: chefe de equipa, encarregado, responsável de loja.',
  },
  {
    code: 'ASSID',
    label: 'Prémio de assiduidade',
    irs: true,
    ss: true,
    inHoliday: false,
    inChristmas: false,
    legal: 'Prémio previsto em vários contratos coletivos; em regra perde-se no mês com faltas injustificadas.',
    hint: 'Marque «perde-se com faltas injustificadas» para o processamento o retirar automaticamente.',
  },
  {
    code: 'TRANSP',
    label: 'Subsídio de transporte',
    irs: true,
    ss: true,
    inHoliday: false,
    inChristmas: false,
    legal: 'Valor fixo mensal pago pela deslocação casa–trabalho: é retribuição sujeita a IRS e Segurança Social.',
    hint: 'Deslocações em serviço pagam-se como ajudas de custo ou km, não aqui.',
  },
  {
    code: 'OUTRO',
    label: 'Outro subsídio',
    irs: true,
    ss: true,
    inHoliday: false,
    inChristmas: false,
    legal: 'Defina a descrição e se é sujeito a IRS e Segurança Social.',
    hint: 'Ex.: subsídio de línguas, de condução, de disponibilidade.',
  },
];

const ALLOWANCE_BY_CODE = new Map(ALLOWANCE_TYPES.map((t) => [t.code as string, t]));

/** Valor-hora (art. 271.º CT): (retribuição mensal × 12) ÷ (52 × período normal de trabalho semanal). */
export function hourlyRate(baseSalary: Decimal.Value, weeklyHours: Decimal.Value = 40) {
  const h = D(weeklyHours);
  return h.gt(0) ? D(baseSalary).mul(12).div(h.mul(52)) : new Decimal(0);
}

/** Mínimo legal da retribuição por isenção de horário (art. 265.º CT), por mês. */
export function ihtMinimum(baseSalary: Decimal.Value, weeklyHours: Decimal.Value = 40, modality = 'SEM_LIMITES') {
  const hour = hourlyRate(baseSalary, weeklyHours).mul(1.25); // 1.ª hora suplementar em dia útil: +25% (art. 268.º)
  const hoursPerWeek = modality === 'ACORDADO' ? 2 : 5; // 1 h/dia útil (5 dias) ou 2 h/semana
  return r2(hour.mul(hoursPerWeek).mul(52).div(12));
}

/** Valor mensal do subsídio (antes de proporcionais). */
export function allowanceMonthly(a: EmployeeAllowance) {
  const v = D(a.amount || 0);
  return a.code === 'DIUT' ? v.mul(Math.max(0, Number(a.quantity ?? 1) || 0)) : v;
}

export function allowanceLabel(a: EmployeeAllowance) {
  const t = ALLOWANCE_BY_CODE.get(a.code);
  if (a.code === 'OUTRO') return a.description?.trim() || 'Outro subsídio';
  if (a.code === 'DIUT') return `Diuturnidades (${a.quantity ?? 1})`;
  return t?.label ?? a.code;
}

/** Avisos de validação da ficha (mínimos legais, limites de isenção). */
export function allowanceWarnings(e: { baseSalary: Decimal.Value; weeklyHours?: Decimal.Value; allowances?: EmployeeAllowance[] | null }) {
  const out: string[] = [];
  const base = D(e.baseSalary || 0);
  for (const a of e.allowances ?? []) {
    const v = allowanceMonthly(a);
    if (a.code === 'IHT') {
      const min = ihtMinimum(base, e.weeklyHours ?? 40, a.modality);
      if (v.lt(min))
        out.push(`Isenção de horário: ${v.toFixed(2)} € é inferior ao mínimo legal de ${min.toFixed(2)} € (art. 265.º CT), salvo valor diferente no contrato coletivo.`);
    }
    if (a.code === 'FALHAS' && base.gt(0)) {
      const lim = r2(base.mul(0.05));
      if (v.gt(lim)) out.push(`Abono para falhas: ${v.minus(lim).toFixed(2)} € acima de 5% do vencimento (${lim.toFixed(2)} €) é tributado em IRS.`);
    }
  }
  return out;
}

export interface PayrollSettings {
  mealExemptCash: Decimal.Value;
  mealExemptCard: Decimal.Value;
  holidaySubsidyMonth: number;
  christmasSubsidyMonth: number;
  extraHolidays: string[];
}

export interface Adjustment {
  description: string;
  amount: Decimal.Value;
  /** sujeito a IRS */
  irs: boolean;
  /** sujeito a TSU */
  ss: boolean;
}

export interface PayslipItem {
  code: string;
  description: string;
  kind: 'EARNING' | 'DEDUCTION' | 'INFO';
  quantity: string | null;
  amount: string;
}

export interface PayslipResult {
  items: PayslipItem[];
  workedDays: number;
  grossTotal: string;
  irsBase: string;
  ssBase: string;
  irs: string;
  ss: string;
  otherDeductions: string;
  net: string;
  employerSs: string;
  warnings: string[];
}

// ─────────────── calendário ───────────────

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(s + 'T00:00:00Z');

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher) */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const shift = (s: string, days: number) => {
  const d = utc(s);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
};

/** Feriados nacionais obrigatórios (art. 234.º do Código do Trabalho) */
export function nationalHolidays(year: number): string[] {
  const easter = easterSunday(year);
  const fixed = ['01-01', '04-25', '05-01', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'].map((md) => `${year}-${md}`);
  return [...fixed, shift(easter, -2), easter, shift(easter, 60)].sort();
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = shift(d, 1)) out.push(d);
  return out;
}

export function isBusinessDay(day: string, holidays: Set<string>) {
  const wd = utc(day).getUTCDay();
  return wd !== 0 && wd !== 6 && !holidays.has(day);
}

export function monthRange(year: number, month: number) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from, to: `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`, days: last };
}

// ─────────────── IRS ───────────────

/** Retenção mensal pela tabela: R × taxa − parcela a abater − dependentes × parcela por dependente (≥ 0). */
export function irsWithholding(r: Decimal.Value, brackets: IrsBracket[], dependents: number): Decimal {
  const R = new Decimal(r);
  if (R.lte(0) || !brackets.length) return new Decimal(0);
  const sorted = [...brackets].sort((a, b) => (a.upTo == null ? 1 : b.upTo == null ? -1 : new Decimal(a.upTo).cmp(b.upTo)));
  const b = sorted.find((x) => x.upTo == null || R.lte(x.upTo)) ?? sorted[sorted.length - 1];
  const value = R.mul(b.rate).div(100).minus(b.deduction).minus(new Decimal(b.dependentDeduction).mul(dependents));
  return Decimal.max(value, 0).toDecimalPlaces(2, Decimal.ROUND_DOWN);
}

// ─────────────── recibo ───────────────

const D = (v: Decimal.Value | null | undefined) => new Decimal(v ?? 0);
const r2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Meses (inteiros ou parciais) de contrato num ano até ao mês indicado, para proporcionais de subsídios. */
function monthsInYear(year: number, hireDate: string, uptoMonth = 12) {
  const hire = utc(hireDate);
  if (hire.getUTCFullYear() < year) return uptoMonth;
  if (hire.getUTCFullYear() > year) return 0;
  return Math.max(0, uptoMonth - hire.getUTCMonth());
}

export function computePayslip(params: {
  year: number;
  month: number;
  employee: PayrollEmployee;
  absences: Array<{ type: string; startDate: string; endDate: string }>;
  settings: PayrollSettings;
  brackets: IrsBracket[];
  adjustments?: Adjustment[];
}): PayslipResult | null {
  const { year, month, employee: e, settings } = params;
  const warnings: string[] = [];
  const range = monthRange(year, month);
  const from = e.hireDate > range.from ? e.hireDate : range.from;
  const to = e.terminationDate && e.terminationDate < range.to ? e.terminationDate : range.to;
  if (from > to) return null; // sem contrato neste mês

  const holidays = new Set([...nationalHolidays(year), ...settings.extraHolidays]);
  const base = D(e.baseSalary);
  const daily = base.div(30);
  const items: PayslipItem[] = [];
  const add = (code: string, description: string, amount: Decimal, kind: PayslipItem['kind'] = 'EARNING', quantity: Decimal.Value | null = null) => {
    if (amount.isZero() && kind !== 'INFO') return;
    items.push({ code, description, kind, quantity: quantity == null ? null : new Decimal(quantity).toString(), amount: r2(amount).toFixed(2) });
  };

  // Vencimento base (proporcional se o contrato começa/acaba a meio do mês)
  const fullMonth = from === range.from && to === range.to;
  const calendarDays = eachDay(from, to).length;
  const basePaid = fullMonth ? base : r2(daily.mul(Math.min(30, calendarDays)));
  add('BASE', fullMonth ? 'Vencimento base' : `Vencimento base (${calendarDays} dias)`, basePaid, 'EARNING', fullMonth ? null : calendarDays);
  if (e.terminationDate && e.terminationDate <= range.to) warnings.push('Cessação de contrato neste mês: calcule férias e subsídios proporcionais e compensação.');

  // Ausências no período
  const absenceDays = new Map<string, string>();
  for (const a of params.absences) {
    const s = a.startDate > from ? a.startDate : from;
    const t = a.endDate < to ? a.endDate : to;
    if (s > t) continue;
    for (const d of eachDay(s, t)) absenceDays.set(d, a.type);
  }
  const countBy = (type: string, businessOnly: boolean) => [...absenceDays.entries()].filter(([d, t]) => t === type && (!businessOnly || isBusinessDay(d, holidays))).length;
  const unjustified = countBy('FALTA_INJUSTIFICADA', true);
  const sick = countBy('BAIXA', false);
  const parental = countBy('LICENCA_PARENTAL', false);
  const vacation = countBy('FERIAS', true);
  let absenceDeduction = new Decimal(0);
  if (unjustified) {
    const v = r2(daily.mul(unjustified));
    add('FALTAS', 'Faltas injustificadas', v.neg(), 'EARNING', unjustified);
    absenceDeduction = absenceDeduction.plus(v);
  }
  if (sick) {
    const v = r2(daily.mul(sick));
    add('BAIXA', 'Baixa médica (paga pela Segurança Social)', v.neg(), 'EARNING', sick);
    absenceDeduction = absenceDeduction.plus(v);
  }
  if (parental) {
    const v = r2(daily.mul(parental));
    add('LICPAR', 'Licença parental (paga pela Segurança Social)', v.neg(), 'EARNING', parental);
    absenceDeduction = absenceDeduction.plus(v);
  }
  if (absenceDeduction.gt(basePaid)) absenceDeduction = basePaid;
  if (vacation) add('FERIAS', 'Dias de férias gozados', new Decimal(0), 'INFO', vacation);

  // Subsídios e abonos fixos (contrato coletivo)
  const factor = base.gt(0) ? basePaid.div(base) : new Decimal(fullMonth ? 1 : Math.min(30, calendarDays) / 30);
  let allowEarn = new Decimal(0);
  let allowIrs = new Decimal(0);
  let allowSs = new Decimal(0);
  let holidayExtra = new Decimal(0); // entra no subsídio de férias
  let christmasExtra = new Decimal(0); // entra no subsídio de Natal
  for (const a of e.allowances ?? []) {
    const t = ALLOWANCE_BY_CODE.get(a.code);
    const monthly = allowanceMonthly(a);
    if (!t || monthly.lte(0)) continue;
    if (t.inHoliday) holidayExtra = holidayExtra.plus(monthly);
    if (t.inChristmas) christmasExtra = christmasExtra.plus(monthly);
    if (a.code === 'ASSID' && a.lostOnUnjustified !== false && unjustified > 0) {
      add('SUB_' + a.code, `${allowanceLabel(a)} — perdido (faltas injustificadas)`, new Decimal(0), 'INFO');
      continue;
    }
    const v = r2(monthly.mul(factor));
    if (v.lte(0)) continue;
    add('SUB_' + a.code, allowanceLabel(a), v);
    allowEarn = allowEarn.plus(v);
    const irs = a.code === 'OUTRO' ? a.irs !== false : t.irs;
    const ss = a.code === 'OUTRO' ? a.ss !== false : t.ss;
    if (irs) {
      const taxable = t.irsExemptPctOfBase ? Decimal.max(v.minus(r2(base.mul(t.irsExemptPctOfBase).div(100))), 0) : v;
      allowIrs = allowIrs.plus(taxable);
      if (t.irsExemptPctOfBase && taxable.lt(v)) add('SUB_ISENTO', `${allowanceLabel(a)}: isento de IRS`, v.minus(taxable), 'INFO');
    }
    if (ss) allowSs = allowSs.plus(v);
  }

  // Dias úteis trabalhados e subsídio de refeição
  const workedDays = eachDay(from, to).filter((d) => isBusinessDay(d, holidays) && !absenceDays.has(d)).length;
  const mealDaily = D(e.mealAllowanceDaily);
  const exemptLimit = D(e.mealAllowanceType === 'CASH' ? settings.mealExemptCash : settings.mealExemptCard);
  const mealTotal = r2(mealDaily.mul(workedDays));
  const mealTaxable = r2(Decimal.max(mealDaily.minus(exemptLimit), 0).mul(workedDays));
  if (mealTotal.gt(0)) add('SREF', `Subsídio de refeição (${e.mealAllowanceType === 'CASH' ? 'dinheiro' : 'cartão'})`, mealTotal, 'EARNING', workedDays);
  if (mealTaxable.gt(0)) add('SREF_TRIB', 'Subsídio de refeição sujeito a IRS/TSU', mealTaxable, 'INFO');

  // Subsídios de férias e de Natal
  let subsidyFull = new Decimal(0); // pagos por inteiro (retenção autónoma)
  let subsidyTwelfths = new Decimal(0);
  const holidayBase = base.plus(holidayExtra);
  const christmasBase = base.plus(christmasExtra);
  if (e.subsidyMode === 'TWELFTHS') {
    const tf = r2(holidayBase.div(12));
    const tn = r2(christmasBase.div(12));
    add('SFER12', 'Duodécimo do subsídio de férias', tf);
    add('SNAT12', 'Duodécimo do subsídio de Natal', tn);
    subsidyTwelfths = tf.plus(tn);
  } else {
    if (month === settings.holidaySubsidyMonth) {
      const m = monthsInYear(year, e.hireDate);
      const v = r2(holidayBase.mul(Math.min(m, 12)).div(12));
      add('SFER', m < 12 ? `Subsídio de férias (proporcional ${m}/12)` : 'Subsídio de férias', v);
      subsidyFull = subsidyFull.plus(v);
    }
    if (month === settings.christmasSubsidyMonth) {
      const m = monthsInYear(year, e.hireDate);
      const v = r2(christmasBase.mul(Math.min(m, 12)).div(12));
      add('SNAT', m < 12 ? `Subsídio de Natal (proporcional ${m}/12)` : 'Subsídio de Natal', v);
      subsidyFull = subsidyFull.plus(v);
    }
  }

  // Ajustes manuais (prémios, horas extra, adiantamentos...)
  let adjIrs = new Decimal(0);
  let adjSs = new Decimal(0);
  let adjEarnings = new Decimal(0);
  let otherDeductions = new Decimal(0);
  for (const a of params.adjustments ?? []) {
    const v = r2(D(a.amount));
    if (v.isZero()) continue;
    if (v.lt(0) && !a.irs && !a.ss) {
      add('DESC', a.description, v.abs(), 'DEDUCTION');
      otherDeductions = otherDeductions.plus(v.abs());
      continue;
    }
    add('AJ', a.description, v);
    adjEarnings = adjEarnings.plus(v);
    if (a.irs) adjIrs = adjIrs.plus(v);
    if (a.ss) adjSs = adjSs.plus(v);
  }

  const remuneration = basePaid.minus(absenceDeduction);
  const gross = remuneration.plus(allowEarn).plus(mealTotal).plus(subsidyFull).plus(subsidyTwelfths).plus(adjEarnings);
  const ssBase = Decimal.max(remuneration.plus(allowSs).plus(mealTaxable).plus(subsidyFull).plus(subsidyTwelfths).plus(adjSs), 0);
  const R = Decimal.max(remuneration.plus(allowIrs).plus(mealTaxable).plus(adjIrs), 0);
  const irsBase = R.plus(subsidyFull).plus(subsidyTwelfths);

  // IRS
  let irs = new Decimal(0);
  if (e.irsFixedRate != null && !D(e.irsFixedRate).isZero()) {
    irs = irsBase.mul(D(e.irsFixedRate)).div(100).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  } else if (!params.brackets.length) {
    if (irsBase.gt(0)) warnings.push(`Sem tabela de retenção de IRS configurada para ${year}: retenção não calculada.`);
  } else {
    const monthly = irsWithholding(R, params.brackets, e.irsDependents);
    irs = monthly;
    // subsídios por inteiro: retenção autónoma
    if (subsidyFull.gt(0)) irs = irs.plus(irsWithholding(subsidyFull, params.brackets, e.irsDependents));
    // duodécimos: taxa efetiva da remuneração mensal
    if (subsidyTwelfths.gt(0) && R.gt(0)) irs = irs.plus(subsidyTwelfths.mul(monthly).div(R).toDecimalPlaces(2, Decimal.ROUND_DOWN));
  }

  const ss = r2(ssBase.mul(D(e.socialSecurityRate)).div(100));
  const employerSs = r2(ssBase.mul(D(e.employerSocialSecurityRate)).div(100));
  add('IRS', 'Retenção na fonte de IRS', irs, 'DEDUCTION');
  add('TSU', `Segurança Social (${D(e.socialSecurityRate).toString()} %)`, ss, 'DEDUCTION');
  const net = gross.minus(irs).minus(ss).minus(otherDeductions);
  if (net.lt(0)) warnings.push('Líquido negativo: verifique ausências e descontos.');

  return {
    items,
    workedDays,
    grossTotal: r2(gross).toFixed(2),
    irsBase: r2(irsBase).toFixed(2),
    ssBase: r2(ssBase).toFixed(2),
    irs: irs.toFixed(2),
    ss: ss.toFixed(2),
    otherDeductions: r2(otherDeductions).toFixed(2),
    net: r2(net).toFixed(2),
    employerSs: employerSs.toFixed(2),
    warnings,
  };
}
