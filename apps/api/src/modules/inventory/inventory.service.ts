import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, s4, s6, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx, withTx } from '../../database/database.module';
import { defaultReason, MANUAL_REASONS } from './reasons';
import { brands, documentLines, documents, products, stockLevels, stockMovements, stockReservations, warehouses, employees } from '../../database/schema';

/**
 * SHIP: saída por guia de transporte/remessa · PURCHASE: entrada por compra ·
 * PRET: devolução a fornecedor (guia GD ou nota de crédito de fornecedor)
 */
export type MovementType = 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER' | 'SALE' | 'RETURN' | 'CANCEL' | 'SHIP' | 'PURCHASE' | 'PRET' | 'INV';

export interface MovementInput {
  companyId: string;
  productId: string;
  warehouseId: string;
  date: string;
  type: MovementType;
  /** Com sinal: positivo entra, negativo sai */
  quantity: Decimal.Value;
  unitCost?: Decimal.Value | null;
  documentId?: string | null;
  transferId?: string | null;
  reference?: string;
  /** Motivo; por omissão o do tipo de movimento (Venda, Compra…) */
  reason?: string;
  notes?: string;
  userId?: string | null;
  /** Atualiza o custo médio ponderado (entradas com custo) */
  updateCost?: boolean;
  /** Quebras / acertos negativos: colaborador responsável e se o valor lhe é imputado */
  responsibleId?: string | null;
  chargeResponsible?: boolean;
}

/** Acertos e regularizações (não resultam de documentos): valorização própria e responsável nas saídas */
const ADJUSTMENTS = new Set<MovementType>(['ADJUST', 'OUT', 'INV']);

/** Saídas que não podem usar stock reservado para encomendas (inventário e estornos podem) */
const BLOCKED_BY_RESERVATION = new Set<MovementType>(['OUT', 'SALE', 'SHIP', 'TRANSFER', 'PRET']);

export const STOCK_STATUS = ['Rutura', 'Falta próxima', 'Abaixo do mínimo', 'Excesso', 'Parado', 'OK'] as const;

@Injectable()
export class InventoryService {
  constructor(@InjectDb() private readonly db: Database) {}

  // ───── armazéns ─────
  listWarehouses(companyId: string) {
    return this.db.select().from(warehouses).where(eq(warehouses.companyId, companyId)).orderBy(warehouses.code);
  }

