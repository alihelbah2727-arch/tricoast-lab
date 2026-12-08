// Starts the repo's local Base44 stand-in (repo/server) inside this process,
// pointed at the same local test database, without opening its port. Nothing in
// repo/ is modified: this file only imports it.
//
// What this adds on top, for the tests:
//   - a fake Outlook inbox (Microsoft Graph answers for the app's mailbox calls)
//   - a switchable AI stand-in for Core.InvokeLLM (scripted or Claude Sonnet)
// Every other outside call stays blocked by the local server and is written to
// dev_outbox, exactly as when the app runs with `npm run dev:local`.

import { createRequire } from 'node:module';
import { createLocalServer } from '../../repo/server/app.js';
import { createPostgresStore } from '../../repo/server/store/postgresStore.js';
import { createDevAuth } from '../../repo/server/auth.js';
import { migrate } from '../../repo/server/db/migrate.js';
import { getDatabaseUrl, describeDatabaseUrl, ensureLocalSecret, UPLOADS_DIR } from '../../repo/server/config.js';
import { scriptedAnswer, sonnetAnswer } from './ai.mjs';

const SERVICE_EMAIL = 'service+test-lab@no-reply.base44.local';

// Use the repo's own Postgres driver (same version the local server uses).
const pg = createRequire(new URL('../../repo/server/index.js', import.meta.url))('pg');

