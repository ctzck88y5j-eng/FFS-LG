import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { bad } from '../common/errors';
import type { Database, Tx } from '../database/database.module';
import { companies, companyUsers, invites, users } from '../database/schema';

export const INVITE_DAYS = 7;
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Limite de utilizadores da empresa (os administradores da plataforma não contam) */
export async function checkUserLimit(db: Database | Tx, companyId: string, adding = 1, ignoreEmail?: string) {
  const [c] = await db.select({ max: companies.maxUsers }).from(companies).where(eq(companies.id, companyId));
  if (!c?.max) return;
  const [{ n }] = (
    await db.execute(sql`
    select (select count(*)::int from company_users cu join users u on u.id = cu.user_id where cu.company_id = ${companyId} and not u.is_platform_admin)
         + (select count(*)::int from invites i where i.company_id = ${companyId} and i.accepted_at is null and i.revoked_at is null
              and i.expires_at > now() and (${ignoreEmail ?? ''} = '' or lower(i.email) <> lower(${ignoreEmail ?? ''}))) as n`)
  ).rows as Array<{ n: number }>;
  if (n + adding > c.max) throw new ForbiddenException(`O plano desta empresa permite ${c.max} utilizador(es). Peça ao fornecedor do programa para aumentar o limite.`);
}

export async function createInvite(
  db: Database | Tx,
  i: {
    companyId: string;
    email: string;
    name?: string;
    role: 'ADMIN' | 'MANAGER' | 'USER';
    profileId: string | null;
    jobTitle?: string;
    salespersonId?: string | null;
    createdBy: string;
  },
) {
  const email = i.email.trim().toLowerCase();
  const [member] = await db
    .select({ id: users.id })
    .from(companyUsers)
    .innerJoin(users, eq(users.id, companyUsers.userId))
    .where(and(eq(companyUsers.companyId, i.companyId), eq(users.email, email)));
  if (member) throw bad('Este utilizador já tem acesso a esta empresa');
  await checkUserLimit(db, i.companyId, 1, email);
  // um convite pendente por email e empresa: o novo substitui o anterior
  await db
    .update(invites)
    .set({ revokedAt: new Date() })
    .where(and(eq(invites.companyId, i.companyId), eq(invites.email, email), isNull(invites.acceptedAt), isNull(invites.revokedAt)));
  const token = randomBytes(24).toString('base64url');
  const [inv] = await db
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      email,
      name: (i.name ?? '').trim(),
      companyId: i.companyId,
      role: i.role,
      profileId: i.profileId,
      jobTitle: (i.jobTitle ?? '').trim(),
      salespersonId: i.salespersonId ?? null,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000),
      createdBy: i.createdBy,
    })
    .returning();
  return { id: inv.id, email, expiresAt: inv.expiresAt, path: `/convite/${token}` };
}

export async function findInvite(db: Database | Tx, token: string) {
  const [inv] = await db
    .select()
    .from(invites)
    .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date())));
  return inv ?? null;
}
