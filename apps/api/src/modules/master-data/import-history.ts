import { Body, Controller, Injectable, Post } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import Decimal from 'decimal.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { dec } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { customers, documentLines, documents, documentSeries, products, salespeople, taxRates } from '../../database/schema';
import { isValidTaxId } from '../sales/fiscal/nif';
import { parseCsv, parseNumber } from './import';

/**
 * Importação de dados de outro programa de faturação:
 *  - Histórico de vendas: linhas (artigo, quantidade, preço…) agrupadas pelo n.º da fatura;
 *  - Documentos em aberto: o que cada cliente ainda deve, por fatura.
 * Os dois ficheiros agregam-se pelo n.º do documento, em qualquer ordem: a fatura do histórico ganha o valor
 * em aberto; uma fatura em aberto sem histórico fica só com o cabeçalho (total e valor em dívida).
 * Os documentos ficam marcados como importados: não entram no SAF-T nem na AT, não se anulam e não movimentam stock.
 */
const TYPES = ['FT', 'FS', 'FR', 'NC', 'ND'] as const;
type DocType = (typeof TYPES)[number];
const s2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const pick = (r: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (r[k] != null && r[k] !== '') return r[k];
  return '';
};

/** Datas dd-mm-aaaa, dd/mm/aaaa, aaaa-mm-dd (com ou sem hora) */
export function parseDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** «FT A/123», «FT 2024A/123», «FT A 123» → tipo, série, número. Colunas tipo/serie/numero também servem. */
export function parseDocNumber(r: Record<string, string>): { type: DocType; series: string; number: number; fullNumber: string } | null {
  const full = pick(r, 'documento', 'ndocumento', 'numerodocumento', 'fatura', 'nfatura', 'numerofatura', 'doc');
  let type = pick(r, 'tipo', 'tipodocumento', 'tipodoc').toUpperCase().slice(0, 2);
  let series = pick(r, 'serie');
  let numStr = pick(r, 'numero', 'n');
  if (full) {
    const m = full.trim().match(/^([A-Za-z]{2})\s+(\S+?)\s*[/ ]\s*(\d+)$/);
    if (m) [type, series, numStr] = [m[1].toUpperCase(), m[2], m[3]];
    else if (/^\d+$/.test(full.trim())) numStr = full.trim();
  }
  type = type || 'FT';
  if (!TYPES.includes(type as DocType)) return null;
  const number = Number(numStr);
  if (!Number.isInteger(number) || number <= 0) return null;
  series = (series || 'IMP').slice(0, 20);
  return { type: type as DocType, series, number, fullNumber: `${type} ${series}/${number}` };
}

type Ctx = {
  tx: Tx;
  companyId: string;
  user: AuthUser;
  seriesCache: Map<string, string>;
  customerCache: Map<string, typeof customers.$inferSelect>;
  created: { customers: number };
};

