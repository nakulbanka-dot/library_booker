// # Shared helpers used by the popup, the settings page, and the background worker.

const LIBCAL_ORIGIN = 'https://berkeley.libcal.com';
// # The only websites whose cookies we ever copy: LibCal and its login service (libauth.com).
// # We never touch CalNet, Duo, or Google cookies.
const COOKIE_SITES = [
  { key: 'berkeley.libcal.com', domain: 'berkeley.libcal.com' },
  { key: 'libauth.com', domain: 'libauth.com' }
];

// # Read what the extension has saved on this computer
async function getConfig() {
  return chrome.storage.local.get(['scriptUrl', 'passphrase', 'settings', 'lastSync', 'lastStatus']);
}

// # Send one message to your Apps Script and return its reply.
// # Every message carries the passphrase, so nobody else can talk to your script.
async function callScript(type, extra) {
  const cfg = await getConfig();
  if (!cfg.scriptUrl) throw new Error('Paste your Apps Script web app URL in Settings first.');
  if (!cfg.passphrase) throw new Error('The extension has no passphrase yet. Reinstall it.');
  const res = await fetch(cfg.scriptUrl, {
    method: 'POST',
    // # text/plain keeps the request simple for Google's servers
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ pass: cfg.passphrase, type: type }, extra || {})),
    credentials: 'include',
    redirect: 'follow'
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error(explainBadReply(res.status, text)); }
  if (data.ok === false) throw new Error(data.error || 'The script refused the request.');
  return data;
}

// # Turn a confusing reply from Google into advice a person can act on
function explainBadReply(status, text) {
  if (/accounts\.google\.com|ServiceLogin|Sign in/i.test(text)) {
    return 'Google asked for a sign-in. In Apps Script, the deployment\'s "Who has access" should be "Anyone". ' +
           'If Berkeley only allows "Anyone within UC Berkeley", sign into Chrome with your Berkeley account.';
  }
  if (status === 404) return 'That web app URL was not found. Copy it again from Deploy > Manage deployments (it ends in /exec).';
  return 'The script did not reply as expected (HTTP ' + status + '). Check that the URL ends in /exec and the deployment is current.';
}

// # Copy the LibCal login cookies from Chrome. Returns { 'berkeley.libcal.com': {name: value}, 'libauth.com': {...} }
async function collectCookies() {
  const out = {};
  for (const site of COOKIE_SITES) {
    const list = await chrome.cookies.getAll({ domain: site.domain });
    out[site.key] = {};
    list.forEach(c => { out[site.key][c.name] = c.value; });
  }
  return out;
}

// # A short fingerprint of the cookies, so we only send them when they actually change
async function fingerprint(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// # Send the current LibCal login to the script (skipped when nothing changed, unless forced)
async function syncLogin(force) {
  const cfg = await getConfig();
  if (!cfg.scriptUrl || !cfg.passphrase) return { ok: false, error: 'Not set up yet' };
  const cookies = await collectCookies();
  // # No LibCal cookies at all (logged out, or Chrome cleared them): don't overwrite a good saved login with nothing
  const count = Object.values(cookies).reduce((n, site) => n + Object.keys(site).length, 0);
  if (!count) return { ok: false, error: 'No LibCal login found in Chrome. Log into berkeley.libcal.com first.' };
  const fp = await fingerprint(cookies);
  const last = cfg.lastSync || {};
  if (!force && last.ok && last.fp === fp) return last;
  let lastSync;
  try {
    const reply = await callScript('session', { cookies: cookies });
    lastSync = { at: Date.now(), ok: true, fp: fp, loggedIn: reply.loggedIn };
    await chrome.storage.local.set({ lastStatus: reply });
  } catch (e) {
    lastSync = { at: Date.now(), ok: false, error: e.message };
  }
  await chrome.storage.local.set({ lastSync: lastSync });
  return lastSync;
}

// # Escape text before putting it into the page (room names come from LibCal's website)
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// # "3 minutes ago"-style time
function ago(ms) {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}
