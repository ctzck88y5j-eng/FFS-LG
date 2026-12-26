import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { stockLevels, wmsTasks, wmsTransfers } from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { num, WmsCore } from './core';

class TransferLineDto {
  @IsUUID() productId: string;
  @IsNumberString() quantity: string;
}
class TransferDto {
  @IsUUID() fromWarehouseId: string;
  @IsUUID() toWarehouseId: string;
  @IsOptional() @IsDateString() expectedDate?: string | null;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines: TransferLineDto[];
}
class ReceiveTransferDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines?: TransferLineDto[];
}
class BinMoveDto {
  @IsUUID() fromBinId: string;
  @IsUUID() toBinId: string;
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() lotId?: string | null;
  @IsNumberString() quantity: string;
  @IsOptional() @IsUUID() taskId?: string | null;
  @IsOptional() @IsUUID() operatorId?: string | null;
}

@Injectable()
export class WmsInternalService {
  constructor(
    private readonly core: WmsCore,
    private readonly inventory: InventoryService,
  ) {}

  // ───── transferências entre armazéns ─────

  async transfers(companyId: string) {
    return this.core.rows(sql`
      select t.id, t.number, t.status, t.expected_date "expectedDate", t.shipped_at "shippedAt", t.received_at "receivedAt", t.created_at "createdAt", t.notes,
        t.from_warehouse_id "fromWarehouseId", t.to_warehouse_id "toWarehouseId", fw.code "from", tw.code "to", v.plate vehicle,
        (select json_agg(json_build_object('productId', p.id, 'code', p.code, 'description', p.description, 'unit', p.unit,
                 'quantity', (x->>'quantity')::float, 'received', (x->>'received')::float))
           from jsonb_array_elements(t.lines) x join products p on p.id = (x->>'productId')::uuid) lines
      from wms_transfers t join warehouses fw on fw.id = t.from_warehouse_id join warehouses tw on tw.id = t.to_warehouse_id
      left join vehicles v on v.id = t.vehicle_id
      where t.company_id = ${companyId} order by t.number desc limit 300`);
  }

  async createTransfer(ctx: CompanyContext, user: AuthUser, dto: TransferDto) {
    if (dto.fromWarehouseId === dto.toWarehouseId) throw bad('Armazéns de origem e destino iguais');
    for (const l of dto.lines) if (dec(l.quantity).lte(0)) throw bad('As quantidades têm de ser positivas');
    return this.core.db.transaction(async (tx) => {
      const number = await this.core.nextNumber(tx, 'wms_transfers', ctx.companyId);
      const [t] = await tx
        .insert(wmsTransfers)
        .values({
          companyId: ctx.companyId,
          number,
          fromWarehouseId: dto.fromWarehouseId,
          toWarehouseId: dto.toWarehouseId,
          expectedDate: dto.expectedDate || null,
          vehicleId: dto.vehicleId ?? null,
          notes: dto.notes ?? '',
          lines: dto.lines.map((l) => ({ productId: l.productId, quantity: dec(l.quantity).toString() })),
          createdBy: user.id,
        })
        .returning();
      await tx.insert(wmsTasks).values({
        companyId: ctx.companyId,
        warehouseId: dto.fromWarehouseId,
        kind: 'PICKING',
        title: `Preparar transferência ${number} (${dto.lines.length} artigos)`,
        refType: 'TRANSFER',
        refId: t.id,
        lines: dto.lines.length,
        createdBy: user.id,
      });
      await this.core.log(ctx, user, 'CREATE', 'transfer', t.id, { number });
      return t;
    });
  }

  private async transfer(companyId: string, id: string) {
    const [t] = await this.core.db
      .select()
      .from(wmsTransfers)
      .where(and(eq(wmsTransfers.companyId, companyId), eq(wmsTransfers.id, id)));
    if (!t) throw notFound('Transferência');
    return t;
  }

