/** Cálculos financeiros puros (sem base de dados) */
import { LedgerService, type LedgerRow, r2 } from './ledger';

const net = LedgerService.net;
const income = (rows: LedgerRow[], ...p: string[]) => -net(rows, ...p);

export type LoanLike = { principal: string | number; annualRate: string | number; firstPaymentDate: string; termMonths: number; method: string };
export type Installment = { n: number; date: string; principal: number; interest: number; payment: number; balance: number };

const addMonths = (iso: string, m: number) => {
  const [y, mo, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1 + m, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, dim));
  return t.toISOString().slice(0, 10);
};
export { addMonths };

/** Plano de amortização: prestação constante (francês) ou capital constante */
export function loanSchedule(l: LoanLike): Installment[] {
  const P = Number(l.principal);
  const i = Number(l.annualRate) / 100 / 12;
  const N = Math.max(1, l.termMonths);
  const out: Installment[] = [];
  let bal = P;
  const pay = l.method === 'CONSTANT' ? 0 : i ? (P * i) / (1 - Math.pow(1 + i, -N)) : P / N;
  for (let k = 1; k <= N; k++) {
    const interest = r2(bal * i);
    let principal = l.method === 'CONSTANT' ? r2(P / N) : r2(pay - interest);
    if (k === N) principal = r2(bal);
    bal = r2(bal - principal);
    out.push({ n: k, date: addMonths(l.firstPaymentDate, k - 1), principal, interest, payment: r2(principal + interest), balance: bal });
  }
  return out;
}

export type TaxSettings = { isSme: boolean; ircRate: string; smeRate: string; smeLimit: string; derramaPct: string };

/** IRC estimado sobre o resultado antes de impostos (taxa PME nos primeiros euros + derrama municipal) */
export function ircEstimate(rai: number, s: TaxSettings) {
  if (rai <= 0) return { irc: 0, derrama: 0, total: 0 };
  const lim = Number(s.smeLimit);
  const irc = s.isSme ? Math.min(rai, lim) * (Number(s.smeRate) / 100) + Math.max(0, rai - lim) * (Number(s.ircRate) / 100) : rai * (Number(s.ircRate) / 100);
  const derrama = rai * (Number(s.derramaPct) / 100);
  return { irc: r2(irc), derrama: r2(derrama), total: r2(irc + derrama) };
}

/** Demonstração de resultados por naturezas (SNC) a partir dos saldos */
export function incomeStatement(rows: LedgerRow[], s: TaxSettings) {
  const sales = income(rows, '71', '72');
  const cogs = net(rows, '61');
  const fse = net(rows, '62');
  const staff = net(rows, '63');
  const otherInc = income(rows, '78');
  const otherExp = net(rows, '68');
  const gross = r2(sales - cogs);
  const ebitda = r2(gross - fse - staff + otherInc - otherExp);
  const dep = net(rows, '64');
  const ebit = r2(ebitda - dep);
  const finInc = income(rows, '79');
  const finExp = net(rows, '69');
  const rai = r2(ebit + finInc - finExp);
  const tax = ircEstimate(rai, s);
  const result = r2(rai - tax.total);
  return {
    sales,
    cogs,
    gross,
    grossMarginPct: sales ? r2((gross / sales) * 100) : null,
    fse,
    staff,
    otherInc,
    otherExp,
    ebitda,
    ebitdaPct: sales ? r2((ebitda / sales) * 100) : null,
    dep,
    ebit,
    ebitPct: sales ? r2((ebit / sales) * 100) : null,
    finInc,
    finExp,
    rai,
    tax: tax.total,
    taxDetail: tax,
    result,
    netMarginPct: sales ? r2((result / sales) * 100) : null,
  };
}
export type IncomeStatement = ReturnType<typeof incomeStatement>;

/** Linhas da demonstração de resultados para mostrar */
export const IS_LINES: Array<[keyof IncomeStatement, string, 'line' | 'total' | 'pct']> = [
  ['sales', 'Vendas e serviços prestados', 'line'],
  ['cogs', 'Custo das mercadorias vendidas e das matérias consumidas', 'line'],
  ['gross', 'Margem bruta', 'total'],
  ['fse', 'Fornecimentos e serviços externos', 'line'],
  ['staff', 'Gastos com o pessoal', 'line'],
  ['otherInc', 'Outros rendimentos', 'line'],
  ['otherExp', 'Outros gastos', 'line'],
  ['ebitda', 'Resultado antes de depreciações, gastos de financiamento e impostos (EBITDA)', 'total'],
  ['dep', 'Gastos de depreciação e de amortização', 'line'],
  ['ebit', 'Resultado operacional (EBIT)', 'total'],
  ['finInc', 'Juros e rendimentos similares obtidos', 'line'],
  ['finExp', 'Juros e gastos similares suportados', 'line'],
  ['rai', 'Resultado antes de impostos', 'total'],
  ['tax', 'Imposto sobre o rendimento do período (estimado)', 'line'],
  ['result', 'Resultado líquido do período', 'total'],
];

