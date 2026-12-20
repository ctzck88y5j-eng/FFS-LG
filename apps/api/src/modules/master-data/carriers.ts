import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { carriers, documentLines, documents, products, warehouses } from '../../database/schema';
import { DELIVERY_STATUS } from '../sales/fiscal/document-types';
import { isValidTaxId } from '../sales/fiscal/nif';
import { parseCsv } from './import';

export class CarrierDto {
  @IsString() @Length(2, 200) name: string;
  @IsOptional() @IsString() @MaxLength(20) taxId?: string;
  @IsOptional() @IsBoolean() isOperator?: boolean;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(40) accountCode?: string;
  @IsOptional() @IsString() @MaxLength(300) trackingUrl?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class ExportDto {
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) ids?: string[];
  /** Reenviar também as já enviadas */
  @IsOptional() @IsBoolean() includeSent?: boolean;
}

class ImportDto {
  @IsString() @MaxLength(5_000_000) csv: string;
}

class DocCarrierDto {
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) trackingNumber?: string;
}

/** Documentos que o operador pode expedir: guias e faturas com saída de mercadoria */
const SHIP_TYPES = ['GT', 'GR', 'GD', 'GA', 'FT', 'FS', 'FR'];

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Estado indicado pelo operador → estado de entrega do programa */
export function mapCarrierStatus(raw: string): keyof typeof DELIVERY_STATUS | null {
  const s = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!s) return null;
  if (/nao entreg|falh|devolv|recusad|ausente|incidenc|failed|returned/.test(s)) return 'FAILED';
  if (/entreg|delivered|conclu/.test(s)) return 'DELIVERED';
  if (/transit|expedid|recolhid|em distrib|saiu|shipped|picked/.test(s)) return 'IN_TRANSIT';
  if (/pendent|preparac|aguard|pending/.test(s)) return 'PENDING';
  return null;
}

