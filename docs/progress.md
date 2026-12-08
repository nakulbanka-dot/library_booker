# Build progress

One entry per step from `docs/plan.md`. Each says what was built and how to check it works.

| Step | What | Status |
| --- | --- | --- |
| Kickoff | Rules file (CLAUDE.md), README, .gitignore | Done |
| 1 | Record a real booking, map LibCal's requests | Done (grid request still to capture) |
| 2 | Apps Script setup, "am I logged in?" | Built, waiting for your test (`testLogin`) |
| 3 | Find free rooms (read only) | Built as a best guess; needs the grid recording to confirm |
| 4 | Book a room (dry run, then real) | Built; tested against fake LibCal replies |
| 5 | Run at the exact release time | Built; tested locally |
| 6 | Calendar event, result email | Built (no confirmation click needed) |
| 7 | Watch for an expired login | Built; tested locally |
| 8 | Chrome extension | Built; loads in Chrome with no errors |
| 9 | Package for other laptops | `SETUP.md` and zip done; Chrome Web Store docs later |

## How it was tested so far

- `tests/engine.test.js`: 38 practice tests for the script. They fake Google and LibCal, using the replies from the real recording, and check the time-zone math, login check, expiry emails, dry run, backup rooms, 2-hour bookings, Calendar events, daily limit, and the 10-try cap. Run with `node tests/engine.test.js`.
- The extension was loaded into Chromium: it installs, makes its passphrase, opens the settings page, edits and saves bookings, and the popup shows "Not set up yet" with no errors.
- **Not yet tested for real:** anything that talks to LibCal or Google. That's what Part D of `SETUP.md` does.

## Not yet confirmed (marked "NOT YET CHECKED" in the code)

| What | Where | How we'll confirm |
| --- | --- | --- |
| The free-slots (grid) request | `getGrid_` in `Code.gs` | Run `testFindSlots`. If it errors, make the short recording (load the room page, no login) |
| Reading the room list from a LibCal page | `loadRooms` in `extension/options.js` | Click "Load rooms". If it finds nothing, add rooms by number |
| Whether the copied cookies keep you logged in from Google's servers | `isLoggedIn_` in `Code.gs` | Run `testLogin` after logging into LibCal in Chrome |
| When rooms are released | Settings | Run `startReleaseFinder` (25 hourly checks, then an email) |

## Kickoff

- `CLAUDE.md`: rules for Claude Code sessions (safety rules, the `// #` note convention). Not needed to run anything.
- `README.md`: what the project is.
- `.gitignore`: keeps HAR recordings, secrets, and built zips out of git.

## Step 1: Record a real booking

- `docs/libcal-requests.md`: the 5 requests LibCal uses to book a room, the room IDs for Moffitt Room 415, and the Moffitt rules.
- Findings: no CAPTCHA; the booking form has no fields to fill in; the confirmation email needs **no link click**; a simple "am I logged in?" check exists (`/spaces/auth` redirects to `libauth.com` when logged out).
- Lesson: Chrome's "sanitized" HAR export removes cookies but **not form fields**, so a recording that includes the CalNet login also contains your password. Always log in first, then start recording.

## Steps 2 to 9: the script and the extension

**`apps-script/Code.gs`** (version 0.1.0). Sections, top to bottom:
- *Functions you run by hand:* `setup`, `testLogin`, `testFindSlots`, `testDryRunNow`, `testScheduledDryRun`, `testCalendarAndEmail`, `startReleaseFinder`, `showStatus`.
- *Settings:* saved from the extension; checked before saving so a typo can't break the nightly run.
- *Login cookies:* kept only for `berkeley.libcal.com` and `libauth.com`, never logged. New cookies LibCal sends back are saved.
- *Talking to LibCal:* follows redirects itself and stops before CalNet. That's how it knows the login expired.
- *Nightly schedule:* about 6 PM a planner sets a one-time alarm 4 minutes before each release in the next ~26 hours. About 8 PM a login check runs.
- *Release time:* check login, check daily limit, measure LibCal's clock, wait for the exact second, then at most 10 tries about 300 ms apart. Taken rooms are skipped and your backup rooms are tried. In practice mode it stops before adding anything to LibCal's cart, so it never holds a slot someone else could book.
- *After booking:* Calendar event with a 20-minute reminder, hours counted toward the daily limit, result email.
- *Expired login:* one email, one reminder after 4 hours, nothing more until fixed.
- *Release-time finder:* hourly checks for 25 hours, then an email summary.
- *Web address for the extension:* every message needs the passphrase. The first one ever "claims" the script, and only a scrambled copy (hash) is stored.

