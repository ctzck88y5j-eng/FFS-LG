import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, ilike, inArray, lte, or } from 'drizzle-orm';
import { trainingMark } from '../sales/pdf.service';
import PDFDocument from 'pdfkit';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, likePattern, s2, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { absences, commissionStatements, companies, employees, hrContracts, hrSalaryChanges, hrSettings, irsBrackets, payrollRuns, payslips } from '../../database/schema';
import { parseCsv, parseNumber } from '../master-data/import';
import { isValidTaxId } from '../sales/fiscal/nif';
import { TreasuryService } from '../treasury/treasury.service';
import { isSalesRole, syncSalesperson } from './sales-staff';
import { COMMISSION_LABEL, commissionAdjustments } from './commissions';
import { ABSENCE_TYPES, type Adjustment, computePayslip, eachDay, isBusinessDay, nationalHolidays, type PayslipItem } from './payroll-calc';
import { software } from '../../common/software';

export type EmployeeInput = Partial<Omit<typeof employees.$inferInsert, 'id' | 'companyId' | 'createdAt' | 'updatedAt'>> & { name: string; hireDate: string };

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthName = (m: number) => MONTHS[m - 1] ?? String(m);

/** Valores por omissão dos limites de isenção do subsídio de refeição — confirmar o valor em vigor. */
const DEFAULT_SETTINGS = { mealExemptCash: '6.00', mealExemptCard: '10.20', holidaySubsidyMonth: 6, christmasSubsidyMonth: 11, extraHolidays: [] as string[] };

export interface SimulationInput {
  year: number;
  month: number;
  employeeId?: string | null;
  overrides?: {
    baseSalary?: string;
    mealAllowanceDaily?: string;
    mealAllowanceType?: string;
    irsTable?: string;
    irsDependents?: number;
    irsFixedRate?: string | null;
    socialSecurityRate?: string;
    employerSocialSecurityRate?: string;
    subsidyMode?: string;
    hireDate?: string;
  };
  useRecordedAbsences?: boolean;
  /** Dias de ausência a simular por tipo (ex.: { FALTA_INJUSTIFICADA: 2 }) */
  absenceDays?: Record<string, number>;
  adjustments?: Array<{ description?: string; amount: string; irs?: boolean; ss?: boolean }>;
  /** Líquido pretendido: calcula o vencimento base necessário */
  targetNet?: string | null;
}

