// Stage kit: what every stage test file (lab/stages/*.mjs) uses.
//
// A stage file default-exports:
//   {
//     key: 'quotes', order: 2, name: 'Site visit & Quote',
//     blurb: 'one sentence: what this stage of the app does',
//     appPath: '/quotes',                     // page to open in the app at :5173
//     cases: [{
//       id: 'Q01', area: 'group heading', title: 'short title',
//       plain: 'what the issue is, in plain words',
//       why: 'why it matters to the business',
//       see: 'what to look for in the app after Reproduce',
//       appPath: '/quotes',                   // optional, overrides the stage's
//       sonnet: false,                        // true only if it calls Claude Sonnet
//       async run(t) { ...; return t.result({...}) },
//     }],
//   }
//
// run(t) gets a fresh, empty test database with the standard setup (stores,
// reps, lead types; see actions.setupBasics) and returns t.result({...}).
// Nothing reaches the live system: every outside call (email, SMS, Stripe,
// SharePoint, Vapi, Outlook, ...) is blocked and logged in dev_outbox.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachFlow } from './flows/index.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../repo');
export const RESULT = {
  YES: 'Reproduced',            // problem confirmed
  NO: 'Not reproduced',         // works correctly
  CONFIRM: 'Behaviour to confirm', // works as built, owner decides the rule
  INFO: 'Observation',          // worth knowing
  LIVE: 'Needs a live check',   // depends on Base44 itself
};

// ------------------------------------------------------------------ reading the app's code
// Tests show the code behind a result ("Why it happens: the code"). The code under test
// changes (fixes pulled from GitHub), so a pointer into it can go out of date. That must
// never stop a test: the verdict comes from running the app. An out-of-date pointer is
// shown as such and recorded ("code drift") so the page and the release comparison can
// list it as "test needs updating", separate from real failures.
let drift = [];
/** Forget recorded drift (start of a test). */
export function driftStart() { drift = []; }
/** The drift recorded since driftStart(), de-duplicated. */
export function driftTake() { const seen = new Set(); const out = drift.filter((d) => { const k = d.file + '|' + d.what; if (seen.has(k)) return false; seen.add(k); return true; }); drift = []; return out; }
const noteDrift = (file, what) => { drift.push({ file, what: String(what).slice(0, 200) }); };
const readLines = (file) => {
  try { return fs.readFileSync(path.join(REPO, file), 'utf8').split(/\r?\n/); } catch { return null; }
};
const moved = (file, says, why) => ({ file, from: 0, to: 0, says, moved: true, text: `(This code has changed since the test was written: ${why}. The result above still comes from running the app; only this excerpt is out of date.)` });

/** Lines `from`..`to` (1-based, inclusive) of a repo file, for the "what the code does" panel. */
export function codeAt(file, from, to, says = '') {
  const lines = readLines(file);
  if (!lines) { noteDrift(file, 'file not found'); return moved(file, says, `the file ${file} is not in this version`); }
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > lines.length) { noteDrift(file, `lines ${from}-${to} not found`); return moved(file, says, `lines ${from}–${to} are not in ${file}`); }
  const a = Math.max(1, from), b = Math.min(lines.length, to);
  return { file, from: a, to: b, says, text: lines.slice(a - 1, b).join('\n') };
}

/** Line numbers (1-based) in a repo file that match a regex, to find code without guessing numbers. */
export function findLines(file, re) {
  const lines = readLines(file);
  if (!lines) { noteDrift(file, 'file not found'); return []; }
  const out = [];
  lines.forEach((l, i) => { if (re.test(l)) out.push(i + 1); });
  return out;
}

/**
 * Excerpt around the first line matching `re`: `before` lines above, `after` below.
 * If the line is gone (the code changed), returns an "out of date" excerpt instead of
 * failing, and records the drift.
 */
export function snip(file, re, before, after, says = '') {
  const lines = readLines(file);
  if (!lines) { noteDrift(file, 'file not found'); return moved(file, says, `the file ${file} is not in this version`); }
  const i = lines.findIndex((l) => re.test(l));
  if (i < 0) { noteDrift(file, `no line matching ${re}`); return moved(file, says, `no line in ${file} matches ${re} any more`); }
  return codeAt(file, i + 1 - before, i + 1 + after, says);
}

