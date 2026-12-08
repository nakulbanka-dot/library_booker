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
    // # Real LibCal (checked 2026-12-08): with nothing in the cart, this page says "Invalid ID." either way
    if (!scenario.cart) return response(400, 'Invalid ID.');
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
  if (u.pathname === '/spaces/availability/booking/add' && req.payload['update[id]']) {
    // # Changing the length, like LibCal's page does: only the option's checksum is accepted, and the reply has a NEW checksum
    const p = req.payload, e = p['update[end]'];
    scenario.updates = (scenario.updates || 0) + 1;
    if (p['update[checksum]'] !== 'o' + (Number(e.slice(11, 13)) - Number(p['bookings[0][start]'].slice(11, 13)))) return response(400, 'Invalid Checksum.');
    return response(200, JSON.stringify({ bookings: [{ id: 1, eid: Number(p['bookings[0][eid]']), seat_id: 0, gid: Number(p['bookings[0][gid]']), lid: 8868, start: p['bookings[0][start]'] + ':00', end: e, checksum: 'held2' }], limitIssues: null }));
  }
  if (u.pathname === '/spaces/availability/booking/add') {
    const p = req.payload, s = p['add[start]'], h = Number(s.slice(11, 13));
    const t = (n) => s.slice(0, 11) + String(h + n).padStart(2, '0') + ':00:00';
    return response(200, JSON.stringify({ bookings: [{ id: 1, eid: Number(p['add[eid]']), seat_id: 0, gid: Number(p['add[gid]']), lid: 8868, start: s + ':00', end: t(1), checksum: 'held1', options: [t(1), t(2)], optionChecksums: ['o1', 'o2'] }], limitIssues: null }));
  }
  if (u.pathname === '/ajax/space/times') {
    // # Real LibCal: 1 hour needs the first hold's checksum; 2 hours needs the checksum from the update reply
    const p = req.payload, len = Number(p['bookings[0][end]'].slice(11, 13)) - Number(p['bookings[0][start]'].slice(11, 13));
    if (p['bookings[0][checksum]'] !== (len === 1 ? 'held1' : 'held2')) return response(400, 'Invalid Checksum.');
  }
  if (u.pathname === '/ajax/space/session/end') { scenario.cart = false; return response(200, '{}'); }
  if (u.pathname === '/ajax/space/times') scenario.cart = true;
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
    createEvent: (title, s, e, o) => { const ev = { title, s, e, o: o || {}, getTitle: () => title, getStartTime: () => s, addPopupReminder: m => { ev.reminder = m; } }; events.push(ev); return ev; },
    getEvents: (from, to) => events.filter(ev => ev.s >= from && ev.s < to)
  }) },
  Session: { getScriptTimeZone: () => 'America/Los_Angeles', getEffectiveUser: () => ({ getEmail: () => 'me@example.edu' }) },
  LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } }
};
vm.createContext(ctx);
vm.runInContext(code + '\n;this.__exports = { cleanSettings_, laDate_, fmt_, addDaysYmd_, dayOfWeek_, releaseAt_, planner, runRelease_, doPost, status_, isLoggedIn_, groupRoomHint_, getSettings_, releaseTrigger, setup, testBackupTimesNow, getGrid_, formBody_, MOFFITT_ROOMS, pickRoom_, dailySessionCheck };', ctx);
const G = ctx.__exports;

let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } }
const results = () => JSON.parse(store.RESULTS || '[]');
const reqs = (re) => requests.filter(q => re.test(q.url));

// # ---- Example settings ---------------------------------------------------------
// # Fake rooms: 4th floor = Egret (62878); 5th floor = Hemlock (62886), Ironwood (62887)
const solo = { id: 'solo', days: [0, 1, 2, 3, 4, 5, 6], start: '14:00' };
const group = { id: 'grp', dates: [], days: [0, 1, 2, 3, 4, 5, 6],
  group: { members: [{ name: 'Nakul', email: 'n@x.edu' }, { name: 'Alex', email: 'a@x.edu' }, { name: 'Bo', email: 'b@x.edu' }, { name: 'Cy', email: 'c@x.edu' }], me: 1, start: '06:00' } };
