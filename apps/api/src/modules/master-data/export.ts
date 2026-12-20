import { Controller, Get, Injectable, Res } from '@nestjs/common';
import type { Response } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { Company, type CompanyContext, Roles } from '../../common/auth.decorators';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, customers, productLocations, products, stockLevels, suppliers, taxRates, warehouses } from '../../database/schema';

/** Célula CSV (separador ;) com aspas quando é preciso */
const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Número em formato PT, sem zeros a mais: 6,5 · 1234,25 */
const num = (v: unknown) => (v == null || v === '' ? '' : String(Number(v)).replace('.', ','));

/** CSV separado por ; com BOM (abre bem no Excel e no Numbers) — as mesmas colunas da importação */
export function toCsv(header: string[], rows: unknown[][]) {
  return '\uFEFF' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

/** Colunas do ficheiro de artigos (exportação e modelo de importação) */
export const PRODUCT_COLUMNS = [
  'codigo',
  'descricao',
  'tipo',
  'unidade',
  'unidades',
  'unidade venda',
  'unidade compra',
  'preco',
  'iva',
  'custo',
  'stock',
  'stock minimo',
  'peso kg',
  'familia',
  'marca',
  'fornecedor',
  'nif fornecedor',
  'corredor',
  'rack',
  'nivel',
  'ean',
  'ativo',
];

@Injectable()
export class ExportService {
  constructor(@InjectDb() private readonly db: Database) {}

  async customers(companyId: string) {
    const rows = await this.db.select().from(customers).where(eq(customers.companyId, companyId)).orderBy(asc(customers.code));
    return toCsv(
      ['codigo', 'nome', 'nif', 'morada', 'codigo postal', 'localidade', 'pais', 'email', 'telefone', 'prazo', 'desconto', 'tipo', 'ativo'],
      rows.map((c) => [
        c.code,
        c.name,
        c.taxId,
        c.address,
        c.postalCode,
        c.city,
        c.country,
        c.email,
        c.phone,
        c.paymentTermsDays,
        num(c.defaultDiscountPct),
        c.segment,
        c.active ? 'sim' : 'nao',
      ]),
    );
  }

  async products(companyId: string) {
    const [wh] = await this.db
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.companyId, companyId), eq(warehouses.isDefault, true)));
    const rows = await this.db
      .select({
        p: products,
        iva: taxRates.percentage,
        marca: sql<string>`case when ${brands.parentId} is null then ${brands.name} else (select b2.name from brands b2 where b2.id = ${brands.parentId}) || ' > ' || ${brands.name} end`,
        fornecedor: suppliers.name,
        nifFornecedor: suppliers.taxId,
        loc: productLocations,
        stock: stockLevels.quantity,
      })
      .from(products)
      .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(suppliers, eq(suppliers.id, products.supplierId))
      .leftJoin(productLocations, and(eq(productLocations.productId, products.id), eq(productLocations.warehouseId, wh?.id ?? products.id)))
      .leftJoin(stockLevels, and(eq(stockLevels.productId, products.id), eq(stockLevels.warehouseId, wh?.id ?? products.id)))
      .where(eq(products.companyId, companyId))
      .orderBy(asc(products.code));
    return toCsv(
      PRODUCT_COLUMNS,
      rows.map(({ p, iva, marca, fornecedor, nifFornecedor, loc, stock }) => [
        p.code,
        p.description,
        p.type,
        p.unit,
        (p.units ?? []).map((u) => `${u.unit}=${num(u.factor)}`).join(' | '),
        p.saleUnit,
        p.purchaseUnit,
        num(p.price),
        num(iva),
        num(p.averageCost),
        p.trackStock ? num(stock ?? 0) : '',
        num(p.minStock),
        num(p.weightKg),
        p.family,
        marca ?? '',
        fornecedor ?? '',
        nifFornecedor ?? '',
        loc?.aisle ?? '',
        loc?.rack ?? '',
        loc?.level ?? '',
        p.barcode,
        p.active ? 'sim' : 'nao',
      ]),
    );
  }
}

const send = (res: Response, name: string, csv: string) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(csv);
};

@Controller('export')
export class ExportController {
  constructor(private readonly svc: ExportService) {}
  @Roles('MANAGER') @Get('customers.csv') async customers(@Company() c: CompanyContext, @Res() res: Response) {
    send(res, 'clientes.csv', await this.svc.customers(c.companyId));
  }
  @Roles('MANAGER') @Get('products.csv') async products(@Company() c: CompanyContext, @Res() res: Response) {
    send(res, 'artigos.csv', await this.svc.products(c.companyId));
  }
}
