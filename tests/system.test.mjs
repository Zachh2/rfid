import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './database.mjs';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { importRecords } from '../lib/import-records.mjs';

const setupToken = 'a'.repeat(64), deviceKey = 'b'.repeat(64);
const student = (overrides = {}) => ({ name: 'Test Student', student_no: 'TEST-001', section: 'Cirrus', uid: 'A1B2C3D4', slot: 'A-01', phone: 'Black phone / blue case', ...overrides });
async function fixture(t) {
  const { db, engine } = await testDatabase();
  let clock = Date.parse('2026-11-27T00:00:00Z');
  let app = createApp({ db, now:()=>clock, setupToken, deviceKey });
  let server = http.createServer(app.handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '', csrf = '', key = '';
  async function request(path, {method='GET',body,auth=true,headers={}}={}) {
    const response = await fetch(base+path,{method,headers:{...(auth?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});
    let data; const content=await response.text();try{data=JSON.parse(content);}catch{data=content;}
    if(response.headers.get('set-cookie') && auth) cookie=response.headers.get('set-cookie').split(';')[0];
    if(data.csrf&&auth)csrf=data.csrf;
    return {status:response.status,data,headers:response.headers};
  }
  assert.equal((await request('/api/setup',{method:'POST',body:{setup_token:'wrong',name:'Test Teacher',username:'teacher',password:'Test-only-password!'}})).status,403);
  const setup=await request('/api/setup',{method:'POST',body:{setup_token:setupToken,name:'Test Teacher',username:'teacher',password:'Test-only-password!'}});assert.equal(setup.status,200,JSON.stringify(setup));
  assert.match(setup.headers.get('set-cookie'),/Secure/);
  key=(await request('/api/settings')).data.device_key;
  const scan=(uid='A1B2C3D4',id=randomUUID(),device='reader-1')=>request('/api/device/scan',{method:'POST',auth:false,headers:{'X-Device-Key':key},body:{uid,request_id:id,device_id:device}});
  t.after(async()=>{await new Promise(r=>server.close(r));await db.close();});
  return {request,scan,advance:ms=>clock+=ms,db:()=>db,engine,add:async overrides=>{const r=await request('/api/students',{method:'POST',body:student(overrides)});assert.equal(r.status,201,JSON.stringify(r));return r.data.id;},restart:async()=>{await new Promise(r=>server.close(r));app=createApp({db,now:()=>clock,setupToken,deviceKey});server=http.createServer(app.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;},base:()=>base,key:()=>key};
}

test('Teacher authentication, CSRF and device key are enforced',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/dashboard',{auth:false})).status,401);
  assert.equal((await f.request('/api/students',{method:'POST',body:student(),headers:{'X-CSRF-Token':'wrong'}})).status,403);
  assert.equal((await f.request('/api/device/scan',{method:'POST',auth:false,body:{uid:'A1B2C3D4'}})).status,401);
  assert.equal((await f.request('/api/dashboard',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.equal((await f.request('/api/setup',{method:'POST',body:{setup_token:setupToken,name:'Other',username:'other',password:'Another-password'}})).status,409);
  assert.equal((await f.request('/data/phonekeep.sqlite')).status,404);
  assert.equal((await f.request('/firmware/PhoneKeep/config.h')).status,404);
  assert.equal((await f.request('/api/health',{auth:false})).data.app,'phonekeep-cloud');
  assert.equal((await f.request('/api/local/stop',{method:'POST',auth:false,headers:{'X-PhoneKeep-Control':'wrong'}})).status,401);
});
test('First tap surrenders; repeated tap after cooldown returns with both timestamps',async t=>{
  const f=await fixture(t);await f.add();
  const one=await f.scan();assert.equal(one.data.line1,'Surrender');assert.equal(one.data.state,'surrender');
  f.advance(11000);const two=await f.scan();assert.equal(two.data.line1,'Unsurrender');assert.equal(two.data.state,'unsurrender');
  const h=(await f.request('/api/history')).data;assert.equal(h.total,2);assert.equal(h.rows[1].previous_state,'unsurrender');assert.equal(h.rows[0].previous_state,'surrender');assert.notEqual(h.rows[0].happened_at,h.rows[1].happened_at);
  assert.equal((await f.request('/api/dashboard')).data.students[0].state,'unsurrender');
});
test('Retries, concurrent retries and reboot cannot toggle a successful handover twice',async t=>{
  const f=await fixture(t);await f.add();const id=randomUUID();
  const replies=await Promise.all(Array.from({length:8},()=>f.scan('A1B2C3D4',id)));
  for(const r of replies)assert.deepEqual(r.data,replies[0].data);
  f.advance(90000);await f.restart();assert.deepEqual((await f.scan('A1B2C3D4',id)).data,replies[0].data);
  assert.equal((await f.request('/api/history')).data.total,1);
  assert.equal((await f.scan('11223344',id)).status,409);
});
test('A fresh duplicate request within ten seconds is ignored across readers',async t=>{
  const f=await fixture(t);await f.add();await f.scan();f.advance(3000);
  const r=await f.scan('A1B2C3D4',randomUUID(),'reader-2');assert.equal(r.data.outcome,'duplicate');assert.equal(r.data.state,'surrender');
  assert.equal((await f.request('/api/history')).data.total,1);
});
test('New and archived cards cannot create handovers; UID and student ID stay unique',async t=>{
  const f=await fixture(t);assert.equal((await f.scan()).data.outcome,'registration_pending');const id=await f.add();
  assert.equal((await f.request('/api/students',{method:'POST',body:student({student_no:'SECOND'})})).status,409);
  assert.equal((await f.request('/api/students',{method:'POST',body:student({uid:'11223344'})})).status,409);
  await f.request(`/api/students/${id}/archive`,{method:'POST',body:{active:false}});
  assert.equal((await f.scan()).data.outcome,'unknown');assert.equal((await f.request('/api/history')).data.total,0);
});
test('Enrollment captures the UID without changing custody, and expires',async t=>{
  const f=await fixture(t);await f.add();await f.request('/api/enrollment',{method:'POST',body:{}});
  assert.equal((await f.scan()).data.outcome,'enrollment');assert.equal((await f.request('/api/enrollment')).data.uid,'A1B2C3D4');
  assert.equal((await f.scan('11223344')).data.outcome,'enrollment_busy');assert.equal((await f.request('/api/history')).data.total,0);
  f.advance(61000);assert.equal((await f.request('/api/enrollment')).data.active,false);assert.equal((await f.scan()).data.state,'surrender');
});
test('Modes restrict release and pause scans while preserving status',async t=>{
  const f=await fixture(t);await f.add();await f.request('/api/settings/mode',{method:'POST',body:{mode:'surrender'}});await f.scan();f.advance(11000);
  assert.equal((await f.scan()).data.outcome,'mode_locked');
  await f.request('/api/settings/mode',{method:'POST',body:{mode:'unsurrender'}});assert.equal((await f.scan()).data.state,'unsurrender');f.advance(11000);
  assert.equal((await f.scan()).data.outcome,'mode_locked');
  await f.request('/api/settings/mode',{method:'POST',body:{mode:'paused'}});assert.equal((await f.scan()).data.outcome,'mode_locked');
});
test('Teacher corrections require a reason, preserve snapshots and forbid destructive history edits',async t=>{
  const f=await fixture(t);const id=await f.add();await f.scan();
  assert.equal((await f.request(`/api/students/${id}/archive`,{method:'POST',body:{active:false}})).status,409);
  assert.equal((await f.request(`/api/students/${id}/state`,{method:'POST',body:{state:'unsurrender',reason:''}})).status,400);
  await f.request(`/api/students/${id}`,{method:'PUT',body:student({name:'Renamed Student',section:'Nimbus',uid:'11223344'})});
  const r=await f.request(`/api/students/${id}/state`,{method:'POST',body:{state:'unsurrender',reason:'Teacher verified actual return after card was lost.'}});assert.equal(r.status,200);
  const rows=(await f.request('/api/history')).data.rows;assert.equal(rows[0].source,'Teacher correction');assert.equal(rows[0].name,'Renamed Student');assert.equal(rows[1].name,'Test Student');assert.equal(rows[1].uid,'A1B2C3D4');assert.equal(rows[1].section,'Cirrus');
  await assert.rejects(()=>f.db().prepare('DELETE FROM events').run(),/append-only/);await assert.rejects(()=>f.db().prepare("UPDATE events SET state='surrender'").run(),/append-only/);
  assert.equal((await f.request(`/api/students/${id}/archive`,{method:'POST',body:{active:false}})).status,200);
  assert.equal((await f.request('/api/history')).data.total,2);
});
test('Philippine dates filter across midnight; custody does not reset at midnight',async t=>{
  const f=await fixture(t);await f.add();await f.scan();f.advance(16*3600000+1000);
  await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'Test-only-password!'}});
  const dashboard=(await f.request('/api/dashboard')).data;assert.equal(dashboard.today,'2026-11-28');assert.equal(dashboard.students[0].state,'surrender');
  await f.scan();assert.equal((await f.request('/api/history?from=2026-11-27&to=2026-11-27')).data.total,1);assert.equal((await f.request('/api/history?from=2026-11-28&to=2026-11-28')).data.total,1);
});
test('Input validation and CSV escaping handle malformed UIDs, sections and formula names',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/students',{method:'POST',body:student({uid:'not-a-card'})})).status,400);
  assert.equal((await f.request('/api/students',{method:'POST',body:student({section:'Grade 11'})})).status,400);
  await f.add({name:'=HYPERLINK("bad")',uid:'aa:bb:cc:dd'});await f.scan('AABBCCDD');
  const result=await f.request('/api/history.csv');assert.equal(result.status,200);assert.ok(result.data.includes("'=HYPERLINK"));assert.ok(result.data.includes('AABBCCDD'));assert.ok(result.headers.get('content-disposition').includes('attachment'));
});
test('Authenticated record exports retain history without exposing passwords or device keys',async t=>{
  const f=await fixture(t);await f.add();await f.scan();
  const r=await f.request('/api/backup');assert.equal(r.status,200);assert.equal(r.data.format,'phonekeep-records-v1');
  assert.equal(r.data.students.length,1);assert.equal(r.data.events.length,1);assert.ok(r.data.audit.length);
  assert.ok(!JSON.stringify(r.data).includes('password_hash'));assert.ok(!JSON.stringify(r.data).includes(deviceKey));
  assert.equal((await f.request('/api/backup',{auth:false})).status,401);
});
test('Password changes expire old sessions and expired sessions cannot access records',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/settings/password',{method:'POST',body:{current:'Test-only-password!',password:'Brand-new-password!'}})).status,200);
  assert.equal((await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'Test-only-password!'}})).status,401);
  assert.equal((await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'Brand-new-password!'}})).status,200);
  f.advance(11*3600000);assert.equal((await f.request('/api/dashboard')).status,401);
});

