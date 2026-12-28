import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import type { Tx } from '../../database/database.module';
import { wmsReturns } from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { num, r2, WmsCore } from './core';

type Row = any;
const DECISIONS = ['REINTEGRAR', 'QUARENTENA', 'ABATER', 'DEVOLVER_FORNECEDOR', ''] as const;
const CONDITIONS = ['BOM', 'EMBALAGEM', 'DANIFICADO', 'VALIDADE', 'DEFEITO', 'ERRO'] as const;
const LOSS_REASON: Record<string, string> = {
  DANIFICADO: 'Quebra',
  VALIDADE: 'Validade expirada',
  DEFEITO: 'Deterioração',
  EMBALAGEM: 'Quebra',
  BOM: 'Outro',
  ERRO: 'Correção de registo',
};

class ReturnLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsUUID() lotId?: string | null;
  @IsNumberString() quantity: string;
  @IsIn(CONDITIONS as unknown as string[]) condition: string;
  @IsOptional() @IsIn(DECISIONS as unknown as string[]) decision?: string;
  @IsOptional() @IsUUID() binId?: string | null;
  /** Devolução de cliente: linha da fatura de onde vem o artigo */
  @IsOptional() @IsUUID() originLineId?: string | null;
}
class ReturnDto {
  @IsIn(['CLIENTE', 'FORNECEDOR', 'DANO']) kind: string;
  @IsUUID() warehouseId: string;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(120) reason?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  /** Devolução de cliente: dar entrada no stock (falso se a nota de crédito já deu entrada) */
  @IsOptional() @IsBoolean() postStock?: boolean;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReturnLineDto) lines: ReturnLineDto[];
}
class DecisionDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => ReturnLineDto) lines: ReturnLineDto[];
}

/**
 * Logística inversa: devoluções de clientes (entram na zona de devoluções e são inspecionadas),
 * devoluções a fornecedores, mercadoria danificada no armazém, quebras e abates.
 * Decisão por linha: REINTEGRAR (volta ao stock vendável), QUARENTENA, ABATER (saída por quebra), DEVOLVER_FORNECEDOR.
 */
@Injectable()
export class WmsReturnsService {
  constructor(
    private readonly core: WmsCore,
    private readonly inventory: InventoryService,
  ) {}

  async list(companyId: string, kind?: string) {
    return this.core.rows(sql`
      select r.id, r.number, r.kind, r.status, r.date, r.reason, r.notes, r.created_at "createdAt", r.closed_at "closedAt", w.code warehouse,
        c.name customer, s.name supplier, d.full_number document, r.document_id "documentId", nc.full_number "creditNumber", r.credit_document_id "creditDocumentId",
        pd.full_number "purchaseNumber", r.purchase_document_id "purchaseDocumentId",
        exists (select 1 from jsonb_array_elements(r.lines) x where x->>'decision' = 'DEVOLVER_FORNECEDOR') "toSupplier", jsonb_array_length(r.lines) lines,
        (select coalesce(sum((x->>'quantity')::numeric), 0)::float from jsonb_array_elements(r.lines) x) quantity,
        (select coalesce(sum((x->>'value')::numeric), 0)::float from jsonb_array_elements(r.lines) x) value
      from wms_returns r join warehouses w on w.id = r.warehouse_id left join customers c on c.id = r.customer_id left join suppliers s on s.id = r.supplier_id
      left join documents d on d.id = r.document_id left join documents nc on nc.id = r.credit_document_id left join purchase_documents pd on pd.id = r.purchase_document_id
      where r.company_id = ${companyId} ${kind ? sql`and r.kind = ${kind}` : sql``} order by r.number desc limit 300`);
  }

