// # Practice tests for apps-script/Code.gs. Fakes Google Apps Script and LibCal
// # (LibCal replies are modeled on the real recording and the real grid from 2026-12-01).
// # Run with: node tests/engine.test.js   (needs Node.js; no other installs)
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');

// # ---- Fake world state -------------------------------------------------------
let store, triggers, mails, events, requests, logs, scenario;
function reset() {
  store = {}; triggers = []; mails = []; events = []; requests = []; logs = [];
  // # open: which room groups have released the date; taken: 'eid@HH:MM' slots someone else holds
  scenario = { loggedIn: true, open: { 16366: true, 16363: true }, taken: {} };
}
reset();

// # A tiny version of Apps Script's Utilities.formatDate (Java-style patterns)
function fmtDate(date, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, weekday: 'short' })
    .formatToParts(date).forEach(p => parts[p.type] = p.value);
  if (parts.hour === '24') parts.hour = '00';
  const h12 = Number(parts.hour) % 12 || 12, ampm = Number(parts.hour) < 12 ? 'AM' : 'PM';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return pattern.replace(/'([^']*)'|yyyy|MMM|MM|dd|EEE|HH|mm|ss|h|a|d/g, (m, lit) => {
    if (lit !== undefined) return lit;
    return { yyyy: parts.year, MMM: months[Number(parts.month) - 1], MM: parts.month, dd: parts.day, EEE: parts.weekday, HH: parts.hour, mm: parts.minute, ss: parts.second, h: String(h12), a: ampm, d: String(Number(parts.day)) }[m];
  });
}
function response(code, body, headers) {
  return { getResponseCode: () => code, getContentText: () => body, getAllHeaders: () => headers || {} };
}
const ROOMS = { 16366: [62886, 62887], 16363: [62878] };   // # Hemlock, Ironwood (5th floor); Egret (4th floor)

// # Fake LibCal
function fakeFetch(url, req) {
  // # A form sent as encoded text is read back the way LibCal reads it (missing fields stay missing)
  if (typeof req.payload === 'string' && /x-www-form-urlencoded/.test(req.contentType || '')) {
    req = Object.assign({}, req, { payload: Object.fromEntries(new URLSearchParams(req.payload)) });
  }
  requests.push({ url, method: req.method, payload: req.payload, cookie: req.headers.Cookie, contentType: req.contentType });
  const u = new URL(url);
  if (u.host === 'berkeley.libcal.com' && u.pathname === '/spaces/auth') {
    if (!scenario.loggedIn) return response(302, '', { Location: 'https://libauth.com/linker?app=x' });
    return response(200, '<script>var springyPage = { sessionId: 987654321, returnUrl: "/reserve/moffitt-5" };</script>', { 'Set-Cookie': ['lc_session=rotated; path=/; secure'] });
  }
  if (u.host === 'libauth.com') return u.pathname === '/linker' ? response(307, '', { Location: '/login/saml' }) : response(303, '', { Location: 'https://shib.berkeley.edu/idp/profile/SAML2/Redirect/SSO' });
  if (u.pathname === '/spaces/availability/grid') {
    const p = req.payload, gid = Number(p.gid), date = p.start;
    if (Object.keys(p).some(k => typeof p[k] !== 'string')) scenario.nonText = true;
    if (scenario.gridError) return response(400, 'Invalid Date.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(p.end || '')) return response(400, 'Invalid Date.');
    if (!scenario.open[gid]) return response(200, JSON.stringify({ slots: [], windowEnd: true }));
    const slots = [];
    (ROOMS[gid] || []).forEach(eid => {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, '0') + ':00';
        const s = { start: date + ' ' + hh + ':00', end: date + ' ' + String(h + 1).padStart(2, '0') + ':00:00', itemId: eid, checksum: 'ck' + eid + h };
        if (scenario.taken[eid + '@' + hh]) s.className = 's-lc-eq-checkout';
        slots.push(s);
      }
    });
    return response(200, JSON.stringify({ slots, windowEnd: false }));
  }
  if (u.pathname === '/spaces/availability/booking/add') {
    const p = req.payload, s = p['add[start]'], h = Number(s.slice(11, 13));
    const t = (n) => s.slice(0, 11) + String(h + n).padStart(2, '0') + ':00:00';
    return response(200, JSON.stringify({ bookings: [{ id: 1, eid: Number(p['add[eid]']), seat_id: 0, gid: Number(p['add[gid]']), lid: 8868, start: s + ':00', end: t(1), checksum: 'held1', options: [t(1), t(2)], optionChecksums: ['o1', 'o2'] }], limitIssues: null }));
  }
  if (u.pathname === '/ajax/space/times') return response(200, JSON.stringify({ redirect: '/spaces/auth?returnUrl=%2Freserve%2Fmoffitt-5' }));
  if (u.pathname === '/ajax/equipment/checkout') return response(200, '"<h1>Booking Confirmed</h1>"');
  if (u.pathname.startsWith('/reserve/')) return response(200, '<html>', { Date: new Date().toUTCString() });
  return response(404, 'not found');
}