/** Read a repo file as text; '' (and drift recorded) if it is gone. */
export function readCode(file) {
  const lines = readLines(file);
  if (!lines) { noteDrift(file, 'file not found'); return ''; }
  return lines.join('\n');
}
/** Note that a code fact a test relies on was not found (for checks that read code text directly). */
export function codeMissing(file, what) { noteDrift(file, what); }

/** A workflow (automation) config from repo/base44/workflows, by its file name without .jsonc. */
export function workflow(name) {
  const file = path.join(REPO, 'base44/workflows', `${name}.jsonc`);
  const raw = fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const wf = JSON.parse(raw);
  const steps = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.call === 'invoke_backend_function' && o.with?.function_name) steps.push({ function_name: o.with.function_name, args: o.with.args ?? {} });
    for (const v of Object.values(o)) walk(v);
  };
  walk(wf.definition);
  return { name: wf.name, description: wf.description, trigger: wf.trigger, condition: wf.trigger?.condition || null, steps, file: `base44/workflows/${name}.jsonc` };
}

// Replace "${ .trigger.a.b }" (and "${ .trigger.a.b // default }") in a workflow's args.
function fill(tpl, trig) {
  if (typeof tpl === 'string') {
    const m = tpl.match(/^\$\{\s*\.trigger((?:\.[\w]+)+)\s*(?:\/\/\s*(.+?))?\s*\}$/);
    if (m) {
      let v = trig;
      for (const k of m[1].slice(1).split('.')) v = v?.[k];
      if (v == null && m[2] != null) { try { v = JSON.parse(m[2]); } catch { v = m[2]; } }
      return v;
    }
    if (/\$\{/.test(tpl)) return { __unsupported_expression: tpl };
    return tpl;
  }
  if (Array.isArray(tpl)) return tpl.map((x) => fill(x, trig));
  if (tpl && typeof tpl === 'object') return Object.fromEntries(Object.entries(tpl).map(([k, v]) => [k, fill(v, trig)]));
  return tpl;
}

export function createKit(A, platform) {
  const svc = () => platform.env.anonymousClient.asServiceRole.entities;

  async function userId(email) {
    const { rows } = await platform.pool.query("SELECT id FROM public.records WHERE entity = 'User' AND lower(data->>'email') = lower($1)", [email]);
    return rows[0]?.id || null;
  }

  /** Create (or reuse) a test user. role: admin | user | sales_manager | ...; extra fields merged in. */
  async function user(email, role = 'user', extra = {}) {
    const id = await userId(email);
    if (id) {
      if (Object.keys(extra).length || role) await platform.store.patch('User', id, { role, ...extra });
      return { id, email };
    }
    const u = await platform.store.insert('User', {
      email, full_name: extra.full_name || email.split('@')[0], role, language: 'en', available_roles: [], managed_regions: [], is_active: true, created_by: null, ...extra,
    });
    return { id: u.id, email };
  }

  // Runs once, right before the test's first call into the app (used for the "before" pictures).
  let firstCallHook = null;
  async function invoke(name, payload, authorization) {
    if (firstCallHook) { const h = firstCallHook; firstCallHook = null; await h(); }
    const before = await platform.maxSeq();
    const res = await platform.runner.call(name, { authorization, body: JSON.stringify(payload ?? {}) });
    const text = await res.text();
    await platform.env.flush().catch(() => {});
    if (!authorization) await platform.stampServiceCreated(before);
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 2000) }; }
    return { status: res.status, json };
  }

  return {
    A, platform, svc, codeAt, findLines, snip, readCode, codeMissing, workflow, ...RESULT,
    /** fn runs once, right before the next call into the app (null clears it). */
    setFirstCallHook(fn) { firstCallHook = fn; },
    hasFirstCallHook: () => Boolean(firstCallHook),

    /** Call a backend function with no user (as an outside webhook would). */
    call: (name, payload) => invoke(name, payload, null),
    /** Call a backend function as the automation service account (as Base44 automations do). */
    async callAsService(name, payload) { const s = await platform.ensureServiceUser(); return invoke(name, payload, platform.authFor(s.id)); },
    /** Call a backend function as a signed-in user (creates the user if needed). */
    async callAs(email, name, payload, role = 'user') { const u = await user(email, role); return invoke(name, payload, platform.authFor(u.id)); },

    /**
     * Fire an automation the way Base44 would: build the trigger payload, fill the
     * workflow's args from it, and call each backend function it invokes, as the
     * no signed-in user (pass ev.as = 'service' to call as the automation service
     * account instead; which one Base44 does for workflows is not known). Calls a
     * function makes to other functions still run as the service account. The workflow's trigger CONDITION is not evaluated here;
     * the test decides whether it applies (and should say so in its steps).
     * @param {string} name  workflow file name without .jsonc
     * @param {{type?: string, entity_name?: string, entity_id?: string, data?: object, old_data?: object}} ev
     */
    async fire(name, ev = {}) {
      const wf = workflow(name);
      const trig = {
        type: ev.type || wf.trigger?.config?.events?.[0] || 'update',
        event_type: ev.type || wf.trigger?.config?.events?.[0] || 'update',
        entity_name: ev.entity_name || wf.trigger?.config?.entity_name || null,
        entity_id: ev.entity_id || ev.data?.id || null,
        data: ev.data || null, old_data: ev.old_data || null,
        changed_fields: ev.changed_fields || null,
        event: { type: ev.type || 'update', entity_name: ev.entity_name || wf.trigger?.config?.entity_name, entity_id: ev.entity_id || ev.data?.id },
      };
      // shown live while "Run this test" runs
      this.say?.(`The automation “${wf.name}” fires.`);
      const runs = [];
      for (const s of wf.steps) {
        const args = fill(s.args, trig);
        // Entity automations also receive the event + record (Base44 standard payload).
        const payload = { ...(args && typeof args === 'object' ? args : {}), ...(Object.keys(args || {}).length ? {} : { event: trig.event, data: trig.data, old_data: trig.old_data }) };
        // args_as_configured: what the workflow file says; whether Base44 adds the event to an empty args object is not known (see Leads H19).
        runs.push({ function_name: s.function_name, args_as_configured: s.args, args: payload, ...(ev.as === 'service' ? await this.callAsService(s.function_name, payload) : await invoke(s.function_name, payload, null)) });
      }
      return { workflow: wf.name, condition: wf.condition, runs };
    },

    user, userId,

    /** Answer the app's AI calls (Core.InvokeLLM) for this case: fn(args) => answer object. Reset after each case. */
    aiAnswer(fn) { platform.setAiHandler(fn); },
    /** AI calls made since the case started: [{prompt, answer}] */
    aiCalls() { return platform.aiLogSince(this._aiMark ?? null).filter((c) => c.mode === 'stage-test'); },

    /** Snapshot point: compare later with since(). */
    mark: () => A.mark(),
    /** What changed since mark(): { created: {Entity: [records]}, emails: [{to, cc, subject}], outbox: [...] } (records include updated ones). */
    since: (m) => A.since(m),

    /** Write fields straight into a stored record, e.g. to back-date created_date/updated_date (the SDK cannot set them). */
    async setFields(entity, id, fields) { await platform.pool.query('UPDATE public.records SET data = data || $3::jsonb WHERE entity = $1 AND id = $2', [entity, String(id), JSON.stringify(fields)]); },

    async get(entity, id) { const { rows } = await platform.pool.query('SELECT data FROM public.records WHERE entity = $1 AND id = $2', [entity, String(id)]); return rows[0]?.data || null; },
    async all(entity) { const { rows } = await platform.pool.query('SELECT data FROM public.records WHERE entity = $1 ORDER BY seq', [entity]); return rows.map((r) => r.data); },

    /** Pick only some fields of a record (for evidence and tables). */
    pick(r, keys) { return Object.fromEntries(keys.filter((k) => r && r[k] !== undefined).map((k) => [k, r[k]])); },

    /**
     * The result shown on the page. Fields:
     *   result   one of t.YES / t.NO / t.CONFIRM / t.INFO / t.LIVE
     *   title    one-line statement of what happened (optional; the case title is used otherwise)
     *   steps    [what the test did, step by step]
     *   expected what should happen
     *   observed what actually happened, with the real values
     *   code     { says: 'what the code does, in plain words', excerpts: [codeAt(...)] }
     *   table    optional { title, columns: [[key, label]], rows: [{...}], highlight: [keys] }
     *   where, related, note, evidence
     */
    result(r) { return r; },
  };
}