  /** Expedir: sai do armazém de origem e fica em trânsito */
  async shipTransfer(ctx: CompanyContext, user: AuthUser, id: string) {
    const t = await this.transfer(ctx.companyId, id);
    if (t.status !== 'PREPARACAO') throw bad('A transferência já foi expedida');
    await this.core.db.transaction(async (tx) => {
      const [to] = await this.core.rows(sql`select code from warehouses where id = ${t.toWarehouseId}`, tx);
      for (const l of t.lines)
        await this.inventory.applyMovement(tx, {
          companyId: ctx.companyId,
          productId: l.productId,
          warehouseId: t.fromWarehouseId,
          date: todayIso(),
          type: 'TRANSFER',
          quantity: dec(l.quantity).neg(),
          transferId: t.id,
          reference: `Transf. ${t.number} em trânsito para ${to?.code}`,
          userId: user.id,
        });
      await tx.update(wmsTransfers).set({ status: 'TRANSITO', shippedAt: new Date() }).where(eq(wmsTransfers.id, id));
      await tx
        .update(wmsTasks)
        .set({ status: 'CONCLUIDA', doneAt: new Date() })
        .where(and(eq(wmsTasks.refType, 'TRANSFER'), eq(wmsTasks.refId, id), sql`status not in ('CONCLUIDA','ANULADA')`));
    });
    await this.core.log(ctx, user, 'SHIP', 'transfer', id, { number: t.number });
    return { ok: true };
  }

  /** Receber no destino (as quantidades podem diferir: o que falta fica registado) */
  async receiveTransfer(ctx: CompanyContext, user: AuthUser, id: string, dto: ReceiveTransferDto) {
    const t = await this.transfer(ctx.companyId, id);
    if (t.status !== 'TRANSITO') throw bad('A transferência não está em trânsito');
    const lines = t.lines.map((l) => ({ ...l, received: dto.lines?.find((x) => x.productId === l.productId)?.quantity ?? l.quantity }));
    await this.core.db.transaction(async (tx) => {
      const [from] = await this.core.rows(sql`select code from warehouses where id = ${t.fromWarehouseId}`, tx);
      for (const l of lines)
        if (dec(l.received).gt(0))
          await this.inventory.applyMovement(tx, {
            companyId: ctx.companyId,
            productId: l.productId,
            warehouseId: t.toWarehouseId,
            date: todayIso(),
            type: 'TRANSFER',
            quantity: dec(l.received),
            transferId: t.id,
            reference: `Transf. ${t.number} de ${from?.code}`,
            userId: user.id,
          });
      await tx.update(wmsTransfers).set({ status: 'RECEBIDA', receivedAt: new Date(), lines }).where(eq(wmsTransfers.id, id));
    });
    await this.core.log(ctx, user, 'RECEIVE', 'transfer', id, { number: t.number, short: lines.filter((l) => dec(l.received).lt(l.quantity)).length });
    return { ok: true };
  }

  async cancelTransfer(ctx: CompanyContext, user: AuthUser, id: string) {
    const t = await this.transfer(ctx.companyId, id);
    if (t.status !== 'PREPARACAO') throw bad('Só se anula antes de expedir');
    await this.core.db.update(wmsTransfers).set({ status: 'ANULADA' }).where(eq(wmsTransfers.id, id));
    await this.core.db
      .update(wmsTasks)
      .set({ status: 'ANULADA' })
      .where(and(eq(wmsTasks.refType, 'TRANSFER'), eq(wmsTasks.refId, id)));
    await this.core.log(ctx, user, 'CANCEL', 'transfer', id);
    return { ok: true };
  }

  // ───── transferências entre posições ─────

  async binMove(ctx: CompanyContext, user: AuthUser, dto: BinMoveDto) {
    const res = await this.core.db.transaction(async (tx) => {
      const r = await this.core.move(ctx.companyId, user, { ...dto, kind: 'MOVIMENTO' }, tx);
      if (dto.taskId)
        await tx
          .update(wmsTasks)
          .set({ status: 'CONCLUIDA', doneAt: new Date(), startedAt: sql`coalesce(started_at, now())` } as any)
          .where(and(eq(wmsTasks.id, dto.taskId), eq(wmsTasks.companyId, ctx.companyId)));
      return r;
    });
    return res;
  }

