// # The settings page: choose which days and what time, then send it to your Apps Script.
// # Rooms are not chosen here: the script always searches every Moffitt 4-person room,
// # 4th floor first (opens 12:00 AM that day), then the 5th floor. Never the 8-person rooms.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = 2;   // # every booking is 2 hours (Moffitt's limit per person per day)
const $ = (id) => document.getElementById(id);
const copy = (x) => JSON.parse(JSON.stringify(x));

// # A new booking: weekdays, 8 to 10 PM
function newBooking() {
  return { id: crypto.randomUUID(), enabled: true, when: 'weekly', days: [1, 2, 3, 4, 5], dates: [], start: '20:00', group: null };
}

let state = { dryRun: true, notifyEmail: '', bookings: [] };

// # Times as words: '20:00' -> '8:00 PM'
function niceHour(v) { const h = Number(v.slice(0, 2)) % 24; return ((h % 12) || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM'); }
function addHours(hm, n) { return String(Number(hm.slice(0, 2)) + n).padStart(2, '0') + ':00'; }
// # Start-time choices that end by midnight: "8:00 PM to 10:00 PM"
function slotOptions(selected) {
  let html = '';
  for (let h = 0; h + HOURS <= 24; h++) {
    const v = String(h).padStart(2, '0') + ':00';
    html += `<option value="${v}" ${v === selected ? 'selected' : ''}>${niceHour(v)} to ${niceHour(addHours(v, HOURS))}</option>`;
  }
  return html;
}
// # A date as words: '2026-12-08' -> 'Tue Dec 8'
function niceDate(ymd) {
  return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// # ---- Drawing the page -------------------------------------------------------------

// # The "I am" choices and the turn-by-turn schedule line for a group
function meOptions(g) {
  return `<option value="-1" ${g.me < 0 ? 'selected' : ''}>Choose yourself...</option>` +
    g.members.map((m, k) => `<option value="${k}" ${g.me === k ? 'selected' : ''}>${k + 1}. ${esc(m.name || 'Person ' + (k + 1))}</option>`).join('');
}
function scheduleHtml(g) {
  return g.members.map((m, k) => `${niceHour(addHours(g.start, k * HOURS))}: <b>${esc(m.name || 'Person ' + (k + 1))}</b>${k === g.me ? ' (you)' : ''}`).join(' &middot; ') +
    ` &middot; ends ${niceHour(addHours(g.start, g.members.length * HOURS))}` +
    (g.me < 0 ? '<br><span class="bad">Choose which person you are before saving.</span>' : '');
}
// # Group start choices that let every 2-hour turn end by midnight
function groupStartOptions(g) {
  let html = '';
  for (let h = 0; h + HOURS * g.members.length <= 24; h++) {
    const v = String(h).padStart(2, '0') + ':00';
    html += `<option value="${v}" ${v === g.start ? 'selected' : ''}>${niceHour(v)}</option>`;
  }
  return html;
}
// # Update just those parts in place, so typing a name never redraws the page (which would steal your cursor)
function refreshGroup(i) {
  const card = $('bookings').children[i], g = state.bookings[i].group;
  if (!card || !g) return;
  card.querySelector('[data-g=me]').innerHTML = meOptions(g);
  card.querySelector('[data-status=schedule]').innerHTML = scheduleHtml(g);
}

// # One booking card: on/off, days or dates, time (or the friends' plan)
function bookingHtml(b, i) {
  const g = b.group;
  const daysHtml = b.when !== 'dates'
    ? `<div class="days">${DAY_NAMES.map((d, k) => `<label class="inline"><input type="checkbox" data-day="${k}" ${b.days.includes(k) ? 'checked' : ''}> ${d}</label>`).join('')}</div>`
    : `<div class="row"><input type="date" data-new="date" style="width:auto"> <button class="small" data-act="addDate">Add date</button>
         <span class="muted">or from</span> <input type="date" data-new="from" style="width:auto"> <span class="muted">to</span> <input type="date" data-new="to" style="width:auto"> <button class="small" data-act="addRange">Add range</button></div>
       <p>${b.dates.length ? b.dates.map((d, k) => `<span class="chip">${esc(niceDate(d))} <button class="small" data-act="removeDate" data-k="${k}" aria-label="Remove ${esc(d)}">&times;</button></span>`).join(' ') : '<span class="muted">No dates yet.</span>'}</p>`;
  const timeHtml = g ? '' : `
    <label>Time (2 hours)</label>
    <select data-f="start" style="width:auto">${slotOptions(b.start)}</select>`;
  const groupHtml = !g ? '' : `
    <div class="panel" style="margin:8px 0">
      <p class="muted">Each person takes a 2-hour turn, back to back, in the same room. Everyone installs Library Booker with their own account and books their own turn. Each booking sends a calendar invite to the rest of the group.</p>
      <table style="width:100%">${g.members.map((m, k) => `<tr>
        <td>${k + 1}.</td>
        <td><input type="text" data-mem="name" data-k="${k}" value="${esc(m.name)}" placeholder="Name"></td>
        <td><input type="email" data-mem="email" data-k="${k}" value="${esc(m.email)}" placeholder="email@berkeley.edu"></td>
        <td><button class="small" data-act="memRemove" data-k="${k}" ${g.members.length <= 2 ? 'disabled' : ''} aria-label="Remove person">&times;</button></td></tr>`).join('')}</table>
      <button class="small" data-act="memAdd" ${g.members.length >= 8 ? 'disabled' : ''}>+ Add person</button>
      <div class="row">
        <div class="grow"><label>I am</label><select data-g="me">${meOptions(g)}</select></div>
        <div class="grow"><label>First turn starts at</label><select data-g="start">${groupStartOptions(g)}</select></div>
      </div>
      <p class="muted" data-status="schedule">${scheduleHtml(g)}</p>
      <button class="small" data-act="copyCode">Copy group code for friends</button> <span class="muted" data-status="code"></span>
    </div>`;
  return `
    <div class="row">
      <span class="slot grow">${g ? 'Group plan' : esc(niceHour(b.start) + ' to ' + niceHour(addHours(b.start, HOURS)))}</span>
      <label class="inline"><input type="checkbox" data-f="enabled" ${b.enabled ? 'checked' : ''}> On</label>
      ${state.bookings.length > 1 ? '<button class="small" data-act="delete">Remove</button>' : ''}
    </div>
    <label>Days</label>
    <div>
      <label class="inline"><input type="radio" name="when${i}" data-f="when" value="weekly" ${b.when !== 'dates' ? 'checked' : ''}> Every week on</label>
      <label class="inline"><input type="radio" name="when${i}" data-f="when" value="dates" ${b.when === 'dates' ? 'checked' : ''}> Only on certain dates</label>
    </div>
    ${daysHtml}
    ${timeHtml}
    <div style="margin-top:12px"><label class="inline"><input type="checkbox" data-f="isGroup" ${g ? 'checked' : ''}> Book with friends (take turns in the same room)</label></div>
    ${groupHtml}`;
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
  if (d.mem) { b.group.members[Number(d.k)][d.mem] = el.value; refreshGroup(i); return; }
  if (d.g) { b.group[d.g] = d.g === 'start' ? el.value : Number(el.value); refreshGroup(i); return; }
  const f = d.f;
  if (!f) return;
  if (f === 'enabled') { b.enabled = el.checked; if (isChange) render(); return; }
  if (f === 'when') { b.when = el.value; if (isChange) render(); return; }
  if (f === 'start') { b.start = el.value; if (isChange) render(); return; }
  if (f === 'isGroup') {
    b.group = el.checked ? { members: [{ name: '', email: '' }, { name: '', email: '' }, { name: '', email: '' }, { name: '', email: '' }], me: 0, start: '06:00' } : null;
    if (isChange) render();
  }
}

// # Buttons inside a booking card
async function onClick(i, e, card) {
  const d = e.target.dataset, act = d.act;
  if (!act) return;
  const b = state.bookings[i];
  const k = Number(d.k);
  if (act === 'delete') { state.bookings.splice(i, 1); return render(); }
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
  if (act === 'memAdd') {
    b.group.members.push({ name: '', email: '' });
    // # Keep the whole plan before midnight when someone is added
    while (Number(b.group.start.slice(0, 2)) + HOURS * b.group.members.length > 24) b.group.start = addHours(b.group.start, -1);
    return render();
  }
  if (act === 'memRemove') { b.group.members.splice(k, 1); if (b.group.me >= b.group.members.length) b.group.me = -1; return render(); }
  if (act === 'copyCode') {
    // # The group code is this booking without "which person I am", so each friend picks themselves
    const shared = Object.assign(copy(b), { id: undefined, enabled: true });
    shared.group.me = -1;
    const code = 'LBGROUP:' + btoa(unescape(encodeURIComponent(JSON.stringify(shared))));
    await navigator.clipboard.writeText(code);
    card.querySelector('[data-status=code]').textContent = 'Copied. Send it to your friends; they paste it under "Join a friend\'s group".';
  }
}

// # Join a friend's group from the code they sent
function joinGroup() {
  const out = $('joinStatus');
  try {
    const raw = $('joinCode').value.trim().replace(/^LBGROUP:/, '');
    const b = upgrade(JSON.parse(decodeURIComponent(escape(atob(raw)))));
    if (!b.group) throw new Error('bad');
    b.id = crypto.randomUUID();
    b.group.me = -1;
    state.bookings.push(b);
    render();
    $('joinCode').value = '';
    out.className = 'good';
    out.textContent = 'Added the group plan. Now choose which person you are in it, then Save.';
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
      id: b.id, enabled: b.enabled,
      days: b.when === 'dates' ? [] : b.days, dates: b.when === 'dates' ? b.dates : [],
      start: b.start, group: b.group
    }))
  };
}

