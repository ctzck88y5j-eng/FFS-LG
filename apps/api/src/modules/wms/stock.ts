import { changedUnits, usedUnits, productUsed } from '../../common/product-lock';
import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, MaxLength, Min, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { products, wmsLots, wmsSerials } from '../../database/schema';
import { ABC_SQL, iso, num, r1, r2, WmsCore } from './core';

class LotDto {
  @IsUUID() productId: string;
  @IsString() @Length(1, 40) code: string;
  @IsOptional() @IsString() @MaxLength(10) harvest?: string;
  @IsOptional() @IsDateString() productionDate?: string | null;
  @IsOptional() @IsDateString() expiryDate?: string | null;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsIn(['LIBERADO', 'QUARENTENA', 'BLOQUEADO']) status?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class LotStatusDto {
  @IsIn(['LIBERADO', 'QUARENTENA', 'BLOQUEADO']) status: string;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}
class SerialDto {
  @IsUUID() productId: string;
  @IsArray() @IsString({ each: true }) serials: string[];
  @IsOptional() @IsUUID() lotId?: string | null;
}
class ProductWmsDto {
  @IsOptional() @IsNumberString() minStock?: string;
  @IsOptional() @IsNumberString() maxStock?: string;
  @IsOptional() @IsNumberString() safetyStock?: string;
  @IsOptional() @IsNumberString() lengthCm?: string;
  @IsOptional() @IsNumberString() widthCm?: string;
  @IsOptional() @IsNumberString() heightCm?: string;
  @IsOptional() @IsNumberString() weightKg?: string;
  @IsOptional() @IsNumberString() unitsPerPallet?: string;
  @IsOptional() @IsBoolean() lotControl?: boolean;
  @IsOptional() @IsBoolean() serialControl?: boolean;
  @IsOptional() @IsBoolean() expiryControl?: boolean;
  @IsOptional() @IsInt() @Min(0) shelfLifeDays?: number;
  @IsOptional() @IsIn(['', 'FIFO', 'FEFO', 'LIFO']) rotation?: string;
  @IsOptional() @IsString() @MaxLength(60) barcode?: string;
  @IsOptional() @IsArray() units?: Array<{ unit: string; name?: string; factor: string; barcode?: string }>;
}
class ProductRowDto extends ProductWmsDto {
  @IsUUID() id: string;
}
class BulkProductsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => ProductRowDto) rows: ProductRowDto[];
}

@Injectable()
export class WmsStockService {
  constructor(private readonly core: WmsCore) {}

