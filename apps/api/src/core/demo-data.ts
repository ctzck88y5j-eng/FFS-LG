import { simulatedCode } from '../modules/sales/at/at-series-soap';
import { addMonths } from '../modules/finance/calc';
import { AnalysisService } from '../modules/finance/analysis';
import { AssetsService } from '../modules/finance/assets';
import { OperationsService } from '../modules/finance/operations';
import { PlanningService } from '../modules/finance/planning';
import { ensureSalesEmployees } from '../modules/hr/sales-staff';
import { TreasuryService } from '../modules/treasury/treasury.service';
import { ProcurementService } from '../modules/purchases/procurement';
import { CommercialService } from '../modules/sales/commercial';
import { PurchasesService } from '../modules/purchases/purchases.service';
import { WmsCore } from '../modules/wms/core';
import { WmsInboundService } from '../modules/wms/inbound';
import { WmsLayoutService } from '../modules/wms/layout';
import { WmsResourcesService } from '../modules/wms/resources';
import { WmsStockService } from '../modules/wms/stock';
import { WmsYardService } from '../modules/wms/yard';
import { seedWms } from './demo-wms';
import { seedTms } from './demo-tms';
import { seedPeople } from './demo-people';
import { seedExecutive } from './demo-exec';
import { ExecRecordsService } from '../modules/executive/records';
import { HrService } from '../modules/hr/hr.service';
import { PeopleCore } from '../modules/people/core';
import { PeopleCrudService } from '../modules/people/crud';
import { PeopleWorkflowService } from '../modules/people/workflows';
import { TmsCarriersService } from '../modules/tms/carriers';
import { TmsCore } from '../modules/tms/core';
import { TmsFleetService } from '../modules/tms/fleet';
import { TmsOrdersService } from '../modules/tms/orders';
import { TmsPlanningService } from '../modules/tms/planning';
import { TmsSettingsService } from '../modules/tms/settings';
import { randomUUID } from 'node:crypto';
import { Controller, Injectable, Post } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, type Role, CurrentUser, Roles } from '../common/auth.decorators';
import { bad } from '../common/errors';
import { addDays, todayIso } from '../common/util';
import { type Database, InjectDb, type Tx } from '../database/database.module';
import {
  brands,
  companies,
  customers,
  documentLines,
  documents,
  customerSites,
  documentSeries,
  employees,
  commissionPlans,
  leads,
  partners,
  payrollRuns,
  payslips,
  productFamilies,
  products,
  proposals,
  purchaseDocuments,
  purchaseLines,
  receiptLines,
  receipts,
  supplierPaymentLines,
  supplierPayments,
  salespeople,
  stockMovements,
  suppliers,
  treasuryAccounts,
  treasuryMovements,
  vehicles,
  visits,
  warehouses,
} from '../database/schema';

/**
 * Histórico de demonstração (2 anos) para a empresa de testes: clientes, artigos, famílias, vendas com sazonalidade,
 * crescimento e clientes perdidos, compras, movimentos de stock, tesouraria, salários, prospetos, visitas e propostas.
 * Serve para ver as análises com dados realistas. Os documentos ficam na série "HIST" e não têm valor fiscal.
 */

/** Gerador pseudo-aleatório determinístico (mulberry32) */
function rng(seed: number) {
  let a = seed;
  const r = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    r,
    int: (min: number, max: number) => min + Math.floor(r() * (max - min + 1)),
    pick: <T>(arr: T[]) => arr[Math.floor(r() * arr.length)],
    chance: (p: number) => r() < p,
  };
}

