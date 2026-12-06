// Function coverage of the lab's tests, per app stage.
//
//   LAB_DB=tricoast_lab_coverage node --import ../repo/server/runtime/register.mjs tools/coverage.mjs [stageKey ...]
//
// Runs every test (Leads hunt + every lab/stages file, real-AI tests skipped) one
// at a time on its own test database, records which backend functions each test
// ran (directly or from inside another function), and writes coverage/coverage.json:
//   per stage: functions in the stage, which are run by at least one test, which
//   are not, and the percentage. A function counts as covered if ANY lab test runs
//   it. "Run" means executed with test data, not that every branch was checked.
// With stage keys given, only those stages' tests are re-run; results for the other
// stages are kept from the previous coverage.json.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getDatabaseUrl } from '../../repo/server/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const db = process.env.LAB_DB;
if (!db || !/^tricoast_lab_[a-z0-9_]+$/.test(db)) { console.error('Set LAB_DB=tricoast_lab_<name>.'); process.exit(2); }

const pg = createRequire(new URL('../../repo/server/index.js', import.meta.url))('pg');
{
  const base = new URL(getDatabaseUrl()); base.pathname = '/postgres';
  const c = new pg.Client({ connectionString: base.toString() }); await c.connect();
  const { rows } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (!rows.length) await c.query(`CREATE DATABASE ${db}`);
  await c.end();
}

const { startPlatform } = await import('../lab/platform.mjs');
const { createActions } = await import('../lab/actions.mjs');
const { runStage, loadStages } = await import('../lab/kit.mjs');
const { runHunt, LEAD_CATALOG } = await import('../lab/hunt.mjs');
const { STAGE_FUNCTIONS, STAGE_OF } = await import('../lab/coverage-map.mjs');

const platform = await startPlatform({ log: () => {} });
const A = createActions(platform);
const stages = await loadStages((l) => console.log(l));

const outDir = path.join(here, '..', 'coverage');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'coverage.json');
let prev = null;
try { prev = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { /* first run */ }

// test id -> functions it ran. Ids are "stage:id" (Leads: "leads:H01").
const byTest = only.length && prev ? Object.fromEntries(Object.entries(prev.by_test).filter(([k]) => !only.includes(k.split(':')[0]))) : {};
platform.coverage.take();

if (!only.length || only.includes('leads')) {
  for (const c of LEAD_CATALOG.filter((x) => !x.sonnet)) {
    await runHunt(A, platform, { ids: [c.id], withSonnet: false, resetAfter: false });
    byTest[`leads:${c.id}`] = platform.coverage.take();
    process.stdout.write('.');
  }
  console.log(' leads done');
}
for (const st of stages) {
  if (only.length && !only.includes(st.key)) continue;
  for (const c of st.cases.filter((x) => !x.sonnet)) {
    await runStage(st, A, platform, { ids: [c.id], resetAfter: false });
    byTest[`${st.key}:${c.id}`] = platform.coverage.take();
    process.stdout.write('.');
  }
  console.log(` ${st.key} done`);
}
await A.clearTestData(); await A.setupBasics();

const coveredBy = {};
for (const [test, fns] of Object.entries(byTest)) for (const f of fns) (coveredBy[f] ||= []).push(test);
const result = { generated_at: new Date().toISOString(), method: 'function', stages: {}, by_test: byTest };
for (const [key, fns] of Object.entries(STAGE_FUNCTIONS)) {
  const covered = fns.filter((f) => coveredBy[f]);
  result.stages[key] = {
    total: fns.length, covered: covered.length, pct: Math.round((covered.length / fns.length) * 1000) / 10,
    functions: fns.map((f) => ({ name: f, tests: coveredBy[f] || [] })),
  };
}
result.platform_run = Object.keys(coveredBy).filter((f) => !STAGE_OF[f]).sort();
fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log('\nstage        covered  pct');
for (const [k, s] of Object.entries(result.stages)) console.log(`${k.padEnd(12)} ${String(s.covered).padStart(3)}/${String(s.total).padEnd(3)} ${String(s.pct).padStart(5)}%`);
await platform.close();
process.exit(0);
