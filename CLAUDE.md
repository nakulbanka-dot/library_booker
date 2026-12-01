# CLAUDE.md

Instructions for Claude Code sessions working on this repo. Nothing at runtime reads this file; the product works without it.

## What this project is
An auto-booker for UC Berkeley library study rooms on LibCal (berkeley.libcal.com).
Full plan: `docs/plan.md`. Read it before starting work.

- `apps-script/Code.gs`: the engine. Runs in each user's own Google account (Apps Script). Books rooms, confirms via Gmail, adds Calendar events, emails results.
- `extension/`: Chrome extension (Manifest V3). Settings screen, and sends the user's LibCal cookie to their Apps Script after they log in.

## How to work with the user
- Follow the build order in `docs/plan.md` Part 1. One step at a time. After each step, stop and wait for the user to test.
- The user has very little coding experience. For anything they must do, give numbered, click-by-click steps.
- Walk through what each new piece of code does in plain language.
- Work on the `build` branch. Commit and push after each step. One PR at the end of the day.

## Code rules
- Apps Script code lives in `apps-script/Code.gs` as ONE file the user pastes in whole. Keep a version number at the top and bump it on every change.
- Extension code lives in `extension/`.
- Comment convention: every block of code starts with a note line marked `#` so a reader can find what it does at a glance. In JavaScript that is `// # Note text`. Notes explain *why*, in plain words.
- No AI, API keys, or paid services at runtime. Plain JavaScript only.

## Safety rules
- Never ask the user to paste cookies, passwords, or tokens into chat. Secrets live only in Apps Script's Script Properties or in extension storage.
- Never log or commit secret values. Never commit HAR files.
- DevTools recordings: the user must log in FIRST, then start recording. Chrome's "sanitized" HAR keeps form fields, so a recording of the CalNet login contains the password. Check every HAR for login form fields before using it, and delete it from the session when done.
- Never automate Duo, CalNet login, or CAPTCHAs. Logging in stays a human step.
- Dry run stays ON until the user says "go live".
- Retries at release: at most 10 tries in about 5 seconds. No constant polling. Session checks at most twice a day.

## Docs
After each step, update `docs/` with what was built and how to test it (`docs/progress.md`).
