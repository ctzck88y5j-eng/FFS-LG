import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsBoolean, IsIn, IsNumberString, IsOptional, IsString, Length } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { Company, type CompanyContext, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { exemptionReasons, taxRates } from '../../database/schema';

class TaxRateDto {
  @IsIn(['NOR', 'INT', 'RED', 'ISE', 'OUT']) code: string;
  @IsIn(['PT', 'PT-AC', 'PT-MA']) region: string;
  @IsNumberString() percentage: string;
  @IsString() @Length(1, 100) description: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Injectable()
export class TaxesService {
  constructor(@InjectDb() private readonly db: Database) {}

  list(companyId: string) {
    return this.db.select().from(taxRates).where(eq(taxRates.companyId, companyId)).orderBy(taxRates.region, taxRates.percentage);
  }

  async get(companyId: string, id: string) {
    const [t] = await this.db.select().from(taxRates).where(and(eq(taxRates.companyId, companyId), eq(taxRates.id, id)));
    if (!t) throw notFound('Taxa de IVA');
    return t;
  }

  async create(companyId: string, dto: TaxRateDto) {
    this.check(dto);
    const [t] = await this.db.insert(taxRates).values({ ...dto, companyId }).returning();
    return t;
  }

  async update(companyId: string, id: string, dto: TaxRateDto) {
    this.check(dto);
    await this.get(companyId, id);
    const [t] = await this.db.update(taxRates).set(dto).where(eq(taxRates.id, id)).returning();
    return t;
  }

  private check(dto: TaxRateDto) {
    const p = Number(dto.percentage);
    if (p < 0 || p > 100) throw bad('Percentagem inválida');
    if ((dto.code === 'ISE' || dto.code === 'OUT') && p !== 0) throw bad('Taxas ISE/OUT têm de ser 0%');
  }

  exemptions() {
    return this.db.select().from(exemptionReasons).orderBy(exemptionReasons.code);
  }
}

@Controller('taxes')
export class TaxesController {
  constructor(private readonly svc: TaxesService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Get('exemptions') exemptions() {
    return this.svc.exemptions();
  }
  @Roles('ADMIN') @Post() create(@Company() c: CompanyContext, @Body() dto: TaxRateDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('ADMIN') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaxRateDto) {
    return this.svc.update(c.companyId, id, dto);
  }
}
