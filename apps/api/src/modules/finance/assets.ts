import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { fixedAssets, leases, tmsVehicles, vehicles } from '../../database/schema';
import { addMonths } from './calc';
import { r2 } from './ledger';

const n = (v: unknown) => Number(v) || 0;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Categorias de imobilizado, com a vida útil típica (Decreto Regulamentar 25/2009, taxas máximas) */
export const ASSET_CATEGORIES: Array<{ account: string; name: string; years: number }> = [
  { account: '432', name: 'Edifícios e outras construções', years: 50 },
  { account: '433', name: 'Equipamento básico', years: 8 },
  { account: '434', name: 'Equipamento de transporte (viaturas)', years: 4 },
  { account: '435', name: 'Equipamento administrativo e informático', years: 4 },
  { account: '437', name: 'Outros ativos fixos tangíveis', years: 8 },
  { account: '442', name: 'Programas de computador (intangível)', years: 3 },
];

export class AssetDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 200) description: string;
  @IsIn(ASSET_CATEGORIES.map((c) => c.account)) account: string;
  @Matches(DATE) acquisitionDate: string;
  @IsNumberString() value: string;
  @IsOptional() @IsNumberString() residual?: string;
  @IsNumberString() lifeYears: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsUUID() costCenterId?: string | null;
  @IsOptional() @IsUUID() purchaseDocumentId?: string | null;
  @IsOptional() @IsString() supplierName?: string;
  @IsOptional() @Matches(DATE) disposalDate?: string | null;
  @IsOptional() @IsString() notes?: string;
}
export class LeaseDto {
  @IsIn(['LEASING', 'RENTING']) kind: string;
  @IsString() @Length(1, 200) description: string;
  @IsOptional() @IsString() lessor?: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @Matches(DATE) startDate: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(240) months: number;
  @IsNumberString() monthly: string;
  @IsOptional() @IsNumberString() residual?: string;
  @IsOptional() @IsUUID() costCenterId?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

type Asset = typeof fixedAssets.$inferSelect;

/** Depreciação em quotas constantes, mês a mês, até uma data */
export function depreciation(a: Pick<Asset, 'value' | 'residual' | 'lifeYears' | 'acquisitionDate' | 'disposalDate'>, at: string) {
  const months = Math.ceil(n(a.lifeYears) * 12);
  const q = r2((n(a.value) - n(a.residual)) / months);
  const start = a.acquisitionDate.slice(0, 7) + '-01';
  let acc = 0;
  let count = 0;
  const end = a.disposalDate && a.disposalDate < at ? a.disposalDate : at;
  for (let k = 0; k < months; k++) {
    const eom = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + k + 1, 0)).toISOString().slice(0, 10);
    if (eom > end) break;
    acc = r2(acc + q);
    count++;
  }
  return { monthly: q, months, done: count, accumulated: acc, netBook: r2(n(a.value) - acc), fully: count >= months };
}

