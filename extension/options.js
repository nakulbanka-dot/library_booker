// # The settings page: edit what to book, then send it to your Apps Script.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const $ = (id) => document.getElementById(id);

// # Moffitt 4th floor is the default example (numbers from docs/libcal-requests.md)
function newBooking() {
  return {
    id: crypto.randomUUID(), enabled: true, label: 'Moffitt 4th floor',
    pageUrl: LIBCAL_ORIGIN + '/reserve/moffitt-pcs', pagePath: '/reserve/moffitt-pcs',
    lid: 8868, gid: 16365, rooms: [{ eid: 62884, name: 'Room 415' }],
    days: [1, 2, 3, 4, 5], start: '14:00', hours: 2,
    release: { mode: 'daily', daysAhead: 7, time: '00:00' }, maxHoursPerDay: 2,
    loadedRooms: []
  };
}

let state = { dryRun: true, notifyEmail: '', bookings: [] };

// # Hour choices for drop-downs: 00:00 ... 23:00, shown as "2:00 PM"
function hourOptions(selected) {
  let html = '';
  for (let h = 0; h < 24; h++) {
    const v = String(h).padStart(2, '0') + ':00';
    const shown = ((h % 12) || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM');
    html += '<option value="' + v + '"' + (v === selected ? ' selected' : '') + '>' + shown + '</option>';
  }
  return html;
}

// # Draw every booking card from the current state
function render() {
  const box = $('bookings');
  box.innerHTML = '';
  state.bookings.forEach((b, i) => {
    const card = document.createElement('div');
    card.className = 'panel booking' + (b.enabled ? '' : ' off');
    const loaded = (b.loadedRooms || []).filter(r => !b.rooms.some(x => x.eid === r.eid));
    card.innerHTML = `
      <div class="row">
        <input type="text" class="grow" data-f="label" value="${esc(b.label)}" aria-label="Booking name">
        <label class="inline"><input type="checkbox" data-f="enabled" ${b.enabled ? 'checked' : ''}> On</label>
        <button class="small" data-act="delete">Delete</button>
      </div>

      <label>Library booking page</label>
      <div class="row">
        <input type="url" class="grow" data-f="pageUrl" value="${esc(b.pageUrl)}">
        <button class="small" data-act="loadRooms">Load rooms</button>
      </div>
      <p class="muted" data-status="rooms">Library number ${esc(b.lid)}, room group ${esc(b.gid)}.</p>

      <label>Rooms, in order of preference</label>
      <ol class="rooms">
        ${b.rooms.map((r, j) => `<li>${esc(r.name)} <span class="muted">(#${esc(r.eid)})</span>
          <button class="small" data-act="up" data-j="${j}" ${j === 0 ? 'disabled' : ''}>&uarr;</button>
          <button class="small" data-act="down" data-j="${j}" ${j === b.rooms.length - 1 ? 'disabled' : ''}>&darr;</button>
          <button class="small" data-act="remove" data-j="${j}">&times;</button></li>`).join('')}
      </ol>
      ${loaded.length ? `<div class="row"><select class="grow" data-pick>${loaded.map(r => `<option value="${esc(r.eid)}">${esc(r.name)}</option>`).join('')}</select>
        <button class="small" data-act="addLoaded">Add room</button></div>` : ''}
      <details>
        <summary>Add a room by number, or change the library numbers</summary>
        <div class="row">
          <input type="number" data-new="eid" placeholder="Room #"> <input type="text" class="grow" data-new="name" placeholder="Room name">
          <button class="small" data-act="addManual">Add</button>
        </div>
        <div class="row">
          <span>Library #</span><input type="number" data-f="lid" value="${esc(b.lid)}">
          <span>Group #</span><input type="number" data-f="gid" value="${esc(b.gid)}">
        </div>
      </details>

      <label>Days</label>
      <div>${DAY_NAMES.map((d, k) => `<label class="inline"><input type="checkbox" data-day="${k}" ${b.days.includes(k) ? 'checked' : ''}> ${d}</label>`).join('')}</div>

      <div class="row">
        <div class="grow"><label>Start time</label><select data-f="start">${hourOptions(b.start)}</select></div>
        <div class="grow"><label>Length</label><select data-f="hours">${[1, 2, 3, 4].map(h => `<option value="${h}" ${Number(b.hours) === h ? 'selected' : ''}>${h} hour${h > 1 ? 's' : ''}</option>`).join('')}</select></div>
        <div><label>Max hours per day</label><input type="number" min="1" max="8" data-f="maxHoursPerDay" value="${esc(b.maxHoursPerDay)}"></div>
      </div>

      <label>When do rooms open?</label>
      <div class="row">
        <select data-f="releaseMode" style="width:auto">
          <option value="daily" ${b.release.mode === 'daily' ? 'selected' : ''}>The whole day opens at a set time</option>
          <option value="rolling" ${b.release.mode === 'rolling' ? 'selected' : ''}>Each hour opens exactly N days before it starts</option>
        </select>
        <input type="number" min="0" max="30" data-f="daysAhead" value="${esc(b.release.daysAhead)}"> <span>days ahead</span>
        ${b.release.mode === 'daily' ? `<span>at</span><select data-f="releaseTime" style="width:auto">${hourOptions(b.release.time)}</select>` : ''}
      </div>
      <p class="muted">Not sure? Leave 7 days at 12:00 AM, then run <b>startReleaseFinder</b> in Apps Script. It watches for a day and emails you the real answer.</p>`;
    card.addEventListener('input', (e) => onEdit(i, e));
    card.addEventListener('change', (e) => onEdit(i, e));
    card.addEventListener('click', (e) => onClick(i, e, card));
    box.appendChild(card);
  });
}

// # Keep the state in sync as you type or tick boxes
function onEdit(i, e) {
  const b = state.bookings[i], el = e.target;
  const f = el.dataset.f;
  if (el.dataset.day !== undefined) {
    const d = Number(el.dataset.day);
    b.days = el.checked ? [...new Set([...b.days, d])].sort() : b.days.filter(x => x !== d);
    return;
  }
  if (!f) return;
  if (f === 'enabled') { b.enabled = el.checked; if (e.type === 'change') render(); return; }
  if (f === 'releaseMode') { b.release.mode = el.value; if (!b.release.time) b.release.time = '00:00'; if (e.type === 'change') render(); return; }
  if (f === 'daysAhead') { b.release.daysAhead = Number(el.value); return; }
  if (f === 'releaseTime') { b.release.time = el.value; return; }
  if (['lid', 'gid', 'hours', 'maxHoursPerDay'].includes(f)) { b[f] = Number(el.value); return; }
  b[f] = el.value;
}

// # Buttons inside a booking card
async function onClick(i, e, card) {
  const act = e.target.dataset.act;
  if (!act) return;
  const b = state.bookings[i];
  const j = Number(e.target.dataset.j);
  if (act === 'delete') { if (confirm('Delete "' + b.label + '"?')) { state.bookings.splice(i, 1); render(); } return; }
  if (act === 'up') { [b.rooms[j - 1], b.rooms[j]] = [b.rooms[j], b.rooms[j - 1]]; render(); return; }
  if (act === 'down') { [b.rooms[j + 1], b.rooms[j]] = [b.rooms[j], b.rooms[j + 1]]; render(); return; }
  if (act === 'remove') { b.rooms.splice(j, 1); render(); return; }
  if (act === 'addLoaded') {
    const eid = Number(card.querySelector('[data-pick]').value);
    const r = b.loadedRooms.find(x => x.eid === eid);
    if (r) b.rooms.push(r);
    render(); return;
  }
  if (act === 'addManual') {
    const eid = Number(card.querySelector('[data-new=eid]').value);
    const name = card.querySelector('[data-new=name]').value.trim() || ('Room ' + eid);
    if (eid > 0) b.rooms.push({ eid: eid, name: name });
    render(); return;
  }
  if (act === 'loadRooms') {
    const status = card.querySelector('[data-status=rooms]');
    status.textContent = 'Loading rooms from LibCal...';
    try {
      const found = await loadRooms(b.pageUrl);
      b.pagePath = found.pagePath;
      if (found.lid) b.lid = found.lid;
      if (found.gid) b.gid = found.gid;
      b.loadedRooms = found.rooms;
      render();
      card = $('bookings').children[i];
      card.querySelector('[data-status=rooms]').textContent = found.rooms.length
        ? 'Found ' + found.rooms.length + ' rooms. Pick them from the list below, in order.'
        : 'Could not read the room list automatically. Use "Add a room by number" below.';
    } catch (err) {
      status.textContent = err.message;
    }
  }
}

// # NOT YET CHECKED AGAINST A RECORDING: read the room list from a LibCal booking page.
// # LibCal pages usually list rooms as resources.push({ ... eid: 123, gid: 45, lid: 67, title: "Room 415" ... }).
async function loadRooms(pageUrl) {
  let url;
  try { url = new URL(pageUrl); } catch (e) { throw new Error('That is not a web address.'); }
  if (url.origin !== LIBCAL_ORIGIN) throw new Error('The page must be on berkeley.libcal.com');
  const html = await (await fetch(url.href, { credentials: 'include' })).text();
  const rooms = [];
  let lid = null, gid = null, m;
  const re = /resources\.push\(\s*\{([\s\S]*?)\}\s*\)/g;
  while ((m = re.exec(html))) {
    const body = m[1];
    const num = (k) => { const x = body.match(new RegExp('\\b' + k + '\\s*:\\s*"?(\\d+)')); return x ? Number(x[1]) : null; };
    const t = body.match(/\btitle\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const eid = num('eid');
    if (!eid) continue;
    lid = lid || num('lid');
    gid = gid || num('gid');
    let name = 'Room ' + eid;
    if (t) { try { name = JSON.parse('"' + t[1] + '"'); } catch (e) { name = t[1]; } }
    if (!rooms.some(r => r.eid === eid)) rooms.push({ eid: eid, name: name.slice(0, 60) });
  }
  // # Fallback: look for the library and group numbers anywhere on the page
  if (!lid) { const x = html.match(/\blid\s*[:=]\s*"?(\d+)/); if (x) lid = Number(x[1]); }
  if (!gid) { const x = html.match(/\bgid\s*[:=]\s*"?(\d+)/); if (x) gid = Number(x[1]); }
  return { lid: lid, gid: gid, rooms: rooms, pagePath: url.pathname };
}

// # Turn the page state into the settings the script expects (without page-only helpers)
function settingsForScript() {
  return {
    dryRun: $('dryRun').checked,
    notifyEmail: $('notifyEmail').value.trim(),
    bookings: state.bookings.map(b => ({
      id: b.id, enabled: b.enabled, label: b.label, pagePath: b.pagePath || new URL(b.pageUrl).pathname,
      lid: b.lid, gid: b.gid, rooms: b.rooms, days: b.days, start: b.start, hours: Number(b.hours),
      release: b.release, maxHoursPerDay: Number(b.maxHoursPerDay) || 2
    }))
  };
}

// # Save: keep a copy here, then send to the script (which double-checks everything)
async function save() {
  const st = $('saveStatus');
  st.className = 'muted';
  st.textContent = 'Saving...';
  state.dryRun = $('dryRun').checked;
  state.notifyEmail = $('notifyEmail').value.trim();
  await chrome.storage.local.set({ settings: state });
  try {
    const reply = await callScript('settings', { settings: settingsForScript() });
    await chrome.storage.local.set({ lastStatus: reply });
    const next = reply.upcoming && reply.upcoming[0];
    st.className = 'good';
    st.textContent = 'Saved. ' + (reply.dryRun ? 'Practice mode is ON. ' : 'LIVE: real bookings. ') +
      (next ? 'Next run: ' + next.booking + ' for ' + next.date + ' (releases ' + next.releaseAt + ').' : 'Next runs get scheduled each evening.');
  } catch (e) {
    st.className = 'bad';
    st.textContent = 'Saved on this computer, but the script said: ' + e.message;
  }
}

// # Save the URL and ask the script for its status
async function testConnection() {
  const out = $('connStatus');
  await chrome.storage.local.set({ scriptUrl: $('scriptUrl').value.trim() });
  out.className = 'muted';
  out.textContent = 'Contacting your script...';
  try {
    const s = await callScript('status');
    out.className = 'good';
    out.textContent = 'Connected to library_booker ' + s.version + '. Login: ' +
      (s.loggedIn === true ? 'working' : s.loggedIn === false ? 'expired, log into LibCal' : 'not checked yet') + '.';
    // # Send the current login right away so the script has it
    chrome.runtime.sendMessage({ type: 'syncNow' });
  } catch (e) {
    out.className = 'bad';
    out.textContent = e.message;
  }
}

// # Load saved values when the page opens
(async function init() {
  const cfg = await getConfig();
  $('scriptUrl').value = cfg.scriptUrl || '';
  $('passphrase').textContent = cfg.passphrase || '(not created yet; reload the extension)';
  if (cfg.settings) state = cfg.settings;
  if (!state.bookings.length) state.bookings.push(newBooking());
  state.bookings.forEach(b => { b.loadedRooms = b.loadedRooms || []; if (!b.pageUrl) b.pageUrl = LIBCAL_ORIGIN + (b.pagePath || '/reserve/moffitt-pcs'); });
  $('dryRun').checked = state.dryRun !== false;
  $('notifyEmail').value = state.notifyEmail || '';
  render();
  $('addBooking').addEventListener('click', () => { state.bookings.push(newBooking()); render(); });
  $('saveBtn').addEventListener('click', save);
  $('testBtn').addEventListener('click', testConnection);
})();
