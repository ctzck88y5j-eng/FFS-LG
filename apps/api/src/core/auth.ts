import { Body, Controller, Get, Injectable, Module, Post, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { IsEmail, IsOptional, IsString, MinLength, Length } from 'class-validator';
import { eq, sql } from 'drizzle-orm';
import { config } from '../config';
import { AuditService } from '../common/audit.service';
import { type AuthUser, CurrentUser, NoCompany, Public } from '../common/auth.decorators';
import { bad } from '../common/errors';
import { type Database, InjectDb } from '../database/database.module';
import { companies, companyUsers, users } from '../database/schema';
import { isValidPortugueseNif } from '../modules/sales/fiscal/nif';
import { setupCompany } from './company-setup';

class LoginDto {
  @IsEmail() email: string;
  @IsString() password: string;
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
      await setupCompany(tx, c.id);
      await this.audit.log({ companyId: c.id, userId: u.id, action: 'REGISTER', entity: 'company', entityId: c.id }, tx);
      return u;
    });
    return this.login(result.email, dto.password);
  }

  async me(userId: string) {
    const [u] = await this.db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, userId));
    const list = await this.db
      .select({ id: companies.id, name: companies.name, taxId: companies.taxId, role: companyUsers.role, isSandbox: companies.isSandbox, sandboxOfId: companies.sandboxOfId })
      .from(companyUsers)
      .innerJoin(companies, eq(companies.id, companyUsers.companyId))
      .where(eq(companyUsers.userId, userId))
      .orderBy(companies.name);
    return { user: u, companies: list };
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
