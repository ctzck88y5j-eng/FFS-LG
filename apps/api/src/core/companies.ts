import { Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, NoCompany, Roles } from '../common/auth.decorators';
import { bad, notFound } from '../common/errors';
import { type Database, InjectDb } from '../database/database.module';
import { accessProfiles, companies, companyUsers, documents, invites, users } from '../database/schema';
import { normalize } from '../common/permissions';
import { isValidPortugueseNif } from '../modules/sales/fiscal/nif';
import { setupCompany } from './company-setup';
import { seedProfiles } from './profiles';
import { checkUserLimit, createInvite } from './invites';
import { DEFAULT_GOODS_TEXT, DEFAULT_PRINT, DEFAULT_RGPD_TEXT, type PrintSettings, printSettingsOf } from './print-settings';

class CompanyDto {
  @IsString() @Length(2, 200) name: string;
  @IsString() taxId: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsIn(['PT', 'PT-AC', 'PT-MA']) fiscalRegion?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() website?: string;
  @IsOptional() @IsString() iban?: string;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : value))
  @Matches(/^([A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?)?$/, { message: 'BIC/SWIFT inválido: 8 ou 11 carateres, por exemplo BBPIPTPL' })
  swift?: string;
  @IsOptional() @IsString() shareCapital?: string;
  @IsOptional() @IsString() commercialRegistry?: string;
}

class AddUserDto {
  @IsEmail() email: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() @MinLength(8) password?: string;
  @IsOptional() @IsIn(['ADMIN', 'MANAGER', 'USER']) role?: 'ADMIN' | 'MANAGER' | 'USER';
  @IsOptional() @IsUUID() profileId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) jobTitle?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
}

class InviteDto {
  @IsEmail() email: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsIn(['ADMIN', 'MANAGER', 'USER']) role?: 'ADMIN' | 'MANAGER' | 'USER';
  @IsOptional() @IsUUID() profileId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) jobTitle?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
}

class LogoDto {
  /** data URL PNG ou JPEG; null retira o logótipo */
  @ValidateIf((o) => o.logo !== null)
  @IsString()
  @Matches(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, { message: 'O logótipo tem de ser uma imagem PNG ou JPEG' })
  @MaxLength(1_500_000, { message: 'O logótipo é demasiado grande (máx. ~1 MB)' })
  logo: string | null;
}

class PrintDto {
  @IsOptional() @IsIn(['classico', 'moderno', 'simples']) layout?: PrintSettings['layout'];
  @IsOptional() @Matches(/^(#[0-9a-fA-F]{6})?$/, { message: 'Cor inválida' }) color?: string;
  @IsOptional() @IsBoolean() showRgpd?: boolean;
  @IsOptional() @IsString() @MaxLength(1200) rgpdText?: string;
  @IsOptional() @IsBoolean() showGoods?: boolean;
  @IsOptional() @IsString() @MaxLength(600) goodsText?: string;
  @IsOptional() @IsBoolean() goodsOnGuides?: boolean;
  @IsOptional() @IsString() @MaxLength(600) footerText?: string;
}

class UpdateMemberDto {
  @IsOptional() @IsIn(['ADMIN', 'MANAGER', 'USER']) role?: 'ADMIN' | 'MANAGER' | 'USER';
  @IsOptional() @IsUUID() profileId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) jobTitle?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
}

@Injectable()
export class CompaniesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async get(companyId: string) {
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    if (!c) throw notFound('Empresa');
    return c;
  }