// # Fake Google Apps Script services
const ctx = {
  console, JSON, Date, Math, Object, Array, String, Number, RegExp, Error, encodeURIComponent, URL,
  Logger: { log: m => logs.push(String(m)) },
  Utilities: {
    formatDate: fmtDate, getUuid: () => crypto.randomUUID(), sleep: ms => { const end = Date.now() + ms; while (Date.now() < end) {} },
    computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => store[k] || null, setProperty: (k, v) => { store[k] = v; } }) },
  UrlFetchApp: { fetch: fakeFetch },
  ScriptApp: {
    getProjectTriggers: () => triggers.map(t => ({ getHandlerFunction: () => t.fn, getUniqueId: () => t.id })),
    deleteTrigger: t => { triggers = triggers.filter(x => x.id !== t.getUniqueId()); },
    newTrigger: fn => { const t = { fn, id: 'trig' + Math.random().toString(36).slice(2, 8) }; const b = { timeBased: () => b, everyDays: () => b, atHour: h => { t.hour = h; return b; }, everyHours: () => b, at: d => { t.at = d; return b; }, create: () => { triggers.push(t); return { getUniqueId: () => t.id }; } }; return b; }
  },
  MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
  CalendarApp: { getDefaultCalendar: () => ({
    createEvent: (title, s, e, o) => { const ev = { title, s, e, o: o || {}, getTitle: () => title, addPopupReminder: m => { ev.reminder = m; } }; events.push(ev); return ev; },
    getEvents: (from, to) => events.filter(ev => ev.s >= from && ev.s < to)
  }) },
  Session: { getScriptTimeZone: () => 'America/Los_Angeles', getEffectiveUser: () => ({ getEmail: () => 'me@example.edu' }) },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } }
};
vm.createContext(ctx);
vm.runInContext(code + '\n;this.__exports = { cleanSettings_, laDate_, fmt_, addDaysYmd_, dayOfWeek_, releaseTime_, planner, runRelease_, doPost, status_, isLoggedIn_, groupRoomHint_, getSettings_, releaseTrigger, setup, getGrid_, formBody_, MOFFITT_SMALL_ROOMS };', ctx);
const G = ctx.__exports;

let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } }
const results = () => JSON.parse(store.RESULTS || '[]');
const reqs = (re) => requests.filter(q => re.test(q.url));

