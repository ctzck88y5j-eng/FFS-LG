import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { attachments, companies, customers, leads, proposals, proposalTemplates, users } from '../../database/schema';
import { computeTotals } from '../sales/fiscal/totals';
import { trainingMark } from '../sales/pdf.service';
import { software } from '../../common/software';

export const FOLDERS = ['documentos', 'propostas'] as const;
export const PROPOSAL_STATUS = ['Rascunho', 'Enviada', 'Aceite', 'Recusada'] as const;
const MAX_FILE = 15 * 1024 * 1024;

class OwnerQuery {
  customerId?: string;
  leadId?: string;
}

export class AttachmentDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsIn(FOLDERS) folder: (typeof FOLDERS)[number];
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() @MaxLength(100) mimeType?: string;
  /** Conteúdo em base64 (até 15 MB) */
  @IsString() @MaxLength(21_000_000) data: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsDateString() expiresAt?: string | null;
}

export class AttachmentUpdateDto {
  @IsOptional() @IsIn(FOLDERS) folder?: (typeof FOLDERS)[number];
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsDateString() expiresAt?: string | null;
}

export class ProposalLineDto {
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsString() @Length(1, 200) description: string;
  @IsOptional() @IsString() @MaxLength(10) unit?: string;
  @IsNumberString() quantity: string;
  @IsNumberString() unitPrice: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() discount2Pct?: string;
  @IsNumberString() taxPercentage: string;
}

export class ProposalDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsDateString() date: string;
  @IsOptional() @IsDateString() validUntil?: string | null;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) intro?: string;
  @IsOptional() @IsString() @MaxLength(5000) conditions?: string;
  @IsOptional() @IsString() @MaxLength(3000) closing?: string;
  @IsOptional() @IsIn(PROPOSAL_STATUS) status?: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ProposalLineDto) lines: ProposalLineDto[];
}

export class TemplateDto {
  @IsString() @MaxLength(200) title: string;
  @IsString() @MaxLength(5000) intro: string;
  @IsString() @MaxLength(5000) conditions: string;
  @IsString() @MaxLength(3000) closing: string;
  @IsInt() @Min(0) @Max(365) validityDays: number;
}

export const DEFAULT_TEMPLATE = {
  title: 'Proposta comercial',
  intro: 'Exmos. Senhores,\n\nNa sequência do contacto estabelecido, temos o prazer de apresentar a nossa proposta para {cliente}, com os artigos e condições indicados abaixo.',
  conditions:
    'Preços sem IVA; acresce IVA à taxa legal em vigor.\nPagamento: {prazo}.\nEntrega: até 48 horas após a confirmação da encomenda.\nValidade da proposta: até {validade}.',
  closing: 'Ficamos ao dispor para qualquer esclarecimento.\n\nCom os melhores cumprimentos,',
  validityDays: 30,
};

const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** Substitui {cliente}, {validade} e {prazo} nos textos do modelo. */
export const fillTemplate = (text: string, v: { cliente: string; validade: string; prazo: string }) =>
  text.replace(/\{(cliente|validade|prazo)\}/g, (_, k: keyof typeof v) => v[k]);

type Line = {
  productId?: string | null;
  code?: string;
  description: string;
  unit?: string;
  quantity: string;
  unitPrice: string;
  discountPct?: string;
  discount2Pct?: string;
  taxPercentage: string;
};

/** Totais da proposta (mesmo cálculo dos documentos de venda, com 2 descontos em cascata) */
export function proposalTotals(lines: Line[]) {
  const t = computeTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountPct: l.discountPct ?? 0,
      discount2Pct: l.discount2Pct ?? 0,
      taxPercentage: l.taxPercentage,
      taxCode: 'P',
      taxRegion: 'PT',
    })),
  );
  return { totals: t, lines: lines.map((l, i) => ({ ...l, netAmount: t.lines[i].netAmount.toFixed(2) })) };
}

