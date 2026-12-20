import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { budgetLines, budgets, costCenters } from '../../database/schema';
import { incomeStatement } from './calc';
import { LedgerService, type LedgerRow, r2 } from './ledger';

const n = (v: unknown) => Number(v) || 0;

/** Rubricas do orçamento (contas de 2 dígitos das classes 6 e 7) */
export const BUDGET_ACCOUNTS: Array<[string, string, 'R' | 'G']> = [
  ['71', 'Vendas', 'R'],
  ['72', 'Prestações de serviços', 'R'],
  ['78', 'Outros rendimentos', 'R'],
  ['79', 'Juros e rendimentos similares', 'R'],
  ['61', 'Custo das mercadorias vendidas', 'G'],
  ['62', 'Fornecimentos e serviços externos', 'G'],
  ['63', 'Gastos com o pessoal', 'G'],
  ['64', 'Depreciações e amortizações', 'G'],
  ['68', 'Outros gastos', 'G'],
  ['69', 'Gastos de financiamento', 'G'],
];
const isRevenue = (acc: string) => acc.startsWith('7');

export class BudgetLineDto {
  @Matches(/^(6|7)\d{1,3}$/) account: string;
  @IsArray() @IsNumberString({}, { each: true }) monthly: string[];
}
export class BudgetDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => BudgetLineDto) lines: BudgetLineDto[];
}
export class BudgetFromActualDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
  @IsString() @Length(1, 200) name: string;
  /** Crescimento dos rendimentos (%) */
  @IsNumberString() revenueGrowth: string;
  /** Crescimento dos gastos (%) */
  @IsNumberString() costGrowth: string;
}
export class CostCenterDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 200) name: string;
  @IsIn(['COST', 'PROFIT']) type: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) familyIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) departments?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) supplierIds?: string[];
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Orçamentos e previsões; controlo de gestão (centros de custo, custos fixos/variáveis, ponto de equilíbrio) */
@Injectable()
export class PlanningService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  /** Real por mês e por rubrica (2 dígitos) de um ano */
  private async actualByMonth(companyId: string, year: number) {
    const L = await this.ledger.ledgerSql(companyId, { from: `${year}-01-01`, to: `${year}-12-31` });
    const rows = await this.ledger.rows(sql`select extract(month from dt)::int m, left(acc, 2) a, sum(debit) d, sum(credit) c from ${L} l where acc ~ '^[67]' group by 1, 2`);
    const map = new Map<string, number[]>();
    for (const r of rows as any[]) {
      const arr = map.get(r.a) ?? Array(12).fill(0);
      arr[r.m - 1] = r2(isRevenue(r.a) ? n(r.c) - n(r.d) : n(r.d) - n(r.c));
      map.set(r.a, arr);
    }
    return map;
  }

  // ── orçamentos ──

  async listBudgets(companyId: string) {
    return this.db.select().from(budgets).where(eq(budgets.companyId, companyId)).orderBy(desc(budgets.year), asc(budgets.name));
  }

  async saveBudget(ctx: CompanyContext, user: AuthUser, dto: BudgetDto, id?: string) {
    for (const l of dto.lines) if (l.monthly.length !== 12) throw bad(`A rubrica ${l.account} tem de ter 12 valores`);
    if (new Set(dto.lines.map((l) => l.account)).size !== dto.lines.length) throw bad('Há rubricas repetidas');
    return this.db.transaction(async (tx) => {
      let b: typeof budgets.$inferSelect;
      if (id) {
        [b] = await tx
          .update(budgets)
          .set({ year: dto.year, name: dto.name.trim(), notes: dto.notes ?? '', updatedAt: new Date() })
          .where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.id, id)))
          .returning();
        if (!b) throw notFound('Orçamento');
        await tx.delete(budgetLines).where(eq(budgetLines.budgetId, id));
      } else
        [b] = await tx
          .insert(budgets)
          .values({ companyId: ctx.companyId, year: dto.year, name: dto.name.trim(), notes: dto.notes ?? '' })
          .returning();
      if (dto.lines.length) await tx.insert(budgetLines).values(dto.lines.map((l) => ({ budgetId: b.id, account: l.account, monthly: l.monthly.map((v) => r2(n(v)).toFixed(2)) })));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: id ? 'UPDATE' : 'CREATE', entity: 'budget', entityId: b.id }, tx);
      return b;
    });
  }

  /** Cria um orçamento a partir do real do ano anterior, com crescimento de rendimentos e de gastos */
  async budgetFromActual(ctx: CompanyContext, user: AuthUser, dto: BudgetFromActualDto) {
    const act = await this.actualByMonth(ctx.companyId, dto.year - 1);
    const lines = [...act.entries()]
      .filter(([, m]) => m.some((v) => v))
      .map(([account, m]) => {
        const g = 1 + n(isRevenue(account) ? dto.revenueGrowth : dto.costGrowth) / 100;
        return { account, monthly: m.map((v) => r2(v * g).toFixed(2)) };
      });
    if (!lines.length) throw bad(`Sem movimentos em ${dto.year - 1} para basear o orçamento`);
    return this.saveBudget(ctx, user, {
      year: dto.year,
      name: dto.name,
      notes: `Real de ${dto.year - 1} com rendimentos ${dto.revenueGrowth}% e gastos ${dto.costGrowth}%`,
      lines,
    });
  }

  async removeBudget(ctx: CompanyContext, user: AuthUser, id: string) {
    const [b] = await this.db
      .delete(budgets)
      .where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.id, id)))
      .returning();
    if (!b) throw notFound('Orçamento');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'budget', entityId: id });
    return { ok: true };
  }

  /** Real vs. orçamentado, desvios e previsão de fecho do ano (forecast) */
  async budgetReport(companyId: string, id: string) {
    const [b] = await this.db
      .select()
      .from(budgets)
      .where(and(eq(budgets.companyId, companyId), eq(budgets.id, id)));
    if (!b) throw notFound('Orçamento');
    const lines = await this.db.select().from(budgetLines).where(eq(budgetLines.budgetId, id));
    const act = await this.actualByMonth(companyId, b.year);
    const prevAct = await this.actualByMonth(companyId, b.year - 1);
    const today = todayIso();
    const closed = b.year < Number(today.slice(0, 4)) ? 12 : b.year > Number(today.slice(0, 4)) ? 0 : Number(today.slice(5, 7)) - 1;
    const names = Object.fromEntries(BUDGET_ACCOUNTS.map(([a, nm]) => [a, nm]));
    const accounts = [...new Set([...lines.map((l) => l.account.slice(0, 2)), ...act.keys()])].sort((a, c) =>
      isRevenue(a) === isRevenue(c) ? a.localeCompare(c) : isRevenue(a) ? -1 : 1,
    );
    const rows = accounts.map((a) => {
      const bud = Array(12).fill(0);
      for (const l of lines.filter((x) => x.account.slice(0, 2) === a)) l.monthly.forEach((v, i) => (bud[i] = r2(bud[i] + n(v))));
      const real = act.get(a) ?? Array(12).fill(0);
      const ytdBudget = r2(bud.slice(0, closed).reduce((x, y) => x + y, 0));
      const ytdReal = r2(real.slice(0, closed).reduce((x, y) => x + y, 0));
      const year = r2(bud.reduce((x, y) => x + y, 0));
      // previsão: real dos meses fechados + orçamento dos restantes, ajustado pelo desvio acumulado
      const factor = ytdBudget ? ytdReal / ytdBudget : 1;
      const forecast = r2(ytdReal + bud.slice(closed).reduce((x, y) => x + y, 0) * (closed ? Math.max(0, Math.min(2, factor)) : 1));
      const variance = r2(ytdReal - ytdBudget);
      return {
        account: a,
        name: names[a] ?? a,
        revenue: isRevenue(a),
        budget: bud,
        actual: real,
        lastYear: prevAct.get(a) ?? Array(12).fill(0),
        year,
        ytdBudget,
        ytdReal,
        variance,
        variancePct: ytdBudget ? r2((variance / Math.abs(ytdBudget)) * 100) : null,
        /** desvio favorável: mais rendimento ou menos gasto */
        favourable: isRevenue(a) ? variance >= 0 : variance <= 0,
        forecast,
      };
    });
    const res = (k: 'budget' | 'actual') => Array.from({ length: 12 }, (_, i) => r2(rows.reduce((x, r) => x + (r.revenue ? 1 : -1) * r[k][i], 0)));
    const sumRes = (k: 'year' | 'ytdBudget' | 'ytdReal' | 'forecast') => r2(rows.reduce((x, r) => x + (r.revenue ? 1 : -1) * r[k], 0));
    return {
      ...b,
      closedMonths: closed,
      rows,
      result: { budget: res('budget'), actual: res('actual'), year: sumRes('year'), ytdBudget: sumRes('ytdBudget'), ytdReal: sumRes('ytdReal'), forecast: sumRes('forecast') },
      accounts: BUDGET_ACCOUNTS,
    };
  }

  /** Base para simulação de cenários: últimos 12 meses (ou o ano), com a parte variável de cada gasto */
  async scenarioBase(companyId: string) {
    const to = todayIso();
    const from = new Date(Date.parse(to) - 365 * 86400000).toISOString().slice(0, 10);
    const s = await this.ledger.settings(companyId);
    const bal = await this.ledger.balances(companyId, { from, to });
    const is = incomeStatement(bal, s);
    const fv = await this.fixedVariable(companyId, from, to, bal);
    return { ...fv, is, settings: { isSme: s.isSme, ircRate: n(s.ircRate), smeRate: n(s.smeRate), smeLimit: n(s.smeLimit), derramaPct: n(s.derramaPct) } };
  }

  /** Custos fixos e variáveis (pela % variável de cada conta do plano) e ponto de equilíbrio */
  async fixedVariable(companyId: string, from: string, to: string, pre?: LedgerRow[]) {
    const chart = await this.ledger.chart(companyId);
    const bal = pre ?? (await this.ledger.balances(companyId, { from, to }));
    const pctOf = (acc: string) => {
      for (let k = acc.length; k > 0; k--) {
        const c = chart.find((x) => x.code === acc.slice(0, k));
        if (c && c.variablePct != null) return n(c.variablePct);
      }
      return 0;
    };
    const revenue = r2(bal.filter((r) => /^7[12]/.test(r.acc)).reduce((a, r) => a + r.credit - r.debit, 0));
    const lines = new Map<string, { account: string; name: string; total: number; variable: number; fixed: number }>();
    for (const r of bal.filter((x) => /^6[1-9]/.test(x.acc))) {
      const key = r.acc.slice(0, 3);
      const v = r.debit - r.credit;
      const l = lines.get(key) ?? {
        account: key,
        name: chart.find((c) => c.code === key)?.name ?? chart.find((c) => c.code === key.slice(0, 2))?.name ?? key,
        total: 0,
        variable: 0,
        fixed: 0,
      };
      l.total += v;
      l.variable += (v * pctOf(r.acc)) / 100;
      l.fixed += (v * (100 - pctOf(r.acc))) / 100;
      lines.set(key, l);
    }
    const costs = [...lines.values()]
      .map((l) => ({ ...l, total: r2(l.total), variable: r2(l.variable), fixed: r2(l.fixed), variablePct: l.total ? r2((l.variable / l.total) * 100) : 0 }))
      .sort((a, b) => a.account.localeCompare(b.account));
    const variable = r2(costs.reduce((a, c) => a + c.variable, 0));
    const fixed = r2(costs.reduce((a, c) => a + c.fixed, 0));
    const contribution = r2(revenue - variable);
    const cmRatio = revenue ? contribution / revenue : 0;
    const breakEven = cmRatio > 0 ? r2(fixed / cmRatio) : null;
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);
    return {
      from,
      to,
      revenue,
      variable,
      fixed,
      contribution,
      contributionPct: revenue ? r2(cmRatio * 100) : null,
      breakEven,
      /** margem de segurança: quanto as vendas podem cair até ao ponto de equilíbrio */
      safetyMargin: breakEven != null ? r2(revenue - breakEven) : null,
      safetyMarginPct: breakEven != null && revenue ? r2(((revenue - breakEven) / revenue) * 100) : null,
      /** dia do período em que se atinge o ponto de equilíbrio (vendas uniformes) */
      breakEvenDay: breakEven != null && revenue ? Math.ceil((breakEven / revenue) * days) : null,
      days,
      costs,
    };
  }

  // ── centros de custo ──

  async listCenters(companyId: string) {
    return this.db.select().from(costCenters).where(eq(costCenters.companyId, companyId)).orderBy(asc(costCenters.code));
  }

  async saveCenter(ctx: CompanyContext, dto: CostCenterDto, id?: string) {
    const values = {
      code: dto.code.trim().toUpperCase(),
      name: dto.name.trim(),
      type: dto.type,
      familyIds: dto.familyIds ?? [],
      departments: (dto.departments ?? []).map((d) => d.trim()).filter(Boolean),
      supplierIds: dto.supplierIds ?? [],
      active: dto.active ?? true,
    };
    try {
      const [c] = id
        ? await this.db
            .update(costCenters)
            .set(values)
            .where(and(eq(costCenters.companyId, ctx.companyId), eq(costCenters.id, id)))
            .returning()
        : await this.db
            .insert(costCenters)
            .values({ ...values, companyId: ctx.companyId })
            .returning();
      if (!c) throw notFound('Centro');
      return c;
    } catch (e: any) {
      if (String(e?.cause?.code ?? e?.code) === '23505') throw bad(`Já existe o centro ${values.code}`);
      throw e;
    }
  }

  async removeCenter(ctx: CompanyContext, id: string) {
    await this.db.delete(costCenters).where(and(eq(costCenters.companyId, ctx.companyId), eq(costCenters.id, id)));
    return { ok: true };
  }

  /**
   * Rentabilidade por centro: cada gasto/rendimento é imputado diretamente (centro indicado no lançamento ou no bem),
   * pela família do artigo (vendas e custo das vendas), pelo departamento do colaborador (salários) ou pelo fornecedor (FSE).
   * O que não tem centro é custo indireto, repartido pelos centros de lucro na proporção das vendas.
   */
  async profitability(companyId: string, from: string, to: string) {
    const centers = (await this.listCenters(companyId)).filter((c) => c.active);
    const tree = (await this.ledger.rows(sql`select id, parent_id from product_families where company_id = ${companyId}`)) as Array<{ id: string; parent_id: string | null }>;
    const famCenter = new Map<string, string>();
    // uma família herda o centro da família-mãe
    const centerOfFamily = (fid: string | null): string | null => {
      let cur = fid;
      for (let guard = 0; cur && guard < 20; guard++) {
        const c = centers.find((x) => x.familyIds.includes(cur!));
        if (c) return c.id;
        cur = tree.find((t) => t.id === cur)?.parent_id ?? null;
      }
      return null;
    };
    const L = await this.ledger.ledgerSql(companyId, { from, to });
    const rows = await this.ledger.rows(sql`select left(acc, 2) a, fam, dept, sup, cc, sum(debit) d, sum(credit) c from ${L} l where acc ~ '^[67]' group by 1, 2, 3, 4, 5`);
    type Acc = { id: string; code: string; name: string; type: string; revenue: number; cogs: number; direct: Record<string, number> };
    const acc = new Map<string, Acc>();
    const get = (id: string | null) => {
      const key = id ?? '_';
      if (!acc.has(key)) {
        const c = centers.find((x) => x.id === id);
        acc.set(key, { id: key, code: c?.code ?? '—', name: c?.name ?? 'Não imputado (custos indiretos)', type: c?.type ?? 'NONE', revenue: 0, cogs: 0, direct: {} });
      }
      return acc.get(key)!;
    };
    for (const r of rows as any[]) {
      let center: string | null = r.cc ?? null;
      if (!center && r.fam && (r.a === '71' || r.a === '72' || r.a === '61')) {
        if (!famCenter.has(r.fam)) famCenter.set(r.fam, centerOfFamily(r.fam) ?? '');
        center = famCenter.get(r.fam) || null;
      }
      if (!center && r.dept) center = centers.find((c) => c.departments.some((d) => d.toLowerCase() === String(r.dept).toLowerCase()))?.id ?? null;
      if (!center && r.sup) center = centers.find((c) => c.supplierIds.includes(r.sup))?.id ?? null;
      const a = get(center);
      const v = isRevenue(r.a) ? n(r.c) - n(r.d) : n(r.d) - n(r.c);
      if (r.a === '71' || r.a === '72') a.revenue += v;
      else if (r.a === '61') a.cogs += v;
      else if (isRevenue(r.a)) a.direct[r.a] = (a.direct[r.a] ?? 0) - v;
      else a.direct[r.a] = (a.direct[r.a] ?? 0) + v;
    }
    const list = [...acc.values()];
    // custos indiretos: gastos (exceto o custo das vendas) sem centro; repartidos pelas vendas
    const unassigned = acc.get('_');
    const indirectCosts = unassigned ? r2(Object.values(unassigned.direct).reduce((a, b) => a + b, 0)) : 0;
    const salesBase = list.filter((c) => c.type === 'PROFIT' || c.id === '_').reduce((a, c) => a + c.revenue, 0);
    const out = list
      .filter((c) => c.id !== '_' || c.revenue || c.cogs)
      .map((c) => {
        const isU = c.id === '_';
        const direct = isU ? 0 : r2(Object.values(c.direct).reduce((a, b) => a + b, 0));
        const gross = r2(c.revenue - c.cogs);
        const contribution = r2(gross - direct);
        const share = (c.type === 'PROFIT' || isU) && salesBase ? c.revenue / salesBase : 0;
        const allocated = r2(indirectCosts * share);
        const result = r2(contribution - allocated);
        return {
          id: c.id,
          code: c.code,
          name: isU ? 'Vendas sem centro atribuído' : c.name,
          type: c.type,
          revenue: r2(c.revenue),
          cogs: r2(c.cogs),
          gross,
          grossPct: c.revenue ? r2((gross / c.revenue) * 100) : null,
          direct,
          directByAccount: isU ? [] : Object.entries(c.direct).map(([k, v]) => ({ account: k, amount: r2(v) })),
          contribution,
          contributionPct: c.revenue ? r2((contribution / c.revenue) * 100) : null,
          allocated,
          result,
          resultPct: c.revenue ? r2((result / c.revenue) * 100) : null,
        };
      })
      .sort((a, b) => (a.id === '_' ? 1 : b.id === '_' ? -1 : b.revenue - a.revenue));
    // um centro de custo sem vendas fica com o seu gasto como resultado negativo; o indireto já foi todo repartido
    const directTotal = r2(out.reduce((a, c) => a + c.direct + c.cogs, 0));
    const indirectByAccount = unassigned
      ? Object.entries(unassigned.direct)
          .map(([k, v]) => ({ account: k, amount: r2(v) }))
          .sort((a, b) => a.account.localeCompare(b.account))
      : [];
    return {
      from,
      to,
      centers,
      rows: out,
      directCosts: directTotal,
      indirectCosts,
      indirectByAccount,
      indirectPct: directTotal + indirectCosts ? r2((indirectCosts / (directTotal + indirectCosts)) * 100) : null,
      result: r2(out.reduce((a, c) => a + c.result, 0)),
    };
  }
}

