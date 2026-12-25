import { Body, Controller, Get, Injectable, Module, Param, Post, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { IsEmail, IsOptional, IsString, MinLength, Length } from 'class-validator';
import { eq, sql } from 'drizzle-orm';
import { config } from '../config';
import { AuditService } from '../common/audit.service';
import { type AuthUser, CurrentUser, NoCompany, Public } from '../common/auth.decorators';
import { bad } from '../common/errors';
import { type Database, InjectDb } from '../database/database.module';
import { companies, companyUsers, invites, users } from '../database/schema';
import { isValidPortugueseNif } from '../modules/sales/fiscal/nif';
import { setupCompany } from './company-setup';
import { checkUserLimit, findInvite } from './invites';

class LoginDto {
  @IsEmail() email: string;
  @IsString() password: string;
}

class AcceptInviteDto {
  @IsOptional() @IsString() @Length(2, 200) name?: string;
  @IsString() @MinLength(8) password: string;
}

class RegisterDto {
  @IsString() @Length(2, 200) name: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) password: string;
  @IsString() @Length(2, 200) companyName: string;
  @IsString() companyTaxId: string;
  @IsOptional() @IsString() fiscalRegion?: string;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string) {
    const [u] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase()));
    if (!u || !u.active || !(await bcrypt.compare(password, u.passwordHash))) throw new UnauthorizedException('Email ou palavra-passe inválidos');
    await this.audit.log({ userId: u.id, action: 'LOGIN', entity: 'user', entityId: u.id });
    return { token: await this.jwt.signAsync({ sub: u.id }), user: { id: u.id, email: u.email, name: u.name } };
  }

  /** Registo inicial: só é permitido quando ainda não existem utilizadores (instalação nova). */
  async register(dto: RegisterDto) {
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(users);
    if (n > 0) throw new ConflictException('O registo inicial já foi feito. Peça acesso a um administrador.');
    if (!isValidPortugueseNif(dto.companyTaxId)) throw bad('NIF da empresa inválido');
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const result = await this.db.transaction(async (tx) => {
      const [u] = await tx.insert(users).values({ email: dto.email.toLowerCase(), name: dto.name, passwordHash }).returning();
      const [c] = await tx
        .insert(companies)
        .values({ name: dto.companyName, taxId: dto.companyTaxId, fiscalRegion: dto.fiscalRegion ?? 'PT' })
        .returning();
      await tx.insert(companyUsers).values({ companyId: c.id, userId: u.id, role: 'ADMIN' });
      // o primeiro utilizador da instalação é o administrador da plataforma
      await tx.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, u.id));
      await setupCompany(tx, c.id);
      await this.audit.log({ companyId: c.id, userId: u.id, action: 'REGISTER', entity: 'company', entityId: c.id }, tx);
      return u;
    });
    return this.login(result.email, dto.password);
  }

  async me(userId: string) {
    const [u] = await this.db.select({ id: users.id, email: users.email, name: users.name, isPlatformAdmin: users.isPlatformAdmin }).from(users).where(eq(users.id, userId));
    const list = await this.db
      .select({
        id: companies.id,
        name: companies.name,
        taxId: companies.taxId,
        role: companyUsers.role,
        isSandbox: companies.isSandbox,
        sandboxOfId: companies.sandboxOfId,
        status: companies.status,
        suspendedReason: companies.suspendedReason,
      })
      .from(companyUsers)
      .innerJoin(companies, eq(companies.id, companyUsers.companyId))
      .where(eq(companyUsers.userId, userId))
      .orderBy(companies.name);
    return { user: u, companies: list };
  }

  /** Convite: dados para a página de aceitação (sem expor o token guardado) */
  async invite(token: string) {
    const inv = await findInvite(this.db, token);
    if (!inv) return { valid: false };
    const [c] = await this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, inv.companyId));
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, inv.email));
    return { valid: true, email: inv.email, name: inv.name, companyName: c?.name ?? '', existingUser: !!u, expiresAt: inv.expiresAt };
  }

  /** Aceitar o convite: cria a conta (ou confirma a palavra-passe de quem já tem conta) e dá acesso à empresa */
  async acceptInvite(token: string, dto: AcceptInviteDto) {
    const inv = await findInvite(this.db, token);
    if (!inv) throw bad('O convite é inválido, expirou ou já foi usado. Peça um convite novo.');
    const userId = await this.db.transaction(async (tx) => {
      let [u] = await tx.select().from(users).where(eq(users.email, inv.email));
      if (u) {
        if (!u.active) throw new UnauthorizedException('Utilizador inativo');
        if (!(await bcrypt.compare(dto.password, u.passwordHash))) throw new UnauthorizedException('Palavra-passe errada: use a palavra-passe da sua conta');
      } else {
        const name = (dto.name ?? inv.name).trim();
        if (name.length < 2) throw bad('Indique o seu nome');
        [u] = await tx
          .insert(users)
          .values({ email: inv.email, name, passwordHash: await bcrypt.hash(dto.password, 10) })
          .returning();
      }
      await checkUserLimit(tx, inv.companyId, 0);
      const set = { role: inv.role, profileId: inv.profileId, jobTitle: inv.jobTitle, salespersonId: inv.salespersonId };
      await tx
        .insert(companyUsers)
        .values({ companyId: inv.companyId, userId: u.id, ...set })
        .onConflictDoUpdate({ target: [companyUsers.companyId, companyUsers.userId], set });
      await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, inv.id));
      await this.audit.log({ companyId: inv.companyId, userId: u.id, action: 'ACCEPT_INVITE', entity: 'invite', entityId: inv.id }, tx);
      return u.id;
    });
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    return { token: await this.jwt.signAsync({ sub: u.id }), user: { id: u.id, email: u.email, name: u.name }, companyId: inv.companyId };
  }

  async needsSetup() {
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(users);
    return { needsSetup: n === 0 };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('login') login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @Public() @Post('register') register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public() @Get('invite/:token') invite(@Param('token') token: string) {
    return this.auth.invite(token);
  }

  @Public() @Post('invite/:token') acceptInvite(@Param('token') token: string, @Body() dto: AcceptInviteDto) {
    return this.auth.acceptInvite(token, dto);
  }

  @Public() @Get('setup') setup() {
    return this.auth.needsSetup();
  }

  /** Versão instalada (mostrada em Configuração; confirma que uma atualização chegou ao servidor) */
  @Public() @Get('version') version() {
    return { version: process.env.SOFTWARE_VERSION ?? '0.1.0', build: process.env.APP_BUILD ?? 'local', builtAt: process.env.APP_BUILT_AT ?? null };
  }

  @NoCompany() @Get('me') me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }
}

@Module({
  imports: [JwtModule.register({ global: true, secret: config.jwtSecret, signOptions: { expiresIn: config.jwtExpiresIn as never } })],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
