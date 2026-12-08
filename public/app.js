'use strict';
const $ = s => document.querySelector(s);
const app = $('#app'); const modal = $('#modal');
const state = { user: null, csrf: '', view: 'overview', section: '', search: '', status: '', archived: false, page: 1, data: null, historyPage: 1, historyStudent: '', historySeq: 0, settings: null, cardSearch: '', cardPage: 1 };
const modes = { toggle: 'Auto toggle', surrender: 'Surrender only', unsurrender: 'Return only', paused: 'Paused' };
let toastTimer, enrollTimer, refreshBusy = false;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const initials = name => String(name).trim().split(/\s+/).slice(0,2).map(p => p[0]).join('').toUpperCase();
const painted = new WeakMap();
const paint = (el, html) => { if (el && painted.get(el) !== html) { el.innerHTML = html; painted.set(el, html); } };
const fmtTime = value => value ? new Date(value).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}) : 'Time not set';
const fmtDate = value => value ? new Date(value).toLocaleDateString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric'}) : '—';
const icons = {
 phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4m-5-8 2 2 4-4"/>',
 dashboard:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
 users:'<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5v2"/>',
 history:'<path d="M3 10a9 9 0 1 1 1 7M3 4v6h6m3-4v6l4 2"/>',
 settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="3" fill="currentColor" stroke="none"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 return:'<path d="M9 10H4V5m0 5a8 8 0 1 1 0 8"/>',
 reader:'<rect x="3" y="5" width="12" height="15" rx="2"/><path d="M6 9h6m-6 4h3m9-7a7 7 0 0 1 0 10m2-13a11 11 0 0 1 0 16"/>',
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
 download:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
 edit:'<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-4L4 15v5Z"/>',
 eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 logout:'<path d="M9 4H4v16h5m7-12 4 4-4 4m-7-4h11"/>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',
 box:'<path d="m3 7 9-4 9 4-9 4-9-4Zm0 0v10l9 4 9-4V7M12 11v10"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.phone}</svg>`;
const brand = () => `<div class="brand"><img class="school-logo" src="/seal.png" alt="Calamba Institute school seal" width="52" height="52"><span>PhoneKeep<small>CALAMBA INSTITUTE</small></span></div>`;
const badge = (value, active = true) => !active ? '<span class="badge neutral">Archived</span>' : `<span class="badge ${value === 'surrender' ? 'green' : ''}">${icon(value === 'surrender' ? 'check' : 'return')}${value === 'surrender' ? 'Already surrendered' : 'Unsurrender'}</span>`;
function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').hidden = false; toastTimer = setTimeout(() => $('#toast').hidden = true, 4500); }
async function api(path, options = {}) {
  let response;try{response = await fetch(path, { ...options, signal: options.signal || AbortSignal.timeout(20000), headers: { ...(options.body ? {'Content-Type':'application/json','X-CSRF-Token':state.csrf} : {}), ...(options.method === 'DELETE' ? {'X-CSRF-Token':state.csrf} : {}), ...options.headers } });}catch(error){throw Error(options.body?'Connection interrupted. Keep this form open and retry; the save may already have reached the server.':'Connection interrupted. Your saved records are unchanged. Retry when the connection returns.');}
  const result = await response.json().catch(() => { throw Error('The server returned an invalid response. Please retry.'); });
  if (!response.ok) {
    if (response.status === 401 && !['/api/login','/api/setup'].includes(path) && state.user) { state.user = null; closeModal(); renderAuth(false); }
    throw new Error(result.error || 'Request failed.');
  }
  return result;
}
const post = (path, data = {}) => api(path, { method: 'POST', body: JSON.stringify(data) });
function formError(form,error){const field=form?.querySelector('.form-error');if(field)field.textContent=error.message||String(error);else toast(error.message||String(error));}
const authSections = ['Altocumulos','Cirrus','Stratus','Nimbus','Currency'];
function renderAuth(setup) {
  document.body.classList.remove('pk-dash');
  const grille = '<i></i>'.repeat(9);
  const motto = '<span>Calamba Institute</span><em>2026</em><b>—</b>';
  app.innerHTML = `<div class="pk-auth" id="pk-auth"><div class="pk-dots" aria-hidden="true"></div>
<header class="pk-top">${brand()}<div class="pk-top-right"><span>Teacher access · Philippine time</span><time id="pk-clock"></time></div></header>
<section class="pk-story"><p class="pk-kicker"><span class="pk-live"></span>A little less screen time.</p><h1 class="pk-title"><span class="pk-line"><span>Admin <em>Access</em></span></span></h1><p class="pk-lede">Keep the classroom focused, and every handover accounted for.</p><ol class="pk-features"><li><b>01</b>${icon('reader')}<span>One tap to surrender or return</span></li><li><b>02</b>${icon('history')}<span>A clear record of every handover</span></li><li><b>03</b>${icon('lock')}<span>Private access for the teacher</span></li></ol><p class="pk-sections"><span>Grade 12</span>${authSections.map(name=>`<i>${name}</i>`).join('')}<span class="pk-soon">Grade 11 · Coming soon</span></p></section>
<section class="pk-console-wrap"><form class="pk-console" id="auth-form"><div class="pk-console-top"><span class="pk-engrave">PhoneKeep</span><span class="pk-grille" aria-hidden="true">${grille}</span></div><div class="pk-lcd"><canvas id="pk-lcd" aria-hidden="true"></canvas></div><div class="pk-leds" aria-hidden="true"><span class="pk-led pk-led-green" id="pk-green"></span><span class="pk-led pk-led-red" id="pk-red"></span><span class="pk-engrave">${setup ? 'Setup' : 'Teacher'}</span></div><div class="pk-form-body"><div class="eyebrow">${setup ? 'FIRST-TIME SETUP' : 'TEACHER ACCESS'}</div><h2>${setup ? 'Welcome to PhoneKeep' : 'Welcome back'}</h2><p>${setup ? 'Enter your private setup key and create the teacher account.' : 'Sign in to manage phone surrender and return records.'}</p>${setup ? '<label class="field">Setup key<input name="setup_token" type="password" autocomplete="off" minlength="32" maxlength="200" placeholder="SETUP_TOKEN from Vercel" required></label><label class="field">Teacher name<input name="name" autocomplete="name" maxlength="80" placeholder="Your full name" required></label>' : ''}<label class="field">Username<input name="username" autocomplete="username" pattern="[a-zA-Z0-9_.\\-]{3,40}" minlength="3" maxlength="40" placeholder="Your teacher username" required></label><label class="field">Password<input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="10"' : ''} maxlength="128" placeholder="${setup ? 'At least 10 characters' : 'Enter your password'}" required></label>${setup ? '<label class="field">Confirm password<input name="confirm" type="password" autocomplete="new-password" minlength="10" maxlength="128" placeholder="Re-enter your password" required></label>' : ''}<div class="form-error" role="alert"></div><button class="btn primary pk-submit" type="submit"><span>${setup ? 'Create teacher account' : 'Sign in'}</span><span aria-hidden="true">→</span></button></div></form></section>
<div class="pk-marquee" aria-hidden="true"><div class="pk-track">${motto.repeat(10)}</div></div></div>`;
  const scene = window.PKScene ? window.PKScene.mount({ setup }) : null;
  $('#auth-form').addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; const values = Object.fromEntries(new FormData(form)); const button = form.querySelector('button[type="submit"]');
    try { if (setup && values.password !== values.confirm) throw Error('Passwords do not match.'); button.disabled = true; scene?.checking(); await post(setup ? '/api/setup' : '/api/login', values); scene?.granted(); await boot(); }
    catch (error) { formError(form, error); scene?.failed(); button.disabled = false; }
  });
}
function renderShell() {
  window.scrollTo(0, 0);
  document.body.classList.add('pk-dash');
  app.innerHTML =`<div class="pk-dash-bg" aria-hidden="true"></div><div class="pk-dots pk-dash-dots" aria-hidden="true"></div><aside class="sidebar">${brand()}<nav class="nav-group" aria-label="Main navigation">${[['overview','dashboard','Overview'],['students','users','Students'],['cards','reader','New cards'],['history','history','History'],['settings','settings','Settings']].map(([view,symbol,label])=>`<button class="nav-btn" data-view="${view}">${icon(symbol)}${label}${view==='cards'?'<span class="nav-count" id="nav-card-count" hidden></span>':''}</button>`).join('')}</nav><div class="nav-label">GRADE 12 SECTIONS</div><nav class="nav-group section-nav" aria-label="Sections">${state.data.sections.map(name=>`<button class="nav-btn section-btn" data-section="${name}">${name}</button>`).join('')}</nav><div class="coming">Grade 11 <span class="soon">Coming soon</span></div><div class="side-bottom"><div class="local-note">${icon('lock')}<span><strong>Teacher access only</strong><br>Records saved in Supabase</span></div></div></aside><div class="main"><header class="topbar"><div class="breadcrumb">Workspace &nbsp; / &nbsp; <b id="crumb">Overview</b></div><div class="top-right"><div class="time-text" id="header-time"></div><div class="profile"><div class="avatar">${esc(initials(state.user.name))}</div><div>${esc(state.user.name)}<small>Teacher</small></div></div><button class="icon-btn" data-action="logout" aria-label="Sign out" title="Sign out">${icon('logout')}</button></div></header><main class="content" id="content"></main></div>`;
  renderView(); updateClock(); window.PKScene?.dashboard?.();
}
function updateClock() { if ($('#header-time')) $('#header-time').innerHTML = `${esc(fmtDate(new Date()))}<br>${esc(fmtTime(new Date()))} PHT`; }
function updateNav() {
  document.querySelectorAll('[data-view]').forEach(e=>{e.classList.toggle('active',e.dataset.view === state.view);if(e.dataset.view===state.view)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current');});
  document.querySelectorAll('[data-section]').forEach(e=>e.classList.toggle('active',e.dataset.section===state.section));
  $('#crumb').textContent = state.view === 'cards' ? 'New cards' : state.view.charAt(0).toUpperCase() + state.view.slice(1);
}
function renderView() {
  updateNav(); state.historySeq++;
  if (['overview','students'].includes(state.view)) renderStudentsView();
  if (state.view === 'cards') renderNewCards();
  if (state.view === 'history') renderHistoryView();
  if (state.view === 'settings') renderSettings();
}
function statsHTML() {
  const students = state.data.students.filter(s=>s.active); const inCount = students.filter(s=>s.state==='surrender').length;
  const returns = state.data.today_events.find(e=>e.state==='unsurrender')?.n || 0;
  return [[students.length,'Registered students','Across 5 Grade 12 sections','users',''],[inCount,'Phones in custody','Currently with the teacher','box','green'],[students.length-inCount,'Unsurrender','No phone currently held','return','orange'],[returns,'Returns today','Recorded phone returns','history','']].map(([n,title,note,symbol,color])=>`<div class="stat"><div class="stat-top"><span>${title}</span><div class="stat-icon ${color}">${icon(symbol)}</div></div><div class="stat-number">${n}</div><small>${note}</small></div>`).join('');
}
function readerHTML() {
  const connected=state.data.devices.filter(d=>d.online);const pending=connected.reduce((n,d)=>n+(Number(d.sync?.pending)||0),0);
  const title=connected.length?(pending?`Auto sync · ${pending} scans pending`:'Auto sync connected'):'No live Wi-Fi sync';
  const detail=connected.length?(pending?'The reader is uploading saved scans. Counts update automatically after each confirmed upload.':'Saved scans upload automatically. No manual sync button is needed.'):'Counts show the last confirmed upload. The reader keeps scans locally and retries when Wi-Fi returns.';
  return `<div class="left"><div class="reader-symbol">${icon('reader')}</div><div><strong><span class="dot ${connected.length?'live':''}"></span>${esc(title)}</strong><small>${esc(detail)}</small></div></div><span class="mode-chip">${modes[state.data.mode]}</span>`;
}
function cardsHTML() {
  return state.data.sections.map(name=>{
    const students=state.data.students.filter(s=>s.active&&s.section===name);const held=students.filter(s=>s.state==='surrender').length;
    return `<button class="section-card ${state.section===name?'active':''}" data-section="${name}" aria-label="View ${name} section"><span class="section-letter">${name.slice(0,2).toUpperCase()}</span><strong>${name}</strong><small>${students.length} student${students.length===1?'':'s'}</small><div class="count"><span>${held} surrendered</span><span>${students.length ? Math.round(held/students.length*100) : 0}%</span></div><progress value="${held}" max="${students.length||1}" aria-label="${name} surrender count"></progress></button>`;
  }).join('');
}
function sectionOptions(allLabel='All sections') {return `<option value="">${allLabel}</option>`+state.data.sections.map(s=>`<option ${s===state.section?'selected':''}>${s}</option>`).join('');}
function renderStudentsView() {
  const overview = state.view==='overview';
  $('#content').innerHTML=`<div class="page-head"><div><h1>${overview?'Classroom <em>overview</em>':(state.section?`<em>${state.section}</em>`:'Student <em>directory</em>')}</h1><p>${overview?'Every phone, every handover. All in one place.':'Register students and link each one to an RFID card.'}</p></div><button class="btn primary" data-action="add">${icon('plus')}Add student</button></div><div id="connection-warning" class="warning error" hidden>Connection lost. Displayed records may be outdated. Check the server.</div>${overview?'<div class="stats" id="stats"></div>':''}${overview?'<div class="section-head"><div><h2>Your sections</h2><p>Grade 12 · Select a section to view its students</p></div><button class="btn subtle" data-action="all-sections">View all</button></div><div class="section-cards" id="section-cards"></div>':''}<section class="panel"><div class="panel-heading"><h2>${overview?'Student status':'Students'}<span class="count-pill" id="student-count"></span></h2><span class="small muted">${overview?'Synchronized records':'Grade 12'}</span></div><div class="filters"><label class="search">${icon('search')}<input id="student-search" placeholder="Search name, ID or RFID…" aria-label="Search students" value="${esc(state.search)}"></label><select id="student-section" aria-label="Filter section">${sectionOptions()}</select><select id="student-status" aria-label="Filter status"><option value="">All statuses</option><option value="surrender" ${state.status==='surrender'?'selected':''}>Already surrendered</option><option value="unsurrender" ${state.status==='unsurrender'?'selected':''}>Unsurrender</option></select>${!overview?`<label class="inline-check"><input id="show-archived" type="checkbox" ${state.archived?'checked':''}>Archived</label>`:''}</div><div class="table-wrap"><table><thead><tr><th>STUDENT</th><th>SECTION</th><th>PHONE STATUS</th><th>LAST ACTIVITY</th><th>SLOT</th><th>ACTIONS</th></tr></thead><tbody id="student-rows"></tbody></table></div><div class="table-foot"><span id="student-foot"></span><div class="button-row"><button class="btn compact" id="student-prev" data-action="student-prev">Previous</button><button class="btn compact" id="student-next" data-action="student-next">Next</button></div></div></section>${overview?'<section class="panel"><div class="panel-heading"><h2>Recent activity</h2><button class="btn subtle" data-view="history">View history</button></div><div class="recent-list" id="recent"></div></section>':''}`;
  $('#student-search').addEventListener('input',e=>{state.search=e.target.value;state.page=1;updateStudents();});
  $('#student-section').addEventListener('change',e=>{state.section=e.target.value;state.page=1;updateNav();refreshVisible();});
  $('#student-status').addEventListener('change',e=>{state.status=e.target.value;state.page=1;updateStudents();});
  $('#show-archived')?.addEventListener('change',e=>{state.archived=e.target.checked;state.page=1;updateStudents();});
  refreshVisible(); if(overview)window.PKScene?.countUp?.($('#stats'));
}
function updateStudents() {
  if (!$('#student-rows')) return;
  const query=state.search.toLowerCase();
  const students=state.data.students.filter(s=>(state.archived&&state.view==='students'?true:!!s.active)&&(!state.section||s.section===state.section)&&(!state.status||s.state===state.status)&&(!query||[s.name,s.student_no,s.uid].some(v=>v.toLowerCase().includes(query))));
  const pages=Math.max(1,Math.ceil(students.length/50));state.page=Math.min(state.page,pages);const rows=students.slice((state.page-1)*50,state.page*50);
  $('#student-count').textContent=students.length;$('#student-foot').textContent=`${students.length} student${students.length===1?'':'s'} · Page ${state.page} of ${pages}`;
  $('#student-prev').disabled=state.page===1;$('#student-next').disabled=state.page===pages;
  paint($('#student-rows'),rows.length?rows.map(s=>`<tr><td><div class="name-cell"><div class="avatar">${esc(initials(s.name))}</div><div><div class="name">${esc(s.name)}</div><div class="sub">${esc(s.student_no)}</div></div></div></td><td>12 · ${esc(s.section)}</td><td>${badge(s.state,s.active)}<div class="sub">${(s.last_event_at||s.last_event_id)?(s.state==='surrender'?'With teacher':'Returned to student'):'No surrender recorded yet'}</div></td><td>${fmtTime(s.last_event_at)}<div class="sub">${(s.last_event_at||s.last_event_id)?fmtDate(s.last_event_at):'Awaiting first tap'}</div></td><td>${esc(s.slot)||'—'}</td><td><button class="row-action" data-action="details" data-id="${s.id}" title="View ${esc(s.name)} history" aria-label="View ${esc(s.name)} history">${icon('eye')}</button><button class="row-action" data-action="edit" data-id="${s.id}" title="Edit ${esc(s.name)}" aria-label="Edit ${esc(s.name)}">${icon('edit')}</button></td></tr>`).join(''):`<tr><td colspan="6"><div class="empty">${icon('users')}<h3>${state.data.students.length?'No matching students':'Your classroom starts here'}</h3><p>${state.data.students.length?'Try another name, section, or status filter.':'Tap a new card on the reader. It appears under New cards automatically; add the student details there.'}</p>${state.data.students.length?'':'<button class="btn primary" data-action="add">Add first student</button>'}</div></td></tr>`);
}
function recentHTML() {
  return state.data.recent.length ? state.data.recent.map(e=>`<div class="recent-item"><div class="stat-icon ${e.state==='surrender'?'green':'orange'}">${icon(e.state==='surrender'?'check':'return')}</div><div class="grow"><strong>${esc(e.name)}</strong> ${e.state==='surrender'?'surrendered a phone':'received their phone'}<small>Grade 12 · ${esc(e.section)} · ${esc(e.source)}${e.slot?' · Slot '+esc(e.slot):''}</small></div><time>${fmtTime(e.happened_at)}<small>${fmtDate(e.happened_at)}</small></time></div>`).join('') : `<div class="empty">${icon('history')}<h3>No activity yet</h3><p>Successful RFID taps and teacher corrections will appear here.</p></div>`;
}
function renderNewCards() {
  $('#content').innerHTML=`<div class="page-head"><div><h1>New <em>cards</em></h1><p>New card UIDs appear after Wi-Fi or USB sync. Add the student's details once.</p></div></div><div id="connection-warning" class="warning error" hidden>Connection lost. Displayed records may be outdated.</div><div class="info">Offline firmware saves Surrender on the first tap. Add the student's details to link their saved handovers, then sync again to send their name to the LCD.</div><section class="panel"><div class="panel-heading"><h2>Awaiting student details <span id="new-card-count" class="count-pill"></span></h2></div><div class="filters"><label class="search">${icon('search')}<input id="card-search" aria-label="Search new cards" placeholder="Search card UID or reader…" value="${esc(state.cardSearch)}"></label></div><div class="table-wrap"><table><thead><tr><th>CARD UID</th><th>FIRST RECEIVED</th><th>LAST RECEIVED</th><th>READER</th><th>TAPS</th><th>ACTION</th></tr></thead><tbody id="new-card-rows"></tbody></table></div><div class="table-foot"><span id="new-card-page"></span><div class="button-row"><button id="card-prev" class="btn compact">Previous</button><button id="card-next" class="btn compact">Next</button></div></div></section>`;
  $('#card-search').addEventListener('input',e=>{state.cardSearch=e.target.value;state.cardPage=1;updateNewCards();});
  $('#card-prev').addEventListener('click',()=>{state.cardPage--;updateNewCards();});
  $('#card-next').addEventListener('click',()=>{state.cardPage++;updateNewCards();});
  refreshVisible();
}
function updateNewCards() {
  const cards=state.data.pending_cards||[];
  const navCount=$('#nav-card-count');if(navCount){navCount.textContent=cards.length;navCount.hidden=!cards.length;}
  if(!$('#new-card-rows'))return;
  const q=state.cardSearch.trim().toLowerCase();const filtered=cards.filter(c=>(c.uid+' '+c.device_id).toLowerCase().includes(q));
  const pages=Math.max(1,Math.ceil(filtered.length/50));state.cardPage=Math.max(1,Math.min(state.cardPage,pages));
  $('#new-card-rows').closest('table').classList.toggle('empty-table',filtered.length===0);
  $('#new-card-count').textContent=cards.length;$('#new-card-page').textContent=`${filtered.length} cards · Page ${state.cardPage} of ${pages}`;
  $('#card-prev').disabled=state.cardPage===1;$('#card-next').disabled=state.cardPage===pages;
  paint($('#new-card-rows'),filtered.slice((state.cardPage-1)*50,state.cardPage*50).map(c=>`<tr><td><strong>${esc(c.uid)}</strong></td><td>${fmtTime(c.first_seen)}<div class="sub">${fmtDate(c.first_seen)}</div></td><td>${fmtTime(c.last_seen)}<div class="sub">${fmtDate(c.last_seen)}</div></td><td>${esc(c.device_id)}</td><td>${Number(c.scan_count)}</td><td><button class="btn compact primary" data-action="complete-card" data-uid="${esc(c.uid)}">Add details</button></td></tr>`).join('')||'<tr><td colspan="6"><div class="empty"><h3>No new cards</h3><p>New cards appear after Wi-Fi or USB sync. Saved taps are linked to history when you add the student details.</p></div></td></tr>');
}
function refreshVisible() {
  updateNewCards();
  if($('#stats'))paint($('#stats'),statsHTML());if($('#reader-status'))paint($('#reader-status'),readerHTML());if($('#section-cards'))paint($('#section-cards'),cardsHTML());if($('#recent'))paint($('#recent'),recentHTML());updateStudents();
}
function historyParams() {
  const q = new URLSearchParams({page:String(state.historyPage)});
  for(const key of ['q','section','state','from','to']){const el=$(`#history-${key}`);if(el?.value)q.set(key,el.value);}
  if(state.historyStudent)q.set('student_id',state.historyStudent);return q;
}
function renderHistoryView() {
  $('#content').innerHTML=`<div class="page-head"><div><h1>Handover <em>history</em></h1><p>Trace when each phone was surrendered and returned.</p></div><a class="btn" id="history-export" href="/api/history.csv">${icon('download')}Export CSV</a></div>${state.historyStudent?'<div class="info">Showing one student’s complete record. <button class="btn subtle" data-action="clear-history-student">Show all students</button></div>':''}<section class="panel"><div class="panel-heading"><h2>Activity log</h2><span class="small muted">Permanent records</span></div><form class="filters" id="history-filters"><label class="search">${icon('search')}<input id="history-q" placeholder="Search name, ID or RFID…" aria-label="Search history"></label><select id="history-section" aria-label="History section">${sectionOptions()}</select><select id="history-state" aria-label="History status"><option value="">All actions</option><option value="surrender">Surrender</option><option value="unsurrender">Unsurrender / return</option></select><label class="filter-label">From<input type="date" id="history-from"></label><label class="filter-label">To<input type="date" id="history-to"></label><button class="btn primary" type="submit">Filter</button><button class="btn" type="button" data-action="reset-history">Reset</button></form><div class="table-wrap"><table><thead><tr><th>DATE & TIME (PHT)</th><th>STUDENT</th><th>SECTION</th><th>ACTION</th><th>PHONE / SLOT</th><th>RECORDED BY</th></tr></thead><tbody id="history-rows"><tr><td colspan="6">Loading history…</td></tr></tbody></table></div><div class="table-foot"><span id="history-foot"></span><div class="button-row"><button class="btn compact" id="history-prev" data-action="history-prev">Previous</button><button class="btn compact" id="history-next" data-action="history-next">Next</button></div></div></section><div class="info">History keeps the student details as they were at each handover. Teacher corrections are added as new entries, with a required reason. “Unsurrender” means the phone was returned.</div>`;
  $('#history-filters').addEventListener('submit',e=>{e.preventDefault();state.historyPage=1;loadHistory().catch(e=>toast(e.message));});
  loadHistory().catch(e=>toast(e.message));
}
async function loadHistory() {
  const seq=++state.historySeq;const q=historyParams();const result=await api('/api/history?'+q);
  if(seq!==state.historySeq||!$('#history-rows'))return;
  $('#history-export').href='/api/history.csv?'+q;
  paint($('#history-rows'),result.rows.length?result.rows.map(e=>`<tr><td><div class="name">${fmtTime(e.happened_at)}</div><div class="sub">${e.happened_at?fmtDate(e.happened_at):'Offline · clock unavailable'} · #${e.id}</div>${e.received_at?`<div class="sub">Synced ${fmtDate(e.received_at)} ${fmtTime(e.received_at)}</div>`:''}</td><td><div class="name">${esc(e.name)}</div><div class="sub">${esc(e.student_no)} · ${esc(e.uid)}</div></td><td>12 · ${esc(e.section)}</td><td>${badge(e.state)}</td><td>${esc(e.slot)||'—'}<div class="sub" title="${esc(e.phone)}">${esc(e.phone)||'No phone description'}</div></td><td>${esc(e.source)}<div class="sub">${esc(e.actor)}</div>${e.note?`<div class="sub" title="${esc(e.note)}">Reason: ${esc(e.note)}</div>`:''}</td></tr>`).join(''):'<tr><td colspan="6"><div class="empty">'+icon('history')+'<h3>No handovers found</h3><p>Try another filter, or record a student’s first RFID tap.</p></div></td></tr>');
  $('#history-foot').textContent=`${result.total} records · Page ${result.page} of ${result.pages}`;$('#history-prev').disabled=result.page<=1;$('#history-next').disabled=result.page>=result.pages;
}
async function renderSettings() {
  $('#content').innerHTML='<div class="loading">Loading settings…</div>';
  try {
    const data=await api('/api/settings');if(state.view!=='settings')return;state.settings=data;
    $('#content').innerHTML=`<div class="page-head"><div><h1>Settings <em>&amp; reader</em></h1><p>Automatic Wi-Fi sync, reader configuration, and classroom access.</p></div></div><div class="status-strip" id="reader-status"></div><div class="settings-grid"><div class="stack"><section class="settings-card"><h2>RFID scanning mode</h2><p>Auto toggle records a surrender on the first tap and a return on the next tap.</p><form id="mode-form"><label class="field">Current mode<select name="mode">${Object.entries(modes).map(([v,l])=>`<option value="${v}" ${v===data.mode?'selected':''}>${l}</option>`).join('')}</select><small>The reader uses its last downloaded mode while offline. After changing mode, wait for Wi-Fi sync or use USB sync before relying on the new restriction. Duplicate taps within ${data.cooldown_seconds} seconds are ignored.</small></label><div class="form-error" role="alert"></div><button class="btn primary">Save mode</button></form></section><section class="settings-card"><h2>ESP32 connection</h2><p>Scanning works without Wi-Fi. Optional 2.4 GHz Wi-Fi uploads saved taps automatically when internet returns. Use Sync via USB if Wi-Fi is unavailable.</p><label class="field">Server address for the ESP32<select id="server-address">${data.addresses.length?data.addresses.map(a=>`<option>${esc(a)}</option>`).join(''):'<option value="https://your-project.vercel.app">https://your-project.vercel.app</option>'}</select><small>Use your production HTTPS website address, without a trailing slash.</small></label><label class="field">Reader Wi-Fi name<input id="wifi-name" autocomplete="off" maxlength="32" placeholder="Your 2.4 GHz Wi-Fi name"></label><label class="field">Reader Wi-Fi password<input id="wifi-password" type="password" autocomplete="new-password" maxlength="63" placeholder="Wi-Fi password"></label><label class="field">Device API key<div class="uid-row"><input id="device-key" type="password" readonly value="${esc(data.device_key)}" aria-label="Device API key"><button type="button" class="btn compact" data-action="show-key">Show</button></div><small>For your ESP32 only. Do not share this key with students.</small></label><button class="btn" data-action="download-config">${icon('download')}Download config.h</button><div class="info">Copy this configured config.h and trust.h beside PhoneKeep.ino, then upload the sketch. Wi-Fi details stay in your browser and downloaded file; they are not sent to the server. Wiring and installation are in README.md.</div></section></div><div class="stack"><section class="settings-card"><h2>Backup & records</h2><p>Download student details and the complete handover history for safekeeping.</p><div class="button-row"><a class="btn" href="/api/backup">${icon('download')}Export records (JSON)</a><a class="btn" href="/api/history.csv">Export all history</a></div><p class="small">JSON includes students, history, and audit records. It excludes passwords and device keys. Keep a full Supabase database backup separately; see DEPLOY-GUIDE.md.</p></section><section class="settings-card"><h2>Change password</h2><form id="password-form"><label class="field">Current password<input type="password" name="current" autocomplete="current-password" maxlength="128" required></label><label class="field">New password<input type="password" name="password" autocomplete="new-password" minlength="10" maxlength="128" required></label><label class="field">Confirm new password<input type="password" name="confirm" autocomplete="new-password" minlength="10" maxlength="128" required></label><div class="form-error" role="alert"></div><button class="btn">Update password</button></form></section><div class="info">Teacher website: online · teacher sign-in required. Student access is through RFID cards. Grade 11: Coming soon.<br><br>A recorded tap confirms a card was scanned. The teacher should still check that the actual phone was handed over or returned.</div></div></div>`;
    paint($('#reader-status'),readerHTML());
    mountOfflineTools();
    $('#mode-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;try{await post('/api/settings/mode',Object.fromEntries(new FormData(form)));toast('Scanner mode updated.');await refresh();}catch(err){formError(form,err);}});
    $('#password-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;const b=Object.fromEntries(new FormData(form));try{if(b.password!==b.confirm)throw Error('Passwords do not match.');await post('/api/settings/password',b);state.csrf=(await api('/api/session')).csrf;form.reset();toast('Password updated. Other sessions have been signed out.');}catch(err){formError(form,err);}});
  }catch(error){if(state.view==='settings')$('#content').innerHTML=`<div class="warning error">${esc(error.message)}</div>`;}
}
function openModal(html) {modal.innerHTML=html;modal.showModal();}
function closeModal() {if(modal.open)modal.close();}
modal.addEventListener('close',()=>{if(enrollTimer){clearInterval(enrollTimer);enrollTimer=null;}if(state.user)api('/api/enrollment',{method:'DELETE'}).catch(()=>{});});
const modalHead=(title,description)=>`<div class="modal-head"><h2 id="modal-title">${title}</h2><button class="icon-btn" data-action="close" aria-label="Close dialog">${icon('close')}</button></div><p class="modal-description">${description}</p>`;
function studentModal(id, uid = '') {
  const st=state.data.students.find(s=>s.id===Number(id))||{uid};
  openModal(`${modalHead(st.id?'Edit student':'Add a student','Link one RFID card to a student. Registered cards can then record handovers.')}<form id="student-form"><label class="field">Full name<input name="name" value="${esc(st.name)}" maxlength="100" autocomplete="off" required placeholder="Student’s full name"></label><div class="form-grid"><label class="field">Student ID / LRN<input name="student_no" value="${esc(st.student_no)}" maxlength="40" autocomplete="off" required placeholder="Unique student ID"></label><label class="field">Grade 12 section<select name="section">${state.data.sections.map(s=>`<option ${s===(st.section||state.section)?'selected':''}>${s}</option>`).join('')}</select></label></div><label class="field">RFID card UID<div class="uid-row"><input name="uid" id="student-uid" value="${esc(st.uid)}" maxlength="40" autocomplete="off" placeholder="e.g. A1B2C3D4" required></div><small id="capture-note">Tap the card on the reader, sync it, then choose New cards → Add details. You can also enter its UID here.</small></label><div class="form-grid"><label class="field">Storage slot<input name="slot" value="${esc(st.slot)}" maxlength="40" placeholder="e.g. Box A / Slot 12"></label><label class="field">Phone description<input name="phone" value="${esc(st.phone)}" maxlength="160" placeholder="e.g. Black phone, blue case"></label></div><div class="info">Grade 11: Coming soon. New offline cards already have saved handovers. Adding details links those records to the student; it does not reset their status.</div><div class="form-error" role="alert"></div><div class="modal-actions"><button type="button" class="btn" data-action="close">Cancel</button><button class="btn primary" type="submit">${st.id?'Save changes':'Add student'}</button></div></form>`);
  let registrationId=crypto.randomUUID(),lastPayload='';
  $('#student-form').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget;const button=form.querySelector('[type=submit]');button.disabled=true;
    try {const fields=Object.fromEntries(new FormData(form));const payload=JSON.stringify(fields);if(lastPayload&&lastPayload!==payload)registrationId=crypto.randomUUID();lastPayload=payload;if(!st.id)fields.registration_id=registrationId;
      const saved=await api(st.id?`/api/students/${st.id}`:'/api/students',{method:st.id?'PUT':'POST',body:JSON.stringify(fields)});
      if(saved.student){const index=state.data.students.findIndex(s=>s.id===saved.student.id);if(index>=0)state.data.students[index]=saved.student;else state.data.students.push(saved.student);state.data.pending_cards=(state.data.pending_cards||[]).filter(c=>c.uid!==saved.student.uid);}
      closeModal();refreshVisible();toast(st.id?'Student updated. Earlier history is preserved.':'Student registered. Saved offline handovers are linked.');refresh();} 
    catch(error){formError(form,error);button.disabled=false;}
  });
}
async function captureCard() {
  await post('/api/enrollment');$('#capture-note').textContent='Registration mode is on for 60 seconds. Tap one card now; this will not change phone status.';
  if(enrollTimer)clearInterval(enrollTimer);
  enrollTimer=setInterval(async()=>{try{const result=await api('/api/enrollment');if(!$('#student-uid'))return;
    if(result.uid){$('#student-uid').value=result.uid;$('#capture-note').textContent='Card captured. Save this student, then remove and tap the card again to surrender.';clearInterval(enrollTimer);enrollTimer=null;}
    else if(!result.active){$('#capture-note').textContent='Scan window expired. Click Scan card to try again.';clearInterval(enrollTimer);enrollTimer=null;}
  }catch(error){clearInterval(enrollTimer);enrollTimer=null;toast(error.message);}},1000);
}
async function detailsModal(id) {
  const st=state.data.students.find(s=>s.id===Number(id));if(!st)return;
  const result=await api(`/api/history?student_id=${st.id}`);
  openModal(`${modalHead(esc(st.name),`Grade 12 · ${esc(st.section)} · ${esc(st.student_no)}`)}${badge(st.state,st.active)}<dl class="details"><div><dt>RFID UID</dt><dd>${esc(st.uid)}</dd></div><div><dt>Storage slot</dt><dd>${esc(st.slot)||'Not assigned'}</dd></div><div><dt>Phone description</dt><dd>${esc(st.phone)||'Not provided'}</dd></div><div><dt>Last handover</dt><dd>${fmtDate(st.last_event_at)}<br>${fmtTime(st.last_event_at)}</dd></div></dl><div class="section-head"><h3>Latest handovers</h3><button class="btn subtle" data-action="student-history" data-id="${st.id}">View all ${result.total}</button></div>${result.rows.slice(0,5).map(e=>`<div class="recent-item"><div class="grow">${badge(e.state)}<small>${fmtDate(e.happened_at)} · ${fmtTime(e.happened_at)}</small><small>${esc(e.source)} · ${esc(e.actor)}</small>${e.note?`<small>Reason: ${esc(e.note)}</small>`:''}</div></div>`).join('')||'<p class="muted small">No handovers recorded yet.</p>'}<div class="modal-actions">${st.active?`<button class="btn" data-action="correct" data-id="${st.id}">Correct status</button>`:''}<button class="btn ${st.active?'danger':''}" data-action="archive" data-id="${st.id}">${st.active?'Archive student':'Restore student'}</button><button class="btn primary" data-action="edit" data-id="${st.id}">Edit</button></div>`);
}
function correctionModal(id) {
  const st=state.data.students.find(s=>s.id===Number(id));if(!st)return;const next=st.state==='surrender'?'unsurrender':'surrender';
  modal.innerHTML=`${modalHead('Correct phone status',esc(st.name)+' · '+esc(st.section))}<form id="correction-form"><div class="info">Set this student to <strong>${next==='surrender'?'Already surrendered':'Unsurrender / returned'}</strong>. This adds a new teacher correction to the permanent history.</div><label class="field">Reason for correction<textarea name="reason" maxlength="300" placeholder="Explain what happened and confirm the physical phone handover." required></textarea></label><div class="form-error" role="alert"></div><div class="modal-actions"><button type="button" class="btn" data-action="close">Cancel</button><button class="btn primary">Save correction</button></div></form>`;
  $('#correction-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;try{await post(`/api/students/${id}/state`,{state:next,reason:new FormData(form).get('reason')});closeModal();await refresh();toast('Correction recorded in history.');}catch(err){formError(form,err);}});
}
function downloadConfig() {
  const server=$('#server-address').value;const ssid=$('#wifi-name').value;const password=$('#wifi-password').value;if(!ssid.trim()){toast('Enter the reader Wi-Fi name so automatic sync is enabled.');return;}const content=`#pragma once\n#define WIFI_SSID ${JSON.stringify(ssid)}\n#define WIFI_PASSWORD ${JSON.stringify(password)}\n#define SERVER_URL ${JSON.stringify(server)}\n#define DEVICE_API_KEY ${JSON.stringify(state.settings.device_key)}\n#define DEVICE_ID "classroom-reader-1"\n#define LCD_COLS 20\n#define LCD_ROWS 4\n#define BUZZER_ACTIVE_HIGH 1\n`;
  const url=URL.createObjectURL(new Blob([content],{type:'text/plain'}));const a=document.createElement('a');a.href=url;a.download='config.h';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('click',async e=>{
  const target=e.target.closest('button[data-action],button[data-view],button[data-section]');if(!target)return;
  try {
    if(target.dataset.view){state.view=target.dataset.view;if(state.view==='history'){state.historyStudent='';state.historyPage=1;}renderView();return;}
    if(target.dataset.section){state.section=target.dataset.section;state.page=1;if(!['overview','students'].includes(state.view))state.view='students';renderView();return;}
    const id=target.dataset.id;const action=target.dataset.action;
    if(action==='logout'){await post('/api/logout');state.user=null;state.csrf='';closeModal();renderAuth(false);}
    if(action==='add')studentModal();
    if(action==='complete-card')studentModal(undefined,target.dataset.uid);
    if(action==='edit'){if(modal.open)modal.close();studentModal(id);}
    if(action==='details')await detailsModal(id);
    if(action==='close')closeModal();
    if(action==='capture')await captureCard();
    if(action==='correct')correctionModal(id);
    if(action==='archive'){const st=state.data.students.find(s=>s.id===Number(id));await post(`/api/students/${id}/archive`,{active:!st.active});closeModal();await refresh();toast(st.active?'Student archived. History is preserved.':'Student restored.');}
    if(action==='student-history'){closeModal();state.historyStudent=id;state.section='';state.view='history';state.historyPage=1;renderView();}
    if(action==='clear-history-student'){state.historyStudent='';state.historyPage=1;loadHistory().catch(e=>toast(e.message));renderHistoryView();}
    if(action==='all-sections'){state.section='';state.page=1;renderView();}
    if(action==='student-prev'){state.page--;updateStudents();}
    if(action==='student-next'){state.page++;updateStudents();}
    if(action==='history-prev'){state.historyPage--;await loadHistory();}
    if(action==='history-next'){state.historyPage++;await loadHistory();}
    if(action==='reset-history'){state.section='';state.historyStudent='';state.historyPage=1;renderHistoryView();}
    if(action==='show-key'){const field=$('#device-key');field.type=field.type==='password'?'text':'password';target.textContent=field.type==='password'?'Show':'Hide';}
    if(action==='download-config')downloadConfig();
  }catch(error){toast(error.message);}
});
async function refresh() {
  if(!state.user||refreshBusy)return;refreshBusy=true;const currentUser=state.user;
  try{const data=await api('/api/dashboard');if(state.user!==currentUser)return;state.data=data;if(!modal.open){refreshVisible();if(state.view==='history')await loadHistory();}if($('#connection-warning'))$('#connection-warning').hidden=true;}
  catch(error){if($('#connection-warning'))$('#connection-warning').hidden=false;}
  finally{refreshBusy=false;}
}
async function boot() {
  const session=await api('/api/session');state.user=session.user;state.csrf=session.csrf||'';
  if(!session.user){renderAuth(session.needs_setup);return;}state.data=await api('/api/dashboard');renderShell();
}
function start(){boot().catch(error=>{document.body.classList.remove('pk-dash');app.innerHTML=`<div class="loading pk-boot"><img src="/seal.png" alt="" width="84" height="84"><h2>Unable to connect</h2><p>${esc(error.message)}</p><p>Check the internet connection and cloud setup, then retry.</p><button class="btn primary" id="retry-boot">Retry connection</button></div>`;$('#retry-boot').onclick=start;});}
start();
setInterval(()=>{if(!document.hidden)refresh();},1500);setInterval(updateClock,1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
window.addEventListener('online',()=>refresh());
