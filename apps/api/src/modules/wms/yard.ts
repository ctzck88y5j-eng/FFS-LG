import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { wmsYardVisits } from '../../database/schema';
import { num, r1, WmsCore } from './core';

type Row = any;

class VisitDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsIn(['DESCARGA', 'CARGA']) kind?: string;
  @IsOptional() @IsString() @MaxLength(20) plate?: string;
  @IsOptional() @IsString() @MaxLength(30) trailer?: string;
  @IsOptional() @IsString() @MaxLength(30) container?: string;
  @IsOptional() @IsString() @MaxLength(120) carrier?: string;
  @IsOptional() @IsString() @MaxLength(120) driver?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsDateString() scheduledAt?: string | null;
  @IsOptional() @IsInt() @Min(5) durationMin?: number;
  @IsOptional() @IsUUID() dockId?: string | null;
  @IsOptional() @IsUUID() receiptId?: string | null;
  @IsOptional() @IsUUID() shipmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
class DockDto {
  @IsUUID() dockId: string;
}

const minutes = (a?: Date | string | null, b?: Date | string | null) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : null);

/** YMS — gestão do parque: agendamento de veículos, portaria (entradas/saídas), cais, tempos de espera, reboques e contentores */
@Injectable()
export class WmsYardService {
  constructor(private readonly core: WmsCore) {}

  async visits(companyId: string, from?: string, to?: string, status?: string) {
    const f = from || addDays(todayIso(), -1);
    const t = to || addDays(todayIso(), 7);
    const rows = await this.core.rows(sql`
      select v.id, v.kind, v.plate, v.trailer, v.container, v.carrier, v.driver, v.phone, v.scheduled_at "scheduledAt", v.duration_min "durationMin",
        v.dock_id "dockId", k.code dock, v.receipt_id "receiptId", rc.number receipt, v.shipment_id "shipmentId", sh.number shipment, v.status,
        v.arrived_at "arrivedAt", v.docked_at "dockedAt", v.left_at "leftAt", v.notes, v.warehouse_id "warehouseId", w.code warehouse
      from wms_yard_visits v join warehouses w on w.id = v.warehouse_id left join wms_docks k on k.id = v.dock_id
      left join wms_receipts rc on rc.id = v.receipt_id left join wms_shipments sh on sh.id = v.shipment_id
      where v.company_id = ${companyId} ${status ? sql`and v.status = ${status}` : sql``}
        and (v.status in ('PARQUE','CAIS') or coalesce(v.scheduled_at, v.created_at)::date between ${f} and ${t})
      order by coalesce(v.scheduled_at, v.arrived_at, v.created_at)`);
    return rows.map((v) => this.enrich(v));
  }

  private enrich(v: Row) {
    const now = new Date();
    const wait = minutes(v.arrivedAt, v.dockedAt ?? (v.status === 'PARQUE' ? now : null));
    const dock = minutes(v.dockedAt, v.leftAt ?? (v.status === 'CAIS' ? now : null));
    const late =
      v.scheduledAt && v.arrivedAt
        ? minutes(v.scheduledAt, v.arrivedAt)
        : v.status === 'AGENDADA' && v.scheduledAt && new Date(v.scheduledAt) < now
          ? minutes(v.scheduledAt, now)
          : null;
    return {
      ...v,
      waitMin: wait,
      dockMin: dock,
      totalMin: minutes(v.arrivedAt, v.leftAt ?? (['PARQUE', 'CAIS'].includes(v.status) ? now : null)),
      lateMin: late && late > 0 ? late : 0,
    };
  }

  async get(companyId: string, id: string) {
    const [v] = await this.core.db
      .select()
      .from(wmsYardVisits)
      .where(and(eq(wmsYardVisits.companyId, companyId), eq(wmsYardVisits.id, id)));
    if (!v) throw notFound('Visita');
    return v;
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: VisitDto) {
    if (!dto.plate && !dto.trailer && !dto.container) throw bad('Indique a matrícula, o reboque ou o contentor');
    if (dto.dockId && dto.scheduledAt) await this.checkDock(ctx.companyId, dto.dockId, dto.scheduledAt, dto.durationMin ?? 60);
    const [v] = await this.core.db
      .insert(wmsYardVisits)
      .values({
        companyId: ctx.companyId,
        warehouseId: dto.warehouseId,
        kind: dto.kind ?? 'DESCARGA',
        plate: (dto.plate ?? '').toUpperCase(),
        trailer: (dto.trailer ?? '').toUpperCase(),
        container: (dto.container ?? '').toUpperCase(),
        carrier: dto.carrier ?? '',
        driver: dto.driver ?? '',
        phone: dto.phone ?? '',
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        durationMin: dto.durationMin ?? 60,
        dockId: dto.dockId ?? null,
        receiptId: dto.receiptId ?? null,
        shipmentId: dto.shipmentId ?? null,
        notes: dto.notes ?? '',
        status: dto.scheduledAt ? 'AGENDADA' : 'PARQUE',
        arrivedAt: dto.scheduledAt ? null : new Date(),
      })
      .returning();
    await this.core.log(ctx, user, 'CREATE', 'yard', v.id, { plate: v.plate });
    return v;
  }

