import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AccountingService } from '../finance/accounting';
import { AnalysisService } from '../finance/analysis';
import { LedgerService } from '../finance/ledger';
import { type BalanceSheet, type IncomeStatement, loanSchedule, ratios } from '../finance/calc';
import { OperationsService } from '../finance/operations';
import { PlanningService } from '../finance/planning';
import { addDays, addMonths, ExecCore, type ExecSettings, growth, mlabel, num, pct, r1, r2, type Row, todayIso, ym } from './core';

const prevYear = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
const div = (a: number, b: number) => (b ? r2(a / b) : null);

export type WhatIf = {
  pricePct?: number;
  volumePct?: number;
  cogsPct?: number;
  fsePct?: number;
  staffPct?: number;
  newHires?: number;
  hireCost?: number;
  capex?: number;
  newDebt?: number;
  debtRate?: number;
  dsoDays?: number;
};

/** Análises financeiras do Executive: tudo calculado a partir da contabilidade do ERP */
@Injectable()
export class ExecFinService {
  constructor(
    private readonly core: ExecCore,
    private readonly accounting: AccountingService,
    private readonly analysis: AnalysisService,
    private readonly planning: PlanningService,
    private readonly ops: OperationsService,
    private readonly ledger: LedgerService,
  ) {}

  /** Serviço da dívida nos próximos 12 meses (capital + juros) e juros dos últimos 12 */
  private async debt(companyId: string, at: string) {
    const loans = await this.ops.listLoans(companyId);
    let service = 0;
    let interest12 = 0;
    for (const l of loans) {
      for (const i of loanSchedule(l)) {
        if (i.date > at && i.date <= addDays(at, 365)) service += i.payment;
        if (i.date <= at && i.date > addDays(at, -365)) interest12 += i.interest;
      }
    }
    return { loans, service: r2(service), interest12: r2(interest12), outstanding: r2(loans.reduce((t, l) => t + l.outstanding, 0)) };
  }

  /** Vendas, gastos e resultados por ano civil (últimos n anos, o atual até hoje) */
  async years(companyId: string, n = 5) {
    const today = todayIso();
    const y0 = Number(today.slice(0, 4));
    // início da atividade: o primeiro ano só conta como completo se a faturação começou em janeiro
    const [first] = await this.core.rows<Row>(sql`select min(date)::text d from documents where company_id = ${companyId} and status = 'N'`);
    const start = first?.d ? String(first.d).slice(0, 10) : null;
    const out: Array<IncomeStatement & { year: number; partial: boolean }> = [];
    for (let y = y0 - n + 1; y <= y0; y++) {
      const is = await this.accounting.incomeStatementFor(companyId, `${y}-01-01`, y === y0 ? today : `${y}-12-31`);
      out.push({ ...is, year: y, partial: y === y0 || (!!start && start > `${y}-01-31` && start <= `${y}-12-31`) });
    }
    return out;
  }

  /** CAPEX dos últimos 12 meses (aquisições de imobilizado) */
  private async capex(companyId: string, from: string, to: string) {
    const [r] = await this.core.rows<Row>(
      sql`select coalesce(sum(value), 0)::float v from fixed_assets where company_id = ${companyId} and acquisition_date between ${from} and ${to}`,
    );
    return num(r?.v);
  }

  /** Concentração de vendas (clientes) e de compras (fornecedores) nos últimos 12 meses */
  async concentration(companyId: string, at = todayIso()) {
    const from = addDays(at, -364);
    const [cust, supp] = await Promise.all([
      this.core.rows<Row>(
        sql`select coalesce(customer_name, '—') name, sum(case when document_type = 'NC' then -net_total else net_total end)::float v from documents
            where company_id = ${companyId} and status = 'N' and document_type in ('FT','FS','FR','ND','NC') and date between ${from} and ${at} group by 1 order by 2 desc`,
      ),
      this.core
        .rows<Row>(
          sql`select coalesce(supplier_name, '—') name, sum(case when document_type = 'NC' then -net_total else net_total end)::float v from purchase_documents
            where company_id = ${companyId} and status <> 'A' and document_type in ('FT','FS','FR','ND','NC','VFT','FC') and date between ${from} and ${at} group by 1 order by 2 desc`,
        )
        .catch(() => [] as Row[]),
    ]);
    const stats = (rows: Row[]) => {
      const total = rows.reduce((t, r) => t + Math.max(0, num(r.v)), 0);
      const share = (k: number) => (total ? r1((rows.slice(0, k).reduce((t, r) => t + Math.max(0, num(r.v)), 0) / total) * 100) : 0);
      const hhi = total ? Math.round(rows.reduce((t, r) => t + Math.pow((Math.max(0, num(r.v)) / total) * 100, 2), 0)) : 0;
      return {
        total: r2(total),
        count: rows.length,
        top1: share(1),
        top5: share(5),
        top10: share(10),
        hhi,
        level: hhi > 2500 ? 'ALTA' : hhi > 1500 ? 'MODERADA' : 'BAIXA',
        top: rows.slice(0, 10).map((r) => ({ name: r.name, value: r2(num(r.v)), share: total ? r1((num(r.v) / total) * 100) : 0 })),
      };
    };
    return { customers: stats(cust), suppliers: stats(supp) };
  }

