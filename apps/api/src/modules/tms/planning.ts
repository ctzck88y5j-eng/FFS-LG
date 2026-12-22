import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsNumberString, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { km, orderByDistance, splitAddress } from '../../common/geo-pt';
import { todayIso } from '../../common/util';
import { type Tx } from '../../database/database.module';
import { tmsDriverLogs, tmsEvents, tmsTrips, tmsVehicleEvents } from '../../database/schema';
import { coordOf, iso, num, OPEN_ORDER, r1, r2, type Row, TmsCore, pgArr } from './core';

class TripDto {
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsUUID() driverId?: string | null;
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsString() @MaxLength(5) startTime?: string;
  @IsOptional() @IsNumberString() carrierCost?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) orderIds?: string[];
}
class OrdersDto {
  @IsArray() @IsUUID('all', { each: true }) orderIds: string[];
}
class MoveDto {
  @IsUUID() orderId: string;
  @IsOptional() @IsUUID() toTripId?: string | null;
}
class PlanDto {
  @IsDateString() date: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(60) maxStops?: number;
  @IsOptional() @IsBoolean() byZone?: boolean;
  @IsOptional() @IsBoolean() includeLate?: boolean;
  @IsOptional() @IsBoolean() dryRun?: boolean;
  /** Simulação: viaturas a usar (todas por omissão) e velocidade/paragem alternativas */
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) vehicleIds?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(20) extraVehicles?: number;
  @IsOptional() @IsInt() @Min(5) @Max(120) stopMinutes?: number;
}
class StartDto {
  @IsOptional() @IsInt() @Min(0) odometer?: number;
}
class FinishDto {
  @IsOptional() @IsInt() @Min(0) odometer?: number;
  @IsOptional() @IsNumberString() fuelL?: string;
  @IsOptional() @IsNumberString() fuelCost?: string;
  @IsOptional() @IsNumberString() tolls?: string;
  @IsOptional() @IsNumberString() otherCosts?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
class PositionDto {
  @IsNumber() lat: number;
  @IsNumber() lng: number;
  @IsOptional() @IsInt() speedKmh?: number;
}
class EventDto {
  @IsIn(['INCIDENCIA', 'ATRASO', 'DESVIO', 'AVARIA', 'PAUSA', 'NOTA']) kind: string;
  @IsOptional() @IsUUID() orderId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

const TRIP = sql.raw(`t.id, t.number, t.date, t.status, t.vehicle_id "vehicleId", t.driver_id "driverId", t.carrier_id "carrierId", t.warehouse_id "warehouseId",
  t.zone_id "zoneId", t.origin, t.origin_city "originCity", t.planned_start "plannedStart", t.planned_end "plannedEnd", t.started_at "startedAt", t.finished_at "finishedAt",
  t.planned_km::float "plannedKm", t.empty_km::float "emptyKm", t.start_odometer "startOdometer", t.end_odometer "endOdometer",
  t.weight_kg::float "weightKg", t.volume_m3::float "volumeM3", t.pallets, t.fuel_l::float "fuelL", t.fuel_cost::float "fuelCost", t.tolls::float tolls,
  t.other_costs::float "otherCosts", t.carrier_cost::float "carrierCost", t.co2_kg::float "co2Kg", t.delivery_route_id "deliveryRouteId",
  t.last_lat::float "lastLat", t.last_lng::float "lastLng", t.last_position_at "lastPositionAt", t.notes,
  v.plate, v.description "vehicleName", v.payload_kg::float "payloadKg", v.volume_m3::float "vehicleM3", coalesce(tv.pallets, 0) "vehiclePallets",
  dr.name "driverName", dr.phone "driverPhone", ca.name "carrierName", z.name "zoneName",
  (select count(*)::int from tms_orders o where o.trip_id = t.id) stops,
  (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL','RECUSADA','FALHADA')) done,
  (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status in ('FALHADA','RECUSADA')) failed,
  (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status = any('{PLANEADA,ATRIBUIDA,EXECUCAO}') and o.eta < now() - interval '30 minutes') late`);
const TFROM = sql`from tms_trips t left join vehicles v on v.id = t.vehicle_id left join tms_vehicles tv on tv.vehicle_id = t.vehicle_id
  left join tms_drivers dr on dr.id = t.driver_id left join carriers ca on ca.id = t.carrier_id left join tms_zones z on z.id = t.zone_id`;

@Injectable()
export class TmsPlanningService {
  constructor(private readonly core: TmsCore) {}

  async list(companyId: string, f: { date?: string; from?: string; to?: string; status?: string; vehicleId?: string; driverId?: string }) {
    const c = [sql`t.company_id = ${companyId}`];
    if (f.date) c.push(sql`t.date = ${f.date}`);
    if (f.from) c.push(sql`t.date >= ${f.from}`);
    if (f.to) c.push(sql`t.date <= ${f.to}`);
    if (f.status) c.push(sql`t.status = any(${pgArr(f.status.split(','), 'text')})`);
    if (f.vehicleId) c.push(sql`t.vehicle_id = ${f.vehicleId}`);
    if (f.driverId) c.push(sql`t.driver_id = ${f.driverId}`);
    const rows = await this.core.rows(sql`select ${TRIP} ${TFROM} where ${sql.join(c, sql` and `)} order by t.date desc, t.number desc limit 500`);
    return rows.map(loadOf);
  }

