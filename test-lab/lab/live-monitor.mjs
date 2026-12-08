import crypto from 'node:crypto';
// 🩺 Live monitor: connection test, size measurements, (next) checks and their history.
// Everything here goes through lab/live.mjs (read-only, gentle, ids and counts only).
// History is kept on this PC only: results/live/ (git-ignored).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveSession, tokenPresent, APP_ID } from './live.mjs';
import { runChecks, CHECKS } from './live-checks.mjs';
import { buildJobFlow, liveSource, READS as FLOW_READS } from './job-story.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_DIR = path.resolve(HERE, '..', 'results', 'live');

// The data types the first checks will read: counting them tells how big a full read is.
const SIZE_ENTITIES = ['Lead', 'Quote', 'QuoteReport', 'ContractValueLock', 'MaterialOrder', 'User', 'EmailLog', 'AICallLog', 'AICallQueue', 'HDLeadIntakeLog', 'BackupRun'];

let job = null, session = null;
export const liveJob = () => job && { ...job };

/** A short fingerprint of one check's code (or of the whole checks file): it changes when the check's rules change. */
function ruleVersion(id) {
  try {
    const src = fs.readFileSync(path.join(HERE, 'live-checks.mjs'), 'utf8');
    let part = src;
    if (id !== '*') {
      const i = src.indexOf("id: '" + id + "'");
      const j = i < 0 ? -1 : src.indexOf("\n  {\n    id: '", i + 1);
      part = i < 0 ? '' : src.slice(i, j < 0 ? undefined : j);
    }
    return crypto.createHash('sha1').update(part).digest('hex').slice(0, 8);
  } catch { return ''; }
}

function save(kind, data) {
  fs.mkdirSync(LIVE_DIR, { recursive: true });
  const at = new Date().toISOString();
  const file = `${at.replace(/[-:]/g, '').replace(/\..*/, '')}-${kind}.json`;
  fs.writeFileSync(path.join(LIVE_DIR, file), JSON.stringify({ kind, at, ...data }, null, 1));
  return file;
}
export function lastOf(kind) {
  try {
    const f = fs.readdirSync(LIVE_DIR).filter((x) => x.endsWith(`-${kind}.json`)).sort().pop();
    return f ? JSON.parse(fs.readFileSync(path.join(LIVE_DIR, f), 'utf8')) : null;
  } catch { return null; }
}
export function liveStatus() {
  const c = lastOf('checks');
  return { token: tokenPresent(), appId: APP_ID, job: liveJob(), connection: lastOf('connection'), checksList: CHECKS.map((x) => ({ id: x.id, title: x.title, reads: x.reads, since: x.since || '' })), lastChecks: c && { at: c.at, since: c.since, summary: c.summary, stats: c.stats }, lastInventory: (() => { const i = lastOf('inventory'); return i && { at: i.at, summary: i.summary }; })() };
}

