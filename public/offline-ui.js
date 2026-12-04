'use strict';
function mountOfflineTools(){
  const stack=document.querySelector('.settings-grid .stack');if(!stack)return;
  const panel=document.createElement('section');panel.className='settings-card offline-card';
  panel.innerHTML=`<div class="eyebrow">OFFLINE READER</div><h2>USB backup & recovery</h2><p>Normal operation uses automatic Wi-Fi sync. These optional USB tools are for backup or when reader Wi-Fi cannot be configured. You do not need to click Sync for normal scans.</p><div class="button-row"><button class="btn primary" id="usb-sync">Sync via USB</button><button class="btn" id="usb-backup">Download reader backup</button></div><label class="field">Import a reader backup<input id="offline-file" type="file" accept=".json,application/json"></label><p class="small" id="offline-progress" role="status">Chrome or Edge on a computer · USB data cable · close Arduino Serial Monitor first.</p><div class="info">Without a battery clock, scans after a power cut show “Time not set” until the clock is set again. Scan order and saved status are retained. No scans can be read while power is off.</div>`;
  stack.prepend(panel);
  const report=message=>{panel.querySelector('#offline-progress').textContent=message;};
  async function run(fn){const controls=panel.querySelectorAll('button,input');controls.forEach(c=>c.disabled=true);try{await fn();await refresh();}catch(e){report(e.message||String(e));}finally{controls.forEach(c=>c.disabled=false);}}
  panel.querySelector('#usb-sync').onclick=()=>run(()=>transferUSB(false,report));
  panel.querySelector('#usb-backup').onclick=()=>run(()=>transferUSB(true,report));
  panel.querySelector('#offline-file').onchange=e=>run(async()=>{const file=e.target.files[0];if(!file)return;if(file.size>10*1024*1024)throw Error('Backup is too large. Maximum 10 MB.');let data;try{data=JSON.parse(await file.text());}catch{throw Error('This is not a valid JSON backup.');}await importOffline(data,report);});
}
function validateOffline(data){
  if(data?.format!=='phonekeep-offline-v1'||!/^[a-f0-9]{16}$/.test(data.instance_id)||!/^[a-zA-Z0-9_.-]{1,40}$/.test(data.device_id)||!Array.isArray(data.frames)||data.frames.length>50000||data.frames.some(f=>typeof f!=='string'||!/^[a-f0-9]{128}$/i.test(f)))throw Error('Choose a PhoneKeep reader backup.');
}
async function importOffline(data,report){
  validateOffline(data);let ack=0;
  for(let i=0;i<data.frames.length;i+=10){const r=await post('/api/offline/import',{instance_id:data.instance_id,device_id:data.device_id,frames:data.frames.slice(i,i+10)});ack=Number(r.last_sequence);report(`Saved ${Math.min(i+10,data.frames.length)} of ${data.frames.length} records. Keep this window open.`);}
  report(data.frames.length?'Sync complete. Saved records are now on the website. Add details for any new cards.':'No pending scans.');return ack;
}
class ReaderUSB {
  async open(){
    if(!navigator.serial)throw Error('USB sync needs desktop Chrome or Edge on HTTPS. You can import a reader JSON backup here instead.');
    this.port=await navigator.serial.requestPort();await this.port.open({baudRate:115200});
    await this.port.setSignals({dataTerminalReady:false,requestToSend:false});
    this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();this.task=this.consume();
  }
  async consume(){
    const decoder=new TextDecoder();let buffer='';
    try{while(true){const {value,done}=await this.reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let n;while((n=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,n).trim();buffer=buffer.slice(n+1);if(!line.startsWith('PK:'))continue;try{const r=JSON.parse(line.slice(3));if(this.waiting&&r.type==='reply'&&r.command===this.waiting.command){const pending=this.waiting;this.waiting=null;clearTimeout(pending.timer);r.ok?pending.resolve(r):pending.reject(Error(r.error||'The reader could not complete this step. Records have not been erased.'));}}catch{}}if(buffer.length>16384)buffer='';}}
    catch(e){if(!this.closing)this.fail(e);}finally{this.fail(Error('USB connection closed. Reconnect and retry; duplicate records are ignored.'));this.reader.releaseLock();}
  }
  fail(e){if(this.waiting){clearTimeout(this.waiting.timer);this.waiting.reject(e);this.waiting=null;}}
  async send(command){
    const response=new Promise((resolve,reject)=>{this.waiting={command,resolve,reject,timer:setTimeout(()=>{this.waiting=null;reject(Error('Reader response timed out. Check the USB cable, firmware, and Serial Monitor.'));},5000)};});
    try{await this.writer.write(new TextEncoder().encode(command+'\n'));}catch(e){this.fail(e);}return response;
  }
  async close(){this.closing=true;this.fail(Error('Closed'));if(this.reader){await this.reader.cancel().catch(()=>{});await this.task;}if(this.writer)this.writer.releaseLock();if(this.port)await this.port.close().catch(()=>{});}
}
async function transferUSB(backupOnly,report){
  const usb=new ReaderUSB();
  try{
    await usb.open();report('Reading the device. Keep the USB cable connected.');
    let info;for(let attempt=0;attempt<3;attempt++){try{info=await usb.send('INFO');break;}catch(e){if(attempt===2)throw e;}}
    if(info.format!=='phonekeep-offline-v1')throw Error('Upload the offline firmware before using USB sync.');
    if(info.legacy_pending)throw Error('An unfinished scan from the old firmware must finish over its configured Wi-Fi first. It has been kept on the device.');
    if(!info.storage_ok&&!backupOnly)throw Error('Reader storage needs inspection. Do not erase flash or upload a filesystem image.');
    await usb.send('TIME '+Math.floor(Date.now()/1000));
    const data={format:info.format,instance_id:info.instance_id,device_id:info.device_id,frames:[]};
    const start=backupOnly?1:Number(info.synced_sequence)+1,end=Number(info.last_sequence);
    for(let n=start;n<=end;n++){const row=await usb.send('READ '+n);if(row.sequence!==n)throw Error('Reader sequence mismatch. Retry with the same device.');data.frames.push(row.frame);if(n%10===0)report(`Reading ${n-start+1} of ${end-start+1} records…`);}
    if(backupOnly){validateOffline(data);const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`phonekeep-reader-${info.instance_id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);report('Reader backup downloaded. No records were erased.');}
    else{
      let ack=Number(info.synced_sequence);if(data.frames.length)ack=await importOffline(data,report);
      await usb.send('ACK '+Math.min(ack,end));
      const dashboard=await api('/api/dashboard');
      if(dashboard.students.length>512)throw Error('Records synced, but this reader supports a maximum of 512 cached cards.');
      for(const student of dashboard.students)await usb.send('PROFILE '+JSON.stringify({uid:student.uid,name:student.name,active:!!student.active,state:student.state}));
      await usb.send('MODE '+dashboard.mode);
      report('USB sync complete. Names, status, clock, and scanning mode are ready on the reader. You can unplug it and use wall power.');
    }
  }finally{await usb.close();}
}