@Injectable()
export class ProposalsService {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Confirma que o cliente ou prospeto pertence à empresa e devolve nome, morada e prazo. */
  private async owner(companyId: string, o: OwnerQuery) {
    if (!!o.customerId === !!o.leadId) throw bad('Indique o cliente ou o prospeto');
    if (o.customerId) {
      const [c] = await this.db
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, companyId), eq(customers.id, o.customerId)));
      if (!c) throw notFound('Cliente');
      return {
        customerId: c.id,
        leadId: null,
        name: c.name,
        info: [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), c.taxId && c.taxId !== '999999990' ? `NIF ${c.taxId}` : ''].filter(Boolean).join('\n'),
        terms: c.paymentTermsDays,
      };
    }
    const [l] = await this.db
      .select()
      .from(leads)
      .where(and(eq(leads.companyId, companyId), eq(leads.id, o.leadId!)));
    if (!l) throw notFound('Prospeto');
    return {
      customerId: l.convertedCustomerId,
      leadId: l.id,
      name: l.name,
      info: [l.address, l.city, l.taxId ? `NIF ${l.taxId}` : ''].filter(Boolean).join('\n'),
      terms: null as number | null,
    };
  }

  private where(companyId: string, table: typeof attachments | typeof proposals, o: OwnerQuery) {
    if (o.customerId) return and(eq(table.companyId, companyId), eq(table.customerId, o.customerId));
    if (o.leadId) return and(eq(table.companyId, companyId), eq(table.leadId, o.leadId));
    throw bad('Indique o cliente ou o prospeto');
  }

  // ───────── anexos ─────────
  listAttachments(companyId: string, o: OwnerQuery, folder?: string) {
    const conds = [this.where(companyId, attachments, o)!];
    if (folder) conds.push(eq(attachments.folder, folder));
    return this.db
      .select({
        id: attachments.id,
        folder: attachments.folder,
        name: attachments.name,
        mimeType: attachments.mimeType,
        size: attachments.size,
        description: attachments.description,
        expiresAt: attachments.expiresAt,
        createdAt: attachments.createdAt,
        uploadedBy: users.name,
      })
      .from(attachments)
      .leftJoin(users, eq(users.id, attachments.uploadedBy))
      .where(and(...conds))
      .orderBy(desc(attachments.createdAt));
  }

  async addAttachment(companyId: string, user: AuthUser, dto: AttachmentDto) {
    const o = await this.owner(companyId, dto);
    const data = Buffer.from(dto.data.replace(/^data:[^,]*,/, ''), 'base64');
    if (!data.length) throw bad('Ficheiro vazio');
    if (data.length > MAX_FILE) throw bad('Ficheiro demasiado grande (máximo 15 MB)');
    const [r] = await this.db
      .insert(attachments)
      .values({
        companyId,
        customerId: o.customerId,
        leadId: o.leadId,
        folder: dto.folder,
        name: dto.name.replace(/[\\/]/g, '_'),
        mimeType: dto.mimeType || 'application/octet-stream',
        size: data.length,
        description: dto.description ?? '',
        expiresAt: dto.expiresAt || null,
        data,
        uploadedBy: user.id,
      })
      .returning({ id: attachments.id });
    return r;
  }

  async file(companyId: string, id: string) {
    const [a] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.companyId, companyId), eq(attachments.id, id)));
    if (!a) throw notFound('Anexo');
    return a;
  }

  async updateAttachment(companyId: string, id: string, dto: AttachmentUpdateDto) {
    const [r] = await this.db
      .update(attachments)
      .set({
        ...(dto.folder ? { folder: dto.folder } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.expiresAt !== undefined ? { expiresAt: dto.expiresAt || null } : {}),
      })
      .where(and(eq(attachments.companyId, companyId), eq(attachments.id, id)))
      .returning({ id: attachments.id });
    if (!r) throw notFound('Anexo');
    return r;
  }

  async removeAttachment(companyId: string, id: string) {
    const r = await this.db
      .delete(attachments)
      .where(and(eq(attachments.companyId, companyId), eq(attachments.id, id)))
      .returning({ id: attachments.id });
    if (!r.length) throw notFound('Anexo');
    return { deleted: true };
  }

  // ───────── formulário-tipo ─────────
  async template(companyId: string) {
    const [t] = await this.db.select().from(proposalTemplates).where(eq(proposalTemplates.companyId, companyId));
    return t ?? { companyId, ...DEFAULT_TEMPLATE };
  }

  async saveTemplate(companyId: string, dto: TemplateDto) {
    await this.db
      .insert(proposalTemplates)
      .values({ companyId, ...dto })
      .onConflictDoUpdate({ target: proposalTemplates.companyId, set: dto });
    return this.template(companyId);
  }

  /** Nova proposta já preenchida com o formulário-tipo e os dados do cliente/prospeto (não grava). */
  async draft(companyId: string, o: OwnerQuery) {
    const w = await this.owner(companyId, o);
    const t = await this.template(companyId);
    const date = todayIso();
    const validUntil = t.validityDays ? addDays(date, t.validityDays) : null;
    const v = { cliente: w.name, validade: validUntil ? dmy(validUntil) : 'a combinar', prazo: w.terms ? `${w.terms} dias` : 'a combinar' };
    return {
      customerId: o.customerId ?? null,
      leadId: o.leadId ?? null,
      recipientName: w.name,
      date,
      validUntil,
      title: t.title,
      intro: fillTemplate(t.intro, v),
      conditions: fillTemplate(t.conditions, v),
      closing: fillTemplate(t.closing, v),
      status: 'Rascunho',
      lines: [],
    };
  }

  // ───────── propostas ─────────
  list(companyId: string, o: OwnerQuery) {
    return this.db
      .select({
        id: proposals.id,
        year: proposals.year,
        number: proposals.number,
        date: proposals.date,
        validUntil: proposals.validUntil,
        title: proposals.title,
        status: proposals.status,
        netTotal: proposals.netTotal,
        grossTotal: proposals.grossTotal,
        recipientName: proposals.recipientName,
      })
      .from(proposals)
      .where(this.where(companyId, proposals, o))
      .orderBy(desc(proposals.year), desc(proposals.number));
  }

  async get(companyId: string, id: string) {
    const [p] = await this.db
      .select()
      .from(proposals)
      .where(and(eq(proposals.companyId, companyId), eq(proposals.id, id)));
    if (!p) throw notFound('Proposta');
    return p;
  }

  private prepare(dto: ProposalDto) {
    for (const [i, l] of dto.lines.entries()) {
      if (dec(l.quantity).lte(0)) throw bad(`Linha ${i + 1}: quantidade tem de ser positiva`);
      if (dec(l.unitPrice).lt(0)) throw bad(`Linha ${i + 1}: preço não pode ser negativo`);
      for (const d of [l.discountPct, l.discount2Pct]) if (dec(d).lt(0) || dec(d).gt(100)) throw bad(`Linha ${i + 1}: desconto inválido`);
    }
    const { totals, lines } = proposalTotals(dto.lines);
    return {
      date: dto.date,
      validUntil: dto.validUntil || null,
      title: dto.title ?? '',
      intro: dto.intro ?? '',
      conditions: dto.conditions ?? '',
      closing: dto.closing ?? '',
      status: dto.status ?? 'Rascunho',
      lines,
      netTotal: totals.netTotal.toFixed(2),
      taxTotal: totals.taxTotal.toFixed(2),
      grossTotal: totals.grossTotal.toFixed(2),
    };
  }

  async create(companyId: string, user: AuthUser, dto: ProposalDto) {
    const w = await this.owner(companyId, dto);
    const data = this.prepare(dto);
    const year = Number(dto.date.slice(0, 4));
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'proposal:' + companyId}))`);
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${proposals.number}), 0)::int` })
        .from(proposals)
        .where(and(eq(proposals.companyId, companyId), eq(proposals.year, year)));
      const [p] = await tx
        .insert(proposals)
        .values({ ...data, companyId, year, number: n + 1, customerId: w.customerId, leadId: w.leadId, recipientName: w.name, recipientInfo: w.info, createdBy: user.id })
        .returning();
      return p;
    });
  }

  async update(companyId: string, id: string, dto: ProposalDto) {
    const cur = await this.get(companyId, id);
    const data = this.prepare(dto);
    const [p] = await this.db
      .update(proposals)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(proposals.id, cur.id))
      .returning();
    return p;
  }

  async remove(companyId: string, id: string) {
    await this.get(companyId, id);
    await this.db.delete(proposals).where(eq(proposals.id, id));
    return { deleted: true };
  }

  // ───────── PDF ─────────
  async pdf(companyId: string, id: string): Promise<{ name: string; buffer: Buffer }> {
    const p = await this.get(companyId, id);
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    const [author] = p.createdBy ? await this.db.select({ name: users.name }).from(users).where(eq(users.id, p.createdBy)) : [];
    const buffer = await renderProposal(c, p, author?.name ?? '');
    return { name: `proposta_${p.year}-${p.number}.pdf`, buffer };
  }
}