/** Connection test + measurements, in the background. Poll liveJob(). */
export function startConnectionTest() {
  if (job?.running) throw Object.assign(new Error('A live check is already running.'), { status: 409 });
  const s = liveSession(); // throws if there is no token
  session = s;
  job = { running: true, kind: 'connection', startedAt: new Date().toISOString(), step: 'Connecting', steps: [], stats: s.stats };
  const step = (ok, title, detail) => { job.steps.push({ ok, title, detail }); };
  (async () => {
    const out = { steps: job.steps, sizes: {}, timing: {} };
    try {
      job.step = 'Reading one setting';
      try { const n = await s.count('AppSettings'); if (!Number.isFinite(n)) throw new Error('the answer had no count in it'); step(true, 'The token can read the live app', `AppSettings: ${n} record(s), counted without reading them.`); }
      catch (e) { step(false, 'The token could not read the live app', e.message); throw e; }
      try { const p = await s.page('AppSettings', { fields: ['id'], limit: 1 }); const okId = p.items.length > 0 && Boolean(p.items[0]?.id); step(okId, okId ? 'Listing works (ids only)' : 'Listing returned no ids', `${p.items.length} record(s) read, fields: ${p.items[0] ? Object.keys(p.items[0]).join(', ') : 'none'}; answer format: ${p.raw ? p.raw.join(', ') : 'a list'}.`); out.format = p.raw; out.fieldsBack = p.items[0] ? Object.keys(p.items[0]) : []; }
      catch (e) { step(false, 'Listing failed', e.message); }
      job.step = 'Checking that the token cannot change anything';
      const ro = await s.proveReadOnly('AppSettings');
      out.readOnly = ro;
      if (ro.refused) step(true, 'Read-only confirmed: a change was refused', `Base44 answered ${ro.status} to a change request (for a record that does not exist, with no changes in it).`);
      else if (ro.status === 404) step(true, 'Read-only: not proven, no change possible either', 'Base44 answered 404 (record not found) before checking permission, so this test cannot prove the token is read-only. The token was created as Read-only in Base44; nothing was changed.');
      else step(false, 'Read-only NOT confirmed', `Base44 answered ${ro.status ?? '?'} (${ro.message || ''}). Check the token in Base44: Permission should be Read-only.`);
      job.step = 'Measuring how much data there is';
      for (const e of SIZE_ENTITIES) {
        try { const n = await s.count(e); out.sizes[e] = Number.isFinite(n) ? n : { error: 'no count in the answer' }; } catch (err) { out.sizes[e] = { error: err.message }; }
      }
      const readable = Object.values(out.sizes).filter((v) => Number.isFinite(v)).length;
      step(readable === SIZE_ENTITIES.length, `Sizes measured (counts only): ${readable} of ${SIZE_ENTITIES.length} data types readable`, Object.entries(out.sizes).map(([k, v]) => `${k}: ${Number.isFinite(v) ? v : 'not readable (' + String(v?.error || 'no count').slice(0, 80) + ')'}`).join(' · '));
      job.step = 'Timing one page of lead ids';
      const t0 = Date.now(); const before = s.stats.ms;
      try {
        const p = await s.page('Lead', { fields: ['id', 'created_date'], limit: 200, sort: '-created_date' });
        const ms = s.stats.ms - before;
        out.timing = { page_size: 200, got: p.items.length, request_ms: ms, wall_ms: Date.now() - t0, paged: Boolean(p.cursor) };
        const leads = typeof out.sizes.Lead === 'number' ? out.sizes.Lead : 0;
        const pages = Math.max(1, Math.ceil(leads / 200));
        out.timing.full_read_leads_s = Math.round((pages * (ms + 600)) / 1000);
        step(p.items.length > 0 || leads === 0, 'Read speed measured', `One page of ${p.items.length} lead ids took ${ms} ms. Reading every lead (${leads}) would take about ${out.timing.full_read_leads_s} s in ${pages} request(s).`);
      } catch (e) { step(false, 'Read speed could not be measured', e.message); }
      out.ok = job.steps.every((x) => x.ok);
    } catch (err) {
      out.ok = false; out.error = err.message;
    } finally {
      out.stats = { requests: s.stats.requests, records_read: s.stats.records, kb: Math.round(s.stats.bytes / 1024), seconds: Math.round(s.stats.ms / 100) / 10, slowdowns: s.stats.waits };
      save('connection', out);
      job = { ...job, running: false, step: '', result: out, finishedAt: new Date().toISOString() };
    }
  })();
  return liveJob();
}
/** Run the live checks (all, or `ids`), optionally only records from `since` (YYYY-MM-DD). */
export function startChecks({ since = '', ids = null, full = false } = {}) {
  if (job?.running) throw Object.assign(new Error('A live check is already running.'), { status: 409 });
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw Object.assign(new Error('The from date must look like 2026-01-31.'), { status: 400 });
  const s = liveSession();
  session = s;
  job = { running: true, kind: 'checks', startedAt: new Date().toISOString(), step: 'Starting', steps: [], stats: s.stats, since };
  (async () => {
    const out = { since };
    try {
      out.checks = await runChecks(s, { since, ids, full, onStep: (t) => { job.step = t; } });
      out.reads = out.checks.reads || [];
      for (const c of out.checks) c.rules = ruleVersion(c.id);
      out.rules = ruleVersion('*');
      out.ok = out.checks.every((c) => c.status !== 'error');
      if (s.stats.stopped) out.stopped = true;
    } catch (err) { out.ok = false; out.error = err.message; out.checks = out.checks || []; }
    finally {
      out.stats = { requests: s.stats.requests, records_read: s.stats.records, kb: Math.round(s.stats.bytes / 1024), seconds: Math.round(s.stats.ms / 100) / 10, slowdowns: s.stats.waits };
      out.summary = { checks: out.checks.length, failing: out.checks.filter((c) => c.status === 'fail').length, problems: out.checks.reduce((n, c) => n + (c.failed || 0), 0), notes: out.checks.reduce((n, c) => n + (c.info || 0), 0), errors: out.checks.filter((c) => c.status === 'error').length, passing: out.checks.filter((c) => c.status === 'pass').length };
      save(ids ? 'checkpart' : 'checks', out);
      job = { ...job, running: false, step: '', result: { ...out, checks: undefined }, finishedAt: new Date().toISOString() };
    }
  })();
  return liveJob();
}
// ------------------------------------------------------------------ 📜 job flow (one job, start to finish)
const FLOW_DIR = path.join(LIVE_DIR, 'flows');
const flowKey = (w) => (w.quoteId ? `q-${w.quoteId}` : w.leadId ? `l-${w.leadId}` : w.quoteNumber ? `qn-${w.quoteNumber}` : `ln-${w.leadNumber}`).replace(/[^\w-]/g, '_');
function cleanWant(b) {
  const w = {};
  if (/^[a-f0-9]{24}$/i.test(b.quoteId || '')) w.quoteId = b.quoteId;
  else if (/^[a-f0-9]{24}$/i.test(b.leadId || '')) w.leadId = b.leadId;
  else if (/^[\w.-]{2,40}$/.test(b.number || '')) { if (/^\d+$/.test(b.number)) w.leadNumber = b.number; else w.quoteNumber = b.number; }
  if (!Object.keys(w).length) throw Object.assign(new Error('Give a quote number (e.g. TC-701836392-2), a lead number, or a record id.'), { status: 400 });
  return w;
}
/** A saved flow for this job, if it was built before. */
export function savedFlow(b) {
  try { return JSON.parse(fs.readFileSync(path.join(FLOW_DIR, flowKey(cleanWant(b)) + '.json'), 'utf8')); } catch { return null; }
}
/** Build (or rebuild) the flow of one job from live, in the background. */
export function startFlow(b) {
  if (job?.running) throw Object.assign(new Error('A live check is already running. Wait for it, or stop it.'), { status: 409 });
  const want = cleanWant(b);
  const s = liveSession();
  session = s;
  job = { running: true, kind: 'flow', want, startedAt: new Date().toISOString(), step: 'Finding the job', steps: [], stats: s.stats };
  (async () => {
    let flow = null, error = null;
    try {
      flow = await buildJobFlow(liveSource(s), want, (stage, x) => { job.step = x?.entity ? `Reading ${x.entity}` : 'Reading the lead'; job.stage = stage; });
      flow.at = new Date().toISOString();
      flow.stats = { requests: s.stats.requests, records_read: s.stats.records, kb: Math.round(s.stats.bytes / 1024), seconds: Math.round(s.stats.ms / 100) / 10 };
      fs.mkdirSync(FLOW_DIR, { recursive: true });
      fs.writeFileSync(path.join(FLOW_DIR, flowKey(want) + '.json'), JSON.stringify(flow));
      if (flow.ids.quote_id) fs.writeFileSync(path.join(FLOW_DIR, flowKey({ quoteId: flow.ids.quote_id }) + '.json'), JSON.stringify(flow)); // same job, found by quote too
    } catch (err) { error = err.message; }
    job = { ...job, running: false, step: '', result: { flow, error }, finishedAt: new Date().toISOString() };
  })();
  return liveJob();
}

