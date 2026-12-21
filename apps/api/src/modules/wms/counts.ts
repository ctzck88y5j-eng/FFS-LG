import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { StockCountsService } from '../inventory/stock-counts';
import { ABC_SQL, pct, r1, r2, WmsCore } from './core';

class CycleDto {
  @IsUUID() warehouseId: string;
  /** Quantos artigos contar desta vez (os mais atrasados primeiro) */
  @IsOptional() @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @IsIn(['A', 'B', 'C', '']) cls?: string;
  @IsOptional() @IsBoolean() blind?: boolean;
}

@Injectable()
export class WmsCountsService {
  constructor(
    private readonly core: WmsCore,
    private readonly counts: StockCountsService,
  ) {}

  /** Plano de inventário rotativo: classe ABC, frequência, última contagem e próxima data */
  async cyclePlan(companyId: string, warehouseId?: string) {
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows(sql`
      select p.id, p.code, p.description, p.unit, ${sql.raw(ABC_SQL)} cls,
        coalesce((select sum(quantity) from stock_levels sl where sl.product_id = p.id ${warehouseId ? sql`and sl.warehouse_id = ${warehouseId}` : sql``}), 0)::float stock,
        (select max(c.date) from stock_count_lines l join stock_counts c on c.id = l.count_id
          where l.product_id = p.id and c.status = 'Fechado' and l.counted_qty is not null ${warehouseId ? sql`and c.warehouse_id = ${warehouseId}` : sql``}) "lastCount",
        (select l.difference::float from stock_count_lines l join stock_counts c on c.id = l.count_id
          where l.product_id = p.id and c.status = 'Fechado' and l.counted_qty is not null order by c.date desc limit 1) "lastDiff",
        exists (select 1 from stock_count_lines l join stock_counts c on c.id = l.count_id where l.product_id = p.id and c.status = 'Aberto') "inOpenCount"
      from products p where p.company_id = ${companyId} and p.track_stock and p.active and p.type = 'P'`);
    const today = Date.now();
    return rows
      .map((r: any) => {
        const freq = (s.rules.cycleDays as any)[r.cls] ?? 180;
        const last = r.lastCount ? Date.parse(r.lastCount) : null;
        const next = last ? new Date(last + freq * 86400000).toISOString().slice(0, 10) : null;
        const overdue = last ? Math.round((today - last) / 86400000) - freq : 9999;
        return { ...r, frequency: freq, nextCount: next, overdueDays: overdue, due: overdue >= 0 && !r.inOpenCount };
      })
      .sort((a: any, b: any) => b.overdueDays - a.overdueDays || a.code.localeCompare(b.code));
  }

  /** Cria a contagem rotativa com os artigos em atraso */
  async createCycle(ctx: CompanyContext, user: AuthUser, dto: CycleDto) {
    const s = await this.core.settings(ctx.companyId);
    let due = (await this.cyclePlan(ctx.companyId, dto.warehouseId)).filter((r: any) => r.due && (!dto.cls || r.cls === dto.cls));
    due = due.slice(0, dto.limit ?? 30);
    if (!due.length) throw bad('Não há artigos com contagem em atraso');
    const c = await this.counts.create(ctx.companyId, user, {
      warehouseId: dto.warehouseId,
      description: `Inventário rotativo${dto.cls ? ` (classe ${dto.cls})` : ''} — ${due.length} artigos`,
      productIds: due.map((r: any) => r.id),
      kind: 'ROTATIVO',
      blind: dto.blind ?? s.rules.blindCounts,
    });
    await this.core.log(ctx, user, 'CREATE', 'cycle_count', c.id, { products: due.length });
    return c;
  }

  /** Contagens com o resumo (contados, diferenças, valor) — para aprovação, reconciliação e auditoria */
  async overview(companyId: string, status?: string) {
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows(sql`
      select c.id, c.year, c.number, c.date, c.description, c.status, c.kind, c.blind, c.created_at "createdAt", c.closed_at "closedAt",
        c.loss_value::float "lossValue", c.gain_value::float "gainValue", w.code warehouse, cu.name "createdBy", cl.name "closedBy",
        count(l.id)::int lines, count(l.counted_qty)::int counted,
        count(*) filter (where l.counted_qty is not null and abs(l.counted_qty - l.system_qty) > 0.0001)::int "withDiff",
        coalesce(sum(abs(l.counted_qty - l.system_qty) * coalesce(l.unit_cost, p.average_cost)) filter (where l.counted_qty is not null), 0)::float "diffValue",
        coalesce(sum((l.counted_qty - l.system_qty) * coalesce(l.unit_cost, p.average_cost)) filter (where l.counted_qty is not null), 0)::float "netValue"
      from stock_counts c join warehouses w on w.id = c.warehouse_id left join stock_count_lines l on l.count_id = c.id left join products p on p.id = l.product_id
      left join users cu on cu.id = c.created_by left join users cl on cl.id = c.closed_by
      where c.company_id = ${companyId} ${status ? sql`and c.status = ${status}` : sql``}
      group by c.id, w.code, cu.name, cl.name order by c.date desc, c.number desc limit 300`);
    return rows.map((r: any) => ({
      ...r,
      accuracy: r.counted ? pct(r.counted - r.withDiff, r.counted) : null,
      ready: r.status === 'Aberto' && r.lines > 0 && r.counted === r.lines,
      needsApproval: r.diffValue >= s.rules.countApprovalValue,
      // nas contagens cegas abertas não se mostram as diferenças
      ...(r.blind && r.status === 'Aberto' ? { withDiff: null, diffValue: null, netValue: null } : {}),
    }));
  }

