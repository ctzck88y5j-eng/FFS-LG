import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { tmsDriverLogs, tmsDrivers, tmsVehicleEvents, tmsVehicles } from '../../database/schema';
import { num, r1, r2, type Row, TmsCore } from './core';

class VehicleDto {
  @IsOptional() @IsIn(['CARRINHA', 'LIGEIRO', 'PESADO', 'TRATOR', 'FRIO']) type?: string;
  @IsOptional() @IsIn(['GASOLEO', 'GASOLINA', 'ELETRICO', 'HIBRIDO', 'GPL']) fuel?: string;
  @IsOptional() @IsNumberString() consumption?: string;
  @IsOptional() @IsInt() @Min(0) pallets?: number;
  @IsOptional() @IsInt() @Min(0) odometer?: number;
  @IsOptional() @IsIn(['DISPONIVEL', 'ROTA', 'OFICINA', 'INATIVO']) status?: string;
  @IsOptional() @IsNumberString() costPerKm?: string;
  @IsOptional() @IsDateString() insuranceExpiry?: string | null;
  @IsOptional() @IsDateString() inspectionExpiry?: string | null;
  @IsOptional() @IsDateString() taxExpiry?: string | null;
  @IsOptional() @IsDateString() tachographExpiry?: string | null;
  @IsOptional() @IsDateString() licenseExpiry?: string | null;
  @IsOptional() @IsInt() nextServiceKm?: number | null;
  @IsOptional() @IsDateString() nextServiceDate?: string | null;
  @IsOptional() @IsInt() @Min(1000) serviceEveryKm?: number;
  @IsOptional() @IsArray() tyres?: Array<Record<string, unknown>>;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
class VehicleEventDto {
  @IsDateString() date: string;
  @IsIn(['ABASTECIMENTO', 'MANUTENCAO', 'INSPECAO', 'SEGURO', 'PNEUS', 'AVARIA', 'PORTAGEM', 'OUTRO']) kind: string;
  @IsOptional() @IsInt() @Min(0) odometer?: number;
  @IsOptional() @IsNumberString() liters?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  /** Próxima revisão / validade que este registo renova */
  @IsOptional() @IsDateString() nextDate?: string;
  @IsOptional() @IsInt() nextKm?: number;
}
class DriverDto {
  @IsString() @MaxLength(20) code: string;
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsUUID() employeeId?: string | null;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(30) licenseNumber?: string;
  @IsOptional() @IsString() @MaxLength(30) licenseCategories?: string;
  @IsOptional() @IsDateString() licenseExpiry?: string | null;
  @IsOptional() @IsDateString() cardExpiry?: string | null;
  @IsOptional() @IsDateString() cqmExpiry?: string | null;
  @IsOptional() @IsDateString() medicalExpiry?: string | null;
  @IsOptional() @IsDateString() adrExpiry?: string | null;
  @IsOptional() @IsIn(['DISPONIVEL', 'ROTA', 'FOLGA', 'FERIAS', 'BAIXA']) status?: string;
  @IsOptional() @IsString() @MaxLength(5) shiftStart?: string;
  @IsOptional() @IsString() @MaxLength(5) shiftEnd?: string;
  @IsOptional() @IsNumberString() costPerHour?: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsArray() trainings?: Array<Record<string, unknown>>;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class LogDto {
  @IsUUID() driverId: string;
  @IsIn(['CONDUCAO', 'TRABALHO', 'DISPONIBILIDADE', 'DESCANSO']) kind: string;
  @IsDateString() startAt: string;
  @IsDateString() endAt: string;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

const VEH_DOCS: Array<[string, string]> = [
  ['insurance_expiry', 'Seguro'],
  ['inspection_expiry', 'Inspeção (IPO)'],
  ['tax_expiry', 'IUC'],
  ['tachograph_expiry', 'Tacógrafo'],
  ['license_expiry', 'Licença / alvará'],
  ['next_service_date', 'Revisão'],
];
const DRV_DOCS: Array<[string, string]> = [
  ['license_expiry', 'Carta de condução'],
  ['card_expiry', 'Cartão de condutor'],
  ['cqm_expiry', 'CAM / CQM'],
  ['medical_expiry', 'Exame médico'],
  ['adr_expiry', 'ADR'],
];

@Injectable()
export class TmsFleetService {
  constructor(private readonly core: TmsCore) {}

  /** Garante a ficha de frota de todas as viaturas */
  private async ensure(companyId: string) {
    await this.core.db.execute(sql`insert into tms_vehicles (vehicle_id, company_id) select id, company_id from vehicles where company_id = ${companyId} on conflict do nothing`);
  }

  async vehicles(companyId: string) {
    await this.ensure(companyId);
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows<Row>(sql`
      select v.id, v.plate, v.description, v.tare_kg::float "tareKg", v.gross_kg::float "grossKg", v.payload_kg::float "payloadKg", v.volume_m3::float "volumeM3",
        v.driver, v.active, tv.type, tv.fuel, tv.consumption::float consumption, tv.pallets, tv.odometer, tv.status, tv.cost_per_km::float "costPerKm",
        tv.insurance_expiry "insuranceExpiry", tv.inspection_expiry "inspectionExpiry", tv.tax_expiry "taxExpiry", tv.tachograph_expiry "tachographExpiry",
        tv.license_expiry "licenseExpiry", tv.next_service_km "nextServiceKm", tv.next_service_date "nextServiceDate", tv.service_every_km "serviceEveryKm",
        tv.tyres, tv.notes, ${sql.raw(VEH_DOCS.map(([c]) => `tv.${c}`).join(', '))},
        (select count(*)::int from tms_trips t where t.vehicle_id = v.id and t.date = ${todayIso()} and t.status <> 'ANULADA') "tripsToday",
        coalesce((select sum(coalesce(t.end_odometer - t.start_odometer, t.planned_km))::float from tms_trips t where t.vehicle_id = v.id and t.status = 'CONCLUIDA' and t.date >= ${addDays(todayIso(), -30)}), 0) "km30",
        coalesce((select sum(t.fuel_l)::float from tms_trips t where t.vehicle_id = v.id and t.status = 'CONCLUIDA' and t.date >= ${addDays(todayIso(), -30)}), 0) "fuel30",
        coalesce((select avg(t.weight_kg / nullif(v.payload_kg, 0) * 100)::float from tms_trips t where t.vehicle_id = v.id and t.status = 'CONCLUIDA' and t.date >= ${addDays(todayIso(), -30)}), 0) "loadPct30"
      from vehicles v join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} order by v.active desc, v.plate`);
    return rows.map((v) => {
      const docs = VEH_DOCS.map(([c, label]) => ({ label, date: v[c], days: v[c] ? daysTo(v[c]) : null })).filter((d) => d.date);
      for (const [c] of VEH_DOCS) delete v[c];
      const serviceKmLeft = v.nextServiceKm ? v.nextServiceKm - v.odometer : null;
      const alerts = docs.filter((d) => d.days != null && d.days <= s.rules.docExpiryAlertDays).map((d) => `${d.label} ${d.days! < 0 ? 'caducado' : `em ${d.days} dias`}`);
      if (serviceKmLeft != null && serviceKmLeft <= 1000) alerts.push(serviceKmLeft < 0 ? `Revisão passada há ${-serviceKmLeft} km` : `Revisão daqui a ${serviceKmLeft} km`);
      return { ...v, docs, serviceKmLeft, alerts, realConsumption: v.km30 ? r1((v.fuel30 / v.km30) * 100) : null } as Row;
    });
  }

  /** Vehicle 360°: ficha, viagens, km, consumo, custos, registos e alertas */
  async vehicle360(companyId: string, id: string) {
    const all = await this.vehicles(companyId);
    const v = all.find((x) => x.id === id);
    if (!v) throw notFound('Viatura');
    const trips = await this.core.rows(sql`
      select t.id, t.number, t.date, t.status, d.name driver, t.planned_km::float "plannedKm", coalesce(t.end_odometer - t.start_odometer, t.planned_km)::float km,
        t.weight_kg::float "weightKg", t.fuel_l::float "fuelL", (t.fuel_cost + t.tolls + t.other_costs)::float cost, t.co2_kg::float "co2Kg",
        (select count(*)::int from tms_orders o where o.trip_id = t.id) stops
      from tms_trips t left join tms_drivers d on d.id = t.driver_id where t.vehicle_id = ${id} order by t.date desc, t.number desc limit 60`);
    const events = await this.core.rows(
      sql`select id, date, kind, odometer, liters::float, amount::float, description from tms_vehicle_events where vehicle_id = ${id} order by date desc, created_at desc limit 200`,
    );
    const monthly = await this.core.rows(sql`
      select to_char(m, 'YYYY-MM') as ym,
        coalesce((select sum(coalesce(t.end_odometer - t.start_odometer, t.planned_km))::float from tms_trips t where t.vehicle_id = ${id} and t.status = 'CONCLUIDA' and date_trunc('month', t.date) = m), 0) km,
        coalesce((select sum(e.amount)::float from tms_vehicle_events e where e.vehicle_id = ${id} and e.kind = 'ABASTECIMENTO' and date_trunc('month', e.date) = m), 0)
          + coalesce((select sum(t.fuel_cost)::float from tms_trips t where t.vehicle_id = ${id} and t.status = 'CONCLUIDA' and date_trunc('month', t.date) = m
              and not exists (select 1 from tms_vehicle_events e where e.trip_id = t.id)), 0) fuel,
        coalesce((select sum(e.amount)::float from tms_vehicle_events e where e.vehicle_id = ${id} and e.kind in ('MANUTENCAO','PNEUS','AVARIA','INSPECAO') and date_trunc('month', e.date) = m), 0) maintenance,
        coalesce((select sum(t.tolls)::float from tms_trips t where t.vehicle_id = ${id} and t.status = 'CONCLUIDA' and date_trunc('month', t.date) = m), 0) tolls
      from generate_series(date_trunc('month', ${todayIso()}::date) - interval '11 months', date_trunc('month', ${todayIso()}::date), interval '1 month') m order by m`);
    const totals = monthly.reduce((a: Row, m: Row) => ({ km: a.km + m.km, cost: a.cost + m.fuel + m.maintenance + m.tolls }), { km: 0, cost: 0 });
    return { ...v, trips, events, monthly, kpis: { km12: r1(totals.km), cost12: r2(totals.cost), costPerKm: totals.km ? r2(totals.cost / totals.km) : null } };
  }

  async saveVehicle(ctx: CompanyContext, user: AuthUser, id: string, dto: VehicleDto) {
    const [v] = await this.core.rows<Row>(sql`select id from vehicles where company_id = ${ctx.companyId} and id = ${id}`);
    if (!v) throw notFound('Viatura');
    await this.ensure(ctx.companyId);
    const set: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(dto)) if (x !== undefined) set[k] = x;
    if (dto.odometer != null && dto.nextServiceKm === undefined) {
      const [cur] = await this.core.rows<Row>(sql`select next_service_km, service_every_km from tms_vehicles where vehicle_id = ${id}`);
      if (!cur?.next_service_km) set.nextServiceKm = dto.odometer + (dto.serviceEveryKm ?? cur?.service_every_km ?? 30000);
    }
    if (Object.keys(set).length) await this.core.db.update(tmsVehicles).set(set).where(eq(tmsVehicles.vehicleId, id));
    await this.core.log(ctx, user, 'UPDATE', 'vehicle', id, set);
    return this.vehicle360(ctx.companyId, id);
  }

  async addEvent(ctx: CompanyContext, user: AuthUser, vehicleId: string, dto: VehicleEventDto) {
    const [v] = await this.core.rows<Row>(
      sql`select v.id, tv.service_every_km from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${ctx.companyId} and v.id = ${vehicleId}`,
    );
    if (!v) throw notFound('Viatura');
    await this.ensure(ctx.companyId);
    await this.core.db.transaction(async (tx) => {
      await tx.insert(tmsVehicleEvents).values({
        companyId: ctx.companyId,
        vehicleId,
        date: dto.date,
        kind: dto.kind,
        odometer: dto.odometer ?? null,
        liters: dto.liters ?? '0',
        amount: dto.amount ?? '0',
        description: dto.description ?? '',
        createdBy: user.id,
      });
      if (dto.odometer) await tx.execute(sql`update tms_vehicles set odometer = greatest(odometer, ${dto.odometer}) where vehicle_id = ${vehicleId}`);
      // renovações
      const set: Record<string, unknown> = {};
      if (dto.kind === 'MANUTENCAO') {
        set.nextServiceKm = dto.nextKm ?? (dto.odometer ? dto.odometer + num(v.service_every_km || 30000) : undefined);
        if (dto.nextDate) set.nextServiceDate = dto.nextDate;
      }
      if (dto.kind === 'INSPECAO' && dto.nextDate) set.inspectionExpiry = dto.nextDate;
      if (dto.kind === 'SEGURO' && dto.nextDate) set.insuranceExpiry = dto.nextDate;
      if (dto.kind === 'AVARIA') set.status = 'OFICINA';
      for (const k of Object.keys(set)) if (set[k] === undefined) delete set[k];
      if (Object.keys(set).length) await tx.update(tmsVehicles).set(set).where(eq(tmsVehicles.vehicleId, vehicleId));
    });
    await this.core.log(ctx, user, 'EVENT', 'vehicle', vehicleId, { kind: dto.kind });
    return this.vehicle360(ctx.companyId, vehicleId);
  }

  async deleteEvent(ctx: CompanyContext, id: string) {
    await this.core.db.delete(tmsVehicleEvents).where(and(eq(tmsVehicleEvents.companyId, ctx.companyId), eq(tmsVehicleEvents.id, id)));
    return { ok: true };
  }

  /** Combustível / energia: abastecimentos e consumo real por viatura */
  async fuel(companyId: string, from: string, to: string) {
    const byVehicle = await this.core.rows(sql`
      select v.id, v.plate, tv.fuel, tv.consumption::float nominal,
        coalesce((select sum(e.liters)::float from tms_vehicle_events e where e.vehicle_id = v.id and e.kind = 'ABASTECIMENTO' and e.date between ${from} and ${to}), 0) liters,
        coalesce((select sum(e.amount)::float from tms_vehicle_events e where e.vehicle_id = v.id and e.kind = 'ABASTECIMENTO' and e.date between ${from} and ${to}), 0) amount,
        coalesce((select sum(coalesce(t.end_odometer - t.start_odometer, t.planned_km))::float from tms_trips t where t.vehicle_id = v.id and t.status = 'CONCLUIDA' and t.date between ${from} and ${to}), 0) km,
        coalesce((select sum(t.fuel_l)::float from tms_trips t where t.vehicle_id = v.id and t.status = 'CONCLUIDA' and t.date between ${from} and ${to}), 0) "tripFuel"
      from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active order by v.plate`);
    const events = await this.core.rows(sql`
      select e.id, e.date, v.plate, e.odometer, e.liters::float, e.amount::float, e.description, case when e.liters > 0 then (e.amount / e.liters)::float end "pricePerL"
      from tms_vehicle_events e join vehicles v on v.id = e.vehicle_id where e.company_id = ${companyId} and e.kind = 'ABASTECIMENTO' and e.date between ${from} and ${to} order by e.date desc limit 500`);
    return {
      byVehicle: byVehicle.map((v: Row) => {
        const l = Math.max(v.liters, v.tripFuel);
        return { ...v, real: v.km ? r1((l / v.km) * 100) : null, deviationPct: v.km && v.nominal ? r1((((l / v.km) * 100) / v.nominal - 1) * 100) : null };
      }),
      events,
    };
  }

  /** Manutenção preventiva, inspeções, seguros e documentação a vencer */
  async compliance(companyId: string) {
    const s = await this.core.settings(companyId);
    const veh = await this.vehicles(companyId);
    const drv = await this.drivers(companyId);
    const items: Row[] = [];
    for (const v of veh) {
      for (const d of v.docs) if (d.days != null && d.days <= 90) items.push({ who: v.plate, kind: 'Viatura', id: v.id, doc: d.label, date: d.date, days: d.days });
      if (v.serviceKmLeft != null && v.serviceKmLeft <= 2000)
        items.push({ who: v.plate, kind: 'Viatura', id: v.id, doc: 'Revisão (km)', date: null, days: null, kmLeft: v.serviceKmLeft });
    }
    for (const d of drv)
      for (const x of d.docs) if (x.days != null && x.days <= 90) items.push({ who: d.name, kind: 'Motorista', id: d.id, doc: x.label, date: x.date, days: x.days });
    return items
      .map((i): Row => ({ ...i, level: (i.days ?? (i.kmLeft < 0 ? -1 : 99)) < 0 ? 'bad' : (i.days ?? (i.kmLeft <= 500 ? 0 : 99)) <= s.rules.docExpiryAlertDays ? 'warn' : '' }))
      .sort((a, b) => (a.days ?? -9999) - (b.days ?? -9999));
  }

  /** Pneus: lista por viatura com desgaste */
  async tyres(companyId: string) {
    const rows = await this.core.rows<Row>(
      sql`select v.id, v.plate, tv.odometer, tv.tyres from vehicles v join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active order by v.plate`,
    );
    return rows.flatMap((v) =>
      ((v.tyres ?? []) as Row[]).map((t) => ({
        vehicleId: v.id,
        plate: v.plate,
        ...t,
        kmUsed: t.mountedKm != null ? v.odometer - num(t.mountedKm) : null,
        warn: num(t.treadMm) > 0 && num(t.treadMm) < 3,
      })),
    );
  }

  // ───────────── motoristas ─────────────

  async drivers(companyId: string) {
    const s = await this.core.settings(companyId);
    const rows = await this.core.rows<Row>(sql`
      select d.*, v.plate,
        (select count(*)::int from tms_trips t where t.driver_id = d.id and t.date = ${todayIso()} and t.status <> 'ANULADA') "tripsToday",
        (select count(*)::int from tms_trips t where t.driver_id = d.id and t.status = 'CONCLUIDA' and t.date >= ${addDays(todayIso(), -30)}) "trips30",
        coalesce((select sum(extract(epoch from (l.end_at - l.start_at)) / 60)::int from tms_driver_logs l where l.driver_id = d.id and l.kind = 'CONDUCAO' and l.start_at >= date_trunc('week', now())), 0) "driveWeekMin",
        coalesce((select sum(extract(epoch from (l.end_at - l.start_at)) / 60)::int from tms_driver_logs l where l.driver_id = d.id and l.kind = 'CONDUCAO' and l.start_at::date = ${todayIso()}), 0) "driveTodayMin"
      from tms_drivers d left join vehicles v on v.id = d.vehicle_id where d.company_id = ${companyId} order by d.active desc, d.code`);
    return rows.map((d) => {
      const docs = DRV_DOCS.map(([c, label]) => ({ label, date: d[c], days: d[c] ? daysTo(d[c]) : null })).filter((x) => x.date);
      const alerts = docs.filter((x) => x.days != null && x.days <= s.rules.docExpiryAlertDays).map((x) => `${x.label} ${x.days! < 0 ? 'caducado' : `em ${x.days} dias`}`);
      if (d.driveTodayMin > s.rules.maxDriveDayMin) alerts.push('Excedeu o tempo de condução diário');
      if (d.driveWeekMin > 56 * 60) alerts.push('Excedeu as 56 h semanais de condução');
      return {
        id: d.id,
        code: d.code,
        name: d.name,
        employeeId: d.employee_id,
        phone: d.phone,
        licenseNumber: d.license_number,
        licenseCategories: d.license_categories,
        licenseExpiry: d.license_expiry,
        cardExpiry: d.card_expiry,
        cqmExpiry: d.cqm_expiry,
        medicalExpiry: d.medical_expiry,
        adrExpiry: d.adr_expiry,
        status: d.status,
        shiftStart: d.shift_start,
        shiftEnd: d.shift_end,
        costPerHour: num(d.cost_per_hour),
        vehicleId: d.vehicle_id,
        plate: d.plate,
        trainings: d.trainings,
        notes: d.notes,
        active: d.active,
        tripsToday: d.tripsToday,
        trips30: d.trips30,
        driveTodayMin: d.driveTodayMin,
        driveWeekMin: d.driveWeekMin,
        docs,
        alerts,
      };
    });
  }

  async saveDriver(ctx: CompanyContext, user: AuthUser, dto: DriverDto, id?: string) {
    const v: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(dto)) if (x !== undefined) v[k] = x;
    try {
      const [d] = id
        ? await this.core.db
            .update(tmsDrivers)
            .set(v)
            .where(and(eq(tmsDrivers.companyId, ctx.companyId), eq(tmsDrivers.id, id)))
            .returning()
        : await this.core.db
            .insert(tmsDrivers)
            .values({ ...(v as any), companyId: ctx.companyId })
            .returning();
      if (!d) throw notFound('Motorista');
      await this.core.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'driver', d.id, { code: d.code });
      return d;
    } catch (e: any) {
      if (String(e?.message ?? e?.cause?.message).includes('tms_drivers_code_uq')) throw bad(`Já existe o motorista ${dto.code}`);
      throw e;
    }
  }

