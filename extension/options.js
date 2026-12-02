// # The settings page: edit what to book, then send it to your Apps Script.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const $ = (id) => document.getElementById(id);

// # Every Moffitt 4-person study room, read from berkeley.libcal.com on 2026-12-01.
// # The 8-person Van Houten rooms (415, 417) are left out on purpose.
// # 5th floor: "can be made 7 days in advance"; on Dec 1 the grid already showed 8 days ahead, so 8 is used
// # until the release-time finder confirms it. 4th floor: "today only (availability opens at midnight)".
const MOFFITT_SMALL_ROOMS = [
  { name: 'Moffitt 5th floor (4-person rooms)', pagePath: '/reserve/moffitt-5', lid: 8868, gid: 16366,
    release: { mode: 'daily', daysAhead: 8, time: '00:00' },
    rooms: [['Hemlock', 62886], ['Ironwood', 62887], ['Juniper', 62888], ['Laurel', 62889], ['Mesquite', 62890], ['Palm', 62891], ['Redwood', 62892], ['Tamarack', 62893]].map(([name, eid]) => ({ eid, name })) },
  { name: 'Moffitt 4th floor (4-person rooms)', pagePath: '/reserve/moffitt-4', lid: 8868, gid: 16363,
    release: { mode: 'daily', daysAhead: 0, time: '00:00' },
    rooms: [['Egret', 62878], ['Goldeneye', 62879], ['Quail', 62880], ['Tern', 62881], ['Warbler', 62882]].map(([name, eid]) => ({ eid, name })) }
];
const copy = (x) => JSON.parse(JSON.stringify(x));

// # A new booking starts with all Moffitt 4-person rooms, weekdays 2 to 4 PM
function newBooking() {
  return {
    id: crypto.randomUUID(), enabled: true, label: 'Moffitt study room',
    sources: copy(MOFFITT_SMALL_ROOMS), when: 'weekly', days: [1, 2, 3, 4, 5], dates: [],
    start: '14:00', hours: 2, maxHoursPerDay: 2, group: null
  };
}

let state = { dryRun: true, notifyEmail: '', bookings: [] };