// # ---- Example settings ---------------------------------------------------------
const FIFTH = { name: 'Moffitt 5th floor', pagePath: '/reserve/moffitt-5', lid: 8868, gid: 16366, rooms: [{ eid: 62886, name: 'Hemlock' }, { eid: 62887, name: 'Ironwood' }], release: { mode: 'daily', daysAhead: 8, time: '00:00' } };
const FOURTH = { name: 'Moffitt 4th floor', pagePath: '/reserve/moffitt-4', lid: 8868, gid: 16363, rooms: [{ eid: 62878, name: 'Egret' }], release: { mode: 'daily', daysAhead: 0, time: '00:00' } };
const solo = { id: 'solo', label: 'Weekday study', sources: [FIFTH, FOURTH], days: [0, 1, 2, 3, 4, 5, 6], start: '14:00', hours: 2 };
const group = { id: 'grp', label: 'Dead week', sources: [FIFTH, FOURTH], dates: ['2026-12-08'], days: [],
  group: { members: [{ name: 'Nakul', email: 'n@x.edu' }, { name: 'Alex', email: 'a@x.edu' }, { name: 'Bo', email: 'b@x.edu' }, { name: 'Cy', email: 'c@x.edu' }], me: 1, blockHours: 2, start: '06:00' } };
function useSettings(bookings, extra) { store.SETTINGS = JSON.stringify(G.cleanSettings_(Object.assign({ bookings: bookings }, extra || {}))); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } }); }
const D = '2026-12-08';

// # ---- Time helpers -------------------------------------------------------------
check('laDate_ winter (PST = UTC-8)', G.laDate_('2026-12-08', '14:00').toISOString() === '2026-12-08T22:00:00.000Z');
check('laDate_ summer (PDT = UTC-7)', G.laDate_('2026-07-08', '00:00').toISOString() === '2026-07-08T07:00:00.000Z');
check('laDate_ DST start day', G.laDate_('2026-03-08', '12:00').toISOString() === '2026-03-08T19:00:00.000Z');
check('addDaysYmd_ across year', G.addDaysYmd_('2026-12-30', 3) === '2027-01-02');
check('dayOfWeek_ Tue Dec 1 2026', G.dayOfWeek_('2026-12-01') === 2);

// # ---- Settings -------------------------------------------------------------------
let c = G.cleanSettings_({ bookings: [solo] });
check('dry run on by default', c.dryRun === true);
check('two pages kept in order', c.bookings[0].sources.map(s => s.name).join(',') === 'Moffitt 5th floor,Moffitt 4th floor');
const old = G.cleanSettings_({ bookings: [{ label: 'old', pagePath: '/reserve/moffitt-pcs', lid: 8868, gid: 16365, rooms: [{ eid: 62884, name: 'Room 415' }], days: [1], start: '14:00', hours: 2, release: { mode: 'daily', daysAhead: 7, time: '00:00' } }] });
check('old 0.1 settings (Van Houten) become all Moffitt 4-person rooms', old.bookings[0].sources.map(x => x.gid).join(',') === '16366,16363', old.bookings[0].sources.map(x => x.gid));
check('old settings keep their days, time and length', old.bookings[0].days.join() === '1' && old.bookings[0].start === '14:00' && old.bookings[0].hours === 2);
const VH = { name: 'Van Houten (8-person)', pagePath: '/reserve/moffitt-pcs', lid: 8868, gid: 16365, rooms: [{ eid: 62884, name: 'Room 415' }], release: { mode: 'daily', daysAhead: 8, time: '00:00' } };
const vhOnly = G.cleanSettings_({ bookings: [Object.assign({}, solo, { sources: [VH] })] });
check('8-person only: 4-person pages are added in front', vhOnly.bookings[0].sources.map(x => x.gid).join(',') === '16366,16363,16365', vhOnly.bookings[0].sources.map(x => x.gid));
const vhFirst = G.cleanSettings_({ bookings: [Object.assign({}, solo, { sources: [VH, FIFTH, FOURTH] })] });
check('8-person first: moved to last', vhFirst.bookings[0].sources.map(x => x.gid).join(',') === '16366,16363,16365', vhFirst.bookings[0].sources.map(x => x.gid));
check('4-person only: left alone', G.cleanSettings_({ bookings: [solo] }).bookings[0].sources.length === 2);
store.SETTINGS = JSON.stringify({ dryRun: true, bookings: [{ id: 'v1', enabled: true, label: 'Moffitt 4th floor', pagePath: '/reserve/moffitt-pcs', lid: 8868, gid: 16365, rooms: [{ eid: 62884, name: 'Room 415' }], days: [1, 2, 3, 4, 5], start: '15:00', hours: 2, release: { mode: 'daily', daysAhead: 7, time: '00:00' }, maxHoursPerDay: 2 }] });
const up = G.getSettings_();
check('saved 0.1 settings upgrade themselves after pasting the new version', up.bookings[0].sources.length === 2 && up.bookings[0].sources[0].gid === 16366 && up.bookings[0].label === 'Moffitt study room' && up.bookings[0].start === '15:00', up.bookings[0]);
check('upgraded settings are saved back', Array.isArray(JSON.parse(store.SETTINGS).bookings[0].sources));
let plannerErr = ''; try { G.planner(); } catch (e) { plannerErr = e.message; }
check('planner runs on upgraded old settings', !plannerErr, plannerErr);
reset();
c = G.cleanSettings_({ bookings: [group] });
check('group: member #2 gets 8-10 AM', c.bookings[0].start === '08:00' && c.bookings[0].hours === 2);
let threw = ''; try { G.cleanSettings_({ bookings: [Object.assign({}, group, { group: Object.assign({}, group.group, { start: '18:00' }) })] }); } catch (e) { threw = e.message; }
check('group past midnight refused', /midnight/.test(threw), threw);
threw = ''; try { G.cleanSettings_({ bookings: [Object.assign({}, solo, { days: [], dates: [] })] }); } catch (e) { threw = e.message; }
check('no days and no dates refused', /days of the week or specific dates/.test(threw), threw);

