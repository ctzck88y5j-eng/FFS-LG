/**
 * Contador das leituras automáticas de faturas e guias (Claude), por empresa-cliente.
 * Cada leitura fica registada com os tokens gastos e o custo estimado na API; no fim do mês
 * o administrador da plataforma vê quantas leituras debitar a cada empresa (preço por leitura,
 * com leituras incluídas). As leituras feitas na empresa de testes contam na empresa principal.
 * Só as leituras bem-sucedidas são debitadas; a leitura do código QR da AT não conta.
 */
import Decimal from 'decimal.js';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.module';
import { aiUsage, companies, platformSettings } from '../../database/schema';

/** Preço da API por milhão de tokens (USD): entrada, saída */
const API_PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20],
  'claude-opus-4-8': [5, 25],
  'claude-opus-5': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};

export interface AiCall {
  companyId: string;
  userId?: string;
  kind: 'invoice' | 'transport' | 'partner_action';
  mediaType: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export function apiCostUsd(model: string, inputTokens: number, outputTokens: number) {
  const key = Object.keys(API_PRICES).find((k) => model === k || model.startsWith(k + '-'));
  const [pi, po] = API_PRICES[key ?? 'claude-opus-5-5'];
  return new Decimal(inputTokens).mul(pi).plus(new Decimal(outputTokens).mul(po)).div(1_000_000).toFixed(6);
}

/** Empresa a debitar: a principal, se esta for uma empresa de testes */
async function billingCompany(db: Database, companyId: string) {
  const [c] = await db.select({ of: companies.sandboxOfId }).from(companies).where(eq(companies.id, companyId));
  return c?.of ?? companyId;
}

export async function recordAiUsage(db: Database, c: AiCall & { ok: boolean; error?: string; reference?: string }) {
  await db.insert(aiUsage).values({
    companyId: c.companyId,
    billingCompanyId: await billingCompany(db, c.companyId),
    userId: c.userId ?? null,
    kind: c.kind,
    mediaType: c.mediaType.slice(0, 40),
    model: (c.model ?? '').slice(0, 60),
    ok: c.ok,
    error: (c.error ?? '').slice(0, 200),
    inputTokens: c.inputTokens ?? 0,
    outputTokens: c.outputTokens ?? 0,
    costUsd: apiCostUsd(c.model ?? '', c.inputTokens ?? 0, c.outputTokens ?? 0),
    reference: (c.reference ?? '').slice(0, 100),
  });
}

/** Mês corrente em Portugal (AAAA-MM) */
export function currentMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
}

/** Valor a debitar: leituras acima das incluídas × preço */
export function billable(reads: number, included: number, price: string) {
  const n = Math.max(0, reads - included);
  return { billable: n, amount: new Decimal(price).mul(n).toFixed(2) };
}

/** Condições da empresa: as próprias, ou as da plataforma */
export async function aiTerms(db: Database, billingId: string) {
  const [p] = await db.select({ price: platformSettings.aiPricePerRead, included: platformSettings.aiIncludedReads }).from(platformSettings);
  const [c] = await db
    .select({ price: companies.aiPricePerRead, included: companies.aiIncludedReads, limit: companies.aiMonthlyLimit })
    .from(companies)
    .where(eq(companies.id, billingId));
  return {
    price: new Decimal(c?.price ?? p?.price ?? '0.20').toFixed(4),
    included: c?.included ?? p?.included ?? 0,
    limit: c?.limit ?? 0,
    custom: c?.price != null || c?.included != null,
  };
}

/** Leituras do mês de uma empresa (com a empresa de testes) e as condições aplicáveis */
export async function aiMonthUsage(db: Database, companyId: string, month = currentMonth()) {
  const billingId = await billingCompany(db, companyId);
  const terms = await aiTerms(db, billingId);
  const r = await db.execute(sql`
    select count(*) filter (where ok)::int as reads, count(*) filter (where not ok)::int as failed
    from ai_usage where billing_company_id = ${billingId}
      and to_char(created_at at time zone 'Europe/Lisbon', 'YYYY-MM') = ${month}`);
  const row = r.rows[0] as { reads: number; failed: number };
  return { month, billingCompanyId: billingId, reads: row.reads, failed: row.failed, ...terms, ...billable(row.reads, terms.included, terms.price) };
}
