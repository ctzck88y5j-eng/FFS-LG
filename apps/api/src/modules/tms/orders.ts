import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { splitAddress } from '../../common/geo-pt';
import { addDays, todayIso } from '../../common/util';
import { type Tx } from '../../database/database.module';
import { tmsEvents, tmsOrders } from '../../database/schema';
import { customerDelivery, optimalDelivery } from '../../common/delivery-day';
import { DONE_ORDER, iso, num, OPEN_ORDER, ORDER_KINDS, type Row, TmsCore, pgArr } from './core';

export class OrderDto {
  @IsOptional() @IsIn(Object.keys(ORDER_KINDS)) kind?: string;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsUUID() purchaseId?: string | null;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsUUID() toWarehouseId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsOptional() @IsString() @MaxLength(200) originName?: string;
  @IsOptional() @IsString() @MaxLength(200) originAddress?: string;
  @IsOptional() @IsString() @MaxLength(20) originPostalCode?: string;
  @IsOptional() @IsString() @MaxLength(100) originCity?: string;
  @IsOptional() @IsString() @MaxLength(200) destName?: string;
  @IsOptional() @IsString() @MaxLength(200) destAddress?: string;
  @IsOptional() @IsString() @MaxLength(20) destPostalCode?: string;
  @IsOptional() @IsString() @MaxLength(100) destCity?: string;
  @IsOptional() @IsString() @MaxLength(120) contact?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(5) windowStart?: string;
  @IsOptional() @IsString() @MaxLength(5) windowEnd?: string;
  @IsOptional() @IsInt() @Min(1) @Max(3) priority?: number;
  @IsOptional() @IsNumberString() weightKg?: string;
  @IsOptional() @IsNumberString() volumeM3?: string;
  @IsOptional() @IsInt() @Min(0) pallets?: number;
  @IsOptional() @IsInt() @Min(0) packages?: number;
  @IsOptional() @IsNumberString() value?: string;
  @IsOptional() @IsNumberString() price?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
class ImportItem {
  @IsIn(['DOC', 'PURCHASE']) source: string;
  @IsUUID() id: string;
}
class ImportDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => ImportItem) items: ImportItem[];
  @IsOptional() @IsDateString() date?: string;
}
export class PodDto {
  @IsIn(['ENTREGUE', 'PARCIAL', 'RECUSADA', 'FALHADA']) status: string;
  @IsOptional() @IsString() @MaxLength(120) receivedBy?: string;
  @IsOptional() @IsString() @MaxLength(400000) signature?: string;
  @IsOptional() @IsString() @MaxLength(2000000) photo?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) deliveredQtyPct?: number;
  @IsOptional() @IsIn(['', 'DANO', 'FALTA', 'RECUSA', 'AUSENTE', 'MORADA', 'ATRASO', 'OUTRA']) incident?: string;
  @IsOptional() @IsString() @MaxLength(2000) incidentNotes?: string;
  @IsOptional() @IsInt() @Min(0) returnPallets?: number;
  @IsOptional() @IsInt() @Min(0) returnPackages?: number;
  @IsOptional() lat?: number;
  @IsOptional() lng?: number;
  @IsOptional() @IsBoolean() reattempt?: boolean;
}