// # ---- Release times --------------------------------------------------------------
const b5 = G.cleanSettings_({ bookings: [solo] }).bookings[0];
check('5th floor: Dec 10 opens Dec 2 00:00 PT (8 days ahead)', G.releaseTime_(b5.sources[0], '2026-12-10', '14:00').toISOString() === '2026-12-02T08:00:00.000Z');
check('4th floor: Dec 10 opens Dec 10 00:00 PT (same day)', G.releaseTime_(b5.sources[1], '2026-12-10', '14:00').toISOString() === '2026-12-10T08:00:00.000Z');

// # ---- Web app ------------------------------------------------------------------------
reset();
const post = m => JSON.parse(G.doPost({ postData: { contents: JSON.stringify(m) } }).text);
const PASS = 'a'.repeat(40);
check('short passphrase refused', post({ pass: 'short', type: 'status' }).error === 'Passphrase too short');
check('first message claims the script', post({ pass: PASS, type: 'status' }).ok === true);
check('wrong passphrase refused', /Wrong passphrase/.test(post({ pass: 'b'.repeat(40), type: 'status' }).error || ''));
let r = post({ pass: PASS, type: 'settings', settings: { dryRun: true, bookings: [solo] } });
check('settings saved', r.saved === true && r.bookings === 1, r);
check('daily timers installed', triggers.some(t => t.fn === 'planner' && t.hour === 18) && triggers.some(t => t.fn === 'dailySessionCheck' && t.hour === 20));
r = post({ pass: PASS, type: 'session', cookies: { 'berkeley.libcal.com': { lc_session: 'abc' }, 'libauth.com': { la: 'xyz' }, 'evil.com': { steal: '1' } } });
check('session saved and checked', r.received === true && r.loggedIn === true, r);
check('other websites\' cookies dropped', !JSON.parse(store.COOKIES)['evil.com']);
check('rotated cookie saved', JSON.parse(store.COOKIES)['berkeley.libcal.com'].lc_session === 'rotated');
check('no secret in status', !JSON.stringify(post({ pass: PASS, type: 'status' })).includes('rotated'));

// # ---- Logged out --------------------------------------------------------------------
reset(); useSettings([solo]); scenario.loggedIn = false;
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
check('never contacted CalNet', requests.every(q => !/shib\.berkeley|auth\.berkeley/.test(q.url)));
check('expired -> one "log in" email', mails.filter(m => /Log into LibCal/.test(m.subject)).length === 1, mails.map(m => m.subject));
const st = JSON.parse(store.SESSION); st.emailedAt -= 5 * 3600 * 1000; store.SESSION = JSON.stringify(st);
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
check('exactly one reminder after 4h', mails.filter(m => /Reminder: log into/.test(m.subject)).length === 1);

