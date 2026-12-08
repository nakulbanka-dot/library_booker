# How LibCal books a room (from the Step 1 recording)

Recorded 2026-11-30 at about 4:25 PM Pacific: one real booking of **Moffitt Library, Room 415**, 6:00 to 7:00 AM on Tuesday, December 1, 2026.

No secret values are in this file. Personal details and one-time codes are left out.

## The IDs LibCal uses

| Name in LibCal | Meaning | Moffitt Room 415 value |
| --- | --- | --- |
| `lid` | Location (the library) | `8868` (Moffitt Library) |
| `gid` | Group (the set of rooms on one booking page) | `16365` (4th floor Van Houten rooms, page `/reserve/moffitt-pcs`) |
| `eid` | The specific room | `62884` (Room 415) |
| `checksum` | A code LibCal attaches to each free slot so a booking can't be faked | Changes per slot; comes from the availability grid |
| `session` | A booking-cart number, created after you're logged in | Read from the booking page (`springyPage.sessionId`) |

Times are in Pacific time (`springSpace.timezone = 'America/Los_Angeles'`). Slots here are 1 hour long.

## The booking flow, in order

1. **Load the free slots (not captured yet).** The room page loads a grid of slots; each free slot has a `checksum`. The recording started after the page had loaded, so this request is missing. Step 3 needs one more short recording to capture it.

