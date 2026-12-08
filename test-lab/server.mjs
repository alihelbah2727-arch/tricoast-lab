// Tri Coast OS test lab: http://127.0.0.1:5190
//
// Runs the app's real backend functions against the LOCAL test database only.
// Listens on this PC only. Nothing reaches the live Base44 app, Outlook,
// Resend, Vapi or any customer: every outside call is blocked and logged in
// dev_outbox. The only outside call it can make is to Claude, through Claude
// Code on the user's subscription, and only when "Claude Sonnet" is chosen.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPlatform } from './lab/platform.mjs';
import { createActions } from './lab/actions.mjs';
import { DEFAULT_LEAD, SCENARIOS } from './lab/emails.mjs';
import { SCRIPTED_BEHAVIOURS, SONNET_MODEL, sonnetAvailable } from './lab/ai.mjs';
import { runHunt, LEAD_CATALOG } from './lab/hunt.mjs';
import { writeReport } from './lab/report.mjs';
import { loadStages, runStage, catalogOf } from './lab/kit.mjs';
import { writeStageReport } from './lab/stage-report.mjs';
import { askAboutTest, askAboutTerm, askAboutJob } from './lab/ask.mjs';
import { proposeFix } from './lab/fix.mjs';
import { accountStatus, saveApiKey, removeApiKey, openSignIn, openInstall } from './lab/ai-account.mjs';
import { sonnetAnswer } from './lab/ai.mjs';
import { attachFlow, storyIds } from './lab/flows/index.mjs';
import { snapper, SNAP_DIR } from './lab/snapshots.mjs';
import { codeStatus, setUrl, listBranches, switchCode, stopApp, startApp, queueAfterRestart, lastSwitch, RESTART_CODE } from './lab/code-source.mjs';
import { startTestAll, testJob, listRuns, getRun, compareRuns } from './lab/releases.mjs';
import { scanCode, saveScan, listScans, getScan, compareScans } from './lab/perf-scan.mjs';
import { fixList, proofJob, lastProof, startProof } from './lab/fix-proof.mjs';
import { repairPlan, repairCounts, planCsv } from './lab/repair-plan.mjs';
import { issueCards } from './lab/issues.mjs';
import { liveAnswer } from './lab/live-links.mjs';
import { notesSummary, getThread, jobThreads, addEntry, deleteEntry } from './lab/notes.mjs';
import { liveStatus, startConnectionTest, startChecks, lastChecks, stopLive, startFlow, savedFlow, startInventory, lastInventory } from './lab/live-monitor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPORTS = path.join(here, 'reports');
const PORT = Number(process.env.LAB_PORT || 5190);
const HOST = '127.0.0.1';

const platform = await startPlatform({ log: (l) => { if (!/^\[http\]/.test(l)) console.log(l); } });
const A = createActions(platform);

let busy = false;
const LOCAL_APP = 'http://127.0.0.1:5173', LOCAL_APP_LOGIN = 'admin1@example.test';
async function exclusive(fn) {
  if (busy) throw Object.assign(new Error('Another run is in progress. Wait for it to finish.'), { status: 409 });
  busy = true;
  try { return await fn(); } finally { busy = false; }
}

// One email through the inbox, as the form sends it.
async function sendLeadEmail({ fields = {}, ai = {} }) {
  const m = await A.mark();
  const { id, message } = A.deliver(fields, ai);
  const started = Date.now();
  const call = await A.parseEmail(id);
  const d = await A.since(m);
  return {
    verdict: A.verdictOf(call),
    ms: Date.now() - started,
    email: { subject: message.subject, from: message.from.emailAddress, html: message.body.content },
    ai: d.ai,
    function_status: call.status,
    function_response: call.json,
    new_leads: d.created.Lead || [],
    would_have_sent: d.outbox.map((o) => ({ kind: o.kind, name: o.name, payload: o.payload })),
  };
}

async function hunt({ withSonnet = false }) {
  const startedAt = new Date();
  const results = await runHunt(A, platform, { withSonnet: Boolean(withSonnet) && sonnetAvailable(), log: (l) => console.log(l) });
  record('hunt', results);
  const finishedAt = new Date();
  const { file } = writeReport(results, { dir: REPORTS, withSonnet, startedAt, finishedAt });
  return { results, report: `/reports/${file}` };
}

