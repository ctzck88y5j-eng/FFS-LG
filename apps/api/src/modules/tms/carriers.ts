import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { tmsCarrierInvoices, tmsOrders, tmsQuotes, tmsTariffs } from '../../database/schema';
import { coordOf, num, r1, r2, roadKm, type Row, TmsCore, pgArr } from './core';

class TariffDto {
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsString() @MaxLength(100) name: string;
  @IsOptional() @IsUUID() zoneId?: string | null;
  @IsIn(['KG', 'PALETE', 'VOLUME', 'ENTREGA', 'VIAGEM', 'KM']) basis: string;
  @IsOptional() @IsNumberString() minQty?: string;
  @IsOptional() @IsNumberString() maxQty?: string;
  @IsNumberString() price: string;
  @IsOptional() @IsNumberString() fixed?: string;
  @IsOptional() @IsNumberString() minCharge?: string;
  @IsOptional() @IsNumberString() fuelPct?: string;
  @IsOptional() @IsInt() @Min(0) transitDays?: number;
  @IsOptional() @IsDateString() validFrom?: string | null;
  @IsOptional() @IsDateString() validTo?: string | null;
  @IsOptional() @IsString() @MaxLength(60) contractRef?: string;
  @IsOptional() @IsNumberString() slaPct?: string;
  @IsOptional() @IsInt() @Min(0) paymentDays?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class QuoteDto {
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) orderIds?: string[];
  @IsOptional() @IsNumberString() weightKg?: string;
  @IsOptional() @IsInt() @Min(0) pallets?: number;
  @IsOptional() @IsString() @MaxLength(200) origin?: string;
  @IsOptional() @IsString() @MaxLength(200) destination?: string;
  @IsOptional() @IsDateString() neededBy?: string | null;
}
class ResponseItem {
  @IsUUID() carrierId: string;
  @IsNumberString() price: string;
  @IsOptional() @IsInt() @Min(0) transitDays?: number;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}
class ResponsesDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => ResponseItem) responses: ResponseItem[];
}
class AwardDto {
  @IsUUID() carrierId: string;
}
class SubcontractDto {
  @IsArray() @IsUUID('all', { each: true }) orderIds: string[];
  @IsUUID() carrierId: string;
  @IsOptional() @IsNumberString() cost?: string;
  @IsOptional() @IsString() @MaxLength(60) trackingNumber?: string;
}
class InvoiceDto {
  @IsUUID() carrierId: string;
  @IsString() @MaxLength(60) reference: string;
  @IsDateString() date: string;
  @IsOptional() @IsDateString() periodFrom?: string;
  @IsOptional() @IsDateString() periodTo?: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

@Injectable()
export class TmsCarriersService {
  constructor(private readonly core: TmsCore) {}

  async tariffs(companyId: string, carrierId?: string, own?: string) {
    return this.core.rows(sql`
      select t.id, t.carrier_id "carrierId", c.name "carrierName", t.name, t.zone_id "zoneId", z.name "zoneName", t.basis, t.min_qty::float "minQty", t.max_qty::float "maxQty",
        t.price::float price, t.fixed::float fixed, t.min_charge::float "minCharge", t.fuel_pct::float "fuelPct", t.transit_days "transitDays",
        t.valid_from "validFrom", t.valid_to "validTo", t.contract_ref "contractRef", t.sla_pct::float "slaPct", t.payment_days "paymentDays", t.active
      from tms_tariffs t left join carriers c on c.id = t.carrier_id left join tms_zones z on z.id = t.zone_id
      where t.company_id = ${companyId} ${carrierId ? sql`and t.carrier_id = ${carrierId}` : sql``} ${own === '1' ? sql`and t.carrier_id is null` : own === '0' ? sql`and t.carrier_id is not null` : sql``}
      order by c.name nulls first, z.name nulls first, t.basis, t.min_qty`);
  }