@Injectable()
export class CarriersService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  list(companyId: string, all = false) {
    const conds = [eq(carriers.companyId, companyId)];
    if (!all) conds.push(eq(carriers.active, true));
    return this.db
      .select()
      .from(carriers)
      .where(and(...conds))
      .orderBy(asc(carriers.name));
  }

  async get(companyId: string, id: string) {
    const [c] = await this.db
      .select()
      .from(carriers)
      .where(and(eq(carriers.companyId, companyId), eq(carriers.id, id)));
    if (!c) throw notFound('Transportador');
    return c;
  }

  private clean(dto: CarrierDto) {
    const taxId = (dto.taxId ?? '').replace(/\s/g, '');
    if (taxId && /^\d{9}$/.test(taxId) && !isValidTaxId(taxId)) throw bad('NIF do transportador inválido');
    return { ...dto, name: dto.name.trim(), taxId };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: CarrierDto) {
    const [c] = await this.db
      .insert(carriers)
      .values({ ...this.clean(dto), companyId: ctx.companyId } as never)
      .onConflictDoNothing()
      .returning();
    if (!c) throw bad(`Já existe o transportador ${dto.name}`);
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'carrier', entityId: c.id, data: { name: c.name } });
    return c;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: CarrierDto) {
    await this.get(ctx.companyId, id);
    const [c] = await this.db
      .update(carriers)
      .set(this.clean(dto) as never)
      .where(eq(carriers.id, id))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'carrier', entityId: id });
    return c;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.get(ctx.companyId, id);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.carrierId, id));
    await this.db.update(warehouses).set({ carrierId: null }).where(eq(warehouses.carrierId, id));
    if (n > 0) {
      await this.db.update(carriers).set({ active: false }).where(eq(carriers.id, id));
      return { deactivated: true };
    }
    await this.db.delete(carriers).where(eq(carriers.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'carrier', entityId: id });
    return { deleted: true };
  }

  /** Documentos atribuídos ao operador, por enviar (ou todos os recentes) */
  async pending(companyId: string, carrierId: string, includeSent = false) {
    await this.get(companyId, carrierId);
    const conds = [eq(documents.companyId, companyId), eq(documents.carrierId, carrierId), eq(documents.status, 'N'), inArray(documents.documentType, SHIP_TYPES)];
    if (!includeSent) conds.push(isNull(documents.sentToCarrierAt));
    return this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        documentType: documents.documentType,
        date: documents.date,
        customerName: documents.customerName,
        siteName: documents.siteName,
        shipTo: documents.shipTo,
        weightKg: documents.weightKg,
        atDocCodeId: documents.atDocCodeId,
        trackingNumber: documents.trackingNumber,
        deliveryStatus: documents.deliveryStatus,
        sentToCarrierAt: documents.sentToCarrierAt,
      })
      .from(documents)
      .where(and(...conds))
      .orderBy(desc(documents.date), desc(documents.fullNumber))
      .limit(500);
  }

  /** Ficheiro para o operador (CSV, uma linha por artigo) e marca os documentos como enviados */
  async export(ctx: CompanyContext, user: AuthUser, carrierId: string, dto: ExportDto) {
    const carrier = await this.get(ctx.companyId, carrierId);
    const conds = [eq(documents.companyId, ctx.companyId), eq(documents.carrierId, carrierId), eq(documents.status, 'N'), inArray(documents.documentType, SHIP_TYPES)];
    if (dto.ids?.length) conds.push(inArray(documents.id, dto.ids));
    else if (!dto.includeSent) conds.push(isNull(documents.sentToCarrierAt));
    const docs = await this.db
      .select()
      .from(documents)
      .where(and(...conds))
      .orderBy(asc(documents.date), asc(documents.fullNumber));
    if (!docs.length) throw bad('Não há documentos para enviar a este operador');
    const lines = await this.db
      .select({ l: documentLines, weightKg: products.weightKg })
      .from(documentLines)
      .leftJoin(products, eq(products.id, documentLines.productId))
      .where(
        inArray(
          documentLines.documentId,
          docs.map((d) => d.id),
        ),
      )
      .orderBy(asc(documentLines.lineNumber));
    const whs = await this.db.select().from(warehouses).where(eq(warehouses.companyId, ctx.companyId));
    const whName = new Map(whs.map((w) => [w.id, w.code]));
    const head = [
      'Conta cliente',
      'Documento',
      'Tipo',
      'Data',
      'Início transporte',
      'Código AT',
      'ATCUD',
      'Destinatário',
      'NIF',
      'Local de entrega',
      'Morada descarga',
      'Código postal',
      'Localidade',
      'País',
      'Armazém',
      'Linha',
      'Código artigo',
      'Descrição',
      'Quantidade',
      'Unidade',
      'Peso (kg)',
      'Peso documento (kg)',
      'Observações',
    ];
    const out: string[] = [head.join(';')];
    for (const d of docs) {
      const to = (d.shipTo ?? {}) as { address?: string; postalCode?: string; city?: string; country?: string };
      for (const { l, weightKg } of lines.filter((x) => x.l.documentId === d.id)) {
        out.push(
          [
            carrier.accountCode,
            d.fullNumber,
            d.documentType,
            d.date,
            d.movementStartTime ? d.movementStartTime.toISOString().slice(0, 16).replace('T', ' ') : '',
            d.atDocCodeId ?? '',
            d.atcud,
            d.customerName,
            d.customerTaxId,
            d.siteName,
            to.address ?? d.customerAddress,
            to.postalCode ?? d.customerPostalCode,
            to.city ?? d.customerCity,
            to.country ?? d.customerCountry,
            d.warehouseId ? (whName.get(d.warehouseId) ?? '') : '',
            l.lineNumber,
            l.productCode,
            l.description,
            String(Number(l.quantity)).replace('.', ','),
            l.unit,
            (Number(l.quantity) * Number(weightKg ?? 0)).toFixed(2).replace('.', ','),
            String(d.weightKg).replace('.', ','),
            (d.notes ?? '').replace(/\s+/g, ' ').slice(0, 300),
          ]
            .map(csvCell)
            .join(';'),
        );
      }
    }
    const now = new Date();
    await this.db
      .update(documents)
      .set({ sentToCarrierAt: now })
      .where(
        inArray(
          documents.id,
          docs.map((d) => d.id),
        ),
      );
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'EXPORT',
      entity: 'carrier',
      entityId: carrierId,
      data: { documents: docs.map((d) => d.fullNumber) },
    });
    const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    return {
      filename: `expedicoes_${carrier.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')}_${stamp}.csv`,
      csv: '\ufeff' + out.join('\r\n') + '\r\n',
      documents: docs.length,
      lines: out.length - 1,
      email: carrier.email,
    };
  }

  /** Estados devolvidos pelo operador: Documento; Estado; Seguimento; Data; Observações */
  async importStatus(ctx: CompanyContext, user: AuthUser, carrierId: string, dto: ImportDto) {
    await this.get(ctx.companyId, carrierId);
    const rows = parseCsv(dto.csv);
    if (!rows.length) throw bad('Ficheiro vazio');
    const pick = (r: Record<string, string>, ...keys: string[]) => keys.map((k) => r[k]).find((v) => v !== undefined && v !== '') ?? '';
    const byDoc = new Map<string, { status: string | null; tracking: string; date: string; notes: string }>();
    const unknown: string[] = [];
    for (const r of rows) {
      const doc = pick(r, 'documento', 'doc', 'guia', 'referencia', 'numero', 'document');
      if (!doc) continue;
      const rawStatus = pick(r, 'estado', 'status', 'situacao');
      const status = mapCarrierStatus(rawStatus);
      if (rawStatus && !status) unknown.push(`${doc}: «${rawStatus}»`);
      // várias linhas por documento: fica a última informação
      byDoc.set(doc.trim(), {
        status,
        tracking: pick(r, 'seguimento', 'tracking', 'trackingnumber', 'codigoseguimento', 'expedicao'),
        date: pick(r, 'data', 'date', 'dataentrega'),
        notes: pick(r, 'observacoes', 'notas', 'obs', 'notes'),
      });
    }
    const docs = await this.db
      .select({ id: documents.id, fullNumber: documents.fullNumber, deliveryStatus: documents.deliveryStatus, deliveryNotes: documents.deliveryNotes })
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), inArray(documents.fullNumber, [...byDoc.keys()])));
    const found = new Map(docs.map((d) => [d.fullNumber, d]));
    let updated = 0;
    const notFoundDocs: string[] = [];
    for (const [num, v] of byDoc) {
      const d = found.get(num);
      if (!d) {
        notFoundDocs.push(num);
        continue;
      }
      const set: Record<string, unknown> = {};
      if (v.tracking) set.trackingNumber = v.tracking.slice(0, 60);
      if (v.status && v.status !== d.deliveryStatus) {
        set.deliveryStatus = v.status;
        if (v.status === 'DELIVERED') {
          const dt = /^\d{4}-\d{2}-\d{2}/.test(v.date)
            ? new Date(v.date)
            : /^\d{2}[/-]\d{2}[/-]\d{4}/.test(v.date)
              ? new Date(`${v.date.slice(6, 10)}-${v.date.slice(3, 5)}-${v.date.slice(0, 2)}`)
              : new Date();
          set.deliveredAt = isNaN(dt.getTime()) ? new Date() : dt;
        }
      }
      if (v.notes) set.deliveryNotes = [d.deliveryNotes, `Operador: ${v.notes}`].filter(Boolean).join('\n').slice(0, 2000);
      if (Object.keys(set).length) {
        await this.db.update(documents).set(set).where(eq(documents.id, d.id));
        updated++;
      }
    }
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'IMPORT', entity: 'carrier', entityId: carrierId, data: { updated, notFound: notFoundDocs.length } });
    return { rows: rows.length, documents: byDoc.size, updated, notFound: notFoundDocs, unknownStatus: unknown };
  }

  /** Atribuir ou mudar o transportador e o código de seguimento depois da emissão */
  async setDocCarrier(ctx: CompanyContext, user: AuthUser, docId: string, dto: DocCarrierDto) {
    const [d] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, docId)));
    if (!d) throw notFound('Documento');
    const set: Record<string, unknown> = {};
    if (dto.carrierId !== undefined && dto.carrierId !== d.carrierId) {
      if (d.sentToCarrierAt) throw bad('O documento já foi enviado ao operador: não é possível mudar o transportador');
      const c = dto.carrierId ? await this.get(ctx.companyId, dto.carrierId) : null;
      Object.assign(set, { carrierId: c?.id ?? null, carrierName: c?.name ?? '', carrierTaxId: c?.taxId ?? '' });
    }
    if (dto.trackingNumber !== undefined) set.trackingNumber = dto.trackingNumber.trim().slice(0, 60);
    if (!Object.keys(set).length) return d;
    const [r] = await this.db.update(documents).set(set).where(eq(documents.id, docId)).returning();
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'UPDATE',
      entity: 'document',
      entityId: docId,
      data: { carrier: r.carrierName, tracking: r.trackingNumber },
    });
    return r;
  }
}

@Controller('carriers')
export class CarriersController {
  constructor(private readonly svc: CarriersService) {}
  @Get() list(@Company() c: CompanyContext, @Query('all') all?: string) {
    return this.svc.list(c.companyId, all === '1');
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CarrierDto) {
    return this.svc.create(c, u, dto);
  }
  @Put('documents/:id') setDoc(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DocCarrierDto) {
    return this.svc.setDocCarrier(c, u, id, dto);
  }
  @Get('pending/:id') pending(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('all') all?: string) {
    return this.svc.pending(c.companyId, id, all === '1');
  }
  @Post('export/:id') export(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExportDto) {
    return this.svc.export(c, u, id, dto);
  }
  @Post('import/:id') import(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ImportDto) {
    return this.svc.importStatus(c, u, id, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CarrierDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
}
