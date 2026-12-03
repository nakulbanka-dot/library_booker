// # ============================================================================
// # library_booker: the Apps Script engine
// # Runs in YOUR Google account. Books Berkeley LibCal study rooms the moment
// # they open, adds them to your Google Calendar, and emails you the result.
// # No AI, no API keys, no paid services. Paste this whole file into Code.gs.
// # How LibCal works is written up in docs/libcal-requests.md in the repo.
// # ============================================================================

// # Version number: shown in the extension and in emails. Bump it on every change.
const VERSION = '0.3.1';

// # Fixed facts about Berkeley's LibCal site
const LIBCAL = 'https://berkeley.libcal.com';
const TZ = 'America/Los_Angeles';
// # Websites whose login cookies we keep. libauth.com is Springshare's login service.
const COOKIE_HOSTS = ['berkeley.libcal.com', 'libauth.com'];
// # If a request gets sent to one of these, the saved login has expired and a human must log in.
const LOGIN_HOSTS = ['shib.berkeley.edu', 'auth.berkeley.edu'];

// # Moffitt's 4-person study rooms, in the order to try them: 5th floor first (opens 8 days ahead
// # at midnight), then the 4th floor (opens at midnight on the day itself). Checked 2026-12-02.
const MOFFITT_SMALL_ROOMS = [
  { name: 'Moffitt 5th floor (4-person rooms)', pagePath: '/reserve/moffitt-5', lid: 8868, gid: 16366,
    release: { mode: 'daily', daysAhead: 8, time: '00:00' },
    rooms: [['Hemlock', 62886], ['Ironwood', 62887], ['Juniper', 62888], ['Laurel', 62889], ['Mesquite', 62890], ['Palm', 62891], ['Redwood', 62892], ['Tamarack', 62893]].map(x => ({ eid: x[1], name: x[0] })) },
  { name: 'Moffitt 4th floor (4-person rooms)', pagePath: '/reserve/moffitt-4', lid: 8868, gid: 16363,
    release: { mode: 'daily', daysAhead: 0, time: '00:00' },
    rooms: [['Egret', 62878], ['Goldeneye', 62879], ['Quail', 62880], ['Tern', 62881], ['Warbler', 62882]].map(x => ({ eid: x[1], name: x[0] })) }
];
// # Booking pages with 8-person rooms (Moffitt's Van Houten rooms 415 and 417).
// # They are never the default, and if a booking includes them they are always tried LAST.
const BIG_ROOM_GIDS = [16365];

// # Politeness and timing limits at release time
const MAX_TRIES = 10;        // # at most 10 tries...
const TRY_GAP_MS = 300;      // # ...about 300 ms apart (about 5 seconds in total)
const CATCHUP_TRIES = 2;     // # dates that are already open get just 2 tries, once a day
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
  // # Plan right away instead of waiting for 6 PM, so dates that are already open (like tomorrow)
  // # get an attempt within a few minutes and tonight's midnight releases get their alarms.
  if (getSettings_().bookings.some(b => b.enabled)) {
    planner();
    const jobs = getJson_('JOBS', {});
    Object.keys(jobs).map(k => jobs[k]).sort((a, b) => a.releaseAt - b.releaseAt).forEach(j =>
      Logger.log((j.catchUp ? 'Trying soon (already open): ' : 'Alarm set: ') + j.date + ', page ' + ((j.sourceIndex || 0) + 1) +
        (j.catchUp ? '' : ', opens ' + fmt_(new Date(j.releaseAt), 'EEE MMM d, h:mm a'))));
    Logger.log('Practice mode is ' + (getSettings_().dryRun ? 'ON (nothing will really be booked).' : 'OFF (rooms will really be booked).'));
  }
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

// # Lists free slots for your first booking's rooms over the next 9 days.
function testFindSlots() {
  const b = firstBooking_();
  const jar = getJar_();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  b.sources.forEach(src => {
    const slots = getGrid_(src, today, addDaysYmd_(today, 9), jar);
    const mine = slots.filter(s => src.rooms.some(r => String(r.eid) === String(s.itemId)) && isFree_(s));
    Logger.log(src.name + ': ' + slots.length + ' slots in the grid, ' + mine.length + ' free in your rooms. First few:');
    mine.slice(0, 25).forEach(s => Logger.log('  ' + roomName_(src, s.itemId) + '  ' + s.start));
  });
  saveJar_(jar);
}

