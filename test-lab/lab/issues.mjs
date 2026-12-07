// 🗂 Issue cards: one card per Live System Log issue, joining what the lab knows about it.
// - live:    the live check(s) that measure it (last run, still happening?, earlier runs)
// - lab:     the Test Lab tests that reproduce it (latest run of the code now in repo/)
// - fix:     the commits on the branch now in repo/ that mention it, and the undo-the-fix proof
// - unit:    unit tests in repo/tests that name it (it = passing check, it.fails = known bug still open)
// - repair:  the repair plan of its check(s) (lines to do, decisions)
// - decision: what still needs the owner
// The list of issues and their links is lab/issues.json (kept by hand). Nothing here contacts live.

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lastChecks } from './live-monitor.mjs';
import { repairPlan } from './repair-plan.mjs';
import { lastProof, fixList } from './fix-proof.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', 'repo');
const RUNS = path.resolve(HERE, '..', 'results', 'runs');

const git = (args) => new Promise((resolve) => execFile('git', args, { cwd: REPO, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, out) => resolve(err ? '' : String(out))));

function issueList() { try { return JSON.parse(fs.readFileSync(path.join(HERE, 'issues.json'), 'utf8')).issues || []; } catch { return []; } }

/** Latest Test Lab run of the code now in repo/ (else the latest run of any code). */
function latestRun(sha) {
  try {
    const files = fs.readdirSync(RUNS).filter((f) => f.endsWith('.json')).sort();
    const mine = files.filter((f) => sha && f.includes(sha.slice(0, 7)));
    const f = (mine.length ? mine : files).pop();
    if (!f) return null;
    const j = JSON.parse(fs.readFileSync(path.join(RUNS, f), 'utf8'));
    return { file: f, mine: mine.length > 0, results: j.results || {} };
  } catch { return null; }
}

/** Unit test titles naming each word: { word: { open, passing, files: Set } } */
function unitIndex(words) {
  const idx = Object.fromEntries(words.map((w) => [w, { open: 0, passing: 0, files: new Set() }]));
  const walk = (d) => { let out = []; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'node_modules') continue; const p = path.join(d, e.name); if (e.isDirectory()) out = out.concat(walk(p)); else if (/\.test\.(m?js|jsx|ts)$/.test(e.name)) out.push(p); } return out; };
  let files = [];
  try { files = walk(path.join(REPO, 'tests')); } catch { return idx; }
  const title = /\bit(\.fails)?\(\s*(['"`])([^'"`]*)\2/g;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    let m;
    while ((m = title.exec(text))) for (const w of words) {
      if (!new RegExp(`(^|[^A-Za-z0-9])${w.replace(/[/]/g, '\\/')}([^0-9]|$)`).test(m[3])) continue;
      if (m[1]) idx[w].open += 1; else idx[w].passing += 1;
      idx[w].files.add(path.relative(REPO, f).split(path.sep).join('/'));
    }
  }
  return idx;
}

export async function issueCards() {
  const issues = issueList();
  const run = lastChecks();
  const head = (await git(['rev-parse', 'HEAD'])).trim();
  const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  const base = fixList().base || '';
  const log = base ? (await git(['log', '--format=%h%x09%s%x09%b%x1e', `${base}..HEAD`])).split('\x1e').map((x) => x.trim()).filter(Boolean).map((x) => { const [h, s, b] = x.split('\t'); return { h, s, text: `${s}\n${b || ''}` }; }) : [];
  const lab = latestRun(head);
  const proof = lastProof();
  const proofHead = proof?.head ? proof.head.slice(0, 7) : '';
  const unit = unitIndex([...new Set(issues.flatMap((i) => i.unitWords || []))]);
  const cards = issues.map((i) => {
    const checks = (i.checks || []).map((id) => {
      const c = (run?.checks || []).find((x) => x.id === id);
      if (!c) return { id, missing: true };
      const plan = c.failed ? repairPlan(run, id) : null;
      return { id, title: c.title, status: c.status, failed: c.failed ?? null, info: c.info ?? null, checked: c.checked ?? null, recent: c.recent || null, history: (c.history || []).map((h) => h.failed), error: c.error || '', repairLines: plan?.lines?.length || 0, decisions: plan?.decisions || [] };
    });
    const tests = (i.labTests || []).map((k) => ({ key: k, result: lab?.results?.[k]?.r || 'not run', title: lab?.results?.[k]?.t || '' }));
    const words = [i.id, i.fix, ...(i.unitWords || [])].filter(Boolean);
    const commits = log.filter((c) => words.some((w) => new RegExp(`(^|[^A-Za-z0-9])${w.replace(/[/]/g, '\\/')}([^0-9]|$)`).test(c.text))).map((c) => ({ h: c.h, s: c.s }));
    const pr = i.fix && proof ? (proof.results || []).find((r) => r.id === i.fix) : null;
    const u = (i.unitWords || []).reduce((a, w) => ({ open: a.open + (unit[w]?.open || 0), passing: a.passing + (unit[w]?.passing || 0), files: new Set([...a.files, ...(unit[w]?.files || [])]) }), { open: 0, passing: 0, files: new Set() });
    // where the issue stands, in plain words
    const anyFail = checks.some((c) => c.status === 'fail');
    const recent = checks.reduce((n, c) => n + (c.recent?.last30 || 0), 0);
    const fixed = Boolean(i.fix && commits.length);
    const stage = !i.fix ? (i.decision ? 'needs a decision' : 'no fix yet') : !fixed ? 'fix not in this code' : pr?.verdict === 'protected' ? 'fixed and protected by tests' : pr ? `fixed (proof: ${pr.verdict})` : 'fixed (proof not run)';
    return { id: i.id, title: i.title, stage, live: { anyFail, recent30: recent, checks }, lab: { file: lab?.file || '', ofThisCode: !!lab?.mine, tests }, fix: { id: i.fix || '', branch, commits, proof: pr ? { verdict: pr.verdict, red: pr.red.length, at: proof.at, ofThisCode: proofHead === head.slice(0, 7) } : null }, unit: { passing: u.passing, open: u.open, files: [...u.files] }, repair: i.repair || '', decision: i.decision || '' };
  });
  return { at: new Date().toISOString(), code: { branch, head: head.slice(0, 7) }, liveAt: run?.at || null, cards };
}
