import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { s2 } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { commissionLines, commissionPlans, commissionStatements, employees, payrollRuns, productFamilies, salespeople } from '../../database/schema';
import { HrService, monthName } from './hr.service';

// ───────────── regras ─────────────

export type CategoryRate = { kind: 'family' | 'brand' | 'product'; id: string; label?: string; rate: string };
export type Tier = { fromPct: number; multiplier: number };
export type LateRule = { afterDays: number; factorPct: number };
export type PlanRules = {
  categoryRates?: CategoryRate[];
  tiers?: Tier[];
  late?: LateRule[];
  newCustomerBonusPct?: string;
  newCustomerMonths?: number;
  minMarginPct?: string | null;
};
type Plan = typeof commissionPlans.$inferSelect & { rules: PlanRules };

class CategoryRateDto {
  @IsIn(['family', 'brand', 'product']) kind!: 'family' | 'brand' | 'product';
  @IsUUID() id!: string;
  @IsOptional() @IsString() label?: string;
  @IsNumberString() rate!: string;
}
class TierDto {
  @IsInt() @Min(0) fromPct!: number;
  @IsInt() @Min(0) @Max(500) multiplier!: number;
}
class LateDto {
  @IsInt() @Min(1) afterDays!: number;
  @IsInt() @Min(0) @Max(100) factorPct!: number;
}
class RulesDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CategoryRateDto) categoryRates?: CategoryRateDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TierDto) tiers?: TierDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LateDto) late?: LateDto[];
  @IsOptional() @IsNumberString() newCustomerBonusPct?: string;
  @IsOptional() @IsInt() @Min(1) @Max(36) newCustomerMonths?: number;
  @IsOptional() @IsNumberString() minMarginPct?: string | null;
}
class PlanDto {
  @IsString() @Length(1, 100) name!: string;
  @IsIn(['NET', 'MARGIN']) basis!: 'NET' | 'MARGIN';
  @IsNumberString() rate!: string;
  @IsOptional() @ValidateNested() @Type(() => RulesDto) rules?: RulesDto;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class PeriodDto {
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsInt() @Min(1) @Max(12) month!: number;
  @IsOptional() @IsUUID() salespersonId?: string;
}

/** Taxa e fator a aplicar: o fator de atraso é o da regra com mais dias que o atraso já ultrapassou */
export function lateFactor(rules: LateRule[] | undefined, daysLate: number) {
  const hit = [...(rules ?? [])].sort((a, b) => b.afterDays - a.afterDays).find((r) => daysLate > r.afterDays);
  return hit ? hit.factorPct : 100;
}
/** Multiplicador (acelerador) pelo cumprimento do objetivo: o do escalão mais alto atingido */
export function tierMultiplier(tiers: Tier[] | undefined, attainmentPct: number) {
  const hit = [...(tiers ?? [])].sort((a, b) => b.fromPct - a.fromPct).find((t) => attainmentPct >= t.fromPct);
  return hit ? hit.multiplier : 100;
}

type Row = Record<string, any>;
const rows = async (db: Database | Tx, q: ReturnType<typeof sql>): Promise<Row[]> => {
  const r: any = await (db as any).execute(q);
  return r.rows ?? r;
};
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

export type CommissionLine = {
  sourceKey: string;
  kind: 'NORMAL' | 'CLAWBACK';
  documentId: string | null;
  receiptId: string | null;
  date: string;
  customerName: string;
  documentNumber: string;
  receiptNumber: string;
  received: string;
  base: string;
  rate: string;
  daysLate: number;
  factorPct: number;
  commission: string;
  notes: string;
};

/**
 * Comissões de vendas — calculadas DEPOIS DO RECEBIMENTO (cash basis):
 *  • cada linha de recibo (ou venda a pronto FS/FR) dá comissão na proporção do valor recebido da fatura
 *    (recebeu metade, comissiona metade); as notas de crédito usadas nos recibos descontam;
 *  • base: valor de venda s/ IVA ou margem bruta, por linha; taxa por artigo › marca › família › taxa do plano;
 *  • margem mínima: linhas vendidas abaixo dela não comissionam (protege contra descontos excessivos);
 *  • bónus de cliente novo (nos primeiros meses do cliente);
 *  • redução por recebimento tardio (dias depois do vencimento);
 *  • acelerador pelo cumprimento do objetivo mensal (vendas recebidas s/ IVA);
 *  • estorno (clawback) automático se um recibo já comissionado for anulado.
 * O fecho mensal congela o mapa; o processamento salarial inclui os fechos ainda não pagos.
 */
@Injectable()
export class CommissionsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly hr: HrService,
  ) {}

  // ───────────── planos ─────────────

  listPlans(companyId: string) {
    return this.db
      .select({
        plan: commissionPlans,
        people: sql<number>`(select count(*)::int from employees e where e.commission_plan_id = ${commissionPlans.id} and e.is_salesperson)`,
      })
      .from(commissionPlans)
      .where(eq(commissionPlans.companyId, companyId))
      .orderBy(asc(commissionPlans.name))
      .then((r) => r.map((x) => ({ ...x.plan, people: x.people })));
  }
  private cleanRules(r: RulesDto | undefined): PlanRules {
    return {
      categoryRates: (r?.categoryRates ?? []).map((c) => ({ kind: c.kind, id: c.id, label: c.label ?? '', rate: c.rate })),
      tiers: [...(r?.tiers ?? [])].sort((a, b) => a.fromPct - b.fromPct),
      late: [...(r?.late ?? [])].sort((a, b) => a.afterDays - b.afterDays),
      newCustomerBonusPct: r?.newCustomerBonusPct || '0',
      newCustomerMonths: r?.newCustomerMonths ?? 12,
      minMarginPct: r?.minMarginPct || null,
    };
  }
  async savePlan(ctx: CompanyContext, user: AuthUser, id: string | null, dto: PlanDto) {
    if (new Decimal(dto.rate).lt(0) || new Decimal(dto.rate).gt(100)) throw bad('Taxa base entre 0 e 100%');
    const values = { name: dto.name.trim(), basis: dto.basis, rate: dto.rate, rules: this.cleanRules(dto.rules), notes: dto.notes ?? '', active: dto.active ?? true };
    if (id) {
      const [p] = await this.db
        .update(commissionPlans)
        .set(values)
        .where(and(eq(commissionPlans.companyId, ctx.companyId), eq(commissionPlans.id, id)))
        .returning();
      if (!p) throw notFound('Plano de comissões');
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'commission_plan', entityId: id, data: { name: p.name } });
      return p;
    }
    const [p] = await this.db
      .insert(commissionPlans)
      .values({ ...values, companyId: ctx.companyId })
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'commission_plan', entityId: p.id, data: { name: p.name } });
    return p;
  }
  async deletePlan(ctx: CompanyContext, id: string) {
    const [used] = await rows(this.db, sql`select count(*)::int as n from employees where commission_plan_id = ${id}`);
    if (used.n > 0) throw bad('O plano está atribuído a colaboradores: desative-o ou mude-lhes o plano');
    await this.db.delete(commissionPlans).where(and(eq(commissionPlans.companyId, ctx.companyId), eq(commissionPlans.id, id)));
    return { ok: true };
  }

  // ───────────── cálculo ─────────────

  private range(year: number, month: number) {
    const from = `${year}-${String(month).padStart(2, '0')}-01`;
    const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { from, to };
  }

  /** Base e comissão por inteiro de cada documento (antes da proporção recebida), linha a linha */
  private async docValues(companyId: string, docIds: string[], plan: Plan) {
    const out = new Map<string, { net: Decimal; base: Decimal; commission: Decimal; belowMargin: number; newCustomer: boolean }>();
    if (!docIds.length) return out;
    const fams = await this.db.select({ id: productFamilies.id, parentId: productFamilies.parentId }).from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const parent = new Map(fams.map((f) => [f.id, f.parentId]));
    const rates = plan.rules.categoryRates ?? [];
    const byKind = (k: string) => new Map(rates.filter((r) => r.kind === k).map((r) => [r.id, new Decimal(r.rate)]));
    const prodR = byKind('product');
    const brandR = byKind('brand');
    const famR = byKind('family');
    const famRate = (id: string | null) => {
      for (let f = id, guard = 0; f && guard < 20; f = parent.get(f) ?? null, guard++) if (famR.has(f)) return famR.get(f)!;
      return null;
    };
    const months = plan.rules.newCustomerMonths ?? 12;
    const bonus = new Decimal(plan.rules.newCustomerBonusPct || 0);
    const minMargin = plan.rules.minMarginPct != null && plan.rules.minMarginPct !== '' ? new Decimal(plan.rules.minMarginPct) : null;
    const lines = await rows(
      this.db,
      sql`select l.document_id, l.net_amount, l.unit_cost, l.quantity, l.is_offer, p.id as product_id, p.brand_id, p.family_id, d.date, d.customer_id,
                 (select min(x.date) from documents x where x.company_id = d.company_id and x.customer_id = d.customer_id
                    and x.document_type in ('FT','FS','FR') and x.status <> 'A') as first_sale
          from document_lines l join documents d on d.id = l.document_id left join products p on p.id = l.product_id
          where l.document_id in (${sql.join(
            docIds.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    for (const l of lines) {
      const v = out.get(l.document_id) ?? { net: new Decimal(0), base: new Decimal(0), commission: new Decimal(0), belowMargin: 0, newCustomer: false };
      const net = new Decimal(l.net_amount);
      const cost = new Decimal(l.unit_cost || 0).times(l.quantity || 0);
      const margin = net.minus(cost);
      const isNew = !!l.first_sale && days(String(l.date), String(l.first_sale).slice(0, 10)) <= months * 30.5;
      let rate = prodR.get(l.product_id) ?? brandR.get(l.brand_id) ?? famRate(l.family_id) ?? new Decimal(plan.rate);
      if (isNew && bonus.gt(0)) rate = rate.plus(bonus);
      if (minMargin && net.gt(0) && margin.div(net).times(100).lt(minMargin)) {
        rate = new Decimal(0);
        v.belowMargin++;
      }
      const base = plan.basis === 'MARGIN' ? margin : net;
      v.net = v.net.plus(net);
      v.base = v.base.plus(base);
      v.commission = v.commission.plus(base.times(rate).div(100));
      v.newCustomer = v.newCustomer || isNew;
      out.set(l.document_id, v);
    }
    return out;
  }

  /** Mapa de comissões de um mês: o fecho gravado, ou o cálculo em curso para os vendedores sem fecho */
  async statement(companyId: string, year: number, month: number, salespersonId?: string) {
    const { from, to } = this.range(year, month);
    const sps = await this.db
      .select({ sp: salespeople, employee: employees, plan: commissionPlans })
      .from(salespeople)
      .leftJoin(employees, eq(employees.id, salespeople.employeeId))
      .leftJoin(commissionPlans, eq(commissionPlans.id, employees.commissionPlanId))
      .where(and(eq(salespeople.companyId, companyId), salespersonId ? eq(salespeople.id, salespersonId) : sql`true`))
      .orderBy(asc(salespeople.name));
    const closed = await this.db
      .select()
      .from(commissionStatements)
      .where(and(eq(commissionStatements.companyId, companyId), eq(commissionStatements.year, year), eq(commissionStatements.month, month)));
    const closedLines = closed.length
      ? await this.db
          .select()
          .from(commissionLines)
          .where(
            inArray(
              commissionLines.statementId,
              closed.map((c) => c.id),
            ),
          )
          .orderBy(asc(commissionLines.date), asc(commissionLines.documentNumber))
      : [];

    // recebimentos do mês ainda não comissionados
    const settled = new Set(
      (await rows(this.db, sql`select source_key from commission_lines where company_id = ${companyId} and kind = 'NORMAL'`)).map((r) => r.source_key as string),
    );
    const events = (
      await rows(
        this.db,
        sql`select 'RL:' || rl.id as source_key, r.id as receipt_id, r.full_number as receipt_number, r.date::text as date, rl.amount,
                   d.id as document_id, d.full_number, d.document_type, d.date::text as doc_date, coalesce(d.due_date, d.date)::text as due, d.gross_total,
                   d.customer_name, d.salesperson_id
            from receipt_lines rl join receipts r on r.id = rl.receipt_id join documents d on d.id = rl.document_id
            where r.company_id = ${companyId} and r.status = 'N' and r.date between ${from} and ${to} and d.salesperson_id is not null
            union all
            select 'DOC:' || d.id, null, '', d.date::text, d.gross_total, d.id, d.full_number, d.document_type, d.date::text, d.date::text, d.gross_total,
                   d.customer_name, d.salesperson_id
            from documents d
            where d.company_id = ${companyId} and d.document_type in ('FS','FR') and d.status <> 'A' and d.date between ${from} and ${to} and d.salesperson_id is not null`,
      )
    ).filter((e) => !settled.has(e.source_key));

    // estornos: recebimentos já comissionados que entretanto foram anulados
    const clawbacks = await rows(
      this.db,
      sql`select l.*, s.salesperson_id from commission_lines l join commission_statements s on s.id = l.statement_id
          where l.company_id = ${companyId} and l.kind = 'NORMAL'
            and not exists (select 1 from commission_lines c where c.company_id = l.company_id and c.kind = 'CLAWBACK' and c.source_key = l.source_key)
            and ((l.receipt_id is not null and exists (select 1 from receipts r where r.id = l.receipt_id and r.status = 'A'))
              or (l.receipt_id is null and exists (select 1 from documents d where d.id = l.document_id and d.status = 'A')))`,
    );

    const result: Array<{
      salespersonId: string;
      name: string;
      code: string;
      employeeId: string | null;
      planName: string;
      status: string;
      payrollRunId: string | null;
      received: string;
      base: string;
      commission: string;
      target: string;
      attainmentPct: number;
      multiplier: number;
      clawback: string;
      total: string;
      lines: Array<CommissionLine | typeof commissionLines.$inferSelect>;
      warnings: string[];
    }> = [];
    for (const { sp, employee, plan } of sps) {
      const st = closed.find((c) => c.salespersonId === sp.id);
      if (st) {
        result.push({
          salespersonId: sp.id,
          name: sp.name,
          code: sp.code,
          employeeId: st.employeeId,
          planName: st.planName,
          status: st.status,
          payrollRunId: st.payrollRunId,
          received: st.received,
          base: st.base,
          commission: st.commission,
          target: st.target,
          attainmentPct: Number(st.attainmentPct),
          multiplier: Number(st.multiplier),
          clawback: st.clawback,
          total: st.total,
          lines: closedLines.filter((l) => l.statementId === st.id),
          warnings: [] as string[],
        });
        continue;
      }
      const mine = events.filter((e) => e.salesperson_id === sp.id);
      const myClaw = clawbacks.filter((c) => c.salesperson_id === sp.id);
      if (!mine.length && !myClaw.length && !sp.active) continue;
      const warnings: string[] = [];
      if (!employee) warnings.push('Vendedor sem ficha de colaborador');
      else if (!plan) warnings.push('Sem plano de comissões na ficha do colaborador');
      const lines: CommissionLine[] = [];
      let received = new Decimal(0);
      let netReceived = new Decimal(0);
      let base = new Decimal(0);
      let commission = new Decimal(0);
      if (plan) {
        const p = plan as Plan;
        const vals = await this.docValues(companyId, [...new Set(mine.map((e) => e.document_id as string))], p);
        let below = 0;
        for (const e of mine) {
          const v = vals.get(e.document_id);
          const gross = new Decimal(e.gross_total);
          if (!v || gross.isZero()) continue;
          const amount = new Decimal(e.amount);
          const frac = amount.div(gross);
          const daysLate = e.document_type === 'NC' ? 0 : Math.max(0, days(e.date, e.due));
          const factor = e.document_type === 'NC' ? 100 : lateFactor(p.rules.late, daysLate);
          const b = v.base.times(frac);
          const c = v.commission.times(frac).times(factor).div(100);
          below += v.belowMargin;
          received = received.plus(amount);
          netReceived = netReceived.plus(v.net.times(frac));
          base = base.plus(b);
          commission = commission.plus(c);
          lines.push({
            sourceKey: e.source_key,
            kind: 'NORMAL',
            documentId: e.document_id,
            receiptId: e.receipt_id,
            date: e.date,
            customerName: e.customer_name,
            documentNumber: e.full_number,
            receiptNumber: e.receipt_number || (e.document_type === 'FS' || e.document_type === 'FR' ? 'a pronto' : ''),
            received: s2(amount),
            base: s2(b),
            rate: v.base.isZero() ? '0' : v.commission.div(v.base).times(100).toFixed(3),
            daysLate,
            factorPct: factor,
            commission: s2(c),
            notes: [
              v.newCustomer ? 'cliente novo' : '',
              v.belowMargin ? 'linhas abaixo da margem mínima' : '',
              factor < 100 ? `recebido ${daysLate} dias depois do vencimento` : '',
            ]
              .filter(Boolean)
              .join(' · '),
          });
        }
        if (below) warnings.push(`${below} linha(s) de faturas recebidas abaixo da margem mínima não comissionam`);
      } else if (mine.length) warnings.push(`${mine.length} recebimento(s) por comissionar`);
      let clawback = new Decimal(0);
      for (const c of myClaw) {
        clawback = clawback.minus(c.commission);
        lines.push({
          sourceKey: c.source_key,
          kind: 'CLAWBACK',
          documentId: c.document_id,
          receiptId: c.receipt_id,
          date: to,
          customerName: c.customer_name,
          documentNumber: c.document_number,
          receiptNumber: c.receipt_number,
          received: s2(new Decimal(c.received).neg()),
          base: s2(new Decimal(c.base).neg()),
          rate: c.rate,
          daysLate: 0,
          factorPct: 100,
          commission: s2(new Decimal(c.commission).neg()),
          notes: 'Estorno: recebimento anulado depois de comissionado',
        });
      }
      const target = new Decimal(employee?.monthlySalesTarget ?? 0);
      const attainment = target.gt(0) ? netReceived.div(target).times(100).toNumber() : 0;
      const multiplier = target.gt(0) && plan ? tierMultiplier((plan as Plan).rules.tiers, attainment) : 100;
      const total = commission.times(multiplier).div(100).plus(clawback);
      result.push({
        salespersonId: sp.id,
        name: sp.name,
        code: sp.code,
        employeeId: employee?.id ?? null,
        planName: plan?.name ?? '',
        status: 'OPEN',
        payrollRunId: null,
        received: s2(received),
        base: s2(base),
        commission: s2(commission),
        target: s2(target),
        attainmentPct: Math.round(attainment * 10) / 10,
        multiplier,
        clawback: s2(clawback),
        total: s2(total),
        lines: lines.sort((a, b) => a.date.localeCompare(b.date) || a.documentNumber.localeCompare(b.documentNumber)),
        warnings,
      });
    }
    const sum = (k: 'received' | 'commission' | 'clawback' | 'total') => s2(result.reduce((s, r) => s.plus(r[k]), new Decimal(0)));
    return {
      year,
      month,
      label: `${monthName(month)} ${year}`,
      people: result,
      totals: { received: sum('received'), commission: sum('commission'), clawback: sum('clawback'), total: sum('total') },
      open: result.some((r) => r.status === 'OPEN' && (r.lines.length || Number(r.total))),
    };
  }

  /** Fecha o mês: grava o mapa de cada vendedor com recebimentos (fica disponível para o processamento salarial) */
  async close(ctx: CompanyContext, user: AuthUser, dto: PeriodDto) {
    const { to } = this.range(dto.year, dto.month);
    if (to >= new Date().toISOString().slice(0, 10)) throw bad('Só se fecham meses já terminados');
    const st = await this.statement(ctx.companyId, dto.year, dto.month, dto.salespersonId);
    const todo = st.people.filter((p) => p.status === 'OPEN' && (p.lines.length || Number(p.total)));
    if (!todo.length) throw bad('Não há comissões por fechar neste mês');
    const missing = todo.find((p) => p.warnings.some((w) => w.startsWith('Sem plano') || w.startsWith('Vendedor sem')));
    if (missing) throw bad(`${missing.name}: ${missing.warnings[0]}`);
    await this.db.transaction(async (tx) => {
      for (const p of todo) {
        const [s] = await tx
          .insert(commissionStatements)
          .values({
            companyId: ctx.companyId,
            year: dto.year,
            month: dto.month,
            salespersonId: p.salespersonId,
            employeeId: p.employeeId,
            planName: p.planName,
            received: p.received,
            base: p.base,
            commission: p.commission,
            target: p.target,
            attainmentPct: String(p.attainmentPct),
            multiplier: String(p.multiplier),
            clawback: p.clawback,
            total: p.total,
            closedBy: user.id,
          })
          .returning();
        if (p.lines.length)
          await tx.insert(commissionLines).values(
            (p.lines as CommissionLine[]).map((l) => ({
              companyId: ctx.companyId,
              statementId: s.id,
              sourceKey: l.sourceKey,
              kind: l.kind,
              documentId: l.documentId,
              receiptId: l.receiptId,
              date: l.date,
              customerName: l.customerName,
              documentNumber: l.documentNumber,
              receiptNumber: l.receiptNumber,
              received: l.received,
              base: l.base,
              rate: l.rate,
              daysLate: l.daysLate,
              factorPct: String(l.factorPct),
              commission: l.commission,
              notes: l.notes.slice(0, 200),
            })),
          );
      }
      await this.audit.log(
        {
          companyId: ctx.companyId,
          userId: user.id,
          action: 'CREATE',
          entity: 'commissions',
          entityId: ctx.companyId,
          data: { year: dto.year, month: dto.month, people: todo.length },
        },
        tx,
      );
    });
    return this.statement(ctx.companyId, dto.year, dto.month);
  }

  /** Reabre o mês (só se as comissões ainda não entraram num processamento salarial fechado) */
  async reopen(ctx: CompanyContext, user: AuthUser, dto: PeriodDto) {
    const list = await this.db
      .select({ s: commissionStatements, runStatus: payrollRuns.status })
      .from(commissionStatements)
      .leftJoin(payrollRuns, eq(payrollRuns.id, commissionStatements.payrollRunId))
      .where(
        and(
          eq(commissionStatements.companyId, ctx.companyId),
          eq(commissionStatements.year, dto.year),
          eq(commissionStatements.month, dto.month),
          dto.salespersonId ? eq(commissionStatements.salespersonId, dto.salespersonId) : sql`true`,
        ),
      );
    if (!list.length) throw bad('O mês não está fechado');
    if (list.some((x) => x.runStatus && x.runStatus !== 'DRAFT')) throw bad('As comissões já estão num processamento salarial fechado ou pago');
    await this.db.delete(commissionStatements).where(
      inArray(
        commissionStatements.id,
        list.map((x) => x.s.id),
      ),
    );
    // processamentos em rascunho que já as incluíam: recalcula-os (tiram-se as comissões reabertas)
    for (const runId of new Set(list.map((x) => x.s.payrollRunId).filter(Boolean) as string[])) await this.hr.recalcRun(ctx, runId);
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'DELETE',
      entity: 'commissions',
      entityId: ctx.companyId,
      data: { year: dto.year, month: dto.month },
    });
    return this.statement(ctx.companyId, dto.year, dto.month);
  }

  /** Resumo por mês (últimos 12) para a lista */
  async months(companyId: string) {
    return rows(
      this.db,
      sql`select year, month, count(*)::int as people, sum(total) as total, bool_and(status = 'PAID') as paid,
                 bool_or(payroll_run_id is not null) as in_payroll
          from commission_statements where company_id = ${companyId}
          group by year, month order by year desc, month desc limit 36`,
    );
  }

  /** Mapa em CSV (Excel) */
  async csv(companyId: string, year: number, month: number) {
    const st = await this.statement(companyId, year, month);
    const n = (v: any) => String(v ?? '').replace('.', ',');
    const out = [['Vendedor', 'Data', 'Cliente', 'Documento', 'Recibo', 'Recebido', 'Base', 'Taxa %', 'Dias de atraso', 'Fator %', 'Comissão', 'Observações'].join(';')];
    for (const p of st.people)
      for (const l of p.lines as CommissionLine[])
        out.push(
          [p.name, l.date, l.customerName, l.documentNumber, l.receiptNumber, n(l.received), n(l.base), n(l.rate), l.daysLate, l.factorPct, n(l.commission), l.notes]
            .map((x) => `"${String(x).replace(/"/g, '""')}"`)
            .join(';'),
        );
    return '\ufeff' + out.join('\r\n');
  }
}