  /** Stock em tempo real: por armazém, com reservado, disponível, bloqueado, por arrumar e em trânsito */
  async realtime(companyId: string, f: { warehouseId?: string; q?: string; status?: string }) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.unit, p.family, w.id "warehouseId", w.code warehouse,
        coalesce(s.quantity, 0)::float stock, p.min_stock::float "minStock", p.max_stock::float "maxStock", p.safety_stock::float "safetyStock",
        p.average_cost::float "averageCost",
        coalesce((select sum(r.quantity) from stock_reservations r where r.product_id = p.id and r.warehouse_id = w.id), 0)::float reserved,
        coalesce((select sum(bs.quantity) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id left join wms_zones z on z.id = b.zone_id left join wms_lots l on l.id = bs.lot_id
                  where bs.product_id = p.id and bs.warehouse_id = w.id and (b.blocked or z.type in ('QUARENTENA','DEVOLUCOES') or coalesce(l.status,'LIBERADO') <> 'LIBERADO')), 0)::float blocked,
        coalesce((select sum(bs.quantity) from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where bs.product_id = p.id and bs.warehouse_id = w.id and b.code = 'REC'), 0)::float "toPutaway",
        coalesce((select sum((t.l->>'quantity')::numeric) from wms_transfers tr cross join jsonb_array_elements(tr.lines) t(l)
                  where tr.company_id = p.company_id and tr.status = 'TRANSITO' and tr.to_warehouse_id = w.id and (t.l->>'productId')::uuid = p.id), 0)::float "inTransit",
        coalesce((select sum((pl.quantity - pl.received_qty) * pl.unit_factor) from purchase_lines pl join purchase_documents d on d.id = pl.document_id
                  where d.company_id = p.company_id and d.document_type = 'ECF' and d.status = 'N' and pl.product_id = p.id and coalesce(d.warehouse_id, w.id) = w.id and pl.quantity > pl.received_qty), 0)::float "onOrder",
        (select string_agg(distinct b.code, ', ') from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where bs.product_id = p.id and bs.warehouse_id = w.id and bs.quantity > 0) bins
      from products p cross join warehouses w left join stock_levels s on s.product_id = p.id and s.warehouse_id = w.id
      where p.company_id = ${companyId} and w.company_id = ${companyId} and p.track_stock and p.active and w.active
        ${f.warehouseId ? sql`and w.id = ${f.warehouseId}` : sql``}
        ${f.q ? sql`and (p.code ilike ${'%' + f.q + '%'} or p.description ilike ${'%' + f.q + '%'} or p.barcode = ${f.q})` : sql``}
        and (s.quantity <> 0 or p.min_stock > 0 or exists (select 1 from stock_reservations r where r.product_id = p.id and r.warehouse_id = w.id))
      order by p.code, w.code limit 2000`);
    const out = rows.map((r: any) => {
      const available = r2(r.stock - r.reserved - r.blocked);
      const status =
        r.stock <= 0
          ? 'Rutura'
          : available <= 0
            ? 'Sem disponível'
            : r.safetyStock && r.stock < r.safetyStock
              ? 'Abaixo da segurança'
              : r.minStock && r.stock < r.minStock
                ? 'Abaixo do mínimo'
                : r.maxStock && r.stock > r.maxStock
                  ? 'Acima do máximo'
                  : 'OK';
      return { ...r, available, status, value: r2(r.stock * r.averageCost) };
    });
    return f.status ? out.filter((r) => r.status === f.status) : out;
  }

  /** Stock por posição e lote */
  async byBin(companyId: string, f: { productId?: string; warehouseId?: string; binId?: string; lotId?: string }) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select bs.id, bs.product_id "productId", p.code, p.description, p.unit, bs.quantity::float quantity, bs.received_at "receivedAt",
        bs.bin_id "binId", b.code bin, b.blocked, z.type "zoneType", z.name zone, w.id "warehouseId", w.code warehouse,
        bs.lot_id "lotId", l.code lot, l.harvest, l.expiry_date "expiryDate", l.status "lotStatus",
        (current_date - bs.received_at)::int "ageDays"
      from wms_bin_stock bs join products p on p.id = bs.product_id join wms_bins b on b.id = bs.bin_id join warehouses w on w.id = bs.warehouse_id
      left join wms_zones z on z.id = b.zone_id left join wms_lots l on l.id = bs.lot_id
      where bs.company_id = ${companyId} and bs.quantity > 0
        ${f.productId ? sql`and bs.product_id = ${f.productId}` : sql``}
        ${f.warehouseId ? sql`and bs.warehouse_id = ${f.warehouseId}` : sql``}
        ${f.binId ? sql`and bs.bin_id = ${f.binId}` : sql``}
        ${f.lotId ? sql`and bs.lot_id = ${f.lotId}` : sql``}
      order by p.code, w.code, l.expiry_date nulls last, b.code limit 3000`);
  }

  /** Stock em trânsito: transferências entre armazéns e encomendas expedidas pelos fornecedores */
  async transit(companyId: string) {
    const transfers = await this.core.rows(sql`
      select tr.id, tr.number, tr.status, tr.expected_date "expectedDate", tr.shipped_at "shippedAt", fw.code "from", tw.code "to",
        p.code, p.description, p.unit, (t.l->>'quantity')::float quantity
      from wms_transfers tr cross join jsonb_array_elements(tr.lines) t(l) join products p on p.id = (t.l->>'productId')::uuid
      join warehouses fw on fw.id = tr.from_warehouse_id join warehouses tw on tw.id = tr.to_warehouse_id
      where tr.company_id = ${companyId} and tr.status = 'TRANSITO' order by tr.number`);
    const purchases = await this.core.rows(sql`
      select d.id, d.full_number number, d.supplier_name supplier, d.stage, d.expected_date "expectedDate", d.tracking,
        p.code, p.description, p.unit, ((pl.quantity - pl.received_qty) * pl.unit_factor)::float quantity,
        ((pl.quantity - pl.received_qty) * pl.unit_cost)::float value
      from purchase_lines pl join purchase_documents d on d.id = pl.document_id join products p on p.id = pl.product_id
      where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and pl.quantity > pl.received_qty
      order by (d.stage = 'SHIPPED') desc, d.expected_date nulls last`);
    return { transfers, purchases };
  }

  /** Stock bloqueado e em quarentena (posições bloqueadas, zonas de quarentena e devoluções, lotes retidos) */
  async blocked(companyId: string) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select bs.id, p.id "productId", p.code, p.description, p.unit, bs.quantity::float quantity, (bs.quantity * p.average_cost)::float value,
        w.code warehouse, b.id "binId", b.code bin, z.type "zoneType", l.id "lotId", l.code lot, l.status "lotStatus", l.expiry_date "expiryDate",
        case when b.blocked then 'Posição bloqueada' || coalesce(': ' || nullif(b.block_reason, ''), '')
             when z.type = 'QUARENTENA' then 'Quarentena' when z.type = 'DEVOLUCOES' then 'Devoluções por decidir'
             when l.status = 'QUARENTENA' then 'Lote em quarentena' else 'Lote bloqueado' end reason
      from wms_bin_stock bs join products p on p.id = bs.product_id join wms_bins b on b.id = bs.bin_id join warehouses w on w.id = bs.warehouse_id
      left join wms_zones z on z.id = b.zone_id left join wms_lots l on l.id = bs.lot_id
      where bs.company_id = ${companyId} and bs.quantity > 0
        and (b.blocked or z.type in ('QUARENTENA','DEVOLUCOES') or coalesce(l.status, 'LIBERADO') <> 'LIBERADO')
      order by reason, p.code`);
  }

  /** Mínimo, máximo e segurança com sugestões a partir do consumo (cobertura em dias) */
  async minMax(companyId: string) {
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.unit, p.min_stock::float "minStock", p.max_stock::float "maxStock", p.safety_stock::float "safetyStock",
        coalesce((select sum(quantity) from stock_levels s where s.product_id = p.id), 0)::float stock,
        coalesce((select sum(-quantity) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 90), 0)::float out90,
        coalesce((select stddev_samp(q) from (select date_trunc('week', m.date) wk, sum(-m.quantity) q from stock_movements m
                  where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 91 group by 1) w), 0)::float "weeklySd",
        coalesce((select max(lead_time_days) from suppliers s where s.id = p.supplier_id), 7)::int "leadDays",
        ${sql.raw(ABC_SQL)} cls
      from products p where p.company_id = ${companyId} and p.track_stock and p.active order by p.code`);
    return rows.map((r: any) => {
      const daily = r.out90 / 90;
      // segurança: 1,65 desvios-padrão semanais (≈95%) × raiz do prazo em semanas; mínimo = consumo no prazo + segurança
      const safety = Math.ceil(1.65 * r.weeklySd * Math.sqrt(Math.max(1, r.leadDays) / 7));
      const min = Math.ceil(daily * r.leadDays + safety);
      const max = Math.ceil(min + daily * (r.cls === 'A' ? 14 : r.cls === 'B' ? 30 : 60));
      return { ...r, daily: r2(daily), coverDays: daily ? Math.round(r.stock / daily) : null, suggested: { safetyStock: safety, minStock: min, maxStock: max } };
    });
  }

  async updateProducts(ctx: CompanyContext, user: AuthUser, dto: BulkProductsDto) {
    if (dto.rows.length > 2000) throw bad('No máximo 2000 artigos de cada vez');
    let n = 0;
    for (const r of dto.rows) {
      const { id, units, ...rest } = r;
      const v: Record<string, unknown> = { ...rest, updatedAt: new Date() };
      if (units) {
        for (const u of units) if (!u.unit?.trim() || !(Number(u.factor) > 0)) throw bad('Cada unidade precisa de código e fator maior que zero');
        const [cur] = await this.core.db
          .select({ code: products.code, units: products.units })
          .from(products)
          .where(and(eq(products.companyId, ctx.companyId), eq(products.id, id)));
        if (cur && (await productUsed(this.core.db, id))) {
          const ch = changedUnits(cur.units ?? [], units, await usedUnits(this.core.db, id));
          if (ch.length) throw bad(`O artigo ${cur.code} já foi usado em documentos: não se pode alterar ${ch.join(', ')}. Pode acrescentar embalagens novas.`);
        }
        v.units = units.map((u) => ({ unit: u.unit.trim().toUpperCase(), name: u.name ?? '', factor: String(u.factor), barcode: u.barcode ?? '' }));
      }
      const res = await this.core.db
        .update(products)
        .set(v)
        .where(and(eq(products.companyId, ctx.companyId), eq(products.id, id)))
        .returning({ id: products.id });
      n += res.length;
    }
    await this.core.log(ctx, user, 'UPDATE', 'products', ctx.companyId, { count: n, fields: [...new Set(dto.rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'id') });
    return { updated: n };
  }

  /** Catálogo logístico: unidades, embalagens, códigos de barras, dimensões e controlo de lotes */
  async catalog(companyId: string, q?: string) {
    return this.core.rows(sql`
      select p.id, p.code, p.description, p.unit, p.family, p.barcode, p.units, p.weight_kg::float "weightKg",
        p.length_cm::float "lengthCm", p.width_cm::float "widthCm", p.height_cm::float "heightCm",
        round((p.length_cm * p.width_cm * p.height_cm / 1000)::numeric, 3)::float "volumeL", p.units_per_pallet::float "unitsPerPallet",
        p.lot_control "lotControl", p.serial_control "serialControl", p.expiry_control "expiryControl", p.shelf_life_days "shelfLifeDays", p.rotation,
        p.min_stock::float "minStock", p.max_stock::float "maxStock", p.safety_stock::float "safetyStock", p.family_id "familyId"
      from products p where p.company_id = ${companyId} and p.active and p.type = 'P'
        ${q ? sql`and (p.code ilike ${'%' + q + '%'} or p.description ilike ${'%' + q + '%'} or p.barcode = ${q})` : sql``}
      order by p.code limit 2000`);
  }

  /** Procura um código lido (artigo, unidade, lote, posição ou série) */
  async scan(companyId: string, code: string) {
    const c = code.trim();
    if (!c) throw bad('Leia ou escreva um código');
    const [p] = await this.core.rows(
      sql`select id, code, description, unit, 1::float factor, 'artigo' kind from products where company_id = ${companyId} and (barcode = ${c} or upper(code) = upper(${c})) limit 1`,
    );
    if (p) return p;
    const [u] = await this.core.rows(sql`select p.id, p.code, p.description, x->>'unit' unit, (x->>'factor')::float factor, 'embalagem' kind
      from products p cross join jsonb_array_elements(p.units) x where p.company_id = ${companyId} and x->>'barcode' = ${c} limit 1`);
    if (u) return u;
    const [b] = await this.core.rows(
      sql`select b.id, b.code, w.code warehouse, 'posição' kind from wms_bins b join warehouses w on w.id = b.warehouse_id where b.company_id = ${companyId} and upper(b.code) = upper(${c}) limit 1`,
    );
    if (b) return b;
    const [l] = await this.core.rows(
      sql`select l.id, l.code, p.code product, p.description, 'lote' kind from wms_lots l join products p on p.id = l.product_id where l.company_id = ${companyId} and l.code = ${c} limit 1`,
    );
    if (l) return l;
    const [s] = await this.core.rows(
      sql`select s.id, s.serial code, p.code product, p.description, s.status, 'série' kind from wms_serials s join products p on p.id = s.product_id where s.company_id = ${companyId} and s.serial = ${c} limit 1`,
    );
    if (s) return s;
    throw notFound(`Código ${c}`);
  }

  // ───── lotes, colheitas, séries e rastreabilidade ─────

  async lots(companyId: string, f: { productId?: string; status?: string; expiring?: string }) {
    await this.core.sync(companyId);
    const s = await this.core.settings(companyId);
    const lim = addDays(todayIso(), s.rules.expiryAlertDays);
    return this.core.rows(sql`
      select l.id, l.code, l.harvest, l.production_date "productionDate", l.expiry_date "expiryDate", l.status, l.notes, l.created_at "createdAt",
        p.id "productId", p.code product, p.description, p.unit, su.name supplier,
        coalesce((select sum(bs.quantity) from wms_bin_stock bs where bs.lot_id = l.id), 0)::float stock,
        coalesce((select sum(m.quantity) from wms_moves m where m.lot_id = l.id and m.kind = 'SAIDA'), 0)::float shipped,
        (l.expiry_date - current_date)::int "daysLeft",
        (select string_agg(distinct b.code, ', ') from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id where bs.lot_id = l.id and bs.quantity > 0) bins
      from wms_lots l join products p on p.id = l.product_id left join suppliers su on su.id = l.supplier_id
      where l.company_id = ${companyId}
        ${f.productId ? sql`and l.product_id = ${f.productId}` : sql``}
        ${f.status ? sql`and l.status = ${f.status}` : sql``}
        ${f.expiring === '1' ? sql`and l.expiry_date <= ${lim} and exists (select 1 from wms_bin_stock bs where bs.lot_id = l.id and bs.quantity > 0)` : sql``}
      order by l.expiry_date nulls last, l.created_at desc limit 2000`);
  }

  async saveLot(ctx: CompanyContext, user: AuthUser, dto: LotDto, id?: string) {
    const v = { ...dto, code: dto.code.trim(), harvest: dto.harvest ?? '', notes: dto.notes ?? '', productionDate: dto.productionDate || null, expiryDate: dto.expiryDate || null };
    try {
      const [l] = id
        ? await this.core.db
            .update(wmsLots)
            .set(v)
            .where(and(eq(wmsLots.companyId, ctx.companyId), eq(wmsLots.id, id)))
            .returning()
        : await this.core.db
            .insert(wmsLots)
            .values({ ...v, companyId: ctx.companyId })
            .returning();
      if (!l) throw notFound('Lote');
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'lot', l.id, { code: l.code, status: l.status });
      return l;
    } catch (e: any) {
      if (String(e?.message ?? e?.cause?.message).includes('wms_lots_uq')) throw bad(`O lote ${v.code} já existe para este artigo`);
      throw e;
    }
  }

  async lotStatus(ctx: CompanyContext, user: AuthUser, id: string, dto: LotStatusDto) {
    const [l] = await this.core.db
      .update(wmsLots)
      .set({ status: dto.status, ...(dto.notes != null ? { notes: dto.notes } : {}) })
      .where(and(eq(wmsLots.companyId, ctx.companyId), eq(wmsLots.id, id)))
      .returning();
    if (!l) throw notFound('Lote');
    await this.core.log(ctx, user, 'STATUS', 'lot', id, { code: l.code, status: dto.status, notes: dto.notes });
    return l;
  }

  /** Rastreabilidade de um lote: origem (receção, fornecedor), posições atuais e clientes a quem saiu */
  async trace(companyId: string, lotId: string) {
    await this.core.sync(companyId);
    const [lot] = await this.core.rows(sql`
      select l.*, p.code product, p.description, p.unit, su.name supplier, r.number receipt, r.asn_ref "asnRef"
      from wms_lots l join products p on p.id = l.product_id left join suppliers su on su.id = l.supplier_id left join wms_receipts r on r.id = l.receipt_id
      where l.company_id = ${companyId} and l.id = ${lotId}`);
    if (!lot) throw notFound('Lote');
    const moves = await this.core.rows(sql`
      select m.created_at at, m.kind, m.quantity::float quantity, m.reference, fb.code "from", tb.code "to", d.full_number document, d.customer_name customer, d.id "documentId"
      from wms_moves m left join wms_bins fb on fb.id = m.from_bin_id left join wms_bins tb on tb.id = m.to_bin_id left join documents d on d.id = m.document_id
      where m.lot_id = ${lotId} order by m.created_at`);
    const stock = await this.byBin(companyId, { lotId });
    const customers = await this.core.rows(sql`
      select d.customer_name customer, d.customer_id "customerId", string_agg(distinct d.full_number, ', ') documents, sum(m.quantity)::float quantity, max(m.created_at) last
      from wms_moves m join documents d on d.id = m.document_id where m.lot_id = ${lotId} and m.kind = 'SAIDA' group by 1, 2 order by 4 desc`);
    const serials = await this.core.rows(sql`select serial, status from wms_serials where lot_id = ${lotId} order by serial`);
    return { lot, moves, stock, customers, serials };
  }

  async serials(companyId: string, q?: string) {
    return this.core.rows(sql`
      select s.id, s.serial, s.status, s.created_at "createdAt", p.code product, p.description, l.code lot, d.full_number document, d.customer_name customer
      from wms_serials s join products p on p.id = s.product_id left join wms_lots l on l.id = s.lot_id left join documents d on d.id = s.document_id
      where s.company_id = ${companyId} ${q ? sql`and (s.serial ilike ${'%' + q + '%'} or p.code ilike ${'%' + q + '%'})` : sql``}
      order by s.created_at desc limit 1000`);
  }
  async addSerials(ctx: CompanyContext, user: AuthUser, dto: SerialDto) {
    const list = [...new Set(dto.serials.map((s) => s.trim()).filter(Boolean))];
    if (!list.length) throw bad('Indique pelo menos um número de série');
    const r = await this.core.db
      .insert(wmsSerials)
      .values(list.map((serial) => ({ companyId: ctx.companyId, productId: dto.productId, serial, lotId: dto.lotId ?? null })))
      .onConflictDoNothing()
      .returning({ id: wmsSerials.id });
    await this.core.log(ctx, user, 'CREATE', 'serials', dto.productId, { count: r.length });
    return { created: r.length, duplicated: list.length - r.length };
  }

  /** Regras de rotação: regra de cada artigo e o próximo lote/posição a sair */
  async rotation(companyId: string) {
    await this.core.sync(companyId);
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.rotation, p.lot_control "lotControl", p.expiry_control "expiryControl",
        coalesce(nullif(p.rotation, ''), ${s.rules.rotation}) rule,
        (select count(distinct bs.lot_id) from wms_bin_stock bs where bs.product_id = p.id and bs.quantity > 0)::int lots,
        (select count(distinct bs.bin_id) from wms_bin_stock bs where bs.product_id = p.id and bs.quantity > 0)::int bins,
        coalesce((select sum(quantity) from stock_levels where product_id = p.id), 0)::float stock
      from products p where p.company_id = ${companyId} and p.track_stock and p.active
        and exists (select 1 from wms_bin_stock bs where bs.product_id = p.id and bs.quantity > 0)
      order by p.code limit 1000`);
    const out = [];
    for (const r of rows as any[]) {
      const whs = await this.core.rows<{ warehouse_id: string }>(sql`select distinct warehouse_id from wms_bin_stock where product_id = ${r.id} and quantity > 0 limit 1`);
      let next = null;
      if (whs[0]) {
        const [pk] = await this.core.allocate(this.core.db, companyId, r.id, whs[0].warehouse_id, 1);
        if (pk) {
          const [info] = await this.core.rows(
            sql`select b.code bin, l.code lot, l.expiry_date "expiryDate", bs.received_at "receivedAt" from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id left join wms_lots l on l.id = bs.lot_id where bs.id = ${pk.rowId}`,
          );
          next = info;
        }
      }
      out.push({ ...r, next });
    }
    return { defaultRule: s.rules.rotation, rows: out };
  }

  /** Antiguidade do stock por escalões (data de entrada na posição) */
  async ageing(companyId: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.unit, sum(bs.quantity)::float qty, sum(bs.quantity * p.average_cost)::float value,
        min(bs.received_at) oldest,
        sum(bs.quantity) filter (where current_date - bs.received_at <= 30)::float d30,
        sum(bs.quantity) filter (where current_date - bs.received_at between 31 and 90)::float d90,
        sum(bs.quantity) filter (where current_date - bs.received_at between 91 and 180)::float d180,
        sum(bs.quantity) filter (where current_date - bs.received_at between 181 and 365)::float d365,
        sum(bs.quantity) filter (where current_date - bs.received_at > 365)::float older,
        (sum(bs.quantity * (current_date - bs.received_at)) / nullif(sum(bs.quantity), 0))::float "avgAge"
      from wms_bin_stock bs join products p on p.id = bs.product_id
      where bs.company_id = ${companyId} and bs.quantity > 0 group by 1, 2, 3, 4 order by "avgAge" desc nulls last`);
    const buckets = ['d30', 'd90', 'd180', 'd365', 'older'].map((k) => ({
      key: k,
      qty: r2(rows.reduce((s: number, r: any) => s + num(r[k]), 0)),
      value: r2(rows.reduce((s: number, r: any) => s + (num(r[k]) / (r.qty || 1)) * r.value, 0)),
    }));
    return { rows: rows.map((r: any) => ({ ...r, avgAge: r1(num(r.avgAge)), oldest: iso(r.oldest) })), buckets };
  }

  /** Ficha de artigo 360° (logística) */
  async product360(companyId: string, id: string) {
    await this.core.sync(companyId);
    const [p] = await this.core.rows(sql`
      select p.*, p.weight_kg::float "weightKg", p.length_cm::float "lengthCm", p.width_cm::float "widthCm", p.height_cm::float "heightCm",
        p.units_per_pallet::float "unitsPerPallet", p.min_stock::float "minStock", p.max_stock::float "maxStock", p.safety_stock::float "safetyStock",
        p.average_cost::float "averageCost", p.last_cost::float "lastCost", p.price::float price, p.lot_control "lotControl", p.serial_control "serialControl",
        p.expiry_control "expiryControl", p.shelf_life_days "shelfLifeDays", b.name brand, su.name supplier, ${sql.raw(ABC_SQL)} cls
      from products p left join brands b on b.id = p.brand_id left join suppliers su on su.id = p.supplier_id
      where p.company_id = ${companyId} and p.id = ${id}`);
    if (!p) throw notFound('Artigo');
    const stock = await this.realtime(companyId, { q: p.code });
    const bins = await this.byBin(companyId, { productId: id });
    const lots = await this.lots(companyId, { productId: id });
    const moves = await this.core.rows(sql`
      select m.date, m.type, m.reason, m.reference, m.quantity::float quantity, w.code warehouse from stock_movements m join warehouses w on w.id = m.warehouse_id
      where m.product_id = ${id} order by m.created_at desc limit 40`);
    const monthly = await this.core.rows(sql`
      select to_char(date_trunc('month', m.date), 'YYYY-MM') as month,
        sum(m.quantity) filter (where m.quantity > 0)::float "in", sum(-m.quantity) filter (where m.quantity < 0)::float out
      from stock_movements m where m.product_id = ${id} and m.date >= current_date - 365 group by 1 order by 1`);
    const out90 = moves.length
      ? num(
          (
            await this.core.rows(
              sql`select coalesce(sum(-quantity), 0)::float q from stock_movements where product_id = ${id} and quantity < 0 and type in ('SALE','SHIP') and date >= current_date - 90`,
            )
          )[0].q,
        )
      : 0;
    const total = stock.reduce((s, r: any) => s + r.stock, 0);
    const daily = out90 / 90;
    const tasks = await this.core.rows(
      sql`select id, kind, status, title, created_at "createdAt" from wms_tasks where product_id = ${id} and status not in ('CONCLUIDA','ANULADA') order by created_at desc limit 20`,
    );
    return {
      product: { ...p, volumeL: WmsCore.volumeL({ length_cm: p.lengthCm, width_cm: p.widthCm, height_cm: p.heightCm }) },
      stock,
      bins,
      lots,
      moves,
      monthly,
      tasks,
      kpis: { total: r2(total), daily: r2(daily), coverDays: daily ? Math.round(total / daily) : null, turnover: total ? r1((daily * 365) / total) : null, out90: r2(out90) },
    };
  }
}