  // ───── reposição das posições de picking ─────

  /**
   * Posições de picking (com artigo fixo) abaixo do ponto de reposição, e de onde repor (reserva, pela rotação).
   * Ponto de reposição: mínimo da posição, ou a % configurada do máximo.
   */
  async replenishment(companyId: string) {
    await this.core.sync(companyId);
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows(sql`
      select b.id "binId", b.code bin, b.warehouse_id "warehouseId", w.code warehouse, p.id "productId", p.code, p.description, p.unit,
        b.min_qty::float "minQty", b.max_qty::float "maxQty",
        coalesce((select sum(bs.quantity) from wms_bin_stock bs where bs.bin_id = b.id and bs.product_id = p.id), 0)::float current,
        coalesce((select sum(bs.quantity) from wms_bin_stock bs join wms_bins b2 on b2.id = bs.bin_id left join wms_zones z2 on z2.id = b2.zone_id
                  where bs.product_id = p.id and bs.warehouse_id = b.warehouse_id and bs.bin_id <> b.id and not b2.blocked
                    and coalesce(z2.type, '') not in ('QUARENTENA','DEVOLUCOES','EXPEDICAO')), 0)::float reserve,
        coalesce((select sum(r.quantity) from stock_reservations r where r.product_id = p.id and r.warehouse_id = b.warehouse_id), 0)::float reserved,
        (select t.id from wms_tasks t where t.kind = 'REPOSICAO' and t.to_bin_id = b.id and t.status not in ('CONCLUIDA','ANULADA') limit 1) "taskId"
      from wms_bins b join products p on p.id = b.fixed_product_id join warehouses w on w.id = b.warehouse_id
      where b.company_id = ${companyId} and b.active and not b.blocked order by w.code, b.pick_seq`);
    return rows
      .map((r: any) => {
        const max = r.maxQty || Math.max(r.minQty * 3, r.current, 1);
        const point = r.minQty || (max * s.rules.replenishAtPct) / 100;
        const need = Math.max(0, max - r.current);
        return { ...r, point, max, need: Math.min(need, r.reserve), urgent: r.current < r.reserved || r.current <= 0, due: r.current <= point && r.reserve > 0 };
      })
      .filter((r: any) => r.due || r.taskId);
  }

  /** Cria as tarefas de reposição (origem pela rotação) para as posições em falta */
  async createReplenishment(ctx: CompanyContext, user: AuthUser) {
    const due = (await this.replenishment(ctx.companyId)).filter((r: any) => r.due && !r.taskId && r.need > 0);
    let n = 0;
    await this.core.db.transaction(async (tx) => {
      for (const r of due) {
        const picks = await this.core.allocate(tx, ctx.companyId, r.productId, r.warehouseId, r.need, undefined, [r.binId]);
        for (const p of picks) {
          const [from] = await this.core.rows(sql`select code from wms_bins where id = ${p.binId}`, tx);
          await tx.insert(wmsTasks).values({
            companyId: ctx.companyId,
            warehouseId: r.warehouseId,
            kind: 'REPOSICAO',
            title: `Repor ${r.code} × ${p.quantity.toNumber()} de ${from?.code} para ${r.bin}`,
            priority: r.urgent ? 1 : 2,
            refType: 'BIN',
            refId: r.binId,
            productId: r.productId,
            lotId: p.lotId,
            fromBinId: p.binId,
            toBinId: r.binId,
            quantity: p.quantity.toString(),
            createdBy: user.id,
          });
          n++;
        }
      }
    });
    await this.core.log(ctx, user, 'CREATE', 'replenishment', ctx.companyId, { tasks: n });
    return { tasks: n };
  }