function useSettings(bookings, extra) { store.SETTINGS = JSON.stringify(G.cleanSettings_(Object.assign({ bookings: bookings }, extra || {}))); store.COOKIES = JSON.stringify({ 'berkeley.libcal.com': { lc_session: 'ok' } }); }
const D = G.fmt_(new Date(), 'yyyy-MM-dd');   // # searches run for "today", which is already open
const run = (extra) => G.runRelease_(Object.assign({ bookingId: 'solo', date: D, releaseAt: Date.now() }, extra || {}));

// # ---- Time helpers -------------------------------------------------------------
check('laDate_ winter (PST = UTC-8)', G.laDate_('2026-12-08', '14:00').toISOString() === '2026-12-08T22:00:00.000Z');
check('laDate_ summer (PDT = UTC-7)', G.laDate_('2026-07-08', '00:00').toISOString() === '2026-07-08T07:00:00.000Z');
check('addDaysYmd_ across year', G.addDaysYmd_('2026-12-30', 3) === '2027-01-02');
check('dayOfWeek_ Thu Dec 3 2026', G.dayOfWeek_('2026-12-03') === 4);
check('a date opens at 12:00 AM that day (4th floor)', new Date(G.releaseAt_('2026-12-04')).toISOString() === '2026-12-04T08:00:00.000Z');

// # ---- Settings -------------------------------------------------------------------
let c = G.cleanSettings_({ bookings: [solo] });
check('practice mode on by default', c.dryRun === true);
check('always 2 hours', c.bookings[0].hours === 2);
check('room lists from old extensions are ignored', !('sources' in G.cleanSettings_({ bookings: [Object.assign({ sources: [{ gid: 16365 }] }, solo)] }).bookings[0]));
let threw = ''; try { G.cleanSettings_({ bookings: [Object.assign({}, solo, { start: '23:00' })] }); } catch (e) { threw = e.message; }
check('11 PM start refused (2 hours runs past midnight)', /past midnight/.test(threw), threw);
c = G.cleanSettings_({ bookings: [group] });
check('group: person #2 gets 8-10 AM', c.bookings[0].start === '08:00' && c.bookings[0].hours === 2 && c.bookings[0].group.blockHours === 2);
threw = ''; try { G.cleanSettings_({ bookings: [Object.assign({}, solo, { days: [], dates: [] })] }); } catch (e) { threw = e.message; }
check('no days and no dates refused', /days of the week or specific dates/.test(threw), threw);
store.SETTINGS = JSON.stringify({ dryRun: false, bookings: [{ id: 'v1', enabled: true, label: 'Moffitt 4th floor', sources: [{ gid: 16366 }, { gid: 16363 }], days: [1, 2, 3, 4, 5], start: '20:00', hours: 2 }] });
const up = G.getSettings_();
check('settings saved by 0.3 are tidied after pasting the new version', up.shape === 5 && up.bookings[0].times.join() === '20:00' && up.bookings[0].start === '20:00' && up.dryRun === false && !up.bookings[0].sources, up.bookings[0]);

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
const alarmsBefore = triggers.filter(t => t.fn === 'releaseTrigger').length;
r = post({ pass: PASS, type: 'searchNow' });
check('"Search today now" answers and does not pile up alarms', r.searching === true && triggers.filter(t => t.fn === 'releaseTrigger').length === alarmsBefore, r);

// # ---- Logged out --------------------------------------------------------------------
reset(); useSettings([solo]); scenario.loggedIn = false;
run();
check('never contacted CalNet', requests.every(q => !/shib\.berkeley|auth\.berkeley/.test(q.url)));
check('expired -> one "log in" email', mails.filter(m => /Log into LibCal/.test(m.subject)).length === 1, mails.map(m => m.subject));
const st = JSON.parse(store.SESSION); st.emailedAt -= 5 * 3600 * 1000; store.SESSION = JSON.stringify(st);
run(); run();
check('exactly one reminder after 4h', mails.filter(m => /Reminder: log into/.test(m.subject)).length === 1);