  /** Reconciliação: linhas com diferença (contagens fechadas e as abertas já contadas) */
  async reconciliation(companyId: string) {
    return this.core.rows(sql`
      select l.id, c.id "countId", c.year || '/' || c.number count, c.date, c.status, w.code warehouse, l.product_code code, l.description, l.unit, l.location,
        l.system_qty::float "systemQty", l.counted_qty::float "countedQty", (l.counted_qty - l.system_qty)::float difference,
        ((l.counted_qty - l.system_qty) * coalesce(l.unit_cost, p.average_cost))::float value, l.reason, l.notes,
        (select count(*) from stock_count_lines l2 join stock_counts c2 on c2.id = l2.count_id where l2.product_id = l.product_id and c2.status = 'Fechado'
           and abs(coalesce(l2.difference, 0)) > 0.0001)::int recurring
      from stock_count_lines l join stock_counts c on c.id = l.count_id join warehouses w on w.id = c.warehouse_id join products p on p.id = l.product_id
      where c.company_id = ${companyId} and c.status <> 'Anulado' and l.counted_qty is not null and abs(l.counted_qty - l.system_qty) > 0.0001
        and not (c.blind and c.status = 'Aberto')
      order by c.date desc, abs((l.counted_qty - l.system_qty) * coalesce(l.unit_cost, p.average_cost)) desc limit 1000`);
  }

  /** Aprovar = fechar a contagem e acertar o stock (o WMS reflete os acertos nas posições) */
  async approve(ctx: CompanyContext, user: AuthUser, id: string) {
    const r = await this.counts.close(ctx.companyId, user, id, {});
    await this.core.log(ctx, user, 'APPROVE', 'count', id);
    await this.core.sync(ctx.companyId);
    return r;
  }

  /** Auditoria de inventários: precisão por mês, valor das diferenças e quem fechou */
  async audit(companyId: string) {
    const rows = await this.overview(companyId, 'Fechado');
    const byMonth = new Map<string, any>();
    for (const r of rows as any[]) {
      const m = String(r.date).slice(0, 7);
      const e = byMonth.get(m) ?? { month: m, counts: 0, lines: 0, withDiff: 0, loss: 0, gain: 0 };
      e.counts++;
      e.lines += r.counted;
      e.withDiff += r.withDiff ?? 0;
      e.loss += r.lossValue;
      e.gain += r.gainValue;
      byMonth.set(m, e);
    }
    const months = [...byMonth.values()]
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((m) => ({ ...m, accuracy: pct(m.lines - m.withDiff, m.lines), loss: r2(m.loss), gain: r2(m.gain) }));
    const lines = months.reduce((s, m) => s + m.lines, 0);
    const diff = months.reduce((s, m) => s + m.withDiff, 0);
    const log = await this.core.rows(sql`
      select a.created_at at, a.action, a.entity, u.name "user", a.data from audit_logs a left join users u on u.id = a.user_id
      where a.company_id = ${companyId} and (a.entity = 'stock_count' or a.entity like 'wms.%count%') order by a.created_at desc limit 200`);
    return { counts: rows, months, accuracy: pct(lines - diff, lines), lines, avgPerCount: rows.length ? r1(lines / rows.length) : 0, log };
  }
}

const M = 'MANAGER';

@Controller('wms/counts')
export class WmsCountsController {
  constructor(private readonly svc: WmsCountsService) {}
  @Get('cycle') plan(@Company() c: CompanyContext, @Query('warehouseId') w?: string) {
    return this.svc.cyclePlan(c.companyId, w);
  }
  @Roles(M) @Post('cycle') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() d: CycleDto) {
    return this.svc.createCycle(c, u, d);
  }
  @Get() overview(@Company() c: CompanyContext, @Query('status') s?: string) {
    return this.svc.overview(c.companyId, s);
  }
  @Get('reconciliation') reconciliation(@Company() c: CompanyContext) {
    return this.svc.reconciliation(c.companyId);
  }
  @Get('audit') audit(@Company() c: CompanyContext) {
    return this.svc.audit(c.companyId);
  }
  @Roles(M) @Post(':id/approve') approve(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.approve(c, u, id);
  }
}
