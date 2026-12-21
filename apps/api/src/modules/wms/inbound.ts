import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { type Tx } from '../../database/database.module';
import { wmsLots, wmsReceiptLines, wmsReceipts, wmsTasks, wmsYardVisits } from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { PurchasesService } from '../purchases/purchases.service';
import { iso, num, r2, WmsCore } from './core';

class ReceiptLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() orderLineId?: string | null;
  @IsNumberString() expectedQty: string;
  @IsOptional() @IsString() @MaxLength(40) lotCode?: string;
  @IsOptional() @IsString() @MaxLength(10) harvest?: string;
  @IsOptional() @IsDateString() expiryDate?: string | null;
}
class ReceiptDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() orderId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) asnRef?: string;
  @IsOptional() @IsString() @MaxLength(120) carrier?: string;
  @IsOptional() @IsString() @MaxLength(20) plate?: string;
  @IsOptional() @IsDateString() expectedDate?: string | null;
  @IsOptional() @IsInt() @Min(0) pallets?: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines?: ReceiptLineDto[];
}
class ScheduleDto {
  @IsDateString() scheduledAt: string;
  @IsOptional() @IsUUID() dockId?: string | null;
  @IsOptional() @IsInt() @Min(15) durationMin?: number;
}
class CheckLineDto {
  @IsUUID() id: string;
  @IsNumberString() receivedQty: string;
  @IsOptional() @IsNumberString() damagedQty?: string;
  @IsOptional() @IsString() @MaxLength(40) lotCode?: string;
  @IsOptional() @IsString() @MaxLength(10) harvest?: string;
  @IsOptional() @IsDateString() expiryDate?: string | null;
}
class CheckDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CheckLineDto) lines: CheckLineDto[];
  @IsOptional() @IsInt() @Min(0) pallets?: number;
}
class QcLineDto {
  @IsUUID() id: string;
  @IsIn(['OK', 'QUARENTENA', 'REJEITADO']) qcStatus: string;
  @IsOptional() @IsString() @MaxLength(200) qcNote?: string;
}
class QcDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => QcLineDto) lines: QcLineDto[];
  @IsOptional() @IsString() @MaxLength(1000) qcNotes?: string;
}
class PutawayDto {
  @IsUUID() warehouseId: string;
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() lotId?: string | null;
  @IsOptional() @IsUUID() fromBinId?: string | null;
  @IsUUID() toBinId: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsUUID() receiptLineId?: string | null;
  @IsOptional() @IsUUID() taskId?: string | null;
  @IsOptional() @IsUUID() operatorId?: string | null;
}
class CrossDockDto {
  @IsUUID() warehouseId: string;
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() lotId?: string | null;
  @IsNumberString() quantity: string;
  @IsOptional() @IsUUID() receiptLineId?: string | null;
}

export const RECEIPT_STATUS: Record<string, string> = {
  PREVISTA: 'Prevista',
  AGENDADA: 'Agendada',
  DESCARGA: 'Em descarga',
  CONFERIDA: 'Conferida',
  QUALIDADE: 'Controlo de qualidade',
  ARRUMACAO: 'Por arrumar',
  FECHADA: 'Fechada',
  ANULADA: 'Anulada',
};

@Injectable()
export class WmsInboundService {
  constructor(
    private readonly core: WmsCore,
    private readonly purchases: PurchasesService,
    private readonly inventory: InventoryService,
  ) {}

  async list(companyId: string, f: { status?: string; open?: string }) {
    return this.core.rows(sql`
      select r.id, r.number, r.status, r.asn_ref "asnRef", r.carrier, r.plate, r.expected_date "expectedDate", r.scheduled_at "scheduledAt",
        r.arrived_at "arrivedAt", r.checked_at "checkedAt", r.closed_at "closedAt", r.pallets, r.order_id "orderId", r.entry_id "entryId",
        w.code warehouse, su.name supplier, dk.code dock, o.full_number "order", e.full_number entry,
        (select count(*) from wms_receipt_lines l where l.receipt_id = r.id)::int lines,
        (select coalesce(sum(l.expected_qty), 0) from wms_receipt_lines l where l.receipt_id = r.id)::float expected,
        (select coalesce(sum(l.received_qty), 0) from wms_receipt_lines l where l.receipt_id = r.id)::float received,
        (select coalesce(sum(l.damaged_qty), 0) from wms_receipt_lines l where l.receipt_id = r.id)::float damaged,
        (select coalesce(sum(l.putaway_qty + l.cross_dock_qty), 0) from wms_receipt_lines l where l.receipt_id = r.id)::float stored
      from wms_receipts r join warehouses w on w.id = r.warehouse_id left join suppliers su on su.id = r.supplier_id
      left join wms_docks dk on dk.id = r.dock_id left join purchase_documents o on o.id = r.order_id left join purchase_documents e on e.id = r.entry_id
      where r.company_id = ${companyId}
        ${f.status ? sql`and r.status = ${f.status}` : sql``}
        ${f.open === '1' ? sql`and r.status not in ('FECHADA','ANULADA')` : sql``}
      order by coalesce(r.scheduled_at, r.expected_date::timestamptz, r.created_at) desc limit 500`);
  }

