import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './database.module';

async function main() {
  const { db, pool } = createDb();
  await migrate(db, { migrationsFolder: path.resolve(__dirname, '../../drizzle') });
  await pool.end();
  console.log('Migrações aplicadas.');
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
