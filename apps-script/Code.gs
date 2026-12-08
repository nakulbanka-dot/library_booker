// # ============================================================================
// # library_booker: the Apps Script engine
// # Runs in YOUR Google account. Books Berkeley LibCal study rooms the moment
// # they open, adds them to your Google Calendar, and emails you the result.
// # No AI, no API keys, no paid services. Paste this whole file into Code.gs.
// # How LibCal works is written up in docs/libcal-requests.md in the repo.
// # ============================================================================

// # Version number: shown in the extension and in emails. Bump it on every change.
// # Version number: shown in the extension and in emails. Bump it on every change.
const VERSION = '0.5.2';

// # Fixed facts about Berkeley's LibCal site
const LIBCAL = 'https://berkeley.libcal.com';
const TZ = 'America/Los_Angeles';
// # Websites whose login cookies we keep. libauth.com is Springshare's login service.
const COOKIE_HOSTS = ['berkeley.libcal.com', 'libauth.com'];
// # If a request gets sent to one of these, the saved login has expired and a human must log in.
const LOGIN_HOSTS = ['shib.berkeley.edu', 'auth.berkeley.edu'];

// # WHERE TO BOOK: every Moffitt 4-person study room, in the order we search.
// # 1. The 4th floor opens at 12:00 AM on the day itself, so we search it right at midnight.
// # 2. If no 4th floor room has your 2 hours free, we search the 5th floor straight away
// #    (the 5th floor opens days earlier, so it's always open by then).
// # Within a floor, rooms are tried top to bottom. The 4th floor goes from the quiet end of the hall:
// # Warbler 435, then Tern 433, then Quail 431, and only then Goldeneye 411 and Egret 409.
// # (Room numbers are from LibCal's 4th floor page, checked 2026-12-07.)
// # The 8-person rooms (Van Houten 415 and 417) are not on this list, so they are never booked.
const MOFFITT_ROOMS = [
  { name: 'Moffitt 4th floor', pagePath: '/reserve/moffitt-4', lid: 8868, gid: 16363,
    rooms: [['Warbler', 62882], ['Tern', 62881], ['Quail', 62880], ['Goldeneye', 62879], ['Egret', 62878]].map(x => ({ eid: x[1], name: x[0] })) },
  { name: 'Moffitt 5th floor', pagePath: '/reserve/moffitt-5', lid: 8868, gid: 16366,
    rooms: [['Hemlock', 62886], ['Ironwood', 62887], ['Juniper', 62888], ['Laurel', 62889], ['Mesquite', 62890], ['Palm', 62891], ['Redwood', 62892], ['Tamarack', 62893]].map(x => ({ eid: x[1], name: x[0] })) }
];
// # Bookings are 2 hours (Moffitt's limit is 2 hours per person per day).
// # If no 2-hour slot is free at any of your times, it can book 1 hour instead (you choose in Settings).
const BOOKING_HOURS = 2;
const MAX_TIMES = 6;   // # up to 6 times, in order of preference

// # Politeness and timing limits at release time
const MAX_TRIES = 10;        // # at most 10 tries in total (both floors)...
const TRY_GAP_MS = 300;      // # ...about 300 ms apart (about 5 seconds in total)
const CATCHUP_TRIES = 3;     // # a day that is already open gets just 3 tries
const WAKE_EARLY_MIN = 4;    // # wake up 4 minutes before midnight
const REMINDER_AFTER_H = 4;  // # one reminder email, 4 hours after the first "please log in" email


// # ============================================================================
// # FUNCTIONS YOU RUN BY HAND (pick one in the toolbar dropdown, then click Run)
// # ============================================================================

// # Run after pasting the code: asks Google for permissions, sets up the daily timers,
// # and plans tonight right away (it also clears out alarms left by older versions).
function setup() {
  ensureTriggers_();
  deleteTriggersFor_('releaseFinderTick');
  const tz = Session.getScriptTimeZone();
  Logger.log('Daily timers are set. Version ' + VERSION + '.');
  if (getSettings_().bookings.some(b => b.enabled)) {
    resetSchedule_();
    planner({ loud: true });
    logSchedule_();
    Logger.log('Practice mode is ' + (getSettings_().dryRun ? 'ON (nothing will really be booked).' : 'OFF (rooms will really be booked).'));
  } else {
    Logger.log('No bookings saved yet. Open the extension\'s Settings and click Save.');
  }
  Logger.log('Project time zone: ' + tz + (tz === TZ ? ' (good)' : ' -> please change it to America/Los_Angeles in Project Settings'));
}

// # Am I logged in? Uses the login the Chrome extension sent. Logs "LOGGED IN" or "LOGGED OUT".
function testLogin() {
  const jar = getJar_();
  if (!Object.keys(jar).length) { Logger.log('No LibCal login saved yet. Log into LibCal in Chrome with the extension installed.'); return; }
  const ok = checkSession_(jar);
  saveJar_(jar);
  Logger.log(ok === true ? 'LOGGED IN: the saved login works from Google\'s servers.'
    : ok === false ? 'LOGGED OUT: log into berkeley.libcal.com in Chrome again (the extension sends the new login).'
    : 'Could not tell right now (see the line above). Try again in a few minutes.');
}

// # Lists which 4-person rooms have your 2 hours free today, on each floor.
function testFindSlots() {
  logFreeRooms_(firstBooking_());
}
// # Logs which 4-person rooms are free right now for each of a booking's choices, in search order
function logFreeRooms_(b) {
  const jar = getJar_();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  Logger.log('Today ' + today + '. Free 4-person rooms for each of your choices, in order:');
  const grids = MOFFITT_ROOMS.map(src => getGrid_(src, today, addDaysYmd_(today, 1), jar));
  choices_(b, 2, null).forEach(c => {
    MOFFITT_ROOMS.forEach((src, fi) => {
      const free = src.rooms.filter(r => pickRoom_(b, src, grids[fi], today, src.rooms.filter(x => x !== r).map(x => x.eid), null, c.start, c.hours).room);
      Logger.log('  ' + slotName_(c) + ', ' + src.name + ': ' + (free.map(r => r.name).join(', ') || 'none'));
    });
  });
  saveJar_(jar);
}

// # Runs the whole search RIGHT NOW for today, as practice (never books), and emails you the result.
function testDryRunNow() {
  const b = firstBooking_();
  runRelease_({ key: 'test', bookingId: b.id, date: fmt_(new Date(), 'yyyy-MM-dd'), releaseAt: Date.now(), forceDryRun: true, catchUp: true, loud: true });
  Logger.log('Done. Check the log above and your email.');
}

// # Practice test of backup times, RIGHT NOW, for today. Never books, and doesn't touch your saved settings.
// # Edit TIMES to try others (24-hour clock, first choice first). It logs what's free, then emails what it would book.
function testBackupTimesNow() {
  const TIMES = ['21:00', '20:00'];   // # 9-11 PM first, then 8-10 PM; then the 1-hour backups
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const b = cleanSettings_({ bookings: [{ id: 'test-backup-times', days: [], dates: [today], times: TIMES, allowOneHour: true }] }).bookings[0];
  logFreeRooms_(b);
  const r = runRelease_({ key: 'test', booking: b, bookingId: b.id, date: today, releaseAt: Date.now(), forceDryRun: true, catchUp: true, loud: true });
  Logger.log('Done. Check your email too.');
  return r;
}

// # Checks that Calendar and email permissions work: adds a 15-minute test event tomorrow and emails you.
function testCalendarAndEmail() {
  const tomorrow = addDaysYmd_(fmt_(new Date(), 'yyyy-MM-dd'), 1);
  const ev = CalendarApp.getDefaultCalendar().createEvent('library_booker test event (delete me)',
    laDate_(tomorrow, '12:00'), laDate_(tomorrow, '12:15'));
  ev.addPopupReminder(20);
  sendMail_('Test email', 'If you can read this, result emails work. A test event was added to your calendar for tomorrow at noon; delete it.');
  Logger.log('Test event created and email sent.');
}