  async get(companyId: string, id: string) {
    const [r] = (await this.list(companyId, {})).filter((x: any) => x.id === id);
    const [head] = r
      ? [r]
      : await this.core.rows(sql`select r.*, w.code warehouse from wms_receipts r join warehouses w on w.id = r.warehouse_id where r.company_id = ${companyId} and r.id = ${id}`);
    if (!head) throw notFound('Receção');
    const [extra] = await this.core.rows(
      sql`select warehouse_id "warehouseId", supplier_id "supplierId", dock_id "dockId", qc_notes "qcNotes", notes from wms_receipts where id = ${id}`,
    );
    const lines = await this.core.rows(sql`
      select l.id, l.product_id "productId", p.code, p.description, p.unit, p.lot_control "lotControl", p.expiry_control "expiryControl",
        p.weight_kg::float "weightKg", l.order_line_id "orderLineId", l.expected_qty::float "expectedQty", l.received_qty::float "receivedQty",
        l.damaged_qty::float "damagedQty", l.lot_code "lotCode", l.harvest, l.expiry_date "expiryDate", l.lot_id "lotId", l.qc_status "qcStatus", l.qc_note "qcNote",
        l.putaway_qty::float "putawayQty", l.cross_dock_qty::float "crossDockQty", l.labels, p.barcode, p.units_per_pallet::float "unitsPerPallet"
      from wms_receipt_lines l join products p on p.id = l.product_id where l.receipt_id = ${id} order by l.sort_order, p.code`);
    return { ...head, ...extra, lines: lines.map((l: any) => ({ ...l, entered: this.entered(l) })) };
  }

  /** Quantidade que entra em stock: recebida, exceto se rejeitada no controlo de qualidade */
  private entered(l: { receivedQty: number | null; qcStatus: string }) {
    return l.qcStatus === 'REJEITADO' ? 0 : num(l.receivedQty);
  }

  /** Receções previstas: encomendas a fornecedores em aberto (ainda sem receção) e receções por concluir */
  async expected(companyId: string) {
    const orders = await this.core.rows(sql`
      select d.id, d.full_number number, d.supplier_id "supplierId", d.supplier_name supplier, d.date, d.expected_date "expectedDate", d.stage, d.tracking,
        d.warehouse_id "warehouseId", count(pl.id)::int lines, sum((pl.quantity - pl.received_qty) * pl.unit_factor)::float pending,
        sum((pl.quantity - pl.received_qty) * pl.unit_cost)::float value,
        (d.expected_date < current_date) late
      from purchase_documents d join purchase_lines pl on pl.document_id = d.id
      where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and coalesce(d.approval_status, 'A') <> 'R' and pl.quantity > pl.received_qty
        and not exists (select 1 from wms_receipts r where r.order_id = d.id and r.status not in ('FECHADA','ANULADA'))
      group by d.id order by d.expected_date nulls last, d.date`);
    const receipts = await this.list(companyId, { open: '1' });
    return { orders, receipts };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: ReceiptDto) {
    let lines = dto.lines ?? [];
    let supplierId = dto.supplierId ?? null;
    if (dto.orderId) {
      const [o] = await this.core.rows(
        sql`select id, supplier_id, expected_date, document_type, status from purchase_documents where company_id = ${ctx.companyId} and id = ${dto.orderId}`,
      );
      if (!o || o.document_type !== 'ECF') throw notFound('Encomenda a fornecedor');
      if (o.status !== 'N') throw bad('A encomenda já não está em aberto');
      supplierId = o.supplier_id;
      if (!lines.length)
        lines = (
          await this.core.rows(
            sql`select product_id, id, ((quantity - received_qty) * unit_factor)::text q from purchase_lines where document_id = ${o.id} and quantity > received_qty order by line_number`,
          )
        ).map((l: any) => ({ productId: l.product_id, orderLineId: l.id, expectedQty: l.q }));
      dto.expectedDate = dto.expectedDate ?? iso(o.expected_date) ?? null;
    }
    if (!lines.length) throw bad('A receção tem de ter pelo menos um artigo');
    return this.core.db.transaction(async (tx) => {
      const number = await this.core.nextNumber(tx, 'wms_receipts', ctx.companyId);
      const [r] = await tx
        .insert(wmsReceipts)
        .values({
          companyId: ctx.companyId,
          number,
          warehouseId: dto.warehouseId,
          supplierId,
          orderId: dto.orderId ?? null,
          asnRef: dto.asnRef ?? '',
          carrier: dto.carrier ?? '',
          plate: dto.plate ?? '',
          expectedDate: dto.expectedDate || null,
          pallets: dto.pallets ?? 0,
          notes: dto.notes ?? '',
          status: 'PREVISTA',
          createdBy: user.id,
        })
        .returning();
      await tx.insert(wmsReceiptLines).values(
        lines.map((l, i) => ({
          receiptId: r.id,
          productId: l.productId,
          orderLineId: l.orderLineId ?? null,
          expectedQty: dec(l.expectedQty).toString(),
          lotCode: l.lotCode ?? '',
          harvest: l.harvest ?? '',
          expiryDate: l.expiryDate || null,
          sortOrder: i + 1,
        })),
      );
      await this.core.log(ctx, user, 'CREATE', 'receipt', r.id, { number, asn: dto.asnRef, order: dto.orderId });
      return r;
    });
  }

