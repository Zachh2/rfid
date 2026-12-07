import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './lib/database.mjs';
import { offlineService } from './lib/offline.mjs';
import { configError, describeFailure } from './lib/errors.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
export const SECTIONS = ['Altocumulos', 'Cirrus', 'Stratus', 'Nimbus', 'Currency'];
const TEN_HOURS = 10 * 60 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('hex');
const safeEqual = (a, b) => {
  const aa = Buffer.from(String(a ?? '')); const bb = Buffer.from(String(b ?? ''));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};
function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
function passwordOK(password, saved) {
  const [salt, digest] = saved.split(':');
  return safeEqual(scryptSync(password, salt, 64).toString('hex'), digest);
}
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new ApiError(status, message); };
function textField(value, label, max, required = true) {
  if (typeof value !== 'string') fail(400, `${label} must be text.`);
  const result = value.trim();
  if ((required && !result) || result.length > max || /[\x00-\x1f\x7f]/.test(result)) fail(400, `Invalid ${label.toLowerCase()} (maximum ${max} characters).`);
  return result;
}
function uidField(value) {
  const uid = textField(value, 'Card UID', 40).replace(/[: -]/g, '').toUpperCase();
  if (!/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(uid)) fail(400, 'UID must contain 8, 14, or 20 hexadecimal characters.');
  return uid;
}
function validPassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) fail(400, 'Use a password with 10–128 characters.');
  return value;
}
function manilaDate(iso) { return new Date(new Date(iso).getTime() + 8 * 3600000).toISOString().slice(0, 10); }
function csvCell(value) {
  let s = String(value ?? '');
  if (/^[\s]*[=+@\-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

export function createApp({ db = createDatabase(), now = () => Date.now(), cooldownMs = 10000,
  setupToken = process.env.SETUP_TOKEN || '', deviceKey = process.env.DEVICE_API_KEY || '',
  appOrigin = process.env.APP_ORIGIN || '', secureCookies = true } = {}) {
  setupToken = setupToken.trim(); deviceKey = deviceKey.trim();
  appOrigin = appOrigin.trim().replace(/\/+$/, '');
  if (!/^[a-f0-9]{64}$/i.test(setupToken)) throw configError('CONFIG_SETUP_TOKEN');
  if (!/^[a-f0-9]{64}$/i.test(deviceKey)) throw configError('CONFIG_DEVICE_API_KEY');
  if (setupToken === deviceKey) throw configError('CONFIG_KEYS_MATCH');
  const getSetting = async key => key === 'device_key' ? deviceKey : (await db.prepare('SELECT value FROM settings WHERE key=?').get(key))?.value;
  const setSetting = async (key, value) => (await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value)));
  const iso = () => new Date(now()).toISOString();
  const audit = async (actor, action, details) => (await db.prepare('INSERT INTO audit(happened_at,actor,action,details) VALUES(?,?,?,?)').run(iso(), actor, action, JSON.stringify(details)));
  const transaction = fn => db.transaction(fn);
  const offline = offlineService(db, now);
  const teacherCount = async () => (await db.prepare('SELECT count(*) AS n FROM teachers').get()).n;
  async function emitEvent(student, state, source, actor, note, requestId) {
    const at = iso();
    const insert = (await db.prepare('INSERT INTO events(student_id,student_no,name,section,uid,slot,phone,state,previous_state,happened_at,source,actor,note,request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(student.id, student.student_no, student.name, student.section, student.uid, student.slot, student.phone, state, student.state, at, source, actor, note, requestId));
    (await db.prepare('UPDATE students SET state=?,last_event_at=?,last_event_id=? WHERE id=?').run(state, at, insert.lastInsertRowid, student.id));
    return { event_id: Number(insert.lastInsertRowid), happened_at: at, state, student_name: student.name, slot: student.slot };
  }
  const json = (res, status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify(data)); };
  async function body(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'Send application/json.');
    let data = req.body;
    if (data === undefined) {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16384) fail(413, 'Request too large.'); chunks.push(Buffer.from(chunk)); }
      data = Buffer.concat(chunks).toString('utf8');
    }
    if (Buffer.byteLength(typeof data === 'string' ? data : JSON.stringify(data)) > 16384) fail(413, 'Request too large.');
    try { const parsed = typeof data === 'string' ? JSON.parse(data) : data; if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error(); return parsed; } catch { fail(400, 'Invalid JSON body.'); }
  }
  async function getSession(req) {
    const raw = /(?:^|;\s*)phonekeep=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    if (!raw) return null;
    return (await db.prepare('SELECT sessions.*,teachers.name,teachers.username FROM sessions JOIN teachers ON teachers.id=sessions.teacher_id WHERE token_hash=? AND expires>?').get(hash(raw), now())) || null;
  }
  async function issueSession(res, teacherId) {
    (await db.prepare('DELETE FROM sessions WHERE expires<=?').run(now()));
    const token = randomBytes(32).toString('hex'); const csrf = randomBytes(24).toString('hex');
    (await db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash(token), teacherId, csrf, now() + TEN_HOURS));
    res.setHeader('Set-Cookie', `phonekeep=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${TEN_HOURS / 1000}${secureCookies ? '; Secure' : ''}`);
    return csrf;
  }
  const deviceAuth = async req => { if (!safeEqual(req.headers['x-device-key'], (await getSetting('device_key')))) fail(401, 'Invalid device key.'); };
  async function history(url, all = false) {
    const q = url.searchParams; const clauses = []; const params = [];
    if (q.get('q')) { clauses.push('(name ILIKE ? OR student_no ILIKE ? OR uid ILIKE ?)'); const term = `%${q.get('q').slice(0,100)}%`; params.push(term, term, term); }
    if (q.get('section')) { clauses.push('section=?'); params.push(q.get('section')); }
    if (q.get('student_id')) { clauses.push('student_id=?'); params.push(Number(q.get('student_id')) || 0); }
    if (q.get('state')) { clauses.push('state=?'); params.push(q.get('state')); }
    for (const [key, op, suffix] of [['from','>=','T00:00:00+08:00'],['to','<','T00:00:00+08:00']]) {
      if (!q.get(key)) continue;
      const day = q.get(key);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day + suffix))) fail(400, 'Invalid date filter.');
      let boundary = new Date(day + suffix).getTime(); if (key === 'to') boundary += 86400000;
      clauses.push(`happened_at ${op} ?`); params.push(new Date(boundary).toISOString());
    }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    const total = (await db.prepare('SELECT count(*) n FROM events' + where).get(...params)).n;
    const page = Math.max(1, Math.min(100000, Math.floor(Number(q.get('page'))) || 1));
    const rows = (await db.prepare('SELECT * FROM events' + where + ' ORDER BY id DESC' + (all ? '' : ' LIMIT 50 OFFSET ?')).all(...params, ...(all ? [] : [(page - 1) * 50])));
    return { rows, total, page, pages: Math.max(1, Math.ceil(total / 50)) };
  }
  const handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname === '/api/index' && url.searchParams.has('_path') ? '/api/' + url.searchParams.get('_path') : url.pathname;
      const method = req.method;
      const deviceRoute = route.startsWith('/api/device/');
      if (!deviceRoute) {
        const expected = appOrigin || `${secureCookies ? 'https' : 'http'}://${req.headers.host}`;
        if (req.headers.origin && req.headers.origin !== expected) fail(403, 'Cross-origin request blocked.');
        if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-site request blocked.');
      }
      if (route === '/api/health' && method === 'GET') {
        await db.prepare('SELECT (SELECT count(*) FROM teachers) AS n,(SELECT max(sequence) FROM offline_scans) AS offline_sequence').get();
        return json(res, 200, { ok: true, app: 'phonekeep-cloud', version: '3.1.0', database: 'ready', auto_registration: true });
      }
      if (route === '/api/device/status' && method === 'POST') {
        await deviceAuth(req);const b=await body(req),device=textField(b.device_id,'Device ID',40);
        if(!Number.isSafeInteger(b.last_sequence)||!Number.isSafeInteger(b.acked_sequence)||b.acked_sequence<0||b.last_sequence<b.acked_sequence)fail(400,'Invalid reader progress.');
        const progress=JSON.stringify({transport:'wifi',pending:b.last_sequence-b.acked_sequence,status:b.last_sequence>b.acked_sequence?'pending':'synced',firmware:textField(b.firmware,'Firmware',20)});
        await db.prepare('INSERT INTO devices(id,last_seen,last_result) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,last_result=excluded.last_result').run(device,iso(),progress);
        return json(res,200,{ok:true,server_time:iso()});
      }
      if (route === '/api/device/offline-sync' && method === 'POST') {
        await deviceAuth(req);return json(res,200,await offline.sync(await body(req)));
      }
      if (route === '/api/device/roster' && method === 'GET') {
        await deviceAuth(req);
        const after=Math.max(0,Math.floor(Number(url.searchParams.get('after')))||0);
        const device=textField(url.searchParams.get('device_id')||'reader','Device ID',40);
        const rows=await db.prepare('SELECT id,uid,name,state,active FROM students WHERE id>? ORDER BY id LIMIT 17').all(after);
        await db.prepare('INSERT INTO devices(id,last_seen) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen').run(device,iso());
        const students=rows.slice(0,16).map(s=>({...s,active:!!s.active}));
        return json(res,200,{ok:true,version:'3.1.0',protocol:1,mode:await getSetting('mode'),students,after:students.at(-1)?.id||0,more:rows.length>16});
      }
      if (route === '/api/device/heartbeat' && method === 'POST') {
        (await deviceAuth(req)); const b = await body(req); const device = textField(b.device_id, 'Device ID', 40);
        (await db.prepare('INSERT INTO devices(id,last_seen) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen').run(device, iso()));
        return json(res, 200, { ok: true, mode: (await getSetting('mode')), server_time: iso(), version: '3.1.0', auto_registration: true });
      }
      if (route === '/api/device/scan' && method === 'POST') {
        (await deviceAuth(req)); const b = await body(req); const uid = uidField(b.uid); const device = textField(b.device_id, 'Device ID', 40);
        const requestId = textField(b.request_id, 'Request ID', 100);
        if (!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) fail(400, 'Invalid request ID.');
        const result = (await transaction(async () => {
          (await db.prepare('INSERT INTO devices(id,last_seen,last_uid) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,last_uid=excluded.last_uid').run(device, iso(), uid));
          const existing = (await db.prepare('SELECT * FROM scan_requests WHERE request_id=?').get(requestId));
          if (existing) {
            if (existing.uid !== uid || existing.device_id !== device) fail(409, 'Request ID already belongs to another scan.');
            return JSON.parse(existing.response);
          }
          let reply;
          const enrollment = (await db.prepare('SELECT * FROM enrollment WHERE id=1 AND expires>?').get(now()));
          const student = (await db.prepare('SELECT * FROM students WHERE uid=?').get(uid));
          if (enrollment) {
            if (!enrollment.uid) (await db.prepare('UPDATE enrollment SET uid=? WHERE id=1').run(uid));
            reply = { ok: true, outcome: 'enrollment', line1: 'Card captured', line2: 'See teacher PC' };
            if (enrollment.uid && enrollment.uid !== uid) reply = { ok: false, outcome: 'enrollment_busy', line1: 'Register mode', line2: 'See teacher PC' };
          } else if (!student && (await getSetting('mode')) !== 'paused') {
            const pending = await db.prepare('SELECT uid FROM pending_cards WHERE uid=?').get(uid);
            await db.prepare('INSERT INTO pending_cards(uid,first_seen,last_seen,device_id,scan_count) VALUES(?,?,?,?,1) ON CONFLICT(uid) DO UPDATE SET last_seen=excluded.last_seen,device_id=excluded.device_id,scan_count=pending_cards.scan_count+1').run(uid, iso(), iso(), device);
            if (!pending) await audit(device, 'card_auto_registered', { uid });
            reply = { ok: true, outcome: 'registration_pending', line1: 'Card registered', line2: 'Add details on web', line3: 'No phone saved yet', line4: uid.slice(0,20) };
          } else if (!student) {
            reply = { ok: false, outcome: 'mode_locked', line1: 'Scanner paused', line2: 'See teacher' };
          } else if (!student.active) {
            reply = { ok: false, outcome: 'unknown', line1: 'Unknown student', line2: 'See teacher' };
          } else if (student.last_event_at && now() - Date.parse(student.last_event_at) < cooldownMs) {
            reply = { ok: false, outcome: 'duplicate', state: student.state, line1: 'Already recorded', line2: 'Remove card' };
          } else {
            const mode = (await getSetting('mode')); const target = student.state === 'surrender' ? 'unsurrender' : 'surrender';
            if (mode === 'paused' || (mode !== 'toggle' && mode !== target)) {
              reply = { ok: false, outcome: 'mode_locked', state: student.state, line1: mode === 'paused' ? 'Scanner paused' : 'Action locked', line2: 'See teacher' };
            } else {
              const event = (await emitEvent(student, target, 'RFID', device, '', requestId));
              const ph = new Date(Date.parse(event.happened_at) + 8 * 3600000).toISOString();
              reply = { ok: true, outcome: 'recorded', ...event, line1: target === 'surrender' ? 'Surrender' : 'Unsurrender', line2: student.name.replace(/[^\x20-\x7E]/g, '?').slice(0, 20), line3: ('Slot: ' + (student.slot || '-')).replace(/[^\x20-\x7E]/g, '?').slice(0, 20), line4: ph.slice(0,10) + ' ' + ph.slice(11,19) };
            }
          }
          (await db.prepare('INSERT INTO scan_requests VALUES(?,?,?,?,?)').run(requestId, uid, device, JSON.stringify(reply), iso()));
          (await db.prepare('UPDATE devices SET last_result=? WHERE id=?').run(reply.outcome, device));
          return reply;
        }));
        return json(res, 200, { ...result, request_id: requestId, uid });
      }
      if (deviceRoute) fail(404, 'Device endpoint not found.');
      if (method === 'GET' && route === '/api/session') {
        const s = (await getSession(req)); return json(res, 200, { needs_setup: !(await teacherCount()), user: s ? { name: s.name, username: s.username } : null, csrf: s?.csrf });
      }
      if (method === 'POST' && ['/api/setup','/api/login'].includes(route)) {
        const b = await body(req);
        const key = hash(String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim());
        await transaction(async () => {
          await db.prepare('DELETE FROM login_attempts WHERE expires<=?').run(now());
          const entry = await db.prepare('SELECT * FROM login_attempts WHERE key=?').get(key);
          if (entry && entry.count >= 8) fail(429, 'Too many attempts. Wait 15 minutes.');
          await db.prepare('INSERT INTO login_attempts(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=login_attempts.count+1').run(key, now()+900000);
        });
        if (route === '/api/setup' && !safeEqual(b.setup_token, setupToken)) fail(403, 'Invalid setup key. Use SETUP_TOKEN from your Vercel environment variables.');
        const username = textField(b.username, 'Username', 40).toLowerCase();
        if (!/^[a-z0-9_.-]{3,40}$/.test(username)) fail(400, 'Username: 3–40 letters, numbers, dots, dashes or underscores.');
        let teacher;
        if (route === '/api/setup') {
          const name = textField(b.name, 'Teacher name', 80); const pw = validPassword(b.password);
          teacher = (await transaction(async () => {
            if ((await teacherCount())) fail(409, 'A teacher account is already set up. Sign in instead.');
            const row = (await db.prepare('INSERT INTO teachers(username,name,password_hash) VALUES(?,?,?)').run(username, name, passwordHash(pw)));
            (await audit(username, 'teacher_setup', { name })); return { id: Number(row.lastInsertRowid) };
          }));
        } else {
          teacher = (await db.prepare('SELECT * FROM teachers WHERE username=?').get(username));
          const supplied = typeof b.password === 'string' && b.password.length <= 128 ? b.password : '';
          if (!teacher || !passwordOK(supplied, teacher.password_hash)) {
            fail(401, 'Incorrect username or password.');
          }
        }
        await db.prepare('DELETE FROM login_attempts WHERE key=?').run(key); const csrf = (await issueSession(res, teacher.id)); return json(res, 200, { ok: true, csrf });
      }
      if (route.startsWith('/api/')) {
        const s = (await getSession(req)); if (!s) fail(401, 'Please sign in as a teacher.');
        if (!['GET','HEAD'].includes(method) && !safeEqual(req.headers['x-csrf-token'], s.csrf)) fail(403, 'Session check failed. Reload and try again.');
        if (route === '/api/offline/import' && method === 'POST') return json(res,200,await offline.sync(await body(req),'usb'));
        if (route === '/api/logout' && method === 'POST') {
          (await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(s.token_hash));
          (await db.prepare('DELETE FROM enrollment WHERE session_hash=?').run(s.token_hash));
          res.setHeader('Set-Cookie', `phonekeep=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookies ? '; Secure' : ''}`); return json(res, 200, { ok: true });
        }
        if (route === '/api/dashboard' && method === 'GET') {
          const today=manilaDate(iso());
          const from=new Date(today+'T00:00:00+08:00').toISOString(),to=new Date(Date.parse(from)+86400000).toISOString();
          const snapshot=await db.prepare(`SELECT
            coalesce((SELECT json_agg(s ORDER BY lower(name),id) FROM students s),'[]'::json) AS students,
            coalesce((SELECT json_agg(p ORDER BY last_seen DESC,uid) FROM pending_cards p),'[]'::json) AS pending_cards,
            coalesce((SELECT json_agg(d ORDER BY id) FROM devices d),'[]'::json) AS devices,
            coalesce((SELECT json_agg(e ORDER BY id DESC) FROM (SELECT * FROM events ORDER BY id DESC LIMIT 8) e),'[]'::json) AS recent,
            coalesce((SELECT json_agg(t) FROM (SELECT state,count(*)::integer n FROM events WHERE happened_at>=? AND happened_at<? GROUP BY state) t),'[]'::json) AS today_events,
            (SELECT value FROM settings WHERE key='mode') AS mode`).get(from,to);
          snapshot.devices=snapshot.devices.map(d=>{let sync=null;try{const parsed=JSON.parse(d.last_result);if(['wifi','usb'].includes(parsed.transport))sync=parsed;}catch{}return {...d,sync,online:sync?.transport==='wifi'&&now()-Date.parse(d.last_seen)<25000};});
          return json(res,200,{...snapshot,sections:SECTIONS,today,server_time:iso()});
        }
        if (route === '/api/students' && method === 'POST') {
          const b = await body(req); const st = studentFields(b);
          const requestId=b.registration_id??null;
          if(requestId!==null&&(typeof requestId!=='string'||! /^[a-f0-9-]{36}$/i.test(requestId)))fail(400,'Invalid registration request.');
          const row = (await transaction(async () => {
            if(requestId){const saved=await db.prepare('SELECT * FROM students WHERE registration_id=?').get(requestId);if(saved){if(Object.keys(st).some(k=>saved[k]!==st[k]))fail(409,'This retry contains different student details. Reopen the form.');return saved;}}
            const r = (await db.prepare('INSERT INTO students(student_no,name,section,uid,slot,phone,created_at,registration_id) VALUES(?,?,?,?,?,?,?,?)').run(st.student_no, st.name, st.section, st.uid, st.slot, st.phone, iso(),requestId));
            await db.prepare('DELETE FROM pending_cards WHERE uid=?').run(st.uid);
            await offline.link(await db.prepare('SELECT * FROM students WHERE id=?').get(r.lastInsertRowid));
            (await audit(s.username, 'student_created', { id: Number(r.lastInsertRowid), ...st })); return await db.prepare('SELECT * FROM students WHERE id=?').get(r.lastInsertRowid);
          }));
          return json(res, 201, { ok: true, id: Number(row.id), student: row });
        }
        const studentMatch = /^\/api\/students\/(\d+)(?:\/(state|archive))?$/.exec(route);
        if (studentMatch && ['PUT','POST'].includes(method)) {
          const b = await body(req); const id = Number(studentMatch[1]); const action = studentMatch[2];
          const result = (await transaction(async () => {
            const st = (await db.prepare('SELECT * FROM students WHERE id=?').get(id)); if (!st) fail(404, 'Student not found.');
            if (action === 'state' && method === 'POST') {
              if (!st.active) fail(409, 'Restore the student first.');
              if (!['surrender','unsurrender'].includes(b.state)) fail(400, 'Invalid status.');
              const reason = textField(b.reason, 'Reason', 300);
              if (st.state === b.state) fail(409, 'This student already has that status.');
              const event = (await emitEvent(st, b.state, 'Teacher correction', s.username, reason, randomUUID()));
              return { ok: true, ...event };
            }
            if (action === 'archive' && method === 'POST') {
              if (typeof b.active !== 'boolean') fail(400, 'Invalid archive choice.');
              if (!b.active && st.state === 'surrender') fail(409, 'Return the phone before archiving this student.');
              (await db.prepare('UPDATE students SET active=? WHERE id=?').run(b.active ? 1 : 0, id));
              (await audit(s.username, b.active ? 'student_restored' : 'student_archived', { id, name: st.name })); return { ok: true };
            }
            if (!action && method === 'PUT') {
              const fields = studentFields(b);
              (await db.prepare('UPDATE students SET student_no=?,name=?,section=?,uid=?,slot=?,phone=? WHERE id=?').run(fields.student_no, fields.name, fields.section, fields.uid, fields.slot, fields.phone, id));
              await db.prepare('DELETE FROM pending_cards WHERE uid=?').run(fields.uid);
              await offline.link(await db.prepare('SELECT * FROM students WHERE id=?').get(id));
              (await audit(s.username, 'student_updated', { id, before: st, after: fields })); return { ok: true, student: await db.prepare('SELECT * FROM students WHERE id=?').get(id) };
            }
            fail(405, 'Method not allowed.');
          }));
          return json(res, 200, result);
        }
        if (route === '/api/history' && method === 'GET') return json(res, 200, (await history(url)));
        if (route === '/api/history.csv' && method === 'GET') {
          const rows = (await history(url, true)).rows;
          const lines = [['Record','Date & time (Asia/Manila)','Student ID','Student name','Grade','Section','RFID UID','Storage slot','Phone description','Status','Source','Actor / reader','Reason','UTC timestamp']];
          for (const e of rows) lines.push([e.id, e.happened_at ? new Date(e.happened_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour12: false }) : 'Time not set', e.student_no, e.name, 12, e.section, e.uid, e.slot, e.phone, e.state === 'surrender' ? 'Already surrendered' : 'Unsurrender', e.source, e.actor, e.note, e.happened_at]);
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="phonekeep-history-${manilaDate(iso())}.csv"` });
          return res.end('\uFEFF' + lines.map(line => line.map(csvCell).join(',')).join('\r\n'));
        }
        if (route === '/api/enrollment') {
          if (method === 'POST') {
            await transaction(async () => {
            const current = (await db.prepare('SELECT * FROM enrollment WHERE id=1 AND expires>?').get(now()));
            if (current && current.session_hash !== s.token_hash) fail(409, 'Another teacher session is registering a card. Try again in one minute.');
            (await db.prepare('INSERT INTO enrollment VALUES(1,?,?,NULL) ON CONFLICT(id) DO UPDATE SET session_hash=excluded.session_hash,expires=excluded.expires,uid=NULL').run(s.token_hash, now() + 60000));
            });
            return json(res, 200, { ok: true });
          }
          if (method === 'DELETE') { await transaction(() => db.prepare('DELETE FROM enrollment WHERE session_hash=?').run(s.token_hash)); return json(res, 200, { ok: true }); }
          if (method === 'GET') {
            const row = (await db.prepare('SELECT uid,expires FROM enrollment WHERE id=1 AND session_hash=? AND expires>?').get(s.token_hash, now()));
            return json(res, 200, { active: !!row, uid: row?.uid || null, expires: row?.expires });
          }
        }
        if (route === '/api/settings' && method === 'GET') {
          const origin = appOrigin || `${secureCookies ? 'https' : 'http'}://${req.headers.host}`;
          return json(res, 200, { mode: (await getSetting('mode')), device_key: deviceKey, addresses: [origin], cooldown_seconds: cooldownMs / 1000, cloud: true });
        }
        if (route === '/api/settings/mode' && method === 'POST') {
          const b = await body(req); if (!['toggle','surrender','unsurrender','paused'].includes(b.mode)) fail(400, 'Invalid scanner mode.');
          (await transaction(async () => { (await setSetting('mode', b.mode)); (await audit(s.username, 'mode_changed', b)); })); return json(res, 200, { ok: true });
        }
        if (route === '/api/settings/password' && method === 'POST') {
          const b = await body(req); const teacher = (await db.prepare('SELECT * FROM teachers WHERE id=?').get(s.teacher_id));
          if (typeof b.current !== 'string' || b.current.length > 128 || !passwordOK(b.current, teacher.password_hash)) fail(400, 'Current password is incorrect.');
          const newHash = passwordHash(validPassword(b.password));
          (await transaction(async () => { (await db.prepare('UPDATE teachers SET password_hash=? WHERE id=?').run(newHash, s.teacher_id)); (await db.prepare('DELETE FROM sessions WHERE teacher_id=?').run(s.teacher_id)); (await audit(s.username, 'password_changed', {})); }));
          (await issueSession(res, s.teacher_id)); return json(res, 200, { ok: true });
        }
        if (route === '/api/backup' && method === 'GET') {
          const data = await transaction(async () => ({
            format: 'phonekeep-records-v1', offline_readers: await db.prepare('SELECT * FROM offline_readers ORDER BY instance_id').all(), offline_scans: await db.prepare('SELECT * FROM offline_scans ORDER BY id').all(), exported_at: iso(), timezone: 'Asia/Manila',
            students: await db.prepare('SELECT * FROM students ORDER BY id').all(),
            pending_cards: await db.prepare('SELECT * FROM pending_cards ORDER BY uid').all(),
            events: await db.prepare('SELECT * FROM events ORDER BY id').all(),
            audit: await db.prepare('SELECT * FROM audit ORDER BY id').all()
          }));
          return json(res, 200, data, { 'Content-Disposition': `attachment; filename="phonekeep-records-${manilaDate(iso())}.json"` });
        }
        fail(404, 'API endpoint not found.');
      }
      const files = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/offline-ui.js': ['offline-ui.js','text/javascript'], '/style.css': ['style.css','text/css'], '/favicon.svg': ['favicon.svg','image/svg+xml'], '/school-logo.png': ['school-logo.png','image/png'], '/seal.png': ['seal.png','image/png'], '/teacher-scene.js': ['teacher-scene.js','text/javascript'] };
      if (method === 'GET' && files[route]) {
        const [file, type] = files[route]; res.writeHead(200, { 'Content-Type': type + (type.startsWith('text/') ? '; charset=utf-8' : '') }); return res.end(readFileSync(join(ROOT, 'public', file)));
      }
      fail(404, 'Page not found.');
    } catch (error) {
      let status = error.status || 500; let message = error.message;
      if (error.code === '23505' && (error.constraint_name || error.constraint) === 'students_uid_key') { status = 409; message = 'This RFID card is already assigned to a student (including archived students).'; }
      else if (error.code === '23505' && (error.constraint_name || error.constraint) === 'students_student_no_key') { status = 409; message = 'This student ID is already registered.'; }
      if (status === 500) {
        const diagnostic = describeFailure(error);
        console.error('PhoneKeep request failed:', diagnostic.code);
        if (!res.headersSent) return json(res, 503, { ok: false, ...diagnostic });
        return res.end();
      }
      if (!res.headersSent) json(res, status, { ok: false, error: message }); else res.end();
    }
  };
  function studentFields(b) {
    if (!SECTIONS.includes(b.section)) fail(400, 'Choose one of the Grade 12 sections. Grade 11 is coming soon.');
    return { student_no: textField(b.student_no, 'Student ID', 40), name: textField(b.name, 'Student name', 100), section: b.section, uid: uidField(b.uid), slot: textField(b.slot ?? '', 'Storage slot', 40, false), phone: textField(b.phone ?? '', 'Phone description', 160, false) };
  }
  return { handler, db, close: () => db.close() };
}
