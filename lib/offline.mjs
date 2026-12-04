export function decodeFrame(hex) {
  if(typeof hex!=='string'||!/^[a-f0-9]{128}$/i.test(hex))throw Error('Invalid offline record size.');
  const b=Buffer.from(hex,'hex');let crc=0xffffffff;
  for(const byte of b.subarray(0,60)){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  if(((crc^0xffffffff)>>>0)!==b.readUInt32LE(60)||b.readUInt32LE(0)!==0x504b4f33||b.readUInt16LE(4)!==1||b.readUInt16LE(6)!==64)throw Error('Offline record checksum failed.');
  const seq=b.readUInt32LE(8),boot=b.readUInt32LE(12),uptime=Number(b.readBigUInt64LE(16)),timestamp=Number(b.readBigUInt64LE(24));
  const length=b[32],state=b[43],previous=b[44];
  if(!seq||!boot||![4,7,10].includes(length)||![1,2].includes(state)||![1,2].includes(previous)||state===previous||!Number.isSafeInteger(uptime)||!Number.isSafeInteger(timestamp))throw Error('Invalid offline record fields.');
  if(timestamp&&(timestamp<Date.parse('2020-01-01')||timestamp>Date.now()+300000))throw Error('Offline clock is invalid.');
  return {seq,boot,uptime_ms:uptime,happened_at:timestamp?new Date(timestamp).toISOString():null,uid:b.subarray(33,33+length).toString('hex').toUpperCase(),state:state===1?'surrender':'unsurrender',previous_state:previous===1?'surrender':'unsurrender',frame:hex.toLowerCase()};
}

export function offlineService(db,now=()=>Date.now()) {
  const iso=()=>new Date(now()).toISOString();
  async function link(student) {
    const linked=await db.prepare(`WITH added AS (
      INSERT INTO events(student_id,student_no,name,section,uid,slot,phone,state,previous_state,happened_at,source,actor,note,request_id,received_at)
      SELECT ?,?,?,?,?,?,?,r.state,r.previous_state,r.happened_at,'Offline RFID',r.device_id,
        CASE WHEN r.happened_at IS NULL THEN 'Time not set. Boot '||r.boot_id||'; '||r.uptime_ms||' ms after power-on.' ELSE 'Saved on reader before synchronization.' END,
        'offline_'||r.instance_id||'_'||r.sequence,r.received_at
      FROM offline_scans r WHERE r.uid=? AND r.event_id IS NULL ORDER BY r.id
      RETURNING id,request_id
    ) UPDATE offline_scans r SET event_id=a.id FROM added a
      WHERE a.request_id='offline_'||r.instance_id||'_'||r.sequence
      RETURNING r.id,r.state,r.happened_at,r.event_id`).all(student.id,student.student_no,student.name,student.section,student.uid,student.slot,student.phone,student.uid);
    let newest;
    for(const r of linked.sort((a,b)=>a.id-b.id)){
      if(!r.happened_at||!student.last_event_at||r.happened_at>=student.last_event_at){student.state=r.state;student.last_event_at=r.happened_at;newest=r;}
    }
    if(newest)await db.prepare('UPDATE students SET state=?,last_event_at=?,last_event_id=? WHERE id=?').run(newest.state,newest.happened_at,newest.event_id,student.id);
    return linked.length;
  }

  async function sync(body,transport='wifi'){
    const {instance_id,device_id,frames}=body;
    if(typeof instance_id!=='string'||!/^[a-f0-9]{16}$/.test(instance_id)||typeof device_id!=='string'||!/^[a-zA-Z0-9_.-]{1,40}$/.test(device_id)||!Array.isArray(frames)||frames.length<1||frames.length>10)throw Object.assign(Error('Invalid offline batch.'),{status:400});
    let decoded;try{decoded=frames.map(decodeFrame);}catch(e){throw Object.assign(e,{status:400});}
    return db.transaction(async()=>{
      const saved=await db.prepare('SELECT * FROM offline_readers WHERE instance_id=?').get(instance_id);
      if(saved&&saved.device_id!==device_id)throw Object.assign(Error('Reader identity mismatch.'),{status:409});
      let last=Number(saved?.last_sequence||0),added=0;
      for(const r of decoded){
        const existing=await db.prepare('SELECT frame FROM offline_scans WHERE instance_id=? AND sequence=?').get(instance_id,r.seq);
        if(existing){if(existing.frame!==r.frame)throw Object.assign(Error('Record conflicts with an earlier upload.'),{status:409});continue;}
        if(r.seq!==last+1)throw Object.assign(Error(`Missing record ${last+1}. Export the complete reader history.`),{status:409});
        await db.prepare('INSERT INTO offline_scans(instance_id,device_id,sequence,uid,state,previous_state,happened_at,received_at,boot_id,uptime_ms,frame) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(instance_id,device_id,r.seq,r.uid,r.state,r.previous_state,r.happened_at,iso(),r.boot,r.uptime_ms,r.frame);
        const st=await db.prepare('SELECT * FROM students WHERE uid=?').get(r.uid);
        if(st)await link(st);
        else await db.prepare('INSERT INTO pending_cards(uid,first_seen,last_seen,device_id,scan_count) VALUES(?,?,?,?,1) ON CONFLICT(uid) DO UPDATE SET last_seen=excluded.last_seen,device_id=excluded.device_id,scan_count=pending_cards.scan_count+1').run(r.uid,iso(),iso(),device_id);
        last=r.seq;added++;
      }
      await db.prepare('INSERT INTO offline_readers(instance_id,device_id,last_sequence,last_seen) VALUES(?,?,?,?) ON CONFLICT(instance_id) DO UPDATE SET last_sequence=excluded.last_sequence,last_seen=excluded.last_seen').run(instance_id,device_id,last,iso());
      await db.prepare('INSERT INTO devices(id,last_seen,last_result) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen,last_result=excluded.last_result').run(device_id,iso(),JSON.stringify({transport,status:'synced',pending:Number.isSafeInteger(body.last_sequence)&&body.last_sequence>=last?body.last_sequence-last:0,acked_sequence:last}));
      return {ok:true,instance_id,last_sequence:last,added};
    });
  }
  return {sync,link};
}