// # Logs everything the extension's popup would show.
function showStatus() {
  Logger.log(JSON.stringify(status_(), null, 2));
}


// # ============================================================================
// # SETTINGS: what to book. They come from the Chrome extension's settings page.
// # A booking is just: which days, and what time. Rooms are always MOFFITT_ROOMS above.
// # ============================================================================

// # Default settings. Practice mode is ON until you switch it off in the extension.
const DEFAULT_SETTINGS = { dryRun: true, notifyEmail: '', bookings: [] };
// # Bump this when the shape of saved settings changes, so old saved settings get tidied once
const SETTINGS_SHAPE = 5;

// # Read the saved settings. Settings saved by an older version are tidied once and saved back,
// # so the nightly run keeps working right after you paste in a new version.
function getSettings_() {
  const saved = getJson_('SETTINGS', {});
  if (Array.isArray(saved.bookings) && saved.shape !== SETTINGS_SHAPE) {
    try {
      const tidy = cleanSettings_(saved);
      setJson_('SETTINGS', tidy);
      return Object.assign({}, DEFAULT_SETTINGS, tidy);
    } catch (e) { Logger.log('Could not update the saved settings: ' + e.message); }
  }
  return Object.assign({}, DEFAULT_SETTINGS, saved);
}

// # Check settings from the extension before saving them, so a typo can't break the nightly run.
// # Room lists sent by older extensions are ignored: rooms always come from MOFFITT_ROOMS.
function cleanSettings_(s) {
  if (!s || !Array.isArray(s.bookings)) throw new Error('Settings must include a list of bookings');
  const out = { shape: SETTINGS_SHAPE, dryRun: s.dryRun !== false, notifyEmail: String(s.notifyEmail || '').trim(), bookings: [] };
  const hm = /^\d{2}:\d{2}$/, ymd = /^\d{4}-\d{2}-\d{2}$/;
  s.bookings.forEach((b, i) => {
    const name = 'Booking ' + (i + 1);
    const dates = (Array.isArray(b.dates) ? b.dates : []).map(String).filter(d => ymd.test(d)).sort();
    const days = (Array.isArray(b.days) ? b.days : []).map(Number).filter(d => d >= 0 && d <= 6);
    if (!dates.length && !days.length) throw new Error(name + ': choose days of the week or specific dates');

    // # Group booking: friends take back-to-back 2-hour turns, each from their own account
    let group = null, start = b.start, times = [];
    if (b.group && Array.isArray(b.group.members) && b.group.members.length) {
      const g = b.group;
      const members = g.members.map(m => ({ name: String(m.name || '').trim().slice(0, 40), email: String(m.email || '').trim().slice(0, 100) }));
      if (members.length < 2 || members.length > 8) throw new Error(name + ': a group needs 2 to 8 people');
      if (members.some(m => !m.name)) throw new Error(name + ': every group member needs a name');
      if (members.some(m => m.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email))) throw new Error(name + ': one of the group emails looks wrong');
      const me = Number(g.me);
      if (!(me >= 0 && me < members.length)) throw new Error(name + ': choose which group member you are');
      // # The group's start times, in order of preference (the 1st is tried first, the rest are backups)
      let starts = (Array.isArray(g.starts) && g.starts.length ? g.starts : [g.start]).map(String);
      starts.forEach(t => {
        if (!hm.test(t)) throw new Error(name + ': group start time must look like 06:00');
        if (Number(t.slice(0, 2)) + BOOKING_HOURS * members.length > 24) throw new Error(name + ': the group plan starting ' + niceTime_(t) + ' can\'t run past midnight');
      });
      starts = starts.filter((t, k) => starts.indexOf(t) === k).slice(0, MAX_TIMES);
      group = { members: members, me: me, blockHours: BOOKING_HOURS, start: starts[0], starts: starts };
      // # My own turn for each start time: person 1 goes first, person 2 next, and so on
      times = starts.map(t => addHoursHm_(t, me * BOOKING_HOURS));
      start = times[0];
    } else {
      // # Your times, in order of preference (older settings had just one "start")
      times = (Array.isArray(b.times) && b.times.length ? b.times : [b.start]).map(String);
      times.forEach(t => {
        if (!hm.test(t)) throw new Error(name + ': each time must look like 20:00');
        if (Number(t.slice(0, 2)) + BOOKING_HOURS > 24) throw new Error(name + ': 2 hours from ' + niceTime_(t) + ' runs past midnight');
      });
      times = times.filter((t, k) => times.indexOf(t) === k).slice(0, MAX_TIMES);
      start = times[0];
    }
    out.bookings.push({
      id: String(b.id || Utilities.getUuid()),
      enabled: b.enabled !== false,
      label: 'Moffitt study room',
      days: days, dates: dates,
      start: start, times: times, hours: BOOKING_HOURS, group: group,
      // # If no 2-hour slot is free at any of your times, book 1 hour instead (on unless you untick it)
      allowOneHour: !group && b.allowOneHour !== false,
      maxHoursPerDay: 2
    });
  });
  return out;
}

// # Everything the search will try, best first:
// #   1. each of your times as 2 hours, in your order
// #   2. if allowed, 1 hour: the first hour of each time, then its second hour, in your order
// # maxHours drops 2-hour choices when only 1 hour is left in the daily limit.
// # notBefore ('HH:mm', or null) drops choices that start too soon (for a search later in the day).
function choices_(b, maxHours, notBefore) {
  const out = [];
  const add = (start, hours, groupStart) => {
    if (hours > maxHours || (notBefore && start < notBefore)) return;
    if (!out.some(c => c.start === start && c.hours === hours)) out.push(groupStart ? { start: start, hours: hours, groupStart: groupStart } : { start: start, hours: hours });
  };
  // # A group: my turn for each of the group's start times, in the group's order (always 2 hours)
  if (b.group) {
    (b.group.starts || [b.group.start]).forEach(gs => add(addHoursHm_(gs, b.group.me * b.group.blockHours), b.hours, gs));
    return out;
  }
  const times = b.times && b.times.length ? b.times : [b.start];
  times.forEach(t => add(t, b.hours));
  if (b.allowOneHour) times.forEach(t => { add(t, 1); add(addHoursHm_(t, 1), 1); });
  return out;
}
// # '20:00' for 2 hours -> '8:00 PM to 10:00 PM'
function slotName_(c) { return niceTime_(c.start) + ' to ' + niceTime_(addHoursHm_(c.start, c.hours)); }

// # The whole group's time window for a date (or null for a solo booking)
function groupWindow_(b, groupStart) {
  if (!b.group) return null;
  return { start: groupStart || b.group.start, hours: b.group.blockHours * b.group.members.length };
}

// # Shortcuts used by the test functions
function firstBooking_() {
  const b = getSettings_().bookings.find(x => x.enabled);
  if (!b) throw new Error('No bookings saved yet. Add one in the Chrome extension\'s settings page and click Save.');
  return b;
}
function roomName_(src, eid) {
  const r = src.rooms.find(x => String(x.eid) === String(eid));
  return r ? r.name : ('room ' + eid);
}


// # ============================================================================
// # SAVED DATA: Script Properties are private storage that only this script can read.
// # ============================================================================

// # Read and write small values in Script Properties
function props_() { return PropertiesService.getScriptProperties(); }
function getJson_(key, fallback) {
  const v = props_().getProperty(key);
  if (!v) return fallback;
  try { return JSON.parse(v); } catch (e) { return fallback; }
}
function setJson_(key, value) { props_().setProperty(key, JSON.stringify(value)); }

// # The "already booked" list: once a booking succeeds for a date, no other page or retry tries again
function bookedFor_(bookingId, date) { return getJson_('BOOKED', {})[bookingId + '|' + date] || null; }
function markBooked_(bookingId, date, info) {
  const all = getJson_('BOOKED', {});
  const cutoff = addDaysYmd_(fmt_(new Date(), 'yyyy-MM-dd'), -3);
  Object.keys(all).forEach(k => { if (k.split('|')[1] < cutoff) delete all[k]; });
  all[bookingId + '|' + date] = info;
  setJson_('BOOKED', all);
}


