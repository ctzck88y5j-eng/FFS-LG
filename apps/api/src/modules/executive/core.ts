import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { execSettings } from '../../database/schema';

export type Row = Record<string, any>;
export const num = (v: unknown) => Number(v ?? 0) || 0;
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
export const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
export const todayIso = () => new Date().toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
export const addMonths = (d: string, n: number) => {
  const [y, m] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
};
export const ym = (d: string) => d.slice(0, 7);
export const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const mlabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`;
export const monthEnd = (k: string) => addDays(addMonths(`${k}-01`, 1), -1);
export const growth = (a: number, b: number) => (b ? r1(((a - b) / Math.abs(b)) * 100) : null);

/** Parâmetros por omissão (editáveis em Executive › Governance › Parâmetros) */
export const DEFAULT_EXEC_SETTINGS = {
  /** Custo do capital próprio (%) — taxa sem risco + prémio de risco de mercado × beta + prémio de dimensão */
  costOfEquity: 11,
  /** Custo da dívida antes de impostos (%) — se vazio usa juros / dívida média */
  costOfDebt: 5,
  /** Taxa de imposto efetiva para o WACC e NOPAT (IRC + derrama) */
  taxRate: 22.5,
  /** Crescimento na perpetuidade para a avaliação por fluxos de caixa descontados (%) */
  terminalGrowth: 2,
  /** Múltiplo EV/EBITDA de referência do setor para a avaliação por múltiplos */
  evEbitdaMultiple: 6,
  /** Parte do resultado distribuída aos sócios (%), para a taxa de crescimento sustentável */
  payoutPct: 30,
  /** Remuneração de aplicações de tesouraria (%), para o custo de oportunidade */
  depositRate: 2,
  /** Horizonte da projeção (anos) */
  projectionYears: 5,
  /** Crescimento anual das vendas na projeção (%); vazio = CAGR histórico */
  projectionGrowth: 4,
  /** Fatores de emissão (kg CO2e por unidade) — confirmar com a APA / DEFRA / fornecedor de energia */
  emission: { electricityKwh: 0.15, gasolineL: 2.31, dieselL: 2.68, naturalGasKwh: 0.2, lpgKg: 2.94, flightKm: 0.15 },
  /** Valores de referência do setor (medianas indicativas; substituir pelos Quadros do Setor do Banco de Portugal) */
  benchmarks: {
    grossMarginPct: 25,
    ebitdaPct: 6,
    netMarginPct: 2.5,
    roe: 9,
    roa: 4,
    currentRatio: 1.4,
    equityRatio: 35,
    netDebtToEbitda: 2.5,
    dso: 60,
    dpo: 55,
    dio: 45,
    staffCostPct: 12,
    revenuePerEmployee: 180000,
  },
  /** Limites para os alertas críticos */
  alerts: { netDebtToEbitda: 3.5, currentRatio: 1, overduePct: 20, customerConcentrationPct: 40, cashMonths: 1 },
};
export type ExecSettings = typeof DEFAULT_EXEC_SETTINGS;

@Injectable()
export class ExecCore {
  constructor(
    @InjectDb() readonly db: Database,
    readonly audit: AuditService,
  ) {}

  rows<T = any>(q: SQL, tx: Tx = this.db): Promise<T[]> {
    return tx.execute(q).then((r) => r.rows as T[]);
  }

  log(ctx: CompanyContext, user: AuthUser, action: string, entity: string, entityId: string, data?: Record<string, unknown>) {
    return this.audit.log({ companyId: ctx.companyId, userId: user.id, action, entity: `exec.${entity}`, entityId, data });
  }

  async settings(companyId: string): Promise<ExecSettings> {
    const [s] = await this.db.select().from(execSettings).where(eq(execSettings.companyId, companyId));
    const d = (s?.data ?? {}) as Partial<ExecSettings>;
    return {
      ...DEFAULT_EXEC_SETTINGS,
      ...d,
      emission: { ...DEFAULT_EXEC_SETTINGS.emission, ...(d.emission ?? {}) },
      benchmarks: { ...DEFAULT_EXEC_SETTINGS.benchmarks, ...(d.benchmarks ?? {}) },
      alerts: { ...DEFAULT_EXEC_SETTINGS.alerts, ...(d.alerts ?? {}) },
    };
  }

  /** Registos de uma área (dados JSON com o id) */
  async records(companyId: string, entity: string): Promise<Row[]> {
    const rows = await this.rows<Row>(
      sql`select id, number, data, file_name, created_at from exec_records where company_id = ${companyId} and entity = ${entity} order by created_at`,
    );
    return rows.map((r) => ({ ...(r.data ?? {}), id: r.id, number: r.number, fileName: r.file_name, createdAt: r.created_at }));
  }

  async companyName(companyId: string) {
    const [c] = await this.rows<Row>(sql`select name, tax_id from companies where id = ${companyId}`);
    return { name: String(c?.name ?? ''), taxId: String(c?.tax_id ?? '') };
  }
}
