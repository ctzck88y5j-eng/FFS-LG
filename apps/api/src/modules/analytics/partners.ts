import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { IsBase64, IsIn, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import type { AuthUser } from '../../common/auth.decorators';
import { type Database, InjectDb } from '../../database/database.module';
import { rows } from './common';
import { PartnerAiService } from './partner-ai';

import { ACTION_KINDS } from './partner-kinds';
export { ACTION_KINDS };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_FILE = 8 * 1024 * 1024;

export class PartnerActionDto {
  @IsUUID() partnerId!: string;
  @Matches(MONTH) month!: string;
  @IsIn(ACTION_KINDS as unknown as string[]) kind!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsOptional() @IsString() @MaxLength(4000) products?: string;
  @IsOptional() @ValidateIf((_, v) => v) @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate?: string | null;
  @IsOptional() @ValidateIf((_, v) => v) @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?: string | null;
  @IsOptional() @IsString() @MaxLength(200) attachmentName?: string;
  @IsOptional() @IsString() @MaxLength(100) attachmentMime?: string;
  /** Ficheiro em base64; "" retira o anexo; ausente mantém o que havia */
  @IsOptional() @ValidateIf((_, v) => v) @IsBase64() attachmentData?: string;
  /** Apresentação de venda (lida do PDF); null retira; ausente mantém */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsObject() presentation?: Record<string, unknown> | null;
  @IsOptional() @IsIn(['manual', 'pdf']) source?: string;
}

export class PartnerPdfDto {
  @IsString() @MaxLength(100) mediaType!: string;
  @IsBase64() data!: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @ValidateIf((_, v) => v) @IsUUID() partnerId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v) @Matches(MONTH) month?: string;
}

export class PartnerNoteDto {
  @IsOptional() @IsString() @MaxLength(4000) positives?: string;
  @IsOptional() @IsString() @MaxLength(4000) negatives?: string;
  @IsOptional() @IsString() @MaxLength(4000) nextSteps?: string;
}

const num = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const change = (c: number, p: number) => (p ? r2(((c - p) / Math.abs(p)) * 100) : null);
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const addMonths = (ym: string, k: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return d.toISOString().slice(0, 7);
};

/** Venda líquida de cada linha, com o sinal do documento (NC negativa) */
const SALE = sql.raw(`d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC')`);
const SG = sql.raw(`(case when d.document_type = 'NC' then -1 else 1 end)`);

@Injectable()
export class PartnersService {
  constructor(@InjectDb() private readonly db: Database) {}

  private check(dto: PartnerActionDto) {
    if (dto.startDate && dto.endDate && dto.endDate < dto.startDate) throw new BadRequestException('A data de fim é anterior à de início');
    if (dto.attachmentData && Buffer.byteLength(dto.attachmentData, 'base64') > MAX_FILE) throw new BadRequestException('O anexo tem mais de 8 MB');
  }

  private async partner(companyId: string, id: string) {
    const [p] = await rows<any>(this.db, sql`select id, name from partners where company_id = ${companyId} and id = ${id}`);
    if (!p) throw new NotFoundException('Parceiro não encontrado');
    return p;
  }

  async actions(companyId: string, q: { month?: string; partnerId?: string; activeOn?: string }) {
    const c = [sql`a.company_id = ${companyId}`];
    if (q.month && MONTH.test(q.month)) c.push(sql`a.month = ${q.month}`);
    if (q.partnerId) c.push(sql`a.partner_id = ${q.partnerId}`);
    if (q.activeOn && /^\d{4}-\d{2}-\d{2}$/.test(q.activeOn))
      c.push(
        sql`coalesce(a.start_date, to_date(a.month || '-01', 'YYYY-MM-DD')) <= ${q.activeOn} and coalesce(a.end_date, (to_date(a.month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date) >= ${q.activeOn}`,
      );
    const items = await rows<any>(
      this.db,
      sql`select a.id, a.partner_id "partnerId", p.name "partnerName", a.month, a.kind, a.title, a.description, a.products,
            a.start_date::text "startDate", a.end_date::text "endDate", a.attachment_name "attachmentName", a.attachment_mime "attachmentMime",
            (a.attachment_data is not null) "hasAttachment", a.presentation, a.source, u.name "createdByName", a.created_at "createdAt"
          from partner_actions a join partners p on p.id = a.partner_id left join users u on u.id = a.created_by
          where ${sql.join(c, sql` and `)} order by a.month desc, p.name, coalesce(a.start_date, '1900-01-01'), a.title`,
    );
    const months = await rows<any>(this.db, sql`select distinct month from partner_actions where company_id = ${companyId} order by 1 desc`);
    return { items, months: months.map((m) => m.month), kinds: ACTION_KINDS };
  }