2. **Add a slot to the cart.**
   `POST https://berkeley.libcal.com/spaces/availability/booking/add`
   Form fields: `add[eid]`, `add[gid]`, `add[lid]`, `add[start]` (e.g. `2026-12-01 06:00`), `add[checksum]` (from step 1), plus `lid`, `gid`, `start`, `end` (the date range the grid is showing).
   Reply (JSON): the held booking with a new `checksum`, the allowed end times (`options`: 1 or 2 hours), and `limitIssues` (null when you're under the limit).

3. **Submit the times.**
   `POST https://berkeley.libcal.com/ajax/space/times`
   Form fields: `patron` and `patronHash` (empty), `returnUrl` (`/reserve/moffitt-pcs`), `bookings[0][id|eid|seat_id|gid|lid|start|end|checksum]` (from step 2's reply), `method` = `11`.
   Reply: `{"redirect": "/spaces/auth?returnUrl=..."}`.

4. **Open the booking page (this is where login matters).**
   `GET https://berkeley.libcal.com/spaces/auth?returnUrl=/reserve/moffitt-pcs`
   - **Logged out:** LibCal redirects to `libauth.com`, then CalNet, then Duo. That's the human step.
   - **Logged in:** LibCal returns the booking page. It shows your name and email (no fields to fill in) and holds the slot for about 5 minutes. The page contains the cart number as `springyPage.sessionId`.
   **Only with a slot in the cart.** With an empty cart this page answers `400 Invalid ID.` whether you're logged in or not (checked 2026-12-08), so it can't be used as a login check on its own. Version 0.5.2's login check puts one early-morning slot a week out in the cart (steps 2 and 3), opens this page, and looks for the redirect to `libauth.com`. It never sends step 5, and when logged in it empties the cart with `POST /ajax/space/session/end` (field `session`), which is what LibCal's own page sends when you leave it.

5. **Submit the booking.**
   `POST https://berkeley.libcal.com/ajax/equipment/checkout` (sent as `multipart/form-data`)
   Form fields: `returnUrl` (`/reserve/moffitt-pcs`), `logoutUrl` (`logout`), `session` (the number from step 4).
   Reply: an HTML snippet containing **"Booking Confirmed"** with the room, date, and time.

Every LibCal request also sent `X-Requested-With: XMLHttpRequest` and was made from the `https://berkeley.libcal.com/reserve/moffitt-pcs` page.

## Login chain (for reference only, never automated)

`berkeley.libcal.com/spaces/auth` → `libauth.com` (Springshare's login service) → `shib.berkeley.edu` (Berkeley single sign-on) → `auth.berkeley.edu` (CalNet password) → Duo → back through `shib.berkeley.edu` (a consent page) → `libauth.com` → `berkeley.libcal.com/spaces/auth?token=...` (logged in).

## After booking

- **Email:** from `alerts@mail.libcal.com`, subject `[Moffitt Library] Your booking has been submitted`. It says the booking is **confirmed**. There is **no confirmation link to click**. It includes a cancel link (`https://berkeley.libcal.com/equipment/cancel?id=...`) and a calendar file (`Booking_<number>.ics`). Gmail's "Yes / add to calendar" button comes from that file.
- So Step 6 doesn't need to click anything in Gmail. It creates the Calendar event itself and saves the cancel link in the event.

## Moffitt 4th floor rules (from the booking page)

- 2 hours per person per day may be reserved online or in advance.
- Claim the room within the first 15 minutes of the hour, or it's released for the whole booking.
- Pick up keys at the Moffitt 4th Floor Service Desk. Keys are due at :50 of the last hour.
- Users must sign the current academic year's Study Room Agreement Form before checking out a key.
- CAPTCHA: none anywhere in the flow.

## Still unknown

| What | How we'll find out |
| --- | --- |
| Exact time of day the 7-day pages release | A watcher polled every 5 minutes on 2026-12-01; see "Release times" below |
| Which cookie means "logged in" | Not needed: the extension sends all LibCal and libauth cookies and the script tests them |

## Verified on 2026-12-01 (read directly from berkeley.libcal.com)

### The free-slots (grid) request

`POST https://berkeley.libcal.com/spaces/availability/grid`, form fields `lid`, `gid`, `eid=-1`, `seat=0`, `seatId=0`, `zone=0`, `start` and `end` (dates `YYYY-MM-DD`; end is exclusive), `pageIndex=0`, `pageSize=18`. No login needed.
Reply: `{"slots": [{"start": "2026-12-09 14:00:00", "end": "...", "itemId": 62886, "checksum": "...", "className": "s-lc-eq-checkout"}], "bookings": [], "isPreCreatedBooking": false, "windowEnd": false}`.
A slot with **no `className` is free** (that's the rule LibCal's own page uses). `windowEnd: true` means the dates asked for are past the bookable window.

### Every Moffitt study room (location `lid` 8868)

| Page | Group `gid` | Rooms (`eid`) | Capacity | When it opens (page text) |
| --- | --- | --- | --- | --- |
| `/reserve/moffitt-5` | 16366 | Hemlock 62886, Ironwood 62887, Juniper 62888, Laurel 62889, Mesquite 62890, Palm 62891, Redwood 62892, Tamarack 62893 | 4 | "7 days in advance" |
| `/reserve/moffitt-4` | 16363 | Egret 62878, Goldeneye 62879, Quail 62880, Tern 62881, Warbler 62882 | 4 | "today only (availability opens at midnight)" |
| `/reserve/moffitt-pcs` | 16365 | Room 415 62884, Room 417 62885 | 8 | "7 days in advance" |

The room list is in each page's HTML as `resources.push({ eid, gid, lid, title, capacity, ... })`; `/spaces?lid=8868` lists all three groups at once.

### Release times

- At 3:28 PM on Tue Dec 1, the 5th floor and Van Houten grids showed slots **through Wed Dec 9** (8 days ahead) and `windowEnd: true` for Dec 10. So "7 days in advance" behaves like 8 calendar days, released once a day at a time not yet pinned down. Settings default to **8 days ahead at 12:00 AM** until the watcher confirms it.
- A watcher checked Dec 10 every 5 minutes from 3:29 PM to 5:29 PM on Dec 1: still closed the whole time.
- **Confirmed at 12:01 AM on Wed Dec 2:** Dec 10 had opened on the 5th floor and Van Houten. So the 7-day pages release **8 days ahead at 12:00 AM** (midnight), which is the settings default.
- Competition: within that first minute, every Van Houten slot on Dec 10 was already taken. The 5th floor's Dec 10 was still 100% free.
- The 4th floor 4-person rooms open **at midnight on the same day**.
- Dead week (RRR week) is Dec 7 to 11, 2026 ([registrar calendar](https://registrar.berkeley.edu/wp-content/uploads/UCB_AcademicCalendar_2026-27_a11y.pdf)). Van Houten was 100% booked Dec 6 to 9; the 5th floor still had many free hours (52 on Dec 7, 117 on Dec 8, 143 on Dec 9).