export async function startPlatform({ log = () => {} } = {}) {
  // LAB_DB picks another local database on the same server (used to run stage
  // tests side by side). The connection details are never printed.
  let url = getDatabaseUrl();
  if (url && process.env.LAB_DB) { const u = new URL(url); u.pathname = '/' + process.env.LAB_DB; url = u.toString(); }
  if (!url) throw new Error('DATABASE_URL is missing from repo/.env.local');
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    throw new Error(`Cannot reach the test database at ${describeDatabaseUrl(url)} (${err.message}). Start it with tools\\start-postgres.cmd.`);
  }
  await migrate({ pool, schema: 'public' });
  const auth = createDevAuth({ password: ensureLocalSecret('DEV_LOGIN_PASSWORD', 12), secret: ensureLocalSecret('DEV_SESSION_SECRET', 32) });
  const store = createPostgresStore({ pool, schema: 'public' });
  const app = createLocalServer({
    store, pool, schema: 'public',
    auth,
    appId: 'local',
    publicBaseUrl: 'http://127.0.0.1:8787',
    uploadsDir: UPLOADS_DIR,
    secrets: {},
    logRequests: false,
    log,
  });
  const { env, runner } = app;

  // ---- fake Outlook inbox
  const inbox = new Map();
  env.onFetch(/graph\.microsoft\.com/, (req) => {
    const p = decodeURIComponent(new URL(req.url).pathname);
    let m;
    if ((m = p.match(/\/me\/messages\/([^/]+)\/attachments\/([^/]+)\/\$value$/))) return { status: 404, body: 'no attachment' };
    if ((m = p.match(/\/me\/messages\/([^/]+)\/attachments$/))) return { json: { value: [] } };
    if ((m = p.match(/\/me\/messages\/([^/]+)$/))) {
      const msg = inbox.get(m[1]);
      return msg ? { json: msg } : { status: 404, body: 'message not found' };
    }
    if (/mailFolders\/inbox\/messages$/.test(p)) {
      return { json: { value: [...inbox.values()].map(({ id, subject, from, receivedDateTime }) => ({ id, subject, from, receivedDateTime })) } };
    }
    if (/\/me\/messages\/[^/]+\/(move|copy)$/.test(p) || req.method === 'PATCH') return { json: {} };
    return { status: 400, body: `test lab: unexpected Graph call ${req.method} ${p}` };
  });

  // ---- live-like platform behaviour (both proven by a live lead record):
  //  1. Automations act as the app's service account. On live, a function called
  //     from an automation (e.g. generateLeadNumber from the email reader) sees
  //     that account as the logged-in user, so the lead gets a number. The local
  //     stand-in has no such user, so those calls fail as "not logged in".
  //  2. Records created by automations carry created_by = service+…@no-reply,
  //     which the Leads page uses for its "Automated" origin badge.
  const live = { serviceIdentity: true };
  let serviceUser = null;
  async function ensureServiceUser() {
    const { rows } = await pool.query("SELECT id, data FROM public.records WHERE entity = 'User' AND data->>'email' = $1", [SERVICE_EMAIL]);
    if (rows[0]) { serviceUser = { id: rows[0].id, email: SERVICE_EMAIL }; return serviceUser; }
    const u = await store.insert('User', {
      email: SERVICE_EMAIL, full_name: 'Automation (test lab service account)', role: 'service',
      region: null, language: 'en', available_roles: [], managed_regions: [], created_by: null,
    });
    serviceUser = { id: u.id, email: SERVICE_EMAIL };
    return serviceUser;
  }
  await ensureServiceUser();
  // Coverage: every backend function a test runs, directly or from inside another function.
  const called = new Set();
  const originalCall = runner.call;
  // "Run this test" follows the run live: callHook runs after every call a test makes into the app
  // (not the calls functions make to each other), once the call's writes are stored.
  let callHook = null;
  runner.call = async (name, opts) => {
    called.add(name);
    const res = await originalCall(name, opts);
    if (callHook) {
      try { await env.flush().catch(() => {}); await callHook({ name, status: res.status, authorization: opts?.authorization || null }); } catch { /* following a run never breaks it */ }
    }
    return res;
  };
  /** Who a call was made as, in plain words: no login, an automation, or a user with a role. */
  async function whoIs(authorization) {
    if (!authorization) return 'with no login';
    const id = auth.verify(String(authorization).replace(/^Bearer\s+/i, ''));
    if (!id) return 'with an invalid login';
    if (serviceUser && String(id) === String(serviceUser.id)) return 'by an automation';
    const { rows } = await pool.query("SELECT data->>'email' e, data->>'role' r FROM public.records WHERE entity = 'User' AND id = $1", [String(id)]);
    const ROLE = { user: 'sales rep', admin: 'admin', finance: 'finance', scheduling: 'scheduling', project_manager: 'project manager', po_orderer: 'purchasing', sales_manager: 'sales manager', subcontractor: 'subcontractor', contract_admin: 'contract admin', data_admin: 'data admin' };
    return rows[0] ? `as ${ROLE[rows[0].r] || rows[0].r || 'a user'} (${rows[0].e})` : 'as a signed-in user';
  }
  /** A sign-in token for the LOCAL app (fake data) for one of the fake test accounts, or null. */
  async function localLoginToken(email) {
    const { rows } = await pool.query("SELECT id FROM public.records WHERE entity = 'User' AND lower(data->>'email') = lower($1)", [email]);
    return rows[0] ? auth.mint(rows[0].id) : null;
  }
  const originalInvoker = env.realInvoker;
  env.realInvoker = (target, payload, scope) => {
    called.add(target);
    const s = (!scope?.userId && live.serviceIdentity && serviceUser) ? { ...scope, userId: serviceUser.id } : scope;
    return originalInvoker(target, payload, s);
  };
  async function maxSeq() {
    const { rows } = await pool.query('SELECT coalesce(max(seq), 0)::bigint AS s FROM public.records');
    return Number(rows[0].s);
  }
  // Stamp records created since `afterSeq` with no creator as made by the service account.
  async function stampServiceCreated(afterSeq) {
    if (!live.serviceIdentity) return 0;
    const { rowCount } = await pool.query(
      "UPDATE public.records SET data = jsonb_set(data, '{created_by}', to_jsonb($1::text)) WHERE seq > $2 AND entity <> 'User' AND (data->>'created_by') IS NULL",
      [SERVICE_EMAIL, afterSeq],
    );
    return rowCount;
  }

  // ---- AI stand-in, set per run
  let ai = { mode: 'scripted', behaviour: 'perfect', fields: {} };
  // Scripted answers per email, keyed by subject (several emails can sit in the inbox).
  const scriptedBySubject = new Map();
  const aiCalls = [];
  // Every AI call, kept (not consumed) so a scenario can show what the AI saw.
  const aiLog = [];
  // A stage test can answer AI calls itself (null = the lead-email stand-in below).
  let aiHandler = null;
  env.onIntegration('Core.InvokeLLM', async (args) => {
    if (aiHandler) {
      const call = { at: new Date().toISOString(), mode: 'stage-test', prompt: args.prompt, schema: args.response_json_schema || null };
      aiCalls.push(call); aiLog.push(call);
      call.answer = await aiHandler(args);
      return call.answer;
    }
    const call = { at: new Date().toISOString(), mode: ai.mode, prompt: args.prompt, schema: args.response_json_schema || null };
    aiCalls.push(call);
    aiLog.push(call);
    if (aiLog.length > 500) aiLog.splice(0, aiLog.length - 500);
    const subject = (String(args.prompt || '').match(/Email Subject: ([^\n]*)/) || [])[1];
    const perEmail = subject ? scriptedBySubject.get(subject.trim()) : null;
    if (perEmail) call.subject = subject.trim();
    if ((perEmail?.mode || ai.mode) === 'sonnet') {
      try {
        const { answer, meta } = await sonnetAnswer(args);
        Object.assign(call, { answer, meta });
        return answer;
      } catch (err) {
        Object.assign(call, { error: err.message, meta: err.meta || null });
        throw err;
      }
    }
    const fields = perEmail?.fields || ai.fields;
    const behaviour = perEmail?.behaviour || ai.behaviour;
    call.mode = 'scripted';
    if (behaviour === 'ai_down') { call.behaviour = behaviour; call.error = 'AI service unavailable (simulated outage)'; throw new Error(call.error); }
    call.answer = { ...scriptedAnswer(fields, behaviour), ...(perEmail?.override || {}) };
    if (perEmail?.override) call.override = perEmail.override;
    call.behaviour = behaviour;
    return call.answer;
  });

  return {
    pool, store, env, runner,
    // Bearer header for calling a function as a given user id (a signed-in user).
    authFor(userId) { return 'Bearer ' + auth.mint(userId); },
    setCallHook(fn) { callHook = typeof fn === 'function' ? fn : null; },
    whoIs,
    localLoginToken,
    get serviceUser() { return serviceUser; },
    coverage: { called, take() { const out = [...called]; called.clear(); return out; } },
    inbox,
    live,
    serviceEmail: SERVICE_EMAIL,
    ensureServiceUser,
    maxSeq,
    stampServiceCreated,
    setAi(next) { ai = { ...ai, ...next }; },
    // Register how the AI should answer for one email (by subject).
    setAiForEmail(subject, how) { scriptedBySubject.set(String(subject).trim(), how); },
    clearAiForEmails() { scriptedBySubject.clear(); },
    setAiHandler(fn) { aiHandler = typeof fn === 'function' ? fn : null; },
    takeAiCalls() { return aiCalls.splice(0); },
    aiLogMark() { return aiLog.length ? aiLog[aiLog.length - 1] : null; },
    aiLogSince(markCall) { const i = markCall ? aiLog.indexOf(markCall) : -1; return aiLog.slice(i + 1); },
    async close() { await pool.end().catch(() => {}); },
  };
}
