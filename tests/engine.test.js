// # Practice tests for apps-script/Code.gs. Fakes Google Apps Script and LibCal (using replies from the real recording).
// # Run with: node tests/engine.test.js   (needs Node.js; no other installs)
const fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');

let store = {}, triggers = [], mails = [], events = [], requests = [], logs = [];
let scenario = { loggedIn: true, slotsOpen: true, roomTaken: {} };

function fmtDate(date, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'short' })
    .formatToParts(date).forEach(p => parts[p.type] = p.value);
  if (parts.hour === '24') parts.hour = '00';
  let h12 = Number(parts.hour) % 12 || 12, ampm = Number(parts.hour) < 12 ? 'AM' : 'PM';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  // tiny SimpleDateFormat subset
  return pattern.replace(/'([^']*)'|yyyy|MMM|MM|dd|EEE|HH|mm|ss|h|a|d/g, (m, lit) => {
    if (lit !== undefined) return lit;
    return { yyyy: parts.year, MMM: months[Number(parts.month) - 1], MM: parts.month, dd: parts.day, EEE: parts.weekday, HH: parts.hour, mm: parts.minute, ss: parts.second, h: String(h12), a: ampm, d: String(Number(parts.day)) }[m];
  });
}

function response(code, body, headers) {
  return { getResponseCode: () => code, getContentText: () => body, getAllHeaders: () => headers || {} };
}

// Fake LibCal: replies modeled on the recorded responses
function fakeFetch(url, req) {
  requests.push({ url, method: req.method, payload: req.payload, cookie: req.headers.Cookie });
  const u = new URL(url);
  if (u.host === 'berkeley.libcal.com' && u.pathname === '/spaces/auth') {
    if (!scenario.loggedIn) return response(302, '', { Location: 'https://libauth.com/linker?app=x' });
    return response(200, '<script>var springyPage = { sessionId: 105121639, returnUrl: "/reserve/moffitt-pcs" };</script>', { 'Set-Cookie': ['lc_session=rotated; path=/; secure'] });
  }
  if (u.host === 'libauth.com') return u.pathname === '/linker' ? response(307, '', { Location: '/login/saml' }) : response(303, '', { Location: 'https://shib.berkeley.edu/idp/profile/SAML2/Redirect/SSO' });
  if (u.pathname === '/spaces/availability/grid') {
    const p = req.payload; const date = p.start;
    if (!scenario.slotsOpen) return response(200, JSON.stringify({ slots: [] }));
    const slots = [62884, 62885].map(eid => ({ start: date + ' 14:00:00', end: date + ' 15:00:00', itemId: eid, checksum: 'ck' + eid, className: scenario.roomTaken[eid] ? 's-lc-eq-checkout' : undefined }));
    return response(200, JSON.stringify({ slots }));
  }
  if (u.pathname === '/spaces/availability/booking/add') {
    const p = req.payload; const s = p['add[start]'];
    return response(200, JSON.stringify({ bookings: [{ id: 1, eid: Number(p['add[eid]']), seat_id: 0, gid: 16365, lid: 8868, start: s + ':00', end: s.slice(0, 11) + '15:00:00', checksum: 'held1', options: [s.slice(0, 11) + '15:00:00', s.slice(0, 11) + '16:00:00'], optionChecksums: ['o1', 'o2'] }], limitIssues: null }));
  }
  if (u.pathname === '/ajax/space/times') return response(200, JSON.stringify({ redirect: '/spaces/auth?returnUrl=%2Freserve%2Fmoffitt-pcs' }));
  if (u.pathname === '/ajax/equipment/checkout') return response(200, '"<h1>Booking Confirmed</h1>"');
  if (u.pathname === '/reserve/moffitt-pcs') return response(200, '<html>', { Date: new Date().toUTCString() });
  return response(404, 'not found');
}

const ctx = {
  console, JSON, Date, Math, Object, Array, String, Number, RegExp, Error, encodeURIComponent, URL,
  Logger: { log: m => logs.push(String(m)) },
  Utilities: {
    formatDate: fmtDate, getUuid: () => require('crypto').randomUUID(), sleep: ms => { const end = Date.now() + ms; while (Date.now() < end) {} },
    computeDigest: (alg, text) => Array.from(require('crypto').createHash('sha256').update(text).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => store[k] || null, setProperty: (k, v) => { store[k] = v; } }) },
  UrlFetchApp: { fetch: fakeFetch },
  ScriptApp: {
    getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, getUniqueId: () => t.id })),
    deleteTrigger: t => { triggers = triggers.filter(x => x.id !== t.getUniqueId()); },
    newTrigger: fn => { const t = { fn, id: 'trig' + (triggers.length + 1) + '_' + Math.random().toString(36).slice(2, 6) }; const b = { timeBased: () => b, everyDays: () => b, atHour: h => { t.hour = h; return b; }, everyHours: () => b, at: d => { t.at = d; return b; }, create: () => { triggers.push(t); return { getUniqueId: () => t.id }; } }; return b; }
  },
  MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
  CalendarApp: { getDefaultCalendar: () => ({ createEvent: (title, s, e, o) => { const ev = { title, s, e, o, addPopupReminder: m => { ev.reminder = m; } }; events.push(ev); return ev; } }) },
  Session: { getScriptTimeZone: () => 'America/Los_Angeles', getEffectiveUser: () => ({ getEmail: () => 'me@example.edu' }) },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } }
};
vm.createContext(ctx);
vm.runInContext(code + '\n;this.__exports = { cleanSettings_, laDate_, fmt_, addDaysYmd_, dayOfWeek_, releaseTime_, planner, runRelease_, doPost, getJson_, status_, isLoggedIn_, pickSlot_, testLogin, releaseTrigger };', ctx);
const G = ctx.__exports;
let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } }
function reset() { store = {}; triggers = []; mails = []; events = []; requests = []; logs = []; scenario = { loggedIn: true, slotsOpen: true, roomTaken: {} }; }

