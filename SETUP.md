# Setup guide

About 10 minutes, one time. You need: Chrome, your @berkeley.edu Google account, and your phone for Duo.

There are two parts, and each person sets up their own copy:
- **The script** runs in your Google account and does the booking.
- **The Chrome extension** is your settings screen and keeps the script logged into LibCal.

---

## Part A: Set up the script (Google Apps Script)

1. Go to **https://script.google.com** and sign in with your **@berkeley.edu** account.
2. Click **New project**. Click "Untitled project" at the top and rename it **library_booker**.
3. Delete the few lines already in the editor (`function myFunction() { }`).
4. Open the **Code.gs** file you were sent (double-click it; it opens in TextEdit or any text editor), select all (**Cmd+A** on Mac, **Ctrl+A** on Windows), copy, and paste it into the editor.
5. Press **Cmd+S** (Mac) or **Ctrl+S** (Windows) to save.
6. Click the **gear icon (Project Settings)** on the left. Under **Time zone**, choose **(GMT-08:00) Pacific Time - Los Angeles**. Click the **< >** icon on the left to go back to the editor.
7. In the toolbar, there's a drop-down showing a function name. Choose **setup**, then click **Run**.
8. Google asks for permission:
   - Click **Review permissions** and choose your Berkeley account.
   - If you see **"Google hasn't verified this app"**, click **Advanced**, then **Go to library_booker (unsafe)**. This warning appears because the script is your own and Google hasn't reviewed it. It runs only in your account.
   - Click **Allow**. It asks to: connect to external services (LibCal), manage your calendar (to add bookings), send email as you (result emails to yourself), and run on a schedule.
9. The **Execution log** at the bottom should say "Daily timers are set." and "(good)" for the time zone.
10. Click **Deploy** (top right), then **New deployment**.
11. Click the **gear** next to "Select type" and choose **Web app**. Set:
    - **Execute as:** Me
    - **Who has access:** Anyone. If Berkeley doesn't offer "Anyone", choose "Anyone within UC Berkeley" and stay signed into Chrome with your Berkeley account.
12. Click **Deploy**, then **Copy** the **Web app URL** (it ends in `/exec`). You'll paste it into the extension next.

"Anyone" means anyone who has this long, unguessable URL can send it messages. The script ignores every message that doesn't carry your extension's secret passphrase.

## Part B: Install the Chrome extension

1. Double-click the **library-booker-extension-0.5.0.zip** you were sent to unzip it. Move the folder it makes somewhere it can stay (for example **Documents**); Chrome loads it from there every time.
2. In Chrome, go to **chrome://extensions**.
3. Turn on **Developer mode** (switch at the top right).
4. Click **Load unpacked** and choose the **extension** folder (the one that contains `manifest.json`).
5. The **Library Booker settings** page opens by itself. Click the puzzle-piece icon in Chrome's toolbar and **pin** Library Booker so its icon is always visible.
6. Paste your **Web app URL** into box 1 and click **Save and test**. It should say "Connected to library_booker ...".

## Part C: Log in and choose what to book

1. Go to **https://berkeley.libcal.com** and log in with CalNet and Duo (for example, start a booking so it asks you to log in, then stop before submitting).
2. Click the Library Booker icon. **LibCal login** should say **Working**. If it says "Not checked yet", click **Sync login now**. (Any Chromium browser works, for example Chrome or Dia.)
3. Open **Settings**. Under **2. When to book**, choose:
   - **Days:** every week on some days, or **only on certain dates** (use "Add range" for Dec 7 to Dec 11).
   - **Times, in order of preference:** your first choice, for example 5:00 PM to 7:00 PM. Click **+ Add a backup time** for more (for example 8:00 PM to 10:00 PM) and use the arrows to reorder them.
   - **1-hour backup:** if no 2-hour slot is free at any of your times, it books 1 hour instead (5 to 6, then 6 to 7, and so on). Untick it if you only want 2 hours.
   - Rooms are automatic: any Moffitt 4-person room. At 12:00 AM on the day (when the 4th floor opens) it goes through your times in order, and for each one checks every 4th floor room, then every 5th floor room. The 8-person rooms are never booked.

   **Booking with friends:** see [FRIEND-GUIDE.md](FRIEND-GUIDE.md). In short: tick **Book with friends**, type your name and your friend's (with Berkeley emails), pick when the first turn starts, click **Save**, then **Copy invite for friends** and text it to them. Your friend does Parts A and B, then pastes the whole message under **Join a friend's group** and clicks **Join** and **Save**.
4. Click **Save**. It plans again right away: if today's slot is still ahead, it searches today within a minute and emails you; tomorrow gets an alarm for midnight.

## Part D: Test it (in the script editor)

Choose each function in the drop-down and click **Run**. Results appear in the Execution log.

1. **testLogin**: should say "LOGGED IN". This proves your login works from Google's servers.
2. **testCalendarAndEmail**: adds a test event for tomorrow at noon (delete it) and emails you.
3. **testFindSlots**: lists which 4-person rooms on each floor have your 2 hours free today.
4. **testDryRunNow**: runs the whole search for today as practice and emails you which room it would have booked.
5. **testBackupTimesNow**: practice test of backup times for today (9-11 PM, then 8-10 PM, then 1-hour backups; edit `TIMES` at its top to try others). Logs what's free and emails what it would book. Never books and doesn't change your settings. After pasting a new Code.gs just to run this, saving is enough; no new deployment needed.

## Part E: Go live

After a few practice nights look right in your email: open the extension's **Settings**, untick **Practice mode**, and click **Save**.

From then on, each night it books your room and adds it to your Google Calendar with a reminder. You get an email for every result. The only thing you'll ever need to do is log into LibCal in Chrome when it emails you to.

---

## Updating to a new version

**Script:** paste the new `Code.gs` over the old one and save. Then **Deploy** > **Manage deployments** > the **pencil** icon > **Version: New version** > **Deploy**. The URL stays the same.

**Extension:** replace the extension folder with the new one, go to **chrome://extensions**, and click the **reload** arrow on Library Booker. Your settings are kept.

## Good to know

- **Claim your room** within 15 minutes of the start, or LibCal releases it. The Calendar reminder fires 20 minutes before.
- **Cancel** a booking with the link in LibCal's confirmation email.
- **Duplicate calendar events?** Gmail can also add LibCal's emailed bookings to your calendar on its own. If you see two events, turn off "Events from Gmail" in Google Calendar settings, or just ignore the extra one.
- **Moffitt's limit** is 2 hours per person per day, so every booking is 2 hours and the script books at most one per day.
