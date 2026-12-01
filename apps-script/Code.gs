// # ============================================================================
// # library_booker: the Apps Script engine
// # Runs in YOUR Google account. Books Berkeley LibCal study rooms the moment
// # they open, adds them to your Google Calendar, and emails you the result.
// # No AI, no API keys, no paid services. Paste this whole file into Code.gs.
// # How LibCal works is written up in docs/libcal-requests.md in the repo.
// # ============================================================================

// # Version number: shown in the extension and in emails. Bump it on every change.
const VERSION = '0.1.0';

// # Fixed facts about Berkeley's LibCal site
const LIBCAL = 'https://berkeley.libcal.com';
const TZ = 'America/Los_Angeles';
// # Websites whose login cookies we keep. libauth.com is Springshare's login service.
const COOKIE_HOSTS = ['berkeley.libcal.com', 'libauth.com'];
// # If a request gets sent to one of these, the saved login has expired and a human must log in.
const LOGIN_HOSTS = ['shib.berkeley.edu', 'auth.berkeley.edu'];

// # Politeness and timing limits at release time
const MAX_TRIES = 10;        // # at most 10 tries...
const TRY_GAP_MS = 300;      // # ...about 300 ms apart (about 5 seconds in total)
const WAKE_EARLY_MIN = 4;    // # wake up 4 minutes before the release
const REMINDER_AFTER_H = 4;  // # one reminder email, 4 hours after the first "please log in" email


// # ============================================================================
// # FUNCTIONS YOU RUN BY HAND (pick one in the toolbar dropdown, then click Run)
// # ============================================================================

// # Run once after pasting the code: asks Google for permissions and sets up the daily timers.
function setup() {
  ensureTriggers_();
  const tz = Session.getScriptTimeZone();
  Logger.log('Daily timers are set. Version ' + VERSION + '.');
  Logger.log('Project time zone: ' + tz + (tz === TZ ? ' (good)' : ' -> please change it to America/Los_Angeles in Project Settings'));
  Logger.log('Next: Deploy > New deployment > Web app, then paste the URL into the Chrome extension.');
}

// # Am I logged in? Uses the login the Chrome extension sent. Logs "LOGGED IN" or "LOGGED OUT".
function testLogin() {
  const jar = getJar_();
  if (!Object.keys(jar).length) { Logger.log('No LibCal login saved yet. Log into LibCal in Chrome with the extension installed.'); return; }
  const ok = isLoggedIn_(jar, firstPagePath_());
  saveJar_(jar);
  Logger.log(ok ? 'LOGGED IN: the saved login works from Google\'s servers.' : 'LOGGED OUT: log into LibCal in Chrome again.');
}

// # Lists the free slots in your first booking's rooms for the next 7 days.
// # Uses the grid request, which still needs checking against a real recording.
function testFindSlots() {
  const b = firstBooking_();
  const jar = getJar_();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const slots = getGrid_(b, today, addDaysYmd_(today, 8), jar);
  saveJar_(jar);
  const mine = slots.filter(s => b.rooms.some(r => String(r.eid) === String(s.itemId)) && isFree_(s));
  Logger.log(slots.length + ' slots in the grid; ' + mine.length + ' free in your rooms:');
  mine.slice(0, 60).forEach(s => Logger.log('  ' + roomName_(b, s.itemId) + '  ' + s.start));
}

// # Runs the release logic RIGHT NOW for your first booking's next matching day, as a dry run.
// # It reads the grid and picks a room, but never books.
function testDryRunNow() {
  const b = firstBooking_();
  const date = nextMatchingDate_(b);
  runRelease_({ bookingId: b.id, date: date, releaseAt: Date.now(), forceDryRun: true });
  Logger.log('Done. Check the log above and your email.');
}

