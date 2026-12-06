// Which version of the app code the lab tests, and pulling other versions from GitHub.
//
// repo/ is the code under test (the lab and the local app both run it). It is a git
// project; this file adds a remote called "github" and checks out branches from it.
// Only reads from GitHub (fetch / ls-remote): nothing is ever pushed.
// Sign-in for a private repository is done by Git Credential Manager (part of Git for
// Windows), which opens GitHub's own sign-in window the first time. Addresses with a
// password or token written in them are refused.

import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../../repo');
const STATE = path.resolve(HERE, '..', 'code-source.json'); // { url, home }
const REMOTE = 'github';
// Files a branch must have for the lab to run it (the local stand-in server and its loader).
const NEEDED = ['server/runtime/register.mjs', 'server/app.js', 'server/config.js', 'package-lock.json', 'base44/functions'];
const WIN = process.platform === 'win32';

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 1));
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

function run(cmd, args, { cwd = REPO, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, shell: WIN && /^(npm|npx)$/.test(cmd), env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (err) { err.out = String(stderr || stdout || err.message); return reject(err); }
      resolve(String(stdout));
    });
  });
}
const git = (args, opts) => run('git', args, opts);

/** A GitHub address the lab accepts: https://github.com/owner/name(.git) or git@github.com:owner/name.git (or a local folder, for testing). */
export function checkUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) throw fail('Paste the repository address, e.g. https://github.com/your-name/tricoast-app');
  if (/^https?:\/\/[^/]*@/i.test(url)) throw fail('Do not put a password or token in the address. Use the plain address; GitHub asks you to sign in when needed.');
  if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?\/?$/i.test(url)) return url.replace(/\/$/, '');
  if (/^git@github\.com:[\w.-]+\/[\w.-]+(\.git)?$/i.test(url)) return url;
  if (path.isAbsolute(url) && fs.existsSync(url)) return url; // a local copy (used to test the lab itself)
  throw fail('That is not a GitHub repository address. It should look like https://github.com/your-name/tricoast-app');
}
const checkBranch = (b) => {
  const s = String(b || '').trim();
  if (!s || s.length > 200 || !/^[\w./-]+$/.test(s) || s.includes('..') || s.startsWith('-') || s.startsWith('/') || s.endsWith('/') || s.endsWith('.lock')) throw fail('That is not a valid branch name.');
  return s;
};
const plainGitError = (err) => {
  const t = String(err?.out || err?.message || err);
  if (/Authentication failed|could not read Username|terminal prompts disabled|403|Repository not found/i.test(t)) return 'GitHub refused access. If the repository is private, sign in when GitHub’s sign-in window opens (it can be behind other windows), and check this GitHub account can see the repository. Also check the address.';
  if (/Could not resolve host|unable to access/i.test(t)) return 'Could not reach GitHub. Check the internet connection.';
  return t.split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400);
};

async function remoteUrl() { try { return (await git(['remote', 'get-url', REMOTE])).trim(); } catch { return null; } }

/** What is in repo/ now. */
export async function codeStatus() {
  const [head, branch, dirty, url] = await Promise.all([
    git(['log', '-1', '--format=%H%x00%h%x00%s%x00%cI']).catch(() => ''),
    git(['symbolic-ref', '--quiet', '--short', 'HEAD']).then((x) => x.trim()).catch(() => null),
    git(['status', '--porcelain', '--untracked-files=no']).then((x) => x.trim().split('\n').filter(Boolean).length).catch(() => 0),
    remoteUrl(),
  ]);
  const [sha, short, subject, date] = head.trim().split('\0');
  const st = readState();
  // A detached checkout pulled from GitHub: name it after the remote branch it came from.
  let pulled = null;
  if (!branch && sha) {
    const refs = (await git(['for-each-ref', '--points-at', sha, '--format=%(refname:short)', `refs/remotes/${REMOTE}/`]).catch(() => '')).split('\n').filter(Boolean);
    pulled = refs[0] ? refs[0].replace(`${REMOTE}/`, '') : st.pulled || null;
  }
  return { sha, short, subject, date, branch, pulled, label: branch || (pulled ? `${pulled} (${/github.com/i.test(url || st.url || "") ? "from GitHub" : "pulled"})` : `commit ${short}`), dirty, url: url || st.url || null, connected: Boolean(url), home: st.home || null };
}

/** Save the GitHub address (adds or updates the "github" remote of repo/). */
export async function setUrl(raw) {
  const url = checkUrl(raw);
  if (await remoteUrl()) await git(['remote', 'set-url', REMOTE, url]); else await git(['remote', 'add', REMOTE, url]);
  writeState({ ...readState(), url });
  return codeStatus();
}

/** Branches on GitHub, newest first by name list order of the server. */
export async function listBranches() {
  if (!(await remoteUrl())) throw fail('Connect a GitHub repository first.');
  let out;
  try { out = await git(['ls-remote', '--heads', REMOTE], { timeout: 180000 }); } catch (err) { throw fail(plainGitError(err), 502); }
  return out.split('\n').filter(Boolean).map((l) => { const [sha, ref] = l.split('\t'); return { name: ref.replace('refs/heads/', ''), short: sha.slice(0, 7) }; });
}

async function lockId() { return (await git(['rev-parse', 'HEAD:package-lock.json']).catch(() => '')).trim(); }

/**
 * Put a version of the code in repo/: a GitHub branch (`branch`) or the local working
 * branch the lab started from (`home: true`). Returns the steps taken.
 */
