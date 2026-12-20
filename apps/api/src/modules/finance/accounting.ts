import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsIn, IsNumberString, IsObject, IsOptional, IsString, IsUUID, Length, Matches, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { chartAccounts, financeSettings, journalEntries, journalLines, loans } from '../../database/schema';
import { balanceSheet, incomeStatement, IS_LINES, loanSchedule } from './calc';
import { LedgerService, r2 } from './ledger';

const n = (v: unknown) => Number(v) || 0;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class AccountDto {
  @Matches(/^\d{1,12}$/, { message: 'O código da conta só tem algarismos' }) code: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsNumberString() variablePct?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class SettingsDto {
  @IsOptional() @IsObject() categoryAccounts?: Record<string, string>;
  @IsOptional() @IsIn(['MONTHLY', 'QUARTERLY']) vatPeriod?: string;
  @IsOptional() @IsBoolean() isSme?: boolean;
  @IsOptional() @IsNumberString() ircRate?: string;
  @IsOptional() @IsNumberString() smeRate?: string;
  @IsOptional() @IsNumberString() smeLimit?: string;
  @IsOptional() @IsNumberString() derramaPct?: string;
  @IsOptional() @IsNumberString() lastYearIrc?: string;
}
export class EntryLineDto {
  @Matches(/^\d{1,12}$/) account: string;
  @IsOptional() @IsNumberString() debit?: string;
  @IsOptional() @IsNumberString() credit?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsUUID() costCenterId?: string | null;
}
export class EntryDto {
  @Matches(DATE) date: string;
  @IsOptional() @IsIn(['OPD', 'ABE', 'CXB', 'VND', 'CMP', 'SAL']) journal?: string;
  @IsString() @Length(1, 300) description: string;
  @IsArray() @ArrayMinSize(2) @ValidateNested({ each: true }) @Type(() => EntryLineDto) lines: EntryLineDto[];
}

export const JOURNALS: Record<string, string> = {
  VND: 'Vendas',
  CMP: 'Compras',
  CXB: 'Caixa e bancos',
  SAL: 'Salários',
  OPD: 'Operações diversas',
  ABE: 'Abertura',
};

@Injectable()
export class AccountingService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  /** Parte dos empréstimos a pagar nos 12 meses seguintes (passivo corrente) */
  async loanCurrentPortion(companyId: string, at: string) {
    const rows = await this.db
      .select()
      .from(loans)
      .where(and(eq(loans.companyId, companyId), eq(loans.active, true)));
    const lim = new Date(Date.parse(at) + 365 * 86400000).toISOString().slice(0, 10);
    return r2(
      rows
        .flatMap((l) => loanSchedule(l))
        .filter((i) => i.date > at && i.date <= lim)
        .reduce((a, i) => a + i.principal, 0),
    );
  }

  async incomeStatementFor(companyId: string, from: string, to: string) {
    const s = await this.ledger.settings(companyId);
    return incomeStatement(await this.ledger.balances(companyId, { from, to }), s);
  }

  async balanceSheetAt(companyId: string, at: string) {
    const s = await this.ledger.settings(companyId);
    const all = await this.ledger.balances(companyId, { to: at });
    const cur = await this.ledger.balances(companyId, { from: `${at.slice(0, 4)}-01-01`, to: at });
    return balanceSheet(all, cur, await this.loanCurrentPortion(companyId, at), s);
  }

  /** Demonstração de resultados de um período, com o homólogo e (opcional) mês a mês */
  async incomeStatementReport(companyId: string, from: string, to: string, monthly: boolean) {
    const prevFrom = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`;
    const prevTo = `${Number(to.slice(0, 4)) - 1}${to.slice(4)}`;
    const cur = await this.incomeStatementFor(companyId, from, to);
    const prev = await this.incomeStatementFor(companyId, prevFrom, prevTo);
    let months: Array<{ month: string; is: ReturnType<typeof incomeStatement> }> = [];
    if (monthly) {
      const s = await this.ledger.settings(companyId);
      const L = await this.ledger.ledgerSql(companyId, { from, to });
      const rows = await this.ledger.rows(
        sql`select to_char(dt, 'YYYY-MM') m, acc, sum(debit) debit, sum(credit) credit from ${L} l where acc ~ '^[678]' group by 1, 2 order by 1`,
      );
      const by = new Map<string, any[]>();
      for (const r of rows) by.set(r.m, [...(by.get(r.m) ?? []), { acc: r.acc, debit: n(r.debit), credit: n(r.credit) }]);
      months = [...by.entries()].map(([month, rs]) => ({ month, is: incomeStatement(rs, s) }));
    }
    return { from, to, prevFrom, prevTo, lines: IS_LINES, cur, prev, months };
  }

  async balanceSheetReport(companyId: string, at: string) {
    const prevAt = `${Number(at.slice(0, 4)) - 1}${at.slice(4)}`;
    return { at, prevAt, cur: await this.balanceSheetAt(companyId, at), prev: await this.balanceSheetAt(companyId, prevAt) };
  }

  /** Balancete: saldo inicial, movimento do período e saldo final, em todos os níveis do plano */
  async trialBalance(companyId: string, from: string, to: string) {
    const chart = await this.ledger.chart(companyId);
    const L = await this.ledger.ledgerSql(companyId, { to });
    const rows = (
      await this.ledger.rows(sql`select acc,
        sum(case when dt < ${from}::date then debit - credit else 0 end) opening,
        sum(case when dt >= ${from}::date then debit else 0 end) debit,
        sum(case when dt >= ${from}::date then credit else 0 end) credit
        from ${L} l group by acc`)
    ).map((r: any) => ({ acc: r.acc as string, opening: n(r.opening), debit: n(r.debit), credit: n(r.credit) }));
    // contas de movimento que não estão no plano entram com o nome da conta-mãe
    const codes = new Set(chart.map((c) => c.code));
    const extra = rows.filter((r) => !codes.has(r.acc)).map((r) => r.acc);
    const nameOf = (code: string) => {
      for (let k = code.length; k > 0; k--) {
        const c = chart.find((x) => x.code === code.slice(0, k));
        if (c) return k === code.length ? c.name : `${c.name} (${code})`;
      }
      return code;
    };
    const all = [...new Set([...chart.map((c) => c.code), ...extra])].sort();
    const out = all
      .map((code) => {
        const sub = rows.filter((r) => r.acc.startsWith(code));
        const opening = r2(sub.reduce((a, r) => a + r.opening, 0));
        const debit = r2(sub.reduce((a, r) => a + r.debit, 0));
        const credit = r2(sub.reduce((a, r) => a + r.credit, 0));
        const closing = r2(opening + debit - credit);
        // é conta de movimento se nenhuma outra conta com movimento a tem como mãe
        const leaf = !all.some((o) => o !== code && o.startsWith(code) && rows.some((r) => r.acc.startsWith(o)));
        return { code, name: nameOf(code), level: code.length, leaf, opening, debit, credit, closing };
      })
      .filter((r) => r.opening || r.debit || r.credit);
    const leaves = rows;
    const totDebit = r2(leaves.reduce((a, r) => a + r.debit, 0));
    const totCredit = r2(leaves.reduce((a, r) => a + r.credit, 0));
    return { from, to, rows: out, totals: { debit: totDebit, credit: totCredit, difference: r2(totDebit - totCredit) } };
  }

  /** Diários: lançamentos agrupados por documento */
  async journals(companyId: string, from: string, to: string, journal?: string, q?: string) {
    const L = await this.ledger.ledgerSql(companyId, { from, to });
    const conds = [sql`true`];
    if (journal) conds.push(sql`jr = ${journal}`);
    if (q) conds.push(sql`(ref ilike ${'%' + q + '%'} or descr ilike ${'%' + q + '%'} or acc like ${q + '%'})`);
    const rows = await this.ledger.rows(sql`select jr, ref, src, src_id, min(dt) dt, min(descr) descr, sum(debit) debit, sum(credit) credit, count(*)::int lines
      from ${L} l where ${sql.join(conds, sql` and `)} group by jr, ref, src, src_id order by min(dt) desc, ref desc limit 400`);
    const totals = await this.ledger.rows(sql`select jr, count(distinct (src, src_id))::int docs, sum(debit) debit from ${L} l group by jr`);
    return {
      journals: JOURNALS,
      totals: totals.map((t: any) => ({ journal: t.jr, name: JOURNALS[t.jr] ?? t.jr, docs: t.docs, amount: r2(n(t.debit)) })),
      entries: rows.map((r: any) => ({ ...r, debit: r2(n(r.debit)), credit: r2(n(r.credit)) })),
    };
  }

  /** Linhas de um lançamento (documento) */
  async entryLines(companyId: string, src: string, srcId: string, from: string, to: string) {
    const L = await this.ledger.ledgerSql(companyId, { from, to });
    const chart = await this.ledger.chart(companyId);
    const rows = await this.ledger.rows(sql`select acc, descr, sum(debit) debit, sum(credit) credit from ${L} l where src = ${src} and src_id = ${srcId}::uuid
      group by acc, descr order by sum(debit) desc, acc`);
    return rows.map((r: any) => ({ account: r.acc, name: chart.find((c) => c.code === r.acc)?.name ?? '', description: r.descr, debit: r2(n(r.debit)), credit: r2(n(r.credit)) }));
  }

  /** Extrato de conta (razão) com saldo acumulado */
  async accountLedger(companyId: string, account: string, from: string, to: string) {
    if (!/^\d{1,12}$/.test(account)) throw bad('Conta inválida');
    const L = await this.ledger.ledgerSql(companyId, { to });
    const [o] = await this.ledger.rows(sql`select coalesce(sum(debit - credit), 0) b from ${L} l where acc like ${account + '%'} and dt < ${from}::date`);
    const rows = await this.ledger.rows(sql`select dt, jr, ref, src, src_id, acc, min(descr) descr, sum(debit) debit, sum(credit) credit from ${L} l
      where acc like ${account + '%'} and dt >= ${from}::date group by dt, jr, ref, src, src_id, acc order by dt, ref limit 3000`);
    let bal = n(o.b);
    const opening = r2(bal);
    return {
      account,
      opening,
      rows: rows.map((r: any) => {
        bal += n(r.debit) - n(r.credit);
        return { ...r, debit: r2(n(r.debit)), credit: r2(n(r.credit)), balance: r2(bal) };
      }),
      closing: r2(bal),
    };
  }

  // ── plano de contas e parâmetros ──

  async saveAccount(ctx: CompanyContext, dto: AccountDto) {
    const chart = await this.ledger.chart(ctx.companyId);
    const ex = chart.find((c) => c.code === dto.code);
    if (!ex && dto.code.length > 1 && !chart.some((c) => dto.code.startsWith(c.code) && c.code.length < dto.code.length))
      throw bad('A conta tem de ser subconta de uma conta do plano (ex.: 6221 dentro de 622)');
    const values = { name: dto.name.trim(), variablePct: dto.variablePct ?? null, active: dto.active ?? true };
    if (ex) await this.db.update(chartAccounts).set(values).where(eq(chartAccounts.id, ex.id));
    else await this.db.insert(chartAccounts).values({ companyId: ctx.companyId, code: dto.code, ...values });
    return this.ledger.chart(ctx.companyId);
  }

  async saveSettings(ctx: CompanyContext, dto: SettingsDto) {
    await this.ledger.ensure(ctx.companyId);
    if (dto.categoryAccounts) {
      const chart = await this.ledger.chart(ctx.companyId);
      for (const [cat, acc] of Object.entries(dto.categoryAccounts))
        if (acc && !chart.some((c) => c.code === acc)) throw bad(`A conta ${acc} (categoria «${cat}») não existe no plano de contas`);
      dto.categoryAccounts = Object.fromEntries(Object.entries(dto.categoryAccounts).filter(([, v]) => v));
    }
    await this.db
      .update(financeSettings)
      .set({ ...dto, updatedAt: new Date() })
      .where(eq(financeSettings.companyId, ctx.companyId));
    return this.ledger.settings(ctx.companyId);
  }

  /** Categorias de tesouraria usadas, com a conta onde são lançadas */
  async categories(companyId: string) {
    const s = await this.ledger.settings(companyId);
    const used = await this.ledger.rows(sql`select category, count(*)::int n, sum(amount) total from treasury_movements where company_id = ${companyId}
      and origin_type in ('MANUAL', 'STATEMENT') group by 1 order by 2 desc`);
    const names = [...new Set([...used.map((u: any) => u.category as string), ...Object.keys(s.categoryAccounts)])];
    return names.map((c) => ({
      category: c,
      account: s.categoryAccounts[c] ?? '278',
      uses: used.find((u: any) => u.category === c)?.n ?? 0,
      total: n(used.find((u: any) => u.category === c)?.total),
    }));
  }

  // ── lançamentos manuais ──

  async listEntries(companyId: string, year: number) {
    const rows = await this.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), sql`extract(year from ${journalEntries.date}) = ${year}`))
      .orderBy(sql`${journalEntries.date} desc, ${journalEntries.number} desc`);
    const lines = rows.length
      ? await this.db
          .select()
          .from(journalLines)
          .where(
            sql`${journalLines.entryId} in (${sql.join(
              rows.map((r) => sql`${r.id}`),
              sql`, `,
            )})`,
          )
      : [];
    return rows.map((r) => ({ ...r, lines: lines.filter((l) => l.entryId === r.id), total: r2(lines.filter((l) => l.entryId === r.id).reduce((a, l) => a + n(l.debit), 0)) }));
  }

  private async validate(companyId: string, dto: EntryDto) {
    const chart = await this.ledger.chart(companyId);
    let d = new Decimal(0);
    let c = new Decimal(0);
    for (const l of dto.lines) {
      if (!chart.some((a) => a.code === l.account)) throw bad(`A conta ${l.account} não existe no plano de contas`);
      if (chart.some((a) => a.code !== l.account && a.code.startsWith(l.account)))
        throw bad(`A conta ${l.account} tem subcontas: lance numa conta de movimento (ex.: ${chart.find((a) => a.code !== l.account && a.code.startsWith(l.account))!.code})`);
      const dv = new Decimal(l.debit || 0);
      const cv = new Decimal(l.credit || 0);
      if (dv.lt(0) || cv.lt(0) || (dv.gt(0) && cv.gt(0)) || (dv.isZero() && cv.isZero())) throw bad(`Linha da conta ${l.account}: indique o débito ou o crédito`);
      d = d.plus(dv);
      c = c.plus(cv);
    }
    if (!d.eq(c)) throw bad(`O lançamento não está equilibrado: débito ${d.toFixed(2)} ≠ crédito ${c.toFixed(2)}`);
  }

  async createEntry(ctx: CompanyContext, user: AuthUser, dto: EntryDto) {
    await this.validate(ctx.companyId, dto);
    const journal = dto.journal ?? 'OPD';
    return this.db.transaction(async (tx) => {
      const [{ m }] = (
        await tx.execute(
          sql`select coalesce(max(number), 0)::int m from journal_entries where company_id = ${ctx.companyId} and journal = ${journal} and extract(year from date) = ${Number(dto.date.slice(0, 4))}`,
        )
      ).rows as any[];
      const [e] = await tx
        .insert(journalEntries)
        .values({ companyId: ctx.companyId, journal, number: m + 1, date: dto.date, description: dto.description.trim(), createdBy: user.id })
        .returning();
      await tx
        .insert(journalLines)
        .values(
          dto.lines.map((l) => ({
            entryId: e.id,
            account: l.account,
            debit: new Decimal(l.debit || 0).toFixed(2),
            credit: new Decimal(l.credit || 0).toFixed(2),
            description: l.description ?? '',
            costCenterId: l.costCenterId || null,
          })),
        );
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'journal_entry', entityId: e.id }, tx);
      return e;
    });
  }

  async updateEntry(ctx: CompanyContext, user: AuthUser, id: string, dto: EntryDto) {
    await this.validate(ctx.companyId, dto);
    const [e] = await this.db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, ctx.companyId), eq(journalEntries.id, id)));
    if (!e) throw notFound('Lançamento');
    await this.db.transaction(async (tx) => {
      await tx.update(journalEntries).set({ date: dto.date, description: dto.description.trim() }).where(eq(journalEntries.id, id));
      await tx.delete(journalLines).where(eq(journalLines.entryId, id));
      await tx
        .insert(journalLines)
        .values(
          dto.lines.map((l) => ({
            entryId: id,
            account: l.account,
            debit: new Decimal(l.debit || 0).toFixed(2),
            credit: new Decimal(l.credit || 0).toFixed(2),
            description: l.description ?? '',
            costCenterId: l.costCenterId || null,
          })),
        );
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'journal_entry', entityId: id }, tx);
    });
    return { ok: true };
  }

  async removeEntry(ctx: CompanyContext, user: AuthUser, id: string) {
    const [e] = await this.db
      .delete(journalEntries)
      .where(and(eq(journalEntries.companyId, ctx.companyId), eq(journalEntries.id, id)))
      .returning();
    if (!e) throw notFound('Lançamento');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'journal_entry', entityId: id });
    return { ok: true };
  }
}

const today = () => todayIso();
const yStart = (d: string) => `${d.slice(0, 4)}-01-01`;

@Controller('finance/accounting')
export class AccountingController {
  constructor(
    private readonly svc: AccountingService,
    private readonly ledger: LedgerService,
  ) {}
  @Get('chart') chart(@Company() c: CompanyContext) {
    return this.ledger.chart(c.companyId);
  }
  @Roles('MANAGER') @Post('chart') saveAccount(@Company() c: CompanyContext, @Body() dto: AccountDto) {
    return this.svc.saveAccount(c, dto);
  }
  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.ledger.settings(c.companyId);
  }
  @Roles('MANAGER') @Put('settings') saveSettings(@Company() c: CompanyContext, @Body() dto: SettingsDto) {
    return this.svc.saveSettings(c, dto);
  }
  @Get('categories') categories(@Company() c: CompanyContext) {
    return this.svc.categories(c.companyId);
  }
  @Get('trial-balance') trial(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = to || today();
    return this.svc.trialBalance(c.companyId, from || yStart(t), t);
  }
  @Get('balance-sheet') bs(@Company() c: CompanyContext, @Query('at') at?: string) {
    return this.svc.balanceSheetReport(c.companyId, at || today());
  }
  @Get('income-statement') is(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('monthly') monthly?: string) {
    const t = to || today();
    return this.svc.incomeStatementReport(c.companyId, from || yStart(t), t, monthly === '1');
  }
  @Get('journals') journals(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('journal') journal?: string, @Query('q') q?: string) {
    const t = to || today();
    return this.svc.journals(c.companyId, from || `${t.slice(0, 7)}-01`, t, journal || undefined, q || undefined);
  }
  @Get('entry-lines') entryLines(@Company() c: CompanyContext, @Query('src') src: string, @Query('id', ParseUUIDPipe) id: string) {
    return this.svc.entryLines(c.companyId, src, id, '1900-01-01', '2999-12-31');
  }
  @Get('ledger/:account') accountLedger(@Company() c: CompanyContext, @Param('account') account: string, @Query('from') from?: string, @Query('to') to?: string) {
    const t = to || today();
    return this.svc.accountLedger(c.companyId, account, from || yStart(t), t);
  }
  @Get('entries') entries(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.listEntries(c.companyId, Number(year) || Number(today().slice(0, 4)));
  }
  @Roles('MANAGER') @Post('entries') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: EntryDto) {
    return this.svc.createEntry(c, u, dto);
  }
  @Roles('MANAGER') @Put('entries/:id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EntryDto) {
    return this.svc.updateEntry(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('entries/:id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeEntry(c, u, id);
  }
}
