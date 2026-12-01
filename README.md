# library_booker

Books UC Berkeley library study rooms for you, automatically, every night.

**How it works, in one line:** a script in your own Google account books your room the second it opens, confirms it, adds it to your Google Calendar, and emails you. A small Chrome extension keeps the script logged in. You only log into LibCal when it emails to ask.

- Full plan and how everything fits together: [docs/plan.md](docs/plan.md)
- Build progress, step by step: [docs/progress.md](docs/progress.md)
- **Setup guide: [SETUP.md](SETUP.md)** (about 10 minutes)

No AI, API keys, or paid services are used when it runs.

> Status: first full version built (0.1.0), being tested. Practice mode is on by default.

## What's in the repo

| Folder | What it is |
| --- | --- |
| `apps-script/Code.gs` | The engine. Paste into Google Apps Script. |
| `extension/` | The Chrome extension. Load it with "Load unpacked". |
| `tests/` | Practice tests: `node tests/engine.test.js` |
| `docs/` | The plan, how LibCal works, and build progress |
