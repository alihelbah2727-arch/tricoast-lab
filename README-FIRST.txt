TRI COAST OS + TEST LAB - HOW TO RUN IT
=======================================

What this is
  repo\      The Tri Coast OS app's code (same as GitHub tritech647/Tricoast-Os), runnable on this PC.
  test-lab\  The Test Lab: runs the app's real code against fake data and shows every problem found.
  tools\     A portable database (PostgreSQL 17) with its data, plus start/stop scripts.
  main\      Review reports and the project brief.
  Everything runs on this PC only. Nothing here touches the live system (tricoast-os.base44.app).

Needs
  Windows 10 or 11, 64-bit. About 4 GB of free disk space. Internet for the first setup.

1. Unzip
  Right-click the zip > Extract All, and extract to a SHORT folder, for example C:\tricoast
  (some file paths are long; a deep folder like Downloads\something\something can fail).
  Extracting takes a few minutes.

2. First time: double-click SETUP.cmd
  It checks and, if missing, installs (with Windows' own installer, winget):
    - Node.js (version 24 or newer)
    - the Microsoft Visual C++ runtime (needed by the database)
    - the app's libraries (node_modules, about 600 MB, downloaded with "npm ci")
  The first run needs internet and takes a few minutes.
  Then it starts everything and opens the Test Lab in your browser.
  To only see what it would do:  SETUP.cmd /check

3. Every other time: double-click START.cmd
  Three things start: the database (a small minimised window - leave it open),
  the app window and the Test Lab window. Close those windows, or double-click STOP.cmd, to stop.

Addresses
  Test Lab:  http://127.0.0.1:5190
  App:       http://127.0.0.1:5173

Logging in to the app (local copy only)
  Password for every account: test
  Email: any account in the local database, for example admin1@example.test (admin)
  The local login is a simple developer login, not the live system's.

AI buttons in the Test Lab (optional)
  "Ask AI", "Fix with AI" and the real-AI tests use Claude Code with YOUR own Claude account:
  install VS Code, add the "Claude Code" extension, sign in, then restart the Test Lab.
  Everything else works without it.

If something goes wrong
  - Database will not start: see tools\postgres.log.
  - "port already in use": another program (often another PostgreSQL) uses 5432, 5173, 8787 or 5190. Close it.
  - Login says "Invalid email or password" for a correct email: the database window was closed.
    Run STOP.cmd, then START.cmd.
