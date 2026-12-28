import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { wmsBins, wmsBinStock, wmsMoves, wmsSettings, wmsZones } from '../../database/schema';

type Row = Record<string, any>;
export const num = (v: unknown) => Number(v ?? 0) || 0;
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
export const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

/** Zonas criadas em cada armazém (as especiais têm uma posição própria) */
export const ZONE_TYPES: Record<string, { name: string; special?: string; color: string }> = {
  RECECAO: { name: 'Receção', special: 'REC', color: '#7aa6c2' },
  RESERVA: { name: 'Reserva (paletes)', color: '#a9b58a' },
  PICKING: { name: 'Picking', color: '#d9a441' },
  EXPEDICAO: { name: 'Expedição', special: 'EXP', color: '#c27a7a' },
  QUARENTENA: { name: 'Quarentena', special: 'QUA', color: '#9b7ac2' },
  DEVOLUCOES: { name: 'Devoluções', special: 'DEV', color: '#c29b7a' },
  FRIO: { name: 'Frio', color: '#7ac2c2' },
};
/** Zonas de onde não se tira stock para vender */
export const HOLD_ZONES = ['QUARENTENA', 'DEVOLUCOES'];

export const DEFAULT_RULES = {
  rotation: 'FEFO',
  expiryAlertDays: 60,
  minShelfLifeDaysOnShip: 30,
  quarantineOnReceipt: false,
  blindCounts: true,
  weightTolerancePct: 5,
  replenishAtPct: 30,
  countApprovalValue: 100,
  cycleDays: { A: 30, B: 90, C: 180 },
  maxDockMinutes: 90,
};
export const DEFAULT_PICKING = { strategy: 'INDIVIDUAL', batchMaxOrders: 10, waveWindowHours: 4, pathMode: 'SERPENTINA', confirmByScan: true, pickFromPickingZoneFirst: true };
export const DEFAULT_PUTAWAY = { strategy: 'FIXA', fallback: 'PROXIMA_LIVRE', mixLots: false, mixProducts: false, abcByZone: true };
export const DEFAULT_AUTOMATIONS = {
  putawayTasksOnReceipt: true,
  replenishmentTasks: true,
  autoAssignTasks: false,
  cycleCountPlan: true,
  expiryAlerts: true,
  quarantineDamaged: true,
  shipmentFromRoute: true,
};
export const DEFAULT_SHIFTS = [
  { code: 'MANHA', name: 'Manhã', start: '07:00', end: '15:00' },
  { code: 'TARDE', name: 'Tarde', start: '15:00', end: '23:00' },
  { code: 'NOITE', name: 'Noite', start: '23:00', end: '07:00' },
];
export const DEFAULT_COSTS = { monthlyRent: 0, monthlyStaff: 0, monthlyEquipment: 0, monthlyPackaging: 0, monthlyEnergy: 0, monthlyOther: 0, areaM2: 0 };
export const DEFAULT_INTEGRATIONS = { scanners: true, scales: false, labelPrinter: 'PDF', edi: false, carrierApi: false, atTransport: true };

export type WmsSettings = {
  rules: typeof DEFAULT_RULES;
  picking: typeof DEFAULT_PICKING;
  putaway: typeof DEFAULT_PUTAWAY;
  automations: typeof DEFAULT_AUTOMATIONS;
  shifts: typeof DEFAULT_SHIFTS;
  costs: typeof DEFAULT_COSTS;
  integrations: typeof DEFAULT_INTEGRATIONS;
  initialized: boolean;
};

/** Posição alvo de uma saída (lote incluído) */
export interface Pick {
  rowId: string;
  binId: string;
  lotId: string | null;
  quantity: Decimal;
}

/**
 * Núcleo do WMS: posições, stock por posição/lote e sincronização com os movimentos de stock.
 *
 * O total por armazém continua em stock_levels (vendas, compras, inventários não mudam).
 * Cada movimento novo é refletido nas posições: entradas vão para a receção (por arrumar);
 * saídas tiram das posições pela regra de rotação (FEFO/FIFO/LIFO), registando o lote para a rastreabilidade.
 */
