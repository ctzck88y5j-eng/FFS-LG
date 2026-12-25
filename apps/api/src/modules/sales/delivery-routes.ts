import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { config } from '../../config';
import { type Database, InjectDb } from '../../database/database.module';
import { customers, deliveryRoutePickings, deliveryRoutes, deliveryRouteStops, documents, pickingListOrders, pickingLists, vehicles, warehouses } from '../../database/schema';
import { CompaniesService } from '../../core/companies';
import { trainingMark } from './pdf.service';
import { orderByDistance, splitAddress } from '../../common/geo-pt';
import { software } from '../../common/software';

class CreateRouteDto {
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) pickingIds!: string[];
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsUUID() vehicleId?: string;
  @IsOptional() @IsString() @MaxLength(100) driver?: string;
  @IsOptional() @IsString() notes?: string;
}
class AddPickingsDto {
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) pickingIds!: string[];
}
class UpdateRouteDto {
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsString() @MaxLength(100) driver?: string;
  @IsOptional() @IsString() notes?: string;
}
class OrderDto {
  @IsArray() @IsUUID('all', { each: true }) stopIds!: string[];
}
class StopStatusDto {
  @IsIn(['PENDING', 'DELIVERED', 'FAILED']) status!: 'PENDING' | 'DELIVERED' | 'FAILED';
  @IsOptional() @IsString() notes?: string;
}
class OptimizeDto {
  /** Regressar ao ponto de partida no fim (por omissão, sim) */
  @IsOptional() @IsBoolean() roundTrip?: boolean;
}

