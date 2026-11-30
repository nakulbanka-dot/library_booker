# LibCal Auto-Booker: How It Works & Build Plan

Last updated: 2026-11-30. Source doc: https://claude.ai/artifact/P2FKzpbzt6wjpqaZJJumSy

## TL;DR

The auto-booker has two parts: a small Chrome extension on your laptop and a Google Apps Script that runs in your own Google account. The script does all the nightly work while your laptop sleeps. The only thing a person ever does is log into LibCal when the script emails to ask.

- **Chrome extension (on your laptop):** your settings screen (rooms, times, backups) and a courier. Whenever you log into LibCal in Chrome, it copies your LibCal login cookie and sends it to your Apps Script. It never sees or stores your CalNet password.
- **Apps Script (in Google's cloud, your account):** the engine. Every night it wakes up shortly before rooms are released, waits for the exact second, books your preferred room (with backups), clicks the confirmation link in your Gmail, adds the booking to your Google Calendar, and emails you the result.
- **When the login expires:** the script notices (it checks twice a day), pauses, and sends you one email: "Log into LibCal in Chrome." You log in and approve Duo. The extension sends the new cookie, and everything resumes on its own.
- **No AI at runtime:** the finished product is plain JavaScript. No Claude, no API keys, no tokens, no cost. AI (Claude Code) is only used while building it.
- **What a new user gets:** a zip of the extension (installed with Load unpacked, or later from the Chrome Web Store), a "Make a copy" link for the script, and a one-page setup guide. About 10 minutes, one time.

The build has nine steps (Part 1). Step 1, recording a real booking in DevTools, must come first, because every later step uses what it finds. The copy-paste prompts for each step are in [Build prompts](#build-prompts) at the end of this file.

## Part 1: Build plan, step by step

We build the engine (Apps Script) first and the extension last, so every step can be tested by hand before anything is automated. Each step ends with something you can run and check. Pseudocode below is plain-English logic, not real code.

### The pieces of information everything depends on

| Name | What it is | Where it lives | Secret? |
| --- | --- | --- | --- |
| CalNet password | Your Berkeley login | Nowhere. You only type it into CalNet yourself | Never stored |
| LibCal session cookie | Proof to LibCal that you are logged in | Apps Script's private storage (Script Properties) | Yes, treat like a password |
| Passphrase | Lets only your extension talk to your script | Extension storage and Script Properties | Yes |
| Script URL | The address of your Apps Script | Extension storage | Keep private |
| Standing bookings | Day, library, rooms in order of preference, start time, length | Edited in the extension, copied to the script | No |
| Library rules | Release time, max hours per day and week | In the code, per library, from Step 1 | No |
| Dry-run switch | Do everything except the final booking | Settings | No |
| Running state | Session expired flag, last results, hours used this week | Script Properties | No |

### Step 1: Record a real booking (you + Claude, ~30 min)

Goal: a written map of the exact requests LibCal uses, from loading rooms to a confirmed booking.

- **You:** in Chrome, open DevTools, Network tab, tick Preserve log, make one real booking, then export the request list with Export HAR (sanitized). Sanitized means cookies are stripped. Upload the file to the session.
- **Claude:** reads it, confirms no cookie or token values are inside, and writes `docs/libcal-requests.md`: each request's address, method, fields, and what success and failure look like. It also records the release time and per-person limits for your libraries.

### Step 2: Apps Script setup and "am I logged in?" (~30 min)

Goal: prove your cookie works when sent from Google's servers. If this fails, we change plans before building anything else.

- **You:** create an Apps Script project, paste the code Claude gives you, and paste your LibCal cookie into Script Properties by hand (once, for testing).

```
function isLoggedIn():
  response = fetch(a LibCal page that needs login, with Cookie = saved cookie, do not follow redirects)
  if response points to auth.berkeley.edu (CalNet):  return false
  else:                                               return true
```

### Step 3: Find free rooms, read only (~30 min)

Goal: list today's free slots in your preferred rooms and check them against the website.

```
function findFreeSlots(library, date):
  data = fetch availability for library on date      // exact request from Step 1
  free = slots in data that are available
  keep only my preferred rooms and my time window
  sort by my room preference order
  return free
```

### Step 4: Book a room, dry run first (~45 min)

Goal: dry run prints the exact booking request and stops. Then one real booking, far ahead, that you cancel afterward.

```
function book(slot, dryRun):
  if this booking would go over my daily or weekly limit:  return "limit"
  request = the booking request from Step 1 (room, start, end, my name, my email, any hidden token)
  if dryRun:  log request with the cookie hidden;  return "dry run"
  response = send request
  if success:        return "booked"
  if slot is taken:  return "taken"
  else:              return "error" + what LibCal said
```

### Step 5: Run at the exact release time, with bounded retries (~45 min)

Goal: a scheduled dry run fires on its own at a test time and logs how accurate the timing was.

Apps Script's timers are not exact to the second, and a single run can last at most 6 minutes. So the script wakes a few minutes early, then waits inside the run.

```
every day at 6 PM (planner):
  for each standing booking whose release is in the next 24 hours:
    schedule a one-time run at releaseTime minus 4 minutes

runRelease(booking):
  if not isLoggedIn():  record "missed: session expired";  send expiry email;  stop
  offset = LibCal's clock (Date header) minus Google's clock
  rooms = my rooms in preference order
  sleep until releaseTime, adjusted by offset
  try up to 10 times, about 300 ms apart (5 seconds total):
    for each room in rooms:
      result = book(room's slot)
      if "booked":  afterBooking();  stop
      if "taken":   drop that room
    if no rooms left:  stop
  record "missed" and why
```

### Step 6: Confirm, add to Calendar, email the result (~45 min)

Goal: after a real booking, the confirmation link is clicked, a Calendar event appears, and you get a summary email.

```
afterBooking(booking):
  every 30 seconds, for up to 5 minutes:
    email = search Gmail for LibCal's confirmation email from the last 10 minutes
    if found:  open the confirm link in it;  stop looking
  create Calendar event: "Study room: <room>", start, end, location,
    reminder 20 minutes before: "check in within 15 minutes of start"
  email me: "Booked <room>, <day> <time>. Confirmed: yes or no"
```

If it turns out LibCal does not require a confirmation click, the Gmail part is skipped.

### Step 7: Watch for an expired login (~30 min)

Goal: when the cookie stops working, you get exactly one email, plus at most one reminder.

```
checkSession()   runs at 8 PM, and again inside runRelease:
  if isLoggedIn():  clear the expired flag
  else if no email sent yet:  email "Log into LibCal in Chrome";  set expired flag with the time
  else if 4+ hours since that email and no reminder yet:  send one reminder
```

### Step 8: The Chrome extension and the link to the script (~1.5 hrs)

Goal: you log into LibCal in Chrome, and within seconds the script has the new cookie. Settings are edited in the extension.

The script gets a web address (a "web app") that only accepts messages carrying your passphrase:

```
script receives a message:
  if this is the very first message:  save its passphrase (first one claims the script)
  if passphrase does not match:  reject
  "session"   → save the cookie;  clear the expired flag
  "settings"  → save rooms and times;  update the schedule
  "status"    → reply with last results, next run, session OK or not
```

The extension has three parts:

```
when installed:  make a random passphrase;  open the settings page
settings page:   paste the script URL once;  edit rooms, times, backups;  Save sends "settings"
background:      when a berkeley.libcal.com cookie changes (you just logged in),
                 wait 5 seconds, then send "session" with the LibCal cookies
popup:           ask the script for "status" and show it
```

Permissions it asks Chrome for: `cookies`, `storage`, and access to `berkeley.libcal.com` and the Apps Script address.

### Step 9: Package it for other laptops (~45 min)

Goal: someone with a fresh account sets it up from the guide alone, in about 10 minutes.

- **Claude:** builds the extension zip, writes `SETUP.md` with spots for screenshots, and writes the Chrome Web Store listing text and permission explanations (for later).
- **You:** share the Apps Script as a "Make a copy" link, then test the whole setup on a second Google account before sending it to anyone.

## Part 2: How the whole thing works

In short: you prove who you are once in a while, and a script in your Google account does everything else every night, with no AI involved.

```
            logs in
  [ You ] ───────────────▶ [ Chrome extension ]
     ▲                       on your laptop
     │ you read it                 │ cookie + settings
     │                             ▼
  [ Gmail ] ◀──── emails ──── [ Apps Script ] ──── booking request ───▶ [ LibCal ]
  confirm link,               your Google account,                      berkeley.libcal.com
  results, reminders          runs every night, no AI                   up to 10 tries in 5 s
                                   │ adds event
                                   ▼
                            [ Google Calendar ]
                            booking + check-in reminder
```

The extension only carries your cookie and settings. Everything that happens at release time runs in Apps Script, while your laptop sleeps.

### How the login works

Think of a concert wristband. At the door (CalNet), you show ID: your password plus the Duo tap on your phone. Once you are in, LibCal puts a wristband on you: a **cookie**, a short code your browser sends with every request so LibCal knows it is you.

- The extension copies only the LibCal wristband and hands it to your script. Your password never leaves CalNet's login page.
- Anyone holding that wristband can book or cancel rooms as you until it expires. It cannot read your email or log into other Berkeley services. That is why it is stored privately and never put in the repo.
- Wristbands expire. When the script's copy stops working, only you can go back to the door, because only you have your phone for Duo. Nothing in this project tries to get around Duo.

### What happens on a normal night

1. 6 PM: the planner sees tomorrow's release and sets a one-time alarm for 4 minutes before it.
2. 8 PM: a session check. If the login has expired, you get one email and can fix it before bedtime.
3. Release minus 4 minutes: the script wakes, checks the login again, and measures how far LibCal's clock is from Google's.
4. Release time: it fires the booking for your first-choice room, then your backups, up to 10 tries over about 5 seconds.
5. Right after: it finds LibCal's confirmation email in your Gmail and opens the link, adds the event to your Calendar with a check-in reminder, and emails you "Booked" or "Missed, and why."

### Why it retries, and why it stops

Rooms go in seconds, so the script tries quickly, about every 300 ms. It stops after 10 tries or 5 seconds, because after that the room is gone and more requests just load LibCal's server. Session checks happen twice a day, not constantly. Each check is one small request, and it costs nothing.

### No AI when it runs

The finished product is ordinary JavaScript: Apps Script code in Google's cloud plus a Chrome extension. It calls no AI service, needs no API key, and uses no tokens. It keeps working even if nobody involved has a Claude account.

### How AI builds it

Claude Code runs in a cloud session connected to this GitHub repo. For each step, Claude writes the code and docs, commits them to a branch, and tells you exactly what to paste or click. You are the hands for anything that touches your accounts: Claude cannot log into LibCal, and the cloud session cannot even reach LibCal's website. So the loop is: Claude writes it, you run it in Apps Script or Chrome, you paste back the log, Claude fixes it.

### Getting it onto other laptops: two ways

| | Load unpacked | Chrome Web Store |
| --- | --- | --- |
| How someone installs | Unzip, open `chrome://extensions`, turn on Developer mode, click Load unpacked, pick the folder | Click "Add to Chrome" on the listing link |
| Cost | Free | $5 one-time developer registration |
| Wait before it works | None | Google reviews every upload, often a few days. Extensions that ask for cookie access can take longer |
| Updates | Send a new zip; they replace the folder and click reload | Upload a new zip with a higher version number; it installs automatically after review |
| Who can find it | Only people you send the zip to | Pick Unlisted (only people with the link), Private (only listed testers), or Public |
| Extra paperwork | None | Store listing (description, 128 px icon, a screenshot), a reason for each permission, a data-use form, and a privacy policy web page, because it handles login data |

Plan: start with Load unpacked so fixes ship instantly. Move to an Unlisted Web Store listing once the code is stable. Claude can write the listing text, permission reasons, and privacy policy. You submit them, since it needs your developer account. Store rules can change, so check the dashboard's current requirements when you get there.

The Apps Script half is never in the zip, because it must run inside each person's own Google account to use their Gmail and Calendar. New users get it through a "Make a copy" link.

## Unknowns and fallbacks

Nine things are still unconfirmed. Each one gets checked at a specific step, and each has a fallback, so a surprise changes one piece rather than sinking the project.

| Unknown | Checked at | If it goes wrong |
| --- | --- | --- |
| Exact booking requests, hidden tokens | Step 1 | If the final submit has a CAPTCHA, the script can't click it. You would tap one button per booking instead |
| Release time for each library | Step 1 | Wrong time means missed bookings. We watch the room grid at release to confirm |
| Does the cookie work from Google's servers? | Step 2 | Run the engine on an always-on Raspberry Pi (about $60) instead of Apps Script |
| Does LibCal swap in a new cookie mid-session? | Steps 2 and 4 | The script saves any new cookie LibCal sends back |
| How accurate Apps Script's timers are | Step 5 | Wake earlier; if still too loose, the Pi fallback |
| Is a confirmation click required, and how soon? | Steps 1 and 6 | If none is required, skip that part |
| Will Berkeley's Google account allow Gmail and Calendar access? | Steps 2 and 6 | Run the script in a personal Gmail with LibCal emails forwarded and the calendar shared |
| How long a login lasts | Not tested; handled by the expiry email | If it lasts only a day, you'd log in daily. The Pi fallback would avoid that |
| Will the Web Store approve cookie access? | Step 9 | Stay on Load unpacked |

---

## Build prompts

Paste these into Claude Code in order, one per step. Wait for each step to work before sending the next. Each prompt tells Claude to do the work and hand you only the clicks that need your accounts.

### What to have ready

- Your laptop with Chrome, signed into your @berkeley.edu Google account
- Your phone, for Duo
- One room booking you are allowed to make (for Step 1's recording)
- Your standing bookings: days, library, rooms in order of preference, start time, length

### Kickoff (paste first)

```text
We're building the LibCal auto-booker described in docs/plan.md. Read it first.

Repo: nakulbanka-dot/library_booker. Work on one branch called build. Commit and push after each step. Open one PR at the end of the day.

Rules for the whole session:
- Follow the build order in Part 1. One step at a time. After each step, stop and wait for me to test.
- I have very little coding experience. For anything I must do, give numbered, click-by-click steps.
- Apps Script code lives in apps-script/Code.gs as ONE file I paste in whole. Put a version number at the top.
- Extension code lives in extension/ (Chrome Manifest V3).
- No AI, API keys, or paid services at runtime.
- Never ask me to paste cookies, passwords, or tokens into chat. Secrets go only in Script Properties or extension storage. Never log secret values.
- Never automate Duo, CalNet login, or CAPTCHAs.
- Dry run stays ON until I say "go live".
- Retries at release: at most 10 tries in about 5 seconds. No constant polling.
- After each step, update docs/ with what was built and how to test it.

First: create CLAUDE.md with these rules, a short README, and a .gitignore (ignore *.har, .env, and the dist/ build folder). Then wait.
```

### Step 1: Record a real booking

**You, before sending:** open the booking page in Chrome. Press Cmd+Option+I (Mac) or Ctrl+Shift+I (Windows), click Network, tick Preserve log, then make one real booking. Click the download arrow in the Network panel and choose Export HAR (sanitized). Attach the file. If you can't attach files, right-click the 3 to 5 requests that appeared while booking, choose Copy, then Copy as fetch, delete any line containing cookie, and paste them.

```text
Step 1. I've attached a sanitized HAR of a real booking (or pasted the requests).
1. Check it for Cookie, Set-Cookie, Authorization, or token values. If you find any, stop and tell me. Don't save it.
2. Map the booking flow in order: each request's method, URL, the important fields, which values are IDs, times, or my info, and what success and failure responses look like.
3. Find the library ID, room IDs, slot length, and any hidden token the form needs and where it comes from.
4. Note whether there's a CAPTCHA anywhere.
5. Write docs/libcal-requests.md. Never commit the HAR.
6. List what's still unknown (release time, limits, confirmation email) and the fastest way for me to check each one.
```

Done when: `docs/libcal-requests.md` exists and Claude says the flow is fully mapped.

### Step 2: Apps Script setup and login check

```text
Step 2. Build the Apps Script starting point in apps-script/Code.gs:
- A helper that reads and writes settings and secrets in Script Properties.
- isLoggedIn(), using the right request from docs/libcal-requests.md. It must not follow the redirect to CalNet.
- testLogin(), which logs "logged in" or "logged out" and never logs the cookie.
Then give me click-by-click steps to: create the Apps Script project, paste the code, set the time zone to America/Los_Angeles, add my LibCal cookie in Project Settings > Script Properties (tell me exactly which cookie to copy from DevTools > Application > Cookies), run testLogin, and approve the permissions.
Tell me what result means success, and what to send back if it fails.
```

Done when: testLogin says "logged in" while you're logged in. This proves the cookie works from Google's servers.

### Step 3: Find free rooms (read only)

```text
Step 3. Add findFreeSlots(library, date) to Code.gs using the availability request from docs/libcal-requests.md. Add a test function that logs today's free slots for my preferred rooms in preference order, in Berkeley time. Tell me how to compare its output with the website.
```

Done when: the logged slots match what the website shows.

### Step 4: Book a room (dry run, then real)

```text
Step 4. Add book(slot, dryRun):
- Check my daily and weekly limits first.
- Build the exact booking request from docs/libcal-requests.md.
- In dry run, log the full request with secrets hidden and stop.
- Otherwise send it and return "booked", "taken", "limit", or "error" with LibCal's message.
- If LibCal sends back a new cookie, save it.
Give me a testDryRun function first. After I confirm the dry run looks right, give me a testRealBooking function that books one slot I pick, far ahead, and tell me how to cancel it.
```

Done when: the dry run looks right, then one real booking succeeds and you cancel it.

### Step 5: Run at the exact release time

```text
Step 5. Add the scheduler:
- A daily planner trigger at 6 PM that schedules a one-time run 4 minutes before each release in the next 24 hours.
- runRelease(): check isLoggedIn, measure LibCal's clock offset from the Date header, sleep until the exact release second, then try my rooms in order, at most 10 tries about 300 ms apart. Stay under Apps Script's 6-minute limit.
- Log how many milliseconds late each attempt fired.
For testing, give me a function that schedules a dry run 10 minutes from now. Give me click-by-click steps to install the triggers.
```

Done when: the test dry run fires on its own and the log shows it hit the target second.

### Step 6: Confirm, add to Calendar, email the result

```text
Step 6. Add afterBooking(booking):
- Look for LibCal's confirmation email in my Gmail every 30 seconds for up to 5 minutes, and open the confirm link. Skip this if docs/libcal-requests.md says no confirmation is needed.
- Create a Google Calendar event with the room, time, location, and a reminder 20 minutes before that says to check in within 15 minutes of the start.
- Email me a short result: booked or missed, which room, when, confirmed or not.
Also email me when a run misses, with the reason. Tell me what new permissions Google will ask for and why.
```

Done when: a real booking ends with the event on your Calendar and a result email.

### Step 7: Watch for an expired login

```text
Step 7. Add checkSession(), run at 8 PM daily and inside runRelease:
- Logged in: clear the expired flag.
- Logged out with no email sent yet: email me "Log into LibCal in Chrome" and save the time.
- Still logged out 4+ hours after that email: send one reminder, then nothing more until it's fixed.
While expired, runRelease skips booking and records why. Give me a way to test this by deleting the cookie in Script Properties.
```

Done when: deleting the cookie produces exactly one email, and putting it back clears the flag.

### Step 8: The Chrome extension

```text
Step 8. Connect the extension to the script.
In Code.gs: add doPost as a web app. The first message saves its passphrase. Later messages must match it. Handle "session" (save cookie, clear expired flag), "settings" (save rooms and times, update the schedule), and "status" (last results, next run, session OK).
In extension/ (Manifest V3):
- On install, make a random passphrase and open the settings page.
- Settings page: paste the script URL once, edit standing bookings (day, library, rooms in order, start, length), dry-run toggle, Save.
- Background: when a berkeley.libcal.com cookie changes, wait 5 seconds, then send the LibCal cookies to the script.
- Popup: show status from the script.
- Ask only for the permissions we need: cookies, storage, berkeley.libcal.com, and the Apps Script address.
Give me click-by-click steps to deploy the web app and Load unpacked the extension, then a test: log out and back into LibCal and confirm the script got the new cookie.
```

Done when: logging into LibCal in Chrome updates the script within seconds, and the popup shows status.

### Step 9: Package it for other laptops

```text
Step 9. Prepare for other people:
- Build dist/library-booker-extension-vX.zip with manifest.json at the root.
- Write SETUP.md for a new user: install the extension (Load unpacked), make a copy of the script, deploy it, paste the URL, enter bookings, log in once. Mark where screenshots go.
- Write docs/chrome-web-store.md: listing text, a reason for each permission, the data-use answers, and a privacy policy page we can host.
- Tell me how to share the Apps Script as a "Make a copy" link, and give me a checklist to test the whole setup on a second Google account.
Then open the PR for today's work.
```

Done when: a fresh account gets it working from `SETUP.md` alone.

### Handy prompts for any time

**Something broke:**

```text
Something went wrong. Here's the Apps Script execution log (or the extension's error) with any secret values removed: [paste]. What happened, what's the smallest fix, and what exactly should I re-paste or click?
```

**Go live:**

```text
I've checked the dry runs. Turn dry run off, and tell me exactly what to update in Apps Script and the extension.
```

**Ship an update:**

```text
Bump the version, rebuild the zip, and give me short update steps for people already using it (extension and script).
```
