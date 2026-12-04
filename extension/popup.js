// # The toolbar popup: shows whether everything is working, what's coming up, and recent results.

const box = document.getElementById('content');

// # Draw the status the script sent back
function show(s, lastSync, note) {
  const login = s.loggedIn === true ? '<span class="good">Working</span>'
    : s.loggedIn === false ? '<span class="bad">Expired' + (s.expiredSince ? ' since ' + esc(s.expiredSince) : '') + '. Log into berkeley.libcal.com in your browser.</span>'
    : '<span class="warn">Not checked yet</span>';
  const mode = s.dryRun ? '<span class="warn">Practice (dry run)</span>' : '<span class="good">Live</span>';
  const up = (s.upcoming || []).slice(0, 4).map(u => '<li>' + esc(u.booking) + ' for ' + esc(u.date) + '<br><span class="muted">Searches ' + esc(u.releaseAt) + '</span></li>').join('');
  // # Rooms you actually have, soonest first
  const mine = (s.bookedList || []).slice(0, 4).map(x => '<li><b>' + esc(x.room) + '</b> (' + esc(x.page) + ')<br><span class="muted">' + esc(niceDay(x.date)) + ', ' + esc(x.time) + '</span></li>').join('');
  const res = (s.results || []).slice(0, 4).map(r => '<li><b>' + esc(r.status) + '</b> ' + esc(r.booking) + ' ' + esc(r.date) + '<br><span class="muted">' + esc(r.detail) + '</span></li>').join('');
  box.innerHTML =
    (note ? '<p class="bad">' + esc(note) + '</p>' : '') +
    '<p>LibCal login: ' + login + '</p>' +
    '<p>Mode: ' + mode + '</p>' +
    '<p class="muted">Last login sync: ' + esc(lastSync ? ago(lastSync.at) + (lastSync.ok ? '' : ' (failed: ' + lastSync.error + ')') : 'never') + '</p>' +
    '<h2 style="margin-top:10px">Your rooms</h2>' + (mine ? '<ul>' + mine + '</ul>' : '<p class="muted">Nothing booked yet.</p>') +
    '<h2 style="margin-top:10px">Coming up</h2>' + (up ? '<ul>' + up + '</ul>' : '<p class="muted">Runs are scheduled each evening.</p>') +
    '<h2 style="margin-top:10px">Recent results</h2>' + (res ? '<ul>' + res + '</ul>' : '<p class="muted">None yet.</p>') +
    '<p class="muted">Script version ' + esc(s.version) + '</p>';
}

// # Ask the script for fresh status (falls back to the last saved one if it can't be reached)
async function refresh() {
  const cfg = await getConfig();
  if (!cfg.scriptUrl) {
    box.innerHTML = '<p>Not set up yet. Click <b>Settings</b> and paste your Apps Script web app URL.</p>';
    return;
  }
  try {
    const s = await callScript('status');
    await chrome.storage.local.set({ lastStatus: s });
    show(s, (await getConfig()).lastSync);
  } catch (e) {
    if (cfg.lastStatus) show(cfg.lastStatus, cfg.lastSync, 'Could not reach your script: ' + e.message);
    else box.innerHTML = '<p class="bad">' + esc(e.message) + '</p>';
  }
}

// # '2026-12-04' -> 'Fri Dec 4' (or 'Today')
function niceDay(ymd) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  if (ymd === today) return 'Today';
  return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// # "Search now": look again today (and plan tomorrow). Handy when a room might have been cancelled.
document.getElementById('searchBtn').addEventListener('click', async () => {
  box.innerHTML = '<p class="muted">Asking your script to search...</p>';
  try {
    const s = await callScript('searchNow');
    await chrome.storage.local.set({ lastStatus: s });
    show(s, (await getConfig()).lastSync, null);
    box.insertAdjacentHTML('afterbegin', '<p class="good">Searching within about a minute. You\'ll get an email with the result.</p>');
  } catch (e) {
    box.innerHTML = '<p class="bad">' + esc(e.message) + '</p>';
  }
});
document.getElementById('refreshBtn').addEventListener('click', refresh);
document.getElementById('settingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('syncBtn').addEventListener('click', async () => {
  box.innerHTML = '<p class="muted">Sending your LibCal login to the script...</p>';
  const r = await chrome.runtime.sendMessage({ type: 'syncNow' });
  if (r && !r.ok) box.innerHTML = '<p class="bad">' + esc(r.error) + '</p>';
  refresh();
});
refresh();