  /** Cria motoristas a partir dos colaboradores com função de motorista */
  async importEmployees(ctx: CompanyContext, user: AuthUser) {
    const emps = await this.core.rows<Row>(sql`
      select e.id, e.name from employees e where e.company_id = ${ctx.companyId}
        and (e.job_title ilike '%motorist%' or e.job_title ilike '%condutor%' or e.department ilike '%transport%' or e.department ilike '%distribui%')
        and not exists (select 1 from tms_drivers d where d.employee_id = e.id)`);
    let n = 0;
    for (const e of emps) {
      const [{ c }] = await this.core.rows<{ c: number }>(sql`select count(*)::int + 1 c from tms_drivers where company_id = ${ctx.companyId}`);
      await this.core.db
        .insert(tmsDrivers)
        .values({ companyId: ctx.companyId, code: `MT${String(c).padStart(3, '0')}`, name: e.name, employeeId: e.id })
        .onConflictDoNothing();
      n++;
    }
    await this.core.log(ctx, user, 'IMPORT', 'driver', ctx.companyId, { n });
    return { created: n };
  }

  async driver360(companyId: string, id: string) {
    const d = (await this.drivers(companyId)).find((x) => x.id === id);
    if (!d) throw notFound('Motorista');
    const trips = await this.core.rows(sql`
      select t.id, t.number, t.date, t.status, v.plate, coalesce(t.end_odometer - t.start_odometer, t.planned_km)::float km,
        (select count(*)::int from tms_orders o where o.trip_id = t.id) stops,
        (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL')) delivered,
        (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL') and o.delivered_at <= o.eta + interval '30 minutes') "onTime",
        round(extract(epoch from (t.finished_at - t.started_at)) / 60)::int minutes
      from tms_trips t left join vehicles v on v.id = t.vehicle_id where t.driver_id = ${id} order by t.date desc limit 60`);
    const logs = await this.core.rows(
      sql`select id, kind, start_at "startAt", end_at "endAt", round(extract(epoch from (end_at - start_at)) / 60)::int minutes, notes from tms_driver_logs where driver_id = ${id} order by start_at desc limit 200`,
    );
    return { ...d, trips, logs };
  }