  async saveTariff(ctx: CompanyContext, user: AuthUser, dto: TariffDto, id?: string) {
    const v: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(dto)) if (x !== undefined) v[k] = x;
    const [t] = id
      ? await this.core.db
          .update(tmsTariffs)
          .set(v)
          .where(and(eq(tmsTariffs.companyId, ctx.companyId), eq(tmsTariffs.id, id)))
          .returning()
      : await this.core.db
          .insert(tmsTariffs)
          .values({ ...(v as any), companyId: ctx.companyId })
          .returning();
    if (!t) throw notFound('Tarifa');
    await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'tariff', t.id, { name: t.name });
    return t;
  }

  async deleteTariff(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.core.db.delete(tmsTariffs).where(and(eq(tmsTariffs.companyId, ctx.companyId), eq(tmsTariffs.id, id)));
    await this.core.log(ctx, user, 'DELETE', 'tariff', id);
    return { ok: true };
  }

  /** Preço de um envio por um tarifário (o melhor escalão aplicável) */
  price(rows: Row[], x: { kg: number; pallets: number; m3: number; stops: number; km: number; zoneId?: string | null; date?: string }) {
    const d = x.date ?? todayIso();
    const ok = rows.filter(
      (t) => t.active && (!t.validFrom || String(t.validFrom).slice(0, 10) <= d) && (!t.validTo || String(t.validTo).slice(0, 10) >= d) && (!t.zoneId || t.zoneId === x.zoneId),
    );
    let best: { price: number; tariff: Row } | null = null;
    for (const t of ok) {
      const qty = t.basis === 'KG' ? x.kg : t.basis === 'PALETE' ? x.pallets : t.basis === 'VOLUME' ? x.m3 : t.basis === 'ENTREGA' ? x.stops : t.basis === 'KM' ? x.km : 1;
      if (t.minQty && qty < t.minQty) continue;
      if (t.maxQty && qty > t.maxQty) continue;
      let p = num(t.fixed) + (t.basis === 'VIAGEM' ? num(t.price) : num(t.price) * qty);
      p = Math.max(p, num(t.minCharge));
      p *= 1 + num(t.fuelPct) / 100;
      // tarifa da zona tem prioridade sobre a genérica
      if (!best || (t.zoneId && !best.tariff.zoneId) || (!!t.zoneId === !!best.tariff.zoneId && p < best.price)) best = { price: r2(p), tariff: t };
    }
    return best;
  }

  /** Comparação de transportadores para uma ou mais ordens (ou um envio indicado) */
  async compare(companyId: string, q: { orderIds?: string; kg?: string; pallets?: string; zoneId?: string; km?: string }) {
    let kg = num(q.kg);
    let pallets = num(q.pallets);
    let m3 = 0;
    let stops = 1;
    let km = num(q.km);
    let zoneId = q.zoneId ?? null;
    if (q.orderIds) {
      const ids = q.orderIds.split(',');
      const os = await this.core.rows<Row>(sql`select * from tms_orders where company_id = ${companyId} and id = any(${pgArr(ids, 'uuid')})`);
      kg = os.reduce((a, o) => a + num(o.weight_kg), 0);
      pallets = os.reduce((a, o) => a + num(o.pallets), 0);
      m3 = os.reduce((a, o) => a + num(o.volume_m3), 0);
      stops = os.length;
      zoneId = os[0]?.zone_id ?? null;
      km = os.reduce((a, o) => a + roadKm(coordOf(o.origin_city, o.origin_postal_code), coordOf(o.dest_city, o.dest_postal_code)), 0);
    }
    const tariffs = await this.tariffs(companyId);
    const carriers = await this.core.rows<Row>(sql`select id, name from carriers where company_id = ${companyId} and active order by name`);
    const ev = await this.evaluation(companyId, addDays(todayIso(), -180), todayIso());
    const s = await this.core.settings(companyId);
    const own = (() => {
      const hours = km / s.rules.avgSpeedKmh + (stops * s.rules.stopMinutes) / 60;
      return r2(km * (s.costs.maintenancePerKm + (9 / 100) * s.costs.fuelPricePerL + s.costs.tollsPerKm) + hours * s.costs.driverCostPerHour);
    })();
    const offers = carriers
      .map((c) => {
        const p = this.price(
          tariffs.filter((t: Row) => t.carrierId === c.id),
          { kg, pallets, m3, stops, km, zoneId },
        );
        const e = ev.find((x: Row) => x.id === c.id);
        return {
          carrierId: c.id,
          name: c.name,
          price: p?.price ?? null,
          tariff: p?.tariff?.name ?? null,
          transitDays: p?.tariff?.transitDays ?? null,
          onTimePct: e?.onTimePct ?? null,
          score: e?.score ?? null,
        };
      })
      .sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12));
    return { shipment: { kg: r1(kg), pallets, m3: r2(m3), stops, km: r1(km), zoneId }, ownFleetEstimate: own, offers };
  }

  /** Subcontratação: as ordens passam a ser feitas por um transportador */
  async subcontract(ctx: CompanyContext, user: AuthUser, dto: SubcontractDto) {
    const [c] = await this.core.rows<Row>(sql`select id, name from carriers where company_id = ${ctx.companyId} and id = ${dto.carrierId}`);
    if (!c) throw notFound('Transportador');
    const os = await this.core.rows<Row>(sql`select id, status, trip_id from tms_orders where company_id = ${ctx.companyId} and id = any(${pgArr(dto.orderIds, 'uuid')})`);
    if (os.some((o) => !['PENDENTE', 'PLANEADA'].includes(o.status))) throw bad('Só se subcontratam ordens pendentes ou planeadas');
    let cost = dto.cost != null ? num(dto.cost) : null;
    if (cost == null) {
      const cmp = await this.compare(ctx.companyId, { orderIds: dto.orderIds.join(',') });
      cost = cmp.offers.find((o) => o.carrierId === dto.carrierId)?.price ?? 0;
    }
    const each = r2(cost / Math.max(1, os.length));
    await this.core.db.transaction(async (tx) => {
      for (const o of os) {
        await tx
          .update(tmsOrders)
          .set({ carrierId: dto.carrierId, carrierCost: String(each), trackingNumber: dto.trackingNumber ?? '', status: 'ATRIBUIDA', tripId: null })
          .where(eq(tmsOrders.id, o.id));
        if (o.trip_id) await this.core.recompute(ctx.companyId, o.trip_id, tx);
      }
    });
    await this.core.log(ctx, user, 'SUBCONTRACT', 'order', dto.carrierId, { orders: dto.orderIds.length, cost });
    return { ok: true, cost };
  }

  /** Ordens entregues a transportadores (seguimento) */
  async subcontracted(companyId: string) {
    return this.core.rows(sql`
      select o.id, o.number, o.status, o.date, o.dest_name "destName", o.dest_city "destCity", o.weight_kg::float "weightKg", o.carrier_cost::float "carrierCost",
        o.tracking_number "trackingNumber", c.name "carrierName", c.tracking_url "trackingUrl", o.delivered_at "deliveredAt"
      from tms_orders o join carriers c on c.id = o.carrier_id where o.company_id = ${companyId} and o.date >= ${addDays(todayIso(), -60)} order by o.date desc, o.number desc limit 500`);
  }

  // ───── cotações ─────
  async quotes(companyId: string) {
    return this.core.rows(
      sql`select q.*, c.name "chosenName" from tms_quotes q left join carriers c on c.id = q.chosen_carrier_id where q.company_id = ${companyId} order by q.number desc limit 200`,
    );
  }

  async createQuote(ctx: CompanyContext, user: AuthUser, dto: QuoteDto) {
    const q = await this.core.db.transaction(async (tx) => {
      let { weightKg, pallets, origin, destination } = dto;
      if (dto.orderIds?.length) {
        const os = await this.core.rows<Row>(sql`select * from tms_orders where company_id = ${ctx.companyId} and id = any(${pgArr(dto.orderIds, 'uuid')})`, tx);
        weightKg ??= String(r2(os.reduce((a, o) => a + num(o.weight_kg), 0)));
        pallets ??= os.reduce((a, o) => a + num(o.pallets), 0);
        origin ??= os[0]?.origin_city ?? '';
        destination ??= [...new Set(os.map((o) => o.dest_city))].join(', ').slice(0, 200);
      }
      const number = await this.core.nextNumber(tx, 'tms_quotes', ctx.companyId);
      const [r] = await tx
        .insert(tmsQuotes)
        .values({
          companyId: ctx.companyId,
          number,
          date: todayIso(),
          description: dto.description ?? '',
          orderIds: dto.orderIds ?? [],
          weightKg: weightKg ?? '0',
          pallets: pallets ?? 0,
          origin: origin ?? '',
          destination: destination ?? '',
          neededBy: dto.neededBy ?? null,
          createdBy: user.id,
        })
        .returning();
      return r;
    });
    await this.core.log(ctx, user, 'CREATE', 'quote', q.id, { number: q.number });
    return q;
  }

  async quoteResponses(ctx: CompanyContext, user: AuthUser, id: string, dto: ResponsesDto) {
    const [q] = await this.core.db
      .update(tmsQuotes)
      .set({ responses: dto.responses.map((r) => ({ ...r, receivedAt: new Date().toISOString() })) })
      .where(and(eq(tmsQuotes.companyId, ctx.companyId), eq(tmsQuotes.id, id), eq(tmsQuotes.status, 'ABERTO')))
      .returning();
    if (!q) throw bad('Pedido de cotação não encontrado ou fechado');
    return q;
  }

  async award(ctx: CompanyContext, user: AuthUser, id: string, dto: AwardDto) {
    const [q] = await this.core.rows<Row>(sql`select * from tms_quotes where company_id = ${ctx.companyId} and id = ${id}`);
    if (!q) throw notFound('Pedido de cotação');
    if (q.status !== 'ABERTO') throw bad('Pedido de cotação fechado');
    const r = (q.responses as Row[]).find((x) => x.carrierId === dto.carrierId);
    if (!r) throw bad('Esse transportador não respondeu');
    await this.core.db.update(tmsQuotes).set({ status: 'ADJUDICADO', chosenCarrierId: dto.carrierId }).where(eq(tmsQuotes.id, id));
    if (q.order_ids?.length) {
      const open = await this.core.rows<Row>(sql`select id from tms_orders where id = any(${pgArr(q.order_ids, 'uuid')}) and status in ('PENDENTE','PLANEADA')`);
      if (open.length) await this.subcontract(ctx, user, { orderIds: open.map((o) => o.id), carrierId: dto.carrierId, cost: String(r.price) });
    }
    await this.core.log(ctx, user, 'AWARD', 'quote', id, { carrierId: dto.carrierId, price: r.price });
    return { ok: true };
  }

  // ───── faturas de transportadores ─────
  async invoices(companyId: string) {
    return this.core.rows(sql`
      select i.id, i.carrier_id "carrierId", c.name "carrierName", i.reference, i.date, i.period_from "periodFrom", i.period_to "periodTo",
        i.amount::float amount, i.expected::float expected, (i.amount - i.expected)::float diff, i.status, jsonb_array_length(i.order_ids) orders,
        jsonb_array_length(i.trip_ids) trips, i.notes, i.paid_at "paidAt"
      from tms_carrier_invoices i join carriers c on c.id = i.carrier_id where i.company_id = ${companyId} order by i.date desc limit 300`);
  }

  /** Regista a fatura e calcula o esperado: ordens e viagens do transportador no período, ainda não faturadas */
  async createInvoice(ctx: CompanyContext, user: AuthUser, dto: InvoiceDto) {
    const from = dto.periodFrom ?? addDays(dto.date, -31);
    const to = dto.periodTo ?? dto.date;
    const billedO = sql`(select jsonb_array_elements_text(order_ids)::uuid from tms_carrier_invoices where company_id = ${ctx.companyId})`;
    const billedT = sql`(select jsonb_array_elements_text(trip_ids)::uuid from tms_carrier_invoices where company_id = ${ctx.companyId})`;
    const os = await this.core.rows<Row>(sql`select id, carrier_cost::float c from tms_orders where company_id = ${ctx.companyId} and carrier_id = ${dto.carrierId}
      and status in ('ENTREGUE','PARCIAL','RECUSADA','FALHADA') and date between ${from} and ${to} and id not in ${billedO}`);
    const ts = await this.core.rows<Row>(sql`select id, carrier_cost::float c from tms_trips where company_id = ${ctx.companyId} and carrier_id = ${dto.carrierId}
      and status = 'CONCLUIDA' and date between ${from} and ${to} and id not in ${billedT}`);
    const expected = r2([...os, ...ts].reduce((a, x) => a + x.c, 0));
    const s = await this.core.settings(ctx.companyId);
    const tol = Math.max(1, expected * 0.02);
    const [i] = await this.core.db
      .insert(tmsCarrierInvoices)
      .values({
        companyId: ctx.companyId,
        carrierId: dto.carrierId,
        reference: dto.reference,
        date: dto.date,
        periodFrom: from,
        periodTo: to,
        amount: dto.amount,
        expected: String(expected),
        status: Math.abs(num(dto.amount) - expected) <= tol ? 'CONFERIDA' : 'DIVERGENTE',
        orderIds: os.map((o) => o.id),
        tripIds: ts.map((t) => t.id),
        notes: dto.notes ?? '',
        createdBy: user.id,
      })
      .returning();
    void s;
    await this.core.log(ctx, user, 'CREATE', 'carrier-invoice', i.id, { reference: i.reference, amount: dto.amount, expected });
    return i;
  }

  async invoiceDetail(companyId: string, id: string) {
    const [i] = await this.core.rows<Row>(sql`select * from tms_carrier_invoices where company_id = ${companyId} and id = ${id}`);
    if (!i) throw notFound('Fatura');
    const orders = await this.core.rows(
      sql`select id, number, date, dest_name "destName", dest_city "destCity", weight_kg::float "weightKg", carrier_cost::float cost, status from tms_orders where id = any(${pgArr(i.order_ids, 'uuid')}) order by date, number`,
    );
    const trips = await this.core.rows(
      sql`select id, number, date, planned_km::float km, carrier_cost::float cost from tms_trips where id = any(${pgArr(i.trip_ids, 'uuid')}) order by date, number`,
    );
    return { ...i, orders, trips };
  }

  async setInvoiceStatus(ctx: CompanyContext, user: AuthUser, id: string, status: 'CONFERIDA' | 'LIQUIDADA' | 'DIVERGENTE') {
    const [i] = await this.core.db
      .update(tmsCarrierInvoices)
      .set({ status, ...(status === 'LIQUIDADA' ? { paidAt: todayIso() } : {}) })
      .where(and(eq(tmsCarrierInvoices.companyId, ctx.companyId), eq(tmsCarrierInvoices.id, id)))
      .returning();
    if (!i) throw notFound('Fatura');
    await this.core.log(ctx, user, status, 'carrier-invoice', id);
    return i;
  }

  /** Liquidação: por transportador, o conferido por pagar e o que falta faturar */
  async settlement(companyId: string) {
    return this.core.rows(sql`
      select c.id, c.name,
        coalesce((select sum(amount)::float from tms_carrier_invoices i where i.carrier_id = c.id and i.status = 'CONFERIDA'), 0) "toPay",
        coalesce((select sum(amount)::float from tms_carrier_invoices i where i.carrier_id = c.id and i.status = 'DIVERGENTE'), 0) disputed,
        coalesce((select sum(amount)::float from tms_carrier_invoices i where i.carrier_id = c.id and i.status = 'LIQUIDADA' and i.paid_at >= ${addDays(todayIso(), -365)}), 0) "paid12m",
        coalesce((select sum(o.carrier_cost)::float from tms_orders o where o.carrier_id = c.id and o.status in ('ENTREGUE','PARCIAL','RECUSADA','FALHADA')
          and o.id not in (select jsonb_array_elements_text(order_ids)::uuid from tms_carrier_invoices where company_id = ${companyId})), 0)
        + coalesce((select sum(t.carrier_cost)::float from tms_trips t where t.carrier_id = c.id and t.status = 'CONCLUIDA'
          and t.id not in (select jsonb_array_elements_text(trip_ids)::uuid from tms_carrier_invoices where company_id = ${companyId})), 0) "notInvoiced"
      from carriers c where c.company_id = ${companyId} and c.active order by c.name`);
  }

  /** Avaliação dos transportadores: pontualidade, falhas, danos, custo por kg e nota */
  async evaluation(companyId: string, from: string, to: string) {
    const rows = await this.core.rows<Row>(sql`
      select c.id, c.name, count(o.id)::int orders,
        count(o.id) filter (where o.status in ('ENTREGUE','PARCIAL'))::int delivered,
        count(o.id) filter (where o.status in ('FALHADA','RECUSADA'))::int failed,
        count(o.id) filter (where o.incident = 'DANO')::int damages,
        count(o.id) filter (where o.status in ('ENTREGUE','PARCIAL') and o.delivered_at::date <= o.date + coalesce((select min(t.transit_days) from tms_tariffs t where t.carrier_id = c.id), 1))::int "onTime",
        coalesce(sum(o.carrier_cost), 0)::float cost, coalesce(sum(o.weight_kg), 0)::float kg
      from carriers c left join tms_orders o on o.carrier_id = c.id and o.date between ${from} and ${to} and o.status in ('ENTREGUE','PARCIAL','FALHADA','RECUSADA')
      where c.company_id = ${companyId} group by c.id order by c.name`);
    return rows.map((r) => {
      const onTimePct = r.delivered ? r1((r.onTime / r.delivered) * 100) : null;
      const failPct = r.orders ? r1((r.failed / r.orders) * 100) : null;
      const damagePct = r.orders ? r1((r.damages / r.orders) * 100) : null;
      const score = r.orders ? Math.max(0, Math.round((onTimePct ?? 0) * 0.6 + (100 - (failPct ?? 0) * 5) * 0.25 + (100 - (damagePct ?? 0) * 10) * 0.15)) : null;
      return {
        ...r,
        onTimePct,
        failPct,
        damagePct,
        costPerKg: r.kg ? r2(r.cost / r.kg) : null,
        score,
        grade: score == null ? '—' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D',
      };
    });
  }
}