// # ---- 4th floor first ---------------------------------------------------------------
reset(); useSettings([solo]);
run();
check('practice run picks the 4th floor (Egret), books nothing', results()[0].status === 'dry run' && results()[0].room === 'Egret' && !reqs(/checkout/).length && !reqs(/booking\/add/).some(q => String(q.payload['add[start]']).startsWith(D)), results()[0]);
check('the 5th floor is not searched when the 4th floor has a room', !reqs(/grid/).some(q => q.payload.gid === '16366' && q.payload.start === D));
check('practice run checked the login (and emptied the test cart)', reqs(/session\/end/).length === 1);

reset(); useSettings([solo], { dryRun: false });
run();
check('books Egret on the 4th floor', results()[0].status === 'booked' && results()[0].room === 'Egret' && results()[0].page === 'Moffitt 4th floor', results()[0]);
const times = reqs(/space\/times/)[0];
const upd = requests.find(q => /booking\/add/.test(q.url) && q.payload['update[id]']);
check('made the hold 2 hours first, like LibCal\'s page (update with the option checksum)', upd && upd.payload['update[end]'] === D + ' 16:00:00' && upd.payload['update[checksum]'] === 'o2' && upd.payload['bookings[0][checksum]'] === 'held1', upd && upd.payload);
check('then sent 2 hours with the NEW checksum from the update (the Dec 4 "Invalid Checksum" fix)', times && times.payload['bookings[0][end]'] === D + ' 16:00' && times.payload['bookings[0][checksum]'] === 'held2', times && times.payload);
check('checkout sent session as multipart', /name="session"\r\n\r\n987654321/.test(reqs(/checkout/)[0].payload));
check('calendar event 2-4 PM, 20-min reminder', events.length === 1 && events[0].s.getTime() === G.laDate_(D, '14:00').getTime() && events[0].reminder === 20);
check('booking email sent', mails.length === 1 && /^\[library_booker\] Booked: Moffitt study room/.test(mails[0].subject), mails.map(m => m.subject));
const before = requests.length;
run();
check('nothing more once booked', requests.length === before);

// # ---- Then the 5th floor -------------------------------------------------------------
reset(); useSettings([solo], { dryRun: false });
scenario.taken = { '62878@15:00': true };   // # Egret is free at 2 PM but not 3 PM, so not for 2 hours
run();
check('4th floor has no 2-hour room -> books the 5th floor (Hemlock)', results()[0].status === 'booked' && results()[0].room === 'Hemlock' && results()[0].page === 'Moffitt 5th floor', results()[0]);
check('searched the 4th floor before the 5th', reqs(/grid/).map(q => q.payload.gid).join(',') === '16363,16366', reqs(/grid/).map(q => q.payload.gid));

reset(); useSettings([Object.assign({}, solo, { allowOneHour: false })], { dryRun: false });
scenario.taken = { '62878@14:00': true, '62886@15:00': true, '62887@14:00': true };
run();
check('both floors full (1-hour backup off) -> one "Missed" email naming both floors', results()[0].status === 'missed' && mails.length === 1 && /4th or 5th floor/.test(mails[0].body), mails[0] && mails[0].body);

// # ---- Times in order of preference, then 1 hour ----------------------------------------
c = G.cleanSettings_({ bookings: [Object.assign({}, solo, { times: ['17:00', '20:00', '17:00', '13:00'] })] });
check('times keep your order, without repeats', c.bookings[0].times.join() === '17:00,20:00,13:00' && c.bookings[0].start === '17:00', c.bookings[0].times);
check('old settings with one start become a one-item list', G.cleanSettings_({ bookings: [solo] }).bookings[0].times.join() === '14:00');
check('1-hour backup is on unless you untick it', G.cleanSettings_({ bookings: [solo] }).bookings[0].allowOneHour === true);
threw = ''; try { G.cleanSettings_({ bookings: [Object.assign({}, solo, { times: ['17:00', '23:00'] })] }); } catch (e) { threw = e.message; }
check('a backup time that runs past midnight is refused', /past midnight/.test(threw), threw);