  private async head(companyId: string, id: string, tx: Tx = this.core.db) {
    const [r] = await tx
      .select()
      .from(wmsReceipts)
      .where(and(eq(wmsReceipts.companyId, companyId), eq(wmsReceipts.id, id)));
    if (!r) throw notFound('Receção');
    return r;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: ReceiptDto) {
    const r = await this.head(ctx.companyId, id);
    if (!['PREVISTA', 'AGENDADA'].includes(r.status)) throw bad('Só se alteram receções ainda não descarregadas');
    await this.core.db.transaction(async (tx) => {
      await tx
        .update(wmsReceipts)
        .set({
          asnRef: dto.asnRef ?? r.asnRef,
          carrier: dto.carrier ?? r.carrier,
          plate: dto.plate ?? r.plate,
          expectedDate: dto.expectedDate ?? r.expectedDate,
          pallets: dto.pallets ?? r.pallets,
          notes: dto.notes ?? r.notes,
        })
        .where(eq(wmsReceipts.id, id));
      if (dto.lines?.length) {
        await tx.delete(wmsReceiptLines).where(eq(wmsReceiptLines.receiptId, id));
        await tx.insert(wmsReceiptLines).values(
          dto.lines.map((l, i) => ({
            receiptId: id,
            productId: l.productId,
            orderLineId: l.orderLineId ?? null,
            expectedQty: dec(l.expectedQty).toString(),
            lotCode: l.lotCode ?? '',
            harvest: l.harvest ?? '',
            expiryDate: l.expiryDate || null,
            sortOrder: i + 1,
          })),
        );
      }
    });
    await this.core.log(ctx, user, 'UPDATE', 'receipt', id, { asn: dto.asnRef });
    return this.get(ctx.companyId, id);
  }

  /** Agendamento: hora e cais; cria (ou atualiza) a visita no parque */
  async schedule(ctx: CompanyContext, user: AuthUser, id: string, dto: ScheduleDto) {
    const r = await this.head(ctx.companyId, id);
    if (!['PREVISTA', 'AGENDADA'].includes(r.status)) throw bad('A receção já chegou');
    await this.core.db.transaction(async (tx) => {
      await tx
        .update(wmsReceipts)
        .set({ scheduledAt: new Date(dto.scheduledAt), dockId: dto.dockId ?? null, status: 'AGENDADA' })
        .where(eq(wmsReceipts.id, id));
      const [v] = await tx.select().from(wmsYardVisits).where(eq(wmsYardVisits.receiptId, id));
      const [su] = await this.core.rows(sql`select name from suppliers where id = ${r.supplierId}`, tx);
      const visit = {
        scheduledAt: new Date(dto.scheduledAt),
        dockId: dto.dockId ?? null,
        durationMin: dto.durationMin ?? 60,
        plate: r.plate,
        carrier: r.carrier || su?.name || '',
      };
      if (v) await tx.update(wmsYardVisits).set(visit).where(eq(wmsYardVisits.id, v.id));
      else await tx.insert(wmsYardVisits).values({ ...visit, companyId: ctx.companyId, warehouseId: r.warehouseId, kind: 'DESCARGA', receiptId: id, notes: `Receção ${r.number}` });
    });
    await this.core.log(ctx, user, 'SCHEDULE', 'receipt', id, { at: dto.scheduledAt, dock: dto.dockId });
    return this.get(ctx.companyId, id);
  }