  /**
   * Indicadores de gestão do desempenho (EPM): rentabilidade, criação de valor, liquidez, dívida, crescimento e avaliação.
   * Base: últimos 12 meses até `at` e balanço nessa data.
   */
  async epm(companyId: string, at = todayIso()) {
    const s = await this.core.settings(companyId);
    const from = addDays(prevYear(at), 1);
    const [is, isPrev, bs, bsPrev, debt, conc, years, fv, capexLtm] = await Promise.all([
      this.accounting.incomeStatementFor(companyId, from, at),
      this.accounting.incomeStatementFor(companyId, prevYear(from), prevYear(at)),
      this.accounting.balanceSheetAt(companyId, at),
      this.accounting.balanceSheetAt(companyId, prevYear(at)),
      this.debt(companyId, at),
      this.concentration(companyId, at),
      this.years(companyId, 5),
      this.planning.fixedVariable(companyId, from, at),
      this.capex(companyId, from, at),
    ]);
    const ra = ratios(bs, is, 365);
    const raPrev = ratios(bsPrev, isPrev, 365);
    const t = s.taxRate / 100;
    const debtTotal = r2(bs.liab.loansLong + bs.liab.loansShort);
    const cash = bs.assets.cash;
    const netDebt = r2(debtTotal - cash);
    const equity = bs.totalEquity;
    const investedCapital = r2(equity + netDebt);
    const capitalEmployed = r2(bs.totalAssets - bs.currentLiab);
    const nopat = r2(is.ebit * (1 - t));
    const kd = debtTotal && debt.interest12 ? (debt.interest12 / debtTotal) * 100 : s.costOfDebt;
    const ke = s.costOfEquity;
    const E = Math.max(0, equity);
    const D = Math.max(0, debtTotal);
    const wacc = E + D ? r2((E / (E + D)) * ke + (D / (E + D)) * kd * (1 - t)) : ke;
    const roic = investedCapital > 0 ? r2((nopat / investedCapital) * 100) : null;
    const eva = r2(nopat - (wacc / 100) * Math.max(0, investedCapital));
    // fundo de maneio operacional e ciclo de caixa
    const opWc = r2(bs.assets.inventories + bs.assets.customers - bs.liab.suppliers);
    const opWcPrev = r2(bsPrev.assets.inventories + bsPrev.assets.customers - bsPrev.liab.suppliers);
    const ccc = ra.dso != null && ra.dio != null && ra.dpo != null ? ra.dso + ra.dio - ra.dpo : null;
    // fluxo de caixa livre (método indireto simplificado)
    const ocf = r2(is.ebitda - is.tax - (opWc - opWcPrev));
    const fcf = r2(ocf - capexLtm);
    const fcfe = r2(fcf - debt.interest12 * (1 - t));
    // crescimento
    const full = years.filter((y) => !y.partial && y.sales > 0);
    const cagr = full.length >= 2 ? r2((Math.pow(full[full.length - 1].sales / full[0].sales, 1 / (full.length - 1)) - 1) * 100) : null;
    const roe = ra.roe;
    const sgr = roe != null ? r2(roe * (1 - s.payoutPct / 100)) : null;
    // custo de oportunidade
    const monthlyCosts = (is.cogs + is.fse + is.staff + is.otherExp) / 12;
    const idleCash = Math.max(0, cash - monthlyCosts);
    const capitalCharge = r2((wacc / 100) * Math.max(0, investedCapital));
    const idleCashCost = r2(idleCash * ((ke - s.depositRate) / 100));
    // avaliação
    const valuation = this.valuation(s, is, netDebt, equity, fcf, cagr, wacc);
    const dscr = debt.service ? r2((is.ebitda - is.tax) / debt.service) : null;
    const bench = s.benchmarks;
    return {
      at,
      from,
      is,
      isPrev,
      bs,
      bsPrev,
      ratios: ra,
      ratiosPrev: raPrev,
      settings: { costOfEquity: ke, costOfDebt: r2(kd), taxRate: s.taxRate, wacc, payoutPct: s.payoutPct, terminalGrowth: s.terminalGrowth, evEbitdaMultiple: s.evEbitdaMultiple },
      returns: {
        roe,
        roa: ra.roa,
        roic,
        roce: capitalEmployed > 0 ? r2((is.ebit / capitalEmployed) * 100) : null,
        nopat,
        investedCapital,
        capitalEmployed,
        wacc,
        spread: roic != null ? r2(roic - wacc) : null,
        eva,
        ebitdaMargin: is.ebitdaPct,
        ebitMargin: is.ebitPct,
        netMargin: is.netMarginPct,
        // DuPont: ROE = margem × rotação do ativo × alavancagem
        dupont: {
          margin: is.sales ? r2((is.result / is.sales) * 100) : null,
          turnover: div(is.sales, bs.totalAssets),
          leverage: div(bs.totalAssets, equity),
        },
      },
      growth: {
        salesYoY: growth(is.sales, isPrev.sales),
        ebitdaYoY: growth(is.ebitda, isPrev.ebitda),
        resultYoY: growth(is.result, isPrev.result),
        cagr,
        cagrYears: full.length >= 2 ? `${full[0].year}–${full[full.length - 1].year}` : '(são precisos 2 anos completos)',
        sustainable: sgr,
        years: years.map((y) => ({ year: y.year, partial: y.partial, sales: y.sales, ebitda: y.ebitda, result: y.result, ebitdaPct: y.ebitdaPct })),
      },
      breakEven: {
        revenue: fv.revenue,
        variable: fv.variable,
        fixed: fv.fixed,
        contribution: fv.contribution,
        contributionPct: fv.contributionPct,
        breakEven: fv.breakEven,
        safetyMargin: fv.safetyMargin,
        safetyMarginPct: fv.safetyMarginPct,
        operatingLeverage: fv.contribution && is.ebit ? r2(fv.contribution / is.ebit) : null,
      },
      cash: {
        ebitda: is.ebitda,
        tax: is.tax,
        deltaWc: r2(opWc - opWcPrev),
        operating: ocf,
        capex: r2(capexLtm),
        fcf,
        fcfe,
        fcfConversion: is.ebitda ? r1((fcf / is.ebitda) * 100) : null,
        workingCapital: ra.workingCapital,
        opWorkingCapital: opWc,
        opWcPctSales: is.sales ? r1((opWc / is.sales) * 100) : null,
        dso: ra.dso,
        dio: ra.dio,
        dpo: ra.dpo,
        ccc,
        cashMonths: monthlyCosts ? r1(cash / monthlyCosts) : null,
      },
      debt: {
        total: debtTotal,
        cash,
        netDebt,
        netDebtToEbitda: ra.netDebtToEbitda,
        gearing: ra.gearing,
        debtRatio: ra.debtRatio,
        equityRatio: ra.equityRatio,
        interestCover: ra.interestCover,
        dscr,
        service12: debt.service,
        interest12: debt.interest12,
        loans: debt.loans.map((l) => ({
          id: l.id,
          name: l.name,
          lender: l.lender,
          principal: num(l.principal),
          outstanding: l.outstanding,
          rate: num(l.annualRate),
          installment: l.installment,
          nextDate: l.nextDate,
          overdue: l.overdue,
        })),
      },
      liquidity: { current: ra.currentRatio, quick: ra.quickRatio, cash: ra.cashRatio, solvency: ra.solvency, workingCapital: ra.workingCapital },
      opportunity: { capitalCharge, idleCash: r2(idleCash), idleCashCost, depositRate: s.depositRate },
      valuation,
      shareholder: {
        bookEquity: equity,
        equityValue: valuation.dcf.equity,
        mva: r2(valuation.dcf.equity - equity),
        eva,
        dividendCapacity: r2(Math.max(0, Math.min(is.result, fcfe)) * (s.payoutPct / 100)),
        bookValueGrowth: growth(equity, bsPrev.totalEquity),
      },
      concentration: conc,
      benchmarks: bench,
    };
  }