  async create(userId: string, dto: CompanyDto) {
    const [u] = await this.db.select({ a: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
    if (!u?.a) throw new ForbiddenException('Só o administrador da plataforma pode criar empresas (Administração da plataforma)');
    if (!isValidPortugueseNif(dto.taxId)) throw bad('NIF inválido');
    return this.db.transaction(async (tx) => {
      const [c] = await tx.insert(companies).values(dto).returning();
      await setupCompany(tx, c.id);
      await seedProfiles(tx, c.id);
      const [admin] = await tx
        .select({ id: accessProfiles.id })
        .from(accessProfiles)
        .where(and(eq(accessProfiles.companyId, c.id), eq(accessProfiles.systemKey, 'admin')));
      await tx.insert(companyUsers).values({ companyId: c.id, userId, role: 'ADMIN', profileId: admin?.id ?? null, jobTitle: 'Gerente' });
      await this.audit.log({ companyId: c.id, userId, action: 'CREATE', entity: 'company', entityId: c.id }, tx);
      return c;
    });
  }

  async update(ctx: CompanyContext, userId: string, dto: CompanyDto) {
    const current = await this.get(ctx.companyId);
    if (!isValidPortugueseNif(dto.taxId)) throw bad('NIF inválido');
    if (dto.taxId !== current.taxId) {
      const [{ n }] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(documents)
        .where(eq(documents.companyId, ctx.companyId));
      if (n > 0) throw bad('Não é possível alterar o NIF de uma empresa com documentos emitidos');
    }
    const [c] = await this.db
      .update(companies)
      .set({ ...dto, updatedAt: new Date() })
      .where(eq(companies.id, ctx.companyId))
      .returning();
    await this.audit.log({ companyId: ctx.companyId, userId, action: 'UPDATE', entity: 'company', entityId: c.id, data: dto });
    return c;
  }

  members(companyId: string) {
    return this.db
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        active: users.active,
        role: companyUsers.role,
        salespersonId: companyUsers.salespersonId,
        profileId: companyUsers.profileId,
        jobTitle: companyUsers.jobTitle,
      })
      .from(companyUsers)
      .innerJoin(users, eq(users.id, companyUsers.userId))
      .where(eq(companyUsers.companyId, companyId))
      .orderBy(users.name);
  }

  /** Papel e perfil a gravar: com perfil, o papel é o equivalente do perfil */
  private async resolveAccess(companyId: string, dto: { role?: 'ADMIN' | 'MANAGER' | 'USER'; profileId?: string | null }) {
    if (dto.profileId) {
      const [p] = await this.db
        .select()
        .from(accessProfiles)
        .where(and(eq(accessProfiles.id, dto.profileId), eq(accessProfiles.companyId, companyId)));
      if (!p) throw bad('Perfil inexistente');
      return { role: p.baseRole, profileId: p.id, admin: normalize(p.permissions as any).modules.configuracao >= 3 };
    }
    if (!dto.role) throw bad('Escolha o perfil do utilizador');
    return { role: dto.role, profileId: null, admin: dto.role === 'ADMIN' };
  }

  async addMember(ctx: CompanyContext, actor: string, dto: AddUserDto) {
    const email = dto.email.toLowerCase();
    let [u] = await this.db.select().from(users).where(eq(users.email, email));
    const [already] = u
      ? await this.db
          .select({ id: companyUsers.userId })
          .from(companyUsers)
          .where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.userId, u.id)))
      : [];
    if (!already && !u?.isPlatformAdmin) await checkUserLimit(this.db, ctx.companyId, 1, email);
    if (!u) {
      if (!dto.password || !dto.name) throw bad('Utilizador novo: indique nome e palavra-passe (mín. 8 carateres)');
      [u] = await this.db
        .insert(users)
        .values({ email, name: dto.name, passwordHash: await bcrypt.hash(dto.password, 10) })
        .returning();
    }
    const acc = await this.resolveAccess(ctx.companyId, dto);
    const set = { role: acc.role, profileId: acc.profileId, jobTitle: (dto.jobTitle ?? '').trim(), salespersonId: dto.salespersonId ?? null };
    await this.db
      .insert(companyUsers)
      .values({ companyId: ctx.companyId, userId: u.id, ...set })
      .onConflictDoUpdate({ target: [companyUsers.companyId, companyUsers.userId], set });
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'ADD_MEMBER', entity: 'user', entityId: u.id, data: set });
    return { userId: u.id };
  }

  async updateMember(ctx: CompanyContext, actor: string, userId: string, dto: UpdateMemberDto) {
    const acc = await this.resolveAccess(ctx.companyId, dto);
    if (userId === actor && !acc.admin) throw bad('Não pode retirar a si próprio o perfil de administrador');
    await this.db
      .update(companyUsers)
      .set({ role: acc.role, profileId: acc.profileId, jobTitle: (dto.jobTitle ?? '').trim(), salespersonId: dto.salespersonId ?? null })
      .where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.userId, userId)));
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'UPDATE_MEMBER', entity: 'user', entityId: userId, data: dto });
  }

  // ── convites ──
  async invite(ctx: CompanyContext, actor: string, dto: InviteDto) {
    const acc = await this.resolveAccess(ctx.companyId, dto);
    const inv = await createInvite(this.db, {
      companyId: ctx.companyId,
      email: dto.email,
      name: dto.name,
      role: acc.role,
      profileId: acc.profileId,
      jobTitle: dto.jobTitle,
      salespersonId: dto.salespersonId ?? null,
      createdBy: actor,
    });
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'INVITE', entity: 'invite', entityId: inv.id, data: { email: inv.email, role: acc.role } });
    return inv;
  }

  invites(companyId: string) {
    return this.db
      .select({
        id: invites.id,
        email: invites.email,
        name: invites.name,
        role: invites.role,
        jobTitle: invites.jobTitle,
        expiresAt: invites.expiresAt,
        createdAt: invites.createdAt,
      })
      .from(invites)
      .where(and(eq(invites.companyId, companyId), sql`${invites.acceptedAt} is null and ${invites.revokedAt} is null and ${invites.expiresAt} > now()`))
      .orderBy(sql`${invites.createdAt} desc`);
  }

  async revokeInvite(ctx: CompanyContext, actor: string, id: string) {
    await this.db
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(and(eq(invites.id, id), eq(invites.companyId, ctx.companyId)));
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'REVOKE_INVITE', entity: 'invite', entityId: id });
  }

  // ── logótipo e impressão ──
  async setLogo(ctx: CompanyContext, actor: string, logo: string | null) {
    await this.db.update(companies).set({ logo, updatedAt: new Date() }).where(eq(companies.id, ctx.companyId));
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: logo ? 'SET_LOGO' : 'REMOVE_LOGO', entity: 'company', entityId: ctx.companyId });
    return { ok: true };
  }

  async setPrint(ctx: CompanyContext, actor: string, dto: PrintDto) {
    const c = await this.get(ctx.companyId);
    const next = { ...DEFAULT_PRINT, ...((c.printSettings ?? {}) as Partial<PrintSettings>), ...dto };
    await this.db.update(companies).set({ printSettings: next, updatedAt: new Date() }).where(eq(companies.id, ctx.companyId));
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'UPDATE_PRINT', entity: 'company', entityId: ctx.companyId, data: dto });
    return next;
  }

  async removeMember(ctx: CompanyContext, actor: string, userId: string) {
    if (userId === actor) throw bad('Não pode remover-se a si próprio');
    await this.db.delete(companyUsers).where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.userId, userId)));
    await this.audit.log({ companyId: ctx.companyId, userId: actor, action: 'REMOVE_MEMBER', entity: 'user', entityId: userId });
  }
}