@Injectable()
export class WmsCore {
  constructor(
    @InjectDb() readonly db: Database,
    readonly audit: AuditService,
  ) {}

  rows<T = any>(q: SQL, tx: Tx = this.db): Promise<T[]> {
    return tx.execute(q).then((r) => r.rows as T[]);
  }

  log(ctx: CompanyContext, user: AuthUser, action: string, entity: string, entityId: string, data?: Record<string, unknown>) {
    return this.audit.log({ companyId: ctx.companyId, userId: user.id, action, entity: `wms.${entity}`, entityId, data });
  }

  async settings(companyId: string, tx: Tx = this.db): Promise<WmsSettings> {
    const [s] = await tx.select().from(wmsSettings).where(eq(wmsSettings.companyId, companyId));
    return {
      rules: { ...DEFAULT_RULES, ...((s?.rules as any) ?? {}) },
      picking: { ...DEFAULT_PICKING, ...((s?.picking as any) ?? {}) },
      putaway: { ...DEFAULT_PUTAWAY, ...((s?.putaway as any) ?? {}) },
      automations: { ...DEFAULT_AUTOMATIONS, ...((s?.automations as any) ?? {}) },
      shifts: (s?.shifts as any)?.length ? (s!.shifts as any) : DEFAULT_SHIFTS,
      costs: { ...DEFAULT_COSTS, ...((s?.costs as any) ?? {}) },
      integrations: { ...DEFAULT_INTEGRATIONS, ...((s?.integrations as any) ?? {}) },
      initialized: !!s?.initialized,
    };
  }