  /** Chegada: começa a descarga (e regista a entrada do veículo no parque) */
  async arrive(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.head(ctx.companyId, id);
    if (!['PREVISTA', 'AGENDADA'].includes(r.status)) throw bad('A descarga já começou');
    await this.core.db.transaction(async (tx) => {
      await tx.update(wmsReceipts).set({ status: 'DESCARGA', arrivedAt: new Date() }).where(eq(wmsReceipts.id, id));
      await tx
        .update(wmsYardVisits)
        .set({ status: 'CAIS', arrivedAt: sql`coalesce(arrived_at, now())`, dockedAt: new Date() })
        .where(and(eq(wmsYardVisits.receiptId, id), sql`status in ('AGENDADA','PARQUE')`));
    });
    await this.core.log(ctx, user, 'ARRIVE', 'receipt', id);
    return this.get(ctx.companyId, id);
  }

  /** Conferência: quantidades recebidas, danificadas e lotes */
  async check(ctx: CompanyContext, user: AuthUser, id: string, dto: CheckDto) {
    const r = await this.head(ctx.companyId, id);
    if (!['PREVISTA', 'AGENDADA', 'DESCARGA', 'CONFERIDA', 'QUALIDADE'].includes(r.status)) throw bad('A receção já deu entrada em stock');
    const s = await this.core.settings(ctx.companyId);
    const current = await this.get(ctx.companyId, id);
    for (const l of dto.lines) {
      const cur = current.lines.find((x: any) => x.id === l.id);
      if (!cur) throw notFound('Linha da receção');
      if (num(l.damagedQty) > num(l.receivedQty)) throw bad(`${cur.code}: os danificados não podem ser mais do que os recebidos`);
      if (cur.lotControl && num(l.receivedQty) > 0 && !(l.lotCode ?? cur.lotCode)) throw bad(`${cur.code}: indique o lote (o artigo tem controlo de lotes)`);
      if (cur.expiryControl && num(l.receivedQty) > 0 && !(l.expiryDate ?? cur.expiryDate)) throw bad(`${cur.code}: indique a validade`);
    }
    const anyDamaged = dto.lines.some((l) => num(l.damagedQty) > 0);
    const status = s.rules.quarantineOnReceipt || anyDamaged ? 'QUALIDADE' : 'CONFERIDA';
    await this.core.db.transaction(async (tx) => {
      for (const l of dto.lines)
        await tx
          .update(wmsReceiptLines)
          .set({
            receivedQty: dec(l.receivedQty).toString(),
            damagedQty: dec(l.damagedQty).toString(),
            ...(l.lotCode != null ? { lotCode: l.lotCode.trim() } : {}),
            ...(l.harvest != null ? { harvest: l.harvest.trim() } : {}),
            ...(l.expiryDate !== undefined ? { expiryDate: l.expiryDate || null } : {}),
            qcStatus: num(l.damagedQty) > 0 ? 'QUARENTENA' : 'OK',
          })
          .where(and(eq(wmsReceiptLines.id, l.id), eq(wmsReceiptLines.receiptId, id)));
      await tx
        .update(wmsReceipts)
        .set({ status, checkedAt: new Date(), arrivedAt: r.arrivedAt ?? new Date(), ...(dto.pallets != null ? { pallets: dto.pallets } : {}) })
        .where(eq(wmsReceipts.id, id));
    });
    await this.core.log(ctx, user, 'CHECK', 'receipt', id, { lines: dto.lines.length, status });
    return this.get(ctx.companyId, id);
  }

