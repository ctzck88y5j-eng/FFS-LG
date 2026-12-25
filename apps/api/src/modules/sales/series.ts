import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Length, MaxLength, Min } from 'class-validator';
import { and, desc, eq, sql } from 'drizzle-orm';
import { todayIso } from '../../common/util';
import { AtService } from './at/at.service';
import { post } from './at/at-soap';
import {
  AT_SERIES_URLS,
  cancelBody,
  DOC_CLASSES,
  docClass,
  finalizeBody,
  parseSeriesResponse,
  registerBody,
  SERIES_KINDS,
  seriesEnvelope,
  simulatedCode,
} from './at/at-series-soap';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { atSeriesEvents, companies, documentSeries } from '../../database/schema';
import { isValidSeriesCode, isValidValidationCode } from './fiscal/atcud';
import { SERIES_TYPES } from './fiscal/document-types';
import { software } from '../../common/software';

class SeriesDto {
  @IsIn(Object.keys(SERIES_TYPES)) documentType: string;
  @IsString() @Length(1, 20) code: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() validationCode?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsIn(['N', 'F', 'R']) seriesKind?: string;
  @IsOptional() @IsInt() @Min(1) startNumber?: number;
  @IsOptional() @IsDateString() startDate?: string | null;
}
class FinalizeDto {
  @IsOptional() @IsString() @MaxLength(500) justification?: string;
}
class CodeDto {
  @IsString() @Length(8, 20) validationCode: string;
}
class RolloverDto {
  @IsInt() @Min(2000) year: number;
}