  /** Evita marcações sobrepostas no mesmo cais */
  private async checkDock(companyId: string, dockId: string, at: string, duration: number, exceptId?: string) {
    const [c] = await this.core.rows(sql`select v.plate, v.scheduled_at from wms_yard_visits v where v.company_id = ${companyId} and v.dock_id = ${dockId}
      and v.status in ('AGENDADA','PARQUE','CAIS') and v.scheduled_at is not null ${exceptId ? sql`and v.id <> ${exceptId}` : sql``}
      and tstzrange(v.scheduled_at, v.scheduled_at + make_interval(mins => v.duration_min)) && tstzrange(${new Date(at).toISOString()}::timestamptz, ${new Date(at).toISOString()}::timestamptz + make_interval(mins => ${duration}::int))
      limit 1`);
    if (c) throw bad(`O cais já está marcado nesse horário (${c.plate || 'outra viatura'})`);
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: Partial<VisitDto>) {
    const cur = await this.get(ctx.companyId, id);
    if (['SAIU', 'ANULADA', 'FALTOU'].includes(cur.status)) throw bad('A visita já está fechada');
    const at = dto.scheduledAt ?? cur.scheduledAt?.toISOString();
    const dock = dto.dockId !== undefined ? dto.dockId : cur.dockId;
    if (dock && at && cur.status === 'AGENDADA') await this.checkDock(ctx.companyId, dock, at, dto.durationMin ?? cur.durationMin, id);
    const [v] = await this.core.db
      .update(wmsYardVisits)
      .set({
        ...(dto.plate !== undefined ? { plate: dto.plate.toUpperCase() } : {}),
        ...(dto.trailer !== undefined ? { trailer: dto.trailer.toUpperCase() } : {}),
        ...(dto.container !== undefined ? { container: dto.container.toUpperCase() } : {}),
        ...(dto.carrier !== undefined ? { carrier: dto.carrier } : {}),
        ...(dto.driver !== undefined ? { driver: dto.driver } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.kind ? { kind: dto.kind } : {}),
        ...(dto.scheduledAt !== undefined ? { scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null } : {}),
        ...(dto.durationMin ? { durationMin: dto.durationMin } : {}),
        ...(dto.dockId !== undefined ? { dockId: dto.dockId } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      })
      .where(eq(wmsYardVisits.id, id))
      .returning();
    return v;
  }

  /** Portaria e cais: entrada no parque, encostar ao cais, saída, falta, anulação */
  async step(ctx: CompanyContext, user: AuthUser, id: string, action: 'gate-in' | 'dock' | 'gate-out' | 'no-show' | 'cancel', dockId?: string) {
    const v = await this.get(ctx.companyId, id);
    const set: Partial<typeof wmsYardVisits.$inferInsert> = {};
    if (action === 'gate-in') {
      if (v.status !== 'AGENDADA') throw bad('A viatura já entrou');
      Object.assign(set, { status: 'PARQUE', arrivedAt: new Date() });
    } else if (action === 'dock') {
      if (!['AGENDADA', 'PARQUE'].includes(v.status)) throw bad('A viatura não está no parque');
      const d = dockId ?? v.dockId;
      if (!d) throw bad('Escolha o cais');
      const [busy] = await this.core.rows(
        sql`select plate from wms_yard_visits where company_id = ${ctx.companyId} and dock_id = ${d} and status = 'CAIS' and id <> ${id} limit 1`,
      );
      if (busy) throw bad(`O cais está ocupado (${busy.plate || 'outra viatura'})`);
      Object.assign(set, { status: 'CAIS', dockId: d, dockedAt: new Date(), arrivedAt: v.arrivedAt ?? new Date() });
      if (v.receiptId)
        await this.core.db
          .execute(sql`update wms_receipts set dock_id = ${d}, status = case when status in ('PREVISTA','AGENDADA') then 'DESCARGA' else status end where id = ${v.receiptId}`)
          .catch(() => undefined);
      if (v.shipmentId) await this.core.db.execute(sql`update wms_shipments set dock_id = ${d} where id = ${v.shipmentId}`);
    } else if (action === 'gate-out') {
      if (!['PARQUE', 'CAIS'].includes(v.status)) throw bad('A viatura não está no parque');
      Object.assign(set, { status: 'SAIU', leftAt: new Date() });
    } else if (action === 'no-show') {
      if (v.status !== 'AGENDADA') throw bad('Só para marcações sem entrada');
      Object.assign(set, { status: 'FALTOU' });
    } else {
      if (!['AGENDADA', 'PARQUE'].includes(v.status)) throw bad('Já não se pode anular');
      Object.assign(set, { status: 'ANULADA' });
    }
    const [n] = await this.core.db.update(wmsYardVisits).set(set).where(eq(wmsYardVisits.id, id)).returning();
    await this.core.log(ctx, user, action.toUpperCase(), 'yard', id, { plate: v.plate });
    return n;
  }

  /** Ocupação dos cais agora e no dia */
  async docks(companyId: string, date?: string) {
    const d = date || todayIso();
    const docks = await this.core
      .rows(sql`select k.id, k.code, k.name, k.type, k.warehouse_id "warehouseId", w.code warehouse from wms_docks k join warehouses w on w.id = k.warehouse_id
      where k.company_id = ${companyId} and k.active order by w.code, k.code`);
    const vs = await this.visits(companyId, d, d);
    return docks.map((k) => {
      const mine = vs.filter((v) => v.dockId === k.id);
      const now = mine.find((v) => v.status === 'CAIS');
      const booked = mine.filter((v) => v.status !== 'ANULADA').reduce((a, v) => a + num(v.durationMin), 0);
      return {
        ...k,
        current: now ?? null,
        next: mine.find((v) => v.status === 'AGENDADA') ?? null,
        bookings: mine.length,
        bookedMin: booked,
        occupancyPct: r1((booked / 600) * 100),
      };
    });
  }

  /** Tempos de espera e de cais (período), por transportador e por tipo */
  async times(companyId: string, from?: string, to?: string) {
    const f = from || addDays(todayIso(), -30);
    const t = to || todayIso();
    const vs = (await this.visits(companyId, f, t)).filter((v) => v.arrivedAt);
    const s = await this.core.settings(companyId);
    const avg = (a: number[]) => (a.length ? r1(a.reduce((x, y) => x + y, 0) / a.length) : null);
    const by = new Map<string, Row>();
    for (const v of vs) {
      const key = v.carrier || 'Sem transportador';
      const g = by.get(key) ?? { carrier: key, visits: 0, wait: [] as number[], dock: [] as number[], late: 0 };
      g.visits++;
      if (v.waitMin != null) g.wait.push(v.waitMin);
      if (v.dockMin != null) g.dock.push(v.dockMin);
      if (v.lateMin > 15) g.late++;
      by.set(key, g);
    }
    return {
      from: f,
      to: t,
      maxDockMinutes: s.rules.maxDockMinutes,
      visits: vs.length,
      avgWaitMin: avg(vs.map((v) => v.waitMin).filter((x): x is number => x != null)),
      avgDockMin: avg(vs.map((v) => v.dockMin).filter((x): x is number => x != null)),
      overDock: vs.filter((v) => num(v.dockMin) > s.rules.maxDockMinutes).length,
      noShows: (
        await this.core.rows(sql`select count(*)::int n from wms_yard_visits where company_id = ${companyId} and status = 'FALTOU' and scheduled_at::date between ${f} and ${t}`)
      )[0].n,
      byCarrier: [...by.values()]
        .map((g) => ({ carrier: g.carrier, visits: g.visits, avgWaitMin: avg(g.wait), avgDockMin: avg(g.dock), late: g.late }))
        .sort((a, b) => b.visits - a.visits),
      byKind: ['DESCARGA', 'CARGA'].map((k) => ({
        kind: k,
        visits: vs.filter((v) => v.kind === k).length,
        avgDockMin: avg(vs.filter((v) => v.kind === k && v.dockMin != null).map((v) => v.dockMin as number)),
      })),
    };
  }

  /** Reboques e contentores no parque */
  async units(companyId: string) {
    const vs = await this.visits(companyId, todayIso(), todayIso());
    return vs.filter((v) => ['PARQUE', 'CAIS'].includes(v.status) && (v.trailer || v.container));
  }
}

@Controller('wms/yard')
export class WmsYardController {
  constructor(private readonly svc: WmsYardService) {}

  @Get('visits') visits(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    return this.svc.visits(c.companyId, from, to, status);
  }
  @Post('visits') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: VisitDto) {
    return this.svc.create(c, u, dto);
  }
  @Put('visits/:id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VisitDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Post('visits/:id/gate-in') gateIn(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.step(c, u, id, 'gate-in');
  }
  @Post('visits/:id/dock') dock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DockDto) {
    return this.svc.step(c, u, id, 'dock', dto.dockId);
  }
  @Post('visits/:id/gate-out') gateOut(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.step(c, u, id, 'gate-out');
  }
  @Post('visits/:id/no-show') noShow(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.step(c, u, id, 'no-show');
  }
  @Post('visits/:id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.step(c, u, id, 'cancel');
  }
  @Get('docks') docks(@Company() c: CompanyContext, @Query('date') date?: string) {
    return this.svc.docks(c.companyId, date);
  }
  @Get('times') times(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.times(c.companyId, from, to);
  }
  @Get('units') units(@Company() c: CompanyContext) {
    return this.svc.units(c.companyId);
  }
}
