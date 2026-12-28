import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { documents, pickingLists, wmsPackages, wmsShipments, wmsTasks, wmsYardVisits } from '../../database/schema';
import { PickingService } from '../sales/picking';
import { num, pct, r1, r2, WmsCore } from './core';

type Row = any;

class WaveDto {
  @IsIn(['INDIVIDUAL', 'LOTE', 'ZONA', 'ONDA', 'ROTA']) strategy: string;
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) documentIds: string[];
  @IsOptional() @IsUUID() operatorId?: string | null;
  @IsOptional() @IsUUID() zoneId?: string | null;
  @IsOptional() @IsString() @MaxLength(30) waveCode?: string;
  /** Separação nas listas com várias encomendas: TOTAL (por artigo, distribui no fim) ou ORDER (encomenda a encomenda) */
  @IsOptional() @IsIn(['TOTAL', 'ORDER']) mode?: 'TOTAL' | 'ORDER';
}
class PickingUpdateDto {
  @IsOptional() @IsUUID() operatorId?: string | null;
  @IsOptional() @IsUUID() zoneId?: string | null;
  @IsOptional() @IsString() @MaxLength(30) waveCode?: string;
  @IsOptional() @IsIn(['INDIVIDUAL', 'LOTE', 'ZONA', 'ONDA', 'ROTA', '']) strategy?: string;
}
class QtyLineDto {
  @IsUUID() productId: string;
  @IsNumberString() quantity: string;
}
class CheckDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => QtyLineDto) lines: QtyLineDto[];
}
class PackageDto {
  @IsUUID() pickingId: string;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsIn(['CAIXA', 'PALETE']) type?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => QtyLineDto) contents: QtyLineDto[];
  @IsOptional() @IsNumberString() lengthCm?: string;
  @IsOptional() @IsNumberString() widthCm?: string;
  @IsOptional() @IsNumberString() heightCm?: string;
}
class PackageUpdateDto {
  @IsOptional() @IsNumberString() weightKg?: string | null;
  @IsOptional() @IsNumberString() lengthCm?: string;
  @IsOptional() @IsNumberString() widthCm?: string;
  @IsOptional() @IsNumberString() heightCm?: string;
  @IsOptional() @IsBoolean() labelPrinted?: boolean;
}
class PalletDto {
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) packageIds: string[];
}
class ShipmentDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsUUID() dockId?: string | null;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsOptional() @IsUUID() routeId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) destination?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) documentIds?: string[];
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class LoadDto {
  @IsUUID() documentId: string;
  @IsBoolean() loaded: boolean;
}
class DispatchDto {
  @IsOptional() @IsBoolean() force?: boolean;
}

/** Caixas padrão (litros úteis) para a sugestão de embalagem */
const BOXES = [
  { code: 'P', name: 'Caixa pequena 30×20×20', l: 30, w: 20, h: 20 },
  { code: 'M', name: 'Caixa média 40×30×30', l: 40, w: 30, h: 30 },
  { code: 'G', name: 'Caixa grande 60×40×40', l: 60, w: 40, h: 40 },
];
const PALLET = { l: 120, w: 80, h: 150, maxKg: 1000 };
const vol = (l: number, w: number, h: number) => (l * w * h) / 1000;

/**
 * Saídas do armazém: picking (estratégias, ondas, percurso), packing (conferência, volumes, paletes, peso)
 * e expedição (cargas, cais, sequência de carga, conferência de saída e documentos de transporte).
 */
@Injectable()
export class WmsOutboundService {
  constructor(
    private readonly core: WmsCore,
    private readonly picking: PickingService,
  ) {}

  // ───────────── picking ─────────────

