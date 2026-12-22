import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { approxCoord, km } from '../../common/geo-pt';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { tmsSettings } from '../../database/schema';

export type Row = Record<string, any>;
export const num = (v: unknown) => Number(v ?? 0) || 0;
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
export const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

/** Array JS → array Postgres (o drizzle expande arrays em listas ($1,$2), não em arrays). */
export const pgArr = (xs: readonly unknown[] | null | undefined, type: 'uuid' | 'text' = 'text'): SQL =>
  xs && xs.length
    ? sql`array[${sql.join(
        xs.map((x) => sql`${x}`),
        sql`, `,
      )}]::${sql.raw(type)}[]`
    : sql`array[]::${sql.raw(type)}[]`;

export const ORDER_KINDS: Record<string, string> = {
  ENTREGA: 'Entrega a cliente',
  RECOLHA: 'Recolha em fornecedor',
  TRANSFERENCIA: 'Transferência entre armazéns',
  DEVOLUCAO: 'Devolução de cliente',
  EMBALAGENS: 'Recolha de embalagens/paletes',
};
export const OPEN_ORDER = ['PENDENTE', 'PLANEADA', 'ATRIBUIDA', 'EXECUCAO'];
export const DONE_ORDER = ['ENTREGUE', 'PARCIAL', 'RECUSADA', 'FALHADA'];

export const DEFAULT_RULES = {
  departureTime: '08:00',
  avgSpeedKmh: 55,
  urbanSpeedKmh: 30,
  stopMinutes: 12,
  roadFactor: 1.3,
  maxStopsPerTrip: 20,
  maxDriveDayMin: 540,
  maxDriveContinuousMin: 270,
  breakMin: 45,
  maxDutyDayMin: 600,
  loadFactorTargetPct: 80,
  delayAlertMin: 30,
  geofenceRadiusM: 250,
  defaultWindowStart: '08:00',
  defaultWindowEnd: '18:00',
  docExpiryAlertDays: 30,
};
export const DEFAULT_CALENDAR = { workdays: [1, 2, 3, 4, 5], holidays: [] as string[], restrictions: '' };
export const DEFAULT_AUTOMATIONS = {
  ordersFromDocuments: true,
  autoZone: true,
  autoAssignDriver: true,
  etaRecalc: true,
  delayAlerts: true,
  reattemptFailed: true,
  podSignatureRequired: true,
  podPhotoRequired: false,
  syncGuides: true,
};
export const DEFAULT_COSTS = {
  fuelPricePerL: 1.65,
  electricityPerKwh: 0.18,
  co2PerLDiesel: 2.64,
  co2PerLPetrol: 2.31,
  co2PerKwh: 0.15,
  driverCostPerHour: 12,
  vehicleFixedPerDay: 35,
  tollsPerKm: 0.03,
  maintenancePerKm: 0.06,
};
export type TmsSettings = {
  rules: typeof DEFAULT_RULES;
  calendar: typeof DEFAULT_CALENDAR;
  automations: typeof DEFAULT_AUTOMATIONS;
  costs: typeof DEFAULT_COSTS;
};

