import { Body, Controller, Get, Injectable, Put } from '@nestjs/common';
import { IsArray, IsBoolean, IsObject, IsOptional } from 'class-validator';
import { sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { wmsSettings } from '../../database/schema';
import { DEFAULT_AUTOMATIONS, DEFAULT_COSTS, DEFAULT_INTEGRATIONS, DEFAULT_PICKING, DEFAULT_PUTAWAY, DEFAULT_RULES, num, WmsCore } from './core';

class SettingsDto {
  @IsOptional() @IsObject() rules?: Record<string, unknown>;
  @IsOptional() @IsObject() picking?: Record<string, unknown>;
  @IsOptional() @IsObject() putaway?: Record<string, unknown>;
  @IsOptional() @IsObject() automations?: Record<string, unknown>;
  @IsOptional() @IsArray() shifts?: Array<Record<string, unknown>>;
  @IsOptional() @IsObject() costs?: Record<string, unknown>;
  @IsOptional() @IsObject() integrations?: Record<string, unknown>;
  @IsOptional() @IsBoolean() reset?: boolean;
}

/** Só aceita as chaves conhecidas, com o tipo do valor por omissão */
function pick<T extends Record<string, unknown>>(def: T, v?: Record<string, unknown>): Partial<T> {
  if (!v) return {};
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(def)) {
    if (!(k in v)) continue;
    const x = v[k];
    if (typeof d === 'number') out[k] = num(x);
    else if (typeof d === 'boolean') out[k] = !!x;
    else if (typeof d === 'string') out[k] = String(x ?? '').slice(0, 40);
    else if (d && typeof d === 'object') out[k] = Object.fromEntries(Object.keys(d).map((kk) => [kk, num((x as any)?.[kk] ?? (d as any)[kk])]));
  }
  return out as Partial<T>;
}

const ENUMS: Record<string, string[]> = {
  'rules.rotation': ['FEFO', 'FIFO', 'LIFO'],
  'picking.strategy': ['INDIVIDUAL', 'LOTE', 'ZONA', 'ONDA', 'ROTA'],
  'picking.pathMode': ['SERPENTINA', 'CORREDOR', 'SEQUENCIA'],
  'putaway.strategy': ['FIXA', 'MESMO_ARTIGO', 'PROXIMA_LIVRE', 'ABC'],
  'putaway.fallback': ['FIXA', 'MESMO_ARTIGO', 'PROXIMA_LIVRE', 'ABC'],
  'integrations.labelPrinter': ['PDF', 'ZPL', 'NENHUMA'],
};

/** Configurações do WMS: regras operacionais, estratégias de picking e de arrumação, automatismos, turnos, custos e integrações */
@Injectable()
export class WmsSettingsService {
  constructor(private readonly core: WmsCore) {}

  async get(companyId: string) {
    const s = await this.core.settings(companyId);
    const audit = await this.core
      .rows(
        sql`select a.id, a.action, a.entity, a.entity_id "entityId", a.created_at "createdAt", u.name "user"
      from audit_logs a left join users u on u.id = a.user_id where a.company_id = ${companyId} and a.entity like 'wms.%' order by a.created_at desc limit 100`,
      )
      .catch(() => []);
    return { ...s, audit, options: ENUMS };
  }

  async save(ctx: CompanyContext, user: AuthUser, dto: SettingsDto) {
    const cur = await this.core.settings(ctx.companyId);
    const next = dto.reset
      ? {
          rules: DEFAULT_RULES,
          picking: DEFAULT_PICKING,
          putaway: DEFAULT_PUTAWAY,
          automations: DEFAULT_AUTOMATIONS,
          costs: DEFAULT_COSTS,
          integrations: DEFAULT_INTEGRATIONS,
          shifts: [] as any[],
        }
      : {
          rules: { ...cur.rules, ...pick(DEFAULT_RULES, dto.rules) },
          picking: { ...cur.picking, ...pick(DEFAULT_PICKING, dto.picking) },
          putaway: { ...cur.putaway, ...pick(DEFAULT_PUTAWAY, dto.putaway) },
          automations: { ...cur.automations, ...pick(DEFAULT_AUTOMATIONS, dto.automations) },
          costs: { ...cur.costs, ...pick(DEFAULT_COSTS, dto.costs) },
          integrations: { ...cur.integrations, ...pick(DEFAULT_INTEGRATIONS, dto.integrations) },
          shifts: dto.shifts
            ? dto.shifts.map((x) => ({
                code: String(x.code ?? '')
                  .toUpperCase()
                  .slice(0, 10),
                name: String(x.name ?? '').slice(0, 40),
                start: String(x.start ?? ''),
                end: String(x.end ?? ''),
              }))
            : cur.shifts,
        };
    for (const [path, values] of Object.entries(ENUMS)) {
      const [g, k] = path.split('.');
      const v = (next as any)[g]?.[k];
      if (v != null && !values.includes(v)) throw bad(`Valor inválido em ${k}: ${v}`);
    }
    for (const sh of next.shifts) {
      if (!sh.code || !/^\d{2}:\d{2}$/.test(sh.start) || !/^\d{2}:\d{2}$/.test(sh.end)) throw bad('Turno inválido (código e horas HH:MM)');
    }
    await this.core.db
      .insert(wmsSettings)
      .values({ companyId: ctx.companyId, ...next, initialized: cur.initialized })
      .onConflictDoUpdate({ target: wmsSettings.companyId, set: { ...next, updatedAt: new Date() } });
    await this.core.log(ctx, user, 'UPDATE', 'settings', ctx.companyId, { reset: !!dto.reset });
    return this.get(ctx.companyId);
  }
}

@Controller('wms/settings')
export class WmsSettingsController {
  constructor(private readonly svc: WmsSettingsService) {}

  @Get() get(@Company() c: CompanyContext) {
    return this.svc.get(c.companyId);
  }
  @Roles('MANAGER')
  @Put()
  save(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.svc.save(c, u, dto);
  }
}
