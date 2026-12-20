import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../database/schema';
import { CHILD_TABLES, SKIP } from './sandbox';

describe('empresa de testes', () => {
  it('sabe copiar e apagar todas as tabelas (com company_id ou tabela-mãe)', () => {
    const missing: string[] = [];
    for (const v of Object.values(schema)) {
      if (!(v instanceof PgTable)) continue;
      const cfg = getTableConfig(v);
      if (SKIP.has(cfg.name) || CHILD_TABLES[cfg.name]) continue;
      if (!cfg.columns.some((c) => c.name === 'company_id')) missing.push(cfg.name);
    }
    expect(missing).toEqual([]);
  });
});