// # Runs the booking logic RIGHT NOW for your first booking's next date, as a dry run (never books).
function testDryRunNow() {
  const b = firstBooking_();
  const date = nextTargetDate_(b);
  runRelease_({ key: 'test', bookingId: b.id, date: date, sourceIndex: 0, releaseAt: Date.now(), forceDryRun: true, catchUp: true, loud: true });
  Logger.log('Done. Check the log above and your email.');
}

// # Schedules a dry run 10 minutes from now, to test that timers fire on time.
function testScheduledDryRun() {
  const b = firstBooking_();
  const releaseAt = Date.now() + 10 * 60 * 1000;
  scheduleJob_({ key: 'test|' + releaseAt, bookingId: b.id, date: nextTargetDate_(b), sourceIndex: 0, releaseAt: releaseAt, forceDryRun: true, loud: true }, releaseAt - WAKE_EARLY_MIN * 60 * 1000);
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
// # A booking has one or more "sources" (LibCal booking pages), tried in order.
// # Each source has its own rooms and its own release rule.
// # ============================================================================

// # Default settings. Dry run is ON until you switch it off in the extension.
const DEFAULT_SETTINGS = { dryRun: true, notifyEmail: '', bookings: [] };

// # Read the saved settings (or the defaults if nothing is saved yet).
// # Settings saved by an older version are upgraded once and saved back, so the nightly run
// # keeps working right after you paste in a new version, even before you click Save again.
function getSettings_() {
  const saved = getJson_('SETTINGS', {});
  if (Array.isArray(saved.bookings) && saved.bookings.some(b => !Array.isArray(b.sources))) {
    try {
      const upgraded = cleanSettings_(saved);
      setJson_('SETTINGS', upgraded);
      return Object.assign({}, DEFAULT_SETTINGS, upgraded);
    } catch (e) { Logger.log('Could not upgrade the saved settings: ' + e.message); }
  }
  return Object.assign({}, DEFAULT_SETTINGS, saved);
}

// # Which pages to try, in order, for one booking:
// # - settings from version 0.1 (one page, which defaulted to the 8-person Van Houten room)
// #   become all Moffitt 4-person rooms
// # - if the 8-person rooms are in the list, the 4-person pages go first and the 8-person ones last
function bookingSources_(b) {
  const copy = x => JSON.parse(JSON.stringify(x));
  let sources = b.sources;
  if (!Array.isArray(sources) && b.lid) {
    sources = Number(b.lid) === 8868 ? copy(MOFFITT_SMALL_ROOMS)
      : [{ name: b.label, pagePath: b.pagePath, lid: b.lid, gid: b.gid, rooms: b.rooms, release: b.release }];
  }
  if (!Array.isArray(sources)) return sources;
  const isBig = src => BIG_ROOM_GIDS.indexOf(Number(src.gid)) >= 0;
  if (sources.some(isBig)) {
    const small = sources.filter(x => !isBig(x));
    copy(MOFFITT_SMALL_ROOMS).forEach(p => { if (!small.some(x => Number(x.gid) === p.gid)) small.push(p); });
    sources = small.concat(sources.filter(isBig));
  }
  return sources;
}

// # Check settings from the extension before saving them, so a typo can't break the nightly run.
function cleanSettings_(s) {
  if (!s || !Array.isArray(s.bookings)) throw new Error('Settings must include a list of bookings');
  const out = { dryRun: s.dryRun !== false, notifyEmail: String(s.notifyEmail || '').trim(), bookings: [] };
  const hm = /^\d{2}:\d{2}$/, ymd = /^\d{4}-\d{2}-\d{2}$/;
  s.bookings.forEach((b, i) => {
    const name = 'Booking ' + (i + 1) + (b.label ? ' (' + b.label + ')' : '');
    // # Pages to try, in order (older settings are upgraded; 4-person rooms always come first)
    const wasOld = !Array.isArray(b.sources);
    const sources = bookingSources_(b);
    if (!Array.isArray(sources) || !sources.length) throw new Error(name + ': choose where to book (at least one booking page)');
    const cleanSources = sources.map((src, k) => {
      const sname = name + ', page ' + (k + 1);
      if (!src.lid || !src.gid) throw new Error(sname + ': library and group numbers are missing');
      if (!Array.isArray(src.rooms) || !src.rooms.length) throw new Error(sname + ': choose at least one room');
      const r = src.release || {};
      const mode = r.mode === 'rolling' ? 'rolling' : 'daily';
      const daysAhead = Number(r.daysAhead);
      if (!(daysAhead >= 0 && daysAhead <= 30)) throw new Error(sname + ': "days ahead" must be 0 to 30');
      if (mode === 'daily' && !hm.test(r.time || '')) throw new Error(sname + ': release time must look like 00:00');
      return {
        name: String(src.name || ('Page ' + (k + 1))).slice(0, 60),
        pagePath: String(src.pagePath || '/reserve/moffitt-5'),
        lid: Number(src.lid), gid: Number(src.gid),
        rooms: src.rooms.map(x => ({ eid: Number(x.eid), name: String(x.name || ('Room ' + x.eid)).slice(0, 60) })),
        release: { mode: mode, daysAhead: daysAhead, time: mode === 'daily' ? r.time : '' }
      };
    });
    const dates = (Array.isArray(b.dates) ? b.dates : []).map(String).filter(d => ymd.test(d)).sort();
    const days = (Array.isArray(b.days) ? b.days : []).map(Number).filter(d => d >= 0 && d <= 6);
    if (!dates.length && !days.length) throw new Error(name + ': choose days of the week or specific dates');

    // # Group booking: friends take back-to-back turns, each from their own account
    let group = null, start = b.start, hours = Number(b.hours);
    if (b.group && Array.isArray(b.group.members) && b.group.members.length) {
      const g = b.group;
      const members = g.members.map(m => ({ name: String(m.name || '').trim().slice(0, 40), email: String(m.email || '').trim().slice(0, 100) }));
      if (members.length < 2 || members.length > 8) throw new Error(name + ': a group needs 2 to 8 people');
      if (members.some(m => !m.name)) throw new Error(name + ': every group member needs a name');
      if (members.some(m => m.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email))) throw new Error(name + ': one of the group emails looks wrong');
      const me = Number(g.me), block = Number(g.blockHours);
      if (!(me >= 0 && me < members.length)) throw new Error(name + ': choose which group member you are');
      if (!(block >= 1 && block <= 4)) throw new Error(name + ': each turn must be 1 to 4 hours');
      if (!hm.test(g.start || '')) throw new Error(name + ': group start time must look like 06:00');
      if (Number(g.start.slice(0, 2)) + block * members.length > 24) throw new Error(name + ': the group plan can\'t run past midnight');
      group = { members: members, me: me, blockHours: block, start: g.start };
      start = addHoursHm_(g.start, me * block);
      hours = block;
    } else {
      if (!hm.test(start || '')) throw new Error(name + ': start time must look like 14:00');
      if (!(hours >= 1 && hours <= 4)) throw new Error(name + ': length must be 1 to 4 hours');
      if (Number(start.slice(0, 2)) + hours > 24) throw new Error(name + ': booking can\'t run past midnight');
    }
    out.bookings.push({
      id: String(b.id || Utilities.getUuid()),
      enabled: b.enabled !== false,
      label: String((wasOld && Number(b.lid) === 8868 ? 'Moffitt study room' : b.label) || ('Booking ' + (i + 1))).slice(0, 80),
      sources: cleanSources,
      days: days, dates: dates,
      start: start, hours: hours, group: group,
      maxHoursPerDay: Number(b.maxHoursPerDay) || 2
    });
  });
  return out;
}