// # ============================================================================
// # TIME: everything at the library happens in Pacific time
// # ============================================================================

// # Format a moment in Pacific time, e.g. fmt_(date, 'yyyy-MM-dd HH:mm')
function fmt_(date, pattern) { return Utilities.formatDate(date, TZ, pattern); }

// # Turn a Pacific wall-clock time ('2026-12-08', '14:00') into a real moment, handling daylight saving
function laDate_(ymd, hm) {
  const p = ymd.split('-').map(Number), t = hm.split(':').map(Number);
  const wanted = Date.UTC(p[0], p[1] - 1, p[2], t[0], t[1]);
  let guess = new Date(wanted);
  for (let i = 0; i < 2; i++) {
    const shown = Date.parse(fmt_(guess, "yyyy-MM-dd'T'HH:mm:00") + 'Z');
    guess = new Date(guess.getTime() + (wanted - shown));
  }
  return guess;
}

// # Calendar-date math that ignores time zones: addDaysYmd_('2026-12-30', 3) -> '2027-01-02'
function addDaysYmd_(ymd, n) {
  const p = ymd.split('-').map(Number);
  return Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)), 'UTC', 'yyyy-MM-dd');
}
// # Day of the week for a date: 0 = Sunday ... 6 = Saturday
function dayOfWeek_(ymd) {
  const p = ymd.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}
// # Add whole hours to '14:00' -> '16:00' (24:00 means midnight at the end of the day)
function addHoursHm_(hm, h) {
  const t = hm.split(':').map(Number);
  return ('0' + (t[0] + h)).slice(-2) + ':' + ('0' + t[1]).slice(-2);
}
// # '14:00' + 2 hours as a LibCal timestamp; 24:00 becomes 00:00 the next day
function libcalTime_(dateYmd, hm) {
  if (hm.slice(0, 2) === '24') return addDaysYmd_(dateYmd, 1) + ' 00:00:00';
  return dateYmd + ' ' + hm + ':00';
}
// # Show '14:00' as '2:00 PM'
function niceTime_(hm) {
  const h = Number(hm.slice(0, 2)) % 24;
  return ((h % 12) || 12) + ':' + hm.slice(3, 5) + (h < 12 ? ' AM' : ' PM');
}

// # Which dates should this booking try for, from today up to lookAheadDays later?
function targetDates_(b, today, lookAheadDays) {
  if (b.dates && b.dates.length) return b.dates.filter(d => d >= today && d <= addDaysYmd_(today, lookAheadDays));
  const out = [];
  for (let k = 0; k <= lookAheadDays; k++) {
    const d = addDaysYmd_(today, k);
    if (b.days.indexOf(dayOfWeek_(d)) >= 0) out.push(d);
  }
  return out;
}


// # ============================================================================
// # LOGIN COOKIES: the "wristband" the extension copies from Chrome. Never logged, never emailed.
// # ============================================================================

// # Read and save the cookie jar: { 'berkeley.libcal.com': {name: value}, 'libauth.com': {...} }
function getJar_() { return getJson_('COOKIES', {}); }
function saveJar_(jar) { setJson_('COOKIES', jar); }

// # Which saved website a host belongs to ('berkeley.libcal.com', 'libauth.com', or none)
function hostKey_(host) {
  return COOKIE_HOSTS.find(h => host === h || host.endsWith('.' + h)) || null;
}

// # Build the "Cookie:" header for one website
function cookieHeader_(jar, host) {
  const set = jar[hostKey_(host)] || {};
  return Object.keys(set).map(k => k + '=' + set[k]).join('; ');
}

// # When LibCal hands back a new or updated cookie, save it (sites often refresh cookies as you use them)
function absorbCookies_(jar, host, res) {
  const key = hostKey_(host);
  if (!key) return;
  const lines = headerAll_(res, 'Set-Cookie');
  if (!lines.length) return;
  jar[key] = jar[key] || {};
  lines.forEach(line => {
    const first = line.split(';')[0];
    const eq = first.indexOf('=');
    if (eq < 1) return;
    const name = first.slice(0, eq).trim(), value = first.slice(eq + 1).trim();
    const gone = !value || value === 'deleted' || /max-age=0/i.test(line) || /expires=[^;]*1970/i.test(line);
    if (gone) delete jar[key][name]; else jar[key][name] = value;
  });
}


// # ============================================================================
// # TALKING TO LIBCAL
// # ============================================================================

// # Read one response header (any capitalization), as a list of values
function headerAll_(res, name) {
  const h = res.getAllHeaders();
  const k = Object.keys(h).find(x => x.toLowerCase() === name.toLowerCase());
  if (!k) return [];
  return Array.isArray(h[k]) ? h[k] : [h[k]];
}

// # Turn a relative redirect ('/login') into a full address
function resolveUrl_(base, loc) {
  if (/^https?:\/\//i.test(loc)) return loc;
  const origin = base.split('/').slice(0, 3).join('/');
  if (loc.charAt(0) === '/') return origin + loc;
  return base.replace(/[^\/]*(\?.*)?$/, '') + loc;
}

// # Send one request with the right cookies. We never follow redirects automatically,
// # because a redirect to CalNet is how we notice the login has expired.
function http_(url, opts, jar) {
  opts = opts || {};
  const host = url.split('/')[2];
  const headers = Object.assign({ 'User-Agent': 'Mozilla/5.0 (library_booker ' + VERSION + ')' }, opts.headers || {});
  const ck = cookieHeader_(jar, host);
  if (ck) headers.Cookie = ck;
  const req = { method: opts.method || 'get', headers: headers, followRedirects: false, muteHttpExceptions: true };
  if (opts.form) {
    // # Forms are encoded here, by hand, into the exact text a browser sends
    // # (checked against berkeley.libcal.com on 2026-12-03), instead of leaving it to Apps Script.
    req.payload = formBody_(opts.form);
    req.contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
  }
  if (opts.payload !== undefined) req.payload = opts.payload;
  if (opts.contentType) req.contentType = opts.contentType;
  const res = UrlFetchApp.fetch(url, req);
  absorbCookies_(jar, host, res);
  return res;
}

// # Turn { start: '2026-12-09', eid: -1 } into 'start=2026-12-09&eid=-1'. Every value becomes text,
// # and nothing is left out: LibCal answers "400 Invalid Date." if the dates go missing.
function formBody_(fields) {
  return Object.keys(fields).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(fields[k]))).join('&');
}

// # Follow a chain of redirects ourselves. Stops (without visiting) if the chain heads to CalNet.
function follow_(url, jar, firstOpts) {
  let opts = firstOpts || {};
  for (let hop = 0; hop < 8; hop++) {
    const host = url.split('/')[2];
    if (LOGIN_HOSTS.indexOf(host) >= 0) return { loggedOut: true, url: url };
    const res = http_(url, opts, jar);
    const code = res.getResponseCode();
    const loc = headerAll_(res, 'Location')[0];
    if (code >= 300 && code < 400 && loc) { url = resolveUrl_(url, loc); opts = {}; continue; }
    return { res: res, url: url };
  }
  throw new Error('Too many redirects');
}