const OUT = sql.raw(`o.id, o.number, o.kind, o.status, o.reference, o.date, o.window_start "windowStart", o.window_end "windowEnd", o.priority,
  o.origin_name "originName", o.origin_address "originAddress", o.origin_postal_code "originPostalCode", o.origin_city "originCity",
  o.dest_name "destName", o.dest_address "destAddress", o.dest_postal_code "destPostalCode", o.dest_city "destCity", o.contact, o.phone,
  o.weight_kg::float "weightKg", o.volume_m3::float "volumeM3", o.pallets, o.packages, o.value::float value, o.price::float price,
  o.carrier_cost::float "carrierCost", o.trip_id "tripId", o.seq, o.eta, o.leg_km::float "legKm", o.arrived_at "arrivedAt", o.delivered_at "deliveredAt",
  o.received_by "receivedBy", (o.signature is not null) "hasSignature", (o.photo is not null) "hasPhoto", o.delivered_qty_pct "deliveredQtyPct",
  o.incident, o.incident_notes "incidentNotes", o.attempts, o.return_pallets "returnPallets", o.return_packages "returnPackages", o.parent_id "parentId",
  o.carrier_id "carrierId", o.tracking_number "trackingNumber", o.notes, o.document_id "documentId", o.purchase_id "purchaseId",
  o.customer_id "customerId", o.supplier_id "supplierId", o.warehouse_id "warehouseId", o.to_warehouse_id "toWarehouseId", o.zone_id "zoneId",
  z.code "zoneCode", z.name "zoneName", d.full_number "documentNumber", pd.full_number "purchaseNumber", t.number "tripNumber", t.status "tripStatus",
  ca.name "carrierName", o.created_at "createdAt"`);
const FROM = sql`from tms_orders o left join tms_zones z on z.id = o.zone_id left join documents d on d.id = o.document_id
  left join purchase_documents pd on pd.id = o.purchase_id left join tms_trips t on t.id = o.trip_id left join carriers ca on ca.id = o.carrier_id`;

@Injectable()
export class TmsOrdersService {
  constructor(private readonly core: TmsCore) {}

  async list(companyId: string, f: { status?: string; kind?: string; from?: string; to?: string; q?: string; tripId?: string; open?: string; incident?: string }) {
    const c = [sql`o.company_id = ${companyId}`];
    if (f.status) c.push(sql`o.status = any(${pgArr(f.status.split(','), 'text')})`);
    if (f.open === '1') c.push(sql`o.status = any(${pgArr(OPEN_ORDER, 'text')})`);
    if (f.kind) c.push(sql`o.kind = any(${pgArr(f.kind.split(','), 'text')})`);
    if (f.from) c.push(sql`o.date >= ${f.from}`);
    if (f.to) c.push(sql`o.date <= ${f.to}`);
    if (f.tripId) c.push(sql`o.trip_id = ${f.tripId}`);
    if (f.incident === '1') c.push(sql`(o.incident <> '' or o.status in ('FALHADA','RECUSADA','PARCIAL'))`);
    if (f.q) c.push(sql`(o.dest_name ilike ${'%' + f.q + '%'} or o.reference ilike ${'%' + f.q + '%'} or o.dest_city ilike ${'%' + f.q + '%'} or o.number::text = ${f.q})`);
    return this.core.rows(sql`select ${OUT} ${FROM} where ${sql.join(c, sql` and `)} order by o.date desc, o.priority, o.number desc limit 1000`);
  }

  async get(companyId: string, id: string) {
    const [o] = await this.core.rows(
      sql`select ${OUT}, o.signature, o.photo, o.pod_lat::float "podLat", o.pod_lng::float "podLng" ${FROM} where o.company_id = ${companyId} and o.id = ${id}`,
    );
    if (!o) throw notFound('Ordem de transporte');
    const events = await this.core.rows(sql`select id, at, kind, lat::float, lng::float, notes from tms_events where order_id = ${id} order by at`);
    const children = await this.core.rows(sql`select id, number, status, date from tms_orders where parent_id = ${id} order by number`);
    return { ...o, events, children };
  }

