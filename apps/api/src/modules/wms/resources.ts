import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { wmsEquipment, wmsMaintenance, wmsOperators, wmsTasks } from '../../database/schema';
import { num, pct, r1, r2, WmsCore } from './core';

type Row = any;
export const TASK_KINDS = ['ARRUMACAO', 'PICKING', 'REPOSICAO', 'CONTAGEM', 'CARGA', 'DESCARGA', 'CONFERENCIA', 'EMBALAGEM', 'MOVIMENTO', 'OUTRA'];

class OperatorDto {
  @IsString() @MaxLength(20) code: string;
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsUUID() employeeId?: string | null;
  @IsOptional() @IsUUID() userId?: string | null;
  @IsOptional() @IsIn(['OPERADOR', 'CHEFE_EQUIPA', 'EMPILHADOR', 'CONFERENTE', 'MOTORISTA']) role?: string;
  @IsOptional() @IsString() @MaxLength(10) shift?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsNumberString() costPerHour?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class TaskDto {
  @IsIn(TASK_KINDS) kind: string;
  @IsString() @MaxLength(200) title: string;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsInt() @Min(1) priority?: number;
  @IsOptional() @IsUUID() operatorId?: string | null;
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsUUID() fromBinId?: string | null;
  @IsOptional() @IsUUID() toBinId?: string | null;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsDateString() dueAt?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
class AssignDto {
  @IsOptional() @IsUUID() operatorId?: string | null;
  @IsOptional() @IsInt() @Min(1) priority?: number;
}
class EquipmentDto {
  @IsString() @MaxLength(20) code: string;
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsIn(['EMPILHADOR', 'PORTA_PALETES', 'STACKER', 'TERMINAL', 'BALANCA', 'IMPRESSORA', 'OUTRO']) type?: string;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsUUID() operatorId?: string | null;
  @IsOptional() @IsIn(['DISPONIVEL', 'USO', 'AVARIA', 'MANUTENCAO', 'INATIVO']) status?: string;
  @IsOptional() @IsString() @MaxLength(60) serial?: string;
  @IsOptional() @IsNumberString() hours?: string;
  @IsOptional() @IsInt() @Min(1) maintenanceEveryDays?: number;
  @IsOptional() @IsDateString() lastMaintenance?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
class MaintenanceDto {
  @IsDateString() date: string;
  @IsOptional() @IsIn(['PREVENTIVA', 'CORRETIVA', 'INSPECAO']) kind?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsNumberString() cost?: string;
  @IsOptional() @IsString() @MaxLength(120) supplier?: string;
  @IsOptional() @IsBoolean() done?: boolean;
}

/** Tempo padrão (minutos) por tarefa e por linha, para a produtividade e a previsão de carga */
export const STD_MIN: Record<string, { base: number; perLine: number }> = {
  ARRUMACAO: { base: 3, perLine: 2 },
  PICKING: { base: 5, perLine: 1.5 },
  REPOSICAO: { base: 4, perLine: 2 },
  CONTAGEM: { base: 3, perLine: 1 },
  CARGA: { base: 10, perLine: 2 },
  DESCARGA: { base: 15, perLine: 1 },
  CONFERENCIA: { base: 5, perLine: 1 },
  EMBALAGEM: { base: 4, perLine: 1.5 },
  MOVIMENTO: { base: 3, perLine: 2 },
  OUTRA: { base: 10, perLine: 0 },
};
export const stdMinutes = (kind: string, lines: number) => (STD_MIN[kind] ?? STD_MIN.OUTRA).base + (STD_MIN[kind] ?? STD_MIN.OUTRA).perLine * Math.max(1, lines);

/** Recursos e produtividade: operadores, tarefas, turnos, produtividade individual, equipamentos e manutenção */
@Injectable()
export class WmsResourcesService {
  constructor(private readonly core: WmsCore) {}

  // ───── operadores ─────

  async operators(companyId: string) {
    return this.core.rows(sql`
      select o.id, o.code, o.name, o.role, o.shift, o.skills, o.warehouse_id "warehouseId", w.code warehouse, o.cost_per_hour::float "costPerHour", o.active,
        o.employee_id "employeeId", o.user_id "userId", e.name employee,
        (select count(*)::int from wms_tasks t where t.operator_id = o.id and t.status in ('ATRIBUIDA','CURSO')) "openTasks",
        (select count(*)::int from wms_tasks t where t.operator_id = o.id and t.status = 'CONCLUIDA' and t.done_at::date = current_date) "doneToday",
        (select e.id from wms_equipment e where e.operator_id = o.id limit 1) "equipmentId"
      from wms_operators o left join warehouses w on w.id = o.warehouse_id left join employees e on e.id = o.employee_id
      where o.company_id = ${companyId} order by o.active desc, o.name`);
  }

  async saveOperator(ctx: CompanyContext, user: AuthUser, dto: OperatorDto, id?: string) {
    const v = {
      code: dto.code.trim().toUpperCase(),
      name: dto.name.trim(),
      employeeId: dto.employeeId ?? null,
      userId: dto.userId ?? null,
      role: dto.role ?? 'OPERADOR',
      shift: dto.shift ?? 'MANHA',
      skills: dto.skills ?? [],
      warehouseId: dto.warehouseId ?? null,
      costPerHour: dto.costPerHour ?? '0',
      active: dto.active ?? true,
    };
    try {
      const [o] = id
        ? await this.core.db
            .update(wmsOperators)
            .set(v)
            .where(and(eq(wmsOperators.companyId, ctx.companyId), eq(wmsOperators.id, id)))
            .returning()
        : await this.core.db
            .insert(wmsOperators)
            .values({ ...v, companyId: ctx.companyId })
            .returning();
      if (!o) throw notFound('Operador');
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'operator', o.id, { code: o.code });
      return o;
    } catch (e: any) {
      if (String(e?.cause?.code ?? e?.code) === '23505') throw bad('Já existe um operador com esse código');
      throw e;
    }
  }

  /** Cria operadores a partir dos colaboradores do departamento de logística/armazém */
  async importEmployees(ctx: CompanyContext, user: AuthUser) {
    const emps = await this.core.rows(sql`
      select e.id, e.name, coalesce(e.department, '') dep from employees e
      where e.company_id = ${ctx.companyId} and (e.department ilike '%log%' or e.department ilike '%armaz%' or e.department ilike '%expedi%')
        and not exists (select 1 from wms_operators o where o.employee_id = e.id)`);
    let n = 0;
    for (const e of emps) {
      const [{ c }] = await this.core.rows<{ c: number }>(sql`select count(*)::int + 1 c from wms_operators where company_id = ${ctx.companyId}`);
      await this.core.db
        .insert(wmsOperators)
        .values({ companyId: ctx.companyId, code: `OP${String(c).padStart(3, '0')}`, name: e.name, employeeId: e.id })
        .onConflictDoNothing();
      n++;
    }
    await this.core.log(ctx, user, 'IMPORT', 'operator', ctx.companyId, { n });
    return { created: n };
  }

  // ───── tarefas ─────

  async tasks(companyId: string, q: { status?: string; kind?: string; operatorId?: string }) {
    const rows = await this.core.rows(sql`
      select t.id, t.kind, t.status, t.priority, t.title, t.operator_id "operatorId", o.name operator, t.ref_type "refType", t.ref_id "refId",
        t.product_id "productId", p.code "productCode", p.description product, t.from_bin_id "fromBinId", fb.code "fromBin", t.to_bin_id "toBinId", tb.code "toBin",
        t.quantity::float quantity, t.lines, t.due_at "dueAt", t.started_at "startedAt", t.done_at "doneAt", t.created_at "createdAt", t.notes, w.code warehouse
      from wms_tasks t left join wms_operators o on o.id = t.operator_id left join products p on p.id = t.product_id
      left join wms_bins fb on fb.id = t.from_bin_id left join wms_bins tb on tb.id = t.to_bin_id left join warehouses w on w.id = t.warehouse_id
      where t.company_id = ${companyId}
        ${q.status === 'OPEN' ? sql`and t.status in ('PENDENTE','ATRIBUIDA','CURSO')` : q.status ? sql`and t.status = ${q.status}` : sql``}
        ${q.kind ? sql`and t.kind = ${q.kind}` : sql``} ${q.operatorId ? sql`and t.operator_id = ${q.operatorId}::uuid` : sql``}
      order by (t.status in ('CONCLUIDA','ANULADA')), t.priority, t.created_at limit 500`);
    return rows.map((t) => ({
      ...t,
      stdMin: r1(stdMinutes(t.kind, t.lines)),
      ageMin: t.status === 'CONCLUIDA' ? null : Math.round((Date.now() - new Date(t.createdAt).getTime()) / 60000),
      late: !!t.dueAt && !['CONCLUIDA', 'ANULADA'].includes(t.status) && new Date(t.dueAt).getTime() < Date.now(),
    }));
  }

  async createTask(ctx: CompanyContext, user: AuthUser, dto: TaskDto) {
    const [t] = await this.core.db
      .insert(wmsTasks)
      .values({
        companyId: ctx.companyId,
        warehouseId: dto.warehouseId ?? null,
        kind: dto.kind,
        title: dto.title,
        priority: dto.priority ?? 2,
        operatorId: dto.operatorId ?? null,
        status: dto.operatorId ? 'ATRIBUIDA' : 'PENDENTE',
        productId: dto.productId ?? null,
        fromBinId: dto.fromBinId ?? null,
        toBinId: dto.toBinId ?? null,
        quantity: dto.quantity ?? '0',
        dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
        notes: dto.notes ?? '',
        createdBy: user.id,
      })
      .returning();
    await this.core.log(ctx, user, 'CREATE', 'task', t.id, { kind: t.kind });
    return t;
  }

  async assign(ctx: CompanyContext, user: AuthUser, id: string, dto: AssignDto) {
    const [t] = await this.core.db
      .update(wmsTasks)
      .set({
        ...(dto.operatorId !== undefined
          ? { operatorId: dto.operatorId, status: sql`case when ${wmsTasks.status} = 'CURSO' then 'CURSO' else ${dto.operatorId ? 'ATRIBUIDA' : 'PENDENTE'} end` as any }
          : {}),
        ...(dto.priority ? { priority: dto.priority } : {}),
      })
      .where(and(eq(wmsTasks.companyId, ctx.companyId), eq(wmsTasks.id, id), sql`${wmsTasks.status} in ('PENDENTE','ATRIBUIDA','CURSO')`))
      .returning();
    if (!t) throw bad('Tarefa inexistente ou já fechada');
    return t;
  }

  async setStatus(ctx: CompanyContext, user: AuthUser, id: string, status: 'CURSO' | 'CONCLUIDA' | 'ANULADA') {
    const [t] = await this.core.db
      .update(wmsTasks)
      .set({
        status,
        ...(status === 'CURSO' ? { startedAt: sql`coalesce(${wmsTasks.startedAt}, now())` as any } : {}),
        ...(status === 'CONCLUIDA' ? { doneAt: new Date(), startedAt: sql`coalesce(${wmsTasks.startedAt}, now())` as any } : {}),
      })
      .where(and(eq(wmsTasks.companyId, ctx.companyId), eq(wmsTasks.id, id), sql`${wmsTasks.status} in ('PENDENTE','ATRIBUIDA','CURSO')`))
      .returning();
    if (!t) throw bad('Tarefa inexistente ou já fechada');
    await this.core.log(ctx, user, status, 'task', id);
    return t;
  }

  /**
   * Distribuição automática: as tarefas por atribuir vão para os operadores ativos do turno atual,
   * equilibrando a carga (minutos padrão) e respeitando as competências (skills) quando definidas.
   */
  async autoAssign(ctx: CompanyContext, user: AuthUser) {
    const s = await this.core.settings(ctx.companyId);
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const shift = s.shifts.find((x: any) => (x.start <= x.end ? hm >= x.start && hm < x.end : hm >= x.start || hm < x.end))?.code;
    let ops = (await this.operators(ctx.companyId)).filter((o) => o.active && o.role !== 'MOTORISTA');
    const inShift = ops.filter((o) => o.shift === shift);
    if (inShift.length) ops = inShift;
    if (!ops.length) throw bad('Não há operadores ativos');
    const open = await this.tasks(ctx.companyId, { status: 'OPEN' });
    const load = new Map<string, number>(ops.map((o) => [o.id, 0]));
    for (const t of open) if (t.operatorId && load.has(t.operatorId)) load.set(t.operatorId, (load.get(t.operatorId) ?? 0) + t.stdMin);
    let n = 0;
    for (const t of open.filter((x) => x.status === 'PENDENTE')) {
      const able = ops.filter((o) => !o.skills?.length || o.skills.includes(t.kind));
      const pool = able.length ? able : ops;
      const best = pool.reduce((a, b) => ((load.get(a.id) ?? 0) <= (load.get(b.id) ?? 0) ? a : b));
      await this.core.db.update(wmsTasks).set({ operatorId: best.id, status: 'ATRIBUIDA' }).where(eq(wmsTasks.id, t.id));
      load.set(best.id, (load.get(best.id) ?? 0) + t.stdMin);
      n++;
    }
    await this.core.log(ctx, user, 'AUTO_ASSIGN', 'task', ctx.companyId, { n, shift });
    return { assigned: n, shift: shift ?? null, load: ops.map((o) => ({ operator: o.name, minutes: r1(load.get(o.id) ?? 0) })) };
  }

  // ───── turnos ─────

  async shifts(companyId: string) {
    const s = await this.core.settings(companyId);
    const ops = await this.operators(companyId);
    return s.shifts.map((sh: any) => ({ ...sh, operators: ops.filter((o) => o.active && o.shift === sh.code).map((o) => ({ id: o.id, name: o.name, role: o.role })) }));
  }

  // ───── produtividade ─────

  /** Produtividade individual: tarefas, linhas, tempo real vs. padrão e movimentos no período */
  async productivity(companyId: string, from?: string, to?: string) {
    const f = from || addDays(todayIso(), -30);
    const t = to || todayIso();
    const rows = await this.core.rows(sql`
      select o.id, o.code, o.name, o.role, o.shift, o.cost_per_hour::float cost, t.kind, count(t.id)::int tasks, coalesce(sum(t.lines), 0)::int lines,
        coalesce(sum(extract(epoch from (t.done_at - t.started_at)) / 60) filter (where t.started_at is not null), 0)::float minutes
      from wms_operators o left join wms_tasks t on t.operator_id = o.id and t.status = 'CONCLUIDA' and t.done_at::date between ${f} and ${t}
      where o.company_id = ${companyId} group by 1, 2, 3, 4, 5, 6, 7`);
    const moves = await this.core.rows(
      sql`select operator_id id, count(*)::int n from wms_moves where company_id = ${companyId} and operator_id is not null and created_at::date between ${f} and ${t} group by 1`,
    );
    const mv = new Map(moves.map((m) => [m.id, m.n]));
    const by = new Map<string, Row>();
    for (const r of rows) {
      const o = by.get(r.id) ?? {
        id: r.id,
        code: r.code,
        name: r.name,
        role: r.role,
        shift: r.shift,
        tasks: 0,
        lines: 0,
        minutes: 0,
        stdMinutes: 0,
        byKind: {} as Record<string, number>,
        moves: mv.get(r.id) ?? 0,
        cost: r.cost,
      };
      if (r.kind) {
        o.tasks += r.tasks;
        o.lines += r.lines;
        o.minutes += r.minutes;
        o.stdMinutes += (STD_MIN[r.kind] ?? STD_MIN.OUTRA).base * r.tasks + (STD_MIN[r.kind] ?? STD_MIN.OUTRA).perLine * r.lines;
        o.byKind[r.kind] = (o.byKind[r.kind] ?? 0) + r.tasks;
      }
      by.set(r.id, o);
    }
    const list = [...by.values()].map((o) => ({
      ...o,
      minutes: r1(o.minutes),
      stdMinutes: r1(o.stdMinutes),
      /** desempenho: tempo padrão / tempo real (100% = no padrão) */
      performancePct: o.minutes ? pct(o.stdMinutes, o.minutes) : null,
      linesPerHour: o.minutes ? r1(o.lines / (o.minutes / 60)) : null,
      laborCost: r2((o.minutes / 60) * num(o.cost)),
    }));
    list.sort((a, b) => b.lines - a.lines);
    const tot = list.reduce((a, o) => ({ tasks: a.tasks + o.tasks, lines: a.lines + o.lines, minutes: a.minutes + o.minutes, std: a.std + o.stdMinutes }), {
      tasks: 0,
      lines: 0,
      minutes: 0,
      std: 0,
    });
    const daily = await this.core.rows(sql`select done_at::date as day, count(*)::int tasks, coalesce(sum(lines), 0)::int lines from wms_tasks
      where company_id = ${companyId} and status = 'CONCLUIDA' and done_at::date between ${f} and ${t} group by 1 order by 1`);
    return { from: f, to: t, operators: list, daily, total: { ...tot, minutes: r1(tot.minutes), performancePct: tot.minutes ? pct(tot.std, tot.minutes) : null } };
  }

  // ───── equipamentos e manutenção ─────

  async equipment(companyId: string) {
    const rows = await this.core.rows(sql`
      select e.id, e.code, e.name, e.type, e.status, e.serial, e.hours::float hours, e.maintenance_every_days "maintenanceEveryDays",
        e.last_maintenance "lastMaintenance", e.next_maintenance "nextMaintenance", e.notes, e.warehouse_id "warehouseId", w.code warehouse,
        e.operator_id "operatorId", o.name operator,
        (select coalesce(sum(m.cost), 0)::float from wms_maintenance m where m.equipment_id = e.id and m.date >= current_date - 365) "costYear",
        (select count(*)::int from wms_maintenance m where m.equipment_id = e.id and m.kind = 'CORRETIVA' and m.date >= current_date - 365) "breakdowns"
      from wms_equipment e left join warehouses w on w.id = e.warehouse_id left join wms_operators o on o.id = e.operator_id
      where e.company_id = ${companyId} order by e.code`);
    const today = todayIso();
    return rows.map((e) => {
      const next = e.nextMaintenance ? String(e.nextMaintenance).slice(0, 10) : null;
      return { ...e, nextMaintenance: next, maintenanceDue: !!next && next <= addDays(today, 15), maintenanceLate: !!next && next < today };
    });
  }

  async saveEquipment(ctx: CompanyContext, user: AuthUser, dto: EquipmentDto, id?: string) {
    const last = dto.lastMaintenance ?? null;
    const every = dto.maintenanceEveryDays ?? 180;
    const v = {
      code: dto.code.trim().toUpperCase(),
      name: dto.name.trim(),
      type: dto.type ?? 'EMPILHADOR',
      warehouseId: dto.warehouseId ?? null,
      operatorId: dto.operatorId ?? null,
      status: dto.status ?? 'DISPONIVEL',
      serial: dto.serial ?? '',
      hours: dto.hours ?? '0',
      maintenanceEveryDays: every,
      lastMaintenance: last,
      nextMaintenance: last ? addDays(last, every) : addDays(todayIso(), every),
      notes: dto.notes ?? '',
    };
    try {
      const [e] = id
        ? await this.core.db
            .update(wmsEquipment)
            .set(v)
            .where(and(eq(wmsEquipment.companyId, ctx.companyId), eq(wmsEquipment.id, id)))
            .returning()
        : await this.core.db
            .insert(wmsEquipment)
            .values({ ...v, companyId: ctx.companyId })
            .returning();
      if (!e) throw notFound('Equipamento');
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'equipment', e.id, { code: e.code });
      return e;
    } catch (e: any) {
      if (String(e?.cause?.code ?? e?.code) === '23505') throw bad('Já existe um equipamento com esse código');
      throw e;
    }
  }

  async maintenance(companyId: string, equipmentId?: string) {
    return this.core.rows(sql`
      select m.id, m.equipment_id "equipmentId", e.code, e.name, m.date, m.kind, m.description, m.cost::float cost, m.supplier, m.done
      from wms_maintenance m join wms_equipment e on e.id = m.equipment_id
      where m.company_id = ${companyId} ${equipmentId ? sql`and m.equipment_id = ${equipmentId}::uuid` : sql``} order by m.date desc limit 300`);
  }

  async addMaintenance(ctx: CompanyContext, user: AuthUser, equipmentId: string, dto: MaintenanceDto) {
    const [e] = await this.core.db
      .select()
      .from(wmsEquipment)
      .where(and(eq(wmsEquipment.companyId, ctx.companyId), eq(wmsEquipment.id, equipmentId)));
    if (!e) throw notFound('Equipamento');
    const done = dto.done ?? true;
    const [m] = await this.core.db
      .insert(wmsMaintenance)
      .values({
        companyId: ctx.companyId,
        equipmentId,
        date: dto.date,
        kind: dto.kind ?? 'PREVENTIVA',
        description: dto.description ?? '',
        cost: dto.cost ?? '0',
        supplier: dto.supplier ?? '',
        done,
      })
      .returning();
    if (done && (dto.kind ?? 'PREVENTIVA') !== 'CORRETIVA')
      await this.core.db
        .update(wmsEquipment)
        .set({ lastMaintenance: dto.date, nextMaintenance: addDays(dto.date, e.maintenanceEveryDays), status: e.status === 'MANUTENCAO' ? 'DISPONIVEL' : e.status })
        .where(eq(wmsEquipment.id, equipmentId));
    else if (done && e.status === 'AVARIA') await this.core.db.update(wmsEquipment).set({ status: 'DISPONIVEL' }).where(eq(wmsEquipment.id, equipmentId));
    await this.core.log(ctx, user, 'MAINTENANCE', 'equipment', equipmentId, { kind: m.kind });
    return m;
  }

  async deleteMaintenance(ctx: CompanyContext, id: string) {
    await this.core.db.delete(wmsMaintenance).where(and(eq(wmsMaintenance.companyId, ctx.companyId), eq(wmsMaintenance.id, id)));
    return { ok: true };
  }
}

@Controller('wms/resources')
export class WmsResourcesController {
  constructor(private readonly svc: WmsResourcesService) {}

