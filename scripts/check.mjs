import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
for (const file of ['api/index.mjs','server.mjs','lib/offline.mjs','public/offline-ui.js','lib/database.mjs','lib/errors.mjs','lib/supabase-ca.mjs','lib/import-records.mjs','public/app.js','public/teacher-scene.js','dev.mjs','scripts/import-records.mjs','scripts/reset-teacher.mjs','scripts/generate-keys.mjs']) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
for (const file of ['public/index.html','public/style.css','public/school-logo.png','public/seal.png','supabase/schema.sql']) if (!existsSync(file)) throw Error(`Missing ${file}`);
console.log('PhoneKeep cloud build checked.');