  private async values(ctx: CompanyContext, dto: OrderDto, tx: Tx) {
    const s = await this.core.settings(ctx.companyId, tx);
    const v: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(dto)) if (x !== undefined) v[k] = x;
    if (s.automations.autoZone && (dto.destPostalCode || dto.originPostalCode)) {
      const z = await this.core.zoneFor(ctx.companyId, (dto.kind === 'RECOLHA' ? dto.originPostalCode : dto.destPostalCode) ?? '', tx);
      if (z) v.zoneId = z.id;
    }
    return v;
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: OrderDto, tx?: Tx) {
    const run = async (t: Tx) => {
      const kind = dto.kind ?? 'ENTREGA';
      if (kind === 'RECOLHA' ? !dto.originCity : !dto.destCity) throw bad(kind === 'RECOLHA' ? 'Indique a localidade de recolha' : 'Indique a localidade de entrega');
      const number = await this.core.nextNumber(t, 'tms_orders', ctx.companyId);
      const [o] = await t
        .insert(tmsOrders)
        .values({ ...(await this.values(ctx, dto, t)), kind, companyId: ctx.companyId, number, date: dto.date ?? todayIso(), createdBy: user.id } as any)
        .returning();
      return o;
    };
    const o = tx ? await run(tx) : await this.core.db.transaction(run);
    await this.core.log(ctx, user, 'CREATE', 'order', o.id, { number: o.number, kind: o.kind });
    return o;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: OrderDto) {
    const o = await this.raw(ctx.companyId, id);
    if (DONE_ORDER.includes(o.status) || o.status === 'ANULADA') throw bad('Ordem já fechada');
    await this.core.db.transaction(async (tx) => {
      await tx
        .update(tmsOrders)
        .set((await this.values(ctx, dto, tx)) as any)
        .where(eq(tmsOrders.id, id));
      if (o.trip_id) await this.core.recompute(ctx.companyId, o.trip_id, tx);
    });
    await this.core.log(ctx, user, 'UPDATE', 'order', id);
    return this.get(ctx.companyId, id);
  }

  async raw(companyId: string, id: string, tx: Tx = this.core.db) {
    const [o] = await this.core.rows<Row>(sql`select * from tms_orders where company_id = ${companyId} and id = ${id}`, tx);
    if (!o) throw notFound('Ordem de transporte');
    return o;
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    const o = await this.raw(ctx.companyId, id);
    if (DONE_ORDER.includes(o.status)) throw bad('Ordem já fechada');
    await this.core.db.transaction(async (tx) => {
      await tx.update(tmsOrders).set({ status: 'ANULADA', tripId: null }).where(eq(tmsOrders.id, id));
      if (o.trip_id) await this.core.recompute(ctx.companyId, o.trip_id, tx);
    });
    await this.core.log(ctx, user, 'CANCEL', 'order', id);
    return { ok: true };
  }

  /** Documentos que ainda não têm ordem de transporte: guias e faturas por entregar, encomendas a fornecedores (recolhas) */
  async candidates(companyId: string) {
    const docs = await this.core.rows(sql`
      select 'DOC' source, d.id, d.document_type "type", d.full_number "number", d.date, d.customer_name "name",
        coalesce(d.ship_to->>'address', d.customer_address) address, coalesce(d.ship_to->>'postalCode', d.customer_postal_code) "postalCode",
        coalesce(d.ship_to->>'city', d.customer_city) city, d.gross_total::float value, d.site_name "siteName",
        coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float "weightKg",
        case d.document_type when 'GA' then 'TRANSFERENCIA' else 'ENTREGA' end kind
      from documents d
      where d.company_id = ${companyId} and d.status <> 'A' and d.delivery_status = 'PENDING' and d.date >= ${addDays(todayIso(), -60)}
        and not exists (select 1 from tms_orders o where o.document_id = d.id and o.status <> 'ANULADA')
      order by d.date, d.full_number limit 300`);
    const pos = await this.core.rows(sql`
      select 'PURCHASE' source, p.id, p.document_type "type", p.full_number "number", p.date, s.name, s.address, s.postal_code "postalCode", s.city,
        p.gross_total::float value, '' "siteName",
        coalesce((select sum(l.quantity * pr.weight_kg) from purchase_lines l join products pr on pr.id = l.product_id where l.document_id = p.id), 0)::float "weightKg",
        'RECOLHA' kind
      from purchase_documents p join suppliers s on s.id = p.supplier_id
      where p.company_id = ${companyId} and p.document_type = 'ECF' and p.status = 'N' and p.date >= ${addDays(todayIso(), -90)}
        and not exists (select 1 from tms_orders o where o.purchase_id = p.id and o.status <> 'ANULADA')
      order by p.date limit 100`);
    return [...docs, ...pos];
  }

  async importDocs(ctx: CompanyContext, user: AuthUser, dto: ImportDto) {
    const cand = await this.candidates(ctx.companyId);
    const s = await this.core.settings(ctx.companyId);
    const created: number[] = [];
    await this.core.db.transaction(async (tx) => {
      const [wh] = await this.core.rows<Row>(sql`select id, name, address from warehouses where company_id = ${ctx.companyId} order by is_default desc limit 1`, tx);
      const [co] = await this.core.rows<Row>(sql`select name, address, postal_code, city from companies where id = ${ctx.companyId}`, tx);
      const wa = wh?.address ? splitAddress(wh.address) : null;
      const home = wa?.city
        ? { name: wh.name, address: wh.address, postal: wa.postalCode, city: wa.city }
        : { name: co?.name ?? '', address: co?.address ?? '', postal: co?.postal_code ?? '', city: co?.city ?? '' };
      for (const it of dto.items) {
        const c = cand.find((x) => x.id === it.id && x.source === it.source);
        if (!c) continue;
        // entregas: dia ótimo e janelas horárias vêm da ficha do cliente / estabelecimento
        const doc = c.source === 'DOC' ? (await this.core.rows<Row>(sql`select customer_id, site_id from documents where id = ${c.id}`, tx))[0] : null;
        const di = doc ? await customerDelivery(tx, doc.customer_id, doc.site_id) : null;
        const best = di && c.kind === 'ENTREGA' ? optimalDelivery(di.visitDay, di.closingDay, iso(c.date), todayIso(), di.deliveryDay) : null;
        let date = dto.date ?? best?.date ?? (iso(c.date) < todayIso() ? todayIso() : iso(c.date));
        if (!this.core.isWorkday(s.calendar, date)) date = this.core.nextWorkday(s.calendar, date);
        const base: OrderDto = {
          kind: c.kind,
          date,
          reference: c.number,
          weightKg: String(Math.round(num(c.weightKg) * 100) / 100),
          value: String(c.value ?? 0),
          warehouseId: wh?.id,
        };
        const away = { address: c.address ?? '', postal: c.postalCode ?? '', city: c.city ?? '', name: c.siteName ? `${c.name} — ${c.siteName}` : c.name };
        const o =
          c.kind === 'RECOLHA'
            ? await this.create(ctx, user, { ...base, purchaseId: c.id, ...ends(away, home) }, tx)
            : await this.create(
                ctx,
                user,
                {
                  ...base,
                  documentId: c.id,
                  ...ends(home, away),
                  windowStart: di?.windowStart || s.rules.defaultWindowStart,
                  windowEnd: di?.windowEnd || s.rules.defaultWindowEnd,
                  notes: [di && (di.window2Start || di.window2End) ? `2.ª janela: ${di.window2Start || '…'}–${di.window2End || '…'}` : '', di?.notes ?? '']
                    .filter(Boolean)
                    .join('\n'),
                },
                tx,
              );
        if (c.source === 'DOC') {
          const [d] = await this.core.rows<Row>(sql`select customer_id, supplier_id, to_warehouse_id from documents where id = ${c.id}`, tx);
          await tx.execute(
            sql`update tms_orders set customer_id = ${d?.customer_id ?? null}, supplier_id = ${d?.supplier_id ?? null}, to_warehouse_id = ${d?.to_warehouse_id ?? null} where id = ${o.id}`,
          );
        } else {
          const [p] = await this.core.rows<Row>(sql`select supplier_id from purchase_documents where id = ${c.id}`, tx);
          await tx.execute(sql`update tms_orders set supplier_id = ${p?.supplier_id ?? null} where id = ${o.id}`);
        }
        created.push(o.number);
      }
    });
    return { created: created.length, numbers: created };
  }

  /** Comprovativo de entrega (ePOD): assinatura, foto, quem recebeu, entrega parcial, recusa ou falha com incidência */
  async pod(ctx: CompanyContext, user: AuthUser, id: string, dto: PodDto) {
    const o = await this.raw(ctx.companyId, id);
    if (o.status === 'ANULADA' || DONE_ORDER.includes(o.status)) throw bad('Ordem já fechada');
    const s = await this.core.settings(ctx.companyId);
    const ok = dto.status === 'ENTREGUE' || dto.status === 'PARCIAL';
    if (ok && s.automations.podSignatureRequired && !dto.signature && !o.signature) throw bad('Falta a assinatura de quem recebeu');
    if (ok && s.automations.podPhotoRequired && !dto.photo && !o.photo) throw bad('Falta a fotografia da entrega');
    if (!ok && !dto.incident && !dto.incidentNotes) throw bad('Indique o motivo (incidência)');
    let child: number | null = null;
    await this.core.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(tmsOrders)
        .set({
          status: dto.status,
          deliveredAt: ok ? now : null,
          arrivedAt: o.arrived_at ? new Date(o.arrived_at) : now,
          receivedBy: dto.receivedBy ?? o.received_by,
          signature: dto.signature ?? o.signature,
          photo: dto.photo ?? o.photo,
          deliveredQtyPct: dto.status === 'PARCIAL' ? (dto.deliveredQtyPct ?? 50) : ok ? 100 : 0,
          incident: dto.incident ?? (dto.status === 'RECUSADA' ? 'RECUSA' : o.incident),
          incidentNotes: dto.incidentNotes ?? o.incident_notes,
          returnPallets: dto.returnPallets ?? o.return_pallets,
          returnPackages: dto.returnPackages ?? o.return_packages,
          attempts: num(o.attempts) + 1,
          podLat: dto.lat != null ? String(dto.lat) : null,
          podLng: dto.lng != null ? String(dto.lng) : null,
        })
        .where(eq(tmsOrders.id, id));
      await tx.insert(tmsEvents).values({
        companyId: ctx.companyId,
        tripId: o.trip_id,
        orderId: id,
        kind: ok ? 'ENTREGA' : 'FALHA',
        lat: dto.lat != null ? String(dto.lat) : null,
        lng: dto.lng != null ? String(dto.lng) : null,
        notes: [dto.status, dto.incident, dto.incidentNotes].filter(Boolean).join(' · ').slice(0, 500),
      });
      if (s.automations.syncGuides) await this.core.syncDocument(id, tx);
      // falhada / parcial: nova tentativa no dia útil seguinte
      if ((dto.status === 'FALHADA' || dto.status === 'PARCIAL') && (dto.reattempt ?? s.automations.reattemptFailed)) {
        const c = await this.reattemptTx(ctx, user, o, tx, dto.status === 'PARCIAL' ? 100 - (dto.deliveredQtyPct ?? 50) : 100);
        child = c.number;
      }
      // fecha a viagem quando não há mais paragens por fazer
      if (o.trip_id) {
        const [{ left }] = await this.core.rows<Row>(
          sql`select count(*)::int "left" from tms_orders where trip_id = ${o.trip_id} and status = any(${pgArr(OPEN_ORDER, 'text')})`,
          tx,
        );
        if (!left)
          await tx.execute(sql`insert into tms_events (company_id, trip_id, kind, notes) values (${ctx.companyId}, ${o.trip_id}, 'FIM_PARAGENS', 'Todas as paragens feitas')`);
      }
    });
    await this.core.log(ctx, user, 'POD', 'order', id, { status: dto.status, incident: dto.incident });
    return { ...(await this.get(ctx.companyId, id)), reattempt: child };
  }

  private async reattemptTx(ctx: CompanyContext, user: AuthUser, o: Row, tx: Tx, sharePct = 100) {
    const s = await this.core.settings(ctx.companyId, tx);
    const f = sharePct / 100;
    return this.create(
      ctx,
      user,
      {
        kind: o.kind,
        customerId: o.customer_id,
        supplierId: o.supplier_id,
        warehouseId: o.warehouse_id,
        toWarehouseId: o.to_warehouse_id,
        reference: o.reference,
        originName: o.origin_name,
        originAddress: o.origin_address,
        originPostalCode: o.origin_postal_code,
        originCity: o.origin_city,
        destName: o.dest_name,
        destAddress: o.dest_address,
        destPostalCode: o.dest_postal_code,
        destCity: o.dest_city,
        contact: o.contact,
        phone: o.phone,
        date: this.core.nextWorkday(s.calendar, todayIso()),
        windowStart: o.window_start,
        windowEnd: o.window_end,
        priority: 1,
        weightKg: String(Math.round(num(o.weight_kg) * f * 100) / 100),
        volumeM3: String(Math.round(num(o.volume_m3) * f * 1000) / 1000),
        pallets: Math.ceil(num(o.pallets) * f),
        packages: Math.ceil(num(o.packages) * f),
        value: String(Math.round(num(o.value) * f * 100) / 100),
        notes: `Reentrega da ordem ${o.number}${o.incident_notes ? ` — ${o.incident_notes}` : ''}`,
      },
      tx,
    ).then(async (c) => {
      await tx.execute(sql`update tms_orders set parent_id = ${o.id}, document_id = ${o.document_id} where id = ${c.id}`);
      return c;
    });
  }

  async reattempt(ctx: CompanyContext, user: AuthUser, id: string) {
    const o = await this.raw(ctx.companyId, id);
    if (!['FALHADA', 'RECUSADA', 'PARCIAL'].includes(o.status)) throw bad('Só se reentregam ordens falhadas, recusadas ou parciais');
    const c = await this.core.db.transaction((tx) => this.reattemptTx(ctx, user, o, tx));
    return { id: c.id, number: c.number };
  }

  /** Retorno de paletes e embalagens por cliente */
  async packagingBalance(companyId: string) {
    return this.core.rows(sql`
      select coalesce(o.customer_id::text, o.dest_name) k, max(o.dest_name) name, sum(o.pallets)::int "palletsOut", sum(o.return_pallets)::int "palletsBack",
        sum(o.packages)::int "packagesOut", sum(o.return_packages)::int "packagesBack", max(o.delivered_at) last
      from tms_orders o where o.company_id = ${companyId} and o.status in ('ENTREGUE','PARCIAL') and o.kind in ('ENTREGA','EMBALAGENS')
      group by 1 having sum(o.pallets) > 0 or sum(o.return_pallets) > 0 order by sum(o.pallets) - sum(o.return_pallets) desc limit 200`);
  }
}