// ------------------------------------------------------------------ 📦 inventory: how much data of each kind is on live
const ENTITY_DIR = path.resolve(HERE, '..', '..', 'repo', 'base44', 'entities');
function entityNames() { try { return fs.readdirSync(ENTITY_DIR).filter((f) => f.endsWith('.jsonc')).map((f) => f.slice(0, -6)).sort(); } catch { return []; } }
// Kinds a check reads only in part (so their records are not counted as "checked").
const PARTIAL = { EmailLog: 'last 90 days only', MaterialLineItem: 'items of $0 orders only', User: 'not readable with the token' };
/** Which checks / the job flow read each kind of data: real entity names from each check's "reads" text. */
function coverage() {
  const names = new Set(entityNames()), cov = {};
  for (const c of CHECKS) for (const e of new Set(String(c.reads || '').match(/[A-Z][A-Za-z0-9]+/g) || [])) if (names.has(e)) (cov[e] ||= { checks: [], flow: false }).checks.push(c.title);
  for (const e of Object.keys(FLOW_READS)) (cov[e] ||= { checks: [], flow: false }).flow = true;
  for (const [e, why] of Object.entries(PARTIAL)) if (cov[e]) cov[e].partial = why;
  return cov;
}
/** Coverage is worked out from the CURRENT checks each time the inventory is shown (not frozen at counting time). */
function withCoverage(out) {
  if (!out?.rows) return out;
  const cov = coverage();
  const rows = out.rows.map((r) => ({ ...r, checks: cov[r.entity]?.checks || [], flow: Boolean(cov[r.entity]?.flow), partial: cov[r.entity]?.partial || '' }));
  const full = rows.filter((r) => r.checks.length && !r.partial);
  const summary = { ...(out.summary || {}), kinds: rows.length, kinds_checked: rows.filter((r) => r.checks.length).length, kinds_partial: rows.filter((r) => r.checks.length && r.partial).length, records_checked: full.reduce((a, r) => a + (r.count || 0), 0), kinds_in_flow: rows.filter((r) => r.flow).length };
  return { ...out, rows, summary };
}
/** Count the records of every kind of data on live (counts only, one request per kind). */
export function startInventory() {
  if (job?.running) throw Object.assign(new Error('A live check is already running.'), { status: 409 });
  const names = entityNames();
  if (!names.length) throw Object.assign(new Error('The list of data types (repo/base44/entities) was not found.'), { status: 500 });
  const s = liveSession();
  session = s;
  job = { running: true, kind: 'inventory', startedAt: new Date().toISOString(), step: 'Counting', steps: [], stats: s.stats, total: names.length, done: 0 };
  (async () => {
    const cov = coverage(), rows = [];
    let error = null;
    try {
      for (const e of names) {
        job.step = `Counting ${e} (${job.done + 1} of ${names.length})`;
        let n = null, err = null;
        try { n = await s.count(e); if (!Number.isFinite(n)) { err = 'no count in the answer'; n = null; } } catch (x) { if (x.stopped || x.limit) throw x; err = x.message.slice(0, 120); }
        rows.push({ entity: e, count: n, error: err, checks: cov[e]?.checks || [], flow: Boolean(cov[e]?.flow) });
        job.done += 1;
      }
    } catch (x) { error = x.message; }
    const out = { rows, error, stats: { requests: s.stats.requests, kb: Math.round(s.stats.bytes / 1024), seconds: Math.round(s.stats.ms / 100) / 10 } };
    const total = rows.reduce((a, r) => a + (r.count || 0), 0), byChecks = rows.filter((r) => r.checks.length).reduce((a, r) => a + (r.count || 0), 0);
    out.summary = { kinds: rows.length, records: total, kinds_checked: rows.filter((r) => r.checks.length).length, records_checked: byChecks, kinds_in_flow: rows.filter((r) => r.flow).length, unreadable: rows.filter((r) => r.error).length };
    save('inventory', out);
    job = { ...job, running: false, step: '', result: { summary: out.summary, error }, finishedAt: new Date().toISOString() };
  })();
  return liveJob();
}
export function lastInventory() { return withCoverage(lastOf('inventory')); }

/** The latest saved checks run (with every row), or null, plus each check's history over earlier runs. */
export function lastChecks() {
  const last = lastOf('checks');
  if (!last) return null;
  let files = [];
  try { files = fs.readdirSync(LIVE_DIR).filter((x) => x.endsWith('-checks.json')).sort().slice(-12); } catch { /* none */ }
  const runs = [];
  for (const f of files) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(LIVE_DIR, f), 'utf8'));
      if (r.since) continue; // a run with a from date read less: not comparable
      runs.push({ at: r.at, rules: r.rules || '', checks: Object.fromEntries((r.checks || []).map((c) => [c.id, { status: c.status, failed: c.failed ?? null, info: c.info ?? null, rules: c.rules || '' }])) });
    } catch { /* skip unreadable */ }
  }
  for (const c of last.checks || []) {
    c.history = runs.filter((r) => r.checks[c.id]).map((r) => ({ at: r.at, failed: r.checks[c.id].failed, status: r.checks[c.id].status, rules: r.checks[c.id].rules || r.rules }));
  }
  return last;
}

/** Stop the run in progress after the current request. */
export function stopLive() { if (job?.running && session) { session.stop(); job.step = 'Stopping…'; } }