  async get(companyId: string, id: string) {
    const [r] = await this.core.rows(sql`select r.*, w.code warehouse, c.name customer, s.name supplier, d.full_number document,
        nc.full_number credit_number, pd.full_number purchase_number
      from wms_returns r join warehouses w on w.id = r.warehouse_id left join customers c on c.id = r.customer_id left join suppliers s on s.id = r.supplier_id
      left join documents d on d.id = r.document_id left join documents nc on nc.id = r.credit_document_id left join purchase_documents pd on pd.id = r.purchase_document_id where r.company_id = ${companyId} and r.id = ${id}`);
    if (!r) throw notFound('Devolução');
    const lines: Row[] = r.lines ?? [];
    const ids = [...new Set(lines.map((l) => l.productId))];
    const prods = ids.length
      ? await this.core.rows(
          sql`select id, code, description, unit, average_cost::float cost from products where id in (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        )
      : [];
    const pm = new Map(prods.map((p) => [p.id, p]));
    const lotIds = lines.map((l) => l.lotId).filter(Boolean);
    const lots = lotIds.length
      ? await this.core.rows(
          sql`select id, code from wms_lots where id in (${sql.join(
            lotIds.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        )
      : [];
    const lm = new Map(lots.map((l) => [l.id, l.code]));
    return {
      id: r.id,
      number: r.number,
      kind: r.kind,
      status: r.status,
      date: String(r.date).slice(0, 10),
      warehouseId: r.warehouse_id,
      warehouse: r.warehouse,
      customer: r.customer,
      supplier: r.supplier,
      document: r.document,
      documentId: r.document_id,
      customerId: r.customer_id,
      creditDocumentId: r.credit_document_id,
      creditNumber: r.credit_number,
      purchaseDocumentId: r.purchase_document_id,
      purchaseNumber: r.purchase_number,
      reason: r.reason,
      notes: r.notes,
      lines: lines.map((l, i) => ({
        ...l,
        index: i,
        code: pm.get(l.productId)?.code,
        description: pm.get(l.productId)?.description,
        unit: pm.get(l.productId)?.unit,
        lot: l.lotId ? lm.get(l.lotId) : null,
      })),
    };
  }

  private async move(tx: Tx, ctx: CompanyContext, user: AuthUser, warehouseId: string, fromBinId: string, toBinId: string, l: Row, kind: string, ref: string) {
    await this.core.move(ctx.companyId, user, { fromBinId, toBinId, productId: l.productId, lotId: l.lotId ?? null, quantity: l.quantity, kind, reference: ref }, tx);
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: ReturnDto) {
    // devolução a fornecedor: é sempre o documento de devolução (VDF) que tira do stock e fica por creditar
    if (dto.kind === 'FORNECEDOR') throw bad('As devoluções a fornecedores registam-se com o documento de devolução (botão «+ Devolução»)');
    if (dto.kind === 'CLIENTE') {
      if (!dto.documentId) throw bad('Escolha a fatura do cliente de onde vem a mercadoria');
      const [inv] = await this.core.rows(sql`select customer_id, document_type t, status from documents where company_id = ${ctx.companyId} and id = ${dto.documentId}`);
      if (!inv || !['FT', 'FS', 'FR'].includes(inv.t) || inv.status === 'A') throw bad('A devolução tem de partir de uma fatura válida do cliente');
      dto.customerId = inv.customer_id;
      // não se devolve mais do que foi faturado (menos o que já foi creditado ou devolvido)
      const left = await this.core.rows(sql`
        select l.product_id, sum(l.quantity * l.unit_factor)::float q from document_lines l where l.document_id = ${dto.documentId} group by 1`);
      const used = await this.core.rows(sql`
        select x->>'productId' product_id, sum((x->>'quantity')::numeric)::float q from wms_returns r, jsonb_array_elements(r.lines) x
        where r.company_id = ${ctx.companyId} and r.document_id = ${dto.documentId} and r.status <> 'ANULADA' group by 1`);
      const credited = await this.core.rows(sql`
        select l.product_id, sum(l.quantity * l.unit_factor)::float q from documents d join document_lines l on l.document_id = d.id
        where d.company_id = ${ctx.companyId} and d.origin_document_id = ${dto.documentId} and d.document_type = 'NC' and d.status <> 'A'
          and not exists (select 1 from wms_returns r where r.credit_document_id = d.id) group by 1`);
      const lm = new Map(left.map((x) => [x.product_id, num(x.q)]));
      for (const u of [...used, ...credited]) lm.set(u.product_id, (lm.get(u.product_id) ?? 0) - num(u.q));
      const want = new Map<string, number>();
      for (const l of dto.lines) want.set(l.productId, (want.get(l.productId) ?? 0) + num(l.quantity));
      for (const [pid, q] of want) if (q > (lm.get(pid) ?? 0) + 1e-9) throw bad('Há artigos com quantidade superior à que falta devolver desta fatura');
    }
    for (const l of dto.lines) if (dec(l.quantity).lte(0)) throw bad('As quantidades têm de ser positivas');
    if (dto.kind === 'DANO' && dto.lines.some((l) => !l.binId)) throw bad('Indique a posição de cada artigo danificado');
    await this.core.sync(ctx.companyId);
    const id = await this.core.db.transaction(async (tx) => {
      const number = await this.core.nextNumber(tx, 'wms_returns', ctx.companyId);
      const ref = `devolução n.º ${number}`;
      const costs = await this.core.rows(
        sql`select id, average_cost::float c from products where id in (${sql.join(
          dto.lines.map((l) => sql`${l.productId}`),
          sql`, `,
        )})`,
        tx,
      );
      const cm = new Map(costs.map((c) => [c.id, num(c.c)]));
      const lines = dto.lines.map((l) => ({
        productId: l.productId,
        lotId: l.lotId ?? null,
        quantity: dec(l.quantity).toString(),
        condition: l.condition,
        decision: l.decision || (dto.kind === 'FORNECEDOR' ? 'DEVOLVER_FORNECEDOR' : l.condition === 'BOM' ? 'REINTEGRAR' : ''),
        binId: l.binId ?? null,
        originLineId: l.originLineId ?? null,
        value: r2(num(l.quantity) * (cm.get(l.productId) ?? 0)),
        done: false,
      }));
      let status = 'ABERTA';
      if (dto.kind === 'CLIENTE') {
        const dev = await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'DEV');
        for (const l of lines) {
          // a mercadoria entra no stock só aqui; a nota de crédito desta devolução já não mexe no stock
          if (dto.postStock !== false || dto.documentId) {
            await this.inventory.applyMovement(tx, {
              companyId: ctx.companyId,
              productId: l.productId,
              warehouseId: dto.warehouseId,
              date: dto.date ?? todayIso(),
              type: 'RETURN',
              quantity: dec(l.quantity),
              documentId: dto.documentId ?? null,
              reference: `WMS· ${ref}`,
              reason: 'Devolução de cliente',
              userId: user.id,
            });
            await this.core.addStock(tx, { companyId: ctx.companyId, warehouseId: dto.warehouseId, binId: dev.id, productId: l.productId, lotId: l.lotId, quantity: l.quantity });
            await this.core.logMove(tx, {
              companyId: ctx.companyId,
              warehouseId: dto.warehouseId,
              kind: 'ENTRADA',
              productId: l.productId,
              lotId: l.lotId,
              toBinId: dev.id,
              quantity: l.quantity,
              reference: `Devolução de cliente (${ref})`,
              userId: user.id,
            });
          } else {
            // a nota de crédito já deu entrada (na receção): passa para a zona de devoluções
            const rec = await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'REC');
            await this.move(tx, ctx, user, dto.warehouseId, rec.id, dev.id, l, 'MOVIMENTO', `Devolução de cliente (${ref})`);
          }
          l.binId = dev.id;
        }
        status = 'INSPECAO';
      } else if (dto.kind === 'DANO') {
        const qua = await this.core.specialBin(tx, ctx.companyId, dto.warehouseId, 'QUA');
        for (const l of lines) {
          if (l.binId !== qua.id) await this.move(tx, ctx, user, dto.warehouseId, l.binId!, qua.id, l, 'QUARENTENA', `Danificado (${ref})`);
          l.binId = qua.id;
        }
        status = 'INSPECAO';
      }
      const [r] = await tx
        .insert(wmsReturns)
        .values({
          companyId: ctx.companyId,
          number,
          kind: dto.kind,
          warehouseId: dto.warehouseId,
          customerId: dto.customerId ?? null,
          supplierId: dto.supplierId ?? null,
          documentId: dto.documentId ?? null,
          date: dto.date ?? todayIso(),
          status,
          reason: dto.reason ?? '',
          notes: dto.notes ?? '',
          lines,
          createdBy: user.id,
        })
        .returning();
      return r.id;
    });
    await this.core.log(ctx, user, 'CREATE', 'return', id, { kind: dto.kind });
    return this.get(ctx.companyId, id);
  }

  /** Inspeção: decisão por linha */
  async decide(ctx: CompanyContext, user: AuthUser, id: string, dto: DecisionDto) {
    const r = await this.get(ctx.companyId, id);
    if (['FECHADA', 'ANULADA'].includes(r.status)) throw bad('A devolução já está fechada');
    const lines = r.lines.map(({ index, code, description, unit, lot, ...l }) => l);
    dto.lines.forEach((d, i) => {
      if (!lines[i] || lines[i].done) return;
      lines[i] = { ...lines[i], condition: d.condition, decision: d.decision ?? lines[i].decision, ...(r.kind === 'FORNECEDOR' && d.binId ? { binId: d.binId } : {}) };
    });
    await this.core.db
      .update(wmsReturns)
      .set({ lines: lines as any, status: r.status === 'ABERTA' && r.kind !== 'FORNECEDOR' ? 'INSPECAO' : r.status })
      .where(eq(wmsReturns.id, id));
    return this.get(ctx.companyId, id);
  }

  /** Executa as decisões (reintegração, quarentena, abate, devolução ao fornecedor) e fecha a devolução */
  async process(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.get(ctx.companyId, id);
    if (['FECHADA', 'ANULADA'].includes(r.status)) throw bad('A devolução já está fechada');
    const pending = r.lines.filter((l) => !l.done);
    if (pending.some((l) => !l.decision)) throw bad('Falta a decisão de algumas linhas');
    await this.core.sync(ctx.companyId);
    const lines = r.lines.map(({ index, code, description, unit, lot, ...l }) => l);
    await this.core.db.transaction(async (tx) => {
      const ref = `devolução n.º ${r.number}`;
      const qua = await this.core.specialBin(tx, ctx.companyId, r.warehouseId, 'QUA');
      for (const l of lines) {
        if (l.done) continue;
        // origem: a posição da linha (zona de devoluções / quarentena) ou, a fornecedor, pela rotação
        const sources: { binId: string; lotId: string | null; quantity: string }[] = [];
        if (l.binId) sources.push({ binId: l.binId, lotId: l.lotId ?? null, quantity: l.quantity });
        else {
          const picks = await this.core.allocate(tx, ctx.companyId, l.productId, r.warehouseId, l.quantity);
          const got = picks.reduce((a, p) => a + p.quantity.toNumber(), 0);
          if (got + 1e-9 < num(l.quantity)) throw bad(`${l.productId}: sem stock nas posições para devolver`);
          for (const p of picks) sources.push({ binId: p.binId, lotId: p.lotId, quantity: p.quantity.toString() });
        }
        if (l.decision === 'REINTEGRAR') {
          for (const s of sources) {
            const target = await this.core.suggestBin(ctx.companyId, l.productId, r.warehouseId, num(s.quantity), undefined, tx);
            if (!target) throw bad('Não há posição livre para reintegrar o artigo');
            if (target.binId !== s.binId)
              await this.core.move(
                ctx.companyId,
                user,
                { ...s, productId: l.productId, toBinId: target.binId, fromBinId: s.binId, kind: 'REINTEGRACAO', reference: `Reintegração (${ref})` },
                tx,
              );
            l.binId = target.binId;
          }
        } else if (l.decision === 'QUARENTENA' || l.decision === 'DEVOLVER_FORNECEDOR') {
          // a devolver ao fornecedor: fica isolada na quarentena até sair com o documento de devolução (VDF)
          for (const s of sources)
            if (s.binId !== qua.id)
              await this.core.move(
                ctx.companyId,
                user,
                {
                  ...s,
                  productId: l.productId,
                  toBinId: qua.id,
                  fromBinId: s.binId,
                  kind: 'QUARENTENA',
                  reference: `${l.decision === 'QUARENTENA' ? 'Quarentena' : 'A devolver ao fornecedor'} (${ref})`,
                },
                tx,
              );
          l.binId = qua.id;
        } else {
          const abate = l.decision === 'ABATER';
          await this.inventory.applyMovement(tx, {
            companyId: ctx.companyId,
            productId: l.productId,
            warehouseId: r.warehouseId,
            date: todayIso(),
            type: abate ? 'OUT' : 'PRET',
            quantity: dec(l.quantity).neg(),
            reference: `WMS· ${abate ? 'abate' : 'devolução a fornecedor'} (${ref})`,
            reason: abate ? LOSS_REASON[l.condition] || 'Quebra' : 'Devolução a fornecedor',
            userId: user.id,
          });
          for (const s of sources) {
            await this.core.takeStock(tx, { binId: s.binId, productId: l.productId, lotId: s.lotId, quantity: s.quantity });
            await this.core.logMove(tx, {
              companyId: ctx.companyId,
              warehouseId: r.warehouseId,
              kind: abate ? 'ABATE' : 'SAIDA',
              productId: l.productId,
              lotId: s.lotId,
              fromBinId: s.binId,
              quantity: s.quantity,
              reference: `${abate ? `Abate: ${LOSS_REASON[l.condition] || 'Quebra'}` : 'Devolução a fornecedor'} (${ref})`,
              userId: user.id,
            });
          }
        }
        l.done = true;
      }
      await tx
        .update(wmsReturns)
        .set({ lines: lines as any, status: 'FECHADA', closedAt: new Date() })
        .where(eq(wmsReturns.id, id));
    });
    await this.core.log(ctx, user, 'PROCESS', 'return', id, { lines: pending.length });
    return this.get(ctx.companyId, id);
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.get(ctx.companyId, id);
    if (r.status !== 'ABERTA') throw bad('Só se anulam devoluções ainda sem movimentos (abertas)');
    await this.core.db
      .update(wmsReturns)
      .set({ status: 'ANULADA' })
      .where(and(eq(wmsReturns.companyId, ctx.companyId), eq(wmsReturns.id, id)));
    await this.core.log(ctx, user, 'CANCEL', 'return', id);
    return { ok: true };
  }

  /** Mercadoria danificada / à espera de decisão: stock nas zonas de quarentena e devoluções */
  async damaged(companyId: string) {
    await this.core.sync(companyId);
    return this.core.rows(sql`
      select bs.id, bs.bin_id "binId", b.code bin, z.type zone, w.code warehouse, bs.warehouse_id "warehouseId", p.id "productId", p.code, p.description, p.unit,
        bs.lot_id "lotId", l.code lot, l.status "lotStatus", bs.quantity::float quantity, bs.received_at "since", (bs.quantity * p.average_cost)::float value
      from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id left join wms_zones z on z.id = b.zone_id join warehouses w on w.id = bs.warehouse_id
      join products p on p.id = bs.product_id left join wms_lots l on l.id = bs.lot_id
      where bs.company_id = ${companyId} and bs.quantity > 0 and (z.type in ('QUARENTENA','DEVOLUCOES') or b.blocked or coalesce(l.status, 'LIBERADO') <> 'LIBERADO')
      order by bs.received_at`);
  }

  /** Quebras e perdas: saídas por quebra/validade/furto (movimentos de stock) por motivo e mês */
  async losses(companyId: string, from?: string, to?: string) {
    const f = from || `${new Date().getFullYear()}-01-01`;
    const t = to || todayIso();
    const rows = await this.core.rows(sql`
      select to_char(m.date, 'YYYY-MM') as month, m.reason, count(*)::int moves, sum(-m.quantity)::float quantity,
        sum(-m.quantity * coalesce(m.unit_cost, p.average_cost))::float value
      from stock_movements m join products p on p.id = m.product_id
      where m.company_id = ${companyId} and m.quantity < 0 and m.date between ${f} and ${t}
        and m.reason in ('Quebra','Validade expirada','Deterioração','Furto / roubo','Diferença de inventário')
      group by 1, 2 order by 1, 2`);
    const top = await this.core.rows(sql`
      select p.code, p.description, sum(-m.quantity)::float quantity, sum(-m.quantity * coalesce(m.unit_cost, p.average_cost))::float value
      from stock_movements m join products p on p.id = m.product_id
      where m.company_id = ${companyId} and m.quantity < 0 and m.date between ${f} and ${t}
        and m.reason in ('Quebra','Validade expirada','Deterioração','Furto / roubo','Diferença de inventário')
      group by 1, 2 order by 4 desc nulls last limit 20`);
    const byReason = new Map<string, number>();
    for (const r of rows) byReason.set(r.reason, r2((byReason.get(r.reason) ?? 0) + num(r.value)));
    return { from: f, to: t, rows, top, byReason: [...byReason.entries()].map(([reason, value]) => ({ reason, value })), total: r2(rows.reduce((a, r) => a + num(r.value), 0)) };
  }

  /** Abates registados no armazém (com lote e posição) */
  async writeOffs(companyId: string) {
    return this.core.rows(sql`
      select m.id, m.created_at "createdAt", m.reference, m.quantity::float quantity, p.code, p.description, l.code lot, b.code bin, w.code warehouse,
        (m.quantity * p.average_cost)::float value
      from wms_moves m join products p on p.id = m.product_id left join wms_lots l on l.id = m.lot_id left join wms_bins b on b.id = m.from_bin_id
      join warehouses w on w.id = m.warehouse_id
      where m.company_id = ${companyId} and m.kind = 'ABATE' order by m.created_at desc limit 500`);
  }
}

@Controller('wms/returns')
export class WmsReturnsController {
  constructor(private readonly svc: WmsReturnsService) {}

  @Get() list(@Company() c: CompanyContext, @Query('kind') kind?: string) {
    return this.svc.list(c.companyId, kind);
  }
  @Get('damaged') damaged(@Company() c: CompanyContext) {
    return this.svc.damaged(c.companyId);
  }
  @Get('losses') losses(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.losses(c.companyId, from, to);
  }
  @Get('write-offs') writeOffs(@Company() c: CompanyContext) {
    return this.svc.writeOffs(c.companyId);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ReturnDto) {
    return this.svc.create(c, u, dto);
  }
  @Put(':id') decide(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto) {
    return this.svc.decide(c, u, id, dto);
  }
  @Roles('MANAGER')
  @Post(':id/process')
  process(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.process(c, u, id);
  }
  @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c, u, id);
  }
}
