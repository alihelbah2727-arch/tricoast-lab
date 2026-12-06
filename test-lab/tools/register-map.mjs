// Which bug-register issues (main/report/register/bugs.json, the source of the
// PDF reports) the lab's tests check, per app stage.
//
//   node tools/register-map.mjs
//
// - An issue belongs to a stage when its "where" names a backend function of that
//   stage (lab/coverage-map.mjs). Issues naming only front-end code, shared
//   libraries or platform tools are listed as "not stage-specific".
// - A test checks an issue when its latest result names the issue id (in
//   "related", "where" or "note"). Results come from the newest report JSON of
//   each stage in reports/ and the newest lead-email hunt report.
// Writes coverage/register.json (read by the lab page).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGE_OF } from '../lab/coverage-map.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const bugsRaw = JSON.parse(fs.readFileSync(path.join(root, '..', 'main', 'report', 'register', 'bugs.json'), 'utf8'));
const bugs = Array.isArray(bugsRaw) ? bugsRaw : bugsRaw.bugs;
const SKIP = new Set(['Refuted', 'Duplicate']);
const STAGES = ['leads', 'quotes', 'contract', 'payments', 'scheduling', 'materials', 'jobs', 'finance', 'after'];

// Latest results per stage (stage reports) and the lead-email hunt.
const reports = fs.existsSync(path.join(root, 'reports')) ? fs.readdirSync(path.join(root, 'reports')).filter((f) => f.endsWith('.json')).sort() : [];
const latest = (prefix) => reports.filter((f) => f.startsWith(prefix)).pop();
const results = [];
for (const k of STAGES) {
  const f = latest(`${k}-tests-`);
  if (f) for (const r of JSON.parse(fs.readFileSync(path.join(root, 'reports', f), 'utf8')).results) results.push({ ...r, stage: k });
}
{
  const f = latest('lead-email-issue-hunt-');
  if (f) for (const r of JSON.parse(fs.readFileSync(path.join(root, 'reports', f), 'utf8')).results) results.push({ ...r, stage: 'leads' });
}

// Register ids, longest first so "NEW-JRN-1" is not read as "JRN-1".
const ids = bugs.map((b) => b.id).sort((a, b) => b.length - a.length);
const idRe = new RegExp(`(?<![A-Za-z0-9-])(${ids.map((i) => i.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9]|-\\d)`, 'g');
// Also the latest command-line runs (.stage-runs/<key>.json).
for (const k of STAGES) {
  const f = path.join(root, '.stage-runs', `${k}.json`);
  if (fs.existsSync(f)) { try { for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) results.push({ ...r, stage: k }); } catch { /* partial file */ } }
}
const testsFor = {};
const known = new Set(bugs.map((b) => b.id));
// Free-text mentions (related/where/note) are only counted with --text: they can name an issue
// the test does not really check, and old reports keep stale mentions.
if (process.argv.includes('--text')) for (const r of results) {
  const text = [r.related, r.where, r.note].filter(Boolean).join(' ');
  for (const m of text.matchAll(idRe)) (testsFor[m[1]] ||= new Set()).add(`${r.stage}:${r.id}`);
}
// Each test's own "register" list (the reliable link), from the stage files and the lead-email catalog.
const unknownIds = [];
try {
  const { loadStages } = await import('../lab/kit.mjs');
  const { LEAD_CATALOG } = await import('../lab/hunt.mjs');
  const declared = [...(await loadStages()).flatMap((s) => s.cases.map((c) => ({ stage: s.key, c }))), ...LEAD_CATALOG.map((c) => ({ stage: 'leads', c }))];
  for (const { stage, c } of declared) for (const id of c.register || []) {
    if (!known.has(id)) { unknownIds.push(`${stage}:${c.id} → ${id}`); continue; }
    (testsFor[id] ||= new Set()).add(`${stage}:${c.id}`);
  }
} catch (err) { console.log(`(could not read the test catalogs: ${err.message}; run with --import ../repo/server/runtime/register.mjs)`); }
if (unknownIds.length) console.log(`Register ids used by tests but not in the register: ${unknownIds.join(', ')}`);

const whereText = (b) => [].concat(b.where || []).join(' ');
const fnsOf = (b) => [...new Set(whereText(b).match(/functions\/([\w-]+)/g) || [])].map((s) => s.split('/')[1]);
// Shared libraries (base44/shared/x.ts) belong to the stages whose functions import them.
const FN_DIR = path.join(root, '..', 'repo', 'base44', 'functions');
const importers = {};
for (const f of fs.readdirSync(FN_DIR)) {
  const p = path.join(FN_DIR, f, 'entry.ts');
  if (!fs.existsSync(p)) continue;
  for (const m of fs.readFileSync(p, 'utf8').matchAll(/shared\/([\w-]+)\.ts/g)) (importers[m[1]] ||= new Set()).add(f);
}
const sharedStages = (b) => {
  const libs = [...new Set((whereText(b).match(/shared\/([\w-]+)\.ts/g) || []).map((s) => s.slice(7, -3)))];
  return [...new Set(libs.flatMap((l) => [...(importers[l] || [])].map((f) => STAGE_OF[f]).filter(Boolean)))];
};
// Issues with no stage: grouped by kind so the page can explain why the lab does not test them.
const otherKind = (b) => {
  const w = whereText(b);
  if (fnsOf(b).length) return 'Platform tools (backups, QA, meetings, user admin)';
  if (/src\//.test(w)) return 'App screens (front-end code; the lab tests backend code)';
  return 'General (live system, libraries, delivery, compliance)';
};
const out = { generated_at: new Date().toISOString(), stages: {}, other: { total: 0, tested: 0, issues: [] } };
for (const k of STAGES) out.stages[k] = { total: 0, tested: 0, issues: [] };
for (const b of bugs) {
  if (SKIP.has(b.status)) continue;
  let stages = [...new Set(fnsOf(b).map((f) => STAGE_OF[f]).filter(Boolean))];
  let via = 'function';
  if (!stages.length) { stages = sharedStages(b); via = 'shared library'; }
  const item = { id: b.id, title: b.title, severity: b.severity, category: b.category, status: b.status, via, tests: [...(testsFor[b.id] || [])].sort() };
  if (!stages.length) item.kind = otherKind(b);
  const targets = stages.length ? stages : ['other'];
  for (const k of targets) {
    const bucket = k === 'other' ? out.other : out.stages[k];
    bucket.total += 1;
    if (item.tests.length) bucket.tested += 1;
    bucket.issues.push(item);
  }
}
const sev = { Critical: 0, High: 1, Medium: 2, Low: 3 };
for (const b of [...Object.values(out.stages), out.other]) {
  b.pct = b.total ? Math.round((b.tested / b.total) * 1000) / 10 : 0;
  b.issues.sort((x, y) => (x.tests.length ? 1 : 0) - (y.tests.length ? 1 : 0) || (sev[x.severity] ?? 9) - (sev[y.severity] ?? 9));
}
fs.mkdirSync(path.join(root, 'coverage'), { recursive: true });
fs.writeFileSync(path.join(root, 'coverage', 'register.json'), JSON.stringify(out, null, 2));
console.log('stage        register issues tested');
for (const [k, b] of Object.entries(out.stages)) console.log(`${k.padEnd(12)} ${String(b.tested).padStart(3)}/${String(b.total).padEnd(4)} ${String(b.pct).padStart(5)}%`);
console.log(`${'not stage'.padEnd(12)} ${String(out.other.tested).padStart(3)}/${String(out.other.total).padEnd(4)} ${String(out.other.pct).padStart(5)}%  (front-end, shared code, platform tools)`);