  /** Avaliação: fluxos de caixa descontados, múltiplo EV/EBITDA e valor contabilístico */
  valuation(s: ExecSettings, is: IncomeStatement, netDebt: number, equity: number, fcf: number, cagr: number | null, wacc: number) {
    const g = (s.projectionGrowth ?? cagr ?? 3) / 100;
    const tg = s.terminalGrowth / 100;
    const w = Math.max(wacc, s.terminalGrowth + 1) / 100;
    const n = Math.max(3, Math.min(10, s.projectionYears));
    // base do FCF: o maior entre o FCF real e 50% do EBITDA após imposto (evita avaliações negativas por um ano de investimento)
    const base = Math.max(fcf, is.ebitda * (1 - s.taxRate / 100) * 0.5, 0);
    const flows: Array<{ year: number; fcf: number; pv: number }> = [];
    let pvSum = 0;
    for (let k = 1; k <= n; k++) {
      const f = base * Math.pow(1 + g, k);
      const pv = f / Math.pow(1 + w, k);
      pvSum += pv;
      flows.push({ year: k, fcf: r2(f), pv: r2(pv) });
    }
    const last = base * Math.pow(1 + g, n);
    const terminal = (last * (1 + tg)) / (w - tg);
    const pvTerminal = terminal / Math.pow(1 + w, n);
    const ev = pvSum + pvTerminal;
    const multEv = Math.max(0, is.ebitda) * s.evEbitdaMultiple;
    // sensibilidade do valor do capital próprio ao WACC e ao crescimento na perpetuidade
    const grid = [-2, -1, 0, 1, 2].map((dw) => ({
      wacc: r2(w * 100 + dw),
      values: [-1, -0.5, 0, 0.5, 1].map((dg) => {
        const ww = w + dw / 100;
        const gg = tg + dg / 100;
        if (ww <= gg) return null;
        let pv = 0;
        for (let k = 1; k <= n; k++) pv += (base * Math.pow(1 + g, k)) / Math.pow(1 + ww, k);
        const tv = (last * (1 + gg)) / (ww - gg) / Math.pow(1 + ww, n);
        return r2(pv + tv - netDebt);
      }),
    }));
    return {
      dcf: {
        base: r2(base),
        growth: r2(g * 100),
        wacc: r2(w * 100),
        terminalGrowth: s.terminalGrowth,
        years: n,
        flows,
        pvFlows: r2(pvSum),
        terminal: r2(terminal),
        pvTerminal: r2(pvTerminal),
        ev: r2(ev),
        netDebt,
        equity: r2(ev - netDebt),
        terminalShare: ev ? r1((pvTerminal / ev) * 100) : null,
      },
      multiples: {
        ebitda: is.ebitda,
        multiple: s.evEbitdaMultiple,
        ev: r2(multEv),
        equity: r2(multEv - netDebt),
        peImplied: is.result > 0 ? r2((multEv - netDebt) / is.result) : null,
      },
      book: { equity },
      sensitivity: { growths: [-1, -0.5, 0, 0.5, 1].map((dg) => r2(s.terminalGrowth + dg)), rows: grid },
      range: { low: r2(Math.min(ev - netDebt, multEv - netDebt, equity)), high: r2(Math.max(ev - netDebt, multEv - netDebt, equity)) },
    };
  }

