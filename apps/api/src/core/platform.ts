import { Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, OnModuleInit, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import Decimal from 'decimal.js';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { type AuthUser, CurrentUser, NoCompany } from '../common/auth.decorators';
import { bad, notFound } from '../common/errors';
import { loadSoftware, software } from '../common/software';
import { type Database, InjectDb } from '../database/database.module';
import { accessProfiles, companies, companyUsers, invites, platformSettings, users } from '../database/schema';
import { checkUserLimit } from './invites';
import { isValidPortugueseNif } from '../modules/sales/fiscal/nif';
import { billable, currentMonth } from '../modules/purchases/ai-usage';
import { createInvite } from './invites';
import { setupCompany } from './company-setup';
import { seedProfiles } from './profiles';

class NewClientDto {
  @IsString() @Length(2, 200) name: string;
  @IsString() taxId: string;
  @IsOptional() @IsIn(['PT', 'PT-AC', 'PT-MA']) fiscalRegion?: string;
  @IsEmail() adminEmail: string;
  @IsOptional() @IsString() @MaxLength(200) adminName?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) maxUsers?: number;
  @IsOptional() @IsString() platformNotes?: string;
  /** O administrador da plataforma entra também na empresa (suporte) */
  @IsOptional() @IsBoolean() joinAsSupport?: boolean;
}

class UpdateClientDto {
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED']) status?: 'ACTIVE' | 'SUSPENDED';
  @IsOptional() @IsString() @MaxLength(200) suspendedReason?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) maxUsers?: number;
  @IsOptional() @IsString() platformNotes?: string;
  /** Leituras automáticas: preço próprio (null = o da plataforma), incluídas (null = as da plataforma) e limite mensal (0 = sem limite) */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\d{1,4}([.,]\d{1,4})?$/) aiPricePerRead?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(1_000_000) aiIncludedReads?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) aiMonthlyLimit?: number;
}

class AiPricingDto {
  @Matches(/^\d{1,4}([.,]\d{1,4})?$/) pricePerRead: string;
  @IsInt() @Min(0) @Max(1_000_000) includedReads: number;
}

class InviteAdminDto {
  @IsEmail() email: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
}

class ProducerDto {
  @IsOptional() @IsString() @MaxLength(100) softwareName?: string;
  @IsOptional() @IsString() @MaxLength(200) producerName?: string;
  @IsOptional() @IsString() @MaxLength(20) producerTaxId?: string;
  @IsOptional() @IsString() @MaxLength(20) certificateNumber?: string;
}

class PlatformUserDto {
  @IsOptional() @IsBoolean() isPlatformAdmin?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @Length(2, 200) name?: string;
  @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @Length(8, 100) password?: string;
}

class NewPlatformUserDto {
  @IsString() @Length(2, 200) name!: string;
  @IsEmail() @MaxLength(200) email!: string;
  @IsString() @Length(8, 100) password!: string;
  @IsOptional() @IsBoolean() isPlatformAdmin?: boolean;
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() profileId?: string;
  @IsOptional() @IsString() @MaxLength(60) jobTitle?: string;
}

class MembershipDto {
  @IsString() companyId!: string;
  @IsOptional() @IsString() profileId?: string;
  @IsOptional() @IsString() @MaxLength(60) jobTitle?: string;
}

/**
 * Administração da plataforma (produtor do software): empresas-cliente, suspensão, limites,
 * convites aos administradores de cada cliente e dados do produtor (SAF-T, documentos, AT).
 */