  async qc(ctx: CompanyContext, user: AuthUser, id: string, dto: QcDto) {
    const r = await this.head(ctx.companyId, id);
    if (!['CONFERIDA', 'QUALIDADE'].includes(r.status)) throw bad('O controlo de qualidade faz-se depois da conferência e antes da entrada');
    await this.core.db.transaction(async (tx) => {
      for (const l of dto.lines)
        await tx
          .update(wmsReceiptLines)
          .set({ qcStatus: l.qcStatus, qcNote: l.qcNote ?? '' })
          .where(and(eq(wmsReceiptLines.id, l.id), eq(wmsReceiptLines.receiptId, id)));
      await tx
        .update(wmsReceipts)
        .set({ status: 'CONFERIDA', qcNotes: dto.qcNotes ?? r.qcNotes })
        .where(eq(wmsReceipts.id, id));
    });
    await this.core.log(ctx, user, 'QC', 'receipt', id, { lines: dto.lines.map((l) => `${l.id}:${l.qcStatus}`) });
    return this.get(ctx.companyId, id);
  }

  /**
   * Dar entrada em stock: gera a guia de receção (VGR) a partir da encomenda — ou sem encomenda —,
   * cria os lotes, separa o que vai para quarentena e cria as tarefas de arrumação.
   */
  async receive(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.head(ctx.companyId, id);
    if (r.status !== 'CONFERIDA') throw bad(r.status === 'QUALIDADE' ? 'Falta o controlo de qualidade' : 'A receção tem de estar conferida');
    if (!r.supplierId) throw bad('Indique o fornecedor da receção');
    const rec = await this.get(ctx.companyId, id);
    const lines = rec.lines.filter((l: any) => l.entered > 0);
    if (!lines.length) throw bad('Não há quantidades para dar entrada');
    const s = await this.core.settings(ctx.companyId);
    // agrupa por artigo/linha de encomenda (vários lotes da mesma linha somam)
    const byLine = new Map<string, { productId: string; orderLineId: string | null; q: Decimal; expected: Decimal }>();
    for (const l of rec.lines as any[]) {
      const k = l.orderLineId ?? l.productId;
      const e = byLine.get(k) ?? { productId: l.productId, orderLineId: l.orderLineId, q: new Decimal(0), expected: new Decimal(0) };
      e.q = e.q.plus(l.entered);
      e.expected = e.expected.plus(l.expectedQty);
      byLine.set(k, e);
    }
    const entry = await this.core.db.transaction(async (tx) => {
      const costs = await this.core.rows<{ id: string; last_cost: string; unit: string }>(
        sql`select id, last_cost, unit from products where id in (${sql.join(
          [...byLine.values()].map((e) => sql`${e.productId}`),
          sql`, `,
        )})`,
        tx,
      );
      const doc = await this.purchases.issue(
        ctx,
        user,
        {
          documentType: 'VGR',
          supplierId: r.supplierId!,
          supplierReference: r.asnRef || `Receção WMS ${r.number}`,
          originId: r.orderId ?? null,
          warehouseId: r.warehouseId,
          notes: `Receção WMS n.º ${r.number}`,
          lines: [...byLine.values()]
            .filter((e) => e.q.gt(0))
            .map((e) => ({
              productId: e.productId,
              quantity: e.q.toString(),
              ...(e.orderLineId
                ? {
                    originLineId: e.orderLineId,
                    documentQuantity: e.expected.toString(),
                    ...(e.q.lt(e.expected) ? { differenceReason: 'Em falta' } : e.q.gt(e.expected) ? { differenceReason: 'A mais' } : {}),
                  }
                : { unit: costs.find((c) => c.id === e.productId)?.unit, unitCost: costs.find((c) => c.id === e.productId)?.last_cost ?? '0' }),
            })),
        } as any,
        tx,
      );
      await tx
        .update(wmsReceipts)
        .set({ entryId: (doc as any).id, status: 'ARRUMACAO' })
        .where(eq(wmsReceipts.id, id));
      return doc as any;
    });
    // as entradas passam para a receção (por arrumar); depois atribuem-se os lotes e a quarentena
    await this.core.sync(ctx.companyId);
    await this.core.db.transaction(async (tx) => {
      const recBin = await this.core.specialBin(tx, ctx.companyId, r.warehouseId, 'REC');
      const quaBin = await this.core.specialBin(tx, ctx.companyId, r.warehouseId, 'QUA');
      for (const l of lines) {
        let lotId: string | null = null;
        if (l.lotCode) {
          const [lot] = await tx
            .insert(wmsLots)
            .values({
              companyId: ctx.companyId,
              productId: l.productId,
              code: l.lotCode,
              harvest: l.harvest ?? '',
              expiryDate: l.expiryDate || null,
              supplierId: r.supplierId,
              receiptId: r.id,
              status: l.qcStatus === 'QUARENTENA' ? 'QUARENTENA' : 'LIBERADO',
            })
            .onConflictDoUpdate({
              target: [wmsLots.companyId, wmsLots.productId, wmsLots.code],
              set: { harvest: l.harvest || sql`wms_lots.harvest`, expiryDate: l.expiryDate || sql`wms_lots.expiry_date` } as any,
            })
            .returning();
          lotId = lot.id;
          await tx.update(wmsReceiptLines).set({ lotId }).where(eq(wmsReceiptLines.id, l.id));
          await this.core.takeStock(tx, { binId: recBin.id, productId: l.productId, lotId: null, quantity: l.entered });
          await this.core.addStock(tx, { companyId: ctx.companyId, warehouseId: r.warehouseId, binId: recBin.id, productId: l.productId, lotId, quantity: l.entered });
        }
        // danificados (e linhas em quarentena) vão para a quarentena
        const toQua = l.qcStatus === 'QUARENTENA' ? (num(l.damagedQty) > 0 && s.automations.quarantineDamaged ? num(l.damagedQty) : l.entered) : 0;
        if (toQua > 0)
          await this.core.move(
            ctx.companyId,
            user,
            { fromBinId: recBin.id, toBinId: quaBin.id, productId: l.productId, lotId, quantity: toQua, kind: 'QUARENTENA', reference: `Receção ${r.number}` },
            tx,
          );
        const forPutaway = l.entered - toQua;
        if (forPutaway > 0 && s.automations.putawayTasksOnReceipt) {
          const sug = await this.core.suggestBin(ctx.companyId, l.productId, r.warehouseId, forPutaway, undefined, tx);
          await tx.insert(wmsTasks).values({
            companyId: ctx.companyId,
            warehouseId: r.warehouseId,
            kind: 'ARRUMACAO',
            title: `Arrumar ${l.code} × ${forPutaway}${l.lotCode ? ` (lote ${l.lotCode})` : ''}${sug ? ` em ${sug.code}` : ''}`,
            refType: 'RECEIPT_LINE',
            refId: l.id,
            productId: l.productId,
            lotId,
            fromBinId: recBin.id,
            toBinId: sug?.binId ?? null,
            quantity: String(forPutaway),
            priority: 2,
            createdBy: user.id,
          });
        }
      }
    });
    await this.core.log(ctx, user, 'RECEIVE', 'receipt', id, { entry: entry?.fullNumber });
    return this.get(ctx.companyId, id);
  }