@Injectable()
export class AssetsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(companyId: string, at: string) {
    const rows = await this.db
      .select({ a: fixedAssets, plate: vehicles.plate })
      .from(fixedAssets)
      .leftJoin(vehicles, eq(vehicles.id, fixedAssets.vehicleId))
      .where(eq(fixedAssets.companyId, companyId))
      .orderBy(asc(fixedAssets.code));
    const y = at.slice(0, 4);
    const items = rows.map(({ a, plate }) => {
      const d = depreciation(a, at);
      const startYear = depreciation(a, `${Number(y) - 1}-12-31`);
      return { ...a, plate, ...d, yearDepreciation: r2(d.accumulated - startYear.accumulated), category: ASSET_CATEGORIES.find((c) => c.account === a.account)?.name ?? a.account };
    });
    const sum = (k: 'value' | 'accumulated' | 'netBook' | 'yearDepreciation') => r2(items.reduce((s, i) => s + n(i[k]), 0));
    const byCategory = ASSET_CATEGORIES.map((c) => {
      const it = items.filter((i) => i.account === c.account);
      return { ...c, count: it.length, value: r2(it.reduce((s, i) => s + n(i.value), 0)), netBook: r2(it.reduce((s, i) => s + i.netBook, 0)) };
    }).filter((c) => c.count);
    return {
      at,
      categories: ASSET_CATEGORIES,
      totals: { value: sum('value'), accumulated: sum('accumulated'), netBook: sum('netBook'), yearDepreciation: sum('yearDepreciation') },
      byCategory,
      items,
    };
  }

  /** Mapa de depreciações por ano de um bem */
  async schedule(companyId: string, id: string) {
    const [a] = await this.db
      .select()
      .from(fixedAssets)
      .where(and(eq(fixedAssets.companyId, companyId), eq(fixedAssets.id, id)));
    if (!a) throw notFound('Bem');
    const d = depreciation(a, '2999-12-31');
    const y0 = Number(a.acquisitionDate.slice(0, 4));
    const years: Array<{ year: number; depreciation: number; accumulated: number; netBook: number }> = [];
    let prev = 0;
    for (let y = y0; ; y++) {
      const v = depreciation(a, `${y}-12-31`);
      years.push({ year: y, depreciation: r2(v.accumulated - prev), accumulated: v.accumulated, netBook: v.netBook });
      prev = v.accumulated;
      if (v.fully || y > y0 + 100 || (a.disposalDate && `${y}-12-31` >= a.disposalDate)) break;
    }
    return { ...a, ...d, years };
  }

  async save(ctx: CompanyContext, user: AuthUser, dto: AssetDto, id?: string) {
    if (n(dto.value) <= 0) throw bad('Indique o valor de aquisição');
    if (n(dto.lifeYears) <= 0) throw bad('Indique a vida útil');
    if (n(dto.residual) >= n(dto.value)) throw bad('O valor residual tem de ser inferior ao valor de aquisição');
    const values = {
      code: dto.code.trim().toUpperCase(),
      description: dto.description.trim(),
      account: dto.account,
      acquisitionDate: dto.acquisitionDate,
      value: dto.value,
      residual: dto.residual ?? '0',
      lifeYears: dto.lifeYears,
      vehicleId: dto.vehicleId || null,
      costCenterId: dto.costCenterId || null,
      purchaseDocumentId: dto.purchaseDocumentId || null,
      supplierName: dto.supplierName ?? '',
      disposalDate: dto.disposalDate || null,
      notes: dto.notes ?? '',
    };
    try {
      const [a] = id
        ? await this.db
            .update(fixedAssets)
            .set(values)
            .where(and(eq(fixedAssets.companyId, ctx.companyId), eq(fixedAssets.id, id)))
            .returning()
        : await this.db
            .insert(fixedAssets)
            .values({ ...values, companyId: ctx.companyId })
            .returning();
      if (!a) throw notFound('Bem');
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: id ? 'UPDATE' : 'CREATE', entity: 'fixed_asset', entityId: a.id });
      return a;
    } catch (e: any) {
      if (String(e?.cause?.code ?? e?.code) === '23505') throw bad(`Já existe um bem com o código ${values.code}`);
      throw e;
    }
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    const [a] = await this.db
      .delete(fixedAssets)
      .where(and(eq(fixedAssets.companyId, ctx.companyId), eq(fixedAssets.id, id)))
      .returning();
    if (!a) throw notFound('Bem');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'fixed_asset', entityId: id });
    return { ok: true };
  }

  /** Investimento (CAPEX) por ano e categoria */
  async capex(companyId: string) {
    const rows = (
      await this.db.execute(sql`select extract(year from acquisition_date)::int y, account, count(*)::int c, sum(value) v from fixed_assets
      where company_id = ${companyId} group by 1, 2 order by 1`)
    ).rows as any[];
    const years = [...new Set(rows.map((r) => r.y))];
    return {
      years: years.map((y) => ({
        year: y,
        total: r2(rows.filter((r) => r.y === y).reduce((a, r) => a + n(r.v), 0)),
        count: rows.filter((r) => r.y === y).reduce((a, r) => a + r.c, 0),
        byCategory: rows
          .filter((r) => r.y === y)
          .map((r) => ({ account: r.account, name: ASSET_CATEGORIES.find((c) => c.account === r.account)?.name ?? r.account, value: n(r.v), count: r.c })),
      })),
    };
  }

  // ── Leasing e renting ──

  async listLeases(companyId: string) {
    const today = todayIso();
    const rows = await this.db
      .select({ l: leases, plate: vehicles.plate })
      .from(leases)
      .leftJoin(vehicles, eq(vehicles.id, leases.vehicleId))
      .where(eq(leases.companyId, companyId))
      .orderBy(asc(leases.startDate));
    return rows.map(({ l, plate }) => {
      const dates = Array.from({ length: l.months }, (_, k) => addMonths(l.startDate, k));
      const left = dates.filter((d) => d >= today).length;
      return {
        ...l,
        plate,
        endDate: dates[dates.length - 1],
        paidMonths: l.months - left,
        remainingMonths: left,
        remaining: r2(left * n(l.monthly) + n(l.residual)),
        total: r2(l.months * n(l.monthly) + n(l.residual)),
      };
    });
  }

  async saveLease(ctx: CompanyContext, user: AuthUser, dto: LeaseDto, id?: string) {
    const values = {
      kind: dto.kind,
      description: dto.description.trim(),
      lessor: dto.lessor ?? '',
      vehicleId: dto.vehicleId || null,
      startDate: dto.startDate,
      months: dto.months,
      monthly: dto.monthly,
      residual: dto.residual ?? '0',
      costCenterId: dto.costCenterId || null,
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    const [l] = id
      ? await this.db
          .update(leases)
          .set(values)
          .where(and(eq(leases.companyId, ctx.companyId), eq(leases.id, id)))
          .returning()
      : await this.db
          .insert(leases)
          .values({ ...values, companyId: ctx.companyId })
          .returning();
    if (!l) throw notFound('Contrato');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: id ? 'UPDATE' : 'CREATE', entity: 'lease', entityId: l.id });
    return l;
  }

  async removeLease(ctx: CompanyContext, user: AuthUser, id: string) {
    const [l] = await this.db
      .delete(leases)
      .where(and(eq(leases.companyId, ctx.companyId), eq(leases.id, id)))
      .returning();
    if (!l) throw notFound('Contrato');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'lease', entityId: id });
    return { ok: true };
  }

  /** Viaturas e equipamentos: o imobilizado e os contratos ligados a cada viatura */
  async vehiclesOverview(companyId: string) {
    const vs = await this.db.select().from(vehicles).where(eq(vehicles.companyId, companyId)).orderBy(asc(vehicles.plate));
    const assets = (await this.list(companyId, todayIso())).items;
    const ls = await this.listLeases(companyId);
    // propriedade indicada na ficha da viatura (Logística › TMS › Gestão de frota)
    const fleet = await this.db
      .select({ id: tmsVehicles.vehicleId, ownership: tmsVehicles.ownership, status: tmsVehicles.status })
      .from(tmsVehicles)
      .where(eq(tmsVehicles.companyId, companyId));
    const OWN: Record<string, string> = { PROPRIA: 'Própria', LEASING: 'Leasing', RENTING: 'Renting', ALUGUER: 'Aluguer' };
    return vs.map((v) => {
      const f = fleet.find((x) => x.id === v.id);
      const derived = assets.some((a) => a.vehicleId === v.id)
        ? 'Própria'
        : ls.some((l) => l.vehicleId === v.id)
          ? ls.find((l) => l.vehicleId === v.id)!.kind === 'LEASING'
            ? 'Leasing'
            : 'Renting'
          : '—';
      return {
        ...v,
        status: f?.status ?? null,
        assets: assets.filter((a) => a.vehicleId === v.id).map((a) => ({ id: a.id, code: a.code, value: n(a.value), netBook: a.netBook })),
        leases: ls.filter((l) => l.vehicleId === v.id).map((l) => ({ id: l.id, kind: l.kind, monthly: n(l.monthly), endDate: l.endDate, remaining: l.remaining })),
        ownership: f ? (OWN[f.ownership] ?? derived) : derived,
      };
    });
  }
}

@Controller('finance/assets')
export class AssetsController {
  constructor(private readonly svc: AssetsService) {}
  @Get() list(@Company() c: CompanyContext, @Query('at') at?: string) {
    return this.svc.list(c.companyId, at || todayIso());
  }
  @Get('capex') capex(@Company() c: CompanyContext) {
    return this.svc.capex(c.companyId);
  }
  @Get('vehicles') vehicles(@Company() c: CompanyContext) {
    return this.svc.vehiclesOverview(c.companyId);
  }
  @Get('leases') leases(@Company() c: CompanyContext) {
    return this.svc.listLeases(c.companyId);
  }
  @Roles('MANAGER') @Post('leases') createLease(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: LeaseDto) {
    return this.svc.saveLease(c, u, dto);
  }
  @Roles('MANAGER') @Put('leases/:id') updateLease(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeaseDto) {
    return this.svc.saveLease(c, u, dto, id);
  }
  @Roles('MANAGER') @Delete('leases/:id') removeLease(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeLease(c, u, id);
  }
  @Get(':id') schedule(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.schedule(c.companyId, id);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: AssetDto) {
    return this.svc.save(c, u, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetDto) {
    return this.svc.save(c, u, dto, id);
  }
  @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
}