// # ---- Solo booking --------------------------------------------------------------------
reset(); useSettings([solo]);
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 0, releaseAt: Date.now() });
check('dry run picks Hemlock, books nothing', results()[0].status === 'dry run' && results()[0].room === 'Hemlock' && !reqs(/booking\/add|checkout/).length, results()[0]);

reset(); useSettings([solo], { dryRun: false }); scenario.taken = { '62886@15:00': true };
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 0, releaseAt: Date.now() });
check('Hemlock 3 PM taken -> books Ironwood (whole 2 h must be free)', results()[0].status === 'booked' && results()[0].room === 'Ironwood', results()[0]);
const times = reqs(/space\/times/)[0];
check('asked for 2 hours with the option checksum', times && times.payload['bookings[0][end]'] === D + ' 16:00' && times.payload['bookings[0][checksum]'] === 'o2');
check('checkout sent session as multipart', /name="session"\r\n\r\n987654321/.test(reqs(/checkout/)[0].payload));
check('calendar event 2-4 PM PT, 20-min reminder', events.length === 1 && events[0].s.toISOString() === '2026-12-08T22:00:00.000Z' && events[0].reminder === 20);
check('marked booked for the date', JSON.parse(store.BOOKED)['solo|' + D].room === 'Ironwood');
const before = requests.length;
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
check('4th-floor job does nothing once booked', requests.length === before);

// # ---- Fallback from 5th floor to 4th floor ---------------------------------------
reset(); useSettings([solo], { dryRun: false });
scenario.taken = { '62886@14:00': true, '62887@14:00': true };
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 0, releaseAt: Date.now() });
check('5th floor full -> quiet miss (no email, 4th floor still to come)', results()[0].status === 'missed' && mails.length === 0, mails.map(m => m.subject));
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
check('4th floor at midnight books Egret', results()[0].status === 'booked' && results()[0].room === 'Egret');

// # ---- Bounded retries --------------------------------------------------------------
reset(); useSettings([solo], { dryRun: false }); scenario.open = {};
const t0 = Date.now();
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 0, releaseAt: Date.now() });
check('never opened -> exactly 10 grid requests', reqs(/grid/).length === 10, reqs(/grid/).length);
check('bounded to about 3-5 seconds', Date.now() - t0 < 6000, Date.now() - t0);
check('every form value sent as text', !scenario.nonText);
reset(); useSettings([solo]); scenario.gridError = true;
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 1, releaseAt: Date.now() });
check('a grid error email includes LibCal\'s reason', mails.length === 1 && /HTTP 400: Invalid Date\./.test(mails[0].body), mails[0] && mails[0].body);
reset(); useSettings([solo], { dryRun: false }); scenario.open = {};
G.runRelease_({ bookingId: 'solo', date: D, sourceIndex: 0, releaseAt: Date.now(), catchUp: true });
check('already-open retry: only 2 grid requests, no email', reqs(/grid/).length === 2 && mails.length === 0);

