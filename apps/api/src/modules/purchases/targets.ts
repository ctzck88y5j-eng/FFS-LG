import { Body, Controller, Delete, Get, Injectable, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, partners, salespeople, productFamilies, products, suppliers, targets, type TargetGoal } from '../../database/schema';
import { canonicalUnit } from '../../common/units';
import { inList } from '../analytics/common';
import { buildTree, subtreeIds } from '../master-data/families';

type Kind = 'PURCHASE' | 'SALES';
type Target = typeof targets.$inferSelect;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const r2 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const num = (v: unknown) => Number(v) || 0;

export class GoalDto {
  @IsIn(['VALUE', 'QTY', 'CUSTOMERS']) measure: 'VALUE' | 'QTY' | 'CUSTOMERS';
  /** Anual (período Y; nos clientes, sempre o objetivo do ano) */
  @IsOptional() @IsNumberString() amount?: string;
  /** Período M: 12 valores */
  @IsOptional() @IsArray() @IsNumberString({}, { each: true }) monthly?: string[];
  /** Período Q: 4 valores */
  @IsOptional() @IsArray() @IsNumberString({}, { each: true }) quarterly?: string[];
}

export class TargetDto {
  @IsString() @Length(1, 200) name: string;
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
  /** M: mês a mês · Q: por trimestre · Y: anual (repartido pelos meses) */
  @IsOptional() @IsIn(['M', 'Q', 'Y']) period?: 'M' | 'Q' | 'Y';
  /** Medidas: valor e/ou quantidade e/ou n.º de clientes compradores */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => GoalDto) goals?: GoalDto[];
  /** Unidade da quantidade (ex.: CX); vazio = unidade base */
  @IsOptional() @IsString() @Length(0, 10) qtyUnit?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) partnerIds?: string[];
  // forma antiga (uma só medida)
  @IsOptional() @IsIn(['VALUE', 'QTY']) measure?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsIn(['EQUAL', 'LAST_YEAR', 'MANUAL']) split?: string;
  /** Com split MANUAL: 12 valores */
  @IsOptional() @IsArray() @IsNumberString({}, { each: true }) monthly?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) supplierIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) familyIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) brandIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) productIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) salespersonIds?: string[];
  @IsOptional() @IsString() notes?: string;
}

export class ToSalesDto {
  /** Incremento sobre o objetivo de compra (%), 0 = sem incremento */
  @IsNumberString() incrementPct: string;
  @IsOptional() @IsString() @Length(1, 200) name?: string;
}

/** Âmbito de um objetivo, já expandido (subfamílias, sub-marcas) */
type Scope = { supplierIds: string[]; familyIds: string[]; brandIds: string[]; productIds: string[]; salespersonIds: string[]; partnerIds: string[] };
type Measure = TargetGoal['measure'];
const ORDER: Measure[] = ['VALUE', 'QTY', 'CUSTOMERS'];
const QUARTERS = ['1.º trim.', '2.º trim.', '3.º trim.', '4.º trim.'];
const sumQ = (m: number[]) => [0, 1, 2, 3].map((q) => m.slice(q * 3, q * 3 + 3).reduce((a, b) => a + b, 0));
const round2 = (v: number) => Math.round(v * 100) / 100;
/** Os objetivos antigos (antes das várias medidas) */
const goalsOf = (t: Target): TargetGoal[] => (t.goals?.length ? t.goals : [{ measure: t.measure as Measure, amount: t.amount, monthly: t.monthly }]);

