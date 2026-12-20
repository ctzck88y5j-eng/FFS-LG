import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { bad } from '../../common/errors';
import type { Tx } from '../../database/database.module';
import { employees, salespeople } from '../../database/schema';

type Employee = typeof employees.$inferSelect;

/** A função na ficha do colaborador decide se é vendedor: Vendedor, Vendedora, Comercial, Delegado comercial… */
export const isSalesRole = (jobTitle?: string | null) =>
  /vended|vendas|comercial|key account|gestor de (mercado|conta|cliente)|delegado|promotor/i.test(jobTitle ?? '') && !/assistente/i.test(jobTitle ?? '');

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Os vendedores vêm da ficha do colaborador (Recursos humanos): o colaborador marcado como vendedor
 * tem um registo de vendedor ligado (o mesmo id fica nos clientes, documentos, CRM, análises…).
 * Desmarcar ou cessar o contrato desativa o vendedor (os documentos antigos mantêm-no).
 */
export async function syncSalesperson(tx: Tx, e: Employee) {
  const [sp] = await tx.select().from(salespeople).where(eq(salespeople.employeeId, e.id));
  const active = e.isSalesperson && e.active && (!e.terminationDate || e.terminationDate >= today());
  if (!e.isSalesperson) {
    if (sp?.active) await tx.update(salespeople).set({ active: false }).where(eq(salespeople.id, sp.id));
    return sp ?? null;
  }
  const code = (e.salesCode || sp?.code || `V${e.number}`).trim().toUpperCase().slice(0, 20);
  const [clash] = await tx
    .select({ name: salespeople.name })
    .from(salespeople)
    .where(and(eq(salespeople.companyId, e.companyId), eq(salespeople.code, code), sp ? ne(salespeople.id, sp.id) : sql`true`));
  if (clash) throw bad(`O código de vendedor ${code} já é usado por ${clash.name}`);
  const values = { code, name: e.name, email: e.email, phone: e.phone, active };
  if (sp) {
    const [r] = await tx.update(salespeople).set(values).where(eq(salespeople.id, sp.id)).returning();
    return r;
  }
  const [r] = await tx
    .insert(salespeople)
    .values({ ...values, companyId: e.companyId, employeeId: e.id })
    .returning();
  return r;
}

/** Vendedores sem colaborador (dados antigos, importações, demonstração): cria a ficha do colaborador e liga-os */
export async function ensureSalesEmployees(tx: Tx, companyId: string) {
  const loose = await tx
    .select()
    .from(salespeople)
    .where(and(eq(salespeople.companyId, companyId), isNull(salespeople.employeeId)));
  for (const sp of loose) {
    const number = `V-${sp.code}`.slice(0, 20);
    let [e] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.number, number)));
    if (!e)
      [e] = await tx
        .insert(employees)
        .values({
          companyId,
          number,
          name: sp.name,
          email: sp.email,
          phone: sp.phone,
          jobTitle: 'Vendedor',
          department: 'Comercial',
          hireDate: sp.createdAt ? sp.createdAt.toISOString().slice(0, 10) : today(),
          isSalesperson: true,
          salesCode: sp.code,
          active: sp.active,
          notes: 'Criado a partir da lista de vendedores',
        })
        .returning();
    await tx.update(salespeople).set({ employeeId: e.id }).where(eq(salespeople.id, sp.id));
  }
}
