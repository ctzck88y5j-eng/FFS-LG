import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { wmsBins, wmsDocks, wmsZones } from '../../database/schema';
import { ABC_SQL, num, pct, r1, WmsCore, ZONE_TYPES } from './core';

class ZoneDto {
  @IsUUID() warehouseId: string;
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 100) name: string;
  @IsIn(Object.keys(ZONE_TYPES)) type: string;
  @IsOptional() @IsIn(['', 'A', 'B', 'C']) abc?: string;
  @IsOptional() @IsString() @MaxLength(20) temperature?: string;
  @IsOptional() @IsString() @MaxLength(9) color?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class BinDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsUUID() zoneId?: string | null;
  @IsString() @Length(1, 30) code: string;
  @IsOptional() @IsString() @MaxLength(20) aisle?: string;
  @IsOptional() @IsString() @MaxLength(20) rack?: string;
  @IsOptional() @IsString() @MaxLength(20) level?: string;
  @IsOptional() @IsString() @MaxLength(20) position?: string;
  @IsOptional() @IsIn(['PICKING', 'PALETE', 'PRATELEIRA', 'CHAO', 'ESPECIAL']) type?: string;
  @IsOptional() @IsNumberString() capacityL?: string;
  @IsOptional() @IsNumberString() maxWeightKg?: string;
  @IsOptional() @IsInt() @Min(0) maxPallets?: number;
  @IsOptional() @IsInt() pickSeq?: number;
  @IsOptional() @IsInt() x?: number;
  @IsOptional() @IsInt() y?: number;
  @IsOptional() @IsBoolean() blocked?: boolean;
  @IsOptional() @IsString() @MaxLength(120) blockReason?: string;
  @IsOptional() @IsUUID() fixedProductId?: string | null;
  @IsOptional() @IsNumberString() minQty?: string;
  @IsOptional() @IsNumberString() maxQty?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class GenerateBinsDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsUUID() zoneId?: string | null;
  /** Corredores (ex.: "A-D" ou "A,B,C") */
  @IsString() @Length(1, 60) aisles: string;
  @IsInt() @Min(1) @Max(200) racks: number;
  @IsInt() @Min(1) @Max(20) levels: number;
  @IsOptional() @IsInt() @Min(1) @Max(20) positions?: number;
  @IsOptional() @IsIn(['PICKING', 'PALETE', 'PRATELEIRA', 'CHAO']) type?: string;
  @IsOptional() @IsNumberString() capacityL?: string;
  @IsOptional() @IsNumberString() maxWeightKg?: string;
  @IsOptional() @IsInt() @Min(0) maxPallets?: number;
}
class DockDto {
  @IsUUID() warehouseId: string;
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 100) name: string;
  @IsIn(['IN', 'OUT', 'MISTO']) type: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** "A-D" → A,B,C,D; "1-3" → 1,2,3; "A,C" → A,C */
export function expandList(spec: string): string[] {
  return spec
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const m = part.match(/^([A-Za-z]|\d+)\s*-\s*([A-Za-z]|\d+)$/);
      if (!m) return [part.toUpperCase()];
      const [a, b] = [m[1], m[2]];
      if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
        const w = a.length;
        return Array.from({ length: Math.max(0, Number(b) - Number(a) + 1) }, (_, i) => String(Number(a) + i).padStart(w, '0'));
      }
      const [x, y] = [a.toUpperCase().charCodeAt(0), b.toUpperCase().charCodeAt(0)];
      return Array.from({ length: Math.max(0, y - x + 1) }, (_, i) => String.fromCharCode(x + i));
    });
}

@Injectable()
export class WmsLayoutService {
  constructor(private readonly core: WmsCore) {}