**`extension/`** (version 0.1.0):
- `manifest.json`: permissions are cookies (to copy the LibCal login), storage (your settings), alarms (a 6-hourly safety sync), and access to LibCal, libauth, and Apps Script only.
- `service-worker.js`: when a LibCal or libauth cookie changes, waits 5 seconds, then sends the login to your script (only if it changed, and never an empty one).
- `options.html` / `options.js`: settings page (script URL, bookings, rooms in order, days, time, length, release rule, practice mode).
- `popup.html` / `popup.js`: login status, mode, upcoming runs, recent results, "Sync login now".
- `shared.js`, `styles.css`, `icons/`: shared helpers, look, and icons.

**`SETUP.md`**: click-by-click setup for a new user, including how to update.

## Version 0.2.0: all Moffitt rooms, friend groups, specific dates

**Verified against the live site** (see `docs/libcal-requests.md`): the grid request, the "no className = free" rule, the room list on every Moffitt page, and each page's release rule. `getGrid_` and "Load rooms" are no longer guesses.

**Engine (`apps-script/Code.gs` 0.2.0):**
- A booking has a list of **pages**, tried in order, each with its own rooms and release rule. The default is all 13 Moffitt 4-person rooms: 5th floor first (opens 8 days ahead), then the 4th floor (opens at midnight the same day). The 8-person Van Houten rooms are left out.
- **Specific dates** (for example dead week, Dec 7 to 11) as well as weekly days.
- **Group bookings:** up to 8 friends take back-to-back turns (for example 4 people x 2 hours = 6 AM to 2 PM). Each friend's own script books only their own turn, from their own account. All scripts aim for the same room. At release they all see the same grid and pick the first room with the whole window free. For dates that are already open, they read a friend's calendar invite to join that friend's room.
- **Calendar:** every booking goes on your Google Calendar with a 20-minute reminder. In a group, the event invites the others, and its notes list everyone's turn and the key-pickup rules.
- **Already-open dates** get one quiet attempt per day (2 tries) right after saving and each evening, so a cancellation can still be caught. Misses on a page that has a later fallback page are quiet too, so the only emails are bookings, final misses, and login problems.
- An **"already booked" list** stops every later page and retry once a date is booked.

**Extension (0.2.0):** settings page with the Moffitt preset, per-page room order and release rule, "Add page" (loads rooms from any LibCal page and skips 8-person rooms), weekly days or specific dates (with a date-range button), group setup with a live schedule, and **"Copy group code" / "Join a friend's group"** so friends don't have to type anything in.

**Tests:** `tests/engine.test.js` has 48 practice tests (all pass), plus the settings page was exercised in Chromium.

## Version 0.2.1: first real overnight run (Dec 2, 12:00 AM)