  async addLog(ctx: CompanyContext, user: AuthUser, dto: LogDto) {
    if (new Date(dto.endAt) <= new Date(dto.startAt)) throw bad('O fim tem de ser depois do início');
    const [d] = await this.core.rows<Row>(sql`select id from tms_drivers where company_id = ${ctx.companyId} and id = ${dto.driverId}`);
    if (!d) throw notFound('Motorista');
    await this.core.db
      .insert(tmsDriverLogs)
      .values({ companyId: ctx.companyId, driverId: dto.driverId, kind: dto.kind, startAt: new Date(dto.startAt), endAt: new Date(dto.endAt), notes: dto.notes ?? '' });
    return { ok: true };
  }

  async deleteLog(ctx: CompanyContext, id: string) {
    await this.core.db.delete(tmsDriverLogs).where(and(eq(tmsDriverLogs.companyId, ctx.companyId), eq(tmsDriverLogs.id, id)));
    return { ok: true };
  }

  /** Tempos de condução e descanso (Reg. CE 561/2006, simplificado): diário, semanal, quinzenal e pausas */
  async drivingTimes(companyId: string, weekStart?: string) {
    const s = await this.core.settings(companyId);
    const from = weekStart ?? mondayOf(todayIso());
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const rows = await this.core.rows<Row>(sql`
      select d.id, d.code, d.name, l.start_at::date::text as day, l.kind, sum(extract(epoch from (l.end_at - l.start_at)) / 60)::int minutes,
        max(extract(epoch from (l.end_at - l.start_at)) / 60)::int longest
      from tms_drivers d left join tms_driver_logs l on l.driver_id = d.id and l.start_at::date between ${from}::date - 7 and ${addDays(from, 6)}
      where d.company_id = ${companyId} and d.active group by 1, 2, 3, 4, 5 order by d.code`);
    const by = new Map<string, Row>();
    for (const r of rows) {
      if (!by.has(r.id))
        by.set(r.id, { id: r.id, code: r.code, name: r.name, days: Object.fromEntries(days.map((d) => [d, { drive: 0, work: 0, rest: 0 }])), prevWeekDrive: 0, longest: 0 });
      const x = by.get(r.id)!;
      if (!r.day) continue;
      if (r.day < from) {
        if (r.kind === 'CONDUCAO') x.prevWeekDrive += r.minutes;
        continue;
      }
      const d = x.days[r.day];
      if (!d) continue;
      if (r.kind === 'CONDUCAO') {
        d.drive += r.minutes;
        x.longest = Math.max(x.longest, r.longest);
      } else if (r.kind === 'DESCANSO') d.rest += r.minutes;
      else d.work += r.minutes;
    }
    return [...by.values()].map((x) => {
      const week = Object.values(x.days as Record<string, Row>).reduce((a, d) => a + d.drive, 0);
      const issues: string[] = [];
      const over10 = Object.values(x.days as Record<string, Row>).filter((d) => d.drive > 600).length;
      const over9 = Object.values(x.days as Record<string, Row>).filter((d) => d.drive > s.rules.maxDriveDayMin).length;
      if (over10) issues.push(`${over10} dia(s) com mais de 10 h de condução`);
      if (over9 > 2) issues.push(`${over9} dias acima de 9 h (máximo 2 por semana)`);
      if (week > 56 * 60) issues.push('Mais de 56 h de condução na semana');
      if (week + x.prevWeekDrive > 90 * 60) issues.push('Mais de 90 h em duas semanas');
      if (x.longest > s.rules.maxDriveContinuousMin) issues.push(`Condução contínua de ${Math.floor(x.longest / 60)} h ${x.longest % 60} min sem pausa de ${s.rules.breakMin} min`);
      return { ...x, weekDrive: week, issues } as Row;
    });
  }

