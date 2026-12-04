# Booking a room with a friend

Berkeley lets each person book a Moffitt study room for 2 hours a day. So two friends take turns in the **same room**:
one person books the first 2 hours from their own account, and the other books the next 2 hours from theirs.

Example, start time 5 PM: **5 to 7 PM** is person 1's booking, **7 to 9 PM** is person 2's. Same room, 4 hours in total.

Everyone needs their own copy of Library Booker (their own script and extension), because each booking is made from that person's own LibCal account.

## How you end up in the same room

- At midnight, both of your scripts search at the same moment and see the same list of rooms. Each one picks the **first room where everyone's turns are free**, so they both pick the same room without talking to each other.
- If a friend's booking is already on your calendar (each booking sends a calendar invite to the others), your script joins **their** room.
- If no room has everyone's turns free, it tries your backup start times. If none of them works either, you still get a room for your own turn, but it may be a different room. The result email says so.

---

## Person 1 (makes the group)

1. Open Library Booker **Settings**.
2. Under **2. When to book**, tick **Book with friends**.
3. **Step 1:** type your first name and Berkeley email, then your friend's.
4. **Step 2:** pick when the first turn starts. Add a backup start time if you like (for example 4 PM if 5 PM doesn't fit).
   - Moffitt closes earlier on Fridays (the last slot starts at 8 PM). For a Friday, start no later than **5 PM** (5 to 7 PM, then 7 to 9 PM).
5. Pick the days (or **Only on certain dates**).
6. Make sure **Practice mode** (section 3) is unticked if you want real bookings. Click **Save**.
7. Click **Save and copy invite for friends** (it saves first), then paste it into a text to your friend.

## Person 2 (joins)

1. Set up your own copy first: [SETUP.md](SETUP.md) **Part A** (the script) and **Part B** (the extension). Use the same `Code.gs` and extension folder your friend sent.
2. Log into **https://berkeley.libcal.com** with CalNet and Duo (Part C, steps 1 and 2). The Library Booker icon should say **LibCal login: Working**.
3. Open Library Booker **Settings**. Under **Join a friend's group**, paste your friend's **whole message** and click **Join**.
   It says something like "Joined Nakul's group as Catherine (5 PM-7 PM Nakul, 7 PM-9 PM you)."
4. Untick **Practice mode** (section 3) so it books for real.
5. Click **Save**. It should say **"Saved. LIVE: rooms will really be booked. Next search: ... 11:56 PM ..."**.

## Check that it's set up on both computers

- Both settings pages show the same heading, for example **"With Catherine: 5 PM-7 PM you, 7 PM-9 PM Catherine"** on one and **"With Nakul: 5 PM-7 PM Nakul, 7 PM-9 PM you"** on the other.
- Both popups say **LibCal login: Working** and **Mode: Live**, and list the same date under **Coming up**.
- After midnight, each of you gets a "Booked" email, and the calendar shows **both** turns in the same room ("Study room: Egret (Nakul's turn)" and "Study room: Egret (Catherine's turn)").

## Rules that keep it working

- **Keep the names exactly as they are in the invite** on both computers. That's how each script recognises the other's booking on the calendar.
- If person 1 changes the time, they click **Save and copy invite for friends** again and resend it. Person 2 pastes it and clicks **Join** again; it replaces the old plan. Then **Save**.
- Each person still picks up the key for their own turn at the Moffitt 4th floor desk, within 15 minutes of their turn starting.