/** Balanço (SNC simplificado). cur: saldos de classes 6–8 do ano; prior: classes 6–8 de anos anteriores */
export function balanceSheet(all: LedgerRow[], curPnl: LedgerRow[], loanCurrent: number, s: TaxSettings) {
  const pos = (v: number) => (v > 0 ? v : 0);
  const neg = (v: number) => (v < 0 ? -v : 0);
  const bs = all.filter((r) => /^[1-5]/.test(r.acc));
  const v = (...p: string[]) => net(bs, ...p);
  const allPnl = income(all, '6', '7', '8');
  const curIs = incomeStatement(curPnl, s);
  const curResult = r2(income(curPnl, '6', '7', '8'));
  const prior = r2(allPnl - curResult);
  const debt = -v('25');
  const assets = {
    tangible: v('43'),
    intangible: v('44'),
    inventories: v('3'),
    customers: pos(v('21')),
    state: pos(v('24')),
    other: pos(v('23')) + pos(v('27')),
    cash: v('1'),
  };
  const nonCurrentAssets = r2(assets.tangible + assets.intangible);
  const currentAssets = r2(assets.inventories + assets.customers + assets.state + assets.other + assets.cash);
  const equity = {
    capital: -v('51'),
    reserves: -v('55'),
    retained: r2(-v('56') + prior),
    result: curResult,
  };
  const loanLong = r2(Math.max(0, debt - loanCurrent));
  const liab = {
    loansLong: loanLong,
    suppliers: neg(v('22')),
    customerAdvances: neg(v('21')),
    state: neg(v('24')),
    loansShort: r2(debt - loanLong),
    other: neg(v('23')) + neg(v('27')),
  };
  const totalEquity = r2(equity.capital + equity.reserves + equity.retained + equity.result);
  const nonCurrentLiab = liab.loansLong;
  const currentLiab = r2(liab.suppliers + liab.customerAdvances + liab.state + liab.loansShort + liab.other);
  const totalAssets = r2(nonCurrentAssets + currentAssets);
  const totalLiab = r2(nonCurrentLiab + currentLiab);
  return {
    assets,
    nonCurrentAssets,
    currentAssets,
    totalAssets,
    equity,
    totalEquity,
    liab,
    nonCurrentLiab,
    currentLiab,
    totalLiab,
    /** Diferença (deve ser 0): ativo − capital próprio − passivo */
    difference: r2(totalAssets - totalEquity - totalLiab),
    /** Imposto estimado do ano (não incluído no balanço até ao apuramento) */
    estimatedTax: curIs.tax,
  };
}
export type BalanceSheet = ReturnType<typeof balanceSheet>;

/** Rácios financeiros a partir do balanço e da demonstração de resultados (12 meses) */
export function ratios(b: BalanceSheet, is: IncomeStatement, days: number) {
  const div = (a: number, c: number) => (c ? r2(a / c) : null);
  const pct = (a: number, c: number) => (c ? r2((a / c) * 100) : null);
  const debt = r2(b.liab.loansLong + b.liab.loansShort);
  const purchases = is.cogs + is.fse;
  return {
    currentRatio: div(b.currentAssets, b.currentLiab),
    quickRatio: div(b.currentAssets - b.assets.inventories, b.currentLiab),
    cashRatio: div(b.assets.cash, b.currentLiab),
    workingCapital: r2(b.currentAssets - b.currentLiab),
    solvency: div(b.totalEquity, b.totalLiab),
    equityRatio: pct(b.totalEquity, b.totalAssets),
    debtRatio: pct(b.totalLiab, b.totalAssets),
    gearing: div(debt, b.totalEquity),
    netDebt: r2(debt - b.assets.cash),
    netDebtToEbitda: is.ebitda > 0 ? div(debt - b.assets.cash, is.ebitda) : null,
    interestCover: is.finExp ? div(is.ebit, is.finExp) : null,
    roe: pct(is.result, b.totalEquity),
    roa: pct(is.result, b.totalAssets),
    roce: pct(is.ebit, b.totalEquity + debt),
    dso: is.sales ? Math.round((b.assets.customers / (is.sales * 1.23)) * days) : null,
    dpo: purchases ? Math.round((b.liab.suppliers / (purchases * 1.23)) * days) : null,
    dio: is.cogs ? Math.round((b.assets.inventories / is.cogs) * days) : null,
  };
}
