import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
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

@Injectable()
export class ProductsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, q?: string, includeInactive = false) {
    const conds = [eq(products.companyId, companyId)];
    if (!includeInactive) conds.push(eq(products.active, true));
    if (q) {
      const p = likePattern(q);
      conds.push(or(ilike(products.code, p), ilike(products.description, p), ilike(products.barcode, p))!);
    }
    return this.db
      .select({
        product: products,
        taxPercentage: taxRates.percentage,
        taxCode: taxRates.code,
        brandName: brands.name,
        stock: sql<string>`coalesce((select sum(${stockLevels.quantity}) from ${stockLevels} where ${stockLevels.productId} = "products"."id"), 0)`,
      })
      .from(products)
      .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(and(...conds))
      .orderBy(asc(products.code))
      .limit(1000)
      .then((rows) => rows.map((r) => ({ ...r.product, taxPercentage: r.taxPercentage, taxCode: r.taxCode, brandName: r.brandName, stock: r.stock })));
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
  @Get() list(@Company() c: CompanyContext, @Query('q') q?: string, @Query('all') all?: string) {
    return this.svc.list(c.companyId, q, all === '1');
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