- The old 0.1.0 script (not yet updated) ran its first release job for Room 415, Dec 9, 3 PM. All 10 tries got **HTTP 400** from the grid request, so it emailed "Missed". Practice mode was on, and Room 415 was already fully booked that day, so nothing was lost.
- The same request works from outside Google. LibCal only replies 400 when the dates or other fields are missing or unreadable, so something about how the old script sent the form differs.
- Fixes: the grid request now sends every field as plain text (like LibCal's page), and a failed grid request now puts LibCal's own reason in the email.
- Release time confirmed: the 5th floor and Van Houten open 8 days ahead at midnight. Van Houten's Dec 10 was fully taken within one minute.
- To test: paste Code.gs 0.2.1, then run `testFindSlots`. It must list slots. If it shows "Grid request failed", the email now says why.

## Version 0.2.2: 4-person rooms always first, plus a review of the whole script

- **4-person rooms first.** Settings saved by version 0.1 (which defaulted to the 8-person Van Houten Room 415) now turn into all 13 Moffitt 4-person rooms: 5th floor first, then the 4th floor. Day, time, and length are kept. If a booking ever includes the 8-person rooms, the 4-person pages are put in front and the 8-person page is tried last. Both the script and the extension do this.
- **No broken night after updating.** Before, pasting 0.2.x over 0.1 left the old saved settings in place, and the evening planner would have crashed until you clicked Save in the extension. The script now upgrades the saved settings itself the first time it reads them.
- **Every request sends plain-text form values,** like LibCal's own page (the add-to-cart and submit-times requests too, not just the grid).
- **Clearer errors:** when LibCal refuses a request, the email includes LibCal's short reason.
- **Two alarms at once:** the 5th floor and 4th floor alarms can both fire at midnight. They now take turns editing the job list.
- Tests: 58 pass, and the settings page was checked in Chromium with old 0.1 settings (shows the two 4-person pages, keeps 3 PM, no Room 415).

## Version 0.3.0: start booking right after updating

- Running `setup` now also runs the planner straight away and lists what it scheduled. Dates that are already open (for example tomorrow on the 5th floor) get a try within a few minutes, and tonight's midnight releases (the 4th floor for tomorrow) get their alarms, without waiting for the 6 PM planner.
- To test: paste Code.gs 0.3.0, save, run `setup`. The log lists "Trying soon" and "Alarm set" lines, and says whether practice mode is on.

## Version 0.3.1: room-grid HTTP 400 on the Dec 9 and Dec 10 runs

- **What happened:** both midnight runs (Dec 2 for Dec 9, Dec 3 for Dec 10) emailed "Grid request failed (HTTP 400). The grid request may need the Step 3 recording to fix." That wording only exists in version 0.1.0, so the script in Apps Script was still 0.1.0 both nights. The fixes from 0.2.1 onward had never been pasted in. The Step 3 recording does not need redoing: the grid request was re-checked against berkeley.libcal.com on Dec 3 and is correct.
- **What LibCal does (checked Dec 3):** the grid answers 200 for every open date (Dec 9 and Dec 10 on the 5th floor included). It answers **400 "Invalid Date."** only when `start`/`end` are missing or unreadable, and **400 "Invalid value."** when the body is not a normal web form. Without the `Referer` header it answers 403 "Invalid Referrer." (the script sends it).
- **Fix:** every LibCal form (grid, add to cart, submit times) is now encoded by the script itself into the exact text a browser sends, with `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`, instead of leaving the encoding to Apps Script. That exact text was sent to LibCal from this session and got slots back.
- **Tests:** 62 pass. The fake LibCal now reads the form the way LibCal does and answers 400 "Invalid Date." when the dates are missing.
- **To test:** paste Code.gs 0.3.1, save, run `testFindSlots`. It must list slots for both pages. Then run `setup`.

## Version 0.4.0: 4th floor first, then 5th floor, and a simpler settings page

**How it books now** (rooms are fixed in `MOFFITT_ROOMS` at the top of `Code.gs`):
1. At 12:00 AM on the day, the 4th floor's 4-person rooms open. The script is waiting and searches them all.
2. If none of them has your 2 hours free, it searches the 5th floor's 4-person rooms straight away (they open earlier, so they're already open) and books one of those.
3. The 8-person Van Houten rooms aren't on the list, so they are never booked. Any free room on a floor is fine; there is no room preference.
- At most 10 tries in total across both floors, about 300 ms apart.
- Every booking is 2 hours.
- Clicking Save in the extension (or running `setup`) clears old alarms and plans again right away. If today's slot is still ahead, it searches today within a minute and emails the result. Tomorrow gets an alarm for 4 minutes before midnight.
- The release-time finder was removed. A finder alarm left by an older version switches itself off.

