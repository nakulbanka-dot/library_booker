// # Background worker: Chrome wakes it up when something happens (install, a cookie change, an alarm).
// # Its one job: when you log into LibCal, send the new login to your Apps Script.
importScripts('shared.js');

// # First install: make a long random passphrase and open the settings page
chrome.runtime.onInstalled.addListener(async (details) => {
  const { passphrase } = await chrome.storage.local.get('passphrase');
  if (!passphrase) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    await chrome.storage.local.set({ passphrase: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') });
  }
  // # A safety-net sync every 6 hours while Chrome is open
  chrome.alarms.create('periodicSync', { periodInMinutes: 360 });
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});

// # When Chrome starts, and every 6 hours, make sure the script has the latest login
chrome.runtime.onStartup.addListener(() => { syncLogin(false); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'periodicSync') syncLogin(false); });

// # A LibCal or libauth cookie changed (you probably just logged in).
// # Wait 5 seconds for the login to finish setting all its cookies, then sync once.
let syncTimer = null;
chrome.cookies.onChanged.addListener((change) => {
  const domain = change.cookie.domain.replace(/^\./, '');
  const ours = domain === 'berkeley.libcal.com' || domain === 'libauth.com' || domain.endsWith('.libauth.com');
  if (!ours) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncLogin(false); }, 5000);
});

// # The popup's "Sync login now" button
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === 'syncNow') {
    syncLogin(true).then(reply);
    return true;   // # tells Chrome the reply comes later
  }
});
