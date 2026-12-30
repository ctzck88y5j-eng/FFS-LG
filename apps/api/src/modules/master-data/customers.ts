import { portfolioOf } from '../../common/permissions';
import { customerInPortfolio } from '../../common/portfolio';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { likePattern } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { customerPrices, customers, documents, products } from '../../database/schema';
import { FINAL_CONSUMER_TAX_ID } from '../sales/fiscal/document-types';
import { isValidTaxId } from '../sales/fiscal/nif';

export class ContactDto {
  @IsString() role: string;
  @IsString() name: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() birthday?: string;
}

export class CustomerDto {
  @IsOptional() @IsString() @Length(1, 30) code?: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() taxId?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number;
  @IsOptional() @IsNumberString() defaultDiscountPct?: string;
  @IsOptional() @IsNumberString() creditLimit?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsString() segment?: string;
  @IsOptional() @IsString() subsegment?: string;
  @IsOptional() @IsUUID() groupId?: string | null;
  @IsOptional() @IsUUID() priceListId?: string | null;
  @IsOptional() @IsUUID() territoryId?: string | null;
  @IsOptional() @IsString() @MaxLength(20) channel?: string;
  @IsOptional() @IsString() visitDay?: string;
  @IsOptional() @IsString() closingDay?: string;
  @IsOptional() @IsString() @MaxLength(15) deliveryDay?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindowStart?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindowEnd?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindow2Start?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindow2End?: string;
  @IsOptional() @IsString() deliveryNotes?: string;
  @IsOptional() @IsInt() visitOrder?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[];
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class CustomerPriceDto {
  @IsUUID() productId: string;
  /** PRICE = preço fixo; DISCOUNT = só o Desc. 1 sobre o preço normal */
  @IsOptional() @IsIn(['PRICE', 'DISCOUNT']) mode?: 'PRICE' | 'DISCOUNT';
  @IsOptional() @IsNumberString() price?: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsDateString() endDate?: string | null;
}

@Injectable()
export class CustomersService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, q?: string, includeInactive = false, salespersonId?: string) {
    const conds = [eq(customers.companyId, companyId)];
    if (!includeInactive) conds.push(eq(customers.active, true));
    if (salespersonId) conds.push(customerInPortfolio(salespersonId, sql`${customers.id}`, sql`${customers.salespersonId}`));
    if (q) {
      const p = likePattern(q);
      conds.push(
        or(
          ilike(customers.name, p),
          ilike(customers.code, p),
          ilike(customers.taxId, p),
          ilike(customers.city, p),
          sql`exists (select 1 from customer_sites s where s.customer_id = ${customers.id} and (s.name ilike ${p} or s.city ilike ${p}))`,
        )!,
      );
    }
    return this.db
      .select({ c: customers, siteCount: sql<number>`(select count(*)::int from customer_sites s where s.customer_id = ${customers.id} and s.active)` })
      .from(customers)
      .where(and(...conds))
      .orderBy(asc(customers.name))
      .limit(500)
      .then((r) => r.map((x) => ({ ...x.c, siteCount: x.siteCount })));
  }

  async get(companyId: string, id: string) {
    const [c] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, companyId), eq(customers.id, id)));
    if (!c) throw notFound('Cliente');
    return c;
  }

  private normalize(dto: CustomerDto) {
    const taxId = (dto.taxId ?? '').replace(/\s/g, '') || FINAL_CONSUMER_TAX_ID;
    const country = (dto.country ?? 'PT').toUpperCase();
    if (taxId !== FINAL_CONSUMER_TAX_ID && !isValidTaxId(taxId, country)) throw bad(`NIF inválido: ${taxId}`);
    return { ...dto, taxId, country };
  }

  async nextCode(companyId: string) {
    const [r] = await this.db
      .select({ m: sql<number>`coalesce(max(nullif(regexp_replace(${customers.code}, '\\D', '', 'g'), '')::bigint), 0)` })
      .from(customers)
      .where(and(eq(customers.companyId, companyId), sql`${customers.code} ~ '^[0-9]+$'`));
    return String(Number(r?.m ?? 0) + 1);
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: CustomerDto) {
    const data = this.normalize(dto);
    const code = data.code || (await this.nextCode(ctx.companyId));
    if (data.taxId !== FINAL_CONSUMER_TAX_ID) {
      const [dup] = await this.db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.companyId, ctx.companyId), eq(customers.taxId, data.taxId)));
      if (dup) throw bad('Já existe um cliente com este NIF');
    }
    const [c] = await this.db
      .insert(customers)
      .values({ ...data, code, companyId: ctx.companyId } as never)
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'customer', entityId: c.id });
    return c;
  }

  private async hasDocuments(id: string) {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.customerId, id));
    return n > 0;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: CustomerDto) {
    const current = await this.get(ctx.companyId, id);
    const data = this.normalize(dto);
    // Regra AT: com documentos emitidos, o NIF não pode ser alterado; sem NIF (consumidor final) o nome também não.
    if (await this.hasDocuments(id)) {
      if (data.taxId !== current.taxId) throw bad('Não é possível alterar o NIF de um cliente com documentos emitidos');
      if (current.taxId === FINAL_CONSUMER_TAX_ID && data.name !== current.name) throw bad('Não é possível alterar o nome de um cliente sem NIF com documentos emitidos');
    }
    const [c] = await this.db
      .update(customers)
      .set({ ...data, code: data.code || current.code, updatedAt: new Date() } as never)
      .where(eq(customers.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'customer', entityId: id });
    return c;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.get(ctx.companyId, id);
    if (await this.hasDocuments(id)) {
      await this.db.update(customers).set({ active: false }).where(eq(customers.id, id));
      return { deactivated: true };
    }
    await this.db.delete(customers).where(eq(customers.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'customer', entityId: id });
    return { deleted: true };
  }

  async prices(companyId: string, customerId: string) {
    await this.get(companyId, customerId);
    return this.db
      .select({
        id: customerPrices.id,
        productId: customerPrices.productId,
        code: products.code,
        description: products.description,
        price: customerPrices.price,
        discountPct: customerPrices.discountPct,
        mode: customerPrices.mode,
        startDate: customerPrices.startDate,
        endDate: customerPrices.endDate,
        basePrice: products.price,
      })
      .from(customerPrices)
      .innerJoin(products, eq(products.id, customerPrices.productId))
      .where(eq(customerPrices.customerId, customerId))
      .orderBy(products.code);
  }

  async setPrice(companyId: string, customerId: string, dto: CustomerPriceDto) {
    await this.get(companyId, customerId);
    const mode = dto.mode ?? 'PRICE';
    if (mode === 'PRICE' && !dto.price) throw new BadRequestException('Indique o preço');
    if (mode === 'DISCOUNT' && !(Number(dto.discountPct) > 0)) throw new BadRequestException('Indique o Desc. 1');
    // Validade: do dia em que é carregado até ao fim do ano em curso (salvo outra indicação)
    const today = new Date().toISOString().slice(0, 10);
    const startDate = dto.startDate || today;
    const endDate = dto.endDate === null || dto.endDate === '' ? null : dto.endDate || `${today.slice(0, 4)}-12-31`;
    if (endDate && endDate < startDate) throw new BadRequestException('A data de fim é anterior à de início');
    const v = { mode, price: mode === 'PRICE' ? dto.price! : '0', discountPct: dto.discountPct ?? '0', startDate, endDate };
    const [r] = await this.db
      .insert(customerPrices)
      .values({ companyId, customerId, productId: dto.productId, ...v })
      .onConflictDoUpdate({ target: [customerPrices.customerId, customerPrices.productId], set: v })
      .returning();
    return r;
  }

  async removePrice(companyId: string, customerId: string, priceId: string) {
    await this.db.delete(customerPrices).where(and(eq(customerPrices.companyId, companyId), eq(customerPrices.customerId, customerId), eq(customerPrices.id, priceId)));
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private readonly svc: CustomersService) {}

  @Get() list(@Company() c: CompanyContext, @Query('q') q?: string, @Query('all') all?: string, @Query('salespersonId') sp?: string) {
    return this.svc.list(c.companyId, q, all === '1', portfolioOf(c) ?? (sp || undefined));
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CustomerDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
  @Get(':id/prices') prices(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.prices(c.companyId, id);
  }
  @Post(':id/prices') setPrice(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerPriceDto) {
    return this.svc.setPrice(c.companyId, id, dto);
  }
  @Delete(':id/prices/:priceId') removePrice(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Param('priceId', ParseUUIDPipe) priceId: string) {
    return this.svc.removePrice(c.companyId, id, priceId);
  }
}
