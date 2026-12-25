import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { addDays, todayIso } from '../../common/util';
import { ABC_SQL, iso, num, pct, r1, r2, WmsCore } from './core';
import { WmsLayoutService } from './layout';
import { stdMinutes, WmsResourcesService } from './resources';
import { WmsReturnsService } from './returns';
import { WmsStockService } from './stock';

type Row = any;
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/**
 * Painel (control tower, operações em tempo real, indicadores, alertas), Warehouse Intelligence
 * e IA (previsões e otimizações calculadas sobre o histórico: médias ponderadas, tendência, desvio-padrão).
 */
@Injectable()
export class WmsIntelService {
  constructor(
    private readonly core: WmsCore,
    private readonly stock: WmsStockService,
    private readonly layout: WmsLayoutService,
    private readonly resources: WmsResourcesService,
    private readonly returns: WmsReturnsService,
  ) {}

  private one(q: ReturnType<typeof sql>) {
    return this.core.rows(q).then((r) => r[0] ?? {});
  }

  // ───────────── painel ─────────────

  async tower(companyId: string) {
    await this.core.sync(companyId);
    const c = companyId;
    const [stock, bins, inbound, putaway, picking, orders, ships, yard, tasks, moves, alerts] = await Promise.all([
      this
        .one(sql`select coalesce(sum(s.quantity * p.average_cost), 0)::float value, coalesce(sum(s.quantity), 0)::float units, count(distinct s.product_id) filter (where s.quantity > 0)::int skus
        from stock_levels s join products p on p.id = s.product_id where s.company_id = ${c}`),
      this.one(sql`select count(*)::int total, count(*) filter (where exists (select 1 from wms_bin_stock bs where bs.bin_id = b.id and bs.quantity > 0))::int used,
        count(*) filter (where b.blocked)::int blocked from wms_bins b where b.company_id = ${c} and b.active and b.type <> 'ESPECIAL'`),
      this.core.rows(sql`select status, count(*)::int n from wms_receipts where company_id = ${c} and status not in ('FECHADA','ANULADA') group by 1`),
      this.one(sql`select count(*)::int lines, coalesce(sum(bs.quantity), 0)::float qty, min(bs.received_at) oldest from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id
        where bs.company_id = ${c} and b.code = 'REC' and bs.quantity > 0`),
      this
        .one(sql`select count(*) filter (where status = 'OPEN' and started_at is null)::int waiting, count(*) filter (where status = 'OPEN' and started_at is not null)::int running,
        count(*) filter (where status = 'DONE' and packed_at is null)::int to_pack, count(*) filter (where status = 'DONE' and packed_at::date = current_date)::int packed_today
        from picking_lists where company_id = ${c}`),
      this.one(sql`select count(*)::int n, coalesce(sum(gross_total), 0)::float value from documents d where d.company_id = ${c} and d.document_type = 'NE' and d.status = 'N'
        and not exists (select 1 from picking_list_orders o join picking_lists l on l.id = o.picking_id where o.document_id = d.id and l.status in ('OPEN','DONE'))`),
      this.core.rows(
        sql`select status, count(*)::int n from wms_shipments where company_id = ${c} and (date = current_date or status in ('PLANEADA','CARGA','CARREGADA')) group by 1`,
      ),
      this.one(sql`select count(*) filter (where status = 'PARQUE')::int parked, count(*) filter (where status = 'CAIS')::int docked,
        count(*) filter (where status = 'AGENDADA' and scheduled_at::date = current_date)::int expected from wms_yard_visits where company_id = ${c}`),
      this.one(sql`select count(*) filter (where status in ('PENDENTE','ATRIBUIDA','CURSO'))::int open, count(*) filter (where status = 'PENDENTE')::int unassigned,
        count(*) filter (where status = 'CURSO')::int running, count(*) filter (where status in ('PENDENTE','ATRIBUIDA','CURSO') and due_at < now())::int late,
        count(*) filter (where status = 'CONCLUIDA' and done_at::date = current_date)::int done_today from wms_tasks where company_id = ${c}`),
      this.core.rows(
        sql`select kind, count(*)::int n, coalesce(sum(quantity), 0)::float qty from wms_moves where company_id = ${c} and created_at::date = current_date group by 1`,
      ),
      this.alerts(companyId),
    ]);
    const statusMap = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.status, r.n]));
    const mv = Object.fromEntries((moves as Row[]).map((m) => [m.kind, { n: m.n, qty: m.qty }]));
    return {
      stock: { ...stock, value: r2(num(stock.value)) },
      bins: { ...bins, occupancyPct: pct(num(bins.used), num(bins.total)) },
      inbound: statusMap(inbound as Row[]),
      putaway: { ...putaway, oldest: putaway.oldest ? iso(putaway.oldest) : null },
      picking,
      ordersToPrepare: orders,
      shipments: statusMap(ships as Row[]),
      yard,
      tasks,
      today: mv,
      alerts: { total: alerts.length, critical: alerts.filter((a) => a.level === 'CRITICO').length, top: alerts.slice(0, 8) },
    };
  }

  /** Operações em tempo real */
  async live(companyId: string) {
    const [tasks, moves, pickings, docks] = await Promise.all([
      this.resources.tasks(companyId, { status: 'OPEN' }),
      this.core
        .rows(sql`select m.id, m.kind, m.quantity::float quantity, m.reference, m.created_at "createdAt", p.code, p.description, fb.code "from", tb.code "to", o.name operator, l.code lot
        from wms_moves m join products p on p.id = m.product_id left join wms_bins fb on fb.id = m.from_bin_id left join wms_bins tb on tb.id = m.to_bin_id
        left join wms_operators o on o.id = m.operator_id left join wms_lots l on l.id = m.lot_id
        where m.company_id = ${companyId} order by m.created_at desc limit 40`),
      this.core.rows(sql`select l.id, l.number, l.strategy, l.wave_code "waveCode", l.started_at "startedAt", o.name operator,
          (select count(*)::int from picking_list_orders x where x.picking_id = l.id) orders
        from picking_lists l left join wms_operators o on o.id = l.operator_id where l.company_id = ${companyId} and l.status = 'OPEN' order by l.number`),
      this.core.rows(sql`select k.code, k.name, v.plate, v.kind, v.docked_at "dockedAt", v.carrier from wms_docks k
        left join wms_yard_visits v on v.dock_id = k.id and v.status = 'CAIS' where k.company_id = ${companyId} and k.active order by k.code`),
    ]);
    const byOp = new Map<string, Row>();
    for (const t of tasks) {
      const k = t.operator ?? 'Por atribuir';
      const g = byOp.get(k) ?? { operator: k, running: 0, assigned: 0, minutes: 0 };
      if (t.status === 'CURSO') g.running++;
      else g.assigned++;
      g.minutes = r1(g.minutes + t.stdMin);
      byOp.set(k, g);
    }
    return { tasks: tasks.slice(0, 60), byOperator: [...byOp.values()], moves, pickings, docks, at: new Date().toISOString() };
  }

  /** Indicadores (KPI) do período */
  async kpis(companyId: string, from?: string, to?: string) {
    const f = from || addDays(todayIso(), -30);
    const t = to || todayIso();
    const c = companyId;
    const [dts, cycle, inv, ship, prod, lines, occ, s] = await Promise.all([
      this.one(sql`select avg(extract(epoch from (closed_at - coalesce(arrived_at, created_at))) / 3600)::float hours, count(*)::int n
        from wms_receipts where company_id = ${c} and status = 'FECHADA' and closed_at::date between ${f} and ${t}`),
      this.one(sql`select avg(extract(epoch from (coalesce(packed_at, completed_at) - created_at)) / 3600)::float hours, count(*)::int n
        from picking_lists where company_id = ${c} and status = 'DONE' and coalesce(packed_at, completed_at)::date between ${f} and ${t}`),
      this.one(
        sql`select count(*)::int lines, count(*) filter (where abs(coalesce(l.counted_qty, l.system_qty) - l.system_qty) < 0.0001)::int exact
        from stock_count_lines l join stock_counts k on k.id = l.count_id where k.company_id = ${c} and k.status = 'Fechado' and k.closed_at::date between ${f} and ${t}`,
      ).catch(() => ({})),
      this.one(
        sql`select count(*)::int n, count(*) filter (where departed_at::date <= date)::int on_time from wms_shipments where company_id = ${c} and status = 'EXPEDIDA' and date between ${f} and ${t}`,
      ),
      this.resources.productivity(companyId, f, t),
      // Nível de serviço: pelas linhas registadas nos pickings concluídos (falta = encomendado − separado)
      this.one(sql`with pl as (
          select x.document_id, x.ordered, x.picked, x.shortage, x.shortage_action from picking_lines x join picking_lists l on l.id = x.picking_id
          where l.company_id = ${c} and l.status = 'DONE' and l.completed_at::date between ${f} and ${t})
        select coalesce(sum(ordered), 0)::float ordered, coalesce(sum(picked), 0)::float picked, count(distinct document_id)::int orders,
          (select count(*)::int from (select document_id from pl group by document_id having max(shortage) <= 0) o) orders_ok,
          count(*)::int lines, count(*) filter (where shortage <= 0)::int lines_ok,
          count(*) filter (where shortage_action = 'CANCEL')::int lines_cancelled, count(*) filter (where shortage_action = 'KEEP')::int lines_kept
        from pl`),
      this.layout.capacity(companyId),
      this.core.settings(companyId),
    ]);
    const days = Math.max(1, Math.round((new Date(t).getTime() - new Date(f).getTime()) / 86400000) + 1);
    const monthly = Object.entries(s.costs)
      .filter(([k]) => k.startsWith('monthly'))
      .reduce((a, [, v]) => a + num(v), 0);
    const periodCost = (monthly * days) / 30;
    return {
      from: f,
      to: t,
      dockToStockHours: dts.hours != null ? r1(dts.hours) : null,
      receipts: num(dts.n),
      orderCycleHours: cycle.hours != null ? r1(cycle.hours) : null,
      pickings: num(cycle.n),
      fillRatePct: pct(num(lines.picked), num(lines.ordered)),
      ordersPicked: num(lines.orders),
      ordersSatisfiedPct: num(lines.orders) ? pct(num(lines.orders_ok), num(lines.orders)) : null,
      linesSatisfiedPct: num(lines.lines) ? pct(num(lines.lines_ok), num(lines.lines)) : null,
      linesCancelled: num(lines.lines_cancelled),
      linesKept: num(lines.lines_kept),
      inventoryAccuracyPct: num((inv as Row).lines) ? pct(num((inv as Row).exact), num((inv as Row).lines)) : null,
      onTimeShippingPct: num(ship.n) ? pct(num(ship.on_time), num(ship.n)) : null,
      shipments: num(ship.n),
      linesPerHour: prod.total.minutes ? r1(prod.total.lines / (prod.total.minutes / 60)) : null,
      performancePct: prod.total.performancePct,
      occupancyPct: occ.total.usedPct,
      costPerOrder: num(lines.orders) && periodCost ? r2(periodCost / num(lines.orders)) : null,
      costPerLine: prod.total.lines && periodCost ? r2(periodCost / prod.total.lines) : null,
    };
  }

  /** Alertas: ruturas, mínimos, validades, quarentena, receções atrasadas, tarefas, manutenção, cais, consistência */
  async alerts(companyId: string) {
    const c = companyId;
    const s = await this.core.settings(companyId);
    const [low, expiring, held, lateRec, lateTasks, maint, longDock, oldRec, diff] = await Promise.all([
      this.core.rows(sql`select p.id, p.code, p.description, coalesce(sum(s.quantity), 0)::float stock, p.min_stock::float min, p.safety_stock::float safety,
          coalesce((select sum(r.quantity) from stock_reservations r where r.product_id = p.id), 0)::float reserved,
          exists (select 1 from document_lines dl join documents d on d.id = dl.document_id where dl.product_id = p.id and d.document_type = 'NE' and d.status = 'N') ordered
        from products p left join stock_levels s on s.product_id = p.id
        where p.company_id = ${c} and p.track_stock and p.active group by p.id
        having coalesce(sum(s.quantity), 0) < greatest(p.min_stock, p.safety_stock) or (coalesce(sum(s.quantity), 0) <= 0 and exists (select 1 from document_lines dl join documents d on d.id = dl.document_id where dl.product_id = p.id and d.document_type = 'NE' and d.status = 'N'))
        order by 4 limit 100`),
      this.core.rows(sql`select l.id, l.code lot, l.expiry_date expiry, p.code, p.description, sum(bs.quantity)::float qty from wms_lots l join products p on p.id = l.product_id
        join wms_bin_stock bs on bs.lot_id = l.id and bs.quantity > 0 where l.company_id = ${c} and l.expiry_date <= current_date + ${s.rules.expiryAlertDays}::int
        group by 1, 2, 3, 4, 5 order by 3 limit 100`),
      this.one(sql`select count(distinct bs.product_id)::int products, coalesce(sum(bs.quantity * p.average_cost), 0)::float value from wms_bin_stock bs
        join wms_bins b on b.id = bs.bin_id left join wms_zones z on z.id = b.zone_id join products p on p.id = bs.product_id
        where bs.company_id = ${c} and bs.quantity > 0 and (z.type in ('QUARENTENA','DEVOLUCOES') or b.blocked)`),
      this.core.rows(
        sql`select id, number, supplier_id, expected_date from wms_receipts where company_id = ${c} and status in ('PREVISTA','AGENDADA') and expected_date < current_date limit 50`,
      ),
      this.one(
        sql`select count(*)::int n from wms_tasks where company_id = ${c} and status in ('PENDENTE','ATRIBUIDA','CURSO') and (due_at < now() or created_at < now() - interval '1 day')`,
      ),
      this.core.rows(
        sql`select id, code, name, next_maintenance next from wms_equipment where company_id = ${c} and status <> 'INATIVO' and next_maintenance <= current_date + 15 order by 4`,
      ),
      this.core.rows(sql`select v.id, v.plate, k.code dock, v.docked_at from wms_yard_visits v left join wms_docks k on k.id = v.dock_id
        where v.company_id = ${c} and v.status = 'CAIS' and v.docked_at < now() - make_interval(mins => ${s.rules.maxDockMinutes}::int)`),
      this.one(sql`select count(*)::int lines, min(bs.received_at) oldest from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id
        where bs.company_id = ${c} and b.code = 'REC' and bs.quantity > 0 and bs.received_at < current_date - 1`),
      this
        .one(sql`select count(*)::int n from (select s.product_id, s.warehouse_id, s.quantity - coalesce((select sum(bs.quantity) from wms_bin_stock bs where bs.product_id = s.product_id and bs.warehouse_id = s.warehouse_id), 0) d
        from stock_levels s join products p on p.id = s.product_id and p.track_stock where s.company_id = ${c}) x where abs(d) > 0.0001`),
    ]);
    const out: Row[] = [];
    const today = todayIso();
    for (const l of low) {
      const level = l.stock <= 0 ? 'CRITICO' : l.safety && l.stock < l.safety ? 'ALTO' : 'MEDIO';
      out.push({
        level,
        type: l.stock <= 0 ? 'RUTURA' : 'MINIMO',
        title: `${l.code} ${l.stock <= 0 ? 'em rutura' : 'abaixo do mínimo'}${l.ordered ? ' (com encomendas)' : ''}`,
        detail: `${l.description} · stock ${l.stock}${l.min ? ` · mínimo ${l.min}` : ''}`,
        link: '/logistica/stocks',
      });
    }
    for (const e of expiring) {
      const exp = iso(e.expiry);
      out.push({
        level: exp < today ? 'CRITICO' : 'ALTO',
        type: 'VALIDADE',
        title: `Lote ${e.lot} de ${e.code} ${exp < today ? 'fora de validade' : `expira a ${exp}`}`,
        detail: `${e.description} · ${e.qty} em stock`,
        link: '/logistica/lotes',
      });
    }
    if (num(held.products))
      out.push({
        level: 'MEDIO',
        type: 'QUARENTENA',
        title: `${held.products} artigo(s) em quarentena / bloqueados`,
        detail: `Valor ${r2(num(held.value))} €`,
        link: '/logistica/danificados',
      });
    for (const r of lateRec)
      out.push({ level: 'ALTO', type: 'RECECAO', title: `Receção n.º ${r.number} atrasada`, detail: `Prevista para ${iso(r.expected_date)}`, link: '/logistica/rececoes' });
    if (num(lateTasks.n))
      out.push({
        level: 'MEDIO',
        type: 'TAREFAS',
        title: `${lateTasks.n} tarefa(s) atrasada(s)`,
        detail: 'Fora do prazo ou abertas há mais de um dia',
        link: '/logistica/tarefas',
      });
    for (const m of maint)
      out.push({
        level: iso(m.next) < today ? 'ALTO' : 'BAIXO',
        type: 'MANUTENCAO',
        title: `Manutenção de ${m.code} ${iso(m.next) < today ? 'em atraso' : `a ${iso(m.next)}`}`,
        detail: m.name,
        link: '/logistica/equipamentos',
      });
    for (const v of longDock)
      out.push({
        level: 'MEDIO',
        type: 'CAIS',
        title: `${v.plate || 'Viatura'} há demasiado tempo no cais ${v.dock ?? ''}`,
        detail: `Máximo ${s.rules.maxDockMinutes} min`,
        link: '/logistica/parque',
      });
    if (num(oldRec.lines))
      out.push({ level: 'MEDIO', type: 'ARRUMACAO', title: `${oldRec.lines} linha(s) por arrumar há mais de um dia`, detail: 'Na zona de receção', link: '/logistica/arrumacao' });
    if (num(diff.n))
      out.push({
        level: 'ALTO',
        type: 'CONSISTENCIA',
        title: `${diff.n} diferença(s) entre o stock e as posições`,
        detail: 'Use "Acertar posições" nos movimentos',
        link: '/logistica/movimentos',
      });
    const rank: Record<string, number> = { CRITICO: 0, ALTO: 1, MEDIO: 2, BAIXO: 3 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  // ───────────── Warehouse Intelligence ─────────────

  async stocks(companyId: string) {
    await this.core.sync(companyId);
    const [byWh, byZone, byFamily, abc] = await Promise.all([
      this.core
        .rows(sql`select w.code, w.name, coalesce(sum(s.quantity * p.average_cost), 0)::float value, coalesce(sum(s.quantity), 0)::float units, count(*) filter (where s.quantity > 0)::int skus
        from warehouses w left join stock_levels s on s.warehouse_id = w.id left join products p on p.id = s.product_id where w.company_id = ${companyId} group by 1, 2 order by 3 desc`),
      this.core.rows(sql`select coalesce(z.name, 'Sem zona') zone, z.type, coalesce(sum(bs.quantity * p.average_cost), 0)::float value, coalesce(sum(bs.quantity), 0)::float units
        from wms_bin_stock bs join wms_bins b on b.id = bs.bin_id left join wms_zones z on z.id = b.zone_id join products p on p.id = bs.product_id
        where bs.company_id = ${companyId} and bs.quantity > 0 group by 1, 2 order by 3 desc`),
      this.core
        .rows(sql`select coalesce(nullif(split_part(p.family, '>', 1), ''), 'Sem família') family, coalesce(sum(s.quantity * p.average_cost), 0)::float value, coalesce(sum(s.quantity), 0)::float units
        from stock_levels s join products p on p.id = s.product_id where s.company_id = ${companyId} and s.quantity > 0 group by 1 order by 2 desc limit 20`),
      this.core.rows(sql`select cls, count(*)::int products, coalesce(sum(value), 0)::float value from (select ${sql.raw(ABC_SQL)} cls,
          (select coalesce(sum(s.quantity), 0) from stock_levels s where s.product_id = p.id) * p.average_cost value
        from products p where p.company_id = ${companyId} and p.track_stock and p.active) x group by 1 order by 1`),
    ]);
    return { byWarehouse: byWh, byZone, byFamily: byFamily.map((f) => ({ ...f, family: String(f.family).trim() })), abc };
  }

  /** Rotação: vezes que o stock roda no ano, cobertura em dias, artigos lentos e parados */
  async rotation(companyId: string) {
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.average_cost::float cost, coalesce((select sum(quantity) from stock_levels s where s.product_id = p.id), 0)::float stock,
        coalesce((select sum(-quantity) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 365), 0)::float out365,
        coalesce((select sum(-quantity) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date >= current_date - 90), 0)::float out90,
        (select max(date) from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.type in ('SALE','SHIP')) "lastOut"
      from products p where p.company_id = ${companyId} and p.track_stock and p.active`);
    const out = rows
      .map((r) => {
        const turns = r.stock > 0 ? r1(r.out365 / r.stock) : null;
        const cover = r.out90 ? Math.round(r.stock / (r.out90 / 90)) : null;
        const idle = r.lastOut ? Math.round((Date.now() - new Date(r.lastOut).getTime()) / 86400000) : null;
        const cls =
          r.stock <= 0
            ? 'SEM STOCK'
            : !r.out90
              ? idle == null || idle > 180
                ? 'PARADO'
                : 'LENTO'
              : cover != null && cover > 120
                ? 'LENTO'
                : cover != null && cover < 15
                  ? 'RÁPIDO'
                  : 'NORMAL';
        return { ...r, lastOut: r.lastOut ? iso(r.lastOut) : null, turns, coverDays: cover, idleDays: idle, value: r2(r.stock * r.cost), cls };
      })
      .filter((r) => r.stock > 0 || r.out90 > 0);
    const summary = ['RÁPIDO', 'NORMAL', 'LENTO', 'PARADO', 'SEM STOCK'].map((k) => ({
      cls: k,
      products: out.filter((r) => r.cls === k).length,
      value: r2(out.filter((r) => r.cls === k).reduce((a, r) => a + r.value, 0)),
    }));
    const tv = out.reduce((a, r) => a + r.value, 0);
    const cogs = out.reduce((a, r) => a + r.out365 * r.cost, 0);
    return { rows: out.sort((a, b) => b.value - a.value), summary, turns: tv ? r1(cogs / tv) : null };
  }

  occupancy(companyId: string) {
    return this.layout.capacity(companyId);
  }

  productivity(companyId: string, from?: string, to?: string) {
    return this.resources.productivity(companyId, from, to);
  }

  /** Custos logísticos: custos fixos (configuração), mão de obra (tempos das tarefas), manutenção e quebras */
  async costs(companyId: string, from?: string, to?: string) {
    const f = from || addDays(todayIso(), -30);
    const t = to || todayIso();
    const days = Math.max(1, Math.round((new Date(t).getTime() - new Date(f).getTime()) / 86400000) + 1);
    const s = await this.core.settings(companyId);
    const [prod, maint, losses, vol, bins] = await Promise.all([
      this.resources.productivity(companyId, f, t),
      this.one(sql`select coalesce(sum(cost), 0)::float v from wms_maintenance where company_id = ${companyId} and date between ${f} and ${t}`),
      this.returns.losses(companyId, f, t),
      this.one(sql`select (select count(*) from wms_shipments where company_id = ${companyId} and status = 'EXPEDIDA' and date between ${f} and ${t})::int shipments,
        (select count(distinct x.document_id) from picking_lists l join picking_list_orders x on x.picking_id = l.id where l.company_id = ${companyId} and l.status = 'DONE' and l.completed_at::date between ${f} and ${t})::int orders,
        (select count(*) from wms_receipts where company_id = ${companyId} and status = 'FECHADA' and closed_at::date between ${f} and ${t})::int receipts,
        (select coalesce(sum(quantity), 0) from wms_moves where company_id = ${companyId} and kind = 'SAIDA' and created_at::date between ${f} and ${t})::float units_out`),
      this.one(sql`select count(*)::int n from wms_bins where company_id = ${companyId} and active and type <> 'ESPECIAL'`),
    ]);
    const k = days / 30;
    const lines = [
      { item: 'Renda / instalações', value: r2(num(s.costs.monthlyRent) * k) },
      { item: 'Pessoal (fixo)', value: r2(num(s.costs.monthlyStaff) * k) },
      { item: 'Equipamentos', value: r2(num(s.costs.monthlyEquipment) * k) },
      { item: 'Embalagem', value: r2(num(s.costs.monthlyPackaging) * k) },
      { item: 'Energia', value: r2(num(s.costs.monthlyEnergy) * k) },
      { item: 'Outros', value: r2(num(s.costs.monthlyOther) * k) },
      { item: 'Mão de obra (tempo das tarefas)', value: r2(prod.operators.reduce((a, o) => a + o.laborCost, 0)) },
      { item: 'Manutenção', value: r2(num(maint.v)) },
      { item: 'Quebras e perdas', value: r2(losses.total) },
    ];
    const total = r2(lines.reduce((a, l) => a + l.value, 0));
    const per = (n: number) => (n ? r2(total / n) : null);
    return {
      from: f,
      to: t,
      lines,
      total,
      volume: vol,
      perOrder: per(num(vol.orders)),
      perShipment: per(num(vol.shipments)),
      perUnit: per(num(vol.units_out)),
      perBinMonth: num(bins.n) ? r2(total / k / num(bins.n)) : null,
      perM2Month: num(s.costs.areaM2) ? r2(total / k / num(s.costs.areaM2)) : null,
      configured: lines.slice(0, 6).some((l) => l.value > 0),
    };
  }

  losses(companyId: string, from?: string, to?: string) {
    return this.returns.losses(companyId, from, to);
  }

  // ───────────── IA ─────────────

  /** Consumo diário previsto: média ponderada das últimas 8 semanas (mais peso às recentes) e tendência */
  private async demand(companyId: string) {
    const rows = await this.core.rows(sql`
      select m.product_id id, ((current_date - m.date) / 7)::int wk, sum(-m.quantity)::float q
      from stock_movements m where m.company_id = ${companyId} and m.quantity < 0 and m.type in ('SALE','SHIP') and m.date > current_date - 56 group by 1, 2`);
    const by = new Map<string, number[]>();
    for (const r of rows) {
      const a = by.get(r.id) ?? new Array(8).fill(0);
      if (r.wk < 8) a[r.wk] += r.q;
      by.set(r.id, a);
    }
    const out = new Map<string, { daily: number; trendPct: number; weekly: number[] }>();
    for (const [id, w] of by) {
      const weights = [8, 7, 6, 5, 4, 3, 2, 1];
      const wavg = w.reduce((a, q, i) => a + q * weights[i], 0) / weights.reduce((a, b) => a + b, 0);
      const recent = (w[0] + w[1] + w[2] + w[3]) / 4;
      const older = (w[4] + w[5] + w[6] + w[7]) / 4;
      out.set(id, { daily: wavg / 7, trendPct: older ? r1(((recent - older) / older) * 100) : recent ? 100 : 0, weekly: [...w].reverse() });
    }
    return out;
  }

  /** Previsão de ruturas: dias até acabar o disponível face ao prazo do fornecedor e às encomendas a caminho */
  async stockouts(companyId: string) {
    const [dem, mm] = await Promise.all([this.demand(companyId), this.stock.minMax(companyId)]);
    const onOrder = await this.core.rows(sql`select pl.product_id id, sum((pl.quantity - pl.received_qty) * pl.unit_factor)::float q, min(d.expected_date) eta
      from purchase_lines pl join purchase_documents d on d.id = pl.document_id where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and pl.quantity > pl.received_qty group by 1`);
    const reserved = await this.core.rows(sql`select product_id id, sum(quantity)::float q from stock_reservations where company_id = ${companyId} group by 1`);
    const oo = new Map(onOrder.map((o) => [o.id, o]));
    const rs = new Map(reserved.map((o) => [o.id, num(o.q)]));
    const today = todayIso();
    const out: Row[] = [];
    for (const p of mm as Row[]) {
      const d = dem.get(p.id);
      if (!d || d.daily <= 0) continue;
      const daily = d.daily * (1 + Math.max(-50, Math.min(100, d.trendPct)) / 200);
      const avail = Math.max(0, p.stock - (rs.get(p.id) ?? 0));
      const days = Math.floor(avail / daily);
      const o = oo.get(p.id);
      const eta = o?.eta ? iso(o.eta) : null;
      const etaDays = eta ? Math.max(0, Math.round((new Date(eta).getTime() - new Date(today).getTime()) / 86400000)) : null;
      const covered = !!o && etaDays != null && etaDays <= days;
      const risk = days <= 0 ? 'RUTURA' : days < p.leadDays && !covered ? 'ALTO' : days < p.leadDays * 1.5 && !covered ? 'MEDIO' : 'BAIXO';
      if (risk === 'BAIXO') continue;
      out.push({
        id: p.id,
        code: p.code,
        description: p.description,
        stock: p.stock,
        available: r2(avail),
        dailyForecast: r2(daily),
        trendPct: d.trendPct,
        daysLeft: days,
        stockoutDate: addDays(today, days),
        leadDays: p.leadDays,
        onOrder: o ? r2(o.q) : 0,
        eta,
        risk,
        weekly: d.weekly,
      });
    }
    const rank: Record<string, number> = { RUTURA: 0, ALTO: 1, MEDIO: 2 };
    return out.sort((a, b) => rank[a.risk] - rank[b.risk] || a.daysLeft - b.daysLeft);
  }

  /** Reposição inteligente: quanto encomendar para cobrir o prazo + o ciclo, com a segurança calculada */
  async replenishment(companyId: string) {
    const [dem, mm] = await Promise.all([this.demand(companyId), this.stock.minMax(companyId)]);
    const onOrder = await this.core.rows(sql`select pl.product_id id, sum((pl.quantity - pl.received_qty) * pl.unit_factor)::float q
      from purchase_lines pl join purchase_documents d on d.id = pl.document_id where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and pl.quantity > pl.received_qty group by 1`);
    const sup = await this.core.rows(
      sql`select p.id, s.name supplier, p.purchase_unit pu, p.units_per_pallet::float upp from products p left join suppliers s on s.id = p.supplier_id where p.company_id = ${companyId}`,
    );
    const oo = new Map(onOrder.map((o) => [o.id, num(o.q)]));
    const sm = new Map(sup.map((s) => [s.id, s]));
    const out: Row[] = [];
    for (const p of mm as Row[]) {
      const d = dem.get(p.id);
      const daily = d ? d.daily * (1 + Math.max(-50, Math.min(100, d.trendPct)) / 200) : p.daily;
      if (!daily) continue;
      const safety = p.suggested.safetyStock;
      const reorderPoint = Math.ceil(daily * p.leadDays + safety);
      const target = Math.ceil(reorderPoint + daily * (p.cls === 'A' ? 14 : p.cls === 'B' ? 30 : 60));
      const position = p.stock + (oo.get(p.id) ?? 0);
      if (position > reorderPoint) continue;
      let qty = Math.max(0, target - position);
      const upp = num(sm.get(p.id)?.upp);
      const palletRounded = upp && qty > upp * 0.7 ? Math.ceil(qty / upp) * upp : qty;
      qty = Math.ceil(palletRounded);
      out.push({
        id: p.id,
        code: p.code,
        description: p.description,
        supplier: sm.get(p.id)?.supplier ?? null,
        cls: p.cls,
        stock: p.stock,
        onOrder: oo.get(p.id) ?? 0,
        dailyForecast: r2(daily),
        trendPct: d?.trendPct ?? 0,
        leadDays: p.leadDays,
        safetyStock: safety,
        reorderPoint,
        target,
        quantity: qty,
        roundedToPallet: palletRounded !== Math.max(0, target - position),
        urgency: p.stock <= safety ? 'URGENTE' : 'NORMAL',
      });
    }
    return out.sort((a, b) => (a.urgency === b.urgency ? a.code.localeCompare(b.code) : a.urgency === 'URGENTE' ? -1 : 1));
  }

  /** Otimização de localizações: as propostas de slotting com maior ganho de percurso */
  async slotting(companyId: string) {
    const s = await this.layout.slotting(companyId);
    const moves = s.rows.filter((r: Row) => r.suggestion).sort((a: Row, b: Row) => b.score - a.score);
    return { summary: s.summary, proposals: moves.slice(0, 50), estimatedSavedSteps: Math.round(moves.reduce((a: number, r: Row) => a + (r.cls === 'A' ? r.picks90 / 2 : 0), 0)) };
  }

  /** Previsão de carga de trabalho (próximos 7 dias): histórico por dia da semana + trabalho já conhecido */
  async workload(companyId: string) {
    const [hist, ops, open, recs, visits] = await Promise.all([
      this.core.rows(sql`select extract(dow from done_at)::int dow, kind, count(*)::float / 8 tasks, coalesce(sum(lines), 0)::float / 8 lines
        from wms_tasks where company_id = ${companyId} and status = 'CONCLUIDA' and done_at > now() - interval '56 days' group by 1, 2`),
      this.resources.operators(companyId),
      this.resources.tasks(companyId, { status: 'OPEN' }),
      this.core.rows(sql`select r.expected_date d, count(l.id)::int lines from wms_receipts r join wms_receipt_lines l on l.receipt_id = r.id
        where r.company_id = ${companyId} and r.status in ('PREVISTA','AGENDADA') and r.expected_date between current_date and current_date + 7 group by 1`),
      this.core.rows(sql`select scheduled_at::date d, kind, count(*)::int n from wms_yard_visits where company_id = ${companyId} and status = 'AGENDADA'
        and scheduled_at::date between current_date and current_date + 7 group by 1, 2`),
    ]);
    const orders = await this.one(sql`select count(*)::int n, coalesce(sum((select count(*) from document_lines l where l.document_id = d.id)), 0)::int lines
      from documents d where d.company_id = ${companyId} and d.document_type = 'NE' and d.status = 'N'`);
    const available = ops.filter((o) => o.active && o.role !== 'MOTORISTA').length * 7.5 * 60;
    const backlog = open.reduce((a, t) => a + t.stdMin, 0);
    const days: Row[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(todayIso(), i);
      const dow = new Date(date + 'T12:00:00').getDay();
      const h = hist.filter((x) => x.dow === dow);
      let minutes = h.reduce((a, x) => a + stdMinutes(x.kind, x.lines / Math.max(1, x.tasks)) * x.tasks, 0);
      const known: string[] = [];
      const rl = recs.filter((r) => iso(r.d) === date).reduce((a, r) => a + num(r.lines), 0);
      if (rl) {
        minutes += stdMinutes('DESCARGA', rl) + stdMinutes('ARRUMACAO', rl);
        known.push(`${rl} linha(s) a receber`);
      }
      const vv = visits.filter((v) => iso(v.d) === date);
      for (const v of vv) known.push(`${v.n} ${v.kind === 'CARGA' ? 'carga(s)' : 'descarga(s)'} agendada(s)`);
      if (i === 0) {
        minutes += backlog;
        if (orders.n) {
          minutes += stdMinutes('PICKING', num(orders.lines)) + stdMinutes('EMBALAGEM', num(orders.lines));
          known.push(`${orders.n} encomenda(s) por preparar`);
        }
        if (open.length) known.push(`${open.length} tarefa(s) em aberto`);
      }
      const weekend = dow === 0 || dow === 6;
      days.push({
        date,
        weekday: WEEKDAYS[dow],
        hours: r1(minutes / 60),
        operatorsNeeded: Math.ceil(minutes / (7.5 * 60)),
        capacityHours: weekend ? 0 : r1(available / 60),
        loadPct: weekend ? null : pct(minutes, available),
        known,
      });
    }
    return { days, operators: ops.filter((o) => o.active).length, backlogHours: r1(backlog / 60) };
  }

  /** Deteção de anomalias: saídas fora do padrão, acertos grandes, movimentos fora de horas e diferenças de contagem */
  async anomalies(companyId: string) {
    const [daily, adjusts, offHours, counts] = await Promise.all([
      this.core.rows(sql`
        with d as (select product_id, date, sum(-quantity)::float q from stock_movements where company_id = ${companyId} and quantity < 0 and type in ('SALE','SHIP') and date > current_date - 60 group by 1, 2),
        s as (select product_id, avg(q) mu, stddev_samp(q) sd, count(*) n from d group by 1 having count(*) >= 5)
        select d.product_id id, p.code, p.description, d.date, d.q, s.mu::float mu, s.sd::float sd, ((d.q - s.mu) / nullif(s.sd, 0))::float z
        from d join s on s.product_id = d.product_id join products p on p.id = d.product_id
        where d.date > current_date - 14 and s.sd > 0 and (d.q - s.mu) / s.sd > 3 order by z desc limit 30`),
      this.core.rows(sql`select m.id, m.date, m.quantity::float q, m.reason, m.reference, p.code, p.description, (abs(m.quantity) * p.average_cost)::float value
        from stock_movements m join products p on p.id = m.product_id
        where m.company_id = ${companyId} and m.type in ('ADJUST','OUT','INV') and m.date > current_date - 30 and abs(m.quantity) * p.average_cost > 250 order by value desc limit 30`),
      this.core.rows(sql`select m.id, m.created_at "createdAt", m.kind, m.quantity::float q, p.code, m.reference from wms_moves m join products p on p.id = m.product_id
        where m.company_id = ${companyId} and m.created_at > now() - interval '30 days' and (extract(hour from m.created_at at time zone 'Europe/Lisbon') < 6 or extract(hour from m.created_at at time zone 'Europe/Lisbon') >= 23)
          and m.kind in ('MOVIMENTO','AJUSTE','ABATE') order by m.created_at desc limit 30`),
      this.core
        .rows(
          sql`select k.id, k.number, l.product_id, p.code, p.description, l.system_qty::float system, l.counted_qty::float counted
        from stock_count_lines l join stock_counts k on k.id = l.count_id join products p on p.id = l.product_id
        where k.company_id = ${companyId} and k.created_at > now() - interval '90 days' and l.counted_qty is not null and l.system_qty > 0
          and abs(l.counted_qty - l.system_qty) / l.system_qty > 0.2 order by abs(l.counted_qty - l.system_qty) * p.average_cost desc limit 30`,
        )
        .catch(() => [] as Row[]),
    ]);
    const out: Row[] = [];
    for (const d of daily)
      out.push({
        type: 'SAIDA_ANORMAL',
        severity: d.z > 5 ? 'ALTA' : 'MEDIA',
        title: `${d.code}: saída de ${r1(d.q)} a ${iso(d.date)}`,
        detail: `Média ${r1(d.mu)} ± ${r1(d.sd)} (z = ${r1(d.z)})`,
      });
    for (const a of adjusts)
      out.push({
        type: 'ACERTO',
        severity: a.value > 1000 ? 'ALTA' : 'MEDIA',
        title: `${a.code}: ${a.reason || 'acerto'} de ${r1(a.q)} (${r2(a.value)} €)`,
        detail: `${iso(a.date)} · ${a.reference}`,
      });
    for (const o of offHours)
      out.push({
        type: 'FORA_DE_HORAS',
        severity: 'MEDIA',
        title: `${o.code}: ${o.kind.toLowerCase()} fora de horas`,
        detail: `${new Date(o.createdAt).toLocaleString('pt-PT')} · ${o.reference}`,
      });
    for (const c of counts)
      out.push({ type: 'CONTAGEM', severity: 'MEDIA', title: `${c.code}: contagem ${c.counted} vs sistema ${c.system}`, detail: `Inventário n.º ${c.number}` });
    return out;
  }

  /** Simulação de capacidade: crescimento do volume e novos artigos → ocupação projetada e mês em que enche */
  async capacity(companyId: string, growthPct = 10, newSkus = 0, months = 12) {
    const cap = await this.layout.capacity(companyId);
    const [skus] = await this.core.rows(sql`select count(distinct product_id)::int n from wms_bin_stock where company_id = ${companyId} and quantity > 0`);
    const bins = num(cap.total.bins);
    const used = num(cap.total.used);
    const binsPerSku = num(skus?.n) ? used / num(skus.n) : 1;
    const g = growthPct / 100;
    const proj: Row[] = [];
    let fullAt: number | null = null;
    for (let m = 0; m <= months; m++) {
      const u = used * Math.pow(1 + g, m / 12) + binsPerSku * newSkus * (m / Math.max(1, months));
      const p = bins ? r1((u / bins) * 100) : null;
      if (fullAt == null && p != null && p >= 95) fullAt = m;
      proj.push({ month: m, usedBins: Math.round(u), occupancyPct: p });
    }
    const last = proj[proj.length - 1];
    return {
      params: { growthPct, newSkus, months },
      current: { bins, used, occupancyPct: cap.total.usedPct, skus: num(skus?.n) },
      projection: proj,
      fullInMonths: fullAt,
      extraBinsNeeded: Math.max(0, Math.ceil(num(last.usedBins) / 0.9 - bins)),
    };
  }
}

@Controller('wms/intel')
export class WmsIntelController {
  constructor(private readonly svc: WmsIntelService) {}

  @Get('tower') tower(@Company() c: CompanyContext) {
    return this.svc.tower(c.companyId);
  }
  @Get('live') live(@Company() c: CompanyContext) {
    return this.svc.live(c.companyId);
  }
  @Get('kpis') kpis(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.kpis(c.companyId, from, to);
  }
  @Get('alerts') alerts(@Company() c: CompanyContext) {
    return this.svc.alerts(c.companyId);
  }
  @Get('stocks') stocks(@Company() c: CompanyContext) {
    return this.svc.stocks(c.companyId);
  }
  @Get('rotation') rotation(@Company() c: CompanyContext) {
    return this.svc.rotation(c.companyId);
  }
  @Get('occupancy') occupancy(@Company() c: CompanyContext) {
    return this.svc.occupancy(c.companyId);
  }
  @Get('productivity') productivity(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.productivity(c.companyId, from, to);
  }
  @Get('costs') costs(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.costs(c.companyId, from, to);
  }
  @Get('losses') losses(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.losses(c.companyId, from, to);
  }
  @Get('ai/stockouts') stockouts(@Company() c: CompanyContext) {
    return this.svc.stockouts(c.companyId);
  }
  @Get('ai/replenishment') replenishment(@Company() c: CompanyContext) {
    return this.svc.replenishment(c.companyId);
  }
  @Get('ai/slotting') slotting(@Company() c: CompanyContext) {
    return this.svc.slotting(c.companyId);
  }
  @Get('ai/workload') workload(@Company() c: CompanyContext) {
    return this.svc.workload(c.companyId);
  }
  @Get('ai/anomalies') anomalies(@Company() c: CompanyContext) {
    return this.svc.anomalies(c.companyId);
  }
  @Get('ai/capacity') capacity(@Company() c: CompanyContext, @Query('growth') growth?: string, @Query('newSkus') newSkus?: string, @Query('months') months?: string) {
    return this.svc.capacity(c.companyId, Number(growth ?? 10) || 0, Number(newSkus ?? 0) || 0, Math.min(60, Math.max(1, Number(months ?? 12) || 12)));
  }
}