  async pickingLists(companyId: string, status?: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select l.id, l.number, l.mode, l.status, l.strategy, l.wave_code "waveCode", l.zone_id "zoneId", z.name zone, l.operator_id "operatorId", o.name operator,
        l.created_at "createdAt", l.started_at "startedAt", l.checked_at "checkedAt", l.packed_at "packedAt", l.completed_at "completedAt",
        w.code warehouse, v.plate vehicle,
        (select count(*)::int from picking_list_orders x where x.picking_id = l.id) orders,
        (select count(*)::int from stock_reservations r join picking_list_orders x on x.document_id = r.document_id where x.picking_id = l.id) lines,
        (select coalesce(sum(r.quantity), 0)::float from stock_reservations r join picking_list_orders x on x.document_id = r.document_id where x.picking_id = l.id) reserved,
        (select coalesce(sum(r.picked_quantity), 0)::float from stock_reservations r join picking_list_orders x on x.document_id = r.document_id where x.picking_id = l.id) picked,
        (select count(*)::int from wms_packages p where p.picking_id = l.id and p.type = 'CAIXA') packages
      from picking_lists l left join wms_zones z on z.id = l.zone_id left join wms_operators o on o.id = l.operator_id
      left join warehouses w on w.id = l.warehouse_id left join vehicles v on v.id = l.vehicle_id
      where l.company_id = ${companyId} ${status ? sql`and l.status = ${status}` : sql`and l.status <> 'CANCELLED'`}
      order by l.number desc limit 300`);
    return rows.map((r) => ({
      ...r,
      stage: r.status === 'OPEN' ? (r.startedAt ? 'EM PICKING' : 'POR INICIAR') : r.packedAt ? 'EMBALADO' : r.checkedAt ? 'CONFERIDO' : r.status === 'DONE' ? 'SEPARADO' : r.status,
      progress: r.status === 'OPEN' ? 0 : pct(r.picked, r.reserved),
    }));
  }

  /** Encomendas para preparar, com o agrupamento por zona de entrega (cidade) */
  async orders(companyId: string) {
    const list = await this.picking.openOrders(companyId);
    const extra = await this.core.rows(sql`
      select d.id, d.customer_postal_code "postalCode",
        coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float "weightKg"
      from documents d where d.company_id = ${companyId} and d.document_type = 'NE' and d.status = 'N'`);
    const ex = new Map(extra.map((e) => [e.id, e]));
    const out = list.map((o: any) => ({ ...o, ...(ex.get(o.id) ?? {}), zone: o.customerCity || 'Sem localidade' }));
    const groups = new Map<string, { zone: string; orders: number; weightKg: number; ready: number }>();
    for (const o of out) {
      if (o.picking) continue;
      const g = groups.get(o.zone) ?? { zone: o.zone, orders: 0, weightKg: 0, ready: 0 };
      g.orders++;
      g.weightKg = r1(g.weightKg + num(o.weightKg));
      if (o.stock === 'COMPLETA') g.ready++;
      groups.set(o.zone, g);
    }
    return { orders: out, zones: [...groups.values()].sort((a, b) => b.orders - a.orders) };
  }

  /**
   * Cria listas de picking pela estratégia: INDIVIDUAL (uma por encomenda), LOTE (todas numa só),
   * ONDA (uma lista com código de onda), ZONA (lista só com o percurso de uma zona), ROTA (uma lista por localidade).
   */
  async createWave(ctx: CompanyContext, user: AuthUser, dto: WaveDto) {
    const ids = [...new Set(dto.documentIds)];
    const s = await this.core.settings(ctx.companyId);
    const groups: string[][] = [];
    if (dto.strategy === 'INDIVIDUAL') ids.forEach((i) => groups.push([i]));
    else if (dto.strategy === 'ROTA') {
      const rows = await this.core.rows(
        sql`select id, customer_city city from documents where company_id = ${ctx.companyId} and id in (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})`,
      );
      const by = new Map<string, string[]>();
      for (const r of rows) by.set(r.city || '', [...(by.get(r.city || '') ?? []), r.id]);
      groups.push(...by.values());
    } else {
      for (let i = 0; i < ids.length; i += Math.max(1, s.picking.batchMaxOrders || ids.length)) groups.push(ids.slice(i, i + Math.max(1, s.picking.batchMaxOrders || ids.length)));
    }
    const waveCode = dto.waveCode || (dto.strategy === 'ONDA' ? `O${todayIso().replaceAll('-', '').slice(2)}-${Math.floor(Date.now() / 1000) % 10000}` : '');
    const created: Row[] = [];
    const errors: string[] = [];
    for (const g of groups) {
      try {
        const list = await this.picking.create(ctx, user, {
          mode: g.length === 1 ? 'ORDER' : (dto.mode ?? 'TOTAL'),
          documentIds: g,
          notes: dto.strategy === 'ROTA' ? 'Picking por rota' : '',
        });
        await this.core.db
          .update(pickingLists)
          .set({ strategy: dto.strategy, waveCode, zoneId: dto.zoneId ?? null, operatorId: dto.operatorId ?? null })
          .where(eq(pickingLists.id, list.id));
        await this.core.db.insert(wmsTasks).values({
          companyId: ctx.companyId,
          warehouseId: list.warehouseId,
          kind: 'PICKING',
          status: dto.operatorId ? 'ATRIBUIDA' : 'PENDENTE',
          title: `Picking n.º ${list.number}${waveCode ? ` · onda ${waveCode}` : ''} (${g.length} enc.)`,
          operatorId: dto.operatorId ?? null,
          refType: 'PICKING',
          refId: list.id,
          lines: g.length,
          createdBy: user.id,
        });
        created.push({ id: list.id, number: list.number, orders: g.length });
      } catch (e: any) {
        errors.push(e?.message ?? String(e));
      }
    }
    if (!created.length) throw bad(errors[0] ?? 'Nenhuma lista criada');
    await this.core.log(ctx, user, 'CREATE', 'wave', created[0].id, { strategy: dto.strategy, waveCode, lists: created.length });
    return { created, errors, waveCode };
  }

  async updatePicking(ctx: CompanyContext, user: AuthUser, id: string, dto: PickingUpdateDto) {
    const [l] = await this.core.db
      .update(pickingLists)
      .set({
        ...(dto.operatorId !== undefined ? { operatorId: dto.operatorId } : {}),
        ...(dto.zoneId !== undefined ? { zoneId: dto.zoneId } : {}),
        ...(dto.waveCode !== undefined ? { waveCode: dto.waveCode } : {}),
        ...(dto.strategy !== undefined ? { strategy: dto.strategy } : {}),
      })
      .where(and(eq(pickingLists.companyId, ctx.companyId), eq(pickingLists.id, id)))
      .returning();
    if (!l) throw notFound('Lista de picking');
    if (dto.operatorId !== undefined)
      await this.core.db
        .update(wmsTasks)
        .set({ operatorId: dto.operatorId, status: dto.operatorId ? 'ATRIBUIDA' : 'PENDENTE' })
        .where(and(eq(wmsTasks.refType, 'PICKING'), eq(wmsTasks.refId, id), sql`${wmsTasks.status} in ('PENDENTE','ATRIBUIDA')`));
    await this.core.log(ctx, user, 'UPDATE', 'picking', id, dto as any);
    return { ok: true };
  }

  async startPicking(ctx: CompanyContext, user: AuthUser, id: string) {
    const [l] = await this.core.db
      .update(pickingLists)
      .set({ startedAt: sql`coalesce(${pickingLists.startedAt}, now())` })
      .where(and(eq(pickingLists.companyId, ctx.companyId), eq(pickingLists.id, id), eq(pickingLists.status, 'OPEN')))
      .returning();
    if (!l) throw bad('A lista não está em preparação');
    await this.core.db
      .update(wmsTasks)
      .set({ status: 'CURSO', startedAt: sql`coalesce(${wmsTasks.startedAt}, now())` })
      .where(and(eq(wmsTasks.refType, 'PICKING'), eq(wmsTasks.refId, id), sql`${wmsTasks.status} in ('PENDENTE','ATRIBUIDA')`));
    await this.core.log(ctx, user, 'START', 'picking', id);
    return { ok: true };
  }

  /**
   * Percurso otimizado: de onde tirar cada artigo (pela rotação), ordenado pela sequência das posições
   * (serpentina pelos corredores). Na estratégia por zona, separa o que é da zona do resto.
   */
  async path(companyId: string, id: string) {
    await this.core.sync(companyId);
    const [l] = await this.core.rows(sql`select id, number, warehouse_id, zone_id, status from picking_lists where company_id = ${companyId} and id = ${id}`);
    if (!l) throw notFound('Lista de picking');
    const wh = l.warehouse_id ?? (await this.core.rows(sql`select id from warehouses where company_id = ${companyId} and active order by is_default desc, code limit 1`))[0]?.id;
    const need = await this.core.rows(sql`
      select r.product_id, p.code, p.description, p.unit, p.weight_kg::float weight, sum(coalesce(r.picked_quantity, r.quantity))::float q,
        string_agg(distinct d.full_number, ', ') orders
      from stock_reservations r join picking_list_orders x on x.document_id = r.document_id join products p on p.id = r.product_id
      join documents d on d.id = r.document_id
      where x.picking_id = ${id} group by 1, 2, 3, 4, 5 having sum(coalesce(r.picked_quantity, r.quantity)) > 0`);
    const steps: Row[] = [];
    for (const n of need) {
      const picks = wh ? await this.core.allocate(this.core.db, companyId, n.product_id, wh, n.q) : [];
      let left = n.q;
      for (const p of picks) {
        const [b] = await this.core.rows(sql`select b.code, b.aisle, b.pick_seq, b.zone_id, z.name zone, z.type ztype, z.sort_order zs, lt.code lot, lt.expiry_date expiry
            from wms_bins b left join wms_zones z on z.id = b.zone_id left join wms_lots lt on lt.id = ${p.lotId}::uuid where b.id = ${p.binId}`);
        steps.push({
          productId: n.product_id,
          code: n.code,
          description: n.description,
          unit: n.unit,
          orders: n.orders,
          binId: p.binId,
          bin: b?.code,
          aisle: b?.aisle ?? '',
          zone: b?.zone ?? '',
          zoneId: b?.zone_id ?? null,
          inZone: !l.zone_id || b?.zone_id === l.zone_id,
          held: ['QUARENTENA', 'DEVOLUCOES'].includes(b?.ztype),
          lot: b?.lot ?? null,
          expiry: b?.expiry ? String(b.expiry).slice(0, 10) : null,
          quantity: p.quantity.toNumber(),
          weightKg: r2(p.quantity.toNumber() * num(n.weight)),
          _seq: (num(b?.zs) + 1) * 100000 + num(b?.pick_seq),
        });
        left -= p.quantity.toNumber();
      }
      if (left > 0.0001)
        steps.push({ productId: n.product_id, code: n.code, description: n.description, unit: n.unit, orders: n.orders, bin: null, quantity: r2(left), missing: true, _seq: 1e12 });
    }
    steps.sort((a, b) => a._seq - b._seq);
    let aisleChanges = 0;
    steps.forEach((s, i) => {
      s.step = i + 1;
      if (i && s.aisle !== steps[i - 1].aisle) aisleChanges++;
      delete s._seq;
    });
    const zones = new Map<string, { zone: string; steps: number; quantity: number }>();
    for (const s of steps) {
      const z = zones.get(s.zone || '—') ?? { zone: s.zone || '—', steps: 0, quantity: 0 };
      z.steps++;
      z.quantity = r2(z.quantity + num(s.quantity));
      zones.set(z.zone, z);
    }
    return {
      number: l.number,
      steps,
      zones: [...zones.values()],
      summary: {
        steps: steps.length,
        aisles: new Set(steps.map((s) => s.aisle).filter(Boolean)).size,
        aisleChanges,
        missing: steps.filter((s) => s.missing).length,
        weightKg: r1(steps.reduce((a, s) => a + num(s.weightKg), 0)),
      },
    };
  }

  /** Controlo de preparação: conferência final do separado (por artigo) */
  async check(ctx: CompanyContext, user: AuthUser, id: string, dto: CheckDto) {
    const [l] = await this.core.rows(sql`select id, status from picking_lists where company_id = ${ctx.companyId} and id = ${id}`);
    if (!l) throw notFound('Lista de picking');
    if (l.status !== 'DONE') throw bad('Conclua primeiro o picking (separação) desta lista');
    const exp = await this.core.rows(sql`
      select r.product_id, p.code, p.description, sum(coalesce(r.picked_quantity, 0))::float q
      from stock_reservations r join picking_list_orders x on x.document_id = r.document_id join products p on p.id = r.product_id
      where x.picking_id = ${id} group by 1, 2, 3`);
    const got = new Map(dto.lines.map((x) => [x.productId, num(x.quantity)]));
    const diffs = exp
      .map((e) => ({
        productId: e.product_id,
        code: e.code,
        description: e.description,
        expected: e.q,
        checked: got.get(e.product_id) ?? 0,
        difference: r2((got.get(e.product_id) ?? 0) - e.q),
      }))
      .filter((d) => Math.abs(d.difference) > 0.0001);
    if (!diffs.length) {
      await this.core.db.update(pickingLists).set({ checkedAt: new Date() }).where(eq(pickingLists.id, id));
      await this.core.log(ctx, user, 'CHECK', 'picking', id, { ok: true });
    }
    return { ok: !diffs.length, differences: diffs };
  }

  // ───────────── packing ─────────────

  async packingQueue(companyId: string) {
    return (await this.pickingLists(companyId, 'DONE')).filter((l) => !l.packedAt);
  }

  async packing(companyId: string, pickingId: string) {
    const [l] = await this.core.rows(
      sql`select id, number, status, checked_at "checkedAt", packed_at "packedAt" from picking_lists where company_id = ${companyId} and id = ${pickingId}`,
    );
    if (!l) throw notFound('Lista de picking');
    const s = await this.core.settings(companyId);
    const lines = await this.core.rows(sql`
      select r.document_id "documentId", d.full_number "fullNumber", d.customer_name "customerName", d.customer_city city, d.customer_id "customerId",
        r.product_id "productId", p.code, p.description, p.unit, p.weight_kg::float "weightKg", p.length_cm::float l, p.width_cm::float w, p.height_cm::float h,
        p.units_per_pallet::float "unitsPerPallet", sum(coalesce(r.picked_quantity, 0))::float quantity
      from stock_reservations r join picking_list_orders x on x.document_id = r.document_id join products p on p.id = r.product_id join documents d on d.id = r.document_id
      where x.picking_id = ${pickingId} group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14 having sum(coalesce(r.picked_quantity, 0)) > 0 order by 2, 7`);
    const packages = await this.core.rows(sql`
      select id, code, type, document_id "documentId", pallet_id "palletId", contents, expected_weight_kg::float "expectedWeightKg", weight_kg::float "weightKg",
        length_cm::float "lengthCm", width_cm::float "widthCm", height_cm::float "heightCm", label_printed "labelPrinted", loaded, shipment_id "shipmentId"
      from wms_packages where picking_id = ${pickingId} order by created_at`);
    const packed = new Map<string, number>();
    for (const p of packages)
      if (p.type === 'CAIXA') for (const c of p.contents ?? []) packed.set(`${p.documentId}|${c.productId}`, (packed.get(`${p.documentId}|${c.productId}`) ?? 0) + num(c.quantity));
    const tol = s.rules.weightTolerancePct;
    const pk = packages.map((p) => {
      const dev = p.weightKg != null && p.expectedWeightKg ? r1(((p.weightKg - p.expectedWeightKg) / p.expectedWeightKg) * 100) : null;
      return { ...p, deviationPct: dev, weightOk: dev == null ? null : Math.abs(dev) <= tol };
    });
    const ls = lines.map((x) => ({
      ...x,
      packed: packed.get(`${x.documentId}|${x.productId}`) ?? 0,
      toPack: r2(x.quantity - (packed.get(`${x.documentId}|${x.productId}`) ?? 0)),
    }));
    return { ...l, tolerancePct: tol, lines: ls, packages: pk, complete: ls.every((x) => x.toPack <= 0.0001), weightAlerts: pk.filter((p) => p.weightOk === false).length };
  }

  /** Sugestão de embalagem (otimização de volumes): caixas por encomenda e paletes */
  async suggest(companyId: string, pickingId: string) {
    const p = await this.packing(companyId, pickingId);
    const byDoc = new Map<string, Row[]>();
    for (const l of p.lines) if (l.toPack > 0) byDoc.set(l.documentId, [...(byDoc.get(l.documentId) ?? []), l]);
    const out: Row[] = [];
    for (const [documentId, ls] of byDoc) {
      const volume = ls.reduce((a, l) => a + vol(l.l, l.w, l.h) * l.toPack, 0);
      const weight = ls.reduce((a, l) => a + l.weightKg * l.toPack, 0);
      const pallets = ls.reduce((a, l) => a + (l.unitsPerPallet ? l.toPack / l.unitsPerPallet : 0), 0);
      let box = BOXES[BOXES.length - 1];
      let boxes = 1;
      if (volume > 0) {
        const fit = BOXES.find((b) => vol(b.l, b.w, b.h) * 0.85 >= volume);
        if (fit) box = fit;
        else boxes = Math.ceil(volume / (vol(box.l, box.w, box.h) * 0.85));
      } else boxes = Math.max(1, Math.ceil(weight / 20));
      const usePallet = pallets >= 0.5 || volume > vol(PALLET.l, PALLET.w, PALLET.h) * 0.4 || weight > 300;
      out.push({
        documentId,
        fullNumber: ls[0].fullNumber,
        customerName: ls[0].customerName,
        volumeL: r1(volume),
        weightKg: r1(weight),
        suggestion: usePallet
          ? `${Math.max(1, Math.ceil(Math.max(pallets, volume / (vol(PALLET.l, PALLET.w, PALLET.h) * 0.9), weight / PALLET.maxKg)))} palete(s)`
          : `${boxes} × ${box.name}`,
        type: usePallet ? 'PALETE' : 'CAIXA',
        box: usePallet ? { l: PALLET.l, w: PALLET.w, h: PALLET.h } : { l: box.l, w: box.w, h: box.h },
        units: boxes,
        fillPct: volume ? r1((volume / ((usePallet ? vol(PALLET.l, PALLET.w, PALLET.h) : vol(box.l, box.w, box.h)) * boxes)) * 100) : null,
      });
    }
    return out;
  }

  private async expectedWeight(contents: { productId: string; quantity: string }[]) {
    if (!contents.length) return 0;
    const rows = await this.core.rows(
      sql`select id, weight_kg::float w from products where id in (${sql.join(
        contents.map((c) => sql`${c.productId}`),
        sql`, `,
      )})`,
    );
    const w = new Map(rows.map((r) => [r.id, num(r.w)]));
    return contents.reduce((a, c) => a + (w.get(c.productId) ?? 0) * num(c.quantity), 0);
  }

  async createPackage(ctx: CompanyContext, user: AuthUser, dto: PackageDto) {
    const p = await this.packing(ctx.companyId, dto.pickingId);
    if (p.packedAt) throw bad('O embalamento desta lista já foi fechado');
    for (const c of dto.contents) {
      const line = p.lines.find((l: Row) => l.productId === c.productId && (!dto.documentId || l.documentId === dto.documentId));
      if (!line) throw bad('Artigo que não está nesta lista (ou nesta encomenda)');
      if (num(c.quantity) <= 0) throw bad('As quantidades têm de ser positivas');
      if (dto.documentId && num(c.quantity) > line.toPack + 0.0001) throw bad(`${line.code}: só faltam embalar ${line.toPack}`);
    }
    const [{ n }] = await this.core.rows<{ n: number }>(sql`select count(*)::int + 1 n from wms_packages where company_id = ${ctx.companyId}`);
    const type = dto.type ?? 'CAIXA';
    const [doc] = dto.documentId ? await this.core.rows(sql`select customer_id from documents where id = ${dto.documentId}`) : [];
    const [pkg] = await this.core.db
      .insert(wmsPackages)
      .values({
        companyId: ctx.companyId,
        code: `${type === 'PALETE' ? 'PAL' : 'VOL'}${String(n).padStart(6, '0')}-${Date.now().toString(36).slice(-3).toUpperCase()}`,
        pickingId: dto.pickingId,
        documentId: dto.documentId ?? null,
        customerId: doc?.customer_id ?? null,
        type,
        contents: dto.contents.map((c) => ({ productId: c.productId, quantity: dec(c.quantity).toString() })),
        expectedWeightKg: (await this.expectedWeight(dto.contents)).toFixed(3),
        lengthCm: dto.lengthCm ?? '0',
        widthCm: dto.widthCm ?? '0',
        heightCm: dto.heightCm ?? '0',
      })
      .returning();
    await this.core.log(ctx, user, 'CREATE', 'package', pkg.id, { code: pkg.code });
    return pkg;
  }

  async updatePackage(ctx: CompanyContext, user: AuthUser, id: string, dto: PackageUpdateDto) {
    const [pkg] = await this.core.db
      .update(wmsPackages)
      .set({
        ...(dto.weightKg !== undefined ? { weightKg: dto.weightKg } : {}),
        ...(dto.lengthCm != null ? { lengthCm: dto.lengthCm } : {}),
        ...(dto.widthCm != null ? { widthCm: dto.widthCm } : {}),
        ...(dto.heightCm != null ? { heightCm: dto.heightCm } : {}),
        ...(dto.labelPrinted != null ? { labelPrinted: dto.labelPrinted } : {}),
      })
      .where(and(eq(wmsPackages.companyId, ctx.companyId), eq(wmsPackages.id, id)))
      .returning();
    if (!pkg) throw notFound('Volume');
    const s = await this.core.settings(ctx.companyId);
    const exp = num(pkg.expectedWeightKg);
    const dev = pkg.weightKg != null && exp ? r1(((num(pkg.weightKg) - exp) / exp) * 100) : null;
    return { ...pkg, deviationPct: dev, weightOk: dev == null ? null : Math.abs(dev) <= s.rules.weightTolerancePct };
  }

  async deletePackage(ctx: CompanyContext, user: AuthUser, id: string) {
    const [pkg] = await this.core.rows(sql`select id, type, shipment_id, loaded from wms_packages where company_id = ${ctx.companyId} and id = ${id}`);
    if (!pkg) throw notFound('Volume');
    if (pkg.loaded) throw bad('O volume já foi carregado');
    await this.core.db.execute(sql`update wms_packages set pallet_id = null where pallet_id = ${id}`);
    await this.core.db.delete(wmsPackages).where(eq(wmsPackages.id, id));
    await this.core.log(ctx, user, 'DELETE', 'package', id);
    return { ok: true };
  }

  /** Paletização / consolidação: junta caixas numa palete */
  async palletize(ctx: CompanyContext, user: AuthUser, dto: PalletDto) {
    const boxes = await this.core.rows(sql`select id, picking_id, document_id, customer_id, expected_weight_kg::float ew, weight_kg::float w, type
      from wms_packages where company_id = ${ctx.companyId} and id in (${sql.join(
        dto.packageIds.map((i) => sql`${i}`),
        sql`, `,
      )})`);
    if (boxes.length !== dto.packageIds.length) throw notFound('Volume');
    if (boxes.some((b) => b.type !== 'CAIXA')) throw bad('Só se podem paletizar caixas');
    const docs = new Set(boxes.map((b) => b.document_id));
    const [{ n }] = await this.core.rows<{ n: number }>(sql`select count(*)::int + 1 n from wms_packages where company_id = ${ctx.companyId}`);
    const [pal] = await this.core.db
      .insert(wmsPackages)
      .values({
        companyId: ctx.companyId,
        code: `PAL${String(n).padStart(6, '0')}-${Date.now().toString(36).slice(-3).toUpperCase()}`,
        pickingId: boxes[0].picking_id,
        documentId: docs.size === 1 ? boxes[0].document_id : null,
        customerId: docs.size === 1 ? boxes[0].customer_id : null,
        type: 'PALETE',
        expectedWeightKg: (boxes.reduce((a, b) => a + num(b.w ?? b.ew), 0) + 25).toFixed(3),
        lengthCm: String(PALLET.l),
        widthCm: String(PALLET.w),
      })
      .returning();
    await this.core.db.execute(
      sql`update wms_packages set pallet_id = ${pal.id} where id in (${sql.join(
        dto.packageIds.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    await this.core.log(ctx, user, 'CREATE', 'pallet', pal.id, { boxes: boxes.length });
    return pal;
  }

  async closePacking(ctx: CompanyContext, user: AuthUser, pickingId: string, force = false) {
    const p = await this.packing(ctx.companyId, pickingId);
    if (!p.complete && !force) throw bad('Ainda há artigos por embalar');
    if (p.weightAlerts && !force) throw bad(`${p.weightAlerts} volume(s) com peso fora da tolerância (${p.tolerancePct}%)`);
    await this.core.db
      .update(pickingLists)
      .set({ packedAt: new Date(), checkedAt: sql`coalesce(${pickingLists.checkedAt}, now())` })
      .where(eq(pickingLists.id, pickingId));
    await this.core.db
      .update(wmsTasks)
      .set({ status: 'CONCLUIDA', doneAt: new Date() })
      .where(and(eq(wmsTasks.refType, 'PICKING'), eq(wmsTasks.refId, pickingId), sql`${wmsTasks.status} <> 'ANULADA'`));
    await this.core.log(ctx, user, 'PACK', 'picking', pickingId, { packages: p.packages.length });
    return { ok: true };
  }

  // ───────────── expedição ─────────────

  /** Documentos para expedir: guias/faturas por entregar e encomendas prontas, fora de outras cargas */
  async pending(companyId: string) {
    const rows = await this.core.rows(sql`
      with used as (select jsonb_array_elements_text(document_ids)::uuid id from wms_shipments where company_id = ${companyId} and status not in ('ANULADA','EXPEDIDA'))
      select d.id, d.document_type "documentType", d.full_number "fullNumber", d.date, d.customer_name "customerName", d.customer_city city,
        d.customer_postal_code "postalCode", d.delivery_status "deliveryStatus", d.warehouse_id "warehouseId", d.gross_total::float "grossTotal",
        coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float "weightKg",
        (select count(*)::int from wms_packages k where k.document_id = d.id or k.document_id = d.origin_document_id) packages,
        (select r.number from delivery_route_stops s join delivery_routes r on r.id = s.route_id where s.document_id = d.id order by r.date desc limit 1) route
      from documents d
      where d.company_id = ${companyId} and d.status <> 'A' and d.id not in (select id from used)
        and ((d.document_type in ('FT','FR','GT','GR','GD') and d.delivery_status = 'PENDING')
          or (d.document_type = 'NE' and d.status = 'N' and d.prep_status = 'READY'))
      order by d.date, d.full_number limit 500`);
    return rows.map((r) => ({ ...r, destination: r.city || 'Sem localidade' }));
  }

  /** Consolidação por destino (localidade e zona postal) */
  async consolidation(companyId: string) {
    const p = await this.pending(companyId);
    const by = new Map<string, Row>();
    for (const d of p) {
      const key = d.destination;
      const g = by.get(key) ?? {
        destination: key,
        postalZone: String(d.postalCode || '').slice(0, 2),
        documents: 0,
        weightKg: 0,
        packages: 0,
        value: 0,
        documentIds: [] as string[],
      };
      g.documents++;
      g.weightKg = r1(g.weightKg + num(d.weightKg));
      g.packages += num(d.packages);
      g.value = r2(g.value + num(d.grossTotal));
      g.documentIds.push(d.id);
      by.set(key, g);
    }
    return [...by.values()].sort((a, b) => b.weightKg - a.weightKg);
  }

  async shipments(companyId: string, status?: string) {
    return this.core.rows(sql`
      select s.id, s.number, s.date, s.status, s.destination, s.departed_at "departedAt", s.notes, w.code warehouse, k.code dock, v.plate vehicle, c.name carrier, r.number route,
        jsonb_array_length(s.document_ids) documents, jsonb_array_length(s.loaded_ids) loaded,
        coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id in (select jsonb_array_elements_text(s.document_ids)::uuid)), 0)::float "weightKg",
        v.payload_kg::float "payloadKg"
      from wms_shipments s left join warehouses w on w.id = s.warehouse_id left join wms_docks k on k.id = s.dock_id left join vehicles v on v.id = s.vehicle_id
      left join carriers c on c.id = s.carrier_id left join delivery_routes r on r.id = s.route_id
      where s.company_id = ${companyId} ${status ? sql`and s.status = ${status}` : sql``} order by s.number desc limit 300`);
  }

  async shipment(companyId: string, id: string) {
    const [s] = await this.core.rows(sql`
      select s.*, k.code dock, v.plate vehicle, v.payload_kg::float "payloadKg", v.volume_m3::float "volumeM3", c.name carrier, r.number route_number
      from wms_shipments s left join wms_docks k on k.id = s.dock_id left join vehicles v on v.id = s.vehicle_id left join carriers c on c.id = s.carrier_id
      left join delivery_routes r on r.id = s.route_id where s.company_id = ${companyId} and s.id = ${id}`);
    if (!s) throw notFound('Expedição');
    const ids: string[] = s.document_ids ?? [];
    const docs = ids.length
      ? await this.core.rows(sql`
          select d.id, d.document_type "documentType", d.full_number "fullNumber", d.customer_name "customerName", d.customer_address address, d.customer_city city,
            d.delivery_status "deliveryStatus", d.at_doc_code_id "atCode", d.vehicle_plate "vehiclePlate",
            coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float "weightKg",
            coalesce((select sum(l.quantity * p.length_cm * p.width_cm * p.height_cm / 1000000) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float "volumeM3",
            (select json_agg(json_build_object('id', k.id, 'code', k.code, 'type', k.type, 'loaded', k.loaded)) from wms_packages k where k.document_id = d.id or k.document_id = d.origin_document_id) packages,
            (select st.seq from delivery_route_stops st where st.route_id = ${s.route_id}::uuid and st.document_id = d.id) stop
          from documents d where d.id in (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`)
      : [];
    const order = new Map(ids.map((x, i) => [x, i]));
    docs.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const loaded = new Set<string>(s.loaded_ids ?? []);
    const weight = docs.reduce((a, d) => a + num(d.weightKg), 0);
    const volume = docs.reduce((a, d) => a + num(d.volumeM3), 0);
    return {
      id: s.id,
      number: s.number,
      date: String(s.date).slice(0, 10),
      status: s.status,
      warehouseId: s.warehouse_id,
      dockId: s.dock_id,
      dock: s.dock,
      vehicleId: s.vehicle_id,
      vehicle: s.vehicle,
      carrierId: s.carrier_id,
      carrier: s.carrier,
      routeId: s.route_id,
      route: s.route_number,
      destination: s.destination,
      notes: s.notes,
      departedAt: s.departed_at,
      documents: docs.map((d, i) => ({ ...d, loadSeq: i + 1, loaded: loaded.has(d.id), needsAtCode: ['GT', 'GR', 'GD'].includes(d.documentType) && !d.atCode })),
      load: {
        weightKg: r1(weight),
        payloadKg: num(s.payloadKg),
        weightPct: pct(weight, num(s.payloadKg)),
        volumeM3: r2(volume),
        volumePct: pct(volume, num(s.volumeM3)),
        loaded: loaded.size,
        total: ids.length,
      },
    };
  }

  async createShipment(ctx: CompanyContext, user: AuthUser, dto: ShipmentDto) {
    let ids = [...new Set(dto.documentIds ?? [])];
    if (!ids.length && dto.routeId)
      ids = (await this.core.rows(sql`select document_id from delivery_route_stops where route_id = ${dto.routeId} order by seq desc`)).map((r) => r.document_id);
    if (!ids.length) throw bad('Escolha os documentos a expedir');
    const docs = await this.core.rows(
      sql`select id, warehouse_id, customer_city from documents where company_id = ${ctx.companyId} and id in (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    if (docs.length !== ids.length) throw notFound('Documento');
    const warehouseId =
      dto.warehouseId ??
      docs.find((d) => d.warehouse_id)?.warehouse_id ??
      (await this.core.rows(sql`select id from warehouses where company_id = ${ctx.companyId} limit 1`))[0]?.id;
    if (!warehouseId) throw bad('Sem armazém');
    let vehicleId = dto.vehicleId ?? null;
    if (!vehicleId && dto.routeId) vehicleId = (await this.core.rows(sql`select vehicle_id from delivery_routes where id = ${dto.routeId}`))[0]?.vehicle_id ?? null;
    return this.core.db.transaction(async (tx) => {
      const number = await this.core.nextNumber(tx, 'wms_shipments', ctx.companyId);
      const [s] = await tx
        .insert(wmsShipments)
        .values({
          companyId: ctx.companyId,
          number,
          warehouseId,
          date: dto.date ?? todayIso(),
          dockId: dto.dockId ?? null,
          vehicleId,
          carrierId: dto.carrierId ?? null,
          routeId: dto.routeId ?? null,
          destination: dto.destination ?? [...new Set(docs.map((d) => d.customer_city).filter(Boolean))].slice(0, 3).join(', '),
          documentIds: ids,
          notes: dto.notes ?? '',
        })
        .returning();
      await tx.insert(wmsTasks).values({
        companyId: ctx.companyId,
        warehouseId,
        kind: 'CARGA',
        title: `Carga da expedição n.º ${number} (${ids.length} doc.)`,
        refType: 'SHIPMENT',
        refId: s.id,
        lines: ids.length,
        createdBy: user.id,
      });
      await this.core.log(ctx, user, 'CREATE', 'shipment', s.id, { number, documents: ids.length });
      return s;
    });
  }

  async updateShipment(ctx: CompanyContext, user: AuthUser, id: string, dto: ShipmentDto) {
    const cur = await this.shipment(ctx.companyId, id);
    if (['EXPEDIDA', 'ANULADA'].includes(cur.status)) throw bad('A expedição já está fechada');
    const [s] = await this.core.db
      .update(wmsShipments)
      .set({
        ...(dto.date ? { date: dto.date } : {}),
        ...(dto.dockId !== undefined ? { dockId: dto.dockId } : {}),
        ...(dto.vehicleId !== undefined ? { vehicleId: dto.vehicleId } : {}),
        ...(dto.carrierId !== undefined ? { carrierId: dto.carrierId } : {}),
        ...(dto.destination !== undefined ? { destination: dto.destination } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.documentIds ? { documentIds: [...new Set(dto.documentIds)], loadedIds: sql`'[]'::jsonb` as any } : {}),
      })
      .where(eq(wmsShipments.id, id))
      .returning();
    await this.core.log(ctx, user, 'UPDATE', 'shipment', id, { number: s.number });
    return s;
  }

  /**
   * Sequência de carregamento: a última entrega entra primeiro (inverso da ordem das paragens da rota);
   * sem rota, os mais pesados primeiro (ficam no fundo).
   */
  async sequence(ctx: CompanyContext, user: AuthUser, id: string) {
    const s = await this.shipment(ctx.companyId, id);
    const docs = [...s.documents];
    if (docs.some((d) => d.stop != null)) docs.sort((a, b) => num(b.stop) - num(a.stop));
    else docs.sort((a, b) => num(b.weightKg) - num(a.weightKg));
    await this.core.db
      .update(wmsShipments)
      .set({ documentIds: docs.map((d) => d.id) })
      .where(eq(wmsShipments.id, id));
    await this.core.log(ctx, user, 'SEQUENCE', 'shipment', id);
    return this.shipment(ctx.companyId, id);
  }

  /** Conferência de saída: marca cada documento (e os seus volumes) como carregado */
  async load(ctx: CompanyContext, user: AuthUser, id: string, dto: LoadDto) {
    const s = await this.shipment(ctx.companyId, id);
    if (['EXPEDIDA', 'ANULADA'].includes(s.status)) throw bad('A expedição já está fechada');
    const doc = s.documents.find((d) => d.id === dto.documentId);
    if (!doc) throw bad('O documento não pertence a esta expedição');
    const loaded = new Set(s.documents.filter((d) => d.loaded).map((d) => d.id));
    if (dto.loaded) loaded.add(dto.documentId);
    else loaded.delete(dto.documentId);
    const status = loaded.size === 0 ? 'PLANEADA' : loaded.size === s.documents.length ? 'CARREGADA' : 'CARGA';
    await this.core.db
      .update(wmsShipments)
      .set({ loadedIds: [...loaded], status })
      .where(eq(wmsShipments.id, id));
    const pkgIds = (doc.packages ?? []).map((p: Row) => p.id);
    if (pkgIds.length)
      await this.core.db.execute(
        sql`update wms_packages set loaded = ${dto.loaded}, shipment_id = ${dto.loaded ? id : null} where id in (${sql.join(
          pkgIds.map((i: string) => sql`${i}`),
          sql`, `,
        )}) or pallet_id in (${sql.join(
          pkgIds.map((i: string) => sql`${i}`),
          sql`, `,
        )})`,
      );
    await this.core.db
      .update(wmsTasks)
      .set({ status: status === 'CARREGADA' ? 'CONCLUIDA' : 'CURSO', startedAt: sql`coalesce(${wmsTasks.startedAt}, now())`, doneAt: status === 'CARREGADA' ? new Date() : null })
      .where(and(eq(wmsTasks.refType, 'SHIPMENT'), eq(wmsTasks.refId, id), sql`${wmsTasks.status} <> 'ANULADA'`));
    return { status, loaded: loaded.size, total: s.documents.length };
  }

  async dispatch(ctx: CompanyContext, user: AuthUser, id: string, dto: DispatchDto) {
    const s = await this.shipment(ctx.companyId, id);
    if (['EXPEDIDA', 'ANULADA'].includes(s.status)) throw bad('A expedição já está fechada');
    const missing = s.documents.filter((d) => !d.loaded);
    if (missing.length && !dto.force) throw bad(`Faltam carregar: ${missing.map((d) => d.fullNumber).join(', ')}`);
    if (s.load.weightPct != null && s.load.weightPct > 100 && !dto.force) throw bad(`Excesso de carga: ${s.load.weightKg} kg para ${s.load.payloadKg} kg de carga útil`);
    await this.core.db.transaction(async (tx) => {
      await tx.update(wmsShipments).set({ status: 'EXPEDIDA', departedAt: new Date(), checkedBy: user.id }).where(eq(wmsShipments.id, id));
      const ids = s.documents.map((d) => d.id);
      if (ids.length)
        await tx
          .update(documents)
          .set({ deliveryStatus: 'IN_TRANSIT', ...(s.vehicle ? { vehiclePlate: s.vehicle } : {}) } as any)
          .where(
            and(
              eq(documents.companyId, ctx.companyId),
              sql`${documents.id} in (${sql.join(
                ids.map((i) => sql`${i}`),
                sql`, `,
              )})`,
              sql`${documents.deliveryStatus} = 'PENDING'`,
            ),
          );
      await tx
        .update(wmsYardVisits)
        .set({ status: 'SAIU', leftAt: new Date() })
        .where(and(eq(wmsYardVisits.companyId, ctx.companyId), eq(wmsYardVisits.shipmentId, id), sql`${wmsYardVisits.status} in ('PARQUE','CAIS','AGENDADA')`));
      await tx
        .update(wmsTasks)
        .set({ status: 'CONCLUIDA', doneAt: new Date() })
        .where(and(eq(wmsTasks.refType, 'SHIPMENT'), eq(wmsTasks.refId, id), sql`${wmsTasks.status} <> 'ANULADA'`));
    });
    await this.core.log(ctx, user, 'DISPATCH', 'shipment', id, { number: s.number, force: !!dto.force });
    return { ok: true, needsAtCode: s.documents.filter((d) => d.needsAtCode).map((d) => d.fullNumber) };
  }

  async cancelShipment(ctx: CompanyContext, user: AuthUser, id: string) {
    const s = await this.shipment(ctx.companyId, id);
    if (s.status === 'EXPEDIDA') throw bad('A expedição já saiu');
    await this.core.db.update(wmsShipments).set({ status: 'ANULADA' }).where(eq(wmsShipments.id, id));
    await this.core.db.execute(sql`update wms_packages set loaded = false, shipment_id = null where shipment_id = ${id}`);
    await this.core.db
      .update(wmsTasks)
      .set({ status: 'ANULADA' })
      .where(and(eq(wmsTasks.refType, 'SHIPMENT'), eq(wmsTasks.refId, id), sql`${wmsTasks.status} <> 'CONCLUIDA'`));
    await this.core.log(ctx, user, 'CANCEL', 'shipment', id);
    return { ok: true };
  }

  /** Planeamento de cais: ocupação por cais num dia (visitas do parque e expedições) */
  async dockPlan(companyId: string, date?: string) {
    const d = date || todayIso();
    const docks = await this.core.rows(
      sql`select k.id, k.code, k.name, k.type, w.code warehouse from wms_docks k join warehouses w on w.id = k.warehouse_id where k.company_id = ${companyId} and k.active order by w.code, k.code`,
    );
    const visits = await this.core
      .rows(sql`select id, dock_id "dockId", kind, plate, carrier, status, scheduled_at "scheduledAt", duration_min "durationMin", receipt_id "receiptId", shipment_id "shipmentId"
      from wms_yard_visits where company_id = ${companyId} and status <> 'ANULADA' and (scheduled_at::date = ${d} or (status in ('PARQUE','CAIS') )) order by scheduled_at`);
    const ships = await this.core.rows(
      sql`select id, number, dock_id "dockId", status, destination from wms_shipments where company_id = ${companyId} and date = ${d} and status <> 'ANULADA'`,
    );
    return docks.map((k) => {
      const v = visits.filter((x) => x.dockId === k.id);
      const minutes = v.reduce((a, x) => a + num(x.durationMin), 0);
      return {
        ...k,
        visits: v,
        shipments: ships.filter((x) => x.dockId === k.id),
        busyMin: minutes,
        occupancyPct: pct(minutes, 10 * 60),
        occupied: v.some((x) => x.status === 'CAIS'),
      };
    });
  }
}

@Controller('wms/outbound')
export class WmsOutboundController {
  constructor(private readonly svc: WmsOutboundService) {}

  @Get('picking') pickingLists(@Company() c: CompanyContext, @Query('status') status?: string) {
    return this.svc.pickingLists(c.companyId, status);
  }
  @Get('orders') orders(@Company() c: CompanyContext) {
    return this.svc.orders(c.companyId);
  }
  @Post('waves') wave(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: WaveDto) {
    return this.svc.createWave(c, u, dto);
  }
  @Put('picking/:id') updatePicking(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PickingUpdateDto) {
    return this.svc.updatePicking(c, u, id, dto);
  }
  @Post('picking/:id/start') start(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.startPicking(c, u, id);
  }
  @Get('picking/:id/path') path(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.path(c.companyId, id);
  }
  @Post('picking/:id/check') check(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckDto) {
    return this.svc.check(c, u, id, dto);
  }

  @Get('packing') packingQueue(@Company() c: CompanyContext) {
    return this.svc.packingQueue(c.companyId);
  }
  @Get('packing/:pickingId') packing(@Company() c: CompanyContext, @Param('pickingId', ParseUUIDPipe) id: string) {
    return this.svc.packing(c.companyId, id);
  }
  @Get('packing/:pickingId/suggest') suggest(@Company() c: CompanyContext, @Param('pickingId', ParseUUIDPipe) id: string) {
    return this.svc.suggest(c.companyId, id);
  }
  @Post('packing/:pickingId/close') close(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('pickingId', ParseUUIDPipe) id: string, @Body() dto: DispatchDto) {
    return this.svc.closePacking(c, u, id, !!dto?.force);
  }
  @Post('packages') createPackage(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PackageDto) {
    return this.svc.createPackage(c, u, dto);
  }
  @Put('packages/:id') updatePackage(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PackageUpdateDto) {
    return this.svc.updatePackage(c, u, id, dto);
  }
  @Delete('packages/:id') deletePackage(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deletePackage(c, u, id);
  }
  @Post('pallets') pallet(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PalletDto) {
    return this.svc.palletize(c, u, dto);
  }

  @Get('pending') pending(@Company() c: CompanyContext) {
    return this.svc.pending(c.companyId);
  }
  @Get('consolidation') consolidation(@Company() c: CompanyContext) {
    return this.svc.consolidation(c.companyId);
  }
  @Get('docks/plan') dockPlan(@Company() c: CompanyContext, @Query('date') date?: string) {
    return this.svc.dockPlan(c.companyId, date);
  }
  @Get('shipments') shipments(@Company() c: CompanyContext, @Query('status') status?: string) {
    return this.svc.shipments(c.companyId, status);
  }
  @Get('shipments/:id') shipment(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.shipment(c.companyId, id);
  }
  @Post('shipments') createShipment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ShipmentDto) {
    return this.svc.createShipment(c, u, dto);
  }
  @Put('shipments/:id') updateShipment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ShipmentDto) {
    return this.svc.updateShipment(c, u, id, dto);
  }
  @Post('shipments/:id/sequence') sequence(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.sequence(c, u, id);
  }
  @Post('shipments/:id/load') load(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LoadDto) {
    return this.svc.load(c, u, id, dto);
  }
  @Post('shipments/:id/dispatch') dispatch(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DispatchDto) {
    return this.svc.dispatch(c, u, id, dto);
  }
  @Roles('MANAGER')
  @Post('shipments/:id/cancel')
  cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelShipment(c, u, id);
  }
}