  async createAction(companyId: string, userId: string, dto: PartnerActionDto) {
    this.check(dto);
    await this.partner(companyId, dto.partnerId);
    const data = dto.attachmentData ? Buffer.from(dto.attachmentData, 'base64') : null;
    const [r] = await rows<any>(
      this.db,
      sql`insert into partner_actions (company_id, partner_id, month, kind, title, description, products, start_date, end_date, attachment_name, attachment_mime, attachment_data, created_by, presentation, source)
          values (${companyId}, ${dto.partnerId}, ${dto.month}, ${dto.kind}, ${dto.title.trim()}, ${dto.description ?? ''}, ${dto.products ?? ''}, ${dto.startDate || null}, ${dto.endDate || null},
            ${data ? (dto.attachmentName ?? 'anexo') : ''}, ${data ? (dto.attachmentMime ?? 'application/octet-stream') : ''}, ${data}, ${userId},
            ${dto.presentation ? JSON.stringify(dto.presentation) : null}::jsonb, ${dto.source ?? 'manual'}) returning id`,
    );
    return r;
  }

  async updateAction(companyId: string, id: string, dto: PartnerActionDto) {
    this.check(dto);
    await this.partner(companyId, dto.partnerId);
    const file =
      dto.attachmentData === undefined
        ? sql``
        : dto.attachmentData
          ? sql`, attachment_name = ${dto.attachmentName ?? 'anexo'}, attachment_mime = ${dto.attachmentMime ?? 'application/octet-stream'}, attachment_data = ${Buffer.from(dto.attachmentData, 'base64')}`
          : sql`, attachment_name = '', attachment_mime = '', attachment_data = null`;
    const pres = dto.presentation === undefined ? sql`` : sql`, presentation = ${dto.presentation ? JSON.stringify(dto.presentation) : null}::jsonb`;
    const r = await rows<any>(
      this.db,
      sql`update partner_actions set partner_id = ${dto.partnerId}, month = ${dto.month}, kind = ${dto.kind}, title = ${dto.title.trim()}, description = ${dto.description ?? ''},
            products = ${dto.products ?? ''}, start_date = ${dto.startDate || null}, end_date = ${dto.endDate || null} ${file} ${pres}
          where company_id = ${companyId} and id = ${id} returning id`,
    );
    if (!r.length) throw new NotFoundException('Ação não encontrada');
    return r[0];
  }

  async removeAction(companyId: string, id: string) {
    await this.db.execute(sql`delete from partner_actions where company_id = ${companyId} and id = ${id}`);
    return { ok: true };
  }

  async file(companyId: string, id: string) {
    const [r] = await rows<any>(
      this.db,
      sql`select attachment_name n, attachment_mime m, attachment_data d from partner_actions where company_id = ${companyId} and id = ${id} and attachment_data is not null`,
    );
    if (!r) throw new NotFoundException('Esta ação não tem anexo');
    return { name: r.n as string, mime: r.m as string, data: r.d as Buffer };
  }