  /** Executa uma tarefa de reposição/arrumação/movimento com a quantidade da tarefa */
  async executeTask(ctx: CompanyContext, user: AuthUser, taskId: string, quantity?: string) {
    const [t] = await this.core.db
      .select()
      .from(wmsTasks)
      .where(and(eq(wmsTasks.companyId, ctx.companyId), eq(wmsTasks.id, taskId)));
    if (!t) throw notFound('Tarefa');
    if (!t.fromBinId || !t.toBinId || !t.productId) throw bad('Esta tarefa não é um movimento entre posições');
    if (['CONCLUIDA', 'ANULADA'].includes(t.status)) throw bad('A tarefa já está fechada');
    return this.core.db.transaction(async (tx) => {
      const kind = t.kind === 'REPOSICAO' ? 'REPOSICAO' : t.kind === 'ARRUMACAO' ? 'ARRUMACAO' : 'MOVIMENTO';
      const r = await this.core.move(
        ctx.companyId,
        user,
        { fromBinId: t.fromBinId!, toBinId: t.toBinId!, productId: t.productId!, lotId: t.lotId, quantity: quantity ?? t.quantity, kind, taskId: t.id, operatorId: t.operatorId },
        tx,
      );
      if (t.kind === 'ARRUMACAO' && t.refType === 'RECEIPT_LINE' && t.refId)
        await tx.execute(sql`update wms_receipt_lines set putaway_qty = putaway_qty + ${quantity ?? t.quantity} where id = ${t.refId}`);
      await tx
        .update(wmsTasks)
        .set({ status: 'CONCLUIDA', doneAt: new Date(), startedAt: sql`coalesce(started_at, now())` } as any)
        .where(eq(wmsTasks.id, t.id));
      // fecha a receção quando já não há nada por arrumar
      if (t.kind === 'ARRUMACAO' && t.refType === 'RECEIPT_LINE')
        await tx.execute(sql`update wms_receipts r set status = 'FECHADA', closed_at = now() where r.status = 'ARRUMACAO'
          and r.id = (select receipt_id from wms_receipt_lines where id = ${t.refId})
          and not exists (select 1 from wms_tasks x join wms_receipt_lines l on l.id = x.ref_id where l.receipt_id = r.id and x.kind = 'ARRUMACAO' and x.status not in ('CONCLUIDA','ANULADA'))`);
      return r;
    });
  }

  // ───── movimentos e ajustamentos, histórico ─────

