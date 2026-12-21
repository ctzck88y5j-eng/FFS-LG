import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Length, MaxLength, Min } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { tmsSettings, tmsZones } from '../../database/schema';
import { DEFAULT_AUTOMATIONS, DEFAULT_CALENDAR, DEFAULT_COSTS, DEFAULT_RULES, inRanges, num, PT_HOLIDAYS, TmsCore } from './core';

class ZoneDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 100) name: string;
  @IsOptional() @IsArray() @IsString({ each: true }) postalRanges?: string[];
  @IsOptional() @IsArray() @IsInt({ each: true }) weekdays?: number[];
  @IsOptional() @IsString() @MaxLength(5) cutoff?: string;
  @IsOptional() @IsInt() @Min(0) leadDays?: number;
  @IsOptional() @IsString() @MaxLength(9) color?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class SettingsDto {
  @IsOptional() @IsObject() rules?: Record<string, unknown>;
  @IsOptional() @IsObject() calendar?: Record<string, unknown>;
  @IsOptional() @IsObject() automations?: Record<string, unknown>;
  @IsOptional() @IsObject() costs?: Record<string, unknown>;
  @IsOptional() @IsBoolean() reset?: boolean;
}

function pick<T extends Record<string, unknown>>(def: T, v?: Record<string, unknown>): Partial<T> {
  if (!v) return {};
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(def)) {
    if (!(k in v)) continue;
    const x = v[k];
    if (typeof d === 'number') out[k] = num(x);
    else if (typeof d === 'boolean') out[k] = !!x;
    else if (typeof d === 'string') out[k] = String(x ?? '').slice(0, 2000);
    else if (Array.isArray(d)) out[k] = Array.isArray(x) ? x.slice(0, 400) : d;
  }
  return out as Partial<T>;
}

@Injectable()
export class TmsSettingsService {
  constructor(private readonly core: TmsCore) {}

  async zones(companyId: string) {
    const zones = await this.core.rows(sql`select z.id, z.code, z.name, z.postal_ranges "postalRanges", z.weekdays, z.cutoff, z.lead_days "leadDays", z.color, z.active,
        (select count(*)::int from tms_orders o where o.zone_id = z.id and o.date >= current_date - 90) orders90
      from tms_zones z where z.company_id = ${companyId} order by z.code`);
    return zones;
  }

  async saveZone(ctx: CompanyContext, user: AuthUser, dto: ZoneDto, id?: string) {
    for (const r of dto.postalRanges ?? []) if (!/^\d{1,4}(\s*-\s*\d{1,4})?$/.test(r.trim())) throw bad(`Intervalo inválido: ${r} (use 4000-4499 ou 45)`);
    const v: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(dto)) if (x !== undefined) v[k] = x;
    try {
      const [z] = id
        ? await this.core.db
            .update(tmsZones)
            .set(v)
            .where(and(eq(tmsZones.companyId, ctx.companyId), eq(tmsZones.id, id)))
            .returning()
        : await this.core.db
            .insert(tmsZones)
            .values({ ...(v as any), companyId: ctx.companyId })
            .returning();
      if (!z) throw notFound('Zona');
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'zone', z.id, { code: z.code });
      return z;
    } catch (e: any) {
      if (String(e?.message ?? e?.cause?.message).includes('tms_zones_code_uq')) throw bad(`Já existe a zona ${dto.code}`);
      throw e;
    }
  }

  async deleteZone(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.core.db.delete(tmsZones).where(and(eq(tmsZones.companyId, ctx.companyId), eq(tmsZones.id, id)));
    await this.core.log(ctx, user, 'DELETE', 'zone', id);
    return { ok: true };
  }

  /** Atribui a zona às ordens em aberto sem zona */
  async rezone(ctx: CompanyContext, user: AuthUser) {
    const zones = await this.core.rows(sql`select id, postal_ranges r from tms_zones where company_id = ${ctx.companyId} and active order by code`);
    const orders = await this.core.rows(
      sql`select id, kind, dest_postal_code d, origin_postal_code o from tms_orders where company_id = ${ctx.companyId} and status in ('PENDENTE','PLANEADA','ATRIBUIDA')`,
    );
    let n = 0;
    for (const o of orders) {
      const z = zones.find((x) => inRanges(o.kind === 'RECOLHA' ? o.o : o.d, x.r ?? []));
      if (z) {
        await this.core.db.execute(sql`update tms_orders set zone_id = ${z.id} where id = ${o.id}`);
        n++;
      }
    }
    await this.core.log(ctx, user, 'REZONE', 'zone', ctx.companyId, { n });
    return { updated: n };
  }

  async get(companyId: string) {
    const s = await this.core.settings(companyId);
    const audit = await this.core.rows(sql`
      select a.id, a.action, a.entity, a.entity_id "entityId", a.created_at "createdAt", u.name "user"
      from audit_logs a left join users u on u.id = a.user_id where a.company_id = ${companyId} and a.entity like 'tms.%' order by a.created_at desc limit 300`);
    return { ...s, audit, fixedHolidays: PT_HOLIDAYS };
  }

  async save(ctx: CompanyContext, user: AuthUser, dto: SettingsDto) {
    const cur = await this.core.settings(ctx.companyId);
    const next = dto.reset
      ? { rules: {}, calendar: {}, automations: {}, costs: {} }
      : {
          rules: { ...cur.rules, ...pick(DEFAULT_RULES, dto.rules) },
          calendar: { ...cur.calendar, ...pick(DEFAULT_CALENDAR, dto.calendar) },
          automations: { ...cur.automations, ...pick(DEFAULT_AUTOMATIONS, dto.automations) },
          costs: { ...cur.costs, ...pick(DEFAULT_COSTS, dto.costs) },
        };
    const cal = next.calendar as typeof DEFAULT_CALENDAR;
    if (cal.holidays?.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d)))) throw bad('Feriados: use datas AAAA-MM-DD');
    if (cal.workdays && cal.workdays.some((d) => ![1, 2, 3, 4, 5, 6, 7].includes(Number(d)))) throw bad('Dias de trabalho inválidos');
    await this.core.db
      .insert(tmsSettings)
      .values({ companyId: ctx.companyId, ...next })
      .onConflictDoUpdate({ target: tmsSettings.companyId, set: { ...next, updatedAt: new Date() } });
    await this.core.log(ctx, user, dto.reset ? 'RESET' : 'UPDATE', 'settings', ctx.companyId);
    return this.get(ctx.companyId);
  }
}

@Controller('tms/settings')
export class TmsSettingsController {
  constructor(private readonly svc: TmsSettingsService) {}

  @Get() get(@Company() c: CompanyContext) {
    return this.svc.get(c.companyId);
  }
  @Put() @Roles('MANAGER') save(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.svc.save(c, u, dto);
  }
  @Get('zones') zones(@Company() c: CompanyContext) {
    return this.svc.zones(c.companyId);
  }
  @Post('zones') @Roles('MANAGER') createZone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ZoneDto) {
    return this.svc.saveZone(c, u, dto);
  }
  @Put('zones/:id') @Roles('MANAGER') updateZone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ZoneDto) {
    return this.svc.saveZone(c, u, dto, id);
  }
  @Delete('zones/:id') @Roles('MANAGER') deleteZone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteZone(c, u, id);
  }
  @Post('zones/rezone') rezone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.rezone(c, u);
  }
}
