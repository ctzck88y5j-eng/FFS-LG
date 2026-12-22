import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { addDays, todayIso } from '../../common/util';
import { orderByDistance } from '../../common/geo-pt';
import { coordOf, num, OPEN_ORDER, pct, r1, r2, roadKm, type Row, TmsCore, pgArr } from './core';
import { TmsFleetService } from './fleet';
import { TmsPlanningService } from './planning';

/** Custo de cada viagem (energia, portagens, outros, transportador, motorista, fixo diário e desgaste por km) */
const TRIP_COST = (c: Row) =>
  sql.raw(`(t.fuel_cost + t.tolls + t.other_costs + t.carrier_cost
    + coalesce(extract(epoch from (coalesce(t.finished_at, t.planned_end) - coalesce(t.started_at, t.planned_start))) / 3600, 0) * coalesce(nullif(dr.cost_per_hour, 0), ${num(c.driverCostPerHour)})
    + case when t.vehicle_id is not null then ${num(c.vehicleFixedPerDay)} else 0 end
    + coalesce(t.end_odometer - t.start_odometer, t.planned_km) * coalesce(nullif(tv.cost_per_km, 0), ${num(c.maintenancePerKm)}))`);
const KM = sql.raw(`coalesce(t.end_odometer - t.start_odometer, t.planned_km)`);

@Injectable()
export class TmsIntelService {
  constructor(
    private readonly core: TmsCore,
    private readonly planning: TmsPlanningService,
    private readonly fleet: TmsFleetService,
  ) {}

  private async tripsCost(companyId: string, from: string, to: string) {
    const s = await this.core.settings(companyId);
    return this.core.rows<Row>(sql`
      select t.id, t.number, t.date, t.vehicle_id "vehicleId", v.plate, t.driver_id "driverId", dr.name driver, t.carrier_id "carrierId", ca.name carrier,
        z.name zone, ${KM}::float km, t.empty_km::float "emptyKm", t.weight_kg::float "weightKg", v.payload_kg::float "payloadKg", t.fuel_l::float "fuelL",
        t.fuel_cost::float fuel, t.tolls::float tolls, t.other_costs::float other, t.carrier_cost::float "carrierCost", t.co2_kg::float "co2Kg",
        ${TRIP_COST(s.costs)}::float cost,
        coalesce((select sum(o.value) from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL')), 0)::float value,
        coalesce((select sum(o.price) from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL')), 0)::float charged,
        (select count(*)::int from tms_orders o where o.trip_id = t.id) stops,
        (select count(*)::int from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL')) delivered
      from tms_trips t left join vehicles v on v.id = t.vehicle_id left join tms_vehicles tv on tv.vehicle_id = t.vehicle_id
        left join tms_drivers dr on dr.id = t.driver_id left join carriers ca on ca.id = t.carrier_id left join tms_zones z on z.id = t.zone_id
      where t.company_id = ${companyId} and t.status = 'CONCLUIDA' and t.date between ${from} and ${to} order by t.date`);
  }

  /** Transport Control Tower */
  async tower(companyId: string) {
    const today = todayIso();
    const [o] = await this.core.rows<Row>(sql`
      select count(*) filter (where status = 'PENDENTE')::int pending,
        count(*) filter (where status = 'PENDENTE' and date < ${today})::int "pendingLate",
        count(*) filter (where date = ${today} and status <> 'ANULADA')::int today,
        count(*) filter (where date = ${today} and status in ('ENTREGUE','PARCIAL'))::int "deliveredToday",
        count(*) filter (where date = ${today} and status in ('FALHADA','RECUSADA'))::int "failedToday",
        count(*) filter (where status = 'EXECUCAO')::int "inTransit",
        count(*) filter (where kind = 'RECOLHA' and status = any(${pgArr(OPEN_ORDER, 'text')}))::int pickups,
        coalesce(sum(weight_kg) filter (where status = 'PENDENTE'), 0)::float "pendingKg"
      from tms_orders where company_id = ${companyId}`);
    const [t] = await this.core.rows<Row>(sql`
      select count(*) filter (where date = ${today} and status <> 'ANULADA')::int today,
        count(*) filter (where status = 'EXECUCAO')::int running,
        count(*) filter (where date = ${today} and status in ('PLANEADA','ATRIBUIDA','CARREGADA'))::int waiting,
        count(*) filter (where date = ${today} and status = 'CONCLUIDA')::int done,
        coalesce(sum(planned_km) filter (where date = ${today} and status <> 'ANULADA'), 0)::float km
      from tms_trips where company_id = ${companyId}`);
    const [f] = await this.core.rows<Row>(sql`
      select count(*)::int vehicles, count(*) filter (where coalesce(tv.status, 'DISPONIVEL') in ('DISPONIVEL','ATIVA'))::int free,
        count(*) filter (where tv.status = 'EM_UTILIZACAO')::int "onRoute", count(*) filter (where tv.status = 'MANUTENCAO')::int workshop,
        (select count(*)::int from tms_drivers d where d.company_id = ${companyId} and d.active and d.status in ('DISPONIVEL','ROTA')) drivers
      from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active`);
    const live = await this.planning.live(companyId);
    const alerts = await this.alerts(companyId);
    const week = await this.core.rows(sql`
      select d::date::text as day, count(o.id) filter (where o.status in ('ENTREGUE','PARCIAL'))::int delivered,
        count(o.id) filter (where o.status in ('FALHADA','RECUSADA'))::int failed
      from generate_series(${addDays(today, -13)}::date, ${today}::date, interval '1 day') d
      left join tms_orders o on o.company_id = ${companyId} and o.delivered_at::date = d::date or (o.company_id = ${companyId} and o.status in ('FALHADA','RECUSADA') and o.date = d::date)
      group by 1 order by 1`);
    return { orders: o, trips: t, fleet: f, live, alerts: alerts.slice(0, 12), alertsCount: alerts.length, week };
  }