// Latest result of every test, kept on disk so the page shows real numbers
// even for tests not run in this browser. Keys match the page: lead-email tests
// use their plain id (H01), stage tests "stage:id" (leads:L01, quotes:Q01).
const LATEST = path.join(here, 'results', 'latest.json');
let latest = {};
try { latest = JSON.parse(fs.readFileSync(LATEST, 'utf8')); } catch { /* none yet */ }
// Results saved on 2026-12-05 put the code version in r.code, which is the code-snippet field:
// move it to r.codeVersion.
for (const r of Object.values(latest)) if (r?.code && r.code.sha && r.code.label && !r.code.says && !r.code.excerpts) { r.codeVersion ||= r.code; delete r.code; }
// The app code this lab process runs (fixed until the lab restarts; switching code restarts it).
let CODE = null;
try { CODE = await codeStatus(); } catch { /* repo/ is not a git project */ }
const codeTag = () => (CODE ? { label: CODE.label, short: CODE.short, sha: CODE.sha } : null);
function record(stageKey, results) {
  const at = new Date().toISOString();
  for (const r of results) {
    if (!r?.id) continue;
    r.at ||= at;
    r.codeVersion = codeTag(); // which version of the app code this result came from (r.code is the code snippet)
    latest[stageKey === 'hunt' ? r.id : `${stageKey}:${r.id}`] = r;
  }
  fs.mkdirSync(path.dirname(LATEST), { recursive: true });
  fs.writeFileSync(LATEST, JSON.stringify(latest));
}

// The owner's decision and comments on each test (same keys as latest.json).
// { [key]: { decision, decided_at, comments: [{ at, text }] } }
const NOTES = path.join(here, 'results', 'notes.json');
const DECISIONS = ['', 'fix', 'ask', 'invalid', 'ok', 'later'];
let notes = {};
try { notes = JSON.parse(fs.readFileSync(NOTES, 'utf8')); } catch { /* none yet */ }
function saveNote(b) {
  const key = String(b.key || '');
  // Tests: H.. or stage:ID. Terms: term:<stage>:<slug> (comments only, no decision).
  if (!/^(H\d{2,3}|[a-z]+:[A-Z]{1,3}\d{2,3}|term:[a-z]+:[a-z0-9-]{1,80})$/.test(key)) throw Object.assign(new Error('Unknown test.'), { status: 400 });
  const n = notes[key] || { decision: '', comments: [] };
  const at = new Date().toISOString();
  if (b.decision !== undefined) {
    if (!DECISIONS.includes(b.decision)) throw Object.assign(new Error('Unknown decision.'), { status: 400 });
    n.decision = b.decision; n.decided_at = at;
  }
  const text = String(b.text || '').trim().slice(0, 5000);
  if (text) n.comments.push({ at, text });
  if (b.removeAt) n.comments = n.comments.filter((c) => c.at !== b.removeAt);
  if (!n.decision && !n.comments.length) delete notes[key]; else notes[key] = n;
  fs.mkdirSync(path.dirname(NOTES), { recursive: true });
  fs.writeFileSync(NOTES, JSON.stringify(notes, null, 1));
  return notes[key] || { decision: '', comments: [] };
}

// Terms per stage: lab/glossary/<stage>.json { stage, terms: [...] } (re-read every time).
function readGlossary() {
  const dir = path.join(here, 'lab', 'glossary'), all = {};
  try { for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) { try { const g = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); all[g.stage || f.slice(0, -5)] = { terms: g.terms || [] }; } catch { /* half-written file */ } } } catch { /* none yet */ }
  return all;
}

// Stage files are re-read when they change, so new test cases appear without a restart.
const stagesNow = () => loadStages((l) => console.log(l));

// ---- "Run this test", followed live.
// repro = the run in progress (or the last one). The page polls it (GET /api/reproduce/progress)
// and shows each step and each picture of the local app as they happen.
let repro = null;
const reproSay = (text, extra = {}) => { if (repro && repro.events.length < 400) repro.events.push({ at: new Date().toISOString(), text: String(text ?? '').slice(0, 300), ...extra }); };