// # ---- Group bookings --------------------------------------------------------------
reset(); useSettings([group], { dryRun: false });
scenario.taken = { '62886@12:00': true };   // # Hemlock's whole 6 AM-2 PM window is NOT free; Ironwood's is
G.runRelease_({ bookingId: 'grp', date: D, sourceIndex: 0, releaseAt: Date.now() });
check('group picks the room with the whole 8 h free (Ironwood)', results()[0].room === 'Ironwood', results()[0]);
check('books my own turn (8-10 AM)', reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 08:00');
const ev = events[0];
check('event titled with my turn', ev.title === 'Study room: Ironwood (Alex\'s turn)', ev.title);
check('invites the other 3, not me', ev.o.guests === 'n@x.edu,b@x.edu,c@x.edu' && ev.o.sendInvites === true, ev.o);
check('event notes list everyone\'s turn', /6:00 AM to 8:00 AM: Nakul/.test(ev.o.description) && /12:00 PM to 2:00 PM: Cy/.test(ev.o.description));

reset(); useSettings([group], { dryRun: false });
ctx.CalendarApp.getDefaultCalendar().createEvent('Study room: Hemlock (Nakul\'s turn)', G.laDate_(D, '06:00'), G.laDate_(D, '08:00'), {});
scenario.taken = { '62886@06:00': true, '62886@07:00': true };   // # Nakul already holds Hemlock 6-8
check('reads the room a friend booked from the calendar', G.groupRoomHint_(G.cleanSettings_({ bookings: [group] }).bookings[0], D) === 'Hemlock');
G.runRelease_({ bookingId: 'grp', date: D, sourceIndex: 0, releaseAt: Date.now(), catchUp: true });
check('joins the friend\'s room (Hemlock) even though its whole window isn\'t free', results()[0].room === 'Hemlock', results()[0]);

// # ---- Planner --------------------------------------------------------------------
reset();
const today = G.fmt_(new Date(), 'yyyy-MM-dd');
const openDate = G.addDaysYmd_(today, 3), nextRelease = G.addDaysYmd_(today, 9);
useSettings([Object.assign({}, solo, { days: [], dates: [openDate, nextRelease] })]);
G.planner(); G.planner();
const jobs = Object.values(JSON.parse(store.JOBS || '{}'));
check('already-open date gets one quiet attempt', jobs.filter(j => j.date === openDate && j.catchUp && j.sourceIndex === 0).length === 1, jobs);
check('next release (tonight midnight) gets one alarm', jobs.filter(j => j.date === nextRelease && !j.catchUp && j.sourceIndex === 0).length === 1, jobs);
check('no duplicate alarms after planning twice', jobs.length === triggers.filter(t => t.fn === 'releaseTrigger').length && jobs.length === 2, jobs.length);
const alarm = triggers.find(t => t.fn === 'releaseTrigger' && JSON.parse(store.JOBS)[t.id].date === nextRelease);
const job = JSON.parse(store.JOBS)[alarm.id];
check('alarm is 4 minutes before release', Math.abs((job.releaseAt - alarm.at.getTime()) - 4 * 60 * 1000) < 1000);
const jobsBefore = Object.keys(JSON.parse(store.JOBS)).length;
G.releaseTrigger({ triggerUid: alarm.id });
check('a fired alarm removes its job and its trigger', Object.keys(JSON.parse(store.JOBS)).length === jobsBefore - 1 && !triggers.some(t => t.id === alarm.id));

reset();
useSettings([Object.assign({}, solo, { days: [], dates: [G.addDaysYmd_(today, 1)] })]);
G.setup();
const sj = Object.values(JSON.parse(store.JOBS || '{}'));
check('setup plans right away: tomorrow gets a quick try on the 5th floor', sj.some(j => j.date === G.addDaysYmd_(today, 1) && j.catchUp && j.sourceIndex === 0), sj);
check('setup plans right away: 4th floor alarm for tomorrow at midnight', sj.some(j => j.date === G.addDaysYmd_(today, 1) && !j.catchUp && j.sourceIndex === 1), sj);

// # 0.3.1: forms go out as the exact text a browser sends (the Dec 9 and Dec 10 runs got HTTP 400)
reset();
G.getGrid_(G.MOFFITT_SMALL_ROOMS[0], '2026-12-09', '2026-12-10', {});
const gr = reqs(/grid/)[0];
check('grid form is sent as encoded text', /x-www-form-urlencoded/.test(gr.contentType) && gr.payload.start === '2026-12-09' && gr.payload.end === '2026-12-10' && gr.payload.eid === '-1', gr);
check('form encoding keeps spaces and brackets readable', G.formBody_({ 'add[start]': '2026-12-10 13:00', n: 5 }) === 'add%5Bstart%5D=2026-12-10%2013%3A00&n=5');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