type Place = { key: string; address: string; postalCode: string; city: string; stopIds: string[] };
const fullAddress = (p: { address: string; postalCode: string; city: string }) => [p.address, [p.postalCode, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
@Injectable()
export class DeliveryRoutesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
  ) {}

  /** Listas de picking concluídas, com as faturas/guias emitidas e o mapa em que já estejam */
  async pickings(companyId: string) {
    const rows = await this.db
      .select({
        id: pickingLists.id,
        number: pickingLists.number,
        completedAt: pickingLists.completedAt,
        vehiclePlate: vehicles.plate,
        orders: sql<number>`(select count(*)::int from picking_list_orders o where o.picking_id = ${pickingLists.id})`,
        routeId: sql<
          string | null
        >`(select r.id from delivery_route_pickings rp join delivery_routes r on r.id = rp.route_id where rp.picking_id = ${pickingLists.id} and r.status <> 'CANCELLED' limit 1)`,
        routeNumber: sql<
          number | null
        >`(select r.number from delivery_route_pickings rp join delivery_routes r on r.id = rp.route_id where rp.picking_id = ${pickingLists.id} and r.status <> 'CANCELLED' limit 1)`,
      })
      .from(pickingLists)
      .leftJoin(vehicles, eq(vehicles.id, pickingLists.vehicleId))
      .where(and(eq(pickingLists.companyId, companyId), eq(pickingLists.status, 'DONE')))
      .orderBy(desc(pickingLists.number))
      .limit(100);
    const docs = await this.docsOf(
      companyId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => {
      const mine = docs.filter((d) => d.pickingId === r.id);
      return {
        ...r,
        invoices: mine.length,
        total: mine.reduce((s, d) => s.plus(d.grossTotal), new Decimal(0)).toFixed(2),
        customers: [...new Set(mine.map((d) => d.customerName))],
      };
    });
  }

  /** Faturas/guias emitidas a partir das encomendas das listas de picking (uma por encomenda: a fatura prevalece sobre a guia) */
  private async docsOf(companyId: string, pickingIds: string[]) {
    if (!pickingIds.length) return [];
    const rows = await this.db
      .select({
        pickingId: pickingListOrders.pickingId,
        id: documents.id,
        documentType: documents.documentType,
        fullNumber: documents.fullNumber,
        originDocumentId: documents.originDocumentId,
        customerName: documents.customerName,
        grossTotal: documents.grossTotal,
        customerAddress: documents.customerAddress,
        customerPostalCode: documents.customerPostalCode,
        customerCity: documents.customerCity,
        shipTo: documents.shipTo,
      })
      .from(pickingListOrders)
      .innerJoin(documents, eq(documents.originDocumentId, pickingListOrders.documentId))
      .where(
        and(
          eq(pickingListOrders.companyId, companyId),
          inArray(pickingListOrders.pickingId, pickingIds),
          inArray(documents.documentType, ['FT', 'FS', 'FR', 'GT']),
          ne(documents.status, 'A'),
        ),
      )
      .orderBy(asc(documents.number));
    const invoiced = new Set(rows.filter((r) => r.documentType !== 'GT').map((r) => r.originDocumentId));
    const seen = new Set<string>();
    return rows.filter((r) => {
      if (r.documentType === 'GT' && invoiced.has(r.originDocumentId)) return false;
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }

  list(companyId: string) {
    return this.db
      .select({
        id: deliveryRoutes.id,
        number: deliveryRoutes.number,
        date: deliveryRoutes.date,
        status: deliveryRoutes.status,
        driver: deliveryRoutes.driver,
        optimizedBy: deliveryRoutes.optimizedBy,
        distanceKm: deliveryRoutes.distanceKm,
        durationMin: deliveryRoutes.durationMin,
        vehiclePlate: vehicles.plate,
        stops: sql<number>`(select count(*)::int from delivery_route_stops s where s.route_id = ${deliveryRoutes.id})`,
        delivered: sql<number>`(select count(*)::int from delivery_route_stops s where s.route_id = ${deliveryRoutes.id} and s.status = 'DELIVERED')`,
        total: sql<string>`(select coalesce(sum(d.gross_total), 0) from delivery_route_stops s join documents d on d.id = s.document_id where s.route_id = ${deliveryRoutes.id})`,
        pickings: sql<string>`(select string_agg(p.number::text, ', ' order by p.number) from delivery_route_pickings rp join picking_lists p on p.id = rp.picking_id where rp.route_id = ${deliveryRoutes.id})`,
      })
      .from(deliveryRoutes)
      .leftJoin(vehicles, eq(vehicles.id, deliveryRoutes.vehicleId))
      .where(eq(deliveryRoutes.companyId, companyId))
      .orderBy(desc(deliveryRoutes.number))
      .limit(200);
  }

  async get(companyId: string, id: string) {
    const [r] = await this.db
      .select({ route: deliveryRoutes, vehiclePlate: vehicles.plate, vehicleName: vehicles.description })
      .from(deliveryRoutes)
      .leftJoin(vehicles, eq(vehicles.id, deliveryRoutes.vehicleId))
      .where(and(eq(deliveryRoutes.companyId, companyId), eq(deliveryRoutes.id, id)));
    if (!r) throw notFound('Mapa de entregas');
    const pickings = await this.db
      .select({ id: pickingLists.id, number: pickingLists.number })
      .from(deliveryRoutePickings)
      .innerJoin(pickingLists, eq(pickingLists.id, deliveryRoutePickings.pickingId))
      .where(eq(deliveryRoutePickings.routeId, id))
      .orderBy(asc(pickingLists.number));
    const stops = await this.db
      .select({
        id: deliveryRouteStops.id,
        seq: deliveryRouteStops.seq,
        documentId: deliveryRouteStops.documentId,
        address: deliveryRouteStops.address,
        postalCode: deliveryRouteStops.postalCode,
        city: deliveryRouteStops.city,
        status: deliveryRouteStops.status,
        notes: deliveryRouteStops.notes,
        documentType: documents.documentType,
        fullNumber: documents.fullNumber,
        customerName: documents.customerName,
        customerTaxId: documents.customerTaxId,
        grossTotal: documents.grossTotal,
        paymentStatus: sql<string>`case when ${documents.documentType} in ('FS','FR') then 'PAGO' when ${documents.openAmount} <= 0 then 'PAGO' else 'A RECEBER' end`,
        openAmount: documents.openAmount,
        phone: customers.phone,
      })
      .from(deliveryRouteStops)
      .innerJoin(documents, eq(documents.id, deliveryRouteStops.documentId))
      .leftJoin(customers, eq(customers.id, documents.customerId))
      .where(eq(deliveryRouteStops.routeId, id))
      .orderBy(asc(deliveryRouteStops.seq), asc(documents.number));
    const total = stops.reduce((s, x) => s.plus(x.grossTotal), new Decimal(0));
    const wh = pickings.length
      ? await this.originOf(
          companyId,
          pickings.map((p) => p.id),
        ).catch(() => null)
      : null;
    return {
      ...r.route,
      vehiclePlate: r.vehiclePlate,
      vehicleName: r.vehicleName,
      pickings,
      stops,
      total: total.toFixed(2),
      places: new Set(stops.map((s) => fullAddress(s).toLowerCase())).size,
      googleAvailable: !!config.googleMapsApiKey,
      warehouseName: wh?.warehouse?.name ?? null,
      originFromCompany: !!wh?.fromCompany,
    };
  }

  /**
   * Armazém de onde saem as listas de picking (a lista sem armazém usa o armazém predefinido).
   * Todas têm de ser do mesmo armazém: é o ponto de partida da rota.
   */
  private async warehouseOf(companyId: string, pickingIds: string[]) {
    const rows = await this.db
      .select({ number: pickingLists.number, warehouseId: pickingLists.warehouseId })
      .from(pickingLists)
      .where(and(eq(pickingLists.companyId, companyId), inArray(pickingLists.id, pickingIds)));
    const [def] = await this.db
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.active, true)))
      .orderBy(desc(warehouses.isDefault), warehouses.code)
      .limit(1);
    const ids = [...new Set(rows.map((r) => r.warehouseId ?? def?.id ?? ''))];
    if (ids.length > 1) throw bad('Os pickings escolhidos são de armazéns diferentes: cada mapa de entregas parte de um só armazém');
    const [w] = ids[0] ? await this.db.select().from(warehouses).where(eq(warehouses.id, ids[0])) : [];
    return w ?? null;
  }

  /** Ponto de partida: sempre a morada do armazém onde foram feitos os pickings (a da empresa só se o armazém não tiver morada) */
  private async originOf(companyId: string, pickingIds: string[]) {
    const w = await this.warehouseOf(companyId, pickingIds);
    if (w?.address?.trim()) return { origin: w.address.trim(), warehouse: w, fromCompany: false };
    const c = await this.companies.get(companyId);
    return { origin: fullAddress({ address: c.address, postalCode: c.postalCode, city: c.city }), warehouse: w, fromCompany: true };
  }

  private async checkPickings(companyId: string, pickingIds: string[], exceptRoute?: string) {
    const rows = await this.db
      .select({ id: pickingLists.id, number: pickingLists.number, status: pickingLists.status })
      .from(pickingLists)
      .where(and(eq(pickingLists.companyId, companyId), inArray(pickingLists.id, pickingIds)));
    if (rows.length !== new Set(pickingIds).size) throw notFound('Lista de picking');
    const open = rows.find((r) => r.status !== 'DONE');
    if (open) throw bad(`O picking n.º ${open.number} ainda não está concluído`);
    const taken = await this.db
      .select({ picking: pickingLists.number, route: deliveryRoutes.number })
      .from(deliveryRoutePickings)
      .innerJoin(deliveryRoutes, eq(deliveryRoutes.id, deliveryRoutePickings.routeId))
      .innerJoin(pickingLists, eq(pickingLists.id, deliveryRoutePickings.pickingId))
      .where(and(inArray(deliveryRoutePickings.pickingId, pickingIds), ne(deliveryRoutes.status, 'CANCELLED'), exceptRoute ? ne(deliveryRoutes.id, exceptRoute) : sql`true`))
      .limit(1);
    if (taken.length) throw bad(`O picking n.º ${taken[0].picking} já está no mapa de entregas n.º ${taken[0].route}`);
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: CreateRouteDto) {
    const ids = [...new Set(dto.pickingIds)];
    await this.checkPickings(ctx.companyId, ids);
    const docs = await this.docsOf(ctx.companyId, ids);
    if (!docs.length) throw bad('As listas escolhidas ainda não têm faturas nem guias emitidas');
    const { origin } = await this.originOf(ctx.companyId, ids);
    // viatura e motorista: os indicados, ou os da primeira lista de picking com viatura
    const [pv] = dto.vehicleId
      ? await this.db
          .select({ id: vehicles.id, driver: vehicles.driver })
          .from(vehicles)
          .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.id, dto.vehicleId)))
      : await this.db
          .select({ id: vehicles.id, driver: vehicles.driver })
          .from(pickingLists)
          .innerJoin(vehicles, eq(vehicles.id, pickingLists.vehicleId))
          .where(and(eq(pickingLists.companyId, ctx.companyId), inArray(pickingLists.id, ids)))
          .orderBy(asc(pickingLists.number))
          .limit(1);
    const id = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'delivery_routes:' + ctx.companyId}))`);
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${deliveryRoutes.number}), 0)::int + 1` })
        .from(deliveryRoutes)
        .where(eq(deliveryRoutes.companyId, ctx.companyId));
      const [route] = await tx
        .insert(deliveryRoutes)
        .values({
          companyId: ctx.companyId,
          number: n,
          date: dto.date ?? new Date().toISOString().slice(0, 10),
          vehicleId: pv?.id ?? null,
          driver: dto.driver ?? pv?.driver ?? '',
          origin,
          notes: dto.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      await tx.insert(deliveryRoutePickings).values(ids.map((pickingId) => ({ companyId: ctx.companyId, routeId: route.id, pickingId })));
      await this.insertStops(tx as any, ctx.companyId, route.id, docs, 0);
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'delivery_route', entityId: route.id, data: { number: n, pickings: ids.length } },
        tx,
      );
      return route.id;
    });
    await this.optimize(ctx, id, {}).catch(() => undefined);
    return this.get(ctx.companyId, id);
  }

  private async insertStops(tx: Database, companyId: string, routeId: string, docs: Awaited<ReturnType<DeliveryRoutesService['docsOf']>>, from: number) {
    if (!docs.length) return;
    await tx
      .insert(deliveryRouteStops)
      .values(
        docs.map((d, i) => {
          const s = (d.shipTo ?? {}) as { address?: string; postalCode?: string; city?: string };
          const own = !!s.address;
          return {
            companyId,
            routeId,
            documentId: d.id,
            seq: from + i + 1,
            address: (own ? s.address : d.customerAddress) ?? '',
            postalCode: (own ? s.postalCode : d.customerPostalCode) ?? '',
            city: (own ? s.city : d.customerCity) ?? '',
          };
        }),
      )
      .onConflictDoNothing();
  }

  private async openRoute(companyId: string, id: string) {
    const [r] = await this.db
      .select()
      .from(deliveryRoutes)
      .where(and(eq(deliveryRoutes.companyId, companyId), eq(deliveryRoutes.id, id)));
    if (!r) throw notFound('Mapa de entregas');
    if (r.status !== 'OPEN') throw bad('O mapa de entregas já está fechado');
    return r;
  }

  /** Junta mais listas de picking ao mapa e acrescenta as faturas/guias entretanto emitidas */
  async addPickings(ctx: CompanyContext, user: AuthUser, id: string, dto: AddPickingsDto) {
    await this.openRoute(ctx.companyId, id);
    const ids = [...new Set(dto.pickingIds)];
    await this.checkPickings(ctx.companyId, ids, id);
    const existing = await this.db.select({ id: deliveryRoutePickings.pickingId }).from(deliveryRoutePickings).where(eq(deliveryRoutePickings.routeId, id));
    await this.warehouseOf(ctx.companyId, [...existing.map((e) => e.id), ...ids]);
    await this.db
      .insert(deliveryRoutePickings)
      .values(ids.map((pickingId) => ({ companyId: ctx.companyId, routeId: id, pickingId })))
      .onConflictDoNothing();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'delivery_route', entityId: id, data: { addPickings: ids.length } });
    return this.refresh(ctx, id);
  }

  /** Acrescenta as faturas/guias emitidas depois de criado o mapa e volta a ordenar */
  async refresh(ctx: CompanyContext, id: string) {
    await this.openRoute(ctx.companyId, id);
    const pk = await this.db.select({ id: deliveryRoutePickings.pickingId }).from(deliveryRoutePickings).where(eq(deliveryRoutePickings.routeId, id));
    const docs = await this.docsOf(
      ctx.companyId,
      pk.map((p) => p.id),
    );
    const have = new Set((await this.db.select({ d: deliveryRouteStops.documentId }).from(deliveryRouteStops).where(eq(deliveryRouteStops.routeId, id))).map((x) => x.d));
    const fresh = docs.filter((d) => !have.has(d.id));
    // retira as que entretanto foram anuladas
    await this.db.execute(sql`delete from delivery_route_stops s using documents d where s.route_id = ${id} and d.id = s.document_id and d.status = 'A'`);
    if (fresh.length) {
      await this.insertStops(this.db, ctx.companyId, id, fresh, have.size);
      await this.optimize(ctx, id, {}).catch(() => undefined);
    }
    return this.get(ctx.companyId, id);
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: UpdateRouteDto) {
    await this.openRoute(ctx.companyId, id);
    const patch: Partial<typeof deliveryRoutes.$inferInsert> = {};
    if (dto.date) patch.date = dto.date;
    if (dto.vehicleId !== undefined) patch.vehicleId = dto.vehicleId;
    if (dto.driver !== undefined) patch.driver = dto.driver;
    if (dto.notes !== undefined) patch.notes = dto.notes;
    if (Object.keys(patch).length) await this.db.update(deliveryRoutes).set(patch).where(eq(deliveryRoutes.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'delivery_route', entityId: id, data: dto as any });
    return this.get(ctx.companyId, id);
  }

  /**
   * Ordena as paragens pela rota mais eficiente.
   * Com GOOGLE_MAPS_API_KEY: Google Routes API (optimizeWaypointOrder), até 25 moradas diferentes.
   * Sem chave (ou se falhar): rota aproximada pelas coordenadas das localidades (vizinho mais próximo + 2-opt).
   * Várias faturas para a mesma morada ficam seguidas (uma só paragem).
   */
  async optimize(ctx: CompanyContext, id: string, dto: OptimizeDto) {
    const route = await this.openRoute(ctx.companyId, id);
    const pk = await this.db.select({ id: deliveryRoutePickings.pickingId }).from(deliveryRoutePickings).where(eq(deliveryRoutePickings.routeId, id));
    const { origin } = await this.originOf(
      ctx.companyId,
      pk.map((p) => p.id),
    );
    if (origin !== route.origin) await this.db.update(deliveryRoutes).set({ origin }).where(eq(deliveryRoutes.id, id));
    const r = { ...route, origin };
    const stops = await this.db
      .select({
        id: deliveryRouteStops.id,
        address: deliveryRouteStops.address,
        postalCode: deliveryRouteStops.postalCode,
        city: deliveryRouteStops.city,
        number: documents.number,
      })
      .from(deliveryRouteStops)
      .innerJoin(documents, eq(documents.id, deliveryRouteStops.documentId))
      .where(eq(deliveryRouteStops.routeId, id))
      .orderBy(asc(deliveryRouteStops.seq), asc(documents.number));
    const places = new Map<string, Place>();
    for (const s of stops) {
      const key = fullAddress(s).toLowerCase().replace(/\s+/g, ' ').trim() || `#${s.id}`;
      const p = places.get(key) ?? { key, address: s.address, postalCode: s.postalCode, city: s.city, stopIds: [] };
      p.stopIds.push(s.id);
      places.set(key, p);
    }
    let ordered = [...places.values()];
    let by = 'POSTAL';
    let distanceKm: string | null = null;
    let durationMin: number | null = null;
    let warning: string | undefined;
    const withAddress = ordered.filter((p) => !p.key.startsWith('#'));
    const noAddress = ordered.filter((p) => p.key.startsWith('#'));
    if (config.googleMapsApiKey && r.origin && withAddress.length >= 1) {
      if (withAddress.length > 25) warning = 'O Google otimiza até 25 moradas por mapa: foi usada a ordem aproximada pelas localidades';
      else {
        try {
          const g = await this.google(r.origin, withAddress, dto.roundTrip !== false);
          ordered = [...g.order, ...noAddress];
          distanceKm = g.distanceKm;
          durationMin = g.durationMin;
          by = 'GOOGLE';
        } catch (e) {
          warning = `Google Maps indisponível (${(e as Error).message}): foi usada a ordem aproximada pelas localidades`;
        }
      }
    }
    if (by === 'POSTAL') {
      ordered = [...orderByDistance(withAddress, splitAddress(r.origin), dto.roundTrip !== false), ...noAddress];
    }
    await this.applyOrder(
      id,
      ordered.flatMap((p) => p.stopIds),
    );
    await this.db.update(deliveryRoutes).set({ optimizedBy: by, distanceKm, durationMin }).where(eq(deliveryRoutes.id, id));
    return { ...(await this.get(ctx.companyId, id)), warning };
  }

  private async google(origin: string, places: Place[], roundTrip: boolean) {
    // sem regresso: a última morada (a mais afastada, pela rota aproximada) é o destino
    let dest = origin;
    let mids = places;
    if (!roundTrip && places.length > 1) {
      const far = orderByDistance(places, splitAddress(origin), false);
      const last = far[far.length - 1];
      dest = fullAddress(last);
      mids = places.filter((p) => p !== last);
      const res = await this.callRoutes(origin, dest, mids);
      return { ...res, order: [...res.idx.map((i) => mids[i]), last] };
    }
    const res = await this.callRoutes(origin, dest, mids);
    return { ...res, order: res.idx.map((i) => mids[i]) };
  }

  private async callRoutes(origin: string, destination: string, mids: Place[]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'content-type': 'application/json',
          'X-Goog-Api-Key': config.googleMapsApiKey!,
          'X-Goog-FieldMask': 'routes.optimizedIntermediateWaypointIndex,routes.distanceMeters,routes.duration',
        },
        body: JSON.stringify({
          origin: { address: origin },
          destination: { address: destination },
          intermediates: mids.map((p) => ({ address: fullAddress(p) + ', Portugal' })),
          travelMode: 'DRIVE',
          optimizeWaypointOrder: mids.length > 1,
          languageCode: 'pt-PT',
          regionCode: 'PT',
        }),
      });
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      const route = body.routes?.[0];
      if (!route) throw new Error('sem rota para estas moradas');
      const idx: number[] = mids.length > 1 ? (route.optimizedIntermediateWaypointIndex ?? mids.map((_: Place, i: number) => i)) : mids.map((_, i) => i);
      return {
        idx,
        distanceKm: route.distanceMeters != null ? new Decimal(route.distanceMeters).div(1000).toFixed(1) : null,
        durationMin: route.duration ? Math.round(parseInt(String(route.duration), 10) / 60) : null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async applyOrder(routeId: string, stopIds: string[]) {
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < stopIds.length; i++)
        await tx
          .update(deliveryRouteStops)
          .set({ seq: i + 1 })
          .where(and(eq(deliveryRouteStops.routeId, routeId), eq(deliveryRouteStops.id, stopIds[i])));
    });
  }

  /** Ordem manual (arrastada/mexida no ecrã) */
  async reorder(ctx: CompanyContext, id: string, dto: OrderDto) {
    await this.openRoute(ctx.companyId, id);
    const have = await this.db.select({ id: deliveryRouteStops.id }).from(deliveryRouteStops).where(eq(deliveryRouteStops.routeId, id));
    const set = new Set(have.map((h) => h.id));
    if (dto.stopIds.length !== set.size || dto.stopIds.some((s) => !set.has(s))) throw bad('A ordem tem de incluir todas as paragens do mapa');
    await this.applyOrder(id, dto.stopIds);
    await this.db.update(deliveryRoutes).set({ optimizedBy: 'MANUAL', distanceKm: null, durationMin: null }).where(eq(deliveryRoutes.id, id));
    return this.get(ctx.companyId, id);
  }

  async stopStatus(ctx: CompanyContext, user: AuthUser, id: string, stopId: string, dto: StopStatusDto) {
    await this.openRoute(ctx.companyId, id);
    const [s] = await this.db
      .update(deliveryRouteStops)
      .set({ status: dto.status, ...(dto.notes !== undefined ? { notes: dto.notes } : {}) })
      .where(and(eq(deliveryRouteStops.routeId, id), eq(deliveryRouteStops.id, stopId)))
      .returning();
    if (!s) throw notFound('Paragem');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'delivery_route', entityId: id, data: { stop: stopId, status: dto.status } });
    return this.get(ctx.companyId, id);
  }

  async setStatus(ctx: CompanyContext, user: AuthUser, id: string, status: 'DONE' | 'CANCELLED' | 'OPEN') {
    const [r] = await this.db
      .select()
      .from(deliveryRoutes)
      .where(and(eq(deliveryRoutes.companyId, ctx.companyId), eq(deliveryRoutes.id, id)));
    if (!r) throw notFound('Mapa de entregas');
    if (status === 'OPEN' && r.status !== 'DONE') throw bad('Só se reabrem mapas concluídos');
    if (status !== 'OPEN' && r.status !== 'OPEN') throw bad('O mapa de entregas já está fechado');
    await this.db.update(deliveryRoutes).set({ status }).where(eq(deliveryRoutes.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'delivery_route', entityId: id, data: { number: r.number, status } });
    return this.get(ctx.companyId, id);
  }

  /** Mapa de entregas em PDF para o motorista: ordem, cliente, morada, fatura, valor, a receber e assinatura */
  async pdf(companyId: string, id: string) {
    const r = await this.get(companyId, id);
    const company = await this.companies.get(companyId);
    const eur = (v: Decimal.Value) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(new Decimal(v).toNumber()) + ' €';
    const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30, bufferPages: true, info: { Producer: software().name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const W = doc.page.width - 60;
      const cols = [
        { h: 'N.º', w: 28 },
        { h: 'Cliente', w: 160 },
        { h: 'Morada de entrega', w: 220 },
        { h: 'Telefone', w: 70 },
        { h: 'Documento', w: 90 },
        { h: 'Valor', w: 70, num: true },
        { h: 'A receber', w: 70, num: true },
        { h: 'Assinatura / observações', w: W - 708 },
      ];
      const header = () => {
        doc.font('Helvetica-Bold').fontSize(15).fillColor('#2f3a1a').text(`Mapa de entregas n.º ${r.number}`, 30, 30);
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#5c6670')
          .text(
            [
              company.name,
              `Data: ${dmy(r.date)}`,
              r.vehiclePlate ? `Viatura: ${r.vehiclePlate}` : '',
              r.driver ? `Motorista: ${r.driver}` : '',
              `Picking: ${r.pickings.map((p) => p.number).join(', ')}`,
            ]
              .filter(Boolean)
              .join('   ·   '),
            30,
            50,
          );
        doc.text(`Partida: ${r.origin || '—'}${r.distanceKm ? `   ·   ${new Decimal(r.distanceKm).toFixed(1)} km, ~${r.durationMin} min (Google Maps)` : ''}`, 30, 63);
        let x = 30;
        const y = 82;
        doc.rect(30, y, W, 16).fill('#eef1e4');
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#2f3a1a');
        for (const c of cols) {
          doc.text(c.h, x + 3, y + 4, { width: c.w - 6, align: c.num ? 'right' : 'left' });
          x += c.w;
        }
        return y + 20;
      };
      if (company.isSandbox) trainingMark(doc);
      let y = header();
      let n = 0;
      let lastPlace = '';
      for (const s of r.stops) {
        const place = fullAddress(s).toLowerCase();
        if (place !== lastPlace) n++;
        const cells = [
          place !== lastPlace ? String(n) : '',
          s.customerName,
          fullAddress(s) || '—',
          s.phone ?? '',
          s.fullNumber,
          eur(s.grossTotal),
          s.paymentStatus === 'PAGO' ? 'pago' : eur(s.openAmount),
          s.status === 'DELIVERED' ? 'Entregue' : s.status === 'FAILED' ? `Não entregue ${s.notes}` : '',
        ];
        lastPlace = place;
        doc.font('Helvetica').fontSize(8.5);
        const h = Math.max(24, ...cells.map((t, i) => doc.heightOfString(t, { width: cols[i].w - 6 }) + 10));
        if (y + h > doc.page.height - 50) {
          doc.addPage();
          if (company.isSandbox) trainingMark(doc);
          y = header();
        }
        let x = 30;
        cells.forEach((t, i) => {
          doc
            .font(i === 0 || i === 4 ? 'Helvetica-Bold' : 'Helvetica')
            .fillColor('#222')
            .text(t, x + 3, y + 5, { width: cols[i].w - 6, align: cols[i].num ? 'right' : 'left' });
          x += cols[i].w;
        });
        doc
          .moveTo(30, y + h)
          .lineTo(30 + W, y + h)
          .lineWidth(0.4)
          .strokeColor('#c8cdb8')
          .stroke();
        y += h;
      }
      const toCollect = r.stops.filter((s) => s.paymentStatus !== 'PAGO').reduce((a, s) => a.plus(s.openAmount), new Decimal(0));
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#2f3a1a')
        .text(`${n} paragens · ${r.stops.length} documentos · Total ${eur(r.total)} · A receber ${eur(toCollect)}`, 30, y + 10);
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i);
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#5c6670')
          .text(`Página ${i + 1} de ${range.count}`, 30, doc.page.height - 30, { width: W, align: 'right', lineBreak: false });
      }
      doc.end();
    });
  }
}

