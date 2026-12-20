import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../database/database.module';
import { purchaseIssues } from '../../database/schema';

export type IssueInput = Omit<typeof purchaseIssues.$inferInsert, 'year' | 'number'>;

/** Cria uma não conformidade ou reclamação com numeração anual própria */
export async function createIssue(tx: Tx, v: IssueInput) {
  const year = Number(String(v.date).slice(0, 4));
  const kind = v.kind ?? 'NC';
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${v.companyId}:issue:${kind}:${year}`}))`);
  const [{ n }] = await tx
    .select({ n: sql<number>`coalesce(max(${purchaseIssues.number}), 0)::int` })
    .from(purchaseIssues)
    .where(and(eq(purchaseIssues.companyId, v.companyId), eq(purchaseIssues.kind, kind), eq(purchaseIssues.year, year)));
  const [row] = await tx
    .insert(purchaseIssues)
    .values({ ...v, kind, year, number: n + 1 })
    .returning();
  return row;
}
