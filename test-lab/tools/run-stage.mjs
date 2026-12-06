// Run one stage's test cases from the command line, on its own local database.
//
//   LAB_DB=tricoast_lab_quotes node --import ../repo/server/runtime/register.mjs tools/run-stage.mjs quotes [Q01 Q02 ...] [--sonnet]
//
// Creates the database on the local Postgres if it does not exist (empty; the
// schema is created on start). Never prints connection details. Prints a short
// summary and writes the full results to .stage-runs/<key>.json.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getDatabaseUrl } from '../../repo/server/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const withSonnet = args.includes('--sonnet');
const [key, ...ids] = args.filter((a) => !a.startsWith('--'));
if (!key) { console.error('usage: run-stage.mjs <stage key> [case ids] [--sonnet]'); process.exit(2); }

const db = process.env.LAB_DB;
if (!db || !/^tricoast_lab_[a-z0-9_]+$/.test(db)) { console.error('Set LAB_DB=tricoast_lab_<name> (a separate test database; never the main one).'); process.exit(2); }

// Create the database if missing.
const pg = createRequire(new URL('../../repo/server/index.js', import.meta.url))('pg');
{
  const base = new URL(getDatabaseUrl());
  base.pathname = '/postgres';
  const c = new pg.Client({ connectionString: base.toString() });
  await c.connect();
  const { rows } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (!rows.length) { await c.query(`CREATE DATABASE ${db}`); console.log(`[run-stage] created database ${db}`); }
  await c.end();
}

const { startPlatform } = await import('../lab/platform.mjs');
const { createActions } = await import('../lab/actions.mjs');
const { runStage, loadStages } = await import('../lab/kit.mjs');

const logs = [];
const platform = await startPlatform({ log: (l) => { if (!/^\[http\]/.test(l)) logs.push(l); } });
const A = createActions(platform);
const stages = await loadStages((l) => console.log(l));
const stage = stages.find((s) => s.key === key);
if (!stage) { console.error(`No stage "${key}" in lab/stages (found: ${stages.map((s) => s.key).join(', ') || 'none'})`); process.exit(2); }

platform.coverage.take();
const results = await runStage(stage, A, platform, { ids: ids.length ? ids : null, withSonnet, resetAfter: true, log: (l) => console.log(l) });
// Function coverage of this stage by the cases just run.
{
  const { STAGE_FUNCTIONS } = await import('../lab/coverage-map.mjs');
  const ran = new Set(platform.coverage.take());
  const fns = STAGE_FUNCTIONS[key] || [];
  const hit = fns.filter((f) => ran.has(f));
  console.log(`\n[coverage] ${key}: ${hit.length}/${fns.length} functions run by these cases (${fns.length ? Math.round((hit.length / fns.length) * 100) : 0}%)${ids.length ? ' (only the listed cases were run)' : ''}`);
  console.log(`[coverage] not yet run: ${fns.filter((f) => !ran.has(f)).join(', ') || 'none'}`);
}
for (const r of results) {
  console.log(`\n== ${r.id} [${r.result}] ${r.title}`);
  console.log(`   observed: ${String(r.observed || '').slice(0, 600)}`);
  if (r.sent?.length) console.log(`   emails: ${r.sent.map((e) => `${e.subject} -> ${Array.isArray(e.to) ? e.to.join(',') : e.to}`).join(' | ').slice(0, 400)}`);
  if (r.result === 'Test error') console.log('   (test error; see the observed text above)');
}
const outDir = path.join(here, '..', '.stage-runs');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, `${key}.json`), JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(outDir, `${key}.log`), logs.join('\n'));
console.log(`\n[run-stage] ${results.length} case(s). Full results: .stage-runs/${key}.json; server log: .stage-runs/${key}.log`);
await platform.close();
process.exit(0);
