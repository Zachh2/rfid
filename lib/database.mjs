import postgres from 'postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import { rootCertificates } from 'node:tls';

export function statement(source) {
  let index = 0;
  return source.replace(/\?/g, () => `$${++index}`).replace(
    /\b(FROM|JOIN|INTO|UPDATE)\s+(teachers|settings|sessions|students|events|scan_requests|devices|enrollment|audit|login_attempts)\b/gi,
    '$1 phonekeep.$2'
  );
}

export function createAdapter({ query, transaction, close }) {
  const normalize = row => {
    if (!row) return row;
    for (const key of ['n', 'expires']) if (key in row) row[key] = Number(row[key]);
    return row;
  };
  return {
    prepare(source) {
      const sql = statement(source);
      return {
        async get(...values) { return normalize((await query(sql, values))[0]); },
        async all(...values) { return (await query(sql, values)).map(normalize); },
        async run(...values) {
          const withId = /^INSERT INTO phonekeep\.(teachers|students|events|audit)\b/i.test(sql);
          const rows = await query(sql + (withId ? ' RETURNING id' : ''), values);
          return { lastInsertRowid: rows[0]?.id };
        }
      };
    },
    transaction,
    close
  };
}

export function createDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw Error('DATABASE_URL is required. Use the Supabase Transaction pooler connection string.');
  const parsed = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw Error('Invalid DATABASE_URL.');
  parsed.searchParams.delete('sslmode');
  const sql = postgres(parsed.toString(), {
    prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10, max_lifetime: 300,
    ssl: { rejectUnauthorized: true, ...(process.env.DATABASE_CA_CERT ? { ca: [...rootCertificates, process.env.DATABASE_CA_CERT.replaceAll('\\n', '\n')] } : {}) },
    connection: { application_name: 'phonekeep-cloud' }
  });
  const scope = new AsyncLocalStorage();
  return createAdapter({
    query: (text, params) => (scope.getStore() || sql).unsafe(text, params),
    transaction: fn => scope.getStore() ? fn() : sql.begin(async tx => {
      await tx.unsafe("SET LOCAL statement_timeout = '20s'");
      await tx.unsafe('SELECT pg_advisory_xact_lock(706604, 1)');
      return scope.run(tx, fn);
    }),
    close: () => sql.end({ timeout: 5 })
  });
}
