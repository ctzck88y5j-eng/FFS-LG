import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PDFDocument } from 'pdf-lib';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsIn, IsNumberString, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, s4 } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import {
  customerSites,
  customers,
  documentLines,
  documents,
  pickingLines,
  pickingListOrders,
  pickingLists,
  productLocations,
  products,
  stockReservations,
  vehicles,
} from '../../database/schema';
import { loadCheck } from '../master-data/vehicles';
import { CompaniesService } from '../../core/companies';
import { InventoryService } from '../inventory/inventory.service';
import { DocumentsService } from './documents.service';
import { PrintService } from './print.service';
import { compareLocation, locationLabel } from '../master-data/locations';
import { distribute } from './picking-calc';
import { customerDelivery, type DeliveryInfo, optimalDelivery, windowsText } from '../../common/delivery-day';

/**
 * Picking das notas de encomenda de clientes.
 * TOTAL: uma lista por artigo com a quantidade total das encomendas escolhidas (separa-se tudo de uma vez
 *        e distribui-se depois pelas encomendas, das mais antigas para as mais recentes).
 * ORDER: uma lista por encomenda (separa-se encomenda a encomenda).
 * Só se separa o stock reservado; o que não for encontrado deixa de ficar reservado.
 */
export type PickingMode = 'TOTAL' | 'ORDER';

class CreatePickingDto {
  @IsIn(['TOTAL', 'ORDER']) mode!: PickingMode;
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) documentIds!: string[];
  @IsOptional() @IsString() notes?: string;
}
class PickedLineDto {
  @IsUUID() reservationId!: string;
  @IsNumberString() picked!: string;
}
class PickedProductDto {
  @IsUUID() productId!: string;
  @IsNumberString() picked!: string;
}
class VehicleDto {
  @IsOptional() @IsUUID() vehicleId!: string | null;
}
class InvoicePickingDto {
  /** Confirma a emissão mesmo com excesso de carga na viatura */
  @IsOptional() @IsBoolean() force?: boolean;
  /** FT fatura (por omissão) ou GT guia de transporte */
  @IsOptional() @IsIn(['FT', 'GT']) documentType?: 'FT' | 'GT';
}
class ShortageDecisionDto {
  @IsUUID() lineId!: string;
  @IsIn(['KEEP', 'CANCEL']) action!: 'KEEP' | 'CANCEL';
}
class CompletePickingDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PickedLineDto) lines?: PickedLineDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PickedProductDto) products?: PickedProductDto[];
  /** O que fazer a cada linha com falta: manter a encomenda pendente ou cancelar o que falta */
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ShortageDecisionDto) shortages?: ShortageDecisionDto[];
}

