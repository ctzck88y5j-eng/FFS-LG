import { Global, Injectable, Module } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { dec, s2 } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { PURCHASE_TYPES } from '../purchases/purchases.service';
import { DOCUMENT_TYPES } from '../sales/fiscal/document-types';

/**
 * Simulação de operações.
 *
 * A operação corre numa transação real (com todas as validações), os efeitos são medidos e a
 * transação é desfeita (ou confirmada, se commit = true). Para saber o que mudou:
 *  - linhas escritas pela transação: coluna de sistema xmin = id da transação (sem savepoints);
 *  - estado anterior: lido por outra ligação, que só vê dados confirmados.
 */

export interface DocEffect {
  id: string;
  kind: 'sale' | 'receipt' | 'purchase' | 'payment';
  number: string;
  typeName: string;
  party: string;
  total: string;
  created: boolean;
  before: { status: string; openAmount: string | null; deliveryStatus: string | null } | null;
  after: { status: string; openAmount: string | null; deliveryStatus: string | null };
}
export interface StockEffect {
  productId: string;
  code: string;
  description: string;
  unit: string;
  warehouse: string;
  before: string;
  after: string;
  delta: string;
}
export interface CostEffect {
  code: string;
  description: string;
  before: string;
  after: string;
}
export interface TreasuryEffect {
  account: string;
  before: string;
  after: string;
  movements: Array<{ date: string; description: string; amount: string }>;
}
export interface BalanceEffect {
  kind: 'customer' | 'supplier';
  id: string;
  name: string;
  before: string;
  after: string;
}
export interface Effects {
  documents: DocEffect[];
  stock: StockEffect[];
  costs: CostEffect[];
  treasury: TreasuryEffect[];
  balances: BalanceEffect[];
  warnings: string[];
}

export interface SimulationResult<T> {
  committed: boolean;
  result: T;
  effects: Effects;
}

class Rollback extends Error {}

type Row = Record<string, any>;

