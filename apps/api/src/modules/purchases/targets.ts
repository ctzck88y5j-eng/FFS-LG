import { Body, Controller, Delete, Get, Injectable, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import Decimal from 'decimal.js';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, salespeople, productFamilies, products, suppliers, targets } from '../../database/schema';
import { inList } from '../analytics/common';
import { buildTree, subtreeIds } from '../master-data/families';

type Kind = 'PURCHASE' | 'SALES';
type Target = typeof targets.$inferSelect;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const r2 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const num = (v: unknown) => Number(v) || 0;

export class TargetDto {
  @IsString() @Length(1, 200) name: string;
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
  @IsOptional() @IsIn(['VALUE', 'QTY']) measure?: string;
  @IsNumberString() amount: string;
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
type Scope = { supplierIds: string[]; familyIds: string[]; brandIds: string[]; productIds: string[]; salespersonIds: string[] };

@Injectable()
export class TargetsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async expand(companyId: string, t: Pick<Target, 'supplierIds' | 'familyIds' | 'brandIds' | 'productIds'> & { salespersonIds?: string[] }): Promise<Scope> {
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
    return { supplierIds: t.supplierIds, familyIds, brandIds, productIds: t.productIds, salespersonIds: t.salespersonIds ?? [] };
  }

  /** Condições sobre o artigo (p) e, nas compras, o fornecedor do documento (d) */
  private conds(kind: Kind, s: Scope) {
    const c: SQL[] = [];
    if (s.productIds.length) c.push(sql`l.product_id in (${inList(s.productIds)})`);
    if (s.familyIds.length) c.push(sql`p.family_id in (${inList(s.familyIds)})`);
    if (s.brandIds.length) c.push(sql`p.brand_id in (${inList(s.brandIds)})`);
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
  async actuals(companyId: string, kind: Kind, s: Scope, year: number) {
    const where = sql.join([sql`d.company_id = ${companyId}`, sql`extract(year from d.date) = ${year}`, ...this.conds(kind, s)], sql` and `);
    const q =
      kind === 'PURCHASE'
        ? sql`select extract(month from d.date)::int m,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'VNC' then -1 else 1 end) * l.quantity * l.unit_factor) q
            from purchase_documents d join purchase_lines l on l.document_id = d.id left join products p on p.id = l.product_id
            where d.status <> 'A' and d.document_type in ('VFT','VNC') and ${where} group by 1`
        : sql`select extract(month from d.date)::int m,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.net_amount) v,
              sum((case when d.document_type = 'NC' then -1 else 1 end) * l.quantity * l.unit_factor) q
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

  /** Repartição mensal: igual, pela sazonalidade do ano anterior, ou manual */
  private async monthly(companyId: string, kind: Kind, dto: TargetDto, s: Scope) {
    const total = new Decimal(dto.amount);
    if (dto.split === 'MANUAL') {
      if (dto.monthly?.length !== 12) throw bad('Indique os 12 valores mensais');
      return dto.monthly.map((v) => r2(v).toFixed(2));
    }
    let weights = Array(12).fill(1);
    if (dto.split === 'LAST_YEAR') {
      const a = await this.actuals(companyId, kind, s, dto.year - 1);
      const base = (dto.measure === 'QTY' ? a.qty : a.value).map((v) => Math.max(0, v));
      if (base.reduce((x, y) => x + y, 0) > 0) weights = base;
    }
    const sumW = weights.reduce((x, y) => x + y, 0);
    const out = weights.map((w) => r2(total.mul(w).div(sumW)));
    // acerto de arredondamento no último mês
    out[11] = out[11].plus(total.minus(out.reduce((x, y) => x.plus(y), new Decimal(0))));
    return out.map((v) => v.toFixed(2));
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

  private summary(t: Target, actual: number[]) {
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

  async list(companyId: string, kind: Kind, year: number) {
    const rows = await this.db
      .select()
      .from(targets)
      .where(and(eq(targets.companyId, companyId), eq(targets.kind, kind), eq(targets.year, year)))
      .orderBy(desc(targets.amount));
    const out = [];
    for (const t of rows) {
      const a = await this.actuals(companyId, kind, await this.expand(companyId, t), t.year);
      out.push({ ...t, ...this.summary(t, t.measure === 'QTY' ? a.qty : a.value), scope: await this.scopeLabel(companyId, t) });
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
    const cur = await this.actuals(companyId, kind, scope, t.year);
    const prev = await this.actuals(companyId, kind, scope, t.year - 1);
    const pick = (a: { value: number[]; qty: number[] }) => (t.measure === 'QTY' ? a.qty : a.value);
    const actual = pick(cur);
    const last = pick(prev);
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
      products: t.productIds.length
        ? await this.db
            .select({ id: products.id, code: products.code, description: products.description })
            .from(products)
            .where(sql`${products.id} in (${inList(t.productIds)}) and ${products.companyId} = ${companyId}`)
        : [],
    };
    return {
      ...t,
      ...this.summary(t, actual),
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
    if (new Decimal(dto.amount).lte(0)) throw bad('O objetivo tem de ser maior que zero');
    const base = {
      supplierIds: dto.supplierIds ?? [],
      familyIds: dto.familyIds ?? [],
      brandIds: dto.brandIds ?? [],
      productIds: dto.productIds ?? [],
      salespersonIds: kind === 'SALES' ? (dto.salespersonIds ?? []) : [],
    };
    const monthly = await this.monthly(companyId, kind, dto, await this.expand(companyId, base));
    const amount = dto.split === 'MANUAL' ? monthly.reduce((a, b) => a.plus(b), new Decimal(0)).toFixed(2) : r2(dto.amount).toFixed(2);
    return { ...base, name: dto.name.trim(), year: dto.year, measure: dto.measure ?? 'VALUE', split: dto.split ?? 'EQUAL', amount, monthly, notes: dto.notes ?? '' };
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
    const values = {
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