  async history(companyId: string, f: { productId?: string; kind?: string; from?: string; to?: string; binId?: string; q?: string }) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select m.id, m.created_at at, m.kind, m.quantity::float quantity, m.reference, p.code, p.description, p.unit,
        l.code lot, fb.code "from", tb.code "to", w.code warehouse, d.full_number document, o.name operator, u.name "user"
      from wms_moves m join products p on p.id = m.product_id left join wms_lots l on l.id = m.lot_id
      left join wms_bins fb on fb.id = m.from_bin_id left join wms_bins tb on tb.id = m.to_bin_id left join warehouses w on w.id = m.warehouse_id
      left join documents d on d.id = m.document_id left join wms_operators o on o.id = m.operator_id left join users u on u.id = m.user_id
      where m.company_id = ${companyId}
        ${f.productId ? sql`and m.product_id = ${f.productId}` : sql``}
        ${f.kind ? sql`and m.kind = ${f.kind}` : sql``}
        ${f.binId ? sql`and (m.from_bin_id = ${f.binId} or m.to_bin_id = ${f.binId})` : sql``}
        ${f.from ? sql`and m.created_at >= ${f.from}::date` : sql``}
        ${f.to ? sql`and m.created_at < ${f.to}::date + 1` : sql``}
        ${f.q ? sql`and (p.code ilike ${'%' + f.q + '%'} or p.description ilike ${'%' + f.q + '%'} or m.reference ilike ${'%' + f.q + '%'})` : sql``}
      order by m.created_at desc limit 1000`);
  }

  /** Conferência rápida: stock por armazém vs. soma das posições (deve bater) */
  async consistency(companyId: string) {
    await this.core.sync(companyId);
    const rows = await this.core.rows(sql`
      select p.code, p.description, w.code warehouse, coalesce(s.quantity, 0)::float stock, coalesce(b.q, 0)::float bins
      from stock_levels s join products p on p.id = s.product_id join warehouses w on w.id = s.warehouse_id
      full join (select product_id, warehouse_id, sum(quantity) q from wms_bin_stock where company_id = ${companyId} group by 1, 2) b
        on b.product_id = s.product_id and b.warehouse_id = s.warehouse_id
      where s.company_id = ${companyId} and p.track_stock and abs(coalesce(s.quantity, 0) - coalesce(b.q, 0)) > 0.0001 order by p.code`);
    return { ok: rows.length === 0, differences: rows };
  }

  /** Acerta as posições ao stock: o que falta vai para a receção, o que sobra sai pela rotação */
  async fixConsistency(ctx: CompanyContext, user: AuthUser) {
    await this.core.sync(ctx.companyId);
    const diffs = await this.core.rows(sql`
      select s.product_id, s.warehouse_id, (coalesce(s.quantity, 0) - coalesce(b.q, 0))::float d
      from stock_levels s join products p on p.id = s.product_id and p.track_stock
      left join (select product_id, warehouse_id, sum(quantity) q from wms_bin_stock group by 1, 2) b on b.product_id = s.product_id and b.warehouse_id = s.warehouse_id
      where s.company_id = ${ctx.companyId} and abs(coalesce(s.quantity, 0) - coalesce(b.q, 0)) > 0.0001`);
    await this.core.db.transaction(async (tx) => {
      for (const d of diffs as any[]) {
        if (d.d > 0) {
          const rec = await this.core.specialBin(tx, ctx.companyId, d.warehouse_id, 'REC');
          await this.core.addStock(tx, { companyId: ctx.companyId, warehouseId: d.warehouse_id, binId: rec.id, productId: d.product_id, quantity: d.d });
          await this.core.logMove(tx, {
            companyId: ctx.companyId,
            warehouseId: d.warehouse_id,
            kind: 'AJUSTE',
            productId: d.product_id,
            toBinId: rec.id,
            quantity: String(d.d),
            reference: 'Acerto de posições',
            userId: user.id,
          });
        } else {
          const picks = await this.core.allocate(tx, ctx.companyId, d.product_id, d.warehouse_id, -d.d);
          await this.core.consume(tx, picks);
          for (const p of picks)
            await this.core.logMove(tx, {
              companyId: ctx.companyId,
              warehouseId: d.warehouse_id,
              kind: 'AJUSTE',
              productId: d.product_id,
              lotId: p.lotId,
              fromBinId: p.binId,
              quantity: p.quantity.toString(),
              reference: 'Acerto de posições',
              userId: user.id,
            });
        }
      }
    });
    await this.core.log(ctx, user, 'FIX', 'bins', ctx.companyId, { fixed: diffs.length });
    return { fixed: diffs.length };
  }

  /** Ajustamento numa posição concreta (contagem da posição): acerta stock_levels e a posição */
  async binAdjust(
    ctx: CompanyContext,
    user: AuthUser,
    dto: { binId: string; productId: string; lotId?: string | null; counted: string; reason?: string; responsibleId?: string | null; chargeResponsible?: boolean },
  ) {
    const b = await this.core.bin(ctx.companyId, dto.binId);
    const [{ q }] = await this.core.rows(
      sql`select coalesce(sum(quantity), 0)::float q from wms_bin_stock where bin_id = ${b.id} and product_id = ${dto.productId} and lot_id is not distinct from ${dto.lotId ?? null}::uuid`,
    );
    const diff = num(dto.counted) - q;
    if (Math.abs(diff) < 1e-9) return { difference: 0 };
    if (diff < 0 && dto.reason !== 'Correção de registo' && !dto.responsibleId)
      throw bad('A contagem é inferior ao stock da posição: indique o colaborador responsável pela diferença');
    await this.core.db.transaction(async (tx) => {
      await this.inventory.applyMovement(tx, {
        companyId: ctx.companyId,
        productId: dto.productId,
        warehouseId: b.warehouseId,
        date: todayIso(),
        type: 'ADJUST',
        quantity: dec(diff),
        reference: `WMS· acerto da posição ${b.code}`,
        reason: dto.reason || 'Acerto de inventário',
        userId: user.id,
        responsibleId: dto.responsibleId,
        chargeResponsible: dto.chargeResponsible,
      });
      if (diff > 0) await this.core.addStock(tx, { companyId: ctx.companyId, warehouseId: b.warehouseId, binId: b.id, productId: dto.productId, lotId: dto.lotId, quantity: diff });
      else await this.core.takeStock(tx, { binId: b.id, productId: dto.productId, lotId: dto.lotId, quantity: -diff });
      await this.core.logMove(tx, {
        companyId: ctx.companyId,
        warehouseId: b.warehouseId,
        kind: 'AJUSTE',
        productId: dto.productId,
        lotId: dto.lotId ?? null,
        ...(diff > 0 ? { toBinId: b.id } : { fromBinId: b.id }),
        quantity: String(Math.abs(diff)),
        reference: `Acerto da posição ${b.code}${dto.reason ? ` (${dto.reason})` : ''}`,
        userId: user.id,
      });
    });
    await this.core.log(ctx, user, 'ADJUST', 'bin', b.id, { productId: dto.productId, diff });
    return { difference: diff };
  }

  /** Para validações: stock total de um artigo num armazém */
  async level(productId: string, warehouseId: string) {
    const [l] = await this.core.db
      .select()
      .from(stockLevels)
      .where(and(eq(stockLevels.productId, productId), eq(stockLevels.warehouseId, warehouseId)));
    return num(l?.quantity);
  }
}

class BinAdjustDto {
  @IsUUID() binId: string;
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() lotId?: string | null;
  @IsNumberString() counted: string;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsUUID() responsibleId?: string | null;
  @IsOptional() @IsBoolean() chargeResponsible?: boolean;
}
class ExecDto {
  @IsOptional() @IsNumberString() quantity?: string;
}
const M = 'MANAGER';

@Controller('wms')
export class WmsInternalController {
  constructor(private readonly svc: WmsInternalService) {}
  @Get('transfers') transfers(@Company() c: CompanyContext) {
    return this.svc.transfers(c.companyId);
  }
  @Roles(M) @Post('transfers') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: TransferDto) {
    return this.svc.createTransfer(c, u, d);
  }
  @Roles(M) @Post('transfers/:id/ship') ship(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.shipTransfer(c, u, id);
  }
  @Roles(M) @Post('transfers/:id/receive') receive(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: ReceiveTransferDto,
  ) {
    return this.svc.receiveTransfer(c, u, id, d);
  }
  @Roles(M) @Post('transfers/:id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelTransfer(c, u, id);
  }
  @Post('moves') move(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: BinMoveDto) {
    return this.svc.binMove(c, u, d);
  }
  @Get('moves') history(
    @Company() c: CompanyContext,
    @Query('productId') p?: string,
    @Query('kind') k?: string,
    @Query('from') f?: string,
    @Query('to') t?: string,
    @Query('binId') b?: string,
    @Query('q') q?: string,
  ) {
    return this.svc.history(c.companyId, { productId: p, kind: k, from: f, to: t, binId: b, q });
  }
  @Get('replenishment') replenishment(@Company() c: CompanyContext) {
    return this.svc.replenishment(c.companyId);
  }
  @Post('replenishment') createReplenishment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.createReplenishment(c, u);
  }
  @Post('tasks/:id/execute') execute(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: ExecDto) {
    return this.svc.executeTask(c, u, id, d.quantity);
  }
  @Roles(M) @Post('bins/adjust') adjust(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: BinAdjustDto) {
    return this.svc.binAdjust(c, u, d);
  }
  @Get('consistency') consistency(@Company() c: CompanyContext) {
    return this.svc.consistency(c.companyId);
  }
  @Roles(M) @Post('consistency/fix') fix(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.fixConsistency(c, u);
  }
}
