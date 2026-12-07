// "Undo the fix" proof: for each fix, put the fix's files back to the code before the fix
// (in a throwaway copy of repo/, never in repo/ itself), run the fix's unit tests, and see
// whether at least one goes red. A fix whose tests all stay green when it is undone is not
// protected: the tests would let it be lost without anyone noticing.
//
// The list of fixes is lab/fixes.json: { base, fixes: [{ id, title, files, tests }] }.
// - base: the commit the fixes start from (the code before the fixes)
// - files: the app files of that fix (put back to `base` to undo it)
// - tests: the unit test files that should catch it (vitest paths, relative to repo/)
//
// Safety: works in a git worktree under the system temp folder; repo/ is never switched,
// reset or changed. The worktree and its node_modules link are removed at the end.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', 'repo');
const LIST = path.join(HERE, 'fixes.json');
const OUT = path.resolve(HERE, '..', 'results', 'fix-proof');

const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});
const git = (args, cwd = REPO) => run('git', args, { cwd });

export function fixList() {
  try { return JSON.parse(fs.readFileSync(LIST, 'utf8')); } catch { return { base: '', fixes: [] }; }
}

let job = null;
export const proofJob = () => job && { ...job, results: job.results?.slice() };

export function lastProof() {
  try {
    const f = fs.readdirSync(OUT).filter((x) => x.endsWith('.json')).sort().pop();
    return f ? JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')) : null;
  } catch { return null; }
}

/** Run vitest on some files in `cwd`; returns { ok, failed: [names], passed, total, error }. */
async function vitest(cwd, files) {
  const out = path.join(cwd, '.fixproof-vitest.json');
  try { fs.rmSync(out, { force: true }); } catch { /* none */ }
  const r = await run(process.execPath, [path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--root', '.', '--reporter=json', `--outputFile=${out}`, ...files], { cwd, timeout: 15 * 60 * 1000 });
  let j = null;
  try { j = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { /* no report */ }
  if (!j) return { ok: false, failed: [], passed: 0, total: 0, error: (r.stderr || r.stdout).split('\n').filter(Boolean).slice(-5).join(' | ') || 'vitest gave no report' };
  const failed = [];
  for (const f of j.testResults || []) for (const a of f.assertionResults || []) if (a.status === 'failed') failed.push(`${path.relative(cwd, f.name).split(path.sep).join('/')} › ${a.fullName || a.title}`);
  return { ok: failed.length === 0, failed, passed: j.numPassedTests || 0, total: j.numTotalTests || 0 };
}

/** Start the proof run in the background. `only` = fix ids to run (default: all). */
export function startProof({ only = null } = {}) {
  if (job?.running) throw Object.assign(new Error('The fix proof is already running.'), { status: 409 });
  const list = fixList();
  const fixes = (list.fixes || []).filter((f) => !only || only.includes(f.id));
  if (!list.base || !fixes.length) throw Object.assign(new Error('No fixes listed in lab/fixes.json.'), { status: 400 });
  job = { running: true, startedAt: new Date().toISOString(), step: 'Preparing a throwaway copy of the code', done: 0, total: fixes.length, results: [] };
  (async () => {
    const wt = path.join(os.tmpdir(), `lab-fixproof-${Date.now()}`);
    const nm = path.join(wt, 'node_modules');
    let head = '';
    try {
      head = (await git(['rev-parse', 'HEAD'])).stdout.trim();
      const add = await git(['worktree', 'add', '--detach', wt, head]);
      if (add.code) throw new Error('Could not make a throwaway copy: ' + add.stderr.trim());
      // reuse repo/node_modules through a directory junction (no install, nothing copied)
      fs.symlinkSync(path.join(REPO, 'node_modules'), nm, 'junction');
      for (const f of fixes) {
        job.step = `${f.id}: running its tests on the fixed code`;
        const before = await vitest(wt, f.tests);
        job.step = `${f.id}: undoing the fix and running its tests again`;
        // put the fix's files back to the code before the fix; files that did not exist then are left (nothing imports them any more)
        const existed = [];
        for (const file of f.files) if (!(await git(['cat-file', '-e', `${list.base}:${file}`], wt)).code) existed.push(file);
        if (existed.length) await git(['checkout', list.base, '--', ...existed], wt);
        const undone = await vitest(wt, f.tests);
        await git(['checkout', head, '--', ...f.files], wt);
        const red = undone.failed.filter((n) => !before.failed.includes(n));
        const verdict = before.error || undone.error ? 'error' : !before.ok ? 'tests fail on the fixed code' : red.length ? 'protected' : 'not protected';
        job.results.push({ id: f.id, title: f.title, files: f.files, undoneFiles: existed, tests: f.tests, verdict, red, beforeFailed: before.failed, ran: undone.total, error: before.error || undone.error || '' });
        job.done += 1;
      }
    } catch (err) {
      job.error = err.message;
    } finally {
      try { if (fs.existsSync(nm)) fs.rmdirSync(nm); } catch { /* junction already gone */ }
      await git(['worktree', 'remove', '--force', wt]);
      const out = { at: new Date().toISOString(), base: list.base, head, results: job.results, error: job.error || '' };
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `${out.at.replace(/[-:]/g, '').replace(/\..*/, '')}-${head.slice(0, 7)}.json`), JSON.stringify(out, null, 1));
      job = { ...job, running: false, step: '', finishedAt: out.at };
    }
  })();
  return proofJob();
}