// # Hour choices for drop-downs: 00:00 ... 23:00, shown as "2:00 PM"
function niceHour(v) { const h = Number(v.slice(0, 2)) % 24; return ((h % 12) || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM'); }
function hourOptions(selected) {
  let html = '';
  for (let h = 0; h < 24; h++) {
    const v = String(h).padStart(2, '0') + ':00';
    html += '<option value="' + v + '"' + (v === selected ? ' selected' : '') + '>' + niceHour(v) + '</option>';
  }
  return html;
}
function addHours(hm, n) { return String(Number(hm.slice(0, 2)) + n).padStart(2, '0') + ':00'; }
function numOptions(from, to, selected, unit) {
  let html = '';
  for (let n = from; n <= to; n++) html += `<option value="${n}" ${Number(selected) === n ? 'selected' : ''}>${n} ${unit}${n > 1 ? 's' : ''}</option>`;
  return html;
}

// # ---- Drawing the page -------------------------------------------------------------

// # One booking page ("source") inside a booking card: its rooms in order, and when it opens
function sourceHtml(src, si, count) {
  const r = src.release;
  return `<div class="panel" style="margin:8px 0">
    <div class="row">
      <b class="grow">${si + 1}. ${esc(src.name)}</b>
      <button class="small" data-act="srcUp" data-si="${si}" ${si === 0 ? 'disabled' : ''}>&uarr;</button>
      <button class="small" data-act="srcDown" data-si="${si}" ${si === count - 1 ? 'disabled' : ''}>&darr;</button>
      <button class="small" data-act="srcRemove" data-si="${si}">Remove</button>
    </div>
    <p class="muted">berkeley.libcal.com${esc(src.pagePath)} &middot; library ${esc(src.lid)}, group ${esc(src.gid)}</p>
    <ol class="rooms">${src.rooms.map((rm, j) => `<li>${esc(rm.name)}
      <button class="small" data-act="up" data-si="${si}" data-j="${j}" ${j === 0 ? 'disabled' : ''}>&uarr;</button>
      <button class="small" data-act="down" data-si="${si}" data-j="${j}" ${j === src.rooms.length - 1 ? 'disabled' : ''}>&darr;</button>
      <button class="small" data-act="remove" data-si="${si}" data-j="${j}">&times;</button></li>`).join('')}</ol>
    <div class="row">
      <span>Opens</span>
      <select data-src="mode" data-si="${si}" style="width:auto">
        <option value="daily" ${r.mode === 'daily' ? 'selected' : ''}>whole day at once</option>
        <option value="rolling" ${r.mode === 'rolling' ? 'selected' : ''}>hour by hour</option>
      </select>
      <input type="number" min="0" max="30" data-src="daysAhead" data-si="${si}" value="${esc(r.daysAhead)}"><span>days ahead</span>
      ${r.mode === 'daily' ? `<span>at</span><select data-src="time" data-si="${si}" style="width:auto">${hourOptions(r.time || '00:00')}</select>` : ''}
    </div>
  </div>`;
}

// # The "I am" choices and the turn-by-turn schedule line for a group
function meOptions(g) {
  return `<option value="-1" ${g.me < 0 ? 'selected' : ''}>Choose yourself...</option>` +
    g.members.map((m, k) => `<option value="${k}" ${g.me === k ? 'selected' : ''}>${k + 1}. ${esc(m.name || 'Person ' + (k + 1))}</option>`).join('');
}
function scheduleHtml(g) {
  return g.members.map((m, k) => `${niceHour(addHours(g.start, k * g.blockHours))}: <b>${esc(m.name || 'Person ' + (k + 1))}</b>${k === g.me ? ' (you)' : ''}`).join(' &middot; ') +
    ` &middot; ends ${niceHour(addHours(g.start, g.members.length * g.blockHours))}` +
    (g.me < 0 ? '<br><span class="bad">Choose which person you are before saving.</span>' : '');
}
// # Update just those two parts in place, so typing a name never redraws the page (which would steal your cursor)
function refreshGroup(i) {
  const card = $('bookings').children[i], g = state.bookings[i].group;
  if (!card || !g) return;
  card.querySelector('[data-g=me]').innerHTML = meOptions(g);
  card.querySelector('[data-status=schedule]').innerHTML = scheduleHtml(g);
}

// # A whole booking card
function bookingHtml(b, i) {
  const g = b.group;
  const groupHtml = !g ? '' : `
    <div class="panel" style="margin:8px 0">
      <p class="muted">Each person installs Library Booker with their own account and books their own turn. Everyone's script aims for the same room. Each booking sends a calendar invite to the rest of the group.</p>
      <table style="width:100%">${g.members.map((m, k) => `<tr>
        <td>${k + 1}.</td>
        <td><input type="text" data-mem="name" data-k="${k}" value="${esc(m.name)}" placeholder="Name"></td>
        <td><input type="email" data-mem="email" data-k="${k}" value="${esc(m.email)}" placeholder="email@berkeley.edu"></td>
        <td><button class="small" data-act="memRemove" data-k="${k}" ${g.members.length <= 2 ? 'disabled' : ''}>&times;</button></td></tr>`).join('')}</table>
      <button class="small" data-act="memAdd" ${g.members.length >= 8 ? 'disabled' : ''}>+ Add person</button>
      <div class="row">
        <div class="grow"><label>I am</label><select data-g="me">${meOptions(g)}</select></div>
        <div class="grow"><label>Group starts at</label><select data-g="start">${hourOptions(g.start)}</select></div>
        <div class="grow"><label>Each person's turn</label><select data-g="blockHours">${numOptions(1, 4, g.blockHours, 'hour')}</select></div>
      </div>
      <p class="muted" data-status="schedule">${scheduleHtml(g)}</p>
      <button class="small" data-act="copyCode">Copy group code for friends</button> <span class="muted" data-status="code"></span>
    </div>`;
  return `
    <div class="row">
      <input type="text" class="grow" data-f="label" value="${esc(b.label)}" aria-label="Booking name">
      <label class="inline"><input type="checkbox" data-f="enabled" ${b.enabled ? 'checked' : ''}> On</label>
      <button class="small" data-act="delete">Delete</button>
    </div>

    <label>Where to book (tried in this order, rooms in your order)</label>
    ${b.sources.map((s, si) => sourceHtml(s, si, b.sources.length)).join('')}
    <div class="row">
      <button class="small" data-act="preset">Use all Moffitt 4-person rooms</button>
      <input type="url" class="grow" data-new="pageUrl" placeholder="or add another LibCal page, e.g. https://berkeley.libcal.com/reserve/moffitt-5">
      <button class="small" data-act="addPage">Add page</button>
    </div>
    <p class="muted" data-status="rooms"></p>

    <label>When</label>
    <div>
      <label class="inline"><input type="radio" name="when${i}" data-f="when" value="weekly" ${b.when !== 'dates' ? 'checked' : ''}> Every week</label>
      <label class="inline"><input type="radio" name="when${i}" data-f="when" value="dates" ${b.when === 'dates' ? 'checked' : ''}> Specific dates</label>
    </div>
    ${b.when !== 'dates'
      ? `<div>${DAY_NAMES.map((d, k) => `<label class="inline"><input type="checkbox" data-day="${k}" ${b.days.includes(k) ? 'checked' : ''}> ${d}</label>`).join('')}</div>`
      : `<div class="row"><input type="date" data-new="date" style="width:auto"> <button class="small" data-act="addDate">Add date</button>
           <span class="muted">or from</span> <input type="date" data-new="from" style="width:auto"> <span class="muted">to</span> <input type="date" data-new="to" style="width:auto"> <button class="small" data-act="addRange">Add range</button></div>
         <p>${b.dates.length ? b.dates.map((d, k) => `<span class="chip">${esc(d)} <button class="small" data-act="removeDate" data-k="${k}">&times;</button></span>`).join(' ') : '<span class="muted">No dates yet.</span>'}</p>`}

    <label class="inline" style="margin-top:10px"><input type="checkbox" data-f="isGroup" ${g ? 'checked' : ''}> <b>Group booking: friends take back-to-back turns in the same room</b></label>
    ${g ? groupHtml : `
    <div class="row">
      <div class="grow"><label>Start time</label><select data-f="start">${hourOptions(b.start)}</select></div>
      <div class="grow"><label>Length</label><select data-f="hours">${numOptions(1, 4, b.hours, 'hour')}</select></div>
    </div>`}
    <div class="row"><label style="margin:0">Max hours per day</label><input type="number" min="1" max="8" data-f="maxHoursPerDay" value="${esc(b.maxHoursPerDay)}"></div>`;
}

// # Draw every booking card from the current state
function render() {
  const box = $('bookings');
  box.innerHTML = '';
  state.bookings.forEach((b, i) => {
    const card = document.createElement('div');
    card.className = 'panel booking' + (b.enabled ? '' : ' off');
    card.innerHTML = bookingHtml(b, i);
    card.addEventListener('input', (e) => onEdit(i, e, false));
    card.addEventListener('change', (e) => onEdit(i, e, true));
    card.addEventListener('click', (e) => onClick(i, e, card));
    box.appendChild(card);
  });
}

// # ---- Editing ---------------------------------------------------------------------

// # Keep the state in sync as you type or tick boxes (redraw only when the layout changes)
function onEdit(i, e, isChange) {
  const b = state.bookings[i], el = e.target, d = el.dataset;
  if (d.day !== undefined) {
    const k = Number(d.day);
    b.days = el.checked ? [...new Set([...b.days, k])].sort() : b.days.filter(x => x !== k);
    return;
  }
  if (d.src) {
    const r = b.sources[Number(d.si)].release;
    if (d.src === 'daysAhead') r.daysAhead = Number(el.value); else r[d.src] = el.value;
    if (d.src === 'mode' && isChange) { if (!r.time) r.time = '00:00'; render(); }
    return;
  }
  if (d.mem) { b.group.members[Number(d.k)][d.mem] = el.value; refreshGroup(i); return; }
  if (d.g) { b.group[d.g] = d.g === 'start' ? el.value : Number(el.value); refreshGroup(i); return; }
  const f = d.f;
  if (!f) return;
  if (f === 'enabled') { b.enabled = el.checked; if (isChange) render(); return; }
  if (f === 'when') { b.when = el.value; if (isChange) render(); return; }
  if (f === 'isGroup') {
    b.group = el.checked ? { members: [{ name: '', email: '' }, { name: '', email: '' }, { name: '', email: '' }, { name: '', email: '' }], me: 0, blockHours: 2, start: '06:00' } : null;
    if (isChange) render();
    return;
  }
  if (['hours', 'maxHoursPerDay'].includes(f)) { b[f] = Number(el.value); return; }
  b[f] = el.value;
}

// # Buttons inside a booking card
async function onClick(i, e, card) {
  const d = e.target.dataset, act = d.act;
  if (!act) return;
  const b = state.bookings[i];
  const si = Number(d.si), j = Number(d.j), k = Number(d.k);
  const src = b.sources[si];
  const swap = (arr, a, c) => { [arr[a], arr[c]] = [arr[c], arr[a]]; };
  if (act === 'delete') { if (confirm('Delete "' + b.label + '"?')) { state.bookings.splice(i, 1); render(); } return; }
  if (act === 'up') { swap(src.rooms, j, j - 1); return render(); }
  if (act === 'down') { swap(src.rooms, j, j + 1); return render(); }
  if (act === 'remove') { src.rooms.splice(j, 1); if (!src.rooms.length) b.sources.splice(si, 1); return render(); }
  if (act === 'srcUp') { swap(b.sources, si, si - 1); return render(); }
  if (act === 'srcDown') { swap(b.sources, si, si + 1); return render(); }
  if (act === 'srcRemove') { b.sources.splice(si, 1); return render(); }
  if (act === 'preset') { b.sources = copy(MOFFITT_SMALL_ROOMS); return render(); }
  if (act === 'removeDate') { b.dates.splice(k, 1); return render(); }
  if (act === 'addDate') {
    const v = card.querySelector('[data-new=date]').value;
    if (v && !b.dates.includes(v)) b.dates = [...b.dates, v].sort();
    return render();
  }
  if (act === 'addRange') {
    const from = card.querySelector('[data-new=from]').value, to = card.querySelector('[data-new=to]').value;
    if (from && to && from <= to) {
      for (let t = new Date(from + 'T12:00:00Z'); t.toISOString().slice(0, 10) <= to; t.setUTCDate(t.getUTCDate() + 1)) {
        const v = t.toISOString().slice(0, 10);
        if (!b.dates.includes(v)) b.dates.push(v);
      }
      b.dates.sort();
    }
    return render();
  }
  if (act === 'memAdd') { b.group.members.push({ name: '', email: '' }); return render(); }
  if (act === 'memRemove') { b.group.members.splice(k, 1); if (b.group.me >= b.group.members.length) b.group.me = -1; return render(); }
  if (act === 'copyCode') {
    // # The group code is this booking without "which person I am", so each friend picks themselves
    const shared = Object.assign(copy(b), { id: undefined, enabled: true });
    shared.group.me = -1;
    const code = 'LBGROUP:' + btoa(unescape(encodeURIComponent(JSON.stringify(shared))));
    await navigator.clipboard.writeText(code);
    card.querySelector('[data-status=code]').textContent = 'Copied. Send it to your friends; they paste it under "Join a friend\'s group".';
    return;
  }
  if (act === 'addPage') {
    const status = card.querySelector('[data-status=rooms]');
    status.textContent = 'Loading rooms from LibCal...';
    try {
      const found = await loadRooms(card.querySelector('[data-new=pageUrl]').value.trim());
      const rooms = found.rooms.filter(r => !(r.capacity >= 8));
      if (!rooms.length) throw new Error('No rooms (under 8 people) found on that page.');
      b.sources.push({ name: found.title || found.pagePath, pagePath: found.pagePath, lid: found.lid, gid: found.gid, rooms: rooms.map(r => ({ eid: r.eid, name: r.name })), release: { mode: 'daily', daysAhead: 7, time: '00:00' } });
      render();
      $('bookings').children[i].querySelector('[data-status=rooms]').textContent = 'Added ' + rooms.length + ' rooms (8-person rooms skipped). Check when this page opens.';
    } catch (err) {
      status.textContent = err.message;
    }
  }
}

// # Read the room list from a LibCal booking page (checked against berkeley.libcal.com on 2026-12-01).
// # LibCal pages list rooms as resources.push({ eid: 123, gid: 45, lid: 67, title: "Room 415 (Capacity 8)", capacity: 8, ... }).
async function loadRooms(pageUrl) {
  let url;
  try { url = new URL(pageUrl); } catch (e) { throw new Error('That is not a web address.'); }
  if (url.origin !== LIBCAL_ORIGIN) throw new Error('The page must be on berkeley.libcal.com');
  const html = await (await fetch(url.href, { credentials: 'include' })).text();
  const pageGid = (html.match(/groupId:\s*(\d+)/) || [])[1];
  const rooms = [];
  let lid = null, m;
  const re = /resources\.push\(\s*\{([\s\S]*?)\}\s*\)/g;
  while ((m = re.exec(html))) {
    const body = m[1];
    const num = (key) => { const x = body.match(new RegExp('\\b' + key + '\\s*:\\s*"?(\\d+)')); return x ? Number(x[1]) : null; };
    const t = body.match(/\btitle\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const eid = num('eid');
    if (!eid || (pageGid && String(num('gid')) !== pageGid)) continue;
    lid = lid || num('lid');
    let name = 'Room ' + eid;
    if (t) { try { name = JSON.parse('"' + t[1] + '"'); } catch (e) { name = t[1]; } }
    if (!rooms.some(r => r.eid === eid)) rooms.push({ eid: eid, name: name.slice(0, 60), capacity: num('capacity') });
  }
  const title = ((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').split('-')[0].trim();
  return { lid: lid, gid: Number(pageGid), rooms: rooms, pagePath: url.pathname, title: title };
}

// # Join a friend's group from the code they sent
function joinGroup() {
  const out = $('joinStatus');
  try {
    const raw = $('joinCode').value.trim().replace(/^LBGROUP:/, '');
    const b = JSON.parse(decodeURIComponent(escape(atob(raw))));
    if (!b.group || !Array.isArray(b.sources)) throw new Error('bad');
    b.id = crypto.randomUUID();
    b.group.me = -1;
    state.bookings.push(b);
    render();
    $('joinCode').value = '';
    out.className = 'good';
    out.textContent = 'Added "' + b.label + '". Now choose which person you are in it, then Save.';
  } catch (e) {
    out.className = 'bad';
    out.textContent = 'That doesn\'t look like a group code. Ask your friend to click "Copy group code" again.';
  }
}

// # ---- Saving ----------------------------------------------------------------------

// # Turn the page state into the settings the script expects
function settingsForScript() {
  return {
    dryRun: $('dryRun').checked,
    notifyEmail: $('notifyEmail').value.trim(),
    bookings: state.bookings.map(b => ({
      id: b.id, enabled: b.enabled, label: b.label, sources: b.sources,
      days: b.when === 'dates' ? [] : b.days, dates: b.when === 'dates' ? b.dates : [],
      start: b.start, hours: Number(b.hours), maxHoursPerDay: Number(b.maxHoursPerDay) || 2,
      group: b.group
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
  if (state.bookings.some(b => b.group && b.group.me < 0)) {
    st.className = 'bad';
    st.textContent = 'Saved on this computer. Choose which person you are in each group booking, then Save again.';
    return;
  }
  try {
    const reply = await callScript('settings', { settings: settingsForScript() });
    await chrome.storage.local.set({ lastStatus: reply });
    const next = reply.upcoming && reply.upcoming[0];
    st.className = 'good';
    st.textContent = 'Saved. ' + (reply.dryRun ? 'Practice mode is ON. ' : 'LIVE: real bookings. ') +
      (next ? 'Next: ' + next.booking + ' for ' + next.date + ' on ' + next.page + ' (opens ' + next.releaseAt + ').' : 'Dates that are already open get tried within a few minutes.');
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
    chrome.runtime.sendMessage({ type: 'syncNow' });
  } catch (e) {
    out.className = 'bad';
    out.textContent = e.message;
  }
}

// # Older saved settings (one page per booking) are converted to the new shape
// # Booking pages with 8-person rooms (Moffitt Van Houten). Never the default; always tried last.
const BIG_ROOM_GIDS = [16365];

function upgrade(b) {
  if (!b.sources) {
    // # Version 0.1 had one page per booking, which defaulted to the 8-person Van Houten room.
    // # Moffitt bookings become all Moffitt 4-person rooms instead.
    if (Number(b.lid) === 8868) {
      b.sources = copy(MOFFITT_SMALL_ROOMS);
      if (!b.label || /4th floor/i.test(b.label)) b.label = 'Moffitt study room';
    } else {
      b.sources = [{ name: b.label || 'LibCal page', pagePath: b.pagePath, lid: b.lid, gid: b.gid, rooms: b.rooms || [], release: b.release || { mode: 'daily', daysAhead: 7, time: '00:00' } }];
    }
  }
  // # 4-person rooms always come first; any 8-person page goes to the end
  const big = (src) => BIG_ROOM_GIDS.includes(Number(src.gid));
  b.sources = b.sources.filter(x => !big(x)).concat(b.sources.filter(big));
  b.when = b.when || (b.dates && b.dates.length ? 'dates' : 'weekly');
  b.days = b.days || []; b.dates = b.dates || []; b.group = b.group || null;
  b.start = b.start || '14:00'; b.hours = b.hours || 2; b.maxHoursPerDay = b.maxHoursPerDay || 2;
  return b;
}

// # Load saved values when the page opens
(async function init() {
  const cfg = await getConfig();
  $('scriptUrl').value = cfg.scriptUrl || '';
  $('passphrase').textContent = cfg.passphrase || '(not created yet; reload the extension)';
  if (cfg.settings) state = cfg.settings;
  state.bookings = (state.bookings || []).map(upgrade);
  if (!state.bookings.length) state.bookings.push(newBooking());
  $('dryRun').checked = state.dryRun !== false;
  $('notifyEmail').value = state.notifyEmail || '';
  render();
  $('addBooking').addEventListener('click', () => { state.bookings.push(newBooking()); render(); });
  $('joinBtn').addEventListener('click', joinGroup);
  $('saveBtn').addEventListener('click', save);
  $('testBtn').addEventListener('click', testConnection);
})();
