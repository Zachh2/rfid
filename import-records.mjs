import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from '../lib/database.mjs';
import { importRecords } from '../lib/import-records.mjs';

const file = process.argv[2];
if (!file) throw Error('Provide an absolute path to a PhoneKeep JSON export or SQLite backup.');
let data;
if (/\.sqlite$/i.test(file)) {
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    source.exec('BEGIN');
    data = { format: 'phonekeep-records-v1' };
    for (const table of ['students','events','audit','scan_requests']) data[table] = source.prepare(`SELECT * FROM ${table}`).all();
    source.exec('COMMIT');
  } finally { source.close(); }
} else data = JSON.parse(readFileSync(file,'utf8'));
const db = createDatabase();
try { console.log(await importRecords(db,data)); }
finally { await db.close(); }