/** Ajustes de comissões para o recibo de vencimento: fechos ainda não pagos até ao mês do processamento */
export async function commissionAdjustments(tx: Tx, companyId: string, runId: string, year: number, month: number) {
  const list = await tx
    .select()
    .from(commissionStatements)
    .where(
      and(
        eq(commissionStatements.companyId, companyId),
        sql`(${commissionStatements.payrollRunId} is null or ${commissionStatements.payrollRunId} = ${runId})`,
        sql`(${commissionStatements.year} * 12 + ${commissionStatements.month}) <= ${year * 12 + month}`,
        sql`${commissionStatements.employeeId} is not null`,
        sql`${commissionStatements.total} <> 0`,
      ),
    );
  const byEmployee = new Map<string, { ids: string[]; items: { description: string; amount: string; irs: boolean; ss: boolean }[] }>();
  for (const s of list) {
    const e = byEmployee.get(s.employeeId!) ?? { ids: [], items: [] };
    e.ids.push(s.id);
    e.items.push({ description: `${COMMISSION_LABEL} ${monthName(s.month)} ${s.year}`, amount: s.total, irs: true, ss: true });
    byEmployee.set(s.employeeId!, e);
  }
  return byEmployee;
}
export const COMMISSION_LABEL = 'Comissões de vendas';