  async defaultWarehouse(companyId: string, tx: Tx = this.db) {
    const [w] = await tx
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.active, true)))
      .orderBy(desc(warehouses.isDefault), warehouses.code)
      .limit(1);
    if (!w) throw bad('Não existe nenhum armazém ativo');
    return w;
  }

  async getWarehouse(companyId: string, id: string, tx: Tx = this.db) {
    const [w] = await tx
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.id, id)));
    if (!w) throw notFound('Armazém');
    return w;
  }

  async saveWarehouse(
    companyId: string,
    id: string | null,
    dto: { code: string; name: string; address?: string; isDefault?: boolean; active?: boolean; carrierId?: string | null },
  ) {
    return this.db.transaction(async (tx) => {
      if (dto.isDefault) await tx.update(warehouses).set({ isDefault: false }).where(eq(warehouses.companyId, companyId));
      if (id) {
        await this.getWarehouse(companyId, id, tx);
        const [w] = await tx.update(warehouses).set(dto).where(eq(warehouses.id, id)).returning();
        return w;
      }
      const [w] = await tx
        .insert(warehouses)
        .values({ ...dto, companyId })
        .returning();
      return w;
    });
  }

  // ───── movimentos ─────

  /** Regista um movimento e atualiza o saldo do armazém (deve correr dentro de uma transação). */
  async applyMovement(tx: Tx, m: MovementInput) {
    const q = dec(m.quantity);
    if (q.isZero()) return;
    const [product] = await tx.select().from(products).where(eq(products.id, m.productId)).for('update');
    if (!product) throw notFound('Artigo');
    if (!product.trackStock) return;

    if (ADJUSTMENTS.has(m.type)) {
      if (q.lt(0)) {
        // saída: ao preço de compra (custo médio das compras; sem ele, o último preço de compra)
        if (m.unitCost == null) m.unitCost = dec(product.averageCost).gt(0) ? product.averageCost : product.lastCost;
      } else if (!m.updateCost) {
        // contagem superior ao stock: entra ao preço da última compra e o custo médio é recalculado
        const last = dec(product.lastCost).gt(0) ? product.lastCost : product.averageCost;
        m.unitCost = last;
        m.updateCost = dec(last).gt(0);
      }
    }
    let responsibleName = '';
    if (m.responsibleId) {
      const [e] = await tx
        .select({ name: employees.name })
        .from(employees)
        .where(and(eq(employees.id, m.responsibleId), eq(employees.companyId, m.companyId)));
      if (!e) throw notFound('Colaborador responsável');
      responsibleName = e.name;
    }

    // custo médio ponderado (sobre o stock total da empresa)
    if (m.updateCost && q.gt(0) && m.unitCost != null) {
      const [{ total }] = await tx
        .select({ total: sql<string>`coalesce(sum(${stockLevels.quantity}), 0)` })
        .from(stockLevels)
        .where(eq(stockLevels.productId, m.productId));
      const oldQty = Decimal.max(dec(total), 0);
      const cost = dec(m.unitCost);
      const avg = oldQty.isZero() ? cost : oldQty.mul(dec(product.averageCost)).plus(q.mul(cost)).div(oldQty.plus(q));
      await tx
        .update(products)
        .set({ averageCost: s6(avg), lastCost: s6(cost) })
        .where(eq(products.id, m.productId));
    }

    const [level] = await tx
      .insert(stockLevels)
      .values({ companyId: m.companyId, productId: m.productId, warehouseId: m.warehouseId, quantity: s4(q) })
      .onConflictDoUpdate({
        target: [stockLevels.productId, stockLevels.warehouseId],
        set: { quantity: sql`${stockLevels.quantity} + ${s4(q)}::numeric`, updatedAt: new Date() },
      })
      .returning();

    // Regra absoluta: o stock nunca pode ficar negativo (sem exceções nem configuração).
    if (q.lt(0) && dec(level.quantity).lt(0)) {
      const before = dec(level.quantity).minus(q);
      const [w] = await tx.select({ name: warehouses.name }).from(warehouses).where(eq(warehouses.id, m.warehouseId));
      throw bad(
        `Stock insuficiente de ${product.code} (${product.description}) em ${w?.name ?? 'armazém'}: ` +
          `existem ${Decimal.max(before, 0).toString()} ${product.unit} e a saída é de ${q.abs().toString()}. O stock nunca pode ficar negativo.`,
      );
    }
    if (q.lt(0) && BLOCKED_BY_RESERVATION.has(m.type)) {
      const reserved = await this.reserved(tx, m.productId, m.warehouseId);
      if (reserved.gt(0) && dec(level.quantity).lt(reserved)) {
        const free = Decimal.max(dec(level.quantity).minus(q).minus(reserved), 0);
        throw bad(
          `${product.code} (${product.description}): ${reserved.toString()} reservado(s) para encomendas de clientes. ` +
            `Disponível para esta saída: ${free.toString()}. Converta a encomenda ou liberte a reserva.`,
        );
      }
    }

    await tx.insert(stockMovements).values({
      companyId: m.companyId,
      productId: m.productId,
      warehouseId: m.warehouseId,
      date: m.date,
      type: m.type,
      quantity: s4(q),
      unitCost: s6(m.unitCost ?? product.averageCost),
      documentId: m.documentId ?? null,
      transferId: m.transferId ?? null,
      reference: m.reference ?? '',
      reason: (m.reason || defaultReason(m.type)).slice(0, 40),
      notes: m.notes ?? '',
      responsibleId: q.lt(0) ? (m.responsibleId ?? null) : null,
      responsibleName: q.lt(0) ? responsibleName : '',
      // a quebra vai sempre a perdas em inventários; o responsável fica registado (ficha do colaborador / avaliação)
      chargeResponsible: false,
      userId: m.userId ?? null,
    });
  }

  /** Estorna todos os movimentos de um documento (anulação). */
  async reverseDocument(tx: Tx, companyId: string, documentId: string, reference: string, userId: string | null) {
    const moves = await tx
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.companyId, companyId), eq(stockMovements.documentId, documentId)));
    for (const mv of moves) {
      if (mv.type === 'CANCEL') continue;
      await this.applyMovement(tx, {
        companyId,
        productId: mv.productId,
        warehouseId: mv.warehouseId,
        date: todayIso(),
        type: 'CANCEL',
        quantity: dec(mv.quantity).neg(),
        unitCost: mv.unitCost,
        documentId,
        reference: `Anulação ${reference}`,
        reason: 'Anulação de documento',
        userId,
      });
    }
  }

  async manualMovement(
    companyId: string,
    userId: string,
    dto: {
      productId: string;
      warehouseId: string;
      type: 'IN' | 'OUT' | 'ADJUST';
      quantity: string;
      unitCost?: string;
      date?: string;
      reference?: string;
      notes?: string;
      reason?: string;
      responsibleId?: string | null;
      chargeResponsible?: boolean;
    },
    outer?: Tx,
  ) {
    return withTx(this.db, outer, async (tx) => {
      await this.getWarehouse(companyId, dto.warehouseId, tx);
      if (dto.reason && !MANUAL_REASONS[dto.type]?.includes(dto.reason)) throw bad(`Motivo inválido para este movimento: ${dto.reason}`);
      let q = dec(dto.quantity);
      if (dto.type === 'ADJUST') {
        // quantidade contada → diferença face ao saldo atual
        const [lvl] = await tx
          .select()
          .from(stockLevels)
          .where(and(eq(stockLevels.productId, dto.productId), eq(stockLevels.warehouseId, dto.warehouseId)));
        q = q.minus(dec(lvl?.quantity));
        if (q.isZero()) return { quantity: '0' };
      } else {
        if (q.lte(0)) throw bad('A quantidade tem de ser positiva');
        if (dto.type === 'OUT') q = q.neg();
      }
      // saídas e acertos negativos têm um responsável (exceto correções de registo, sem perda física)
      if (q.lt(0) && dto.reason !== 'Correção de registo' && !dto.responsibleId)
        throw bad(dto.type === 'ADJUST' ? 'A contagem é inferior ao stock: indique o colaborador responsável pela diferença' : 'Indique o colaborador responsável por esta saída');
      await this.applyMovement(tx, {
        companyId,
        productId: dto.productId,
        warehouseId: dto.warehouseId,
        date: dto.date || todayIso(),
        type: dto.type,
        quantity: q,
        unitCost: dto.unitCost ?? null,
        reference: dto.reference,
        reason: dto.reason || (dto.type === 'ADJUST' ? 'Acerto de inventário' : 'Correção de registo'),
        notes: dto.notes,
        userId,
        updateCost: dto.type === 'IN' && !!dto.unitCost,
        responsibleId: dto.responsibleId,
        chargeResponsible: dto.chargeResponsible,
      });
      return { quantity: q.toString() };
    });
  }

  async transfer(companyId: string, userId: string, dto: { productId: string; fromWarehouseId: string; toWarehouseId: string; quantity: string; date?: string; notes?: string }) {
    if (dto.fromWarehouseId === dto.toWarehouseId) throw bad('Armazéns de origem e destino iguais');
    const q = dec(dto.quantity);
    if (q.lte(0)) throw bad('A quantidade tem de ser positiva');
    return this.db.transaction(async (tx) => {
      const from = await this.getWarehouse(companyId, dto.fromWarehouseId, tx);
      const to = await this.getWarehouse(companyId, dto.toWarehouseId, tx);
      const transferId = crypto.randomUUID();
      const base = { companyId, productId: dto.productId, date: dto.date || todayIso(), type: 'TRANSFER' as const, transferId, notes: dto.notes, userId };
      await this.applyMovement(tx, { ...base, warehouseId: from.id, quantity: q.neg(), reference: `Transf. para ${to.code}` });
      await this.applyMovement(tx, { ...base, warehouseId: to.id, quantity: q, reference: `Transf. de ${from.code}` });
      return { transferId };
    });
  }

  // ───── reservas das notas de encomenda ─────

  async reserved(tx: Tx, productId: string, warehouseId: string) {
    const [{ total }] = await tx
      .select({ total: sql<string>`coalesce(sum(${stockReservations.quantity}), 0)` })
      .from(stockReservations)
      .where(and(eq(stockReservations.productId, productId), eq(stockReservations.warehouseId, warehouseId)));
    return dec(total);
  }

  /** Stock livre (em stock − reservado), com o artigo bloqueado até ao fim da transação. */
  private async free(tx: Tx, productId: string, warehouseId: string) {
    await tx.select({ id: products.id }).from(products).where(eq(products.id, productId)).for('update');
    const [lvl] = await tx
      .select()
      .from(stockLevels)
      .where(and(eq(stockLevels.productId, productId), eq(stockLevels.warehouseId, warehouseId)));
    return Decimal.max(dec(lvl?.quantity).minus(await this.reserved(tx, productId, warehouseId)), 0);
  }

  /**
   * Quantidade em falta de cada linha de uma encomenda: encomendada − já faturada/expedida
   * (linhas de faturas e guias não anuladas que referem a linha da encomenda).
   */
  async pendingByLine(tx: Tx, documentId: string) {
    const lines = await tx
      // linhas canceladas (faltas no picking) deixam de estar pendentes nessa quantidade
      .select({ id: documentLines.id, quantity: sql<string>`${documentLines.quantity} * ${documentLines.unitFactor} - ${documentLines.cancelledQuantity}` })
      .from(documentLines)
      .where(eq(documentLines.documentId, documentId));
    const done = await tx
      .select({ lineId: sql<string>`l.origin_line_id`, q: sql<string>`sum(l.quantity * l.unit_factor)` })
      .from(sql`document_lines l join documents c on c.id = l.document_id`)
      .where(sql`c.origin_document_id = ${documentId} and c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR') and l.origin_line_id is not null`)
      .groupBy(sql`l.origin_line_id`);
    const doneMap = new Map(done.map((d) => [d.lineId, dec(d.q)]));
    return new Map(lines.map((l) => [l.id, Decimal.max(dec(l.quantity).minus(doneMap.get(l.id) ?? 0), 0)]));
  }

  /**
   * Reserva o stock de uma nota de encomenda (até ao disponível). Chamada ao gravar a encomenda e
   * quando volta ao estado normal. Linhas já reservadas só são completadas.
   */
  async reserveDocument(tx: Tx, companyId: string, documentId: string) {
    const [d] = await tx
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.id, documentId)));
    if (!d || d.documentType !== 'NE' || d.status !== 'N') return;
    const warehouseId = d.warehouseId ?? (await this.defaultWarehouse(companyId, tx)).id;
    const lines = await tx
      .select({
        id: documentLines.id,
        productId: documentLines.productId,
        quantity: sql<string>`${documentLines.quantity} * ${documentLines.unitFactor}`,
        track: products.trackStock,
      })
      .from(documentLines)
      .innerJoin(products, eq(products.id, documentLines.productId))
      .where(eq(documentLines.documentId, documentId))
      .orderBy(documentLines.lineNumber);
    const pending = await this.pendingByLine(tx, documentId);
    for (const l of lines) {
      if (!l.track || !l.productId) continue;
      const [cur] = await tx.select().from(stockReservations).where(eq(stockReservations.lineId, l.id));
      if (cur?.pickedQuantity != null) continue; // já separada: aguarda a fatura
      const target = pending.get(l.id) ?? dec(l.quantity);
      if (target.lte(0)) {
        if (cur) await tx.delete(stockReservations).where(eq(stockReservations.id, cur.id));
        continue;
      }
      const have = Decimal.min(dec(cur?.quantity), target);
      const want = target.minus(have);
      const add = want.gt(0) ? Decimal.min(want, await this.free(tx, l.productId, warehouseId)) : new Decimal(0);
      if (cur)
        await tx
          .update(stockReservations)
          .set({ ordered: s4(target), quantity: s4(have.plus(add)), updatedAt: new Date() })
          .where(eq(stockReservations.id, cur.id));
      else await tx.insert(stockReservations).values({ companyId, documentId, lineId: l.id, productId: l.productId, warehouseId, ordered: s4(target), quantity: s4(add) });
    }
  }

  /** Completa as reservas em falta das encomendas em aberto (as mais antigas primeiro). */
  async reserveOpenOrders(companyId: string) {
    return this.db.transaction(async (tx) => {
      const open = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.companyId, companyId), eq(documents.documentType, 'NE'), eq(documents.status, 'N')))
        .orderBy(documents.date, documents.systemEntryDate, documents.number);
      for (const o of open) await this.reserveDocument(tx, companyId, o.id);
      return { orders: open.length };
    });
  }

  /** Liberta as reservas de uma encomenda (faturada, expedida ou anulada). */
  async releaseDocument(tx: Tx, documentId: string) {
    await tx.delete(stockReservations).where(eq(stockReservations.documentId, documentId));
  }

  // ───── consultas ─────

  async levels(companyId: string, warehouseId?: string) {
    const conds: SQL[] = [eq(stockLevels.companyId, companyId)];
    if (warehouseId) conds.push(eq(stockLevels.warehouseId, warehouseId));
    return this.db
      .select({
        productId: products.id,
        code: products.code,
        description: products.description,
        unit: products.unit,
        warehouseId: warehouses.id,
        warehouse: warehouses.code,
        quantity: stockLevels.quantity,
        reserved: sql<string>`coalesce((select sum(r.quantity) from stock_reservations r where r.product_id = ${stockLevels.productId} and r.warehouse_id = ${stockLevels.warehouseId}), 0)`,
        minStock: products.minStock,
        averageCost: products.averageCost,
        value: sql<string>`round(${stockLevels.quantity} * ${products.averageCost}, 2)`,
      })
      .from(stockLevels)
      .innerJoin(products, eq(products.id, stockLevels.productId))
      .innerJoin(warehouses, eq(warehouses.id, stockLevels.warehouseId))
      .where(and(...conds))
      .orderBy(products.code, warehouses.code);
  }

  movements(companyId: string, f: { productId?: string; warehouseId?: string; from?: string; to?: string; documentId?: string }) {
    const conds: SQL[] = [eq(stockMovements.companyId, companyId)];
    if (f.productId) conds.push(eq(stockMovements.productId, f.productId));
    if (f.warehouseId) conds.push(eq(stockMovements.warehouseId, f.warehouseId));
    if (f.documentId) conds.push(eq(stockMovements.documentId, f.documentId));
    if (f.from) conds.push(gte(stockMovements.date, f.from));
    if (f.to) conds.push(lte(stockMovements.date, f.to));
    return this.db
      .select({
        id: stockMovements.id,
        date: stockMovements.date,
        type: stockMovements.type,
        quantity: stockMovements.quantity,
        unitCost: stockMovements.unitCost,
        reference: stockMovements.reference,
        reason: stockMovements.reason,
        notes: stockMovements.notes,
        responsibleName: stockMovements.responsibleName,
        chargeResponsible: stockMovements.chargeResponsible,
        documentId: stockMovements.documentId,
        productId: products.id,
        code: products.code,
        description: products.description,
        warehouse: warehouses.code,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
      .where(and(...conds))
      .orderBy(desc(stockMovements.createdAt))
      .limit(1000);
  }

  /**
   * Análise de stock por artigo: valor, vendas dos últimos 90 dias, cobertura em dias e estado
   * (Rutura, Falta próxima ≤15 dias, Abaixo do mínimo, Excesso >180 dias, Parado sem vendas há 90 dias, OK).
   */
  async analysis(companyId: string, f: { partnerId?: string; supplierId?: string; brandId?: string; familyId?: string } = {}, days = 90) {
    const since = addDays(todayIso(), -days);
    const today = todayIso();
    const conds = [eq(products.companyId, companyId), eq(products.trackStock, true), eq(products.active, true)];
    if (f.partnerId) conds.push(f.partnerId === 'none' ? sql`${products.partnerId} is null` : eq(products.partnerId, f.partnerId));
    if (f.brandId) conds.push(eq(products.brandId, f.brandId));
    if (f.familyId)
      conds.push(
        sql`${products.familyId} in (with recursive t(id) as (select ${f.familyId}::uuid union all select pf.id from product_families pf join t on pf.parent_id = t.id) select id from t)`,
      );
    if (f.supplierId)
      conds.push(
        sql`(exists (select 1 from supplier_products sp where sp.product_id = "products"."id" and sp.supplier_id = ${f.supplierId})
          or exists (select 1 from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id where pl.product_id = "products"."id" and pd.supplier_id = ${f.supplierId}))`,
      );
    const rows = await this.db
      .select({
        productId: products.id,
        code: products.code,
        description: products.description,
        unit: products.unit,
        brand: brands.name,
        partner: sql<string | null>`(select name from partners pt where pt.id = "products"."partner_id")`,
        supplier: sql<string | null>`coalesce(
          (select s.name from supplier_products sp join suppliers s on s.id = sp.supplier_id where sp.product_id = "products"."id" order by sp.last_date desc nulls last limit 1),
          (select s.name from purchase_lines pl join purchase_documents pd on pd.id = pl.document_id join suppliers s on s.id = pd.supplier_id where pl.product_id = "products"."id" order by pd.date desc limit 1))`,
        minStock: products.minStock,
        averageCost: products.averageCost,
        createdAt: products.createdAt,
        stock: sql<string>`coalesce((select sum(quantity) from stock_levels sl where sl.product_id = "products"."id"), 0)`,
        sold: sql<string>`coalesce((select -sum(quantity) from stock_movements sm where sm.product_id = "products"."id" and sm.date > ${since} and (sm.type in ('SALE','RETURN','SHIP') or (sm.type = 'CANCEL' and exists (select 1 from documents d where d.id = sm.document_id and d.document_type in ('FT','FS','FR','NC','GT','GR'))))), 0)`,
        lastSale: sql<string | null>`(select max(date) from stock_movements sm where sm.product_id = "products"."id" and sm.type in ('SALE','SHIP'))`,
        lastOut: sql<string | null>`(select max(date) from stock_movements sm where sm.product_id = "products"."id" and sm.quantity < 0)`,
        lastIn: sql<string | null>`(select max(date) from stock_movements sm where sm.product_id = "products"."id" and sm.quantity > 0)`,
      })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(and(...conds))
      .orderBy(products.code);

    const dayDiff = (d: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000));
    return rows.map(({ createdAt, ...r }) => {
      const stock = dec(r.stock);
      const sold = Decimal.max(dec(r.sold), 0);
      const perDay = sold.div(days);
      const coverage = perDay.gt(0) ? Math.round(stock.div(perDay).toNumber()) : null;
      let status: (typeof STOCK_STATUS)[number] = 'OK';
      if (stock.lte(0)) status = sold.gt(0) ? 'Rutura' : stock.lt(dec(r.minStock)) ? 'Abaixo do mínimo' : 'OK';
      else if (sold.isZero()) status = 'Parado';
      else if (coverage != null && coverage <= 15) status = 'Falta próxima';
      else if (stock.lt(dec(r.minStock))) status = 'Abaixo do mínimo';
      else if (coverage != null && coverage > 180) status = 'Excesso';
      // dias sem saída: desde a última saída (venda, guia, consumo…); sem saídas, desde a última entrada ou criação do artigo
      const ref = r.lastOut ?? r.lastIn ?? (createdAt ? createdAt.toISOString().slice(0, 10) : null);
      const idleDays = stock.gt(0) && ref ? dayDiff(ref) : null;
      return {
        ...r,
        stock: stock.toString(),
        sold: sold.toString(),
        value: Decimal.max(stock, 0).mul(dec(r.averageCost)).toFixed(2),
        coverageDays: coverage,
        idleDays,
        status,
      };
    });
  }
}
