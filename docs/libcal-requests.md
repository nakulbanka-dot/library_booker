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
   This makes a reliable **"am I logged in?" check**: request this page without following redirects. A redirect to `libauth.com` means logged out.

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
| The free-slots (grid) request | One short recording of just loading the room page (Step 3) |
| When new slots open (release time) | Once the script can read the grid (Step 3), it checks once an hour for a day and logs exactly when new slots appear |
| Which cookie means "logged in" | Step 2: compare cookies in Chrome's Application tab |