**Settings page:** no room lists, page lists, or release settings. Each booking is just: days (every week on, or certain dates), and a 2-hour time slot. "Book with friends" is optional.

**Note on the 5th floor:** it opens 8 days ahead at midnight (seen on Dec 2, when Dec 10 appeared at 12:00 AM), so it is always open by the time the 4th floor opens.

- Includes the 0.3.1 fix: LibCal forms are encoded by the script itself, which stops the HTTP 400.

**Tests:** 56 practice tests pass. The settings page was checked in Chromium, starting from 0.2 settings.

## Version 0.5.0: backup times and a 1-hour backup

- **Times in order of preference:** a booking now has up to 6 times (each 2 hours). Settings has a numbered list with arrows to reorder and "+ Add a backup time".
- **1-hour backup** (on unless you untick it): if no 2-hour slot is free at any of your times, it books 1 hour: the first hour of each time, then its second hour, in your order.
- **Search order**, for example times 5 PM then 8 PM: 5-7 PM, 8-10 PM, then 5-6, 6-7, 8-9, 9-10 PM. For each one: any 4th floor room, then any 5th floor room. The first free match is booked. The settings page spells out the order under the list.
- Each floor's room list is fetched at most once per round, so all choices are checked from the same lists. Still at most 10 requests in total.
- If you already have 1 hour that day, only 1-hour choices are tried (the 2-hour daily limit). A search later in the day skips times that start within 10 minutes.
- The result email says when your first choice wasn't free.
- Tests: 70 pass. The settings page was checked in Chromium, starting from 0.4 settings.

### Also in 0.5.0 (same version number, at the user's request): easier booking with friends, and popup extras

- **Group defaults to 2 people** (you and one friend), you go first, starting at your first-choice time.
- **Backup start times for a group** (Plan A, Backup B, ...). Each person's own turn follows from the start time and their place in the order.
- **Same room, more reliably.** Each script now looks three times, through every start time and both floors:
  1. the room a friend already booked that day (from their calendar invite, which now also tells which plan they booked),
  2. a room where *everyone's* turns are free,
  3. any room where just your own turn is free, so you still get a room.
  This means a whole-group room on the 5th floor now beats a 4th-floor room that only fits your turn.
- **Invite instead of a bare code.** "Copy invite for friends" copies a ready-to-text message with steps plus the code. "Join a friend's group" accepts the whole message.
- **No more "choose yourself" in a 2-person group.** Joining puts you in the other turn automatically. Bigger groups get one button per name.
- **Joining on a fresh install replaces the default schedule.** Joining also switches off your own schedules on the same days, so they can't use up your 2 hours first. Joining the same invite again replaces the old copy.
- **Save checks the group first**: missing names, duplicate names, or not choosing yourself.
- **Calendar notes** list the plan that was actually booked (for example, the backup start time).
- **Popup:** a **Search now** button (looks again today; handy when a room may have been cancelled) and **Your rooms** (what's actually booked, soonest first).
- New script message `searchNow`; `status` now includes `bookedList`.
- Tests: 78 pass (new: backup plan picked so both turns fit in one room, fallback to own turn, friend's backup plan followed, `searchNow`, `bookedList`). Both friends' settings pages and the popup were checked in Chromium.
- New guide for the friend: `FRIEND-GUIDE.md`.
- New editor function `testBackupTimesNow`: a practice search for today with a fixed list of times (9-11 PM, then 8-10 PM, then 1-hour backups), so you can watch the backups work without touching saved settings or practice mode. Tests: 80 pass.

### Fix (Dec 4, still 0.5.0): 2-hour bookings failed with "Invalid Checksum."

- **What happened:** the first live group run (12:00 AM Fri Dec 4) found a room but failed at "Submitting times" with `HTTP 400: Invalid Checksum.` ten times.
- **Why:** LibCal holds a new slot for 1 hour. To make it 2 hours, LibCal's own page first sends an **update** (`/spaces/availability/booking/add` with `update[id]`, `update[checksum]` = the option's checksum, `update[end]`, and the current `bookings[0][...]`). The reply carries a **new** checksum for the 2-hour hold, and only that one is accepted by `/ajax/space/times`. The script skipped the update and sent the option's checksum straight to `/ajax/space/times`. The Nov 30 recording was a 1-hour booking, so it never showed this step. The practice runs never submit times, so they couldn't catch it.
- **Fix:** `bookSlot_` now sends the update first and uses the checksum from its reply. 1-hour bookings are unchanged.
- **Checked against real LibCal, logged out (so nothing could be booked):** held an empty 12-2 AM slot on Dec 11. The old request gave `400 Invalid Checksum.`, and the fixed flow gave `200` with a redirect to the login page, which is the step right before booking. The hold was then removed.
- **Tests:** the fake LibCal now rejects wrong checksums the way the real one does (the old script fails there). 81 pass.

### Dec 4, first group run: different rooms (still 0.5.0)

- **What happened:** after the checksum fix, both bookings went through, but in different rooms: Catherine got Goldeneye 7-9 PM (as the group), Nakul got Egret 5-7 PM.
- **Why:** Nakul's calendar event was titled just "Study room: Egret", with no "(Nakul's turn)" and no group plan. So his script still had the solo 5 PM schedule: the group invite was copied from the settings page before the group plan was saved to his script. As a solo booking it took the first free 4th-floor room and never looked for Catherine's room. Catherine's side worked as designed.
- **Fix:** the button is now **Save and copy invite for friends**. It saves (and sends to the script) first, and refuses to copy if saving fails, so the inviter's script always has the same plan as the invite.