  /** Armazéns com indicadores de ocupação */
  async warehouses(companyId: string) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select w.id, w.code, w.name, w.address, w.is_default "isDefault", w.active, w.carrier_id "carrierId",
        (select count(*) from wms_zones z where z.warehouse_id = w.id)::int zones,
        (select count(*) from wms_bins b where b.warehouse_id = w.id and b.type <> 'ESPECIAL' and b.active)::int bins,
        (select count(distinct bs.bin_id) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where bs.warehouse_id = w.id and b.type <> 'ESPECIAL')::int "usedBins",
        (select count(*) from wms_docks d where d.warehouse_id = w.id)::int docks,
        (select coalesce(sum(s.quantity), 0) from stock_levels s where s.warehouse_id = w.id)::float units,
        (select coalesce(sum(s.quantity * p.average_cost), 0) from stock_levels s join products p on p.id = s.product_id where s.warehouse_id = w.id)::float value,
        (select count(distinct s.product_id) from stock_levels s where s.warehouse_id = w.id and s.quantity > 0)::int skus,
        (select coalesce(sum(bs.quantity), 0) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where bs.warehouse_id = w.id and b.code = 'REC')::float "toPutaway"
      from warehouses w where w.company_id = ${companyId} order by w.is_default desc, w.code`);
  }

  // ───── zonas ─────
  async zones(companyId: string, warehouseId?: string) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select z.*, z.warehouse_id "warehouseId", z.sort_order "sortOrder", w.code warehouse,
        (select count(*) from wms_bins b where b.zone_id = z.id and b.active)::int bins,
        (select count(distinct bs.bin_id) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where b.zone_id = z.id)::int "usedBins",
        (select coalesce(sum(bs.quantity), 0) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where b.zone_id = z.id)::float units
      from wms_zones z join warehouses w on w.id = z.warehouse_id
      where z.company_id = ${companyId} ${warehouseId ? sql`and z.warehouse_id = ${warehouseId}` : sql``}
      order by w.code, z.sort_order, z.code`);
  }
  async saveZone(ctx: CompanyContext, user: AuthUser, dto: ZoneDto, id?: string) {
    const v = { ...dto, code: dto.code.trim().toUpperCase(), abc: dto.abc ?? '', temperature: dto.temperature ?? '', color: dto.color || ZONE_TYPES[dto.type]?.color || '' };
    const [w] = await this.core.rows(sql`select id from warehouses where company_id = ${ctx.companyId} and id = ${dto.warehouseId}`);
    if (!w) throw notFound('Armazém');
    const [z] = id
      ? await this.core.db
          .update(wmsZones)
          .set(v)
          .where(and(eq(wmsZones.companyId, ctx.companyId), eq(wmsZones.id, id)))
          .returning()
      : await this.core.db
          .insert(wmsZones)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!z) throw notFound('Zona');
    await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'zone', z.id, { code: z.code });
    return z;
  }

  // ───── posições ─────
  async bins(companyId: string, f: { warehouseId?: string; zoneId?: string; q?: string; free?: string }) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select b.id, b.code, b.aisle, b.rack, b.level, b.position, b.type, b.capacity_l::float "capacityL", b.max_weight_kg::float "maxWeightKg",
        b.max_pallets "maxPallets", b.pick_seq "pickSeq", b.x, b.y, b.blocked, b.block_reason "blockReason", b.active,
        b.min_qty::float "minQty", b.max_qty::float "maxQty", b.warehouse_id "warehouseId", b.zone_id "zoneId", b.fixed_product_id "fixedProductId",
        w.code warehouse, z.code zone, z.name "zoneName", z.type "zoneType", z.color, fp.code "fixedProduct",
        coalesce(o.units, 0)::float units, coalesce(o.used, 0)::float "usedL", coalesce(o.weight, 0)::float "weightKg", coalesce(o.prods, 0)::int products, o.items
      from wms_bins b join warehouses w on w.id = b.warehouse_id left join wms_zones z on z.id = b.zone_id left join products fp on fp.id = b.fixed_product_id
      left join (select bs.bin_id, sum(bs.quantity) units, sum(bs.quantity * p.length_cm * p.width_cm * p.height_cm / 1000) used, sum(bs.quantity * p.weight_kg) weight,
                   count(distinct bs.product_id) prods,
                   string_agg(distinct p.code || ' ×' || trim(to_char(bs.quantity, 'FM999999990.##')), ', ') items
                 from wms_bin_stock bs join products p on p.id = bs.product_id group by 1) o on o.bin_id = b.id
      where b.company_id = ${companyId}
        ${f.warehouseId ? sql`and b.warehouse_id = ${f.warehouseId}` : sql``}
        ${f.zoneId ? sql`and b.zone_id = ${f.zoneId}` : sql``}
        ${f.q ? sql`and (b.code ilike ${'%' + f.q + '%'} or o.items ilike ${'%' + f.q + '%'})` : sql``}
        ${f.free === '1' ? sql`and o.bin_id is null and b.type <> 'ESPECIAL' and not b.blocked` : sql``}
      order by w.code, b.type = 'ESPECIAL' desc, b.aisle, b.rack, b.level, b.position, b.code limit 3000`);
    return rows.map((b: any) => ({ ...b, occupancyPct: b.capacityL ? pct(b.usedL, b.capacityL) : b.units > 0 ? null : 0 }));
  }

  async saveBin(ctx: CompanyContext, user: AuthUser, dto: BinDto, id?: string) {
    const v: any = { ...dto, code: dto.code.trim().toUpperCase() };
    if (!id) {
      await this.core.db.transaction((tx) => this.core.ensureWarehouse(tx, ctx.companyId, dto.warehouseId));
      if (!v.zoneId) {
        const [z] = await this.core.rows(sql`select id from wms_zones where warehouse_id = ${dto.warehouseId} and type = 'RESERVA' limit 1`);
        v.zoneId = z?.id ?? null;
      }
    } else {
      const old = await this.core.bin(ctx.companyId, id);
      if (old.type === 'ESPECIAL' && v.code !== old.code) throw bad('Não pode mudar o código de uma posição especial');
    }
    try {
      const [b] = id
        ? await this.core.db
            .update(wmsBins)
            .set(v)
            .where(and(eq(wmsBins.companyId, ctx.companyId), eq(wmsBins.id, id)))
            .returning()
        : await this.core.db
            .insert(wmsBins)
            .values({ ...v, companyId: ctx.companyId })
            .returning();
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'bin', b.id, { code: b.code, blocked: b.blocked });
      return b;
    } catch (e: any) {
      if (String(e?.message ?? e?.cause?.message).includes('wms_bins_uq')) throw bad(`Já existe a posição ${v.code} neste armazém`);
      throw e;
    }
  }

  async removeBin(ctx: CompanyContext, user: AuthUser, id: string) {
    const b = await this.core.bin(ctx.companyId, id);
    if (b.type === 'ESPECIAL') throw bad('As posições especiais não podem ser apagadas');
    const [{ n }] = await this.core.rows(sql`select count(*)::int n from wms_bin_stock where bin_id = ${id} and quantity > 0`);
    if (n) throw bad('A posição tem stock: mova-o primeiro');
    await this.core.db.delete(wmsBins).where(eq(wmsBins.id, id));
    await this.core.log(ctx, user, 'DELETE', 'bin', id, { code: b.code });
    return { ok: true };
  }

  /** Cria posições em série: corredores × estantes × níveis (× posições), com o código A-01-1 e a ordem de percurso */
  async generate(ctx: CompanyContext, user: AuthUser, dto: GenerateBinsDto) {
    const aisles = expandList(dto.aisles);
    if (!aisles.length) throw bad('Indique os corredores');
    const total = aisles.length * dto.racks * dto.levels * (dto.positions ?? 1);
    if (total > 5000) throw bad(`Seriam ${total} posições: o máximo de uma vez é 5000`);
    return this.core.db.transaction(async (tx) => {
      await this.core.ensureWarehouse(tx, ctx.companyId, dto.warehouseId);
      const [{ seq }] = await this.core.rows<{ seq: number }>(sql`select coalesce(max(pick_seq), 0)::int seq from wms_bins where warehouse_id = ${dto.warehouseId}`, tx);
      const values: Array<typeof wmsBins.$inferInsert> = [];
      let n = seq;
      aisles.forEach((a, ai) => {
        // percurso em serpentina: corredores ímpares no sentido inverso
        const racks = Array.from({ length: dto.racks }, (_, i) => i + 1);
        if (ai % 2) racks.reverse();
        for (const r of racks)
          for (let l = 1; l <= dto.levels; l++)
            for (let p = 1; p <= (dto.positions ?? 1); p++) {
              const rack = String(r).padStart(2, '0');
              values.push({
                companyId: ctx.companyId,
                warehouseId: dto.warehouseId,
                zoneId: dto.zoneId ?? null,
                code: [a, rack, l, ...(dto.positions && dto.positions > 1 ? [p] : [])].join('-'),
                aisle: a,
                rack,
                level: String(l),
                position: dto.positions && dto.positions > 1 ? String(p) : '',
                type: dto.type ?? 'PALETE',
                capacityL: dto.capacityL ?? '0',
                maxWeightKg: dto.maxWeightKg ?? '0',
                maxPallets: dto.maxPallets ?? 0,
                pickSeq: ++n,
                x: ai * 3 + 1,
                y: r,
              });
            }
      });
      let created = 0;
      for (let i = 0; i < values.length; i += 500) {
        const r = await tx
          .insert(wmsBins)
          .values(values.slice(i, i + 500))
          .onConflictDoNothing()
          .returning({ id: wmsBins.id });
        created += r.length;
      }
      await this.core.log(ctx, user, 'CREATE', 'bins', dto.warehouseId, { aisles: dto.aisles, created });
      return { created, skipped: values.length - created };
    });
  }

  /** Mapa digital: corredores e estantes com ocupação e alertas por posição */
  async map(companyId: string, warehouseId: string) {
    const bins = await this.bins(companyId, { warehouseId });
    const zones = await this.zones(companyId, warehouseId);
    const regular = bins.filter((b: any) => b.type !== 'ESPECIAL');
    const aisles = [...new Set(regular.map((b: any) => b.aisle || '—'))].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true }));
    const grid = aisles.map((a) => {
      const inAisle = regular.filter((b: any) => (b.aisle || '—') === a);
      const racks = [...new Set(inAisle.map((b: any) => b.rack || '—'))].sort((x, y) => x.localeCompare(y, 'pt', { numeric: true }));
      return {
        aisle: a,
        racks: racks.map((r) => {
          const cells = inAisle.filter((b: any) => (b.rack || '—') === r).sort((x: any, y: any) => String(y.level).localeCompare(String(x.level), 'pt', { numeric: true }));
          return { rack: r, bins: cells };
        }),
      };
    });
    return { zones, special: bins.filter((b: any) => b.type === 'ESPECIAL'), aisles: grid };
  }

  /** Capacidade de armazenamento por armazém e zona */
  async capacity(companyId: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select w.code warehouse, coalesce(z.name, 'Sem zona') zone, z.type,
        count(b.id)::int bins, count(o.bin_id)::int used, count(*) filter (where b.blocked)::int blocked,
        coalesce(sum(b.capacity_l), 0)::float "capacityL", coalesce(sum(o.used), 0)::float "usedL",
        coalesce(sum(b.max_pallets), 0)::int pallets, coalesce(sum(b.max_weight_kg), 0)::float "maxWeightKg", coalesce(sum(o.weight), 0)::float "weightKg"
      from wms_bins b join warehouses w on w.id = b.warehouse_id left join wms_zones z on z.id = b.zone_id
      left join (select bs.bin_id, sum(bs.quantity * p.length_cm * p.width_cm * p.height_cm / 1000) used, sum(bs.quantity * p.weight_kg) weight
                 from wms_bin_stock bs join products p on p.id = bs.product_id where bs.quantity > 0 group by 1) o on o.bin_id = b.id
      where b.company_id = ${companyId} and b.type <> 'ESPECIAL' and b.active
      group by 1, 2, 3, z.sort_order order by 1, z.sort_order`);
    const out = rows.map((r: any) => ({ ...r, usedPct: pct(r.used, r.bins), volumePct: r.capacityL ? pct(r.usedL, r.capacityL) : null, free: r.bins - r.used - r.blocked }));
    const t = out.reduce((a: any, r: any) => ({ bins: a.bins + r.bins, used: a.used + r.used, capacityL: a.capacityL + r.capacityL, usedL: a.usedL + r.usedL }), {
      bins: 0,
      used: 0,
      capacityL: 0,
      usedL: 0,
    });
    return { rows: out, total: { ...t, usedPct: pct(t.used, t.bins), volumePct: t.capacityL ? pct(t.usedL, t.capacityL) : null } };
  }

  /**
   * Slotting: classe ABC de cada artigo (saídas 90 dias) face à zona onde está.
   * Artigos A fora do picking, ou C a ocupar o picking, recebem sugestão de nova posição.
   */
  async slotting(companyId: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      with abc as (select p.id, p.code, p.description, ${sql.raw(ABC_SQL)} cls,
                     (select coalesce(sum(-m.quantity), 0) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 90)::float out90,
                     (select count(*) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 90)::int picks90
                   from products p where p.company_id = ${companyId} and p.track_stock and p.active)
      select a.*, bs.warehouse_id "warehouseId", w.code warehouse, b.id "binId", b.code bin, b.pick_seq "pickSeq", z.type "zoneType", z.name zone, sum(bs.quantity)::float qty
      from abc a join wms_bin_stock bs on bs.product_id = a.id join wms_bins b on b.id = bs.bin_id join warehouses w on w.id = bs.warehouse_id
      left join wms_zones z on z.id = b.zone_id
      where bs.quantity > 0 and b.type <> 'ESPECIAL'
      group by a.id, a.code, a.description, a.cls, a.out90, a.picks90, bs.warehouse_id, w.code, b.id, b.code, b.pick_seq, z.type, z.name
      order by a.picks90 desc`);
    const maxSeq = Math.max(1, ...rows.map((r: any) => num(r.pickSeq)));
    const out = [] as any[];
    for (const r of rows as any[]) {
      const far = r.pickSeq > maxSeq * 0.5;
      let issue = '';
      if (r.cls === 'A' && r.zoneType !== 'PICKING') issue = 'Artigo de alta rotação fora da zona de picking';
      else if (r.cls === 'A' && far) issue = 'Artigo de alta rotação longe da expedição';
      else if (r.cls === 'C' && r.zoneType === 'PICKING') issue = 'Artigo de baixa rotação a ocupar o picking';
      let suggestion = null;
      if (issue) suggestion = await this.core.suggestBin(companyId, r.id, r.warehouseId, r.qty, r.cls === 'C' ? 'PROXIMA_LIVRE' : 'ABC');
      out.push({ ...r, issue, suggestion: suggestion && suggestion.binId !== r.binId ? suggestion : null, score: r.cls === 'A' ? r1(r.picks90 * (far ? 2 : 1)) : r.picks90 });
    }
    const summary = ['A', 'B', 'C'].map((c) => ({
      cls: c,
      products: new Set(out.filter((r) => r.cls === c).map((r) => r.id)).size,
      issues: out.filter((r) => r.cls === c && r.issue).length,
    }));
    return { rows: out, summary };
  }

  // ───── cais ─────
  async docks(companyId: string) {
    return this.core.rows(sql`select d.*, d.warehouse_id "warehouseId", w.code warehouse,
        (select count(*) from wms_yard_visits v where v.dock_id = d.id and v.status = 'CAIS')::int busy
      from wms_docks d join warehouses w on w.id = d.warehouse_id where d.company_id = ${companyId} order by w.code, d.code`);
  }
  async saveDock(ctx: CompanyContext, user: AuthUser, dto: DockDto, id?: string) {
    const v = { ...dto, code: dto.code.trim().toUpperCase() };
    const [d] = id
      ? await this.core.db
          .update(wmsDocks)
          .set(v)
          .where(and(eq(wmsDocks.companyId, ctx.companyId), eq(wmsDocks.id, id)))
          .returning()
      : await this.core.db
          .insert(wmsDocks)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!d) throw notFound('Cais');
    await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'dock', d.id, { code: d.code });
    return d;
  }
}

const M = 'MANAGER';

@Controller('wms')
export class WmsLayoutController {
  constructor(private readonly svc: WmsLayoutService) {}
  @Get('warehouses') warehouses(@Company() c: CompanyContext) {
    return this.svc.warehouses(c.companyId);
  }
  @Get('zones') zones(@Company() c: CompanyContext, @Query('warehouseId') w?: string) {
    return this.svc.zones(c.companyId, w);
  }
  @Roles(M) @Post('zones') createZone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: ZoneDto) {
    return this.svc.saveZone(c, u, d);
  }
  @Roles(M) @Put('zones/:id') updateZone(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: ZoneDto) {
    return this.svc.saveZone(c, u, d, id);
  }
  @Get('bins') bins(@Company() c: CompanyContext, @Query('warehouseId') w?: string, @Query('zoneId') z?: string, @Query('q') q?: string, @Query('free') free?: string) {
    return this.svc.bins(c.companyId, { warehouseId: w, zoneId: z, q, free });
  }
  @Roles(M) @Post('bins') createBin(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: BinDto) {
    return this.svc.saveBin(c, u, d);
  }
  @Roles(M) @Post('bins/generate') generate(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: GenerateBinsDto) {
    return this.svc.generate(c, u, d);
  }
  @Roles(M) @Put('bins/:id') updateBin(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: BinDto) {
    return this.svc.saveBin(c, u, d, id);
  }
  @Roles(M) @Delete('bins/:id') removeBin(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeBin(c, u, id);
  }
  @Get('map') map(@Company() c: CompanyContext, @Query('warehouseId', ParseUUIDPipe) w: string) {
    return this.svc.map(c.companyId, w);
  }
  @Get('capacity') capacity(@Company() c: CompanyContext) {
    return this.svc.capacity(c.companyId);
  }
  @Get('slotting') slotting(@Company() c: CompanyContext) {
    return this.svc.slotting(c.companyId);
  }
  @Get('docks') docks(@Company() c: CompanyContext) {
    return this.svc.docks(c.companyId);
  }
  @Roles(M) @Post('docks') createDock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: DockDto) {
    return this.svc.saveDock(c, u, d);
  }
  @Roles(M) @Put('docks/:id') updateDock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: DockDto) {
    return this.svc.saveDock(c, u, d, id);
  }
}