  /** Simulação "e se…": impacto em resultados, caixa e rácios */
  async whatIf(companyId: string, w: WhatIf) {
    const s = await this.core.settings(companyId);
    const base = await this.epm(companyId);
    const is = base.is;
    const p = (v?: number) => (Number(v) || 0) / 100;
    const sales = is.sales * (1 + p(w.pricePct)) * (1 + p(w.volumePct));
    const cogs = is.cogs * (1 + p(w.volumePct)) * (1 + p(w.cogsPct));
    const fse = is.fse * (1 + p(w.fsePct));
    const hires = Math.max(0, Number(w.newHires) || 0) * (Number(w.hireCost) || 1200) * 14 * 1.2375;
    const staff = is.staff * (1 + p(w.staffPct)) + hires;
    const ebitda = sales - cogs - fse - staff + is.otherInc - is.otherExp;
    const capex = Math.max(0, Number(w.capex) || 0);
    const dep = is.dep + capex / 8;
    const ebit = ebitda - dep;
    const newDebt = Math.max(0, Number(w.newDebt) || 0);
    const finExp = is.finExp + newDebt * ((Number(w.debtRate) || s.costOfDebt) / 100);
    const rai = ebit + is.finInc - finExp;
    // imposto: o real ajustado pela variação do resultado antes de impostos
    const tax = Math.max(0, is.tax + (rai - is.rai) * (s.taxRate / 100));
    const result = rai - tax;
    const dso = base.ratios.dso ?? 0;
    const newDso = dso + (Number(w.dsoDays) || 0);
    const deltaReceivables = (sales * 1.23 * newDso) / 365 - (is.sales * 1.23 * dso) / 365;
    const cashImpact = ebitda - is.ebitda - (tax - is.tax) - deltaReceivables - capex + newDebt;
    const netDebt = base.debt.netDebt - cashImpact;
    const row = (label: string, a: number, b: number) => ({ label, base: r2(a), scenario: r2(b), delta: r2(b - a), deltaPct: growth(b, a) });
    return {
      lines: [
        row('Vendas', is.sales, sales),
        row('Custo das vendas', is.cogs, cogs),
        row('Margem bruta', is.gross, sales - cogs),
        row('Fornecimentos e serviços externos', is.fse, fse),
        row('Gastos com o pessoal', is.staff, staff),
        row('EBITDA', is.ebitda, ebitda),
        row('Depreciações', is.dep, dep),
        row('EBIT', is.ebit, ebit),
        row('Juros', is.finExp, finExp),
        row('Resultado líquido', is.result, result),
      ],
      kpis: {
        ebitdaPct: { base: is.ebitdaPct, scenario: sales ? r2((ebitda / sales) * 100) : null },
        netMarginPct: { base: is.netMarginPct, scenario: sales ? r2((result / sales) * 100) : null },
        netDebt: { base: base.debt.netDebt, scenario: r2(netDebt) },
        netDebtToEbitda: { base: base.debt.netDebtToEbitda, scenario: ebitda > 0 ? r2(netDebt / ebitda) : null },
        roe: { base: base.returns.roe, scenario: base.bs.totalEquity ? r2((result / base.bs.totalEquity) * 100) : null },
        cashImpact: { base: 0, scenario: r2(cashImpact) },
        breakEven: { base: base.breakEven.breakEven, scenario: null as number | null },
      },
    };
  }

  /** Análise de sensibilidade (tornado): efeito de ±10% em cada variável no EBITDA e no resultado */
  async sensitivity(companyId: string, step = 10) {
    const base = await this.epm(companyId);
    const is = base.is;
    const vars: Array<[string, keyof WhatIf]> = [
      ['Preço de venda', 'pricePct'],
      ['Volume de vendas', 'volumePct'],
      ['Custo das mercadorias', 'cogsPct'],
      ['Fornecimentos e serviços externos', 'fsePct'],
      ['Gastos com o pessoal', 'staffPct'],
    ];
    const out = [];
    for (const [label, k] of vars) {
      const up = await this.quick(is, { [k]: step }, base.settings.taxRate);
      const down = await this.quick(is, { [k]: -step }, base.settings.taxRate);
      out.push({ label, up: r2(up.ebitda - is.ebitda), down: r2(down.ebitda - is.ebitda), resultUp: r2(up.result - is.result), resultDown: r2(down.result - is.result) });
    }
    out.sort((a, b) => Math.abs(b.up - b.down) - Math.abs(a.up - a.down));
    return { step, ebitda: is.ebitda, result: is.result, rows: out, valuation: base.valuation.sensitivity };
  }

  private async quick(is: IncomeStatement, w: WhatIf, taxRate: number) {
    const p = (v?: number) => (Number(v) || 0) / 100;
    const sales = is.sales * (1 + p(w.pricePct)) * (1 + p(w.volumePct));
    const cogs = is.cogs * (1 + p(w.volumePct)) * (1 + p(w.cogsPct));
    const ebitda = sales - cogs - is.fse * (1 + p(w.fsePct)) - is.staff * (1 + p(w.staffPct)) + is.otherInc - is.otherExp;
    const rai = ebitda - is.dep + is.finInc - is.finExp;
    return { ebitda, result: rai - Math.max(0, is.tax + (rai - is.rai) * (taxRate / 100)) };
  }

  /** Previsão contínua (rolling forecast) dos próximos 12 meses: sazonalidade do ano anterior × tendência */
  async rolling(companyId: string) {
    const today = todayIso();
    const ev = await this.analysis.evolution(companyId, today);
    const months = ev.months;
    const last12 = months.slice(-12);
    const prev12 = months.slice(-24, -12);
    const sum = (xs: Row[], k: string) => xs.reduce((t, m) => t + num(m[k]), 0);
    const trend = sum(prev12, 'sales') ? sum(last12, 'sales') / sum(prev12, 'sales') : 1;
    const t = Math.max(0.7, Math.min(1.4, trend));
    const costRatio = (k: string) => (sum(last12, 'sales') ? sum(last12, k) / sum(last12, 'sales') : 0);
    const fixedFse = sum(last12, 'fse') / 12;
    const fixedStaff = sum(last12, 'staff') / 12;
    const grossPct = costRatio('gross');
    const forecast = Array.from({ length: 12 }, (_, i) => {
      const k = ym(addMonths(`${today.slice(0, 7)}-01`, i + 1));
      const same = months.find((m) => m.month === `${Number(k.slice(0, 4)) - 1}${k.slice(4)}`);
      const sales = r2(num(same?.sales) * t || sum(last12, 'sales') / 12);
      const gross = r2(sales * grossPct);
      const ebitda = r2(gross - fixedFse - fixedStaff);
      return { month: k, label: mlabel(k), sales, gross, fse: r2(fixedFse), staff: r2(fixedStaff), ebitda, forecast: true };
    });
    return {
      trendPct: r1((t - 1) * 100),
      history: months.map((m) => ({ month: m.month, label: mlabel(m.month), sales: m.sales, gross: m.gross, ebitda: m.ebitda, forecast: false })),
      forecast,
      next12: { sales: r2(sum(forecast, 'sales')), ebitda: r2(sum(forecast, 'ebitda')) },
      last12: { sales: r2(sum(last12, 'sales')), ebitda: r2(sum(last12, 'ebitda')) },
      method:
        'Vendas: mesmo mês do ano anterior × tendência dos últimos 12 meses face aos 12 anteriores (limitada a ±40%). Margem bruta: % dos últimos 12 meses. FSE e pessoal: média mensal dos últimos 12 meses.',
    };
  }