@Injectable()
export class ImportHistoryService {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Série externa (de outro programa) — criada inativa, só para guardar os documentos importados. */
  private async seriesId(c: Ctx, type: string, code: string) {
    const key = `${type}|${code}`;
    const hit = c.seriesCache.get(key);
    if (hit) return hit;
    const [ex] = await c.tx
      .select()
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, c.companyId), eq(documentSeries.documentType, type), eq(documentSeries.code, code)));
    if (ex && !ex.external) throw bad(`A série ${type} ${code} já existe neste programa: não pode receber documentos importados. Use outro código de série no ficheiro.`);
    const id =
      ex?.id ??
      (
        await c.tx
          .insert(documentSeries)
          .values({
            companyId: c.companyId,
            documentType: type,
            code,
            description: `${type} ${code} (importada de outro programa)`,
            active: false,
            external: true,
            atStatus: 'EXTERNA',
          })
          .returning()
      )[0].id;
    c.seriesCache.set(key, id);
    return id;
  }

  /** Cliente pelo código, NIF ou nome; cria-o se não existir. */
  private async customer(c: Ctx, r: Record<string, string>, line: number, errors: string[]) {
    const code = pick(r, 'codigocliente', 'ncliente', 'clientecodigo', 'codcliente');
    const taxId = pick(r, 'nif', 'contribuinte', 'ncontribuinte', 'nifcliente').replace(/\D/g, '').slice(0, 9);
    const name = pick(r, 'cliente', 'nomecliente', 'nome', 'razaosocial');
    const key = code ? `c:${code}` : taxId && taxId !== '999999990' ? `n:${taxId}` : name ? `m:${name.toLowerCase()}` : '';
    if (!key) {
      errors.push(`Linha ${line}: sem cliente (código, NIF ou nome)`);
      return null;
    }
    const hit = c.customerCache.get(key);
    if (hit) return hit;
    const by = code ? eq(customers.code, code) : taxId && taxId !== '999999990' ? eq(customers.taxId, taxId) : sql`lower(${customers.name}) = ${name.toLowerCase()}`;
    let [cu] = await c.tx
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, c.companyId), by))
      .limit(1);
    if (!cu) {
      if (taxId && !isValidTaxId(taxId)) {
        errors.push(`Linha ${line}: NIF inválido (${taxId})`);
        return null;
      }
      [cu] = await c.tx
        .insert(customers)
        .values({ companyId: c.companyId, code: code || taxId || `IMP-${Date.now().toString(36)}-${line}`, name: name || taxId || code, taxId: taxId || '999999990' })
        .returning();
      c.created.customers++;
    }
    c.customerCache.set(key, cu);
    return cu;
  }

  private async findDoc(c: Ctx, seriesId: string, number: number) {
    const [d] = await c.tx
      .select()
      .from(documents)
      .where(and(eq(documents.seriesId, seriesId), eq(documents.number, number)));
    return d ?? null;
  }

  private ctx(tx: Tx, companyId: string, user: AuthUser): Ctx {
    return { tx, companyId, user, seriesCache: new Map(), customerCache: new Map(), created: { customers: 0 } };
  }

  /** Histórico de vendas: uma linha do ficheiro por linha de fatura. */
  async salesHistory(ctx: CompanyContext, user: AuthUser, csv: string) {
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('Ficheiro vazio');
    const errors: string[] = [];
    const groups = new Map<string, { doc: NonNullable<ReturnType<typeof parseDocNumber>>; rows: Array<[number, Record<string, string>]> }>();
    rows.forEach((r, i) => {
      const doc = parseDocNumber(r);
      if (!doc) return void errors.push(`Linha ${i + 2}: n.º de documento inválido (use, por exemplo, «FT A/123»)`);
      const g = groups.get(doc.fullNumber) ?? { doc, rows: [] };
      g.rows.push([i + 2, r]);
      groups.set(doc.fullNumber, g);
    });
    const rates = await this.db.select().from(taxRates).where(eq(taxRates.companyId, ctx.companyId));
    const prodRows = await this.db
      .select({ id: products.id, code: products.code, unit: products.unit, averageCost: products.averageCost })
      .from(products)
      .where(eq(products.companyId, ctx.companyId));
    const prodByCode = new Map(prodRows.map((p) => [p.code.toLowerCase(), p]));
    const sps = await this.db.select().from(salespeople).where(eq(salespeople.companyId, ctx.companyId));
    let createdDocs = 0;
    let completed = 0;
    let skipped = 0;
    let lineCount = 0;
    const unknownProducts = new Set<string>();

    // por blocos, para não bloquear a base de dados com ficheiros grandes
    const all = [...groups.values()];
    let customersCreated = 0;
    for (let k = 0; k < all.length; k += 200) {
      await this.db.transaction(async (tx) => {
        const c = this.ctx(tx, ctx.companyId, user);
        for (const { doc, rows: lines } of all.slice(k, k + 200)) {
          const [firstLine, first] = lines[0];
          const date = parseDate(pick(first, 'data', 'datadocumento', 'date'));
          if (!date) {
            errors.push(`Linha ${firstLine}: data inválida em ${doc.fullNumber}`);
            continue;
          }
          const seriesId = await this.seriesId(c, doc.type, doc.series);
          const existing = await this.findDoc(c, seriesId, doc.number);
          if (existing) {
            const [{ n }] = await tx
              .select({ n: sql<number>`count(*)::int` })
              .from(documentLines)
              .where(eq(documentLines.documentId, existing.id));
            if (n > 0) {
              skipped++; // já importado
              continue;
            }
          }
          const cu = existing ? null : await this.customer(c, first, firstLine, errors);
          if (!existing && !cu) continue;

          let net = new Decimal(0);
          let tax = new Decimal(0);
          let gross = new Decimal(0);
          let discount = new Decimal(0);
          const docLines: Array<typeof documentLines.$inferInsert> = [];
          for (const [ln, r] of lines) {
            const code = pick(r, 'artigo', 'codigoartigo', 'codartigo', 'referencia', 'ref', 'codigo').slice(0, 60);
            const p = code ? prodByCode.get(code.toLowerCase()) : undefined;
            if (code && !p) unknownProducts.add(code);
            const q = dec(parseNumber(pick(r, 'quantidade', 'qtd', 'qty', 'quant'))).abs();
            const quantity = q.isZero() ? new Decimal(1) : q;
            const discPct = dec(parseNumber(pick(r, 'desconto', 'desc', 'descontopct'))).abs();
            const priceIn = pick(r, 'preco', 'precounitario', 'pu', 'precovenda');
            const totalIn = pick(r, 'total', 'valor', 'totalliquido', 'valorliquido', 'totallinha');
            let unitPrice: Decimal;
            let lineGross: Decimal;
            let lineNet: Decimal;
            if (priceIn) {
              unitPrice = dec(parseNumber(priceIn)).abs();
              lineGross = unitPrice.mul(quantity);
              lineNet = totalIn ? dec(parseNumber(totalIn)).abs() : lineGross.mul(new Decimal(100).minus(discPct)).div(100);
            } else if (totalIn) {
              lineNet = dec(parseNumber(totalIn)).abs();
              lineGross = discPct.gt(0) && discPct.lt(100) ? lineNet.mul(100).div(new Decimal(100).minus(discPct)) : lineNet;
              unitPrice = lineGross.div(quantity);
            } else {
              errors.push(`Linha ${ln}: sem preço nem total`);
              continue;
            }
            const ivaPct = dec(parseNumber(pick(r, 'iva', 'taxaiva', 'taxa') || '23'));
            const rate = rates.find((t) => t.region === 'PT' && dec(t.percentage).eq(ivaPct));
            const lineTax = lineNet.mul(ivaPct).div(100);
            net = net.plus(lineNet);
            tax = tax.plus(lineTax);
            gross = gross.plus(lineGross);
            discount = discount.plus(lineGross.minus(lineNet));
            docLines.push({
              documentId: '',
              lineNumber: docLines.length + 1,
              productId: p?.id ?? null,
              productCode: code || 'HIST',
              description: (pick(r, 'descricao', 'designacao', 'descricaoartigo') || code || 'Artigo').slice(0, 200),
              quantity: quantity.toFixed(4),
              unit: (pick(r, 'unidade', 'un') || p?.unit || 'UN').slice(0, 10),
              unitPrice: unitPrice.toDecimalPlaces(6).toFixed(6),
              discountPct: discPct.toDecimalPlaces(2).toFixed(2),
              grossAmount: s2(lineGross),
              discountAmount: s2(lineGross.minus(lineNet)),
              netAmount: s2(lineNet),
              taxCode: rate?.code ?? (ivaPct.isZero() ? 'ISE' : 'NOR'),
              taxPercentage: ivaPct.toFixed(2),
              taxAmount: s2(lineTax),
              ...(ivaPct.isZero() ? { exemptionCode: 'M99', exemptionReason: 'Importado de outro programa' } : {}),
              unitCost: p?.averageCost ?? '0',
            });
          }
          if (!docLines.length) continue;
          const grossTotal = net.plus(tax);
          let docId: string;
          if (existing) {
            // já existia pelo ficheiro de documentos em aberto: completa com as linhas e mantém o valor em aberto
            docId = existing.id;
            await tx
              .update(documents)
              .set({ netTotal: s2(net), taxTotal: s2(tax), discountTotal: s2(discount), grossTotal: s2(grossTotal) })
              .where(eq(documents.id, existing.id));
            completed++;
          } else {
            const spCode = pick(first, 'vendedor', 'codigovendedor');
            const sp = spCode ? sps.find((s) => s.code.toLowerCase() === spCode.toLowerCase() || s.name.toLowerCase() === spCode.toLowerCase()) : null;
            const [d] = await tx
              .insert(documents)
              .values({
                companyId: ctx.companyId,
                seriesId,
                documentType: doc.type,
                number: doc.number,
                fullNumber: doc.fullNumber,
                atcud: pick(first, 'atcud').slice(0, 100),
                status: 'N',
                date,
                dueDate: parseDate(pick(first, 'vencimento', 'datavencimento')),
                systemEntryDate: new Date(`${date}T12:00:00Z`),
                customerId: cu!.id,
                customerName: cu!.name,
                customerTaxId: cu!.taxId,
                customerAddress: cu!.address,
                customerPostalCode: cu!.postalCode,
                customerCity: cu!.city,
                customerCountry: cu!.country,
                salespersonId: sp?.id ?? cu!.salespersonId ?? null,
                netTotal: s2(net),
                taxTotal: s2(tax),
                grossTotal: s2(grossTotal),
                discountTotal: s2(discount),
                openAmount: '0.00', // o histórico considera-se pago; o ficheiro de documentos em aberto acerta
                imported: true,
                notes: 'Importado do histórico de vendas de outro programa',
                createdBy: user.id,
              })
              .returning({ id: documents.id });
            docId = d.id;
            createdDocs++;
          }
          await tx.insert(documentLines).values(docLines.map((l) => ({ ...l, documentId: docId })));
          lineCount += docLines.length;
        }
        customersCreated += c.created.customers;
      });
    }
    if (unknownProducts.size)
      errors.unshift(
        `${unknownProducts.size} artigo(s) não existem neste programa e ficaram só com o código e a descrição (ex.: ${[...unknownProducts].slice(0, 5).join(', ')}). Importe primeiro os artigos para as análises por família e marca.`,
      );
    return { rows: rows.length, documents: groups.size, created: createdDocs, completed, skipped, lines: lineCount, customersCreated, errors };
  }

  /** Documentos em aberto: n.º do documento, cliente, data, vencimento, total e valor em aberto. */
  async openItems(ctx: CompanyContext, user: AuthUser, csv: string, replace: boolean) {
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('Ficheiro vazio');
    const errors: string[] = [];
    let created = 0;
    let updated = 0;
    let cleared = 0;
    let customersCreated = 0;
    let totalOpen = new Decimal(0);
    await this.db.transaction(async (tx) => {
      const c = this.ctx(tx, ctx.companyId, user);
      const seen: string[] = [];
      for (const [i, r] of rows.entries()) {
        const line = i + 2;
        const doc = parseDocNumber(r);
        if (!doc) {
          errors.push(`Linha ${line}: n.º de documento inválido (use, por exemplo, «FT A/123»)`);
          continue;
        }
        const openRaw = pick(r, 'emaberto', 'valoremaberto', 'pendente', 'valorpendente', 'saldo', 'divida', 'porreceber');
        const totalRaw = pick(r, 'total', 'valor', 'totaldocumento', 'valordocumento');
        if (!openRaw && !totalRaw) {
          errors.push(`Linha ${line}: sem valor em aberto`);
          continue;
        }
        const sign = doc.type === 'NC' ? -1 : 1;
        const open = dec(parseNumber(openRaw || totalRaw))
          .abs()
          .mul(sign);
        const total = dec(parseNumber(totalRaw || openRaw)).abs();
        const date = parseDate(pick(r, 'data', 'datadocumento', 'date'));
        const due = parseDate(pick(r, 'vencimento', 'datavencimento', 'datalimite'));
        const seriesId = await this.seriesId(c, doc.type, doc.series);
        const existing = await this.findDoc(c, seriesId, doc.number);
        if (existing) {
          await tx
            .update(documents)
            .set({ openAmount: s2(open), ...(due ? { dueDate: due } : {}), ...(dec(existing.grossTotal).isZero() ? { grossTotal: s2(total) } : {}) })
            .where(eq(documents.id, existing.id));
          updated++;
          seen.push(existing.id);
        } else {
          if (!date) {
            errors.push(`Linha ${line}: data inválida em ${doc.fullNumber}`);
            continue;
          }
          const cu = await this.customer(c, r, line, errors);
          if (!cu) continue;
          const [d] = await tx
            .insert(documents)
            .values({
              companyId: ctx.companyId,
              seriesId,
              documentType: doc.type,
              number: doc.number,
              fullNumber: doc.fullNumber,
              atcud: pick(r, 'atcud').slice(0, 100),
              status: 'N',
              date,
              dueDate: due,
              systemEntryDate: new Date(`${date}T12:00:00Z`),
              customerId: cu.id,
              customerName: cu.name,
              customerTaxId: cu.taxId,
              customerAddress: cu.address,
              customerPostalCode: cu.postalCode,
              customerCity: cu.city,
              customerCountry: cu.country,
              salespersonId: cu.salespersonId ?? null,
              grossTotal: s2(total),
              openAmount: s2(open),
              imported: true,
              notes: 'Importado dos documentos em aberto de outro programa',
              createdBy: user.id,
            })
            .returning({ id: documents.id });
          created++;
          seen.push(d.id);
        }
        totalOpen = totalOpen.plus(open);
      }
      // Substituir: os documentos importados que já não constam do ficheiro ficam pagos
      if (replace) {
        const stale = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.companyId, ctx.companyId), eq(documents.imported, true), sql`${documents.openAmount} <> 0`));
        const ids = stale.map((s) => s.id).filter((id) => !seen.includes(id));
        if (ids.length) {
          await tx.update(documents).set({ openAmount: '0.00' }).where(inArray(documents.id, ids));
          cleared = ids.length;
        }
      }
      customersCreated = c.created.customers;
    });
    return { rows: rows.length, created, updated, cleared, customersCreated, totalOpen: s2(totalOpen), errors };
  }
}

class HistoryImportDto {
  @IsString() @MaxLength(50_000_000) csv: string;
  /** Documentos em aberto: os importados que não constam do ficheiro passam a pagos */
  @IsOptional() @IsBoolean() replace?: boolean;
}

@Controller('import')
export class ImportHistoryController {
  constructor(private readonly svc: ImportHistoryService) {}

  @Roles('MANAGER') @Post('sales-history') salesHistory(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: HistoryImportDto) {
    return this.svc.salesHistory(c, u, dto.csv);
  }

  @Roles('MANAGER') @Post('open-items') openItems(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: HistoryImportDto) {
    return this.svc.openItems(c, u, dto.csv, !!dto.replace);
  }
}
