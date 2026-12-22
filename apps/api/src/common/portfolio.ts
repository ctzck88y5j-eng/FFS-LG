import { sql, type SQL } from 'drizzle-orm';

/**
 * Carteira de um vendedor: o cliente pertence-lhe se ele é o vendedor do cliente
 * ou de algum estabelecimento ativo desse cliente (cada estabelecimento pode ter vendedor próprio).
 * `customerId` é a expressão SQL do id do cliente e `customerSp` a do vendedor do cliente (ex.: sql`c.id`, sql`c.salesperson_id`).
 */
export function customerInPortfolio(salespersonId: string, customerId: SQL = sql`c.id`, customerSp: SQL = sql`c.salesperson_id`): SQL {
  return sql`(${customerSp} = ${salespersonId} or exists (select 1 from customer_sites cs_p where cs_p.customer_id = ${customerId} and cs_p.active and cs_p.salesperson_id = ${salespersonId}))`;
}

/** Vendedor responsável por um documento: o do documento; se não tiver, o do estabelecimento; por fim o do cliente. */
export const documentSalesperson = (d = 'd', c = 'c') =>
  sql.raw(`coalesce(${d}.salesperson_id, (select cs_s.salesperson_id from customer_sites cs_s where cs_s.id = ${d}.site_id), ${c}.salesperson_id)`);

/** Nomes dos vendedores de um cliente (o do cliente e os dos estabelecimentos), separados por vírgula. */
export const customerSalespeopleNames = (c = 'c') =>
  sql.raw(`(select string_agg(distinct sp_n.name, ', ') from salespeople sp_n where sp_n.id = ${c}.salesperson_id
    or sp_n.id in (select cs_n.salesperson_id from customer_sites cs_n where cs_n.customer_id = ${c}.id and cs_n.active))`);
