import { BadRequestException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as iconv from 'iconv-lite';
import nodemailer from 'nodemailer';
import { type Database, InjectDb } from '../../database/database.module';
import { companies, extractorRuns, extractors, partners } from '../../database/schema';
import { rows } from './common';

export class ExtractorDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsUUID() partnerId?: string | null;
  @IsOptional() @IsIn(['vendas_sogrape']) format?: string;
  @IsOptional() @IsIn(['daily', 'weekly', 'monthly']) frequency?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(31) weekday?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(23) hour?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(366) periodDays?: number;
  @IsOptional() @IsString() @MaxLength(1000) recipients?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Formatos de ficheiro disponíveis (um por modelo pedido pelo parceiro). */
export const FORMATS: Record<string, { label: string; description: string }> = {
  vendas_sogrape: {
    label: 'Vendas por cliente e artigo (modelo Sogrape)',
    description: 'CSV separado por «;», Windows-1252, uma linha por linha de fatura dos artigos do parceiro',
  },
};

const ISO = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return ISO(d);
};
/** Data, dia da semana, dia do mês e hora em Lisboa */
function lisbonNow(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: Number(p.hour), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), day: Number(p.day) };
}
const lisbonDate = (d: Date) => lisbonNow(d).date;

/** Número no formato do ficheiro: vírgula decimal, sem zeros à direita (296,64 · 93,6 · 192) */
const num = (v: unknown) => {
  const x = Math.round(Number(v ?? 0) * 100) / 100;
  return String(Object.is(x, -0) ? 0 : x).replace('.', ',');
};
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Campo CSV: sem «;» nem quebras de linha (o modelo não usa aspas) */
const cell = (v: unknown) =>
  String(v ?? '')
    .replace(/[;\r\n]+/g, ' ')
    .trim();