@Injectable()
export class SimulationService {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Corre fn numa transação, mede os efeitos e desfaz (commit=false) ou confirma (commit=true). */
  async run<T>(companyId: string, fn: (tx: Tx) => Promise<T>, commit = false): Promise<SimulationResult<T>> {
    let out: SimulationResult<T> | undefined;
    try {
      await this.db.transaction(async (tx) => {
        const xid = String((await rows(tx, sql`select (txid_current() % 4294967296)::text as xid`))[0].xid);
        const result = await fn(tx);
        const effects = await this.collect(tx, companyId, xid);
        out = { committed: commit, result, effects };
        if (!commit) throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    return out!;
  }

  private async collect(tx: Tx, companyId: string, xid: string): Promise<Effects> {
    const mine = (alias: string) => sql.raw(`${alias}.xmin::text = '${xid.replace(/\D/g, '')}'`);
    const warnings: string[] = [];

    // ── documentos de venda e guias
    const sales = await rows(
      tx,
      sql`select d.id, d.document_type, d.full_number, d.status, d.gross_total, d.open_amount, d.delivery_status, d.customer_id, d.customer_name, d.created_at = now() as created
          from documents d where d.company_id = ${companyId} and ${mine('d')} order by d.created_at, d.full_number`,
    );
    const receiptsRows = await rows(
      tx,
      sql`select r.id, r.full_number, r.status, r.amount, r.customer_id, r.customer_name, r.created_at = now() as created
          from receipts r where r.company_id = ${companyId} and ${mine('r')} order by r.full_number`,
    );
    const purchases = await rows(
      tx,
      sql`select p.id, p.document_type, p.full_number, p.status, p.gross_total, p.open_amount, p.supplier_id, p.supplier_name, p.created_at = now() as created
          from purchase_documents p where p.company_id = ${companyId} and ${mine('p')} order by p.full_number`,
    );
    const payments = await rows(
      tx,
      sql`select p.id, p.full_number, p.status, p.amount, p.supplier_id, p.supplier_name, p.created_at = now() as created
          from supplier_payments p where p.company_id = ${companyId} and ${mine('p')} order by p.full_number`,
    );

    const beforeOf = async (table: string, ids: string[], cols: string) =>
      ids.length ? new Map((await rows(this.db, sql`select id, ${sql.raw(cols)} from ${sql.raw(table)} where id in (${uuidList(ids)})`)).map((r) => [r.id, r])) : new Map<string, Row>();
    const salesBefore = await beforeOf('documents', sales.filter((d) => !d.created).map((d) => d.id), 'status, open_amount, delivery_status');
    const recBefore = await beforeOf('receipts', receiptsRows.filter((d) => !d.created).map((d) => d.id), 'status');
    const purBefore = await beforeOf('purchase_documents', purchases.filter((d) => !d.created).map((d) => d.id), 'status, open_amount');
    const payBefore = await beforeOf('supplier_payments', payments.filter((d) => !d.created).map((d) => d.id), 'status');
    const state = (r: Row | undefined, open = true) =>
      r ? { status: r.status, openAmount: open && r.open_amount != null ? s2(r.open_amount) : null, deliveryStatus: r.delivery_status ?? null } : null;

    const documents: DocEffect[] = [
      ...sales.map((d) => ({
        id: d.id,
        kind: 'sale' as const,
        number: d.full_number,
        typeName: DOCUMENT_TYPES[d.document_type as keyof typeof DOCUMENT_TYPES]?.name ?? d.document_type,
        party: d.customer_name,
        total: s2(d.gross_total),
        created: d.created,
        before: d.created ? null : state(salesBefore.get(d.id)),
        after: state(d)!,
      })),
      ...receiptsRows.map((d) => ({
        id: d.id,
        kind: 'receipt' as const,
        number: d.full_number,
        typeName: 'Recibo',
        party: d.customer_name,
        total: s2(d.amount),
        created: d.created,
        before: d.created ? null : state(recBefore.get(d.id), false),
        after: state(d, false)!,
      })),
      ...purchases.map((d) => ({
        id: d.id,
        kind: 'purchase' as const,
        number: d.full_number,
        typeName: PURCHASE_TYPES[d.document_type as keyof typeof PURCHASE_TYPES]?.name ?? d.document_type,
        party: d.supplier_name,
        total: s2(d.gross_total),
        created: d.created,
        before: d.created ? null : state(purBefore.get(d.id)),
        after: state(d)!,
      })),
      ...payments.map((d) => ({
        id: d.id,
        kind: 'payment' as const,
        number: d.full_number,
        typeName: 'Pagamento a fornecedor',
        party: d.supplier_name,
        total: s2(d.amount),
        created: d.created,
        before: d.created ? null : state(payBefore.get(d.id), false),
        after: state(d, false)!,
      })),
    ];

    // ── stock
    const levels = await rows(
      tx,
      sql`select l.product_id, l.warehouse_id, l.quantity, p.code, p.description, p.unit, w.code as warehouse
          from stock_levels l join products p on p.id = l.product_id join warehouses w on w.id = l.warehouse_id
          where l.company_id = ${companyId} and ${mine('l')} order by p.code, w.code`,
    );
    const levelBefore = new Map<string, string>();
    if (levels.length) {
      const pids = [...new Set(levels.map((l) => l.product_id))];
      for (const r of await rows(this.db, sql`select product_id, warehouse_id, quantity from stock_levels where product_id in (${uuidList(pids)})`)) {
        levelBefore.set(`${r.product_id}|${r.warehouse_id}`, r.quantity);
      }
    }
    const stock: StockEffect[] = levels
      .map((l) => {
        const before = dec(levelBefore.get(`${l.product_id}|${l.warehouse_id}`));
        const after = dec(l.quantity);
        return { productId: l.product_id, code: l.code, description: l.description, unit: l.unit, warehouse: l.warehouse, before: before.toString(), after: after.toString(), delta: after.minus(before).toString() };
      })
      .filter((s) => s.delta !== '0');
    for (const s of stock) if (dec(s.after).lt(0)) warnings.push(`${s.code} fica com stock negativo em ${s.warehouse} (${s.after} ${s.unit})`);

    const prods = await rows(tx, sql`select p.id, p.code, p.description, p.average_cost from products p where p.company_id = ${companyId} and ${mine('p')}`);
    const costBefore = await beforeOf('products', prods.map((p) => p.id), 'average_cost');
    const costs: CostEffect[] = prods
      .map((p) => ({ code: p.code, description: p.description, before: dec(costBefore.get(p.id)?.average_cost).toFixed(4), after: dec(p.average_cost).toFixed(4) }))
      .filter((c) => c.before !== c.after);

    // ── tesouraria (saldo por conta, antes e depois)
    const balanceSql = sql`select a.id, a.code, a.name, a.opening_balance + coalesce((select sum(m.amount) from treasury_movements m where m.account_id = "a"."id"), 0) as balance
                           from treasury_accounts a where a.company_id = ${companyId}`;
    const accAfter = await rows(tx, balanceSql);
    const accBefore = new Map((await rows(this.db, balanceSql)).map((a) => [a.id, a.balance]));
    const newMoves = await rows(
      tx,
      sql`select m.account_id, m.date::text as date, m.description, m.amount from treasury_movements m where m.company_id = ${companyId} and ${mine('m')} order by m.date`,
    );
    const treasury: TreasuryEffect[] = accAfter
      .map((a) => ({
        account: `${a.code} · ${a.name}`,
        before: s2(dec(accBefore.get(a.id) ?? a.balance)),
        after: s2(a.balance),
        movements: newMoves.filter((m) => m.account_id === a.id).map((m) => ({ date: m.date, description: m.description, amount: s2(m.amount) })),
      }))
      .filter((t) => t.before !== t.after || t.movements.length);

    // ── saldos de clientes e fornecedores tocados
    const customerIds = [...new Set([...sales, ...receiptsRows].map((d) => d.customer_id).filter(Boolean))];
    const supplierIds = [...new Set([...purchases, ...payments].map((d) => d.supplier_id).filter(Boolean))];
    const custSql = (q: Tx) =>
      rows(
        q,
        sql`select c.id, c.name, c.credit_limit, coalesce((select sum(d.open_amount) from documents d where d.customer_id = "c"."id" and d.status = 'N' and d.document_type in ('FT','ND','NC')), 0) as balance
            from customers c where c.id in (${uuidList(customerIds)})`,
      );
    const supSql = (q: Tx) =>
      rows(
        q,
        sql`select s.id, s.name, coalesce((select sum(p.open_amount) from purchase_documents p where p.supplier_id = "s"."id" and p.status = 'N' and p.document_type in ('VFT','VNC')), 0) as balance
            from suppliers s where s.id in (${uuidList(supplierIds)})`,
      );
    const balances: BalanceEffect[] = [];
    if (customerIds.length) {
      const before = new Map((await custSql(this.db)).map((c) => [c.id, c.balance]));
      for (const c of await custSql(tx)) {
        balances.push({ kind: 'customer', id: c.id, name: c.name, before: s2(before.get(c.id) ?? 0), after: s2(c.balance) });
        const limit = dec(c.credit_limit);
        if (limit.gt(0) && dec(c.balance).gt(limit) && dec(c.balance).gt(dec(before.get(c.id)))) {
          warnings.push(`${c.name} ultrapassa o limite de crédito (${s2(c.balance)} € para um limite de ${s2(limit)} €)`);
        }
      }
    }
    if (supplierIds.length) {
      const before = new Map((await supSql(this.db)).map((c) => [c.id, c.balance]));
      for (const c of await supSql(tx)) balances.push({ kind: 'supplier', id: c.id, name: c.name, before: s2(before.get(c.id) ?? 0), after: s2(c.balance) });
    }

    return { documents, stock, costs, treasury, balances, warnings };
  }
}

const uuidList = (list: string[]) => sql.join(list.map((v) => sql`${v}::uuid`), sql`, `);

async function rows(q: Tx, query: SQL): Promise<Row[]> {
  const r: any = await (q as any).execute(query);
  return (r.rows ?? r) as Row[];
}

@Global()
@Module({ providers: [SimulationService], exports: [SimulationService] })
export class SimulationModule {}
