import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { AuditService } from '../../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../../common/auth.decorators';
import { bad, notFound } from '../../../common/errors';
import { seal, unseal } from '../../../common/secrets';
import { type Database, InjectDb } from '../../../database/database.module';
import { atSettings, atSubmissions, companies, documentLines, documents } from '../../../database/schema';
import { isMovement } from '../fiscal/document-types';
import { SaftService } from '../saft.service';
import { AT_URLS, type AtCredentials, envelope, invoiceBody, parseResponse, post, securityHeader, transportBody } from './at-soap';

export const INVOICE_TYPES = ['FT', 'FS', 'FR', 'NC', 'ND'];
export const TRANSPORT_TYPES = ['GT', 'GR', 'GA', 'GD'];
const MAX_ATTEMPTS = 8;

export type AtSettingsInput = {
  invoiceMode?: 'REALTIME' | 'MONTHLY' | 'MANUAL';
  transportMode?: 'REALTIME' | 'MANUAL';
  monthlyDay?: number;
  environment?: 'SIMULATION' | 'TEST' | 'PRODUCTION';
  username?: string;
  /** vazio = mantém a guardada */
  password?: string;
  atPublicKey?: string;
  /** PFX em base64; vazio = mantém */
  clientCert?: string;
  clientCertPassword?: string;
  invoiceUrl?: string;
  transportUrl?: string;
};

