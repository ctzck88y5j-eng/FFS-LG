import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { documentSeries } from '../../database/schema';
import { isValidSeriesCode, isValidValidationCode } from './fiscal/atcud';
import { SERIES_TYPES } from './fiscal/document-types';

class SeriesDto {
  @IsIn(Object.keys(SERIES_TYPES)) documentType: string;
  @IsString() @Length(1, 20) code: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() validationCode?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

@Injectable()
export class SeriesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, documentType?: string) {
    const conds = [eq(documentSeries.companyId, companyId)];
    if (documentType) conds.push(eq(documentSeries.documentType, documentType));
    return this.db
      .select()
      .from(documentSeries)
      .where(and(...conds))
      .orderBy(documentSeries.documentType, documentSeries.code);
  }

  async get(companyId: string, id: string) {
    const [s] = await this.db
      .select()
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, companyId), eq(documentSeries.id, id)));
    if (!s) throw notFound('Série');
    return s;
  }

  private check(dto: SeriesDto) {
    if (!isValidSeriesCode(dto.code)) throw bad('Código de série inválido (sem espaços nem "/")');
    if (dto.validationCode) {
      dto.validationCode = dto.validationCode.trim().toUpperCase();
      if (!isValidValidationCode(dto.validationCode)) throw bad('Código de validação AT inválido (mín. 8 carateres alfanuméricos)');
    } else dto.validationCode = null;
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: SeriesDto) {
    this.check(dto);
    return this.db.transaction(async (tx) => {
      if (dto.isDefault)
        await tx
          .update(documentSeries)
          .set({ isDefault: false })
          .where(and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, dto.documentType)));
      const [s] = await tx
        .insert(documentSeries)
        .values({ ...dto, companyId: ctx.companyId })
        .returning();
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'series', entityId: s.id, data: dto }, tx);
      return s;
    });
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: SeriesDto) {
    const s = await this.get(ctx.companyId, id);
    if (s.external) throw bad('Série de outro programa (documentos importados): não pode ser alterada nem usada para emitir');
    this.check(dto);
    const used = s.nextNumber > 1;
    if (used && (dto.code !== s.code || dto.documentType !== s.documentType)) throw bad('Série já utilizada: não é possível alterar o tipo nem o código');
    if (used && (s.validationCode ?? null) !== dto.validationCode) throw bad('Série já utilizada: o código de validação AT não pode ser alterado');
    return this.db.transaction(async (tx) => {
      if (dto.isDefault)
        await tx
          .update(documentSeries)
          .set({ isDefault: false })
          .where(and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, dto.documentType)));
      const [r] = await tx.update(documentSeries).set(dto).where(eq(documentSeries.id, id)).returning();
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'series', entityId: id, data: dto }, tx);
      return r;
    });
  }
}

@Controller('series')
export class SeriesController {
  constructor(private readonly svc: SeriesService) {}
  @Get() list(@Company() c: CompanyContext, @Query('type') type?: string) {
    return this.svc.list(c.companyId, type || undefined);
  }
  @Roles('ADMIN') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SeriesDto) {
    return this.svc.create(c, u, dto);
  }
  @Roles('ADMIN') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SeriesDto) {
    return this.svc.update(c, u, id, dto);
  }
}
