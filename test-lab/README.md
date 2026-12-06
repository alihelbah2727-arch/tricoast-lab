# Tri Coast Test Lab

A local test bench that runs the app's **real** backend functions against the
**local test database** (`tricoast_dev` on 127.0.0.1). It never touches the live
Base44 app or any customer. Every outside call (Outlook, Resend email, Vapi, …)
is blocked and logged in `dev_outbox`. Nothing in `../repo` is changed; the lab
only imports `repo/server`.

## Start

1. `..\tools\start-postgres.cmd`
2. Optional, to see results in the app: in `..\repo`, `npm run dev:local` (http://127.0.0.1:5173)
3. Here: `npm start`, then open http://127.0.0.1:5190

## Test 1: Home Depot lead email

Fills a fake Home Depot lead email, drops it into a fake Outlook inbox and runs
`parseOutlookLeadEmail` exactly as the 5-minute inbox poll would.

AI that reads the email:
- **Scripted**: no AI; answers from the form, with options to simulate AI mistakes.
- **Claude Sonnet**: the app's exact instructions go to Claude Sonnet through Claude Code
  (`claude.exe` from the VS Code extension, or `CLAUDE_EXE`) on the Claude subscription.
  No API key and no extra bill; it counts toward the plan's usage limits. Runs with no tools,
  no MCP servers and no settings. Claude Code also uses Haiku for small background chores;
  the lab reports the Sonnet model that did the reading.

The email layout is a best guess until a real, anonymized sample is supplied.

## Issue hunt (lead email step)

The "Run issue hunt" button (or `POST /api/hunt`) runs scenarios H01–H46 (H24–H34 in `lab/hunt-more.mjs`, H35–H46 in `lab/hunt-more2.mjs`) with the
scripted AI, plus H21–H22 with Claude Sonnet when ticked. Each scenario starts from
an empty test database. The report is saved in `reports/` (HTML + JSON) and is
written for the dev team.

The lab makes the local platform act like live Base44 in two proven ways:
automations run as a service account (so `generateLeadNumber` works, as it does
live), and records they create get `created_by = service+…`.

## All stages (2026-11-28)

Every app stage now has its own tab, with 12 tests each (96 in total, on top of Leads' 46):
Site visit & Quote (Q), Sold & Contract (C), Payments (P), Scheduling (S), Materials & Purchasing (M),
Installation & Jobs (J), Commission & Finance (F) and Warranty & Support (W).

- Each stage is one file in `lab/stages/<key>.mjs`. The shared helpers are in `lab/kit.mjs`, and its header documents the format.
- Each test starts from an empty test database with the standard setup. It runs the app's real backend functions and shows:
  - what we did, what should happen and what happened;
  - **what the code does**, in plain words plus the actual lines;
  - the records it left behind;
  - the emails the app tried to send (all blocked).
- Base44 automations don't run by themselves locally. Each test fires the automation the way its configuration describes, and its steps say so.
- The local platform does **not** enforce the entities' data-access rules. Tests about who may read or save a record check the rule written in the repo; confirm those on live.
- "Run all and write report" on each stage saves an HTML report in `reports/<stage>-tests-<time>.html`.
- To run a stage from the command line on its own database (it is created if missing):
  `LAB_DB=tricoast_lab_<key> node --import ../repo/server/runtime/register.mjs tools/run-stage.mjs <key> [ids]`

## Ask AI about a test

Each test has an **Ask AI about this test** box at the bottom. It answers your questions in plain English, using Claude Sonnet through Claude Code on your subscription (no API key and no separate bill; it counts toward your plan's usage).

- **What Claude sees:** only that test. That means what the test checks, its impact and steps to reproduce, your last result, the bug-register entries it is linked to, and the backend code it points at (read-only).
- **What Claude can't do:** it has no tools, so it can't open other files, run anything or reach the internet.
- **Privacy:** the test data is invented, and any real-looking email address is replaced before anything is sent.
- **Saved conversations:** each test's conversation is saved in your browser only. Use **Clear** to remove it.

## Fix with AI (proposal only)

Each test result has a **🛠 Fix with AI** panel. Pressing **Propose a fix** has Claude Opus 5.5 read the test, its result, the linked bug-register entries and the backend code it points at. Opus then writes:
- the fix in plain words;
- any decision the owner must make first;
- the risks;
- what the test should show after the fix;
- the exact code change (a diff) for the developers.

Each code change is checked with `git apply --check`, which only reads the repo, to show whether it would apply cleanly to today's code. **Nothing is applied:** the app's code is never changed by the lab. Use **Copy the code change** to hand it over, then run the test again after the developers' fix.

The Ask AI chat also uses Claude Opus 5.5.