  /** Stock à espera de arrumação (zona de receção de todos os armazéns), com a posição sugerida */
  async putawayQueue(companyId: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select bs.id, bs.warehouse_id "warehouseId", w.code warehouse, bs.bin_id "binId", b.code bin, bs.product_id "productId", p.code, p.description, p.unit,
        bs.lot_id "lotId", l.code lot, l.expiry_date "expiryDate", bs.quantity::float quantity, bs.received_at "receivedAt", (current_date - bs.received_at)::int days,
        (select t.id from wms_tasks t where t.kind = 'ARRUMACAO' and t.status not in ('CONCLUIDA','ANULADA') and t.product_id = bs.product_id
           and t.lot_id is not distinct from bs.lot_id and t.warehouse_id = bs.warehouse_id limit 1) "taskId",
        (select rl.id from wms_receipt_lines rl join wms_receipts r on r.id = rl.receipt_id where r.warehouse_id = bs.warehouse_id and r.status = 'ARRUMACAO'
           and rl.product_id = bs.product_id and rl.lot_id is not distinct from bs.lot_id limit 1) "receiptLineId"
      from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id join products p on p.id = bs.product_id join warehouses w on w.id = bs.warehouse_id
      left join wms_lots l on l.id = bs.lot_id
      where bs.company_id = ${companyId} and b.code = 'REC' and bs.quantity > 0 order by bs.received_at, p.code`);
    const out = [];
    for (const r of rows as any[]) out.push({ ...r, suggestion: await this.core.suggestBin(companyId, r.productId, r.warehouseId, r.quantity) });
    return out;
  }

  /** Arrumação: da receção (ou outra posição) para a posição final */
  async putaway(ctx: CompanyContext, user: AuthUser, dto: PutawayDto) {
    return this.core.db.transaction(async (tx) => {
      const from = dto.fromBinId ? await this.core.bin(ctx.companyId, dto.fromBinId, tx) : await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'REC');
      const res = await this.core.move(
        ctx.companyId,
        user,
        {
          fromBinId: from.id,
          toBinId: dto.toBinId,
          productId: dto.productId,
          lotId: dto.lotId ?? null,
          quantity: dto.quantity,
          kind: 'ARRUMACAO',
          taskId: dto.taskId,
          operatorId: dto.operatorId,
        },
        tx,
      );
      if (dto.receiptLineId) await this.addStored(tx, dto.receiptLineId, dto.quantity, 'putaway');
      if (dto.taskId)
        await tx
          .update(wmsTasks)
          .set({
            status: 'CONCLUIDA',
            doneAt: new Date(),
            toBinId: dto.toBinId,
            startedAt: sql`coalesce(started_at, now())`,
            operatorId: dto.operatorId ?? sql`operator_id`,
          } as any)
          .where(and(eq(wmsTasks.id, dto.taskId), eq(wmsTasks.companyId, ctx.companyId)));
      return res;
    });
  }

  /** Atualiza o arrumado de uma linha e fecha a receção quando tudo estiver arrumado */
  private async addStored(tx: Tx, lineId: string, q: string, kind: 'putaway' | 'crossdock') {
    const col = kind === 'putaway' ? sql.raw('putaway_qty') : sql.raw('cross_dock_qty');
    const [l] = await this.core.rows<{ receipt_id: string }>(sql`update wms_receipt_lines set ${col} = ${col} + ${q} where id = ${lineId} returning receipt_id`, tx);
    if (!l) return;
    const [{ left }] = await this.core.rows<{ left: number }>(
      sql`select count(*)::int "left" from wms_receipt_lines where receipt_id = ${l.receipt_id} and qc_status <> 'REJEITADO'
          and coalesce(received_qty, 0) - (case when qc_status = 'QUARENTENA' then case when damaged_qty > 0 then damaged_qty else coalesce(received_qty, 0) end else 0 end) - putaway_qty - cross_dock_qty > 0.0001`,
      tx,
    );
    if (!left)
      await tx
        .update(wmsReceipts)
        .set({ status: 'FECHADA', closedAt: new Date() })
        .where(and(eq(wmsReceipts.id, l.receipt_id), eq(wmsReceipts.status, 'ARRUMACAO')));
  }

  /** Cross-docking: mercadoria acabada de chegar com encomendas de clientes à espera */
  async crossDockCandidates(companyId: string) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      with backorders as (
        select l.product_id, sum(l.quantity * l.unit_factor - coalesce(r.quantity, 0) - coalesce(dn.q, 0))::float waiting,
          string_agg(distinct d.full_number, ', ') orders, string_agg(distinct d.customer_name, ', ') customers, min(d.date) since
        from document_lines l join documents d on d.id = l.document_id
        left join stock_reservations r on r.line_id = l.id
        left join (select l2.origin_line_id id, sum(l2.quantity * l2.unit_factor) q from document_lines l2 join documents c on c.id = l2.document_id
                   where c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR') and l2.origin_line_id is not null group by 1) dn on dn.id = l.id
        where d.company_id = ${companyId} and d.document_type = 'NE' and d.status = 'N' and l.product_id is not null
          and l.quantity * l.unit_factor - coalesce(r.quantity, 0) - coalesce(dn.q, 0) > 0
        group by 1)
      select bs.warehouse_id "warehouseId", w.code warehouse, bs.product_id "productId", p.code, p.description, p.unit, bs.lot_id "lotId", lt.code lot,
        bs.quantity::float available, bo.waiting, least(bs.quantity, bo.waiting)::float suggested, bo.orders, bo.customers, bo.since,
        (select rl.id from wms_receipt_lines rl join wms_receipts r on r.id = rl.receipt_id where r.warehouse_id = bs.warehouse_id and r.status = 'ARRUMACAO'
           and rl.product_id = bs.product_id and rl.lot_id is not distinct from bs.lot_id limit 1) "receiptLineId"
      from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id join backorders bo on bo.product_id = bs.product_id
      join products p on p.id = bs.product_id join warehouses w on w.id = bs.warehouse_id left join wms_lots lt on lt.id = bs.lot_id
      where bs.company_id = ${companyId} and b.code = 'REC' and bs.quantity > 0 order by bo.since`);
  }

  async crossDock(ctx: CompanyContext, user: AuthUser, dto: CrossDockDto) {
    await this.core.db.transaction(async (tx) => {
      const rec = await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'REC');
      const exp = await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'EXP');
      await this.core.move(
        ctx.companyId,
        user,
        { fromBinId: rec.id, toBinId: exp.id, productId: dto.productId, lotId: dto.lotId ?? null, quantity: dto.quantity, kind: 'CROSSDOCK', reference: 'Cross-docking' },
        tx,
      );
      if (dto.receiptLineId) await this.addStored(tx, dto.receiptLineId, dto.quantity, 'crossdock');
    });
    // reserva o stock que chegou para as encomendas em espera
    await this.inventory.reserveOpenOrders(ctx.companyId);
    return { ok: true };
  }

  /** Etiquetas de palete/caixa de uma receção (código SSCC interno por linha) */
  async labels(ctx: CompanyContext, id: string) {
    const r = await this.get(ctx.companyId, id);
    const out = [] as any[];
    for (const l of r.lines as any[]) {
      const q = num(l.entered || l.receivedQty || l.expectedQty);
      const per = l.unitsPerPallet > 0 ? l.unitsPerPallet : q;
      const n = Math.max(1, Math.ceil(q / (per || 1)));
      for (let i = 0; i < n; i++)
        out.push({
          sscc: `${String(r.number).padStart(6, '0')}${String(l.code).replace(/\W/g, '').slice(0, 8).padEnd(8, '0')}${String(i + 1).padStart(3, '0')}`,
          code: l.code,
          description: l.description,
          barcode: l.barcode,
          lot: l.lotCode,
          harvest: l.harvest,
          expiryDate: l.expiryDate,
          quantity: i < n - 1 ? per : r2(q - per * (n - 1)),
          unit: l.unit,
          receipt: r.number,
          supplier: r.supplier,
          index: `${i + 1}/${n}`,
        });
      await this.core.db.update(wmsReceiptLines).set({ labels: n }).where(eq(wmsReceiptLines.id, l.id));
    }
    return { receipt: r.number, date: todayIso(), labels: out };
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.head(ctx.companyId, id);
    if (['ARRUMACAO', 'FECHADA'].includes(r.status)) throw bad('A receção já deu entrada em stock: anule a guia de receção nas compras');
    await this.core.db.update(wmsReceipts).set({ status: 'ANULADA' }).where(eq(wmsReceipts.id, id));
    await this.core.db
      .update(wmsYardVisits)
      .set({ status: 'ANULADA' })
      .where(and(eq(wmsYardVisits.receiptId, id), eq(wmsYardVisits.status, 'AGENDADA')));
    await this.core.log(ctx, user, 'CANCEL', 'receipt', id);
    return { ok: true };
  }
}