/** Mês anterior a uma data (AAAA-MM) e os seus limites */
export function previousMonth(today: string) {
  const [y, m] = today.split('-').map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const period = `${py}-${String(pm).padStart(2, '0')}`;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return { period, from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}` };
}

/** Atraso até à próxima tentativa: 1, 2, 5, 15, 30 min, 1 h, 3 h… */
export function backoffMinutes(attempt: number) {
  return [1, 2, 5, 15, 30, 60, 180, 360][Math.min(attempt, 7)];
}

/**
 * Comunicação à AT.
 * - Faturas "na hora": cada documento entra numa fila e é enviado por webservice logo após a emissão.
 * - Faturas "no fim do mês": no dia configurado gera-se o SAF-T do mês anterior (e envia-se, ou fica pronto a submeter).
 * - Guias "na hora": enviadas logo após a emissão; o código AT devolvido fica registado no documento.
 * Ambiente "Simulação": nada sai do programa (para testar o circuito). Na empresa de testes é sempre simulação.
 */
@Injectable()
export class AtService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AT');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @InjectDb() private readonly db: Database,
    private readonly saft: SaftService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    if (process.env.AT_WORKER === 'off' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 20_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ───── configuração ─────
  private async row(companyId: string) {
    const [s] = await this.db.select().from(atSettings).where(eq(atSettings.companyId, companyId));
    return s ?? null;
  }

  async settings(companyId: string) {
    const [co] = await this.db.select({ isSandbox: companies.isSandbox }).from(companies).where(eq(companies.id, companyId));
    const s = await this.row(companyId);
    const env = co?.isSandbox ? 'SIMULATION' : (s?.environment ?? 'SIMULATION');
    return {
      invoiceMode: s?.invoiceMode ?? 'MANUAL',
      transportMode: s?.transportMode ?? 'MANUAL',
      monthlyDay: s?.monthlyDay ?? 5,
      environment: env,
      forcedSimulation: !!co?.isSandbox,
      username: s?.username ?? '',
      hasPassword: !!s?.passwordEnc,
      hasPublicKey: !!s?.atPublicKey,
      hasCertificate: !!s?.clientCertEnc,
      invoiceUrl: s?.invoiceUrl ?? '',
      transportUrl: s?.transportUrl ?? '',
      defaults: AT_URLS,
      invoiceSince: s?.invoiceSince ?? null,
      transportSince: s?.transportSince ?? null,
      nextMonthly: s?.invoiceMode === 'MONTHLY' ? this.nextMonthlyRun(s.monthlyDay) : null,
    };
  }

  private nextMonthlyRun(day: number, now = new Date()) {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const d = new Date(Date.UTC(y, m, day));
    if (d.getTime() < Date.UTC(y, m, now.getUTCDate())) d.setUTCMonth(m + 1);
    return d.toISOString().slice(0, 10);
  }

  async saveSettings(ctx: CompanyContext, user: AuthUser, dto: AtSettingsInput) {
    const cur = await this.row(ctx.companyId);
    const day = dto.monthlyDay ?? cur?.monthlyDay ?? 5;
    if (day < 1 || day > 28) throw bad('O dia do envio mensal tem de estar entre 1 e 28');
    if (dto.atPublicKey && !/BEGIN (PUBLIC KEY|CERTIFICATE)/.test(dto.atPublicKey)) throw bad('A chave pública da AT tem de estar em formato PEM (-----BEGIN ...)');
    if (dto.username && !/^\d{9}\/\d+$/.test(dto.username.trim())) throw bad('O utilizador tem a forma NIF/n.º do subutilizador (ex.: 123456789/1)');
    // a data de entrada dos documentos é guardada ao segundo
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const invoiceMode = dto.invoiceMode ?? cur?.invoiceMode ?? 'MANUAL';
    const transportMode = dto.transportMode ?? cur?.transportMode ?? 'MANUAL';
    const values = {
      companyId: ctx.companyId,
      invoiceMode,
      transportMode,
      monthlyDay: day,
      environment: dto.environment ?? cur?.environment ?? 'SIMULATION',
      username: dto.username?.trim() ?? cur?.username ?? '',
      passwordEnc: dto.password ? seal(dto.password) : (cur?.passwordEnc ?? ''),
      atPublicKey: dto.atPublicKey?.trim() || cur?.atPublicKey || '',
      clientCertEnc: dto.clientCert ? seal(dto.clientCert) : (cur?.clientCertEnc ?? ''),
      clientCertPassEnc: dto.clientCertPassword ? seal(dto.clientCertPassword) : (cur?.clientCertPassEnc ?? ''),
      invoiceUrl: dto.invoiceUrl?.trim() ?? cur?.invoiceUrl ?? '',
      transportUrl: dto.transportUrl?.trim() ?? cur?.transportUrl ?? '',
      // ao ativar o envio na hora, só seguem os documentos emitidos a partir de agora
      invoiceSince: invoiceMode === 'REALTIME' ? (cur?.invoiceMode === 'REALTIME' ? cur.invoiceSince : now) : null,
      transportSince: transportMode === 'REALTIME' ? (cur?.transportMode === 'REALTIME' ? cur.transportSince : now) : null,
      updatedAt: now,
    };
    if (values.environment !== 'SIMULATION' && (invoiceMode === 'REALTIME' || transportMode === 'REALTIME')) {
      const missing = [
        !values.username && 'utilizador',
        !values.passwordEnc && 'senha',
        !values.atPublicKey && 'chave pública da AT',
        !values.clientCertEnc && 'certificado',
      ].filter(Boolean);
      if (missing.length) throw bad(`Para comunicar com a AT falta: ${missing.join(', ')}`);
    }
    await this.db.insert(atSettings).values(values).onConflictDoUpdate({ target: atSettings.companyId, set: values });
    await this.audit.log({
      companyId: ctx.companyId,
      userId: user.id,
      action: 'UPDATE',
      entity: 'at_settings',
      entityId: ctx.companyId,
      data: { invoiceMode, transportMode, monthlyDay: day, environment: values.environment },
    });
    return this.settings(ctx.companyId);
  }

  // ───── fila ─────
  list(companyId: string, f: { status?: string; kind?: string } = {}) {
    const conds = [eq(atSubmissions.companyId, companyId)];
    if (f.status) conds.push(inArray(atSubmissions.status, f.status.split(',')));
    if (f.kind) conds.push(eq(atSubmissions.kind, f.kind));
    return this.db
      .select({
        id: atSubmissions.id,
        kind: atSubmissions.kind,
        documentId: atSubmissions.documentId,
        reference: atSubmissions.reference,
        period: atSubmissions.period,
        environment: atSubmissions.environment,
        status: atSubmissions.status,
        attempts: atSubmissions.attempts,
        nextTryAt: atSubmissions.nextTryAt,
        message: atSubmissions.message,
        atCode: atSubmissions.atCode,
        fileName: atSubmissions.fileName,
        createdAt: atSubmissions.createdAt,
        sentAt: atSubmissions.sentAt,
      })
      .from(atSubmissions)
      .where(and(...conds))
      .orderBy(desc(atSubmissions.createdAt))
      .limit(300);
  }

  async summary(companyId: string) {
    const r = await this.db
      .select({ status: atSubmissions.status, n: sql<number>`count(*)::int` })
      .from(atSubmissions)
      .where(eq(atSubmissions.companyId, companyId))
      .groupBy(atSubmissions.status);
    return Object.fromEntries(r.map((x) => [x.status, x.n]));
  }

  async file(companyId: string, id: string) {
    const [s] = await this.db
      .select()
      .from(atSubmissions)
      .where(and(eq(atSubmissions.companyId, companyId), eq(atSubmissions.id, id)));
    if (!s?.file) throw notFound('Ficheiro');
    return { name: s.fileName ?? 'saft.xml', content: s.file };
  }

  async retry(ctx: CompanyContext, id: string) {
    const [s] = await this.db
      .select()
      .from(atSubmissions)
      .where(and(eq(atSubmissions.companyId, ctx.companyId), eq(atSubmissions.id, id)));
    if (!s) throw notFound('Comunicação');
    if (s.status === 'OK') throw bad('Esta comunicação já foi aceite pela AT');
    await this.db.update(atSubmissions).set({ status: 'PENDING', nextTryAt: new Date(), attempts: 0 }).where(eq(atSubmissions.id, id));
    await this.process(ctx.companyId);
    return (await this.list(ctx.companyId)).find((x) => x.id === id);
  }

  /** Comunica já um documento (botão "Comunicar à AT" no documento, em qualquer modo). */
  async sendDocument(ctx: CompanyContext, documentId: string) {
    const [d] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, documentId)));
    if (!d) throw notFound('Documento');
    if (d.imported) throw bad('Documento importado de outro programa: a comunicação à AT foi feita por esse programa');
    const kind = isMovement(d.documentType) ? 'TRANSPORT' : INVOICE_TYPES.includes(d.documentType) ? 'INVOICE' : null;
    if (!kind) throw bad('Este tipo de documento não é comunicado à AT');
    const env = (await this.settings(ctx.companyId)).environment;
    await this.db
      .insert(atSubmissions)
      .values({ companyId: ctx.companyId, kind, documentId, reference: d.fullNumber, environment: env })
      .onConflictDoUpdate({ target: [atSubmissions.documentId, atSubmissions.kind], set: { status: 'PENDING', attempts: 0, nextTryAt: new Date(), environment: env } });
    await this.process(ctx.companyId);
    const [s] = await this.db
      .select()
      .from(atSubmissions)
      .where(and(eq(atSubmissions.documentId, documentId), eq(atSubmissions.kind, kind)));
    return { status: s.status, message: s.message, atCode: s.atCode };
  }

  /** SAF-T mensal já (por omissão, do mês anterior). */
  async runMonthly(ctx: CompanyContext, period?: string) {
    const p = period ? this.periodBounds(period) : previousMonth(new Date().toISOString().slice(0, 10));
    await this.monthly(ctx.companyId, p, true);
    return (await this.list(ctx.companyId, { kind: 'SAFT' })).find((x) => x.period === p.period);
  }

  private periodBounds(period: string) {
    if (!/^\d{4}-\d{2}$/.test(period)) throw bad('Período inválido (AAAA-MM)');
    const [y, m] = period.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { period, from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}` };
  }

  /** Estado da comunicação de cada documento (para as listas). */
  async statusOf(documentIds: string[]) {
    if (!documentIds.length) return new Map<string, string>();
    const r = await this.db
      .select({ documentId: atSubmissions.documentId, status: atSubmissions.status })
      .from(atSubmissions)
      .where(inArray(atSubmissions.documentId, documentIds));
    return new Map(r.map((x) => [x.documentId!, x.status]));
  }

  /** Chamado depois de emitir um documento: envia de imediato se o modo for "na hora". */
  kick(companyId: string) {
    setTimeout(
      () =>
        void this.enqueue(companyId)
          .then(() => this.process(companyId))
          .catch((e) => this.log.warn(e.message)),
      50,
    );
  }

  // ───── trabalho em fundo ─────
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const all = await this.db.select().from(atSettings);
      const today = new Date().toISOString().slice(0, 10);
      for (const s of all) {
        await this.enqueue(s.companyId, s);
        await this.process(s.companyId);
        if (s.invoiceMode === 'MONTHLY' && Number(today.slice(8, 10)) >= s.monthlyDay) await this.monthly(s.companyId, previousMonth(today), false);
      }
    } catch (e) {
      this.log.error(`Falha no envio para a AT: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Põe na fila os documentos emitidos depois de ativar o envio na hora. */
  async enqueue(companyId: string, s?: typeof atSettings.$inferSelect | null) {
    s ??= await this.row(companyId);
    if (!s) return;
    const env = (await this.settings(companyId)).environment;
    const add = async (kind: 'INVOICE' | 'TRANSPORT', types: string[], since: Date | null) => {
      if (!since) return;
      const docs = await this.db
        .select({ id: documents.id, fullNumber: documents.fullNumber })
        .from(documents)
        .leftJoin(atSubmissions, and(eq(atSubmissions.documentId, documents.id), eq(atSubmissions.kind, kind)))
        .where(
          and(
            eq(documents.companyId, companyId),
            eq(documents.imported, false),
            inArray(documents.documentType, types),
            gte(documents.systemEntryDate, since),
            isNull(atSubmissions.id),
            ...(kind === 'TRANSPORT' ? [isNull(documents.atDocCodeId)] : []),
          ),
        )
        .limit(200);
      if (docs.length)
        await this.db
          .insert(atSubmissions)
          .values(docs.map((d) => ({ companyId, kind, documentId: d.id, reference: d.fullNumber, environment: env })))
          .onConflictDoNothing();
    };
    if (s.invoiceMode === 'REALTIME') await add('INVOICE', INVOICE_TYPES, s.invoiceSince);
    if (s.transportMode === 'REALTIME') await add('TRANSPORT', TRANSPORT_TYPES, s.transportSince);
  }

  /** Ambiente e credenciais para outros webservices da AT (ex.: comunicação de séries) */
  async connection(companyId: string) {
    const env = (await this.settings(companyId)).environment as 'SIMULATION' | 'TEST' | 'PRODUCTION';
    const s = await this.row(companyId);
    if (env === 'SIMULATION' || !s) return { env: 'SIMULATION' as const, cred: null };
    return { env, cred: await this.credentials(s) };
  }

  private async credentials(s: typeof atSettings.$inferSelect): Promise<AtCredentials> {
    if (!s.username || !s.passwordEnc || !s.atPublicKey || !s.clientCertEnc) throw new Error('Configuração da AT incompleta (utilizador, senha, chave pública ou certificado)');
    return {
      username: s.username,
      password: unseal(s.passwordEnc),
      atPublicKey: s.atPublicKey,
      pfx: Buffer.from(unseal(s.clientCertEnc), 'base64'),
      pfxPassword: unseal(s.clientCertPassEnc),
    };
  }

  /** Envia as comunicações pendentes de uma empresa. */
  async process(companyId: string) {
    const pending = await this.db
      .select()
      .from(atSubmissions)
      .where(
        and(
          eq(atSubmissions.companyId, companyId),
          eq(atSubmissions.status, 'PENDING'),
          lte(atSubmissions.nextTryAt, new Date()),
          inArray(atSubmissions.kind, ['INVOICE', 'TRANSPORT']),
        ),
      )
      .orderBy(asc(atSubmissions.createdAt))
      .limit(50);
    if (!pending.length) return;
    const s = await this.row(companyId);
    const env = (await this.settings(companyId)).environment;
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    for (const sub of pending) {
      try {
        const [d] = await this.db.select().from(documents).where(eq(documents.id, sub.documentId!));
        if (!d) continue;
        if (env === 'SIMULATION' || !s) {
          await this.db
            .update(atSubmissions)
            .set({ status: 'SIMULATED', environment: 'SIMULATION', attempts: sub.attempts + 1, sentAt: new Date(), message: 'Simulação: nada foi enviado à AT' })
            .where(eq(atSubmissions.id, sub.id));
          continue;
        }
        const lines = await this.db.select().from(documentLines).where(eq(documentLines.documentId, d.id)).orderBy(documentLines.lineNumber);
        const doc = { ...d, lines };
        const urls = AT_URLS[env as 'TEST' | 'PRODUCTION'];
        const cred = await this.credentials(s);
        const body = sub.kind === 'TRANSPORT' ? transportBody(co, doc) : invoiceBody(co, doc);
        const url = sub.kind === 'TRANSPORT' ? s.transportUrl || urls.transport : s.invoiceUrl || urls.invoice;
        const res = parseResponse(await post(url, envelope(securityHeader(cred), body), cred));
        if (!res.ok) throw new Error(`AT: ${res.message}`);
        await this.db
          .update(atSubmissions)
          .set({ status: 'OK', environment: env, attempts: sub.attempts + 1, sentAt: new Date(), message: res.message, atCode: res.atCode ?? null })
          .where(eq(atSubmissions.id, sub.id));
        if (sub.kind === 'TRANSPORT' && res.atCode && env === 'PRODUCTION') await this.db.update(documents).set({ atDocCodeId: res.atCode }).where(eq(documents.id, d.id));
      } catch (e) {
        const attempts = sub.attempts + 1;
        const giveUp = attempts >= MAX_ATTEMPTS;
        await this.db
          .update(atSubmissions)
          .set({
            status: giveUp ? 'ERROR' : 'PENDING',
            environment: env,
            attempts,
            message: (e as Error).message.slice(0, 1000),
            nextTryAt: new Date(Date.now() + backoffMinutes(attempts) * 60_000),
          })
          .where(eq(atSubmissions.id, sub.id));
      }
    }
  }

  /**
   * SAF-T mensal: gera o ficheiro do período e guarda-o. Em simulação fica "Simulado"; nos ambientes da AT fica
   * "Pronto a submeter" (a submissão do ficheiro mensal faz-se no Portal das Finanças ou com a aplicação da AT).
   */
  async monthly(companyId: string, p: { period: string; from: string; to: string }, force: boolean) {
    const [existing] = await this.db
      .select()
      .from(atSubmissions)
      .where(and(eq(atSubmissions.companyId, companyId), eq(atSubmissions.kind, 'SAFT'), eq(atSubmissions.period, p.period)));
    if (existing && !force) return;
    const env = (await this.settings(companyId)).environment;
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    let file: Buffer | null = null;
    let fileName: string | null = null;
    let status = env === 'SIMULATION' ? 'SIMULATED' : 'READY';
    let message =
      env === 'SIMULATION'
        ? 'Simulação: ficheiro gerado, nada foi enviado à AT'
        : 'Ficheiro SAF-T pronto a submeter no Portal das Finanças (e-Fatura › Comunicação › Enviar SAF-T)';
    if (co.isSandbox) {
      status = 'SIMULATED';
      message = 'Empresa de testes: o SAF-T não é gerado (documentos sem valor fiscal)';
    } else {
      try {
        const r = await this.saft.generate(companyId, p.from, p.to);
        file = r.content;
        fileName = r.filename;
      } catch (e) {
        status = 'ERROR';
        message = (e as Error).message;
      }
    }
    const values = {
      companyId,
      kind: 'SAFT',
      period: p.period,
      reference: `SAF-T ${p.period}`,
      environment: env,
      status,
      attempts: (existing?.attempts ?? 0) + 1,
      message,
      file,
      fileName,
      sentAt: new Date(),
    };
    if (existing) await this.db.update(atSubmissions).set(values).where(eq(atSubmissions.id, existing.id));
    else await this.db.insert(atSubmissions).values(values).onConflictDoNothing();
  }
}