// # Schedules a dry run 10 minutes from now, to test that timers fire on time.
function testScheduledDryRun() {
  const b = firstBooking_();
  const releaseAt = Date.now() + 10 * 60 * 1000;
  scheduleJob_({ key: 'test|' + releaseAt, bookingId: b.id, date: nextMatchingDate_(b), releaseAt: releaseAt, forceDryRun: true });
  Logger.log('Dry run scheduled for ' + fmt_(new Date(releaseAt), 'h:mm:ss a') + '. You\'ll get an email when it runs.');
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

// # Starts the release-time finder: checks the grid once an hour for 25 hours and emails you what it saw.
function startReleaseFinder() {
  const b = firstBooking_();
  stopReleaseFinder();
  setJson_('FINDER', { bookingId: b.id, runs: 0, log: [] });
  ScriptApp.newTrigger('releaseFinderTick').timeBased().everyHours(1).create();
  releaseFinderTick();
  Logger.log('Release finder started. It runs once an hour for 25 hours, then emails you a summary.');
}

// # Stops the release-time finder early.
function stopReleaseFinder() {
  deleteTriggersFor_('releaseFinderTick');
}

// # Logs everything the extension's popup would show.
function showStatus() {
  Logger.log(JSON.stringify(status_(), null, 2));
}


// # ============================================================================
// # SETTINGS: what to book. They come from the Chrome extension's settings page.
// # ============================================================================

// # Default settings. Dry run is ON until you switch it off in the extension.
const DEFAULT_SETTINGS = { dryRun: true, notifyEmail: '', bookings: [] };

// # Read the saved settings (or the defaults if nothing is saved yet)
function getSettings_() {
  return Object.assign({}, DEFAULT_SETTINGS, getJson_('SETTINGS', {}));
}

// # Check settings from the extension before saving them, so a typo can't break the nightly run.
function cleanSettings_(s) {
  if (!s || !Array.isArray(s.bookings)) throw new Error('Settings must include a list of bookings');
  const out = { dryRun: s.dryRun !== false, notifyEmail: String(s.notifyEmail || '').trim(), bookings: [] };
  s.bookings.forEach((b, i) => {
    const name = 'Booking ' + (i + 1);
    const hm = /^\d{2}:\d{2}$/;
    if (!b.lid || !b.gid) throw new Error(name + ': choose a library page (lid and gid are missing)');
    if (!Array.isArray(b.rooms) || !b.rooms.length) throw new Error(name + ': choose at least one room');
    if (!Array.isArray(b.days) || !b.days.length) throw new Error(name + ': choose at least one day');
    if (!hm.test(b.start || '')) throw new Error(name + ': start time must look like 14:00');
    const hours = Number(b.hours);
    if (!(hours >= 1 && hours <= 4)) throw new Error(name + ': length must be 1 to 4 hours');
    if (Number(b.start.slice(0, 2)) + hours > 24) throw new Error(name + ': booking can\'t run past midnight');
    const r = b.release || {};
    const mode = r.mode === 'rolling' ? 'rolling' : 'daily';
    const daysAhead = Number(r.daysAhead);
    if (!(daysAhead >= 0 && daysAhead <= 30)) throw new Error(name + ': "days ahead" must be 0 to 30');
    if (mode === 'daily' && !hm.test(r.time || '')) throw new Error(name + ': release time must look like 00:00');
    out.bookings.push({
      id: String(b.id || Utilities.getUuid()),
      enabled: b.enabled !== false,
      label: String(b.label || name).slice(0, 80),
      pagePath: String(b.pagePath || '/reserve/moffitt-pcs'),
      lid: Number(b.lid), gid: Number(b.gid),
      rooms: b.rooms.map(x => ({ eid: Number(x.eid), name: String(x.name || ('Room ' + x.eid)).slice(0, 60) })),
      days: b.days.map(Number).filter(d => d >= 0 && d <= 6),
      start: b.start, hours: hours,
      release: { mode: mode, daysAhead: daysAhead, time: mode === 'daily' ? r.time : '' },
      maxHoursPerDay: Number(b.maxHoursPerDay) || 2
    });
  });
  return out;
}

// # Shortcuts used by the test functions
function firstBooking_() {
  const b = getSettings_().bookings.find(x => x.enabled);
  if (!b) throw new Error('No bookings saved yet. Add one in the Chrome extension\'s settings page and click Save.');
  return b;
}
function firstPagePath_() {
  const b = getSettings_().bookings[0];
  return b ? b.pagePath : '/reserve/moffitt-pcs';
}
function roomName_(b, eid) {
  const r = b.rooms.find(x => String(x.eid) === String(eid));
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
// # Add whole hours to '14:00' -> '16:00'
function addHoursHm_(hm, h) {
  const t = hm.split(':').map(Number);
  return ('0' + (t[0] + h)).slice(-2) + ':' + ('0' + t[1]).slice(-2);
}
// # The next date (today or later) that this booking is set to run on
function nextMatchingDate_(b) {
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  for (let k = 0; k < 8; k++) {
    const d = addDaysYmd_(today, k + b.release.daysAhead);
    if (b.days.indexOf(dayOfWeek_(d)) >= 0) return d;
  }
  return addDaysYmd_(today, b.release.daysAhead);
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
  let lines = headerAll_(res, 'Set-Cookie');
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
  if (opts.payload !== undefined) req.payload = opts.payload;
  if (opts.contentType) req.contentType = opts.contentType;
  const res = UrlFetchApp.fetch(url, req);
  absorbCookies_(jar, host, res);
  return res;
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

// # Headers LibCal's own page sends with its background requests
function ajaxHeaders_(b) {
  return { 'X-Requested-With': 'XMLHttpRequest', 'Referer': LIBCAL + b.pagePath, 'Origin': LIBCAL };
}

// # Am I logged in? Open LibCal's booking page. If it sends us toward CalNet, the answer is no.
function isLoggedIn_(jar, pagePath) {
  const url = LIBCAL + '/spaces/auth?returnUrl=' + encodeURIComponent(pagePath || '/reserve/moffitt-pcs');
  return !follow_(url, jar).loggedOut;
}

// # NOT YET CHECKED AGAINST A RECORDING: ask LibCal for the slot grid between two dates.
// # This matches how LibCal sites usually load their grid. The Step 3 recording will confirm it.
function getGrid_(b, fromYmd, toYmd, jar) {
  const res = http_(LIBCAL + '/spaces/availability/grid', {
    method: 'post', headers: ajaxHeaders_(b),
    payload: { lid: b.lid, gid: b.gid, eid: -1, seat: 0, seatId: 0, zone: 0,
               start: fromYmd, end: toYmd, pageIndex: 0, pageSize: 18 }
  }, jar);
  if (res.getResponseCode() !== 200) throw new Error('Grid request failed (HTTP ' + res.getResponseCode() + '). The grid request may need the Step 3 recording to fix.');
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { throw new Error('Grid reply was not JSON. The grid request needs the Step 3 recording to fix.'); }
  if (!data || !Array.isArray(data.slots)) throw new Error('Grid reply had an unexpected shape. The grid request needs the Step 3 recording to fix.');
  return data.slots;
}

// # A slot is free when LibCal hasn't marked it booked, held, or unavailable
function isFree_(slot) {
  return !slot.className || !/checkout|unavailable|pending|padding|booked/i.test(slot.className);
}

// # Pick what to book: the first room (in your order) whose start slot is free.
// # Also says whether the day has opened at all, so we know to keep trying.
function pickSlot_(b, slots, dateYmd, skipRooms) {
  const want = dateYmd + ' ' + b.start;
  const mine = slots.filter(s => String(s.start).slice(0, 16) === want && b.rooms.some(r => String(r.eid) === String(s.itemId)));
  for (let i = 0; i < b.rooms.length; i++) {
    const room = b.rooms[i];
    if (skipRooms.indexOf(room.eid) >= 0) continue;
    const s = mine.find(x => String(x.itemId) === String(room.eid) && isFree_(x));
    if (s) return { opened: true, room: room, slot: s };
  }
  // # The start slot exists but nothing is free -> taken. It doesn't exist yet -> not open yet.
  return { opened: mine.length > 0, room: null, slot: null };
}

// # Book one slot: add to cart -> submit times -> open booking page -> submit booking.
// # Returns { status: 'booked' | 'taken' | 'limit' | 'loggedOut' | 'error', ... }
function bookSlot_(b, room, slot, dateYmd, jar) {
  const startStr = String(slot.start).slice(0, 16);
  const hdr = ajaxHeaders_(b);

  // # 1. Add the slot to LibCal's cart (LibCal holds it for about 5 minutes)
  const addRes = http_(LIBCAL + '/spaces/availability/booking/add', { method: 'post', headers: hdr, payload: {
    'add[eid]': room.eid, 'add[gid]': b.gid, 'add[lid]': b.lid, 'add[start]': startStr, 'add[checksum]': slot.checksum,
    'lid': b.lid, 'gid': b.gid, 'start': dateYmd, 'end': addDaysYmd_(dateYmd, 1)
  } }, jar);
  let added;
  try { added = JSON.parse(addRes.getContentText()); } catch (e) { added = null; }
  const held = added && added.bookings && added.bookings[0];
  if (addRes.getResponseCode() !== 200 || !held) return { status: 'taken', detail: 'LibCal would not hold the slot (HTTP ' + addRes.getResponseCode() + ')' };
  if (added.limitIssues) return { status: 'limit', detail: 'LibCal says this is over your limit' };

  // # 2. Choose the end time for the length you asked for (LibCal lists the allowed end times)
  const wantEnd = dateYmd + ' ' + addHoursHm_(b.start, b.hours) + ':00';
  let end = held.end, checksum = held.checksum;
  const i = (held.options || []).indexOf(wantEnd);
  if (held.end !== wantEnd && i >= 0) { end = held.options[i]; checksum = held.optionChecksums[i]; }

  // # 3. Submit the times
  const timesRes = http_(LIBCAL + '/ajax/space/times', { method: 'post', headers: hdr, payload: {
    'patron': '', 'patronHash': '', 'returnUrl': b.pagePath,
    'bookings[0][id]': held.id, 'bookings[0][eid]': held.eid, 'bookings[0][seat_id]': held.seat_id || 0,
    'bookings[0][gid]': held.gid, 'bookings[0][lid]': held.lid,
    'bookings[0][start]': String(held.start).slice(0, 16), 'bookings[0][end]': String(end).slice(0, 16),
    'bookings[0][checksum]': checksum, 'method': 11
  } }, jar);
  let times;
  try { times = JSON.parse(timesRes.getContentText()); } catch (e) { times = {}; }
  if (timesRes.getResponseCode() !== 200) return { status: 'error', detail: 'Submitting times failed (HTTP ' + timesRes.getResponseCode() + ')' };

  // # 4. Open the booking page. This is where LibCal checks the login.
  const authPath = times.redirect || ('/spaces/auth?returnUrl=' + encodeURIComponent(b.pagePath));
  const page = follow_(resolveUrl_(LIBCAL + '/', authPath), jar);
  if (page.loggedOut) return { status: 'loggedOut' };
  const m = page.res.getContentText().match(/sessionId:\s*(\d+)/);
  if (!m) return { status: 'error', detail: 'The booking page had no booking session (LibCal may have changed)' };

  // # 5. Submit the booking, sent as multipart form data exactly like the browser does
  const boundary = '----libbooker' + Utilities.getUuid().replace(/-/g, '');
  const fields = { returnUrl: b.pagePath, logoutUrl: 'logout', session: m[1] };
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
function clockOffsetMs_(b, jar) {
  const t0 = Date.now();
  const res = http_(LIBCAL + b.pagePath, {}, jar);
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

// # When do slots for this date open? 'daily' = the whole day opens at a set time N days before.
// # 'rolling' = each slot opens exactly N days before it starts.
function releaseTime_(b, targetYmd) {
  if (b.release.mode === 'rolling') return new Date(laDate_(targetYmd, b.start).getTime() - b.release.daysAhead * 86400000);
  return laDate_(addDaysYmd_(targetYmd, -b.release.daysAhead), b.release.time);
}

// # Runs every evening: sets a one-time alarm a few minutes before each release in the next ~26 hours
function planner() {
  const s = getSettings_();
  const now = Date.now(), horizon = now + 26 * 3600 * 1000;
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const jobs = getJson_('JOBS', {});
  const scheduled = Object.keys(jobs).map(k => jobs[k].key);
  s.bookings.filter(b => b.enabled).forEach(b => {
    for (let k = 0; k <= b.release.daysAhead + 2; k++) {
      const target = addDaysYmd_(today, k);
      if (b.days.indexOf(dayOfWeek_(target)) < 0) continue;
      const releaseAt = releaseTime_(b, target).getTime();
      if (releaseAt <= now + 60 * 1000 || releaseAt > horizon) continue;
      const key = b.id + '|' + target;
      if (scheduled.indexOf(key) >= 0) continue;
      scheduleJob_({ key: key, bookingId: b.id, date: target, releaseAt: releaseAt });
      scheduled.push(key);
    }
  });
}

// # Create the one-time alarm for one release and remember what it's for
function scheduleJob_(job) {
  const wakeAt = Math.max(job.releaseAt - WAKE_EARLY_MIN * 60 * 1000, Date.now() + 30 * 1000);
  const trig = ScriptApp.newTrigger('releaseTrigger').timeBased().at(new Date(wakeAt)).create();
  const jobs = getJson_('JOBS', {});
  jobs[trig.getUniqueId()] = job;
  setJson_('JOBS', jobs);
}

// # Runs when a release alarm goes off: removes the used alarm, then runs the release
function releaseTrigger(e) {
  const id = e && e.triggerUid;
  const jobs = getJson_('JOBS', {});
  const job = jobs[id];
  delete jobs[id];
  setJson_('JOBS', jobs);
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getUniqueId() === id) ScriptApp.deleteTrigger(t); });
  if (job) runRelease_(job);
}

// # Delete every timer that runs a given function
function deleteTriggersFor_(fnName) {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === fnName) ScriptApp.deleteTrigger(t); });
}