  /**
   * Resumo mensal por parceiro: vendas do mês contra o mês anterior e o mesmo mês do ano anterior,
   * clientes (novos e perdidos), artigos e clientes principais, descontos e ofertas, ações do mês
   * e as notas escritas pela equipa.
   */
  async summary(companyId: string, month: string) {
    if (!MONTH.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM)');
    const from = `${month}-01`;
    const to = monthEnd(month);
    const pm = addMonths(month, -1);
    const ym = addMonths(month, -12);
    const trendFrom = `${addMonths(month, -11)}-01`;
    const lookFrom = `${addMonths(month, -12)}-01`;
    const partners = await rows<any>(this.db, sql`select id, name from partners where company_id = ${companyId} and active order by name`);
    const base = sql`from documents d join document_lines l on l.document_id = d.id join products p on p.id = l.product_id
      where d.company_id = ${companyId} and ${SALE} and p.partner_id is not null`;
    const [monthly, custs, prods, disc] = await Promise.all([
      rows<any>(
        this.db,
        sql`select p.partner_id pid, to_char(d.date, 'YYYY-MM') m, sum(${SG} * l.net_amount) net, count(distinct d.customer_id) customers
            ${base} and d.date between ${`${ym}-01`} and ${to} group by 1, 2`,
      ),
      rows<any>(
        this.db,
        sql`select p.partner_id pid, d.customer_id cid, max(d.customer_name) name,
              sum(${SG} * l.net_amount) filter (where d.date between ${from} and ${to}) cur,
              sum(${SG} * l.net_amount) filter (where d.date between ${`${addMonths(month, -3)}-01`} and ${monthEnd(pm)}) last3,
              bool_or(d.date between ${lookFrom} and ${monthEnd(pm)}) before
            ${base} and d.customer_id is not null and d.date between ${lookFrom} and ${to} group by 1, 2`,
      ),
      rows<any>(
        this.db,
        sql`select p.partner_id pid, l.product_id id, max(l.product_code || ' · ' || l.description) label,
              sum(${SG} * l.net_amount) filter (where d.date between ${from} and ${to}) cur,
              sum(${SG} * l.net_amount) filter (where d.date between ${`${ym}-01`} and ${monthEnd(ym)}) prev,
              sum(${SG} * l.quantity * l.unit_factor) filter (where d.date between ${from} and ${to}) qty
            ${base} and (d.date between ${from} and ${to} or d.date between ${`${ym}-01`} and ${monthEnd(ym)}) group by 1, 2`,
      ),
      rows<any>(
        this.db,
        sql`select p.partner_id pid,
              sum(${SG} * (case when l.is_offer then 0 else round(l.gross_amount * l.discount_pct / 100, 2) end)) d1,
              sum(${SG} * (case when l.is_offer then round(l.quantity * l.unit_price, 2) else 0 end)) offers
            ${base} and d.date between ${from} and ${to} group by 1`,
      ),
    ]);
    const [actions, notes] = await Promise.all([
      rows<any>(this.db, sql`select partner_id pid, count(*) n from partner_actions where company_id = ${companyId} and month = ${month} group by 1`),
      rows<any>(
        this.db,
        sql`select n.partner_id pid, n.positives, n.negatives, n.next_steps "nextSteps", n.updated_at "updatedAt", u.name "updatedByName"
            from partner_month_notes n left join users u on u.id = n.updated_by where n.company_id = ${companyId} and n.month = ${month}`,
      ),
    ]);
    const months: string[] = [];
    for (let i = 11; i >= 0; i--) months.push(addMonths(month, -i));
    const items = partners.map((pt) => {
      const mo = monthly.filter((r) => r.pid === pt.id);
      const at = (m: string) => mo.find((r) => r.m === m);
      const net = num(at(month)?.net);
      const prev = num(at(pm)?.net);
      const yoy = num(at(ym)?.net);
      const cs = custs.filter((r) => r.pid === pt.id);
      const buying = cs.filter((r) => num(r.cur) > 0);
      const newOnes = buying.filter((r) => !r.before);
      const lost = cs.filter((r) => num(r.last3) > 0 && !(num(r.cur) > 0)).sort((a, b) => num(b.last3) - num(a.last3));
      const ps = prods.filter((r) => r.pid === pt.id);
      const d = disc.find((r) => r.pid === pt.id);
      const note = notes.find((r) => r.pid === pt.id);
      return {
        id: pt.id,
        name: pt.name,
        net: r2(net),
        prevMonth: r2(prev),
        prevYear: r2(yoy),
        vsMonth: change(net, prev),
        vsYear: change(net, yoy),
        customers: num(at(month)?.customers),
        customersPrevYear: num(at(ym)?.customers),
        newCustomers: newOnes.map((r) => ({ id: r.cid, name: r.name, net: r2(num(r.cur)) })).sort((a, b) => b.net - a.net),
        lostCustomers: lost.slice(0, 15).map((r) => ({ id: r.cid, name: r.name, last3: r2(num(r.last3)) })),
        lostCount: lost.length,
        topCustomers: buying
          .sort((a, b) => num(b.cur) - num(a.cur))
          .slice(0, 5)
          .map((r) => ({ id: r.cid, name: r.name, net: r2(num(r.cur)) })),
        topProducts: ps
          .filter((r) => num(r.cur) !== 0)
          .sort((a, b) => num(b.cur) - num(a.cur))
          .slice(0, 5)
          .map((r) => ({ id: r.id, label: r.label, net: r2(num(r.cur)), prev: r2(num(r.prev)), qty: num(r.qty) })),
        products: ps.filter((r) => num(r.cur) > 0).length,
        discount: r2(num(d?.d1)),
        offers: r2(num(d?.offers)),
        actions: num(actions.find((r) => r.pid === pt.id)?.n),
        trend: months.map((m) => r2(num(at(m)?.net))),
        note: note ? { positives: note.positives, negatives: note.negatives, nextSteps: note.nextSteps, updatedAt: note.updatedAt, updatedByName: note.updatedByName } : null,
      };
    });
    return { month, months, from, to, items: items.filter((i) => i.net || i.prevMonth || i.prevYear || i.note || i.actions), allPartners: partners };
  }

