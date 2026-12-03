import { PGlite } from '@electric-sql/pglite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { createAdapter } from '../lib/database.mjs';

export async function testDatabase() {
  const engine = new PGlite();
  await engine.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  const scope = new AsyncLocalStorage();
  const db = createAdapter({
    query: async (sql, params) => (await (scope.getStore() || engine).query(sql, params)).rows,
    transaction: fn => scope.getStore() ? fn() : engine.transaction(tx => scope.run(tx, async () => {
      await tx.query('SELECT pg_advisory_xact_lock(706604, 1)');
      return fn();
    })),
    close: () => engine.close()
  });
  return { db, engine };
}