  /** Operações em tempo real: viagens do dia e as ordens com ETA */
  async ops(companyId: string) {
    const live = await this.planning.live(companyId);
    const orders = await this.core.rows(sql`
      select o.id, o.number, o.kind, o.status, o.dest_name "destName", o.dest_city "destCity", o.eta, o.window_start "windowStart", o.window_end "windowEnd",
        o.delivered_at "deliveredAt", o.seq, t.number "tripNumber", t.id "tripId", v.plate,
        case when o.status = any(${pgArr(OPEN_ORDER, 'text')}) and o.eta < now() then round(extract(epoch from (now() - o.eta)) / 60)::int else 0 end "delayMin"
      from tms_orders o left join tms_trips t on t.id = o.trip_id left join vehicles v on v.id = t.vehicle_id
      where o.company_id = ${companyId} and (o.date = ${todayIso()} or o.status = 'EXECUCAO') and o.status <> 'ANULADA'
      order by t.number nulls last, o.seq`);
    const events = await this.core.rows(sql`
      select e.at, e.kind, e.notes, t.number "tripNumber", o.number "orderNumber" from tms_events e left join tms_trips t on t.id = e.trip_id left join tms_orders o on o.id = e.order_id
      where e.company_id = ${companyId} and e.kind <> 'POSICAO' and e.at::date = ${todayIso()} order by e.at desc limit 50`);
    return { live, orders, events };
  }

  async alerts(companyId: string) {
    const s = await this.core.settings(companyId);
    const out: Row[] = [];
    const dev = await this.planning.deviations(companyId);
    for (const l of dev.late)
      out.push({
        level: l.delayMin > 60 ? 'bad' : 'warn',
        title: `Atraso de ${l.delayMin} min — ordem ${l.number}`,
        sub: `${l.destName} · ${l.destCity} · viagem ${l.tripNumber} ${l.plate ?? ''}`,
        link: `/logistica/tms/viagens/${l.tripId}`,
      });
    for (const e of dev.events.filter((x: Row) => String(x.at).slice(0, 10) >= addDays(todayIso(), -1)).slice(0, 10))
      out.push({
        level: 'warn',
        title: `${e.kind === 'DESVIO' ? 'Desvio de rota' : e.kind === 'FALHA' ? 'Entrega falhada' : 'Ocorrência'} — viagem ${e.tripNumber}`,
        sub: e.notes,
        link: `/logistica/tms/viagens/${e.tripId}`,
      });
    const [p] = await this.core.rows<Row>(sql`select count(*)::int n from tms_orders where company_id = ${companyId} and status = 'PENDENTE' and date < ${todayIso()}`);
    if (p.n) out.push({ level: 'warn', title: `${p.n} ordem(ns) pendente(s) em atraso`, sub: 'Com data anterior a hoje e sem viagem', link: '/logistica/tms/pendentes' });
    const [np] = await this.core.rows<Row>(sql`select count(*)::int n from tms_orders where company_id = ${companyId} and status = 'PENDENTE' and date = ${todayIso()}`);
    if (np.n) out.push({ level: 'info', title: `${np.n} ordem(ns) para hoje por planear`, sub: 'Use o planeamento automático', link: '/logistica/tms/planeamento' });
    const comp = await this.fleet.compliance(companyId);
    for (const c of comp.filter((x: Row) => x.level))
      out.push({
        level: c.level,
        title: `${c.doc} — ${c.who}`,
        sub: c.days != null ? (c.days < 0 ? `caducou há ${-c.days} dias` : `vence em ${c.days} dias`) : `${c.kmLeft} km para a revisão`,
        link: c.kind === 'Viatura' ? `/logistica/tms/viatura-360?id=${c.id}` : `/logistica/tms/motoristas`,
      });
    const times = await this.fleet.drivingTimes(companyId);
    for (const d of times.filter((x: Row) => x.issues.length))
      out.push({ level: 'bad', title: `Tempos de condução — ${d.name}`, sub: d.issues.join(' · '), link: '/logistica/tms/tempos-conducao' });
    const unloaded = await this.core.rows<Row>(sql`
      select t.id, t.number, v.plate, t.weight_kg::float w, v.payload_kg::float cap from tms_trips t join vehicles v on v.id = t.vehicle_id
      where t.company_id = ${companyId} and t.date >= ${todayIso()} and t.status in ('PLANEADA','ATRIBUIDA','CARREGADA') and v.payload_kg > 0 and t.weight_kg > v.payload_kg`);
    for (const u of unloaded)
      out.push({ level: 'bad', title: `Viagem ${u.number} com excesso de peso`, sub: `${u.w} kg para ${u.cap} kg (${u.plate})`, link: `/logistica/tms/viagens/${u.id}` });
    void s;
    return out;
  }