  async saveNote(companyId: string, userId: string, partnerId: string, month: string, dto: PartnerNoteDto) {
    if (!MONTH.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM)');
    await this.partner(companyId, partnerId);
    await this.db.execute(sql`insert into partner_month_notes (company_id, partner_id, month, positives, negatives, next_steps, updated_by, updated_at)
      values (${companyId}, ${partnerId}, ${month}, ${dto.positives ?? ''}, ${dto.negatives ?? ''}, ${dto.nextSteps ?? ''}, ${userId}, now())
      on conflict (company_id, partner_id, month) do update set positives = excluded.positives, negatives = excluded.negatives, next_steps = excluded.next_steps,
        updated_by = excluded.updated_by, updated_at = now()`);
    return { ok: true };
  }
}

@Controller('partner-actions')
export class PartnerActionsController {
  constructor(
    private readonly svc: PartnersService,
    private readonly ai: PartnerAiService,
  ) {}
  @Get() async list(@Company() c: CompanyContext, @Query() q: { month?: string; partnerId?: string; activeOn?: string }) {
    const r = await this.svc.actions(c.companyId, q);
    return { ...r, aiAvailable: this.ai.available, segments: await this.ai.segments(c.companyId) };
  }
  /** Lê o PDF do parceiro e devolve as ações com a apresentação de venda (para rever antes de gravar) */
  @Post('read') read(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PartnerPdfDto) {
    return this.ai.read(c.companyId, u.id, dto);
  }
  @Post(':id/presentation') regenerate(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.regenerate(c.companyId, u.id, id);
  }
  @Get(':id/sellout') sellout(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ai.sellout(c.companyId, id);
  }
  @Get(':id/targets') targets(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('segment') segment: string) {
    return this.ai.targets(c.companyId, id, segment ?? '');
  }
  @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PartnerActionDto) {
    return this.svc.createAction(c.companyId, u.id, dto);
  }
  @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PartnerActionDto) {
    return this.svc.updateAction(c.companyId, id, dto);
  }
  @Delete(':id') remove(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeAction(c.companyId, id);
  }
  @Get(':id/file') async file(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.svc.file(c.companyId, id);
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.data);
  }
}

@Controller('partner-summary')
export class PartnerSummaryController {
  constructor(private readonly svc: PartnersService) {}
  @Get() summary(@Company() c: CompanyContext, @Query('month') month: string) {
    return this.svc.summary(c.companyId, month);
  }
  @Put(':partnerId/:month') note(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('month') month: string,
    @Body() dto: PartnerNoteDto,
  ) {
    return this.svc.saveNote(c.companyId, u.id, partnerId, month, dto);
  }
}
