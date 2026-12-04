import postgres from 'postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import { rootCertificates } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { SUPABASE_CA_PEM } from './supabase-ca.mjs';
import { configError } from './errors.mjs';

export function connectionOptions(rawUrl, customCA = process.env.DATABASE_CA_CERT || '') {
  let parsed;
  try {
    parsed = new URL(typeof rawUrl === 'string' ? rawUrl.trim() : '');
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.username || !parsed.password || parsed.hash) throw Error();
    if (/\[|\]|YOUR_|REPLACE_WITH/i.test(decodeURIComponent(parsed.username + parsed.password + parsed.hostname))) throw Error();
  } catch { throw configError('CONFIG_DATABASE_URL'); }
  const ca = [...rootCertificates];
  if (/(?:\.pooler\.supabase\.com|\.supabase\.co)$/.test(parsed.hostname)) ca.push(SUPABASE_CA_PEM);
  if (customCA.trim()) {
    const pem = customCA.trim().replaceAll('\\r\\n', '\n').replaceAll('\\n', '\n');
    const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
    try {
      if (!certificates?.length || pem.replace(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g, '').trim()) throw Error();
      for (const certificate of certificates) {
        const cert = new X509Certificate(certificate);
        if (!cert.ca || Date.parse(cert.validTo) <= Date.now()) throw Error();
        ca.push(certificate);
      }
    } catch { throw configError('CONFIG_DATABASE_CA_CERT'); }
  }
  for (const key of [...parsed.searchParams.keys()]) if (/^ssl/i.test(key)) parsed.searchParams.delete(key);
  return { url: parsed.toString(), ssl: { rejectUnauthorized: true, ca } };
}

export function statement(source) {
  let index = 0;
  return source.replace(/\?/g, () => `$${++index}`).replace(
    /\b(FROM|JOIN|INTO|UPDATE)\s+(teachers|settings|sessions|students|events|scan_requests|devices|enrollment|audit|login_attempts|pending_cards|offline_scans|offline_readers)\b/gi,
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
  const connection = connectionOptions(url);
  const sql = postgres(connection.url, {
    prepare: false, max: 2, idle_timeout: 15, connect_timeout: 5, max_lifetime: 120, queue_timeout: 5, query_timeout: 10, fetch_types: false,
    ssl: connection.ssl,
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
