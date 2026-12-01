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
4. Open **[apps-script/Code.gs](apps-script/Code.gs)** in this repo, click **Raw**, select all (**Cmd+A** on Mac, **Ctrl+A** on Windows), copy, and paste it into the editor.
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

1. Get the extension folder: either unzip `library-booker-extension.zip`, or download this repo (**Code** > **Download ZIP**), unzip it, and use the `extension` folder inside.
2. In Chrome, go to **chrome://extensions**.
3. Turn on **Developer mode** (switch at the top right).
4. Click **Load unpacked** and choose the **extension** folder (the one that contains `manifest.json`).
5. The **Library Booker settings** page opens by itself. Click the puzzle-piece icon in Chrome's toolbar and **pin** Library Booker so its icon is always visible.
6. Paste your **Web app URL** into box 1 and click **Save and test**. It should say "Connected to library_booker ...".

## Part C: Log in and choose what to book

1. Go to **https://berkeley.libcal.com** and log in with CalNet and Duo (for example, start a booking so it asks you to log in, then stop before submitting).
2. Click the Library Booker icon. **LibCal login** should say **Working**. If it says "Not checked yet", click **Sync login now**.
3. Open **Settings** and set up your bookings:
   - **Library booking page:** the LibCal page for your rooms (Moffitt 4th floor is filled in as an example). Click **Load rooms** to pick rooms from a list. If that doesn't work, use "Add a room by number".
   - **Rooms:** in order of preference. The first free one is booked.
   - **Days, start time, length:** for example Mon to Fri, 2:00 PM, 2 hours.
   - **When do rooms open:** leave 7 days ahead at 12:00 AM until the release finder tells you the real answer (Part D, step 5).
   - Leave **Practice mode** ticked for now.
4. Click **Save**. It shows the next scheduled run.

## Part D: Test it (in the script editor)

Choose each function in the drop-down and click **Run**. Results appear in the Execution log.

1. **testLogin**: should say "LOGGED IN". This proves your login works from Google's servers.
2. **testCalendarAndEmail**: adds a test event for tomorrow at noon (delete it) and emails you.
3. **testFindSlots**: lists free slots in your rooms. *If this fails, the free-slots request still needs one short DevTools recording to fix (see docs/progress.md).*
4. **testDryRunNow**: runs a full practice booking right now and emails you which room it would have booked.
5. **startReleaseFinder**: checks LibCal once an hour for 25 hours, then emails you when new slots appear. Update "When do rooms open" in the extension to match.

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
- **Moffitt's limit** is 2 hours per person per day. The script won't book past your "max hours per day".
