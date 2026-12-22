import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, type CompanyContext, type Role } from '../common/auth.decorators';
import { addDays } from '../common/util';
import { carriers, tmsCarrierInvoices, tmsDriverLogs, tmsEvents, tmsOrders, tmsTrips, tmsVehicleEvents, tmsVehicles, vehicles } from '../database/schema';
import { TmsCarriersService } from '../modules/tms/carriers';
import { coordOf, roadKm, TmsCore } from '../modules/tms/core';
import { TmsFleetService } from '../modules/tms/fleet';
import { TmsOrdersService } from '../modules/tms/orders';
import { TmsPlanningService } from '../modules/tms/planning';
import { TmsSettingsService } from '../modules/tms/settings';

export type TmsDemoDeps = {
  core: TmsCore;
  orders: TmsOrdersService;
  planning: TmsPlanningService;
  fleet: TmsFleetService;
  carriers: TmsCarriersService;
  settings: TmsSettingsService;
};

function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return { next, int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)), pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}

/** Exemplos do TMS: zonas, frota, motoristas, transportadores e tarifas, histórico de viagens e entregas, ordens de hoje e uma viagem em curso */
export async function seedTms(d: TmsDemoDeps, companyId: string, user: AuthUser, today: string) {
  const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
  const db = d.core.db;
  const R = rng(20261221);

  // zonas de distribuição
  const ZONES: Array<[string, string, string[], number[], string]> = [
    ['LIS', 'Grande Lisboa', ['1000-1999', '2600-2799'], [1, 2, 3, 4, 5], '#7aa6c2'],
    ['SUL', 'Margem Sul e Setúbal', ['2800-2999'], [2, 4], '#c29b7a'],
    ['CEN', 'Centro', ['2400-2499', '3000-3999'], [1, 3, 5], '#a9b58a'],
    ['POR', 'Grande Porto', ['4000-4499'], [1, 2, 3, 4, 5], '#d9a441'],
    ['NOR', 'Norte (Minho e Trás-os-Montes)', ['4500-5999'], [2, 4], '#9b7ac2'],
    ['ALG', 'Alentejo e Algarve', ['7000-8999'], [3], '#c27a7a'],
  ];
  for (const [code, name, postalRanges, weekdays, color] of ZONES)
    await d.settings.saveZone(ctx, user, { code, name, postalRanges, weekdays, color, cutoff: '16:00', leadDays: 1 });

  // frota
  const vs = await db.select().from(vehicles).where(eq(vehicles.companyId, companyId)).orderBy(vehicles.plate);
  const FLEET = [
    {
      payload: '1200',
      gross: '3500',
      tare: '2300',
      m3: '12',
      type: 'COMERCIAL',
      cat: 'N1',
      body: 'FURGAO',
      usage: 'DISTRIBUICAO',
      own: 'PROPRIA',
      regime: 'FROTA_COMUM',
      alloc: 'CENTRO_CUSTO',
      ref: 'Logística',
      fuel: 'GASOLEO',
      cons: '9.5',
      pal: 4,
      odo: 148200,
      cpk: '0.08',
    },
    {
      payload: '3500',
      gross: '7490',
      tare: '3990',
      m3: '30',
      type: 'PESADO',
      cat: 'N2',
      body: 'FRIGORIFICA',
      usage: 'DISTRIBUICAO',
      own: 'PROPRIA',
      regime: 'PARTILHADA',
      alloc: 'CENTRO_CUSTO',
      ref: 'Logística',
      fuel: 'GASOLEO',
      cons: '14.5',
      pal: 10,
      odo: 286400,
      cpk: '0.12',
    },
    {
      payload: '800',
      gross: '2400',
      tare: '1600',
      m3: '8',
      type: 'COMERCIAL',
      cat: 'N1',
      body: 'CAIXA_FECHADA',
      usage: 'SERVICO',
      own: 'RENTING',
      regime: 'FROTA_COMUM',
      alloc: 'EMPRESA',
      ref: '',
      fuel: 'ELETRICO',
      cons: '24',
      pal: 2,
      odo: 41200,
      cpk: '0.04',
    },
    {
      payload: '500',
      gross: '1900',
      tare: '1400',
      m3: '0',
      type: 'LIGEIRO',
      cat: 'M1',
      body: 'PASSAGEIROS',
      usage: 'COMERCIAL',
      own: 'RENTING',
      regime: 'EXCLUSIVA',
      alloc: 'DEPARTAMENTO',
      ref: 'Comercial',
      fuel: 'PLUGIN',
      cons: '2.5',
      pal: 0,
      odo: 23800,
      cpk: '0.05',
    },
    {
      payload: '500',
      gross: '750',
      tare: '250',
      m3: '2',
      type: 'REBOQUE',
      cat: 'O1',
      body: 'CAIXA_ABERTA',
      usage: 'SERVICO',
      own: 'PROPRIA',
      regime: 'FROTA_COMUM',
      alloc: 'EMPRESA',
      ref: '',
      fuel: 'GASOLEO',
      cons: '0',
      pal: 1,
      odo: 0,
      cpk: '0.01',
    },
  ];
  for (const [i, v] of vs.slice(0, FLEET.length).entries()) {
    const f = FLEET[i];
    await db.update(vehicles).set({ payloadKg: f.payload, grossKg: f.gross, tareKg: f.tare, volumeM3: f.m3 }).where(eq(vehicles.id, v.id));
    await db
      .insert(tmsVehicles)
      .values({
        vehicleId: v.id,
        companyId,
        type: f.type,
        legalCategory: f.cat,
        body: f.body,
        usage: f.usage,
        ownership: f.own,
        usageRegime: f.regime,
        allocation: f.alloc,
        allocationRef: f.ref,
        fuel: f.fuel,
        consumption: f.cons,
        pallets: f.pal,
        odometer: f.odo,
        costPerKm: f.cpk,
        insuranceExpiry: addDays(today, i === 1 ? 18 : 160 + i * 40),
        inspectionExpiry: addDays(today, i === 0 ? 45 : 200),
        taxExpiry: addDays(today, 120 + i * 30),
        tachographExpiry: f.type === 'PESADO' ? addDays(today, 300) : null,
        nextServiceKm: f.odo + (i === 1 ? 600 : 9000),
        serviceEveryKm: 30000,
        tyres: [
          { position: 'Frente esq.', brand: 'Michelin', mountedAt: addDays(today, -300), mountedKm: f.odo - 28000, treadMm: i === 1 ? 2.6 : 5.5 },
          { position: 'Frente dir.', brand: 'Michelin', mountedAt: addDays(today, -300), mountedKm: f.odo - 28000, treadMm: i === 1 ? 2.8 : 5.4 },
          { position: 'Trás esq.', brand: 'Continental', mountedAt: addDays(today, -150), mountedKm: f.odo - 14000, treadMm: 6.8 },
          { position: 'Trás dir.', brand: 'Continental', mountedAt: addDays(today, -150), mountedKm: f.odo - 14000, treadMm: 6.9 },
        ],
      })
      .onConflictDoNothing();
  }

  // motoristas
  await d.fleet.importEmployees(ctx, user);
  const names = [...new Set(vs.map((v) => v.driver).filter(Boolean))];
  for (const [i, n] of names.entries()) {
    const exists = await d.core.rows(sql`select id from tms_drivers where company_id = ${companyId} and name = ${n}`);
    if (!exists.length) await d.fleet.saveDriver(ctx, user, { code: `MT${String(i + 10)}`, name: n });
  }
  const drivers = await d.core.rows(sql`select id, name from tms_drivers where company_id = ${companyId} order by code`);
  for (const [i, dr] of drivers.entries())
    await d.fleet.saveDriver(
      ctx,
      user,
      {
        code: undefined as any,
        name: dr.name,
        phone: `91${String(1000000 + i * 1234567).slice(0, 7)}`,
        licenseNumber: `L-${100000 + i * 7311}`,
        licenseCategories: i === 1 ? 'B, C, CE' : 'B, C1',
        licenseExpiry: addDays(today, 700 + i * 100),
        cardExpiry: addDays(today, i === 0 ? 25 : 400),
        cqmExpiry: addDays(today, 500 + i * 50),
        medicalExpiry: addDays(today, 260 + i * 30),
        vehicleId: vs[i]?.id ?? null,
        costPerHour: '12.50',
        shiftStart: '07:30',
        shiftEnd: '16:30',
        trainings: [{ name: 'Condução defensiva', date: addDays(today, -400), expiry: addDays(today, 700) }],
      } as any,
      dr.id,
    );

  // transportadores e tarifas
  const CARR: Array<[string, string]> = [
    ['Transportes Rápidos, Lda', 'https://seguimento.exemplo/{tracking}'],
    ['Paletes Express', ''],
  ];
  const carrierIds: string[] = [];
  for (const [name, url] of CARR) {
    const [c] = await db.insert(carriers).values({ companyId, name, trackingUrl: url, phone: '210000000' }).onConflictDoNothing().returning();
    const [x] = c
      ? [c]
      : await db
          .select()
          .from(carriers)
          .where(and(eq(carriers.companyId, companyId), eq(carriers.name, name)));
    carrierIds.push(x.id);
  }
  const zones = await d.settings.zones(companyId);
  const zid = (code: string) => zones.find((z: any) => z.code === code)?.id ?? null;
  const T = (carrierId: string | null, name: string, basis: string, price: string, extra: Record<string, unknown> = {}) =>
    d.carriers.saveTariff(ctx, user, {
      carrierId,
      name,
      basis,
      price,
      fuelPct: carrierId ? '8' : '0',
      validFrom: addDays(today, -200),
      validTo: addDays(today, 165),
      contractRef: carrierId ? 'CT-2026' : '',
      slaPct: carrierId ? '95' : '0',
      ...extra,
    } as any);
  await T(carrierIds[0], 'Grupagem até 30 kg', 'KG', '0.45', { maxQty: '30', minCharge: '6.50', transitDays: 1 });
  await T(carrierIds[0], 'Grupagem 30-300 kg', 'KG', '0.32', { minQty: '30', maxQty: '300', transitDays: 1 });
  await T(carrierIds[0], 'Grupagem Norte', 'KG', '0.38', { zoneId: zid('NOR'), minQty: '0', maxQty: '300', minCharge: '8', transitDays: 2 });
  await T(carrierIds[0], 'Grupagem Algarve', 'KG', '0.42', { zoneId: zid('ALG'), minCharge: '9', transitDays: 2 });
  await T(carrierIds[1], 'Palete completa', 'PALETE', '38', { minCharge: '38', transitDays: 1 });
  await T(carrierIds[1], 'Palete Norte/Sul', 'PALETE', '45', { zoneId: zid('ALG'), transitDays: 2 });
  await T(null, 'Portes a clientes — Grande Lisboa', 'ENTREGA', '0', { zoneId: zid('LIS') });
  await T(null, 'Portes a clientes — resto do país', 'KG', '0.15', { minCharge: '7.50' });

  // histórico: 8 semanas de viagens concluídas
  const custs = await d.core.rows(sql`select id, name, address, postal_code, city from customers where company_id = ${companyId} and city <> '' order by code`);
  const [wh] = await d.core.rows(sql`select address, postal_code, city from companies where id = ${companyId}`);
  const origin = { address: wh?.address ?? '', postal: wh?.postal_code ?? '', city: wh?.city ?? 'Lisboa' };
  const s = await d.core.settings(companyId);
  let orderNo = (await d.core.rows(sql`select coalesce(max(number), 0)::int n from tms_orders where company_id = ${companyId}`))[0].n;
  let tripNo = (await d.core.rows(sql`select coalesce(max(number), 0)::int n from tms_trips where company_id = ${companyId}`))[0].n;
  const fleetActive = vs.slice(0, 3);
  for (let back = 56; back >= 1; back--) {
    const date = addDays(today, -back);
    if (!d.core.isWorkday(s.calendar, date)) continue;
    const nTrips = R.int(1, Math.min(2, fleetActive.length));
    for (let k = 0; k < nTrips; k++) {
      const v = fleetActive[(back + k) % fleetActive.length];
      const vi = vs.indexOf(v);
      const dr = drivers[(vi + (back % 7 === 0 ? 1 : 0)) % Math.max(1, drivers.length)];
      const zoneCities = R.pick([
        ['Lisboa', 'Cascais', 'Almada', 'Costa da Caparica', 'Setúbal'],
        ['Leiria', 'Coimbra', 'Aveiro', 'Viseu'],
        ['Porto', 'Braga', 'Guimarães'],
        ['Évora', 'Faro'],
      ]);
      const pool = custs.filter((c: any) => zoneCities.includes(c.city));
      if (!pool.length) continue;
      const stops = Array.from({ length: R.int(4, Math.min(9, pool.length + 3)) }, () => R.pick(pool));
      const start = new Date(`${date}T07:${R.int(30, 55)}:00`);
      const [trip] = await db
        .insert(tmsTrips)
        .values({
          companyId,
          number: ++tripNo,
          date,
          status: 'CONCLUIDA',
          vehicleId: v.id,
          driverId: dr?.id ?? null,
          origin: [origin.address, origin.postal, origin.city].filter(Boolean).join(', '),
          originPostalCode: origin.postal,
          originCity: origin.city,
          plannedStart: start,
          startedAt: start,
          createdBy: user.id,
        })
        .returning();
      let at = coordOf(origin.city, origin.postal);
      let clock = start.getTime();
      let km = 0;
      let w = 0;
      for (const [i, c] of stops.entries()) {
        const to = coordOf(c.city, c.postal_code);
        const leg = roadKm(at, to, s.rules.roadFactor);
        km += leg;
        clock += (leg / s.rules.avgSpeedKmh) * 3600000;
        const eta = new Date(clock);
        const delay = R.next() < 0.15 ? R.int(35, 90) : R.int(-10, 20);
        const roll = R.next();
        const status = roll < 0.04 ? 'FALHADA' : roll < 0.06 ? 'RECUSADA' : roll < 0.1 ? 'PARCIAL' : 'ENTREGUE';
        const kg = R.int(15, 260);
        w += kg;
        const pallets = kg > 150 ? 1 : 0;
        await db.insert(tmsOrders).values({
          companyId,
          number: ++orderNo,
          kind: 'ENTREGA',
          status,
          customerId: c.id,
          reference: `Hist. ${orderNo}`,
          originName: 'Armazém',
          originAddress: origin.address,
          originPostalCode: origin.postal,
          originCity: origin.city,
          destName: c.name,
          destAddress: c.address,
          destPostalCode: c.postal_code,
          destCity: c.city,
          date,
          windowStart: '08:00',
          windowEnd: R.next() < 0.3 ? '12:00' : '18:00',
          weightKg: String(kg),
          volumeM3: String((kg / 180).toFixed(3)),
          pallets,
          packages: Math.ceil(kg / 14),
          value: String((kg * R.int(9, 16)).toFixed(2)),
          price: String(kg > 100 ? 0 : 7.5),
          zoneId: (await d.core.zoneFor(companyId, c.postal_code))?.id ?? null,
          tripId: trip.id,
          seq: i + 1,
          eta,
          legKm: String(leg.toFixed(1)),
          arrivedAt: new Date(clock + delay * 60000),
          deliveredAt: status === 'ENTREGUE' || status === 'PARCIAL' ? new Date(clock + (delay + 8) * 60000) : null,
          receivedBy: status === 'ENTREGUE' || status === 'PARCIAL' ? 'Responsável de loja' : '',
          signature: status === 'ENTREGUE' || status === 'PARCIAL' ? 'data:image/png;base64,iVBORw0KGgo=' : null,
          deliveredQtyPct: status === 'PARCIAL' ? 70 : status === 'ENTREGUE' ? 100 : 0,
          incident: status === 'FALHADA' ? 'AUSENTE' : status === 'RECUSADA' ? 'RECUSA' : status === 'PARCIAL' ? 'FALTA' : R.next() < 0.02 ? 'DANO' : '',
          incidentNotes: status === 'FALHADA' ? 'Estabelecimento fechado' : status === 'RECUSADA' ? 'Cliente recusou: encomenda em duplicado' : '',
          attempts: 1,
          returnPallets: pallets && R.next() < 0.6 ? 1 : 0,
          createdBy: user.id,
        });
        clock += (s.rules.stopMinutes + Math.max(0, delay)) * 60000;
        at = to ?? at;
      }
      const back2 = roadKm(at, coordOf(origin.city, origin.postal), s.rules.roadFactor);
      km += back2;
      clock += (back2 / s.rules.avgSpeedKmh) * 3600000;
      const f = FLEET[vi] ?? FLEET[0];
      const fuelL = (km * Number(f.cons) * (0.95 + R.next() * 0.15)) / 100;
      const e = d.core.energy(s, f.fuel);
      const odo0 = f.odo - back * 120;
      await db
        .update(tmsTrips)
        .set({
          finishedAt: new Date(clock),
          plannedEnd: new Date(clock),
          plannedKm: km.toFixed(1),
          emptyKm: back2.toFixed(1),
          startOdometer: odo0,
          endOdometer: Math.round(odo0 + km),
          weightKg: String(w),
          volumeM3: (w / 180).toFixed(2),
          fuelL: fuelL.toFixed(2),
          fuelCost: (fuelL * e.price).toFixed(2),
          tolls: (km * s.costs.tollsPerKm * (km > 150 ? 2 : 0.5)).toFixed(2),
          co2Kg: (fuelL * e.co2).toFixed(2),
        })
        .where(eq(tmsTrips.id, trip.id));
      if (dr) await db.insert(tmsDriverLogs).values({ companyId, driverId: dr.id, kind: 'CONDUCAO', startAt: start, endAt: new Date(clock), tripId: trip.id });
      if (back % 6 === 0)
        await db.insert(tmsVehicleEvents).values({
          companyId,
          vehicleId: v.id,
          date,
          kind: 'ABASTECIMENTO',
          odometer: Math.round(odo0 + km),
          liters: f.fuel === 'ELETRICO' ? '0' : '55',
          amount: f.fuel === 'ELETRICO' ? '9.80' : '90.75',
          description: f.fuel === 'ELETRICO' ? 'Carregamento' : 'Gasóleo',
          tripId: trip.id,
          createdBy: user.id,
        });
    }
  }
  // manutenções e uma avaria
  if (vs[1]) {
    await db.insert(tmsVehicleEvents).values({
      companyId,
      vehicleId: vs[1].id,
      date: addDays(today, -40),
      kind: 'AVARIA',
      odometer: FLEET[1].odo - 4800,
      amount: '320',
      description: 'Embraiagem',
      createdBy: user.id,
    });
    await db.insert(tmsVehicleEvents).values({
      companyId,
      vehicleId: vs[1].id,
      date: addDays(today, -38),
      kind: 'MANUTENCAO',
      odometer: FLEET[1].odo - 4700,
      amount: '640',
      description: 'Substituição da embraiagem',
      createdBy: user.id,
    });
  }
  if (vs[0])
    await db.insert(tmsVehicleEvents).values({
      companyId,
      vehicleId: vs[0].id,
      date: addDays(today, -90),
      kind: 'INSPECAO',
      odometer: FLEET[0].odo - 9000,
      amount: '37.50',
      description: 'IPO anual',
      createdBy: user.id,
    });

  // ordens subcontratadas no histórico e uma fatura com diferença
  const far = custs.filter((c: any) => ['Faro', 'Braga', 'Guimarães', 'Viseu'].includes(c.city));
  for (let i = 0; i < Math.min(8, far.length * 2); i++) {
    const c = far[i % far.length];
    const date = addDays(today, -R.int(5, 25));
    await db.insert(tmsOrders).values({
      companyId,
      number: ++orderNo,
      kind: 'ENTREGA',
      status: 'ENTREGUE',
      customerId: c.id,
      originCity: origin.city,
      originPostalCode: origin.postal,
      destName: c.name,
      destAddress: c.address,
      destPostalCode: c.postal_code,
      destCity: c.city,
      date,
      weightKg: String(R.int(20, 120)),
      value: '850',
      carrierId: carrierIds[0],
      carrierCost: String(R.int(12, 35)),
      trackingNumber: `TR${100000 + i}`,
      deliveredAt: new Date(`${addDays(date, R.int(1, 2))}T11:00:00`),
      receivedBy: 'Cliente',
      createdBy: user.id,
    });
  }
  const inv = await d.carriers.createInvoice(ctx, user, {
    carrierId: carrierIds[0],
    reference: `FT ${today.slice(0, 4)}/318`,
    date: today,
    periodFrom: addDays(today, -30),
    periodTo: today,
    amount: '0',
  });
  await db
    .update(tmsCarrierInvoices)
    .set({ amount: String(Number(inv.expected) + 14.6), status: 'DIVERGENTE', notes: 'Inclui uma entrega não registada' })
    .where(eq(tmsCarrierInvoices.id, inv.id));

  // hoje: ordens das guias por entregar e recolhas, planeamento automático e a primeira viagem a sair
  const cand = await d.orders.candidates(companyId);
  if (cand.length) await d.orders.importDocs(ctx, user, { items: cand.map((c: any) => ({ source: c.source, id: c.id })), date: today });
  // mais umas entregas para hoje (clientes da Grande Lisboa)
  const lis = custs.filter((c: any) => ['Lisboa', 'Cascais', 'Almada', 'Costa da Caparica', 'Setúbal'].includes(c.city));
  for (const c of lis.slice(0, 6))
    await d.orders.create(ctx, user, {
      kind: 'ENTREGA',
      customerId: c.id,
      originName: 'Armazém',
      originAddress: origin.address,
      originPostalCode: origin.postal,
      originCity: origin.city,
      destName: c.name,
      destAddress: c.address,
      destPostalCode: c.postal_code,
      destCity: c.city,
      date: today,
      windowStart: '09:00',
      windowEnd: R.next() < 0.4 ? '12:00' : '17:00',
      weightKg: String(R.int(30, 180)),
      pallets: R.next() < 0.3 ? 1 : 0,
      packages: R.int(2, 12),
      value: String(R.int(200, 1500)),
      priority: R.next() < 0.2 ? 1 : 3,
    });
  await d.orders.create(ctx, user, {
    kind: 'EMBALAGENS',
    destName: lis[0]?.name ?? 'Cliente',
    destCity: lis[0]?.city ?? 'Lisboa',
    destPostalCode: lis[0]?.postal_code ?? '',
    originCity: origin.city,
    date: today,
    notes: 'Recolher 3 paletes vazias',
  });
  const plan = await d.planning.plan(ctx, user, { date: today });
  const [first] = await d.core.rows(sql`select id from tms_trips where company_id = ${companyId} and date = ${today} and status <> 'ANULADA' order by number limit 1`);
  if (first) {
    await d.planning.start(ctx, user, first.id, {});
    const stops = await d.core.rows(sql`select id, dest_city, dest_postal_code from tms_orders where trip_id = ${first.id} order by seq`);
    if (stops[0]) {
      const c = coordOf(stops[0].dest_city, stops[0].dest_postal_code);
      if (c) await d.planning.position(ctx, first.id, { lat: c[0] + 0.004, lng: c[1] + 0.003, speedKmh: 25 });
      await d.orders.pod(ctx, user, stops[0].id, { status: 'ENTREGUE', receivedBy: 'Gerente', signature: 'data:image/png;base64,iVBORw0KGgo=' });
    }
    await db.insert(tmsEvents).values({ companyId, tripId: first.id, kind: 'NOTA', notes: 'Trânsito intenso na 2.ª Circular' });
  }
  return { plan: (plan as { created?: number[] }).created?.length ?? 0 };
}