// # ============================================================================
// # RELEASE TIME: wake early, check the login, wait for the exact second, then try (bounded)
// # ============================================================================

function runRelease_(job) {
  const s = getSettings_();
  const b = s.bookings.find(x => x.id === job.bookingId);
  if (!b) return;
  const dry = s.dryRun || job.forceDryRun;
  const jar = getJar_();
  const base = { booking: b.label, date: job.date, time: b.start + ' for ' + b.hours + 'h', dryRun: dry };

  // # 1. Is the login still good? If not, don't try (checkSession_ emails you)
  if (!checkSession_(jar, b.pagePath)) { saveJar_(jar); return record_(Object.assign(base, { status: 'missed', detail: 'Your LibCal login had expired.' })); }

  // # 2. Daily limit: never book more hours in a day than the library allows
  const used = getJson_('BOOKED_HOURS', {})[job.date] || 0;
  if (used + b.hours > b.maxHoursPerDay) { saveJar_(jar); return record_(Object.assign(base, { status: 'skipped', detail: 'Already booked ' + used + 'h that day; the limit is ' + b.maxHoursPerDay + 'h.' })); }

  // # 3. Measure LibCal's clock, then wait for the exact release moment
  const target = job.releaseAt - clockOffsetMs_(b, jar);
  if (target - Date.now() > 5.5 * 60 * 1000) { saveJar_(jar); return record_(Object.assign(base, { status: 'missed', detail: 'Woke up too early to wait (Apps Script limit).' })); }
  while (Date.now() < target) Utilities.sleep(Math.min(target - Date.now(), 1000));

  // # 4. Up to 10 tries, about 300 ms apart. Rooms already taken are skipped.
  const skip = [];
  let lastDetail = 'The slots never opened.';
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const lateMs = Date.now() - target;
    try {
      const pick = pickSlot_(b, getGrid_(b, job.date, addDaysYmd_(job.date, 1), jar), job.date, skip);
      if (pick.slot) {
        if (dry) {
          saveJar_(jar);
          return record_(Object.assign(base, { status: 'dry run', room: pick.room.name, detail: 'Would have booked ' + pick.room.name + ' (try ' + attempt + ', ' + lateMs + ' ms after release). Nothing was booked.' }));
        }
        const r = bookSlot_(b, pick.room, pick.slot, job.date, jar);
        Logger.log('Try ' + attempt + ' (' + lateMs + ' ms after release): ' + pick.room.name + ' -> ' + r.status);
        if (r.status === 'booked') { saveJar_(jar); return afterBooking_(b, pick.room, r, base); }
        if (r.status === 'loggedOut') { saveJar_(jar); checkSession_(jar, b.pagePath); return record_(Object.assign(base, { status: 'missed', detail: 'Your LibCal login expired at release time.' })); }
        if (r.status === 'limit') { saveJar_(jar); return record_(Object.assign(base, { status: 'missed', detail: r.detail })); }
        if (r.status === 'taken') skip.push(pick.room.eid);
        lastDetail = r.detail || r.status;
      } else if (pick.opened) {
        saveJar_(jar);
        return record_(Object.assign(base, { status: 'missed', detail: 'All your rooms were already taken.' }));
      } else {
        lastDetail = 'The slots had not opened yet after ' + attempt + ' tries.';
      }
    } catch (err) {
      lastDetail = String(err.message || err);
      Logger.log('Try ' + attempt + ' failed: ' + lastDetail);
    }
    Utilities.sleep(TRY_GAP_MS);
  }
  saveJar_(jar);
  record_(Object.assign(base, { status: 'missed', detail: 'Gave up after ' + MAX_TRIES + ' tries. ' + lastDetail }));
}


