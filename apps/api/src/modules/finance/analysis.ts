import { Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { IsOptional, Matches } from 'class-validator';
import { and, desc, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { budgets } from '../../database/schema';
import { AccountingService } from './accounting';
import { incomeStatement, ratios } from './calc';
import { LedgerService, r2 } from './ledger';
import { OperationsService } from './operations';
import { PlanningService } from './planning';
import { TaxService } from './tax';

const n = (v: unknown) => Number(v) || 0;
const DAY = 86400000;
const addDays = (d: string, k: number) => new Date(Date.parse(d) + k * DAY).toISOString().slice(0, 10);
const prevYear = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
const eurTxt = (v: number) => `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const pctChange = (a: number, b: number) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);

export class InventoryAdjustDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
}

type Alert = { level: 'critical' | 'warning' | 'info'; area: string; text: string; to?: string; amount?: number };

/** Dashboard financeiro, alertas, rácios e evolução de resultados */
@Injectable()
export class AnalysisService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ledger: LedgerService,
    private readonly accounting: AccountingService,
    private readonly ops: OperationsService,
    private readonly tax: TaxService,
    private readonly planning: PlanningService,
  ) {}

  /** Inventário: saldo contabilístico (32) vs. valorização do stock (quantidade × custo médio) */
  async inventoryCheck(companyId: string) {
    const today = todayIso();
    const [bal, [{ v }]] = await Promise.all([
      this.ledger.balances(companyId, { to: today }),
      this.ledger.rows(sql`select coalesce(sum(s.quantity * coalesce(p.average_cost, 0)), 0)::float v
      from stock_levels s join products p on p.id = s.product_id where s.company_id = ${companyId} and p.type = 'P'`),
    ]);
    const ledger = r2(LedgerService.net(bal, '32'));
    const stock = r2(n(v));
    return { ledger, stock, difference: r2(stock - ledger) };
  }

  /** Acerta a conta 32 à valorização do stock com um lançamento de abertura (32 vs. 56) */
  async inventoryAdjust(ctx: CompanyContext, user: AuthUser, dto: InventoryAdjustDto) {
    const c = await this.inventoryCheck(ctx.companyId);
    if (Math.abs(c.difference) < 0.01) throw bad('O inventário contabilístico já coincide com a valorização do stock');
    const v = Math.abs(c.difference).toFixed(2);
    const up = c.difference > 0;
    return this.accounting.createEntry(ctx, user, {
      date: dto.date || todayIso(),
      journal: 'ABE',
      description: `Acerto do inventário à valorização do stock (${eurTxt(c.stock)})`,
      lines: [
        { account: '32', debit: up ? v : undefined, credit: up ? undefined : v, description: 'Mercadorias' },
        { account: '56', debit: up ? undefined : v, credit: up ? v : undefined, description: 'Resultados transitados' },
      ],
    });
  }

  async dashboard(companyId: string) {
    const today = todayIso();
    const mStart = `${today.slice(0, 7)}-01`;
    const yStart = `${today.slice(0, 4)}-01-01`;
    const yr = Number(today.slice(0, 4));
    // tudo o que o painel precisa é independente: corre em paralelo
    const [month, monthPrev, ytd, ytdPrev, bal, overdue, risk, cal30, taxes, inv, vat, cal] = await Promise.all([
      this.accounting.incomeStatementFor(companyId, mStart, today),
      this.accounting.incomeStatementFor(companyId, prevYear(mStart), prevYear(today)),
      this.accounting.incomeStatementFor(companyId, yStart, today),
      this.accounting.incomeStatementFor(companyId, prevYear(yStart), prevYear(today)),
      this.ledger.balances(companyId, { to: today }),
      this.ops.overdue(companyId),
      this.ops.creditRisk(companyId),
      this.ops.paymentCalendar(companyId, today, addDays(today, 30)),
      this.tax.payable(companyId),
      this.inventoryCheck(companyId),
      this.tax.vat(companyId, yr),
      this.tax.calendar(companyId, yr),
    ]);
    const kpi = (k: 'sales' | 'gross' | 'ebitda' | 'result') => ({
      month: month[k],
      monthPrev: monthPrev[k],
      monthChange: pctChange(month[k], monthPrev[k]),
      ytd: ytd[k],
      ytdPrev: ytdPrev[k],
      ytdChange: pctChange(ytd[k], ytdPrev[k]),
    });
    const cash = r2(LedgerService.net(bal, '11', '12', '13'));
    const receivables = r2(LedgerService.net(bal, '21'));
    const payables = r2(-LedgerService.net(bal, '22'));
    const vatOpen = vat.periods.find((p) => p.paymentDue >= today && !p.paid) ?? null;
    // recebimentos esperados a 30 dias: faturas em aberto não vencidas que vencem no período (as vencidas contam metade)
    const [{ due30 }] = await this.ledger.rows(sql`
      select coalesce(sum(case when coalesce(d.due_date, d.date) < ${today} then 0.5 else 1 end * d.open_amount), 0)::float due30
      from documents d where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','ND','NC')
        and d.open_amount <> 0 and coalesce(d.due_date, d.date) <= ${addDays(today, 30)}`);
    const taxes30 = r2(taxes.items.filter((t: any) => t.due <= addDays(today, 30)).reduce((a: number, t: any) => a + (t.amount ?? 0), 0));
    const projected30 = r2(cash + n(due30) - cal30.total - taxes30);

    const alerts: Alert[] = [];
    if (overdue.totals.total > 0)
      alerts.push({
        level: overdue.totals.b90p > 0 ? 'critical' : 'warning',
        area: 'Clientes',
        text: `${overdue.totals.customers} cliente(s) com ${overdue.totals.docs} fatura(s) vencidas${overdue.totals.b90p > 0 ? `, das quais ${eurTxt(overdue.totals.b90p)} há mais de 90 dias` : ''}`,
        amount: overdue.totals.total,
        to: '/financeiro/receber/vencidas',
      });
    const over = (risk as any).customers?.filter((c: any) => c.status === 'OVER') ?? [];
    if (over.length)
      alerts.push({
        level: 'warning',
        area: 'Crédito',
        text: `${over.length} cliente(s) acima do limite de crédito: ${over
          .slice(0, 3)
          .map((c: any) => c.name)
          .join(', ')}${over.length > 3 ? '…' : ''}`,
        to: '/financeiro/receber/risco',
      });
    if (cash < 0) alerts.push({ level: 'critical', area: 'Tesouraria', text: 'O saldo de caixa e bancos está negativo', amount: cash, to: '/financeiro/tesouraria/contas' });
    else if (projected30 < 0)
      alerts.push({
        level: 'critical',
        area: 'Tesouraria',
        text: 'A previsão de tesouraria a 30 dias fica negativa',
        amount: projected30,
        to: '/financeiro/tesouraria/previsao',
      });
    const supOver = cal30.items.filter((i) => i.overdue);
    if (supOver.length)
      alerts.push({
        level: 'warning',
        area: 'Fornecedores',
        text: `${supOver.length} fatura(s) de fornecedor vencidas por pagar`,
        amount: r2(supOver.reduce((a, i) => a + i.amount, 0)),
        to: '/financeiro/pagar/calendario',
      });
    if (taxes.overdue > 0)
      alerts.push({
        level: 'critical',
        area: 'Fiscalidade',
        text: 'Há impostos com o prazo de pagamento ultrapassado',
        amount: taxes.overdue,
        to: '/financeiro/fiscal/impostos',
      });
    const soon = cal.filter((o) => !o.done && (o.overdue || o.soon));
    const lateDecl = soon.filter((o) => o.overdue && o.kind === 'DECL');
    if (lateDecl.length)
      alerts.push({
        level: 'critical',
        area: 'Fiscalidade',
        text: `Obrigações declarativas em atraso: ${lateDecl
          .map((o) => `${o.name} ${o.periodLabel}`)
          .slice(0, 3)
          .join(', ')}`,
        to: '/financeiro/fiscal/calendario',
      });
    const next = soon.filter((o) => !o.overdue);
    if (next.length)
      alerts.push({
        level: 'info',
        area: 'Fiscalidade',
        text: `Nos próximos dias: ${next
          .map((o) => `${o.name} (${o.due.slice(8, 10)}/${o.due.slice(5, 7)})`)
          .slice(0, 4)
          .join(', ')}`,
        to: '/financeiro/fiscal/calendario',
      });
    if (Math.abs(inv.difference) >= 1)
      alerts.push({
        level: 'info',
        area: 'Contabilidade',
        text: `O inventário contabilístico (${eurTxt(inv.ledger)}) difere da valorização do stock (${eurTxt(inv.stock)})`,
        amount: inv.difference,
        to: '/financeiro/contabilidade/balanco',
      });
    const [b] = await this.db
      .select()
      .from(budgets)
      .where(and(eq(budgets.companyId, companyId), eq(budgets.year, Number(today.slice(0, 4)))))
      .orderBy(desc(budgets.updatedAt))
      .limit(1);
    let budget: { name: string; id: string; ytdBudget: number; ytdReal: number; variance: number } | null = null;
    if (b) {
      const rep = await this.planning.budgetReport(companyId, b.id);
      const variance = r2(rep.result.ytdReal - rep.result.ytdBudget);
      budget = { name: b.name, id: b.id, ytdBudget: rep.result.ytdBudget, ytdReal: rep.result.ytdReal, variance };
      for (const r of rep.rows.filter((x) => !x.favourable && x.variancePct != null && Math.abs(x.variancePct) >= 10 && Math.abs(x.variance) >= 500).slice(0, 3))
        alerts.push({
          level: 'warning',
          area: 'Orçamento',
          text: `${r.name}: desvio de ${r.variancePct!.toLocaleString('pt-PT')}% face ao orçamentado`,
          amount: r.variance,
          to: `/financeiro/orcamentos/controlo?id=${b.id}`,
        });
    }
    const order = { critical: 0, warning: 1, info: 2 };
    alerts.sort((a, c) => order[a.level] - order[c.level]);

    // vendas e resultado mês a mês: ano corrente vs. anterior
    const L = await this.ledger.ledgerSql(companyId, { from: prevYear(yStart), to: today });
    const rows = await this.ledger.rows(sql`select to_char(dt, 'YYYY-MM') m, acc, sum(debit) debit, sum(credit) credit from ${L} l where acc ~ '^[678]' group by 1, 2`);
    const s = await this.ledger.settings(companyId);
    const by = new Map<string, any[]>();
    for (const r of rows) by.set(r.m, [...(by.get(r.m) ?? []), { acc: r.acc, debit: n(r.debit), credit: n(r.credit) }]);
    const y = Number(today.slice(0, 4));
    const monthly = Array.from({ length: 12 }, (_, i) => {
      const mm = String(i + 1).padStart(2, '0');
      const cur = by.get(`${y}-${mm}`);
      const prev = by.get(`${y - 1}-${mm}`);
      const ci = cur ? incomeStatement(cur, s) : null;
      const pi = prev ? incomeStatement(prev, s) : null;
      return { month: i + 1, sales: ci?.sales ?? null, salesPrev: pi?.sales ?? 0, ebitda: ci?.ebitda ?? null, ebitdaPrev: pi?.ebitda ?? 0 };
    }).map((m) => (m.month > Number(today.slice(5, 7)) ? { ...m, sales: null, ebitda: null } : m));

    return {
      today,
      kpis: { sales: kpi('sales'), gross: kpi('gross'), ebitda: kpi('ebitda'), result: kpi('result') },
      margins: {
        month: { gross: month.grossMarginPct, ebitda: month.ebitdaPct, net: month.netMarginPct },
        ytd: { gross: ytd.grossMarginPct, ebitda: ytd.ebitdaPct, net: ytd.netMarginPct },
      },
      cash,
      receivables,
      overdue: overdue.totals,
      payables,
      payables30: cal30.total,
      taxes: { total: taxes.total, overdue: taxes.overdue, next30: taxes30, vat: vatOpen },
      projected30,
      estimatedIrc: ytd.tax,
      inventory: inv,
      budget,
      monthly,
      alerts,
    };
  }

  /** Rácios a uma data: balanço + 12 meses de resultados; o mesmo há um ano */
  async ratios(companyId: string, at: string) {
    const one = async (d: string) => {
      const from = addDays(prevYear(d), 1);
      const [b, is] = await Promise.all([this.accounting.balanceSheetAt(companyId, d), this.accounting.incomeStatementFor(companyId, from, d)]);
      return { at: d, from, balance: b, is, ratios: ratios(b, is, 365) };
    };
    const [cur, prev] = await Promise.all([one(at), one(prevYear(at))]);
    return { cur, prev };
  }

  /** Evolução de resultados: 24 meses */
  async evolution(companyId: string, to: string) {
    const from = `${Number(to.slice(0, 4)) - 1}-${to.slice(5, 7)}-01`;
    const start = addDays(new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, 1)).toISOString().slice(0, 10), 0);
    const realFrom = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 - 11, 1)).toISOString().slice(0, 10);
    const s = await this.ledger.settings(companyId);
    const L = await this.ledger.ledgerSql(companyId, { from: realFrom, to });
    const rows = await this.ledger.rows(sql`select to_char(dt, 'YYYY-MM') m, acc, sum(debit) debit, sum(credit) credit from ${L} l where acc ~ '^[678]' group by 1, 2`);
    const by = new Map<string, any[]>();
    for (const r of rows) by.set(r.m, [...(by.get(r.m) ?? []), { acc: r.acc, debit: n(r.debit), credit: n(r.credit) }]);
    const months: string[] = [];
    for (let i = 0; i < 24; i++) months.push(new Date(Date.UTC(Number(realFrom.slice(0, 4)), Number(realFrom.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7));
    return {
      from: realFrom,
      to,
      months: months.map((m) => {
        const is = incomeStatement(by.get(m) ?? [], s);
        return {
          month: m,
          sales: is.sales,
          gross: is.gross,
          grossMarginPct: is.grossMarginPct,
          fse: is.fse,
          staff: is.staff,
          ebitda: is.ebitda,
          ebit: is.ebit,
          result: is.result,
          netMarginPct: is.netMarginPct,
        };
      }),
    };
  }
}

@Controller('finance')
export class AnalysisController {
  constructor(private readonly svc: AnalysisService) {}
  @Get('dashboard') dashboard(@Company() c: CompanyContext) {
    return this.svc.dashboard(c.companyId);
  }
  @Get('analysis/ratios') ratios(@Company() c: CompanyContext, @Query('at') at?: string) {
    return this.svc.ratios(c.companyId, at || todayIso());
  }
  @Get('analysis/evolution') evolution(@Company() c: CompanyContext, @Query('to') to?: string) {
    return this.svc.evolution(c.companyId, to || todayIso());
  }
  @Get('inventory-check') inventory(@Company() c: CompanyContext) {
    return this.svc.inventoryCheck(c.companyId);
  }
  @Roles('MANAGER') @Post('inventory-adjust') adjust(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: InventoryAdjustDto) {
    return this.svc.inventoryAdjust(c, u, dto);
  }
}
