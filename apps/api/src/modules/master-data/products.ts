import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { and, asc, desc, eq, ilike, or, sql, type SQLWrapper } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { likePattern } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, customerPrices, documentLines, products, stockLevels, taxRates } from '../../database/schema';

export class ProductDto {
  @IsString() @Length(1, 60) code: string;
  @IsString() @Length(1, 200) description: string;
  @IsOptional() @IsIn(['P', 'S', 'O', 'E', 'I']) type?: string;
  @IsOptional() @IsString() @Length(1, 10) unit?: string;
  @IsOptional() @IsString() barcode?: string;
  @IsOptional() @IsString() family?: string;
  @IsOptional() @IsUUID() brandId?: string | null;
  @IsNumberString() price: string;
  @IsUUID() taxRateId: string;
  @IsOptional() @IsString() exemptionCode?: string | null;
  @IsOptional() @IsBoolean() trackStock?: boolean;
  @IsOptional() @IsNumberString() minStock?: string;
  @IsOptional() @IsNumberString() averageCost?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}


const ACCENTS = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const PLAIN = 'aaaaaeeeeiiiiooooouuuucn';
const isUuid = (v?: string) => !!v && /^[0-9a-f-]{36}$/i.test(v);
/** minúsculas e sem acentos (em SQL) */
const fold = (col: SQLWrapper) => sql`translate(lower(${col}), ${ACCENTS}, ${PLAIN})`;
/** palavras da pesquisa, em minúsculas e sem acentos */
export const searchWords = (q?: string) =>
  (q ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);