// # ============================================================================
// # AFTER BOOKING: Calendar event, daily-limit count, result email
// # ============================================================================

function afterBooking_(b, room, r, base) {
  // # Count the hours toward the daily limit (old dates are dropped)
  const hours = getJson_('BOOKED_HOURS', {});
  const day = r.start.slice(0, 10);
  hours[day] = (hours[day] || 0) + b.hours;
  const keep = {};
  Object.keys(hours).filter(d => d >= addDaysYmd_(fmt_(new Date(), 'yyyy-MM-dd'), -2)).forEach(d => keep[d] = hours[d]);
  setJson_('BOOKED_HOURS', keep);

  // # Add the booking to your Google Calendar, with a reminder 20 minutes before
  let calNote = '';
  try {
    const start = laDate_(r.start.slice(0, 10), r.start.slice(11, 16));
    const end = laDate_(r.end.slice(0, 10), r.end.slice(11, 16));
    const ev = CalendarApp.getDefaultCalendar().createEvent('Study room: ' + room.name, start, end, {
      location: b.label,
      description: 'Booked automatically by library_booker.\nClaim the room within 15 minutes of the start, or it is released.\nThe cancel link is in LibCal\'s confirmation email.'
    });
    ev.addPopupReminder(20);
    calNote = ' Added to your Google Calendar.';
  } catch (e) {
    calNote = ' (Could not add the Calendar event: ' + e.message + ')';
  }
  return record_(Object.assign(base, { status: 'booked', room: room.name, detail: 'Booked ' + room.name + ', ' + r.start + ' to ' + r.end.slice(11) + '.' + calNote }));
}