test('Login throttle survives a new function instance',async t=>{
  const f=await fixture(t);
  for(let i=0;i<8;i++)assert.equal((await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'wrong'}})).status,401);
  await f.restart();
  assert.equal((await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'Test-only-password!'}})).status,429);
  f.advance(900001);
  assert.equal((await f.request('/api/login',{method:'POST',body:{username:'teacher',password:'Test-only-password!'}})).status,200);
});
test('Private schema denies anonymous database access and enables row-level security',async t=>{
  const f=await fixture(t);
  const rows=(await f.engine.query("SELECT relname,relrowsecurity FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='phonekeep' AND relkind='r'")).rows;
  assert.equal(rows.length,13);assert.ok(rows.every(r=>r.relrowsecurity));
  await f.engine.exec('CREATE ROLE anonymous_reader; SET ROLE anonymous_reader');
  await assert.rejects(()=>f.engine.query('SELECT * FROM phonekeep.students'),/permission denied/);
  await assert.rejects(()=>f.engine.query('SELECT * FROM phonekeep.pending_cards'),/permission denied/);
  await f.engine.exec('RESET ROLE');
});
test('Vercel rewritten URLs and pre-parsed request bodies use the same routes',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/index?_path=session')).status,200);
  assert.equal((await f.request('/api/index?_path=dashboard',{auth:false})).status,401);
  const app=createApp({db:f.db(),setupToken,deviceKey});
  const server=http.createServer((req,res)=>{req.body={device_id:'parsed-reader'};app.handler(req,res);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  const r=await fetch(`http://127.0.0.1:${server.address().port}/api/device/heartbeat`,{method:'POST',headers:{'Content-Type':'application/json','X-Device-Key':deviceKey},body:'{}'});
  assert.equal(r.status,200);assert.equal((await r.json()).ok,true);
});
test('Record migration preserves status and history, updates identities and refuses overwrite',async t=>{
  const source=await fixture(t);await source.add();await source.scan();
  const data=(await source.request('/api/backup')).data;
  const target=await fixture(t);
  assert.deepEqual(await importRecords(target.db(),data),{students:1,events:1,mode:'paused'});
  const dash=(await target.request('/api/dashboard')).data;
  assert.equal(dash.students[0].state,'surrender');assert.equal(dash.mode,'paused');
  assert.deepEqual((await target.request('/api/history')).data.rows,data.events);
  assert.equal(await target.add({student_no:'NEW-2',uid:'11223344'}),2);
  await assert.rejects(()=>importRecords(target.db(),data),/Destination must have no/);
});
test('A malformed migration rolls back the entire import',async t=>{
  const source=await fixture(t);await source.add();await source.scan();
  const data=(await source.request('/api/backup')).data;data.events[0].student_id=999;
  const target=await fixture(t);
  await assert.rejects(()=>importRecords(target.db(),data));
  assert.equal((await target.request('/api/dashboard')).data.students.length,0);
  assert.equal((await target.request('/api/history')).data.total,0);
});

test('New cards auto-register once and remain visible after retries and server restart',async t=>{
  const f=await fixture(t);const requestId=randomUUID();
  const first=await f.scan('A1B2C3D4',requestId);
  assert.equal(first.data.outcome,'registration_pending');assert.equal(first.data.ok,true);
  assert.equal(first.data.request_id,requestId);assert.equal(first.data.uid,'A1B2C3D4');
  for(const r of await Promise.all(Array.from({length:6},()=>f.scan('A1B2C3D4',requestId))))assert.deepEqual(r.data,first.data);
  await f.restart();assert.deepEqual((await f.scan('A1B2C3D4',requestId)).data,first.data);
  let cards=(await f.request('/api/dashboard')).data.pending_cards;
  assert.equal(cards.length,1);assert.equal(cards[0].scan_count,1);
  const firstSeen=cards[0].first_seen;
  f.advance(12000);await f.scan();
  cards=(await f.request('/api/dashboard')).data.pending_cards;
  assert.equal(cards.length,1);assert.equal(cards[0].scan_count,2);assert.equal(cards[0].first_seen,firstSeen);
  assert.notEqual(cards[0].first_seen,cards[0].last_seen);
  assert.equal((await f.request('/api/history')).data.total,0);
  assert.equal((await f.db().prepare("SELECT count(*) n FROM audit WHERE action='card_auto_registered'").get()).n,1);
});

test('Completing card details links the UID; stale registration retry never surrenders a phone',async t=>{
  const f=await fixture(t);const id=randomUUID();await f.scan('A1B2C3D4',id);await f.add();
  assert.equal((await f.request('/api/dashboard')).data.pending_cards.length,0);
  await f.restart();assert.equal((await f.scan('A1B2C3D4',id)).data.outcome,'registration_pending');
  assert.equal((await f.request('/api/history')).data.total,0);
  assert.equal((await f.scan()).data.state,'surrender');f.advance(11000);
  assert.equal((await f.scan()).data.state,'unsurrender');
  assert.equal((await f.request('/api/history')).data.total,2);
});

test('Parallel first taps share one card; paused mode and archived students cannot re-register',async t=>{
  const f=await fixture(t);
  await Promise.all(Array.from({length:5},()=>f.scan()));
  const cards=(await f.request('/api/dashboard')).data.pending_cards;
  assert.equal(cards.length,1);assert.equal(cards[0].scan_count,5);
  const studentId=await f.add();await f.request(`/api/students/${studentId}/archive`,{method:'POST',body:{active:false}});
  assert.equal((await f.scan()).data.outcome,'unknown');
  assert.equal((await f.request('/api/dashboard')).data.pending_cards.length,0);
  await f.request('/api/settings/mode',{method:'POST',body:{mode:'paused'}});
  assert.equal((await f.scan('01020304050607')).data.outcome,'mode_locked');
  assert.equal((await f.request('/api/dashboard')).data.pending_cards.length,0);
});

test('Registration rolls back completely on failed persistence, then retries safely',async t=>{
  const f=await fixture(t);const id=randomUUID();
  await f.engine.exec("CREATE FUNCTION phonekeep.test_reject_scan() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated write failure'; END; $$; CREATE TRIGGER test_fail BEFORE INSERT ON phonekeep.scan_requests FOR EACH ROW EXECUTE FUNCTION phonekeep.test_reject_scan();");
  assert.equal((await f.scan('0102030405060708090A',id)).status,503);
  assert.equal((await f.request('/api/dashboard')).data.pending_cards.length,0);
  assert.equal((await f.db().prepare("SELECT count(*) n FROM audit WHERE action='card_auto_registered'").get()).n,0);
  await f.engine.exec('DROP TRIGGER test_fail ON phonekeep.scan_requests');
  assert.equal((await f.scan('0102030405060708090A',id)).data.outcome,'registration_pending');
  assert.equal((await f.request('/api/dashboard')).data.pending_cards.length,1);
});

test('Records backup preserves pending cards and the upgrade script is repeatable without losing records',async t=>{
  const f=await fixture(t);await f.scan('01020304050607');
  const data=(await f.request('/api/backup')).data;
  assert.equal(data.pending_cards.length,1);
  const target=await fixture(t);await importRecords(target.db(),data);
  assert.deepEqual((await target.request('/api/dashboard')).data.pending_cards,data.pending_cards);
  const {readFile}=await import('node:fs/promises');
  const sql=await readFile(new URL('../supabase/upgrade-auto-register.sql',import.meta.url),'utf8');
  await target.engine.exec(sql);await target.engine.exec(sql);
  assert.equal((await target.request('/api/dashboard')).data.pending_cards.length,1);
  assert.equal((await target.request('/api/session')).data.user.username,'teacher');
});

function offlineFrame({seq=1,boot=1,uid='A1B2C3D4',state=1,time=0,uptime=1000}={}){
  const b=Buffer.alloc(64);b.writeUInt32LE(0x504b4f33,0);b.writeUInt16LE(1,4);b.writeUInt16LE(64,6);b.writeUInt32LE(seq,8);b.writeUInt32LE(boot,12);b.writeBigUInt64LE(BigInt(uptime),16);b.writeBigUInt64LE(BigInt(time),24);b[32]=uid.length/2;Buffer.from(uid,'hex').copy(b,33);b[43]=state;b[44]=3-state;
  let crc=0xffffffff;for(const byte of b.subarray(0,60)){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}b.writeUInt32LE((crc^0xffffffff)>>>0,60);return b.toString('hex');
}
const offlineBody=frames=>({device_id:'reader-1',instance_id:'1234567890abcdef',frames});
const uploadOffline=(f,frames)=>f.request('/api/device/offline-sync',{method:'POST',auth:false,headers:{'X-Device-Key':f.key()},body:offlineBody(frames)});

test('Offline reboot records link to a student with honest unknown times and idempotent retries',async t=>{
  const f=await fixture(t);const one=offlineFrame(),two=offlineFrame({seq:2,boot:2,state:2});
  assert.equal((await uploadOffline(f,[one])).status,200);
  await f.restart();assert.equal((await uploadOffline(f,[one,two])).data.last_sequence,2);
  assert.equal((await f.request('/api/history')).data.total,0);
  assert.equal((await f.request('/api/dashboard')).data.pending_cards[0].scan_count,2);
  const id=await f.add();let dashboard=(await f.request('/api/dashboard')).data;
  assert.equal(dashboard.pending_cards.length,0);assert.equal(dashboard.students[0].state,'unsurrender');assert.equal(dashboard.students[0].last_event_at,null);assert.ok(dashboard.students[0].last_event_id);
  let history=(await f.request('/api/history')).data;assert.equal(history.total,2);assert.equal(history.rows[0].happened_at,null);assert.equal(history.rows[1].state,'surrender');assert.match(history.rows[0].note,/Boot 2/);assert.ok(history.rows[0].received_at);
  assert.equal((await uploadOffline(f,[one,two])).data.added,0);assert.equal((await f.request('/api/history')).data.total,2);
  const csv=(await f.request('/api/history.csv')).data;assert.match(csv,/Time not set/);assert.doesNotMatch(csv,/1970/);
  const exported=(await f.request('/api/backup')).data;const target=await fixture(t);await importRecords(target.db(),exported);
  assert.equal((await target.request('/api/history')).data.total,2);assert.equal((await target.request('/api/dashboard')).data.students[0].last_event_id,dashboard.students[0].last_event_id);
  assert.equal((await uploadOffline(target,[one,two])).data.added,0);
  assert.equal((await f.request('/api/history?from=2026-11-27')).data.total,0);
});

test('Offline batches reject gaps, tampered records and wrong authorization atomically',async t=>{
  const f=await fixture(t);await f.add();
  assert.equal((await f.request('/api/device/offline-sync',{method:'POST',auth:false,body:offlineBody([offlineFrame()])})).status,401);
  assert.equal((await f.request('/api/offline/import',{method:'POST',auth:false,body:offlineBody([offlineFrame()])})).status,401);
  assert.equal((await uploadOffline(f,[offlineFrame(),offlineFrame({seq:3})])).status,409);
  assert.equal((await f.request('/api/history')).data.total,0);
  assert.equal((await uploadOffline(f,[offlineFrame().replace(/^./,'0')])).status,400);
  assert.equal((await uploadOffline(f,[offlineFrame()])).data.last_sequence,1);
  assert.equal((await uploadOffline(f,[offlineFrame({state:2})])).status,409);
  assert.equal((await f.request('/api/offline/import',{method:'POST',body:offlineBody([offlineFrame(),offlineFrame({seq:2,state:2})])})).status,200);
  assert.equal((await f.request('/api/dashboard')).data.students[0].state,'unsurrender');
});

test('Consecutive student scans, clocked offline history, and paginated roster preserve separate states',async t=>{
  const f=await fixture(t);for(let i=1;i<=18;i++)await f.add({student_no:'ST-'+i,uid:i.toString(16).padStart(8,'0').toUpperCase()});
  const frames=Array.from({length:10},(_,i)=>offlineFrame({seq:i+1,uid:(i+1).toString(16).padStart(8,'0').toUpperCase(),time:Date.parse('2026-11-27T00:00:00Z')+i*500,uptime:i*500+1000}));
  assert.equal((await uploadOffline(f,frames)).data.added,10);
  const board=(await f.request('/api/dashboard')).data;assert.equal(board.students.filter(s=>s.state==='surrender').length,10);
  assert.equal((await f.request('/api/history?from=2026-11-27&to=2026-11-27')).data.total,10);
  const roster=after=>f.request('/api/device/roster?after='+after+'&device_id=reader-1',{auth:false,headers:{'X-Device-Key':f.key()}});
  assert.equal((await f.request('/api/device/roster',{auth:false})).status,401);
  const first=(await roster(0)).data;assert.equal(first.students.length,16);assert.equal(first.more,true);
  const second=(await roster(first.after)).data;assert.equal(second.students.length,2);assert.equal(second.more,false);
  assert.equal(first.students[0].state,'surrender');assert.equal(second.students[0].state,'unsurrender');
});

test('Student registration retry survives a lost response and rejects different payload under the same request',async t=>{
  const f=await fixture(t);const registration_id=randomUUID(),body={...student(),registration_id};
  const one=await f.request('/api/students',{method:'POST',body});assert.equal(one.status,201);
  await f.restart();const two=await f.request('/api/students',{method:'POST',body});assert.equal(two.status,201);assert.equal(two.data.id,one.data.id);assert.equal(two.data.student.name,body.name);
  const changed=await f.request('/api/students',{method:'POST',body:{...body,name:'Changed name'}});assert.equal(changed.status,409);
  assert.equal((await f.request('/api/dashboard')).data.students.length,1);
  assert.equal((await f.db().prepare("SELECT count(*) n FROM audit WHERE action='student_created'").get()).n,1);
});

test('Adding details to a card with a large offline backlog links history in one bounded bulk operation',async t=>{
  const f=await fixture(t);
  for(let start=1;start<=100;start+=10){const frames=Array.from({length:10},(_,i)=>offlineFrame({seq:start+i,state:(start+i)%2?1:2,uptime:(start+i)*11000}));assert.equal((await uploadOffline(f,frames)).status,200);}
  const id=await f.add();const h=(await f.request('/api/history')).data;assert.equal(h.total,100);assert.equal((await f.request('/api/dashboard')).data.students[0].state,'unsurrender');
  assert.equal((await f.db().prepare('SELECT count(*) n FROM offline_scans WHERE event_id IS NULL').get()).n,0);
});

test('Automatic Wi-Fi upload updates custody without USB, replays a reconnect batch once, and reports pending progress',async t=>{
  const f=await fixture(t);await f.add();
  const status=body=>f.request('/api/device/status',{method:'POST',auth:false,headers:{'X-Device-Key':f.key()},body:{device_id:'reader-1',firmware:'3.1.0',...body}});
  assert.equal((await status({last_sequence:1,acked_sequence:0})).status,200);
  let board=(await f.request('/api/dashboard')).data;assert.equal(board.devices[0].online,true);assert.equal(board.devices[0].sync.pending,1);
  const one=offlineFrame();await uploadOffline(f,[one]);
  board=(await f.request('/api/dashboard')).data;assert.equal(board.students.filter(s=>s.state==='surrender').length,1);assert.equal(board.devices[0].sync.pending,0);
  f.advance(26000);assert.equal((await f.request('/api/dashboard')).data.devices[0].online,false);
  const two=offlineFrame({seq:2,state:2}),three=offlineFrame({seq:3,boot:2,state:1});
  await status({last_sequence:3,acked_sequence:1});
  await uploadOffline(f,[two,three]);await f.restart();await uploadOffline(f,[two,three]);
  board=(await f.request('/api/dashboard')).data;assert.equal(board.students.filter(s=>s.state==='surrender').length,1);
  assert.equal((await f.request('/api/history')).data.total,3);assert.equal(board.devices[0].sync.transport,'wifi');
});

test('USB import cannot masquerade as live Wi-Fi connectivity and status telemetry requires device authentication',async t=>{
  const f=await fixture(t);await f.add();
  assert.equal((await f.request('/api/device/status',{method:'POST',auth:false,body:{device_id:'reader-1',last_sequence:2,acked_sequence:0}})).status,401);
  assert.equal((await f.request('/api/device/status',{method:'POST',auth:false,headers:{'X-Device-Key':f.key()},body:{device_id:'reader-1',firmware:'3.1.0',last_sequence:1,acked_sequence:2}})).status,400);
  await f.request('/api/offline/import',{method:'POST',body:offlineBody([offlineFrame()])});
  const board=(await f.request('/api/dashboard')).data;assert.equal(board.students[0].state,'surrender');assert.equal(board.devices[0].online,false);assert.equal(board.devices[0].sync.transport,'usb');
  const roster=await f.request('/api/device/roster?after=0',{auth:false,headers:{'X-Device-Key':f.key()}});assert.equal(roster.data.protocol,1);
});