@Injectable()
export class TargetsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async expand(
    companyId: string,
    t: Pick<Target, 'supplierIds' | 'familyIds' | 'brandIds' | 'productIds'> & { salespersonIds?: string[]; partnerIds?: string[] },
  ): Promise<Scope> {
    let familyIds: string[] = [];
    if (t.familyIds.length) {
      const tree = buildTree(await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId)));
      familyIds = [...new Set(t.familyIds.flatMap((id) => subtreeIds(tree, id)))];
    }
    let brandIds: string[] = [];
    if (t.brandIds.length) {
      const all = await this.db.select({ id: brands.id, parentId: brands.parentId }).from(brands).where(eq(brands.companyId, companyId));
      brandIds = [...t.brandIds];
      for (let i = 0; i < brandIds.length; i++) for (const b of all) if (b.parentId === brandIds[i] && !brandIds.includes(b.id)) brandIds.push(b.id);
    }
    return { supplierIds: t.supplierIds, familyIds, brandIds, productIds: t.productIds, salespersonIds: t.salespersonIds ?? [], partnerIds: t.partnerIds ?? [] };
  }

  /** Condições sobre o artigo (p) e, nas compras, o fornecedor do documento (d) */
  private conds(kind: Kind, s: Scope) {
    const c: SQL[] = [];
    if (s.productIds.length) c.push(sql`l.product_id in (${inList(s.productIds)})`);
    if (s.familyIds.length) c.push(sql`p.family_id in (${inList(s.familyIds)})`);
    if (s.brandIds.length) c.push(sql`p.brand_id in (${inList(s.brandIds)})`);
    if (s.partnerIds.length) c.push(sql`p.partner_id in (${inList(s.partnerIds)})`);
    if (kind === 'SALES' && s.salespersonIds.length) c.push(sql`d.salesperson_id in (${inList(s.salespersonIds)})`);
    if (s.supplierIds.length) {
      if (kind === 'PURCHASE') c.push(sql`d.supplier_id in (${inList(s.supplierIds)})`);
      // vendas: artigos desses fornecedores (referência de compra ou já comprados a eles)
      else
        c.push(sql`(l.product_id in (select product_id from supplier_products where supplier_id in (${inList(s.supplierIds)}))
          or l.product_id in (select pl.product_id from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id where pd.supplier_id in (${inList(s.supplierIds)})))`);
    }
    return c;
  }

  /** Realizado por mês (valor s/ IVA e quantidade em unidades base) */
  async actuals(companyId: string, kind: Kind, s: Scope, year: number, qtyUnit = '') {
    // quantidade na unidade pedida (ex.: caixas): unidades base ÷ unidades base por caixa do artigo
    const u = canonicalUnit(qtyUnit);
    const per = u
      ? sql`nullif(coalesce((select (x->>'factor')::numeric from jsonb_array_elements(p.units) x where upper(x->>'unit') = ${u} limit 1), case when upper(p.unit) = ${u} then 1 end), 0)`
      : sql`1`;
    const where = sql.join([sql`d.company_id = ${companyId}`, sql`extract(year from d.date) = ${year}`, ...this.conds(kind, s)], sql` and `);
    const q =
      kind === 'PURCHASE'
        ? sql`select extract(month from d.date)::int m,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.quantity * l.unit_factor / ${per}) q
            from purchase_documents d join purchase_lines l on l.document_id = d.id left join products p on p.id = l.product_id
            where d.status <> 'A' and d.document_type in ('VFT','VNC') and ${where} group by 1`
        : sql`select extract(month from d.date)::int m,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.quantity * l.unit_factor / ${per}) q
            from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
            where d.status <> 'A' and d.document_type in ('FT','FS','FR','NC') and ${where} group by 1`;
    const rows = (await this.db.execute(q)).rows as Array<{ m: number; v: string; q: string }>;
    const value = Array(12).fill(0);
    const qty = Array(12).fill(0);
    for (const r of rows) {
      value[r.m - 1] = num(r.v);
      qty[r.m - 1] = num(r.q);
    }
    return { value, qty };
  }

  /** Clientes compradores (diferentes) por mês, por trimestre e no ano — não se somam entre períodos */
  async customers(companyId: string, s: Scope, year: number) {
    const where = sql.join([sql`d.company_id = ${companyId}`, sql`extract(year from d.date) = ${year}`, ...this.conds('SALES', s)], sql` and `);
    const rows = (
      await this.db.execute(sql`
      with c as (
        select d.customer_id, extract(month from d.date)::int m,
          sum((case when d.document_type = 'NC' then -1 else 1 end) * l.net_amount) v
        from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
        where d.status <> 'A' and d.document_type in ('FT','FS','FR','NC') and d.customer_id is not null and ${where}
        group by 1, 2)
      select 'm' k, m p, count(distinct customer_id) filter (where v > 0)::int n from c group by m
      union all select 'q', (m - 1) / 3 + 1, count(distinct customer_id)::int from (select customer_id, m from c where v > 0) x group by (m - 1) / 3 + 1
      union all select 'y', 0, count(distinct customer_id)::int from (select customer_id from c group by customer_id having sum(v) > 0) y`)
    ).rows as Array<{ k: string; p: number; n: number }>;
    const monthly = Array(12).fill(0);
    const quarterly = Array(4).fill(0);
    let total = 0;
    for (const r of rows) {
      if (r.k === 'm') monthly[r.p - 1] = r.n;
      else if (r.k === 'q') quarterly[r.p - 1] = r.n;
      else total = r.n;
    }
    return { monthly, quarterly, year: total };
  }

  /** Reparte um total por meses com pesos (acerto de arredondamento no último) */
  private spread(total: Decimal, weights: number[]) {
    const w = weights.reduce((x, y) => x + y, 0) > 0 ? weights : weights.map(() => 1);
    const sumW = w.reduce((x, y) => x + y, 0);
    const out = w.map((x) => r2(total.mul(x).div(sumW)));
    out[out.length - 1] = out[out.length - 1].plus(total.minus(out.reduce((x, y) => x.plus(y), new Decimal(0))));
    return out;
  }

  /**
   * Valores mensais de uma medida somável (valor ou quantidade): mês a mês (M), por trimestre repartido
   * pelos 3 meses (Q) ou anual repartido pelo ano (Y), igual ou pela sazonalidade do ano anterior.
   */
  private async monthlyOf(companyId: string, kind: Kind, dto: TargetDto, g: GoalDto, s: Scope, period: 'M' | 'Q' | 'Y') {
    const label = g.measure === 'VALUE' ? 'valor' : 'quantidade';
    if (period === 'M') {
      if (g.monthly?.length !== 12) throw bad(`Indique os 12 valores mensais (${label})`);
      return g.monthly.map((v) => r2(v || 0));
    }
    let weights = Array(12).fill(1);
    if (dto.split === 'LAST_YEAR') {
      const a = await this.actuals(companyId, kind, s, dto.year - 1, dto.qtyUnit);
      weights = (g.measure === 'QTY' ? a.qty : a.value).map((v) => Math.max(0, v));
    }
    if (period === 'Q') {
      if (g.quarterly?.length !== 4) throw bad(`Indique os 4 valores trimestrais (${label})`);
      return [0, 1, 2, 3].flatMap((q) => this.spread(new Decimal(g.quarterly![q] || 0), weights.slice(q * 3, q * 3 + 3)));
    }
    if (!g.amount) throw bad(`Indique o objetivo anual (${label})`);
    return this.spread(new Decimal(g.amount), weights);
  }

  /** Meses decorridos do ano (para o objetivo «até hoje») */
  private elapsed(year: number) {
    const today = todayIso();
    const y = Number(today.slice(0, 4));
    if (year < y) return 12;
    if (year > y) return 0;
    const m = Number(today.slice(5, 7));
    const d = Number(today.slice(8, 10));
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return m - 1 + d / dim; // mês corrente proporcional
  }

  private summary(t: Pick<Target, 'year' | 'monthly' | 'amount'>, actual: number[]) {
    const monthly = t.monthly.map(num);
    const e = this.elapsed(t.year);
    const full = Math.floor(e);
    const expected = monthly.slice(0, full).reduce((a, b) => a + b, 0) + (full < 12 ? (monthly[full] ?? 0) * (e - full) : 0);
    const ytd = actual.reduce((a, b) => a + b, 0);
    const amount = num(t.amount);
    const forecast = e > 0 ? (e >= 12 ? ytd : (ytd / e) * 12) : 0;
    return {
      actual: Math.round(ytd * 100) / 100,
      expected: Math.round(expected * 100) / 100,
      attainmentPct: amount ? Math.round((ytd / amount) * 1000) / 10 : null,
      paceRatio: expected ? Math.round((ytd / expected) * 1000) / 10 : null,
      forecast: Math.round(forecast * 100) / 100,
      gap: Math.round((amount - ytd) * 100) / 100,
    };
  }

  /** Resumo de cada medida do objetivo (realizado, % atingida, ritmo e previsão) */
  private async goalSummaries(companyId: string, kind: Kind, t: Target, scope: Scope) {
    const goals = goalsOf(t);
    const a = goals.some((g) => g.measure !== 'CUSTOMERS') ? await this.actuals(companyId, kind, scope, t.year, t.qtyUnit) : null;
    const c = goals.some((g) => g.measure === 'CUSTOMERS') ? await this.customers(companyId, scope, t.year) : null;
    return goals.map((g) => {
      if (g.measure === 'CUSTOMERS') {
        const amount = num(g.amount);
        return {
          measure: g.measure,
          amount,
          actual: c!.year,
          expected: null,
          attainmentPct: amount ? round2((c!.year / amount) * 100) : null,
          paceRatio: null,
          forecast: null,
          gap: amount - c!.year,
        };
      }
      return { measure: g.measure, amount: num(g.amount), ...this.summary({ year: t.year, monthly: g.monthly, amount: g.amount }, g.measure === 'QTY' ? a!.qty : a!.value) };
    });
  }

  async list(companyId: string, kind: Kind, year: number) {
    const rows = await this.db
      .select()
      .from(targets)
      .where(and(eq(targets.companyId, companyId), eq(targets.kind, kind), eq(targets.year, year)))
      .orderBy(desc(targets.amount));
    const out = [];
    for (const t of rows) {
      const goals = await this.goalSummaries(companyId, kind, t, await this.expand(companyId, t));
      const { measure: _m, amount: _a, ...first } = goals[0];
      out.push({ ...t, ...first, goalsView: goals, scope: await this.scopeLabel(companyId, t) });
    }
    const linked =
      kind === 'PURCHASE'
        ? await this.db
            .select({ id: targets.id, sourceTargetId: targets.sourceTargetId, name: targets.name, amount: targets.amount, incrementPct: targets.incrementPct })
            .from(targets)
            .where(and(eq(targets.companyId, companyId), eq(targets.kind, 'SALES')))
        : [];
    return out.map((t) => ({ ...t, salesTarget: linked.find((l) => l.sourceTargetId === t.id) ?? null }));
  }

  /** Descrição legível do âmbito (fornecedores, famílias, marcas, artigos) */
  private async scopeLabel(companyId: string, t: Target) {
    const parts: string[] = [];
    const names = async (table: any, ids: string[], col: any) =>
      ids.length
        ? (
            await this.db
              .select({ n: col })
              .from(table)
              .where(sql`${table.id} in (${inList(ids)}) and ${table.companyId} = ${companyId}`)
          ).map((r: any) => r.n)
        : [];
    const sup = await names(suppliers, t.supplierIds, suppliers.name);
    const fam = await names(productFamilies, t.familyIds, productFamilies.name);
    const br = await names(brands, t.brandIds, brands.name);
    const pr = await names(products, t.productIds, products.description);
    const sp = await names(salespeople, t.salespersonIds ?? [], salespeople.name);
    const pa = await names(partners, t.partnerIds ?? [], partners.name);
    if (pa.length) parts.push(`Parceiro: ${pa.join(', ')}`);
    if (sp.length) parts.push(`Vendedor: ${sp.join(', ')}`);
    if (sup.length) parts.push(`Fornecedor: ${sup.join(', ')}`);
    if (fam.length) parts.push(`Família: ${fam.join(', ')}`);
    if (br.length) parts.push(`Marca: ${br.join(', ')}`);
    if (pr.length) parts.push(pr.length > 3 ? `${pr.length} artigos` : `Artigo: ${pr.join(', ')}`);
    return parts.join(' · ') || 'Todos os artigos';
  }

  async get(companyId: string, kind: Kind, id: string) {
    const [t] = await this.db
      .select()
      .from(targets)
      .where(and(eq(targets.companyId, companyId), eq(targets.id, id), eq(targets.kind, kind)));
    if (!t) throw notFound('Objetivo');
    const scope = await this.expand(companyId, t);
    const cur = await this.actuals(companyId, kind, scope, t.year, t.qtyUnit);
    const prev = await this.actuals(companyId, kind, scope, t.year - 1, t.qtyUnit);
    const goals = goalsOf(t);
    const hasC = goals.some((g) => g.measure === 'CUSTOMERS');
    const cCur = hasC ? await this.customers(companyId, scope, t.year) : null;
    const cPrev = hasC ? await this.customers(companyId, scope, t.year - 1) : null;
    const pick = (a: { value: number[]; qty: number[] }, c: { monthly: number[] } | null) => (t.measure === 'QTY' ? a.qty : t.measure === 'CUSTOMERS' ? c!.monthly : a.value);
    // detalhe por medida: meses, trimestres e ano (valor e quantidade somam; clientes contam-se em cada período)
    const goalDetails = goals.map((g) => {
      const isC = g.measure === 'CUSTOMERS';
      const act = isC ? cCur!.monthly : g.measure === 'QTY' ? cur.qty : cur.value;
      const ly = isC ? cPrev!.monthly : g.measure === 'QTY' ? prev.qty : prev.value;
      const tm = g.monthly.map(num);
      const tq = isC ? (g.quarterly ?? []).map(num) : sumQ(tm);
      return {
        measure: g.measure,
        months: MONTHS.map((label, i) => ({ label, target: tm.length ? tm[i] : null, actual: round2(act[i]), lastYear: round2(ly[i]) })),
        quarters: QUARTERS.map((label, q) => ({
          label,
          target: tq.length ? round2(tq[q]) : null,
          actual: round2(isC ? cCur!.quarterly[q] : sumQ(act)[q]),
          lastYear: round2(isC ? cPrev!.quarterly[q] : sumQ(ly)[q]),
        })),
        year: { target: num(g.amount), actual: round2(isC ? cCur!.year : act.reduce((a, b) => a + b, 0)), lastYear: round2(isC ? cPrev!.year : ly.reduce((a, b) => a + b, 0)) },
      };
    });
    const summaries = await this.goalSummaries(companyId, kind, t, scope);
    // artigos vendidos/comprados sem a unidade da quantidade (ex.: sem caixa definida): não entram na quantidade
    let missingUnit: string[] = [];
    if (t.qtyUnit && goals.some((g) => g.measure === 'QTY')) {
      const u = t.qtyUnit;
      const w = sql.join([sql`d.company_id = ${companyId}`, sql`extract(year from d.date) = ${t.year}`, ...this.conds(kind, scope)], sql` and `);
      const tbl = kind === 'PURCHASE' ? sql`purchase_documents d join purchase_lines l` : sql`documents d join document_lines l`;
      missingUnit = (
        (
          await this.db.execute(sql`select distinct p.code from ${tbl} on l.document_id = d.id join products p on p.id = l.product_id
            where d.status <> 'A' and ${w} and upper(p.unit) <> ${u}
              and not exists (select 1 from jsonb_array_elements(p.units) x where upper(x->>'unit') = ${u}) order by 1 limit 50`)
        ).rows as Array<{ code: string }>
      ).map((r) => r.code);
    }
    const actual = pick(cur, cCur);
    const last = pick(prev, cPrev);
    let cum = 0;
    let cumT = 0;
    const months = MONTHS.map((label, i) => {
      cum += actual[i];
      cumT += num(t.monthly[i]);
      return {
        month: i + 1,
        label,
        target: num(t.monthly[i]),
        actual: Math.round(actual[i] * 100) / 100,
        lastYear: Math.round(last[i] * 100) / 100,
        pct: num(t.monthly[i]) ? Math.round((actual[i] / num(t.monthly[i])) * 1000) / 10 : null,
        cumTarget: Math.round(cumT * 100) / 100,
        cumActual: Math.round(cum * 100) / 100,
      };
    });
    // artigos que mais contribuem
    const where = sql.join([sql`d.company_id = ${companyId}`, sql`extract(year from d.date) = ${t.year}`, ...this.conds(kind, scope)], sql` and `);
    const top =
      kind === 'PURCHASE'
        ? sql`select coalesce(p.code, l.product_code) code, coalesce(p.description, l.description) description,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.quantity * l.unit_factor) q
            from purchase_documents d join purchase_lines l on l.document_id = d.id left join products p on p.id = l.product_id
            where d.status <> 'A' and d.document_type in ('VFT','VNC') and ${where} group by 1, 2 order by 3 desc limit 25`
        : sql`select coalesce(p.code, l.product_code) code, coalesce(p.description, l.description) description,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.quantity * l.unit_factor) q
            from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
            where d.status <> 'A' and d.document_type in ('FT','FS','FR','NC') and ${where} group by 1, 2 order by 3 desc limit 25`;
    const products_ = ((await this.db.execute(top)).rows as any[]).map((r) => ({ code: r.code, description: r.description, value: num(r.v), qty: num(r.q) }));
    const lastYearTotal = last.reduce((a, b) => a + b, 0);
    let source: Target | null = null;
    if (t.sourceTargetId) [source] = await this.db.select().from(targets).where(eq(targets.id, t.sourceTargetId));
    const [linked] = kind === 'PURCHASE' ? await this.db.select().from(targets).where(eq(targets.sourceTargetId, t.id)) : [];
    const refs = {
      suppliers: t.supplierIds.length
        ? await this.db
            .select({ id: suppliers.id, name: suppliers.name })
            .from(suppliers)
            .where(sql`${suppliers.id} in (${inList(t.supplierIds)}) and ${suppliers.companyId} = ${companyId}`)
        : [],
      partners: t.partnerIds?.length
        ? await this.db
            .select({ id: partners.id, name: partners.name })
            .from(partners)
            .where(sql`${partners.id} in (${inList(t.partnerIds)}) and ${partners.companyId} = ${companyId}`)
        : [],
      products: t.productIds.length
        ? await this.db
            .select({ id: products.id, code: products.code, description: products.description })
            .from(products)
            .where(sql`${products.id} in (${inList(t.productIds)}) and ${products.companyId} = ${companyId}`)
        : [],
    };
    const { measure: _m, amount: _a, ...first } = summaries[0];
    return {
      ...t,
      ...first,
      goalsView: summaries,
      goalDetails,
      missingUnit,
      refs,
      scope: await this.scopeLabel(companyId, t),
      lastYearTotal: Math.round(lastYearTotal * 100) / 100,
      growthVsLastYearPct: lastYearTotal ? Math.round(((num(t.amount) - lastYearTotal) / lastYearTotal) * 1000) / 10 : null,
      months,
      products: products_,
      source: source ? { id: source.id, name: source.name, amount: source.amount } : null,
      salesTarget: linked ? { id: linked.id, name: linked.name, amount: linked.amount, incrementPct: linked.incrementPct } : null,
    };
  }

  private async values(companyId: string, kind: Kind, dto: TargetDto) {
    const period = dto.period ?? (dto.split === 'MANUAL' ? 'M' : 'Y');
    const base = {
      supplierIds: dto.supplierIds ?? [],
      familyIds: dto.familyIds ?? [],
      brandIds: dto.brandIds ?? [],
      productIds: dto.productIds ?? [],
      salespersonIds: kind === 'SALES' ? (dto.salespersonIds ?? []) : [],
      partnerIds: dto.partnerIds ?? [],
    };
    const scope = await this.expand(companyId, base);
    // forma antiga: uma medida com amount/monthly
    const input: GoalDto[] = dto.goals?.length ? dto.goals : [{ measure: (dto.measure ?? 'VALUE') as Measure, amount: dto.amount, monthly: dto.monthly }];
    const seen = new Set<string>();
    const goals: TargetGoal[] = [];
    for (const g of [...input].sort((a, b) => ORDER.indexOf(a.measure) - ORDER.indexOf(b.measure))) {
      if (seen.has(g.measure)) throw bad('Cada medida só pode aparecer uma vez no objetivo');
      seen.add(g.measure);
      if (g.measure === 'CUSTOMERS') {
        if (kind !== 'SALES') throw bad('O n.º de clientes compradores só existe nos objetivos de vendas');
        // clientes diferentes não se somam: cada período tem o seu valor e o ano o seu
        const monthly = period === 'M' ? (g.monthly ?? []).map((v) => String(Math.round(num(v)))) : [];
        const quarterly = period === 'Q' ? (g.quarterly ?? []).map((v) => String(Math.round(num(v)))) : [];
        if (period === 'M' && monthly.length !== 12) throw bad('Indique os 12 valores mensais (clientes)');
        if (period === 'Q' && quarterly.length !== 4) throw bad('Indique os 4 valores trimestrais (clientes)');
        const parts = [...monthly, ...quarterly].map(Number);
        const amount = Math.round(num(g.amount)) || (parts.length ? Math.max(...parts) : 0);
        if (amount <= 0) throw bad('Indique o n.º de clientes compradores do ano');
        goals.push({ measure: 'CUSTOMERS', amount: String(amount), monthly, ...(quarterly.length ? { quarterly } : {}) });
        continue;
      }
      const m = await this.monthlyOf(companyId, kind, dto, g, scope, period);
      const total = m.reduce((a, b) => a.plus(b), new Decimal(0));
      if (total.lte(0)) throw bad(`O objetivo de ${g.measure === 'VALUE' ? 'valor' : 'quantidade'} tem de ser maior que zero`);
      goals.push({ measure: g.measure, amount: total.toFixed(2), monthly: m.map((v) => v.toFixed(2)), quarterly: sumQ(m.map(Number)).map((v) => v.toFixed(2)) });
    }
    if (!goals.length) throw bad('Escolha pelo menos uma medida: valor, quantidade ou clientes compradores');
    const first = goals[0];
    return {
      ...base,
      name: dto.name.trim(),
      year: dto.year,
      period,
      qtyUnit: canonicalUnit(dto.qtyUnit ?? ''),
      goals,
      // espelho da primeira medida (orçamentos e dashboards)
      measure: first.measure,
      amount: r2(first.amount).toFixed(2),
      monthly: first.monthly.length === 12 ? first.monthly : Array(12).fill('0.00'),
      split: period === 'M' ? 'MANUAL' : (dto.split ?? 'EQUAL'),
      notes: dto.notes ?? '',
    };
  }

  async create(ctx: CompanyContext, user: AuthUser, kind: Kind, dto: TargetDto) {
    const v = await this.values(ctx.companyId, kind, dto);
    const [t] = await this.db
      .insert(targets)
      .values({ ...v, kind, companyId: ctx.companyId, createdBy: user.id })
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'target', entityId: t.id, data: { kind, name: t.name } });
    return t;
  }

  async update(ctx: CompanyContext, user: AuthUser, kind: Kind, id: string, dto: TargetDto) {
    await this.get(ctx.companyId, kind, id);
    const v = await this.values(ctx.companyId, kind, dto);
    const [t] = await this.db
      .update(targets)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(targets.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'target', entityId: id });
    return t;
  }

  async remove(ctx: CompanyContext, user: AuthUser, kind: Kind, id: string) {
    await this.get(ctx.companyId, kind, id);
    await this.db.update(targets).set({ sourceTargetId: null }).where(eq(targets.sourceTargetId, id));
    await this.db.delete(targets).where(eq(targets.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'target', entityId: id });
    return { ok: true };
  }

  /**
   * Transporta um objetivo de compra para as vendas (mesmo âmbito e repartição), com ou sem incremento.
   * Se já foi transportado, atualiza o objetivo de vendas ligado.
   */
  async toSales(ctx: CompanyContext, user: AuthUser, id: string, dto: ToSalesDto) {
    const [src] = await this.db
      .select()
      .from(targets)
      .where(and(eq(targets.companyId, ctx.companyId), eq(targets.id, id), eq(targets.kind, 'PURCHASE')));
    if (!src) throw notFound('Objetivo de compra');
    const inc = new Decimal(dto.incrementPct);
    if (inc.lt(-100)) throw bad('Incremento inválido');
    const f = inc.plus(100).div(100);
    const total = r2(new Decimal(src.amount).mul(f));
    const m = src.monthly.map((v) => r2(new Decimal(v).mul(f)));
    m[11] = m[11].plus(total.minus(m.reduce((a, b) => a.plus(b), new Decimal(0)))); // acerto de arredondamento
    const monthly = m.map((v) => v.toFixed(2));
    const goals = goalsOf(src).map((g) => {
      if (g.measure === 'CUSTOMERS') return g;
      const gm = g.monthly.map((v) => r2(new Decimal(v).mul(f)));
      const gt = r2(new Decimal(g.amount).mul(f));
      gm[11] = gm[11].plus(gt.minus(gm.reduce((a, b) => a.plus(b), new Decimal(0))));
      return { ...g, amount: gt.toFixed(2), monthly: gm.map((v) => v.toFixed(2)), quarterly: sumQ(gm.map(Number)).map((v) => v.toFixed(2)) };
    });
    const values = {
      goals,
      period: src.period,
      qtyUnit: src.qtyUnit,
      partnerIds: src.partnerIds,
      name: dto.name?.trim() || `${src.name} (vendas${inc.isZero() ? '' : ` +${inc.toString()}%`})`,
      year: src.year,
      measure: src.measure,
      split: 'MANUAL',
      monthly,
      amount: total.toFixed(2),
      supplierIds: src.supplierIds,
      familyIds: src.familyIds,
      brandIds: src.brandIds,
      productIds: src.productIds,
      sourceTargetId: src.id,
      incrementPct: inc.toFixed(2),
    };
    const [ex] = await this.db
      .select()
      .from(targets)
      .where(and(eq(targets.sourceTargetId, src.id), eq(targets.kind, 'SALES')));
    const [t] = ex
      ? await this.db
          .update(targets)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(targets.id, ex.id))
          .returning()
      : await this.db
          .insert(targets)
          .values({ ...values, kind: 'SALES', companyId: ctx.companyId, createdBy: user.id, notes: `Criado a partir do objetivo de compra «${src.name}»` })
          .returning();
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: ex ? 'UPDATE' : 'CREATE',
      entity: 'target',
      entityId: t.id,
      data: { from: src.id, incrementPct: values.incrementPct },
    });
    return { ...t, updated: !!ex };
  }
}

function controllerFor(kind: Kind) {
  const path = kind === 'PURCHASE' ? 'purchase-targets' : 'sales-targets';
  @Controller(path)
  class TargetsController {
    constructor(readonly svc: TargetsService) {}
    @Get() list(@Company() c: CompanyContext, @Query('year', ParseIntPipe) year: number) {
      return this.svc.list(c.companyId, kind, year);
    }
    @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
      return this.svc.get(c.companyId, kind, id);
    }
    @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TargetDto) {
      return this.svc.create(c, u, kind, dto);
    }
    @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TargetDto) {
      return this.svc.update(c, u, kind, id, dto);
    }
    @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
      return this.svc.remove(c, u, kind, id);
    }
  }
  return TargetsController;
}

export const PurchaseTargetsController = controllerFor('PURCHASE');
export const SalesTargetsController = controllerFor('SALES');

@Controller('purchase-targets')
export class PurchaseTargetsToSalesController {
  constructor(private readonly svc: TargetsService) {}
  /** Transportar para as vendas, com ou sem incremento */
  @Roles('MANAGER') @Post(':id/to-sales') toSales(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ToSalesDto) {
    return this.svc.toSales(c, u, id, dto);
  }
}