// # The whole group's time window for a date (or null for a solo booking)
function groupWindow_(b) {
  if (!b.group) return null;
  return { start: b.group.start, hours: b.group.blockHours * b.group.members.length };
}

// # Shortcuts used by the test functions
function firstBooking_() {
  const b = getSettings_().bookings.find(x => x.enabled);
  if (!b) throw new Error('No bookings saved yet. Add one in the Chrome extension\'s settings page and click Save.');
  return b;
}
function firstPagePath_() {
  const b = getSettings_().bookings[0];
  return b && b.sources && b.sources[0] ? b.sources[0].pagePath : '/reserve/moffitt-5';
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

// # Which dates should this booking try for, starting today?
function targetDates_(b, today, lookAheadDays) {
  if (b.dates && b.dates.length) return b.dates.filter(d => d >= today && d <= addDaysYmd_(today, lookAheadDays));
  const out = [];
  for (let k = 0; k <= lookAheadDays; k++) {
    const d = addDaysYmd_(today, k);
    if (b.days.indexOf(dayOfWeek_(d)) >= 0) out.push(d);
  }
  return out;
}
// # The next date this booking will try for (used by the test functions)
function nextTargetDate_(b) {
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const maxAhead = Math.max.apply(null, b.sources.map(s => s.release.daysAhead));
  const list = targetDates_(b, today, maxAhead + 14);
  return list.find(d => d >= addDaysYmd_(today, maxAhead)) || list[0] || addDaysYmd_(today, maxAhead);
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
function isLoggedIn_(jar, pagePath) {
  const url = LIBCAL + '/spaces/auth?returnUrl=' + encodeURIComponent(pagePath || '/reserve/moffitt-5');
  return !follow_(url, jar).loggedOut;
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
function pickRoom_(b, src, slots, dateYmd, skipRooms, hintRoom) {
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
  const win = groupWindow_(b);
  // # 1st choice: the room a friend already booked for this group (read from your calendar invites)
  // # 2nd choice: a room where the whole group window is free. 3rd: any room where your turn is free.
  const pick = (hintRoom && rooms.find(r => r.name === hintRoom && allFree(r.eid, b.start, b.hours))) ||
    (win && rooms.find(r => allFree(r.eid, win.start, win.hours))) || rooms.find(r => allFree(r.eid, b.start, b.hours));
  if (!pick) return { opened: true, room: null };
  return { opened: true, room: pick, slot: free[pick.eid][b.start], wholeWindow: !!(win && allFree(pick.eid, win.start, win.hours)) };
}

// # Book one slot: add to cart -> submit times -> open booking page -> submit booking.
// # Returns { status: 'booked' | 'taken' | 'limit' | 'loggedOut' | 'error', ... }
function bookSlot_(b, src, room, slot, dateYmd, jar) {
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

  // # 2. Choose the end time for the length you asked for (LibCal lists the allowed end times)
  const wantEnd = libcalTime_(dateYmd, addHoursHm_(b.start, b.hours));
  let end = held.end, checksum = held.checksum;
  const i = (held.options || []).indexOf(wantEnd);
  if (held.end !== wantEnd && i >= 0) { end = held.options[i]; checksum = held.optionChecksums[i]; }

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

// # When do slots for this date open on this page? 'daily' = the whole day opens at a set time
// # N days before. 'rolling' = each slot opens exactly N days before it starts.
function releaseTime_(src, targetYmd, startHm) {
  if (src.release.mode === 'rolling') return new Date(laDate_(targetYmd, startHm).getTime() - src.release.daysAhead * 86400000);
  return laDate_(addDaysYmd_(targetYmd, -src.release.daysAhead), src.release.time);
}

// # Runs every evening (and whenever settings are saved):
// # - sets a one-time alarm a few minutes before each release in the next ~26 hours
// # - for dates that are ALREADY open but not booked yet, makes one quick attempt (once a day)
function planner() {
  const s = getSettings_();
  const now = Date.now(), horizon = now + 26 * 3600 * 1000;
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const jobs = getJson_('JOBS', {});
  const scheduled = Object.keys(jobs).map(k => jobs[k].key);
  const tried = getJson_('CATCHUP', {});
  let catchups = 0;
  s.bookings.filter(b => b.enabled).forEach(b => {
    const maxAhead = Math.max.apply(null, b.sources.map(x => x.release.daysAhead));
    targetDates_(b, today, maxAhead + 2).forEach(date => {
      if (bookedFor_(b.id, date)) return;
      if (laDate_(date, b.start).getTime() < now + 10 * 60 * 1000) return;   // # too late for this date
      b.sources.forEach((src, si) => {
        const key = b.id + '|' + date + '|' + si;
        if (scheduled.indexOf(key) >= 0) return;
        const releaseAt = releaseTime_(src, date, b.start).getTime();
        if (releaseAt > now + 60 * 1000 && releaseAt <= horizon) {
          scheduleJob_({ key: key, bookingId: b.id, date: date, sourceIndex: si, releaseAt: releaseAt }, releaseAt - WAKE_EARLY_MIN * 60 * 1000);
          scheduled.push(key);
        } else if (releaseAt <= now && tried[key] !== today && catchups < 6) {
          // # Already open: try once soon, quietly (a cancellation may have freed a room)
          scheduleJob_({ key: key, bookingId: b.id, date: date, sourceIndex: si, releaseAt: now, catchUp: true }, now + 60 * 1000 + catchups * 30 * 1000);
          tried[key] = today;
          scheduled.push(key);
          catchups++;
        }
      });
    });
  });
  Object.keys(tried).forEach(k => { if (tried[k] < addDaysYmd_(today, -2)) delete tried[k]; });
  setJson_('CATCHUP', tried);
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
  // # Two alarms can go off in the same minute (for example the 5th floor and the 4th floor at
  // # midnight). The lock makes them take turns editing the job list so neither undoes the other.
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
// # RELEASE TIME: check the login, wait for the exact second, then try (bounded)
// # ============================================================================

function runRelease_(job) {
  const s = getSettings_();
  const b = s.bookings.find(x => x.id === job.bookingId);
  if (!b) return;
  const src = b.sources[job.sourceIndex || 0];
  if (!src) return;
  if (bookedFor_(b.id, job.date) && !job.forceDryRun) return;   // # already booked from another page
  const dry = s.dryRun || job.forceDryRun;
  const isLast = (job.sourceIndex || 0) === b.sources.length - 1;
  // # Quiet results (no email): already-open retries and misses where a later page can still try
  const quiet = (r) => !job.loud && (job.catchUp || (r.status === 'missed' && !isLast) || r.status === 'skipped');
  const jar = getJar_();
  const base = { booking: b.label, page: src.name, date: job.date, time: niceTime_(b.start) + ' for ' + b.hours + 'h', dryRun: dry };
  const finish = (r) => { saveJar_(jar); return record_(Object.assign(base, r), quiet(r)); };

  // # 1. Is the login still good? If not, don't try (checkSession_ emails you)
  if (!checkSession_(jar, src.pagePath)) return finish({ status: 'missed', detail: 'Your LibCal login had expired.' });

  // # 2. Daily limit: never book more hours in a day than the library allows
  const used = getJson_('BOOKED_HOURS', {})[job.date] || 0;
  if (used + b.hours > b.maxHoursPerDay) return finish({ status: 'skipped', detail: 'Already booked ' + used + 'h that day; the limit is ' + b.maxHoursPerDay + 'h.' });

  // # 3. For a real release: measure LibCal's clock, then wait for the exact release moment
  const target = job.catchUp ? Date.now() : job.releaseAt - clockOffsetMs_(src, jar);
  if (target - Date.now() > 5.5 * 60 * 1000) return finish({ status: 'missed', detail: 'Woke up too early to wait (Apps Script limit).' });
  while (Date.now() < target) Utilities.sleep(Math.min(target - Date.now(), 1000));

  // # 4. A few quick tries. Rooms that turn out to be taken are skipped.
  const tries = job.catchUp ? CATCHUP_TRIES : MAX_TRIES;
  const hint = groupRoomHint_(b, job.date);
  const skip = [];
  let lastDetail = 'The slots never opened.';
  for (let attempt = 1; attempt <= tries; attempt++) {
    const lateMs = Date.now() - target;
    try {
      const pick = pickRoom_(b, src, getGrid_(src, job.date, addDaysYmd_(job.date, 1), jar), job.date, skip, hint);
      if (pick.room) {
        if (dry) return finish({ status: 'dry run', room: pick.room.name, detail: 'Would have booked ' + pick.room.name + ' (' + src.name + ') ' + niceTime_(b.start) + ' for ' + b.hours + 'h' + (b.group ? (pick.wholeWindow ? ', and the whole group window is free there' : '; the whole group window is NOT free in one room') : '') + ' (try ' + attempt + ', ' + lateMs + ' ms after start). Nothing was booked.' });
        const r = bookSlot_(b, src, pick.room, pick.slot, job.date, jar);
        Logger.log('Try ' + attempt + ' (' + lateMs + ' ms after release): ' + pick.room.name + ' -> ' + r.status);
        if (r.status === 'booked') { saveJar_(jar); return afterBooking_(b, src, pick.room, r, base); }
        if (r.status === 'loggedOut') { checkSession_(jar, src.pagePath); return finish({ status: 'missed', detail: 'Your LibCal login expired at release time.' }); }
        if (r.status === 'limit') return finish({ status: 'missed', detail: r.detail });
        if (r.status === 'taken') skip.push(pick.room.eid);
        lastDetail = r.detail || r.status;
      } else if (pick.opened) {
        return finish({ status: 'missed', detail: 'No room on ' + src.name + ' had ' + niceTime_(b.start) + ' for ' + b.hours + 'h free.' + (isLast ? '' : ' Will try the next page when it opens.') });
      } else {
        lastDetail = 'The slots had not opened yet after ' + attempt + ' tries.';
      }
    } catch (err) {
      lastDetail = String(err.message || err);
      Logger.log('Try ' + attempt + ' failed: ' + lastDetail);
    }
    Utilities.sleep(TRY_GAP_MS);
  }
  return finish({ status: 'missed', detail: 'Gave up after ' + tries + ' tries on ' + src.name + '. ' + lastDetail });
}


// # ============================================================================
// # AFTER BOOKING: Calendar event(s), "already booked" list, daily-limit count, result email
// # ============================================================================

function afterBooking_(b, src, room, r, base) {
  const day = r.start.slice(0, 10);
  markBooked_(b.id, day, { room: room.name, page: src.name, start: r.start, end: r.end });

  // # Count the hours toward the daily limit (old dates are dropped)
  const hours = getJson_('BOOKED_HOURS', {});
  hours[day] = (hours[day] || 0) + b.hours;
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
  return record_(Object.assign(base, { status: 'booked', room: room.name, detail: 'Booked ' + room.name + ' (' + src.name + '), ' + day + ' ' + niceTime_(r.start.slice(11, 16)) + ' to ' + niceTime_(r.end.slice(11, 16)) + '.' + calNote }), false);
}

// # For a group: did a friend already book a room for this date? Their invite is on your calendar,
// # titled "Study room: <room> (<name>'s turn)". Returns that room's name, or null.
function groupRoomHint_(b, dateYmd) {
  if (!b.group) return null;
  try {
    const others = b.group.members.filter((m, i) => i !== b.group.me).map(m => m.name);
    const events = CalendarApp.getDefaultCalendar().getEvents(laDate_(dateYmd, '00:00'), laDate_(addDaysYmd_(dateYmd, 1), '00:00'));
    for (let i = 0; i < events.length; i++) {
      const m = events[i].getTitle().match(/^Study room: (.+) \((.+)'s turn\)$/);
      if (m && others.indexOf(m[2]) >= 0) return m[1];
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
    const msg = 'Your saved LibCal login has expired, so no rooms can be booked.\n\nTo fix it: open berkeley.libcal.com in your browser (with the library_booker extension installed) and log in with CalNet and Duo. The extension sends the new login to your script automatically.';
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
  if (!Object.keys(jar).length) return;
  checkSession_(jar, firstPagePath_());
  saveJar_(jar);
}


// # ============================================================================
// # RELEASE-TIME FINDER: once an hour for 25 hours, note how far ahead each page is open
// # ============================================================================

function releaseFinderTick() {
  const f = getJson_('FINDER', null);
  if (!f) { stopReleaseFinder(); return; }
  const b = getSettings_().bookings.find(x => x.id === f.bookingId);
  if (!b) { stopReleaseFinder(); return; }
  const jar = getJar_();
  const today = fmt_(new Date(), 'yyyy-MM-dd');
  const entry = { at: fmt_(new Date(), 'EEE yyyy-MM-dd HH:mm') };
  b.sources.forEach(src => {
    try {
      const slots = getGrid_(src, today, addDaysYmd_(today, 15), jar).map(s => String(s.start).slice(0, 16)).sort();
      entry[src.name] = slots.length ? slots[slots.length - 1] : 'none';
    } catch (e) { entry[src.name] = 'error: ' + e.message; }
  });
  saveJar_(jar);
  f.log.push(entry);
  f.runs++;
  setJson_('FINDER', f);
  if (f.runs >= 25) {
    stopReleaseFinder();
    const lines = f.log.map((x, i) => x.at + '  ' + b.sources.map(src => src.name + ' open until ' + x[src.name] + (i > 0 && x[src.name] !== f.log[i - 1][src.name] ? ' <-- changed' : '')).join(' | '));
    sendMail_('Release-time finder results',
      'Each line is one hourly check: the last slot LibCal shows for each page. "<-- changed" marks when a new day appeared.\n\n' + lines.join('\n'));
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
    upcoming: Object.keys(jobs).map(k => jobs[k]).filter(j => !j.catchUp).sort((a, b) => a.releaseAt - b.releaseAt)
      .map(j => {
        const b = s.bookings.find(x => x.id === j.bookingId);
        const src = b && b.sources[j.sourceIndex || 0];
        return { booking: b ? b.label : '?', page: src ? src.name : '', date: j.date, releaseAt: when(j.releaseAt) };
      }),
    booked: getJson_('BOOKED', {}),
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