@Injectable()
export class ProductsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /**
   * Artigos. q: cada palavra tem de aparecer no código, na descrição ou no código de barras, por qualquer
   * ordem e sem ligar a acentos ("agua 20" encontra "Água Tónica 20cl").
   * customerId: junta o histórico de compras do cliente e põe primeiro os artigos que ele mais compra.
   */
  list(companyId: string, q?: string, includeInactive = false, customerId?: string) {
    const conds = [eq(products.companyId, companyId)];
    if (!includeInactive) conds.push(eq(products.active, true));
    for (const word of searchWords(q)) {
      const p = likePattern(word);
      conds.push(or(sql`${fold(products.code)} like ${p}`, sql`${fold(products.description)} like ${p}`, ilike(products.barcode, p))!);
    }
    const bought = customerId
      ? sql<number>`(select count(distinct d.id)::int from document_lines l join documents d on d.id = l.document_id
          where l.product_id = "products"."id" and d.company_id = ${companyId} and d.customer_id = ${customerId}
            and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date >= current_date - 365)`
      : sql<number>`0`;
    return this.db
      .select({
        product: products,
        taxPercentage: taxRates.percentage,
        taxCode: taxRates.code,
        brandName: brands.name,
        stock: sql<string>`coalesce((select sum(${stockLevels.quantity}) from ${stockLevels} where ${stockLevels.productId} = "products"."id"), 0)`,
        bought,
      })
      .from(products)
      .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(and(...conds))
      .orderBy(...(customerId ? [desc(bought)] : []), asc(products.code))
      .limit(1000)
      .then(async (rows) => {
        const last = customerId ? await this.lastPurchases(companyId, customerId, rows.filter((r) => r.bought > 0).map((r) => r.product.id)) : new Map();
        return rows.map((r) => ({
          ...r.product,
          taxPercentage: r.taxPercentage,
          taxCode: r.taxCode,
          brandName: r.brandName,
          stock: r.stock,
          history: r.bought > 0 ? { count: r.bought, ...last.get(r.product.id) } : null,
        }));
      });
  }

  /** Última compra de cada artigo pelo cliente (data, quantidade e preço). */
  private async lastPurchases(companyId: string, customerId: string, productIds: string[]) {
    const map = new Map<string, { lastDate: string; lastQty: string; lastPrice: string }>();
    if (!productIds.length) return map;
    const rows = await this.db.execute(sql`
      select distinct on (l.product_id) l.product_id as "productId", d.date as "lastDate", l.quantity as "lastQty", l.unit_price as "lastPrice"
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and d.customer_id = ${customerId} and d.status <> 'A' and d.document_type in ('FT','FS','FR')
        and l.product_id in (${sql.join(productIds.map((id) => sql`${id}::uuid`), sql`, `)})
      order by l.product_id, d.date desc, d.system_entry_date desc`);
    for (const r of ((rows as any).rows ?? rows) as any[]) map.set(r.productId, { lastDate: String(r.lastDate).slice(0, 10), lastQty: r.lastQty, lastPrice: r.lastPrice });
    return map;
  }

  /** Sugestões para um documento: o que o cliente compra mais vezes (últimos 12 meses). */
  async suggestions(companyId: string, customerId: string) {
    return (await this.list(companyId, undefined, false, customerId)).filter((p) => p.history).slice(0, 12);
  }

  async get(companyId: string, id: string) {
    const [p] = await this.db.select().from(products).where(and(eq(products.companyId, companyId), eq(products.id, id)));
    if (!p) throw notFound('Artigo');
    return p;
  }

  private async check(companyId: string, dto: ProductDto) {
    const [t] = await this.db.select().from(taxRates).where(and(eq(taxRates.companyId, companyId), eq(taxRates.id, dto.taxRateId)));
    if (!t) throw bad('Taxa de IVA inválida');
    if ((t.code === 'ISE' || t.code === 'OUT') && !dto.exemptionCode) throw bad('Artigos isentos exigem motivo de isenção');
    if (t.code !== 'ISE' && t.code !== 'OUT') dto.exemptionCode = null;
    if (dto.type && dto.type !== 'P') dto.trackStock = false;
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: ProductDto) {
    await this.check(ctx.companyId, dto);
    const [p] = await this.db.insert(products).values({ ...dto, companyId: ctx.companyId }).returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'product', entityId: p.id });
    return p;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: ProductDto) {
    const current = await this.get(ctx.companyId, id);
    await this.check(ctx.companyId, dto);
    if (dto.code !== current.code) {
      const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(documentLines).where(eq(documentLines.productId, id));
      if (n > 0) throw bad('Não é possível alterar o código de um artigo já usado em documentos');
    }
    const [p] = await this.db.update(products).set({ ...dto, updatedAt: new Date() }).where(eq(products.id, id)).returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'product', entityId: id });
    return p;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.get(ctx.companyId, id);
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(documentLines).where(eq(documentLines.productId, id));
    if (n > 0) {
      await this.db.update(products).set({ active: false }).where(eq(products.id, id));
      return { deactivated: true };
    }
    await this.db.delete(customerPrices).where(eq(customerPrices.productId, id));
    await this.db.delete(products).where(eq(products.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'product', entityId: id });
    return { deleted: true };
  }

  /** Preço a aplicar a um cliente: preço especial > preço base com desconto habitual do cliente. */
  async priceFor(companyId: string, productId: string, customerId?: string) {
    const p = await this.get(companyId, productId);
    if (customerId) {
      const [cp] = await this.db.select().from(customerPrices).where(and(eq(customerPrices.customerId, customerId), eq(customerPrices.productId, productId)));
      if (cp) return { price: cp.price, discountPct: cp.discountPct, special: true };
    }
    return { price: p.price, discountPct: null, special: false };
  }
}

@Controller('products')
export class ProductsController {
  constructor(private readonly svc: ProductsService) {}
  @Get() list(@Company() c: CompanyContext, @Query('q') q?: string, @Query('all') all?: string, @Query('customerId') customerId?: string) {
    return this.svc.list(c.companyId, q, all === '1', isUuid(customerId) ? customerId : undefined);
  }
  @Get('suggestions') suggestions(@Company() c: CompanyContext, @Query('customerId') customerId?: string) {
    return isUuid(customerId) ? this.svc.suggestions(c.companyId, customerId!) : [];
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get(':id/price') price(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('customerId') customerId?: string) {
    return this.svc.priceFor(c.companyId, id, customerId || undefined);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ProductDto) {
    return this.svc.create(c, u, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
}