// # LibCal's short reason for an error (like "Invalid Date."), as plain text, for the result email.
// # These replies are about the request, never your login, so they're safe to email.
function shortText_(res) {
  return String(res.getContentText() || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || '(no reason given)';
}

// # Headers LibCal's own page sends with its background requests
function ajaxHeaders_(src) {
  return { 'X-Requested-With': 'XMLHttpRequest', 'Referer': LIBCAL + src.pagePath, 'Origin': LIBCAL };
}

// # Am I logged in? Open LibCal's booking page. If it sends us toward CalNet, the answer is no.
// # LibCal only looks at your login once a slot is in its booking cart. With an empty cart, the
// # booking page just answers "400 Invalid ID." whether you're logged in or not (checked 2026-12-08),
// # which is why versions before 0.5.2 always said "Working". So this check does what a person does:
// # put one unpopular slot in the cart (early morning on the 5th floor, a week out), open the booking
// # page, and see whether LibCal sends us to the login service. The final "submit booking" request is
// # never sent, so nothing is booked, and when logged in the cart is emptied again straight away.
// # Returns true (logged in) or false (logged out). Throws if it can't tell.
function isLoggedIn_(jar) {
  const src = MOFFITT_ROOMS.find(x => x.gid === 16366) || MOFFITT_ROOMS[0];
  const hdr = ajaxHeaders_(src);
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  // # 1. Find a free slot nobody is likely to want: the earliest one from 7 AM, as far ahead as is open
  let slot = null, date = null;
  for (let k = 7; k >= 1 && !slot; k--) {
    const d = addDaysYmd_(today, k);
    const free = getGrid_(src, d, addDaysYmd_(d, 1), jar)
      .filter(x => isFree_(x) && String(x.start).slice(0, 10) === d && src.rooms.some(r => String(r.eid) === String(x.itemId)))
      .sort((a, b) => ((String(a.start).slice(11, 13) < '07') - (String(b.start).slice(11, 13) < '07')) || (a.start < b.start ? -1 : 1));
    if (free.length) { slot = free[0]; date = d; }
  }
  if (!slot) throw new Error('no free slot to test the login with');
  // # 2. Put it in the cart (no login needed for this step)
  const addRes = http_(LIBCAL + '/spaces/availability/booking/add', { method: 'post', headers: hdr, form: {
    'add[eid]': String(slot.itemId), 'add[gid]': String(src.gid), 'add[lid]': String(src.lid), 'add[start]': String(slot.start).slice(0, 16), 'add[checksum]': String(slot.checksum),
    'lid': String(src.lid), 'gid': String(src.gid), 'start': date, 'end': addDaysYmd_(date, 1)
  } }, jar);
  let added;
  try { added = JSON.parse(addRes.getContentText()); } catch (e) { added = null; }
  const held = added && added.bookings && added.bookings[0];
  if (addRes.getResponseCode() !== 200 || !held) throw new Error('LibCal would not hold a test slot (HTTP ' + addRes.getResponseCode() + ': ' + shortText_(addRes) + ')');
  // # 3. Submit the times. LibCal replies with the booking page's address.
  const timesRes = http_(LIBCAL + '/ajax/space/times', { method: 'post', headers: hdr, form: {
    'patron': '', 'patronHash': '', 'returnUrl': src.pagePath,
    'bookings[0][id]': String(held.id), 'bookings[0][eid]': String(held.eid), 'bookings[0][seat_id]': String(held.seat_id || 0),
    'bookings[0][gid]': String(held.gid), 'bookings[0][lid]': String(held.lid),
    'bookings[0][start]': String(held.start).slice(0, 16), 'bookings[0][end]': String(held.end).slice(0, 16),
    'bookings[0][checksum]': String(held.checksum), 'method': '11'
  } }, jar);
  let times;
  try { times = JSON.parse(timesRes.getContentText()); } catch (e) { times = {}; }
  if (timesRes.getResponseCode() !== 200 || !times.redirect) throw new Error('LibCal did not open a test booking (HTTP ' + timesRes.getResponseCode() + ': ' + shortText_(timesRes) + ')');
  // # 4. Open the booking page. Logged out: LibCal sends us to libauth.com and on to CalNet (we stop
  // #    before CalNet). Logged in: we get the booking page, with its booking-session number.
  const page = follow_(resolveUrl_(LIBCAL + '/', times.redirect), jar);
  if (page.loggedOut) return false;
  if (hostKey_(String(page.url).split('/')[2]) === 'libauth.com') return false;   // # libauth asked for a login itself
  const m = page.res.getContentText().match(/sessionId:\s*(\d+)/);
  if (!m) throw new Error('The test booking page looked unexpected (HTTP ' + page.res.getResponseCode() + ': ' + shortText_(page.res) + ')');
  // # 5. Logged in. Empty the cart, the same way LibCal's own page does when you leave it.
  try { http_(LIBCAL + '/ajax/space/session/end', { method: 'post', headers: hdr, form: { session: m[1] } }, jar); }
  catch (e) { Logger.log('Could not empty the test cart (it empties itself in a few minutes): ' + e.message); }
  return true;
}

// # Ask LibCal for the slot grid of one booking page between two dates.
// # Checked against berkeley.libcal.com on 2026-12-01 (same fields the page itself sends).
function getGrid_(src, fromYmd, toYmd, jar) {
  const res = http_(LIBCAL + '/spaces/availability/grid', {
    method: 'post', headers: ajaxHeaders_(src),
    // # Every value is sent as plain text, exactly like LibCal's own page sends them
    form: { lid: String(src.lid), gid: String(src.gid), eid: '-1', seat: '0', seatId: '0', zone: '0',
               start: String(fromYmd), end: String(toYmd), pageIndex: '0', pageSize: '18' }
  }, jar);
  // # On an error, include LibCal's short reason (like "Invalid Date.") so the email says what went wrong.
  // # The grid reply never contains anything private, so this is safe to email.
  if (res.getResponseCode() !== 200) throw new Error('Grid request failed (HTTP ' + res.getResponseCode() + ': ' + shortText_(res) + ')');
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { throw new Error('Grid reply was not JSON'); }
  if (!data || !Array.isArray(data.slots)) throw new Error('Grid reply had an unexpected shape');
  return data.slots;
}

// # A slot is free when LibCal gave it no className (that's how LibCal's own page decides)
function isFree_(slot) { return !slot.className; }

// # Pick the room to book on this page. For a group, prefer a room where the WHOLE group window
// # is free, so everyone's turn lands in the same room. Every friend's script sees the same grid
// # at the same release second, so they all pick the same room without talking to each other.
// # opt.groupStart: which of the group's start times this is. opt.mode: 'hint' = only the room a
// # friend already booked; 'whole' = that, or a room where everyone's turns are free; else any room.
function pickRoom_(b, src, slots, dateYmd, skipRooms, hint, start, hours, opt) {
  start = start || b.start; hours = hours || b.hours; opt = opt || {};
  const free = {};   // # eid -> set of free start times 'HH:mm'
  let opened = false;
  slots.forEach(s => {
    if (String(s.start).slice(0, 10) !== dateYmd) return;
    if (!src.rooms.some(r => String(r.eid) === String(s.itemId))) return;
    opened = true;
    if (isFree_(s)) (free[s.itemId] = free[s.itemId] || {})[String(s.start).slice(11, 16)] = s;
  });
  if (!opened) return { opened: false };
  const allFree = (eid, start, hours) => {
    for (let h = 0; h < hours; h++) if (!(free[eid] || {})[addHoursHm_(start, h)]) return false;
    return true;
  };
  const rooms = src.rooms.filter(r => skipRooms.indexOf(r.eid) < 0);
  const win = groupWindow_(b, opt.groupStart);
  // # The friend's room only counts for the plan they booked (same start time)
  const hintRoom = hint && (!hint.groupStart || !opt.groupStart || hint.groupStart === opt.groupStart) ? hint.room : null;
  // # 1st choice: the room a friend already booked for this group (read from your calendar invites)
  // # 2nd choice: a room where the whole group window is free. 3rd: any room where your turn is free.
  const pick = (hintRoom && rooms.find(r => r.name === hintRoom && allFree(r.eid, start, hours))) ||
    (opt.mode === 'hint' ? null : win && rooms.find(r => allFree(r.eid, win.start, win.hours))) ||
    (opt.mode === 'hint' || opt.mode === 'whole' ? null : rooms.find(r => allFree(r.eid, start, hours)));
  if (!pick) return { opened: true, room: null };
  return { opened: true, room: pick, slot: free[pick.eid][start], wholeWindow: !!(win && allFree(pick.eid, win.start, win.hours)) };
}

// # Book one slot: add to cart -> submit times -> open booking page -> submit booking.
// # Returns { status: 'booked' | 'taken' | 'limit' | 'loggedOut' | 'error', ... }
function bookSlot_(b, src, room, slot, dateYmd, jar, hours) {
  const startStr = String(slot.start).slice(0, 16);
  const hdr = ajaxHeaders_(src);

  // # 1. Add the slot to LibCal's cart (LibCal holds it for about 5 minutes)
  const addRes = http_(LIBCAL + '/spaces/availability/booking/add', { method: 'post', headers: hdr, form: {
    'add[eid]': String(room.eid), 'add[gid]': String(src.gid), 'add[lid]': String(src.lid), 'add[start]': startStr, 'add[checksum]': String(slot.checksum),
    'lid': String(src.lid), 'gid': String(src.gid), 'start': dateYmd, 'end': addDaysYmd_(dateYmd, 1)
  } }, jar);
  let added;
  try { added = JSON.parse(addRes.getContentText()); } catch (e) { added = null; }
  const held = added && added.bookings && added.bookings[0];
  if (addRes.getResponseCode() !== 200 || !held) return { status: 'taken', detail: 'LibCal would not hold the slot (HTTP ' + addRes.getResponseCode() + ': ' + shortText_(addRes) + ')' };
  if (added.limitIssues) return { status: 'limit', detail: 'LibCal says this is over your limit' };

  // # 2. Choose the end time for the length you asked for (LibCal holds 1 hour at first and lists
  // #    the allowed end times). Like LibCal's own page, send an "update" to switch the hold to that
  // #    end time; LibCal replies with a NEW checksum, which is the one step 3 needs.
  // #    (Sending the option's checksum straight to step 3 fails with "Invalid Checksum.")
  const wantEnd = libcalTime_(dateYmd, addHoursHm_(startStr.slice(11, 16), hours || b.hours));
  let end = held.end, checksum = held.checksum;
  const i = (held.options || []).indexOf(wantEnd);
  if (held.end !== wantEnd && i >= 0) {
    const upRes = http_(LIBCAL + '/spaces/availability/booking/add', { method: 'post', headers: hdr, form: {
      'update[id]': String(held.id), 'update[checksum]': String(held.optionChecksums[i]), 'update[end]': String(held.options[i]),
      'lid': String(src.lid), 'gid': String(src.gid), 'start': dateYmd, 'end': addDaysYmd_(dateYmd, 1),
      'bookings[0][id]': String(held.id), 'bookings[0][eid]': String(held.eid), 'bookings[0][seat_id]': String(held.seat_id || 0),
      'bookings[0][gid]': String(held.gid), 'bookings[0][lid]': String(held.lid),
      'bookings[0][start]': String(held.start).slice(0, 16), 'bookings[0][end]': String(held.end).slice(0, 16),
      'bookings[0][checksum]': String(held.checksum)
    } }, jar);
    let up;
    try { up = JSON.parse(upRes.getContentText()); } catch (e) { up = null; }
    const longer = up && up.bookings && up.bookings.find(x => String(x.id) === String(held.id));
    if (upRes.getResponseCode() !== 200 || !longer || String(longer.end).slice(0, 16) !== wantEnd.slice(0, 16)) {
      return { status: 'taken', detail: 'LibCal would not make the hold ' + (hours || b.hours) + ' hours long (HTTP ' + upRes.getResponseCode() + ': ' + shortText_(upRes) + ')' };
    }
    if (up.limitIssues) return { status: 'limit', detail: 'LibCal says this is over your limit' };
    end = longer.end; checksum = longer.checksum;
  }

  // # 3. Submit the times
  const timesRes = http_(LIBCAL + '/ajax/space/times', { method: 'post', headers: hdr, form: {
    'patron': '', 'patronHash': '', 'returnUrl': src.pagePath,
    'bookings[0][id]': String(held.id), 'bookings[0][eid]': String(held.eid), 'bookings[0][seat_id]': String(held.seat_id || 0),
    'bookings[0][gid]': String(held.gid), 'bookings[0][lid]': String(held.lid),
    'bookings[0][start]': String(held.start).slice(0, 16), 'bookings[0][end]': String(end).slice(0, 16),
    'bookings[0][checksum]': String(checksum), 'method': '11'
  } }, jar);
  let times;
  try { times = JSON.parse(timesRes.getContentText()); } catch (e) { times = {}; }
  if (timesRes.getResponseCode() !== 200) return { status: 'error', detail: 'Submitting times failed (HTTP ' + timesRes.getResponseCode() + ': ' + shortText_(timesRes) + ')' };

  // # 4. Open the booking page. This is where LibCal checks the login.
  const authPath = times.redirect || ('/spaces/auth?returnUrl=' + encodeURIComponent(src.pagePath));
  const page = follow_(resolveUrl_(LIBCAL + '/', authPath), jar);
  if (page.loggedOut) return { status: 'loggedOut' };
  const m = page.res.getContentText().match(/sessionId:\s*(\d+)/);
  if (!m) return { status: 'error', detail: 'The booking page had no booking session (LibCal may have changed)' };

  // # 5. Submit the booking, sent as multipart form data exactly like the browser does
  const boundary = '----libbooker' + Utilities.getUuid().replace(/-/g, '');
  const fields = { returnUrl: src.pagePath, logoutUrl: 'logout', session: m[1] };
  const body = Object.keys(fields).map(k =>
    '--' + boundary + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + fields[k] + '\r\n').join('') + '--' + boundary + '--\r\n';
  const res = http_(LIBCAL + '/ajax/equipment/checkout', {
    method: 'post', contentType: 'multipart/form-data; boundary=' + boundary, payload: body,
    headers: Object.assign({}, hdr, { 'Referer': page.url })
  }, jar);
  const text = res.getContentText();
  if (res.getResponseCode() === 200 && /Booking Confirmed/i.test(text)) {
    return { status: 'booked', start: String(held.start).slice(0, 16), end: String(end).slice(0, 16) };
  }
  return { status: 'error', detail: 'Booking was not confirmed (HTTP ' + res.getResponseCode() + '): ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) };
}

// # How far LibCal's clock is from Google's, in milliseconds (LibCal's clock only shows whole seconds)
function clockOffsetMs_(src, jar) {
  const t0 = Date.now();
  const res = http_(LIBCAL + src.pagePath, {}, jar);
  const t1 = Date.now();
  const server = Date.parse(headerAll_(res, 'Date')[0] || '');
  if (!server) return 0;
  const offset = server + 500 - (t0 + t1) / 2;   // # +500: the server's clock is rounded down to the second
  return Math.abs(offset) < 1500 ? 0 : Math.round(offset);
}


// # ============================================================================
// # THE NIGHTLY SCHEDULE
// # ============================================================================

// # Make sure the two daily timers exist: the planner (about 6 PM) and the login check (about 8 PM)
function ensureTriggers_() {
  const have = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (have.indexOf('planner') < 0) ScriptApp.newTrigger('planner').timeBased().everyDays(1).atHour(18).create();
  if (have.indexOf('dailySessionCheck') < 0) ScriptApp.newTrigger('dailySessionCheck').timeBased().everyDays(1).atHour(20).create();
}

// # When does a date open? The 4th floor opens at 12:00 AM on the day itself.
function releaseAt_(dateYmd) { return laDate_(dateYmd, '00:00').getTime(); }

// # Runs every evening at about 6 PM, and right after you click Save in the extension:
// # - for tomorrow: sets an alarm for 4 minutes before midnight, when the 4th floor opens
// # - for today (already open): makes one quick search now, in case a room is still free
// #   (or has been cancelled). When you click Save you get an email with the result.
function planner(opts) {
  const loud = !!(opts && opts.loud);
  const s = getSettings_();
  const now = Date.now();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const jobs = getJson_('JOBS', {});
  const scheduled = Object.keys(jobs).map(k => jobs[k].key);
  const tried = getJson_('CATCHUP', {});
  let catchups = 0;
  s.bookings.filter(b => b.enabled).forEach(b => {
    targetDates_(b, today, 1).forEach(date => {
      if (bookedFor_(b.id, date)) return;
      const latest = choices_(b, 2, null).map(c => c.start).sort().pop();
      if (laDate_(date, latest).getTime() < now + 10 * 60 * 1000) return;   // # every choice is too soon
      const key = b.id + '|' + date;
      if (scheduled.indexOf(key) >= 0) return;
      const releaseAt = releaseAt_(date);
      if (releaseAt > now + 60 * 1000) {
        scheduleJob_({ key: key, bookingId: b.id, date: date, releaseAt: releaseAt }, releaseAt - WAKE_EARLY_MIN * 60 * 1000);
        scheduled.push(key);
      } else if ((loud || tried[key] !== today) && catchups < 6) {
        scheduleJob_({ key: key, bookingId: b.id, date: date, releaseAt: now, catchUp: true, loud: loud }, now + 60 * 1000 + catchups * 30 * 1000);
        tried[key] = today;
        scheduled.push(key);
        catchups++;
      }
    });
  });
  Object.keys(tried).forEach(k => { if (tried[k] < addDaysYmd_(today, -2)) delete tried[k]; });
  setJson_('CATCHUP', tried);
}

// # Remove every waiting alarm, so the next planner run starts fresh from your current settings
// # (used when you click Save and when you run setup).
function resetSchedule_() {
  deleteTriggersFor_('releaseTrigger');
  setJson_('JOBS', {});
}

// # Write what's scheduled into the Execution log (used by setup)
function logSchedule_() {
  const jobs = getJson_('JOBS', {});
  const list = Object.keys(jobs).map(k => jobs[k]).sort((a, b) => a.releaseAt - b.releaseAt);
  if (!list.length) Logger.log('Nothing to book in the next day (no matching day, or it is already booked or too late).');
  list.forEach(j => Logger.log((j.catchUp ? 'Searching in about a minute (already open): ' : 'Alarm set: ') + j.date +
    (j.catchUp ? '' : ', searches at ' + fmt_(new Date(j.releaseAt), 'EEE MMM d, h:mm a'))));
}

// # Create the one-time alarm for one job and remember what it's for
function scheduleJob_(job, wakeAt) {
  const at = Math.max(wakeAt, Date.now() + 30 * 1000);
  const trig = ScriptApp.newTrigger('releaseTrigger').timeBased().at(new Date(at)).create();
  const jobs = getJson_('JOBS', {});
  jobs[trig.getUniqueId()] = job;
  setJson_('JOBS', jobs);
}

// # Runs when an alarm goes off: removes the used alarm, then runs the job
function releaseTrigger(e) {
  const id = e && e.triggerUid;
  // # Two alarms can go off in the same minute. The lock makes them take turns editing the job list.
  const lock = LockService.getScriptLock();
  let job;
  lock.waitLock(20000);
  try {
    const jobs = getJson_('JOBS', {});
    job = jobs[id];
    delete jobs[id];
    setJson_('JOBS', jobs);
    ScriptApp.getProjectTriggers().forEach(t => { if (t.getUniqueId() === id) ScriptApp.deleteTrigger(t); });
  } finally { lock.releaseLock(); }
  if (job) runRelease_(job);
}

// # Delete every timer that runs a given function
function deleteTriggersFor_(fnName) {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === fnName) ScriptApp.deleteTrigger(t); });
}


