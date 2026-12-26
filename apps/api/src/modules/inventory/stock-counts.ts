import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, s2, s4, s6, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { companies, productFamilies, productLocations, products, stockCountLines, stockCounts, stockLevels, stockMovements, users, warehouses } from '../../database/schema';
import { buildTree, subtreeIds } from '../master-data/families';
import { compareLocation, locationLabel } from '../master-data/locations';
import { trainingMark } from '../sales/pdf.service';
import { InventoryService } from './inventory.service';
import { COUNT_REASONS, GAIN_CATEGORY, LOSS_CATEGORY } from './reasons';
import { software } from '../../common/software';

export class CreateCountDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsUUID() familyId?: string | null;
  @IsOptional() @IsString() @MaxLength(20) aisle?: string;
  /** Só artigos com stock no sistema (por omissão: todos os artigos com controlo de stock) */
  @IsOptional() @IsBoolean() onlyWithStock?: boolean;
  /** Só estes artigos (contagem rotativa) */
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) productIds?: string[];
  @IsOptional() @IsIn(['GERAL', 'ROTATIVO']) kind?: 'GERAL' | 'ROTATIVO';
  /** Contagem cega: não mostra o stock do sistema a quem conta */
  @IsOptional() @IsBoolean() blind?: boolean;
}

class CountLineDto {
  @IsUUID() id: string;
  @IsOptional() @IsNumberString() countedQty?: string | null;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsString() @MaxLength(200) notes?: string;
}
class SaveCountsDto {
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => CountLineDto) lines: CountLineDto[];
}
class AddLineDto {
  @IsUUID() productId: string;
}
class CloseDto {
  /** Artigos não contados contam como zero (por omissão ficam como estão) */
  @IsOptional() @IsBoolean() uncountedAsZero?: boolean;
  /** Responsável pelas faltas (contagem inferior ao stock) e se o valor lhe é imputado */
  @IsOptional() @IsUUID() responsibleId?: string | null;
  @IsOptional() @IsBoolean() chargeResponsible?: boolean;
}

const ALL_REASONS = new Set([...COUNT_REASONS.loss, ...COUNT_REASONS.gain]);

