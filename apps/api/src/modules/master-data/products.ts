import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQLWrapper } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { likePattern, todayIso } from '../../common/util';
import { resolvePrices } from '../sales/pricing';
import { canonicalUnit, catalogUnit, normalizeUnits } from '../../common/units';
import { changedUnits, usedUnits, LOCK_HINT, productUsed } from '../../common/product-lock';
import { type Database, InjectDb } from '../../database/database.module';
import { FamiliesService } from './families';
import {
  brands,
  customerPrices,
  partners,
  productLocations,
  warehouses,
  documentLines,
  products,
  stockLevels,
  supplierProducts,
  suppliers,
  taxRates,
  unitTypes,
} from '../../database/schema';

export class LocationDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsString() @MaxLength(20) aisle?: string;
  @IsOptional() @IsString() @MaxLength(20) rack?: string;
  @IsOptional() @IsString() @MaxLength(20) level?: string;
}

export class ProductUnitDto {
  @IsString() @Length(1, 10) unit: string;
  @IsOptional() @IsString() @MaxLength(40) name?: string;
  @IsNumberString() factor: string;
  @IsOptional() @IsString() @MaxLength(60) barcode?: string;
}

export class ProductDto {
  @IsString() @Length(1, 60) code: string;
  @IsString() @Length(1, 200) description: string;
  @IsOptional() @IsIn(['P', 'S', 'O', 'E', 'I']) type?: string;
  @IsOptional() @IsString() @Length(1, 10) unit?: string;
  @IsOptional() @IsString() barcode?: string;
  /** Unidades alternativas (caixa, palete…) com a correspondência à unidade base */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ProductUnitDto) units?: ProductUnitDto[];
  @IsOptional() @IsString() @MaxLength(10) saleUnit?: string;
  @IsOptional() @IsString() @MaxLength(10) purchaseUnit?: string;
  @IsOptional() @IsString() family?: string;
  @IsOptional() @IsUUID() familyId?: string | null;
  @IsOptional() @IsUUID() brandId?: string | null;
  @IsOptional() @IsUUID() partnerId?: string | null;
  /** Fornecedor principal: define também o parceiro, se o fornecedor for parceiro */
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsNumberString() price: string;
  @IsUUID() taxRateId: string;
  @IsOptional() @IsString() exemptionCode?: string | null;
  @IsOptional() @IsBoolean() trackStock?: boolean;
  @IsOptional() @IsNumberString() weightKg?: string;
  @IsOptional() @IsNumberString() minStock?: string;
  @IsOptional() @IsNumberString() averageCost?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  /** Localização em cada armazém */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LocationDto) locations?: LocationDto[];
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
    private readonly families: FamiliesService,
  ) {}

  /**
   * Artigos. q: cada palavra tem de aparecer no código, na descrição ou no código de barras, por qualquer
   * ordem e sem ligar a acentos ("agua 20" encontra "Água Tónica 20cl").
   * customerId: junta o histórico de compras do cliente e põe primeiro os artigos que ele mais compra.
   */
  async list(companyId: string, q?: string, includeInactive = false, customerId?: string, familyId?: string, f: { partnerId?: string; brandId?: string } = {}) {
    const conds = [eq(products.companyId, companyId)];
    if (f.partnerId) conds.push(eq(products.partnerId, f.partnerId));
    if (f.brandId) conds.push(eq(products.brandId, f.brandId));
    if (familyId) conds.push(inArray(products.familyId, await this.families.descendants(companyId, familyId)));
    if (!includeInactive) conds.push(eq(products.active, true));
    for (const word of searchWords(q)) {
      const p = likePattern(word);
      conds.push(
        or(
          sql`${fold(products.code)} like ${p}`,
          sql`${fold(products.description)} like ${p}`,
          ilike(products.barcode, p),
          sql`${products.units}::text ilike ${'%"barcode": "' + word + '%'}`,
        )!,
      );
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
        partnerName: partners.name,
        supplierName: sql<string | null>`(select s.name from suppliers s where s.id = "products"."supplier_id")`,
        stock: sql<string>`coalesce((select sum(${stockLevels.quantity}) from ${stockLevels} where ${stockLevels.productId} = "products"."id"), 0)`,
        bought,
        location: sql<{ aisle: string; rack: string; level: string } | null>`(select json_build_object('aisle', pl.aisle, 'rack', pl.rack, 'level', pl.level)
          from product_locations pl join warehouses w on w.id = pl.warehouse_id
          where pl.product_id = "products"."id" and w.is_default limit 1)`,
      })
      .from(products)
      .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(partners, eq(partners.id, products.partnerId))
      .where(and(...conds))
      .orderBy(...(customerId ? [desc(bought)] : []), asc(products.code))
      .limit(1000)
      .then(async (rows) => {
        const last = customerId
          ? await this.lastPurchases(
              companyId,
              customerId,
              rows.filter((r) => r.bought > 0).map((r) => r.product.id),
            )
          : new Map();
        return rows.map((r) => ({
          ...r.product,
          taxPercentage: r.taxPercentage,
          taxCode: r.taxCode,
          brandName: r.brandName,
          partnerName: r.partnerName,
          supplierName: r.supplierName,
          location: r.location,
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
        and l.product_id in (${sql.join(
          productIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      order by l.product_id, d.date desc, d.system_entry_date desc`);
    for (const r of ((rows as any).rows ?? rows) as any[]) map.set(r.productId, { lastDate: String(r.lastDate).slice(0, 10), lastQty: r.lastQty, lastPrice: r.lastPrice });
    return map;
  }

  /** Sugestões para um documento: o que o cliente compra mais vezes (últimos 12 meses). */
  async suggestions(companyId: string, customerId: string) {
    return (await this.list(companyId, undefined, false, customerId)).filter((p) => p.history).slice(0, 12);
  }

  async get(companyId: string, id: string) {
    const [p] = await this.db
      .select()
      .from(products)
      .where(and(eq(products.companyId, companyId), eq(products.id, id)));
    if (!p) throw notFound('Artigo');
    return p;
  }

  /** Já foi usado em algum documento (vendas, compras ou movimentos de stock)? */
  isUsed(id: string) {
    return productUsed(this.db, id);
  }

  /** Artigo com a localização em cada armazém e a indicação de já ter sido usado (campos bloqueados). */
  async detail(companyId: string, id: string) {
    const p = await this.get(companyId, id);
    const locations = await this.db.select().from(productLocations).where(eq(productLocations.productId, id));
    return { ...p, locations, used: await this.isUsed(id), usedUnits: [...(await usedUnits(this.db, id))] };
  }

  private async saveLocations(companyId: string, productId: string, list?: LocationDto[]) {
    if (!list) return;
    const whs = new Set((await this.db.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.companyId, companyId))).map((w) => w.id));
    for (const l of list) {
      if (!whs.has(l.warehouseId)) throw bad('Armazém inválido');
      const v = { aisle: (l.aisle ?? '').trim(), rack: (l.rack ?? '').trim(), level: (l.level ?? '').trim() };
      if (!v.aisle && !v.rack && !v.level) {
        await this.db.delete(productLocations).where(and(eq(productLocations.productId, productId), eq(productLocations.warehouseId, l.warehouseId)));
        continue;
      }
      await this.db
        .insert(productLocations)
        .values({ companyId, productId, warehouseId: l.warehouseId, ...v })
        .onConflictDoUpdate({ target: [productLocations.productId, productLocations.warehouseId], set: v });
    }
  }

  private async check(companyId: string, dto: ProductDto) {
    const [t] = await this.db
      .select()
      .from(taxRates)
      .where(and(eq(taxRates.companyId, companyId), eq(taxRates.id, dto.taxRateId)));
    if (!t) throw bad('Taxa de IVA inválida');
    if ((t.code === 'ISE' || t.code === 'OUT') && !dto.exemptionCode) throw bad('Artigos isentos exigem motivo de isenção');
    if (t.code !== 'ISE' && t.code !== 'OUT') dto.exemptionCode = null;
    if (dto.type && dto.type !== 'P') dto.trackStock = false;
    dto.familyId = dto.familyId || null;
    if (dto.units !== undefined || dto.unit) {
      const base = canonicalUnit(dto.unit || 'UN');
      dto.unit = base;
      dto.units = normalizeUnits(base, dto.units);
      // só unidades da lista única ou criadas em Logística › Unidades e embalagens
      const own = new Set((await this.db.select({ code: unitTypes.code }).from(unitTypes).where(eq(unitTypes.companyId, companyId))).map((u) => u.code));
      for (const u of [base, ...dto.units.map((x) => x.unit)])
        if (!catalogUnit(u) && !own.has(u)) throw bad(`A unidade ${u} não existe. Escolha uma da lista ou crie-a em Logística › Unidades e embalagens.`);
      const valid = new Set([base, ...dto.units.map((u) => u.unit)]);
      for (const k of ['saleUnit', 'purchaseUnit'] as const) {
        const v = canonicalUnit(dto[k] ?? '');
        if (v && !valid.has(v)) throw bad(`A unidade ${v} não existe no artigo`);
        dto[k] = v === base ? '' : v;
      }
    }
    dto.family = (await this.families.pathOf(companyId, dto.familyId)).slice(0, 250);
    if (dto.supplierId !== undefined) {
      dto.supplierId = dto.supplierId || null;
      if (dto.supplierId) {
        const [s] = await this.db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, dto.supplierId)));
        if (!s) throw bad('Fornecedor inválido');
        // o parceiro (reposições) é o do fornecedor, se este for parceiro
        const [pt] = await this.db
          .select({ id: partners.id })
          .from(partners)
          .where(and(eq(partners.companyId, companyId), eq(partners.supplierId, dto.supplierId), eq(partners.active, true)));
        dto.partnerId = pt?.id ?? null;
      } else dto.partnerId = null;
    }
  }

  /** O fornecedor principal fica também nas referências de compra do artigo */
  private async linkSupplier(companyId: string, productId: string, supplierId?: string | null) {
    if (!supplierId) return;
    await this.db.insert(supplierProducts).values({ companyId, supplierId, productId }).onConflictDoNothing();
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: ProductDto) {
    await this.check(ctx.companyId, dto);
    const { locations, ...data } = dto;
    const [p] = await this.db
      .insert(products)
      .values({ ...data, companyId: ctx.companyId })
      .returning();
    await this.saveLocations(ctx.companyId, p.id, locations);
    await this.linkSupplier(ctx.companyId, p.id, dto.supplierId);
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'product', entityId: p.id });
    return p;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: ProductDto) {
    const current = await this.get(ctx.companyId, id);
    await this.check(ctx.companyId, dto);
    // Artigo já usado em documentos: o que o identifica fica fixo (os documentos emitidos e o SAF-T
    // têm de continuar a corresponder ao artigo). Preços, família, stock mínimo, localizações… podem mudar.
    if (await this.isUsed(id)) {
      const changed: string[] = [];
      if (dto.code !== current.code) changed.push('código');
      if (dto.description.trim() !== current.description.trim()) changed.push('descrição');
      if ((dto.type ?? current.type) !== current.type) changed.push('tipo');
      if ((dto.unit ?? current.unit) !== current.unit) changed.push('unidade base');
      if (dto.trackStock !== undefined && dto.trackStock !== current.trackStock) changed.push('controlo de stock');
      if (dto.averageCost !== undefined && Number(dto.averageCost) !== Number(current.averageCost)) changed.push('custo médio');
      changed.push(
        ...changedUnits(
          (current.units ?? []) as Array<{ unit: string; factor: string }>,
          dto.units ?? (current.units as Array<{ unit: string; factor: string }>) ?? [],
          await usedUnits(this.db, id),
        ),
      );
      if (changed.length)
        throw bad(
          `Este artigo já foi usado em documentos: não se pode alterar ${[...new Set(changed)].join(', ')}. ` + 'Se precisar de outro artigo, crie um novo e inative este.',
        );
    }
    const { locations, ...data } = dto;
    const [p] = await this.db
      .update(products)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning();
    await this.saveLocations(ctx.companyId, id, locations);
    await this.linkSupplier(ctx.companyId, id, dto.supplierId);
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'product', entityId: id });
    return p;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.get(ctx.companyId, id);
    if (await this.isUsed(id)) {
      await this.db.update(products).set({ active: false }).where(eq(products.id, id));
      return { deactivated: true };
    }
    await this.db.delete(customerPrices).where(eq(customerPrices.productId, id));
    await this.db.delete(products).where(eq(products.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'product', entityId: id });
    return { deleted: true };
  }

  /** Preço a aplicar a um cliente: preço especial > preço base com desconto habitual do cliente. */
  async priceFor(companyId: string, productId: string, customerId?: string, date?: string) {
    await this.get(companyId, productId);
    const r = (await resolvePrices(this.db, companyId, customerId, [productId], date || todayIso())).get(productId)!;
    return r;
  }
}

@Controller('products')
export class ProductsController {
  constructor(private readonly svc: ProductsService) {}
  @Get() list(
    @Company() c: CompanyContext,
    @Query('q') q?: string,
    @Query('all') all?: string,
    @Query('customerId') customerId?: string,
    @Query('familyId') familyId?: string,
    @Query('partnerId') partnerId?: string,
    @Query('brandId') brandId?: string,
  ) {
    return this.svc.list(c.companyId, q, all === '1', isUuid(customerId) ? customerId : undefined, isUuid(familyId) ? familyId : undefined, {
      partnerId: isUuid(partnerId) ? partnerId : undefined,
      brandId: isUuid(brandId) ? brandId : undefined,
    });
  }
  @Get('suggestions') suggestions(@Company() c: CompanyContext, @Query('customerId') customerId?: string) {
    return isUuid(customerId) ? this.svc.suggestions(c.companyId, customerId!) : [];
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(c.companyId, id);
  }
  @Get(':id/price') price(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('customerId') customerId?: string, @Query('date') date?: string) {
    return this.svc.priceFor(c.companyId, id, isUuid(customerId) ? customerId : undefined, /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : undefined);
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