/** NIF sintético com dígito de controlo válido (prefixo 5 = pessoa coletiva) */
function nif(n: number) {
  const base = `5${String(10000000 + n).slice(1)}`;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(base[i]) * (9 - i);
  const c = 11 - (sum % 11);
  return base + (c >= 10 ? 0 : c);
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const f2 = (n: number) => r2(n).toFixed(2);
const f4 = (n: number) => n.toFixed(4);
const f6 = (n: number) => n.toFixed(6);
const ym = (d: string) => d.slice(0, 7);
const monthStart = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}-01`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

const CITIES = ['Lisboa', 'Porto', 'Braga', 'Coimbra', 'Faro', 'Setúbal', 'Aveiro', 'Leiria', 'Évora', 'Viseu', 'Cascais', 'Guimarães'];
const postalFor = (R: { int: (a: number, b: number) => number }, city: string) => {
  const [a, b] = CITY_CP[city] ?? [1000, 8900];
  return `${R.int(a, b)}-${String(R.int(1, 999)).padStart(3, '0')}`;
};
/** Códigos postais (CP4) de cada cidade, para as moradas de demonstração serem coerentes (mapas de entregas) */
const CITY_CP: Record<string, [number, number]> = {
  Lisboa: [1000, 1990],
  Porto: [4000, 4369],
  Braga: [4700, 4719],
  Coimbra: [3000, 3049],
  Faro: [8000, 8009],
  Setúbal: [2900, 2914],
  Aveiro: [3800, 3814],
  Leiria: [2400, 2419],
  Évora: [7000, 7009],
  Viseu: [3500, 3514],
  Cascais: [2750, 2789],
  Guimarães: [4800, 4839],
};
const SEGMENTS = ['Restauração', 'Hotelaria', 'Garrafeira', 'Supermercado', 'Bar'];
const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'];
const NAMES_A = ['Restaurante', 'Taberna', 'Hotel', 'Garrafeira', 'Mercearia', 'Bar', 'Café', 'Pastelaria', 'Supermercado', 'Adega', 'Cervejaria', 'Marisqueira'];
const NAMES_B = [
  'do Largo',
  'Central',
  'da Ribeira',
  'Bela Vista',
  'do Mar',
  'Atlântico',
  'da Sé',
  'Avenida',
  'do Castelo',
  'Jardim',
  'Estrela',
  'da Praça',
  'Moinho',
  'do Rio',
  'Primavera',
  'Oliveira',
];
const SEASON = [0.8, 0.85, 0.95, 1.0, 1.05, 1.15, 1.3, 1.25, 1.0, 1.0, 1.1, 1.55];

type Fam = { key: string; name: string; parent?: string };
const FAMILIES: Fam[] = [
  { key: 'vinhos', name: 'Vinhos' },
  { key: 'tintos', name: 'Tintos', parent: 'vinhos' },
  { key: 'brancos', name: 'Brancos', parent: 'vinhos' },
  { key: 'roses', name: 'Rosés', parent: 'vinhos' },
  { key: 'espumantes', name: 'Espumantes', parent: 'vinhos' },
  { key: 'espirituosas', name: 'Espirituosas' },
  { key: 'gin', name: 'Gin', parent: 'espirituosas' },
  { key: 'whisky', name: 'Whisky', parent: 'espirituosas' },
  { key: 'aguardentes', name: 'Aguardentes', parent: 'espirituosas' },
  { key: 'cervejas', name: 'Cervejas' },
  { key: 'aguas', name: 'Águas e refrigerantes' },
  { key: 'cafetaria', name: 'Cafetaria' },
];

type Cat = {
  code: string;
  desc: string;
  fam: string;
  brand: string;
  price: number;
  cost: number;
  unit: string;
  vat: 'NOR' | 'RED' | 'INT';
  season?: 'summer' | 'xmas';
  weight: number;
};
const CATALOG: Cat[] = [
  { code: 'VT101', desc: 'Tinto Douro Colheita 75cl', fam: 'tintos', brand: 'QVALE', price: 5.9, cost: 3.6, unit: 'GFA', vat: 'NOR', weight: 9 },
  { code: 'VT102', desc: 'Tinto Alentejo Reserva 75cl', fam: 'tintos', brand: 'HSUL', price: 9.5, cost: 5.8, unit: 'GFA', vat: 'NOR', weight: 7, season: 'xmas' },
  { code: 'VT103', desc: 'Tinto Dão Touriga Nacional 75cl', fam: 'tintos', brand: 'ASERRA', price: 12.8, cost: 7.9, unit: 'GFA', vat: 'NOR', weight: 4, season: 'xmas' },
  { code: 'VT104', desc: 'Tinto Douro Grande Reserva 75cl', fam: 'tintos', brand: 'QVALE', price: 24.5, cost: 14.2, unit: 'GFA', vat: 'NOR', weight: 2, season: 'xmas' },
  { code: 'VT105', desc: 'Tinto Regional Lisboa 75cl', fam: 'tintos', brand: 'MALTO', price: 3.9, cost: 2.5, unit: 'GFA', vat: 'NOR', weight: 10 },
  { code: 'VB201', desc: 'Branco Vinho Verde 75cl', fam: 'brancos', brand: 'MALTO', price: 4.2, cost: 2.6, unit: 'GFA', vat: 'NOR', weight: 9, season: 'summer' },
  { code: 'VB202', desc: 'Branco Alvarinho 75cl', fam: 'brancos', brand: 'ASERRA', price: 10.9, cost: 6.4, unit: 'GFA', vat: 'NOR', weight: 5, season: 'summer' },
  { code: 'VB203', desc: 'Branco Arinto Bucelas 75cl', fam: 'brancos', brand: 'HSUL', price: 7.4, cost: 4.5, unit: 'GFA', vat: 'NOR', weight: 4, season: 'summer' },
  { code: 'VR301', desc: 'Rosé Douro 75cl', fam: 'roses', brand: 'QVALE', price: 6.2, cost: 3.7, unit: 'GFA', vat: 'NOR', weight: 4, season: 'summer' },
  { code: 'VE401', desc: 'Espumante Bairrada Bruto 75cl', fam: 'espumantes', brand: 'ASERRA', price: 8.9, cost: 5.1, unit: 'GFA', vat: 'NOR', weight: 4, season: 'xmas' },
  { code: 'VE402', desc: 'Espumante Rosé Reserva 75cl', fam: 'espumantes', brand: 'ASERRA', price: 13.5, cost: 7.8, unit: 'GFA', vat: 'NOR', weight: 2, season: 'xmas' },
  { code: 'EG501', desc: 'Gin Atlântico 70cl', fam: 'gin', brand: 'DNORTE', price: 22.9, cost: 13.1, unit: 'GFA', vat: 'NOR', weight: 4, season: 'summer' },
  { code: 'EG502', desc: 'Gin Citrus Premium 70cl', fam: 'gin', brand: 'DNORTE', price: 29.5, cost: 17.4, unit: 'GFA', vat: 'NOR', weight: 2, season: 'summer' },
  { code: 'EW601', desc: 'Whisky Blended 12 anos 70cl', fam: 'whisky', brand: 'DNORTE', price: 27.9, cost: 18.2, unit: 'GFA', vat: 'NOR', weight: 2, season: 'xmas' },
  { code: 'EA701', desc: 'Aguardente Velha 70cl', fam: 'aguardentes', brand: 'DNORTE', price: 18.5, cost: 10.9, unit: 'GFA', vat: 'NOR', weight: 2, season: 'xmas' },
  { code: 'EA702', desc: 'Licor Beirão 70cl', fam: 'aguardentes', brand: 'DNORTE', price: 12.9, cost: 8.6, unit: 'GFA', vat: 'NOR', weight: 3 },
  { code: 'CV801', desc: 'Cerveja Lager 33cl (pack 24)', fam: 'cervejas', brand: 'LUSA', price: 21.6, cost: 15.1, unit: 'PK', vat: 'NOR', weight: 8, season: 'summer' },
  { code: 'CV802', desc: 'Cerveja Artesanal IPA 33cl (pack 12)', fam: 'cervejas', brand: 'LUSA', price: 26.4, cost: 16.8, unit: 'PK', vat: 'NOR', weight: 3, season: 'summer' },
  { code: 'CV803', desc: 'Cerveja Barril 30L', fam: 'cervejas', brand: 'LUSA', price: 89.0, cost: 61.0, unit: 'UN', vat: 'NOR', weight: 3, season: 'summer' },
  { code: 'AG901', desc: 'Água Mineral 1,5L (pack 6)', fam: 'aguas', brand: 'FVIVA', price: 2.9, cost: 1.7, unit: 'PK', vat: 'RED', weight: 10, season: 'summer' },
  { code: 'AG902', desc: 'Água com Gás 25cl (pack 24)', fam: 'aguas', brand: 'FVIVA', price: 11.5, cost: 7.2, unit: 'PK', vat: 'NOR', weight: 6, season: 'summer' },
  { code: 'AG903', desc: 'Refrigerante Laranja 33cl (pack 24)', fam: 'aguas', brand: 'FVIVA', price: 14.4, cost: 9.6, unit: 'PK', vat: 'NOR', weight: 6, season: 'summer' },
  { code: 'AG904', desc: 'Sumo Natural 1L', fam: 'aguas', brand: 'FVIVA', price: 2.4, cost: 1.5, unit: 'UN', vat: 'NOR', weight: 4 },
  { code: 'CF951', desc: 'Café em Grão Lote Bar 1kg', fam: 'cafetaria', brand: 'BRAVO', price: 16.9, cost: 9.8, unit: 'KG', vat: 'NOR', weight: 6 },
  { code: 'CF952', desc: 'Café Moído Descafeinado 250g', fam: 'cafetaria', brand: 'BRAVO', price: 4.6, cost: 2.7, unit: 'UN', vat: 'NOR', weight: 3 },
  { code: 'CF953', desc: 'Açúcar em Pacotes (caixa 1000)', fam: 'cafetaria', brand: 'BRAVO', price: 18.0, cost: 12.5, unit: 'CX', vat: 'RED', weight: 3 },
];
/** Peso bruto por unidade de venda (kg) */
const KG: Record<string, number> = {
  VT101: 1.3,
  VT102: 1.35,
  VT103: 1.4,
  VT104: 1.5,
  VT105: 1.3,
  VB201: 1.25,
  VB202: 1.3,
  VB203: 1.3,
  VR301: 1.3,
  VE401: 1.6,
  VE402: 1.6,
  EG501: 1.25,
  EG502: 1.3,
  EW601: 1.3,
  EA701: 1.3,
  EA702: 1.2,
  CV801: 8.9,
  CV802: 4.6,
  CV803: 40,
  AG901: 9.3,
  AG902: 8.1,
  AG903: 9.0,
  AG904: 1.1,
  CF951: 1.05,
  CF952: 0.27,
  CF953: 7.5,
};
const SITE_ZONES = ['Baixa', 'Centro', 'Marina', 'Avenida', 'Estação', 'Shopping', 'Praia', 'Aeroporto', 'Ribeira', 'Parque'];

const BRANDS: Record<string, string> = {
  QVALE: 'Quinta do Vale',
  HSUL: 'Herdade do Sul',
  ASERRA: 'Adega da Serra',
  MALTO: 'Monte Alto',
  DNORTE: 'Destilaria do Norte',
  LUSA: 'Cervejeira Lusa',
  FVIVA: 'Fonte Viva',
  BRAVO: 'Café Bravo',
};
/** Fornecedor de cada marca */
const SUPPLIERS: Array<{ code: string; name: string; brands: string[]; terms: number; lead: number; city: string }> = [
  { code: 'F101', name: 'Vinhos do Norte, S.A.', brands: ['QVALE', 'MALTO'], terms: 60, lead: 5, city: 'Porto' },
  { code: 'F102', name: 'Sul Vinhos, Lda', brands: ['HSUL', 'ASERRA'], terms: 30, lead: 7, city: 'Évora' },
  { code: 'F103', name: 'Bebidas Ibéricas, S.A.', brands: ['DNORTE', 'LUSA'], terms: 45, lead: 10, city: 'Lisboa' },
  { code: 'F104', name: 'Fonte Viva Distribuição, Lda', brands: ['FVIVA'], terms: 30, lead: 3, city: 'Leiria' },
  { code: 'F105', name: 'Torrefação Bravo, Lda', brands: ['BRAVO'], terms: 30, lead: 4, city: 'Coimbra' },
];
/** Peso de cada família por segmento de cliente */
const MIX: Record<string, Record<string, number>> = {
  Restauração: { tintos: 3, brancos: 2.5, roses: 1, espumantes: 0.6, gin: 0.8, whisky: 0.3, aguardentes: 0.8, cervejas: 2, aguas: 3, cafetaria: 2.5 },
  Hotelaria: { tintos: 2.5, brancos: 2.5, roses: 1.2, espumantes: 1.5, gin: 1.5, whisky: 1, aguardentes: 0.6, cervejas: 2, aguas: 3, cafetaria: 2 },
  Garrafeira: { tintos: 4, brancos: 3, roses: 1, espumantes: 2, gin: 2, whisky: 2, aguardentes: 1.5, cervejas: 0.6, aguas: 0.2, cafetaria: 0.1 },
  Supermercado: { tintos: 3, brancos: 3, roses: 1, espumantes: 1, gin: 0.8, whisky: 0.6, aguardentes: 0.6, cervejas: 3, aguas: 4, cafetaria: 1.2 },
  Bar: { tintos: 0.6, brancos: 0.8, roses: 0.4, espumantes: 0.4, gin: 3, whisky: 2, aguardentes: 1.2, cervejas: 4, aguas: 2.5, cafetaria: 2 },
};

@Injectable()
export class DemoDataService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ops: OperationsService,
    private readonly assets: AssetsService,
    private readonly planning: PlanningService,
    private readonly analysis: AnalysisService,
    private readonly treasury: TreasuryService,
    private readonly purchases: PurchasesService,
    private readonly procurement: ProcurementService,
    private readonly commercial: CommercialService,
    private readonly wmsCore: WmsCore,
    private readonly wmsLayout: WmsLayoutService,
    private readonly wmsStock: WmsStockService,
    private readonly wmsResources: WmsResourcesService,
    private readonly wmsYard: WmsYardService,
    private readonly wmsInbound: WmsInboundService,
    private readonly peopleCore: PeopleCore,
    private readonly peopleCrud: PeopleCrudService,
    private readonly peopleWf: PeopleWorkflowService,
    private readonly hrSvc: HrService,
    private readonly execRecords: ExecRecordsService,
    private readonly tmsCore: TmsCore,
    private readonly tmsOrders: TmsOrdersService,
    private readonly tmsPlanning: TmsPlanningService,
    private readonly tmsFleet: TmsFleetService,
    private readonly tmsCarriers: TmsCarriersService,
    private readonly tmsSettings: TmsSettingsService,
  ) {}

  /** Exemplos das Vendas: canais, grupos e tabelas de preços, campanha, contratos e rappel, territórios, oportunidades, devoluções e reclamações */
  private async seedSales(companyId: string, user: AuthUser, end: string) {
    const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
    const cs = await this.db
      .select({ id: customers.id, segment: customers.segment, city: customers.city, salespersonId: customers.salespersonId })
      .from(customers)
      .where(and(eq(customers.companyId, companyId), eq(customers.active, true)));
    const CH: Record<string, string> = { Restauração: 'HORECA', Hotelaria: 'HORECA', Bar: 'HORECA', Garrafeira: 'RETALHO', Supermercado: 'DISTRIBUICAO' };
    for (const [seg, ch] of Object.entries(CH))
      await this.db
        .update(customers)
        .set({ channel: ch })
        .where(and(eq(customers.companyId, companyId), eq(customers.segment, seg)));
    const prods = await this.db
      .select({ id: products.id, code: products.code, price: products.price, familyId: products.familyId, brandId: products.brandId })
      .from(products)
      .where(and(eq(products.companyId, companyId), eq(products.active, true)))
      .orderBy(products.code);
    const y = end.slice(0, 4);
    // tabelas de preços e grupos
    const horeca = await this.commercial.savePriceList(ctx, user, null, { code: 'HOR', name: 'Horeca', adjustPct: '-3', active: true });
    const dist = await this.commercial.savePriceList(ctx, user, null, { code: 'DIST', name: 'Distribuição', adjustPct: '-8', active: true });
    for (const p of prods.slice(0, 6)) await this.commercial.saveListItem(ctx, user, horeca.id, { productId: p.id, price: (Number(p.price) * 0.95).toFixed(4) });
    for (const p of prods.slice(0, 4)) await this.commercial.saveListItem(ctx, user, dist.id, { productId: p.id, price: (Number(p.price) * 0.88).toFixed(4), minQty: '0' });
    const gHor = await this.commercial.saveGroup(ctx, user, null, { code: 'HORECA', name: 'Horeca', priceListId: horeca.id, discountPct: '0' });
    const gDist = await this.commercial.saveGroup(ctx, user, null, { code: 'GRANDES', name: 'Grandes contas', priceListId: dist.id, discountPct: '2', paymentTermsDays: 60 });
    const by = (segs: string[]) => cs.filter((c) => segs.includes(String(c.segment))).map((c) => c.id);
    await this.commercial.assign(ctx, user, 'groupId', gHor.id, by(['Restauração', 'Hotelaria', 'Bar']));
    await this.commercial.assign(ctx, user, 'groupId', gDist.id, by(['Supermercado']));
    // campanha em curso e outra agendada
    const fam = prods.find((p) => p.familyId)?.familyId;
    const brand = prods.find((p) => p.brandId)?.brandId;
    if (fam)
      await this.commercial.savePromotion(ctx, user, null, {
        name: 'Campanha de inverno',
        kind: 'PERCENT',
        startDate: addDays(end, -20),
        endDate: addDays(end, 25),
        familyIds: [fam],
        discountPct: '8',
        budget: '1500',
      });
    if (brand)
      await this.commercial.savePromotion(ctx, user, null, {
        name: 'Leve 6 pague 5',
        kind: 'OFFER',
        startDate: addDays(end, 10),
        endDate: addDays(end, 40),
        brandIds: [brand],
        buyQty: '5',
        freeQty: '1',
        groupIds: [gHor.id],
      });
    // contratos e rappel nos maiores clientes
    const top = await this.db.execute(sql`select d.customer_id id from documents d where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR')
      and d.date >= ${`${y}-01-01`} group by 1 order by sum(d.net_total) desc limit 4`);
    const tops = (top.rows as Array<{ id: string }>).map((r) => r.id);
    if (tops[0])
      await this.commercial.saveContract(ctx, user, null, {
        customerId: tops[0],
        kind: 'RAPPEL',
        title: `Rappel anual ${y}`,
        reference: `RAPC-${y}-01`,
        startDate: `${y}-01-01`,
        endDate: `${y}-12-31`,
        rappelTiers: [
          { from: '40000', pct: '1' },
          { from: '75000', pct: '2' },
          { from: '120000', pct: '3' },
        ],
      });
    if (tops[1])
      await this.commercial.saveContract(ctx, user, null, {
        customerId: tops[1],
        kind: 'AGREEMENT',
        title: 'Acordo de fornecimento',
        startDate: `${y}-01-01`,
        endDate: addDays(end, 20),
        discountPct: '4',
        paymentTermsDays: 45,
        minValue: '20000',
      });
    if (tops[2])
      await this.commercial.saveContract(ctx, user, null, {
        customerId: tops[2],
        kind: 'CONTRACT',
        title: 'Contrato de exclusividade',
        startDate: addDays(end, -200),
        endDate: addDays(end, 165),
        discountPct: '3',
        autoRenew: true,
      });
    // territórios
    const sps = await this.db
      .select({ id: salespeople.id })
      .from(salespeople)
      .where(and(eq(salespeople.companyId, companyId), eq(salespeople.active, true)));
    const tLx = await this.commercial.saveTerritory(ctx, user, null, {
      code: 'LX',
      name: 'Grande Lisboa',
      salespersonId: sps[0]?.id,
      cities: ['Lisboa', 'Oeiras', 'Cascais', 'Sintra', 'Almada'],
      postalPrefixes: ['1', '26', '27'],
    });
    const tN = await this.commercial.saveTerritory(ctx, user, null, {
      code: 'NORTE',
      name: 'Norte',
      salespersonId: sps[1]?.id ?? sps[0]?.id,
      cities: ['Porto', 'Braga', 'Gaia', 'Matosinhos'],
      postalPrefixes: ['4'],
    });
    await this.commercial.saveTerritory(ctx, user, null, { code: 'CENTRO', name: 'Centro e Sul', cities: ['Coimbra', 'Leiria', 'Évora', 'Faro'], postalPrefixes: ['3', '7', '8'] });
    await this.commercial.applyTerritory(ctx, user, tLx.id, false);
    await this.commercial.applyTerritory(ctx, user, tN.id, false);
    // oportunidades em várias fases
    const lds = await this.db.select({ id: leads.id }).from(leads).where(eq(leads.companyId, companyId)).limit(4);
    const opp = [
      ['Novo restaurante — carta de vinhos', 'QUALIFY', '4500', 40],
      ['Hotel — renovação do bar', 'PROPOSAL', '12000', 20],
      ['Cadeia de garrafeiras — gama própria', 'NEGOTIATION', '28000', 15],
      ['Supermercado — espaço de vinhos', 'PROPOSAL', '9000', -5],
      ['Evento de fim de ano', 'WON', '3200', -10],
      ['Catering de casamentos', 'LOST', '6000', -30],
    ] as const;
    for (const [i, [title, stage, value, days]] of opp.entries()) {
      const lead = i % 2 === 0 ? lds[i / 2] : undefined;
      await this.commercial.saveOpportunity(ctx, user, null, {
        title,
        stage,
        value,
        expectedClose: addDays(end, days),
        leadId: lead?.id,
        customerId: lead ? undefined : (tops[(i + 1) % Math.max(1, tops.length)] ?? cs[i]?.id),
        salespersonId: sps[i % Math.max(1, sps.length)]?.id,
        source: i % 2 ? 'Cliente atual' : 'Visita',
        lostReason: stage === 'LOST' ? 'Preço' : undefined,
      });
    }
    // devoluções, reclamações e não conformidades
    const fts = await this.db.execute(sql`select d.id, d.customer_id, l.product_id, l.net_amount from documents d join document_lines l on l.document_id = d.id
      where d.company_id = ${companyId} and d.status <> 'A' and d.document_type = 'FT' and l.product_id is not null order by d.date desc limit 6`);
    const rows = fts.rows as Array<{ id: string; customer_id: string; product_id: string; net_amount: string }>;
    const issues = [
      ['RET', 'Produto danificado', 'Duas garrafas partidas na entrega'],
      ['RET', 'Artigo trocado', 'Entregue colheita diferente da encomendada'],
      ['CLAIM', 'Atraso na entrega', 'A entrega chegou um dia depois do combinado'],
      ['CLAIM', 'Preço ou desconto errado', 'Fatura sem o desconto do acordo'],
      ['NC', 'Qualidade', 'Rolhas com defeito num lote'],
    ] as const;
    for (const [i, [kind, reason, description]] of issues.entries()) {
      const r = rows[i];
      if (!r) break;
      await this.commercial.createIssue(ctx, user, {
        kind,
        date: addDays(end, -i * 3),
        customerId: r.customer_id,
        documentId: r.id,
        productId: r.product_id,
        reason,
        description,
        quantity: kind === 'RET' ? '2' : '0',
        value: (Math.min(Number(r.net_amount), 120) || 30).toFixed(2),
      });
    }
    // pedido de aumento de crédito
    if (tops[3])
      await this.commercial.requestApproval(ctx, user, {
        kind: 'CREDIT',
        customerId: tops[3],
        requested: '15000',
        reference: '10000',
        reason: 'Cliente com crescimento e pagamentos em dia',
      });
  }

  /** Exemplos das Compras: condições, catálogo, contratos e rappel, avaliações, cotação, encomendas por aprovar e em trânsito, receção com diferenças, devolução, fatura-recibo e nota de débito */
  private async seedPurchasing(companyId: string, user: AuthUser, end: string) {
    const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
    const sups = await this.db.select().from(suppliers).where(eq(suppliers.companyId, companyId));
    const byCode = (c: string) => sups.find((s) => s.code === c);
    const prods = await this.db
      .select({ id: products.id, code: products.code, brand: brands.code, lastCost: products.lastCost })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(and(eq(products.companyId, companyId), eq(products.active, true)));
    const of = (code: string) =>
      prods.filter((p) => p.brand && SUPPLIERS.find((s) => s.code === code)!.brands.includes(p.brand) && Number(p.lastCost) > 0).sort((a, b) => a.code.localeCompare(b.code));
    const cost = (p: { lastCost: string | null }, f = 1) => (Number(p.lastCost) * f).toFixed(4);
    const conds: Record<string, Record<string, string | number>> = {
      F101: {
        discountPct: '3',
        promptPaymentPct: '2',
        promptPaymentDays: 10,
        minOrderValue: '500',
        freeShippingFrom: '750',
        shippingCost: '25',
        deliveryDays: 'Terças e quintas',
        incoterm: 'Entregue no armazém',
      },
      F102: { discountPct: '2', minOrderValue: '300', freeShippingFrom: '600', shippingCost: '18', deliveryDays: 'Segundas' },
      F103: { promptPaymentPct: '1.5', promptPaymentDays: 15, minOrderValue: '1000', freeShippingFrom: '1000', shippingCost: '35' },
      F104: { minOrderValue: '150', freeShippingFrom: '250', shippingCost: '12', deliveryDays: 'Diária' },
      F105: { discountPct: '5', promptPaymentPct: '3', promptPaymentDays: 8, minOrderValue: '200', shippingCost: '10' },
    };
    for (const [code, c] of Object.entries(conds)) {
      const s = byCode(code);
      if (s) await this.procurement.saveConditions(ctx, user, s.id, { conditions: { ...c, notes: '' } as any });
    }
    // catálogo: tabela com desconto, mínimos e validade nos dois primeiros artigos de cada fornecedor
    for (const s of SUPPLIERS) {
      const sup = byCode(s.code);
      if (!sup) continue;
      for (const [i, p] of of(s.code).slice(0, 2).entries())
        await this.procurement.saveCatalog(ctx, user, {
          supplierId: sup.id,
          productId: p.id,
          supplierCode: `${s.code}-${p.code}`,
          listPrice: cost(p, 1.04),
          discountPct: i ? '0' : '4',
          minQty: i ? '12' : '6',
          packQty: '6',
          leadTimeDays: s.lead,
          validFrom: `${end.slice(0, 4)}-01-01`,
          validTo: `${end.slice(0, 4)}-12-31`,
          preferred: true,
        });
    }
    const y = end.slice(0, 4);
    const contract = (code: string, d: Record<string, unknown>) => {
      const s = byCode(code);
      return s ? this.procurement.saveContract(ctx, user, { supplierId: s.id, startDate: `${y}-01-01`, endDate: `${y}-12-31`, ...d } as any) : null;
    };
    await contract('F101', {
      kind: 'RAPPEL',
      title: 'Rappel anual de vinhos',
      reference: `RAP-${y}-01`,
      rappelTiers: [
        { from: '25000', pct: '1' },
        { from: '60000', pct: '2' },
        { from: '120000', pct: '3' },
      ],
    });
    await contract('F103', {
      kind: 'AGREEMENT',
      title: 'Acordo de bebidas espirituosas',
      discountPct: '3',
      paymentTermsDays: 60,
      minValue: '150000',
      rappelTiers: [{ from: '100000', pct: '1.5' }],
    });
    await contract('F105', {
      kind: 'CONTRACT',
      title: 'Fornecimento de café',
      reference: 'CT-CAFE',
      startDate: addDays(end, -345),
      endDate: addDays(end, 20),
      discountPct: '5',
      paymentTermsDays: 30,
      minValue: '8000',
    });
    for (const [code, q, sv, pr] of [
      ['F101', 5, 4, 3],
      ['F102', 4, 4, 4],
      ['F103', 3, 3, 4],
      ['F104', 4, 5, 4],
      ['F105', 5, 3, 3],
    ] as const) {
      const s = byCode(code);
      if (s) await this.procurement.addEvaluation(ctx, user, { supplierId: s.id, date: addDays(end, -20), quality: q, service: sv, price: pr, notes: '' });
    }
    // pedido de cotação com duas propostas recebidas e uma por responder
    const rfqProds = of('F101').slice(0, 2);
    const rfqSups = ['F101', 'F102', 'F103'].map(byCode).filter(Boolean) as typeof sups;
    if (rfqProds.length === 2 && rfqSups.length === 3) {
      const rfq = await this.procurement.createRfq(ctx, user, {
        title: 'Vinhos para a época de festas',
        deadline: addDays(todayIso(), 5),
        notes: 'Entrega até ao fim do mês',
        lines: rfqProds.map((p, i) => ({ productId: p.id, quantity: String(i ? 120 : 240) })),
        supplierIds: rfqSups.map((s) => s.id),
      });
      const full = await this.procurement.rfq(companyId, rfq.id);
      for (const [k, f, lead, terms] of [
        [0, 1, 5, 60],
        [1, 0.97, 9, 30],
      ] as const)
        await this.procurement.saveQuote(ctx, user, rfq.id, rfqSups[k].id, {
          status: 'RECEIVED',
          receivedDate: addDays(end, -1),
          leadTimeDays: lead,
          paymentTermsDays: terms,
          shippingCost: k ? '30' : '0',
          lines: full.lines.map((l: any, i: number) => ({ rfqLineId: l.id, unitCost: cost(rfqProds[i], f), discountPct: k ? '0' : '2', available: true })),
        } as any);
    }
    // faturas antigas já conferidas (as do último mês ficam por conferir)
    await this.db
      .update(purchaseDocuments)
      .set({ checkedAt: sql`${purchaseDocuments.createdAt}`, checkedBy: user.id })
      .where(and(eq(purchaseDocuments.companyId, companyId), eq(purchaseDocuments.documentType, 'VFT'), sql`${purchaseDocuments.date} < ${addDays(end, -30)}`));
    // encomendas: uma em trânsito, uma por aprovar e uma recebida com diferenças
    const line = (p: (typeof prods)[number], q: number) => ({ productId: p.id, quantity: String(q), unitCost: cost(p) });
    const f102 = byCode('F102');
    const p102 = of('F102');
    if (f102 && p102.length >= 2) {
      const o = await this.purchases.issue(ctx, user, {
        documentType: 'ECF',
        supplierId: f102.id,
        date: addDays(end, -6),
        expectedDate: addDays(end, 2),
        lines: [line(p102[0], 60), line(p102[1], 36)],
      });
      await this.procurement.setStage(ctx, user, o.id, { stage: 'SHIPPED', date: addDays(end, -1), tracking: 'Transportes Rápidos · TR-2041' });
    }
    const f101 = byCode('F101');
    const p101 = of('F101');
    if (f101 && p101.length >= 3) {
      const o = await this.purchases.issue(ctx, user, {
        documentType: 'ECF',
        supplierId: f101.id,
        expectedDate: addDays(end, 7),
        lines: p101.slice(0, 3).map((p) => line(p, 300)),
      });
      await this.db.update(purchaseDocuments).set({ approvalStatus: 'P', stage: '', stageDate: null }).where(eq(purchaseDocuments.id, o.id));
    }
    const f104 = byCode('F104');
    const p104 = of('F104');
    if (f104 && p104.length >= 1) {
      const o: any = await this.purchases.issue(ctx, user, {
        documentType: 'ECF',
        supplierId: f104.id,
        date: addDays(end, -4),
        expectedDate: addDays(end, -1),
        lines: [line(p104[0], 40)],
      });
      const g: any = await this.purchases.issue(ctx, user, {
        documentType: 'VGR',
        supplierId: f104.id,
        supplierReference: 'GR 2024/883',
        originId: o.id,
        date: addDays(end, -1),
        lines: [
          {
            productId: p104[0].id,
            quantity: '37',
            documentQuantity: '40',
            differenceReason: 'Partida',
            differenceNote: '3 embalagens partidas no transporte',
            originLineId: o.lines[0].id,
          },
        ],
      });
      await this.purchases.issue(ctx, user, {
        documentType: 'VDF',
        supplierId: f104.id,
        originId: g.id,
        notes: 'Devolução de embalagens com defeito',
        lines: [{ productId: p104[0].id, quantity: '2', originLineId: g.lines[0].id }],
      });
    }
    const f105 = byCode('F105');
    const p105 = of('F105');
    const [acc] = await this.db
      .select()
      .from(treasuryAccounts)
      .where(and(eq(treasuryAccounts.companyId, companyId), eq(treasuryAccounts.isDefault, true)));
    if (f105 && p105.length) {
      await this.purchases.issue(ctx, user, {
        documentType: 'VFR',
        supplierId: f105.id,
        supplierReference: 'FR A/1520',
        date: addDays(end, -2),
        paymentMethod: 'TB',
        accountId: acc?.id ?? null,
        lines: [line(p105[0], 10)],
      });
    }
    const f103 = byCode('F103');
    if (f103) {
      const [last] = await this.db
        .select()
        .from(purchaseDocuments)
        .where(
          and(
            eq(purchaseDocuments.companyId, companyId),
            eq(purchaseDocuments.supplierId, f103.id),
            eq(purchaseDocuments.documentType, 'VFT'),
            eq(purchaseDocuments.subtype, ''),
            eq(purchaseDocuments.status, 'N'),
          ),
        )
        .orderBy(sql`${purchaseDocuments.date} desc`)
        .limit(1);
      const p103 = of('F103');
      if (last && p103.length)
        await this.purchases.issue(ctx, user, {
          documentType: 'VND',
          supplierId: f103.id,
          supplierReference: `ND ${last.supplierReference || last.fullNumber}`,
          originId: last.id,
          notes: 'Acerto de preço (aumento de tabela)',
          lines: [{ productId: p103[0].id, quantity: '1', unitCost: '42.50' }],
        });
      await this.procurement.addIssue(ctx, user, {
        kind: 'CLAIM',
        supplierId: f103.id,
        date: addDays(end, -3),
        reason: 'Atraso na entrega',
        description: 'Entrega com 4 dias de atraso, sem aviso — pedido desconto na próxima encomenda.',
        value: '60',
      });
    }
  }

  /** Exemplos do Financeiro: imobilizado pago, empréstimo com prestações, renting, centros, orçamento e acerto do inventário */
  private async seedFinance(companyId: string, user: AuthUser, historyStart: string, end: string) {
    const ctx = { companyId, role: 'ADMIN' as Role, salespersonId: null } as CompanyContext;
    const [acc] = await this.db
      .select()
      .from(treasuryAccounts)
      .where(and(eq(treasuryAccounts.companyId, companyId), eq(treasuryAccounts.isDefault, true)));
    const account = acc ?? (await this.db.select().from(treasuryAccounts).where(eq(treasuryAccounts.companyId, companyId)))[0];
    const veh = await this.db.select().from(vehicles).where(eq(vehicles.companyId, companyId));
    const buy = addDays(historyStart, 10);
    const items: Array<[string, string, string, string, string, string | null]> = [
      ['EQ-001', 'Empilhador elétrico', '433', '18500', '8', null],
      ['EQ-002', 'Estantes e racks do armazém', '433', '12400', '8', null],
      ['INF-001', 'Computadores e impressoras', '435', '4800', '4', null],
      ['SW-001', 'Licenças de software', '442', '2600', '3', null],
      ...veh
        .slice(0, 2)
        .map((v, i): [string, string, string, string, string, string | null] => [`VIA-00${i + 1}`, `${v.description} ${v.plate}`, '434', i ? '24500' : '31800', '4', v.id]),
    ];
    for (const [code, description, account_, value, life, vehicleId] of items) {
      await this.assets.save(ctx, user, {
        code,
        description,
        account: account_,
        acquisitionDate: buy,
        value,
        residual: '0',
        lifeYears: life,
        vehicleId,
        supplierName: 'Fornecedor de investimento',
      });
      if (account)
        await this.db.transaction((tx) =>
          this.treasury.record(tx, {
            companyId,
            accountId: account.id,
            date: buy,
            amount: String(-Number(value)),
            description: `Pagamento de investimento: ${description}`,
            category: 'Investimentos',
            originType: 'MANUAL',
            userId: user.id,
          }),
        );
    }
    if (account) {
      const loan = await this.ops.saveLoan(ctx, user, {
        name: 'Financiamento de investimento',
        lender: 'Banco de demonstração',
        accountId: account.id,
        principal: '60000',
        annualRate: '4.5',
        startDate: historyStart,
        firstPaymentDate: addDays(historyStart, 30),
        termMonths: 60,
        method: 'FRENCH',
        recordDisbursement: true,
      });
      const full = await this.ops.loan(companyId, loan.id);
      for (const i of full.schedule.filter((x: any) => x.date <= end)) await this.ops.payInstallment(ctx, user, loan.id, { n: i.n });
      const rentStart = addDays(end, -200);
      await this.assets.saveLease(ctx, user, {
        kind: 'RENTING',
        description: 'Viatura comercial',
        vehicleId: veh.find((v) => v.plate === 'CC-33-TM')?.id,
        lessor: 'Renting de demonstração',
        startDate: rentStart,
        months: 48,
        monthly: '465',
        residual: '0',
      });
      for (let k = 0, d = rentStart; d <= end; k++, d = addMonths(rentStart, k))
        await this.db.transaction((tx) =>
          this.treasury.record(tx, {
            companyId,
            accountId: account.id,
            date: d,
            amount: '-571.95',
            description: 'Renting viatura comercial',
            category: 'Rendas',
            originType: 'MANUAL',
            userId: user.id,
          }),
        );
    }
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const tops = fams.filter((f) => !f.parentId).slice(0, 4);
    for (const [i, f] of tops.entries()) await this.planning.saveCenter(ctx, { code: `CL${i + 1}`, name: f.name, type: 'PROFIT', familyIds: [f.id] });
    await this.planning.saveCenter(ctx, { code: 'LOG', name: 'Logística e armazém', type: 'COST', departments: ['Logística e armazém'] });
    await this.planning.saveCenter(ctx, {
      code: 'ADM',
      name: 'Administrativo e financeiro',
      type: 'COST',
      departments: ['Financeiro e contabilidade', 'Administrativo', 'Direção'],
    });
    await this.analysis.inventoryAdjust(ctx, user, { date: historyStart }).catch(() => null);
    const y = Number(end.slice(0, 4));
    await this.planning.budgetFromActual(ctx, user, { year: y, name: `Orçamento ${y}`, revenueGrowth: '60', costGrowth: '50' }).catch(() => null);
  }

  private async insert(tx: Tx, table: any, rows: any[]) {
    for (let i = 0; i < rows.length; i += 400) await tx.insert(table).values(rows.slice(i, i + 400));
  }

  async generate(companyId: string, user: AuthUser) {
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    if (!co?.isSandbox) throw bad('O histórico de demonstração só pode ser gerado na empresa de testes');
    const [already] = await this.db
      .select({ id: documentSeries.id })
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, companyId), eq(documentSeries.code, 'HIST')));
    if (already) throw bad('O histórico de demonstração já foi gerado. Para o apagar, recrie a empresa de testes.');

    const R = rng(20261220);
    const today = todayIso();
    const end = addDays(today, -7);
    const ty = Number(today.slice(0, 4));
    const tm = Number(today.slice(5, 7)) - 1;
    const startY = ty - 2;
    const startM = tm;
    const months: Array<{ y: number; m: number; idx: number }> = [];
    for (let i = 0; i <= 24; i++) {
      const m = (startM + i) % 12;
      const y = startY + Math.floor((startM + i) / 12);
      months.push({ y, m, idx: i });
    }
    const historyStart = monthStart(startY, startM);

    const res = await this.db.transaction(async (tx) => {
      const [wh] = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isDefault, true)));
      const warehouse = wh ?? (await tx.select().from(warehouses).where(eq(warehouses.companyId, companyId)))[0];
      if (!warehouse) throw bad('Crie primeiro um armazém');

      // ── vendedores ──
      const sps = await tx.select().from(salespeople).where(eq(salespeople.companyId, companyId));
      const newSps = [
        { code: 'V201', name: 'Ana Rodrigues (demo)' },
        { code: 'V202', name: 'Bruno Carvalho (demo)' },
        { code: 'V203', name: 'Carla Mendes (demo)' },
      ]
        .filter((s) => !sps.some((x) => x.code === s.code))
        .map((s) => ({ id: randomUUID(), companyId, code: s.code, name: s.name, commissionPct: '3' }));
      await this.insert(tx, salespeople, newSps);
      await ensureSalesEmployees(tx, companyId);
      // plano de comissões de demonstração (pago depois do recebimento), atribuído aos vendedores sem plano
      const [plan] = await tx
        .insert(commissionPlans)
        .values({
          companyId,
          name: 'Comercial — padrão (demo)',
          basis: 'NET',
          rate: '3',
          rules: {
            categoryRates: [],
            tiers: [
              { fromPct: 0, multiplier: 100 },
              { fromPct: 100, multiplier: 125 },
              { fromPct: 120, multiplier: 150 },
            ],
            late: [
              { afterDays: 30, factorPct: 75 },
              { afterDays: 90, factorPct: 50 },
              { afterDays: 180, factorPct: 0 },
            ],
            newCustomerBonusPct: '1',
            newCustomerMonths: 12,
            minMarginPct: '10',
          },
          notes: 'Plano de demonstração: 3% sobre as vendas recebidas, acelerador acima do objetivo e redução por recebimento tardio.',
        })
        .returning();
      await tx
        .update(employees)
        .set({ commissionPlanId: plan.id, monthlySalesTarget: '18000.00' })
        .where(and(eq(employees.companyId, companyId), eq(employees.isSalesperson, true), sql`${employees.commissionPlanId} is null`));
      const allSps = [...sps, ...newSps];

      // ── famílias ──
      const famId: Record<string, string> = {};
      const famPath: Record<string, string> = {};
      for (const f of FAMILIES) {
        famId[f.key] = randomUUID();
        famPath[f.key] = f.parent ? `${famPath[f.parent]} > ${f.name}` : f.name;
        await tx.insert(productFamilies).values({ id: famId[f.key], companyId, parentId: f.parent ? famId[f.parent] : null, code: f.key.slice(0, 20).toUpperCase(), name: f.name });
      }

      // ── marcas, parceiros e fornecedores ──
      const brandId: Record<string, string> = {};
      const existingBrands = await tx.select().from(brands).where(eq(brands.companyId, companyId));
      for (const [code, name] of Object.entries(BRANDS)) {
        const ex = existingBrands.find((b) => b.code === code);
        brandId[code] = ex?.id ?? randomUUID();
        if (!ex) await tx.insert(brands).values({ id: brandId[code], companyId, code, name });
      }
      const partnerIds = [randomUUID(), randomUUID()];
      await tx
        .insert(partners)
        .values([
          { id: partnerIds[0], companyId, code: 'P901', name: 'Grupo Vinícola Ibérico (demo)', taxId: nif(9001) },
          { id: partnerIds[1], companyId, code: 'P902', name: 'Aliança Bebidas (demo)', taxId: nif(9002) },
        ])
        .onConflictDoNothing();
      const supplierRows = SUPPLIERS.map((s, i) => ({
        id: randomUUID(),
        companyId,
        code: s.code,
        name: s.name,
        taxId: nif(8000 + i),
        city: s.city,
        paymentTermsDays: s.terms,
        leadTimeDays: s.lead,
        brandId: brandId[s.brands[0]],
        notes: 'Dados de demonstração',
      }));
      const exSup = await tx.select({ code: suppliers.code }).from(suppliers).where(eq(suppliers.companyId, companyId));
      await this.insert(
        tx,
        suppliers,
        supplierRows.filter((s) => !exSup.some((e) => e.code === s.code)),
      );
      const supplierOfBrand: Record<string, (typeof supplierRows)[number]> = {};
      SUPPLIERS.forEach((s, i) => s.brands.forEach((b) => (supplierOfBrand[b] = supplierRows[i])));

      // ── artigos ──
      const exProd = await tx.select().from(products).where(eq(products.companyId, companyId));
      const rates = await tx.execute(sql`select id, code, percentage from tax_rates where company_id = ${companyId} and region = 'PT'`);
      const rateOf = (code: string) => (rates.rows as any[]).find((r) => r.code === code);
      const prodRows = CATALOG.filter((c) => !exProd.some((p) => p.code === c.code)).map((c) => ({
        id: randomUUID(),
        companyId,
        code: c.code,
        description: c.desc,
        unit: c.unit,
        family: famPath[c.fam],
        familyId: famId[c.fam],
        brandId: brandId[c.brand],
        supplierId: supplierOfBrand[c.brand]?.id ?? null,
        partnerId: ['QVALE', 'MALTO', 'HSUL', 'ASERRA'].includes(c.brand) ? partnerIds[0] : ['DNORTE', 'LUSA'].includes(c.brand) ? partnerIds[1] : null,
        price: f6(c.price * 1.06),
        taxRateId: rateOf(c.vat)?.id ?? null,
        trackStock: true,
        weightKg: (KG[c.code] ?? 1).toFixed(3),
        minStock: f4(R.int(6, 30)),
        averageCost: f6(c.cost * 1.05),
        lastCost: f6(c.cost * 1.06),
      }));
      await this.insert(tx, products, prodRows);
      // artigos que já existiam passam a ter família
      const oldFam: Record<string, string> = { MA001: 'tintos', MA002: 'brancos', MA010: 'espumantes', MB001: 'gin', MB002: 'aguas' };
      for (const p of exProd)
        if (oldFam[p.code] && !p.familyId) await tx.update(products).set({ familyId: famId[oldFam[p.code]], family: famPath[oldFam[p.code]] }).where(eq(products.id, p.id));
      const catalog = CATALOG.map((c) => ({
        ...c,
        id: (prodRows.find((p) => p.code === c.code) ?? exProd.find((p) => p.code === c.code))!.id,
        pct: Number(rateOf(c.vat)?.percentage ?? 23),
      }));

      // ── clientes ──
      type Cust = {
        id: string;
        name: string;
        taxId: string;
        city: string;
        segment: string;
        sp: string | null;
        terms: number;
        disc: number;
        start: number;
        churn: number | null;
        freq: number;
        size: number;
        badPayer: boolean;
        code: string;
        sites: Array<{ id: string; name: string; city: string; sp: string | null; w: number }>;
      };
      const custs: Cust[] = [];
      const usedNames = new Set<string>();
      for (let i = 0; i < 46; i++) {
        let name = '';
        do name = `${R.pick(NAMES_A)} ${R.pick(NAMES_B)}`;
        while (usedNames.has(name));
        usedNames.add(name);
        const seg = name.startsWith('Hotel')
          ? 'Hotelaria'
          : name.startsWith('Garrafeira') || name.startsWith('Adega')
            ? 'Garrafeira'
            : name.startsWith('Super') || name.startsWith('Mercearia')
              ? 'Supermercado'
              : name.startsWith('Bar') || name.startsWith('Cervejaria')
                ? 'Bar'
                : 'Restauração';
        const start = i < 18 ? 0 : R.int(1, 22);
        custs.push({
          id: randomUUID(),
          code: `C${200 + i}`,
          name: `${name}, Lda`,
          taxId: nif(1000 + i),
          city: R.pick(CITIES),
          segment: seg,
          sp: allSps.length ? allSps[i % allSps.length].id : null,
          terms: R.pick([0, 30, 30, 30, 60]),
          disc: R.pick([0, 0, 2, 3, 5, 5, 8, 10]),
          start,
          churn: i % 9 === 4 && start < 12 ? R.int(Math.max(start + 4, 10), 21) : null,
          freq: seg === 'Supermercado' ? R.int(3, 5) : seg === 'Garrafeira' ? R.int(1, 2) : R.int(1, 4),
          size: seg === 'Supermercado' ? 2.2 : seg === 'Hotelaria' ? 1.6 : seg === 'Garrafeira' ? 1.2 : 1,
          badPayer: i % 13 === 7,
          sites: [],
        });
      }
      // Grupos com vários estabelecimentos (moradas, tipos e vendedores diferentes)
      const siteRows: any[] = [];
      for (const [i, c] of custs.entries()) {
        if (i % 6 !== 1) continue;
        const base = c.name.replace(/, Lda$/, '');
        const n = R.int(2, 4);
        const types =
          c.segment === 'Hotelaria'
            ? ['Hotel', 'Restaurante', 'Bar', 'Alojamento local']
            : c.segment === 'Supermercado'
              ? ['Supermercado', 'Mercearia', 'Loja', 'Supermercado']
              : ['Restaurante', 'Bar', 'Café / Pastelaria', 'Catering'];
        const zones = [...SITE_ZONES].sort(() => R.r() - 0.5);
        for (let k = 0; k < n; k++) {
          const city = k === 0 ? c.city : R.pick(CITIES);
          const sp = allSps.length ? allSps[(i + k) % allSps.length].id : null;
          const site = { id: randomUUID(), name: `${base} ${zones[k]}`, city, sp, w: k === 0 ? 2 : 1 };
          c.sites.push(site);
          siteRows.push({
            id: site.id,
            companyId,
            customerId: c.id,
            code: String(k + 1).padStart(3, '0'),
            name: site.name,
            type: types[k % types.length],
            address: `Largo ${zones[k]}, ${R.int(1, 90)}`,
            postalCode: postalFor(R, city),
            city,
            phone: `21${R.int(1000000, 9999999)}`,
            salespersonId: sp,
            visitDay: DAYS[(i + k) % 5],
            visitOrder: k + 1,
            deliveryNotes: R.pick(['Entregas das 9h às 11h', 'Descarga pela porta de serviço', 'Ligar antes de chegar', '']),
            isDefault: k === 0,
          });
        }
      }
      await this.insert(
        tx,
        customers,
        custs.map((c, i) => ({
          id: c.id,
          companyId,
          code: c.code,
          name: c.name,
          taxId: c.taxId,
          city: c.city,
          address: `Rua ${R.pick(NAMES_B).replace(/^d[aoe]s? /, '')}, ${R.int(1, 200)}`,
          postalCode: postalFor(R, c.city),
          segment: c.segment,
          salespersonId: c.sp,
          paymentTermsDays: c.terms,
          defaultDiscountPct: f2(c.disc),
          creditLimit: f2(R.pick([2000, 5000, 10000, 15000])),
          visitDay: DAYS[i % 5],
          visitOrder: Math.floor(i / 5) + 1,
          notes: 'Dados de demonstração',
          createdAt: new Date(`${monthStart(months[c.start].y, months[c.start].m)}T10:00:00Z`),
        })),
      );

      await this.insert(tx, customerSites, siteRows);
      // Frota
      const exVeh = await tx.select().from(vehicles).where(eq(vehicles.companyId, companyId));
      if (!exVeh.length)
        await tx.insert(vehicles).values([
          { companyId, plate: 'AA-01-TM', description: 'Furgão ligeiro', tareKg: '1650', grossKg: '3500', payloadKg: '0', volumeM3: '12', driver: 'Rui Matos' },
          { companyId, plate: 'BB-22-TM', description: 'Camião 7,5 t', tareKg: '3900', grossKg: '7490', payloadKg: '0', volumeM3: '30', driver: 'Paulo Reis' },
          { companyId, plate: 'CC-33-TM', description: 'Ligeiro de mercadorias', tareKg: '1250', grossKg: '2100', payloadKg: '0', volumeM3: '6', driver: '' },
          { companyId, plate: 'DD-44-TM', description: 'Ligeiro de passageiros (comercial)', tareKg: '1400', grossKg: '1900', payloadKg: '0', volumeM3: '0', driver: 'Ana Costa' },
          { companyId, plate: 'L-12345', description: 'Reboque de caixa aberta', tareKg: '250', grossKg: '750', payloadKg: '0', volumeM3: '2', driver: '' },
        ]);

      // ── séries HIST ──
      const ftSeries = randomUUID();
      const ncSeries = randomUUID();
      const rcSeries = randomUUID();
      await tx.insert(documentSeries).values([
        { id: ftSeries, companyId, documentType: 'FT', code: 'HIST', description: 'Histórico de demonstração', isDefault: false },
        { id: ncSeries, companyId, documentType: 'NC', code: 'HIST', description: 'Histórico de demonstração', isDefault: false },
        { id: rcSeries, companyId, documentType: 'RC', code: 'HIST', description: 'Histórico de demonstração', isDefault: false },
      ]);
      // empresa de testes: séries comunicadas à AT em simulação (código de validação para o ATCUD)
      for (const s of await tx.select().from(documentSeries).where(eq(documentSeries.companyId, companyId)))
        if (!s.validationCode && !s.external)
          await tx
            .update(documentSeries)
            .set({
              validationCode: simulatedCode(`${companyId}|${s.documentType}|${s.code}`),
              atStatus: 'ATIVA',
              seriesKind: 'F',
              communicatedVia: 'SIMULACAO',
              communicatedAt: new Date(),
              startDate: s.code === 'HIST' ? historyStart : (s.startDate ?? `${today.slice(0, 4)}-01-01`),
            })
            .where(eq(documentSeries.id, s.id));

      // ── vendas ──
      const docs: any[] = [];
      const lines: any[] = [];
      const moves: any[] = [];
      const soldByMonthProduct = new Map<string, number>();
      let ftN = 0;
      let ncN = 0;
      const weightFor = (c: Cust, p: (typeof catalog)[number], m: number) => {
        const s =
          p.season === 'summer'
            ? [0.6, 0.6, 0.8, 1, 1.2, 1.5, 1.8, 1.8, 1.2, 0.9, 0.7, 0.8][m]
            : p.season === 'xmas'
              ? [0.7, 0.6, 0.7, 0.8, 0.8, 0.8, 0.8, 0.8, 0.9, 1.1, 1.6, 2.6][m]
              : 1;
        return (MIX[c.segment][p.fam] ?? 1) * p.weight * s;
      };
      const pickW = <T extends { w: number }>(xs: T[]) => {
        let t = R.r() * xs.reduce((a, x) => a + x.w, 0);
        for (const x of xs) if ((t -= x.w) <= 0) return x;
        return xs[xs.length - 1];
      };
      for (const mo of months) {
        const growth = 1 + mo.idx * 0.011;
        const inflation = 1 + mo.idx * 0.0028;
        const dim = daysIn(mo.y, mo.m);
        for (const c of custs) {
          if (mo.idx < c.start) continue;
          if (c.churn != null && mo.idx > c.churn) continue;
          const expected = c.freq * SEASON[mo.m] * growth * (mo.idx === c.start ? 0.6 : 1);
          let orders = Math.floor(expected) + (R.chance(expected % 1) ? 1 : 0);
          if (R.chance(0.08)) orders = Math.max(0, orders - 1);
          for (let o = 0; o < orders; o++) {
            let day = R.int(1, dim);
            let date = `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            if (new Date(date + 'T12:00:00Z').getUTCDay() === 0) date = addDays(date, R.int(1, 6));
            if (date > end || date < historyStart) continue;
            const site = c.sites.length ? pickW(c.sites) : null;
            const nLines = R.int(2, c.segment === 'Supermercado' ? 9 : 6);
            const ws = catalog.map((p) => weightFor(c, p, mo.m));
            const tot = ws.reduce((a, b) => a + b, 0);
            const chosen = new Set<number>();
            while (chosen.size < nLines) {
              let x = R.r() * tot;
              let k = 0;
              while (x > ws[k]) x -= ws[k++];
              chosen.add(Math.min(k, catalog.length - 1));
            }
            const docId = randomUUID();
            let net = 0;
            let tax = 0;
            let gross = 0;
            let discTotal = 0;
            let ln = 0;
            for (const k of chosen) {
              const p = catalog[k];
              const unitBase = p.unit === 'GFA' ? R.pick([6, 6, 12, 12, 18, 24]) : p.unit === 'UN' && p.price > 50 ? R.int(1, 3) : R.int(2, 10);
              const qty = Math.max(1, Math.round(unitBase * c.size * (0.7 + R.r() * 0.6)));
              const price = r2(p.price * inflation);
              const d1 = R.chance(0.7) ? c.disc : 0;
              const d2 = R.chance(0.12) ? R.pick([2, 3, 5]) : 0;
              const g = r2(qty * price);
              const after1 = g * (1 - d1 / 100);
              const n = r2(after1 * (1 - d2 / 100));
              const t = r2((n * p.pct) / 100);
              const cost = p.cost * inflation;
              net += n;
              tax += t;
              gross += g;
              discTotal += g - n;
              lines.push({
                id: randomUUID(),
                documentId: docId,
                lineNumber: ++ln,
                productId: p.id,
                productCode: p.code,
                description: p.desc,
                quantity: f4(qty),
                unit: p.unit,
                unitPrice: f6(price),
                discountPct: f2(d1),
                discount2Pct: f2(d2),
                grossAmount: f2(g),
                discountAmount: f2(g - n),
                netAmount: f2(n),
                taxCode: p.vat,
                taxPercentage: f2(p.pct),
                taxAmount: f2(t),
                unitCost: f6(cost),
              });
              moves.push({
                companyId,
                productId: p.id,
                warehouseId: warehouse.id,
                date,
                type: 'SALE',
                quantity: f4(-qty),
                unitCost: f6(cost),
                documentId: docId,
                reference: `FT HIST/${ftN + 1}`,
                reason: 'Venda',
              });
              const key = `${ym(date)}|${p.id}`;
              soldByMonthProduct.set(key, (soldByMonthProduct.get(key) ?? 0) + qty);
              // oferta ocasional do mesmo artigo nos artigos de parceiro (reposta pelo parceiro)
              if (['QVALE', 'MALTO', 'HSUL', 'ASERRA', 'DNORTE', 'LUSA'].includes(p.brand) && qty >= 6 && R.chance(0.1)) {
                const oq = Math.max(1, Math.floor(qty / 6));
                const og = r2(oq * price);
                gross += og;
                discTotal += og;
                lines.push({
                  id: randomUUID(),
                  documentId: docId,
                  lineNumber: ++ln,
                  productId: p.id,
                  productCode: p.code,
                  description: p.desc,
                  quantity: f4(oq),
                  unit: p.unit,
                  unitPrice: f6(price),
                  discountPct: '100.00',
                  discount2Pct: '0.00',
                  grossAmount: f2(og),
                  discountAmount: f2(og),
                  netAmount: '0.00',
                  taxCode: p.vat,
                  taxPercentage: f2(p.pct),
                  taxAmount: '0.00',
                  unitCost: f6(cost),
                  isOffer: true,
                });
                moves.push({
                  companyId,
                  productId: p.id,
                  warehouseId: warehouse.id,
                  date,
                  type: 'SALE',
                  quantity: f4(-oq),
                  unitCost: f6(cost),
                  documentId: docId,
                  reference: `FT HIST/${ftN + 1}`,
                  reason: 'Oferta',
                });
              }
            }
            const grossTotal = r2(net + tax);
            const due = addDays(date, c.terms);
            const age = (Date.parse(today) - Date.parse(due)) / 86400000;
            const open =
              age < -0 ? grossTotal : age < 20 ? (R.chance(0.55) ? grossTotal : 0) : c.badPayer && age < 200 && R.chance(0.45) ? grossTotal : R.chance(0.015) ? grossTotal : 0;
            ftN++;
            docs.push({
              id: docId,
              companyId,
              seriesId: ftSeries,
              documentType: 'FT',
              number: ftN,
              fullNumber: `FT HIST/${ftN}`,
              atcud: `0-${ftN}`,
              status: 'N',
              date,
              dueDate: due,
              systemEntryDate: new Date(`${date}T${String(R.int(8, 19)).padStart(2, '0')}:${String(R.int(0, 59)).padStart(2, '0')}:00Z`),
              customerId: c.id,
              customerName: c.name,
              customerTaxId: c.taxId,
              customerCity: c.city,
              ...(site ? { siteId: site.id, siteName: `${String(c.sites.indexOf(site) + 1).padStart(3, '0')} · ${site.name}` } : {}),
              salespersonId: site?.sp ?? c.sp,
              warehouseId: warehouse.id,
              netTotal: f2(net),
              taxTotal: f2(tax),
              grossTotal: f2(grossTotal),
              discountTotal: f2(discTotal),
              openAmount: f2(open),
              hash: 'DEMO',
              notes: 'Histórico de demonstração',
              createdBy: user.id,
              createdAt: new Date(`${date}T12:00:00Z`),
            });
            // devoluções (≈3%)
            if (R.chance(0.03)) {
              const src = lines[lines.length - 1];
              const q = Math.max(1, Math.round(Number(src.quantity) * 0.25));
              const n = r2(q * Number(src.unitPrice) * (1 - Number(src.discountPct) / 100));
              const t = r2((n * Number(src.taxPercentage)) / 100);
              const ncId = randomUUID();
              const ncDate = addDays(date, R.int(2, 12)) > end ? date : addDays(date, R.int(2, 12));
              ncN++;
              docs.push({
                ...docs[docs.length - 1],
                id: ncId,
                seriesId: ncSeries,
                documentType: 'NC',
                number: ncN,
                fullNumber: `NC HIST/${ncN}`,
                atcud: `0-${ncN}`,
                date: ncDate,
                dueDate: ncDate,
                originDocumentId: docId,
                reason: R.pick(['Artigo danificado no transporte', 'Devolução de artigo fora de prazo', 'Erro na encomenda', 'Acerto de preço']),
                netTotal: f2(n),
                taxTotal: f2(t),
                grossTotal: f2(n + t),
                discountTotal: '0.00',
                openAmount: '0.00',
                systemEntryDate: new Date(`${ncDate}T15:00:00Z`),
                createdAt: new Date(`${ncDate}T15:00:00Z`),
              });
              lines.push({
                ...src,
                id: randomUUID(),
                documentId: ncId,
                lineNumber: 1,
                quantity: f4(q),
                grossAmount: f2(n),
                discountAmount: '0.00',
                discount2Pct: '0.00',
                netAmount: f2(n),
                taxAmount: f2(t),
                originLineId: src.id,
              });
              moves.push({
                companyId,
                productId: src.productId,
                warehouseId: warehouse.id,
                date: ncDate,
                type: 'RETURN',
                quantity: f4(q),
                unitCost: src.unitCost,
                documentId: ncId,
                reference: `NC HIST/${ncN}`,
                reason: 'Devolução de cliente',
              });
            }
          }
        }
      }
      await this.insert(tx, documents, docs);
      await this.insert(tx, documentLines, lines);
      await tx
        .update(documentSeries)
        .set({ nextNumber: ftN + 1, lastDate: end })
        .where(eq(documentSeries.id, ftSeries));
      await tx
        .update(documentSeries)
        .set({ nextNumber: ncN + 1, lastDate: end })
        .where(eq(documentSeries.id, ncSeries));

      // ── compras (uma fatura por fornecedor e mês, com as quantidades vendidas) ──
      const pDocs: any[] = [];
      const pLines: any[] = [];
      let pn = 1000;
      for (const mo of months) {
        const inflation = 1 + mo.idx * 0.0028;
        for (const [si, s] of SUPPLIERS.entries()) {
          const srow = supplierRows[si];
          const prods = catalog.filter((p) => s.brands.includes(p.brand));
          const items = prods
            .map((p) => ({ p, q: Math.round((soldByMonthProduct.get(`${monthStart(mo.y, mo.m).slice(0, 7)}|${p.id}`) ?? 0) * (0.9 + R.r() * 0.18)) }))
            .filter((x) => x.q > 0);
          if (!items.length) continue;
          const parts = items.length > 4 && R.chance(0.5) ? 2 : 1;
          for (let part = 0; part < parts; part++) {
            const its = items.filter((_, i) => i % parts === part);
            const day = Math.min(daysIn(mo.y, mo.m), R.int(1 + part * 14, 13 + part * 14));
            const date = `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            if (date > end) continue;
            const id = randomUUID();
            let net = 0;
            let tax = 0;
            its.forEach((it, i) => {
              const cost = r2(it.p.cost * inflation * (0.97 + R.r() * 0.06));
              const disc = R.chance(0.25) ? R.pick([2, 3, 5]) : 0;
              const n = r2(it.q * cost * (1 - disc / 100));
              const t = r2((n * it.p.pct) / 100);
              net += n;
              tax += t;
              const diff = R.chance(0.04);
              pLines.push({
                id: randomUUID(),
                documentId: id,
                lineNumber: i + 1,
                productId: it.p.id,
                productCode: it.p.code,
                description: it.p.desc,
                quantity: f4(it.q),
                receivedQty: f4(it.q),
                unit: it.p.unit,
                unitCost: f6(cost),
                discountPct: f2(disc),
                netAmount: f2(n),
                taxPercentage: f2(it.p.pct),
                taxAmount: f2(t),
                documentQuantity: diff ? f4(it.q + R.int(1, 3)) : null,
                differenceReason: diff ? R.pick(['Partida', 'Em falta', 'Em falta', 'Recusada']) : '',
              });
              moves.push({
                companyId,
                productId: it.p.id,
                warehouseId: warehouse.id,
                date,
                type: 'PURCHASE',
                quantity: f4(it.q),
                unitCost: f6(cost),
                documentId: id,
                reference: `VFT ${mo.y}/${pn + 1}`,
                reason: 'Compra a fornecedor',
              });
            });
            const due = addDays(date, s.terms);
            const grossT = r2(net + tax);
            const age = (Date.parse(today) - Date.parse(due)) / 86400000;
            pn++;
            pDocs.push({
              id,
              companyId,
              documentType: 'VFT',
              year: mo.y,
              number: pn,
              fullNumber: `VFT ${mo.y}/${pn}`,
              supplierReference: `FT ${R.int(100, 999)}/${mo.y}`,
              status: 'N',
              date,
              dueDate: due,
              supplierId: srow.id,
              supplierName: srow.name,
              supplierTaxId: srow.taxId,
              warehouseId: warehouse.id,
              netTotal: f2(net),
              taxTotal: f2(tax),
              grossTotal: f2(grossT),
              discountTotal: '0.00',
              openAmount: f2(age < 0 ? grossT : age < 10 && R.chance(0.4) ? grossT : 0),
              notes: 'Histórico de demonstração',
              createdBy: user.id,
              createdAt: new Date(`${date}T11:00:00Z`),
            });
          }
        }
      }
      // quebras ocasionais
      for (const mo of months) {
        for (let k = 0; k < R.int(1, 3); k++) {
          const p = R.pick(catalog);
          const date = `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`;
          if (date > end) continue;
          moves.push({
            companyId,
            productId: p.id,
            warehouseId: warehouse.id,
            date,
            type: 'OUT',
            quantity: f4(-R.int(1, 4)),
            unitCost: f6(p.cost),
            reference: '',
            reason: R.pick(['Quebra', 'Quebra', 'Validade expirada', 'Deterioração', 'Consumo interno', 'Oferta / amostra']),
          });
        }
      }
      await this.insert(tx, purchaseDocuments, pDocs);
      await this.insert(tx, purchaseLines, pLines);
      await this.insert(
        tx,
        stockMovements,
        moves.map((m) => ({ ...m, userId: user.id, createdAt: new Date(`${m.date}T18:00:00Z`) })),
      );
      // stock atual dos artigos novos ≈ 1 mês de vendas
      const lastMonth = ym(addDays(end, -20));
      for (const p of catalog) {
        if (!prodRows.some((x) => x.id === p.id)) continue;
        const q = Math.round((soldByMonthProduct.get(`${lastMonth}|${p.id}`) ?? 10) * (p.code.endsWith('3') ? 3.5 : 1.1));
        await tx.execute(sql`insert into stock_levels (company_id, product_id, warehouse_id, quantity) values (${companyId}, ${p.id}, ${warehouse.id}, ${f4(q)})
          on conflict (product_id, warehouse_id) do update set quantity = excluded.quantity`);
      }

      // ── recursos humanos ──
      const exEmp = await tx.select().from(employees).where(eq(employees.companyId, companyId));
      // vendedores criados sem remuneração (fichas de vendedor): vencimento base realista, acima do salário mínimo
      for (const [i, e] of exEmp.entries())
        if (!Number(e.baseSalary)) {
          e.baseSalary = f2(980 + ((i * 37) % 6) * 25);
          await tx.update(employees).set({ baseSalary: e.baseSalary }).where(eq(employees.id, e.id));
        }
      const newEmp = [
        {
          name: 'Diana Lopes (demo)',
          dept: 'Comercial',
          job: 'Vendedora',
          salary: 1150,
          hire: addDays(historyStart, -400),
          end: null,
          allowances: [{ code: 'FALHAS', amount: '35.00' }],
        },
        {
          name: 'Eduardo Pinto (demo)',
          dept: 'Logística e armazém',
          job: 'Fiel de armazém',
          salary: 950,
          hire: addDays(historyStart, 120),
          end: null,
          allowances: [
            { code: 'FRIO', amount: '25.00' },
            { code: 'ASSID', amount: '30.00', lostOnUnjustified: true },
          ],
        },
        {
          name: 'Filipa Santos (demo)',
          dept: 'Financeiro e contabilidade',
          job: 'Técnico de cobranças',
          salary: 1050,
          hire: addDays(historyStart, -800),
          end: null,
          allowances: [
            { code: 'FALHAS', amount: '50.00' },
            { code: 'DIUT', amount: '15.00', quantity: 2 },
          ],
        },
        {
          name: 'Gonçalo Ferreira (demo)',
          dept: 'Logística e armazém',
          job: 'Motorista',
          salary: 980,
          hire: addDays(historyStart, 30),
          end: addDays(historyStart, 420),
          allowances: [],
        },
        {
          name: 'Helena Costa (demo)',
          dept: 'Comercial',
          job: 'Vendedora',
          salary: 1200,
          hire: addDays(historyStart, 450),
          end: null,
          allowances: [{ code: 'FALHAS', amount: '35.00' }],
        },
      ].map((e, i) => ({
        id: randomUUID(),
        companyId,
        number: `D${100 + i}`,
        name: e.name,
        taxId: `2${String(31000000 + i * 7919).slice(0, 7)}${i}`,
        department: e.dept,
        jobTitle: e.job,
        hireDate: e.hire,
        terminationDate: e.end,
        baseSalary: f2(e.salary),
        allowances: e.allowances,
      }));
      await this.insert(tx, employees, newEmp);
      const staff = [...exEmp, ...newEmp];
      const exRuns = await tx.select({ y: payrollRuns.year, m: payrollRuns.month }).from(payrollRuns).where(eq(payrollRuns.companyId, companyId));
      const [acc] = await tx
        .select()
        .from(treasuryAccounts)
        .where(and(eq(treasuryAccounts.companyId, companyId), eq(treasuryAccounts.isDefault, true)));
      const account = acc ?? (await tx.select().from(treasuryAccounts).where(eq(treasuryAccounts.companyId, companyId)))[0];
      const tmov: any[] = [];
      const runs: any[] = [];
      const slips: any[] = [];
      for (const mo of months) {
        if (exRuns.some((r) => r.y === mo.y && r.m === mo.m + 1)) continue;
        const last = `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(daysIn(mo.y, mo.m)).padStart(2, '0')}`;
        if (last > end) continue;
        const active = staff.filter((e) => e.hireDate <= last && (!e.terminationDate || e.terminationDate >= monthStart(mo.y, mo.m)));
        if (!active.length) continue;
        const runId = randomUUID();
        let G = 0;
        let I = 0;
        let S = 0;
        let N = 0;
        let E = 0;
        for (const e of active) {
          const base = Number(e.baseSalary) * (1 + (mo.y - startY) * 0.04);
          const g = r2(base * (mo.m === 5 || mo.m === 10 ? 2 : 1) + 22 * 6);
          const ss = r2(g * 0.11);
          const irs = r2(g * 0.09);
          const net = r2(g - ss - irs);
          const es = r2(g * 0.2375);
          G += g;
          I += irs;
          S += ss;
          N += net;
          E += es;
          slips.push({
            id: randomUUID(),
            runId,
            employeeId: e.id,
            employeeName: e.name,
            workedDays: 22,
            grossTotal: f2(g),
            irsBase: f2(g),
            ssBase: f2(g),
            irs: f2(irs),
            ss: f2(ss),
            otherDeductions: '0.00',
            net: f2(net),
            employerSs: f2(es),
          });
        }
        runs.push({
          id: runId,
          companyId,
          year: mo.y,
          month: mo.m + 1,
          status: 'PAID',
          paymentDate: last,
          accountId: account?.id ?? null,
          grossTotal: f2(G),
          irsTotal: f2(I),
          ssTotal: f2(S),
          netTotal: f2(N),
          employerSsTotal: f2(E),
          notes: 'Histórico de demonstração',
          createdBy: user.id,
        });
        if (account) {
          tmov.push({ date: last, description: `Salários ${String(mo.m + 1).padStart(2, '0')}/${mo.y}`, amount: -N, category: 'Salários', originType: 'PAYROLL', originId: runId });
          tmov.push({
            date: addDays(last, 20) > end ? last : addDays(last, 20),
            description: `Segurança Social e IRS ${String(mo.m + 1).padStart(2, '0')}/${mo.y}`,
            amount: -(I + S + E),
            category: 'Impostos e Segurança Social',
          });
        }
      }
      await this.insert(tx, payrollRuns, runs);
      await this.insert(tx, payslips, slips);

      // ── tesouraria ──
      if (account) {
        // recibos e pagamentos do histórico: cada fatura paga tem o seu recibo/pagamento (as NC abatem no recibo da fatura de origem)
        const ncByOrigin = new Map<string, any[]>();
        for (const d of docs) if (d.documentType === 'NC' && d.originDocumentId) ncByOrigin.set(d.originDocumentId, [...(ncByOrigin.get(d.originDocumentId) ?? []), d]);
        const rcRows: any[] = [];
        const rcLines: any[] = [];
        let rcN = 0;
        for (const d of docs) {
          if (d.documentType !== 'FT') continue;
          const ncs = ncByOrigin.get(d.id) ?? [];
          if (Number(d.openAmount) > 0) {
            // fatura em aberto: o crédito da NC fica por utilizar
            for (const nc of ncs) nc.openAmount = f2(-Number(nc.grossTotal));
            continue;
          }
          const pay = addDays(d.dueDate, R.int(-5, 25));
          const date = pay > end ? end : pay < d.date ? d.date : pay;
          const credit = ncs.filter((nc) => nc.date <= date).reduce((t, nc) => t + Number(nc.grossTotal), 0);
          for (const nc of ncs) if (nc.date > date) nc.openAmount = f2(-Number(nc.grossTotal));
          const amount = r2(Number(d.grossTotal) - credit);
          const method = R.pick(['TB', 'TB', 'MB', 'CH']);
          const rcId = randomUUID();
          rcN++;
          rcRows.push({
            id: rcId,
            companyId,
            seriesId: rcSeries,
            number: rcN,
            fullNumber: `RC HIST/${rcN}`,
            atcud: `0-${rcN}`,
            status: 'N',
            date,
            systemEntryDate: new Date(`${date}T16:00:00Z`),
            customerId: d.customerId,
            customerName: d.customerName,
            customerTaxId: d.customerTaxId,
            paymentMethod: method,
            amount: f2(amount),
            notes: 'Histórico de demonstração',
            createdBy: user.id,
          });
          rcLines.push({ receiptId: rcId, documentId: d.id, amount: d.grossTotal });
          for (const nc of ncs) if (nc.date <= date) rcLines.push({ receiptId: rcId, documentId: nc.id, amount: f2(-Number(nc.grossTotal)) });
          tmov.push({
            date,
            description: `RC HIST/${rcN} · ${d.customerName}`,
            amount,
            category: 'Recebimento de clientes',
            paymentMethod: method,
            originType: 'RECEIPT',
            originId: rcId,
          });
        }
        for (const nc of docs)
          if (nc.documentType === 'NC' && Number(nc.openAmount) < 0) await tx.update(documents).set({ openAmount: nc.openAmount }).where(eq(documents.id, nc.id));
        await this.insert(tx, receipts, rcRows);
        await this.insert(tx, receiptLines, rcLines);
        await tx
          .update(documentSeries)
          .set({ nextNumber: rcN + 1 })
          .where(eq(documentSeries.id, rcSeries));
        const payRows: any[] = [];
        const payLines: any[] = [];
        const payN = new Map<number, number>(
          (await tx.execute<{ year: number; n: number }>(sql`select year, max(number)::int as n from supplier_payments where company_id = ${companyId} group by year`)).rows.map(
            (x) => [Number(x.year), Number(x.n)],
          ),
        );
        for (const d of [...pDocs].sort((a, b) => a.date.localeCompare(b.date))) {
          if (Number(d.openAmount) > 0) continue;
          const pay = addDays(d.dueDate, R.int(-3, 10));
          const date = pay > end ? end : pay;
          const year = Number(date.slice(0, 4));
          const number = (payN.get(year) ?? 0) + 1;
          payN.set(year, number);
          const pId = randomUUID();
          payRows.push({
            id: pId,
            companyId,
            year,
            number,
            fullNumber: `PAG ${year}/${number}`,
            status: 'N',
            date,
            supplierId: d.supplierId,
            supplierName: d.supplierName,
            paymentMethod: 'TB',
            accountId: account.id,
            amount: d.grossTotal,
            notes: 'Histórico de demonstração',
            createdBy: user.id,
          });
          payLines.push({ paymentId: pId, documentId: d.id, amount: d.grossTotal });
          tmov.push({
            date,
            description: `PAG ${year}/${number} · ${d.supplierName}`,
            amount: -Number(d.grossTotal),
            category: 'Pagamento a fornecedores',
            paymentMethod: 'TB',
            originType: 'SUPPLIER_PAYMENT',
            originId: pId,
          });
        }
        await this.insert(tx, supplierPayments, payRows);
        await this.insert(tx, supplierPaymentLines, payLines);
        for (const mo of months) {
          const d = (day: number) => `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(Math.min(day, daysIn(mo.y, mo.m))).padStart(2, '0')}`;
          const fixed: Array<[number, string, number, string]> = [
            [1, 'Renda do armazém', -1650, 'Rendas'],
            [8, 'Eletricidade e água', -(280 + R.int(0, 160)), 'Fornecimentos e serviços'],
            [10, 'Comunicações', -(115 + R.int(0, 30)), 'Fornecimentos e serviços'],
            [15, 'Combustíveis da frota', -(520 + R.int(0, 260)), 'Fornecimentos e serviços'],
            [20, 'Comissões bancárias', -(18 + R.int(0, 14)), 'Comissões bancárias'],
            [22, 'Seguros', mo.m % 3 === 0 ? -890 : 0, 'Seguros'],
          ];
          for (const [day, desc, amount, cat] of fixed) if (amount && d(day) <= end) tmov.push({ date: d(day), description: desc, amount, category: cat });
          if (mo.m % 3 === 1 && d(20) <= end) {
            const qStart = monthStart(mo.m === 1 ? mo.y - 1 : mo.y, (mo.m + 8) % 12);
            const vatOut = docs
              .filter((x) => x.date >= qStart && x.date < monthStart(mo.y, mo.m - 1 < 0 ? 11 : mo.m - 1))
              .reduce((s, x) => s + (x.documentType === 'NC' ? -1 : 1) * Number(x.taxTotal), 0);
            const vatIn = pDocs.filter((x) => x.date >= qStart && x.date < monthStart(mo.y, mo.m - 1 < 0 ? 11 : mo.m - 1)).reduce((s, x) => s + Number(x.taxTotal), 0);
            if (vatOut - vatIn > 0) tmov.push({ date: d(20), description: 'IVA trimestral', amount: -(vatOut - vatIn), category: 'Impostos e Segurança Social' });
          }
        }
        await tx
          .update(treasuryAccounts)
          .set({ openingDate: addDays(historyStart, -1), openingBalance: '28500.00' })
          .where(eq(treasuryAccounts.id, account.id));
        await this.insert(
          tx,
          treasuryMovements,
          tmov.map((m) => ({
            companyId,
            accountId: account.id,
            date: m.date,
            description: m.description.slice(0, 200),
            amount: f2(m.amount),
            category: m.category,
            paymentMethod: m.paymentMethod ?? null,
            originType: m.originType ?? 'MANUAL',
            originId: m.originId ?? null,
            reference: 'DEMO',
            reconciled: m.date < addDays(end, -30),
            createdBy: user.id,
            createdAt: new Date(`${m.date}T09:00:00Z`),
          })),
        );
      }

      // ── CRM: prospetos, visitas e propostas ──
      const leadRows: any[] = [];
      const converted = custs.filter((c) => c.start > 0);
      for (let i = 0; i < 72; i++) {
        const mi = R.int(0, 23);
        const created = addDays(monthStart(months[mi].y, months[mi].m), R.int(0, 27));
        const conv = converted.find((c) => c.start === mi + 1 || c.start === mi + 2);
        const age = 24 - mi;
        let status = age > 3 ? R.pick(['Convertido', 'Perdido', 'Perdido', 'Contactado', 'Convertido', 'Em negociação']) : R.pick(['Novo', 'Novo', 'Contactado', 'Em negociação']);
        const linked = status === 'Convertido' && conv && !leadRows.some((l) => l.convertedCustomerId === conv.id) ? conv : null;
        if (status === 'Convertido' && !linked) status = 'Perdido';
        leadRows.push({
          id: randomUUID(),
          companyId,
          name: linked ? linked.name : `${R.pick(NAMES_A)} ${R.pick(NAMES_B)} ${i + 1}`,
          taxId: linked ? linked.taxId : nif(5000 + i),
          segment: linked?.segment ?? R.pick(SEGMENTS),
          city: linked?.city ?? R.pick(CITIES),
          salespersonId: allSps.length ? R.pick(allSps).id : null,
          status,
          potential: f2(R.int(3, 40) * 100),
          convertedCustomerId: linked?.id ?? null,
          notes: 'Dados de demonstração',
          createdAt: new Date(`${created}T10:00:00Z`),
          updatedAt: new Date(`${addDays(created, R.int(5, 60)) > end ? end : addDays(created, R.int(5, 60))}T10:00:00Z`),
        });
      }
      await this.insert(tx, leads, leadRows);
      const visitRows: any[] = [];
      const ordersByCustDate = new Set(docs.map((d) => `${d.customerId}|${d.date}`));
      for (const d of docs.filter((x) => x.documentType === 'FT' && R.chance(0.45)))
        visitRows.push({ companyId, customerId: d.customerId, siteId: d.siteId ?? null, salespersonId: d.salespersonId, date: d.date, ordered: true, reason: 'Visita de rotina' });
      for (const mo of months)
        for (let k = 0; k < 18; k++) {
          const c = R.pick(custs);
          if (mo.idx < c.start) continue;
          const date = `${mo.y}-${String(mo.m + 1).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`;
          if (date > end || ordersByCustDate.has(`${c.id}|${date}`)) continue;
          visitRows.push({
            companyId,
            customerId: c.id,
            salespersonId: c.sp,
            date,
            ordered: false,
            reason: R.pick(['Visita de rotina', 'Apresentação de novidades', 'Reclamação', 'Cobrança']),
          });
        }
      for (const l of leadRows)
        for (let k = 0; k < R.int(1, 3); k++) {
          const date = addDays(l.createdAt.toISOString().slice(0, 10), R.int(1, 40));
          if (date <= end) visitRows.push({ companyId, leadId: l.id, salespersonId: l.salespersonId, date, ordered: false, reason: 'Prospeção' });
        }
      await this.insert(
        tx,
        visits,
        visitRows.map((v) => ({ ...v, createdBy: user.id, createdAt: new Date(`${v.date}T16:00:00Z`) })),
      );
      const propRows: any[] = [];
      for (let i = 0; i < 58; i++) {
        const l = R.chance(0.6) ? R.pick(leadRows) : null;
        const c = l ? null : R.pick(custs);
        const date = l ? addDays(l.createdAt.toISOString().slice(0, 10), R.int(3, 30)) : addDays(historyStart, R.int(10, 700));
        if (date > end) continue;
        const its = Array.from({ length: R.int(2, 6) }, () => R.pick(catalog));
        const lns = its.map((p) => {
          const q = R.int(6, 60);
          const net = r2(q * p.price * 0.95);
          return {
            code: p.code,
            description: p.desc,
            unit: p.unit,
            quantity: String(q),
            unitPrice: f2(p.price),
            discountPct: '5',
            discount2Pct: '0',
            taxPercentage: String(p.pct),
            net,
          };
        });
        const net = lns.reduce((s, x) => s + x.net, 0);
        const status = l
          ? l.status === 'Convertido'
            ? 'Aceite'
            : l.status === 'Perdido'
              ? 'Recusada'
              : R.pick(['Enviada', 'Rascunho'])
          : R.pick(['Aceite', 'Aceite', 'Recusada', 'Enviada']);
        propRows.push({
          companyId,
          year: Number(date.slice(0, 4)),
          number: 1000 + i,
          customerId: c?.id ?? null,
          leadId: l?.id ?? null,
          recipientName: c?.name ?? l!.name,
          date,
          validUntil: addDays(date, 30),
          title: 'Proposta comercial',
          status,
          lines: lns,
          netTotal: f2(net),
          taxTotal: f2(net * 0.23),
          grossTotal: f2(net * 1.23),
          createdBy: user.id,
          createdAt: new Date(`${date}T11:00:00Z`),
        });
      }
      await this.insert(tx, proposals, propRows);

      return {
        customers: custs.length,
        products: prodRows.length,
        salesDocuments: docs.length,
        purchaseDocuments: pDocs.length,
        stockMovements: moves.length,
        treasuryMovements: tmov.length,
        leads: leadRows.length,
        visits: visitRows.length,
        proposals: propRows.length,
        payrollRuns: runs.length,
      };
    });
    await this.seedFinance(companyId, user, historyStart, end);
    await this.seedPurchasing(companyId, user, end);
    await this.seedSales(companyId, user, end);
    await seedWms(
      { core: this.wmsCore, layout: this.wmsLayout, stock: this.wmsStock, resources: this.wmsResources, yard: this.wmsYard, inbound: this.wmsInbound },
      companyId,
      user,
      today,
    );
    await seedTms(
      { core: this.tmsCore, orders: this.tmsOrders, planning: this.tmsPlanning, fleet: this.tmsFleet, carriers: this.tmsCarriers, settings: this.tmsSettings },
      companyId,
      user,
      today,
    );
    await seedPeople({ core: this.peopleCore, crud: this.peopleCrud, wf: this.peopleWf, hr: this.hrSvc }, companyId, user, today);
    await seedExecutive(this.execRecords, this.db, companyId, user, today);
    return res;
  }
}

@Controller('sandbox')
export class DemoDataController {
  constructor(private readonly svc: DemoDataService) {}

  @Roles('ADMIN') @Post('demo-data') generate(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.generate(c.companyId, u);
  }
}
