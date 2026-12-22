import { Body, Controller, Get, Injectable, Module, Param, Post, Put, Query } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { FinanceModule } from '../finance/finance.module';
import { OperationsService } from '../finance/operations';
import { TreasuryModule } from '../treasury/treasury.module';
import { TreasuryService } from '../treasury/treasury.service';
import { addDays, DEFAULT_EXEC_SETTINGS, ExecCore, mlabel, num, pct, r1, r2, type Row, todayIso } from './core';
import { ExecFinService, type WhatIf } from './fin';
import { ENTITIES, evalInvestment, ExecRecordsController, ExecRecordsService } from './records';

const eur = (v: unknown) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(Math.round(num(v)))} €`;
const pp = (v: unknown) => (v == null ? '—' : `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 1 }).format(num(v))}%`);
const xx = (v: unknown) => (v == null ? '—' : `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 }).format(num(v))}x`);

type Alert = { severity: 'CRITICO' | 'ALTO' | 'MEDIO'; area: string; title: string; detail: string; link: string };

/** Métricas que um KPI pode ir buscar automaticamente ao ERP */
export const METRICS: Record<string, { label: string; unit: string; direction: 'SUBIR' | 'DESCER' }> = {
  sales_ltm: { label: 'Vendas (12 meses)', unit: '€', direction: 'SUBIR' },
  sales_growth: { label: 'Crescimento das vendas', unit: '%', direction: 'SUBIR' },
  gross_margin_pct: { label: 'Margem bruta', unit: '%', direction: 'SUBIR' },
  ebitda: { label: 'EBITDA (12 meses)', unit: '€', direction: 'SUBIR' },
  ebitda_pct: { label: 'Margem EBITDA', unit: '%', direction: 'SUBIR' },
  net_margin_pct: { label: 'Margem líquida', unit: '%', direction: 'SUBIR' },
  roe: { label: 'ROE', unit: '%', direction: 'SUBIR' },
  roa: { label: 'ROA', unit: '%', direction: 'SUBIR' },
  roic: { label: 'ROIC', unit: '%', direction: 'SUBIR' },
  eva: { label: 'EVA', unit: '€', direction: 'SUBIR' },
  fcf: { label: 'Fluxo de caixa livre', unit: '€', direction: 'SUBIR' },
  current_ratio: { label: 'Liquidez geral', unit: 'x', direction: 'SUBIR' },
  equity_ratio: { label: 'Autonomia financeira', unit: '%', direction: 'SUBIR' },
  net_debt_ebitda: { label: 'Dívida líquida / EBITDA', unit: 'x', direction: 'DESCER' },
  dso: { label: 'Prazo médio de recebimento', unit: 'dias', direction: 'DESCER' },
  dpo: { label: 'Prazo médio de pagamento', unit: 'dias', direction: 'SUBIR' },
  dio: { label: 'Prazo médio de stocks', unit: 'dias', direction: 'DESCER' },
  ccc: { label: 'Ciclo de conversão de caixa', unit: 'dias', direction: 'DESCER' },
  overdue_pct: { label: 'Dívida vencida de clientes', unit: '%', direction: 'DESCER' },
  top5_customers: { label: 'Peso dos 5 maiores clientes', unit: '%', direction: 'DESCER' },
  customers_active: { label: 'Clientes ativos (12 meses)', unit: '', direction: 'SUBIR' },
  headcount: { label: 'Colaboradores', unit: '', direction: 'SUBIR' },
  revenue_per_employee: { label: 'Vendas por colaborador', unit: '€', direction: 'SUBIR' },
  staff_cost_pct: { label: 'Gastos com pessoal / vendas', unit: '%', direction: 'DESCER' },
  training_hours: { label: 'Horas de formação por colaborador (ano)', unit: 'h', direction: 'SUBIR' },
  turnover: { label: 'Rotação de pessoal (12 meses)', unit: '%', direction: 'DESCER' },
  actions_done_pct: { label: 'Planos de ação concluídos', unit: '%', direction: 'SUBIR' },
  projects_on_track_pct: { label: 'Projetos no prazo e orçamento', unit: '%', direction: 'SUBIR' },
  co2_intensity: { label: 'Intensidade carbónica (t CO2e / M€ vendas)', unit: 't/M€', direction: 'DESCER' },
};

/** Obrigações societárias e fiscais anuais (Portugal). dia/mês do prazo; ano: o exercício a que respeitam */
export const CORPORATE: Array<{ code: string; title: string; base: string; month: number; day: number; area: string; offset?: number }> = [
  { code: 'INVENTARIO', title: 'Comunicação do inventário à AT', base: 'DL 198/2012, art. 3.º-A', month: 1, day: 31, area: 'Fiscal', offset: 1 },
  {
    code: 'AG_CONTAS',
    title: 'Aprovação das contas e do relatório de gestão em assembleia geral',
    base: 'CSC, art. 65.º, n.º 5 e art. 376.º',
    month: 3,
    day: 31,
    area: 'Societário',
    offset: 1,
  },
  { code: 'RU', title: 'Relatório Único (atividade social)', base: 'Portaria 55/2010', month: 4, day: 15, area: 'Laboral', offset: 1 },
  { code: 'M22', title: 'Declaração Modelo 22 (IRC)', base: 'CIRC, art. 120.º', month: 5, day: 31, area: 'Fiscal', offset: 1 },
  { code: 'IES', title: 'IES / Declaração Anual e depósito das contas', base: 'CIRC, art. 121.º; DL 8/2007', month: 7, day: 15, area: 'Fiscal', offset: 1 },
  { code: 'PPC1', title: '1.º pagamento por conta e adicional por conta (IRC)', base: 'CIRC, arts. 104.º e 105.º-A', month: 7, day: 31, area: 'Fiscal' },
  { code: 'PPC2', title: '2.º pagamento por conta e adicional por conta (IRC)', base: 'CIRC, arts. 104.º e 105.º-A', month: 9, day: 30, area: 'Fiscal' },
  { code: 'PPC3', title: '3.º pagamento por conta e adicional por conta (IRC)', base: 'CIRC, arts. 104.º e 105.º-A', month: 12, day: 15, area: 'Fiscal' },
  { code: 'RCBE', title: 'Confirmação anual do Registo Central do Beneficiário Efetivo', base: 'Lei 89/2017, art. 15.º', month: 12, day: 31, area: 'Societário' },
  { code: 'ORCAMENTO', title: 'Aprovação do orçamento do ano seguinte', base: 'Boa prática de gestão', month: 12, day: 15, area: 'Gestão' },
  { code: 'RISCOS', title: 'Revisão anual da matriz de riscos e dos planos de contingência', base: 'Boa prática de governação', month: 11, day: 30, area: 'Gestão' },
  { code: 'RGPD', title: 'Revisão anual do registo de atividades de tratamento (RGPD)', base: 'RGPD, art. 30.º', month: 10, day: 31, area: 'RGPD' },
];

@Injectable()
export class ExecService {
  constructor(
    private readonly core: ExecCore,
    private readonly fin: ExecFinService,
    private readonly ops: OperationsService,
    private readonly treasury: TreasuryService,
    private readonly records: ExecRecordsService,
  ) {}

  private recs(companyId: string, e: string) {
    return this.records.list(companyId, e, {});
  }

  /** Dados não financeiros usados em vários painéis */
  private async people(companyId: string) {
    const today = todayIso();
    const from = addDays(today, -365);
    const [h] = await this.core.rows<Row>(
      sql`select count(*) filter (where active and (termination_date is null or termination_date > ${today}))::int n,
            count(*) filter (where termination_date between ${from} and ${today})::int leavers,
            count(*) filter (where active and gender = 'F' and (termination_date is null or termination_date > ${today}))::int women
          from employees where company_id = ${companyId}`,
    );
    const [t] = await this.core
      .rows<Row>(
        sql`select coalesce(sum(t.hours), 0)::float h from hr_training_attendees a join hr_trainings t on t.id = a.training_id
          where t.company_id = ${companyId} and a.status = 'CONCLUIU' and coalesce(t.end_date, t.start_date) >= ${`${today.slice(0, 4)}-01-01`}`,
      )
      .catch(() => [{ h: 0 }]);
    const [s] = await this.core
      .rows<Row>(
        sql`select count(*) filter (where kind = 'ACIDENTE')::int accidents, coalesce(sum(days_lost) filter (where kind = 'ACIDENTE'), 0)::int days from hr_safety where company_id = ${companyId} and date >= ${from}`,
      )
      .catch(() => [{ accidents: 0, days: 0 }]);
    const n = num(h?.n);
    return {
      headcount: n,
      leavers: num(h?.leavers),
      turnover: n ? r1((num(h?.leavers) / n) * 100) : null,
      womenPct: n ? r1((num(h?.women) / n) * 100) : null,
      trainingHours: r1(num(t?.h)),
      trainingPerHead: n ? r1(num(t?.h) / n) : null,
      accidents: num(s?.accidents),
      daysLost: num(s?.days),
    };
  }

  private async customersActive(companyId: string) {
    const [r] = await this.core.rows<Row>(
      sql`select count(distinct customer_id)::int n from documents where company_id = ${companyId} and status = 'N' and document_type in ('FT','FS','FR') and date >= ${addDays(todayIso(), -365)}`,
    );
    return num(r?.n);
  }

  private async overdue(companyId: string) {
    const [r] = await this.core.rows<Row>(
      sql`select coalesce(sum(open_amount), 0)::float open, coalesce(sum(open_amount) filter (where coalesce(due_date, date) < ${todayIso()}), 0)::float overdue
          from documents where company_id = ${companyId} and status = 'N' and document_type in ('FT','ND') and open_amount > 0`,
    );
    return { open: r2(num(r?.open)), overdue: r2(num(r?.overdue)), pct: pct(num(r?.overdue), num(r?.open)) };
  }

  /** Valores atuais de todas as métricas automáticas */
  async metrics(companyId: string) {
    const [e, ppl, act, ov, esg, actions, projects] = await Promise.all([
      this.fin.epm(companyId),
      this.people(companyId),
      this.customersActive(companyId),
      this.overdue(companyId),
      this.esg(companyId),
      this.recs(companyId, 'actions'),
      this.recs(companyId, 'projects'),
    ]);
    const live = actions.filter((a) => a.status !== 'CANCELADA');
    const proj = projects.filter((p) => ['EM_CURSO', 'APROVADO'].includes(p.status));
    const v: Record<string, number | null> = {
      sales_ltm: e.is.sales,
      sales_growth: e.growth.salesYoY,
      gross_margin_pct: e.is.grossMarginPct,
      ebitda: e.is.ebitda,
      ebitda_pct: e.is.ebitdaPct,
      net_margin_pct: e.is.netMarginPct,
      roe: e.returns.roe,
      roa: e.returns.roa,
      roic: e.returns.roic,
      eva: e.returns.eva,
      fcf: e.cash.fcf,
      current_ratio: e.liquidity.current,
      equity_ratio: e.debt.equityRatio,
      net_debt_ebitda: e.debt.netDebtToEbitda,
      dso: e.cash.dso,
      dpo: e.cash.dpo,
      dio: e.cash.dio,
      ccc: e.cash.ccc,
      overdue_pct: ov.pct,
      top5_customers: e.concentration.customers.top5,
      customers_active: act,
      headcount: ppl.headcount,
      revenue_per_employee: ppl.headcount ? r2(e.is.sales / ppl.headcount) : null,
      staff_cost_pct: e.is.sales ? r1((e.is.staff / e.is.sales) * 100) : null,
      training_hours: ppl.trainingPerHead,
      turnover: ppl.turnover,
      actions_done_pct: live.length ? r1((live.filter((a) => a.status === 'CONCLUIDA').length / live.length) * 100) : null,
      projects_on_track_pct: proj.length ? r1((proj.filter((p) => p.health === 'VERDE').length / proj.length) * 100) : null,
      co2_intensity: esg.current.intensity,
    };
    return { values: v, epm: e, people: ppl, overdue: ov, esg };
  }

  /** Estado de um indicador face à meta (verde / amarelo / vermelho) */
  private status(value: number | null, target: number | null, direction: string, tol = 10) {
    if (value == null || target == null) return 'SEM_DADOS';
    const up = direction !== 'DESCER';
    const ok = up ? value >= target : value <= target;
    if (ok) return 'VERDE';
    const gap = Math.abs(value - target) / (Math.abs(target) || 1);
    return gap * 100 <= tol ? 'AMARELO' : 'VERMELHO';
  }

  async scorecard(companyId: string) {
    const [m, kpis, vals, objectives] = await Promise.all([
      this.metrics(companyId),
      this.recs(companyId, 'kpis'),
      this.recs(companyId, 'kpiValues'),
      this.recs(companyId, 'objectives'),
    ]);
    const rows: Row[] = kpis.map((k) => {
      const hist = vals.filter((x) => x.kpiId === k.id).sort((a, b) => String(a.period).localeCompare(String(b.period)));
      const last = hist[hist.length - 1];
      const value = k.metric && k.metric in m.values ? m.values[k.metric] : last?.value != null ? num(last.value) : k.manualValue != null ? num(k.manualValue) : null;
      const target = k.target != null ? num(k.target) : null;
      const st = this.status(value, target, k.direction, num(k.tolerancePct ?? 10));
      const progress =
        value != null && target != null && k.baseline != null && target !== num(k.baseline)
          ? Math.max(0, Math.min(150, r1(((value - num(k.baseline)) / (target - num(k.baseline))) * 100)))
          : null;
      return {
        ...k,
        value,
        target,
        status: st,
        progress,
        auto: !!k.metric,
        metricLabel: k.metric ? METRICS[k.metric]?.label : '',
        history: hist.map((h) => ({ period: h.period, label: mlabel(h.period), value: num(h.value), target: h.target != null ? num(h.target) : target })),
      };
    });
    const score = (xs: Row[]) => {
      const w = xs.filter((x) => x.status !== 'SEM_DADOS');
      return w.length ? Math.round((w.reduce((t, x) => t + (x.status === 'VERDE' ? 100 : x.status === 'AMARELO' ? 60 : 20), 0) / w.length) * 10) / 10 : null;
    };
    const perspectives = ['FINANCEIRA', 'CLIENTES', 'PROCESSOS', 'APRENDIZAGEM'].map((p) => {
      const ks = rows.filter((r) => r.perspective === p);
      const os = objectives.filter((o) => o.perspective === p);
      return {
        perspective: p,
        score: score(ks),
        kpis: ks,
        objectives: os.map((o) => ({ ...o, kpis: ks.filter((k) => k.objectiveId === o.id).map((k) => ({ id: k.id, name: k.name, status: k.status })) })),
        green: ks.filter((k) => k.status === 'VERDE').length,
        yellow: ks.filter((k) => k.status === 'AMARELO').length,
        red: ks.filter((k) => k.status === 'VERMELHO').length,
      };
    });
    return { score: score(rows), perspectives, kpis: rows, metrics: Object.entries(METRICS).map(([key, x]) => ({ key, ...x, value: m.values[key] })) };
  }

  /** Alertas críticos: financeiros, comerciais, de risco, de governação e de prazos */
  async alerts(companyId: string): Promise<Alert[]> {
    const s = await this.core.settings(companyId);
    const A = s.alerts;
    const [m, fc, risks, contracts, licenses, insurance, decisions, findings, gdpr, milestones, projects, obligations] = await Promise.all([
      this.metrics(companyId),
      this.treasury.forecast(companyId, 8).catch(() => null),
      this.recs(companyId, 'risks'),
      this.recs(companyId, 'contracts'),
      this.recs(companyId, 'licenses'),
      this.recs(companyId, 'insurance'),
      this.recs(companyId, 'decisions'),
      this.recs(companyId, 'findings'),
      this.recs(companyId, 'gdprRequests'),
      this.recs(companyId, 'milestones'),
      this.recs(companyId, 'projects'),
      this.obligations(companyId),
    ]);
    const e = m.epm;
    const out: Alert[] = [];
    const add = (severity: Alert['severity'], area: string, title: string, detail: string, link: string) => out.push({ severity, area, title, detail, link });
    if (e.is.result < 0) add('CRITICO', 'Resultados', 'Resultado líquido negativo nos últimos 12 meses', eur(e.is.result), '/executive/fin/income');
    if (e.is.ebitda < 0) add('CRITICO', 'Resultados', 'EBITDA negativo', eur(e.is.ebitda), '/executive/fin/ebitda');
    if (e.growth.salesYoY != null && e.growth.salesYoY < -10) add('ALTO', 'Vendas', 'Quebra das vendas face ao ano anterior', pp(e.growth.salesYoY), '/executive/dash/global');
    if (e.debt.netDebtToEbitda != null && e.debt.netDebtToEbitda > A.netDebtToEbitda)
      add('ALTO', 'Dívida', 'Endividamento elevado', `Dívida líquida / EBITDA ${xx(e.debt.netDebtToEbitda)} (limite ${xx(A.netDebtToEbitda)})`, '/executive/fin/debt');
    if (e.debt.dscr != null && e.debt.dscr < 1.2)
      add(
        e.debt.dscr < 1 ? 'CRITICO' : 'ALTO',
        'Dívida',
        'Cobertura do serviço da dívida insuficiente',
        `DSCR ${xx(e.debt.dscr)} (mínimo bancário habitual 1,2x)`,
        '/executive/fin/debt',
      );
    if (e.liquidity.current != null && e.liquidity.current < A.currentRatio)
      add('ALTO', 'Liquidez', 'Liquidez geral abaixo do limite', xx(e.liquidity.current), '/executive/fin/liquidity');
    if (e.bs.totalEquity < num(e.bs.equity.capital) / 2)
      add(
        'CRITICO',
        'Societário',
        'Perda de metade do capital social',
        `Capital próprio ${eur(e.bs.totalEquity)} < 50% do capital social: os sócios têm de ser informados e tomar medidas (CSC, art. 35.º)`,
        '/executive/fin/balance',
      );
    if (e.cash.cashMonths != null && e.cash.cashMonths < A.cashMonths)
      add('ALTO', 'Tesouraria', 'Pouca disponibilidade de caixa', `${e.cash.cashMonths} meses de gastos cobertos`, '/executive/fin/cashflow');
    const neg = fc?.weeks?.find((w) => num(w.closing) < 0);
    if (neg) add('CRITICO', 'Tesouraria', 'Previsão de saldo negativo', `Semana de ${neg.from}: ${eur(neg.closing)}`, '/executive/budget/treasury');
    if (m.overdue.pct != null && m.overdue.pct > A.overduePct)
      add('MEDIO', 'Clientes', 'Dívida vencida de clientes elevada', `${eur(m.overdue.overdue)} (${pp(m.overdue.pct)} da dívida em aberto)`, '/executive/risk/commercial');
    if (e.concentration.customers.top1 > A.customerConcentrationPct)
      add(
        'ALTO',
        'Clientes',
        'Dependência de um cliente',
        `${e.concentration.customers.top[0]?.name}: ${pp(e.concentration.customers.top1)} das vendas`,
        '/executive/risk/commercial',
      );
    if (e.returns.spread != null && e.returns.spread < 0)
      add(
        'MEDIO',
        'Criação de valor',
        'A empresa está a destruir valor (ROIC < WACC)',
        `ROIC ${pp(e.returns.roic)} · WACC ${pp(e.returns.wacc)} · EVA ${eur(e.returns.eva)}`,
        '/executive/fin/returns',
      );
    for (const r of risks.filter((x) => x.status === 'ATIVO' && x.score >= 15))
      add('ALTO', 'Riscos', `Risco crítico: ${r.title}`, `Probabilidade ${r.probability} × impacto ${r.impact}${r.owner ? ` · ${r.owner}` : ''}`, '/executive/risk/matrix');
    for (const c of contracts.filter((x) => x.alert))
      add(
        c.alert === 'PRE_AVISO' ? 'ALTO' : 'MEDIO',
        'Contratos',
        `${c.alert === 'PRE_AVISO' ? 'Prazo de denúncia a terminar' : c.alert === 'TERMINADO' ? 'Contrato terminado' : 'Contrato a terminar'}: ${c.title}`,
        `Fim ${c.endDate}${c.daysToNotice != null ? ` · pré-aviso em ${c.daysToNotice} dias` : ''}`,
        '/executive/gov/contracts',
      );
    for (const l of licenses.filter((x) => x.daysToExpiry != null && x.daysToExpiry <= 60))
      add(l.daysToExpiry < 0 ? 'CRITICO' : 'MEDIO', 'Licenças', `${l.daysToExpiry < 0 ? 'Caducada' : 'A caducar'}: ${l.name}`, `Validade ${l.expires}`, '/executive/gov/licenses');
    for (const i of insurance.filter((x) => x.daysToRenewal != null && x.daysToRenewal <= 30))
      add(i.daysToRenewal < 0 ? 'CRITICO' : 'MEDIO', 'Seguros', `Renovação do seguro: ${i.name}`, `${i.renewal} · ${i.insurer ?? ''}`, '/executive/gov/insurance');
    for (const d of decisions.filter((x) => x.overdue))
      add('MEDIO', 'Decisões', `Decisão em atraso: ${d.title}`, `Prazo ${d.dueDate}${d.amount ? ` · ${eur(d.amount)}` : ''}`, '/executive/decisions/pending');
    for (const f of findings.filter((x) => x.late && ['ALTA', 'CRITICA'].includes(x.severity)))
      add('ALTO', 'Auditoria', `Recomendação em atraso: ${f.title}`, `Prazo ${f.dueDate}`, '/executive/gov/audit');
    for (const g of gdpr.filter((x) => x.overdue))
      add('CRITICO', 'RGPD', `Pedido do titular fora de prazo: ${g.subject}`, `Recebido ${g.receivedAt} · prazo ${g.dueDate}`, '/executive/gov/gdpr');
    for (const ms of milestones.filter((x) => x.late))
      add('MEDIO', 'Projetos', `Marco atrasado: ${ms.title}`, `${ms.projectName ?? ''} · ${ms.dueDate}`, '/executive/projects/milestones');
    for (const p of projects.filter((x) => x.health === 'VERMELHO' && x.status === 'EM_CURSO'))
      add('ALTO', 'Projetos', `Projeto em risco: ${p.name}`, p.manager ?? '', '/executive/projects/current');
    for (const o of obligations.items.filter((x) => !x.done && x.daysLeft != null && x.daysLeft <= 15 && x.daysLeft >= -90))
      add(o.daysLeft < 0 ? 'CRITICO' : 'MEDIO', 'Obrigações', `${o.daysLeft < 0 ? 'Em atraso' : 'A terminar'}: ${o.title}`, `Prazo ${o.due}`, '/executive/gov/obligations');
    const order = { CRITICO: 0, ALTO: 1, MEDIO: 2 };
    return out.sort((a, b) => order[a.severity] - order[b.severity]);
  }

  /** Visão global da empresa (torre de controlo) */
  async tower(companyId: string) {
    const [m, alerts, rolling, decisions, risks, projects, sc] = await Promise.all([
      this.metrics(companyId),
      this.alerts(companyId),
      this.fin.rolling(companyId),
      this.recs(companyId, 'decisions'),
      this.recs(companyId, 'risks'),
      this.recs(companyId, 'projects'),
      this.scorecard(companyId),
    ]);
    const e = m.epm;
    const hist = rolling.history.slice(-12);
    return {
      company: await this.core.companyName(companyId),
      at: e.at,
      kpis: {
        sales: e.is.sales,
        salesYoY: e.growth.salesYoY,
        ebitda: e.is.ebitda,
        ebitdaPct: e.is.ebitdaPct,
        result: e.is.result,
        netMarginPct: e.is.netMarginPct,
        cash: e.debt.cash,
        netDebt: e.debt.netDebt,
        netDebtToEbitda: e.debt.netDebtToEbitda,
        fcf: e.cash.fcf,
        roe: e.returns.roe,
        roic: e.returns.roic,
        eva: e.returns.eva,
        equityValue: e.valuation.dcf.equity,
        headcount: m.people.headcount,
        overdue: m.overdue.overdue,
        ccc: e.cash.ccc,
        score: sc.score,
      },
      spark: { sales: hist.map((h) => h.sales), ebitda: hist.map((h) => h.ebitda) },
      months: [...hist, ...rolling.forecast.slice(0, 3)],
      alerts: alerts.slice(0, 12),
      alertCount: {
        CRITICO: alerts.filter((a) => a.severity === 'CRITICO').length,
        ALTO: alerts.filter((a) => a.severity === 'ALTO').length,
        MEDIO: alerts.filter((a) => a.severity === 'MEDIO').length,
      },
      decisions: decisions.filter((d) => d.status === 'PENDENTE').slice(0, 6),
      risks: risks
        .filter((r) => r.status === 'ATIVO')
        .sort((a, b) => b.score - a.score)
        .slice(0, 6),
      projects: projects.filter((p) => ['EM_CURSO', 'APROVADO'].includes(p.status)).slice(0, 8),
      perspectives: sc.perspectives.map((p) => ({ perspective: p.perspective, score: p.score, green: p.green, yellow: p.yellow, red: p.red })),
      next12: rolling.next12,
    };
  }

  /** Indicadores estratégicos: todas as métricas com histórico de 24 meses e comparação com o ano anterior */
  async indicators(companyId: string) {
    const [m, eff, trends] = await Promise.all([this.metrics(companyId), this.fin.efficiency(companyId), this.fin.trends(companyId)]);
    const e = m.epm;
    const rp = e.ratiosPrev;
    const row = (key: string, prev: number | null) => ({
      key,
      ...METRICS[key],
      value: m.values[key],
      prev,
      delta: m.values[key] != null && prev != null ? r2(num(m.values[key]) - prev) : null,
    });
    return {
      groups: [
        {
          title: 'Crescimento e rentabilidade',
          rows: [
            row('sales_ltm', e.isPrev.sales),
            row('sales_growth', null),
            row('gross_margin_pct', e.isPrev.grossMarginPct),
            row('ebitda_pct', e.isPrev.ebitdaPct),
            row('net_margin_pct', e.isPrev.netMarginPct),
            row('roe', rp.roe),
            row('roa', rp.roa),
            row('roic', null),
            row('eva', null),
          ],
        },
        {
          title: 'Caixa e solidez',
          rows: [
            row('fcf', null),
            row('current_ratio', rp.currentRatio),
            row('equity_ratio', rp.equityRatio),
            row('net_debt_ebitda', rp.netDebtToEbitda),
            row('dso', rp.dso),
            row('dpo', rp.dpo),
            row('dio', rp.dio),
            row('ccc', rp.dso != null && rp.dio != null && rp.dpo != null ? rp.dso + rp.dio - rp.dpo : null),
          ],
        },
        { title: 'Clientes e mercado', rows: [row('customers_active', null), row('top5_customers', null), row('overdue_pct', null)] },
        {
          title: 'Pessoas e processos',
          rows: [
            row('headcount', null),
            row('revenue_per_employee', null),
            row('staff_cost_pct', e.isPrev.sales ? r1((e.isPrev.staff / e.isPrev.sales) * 100) : null),
            row('training_hours', null),
            row('turnover', null),
            row('actions_done_pct', null),
            row('projects_on_track_pct', null),
            row('co2_intensity', null),
          ],
        },
      ],
      efficiency: eff.months,
      trends,
    };
  }

  /** Calendário de obrigações societárias e fiscais, com prazos dos registos (contratos, licenças, seguros, RGPD) */
  async obligations(companyId: string, year = Number(todayIso().slice(0, 4))) {
    const today = todayIso();
    const done = await this.core.rows<Row>(sql`select key, done_at from exec_obligations_done where company_id = ${companyId}`);
    const doneMap = new Map(done.map((d) => [d.key, d.done_at]));
    const items: Row[] = [];
    for (const y of [year, year + 1]) {
      for (const o of CORPORATE) {
        const due = `${y}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
        const exercise = y - (o.offset ?? 0);
        const key = `${o.code}:${exercise}`;
        const d = (Date.parse(due) - Date.parse(today)) / 86400000;
        if (y === year + 1 && d > 120) continue;
        items.push({
          key,
          code: o.code,
          title: o.title,
          base: o.base,
          area: o.area,
          exercise,
          due,
          daysLeft: Math.round(d),
          done: doneMap.has(key),
          doneAt: doneMap.get(key) ?? null,
          kind: 'LEGAL',
        });
      }
    }
    const [contracts, licenses, insurance] = await Promise.all([this.recs(companyId, 'contracts'), this.recs(companyId, 'licenses'), this.recs(companyId, 'insurance')]);
    for (const c of contracts.filter((x) => x.status === 'ATIVO' && x.endDate && x.endDate >= today)) {
      const notice = addDays(c.endDate, -num(c.noticeDays));
      // pré-aviso já passou: com renovação automática o contrato renova-se (nada a decidir); a termo, conta o fim do contrato
      if (notice < today && c.autoRenew) continue;
      const due = notice < today ? c.endDate : notice;
      const title = notice < today ? `Contrato termina: ${c.title}` : `Decidir renovação/denúncia: ${c.title}`;
      items.push({
        key: `CONTRATO:${c.id}:${c.endDate}`,
        title,
        base: c.autoRenew ? 'Renovação automática — denunciar até ao fim do pré-aviso' : 'Contrato a termo',
        area: 'Contratos',
        due,
        daysLeft: Math.round((Date.parse(due) - Date.parse(today)) / 86400000),
        kind: 'REGISTO',
      });
    }
    for (const l of licenses.filter((x) => x.expires))
      items.push({
        key: `LICENCA:${l.id}:${l.expires}`,
        title: `Renovar: ${l.name}`,
        base: l.issuer ?? '',
        area: 'Licenças',
        due: l.expires,
        daysLeft: l.daysToExpiry,
        kind: 'REGISTO',
      });
    for (const i of insurance.filter((x) => x.renewal))
      items.push({
        key: `SEGURO:${i.id}:${i.renewal}`,
        title: `Renovação do seguro: ${i.name}`,
        base: i.insurer ?? '',
        area: 'Seguros',
        due: i.renewal,
        daysLeft: i.daysToRenewal,
        kind: 'REGISTO',
      });
    for (const it of items)
      if (it.kind === 'REGISTO') {
        it.done = doneMap.has(it.key);
        it.doneAt = doneMap.get(it.key) ?? null;
      }
    items.sort((a, b) => String(a.due).localeCompare(String(b.due)));
    return {
      year,
      items: items.filter((i) => i.daysLeft == null || i.daysLeft > -400),
      overdue: items.filter((i) => !i.done && i.daysLeft != null && i.daysLeft < 0).length,
      next30: items.filter((i) => !i.done && i.daysLeft != null && i.daysLeft >= 0 && i.daysLeft <= 30).length,
    };
  }

  async markObligation(ctx: CompanyContext, user: AuthUser, key: string, done: boolean) {
    if (!key || key.length > 120) throw bad('Obrigação inválida');
    if (done)
      await this.core.rows(
        sql`insert into exec_obligations_done (company_id, key, done_at, user_id) values (${ctx.companyId}, ${key}, now(), ${user.id}) on conflict (company_id, key) do update set done_at = now(), user_id = ${user.id}`,
      );
    else await this.core.rows(sql`delete from exec_obligations_done where company_id = ${ctx.companyId} and key = ${key}`);
    await this.core.log(ctx, user, done ? 'done' : 'undone', 'obligation', ctx.companyId, { key });
    return { ok: true };
  }

  /** Controlo interno: testes automáticos sobre os dados do ERP (segregação, anulações, preços, aprovações) */
  async controlChecks(companyId: string) {
    const today = todayIso();
    const f90 = addDays(today, -90);
    const q = async (s: ReturnType<typeof sql>): Promise<Row> => (await this.core.rows<Row>(s).catch(() => [{} as Row]))[0] ?? {};
    const [docs, fsNoNif, belowCost, admins, pendingPo, credit, negStock, expenses, editsAfter] = await Promise.all([
      q(sql`select count(*) filter (where status = 'A')::int cancelled, count(*) filter (where document_type = 'NC' and status = 'N')::int nc, count(*) filter (where document_type in ('FT','FS','FR') and status = 'N')::int ft,
              coalesce(sum(net_total) filter (where document_type = 'NC' and status = 'N'), 0)::float ncv, coalesce(sum(net_total) filter (where document_type in ('FT','FS','FR') and status = 'N'), 0)::float ftv
            from documents where company_id = ${companyId} and date >= ${f90}`),
      q(
        sql`select count(*)::int n from documents where company_id = ${companyId} and status = 'N' and document_type = 'FS' and gross_total > 1000 and (customer_tax_id is null or customer_tax_id in ('', '999999990')) and date >= ${addDays(today, -365)}`,
      ),
      q(sql`select count(*)::int n, coalesce(sum(l.quantity * coalesce(l.unit_factor, 1) * l.unit_cost - l.net_amount), 0)::float loss from document_lines l join documents d on d.id = l.document_id
            where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR') and d.date >= ${addDays(today, -30)} and not coalesce(l.is_offer, false) and l.unit_cost > 0 and l.net_amount < l.quantity * coalesce(l.unit_factor, 1) * l.unit_cost`),
      q(sql`select count(*)::int n from company_users where company_id = ${companyId} and role = 'ADMIN'`),
      q(sql`select count(*)::int n from purchase_documents where company_id = ${companyId} and approval_status = 'P' and date < ${addDays(today, -7)}`),
      q(sql`select count(*)::int n from (select c.id, c.credit_limit, sum(d.open_amount) open from customers c join documents d on d.customer_id = c.id and d.status = 'N' and d.document_type in ('FT','ND') and d.open_amount > 0
            where c.company_id = ${companyId} and c.credit_limit > 0 group by 1, 2 having sum(d.open_amount) > c.credit_limit) x`),
      q(sql`select count(*)::int n from stock_levels where company_id = ${companyId} and quantity < 0`),
      q(sql`select count(*)::int n from hr_expenses where company_id = ${companyId} and status = 'SUBMETIDA' and date < ${addDays(today, -15)}`),
      q(sql`select count(*)::int n from audit_logs where company_id = ${companyId} and action in ('delete','cancel','void') and created_at >= ${f90}`),
    ]);
    const c = (code: string, title: string, value: string, ok: boolean | null, rule: string, link: string) => ({
      code,
      title,
      value,
      result: ok == null ? 'INFO' : ok ? 'OK' : 'EXCECAO',
      rule,
      link,
    });
    const ncPct = pct(num(docs.ncv), num(docs.ftv));
    return {
      checks: [
        c(
          'ANUL',
          'Documentos de venda anulados (90 dias)',
          String(num(docs.cancelled)),
          num(docs.cancelled) <= Math.max(3, num(docs.ft) * 0.02),
          'Até 2% das faturas emitidas',
          '/vendas/documentos',
        ),
        c('NC', 'Notas de crédito sobre vendas (90 dias)', `${num(docs.nc)} · ${pp(ncPct)}`, ncPct == null || ncPct <= 5, 'Até 5% do valor faturado', '/vendas/documentos'),
        c(
          'FS1000',
          'Faturas simplificadas acima de 1000 € sem NIF (12 meses)',
          String(num(fsNoNif.n)),
          num(fsNoNif.n) === 0,
          'Fatura simplificada só até 1000 € a consumidores finais (CIVA, art. 40.º)',
          '/vendas/documentos',
        ),
        c(
          'CUSTO',
          'Vendas abaixo do custo (30 dias, sem ofertas)',
          `${num(belowCost.n)} linhas · ${eur(belowCost.loss)}`,
          num(belowCost.n) === 0,
          'Nenhuma venda abaixo do custo sem autorização',
          '/vendas/inteligencia/vendas',
        ),
        c('CREDITO', 'Clientes acima do limite de crédito', String(num(credit.n)), num(credit.n) === 0, 'Dívida em aberto ≤ limite de crédito', '/financeiro/receber/risco'),
        c('APROV', 'Encomendas a fornecedores por aprovar há mais de 7 dias', String(num(pendingPo.n)), num(pendingPo.n) === 0, 'Aprovação em 7 dias', '/compras'),
        c('DESP', 'Despesas de colaboradores por decidir há mais de 15 dias', String(num(expenses.n)), num(expenses.n) === 0, 'Decisão em 15 dias', '/rh/despesas/despesas'),
        c('STOCK', 'Artigos com stock negativo', String(num(negStock.n)), num(negStock.n) === 0, 'O stock nunca pode ser negativo', '/stocks'),
        c(
          'ADMIN',
          'Utilizadores com perfil de administrador',
          String(num(admins.n)),
          num(admins.n) <= 2,
          'Segregação de funções: no máximo 2 administradores',
          '/configuracao?tab=utilizadores',
        ),
        c('APAG', 'Anulações e eliminações registadas na auditoria (90 dias)', String(num(editsAfter.n)), null, 'Para revisão periódica', '/configuracao?tab=auditoria'),
      ],
    };
  }

  /** Sustentabilidade: ambiente (âmbitos 1, 2 e 3), social e governação */
  async esg(companyId: string) {
    const s = await this.core.settings(companyId);
    const f = s.emission;
    const recs = await this.recs(companyId, 'esg');
    const [tms] = await this.core
      .rows<Row>(
        sql`select to_char(coalesce(finished_at, planned_start), 'YYYY') y, coalesce(sum(fuel_l), 0)::float l, coalesce(sum(co2_kg), 0)::float co2 from tms_trips where company_id = ${companyId} group by 1 order by 1 desc limit 1`,
      )
      .catch(() => [undefined]);
    const byYear = new Map<string, Row>();
    for (const r of recs) {
      const y = String(r.period).slice(0, 4);
      const a = byYear.get(y) ?? {
        year: y,
        electricityKwh: 0,
        renewableKwh: 0,
        naturalGasKwh: 0,
        dieselL: 0,
        gasolineL: 0,
        lpgKg: 0,
        waterM3: 0,
        wasteKg: 0,
        recycledKg: 0,
        flightKm: 0,
        energyCost: 0,
        months: new Set(),
      };
      for (const k of ['electricityKwh', 'naturalGasKwh', 'dieselL', 'gasolineL', 'lpgKg', 'waterM3', 'wasteKg', 'recycledKg', 'flightKm', 'energyCost']) a[k] += num(r[k]);
      a.renewableKwh += (num(r.electricityKwh) * num(r.renewablePct)) / 100;
      a.months.add(r.period);
      byYear.set(y, a);
    }
    const sales = await this.fin.years(companyId, 3);
    const years = [...byYear.values()]
      .sort((a, b) => a.year.localeCompare(b.year))
      .map((a) => {
        const scope1 = (a.dieselL * f.dieselL + a.gasolineL * f.gasolineL + a.naturalGasKwh * f.naturalGasKwh + a.lpgKg * f.lpgKg) / 1000;
        const scope2 = ((a.electricityKwh - a.renewableKwh) * f.electricityKwh) / 1000;
        const scope3 = (a.flightKm * f.flightKm) / 1000;
        const total = scope1 + scope2 + scope3;
        const sy = sales.find((x) => String(x.year) === a.year)?.sales ?? 0;
        const energyMwh = (a.electricityKwh + a.naturalGasKwh + a.dieselL * 10 + a.gasolineL * 9.1 + a.lpgKg * 12.8) / 1000;
        return {
          year: a.year,
          months: a.months.size,
          electricityKwh: r2(a.electricityKwh),
          renewablePct: a.electricityKwh ? r1((a.renewableKwh / a.electricityKwh) * 100) : null,
          energyMwh: r1(energyMwh),
          energyCost: r2(a.energyCost),
          waterM3: r2(a.waterM3),
          wasteKg: r2(a.wasteKg),
          recyclingPct: a.wasteKg ? r1((a.recycledKg / a.wasteKg) * 100) : null,
          scope1: r2(scope1),
          scope2: r2(scope2),
          scope3: r2(scope3),
          total: r2(total),
          intensity: sy ? r2(total / (sy / 1e6)) : null,
        };
      });
    const monthly = recs
      .map((r) => ({
        period: r.period,
        label: mlabel(r.period),
        electricityKwh: num(r.electricityKwh),
        co2: r2(
          (num(r.dieselL) * f.dieselL +
            num(r.gasolineL) * f.gasolineL +
            num(r.naturalGasKwh) * f.naturalGasKwh +
            num(r.lpgKg) * f.lpgKg +
            num(r.electricityKwh) * (1 - num(r.renewablePct) / 100) * f.electricityKwh +
            num(r.flightKm) * f.flightKm) /
            1000,
        ),
        energyCost: num(r.energyCost),
        siteName: r.siteName,
      }))
      .sort((a, b) => String(a.period).localeCompare(String(b.period)));
    return {
      factors: f,
      years,
      current: years[years.length - 1] ?? { intensity: null },
      monthly,
      fleet: tms ? { year: tms.y, fuelL: r2(num(tms.l)), co2Kg: r2(num(tms.co2)) } : null,
    };
  }

  async esgSocial(companyId: string) {
    const [p, social, bodies, pol] = await Promise.all([
      this.people(companyId),
      this.recs(companyId, 'social'),
      this.recs(companyId, 'bodies'),
      this.core.rows<Row>(sql`select count(*)::int n from hr_policies where company_id = ${companyId}`).catch(() => [{ n: 0 }]),
    ]);
    const year = todayIso().slice(0, 4);
    const ys = social.filter((s) => String(s.date ?? '').startsWith(year));
    const active = bodies.filter((b) => !b.endDate || b.endDate >= todayIso());
    return {
      social: {
        ...p,
        actions: ys.length,
        donations: r2(ys.reduce((t, s) => t + num(s.amount), 0)),
        volunteerHours: r1(ys.reduce((t, s) => t + num(s.hours), 0)),
        beneficiaries: ys.reduce((t, s) => t + num(s.people), 0),
        list: social,
      },
      governance: {
        members: active.length,
        independentPct: active.length ? r1((active.filter((b) => b.independent).length / active.length) * 100) : null,
        womenPct: active.filter((b) => b.gender).length ? r1((active.filter((b) => b.gender === 'F').length / active.filter((b) => b.gender).length) * 100) : null,
        executivePct: active.length ? r1((active.filter((b) => b.executive).length / active.length) * 100) : null,
        policies: num(pol[0]?.n),
      },
    };
  }

  /** Matriz e indicadores de risco (registos + riscos medidos no ERP) */
  async riskOverview(companyId: string) {
    const [risks, e, ov, credit] = await Promise.all([
      this.recs(companyId, 'risks'),
      this.fin.epm(companyId),
      this.overdue(companyId),
      this.ops.creditRisk(companyId).catch(() => null),
    ]);
    const matrix = Array.from({ length: 5 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) =>
        risks
          .filter((r) => r.status !== 'FECHADO' && r.impact === 5 - i && r.probability === j + 1)
          .map((r) => ({ id: r.id, number: r.number, title: r.title, category: r.category })),
      ),
    );
    const residual = Array.from({ length: 5 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) =>
        risks
          .filter((r) => r.status !== 'FECHADO' && r.residualImpact === 5 - i && r.residualProbability === j + 1)
          .map((r) => ({ id: r.id, number: r.number, title: r.title, category: r.category })),
      ),
    );
    const byCat = Object.fromEntries(
      ['FINANCEIRO', 'COMERCIAL', 'OPERACIONAL', 'FORNECEDORES', 'TECNOLOGICO', 'LEGAL', 'ESTRATEGICO', 'AMBIENTAL'].map((c) => {
        const rs = risks.filter((r) => r.category === c && r.status !== 'FECHADO');
        return [
          c,
          {
            count: rs.length,
            critical: rs.filter((r) => r.score >= 15).length,
            exposure: r2(rs.reduce((t, r) => t + num(r.exposure), 0)),
            avgScore: rs.length ? r1(rs.reduce((t, r) => t + r.score, 0) / rs.length) : 0,
          },
        ];
      }),
    );
    const loans = e.debt.loans;
    const variable = loans.filter((l) => num(l.rate) > 0);
    return {
      risks,
      matrix,
      residual,
      byCategory: byCat,
      measured: {
        financial: {
          netDebtToEbitda: e.debt.netDebtToEbitda,
          dscr: e.debt.dscr,
          interestCover: e.debt.interestCover,
          currentRatio: e.liquidity.current,
          equityRatio: e.debt.equityRatio,
          cashMonths: e.cash.cashMonths,
          // impacto de +1 p.p. nas taxas de juro (dívida total)
          rateShock: r2(e.debt.total * 0.01),
          loans: variable.length,
        },
        commercial: { concentration: e.concentration.customers, overdue: ov, creditRisk: credit },
        suppliers: e.concentration.suppliers,
      },
    };
  }

  /** Assistente de administração: responde a perguntas com os números da empresa */
  async ask(companyId: string, question: string) {
    const q = String(question ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!q.trim()) throw bad('Escreva a pergunta');
    const m = await this.metrics(companyId);
    const e = m.epm;
    const has = (...w: string[]) => w.some((x) => q.includes(x));
    const lines: string[] = [];
    let link = '';
    if (has('venda', 'fatura', 'receita', 'volume de negocio')) {
      lines.push(`Vendas dos últimos 12 meses: ${eur(e.is.sales)} (${pp(e.growth.salesYoY)} face aos 12 meses anteriores). CAGR ${e.growth.cagrYears}: ${pp(e.growth.cagr)}.`);
      link = '/executive/dash/global';
    }
    if (has('ebitda', 'ebit', 'resultado', 'lucro', 'margem', 'rentab')) {
      lines.push(
        `EBITDA ${eur(e.is.ebitda)} (${pp(e.is.ebitdaPct)}), EBIT ${eur(e.is.ebit)} (${pp(e.is.ebitPct)}), resultado líquido ${eur(e.is.result)} (${pp(e.is.netMarginPct)}). Margem bruta ${pp(e.is.grossMarginPct)}.`,
      );
      link ||= '/executive/fin/ebitda';
    }
    if (has('roe', 'roa', 'roic', 'roce', 'eva', 'valor', 'wacc')) {
      lines.push(
        `ROE ${pp(e.returns.roe)}, ROA ${pp(e.returns.roa)}, ROIC ${pp(e.returns.roic)}, ROCE ${pp(e.returns.roce)}. WACC ${pp(e.returns.wacc)} → EVA ${eur(e.returns.eva)} (${num(e.returns.eva) >= 0 ? 'cria valor' : 'destrói valor'}).`,
      );
      link ||= '/executive/fin/returns';
    }
    if (has('divida', 'endivid', 'banco', 'emprest', 'dscr', 'juro')) {
      lines.push(
        `Dívida financeira ${eur(e.debt.total)}, caixa ${eur(e.debt.cash)}, dívida líquida ${eur(e.debt.netDebt)} = ${xx(e.debt.netDebtToEbitda)} o EBITDA. DSCR ${xx(e.debt.dscr)}; serviço da dívida nos próximos 12 meses ${eur(e.debt.service12)}.`,
      );
      link ||= '/executive/fin/debt';
    }
    if (has('caixa', 'tesour', 'liquidez', 'cash', 'fluxo')) {
      lines.push(
        `Caixa ${eur(e.debt.cash)} (${e.cash.cashMonths ?? '—'} meses de gastos). Fluxo de caixa operacional ${eur(e.cash.operating)}, CAPEX ${eur(e.cash.capex)}, fluxo de caixa livre ${eur(e.cash.fcf)}. Liquidez geral ${xx(e.liquidity.current)}.`,
      );
      link ||= '/executive/fin/cashflow';
    }
    if (has('prazo', 'receb', 'pmr', 'dso', 'ciclo', 'fundo de maneio')) {
      lines.push(
        `Prazo médio de recebimento ${e.cash.dso ?? '—'} dias, de pagamento ${e.cash.dpo ?? '—'} dias, de stocks ${e.cash.dio ?? '—'} dias → ciclo de caixa ${e.cash.ccc ?? '—'} dias. Fundo de maneio operacional ${eur(e.cash.opWorkingCapital)}.`,
      );
      link ||= '/executive/analyses';
    }
    if (has('cliente', 'concentr', 'dependen')) {
      const c = e.concentration.customers;
      lines.push(
        `O maior cliente pesa ${pp(c.top1)} e os 5 maiores ${pp(c.top5)} das vendas (índice HHI ${c.hhi}: concentração ${c.level.toLowerCase()}). Dívida vencida: ${eur(m.overdue.overdue)}.`,
      );
      link ||= '/executive/risk/commercial';
    }
    if (has('fornecedor', 'compra')) {
      const c = e.concentration.suppliers;
      lines.push(`O maior fornecedor representa ${pp(c.top1)} e os 5 maiores ${pp(c.top5)} das compras (HHI ${c.hhi}).`);
      link ||= '/executive/risk/suppliers';
    }
    if (has('colaborador', 'pessoal', 'pessoas', 'rh', 'equipa')) {
      lines.push(
        `${m.people.headcount} colaboradores; vendas por colaborador ${eur(m.values.revenue_per_employee)}; gastos com pessoal ${pp(m.values.staff_cost_pct)} das vendas; rotação ${pp(m.people.turnover)}.`,
      );
      link ||= '/executive/perf/efficiency';
    }
    if (has('equilibrio', 'break', 'ponto morto')) {
      lines.push(
        `Ponto de equilíbrio: ${eur(e.breakEven.breakEven)} de vendas por ano; margem de segurança ${pp(e.breakEven.safetyMarginPct)}; margem de contribuição ${pp(e.breakEven.contributionPct)}; alavanca operacional ${xx(e.breakEven.operatingLeverage)}.`,
      );
      link ||= '/executive/analyses';
    }
    if (has('avalia', 'quanto vale', 'valuation', 'valor da empresa')) {
      lines.push(
        `Valor do capital próprio estimado: ${eur(e.valuation.dcf.equity)} por fluxos de caixa descontados (WACC ${pp(e.valuation.dcf.wacc)}, crescimento ${pp(e.valuation.dcf.terminalGrowth)}) e ${eur(e.valuation.multiples.equity)} por múltiplo de ${e.valuation.multiples.multiple}x o EBITDA. Valor contabilístico ${eur(e.bs.totalEquity)}.`,
      );
      link ||= '/executive/assets/valuation';
    }
    if (has('alerta', 'risco', 'problema', 'preocup', 'atencao')) {
      const al = await this.alerts(companyId);
      lines.push(
        al.length
          ? `${al.length} alertas. Os principais: ${al
              .slice(0, 4)
              .map((a) => a.title)
              .join('; ')}.`
          : 'Não há alertas críticos neste momento.',
      );
      link ||= '/executive/dash/alerts';
    }
    if (has('previs', 'fecho', 'futuro', 'proximo')) {
      const f = await this.fin.forecastResults(companyId);
      lines.push(
        `Previsão para o fecho de ${f.year}: vendas ${eur(f.yearEnd.sales)} e EBITDA ${eur(f.yearEnd.ebitda)}. Próximos 12 meses: vendas ${eur(f.next12.sales)} (tendência ${pp(f.trendPct)}).`,
      );
      link ||= '/executive/ai/forecast';
    }
    if (has('recomend', 'sugest', 'melhorar', 'o que devo', 'conselho')) {
      const r = await this.recommendations(companyId);
      lines.push(...r.items.slice(0, 4).map((x) => `• ${x.title}: ${x.action}`));
      link ||= '/executive/ai/recommendations';
    }
    if (!lines.length)
      lines.push(
        'Posso responder sobre vendas, margens e resultados, EBITDA, ROE/ROIC/EVA, dívida e DSCR, caixa e fluxo de caixa livre, prazos médios, clientes e fornecedores, pessoas, ponto de equilíbrio, avaliação da empresa, alertas, previsões e recomendações.',
      );
    return { answer: lines.join('\n'), link };
  }

  /** Recomendações estratégicas a partir dos indicadores (regras explicáveis) */
  async recommendations(companyId: string) {
    const m = await this.metrics(companyId);
    const e = m.epm;
    const b = e.benchmarks;
    const out: Array<{ area: string; priority: 'ALTA' | 'MEDIA' | 'BAIXA'; title: string; evidence: string; action: string; impact: string; link: string }> = [];
    const add = (area: string, priority: 'ALTA' | 'MEDIA' | 'BAIXA', title: string, evidence: string, action: string, impact: string, link: string) =>
      out.push({ area, priority, title, evidence, action, impact, link });
    const dailySales = (e.is.sales * 1.23) / 365;
    if (e.cash.dso != null && e.cash.dso > b.dso)
      add(
        'Fundo de maneio',
        'ALTA',
        'Reduzir o prazo de recebimento',
        `PMR de ${e.cash.dso} dias contra ${b.dso} de referência`,
        'Rever condições de pagamento, cobrar a dívida vencida e usar débito direto ou descontos de pronto pagamento',
        `Cada 10 dias a menos libertam cerca de ${eur(dailySales * 10)} de caixa`,
        '/executive/risk/commercial',
      );
    if (e.cash.dio != null && e.cash.dio > b.dio)
      add(
        'Fundo de maneio',
        'MEDIA',
        'Reduzir o stock',
        `Prazo médio de stocks de ${e.cash.dio} dias (referência ${b.dio})`,
        'Liquidar stock parado, ajustar pontos de encomenda e negociar entregas mais frequentes',
        `Cada 10 dias a menos libertam cerca de ${eur((e.is.cogs / 365) * 10)}`,
        '/analise/stocks',
      );
    if (e.cash.dpo != null && e.cash.dpo < b.dpo - 10)
      add(
        'Fundo de maneio',
        'BAIXA',
        'Negociar prazos com fornecedores',
        `PMP de ${e.cash.dpo} dias (referência ${b.dpo})`,
        'Negociar prazos de 60 dias com os principais fornecedores, respeitando os prazos legais',
        `Cada 10 dias a mais financiam ${eur((e.is.cogs * 1.23 * 10) / 365)}`,
        '/compras',
      );
    if (e.is.grossMarginPct != null && e.is.grossMarginPct < b.grossMarginPct)
      add(
        'Margens',
        'ALTA',
        'Recuperar margem bruta',
        `Margem bruta de ${pp(e.is.grossMarginPct)} contra ${pp(b.grossMarginPct)}`,
        'Rever tabela de preços e descontos, renegociar compras e reforçar as famílias mais rentáveis',
        `+1 p.p. de margem = ${eur(e.is.sales * 0.01)} de EBITDA`,
        '/executive/perf/activity',
      );
    if (e.is.sales && e.is.staff / e.is.sales > b.staffCostPct / 100)
      add(
        'Eficiência',
        'MEDIA',
        'Aumentar a produtividade do pessoal',
        `Gastos com pessoal = ${pp((e.is.staff / e.is.sales) * 100)} das vendas (referência ${pp(b.staffCostPct)})`,
        'Automatizar tarefas administrativas, rever horários e ligar prémios à produtividade',
        `-1 p.p. = ${eur(e.is.sales * 0.01)}`,
        '/executive/perf/efficiency',
      );
    if (e.debt.netDebtToEbitda != null && e.debt.netDebtToEbitda > b.netDebtToEbitda)
      add(
        'Financiamento',
        'ALTA',
        'Reduzir o endividamento',
        `Dívida líquida = ${xx(e.debt.netDebtToEbitda)} o EBITDA`,
        'Afetar o fluxo de caixa livre a amortizações, adiar CAPEX não essencial e renegociar maturidades',
        'Menor custo financeiro e mais margem para financiar crescimento',
        '/executive/fin/debt',
      );
    if (e.returns.spread != null && e.returns.spread < 0)
      add(
        'Criação de valor',
        'ALTA',
        'O retorno não cobre o custo do capital',
        `ROIC ${pp(e.returns.roic)} < WACC ${pp(e.returns.wacc)}`,
        'Desinvestir ativos pouco rentáveis, reduzir fundo de maneio e concentrar recursos nas unidades com maior retorno',
        `EVA atual ${eur(e.returns.eva)}`,
        '/executive/fin/returns',
      );
    if (e.concentration.customers.top5 > 50)
      add(
        'Risco comercial',
        'MEDIA',
        'Diversificar a carteira de clientes',
        `Os 5 maiores clientes = ${pp(e.concentration.customers.top5)} das vendas`,
        'Plano comercial para novos segmentos e clientes médios; seguro de crédito para os maiores',
        'Menor dependência e risco de crédito',
        '/executive/risk/commercial',
      );
    if (e.opportunity.idleCash > 50000)
      add(
        'Tesouraria',
        'BAIXA',
        'Rentabilizar a caixa excedentária',
        `${eur(e.opportunity.idleCash)} acima de um mês de gastos`,
        'Aplicar em depósitos a prazo, amortizar dívida cara ou investir em projetos com VAL positivo',
        `Custo de oportunidade estimado ${eur(e.opportunity.idleCashCost)} por ano`,
        '/executive/analyses',
      );
    if (e.breakEven.safetyMarginPct != null && e.breakEven.safetyMarginPct < 10)
      add(
        'Risco operacional',
        'ALTA',
        'Margem de segurança reduzida',
        `As vendas só podem cair ${pp(e.breakEven.safetyMarginPct)} até ao ponto de equilíbrio`,
        'Converter gastos fixos em variáveis e rever a estrutura de custos',
        'Menos risco em caso de quebra de vendas',
        '/executive/analyses',
      );
    if (m.people.turnover != null && m.people.turnover > 15)
      add(
        'Pessoas',
        'MEDIA',
        'Reduzir a rotação de pessoal',
        `Rotação de ${pp(m.people.turnover)} nos últimos 12 meses`,
        'Plano de retenção: carreiras, formação e revisão salarial nas funções críticas',
        'Menos custos de recrutamento e perda de conhecimento',
        '/rh/intelligence/retencao',
      );
    if (e.growth.salesYoY != null && e.growth.salesYoY > (e.growth.sustainable ?? 100))
      add(
        'Crescimento',
        'MEDIA',
        'Crescimento acima do sustentável',
        `Vendas +${pp(e.growth.salesYoY)} contra crescimento sustentável de ${pp(e.growth.sustainable)}`,
        'Planear o financiamento do fundo de maneio adicional ou reter mais resultados',
        'Evita tensões de tesouraria',
        '/executive/budget/treasury',
      );
    if (!out.length)
      add(
        'Geral',
        'BAIXA',
        'Indicadores dentro das referências',
        'Nenhum indicador relevante fora das referências do setor',
        'Manter o acompanhamento mensal e rever as metas do Balanced Scorecard',
        '',
        '/executive/strategy/bsc',
      );
    const order = { ALTA: 0, MEDIA: 1, BAIXA: 2 };
    return { items: out.sort((a, c) => order[a.priority] - order[c.priority]) };
  }

  /** Simulação de decisões: compara opções (investimento, contratação, preço, financiamento) */
  async simulateDecision(companyId: string, body: { options?: Array<{ name?: string; capex?: number; cashFlows?: number[]; years?: number; whatIf?: WhatIf }> }) {
    const opts = (body?.options ?? []).slice(0, 5);
    if (!opts.length) throw bad('Indique pelo menos uma opção');
    const s = await this.core.settings(companyId);
    const e = await this.fin.epm(companyId);
    const rate = e.returns.wacc || s.costOfEquity;
    const out = [];
    for (const o of opts) {
      const w = await this.fin.whatIf(companyId, o.whatIf ?? {});
      const delta = w.lines.find((l) => l.label === 'EBITDA')!.delta;
      const years = Math.max(1, Math.min(15, Number(o.years) || 5));
      const flows = o.cashFlows?.length ? o.cashFlows.map(num) : Array.from({ length: years }, () => delta * (1 - s.taxRate / 100));
      const ev = evalInvestment(num(o.capex), flows, rate);
      out.push({
        name: String(o.name ?? `Opção ${out.length + 1}`).slice(0, 80),
        capex: num(o.capex),
        ebitdaDelta: delta,
        resultDelta: w.lines.find((l) => l.label === 'Resultado líquido')!.delta,
        netDebtToEbitda: w.kpis.netDebtToEbitda.scenario,
        roe: w.kpis.roe.scenario,
        ...ev,
        rate,
      });
    }
    const best = [...out].sort((a, b) => b.npv - a.npv)[0];
    return { rate, options: out, best: best?.name ?? null };
  }

  /** Relatórios de gestão (mensal, administração, sócios, consolidado ou personalizado) */
  async report(companyId: string, kind: string, period?: string, sections?: string[]) {
    const today = todayIso();
    const company = await this.core.companyName(companyId);
    const [m, recs, budget, rolling, cons, risks, projects, decisions, esg] = await Promise.all([
      this.metrics(companyId),
      this.recommendations(companyId),
      this.fin.budgetVariance(companyId),
      this.fin.forecastResults(companyId),
      this.fin.consolidated(companyId),
      this.recs(companyId, 'risks'),
      this.recs(companyId, 'projects'),
      this.recs(companyId, 'decisions'),
      this.esg(companyId),
    ]);
    const e = m.epm;
    const all = [
      'summary',
      'results',
      'balance',
      'cash',
      'ratios',
      'budget',
      'forecast',
      'kpis',
      'risks',
      'projects',
      'decisions',
      'esg',
      'recommendations',
      'consolidated',
      'proposal',
      'legal',
    ];
    const pick: Record<string, string[]> = {
      monthly: ['summary', 'results', 'cash', 'budget', 'forecast', 'kpis', 'risks', 'projects', 'recommendations'],
      board: ['summary', 'results', 'balance', 'cash', 'ratios', 'risks', 'esg', 'proposal', 'legal'],
      shareholders: ['summary', 'results', 'balance', 'ratios', 'decisions', 'proposal'],
      consolidated: ['summary', 'consolidated', 'results', 'balance'],
    };
    const want = kind === 'custom' ? (sections ?? []).filter((x) => all.includes(x)) : (pick[kind] ?? pick.monthly);
    const titles: Record<string, string> = {
      monthly: 'Relatório mensal de gestão',
      board: 'Relatório de gestão da administração',
      shareholders: 'Relatório para os sócios',
      consolidated: 'Relatório consolidado do grupo',
      custom: 'Relatório personalizado',
    };
    const sc = want.includes('kpis') ? await this.scorecard(companyId) : null;
    const year = Number(today.slice(0, 4));
    const prevYearIs = (await this.fin.years(companyId, 2))[0];
    return {
      title: titles[kind] ?? titles.monthly,
      company,
      period: period || `Últimos 12 meses até ${today}`,
      generatedAt: new Date().toISOString(),
      sections: want,
      summary: [
        `Vendas de ${eur(e.is.sales)} (${pp(e.growth.salesYoY)} face ao período homólogo), EBITDA de ${eur(e.is.ebitda)} (${pp(e.is.ebitdaPct)}) e resultado líquido de ${eur(e.is.result)}.`,
        `Caixa de ${eur(e.debt.cash)} e dívida líquida de ${eur(e.debt.netDebt)} (${xx(e.debt.netDebtToEbitda)} o EBITDA). Autonomia financeira de ${pp(e.debt.equityRatio)}.`,
        `Fluxo de caixa livre de ${eur(e.cash.fcf)}; ciclo de caixa de ${e.cash.ccc ?? '—'} dias.`,
        `ROE de ${pp(e.returns.roe)} e ROIC de ${pp(e.returns.roic)} para um custo do capital de ${pp(e.returns.wacc)}: EVA de ${eur(e.returns.eva)}.`,
      ],
      is: e.is,
      isPrev: e.isPrev,
      bs: e.bs,
      bsPrev: e.bsPrev,
      cash: e.cash,
      ratios: { returns: e.returns, liquidity: e.liquidity, debt: { ...e.debt, loans: undefined } },
      budget: budget.report ? { name: budget.budget?.name, result: (budget.report as Row).result, rows: ((budget.report as Row).rows ?? []).slice(0, 20) } : null,
      forecast: { yearEnd: rolling.yearEnd, next12: rolling.next12, trendPct: rolling.trendPct },
      kpis: sc?.kpis.map((k) => ({ name: k.name, perspective: k.perspective, value: k.value, target: k.target, unit: k.unit, status: k.status })) ?? [],
      risks: risks
        .filter((r) => r.status === 'ATIVO')
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map((r) => ({ title: r.title, category: r.category, score: r.score, mitigation: r.mitigation })),
      projects: projects.filter((p) => p.status !== 'CANCELADO').map((p) => ({ name: p.name, status: p.status, progress: p.progress, health: p.health, budget: p.budget })),
      decisions: decisions
        .filter((d) => d.status !== 'PENDENTE')
        .slice(0, 10)
        .map((d) => ({ title: d.title, status: d.status, decidedAt: d.decidedAt, amount: d.amount })),
      esg: esg.current,
      recommendations: recs.items.slice(0, 6),
      consolidated: cons,
      // proposta de aplicação de resultados (CSC, art. 66.º, n.º 5, al. f)): reserva legal mínima 5% até 20% do capital (art. 295.º)
      proposal: (() => {
        const res = prevYearIs?.result ?? 0;
        const capital = num(e.bs.equity.capital);
        const legal = res > 0 ? r2(Math.min(res * 0.05, Math.max(0, capital * 0.2 - num(e.bs.equity.reserves)))) : 0;
        return {
          year: year - 1,
          result: r2(res),
          legalReserve: legal,
          retained: r2(res - legal),
          note:
            res > 0
              ? 'Reserva legal: pelo menos 5% do resultado até atingir 20% do capital social (CSC, art. 295.º). O remanescente pode ser distribuído ou levado a resultados transitados, respeitando o art. 32.º do CSC.'
              : 'Resultado negativo: proposta de transferência para resultados transitados.',
        };
      })(),
      legal: [
        'Não existem dívidas em mora ao Estado e à Segurança Social (confirmar antes da aprovação — CSC, art. 66.º, n.º 5, al. g)).',
        'A sociedade não detém ações ou quotas próprias (confirmar — CSC, art. 66.º, n.º 5, al. d)).',
        'Não foram concedidas autorizações nos termos do art. 397.º do CSC (negócios com administradores), salvo indicação em contrário.',
        'Não ocorreram factos relevantes após o termo do exercício que alterem as demonstrações financeiras, salvo indicação em contrário.',
      ],
    };
  }

  async settingsGet(companyId: string) {
    return {
      settings: await this.core.settings(companyId),
      defaults: DEFAULT_EXEC_SETTINGS,
      metrics: METRICS,
      entities: Object.fromEntries(Object.entries(ENTITIES).map(([k, v]) => [k, v.label])),
    };
  }

  async settingsSave(ctx: CompanyContext, user: AuthUser, body: Row) {
    const cur = await this.core.settings(ctx.companyId);
    const out: Row = { ...cur };
    const numIn = (v: unknown, min: number, max: number, name: string) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name}: valor entre ${min} e ${max}`);
      return n;
    };
    const top: Array<[string, number, number]> = [
      ['costOfEquity', 0, 50],
      ['costOfDebt', 0, 30],
      ['taxRate', 0, 50],
      ['terminalGrowth', -5, 10],
      ['evEbitdaMultiple', 0, 40],
      ['projectionYears', 3, 10],
      ['projectionGrowth', -30, 50],
      ['payoutPct', 0, 100],
      ['depositRate', 0, 20],
    ];
    for (const [k, mn, mx] of top) if (body?.[k] !== undefined && body[k] !== '') out[k] = numIn(body[k], mn, mx, k);
    for (const g of ['emission', 'benchmarks', 'alerts'] as const)
      if (body?.[g] && typeof body[g] === 'object')
        for (const k of Object.keys(DEFAULT_EXEC_SETTINGS[g])) if (body[g][k] !== undefined && body[g][k] !== '') out[g] = { ...out[g], [k]: numIn(body[g][k], -1e9, 1e9, k) };
    if (out.terminalGrowth >= out.costOfEquity) throw bad('O crescimento na perpetuidade tem de ser inferior ao custo do capital');
    await this.core.rows(
      sql`insert into exec_settings (company_id, data, updated_at) values (${ctx.companyId}, ${JSON.stringify(out)}::jsonb, now()) on conflict (company_id) do update set data = excluded.data, updated_at = now()`,
    );
    await this.core.log(ctx, user, 'settings', 'settings', ctx.companyId);
    return this.settingsGet(ctx.companyId);
  }
}

const yStart = (t: string) => `${t.slice(0, 4)}-01-01`;
const ltmFrom = (t: string) => addDays(`${Number(t.slice(0, 4)) - 1}${t.slice(4)}`, 1);
const okDate = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);

@Controller('exec')
@Roles('MANAGER')
export class ExecController {
  constructor(
    private readonly svc: ExecService,
    private readonly fin: ExecFinService,
  ) {}

  @Get('tower') tower(@Company() c: CompanyContext) {
    return this.svc.tower(c.companyId);
  }
  @Get('indicators') indicators(@Company() c: CompanyContext) {
    return this.svc.indicators(c.companyId);
  }
  @Get('alerts') alerts(@Company() c: CompanyContext) {
    return this.svc.alerts(c.companyId);
  }
  @Get('scorecard') scorecard(@Company() c: CompanyContext) {
    return this.svc.scorecard(c.companyId);
  }
  @Get('epm') epm(@Company() c: CompanyContext, @Query('at') at?: string) {
    return this.fin.epm(c.companyId, okDate(at) ?? todayIso());
  }
  @Get('years') years(@Company() c: CompanyContext) {
    return this.fin.years(c.companyId, 5);
  }
  @Get('consolidated') consolidated(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.fin.consolidated(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Get('rolling') rolling(@Company() c: CompanyContext) {
    return this.fin.rolling(c.companyId);
  }
  @Get('budget-variance') budgetVariance(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.fin.budgetVariance(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Get('perf/units') units(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = okDate(to) ?? todayIso();
    return this.fin.byUnit(c.companyId, okDate(from) ?? ltmFrom(t), t);
  }
  @Get('perf/activity') activity(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = okDate(to) ?? todayIso();
    return this.fin.byActivity(c.companyId, okDate(from) ?? ltmFrom(t), t);
  }
  @Get('perf/departments') departments(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = okDate(to) ?? todayIso();
    return this.fin.byDepartment(c.companyId, okDate(from) ?? yStart(t), t);
  }
  @Get('perf/efficiency') efficiency(@Company() c: CompanyContext) {
    return this.fin.efficiency(c.companyId);
  }
  @Get('perf/benchmarking') benchmarking(@Company() c: CompanyContext) {
    return this.fin.benchmarking(c.companyId);
  }
  @Get('sensitivity') sensitivity(@Company() c: CompanyContext, @Query('step') step?: string) {
    return this.fin.sensitivity(c.companyId, Math.min(50, Math.max(1, Number(step) || 10)));
  }
  @Post('what-if') whatIf(@Company() c: CompanyContext, @Body() b: WhatIf) {
    return this.fin.whatIf(c.companyId, b ?? {});
  }
  @Get('risk') risk(@Company() c: CompanyContext) {
    return this.svc.riskOverview(c.companyId);
  }
  @Get('obligations') obligations(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.obligations(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Post('obligations') mark(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: { key?: string; done?: boolean }) {
    return this.svc.markObligation(c, u, String(b?.key ?? ''), b?.done !== false);
  }
  @Get('controls/checks') checks(@Company() c: CompanyContext) {
    return this.svc.controlChecks(c.companyId);
  }
  @Get('esg/environment') esg(@Company() c: CompanyContext) {
    return this.svc.esg(c.companyId);
  }
  @Get('esg/social') esgSocial(@Company() c: CompanyContext) {
    return this.svc.esgSocial(c.companyId);
  }
  @Post('ai/ask') ask(@Company() c: CompanyContext, @Body() b: { question?: string }) {
    return this.svc.ask(c.companyId, String(b?.question ?? '').slice(0, 500));
  }
  @Get('ai/forecast') forecast(@Company() c: CompanyContext) {
    return this.fin.forecastResults(c.companyId);
  }
  @Get('ai/trends') trends(@Company() c: CompanyContext) {
    return this.fin.trends(c.companyId);
  }
  @Get('ai/anomalies') anomalies(@Company() c: CompanyContext) {
    return this.fin.anomalies(c.companyId);
  }
  @Post('ai/simulate') simulate(@Company() c: CompanyContext, @Body() b: Row) {
    return this.svc.simulateDecision(c.companyId, b);
  }
  @Get('ai/recommendations') recommendations(@Company() c: CompanyContext) {
    return this.svc.recommendations(c.companyId);
  }
  @Get('report/:kind') report(@Company() c: CompanyContext, @Param('kind') kind: string, @Query('sections') sections?: string) {
    return this.svc.report(c.companyId, kind, undefined, sections ? sections.split(',') : undefined);
  }
  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.svc.settingsGet(c.companyId);
  }
  @Put('settings') @Roles('ADMIN') saveSettings(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() b: Row) {
    return this.svc.settingsSave(c, u, b);
  }
}

@Module({
  imports: [FinanceModule, TreasuryModule],
  controllers: [ExecRecordsController, ExecController],
  providers: [ExecCore, ExecRecordsService, ExecFinService, ExecService],
  exports: [ExecRecordsService],
})
export class ExecutiveModule {}