@Injectable()
export class SeriesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly at: AtService,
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
    await this.kindRule(ctx.companyId, dto);
    const [exists] = await this.db
      .select({ id: documentSeries.id })
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, dto.documentType), eq(documentSeries.code, dto.code)));
    if (exists) throw bad(`Já existe a série ${dto.documentType} ${dto.code}`);
    return this.db.transaction(async (tx) => {
      if (dto.isDefault)
        await tx
          .update(documentSeries)
          .set({ isDefault: false })
          .where(and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, dto.documentType)));
      const [s] = await tx
        .insert(documentSeries)
        .values({
          ...dto,
          companyId: ctx.companyId,
          nextNumber: dto.startNumber ?? 1,
          startDate: dto.startDate ?? todayIso(),
          atStatus: dto.validationCode ? 'ATIVA' : 'POR_COMUNICAR',
          communicatedVia: dto.validationCode ? 'PORTAL' : null,
          communicatedAt: dto.validationCode ? new Date() : null,
        })
        .returning();
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'series', entityId: s.id, data: dto }, tx);
      return s;
    });
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: SeriesDto) {
    const s = await this.get(ctx.companyId, id);
    if (s.external) throw bad('Série de outro programa (documentos importados): não pode ser alterada nem usada para emitir');
    this.check(dto);
    await this.kindRule(ctx.companyId, dto);
    const used = s.nextNumber > 1;
    if (used && (dto.code !== s.code || dto.documentType !== s.documentType)) throw bad('Série já utilizada: não é possível alterar o tipo nem o código');
    if (used && (s.validationCode ?? null) !== dto.validationCode) throw bad('Série já utilizada: o código de validação AT não pode ser alterado');
    if (['FINALIZADA', 'ANULADA'].includes(s.atStatus)) throw bad(`Série ${s.atStatus === 'FINALIZADA' ? 'finalizada' : 'anulada'}: não pode ser alterada`);
    if (s.atStatus === 'ATIVA' && (dto.code !== s.code || dto.documentType !== s.documentType || (dto.startNumber ?? s.startNumber) !== s.startNumber))
      throw bad('Série já comunicada à AT: o código, o tipo e o número inicial não podem ser alterados');
    if (s.atStatus === 'ATIVA' && dto.seriesKind && dto.seriesKind !== s.seriesKind) throw bad('Série já comunicada à AT: o tipo de série não pode ser alterado');
    if (!used && dto.startNumber) (dto as any).nextNumber = dto.startNumber;
    if (dto.validationCode && !s.validationCode) Object.assign(dto, { atStatus: 'ATIVA', communicatedVia: 'PORTAL', communicatedAt: new Date() });
    if (!dto.validationCode && s.atStatus === 'ATIVA') dto.validationCode = s.validationCode;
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

  /** Formação só na empresa de testes, onde as séries normais são de formação (as de recuperação mantêm-se, para treinar) */
  private async kindRule(companyId: string, dto: SeriesDto) {
    const [co] = await this.db.select({ isSandbox: companies.isSandbox }).from(companies).where(eq(companies.id, companyId));
    if (co?.isSandbox) dto.seriesKind = dto.seriesKind === 'R' ? 'R' : 'F';
    else if (dto.seriesKind === 'F') throw bad('Séries de formação só na empresa de testes (os documentos de formação não podem movimentar stock nem contas reais)');
  }

  // ───── Comunicação de séries à AT ─────
  private info(s: typeof documentSeries.$inferSelect) {
    return {
      code: s.code,
      documentType: s.documentType,
      seriesKind: s.seriesKind,
      startNumber: s.startNumber,
      startDate: s.startDate ?? todayIso(),
      validationCode: s.validationCode,
    };
  }

  /** Envia um pedido ao webservice de séries (ou simula) e regista-o no histórico */
  private async call(
    ctx: CompanyContext,
    user: AuthUser,
    s: typeof documentSeries.$inferSelect,
    action: string,
    body: string,
    simulate: () => { code: string; message: string; validationCode?: string },
  ) {
    const conn = await this.at.connection(ctx.companyId);
    let res: { ok: boolean; code: string; message: string; validationCode?: string };
    let request = seriesEnvelope(body, null);
    let response = '';
    if (conn.env === 'SIMULATION') {
      const r = simulate();
      res = { ok: true, ...r };
      response = `<!-- simulação: nada foi enviado à AT --><resultado><codResultOper>${r.code}</codResultOper><msgResultOper>${r.message}</msgResultOper>${r.validationCode ? `<codValidacaoSerie>${r.validationCode}</codValidacaoSerie>` : ''}</resultado>`;
    } else {
      try {
        const xml = seriesEnvelope(body, conn.cred);
        request = seriesEnvelope(body, null);
        response = await post(AT_SERIES_URLS[conn.env], xml, conn.cred!);
        res = parseSeriesResponse(response);
      } catch (e) {
        res = { ok: false, code: 'LIGACAO', message: (e as Error).message };
      }
    }
    await this.db.insert(atSeriesEvents).values({
      companyId: ctx.companyId,
      seriesId: s.id,
      action,
      environment: conn.env,
      status: conn.env === 'SIMULATION' ? 'SIMULADO' : res.ok ? 'OK' : 'ERRO',
      code: res.code.slice(0, 40),
      message: res.message.slice(0, 2000),
      request,
      response: response.slice(0, 20000),
      userId: user.id,
    });
    if (!res.ok) throw bad(`A AT recusou o pedido: ${res.message}`);
    return { ...res, env: conn.env };
  }

  /** Comunica a série à AT e guarda o código de validação devolvido */
  async register(ctx: CompanyContext, user: AuthUser, id: string) {
    const s = await this.get(ctx.companyId, id);
    if (s.external) throw bad('Série de outro programa: não se comunica');
    if (s.atStatus !== 'POR_COMUNICAR') throw bad('Esta série já foi comunicada (ou está finalizada / anulada)');
    if (s.nextNumber > s.startNumber) throw bad('A série já tem documentos emitidos sem código de validação: crie uma série nova e comunique-a antes de emitir');
    const r = await this.call(ctx, user, s, 'REGISTAR', registerBody(this.info(s), software().certificateNumber), () => ({
      code: '2001',
      message: 'Série registada com sucesso (simulação)',
      validationCode: simulatedCode(`${ctx.companyId}|${s.documentType}|${s.code}`),
    }));
    if (!r.validationCode) throw bad('A AT não devolveu o código de validação');
    const [u] = await this.db
      .update(documentSeries)
      .set({ validationCode: r.validationCode, atStatus: 'ATIVA', communicatedVia: r.env === 'SIMULATION' ? 'SIMULACAO' : 'WS', communicatedAt: new Date() })
      .where(eq(documentSeries.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'series', entityId: id, data: { register: r.validationCode } });
    return u;
  }

  /** Código de validação obtido no Portal das Finanças (comunicação manual) */
  async setCode(ctx: CompanyContext, user: AuthUser, id: string, dto: CodeDto) {
    const s = await this.get(ctx.companyId, id);
    const code = dto.validationCode.trim().toUpperCase();
    if (!isValidValidationCode(code)) throw bad('Código de validação AT inválido (mín. 8 carateres alfanuméricos)');
    if (s.atStatus !== 'POR_COMUNICAR') throw bad('A série já tem código de validação');
    if (s.nextNumber > s.startNumber) throw bad('A série já tem documentos emitidos: o código não pode ser acrescentado');
    const [u] = await this.db
      .update(documentSeries)
      .set({ validationCode: code, atStatus: 'ATIVA', communicatedVia: 'PORTAL', communicatedAt: new Date() })
      .where(eq(documentSeries.id, id))
      .returning();
    const env = (await this.at.connection(ctx.companyId)).env;
    await this.db.insert(atSeriesEvents).values({
      companyId: ctx.companyId,
      seriesId: id,
      action: 'MANUAL',
      environment: env,
      status: 'OK',
      code,
      message: 'Código de validação introduzido à mão (comunicado no Portal das Finanças)',
      userId: user.id,
    });
    return u;
  }

  /** Finaliza a série: comunica o último número emitido; a série deixa de poder emitir */
  async finalize(ctx: CompanyContext, user: AuthUser, id: string, dto: FinalizeDto) {
    const s = await this.get(ctx.companyId, id);
    if (s.atStatus !== 'ATIVA') throw bad('Só se finalizam séries ativas (comunicadas à AT)');
    const last = s.nextNumber - 1;
    if (last < s.startNumber && !dto.justification?.trim()) throw bad('A série não tem documentos: indique a justificação (ou anule a comunicação)');
    await this.call(ctx, user, s, 'FINALIZAR', finalizeBody(this.info(s), Math.max(last, 0), dto.justification?.trim() ?? ''), () => ({
      code: '2002',
      message: 'Série finalizada com sucesso (simulação)',
    }));
    const [u] = await this.db
      .update(documentSeries)
      .set({
        atStatus: 'FINALIZADA',
        active: false,
        isDefault: false,
        finalizedAt: new Date(),
        finalLastNumber: Math.max(last, 0),
        finalJustification: dto.justification?.trim() || null,
      })
      .where(eq(documentSeries.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'series', entityId: id, data: { finalize: last } });
    return u;
  }

  /** Anula a comunicação de uma série registada por erro e sem documentos emitidos */
  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    const s = await this.get(ctx.companyId, id);
    if (s.atStatus !== 'ATIVA') throw bad('Só se anula a comunicação de séries ativas');
    if (s.nextNumber > s.startNumber) throw bad('A série já tem documentos emitidos: não pode ser anulada, só finalizada');
    await this.call(ctx, user, s, 'ANULAR', cancelBody(this.info(s)), () => ({ code: '2003', message: 'Série anulada com sucesso (simulação)' }));
    const [u] = await this.db.update(documentSeries).set({ atStatus: 'ANULADA', active: false, isDefault: false }).where(eq(documentSeries.id, id)).returning();
    return u;
  }

  /** Séries com estatísticas de numeração: emitidos, último número e data, falhas na sequência */
  async overview(companyId: string) {
    const list = await this.list(companyId);
    const stats = await this.db.execute<{ series_id: string; n: number; min: number; max: number; last_date: string; voided: number }>(sql`
      select series_id, count(*)::int n, min(number)::int min, max(number)::int max, max(date)::text last_date, count(*) filter (where status = 'A')::int voided
      from (select series_id, number, date, status from documents where company_id = ${companyId}
            union all select series_id, number, date, status from receipts where company_id = ${companyId}) x
      group by series_id`);
    const by = new Map(stats.rows.map((r) => [r.series_id, r]));
    return list.map((s) => {
      const st = by.get(s.id);
      const issued = st?.n ?? 0;
      const expected = st ? st.max - Math.min(st.min, s.startNumber) + 1 : 0;
      return {
        ...s,
        docClass: docClass(s.documentType),
        docClassLabel: DOC_CLASSES[docClass(s.documentType)],
        seriesKindLabel: SERIES_KINDS[s.seriesKind] ?? s.seriesKind,
        issued,
        voided: st?.voided ?? 0,
        lastNumber: st?.max ?? null,
        lastDocDate: st?.last_date ?? null,
        gaps: Math.max(0, expected - issued),
        nextAtcud: s.validationCode ? `${s.validationCode}-${s.nextNumber}` : null,
      };
    });
  }

  /** Números em falta numa série */
  async gaps(companyId: string, id: string) {
    const s = await this.get(companyId, id);
    const r = await this.db.execute<{ n: number }>(sql`
      select g::int n from generate_series(${s.startNumber}::int, ${s.nextNumber - 1}::int) g
      where not exists (select 1 from documents d where d.series_id = ${id} and d.number = g)
        and not exists (select 1 from receipts r where r.series_id = ${id} and r.number = g)
      order by g limit 500`);
    return r.rows.map((x) => x.n);
  }

  events(companyId: string, seriesId?: string) {
    const conds = [eq(atSeriesEvents.companyId, companyId)];
    if (seriesId) conds.push(eq(atSeriesEvents.seriesId, seriesId));
    return this.db
      .select({
        id: atSeriesEvents.id,
        seriesId: atSeriesEvents.seriesId,
        series: documentSeries.code,
        documentType: documentSeries.documentType,
        action: atSeriesEvents.action,
        environment: atSeriesEvents.environment,
        status: atSeriesEvents.status,
        code: atSeriesEvents.code,
        message: atSeriesEvents.message,
        createdAt: atSeriesEvents.createdAt,
      })
      .from(atSeriesEvents)
      .leftJoin(documentSeries, eq(documentSeries.id, atSeriesEvents.seriesId))
      .where(and(...conds))
      .orderBy(desc(atSeriesEvents.createdAt))
      .limit(500);
  }

  async event(companyId: string, id: string) {
    const [e] = await this.db
      .select()
      .from(atSeriesEvents)
      .where(and(eq(atSeriesEvents.companyId, companyId), eq(atSeriesEvents.id, id)));
    if (!e) throw notFound('Comunicação');
    return e;
  }

  /** Cria as séries do ano indicado a partir das ativas do ano anterior (código com o ano trocado ou acrescentado) */
  async rollover(ctx: CompanyContext, user: AuthUser, dto: RolloverDto) {
    const prev = String(dto.year - 1);
    const all = await this.list(ctx.companyId);
    const created: string[] = [];
    // só as séries do ano anterior (código com o ano) ou as séries por omissão
    for (const s of all.filter((x) => x.active && !x.external && x.atStatus !== 'ANULADA' && (x.code.includes(prev) || x.isDefault))) {
      const code = s.code.includes(prev) ? s.code.replace(prev, String(dto.year)) : `${s.code}${String(dto.year).slice(2)}`;
      if (code === s.code || all.some((x) => x.documentType === s.documentType && x.code === code)) continue;
      await this.create(ctx, user, {
        documentType: s.documentType,
        code,
        description: s.description.replace(prev, String(dto.year)),
        isDefault: false,
        seriesKind: s.seriesKind,
        startNumber: 1,
        startDate: `${dto.year}-01-01`,
      });
      created.push(`${s.documentType} ${code}`);
    }
    return { created };
  }
}