  async get(companyId: string, id: string) {
    const [t] = await this.core.rows(sql`select ${TRIP} ${TFROM} where t.company_id = ${companyId} and t.id = ${id}`);
    if (!t) throw notFound('Viagem');
    const stops = await this.core.rows(sql`
      select o.id, o.number, o.kind, o.status, o.seq, o.eta, o.leg_km::float "legKm", o.dest_name "destName", o.dest_address "destAddress", o.dest_postal_code "destPostalCode",
        o.dest_city "destCity", o.origin_name "originName", o.origin_city "originCity", o.window_start "windowStart", o.window_end "windowEnd", o.priority,
        o.weight_kg::float "weightKg", o.volume_m3::float "volumeM3", o.pallets, o.packages, o.reference, o.contact, o.phone, o.arrived_at "arrivedAt",
        o.delivered_at "deliveredAt", o.received_by "receivedBy", o.incident, o.incident_notes "incidentNotes", d.full_number "documentNumber"
      from tms_orders o left join documents d on d.id = o.document_id where o.trip_id = ${id} order by o.seq, o.number`);
    const events = await this.core.rows(
      sql`select id, at, kind, lat::float, lng::float, speed_kmh "speedKmh", notes, order_id "orderId" from tms_events where trip_id = ${id} order by at`,
    );
    const o = coordOf(t.originCity, '');
    const path = [
      ...(o ? [{ label: 'Partida', lat: o[0], lng: o[1] }] : []),
      ...stops.map((s) => {
        const c = s.kind === 'RECOLHA' ? coordOf(s.originCity, '') : coordOf(s.destCity, s.destPostalCode);
        return c ? { label: `${s.seq}. ${s.kind === 'RECOLHA' ? s.originName : s.destName}`, lat: c[0], lng: c[1], status: s.status } : null;
      }),
    ].filter(Boolean);
    return { ...loadOf(t), stops, events, path };
  }

  private async raw(companyId: string, id: string, tx: Tx = this.core.db) {
    const [t] = await this.core.rows<Row>(sql`select * from tms_trips where company_id = ${companyId} and id = ${id}`, tx);
    if (!t) throw notFound('Viagem');
    return t;
  }