@Controller('delivery-routes')
export class DeliveryRoutesController {
  constructor(private readonly routes: DeliveryRoutesService) {}

  @Get('pickings') pickings(@Company() c: CompanyContext) {
    return this.routes.pickings(c.companyId);
  }
  @Get() list(@Company() c: CompanyContext) {
    return this.routes.list(c.companyId);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.get(c.companyId, id);
  }
  @Get(':id/pdf') async pdf(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const buf = await this.routes.pdf(c.companyId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="mapa_entregas_${id.slice(0, 8)}.pdf"`);
    res.send(buf);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CreateRouteDto) {
    return this.routes.create(c, u, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRouteDto) {
    return this.routes.update(c, u, id, dto);
  }
  @Post(':id/pickings') addPickings(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddPickingsDto) {
    return this.routes.addPickings(c, u, id, dto);
  }
  @Post(':id/refresh') refresh(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.refresh(c, id);
  }
  @Post(':id/optimize') optimize(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OptimizeDto) {
    return this.routes.optimize(c, id, dto);
  }
  @Put(':id/order') reorder(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OrderDto) {
    return this.routes.reorder(c, id, dto);
  }
  @Post(':id/stops/:stopId') stop(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stopId', ParseUUIDPipe) stopId: string,
    @Body() dto: StopStatusDto,
  ) {
    return this.routes.stopStatus(c, u, id, stopId, dto);
  }
  @Post(':id/done') done(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.setStatus(c, u, id, 'DONE');
  }
  @Post(':id/reopen') reopen(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.setStatus(c, u, id, 'OPEN');
  }
  @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.routes.setStatus(c, u, id, 'CANCELLED');
  }
}