  /** Disponibilidade de viaturas e motoristas num dia */
  async availability(companyId: string, date: string) {
    const veh = await this.core.rows(sql`
      select v.id, v.plate, v.description, v.payload_kg::float "payloadKg", coalesce(tv.status, 'DISPONIVEL') status,
        (select json_agg(json_build_object('id', t.id, 'number', t.number, 'status', t.status)) from tms_trips t where t.vehicle_id = v.id and t.date = ${date} and t.status <> 'ANULADA') trips
      from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active order by v.plate`);
    const drv = await this.core.rows(sql`
      select d.id, d.code, d.name, d.status, d.shift_start "shiftStart", d.shift_end "shiftEnd", d.license_categories "licenseCategories",
        (select json_agg(json_build_object('id', t.id, 'number', t.number, 'status', t.status)) from tms_trips t where t.driver_id = d.id and t.date = ${date} and t.status <> 'ANULADA') trips
      from tms_drivers d where d.company_id = ${companyId} and d.active order by d.code`);
    return { vehicles: veh, drivers: drv };
  }

  /** Desempenho dos motoristas: entregas, pontualidade, falhas, km e consumo */
  async driverPerformance(companyId: string, from: string, to: string) {
    return this.core.rows(sql`
      select d.id, d.code, d.name, count(distinct t.id)::int trips,
        coalesce(sum(coalesce(t.end_odometer - t.start_odometer, t.planned_km)), 0)::float km,
        count(o.id) filter (where o.status in ('ENTREGUE','PARCIAL'))::int delivered,
        count(o.id) filter (where o.status in ('FALHADA','RECUSADA'))::int failed,
        count(o.id) filter (where o.status in ('ENTREGUE','PARCIAL') and o.delivered_at <= o.eta + interval '30 minutes')::int "onTime",
        count(o.id) filter (where o.incident = 'DANO')::int damages,
        round(avg(extract(epoch from (t.finished_at - t.started_at)) / 60))::int "avgTripMin",
        (sum(t.fuel_l) / nullif(sum(coalesce(t.end_odometer - t.start_odometer, t.planned_km)), 0) * 100)::float consumption
      from tms_drivers d left join tms_trips t on t.driver_id = d.id and t.status = 'CONCLUIDA' and t.date between ${from} and ${to}
      left join tms_orders o on o.trip_id = t.id
      where d.company_id = ${companyId} group by d.id order by delivered desc`);
  }
}