export async function switchCode({ branch, home = false, log = () => {}, beforeChange = async () => {} }) {
  const steps = []; const step = (s) => { steps.push(s); log(`[code] ${s}`); };
  const now = await codeStatus();
  if (now.dirty) throw fail(`repo/ has ${now.dirty} changed file(s) that are not saved in git. Switching would mix them into the other version, so it was stopped. Commit or undo them first.`, 409);
  const st = readState();
  const lockBefore = await lockId();
  if (home) {
    if (!st.home) throw fail('There is no earlier working branch to go back to.');
    await beforeChange();
    await git(['checkout', st.home]).catch((err) => { throw fail(plainGitError(err)); });
    step(`Back on your working branch ${st.home}`);
    writeState({ ...st, pulled: null });
  } else {
    const b = checkBranch(branch);
    if (!(await remoteUrl())) throw fail('Connect a GitHub repository first.');
    if (now.branch && !st.home) writeState({ ...st, home: now.branch }); // remember where we started
    step(`Downloading ${b} from GitHub`);
    try { await git(['fetch', '--no-tags', REMOTE, `+refs/heads/${b}:refs/remotes/${REMOTE}/${b}`], { timeout: 300000 }); } catch (err) { throw fail(plainGitError(err), 502); }
    // The lab can only run code that has the local server (repo/server) it starts from.
    const missing = [];
    for (const f of NEEDED) if (!(await git(['cat-file', '-e', `${REMOTE}/${b}:${f}`]).then(() => true).catch(() => false))) missing.push(f);
    if (missing.length) throw fail(`Branch ${b} cannot be tested here: it does not have ${missing.join(', ')} (the local server the Test Lab runs the app with). Nothing was changed.`, 422);
    await beforeChange();
    await git(['checkout', '--detach', `${REMOTE}/${b}`]).catch((err) => { throw fail(plainGitError(err)); });
    writeState({ ...readState(), pulled: b });
    const s = await codeStatus();
    step(`Now on ${b} at ${s.short}: ${s.subject}`);
  }
  // Libraries are (re)installed by the supervisor while the lab is stopped: the lab itself
  // keeps one of them (esbuild) open, so Windows would refuse to replace it now.
  const install = (await lockId()) !== lockBefore || !fs.existsSync(path.join(REPO, 'node_modules'));
  step(install ? 'The library list is different on this version: libraries will be installed (npm ci, a few minutes)' : 'Same libraries as before: nothing to install');
  return { steps, install, status: await codeStatus() };
}

// ------------------------------------------------------------------ handover to the supervisor
// The lab writes what is left to do, exits with RESTART_CODE, and tools/supervise.mjs does it.
export const RESTART_CODE = 75;
const PENDING = path.resolve(HERE, '..', '.code-switch.json');
const LAST = path.resolve(HERE, '..', '.code-switch-last.json');
export function queueAfterRestart(job) { fs.writeFileSync(PENDING, JSON.stringify({ ...job, at: new Date().toISOString() })); }
export function takePending() { try { const j = JSON.parse(fs.readFileSync(PENDING, 'utf8')); fs.rmSync(PENDING, { force: true }); return j; } catch { return null; } }
export function saveLast(r) { fs.writeFileSync(LAST, JSON.stringify({ ...r, at: new Date().toISOString() })); }
export function lastSwitch() { try { return JSON.parse(fs.readFileSync(LAST, 'utf8')); } catch { return null; } }
/** npm ci in repo/, output shown in the lab window. Only call while the lab and the app are stopped. */
export function installLibraries() {
  return new Promise((resolve) => {
    const p = spawn('npm', ['ci', '--no-audit', '--no-fund'], { cwd: REPO, stdio: 'inherit', shell: WIN });
    p.on('exit', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

// ------------------------------------------------------------------ stopping / starting the local app
async function listeners(ports) {
  const out = await run('netstat', ['-ano', '-p', 'TCP'], { cwd: HERE }).catch(() => '');
  const pids = new Set();
  for (const l of out.split('\n')) { const m = l.match(/127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)/); if (m && ports.includes(Number(m[1]))) pids.add(m[2]); }
  return [...pids];
}
/** The cmd window that runs `npm run dev:local` for a process, so closing it leaves no empty window behind. */
async function windowOf(pid) {
  const ps = `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; while ($p) { if ($p.Name -eq 'cmd.exe' -and $p.CommandLine -match 'dev:local') { $p.ProcessId; break }; $p=Get-CimInstance Win32_Process -Filter ("ProcessId=" + $p.ParentProcessId) }`;
  return (await run('powershell', ['-NoProfile', '-Command', ps], { cwd: HERE, timeout: 20000 }).catch(() => '')).trim() || null;
}
/** Stop the local app (ports 5173 + 8787), closing its window. */
export async function stopApp({ log = () => {} } = {}) {
  if (!WIN) return 0;
  const pids = await listeners([5173, 8787]);
  const kill = new Set();
  for (const p of pids) kill.add((await windowOf(p)) || p);
  for (const p of kill) await run('taskkill', ['/PID', String(p), '/T', '/F'], { cwd: HERE }).catch(() => {});
  if (kill.size) log(`[code] stopped the app (${kill.size} process tree(s))`);
  return kill.size;
}
/** Start the local app from repo/ in its own window (as START does). */
export function startApp({ log = () => {} } = {}) {
  if (!WIN) return false;
  spawn('cmd', ['/c', 'start', '"Tri Coast app - 5173"', '/d', `"${REPO}"`, 'cmd', '/k', 'npm run dev:local'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, cwd: REPO }).unref();
  log('[code] started the app');
  return true;
}