@Controller('commissions')
export class CommissionsController {
  constructor(private readonly svc: CommissionsService) {}

  @Get('plans') plans(@Company() c: CompanyContext) {
    return this.svc.listPlans(c.companyId);
  }
  @Post('plans') createPlan(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PlanDto) {
    return this.svc.savePlan(c, u, null, dto);
  }
  @Put('plans/:id') updatePlan(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PlanDto) {
    return this.svc.savePlan(c, u, id, dto);
  }
  @Delete('plans/:id') deletePlan(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deletePlan(c, id);
  }
  @Get('months') months(@Company() c: CompanyContext) {
    return this.svc.months(c.companyId);
  }
  @Get('statement') statement(@Company() c: CompanyContext, @Query('year') year: string, @Query('month') month: string, @Query('salespersonId') sp?: string) {
    return this.svc.statement(c.companyId, Number(year), Number(month), sp || undefined);
  }
  @Get('statement.csv') async csv(@Company() c: CompanyContext, @Query('year') year: string, @Query('month') month: string, @Res() res: Response) {
    const body = await this.svc.csv(c.companyId, Number(year), Number(month));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="comissoes_${year}_${String(month).padStart(2, '0')}.csv"`);
    res.send(body);
  }
  @Roles('MANAGER') @Post('close') close(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PeriodDto) {
    return this.svc.close(c, u, dto);
  }
  @Roles('MANAGER') @Post('reopen') reopen(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PeriodDto) {
    return this.svc.reopen(c, u, dto);
  }
}