const M = 'MANAGER';

@Controller('wms')
export class WmsStockController {
  constructor(private readonly svc: WmsStockService) {}
  @Get('stock') realtime(@Company() c: CompanyContext, @Query('warehouseId') w?: string, @Query('q') q?: string, @Query('status') s?: string) {
    return this.svc.realtime(c.companyId, { warehouseId: w, q, status: s });
  }
  @Get('stock/bins') byBin(@Company() c: CompanyContext, @Query('productId') p?: string, @Query('warehouseId') w?: string, @Query('binId') b?: string, @Query('lotId') l?: string) {
    return this.svc.byBin(c.companyId, { productId: p, warehouseId: w, binId: b, lotId: l });
  }
  @Get('stock/transit') transit(@Company() c: CompanyContext) {
    return this.svc.transit(c.companyId);
  }
  @Get('stock/blocked') blocked(@Company() c: CompanyContext) {
    return this.svc.blocked(c.companyId);
  }
  @Get('stock/min-max') minMax(@Company() c: CompanyContext) {
    return this.svc.minMax(c.companyId);
  }
  @Get('stock/rotation') rotation(@Company() c: CompanyContext) {
    return this.svc.rotation(c.companyId);
  }
  @Get('stock/ageing') ageing(@Company() c: CompanyContext) {
    return this.svc.ageing(c.companyId);
  }
  @Get('catalog') catalog(@Company() c: CompanyContext, @Query('q') q?: string) {
    return this.svc.catalog(c.companyId, q);
  }
  @Roles(M) @Put('catalog') updateProducts(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: BulkProductsDto) {
    return this.svc.updateProducts(c, u, d);
  }
  @Get('scan/:code') scan(@Company() c: CompanyContext, @Param('code') code: string) {
    return this.svc.scan(c.companyId, code);
  }
  @Get('products/:id') product(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.product360(c.companyId, id);
  }
  @Get('lots') lots(@Company() c: CompanyContext, @Query('productId') p?: string, @Query('status') s?: string, @Query('expiring') e?: string) {
    return this.svc.lots(c.companyId, { productId: p, status: s, expiring: e });
  }
  @Post('lots') createLot(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: LotDto) {
    return this.svc.saveLot(c, u, d);
  }
  @Put('lots/:id') updateLot(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: LotDto) {
    return this.svc.saveLot(c, u, d, id);
  }
  @Roles(M) @Post('lots/:id/status') lotStatus(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: LotStatusDto) {
    return this.svc.lotStatus(c, u, id, d);
  }
  @Get('lots/:id/trace') trace(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.trace(c.companyId, id);
  }
  @Get('serials') serials(@Company() c: CompanyContext, @Query('q') q?: string) {
    return this.svc.serials(c.companyId, q);
  }
  @Post('serials') addSerials(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: SerialDto) {
    return this.svc.addSerials(c, u, d);
  }
}
