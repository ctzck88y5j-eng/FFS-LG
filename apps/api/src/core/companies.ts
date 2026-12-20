import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, MinLength } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, NoCompany, Roles } from '../common/auth.decorators';
import { bad, notFound } from '../common/errors';
import { type Database, InjectDb } from '../database/database.module';
import { accessProfiles, companies, companyUsers, documents, users } from '../database/schema';
import { normalize } from '../common/permissions';
import { isValidPortugueseNif } from '../modules/sales/fiscal/nif';
import { setupCompany } from './company-setup';
import { seedProfiles } from './profiles';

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
  @IsOptional() @IsString() shareCapital?: string;
  @IsOptional() @IsString() commercialRegistry?: string;
  @IsOptional() @IsBoolean() allowNegativeStock?: boolean;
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

  @Get() get(@Company() ctx: CompanyContext) {
    return this.svc.get(ctx.companyId);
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

  @Roles('MANAGER') @Get('audit') auditLog(@Company() ctx: CompanyContext) {
    return this.audit.list(ctx.companyId);
  }
}

@Module({ controllers: [CompaniesController], providers: [CompaniesService], exports: [CompaniesService] })
export class CompaniesModule {}