@Controller('series')
export class SeriesController {
  constructor(private readonly svc: SeriesService) {}
  @Get() list(@Company() c: CompanyContext, @Query('type') type?: string) {
    return this.svc.list(c.companyId, type || undefined);
  }
  @Get('overview') overview(@Company() c: CompanyContext) {
    return this.svc.overview(c.companyId);
  }
  @Get('events') events(@Company() c: CompanyContext, @Query('seriesId') seriesId?: string) {
    return this.svc.events(c.companyId, seriesId || undefined);
  }
  @Get('events/:id') event(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.event(c.companyId, id);
  }
  @Get(':id/gaps') gaps(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.gaps(c.companyId, id);
  }
  @Roles('ADMIN') @Post('rollover') rollover(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: RolloverDto) {
    return this.svc.rollover(c, u, dto);
  }
  @Roles('ADMIN') @Post(':id/register') register(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.register(c, u, id);
  }
  @Roles('ADMIN') @Post(':id/code') setCode(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CodeDto) {
    return this.svc.setCode(c, u, id, dto);
  }
  @Roles('ADMIN') @Post(':id/finalize') finalize(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FinalizeDto) {
    return this.svc.finalize(c, u, id, dto);
  }
  @Roles('ADMIN') @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c, u, id);
  }
  @Roles('ADMIN') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SeriesDto) {
    return this.svc.create(c, u, dto);
  }
  @Roles('ADMIN') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SeriesDto) {
    return this.svc.update(c, u, id, dto);
  }
}