// One issue, left in the test database so it can be seen in the app.
// With pictures on (the default), the app pages of the records the test works on are
// photographed right before its first step ("before"), after every call the test makes
// into the app (the screens that changed), and when it is done ("after"); see lab/snapshots.mjs.
async function reproduce(b) {
  repro = { id: b.id, stage: b.stage || 'leads', startedAt: new Date().toISOString(), running: true, events: [] };
  try { return await reproduceRun(b); }
  catch (err) { reproSay('The test could not run: ' + String(err?.message || err).slice(0, 200), { failed: true }); throw err; }
  finally { platform.setCallHook(null); repro.running = false; repro.finishedAt = new Date().toISOString(); }
}
async function reproduceRun({ id, stage, pictures = true }) {
  const entry = stage && stage !== 'leads' ? null : LEAD_CATALOG.find((x) => x.id === id);
  const withPictures = async (key, appPath, run) => {
    const s = pictures ? snapper(key, appPath, platform.pool, { onShot: (e) => reproSay(e.caption || e.label, { shot: e.error ? null : e.file, path: e.path, title: e.title, label: e.label, ...(e.same ? { same: true } : {}), ...(e.error ? { error: e.error } : {}) }) }) : null;
    reproSay('The test database is emptied and set up again: stores, sales reps and lead types (fake data only).');
    if (s) await s.start();
    // After every call the test makes into the app: say what ran, then photograph what it changed.
    platform.setCallHook(async (c) => {
      const who = await platform.whoIs(c.authorization).catch(() => '');
      const how = c.status < 300 ? 'it answered OK' : c.status < 500 ? `it refused (HTTP ${c.status})` : `it failed (HTTP ${c.status})`;
      const text = `The app ran “${c.name}” ${who}: ${how}.`;
      reproSay(text, { call: c.name, status: c.status });
      if (s) await s.step(text);
    });
    const result = await run(s ? s.snap : null);
    platform.setCallHook(null);
    if (s) {
      await s.idle();
      if (result && result.result !== 'Test error') await s.snap('after');
      if (result) result.snapshots = s.result();
    }
    if (result) { reproSay(`Finished: ${result.result}.`, { done: true, result: result.result, headline: String(result.flow?.headline || result.title || '').slice(0, 280) }); result.runLog = repro.events.slice(); }
    return result;
  };
  if (!entry) {
    for (const st of (await stagesNow()).filter((x) => !stage || x.key === stage)) {
      const c = st.cases.find((x) => x.id === id);
      if (!c) continue;
      if (c.sonnet && !sonnetAvailable()) throw Object.assign(new Error('Claude Code was not found, so the real-AI issues cannot run. Set it up in 🤖 AI account.'), { status: 400 });
      const result = await withPictures(`${st.key}:${id}`, c.appPath || st.appPath || '/', async (snap) =>
        (await runStage(st, A, platform, { ids: [id], withSonnet: Boolean(c.sonnet), resetAfter: false, snap, say: reproSay, log: (l) => console.log(l) }))[0]);
      record(st.key, [result]);
      return { result };
    }
  }
  if (!entry) throw Object.assign(new Error(`Unknown issue ${id}`), { status: 400 });
  if (entry.sonnet && !sonnetAvailable()) throw Object.assign(new Error('Claude Code was not found, so the real-AI issues cannot run. Set it up in 🤖 AI account.'), { status: 400 });
  const result = await withPictures(id, entry.appPath || '/leads', async (snap) =>
    (await runHunt(A, platform, { ids: [id], withSonnet: Boolean(entry.sonnet), resetAfter: false, snap, log: (l) => console.log(l) }))[0]);
  record('hunt', [result]);
  return { result };
}