const M = 'MANAGER';

@Controller('wms/inbound')
export class WmsInboundController {
  constructor(private readonly svc: WmsInboundService) {}
  @Get('receipts') list(@Company() c: CompanyContext, @Query('status') s?: string, @Query('open') o?: string) {
    return this.svc.list(c.companyId, { status: s, open: o });
  }
  @Get('expected') expected(@Company() c: CompanyContext) {
    return this.svc.expected(c.companyId);
  }
  @Get('putaway') putawayQueue(@Company() c: CompanyContext) {
    return this.svc.putawayQueue(c.companyId);
  }
  @Post('putaway') putaway(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: PutawayDto) {
    return this.svc.putaway(c, u, d);
  }
  @Get('cross-dock') crossDockCandidates(@Company() c: CompanyContext) {
    return this.svc.crossDockCandidates(c.companyId);
  }
  @Post('cross-dock') crossDock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: CrossDockDto) {
    return this.svc.crossDock(c, u, d);
  }
  @Get('receipts/:id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get('receipts/:id/labels') labels(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.labels(c, id);
  }
  @Post('receipts') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: ReceiptDto) {
    return this.svc.create(c, u, d);
  }
  @Put('receipts/:id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: ReceiptDto) {
    return this.svc.update(c, u, id, d);
  }
  @Post('receipts/:id/schedule') schedule(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: ScheduleDto) {
    return this.svc.schedule(c, u, id, d);
  }
  @Post('receipts/:id/arrive') arrive(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.arrive(c, u, id);
  }
  @Post('receipts/:id/check') check(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: CheckDto) {
    return this.svc.check(c, u, id, d);
  }
  @Post('receipts/:id/qc') qc(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: QcDto) {
    return this.svc.qc(c, u, id, d);
  }
  @Roles(M) @Post('receipts/:id/receive') receive(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.receive(c, u, id);
  }
  @Roles(M) @Post('receipts/:id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c, u, id);
  }
}
