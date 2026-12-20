import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsNumberString, IsOptional, IsString, Length } from 'class-validator';
import Decimal from 'decimal.js';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { documents, pickingLists, vehicles } from '../../database/schema';

export class VehicleDto {
  @IsString() @Length(2, 20) plate: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumberString() tareKg?: string;
  @IsOptional() @IsNumberString() grossKg?: string;
  @IsOptional() @IsNumberString() payloadKg?: string;
  @IsOptional() @IsNumberString() volumeM3?: string;
  @IsOptional() @IsString() driver?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Carga útil: a indicada, ou peso bruto − tara. */
export function payloadOf(v: { tareKg: string; grossKg: string; payloadKg: string }) {
  const p = dec(v.payloadKg);
  if (p.gt(0)) return p;
  const g = dec(v.grossKg).minus(dec(v.tareKg));
  return g.gt(0) ? g : new Decimal(0);
}

/** Avaliação da carga face à viatura: ok, aviso (> 90%) ou excesso. */
export function loadCheck(weightKg: Decimal.Value, v: { tareKg: string; grossKg: string; payloadKg: string } | null | undefined) {
  const w = new Decimal(weightKg || 0);
  if (!v) return { weightKg: w.toFixed(2), payloadKg: null, pct: null, level: 'none' as const, message: '' };
  const cap = payloadOf(v);
  if (cap.lte(0)) return { weightKg: w.toFixed(2), payloadKg: null, pct: null, level: 'none' as const, message: 'A viatura não tem carga útil definida' };
  const pct = w.div(cap).times(100);
  const over = w.minus(cap);
  const level = over.gt(0) ? ('over' as const) : pct.gte(90) ? ('warn' as const) : ('ok' as const);
  const message =
    level === 'over'
      ? `Excesso de carga: ${w.toFixed(0)} kg para ${cap.toFixed(0)} kg de carga útil (+${over.toFixed(0)} kg, ${pct.toFixed(0)}%)`
      : level === 'warn'
        ? `Carga perto do limite: ${pct.toFixed(0)}% da carga útil`
        : '';
  return { weightKg: w.toFixed(2), payloadKg: cap.toFixed(2), pct: Number(pct.toFixed(1)), level, message };
}

@Injectable()
export class VehiclesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, all = false) {
    const conds = [eq(vehicles.companyId, companyId)];
    if (!all) conds.push(eq(vehicles.active, true));
    return this.db
      .select()
      .from(vehicles)
      .where(and(...conds))
      .orderBy(asc(vehicles.plate))
      .then((r) => r.map((v) => ({ ...v, capacityKg: payloadOf(v).toFixed(2) })));
  }

  async get(companyId: string, id: string) {
    const [v] = await this.db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.companyId, companyId), eq(vehicles.id, id)));
    if (!v) throw notFound('Viatura');
    return v;
  }

  private clean(dto: VehicleDto) {
    const plate = dto.plate.toUpperCase().replace(/\s+/g, '').trim();
    if (dto.tareKg && dto.grossKg && dec(dto.grossKg).gt(0) && dec(dto.grossKg).lt(dec(dto.tareKg))) throw bad('O peso bruto não pode ser inferior à tara');
    return { ...dto, plate };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: VehicleDto) {
    const data = this.clean(dto);
    const [dup] = await this.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.plate, data.plate)));
    if (dup) throw bad(`Já existe a viatura ${data.plate}`);
    const [v] = await this.db
      .insert(vehicles)
      .values({ ...data, companyId: ctx.companyId } as never)
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'vehicle', entityId: v.id, data: { plate: v.plate } });
    return v;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: VehicleDto) {
    await this.get(ctx.companyId, id);
    const data = this.clean(dto);
    const [dup] = await this.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.plate, data.plate)));
    if (dup && dup.id !== id) throw bad(`Já existe a viatura ${data.plate}`);
    const [v] = await this.db
      .update(vehicles)
      .set(data as never)
      .where(eq(vehicles.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'vehicle', entityId: id });
    return v;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.get(ctx.companyId, id);
    const [{ n }] = await this.db
      .select({ n: sql<number>`(select count(*) from ${documents} where vehicle_id = ${id}) + (select count(*) from ${pickingLists} where vehicle_id = ${id})` })
      .from(sql`(select 1) x`);
    if (Number(n) > 0) {
      await this.db.update(vehicles).set({ active: false }).where(eq(vehicles.id, id));
      return { deactivated: true };
    }
    await this.db.delete(vehicles).where(eq(vehicles.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'vehicle', entityId: id });
    return { deleted: true };
  }
}

@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly svc: VehiclesService) {}
  @Get() list(@Company() c: CompanyContext, @Query('all') all?: string) {
    return this.svc.list(c.companyId, all === '1');
  }
  @Post() @Roles('MANAGER') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: VehicleDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') @Roles('MANAGER') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VehicleDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Delete(':id') @Roles('MANAGER') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
}