  /** Número seguinte de uma tabela com (company_id, number) */
  async nextNumber(tx: Tx, table: string, companyId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:${table}`}))`);
    const [{ n }] = await this.rows<{ n: number }>(sql`select coalesce(max(number), 0)::int + 1 n from ${sql.raw(table)} where company_id = ${companyId}`, tx);
    return n;
  }

  // ───────────── zonas e posições especiais ─────────────

  /** Garante as zonas base e as posições especiais (receção, expedição, quarentena, devoluções) de um armazém */
  async ensureWarehouse(tx: Tx, companyId: string, warehouseId: string) {
    const zones = await tx.select().from(wmsZones).where(eq(wmsZones.warehouseId, warehouseId));
    let order = zones.length;
    for (const [type, z] of Object.entries(ZONE_TYPES)) {
      if (type === 'FRIO' || zones.some((x) => x.type === type)) continue;
      const [nz] = await tx
        .insert(wmsZones)
        .values({ companyId, warehouseId, code: type.slice(0, 3), name: z.name, type, color: z.color, sortOrder: order++ })
        .onConflictDoNothing()
        .returning();
      if (nz) zones.push(nz);
    }
    for (const z of zones) {
      const special = ZONE_TYPES[z.type]?.special;
      if (!special) continue;
      await tx.insert(wmsBins).values({ companyId, warehouseId, zoneId: z.id, code: special, type: 'ESPECIAL', pickSeq: 0 }).onConflictDoNothing();
    }
    return zones;
  }

  /** Posição especial de um armazém (REC, EXP, QUA, DEV) */
  async specialBin(tx: Tx, companyId: string, warehouseId: string, code: 'REC' | 'EXP' | 'QUA' | 'DEV') {
    let [b] = await tx
      .select()
      .from(wmsBins)
      .where(and(eq(wmsBins.warehouseId, warehouseId), eq(wmsBins.code, code)));
    if (!b) {
      await this.ensureWarehouse(tx, companyId, warehouseId);
      [b] = await tx
        .select()
        .from(wmsBins)
        .where(and(eq(wmsBins.warehouseId, warehouseId), eq(wmsBins.code, code)));
    }
    return b;
  }

  async bin(companyId: string, id: string, tx: Tx = this.db) {
    const [b] = await tx
      .select()
      .from(wmsBins)
      .where(and(eq(wmsBins.companyId, companyId), eq(wmsBins.id, id)));
    if (!b) throw notFound('Posição');
    return b;
  }

  // ───────────── stock por posição ─────────────

  async addStock(tx: Tx, a: { companyId: string; warehouseId: string; binId: string; productId: string; lotId?: string | null; quantity: Decimal.Value; receivedAt?: string }) {
    const q = dec(a.quantity);
    if (q.lte(0)) return;
    const [row] = await this.rows<{ id: string }>(
      sql`select id from wms_bin_stock where bin_id = ${a.binId} and product_id = ${a.productId} and lot_id is not distinct from ${a.lotId ?? null}::uuid limit 1`,
      tx,
    );
    if (row) await tx.execute(sql`update wms_bin_stock set quantity = quantity + ${q.toString()}, updated_at = now() where id = ${row.id}`);
    else
      await tx.insert(wmsBinStock).values({
        companyId: a.companyId,
        warehouseId: a.warehouseId,
        binId: a.binId,
        productId: a.productId,
        lotId: a.lotId ?? null,
        quantity: q.toString(),
        receivedAt: a.receivedAt ?? todayIso(),
      });
  }

  /** Retira de uma linha concreta de stock (erro se não houver quantidade) */
  async takeStock(tx: Tx, a: { binId: string; productId: string; lotId?: string | null; quantity: Decimal.Value }) {
    let q = dec(a.quantity);
    const rows = await this.rows<{ id: string; quantity: string; received_at: string }>(
      sql`select id, quantity, received_at from wms_bin_stock where bin_id = ${a.binId} and product_id = ${a.productId}
          and lot_id is not distinct from ${a.lotId ?? null}::uuid and quantity > 0 order by received_at for update`,
      tx,
    );
    const have = rows.reduce((s, r) => s.plus(r.quantity), new Decimal(0));
    if (have.lt(q)) throw bad(`Quantidade insuficiente na posição (existe ${have.toNumber()})`);
    let receivedAt = todayIso();
    for (const r of rows) {
      if (q.lte(0)) break;
      const t = Decimal.min(q, r.quantity);
      receivedAt = iso(r.received_at);
      await tx.execute(sql`update wms_bin_stock set quantity = quantity - ${t.toString()}, updated_at = now() where id = ${r.id}`);
      q = q.minus(t);
    }
    await tx.execute(sql`delete from wms_bin_stock where bin_id = ${a.binId} and quantity <= 0`);
    return { receivedAt };
  }

  /**
   * Escolhe de onde sai uma quantidade, pela regra de rotação.
   * Primeiro posições vendáveis (sem bloqueio, fora da quarentena, lote liberado); depois o resto (o stock saiu mesmo).
   */
  async allocate(
    tx: Tx,
    companyId: string,
    productId: string,
    warehouseId: string,
    quantity: Decimal.Value,
    rotation?: string,
    exclude: string[] = [],
    heldFirst = false,
  ): Promise<Pick[]> {
    const s = await this.settings(companyId, tx);
    const [{ rot }] = await this.rows<{ rot: string }>(sql`select coalesce(nullif(rotation, ''), ${s.rules.rotation}) rot from products where id = ${productId}`, tx);
    const rule = rotation || rot;
    const order =
      rule === 'LIFO'
        ? sql.raw('bs.received_at desc')
        : rule === 'FIFO'
          ? sql.raw('bs.received_at, coalesce(l.created_at, bs.updated_at)')
          : sql.raw('l.expiry_date nulls last, bs.received_at');
    const rows = await this.rows<Row>(
      sql`select bs.id, bs.bin_id, bs.lot_id, bs.quantity::float q,
            (b.blocked or z.type in ('QUARENTENA','DEVOLUCOES') or coalesce(l.status,'LIBERADO') <> 'LIBERADO') held,
            (z.type = 'PICKING') picking, (z.type = 'RECECAO') rec
          from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id left join wms_zones z on z.id = b.zone_id left join wms_lots l on l.id = bs.lot_id
          where bs.company_id = ${companyId} and bs.product_id = ${productId} and bs.warehouse_id = ${warehouseId} and bs.quantity > 0
          order by held ${sql.raw(heldFirst ? 'desc' : 'asc')}, ${order}, picking desc, rec`,
      tx,
    );
    let left = dec(quantity);
    const out: Pick[] = [];
    for (const r of rows) {
      if (left.lte(0)) break;
      if (exclude.includes(r.bin_id)) continue;
      const t = Decimal.min(left, r.q);
      out.push({ rowId: r.id, binId: r.bin_id, lotId: r.lot_id, quantity: t });
      left = left.minus(t);
    }
    return out;
  }

  /** Tira efetivamente o stock escolhido por allocate() */
  async consume(tx: Tx, picks: Pick[]) {
    for (const p of picks) await tx.execute(sql`update wms_bin_stock set quantity = quantity - ${p.quantity.toString()}, updated_at = now() where id = ${p.rowId}`);
    await tx.execute(sql`delete from wms_bin_stock where id in (${sql.join(picks.length ? picks.map((p) => sql`${p.rowId}`) : [sql`null`], sql`, `)}) and quantity <= 0`);
  }

  async logMove(tx: Tx, m: typeof wmsMoves.$inferInsert) {
    await tx.insert(wmsMoves).values({ ...m, quantity: dec(m.quantity).toString() });
  }

  /** Movimento físico entre posições (arrumação, reposição, transferência interna, quarentena…) */
  async move(
    companyId: string,
    user: AuthUser | null,
    a: {
      fromBinId: string;
      toBinId: string;
      productId: string;
      lotId?: string | null;
      quantity: Decimal.Value;
      kind?: string;
      reference?: string;
      taskId?: string | null;
      operatorId?: string | null;
    },
    outer?: Tx,
  ) {
    const run = async (tx: Tx) => {
      const from = await this.bin(companyId, a.fromBinId, tx);
      const to = await this.bin(companyId, a.toBinId, tx);
      if (from.warehouseId !== to.warehouseId) throw bad('As posições são de armazéns diferentes (use uma transferência entre armazéns)');
      if (from.id === to.id) throw bad('Origem e destino iguais');
      if (to.blocked) throw bad(`A posição ${to.code} está bloqueada`);
      if (dec(a.quantity).lte(0)) throw bad('A quantidade tem de ser positiva');
      const { receivedAt } = await this.takeStock(tx, { binId: a.fromBinId, productId: a.productId, lotId: a.lotId, quantity: a.quantity });
      await this.addStock(tx, { companyId, warehouseId: to.warehouseId, binId: to.id, productId: a.productId, lotId: a.lotId, quantity: a.quantity, receivedAt });
      await this.logMove(tx, {
        companyId,
        warehouseId: to.warehouseId,
        kind: a.kind ?? 'MOVIMENTO',
        productId: a.productId,
        lotId: a.lotId ?? null,
        fromBinId: from.id,
        toBinId: to.id,
        quantity: dec(a.quantity).toString(),
        reference: a.reference ?? `${from.code} → ${to.code}`,
        taskId: a.taskId ?? null,
        operatorId: a.operatorId ?? null,
        userId: user?.id ?? null,
      });
      return { from: from.code, to: to.code };
    };
    return outer ? run(outer) : this.db.transaction(run);
  }

  // ───────────── sincronização com os movimentos de stock ─────────────

  /**
   * Reflete nas posições os movimentos de stock ainda não tratados.
   * Na primeira vez distribui o stock existente: pela localização do artigo (se tiver) ou na receção.
   */
  async sync(companyId: string) {
    const [{ pending }] = await this.rows<{ pending: number }>(
      sql`select (select count(*) from stock_movements where company_id = ${companyId} and not wms_done)::int
             + (select case when coalesce((select initialized from wms_settings where company_id = ${companyId}), false) then 0 else 1 end)::int pending`,
    );
    if (!pending) return;
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wms-sync:${companyId}`}))`);
      const s = await this.settings(companyId, tx);
      if (!s.initialized) await this.initialize(tx, companyId);
      const moves = await this.rows<Row>(
        sql`select m.id, m.product_id, m.warehouse_id, m.quantity::float q, m.type, m.reference, m.document_id, m.date
            from stock_movements m join products p on p.id = m.product_id
            where m.company_id = ${companyId} and not m.wms_done and p.track_stock order by m.created_at, m.id limit 5000`,
        tx,
      );
      for (const m of moves) {
        if (String(m.reference).startsWith('WMS·')) continue; // já tratado pelo próprio WMS
        if (m.q > 0) {
          const rec = await this.specialBin(tx, companyId, m.warehouse_id, 'REC');
          await this.addStock(tx, { companyId, warehouseId: m.warehouse_id, binId: rec.id, productId: m.product_id, quantity: m.q, receivedAt: iso(m.date) });
          await this.logMove(tx, {
            companyId,
            warehouseId: m.warehouse_id,
            kind: 'ENTRADA',
            productId: m.product_id,
            toBinId: rec.id,
            quantity: String(m.q),
            reference: m.reference || m.type,
            documentId: m.document_id,
            stockMovementId: m.id,
          });
        } else if (m.q < 0) {
          // devolução a fornecedor: sai primeiro o que está isolado (quarentena / devoluções)
          const picks = await this.allocate(tx, companyId, m.product_id, m.warehouse_id, -m.q, undefined, [], m.type === 'PRET');
          await this.consume(tx, picks);
          for (const p of picks)
            await this.logMove(tx, {
              companyId,
              warehouseId: m.warehouse_id,
              kind: 'SAIDA',
              productId: m.product_id,
              lotId: p.lotId,
              fromBinId: p.binId,
              quantity: p.quantity.toString(),
              reference: m.reference || m.type,
              documentId: m.document_id,
              stockMovementId: m.id,
            });
        }
      }
      if (moves.length)
        await tx.execute(
          sql`update stock_movements set wms_done = true where id in (${sql.join(
            moves.map((m) => sql`${m.id}`),
            sql`, `,
          )})`,
        );
      // movimentos de artigos sem controlo de stock: marca como tratados
      await tx.execute(
        sql`update stock_movements m set wms_done = true from products p where p.id = m.product_id and m.company_id = ${companyId} and not m.wms_done and not p.track_stock`,
      );
    });
  }

  private async initialize(tx: Tx, companyId: string) {
    const whs = await this.rows<{ id: string }>(sql`select id from warehouses where company_id = ${companyId}`, tx);
    for (const w of whs) await this.ensureWarehouse(tx, companyId, w.id);
    const levels = await this.rows<Row>(
      sql`select s.product_id, s.warehouse_id, s.quantity::float q, pl.aisle, pl.rack, pl.level
          from stock_levels s join products p on p.id = s.product_id and p.track_stock
          left join product_locations pl on pl.product_id = s.product_id and pl.warehouse_id = s.warehouse_id
          where s.company_id = ${companyId} and s.quantity > 0`,
      tx,
    );
    for (const l of levels) {
      let binId: string;
      if (l.aisle || l.rack) {
        const code = [l.aisle, l.rack, l.level].filter(Boolean).join('-');
        const [zone] = await this.rows<{ id: string }>(sql`select id from wms_zones where warehouse_id = ${l.warehouse_id} and type = 'PICKING' limit 1`, tx);
        await tx
          .insert(wmsBins)
          .values({
            companyId,
            warehouseId: l.warehouse_id,
            zoneId: zone?.id ?? null,
            code,
            aisle: l.aisle ?? '',
            rack: l.rack ?? '',
            level: l.level ?? '',
            type: 'PICKING',
            fixedProductId: l.product_id,
          })
          .onConflictDoNothing();
        const [b] = await this.rows<{ id: string }>(sql`select id from wms_bins where warehouse_id = ${l.warehouse_id} and code = ${code}`, tx);
        binId = b.id;
      } else binId = (await this.specialBin(tx, companyId, l.warehouse_id, 'REC')).id;
      await this.addStock(tx, { companyId, warehouseId: l.warehouse_id, binId, productId: l.product_id, quantity: l.q });
    }
    await tx.execute(sql`update stock_movements set wms_done = true where company_id = ${companyId} and not wms_done`);
    await tx
      .insert(wmsSettings)
      .values({ companyId, initialized: true })
      .onConflictDoUpdate({ target: wmsSettings.companyId, set: { initialized: true } });
  }

  // ───────────── sugestão de posição (estratégias de arrumação) ─────────────

  /** Volume da unidade base (litros) */
  static volumeL(p: { length_cm?: unknown; width_cm?: unknown; height_cm?: unknown }) {
    return (num(p.length_cm) * num(p.width_cm) * num(p.height_cm)) / 1000;
  }

  /**
   * Sugere a posição de arrumação: FIXA (posição do artigo), MESMO_ARTIGO (onde já existe, com espaço),
   * PROXIMA_LIVRE (posição vazia mais próxima da expedição), ABC (zona conforme a rotação do artigo).
   */
  async suggestBin(companyId: string, productId: string, warehouseId: string, quantity: number, strategy?: string, tx: Tx = this.db) {
    const s = await this.settings(companyId, tx);
    const order = [strategy || s.putaway.strategy, s.putaway.fallback, 'PROXIMA_LIVRE'];
    const [p] = await this.rows<Row>(sql`select length_cm, width_cm, height_cm from products where id = ${productId}`, tx);
    const need = WmsCore.volumeL(p ?? {}) * quantity;
    const free = sql.raw(`(b.capacity_l = 0 or b.capacity_l - coalesce(o.used, 0) >= `);
    const occ = sql`left join (select bs.bin_id, sum(bs.quantity * pp.length_cm * pp.width_cm * pp.height_cm / 1000)::float used, count(distinct bs.product_id)::int prods,
                     bool_or(bs.product_id = ${productId}) has_it
                     from wms_bin_stock bs join products pp on pp.id = bs.product_id where bs.warehouse_id = ${warehouseId} group by 1) o on o.bin_id = b.id`;
    const base = sql`from wms_bins b left join wms_zones z on z.id = b.zone_id ${occ}
      where b.warehouse_id = ${warehouseId} and b.active and not b.blocked and b.type <> 'ESPECIAL' and coalesce(z.type, '') not in ('QUARENTENA','DEVOLUCOES','RECECAO','EXPEDICAO')`;
    for (const st of order) {
      let r: Row[] = [];
      if (st === 'FIXA') r = await this.rows(sql`select b.id, b.code, 'Posição fixa do artigo' why ${base} and b.fixed_product_id = ${productId} order by b.pick_seq limit 1`, tx);
      else if (st === 'MESMO_ARTIGO')
        r = await this.rows(sql`select b.id, b.code, 'Junto do mesmo artigo' why ${base} and o.has_it and ${free}${need}) order by b.pick_seq limit 1`, tx);
      else if (st === 'ABC') {
        const [{ abc }] = await this.rows<{ abc: string }>(sql`select ${sql.raw(ABC_SQL)} abc from products p where p.id = ${productId}`, tx);
        r = await this.rows(
          sql`select b.id, b.code, ${`Zona da classe ${abc}`} why ${base} and coalesce(o.prods, 0) = 0 and (z.abc = ${abc} or (z.abc = '' and ${abc} = 'A' and z.type = 'PICKING'))
              order by b.pick_seq limit 1`,
          tx,
        );
      } else
        r = await this.rows(
          sql`select b.id, b.code, 'Posição livre mais próxima' why ${base} and coalesce(o.prods, 0) = 0 and b.fixed_product_id is null and ${free}${need}) order by (z.type = 'RESERVA') desc, b.pick_seq, b.code limit 1`,
          tx,
        );
      if (r[0]) return { binId: r[0].id as string, code: r[0].code as string, why: r[0].why as string, strategy: st };
    }
    return null;
  }
}

/** Classe ABC de um artigo pelas saídas dos últimos 90 dias (A: 80% das saídas, B: 15%, C: resto) — subconsulta por artigo p */
export const ABC_SQL = `coalesce((select x.cls from (
  select product_id, case when cum <= 0.8 then 'A' when cum <= 0.95 then 'B' else 'C' end cls
  from (select product_id, sum(q) over (order by q desc rows unbounded preceding) / nullif(sum(q) over (), 0) cum
        from (select product_id, sum(-quantity) q from stock_movements where company_id = p.company_id and quantity < 0 and type in ('SALE','SHIP')
              and date >= current_date - 90 group by 1) t) u) x where x.product_id = p.id), 'C')`;