const yStart = (d: string) => `${d.slice(0, 4)}-01-01`;

@Controller('finance')
export class PlanningController {
  constructor(private readonly svc: PlanningService) {}
  @Get('budgets') budgets(@Company() c: CompanyContext) {
    return this.svc.listBudgets(c.companyId);
  }
  @Get('budgets/:id') budget(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.budgetReport(c.companyId, id);
  }
  @Roles('MANAGER') @Post('budgets') createBudget(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: BudgetDto) {
    return this.svc.saveBudget(c, u, dto);
  }
  @Roles('MANAGER') @Post('budgets/from-actual') fromActual(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: BudgetFromActualDto) {
    return this.svc.budgetFromActual(c, u, dto);
  }
  @Roles('MANAGER') @Put('budgets/:id') updateBudget(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BudgetDto) {
    return this.svc.saveBudget(c, u, dto, id);
  }
  @Roles('MANAGER') @Delete('budgets/:id') removeBudget(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeBudget(c, u, id);
  }
  @Get('scenario-base') scenario(@Company() c: CompanyContext) {
    return this.svc.scenarioBase(c.companyId);
  }
  @Get('management/fixed-variable') fixedVariable(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = to || todayIso();
    return this.svc.fixedVariable(c.companyId, from || yStart(t), t);
  }
  @Get('management/profitability') profitability(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = to || todayIso();
    return this.svc.profitability(c.companyId, from || yStart(t), t);
  }
  @Get('cost-centers') centers(@Company() c: CompanyContext) {
    return this.svc.listCenters(c.companyId);
  }
  @Roles('MANAGER') @Post('cost-centers') createCenter(@Company() c: CompanyContext, @Body() dto: CostCenterDto) {
    return this.svc.saveCenter(c, dto);
  }
  @Roles('MANAGER') @Put('cost-centers/:id') updateCenter(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CostCenterDto) {
    return this.svc.saveCenter(c, dto, id);
  }
  @Roles('MANAGER') @Delete('cost-centers/:id') removeCenter(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeCenter(c, id);
  }
}