@Injectable()
export class PlatformService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    try {
      await loadSoftware(this.db);
    } catch {
      /* tabela ainda inexistente antes das migrações */
    }
  }

  async assert(userId: string) {
    const [u] = await this.db.select({ a: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
    if (!u?.a) throw new ForbiddenException('Só para o administrador da plataforma');
  }

  async companies(userId: string) {
    await this.assert(userId);
    const rows = await this.db.execute(sql`
      select c.id, c.name, c.tax_id as "taxId", c.status, c.suspended_reason as "suspendedReason", c.max_users as "maxUsers",
             c.platform_notes as "platformNotes", c.is_sandbox as "isSandbox", c.cert_test as "certTest", c.sandbox_of_id as "sandboxOfId",
             c.created_at as "createdAt", c.ai_price_per_read as "aiPricePerRead", c.ai_included_reads as "aiIncludedReads", c.ai_monthly_limit as "aiMonthlyLimit",
             (select count(*)::int from company_users cu join users u on u.id = cu.user_id where cu.company_id = c.id and not u.is_platform_admin) as users,
             (select count(*)::int from invites i where i.company_id = c.id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) as "pendingInvites",
             (select count(*)::int from documents d where d.company_id = c.id) as documents,
             (select max(d.date)::text from documents d where d.company_id = c.id) as "lastDocument",
             (select string_agg(u.email, ', ' order by u.email) from company_users cu join users u on u.id = cu.user_id
                where cu.company_id = c.id and cu.role = 'ADMIN' and not u.is_platform_admin) as admins,
             exists(select 1 from company_users cu where cu.company_id = c.id and cu.user_id = ${userId}) as "member"
      from companies c
      order by c.is_sandbox, c.name`);
    return rows.rows;
  }

  async createClient(userId: string, dto: NewClientDto) {
    await this.assert(userId);
    if (!isValidPortugueseNif(dto.taxId)) throw bad('NIF inválido');
    const [dup] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.taxId, dto.taxId), eq(companies.isSandbox, false), eq(companies.certTest, false)));
    if (dup) throw bad('Já existe uma empresa com este NIF');
    return this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(companies)
        .values({ name: dto.name, taxId: dto.taxId, fiscalRegion: dto.fiscalRegion ?? 'PT', maxUsers: dto.maxUsers ?? 0, platformNotes: dto.platformNotes ?? '' })
        .returning();
      await setupCompany(tx, c.id);
      await seedProfiles(tx, c.id);
      const [admin] = await tx
        .select({ id: accessProfiles.id })
        .from(accessProfiles)
        .where(and(eq(accessProfiles.companyId, c.id), eq(accessProfiles.systemKey, 'admin')));
      if (dto.joinAsSupport) await tx.insert(companyUsers).values({ companyId: c.id, userId, role: 'ADMIN', profileId: admin?.id ?? null, jobTitle: 'Suporte' });
      const inv = await createInvite(tx, {
        companyId: c.id,
        email: dto.adminEmail,
        name: dto.adminName ?? '',
        role: 'ADMIN',
        profileId: admin?.id ?? null,
        jobTitle: 'Gerente',
        createdBy: userId,
      });
      await this.audit.log({ companyId: c.id, userId, action: 'PLATFORM_CREATE', entity: 'company', entityId: c.id, data: { adminEmail: dto.adminEmail } }, tx);
      return { company: c, invite: inv };
    });
  }

  async updateClient(userId: string, id: string, dto: UpdateClientDto) {
    await this.assert(userId);
    const set: Partial<typeof companies.$inferInsert> = { updatedAt: new Date() };
    if (dto.status) {
      set.status = dto.status;
      set.suspendedReason = dto.status === 'SUSPENDED' ? (dto.suspendedReason ?? '').trim() : '';
    }
    if (dto.maxUsers != null) set.maxUsers = dto.maxUsers;
    if (dto.platformNotes != null) set.platformNotes = dto.platformNotes;
    if (dto.aiPricePerRead !== undefined) set.aiPricePerRead = dto.aiPricePerRead == null ? null : dto.aiPricePerRead.replace(',', '.');
    if (dto.aiIncludedReads !== undefined) set.aiIncludedReads = dto.aiIncludedReads;
    if (dto.aiMonthlyLimit != null) set.aiMonthlyLimit = dto.aiMonthlyLimit;
    const [c] = await this.db.update(companies).set(set).where(eq(companies.id, id)).returning();
    if (!c) throw notFound('Empresa');
    // as empresas de testes acompanham o estado da empresa principal
    if (dto.status) await this.db.update(companies).set({ status: c.status, suspendedReason: c.suspendedReason }).where(eq(companies.sandboxOfId, id));
    await this.audit.log({ companyId: id, userId, action: 'PLATFORM_UPDATE', entity: 'company', entityId: id, data: dto });
    return c;
  }

  async inviteAdmin(userId: string, id: string, dto: InviteAdminDto) {
    await this.assert(userId);
    const [c] = await this.db.select({ id: companies.id }).from(companies).where(eq(companies.id, id));
    if (!c) throw notFound('Empresa');
    const [admin] = await this.db
      .select({ id: accessProfiles.id })
      .from(accessProfiles)
      .where(and(eq(accessProfiles.companyId, id), eq(accessProfiles.systemKey, 'admin')));
    const inv = await createInvite(this.db, {
      companyId: id,
      email: dto.email,
      name: dto.name ?? '',
      role: 'ADMIN',
      profileId: admin?.id ?? null,
      jobTitle: 'Gerente',
      createdBy: userId,
    });
    await this.audit.log({ companyId: id, userId, action: 'PLATFORM_INVITE', entity: 'invite', entityId: inv.id, data: { email: dto.email } });
    return inv;
  }

  /** Entrar numa empresa-cliente como suporte (fica registado na auditoria da empresa) */
  async join(userId: string, id: string) {
    await this.assert(userId);
    const [admin] = await this.db
      .select({ id: accessProfiles.id })
      .from(accessProfiles)
      .where(and(eq(accessProfiles.companyId, id), eq(accessProfiles.systemKey, 'admin')));
    await this.db
      .insert(companyUsers)
      .values({ companyId: id, userId, role: 'ADMIN', profileId: admin?.id ?? null, jobTitle: 'Suporte' })
      .onConflictDoNothing();
    await this.audit.log({ companyId: id, userId, action: 'PLATFORM_JOIN', entity: 'company', entityId: id });
    return { ok: true };
  }

  async leave(userId: string, id: string) {
    await this.assert(userId);
    await this.db.delete(companyUsers).where(and(eq(companyUsers.companyId, id), eq(companyUsers.userId, userId)));
    await this.audit.log({ companyId: id, userId, action: 'PLATFORM_LEAVE', entity: 'company', entityId: id });
    return { ok: true };
  }

  async producer(userId: string) {
    await this.assert(userId);
    const [s] = await this.db.select().from(platformSettings);
    return { saved: s ?? null, effective: software() };
  }

  async saveProducer(userId: string, dto: ProducerDto) {
    await this.assert(userId);
    const tax = (dto.producerTaxId ?? '').trim();
    if (tax && !isValidPortugueseNif(tax)) throw bad('NIF do produtor inválido');
    const cert = (dto.certificateNumber ?? '').trim();
    if (cert && !/^\d{1,6}$/.test(cert)) throw bad('O n.º de certificado da AT é um número (ex.: 1234)');
    const values = {
      id: 1,
      softwareName: (dto.softwareName ?? '').trim(),
      producerName: (dto.producerName ?? '').trim(),
      producerTaxId: tax,
      certificateNumber: cert,
      updatedAt: new Date(),
    };
    await this.db.insert(platformSettings).values(values).onConflictDoUpdate({ target: platformSettings.id, set: values });
    await this.audit.log({ userId, action: 'PLATFORM_PRODUCER', entity: 'platform', data: values });
    return { effective: await loadSoftware(this.db) };
  }

  /** Leituras automáticas do mês por empresa-cliente: quantas, custo na API e valor a debitar */
  async aiUsage(userId: string, month?: string) {
    await this.assert(userId);
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonth();
    const [p] = await this.db.select({ price: platformSettings.aiPricePerRead, included: platformSettings.aiIncludedReads }).from(platformSettings);
    const defPrice = new Decimal(p?.price ?? '0.20').toFixed(4);
    const defIncluded = p?.included ?? 0;
    const r = await this.db.execute(sql`
      select c.id, c.name, c.tax_id as "taxId", c.status, c.ai_price_per_read as "price", c.ai_included_reads as "included", c.ai_monthly_limit as "limit",
             coalesce(u.reads, 0)::int as reads, coalesce(u.failed, 0)::int as failed,
             coalesce(u.input_tokens, 0)::bigint as "inputTokens", coalesce(u.output_tokens, 0)::bigint as "outputTokens",
             coalesce(u.cost_usd, 0)::text as "costUsd"
      from companies c
      left join (
        select billing_company_id, count(*) filter (where ok) as reads, count(*) filter (where not ok) as failed,
               sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost_usd) as cost_usd
        from ai_usage where to_char(created_at at time zone 'Europe/Lisbon', 'YYYY-MM') = ${m}
        group by billing_company_id
      ) u on u.billing_company_id = c.id
      where not c.is_sandbox and not c.cert_test
      order by coalesce(u.reads, 0) desc, c.name`);
    type Row = {
      id: string;
      name: string;
      taxId: string;
      status: string;
      price: string | null;
      included: number | null;
      limit: number;
      reads: number;
      failed: number;
      inputTokens: string;
      outputTokens: string;
      costUsd: string;
    };
    const rows = (r.rows as Row[]).map((x) => {
      const price = x.price != null ? new Decimal(x.price).toFixed(4) : defPrice;
      const included = x.included ?? defIncluded;
      return {
        ...x,
        inputTokens: Number(x.inputTokens),
        outputTokens: Number(x.outputTokens),
        price,
        included,
        custom: x.price != null || x.included != null,
        ...billable(x.reads, included, price),
      };
    });
    const sum = (f: (x: (typeof rows)[number]) => string | number) => rows.reduce((t, x) => t.plus(f(x)), new Decimal(0));
    return {
      month: m,
      pricePerRead: defPrice,
      includedReads: defIncluded,
      rows,
      totals: {
        reads: sum((x) => x.reads).toNumber(),
        billable: sum((x) => x.billable).toNumber(),
        amount: sum((x) => x.amount).toFixed(2),
        costUsd: sum((x) => x.costUsd).toFixed(2),
      },
    };
  }

  async saveAiPricing(userId: string, dto: AiPricingDto) {
    await this.assert(userId);
    const values = { id: 1, aiPricePerRead: dto.pricePerRead.replace(',', '.'), aiIncludedReads: dto.includedReads, updatedAt: new Date() };
    await this.db.insert(platformSettings).values(values).onConflictDoUpdate({ target: platformSettings.id, set: values });
    return this.aiUsage(userId);
  }

  async users(userId: string) {
    await this.assert(userId);
    const rows = await this.db.execute(sql`
      select u.id, u.email, u.name, u.active, u.is_platform_admin as "isPlatformAdmin", u.created_at as "createdAt",
             (select string_agg(c.name, ', ' order by c.name) from company_users cu join companies c on c.id = cu.company_id
                where cu.user_id = u.id and not c.is_sandbox) as companies
      from users u order by u.name`);
    return rows.rows;
  }

  async updateUser(userId: string, id: string, dto: PlatformUserDto) {
    await this.assert(userId);
    if (id === userId && (dto.isPlatformAdmin === false || dto.active === false)) throw bad('Não pode retirar o acesso a si próprio');
    const set: Partial<typeof users.$inferInsert> = {};
    if (dto.isPlatformAdmin != null) set.isPlatformAdmin = dto.isPlatformAdmin;
    if (dto.active != null) set.active = dto.active;
    if (dto.name != null) set.name = dto.name.trim();
    if (dto.email != null) {
      const email = dto.email.trim().toLowerCase();
      const [other] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (other && other.id !== id) throw bad('Já existe outro utilizador com este email');
      set.email = email;
    }
    if (dto.password) set.passwordHash = await bcrypt.hash(dto.password, 10);
    if (!Object.keys(set).length) return { ok: true };
    await this.db.update(users).set(set).where(eq(users.id, id));
    await this.audit.log({ userId, action: 'PLATFORM_USER', entity: 'user', entityId: id, data: { ...dto, password: dto.password ? '(alterada)' : undefined } });
    return { ok: true };
  }

  /** Cria um utilizador diretamente (sem convite), opcionalmente já ligado a uma empresa */
  async createUser(userId: string, dto: NewPlatformUserDto) {
    await this.assert(userId);
    const email = dto.email.trim().toLowerCase();
    const [exists] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (exists) throw bad('Já existe um utilizador com este email');
    const id = await this.db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({ email, name: dto.name.trim(), passwordHash: await bcrypt.hash(dto.password, 10), isPlatformAdmin: !!dto.isPlatformAdmin })
        .returning({ id: users.id });
      if (dto.companyId) await this.addMember(tx, u.id, { companyId: dto.companyId, profileId: dto.profileId, jobTitle: dto.jobTitle }, !dto.isPlatformAdmin);
      return u.id;
    });
    await this.audit.log({ userId, action: 'PLATFORM_USER_NEW', entity: 'user', entityId: id, data: { email, companyId: dto.companyId } });
    return { id };
  }

  private async addMember(tx: any, uid: string, m: MembershipDto, countLimit: boolean) {
    const [c] = await tx.select({ id: companies.id, isSandbox: companies.isSandbox }).from(companies).where(eq(companies.id, m.companyId));
    if (!c || c.isSandbox) throw bad('Empresa inválida');
    const [p] = m.profileId
      ? await tx
          .select({ id: accessProfiles.id, role: accessProfiles.baseRole })
          .from(accessProfiles)
          .where(and(eq(accessProfiles.id, m.profileId), eq(accessProfiles.companyId, m.companyId)))
      : await tx
          .select({ id: accessProfiles.id, role: accessProfiles.baseRole })
          .from(accessProfiles)
          .where(and(eq(accessProfiles.companyId, m.companyId), eq(accessProfiles.systemKey, 'admin')));
    if (m.profileId && !p) throw bad('Perfil inválido para esta empresa');
    const [cur] = await tx
      .select({ u: companyUsers.userId })
      .from(companyUsers)
      .where(and(eq(companyUsers.companyId, m.companyId), eq(companyUsers.userId, uid)));
    if (!cur && countLimit) await checkUserLimit(tx, m.companyId);
    const values = { role: (p?.role ?? 'USER') as 'ADMIN' | 'MANAGER' | 'USER', profileId: p?.id ?? null, jobTitle: m.jobTitle ?? '' };
    await tx
      .insert(companyUsers)
      .values({ companyId: m.companyId, userId: uid, ...values })
      .onConflictDoUpdate({ target: [companyUsers.companyId, companyUsers.userId], set: values });
  }

  /** Empresas de um utilizador, com o perfil em cada uma */
  async userCompanies(userId: string, id: string) {
    await this.assert(userId);
    const r = await this.db.execute(sql`
      select c.id as "companyId", c.name, c.tax_id as "taxId", cu.profile_id as "profileId", p.name as "profileName", cu.role, cu.job_title as "jobTitle"
      from company_users cu join companies c on c.id = cu.company_id left join access_profiles p on p.id = cu.profile_id
      where cu.user_id = ${id} and not c.is_sandbox order by c.name`);
    return r.rows;
  }

  async companyProfiles(userId: string, companyId: string) {
    await this.assert(userId);
    return this.db
      .select({ id: accessProfiles.id, name: accessProfiles.name, baseRole: accessProfiles.baseRole, systemKey: accessProfiles.systemKey })
      .from(accessProfiles)
      .where(eq(accessProfiles.companyId, companyId))
      .orderBy(accessProfiles.name);
  }

  async setMembership(userId: string, id: string, m: MembershipDto) {
    await this.assert(userId);
    const [u] = await this.db.select({ admin: users.isPlatformAdmin }).from(users).where(eq(users.id, id));
    if (!u) throw notFound('Utilizador');
    await this.db.transaction((tx) => this.addMember(tx, id, m, !u.admin));
    await this.audit.log({ companyId: m.companyId, userId, action: 'PLATFORM_MEMBER', entity: 'user', entityId: id, data: m });
    return this.userCompanies(userId, id);
  }

  async removeMembership(userId: string, id: string, companyId: string) {
    await this.assert(userId);
    await this.db.delete(companyUsers).where(and(eq(companyUsers.companyId, companyId), eq(companyUsers.userId, id)));
    await this.audit.log({ companyId, userId, action: 'PLATFORM_MEMBER_OUT', entity: 'user', entityId: id });
    return this.userCompanies(userId, id);
  }

  async invites(userId: string, companyId: string) {
    await this.assert(userId);
    return this.db
      .select({ id: invites.id, email: invites.email, role: invites.role, expiresAt: invites.expiresAt, acceptedAt: invites.acceptedAt, revokedAt: invites.revokedAt })
      .from(invites)
      .where(eq(invites.companyId, companyId))
      .orderBy(sql`${invites.createdAt} desc`);
  }
}