function ends(from: { name: string; address: string; postal: string; city: string }, to: { name: string; address: string; postal: string; city: string }): OrderDto {
  return {
    originName: from.name.slice(0, 200),
    originAddress: from.address.slice(0, 200),
    originPostalCode: from.postal.slice(0, 20),
    originCity: from.city.slice(0, 100),
    destName: to.name.slice(0, 200),
    destAddress: to.address.slice(0, 200),
    destPostalCode: to.postal.slice(0, 20),
    destCity: to.city.slice(0, 100),
  };
}

@Controller('tms/orders')
export class TmsOrdersController {
  constructor(private readonly svc: TmsOrdersService) {}

  @Get() list(@Company() c: CompanyContext, @Query() q: Record<string, string>) {
    return this.svc.list(c.companyId, q);
  }
  @Get('candidates') candidates(@Company() c: CompanyContext) {
    return this.svc.candidates(c.companyId);
  }
  @Get('packaging') packaging(@Company() c: CompanyContext) {
    return this.svc.packagingBalance(c.companyId);
  }
  @Post('import') import(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ImportDto) {
    return this.svc.importDocs(c, u, dto);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: OrderDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OrderDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c, u, id);
  }
  @Post(':id/pod') pod(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PodDto) {
    return this.svc.pod(c, u, id, dto);
  }
  @Post(':id/reattempt') reattempt(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.reattempt(c, u, id);
  }
}
