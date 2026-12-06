// "Test this code": run every test on the app code now in repo/ and keep a record of the
// run, so runs on different code versions (releases) can be compared: what got fixed,
// what is newly broken, what still fails.
//
// One file per run in results/runs/<id>.json. Only what the comparison needs is kept
// (outcome + title of each test), never the emails or records a test saw, so a run file
// holds no addresses or personal data.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RUNS_DIR = path.resolve(HERE, '..', 'results', 'runs');

// How an outcome counts in a comparison.
export const PROBLEM = new Set(['Reproduced', 'Needs a live check']);
export const WORKS = new Set(['Not reproduced']);

let job = null; // the run in progress (one at a time)
export const testJob = () => job && { ...job, log: job.log.slice(-8) };

/**
 * Start a full run in the background. `ctx` gives the lab's runners:
 * { stages, runStage, runHunt, A, platform, record, code, leadCount }.
 * Returns at once; poll testJob() for progress.
 */
export function startTestAll(ctx, { withSonnet = false, onDone = () => {} } = {}) {
  if (job?.running) throw Object.assign(new Error('A full test run is already going.'), { status: 409 });
  const parts = [
    { key: 'hunt', name: 'Lead emails', count: ctx.leadCount(withSonnet) },
    ...ctx.stages.map((s) => ({ key: s.key, name: s.name || s.key, count: s.cases.filter((c) => withSonnet || !c.sonnet).length })),
  ];
  const total = parts.reduce((n, p) => n + p.count, 0);
  const started = Date.now();
  job = { running: true, startedAt: new Date(started).toISOString(), code: ctx.code, withSonnet, total, done: 0, part: '', log: [], runId: null, error: null };
  const results = {};
  const log = (l) => { job.log.push(l); const m = String(l).match(/^\[(stage [a-z]+|hunt)\] (\S+) /); if (m) job.done += 1; };
  (async () => {
    try {
      for (const p of parts) {
        job.part = p.name;
        if (p.key === 'hunt') {
          const rs = await ctx.runHunt(ctx.A, ctx.platform, { withSonnet, log });
          ctx.record('hunt', rs);
          for (const r of rs) if (r?.id) results[r.id] = { r: r.result, t: r.title, s: 'leads', ...(r.codeDrift?.length ? { d: r.codeDrift.length } : {}) };
        } else {
          const st = ctx.stages.find((x) => x.key === p.key);
          const rs = await ctx.runStage(st, ctx.A, ctx.platform, { withSonnet, log });
          ctx.record(st.key, rs);
          for (const r of rs) if (r?.id) results[`${st.key}:${r.id}`] = { r: r.result, t: r.title, s: st.key, ...(r.codeDrift?.length ? { d: r.codeDrift.length } : {}) };
        }
      }
      job.runId = saveRun({ code: ctx.code, withSonnet, ms: Date.now() - started, results });
      // Keep the record on GitHub (tricoast-lab), unless the code came from somewhere other than GitHub.
      if (ctx.publish === false) job.upload = 'kept on this PC only: this code did not come from GitHub';
      else { job.upload = 'uploading'; publishRun(job.runId).then((u) => { job.upload = u; }); }
    } catch (err) {
      job.error = String(err?.message || err).slice(0, 400);
    } finally {
      job.running = false; job.part = ''; job.finishedAt = new Date().toISOString();
      onDone(job);
    }
  })();
  return testJob();
}

// ------------------------------------------------------------------ keeping run records on GitHub
// The tricoast folder is the tricoast-lab repository. A run file is committed on its own
// (`git commit -- <file>`: nothing else in the folder is included) and pushed. If the push
// fails (offline, not signed in), the commit stays and goes up with the next push.
const LAB_ROOT = path.resolve(HERE, '..', '..');
function gitLab(args, timeout = 120000) {
  return new Promise((resolve, reject) => execFile('git', args, { cwd: LAB_ROOT, timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    (err, out, errOut) => (err ? reject(Object.assign(err, { out: String(errOut || out || err.message) })) : resolve(String(out)))));
}
export async function publishRun(id) {
  const rel = path.relative(LAB_ROOT, path.join(RUNS_DIR, `${id}.json`)).split(path.sep).join('/');
  try {
    await gitLab(['rev-parse', '--is-inside-work-tree']);
    await gitLab(['add', '--', rel]);
    const r = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, `${id}.json`), 'utf8'));
    await gitLab(['commit', '-m', `Test results: ${r.code?.label || 'unknown code'} ${r.code?.short || ''} (${r.total} tests)`, '--', rel]);
  } catch (err) {
    if (!/nothing to commit|no changes added/i.test(String(err.out || ''))) return 'not saved to git: ' + String(err.out || err.message).split('\n').filter(Boolean).pop()?.slice(0, 200);
  }
  try { await gitLab(['push', '--quiet', 'origin', 'HEAD'], 300000); return 'uploaded'; }
  catch (err) { return 'saved here, not uploaded yet (it goes up with the next run): ' + String(err.out || err.message).split('\n').filter(Boolean).pop()?.slice(0, 200); }
}

function counts(results) {
  const c = {};
  for (const v of Object.values(results)) c[v.r] = (c[v.r] || 0) + 1;
  return c;
}

function saveRun({ code, withSonnet, ms, results }) {
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  const at = new Date();
  const id = `${at.toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}-${code?.short || 'nocode'}`;
  fs.writeFileSync(path.join(RUNS_DIR, `${id}.json`), JSON.stringify({ id, at: at.toISOString(), code, withSonnet, ms, total: Object.keys(results).length, counts: counts(results), results }));
  return id;
}

/** All runs, newest first, without the per-test results. */
export function listRuns() {
  if (!fs.existsSync(RUNS_DIR)) return [];
  return fs.readdirSync(RUNS_DIR).filter((f) => /^[\w-]+\.json$/.test(f)).map((f) => {
    try { const { results, ...s } = JSON.parse(fs.readFileSync(path.join(RUNS_DIR, f), 'utf8')); return s; } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at));
}

export function getRun(id) {
  if (!/^[\w-]{1,80}$/.test(String(id))) return null;
  try { return JSON.parse(fs.readFileSync(path.join(RUNS_DIR, `${id}.json`), 'utf8')); } catch { return null; }
}

/** Compare run `a` (older) with run `b` (newer). */
export function compareRuns(a, b) {
  const groups = { newly_broken: [], fixed: [], still_broken: [], could_not_run: [], needs_update: [], other: [], new_tests: [], removed_tests: [] };
  for (const [k, v] of Object.entries(b.results)) {
    const was = a.results[k];
    const row = { key: k, stage: v.s, title: v.t, before: was?.r || null, after: v.r };
    // Pointers into the code that went out of date on the newer code (the verdict itself still comes from running the app).
    if (v.d && !was?.d) groups.needs_update.push({ ...row, drift: v.d });
    if (!was) { groups.new_tests.push(row); continue; }
    if (v.r === 'Test error' && was.r !== 'Test error') groups.could_not_run.push(row);
    else if (WORKS.has(was.r) && PROBLEM.has(v.r)) groups.newly_broken.push(row);
    else if (PROBLEM.has(was.r) && WORKS.has(v.r)) groups.fixed.push(row);
    else if (PROBLEM.has(was.r) && PROBLEM.has(v.r)) groups.still_broken.push(row);
    else if (was.r !== v.r) groups.other.push(row);
  }
  for (const [k, v] of Object.entries(a.results)) if (!b.results[k]) groups.removed_tests.push({ key: k, stage: v.s, title: v.t, before: v.r, after: null });
  return groups;
}