const GREEN = '#5f6f2a';
const DARK = '#2f3a1a';
const GREY = '#5c6670';
const LIGHT = '#eef1e4';
const eur = (v: unknown) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v)) + ' €';
const num = (v: unknown, d = 2) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: d }).format(Number(v));

/** PDF da proposta: cabeçalho da empresa, destinatário, texto de abertura, artigos, totais, condições e fecho. */
export function renderProposal(c: typeof companies.$inferSelect, p: typeof proposals.$inferSelect, author: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `Proposta ${p.year}/${p.number}`, Producer: software().name } });
    const chunks: Buffer[] = [];
    doc.on('data', (b) => chunks.push(b));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const bottom = 770;
    const ensure = (h: number) => {
      if (doc.y + h > bottom) doc.addPage();
    };

    // cabeçalho
    doc.fillColor(DARK).font('Helvetica-Bold').fontSize(16).text(c.name, 40, 40, { width: 300 });
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
    doc.text(
      [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), `NIF ${c.taxId}`, [c.phone, c.email].filter(Boolean).join(' · '), c.website].filter(Boolean).join('\n'),
      40,
      doc.y + 4,
      { width: 300 },
    );
    const leftEnd = doc.y;
    doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(15).text('PROPOSTA COMERCIAL', 330, 40, { width: 225, align: 'right' });
    doc
      .fillColor(DARK)
      .fontSize(11)
      .text(`N.º ${p.year}/${p.number}`, 330, doc.y + 2, { width: 225, align: 'right' });
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(GREY)
      .text(`Data: ${dmy(p.date)}`, 330, doc.y + 2, { width: 225, align: 'right' });
    if (p.validUntil) doc.text(`Válida até: ${dmy(p.validUntil)}`, 330, doc.y + 1, { width: 225, align: 'right' });

    // destinatário
    const boxY = Math.max(leftEnd, doc.y) + 14;
    doc.roundedRect(330, boxY, 225, 70, 4).fill(LIGHT);
    doc
      .fillColor(GREY)
      .font('Helvetica')
      .fontSize(7.5)
      .text('PARA', 340, boxY + 8);
    doc
      .fillColor(DARK)
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(p.recipientName, 340, boxY + 19, { width: 205 });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#222')
      .text(p.recipientInfo, 340, doc.y + 2, { width: 205 });
    doc.y = boxY + 86;

    if (p.title) doc.fillColor(DARK).font('Helvetica-Bold').fontSize(13).text(p.title, 40, doc.y, { width: 515 });
    if (p.intro) doc.moveDown(0.6).fillColor('#222').font('Helvetica').fontSize(10).text(p.intro, 40, doc.y, { width: 515, lineGap: 2 });

    // artigos
    const lines = (p.lines as Array<Line & { netAmount: string }>) ?? [];
    if (lines.length) {
      doc.moveDown(1);
      const cols = [
        { k: 'Código', w: 62, a: 'left' as const },
        { k: 'Descrição', w: 175, a: 'left' as const },
        { k: 'Qtd.', w: 42, a: 'right' as const },
        { k: 'Un.', w: 32, a: 'left' as const },
        { k: 'Preço', w: 55, a: 'right' as const },
        { k: 'Desc.', w: 55, a: 'right' as const },
        { k: 'IVA', w: 34, a: 'right' as const },
        { k: 'Total s/ IVA', w: 60, a: 'right' as const },
      ];
      const head = () => {
        ensure(40);
        const y = doc.y;
        doc.rect(40, y, 515, 18).fill(GREEN);
        doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8);
        let x = 40;
        for (const col of cols) {
          doc.text(col.k, x + 3, y + 5, { width: col.w - 6, align: col.a, lineBreak: false });
          x += col.w;
        }
        doc.y = y + 22;
      };
      head();
      doc.font('Helvetica').fontSize(8.5);
      lines.forEach((l, i) => {
        const h = Math.max(doc.heightOfString(l.description, { width: cols[1].w - 6 }), 10) + 6;
        if (doc.y + h > bottom - 80) {
          doc.addPage();
          head();
          doc.font('Helvetica').fontSize(8.5);
        }
        const y = doc.y;
        if (i % 2) doc.rect(40, y - 3, 515, h).fill('#f8f9f4');
        doc.fillColor('#222');
        const disc = [l.discountPct, l.discount2Pct]
          .filter((d) => Number(d))
          .map((d) => `${num(d)}%`)
          .join(' + ');
        const vals = [l.code ?? '', l.description, num(l.quantity, 3), l.unit ?? '', num(l.unitPrice, 4), disc, `${num(l.taxPercentage)}%`, eur(l.netAmount)];
        let x = 40;
        cols.forEach((col, j) => {
          doc.text(vals[j], x + 3, y, { width: col.w - 6, align: col.a });
          x += col.w;
        });
        doc.y = y + h;
      });
      // totais
      ensure(60);
      doc.moveDown(0.5);
      const ty = doc.y;
      doc.moveTo(330, ty).lineTo(555, ty).strokeColor('#d8dde6').stroke();
      const row = (label: string, value: string, bold = false, y = doc.y + 5) => {
        doc
          .font(bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(bold ? 11 : 9)
          .fillColor(bold ? DARK : '#222');
        doc.text(label, 330, y, { width: 120 });
        doc.text(value, 450, y, { width: 105, align: 'right' });
      };
      row('Total sem IVA', eur(p.netTotal));
      row('IVA', eur(p.taxTotal));
      row('Total', eur(p.grossTotal), true);
      doc.x = 40;
    }

    if (p.conditions) {
      doc.moveDown(1.2);
      ensure(50);
      doc.fillColor(DARK).font('Helvetica-Bold').fontSize(10.5).text('Condições', 40, doc.y, { width: 515 });
      doc.moveDown(0.3).fillColor('#222').font('Helvetica').fontSize(9.5).text(p.conditions, 40, doc.y, { width: 515, lineGap: 2 });
    }
    if (p.closing) {
      doc.moveDown(1.2);
      ensure(70);
      doc.fillColor('#222').font('Helvetica').fontSize(10).text(p.closing, 40, doc.y, { width: 515, lineGap: 2 });
    }
    doc.moveDown(1.5);
    ensure(40);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(DARK)
      .text(author || c.name, 40, doc.y, { width: 300 });
    if (author)
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(GREY)
        .text(c.name, 40, doc.y + 1, { width: 300 });

    // rodapé em todas as páginas
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      if (c.isSandbox) trainingMark(doc);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY);
      doc.text(`Proposta comercial n.º ${p.year}/${p.number} — não serve de fatura · Página ${i - range.start + 1} de ${range.count}`, 40, 805, {
        width: 515,
        align: 'center',
        lineBreak: false,
      });
    }
    doc.end();
  });
}

