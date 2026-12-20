import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permissions } from './permissions';

export type Role = 'ADMIN' | 'MANAGER' | 'USER';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface CompanyContext {
  companyId: string;
  role: Role;
  salespersonId: string | null;
  /** Permissões efetivas (do perfil, ou do papel quando não há perfil). Ausente em contextos internos. */
  perms?: Permissions;
  profileId?: string | null;
}

export const IS_PUBLIC = 'isPublic';
/** Rota sem autenticação */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const NO_COMPANY = 'noCompany';
/** Rota autenticada que não exige empresa selecionada (cabeçalho X-Company-Id) */
export const NoCompany = () => SetMetadata(NO_COMPANY, true);

export const ROLES = 'roles';
/** Papéis mínimos exigidos na empresa ativa */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);

export const Company = createParamDecorator((_: unknown, ctx: ExecutionContext): CompanyContext => ctx.switchToHttp().getRequest().company);