## Version 0.5.1: quieter 4th floor rooms first

- LibCal's 4th floor page lists each room with its number (checked 2026-12-07): Egret 409, Goldeneye 411, Quail 431, Tern 433, Warbler 435.
- The 4th floor is now searched in a fixed order from the quiet end of the hall: **Warbler 435, Tern 433, Quail 431**, then Goldeneye 411 and Egret 409 as last backups. The order is written into `MOFFITT_ROOMS` in `Code.gs`. Settings can't change it, so only the script needs updating, not the extension.
- Tests: 86 pass, including the order (all free gives 435; 435 taken gives 433; 435 and 433 taken gives 431).
- To update: paste Code.gs 0.5.1 into Apps Script and click Save. Alarms already set will use the new order when they go off.

## Version 0.5.2: a login check that actually checks

- **The bug:** the login check opened LibCal's booking page (`/spaces/auth`) with an empty cart. LibCal now answers that with `400 Invalid ID.` whether you're logged in or not, and the check treated "not sent to the login page" as "logged in". So every laptop showed **LibCal login: Working**, even with no login at all, and nobody got a "Log into LibCal" email. A friend whose login had expired found out only when the midnight booking failed.
- Checked against berkeley.libcal.com on 2026-12-08: empty cart gives 400 "Invalid ID."; with a slot in the cart and no login, the page redirects to `libauth.com` (then CalNet).
- **The fix:** the check now does what a person does. It puts one early-morning 5th floor slot a week out in the cart, opens the booking page, and sees whether LibCal asks for a login. It never sends the final booking request. When logged in it empties the cart straight away; when logged out the held slot is released by LibCal within minutes.
- **When it runs:** when the extension sends a new login (at most every 30 minutes while things are fine), at 8 PM, when you run `testLogin`, and before a practice-mode release. Real midnight bookings skip the extra check, because the booking itself shows whether the login works, and a "Log into LibCal" email now goes out if it doesn't.
- **No login ever sent:** the 8 PM check used to do nothing. It now emails "Log into LibCal" ("No LibCal login has reached your script yet").
- **Old results:** a "Working" saved by an older version shows as "Not checked yet" until the new check runs.
- Tests: 97 pass. The fake LibCal now answers "Invalid ID." for an empty cart, like the real one.
- **To update (each person):** paste Code.gs 0.5.2 into Apps Script and Save, run `testLogin`, then click the extension icon and **Sync login now**. The extension itself doesn't change.