@Injectable()
export class ExtractorsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Extratores');
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(@InjectDb() private readonly db: Database) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 5 * 60_000);
    setTimeout(() => void this.tick(), 30_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  formats() {
    return Object.entries(FORMATS).map(([id, f]) => ({ id, ...f }));
  }

  async list(companyId: string) {
    const list = await rows<any>(
      this.db,
      sql`select e.*, p.name as partner_name,
            (select json_build_object('createdAt', r.created_at, 'status', r.status, 'rows', r.rows, 'message', r.message, 'periodFrom', r.period_from::text, 'periodTo', r.period_to::text)
               from extractor_runs r where r.extractor_id = e.id order by r.created_at desc limit 1) as last_run
          from extractors e left join partners p on p.id = e.partner_id
          where e.company_id = ${companyId} order by e.name`,
    );
    return {
      items: list.map((e) => ({
        id: e.id,
        name: e.name,
        partnerId: e.partner_id,
        partnerName: e.partner_name,
        format: e.format,
        frequency: e.frequency,
        weekday: e.weekday,
        hour: e.hour,
        periodDays: e.period_days,
        recipients: e.recipients,
        active: e.active,
        lastRun: e.last_run,
        nextRun: e.active ? this.nextRun(e) : null,
      })),
      emailConfigured: !!process.env.SMTP_HOST,
      formats: this.formats(),
    };
  }

  private async get(companyId: string, id: string) {
    const [e] = await this.db
      .select()
      .from(extractors)
      .where(and(eq(extractors.id, id), eq(extractors.companyId, companyId)));
    if (!e) throw new NotFoundException('Extrator não encontrado');
    return e;
  }

  async create(companyId: string, dto: ExtractorDto) {
    await this.checkPartner(companyId, dto.partnerId);
    const [e] = await this.db
      .insert(extractors)
      .values({ companyId, ...this.clean(dto) })
      .returning();
    return e;
  }
  async update(companyId: string, id: string, dto: ExtractorDto) {
    await this.get(companyId, id);
    await this.checkPartner(companyId, dto.partnerId);
    const [e] = await this.db.update(extractors).set(this.clean(dto)).where(eq(extractors.id, id)).returning();
    return e;
  }
  async remove(companyId: string, id: string) {
    await this.get(companyId, id);
    await this.db.delete(extractors).where(eq(extractors.id, id));
    return { ok: true };
  }
  private clean(dto: ExtractorDto) {
    const recipients = (dto.recipients ?? '')
      .split(/[\s,;]+/)
      .filter(Boolean)
      .join(', ');
    for (const r of recipients.split(', ').filter(Boolean)) if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r)) throw new BadRequestException(`Email inválido: ${r}`);
    return {
      name: dto.name.trim(),
      partnerId: dto.partnerId || null,
      format: dto.format ?? 'vendas_sogrape',
      frequency: dto.frequency ?? 'weekly',
      weekday: dto.weekday ?? 0,
      hour: dto.hour ?? 22,
      periodDays: dto.periodDays ?? 7,
      recipients,
      active: dto.active ?? true,
    };
  }
  private async checkPartner(companyId: string, partnerId?: string | null) {
    if (!partnerId) return;
    const [p] = await this.db
      .select({ id: partners.id })
      .from(partners)
      .where(and(eq(partners.id, partnerId), eq(partners.companyId, companyId)));
    if (!p) throw new BadRequestException('Parceiro desconhecido');
  }

  async runs(companyId: string, id: string) {
    await this.get(companyId, id);
    return this.db
      .select({
        id: extractorRuns.id,
        periodFrom: extractorRuns.periodFrom,
        periodTo: extractorRuns.periodTo,
        fileName: extractorRuns.fileName,
        rows: extractorRuns.rows,
        status: extractorRuns.status,
        message: extractorRuns.message,
        sentTo: extractorRuns.sentTo,
        automatic: extractorRuns.automatic,
        createdAt: extractorRuns.createdAt,
      })
      .from(extractorRuns)
      .where(eq(extractorRuns.extractorId, id))
      .orderBy(desc(extractorRuns.createdAt))
      .limit(100);
  }

  async runFile(companyId: string, runId: string) {
    const [r] = await this.db
      .select()
      .from(extractorRuns)
      .where(and(eq(extractorRuns.id, runId), eq(extractorRuns.companyId, companyId)));
    if (!r) throw new NotFoundException('Envio não encontrado');
    return { fileName: r.fileName, buffer: iconv.encode(r.content, 'win1252') };
  }

  /** Período por omissão: os últimos N dias até hoje (inclusive) */
  defaultPeriod(periodDays: number, today = lisbonNow().date) {
    return { from: addDays(today, -(periodDays - 1)), to: today };
  }

  /** Gera o ficheiro (sem gravar) */
  async build(companyId: string, e: typeof extractors.$inferSelect, from: string, to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new BadRequestException('Período inválido');
    if (e.format !== 'vendas_sogrape') throw new BadRequestException('Formato desconhecido');
    const data = await rows<any>(
      this.db,
      sql`select d.document_type, d.date::text as date, d.full_number, l.line_number,
            coalesce(c.code, '') as customer_code, d.customer_name, d.customer_tax_id, d.customer_address, d.customer_postal_code, d.customer_country,
            coalesce(nullif(c.subsegment, ''), nullif(c.segment, ''), '') as segment,
            l.product_code, l.description, coalesce(p.barcode, '') as barcode,
            coalesce(sp.code, '') as sp_code, coalesce(sp.name, '') as sp_name, coalesce(em.tax_id, '') as sp_tax_id,
            coalesce(sp.email, '') as sp_email, coalesce(sp.phone, '') as sp_phone,
            l.quantity, l.unit, l.net_amount, (case when d.document_type = 'NC' then -1 else 1 end) as sign
          from documents d
          join document_lines l on l.document_id = d.id
          join products p on p.id = l.product_id
          left join customers c on c.id = d.customer_id
          left join salespeople sp on sp.id = d.salesperson_id
          left join employees em on em.id = sp.employee_id
          left join document_series s on s.id = d.series_id
          where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC')
            and coalesce(s.series_kind, 'N') <> 'F'
            and d.date between ${from} and ${to}
            ${e.partnerId ? sql`and p.partner_id = ${e.partnerId}` : sql``}
          order by d.date, d.full_number, l.line_number`,
    );
    const head = [
      'Tipo Documento',
      'DtFaturamto.',
      'Doc.faturamento',
      'Item',
      'Emissor ordem',
      'Nome 1',
      'Nº Id.Fiscal',
      'Rua e nº',
      'Código postal',
      'País',
      'Seg. Nivel 3',
      'Material',
      'Denominação',
      'Código EAN/UPC',
      'Cliente',
      'Nome 1',
      'Nº Id.Fiscal',
      'Endereço e-mail',
      'Telefone',
      'Qtd.faturada',
      'Unidade venda',
      'Valor líquido',
      'Moeda documento',
      'Local',
    ];
    const lines = data.map((r) => {
      const final = r.customer_tax_id === '999999990';
      return [
        r.document_type,
        dmy(r.date),
        r.full_number,
        r.line_number,
        final ? 'Consumidor final' : r.customer_code,
        r.customer_name,
        r.customer_tax_id,
        final ? 'Desconhecido' : r.customer_address,
        final ? '0000-000' : r.customer_postal_code,
        r.customer_country || 'PT',
        r.segment,
        r.product_code,
        r.description,
        r.barcode,
        r.sp_code,
        r.sp_name,
        r.sp_tax_id,
        r.sp_email,
        r.sp_phone,
        num(Number(r.quantity) * r.sign),
        r.unit,
        num(Number(r.net_amount) * r.sign),
        'EUR',
        '',
      ]
        .map(cell)
        .join(';');
    });
    const content = [head.join(';'), ...lines].join('\r\n') + '\r\n';
    const fileName = `Vendas_${from.replace(/-/g, '')}_${to.replace(/-/g, '')}.csv`;
    return { content, fileName, rows: lines.length };
  }

  /** Gera, grava no histórico e (se pedido e houver email configurado) envia */
  async run(companyId: string, id: string, opts: { from?: string; to?: string; send?: boolean; automatic?: boolean; userId?: string }) {
    const e = await this.get(companyId, id);
    const p = this.defaultPeriod(e.periodDays);
    const from = opts.from || p.from;
    const to = opts.to || p.to;
    const f = await this.build(companyId, e, from, to);
    let status = 'gerado';
    let message = '';
    let sentTo = '';
    if (opts.send) {
      const to_ = e.recipients.trim();
      if (!to_) message = 'Sem destinatários: ficheiro gerado e guardado para descarregar';
      else if (!process.env.SMTP_HOST) message = 'Envio por email ainda não configurado no servidor: ficheiro gerado e guardado para descarregar';
      else {
        try {
          const [co] = await this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
          await this.mail(
            to_,
            `${co?.name ?? ''} · ${e.name} · ${dmy(from)} a ${dmy(to)}`.trim(),
            f.fileName,
            iconv.encode(f.content, 'win1252'),
            co?.name ?? '',
            from,
            to,
            f.rows,
          );
          status = 'enviado';
          sentTo = to_;
          message = `Enviado para ${to_}`;
        } catch (err: any) {
          status = 'erro';
          message = `Falha no envio: ${err?.message ?? err}`;
        }
      }
    }
    const [r] = await this.db
      .insert(extractorRuns)
      .values({
        extractorId: e.id,
        companyId,
        periodFrom: from,
        periodTo: to,
        fileName: f.fileName,
        rows: f.rows,
        content: f.content,
        status,
        message,
        sentTo,
        automatic: !!opts.automatic,
        createdBy: opts.userId ?? null,
      })
      .returning({ id: extractorRuns.id });
    if (opts.automatic) await this.db.update(extractors).set({ lastRunAt: new Date() }).where(eq(extractors.id, e.id));
    return { id: r.id, fileName: f.fileName, rows: f.rows, status, message, from, to };
  }

  private async mail(to: string, subject: string, fileName: string, content: Buffer, company: string, from: string, toDate: string, n: number) {
    const port = Number(process.env.SMTP_PORT || 587);
    const t = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text: `Bom dia,\n\nEm anexo segue o ficheiro de vendas de ${dmy(from)} a ${dmy(toDate)} (${n} linhas).\n\nCumprimentos,\n${company}\n\n(Envio automático)`,
      attachments: [{ filename: fileName, content, contentType: 'text/csv; charset=windows-1252' }],
    });
  }

  /** Próxima execução automática (texto ISO da data e hora de Lisboa) */
  private nextRun(e: { frequency: string; weekday: number; hour: number; last_run_at?: Date | null }) {
    const now = lisbonNow();
    const ran = e.last_run_at ? lisbonDate(new Date(e.last_run_at)) : '';
    for (let i = 0; i < 400; i++) {
      const d = addDays(now.date, i);
      const dt = new Date(d + 'T12:00:00Z');
      const ok = e.frequency === 'daily' || (e.frequency === 'weekly' && dt.getUTCDay() === e.weekday) || (e.frequency === 'monthly' && dt.getUTCDate() === Math.max(1, e.weekday));
      if (!ok || d === ran) continue;
      if (i === 0 && now.hour > e.hour) {
        // a hora de hoje já passou e ainda não correu: corre no próximo ciclo
        return `${d}T${String(now.hour).padStart(2, '0')}:00`;
      }
      return `${d}T${String(e.hour).padStart(2, '0')}:00`;
    }
    return null;
  }

  /** Corre de 5 em 5 minutos: envia os extratores cuja hora chegou e que ainda não correram hoje */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = lisbonNow();
      const list = await this.db.select().from(extractors).where(eq(extractors.active, true));
      for (const e of list) {
        const dayOk = e.frequency === 'daily' || (e.frequency === 'weekly' && now.weekday === e.weekday) || (e.frequency === 'monthly' && now.day === Math.max(1, e.weekday));
        if (!dayOk || now.hour < e.hour) continue;
        if (e.lastRunAt && lisbonDate(e.lastRunAt) === now.date) continue;
        // marca primeiro, para não correr duas vezes
        const claimed = await this.db
          .update(extractors)
          .set({ lastRunAt: new Date() })
          .where(and(eq(extractors.id, e.id), e.lastRunAt ? eq(extractors.lastRunAt, e.lastRunAt) : sql`${extractors.lastRunAt} is null`))
          .returning({ id: extractors.id });
        if (!claimed.length) continue;
        try {
          const r = await this.run(e.companyId, e.id, { send: true, automatic: true });
          this.log.log(`${e.name}: ${r.fileName} (${r.rows} linhas) ${r.status}`);
        } catch (err: any) {
          this.log.error(`${e.name}: ${err?.message ?? err}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
