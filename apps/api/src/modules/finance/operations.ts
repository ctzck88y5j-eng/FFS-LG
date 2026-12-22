import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { leases, loanPayments, loans, treasuryMovements } from '../../database/schema';
import { TreasuryService } from '../treasury/treasury.service';
import { addMonths, loanSchedule } from './calc';
import { r2 } from './ledger';

const n = (v: unknown) => Number(v) || 0;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export class LoanDto {
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() lender?: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsNumberString() principal: string;
  @IsNumberString() annualRate: string;
  @Matches(DATE) startDate: string;
  @Matches(DATE) firstPaymentDate: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(600) termMonths: number;
  @IsOptional() @IsIn(['FRENCH', 'CONSTANT']) method?: string;
  /** Registar a entrada do dinheiro na tesouraria */
  @IsOptional() @IsBoolean() recordDisbursement?: boolean;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class PayInstallmentDto {
  @Type(() => Number) @IsInt() @Min(1) n: number;
  @IsOptional() @Matches(DATE) date?: string;
}

/** Contas a receber, contas a pagar, fluxos de caixa e financiamentos */
@Injectable()
export class OperationsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly treasury: TreasuryService,
    private readonly audit: AuditService,
  ) {}

  private async q<T = any>(s: ReturnType<typeof sql>) {
    return (await this.db.execute(s)).rows as T[];
  }

  /** Documentos de venda em aberto (com vencimento) */
  private openSales(companyId: string) {
    return this.q(sql`select d.id, d.full_number, d.document_type, d.date, coalesce(d.due_date, d.date) due, d.customer_id, d.customer_name, d.open_amount, d.gross_total
      from documents d where d.company_id = ${companyId} and d.status <> 'A' and d.open_amount <> 0 and d.document_type in ('FT','FR','FS','ND','NC')`);
  }

  /** Dívidas vencidas por cliente, por escalão de atraso */
  async overdue(companyId: string) {
    const today = todayIso();
    const rows = (await this.openSales(companyId)).filter((r: any) => r.due < today && n(r.open_amount) > 0);
    const by = new Map<string, any>();
    for (const r of rows) {
      const late = days(r.due, today);
      const b = by.get(r.customer_id) ?? { customerId: r.customer_id, name: r.customer_name, total: 0, b30: 0, b60: 0, b90: 0, b90p: 0, maxDays: 0, docs: [] as any[] };
      const v = n(r.open_amount);
      b.total += v;
      if (late <= 30) b.b30 += v;
      else if (late <= 60) b.b60 += v;
      else if (late <= 90) b.b90 += v;
      else b.b90p += v;
      b.maxDays = Math.max(b.maxDays, late);
      b.docs.push({ id: r.id, number: r.full_number, date: r.date, due: r.due, open: v, days: late });
      by.set(r.customer_id, b);
    }
    const list = [...by.values()].map((b) => ({ ...b, total: r2(b.total), b30: r2(b.b30), b60: r2(b.b60), b90: r2(b.b90), b90p: r2(b.b90p) })).sort((a, b) => b.total - a.total);
    const sum = (k: string) => r2(list.reduce((a, b: any) => a + b[k], 0));
    return { totals: { total: sum('total'), b30: sum('b30'), b60: sum('b60'), b90: sum('b90'), b90p: sum('b90p'), customers: list.length, docs: rows.length }, customers: list };
  }

  /**
   * Limites de crédito e risco por cliente.
   * Risco 0–100 (maior = mais arriscado): atraso médio de pagamento, % vencido, dias do mais antigo e uso do plafond.
   */
  async creditRisk(companyId: string) {
    const today = todayIso();
    const customers = await this.q(
      sql`select c.id, c.code, c.name, c.credit_limit, c.payment_terms_days, c.segment from customers c where c.company_id = ${companyId} and c.active`,
    );
    const open = await this.openSales(companyId);
    // atraso médio ponderado nos pagamentos dos últimos 12 meses (data do recibo − vencimento)
    const delays = await this.q(sql`select d.customer_id, sum(rl.amount * greatest(0, r.date - coalesce(d.due_date, d.date)))::float / nullif(sum(rl.amount), 0) delay,
        sum(rl.amount) paid
      from receipt_lines rl join receipts r on r.id = rl.receipt_id and r.status <> 'A' join documents d on d.id = rl.document_id
      where r.company_id = ${companyId} and r.date >= current_date - 365 group by 1`);
    const sales12 = await this.q(sql`select customer_id, sum(case when document_type = 'NC' then -gross_total else gross_total end) s from documents
      where company_id = ${companyId} and status <> 'A' and document_type in ('FT','FS','FR','ND','NC') and date >= current_date - 365 group by 1`);
    const out = customers
      .map((c: any) => {
        const mine = open.filter((o: any) => o.customer_id === c.id);
        const balance = r2(mine.reduce((a: number, o: any) => a + n(o.open_amount), 0));
        const overdueDocs = mine.filter((o: any) => o.due < today && n(o.open_amount) > 0);
        const overdue = r2(overdueDocs.reduce((a: number, o: any) => a + n(o.open_amount), 0));
        const oldest = overdueDocs.reduce((a: number, o: any) => Math.max(a, days(o.due, today)), 0);
        const delay = n(delays.find((d: any) => d.customer_id === c.id)?.delay);
        const limit = n(c.credit_limit);
        const usage = limit ? r2((balance / limit) * 100) : null;
        const sales = n(sales12.find((s: any) => s.customer_id === c.id)?.s);
        const score = Math.round(
          Math.min(30, delay) + // até 30 pontos pelo atraso médio (dias)
            (balance > 0 ? Math.min(30, (overdue / balance) * 30) : 0) + // até 30 pela % vencida
            Math.min(25, oldest / 4) + // até 25 pela antiguidade (100 dias = 25)
            (usage != null ? Math.min(15, Math.max(0, usage - 70) / 2) : 0), // até 15 por passar 70% do plafond
        );
        const rating = score < 15 ? 'A' : score < 35 ? 'B' : score < 60 ? 'C' : 'D';
        return {
          id: c.id,
          code: c.code,
          name: c.name,
          segment: c.segment,
          terms: c.payment_terms_days,
          creditLimit: limit,
          balance,
          overdue,
          oldestDays: oldest,
          avgDelay: Math.round(delay),
          usage,
          available: limit ? r2(limit - balance) : null,
          sales12: r2(sales),
          score,
          rating,
          status: limit && balance > limit ? 'OVER' : usage != null && usage >= 85 ? 'NEAR' : 'OK',
        };
      })
      .filter((c) => c.balance || c.sales12 || c.creditLimit);
    out.sort((a, b) => b.score - a.score || b.balance - a.balance);
    const exposure = r2(out.reduce((a, c) => a + Math.max(0, c.balance), 0));
    const byRating = ['A', 'B', 'C', 'D'].map((r) => ({
      rating: r,
      customers: out.filter((c) => c.rating === r).length,
      balance: r2(out.filter((c) => c.rating === r).reduce((a, c) => a + Math.max(0, c.balance), 0)),
    }));
    return { exposure, overLimit: out.filter((c) => c.status === 'OVER').length, noLimit: out.filter((c) => !c.creditLimit && c.balance > 0).length, byRating, customers: out };
  }

  /** Faturas de fornecedores por pagar, por vencimento */
  private openPurchases(companyId: string) {
    return this.q(sql`select d.id, d.full_number, d.supplier_reference, d.document_type, d.date, coalesce(d.due_date, d.date) due, d.supplier_id, d.supplier_name, d.open_amount
      from purchase_documents d where d.company_id = ${companyId} and d.status <> 'A' and d.open_amount <> 0 and d.document_type in ('VFT','VNC') order by 6`);
  }

  /** Calendário de pagamentos: faturas de fornecedores, prestações, rendas e impostos, dia a dia */
  async paymentCalendar(companyId: string, from: string, to: string) {
    const items: Array<{ date: string; kind: string; label: string; amount: number; ref?: string; id?: string; overdue?: boolean }> = [];
    const today = todayIso();
    for (const d of await this.openPurchases(companyId)) {
      const due = d.due < today ? today : d.due;
      if (due > to) continue;
      items.push({
        date: due,
        kind: 'SUPPLIER',
        label: d.supplier_name,
        ref: d.supplier_reference || d.full_number,
        id: d.id,
        amount: r2(n(d.open_amount)),
        overdue: d.due < today,
      });
    }
    for (const c of await this.commitmentsRaw(companyId, from, to)) items.push(c);
    items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
    const byDay = new Map<string, number>();
    for (const i of items) byDay.set(i.date, r2((byDay.get(i.date) ?? 0) + i.amount));
    return { from, to, items, days: [...byDay.entries()].map(([date, amount]) => ({ date, amount })), total: r2(items.reduce((a, i) => a + i.amount, 0)) };
  }

  /** Prestações de empréstimos e rendas de leasing/renting no intervalo */
  private async commitmentsRaw(companyId: string, from: string, to: string) {
    const out: Array<{ date: string; kind: string; label: string; amount: number; ref?: string; id?: string }> = [];
    const ls = await this.db
      .select()
      .from(loans)
      .where(and(eq(loans.companyId, companyId), eq(loans.active, true)));
    const paid = await this.db.select().from(loanPayments);
    for (const l of ls)
      for (const i of loanSchedule(l))
        if (i.date >= from && i.date <= to && !paid.some((p) => p.loanId === l.id && p.n === i.n))
          out.push({ date: i.date, kind: 'LOAN', label: `${l.name} — prestação ${i.n}/${l.termMonths}`, amount: i.payment, id: l.id });
    const lz = await this.db
      .select()
      .from(leases)
      .where(and(eq(leases.companyId, companyId), eq(leases.active, true)));
    for (const z of lz)
      for (let k = 0; k < z.months; k++) {
        const d = addMonths(z.startDate, k);
        if (d >= from && d <= to)
          out.push({ date: d, kind: z.kind, label: `${z.kind === 'LEASING' ? 'Leasing' : 'Renting'} ${z.description} (${k + 1}/${z.months})`, amount: r2(n(z.monthly)), id: z.id });
      }
    return out;
  }

  /** Compromissos financeiros assumidos: encomendas a fornecedores, empréstimos, leasing/renting */
  async commitments(companyId: string) {
    const today = todayIso();
    const orders = await this.q(sql`select d.id, d.full_number, d.date, d.expected_date, d.supplier_name, d.gross_total from purchase_documents d
      where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' order by d.date desc`);
    const ls = await this.db
      .select()
      .from(loans)
      .where(and(eq(loans.companyId, companyId), eq(loans.active, true)));
    const paid = await this.db.select().from(loanPayments);
    const loanRows = ls.map((l) => {
      const sch = loanSchedule(l);
      const remaining = sch.filter((i) => !paid.some((p) => p.loanId === l.id && p.n === i.n));
      const next12 = remaining.filter((i) => i.date <= addDays(today, 365));
      return {
        id: l.id,
        name: l.name,
        lender: l.lender,
        outstanding: r2(remaining.reduce((a, i) => a + i.principal, 0)),
        interestLeft: r2(remaining.reduce((a, i) => a + i.interest, 0)),
        next12: r2(next12.reduce((a, i) => a + i.payment, 0)),
        nextDate: remaining[0]?.date ?? null,
        nextAmount: remaining[0]?.payment ?? 0,
        endDate: sch[sch.length - 1]?.date,
      };
    });
    const lz = await this.db
      .select()
      .from(leases)
      .where(and(eq(leases.companyId, companyId), eq(leases.active, true)));
    const leaseRows = lz.map((z) => {
      const left = Array.from({ length: z.months }, (_, k) => addMonths(z.startDate, k)).filter((d) => d >= today);
      return {
        id: z.id,
        kind: z.kind,
        description: z.description,
        lessor: z.lessor,
        monthly: n(z.monthly),
        remainingMonths: left.length,
        remaining: r2(left.length * n(z.monthly) + n(z.residual)),
        next12: r2(left.filter((d) => d <= addDays(today, 365)).length * n(z.monthly)),
        endDate: addMonths(z.startDate, z.months - 1),
      };
    });
    const ordersTotal = r2(orders.reduce((a: number, o: any) => a + n(o.gross_total), 0));
    return {
      totals: {
        orders: ordersTotal,
        loans: r2(loanRows.reduce((a, l) => a + l.outstanding + l.interestLeft, 0)),
        leases: r2(leaseRows.reduce((a, l) => a + l.remaining, 0)),
        next12: r2(ordersTotal + loanRows.reduce((a, l) => a + l.next12, 0) + leaseRows.reduce((a, l) => a + l.next12, 0)),
      },
      orders: orders.map((o: any) => ({ ...o, gross_total: n(o.gross_total) })),
      loans: loanRows,
      leases: leaseRows,
    };
  }

  /** Antiguidade de saldos de fornecedores */
  async payablesAging(companyId: string) {
    const today = todayIso();
    const rows = await this.openPurchases(companyId);
    const by = new Map<string, any>();
    for (const r of rows) {
      const late = days(r.due, today);
      const b = by.get(r.supplier_id) ?? { supplierId: r.supplier_id, name: r.supplier_name, total: 0, notDue: 0, b30: 0, b60: 0, b90: 0, b90p: 0 };
      const v = n(r.open_amount);
      b.total += v;
      if (late <= 0) b.notDue += v;
      else if (late <= 30) b.b30 += v;
      else if (late <= 60) b.b60 += v;
      else if (late <= 90) b.b90 += v;
      else b.b90p += v;
      by.set(r.supplier_id, b);
    }
    const list = [...by.values()]
      .map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v])))
      .sort((a: any, b: any) => b.total - a.total);
    const sum = (k: string) => r2(list.reduce((a, b: any) => a + b[k], 0));
    return { totals: { total: sum('total'), notDue: sum('notDue'), b30: sum('b30'), b60: sum('b60'), b90: sum('b90'), b90p: sum('b90p') }, suppliers: list };
  }

  /** Fluxos de caixa (método direto) por mês: operacionais, de investimento e de financiamento */
  async cashFlow(companyId: string, year: number) {
    const rows = await this.q(sql`select extract(month from m.date)::int m, m.origin_type, m.category, sum(greatest(m.amount, 0)) inflow, sum(least(m.amount, 0)) outflow
      from treasury_movements m where m.company_id = ${companyId} and extract(year from m.date) = ${year} and m.origin_type <> 'TRANSFER' group by 1, 2, 3`);
    const [{ opening }] = await this.q(sql`select coalesce((select sum(opening_balance) from treasury_accounts where company_id = ${companyId}), 0)
        + coalesce((select sum(amount) from treasury_movements where company_id = ${companyId} and date < make_date(${year}, 1, 1)), 0) opening`);
    const groupOf = (r: any): [string, string] => {
      if (r.origin_type === 'RECEIPT' || r.origin_type === 'SALE' || r.origin_type === 'CUSTOMER_CREDIT') return ['OP', 'Recebimentos de clientes'];
      if (r.origin_type === 'SUPPLIER_PAYMENT') return ['OP', 'Pagamentos a fornecedores'];
      if (r.origin_type === 'PAYROLL') return ['OP', 'Pagamentos ao pessoal'];
      if (r.origin_type === 'LOAN') return ['FIN', n(r.inflow) > 0 ? 'Financiamentos obtidos' : 'Reembolsos e juros de financiamentos'];
      const c = String(r.category || 'Outros');
      if (/financiamento|empr[eé]stimo|juros|capital/i.test(c)) return ['FIN', c];
      if (/investimento|imobilizado|equipamento|viatura/i.test(c)) return ['INV', c];
      return ['OP', c];
    };
    const lines = new Map<string, { group: string; label: string; months: number[] }>();
    for (const r of rows) {
      const [g, label] = groupOf(r);
      const key = `${g}|${label}`;
      const l = lines.get(key) ?? { group: g, label, months: Array(12).fill(0) };
      l.months[r.m - 1] = r2(l.months[r.m - 1] + n(r.inflow) + n(r.outflow));
      lines.set(key, l);
    }
    const list = [...lines.values()].map((l) => ({ ...l, total: r2(l.months.reduce((a, b) => a + b, 0)) })).sort((a, b) => a.group.localeCompare(b.group) || b.total - a.total);
    const groupTotal = (g: string) => Array.from({ length: 12 }, (_, i) => r2(list.filter((l) => l.group === g).reduce((a, l) => a + l.months[i], 0)));
    const op = groupTotal('OP');
    const inv = groupTotal('INV');
    const fin = groupTotal('FIN');
    let bal = n(opening);
    const balance = op.map((_, i) => (bal = r2(bal + op[i] + inv[i] + fin[i])));
    return { year, opening: r2(n(opening)), lines: list, operating: op, investing: inv, financing: fin, balance };
  }

  // ── Financiamentos ──

  async listLoans(companyId: string) {
    const ls = await this.db.select().from(loans).where(eq(loans.companyId, companyId)).orderBy(asc(loans.startDate));
    const paid = await this.db.select().from(loanPayments);
    return ls.map((l) => {
      const sch = loanSchedule(l);
      const p = paid.filter((x) => x.loanId === l.id);
      const remaining = sch.filter((i) => !p.some((x) => x.n === i.n));
      return {
        ...l,
        installment: sch[0]?.payment ?? 0,
        paidCount: p.length,
        outstanding: r2(remaining.reduce((a, i) => a + i.principal, 0)),
        interestPaid: r2(p.reduce((a, x) => a + n(x.interest), 0)),
        nextDate: remaining[0]?.date ?? null,
        overdue: remaining.filter((i) => i.date < todayIso()).length,
      };
    });
  }

  async loan(companyId: string, id: string) {
    const [l] = await this.db
      .select()
      .from(loans)
      .where(and(eq(loans.companyId, companyId), eq(loans.id, id)));
    if (!l) throw notFound('Financiamento');
    const paid = await this.db.select().from(loanPayments).where(eq(loanPayments.loanId, id));
    const sch = loanSchedule(l).map((i) => {
      const p = paid.find((x) => x.n === i.n);
      return { ...i, paidDate: p?.date ?? null, movementId: p?.movementId ?? null };
    });
    return { ...l, schedule: sch, totalInterest: r2(sch.reduce((a, i) => a + i.interest, 0)) };
  }

  async saveLoan(ctx: CompanyContext, user: AuthUser, dto: LoanDto, id?: string) {
    if (n(dto.principal) <= 0) throw bad('Indique o valor do financiamento');
    if (dto.firstPaymentDate < dto.startDate) throw bad('A primeira prestação não pode ser antes do início');
    const values = {
      name: dto.name.trim(),
      lender: dto.lender ?? '',
      accountId: dto.accountId || null,
      principal: dto.principal,
      annualRate: dto.annualRate,
      startDate: dto.startDate,
      firstPaymentDate: dto.firstPaymentDate,
      termMonths: dto.termMonths,
      method: dto.method ?? 'FRENCH',
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    return this.db.transaction(async (tx) => {
      let l: typeof loans.$inferSelect;
      if (id) {
        const [ex] = await tx
          .select()
          .from(loans)
          .where(and(eq(loans.companyId, ctx.companyId), eq(loans.id, id)));
        if (!ex) throw notFound('Financiamento');
        const [{ c }] = (await tx.execute(sql`select count(*)::int c from loan_payments where loan_id = ${id}`)).rows as any[];
        if (
          c > 0 &&
          (ex.principal !== n(dto.principal).toFixed(2) ||
            ex.termMonths !== dto.termMonths ||
            n(ex.annualRate) !== n(dto.annualRate) ||
            ex.firstPaymentDate !== dto.firstPaymentDate)
        )
          throw bad('Já há prestações pagas: não pode alterar valor, taxa, prazo nem datas');
        [l] = await tx.update(loans).set(values).where(eq(loans.id, id)).returning();
      } else {
        [l] = await tx
          .insert(loans)
          .values({ ...values, companyId: ctx.companyId })
          .returning();
        if (dto.recordDisbursement) {
          const mv = await this.treasury.record(tx, {
            companyId: ctx.companyId,
            date: dto.startDate,
            amount: dto.principal,
            description: `Financiamento ${l.name}${l.lender ? ` — ${l.lender}` : ''}`,
            accountId: l.accountId,
            originType: 'LOAN',
            originId: l.id,
            category: 'Financiamento',
            userId: user.id,
          });
          if (mv) await tx.update(loans).set({ disbursementMovementId: mv.id }).where(eq(loans.id, l.id));
        }
      }
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: id ? 'UPDATE' : 'CREATE', entity: 'loan', entityId: l.id }, tx);
      return l;
    });
  }

  /** Paga uma prestação: movimento de tesouraria (capital + juros) ligado ao plano */
  async payInstallment(ctx: CompanyContext, user: AuthUser, id: string, dto: PayInstallmentDto) {
    const l = await this.loan(ctx.companyId, id);
    const i = l.schedule.find((x) => x.n === dto.n);
    if (!i) throw bad('Prestação inexistente');
    if (i.paidDate) throw bad('Prestação já paga');
    return this.db.transaction(async (tx) => {
      const mv = await this.treasury.record(tx, {
        companyId: ctx.companyId,
        date: dto.date || i.date,
        amount: -i.payment,
        description: `${l.name} — prestação ${i.n}/${l.termMonths}`,
        accountId: l.accountId,
        originType: 'LOAN',
        originId: l.id,
        category: 'Prestação de financiamento',
        userId: user.id,
      });
      await tx
        .insert(loanPayments)
        .values({ loanId: id, n: i.n, date: dto.date || i.date, principal: i.principal.toFixed(2), interest: i.interest.toFixed(2), movementId: mv?.id ?? null });
      return { ok: true, movementId: mv?.id };
    });
  }

  async removeLoan(ctx: CompanyContext, user: AuthUser, id: string) {
    const l = await this.loan(ctx.companyId, id);
    if (l.schedule.some((i) => i.paidDate)) throw bad('Há prestações pagas: desative o financiamento em vez de o apagar');
    await this.db.transaction(async (tx) => {
      if (l.disbursementMovementId) await tx.delete(treasuryMovements).where(eq(treasuryMovements.id, l.disbursementMovementId));
      await tx.delete(loans).where(eq(loans.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'loan', entityId: id }, tx);
    });
    return { ok: true };
  }
}

