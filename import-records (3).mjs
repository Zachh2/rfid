const columns = {
  students: ['id','student_no','name','section','uid','slot','phone','active','state','last_event_at','created_at'],
  events: ['id','student_id','student_no','name','section','uid','slot','phone','state','previous_state','happened_at','source','actor','note','request_id'],
  scan_requests: ['request_id','uid','device_id','response','created_at'],
  audit: ['happened_at','actor','action','details'],
  pending_cards: ['uid','first_seen','last_seen','device_id','scan_count']
};

export async function importRecords(db, data) {
  if (data.format !== 'phonekeep-records-v1' || !Array.isArray(data.students) || !Array.isArray(data.events) || !Array.isArray(data.audit)) throw Error('Not a PhoneKeep records export.');
  return db.transaction(async () => {
    if ((await db.prepare('SELECT count(*) n FROM students').get()).n || (await db.prepare('SELECT count(*) n FROM events').get()).n || (await db.prepare('SELECT count(*) n FROM pending_cards').get()).n) throw Error('Destination must have no students, events or pending cards. Nothing was imported.');
    for (const [table, fields] of Object.entries(columns)) {
      const rows = data[table] || [];
      if (!Array.isArray(rows)) throw Error(`Invalid ${table} data.`);
      for (const row of rows) {
        if (!row || fields.some(field => !(field in row))) throw Error(`Missing ${table} fields.`);
        await db.prepare(`INSERT INTO ${table}(${fields.join(',')}) VALUES(${fields.map(() => '?').join(',')})`).run(...fields.map(field => row[field]));
      }
    }
    for (const table of ['students','events']) {
      await db.prepare(`SELECT setval(pg_get_serial_sequence('phonekeep.${table}','id'),coalesce((SELECT max(id) FROM ${table}),1),exists(SELECT 1 FROM ${table}))`).get();
    }
    await db.prepare("UPDATE settings SET value='paused' WHERE key='mode'").run();
    await db.prepare('INSERT INTO audit(happened_at,actor,action,details) VALUES(?,?,?,?)').run(new Date().toISOString(),'database owner','records_imported',JSON.stringify({students:data.students.length,events:data.events.length}));
    return { students: data.students.length, events: data.events.length, mode: 'paused' };
  });
}