@Controller('platform')
export class PlatformController {
  constructor(private readonly svc: PlatformService) {}

  @NoCompany() @Get('companies') companies(@CurrentUser() u: AuthUser) {
    return this.svc.companies(u.id);
  }
  @NoCompany() @Post('companies') create(@CurrentUser() u: AuthUser, @Body() dto: NewClientDto) {
    return this.svc.createClient(u.id, dto);
  }
  @NoCompany() @Put('companies/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateClientDto) {
    return this.svc.updateClient(u.id, id, dto);
  }
  @NoCompany() @Post('companies/:id/invite') invite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InviteAdminDto) {
    return this.svc.inviteAdmin(u.id, id, dto);
  }
  @NoCompany() @Get('companies/:id/invites') companyInvites(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.invites(u.id, id);
  }
  @NoCompany() @Post('companies/:id/join') join(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.join(u.id, id);
  }
  @NoCompany() @Post('companies/:id/leave') leave(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.leave(u.id, id);
  }
  @NoCompany() @Get('producer') producer(@CurrentUser() u: AuthUser) {
    return this.svc.producer(u.id);
  }
  @NoCompany() @Put('producer') saveProducer(@CurrentUser() u: AuthUser, @Body() dto: ProducerDto) {
    return this.svc.saveProducer(u.id, dto);
  }
  @NoCompany() @Get('ai-usage') aiUsage(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    return this.svc.aiUsage(u.id, month);
  }
  @NoCompany() @Put('ai-pricing') aiPricing(@CurrentUser() u: AuthUser, @Body() dto: AiPricingDto) {
    return this.svc.saveAiPricing(u.id, dto);
  }
  @NoCompany() @Get('users') users(@CurrentUser() u: AuthUser) {
    return this.svc.users(u.id);
  }
  @NoCompany() @Post('users') createUser(@CurrentUser() u: AuthUser, @Body() dto: NewPlatformUserDto) {
    return this.svc.createUser(u.id, dto);
  }
  @NoCompany() @Get('users/:id/companies') userCompanies(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.userCompanies(u.id, id);
  }
  @NoCompany() @Put('users/:id/companies') setMembership(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MembershipDto) {
    return this.svc.setMembership(u.id, id, dto);
  }
  @NoCompany() @Delete('users/:id/companies/:cid') removeMembership(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('cid', ParseUUIDPipe) cid: string) {
    return this.svc.removeMembership(u.id, id, cid);
  }
  @NoCompany() @Get('companies/:id/profiles') companyProfiles(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.companyProfiles(u.id, id);
  }
  @NoCompany() @Put('users/:id') updateUser(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PlatformUserDto) {
    return this.svc.updateUser(u.id, id, dto);
  }
}

@Module({ controllers: [PlatformController], providers: [PlatformService] })
export class PlatformModule {}