@Injectable()
export class StockCountsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string) {
    return this.db
      .select({
        id: stockCounts.id,
        year: stockCounts.year,
        number: stockCounts.number,
        date: stockCounts.date,
        description: stockCounts.description,
        status: stockCounts.status,
        warehouse: warehouses.code,
        lossValue: stockCounts.lossValue,
        gainValue: stockCounts.gainValue,
        lines: sql<number>`(select count(*)::int from ${stockCountLines} where ${stockCountLines.countId} = ${stockCounts.id})`,
        counted: sql<number>`(select count(*)::int from ${stockCountLines} where ${stockCountLines.countId} = ${stockCounts.id} and ${stockCountLines.countedQty} is not null)`,
      })
      .from(stockCounts)
      .innerJoin(warehouses, eq(warehouses.id, stockCounts.warehouseId))
      .where(eq(stockCounts.companyId, companyId))
      .orderBy(desc(stockCounts.year), desc(stockCounts.number));
  }

  async get(companyId: string, id: string) {
    const [c] = await this.db
      .select({ count: stockCounts, warehouse: warehouses.code, warehouseName: warehouses.name, familyName: productFamilies.name })
      .from(stockCounts)
      .innerJoin(warehouses, eq(warehouses.id, stockCounts.warehouseId))
      .leftJoin(productFamilies, eq(productFamilies.id, stockCounts.familyId))
      .where(and(eq(stockCounts.companyId, companyId), eq(stockCounts.id, id)));
    if (!c) throw notFound('Inventário');
    const rows = await this.db
      .select({ l: stockCountLines, averageCost: products.averageCost })
      .from(stockCountLines)
      .innerJoin(products, eq(products.id, stockCountLines.productId))
      .where(eq(stockCountLines.countId, id))
      .orderBy(asc(stockCountLines.sortOrder));
    // contagem cega: enquanto está aberta não se mostra o stock do sistema nem as diferenças
    const hide = c.count.blind && c.count.status === 'Aberto';
    return {
      ...c.count,
      warehouse: c.warehouse,
      warehouseName: c.warehouseName,
      familyName: c.familyName,
      lines: rows.map((r) => ({ ...r.l, averageCost: r.averageCost, ...(hide ? { systemQty: null, difference: null } : {}) })),
    };
  }

  private async open(companyId: string, id: string) {
    const [c] = await this.db
      .select()
      .from(stockCounts)
      .where(and(eq(stockCounts.companyId, companyId), eq(stockCounts.id, id)));
    if (!c) throw notFound('Inventário');
    if (c.status !== 'Aberto') throw bad(`O inventário ${c.year}/${c.number} já está ${c.status.toLowerCase()}`);
    return c;
  }

  /** Cria o inventário e as fichas de contagem com o stock do sistema neste momento, pela ordem das localizações. */
  async create(companyId: string, user: AuthUser, dto: CreateCountDto) {
    const wh = await this.inventory.getWarehouse(companyId, dto.warehouseId);
    const conds: SQL[] = [eq(products.companyId, companyId), eq(products.trackStock, true), eq(products.active, true)];
    if (dto.familyId) {
      const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
      const ids = subtreeIds(buildTree(fams), dto.familyId);
      if (!ids.length) throw notFound('Família');
      conds.push(inArray(products.familyId, ids));
    }
    if (dto.productIds?.length) conds.push(inArray(products.id, dto.productIds));
    const rows = await this.db
      .select({ p: products, qty: stockLevels.quantity, aisle: productLocations.aisle, rack: productLocations.rack, level: productLocations.level })
      .from(products)
      .leftJoin(stockLevels, and(eq(stockLevels.productId, products.id), eq(stockLevels.warehouseId, wh.id)))
      .leftJoin(productLocations, and(eq(productLocations.productId, products.id), eq(productLocations.warehouseId, wh.id)))
      .where(and(...conds));
    let list = rows.filter((r) => !dto.onlyWithStock || !dec(r.qty).isZero());
    if (dto.aisle?.trim()) list = list.filter((r) => (r.aisle ?? '').toLowerCase() === dto.aisle!.trim().toLowerCase());
    if (!list.length) throw bad('Não há artigos para contar com estes critérios');
    list.sort((a, b) => compareLocation(a, b) || a.p.code.localeCompare(b.p.code, 'pt', { numeric: true }));

    const date = dto.date || todayIso();
    const year = Number(date.slice(0, 4));
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'stockcount:' + companyId}))`);
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${stockCounts.number}), 0)::int` })
        .from(stockCounts)
        .where(and(eq(stockCounts.companyId, companyId), eq(stockCounts.year, year)));
      const [c] = await tx
        .insert(stockCounts)
        .values({
          companyId,
          year,
          number: n + 1,
          warehouseId: wh.id,
          date,
          description: dto.description?.trim() || 'Inventário',
          familyId: dto.familyId || null,
          aisle: dto.aisle?.trim() ?? '',
          kind: dto.kind ?? (dto.productIds?.length ? 'ROTATIVO' : 'GERAL'),
          blind: !!dto.blind,
          createdBy: user.id,
        })
        .returning();
      for (let i = 0; i < list.length; i += 500) {
        await tx.insert(stockCountLines).values(
          list.slice(i, i + 500).map((r, j) => ({
            countId: c.id,
            productId: r.p.id,
            productCode: r.p.code,
            description: r.p.description,
            unit: r.p.unit,
            location: locationLabel(r),
            sortOrder: i + j + 1,
            systemQty: s4(dec(r.qty)),
          })),
        );
      }
      await this.audit.log({ companyId, userId: user.id, action: 'CREATE', entity: 'stock_count', entityId: c.id, data: { number: `${year}/${n + 1}`, lines: list.length } }, tx);
      return c;
    });
  }

  /** Regista as quantidades contadas (pode ser feito várias vezes até fechar). */
  async saveCounts(companyId: string, id: string, dto: SaveCountsDto) {
    await this.open(companyId, id);
    await this.db.transaction(async (tx) => {
      for (const l of dto.lines) {
        if (l.countedQty != null && l.countedQty !== '' && dec(l.countedQty).lt(0)) throw bad('A quantidade contada não pode ser negativa');
        if (l.reason && !ALL_REASONS.has(l.reason)) throw bad(`Motivo inválido: ${l.reason}`);
        await tx
          .update(stockCountLines)
          .set({
            countedQty: l.countedQty == null || l.countedQty === '' ? null : s4(dec(l.countedQty)),
            ...(l.reason !== undefined ? { reason: l.reason } : {}),
            ...(l.notes !== undefined ? { notes: l.notes } : {}),
          })
          .where(and(eq(stockCountLines.countId, id), eq(stockCountLines.id, l.id)));
      }
    });
    return this.get(companyId, id);
  }

  /** Artigo encontrado na contagem que não estava na ficha. */
  async addLine(companyId: string, id: string, productId: string) {
    const c = await this.open(companyId, id);
    const [p] = await this.db
      .select()
      .from(products)
      .where(and(eq(products.companyId, companyId), eq(products.id, productId)));
    if (!p) throw notFound('Artigo');
    if (!p.trackStock) throw bad('Este artigo não tem controlo de stock');
    const [dup] = await this.db
      .select({ id: stockCountLines.id })
      .from(stockCountLines)
      .where(and(eq(stockCountLines.countId, id), eq(stockCountLines.productId, productId)));
    if (dup) throw bad(`${p.code} já está neste inventário`);
    const [lvl] = await this.db
      .select()
      .from(stockLevels)
      .where(and(eq(stockLevels.productId, productId), eq(stockLevels.warehouseId, c.warehouseId)));
    const [loc] = await this.db
      .select()
      .from(productLocations)
      .where(and(eq(productLocations.productId, productId), eq(productLocations.warehouseId, c.warehouseId)));
    const [{ max }] = await this.db
      .select({ max: sql<number>`coalesce(max(${stockCountLines.sortOrder}), 0)::int` })
      .from(stockCountLines)
      .where(eq(stockCountLines.countId, id));
    await this.db.insert(stockCountLines).values({
      countId: id,
      productId,
      productCode: p.code,
      description: p.description,
      unit: p.unit,
      location: locationLabel(loc),
      sortOrder: max + 1,
      systemQty: s4(dec(lvl?.quantity)),
    });
    return this.get(companyId, id);
  }

  /**
   * Fecha o inventário: a diferença entre o contado e o stock que o sistema tinha quando a ficha foi criada
   * entra como movimento de inventário (aumenta ou diminui o stock real), valorizada ao custo médio.
   */
  async close(companyId: string, user: AuthUser, id: string, dto: CloseDto) {
    const c = await this.open(companyId, id);
    const ref = `INV ${c.year}/${c.number}`;
    return this.db.transaction(async (tx) => {
      const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, id));
      if (!lines.some((l) => l.countedQty != null) && !dto.uncountedAsZero) throw bad('Ainda não há quantidades contadas');
      const prods = new Map(
        (
          await tx
            .select()
            .from(products)
            .where(
              inArray(
                products.id,
                lines.map((l) => l.productId),
              ),
            )
        ).map((p) => [p.id, p]),
      );
      let loss = dec(0);
      let gain = dec(0);
      for (const l of lines) {
        const counted = l.countedQty != null ? dec(l.countedQty) : dto.uncountedAsZero ? dec(0) : null;
        if (counted === null) continue;
        const diff = counted.minus(l.systemQty);
        const p = prods.get(l.productId);
        // faltas ao preço de compra (custo médio); sobras ao preço da última compra
        const avg = dec(p?.averageCost);
        const last = dec(p?.lastCost);
        const cost = diff.lt(0) ? (avg.gt(0) ? avg : last) : last.gt(0) ? last : avg;
        const reason = diff.isZero() ? '' : l.reason || 'Diferença de inventário';
        if (diff.lt(0) && reason !== 'Erro de registo' && !dto.responsibleId)
          throw bad(`${p?.code ?? ''}: a contagem é inferior ao stock. Indique o colaborador responsável pelas faltas`);
        if (!diff.isZero()) {
          await this.inventory.applyMovement(tx, {
            companyId,
            productId: l.productId,
            warehouseId: c.warehouseId,
            date: c.date,
            type: 'INV',
            quantity: diff,
            unitCost: cost,
            updateCost: diff.gt(0) && cost.gt(0),
            documentId: c.id,
            reference: ref,
            reason,
            notes: l.notes,
            userId: user.id,
            responsibleId: diff.lt(0) ? dto.responsibleId : null,
            chargeResponsible: dto.chargeResponsible,
          });
          if (diff.lt(0)) loss = loss.plus(diff.neg().mul(cost));
          else gain = gain.plus(diff.mul(cost));
        }
        await tx
          .update(stockCountLines)
          .set({ countedQty: s4(counted), difference: s4(diff), unitCost: s6(cost), reason })
          .where(eq(stockCountLines.id, l.id));
      }
      await tx
        .update(stockCounts)
        .set({ status: 'Fechado', lossValue: s2(loss), gainValue: s2(gain), closedAt: new Date(), closedBy: user.id })
        .where(eq(stockCounts.id, id));
      await this.audit.log({ companyId, userId: user.id, action: 'CLOSE', entity: 'stock_count', entityId: id, data: { ref, loss: s2(loss), gain: s2(gain) } }, tx);
      return { loss: s2(loss), gain: s2(gain) };
    });
  }

  async cancel(companyId: string, user: AuthUser, id: string) {
    await this.open(companyId, id);
    await this.db.update(stockCounts).set({ status: 'Anulado' }).where(eq(stockCounts.id, id));
    await this.audit.log({ companyId, userId: user.id, action: 'CANCEL', entity: 'stock_count', entityId: id });
    return { ok: true };
  }

  /**
   * Resumo de quebras e sobras de um período, para a contabilidade:
   * saídas manuais com motivo de perda e diferenças de inventário, agrupadas por motivo, categoria e artigo.
   */
  async losses(companyId: string, f: { from: string; to: string; warehouseId?: string }) {
    const lossReasons = Object.keys(LOSS_CATEGORY);
    const conds: SQL[] = [eq(stockMovements.companyId, companyId), gte(stockMovements.date, f.from), lte(stockMovements.date, f.to)];
    if (f.warehouseId) conds.push(eq(stockMovements.warehouseId, f.warehouseId));
    const rows = await this.db
      .select({
        date: stockMovements.date,
        type: stockMovements.type,
        reason: stockMovements.reason,
        quantity: stockMovements.quantity,
        unitCost: stockMovements.unitCost,
        reference: stockMovements.reference,
        notes: stockMovements.notes,
        responsible: stockMovements.responsibleName,
        charged: stockMovements.chargeResponsible,
        code: products.code,
        description: products.description,
        unit: products.unit,
        family: products.family,
        warehouse: warehouses.code,
      })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
      .where(
        and(
          ...conds,
          sql`(${stockMovements.type} = 'INV' or (${stockMovements.type} in ('OUT', 'ADJUST') and ${inArray(stockMovements.reason, lossReasons)}) or (${stockMovements.type} = 'ADJUST' and ${stockMovements.reason} <> 'Stock inicial'))`,
        ),
      )
      .orderBy(asc(stockMovements.date));
    const items = rows.map((r) => {
      const q = dec(r.quantity);
      const value = q.abs().mul(dec(r.unitCost));
      const isGain = q.gt(0);
      const cat = isGain
        ? GAIN_CATEGORY
        : r.charged
          ? { category: 'Imputado ao responsável', account: '278' }
          : (LOSS_CATEGORY[r.reason] ?? { category: 'Outras perdas', account: '6848' });
      return { ...r, kind: isGain ? 'Sobra' : 'Perda', category: cat.category, account: cat.account, value: s2(value) };
    });
    const group = (key: (i: (typeof items)[number]) => string) => {
      const m = new Map<string, { key: string; kind: string; account: string; quantity: number; value: number; count: number }>();
      for (const i of items) {
        const k = `${i.kind}|${key(i)}`;
        const g = m.get(k) ?? { key: key(i), kind: i.kind, account: i.account, quantity: 0, value: 0, count: 0 };
        g.quantity += Math.abs(Number(i.quantity));
        g.value += Number(i.value);
        g.count++;
        m.set(k, g);
      }
      return [...m.values()].map((g) => ({ ...g, value: g.value.toFixed(2) })).sort((a, b) => a.kind.localeCompare(b.kind) || Number(b.value) - Number(a.value));
    };
    const total = (kind: string) =>
      items
        .filter((i) => i.kind === kind)
        .reduce((s, i) => s + Number(i.value), 0)
        .toFixed(2);
    return {
      from: f.from,
      to: f.to,
      items,
      byCategory: group((i) => i.category),
      byReason: group((i) => i.reason || '(sem motivo)'),
      byResponsible: group((i) => (i.kind === 'Perda' ? `${i.responsible || '(sem responsável)'}${i.charged ? ' · imputado' : ''}` : 'Sobras')),
      chargedTotal: items
        .filter((i) => i.charged)
        .reduce((a, i) => a + Number(i.value), 0)
        .toFixed(2),
      lossTotal: total('Perda'),
      gainTotal: total('Sobra'),
    };
  }

  /** Fichas de contagem em PDF (com ou sem o stock do sistema). */
  async sheet(companyId: string, id: string, showStock: boolean): Promise<Buffer> {
    const c = await this.get(companyId, id);
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    const [author] = c.createdBy ? await this.db.select({ name: users.name }).from(users).where(eq(users.id, c.createdBy)) : [];
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true, info: { Title: `Inventário ${c.year}/${c.number}`, Producer: software().name } });
      const chunks: Buffer[] = [];
      doc.on('data', (b) => chunks.push(b));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const cols = [
        { k: 'Localização', w: 78 },
        { k: 'Código', w: 70 },
        { k: 'Descrição', w: showStock ? 175 : 225 },
        { k: 'Un.', w: 30 },
        ...(showStock ? [{ k: 'Sistema', w: 50 }] : []),
        { k: 'Contado', w: 60 },
        { k: 'Observações', w: 60 },
      ];
      const header = () => {
        doc.fillColor('#2f3a1a').font('Helvetica-Bold').fontSize(14).text(`Ficha de contagem · Inventário ${c.year}/${c.number}`, 36, 34);
        doc.font('Helvetica').fontSize(8.5).fillColor('#5c6670');
        const scope = [c.familyName && `Família: ${c.familyName}`, c.aisle && `Corredor: ${c.aisle}`].filter(Boolean).join(' · ');
        doc.text(
          `${co.name} · Armazém ${c.warehouse} – ${c.warehouseName} · ${c.date.split('-').reverse().join('/')}${scope ? ` · ${scope}` : ''}${c.description && c.description !== 'Inventário' ? ` · ${c.description}` : ''}`,
          36,
          52,
          { width: 523 },
        );
        const y = 70;
        doc.rect(36, y, 523, 16).fill('#5f6f2a');
        doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8);
        let x = 36;
        for (const col of cols) {
          doc.text(col.k, x + 3, y + 4.5, { width: col.w - 6, align: ['Sistema', 'Contado'].includes(col.k) ? 'right' : 'left', lineBreak: false });
          x += col.w;
        }
        doc.y = y + 20;
      };
      header();
      doc.font('Helvetica').fontSize(8.5);
      c.lines.forEach((l, i) => {
        const h = Math.max(doc.heightOfString(l.description, { width: cols[2].w - 6 }), 10) + 9;
        if (doc.y + h > 780) {
          doc.addPage();
          header();
          doc.font('Helvetica').fontSize(8.5);
        }
        const y = doc.y;
        if (i % 2) doc.rect(36, y - 3, 523, h).fill('#f6f7f0');
        doc.fillColor('#222');
        const vals = [
          l.location || '—',
          l.productCode,
          l.description,
          l.unit,
          ...(showStock ? [Number(l.systemQty).toLocaleString('pt-PT', { maximumFractionDigits: 3 })] : []),
          '',
          '',
        ];
        let x = 36;
        cols.forEach((col, j) => {
          if (col.k === 'Contado')
            doc
              .rect(x + 4, y - 1, col.w - 8, h - 5)
              .lineWidth(0.6)
              .strokeColor('#9aa48a')
              .stroke();
          else doc.fillColor('#222').text(vals[j], x + 3, y + 1, { width: col.w - 6, align: col.k === 'Sistema' ? 'right' : 'left' });
          x += col.w;
        });
        doc.y = y + h;
      });
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        if (co.isSandbox) trainingMark(doc);
        doc.page.margins.bottom = 0;
        doc.font('Helvetica').fontSize(8).fillColor('#5c6670');
        doc.text('Contado por: ____________________   Conferido por: ____________________   Data: ___/___/______', 36, 792, { width: 523, lineBreak: false });
        doc.text(`Inventário ${c.year}/${c.number}${author ? ` · criado por ${author.name}` : ''} · página ${i - range.start + 1} de ${range.count}`, 36, 806, {
          width: 523,
          align: 'right',
          lineBreak: false,
        });
      }
      doc.end();
    });
  }
}

