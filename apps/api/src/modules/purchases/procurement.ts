import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumberString,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import Decimal from 'decimal.js';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, s2, s6, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import {
  purchaseContracts,
  purchaseDocuments,
  purchaseIssues,
  purchaseRfqLines,
  purchaseRfqQuoteLines,
  purchaseRfqQuotes,
  purchaseRfqs,
  purchaseSettings,
  supplierEvaluations,
  supplierProducts,
  suppliers,
  type SupplierConditions,
} from '../../database/schema';
import { checkInvoices } from './invoice-check';
import { createIssue } from './issues';
import { DEFAULT_AUTOMATIONS, DEFAULT_POLICIES, loadPurchaseSettings, PURCHASE_DOC_TYPES, userApprovalLimit } from './purchase-settings';
import { PurchasesService } from './purchases.service';

type Row = Record<string, any>;
const n = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const pct = (a: number, b: number) => (b ? r2((a / b) * 100) : null);
const change = (a: number, b: number) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);
const eurTxt = (v: number) => `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Compras líquidas (faturas, faturas-recibo e notas de débito menos notas de crédito) */
const PURCH = `d.status <> 'A' and d.document_type in ('VFT','VNC')`;
const SIGN = `(case when d.document_type = 'VNC' then -1 else 1 end)`;
/** Valor pendente de uma linha de encomenda */
const PENDING_VALUE = `greatest(l.quantity - l.received_qty, 0) * l.unit_cost * (100 - l.discount_pct) / 100`;

// ─────────────────────────── DTOs ───────────────────────────

class SettingsDto {
  @IsOptional() @IsObject() policies?: Record<string, unknown>;
  @IsOptional() @IsObject() automations?: Record<string, unknown>;
  @IsOptional() @IsObject() types?: Record<string, { enabled?: boolean; requireFile?: boolean }>;
  @IsOptional() @IsArray() approvalLimits?: Array<{ userId: string; limit: string }>;
}

class CatalogDto {
  @IsUUID() supplierId: string;
  @IsUUID() productId: string;
  @IsOptional() @IsString() @MaxLength(60) supplierCode?: string;
  @IsNumberString() listPrice: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() minQty?: string;
  @IsOptional() @IsNumberString() packQty?: string;
  @IsOptional() @IsInt() @Min(0) leadTimeDays?: number | null;
  @IsOptional() @IsDateString() validFrom?: string | null;
  @IsOptional() @IsDateString() validTo?: string | null;
  @IsOptional() @IsBoolean() preferred?: boolean;
}

class ConditionsDto {
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number;
  @IsOptional() @IsInt() @Min(0) leadTimeDays?: number;
  @IsOptional() @IsObject() conditions?: SupplierConditions;
}

class EvaluationDto {
  @IsUUID() supplierId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsInt() @Min(1) @Max(5) quality: number;
  @IsInt() @Min(1) @Max(5) service: number;
  @IsInt() @Min(1) @Max(5) price: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

class RfqLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsString() @MaxLength(10) unit?: string;
}
class RfqDto {
  @IsString() @MaxLength(200) title: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() deadline?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => RfqLineDto) lines: RfqLineDto[];
  @IsArray() @IsUUID('all', { each: true }) supplierIds: string[];
}
class QuoteLineDto {
  @IsUUID() rfqLineId: string;
  @IsNumberString() unitCost: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsBoolean() available?: boolean;
}
class QuoteDto {
  @IsIn(['INVITED', 'RECEIVED', 'DECLINED']) status: string;
  @IsOptional() @IsDateString() receivedDate?: string | null;
  @IsOptional() @IsInt() @Min(0) leadTimeDays?: number | null;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number | null;
  @IsOptional() @IsDateString() validUntil?: string | null;
  @IsOptional() @IsNumberString() shippingCost?: string;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => QuoteLineDto) lines: QuoteLineDto[];
}
class AwardDto {
  @IsUUID() supplierId: string;
  @IsOptional() @IsBoolean() createOrder?: boolean;
}
class StatusDto {
  @IsIn(['OPEN', 'CLOSED', 'CANCELLED']) status: string;
}

class TierDto {
  @IsNumberString() from: string;
  @IsNumberString() pct: string;
}
class ContractDto {
  @IsUUID() supplierId: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsString() @MaxLength(200) title: string;
  @IsIn(['CONTRACT', 'AGREEMENT', 'RAPPEL']) kind: string;
  @IsDateString() startDate: string;
  @IsOptional() @IsDateString() endDate?: string | null;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number | null;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() minValue?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TierDto) rappelTiers?: TierDto[];
  @IsOptional() @IsUUID() familyId?: string | null;
  @IsOptional() @IsUUID() brandId?: string | null;
  @IsOptional() @IsNumberString() rebateReceived?: string;
  @IsOptional() @IsBoolean() autoRenew?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() notes?: string;
}

class StageDto {
  @IsIn(['', 'SENT', 'CONFIRMED', 'SHIPPED']) stage: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() expectedDate?: string;
  @IsOptional() @IsString() @MaxLength(100) tracking?: string;
}
class ApproveDto {
  @IsIn(['A', 'R']) decision: 'A' | 'R';
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

class IssueDto {
  @IsIn(['NC', 'CLAIM']) kind: string;
  @IsUUID() supplierId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsUUID() issueId?: string | null;
  @IsString() @MaxLength(40) reason: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsNumberString() value?: string;
}
class IssueUpdateDto {
  @IsIn(['OPEN', 'PROGRESS', 'RESOLVED', 'REJECTED']) status: string;
  @IsOptional() @IsIn(['', 'CREDIT', 'REPLACE', 'RETURN', 'DISCOUNT', 'NONE']) resolutionType?: string;
  @IsOptional() @IsString() @MaxLength(2000) resolution?: string;
  @IsOptional() @IsUUID() creditDocumentId?: string | null;
  @IsOptional() @IsNumberString() value?: string;
}
class CheckDto {
  @IsOptional() @IsString() @MaxLength(200) note?: string;
  @IsOptional() @IsBoolean() undo?: boolean;
}

export const ISSUE_REASONS = {
  NC: ['Partida', 'Em falta', 'A mais', 'Recusada', 'Fora de validade', 'Artigo errado', 'Embalagem danificada', 'Qualidade', 'Outro'],
  CLAIM: ['Mercadoria danificada', 'Atraso na entrega', 'Erro de faturação', 'Preço errado', 'Qualidade', 'Falta de mercadoria', 'Outro'],
};

// ─────────────────────────── serviço ───────────────────────────

@Injectable()
export class ProcurementService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly purchases: PurchasesService,
    private readonly audit: AuditService,
  ) {}

  private async rows(q: ReturnType<typeof sql>, tx: Tx = this.db): Promise<Row[]> {
    return ((await tx.execute(q)) as any).rows;
  }

  // ───── configurações ─────

  async settings(companyId: string) {
    const s = await loadPurchaseSettings(this.db, companyId);
    const users = await this.rows(
      sql`select u.id, u.name, u.email, cu.role from company_users cu join users u on u.id = cu.user_id where cu.company_id = ${companyId} and u.active order by u.name`,
    );
    const counts = await this.rows(
      sql`select coalesce(nullif(subtype, ''), document_type) code, count(*)::int n, max(date) last from purchase_documents where company_id = ${companyId} group by 1`,
    );
    return {
      ...s,
      defaults: { policies: DEFAULT_POLICIES, automations: DEFAULT_AUTOMATIONS },
      docTypes: PURCHASE_DOC_TYPES.map((t) => ({
        ...t,
        ...s.types[t.code],
        count: counts.find((c) => c.code === t.code)?.n ?? 0,
        last: counts.find((c) => c.code === t.code)?.last ?? null,
      })),
      users: users.map((u) => ({
        ...u,
        limit: s.approvalLimits.find((l) => l.userId === u.id)?.limit ?? null,
        effective: userApprovalLimit(s, u.id, u.role) === Infinity ? null : userApprovalLimit(s, u.id, u.role),
      })),
    };
  }

  async saveSettings(ctx: CompanyContext, user: AuthUser, dto: SettingsDto) {
    const cur = await loadPurchaseSettings(this.db, ctx.companyId);
    const pick = <T extends object>(base: T, v?: Record<string, unknown>) => Object.fromEntries(Object.keys(base).map((k) => [k, v && k in v ? v[k] : (base as any)[k]])) as T;
    const policies = pick(cur.policies, dto.policies);
    for (const k of ['approvalThreshold', 'priceTolerancePct', 'qtyTolerancePct', 'priceIncreaseAlertPct'] as const)
      if (!(Number(policies[k]) >= 0)) throw bad('Valor inválido nas políticas de compra');
    const limits = (dto.approvalLimits ?? cur.approvalLimits)
      .filter((l) => l?.userId && l.limit !== '' && l.limit != null)
      .map((l) => {
        if (!(Number(l.limit) >= 0)) throw bad('Limite de autorização inválido');
        return { userId: String(l.userId), limit: String(l.limit) };
      });
    const values = {
      policies,
      automations: pick(cur.automations, dto.automations),
      types: Object.fromEntries(
        PURCHASE_DOC_TYPES.map((t) => [
          t.code,
          { enabled: dto.types?.[t.code]?.enabled ?? cur.types[t.code].enabled, requireFile: dto.types?.[t.code]?.requireFile ?? cur.types[t.code].requireFile },
        ]),
      ),
      approvalLimits: limits,
    };
    if (!values.types.ECF.enabled || !values.types.VFT.enabled) throw bad('A encomenda e a fatura de fornecedor não podem ser desativadas');
    await this.db
      .insert(purchaseSettings)
      .values({ companyId: ctx.companyId, ...values })
      .onConflictDoUpdate({ target: purchaseSettings.companyId, set: { ...values, updatedAt: new Date() } });
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'purchase_settings', entityId: ctx.companyId, data: values });
    return this.settings(ctx.companyId);
  }

  // ───── dashboard ─────

  async dashboard(companyId: string, role: string) {
    const today = todayIso();
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7));
    const mStart = today.slice(0, 8) + '01';
    const yStart = `${y}-01-01`;
    const pyToday = `${y - 1}${today.slice(4)}`;
    const pmStart = `${y - 1}${mStart.slice(4)}`;
    const s = await loadPurchaseSettings(this.db, companyId);
    const pol = s.policies;
    const c = companyId;

    const [totals, monthly, orders, misc, payables, top, perf, priceUp, contracts, rfqs] = await Promise.all([
      this.rows(sql`select
          coalesce(sum(case when d.date between ${mStart} and ${today} then ${sql.raw(SIGN)} * d.net_total end), 0) m,
          coalesce(sum(case when d.date between ${pmStart} and ${pyToday} then ${sql.raw(SIGN)} * d.net_total end), 0) pm,
          coalesce(sum(case when d.date between ${yStart} and ${today} then ${sql.raw(SIGN)} * d.net_total end), 0) ytd,
          coalesce(sum(case when d.date between ${`${y - 1}-01-01`} and ${pyToday} then ${sql.raw(SIGN)} * d.net_total end), 0) pytd,
          coalesce(sum(case when d.date between ${yStart} and ${today} and d.document_type = 'VFT' then d.discount_total end), 0) disc,
          count(distinct case when d.date between ${yStart} and ${today} then d.supplier_id end)::int suppliers,
          count(case when d.date between ${yStart} and ${today} and d.document_type = 'VFT' then 1 end)::int invoices
        from purchase_documents d where d.company_id = ${c} and ${sql.raw(PURCH)} and d.date >= ${`${y - 1}-01-01`}`),
      this.rows(sql`select extract(year from d.date)::int y, extract(month from d.date)::int m, sum(${sql.raw(SIGN)} * d.net_total)::float8 v
        from purchase_documents d where d.company_id = ${c} and ${sql.raw(PURCH)} and d.date >= ${`${y - 1}-01-01`} group by 1, 2`),
      this.rows(sql`select d.id, d.full_number, d.supplier_name, d.date, d.expected_date, d.approval_status, d.stage, d.gross_total::float8 gross,
          coalesce((select sum(${sql.raw(PENDING_VALUE)}) from purchase_lines l where l.document_id = d.id), 0)::float8 pending
        from purchase_documents d where d.company_id = ${c} and d.document_type = 'ECF' and d.status = 'N' and d.approval_status <> 'R'`),
      this.rows(sql`select
          (select count(*) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VGR' and d.status = 'N')::int to_invoice,
          (select coalesce(sum(net_total), 0) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VGR' and d.status = 'N')::float8 to_invoice_value,
          (select count(*) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VFT' and d.subtype <> 'VND' and d.status <> 'A' and d.checked_at is null and d.date >= ${addDays(today, -365)})::int to_check,
          (select count(*) from purchase_issues i where i.company_id = ${c} and i.status in ('OPEN','PROGRESS') and i.kind = 'NC')::int open_nc,
          (select count(*) from purchase_issues i where i.company_id = ${c} and i.status in ('OPEN','PROGRESS') and i.kind = 'CLAIM')::int open_claims,
          (select coalesce(sum(value), 0) from purchase_issues i where i.company_id = ${c} and i.status in ('OPEN','PROGRESS'))::float8 issues_value,
          (select count(*) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VDF' and d.status = 'N')::int returns_open,
          (select coalesce(sum(gross_total), 0) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VDF' and d.status = 'N')::float8 returns_value,
          (select coalesce(-sum(open_amount), 0) from purchase_documents d where d.company_id = ${c} and d.document_type = 'VNC' and d.status = 'N' and d.open_amount < 0)::float8 credits`),
      this.rows(sql`select coalesce(sum(d.open_amount), 0)::float8 total,
          coalesce(sum(case when d.due_date < ${today} then d.open_amount end), 0)::float8 overdue,
          coalesce(sum(case when d.due_date between ${today} and ${addDays(today, 7)} then d.open_amount end), 0)::float8 week
        from purchase_documents d where d.company_id = ${c} and d.status = 'N' and d.document_type in ('VFT','VNC') and d.open_amount <> 0`),
      this.rows(sql`select d.supplier_id id, max(d.supplier_name) label, sum(${sql.raw(SIGN)} * d.net_total)::float8 v
        from purchase_documents d where d.company_id = ${c} and ${sql.raw(PURCH)} and d.date between ${yStart} and ${today} group by 1 order by 3 desc limit 8`),
      this.performance(companyId, addDays(today, -365), today),
      this.priceIncreases(companyId, Number(pol.priceIncreaseAlertPct)),
      this.rows(sql`select id, title, supplier_id, end_date, (select name from suppliers s where s.id = k.supplier_id) supplier from purchase_contracts k
        where k.company_id = ${c} and k.active and k.end_date between ${today} and ${addDays(today, Number(pol.contractNoticeDays) || 30)} order by end_date`),
      this.rows(sql`select id, title, deadline, year, number from purchase_rfqs r where r.company_id = ${c} and r.status = 'OPEN' and r.deadline < ${today}`),
    ]);
    const t = totals[0];
    const o = misc[0];
    const p = payables[0];
    const monthArr = (yy: number) => Array.from({ length: 12 }, (_, i) => r2(monthly.find((r) => r.y === yy && r.m === i + 1)?.v ?? 0));
    const late = orders.filter((r) => r.approval_status !== 'P' && r.expected_date && daysBetween(String(r.expected_date), today) > (Number(pol.lateOrderDays) || 0));
    const pendingApproval = orders.filter((r) => r.approval_status === 'P');
    const inTransit = orders.filter((r) => r.stage === 'SHIPPED');
    const notSent = orders.filter((r) => r.approval_status !== 'P' && !r.stage);
    const reorder = await this.purchases.reorderSuggestions(companyId);
    const ruptures = reorder.filter((r) => r.status === 'Rutura').length;

    type Alert = { level: 'red' | 'orange' | 'blue'; area: string; text: string; amount?: number; count?: number; to: string; task?: boolean };
    const alerts: Alert[] = [];
    if (ruptures) alerts.push({ level: 'red', area: 'Stock', text: `${ruptures} artigo(s) em rutura com vendas`, count: ruptures, to: '/compras/planeamento/sugestoes' });
    if (late.length)
      alerts.push({
        level: 'red',
        area: 'Encomendas',
        text: `${late.length} encomenda(s) em atraso há mais de ${pol.lateOrderDays} dia(s)`,
        amount: r2(late.reduce((a, r) => a + n(r.pending), 0)),
        to: '/compras/encomendas/pendentes?late=1',
      });
    if (n(p.overdue) > 0)
      alerts.push({ level: 'red', area: 'Pagamentos', text: 'Faturas de fornecedores vencidas por pagar', amount: r2(n(p.overdue)), to: '/financeiro/pagar/pendentes' });
    if (priceUp.length)
      alerts.push({
        level: 'orange',
        area: 'Preços',
        text: `${priceUp.length} artigo(s) com subida de preço acima de ${pol.priceIncreaseAlertPct}%: ${priceUp
          .slice(0, 3)
          .map((x) => `${x.description} (+${x.change.toLocaleString('pt-PT')}%)`)
          .join(', ')}${priceUp.length > 3 ? '…' : ''}`,
        count: priceUp.length,
        to: '/compras/analises/precos',
      });
    if (contracts.length)
      alerts.push({
        level: 'orange',
        area: 'Contratos',
        text: `${contracts.length} contrato(s) a terminar: ${contracts.map((k) => `${k.title} (${k.supplier})`).join(', ')}`,
        count: contracts.length,
        to: '/compras/negociacao/contratos',
      });
    if (o.open_nc + o.open_claims)
      alerts.push({
        level: 'orange',
        area: 'Qualidade',
        text: `${o.open_nc} não conformidade(s) e ${o.open_claims} reclamação(ões) por resolver`,
        amount: r2(n(o.issues_value)),
        to: '/compras/rececao/nao-conformidades',
      });
    if (n(o.credits) + n(o.returns_value) > 0)
      alerts.push({
        level: 'blue',
        area: 'Créditos',
        text: `${o.returns_open} devolução(ões) à espera de nota de crédito e créditos por utilizar`,
        amount: r2(n(o.credits) + n(o.returns_value)),
        to: '/compras/devolucoes/creditos',
      });
    if (n(p.week) > 0) alerts.push({ level: 'blue', area: 'Pagamentos', text: 'A pagar nos próximos 7 dias', amount: r2(n(p.week)), to: '/financeiro/pagar/calendario' });
    // tarefas
    if (pendingApproval.length)
      alerts.push({
        level: 'orange',
        area: 'Aprovações',
        text: `${pendingApproval.length} encomenda(s) por aprovar`,
        amount: r2(pendingApproval.reduce((a, r) => a + n(r.gross), 0)),
        to: '/compras/aprovacoes/pendentes',
        task: true,
      });
    if (notSent.length)
      alerts.push({
        level: 'blue',
        area: 'Encomendas',
        text: `${notSent.length} encomenda(s) aprovada(s) por enviar ao fornecedor`,
        count: notSent.length,
        to: '/compras/encomendas/pendentes?stage=none',
        task: true,
      });
    if (reorder.length)
      alerts.push({
        level: 'blue',
        area: 'Planeamento',
        text: `${reorder.length} artigo(s) para encomendar`,
        count: reorder.length,
        to: '/compras/planeamento/sugestoes',
        task: true,
      });
    if (orders.length - pendingApproval.length)
      alerts.push({
        level: 'blue',
        area: 'Receção',
        text: `${orders.length - pendingApproval.length} encomenda(s) por receber${inTransit.length ? `, ${inTransit.length} em trânsito` : ''}`,
        amount: r2(orders.filter((r) => r.approval_status !== 'P').reduce((a, r) => a + n(r.pending), 0)),
        to: '/compras/rececao/pendentes',
        task: true,
      });
    if (o.to_invoice)
      alerts.push({
        level: 'blue',
        area: 'Faturação',
        text: `${o.to_invoice} receção(ões) à espera da fatura do fornecedor`,
        amount: r2(n(o.to_invoice_value)),
        to: '/compras/rececao/guias?status=N',
        task: true,
      });
    if (o.to_check)
      alerts.push({ level: 'orange', area: 'Conferência', text: `${o.to_check} fatura(s) por conferir`, count: o.to_check, to: '/compras/documentos/conferencia', task: true });
    if (rfqs.length)
      alerts.push({
        level: 'orange',
        area: 'Cotações',
        text: `${rfqs.length} pedido(s) de cotação com prazo terminado por decidir`,
        count: rfqs.length,
        to: '/compras/negociacao/cotacoes',
        task: true,
      });

    // orçamento de compras: objetivos de compra globais (sem fornecedor, família, marca ou artigo) até ao mês corrente, proporcional ao dia
    const dim = new Date(y, m, 0).getDate();
    const budget = await this.rows(sql`select coalesce(sum(
        (select coalesce(sum(x::numeric), 0) from jsonb_array_elements_text(t.monthly) with ordinality a(x, i) where i < ${m})
        + coalesce((t.monthly->>${m - 1})::numeric, 0) * ${Number(today.slice(8, 10)) / dim}), 0)::float8 v
      from targets t where t.company_id = ${c} and t.kind = 'PURCHASE' and t.year = ${y} and t.measure = 'VALUE' and t.active
        and t.supplier_ids = '[]'::jsonb and t.family_ids = '[]'::jsonb and t.brand_ids = '[]'::jsonb and t.product_ids = '[]'::jsonb`);

    return {
      today,
      month: m,
      kpis: {
        month: r2(n(t.m)),
        monthPrev: r2(n(t.pm)),
        monthChange: change(n(t.m), n(t.pm)),
        ytd: r2(n(t.ytd)),
        ytdPrev: r2(n(t.pytd)),
        ytdChange: change(n(t.ytd), n(t.pytd)),
        discount: r2(n(t.disc)),
        discountPct: pct(n(t.disc), n(t.ytd) + n(t.disc)),
        suppliers: t.suppliers,
        invoices: t.invoices,
        avgInvoice: t.invoices ? r2(n(t.ytd) / t.invoices) : 0,
        budgetYtd: r2(n(budget[0]?.v)),
        budgetUse: pct(n(t.ytd), n(budget[0]?.v)),
      },
      orders: {
        open: orders.length,
        openValue: r2(orders.reduce((a, r) => a + n(r.pending), 0)),
        late: late.length,
        lateValue: r2(late.reduce((a, r) => a + n(r.pending), 0)),
        pendingApproval: pendingApproval.length,
        pendingApprovalValue: r2(pendingApproval.reduce((a, r) => a + n(r.gross), 0)),
        inTransit: inTransit.length,
        inTransitValue: r2(inTransit.reduce((a, r) => a + n(r.pending), 0)),
        notSent: notSent.length,
      },
      receptions: { toInvoice: o.to_invoice, toInvoiceValue: r2(n(o.to_invoice_value)) },
      invoices: { toCheck: o.to_check },
      quality: { openNc: o.open_nc, openClaims: o.open_claims, value: r2(n(o.issues_value)) },
      credits: { returns: o.returns_open, returnsValue: r2(n(o.returns_value)), credits: r2(n(o.credits)) },
      payables: { total: r2(n(p.total)), overdue: r2(n(p.overdue)), week: r2(n(p.week)) },
      planning: { toOrder: reorder.length, ruptures, toOrderValue: r2(reorder.reduce((a, r) => a + n(r.suggestedQty) * n(r.unitCost), 0)) },
      monthly: { cur: monthArr(y), prev: monthArr(y - 1) },
      topSuppliers: top.map((r) => ({ id: r.id, label: r.label, value: r2(n(r.v)) })),
      performance: perf,
      priceIncreases: priceUp.slice(0, 15),
      alerts: alerts.filter((a) => role !== 'USER' || a.area !== 'Pagamentos'),
    };
  }

  /** Indicadores de desempenho do aprovisionamento num período */
  async performance(companyId: string, from: string, to: string) {
    const c = companyId;
    const [ord, nc, cyc, conc] = await Promise.all([
      this.rows(sql`with o as (
          select d.id, d.date, d.expected_date, d.supplier_id,
            (select min(g.date) from purchase_documents g where g.origin_id = d.id and g.status <> 'A' and g.document_type in ('VGR','VFT')) first_in,
            (select sum(l.quantity * l.unit_factor) from purchase_lines l where l.document_id = d.id) q,
            (select sum(least(l.received_qty, l.quantity) * l.unit_factor) from purchase_lines l where l.document_id = d.id) rq
          from purchase_documents d where d.company_id = ${c} and d.document_type = 'ECF' and d.status <> 'A' and d.date between ${from} and ${to})
        select count(*)::int orders,
          count(first_in)::int delivered,
          count(case when first_in <= expected_date then 1 end)::int on_time,
          avg(first_in - date)::float8 lead,
          sum(case when expected_date < ${todayIso()} or first_in is not null then rq end)::float8 rq,
          sum(case when expected_date < ${todayIso()} or first_in is not null then q end)::float8 q
        from o`),
      this.rows(sql`select
          (select count(*) from purchase_issues i where i.company_id = ${c} and i.kind = 'NC' and i.date between ${from} and ${to})::int nc,
          (select count(*) from purchase_lines l join purchase_documents d on d.id = l.document_id
            where d.company_id = ${c} and d.status <> 'A' and (d.document_type = 'VGR' or (d.document_type = 'VFT' and d.subtype <> 'VND' and d.origin_id is null)) and d.date between ${from} and ${to})::int lines,
          (select count(*) from purchase_issues i where i.company_id = ${c} and i.kind = 'CLAIM' and i.date between ${from} and ${to})::int claims,
          (select avg(extract(epoch from (coalesce(i.resolved_at, now()) - i.created_at)) / 86400)::float8 from purchase_issues i where i.company_id = ${c} and i.date between ${from} and ${to} and i.status in ('RESOLVED','REJECTED')) resolve_days`),
      this.rows(sql`select avg(p.date - d.date)::float8 pay_days, avg(d.due_date - d.date)::float8 terms
        from supplier_payment_lines pl join supplier_payments p on p.id = pl.payment_id and p.status = 'N'
        join purchase_documents d on d.id = pl.document_id and d.document_type = 'VFT' and d.subtype <> 'VFR'
        where p.company_id = ${c} and p.date between ${from} and ${to}`),
      this.rows(sql`select d.supplier_id, sum(${sql.raw(SIGN)} * d.net_total)::float8 v from purchase_documents d
        where d.company_id = ${c} and ${sql.raw(PURCH)} and d.date between ${from} and ${to} group by 1 order by 2 desc`),
    ]);
    const o = ord[0];
    const total = conc.reduce((a, r) => a + n(r.v), 0);
    const top3 = conc.slice(0, 3).reduce((a, r) => a + n(r.v), 0);
    const inv = await this.rows(
      sql`select d.id from purchase_documents d where d.company_id = ${c} and d.document_type = 'VFT' and d.subtype <> 'VND' and d.status <> 'A' and d.date between ${from} and ${to} order by d.date desc limit 400`,
    );
    const s = await loadPurchaseSettings(this.db, companyId);
    const chk = await checkInvoices(
      this.db,
      companyId,
      inv.map((r) => r.id),
      s.policies,
    );
    const okInv = [...chk.values()].filter((x) => x.status !== 'DIFF').length;
    return {
      from,
      to,
      orders: o.orders,
      onTimePct: pct(o.on_time, o.delivered),
      leadTimeDays: o.lead != null ? r2(n(o.lead)) : null,
      fillRatePct: pct(n(o.rq), n(o.q)),
      ncRatePct: pct(nc[0].nc, nc[0].lines),
      ncCount: nc[0].nc,
      claims: nc[0].claims,
      resolveDays: nc[0].resolve_days != null ? r2(n(nc[0].resolve_days)) : null,
      invoiceAccuracyPct: pct(okInv, chk.size),
      invoicesChecked: chk.size,
      payDays: cyc[0].pay_days != null ? r2(n(cyc[0].pay_days)) : null,
      termsDays: cyc[0].terms != null ? r2(n(cyc[0].terms)) : null,
      suppliers: conc.length,
      top3SharePct: pct(top3, total),
    };
  }

  /** Artigos cujo último preço de compra subiu face à média dos 12 meses anteriores */
  async priceIncreases(companyId: string, minPct: number) {
    const today = todayIso();
    const rows = await this.rows(sql`with l as (
        select l.product_id, d.date, d.supplier_name, (l.unit_cost * (100 - l.discount_pct) / 100 / nullif(l.unit_factor, 0))::float8 p,
          row_number() over (partition by l.product_id order by d.date desc, d.created_at desc) rn
        from purchase_lines l join purchase_documents d on d.id = l.document_id
        where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('VFT','VGR') and d.subtype <> 'VND' and l.product_id is not null and l.quantity > 0
          and d.date >= ${addDays(today, -455)})
      select x.product_id, p.code, p.description, x.date, x.supplier_name, x.p last,
        (select avg(y.p) from l y where y.product_id = x.product_id and y.date < ${addDays(today, -90)} and y.date >= ${addDays(today, -455)})::float8 avg_prev
      from l x join products p on p.id = x.product_id where x.rn = 1 and x.date >= ${addDays(today, -90)}`);
    return rows
      .filter((r) => r.avg_prev > 0)
      .map((r) => ({
        productId: r.product_id,
        code: r.code,
        description: r.description,
        supplier: r.supplier_name,
        date: r.date,
        last: r2(n(r.last) * 10000) / 10000,
        previous: r2(n(r.avg_prev) * 10000) / 10000,
        change: r2(((n(r.last) - n(r.avg_prev)) / n(r.avg_prev)) * 100),
      }))
      .filter((r) => r.change > minPct)
      .sort((a, b) => b.change - a.change);
  }

  // ───── planeamento ─────

  /** Necessidades: o que falta para cobrir as encomendas de clientes e o stock mínimo */
  async needs(companyId: string) {
    const rows = await this.rows(sql`with ne as (
        select l.product_id, sum(greatest(l.quantity * l.unit_factor - coalesce((select sum(c.quantity * c.unit_factor) from document_lines c join documents cd on cd.id = c.document_id
            where c.origin_line_id = l.id and cd.status <> 'A' and cd.document_type in ('FT','FS','FR','GT','GR')), 0), 0)) q,
          count(distinct d.id) docs, min(d.date) since
        from document_lines l join documents d on d.id = l.document_id
        where d.company_id = ${companyId} and d.document_type = 'NE' and d.status = 'N' and l.product_id is not null group by 1),
      oo as (
        select l.product_id, sum(greatest(l.quantity - l.received_qty, 0) * l.unit_factor) q, min(d.expected_date) eta
        from purchase_lines l join purchase_documents d on d.id = l.document_id
        where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and d.approval_status <> 'R' group by 1),
      st as (select sl.product_id, sum(sl.quantity) q from stock_levels sl join products p on p.id = sl.product_id where p.company_id = ${companyId} group by 1),
      sold as (select sm.product_id, -sum(sm.quantity) q from stock_movements sm join products p on p.id = sm.product_id
        where p.company_id = ${companyId} and sm.date > ${addDays(todayIso(), -90)} and sm.type in ('SALE','RETURN','SHIP') group by 1),
      sup as (select distinct on (product_id) * from (
          select sp.product_id, sp.supplier_id, s.name, s.lead_time_days, sp.list_price, sp.last_price, sp.discount_pct, sp.min_qty, sp.pack_qty, 0 k, sp.preferred, sp.last_date
          from supplier_products sp join suppliers s on s.id = sp.supplier_id and s.active where sp.company_id = ${companyId}
          union all
          select l.product_id, d.supplier_id, s.name, s.lead_time_days, 0, l.unit_cost / nullif(l.unit_factor, 0), l.discount_pct, 0, 0, 1, false, d.date
          from purchase_lines l join purchase_documents d on d.id = l.document_id join suppliers s on s.id = d.supplier_id and s.active
          where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('ECF','VGR','VFT') and l.product_id is not null) x
        order by product_id, k, preferred desc, last_date desc nulls last)
      select p.id, p.code, p.description, p.unit, p.family, p.min_stock::float8 min_stock, p.last_cost::float8 last_cost,
        coalesce(st.q, 0)::float8 stock, coalesce(ne.q, 0)::float8 reserved, ne.docs, ne.since, coalesce(oo.q, 0)::float8 on_order, oo.eta,
        coalesce(sold.q, 0)::float8 sold90, sup.supplier_id, sup.name supplier, sup.lead_time_days,
        coalesce(nullif(sup.list_price, 0), nullif(sup.last_price, 0), p.last_cost)::float8 price, coalesce(sup.discount_pct, 0)::float8 disc,
        coalesce(sup.min_qty, 0)::float8 min_qty, coalesce(sup.pack_qty, 0)::float8 pack_qty
      from products p left join st on st.product_id = p.id left join ne on ne.product_id = p.id left join oo on oo.product_id = p.id
        left join sold on sold.product_id = p.id left join sup on sup.product_id = p.id
      where p.company_id = ${companyId} and p.active and p.track_stock
        and (coalesce(ne.q, 0) > 0 or coalesce(st.q, 0) < p.min_stock or (coalesce(st.q, 0) <= 0 and coalesce(sold.q, 0) > 0))`);
    const out = rows
      .map((r) => {
        const available = r.stock - r.reserved + r.on_order;
        let need = Math.max(0, r.min_stock + r.reserved - r.stock - r.on_order);
        if (need <= 0 && r.stock <= 0 && r.sold90 > 0 && r.on_order <= 0) need = Math.max(1, Math.ceil((r.sold90 / 90) * ((r.lead_time_days ?? 7) + 7)));
        if (need > 0 && r.min_qty > 0) need = Math.max(need, r.min_qty);
        if (need > 0 && r.pack_qty > 0) need = Math.ceil(need / r.pack_qty) * r.pack_qty;
        need = Math.ceil(need * 1000) / 1000;
        const cause = r.reserved > r.stock + r.on_order ? 'Encomendas de clientes' : r.stock < r.min_stock ? 'Abaixo do mínimo' : 'Rutura com vendas';
        const netPrice = r.price * (1 - r.disc / 100);
        return {
          productId: r.id,
          code: r.code,
          description: r.description,
          unit: r.unit,
          family: r.family,
          stock: r.stock,
          reserved: r.reserved,
          customerOrders: r.docs ?? 0,
          since: r.since,
          onOrder: r.on_order,
          eta: r.eta,
          minStock: r.min_stock,
          available: r2(available * 1000) / 1000,
          need,
          cause,
          supplierId: r.supplier_id,
          supplier: r.supplier,
          price: r2(netPrice * 10000) / 10000,
          value: r2(need * netPrice),
          urgent: r.reserved > r.stock || (r.stock <= 0 && r.sold90 > 0),
        };
      })
      .filter((r) => r.need > 0 || r.reserved > r.stock)
      .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.value - a.value);
    return {
      rows: out,
      totals: {
        products: out.length,
        urgent: out.filter((r) => r.urgent).length,
        value: r2(out.reduce((a, r) => a + r.value, 0)),
        customerOrders: out.filter((r) => r.reserved > 0).length,
        suppliers: new Set(out.map((r) => r.supplierId ?? '-')).size,
      },
    };
  }

  /** Previsão de necessidades: vendas previstas por mês (média recente × sazonalidade do ano anterior) e compras necessárias */
  async forecast(companyId: string, months = 3) {
    const today = todayIso();
    const first = `${today.slice(0, 7)}-01`;
    const start = addDays(first, -730).slice(0, 7) + '-01';
    const rows = await this.rows(sql`select sm.product_id, to_char(sm.date, 'YYYY-MM') ym, -sum(sm.quantity)::float8 q
      from stock_movements sm join products p on p.id = sm.product_id
      where p.company_id = ${companyId} and sm.date >= ${start} and sm.date < ${first} and sm.type in ('SALE','RETURN','SHIP') group by 1, 2`);
    const prods = await this.rows(sql`select p.id, p.code, p.description, p.unit, p.family, p.min_stock::float8 min_stock,
        coalesce(nullif(p.average_cost, 0), p.last_cost)::float8 cost,
        coalesce((select sum(quantity) from stock_levels sl where sl.product_id = p.id), 0)::float8 stock,
        coalesce((select sum(greatest(l.quantity - l.received_qty, 0) * l.unit_factor) from purchase_lines l join purchase_documents d on d.id = l.document_id
          where l.product_id = p.id and d.document_type = 'ECF' and d.status = 'N' and d.approval_status <> 'R'), 0)::float8 on_order,
        coalesce((select s.name from supplier_products sp join suppliers s on s.id = sp.supplier_id where sp.product_id = p.id order by sp.preferred desc, sp.last_date desc nulls last limit 1),
          (select pd.supplier_name from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id where pl.product_id = p.id and pd.status <> 'A' order by pd.date desc limit 1)) supplier
      from products p where p.company_id = ${companyId} and p.active and p.track_stock`);
    // meses: 24 de histórico e N de previsão
    const ym = (d: string, add: number) => {
      const [yy, mm] = d.split('-').map(Number);
      const t = yy * 12 + (mm - 1) + add;
      return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
    };
    const cur = today.slice(0, 7);
    const hist = Array.from({ length: 12 }, (_, i) => ym(cur, i - 12));
    const fut = Array.from({ length: months }, (_, i) => ym(cur, i));
    const by = new Map<string, Map<string, number>>();
    for (const r of rows) {
      if (!by.has(r.product_id)) by.set(r.product_id, new Map());
      by.get(r.product_id)!.set(r.ym, n(r.q));
    }
    // sazonalidade global (todas as vendas em custo) — mais estável que por artigo
    const costOf = new Map(prods.map((p) => [p.id, n(p.cost)]));
    const tot = new Map<string, number>();
    for (const r of rows) tot.set(r.ym, (tot.get(r.ym) ?? 0) + n(r.q) * (costOf.get(r.product_id) ?? 0));
    const lastYear = Array.from({ length: 12 }, (_, i) => ym(cur, i - 12));
    const lyAvg = lastYear.reduce((a, k) => a + (tot.get(k) ?? 0), 0) / 12;
    const season = (k: string) => {
      const ly = tot.get(ym(k, -12)) ?? 0;
      const f = lyAvg > 0 && ly > 0 ? ly / lyAvg : 1;
      return Math.min(2.5, Math.max(0.4, f));
    };
    const recentSeason = hist.slice(-3).reduce((a, k) => a + season(k), 0) / 3 || 1;
    const out: Row[] = [];
    for (const p of prods) {
      const m = by.get(p.id);
      if (!m) continue;
      const h = hist.map((k) => m.get(k) ?? 0);
      const recent = h.slice(-3).reduce((a, v) => a + v, 0) / 3;
      const base = recent / recentSeason;
      const f = fut.map((k) => Math.max(0, Math.round(base * season(k) * 100) / 100));
      const total = f.reduce((a, v) => a + v, 0);
      if (total <= 0 && h.every((v) => v <= 0)) continue;
      const need = Math.max(0, Math.ceil(total + p.min_stock - p.stock - p.on_order));
      out.push({
        productId: p.id,
        code: p.code,
        description: p.description,
        unit: p.unit,
        family: p.family,
        supplier: p.supplier,
        history: h,
        forecast: f,
        total: r2(total),
        lastYearSame: r2(fut.reduce((a, k) => a + (m.get(ym(k, -12)) ?? 0), 0)),
        stock: p.stock,
        onOrder: p.on_order,
        minStock: p.min_stock,
        coverageDays: total > 0 ? Math.round((p.stock / (total / (months * 30))) * 10) / 10 : null,
        need,
        cost: n(p.cost),
        value: r2(need * n(p.cost)),
        forecastValue: r2(total * n(p.cost)),
      });
    }
    out.sort((a, b) => b.forecastValue - a.forecastValue);
    const lbl = (k: string) => `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(k.slice(5)) - 1]} ${k.slice(2, 4)}`;
    return {
      months: fut.map(lbl),
      historyMonths: hist.map(lbl),
      series: {
        history: hist.map((k) => r2(tot.get(k) ?? 0)),
        forecast: fut.map((_, i) => r2(out.reduce((a, r) => a + r.forecast[i] * r.cost, 0))),
        lastYear: fut.map((k) => r2(tot.get(ym(k, -12)) ?? 0)),
      },
      rows: out.slice(0, 400),
      totals: {
        products: out.length,
        forecastValue: r2(out.reduce((a, r) => a + r.forecastValue, 0)),
        toBuy: out.filter((r) => r.need > 0).length,
        toBuyValue: r2(out.reduce((a, r) => a + r.value, 0)),
      },
    };
  }

  // ───── fornecedores ─────

  catalog(companyId: string, f: { supplierId?: string; q?: string }) {
    const q = f.q ? `%${f.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    return this.rows(sql`select sp.id, sp.supplier_id "supplierId", s.name supplier, sp.product_id "productId", p.code, p.description, p.unit, p.family,
        sp.supplier_code "supplierCode", sp.list_price "listPrice", sp.discount_pct "discountPct", sp.min_qty "minQty", sp.pack_qty "packQty",
        sp.lead_time_days "leadTimeDays", sp.valid_from "validFrom", sp.valid_to "validTo", sp.preferred, sp.last_price "lastPrice", sp.last_date "lastDate",
        (sp.list_price * (100 - sp.discount_pct) / 100) "netPrice", p.average_cost "averageCost",
        (select min(x.list_price * (100 - x.discount_pct) / 100) from supplier_products x where x.product_id = sp.product_id and x.list_price > 0) "bestPrice",
        (select count(*) from supplier_products x where x.product_id = sp.product_id)::int "suppliers"
      from supplier_products sp join suppliers s on s.id = sp.supplier_id join products p on p.id = sp.product_id
      where sp.company_id = ${companyId}
        ${f.supplierId ? sql`and sp.supplier_id = ${f.supplierId}` : sql``}
        ${q ? sql`and (p.code ilike ${q} or p.description ilike ${q} or sp.supplier_code ilike ${q} or s.name ilike ${q})` : sql``}
      order by s.name, p.code limit 3000`);
  }

  async saveCatalog(ctx: CompanyContext, user: AuthUser, dto: CatalogDto) {
    const [s] = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, dto.supplierId)));
    if (!s) throw notFound('Fornecedor');
    if (dto.validFrom && dto.validTo && dto.validTo < dto.validFrom) throw bad('A validade termina antes de começar');
    const d = dec(dto.discountPct ?? 0);
    if (d.lt(0) || d.gt(100)) throw bad('Desconto inválido');
    const values = {
      supplierCode: (dto.supplierCode ?? '').trim(),
      listPrice: s6(dec(dto.listPrice)),
      discountPct: s2(d),
      minQty: dto.minQty ?? '0',
      packQty: dto.packQty ?? '0',
      leadTimeDays: dto.leadTimeDays ?? null,
      validFrom: dto.validFrom || null,
      validTo: dto.validTo || null,
      preferred: !!dto.preferred,
    };
    await this.db.transaction(async (tx) => {
      if (values.preferred)
        await tx
          .update(supplierProducts)
          .set({ preferred: false })
          .where(and(eq(supplierProducts.companyId, ctx.companyId), eq(supplierProducts.productId, dto.productId)));
      await tx
        .insert(supplierProducts)
        .values({ companyId: ctx.companyId, supplierId: dto.supplierId, productId: dto.productId, ...values })
        .onConflictDoUpdate({ target: [supplierProducts.supplierId, supplierProducts.productId], set: values });
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'supplier_catalog', entityId: dto.productId, data: { supplierId: dto.supplierId, ...values } },
        tx,
      );
    });
    return { ok: true };
  }

  async removeCatalog(ctx: CompanyContext, user: AuthUser, id: string) {
    const [r] = await this.db
      .delete(supplierProducts)
      .where(and(eq(supplierProducts.companyId, ctx.companyId), eq(supplierProducts.id, id)))
      .returning();
    if (!r) throw notFound('Linha da tabela de preços');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'supplier_catalog', entityId: r.productId, data: { supplierId: r.supplierId } });
    return { ok: true };
  }

  /** Preços da tabela de um fornecedor (para propor nas novas linhas) */
  async prices(companyId: string, supplierId: string) {
    const s = await loadPurchaseSettings(this.db, companyId);
    if (!s.automations.applyCatalogPrices) return [];
    const today = todayIso();
    return this.rows(sql`select product_id "productId", list_price "listPrice", discount_pct "discountPct", min_qty "minQty", pack_qty "packQty", supplier_code "supplierCode"
      from supplier_products where company_id = ${companyId} and supplier_id = ${supplierId} and list_price > 0
        and (valid_from is null or valid_from <= ${today}) and (valid_to is null or valid_to >= ${today})`);
  }

  conditions(companyId: string) {
    const today = todayIso();
    return this.rows(sql`select s.id, s.code, s.name, s.payment_terms_days "paymentTermsDays", s.lead_time_days "leadTimeDays", s.conditions, s.active,
        (select count(*) from supplier_products sp where sp.supplier_id = s.id and sp.list_price > 0)::int "catalogItems",
        (select count(*) from purchase_contracts k where k.supplier_id = s.id and k.active and (k.end_date is null or k.end_date >= ${today}))::int contracts,
        (select coalesce(sum(${sql.raw(SIGN)} * d.net_total), 0) from purchase_documents d where d.supplier_id = s.id and ${sql.raw(PURCH)} and d.date >= ${addDays(today, -365)}) "purchases12m",
        (select avg(p.date - d.date)::float8 from supplier_payment_lines pl join supplier_payments p on p.id = pl.payment_id and p.status = 'N'
          join purchase_documents d on d.id = pl.document_id where d.supplier_id = s.id and p.date >= ${addDays(today, -365)}) "avgPayDays"
      from suppliers s where s.company_id = ${companyId} order by s.active desc, s.name`);
  }

  async saveConditions(ctx: CompanyContext, user: AuthUser, id: string, dto: ConditionsDto) {
    const clean: SupplierConditions = {};
    for (const [k, v] of Object.entries(dto.conditions ?? {})) if (v !== '' && v != null) (clean as any)[k] = typeof v === 'string' ? v.slice(0, 500) : v;
    for (const k of ['discountPct', 'promptPaymentPct', 'minOrderValue', 'freeShippingFrom', 'shippingCost'] as const)
      if (clean[k] != null && !(Number(clean[k]) >= 0)) throw bad('Valor inválido nas condições comerciais');
    const [s] = await this.db
      .update(suppliers)
      .set({
        conditions: clean,
        ...(dto.paymentTermsDays != null ? { paymentTermsDays: dto.paymentTermsDays } : {}),
        ...(dto.leadTimeDays != null ? { leadTimeDays: dto.leadTimeDays } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, id)))
      .returning();
    if (!s) throw notFound('Fornecedor');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'supplier', entityId: id, data: { conditions: clean } });
    return s;
  }

  /** Avaliação de fornecedores: pontualidade, cumprimento, qualidade, preço e avaliação manual */
  async evaluation(companyId: string, from: string, to: string) {
    const c = companyId;
    const [ord, lines, ncs, prices, manual, vol] = await Promise.all([
      this.rows(sql`with o as (select d.id, d.supplier_id, d.date, d.expected_date,
            (select min(g.date) from purchase_documents g where g.origin_id = d.id and g.status <> 'A' and g.document_type in ('VGR','VFT')) first_in,
            (select sum(l.quantity * l.unit_factor) from purchase_lines l where l.document_id = d.id) q,
            (select sum(least(l.received_qty, l.quantity) * l.unit_factor) from purchase_lines l where l.document_id = d.id) rq
          from purchase_documents d where d.company_id = ${c} and d.document_type = 'ECF' and d.status <> 'A' and d.date between ${from} and ${to})
        select supplier_id, count(*)::int orders, count(first_in)::int delivered, count(case when first_in <= expected_date then 1 end)::int on_time,
          avg(first_in - date)::float8 lead,
          sum(case when expected_date < ${todayIso()} or first_in is not null then rq end)::float8 rq,
          sum(case when expected_date < ${todayIso()} or first_in is not null then q end)::float8 q
        from o group by 1`),
      this.rows(sql`select d.supplier_id, count(*)::int n from purchase_lines l join purchase_documents d on d.id = l.document_id
        where d.company_id = ${c} and d.status <> 'A' and (d.document_type = 'VGR' or (d.document_type = 'VFT' and d.subtype <> 'VND' and d.origin_id is null)) and d.date between ${from} and ${to} group by 1`),
      this.rows(sql`select supplier_id, count(*) filter (where kind = 'NC')::int nc, count(*) filter (where kind = 'CLAIM')::int claims, coalesce(sum(value), 0)::float8 value
        from purchase_issues where company_id = ${c} and date between ${from} and ${to} group by 1`),
      // índice de preço: preço do fornecedor face à média de todos os fornecedores do mesmo artigo (100 = na média)
      this.rows(sql`with l as (select d.supplier_id, l.product_id, l.quantity * l.unit_factor q, (l.unit_cost * (100 - l.discount_pct) / 100 / nullif(l.unit_factor, 0)) p
          from purchase_lines l join purchase_documents d on d.id = l.document_id
          where d.company_id = ${c} and d.status <> 'A' and d.document_type = 'VFT' and d.subtype <> 'VND' and l.quantity > 0 and d.date between ${from} and ${to}),
        a as (select product_id, sum(p * q) / nullif(sum(q), 0) avgp, count(distinct supplier_id) ns from l group by 1)
        select l.supplier_id, (sum(l.p * l.q) / nullif(sum(a.avgp * l.q), 0) * 100)::float8 idx, count(distinct case when a.ns > 1 then l.product_id end)::int shared
        from l join a on a.product_id = l.product_id group by 1`),
      this.rows(sql`select supplier_id, avg(quality)::float8 quality, avg(service)::float8 service, avg(price)::float8 price, count(*)::int n, max(date) last
        from supplier_evaluations where company_id = ${c} and date between ${addDays(from, -365)} and ${to} group by 1`),
      this.rows(sql`select d.supplier_id, max(d.supplier_name) name, sum(${sql.raw(SIGN)} * d.net_total)::float8 v, count(*)::int docs
        from purchase_documents d where d.company_id = ${c} and ${sql.raw(PURCH)} and d.date between ${from} and ${to} group by 1`),
    ]);
    const sup = await this.rows(sql`select id, code, name from suppliers where company_id = ${c}`);
    const ids = new Set([...ord, ...vol, ...ncs, ...manual].map((r) => r.supplier_id));
    const out = [...ids].map((id) => {
      const o = ord.find((r) => r.supplier_id === id);
      const l = lines.find((r) => r.supplier_id === id);
      const q = ncs.find((r) => r.supplier_id === id);
      const p = prices.find((r) => r.supplier_id === id);
      const mm = manual.find((r) => r.supplier_id === id);
      const v = vol.find((r) => r.supplier_id === id);
      const s = sup.find((r) => r.id === id);
      const onTime = o?.delivered ? (o.on_time / o.delivered) * 100 : null;
      const fill = o?.q ? Math.min(100, (n(o.rq) / n(o.q)) * 100) : null;
      const ncRate = l?.n ? Math.min(100, ((q?.nc ?? 0) / l.n) * 100) : q?.nc ? 100 : null;
      const quality = ncRate != null ? Math.max(0, 100 - ncRate * 5 - (q?.claims ?? 0) * 5) : null;
      const priceScore = p?.shared ? Math.max(0, Math.min(100, 100 - (n(p.idx) - 100) * 5)) : null;
      const manualScore = mm ? ((n(mm.quality) + n(mm.service) + n(mm.price)) / 3 - 1) * 25 : null;
      const parts: Array<[number | null, number]> = [
        [onTime, 30],
        [fill, 20],
        [quality, 25],
        [priceScore, 15],
        [manualScore, 10],
      ];
      const w = parts.filter(([x]) => x != null).reduce((a, [, k]) => a + k, 0);
      const score = w ? Math.round(parts.reduce((a, [x, k]) => a + (x ?? 0) * k, 0) / w) : null;
      const grade = score == null ? '—' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
      return {
        supplierId: id,
        code: s?.code ?? '',
        name: s?.name ?? v?.name ?? '',
        purchases: r2(n(v?.v)),
        documents: v?.docs ?? 0,
        orders: o?.orders ?? 0,
        onTimePct: onTime != null ? r2(onTime) : null,
        leadTimeDays: o?.lead != null ? r2(n(o.lead)) : null,
        fillRatePct: fill != null ? r2(fill) : null,
        ncCount: q?.nc ?? 0,
        claims: q?.claims ?? 0,
        issuesValue: r2(n(q?.value)),
        ncRatePct: ncRate != null ? r2(ncRate) : null,
        priceIndex: p?.shared ? r2(n(p.idx)) : null,
        manual: mm ? { quality: r2(n(mm.quality)), service: r2(n(mm.service)), price: r2(n(mm.price)), count: mm.n, last: mm.last } : null,
        score,
        grade,
      };
    });
    out.sort((a, b) => b.purchases - a.purchases);
    return { from, to, rows: out };
  }

  evaluations(companyId: string, supplierId?: string) {
    return this.rows(sql`select e.*, s.name supplier, u.name "user" from supplier_evaluations e join suppliers s on s.id = e.supplier_id left join users u on u.id = e.user_id
      where e.company_id = ${companyId} ${supplierId ? sql`and e.supplier_id = ${supplierId}` : sql``} order by e.date desc, e.created_at desc limit 500`);
  }

  async addEvaluation(ctx: CompanyContext, user: AuthUser, dto: EvaluationDto) {
    const [s] = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, dto.supplierId)));
    if (!s) throw notFound('Fornecedor');
    const [e] = await this.db
      .insert(supplierEvaluations)
      .values({
        companyId: ctx.companyId,
        supplierId: dto.supplierId,
        date: dto.date || todayIso(),
        quality: dto.quality,
        service: dto.service,
        price: dto.price,
        notes: dto.notes ?? '',
        userId: user.id,
      })
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'supplier_evaluation', entityId: e.id, data: { supplierId: dto.supplierId } });
    return e;
  }

  // ───── cotações ─────

  rfqs(companyId: string) {
    return this.rows(sql`select r.*, (select count(*) from purchase_rfq_lines l where l.rfq_id = r.id)::int lines,
        (select count(*) from purchase_rfq_quotes q where q.rfq_id = r.id)::int invited,
        (select count(*) from purchase_rfq_quotes q where q.rfq_id = r.id and q.status = 'RECEIVED')::int received,
        (select name from suppliers s where s.id = r.awarded_supplier_id) awarded,
        (select full_number from purchase_documents d where d.id = r.order_id) "orderNumber"
      from purchase_rfqs r where r.company_id = ${companyId} order by r.date desc, r.number desc limit 500`);
  }

  async rfq(companyId: string, id: string) {
    const [r] = await this.db
      .select()
      .from(purchaseRfqs)
      .where(and(eq(purchaseRfqs.companyId, companyId), eq(purchaseRfqs.id, id)));
    if (!r) throw notFound('Pedido de cotação');
    const lines = await this.rows(sql`select l.*, p.code from purchase_rfq_lines l join products p on p.id = l.product_id where l.rfq_id = ${id} order by l.line_number`);
    const quotes = await this.rows(sql`select q.*, s.name supplier, s.code supplier_code, s.payment_terms_days default_terms, s.lead_time_days default_lead
      from purchase_rfq_quotes q join suppliers s on s.id = q.supplier_id where q.rfq_id = ${id} order by s.name`);
    const qlines = await this.rows(sql`select ql.* from purchase_rfq_quote_lines ql join purchase_rfq_quotes q on q.id = ql.quote_id where q.rfq_id = ${id}`);
    // comparação
    const cmp = quotes.map((q) => {
      let total = 0;
      let covered = 0;
      const prices: Record<string, { unitCost: number; discountPct: number; net: number; available: boolean; value: number } | null> = {};
      for (const l of lines) {
        const ql = qlines.find((x) => x.quote_id === q.id && x.rfq_line_id === l.id);
        if (!ql) {
          prices[l.id] = null;
          continue;
        }
        const net = n(ql.unit_cost) * (1 - n(ql.discount_pct) / 100);
        const value = r2(net * n(l.quantity));
        prices[l.id] = { unitCost: n(ql.unit_cost), discountPct: n(ql.discount_pct), net: r2(net * 10000) / 10000, available: ql.available, value };
        if (ql.available) {
          total += value;
          covered++;
        }
      }
      return { quoteId: q.id, supplierId: q.supplier_id, total: r2(total + (q.status === 'RECEIVED' ? n(q.shipping_cost) : 0)), covered, prices };
    });
    const best: Record<string, string | null> = {};
    for (const l of lines) {
      let b: { id: string; net: number } | null = null;
      for (const c of cmp) {
        const p = c.prices[l.id];
        const q = quotes.find((x) => x.id === c.quoteId);
        if (q?.status !== 'RECEIVED' || !p?.available) continue;
        if (!b || p.net < b.net) b = { id: c.supplierId, net: p.net };
      }
      best[l.id] = b?.id ?? null;
    }
    const received = cmp.filter((c) => quotes.find((q) => q.id === c.quoteId)?.status === 'RECEIVED' && c.covered === lines.length);
    const minTotal = received.length ? Math.min(...received.map((c) => c.total)) : null;
    // pontuação: preço 60%, prazo de entrega 25%, prazo de pagamento 15%
    const scored = cmp.map((c) => {
      const q = quotes.find((x) => x.id === c.quoteId)!;
      if (q.status !== 'RECEIVED' || c.covered < lines.length || !minTotal) return { ...c, score: null };
      const lead = q.lead_time_days ?? q.default_lead ?? 7;
      const terms = q.payment_terms_days ?? q.default_terms ?? 30;
      const leads = received.map((x) => quotes.find((y) => y.id === x.quoteId)!).map((y) => y.lead_time_days ?? y.default_lead ?? 7);
      const termsAll = received.map((x) => quotes.find((y) => y.id === x.quoteId)!).map((y) => y.payment_terms_days ?? y.default_terms ?? 30);
      const sPrice = (minTotal / c.total) * 100;
      const sLead = (Math.max(1, Math.min(...leads)) / Math.max(1, lead)) * 100;
      const sTerms = Math.max(...termsAll) ? (terms / Math.max(...termsAll)) * 100 : 100;
      return { ...c, score: Math.round(sPrice * 0.6 + sLead * 0.25 + sTerms * 0.15) };
    });
    const ranked = scored.filter((c) => c.score != null).sort((a, b) => b.score! - a.score!);
    return { ...r, lines, quotes, comparison: scored, bestByLine: best, recommended: ranked[0]?.supplierId ?? null };
  }

  async createRfq(ctx: CompanyContext, user: AuthUser, dto: RfqDto) {
    if (!dto.supplierIds.length) throw bad('Escolha pelo menos um fornecedor a consultar');
    const s = await loadPurchaseSettings(this.db, ctx.companyId);
    const date = dto.date || todayIso();
    const year = Number(date.slice(0, 4));
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.companyId}:rfq:${year}`}))`);
      const [{ max }] = await this.rows(sql`select coalesce(max(number), 0)::int max from purchase_rfqs where company_id = ${ctx.companyId} and year = ${year}`, tx);
      const prods = await this.rows(sql`select id, description, coalesce(nullif(purchase_unit, ''), unit) unit from products where company_id = ${ctx.companyId}`, tx);
      const [r] = await tx
        .insert(purchaseRfqs)
        .values({
          companyId: ctx.companyId,
          year,
          number: max + 1,
          title: dto.title.trim(),
          date,
          deadline: dto.deadline || addDays(date, Number(s.policies.rfqDays) || 7),
          notes: dto.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      const lineRows = await tx
        .insert(purchaseRfqLines)
        .values(
          dto.lines.map((l, i) => {
            const p = prods.find((x) => x.id === l.productId);
            if (!p) throw bad(`Linha ${i + 1}: artigo inexistente`);
            if (!(Number(l.quantity) > 0)) throw bad(`Linha ${i + 1}: quantidade tem de ser positiva`);
            return {
              companyId: ctx.companyId,
              rfqId: r.id,
              lineNumber: i + 1,
              productId: l.productId,
              description: (l.description || p.description).slice(0, 200),
              quantity: l.quantity,
              unit: l.unit || p.unit,
            };
          }),
        )
        .returning();
      const sups = await this.rows(sql`select id from suppliers where company_id = ${ctx.companyId} and active`, tx);
      for (const sid of [...new Set(dto.supplierIds)]) {
        if (!sups.some((x) => x.id === sid)) throw bad('Fornecedor inexistente ou inativo');
        const [q] = await tx.insert(purchaseRfqQuotes).values({ companyId: ctx.companyId, rfqId: r.id, supplierId: sid }).returning();
        // pré-preenche com a tabela de preços do fornecedor
        const cat = await tx
          .select()
          .from(supplierProducts)
          .where(and(eq(supplierProducts.supplierId, sid), eq(supplierProducts.companyId, ctx.companyId)));
        const pre = lineRows
          .map((l) => ({ l, c: cat.find((c) => c.productId === l.productId) }))
          .filter((x) => x.c && (dec(x.c.listPrice).gt(0) || dec(x.c.lastPrice).gt(0)))
          .map(({ l, c }) => ({
            companyId: ctx.companyId,
            quoteId: q.id,
            rfqLineId: l.id,
            unitCost: s6(dec(dec(c!.listPrice).gt(0) ? c!.listPrice : c!.lastPrice)),
            discountPct: dec(c!.listPrice).gt(0) ? c!.discountPct : '0',
          }));
        if (pre.length) await tx.insert(purchaseRfqQuoteLines).values(pre);
      }
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'purchase_rfq', entityId: r.id, data: { number: `PC ${year}/${max + 1}` } }, tx);
      return r;
    });
  }

  async saveQuote(ctx: CompanyContext, user: AuthUser, rfqId: string, supplierId: string, dto: QuoteDto) {
    const r = await this.rfq(ctx.companyId, rfqId);
    if (r.status !== 'OPEN') throw bad('O pedido de cotação já está fechado');
    let quote = r.quotes.find((q: Row) => q.supplier_id === supplierId);
    await this.db.transaction(async (tx) => {
      if (!quote) {
        const [s] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, supplierId)));
        if (!s) throw notFound('Fornecedor');
        [quote] = await tx.insert(purchaseRfqQuotes).values({ companyId: ctx.companyId, rfqId, supplierId }).returning();
      }
      await tx
        .update(purchaseRfqQuotes)
        .set({
          status: dto.status,
          receivedDate: dto.status === 'RECEIVED' ? dto.receivedDate || todayIso() : (dto.receivedDate ?? null),
          leadTimeDays: dto.leadTimeDays ?? null,
          paymentTermsDays: dto.paymentTermsDays ?? null,
          validUntil: dto.validUntil || null,
          shippingCost: dto.shippingCost || '0',
          notes: dto.notes ?? '',
        })
        .where(eq(purchaseRfqQuotes.id, quote!.id));
      await tx.delete(purchaseRfqQuoteLines).where(eq(purchaseRfqQuoteLines.quoteId, quote!.id));
      const valid = dto.lines.filter((l) => r.lines.some((x: Row) => x.id === l.rfqLineId));
      for (const l of valid) {
        const d = Number(l.discountPct ?? 0);
        if (Number(l.unitCost) < 0 || d < 0 || d > 100) throw bad('Preço ou desconto inválido');
      }
      if (valid.length)
        await tx
          .insert(purchaseRfqQuoteLines)
          .values(
            valid.map((l) => ({
              companyId: ctx.companyId,
              quoteId: quote!.id,
              rfqLineId: l.rfqLineId,
              unitCost: s6(dec(l.unitCost)),
              discountPct: s2(dec(l.discountPct ?? 0)),
              available: l.available ?? true,
            })),
          );
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'purchase_rfq', entityId: rfqId, data: { supplierId, status: dto.status } }, tx);
    });
    return this.rfq(ctx.companyId, rfqId);
  }

  async rfqStatus(ctx: CompanyContext, user: AuthUser, id: string, status: string) {
    const r = await this.rfq(ctx.companyId, id);
    if (r.status === 'AWARDED') throw bad('O pedido já foi adjudicado');
    await this.db.update(purchaseRfqs).set({ status }).where(eq(purchaseRfqs.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'purchase_rfq', entityId: id, data: { status } });
    return this.rfq(ctx.companyId, id);
  }

  /** Adjudica a proposta: cria a encomenda ao fornecedor e atualiza a tabela de preços */
  async award(ctx: CompanyContext, user: AuthUser, id: string, dto: AwardDto) {
    const r = await this.rfq(ctx.companyId, id);
    if (r.status === 'AWARDED' || r.status === 'CANCELLED') throw bad('O pedido de cotação já não está em aberto');
    const quote = r.quotes.find((q: Row) => q.supplier_id === dto.supplierId);
    if (!quote || quote.status !== 'RECEIVED') throw bad('Esse fornecedor não tem proposta recebida');
    const c = r.comparison.find((x: Row) => x.supplierId === dto.supplierId)!;
    const lines = r.lines.filter((l: Row) => c.prices[l.id]?.available);
    if (!lines.length) throw bad('A proposta não tem artigos disponíveis');
    return this.db.transaction(async (tx) => {
      let orderId: string | null = null;
      if (dto.createOrder !== false) {
        const order = await this.purchases.issue(
          ctx,
          user,
          {
            documentType: 'ECF',
            supplierId: dto.supplierId,
            expectedDate: quote.lead_time_days != null ? addDays(todayIso(), quote.lead_time_days) : undefined,
            notes: `Adjudicação do pedido de cotação PC ${r.year}/${r.number} — ${r.title}`,
            lines: lines.map((l: Row) => ({
              productId: l.product_id,
              description: l.description,
              quantity: String(l.quantity),
              unit: l.unit,
              unitCost: String(c.prices[l.id]!.unitCost),
              discountPct: String(c.prices[l.id]!.discountPct),
            })),
          },
          tx,
        );
        orderId = order.id;
      }
      for (const l of lines) {
        const p = c.prices[l.id]!;
        const [f] = await this.rows(
          sql`select coalesce((select (u->>'factor')::numeric from products pp, jsonb_array_elements(pp.units) u where pp.id = ${l.product_id} and u->>'unit' = ${l.unit} limit 1), 1)::float8 f`,
          tx,
        ).catch(() => [{ f: 1 }]);
        const base = s6(new Decimal(p.unitCost).div(n(f?.f) || 1));
        await tx
          .insert(supplierProducts)
          .values({
            companyId: ctx.companyId,
            supplierId: dto.supplierId,
            productId: l.product_id,
            listPrice: base,
            discountPct: s2(dec(p.discountPct)),
            leadTimeDays: quote.lead_time_days ?? null,
          })
          .onConflictDoUpdate({
            target: [supplierProducts.supplierId, supplierProducts.productId],
            set: { listPrice: base, discountPct: s2(dec(p.discountPct)), leadTimeDays: quote.lead_time_days ?? null },
          });
      }
      await tx.update(purchaseRfqs).set({ status: 'AWARDED', awardedSupplierId: dto.supplierId, orderId }).where(eq(purchaseRfqs.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'AWARD', entity: 'purchase_rfq', entityId: id, data: { supplierId: dto.supplierId, orderId } }, tx);
      return { orderId };
    });
  }

  // ───── contratos e rappel ─────

  async contracts(companyId: string) {
    const today = todayIso();
    const notice = Number((await loadPurchaseSettings(this.db, companyId)).policies.contractNoticeDays) || 30;
    const list = await this
      .rows(sql`select k.*, s.name supplier, (select name from product_families f where f.id = k.family_id) family, (select name from brands b where b.id = k.brand_id) brand
      from purchase_contracts k join suppliers s on s.id = k.supplier_id where k.company_id = ${companyId} order by k.active desc, k.end_date nulls last, s.name`);
    const out: Row[] = [];
    for (const k of list) {
      const end = k.end_date && String(k.end_date) < today ? String(k.end_date) : today;
      const [v] = await this.rows(sql`select coalesce(sum(${sql.raw(SIGN)} * l.net_amount), 0)::float8 v from purchase_lines l join purchase_documents d on d.id = l.document_id
        left join products p on p.id = l.product_id
        where d.company_id = ${companyId} and ${sql.raw(PURCH)} and d.supplier_id = ${k.supplier_id} and d.date between ${k.start_date} and ${end}
          ${k.family_id ? sql`and p.family_id in (with recursive t(id) as (select ${k.family_id}::uuid union all select pf.id from product_families pf join t on pf.parent_id = t.id) select id from t)` : sql``}
          ${k.brand_id ? sql`and p.brand_id = ${k.brand_id}` : sql``}`);
      const purchased = r2(n(v.v));
      const tiers = [...(k.rappel_tiers ?? [])].map((t: any) => ({ from: n(t.from), pct: n(t.pct) })).sort((a, b) => a.from - b.from);
      const reached = tiers.filter((t) => purchased >= t.from).pop() ?? null;
      const next = tiers.find((t) => purchased < t.from) ?? null;
      // projeção até ao fim do contrato ao ritmo atual
      const elapsed = Math.max(1, daysBetween(String(k.start_date), end) + 1);
      const totalDays = k.end_date ? Math.max(1, daysBetween(String(k.start_date), String(k.end_date)) + 1) : null;
      const projected = totalDays ? r2((purchased / elapsed) * totalDays) : null;
      const projTier = projected != null ? (tiers.filter((t) => projected >= t.from).pop() ?? null) : null;
      out.push({
        ...k,
        purchased,
        reachedTier: reached,
        rebateEarned: reached ? r2((purchased * reached.pct) / 100) : 0,
        nextTier: next,
        missingForNext: next ? r2(next.from - purchased) : null,
        projected,
        projectedRebate: projTier && projected != null ? r2((projected * projTier.pct) / 100) : null,
        commitmentPct: n(k.min_value) > 0 ? pct(purchased, n(k.min_value)) : null,
        daysLeft: k.end_date ? daysBetween(today, String(k.end_date)) : null,
        state: !k.active
          ? 'Inativo'
          : k.end_date && String(k.end_date) < today
            ? 'Terminado'
            : String(k.start_date) > today
              ? 'Futuro'
              : k.end_date && daysBetween(today, String(k.end_date)) <= notice
                ? 'A terminar'
                : 'Em vigor',
      });
    }
    return out;
  }

  async saveContract(ctx: CompanyContext, user: AuthUser, dto: ContractDto, id?: string) {
    if (dto.endDate && dto.endDate < dto.startDate) throw bad('O contrato termina antes de começar');
    const [s] = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, dto.supplierId)));
    if (!s) throw notFound('Fornecedor');
    const tiers = (dto.rappelTiers ?? []).filter((t) => Number(t.pct) > 0).map((t) => ({ from: String(Number(t.from)), pct: String(Number(t.pct)) }));
    if (dto.kind === 'RAPPEL' && !tiers.length) throw bad('Indique pelo menos um escalão de rappel');
    const values = {
      supplierId: dto.supplierId,
      reference: (dto.reference ?? '').trim(),
      title: dto.title.trim(),
      kind: dto.kind,
      startDate: dto.startDate,
      endDate: dto.endDate || null,
      paymentTermsDays: dto.paymentTermsDays ?? null,
      discountPct: dto.discountPct || '0',
      minValue: dto.minValue || '0',
      rappelTiers: tiers,
      familyId: dto.familyId || null,
      brandId: dto.brandId || null,
      rebateReceived: dto.rebateReceived || '0',
      autoRenew: !!dto.autoRenew,
      active: dto.active ?? true,
      notes: dto.notes ?? '',
    };
    let row;
    if (id) {
      [row] = await this.db
        .update(purchaseContracts)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(purchaseContracts.companyId, ctx.companyId), eq(purchaseContracts.id, id)))
        .returning();
      if (!row) throw notFound('Contrato');
    } else
      [row] = await this.db
        .insert(purchaseContracts)
        .values({ companyId: ctx.companyId, ...values })
        .returning();
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: id ? 'UPDATE' : 'CREATE',
      entity: 'purchase_contract',
      entityId: row.id,
      data: { title: row.title, supplierId: row.supplierId },
    });
    return row;
  }

  async removeContract(ctx: CompanyContext, user: AuthUser, id: string) {
    const [r] = await this.db
      .delete(purchaseContracts)
      .where(and(eq(purchaseContracts.companyId, ctx.companyId), eq(purchaseContracts.id, id)))
      .returning();
    if (!r) throw notFound('Contrato');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'purchase_contract', entityId: id, data: { title: r.title } });
    return { ok: true };
  }

  // ───── encomendas ─────

  async orders(companyId: string, f: { view?: string; from?: string; to?: string; supplierId?: string }) {
    const today = todayIso();
    const view = f.view ?? 'pending';
    const s = await loadPurchaseSettings(this.db, companyId);
    const rows = await this.rows(sql`select d.id, d.full_number "fullNumber", d.date, d.expected_date "expectedDate", d.supplier_id "supplierId", d.supplier_name "supplierName",
        d.supplier_reference "supplierReference", d.status, d.approval_status "approvalStatus", d.approval_note "approvalNote", d.stage, d.stage_date "stageDate", d.tracking,
        d.net_total::float8 "netTotal", d.gross_total::float8 "grossTotal", d.notes,
        (select u.name from users u where u.id = d.created_by) "createdBy", (select u.name from users u where u.id = d.approved_by) "approvedBy", d.approved_at "approvedAt",
        coalesce((select sum(${sql.raw(PENDING_VALUE)}) from purchase_lines l where l.document_id = d.id), 0)::float8 pending,
        coalesce((select sum(least(l.received_qty, l.quantity)) / nullif(sum(l.quantity), 0) * 100 from purchase_lines l where l.document_id = d.id), 0)::float8 "receivedPct",
        (select count(*) from purchase_lines l where l.document_id = d.id)::int lines,
        (select max(g.date) from purchase_documents g where g.origin_id = d.id and g.status <> 'A') "lastReception"
      from purchase_documents d where d.company_id = ${companyId} and d.document_type = 'ECF'
        ${view === 'pending' ? sql`and d.status = 'N' and d.approval_status <> 'R' and coalesce(d.stage, '') <> 'SHIPPED'` : sql``}
        ${view === 'transit' ? sql`and d.status = 'N' and d.stage = 'SHIPPED'` : sql``}
        ${view === 'history' ? sql`and d.date between ${f.from ?? addDays(today, -365)} and ${f.to ?? today}` : sql``}
        ${f.supplierId ? sql`and d.supplier_id = ${f.supplierId}` : sql``}
      order by ${view === 'history' ? sql`d.date desc, d.number desc` : sql`d.expected_date nulls last, d.date`} limit 2000`);
    return rows.map((r): Row => {
      const late = r.status === 'N' && r.approvalStatus !== 'P' && r.expectedDate ? daysBetween(String(r.expectedDate), today) : null;
      return {
        ...r,
        lateDays: late != null && late > 0 ? late : 0,
        isLate: late != null && late > (Number(s.policies.lateOrderDays) || 0),
        leadDays: r.lastReception ? daysBetween(String(r.date), String(r.lastReception)) : null,
      };
    });
  }

  async setStage(ctx: CompanyContext, user: AuthUser, id: string, dto: StageDto) {
    const [d] = await this.db
      .select()
      .from(purchaseDocuments)
      .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, id)));
    if (!d || d.documentType !== 'ECF') throw notFound('Encomenda');
    if (d.status !== 'N') throw bad('A encomenda já não está em aberto');
    if (d.approvalStatus === 'P' && dto.stage) throw bad('A encomenda ainda não foi aprovada');
    if (d.approvalStatus === 'R') throw bad('A encomenda foi recusada');
    await this.db
      .update(purchaseDocuments)
      .set({
        stage: dto.stage,
        stageDate: dto.stage ? dto.date || todayIso() : null,
        tracking: dto.tracking != null ? dto.tracking.trim() : d.tracking,
        ...(dto.expectedDate ? { expectedDate: dto.expectedDate } : {}),
      })
      .where(eq(purchaseDocuments.id, id));
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'STAGE',
      entity: 'purchase',
      entityId: id,
      data: { fullNumber: d.fullNumber, stage: dto.stage, tracking: dto.tracking },
    });
    return { ok: true };
  }

  async approve(ctx: CompanyContext, user: AuthUser, id: string, dto: ApproveDto) {
    const s = await loadPurchaseSettings(this.db, ctx.companyId);
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(purchaseDocuments)
        .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, id)))
        .for('update');
      if (!d || d.documentType !== 'ECF') throw notFound('Encomenda');
      if (d.status === 'A') throw bad('A encomenda está anulada');
      if (d.approvalStatus !== 'P') throw bad('A encomenda não está por aprovar');
      const limit = userApprovalLimit(s, user.id, ctx.role);
      if (dto.decision === 'A' && Number(d.grossTotal) > limit)
        throw bad(`O seu limite de autorização (${eurTxt(limit)}) é inferior ao valor da encomenda (${eurTxt(Number(d.grossTotal))})`);
      if (dto.decision === 'R' && !dto.note?.trim()) throw bad('Indique o motivo da recusa');
      const sent = dto.decision === 'A' && s.automations.markOrdersSent;
      await tx
        .update(purchaseDocuments)
        .set({
          approvalStatus: dto.decision,
          approvedBy: user.id,
          approvedAt: new Date(),
          approvalNote: (dto.note ?? '').trim(),
          ...(sent ? { stage: 'SENT', stageDate: todayIso() } : {}),
        })
        .where(eq(purchaseDocuments.id, id));
      await this.audit.log(
        {
          companyId: ctx.companyId,
          userId: user.id,
          action: dto.decision === 'A' ? 'APPROVE' : 'REJECT',
          entity: 'purchase',
          entityId: id,
          data: { fullNumber: d.fullNumber, grossTotal: d.grossTotal, note: dto.note },
        },
        tx,
      );
      return { ok: true };
    });
  }

  async approvals(ctx: CompanyContext, userId: string) {
    const s = await loadPurchaseSettings(this.db, ctx.companyId);
    const pending = await this.orders(ctx.companyId, { view: 'pending' });
    const limit = userApprovalLimit(s, userId, ctx.role);
    const recent = await this
      .rows(sql`select d.id, d.full_number "fullNumber", d.supplier_name "supplierName", d.gross_total::float8 "grossTotal", d.approval_status "approvalStatus",
        d.approval_note "approvalNote", d.approved_at "approvedAt", (select u.name from users u where u.id = d.approved_by) "approvedBy"
      from purchase_documents d where d.company_id = ${ctx.companyId} and d.document_type = 'ECF' and d.approval_status in ('A','R') and d.approved_at is not null
      order by d.approved_at desc limit 50`);
    return {
      threshold: Number(s.policies.approvalThreshold),
      enabled: s.policies.approvalEnabled,
      myLimit: limit === Infinity ? null : limit,
      pending: pending.filter((o) => o.approvalStatus === 'P').map((o) => ({ ...o, canApprove: o.grossTotal <= limit })),
      recent,
    };
  }

  // ───── receção ─────

  pendingReceptions(companyId: string) {
    const today = todayIso();
    return this
      .rows(sql`select d.id, d.full_number "fullNumber", d.date, d.expected_date "expectedDate", d.supplier_id "supplierId", d.supplier_name "supplierName", d.stage, d.tracking,
        l.id "lineId", l.product_code code, l.description, l.unit, l.quantity::float8 ordered, l.received_qty::float8 received,
        greatest(l.quantity - l.received_qty, 0)::float8 pending, (${sql.raw(PENDING_VALUE)})::float8 value,
        (${today}::date - d.expected_date) "lateDays"
      from purchase_documents d join purchase_lines l on l.document_id = d.id
      where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and d.approval_status not in ('P','R') and l.quantity > l.received_qty
      order by d.expected_date nulls last, d.full_number, l.line_number`);
  }

  /** Conferência de mercadorias: receções face às encomendas e às guias */
  async receptionCheck(companyId: string, from: string, to: string) {
    const rows = await this
      .rows(sql`select d.id, d.full_number "fullNumber", d.document_type "documentType", d.supplier_reference "supplierReference", d.date, d.supplier_id "supplierId", d.supplier_name "supplierName",
        o.full_number "orderNumber", l.line_number "lineNumber", l.product_code code, l.description, l.unit,
        ol.quantity::float8 ordered, l.document_quantity::float8 "documentQty", l.quantity::float8 received, l.difference_reason reason, l.difference_note note,
        (l.unit_cost * (100 - l.discount_pct) / 100)::float8 price,
        (select i.id from purchase_issues i where i.line_id = l.id limit 1) "issueId",
        (select i.status from purchase_issues i where i.line_id = l.id limit 1) "issueStatus"
      from purchase_documents d join purchase_lines l on l.document_id = d.id
      left join purchase_lines ol on ol.id = l.origin_line_id left join purchase_documents o on o.id = ol.document_id and o.document_type = 'ECF'
      where d.company_id = ${companyId} and d.status <> 'A' and (d.document_type = 'VGR' or (d.document_type = 'VFT' and d.subtype <> 'VND' and (d.origin_id is null or exists (select 1 from purchase_documents x where x.id = d.origin_id and x.document_type = 'ECF'))))
        and d.date between ${from} and ${to}
      order by d.date desc, d.full_number, l.line_number`);
    const docs = new Map<string, any>();
    for (const r of rows) {
      const diffDoc = r.documentQty != null && Math.abs(r.documentQty - r.received) > 1e-9;
      const diffOrder = r.ordered != null && Math.abs(r.ordered - r.received) > 1e-9;
      const line = {
        ...r,
        diffDoc,
        diffOrder,
        diffValue: r2(Math.abs((r.documentQty ?? r.ordered ?? r.received) - r.received) * n(r.price)),
      };
      if (!docs.has(r.id))
        docs.set(r.id, {
          id: r.id,
          fullNumber: r.fullNumber,
          documentType: r.documentType,
          supplierReference: r.supplierReference,
          date: r.date,
          supplierId: r.supplierId,
          supplierName: r.supplierName,
          orderNumber: r.orderNumber,
          lines: [],
          diffs: 0,
          diffValue: 0,
        });
      const d = docs.get(r.id);
      d.lines.push(line);
      if (diffDoc || diffOrder || r.reason) {
        d.diffs++;
        d.diffValue = r2(d.diffValue + line.diffValue);
      }
    }
    const list = [...docs.values()];
    return {
      rows: list,
      totals: {
        documents: list.length,
        withDiffs: list.filter((d) => d.diffs).length,
        lines: rows.length,
        diffLines: list.reduce((a, d) => a + d.diffs, 0),
        diffValue: r2(list.reduce((a, d) => a + d.diffValue, 0)),
      },
    };
  }

  // ───── não conformidades e reclamações ─────

  issues(companyId: string, f: { kind?: string; status?: string; supplierId?: string }) {
    return this.rows(sql`select i.*, s.name supplier, p.code product_code, p.description product, d.full_number document, d.document_type document_type,
        cd.full_number credit_document, (select x.kind || ' ' || x.year || '/' || x.number from purchase_issues x where x.id = i.issue_id) related, u.name created_by_name
      from purchase_issues i join suppliers s on s.id = i.supplier_id left join products p on p.id = i.product_id
      left join purchase_documents d on d.id = i.document_id left join purchase_documents cd on cd.id = i.credit_document_id left join users u on u.id = i.created_by
      where i.company_id = ${companyId} ${f.kind ? sql`and i.kind = ${f.kind}` : sql``}
        ${f.status === 'open' ? sql`and i.status in ('OPEN','PROGRESS')` : f.status ? sql`and i.status = ${f.status}` : sql``}
        ${f.supplierId ? sql`and i.supplier_id = ${f.supplierId}` : sql``}
      order by (i.status in ('OPEN','PROGRESS')) desc, i.date desc, i.number desc limit 1000`);
  }

  async addIssue(ctx: CompanyContext, user: AuthUser, dto: IssueDto) {
    const [s] = await this.db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.id, dto.supplierId)));
    if (!s) throw notFound('Fornecedor');
    if (dto.documentId) {
      const [d] = await this.db
        .select({ s: purchaseDocuments.supplierId })
        .from(purchaseDocuments)
        .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, dto.documentId)));
      if (!d) throw notFound('Documento');
      if (d.s !== dto.supplierId) throw bad('O documento é de outro fornecedor');
    }
    const row = await this.db.transaction((tx) =>
      createIssue(tx, {
        companyId: ctx.companyId,
        kind: dto.kind,
        date: dto.date || todayIso(),
        supplierId: dto.supplierId,
        documentId: dto.documentId || null,
        productId: dto.productId || null,
        issueId: dto.issueId || null,
        reason: dto.reason.trim(),
        description: dto.description ?? '',
        quantity: dto.quantity || '0',
        value: dto.value || '0',
        createdBy: user.id,
      }),
    );
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'CREATE',
      entity: 'purchase_issue',
      entityId: row.id,
      data: { kind: row.kind, number: `${row.kind} ${row.year}/${row.number}`, supplierId: row.supplierId },
    });
    return row;
  }

  async updateIssue(ctx: CompanyContext, user: AuthUser, id: string, dto: IssueUpdateDto) {
    const done = dto.status === 'RESOLVED' || dto.status === 'REJECTED';
    if (dto.creditDocumentId) {
      const [d] = await this.db
        .select({ t: purchaseDocuments.documentType })
        .from(purchaseDocuments)
        .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, dto.creditDocumentId)));
      if (!d || d.t !== 'VNC') throw bad('O documento de crédito tem de ser uma nota de crédito do fornecedor');
    }
    const [r] = await this.db
      .update(purchaseIssues)
      .set({
        status: dto.status,
        resolutionType: dto.resolutionType ?? '',
        resolution: dto.resolution ?? '',
        creditDocumentId: dto.creditDocumentId || null,
        ...(dto.value != null ? { value: dto.value } : {}),
        resolvedAt: done ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseIssues.companyId, ctx.companyId), eq(purchaseIssues.id, id)))
      .returning();
    if (!r) throw notFound('Registo');
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'UPDATE',
      entity: 'purchase_issue',
      entityId: id,
      data: { status: dto.status, resolutionType: dto.resolutionType },
    });
    return r;
  }

  // ───── faturas ─────

  async invoiceCheck(companyId: string, f: { from: string; to: string; status?: string }) {
    const s = await loadPurchaseSettings(this.db, companyId);
    const docs = await this
      .rows(sql`select d.id, d.full_number "fullNumber", d.subtype, d.supplier_reference "supplierReference", d.date, d.supplier_id "supplierId", d.supplier_name "supplierName",
        d.net_total::float8 "netTotal", d.gross_total::float8 "grossTotal", d.checked_at "checkedAt", d.check_note "checkNote", (select u.name from users u where u.id = d.checked_by) "checkedBy",
        d.open_amount::float8 "openAmount", d.due_date "dueDate"
      from purchase_documents d where d.company_id = ${companyId} and d.document_type = 'VFT' and d.subtype <> 'VND' and d.status <> 'A'
        and d.date between ${f.from} and ${f.to} ${f.status === 'pending' ? sql`and d.checked_at is null` : sql``}
      order by d.date desc, d.number desc limit 1500`);
    const chk = await checkInvoices(
      this.db,
      companyId,
      docs.map((d) => d.id),
      s.policies,
    );
    const rows = docs.map((d): Row => {
      const c = chk.get(d.id)!;
      return { ...d, status: c.status, origin: c.origin, priceDiff: c.priceDiff, qtyDiff: c.qtyDiff, lines: c.lines.filter((l) => l.issue) };
    });
    return {
      tolerance: { price: s.policies.priceTolerancePct, qty: s.policies.qtyTolerancePct, requireOrder: s.policies.requireOrderForInvoice },
      rows,
      totals: {
        invoices: rows.length,
        pending: rows.filter((r) => !r.checkedAt).length,
        withDiffs: rows.filter((r) => r.status === 'DIFF').length,
        noOrder: rows.filter((r) => r.status === 'NOORDER').length,
        priceDiff: r2(rows.reduce((a, r) => a + r.priceDiff, 0)),
        qtyDiff: r2(rows.reduce((a, r) => a + r.qtyDiff, 0)),
      },
    };
  }

  async setChecked(ctx: CompanyContext, user: AuthUser, id: string, dto: CheckDto) {
    const [d] = await this.db
      .select()
      .from(purchaseDocuments)
      .where(and(eq(purchaseDocuments.companyId, ctx.companyId), eq(purchaseDocuments.id, id)));
    if (!d || d.documentType !== 'VFT') throw notFound('Fatura');
    await this.db
      .update(purchaseDocuments)
      .set(dto.undo ? { checkedAt: null, checkedBy: null, checkNote: '' } : { checkedAt: new Date(), checkedBy: user.id, checkNote: (dto.note ?? '').trim() })
      .where(eq(purchaseDocuments.id, id));
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: dto.undo ? 'UNCHECK' : 'CHECK',
      entity: 'purchase',
      entityId: id,
      data: { fullNumber: d.fullNumber, note: dto.note },
    });
    return { ok: true };
  }

  // ───── devoluções e créditos ─────

  async credits(companyId: string) {
    const [returns, notes, issues] = await Promise.all([
      this.rows(sql`select d.id, d.full_number "fullNumber", d.date, d.supplier_id "supplierId", d.supplier_name "supplierName", d.gross_total::float8 "grossTotal",
          (select o.full_number from purchase_documents o where o.id = d.origin_id) origin, (${todayIso()}::date - d.date) days
        from purchase_documents d where d.company_id = ${companyId} and d.document_type = 'VDF' and d.status = 'N' order by d.date`),
      this.rows(sql`select d.id, d.full_number "fullNumber", d.supplier_reference "supplierReference", d.date, d.supplier_id "supplierId", d.supplier_name "supplierName",
          d.gross_total::float8 "grossTotal", (-d.open_amount)::float8 available
        from purchase_documents d where d.company_id = ${companyId} and d.document_type = 'VNC' and d.status = 'N' and d.open_amount < 0 order by d.date`),
      this.rows(sql`select i.id, i.kind, i.year, i.number, i.date, i.supplier_id "supplierId", s.name "supplierName", i.reason, i.value::float8 value, i.status
        from purchase_issues i join suppliers s on s.id = i.supplier_id
        where i.company_id = ${companyId} and i.status in ('OPEN','PROGRESS') and i.value > 0 and i.resolution_type in ('', 'CREDIT') order by i.date`),
    ]);
    const bySup = new Map<string, { supplierId: string; supplierName: string; returns: number; notes: number; issues: number }>();
    const add = (id: string, name: string, k: 'returns' | 'notes' | 'issues', v: number) => {
      if (!bySup.has(id)) bySup.set(id, { supplierId: id, supplierName: name, returns: 0, notes: 0, issues: 0 });
      bySup.get(id)![k] = r2(bySup.get(id)![k] + v);
    };
    returns.forEach((r) => add(r.supplierId, r.supplierName, 'returns', r.grossTotal));
    notes.forEach((r) => add(r.supplierId, r.supplierName, 'notes', r.available));
    issues.forEach((r) => add(r.supplierId, r.supplierName, 'issues', r.value));
    return {
      returns,
      notes,
      issues,
      bySupplier: [...bySup.values()].sort((a, b) => b.returns + b.notes + b.issues - (a.returns + a.notes + a.issues)),
      totals: {
        returns: r2(returns.reduce((a, r) => a + r.grossTotal, 0)),
        notes: r2(notes.reduce((a, r) => a + r.available, 0)),
        issues: r2(issues.reduce((a, r) => a + r.value, 0)),
      },
    };
  }

  // ───── análises ─────

  /** Rentabilidade das compras: o que se comprou face ao que se vendeu (margem, rotação e preço de compra vs. venda) */
  async profitability(companyId: string, from: string, to: string, dim: string) {
    const key =
      dim === 'family'
        ? sql`coalesce(nullif(split_part(p.family, ' > ', 1), ''), '(sem família)')`
        : dim === 'supplier'
          ? sql`coalesce((select s.name from supplier_products sp join suppliers s on s.id = sp.supplier_id where sp.product_id = p.id order by sp.preferred desc, sp.last_date desc nulls last limit 1),
              (select pd.supplier_name from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id where pl.product_id = p.id and pd.status <> 'A' and pd.document_type in ('ECF','VGR','VFT') order by pd.date desc limit 1),
              '(sem fornecedor)')`
          : dim === 'brand'
            ? sql`coalesce((select b.name from brands b where b.id = p.brand_id), '(sem marca)')`
            : sql`p.code || ' · ' || p.description`;
    const days = Math.max(1, daysBetween(from, to) + 1);
    const rows = await this.rows(sql`with pu as (
        select l.product_id, sum(${sql.raw(SIGN)} * l.net_amount) v, sum(${sql.raw(SIGN)} * l.quantity * l.unit_factor) q
        from purchase_lines l join purchase_documents d on d.id = l.document_id
        where d.company_id = ${companyId} and ${sql.raw(PURCH)} and d.date between ${from} and ${to} and l.product_id is not null group by 1),
      sa as (
        select l.product_id, sum(case when d.document_type = 'NC' then -1 else 1 end * l.net_amount) v,
          sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * l.unit_factor * l.unit_cost) c,
          sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * l.unit_factor) q
        from document_lines l join documents d on d.id = l.document_id
        where d.company_id = ${companyId} and d.status <> 'A' and not d.imported and d.document_type in ('FT','FS','FR','ND','NC') and d.date between ${from} and ${to}
          and l.product_id is not null group by 1),
      st as (select sl.product_id, sum(sl.quantity) q from stock_levels sl join products p on p.id = sl.product_id where p.company_id = ${companyId} group by 1)
      select ${key} label, sum(coalesce(pu.v, 0))::float8 purchases, sum(coalesce(pu.q, 0))::float8 pq, sum(coalesce(sa.v, 0))::float8 sales, sum(coalesce(sa.c, 0))::float8 cogs,
        sum(coalesce(sa.q, 0))::float8 sq, sum(greatest(coalesce(st.q, 0), 0) * p.average_cost)::float8 stock_value, count(*)::int products
      from products p left join pu on pu.product_id = p.id left join sa on sa.product_id = p.id left join st on st.product_id = p.id
      where p.company_id = ${companyId} and (pu.product_id is not null or sa.product_id is not null)
      group by 1`);
    const out = rows
      .map((r) => {
        const margin = r.sales - r.cogs;
        return {
          label: r.label,
          products: r.products,
          purchases: r2(r.purchases),
          sales: r2(r.sales),
          cogs: r2(r.cogs),
          margin: r2(margin),
          marginPct: pct(margin, r.sales),
          markupPct: r.cogs ? r2((margin / r.cogs) * 100) : null,
          avgBuy: r.pq ? r2((r.purchases / r.pq) * 10000) / 10000 : null,
          avgSell: r.sq ? r2((r.sales / r.sq) * 10000) / 10000 : null,
          sellThroughPct: r.pq > 0 ? r2(Math.min(999, (r.sq / r.pq) * 100)) : null,
          stockValue: r2(r.stock_value),
          coverageDays: r.cogs > 0 ? Math.round((r.stock_value / (r.cogs / days)) * 10) / 10 : null,
          roi: r.stock_value > 0 ? r2((margin / r.stock_value) * 100) : null,
        };
      })
      .sort((a, b) => b.margin - a.margin);
    const sum = (k: 'purchases' | 'sales' | 'cogs' | 'margin' | 'stockValue') => r2(out.reduce((a, r) => a + r[k], 0));
    const tot = { purchases: sum('purchases'), sales: sum('sales'), cogs: sum('cogs'), margin: sum('margin'), stockValue: sum('stockValue') };
    return {
      from,
      to,
      dim,
      rows: out.slice(0, 500),
      totals: {
        ...tot,
        marginPct: pct(tot.margin, tot.sales),
        coverageDays: tot.cogs > 0 ? Math.round((tot.stockValue / (tot.cogs / days)) * 10) / 10 : null,
        roi: pct(tot.margin, tot.stockValue),
      },
    };
  }

  // ───── auditoria ─────

  auditLog(companyId: string, f: { from: string; to: string; q?: string; action?: string }) {
    const q = f.q ? `%${f.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    return this.rows(sql`select a.id, a.created_at "createdAt", a.action, a.entity, a.entity_id "entityId", a.data, u.name "userName",
        coalesce(d.full_number, a.data->>'fullNumber', r.ref, a.data->>'number', a.data->>'title', p.code || ' · ' || p.description, s.name) ref, coalesce(d.supplier_name, s.name) supplier
      from audit_logs a left join users u on u.id = a.user_id
      left join purchase_documents d on a.entity = 'purchase' and d.id::text = a.entity_id
      left join suppliers s on s.id::text = (case when a.entity = 'supplier' then a.entity_id else a.data->>'supplierId' end)
      left join products p on a.entity = 'supplier_catalog' and p.id::text = a.entity_id
      left join lateral (select 'PC ' || x.year || '/' || x.number || ' · ' || x.title ref from purchase_rfqs x where a.entity = 'purchase_rfq' and x.id::text = a.entity_id) r on true
      where a.company_id = ${companyId} and a.created_at >= ${f.from}::date and a.created_at < (${f.to}::date + 1)
        and a.entity in ('purchase','supplier','supplier_payment','supplier_catalog','supplier_evaluation','purchase_rfq','purchase_contract','purchase_issue','purchase_settings','target')
        ${f.action ? sql`and a.action = ${f.action}` : sql``}
        ${q ? sql`and (coalesce(d.full_number, '') ilike ${q} or coalesce(d.supplier_name, s.name, '') ilike ${q} or coalesce(u.name, '') ilike ${q} or a.data::text ilike ${q})` : sql``}
      order by a.created_at desc limit 1000`);
  }
}

// ─────────────────────────── controlador ───────────────────────────

const today = () => todayIso();
const yearAgo = () => addDays(todayIso(), -365);

@Controller('purchasing')
export class ProcurementController {
  constructor(private readonly svc: ProcurementService) {}

  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.svc.settings(c.companyId);
  }
  @Roles('MANAGER') @Put('settings') saveSettings(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.svc.saveSettings(c, u, dto);
  }

  @Get('dashboard') dashboard(@Company() c: CompanyContext) {
    return this.svc.dashboard(c.companyId, c.role);
  }
  @Get('performance') performance(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.performance(c.companyId, from || yearAgo(), to || today());
  }

  @Get('needs') needs(@Company() c: CompanyContext) {
    return this.svc.needs(c.companyId);
  }
  @Get('forecast') forecast(@Company() c: CompanyContext, @Query('months') months?: string) {
    return this.svc.forecast(c.companyId, Math.min(12, Math.max(1, Number(months) || 3)));
  }

  @Get('catalog') catalog(@Company() c: CompanyContext, @Query('supplierId') supplierId?: string, @Query('q') q?: string) {
    return this.svc.catalog(c.companyId, { supplierId: supplierId || undefined, q: q || undefined });
  }
  @Put('catalog') saveCatalog(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CatalogDto) {
    return this.svc.saveCatalog(c, u, dto);
  }
  @Delete('catalog/:id') removeCatalog(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeCatalog(c, u, id);
  }
  @Get('prices/:supplierId') prices(@Company() c: CompanyContext, @Param('supplierId', ParseUUIDPipe) supplierId: string) {
    return this.svc.prices(c.companyId, supplierId);
  }

  @Get('conditions') conditions(@Company() c: CompanyContext) {
    return this.svc.conditions(c.companyId);
  }
  @Put('conditions/:id') saveConditions(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConditionsDto) {
    return this.svc.saveConditions(c, u, id, dto);
  }

  @Get('evaluation') evaluation(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.evaluation(c.companyId, from || yearAgo(), to || today());
  }
  @Get('evaluations') evaluations(@Company() c: CompanyContext, @Query('supplierId') supplierId?: string) {
    return this.svc.evaluations(c.companyId, supplierId || undefined);
  }
  @Post('evaluations') addEvaluation(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: EvaluationDto) {
    return this.svc.addEvaluation(c, u, dto);
  }

  @Get('rfqs') rfqs(@Company() c: CompanyContext) {
    return this.svc.rfqs(c.companyId);
  }
  @Get('rfqs/:id') rfq(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.rfq(c.companyId, id);
  }
  @Post('rfqs') createRfq(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: RfqDto) {
    return this.svc.createRfq(c, u, dto);
  }
  @Put('rfqs/:id/quotes/:supplierId') saveQuote(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Body() dto: QuoteDto,
  ) {
    return this.svc.saveQuote(c, u, id, supplierId, dto);
  }
  @Post('rfqs/:id/status') rfqStatus(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.svc.rfqStatus(c, u, id, dto.status);
  }
  @Post('rfqs/:id/award') award(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AwardDto) {
    return this.svc.award(c, u, id, dto);
  }

  @Get('contracts') contracts(@Company() c: CompanyContext) {
    return this.svc.contracts(c.companyId);
  }
  @Roles('MANAGER') @Post('contracts') createContract(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ContractDto) {
    return this.svc.saveContract(c, u, dto);
  }
  @Roles('MANAGER') @Put('contracts/:id') updateContract(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContractDto,
  ) {
    return this.svc.saveContract(c, u, dto, id);
  }
  @Roles('MANAGER') @Delete('contracts/:id') removeContract(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeContract(c, u, id);
  }

  @Get('orders') orders(
    @Company() c: CompanyContext,
    @Query('view') view?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('supplierId') supplierId?: string,
  ) {
    return this.svc.orders(c.companyId, { view, from: from || undefined, to: to || undefined, supplierId: supplierId || undefined });
  }
  @Post('orders/:id/stage') stage(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StageDto) {
    return this.svc.setStage(c, u, id, dto);
  }
  @Roles('MANAGER') @Post('orders/:id/approve') approve(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto) {
    return this.svc.approve(c, u, id, dto);
  }
  @Get('approvals') approvals(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.approvals(c, u.id);
  }

  @Get('receptions/pending') pendingReceptions(@Company() c: CompanyContext) {
    return this.svc.pendingReceptions(c.companyId);
  }
  @Get('receptions/check') receptionCheck(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.receptionCheck(c.companyId, from || addDays(todayIso(), -90), to || today());
  }

  @Get('issues/reasons') reasons() {
    return ISSUE_REASONS;
  }
  @Get('issues') issues(@Company() c: CompanyContext, @Query('kind') kind?: string, @Query('status') status?: string, @Query('supplierId') supplierId?: string) {
    return this.svc.issues(c.companyId, { kind: kind || undefined, status: status || undefined, supplierId: supplierId || undefined });
  }
  @Post('issues') addIssue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueDto) {
    return this.svc.addIssue(c, u, dto);
  }
  @Put('issues/:id') updateIssue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IssueUpdateDto) {
    return this.svc.updateIssue(c, u, id, dto);
  }

  @Get('invoices/check') invoiceCheck(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    return this.svc.invoiceCheck(c.companyId, { from: from || addDays(todayIso(), -90), to: to || today(), status: status || undefined });
  }
  @Post('invoices/:id/check') check(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckDto) {
    return this.svc.setChecked(c, u, id, dto);
  }

  @Get('credits') credits(@Company() c: CompanyContext) {
    return this.svc.credits(c.companyId);
  }

  @Get('profitability') profitability(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('dim') dim?: string) {
    return this.svc.profitability(c.companyId, from || `${todayIso().slice(0, 4)}-01-01`, to || today(), dim || 'product');
  }

  @Roles('MANAGER') @Get('audit') audit(
    @Company() c: CompanyContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('action') action?: string,
  ) {
    return this.svc.auditLog(c.companyId, { from: from || addDays(todayIso(), -30), to: to || today(), q: q || undefined, action: action || undefined });
  }
}