  /** Orçamento do ano (o mais recente) com o real e o desvio, e a previsão de fecho */
  async budgetVariance(companyId: string, year = Number(todayIso().slice(0, 4))) {
    const list = (await this.planning.listBudgets(companyId)) as Row[];
    const b = list.filter((x) => x.year === year).sort((a, c) => String(c.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0];
    if (!b) return { year, budget: null, budgets: list.map((x) => ({ id: x.id, year: x.year, name: x.name })) };
    const rep = (await this.planning.budgetReport(companyId, b.id)) as Row;
    return { year, budget: { id: b.id, name: b.name }, report: rep, budgets: list.map((x) => ({ id: x.id, year: x.year, name: x.name })) };
  }

  /** Desempenho por unidade de negócio: soma dos centros de lucro/custo de cada unidade */
  async byUnit(companyId: string, from: string, to: string) {
    const [prof, units] = await Promise.all([this.planning.profitability(companyId, from, to) as Promise<Row>, this.core.records(companyId, 'units')]);
    const rows: Row[] = prof.rows ?? [];
    const used = new Set<string>();
    const out = units.map((u) => {
      const codes: string[] = (u.centerCodes ?? []).map(String);
      const cs = rows.filter((r) => codes.includes(String(r.code)));
      cs.forEach((c) => used.add(c.id));
      const sumK = (k: string) => r2(cs.reduce((t, c) => t + num(c[k]), 0));
      const revenue = sumK('revenue');
      const result = sumK('result');
      return {
        id: u.id,
        code: u.code,
        name: u.name,
        manager: u.manager,
        centers: cs.map((c) => c.name),
        revenue,
        gross: sumK('gross'),
        contribution: sumK('contribution'),
        allocated: sumK('allocated'),
        result,
        resultPct: revenue ? r1((result / revenue) * 100) : null,
        grossPct: revenue ? r1((sumK('gross') / revenue) * 100) : null,
        revenueTarget: num(u.revenueTarget),
        targetPct: num(u.revenueTarget) ? r1((revenue / num(u.revenueTarget)) * 100) : null,
      };
    });
    const rest = rows.filter((r) => !used.has(r.id));
    if (rest.length) {
      const sumK = (k: string) => r2(rest.reduce((t, c) => t + num(c[k]), 0));
      out.push({
        id: '_',
        code: '—',
        name: 'Sem unidade atribuída',
        manager: '',
        centers: rest.map((c) => c.name),
        revenue: sumK('revenue'),
        gross: sumK('gross'),
        contribution: sumK('contribution'),
        allocated: sumK('allocated'),
        result: sumK('result'),
        resultPct: sumK('revenue') ? r1((sumK('result') / sumK('revenue')) * 100) : null,
        grossPct: null,
        revenueTarget: 0,
        targetPct: null,
      });
    }
    return { from, to, units: out, centers: rows, indirectPct: prof.indirectPct };
  }

  /** Rentabilidade por atividade (família de artigos): vendas, custo, margem e peso */
  async byActivity(companyId: string, from: string, to: string) {
    const rows = await this.core.rows<Row>(
      sql`select coalesce(f.name, p.family, 'Sem família') fam,
            sum(case when d.document_type = 'NC' then -l.net_amount else l.net_amount end)::float rev,
            sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * coalesce(l.unit_factor, 1) * coalesce(nullif(l.unit_cost, 0), p.average_cost, 0))::float cost,
            count(distinct d.customer_id)::int customers
          from document_lines l join documents d on d.id = l.document_id left join products p on p.id = l.product_id left join product_families f on f.id = p.family_id
          where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC') and d.date between ${from} and ${to}
          group by 1 order by 2 desc`,
    );
    const total = rows.reduce((t, r) => t + num(r.rev), 0);
    return {
      from,
      to,
      rows: rows.map((r) => {
        const margin = num(r.rev) - num(r.cost);
        return {
          activity: r.fam,
          revenue: r2(num(r.rev)),
          cost: r2(num(r.cost)),
          margin: r2(margin),
          marginPct: num(r.rev) ? r1((margin / num(r.rev)) * 100) : null,
          share: total ? r1((num(r.rev) / total) * 100) : 0,
          customers: r.customers,
        };
      }),
    };
  }

  /** Desempenho por departamento: custo do pessoal (RH), vendas dos vendedores e despesas */
  async byDepartment(companyId: string, from: string, to: string) {
    const [staff, sales, exp] = await Promise.all([
      this.core.rows<Row>(
        sql`select coalesce(nullif(e.department, ''), 'Sem departamento') dep, count(*)::int n, sum(e.base_salary)::float base from employees e
            where e.company_id = ${companyId} and e.active and (e.termination_date is null or e.termination_date >= ${to}) group by 1`,
      ),
      this.core
        .rows<Row>(
          sql`select coalesce(nullif(e.department, ''), 'Sem departamento') dep, sum(case when d.document_type = 'NC' then -d.net_total else d.net_total end)::float v
            from documents d join salespeople s on s.id = d.salesperson_id left join employees e on e.id = s.employee_id
            where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC') and d.date between ${from} and ${to} group by 1`,
        )
        .catch(() => [] as Row[]),
      this.core
        .rows<Row>(
          sql`select coalesce(nullif(e.department, ''), 'Sem departamento') dep, sum(x.amount)::float v from hr_expenses x join employees e on e.id = x.employee_id
            where x.company_id = ${companyId} and x.status in ('APROVADA','PAGA') and x.date between ${from} and ${to} group by 1`,
        )
        .catch(() => [] as Row[]),
    ]);
    const months = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / (30.44 * 86400000)));
    const deps = [...new Set([...staff, ...sales, ...exp].map((r) => r.dep))];
    return {
      from,
      to,
      rows: deps
        .map((d) => {
          const st = staff.find((r) => r.dep === d);
          const cost = num(st?.base) * 14 * 1.2375 * (months / 12);
          const rev = num(sales.find((r) => r.dep === d)?.v);
          const ex = num(exp.find((r) => r.dep === d)?.v);
          return {
            department: d,
            people: st?.n ?? 0,
            staffCost: r2(cost),
            expenses: r2(ex),
            revenue: r2(rev),
            revenuePerHead: st?.n ? r2(rev / st.n) : null,
            costToRevenue: rev ? r1(((cost + ex) / rev) * 100) : null,
          };
        })
        .sort((a, b) => b.staffCost - a.staffCost),
    };
  }

  /** Eficiência operacional: série mensal de indicadores de produtividade e custo */
  async efficiency(companyId: string) {
    const today = todayIso();
    const [ev, heads, epm] = await Promise.all([
      this.analysis.evolution(companyId, today),
      this.core.rows<Row>(
        sql`select to_char(d, 'YYYY-MM') k, (select count(*) from employees e where e.company_id = ${companyId} and e.hire_date <= (d + interval '1 month - 1 day')::date
            and (e.termination_date is null or e.termination_date >= d::date))::int n from generate_series(${addMonths(today, -23)}::date, ${today}::date, interval '1 month') d`,
      ),
      this.epm(companyId, today),
    ]);
    const hm = new Map(heads.map((h) => [h.k, num(h.n)]));
    const months = ev.months.map((m) => {
      const n = hm.get(m.month) ?? 0;
      return {
        month: m.month,
        label: mlabel(m.month),
        sales: m.sales,
        headcount: n,
        salesPerHead: n ? r2(m.sales / n) : null,
        staffPct: m.sales ? r1((m.staff / m.sales) * 100) : null,
        fsePct: m.sales ? r1((m.fse / m.sales) * 100) : null,
        opexPct: m.sales ? r1(((m.staff + m.fse) / m.sales) * 100) : null,
        grossPct: m.grossMarginPct,
      };
    });
    const is = epm.is;
    const n = months[months.length - 1]?.headcount || 0;
    return {
      months,
      current: {
        revenuePerEmployee: n ? r2(is.sales / n) : null,
        ebitdaPerEmployee: n ? r2(is.ebitda / n) : null,
        staffCostPct: is.sales ? r1((is.staff / is.sales) * 100) : null,
        fsePct: is.sales ? r1((is.fse / is.sales) * 100) : null,
        opexPct: is.sales ? r1(((is.staff + is.fse) / is.sales) * 100) : null,
        assetTurnover: epm.returns.dupont.turnover,
        ccc: epm.cash.ccc,
        headcount: n,
      },
    };
  }

  /** Comparação com as referências do setor (editáveis nos parâmetros) */
  async benchmarking(companyId: string) {
    const [e, eff] = await Promise.all([this.epm(companyId), this.efficiency(companyId)]);
    const b = e.benchmarks;
    const row = (label: string, value: number | null, ref: number, unit: string, higherIsBetter = true) => ({
      label,
      value,
      ref,
      unit,
      gap: value == null ? null : r2(value - ref),
      status: value == null ? 'SEM_DADOS' : (higherIsBetter ? value >= ref : value <= ref) ? 'MELHOR' : Math.abs(value - ref) <= Math.abs(ref) * 0.1 ? 'PROXIMO' : 'PIOR',
    });
    return {
      note: 'Referências indicativas: substitua-as pelas medianas do seu setor (Banco de Portugal — Quadros do Setor, por CAE e dimensão) em Governance › Parâmetros.',
      rows: [
        row('Margem bruta', e.is.grossMarginPct, b.grossMarginPct, '%'),
        row('Margem EBITDA', e.is.ebitdaPct, b.ebitdaPct, '%'),
        row('Margem líquida', e.is.netMarginPct, b.netMarginPct, '%'),
        row('ROE', e.returns.roe, b.roe, '%'),
        row('ROA', e.returns.roa, b.roa, '%'),
        row('Liquidez geral', e.liquidity.current, b.currentRatio, 'x'),
        row('Autonomia financeira', e.debt.equityRatio, b.equityRatio, '%'),
        row('Dívida líquida / EBITDA', e.debt.netDebtToEbitda, b.netDebtToEbitda, 'x', false),
        row('Prazo médio de recebimento', e.cash.dso, b.dso, 'dias', false),
        row('Prazo médio de pagamento', e.cash.dpo, b.dpo, 'dias'),
        row('Prazo médio de stocks', e.cash.dio, b.dio, 'dias', false),
        row('Gastos com pessoal / vendas', eff.current.staffCostPct, b.staffCostPct, '%', false),
        row('Vendas por colaborador', eff.current.revenuePerEmployee, b.revenuePerEmployee, '€'),
      ],
    };
  }

  /** Desempenho por empresa do grupo e contas consolidadas (método integral, equivalência patrimonial e custo) */
  async consolidated(companyId: string, year = Number(todayIso().slice(0, 4))) {
    const today = todayIso();
    const [ents, fins, me] = await Promise.all([this.core.records(companyId, 'entities'), this.core.records(companyId, 'entityFinancials'), this.core.companyName(companyId)]);
    const to = year === Number(today.slice(0, 4)) ? today : `${year}-12-31`;
    const [is, bs] = await Promise.all([this.accounting.incomeStatementFor(companyId, `${year}-01-01`, to), this.accounting.balanceSheetAt(companyId, to)]);
    const current = ents.find((e) => e.isCurrent);
    const netDebtOf = (b: BalanceSheet) => r2(b.liab.loansLong + b.liab.loansShort - b.assets.cash);
    const rows = [
      {
        id: current?.id ?? '_me',
        name: current?.name ?? me.name,
        kind: current?.kind ?? 'MAE',
        ownershipPct: current?.ownershipPct ?? 100,
        consolidation: 'INTEGRAL',
        live: true,
        revenue: is.sales,
        ebitda: is.ebitda,
        ebit: is.ebit,
        netIncome: is.result,
        totalAssets: bs.totalAssets,
        equity: bs.totalEquity,
        netDebt: netDebtOf(bs),
        employees: num((await this.core.rows<Row>(sql`select count(*)::int n from employees where company_id = ${companyId} and active and termination_date is null`))[0]?.n),
        intercompanySales: 0,
        year,
      },
      ...ents
        .filter((e) => !e.isCurrent)
        .map((e) => {
          const f = fins.filter((x) => x.entityId === e.id && x.year <= year).sort((a, b) => b.year - a.year)[0] ?? {};
          return {
            id: e.id,
            name: e.name,
            kind: e.kind,
            ownershipPct: num(e.ownershipPct),
            consolidation: e.consolidation,
            live: false,
            revenue: num(f.revenue),
            ebitda: num(f.ebitda),
            ebit: num(f.ebit),
            netIncome: num(f.netIncome),
            totalAssets: num(f.totalAssets),
            equity: num(f.equity),
            netDebt: num(f.netDebt),
            employees: num(f.employees),
            intercompanySales: num(f.intercompanySales),
            year: f.year ?? null,
            acquisitionCost: num(e.acquisitionCost),
          };
        }),
    ];
    const integ = rows.filter((r) => r.consolidation === 'INTEGRAL');
    const equityMethod = rows.filter((r) => r.consolidation === 'EQUIVALENCIA');
    const sum = (xs: Row[], k: string) => r2(xs.reduce((t, r) => t + num(r[k]), 0));
    const ic = sum(integ, 'intercompanySales');
    const minority = r2(integ.reduce((t, r) => t + num(r.netIncome) * (1 - num(r.ownershipPct || 100) / 100), 0));
    const minorityEquity = r2(integ.reduce((t, r) => t + num(r.equity) * (1 - num(r.ownershipPct || 100) / 100), 0));
    const eqShare = r2(equityMethod.reduce((t, r) => t + (num(r.netIncome) * num(r.ownershipPct)) / 100, 0));
    const consolidated = {
      revenue: r2(sum(integ, 'revenue') - ic),
      ebitda: sum(integ, 'ebitda'),
      ebit: sum(integ, 'ebit'),
      equityMethodIncome: eqShare,
      netIncome: r2(sum(integ, 'netIncome') + eqShare),
      minorityInterest: minority,
      netIncomeGroup: r2(sum(integ, 'netIncome') + eqShare - minority),
      totalAssets: sum(integ, 'totalAssets'),
      equity: sum(integ, 'equity'),
      minorityEquity,
      netDebt: sum(integ, 'netDebt'),
      employees: sum(integ, 'employees'),
      intercompanyEliminated: ic,
    };
    return {
      year,
      rows: rows.map((r) => ({
        ...r,
        ebitdaPct: r.revenue ? r1((r.ebitda / r.revenue) * 100) : null,
        roe: r.equity ? r1((r.netIncome / r.equity) * 100) : null,
        attributable: r2((num(r.netIncome) * num(r.ownershipPct || 100)) / 100),
      })),
      consolidated,
      note: 'Consolidação simplificada para gestão: soma das empresas pelo método integral, eliminação das vendas entre empresas do grupo, interesses que não controlam pela % de terceiros e equivalência patrimonial pela % detida. Não substitui as contas consolidadas legais (NCRF 15).',
    };
  }

  /** Previsão de resultados (assistente): tendência linear + sazonalidade sobre os últimos 24 meses */
  async forecastResults(companyId: string) {
    const r = await this.rolling(companyId);
    const today = todayIso();
    const y = Number(today.slice(0, 4));
    const ytd = r.history.filter((m) => m.month.startsWith(String(y)));
    const rest = r.forecast.filter((m) => m.month.startsWith(String(y)));
    const yearEnd = { sales: r2([...ytd, ...rest].reduce((t, m) => t + num(m.sales), 0)), ebitda: r2([...ytd, ...rest].reduce((t, m) => t + num(m.ebitda), 0)) };
    return { ...r, yearEnd, year: y, confidence: Math.abs(r.trendPct) > 25 ? 'BAIXA' : r.history.length >= 24 ? 'MEDIA' : 'BAIXA' };
  }

  /** Tendências: crescimento homólogo, médias móveis e CAGR das principais séries */
  async trends(companyId: string) {
    const ev = await this.analysis.evolution(companyId, todayIso());
    const m = ev.months;
    const keys: Array<[string, string]> = [
      ['sales', 'Vendas'],
      ['gross', 'Margem bruta'],
      ['fse', 'FSE'],
      ['staff', 'Pessoal'],
      ['ebitda', 'EBITDA'],
      ['result', 'Resultado'],
    ];
    const series = keys.map(([k, label]) => {
      const vals = m.map((x) => num((x as Row)[k]));
      const ma3 = vals.map((_, i) => (i >= 2 ? r2((vals[i] + vals[i - 1] + vals[i - 2]) / 3) : null));
      const l12 = vals.slice(-12).reduce((a, b) => a + b, 0);
      const p12 = vals.slice(-24, -12).reduce((a, b) => a + b, 0);
      const l3 = vals.slice(-3).reduce((a, b) => a + b, 0);
      const p3 = vals.slice(-15, -12).reduce((a, b) => a + b, 0);
      // inclinação (regressão linear) dos últimos 12 meses, em % da média
      const ys = vals.slice(-12);
      const xm = 5.5;
      const ymn = ys.reduce((a, b) => a + b, 0) / (ys.length || 1);
      const slope = ys.reduce((t, yv, i) => t + (i - xm) * (yv - ymn), 0) / ys.reduce((t, _, i) => t + Math.pow(i - xm, 2), 0 || 1);
      return {
        key: k,
        label,
        last12: r2(l12),
        yoy: growth(l12, p12),
        last3YoY: growth(l3, p3),
        slopePct: ymn ? r1((slope / Math.abs(ymn)) * 100) : null,
        direction: !ymn ? 'ESTAVEL' : slope / Math.abs(ymn) > 0.01 ? 'SUBIR' : slope / Math.abs(ymn) < -0.01 ? 'DESCER' : 'ESTAVEL',
        values: vals,
        ma3,
      };
    });
    return { labels: m.map((x) => mlabel(x.month)), series };
  }

  /** Deteção de anomalias: meses fora do padrão (|z| > 2) nas contas de gastos e rendimentos, e documentos invulgares */
  async anomalies(companyId: string) {
    const today = todayIso();
    const from = `${addMonths(today, -23).slice(0, 7)}-01`;
    const L = await this.ledger.ledgerSql(companyId, { from, to: today });
    const rows = await this.core.rows<Row>(sql`select to_char(dt, 'YYYY-MM') m, substr(acc, 1, 3) a, sum(debit - credit)::float v from ${L} l where acc ~ '^[67]' group by 1, 2`);
    const chart = await this.ledger.chart(companyId);
    const name = (a: string) => (chart as Row[]).find((c) => c.code === a)?.name ?? a;
    const byAcc = new Map<string, Map<string, number>>();
    for (const r of rows) {
      const mm = byAcc.get(r.a) ?? new Map();
      mm.set(r.m, num(r.v));
      byAcc.set(r.a, mm);
    }
    const months: string[] = Array.from({ length: 24 }, (_, i) => ym(addMonths(from, i)));
    const found: Row[] = [];
    for (const [a, mm] of byAcc) {
      // o mês corrente ainda não está fechado: compara os 3 últimos meses fechados com os anteriores
      const closed = months.slice(0, -1);
      const hist = closed.slice(0, -3).map((k) => mm.get(k) ?? 0);
      const mean = hist.reduce((x, y) => x + y, 0) / hist.length;
      // desvio-padrão com mínimo de 10% da média, para contas quase constantes não darem desvios absurdos
      const sd = Math.max(Math.sqrt(hist.reduce((x, y) => x + Math.pow(y - mean, 2), 0) / hist.length), Math.abs(mean) * 0.1);
      if (Math.abs(mean) < 200 || !sd) continue;
      for (const k of closed.slice(-3)) {
        const v = mm.get(k) ?? 0;
        // sazonal (ex.: subsídios de férias e de Natal): o mesmo mês do ano anterior teve um valor parecido
        const ly = mm.get(ym(addMonths(`${k}-01`, -12)));
        if (ly != null && Math.abs(v - ly) <= Math.abs(ly) * 0.25) continue;
        const z = (v - mean) / sd;
        if (Math.abs(z) > 2 && Math.abs(v - mean) > 500)
          found.push({
            month: k,
            label: mlabel(k),
            account: a,
            name: name(a),
            value: r2(a.startsWith('7') ? -v : v),
            mean: r2(a.startsWith('7') ? -mean : mean),
            z: r1(a.startsWith('7') ? -z : z),
            kind: a.startsWith('7') ? 'RENDIMENTO' : 'GASTO',
          });
      }
    }
    const docs = await this.core.rows<Row>(
      sql`with s as (select avg(net_total) m, stddev_pop(net_total) sd from documents where company_id = ${companyId} and status = 'N' and document_type in ('FT','FR','FS') and date >= ${addDays(today, -365)})
          select d.full_number, d.date, d.customer_name, d.net_total::float v, round(((d.net_total - s.m) / nullif(s.sd, 0))::numeric, 1)::float z from documents d, s
          where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FR','FS') and d.date >= ${addDays(today, -60)} and s.sd > 0 and (d.net_total - s.m) / s.sd > 3
          order by z desc limit 10`,
    );
    const credits = await this.core.rows<Row>(
      sql`select count(*) filter (where document_type = 'NC')::int nc, count(*) filter (where document_type in ('FT','FR','FS'))::int ft, count(*) filter (where status = 'A')::int cancelled
          from documents where company_id = ${companyId} and date >= ${addDays(today, -90)}`,
    );
    return {
      accounts: found.sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 20),
      documents: docs.map((d) => ({ number: d.full_number, date: String(d.date).slice(0, 10), customer: d.customer_name, value: r2(num(d.v)), z: d.z })),
      ratios: { creditNotesPct: pct(num(credits[0]?.nc), num(credits[0]?.ft)), cancelled90: num(credits[0]?.cancelled) },
      method:
        'Contas: mês com desvio superior a 2 desvios-padrão face à média dos 23 meses anteriores (e mais de 500 €). Faturas: valor superior a 3 desvios-padrão da média do último ano.',
    };
  }
}