@Controller('tms/carriers')
export class TmsCarriersController {
  constructor(private readonly svc: TmsCarriersService) {}

  @Get('tariffs') tariffs(@Company() c: CompanyContext, @Query('carrierId') carrierId?: string, @Query('own') own?: string) {
    return this.svc.tariffs(c.companyId, carrierId, own);
  }
  @Post('tariffs') @Roles('MANAGER') createTariff(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TariffDto) {
    return this.svc.saveTariff(c, u, dto);
  }
  @Put('tariffs/:id') @Roles('MANAGER') updateTariff(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TariffDto) {
    return this.svc.saveTariff(c, u, dto, id);
  }
  @Delete('tariffs/:id') @Roles('MANAGER') deleteTariff(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteTariff(c, u, id);
  }
  @Get('compare') compare(@Company() c: CompanyContext, @Query() q: Record<string, string>) {
    return this.svc.compare(c.companyId, q);
  }
  @Post('subcontract') subcontract(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SubcontractDto) {
    return this.svc.subcontract(c, u, dto);
  }
  @Get('subcontracted') subcontracted(@Company() c: CompanyContext) {
    return this.svc.subcontracted(c.companyId);
  }
  @Get('quotes') quotes(@Company() c: CompanyContext) {
    return this.svc.quotes(c.companyId);
  }
  @Post('quotes') createQuote(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: QuoteDto) {
    return this.svc.createQuote(c, u, dto);
  }
  @Put('quotes/:id/responses') responses(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResponsesDto) {
    return this.svc.quoteResponses(c, u, id, dto);
  }
  @Post('quotes/:id/award') award(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AwardDto) {
    return this.svc.award(c, u, id, dto);
  }
  @Get('invoices') invoices(@Company() c: CompanyContext) {
    return this.svc.invoices(c.companyId);
  }
  @Get('invoices/:id') invoice(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.invoiceDetail(c.companyId, id);
  }
  @Post('invoices') createInvoice(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: InvoiceDto) {
    return this.svc.createInvoice(c, u, dto);
  }
  @Post('invoices/:id/check') check(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setInvoiceStatus(c, u, id, 'CONFERIDA');
  }
  @Post('invoices/:id/dispute') dispute(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setInvoiceStatus(c, u, id, 'DIVERGENTE');
  }
  @Post('invoices/:id/pay') @Roles('MANAGER') pay(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setInvoiceStatus(c, u, id, 'LIQUIDADA');
  }
  @Get('settlement') settlement(@Company() c: CompanyContext) {
    return this.svc.settlement(c.companyId);
  }
  @Get('evaluation') evaluation(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.evaluation(c.companyId, from || addDays(todayIso(), -90), to || todayIso());
  }
}
