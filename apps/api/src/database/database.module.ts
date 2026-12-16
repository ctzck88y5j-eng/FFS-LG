import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { config } from '../config';
import * as schema from './schema';

export const DB = Symbol('DB');
export const PG_POOL = Symbol('PG_POOL');
export type Database = NodePgDatabase<typeof schema>;
/** Transação ou ligação — ambos expõem a mesma API de queries */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0] | Database;
export const InjectDb = () => Inject(DB);

/**
 * Corre fn numa transação nova ou, se for indicada, na transação exterior (sem savepoint).
 * Permite compor operações (ex.: anular + reemitir) e simulá-las numa só transação.
 */
export function withTx<T>(db: Database, outer: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return outer ? fn(outer) : db.transaction((tx) => fn(tx));
}

export function createDb(url = config.databaseUrl) {
  const pool = new Pool({ connectionString: url });
  // numeric → string (precisão), date → string AAAA-MM-DD (já é o comportamento do drizzle)
  return { pool, db: drizzle(pool, { schema }) };
}

@Global()
@Module({
  providers: [
    { provide: PG_POOL, useFactory: () => new Pool({ connectionString: config.databaseUrl }) },
    { provide: DB, inject: [PG_POOL], useFactory: (pool: Pool) => drizzle(pool, { schema }) },
  ],
  exports: [DB, PG_POOL],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async onModuleDestroy() {
    await this.pool.end();
  }
}