/** Run the cases of one stage (or only `ids`). Each case gets an empty test database with the standard setup. */
export async function runStage(stage, A, platform, { ids = null, resetAfter = true, withSonnet = false, log = () => {}, snap = null, say = null } = {}) {
  const t = createKit(A, platform);
  // t.snap(label, appPath?): a picture of the app part-way through (only when Reproduce asks for pictures).
  // caption: one plain sentence shown under the picture.
  t.snap = async (label, appPath, caption) => { if (snap) await snap(label, appPath, caption); };
  // t.say(text): one plain sentence about what is happening now, shown live while "Run this test" runs.
  t.say = (text, extra) => { if (say) say(String(text), extra); };
  const out = [];
  for (const c of stage.cases) {
    if (ids && !ids.includes(c.id)) continue;
    if (c.sonnet && !withSonnet) continue;
    await A.clearTestData();
    await A.setupBasics();
    // "Before" pictures: right before the test's first call into the app, so the records
    // the test sets up (quote, order...) already exist. A test that never calls the app gets none.
    t.setFirstCallHook(snap ? () => snap('before') : null);
    const m = await A.mark();
    const started = Date.now();
    t._aiMark = platform.aiLogMark(); // AI calls of this case only
    let r;
    driftStart();
    try {
      r = await c.run(t);
      if (!r || !r.result) throw new Error('the test returned no result');
    } catch (err) {
      r = { result: 'Test error', observed: String(err?.stack || err).slice(0, 1500), steps: [], expected: '' };
    }
    const codeDrift = driftTake();
    if (codeDrift.length) r.codeDrift = codeDrift; // pointers into the app code that are out of date
    t.setFirstCallHook(null);
    platform.setAiHandler(null);
    const d = await A.since(m).catch(() => ({ emails: [], created: {} }));
    r = {
      id: c.id, area: c.area, stage: stage.key, title: r.title || c.title,
      ms: Date.now() - started,
      sent: d.emails, // emails the app tried to send (blocked)
      touched: Object.fromEntries(Object.entries(d.created || {}).map(([k, v]) => [k, v.length])),
      ...r,
    };
    await attachFlow(stage.key, r, c);
    out.push(r);
    log(`[stage ${stage.key}] ${c.id} ${r.result}: ${c.title}`);
  }
  if (resetAfter) { await A.clearTestData(); await A.setupBasics(); }
  return out;
}