const owner = (customerId?: string, leadId?: string): OwnerQuery => ({ customerId: customerId || undefined, leadId: leadId || undefined });

@Controller()
export class ProposalsController {
  constructor(private readonly svc: ProposalsService) {}

  @Get('attachments') attachments(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('leadId') leadId?: string, @Query('folder') folder?: string) {
    return this.svc.listAttachments(c.companyId, owner(customerId, leadId), folder);
  }
  @Post('attachments') addAttachment(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: AttachmentDto) {
    return this.svc.addAttachment(c.companyId, u, dto);
  }
  @Get('attachments/:id/file') async file(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('download') download: string, @Res() res: Response) {
    const a = await this.svc.file(c.companyId, id);
    res.setHeader('Content-Type', a.mimeType);
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.name)}`);
    res.send(a.data);
  }
  @Put('attachments/:id') updateAttachment(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AttachmentUpdateDto) {
    return this.svc.updateAttachment(c.companyId, id, dto);
  }
  @Delete('attachments/:id') removeAttachment(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeAttachment(c.companyId, id);
  }

  @Get('proposals/template') template(@Company() c: CompanyContext) {
    return this.svc.template(c.companyId);
  }
  @Roles('MANAGER') @Put('proposals/template') saveTemplate(@Company() c: CompanyContext, @Body() dto: TemplateDto) {
    return this.svc.saveTemplate(c.companyId, dto);
  }
  @Get('proposals/draft') draft(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('leadId') leadId?: string) {
    return this.svc.draft(c.companyId, owner(customerId, leadId));
  }
  @Get('proposals') list(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('leadId') leadId?: string) {
    return this.svc.list(c.companyId, owner(customerId, leadId));
  }
  @Get('proposals/:id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get('proposals/:id/pdf') async pdf(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { name, buffer } = await this.svc.pdf(c.companyId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    res.send(buffer);
  }
  @Post('proposals') create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ProposalDto) {
    return this.svc.create(c.companyId, u, dto);
  }
  @Put('proposals/:id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProposalDto) {
    return this.svc.update(c.companyId, id, dto);
  }
  @Delete('proposals/:id') remove(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c.companyId, id);
  }
}