const five = Object.assign({}, solo, { times: ['17:00', '20:00'] });
reset(); useSettings([five], { dryRun: false });
scenario.taken = { '62878@17:00': true, '62886@17:00': true, '62887@17:00': true };   // # 5-7 PM is gone on both floors
run();
check('5-7 PM taken everywhere -> books your 2nd time, 8-10 PM, on the 4th floor', results()[0].status === 'booked' && results()[0].room === 'Egret' && reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 20:00' && reqs(/space\/times/)[0].payload['bookings[0][end]'] === D + ' 22:00', results()[0]);
check('the email says the first choice was not free', /first choice \(5:00 PM to 7:00 PM\) was not free/.test(mails[0].body), mails[0].body);

reset(); useSettings([five], { dryRun: false });
scenario.taken = { '62878@17:00': true, '62886@17:00': true, '62887@17:00': true };
G.runRelease_({ bookingId: 'solo', date: D, releaseAt: Date.now() });
check('a 2-hour backup time beats the 1-hour choices', reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 20:00');

reset(); useSettings([Object.assign({}, solo, { times: ['17:00'] })], { dryRun: false });
scenario.taken = { '62878@18:00': true, '62886@18:00': true, '62887@18:00': true };   // # 5-6 free, 6-7 taken: no 2 hours anywhere
run();
const add1 = reqs(/booking\/add/)[0], times1 = reqs(/space\/times/)[0];
check('no 2 hours anywhere -> books 1 hour, 5-6 PM, 4th floor first', results()[0].status === 'booked' && results()[0].room === 'Egret' && add1.payload['add[start]'] === D + ' 17:00' && times1.payload['bookings[0][end]'] === D + ' 18:00', results()[0]);
check('1-hour booking counts 1 hour toward the daily limit', JSON.parse(store.BOOKED_HOURS)[D] === 1, store.BOOKED_HOURS);
check('1-hour calendar event', events[0].e - events[0].s === 3600000);

reset(); useSettings([Object.assign({}, solo, { times: ['17:00'] })], { dryRun: false });
scenario.taken = { '62878@17:00': true, '62886@17:00': true, '62887@17:00': true };   // # 5-6 taken, 6-7 free
run();
check('5-6 taken too -> books the second hour, 6-7 PM', results()[0].status === 'booked' && reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 18:00', results()[0]);

reset(); useSettings([Object.assign({}, solo, { times: ['17:00'] })], { dryRun: false });
store.BOOKED_HOURS = JSON.stringify({ [D]: 1 });   // # already have 1 hour today
run();
check('with 1 hour left today, only 1-hour choices are tried', results()[0].status === 'booked' && reqs(/space\/times/)[0].payload['bookings[0][end]'] === D + ' 18:00', results()[0]);

reset(); useSettings([Object.assign({}, solo, { times: ['17:00'], allowOneHour: false })], { dryRun: false });
scenario.taken = { '62878@18:00': true, '62886@18:00': true, '62887@18:00': true };
run();
check('1-hour backup off -> missed instead', results()[0].status === 'missed' && !reqs(/booking\/add/).length, results()[0]);
check('never touches the 8-person rooms', !reqs(/grid|booking\/add/).some(q => q.payload.gid === '16365' || q.payload['add[gid]'] === '16365'));

// # ---- Bounded retries --------------------------------------------------------------
reset(); useSettings([solo], { dryRun: false }); scenario.open = {};
const t0 = Date.now();
run({ releaseAt: Date.now() });
check('4th floor never opened -> exactly 10 grid requests', reqs(/grid/).length === 10, reqs(/grid/).length);
check('bounded to about 3-5 seconds', Date.now() - t0 < 6000, Date.now() - t0);
check('every form value sent as text', !scenario.nonText);
reset(); useSettings([solo]); scenario.gridError = true;
run();
check('a grid error email includes LibCal\'s reason', mails.length === 1 && /HTTP 400: Invalid Date\./.test(mails[0].body), mails[0] && mails[0].body);
reset(); useSettings([solo], { dryRun: false }); scenario.open = {};
run({ catchUp: true, date: G.addDaysYmd_(D, 1) });
check('already-open quick search: only 3 grid requests, no email', reqs(/grid/).length === 3 && mails.length === 0);
reset(); useSettings([solo], { dryRun: false });
run({ date: G.addDaysYmd_(D, 3), releaseAt: G.releaseAt_(G.addDaysYmd_(D, 3)) });
check('an old alarm for a date that has not opened is dropped quietly', requests.length === 0 && mails.length === 0);

// # ---- Group --------------------------------------------------------------------------
reset(); useSettings([group], { dryRun: false });
scenario.taken = { '62878@12:00': true };   // # Egret's 12-2 PM is taken, so the whole 6 AM-2 PM plan doesn't fit there
G.runRelease_({ bookingId: 'grp', date: D, releaseAt: Date.now() });
check('group books my own turn (8-10 AM) in the room where the whole plan fits (Hemlock, 5th floor)', reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 08:00' && results()[0].room === 'Hemlock', results()[0]);
const ev = events[0];
check('event titled with my turn', ev.title === 'Study room: Hemlock (Alex\'s turn)', ev.title);
check('invites the other 3, not me', ev.o.guests === 'n@x.edu,b@x.edu,c@x.edu' && ev.o.sendInvites === true, ev.o);
check('event notes list everyone\'s turn', /6:00 AM to 8:00 AM: Nakul/.test(ev.o.description) && /12:00 PM to 2:00 PM: Cy/.test(ev.o.description));
reset(); useSettings([group], { dryRun: false });
ctx.CalendarApp.getDefaultCalendar().createEvent('Study room: Hemlock (Nakul\'s turn)', G.laDate_(D, '06:00'), G.laDate_(D, '08:00'), {});
scenario.taken = { '62878@08:00': true };   // # Egret is taken at my turn
const hintNow = G.groupRoomHint_(G.cleanSettings_({ bookings: [group] }).bookings[0], D);
check('reads the room a friend booked from the calendar, and which plan', hintNow.room === 'Hemlock' && hintNow.groupStart === '06:00', hintNow);
G.runRelease_({ bookingId: 'grp', date: D, releaseAt: Date.now() });
check('joins the friend\'s room (Hemlock) on the 5th floor', results()[0].room === 'Hemlock', results()[0]);

// # Two friends with backup start times: the whole plan must land in one room if possible
const pair = { id: 'pair', dates: [], days: [0, 1, 2, 3, 4, 5, 6],
  group: { members: [{ name: 'Nakul', email: 'n@x.edu' }, { name: 'Catherine', email: 'c@x.edu' }], me: 1, starts: ['18:00', '16:00'] } };
c = G.cleanSettings_({ bookings: [pair] }).bookings[0];
check('pair: my turns are 8 PM (plan 1) and 6 PM (backup plan)', c.times.join() === '20:00,18:00' && c.group.starts.join() === '18:00,16:00' && c.group.start === '18:00', c);
reset(); useSettings([pair], { dryRun: false });
scenario.taken = { '62878@21:00': true, '62886@19:00': true, '62887@19:00': true };   // # no room has 6-10 PM free, Egret has 4-8 PM
G.runRelease_({ bookingId: 'pair', date: D, releaseAt: Date.now() });
check('pair: picks the backup plan where both turns fit in one room (Egret 6-8 PM for me)', reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 18:00' && results()[0].room === 'Egret', results()[0]);
check('pair: calendar notes show the plan actually booked', /4:00 PM to 6:00 PM: Nakul/.test(events[0].o.description) && /6:00 PM to 8:00 PM: Catherine/.test(events[0].o.description), events[0].o.description);
reset(); useSettings([pair], { dryRun: false });
scenario.taken = { '62878@18:00': true, '62886@18:00': true, '62887@16:00': true };   // # no room fits either whole plan
G.runRelease_({ bookingId: 'pair', date: D, releaseAt: Date.now() });
check('pair: if no room fits everyone, still books my first-choice turn', reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 20:00', results()[0]);
reset(); useSettings([pair], { dryRun: false });
ctx.CalendarApp.getDefaultCalendar().createEvent('Study room: Ironwood (Nakul\'s turn)', G.laDate_(D, '16:00'), G.laDate_(D, '18:00'), {});
G.runRelease_({ bookingId: 'pair', date: D, releaseAt: Date.now() });
check('pair: friend already booked the backup plan in Ironwood, so I book Ironwood 6-8 PM', results()[0].room === 'Ironwood' && reqs(/booking\/add/)[0].payload['add[start]'] === D + ' 18:00', results()[0]);
check('status lists the room coming up', G.status_().bookedList.some(x => x.room === 'Ironwood' && x.time === '6:00 PM to 8:00 PM'), G.status_().bookedList);
check('group code with too-late start is refused', (() => { try { G.cleanSettings_({ bookings: [Object.assign({}, pair, { group: Object.assign({}, pair.group, { starts: ['21:00'] }) })] }); return false; } catch (e) { return /past midnight/.test(e.message); } })());

// # ---- Practice test of backup times (Apps Script editor) ---------------------------
if (Number(G.fmt_(new Date(), 'HH')) < 19) {   // # 8 PM must still be ahead today
reset(); useSettings([group], { dryRun: false });
scenario.taken = { '62878@21:00': true, '62878@22:00': true, '62878@21:00': true, '62886@20:00': true, '62886@21:00': true, '62886@22:00': true, '62887@20:00': true, '62887@21:00': true, '62887@22:00': true };
const tb = G.testBackupTimesNow();
check('backup-times test: falls back to 1 hour (8-9 PM, Egret) and books nothing', tb && tb.status === 'dry run' && tb.room === 'Egret' && tb.time === '8:00 PM to 9:00 PM' && !reqs(/checkout/).length && !reqs(/booking\/add/).some(q => String(q.payload['add[start]']).startsWith(D)) && /first choice/.test(tb.detail), tb);
check('backup-times test leaves saved settings alone', JSON.parse(store.SETTINGS).bookings[0].id === 'grp');
}

// # ---- Planner --------------------------------------------------------------------
reset();
const tomorrow = G.addDaysYmd_(D, 1);
useSettings([Object.assign({}, solo, { days: [], dates: [tomorrow], start: '20:00' })]);
G.planner(); G.planner();
let jobs = Object.values(JSON.parse(store.JOBS || '{}'));
check('tomorrow gets one alarm, for when the 4th floor opens at midnight', jobs.length === 1 && jobs[0].date === tomorrow && !jobs[0].catchUp && jobs[0].releaseAt === G.releaseAt_(tomorrow), jobs);
const alarm = triggers.find(t => t.fn === 'releaseTrigger');
check('alarm is 4 minutes before midnight', Math.abs((jobs[0].releaseAt - alarm.at.getTime()) - 4 * 60 * 1000) < 1000);
G.releaseTrigger({ triggerUid: alarm.id });
check('a fired alarm removes its job and its trigger', Object.keys(JSON.parse(store.JOBS)).length === 0 && !triggers.some(t => t.fn === 'releaseTrigger'));
const hourNow = Number(G.fmt_(new Date(), 'HH'));
if (hourNow < 21) {
  reset();
  useSettings([Object.assign({}, solo, { days: [], dates: [D], start: '22:00' })]);
  G.setup();
  jobs = Object.values(JSON.parse(store.JOBS || '{}'));
  check('setup: today (already open) gets a search in about a minute, with an email', jobs.length === 1 && jobs[0].catchUp && jobs[0].loud, jobs);
  check('setup log says practice mode is on', logs.some(l => /Practice mode is ON/.test(l)));
  reset();
  useSettings([Object.assign({}, solo, { days: [], dates: [D], times: ['00:00', '22:00'] })]);
  G.planner();
  check('today is still searched when a later backup time is ahead', Object.values(JSON.parse(store.JOBS || '{}')).length === 1);
  reset(); useSettings([Object.assign({}, solo, { days: [], dates: [D], start: '22:00' })]); G.setup();
  check('setup again does not pile up alarms', (G.setup(), triggers.filter(t => t.fn === 'releaseTrigger').length === 1));
}

// # 0.3.1: forms go out as the exact text a browser sends (the Dec 9 and Dec 10 runs got HTTP 400)
reset();
G.getGrid_(G.MOFFITT_ROOMS[0], '2026-12-09', '2026-12-10', {});
const gr = reqs(/grid/)[0];
check('grid form is sent as encoded text', /x-www-form-urlencoded/.test(gr.contentType) && gr.payload.start === '2026-12-09' && gr.payload.end === '2026-12-10' && gr.payload.eid === '-1', gr);
check('form encoding keeps spaces and brackets readable', G.formBody_({ 'add[start]': '2026-12-10 13:00', n: 5 }) === 'add%5Bstart%5D=2026-12-10%2013%3A00&n=5');

// # 0.5.1: the 4th floor is searched from the quiet end: 435 -> 433 -> 431 -> 411 -> 409
{
  const fourth = G.MOFFITT_ROOMS[0], day = '2026-12-08', b4 = { start: '13:00', hours: 2, group: null };
  const grid = (taken) => fourth.rooms.flatMap(r => ['13:00', '14:00'].map(h => ({ start: day + ' ' + h + ':00', itemId: r.eid, checksum: 'c', className: taken.includes(r.eid) ? 's-lc-eq-checkout' : '' })));
  const pickName = (taken) => (G.pickRoom_(b4, fourth, grid(taken), day, [], null).room || {}).name;
  check('4th floor order is Warbler 435, Tern 433, Quail 431, Goldeneye 411, Egret 409', fourth.rooms.map(r => r.name).join(',') === 'Warbler,Tern,Quail,Goldeneye,Egret');
  check('all free: picks Warbler (435)', pickName([]) === 'Warbler');
  check('435 taken: picks Tern (433)', pickName([62882]) === 'Tern');
  check('435 and 433 taken: picks Quail (431)', pickName([62882, 62881]) === 'Quail');
  check('435, 433, 431 taken: falls back to Goldeneye (411)', pickName([62882, 62881, 62880]) === 'Goldeneye');
}

// # 0.5.2: a real login check (LibCal only looks at the login once a slot is in the cart)
reset(); useSettings([solo]);
check('login check: logged in -> true', G.isLoggedIn_({ 'berkeley.libcal.com': { lc_session: 'ok' } }) === true);
check('login check never books anything', !reqs(/checkout/).length);
check('login check empties the cart afterwards', reqs(/session\/end/).length === 1 && reqs(/session\/end/)[0].payload.session === '987654321');
check('login check uses an early slot a week out, not prime time', (reqs(/booking\/add/)[0] || { payload: {} }).payload['add[start]'] === G.addDaysYmd_(G.fmt_(new Date(), 'yyyy-MM-dd'), 7) + ' 07:00', reqs(/booking\/add/)[0]);
reset(); useSettings([solo]); scenario.loggedIn = false;
check('login check: logged out -> false (the old check said true here)', G.isLoggedIn_({ 'berkeley.libcal.com': { lc_session: 'old' } }) === false);
check('login check never contacts CalNet', requests.every(q => !/shib\.berkeley|auth\.berkeley/.test(q.url)));
reset(); useSettings([solo]); delete store.COOKIES;
G.dailySessionCheck();
check('8 PM check with no login ever sent -> "Log into LibCal" email', mails.filter(m => /Log into LibCal/.test(m.subject)).length === 1 && /No LibCal login has reached/.test(mails[0].body), mails);
reset(); useSettings([solo], { dryRun: false }); scenario.loggedIn = false;
run();
check('live run, logged out -> missed, and one "log in" email', results()[0].status === 'missed' && /login/i.test(results()[0].detail) && mails.filter(m => /Log into LibCal/.test(m.subject)).length === 1, [results()[0], mails.map(m => m.subject)]);
check('live run does not put a test slot in the cart first', reqs(/booking\/add/).length >= 1 && reqs(/session\/end/).length === 0);
reset(); useSettings([solo]);
store.SESSION = JSON.stringify({ loggedIn: true, lastCheck: Date.now() });   // # a result from the old, broken check
check('old "Working" results show as not checked', G.status_().loggedIn === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