// # Save the result (the last 30 are kept for the extension's popup) and email it to you
function record_(result) {
  result.at = fmt_(new Date(), 'yyyy-MM-dd HH:mm');
  const list = getJson_('RESULTS', []);
  list.unshift(result);
  setJson_('RESULTS', list.slice(0, 30));
  Logger.log(result.status.toUpperCase() + ': ' + result.detail);
  const label = { 'booked': 'Booked', 'dry run': 'Dry run', 'missed': 'Missed', 'skipped': 'Skipped' }[result.status] || result.status;
  sendMail_(label + ': ' + result.booking + ' on ' + result.date,
    result.detail + '\n\nBooking: ' + result.booking + '\nDate: ' + result.date + '\nTime: ' + result.time +
    (result.dryRun ? '\n\nDry run is ON, so nothing was actually booked. Turn it off in the extension\'s settings when you\'re ready.' : ''));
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
function checkSession_(jar, pagePath) {
  let ok;
  try { ok = isLoggedIn_(jar, pagePath); }
  catch (e) { Logger.log('Login check failed (network?): ' + e.message); return true; }  // # unsure is not "expired"
  const st = getJson_('SESSION', {});
  st.lastCheck = Date.now();
  st.loggedIn = ok;
  if (ok) {
    st.expiredSince = null; st.emailedAt = null; st.reminded = false;
  } else {
    if (!st.expiredSince) st.expiredSince = Date.now();
    const msg = 'Your saved LibCal login has expired, so no rooms can be booked.\n\nTo fix it: open berkeley.libcal.com in Chrome (with the library_booker extension installed) and log in with CalNet and Duo. The extension sends the new login to your script automatically.';
    if (!st.emailedAt) { sendMail_('Log into LibCal in Chrome', msg); st.emailedAt = Date.now(); }
    else if (!st.reminded && Date.now() - st.emailedAt > REMINDER_AFTER_H * 3600 * 1000) { sendMail_('Reminder: log into LibCal in Chrome', msg); st.reminded = true; }
  }
  setJson_('SESSION', st);
  return ok;
}

// # Runs every evening at about 8 PM
function dailySessionCheck() {
  if (!getSettings_().bookings.some(b => b.enabled)) return;   // # nothing to book, nothing to check
  const jar = getJar_();
  if (!Object.keys(jar).length) return;
  checkSession_(jar, firstPagePath_());
  saveJar_(jar);
}


// # ============================================================================
// # RELEASE-TIME FINDER: once an hour for 25 hours, note the furthest-ahead free slot
// # ============================================================================

function releaseFinderTick() {
  const f = getJson_('FINDER', null);
  if (!f) { stopReleaseFinder(); return; }
  const b = getSettings_().bookings.find(x => x.id === f.bookingId);
  if (!b) { stopReleaseFinder(); return; }
  const jar = getJar_();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  let furthest = 'error';
  try {
    const free = getGrid_(b, today, addDaysYmd_(today, 15), jar).filter(isFree_).map(s => String(s.start).slice(0, 16)).sort();
    furthest = free.length ? free[free.length - 1] : 'none';
  } catch (e) { furthest = 'error: ' + e.message; }
  saveJar_(jar);
  f.log.push({ at: fmt_(new Date(), 'EEE yyyy-MM-dd HH:mm'), furthest: furthest });
  f.runs++;
  setJson_('FINDER', f);
  if (f.runs >= 25) {
    stopReleaseFinder();
    const lines = f.log.map((x, i) => x.at + '  furthest free slot: ' + x.furthest + (i > 0 && x.furthest !== f.log[i - 1].furthest ? '   <-- changed' : ''));
    sendMail_('Release-time finder results for ' + b.label,
      'Each line is one hourly check. "<-- changed" marks when new slots appeared.\n' +
      'If it changes once a day, the release is "daily" at that hour. If it moves every hour, it is "rolling".\n\n' + lines.join('\n'));
  }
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
      setJson_('SETTINGS', cleanSettings_(msg.settings));
      ensureTriggers_();
      planner();
      return json_(Object.assign({ saved: true }, status_()));
    }
    if (msg.type === 'status') return json_(status_());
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
  // # If the login was marked expired, check right away so the popup can say "fixed"
  const st = getJson_('SESSION', {});
  if (st.loggedIn !== true) {
    checkSession_(jar, firstPagePath_());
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
    loggedIn: st.loggedIn === undefined ? null : st.loggedIn,
    lastCheck: when(st.lastCheck), expiredSince: when(st.expiredSince),
    upcoming: Object.keys(jobs).map(k => jobs[k]).sort((a, b) => a.releaseAt - b.releaseAt)
      .map(j => { const b = s.bookings.find(x => x.id === j.bookingId); return { booking: b ? b.label : '?', date: j.date, releaseAt: when(j.releaseAt) }; }),
    results: getJson_('RESULTS', []).slice(0, 10),
    finder: getJson_('FINDER', null) ? { runs: getJson_('FINDER', {}).runs } : null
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