/** Feriados nacionais fixos (os móveis — Carnaval, Sexta-feira Santa, Páscoa, Corpo de Deus — acrescentam-se no calendário) */
export const PT_HOLIDAYS = ['01-01', '04-25', '05-01', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'];

export const hm2min = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const min2hm = (n: number) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(Math.round(n % 60)).padStart(2, '0')}`;

/** Coordenadas aproximadas de uma morada (localidade / código postal) */
export const coordOf = (city: string, postal: string) => approxCoord(city ?? '', postal ?? '');
/** Distância por estrada estimada (km) */
export function roadKm(a: [number, number] | null, b: [number, number] | null, factor = 1.3) {
  if (!a || !b) return 15;
  return Math.max(1, km(a, b) * factor);
}

/** Código postal dentro de uma lista de intervalos/prefixos ("4000-4499", "45", "4710") */
export function inRanges(postal: string, ranges: string[]) {
  const p = Number(
    String(postal ?? '')
      .replace(/\D/g, '')
      .slice(0, 4),
  );
  if (!p) return false;
  return ranges.some((r) => {
    const m = /^(\d{1,4})\s*-\s*(\d{1,4})$/.exec(r.trim());
    if (m) {
      const lo = Number(m[1].padEnd(4, '0'));
      const hi = Number(m[2].padEnd(4, '9'));
      return p >= lo && p <= hi;
    }
    const x = r.trim().replace(/\D/g, '');
    return !!x && String(p).startsWith(x);
  });
}

@Injectable()
export class TmsCore {
  constructor(
    @InjectDb() readonly db: Database,
    readonly audit: AuditService,
  ) {}

  rows<T = any>(q: SQL, tx: Tx = this.db): Promise<T[]> {
    return tx.execute(q).then((r) => r.rows as T[]);
  }

  log(ctx: CompanyContext, user: AuthUser, action: string, entity: string, entityId: string, data?: Record<string, unknown>) {
    return this.audit.log({ companyId: ctx.companyId, userId: user.id, action, entity: `tms.${entity}`, entityId, data });
  }

  async settings(companyId: string, tx: Tx = this.db): Promise<TmsSettings> {
    const [s] = await tx.select().from(tmsSettings).where(eq(tmsSettings.companyId, companyId));
    return {
      rules: { ...DEFAULT_RULES, ...((s?.rules as any) ?? {}) },
      calendar: { ...DEFAULT_CALENDAR, ...((s?.calendar as any) ?? {}) },
      automations: { ...DEFAULT_AUTOMATIONS, ...((s?.automations as any) ?? {}) },
      costs: { ...DEFAULT_COSTS, ...((s?.costs as any) ?? {}) },
    };
  }

  async nextNumber(tx: Tx, table: string, companyId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:${table}`}))`);
    const [{ n }] = await this.rows<{ n: number }>(sql`select coalesce(max(number), 0)::int + 1 n from ${sql.raw(table)} where company_id = ${companyId}`, tx);
    return n;
  }

  /** Dia útil de entrega (calendário, feriados) a partir de uma data */
  isWorkday(cal: TmsSettings['calendar'], d: string) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
    return cal.workdays.includes(wd) && !PT_HOLIDAYS.includes(d.slice(5)) && !cal.holidays.includes(d);
  }
  nextWorkday(cal: TmsSettings['calendar'], d: string) {
    let x = new Date(`${d}T12:00:00Z`);
    for (let i = 0; i < 14; i++) {
      x = new Date(x.getTime() + 86400000);
      const s = x.toISOString().slice(0, 10);
      if (this.isWorkday(cal, s)) return s;
    }
    return x.toISOString().slice(0, 10);
  }

  /** Zona de distribuição de um código postal */
  async zoneFor(companyId: string, postal: string, tx: Tx = this.db) {
    const zones = await this.rows<Row>(sql`select id, code, name, postal_ranges r from tms_zones where company_id = ${companyId} and active order by code`, tx);
    return zones.find((z) => inRanges(postal, z.r ?? [])) ?? null;
  }

  /** Fator de emissões (kg CO₂ por litro ou kWh) e custo da energia de uma viatura */
  energy(s: TmsSettings, fuel: string) {
    if (fuel === 'ELETRICO') return { co2: s.costs.co2PerKwh, price: s.costs.electricityPerKwh, unit: 'kWh' };
    if (fuel === 'GASOLINA' || fuel === 'HIBRIDO' || fuel === 'PLUGIN') return { co2: s.costs.co2PerLPetrol, price: s.costs.fuelPricePerL, unit: 'L' };
    return { co2: s.costs.co2PerLDiesel, price: s.costs.fuelPricePerL, unit: 'L' };
  }

  /**
   * Recalcula a viagem: distâncias de cada perna, ETA (velocidade média, tempo por paragem, espera pela janela),
   * km totais e em vazio (regresso), cargas, consumo e CO₂ estimados.
   */
  async recompute(companyId: string, tripId: string, tx: Tx = this.db) {
    const s = await this.settings(companyId, tx);
    const [t] = await this.rows<Row>(
      sql`select t.*, coalesce(v.consumption, 0)::float consumption, coalesce(v.fuel, 'GASOLEO') fuel
          from tms_trips t left join tms_vehicles v on v.vehicle_id = t.vehicle_id where t.id = ${tripId}`,
      tx,
    );
    if (!t) return;
    const orders = await this.rows<Row>(
      sql`select id, dest_city, dest_postal_code, origin_city, origin_postal_code, kind, window_start, window_end, weight_kg::float w, volume_m3::float v, pallets, status
          from tms_orders where trip_id = ${tripId} order by seq, number`,
      tx,
    );
    const origin = coordOf(t.origin_city, t.origin_postal_code);
    const start = t.planned_start ? new Date(t.planned_start) : new Date(`${iso(t.date)}T${s.rules.departureTime}:00`);
    let at = origin;
    let clock = start.getTime();
    let total = 0;
    let w = 0;
    let v = 0;
    let pal = 0;
    for (const [i, o] of orders.entries()) {
      const c = o.kind === 'RECOLHA' ? coordOf(o.origin_city, o.origin_postal_code) : coordOf(o.dest_city, o.dest_postal_code);
      const leg = roadKm(at, c, s.rules.roadFactor);
      total += leg;
      clock += (leg / (leg < 10 ? s.rules.urbanSpeedKmh : s.rules.avgSpeedKmh)) * 3600000;
      const ws = hm2min(o.window_start);
      if (ws != null) {
        const d = new Date(clock);
        const nowMin = d.getHours() * 60 + d.getMinutes();
        if (nowMin < ws) clock += (ws - nowMin) * 60000;
      }
      await tx.execute(sql`update tms_orders set seq = ${i + 1}, leg_km = ${r1(leg)}, eta = ${new Date(clock).toISOString()} where id = ${o.id}`);
      clock += s.rules.stopMinutes * 60000;
      at = c ?? at;
      w += num(o.w);
      v += num(o.v);
      pal += num(o.pallets);
    }
    const back = orders.length ? roadKm(at, origin, s.rules.roadFactor) : 0;
    total += back;
    clock += (back / s.rules.avgSpeedKmh) * 3600000;
    const e = this.energy(s, t.fuel);
    const liters = (total * num(t.consumption)) / 100;
    await tx.execute(sql`update tms_trips set planned_km = ${r1(total)}, empty_km = ${r1(back)}, weight_kg = ${r2(w)}, volume_m3 = ${r2(v)}, pallets = ${pal},
      planned_start = ${start.toISOString()}, planned_end = ${new Date(clock).toISOString()},
      co2_kg = case when status = 'CONCLUIDA' and fuel_l > 0 then co2_kg else ${r2(liters * e.co2)} end
      where id = ${tripId}`);
  }

  /** Mantém o estado de entrega da guia/fatura (quadro de entregas) igual ao da ordem de transporte */
  async syncDocument(orderId: string, tx: Tx = this.db) {
    const [o] = await this.rows<Row>(sql`select * from tms_orders where id = ${orderId}`, tx);
    if (!o?.document_id) return;
    const st =
      o.status === 'ENTREGUE' || o.status === 'PARCIAL'
        ? 'DELIVERED'
        : o.status === 'FALHADA' || o.status === 'RECUSADA'
          ? 'FAILED'
          : o.status === 'EXECUCAO'
            ? 'IN_TRANSIT'
            : null;
    if (!st) return;
    await tx.execute(sql`update documents set delivery_status = ${st},
        delivered_at = ${st === 'DELIVERED' ? (o.delivered_at ?? new Date()) : null},
        movement_end_time = case when ${st} = 'DELIVERED' then greatest(coalesce(movement_start_time, now()), now()) else movement_end_time end,
        received_by = case when ${o.received_by} <> '' then ${o.received_by} else received_by end,
        delivery_signature = coalesce(${o.signature}, delivery_signature),
        delivery_notes = case when ${o.incident_notes} <> '' then ${o.incident_notes} else delivery_notes end
      where id = ${o.document_id} and delivery_status is not null and status <> 'A'`);
  }
}