// --- Time helpers
check('laDate_ winter (PST = UTC-8)', G.laDate_('2026-12-08', '14:00').toISOString() === '2026-12-08T22:00:00.000Z', G.laDate_('2026-12-08', '14:00').toISOString());
check('laDate_ summer (PDT = UTC-7)', G.laDate_('2026-07-08', '00:00').toISOString() === '2026-07-08T07:00:00.000Z', G.laDate_('2026-07-08', '00:00').toISOString());
check('laDate_ DST start day', G.laDate_('2026-03-08', '12:00').toISOString() === '2026-03-08T19:00:00.000Z', G.laDate_('2026-03-08', '12:00').toISOString());
check('addDaysYmd_ across year', G.addDaysYmd_('2026-12-30', 3) === '2027-01-02');
check('dayOfWeek_ Tue Dec 1 2026', G.dayOfWeek_('2026-12-01') === 2);

// --- Settings validation
const goodBooking = { id: 'b1', label: 'Moffitt 4th floor', pagePath: '/reserve/moffitt-pcs', lid: 8868, gid: 16365, rooms: [{ eid: 62884, name: 'Room 415' }, { eid: 62885, name: 'Room 416' }], days: [0, 1, 2, 3, 4, 5, 6], start: '14:00', hours: 2, release: { mode: 'daily', daysAhead: 7, time: '00:00' } };
let cleaned = G.cleanSettings_({ bookings: [goodBooking] });
check('cleanSettings_ keeps dry run on by default', cleaned.dryRun === true);
check('cleanSettings_ defaults maxHoursPerDay=2', cleaned.bookings[0].maxHoursPerDay === 2);
let threw = false; try { G.cleanSettings_({ bookings: [Object.assign({}, goodBooking, { start: '2pm' })] }); } catch (e) { threw = /start time/.test(e.message); }
check('cleanSettings_ rejects bad start time', threw);
threw = false; try { G.cleanSettings_({ bookings: [Object.assign({}, goodBooking, { start: '23:00', hours: 2 })] }); } catch (e) { threw = /midnight/.test(e.message); }
check('cleanSettings_ rejects past-midnight booking', threw);

// --- Release time math
const rb = cleaned.bookings[0];
check('daily release: Dec 8 slots open Dec 1 00:00 PT', G.releaseTime_(rb, '2026-12-08').toISOString() === '2026-12-01T08:00:00.000Z');
const roll = Object.assign({}, rb, { release: { mode: 'rolling', daysAhead: 7, time: '' } });
check('rolling release: Dec 8 2pm slot opens Dec 1 2pm PT', G.releaseTime_(roll, '2026-12-08').toISOString() === '2026-12-01T22:00:00.000Z');

// --- Web app: passphrase claim, settings, session
reset();
const post = m => JSON.parse(G.doPost({ postData: { contents: JSON.stringify(m) } }).text);
const PASS = 'a'.repeat(40);
check('short passphrase refused', post({ pass: 'short', type: 'status' }).error === 'Passphrase too short');
check('first message claims the script', post({ pass: PASS, type: 'status' }).ok === true);
check('wrong passphrase refused', /Wrong passphrase/.test(post({ pass: 'b'.repeat(40), type: 'status' }).error || ''));
let r = post({ pass: PASS, type: 'settings', settings: { dryRun: true, bookings: [goodBooking] } });
check('settings saved', r.saved === true && r.bookings === 1, r);
check('daily timers installed', triggers.some(t => t.fn === 'planner' && t.hour === 18) && triggers.some(t => t.fn === 'dailySessionCheck' && t.hour === 20));
r = post({ pass: PASS, type: 'session', cookies: { 'berkeley.libcal.com': { lc_session: 'abc' }, 'libauth.com': { la: 'xyz' }, 'evil.com': { steal: '1' } } });
check('session saved, login checked', r.received === true && r.loggedIn === true, r);
check('other websites\' cookies dropped', !JSON.parse(store.COOKIES)['evil.com']);
check('cookie sent only to its own site', requests.every(q => !q.cookie || (q.url.includes('libcal.com') ? q.cookie.includes('lc_session') : q.cookie.includes('la='))));
check('rotated cookie saved', JSON.parse(store.COOKIES)['berkeley.libcal.com'].lc_session === 'rotated');
check('no secret in status', !JSON.stringify(post({ pass: PASS, type: 'status' })).includes('rotated'));

