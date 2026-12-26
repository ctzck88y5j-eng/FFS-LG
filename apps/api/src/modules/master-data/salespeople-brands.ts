import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsBoolean, IsEmail, IsUUID, IsNumberString, IsOptional, IsString, Length, ValidateIf } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { Company, type CompanyContext, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, partners, salespeople } from '../../database/schema';

class SalespersonDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @ValidateIf((o) => o.email) @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsNumberString() commissionPct?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class BrandDto {
  /** atribuído pelo sistema; ignorado se vier */
  @IsOptional() @IsString() code?: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() productCodePrefix?: string;
  /** Sub-marca de (marca-mãe) */
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class PartnerDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() taxId?: string;
  @IsOptional() @IsString() productCodePrefix?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Injectable()
export class PartnersService {
  constructor(@InjectDb() private readonly db: Database) {}
  list(companyId: string) {
    return this.db.select().from(partners).where(eq(partners.companyId, companyId)).orderBy(partners.name);
  }
  async create(companyId: string, dto: PartnerDto) {
    const [r] = await this.db
      .insert(partners)
      .values({ ...dto, companyId })
      .returning();
    return r;
  }
  async update(companyId: string, id: string, dto: PartnerDto) {
    const [r] = await this.db
      .update(partners)
      .set(dto)
      .where(and(eq(partners.companyId, companyId), eq(partners.id, id)))
      .returning();
    if (!r) throw notFound('Parceiro');
    return r;
  }
}

@Controller('partners')
export class PartnersController {
  constructor(private readonly svc: PartnersService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: PartnerDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PartnerDto) {
    return this.svc.update(c.companyId, id, dto);
  }
}

@Injectable()
export class SalespeopleService {
  constructor(@InjectDb() private readonly db: Database) {}
  list(companyId: string) {
    return this.db.select().from(salespeople).where(eq(salespeople.companyId, companyId)).orderBy(salespeople.name);
  }
  /** Os vendedores criam-se na ficha do colaborador (Recursos humanos), marcando-o como vendedor */
  create(_companyId: string, _dto: SalespersonDto): never {
    throw bad('Os vendedores criam-se em Recursos humanos › Colaboradores: escreva «Vendedor» na função do colaborador');
  }
  update(_companyId: string, _id: string, _dto: SalespersonDto): never {
    throw bad('Os vendedores alteram-se na ficha do colaborador, em Recursos humanos');
  }
}

@Injectable()
export class BrandsService {
  constructor(@InjectDb() private readonly db: Database) {}
  list(companyId: string) {
    return this.db.select().from(brands).where(eq(brands.companyId, companyId)).orderBy(brands.name);
  }
  /** O código da marca é atribuído pelo sistema: o número seguinte ao maior código numérico da empresa (001, 002…) */
  async create(companyId: string, dto: BrandDto) {
    const { code: _ignored, ...data } = dto;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'brands:' + companyId}))`);
      const [{ n }] = (await tx.execute(sql`select coalesce(max(code::int), 0) + 1 as n from ${brands} where ${brands.companyId} = ${companyId} and code ~ '^[0-9]{1,9}$'`))
        .rows as Array<{ n: number }>;
      const [r] = await tx
        .insert(brands)
        .values({ ...data, code: String(n).padStart(3, '0'), companyId })
        .returning();
      return r;
    });
  }
  async update(companyId: string, id: string, dto: BrandDto) {
    delete dto.code; // o código não muda
    if (dto.parentId) {
      // não pode ser sub-marca de si própria nem de uma das suas sub-marcas
      const all = await this.list(companyId);
      for (let p: string | null | undefined = dto.parentId; p; p = all.find((b) => b.id === p)?.parentId)
        if (p === id) throw bad('Uma marca não pode ser sub-marca de si própria nem das suas sub-marcas');
    }
    const [r] = await this.db
      .update(brands)
      .set(dto)
      .where(and(eq(brands.companyId, companyId), eq(brands.id, id)))
      .returning();
    if (!r) throw notFound('Marca');
    return r;
  }
}

@Controller('salespeople')
export class SalespeopleController {
  constructor(private readonly svc: SalespeopleService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: SalespersonDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SalespersonDto) {
    return this.svc.update(c.companyId, id, dto);
  }
}

@Controller('brands')
export class BrandsController {
  constructor(private readonly svc: BrandsService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: BrandDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BrandDto) {
    return this.svc.update(c.companyId, id, dto);
  }
}
