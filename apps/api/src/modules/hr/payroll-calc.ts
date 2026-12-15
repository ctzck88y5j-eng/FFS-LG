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
  if (e.subsidyMode === 'TWELFTHS') {
    const t = r2(base.div(12));
    add('SFER12', 'Duodécimo do subsídio de férias', t);
    add('SNAT12', 'Duodécimo do subsídio de Natal', t);
    subsidyTwelfths = t.mul(2);
  } else {
    if (month === settings.holidaySubsidyMonth) {
      const m = monthsInYear(year, e.hireDate);
      const v = r2(base.mul(Math.min(m, 12)).div(12));
      add('SFER', m < 12 ? `Subsídio de férias (proporcional ${m}/12)` : 'Subsídio de férias', v);
      subsidyFull = subsidyFull.plus(v);
    }
    if (month === settings.christmasSubsidyMonth) {
      const m = monthsInYear(year, e.hireDate);
      const v = r2(base.mul(Math.min(m, 12)).div(12));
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
  const gross = remuneration.plus(mealTotal).plus(subsidyFull).plus(subsidyTwelfths).plus(adjEarnings);
  const ssBase = Decimal.max(remuneration.plus(mealTaxable).plus(subsidyFull).plus(subsidyTwelfths).plus(adjSs), 0);
  const R = Decimal.max(remuneration.plus(mealTaxable).plus(adjIrs), 0);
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