  /** Indicadores */
  async kpis(companyId: string, from: string, to: string) {
    const [o] = await this.core.rows<Row>(sql`
      select count(*) filter (where status in ('ENTREGUE','PARCIAL','FALHADA','RECUSADA'))::int closed,
        count(*) filter (where status in ('ENTREGUE','PARCIAL'))::int delivered,
        count(*) filter (where status = 'ENTREGUE' and incident = '')::int perfect,
        count(*) filter (where status in ('ENTREGUE','PARCIAL') and delivered_at <= eta + interval '30 minutes')::int "onTime",
        count(*) filter (where status in ('ENTREGUE','PARCIAL') and eta is not null)::int "withEta",
        count(*) filter (where status in ('ENTREGUE','PARCIAL') and (window_end = '' or to_char(delivered_at at time zone 'Europe/Lisbon', 'HH24:MI') <= window_end))::int "inWindow",
        count(*) filter (where status in ('ENTREGUE','PARCIAL') and signature is not null)::int "withPod",
        count(*) filter (where status in ('FALHADA','RECUSADA'))::int failed,
        count(*) filter (where incident = 'DANO')::int damaged,
        coalesce(sum(weight_kg) filter (where status in ('ENTREGUE','PARCIAL')), 0)::float kg
      from tms_orders where company_id = ${companyId} and date between ${from} and ${to}`);
    const trips = await this.tripsCost(companyId, from, to);
    const km = trips.reduce((a, t) => a + num(t.km), 0);
    const cost = trips.reduce((a, t) => a + num(t.cost), 0);
    const empty = trips.reduce((a, t) => a + num(t.emptyKm), 0);
    const load = trips.filter((t) => t.payloadKg);
    const co2 = trips.reduce((a, t) => a + num(t.co2Kg), 0);
    return {
      from,
      to,
      onTimePct: pct(o.onTime, o.withEta),
      inWindowPct: pct(o.inWindow, o.delivered),
      otifPct: pct(o.perfect, o.closed),
      successPct: pct(o.delivered, o.closed),
      podPct: pct(o.withPod, o.delivered),
      damagePct: pct(o.damaged, o.closed),
      deliveries: o.delivered,
      failed: o.failed,
      trips: trips.length,
      km: r1(km),
      kmPerStop: o.delivered ? r1(km / o.delivered) : null,
      stopsPerTrip: trips.length ? r1(trips.reduce((a, t) => a + t.stops, 0) / trips.length) : null,
      loadFactorPct: load.length ? r1(load.reduce((a, t) => a + (t.weightKg / t.payloadKg) * 100, 0) / load.length) : null,
      emptyKmPct: pct(empty, km),
      cost: r2(cost),
      costPerKm: km ? r2(cost / km) : null,
      costPerDelivery: o.delivered ? r2(cost / o.delivered) : null,
      costPerKg: o.kg ? r2(cost / o.kg) : null,
      co2Kg: r1(co2),
      co2PerDelivery: o.delivered ? r2(co2 / o.delivered) : null,
    };
  }