@Injectable()
export class HrService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly treasury: TreasuryService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── colaboradores ─────────────

  listEmployees(companyId: string, q?: string, includeInactive = false) {
    const conds = [eq(employees.companyId, companyId)];
    if (!includeInactive) conds.push(eq(employees.active, true));
    if (q) {
      const p = likePattern(q);
      conds.push(or(ilike(employees.name, p), ilike(employees.number, p), ilike(employees.taxId, p))!);
    }
    return this.db
      .select()
      .from(employees)
      .where(and(...conds))
      .orderBy(asc(employees.number))
      .limit(5000);
  }

  async getEmployee(companyId: string, id: string, tx: Tx = this.db) {
    const [e] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.id, id)));
    if (!e) throw notFound('Colaborador');
    return e;
  }

  private normalizeEmployee(dto: EmployeeInput) {
    const taxId = (dto.taxId ?? '').replace(/\s+/g, '');
    if (taxId && !isValidTaxId(taxId)) throw bad('NIF inválido');
    const niss = (dto.socialSecurityNumber ?? '').replace(/\s+/g, '');
    if (niss && !/^\d{11}$/.test(niss)) throw bad('NISS inválido (11 dígitos)');
    if (dto.terminationDate && dto.terminationDate < dto.hireDate) throw bad('A data de cessação é anterior à admissão');
    return {
      ...dto,
      isSalesperson: isSalesRole(dto.jobTitle),
      salesCode: (dto.salesCode ?? '').trim().toUpperCase(),
      commissionPlanId: dto.commissionPlanId || null,
      taxId,
      socialSecurityNumber: niss,
      iban: (dto.iban ?? '').replace(/\s+/g, '').toUpperCase(),
      irsFixedRate: dto.irsFixedRate || null,
      ...(dto.allowances !== undefined
        ? {
            allowances: (dto.allowances ?? [])
              .filter((a) => a && Number(a.amount) > 0)
              .map((a) => ({
                code: a.code,
                amount: new Decimal(a.amount).toFixed(2),
                ...(a.code === 'DIUT' ? { quantity: Math.max(1, Number(a.quantity ?? 1)) } : {}),
                ...(a.code === 'IHT' ? { modality: a.modality || 'SEM_LIMITES' } : {}),
                ...(a.code === 'OUTRO' ? { description: (a.description ?? '').trim() || 'Outro subsídio', irs: a.irs !== false, ss: a.ss !== false } : {}),
                ...(a.code === 'ASSID' ? { lostOnUnjustified: a.lostOnUnjustified !== false } : {}),
              })),
          }
        : {}),
    };
  }

  async saveEmployee(ctx: CompanyContext, user: AuthUser, id: string | null, dto: EmployeeInput) {
    const values = this.normalizeEmployee(dto);
    if (id) {
      const before = await this.getEmployee(ctx.companyId, id);
      return this.db.transaction(async (tx) => {
        const [e] = await tx
          .update(employees)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(employees.id, id))
          .returning();
        await syncSalesperson(tx, e);
        // histórico de remunerações
        if (values.baseSalary !== undefined && !new Decimal(before.baseSalary).eq(e.baseSalary))
          await tx.insert(hrSalaryChanges).values({
            companyId: ctx.companyId,
            employeeId: id,
            date: todayIso(),
            oldSalary: before.baseSalary,
            newSalary: e.baseSalary,
            reason: 'REVISAO',
            notes: 'Alterado na ficha do colaborador',
            createdBy: user.id,
          });
        await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'employee', entityId: id }, tx);
        return e;
      });
    }
    let number = values.number;
    if (!number) {
      const rows = await this.db.select({ n: employees.number }).from(employees).where(eq(employees.companyId, ctx.companyId));
      number = String(rows.reduce((m, r) => Math.max(m, Number(r.n) || 0), 0) + 1);
    }
    return this.db.transaction(async (tx) => {
      const [e] = await tx
        .insert(employees)
        .values({ ...values, number, companyId: ctx.companyId })
        .returning();
      await syncSalesperson(tx, e);
      // admissão: contrato e remuneração inicial
      await tx.insert(hrContracts).values({
        companyId: ctx.companyId,
        employeeId: e.id,
        kind: e.contractType,
        startDate: e.hireDate,
        endDate: e.contractEndDate,
        trialDays: e.contractType === 'SEM_TERMO' ? 90 : 30,
        jobTitle: e.jobTitle,
        department: e.department,
        baseSalary: e.baseSalary,
        weeklyHours: e.weeklyHours,
        reason: 'Admissão',
      });
      await tx
        .insert(hrSalaryChanges)
        .values({ companyId: ctx.companyId, employeeId: e.id, date: e.hireDate, oldSalary: '0', newSalary: e.baseSalary, reason: 'ADMISSAO', createdBy: user.id });
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'employee', entityId: e.id }, tx);
      return e;
    });
  }

  // ───────────── ausências e férias ─────────────

  listAbsences(companyId: string, f: { employeeId?: string; from?: string; to?: string }) {
    const conds = [eq(absences.companyId, companyId)];
    if (f.employeeId) conds.push(eq(absences.employeeId, f.employeeId));
    if (f.from) conds.push(gte(absences.endDate, f.from));
    if (f.to) conds.push(lte(absences.startDate, f.to));
    return this.db
      .select({ absence: absences, employeeName: employees.name, employeeNumber: employees.number })
      .from(absences)
      .innerJoin(employees, eq(employees.id, absences.employeeId))
      .where(and(...conds))
      .orderBy(desc(absences.startDate))
      .limit(5000)
      .then((rows) => rows.map((r) => ({ ...r.absence, employeeName: r.employeeName, employeeNumber: r.employeeNumber })));
  }

  async createAbsence(companyId: string, dto: { employeeId: string; type: string; startDate: string; endDate: string; notes?: string }) {
    if (!(dto.type in ABSENCE_TYPES)) throw bad('Tipo de ausência inválido');
    if (dto.endDate < dto.startDate) throw bad('A data de fim é anterior ao início');
    await this.getEmployee(companyId, dto.employeeId);
    await this.assertMonthsOpen(companyId, dto.startDate, dto.endDate);
    const overlap = await this.db
      .select({ id: absences.id })
      .from(absences)
      .where(and(eq(absences.employeeId, dto.employeeId), lte(absences.startDate, dto.endDate), gte(absences.endDate, dto.startDate)));
    if (overlap.length) throw bad('Já existe uma ausência registada neste período');
    const [a] = await this.db
      .insert(absences)
      .values({ ...dto, companyId, notes: dto.notes ?? '' })
      .returning();
    return a;
  }

  async deleteAbsence(companyId: string, id: string) {
    const [a] = await this.db
      .select()
      .from(absences)
      .where(and(eq(absences.companyId, companyId), eq(absences.id, id)));
    if (!a) throw notFound('Ausência');
    await this.assertMonthsOpen(companyId, a.startDate, a.endDate);
    await this.db.delete(absences).where(eq(absences.id, id));
    return { ok: true };
  }

  /** Não permite alterar ausências de meses já fechados. */
  private async assertMonthsOpen(companyId: string, from: string, to: string) {
    const closed = await this.db
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, companyId), inArray(payrollRuns.status, ['CLOSED', 'PAID'])));
    for (const r of closed) {
      const key = `${r.year}-${String(r.month).padStart(2, '0')}`;
      if (from.slice(0, 7) <= key && to.slice(0, 7) >= key) throw bad(`O processamento de ${monthName(r.month)} ${r.year} está fechado`);
    }
  }

  /** Mapa de férias do ano: direito, gozados (dias úteis) e saldo por colaborador. */
  async vacationMap(companyId: string, year: number) {
    const settings = await this.getSettings(companyId);
    const holidays = new Set([...nationalHolidays(year), ...(settings.extraHolidays as string[])]);
    const emps = await this.listEmployees(companyId);
    const abs = await this.listAbsences(companyId, { from: `${year}-01-01`, to: `${year}-12-31` });
    return emps.map((e) => {
      const used = abs
        .filter((a) => a.employeeId === e.id && a.type === 'FERIAS')
        .flatMap((a) => eachDay(a.startDate < `${year}-01-01` ? `${year}-01-01` : a.startDate, a.endDate > `${year}-12-31` ? `${year}-12-31` : a.endDate))
        .filter((d) => isBusinessDay(d, holidays)).length;
      const absent = abs.filter((a) => a.employeeId === e.id && a.type !== 'FERIAS').length;
      return { employeeId: e.id, number: e.number, name: e.name, entitled: e.vacationDays, used, balance: e.vacationDays - used, otherAbsences: absent };
    });
  }

  // ───────────── parâmetros e tabelas de IRS ─────────────

  async getSettings(companyId: string, tx: Tx = this.db) {
    const [s] = await tx.select().from(hrSettings).where(eq(hrSettings.companyId, companyId));
    return s ?? { companyId, ...DEFAULT_SETTINGS, updatedAt: null };
  }

  async saveSettings(
    companyId: string,
    dto: { mealExemptCash?: string; mealExemptCard?: string; holidaySubsidyMonth?: number; christmasSubsidyMonth?: number; extraHolidays?: string[] },
  ) {
    const values = { ...DEFAULT_SETTINGS, ...(await this.getSettings(companyId)), ...dto, companyId, updatedAt: new Date() };
    const [s] = await this.db.insert(hrSettings).values(values).onConflictDoUpdate({ target: hrSettings.companyId, set: values }).returning();
    return s;
  }

  async irsTables(companyId: string, year: number) {
    const rows = await this.db
      .select()
      .from(irsBrackets)
      .where(and(eq(irsBrackets.companyId, companyId), eq(irsBrackets.year, year)))
      .orderBy(irsBrackets.table);
    const byTable = new Map<string, typeof rows>();
    rows.forEach((r) => byTable.set(r.table, [...(byTable.get(r.table) ?? []), r]));
    return [...byTable.entries()].map(([table, brackets]) => ({
      table,
      brackets: brackets.sort((a, b) => (a.upTo == null ? 1 : b.upTo == null ? -1 : dec(a.upTo).cmp(dec(b.upTo)))),
    }));
  }

  /**
   * Importa tabelas de retenção (CSV): tabela; ate (limite do escalão, vazio no último); taxa; parcela; dependente.
   * Substitui as tabelas do ano que constem do ficheiro.
   */
  async importIrs(companyId: string, year: number, csv: string) {
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('O ficheiro não tem linhas');
    const pick = (r: Record<string, string>, ...k: string[]) => k.map((x) => r[x]).find((v) => v != null && v !== '') ?? '';
    const values = rows.map((r, i) => {
      const table = pick(r, 'tabela', 'table').toUpperCase();
      const rate = pick(r, 'taxa', 'taxamarginal', 'rate');
      if (!table || rate === '') throw bad(`Linha ${i + 2}: indique a tabela e a taxa`);
      const upTo = pick(r, 'ate', 'limite', 'remuneracaoate', 'upto');
      return {
        companyId,
        year,
        table,
        upTo: upTo ? s2(parseNumber(upTo)) : null,
        rate: new Decimal(parseNumber(rate.replace('%', ''))).toFixed(3),
        deduction: s2(parseNumber(pick(r, 'parcela', 'parcelaabater', 'deduction') || '0')),
        dependentDeduction: s2(parseNumber(pick(r, 'dependente', 'parceladependente', 'parcelaadicionalpordependente', 'dependentdeduction') || '0')),
      };
    });
    const tables = [...new Set(values.map((v) => v.table))];
    await this.db.transaction(async (tx) => {
      await tx.delete(irsBrackets).where(and(eq(irsBrackets.companyId, companyId), eq(irsBrackets.year, year), inArray(irsBrackets.table, tables)));
      await tx.insert(irsBrackets).values(values);
    });
    return { imported: values.length, tables };
  }

  async deleteIrsTable(companyId: string, year: number, table: string) {
    await this.db.delete(irsBrackets).where(and(eq(irsBrackets.companyId, companyId), eq(irsBrackets.year, year), eq(irsBrackets.table, table)));
    return { ok: true };
  }

  // ───────────── processamento salarial ─────────────

  listRuns(companyId: string) {
    return this.db.select().from(payrollRuns).where(eq(payrollRuns.companyId, companyId)).orderBy(desc(payrollRuns.year), desc(payrollRuns.month));
  }

  async getRun(companyId: string, id: string, tx: Tx = this.db) {
    const [r] = await tx
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, companyId), eq(payrollRuns.id, id)));
    if (!r) throw notFound('Processamento');
    const slips = await tx
      .select({ slip: payslips, number: employees.number, iban: employees.iban, taxId: employees.taxId })
      .from(payslips)
      .innerJoin(employees, eq(employees.id, payslips.employeeId))
      .where(eq(payslips.runId, id))
      .orderBy(employees.number);
    return { ...r, payslips: slips.map((s) => ({ ...s.slip, employeeNumber: s.number, iban: s.iban, taxId: s.taxId })) };
  }

  private async calcSlip(tx: Tx, companyId: string, run: { year: number; month: number }, e: typeof employees.$inferSelect, adjustments: Adjustment[]) {
    const settings = await this.getSettings(companyId, tx);
    const brackets = await tx
      .select()
      .from(irsBrackets)
      .where(and(eq(irsBrackets.companyId, companyId), eq(irsBrackets.year, run.year), eq(irsBrackets.table, e.irsTable)));
    const from = `${run.year}-${String(run.month).padStart(2, '0')}-01`;
    const to = `${run.year}-${String(run.month).padStart(2, '0')}-31`;
    const abs = await tx
      .select()
      .from(absences)
      .where(and(eq(absences.employeeId, e.id), lte(absences.startDate, to), gte(absences.endDate, from)));
    return computePayslip({
      year: run.year,
      month: run.month,
      employee: e,
      absences: abs,
      settings: { ...settings, extraHolidays: settings.extraHolidays as string[] },
      brackets,
      adjustments,
    });
  }

  private async refreshTotals(tx: Tx, runId: string) {
    const slips = await tx.select().from(payslips).where(eq(payslips.runId, runId));
    const sum = (k: 'grossTotal' | 'irs' | 'ss' | 'net' | 'employerSs') => s2(slips.reduce((s, p) => s.plus(p[k]), new Decimal(0)));
    await tx
      .update(payrollRuns)
      .set({ grossTotal: sum('grossTotal'), irsTotal: sum('irs'), ssTotal: sum('ss'), netTotal: sum('net'), employerSsTotal: sum('employerSs') })
      .where(eq(payrollRuns.id, runId));
  }

  private slipValues(runId: string, e: typeof employees.$inferSelect, r: NonNullable<ReturnType<typeof computePayslip>>, adjustments: Adjustment[]) {
    return { runId, employeeId: e.id, employeeName: e.name, adjustments, ...r };
  }

  /** Cria (ou recalcula) o processamento do mês para todos os colaboradores com contrato no mês. */
  async createRun(ctx: CompanyContext, user: AuthUser, year: number, month: number) {
    if (month < 1 || month > 12) throw bad('Mês inválido');
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(payrollRuns)
        .where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.year, year), eq(payrollRuns.month, month)));
      if (existing) throw bad(`Já existe o processamento de ${monthName(month)} ${year}`);
      const [run] = await tx.insert(payrollRuns).values({ companyId: ctx.companyId, year, month, createdBy: user.id }).returning();
      await this.fill(tx, ctx.companyId, run, new Map());
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'payroll', entityId: run.id, data: { year, month } }, tx);
      return this.getRun(ctx.companyId, run.id, tx);
    });
  }

  private async fill(tx: Tx, companyId: string, run: typeof payrollRuns.$inferSelect, keepAdjustments: Map<string, Adjustment[]>) {
    const emps = await tx.select().from(employees).where(eq(employees.companyId, companyId));
    // comissões de vendas fechadas e ainda não pagas (até ao mês do processamento)
    const commissions = await commissionAdjustments(tx, companyId, run.id, run.year, run.month);
    for (const e of emps) {
      const com = commissions.get(e.id);
      const adj = [...(keepAdjustments.get(e.id) ?? []).filter((a) => !String(a.description ?? '').startsWith(COMMISSION_LABEL)), ...(com?.items ?? [])];
      // colaborador sem vencimento (ex.: vendedor só à comissão, ou só registado para vendas) e sem nada a receber
      if (dec(e.baseSalary).isZero() && !adj.length) continue;
      const r = await this.calcSlip(tx, companyId, run, e, adj);
      if (!r) continue;
      if (!e.active && !e.terminationDate) continue;
      await tx.insert(payslips).values(this.slipValues(run.id, e, r, adj));
      if (com) await tx.update(commissionStatements).set({ payrollRunId: run.id }).where(inArray(commissionStatements.id, com.ids));
    }
    await this.refreshTotals(tx, run.id);
  }

  async recalcRun(ctx: CompanyContext, id: string) {
    return this.db.transaction(async (tx) => {
      const run = await this.getRun(ctx.companyId, id, tx);
      if (run.status !== 'DRAFT') throw bad('Só é possível recalcular processamentos em rascunho');
      const keep = new Map(run.payslips.map((p) => [p.employeeId, p.adjustments as Adjustment[]]));
      await tx.delete(payslips).where(eq(payslips.runId, id));
      await this.fill(tx, ctx.companyId, run, keep);
      return this.getRun(ctx.companyId, id, tx);
    });
  }

  async setAdjustments(ctx: CompanyContext, runId: string, payslipId: string, adjustments: Adjustment[]) {
    return this.db.transaction(async (tx) => {
      const run = await this.getRun(ctx.companyId, runId, tx);
      if (run.status !== 'DRAFT') throw bad('Processamento fechado');
      const slip = run.payslips.find((p) => p.id === payslipId);
      if (!slip) throw notFound('Recibo');
      const e = await this.getEmployee(ctx.companyId, slip.employeeId, tx);
      const r = await this.calcSlip(tx, ctx.companyId, run, e, adjustments);
      if (!r) throw bad('Colaborador sem contrato neste mês');
      await tx
        .update(payslips)
        .set(this.slipValues(runId, e, r, adjustments))
        .where(eq(payslips.id, payslipId));
      await this.refreshTotals(tx, runId);
      return this.getRun(ctx.companyId, runId, tx);
    });
  }

  async setStatus(ctx: CompanyContext, user: AuthUser, id: string, action: 'close' | 'reopen' | 'pay' | 'unpay', opts: { accountId?: string | null; paymentDate?: string } = {}) {
    return this.db.transaction(async (tx) => {
      const run = await this.getRun(ctx.companyId, id, tx);
      const label = `Vencimentos ${monthName(run.month)} ${run.year}`;
      if (action === 'close') {
        if (run.status !== 'DRAFT') throw bad('O processamento não está em rascunho');
        if (!run.payslips.length) throw bad('Processamento sem recibos');
        await tx.update(payrollRuns).set({ status: 'CLOSED' }).where(eq(payrollRuns.id, id));
      } else if (action === 'reopen') {
        if (run.status !== 'CLOSED') throw bad('Só processamentos fechados (não pagos) podem ser reabertos');
        await tx.update(payrollRuns).set({ status: 'DRAFT' }).where(eq(payrollRuns.id, id));
      } else if (action === 'pay') {
        if (run.status !== 'CLOSED') throw bad('Feche o processamento antes de o pagar');
        const date = opts.paymentDate || todayIso();
        const m = await this.treasury.record(tx, {
          companyId: ctx.companyId,
          accountId: opts.accountId,
          paymentMethod: 'TB',
          date,
          amount: dec(run.netTotal).neg(),
          description: label,
          originType: 'PAYROLL',
          originId: id,
          category: 'Salários',
          userId: user.id,
        });
        await tx
          .update(payrollRuns)
          .set({ status: 'PAID', paymentDate: date, accountId: m?.accountId ?? null })
          .where(eq(payrollRuns.id, id));
        await tx.update(commissionStatements).set({ status: 'PAID' }).where(eq(commissionStatements.payrollRunId, id));
      } else {
        if (run.status !== 'PAID') throw bad('O processamento não está pago');
        await this.treasury.reverse(tx, ctx.companyId, 'PAYROLL', id, user.id);
        await tx.update(payrollRuns).set({ status: 'CLOSED', paymentDate: null }).where(eq(payrollRuns.id, id));
        await tx.update(commissionStatements).set({ status: 'CLOSED' }).where(eq(commissionStatements.payrollRunId, id));
      }
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: action.toUpperCase(), entity: 'payroll', entityId: id }, tx);
      return this.getRun(ctx.companyId, id, tx);
    });
  }

  async deleteRun(ctx: CompanyContext, id: string) {
    const run = await this.getRun(ctx.companyId, id);
    if (run.status !== 'DRAFT') throw bad('Só processamentos em rascunho podem ser apagados');
    await this.db.delete(payrollRuns).where(eq(payrollRuns.id, id));
    return { ok: true };
  }

  /** Ficheiro de transferências (CSV) para o homebanking: nome; IBAN; valor; referência. */
  // ───────────── simulador salarial ─────────────

  /**
   * Simula um recibo sem gravar nada: a partir de um colaborador (com alterações) ou de valores livres.
   * Com targetNet, procura o vencimento base que dá esse líquido. Devolve também a projeção anual.
   */
  async simulate(companyId: string, dto: SimulationInput) {
    const year = dto.year;
    const month = dto.month;
    if (month < 1 || month > 12) throw bad('Mês inválido');
    const settingsRow = await this.getSettings(companyId);
    const settings = { ...settingsRow, extraHolidays: (settingsRow.extraHolidays as string[]) ?? [] };
    const emp = dto.employeeId ? await this.getEmployee(companyId, dto.employeeId) : null;
    const o = dto.overrides ?? {};
    const pick = <T>(v: T | undefined | null, fallback: T) => (v === undefined || v === null || (v as unknown) === '' ? fallback : v);
    const employee = {
      baseSalary: pick(o.baseSalary, emp?.baseSalary ?? '0'),
      mealAllowanceDaily: pick(o.mealAllowanceDaily, emp?.mealAllowanceDaily ?? '0'),
      mealAllowanceType: pick(o.mealAllowanceType, emp?.mealAllowanceType ?? 'CARD'),
      irsTable: pick(o.irsTable, emp?.irsTable ?? 'I'),
      irsDependents: pick(o.irsDependents, emp?.irsDependents ?? 0),
      irsFixedRate: o.irsFixedRate !== undefined ? o.irsFixedRate || null : (emp?.irsFixedRate ?? null),
      socialSecurityRate: pick(o.socialSecurityRate, emp?.socialSecurityRate ?? '11'),
      employerSocialSecurityRate: pick(o.employerSocialSecurityRate, emp?.employerSocialSecurityRate ?? '23.75'),
      subsidyMode: pick(o.subsidyMode, emp?.subsidyMode ?? 'FULL'),
      hireDate: pick(o.hireDate, emp?.hireDate ?? `${year - 1}-01-01`),
      terminationDate: emp?.terminationDate ?? null,
      weeklyHours: emp?.weeklyHours ?? '40',
      allowances: emp?.allowances ?? [],
    };
    const brackets = await this.db
      .select()
      .from(irsBrackets)
      .where(and(eq(irsBrackets.companyId, companyId), eq(irsBrackets.year, year), eq(irsBrackets.table, String(employee.irsTable))));

    // ausências: registadas (opcional) + dias simulados, colocados a partir do dia 1
    const range = { from: `${year}-${String(month).padStart(2, '0')}-01`, to: `${year}-${String(month).padStart(2, '0')}-31` };
    const absList: Array<{ type: string; startDate: string; endDate: string }> = [];
    if (emp && dto.useRecordedAbsences !== false) {
      absList.push(
        ...(await this.db
          .select()
          .from(absences)
          .where(and(eq(absences.employeeId, emp.id), lte(absences.startDate, range.to), gte(absences.endDate, range.from)))),
      );
    }
    const holidays = new Set([...nationalHolidays(year), ...settings.extraHolidays]);
    const used = new Set<string>();
    for (const a of absList) for (const d of eachDay(a.startDate, a.endDate)) used.add(d);
    const monthDays = eachDay(range.from, new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
    for (const [type, n] of Object.entries(dto.absenceDays ?? {})) {
      if (!ABSENCE_TYPES[type as keyof typeof ABSENCE_TYPES]) throw bad(`Tipo de ausência inválido: ${type}`);
      let left = Math.max(0, Math.floor(Number(n) || 0));
      const businessOnly = type !== 'BAIXA' && type !== 'LICENCA_PARENTAL';
      for (const d of monthDays) {
        if (!left) break;
        if (used.has(d) || (businessOnly && !isBusinessDay(d, holidays))) continue;
        used.add(d);
        absList.push({ type, startDate: d, endDate: d });
        left--;
      }
    }
    const adjustments: Adjustment[] = (dto.adjustments ?? []).map((a) => ({ description: a.description || 'Ajuste', amount: a.amount, irs: a.irs ?? true, ss: a.ss ?? true }));
    const calc = (base: Decimal.Value, m = month, abs = absList, adj = adjustments) =>
      computePayslip({
        year,
        month: m,
        employee: { ...employee, baseSalary: base, irsDependents: Number(employee.irsDependents) },
        absences: abs,
        settings,
        brackets,
        adjustments: adj,
      });

    // procura do vencimento base para um líquido pretendido
    let base = new Decimal(employee.baseSalary);
    let solved: string | null = null;
    if (dto.targetNet) {
      const target = new Decimal(dto.targetNet);
      if (target.lte(0)) throw bad('Líquido pretendido inválido');
      let lo = new Decimal(0);
      let hi = target.mul(3).plus(1000);
      for (let i = 0; i < 60 && hi.minus(lo).gt(0.005); i++) {
        const mid = lo.plus(hi).div(2);
        const r = calc(mid);
        if (r && new Decimal(r.net).lt(target)) lo = mid;
        else hi = mid;
      }
      base = hi.toDecimalPlaces(2, Decimal.ROUND_UP);
      solved = base.toFixed(2);
    }
    const result = calc(base);
    if (!result) throw bad('O colaborador não tem contrato no mês indicado');

    // projeção anual (sem ausências nem ajustes)
    const months = Array.from({ length: 12 }, (_, i) => i + 1).map((m) => ({ month: m, r: calc(base, m, [], []) }));
    const sum = (k: 'grossTotal' | 'irs' | 'ss' | 'net' | 'employerSs') => s2(months.reduce((t, x) => t.plus(x.r ? x.r[k] : 0), new Decimal(0)));
    const annual = {
      grossTotal: sum('grossTotal'),
      irs: sum('irs'),
      ss: sum('ss'),
      net: sum('net'),
      employerSs: sum('employerSs'),
      companyCost: s2(new Decimal(sum('grossTotal')).plus(sum('employerSs'))),
      months: months.map((x) => ({ month: x.month, gross: x.r?.grossTotal ?? '0.00', net: x.r?.net ?? '0.00', irs: x.r?.irs ?? '0.00' })),
    };
    return {
      employee: { ...employee, baseSalary: base.toFixed(2), name: emp?.name ?? null },
      solvedBaseSalary: solved,
      hasIrsTable: brackets.length > 0,
      absences: absList,
      result,
      companyCost: s2(new Decimal(result.grossTotal).plus(result.employerSs)),
      annual,
    };
  }

  async transfersCsv(companyId: string, id: string) {
    const run = await this.getRun(companyId, id);
    const missing = run.payslips.filter((p) => dec(p.net).gt(0) && !p.iban);
    const lines = ['Nome;IBAN;Valor;Referencia'];
    for (const p of run.payslips) {
      if (dec(p.net).lte(0)) continue;
      lines.push([p.employeeName.replace(/;/g, ','), p.iban, dec(p.net).toFixed(2).replace('.', ','), `VENC ${String(run.month).padStart(2, '0')}/${run.year}`].join(';'));
    }
    return {
      filename: `transferencias_${run.year}_${String(run.month).padStart(2, '0')}.csv`,
      content: '﻿' + lines.join('\r\n') + '\r\n',
      missing: missing.map((p) => p.employeeName),
    };
  }

  /** Resumo para as declarações mensais (Segurança Social e DMR da AT). */
  async declarations(companyId: string, id: string) {
    const run = await this.getRun(companyId, id);
    return {
      period: `${run.year}-${String(run.month).padStart(2, '0')}`,
      socialSecurity: {
        remunerations: s2(run.payslips.reduce((s, p) => s.plus(p.ssBase), new Decimal(0))),
        employee: run.ssTotal,
        employer: run.employerSsTotal,
        total: s2(dec(run.ssTotal).plus(run.employerSsTotal)),
        workers: run.payslips.map((p) => ({ name: p.employeeName, niss: '', base: p.ssBase, employee: p.ss, employer: p.employerSs })),
      },
      tax: {
        income: s2(run.payslips.reduce((s, p) => s.plus(p.irsBase), new Decimal(0))),
        withholding: run.irsTotal,
        workers: run.payslips.map((p) => ({ name: p.employeeName, taxId: p.taxId, income: p.irsBase, withholding: p.irs, socialSecurity: p.ss })),
      },
    };
  }

  // ───────────── recibo de vencimento em PDF ─────────────

  async payslipPdf(companyId: string, runId: string, payslipId?: string): Promise<Buffer> {
    const run = await this.getRun(companyId, runId);
    const [company] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    const list = payslipId ? run.payslips.filter((p) => p.id === payslipId) : run.payslips;
    if (!list.length) throw notFound('Recibo');
    const empRows = await this.db
      .select()
      .from(employees)
      .where(
        inArray(
          employees.id,
          list.map((p) => p.employeeId),
        ),
      );
    const empMap = new Map(empRows.map((e) => [e.id, e]));
    const eur = (v: Decimal.Value) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(new Decimal(v).toNumber()) + ' €';
    const DARK = '#2f3a1a';
    const PRIMARY = '#5f6f2a';
    const GREY = '#5c6670';
    const LIGHT = '#eef1e4';

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Producer: software().name, Title: `Recibos ${run.month}/${run.year}` } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      list.forEach((p, idx) => {
        if (idx > 0) doc.addPage();
        if (company.isSandbox) trainingMark(doc);
        const e = empMap.get(p.employeeId)!;
        doc.fillColor(DARK).font('Helvetica-Bold').fontSize(14).text(company.name, 40, 40, { width: 300 });
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(GREY)
          .text([company.address, [company.postalCode, company.city].filter(Boolean).join(' '), `NIF ${company.taxId}`].filter(Boolean).join('\n'), 40, doc.y + 3, { width: 300 });
        doc.fillColor(PRIMARY).font('Helvetica-Bold').fontSize(14).text('Recibo de vencimento', 330, 40, { width: 225, align: 'right' });
        doc
          .fillColor(DARK)
          .fontSize(11)
          .text(`${monthName(run.month)} ${run.year}`, 330, doc.y + 2, { width: 225, align: 'right' });

        doc.roundedRect(40, 110, 515, 62, 4).fill(LIGHT);
        const cell = (k: string, v: string, x: number, y: number, w: number) => {
          doc.fillColor(GREY).font('Helvetica').fontSize(7.5).text(k.toUpperCase(), x, y, { width: w });
          doc
            .fillColor('#222')
            .font('Helvetica-Bold')
            .fontSize(9)
            .text(v || '—', x, y + 10, { width: w });
        };
        cell('Colaborador', `${e.number} · ${e.name}`, 50, 118, 250);
        cell('Categoria', e.jobTitle, 310, 118, 120);
        cell('Admissão', e.hireDate.split('-').reverse().join('-'), 440, 118, 110);
        cell('NIF', e.taxId, 50, 146, 120);
        cell('NISS', e.socialSecurityNumber, 180, 146, 120);
        cell('IRS', e.irsFixedRate ? `Taxa fixa ${e.irsFixedRate} %` : `Tabela ${e.irsTable} · ${e.irsDependents} dep.`, 310, 146, 120);
        cell('Vencimento base', eur(e.baseSalary), 440, 146, 110);

        let y = 190;
        doc.rect(40, y, 515, 18).fill(DARK);
        doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8);
        doc
          .text('Descrição', 46, y + 5, { width: 250 })
          .text('Qtd.', 300, y + 5, { width: 50, align: 'right' })
          .text('Abonos', 360, y + 5, { width: 90, align: 'right' })
          .text('Descontos', 460, y + 5, { width: 90, align: 'right' });
        y += 24;
        for (const it of p.items as PayslipItem[]) {
          if (it.kind === 'INFO' && it.code !== 'FERIAS' && it.code !== 'SREF_TRIB') continue;
          doc
            .fillColor(it.kind === 'INFO' ? GREY : '#222')
            .font('Helvetica')
            .fontSize(9);
          doc.text(it.description, 46, y, { width: 250 });
          if (it.quantity) doc.text(it.quantity, 300, y, { width: 50, align: 'right' });
          if (it.kind === 'EARNING') doc.text(eur(it.amount), 360, y, { width: 90, align: 'right' });
          if (it.kind === 'DEDUCTION') doc.text(eur(it.amount), 460, y, { width: 90, align: 'right' });
          if (it.kind === 'INFO' && it.code === 'SREF_TRIB') doc.text(`(${eur(it.amount)})`, 360, y, { width: 90, align: 'right' });
          y += 15;
        }
        doc
          .moveTo(40, y + 2)
          .lineTo(555, y + 2)
          .strokeColor('#d8dde6')
          .stroke();
        y += 10;
        const deductions = dec(p.irs).plus(p.ss).plus(p.otherDeductions);
        doc
          .font('Helvetica-Bold')
          .fillColor('#222')
          .fontSize(9)
          .text('Totais', 46, y)
          .text(eur(p.grossTotal), 360, y, { width: 90, align: 'right' })
          .text(eur(deductions), 460, y, { width: 90, align: 'right' });
        y += 24;
        doc.rect(355, y - 4, 200, 22).fill(PRIMARY);
        doc
          .fillColor('#fff')
          .fontSize(11)
          .text('Líquido a receber', 362, y + 1)
          .text(eur(p.net), 420, y + 1, { width: 128, align: 'right' });
        y += 34;
        doc.fillColor(GREY).font('Helvetica').fontSize(8);
        doc.text(`Dias úteis trabalhados: ${p.workedDays}   ·   Base de incidência TSU: ${eur(p.ssBase)}   ·   Rendimento sujeito a IRS: ${eur(p.irsBase)}`, 40, y, { width: 515 });
        doc.text(
          `Pagamento por transferência para ${e.iban || 'IBAN não indicado'}${run.paymentDate ? ` em ${run.paymentDate.split('-').reverse().join('-')}` : ''}.`,
          40,
          doc.y + 3,
          { width: 515 },
        );
        doc.text('Seguro de acidentes de trabalho: consulte a apólice da empresa.', 40, doc.y + 3, { width: 515 });
        doc.text('Recebi a quantia acima indicada.  Assinatura: ______________________________', 40, 760, { width: 515 });
      });
      doc.end();
    });
  }
}