@Controller('finance')
export class OperationsController {
  constructor(private readonly svc: OperationsService) {}
  @Get('receivables/overdue') overdue(@Company() c: CompanyContext) {
    return this.svc.overdue(c.companyId);
  }
  @Get('receivables/credit-risk') credit(@Company() c: CompanyContext) {
    return this.svc.creditRisk(c.companyId);
  }
  @Get('payables/calendar') calendar(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const f = from || todayIso();
    return this.svc.paymentCalendar(c.companyId, f, to || addDays(f, 60));
  }
  @Get('payables/aging') aging(@Company() c: CompanyContext) {
    return this.svc.payablesAging(c.companyId);
  }
  @Get('payables/commitments') commitments(@Company() c: CompanyContext) {
    return this.svc.commitments(c.companyId);
  }
  @Get('cash-flow') cashFlow(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.cashFlow(c.companyId, Number(year) || Number(todayIso().slice(0, 4)));
  }
  @Get('loans') loans(@Company() c: CompanyContext) {
    return this.svc.listLoans(c.companyId);
  }
  @Get('loans/:id') loan(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.loan(c.companyId, id);
  }
  @Roles('MANAGER') @Post('loans') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: LoanDto) {
    return this.svc.saveLoan(c, u, dto);
  }
  @Roles('MANAGER') @Put('loans/:id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LoanDto) {
    return this.svc.saveLoan(c, u, dto, id);
  }
  @Roles('MANAGER') @Post('loans/:id/pay') pay(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayInstallmentDto) {
    return this.svc.payInstallment(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('loans/:id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeLoan(c, u, id);
  }
}