// # ============================================================================
// # THE SEARCH: check the login, wait for midnight, then 4th floor first, 5th floor if needed
// # ============================================================================

function runRelease_(job) {
  const s = getSettings_();
  const b = job.booking || s.bookings.find(x => x.id === job.bookingId);   // # job.booking: a one-off test
  if (!b) return;
  if (bookedFor_(b.id, job.date) && !job.forceDryRun) return;   // # already booked
  // # An alarm left over from an older version, for a date that doesn't open yet: drop it quietly
  if (!job.catchUp && releaseAt_(job.date) - Date.now() > 6 * 60 * 1000) return;
  const dry = s.dryRun || job.forceDryRun;
  const when = (b.times || [b.start]).map(t => niceTime_(t)).join(', then ');
  // # Quiet results (no email): a quick search of an already-open day that found nothing, unless
  // # you just clicked Save. Bookings, practice results, misses at midnight, and login problems always email.
  const quiet = (r) => !job.loud && ((job.catchUp && r.status === 'missed') || r.status === 'skipped');
  const jar = getJar_();
  const base = { booking: 'Moffitt study room', page: '', date: job.date, time: when, dryRun: dry };
  const finish = (r) => { saveJar_(jar); return record_(Object.assign(base, r), quiet(r)); };

  // # 1. Is the login still good? In practice mode, check now (nothing else would notice).
  // #    For real bookings there's no separate check: the booking itself shows whether LibCal accepts
  // #    the login (step 4 below), and an extra test slot in the cart right before midnight could
  // #    get in the way of the real one.
  if (dry && checkSession_(jar, { reuseMin: 30 }) === false) return finish({ status: 'missed', detail: 'Your LibCal login had expired. Log into berkeley.libcal.com in Chrome.' });

  // # 2. Daily limit: never book more hours in a day than the library allows
  const used = getJson_('BOOKED_HOURS', {})[job.date] || 0;
  if (used >= b.maxHoursPerDay) return finish({ status: 'skipped', detail: 'Already booked ' + used + 'h that day; the limit is ' + b.maxHoursPerDay + 'h.' });

  // # 3. What to try, best first. Later in the day, skip times that start within 10 minutes.
  const soon = job.catchUp && job.date === fmt_(new Date(), 'yyyy-MM-dd') ? fmt_(new Date(Date.now() + 10 * 60 * 1000), 'HH:mm') : null;
  const choices = choices_(b, b.maxHoursPerDay - used, soon);
  if (!choices.length) return finish({ status: 'skipped', detail: 'None of your times is still ahead today.' });

  // # 4. At midnight: measure LibCal's clock, then wait for the exact moment the 4th floor opens
  const target = job.catchUp ? Date.now() : job.releaseAt - clockOffsetMs_(MOFFITT_ROOMS[0], jar);
  if (target - Date.now() > 5.5 * 60 * 1000) return finish({ status: 'missed', detail: 'Woke up too early to wait (Apps Script limit).' });
  while (Date.now() < target) Utilities.sleep(Math.min(target - Date.now(), 1000));

  // # 5. Search. For each choice in order (your 1st time, 2nd time, ... then 1-hour choices):
  // #    any 4th floor room first, then any 5th floor room. The first match gets booked.
  // #    At most 10 room-list requests in total, about 300 ms apart.
  let requestsLeft = job.catchUp ? CATCHUP_TRIES : MAX_TRIES;
  const hint = groupRoomHint_(b, job.date);
  // # A friend already booked a plan that day: try that plan's start time first
  if (hint && hint.groupStart) choices.sort((x, y) => (y.groupStart === hint.groupStart) - (x.groupStart === hint.groupStart));
  // # A group looks three times, each time through every start time and both floors:
  // #   1. the room a friend already booked that day, 2. a room where EVERYONE's turns are free,
  // #   3. any room where just my turn is free (so I still get a room if we can't all share one).
  const passes = b.group ? ['hint', 'whole', 'any'] : ['any'];
  const skip = MOFFITT_ROOMS.map(() => []);   // # rooms that turned out to be taken, per floor
  let lastDetail = 'The 4th floor had not opened yet.';
  for (let round = 1; requestsLeft > 0; round++) {
    const lateMs = Date.now() - target;
    const grids = {};
    // # Each floor's room list is fetched at most once per round, and only when needed
    const grid = (fi) => {
      if (!(fi in grids)) {
        if (requestsLeft <= 0) throw new Error('Out of tries.');
        requestsLeft--;
        grids[fi] = getGrid_(MOFFITT_ROOMS[fi], job.date, addDaysYmd_(job.date, 1), jar);
      }
      return grids[fi];
    };
    try {
      // # Has the 4th floor opened yet? (Before midnight its list for the day is empty.)
      if (!pickRoom_(b, MOFFITT_ROOMS[0], grid(0), job.date, [], null).opened) {
        lastDetail = 'The 4th floor had not opened yet after ' + round + ' tries.';
        Utilities.sleep(TRY_GAP_MS);
        continue;
      }
      let found = null;
      passes.forEach(mode => {
        for (let ci = 0; ci < choices.length && !found; ci++) {
          for (let fi = 0; fi < MOFFITT_ROOMS.length && !found; fi++) {
            const pick = pickRoom_(b, MOFFITT_ROOMS[fi], grid(fi), job.date, skip[fi], hint, choices[ci].start, choices[ci].hours, { groupStart: choices[ci].groupStart, mode: mode });
            if (pick.room) found = { choice: choices[ci], rank: ci, fi: fi, pick: pick };
          }
        }
      });
      if (!found) {
        return finish({ status: 'missed', detail: 'No 4-person room on the 4th or 5th floor was free at any of your times (' +
          choices.map(slotName_).join('; ') + ').' });
      }
      const src = MOFFITT_ROOMS[found.fi], c = found.choice, room = found.pick.room;
      const why = found.rank === 0 ? '' : ' Your first choice (' + slotName_(choices[0]) + ') was not free.';
      // # For a group, the calendar notes show the plan for the start time that was actually booked
      const bb = b.group ? Object.assign({}, b, { group: Object.assign({}, b.group, { start: c.groupStart || b.group.start }) }) : b;
      if (dry) return finish({ status: 'dry run', page: src.name, room: room.name, time: slotName_(c), detail: 'Would have booked ' + room.name + ' (' + src.name + ') ' + slotName_(c) + '.' + why + (b.group ? (found.pick.wholeWindow ? ' The whole group plan is free in that room.' : ' The whole group plan is NOT free in one room.') : '') + ' (round ' + round + ', ' + lateMs + ' ms after start). Nothing was booked.' });
      const r = bookSlot_(b, src, room, found.pick.slot, job.date, jar, c.hours);
      Logger.log('Round ' + round + ' (' + lateMs + ' ms after start): ' + src.name + ', ' + room.name + ', ' + slotName_(c) + ' -> ' + r.status);
      if (r.status === 'booked') { saveJar_(jar); return afterBooking_(bb, src, room, r, Object.assign(base, { page: src.name, time: slotName_(c) }), why); }
      if (r.status === 'loggedOut') { recordLogin_(false); return finish({ status: 'missed', detail: 'Your LibCal login expired at the last moment.' }); }
      if (r.status === 'limit') return finish({ status: 'missed', detail: r.detail });
      if (r.status === 'taken') skip[found.fi].push(room.eid);   // # someone beat us to it: look again
      lastDetail = r.detail || r.status;
    } catch (err) {
      lastDetail = String(err.message || err);
      Logger.log('Round ' + round + ' failed: ' + lastDetail);
    }
    Utilities.sleep(TRY_GAP_MS);
  }
  return finish({ status: 'missed', detail: 'Gave up after ' + (job.catchUp ? CATCHUP_TRIES : MAX_TRIES) + ' tries. ' + lastDetail });
}


