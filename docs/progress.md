# Build progress

One entry per step from `docs/plan.md`. Each says what was built and how to check it works.

| Step | What | Status |
| --- | --- | --- |
| Kickoff | Rules file (CLAUDE.md), README, .gitignore | Done |
| 1 | Record a real booking, map LibCal's requests | Done (grid request still to capture) |
| 2 | Apps Script setup, "am I logged in?" | Not started |
| 3 | Find free rooms (read only) | Not started |
| 4 | Book a room (dry run, then real) | Not started |
| 5 | Run at the exact release time | Not started |
| 6 | Confirm, Calendar event, result email | Not started |
| 7 | Watch for an expired login | Not started |
| 8 | Chrome extension | Not started |
| 9 | Package for other laptops | Not started |

## Kickoff

- `CLAUDE.md`: rules for Claude Code sessions (safety rules, the `// #` note convention). Not needed to run anything.
- `README.md`: what the project is.
- `.gitignore`: keeps HAR recordings, secrets, and built zips out of git.

## Step 1: Record a real booking

- `docs/libcal-requests.md`: the 5 requests LibCal uses to book a room, the room IDs for Moffitt Room 415, and the Moffitt rules.
- Findings: no CAPTCHA; the booking form has no fields to fill in; the confirmation email needs **no link click**; a simple "am I logged in?" check exists (`/spaces/auth` redirects to `libauth.com` when logged out).
- Lesson: Chrome's "sanitized" HAR export removes cookies but **not form fields**, so a recording that includes the CalNet login also contains your password. Always log in first, then start recording.