// ------------------------------------------------------------------ http
const send = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const readJson = (req) => new Promise((resolve, reject) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 2e7) req.destroy(); });
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}`);
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(path.join(here, 'public', 'index.html')));
    }
    if (req.method === 'GET' && url.pathname.startsWith('/reports/')) {
      const name = path.basename(decodeURIComponent(url.pathname));
      const file = path.join(REPORTS, name);
      if (!/^[\w.-]+\.html$/.test(name) || !fs.existsSync(file)) return send(res, 404, { error: 'report not found' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(file));
    }
    if (req.method === 'GET' && url.pathname === '/open-app') {
      // Only ever the local copy on fake data (127.0.0.1:5173), as the fake admin the pictures use.
      const p = String(url.searchParams.get('path') || '/');
      const safe = /^\/(?!\/)[\w\-./?=&%]*$/.test(p) && !/[?&](access_token|from_url|app_id|app_base_url)=/i.test(p) ? p : '/';
      let token = null;
      try { token = await platform.localLoginToken(LOCAL_APP_LOGIN); } catch { /* open without signing in */ }
      const to = new URL(LOCAL_APP + safe);
      if (token) to.searchParams.set('access_token', token);
      res.writeHead(302, { Location: to.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname.startsWith('/snapshots/')) {
      // results/snapshots/<test key>/<label>.png (pictures of the local app, fake data only)
      const m = url.pathname.match(/^\/snapshots\/([\w-]{1,60})\/([\w-]{1,40}\.png)$/);
      const file = m && path.join(SNAP_DIR, m[1], m[2]);
      if (!file || !fs.existsSync(file)) return send(res, 404, { error: 'picture not found' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(file));
    }
    if (req.method === 'GET' && url.pathname === '/api/latest') return send(res, 200, latest);
    // 📦 Releases: full runs per code version, and comparisons between two of them.
    if (req.method === 'GET' && url.pathname === '/api/runs') return send(res, 200, { runs: listRuns(), job: testJob(), current: codeTag() });
    if (req.method === 'GET' && url.pathname === '/api/runs/compare') {
      const a = getRun(url.searchParams.get('a')), bb = getRun(url.searchParams.get('b'));
      if (!a || !bb) return send(res, 404, { error: 'Run not found.' });
      const { results: _ra, ...sa } = a, { results: _rb, ...sb } = bb;
      return send(res, 200, { a: sa, b: sb, groups: compareRuns(a, bb) });
    }
    if (req.method === 'GET' && url.pathname === '/api/notes') return send(res, 200, notes);
    if (req.method === 'GET' && url.pathname === '/api/glossary') return send(res, 200, readGlossary());
    // ---- Connection check for the header button: database (a real read), AI account, the app.
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`no answer within ${ms / 1000}s`)), ms))]);
      const out = { lab: { ok: true }, checked_at: new Date().toISOString() };
      const t0 = Date.now();
      try { const leads = await within(A.leads(), 4000); out.db = { ok: true, ms: Date.now() - t0, leads: Array.isArray(leads) ? leads.length : null }; }
      catch (e) { out.db = { ok: false, error: String(e.message || e).replace(/postgres(ql)?:\/\/\S+/gi, '[database address]') }; }
      const a = accountStatus();
      out.ai = { ok: a.mode !== 'none', mode: a.mode, claude_found: a.claude.found, signed_in: a.subscription.signedIn, key_saved: a.apiKey.saved };
      try { const r = await fetch('http://127.0.0.1:5173/', { signal: AbortSignal.timeout(1500) }); out.app = { ok: r.ok }; } catch { out.app = { ok: false }; }
      out.code = CODE ? { label: CODE.label, short: CODE.short, subject: CODE.subject, connected: CODE.connected } : null;
      return send(res, 200, out);
    }
    // ---- 📝 Comments and saved AI conversations per issue (this PC only: results/live/notes.json)
    if (url.pathname.startsWith('/api/issue-notes')) {
      try {
        if (req.method === 'GET' && url.pathname === '/api/issue-notes') {
          const key = url.searchParams.get('key'), job = url.searchParams.get('job');
          if (key) return send(res, 200, { thread: getThread(key) });
          if (job) return send(res, 200, { threads: jobThreads(job, String(url.searchParams.get('ids') || '').split(',').slice(0, 400)) });
          return send(res, 200, { summary: notesSummary() });
        }
        const origin = req.headers.origin;
        if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) return send(res, 403, { error: 'Not allowed.' });
        const nb = await readJson(req);
        if (url.pathname === '/api/issue-notes/add') return send(res, 200, { thread: addEntry(nb.key, nb.meta, nb.entry) });
        if (url.pathname === '/api/issue-notes/delete') return send(res, 200, { thread: deleteEntry(nb.key, String(nb.id || '')) });
        return send(res, 404, { error: 'Unknown.' });
      } catch (e) { return send(res, e.status || 500, { error: e.message }); }
    }
    // ---- ⚡ Performance: how the app code reads data, measured against live data sizes (code on this PC only)
    // ---- 🗂 Issue cards (live check + lab tests + fix + proof + unit tests + repair, per issue; nothing contacts live)
    if (req.method === 'GET' && url.pathname === '/api/issues') return send(res, 200, await issueCards());
    // ---- 🧷 "Undo the fix" proof: does a test go red when a fix is undone? (throwaway copy of repo/, never repo/ itself)
    if (url.pathname.startsWith('/api/fix-proof')) {
      if (req.method === 'GET' && url.pathname === '/api/fix-proof') return send(res, 200, { list: fixList(), job: proofJob(), last: lastProof() });
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) return send(res, 403, { error: 'Not allowed.' });
      const b = await readJson(req);
      if (url.pathname === '/api/fix-proof/run') return send(res, 200, { job: startProof({ only: Array.isArray(b.only) ? b.only : null }) });
      return send(res, 404, { error: 'Unknown.' });
    }
    if (url.pathname.startsWith('/api/perf')) {
      if (req.method === 'GET' && url.pathname === '/api/perf') {
        const scans = listScans();
        const mine = scans.find((s) => s.code?.sha === CODE?.sha);
        return send(res, 200, { scans, current: codeTag(), last: mine ? getScan(mine.id) : null });
      }
      if (req.method === 'GET' && url.pathname === '/api/perf/compare') {
        const a = getScan(url.searchParams.get('a')), bb = getScan(url.searchParams.get('b'));
        if (!a || !bb) return send(res, 404, { error: 'Scan not found.' });
        return send(res, 200, compareScans(a, bb));
      }
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) return send(res, 403, { error: 'Not allowed.' });
      await readJson(req);
      if (url.pathname === '/api/perf/scan') {
        const scan = scanCode(codeTag() ? { ...codeTag(), subject: CODE?.subject || '' } : null);
        const id = saveScan(scan);
        return send(res, 200, { id, scan });
      }
      return send(res, 404, { error: 'Unknown.' });
    }
    // ---- 🩺 Live monitor: read-only checks on the REAL system (lab/live.mjs enforces the rules)
    if (url.pathname.startsWith('/api/live')) {
      if (req.method === 'GET' && url.pathname === '/api/live') return send(res, 200, liveStatus());
      if (req.method === 'GET' && url.pathname === '/api/live/checks/last') return send(res, 200, { run: lastChecks() });
      // 🛠 repair plan of one check, from the last saved run (nothing is read from or written to live)
      // 🩺 one test: is its problem in the live data? (read from saved check runs; contacts nothing)
      if (req.method === 'GET' && url.pathname === '/api/live/for-test') return send(res, 200, { answer: liveAnswer(String(url.searchParams.get('key') || '')), token: liveStatus().token, job: liveStatus().job });
      if (req.method === 'GET' && url.pathname === '/api/live/repair') {
        const run = lastChecks();
        if (!run) return send(res, 404, { error: 'No checks run yet.' });
        if (!url.searchParams.get('check')) return send(res, 200, { counts: repairCounts(run), at: run.at });
        const plan = repairPlan(run, url.searchParams.get('check'));
        if (!plan) return send(res, 404, { error: 'Unknown check.' });
        if (url.searchParams.get('format') === 'csv') {
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="repair-plan-' + plan.id + '.csv"', 'Cache-Control': 'no-store' });
          return res.end(planCsv(plan));
        }
        return send(res, 200, { plan });
      }
      if (req.method === 'GET' && url.pathname === '/api/live/inventory/last') return send(res, 200, { inv: lastInventory() });
      if (req.method === 'GET' && url.pathname === '/api/live/flow') { const q = Object.fromEntries(url.searchParams); try { return send(res, 200, { flow: savedFlow(q) }); } catch (e) { return send(res, 400, { error: e.message }); } }
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) {
        return send(res, 403, { error: 'Not allowed.' });
      }
      const lb = await readJson(req);
      if (url.pathname === '/api/live/connect') return send(res, 200, { job: startConnectionTest() });
      if (url.pathname === '/api/live/flow') return send(res, 200, { job: startFlow(lb) });
      if (url.pathname === '/api/live/inventory') return send(res, 200, { job: startInventory() });
      if (url.pathname === '/api/live/flow/ask') {
        // Ask AI about a live job: the saved flow (never one sent by the page) + its linked Test Lab tests.
        if (!sonnetAvailable()) throw Object.assign(new Error('Claude Code was not found, so the AI features are not available. Set it up in ⚙ Settings → 🤖 AI account.'), { status: 400 });
        const flow = savedFlow(lb.want || {});
        if (!flow) throw Object.assign(new Error('Open the job flow first.'), { status: 404 });
        const stages = await stagesNow();
        const keys = new Map();
        for (const s of flow.stages || []) for (const x of s.steps || []) for (const t of x.problem?.tests || []) if (!keys.has(t.key)) keys.set(t.key, t.link);
        const tests = [...keys].map(([key, link]) => {
          const m = key.match(/^([a-z]+):(.+)$/);
          const c = m ? stages.find((s) => s.key === m[1])?.cases.find((x) => x.id === m[2]) : LEAD_CATALOG.find((x) => x.id === key);
          const r = latest[key];
          const ex = r?.code?.excerpts?.[0];
          return { key, link, title: c?.title || '(test not found)', result: r?.result, codeVersion: r?.codeVersion ? `${r.codeVersion.label} ${r.codeVersion.short}` : '', where: r?.where || '', says: r?.code?.says || '', excerpt: ex ? `${ex.file}:${ex.from}-${ex.to}\n${ex.text}` : '' };
        });
        const node = lb.node && typeof lb.node.stage === 'string' && Number.isInteger(lb.node.index) ? lb.node : null;
        return send(res, 200, await askAboutJob({ flow, node, tests, question: lb.question, history: Array.isArray(lb.history) ? lb.history : [] }));
      }
      if (url.pathname === '/api/live/checks') return send(res, 200, { job: startChecks({ since: String(lb.since || ''), ids: Array.isArray(lb.ids) ? lb.ids : null, full: lb.full === true }) });
      if (url.pathname === '/api/live/stop') { stopLive(); return send(res, 200, { job: liveStatus().job }); }
      return send(res, 404, { error: 'Unknown.' });
    }
    // ---- 📦 App code: which version of repo/ is tested; pull branches from GitHub (read-only)
    if (url.pathname.startsWith('/api/code')) {
      if (req.method === 'GET' && url.pathname === '/api/code/test-all') return send(res, 200, { job: testJob() });
      if (req.method === 'GET' && url.pathname === '/api/code') return send(res, 200, { running: CODE, now: await codeStatus(), supervised: process.env.LAB_SUPERVISED === '1', last: lastSwitch() });
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) {
        return send(res, 403, { error: 'Not allowed.' });
      }
      const b = await readJson(req);
      if (url.pathname === '/api/code/test-all') {
        // ▶ Test this code: every test on the code in repo/, kept as a release record.
        if (busy) throw Object.assign(new Error('Another run is in progress. Wait for it to finish.'), { status: 409 });
        const stages = await stagesNow();
        busy = true;
        try {
          const j = startTestAll({ stages, runStage, runHunt, A, platform, record, code: codeTag() ? { ...codeTag(), subject: CODE?.subject || '' } : null, publish: !b.keepLocal && (!CODE?.pulled || /^(https:\/\/github\.com\/|git@github\.com:)/i.test(CODE?.url || '')), leadCount: (ws) => LEAD_CATALOG.filter((c) => ws || !c.sonnet).length },
            { withSonnet: Boolean(b.withSonnet) && sonnetAvailable(), onDone: () => { busy = false; } });
          return send(res, 200, { job: j });
        } catch (err) { busy = false; throw err; }
      }
      if (url.pathname === '/api/code/url') return send(res, 200, { now: await setUrl(b.url) });
      if (url.pathname === '/api/code/branches') return send(res, 200, { branches: await listBranches() });
      if (url.pathname === '/api/code/switch') {
        // The lab must restart to load other code, so it only switches when run by START / npm start.
        if (process.env.LAB_SUPERVISED !== '1') throw Object.assign(new Error('The Test Lab was started in a way that cannot restart itself. Close its window and start it with START.cmd, then try again.'), { status: 409 });
        const out = await exclusive(async () => {
          // The app is stopped only once the branch passed every check, right before the files change.
          let stopped = false;
          let r;
          try {
            r = await switchCode({ branch: b.branch, home: Boolean(b.home), log: (l) => console.log(l), beforeChange: async () => { stopped = true; await stopApp({ log: (l) => console.log(l) }); } });
          } catch (err) {
            if (stopped) startApp({ log: (l) => console.log(l) }); // the switch failed after the app was stopped: bring it back
            throw err;
          }
          queueAfterRestart({ install: r.install, startApp: true, label: r.status.label });
          r.steps.push(r.install ? 'Restarting: libraries are installed first, then the app and the Test Lab start again (a few minutes)' : 'Restarting the app and the Test Lab on this code (about 20 seconds)');
          return r;
        });
        send(res, 200, { ...out, restarting: true });
        busy = true; // refuse new runs until the restart
        setTimeout(() => process.exit(RESTART_CODE), 600);
        return;
      }
      return send(res, 404, { error: 'Unknown.' });
    }
    // ---- 🤖 AI account: which Claude account the AI buttons use
    if (url.pathname.startsWith('/api/ai-account')) {
      if (req.method === 'GET' && url.pathname === '/api/ai-account') return send(res, 200, accountStatus());
      // Changes only from this page: JSON body (forces a browser preflight elsewhere) and our own origin.
      const origin = req.headers.origin;
      if (req.method !== 'POST' || !/application\/json/i.test(req.headers['content-type'] || '') || (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://localhost:${PORT}`)) {
        return send(res, 403, { error: 'Not allowed.' });
      }
      const b = await readJson(req);
      if (url.pathname === '/api/ai-account/key') { const masked = saveApiKey(b.apiKey); return send(res, 200, { saved: true, masked, status: accountStatus() }); }
      if (url.pathname === '/api/ai-account/key/remove') { removeApiKey(); return send(res, 200, { status: accountStatus() }); }
      if (url.pathname === '/api/ai-account/signin') { openSignIn(); return send(res, 200, { opened: true }); }
      if (url.pathname === '/api/ai-account/install') { openInstall(); return send(res, 200, { opened: true }); }
      if (url.pathname === '/api/ai-account/test') {
        const st = accountStatus();
        if (!st.claude.found) return send(res, 200, { ok: false, mode: st.mode, error: 'Claude Code is not installed.' });
        try {
          const r = await sonnetAnswer({ prompt: 'Reply with exactly: OK', model: 'haiku', system: 'You are a connection test. Reply with exactly: OK', timeoutMs: 90000 });
          return send(res, 200, { ok: /^\W*OK\W*$/i.test(String(r.answer).trim()), mode: st.mode, model: r.meta?.model, ms: r.meta?.ms, via: r.meta?.via });
        } catch (e) {
          const raw = String(e.meta?.raw || '');
          const why = /invalid.*api key|authentication|401/i.test(e.message + raw) ? (st.mode === 'api_key' ? 'The API key was refused. Check it, or remove it to use the signed-in account.' : 'Not signed in. Press "Sign in".')
            : /credit|billing|balance/i.test(e.message + raw) ? 'The API account has no credit left.' : e.message;
          return send(res, 200, { ok: false, mode: st.mode, error: why });
        }
      }
      return send(res, 404, { error: 'Unknown.' });
    }
    if (req.method === 'GET' && url.pathname === '/api/roles') {
      // Roles and what each can see and do: lab/roles.json (re-read every time).
      try { return send(res, 200, JSON.parse(fs.readFileSync(path.join(here, 'lab', 'roles.json'), 'utf8'))); } catch { return send(res, 200, { roles: [], matrix: null, notes: [] }); }
    }
    if (req.method === 'GET' && url.pathname === '/api/plain') {
      // Real-life stories per test: { key: { real_life, goes_wrong, costs, who, words, checked } }
      const dir = path.join(here, 'lab', 'plain'), all = {};
      try { for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) { try { Object.assign(all, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* half-written file */ } } } catch { /* none yet */ }
      return send(res, 200, all);
    }
    if (req.method === 'GET' && url.pathname === '/api/realness') {
      // "Happening now" vs "forced in the lab", one file per group of tests (re-read every time).
      const dir = path.join(here, 'lab', 'realness'), all = {};
      try { for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) { try { Object.assign(all, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* half-written file */ } } } catch { /* none yet */ }
      return send(res, 200, all);
    }
    if (req.method === 'POST' && url.pathname === '/api/notes') return send(res, 200, { note: saveNote(await readJson(req)) });
    if (req.method === 'GET' && url.pathname === '/api/status') {
      let reports = [];
      try { reports = fs.readdirSync(REPORTS).filter((f) => f.endsWith('.html')).sort().reverse().slice(0, 10); } catch { /* none yet */ }
      return send(res, 200, {
        counts: await A.counts(),
        lead_types: await A.leadTypeStates(),
        defaults: DEFAULT_LEAD,
        scenarios: SCENARIOS,
        scripted_behaviours: SCRIPTED_BEHAVIOURS,
        sonnet: { available: sonnetAvailable(), model: SONNET_MODEL },
        reports: reports.map((f) => `/reports/${f}`),
        lead_catalog: LEAD_CATALOG,
        stages: (await stagesNow()).map(catalogOf),
        coverage: (() => { try { return JSON.parse(fs.readFileSync(path.join(here, 'coverage', 'coverage.json'), 'utf8')).stages; } catch { return null; } })(),
        register: (() => { try { return JSON.parse(fs.readFileSync(path.join(here, 'coverage', 'register.json'), 'utf8')); } catch { return null; } })(),
        register_entries: (() => { try { const b = JSON.parse(fs.readFileSync(path.join(here, '..', 'main', 'report', 'register', 'bugs.json'), 'utf8')); return Object.fromEntries((Array.isArray(b) ? b : b.bugs).map((x) => [x.id, { title: x.title, severity: x.severity, status: x.status, impact: x.impact }])); } catch { return {}; } })(),
        coverage_at: (() => { try { return JSON.parse(fs.readFileSync(path.join(here, 'coverage', 'coverage.json'), 'utf8')).generated_at; } catch { return null; } })(),
        leads: await A.leads(),
        busy,
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/setup') {
      const b = await readJson(req);
      return send(res, 200, { done: await exclusive(() => A.setupBasics({ disabledTypes: b.disabledTypes || [] })) });
    }
    if (req.method === 'POST' && url.pathname === '/api/clear') {
      return send(res, 200, { deleted: await exclusive(() => A.clearTestData()) });
    }
    if (req.method === 'POST' && url.pathname === '/api/send-lead-email') {
      const b = await readJson(req);
      return send(res, 200, await exclusive(() => sendLeadEmail(b)));
    }
    // What "Run this test" is doing right now (or did last): steps and pictures, for the live view.
    if (req.method === 'GET' && url.pathname === '/api/reproduce/progress') return send(res, 200, { run: repro });
    if (req.method === 'POST' && url.pathname === '/api/reproduce') {
      const b = await readJson(req);
      return send(res, 200, await exclusive(() => reproduce(b)));
    }
    // Ask Claude about one test (no database use, so it can run while tests run).
    // Ask Claude about one test, or have it propose a fix (no database use, so these can run while tests run).
    if (req.method === 'POST' && (url.pathname === '/api/ask' || url.pathname === '/api/fix')) {
      const b = await readJson(req);
      if (!sonnetAvailable()) throw Object.assign(new Error('Claude Code was not found, so the AI features are not available. Set it up in 🤖 AI account.'), { status: 400 });
      if (b.term && url.pathname === '/api/ask') {
        // A question about one glossary term (Terms page).
        const stages = await stagesNow();
        const term = (readGlossary()[b.stage]?.terms || []).find((t) => t.term === b.term);
        if (!term) throw Object.assign(new Error('Unknown term ' + b.term), { status: 400 });
        const titleOf = (k) => { const m = String(k).match(/^([a-z]+):(.+)$/); const c = m ? stages.filter((x) => x.key === m[1]).flatMap((x) => x.cases).find((x) => x.id === m[2]) : LEAD_CATALOG.find((x) => x.id === k); return c ? `${k}: ${c.title}` : k; };
        const stageName = stages.find((x) => x.key === b.stage)?.name || b.stage;
        return send(res, 200, await askAboutTerm({ stageName, term, tests: (term.tests || []).slice(0, 30).map(titleOf), question: b.question, history: Array.isArray(b.history) ? b.history : [] }));
      }
      let test = null, stageName = 'Leads';
      if (!b.stage || b.stage === 'leads') test = LEAD_CATALOG.find((x) => x.id === b.id) || null;
      if (!test) {
        const st = (await stagesNow()).find((x) => x.key === (b.stage || 'leads') && x.cases.some((c) => c.id === b.id));
        if (st) { stageName = st.name || st.key; const { run, ...c } = st.cases.find((c) => c.id === b.id); test = c; }
      }
      if (!test) throw Object.assign(new Error('Unknown test ' + b.id), { status: 400 });
      if (url.pathname === '/api/fix') return send(res, 200, await proposeFix({ stageName, test, result: b.result || null }));
      return send(res, 200, await askAboutTest({ stageName, test, result: b.result || null, question: b.question, history: Array.isArray(b.history) ? b.history : [] }));
    }
    if (req.method === 'POST' && url.pathname === '/api/stage-run') {
      const b = await readJson(req);
      return send(res, 200, await exclusive(async () => {
        const st = (await stagesNow()).find((x) => x.key === b.key);
        if (!st) throw Object.assign(new Error('Unknown stage ' + b.key), { status: 400 });
        const startedAt = new Date();
        const results = await runStage(st, A, platform, { withSonnet: Boolean(b.withSonnet) && sonnetAvailable(), log: (l) => console.log(l) });
        record(st.key, results);
        const { file } = writeStageReport(st, results, { dir: REPORTS, startedAt, finishedAt: new Date() });
        return { results, report: '/reports/' + file };
      }));
    }
    if (req.method === 'GET' && url.pathname === '/api/story-ids') return send(res, 200, await storyIds());
    // Story strips for results already stored in the browser (stories can be added after a run).
    if (req.method === 'POST' && url.pathname === '/api/flows') {
      const b = await readJson(req);
      const stages = await stagesNow();
      const out = {};
      for (const it of (b.items || []).slice(0, 500)) {
        if (!it?.key || !it.result?.id) continue;
        const st = it.stage || 'leads';
        const c = (st === 'leads' ? LEAD_CATALOG.find((x) => x.id === it.result.id) : null) || stages.find((x) => x.key === st)?.cases.find((x) => x.id === it.result.id) || { id: it.result.id };
        const r = { ...it.result }; delete r.flow;
        await attachFlow(st, r, c);
        out[it.key] = r.flow || null;
      }
      return send(res, 200, { flows: out });
    }
    if (req.method === 'POST' && url.pathname === '/api/hunt') {
      const b = await readJson(req);
      return send(res, 200, await exclusive(() => hunt(b)));
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
});
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  console.log(`[lab] Tri Coast OS test lab on http://${HOST}:${PORT} (local test database only)`);
  console.log(`[lab] AI: ${(() => { const a = accountStatus(); return !a.claude.found ? 'not available (Claude Code not found; see 🤖 AI account in the page)' : a.mode === 'api_key' ? 'Claude Code with the saved API key' : a.mode === 'subscription' ? 'Claude Code on the signed-in Claude account' : 'Claude Code found but not signed in (see 🤖 AI account)'; })()}`);
});