// # ============================================================================
// # AFTER BOOKING: Calendar event(s), "already booked" list, daily-limit count, result email
// # ============================================================================

function afterBooking_(b, src, room, r, base, note) {
  const day = r.start.slice(0, 10);
  markBooked_(b.id, day, { room: room.name, page: src.name, start: r.start, end: r.end });

  // # Count the hours toward the daily limit (old dates are dropped)
  const hours = getJson_('BOOKED_HOURS', {});
  hours[day] = (hours[day] || 0) + Math.round((laDate_(r.end.slice(0, 10), r.end.slice(11, 16)) - laDate_(day, r.start.slice(11, 16))) / 3600000);
  const keep = {};
  Object.keys(hours).filter(d => d >= addDaysYmd_(fmt_(new Date(), 'yyyy-MM-dd'), -2)).forEach(d => keep[d] = hours[d]);
  setJson_('BOOKED_HOURS', keep);

  // # Add it to your Google Calendar with a reminder 20 minutes before.
  // # For a group, the event invites your friends, so everyone's calendar shows the whole plan.
  let calNote = '';
  try {
    const start = laDate_(day, r.start.slice(11, 16));
    const end = laDate_(r.end.slice(0, 10), r.end.slice(11, 16));
    const opts = { location: 'Moffitt Library: ' + room.name + ' (' + src.name + ')', description: eventDescription_(b, room, r) };
    let title = 'Study room: ' + room.name;
    if (b.group) {
      const me = b.group.members[b.group.me];
      title = 'Study room: ' + room.name + ' (' + me.name + '\'s turn)';
      const guests = b.group.members.filter((m, i) => i !== b.group.me && m.email).map(m => m.email);
      if (guests.length) { opts.guests = guests.join(','); opts.sendInvites = true; }
    }
    const ev = CalendarApp.getDefaultCalendar().createEvent(title, start, end, opts);
    ev.addPopupReminder(20);
    calNote = b.group ? ' Added to your Google Calendar and sent to your group.' : ' Added to your Google Calendar.';
  } catch (e) {
    calNote = ' (Could not add the Calendar event: ' + e.message + ')';
  }
  return record_(Object.assign(base, { status: 'booked', room: room.name, detail: 'Booked ' + room.name + ' (' + src.name + '), ' + day + ' ' + niceTime_(r.start.slice(11, 16)) + ' to ' + niceTime_(r.end.slice(11, 16)) + '.' + (note || '') + calNote }), false);
}

