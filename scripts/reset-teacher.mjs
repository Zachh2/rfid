import { createDatabase } from '../lib/database.mjs';
const db = createDatabase();
try {
  await db.transaction(async () => {
    await db.prepare('DELETE FROM enrollment').run();
    await db.prepare('DELETE FROM sessions').run();
    await db.prepare('DELETE FROM teachers').run();
    await db.prepare('DELETE FROM login_attempts').run();
    await db.prepare('INSERT INTO audit(happened_at,actor,action,details) VALUES(?,?,?,?)').run(new Date().toISOString(),'database owner','teacher_account_reset','{}');
  });
  console.log('Teacher account reset. Existing students and history remain. Use the private SETUP_TOKEN to create the replacement account.');
} finally { await db.close(); }