  /** Custos: por rota, viatura, motorista, cliente; portagens e combustível */
  async costs(companyId: string, from: string, to: string) {
    const trips = await this.tripsCost(companyId, from, to);
    const group = (key: (t: Row) => string | null, label: (t: Row) => string) => {
      const m = new Map<string, Row>();
      for (const t of trips) {
        const k = key(t) ?? '—';
        const x = m.get(k) ?? { id: k, label: label(t) || '—', trips: 0, km: 0, cost: 0, fuel: 0, tolls: 0, deliveries: 0, value: 0 };
        x.trips++;
        x.km += num(t.km);
        x.cost += num(t.cost);
        x.fuel += num(t.fuel);
        x.tolls += num(t.tolls);
        x.deliveries += t.delivered;
        x.value += num(t.value);
        m.set(k, x);
      }
      return [...m.values()]
        .map((x) => ({
          ...x,
          km: r1(x.km),
          cost: r2(x.cost),
          costPerKm: x.km ? r2(x.cost / x.km) : null,
          costPerDelivery: x.deliveries ? r2(x.cost / x.deliveries) : null,
          costPct: x.value ? r1((x.cost / x.value) * 100) : null,
        }))
        .sort((a, b) => b.cost - a.cost);
    };
    // por cliente: custo da viagem repartido pelo peso das entregas
    const per = await this.core.rows<Row>(sql`
      select o.trip_id, coalesce(c.name, o.dest_name) name, coalesce(o.customer_id::text, o.dest_name) k, o.weight_kg::float w, o.value::float value, o.price::float price
      from tms_orders o left join customers c on c.id = o.customer_id join tms_trips t on t.id = o.trip_id
      where o.company_id = ${companyId} and t.status = 'CONCLUIDA' and t.date between ${from} and ${to} and o.status in ('ENTREGUE','PARCIAL')`);
    const tw = new Map<string, number>();
    for (const p of per) tw.set(p.trip_id, (tw.get(p.trip_id) ?? 0) + (p.w || 1));
    const cm = new Map<string, Row>();
    for (const p of per) {
      const t = trips.find((x) => x.id === p.trip_id);
      if (!t) continue;
      const share = (t.cost * (p.w || 1)) / (tw.get(p.trip_id) || 1);
      const x = cm.get(p.k) ?? { id: p.k, label: p.name, deliveries: 0, cost: 0, value: 0, charged: 0, kg: 0 };
      x.deliveries++;
      x.cost += share;
      x.value += p.value;
      x.charged += p.price;
      x.kg += p.w;
      cm.set(p.k, x);
    }
    const subc = await this.core.rows<Row>(
      sql`select coalesce(sum(carrier_cost), 0)::float c, count(*)::int n from tms_orders where company_id = ${companyId} and carrier_id is not null and date between ${from} and ${to} and status <> 'ANULADA'`,
    );
    const total = trips.reduce((a, t) => a + num(t.cost), 0) + subc[0].c;
    return {
      total: r2(total),
      parts: {
        fuel: r2(trips.reduce((a, t) => a + num(t.fuel), 0)),
        tolls: r2(trips.reduce((a, t) => a + num(t.tolls), 0)),
        other: r2(trips.reduce((a, t) => a + num(t.other), 0)),
        carriers: r2(trips.reduce((a, t) => a + num(t.carrierCost), 0) + subc[0].c),
        staffAndVehicle: r2(trips.reduce((a, t) => a + num(t.cost) - num(t.fuel) - num(t.tolls) - num(t.other) - num(t.carrierCost), 0)),
      },
      byTrip: trips.map((t) => ({ ...t, cost: r2(t.cost), costPct: t.value ? r1((t.cost / t.value) * 100) : null })).reverse(),
      byVehicle: group(
        (t) => t.vehicleId,
        (t) => t.plate,
      ),
      byDriver: group(
        (t) => t.driverId,
        (t) => t.driver,
      ),
      byZone: group(
        (t) => t.zone,
        (t) => t.zone,
      ),
      byCustomer: [...cm.values()]
        .map((x) => ({
          ...x,
          cost: r2(x.cost),
          costPerDelivery: r2(x.cost / x.deliveries),
          costPct: x.value ? r1((x.cost / x.value) * 100) : null,
          margin: r2(x.charged - x.cost),
        }))
        .sort((a, b) => b.cost - a.cost),
      subcontracted: subc[0],
    };
  }

