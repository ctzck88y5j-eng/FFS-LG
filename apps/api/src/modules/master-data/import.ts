import { Body, Controller, Injectable, Post } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { dec, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, customers, partners, productLocations, products, stockLevels, supplierProducts, suppliers, taxRates } from '../../database/schema';
import { canonicalUnit, normalizeUnits } from '../../common/units';
import { InventoryService } from '../inventory/inventory.service';
import { isValidTaxId } from '../sales/fiscal/nif';
import { FamiliesService } from './families';

class ImportDto {
  @IsString() @MaxLength(20_000_000) csv: string;
  /** Produtos: acertar o stock do armazém principal para a quantidade do ficheiro */
  @IsOptional() @IsBoolean() setStock?: boolean;
}

/** Leitura de CSV com deteção do separador (; , ou tab) e aspas. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const norm = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const header = (rows.shift() ?? []).map(norm);
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const pick = (r: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (r[k] != null && r[k] !== '') return r[k];
  return '';
};
/** Número em formato PT (1.234,56) ou internacional (1234.56) */
export const parseNumber = (v: string) => {
  if (!v) return '0';
  const s = v.replace(/[€\s]/g, '');
  const n = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  return isFinite(Number(n)) ? n : '0';
};

@Injectable()
export class ImportService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly families: FamiliesService,
  ) {}

  /** Clientes: atualiza por NIF ou código; cria os que não existem. */
  async customers(companyId: string, csv: string) {
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('Ficheiro vazio');
    const errors: string[] = [];
    let created = 0;
    let updated = 0;
    for (const [i, r] of rows.entries()) {
      const taxId = pick(r, 'nif', 'contribuinte', 'ncontribuinte', 'taxid', 'numerocontribuinte').replace(/\D/g, '').slice(0, 9);
      const name = pick(r, 'nome', 'name', 'cliente', 'designacao', 'razaosocial');
      const code = pick(r, 'codigo', 'cod', 'code', 'numero', 'ncliente');
      if (!name && !taxId) continue;
      const country = (pick(r, 'pais', 'country') || 'PT').slice(0, 2).toUpperCase();
      if (taxId && !isValidTaxId(taxId, country)) {
        errors.push(`Linha ${i + 2}: NIF inválido (${taxId})`);
        continue;
      }
      const data = {
        name: name || taxId,
        address: pick(r, 'morada', 'endereco', 'address').slice(0, 200),
        postalCode: pick(r, 'codigopostal', 'cp', 'postalcode').slice(0, 20),
        city: pick(r, 'localidade', 'cidade', 'city').slice(0, 100),
        country,
        email: pick(r, 'email', 'mail').slice(0, 200),
        phone: pick(r, 'telefone', 'telemovel', 'phone', 'tel').slice(0, 50),
        ...(pick(r, 'prazo', 'prazopagamento', 'paymenttermsdays')
          ? { paymentTermsDays: Math.max(0, Math.round(Number(parseNumber(pick(r, 'prazo', 'prazopagamento', 'paymenttermsdays'))))) }
          : {}),
        ...(pick(r, 'desconto', 'descontohabitual') ? { defaultDiscountPct: parseNumber(pick(r, 'desconto', 'descontohabitual')) } : {}),
        ...(pick(r, 'tipo', 'segmento', 'tipocliente') ? { segment: pick(r, 'tipo', 'segmento', 'tipocliente').slice(0, 60) } : {}),
        ...(pick(r, 'ativo') ? { active: !/^(n|nao|0|false)$/i.test(pick(r, 'ativo')) } : {}),
      };
      const [existing] = taxId
        ? await this.db
            .select()
            .from(customers)
            .where(and(eq(customers.companyId, companyId), eq(customers.taxId, taxId)))
        : code
          ? await this.db
              .select()
              .from(customers)
              .where(and(eq(customers.companyId, companyId), eq(customers.code, code)))
          : [];
      if (existing) {
        // não altera o nome de clientes existentes (pode ter documentos emitidos)
        const { name: _n, ...rest } = data;
        await this.db
          .update(customers)
          .set({ ...rest, updatedAt: new Date() })
          .where(eq(customers.id, existing.id));
        updated++;
      } else {
        await this.db.insert(customers).values({ ...data, companyId, code: code || taxId || `IMP${i + 1}`, taxId: taxId || '999999990' });
        created++;
      }
    }
    return { rows: rows.length, created, updated, errors };
  }

  /** Artigos (e opcionalmente stock e custo): por código. */
  async products(ctx: CompanyContext, user: AuthUser, csv: string, setStock = false) {
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('Ficheiro vazio');
    const rates = await this.db.select().from(taxRates).where(eq(taxRates.companyId, ctx.companyId));
    const brandRows = await this.db.select().from(brands).where(eq(brands.companyId, ctx.companyId));
    const partnerRows = await this.db.select().from(partners).where(eq(partners.companyId, ctx.companyId));
    const supplierRows = await this.db.select().from(suppliers).where(eq(suppliers.companyId, ctx.companyId));
    const defaultRate = rates.find((r) => r.code === 'NOR' && r.region === 'PT');
    const wh = await this.inventory.defaultWarehouse(ctx.companyId);
    const errors: string[] = [];
    let created = 0;
    let updated = 0;
    let stockSet = 0;
    for (const [i, r] of rows.entries()) {
      const code = pick(r, 'codigo', 'cod', 'code', 'referencia', 'ref', 'artigo').slice(0, 60);
      const description = pick(r, 'descricao', 'designacao', 'description', 'nome', 'artigo').slice(0, 200);
      if (!code) continue;
      const ivaPct = pick(r, 'iva', 'taxaiva', 'taxa');
      const rate = ivaPct ? rates.find((t) => t.region === 'PT' && dec(t.percentage).eq(dec(parseNumber(ivaPct)))) : defaultRate;
      const byName = <T extends { code: string; name: string; productCodePrefix: string }>(list: T[], name: string) =>
        (name && list.find((x) => x.code.toLowerCase() === name.toLowerCase() || x.name.toLowerCase() === name.toLowerCase())) ||
        list.find((x) => x.productCodePrefix && code.toUpperCase().startsWith(x.productCodePrefix.toUpperCase()));
      // marca: aceita «Marca > Sub-marca» (usa a última)
      const brand = byName(brandRows, pick(r, 'marca', 'submarca', 'brand').split('>').pop()!.trim());
      // fornecedor: pelo NIF, código ou nome; o parceiro vem do fornecedor (se for parceiro)
      const supName = pick(r, 'fornecedor', 'supplier');
      const supNif = pick(r, 'niffornecedor', 'nif').replace(/\D/g, '');
      const supplier =
        (supNif && supplierRows.find((x) => x.taxId === supNif)) ||
        (supName && supplierRows.find((x) => x.code.toLowerCase() === supName.toLowerCase() || x.name.toLowerCase() === supName.toLowerCase())) ||
        null;
      if ((supName || supNif) && !supplier) errors.push(`Linha ${i + 2} (${code}): fornecedor «${supName || supNif}» não existe — crie-o primeiro em Compras › Fornecedores`);
      const partner = supplier ? partnerRows.find((x) => x.supplierId === supplier.id && x.active) : byName(partnerRows, pick(r, 'parceiro', 'partner', 'representada'));
      const cost = parseNumber(pick(r, 'custo', 'customedio', 'pcm', 'cost'));
      const unit = canonicalUnit(pick(r, 'unidade', 'unidadebase', 'uni', 'un', 'unit') || 'UN');
      const unitsText = pick(r, 'unidades', 'unidadesalternativas', 'embalagens');
      const num = (k: string[]) => {
        const v = pick(r, ...k);
        return v ? { v: parseNumber(v) } : null;
      };
      const minStock = num(['stockminimo', 'minimo', 'minstock']);
      const weight = num(['pesokg', 'peso', 'weight']);
      const data: Partial<typeof products.$inferInsert> & { description: string } = {
        description: description || code,
        unit,
        barcode: pick(r, 'ean', 'codigobarras', 'barcode').slice(0, 60),
        ...(/^[PSOEI]$/.test(pick(r, 'tipo')) ? { type: pick(r, 'tipo'), ...(pick(r, 'tipo') !== 'P' ? { trackStock: false } : {}) } : {}),
        ...(pick(r, 'ativo') ? { active: !/^(n|nao|0|false)$/i.test(pick(r, 'ativo')) } : {}),
        ...(pick(r, 'preco', 'pvp', 'price', 'precovenda') ? { price: parseNumber(pick(r, 'preco', 'pvp', 'price', 'precovenda')) } : {}),
        ...(rate ? { taxRateId: rate.id } : {}),
        ...(brand ? { brandId: brand.id } : {}),
        ...(supplier ? { supplierId: supplier.id, partnerId: partner?.id ?? null } : partner ? { partnerId: partner.id } : {}),
        ...(dec(cost).gt(0) ? { averageCost: cost, lastCost: cost } : {}),
        ...(minStock ? { minStock: minStock.v } : {}),
        ...(weight ? { weightKg: weight.v } : {}),
      };
      try {
        // unidades alternativas: «CX=6 | PAL=600» (ou CX:6)
        if (unitsText) {
          const units = unitsText
            .split(/[|/]+/)
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => {
              const m = x.match(/^([A-Za-z0-9]+)\s*[=:x×]\s*([\d.,]+)/);
              if (!m) throw new Error(`unidade «${x}» inválida (use por ex. CX=6 | PAL=600)`);
              return { unit: m[1], factor: parseNumber(m[2]) };
            });
          data.units = normalizeUnits(unit, units);
        }
        const valid = new Set([unit, ...(data.units ?? []).map((u) => u.unit)]);
        for (const [k, keys] of [
          ['saleUnit', ['unidadevenda', 'unvenda']],
          ['purchaseUnit', ['unidadecompra', 'uncompra']],
        ] as const) {
          const raw = pick(r, ...keys);
          if (!raw) continue;
          const v = canonicalUnit(raw);
          if (!valid.has(v)) throw new Error(`a unidade ${v} não existe no artigo (indique-a na coluna «unidades»)`);
          data[k] = v === unit ? '' : v;
        }
        const familyText = pick(r, 'familia', 'family', 'subfamilia');
        if (familyText) {
          const familyId = await this.families.ensurePath(ctx.companyId, familyText);
          Object.assign(data, { familyId, family: (await this.families.pathOf(ctx.companyId, familyId)).slice(0, 250) });
        }
        let [p] = await this.db
          .select()
          .from(products)
          .where(and(eq(products.companyId, ctx.companyId), eq(products.code, code)));
        if (p) {
          [p] = await this.db
            .update(products)
            .set({ ...data, updatedAt: new Date() })
            .where(eq(products.id, p.id))
            .returning();
          updated++;
        } else {
          [p] = await this.db
            .insert(products)
            .values({ ...data, companyId: ctx.companyId, code })
            .returning();
          created++;
        }
        if (supplier) await this.db.insert(supplierProducts).values({ companyId: ctx.companyId, supplierId: supplier.id, productId: p.id }).onConflictDoNothing();
        const loc = {
          aisle: pick(r, 'corredor', 'aisle').slice(0, 20),
          rack: pick(r, 'rack', 'estante').slice(0, 20),
          level: pick(r, 'nivel', 'prateleira', 'level').slice(0, 20),
        };
        if (loc.aisle || loc.rack || loc.level)
          await this.db
            .insert(productLocations)
            .values({ companyId: ctx.companyId, productId: p.id, warehouseId: wh.id, ...loc })
            .onConflictDoUpdate({ target: [productLocations.productId, productLocations.warehouseId], set: loc });
        const qty = pick(r, 'stock', 'quantidade', 'qtd', 'existencia', 'qty');
        if (setStock && qty !== '' && p.trackStock) {
          await this.db.transaction(async (tx) => {
            const [lvl] = await tx
              .select()
              .from(stockLevels)
              .where(and(eq(stockLevels.productId, p.id), eq(stockLevels.warehouseId, wh.id)));
            const delta = dec(parseNumber(qty)).minus(dec(lvl?.quantity));
            if (!delta.isZero()) {
              await this.inventory.applyMovement(tx, {
                companyId: ctx.companyId,
                productId: p.id,
                warehouseId: wh.id,
                date: todayIso(),
                type: 'ADJUST',
                quantity: delta,
                unitCost: dec(cost).gt(0) ? cost : null,
                reference: 'Importação de stock',
                reason: 'Stock inicial',
                userId: user.id,
              });
              stockSet++;
            }
          });
        }
      } catch (e) {
        errors.push(`Linha ${i + 2} (${code}): ${(e as Error).message}`);
      }
    }
    return { rows: rows.length, created, updated, stockSet, errors };
  }
}

@Controller('import')
export class ImportController {
  constructor(private readonly svc: ImportService) {}

  @Roles('MANAGER') @Post('customers') customers(@Company() c: CompanyContext, @Body() dto: ImportDto) {
    return this.svc.customers(c.companyId, dto.csv);
  }

  @Roles('MANAGER') @Post('products') products(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ImportDto) {
    return this.svc.products(c, u, dto.csv, dto.setStock);
  }
}
