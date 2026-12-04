// # The settings page: choose which days and what time, then send it to your Apps Script.
// # Rooms are not chosen here: the script always searches every Moffitt 4-person room,
// # 4th floor first (opens 12:00 AM that day), then the 5th floor. Never the 8-person rooms.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = 2;   // # every booking is 2 hours (Moffitt's limit per person per day)
const $ = (id) => document.getElementById(id);
const copy = (x) => JSON.parse(JSON.stringify(x));

const MAX_TIMES = 6;   // # up to 6 times, in order of preference

// # A new booking: weekdays, 8 to 10 PM, with the 1-hour backup on
function newBooking() {
  return { id: crypto.randomUUID(), enabled: true, when: 'weekly', days: [1, 2, 3, 4, 5], dates: [], times: ['20:00'], allowOneHour: true, group: null };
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

// # A group member's name for display ("Person 2" until a name is typed)
function memName(g, k) { return (g.members[k] && g.members[k].name.trim()) || 'Person ' + (k + 1); }
// # The "I am" choices
function meOptions(g) {
  return `<option value="-1" ${g.me < 0 ? 'selected' : ''}>Choose yourself...</option>` +
    g.members.map((m, k) => `<option value="${k}" ${g.me === k ? 'selected' : ''}>${esc(memName(g, k))}</option>`).join('');
}
// # Who goes when, for one start time: "6-8 PM You, 8-10 PM Catherine"
function turnsText(g, start) {
  return g.members.map((m, k) => niceHour(addHours(start, k * HOURS)).replace(':00', '') + '-' + niceHour(addHours(start, (k + 1) * HOURS)).replace(':00', '') + ' ' +
    (k === g.me ? 'you' : memName(g, k))).join(', ');
}
function scheduleHtml(g) {
  return g.starts.map((st, k) => `<li>${k === 0 ? '<b>Plan A</b>' : 'Backup ' + String.fromCharCode(65 + k)}: ${esc(turnsText(g, st))}</li>`).join('') +
    (g.me < 0 ? '<li class="bad">Choose which person you are before saving.</li>' : '');
}
// # Group start choices that let every 2-hour turn end by midnight
function groupStartOptions(g, selected) {
  let html = '';
  for (let h = 0; h + HOURS * g.members.length <= 24; h++) {
    const v = String(h).padStart(2, '0') + ':00';
    html += `<option value="${v}" ${v === selected ? 'selected' : ''}>${niceHour(v)}</option>`;
  }
  return html;
}
// # Keep every group start time early enough that the last turn ends by midnight
function fitStarts(g) {
  const latest = 24 - HOURS * g.members.length;
  g.starts = [...new Set(g.starts.map(t => Number(t.slice(0, 2)) > latest ? String(latest).padStart(2, '0') + ':00' : t))];
}
// # Update just those parts in place, so typing a name never redraws the page (which would steal your cursor)
function refreshGroup(i) {
  const card = $('bookings').children[i], g = state.bookings[i].group;
  if (!card || !g) return;
  card.querySelector('[data-g=me]').innerHTML = meOptions(g);
  card.querySelector('[data-status=schedule]').innerHTML = scheduleHtml(g);
  card.querySelector('[data-status=title]').textContent = groupTitle(g);
}
// # The card's heading for a group: "With Catherine: 6-8 PM you, 8-10 PM Catherine"
function groupTitle(g) {
  const others = g.members.map((m, k) => k === g.me ? null : memName(g, k)).filter(Boolean);
  return 'With ' + others.join(', ') + ': ' + turnsText(g, g.starts[0]);
}

// # The search order in words, e.g. "Tries 5-7 PM, then 8-10 PM, then 1 hour: 5-6, 6-7, 8-9, 9-10 PM.
// # Each one: any 4th floor room first, then any 5th floor room."
function orderText(b) {
  const two = b.times.map(t => niceHour(t) + '-' + niceHour(addHours(t, HOURS)));
  const one = [];
  b.times.forEach(t => [t, addHours(t, 1)].forEach(x => { const n = niceHour(x) + '-' + niceHour(addHours(x, 1)); if (!one.includes(n)) one.push(n); }));
  return 'Search order: ' + two.join(', then ') + (b.allowOneHour ? ', then 1 hour: ' + one.join(', ') : '') +
    '. For each, any 4th floor room first, then any 5th floor room.';
}

// # One booking card: on/off, days or dates, times (or the friends' plan)
function bookingHtml(b, i) {
  const g = b.group;
  const daysHtml = b.when !== 'dates'
    ? `<div class="days">${DAY_NAMES.map((d, k) => `<label class="inline"><input type="checkbox" data-day="${k}" ${b.days.includes(k) ? 'checked' : ''}> ${d}</label>`).join('')}</div>`
    : `<div class="row"><input type="date" data-new="date" style="width:auto"> <button class="small" data-act="addDate">Add date</button>
         <span class="muted">or from</span> <input type="date" data-new="from" style="width:auto"> <span class="muted">to</span> <input type="date" data-new="to" style="width:auto"> <button class="small" data-act="addRange">Add range</button></div>
       <p>${b.dates.length ? b.dates.map((d, k) => `<span class="chip">${esc(niceDate(d))} <button class="small" data-act="removeDate" data-k="${k}" aria-label="Remove ${esc(d)}">&times;</button></span>`).join(' ') : '<span class="muted">No dates yet.</span>'}</p>`;
  // # Your times in order: the 1st is tried first; the rest are backups
  const timeHtml = g ? '' : `
    <label>Times, in order of preference (2 hours each)</label>
    <ol class="times">${b.times.map((t, k) => `<li><div class="row">
      <select data-time="${k}" style="width:auto" aria-label="Choice ${k + 1}">${slotOptions(t)}</select>
      <span class="muted">${k === 0 ? 'first choice' : 'backup ' + k}</span>
      <button class="small" data-act="timeUp" data-k="${k}" ${k === 0 ? 'disabled' : ''} aria-label="Move up">&uarr;</button>
      <button class="small" data-act="timeDown" data-k="${k}" ${k === b.times.length - 1 ? 'disabled' : ''} aria-label="Move down">&darr;</button>
      ${b.times.length > 1 ? `<button class="small" data-act="timeRemove" data-k="${k}" aria-label="Remove">&times;</button>` : ''}
    </div></li>`).join('')}</ol>
    ${b.times.length < MAX_TIMES ? '<button class="small" data-act="timeAdd">+ Add a backup time</button>' : ''}
    <div style="margin-top:8px"><label class="inline"><input type="checkbox" data-f="allowOneHour" ${b.allowOneHour ? 'checked' : ''}>
      If no 2-hour slot is free at any of these times, book 1 hour instead</label></div>
    <p class="muted">${esc(orderText(b))}</p>`;
  const groupHtml = !g ? '' : `
    <div class="panel" style="margin:8px 0">
      <div class="info">
        <b>How it works:</b> Berkeley lets each person book 2 hours a day. So you take turns: you book your 2 hours from your account,
        your friend books the next 2 hours from theirs, <b>in the same room</b>.<br>
        <b>Same room:</b> at midnight both of your scripts search at the same moment and pick the same room
        (the first one where <i>everyone's</i> turns are free). If a friend already booked, yours joins their room.
        Each booking also sends a calendar invite to the others.
      </div>
      <label>Step 1. Who's in the group (in turn order)</label>
      <table style="width:100%">${g.members.map((m, k) => `<tr>
        <td>${k + 1}.</td>
        <td><input type="text" data-mem="name" data-k="${k}" value="${esc(m.name)}" placeholder="${k === 0 ? 'First name' : 'Friend\'s first name'}"></td>
        <td><input type="email" data-mem="email" data-k="${k}" value="${esc(m.email)}" placeholder="email@berkeley.edu"></td>
        <td><button class="small" data-act="memRemove" data-k="${k}" ${g.members.length <= 2 ? 'disabled' : ''} aria-label="Remove person">&times;</button></td></tr>`).join('')}</table>
      <button class="small" data-act="memAdd" ${g.members.length >= 8 ? 'disabled' : ''}>+ Add another friend</button>
      <div class="row" style="margin-top:8px">
        <div class="grow"><label>Which one are you?</label><select data-g="me">${meOptions(g)}</select></div>
      </div>
      <label style="margin-top:8px">Step 2. When the first turn starts (backups are tried if no room fits)</label>
      <ol class="times">${g.starts.map((t, k) => `<li><div class="row">
        <select data-gstart="${k}" style="width:auto" aria-label="Plan ${k + 1} start">${groupStartOptions(g, t)}</select>
        <button class="small" data-act="gUp" data-k="${k}" ${k === 0 ? 'disabled' : ''} aria-label="Move up">&uarr;</button>
        <button class="small" data-act="gDown" data-k="${k}" ${k === g.starts.length - 1 ? 'disabled' : ''} aria-label="Move down">&darr;</button>
        ${g.starts.length > 1 ? `<button class="small" data-act="gRemove" data-k="${k}" aria-label="Remove">&times;</button>` : ''}
      </div></li>`).join('')}</ol>
      ${g.starts.length < MAX_TIMES ? '<button class="small" data-act="gAdd">+ Add a backup start time</button>' : ''}
      <ul class="muted" data-status="schedule" style="margin-top:6px">${scheduleHtml(g)}</ul>
      <label style="margin-top:8px">Step 3. Send your friends the invite (this also saves)</label>
      <button class="small" data-act="copyCode">Save and copy invite for friends</button> <span class="muted" data-status="code"></span>
      <p class="muted">Keep everyone's names spelled the same on every computer: that's how the scripts recognise each other's bookings.</p>
    </div>`;
  return `
    <div class="row">
      <span class="slot grow" data-status="title">${g ? esc(groupTitle(g)) : esc(niceHour(b.times[0]) + ' to ' + niceHour(addHours(b.times[0], HOURS))) + (b.times.length > 1 ? ' <span class="muted">+ ' + (b.times.length - 1) + ' backup' + (b.times.length > 2 ? 's' : '') + '</span>' : '')}</span>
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
  if (d.time !== undefined) { b.times[Number(d.time)] = el.value; if (isChange) render(); return; }
  if (d.mem) { b.group.members[Number(d.k)][d.mem] = el.value; refreshGroup(i); return; }
  if (d.g === 'me') { b.group.me = Number(el.value); refreshGroup(i); return; }
  if (d.gstart !== undefined) { b.group.starts[Number(d.gstart)] = el.value; if (isChange) render(); return; }
  const f = d.f;
  if (!f) return;
  if (f === 'enabled') { b.enabled = el.checked; if (isChange) render(); return; }
  if (f === 'when') { b.when = el.value; if (isChange) render(); return; }
  if (f === 'allowOneHour') { b.allowOneHour = el.checked; if (isChange) render(); return; }
  if (f === 'isGroup') {
    // # Start with 2 people (you and one friend), you go first, starting at your first-choice time
    b.group = el.checked ? { members: [{ name: '', email: '' }, { name: '', email: '' }], me: 0, starts: [b.times[0]] } : null;
    if (b.group) fitStarts(b.group);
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
  const swap = (a, c) => { [b.times[a], b.times[c]] = [b.times[c], b.times[a]]; };
  if (act === 'timeUp') { swap(k, k - 1); return render(); }
  if (act === 'timeDown') { swap(k, k + 1); return render(); }
  if (act === 'timeRemove') { b.times.splice(k, 1); return render(); }
  if (act === 'timeAdd') {
    // # Suggest the next free 2-hour slot after your last choice
    let next = addHours(b.times[b.times.length - 1], HOURS);
    if (Number(next.slice(0, 2)) + HOURS > 24) next = '08:00';
    b.times.push(next);
    return render();
  }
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
    fitStarts(b.group);
    return render();
  }
  if (act === 'memRemove') {
    b.group.members.splice(k, 1);
    if (b.group.me === k) b.group.me = -1; else if (b.group.me > k) b.group.me--;
    return render();
  }
  const gswap = (a, c) => { [b.group.starts[a], b.group.starts[c]] = [b.group.starts[c], b.group.starts[a]]; };
  if (act === 'gUp') { gswap(k, k - 1); return render(); }
  if (act === 'gDown') { gswap(k, k + 1); return render(); }
  if (act === 'gRemove') { b.group.starts.splice(k, 1); return render(); }
  if (act === 'gAdd') {
    // # Suggest the hour before your last start time (or the latest one that still fits)
    const last = b.group.starts[b.group.starts.length - 1];
    let next = addHours(last, -1);
    if (Number(next.slice(0, 2)) < 0 || b.group.starts.includes(next)) next = '08:00';
    b.group.starts.push(next);
    fitStarts(b.group);
    return render();
  }
  if (act === 'copyCode') {
    const out = card.querySelector('[data-status=code]');
    const problem = groupProblem(b.group);
    if (problem) { out.className = 'bad'; out.textContent = problem; return; }
    // # Save first, so your own script has the same group plan your friends get
    // # (on Dec 4 an invite was sent before saving, and the two scripts booked different rooms)
    out.className = 'muted'; out.textContent = 'Saving first...';
    if (!(await save())) { out.className = 'bad'; out.textContent = 'Not copied: saving failed (see the message next to Save). Fix that, then copy again.'; return; }
    // # The invite carries this plan plus who sent it, so a friend in a 2-person group is picked automatically
    const shared = Object.assign(copy(b), { id: undefined, enabled: true, plan: b.plan || b.id });
    shared.from = b.group.me;
    shared.group.me = -1;
    const code = 'LBGROUP:' + btoa(unescape(encodeURIComponent(JSON.stringify(shared))));
    const others = b.group.members.filter((m, j) => j !== b.group.me).map(m => m.name.trim()).join(' and ');
    const text = 'Hey ' + others + '! Join my Library Booker group so we book the same Moffitt room.\n' +
      '1. Open Library Booker settings (click the extension, then Settings).\n' +
      '2. Under "2. When to book", open "Join a friend\'s group", paste this whole message, and click Join.\n' +
      '3. Untick "Practice mode" (section 3) so it books for real, then click Save.\n\n' + code;
    await navigator.clipboard.writeText(text);
    out.className = 'good';
    out.textContent = 'Copied! Paste it into a text to ' + others + '.';
  }
}

// # Anything that would stop a group plan from saving, in words (or '' if it's fine)
function groupProblem(g) {
  if (g.members.some(m => !m.name.trim())) return 'Type everyone\'s name first.';
  if (new Set(g.members.map(m => m.name.trim().toLowerCase())).size < g.members.length) return 'Two people have the same name. Add a last initial.';
  if (g.me < 0) return 'Choose which one you are first.';
  return '';
}

// # Join a friend's group from the invite they sent (the whole text message works, not just the code)
function joinGroup() {
  const out = $('joinStatus');
  let b, from;
  try {
    const m = $('joinCode').value.match(/LBGROUP:([A-Za-z0-9+/=]+)/);
    const raw = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    b = upgrade(raw);
    if (!b.group) throw new Error('bad');
    from = typeof raw.from === 'number' ? raw.from : -1;
    b.plan = raw.plan || null;
  } catch (e) {
    out.className = 'bad';
    out.textContent = 'That doesn\'t look like a group invite. Ask your friend to click "Save and copy invite for friends" again and resend it.';
    return;
  }
  b.id = crypto.randomUUID();
  // # In a group of 2, you're whoever didn't send the invite. In bigger groups, you pick below.
  b.group.me = (from >= 0 && b.group.members.length === 2) ? 1 - from : -1;
  // # Joining the same invite again (say, after your friend changed the time) replaces the old copy
  const old = state.bookings.findIndex(x => x.group && x.plan && x.plan === b.plan);
  if (old >= 0) { b.id = state.bookings[old].id; if (b.group.me < 0) b.group.me = state.bookings[old].group.me; state.bookings[old] = b; }
  else {
    // # A brand-new install has one untouched default schedule: the group replaces it
    const lone = state.bookings.length === 1 && !state.bookings[0].group && JSON.stringify(Object.assign({}, state.bookings[0], { id: 0 })) === JSON.stringify(Object.assign(newBooking(), { id: 0 }));
    if (lone && !state.saved) state.bookings = [b]; else state.bookings.push(b);
  }
  // # Your own schedules on the same days would use up your 2 hours first, so switch them off (you can turn them back on)
  const turnedOff = [];
  state.bookings.forEach(x => {
    if (x === b || x.group || !x.enabled) return;
    const clash = b.when === 'dates' ? b.dates.some(d => x.when === 'dates' ? x.dates.includes(d) : x.days.includes(new Date(d + 'T12:00:00Z').getUTCDay()))
      : (x.when === 'dates' ? x.dates.some(d => b.days.includes(new Date(d + 'T12:00:00Z').getUTCDay())) : x.days.some(d => b.days.includes(d)));
    if (clash) { x.enabled = false; turnedOff.push(x); }
  });
  render();
  $('joinCode').value = '';
  const sender = from >= 0 ? memName(b.group, from) : 'your friend';
  if (b.group.me >= 0) {
    out.className = 'good';
    out.textContent = 'Joined ' + sender + '\'s group as ' + memName(b.group, b.group.me) + ' (' + turnsText(b.group, b.group.starts[0]) + '). ' +
      (turnedOff.length ? 'Your own schedule for the same days was switched off so it doesn\'t use up your 2 hours. ' : '') + 'Now click Save.';
  } else {
    // # Bigger group: one button per person, so picking yourself is one click
    out.className = '';
    out.innerHTML = 'Joined ' + esc(sender) + '\'s group. Which one are you? ' +
      b.group.members.map((mm, k) => k === from ? '' : `<button class="small" data-pick="${k}">${esc(memName(b.group, k))}</button>`).join(' ');
    out.onclick = (e) => {
      const k = e.target.dataset.pick;
      if (k === undefined) return;
      b.group.me = Number(k);
      render();
      out.onclick = null;
      out.className = 'good';
      out.textContent = 'You\'re ' + memName(b.group, b.group.me) + '. Now click Save.';
    };
  }
  const idx = state.bookings.indexOf(b);
  const card = $('bookings').children[idx];
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
      times: [...new Set(b.times)], start: b.times[0], allowOneHour: b.allowOneHour,
      group: b.group ? { members: b.group.members.map(m => ({ name: m.name.trim(), email: m.email.trim() })), me: b.group.me, starts: [...new Set(b.group.starts)], start: b.group.starts[0] } : null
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
  const bad = state.bookings.map(b => b.group && b.enabled ? groupProblem(b.group) : '').find(Boolean);
  if (bad) {
    st.className = 'bad';
    st.textContent = 'Saved on this computer, but not sent yet. Group plan: ' + bad;
    return false;
  }
  try {
    const reply = await callScript('settings', { settings: settingsForScript() });
    state.saved = true;
    await chrome.storage.local.set({ lastStatus: reply, settings: state });
    const next = reply.upcoming && reply.upcoming[0];
    st.className = 'good';
    st.textContent = 'Saved. ' + (reply.dryRun ? 'Practice mode is ON (nothing is really booked). ' : 'LIVE: rooms will really be booked. ') +
      (next ? 'Next search: ' + next.releaseAt + ' for ' + next.date + '. ' : '') +
      'If today still has time left, it searches today within a minute and emails you.';
    return true;
  } catch (e) {
    st.className = 'bad';
    st.textContent = 'Saved on this computer, but the script said: ' + e.message;
    return false;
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
  const ok = (t) => /^\d{2}:00$/.test(t || '') && Number(t.slice(0, 2)) + HOURS <= 24;
  let times = (Array.isArray(b.times) ? b.times : [b.start]).filter(ok);
  if (!times.length) times = ['20:00'];
  const g = b.group;
  const group = g && Array.isArray(g.members)
    ? { members: g.members.map(m => ({ name: String(m.name || ''), email: String(m.email || '') })), me: typeof g.me === 'number' ? g.me : -1,
        starts: (Array.isArray(g.starts) && g.starts.length ? g.starts : [g.start || '18:00']).filter(t => /^\d{2}:00$/.test(t)) } : null;
  if (group) { if (!group.starts.length) group.starts = ['18:00']; fitStarts(group); }
  const dates = Array.isArray(b.dates) ? b.dates : [];
  return {
    id: b.id || crypto.randomUUID(), plan: b.plan || null, enabled: b.enabled !== false,
    when: b.when || (dates.length ? 'dates' : 'weekly'),
    days: Array.isArray(b.days) ? b.days : [], dates: dates, times: times, allowOneHour: b.allowOneHour !== false, group: group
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
