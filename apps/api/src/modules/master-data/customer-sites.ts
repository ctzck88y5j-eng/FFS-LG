import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { likePattern } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { customerSites, customers, documents, salespeople } from '../../database/schema';
import { ContactDto } from './customers';

/** Tipos de estabelecimento sugeridos (o campo é livre) */
export const SITE_TYPES = [
  'Restaurante',
  'Bar',
  'Café / Pastelaria',
  'Hotel',
  'Alojamento local',
  'Garrafeira',
  'Supermercado',
  'Mercearia',
  'Discoteca',
  'Catering',
  'Escritório',
  'Armazém',
  'Loja',
  'Outro',
];

export class SiteDto {
  @IsOptional() @IsString() @Length(1, 20) code?: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() subtype?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[];
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsString() visitDay?: string;
  @IsOptional() @IsString() closingDay?: string;
  @IsOptional() @IsString() @MaxLength(15) deliveryDay?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindowStart?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindowEnd?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindow2Start?: string;
  @IsOptional() @Matches(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Hora inválida (HH:MM)' }) deliveryWindow2End?: string;
  @IsOptional() @IsInt() visitOrder?: number | null;
  @IsOptional() @IsString() deliveryNotes?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Injectable()
export class CustomerSitesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async customer(companyId: string, customerId: string) {
    const [c] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, companyId), eq(customers.id, customerId)));
    if (!c) throw notFound('Cliente');
    return c;
  }

  /** Estabelecimentos de um cliente, com as vendas dos últimos 12 meses. */
  async list(companyId: string, customerId: string, includeInactive = true) {
    await this.customer(companyId, customerId);
    const conds = [eq(customerSites.companyId, companyId), eq(customerSites.customerId, customerId)];
    if (!includeInactive) conds.push(eq(customerSites.active, true));
    return this.db
      .select({
        site: customerSites,
        salespersonName: salespeople.name,
        sales12m: sql<string>`coalesce((select sum(case when d.document_type = 'NC' then -d.net_total else d.net_total end) from documents d
          where d.site_id = ${customerSites.id} and d.status <> 'A' and d.document_type in ('FT','FS','FR','NC','ND') and d.date >= current_date - interval '12 months'), 0)`,
        lastDoc: sql<string | null>`(select max(d.date)::text from documents d where d.site_id = ${customerSites.id} and d.status <> 'A')`,
      })
      .from(customerSites)
      .leftJoin(salespeople, eq(salespeople.id, customerSites.salespersonId))
      .where(and(...conds))
      .orderBy(desc(customerSites.isDefault), asc(customerSites.code))
      .then((r) => r.map((x) => ({ ...x.site, salespersonName: x.salespersonName, sales12m: x.sales12m, lastDoc: x.lastDoc })));
  }

  /** Pesquisa global de estabelecimentos (rotas, agenda, documentos). */
  search(companyId: string, q?: string, salespersonId?: string, visitDay?: string) {
    const conds = [eq(customerSites.companyId, companyId), eq(customerSites.active, true), eq(customers.active, true)];
    if (q) {
      const p = likePattern(q);
      conds.push(or(ilike(customerSites.name, p), ilike(customerSites.city, p), ilike(customerSites.code, p), ilike(customers.name, p))!);
    }
    if (salespersonId) conds.push(sql`coalesce(${customerSites.salespersonId}, ${customers.salespersonId}) = ${salespersonId}`);
    if (visitDay) conds.push(eq(customerSites.visitDay, visitDay));
    return this.db
      .select({ site: customerSites, customerName: customers.name, customerCode: customers.code })
      .from(customerSites)
      .innerJoin(customers, eq(customers.id, customerSites.customerId))
      .where(and(...conds))
      .orderBy(asc(customerSites.visitOrder), asc(customers.name), asc(customerSites.code))
      .limit(500)
      .then((r) => r.map((x) => ({ ...x.site, customerName: x.customerName, customerCode: x.customerCode })));
  }

  async get(companyId: string, id: string) {
    const [s] = await this.db
      .select()
      .from(customerSites)
      .where(and(eq(customerSites.companyId, companyId), eq(customerSites.id, id)));
    if (!s) throw notFound('Estabelecimento');
    return s;
  }

  private async nextCode(customerId: string) {
    const [r] = await this.db
      .select({ m: sql<number>`coalesce(max(nullif(regexp_replace(${customerSites.code}, '\\D', '', 'g'), '')::int), 0)` })
      .from(customerSites)
      .where(eq(customerSites.customerId, customerId));
    return String(Number(r?.m ?? 0) + 1).padStart(3, '0');
  }

  private clean(dto: SiteDto) {
    return { ...dto, name: dto.name.trim(), country: (dto.country ?? 'PT').toUpperCase(), code: dto.code?.trim().toUpperCase() };
  }

  async create(ctx: CompanyContext, user: AuthUser, customerId: string, dto: SiteDto) {
    const c = await this.customer(ctx.companyId, customerId);
    const data = this.clean(dto);
    const code = data.code || (await this.nextCode(customerId));
    const [dup] = await this.db
      .select({ id: customerSites.id })
      .from(customerSites)
      .where(and(eq(customerSites.customerId, customerId), eq(customerSites.code, code)));
    if (dup) throw bad(`Já existe o estabelecimento ${code} neste cliente`);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(customerSites)
      .where(eq(customerSites.customerId, customerId));
    return this.db.transaction(async (tx) => {
      const isDefault = data.isDefault ?? n === 0;
      if (isDefault) await tx.update(customerSites).set({ isDefault: false }).where(eq(customerSites.customerId, customerId));
      const [s] = await tx
        .insert(customerSites)
        .values({ ...data, code, isDefault, companyId: ctx.companyId, customerId: c.id } as never)
        .returning();
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'customer_site', entityId: s.id, data: { customerId, code } }, tx);
      return s;
    });
  }

  async update(ctx: CompanyContext, user: AuthUser, customerId: string, id: string, dto: SiteDto) {
    const cur = await this.get(ctx.companyId, id);
    if (cur.customerId !== customerId) throw notFound('Estabelecimento');
    const data = this.clean(dto);
    const code = data.code || cur.code;
    if (code !== cur.code) {
      const [dup] = await this.db
        .select({ id: customerSites.id })
        .from(customerSites)
        .where(and(eq(customerSites.customerId, customerId), eq(customerSites.code, code)));
      if (dup) throw bad(`Já existe o estabelecimento ${code} neste cliente`);
    }
    return this.db.transaction(async (tx) => {
      if (data.isDefault) await tx.update(customerSites).set({ isDefault: false }).where(eq(customerSites.customerId, customerId));
      const [s] = await tx
        .update(customerSites)
        .set({ ...data, code } as never)
        .where(eq(customerSites.id, id))
        .returning();
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'customer_site', entityId: id }, tx);
      return s;
    });
  }

  /** Com documentos: só desativa (o histórico mantém o estabelecimento). */
  async remove(ctx: CompanyContext, user: AuthUser, customerId: string, id: string) {
    const cur = await this.get(ctx.companyId, id);
    if (cur.customerId !== customerId) throw notFound('Estabelecimento');
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.siteId, id));
    if (n > 0) {
      await this.db.update(customerSites).set({ active: false, isDefault: false }).where(eq(customerSites.id, id));
      return { deactivated: true };
    }
    await this.db.delete(customerSites).where(eq(customerSites.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'customer_site', entityId: id });
    return { deleted: true };
  }
}

@Controller()
export class CustomerSitesController {
  constructor(private readonly svc: CustomerSitesService) {}

  @Get('customer-sites') search(@Company() c: CompanyContext, @Query('q') q?: string, @Query('salespersonId') sp?: string, @Query('visitDay') day?: string) {
    return this.svc.search(c.companyId, q, sp || undefined, day || undefined);
  }
  @Get('customer-sites/types') types() {
    return SITE_TYPES;
  }
  @Get('customers/:id/sites') list(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('active') active?: string) {
    return this.svc.list(c.companyId, id, active !== '1');
  }
  @Post('customers/:id/sites') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SiteDto) {
    return this.svc.create(c, u, id, dto);
  }
  @Put('customers/:id/sites/:siteId') update(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: SiteDto,
  ) {
    return this.svc.update(c, u, id, siteId, dto);
  }
  @Delete('customers/:id/sites/:siteId') remove(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('siteId', ParseUUIDPipe) siteId: string,
  ) {
    return this.svc.remove(c, u, id, siteId);
  }
}
