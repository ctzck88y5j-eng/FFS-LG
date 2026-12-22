import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../common/auth.decorators';
import { bad, notFound } from '../common/errors';
import { DEFAULT_PROFILES, LEVELS, MODULES, normalize, permissionsForRole, RIGHTS } from '../common/permissions';
import { type Database, InjectDb, type Tx } from '../database/database.module';
import { accessProfiles, companyUsers, salespeople } from '../database/schema';

/** Funções habituais (lista de sugestões; a função é texto livre) */
export const JOB_TITLES = [
  'Gerente',
  'Diretor(a) comercial',
  'Vendedor(a)',
  'Vendedor(a) de balcão',
  'Chefe de armazém',
  'Operador(a) de armazém',
  'Motorista',
  'Compras',
  'Financeiro / Contabilidade',
  'Administrativo(a)',
  'Recursos humanos',
  'Técnico(a)',
];

class ProfileDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsIn(['ADMIN', 'MANAGER', 'USER']) baseRole: 'ADMIN' | 'MANAGER' | 'USER';
  @IsObject() permissions: any;
}

/** Cria os perfis-tipo numa empresa que ainda não os tem */
export async function seedProfiles(db: Database | Tx, companyId: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(accessProfiles)
    .where(eq(accessProfiles.companyId, companyId));
  if (n > 0) return;
  await db
    .insert(accessProfiles)
    .values(DEFAULT_PROFILES.map((p) => ({ companyId, name: p.name, description: p.description, baseRole: p.baseRole, permissions: p.permissions, systemKey: p.key })))
    .onConflictDoNothing();
}

@Injectable()
export class ProfilesService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(companyId: string) {
    await seedProfiles(this.db, companyId);
    const rows = await this.db.select().from(accessProfiles).where(eq(accessProfiles.companyId, companyId)).orderBy(accessProfiles.createdAt, accessProfiles.name);
    const used = await this.db
      .select({ profileId: companyUsers.profileId, n: sql<number>`count(*)::int` })
      .from(companyUsers)
      .where(eq(companyUsers.companyId, companyId))
      .groupBy(companyUsers.profileId);
    const usedBy = new Map(used.map((u) => [u.profileId, u.n]));
    return rows.map((r) => ({ ...r, permissions: normalize(r.permissions as any), users: usedBy.get(r.id) ?? 0 }));
  }

  meta() {
    return { modules: MODULES, levels: LEVELS, rights: RIGHTS, jobTitles: JOB_TITLES };
  }

  async me(ctx: CompanyContext, userId: string) {
    const [m] = await this.db
      .select({ profileId: companyUsers.profileId, jobTitle: companyUsers.jobTitle, salespersonId: companyUsers.salespersonId })
      .from(companyUsers)
      .where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.userId, userId)));
    const [p] = m?.profileId ? await this.db.select().from(accessProfiles).where(eq(accessProfiles.id, m.profileId)) : [];
    const [sp] = m?.salespersonId ? await this.db.select({ name: salespeople.name }).from(salespeople).where(eq(salespeople.id, m.salespersonId)) : [];
    return {
      profile: p ? { id: p.id, name: p.name } : null,
      jobTitle: m?.jobTitle ?? '',
      salesperson: sp?.name ?? null,
      salespersonId: m?.salespersonId ?? null,
      perms: ctx.perms ?? permissionsForRole(ctx.role),
    };
  }

  async create(ctx: CompanyContext, user: AuthUser, dto: ProfileDto) {
    const [r] = await this.db
      .insert(accessProfiles)
      .values({ companyId: ctx.companyId, name: dto.name.trim(), description: dto.description ?? '', baseRole: dto.baseRole, permissions: normalize(dto.permissions) })
      .onConflictDoNothing()
      .returning();
    if (!r) throw bad('Já existe um perfil com esse nome');
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'profile', entityId: r.id, data: dto });
    return r;
  }

  async update(ctx: CompanyContext, user: AuthUser, id: string, dto: ProfileDto) {
    const [cur] = await this.db
      .select()
      .from(accessProfiles)
      .where(and(eq(accessProfiles.id, id), eq(accessProfiles.companyId, ctx.companyId)));
    if (!cur) throw notFound('Perfil');
    const perms = normalize(dto.permissions);
    // não deixar a empresa sem ninguém que administre: o próprio administrador não pode cortar a Configuração do seu perfil
    if (ctx.profileId === id && perms.modules.configuracao < 3) throw bad('Este é o seu perfil: não pode retirar-lhe a Configuração total');
    const [r] = await this.db
      .update(accessProfiles)
      .set({ name: dto.name.trim(), description: dto.description ?? '', baseRole: dto.baseRole, permissions: perms })
      .where(eq(accessProfiles.id, id))
      .returning();
    // o papel dos utilizadores com este perfil acompanha o papel equivalente do perfil
    await this.db
      .update(companyUsers)
      .set({ role: dto.baseRole })
      .where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.profileId, id)));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'UPDATE', entity: 'profile', entityId: id, data: dto });
    return r;
  }

  async remove(ctx: CompanyContext, user: AuthUser, id: string) {
    const [cur] = await this.db
      .select()
      .from(accessProfiles)
      .where(and(eq(accessProfiles.id, id), eq(accessProfiles.companyId, ctx.companyId)));
    if (!cur) throw notFound('Perfil');
    if (cur.systemKey === 'admin') throw bad('O perfil Administrador não pode ser apagado');
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(companyUsers)
      .where(and(eq(companyUsers.companyId, ctx.companyId), eq(companyUsers.profileId, id)));
    if (n > 0) throw bad(`Há ${n} utilizador(es) com este perfil: atribua-lhes outro primeiro`);
    await this.db.delete(accessProfiles).where(eq(accessProfiles.id, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'DELETE', entity: 'profile', entityId: id });
  }
}

@Controller('profiles')
export class ProfilesController {
  constructor(private readonly svc: ProfilesService) {}

  @Get('me') me(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.me(c, u.id);
  }
  @Get('meta') meta() {
    return this.svc.meta();
  }
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Roles('ADMIN') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ProfileDto) {
    return this.svc.create(c, u, dto);
  }
  @Roles('ADMIN') @Put(':id') update(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProfileDto) {
    return this.svc.update(c, u, id, dto);
  }
  @Roles('ADMIN') @Delete(':id') remove(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c, u, id);
  }
}

@Module({ providers: [ProfilesService], controllers: [ProfilesController], exports: [ProfilesService] })
export class ProfilesModule {}