  private async originOf(companyId: string, warehouseId: string | null | undefined, tx: Tx) {
    const [w] = warehouseId
      ? await this.core.rows<Row>(sql`select id, address from warehouses where id = ${warehouseId}`, tx)
      : await this.core.rows<Row>(sql`select id, address from warehouses where company_id = ${companyId} order by is_default desc limit 1`, tx);
    const [co] = await this.core.rows<Row>(sql`select address, postal_code, city from companies where id = ${companyId}`, tx);
    const a = w?.address ? splitAddress(w.address) : { postalCode: '', city: '' };
    return a.city
      ? { warehouseId: w.id, origin: w.address, originPostalCode: a.postalCode, originCity: a.city }
      : {
          warehouseId: w?.id ?? null,
          origin: [co?.address, co?.postal_code, co?.city].filter(Boolean).join(', '),
          originPostalCode: co?.postal_code ?? '',
          originCity: co?.city ?? '',
        };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: TripDto, tx?: Tx) {
    const run = async (t: Tx) => {
      const s = await this.core.settings(ctx.companyId, t);
      const date = dto.date ?? todayIso();
      const number = await this.core.nextNumber(t, 'tms_trips', ctx.companyId);
      const o = await this.originOf(ctx.companyId, dto.warehouseId, t);
      const [trip] = await t
        .insert(tmsTrips)
        .values({
          companyId: ctx.companyId,
          number,
          date,
          vehicleId: dto.vehicleId ?? null,
          driverId: dto.driverId ?? null,
          carrierId: dto.carrierId ?? null,
          carrierCost: dto.carrierCost ?? '0',
          ...o,
          plannedStart: new Date(`${date}T${dto.startTime || s.rules.departureTime}:00`),
          status: dto.vehicleId || dto.carrierId ? 'ATRIBUIDA' : 'PLANEADA',
          notes: dto.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      if (dto.orderIds?.length) await this.attach(ctx.companyId, trip.id, dto.orderIds, t);
      if (!trip.driverId && trip.vehicleId && s.automations.autoAssignDriver) await this.autoDriver(ctx.companyId, trip.id, t);
      await this.core.recompute(ctx.companyId, trip.id, t);
      return trip;
    };
    const trip = tx ? await run(tx) : await this.core.db.transaction(run);
    await this.core.log(ctx, user, 'CREATE', 'trip', trip.id, { number: trip.number });
    return tx ? trip : this.get(ctx.companyId, trip.id);
  }

  /** Motorista habitual da viatura, ou o primeiro disponível sem viagem nesse dia */
  private async autoDriver(companyId: string, tripId: string, tx: Tx) {
    const [t] = await this.core.rows<Row>(sql`select vehicle_id, date from tms_trips where id = ${tripId}`, tx);
    const [d] = await this.core.rows<Row>(
      sql`select d.id from tms_drivers d where d.company_id = ${companyId} and d.active and d.status in ('DISPONIVEL','ROTA')
          and not exists (select 1 from tms_trips x where x.driver_id = d.id and x.date = ${iso(t.date)} and x.status <> 'ANULADA' and x.id <> ${tripId})
          order by (d.vehicle_id = ${t.vehicle_id}) desc nulls last, d.code limit 1`,
      tx,
    );
    if (d) await tx.execute(sql`update tms_trips set driver_id = ${d.id} where id = ${tripId}`);
  }

  private async attach(companyId: string, tripId: string, orderIds: string[], tx: Tx) {
    const [{ n }] = await this.core.rows<Row>(sql`select coalesce(max(seq), 0)::int n from tms_orders where trip_id = ${tripId}`, tx);
    const rows = await this.core.rows<Row>(
      sql`select id, status, trip_id from tms_orders where company_id = ${companyId} and id = any(${pgArr(orderIds, 'uuid')}) order by array_position(${pgArr(orderIds, 'uuid')}, id)`,
      tx,
    );
    let seq = n;
    for (const o of rows) {
      if (!['PENDENTE', 'PLANEADA', 'ATRIBUIDA'].includes(o.status)) throw bad('Só se planeiam ordens pendentes');
      const old = o.trip_id;
      await tx.execute(sql`update tms_orders set trip_id = ${tripId}, seq = ${++seq}, status = 'PLANEADA' where id = ${o.id}`);
      if (old && old !== tripId) await this.core.recompute(companyId, old, tx);
    }
    await this.syncStatus(tripId, tx);
  }

  /** Estado das ordens acompanha a viagem */
  private async syncStatus(tripId: string, tx: Tx) {
    await tx.execute(sql`update tms_orders o set status = case t.status when 'EXECUCAO' then 'EXECUCAO' when 'PLANEADA' then 'PLANEADA' else 'ATRIBUIDA' end
      from tms_trips t where t.id = ${tripId} and o.trip_id = t.id and o.status in ('PLANEADA','ATRIBUIDA','EXECUCAO') and t.status not in ('CONCLUIDA','ANULADA')`);
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: TripDto) {
    const t = await this.raw(ctx.companyId, id);
    if (['CONCLUIDA', 'ANULADA'].includes(t.status)) throw bad('Viagem fechada');
    await this.core.db.transaction(async (tx) => {
      const s = await this.core.settings(ctx.companyId, tx);
      const set: Record<string, unknown> = {};
      if (dto.vehicleId !== undefined) set.vehicleId = dto.vehicleId;
      if (dto.driverId !== undefined) set.driverId = dto.driverId;
      if (dto.carrierId !== undefined) set.carrierId = dto.carrierId;
      if (dto.carrierCost !== undefined) set.carrierCost = dto.carrierCost;
      if (dto.notes !== undefined) set.notes = dto.notes;
      if (dto.date) set.date = dto.date;
      if (dto.date || dto.startTime) set.plannedStart = new Date(`${dto.date ?? iso(t.date)}T${dto.startTime || s.rules.departureTime}:00`);
      if (dto.warehouseId) Object.assign(set, await this.originOf(ctx.companyId, dto.warehouseId, tx));
      const vehicle = dto.vehicleId !== undefined ? dto.vehicleId : t.vehicle_id;
      const carrier = dto.carrierId !== undefined ? dto.carrierId : t.carrier_id;
      if (t.status === 'PLANEADA' && (vehicle || carrier)) set.status = 'ATRIBUIDA';
      if (t.status === 'ATRIBUIDA' && !vehicle && !carrier) set.status = 'PLANEADA';
      if (Object.keys(set).length) await tx.update(tmsTrips).set(set).where(eq(tmsTrips.id, id));
      if (dto.vehicleId && dto.driverId === undefined && !t.driver_id && s.automations.autoAssignDriver) await this.autoDriver(ctx.companyId, id, tx);
      if (dto.orderIds) await this.attach(ctx.companyId, id, dto.orderIds, tx);
      await this.syncStatus(id, tx);
      await this.core.recompute(ctx.companyId, id, tx);
    });
    await this.core.log(ctx, user, 'UPDATE', 'trip', id, dto as any);
    return this.get(ctx.companyId, id);
  }

  async addOrders(ctx: CompanyContext, user: AuthUser, id: string, dto: OrdersDto) {
    const t = await this.raw(ctx.companyId, id);
    if (!['PLANEADA', 'ATRIBUIDA', 'CARREGADA', 'EXECUCAO'].includes(t.status)) throw bad('Viagem fechada');
    await this.core.db.transaction(async (tx) => {
      await this.attach(ctx.companyId, id, dto.orderIds, tx);
      await this.core.recompute(ctx.companyId, id, tx);
    });
    return this.get(ctx.companyId, id);
  }

  /** Replaneamento: tira uma ordem da viagem (volta a pendente) ou passa-a para outra viagem */
  async move(ctx: CompanyContext, user: AuthUser, dto: MoveDto) {
    const [o] = await this.core.rows<Row>(sql`select * from tms_orders where company_id = ${ctx.companyId} and id = ${dto.orderId}`);
    if (!o) throw notFound('Ordem');
    if (!OPEN_ORDER.includes(o.status)) throw bad('Ordem já fechada');
    await this.core.db.transaction(async (tx) => {
      if (dto.toTripId) {
        await this.raw(ctx.companyId, dto.toTripId, tx);
        await this.attach(ctx.companyId, dto.toTripId, [o.id], tx);
        await this.core.recompute(ctx.companyId, dto.toTripId, tx);
      } else {
        await tx.execute(sql`update tms_orders set trip_id = null, seq = 0, eta = null, status = 'PENDENTE' where id = ${o.id}`);
      }
      if (o.trip_id) await this.core.recompute(ctx.companyId, o.trip_id, tx);
    });
    await this.core.log(ctx, user, 'REPLAN', 'order', o.id, { from: o.trip_id, to: dto.toTripId ?? null });
    return { ok: true };
  }

  async reorder(ctx: CompanyContext, id: string, dto: OrdersDto) {
    await this.raw(ctx.companyId, id);
    await this.core.db.transaction(async (tx) => {
      for (const [i, oid] of dto.orderIds.entries()) await tx.execute(sql`update tms_orders set seq = ${i + 1} where id = ${oid} and trip_id = ${id}`);
      await this.core.recompute(ctx.companyId, id, tx);
    });
    return this.get(ctx.companyId, id);
  }

  /** Otimização da rota: prioridades e janelas cedo primeiro, depois o percurso mais curto (vizinho mais próximo + 2-opt) */
  async optimize(ctx: CompanyContext, id: string) {
    const t = await this.raw(ctx.companyId, id);
    await this.core.db.transaction(async (tx) => {
      await this.optimizeTx(ctx.companyId, t, tx);
      await this.core.recompute(ctx.companyId, id, tx);
    });
    return this.get(ctx.companyId, id);
  }

  private async optimizeTx(companyId: string, t: Row, tx: Tx) {
    const orders = await this.core.rows<Row>(
      sql`select id, kind, priority, window_end, dest_city, dest_postal_code, origin_city, origin_postal_code from tms_orders where trip_id = ${t.id} and status = any(${pgArr(OPEN_ORDER, 'text')})`,
      tx,
    );
    const pts = orders.map((o): Row & { city: string; postalCode: string } => ({
      ...o,
      city: o.kind === 'RECOLHA' ? o.origin_city : o.dest_city,
      postalCode: o.kind === 'RECOLHA' ? o.origin_postal_code : o.dest_postal_code,
    }));
    // urgentes e janelas que fecham até às 12h primeiro
    const early = pts.filter((p) => p.priority === 1 || (p.window_end && p.window_end <= '12:00'));
    const rest = pts.filter((p) => !early.includes(p));
    const origin = { city: t.origin_city, postalCode: t.origin_postal_code };
    const a = orderByDistance(early, origin, false);
    const last = a.length ? { city: a[a.length - 1].city, postalCode: a[a.length - 1].postalCode } : origin;
    const b = orderByDistance(rest, last, true);
    const ordered = [...a, ...b];
    // recolhas no fim (a carga sai primeiro)
    const final = [...ordered.filter((p) => p.kind !== 'RECOLHA'), ...ordered.filter((p) => p.kind === 'RECOLHA')];
    const [{ n }] = await this.core.rows<Row>(sql`select count(*)::int n from tms_orders where trip_id = ${t.id} and status <> all(${pgArr(OPEN_ORDER, 'text')})`, tx);
    for (const [i, p] of final.entries()) await tx.execute(sql`update tms_orders set seq = ${n + i + 1} where id = ${p.id}`);
  }

  /**
   * Planeamento automático do dia: agrupa as ordens pendentes por zona (ou região), distribui pelas viaturas
   * disponíveis respeitando peso, volume, paletes e n.º de paragens, e otimiza cada rota. dryRun = simulação.
   */
  async plan(ctx: CompanyContext, user: AuthUser, dto: PlanDto) {
    const s = await this.core.settings(ctx.companyId);
    const maxStops = dto.maxStops ?? s.rules.maxStopsPerTrip;
    const orders = await this.core.rows<Row>(sql`
      select o.id, o.number, o.kind, o.priority, o.weight_kg::float w, o.volume_m3::float v, o.pallets p, o.zone_id, z.code zone,
        o.dest_city, o.dest_postal_code, o.origin_city, o.origin_postal_code, o.window_start, o.window_end
      from tms_orders o left join tms_zones z on z.id = o.zone_id
      where o.company_id = ${ctx.companyId} and o.status = 'PENDENTE' and o.trip_id is null and o.carrier_id is null
        and ${dto.includeLate === false ? sql`o.date = ${dto.date}` : sql`o.date <= ${dto.date}`}
      order by o.priority, o.date, o.number`);
    let vehicles = await this.core.rows<Row>(sql`
      select v.id, v.plate, v.payload_kg::float kg, v.volume_m3::float m3, coalesce(tv.pallets, 0) pal, coalesce(tv.cost_per_km, 0)::float cpk,
        coalesce(tv.consumption, 0)::float cons, coalesce(tv.fuel, 'GASOLEO') fuel
      from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id
      where v.company_id = ${ctx.companyId} and v.active and coalesce(tv.status, 'DISPONIVEL') in ('ATIVA','DISPONIVEL','EM_UTILIZACAO')
        and not exists (select 1 from tms_trips t where t.vehicle_id = v.id and t.date = ${dto.date} and t.status <> 'ANULADA')
      order by v.payload_kg desc`);
    if (dto.vehicleIds?.length) vehicles = vehicles.filter((v) => dto.vehicleIds!.includes(v.id));
    const avg = vehicles.length ? vehicles[0] : { kg: 1200, m3: 10, pal: 6, cpk: 0.35, cons: 9, fuel: 'GASOLEO' };
    for (let i = 0; i < (dto.extraVehicles ?? 0); i++) vehicles.push({ ...avg, id: null, plate: `Extra ${i + 1}` });
    // grupos: zona ou região (1.º algarismo do código postal)
    const groups = new Map<string, Row[]>();
    for (const o of orders) {
      const pc = o.kind === 'RECOLHA' ? o.origin_postal_code : o.dest_postal_code;
      const k = dto.byZone !== false && o.zone ? `Z:${o.zone}` : `R:${String(pc ?? '').slice(0, 2) || '?'}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(o);
    }
    type Load = { vehicle: Row | null; orders: Row[]; w: number; v: number; p: number; zone: string };
    const loads: Load[] = [];
    const unplanned: Row[] = [];
    const free = [...vehicles];
    const fits = (l: Load, o: Row) =>
      l.orders.length < maxStops &&
      (!l.vehicle?.kg || l.w + o.w <= l.vehicle.kg) &&
      (!l.vehicle?.m3 || l.v + o.v <= l.vehicle.m3) &&
      (!l.vehicle?.pal || l.p + o.p <= l.vehicle.pal);
    for (const [zone, list] of [...groups.entries()].sort((a, b) => b[1].reduce((s, o) => s + o.w, 0) - a[1].reduce((s, o) => s + o.w, 0))) {
      for (const o of list) {
        let l = loads.find((x) => x.zone === zone && fits(x, o)) ?? loads.find((x) => x.zone.slice(0, 3) === zone.slice(0, 3) && fits(x, o));
        if (!l) {
          const vi = free.findIndex((v) => (!v.kg || o.w <= v.kg) && (!v.pal || o.p <= v.pal));
          if (vi < 0) {
            unplanned.push(o);
            continue;
          }
          l = { vehicle: free.splice(vi, 1)[0], orders: [], w: 0, v: 0, p: 0, zone };
          loads.push(l);
        }
        l.orders.push(o);
        l.w += o.w;
        l.v += o.v;
        l.p += o.p;
      }
    }
    // estimativa de km/tempo/custo por rota
    const preview = loads.map((l) => {
      const pts = orderByDistance(
        l.orders.map((o) => ({ ...o, city: o.kind === 'RECOLHA' ? o.origin_city : o.dest_city, postalCode: o.kind === 'RECOLHA' ? o.origin_postal_code : o.dest_postal_code })),
        { city: '', postalCode: '' },
        true,
      );
      let dist = 0;
      let at: [number, number] | null = null;
      for (const p of pts) {
        const c = coordOf(p.city, p.postalCode);
        if (at && c) dist += km(at, c) * s.rules.roadFactor;
        at = c ?? at;
      }
      dist += 40; // ida e volta ao armazém (estimativa)
      const minutes = (dist / s.rules.avgSpeedKmh) * 60 + l.orders.length * (dto.stopMinutes ?? s.rules.stopMinutes);
      const e = this.core.energy(s, l.vehicle?.fuel ?? 'GASOLEO');
      const fuel = (dist * num(l.vehicle?.cons || 9)) / 100;
      return {
        vehicleId: l.vehicle?.id ?? null,
        plate: l.vehicle?.plate ?? '—',
        zone: l.zone.slice(2),
        stops: l.orders.length,
        weightKg: r1(l.w),
        loadPct: l.vehicle?.kg ? r1((l.w / l.vehicle.kg) * 100) : null,
        pallets: l.p,
        km: r1(dist),
        minutes: Math.round(minutes),
        overtime: minutes > s.rules.maxDutyDayMin,
        cost: r2(dist * (num(l.vehicle?.cpk) || s.costs.maintenancePerKm) + fuel * e.price + (minutes / 60) * s.costs.driverCostPerHour + s.costs.vehicleFixedPerDay),
        co2Kg: r1(fuel * e.co2),
        orderIds: l.orders.map((o) => o.id),
      };
    });
    const summary = {
      orders: orders.length,
      planned: orders.length - unplanned.length,
      unplanned: unplanned.map((o) => ({ id: o.id, number: o.number, weightKg: o.w, city: o.dest_city })),
      trips: preview.length,
      km: r1(preview.reduce((a, p) => a + p.km, 0)),
      cost: r2(preview.reduce((a, p) => a + p.cost, 0)),
      co2Kg: r1(preview.reduce((a, p) => a + p.co2Kg, 0)),
      vehiclesFree: vehicles.length,
    };
    if (dto.dryRun) return { ...summary, routes: preview };
    const created: number[] = [];
    await this.core.db.transaction(async (tx) => {
      for (const p of preview) {
        if (!p.vehicleId) continue;
        const trip = (await this.create(ctx, user, { date: dto.date, vehicleId: p.vehicleId, warehouseId: dto.warehouseId, orderIds: p.orderIds }, tx)) as Row;
        const z = await this.core.rows<Row>(sql`select id from tms_zones where company_id = ${ctx.companyId} and code = ${p.zone}`, tx);
        if (z[0]) await tx.execute(sql`update tms_trips set zone_id = ${z[0].id} where id = ${trip.id}`);
        const [full] = await this.core.rows<Row>(sql`select * from tms_trips where id = ${trip.id}`, tx);
        await this.optimizeTx(ctx.companyId, full, tx);
        await this.core.recompute(ctx.companyId, trip.id, tx);
        created.push(trip.number);
      }
    });
    await this.core.log(ctx, user, 'PLAN', 'trip', ctx.companyId, { date: dto.date, trips: created.length });
    return { ...summary, routes: preview, created };
  }

  /** Consolidação: ordens pendentes por destino (mesma morada e dia) e por zona */
  async consolidation(companyId: string) {
    const byDest = await this.core.rows(sql`
      select o.date, o.dest_name "destName", o.dest_city "destCity", count(*)::int orders, sum(o.weight_kg)::float "weightKg", sum(o.pallets)::int pallets,
        array_agg(o.id) ids, array_agg(o.number order by o.number) numbers
      from tms_orders o where o.company_id = ${companyId} and o.status = 'PENDENTE'
      group by o.date, o.dest_name, o.dest_city, lower(o.dest_address) having count(*) > 1 order by o.date, count(*) desc`);
    const byZone = await this.core.rows(sql`
      select coalesce(z.name, 'Sem zona') zone, z.id "zoneId", count(*)::int orders, sum(o.weight_kg)::float "weightKg", sum(o.volume_m3)::float "volumeM3",
        sum(o.pallets)::int pallets, min(o.date) "firstDate", count(distinct o.dest_city)::int cities
      from tms_orders o left join tms_zones z on z.id = o.zone_id
      where o.company_id = ${companyId} and o.status = 'PENDENTE' group by 1, 2 order by sum(o.weight_kg) desc`);
    return { byDest, byZone };
  }

  /** Conferência de carga: peso, volume e paletes contra a viatura; sequência de carregamento (última entrega entra primeiro) */
  async loadCheck(companyId: string, id: string) {
    const t = await this.get(companyId, id);
    const issues: string[] = [];
    if (t.payloadKg && t.weightKg > t.payloadKg) issues.push(`Peso ${t.weightKg} kg acima da carga útil (${t.payloadKg} kg)`);
    if (t.vehicleM3 && t.volumeM3 > t.vehicleM3) issues.push(`Volume ${t.volumeM3} m³ acima da caixa (${t.vehicleM3} m³)`);
    if (t.vehiclePallets && t.pallets > t.vehiclePallets) issues.push(`${t.pallets} paletes para ${t.vehiclePallets} lugares`);
    if (!t.vehicleId && !t.carrierId) issues.push('Sem viatura nem transportador');
    if (t.vehicleId && !t.driverId) issues.push('Sem motorista');
    const sequence = [...t.stops].filter((s: Row) => s.kind !== 'RECOLHA').reverse();
    // eixo: paletes mais pesadas à frente (aproximação)
    return {
      ...t,
      issues,
      ok: !issues.length,
      loadingSequence: sequence.map((s: Row, i: number) => ({ order: i + 1, stop: s.seq, number: s.number, destName: s.destName, pallets: s.pallets, weightKg: s.weightKg })),
    };
  }

  async setLoaded(ctx: CompanyContext, user: AuthUser, id: string) {
    const c = await this.loadCheck(ctx.companyId, id);
    if (!['PLANEADA', 'ATRIBUIDA'].includes(c.status)) throw bad('A viagem não está por carregar');
    if (c.issues.some((i: string) => i.startsWith('Peso'))) throw bad(c.issues.join(' · '));
    await this.core.db.update(tmsTrips).set({ status: 'CARREGADA' }).where(eq(tmsTrips.id, id));
    await this.core.log(ctx, user, 'LOAD', 'trip', id);
    return this.get(ctx.companyId, id);
  }

  async start(ctx: CompanyContext, user: AuthUser, id: string, dto: StartDto) {
    const t = await this.raw(ctx.companyId, id);
    if (!['PLANEADA', 'ATRIBUIDA', 'CARREGADA'].includes(t.status)) throw bad('A viagem já saiu ou está fechada');
    if (!t.vehicle_id && !t.carrier_id) throw bad('Atribua uma viatura ou um transportador');
    await this.core.db.transaction(async (tx) => {
      const [v] = t.vehicle_id ? await this.core.rows<Row>(sql`select odometer from tms_vehicles where vehicle_id = ${t.vehicle_id}`, tx) : [];
      await tx
        .update(tmsTrips)
        .set({ status: 'EXECUCAO', startedAt: new Date(), startOdometer: dto.odometer ?? v?.odometer ?? null })
        .where(eq(tmsTrips.id, id));
      await this.syncStatus(id, tx);
      if (t.vehicle_id) await tx.execute(sql`update tms_vehicles set status = 'EM_UTILIZACAO' where vehicle_id = ${t.vehicle_id}`);
      if (t.driver_id) await tx.execute(sql`update tms_drivers set status = 'ROTA' where id = ${t.driver_id}`);
      await tx.insert(tmsEvents).values({ companyId: ctx.companyId, tripId: id, kind: 'PARTIDA', notes: dto.odometer ? `${dto.odometer} km` : '' });
      // ETA a partir da hora real de saída
      await tx.execute(sql`update tms_trips set planned_start = now() where id = ${id}`);
      await this.core.recompute(ctx.companyId, id, tx);
      const orders = await this.core.rows<Row>(sql`select id from tms_orders where trip_id = ${id}`, tx);
      for (const o of orders) await this.core.syncDocument(o.id, tx);
    });
    await this.core.log(ctx, user, 'START', 'trip', id);
    return this.get(ctx.companyId, id);
  }

  async finish(ctx: CompanyContext, user: AuthUser, id: string, dto: FinishDto) {
    const t = await this.raw(ctx.companyId, id);
    if (t.status !== 'EXECUCAO') throw bad('A viagem não está em curso');
    const s = await this.core.settings(ctx.companyId);
    await this.core.db.transaction(async (tx) => {
      const [v] = t.vehicle_id ? await this.core.rows<Row>(sql`select fuel, consumption::float c from tms_vehicles where vehicle_id = ${t.vehicle_id}`, tx) : [];
      const kmReal = dto.odometer && t.start_odometer ? dto.odometer - t.start_odometer : num(t.planned_km);
      const fuelL = dto.fuelL != null ? num(dto.fuelL) : (kmReal * num(v?.c)) / 100;
      const e = this.core.energy(s, v?.fuel ?? 'GASOLEO');
      await tx
        .update(tmsTrips)
        .set({
          status: 'CONCLUIDA',
          finishedAt: new Date(),
          endOdometer: dto.odometer ?? (t.start_odometer ? Math.round(t.start_odometer + num(t.planned_km)) : null),
          fuelL: String(r2(fuelL)),
          fuelCost: dto.fuelCost ?? String(r2(fuelL * e.price)),
          tolls: dto.tolls ?? String(r2(kmReal * s.costs.tollsPerKm)),
          otherCosts: dto.otherCosts ?? '0',
          co2Kg: String(r2(fuelL * e.co2)),
          notes: dto.notes ?? t.notes,
        })
        .where(eq(tmsTrips.id, id));
      // ordens ainda abertas voltam a pendentes
      await tx.execute(sql`update tms_orders set status = 'PENDENTE', trip_id = null, seq = 0, eta = null where trip_id = ${id} and status = any(${pgArr(OPEN_ORDER, 'text')})`);
      if (t.vehicle_id) {
        await tx.execute(
          sql`update tms_vehicles set status = case when status = 'EM_UTILIZACAO' then 'DISPONIVEL' else status end, odometer = greatest(odometer, ${dto.odometer ?? 0}) where vehicle_id = ${t.vehicle_id}`,
        );
        if (dto.fuelL && num(dto.fuelL) > 0)
          await tx.insert(tmsVehicleEvents).values({
            companyId: ctx.companyId,
            vehicleId: t.vehicle_id,
            date: todayIso(),
            kind: 'ABASTECIMENTO',
            odometer: dto.odometer ?? null,
            liters: dto.fuelL,
            amount: dto.fuelCost ?? String(r2(fuelL * e.price)),
            description: `Viagem ${t.number}`,
            tripId: id,
            createdBy: user.id,
          });
      }
      if (t.driver_id) {
        await tx.execute(sql`update tms_drivers set status = 'DISPONIVEL' where id = ${t.driver_id} and status = 'ROTA'`);
        if (t.started_at)
          await tx
            .insert(tmsDriverLogs)
            .values({ companyId: ctx.companyId, driverId: t.driver_id, kind: 'CONDUCAO', startAt: new Date(t.started_at), endAt: new Date(), tripId: id });
      }
      await tx.insert(tmsEvents).values({ companyId: ctx.companyId, tripId: id, kind: 'CHEGADA', notes: dto.odometer ? `${dto.odometer} km` : '' });
    });
    await this.core.log(ctx, user, 'FINISH', 'trip', id);
    return this.get(ctx.companyId, id);
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    const t = await this.raw(ctx.companyId, id);
    if (['CONCLUIDA', 'EXECUCAO'].includes(t.status)) throw bad('A viagem já saiu');
    await this.core.db.transaction(async (tx) => {
      await tx.execute(sql`update tms_orders set status = 'PENDENTE', trip_id = null, seq = 0, eta = null where trip_id = ${id} and status = any(${pgArr(OPEN_ORDER, 'text')})`);
      await tx.update(tmsTrips).set({ status: 'ANULADA' }).where(eq(tmsTrips.id, id));
    });
    await this.core.log(ctx, user, 'CANCEL', 'trip', id);
    return { ok: true };
  }

  /** Posição GPS (telemóvel do motorista): histórico, geofence na próxima paragem e desvios */
  async position(ctx: CompanyContext, id: string, dto: PositionDto) {
    const t = await this.raw(ctx.companyId, id);
    if (t.status !== 'EXECUCAO') throw bad('A viagem não está em curso');
    const s = await this.core.settings(ctx.companyId);
    const me: [number, number] = [dto.lat, dto.lng];
    const events: string[] = [];
    await this.core.db.transaction(async (tx) => {
      await tx.insert(tmsEvents).values({ companyId: ctx.companyId, tripId: id, kind: 'POSICAO', lat: String(dto.lat), lng: String(dto.lng), speedKmh: dto.speedKmh ?? null });
      await tx.execute(sql`update tms_trips set last_lat = ${dto.lat}, last_lng = ${dto.lng}, last_position_at = now() where id = ${id}`);
      const [next] = await this.core.rows<Row>(
        sql`select id, number, kind, dest_city, dest_postal_code, origin_city, origin_postal_code, arrived_at from tms_orders where trip_id = ${id} and status = any(${pgArr(OPEN_ORDER, 'text')}) order by seq limit 1`,
        tx,
      );
      if (next) {
        const c = next.kind === 'RECOLHA' ? coordOf(next.origin_city, next.origin_postal_code) : coordOf(next.dest_city, next.dest_postal_code);
        if (c) {
          const d = km(me, c) * 1000;
          // as coordenadas das moradas são aproximadas (localidade): margem mínima de 2 km
          if (!next.arrived_at && d <= Math.max(s.rules.geofenceRadiusM, 2000)) {
            await tx.execute(sql`update tms_orders set arrived_at = now() where id = ${next.id}`);
            await tx.insert(tmsEvents).values({
              companyId: ctx.companyId,
              tripId: id,
              orderId: next.id,
              kind: 'GEOFENCE_IN',
              lat: String(dto.lat),
              lng: String(dto.lng),
              notes: `Chegada à ordem ${next.number}`,
            });
            events.push('GEOFENCE_IN');
          }
          // desvio: mais longe da próxima paragem do que na posição anterior em 3 leituras seguidas
          const last = await this.core.rows<Row>(sql`select lat::float, lng::float from tms_events where trip_id = ${id} and kind = 'POSICAO' order by at desc limit 4`, tx);
          if (last.length === 4) {
            const ds = last.map((p) => km([p.lat, p.lng], c));
            if (ds[0] > ds[1] + 0.5 && ds[1] > ds[2] + 0.5 && ds[2] > ds[3] + 0.5) {
              await tx
                .insert(tmsEvents)
                .values({ companyId: ctx.companyId, tripId: id, kind: 'DESVIO', lat: String(dto.lat), lng: String(dto.lng), notes: `A afastar-se da paragem ${next.number}` });
              events.push('DESVIO');
            }
          }
        }
      }
    });
    return { ok: true, events };
  }

  async addEvent(ctx: CompanyContext, user: AuthUser, id: string, dto: EventDto) {
    await this.raw(ctx.companyId, id);
    await this.core.db.insert(tmsEvents).values({ companyId: ctx.companyId, tripId: id, orderId: dto.orderId ?? null, kind: dto.kind, notes: dto.notes ?? '' });
    await this.core.log(ctx, user, 'EVENT', 'trip', id, dto as any);
    return { ok: true };
  }

  /** Tracking: viagens em curso com posição, progresso, ETA da próxima paragem e atrasos */
  async live(companyId: string) {
    const s = await this.core.settings(companyId);
    const trips = await this.core.rows<Row>(
      sql`select ${TRIP} ${TFROM} where t.company_id = ${companyId} and (t.status = 'EXECUCAO' or (t.date = ${todayIso()} and t.status <> 'ANULADA')) order by t.status = 'EXECUCAO' desc, t.number`,
    );
    const out = [];
    for (const t of trips) {
      const [next] = await this.core.rows<Row>(
        sql`select number, dest_name "destName", dest_city "destCity", eta, window_end "windowEnd" from tms_orders where trip_id = ${t.id} and status = any(${pgArr(OPEN_ORDER, 'text')}) order by seq limit 1`,
      );
      const delayMin = next?.eta ? Math.round((Date.now() - new Date(next.eta).getTime()) / 60000) : 0;
      out.push({
        ...loadOf(t),
        next: next ?? null,
        delayMin: delayMin > 0 ? delayMin : 0,
        late: delayMin > s.rules.delayAlertMin,
        progressPct: t.stops ? Math.round((t.done / t.stops) * 100) : 0,
      });
    }
    return out;
  }

  /** Alertas de desvios e atrasos (eventos e ETAs ultrapassadas) */
  async deviations(companyId: string, from?: string, to?: string) {
    const s = await this.core.settings(companyId);
    const ev = await this.core.rows(sql`
      select e.id, e.at, e.kind, e.notes, e.lat::float, e.lng::float, t.number "tripNumber", t.id "tripId", v.plate, o.number "orderNumber"
      from tms_events e join tms_trips t on t.id = e.trip_id left join vehicles v on v.id = t.vehicle_id left join tms_orders o on o.id = e.order_id
      where e.company_id = ${companyId} and e.kind in ('DESVIO','ATRASO','INCIDENCIA','AVARIA','FALHA')
        and e.at::date between ${from ?? todayIso()}::date - 30 and ${to ?? todayIso()} order by e.at desc limit 300`);
    const late = await this.core.rows(sql`
      select o.id, o.number, o.dest_name "destName", o.dest_city "destCity", o.eta, o.window_end "windowEnd", t.number "tripNumber", t.id "tripId", v.plate,
        round(extract(epoch from (now() - o.eta)) / 60)::int "delayMin"
      from tms_orders o join tms_trips t on t.id = o.trip_id left join vehicles v on v.id = t.vehicle_id
      where o.company_id = ${companyId} and o.status = any(${pgArr(OPEN_ORDER, 'text')}) and o.eta < now() - make_interval(mins => ${s.rules.delayAlertMin})
      order by o.eta`);
    return { events: ev, late };
  }

  /** Mapas de entregas existentes → viagem do TMS (com ordens para as guias/faturas do mapa) */
  async fromDeliveryRoute(ctx: CompanyContext, user: AuthUser, routeId: string) {
    const [r] = await this.core.rows<Row>(sql`select * from delivery_routes where company_id = ${ctx.companyId} and id = ${routeId}`);
    if (!r) throw notFound('Mapa de entregas');
    const [exists] = await this.core.rows<Row>(sql`select id from tms_trips where delivery_route_id = ${routeId} and status <> 'ANULADA'`);
    if (exists) return this.get(ctx.companyId, exists.id);
    const stops = await this.core.rows<Row>(
      sql`select s.document_id, s.address, s.postal_code, s.city, s.seq, d.full_number, d.customer_name, d.customer_id, d.gross_total,
            coalesce((select sum(l.quantity * p.weight_kg) from document_lines l join products p on p.id = l.product_id where l.document_id = d.id), 0)::float w
          from delivery_route_stops s join documents d on d.id = s.document_id where s.route_id = ${routeId} order by s.seq`,
    );
    const id = await this.core.db.transaction(async (tx) => {
      const trip = (await this.create(ctx, user, { date: iso(r.date), vehicleId: r.vehicle_id, notes: `Do mapa de entregas ${r.number}` }, tx)) as Row;
      await tx.execute(sql`update tms_trips set delivery_route_id = ${routeId} where id = ${trip.id}`);
      const ids: string[] = [];
      for (const s of stops) {
        let [o] = await this.core.rows<Row>(sql`select id from tms_orders where document_id = ${s.document_id} and status = any(${pgArr(OPEN_ORDER, 'text')})`, tx);
        if (!o) {
          const number = await this.core.nextNumber(tx, 'tms_orders', ctx.companyId);
          const z = await this.core.zoneFor(ctx.companyId, s.postal_code, tx);
          [o] = await this.core.rows<Row>(
            sql`insert into tms_orders (company_id, number, kind, document_id, customer_id, reference, origin_name, origin_city, origin_postal_code, dest_name, dest_address, dest_postal_code, dest_city, date, weight_kg, value, zone_id, created_by)
                values (${ctx.companyId}, ${number}, 'ENTREGA', ${s.document_id}, ${s.customer_id}, ${s.full_number}, ${trip.origin}, ${trip.originCity}, ${trip.originPostalCode},
                  ${s.customer_name}, ${s.address}, ${s.postal_code}, ${s.city}, ${iso(r.date)}, ${r2(s.w)}, ${s.gross_total}, ${z?.id ?? null}, ${user.id}) returning id`,
            tx,
          );
        }
        ids.push(o.id);
      }
      if (ids.length) await this.attach(ctx.companyId, trip.id, ids, tx);
      await this.core.recompute(ctx.companyId, trip.id, tx);
      return trip.id as string;
    });
    return this.get(ctx.companyId, id);
  }
}

function loadOf<T extends Row>(t: T) {
  return {
    ...t,
    loadPct: t.payloadKg ? Math.round((num(t.weightKg) / num(t.payloadKg)) * 1000) / 10 : null,
    volumePct: t.vehicleM3 ? Math.round((num(t.volumeM3) / num(t.vehicleM3)) * 1000) / 10 : null,
    palletPct: t.vehiclePallets ? Math.round((num(t.pallets) / num(t.vehiclePallets)) * 1000) / 10 : null,
  };
}

@Controller('tms/trips')
export class TmsPlanningController {
  constructor(private readonly svc: TmsPlanningService) {}

  @Get() list(@Company() c: CompanyContext, @Query() q: Record<string, string>) {
    return this.svc.list(c.companyId, q);
  }
  @Get('live') live(@Company() c: CompanyContext) {
    return this.svc.live(c.companyId);
  }
  @Get('deviations') deviations(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.deviations(c.companyId, from, to);
  }
  @Get('consolidation') consolidation(@Company() c: CompanyContext) {
    return this.svc.consolidation(c.companyId);
  }
  @Post('plan') plan(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PlanDto) {
    return this.svc.plan(c, u, dto);
  }
  @Post('move') move(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: MoveDto) {
    return this.svc.move(c, u, dto);
  }
  @Post('from-route/:routeId') fromRoute(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('routeId', ParseUUIDPipe) routeId: string) {
    return this.svc.fromDeliveryRoute(c, u, routeId);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get(':id/load-check') loadCheck(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.loadCheck(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TripDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TripDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Post(':id/orders') addOrders(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OrdersDto) {
    return this.svc.addOrders(c, u, id, dto);
  }
  @Put(':id/order') reorder(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OrdersDto) {
    return this.svc.reorder(c, id, dto);
  }
  @Post(':id/optimize') optimize(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.optimize(c, id);
  }
  @Post(':id/load') load(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setLoaded(c, u, id);
  }
  @Post(':id/start') start(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StartDto) {
    return this.svc.start(c, u, id, dto);
  }
  @Post(':id/finish') finish(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FinishDto) {
    return this.svc.finish(c, u, id, dto);
  }
  @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c, u, id);
  }
  @Post(':id/position') position(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PositionDto) {
    return this.svc.position(c, id, dto);
  }
  @Post(':id/event') event(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EventDto) {
    return this.svc.addEvent(c, u, id, dto);
  }
}