@Injectable()
export class PickingService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
    private readonly docs: DocumentsService,
    private readonly print: PrintService,
    private readonly companies: CompaniesService,
  ) {}

  /**
   * Fatura as encomendas de uma lista de picking concluída, com as quantidades separadas.
   * Cada encomenda é faturada à parte: um erro numa não impede as outras.
   */
  async invoice(ctx: CompanyContext, user: AuthUser, id: string, dto: InvoicePickingDto = {}) {
    const p = await this.get(ctx.companyId, id);
    if (p.status !== 'DONE') throw bad('Conclua o picking antes de faturar');
    const type = dto.documentType ?? 'FT';
    const fleet = await this.db
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.active, true)))
      .limit(1);
    if (fleet.length && !p.vehicleId) throw bad('Atribua a viatura antes de emitir os documentos');
    if (p.load.level === 'over' && !dto.force) throw bad(`${p.load.message}. Confirme para emitir assim mesmo.`);
    const invoices: { orderId: string; order: string; id: string; fullNumber: string; grossTotal: string }[] = [];
    const errors: { order: string; message: string }[] = [];
    for (const o of p.orders) {
      if (!o.ready) continue; // em espera sem nada separado, ou já faturada
      try {
        const tpl = await this.docs.template(ctx.companyId, o.id, type);
        if (!tpl.lines.length) {
          errors.push({ order: o.fullNumber, message: 'Nada foi separado: a encomenda continua em aberto' });
          continue;
        }
        const ft = await this.docs.issue(ctx, user, { ...tpl, documentType: type, shipTo: undefined, vehicleId: p.vehicleId ?? null } as any);
        invoices.push({ orderId: o.id, order: o.fullNumber, id: ft.id, fullNumber: ft.fullNumber, grossTotal: ft.grossTotal });
      } catch (e) {
        errors.push({ order: o.fullNumber, message: (e as Error).message });
      }
    }
    return { invoices, errors };
  }

  /** Faturas emitidas a partir das encomendas da lista. */
  async invoicesOf(companyId: string, id: string) {
    const p = await this.get(companyId, id);
    const ids = p.orders.map((o) => o.id);
    if (!ids.length) return [];
    return this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        grossTotal: documents.grossTotal,
        status: documents.status,
        originDocumentId: documents.originDocumentId,
        customerName: documents.customerName,
      })
      .from(documents)
      .where(
        and(
          eq(documents.companyId, companyId),
          inArray(documents.originDocumentId, ids),
          inArray(documents.documentType, ['FT', 'FS', 'FR', 'GT']),
          sql`${documents.status} <> 'A'`,
        ),
      )
      .orderBy(asc(documents.number));
  }

  /** Um só PDF com todas as faturas da lista (para imprimir de uma vez). */
  async invoicesPdf(companyId: string, userId: string, id: string) {
    const list = await this.invoicesOf(companyId, id);
    if (!list.length) throw bad('Ainda não há faturas desta lista');
    return this.print.many(
      companyId,
      userId,
      list.map((i) => i.id),
    );
  }

  /** Encomendas em aberto com o estado da reserva e do picking. */
  async openOrders(companyId: string) {
    const rows = await this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        date: documents.date,
        customerName: documents.customerName,
        customerCity: documents.customerCity,
        grossTotal: documents.grossTotal,
        ordered: sql<string>`coalesce(sum(${stockReservations.ordered}), 0)`,
        reserved: sql<string>`coalesce(sum(${stockReservations.quantity}), 0)`,
        picked: sql<string | null>`sum(${stockReservations.pickedQuantity})`,
        lines: sql<number>`count(${stockReservations.id})::int`,
        waiting: sql<boolean>`exists (select 1 from documents c where c.origin_document_id = ${sql.raw('"documents"."id"')} and c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR'))`,
        /** já passou por um picking com faltas (ficou pendente o que faltava) */
        hadShortage: sql<boolean>`exists (select 1 from picking_lines pl where pl.document_id = ${sql.raw('"documents"."id"')} and pl.shortage > 0)`,
        siteName: documents.siteName,
        customerId: documents.customerId,
        siteId: documents.siteId,
      })
      .from(documents)
      .leftJoin(stockReservations, eq(stockReservations.documentId, documents.id))
      .where(and(eq(documents.companyId, companyId), eq(documents.documentType, 'NE'), eq(documents.status, 'N')))
      .groupBy(documents.id)
      .orderBy(asc(documents.date), asc(documents.systemEntryDate), asc(documents.number));
    const inLists = await this.activeLists(
      companyId,
      rows.map((r) => r.id),
    );
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Lisbon' }).format(new Date());
    // dados de entrega lidos da ficha do cliente / estabelecimento (fonte única)
    const info = new Map<string, DeliveryInfo | null>();
    for (const r of rows) {
      const k = `${r.customerId}|${r.siteId}`;
      if (!info.has(k)) info.set(k, await customerDelivery(this.db, r.customerId, r.siteId));
    }
    // encomendas que voltaram do picking com faltas: só o que ficou por satisfazer, com o stock livre de cada artigo
    const backIds = rows
      .filter((r) => {
        const list = inLists.get(r.id);
        return (r.waiting || r.hadShortage || (!!list && list.status === 'DONE' && r.picked == null)) && r.picked == null && (!list || list.status === 'DONE');
      })
      .map((r) => r.id);
    const missing = await this.missingLines(backIds);
    return rows.map((r) => {
      const di = info.get(`${r.customerId}|${r.siteId}`);
      const list = inLists.get(r.id);
      const ordered = dec(r.ordered);
      const reserved = dec(r.reserved);
      const incomplete = !!list && list.status === 'DONE' && r.picked == null;
      const miss = missing.get(r.id);
      /** voltou às encomendas para preparar: NO_STOCK (a laranja, sem stock) ou PARTIAL (já há stock: parcialmente preparada) */
      const backorder = miss ? (miss.some((m) => m.available > 0) ? 'PARTIAL' : 'NO_STOCK') : null;
      return {
        ...r,
        /** dia ótimo de entrega: dia seguinte ao da visita (dia + 2 se o cliente fecha nesse dia) */
        delivery: di ? optimalDelivery(di.visitDay, di.closingDay, String(r.date), today, di.deliveryDay) : null,
        visitDay: di?.visitDay ?? '',
        closingDay: di?.closingDay ?? '',
        deliveryWindows: di ? windowsText(di) : '',
        deliveryNotes: di?.notes ?? '',
        /** voltou ao picking por falta de stock ou já teve parte faturada */
        partial: r.waiting || r.hadShortage || incomplete,
        stock: ordered.isZero() ? 'SEM ARTIGOS DE STOCK' : reserved.gte(ordered) ? 'COMPLETA' : reserved.isZero() ? 'SEM STOCK' : 'PARCIAL',
        picking: list ? { id: list.id, number: list.number, status: list.status } : null,
        /** separada mas incompleta: pode voltar ao picking quando houver stock */
        incomplete,
        /** separada e à espera da fatura */
        ready: r.picked != null && dec(r.picked).gt(0),
        backorder,
        /** artigos e quantidades ainda não satisfeitos (só nas encomendas que voltaram do picking) */
        missing: miss ?? null,
      };
    });
  }

  /** Linhas por satisfazer de cada encomenda (na unidade da linha), com o stock disponível para elas. */
  private async missingLines(documentIds: string[]) {
    const map = new Map<string, Array<{ lineId: string; code: string; description: string; unit: string; quantity: number; available: number }>>();
    if (!documentIds.length) return map;
    const ids = sql.join(
      documentIds.map((i) => sql`${i}`),
      sql`, `,
    );
    const res = await this.db.execute(sql`
      with done as (
        select l.origin_line_id id, sum(l.quantity * l.unit_factor) q from document_lines l join documents c on c.id = l.document_id
        where c.origin_document_id in (${ids}) and c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR') and l.origin_line_id is not null group by 1),
      res as (select product_id, warehouse_id, sum(quantity) q from stock_reservations group by 1, 2)
      select l.document_id, l.id, l.product_code, l.description, l.unit, greatest(l.unit_factor, 0.0001) f,
        l.quantity * l.unit_factor - l.cancelled_quantity - coalesce(x.q, 0) pending,
        coalesce(r.quantity, 0) reserved, coalesce(p.track_stock, false) track,
        greatest(coalesce(sl.quantity, 0) - coalesce(rs.q, 0), 0) free
      from document_lines l join documents d on d.id = l.document_id
      left join done x on x.id = l.id
      left join products p on p.id = l.product_id
      left join stock_reservations r on r.line_id = l.id
      left join warehouses w on w.company_id = d.company_id and w.is_default
      left join stock_levels sl on sl.product_id = l.product_id and sl.warehouse_id = coalesce(r.warehouse_id, d.warehouse_id, w.id)
      left join res rs on rs.product_id = l.product_id and rs.warehouse_id = coalesce(r.warehouse_id, d.warehouse_id, w.id)
      where l.document_id in (${ids}) and l.quantity * l.unit_factor - l.cancelled_quantity - coalesce(x.q, 0) > 0
      order by l.line_number`);
    for (const r of (res as any).rows ?? res) {
      const f = Number(r.f);
      const pending = Number(r.pending);
      const avail = r.track ? Math.min(pending, Number(r.reserved) + Number(r.free)) : pending;
      const a = map.get(r.document_id) ?? [];
      a.push({
        lineId: r.id,
        code: r.product_code,
        description: r.description,
        unit: r.unit,
        quantity: Math.round((pending / f) * 1000) / 1000,
        available: Math.round((avail / f) * 1000) / 1000,
      });
      map.set(r.document_id, a);
    }
    return map;
  }

  /** Listas em preparação ou concluídas que contêm cada encomenda. */
  private async activeLists(companyId: string, documentIds: string[]) {
    const map = new Map<string, { id: string; number: number; status: string }>();
    if (!documentIds.length) return map;
    const rows = await this.db
      .select({ documentId: pickingListOrders.documentId, id: pickingLists.id, number: pickingLists.number, status: pickingLists.status })
      .from(pickingListOrders)
      .innerJoin(pickingLists, eq(pickingLists.id, pickingListOrders.pickingId))
      .where(and(eq(pickingLists.companyId, companyId), inArray(pickingListOrders.documentId, documentIds), inArray(pickingLists.status, ['OPEN', 'DONE'])))
      .orderBy(desc(pickingLists.number));
    for (const r of rows) if (!map.has(r.documentId)) map.set(r.documentId, r);
    return map;
  }

  list(companyId: string) {
    return this.db
      .select({
        id: pickingLists.id,
        number: pickingLists.number,
        mode: pickingLists.mode,
        status: pickingLists.status,
        createdAt: pickingLists.createdAt,
        completedAt: pickingLists.completedAt,
        orders: sql<number>`(select count(*)::int from picking_list_orders o where o.picking_id = ${pickingLists.id})`,
        vehiclePlate: vehicles.plate,
      })
      .from(pickingLists)
      .leftJoin(vehicles, eq(vehicles.id, pickingLists.vehicleId))
      .where(eq(pickingLists.companyId, companyId))
      .orderBy(desc(pickingLists.number))
      .limit(200);
  }

  async get(companyId: string, id: string) {
    const [list] = await this.db
      .select()
      .from(pickingLists)
      .where(and(eq(pickingLists.companyId, companyId), eq(pickingLists.id, id)));
    if (!list) throw notFound('Lista de picking');
    const orders = await this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        date: documents.date,
        customerName: documents.customerName,
        customerCity: documents.customerCity,
        siteName: documents.siteName,
        status: documents.status,
      })
      .from(pickingListOrders)
      .innerJoin(documents, eq(documents.id, pickingListOrders.documentId))
      .where(eq(pickingListOrders.pickingId, id))
      .orderBy(asc(documents.date), asc(documents.systemEntryDate), asc(documents.number));
    const ids = orders.map((o) => o.id);
    const warehouseId = list.warehouseId ?? (await this.inventory.defaultWarehouse(companyId)).id;
    const raw = ids.length
      ? await this.db
          .select({
            documentId: documentLines.documentId,
            lineId: documentLines.id,
            lineNumber: documentLines.lineNumber,
            productId: documentLines.productId,
            code: documentLines.productCode,
            description: documentLines.description,
            unit: documentLines.unit,
            lineQty: sql<string>`${documentLines.quantity} * ${documentLines.unitFactor}`,
            reservationId: stockReservations.id,
            resOrdered: stockReservations.ordered,
            resReserved: stockReservations.quantity,
            resPicked: stockReservations.pickedQuantity,
            trackStock: products.trackStock,
            weightKg: products.weightKg,
            aisle: productLocations.aisle,
            rack: productLocations.rack,
            level: productLocations.level,
          })
          .from(documentLines)
          .leftJoin(stockReservations, eq(stockReservations.lineId, documentLines.id))
          .leftJoin(products, eq(products.id, documentLines.productId))
          .leftJoin(productLocations, and(eq(productLocations.productId, documentLines.productId), eq(productLocations.warehouseId, warehouseId)))
          .where(inArray(documentLines.documentId, ids))
          .orderBy(documentLines.productCode, documentLines.lineNumber)
      : [];
    // Lista concluída: mostra o registo do picking; em preparação: as reservas atuais
    const done = list.status === 'OPEN' ? new Map() : new Map((await this.db.select().from(pickingLines).where(eq(pickingLines.pickingId, id))).map((r) => [r.lineId, r]));
    const lines = raw
      .map((l) => {
        const h = done.get(l.lineId);
        if (list.status !== 'OPEN') return h ? { ...l, ordered: h.ordered, reserved: h.reserved, picked: h.picked as string | null } : null;
        if (!l.reservationId) return null; // nada em falta nesta linha
        return { ...l, ordered: l.resOrdered ?? l.lineQty, reserved: l.resReserved ?? '0', picked: l.resPicked };
      })
      .filter((l): l is NonNullable<typeof l> => !!l);
    // pronta a faturar: tem quantidades separadas à espera da fatura
    const ready = new Set(raw.filter((l) => l.resPicked != null && dec(l.resPicked).gt(0)).map((l) => l.documentId));
    const order = new Map(ids.map((d, i) => [d, i]));
    const byOrder = orders.map((o) => ({
      ...o,
      ready: o.status === 'N' && ready.has(o.id),
      // pela ordem do percurso no armazém (corredor, rack, nível)
      lines: lines
        .filter((l) => l.documentId === o.id && l.trackStock)
        .map((l) => ({ ...l, location: locationLabel(l) }))
        .sort((a, b) => compareLocation(a, b) || a.code.localeCompare(b.code) || a.lineNumber - b.lineNumber),
    }));
    // TOTAL: agrupado por artigo, com a distribuição pelas encomendas
    const byProduct = new Map<
      string,
      {
        productId: string;
        code: string;
        description: string;
        unit: string;
        aisle: string;
        rack: string;
        level: string;
        location: string;
        ordered: Decimal;
        reserved: Decimal;
        picked: Decimal | null;
        orders: { documentId: string; fullNumber: string; customerName: string; reservationId: string | null; ordered: string; reserved: string; picked: string | null }[];
      }
    >();
    for (const l of [...lines].sort((a, b) => (order.get(a.documentId) ?? 0) - (order.get(b.documentId) ?? 0))) {
      if (!l.trackStock || !l.productId) continue;
      const o = orders.find((x) => x.id === l.documentId)!;
      const p = byProduct.get(l.productId) ?? {
        productId: l.productId,
        code: l.code,
        description: l.description,
        unit: l.unit,
        aisle: l.aisle ?? '',
        rack: l.rack ?? '',
        level: l.level ?? '',
        location: locationLabel(l),
        ordered: new Decimal(0),
        reserved: new Decimal(0),
        picked: null,
        orders: [],
      };
      p.ordered = p.ordered.plus(dec(l.ordered));
      p.reserved = p.reserved.plus(dec(l.reserved));
      if (l.picked != null) p.picked = (p.picked ?? new Decimal(0)).plus(dec(l.picked));
      p.orders.push({
        documentId: o.id,
        fullNumber: o.fullNumber,
        customerName: o.customerName,
        reservationId: l.reservationId,
        ordered: l.ordered,
        reserved: l.reserved ?? '0',
        picked: l.picked,
      });
      byProduct.set(l.productId, p);
    }
    const productsList = [...byProduct.values()]
      .sort((a, b) => compareLocation(a, b) || a.code.localeCompare(b.code))
      .map((p) => ({ ...p, ordered: p.ordered.toString(), reserved: p.reserved.toString(), picked: p.picked?.toString() ?? null }));
    // Carga: peso das quantidades separadas (ou reservadas, enquanto em preparação)
    let weight = new Decimal(0);
    let missingWeight = 0;
    for (const l of lines) {
      if (!l.trackStock) continue;
      const q = dec(l.picked ?? l.reserved ?? 0);
      if (q.lte(0)) continue;
      if (dec(l.weightKg).lte(0)) missingWeight++;
      weight = weight.plus(q.times(dec(l.weightKg)));
    }
    const [vehicle] = list.vehicleId ? await this.db.select().from(vehicles).where(eq(vehicles.id, list.vehicleId)) : [];
    const load = { ...loadCheck(weight, vehicle), missingWeight };
    return { ...list, orders: byOrder, products: productsList, vehicle: vehicle ?? null, load };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: CreatePickingDto) {
    const ids = [...new Set(dto.documentIds)];
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'picking:' + ctx.companyId}))`);
      const docs = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), inArray(documents.id, ids)));
      if (docs.length !== ids.length) throw notFound('Encomenda');
      for (const d of docs) {
        if (d.documentType !== 'NE') throw bad(`${d.fullNumber} não é uma nota de encomenda`);
        if (d.status !== 'N') throw bad(`${d.fullNumber} já foi convertida ou anulada`);
      }
      const busy = await tx
        .select({ documentId: pickingListOrders.documentId, fullNumber: documents.fullNumber, number: pickingLists.number, status: pickingLists.status })
        .from(pickingListOrders)
        .innerJoin(pickingLists, eq(pickingLists.id, pickingListOrders.pickingId))
        .innerJoin(documents, eq(documents.id, pickingListOrders.documentId))
        .where(and(inArray(pickingListOrders.documentId, ids), inArray(pickingLists.status, ['OPEN', 'DONE'])));
      for (const b of busy) {
        if (b.status === 'OPEN') throw bad(`${b.fullNumber} já está na lista de picking n.º ${b.number} (em preparação)`);
        // separada antes: só volta ao picking se ficou incompleta (ex.: faltava stock)
        const res = await tx.select().from(stockReservations).where(eq(stockReservations.documentId, b.documentId));
        if (res.some((r) => r.pickedQuantity != null)) throw bad(`${b.fullNumber} já foi separada (picking n.º ${b.number}): falta faturar`);
      }
      for (const d of docs) {
        // novo picking: volta a reservar a encomenda inteira com o stock que entretanto entrou
        await tx.update(stockReservations).set({ pickedQuantity: null }).where(eq(stockReservations.documentId, d.id));
        await this.inventory.reserveDocument(tx, ctx.companyId, d.id);
      }
      const [{ total }] = await tx
        .select({ total: sql<string>`coalesce(sum(${stockReservations.quantity}), 0)` })
        .from(stockReservations)
        .where(inArray(stockReservations.documentId, ids));
      if (dec(total).isZero()) throw bad('As encomendas escolhidas não têm stock reservado para separar');
      const [{ next }] = await tx
        .select({ next: sql<number>`coalesce(max(${pickingLists.number}), 0)::int + 1` })
        .from(pickingLists)
        .where(eq(pickingLists.companyId, ctx.companyId));
      const [list] = await tx
        .insert(pickingLists)
        .values({ companyId: ctx.companyId, number: next, mode: dto.mode, warehouseId: docs[0].warehouseId, notes: dto.notes ?? '', createdBy: user.id })
        .returning();
      await tx.insert(pickingListOrders).values(ids.map((documentId) => ({ companyId: ctx.companyId, pickingId: list.id, documentId })));
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'picking', entityId: list.id, data: { number: next, mode: dto.mode, orders: ids.length } },
        tx,
      );
      return list;
    });
  }

  /**
   * Conclui o picking com as quantidades separadas. Modo TOTAL: por artigo (distribuídas pelas encomendas
   * mais antigas primeiro); modo ORDER: por linha. Sem quantidades, assume tudo o que estava reservado.
   */
  /** Quantidades separadas por reserva (TOTAL: distribuídas pelas encomendas mais antigas; ORDER: por linha) */
  private async pickedQuantities(tx: Tx, ctx: CompanyContext, id: string, dto: CompletePickingDto) {
    const [list] = await tx
      .select()
      .from(pickingLists)
      .where(and(eq(pickingLists.companyId, ctx.companyId), eq(pickingLists.id, id)))
      .for('update');
    if (!list) throw notFound('Lista de picking');
    if (list.status !== 'OPEN') throw bad('A lista de picking já não está em preparação');
    const res = await tx
      .select({ r: stockReservations, date: documents.date, entry: documents.systemEntryDate, docStatus: documents.status })
      .from(stockReservations)
      .innerJoin(pickingListOrders, and(eq(pickingListOrders.documentId, stockReservations.documentId), eq(pickingListOrders.pickingId, id)))
      .innerJoin(documents, eq(documents.id, stockReservations.documentId))
      .orderBy(asc(documents.date), asc(documents.systemEntryDate), asc(documents.number));
    const open = res.filter((x) => x.docStatus === 'N').map((x) => x.r);
    const picked = new Map<string, Decimal>(open.map((r) => [r.id, dec(r.quantity)]));
    if (dto.products?.length) {
      for (const p of dto.products) {
        const rs = open.filter((r) => r.productId === p.productId);
        const total = rs.reduce((s, r) => s.plus(dec(r.quantity)), new Decimal(0));
        if (dec(p.picked).gt(total)) throw bad(`Quantidade separada superior à reservada (${total.toString()})`);
        distribute(
          p.picked,
          rs.map((r) => r.quantity),
        ).forEach((q, i) => picked.set(rs[i].id, q));
      }
    }
    for (const l of dto.lines ?? []) {
      const r = open.find((x) => x.id === l.reservationId);
      if (!r) continue;
      if (dec(l.picked).gt(dec(r.quantity))) throw bad(`Quantidade separada superior à reservada (${dec(r.quantity).toString()})`);
      if (dec(l.picked).lt(0)) throw bad('Quantidade inválida');
      picked.set(r.id, dec(l.picked));
    }
    return { list, open, picked };
  }

  /** Linhas das encomendas que ficam com falta (encomendado − separado), para decidir antes de concluir */
  private async shortageRows(tx: Tx, open: Array<typeof stockReservations.$inferSelect>, picked: Map<string, Decimal>) {
    const short = open.filter((r) => dec(r.ordered).minus(picked.get(r.id)!).gt(0));
    if (!short.length) return [];
    const info = await tx
      .select({
        lineId: documentLines.id,
        code: documentLines.productCode,
        description: documentLines.description,
        unit: products.unit,
        fullNumber: documents.fullNumber,
        customerName: documents.customerName,
      })
      .from(documentLines)
      .innerJoin(documents, eq(documents.id, documentLines.documentId))
      .leftJoin(products, eq(products.id, documentLines.productId))
      .where(
        inArray(
          documentLines.id,
          short.map((r) => r.lineId),
        ),
      );
    const by = new Map(info.map((i) => [i.lineId, i]));
    return short.map((r) => {
      const i = by.get(r.lineId)!;
      const q = picked.get(r.id)!;
      return {
        lineId: r.lineId,
        documentId: r.documentId,
        fullNumber: i.fullNumber,
        customerName: i.customerName,
        code: i.code,
        description: i.description,
        unit: i.unit ?? '',
        ordered: dec(r.ordered).toString(),
        picked: q.toString(),
        missing: dec(r.ordered).minus(q).toString(),
      };
    });
  }

  /** Antes de concluir: as faltas que vão ficar (o ecrã pede a decisão de cada uma). Não grava nada. */
  async shortages(ctx: CompanyContext, id: string, dto: CompletePickingDto) {
    return this.db.transaction(async (tx) => {
      const { open, picked } = await this.pickedQuantities(tx, ctx, id, dto);
      return this.shortageRows(tx, open, picked);
    });
  }

  /**
   * Conclui o picking com as quantidades separadas. Modo TOTAL: por artigo (distribuídas pelas encomendas
   * mais antigas primeiro); modo ORDER: por linha. Sem quantidades, assume tudo o que estava reservado.
   * Cada linha com falta tem de ter uma decisão: KEEP (a encomenda fica pendente com o resto) ou CANCEL
   * (o que falta é cancelado). Em ambos os casos a falta conta para o nível de serviço.
   */
  async complete(ctx: CompanyContext, user: AuthUser, id: string, dto: CompletePickingDto) {
    return this.db.transaction(async (tx) => {
      const { list, open, picked } = await this.pickedQuantities(tx, ctx, id, dto);
      const short = await this.shortageRows(tx, open, picked);
      const decision = new Map((dto.shortages ?? []).map((d) => [d.lineId, d.action]));
      const undecided = short.filter((x) => !decision.has(x.lineId));
      if (undecided.length)
        throw bad(
          `Há ${undecided.length} linha(s) com falta: escolha para cada uma manter a encomenda pendente ou cancelar a linha (${undecided
            .slice(0, 3)
            .map((x) => `${x.fullNumber} · ${x.code}`)
            .join(', ')}${undecided.length > 3 ? '…' : ''}).`,
        );
      const shortBy = new Map(short.map((x) => [x.lineId, x]));
      for (const r of open) {
        const q = picked.get(r.id)!;
        await tx
          .insert(pickingLines)
          .values({
            companyId: ctx.companyId,
            pickingId: id,
            documentId: r.documentId,
            lineId: r.lineId,
            productId: r.productId,
            ordered: r.ordered,
            reserved: r.quantity,
            picked: s4(q),
            shortage: shortBy.get(r.lineId)?.missing ?? '0',
            shortageAction: shortBy.has(r.lineId) ? (decision.get(r.lineId) ?? '') : '',
          })
          .onConflictDoNothing();
        // falta cancelada: deixa de estar pendente na encomenda
        if (shortBy.has(r.lineId) && decision.get(r.lineId) === 'CANCEL')
          await tx
            .update(documentLines)
            .set({
              cancelledQuantity: sql`${documentLines.cancelledQuantity} + ${shortBy.get(r.lineId)!.missing}`,
              cancelReason: `Falta no picking n.º ${list.number}`,
            })
            .where(eq(documentLines.id, r.lineId));
        // o que não foi encontrado deixa de estar reservado
        // nada encontrado: a linha volta a ficar à espera de stock (não vai para a fatura)
        await tx
          .update(stockReservations)
          .set({ pickedQuantity: q.gt(0) ? s4(q) : null, quantity: s4(q), updatedAt: new Date() })
          .where(eq(stockReservations.id, r.id));
      }
      // encomendas sem nada separado e sem nada pendente (tudo cancelado): ficam concluídas
      for (const docId of new Set(short.filter((x) => decision.get(x.lineId) === 'CANCEL').map((x) => x.documentId))) {
        const anyPicked = open.some((r) => r.documentId === docId && picked.get(r.id)!.gt(0));
        const pend = await this.inventory.pendingByLine(tx, docId);
        if (!anyPicked && ![...pend.values()].some((q) => q.gt(0))) {
          await this.inventory.releaseDocument(tx, docId);
          await tx.update(documents).set({ status: 'F' }).where(eq(documents.id, docId));
        }
      }
      await tx.update(pickingLists).set({ status: 'DONE', completedAt: new Date() }).where(eq(pickingLists.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'picking', entityId: id, data: { number: list.number, status: 'DONE' } }, tx);
      return { ok: true };
    });
  }

  /** Atribui a viatura à lista (antes de emitir as faturas ou guias). Devolve a verificação da carga. */
  async setVehicle(ctx: CompanyContext, user: AuthUser, id: string, vehicleId: string | null) {
    const [list] = await this.db
      .select()
      .from(pickingLists)
      .where(and(eq(pickingLists.companyId, ctx.companyId), eq(pickingLists.id, id)));
    if (!list) throw notFound('Lista de picking');
    if (list.status === 'CANCELLED') throw bad('Lista cancelada');
    if (vehicleId) {
      const [v] = await this.db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.companyId, ctx.companyId), eq(vehicles.id, vehicleId)));
      if (!v) throw notFound('Viatura');
      if (!v.active) throw bad('Viatura inativa');
    }
    await this.db.update(pickingLists).set({ vehicleId }).where(eq(pickingLists.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'picking', entityId: id, data: { number: list.number, vehicleId } });
    const p = await this.get(ctx.companyId, id);
    return { vehicle: p.vehicle, load: p.load };
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    return this.db.transaction(async (tx) => {
      const [list] = await tx
        .select()
        .from(pickingLists)
        .where(and(eq(pickingLists.companyId, ctx.companyId), eq(pickingLists.id, id)))
        .for('update');
      if (!list) throw notFound('Lista de picking');
      if (list.status !== 'OPEN') throw bad('Só se cancelam listas em preparação');
      await tx.update(pickingLists).set({ status: 'CANCELLED' }).where(eq(pickingLists.id, id));
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'picking', entityId: id, data: { number: list.number, status: 'CANCELLED' } },
        tx,
      );
      return { ok: true };
    });
  }
}

@Controller('picking')
export class PickingController {
  constructor(
    private readonly picking: PickingService,
    private readonly inventory: InventoryService,
  ) {}

  @Get('orders') orders(@Company() c: CompanyContext) {
    return this.picking.openOrders(c.companyId);
  }
  @Post('reserve') reserve(@Company() c: CompanyContext) {
    return this.inventory.reserveOpenOrders(c.companyId);
  }
  @Get() list(@Company() c: CompanyContext) {
    return this.picking.list(c.companyId);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.get(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CreatePickingDto) {
    return this.picking.create(c, u, dto);
  }
  @Post(':id/shortages') shortages(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompletePickingDto) {
    return this.picking.shortages(c, id, dto);
  }
  @Post(':id/complete') complete(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompletePickingDto) {
    return this.picking.complete(c, u, id, dto);
  }
  @Post(':id/invoice') invoice(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InvoicePickingDto) {
    return this.picking.invoice(c, u, id, dto);
  }
  @Put(':id/vehicle') vehicle(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VehicleDto) {
    return this.picking.setVehicle(c, u, id, dto.vehicleId ?? null);
  }
  @Get(':id/invoices') invoices(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.invoicesOf(c.companyId, id);
  }
  @Get(':id/invoices.pdf') async invoicesPdf(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const buf = await this.picking.invoicesPdf(c.companyId, u.id, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="faturas_picking_${id.slice(0, 8)}.pdf"`);
    res.send(buf);
  }
  @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.picking.cancel(c, u, id);
  }
}