@Controller('inventory')
export class StockCountsController {
  constructor(private readonly svc: StockCountsService) {}

  @Get('counts') list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Get('losses') losses(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('warehouseId') warehouseId?: string) {
    const today = todayIso();
    return this.svc.losses(c.companyId, { from: from || `${today.slice(0, 4)}-01-01`, to: to || today, warehouseId: warehouseId || undefined });
  }
  @Get('counts/:id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get('counts/:id/sheet') async sheet(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('stock') stock: string, @Res() res: Response) {
    const buf = await this.svc.sheet(c.companyId, id, stock === '1');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="ficha_contagem.pdf"');
    res.send(buf);
  }
  @Roles('MANAGER') @Post('counts') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CreateCountDto) {
    return this.svc.create(c.companyId, u, dto);
  }
  @Put('counts/:id/lines') save(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCountsDto) {
    return this.svc.saveCounts(c.companyId, id, dto);
  }
  @Post('counts/:id/lines') addLine(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddLineDto) {
    return this.svc.addLine(c.companyId, id, dto.productId);
  }
  @Roles('MANAGER') @Post('counts/:id/close') close(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseDto) {
    return this.svc.close(c.companyId, u, id, dto);
  }
  @Roles('MANAGER') @Post('counts/:id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(c.companyId, u, id);
  }
}