  /** Sustentabilidade: CO₂, energia, km em vazio, eficiência de carga e pegada por entrega */
  async sustainability(companyId: string, from: string, to: string) {
    const trips = await this.tripsCost(companyId, from, to);
    const monthly = await this.core.rows(sql`
      select to_char(t.date, 'YYYY-MM') as ym, coalesce(sum(t.co2_kg), 0)::float co2, coalesce(sum(${KM}), 0)::float km, coalesce(sum(t.empty_km), 0)::float "emptyKm",
        coalesce(sum(t.fuel_l), 0)::float fuel,
        coalesce(sum((select count(*) from tms_orders o where o.trip_id = t.id and o.status in ('ENTREGUE','PARCIAL'))), 0)::int deliveries,
        avg(case when v.payload_kg > 0 then t.weight_kg / v.payload_kg * 100 end)::float "loadPct"
      from tms_trips t left join vehicles v on v.id = t.vehicle_id where t.company_id = ${companyId} and t.status = 'CONCLUIDA' and t.date >= ${addDays(to, -365)} and t.date <= ${to}
      group by 1 order by 1`);
    const byVehicle = new Map<string, Row>();
    for (const t of trips) {
      const k = t.plate ?? t.carrier ?? '—';
      const x = byVehicle.get(k) ?? { label: k, co2: 0, km: 0, fuel: 0, deliveries: 0 };
      x.co2 += num(t.co2Kg);
      x.km += num(t.km);
      x.fuel += num(t.fuelL);
      x.deliveries += t.delivered;
      byVehicle.set(k, x);
    }
    const co2 = trips.reduce((a, t) => a + num(t.co2Kg), 0);
    const km = trips.reduce((a, t) => a + num(t.km), 0);
    const empty = trips.reduce((a, t) => a + num(t.emptyKm), 0);
    const deliveries = trips.reduce((a, t) => a + t.delivered, 0);
    const kg = trips.reduce((a, t) => a + num(t.weightKg), 0);
    const load = trips.filter((t) => t.payloadKg);
    const fuel = await this.core.rows<Row>(
      sql`select coalesce(tv.fuel, 'GASOLEO') fuel, count(*)::int n from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active group by 1`,
    );
    return {
      co2Kg: r1(co2),
      km: r1(km),
      emptyKm: r1(empty),
      emptyKmPct: pct(empty, km),
      energyL: r1(trips.reduce((a, t) => a + num(t.fuelL), 0)),
      co2PerDelivery: deliveries ? r2(co2 / deliveries) : null,
      co2PerKm: km ? r2(co2 / km) : null,
      gCo2PerTonKm: kg && km ? r1((co2 * 1000) / ((kg / 1000) * (km / Math.max(1, trips.length)))) : null,
      loadFactorPct: load.length ? r1(load.reduce((a, t) => a + (t.weightKg / t.payloadKg) * 100, 0) / load.length) : null,
      deliveries,
      monthly,
      byVehicle: [...byVehicle.values()]
        .map((x) => ({ ...x, co2: r1(x.co2), km: r1(x.km), perDelivery: x.deliveries ? r2(x.co2 / x.deliveries) : null }))
        .sort((a, b) => b.co2 - a.co2),
      fleetMix: fuel,
    };
  }