function daysTo(d: unknown) {
  const x = String(d instanceof Date ? d.toISOString() : d).slice(0, 10);
  return Math.round((new Date(`${x}T12:00:00Z`).getTime() - new Date(`${todayIso()}T12:00:00Z`).getTime()) / 86400000);
}
function mondayOf(d: string) {
  const x = new Date(`${d}T12:00:00Z`);
  const wd = x.getUTCDay() || 7;
  return addDays(d, 1 - wd);
}

@Controller('tms/fleet')
export class TmsFleetController {
  constructor(private readonly svc: TmsFleetService) {}

  @Get('vehicles') vehicles(@Company() c: CompanyContext) {
    return this.svc.vehicles(c.companyId);
  }
  @Get('vehicles/:id') vehicle(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.vehicle360(c.companyId, id);
  }
  @Put('vehicles/:id') saveVehicle(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VehicleDto) {
    return this.svc.saveVehicle(c, u, id, dto);
  }
  @Post('vehicles/:id/events') addEvent(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VehicleEventDto) {
    return this.svc.addEvent(c, u, id, dto);
  }
  @Delete('events/:id') @Roles('MANAGER') deleteEvent(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteEvent(c, id);
  }
  @Get('fuel') fuel(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.fuel(c.companyId, from || addDays(todayIso(), -30), to || todayIso());
  }
  @Get('compliance') compliance(@Company() c: CompanyContext) {
    return this.svc.compliance(c.companyId);
  }
  @Get('tyres') tyres(@Company() c: CompanyContext) {
    return this.svc.tyres(c.companyId);
  }
  @Get('availability') availability(@Company() c: CompanyContext, @Query('date') date?: string) {
    return this.svc.availability(c.companyId, date || todayIso());
  }
  @Get('drivers') drivers(@Company() c: CompanyContext) {
    return this.svc.drivers(c.companyId);
  }
  @Get('drivers/times') times(@Company() c: CompanyContext, @Query('week') week?: string) {
    return this.svc.drivingTimes(c.companyId, week);
  }
  @Get('drivers/performance') performance(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.driverPerformance(c.companyId, from || addDays(todayIso(), -30), to || todayIso());
  }
  @Post('drivers/import') importEmployees(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.importEmployees(c, u);
  }
  @Get('drivers/:id') driver(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.driver360(c.companyId, id);
  }
  @Post('drivers') createDriver(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: DriverDto) {
    return this.svc.saveDriver(c, u, dto);
  }
  @Put('drivers/:id') updateDriver(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDto) {
    return this.svc.saveDriver(c, u, dto, id);
  }
  @Post('logs') addLog(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: LogDto) {
    return this.svc.addLog(c, u, dto);
  }
  @Delete('logs/:id') deleteLog(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteLog(c, id);
  }
}