// # Save: keep a copy here, then send to the script (which double-checks everything and plans again)
async function save() {
  const st = $('saveStatus');
  st.className = 'muted';
  st.textContent = 'Saving...';
  state.dryRun = $('dryRun').checked;
  state.notifyEmail = $('notifyEmail').value.trim();
  await chrome.storage.local.set({ settings: state });
  if (state.bookings.some(b => b.group && b.group.me < 0)) {
    st.className = 'bad';
    st.textContent = 'Saved on this computer. Choose which person you are in the group, then Save again.';
    return;
  }
  try {
    const reply = await callScript('settings', { settings: settingsForScript() });
    await chrome.storage.local.set({ lastStatus: reply });
    const next = reply.upcoming && reply.upcoming[0];
    st.className = 'good';
    st.textContent = 'Saved. ' + (reply.dryRun ? 'Practice mode is ON (nothing is really booked). ' : 'LIVE: rooms will really be booked. ') +
      (next ? 'Next search: ' + next.releaseAt + ' for ' + next.date + '. ' : '') +
      'If today still has time left, it searches today within a minute and emails you.';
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

// # Settings saved by older versions (which had room lists and lengths) keep only what's still used
function upgrade(b) {
  const start = /^\d{2}:00$/.test(b.start || '') && Number(b.start.slice(0, 2)) + HOURS <= 24 ? b.start : '20:00';
  const group = b.group && Array.isArray(b.group.members)
    ? { members: b.group.members, me: typeof b.group.me === 'number' ? b.group.me : -1, start: b.group.start || '06:00' } : null;
  const dates = Array.isArray(b.dates) ? b.dates : [];
  return {
    id: b.id || crypto.randomUUID(), enabled: b.enabled !== false,
    when: b.when || (dates.length ? 'dates' : 'weekly'),
    days: Array.isArray(b.days) ? b.days : [], dates: dates, start: start, group: group
  };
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
