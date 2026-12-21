import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, type CompanyContext, type Role } from '../common/auth.decorators';
import { addDays } from '../common/util';
import { productLocations, suppliers, warehouses, wmsBins, wmsZones } from '../database/schema';
import { WmsCore } from '../modules/wms/core';
import { WmsInboundService } from '../modules/wms/inbound';
import { WmsLayoutService } from '../modules/wms/layout';
import { WmsResourcesService } from '../modules/wms/resources';
import { WmsStockService } from '../modules/wms/stock';
import { WmsYardService } from '../modules/wms/yard';

export type WmsDemoDeps = {
  core: WmsCore;
  layout: WmsLayoutService;
  stock: WmsStockService;
  resources: WmsResourcesService;
  yard: WmsYardService;
  inbound: WmsInboundService;
};

/** Exemplos do WMS: zonas, posições, cais, stock arrumado por posição, lotes, operadores, equipamentos, receção e viaturas no parque */
export async function seedWms(d: WmsDemoDeps, companyId: string, user: AuthUser, today: string) {
  const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
  const db = d.core.db;
  const [wh] = await db
    .select()
    .from(warehouses)
    .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isDefault, true)));
  if (!wh) return;
  // zonas base + posições especiais (REC, EXP, QUA, DEV)
  const zones = await db.transaction((tx) => d.core.ensureWarehouse(tx, companyId, wh.id));
  const zone = (t: string) => zones.find((z) => z.type === t)!;
  await db
    .update(wmsZones)
    .set({ abc: 'A' })
    .where(eq(wmsZones.id, zone('PICKING').id));
  await d.layout.saveZone(ctx, user, { warehouseId: wh.id, code: 'FRI', name: 'Frio (brancos e espumantes)', type: 'FRIO', temperature: '6-10 °C', abc: 'B' });
  await d.layout.generate(ctx, user, {
    warehouseId: wh.id,
    zoneId: zone('PICKING').id,
    aisles: 'A-B',
    racks: 10,
    levels: 2,
    type: 'PICKING',
    capacityL: '400',
    maxWeightKg: '300',
  });
  await d.layout.generate(ctx, user, {
    warehouseId: wh.id,
    zoneId: zone('RESERVA').id,
    aisles: 'C-D',
    racks: 8,
    levels: 3,
    type: 'PALETE',
    capacityL: '1500',
    maxWeightKg: '1000',
    maxPallets: 1,
  });
  for (const [code, name, type] of [
    ['C1', 'Cais 1 — receção', 'IN'],
    ['C2', 'Cais 2 — expedição', 'OUT'],
    ['C3', 'Cais 3 — misto', 'MISTO'],
  ])
    await d.layout.saveDock(ctx, user, { warehouseId: wh.id, code, name, type });

  // posição fixa de picking para os artigos com stock (os que mais vendem primeiro)
  const prods = await d.core.rows<{ id: string; code: string; q: number; sold: number }>(sql`
    select p.id, p.code, s.quantity::float q,
      coalesce((select -sum(m.quantity)::float from stock_movements m where m.product_id = p.id and m.quantity < 0 and m.date >= ${addDays(today, -90)}), 0) sold
    from products p join stock_levels s on s.product_id = p.id and s.warehouse_id = ${wh.id}
    where p.company_id = ${companyId} and p.track_stock and s.quantity > 0
    order by sold desc, p.code limit 40`);
  const pickBins = await db
    .select()
    .from(wmsBins)
    .where(and(eq(wmsBins.warehouseId, wh.id), eq(wmsBins.zoneId, zone('PICKING').id)))
    .orderBy(wmsBins.pickSeq);
  const n = Math.min(prods.length, pickBins.length);
  for (let i = 0; i < n; i++) {
    const b = pickBins[i];
    await db
      .insert(productLocations)
      .values({ companyId, productId: prods[i].id, warehouseId: wh.id, aisle: b.aisle, rack: b.rack, level: b.level })
      .onConflictDoUpdate({ target: [productLocations.productId, productLocations.warehouseId], set: { aisle: b.aisle, rack: b.rack, level: b.level } });
    const max = Math.max(12, Math.ceil((prods[i].sold / 90) * 14));
    await db
      .update(wmsBins)
      .set({ fixedProductId: prods[i].id, minQty: String(Math.ceil(max * 0.3)), maxQty: String(max) })
      .where(eq(wmsBins.id, b.id));
  }
  // coloca o stock existente nas posições
  await d.core.sync(companyId);
  // o excedente acima do máximo do picking vai para a reserva (paletes)
  const reserve = await db
    .select()
    .from(wmsBins)
    .where(and(eq(wmsBins.warehouseId, wh.id), eq(wmsBins.zoneId, zone('RESERVA').id)))
    .orderBy(wmsBins.pickSeq);
  let r = 0;
  for (let i = 0; i < n && r < reserve.length; i++) {
    const max = Math.max(12, Math.ceil((prods[i].sold / 90) * 14));
    const extra = Math.floor(prods[i].q - max);
    if (extra >= 12)
      await d.core.move(companyId, user, {
        fromBinId: pickBins[i].id,
        toBinId: reserve[r++].id,
        productId: prods[i].id,
        quantity: extra,
        kind: 'ARRUMACAO',
        reference: 'Arrumação inicial',
      });
  }

  // lotes e colheitas (um em quarentena e um perto da validade)
  for (const [i, p] of prods.slice(0, 6).entries()) {
    const year = Number(today.slice(0, 4)) - 2 - (i % 3);
    await d.stock.saveLot(ctx, user, {
      productId: p.id,
      code: `L${year}${String(i + 1).padStart(2, '0')}`,
      harvest: String(year),
      productionDate: `${year + 1}-03-15`,
      expiryDate: i === 4 ? addDays(today, 40) : `${year + 6}-12-31`,
      status: i === 5 ? 'QUARENTENA' : 'LIBERADO',
      notes: i === 5 ? 'A aguardar análise de rolha' : '',
    });
  }

  // operadores (do departamento de logística) e mais dois de reforço
  await d.resources.importEmployees(ctx, user);
  const ops = await d.resources.operators(companyId);
  const roles = ['CHEFE_EQUIPA', 'EMPILHADOR', 'OPERADOR', 'CONFERENTE'];
  for (const [i, o] of ops.entries())
    await d.resources.saveOperator(
      ctx,
      user,
      { code: o.code, name: o.name, employeeId: o.employeeId, role: roles[i % 4], shift: i % 3 === 2 ? 'TARDE' : 'MANHA', warehouseId: wh.id, costPerHour: '11.50' },
      o.id,
    );
  for (const [i, name] of ['Operador temporário 1', 'Operador temporário 2'].entries())
    await d.resources.saveOperator(ctx, user, { code: `TMP${i + 1}`, name, role: 'OPERADOR', shift: i ? 'TARDE' : 'MANHA', warehouseId: wh.id, costPerHour: '9.80' });

  // equipamentos (um com manutenção em atraso)
  const eq1: Array<[string, string, string, number, number]> = [
    ['EMP01', 'Empilhador elétrico 1,6 t', 'EMPILHADOR', 90, 70],
    ['EMP02', 'Empilhador retrátil', 'EMPILHADOR', 90, 120],
    ['PP01', 'Porta-paletes manual', 'PORTA_PALETES', 180, 30],
    ['TRM01', 'Terminal de leitura 1', 'TERMINAL', 365, 100],
    ['BAL01', 'Balança de plataforma', 'BALANCA', 365, 200],
  ];
  for (const [code, name, type, every, ago] of eq1)
    await d.resources.saveEquipment(ctx, user, {
      code,
      name,
      type,
      warehouseId: wh.id,
      maintenanceEveryDays: every,
      lastMaintenance: addDays(today, -ago),
      hours: type === 'EMPILHADOR' ? '1840' : '0',
    });

  // receção prevista com ASN para amanhã e viatura agendada
  const [sup] = await db.select().from(suppliers).where(eq(suppliers.companyId, companyId)).limit(1);
  if (sup && prods.length >= 3) {
    const rc = await d.inbound.create(ctx, user, {
      warehouseId: wh.id,
      supplierId: sup.id,
      asnRef: `ASN-${today.replace(/-/g, '')}-01`,
      carrier: 'Transportes do Norte',
      plate: '12-AB-34',
      expectedDate: addDays(today, 1),
      pallets: 2,
      lines: prods.slice(0, 3).map((p, i) => ({ productId: p.id, expectedQty: String(24 * (i + 1)) })),
    });
    const docks = await d.layout.docks(companyId);
    const dock = docks.find((x: any) => x.code === 'C1');
    await d.inbound.schedule(ctx, user, rc.id, { scheduledAt: `${addDays(today, 1)}T09:00:00`, dockId: dock?.id, durationMin: 60 });
    const v = await d.yard.create(ctx, user, {
      warehouseId: wh.id,
      kind: 'CARGA',
      plate: '45-CD-67',
      carrier: 'Frota própria',
      driver: 'Motorista de serviço',
      scheduledAt: `${today}T08:30:00`,
      durationMin: 45,
    });
    await d.yard.step(ctx, user, v.id, 'gate-in');
  }
}