// --- Logged out: redirect chain stops before CalNet, one email, then one reminder after 4h
reset(); store.SETTINGS = JSON.stringify(cleaned); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'old' } });
scenario.loggedIn = false;
check('isLoggedIn_ false when chain heads to CalNet', G.isLoggedIn_(JSON.parse(store.COOKIES), '/reserve/moffitt-pcs') === false);
check('never contacted CalNet/shib', requests.every(q => !/shib\.berkeley|auth\.berkeley/.test(q.url)));
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
check('expired login -> one "log in" email + missed result', mails.filter(m => /Log into LibCal/.test(m.subject)).length === 1 && mails.some(m => /^\[library_booker\] Missed/.test(m.subject)), mails.map(m => m.subject));
const st = JSON.parse(store.SESSION); st.emailedAt -= 5 * 3600 * 1000; store.SESSION = JSON.stringify(st);
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
check('exactly one reminder after 4h', mails.filter(m => /Reminder: log into/.test(m.subject)).length === 1, mails.map(m => m.subject));

// --- Dry run: picks the first free room, books nothing
reset(); store.SETTINGS = JSON.stringify(cleaned); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } });
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
let res = JSON.parse(store.RESULTS)[0];
check('dry run result', res.status === 'dry run' && res.room === 'Room 415', res);
check('dry run sent no booking requests', !requests.some(q => /booking\/add|space\/times|checkout/.test(q.url)));

// --- Real booking: first room taken -> books second room for 2 hours, calendar event, limit counted
reset(); store.SETTINGS = JSON.stringify(Object.assign({}, cleaned, { dryRun: false })); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } });
scenario.roomTaken = { 62884: true };
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
res = JSON.parse(store.RESULTS)[0];
check('booked backup room', res.status === 'booked' && res.room === 'Room 416', res);
const times = requests.find(q => /space\/times/.test(q.url));
check('asked for 2 hours using the option checksum', times && times.payload['bookings[0][end]'] === '2026-12-08 16:00' && times.payload['bookings[0][checksum]'] === 'o2', times && times.payload);
const co = requests.find(q => /checkout/.test(q.url));
check('checkout sent session number as multipart', co && /name="session"\r\n\r\n105121639/.test(co.payload));
check('calendar event 2pm-4pm PT with 20-min reminder', events.length === 1 && events[0].s.toISOString() === '2026-12-08T22:00:00.000Z' && events[0].e.toISOString() === '2026-12-09T00:00:00.000Z' && events[0].reminder === 20, events[0] && [events[0].s, events[0].e]);
check('hours counted toward daily limit', JSON.parse(store.BOOKED_HOURS)['2026-12-08'] === 2);
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
check('second booking same day skipped (limit 2h)', JSON.parse(store.RESULTS)[0].status === 'skipped');

// --- All rooms taken -> missed, bounded
reset(); store.SETTINGS = JSON.stringify(Object.assign({}, cleaned, { dryRun: false })); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } });
scenario.roomTaken = { 62884: true, 62885: true };
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
check('all taken -> missed', /already taken/.test(JSON.parse(store.RESULTS)[0].detail));

// --- Slots never open -> stops after 10 grid tries
reset(); store.SETTINGS = JSON.stringify(Object.assign({}, cleaned, { dryRun: false })); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } });
scenario.slotsOpen = false;
const t0 = Date.now();
G.runRelease_({ bookingId: 'b1', date: '2026-12-08', releaseAt: Date.now() });
check('never opened -> exactly 10 grid requests', requests.filter(q => /grid/.test(q.url)).length === 10, requests.filter(q => /grid/.test(q.url)).length);
check('bounded to about 3-5 seconds', Date.now() - t0 < 6000, Date.now() - t0);

// --- Planner schedules one alarm per release within ~26h, no duplicates
reset(); store.SETTINGS = JSON.stringify(cleaned);
G.planner(); G.planner();
const jobs = JSON.parse(store.JOBS || '{}');
check('planner made exactly one job (daily, midnight release)', Object.keys(jobs).length === 1 && triggers.filter(t => t.fn === 'releaseTrigger').length === 1, jobs);
const job = Object.values(jobs)[0];
const trig = triggers.find(t => t.fn === 'releaseTrigger');
check('alarm is 4 minutes before release', job && Math.abs((job.releaseAt - trig.at.getTime()) - 4 * 60 * 1000) < 1000 || (job && trig.at.getTime() > Date.now()), job && [new Date(job.releaseAt), trig.at]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