  /** Transport Intelligence: distribuição, rentabilidade de rotas e entregas, frota, transportadores, nível de serviço */
  async intelligence(companyId: string, from: string, to: string) {
    const distribution = await this.core.rows(sql`
      select coalesce(z.name, o.dest_city, '—') label, count(*)::int orders, coalesce(sum(o.weight_kg), 0)::float kg, coalesce(sum(o.value), 0)::float value,
        count(*) filter (where o.status in ('FALHADA','RECUSADA'))::int failed
      from tms_orders o left join tms_zones z on z.id = o.zone_id where o.company_id = ${companyId} and o.date between ${from} and ${to} and o.status <> 'ANULADA'
      group by 1 order by 2 desc limit 30`);
    const byWeekday = await this.core.rows(sql`
      select extract(isodow from o.date)::int wd, count(*)::int orders, coalesce(sum(o.weight_kg), 0)::float kg
      from tms_orders o where o.company_id = ${companyId} and o.date between ${from} and ${to} and o.status <> 'ANULADA' group by 1 order by 1`);
    const byHour = await this.core.rows(sql`
      select extract(hour from o.delivered_at at time zone 'Europe/Lisbon')::int h, count(*)::int n
      from tms_orders o where o.company_id = ${companyId} and o.delivered_at::date between ${from} and ${to} group by 1 order by 1`);
    const costs = await this.costs(companyId, from, to);
    const serviceMonthly = await this.core.rows(sql`
      select to_char(o.date, 'YYYY-MM') as ym, count(*) filter (where o.status in ('ENTREGUE','PARCIAL'))::int delivered,
        count(*) filter (where o.status in ('FALHADA','RECUSADA'))::int failed,
        count(*) filter (where o.status in ('ENTREGUE','PARCIAL') and o.delivered_at <= o.eta + interval '30 minutes')::int "onTime",
        count(*) filter (where o.status in ('ENTREGUE','PARCIAL') and o.eta is not null)::int "withEta"
      from tms_orders o where o.company_id = ${companyId} and o.date >= ${addDays(to, -365)} and o.date <= ${to} group by 1 order by 1`);
    const fleet = await this.fleet.vehicles(companyId);
    const days = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1);
    const use = await this.core.rows<Row>(
      sql`select vehicle_id, count(distinct date)::int days from tms_trips where company_id = ${companyId} and status = 'CONCLUIDA' and date between ${from} and ${to} group by 1`,
    );
    return {
      distribution,
      byWeekday,
      byHour,
      routes: costs.byTrip.slice(0, 200),
      byZone: costs.byZone,
      byCustomer: costs.byCustomer.slice(0, 50),
      fleet: fleet.map((v: Row) => ({
        id: v.id,
        plate: v.plate,
        status: v.status,
        km30: v.km30,
        loadPct30: r1(v.loadPct30),
        realConsumption: v.realConsumption,
        consumption: v.consumption,
        usePct: r1(((use.find((u) => u.vehicle_id === v.id)?.days ?? 0) / days) * 100 * (7 / 5)),
        alerts: v.alerts.length,
      })),
      serviceMonthly: serviceMonthly.map((m: Row) => ({ ...m, onTimePct: pct(m.onTime, m.withEta), successPct: pct(m.delivered, m.delivered + m.failed) })),
    };
  }

  // ───────────── IA ─────────────

  /** Otimização preditiva: em cada viagem por sair, os km com a ordem atual vs. a melhor ordem; e o plano sugerido para amanhã */
  async aiRoutes(companyId: string) {
    const st = await this.core.settings(companyId);
    const trips = await this.core
      .rows<Row>(sql`select t.id, t.number, t.date, t.origin_city, t.origin_postal_code, v.plate from tms_trips t left join vehicles v on v.id = t.vehicle_id
      where t.company_id = ${companyId} and t.date >= ${todayIso()} and t.status in ('PLANEADA','ATRIBUIDA','CARREGADA') order by t.date, t.number`);
    const len = (o: [number, number] | null, pts: Row[]) => {
      let at = o;
      let d = 0;
      for (const p of pts) {
        const c = coordOf(p.city, p.postalCode);
        d += roadKm(at, c, st.rules.roadFactor);
        at = c ?? at;
      }
      return d + roadKm(at, o, st.rules.roadFactor);
    };
    const out = [];
    for (const t of trips) {
      const os = await this.core.rows<Row>(sql`select dest_city city, dest_postal_code "postalCode" from tms_orders where trip_id = ${t.id} order by seq`);
      if (os.length < 2) continue;
      const o = coordOf(t.origin_city, t.origin_postal_code);
      const now = len(o, os);
      const best = len(o, orderByDistance(os as Array<{ city: string; postalCode: string }>, { city: t.origin_city, postalCode: t.origin_postal_code }, true));
      out.push({
        id: t.id,
        number: t.number,
        date: t.date,
        plate: t.plate,
        stops: os.length,
        currentKm: r1(now),
        optimizedKm: r1(best),
        savingKm: r1(Math.max(0, now - best)),
        savingPct: pct(Math.max(0, now - best), now),
      });
    }
    const tomorrow = this.core.nextWorkday(st.calendar, todayIso());
    const plan = await this.planning.plan({ companyId } as CompanyContext, { id: '' } as any, { date: tomorrow, dryRun: true });
    return { trips: out.sort((a, b) => b.savingKm - a.savingKm), tomorrow, plan };
  }

  /** Previsão de atrasos: por zona/viatura/hora com base no histórico, para as ordens em aberto */
  async aiDelays(companyId: string) {
    const hist = await this.core.rows<Row>(sql`
      select coalesce(o.zone_id::text, left(o.dest_postal_code, 2)) k, count(*)::int n,
        avg(greatest(0, extract(epoch from (o.delivered_at - o.eta)) / 60))::float "avgDelay",
        count(*) filter (where o.delivered_at > o.eta + interval '30 minutes')::float / nullif(count(*), 0) "lateRate",
        count(*) filter (where o.status in ('FALHADA','RECUSADA'))::float / nullif(count(*), 0) "failRate"
      from tms_orders o where o.company_id = ${companyId} and o.date >= ${addDays(todayIso(), -120)} and (o.delivered_at is not null or o.status in ('FALHADA','RECUSADA'))
      group by 1`);
    const open = await this.core.rows<Row>(sql`
      select o.id, o.number, o.dest_name "destName", o.dest_city "destCity", o.eta, o.window_end "windowEnd", o.seq, t.number "tripNumber", t.id "tripId",
        coalesce(o.zone_id::text, left(o.dest_postal_code, 2)) k
      from tms_orders o left join tms_trips t on t.id = o.trip_id where o.company_id = ${companyId} and o.status = any(${pgArr(OPEN_ORDER, 'text')}) and o.date <= ${addDays(todayIso(), 2)}`);
    const global = hist.reduce((a, h) => ({ n: a.n + h.n, late: a.late + num(h.lateRate) * h.n }), { n: 0, late: 0 });
    const base = global.n ? global.late / global.n : 0.15;
    return open
      .map((o) => {
        const h = hist.find((x) => x.k === o.k);
        let p = h && h.n >= 5 ? num(h.lateRate) : base;
        if (o.seq > 10) p += 0.1;
        if (o.windowEnd && o.eta) {
          const etaHm = new Date(o.eta).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
          if (etaHm > o.windowEnd) p += 0.4;
        }
        if (!o.tripId) p += 0.1;
        p = Math.min(0.99, p);
        return { ...o, risk: Math.round(p * 100), expectedDelayMin: Math.round(num(h?.avgDelay)), failRisk: Math.round(num(h?.failRate ?? 0.03) * 100), history: h?.n ?? 0 };
      })
      .sort((a, b) => b.risk - a.risk);
  }

  /** Previsão de custos: tendência mensal e projeção dos próximos 3 meses */
  async aiCosts(companyId: string) {
    const to = todayIso();
    const trips = await this.tripsCost(companyId, addDays(to, -365), to);
    const m = new Map<string, Row>();
    for (const t of trips) {
      const k = String(t.date instanceof Date ? t.date.toISOString() : t.date).slice(0, 7);
      const x = m.get(k) ?? { ym: k, cost: 0, km: 0, deliveries: 0 };
      x.cost += num(t.cost);
      x.km += num(t.km);
      x.deliveries += t.delivered;
      m.set(k, x);
    }
    const hist = [...m.values()].sort((a, b) => a.ym.localeCompare(b.ym));
    const n = hist.length;
    const xs = hist.map((_, i) => i);
    const ys = hist.map((h) => h.cost);
    const mx = n ? xs.reduce((a, b) => a + b, 0) / n : 0;
    const my = n ? ys.reduce((a, b) => a + b, 0) / n : 0;
    const slope = n > 1 ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0) : 0;
    const s = await this.core.settings(companyId);
    const forecast = [1, 2, 3].map((i) => {
      const d = new Date(`${to.slice(0, 7)}-15T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + i);
      return { ym: d.toISOString().slice(0, 7), cost: r2(Math.max(0, my + slope * (n - 1 + i - mx))) };
    });
    const last3 = hist.slice(-3);
    return {
      history: hist.map((h) => ({ ...h, cost: r2(h.cost), costPerDelivery: h.deliveries ? r2(h.cost / h.deliveries) : null })),
      forecast,
      trendPerMonth: r2(slope),
      fuelSensitivity: r2((last3.reduce((a, h) => a + h.km, 0) / Math.max(1, last3.length)) * 0.09 * 0.1),
      fuelPrice: s.costs.fuelPricePerL,
    };
  }

  /** Manutenção preditiva: km por dia de cada viatura → data prevista da revisão; avarias e consumo acima do normal */
  async aiMaintenance(companyId: string) {
    const veh = await this.fleet.vehicles(companyId);
    const fails = await this.core.rows<Row>(
      sql`select vehicle_id, count(*)::int n, max(date) last from tms_vehicle_events where company_id = ${companyId} and kind = 'AVARIA' and date >= ${addDays(todayIso(), -365)} group by 1`,
    );
    return veh
      .map((v: Row) => {
        const kmDay = v.km30 / 30;
        const daysToService = v.serviceKmLeft != null && kmDay > 0 ? Math.round(v.serviceKmLeft / kmDay) : null;
        const f = fails.find((x) => x.vehicle_id === v.id);
        const consumptionUp = v.realConsumption && v.consumption ? r1((v.realConsumption / v.consumption - 1) * 100) : null;
        let risk = 10 + (f?.n ?? 0) * 15 + (consumptionUp && consumptionUp > 10 ? 20 : 0) + (daysToService != null && daysToService < 14 ? 30 : 0) + (v.odometer > 300000 ? 15 : 0);
        risk = Math.min(95, risk);
        return {
          id: v.id,
          plate: v.plate,
          odometer: v.odometer,
          kmDay: r1(kmDay),
          serviceKmLeft: v.serviceKmLeft,
          predictedServiceDate: daysToService != null ? addDays(todayIso(), daysToService) : v.nextServiceDate,
          breakdowns12m: f?.n ?? 0,
          consumptionUpPct: consumptionUp,
          risk,
          advice:
            risk >= 60
              ? 'Antecipar a revisão e verificar travões, pneus e injeção'
              : consumptionUp && consumptionUp > 10
                ? 'Consumo acima do normal: verificar pressão dos pneus e filtros'
                : daysToService != null && daysToService < 30
                  ? 'Marcar revisão'
                  : 'Sem ação',
        };
      })
      .sort((a: Row, b: Row) => b.risk - a.risk);
  }

  /** Dimensão da frota: viaturas necessárias por dia da semana (peso e paragens) vs. disponíveis */
  async aiFleetSize(companyId: string) {
    const s = await this.core.settings(companyId);
    const veh = await this.core.rows<Row>(
      sql`select v.payload_kg::float kg from vehicles v left join tms_vehicles tv on tv.vehicle_id = v.id where v.company_id = ${companyId} and v.active and coalesce(tv.status, '') not in ('IMOBILIZADA','ABATIDA')`,
    );
    const cap = veh.length ? veh.reduce((a, v) => a + (v.kg || 1000), 0) / veh.length : 1000;
    const days = await this.core.rows<Row>(sql`
      select o.date, extract(isodow from o.date)::int wd, count(*)::int stops, coalesce(sum(o.weight_kg), 0)::float kg
      from tms_orders o where o.company_id = ${companyId} and o.date between ${addDays(todayIso(), -90)} and ${todayIso()} and o.status <> 'ANULADA' and o.carrier_id is null
      group by 1, 2`);
    const by = new Map<number, Row[]>();
    for (const d of days) by.set(d.wd, [...(by.get(d.wd) ?? []), d]);
    const need = (d: Row) => Math.max(Math.ceil(d.kg / (cap * (s.rules.loadFactorTargetPct / 100))), Math.ceil(d.stops / s.rules.maxStopsPerTrip));
    const rows = [1, 2, 3, 4, 5, 6].map((wd) => {
      const list = by.get(wd) ?? [];
      const needs = list.map(need).sort((a, b) => a - b);
      const p90 = needs.length ? needs[Math.min(needs.length - 1, Math.floor(needs.length * 0.9))] : 0;
      return {
        wd,
        days: list.length,
        avgStops: list.length ? r1(list.reduce((a, d) => a + d.stops, 0) / list.length) : 0,
        avgKg: list.length ? r1(list.reduce((a, d) => a + d.kg, 0) / list.length) : 0,
        avgNeed: needs.length ? r1(needs.reduce((a, b) => a + b, 0) / needs.length) : 0,
        p90Need: p90,
      };
    });
    const peak = Math.max(0, ...rows.map((r) => r.p90Need));
    return {
      vehicles: veh.length,
      avgPayloadKg: r1(cap),
      byWeekday: rows,
      peakNeed: peak,
      advice:
        peak > veh.length
          ? `Nos dias de pico faltam ${peak - veh.length} viatura(s): subcontratar nesses dias ou alugar.`
          : peak < veh.length - 1
            ? `Sobram ${veh.length - peak} viatura(s) mesmo nos dias de pico: avaliar reduzir a frota.`
            : 'A frota está ajustada à procura.',
    };
  }
}

@Controller('tms/intel')
export class TmsIntelController {
  constructor(private readonly svc: TmsIntelService) {}

  @Get('tower') tower(@Company() c: CompanyContext) {
    return this.svc.tower(c.companyId);
  }
  @Get('ops') ops(@Company() c: CompanyContext) {
    return this.svc.ops(c.companyId);
  }
  @Get('alerts') alerts(@Company() c: CompanyContext) {
    return this.svc.alerts(c.companyId);
  }
  @Get('kpis') kpis(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.kpis(c.companyId, from || addDays(todayIso(), -30), to || todayIso());
  }
  @Get('costs') costs(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.costs(c.companyId, from || addDays(todayIso(), -30), to || todayIso());
  }
  @Get('sustainability') sustainability(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.sustainability(c.companyId, from || addDays(todayIso(), -30), to || todayIso());
  }
  @Get('intelligence') intelligence(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.intelligence(c.companyId, from || addDays(todayIso(), -90), to || todayIso());
  }
  @Get('ai/routes') aiRoutes(@Company() c: CompanyContext) {
    return this.svc.aiRoutes(c.companyId);
  }
  @Get('ai/delays') aiDelays(@Company() c: CompanyContext) {
    return this.svc.aiDelays(c.companyId);
  }
  @Get('ai/costs') aiCosts(@Company() c: CompanyContext) {
    return this.svc.aiCosts(c.companyId);
  }
  @Get('ai/maintenance') aiMaintenance(@Company() c: CompanyContext) {
    return this.svc.aiMaintenance(c.companyId);
  }
  @Get('ai/fleet') aiFleet(@Company() c: CompanyContext) {
    return this.svc.aiFleetSize(c.companyId);
  }
}
