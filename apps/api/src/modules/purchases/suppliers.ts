import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Min, ValidateNested } from 'class-validator';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { likePattern } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { partners, suppliers } from '../../database/schema';
import { syncSupplierPartner } from './supplier-partner';
import { ContactDto } from '../master-data/customers';
import { isValidTaxId } from '../sales/fiscal/nif';

export class SupplierDto {
  @IsOptional() @IsString() @Length(1, 30) code?: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() taxId?: string;
  @IsOptional() @IsString() @Length(2, 2) country?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() iban?: string;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number;
  @IsOptional() @IsInt() @Min(0) leadTimeDays?: number;
  @IsOptional() @IsUUID() brandId?: string | null;
  /** Também é parceiro (cria o parceiro e atribui-lhe os artigos do fornecedor) */
  @IsOptional() @IsBoolean() isPartner?: boolean;
  /** Prefixo do código dos artigos do parceiro (opcional) */
  @IsOptional() @IsString() @Length(0, 20) partnerPrefix?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[];
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Injectable()
export class SuppliersService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, q?: string, includeInactive = false) {
    const conds = [eq(suppliers.companyId, companyId)];
    if (!includeInactive) conds.push(eq(suppliers.active, true));
    if (q) {
      const p = likePattern(q);
      conds.push(or(ilike(suppliers.name, p), ilike(suppliers.code, p), ilike(suppliers.taxId, p))!);
    }
    return this.db
      .select({
        supplier: suppliers,
        balance: sql<string>`coalesce((select sum(open_amount) from purchase_documents pd where pd.supplier_id = "suppliers"."id" and pd.status = 'N' and pd.document_type in ('VFT','VNC')), 0)`,
      })
      .from(suppliers)
      .where(and(...conds))
      .orderBy(asc(suppliers.name))
      .limit(2000)
      .then((rows) => rows.map((r) => ({ ...r.supplier, balance: r.balance })));
  }

  async get(companyId: string, id: string) {
    const [s] = await this.db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.companyId, companyId), eq(suppliers.id, id)));
    if (!s) throw notFound('Fornecedor');
    const [p] = await this.db.select().from(partners).where(eq(partners.supplierId, s.id));
    return { ...s, partnerPrefix: p?.productCodePrefix ?? '', partnerId: p?.id ?? null };
  }

  private normalize(dto: SupplierDto) {
    const taxId = (dto.taxId ?? '').replace(/\s+/g, '');
    if (taxId && (dto.country ?? 'PT') === 'PT' && !isValidTaxId(taxId)) throw bad('NIF inválido');
    const { partnerPrefix: _p, ...rest } = dto;
    return { ...rest, taxId, iban: (dto.iban ?? '').replace(/\s+/g, '').toUpperCase() };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: SupplierDto) {
    const values = this.normalize(dto);
    if (values.taxId) {
      const [dup] = await this.db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.companyId, ctx.companyId), eq(suppliers.taxId, values.taxId)));
      if (dup) throw bad('Já existe um fornecedor com este NIF');
    }
    let code = values.code;
    if (!code) {
      const [{ n }] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(suppliers)
        .where(eq(suppliers.companyId, ctx.companyId));
      code = `F${String(n + 1).padStart(4, '0')}`;
    }
    return this.db.transaction(async (tx) => {
      const [s] = await tx
        .insert(suppliers)
        .values({ ...values, code, companyId: ctx.companyId })
        .returning();
      const partner = await syncSupplierPartner(tx, s, dto.partnerPrefix);
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'supplier', entityId: s.id }, tx);
      return { ...s, partner };
    });
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: SupplierDto) {
    await this.get(ctx.companyId, id);
    return this.db.transaction(async (tx) => {
      const [s] = await tx
        .update(suppliers)
        .set({ ...this.normalize(dto), updatedAt: new Date() })
        .where(eq(suppliers.id, id))
        .returning();
      const partner = await syncSupplierPartner(tx, s, dto.partnerPrefix);
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'supplier', entityId: id }, tx);
      return { ...s, partner };
    });
  }
}

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly svc: SuppliersService) {}
  @Get() list(@Company() c: CompanyContext, @Query('q') q?: string, @Query('all') all?: string) {
    return this.svc.list(c.companyId, q, all === '1');
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SupplierDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SupplierDto) {
    return this.svc.update(c, u, id, dto);
  }
}