// # For a group: did a friend already book a room for this date? Their invite is on your calendar,
// # titled "Study room: <room> (<name>'s turn)". Returns { room, groupStart } or null.
// # groupStart is worked out from when the friend's turn starts (person 2 starts 2 hours after the plan).
function groupRoomHint_(b, dateYmd) {
  if (!b.group) return null;
  try {
    const names = b.group.members.map(m => m.name);
    const events = CalendarApp.getDefaultCalendar().getEvents(laDate_(dateYmd, '00:00'), laDate_(addDaysYmd_(dateYmd, 1), '00:00'));
    for (let i = 0; i < events.length; i++) {
      const m = events[i].getTitle().match(/^Study room: (.+) \((.+)'s turn\)$/);
      const k = m ? names.indexOf(m[2]) : -1;
      if (k < 0 || k === b.group.me) continue;
      let groupStart = null;
      try { groupStart = addHoursHm_(fmt_(events[i].getStartTime(), 'HH:mm'), -k * b.group.blockHours); } catch (e) {}
      return { room: m[1], groupStart: groupStart };
    }
  } catch (e) { Logger.log('Could not read the calendar for a group hint: ' + e.message); }
  return null;
}

// # The Calendar event's notes: claim rules, and for a group, everyone's turn
function eventDescription_(b, room, r) {
  const lines = ['Booked automatically by library_booker.',
    'Claim the room within 15 minutes of the start, or it is released.',
    'Pick up the key at the Moffitt 4th floor Service Desk with your Cal 1 Card. Keys are due at :50 of the last hour.',
    'The cancel link is in LibCal\'s confirmation email.'];
  if (b.group) {
    lines.push('', 'Group plan (each person books their own turn and checks out the key for it):');
    b.group.members.forEach((m, i) => {
      const s = addHoursHm_(b.group.start, i * b.group.blockHours), e = addHoursHm_(s, b.group.blockHours);
      lines.push('  ' + niceTime_(s) + ' to ' + niceTime_(e) + ': ' + m.name + (i === b.group.me ? ' (booked: ' + room.name + ')' : ''));
    });
  }
  return lines.join('\n');
}

// # Save the result (the last 30 are kept for the extension's popup) and email it unless it's a quiet one
function record_(result, quiet) {
  result.at = fmt_(new Date(), 'yyyy-MM-dd HH:mm');
  const list = getJson_('RESULTS', []);
  list.unshift(result);
  setJson_('RESULTS', list.slice(0, 30));
  Logger.log(result.status.toUpperCase() + ': ' + result.detail);
  if (quiet) return result;
  const label = { 'booked': 'Booked', 'dry run': 'Dry run', 'missed': 'Missed', 'skipped': 'Skipped' }[result.status] || result.status;
  sendMail_(label + ': ' + result.booking + ' on ' + result.date,
    result.detail + '\n\nBooking: ' + result.booking + '\nDate: ' + result.date + '\nTime: ' + result.time +
    (result.dryRun ? '\n\nPractice mode is ON, so nothing was actually booked. Turn it off in the extension\'s settings when you\'re ready.' : ''));
  return result;
}

// # Send an email to you (or to the address set in the extension)
function sendMail_(subject, body) {
  const to = getSettings_().notifyEmail || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(to, '[library_booker] ' + subject, body + '\n\n-- library_booker ' + VERSION);
}


// # ============================================================================
// # EXPIRED LOGIN: one email, then at most one reminder
// # ============================================================================

// # Is the saved login still good? Emails you once if not, and once more after 4 hours.
// # Returns true, false, or null when it couldn't tell (that never counts as "expired").
// # opt.reuseMin: reuse a check made in the last N minutes instead of testing again.
function checkSession_(jar, opt) {
  opt = opt || {};
  const st = getJson_('SESSION', {});
  if (opt.reuseMin && st.method === 'cart' && typeof st.loggedIn === 'boolean' && Date.now() - (st.lastCheck || 0) < opt.reuseMin * 60000) {
    return recordLogin_(st.loggedIn);
  }
  if (!Object.keys(jar).length || !Object.keys(jar['berkeley.libcal.com'] || {}).length) {
    return recordLogin_(false, 'No LibCal login has reached your script yet. ');
  }
  let ok;
  try { ok = isLoggedIn_(jar); }
  catch (e) { Logger.log('Login check could not tell: ' + e.message); return null; }
  return recordLogin_(ok);
}

// # Save the login state. Logged out: email you once, then one reminder after 4 hours.
function recordLogin_(ok, why) {
  const st = getJson_('SESSION', {});
  st.lastCheck = Date.now();
  st.loggedIn = ok;
  st.method = 'cart';   // # checked the 0.5.2 way (older "Working" results weren't real checks)
  if (ok) {
    st.expiredSince = null; st.emailedAt = null; st.reminded = false;
  } else {
    if (!st.expiredSince) st.expiredSince = Date.now();
    const msg = (why || '') + 'Your saved LibCal login has expired, so no rooms can be booked.\n\nTo fix it: open berkeley.libcal.com in your browser (with the library_booker extension installed) and log in with CalNet and Duo. The extension sends the new login to your script automatically.';
    if (!st.emailedAt) { sendMail_('Log into LibCal', msg); st.emailedAt = Date.now(); }
    else if (!st.reminded && Date.now() - st.emailedAt > REMINDER_AFTER_H * 3600 * 1000) { sendMail_('Reminder: log into LibCal', msg); st.reminded = true; }
  }
  setJson_('SESSION', st);
  return ok;
}

// # Runs every evening at about 8 PM
function dailySessionCheck() {
  if (!getSettings_().bookings.some(b => b.enabled)) return;   // # nothing to book, nothing to check
  const jar = getJar_();
  checkSession_(jar);   // # no login saved at all also emails you, instead of staying silent
  saveJar_(jar);
}


// # ============================================================================
// # OLD RELEASE-TIME FINDER: no longer needed (we know the 4th floor opens at midnight).
// # Kept only so a finder alarm left by an older version switches itself off instead of erroring.
// # ============================================================================

function releaseFinderTick() {
  deleteTriggersFor_('releaseFinderTick');
}


// # ============================================================================
// # THE WEB ADDRESS THE CHROME EXTENSION TALKS TO
// # Every message must carry your passphrase. The first message ever "claims" the script.
// # ============================================================================

function doPost(e) {
  let msg;
  try { msg = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Bad message' }); }

  // # Check the passphrase (only a scrambled copy, a "hash", is stored)
  const pass = String(msg.pass || '');
  const saved = props_().getProperty('PASS_HASH');
  if (!saved) {
    if (pass.length < 16) return json_({ ok: false, error: 'Passphrase too short' });
    props_().setProperty('PASS_HASH', sha256_(pass));
  } else if (saved !== sha256_(pass)) {
    return json_({ ok: false, error: 'Wrong passphrase. This script is linked to a different extension.' });
  }

  // # One message at a time, so two can't overwrite each other's saved data
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (msg.type === 'session') return json_(receiveSession_(msg.cookies));
    if (msg.type === 'settings') {
      // # New settings: save them, clear old alarms, and plan again right away.
      // # Today (if still ahead) is searched in about a minute and you get an email with the result.
      setJson_('SETTINGS', cleanSettings_(msg.settings));
      ensureTriggers_();
      resetSchedule_();
      planner({ loud: true });
      return json_(Object.assign({ saved: true }, status_()));
    }
    if (msg.type === 'status') return json_(status_());
    if (msg.type === 'searchNow') {
      // # The popup's "Search today now" button: look again for anything still ahead today or
      // # tomorrow (a cancelled room can free up). You get an email with the result.
      planner({ loud: true });
      return json_(Object.assign({ searching: true }, status_()));
    }
    return json_({ ok: false, error: 'Unknown message type' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// # Opening the web address in a browser just shows that the script is running
function doGet() {
  return ContentService.createTextOutput('library_booker ' + VERSION + ' is running. This address is used by the Chrome extension.');
}

// # Save the login cookies the extension sent (only LibCal's and libauth's, nothing else)
function receiveSession_(cookies) {
  const jar = {};
  COOKIE_HOSTS.forEach(h => {
    const src = (cookies || {})[h] || {};
    jar[h] = {};
    Object.keys(src).slice(0, 50).forEach(k => { jar[h][k] = String(src[k]).slice(0, 4096); });
  });
  saveJar_(jar);
  // # Check the new login right away, so the popup says "Working" or "Expired" for real. Skipped if it
  // # was checked and fine in the last 30 minutes (LibCal changes cookies often while you use the site).
  const st = getJson_('SESSION', {});
  if (!(st.method === 'cart' && st.loggedIn === true && Date.now() - (st.lastCheck || 0) < 30 * 60000)) {
    checkSession_(jar);
    saveJar_(jar);
  }
  return Object.assign({ received: true }, status_());
}

// # Everything the extension's popup shows
function status_() {
  const s = getSettings_(), st = getJson_('SESSION', {}), jobs = getJson_('JOBS', {});
  const when = ms => ms ? fmt_(new Date(ms), 'EEE MMM d, h:mm a') : null;
  return {
    ok: true, version: VERSION, timezone: Session.getScriptTimeZone(),
    dryRun: s.dryRun, bookings: s.bookings.length,
    loggedIn: st.method === 'cart' && typeof st.loggedIn === 'boolean' ? st.loggedIn : null,   // # older checks weren't real
    lastCheck: when(st.lastCheck), expiredSince: when(st.expiredSince),
    upcoming: Object.keys(jobs).map(k => jobs[k]).filter(j => !j.catchUp).sort((a, b) => a.releaseAt - b.releaseAt)
      .map(j => {
        const b = s.bookings.find(x => x.id === j.bookingId);
        return { booking: b ? b.label : '?', page: 'Moffitt 4th floor, then 5th floor', date: j.date, releaseAt: when(j.releaseAt) };
      }),
    booked: getJson_('BOOKED', {}),
    // # Rooms you have coming up (today and later), soonest first
    bookedList: (() => {
      const all = getJson_('BOOKED', {}), today = fmt_(new Date(), 'yyyy-MM-dd');
      return Object.keys(all).map(k => all[k]).filter(x => x && x.start && x.start.slice(0, 10) >= today)
        .sort((x, y) => x.start < y.start ? -1 : 1)
        .map(x => ({ date: x.start.slice(0, 10), room: x.room, page: x.page, time: niceTime_(x.start.slice(11, 16)) + ' to ' + niceTime_(x.end.slice(11, 16)) }));
    })(),
    results: getJson_('RESULTS', []).slice(0, 10),
  };
}

// # Small helpers for the web address
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function sha256_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
