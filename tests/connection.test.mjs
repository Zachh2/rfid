import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import http from 'node:http';
import { connectionOptions } from '../lib/database.mjs';
import { SUPABASE_CA_PEM } from '../lib/supabase-ca.mjs';
import { describeFailure } from '../lib/errors.mjs';
import { createApp } from '../server.mjs';

const url = 'postgresql://postgres.test:testing-password@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';

test('Hosted Supabase trusts the official CA and preserves hostname/certificate verification', () => {
  const certificate = new X509Certificate(SUPABASE_CA_PEM);
  assert.equal(certificate.ca, true);
  assert.equal(certificate.fingerprint256, '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA');
  assert.ok(Date.parse(certificate.validTo) > Date.now());
  for (const host of ['aws-0-ap-southeast-1.pooler.supabase.com', 'db.example.supabase.co']) {
    const options = connectionOptions(url.replace('aws-0-ap-southeast-1.pooler.supabase.com', host), '');
    assert.equal(options.ssl.rejectUnauthorized, true);
    assert.ok(options.ssl.ca.includes(SUPABASE_CA_PEM));
    assert.ok(rootCertificates.every(c => options.ssl.ca.includes(c)));
    assert.equal(options.ssl.checkServerIdentity, undefined);
  }
});

test('URL SSL flags cannot weaken TLS and Supabase CA trust is limited to Supabase hosts', () => {
  const options = connectionOptions(url + '?sslmode=disable&ssl=false&application_name=test', '');
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.equal(new URL(options.url).searchParams.get('application_name'), 'test');
  assert.equal(new URL(options.url).searchParams.has('sslmode'), false);
  assert.equal(new URL(options.url).searchParams.has('ssl'), false);
  for (const host of ['example.org', 'pooler.supabase.com.attacker.example']) {
    assert.ok(!connectionOptions(url.replace('aws-0-ap-southeast-1.pooler.supabase.com', host), '').ssl.ca.includes(SUPABASE_CA_PEM));
  }
});

test('Malformed URLs and CA values fail clearly without revealing credentials', () => {
  for (const value of ['', 'https://example.com', 'postgres://postgres:secret@host/db#fragment', 'postgres://postgres:[YOUR-PASSWORD]@host/db']) {
    assert.throws(() => connectionOptions(value, ''), { code: 'CONFIG_DATABASE_URL' });
  }
  assert.throws(() => connectionOptions(url, 'not a certificate'), { code: 'CONFIG_DATABASE_CA_CERT' });
  assert.throws(() => connectionOptions(url, SUPABASE_CA_PEM + 'garbage'), { code: 'CONFIG_DATABASE_CA_CERT' });
  const options = connectionOptions(url, SUPABASE_CA_PEM.replaceAll('\n', '\\n'));
  assert.ok(options.ssl.ca.some(c => new X509Certificate(c).fingerprint256 === new X509Certificate(SUPABASE_CA_PEM).fingerprint256));
});

test('Database diagnostics distinguish certificate, password and schema failures without raw error details', () => {
  const cases = { SELF_SIGNED_CERT_IN_CHAIN: 'DATABASE_TLS_UNTRUSTED', '28P01': 'DATABASE_AUTH_FAILED', '42P01': 'DATABASE_SCHEMA_MISSING', '42501': 'DATABASE_PERMISSION_DENIED', CONNECT_TIMEOUT: 'DATABASE_OFFLINE', unknown: 'SERVER_ERROR' };
  for (const [code, expected] of Object.entries(cases)) {
    const failure = describeFailure({ code, message: url, detail: 'private-student-record' });
    assert.equal(failure.code, expected);
    assert.ok(!JSON.stringify(failure).includes('testing-password'));
    assert.ok(!JSON.stringify(failure).includes('private-student-record'));
  }
});

test('Health actually checks application tables and returns a safe 503 on a missing schema', async t => {
  const statements = [];
  const db = { prepare: sql => ({ get: async () => { statements.push(sql); throw Object.assign(new Error('private SQL details'), { code: '42P01' }); } }), close: async () => {} };
  const app = createApp({ db, setupToken: 'a'.repeat(64), deviceKey: 'b'.repeat(64) });
  const server = http.createServer(app.handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const result = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
  assert.equal(result.status, 503);
  const body = await result.json();
  assert.equal(body.ok, false);
  assert.equal(body.code, 'DATABASE_SCHEMA_MISSING');
  assert.ok(!JSON.stringify(body).includes('private SQL details'));
  assert.ok(statements.some(sql => sql.includes('FROM teachers')));
});
