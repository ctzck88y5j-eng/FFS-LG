import { Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { fiscalObligations } from '../../database/schema';
import { incomeStatement, ircEstimate } from './calc';
import { LedgerService, r2 } from './ledger';

const n = (v: unknown) => Number(v) || 0;
const pad = (v: number) => String(v).padStart(2, '0');
/** Dia d do mês m (1–12, pode passar de 12) do ano y */
const dayOf = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, dim))}`;
};

export class ObligationDto {
  @IsString() @Length(1, 40) key: string;
  @IsString() @Length(1, 10) period: string;
  @IsBoolean() done: boolean;
  @IsOptional() @IsString() note?: string;
}

type Obligation = {
  key: string;
  period: string;
  periodLabel: string;
  name: string;
  /** DECL declarativa, PAY pagamento, BOTH as duas */
  kind: 'DECL' | 'PAY' | 'BOTH';
  tax: string;
  due: string;
  amount?: number | null;
  note?: string;
};

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/**
 * Fiscalidade: IVA, IRC, retenções na fonte, impostos a pagar e calendário fiscal.
 * Prazos gerais em vigor (confirmar sempre com o contabilista certificado: podem ser prorrogados por despacho).
 */
@Injectable()
export class TaxService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ledger: LedgerService,
  ) {}

  /** IVA liquidado e dedutível por mês (a partir da contabilidade) */
  private async vatByMonth(companyId: string, year: number) {
    const L = await this.ledger.ledgerSql(companyId, { from: `${year}-01-01`, to: `${year}-12-31` });
    const rows = await this.ledger.rows(sql`select extract(month from dt)::int m, acc, sum(debit) d, sum(credit) c from ${L} l where acc in ('2432', '2433') group by 1, 2`);
    return Array.from({ length: 12 }, (_, i) => {
      const out = rows.filter((r: any) => r.m === i + 1 && r.acc === '2433').reduce((a: number, r: any) => a + n(r.c) - n(r.d), 0);
      const inp = rows.filter((r: any) => r.m === i + 1 && r.acc === '2432').reduce((a: number, r: any) => a + n(r.d) - n(r.c), 0);
      return { output: r2(out), input: r2(inp) };
    });
  }

  /** Retenções e contribuições por mês (processamentos salariais fechados) */
  private async payrollByMonth(companyId: string, year: number) {
    const rows = await this.ledger.rows(sql`select month m, sum(irs_total) irs, sum(ss_total) ss, sum(employer_ss_total) er, sum(gross_total) gross from payroll_runs
      where company_id = ${companyId} and year = ${year} and status in ('CLOSED', 'PAID') group by 1`);
    return Array.from({ length: 12 }, (_, i) => {
      const r: any = rows.find((x: any) => x.m === i + 1);
      return { irs: r2(n(r?.irs)), ss: r2(n(r?.ss)), employerSs: r2(n(r?.er)), gross: r2(n(r?.gross)) };
    });
  }

  async vat(companyId: string, year: number) {
    const s = await this.ledger.settings(companyId);
    const months = await this.vatByMonth(companyId, year);
    const quarterly = s.vatPeriod === 'QUARTERLY';
    const done = await this.doneMap(companyId);
    const periods = (quarterly ? [1, 2, 3, 4] : Array.from({ length: 12 }, (_, i) => i + 1)).map((p) => {
      const ms = quarterly ? [p * 3 - 2, p * 3 - 1, p * 3] : [p];
      const output = r2(ms.reduce((a, m) => a + months[m - 1].output, 0));
      const input = r2(ms.reduce((a, m) => a + months[m - 1].input, 0));
      const last = ms[ms.length - 1];
      const period = quarterly ? `${year}T${p}` : `${year}-${pad(p)}`;
      return {
        period,
        label: quarterly ? `${p}.º trimestre ${year}` : `${MONTHS[p - 1]} ${year}`,
        output,
        input,
        balance: r2(output - input),
        declarationDue: dayOf(year, last + 2, 20),
        paymentDue: dayOf(year, last + 2, 25),
        declared: done.has(`IVA_D|${period}`),
        paid: done.has(`IVA_P|${period}`),
      };
    });
    return {
      year,
      vatPeriod: s.vatPeriod,
      periods,
      months,
      totals: { output: r2(periods.reduce((a, p) => a + p.output, 0)), input: r2(periods.reduce((a, p) => a + p.input, 0)) },
    };
  }

  /** Pagamentos por conta de IRC: 80% (volume de negócios ≤ 500 000 €) ou 95% do IRC do ano anterior, em 3 prestações */
  private async ppc(companyId: string, year: number, lastYearIrc: number) {
    const [{ v }] = await this.ledger.rows(sql`select coalesce(sum(case when document_type = 'NC' then -net_total else net_total end), 0) v from documents
      where company_id = ${companyId} and status <> 'A' and document_type in ('FT','FS','FR','ND','NC') and extract(year from date) = ${year - 1}`);
    const pct = n(v) <= 500000 ? 80 : 95;
    const total = r2((lastYearIrc * pct) / 100);
    const each = r2(total / 3);
    return {
      pct,
      turnover: r2(n(v)),
      total,
      installments: [dayOf(year, 7, 31), dayOf(year, 9, 30), dayOf(year, 12, 15)].map((due, i) => ({ n: i + 1, due, amount: i === 2 ? r2(total - 2 * each) : each })),
    };
  }

  async irc(companyId: string, year: number) {
    const s = await this.ledger.settings(companyId);
    const today = todayIso();
    const to = `${year}-12-31` < today ? `${year}-12-31` : today;
    const ytd = incomeStatement(await this.ledger.balances(companyId, { from: `${year}-01-01`, to }), s);
    const elapsed = to >= `${year}-12-31` ? 12 : Number(to.slice(5, 7)) - 1 + Number(to.slice(8, 10)) / 31;
    const projectedRai = elapsed > 0 ? r2((ytd.rai / elapsed) * 12) : 0;
    const est = ircEstimate(projectedRai, s);
    const ppc = await this.ppc(companyId, year, n(s.lastYearIrc));
    return {
      year,
      settings: { isSme: s.isSme, ircRate: n(s.ircRate), smeRate: n(s.smeRate), smeLimit: n(s.smeLimit), derramaPct: n(s.derramaPct), lastYearIrc: n(s.lastYearIrc) },
      ytd: { to, rai: ytd.rai, estimate: ytd.taxDetail },
      projection: { rai: projectedRai, ...est, effectivePct: projectedRai > 0 ? r2((est.total / projectedRai) * 100) : 0 },
      ppc,
      /** A pagar (ou a receber) na declaração Modelo 22 do ano seguinte */
      settlement: r2(est.total - ppc.total),
      modelo22Due: dayOf(year + 1, 5, 31),
    };
  }

  async withholdings(companyId: string, year: number) {
    const months = await this.payrollByMonth(companyId, year);
    const done = await this.doneMap(companyId);
    return {
      year,
      months: months.map((m, i) => ({
        month: i + 1,
        label: MONTHS[i],
        ...m,
        ssTotal: r2(m.ss + m.employerSs),
        due: dayOf(year, i + 2, 20),
        irsPaid: done.has(`RET|${year}-${pad(i + 1)}`),
        ssPaid: done.has(`SS|${year}-${pad(i + 1)}`),
      })),
      totals: {
        irs: r2(months.reduce((a, m) => a + m.irs, 0)),
        ss: r2(months.reduce((a, m) => a + m.ss + m.employerSs, 0)),
        gross: r2(months.reduce((a, m) => a + m.gross, 0)),
      },
    };
  }

  private async doneMap(companyId: string) {
    const rows = await this.db.select().from(fiscalObligations).where(eq(fiscalObligations.companyId, companyId));
    return new Map(rows.map((r) => [`${r.key}|${r.period}`, r]));
  }

  /** Calendário fiscal do ano (obrigações com prazo nesse ano) */
  async calendar(companyId: string, year: number) {
    const today = todayIso();
    const out: Obligation[] = [];
    // valores: ano anterior (para prazos em janeiro/fevereiro) e ano corrente — consultas independentes em paralelo
    const [s, done, [{ staff }], vatPrev, vatCur, payPrev, payCur] = await Promise.all([
      this.ledger.settings(companyId),
      this.doneMap(companyId),
      this.ledger.rows(sql`select count(*)::int staff from employees where company_id = ${companyId} and active`),
      this.vatByMonth(companyId, year - 1),
      this.vatByMonth(companyId, year),
      this.payrollByMonth(companyId, year - 1),
      this.payrollByMonth(companyId, year),
    ]);
    const vat = { [year - 1]: vatPrev, [year]: vatCur };
    const pay = { [year - 1]: payPrev, [year]: payCur };
    for (const [py, pm] of Array.from({ length: 13 }, (_, i) => (i === 0 ? [year - 1, 12] : [year, i]))) {
      const period = `${py}-${pad(pm)}`;
      const label = `${MONTHS[pm - 1]} ${py}`;
      out.push({ key: 'SAFT', period, periodLabel: label, name: 'Comunicação das faturas à AT (SAF-T de faturação)', kind: 'DECL', tax: 'IVA', due: dayOf(py, pm + 1, 5) });
      if (staff > 0) {
        const p = pay[py][pm - 1];
        out.push({ key: 'DMR', period, periodLabel: label, name: 'Declaração Mensal de Remunerações (AT)', kind: 'DECL', tax: 'IRS', due: dayOf(py, pm + 1, 10) });
        out.push({ key: 'DRSS', period, periodLabel: label, name: 'Declaração de remunerações à Segurança Social', kind: 'DECL', tax: 'SS', due: dayOf(py, pm + 1, 10) });
        out.push({ key: 'RET', period, periodLabel: label, name: 'Entrega das retenções na fonte de IRS', kind: 'PAY', tax: 'IRS', due: dayOf(py, pm + 1, 20), amount: p.irs });
        out.push({
          key: 'SS',
          period,
          periodLabel: label,
          name: 'Pagamento das contribuições à Segurança Social',
          kind: 'PAY',
          tax: 'SS',
          due: dayOf(py, pm + 1, 20),
          amount: r2(p.ss + p.employerSs),
        });
      }
    }
    // IVA: períodos cujo prazo cai neste ano (até dois meses depois do fim do período)
    const quarterly = s.vatPeriod === 'QUARTERLY';
    const vatPeriods: Array<[number, number[]]> = [];
    for (const y of [year - 1, year]) {
      if (quarterly) for (let q = 1; q <= 4; q++) vatPeriods.push([y, [q * 3 - 2, q * 3 - 1, q * 3]]);
      else for (let m = 1; m <= 12; m++) vatPeriods.push([y, [m]]);
    }
    for (const [y, ms] of vatPeriods) {
      const last = ms[ms.length - 1];
      const due = dayOf(y, last + 2, 20);
      if (due.slice(0, 4) !== String(year)) continue;
      const period = quarterly ? `${y}T${last / 3}` : `${y}-${pad(last)}`;
      const label = quarterly ? `${last / 3}.º trimestre ${y}` : `${MONTHS[last - 1]} ${y}`;
      const bal = r2(ms.reduce((a, m) => a + vat[y][m - 1].output - vat[y][m - 1].input, 0));
      out.push({
        key: 'IVA_D',
        period,
        periodLabel: label,
        name: `Declaração periódica de IVA (${quarterly ? 'trimestral' : 'mensal'})`,
        kind: 'DECL',
        tax: 'IVA',
        due,
        amount: bal,
      });
      out.push({
        key: 'IVA_P',
        period,
        periodLabel: label,
        name: 'Pagamento do IVA',
        kind: 'PAY',
        tax: 'IVA',
        due: dayOf(y, last + 2, 25),
        amount: bal > 0 ? bal : 0,
        note: bal < 0 ? 'Crédito de IVA a reportar ou a reembolsar' : undefined,
      });
    }
    const prev = String(year - 1);
    out.push({ key: 'INV', period: prev, periodLabel: `31/12/${prev}`, name: 'Comunicação do inventário à AT', kind: 'DECL', tax: 'Inventário', due: dayOf(year, 1, 31) });
    out.push({ key: 'M10', period: prev, periodLabel: prev, name: 'Modelo 10 (rendimentos e retenções não declarados na DMR)', kind: 'DECL', tax: 'IRS', due: dayOf(year, 2, 28) });
    const irc = await this.irc(companyId, year - 1);
    out.push({
      key: 'M22',
      period: prev,
      periodLabel: prev,
      name: 'Modelo 22 — declaração e autoliquidação do IRC',
      kind: 'BOTH',
      tax: 'IRC',
      due: dayOf(year, 5, 31),
      amount: irc.settlement > 0 ? irc.settlement : 0,
    });
    out.push({ key: 'IES', period: prev, periodLabel: prev, name: 'IES — Informação Empresarial Simplificada', kind: 'DECL', tax: 'IRC', due: dayOf(year, 7, 15) });
    const ppc = await this.ppc(companyId, year, n(s.lastYearIrc));
    for (const i of ppc.installments)
      out.push({
        key: `PPC${i.n}`,
        period: String(year),
        periodLabel: String(year),
        name: `${i.n}.º pagamento por conta de IRC`,
        kind: 'PAY',
        tax: 'IRC',
        due: i.due,
        amount: i.amount,
      });
    return out
      .filter((o) => o.due.slice(0, 4) === String(year))
      .map((o) => {
        const d = done.get(`${o.key}|${o.period}`);
        return {
          ...o,
          done: !!d,
          doneAt: d?.doneAt ?? null,
          doneNote: d?.note ?? '',
          overdue: !d && o.due < today,
          soon: !d && o.due >= today && o.due <= new Date(Date.parse(today) + 15 * 86400000).toISOString().slice(0, 10),
        };
      })
      .sort((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
  }

  /** Impostos a pagar: pagamentos em atraso e dos próximos 90 dias */
  async payable(companyId: string) {
    const today = todayIso();
    const y = Number(today.slice(0, 4));
    const lim = new Date(Date.parse(today) + 90 * 86400000).toISOString().slice(0, 10);
    const years = Number(lim.slice(0, 4)) > y ? [y - 1, y, y + 1] : [y - 1, y];
    const all = (await Promise.all(years.map((yy) => this.calendar(companyId, yy)))).flat();
    const items = all.filter((o) => o.kind !== 'DECL' && !o.done && (o.amount ?? 0) > 0 && o.due <= lim && o.due >= `${y - 1}-07-01`);
    const total = r2(items.reduce((a, o) => a + (o.amount ?? 0), 0));
    const overdue = r2(items.filter((o) => o.overdue).reduce((a, o) => a + (o.amount ?? 0), 0));
    const byTax = ['IVA', 'IRS', 'SS', 'IRC'].map((t) => ({ tax: t, amount: r2(items.filter((o) => o.tax === t).reduce((a, o) => a + (o.amount ?? 0), 0)) }));
    return { total, overdue, byTax, items };
  }

  async setObligation(ctx: CompanyContext, user: AuthUser, dto: ObligationDto) {
    if (dto.done)
      await this.db
        .insert(fiscalObligations)
        .values({ companyId: ctx.companyId, key: dto.key, period: dto.period, note: dto.note ?? '', userId: user.id })
        .onConflictDoUpdate({
          target: [fiscalObligations.companyId, fiscalObligations.key, fiscalObligations.period],
          set: { note: dto.note ?? '', doneAt: new Date(), userId: user.id },
        });
    else
      await this.db
        .delete(fiscalObligations)
        .where(and(eq(fiscalObligations.companyId, ctx.companyId), eq(fiscalObligations.key, dto.key), eq(fiscalObligations.period, dto.period)));
    return { ok: true };
  }
}

const yr = (y?: string) => Number(y) || Number(todayIso().slice(0, 4));

@Controller('finance/tax')
export class TaxController {
  constructor(private readonly svc: TaxService) {}
  @Get('vat') vat(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.vat(c.companyId, yr(year));
  }
  @Get('irc') irc(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.irc(c.companyId, yr(year));
  }
  @Get('withholdings') withholdings(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.withholdings(c.companyId, yr(year));
  }
  @Get('payable') payable(@Company() c: CompanyContext) {
    return this.svc.payable(c.companyId);
  }
  @Get('calendar') calendar(@Company() c: CompanyContext, @Query('year') year?: string) {
    return this.svc.calendar(c.companyId, yr(year));
  }
  @Roles('MANAGER') @Post('obligations') set(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ObligationDto) {
    return this.svc.setObligation(c, u, dto);
  }
}