  @Get('operators') operators(@Company() c: CompanyContext) {
    return this.svc.operators(c.companyId);
  }
  @Post('operators') createOperator(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: OperatorDto) {
    return this.svc.saveOperator(c, u, dto);
  }
  @Post('operators/import') importEmployees(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.importEmployees(c, u);
  }
  @Put('operators/:id') updateOperator(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OperatorDto) {
    return this.svc.saveOperator(c, u, dto, id);
  }
  @Get('tasks') tasks(@Company() c: CompanyContext, @Query('status') status?: string, @Query('kind') kind?: string, @Query('operatorId') operatorId?: string) {
    return this.svc.tasks(c.companyId, { status, kind, operatorId });
  }
  @Post('tasks') createTask(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TaskDto) {
    return this.svc.createTask(c, u, dto);
  }
  @Post('tasks/auto-assign') autoAssign(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.autoAssign(c, u);
  }
  @Put('tasks/:id') assign(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    return this.svc.assign(c, u, id, dto);
  }
  @Post('tasks/:id/start') startTask(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'CURSO');
  }
  @Post('tasks/:id/finish') finishTask(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'CONCLUIDA');
  }
  @Post('tasks/:id/cancel') cancelTask(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'ANULADA');
  }
  @Get('shifts') shifts(@Company() c: CompanyContext) {
    return this.svc.shifts(c.companyId);
  }
  @Get('productivity') productivity(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.productivity(c.companyId, from, to);
  }
  @Get('equipment') equipment(@Company() c: CompanyContext) {
    return this.svc.equipment(c.companyId);
  }
  @Post('equipment') createEquipment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: EquipmentDto) {
    return this.svc.saveEquipment(c, u, dto);
  }
  @Put('equipment/:id') updateEquipment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EquipmentDto) {
    return this.svc.saveEquipment(c, u, dto, id);
  }
  @Get('maintenance') maintenance(@Company() c: CompanyContext, @Query('equipmentId') equipmentId?: string) {
    return this.svc.maintenance(c.companyId, equipmentId);
  }
  @Post('equipment/:id/maintenance') addMaintenance(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MaintenanceDto) {
    return this.svc.addMaintenance(c, u, id, dto);
  }
  @Roles('MANAGER')
  @Delete('maintenance/:id')
  deleteMaintenance(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteMaintenance(c, id);
  }
}