@Controller('company')
export class CompaniesController {
  constructor(
    private readonly svc: CompaniesService,
    private readonly audit: AuditService,
  ) {}

  @Get() async get(@Company() ctx: CompanyContext) {
    // as notas internas do fornecedor do programa não são mostradas ao cliente
    const { platformNotes: _n, ...c } = await this.svc.get(ctx.companyId);
    return { ...c, printSettings: printSettingsOf(c), defaults: { rgpdText: DEFAULT_RGPD_TEXT, goodsText: DEFAULT_GOODS_TEXT } };
  }

  @Roles('ADMIN') @Put() update(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CompanyDto) {
    return this.svc.update(ctx, u.id, dto);
  }

  @NoCompany() @Post() create(@CurrentUser() u: AuthUser, @Body() dto: CompanyDto) {
    return this.svc.create(u.id, dto);
  }

  @Get('members') members(@Company() ctx: CompanyContext) {
    return this.svc.members(ctx.companyId);
  }

  @Roles('ADMIN') @Post('members') addMember(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: AddUserDto) {
    return this.svc.addMember(ctx, u.id, dto);
  }

  @Roles('ADMIN') @Put('members/:userId') updateMember(
    @Company() ctx: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.svc.updateMember(ctx, u.id, userId, dto);
  }

  @Roles('ADMIN') @Delete('members/:userId') removeMember(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.svc.removeMember(ctx, u.id, userId);
  }

  @Roles('ADMIN') @Post('invites') invite(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: InviteDto) {
    return this.svc.invite(ctx, u.id, dto);
  }

  @Roles('ADMIN') @Get('invites') invites(@Company() ctx: CompanyContext) {
    return this.svc.invites(ctx.companyId);
  }

  @Roles('ADMIN') @Delete('invites/:id') revokeInvite(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.revokeInvite(ctx, u.id, id);
  }

  @Roles('ADMIN') @Put('logo') logo(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: LogoDto) {
    return this.svc.setLogo(ctx, u.id, dto.logo);
  }

  @Roles('ADMIN') @Put('print') print(@Company() ctx: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PrintDto) {
    return this.svc.setPrint(ctx, u.id, dto);
  }

  @Roles('MANAGER') @Get('audit') auditLog(@Company() ctx: CompanyContext) {
    return this.audit.list(ctx.companyId);
  }
}

@Module({ controllers: [CompaniesController], providers: [CompaniesService], exports: [CompaniesService] })
export class CompaniesModule {}