/** Catalog without the run functions (for the page). */
export function catalogOf(stage) {
  return { key: stage.key, order: stage.order, name: stage.name, blurb: stage.blurb, appPath: stage.appPath || '/', cases: stage.cases.map(({ run, ...c }) => ({ appPath: stage.appPath || '/', ...c })) };
}

/** Load every lab/stages/*.mjs file, sorted by `order`. A file that fails to load is reported, not fatal. */
export async function loadStages(log = () => {}) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stages');
  const stages = [];
  if (!fs.existsSync(dir)) return stages;
  // Main file first (quotes.mjs before quotes-more.mjs), so its cases and name lead.
  const files = fs.readdirSync(dir).filter((x) => x.endsWith('.mjs') && !x.startsWith('_')).sort((a, b) => a.slice(0, -4).localeCompare(b.slice(0, -4)));
  for (const f of files) {
    try {
      const mod = await import(`./stages/${f}?v=${fs.statSync(path.join(dir, f)).mtimeMs}`);
      if (!mod.default?.key) continue;
      // Several files may share a stage key (a big stage split in parts): their cases are joined.
      const same = stages.find((s) => s.key === mod.default.key);
      if (same) {
        const main = (mod.default.name && !same.name) || (mod.default.blurb && !same.blurb) ? mod.default : same;
        const other = main === same ? mod.default : same;
        const merged = { ...other, ...main, cases: [...same.cases, ...mod.default.cases] };
        stages[stages.indexOf(same)] = merged;
      } else stages.push(mod.default);
    } catch (err) { log(`[stages] could not load ${f}: ${err.message}`); }
  }
  // Keep cases of the same area together (parts may each add to an area), in first-seen order.
  for (const s of stages) {
    const order = [...new Set(s.cases.map((c) => c.area))];
    s.cases = order.flatMap((a) => s.cases.filter((c) => c.area === a));
  }
  return stages.sort((a, b) => (a.order || 99) - (b.order || 99));
}
