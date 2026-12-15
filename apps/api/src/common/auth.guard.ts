import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { and, eq } from 'drizzle-orm';
import { companyUsers, users } from '../database/schema';
import { type Database, InjectDb } from '../database/database.module';
import { IS_PUBLIC, NO_COMPANY, ROLES, type Role } from './auth.decorators';

/**
 * Guarda global:
 *  1. valida o token JWT (Authorization: Bearer)
 *  2. resolve a empresa ativa (cabeçalho X-Company-Id) e o papel do utilizador nela
 *  3. verifica os papéis exigidos por @Roles()
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectDb() private readonly db: Database,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query?.token as string | undefined);
    if (!token) throw new UnauthorizedException('Sessão inválida');

    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Sessão expirada');
    }
    const [user] = await this.db.select().from(users).where(eq(users.id, payload.sub));
    if (!user || !user.active) throw new UnauthorizedException('Utilizador inativo');
    req.user = { id: user.id, email: user.email, name: user.name };

    if (this.reflector.getAllAndOverride<boolean>(NO_COMPANY, targets)) return true;

    const companyId = (req.headers['x-company-id'] as string | undefined) ?? (req.query?.company as string | undefined);
    if (!companyId || !/^[0-9a-f-]{36}$/i.test(companyId)) throw new ForbiddenException('Empresa não selecionada');
    const [m] = await this.db
      .select()
      .from(companyUsers)
      .where(and(eq(companyUsers.companyId, companyId), eq(companyUsers.userId, user.id)));
    if (!m) throw new ForbiddenException('Sem acesso a esta empresa');
    req.company = { companyId, role: m.role, salespersonId: m.salespersonId };

    const required = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (required?.length) {
      const rank: Record<Role, number> = { USER: 1, MANAGER: 2, ADMIN: 3 };
      const min = Math.min(...required.map((r) => rank[r]));
      if (rank[m.role] < min) throw new ForbiddenException('Permissões insuficientes');
    }
    return true;
  }
}
