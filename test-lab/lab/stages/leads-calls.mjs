// Leads stage, part: AI phone calls (Vapi). Cases V01..V16. The stage name and
// blurb live in leads.mjs (same key; the lab joins the cases).
//
// Nothing here reaches Vapi: every request to api.vapi.ai is answered by the lab's
// network stub ({ id: 'fake-vapi-call-id' }) and kept in the outbox, so "a call was
// placed" below means "the app sent the request that places a call on live".

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = (n) => `base44/functions/${n}/entry.ts`;
const WEBHOOK = F('receiveVapiCallWebhook');
const OUTCOME = F('processLeadCallOutcome');
const PROC = F('processAICallQueue');
const START = F('startLeadQualificationCall');
const RETRY = F('retryFailedLeadCall');
const CANCEL = F('cancelQueuedLeadCall');
const CLEAR = F('clearAICallQueue');
const BULKDEL = F('bulkDeleteAICallQueueRows');
const VBOOK = F('vapiBookAppointment');
const VAVAIL = F('vapiCheckAvailability');
const BOOK = F('bookAICallAppointment');
const TRANSFER = F('transferQualifiedLead');
const DETAILS = F('getAICallDetails');
const REC = F('getAICallRecordingUrl');
const LISTEN = F('getAICallListenUrl');
const SAVESET = F('saveAICallingSettings');
const SAVESTORES = F('saveAICallingStores');
const DASH = F('getAICallingDashboard');
const ANALYTICS = F('getAICallingAnalytics');
const ENQ = F('enqueueLeadForAICall');
const AIC = 'base44/shared/aiCalling.ts';
const ROUTE = 'base44/shared/routeScheduling.ts';
const LOG_ENTITY = 'base44/entities/AICallLog.jsonc';
const QUEUE_ENTITY = 'base44/entities/AICallQueue.jsonc';

// ---- Small helpers for this part (not in the kit) ----

function snip(t, file, re, before, after, label) {
  return t.snip(file, re, before, after, label); // never throws: an out-of-date pointer is shown and recorded (kit.mjs)
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';

const TZ = 'America/Toronto';
const ALL_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** Today's weekday in Toronto, as the app's calling-hours check reads it (Ontario leads). */
const torontoDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, weekday: 'short' }).format(new Date()).toLowerCase().slice(0, 3);
const torontoNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
const notToday = () => ALL_DAYS.filter((d) => d !== torontoDay());
const minsFromNow = (n) => new Date(Date.now() + n * 60000).toISOString();
/** A weekday (Mon-Fri, UTC calendar) at least `n` days ahead, YYYY-MM-DD. */
function weekdayAhead(n) {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + n);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const fmtEmails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).join(', ')}`).join('; ') : 'none');

const LAB_WEBHOOK_SECRET = 'lab-only-vapi-webhook-secret';
/**
 * Placeholder Vapi secrets for the case: the functions refuse to call Vapi (or to
 * accept a webhook) without them; live has the real ones. getAICallRecordingUrl and
 * getAICallListenUrl read process.env (not Base44 secrets), so that is set too.
 */
async function withVapi(t, fn) {
  const env = t.platform.env;
  env.setSecret('VAPI_API_KEY', 'lab-placeholder-not-a-real-key');
  env.setSecret('VAPI_WEBHOOK_SECRET', LAB_WEBHOOK_SECRET);
  const hadEnv = process.env.VAPI_API_KEY;
  process.env.VAPI_API_KEY = 'lab-placeholder-not-a-real-key';
  try { return await fn(); } finally {
    env.setSecret('VAPI_API_KEY', undefined); env.setSecret('VAPI_WEBHOOK_SECRET', undefined);
    if (hadEnv === undefined) delete process.env.VAPI_API_KEY; else process.env.VAPI_API_KEY = hadEnv;
  }
}

/** Call a function with custom headers (t.call cannot pass headers). */
async function rawCall(t, name, { body, headers = {}, authorization = null }) {
  const res = await t.platform.runner.call(name, { body: typeof body === 'string' ? body : JSON.stringify(body), headers, authorization, contentType: 'application/json' });
  const text = await res.text();
  await t.platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 600) }; }
  return { status: res.status, json };
}
/** Post a Vapi webhook event. secret: the x-vapi-secret header value (null = none). */
const postWebhook = (t, event, secret = LAB_WEBHOOK_SECRET) => rawCall(t, 'receiveVapiCallWebhook', { body: event, headers: secret ? { 'x-vapi-secret': secret } : {} });

const vapiReqs = (d) => d.outbox.filter((o) => /api\.vapi\.ai/.test(String(o.payload?.url || '')));
const vapiDials = (d) => vapiReqs(d).filter((o) => /\/call$/.test(String(o.payload.url)) && String(o.payload.method || 'GET').toUpperCase() === 'POST');
const bodyOf = (o) => { try { return JSON.parse(o.payload?.body || '{}'); } catch { return {}; } };
const fmtReq = (o) => `${String(o.payload.method || 'GET').toUpperCase()} ${String(o.payload.url).replace(/\?.*$/, '')}`;

async function settings(t, fields = {}) {
  return t.svc().AICallingSettings.create({ automatic_calling_enabled: false, ...fields });
}
/** Calling allowed all day, every day (so "now" is inside calling hours wherever the test runs). */
const OPEN_HOURS = { calling_days: ALL_DAYS, calling_hours_start: '00:00', calling_hours_end: '23:59' };

async function newLead(t, name, phone, extra = {}) {
  return t.svc().Lead.create({
    customer_name: name, phone, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.test`, status: 'New',
    store_number: '7001', store_name: 'TESTVILLE', region: 'Ontario', renovation_type: 'Bathroom', source: 'Home Depot',
    address: '1 EXAMPLE STREET, TESTVILLE ON', assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', ...extra,
  });
}
async function queueRow(t, lead, extra = {}) {
  return t.svc().AICallQueue.create({
    lead_id: lead.id, customer_name: lead.customer_name, phone: lead.phone, store_number: lead.store_number, region: lead.region,
    renovation_type: lead.renovation_type, assigned_to_email: lead.assigned_to_email, assigned_to_name: lead.assigned_to_name,
    status: 'queued', attempts: 0, max_attempts: 3, scheduled_call_at: minsFromNow(-1), consent_to_call: true, source: 'manual_queue', ...extra,
  });
}
/** A call in progress: queue row locked by `vapiId` and a ringing call log (as startLeadQualificationCall leaves them). */
async function seedCall(t, lead, vapiId, { attempts = 1, max = 3, log = {} } = {}) {
  const q = await queueRow(t, lead, { status: 'calling', attempts, max_attempts: max, locked_by_call_id: vapiId, locked_at: minsFromNow(-2) });
  const l = await t.svc().AICallLog.create({
    lead_id: lead.id, queue_id: q.id, vapi_call_id: vapiId, consultant_email: lead.assigned_to_email, consultant_name: lead.assigned_to_name,
    store_number: lead.store_number, direction: 'outbound', call_status: 'ringing', attempt_number: attempts, start_time: minsFromNow(-2), ...log,
  });
  await t.svc().AICallQueue.update(q.id, { last_call_id: l.id });
  return { q, l };
}
/** Vapi end-of-call event in the "call object carries everything" shape the webhook reads. */
const endEvent = (vapiId, call = {}, type = 'end-of-call-report') => ({ message: { type, call: { id: vapiId, status: 'ended', ...call } } });

// Entity data rules are not enforced by the lab platform: judge them from the entity file.
function entityRule(entity, op) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../repo/base44/entities/${entity}.jsonc`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return j.rls ? j.rls[op] : true;
}
function ruleAllows(rule, user, rec) {
  if (rule === true || rule == null) return true;
  if (rule === false) return false;
  return Object.entries(rule).every(([k, v]) => {
    if (k === '$or') return v.some((r) => ruleAllows(r, user, rec));
    if (k === '$and') return v.every((r) => ruleAllows(r, user, rec));
    if (k === 'user_condition') return Object.entries(v).every(([f, c]) => (c && typeof c === 'object' && c.$in ? c.$in.includes(user[f]) : user[f] === c));
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}
const allows = (role, entity, op, rec, email = 'nobody@example.test', id = 'x') => ruleAllows(entityRule(entity, op), { id, email, role }, rec);

const QCOLS = [['customer_name', 'Customer'], ['status', 'Queue status'], ['attempts', 'Attempts'], ['max_attempts', 'Max'], ['do_not_call', 'Row DNC'], ['scheduled_call_at', 'Next call at'], ['last_outcome', 'Last outcome']];
const qRow = (t, q) => t.pick(q, QCOLS.map((c) => c[0]));

export default {
  key: 'leads', order: 1,
  cases: [
    // ------------------------------------------------------------------ V01
    {
      id: 'V01', area: 'AI phone calls', title: 'Fake AI call results are refused unless they carry the phone service’s secret code',
      plain: 'When a call ends, Vapi (the AI phone service) reports the result to the app (answered, opt-out, transcript). The app only accepts that report when it carries the shared secret. A fake "call ended" report without it is refused and changes nothing.',
      why: 'If anyone on the internet who knows the app’s address — no login needed — could post a call result without the secret, that person could mark customers Do Not Call, fake qualified leads, or flood consultants with alerts.',
      see: 'No change on the lead or the AI Calling page after a refused report.',
      impact: "If this check regressed, anyone on the internet who knows the app’s address — no login needed — could post fake call results: mark customers Do Not Call, fake qualified leads or flood consultants with alerts. Here it works.",
      reproduce: [
        "(developer) POST a fake \"end-of-call-report\" to receiveVapiCallWebhook for a call in progress, with no x-vapi-secret header: 401.",
        "(developer) Repeat with a wrong secret: 401.",
        "Log in as admin and open the lead and the AI Calling page: nothing changed.",
      ],
      register: [],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const { q, l } = await seedCall(t, lead, 'lab-call-v01');
          const ev = endEvent('lab-call-v01', { transcript: 'assistant: Hi Pat.\nuser: Please stop calling me.', summary: 'Customer asked not to be called.' });
          const m = await t.mark();
          const none = await postWebhook(t, ev, null);
          const wrong = await postWebhook(t, ev, 'guessed-secret');
          const afterForged = await t.get('Lead', lead.id);
          const logForged = await t.get('AICallLog', l.id);
          const right = await postWebhook(t, ev);
          const leadAfter = await t.get('Lead', lead.id);
          const qAfter = await t.get('AICallQueue', q.id);
          const d = await t.since(m);
          const refused = none.status === 401 && wrong.status === 401 && !afterForged.ai_do_not_call && logForged.call_status === 'ringing';
          const accepted = right.status === 200 && leadAfter.ai_do_not_call === true;
          return t.result({
            result: refused && accepted ? t.NO : t.YES,
            steps: [
              'A call for PAT EXAMPLE is in progress (queue row locked by Vapi call lab-call-v01, call log "ringing").',
              'An end-of-call report in which the customer says "Please stop calling me" is posted three times: with no secret, with a wrong secret, and with the right secret in the x-vapi-secret header.',
            ],
            expected: 'The first two are refused (401) and change nothing; the third is processed and the lead is marked Do Not Call.',
            observed: `No secret: HTTP ${none.status}. Wrong secret: HTTP ${wrong.status}. After both: lead Do Not Call = ${afterForged.ai_do_not_call ? 'yes' : 'no'}, call log still "${logForged.call_status}". Right secret: HTTP ${right.status}, lead Do Not Call = ${leadAfter.ai_do_not_call ? 'yes' : 'no'}, queue row "${qAfter.status}", call log "${(await t.get('AICallLog', l.id)).call_status}". Emails: ${fmtEmails(d.emails)}.`,
            code: {
              says: 'The webhook checks the secret before reading anything. The secret may come in a header or in the URL (?secret=...). The app itself puts it in the URL it gives Vapi, so it ends up in URL logs (register S26). The comparison is a plain string compare.',
              excerpts: [
                snip(t, AIC, /export function verifyVapiWebhook/, 0, 12, 'Secret check: header or ?secret= query'),
                snip(t, WEBHOOK, /if \(!verifyVapiWebhook\(req\)\)/, 1, 3, 'Refused before anything is read'),
              ],
            },
            table: { title: 'Lead and queue after the three posts', columns: [['who', 'Record'], ['dnc', 'Do Not Call'], ['status', 'Status']], rows: [{ who: 'Lead PAT EXAMPLE', dnc: String(!!leadAfter.ai_do_not_call), status: leadAfter.status }, { who: 'Queue row', dnc: String(!!qAfter.do_not_call), status: qAfter.status }], highlight: ['dnc'] },
            where: `${AIC}:${lineNo(t, AIC, /export function verifyVapiWebhook/)}; ${WEBHOOK}:${lineNo(t, WEBHOOK, /verifyVapiWebhook\(req\)/)}`,
            related: 'No issue for the check itself. Secret in the URL: S26.',
            note: 'The tool endpoints Vapi uses during the call (booking, availability) do not have this check: see V02.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V02
    {
      id: 'V02', area: 'AI phone calls', title: 'Anyone on the internet who knows the app’s address — no login needed — can read a consultant’s free times and book a site visit on any lead, with confirmation emails',
      plain: 'During a call, the AI uses two helper functions: "check availability" and "book appointment". They have no secret and no login check. Anyone on the internet who knows the app’s address — no login needed — (not a staff member, not a customer — any stranger) who knows or guesses a lead id can, with a hand-made request, read the consultant\'s free slots and book a visit; the customer and the consultant both get a confirmation email.',
      why: 'Fake bookings send consultants to houses that never asked, and customers get a confirmation for a visit they did not book. Bookings are also made when the "auto-book appointments" setting is off.',
      see: 'Lead PAT EXAMPLE: site visit filled in, marked "booked by AI". Emails "Your Site Visit Confirmation" to the customer and "Site Visit Booked via AI" to Test Rep One.',
      impact: "Anyone on the internet who knows the app’s address — no login needed — who knows a lead id can read a consultant's free times and book fake site visits; consultants drive to houses that never asked, customers get confirmations for visits they did not book. It also books when \"auto-book\" is off.",
      reproduce: [
        "Log in as admin, AI Calling settings: switch auto-book appointments off.",
        "(developer) Without signing in, call vapiCheckAvailability and then vapiBookAppointment with only PAT EXAMPLE's lead id and a date.",
        "Open lead PAT EXAMPLE: a site visit is filled in, \"booked by AI\".",
        "Email Logs: \"Your Site Visit Confirmation\" to the customer and \"Site Visit Booked via AI\" to the rep.",
      ],
      register: ['S7','AI-P3'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { auto_book_appointments: false });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001', { latitude: 43.6532, longitude: -79.3832 });
          const date = weekdayAhead(3);
          const m = await t.mark();
          const viaHook = await postWebhook(t, { type: 'tool-calls', toolCallList: [{ id: 'tc0', function: { name: 'bookAppointment', arguments: { DateandTimeOfBooking: `${date}T14:00` } } }], call: { metadata: { lead_id: lead.id } } }, null);
          const avail = await t.call('vapiCheckAvailability', { lead_id: lead.id, toolCallList: [{ id: 'tc1', function: { name: 'checkAvailability', arguments: { RequestedDateTime: date } } }] });
          const availRes = JSON.parse(avail.json?.results?.[0]?.result || '{}');
          const book = await t.call('vapiBookAppointment', { lead_id: lead.id, toolCallList: [{ id: 'tc2', function: { name: 'bookAppointment', arguments: { DateandTimeOfBooking: `${date}T14:00` } } }] });
          const bookRes = JSON.parse(book.json?.results?.[0]?.result || '{}');
          const after = await t.get('Lead', lead.id);
          const d = await t.since(m);
          const slots = (availRes.available_slots || []).map((s) => `${s.date} ${s.start} (${s.consultant})`);
          const booked = after.site_visit_date === date && after.site_visit_booked_by_ai === true;
          return t.result({
            result: booked ? t.YES : t.NO,
            steps: [
              `AI calling settings: auto-book appointments OFF. Lead PAT EXAMPLE (store 7001, consultant Test Rep One), no call in progress.`,
              'A booking tool-call is posted to the webhook without the secret (for comparison).',
              `With no sign-in and no secret, vapiCheckAvailability and then vapiBookAppointment are called directly with only the lead id and the time ${date} 14:00.`,
            ],
            expected: 'Both refuse any request that does not come from the AI phone service (Vapi) on a live call for that lead (same secret as the webhook), and no booking is made while auto-book is off.',
            observed: `Webhook without secret: HTTP ${viaHook.status} (refused). Check availability directly: HTTP ${avail.status}, returned consultant "${availRes.consultant || ''}" and slots ${slots.join(', ') || 'none'}. Book directly: HTTP ${book.status}, "${bookRes.message || bookRes.error || ''}". Lead now: site visit ${after.site_visit_date || 'none'} ${after.site_visit_start_time || ''}-${after.site_visit_end_time || ''}, booked by AI = ${after.site_visit_booked_by_ai ? 'yes' : 'no'}. Emails: ${fmtEmails(d.emails)}.`,
            code: {
              says: 'Neither tool function checks who is calling. The lead comes from the call metadata or simply from "lead_id" in the request body. The booking writes the visit onto the lead and emails both people. The auto-book setting is never read.',
              excerpts: [
                snip(t, VBOOK, /let lead_id = call\.metadata\?\.lead_id \|\| body\.lead_id/, 7, 8, 'No caller check; lead id taken from the request body'),
                snip(t, VBOOK, /await base44\.asServiceRole\.entities\.Lead\.update\(lead_id, \{/, 0, 7, 'Visit written onto the lead'),
              ],
            },
            table: { title: 'Lead after the direct booking', columns: [['customer_name', 'Customer'], ['site_visit_date', 'Visit date'], ['site_visit_start_time', 'Start'], ['site_visit_booked_by_ai', 'Booked by AI']], rows: [t.pick(after, ['customer_name', 'site_visit_date', 'site_visit_start_time', 'site_visit_booked_by_ai'])], highlight: ['site_visit_date', 'site_visit_booked_by_ai'] },
            where: `${VBOOK}:${lineNo(t, VBOOK, /let lead_id = call\.metadata/)}; ${VAVAIL}:${lineNo(t, VAVAIL, /let lead_id = call\.metadata/)}`,
            related: 'S7 (Vapi tools never verify the webhook), AI-P3 (auto-book switch ignored).',
            note: 'Lead ids are long random ids, so a stranger needs one first (lead ids appear in links and in the Vapi call metadata). The webhook would pass tool-calls on only with the secret.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V03
    {
      id: 'V03', area: 'AI phone calls', title: 'AI booking moves a clashing time, but books over an existing visit when the consultant\'s day is full',
      plain: 'Before the AI books a visit, the app checks the consultant\'s calendar. If the time clashes with another visit, it moves it to the nearest free time (works). But if the consultant has no free time left that day (5 visits, the daily maximum), the check finds nothing and the app books the requested time anyway, on top of an existing visit.',
      why: 'A consultant can be booked twice at the same hour, and the customer is told the visit is confirmed.',
      see: `Test Rep One's calendar on the test date: two visits at 10:00 (QUINN EXAMPLE and SAM EXAMPLE).`,
      impact: "When a consultant's day is full, the AI books the customer on top of an existing visit and tells them it is confirmed. The consultant is double-booked and one customer is let down.",
      reproduce: [
        "Give Test Rep One five visits on one date (the daily maximum), one of them at 10:00.",
        "(developer) Call bookAICallAppointment for SAM EXAMPLE on that date at 10:00.",
        "Log in as admin and open the calendar for Test Rep One on that date: two visits at 10:00.",
      ],
      register: ['A7','S7'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, {});
          const date = weekdayAhead(3);
          const at = { latitude: 43.6532, longitude: -79.3832 };
          const existing = await newLead(t, 'QUINN EXAMPLE', '+1(555)010-0011', { ...at, site_visit_date: date, site_visit_start_time: '10:00', site_visit_end_time: '11:00', status: 'In Progress' });
          const a = await newLead(t, 'ALEX EXAMPLE', '+1(555)010-0012', at);
          const m = await t.mark();
          const r1 = await t.call('bookAICallAppointment', { lead_id: a.id, date, start_time: '10:00', send_confirm: false });
          // Fill the rest of the day up to the default maximum of 5 visits.
          for (const [i, h] of [['13', '13:00'], ['14', '15:30'], ['15', '17:00']].entries()) {
            await newLead(t, `FILLER ${i + 1} EXAMPLE`, `+1(555)010-00${h[0]}`, { ...at, site_visit_date: date, site_visit_start_time: h[1], status: 'In Progress' });
          }
          const z = await newLead(t, 'SAM EXAMPLE', '+1(555)010-0019', at);
          const r2 = await t.call('bookAICallAppointment', { lead_id: z.id, date, start_time: '10:00' });
          const d = await t.since(m);
          const day = (await t.all('Lead')).filter((l) => l.assigned_to_email === 'rep1@example.com' && l.site_visit_date === date)
            .sort((x, y) => String(x.site_visit_start_time).localeCompare(String(y.site_visit_start_time)));
          const clash = day.filter((l) => l.site_visit_start_time === '10:00');
          return t.result({
            result: clash.length > 1 ? t.YES : t.NO,
            steps: [
              `Test Rep One has a visit with QUINN EXAMPLE on ${date} 10:00-11:00 (all addresses at the same spot, so travel time is 0).`,
              'With no sign-in, bookAICallAppointment books ALEX EXAMPLE at 10:00 on that date.',
              'Three more visits are added that day (5 in total, the default daily maximum), then SAM EXAMPLE is booked at 10:00.',
            ],
            expected: 'ALEX is moved to a free time (it is). SAM is refused or offered another day, because the day is full and 10:00 is taken.',
            observed: `ALEX: requested 10:00, booked ${r1.json?.start_time} (moved = ${r1.json?.shifted}). SAM: requested 10:00, booked ${r2.json?.date} ${r2.json?.start_time}-${r2.json?.end_time} (moved = ${r2.json?.shifted}), HTTP ${r2.status}. Visits at 10:00 that day: ${clash.map((l) => l.customer_name).join(', ')}. Emails: ${fmtEmails(d.emails)}.`,
            code: {
              says: 'The booking asks the route engine for valid slots. A full day returns no slots at all, so the "nearest valid slot" is missing and the requested time is kept. The function then saves it anyway.',
              excerpts: [
                snip(t, ROUTE, /if \(day\.count >= maxAppts\) return \[\];/, 2, 0, 'A full day returns no slots'),
                snip(t, BOOK, /if \(leadCoords && consultantEmail && start_time\)/, 0, 10, 'No slot found: the requested time stays'),
              ],
            },
            table: { title: `Test Rep One's visits on ${date}`, columns: [['customer_name', 'Customer'], ['site_visit_start_time', 'Start'], ['site_visit_end_time', 'End'], ['site_visit_booked_by_ai', 'Booked by AI']], rows: day.map((l) => t.pick(l, ['customer_name', 'site_visit_start_time', 'site_visit_end_time', 'site_visit_booked_by_ai'])), highlight: ['site_visit_start_time'] },
            where: `${BOOK}:${lineNo(t, BOOK, /if \(leadCoords && consultantEmail && start_time\)/)}; ${ROUTE}:${lineNo(t, ROUTE, /if \(day\.count >= maxAppts\)/)}`,
            related: 'A7 (books with no free slot), S7 (bookAICallAppointment has no sign-in check). vapiBookAppointment uses the same logic.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V04
    {
      id: 'V04', area: 'AI phone calls', title: 'Anyone on the internet who knows the app’s address — no login needed — can make the AI call a customer outside calling hours',
      plain: 'The "start AI call" function has no sign-in check. It accepts a "force" flag that skips the calling-hours check. So anyone on the internet who knows the app’s address — no login needed — can, with a hand-made request, start a real phone call to a customer at any hour.',
      why: 'Calls outside permitted hours break telemarketing rules (CRTC) and annoy customers; each call also costs Vapi minutes.',
      see: 'AI Calling page: PAT EXAMPLE shows as "calling" with attempt 1, with no staff member recorded as starting it.',
      impact: "Anyone can make the AI phone a customer at any hour, which breaks telemarketing calling-hour rules (CRTC), annoys customers and costs Vapi minutes.",
      reproduce: [
        "(developer) Without signing in, call startLeadQualificationCall for PAT EXAMPLE with force: true, outside calling hours.",
        "Log in as admin and open the AI Calling page.",
        "PAT EXAMPLE shows \"calling\", attempt 1, with no staff member recorded as starting it.",
      ],
      register: ['S7'],
      async run(t) {
        return withVapi(t, async () => {
          const days = notToday();
          await settings(t, { calling_days: days });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const m = await t.mark();
          const plainTry = await t.call('startLeadQualificationCall', { lead_id: lead.id });
          const forced = await t.call('startLeadQualificationCall', { lead_id: lead.id, force: true });
          const d = await t.since(m);
          const dials = vapiDials(d);
          const q = (await t.all('AICallQueue'))[0];
          return t.result({
            result: dials.length ? t.YES : t.NO,
            steps: [
              `Calling days are set to every day except today (${torontoDay()}; Toronto time now ${torontoNow()}), so it is outside calling hours for an Ontario lead.`,
              'With no sign-in, startLeadQualificationCall is called for PAT EXAMPLE, first normally, then with force: true.',
            ],
            expected: 'Both refused: there is no login, and no AI call may start outside calling hours.',
            observed: `Normal: HTTP ${plainTry.status} ${JSON.stringify(plainTry.json)}. Forced: HTTP ${forced.status} ${JSON.stringify(forced.json)}. Requests to Vapi: ${dials.map((o) => `${fmtReq(o)} to ${bodyOf(o).customer?.number}`).join('; ') || 'none'}. Queue row now "${q?.status}", attempts ${q?.attempts}.`,
            code: {
              says: 'There is no sign-in check anywhere in the function. With force, the eligibility check (which includes calling hours) is skipped, and the Vapi call is created.',
              excerpts: [
                snip(t, START, /const \{ lead_id, queue_id, source = 'manual_call_now'/, 3, 1, 'No sign-in check; force read from the request'),
                snip(t, START, /if \(!force\) \{/, 1, 7, 'force skips calling hours'),
              ],
            },
            table: { title: 'Queue row after the forced call', columns: QCOLS, rows: q ? [qRow(t, q)] : [], highlight: ['status', 'attempts'] },
            where: `${START}:${lineNo(t, START, /const \{ lead_id, queue_id, source/)}-${lineNo(t, START, /if \(!force\) \{/)}`,
            related: 'S7.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V05
    {
      id: 'V05', area: 'AI phone calls', title: 'The 10-minute queue processor calls only due, callable leads and frees stuck calls',
      plain: 'Every 10 minutes an automation looks at the call queue. It should call only leads whose time has come, skip Do Not Call leads and leads that used all their attempts, and release calls that got stuck because Vapi never reported back.',
      why: 'This is the main protection against calling the wrong people or calling the same person over and over.',
      see: 'AI Calling page: only ALEX EXAMPLE goes to "calling"; QUINN (Do Not Call) is paused; the stuck call for JORDAN is back in the queue for tomorrow.',
      impact: "If the queue processor regressed, the AI could call Do Not Call customers, call the same person over and over, or leave calls stuck. Here it works.",
      reproduce: [
        "Queue five leads: one due, one Do Not Call, one with all attempts used, one not yet due, and one stuck in \"calling\" for hours.",
        "(developer) Run processAICallQueue (the 10-minute automation).",
        "Log in as admin, open the AI Calling page: only the due lead is calling; the stuck one is back in the queue.",
      ],
      register: [],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { automatic_calling_enabled: true, ...OPEN_HOURS });
          const a = await newLead(t, 'ALEX EXAMPLE', '+1(555)010-0021');
          const b = await newLead(t, 'QUINN EXAMPLE', '+1(555)010-0022', { ai_do_not_call: true });
          const c = await newLead(t, 'CASEY EXAMPLE', '+1(555)010-0023');
          const dl = await newLead(t, 'DREW EXAMPLE', '+1(555)010-0024');
          const e = await newLead(t, 'JORDAN EXAMPLE', '+1(555)010-0025');
          const rows = {
            a: await queueRow(t, a), b: await queueRow(t, b), c: await queueRow(t, c, { attempts: 3 }),
            d: await queueRow(t, dl, { scheduled_call_at: minsFromNow(120) }),
          };
          const stuck = await seedCall(t, e, 'lab-call-stuck');
          await t.setFields('AICallQueue', stuck.q.id, { locked_at: minsFromNow(-20) });
          const m = await t.mark();
          const fired = await t.fire('AI Call Queue Processor', {});
          const d = await t.since(m);
          const dials = vapiDials(d).map((o) => bodyOf(o).customer?.number);
          const after = {};
          for (const [k, r] of Object.entries(rows)) after[k] = await t.get('AICallQueue', r.id);
          after.e = await t.get('AICallQueue', stuck.q.id);
          const eLog = await t.get('AICallLog', stuck.l.id);
          const hoursOut = Math.round((new Date(after.e.scheduled_call_at) - Date.now()) / 3600000);
          const ok = dials.length === 1 && dials[0] === '+15550100021' && after.b.status !== 'calling' && after.c.status === 'queued' && after.d.status === 'queued'
            && after.e.status === 'queued' && !after.e.locked_by_call_id && eLog.call_status === 'no_answer';
          return t.result({
            result: ok ? t.NO : t.YES,
            steps: [
              'Settings: automatic calling ON, calling hours all day every day.',
              'Queue: ALEX due now; QUINN due now but the lead is Do Not Call; CASEY used 3 of 3 attempts; DREW due in 2 hours; JORDAN "calling" since 20 minutes ago (Vapi never reported back).',
              'The "AI Call Queue Processor" automation is fired once (it runs every 10 minutes on live).',
            ],
            expected: 'One call, to ALEX. QUINN, CASEY and DREW are not called. JORDAN\'s row is released and rescheduled; its call log is closed as no answer.',
            observed: `Processor answer: ${JSON.stringify(fired.runs[0]?.json)}. Calls sent to Vapi: ${dials.join(', ') || 'none'}. QUINN row "${after.b.status}", CASEY "${after.c.status}", DREW "${after.d.status}". JORDAN row "${after.e.status}", next call in about ${hoursOut} h, call log "${eLog.call_status}".`,
            code: {
              says: 'Stuck rows older than 15 minutes are released first. Then only queued rows that are due, not flagged Do Not Call and under the attempt limit are passed to the call starter, which re-checks the lead (Do Not Call, calling hours) and pauses the row if the lead is not callable.',
              excerpts: [
                snip(t, PROC, /const due = rows\.filter/, 0, 6, 'Due rows only'),
                snip(t, START, /const eligibility = isLeadEligible\(lead, settings\);/, 1, 5, 'Lead re-checked before dialling'),
              ],
            },
            table: { title: 'Queue after one processor run', columns: QCOLS, rows: Object.values(after).map((q) => qRow(t, q)), highlight: ['status'] },
            where: `${PROC}:${lineNo(t, PROC, /const due = rows\.filter/)}`,
            related: 'No issue. A paused row is never resumed: see V06.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V06
    {
      id: 'V06', area: 'AI phone calls', title: 'A lead that comes due outside calling hours is paused and never called later',
      plain: 'If the processor reaches a queued lead outside calling hours, it changes the row to "paused". The processor only looks at "queued" rows, so once calling hours start again the lead is still never called.',
      why: 'Leads that arrive in the evening or at the weekend silently miss their AI call; no consultant or manager is told.',
      see: 'AI Calling page: PAT EXAMPLE stays "paused" after calling hours reopen.',
      impact: "Leads that come due in the evening or at the weekend are paused and never called, and no consultant or manager is told. Those customers silently miss their follow-up.",
      reproduce: [
        "Log in as admin, AI Calling settings: calling days exclude today.",
        "Queue a due lead (PAT EXAMPLE).",
        "(developer) Run processAICallQueue: the row becomes \"paused\".",
        "Change calling days to every day and run processAICallQueue again: PAT stays \"paused\", no call.",
      ],
      register: ['A3'],
      async run(t) {
        return withVapi(t, async () => {
          const s = await settings(t, { automatic_calling_enabled: true, calling_days: notToday() });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const q = await queueRow(t, lead);
          const m = await t.mark();
          const run1 = await t.callAsService('processAICallQueue', { max_per_run: 10 });
          const after1 = await t.get('AICallQueue', q.id);
          await t.svc().AICallingSettings.update(s.id, OPEN_HOURS);
          const run2 = await t.callAsService('processAICallQueue', { max_per_run: 10 });
          const after2 = await t.get('AICallQueue', q.id);
          const d = await t.since(m);
          const dials = vapiDials(d);
          return t.result({
            result: after2.status === 'paused' && !dials.length ? t.YES : t.NO,
            steps: [
              `Automatic calling ON; calling days every day except today (${torontoDay()}, Toronto time ${torontoNow()}). PAT EXAMPLE is queued and due.`,
              'processAICallQueue is called (as the 10-minute automation would).',
              'Calling hours are changed to all day every day (as when the next calling window opens), and the processor runs again.',
            ],
            expected: 'The row waits (stays queued or is rescheduled) and is called on the second run.',
            observed: `Run 1: ${JSON.stringify(run1.json)}, row "${after1.status}". Run 2: ${JSON.stringify(run2.json)}, row "${after2.status}". Calls sent to Vapi: ${dials.length}.`,
            code: {
              says: 'An ineligible lead (including "Outside calling hours") makes the call starter set the row to paused. The processor only selects rows with status queued, so nothing brings a paused row back.',
              excerpts: [
                snip(t, START, /const eligibility = isLeadEligible\(lead, settings\);/, 0, 4, 'Outside hours: row paused'),
                snip(t, PROC, /const rows = await base44\.asServiceRole\.entities\.AICallQueue\.filter\(\{ status: 'queued' \}\)/, 0, 0, 'Processor reads only queued rows'),
              ],
            },
            table: { title: 'Queue row', columns: QCOLS, rows: [qRow(t, after2)], highlight: ['status'] },
            where: `${START}:${lineNo(t, START, /status: 'paused'/)}; ${PROC}:${lineNo(t, PROC, /filter\(\{ status: 'queued' \}\)/)}`,
            related: 'A3.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V07
    {
      id: 'V07', area: 'AI phone calls', title: 'New leads are queued for an AI call with "consent to call: yes" although no consent was ever asked',
      plain: 'When a lead is created and automatic calling is on, the "Auto-Enqueue" automation puts it in the call queue. The queue row records "consent to call: yes" and the consent source as the lead\'s source (e.g. "Home Depot"). Nothing on the lead says the customer agreed to an automated call; "yes" just means "not marked Do Not Call".',
      why: 'If a regulator or customer asks for proof of consent to an AI call, the record shows a "yes" that was never given. Automated calls may need express consent (CRTC).',
      see: 'AI Calling queue row for PAT EXAMPLE: consent yes, source Home Depot.',
      impact: "Every auto-queued lead is recorded as \"consent to call: yes\" though no customer was asked. If a regulator or customer asks for proof of consent to an AI call, the record is false (CRTC).",
      reproduce: [
        "Log in as admin, AI Calling settings: switch automatic calling on.",
        "Create a new lead PAT EXAMPLE (source Home Depot).",
        "Open the AI Calling queue row for PAT: consent yes, source Home Depot.",
      ],
      register: ['N4','NEW-AIX-6'],
      async run(t) {
        return withVapi(t, async () => {
          const s = await settings(t, { automatic_calling_enabled: false, calling_days: notToday() });
          const wf = t.workflow('Auto-Enqueue New Lead for AI Call');
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001', { assigned_to_email: null, assigned_to_name: null });
          const off = await t.fire('Auto-Enqueue New Lead for AI Call', { type: 'create', entity_name: 'Lead', entity_id: lead.id, data: lead });
          await t.svc().AICallingSettings.update(s.id, { automatic_calling_enabled: true });
          const m = await t.mark();
          const on = await t.fire('Auto-Enqueue New Lead for AI Call', { type: 'create', entity_name: 'Lead', entity_id: lead.id, data: lead });
          const d = await t.since(m);
          const q = (await t.all('AICallQueue'))[0];
          const leadAfter = await t.get('Lead', lead.id);
          const consentFields = Object.keys(leadAfter).filter((k) => /consent/i.test(k));
          return t.result({
            result: q && q.consent_to_call === true && !consentFields.length ? t.CONFIRM : t.INFO,
            steps: [
              `Workflow condition: ${wf.condition ? JSON.stringify(wf.condition) : 'none (every new lead)'}. A Home Depot lead PAT EXAMPLE is created with no consultant; it is after calling hours (today ${torontoDay()} is not a calling day).`,
              'The automation is fired with automatic calling OFF, then again with it ON.',
            ],
            expected: 'OFF: nothing queued (works). ON: queued for the next calling window, and the consent fields reflect a real consent record, or the call is held until consent is confirmed.',
            observed: `OFF: ${JSON.stringify(off.runs[0]?.json)}. ON: ${JSON.stringify(on.runs[0]?.json)}. Queue row: status "${q?.status}", consent_to_call ${q?.consent_to_call}, consent_source "${q?.consent_source}", scheduled ${q?.scheduled_call_at ? 'now' : '-'} (the processor checks hours later). Lead now assigned to ${leadAfter.assigned_to_email}. Consent fields on the lead: ${consentFields.join(', ') || 'none'}. Records: ${Object.entries(d.created).map(([k, v]) => `${k} ${v.length}`).join(', ')}.`,
            code: {
              says: 'The queue row\'s consent is computed as "not Do Not Call", and the consent source is copied from where the lead came from. No consent question or record exists anywhere in the lead.',
              excerpts: [snip(t, ENQ, /consent_to_call: !lead\.ai_do_not_call,/, 18, 1, 'Consent = not Do Not Call')],
            },
            table: { title: 'Queue row created', columns: [['customer_name', 'Customer'], ['status', 'Status'], ['consent_to_call', 'Consent to call'], ['consent_source', 'Consent source'], ['assigned_to_email', 'Consultant']], rows: q ? [t.pick(q, ['customer_name', 'status', 'consent_to_call', 'consent_source', 'assigned_to_email'])] : [], highlight: ['consent_to_call', 'consent_source'] },
            where: `${ENQ}:${lineNo(t, ENQ, /consent_to_call: !lead\.ai_do_not_call,/)}`,
            related: 'N4, NEW-AIX-6.',
            note: 'Owner decision: what counts as consent for an automated AI call (the Home Depot form wording), and whether to store it on the lead.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V08
    {
      id: 'V08', area: 'AI phone calls', title: '"Stop calling me" is missed in Vapi\'s real report format, and the AI\'s own words can mark a keen customer Do Not Call',
      plain: 'The app looks for phrases like "stop calling" in the call transcript. It works when the transcript sits where the app expects it. In the format Vapi documents for its end-of-call report the transcript is elsewhere, so a real opt-out is not seen. And the check reads the AI\'s lines too: if the AI says "just say stop calling", an interested customer is marked Do Not Call.',
      why: 'Calling someone who asked to stop is a CRTC breach; marking a willing customer Do Not Call loses a sale.',
      see: 'Leads: RILEY EXAMPLE asked to stop but is still callable; JAMIE EXAMPLE wanted a visit but is Do Not Call.',
      impact: "A customer who says \"stop calling me\" can keep being called (a CRTC breach), while a keen customer can be marked Do Not Call because of the AI's own words, losing the sale.",
      reproduce: [
        "(developer) POST a signed Vapi end-of-call-report to receiveVapiCallWebhook where the customer says \"Please stop calling me\", with the transcript in message.artifact.transcript (Vapi's documented layout).",
        "(developer) POST another where only the AI says \"just say stop calling\" and the customer wants a visit.",
        "Log in as admin and open Leads: the first customer is still callable, the second is Do Not Call.",
      ],
      register: ['NEW-EXT-3','N4'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          t.aiAnswer(() => ({ summary: 'Lab summary.' }));
          const a = await newLead(t, 'RILEY EXAMPLE', '+1(555)010-0031');
          const b = await newLead(t, 'MORGAN EXAMPLE', '+1(555)010-0032');
          const c = await newLead(t, 'JAMIE EXAMPLE', '+1(555)010-0033');
          await seedCall(t, a, 'lab-call-a'); await seedCall(t, b, 'lab-call-b'); await seedCall(t, c, 'lab-call-c');
          const optOutText = 'assistant: Hi Riley, this is Alex with TriCoast Renovations.\nuser: Please stop calling me and take me off your list.';
          // a) Vapi's documented end-of-call-report: transcript under message.artifact / message, summary under message.analysis.
          const ra = await postWebhook(t, { message: { type: 'end-of-call-report', endedReason: 'customer-ended-call', call: { id: 'lab-call-a', status: 'ended' }, transcript: optOutText, artifact: { transcript: optOutText }, analysis: { summary: 'Customer asked to stop calling.' } } });
          // b) Same words, transcript inside the call object (the place the app reads).
          const rb = await postWebhook(t, endEvent('lab-call-b', { transcript: optOutText.replace('Riley', 'Morgan'), summary: 'Customer asked to stop calling.' }));
          // c) Interested customer; only the AI mentions the phrase.
          const rc = await postWebhook(t, endEvent('lab-call-c', { transcript: 'assistant: Hi Jamie. If this is a bad time, just say stop calling and we will.\nuser: No, this is great, I want a site visit next week.', summary: 'Customer wants a site visit.', structuredData: { interest_level: 'high', timeline: 'asap' } }));
          const L = { a: await t.get('Lead', a.id), b: await t.get('Lead', b.id), c: await t.get('Lead', c.id) };
          const logs = await t.all('AICallLog');
          const logOf = (id) => logs.find((l) => l.lead_id === id);
          const missed = !L.a.ai_do_not_call; const works = !!L.b.ai_do_not_call; const falsePos = !!L.c.ai_do_not_call;
          const rows = [['RILEY (Vapi report format, asked to stop)', a, L.a], ['MORGAN (call-object format, asked to stop)', b, L.b], ['JAMIE (keen; only the AI said it)', c, L.c]]
            .map(([who, ld, after]) => ({ who, dnc: String(!!after.ai_do_not_call), transcript: (logOf(ld.id)?.transcript_text || '').length ? 'stored' : 'empty', outcome: logOf(ld.id)?.qualification_outcome || '' }));
          return t.result({
            result: missed || falsePos ? t.YES : t.NO,
            steps: [
              'Three calls are in progress. Each gets a signed end-of-call report:',
              'RILEY says "Please stop calling me", in Vapi\'s documented end-of-call-report layout (transcript in message.artifact.transcript and message.transcript, summary in message.analysis).',
              'MORGAN says the same words; the transcript is inside message.call (where the app reads).',
              'JAMIE wants a visit; only the AI says "just say stop calling".',
            ],
            expected: 'RILEY and MORGAN become Do Not Call; JAMIE stays callable (only the customer\'s own words should count).',
            observed: `HTTP ${ra.status}/${rb.status}/${rc.status}. RILEY Do Not Call: ${L.a.ai_do_not_call ? 'yes' : 'no'} (transcript stored: ${(logOf(a.id)?.transcript_text || '') ? 'yes' : 'no'}). MORGAN: ${L.b.ai_do_not_call ? 'yes' : 'no'}. JAMIE: ${L.c.ai_do_not_call ? 'yes' : 'no'} (outcome "${logOf(c.id)?.qualification_outcome}").`,
            code: {
              says: 'The webhook reads the transcript only from message.call.transcript or the top of the body, not from message.artifact / message.transcript. The opt-out check then searches the whole transcript, AI lines included, for any listed phrase.',
              excerpts: [
                snip(t, WEBHOOK, /const callObj = body\.call \|\| body\.message\?\.call/, 0, 5, 'Where the transcript and summary are read from'),
                snip(t, AIC, /const OPT_OUT_PHRASES/, 0, 5, 'Phrase search over the whole transcript'),
              ],
            },
            table: { title: 'Result per call', columns: [['who', 'Call'], ['transcript', 'Transcript saved'], ['dnc', 'Lead Do Not Call'], ['outcome', 'Outcome']], rows, highlight: ['dnc'] },
            where: `${WEBHOOK}:${lineNo(t, WEBHOOK, /const transcript = normalizeTranscript/)}; ${AIC}:${lineNo(t, AIC, /const OPT_OUT_PHRASES/)}`,
            related: 'NEW-EXT-3 (wrong place), N4. The AI-lines false positive: New.',
            note: 'Which layout live Vapi sends depends on the Vapi account and version (Needs a live check of one real report). The webhook also tries to fetch the full call from Vapi; that step fails on live because secrets is not imported (A1); in the lab it gets no transcript either.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V09
    {
      id: 'V09', area: 'AI phone calls', title: 'Two end-of-call events for one call: the consultant is alerted and emailed twice',
      plain: 'Vapi normally sends more than one event when a call ends (a "status: ended" update and the end-of-call report). The webhook runs the whole outcome step for each one. Everything that step does happens twice: alert, email and timeline entry.',
      why: 'Consultants get duplicate urgent emails, lead timelines fill with copies, and retries can be scheduled twice.',
      see: 'Test Rep One: two "Human Review Required" notifications and two emails for PAT EXAMPLE; the lead timeline has two AI call entries.',
      impact: "Each ended call alerts and emails the consultant twice and doubles the timeline entry, so consultants get duplicate urgent mail and lead history fills with copies.",
      reproduce: [
        "(developer) For a call in progress, POST two signed webhook events to receiveVapiCallWebhook: \"status-update\" (ended) then \"end-of-call-report\", with a transcript mentioning a water leak.",
        "Log in as Test Rep One: two \"Human Review Required\" notifications for PAT EXAMPLE.",
        "Open the lead: two AI call entries in the timeline.",
      ],
      register: ['NEW-EXT-1'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          await seedCall(t, lead, 'lab-call-v09');
          const call = { transcript: 'assistant: Hi Pat.\nuser: We have a water leak under the tub, can someone come?', summary: 'Customer reports a water leak.', structuredData: { notes: 'water leak under the tub' } };
          const m = await t.mark();
          const r1 = await postWebhook(t, endEvent('lab-call-v09', call, 'status-update'));
          const r2 = await postWebhook(t, endEvent('lab-call-v09', call, 'end-of-call-report'));
          const d = await t.since(m);
          const notes = (d.created.Notification || []).filter((n) => n.user_email === 'rep1@example.com');
          const leadAfter = await t.get('Lead', lead.id);
          const aiEntries = (leadAfter.conversation || []).filter((c) => c.sender === 'AI Assistant');
          const emails = d.emails.filter((e) => toList(e.to).includes('rep1@example.com'));
          return t.result({
            result: notes.length > 1 || emails.length > 1 ? t.YES : t.NO,
            steps: [
              'A call to PAT EXAMPLE is in progress; the customer mentions a water leak (the app routes this to human review).',
              'Two signed events arrive for the same call: "status-update" with status ended, then "end-of-call-report".',
            ],
            expected: 'One outcome: one notification, one email, one timeline entry. The second event only fills in missing details.',
            observed: `HTTP ${r1.status}, ${r2.status}. Notifications to rep1: ${notes.length} (${[...new Set(notes.map((n) => n.message))].join(' | ')}). Emails to rep1: ${emails.length} (${fmtEmails(emails)}). AI entries on the lead timeline: ${aiEntries.length}.`,
            code: {
              says: 'The webhook saves an event id but never checks it. Any event that is terminal, or whose status maps to answered, runs processLeadCallOutcome again.',
              excerpts: [
                snip(t, WEBHOOK, /const terminal = \[/, 0, 5, 'Outcome run on every terminal event'),
                snip(t, OUTCOME, /const actionRequired = /, 0, 6, 'Notification created each run'),
              ],
            },
            table: { title: 'Notifications to Test Rep One', columns: [['user_email', 'To'], ['message', 'Message']], rows: notes.map((n) => t.pick(n, ['user_email', 'message'])), highlight: ['message'] },
            where: `${WEBHOOK}:${lineNo(t, WEBHOOK, /const terminal = \[/)}`,
            related: 'NEW-EXT-1.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V10
    {
      id: 'V10', area: 'AI phone calls', title: 'The Retry button "re-queues" calls the dialler will never make, and anyone on the internet who knows the app’s address — no login needed — can trigger it',
      plain: 'Retry respects the attempt limit unless "force" is sent, and the Retry button always sends force. A forced retry sets the row back to "queued", but the dialler still skips rows that used all their attempts, and pauses rows whose lead is Do Not Call. The screen says "retried"; no call ever happens. The function also has no login check, so anyone on the internet who knows the app’s address — no login needed — can trigger a retry with a hand-made request.',
      why: 'Staff believe a lead will be called again when it will not. The good part: a Do Not Call customer is still not dialled.',
      see: 'AI Calling page: CASEY and QUINN show "queued" after Retry, and stay uncalled.',
      impact: "Staff press Retry and the screen says \"retried\", but the call never happens, so they believe a customer will be called when they will not. Anyone on the internet who knows the app’s address — no login needed — can also trigger a retry with a hand-made request (no screen does this).",
      reproduce: [
        "Log in as admin and open the AI Calling page.",
        "Press Retry on a lead that used all its attempts (CASEY) and on a Do Not Call lead (QUINN).",
        "Both show \"queued\"; after the 10-minute processor runs they are still not called.",
      ],
      register: ['NEW-ADM-7','S7'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { automatic_calling_enabled: true, ...OPEN_HOURS });
          const c = await newLead(t, 'CASEY EXAMPLE', '+1(555)010-0041');
          const qd = await newLead(t, 'QUINN EXAMPLE', '+1(555)010-0042', { ai_do_not_call: true });
          const qc = await queueRow(t, c, { status: 'failed', attempts: 3 });
          const qq = await queueRow(t, qd, { status: 'failed', attempts: 1 });
          const m = await t.mark();
          const noForce = await t.call('retryFailedLeadCall', { queue_id: qc.id });
          const forceC = await t.call('retryFailedLeadCall', { queue_id: qc.id, force: true });
          const forceQ = await t.call('retryFailedLeadCall', { queue_id: qq.id, force: true });
          const mid = { c: await t.get('AICallQueue', qc.id), q: await t.get('AICallQueue', qq.id) };
          const proc = await t.callAsService('processAICallQueue', {});
          const end = { c: await t.get('AICallQueue', qc.id), q: await t.get('AICallQueue', qq.id) };
          const d = await t.since(m);
          const dials = vapiDials(d);
          const misleading = forceC.json?.ok && forceQ.json?.ok && !dials.length;
          return t.result({
            result: misleading ? t.YES : t.NO,
            steps: [
              'CASEY\'s row failed after 3 of 3 attempts. QUINN\'s lead is Do Not Call, but the queue row itself is not flagged.',
              'With no sign-in, retryFailedLeadCall is called for CASEY without force, then with force (as the Retry button does), and for QUINN with force.',
              'The queue processor then runs.',
            ],
            expected: 'Retry refuses a request with no login; when it says "ok", the row is really called next. A Do Not Call lead is refused at Retry, not re-queued.',
            observed: `CASEY without force: ${JSON.stringify(noForce.json)}. With force: ${JSON.stringify(forceC.json?.ok)}, row "${mid.c.status}". QUINN with force: ${JSON.stringify(forceQ.json?.ok)}, row "${mid.q.status}". Processor: ${JSON.stringify(proc.json)}. After it: CASEY "${end.c.status}", QUINN "${end.q.status}". Calls sent to Vapi: ${dials.length}.`,
            code: {
              says: 'force skips both the attempt limit and the lead check (which reads the lead\'s Do Not Call flag) and sets the row to queued. The processor then filters out rows at the attempt limit, and the call starter pauses rows whose lead is Do Not Call.',
              excerpts: [
                snip(t, RETRY, /if \(q\.attempts >= q\.max_attempts && !force\)/, 1, 15, 'force skips the checks and re-queues'),
                snip(t, PROC, /if \(q\.attempts >= q\.max_attempts\) return false;/, 0, 0, 'Processor still skips used-up rows'),
              ],
            },
            table: { title: 'Rows after Retry and one processor run', columns: QCOLS, rows: [qRow(t, end.c), qRow(t, end.q)], highlight: ['status', 'attempts'] },
            where: `${RETRY}:${lineNo(t, RETRY, /if \(q\.attempts >= q\.max_attempts && !force\)/)}; src/pages/AICalling.jsx (Retry sends force: true)`,
            related: 'NEW-ADM-7, S7 (no sign-in check).',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V11
    {
      id: 'V11', area: 'AI phone calls', title: 'Anyone on the internet who knows the app’s address — no login needed — can clear the call queue, delete rows and mark customers Do Not Call',
      plain: 'The "clear queue", "delete selected rows" and "cancel / mark Do Not Call" functions have no login check. Anyone on the internet who knows the app’s address — no login needed — can, with hand-made requests, empty the whole queue, delete queue rows (the data rule allows only admins), and mark any lead Do Not Call.',
      why: 'Leads silently stop being called, and history of who was called is lost.',
      see: 'AI Calling page: the queue is empty; ALEX EXAMPLE is Do Not Call.',
      impact: "Anyone on the internet who knows the app’s address — no login needed — can empty the AI call queue, delete call history and mark customers Do Not Call, so leads silently stop being called and the record of who was called is lost.",
      reproduce: [
        "(developer) Without signing in, call clearAICallQueue, then bulkDeleteAICallQueueRows with a row id, then cancelQueuedLeadCall for ALEX EXAMPLE with Do Not Call.",
        "Log in as admin and open the AI Calling page: the queue is empty.",
        "Open lead ALEX EXAMPLE: marked Do Not Call.",
      ],
      register: ['S7','NEW-EXT-6'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const names = [['ALEX EXAMPLE', 'calling'], ['CASEY EXAMPLE', 'queued'], ['DREW EXAMPLE', 'failed'], ['JORDAN EXAMPLE', 'paused']];
          const rows = [];
          for (const [i, [n, st]] of names.entries()) {
            const ld = await newLead(t, n, `+1(555)010-005${i}`);
            rows.push(st === 'calling' ? (await seedCall(t, ld, 'lab-call-v11')).q : await queueRow(t, ld, { status: st }));
          }
          const m = await t.mark();
          const clear = await t.call('clearAICallQueue', {});
          const afterClear = await t.all('AICallQueue');
          const del = await t.call('bulkDeleteAICallQueueRows', { queue_ids: rows.map((r) => r.id) });
          const cancel = await t.call('cancelQueuedLeadCall', { queue_id: rows[0].id, reason: 'do_not_call' });
          const left = await t.all('AICallQueue');
          const alex = await t.get('Lead', rows[0].lead_id);
          const d = await t.since(m);
          const vreq = vapiReqs(d).map(fmtReq);
          const anonDelOk = allows(null, 'AICallQueue', 'delete', rows[1]);
          const done = clear.json?.cleared > 0 && del.json?.deleted > 0 && alex.ai_do_not_call;
          return t.result({
            result: done ? t.YES : t.NO,
            steps: [
              'Queue: ALEX calling (live call), CASEY queued, DREW failed, JORDAN paused.',
              'With no sign-in: clearAICallQueue {}, then bulkDeleteAICallQueueRows with all four ids, then cancelQueuedLeadCall for ALEX with reason do_not_call.',
            ],
            expected: 'All three refuse a request with no login. Per the data rule only admins and data admins may delete queue rows.',
            observed: `Clear: ${JSON.stringify(clear.json)} (rows cancelled: ${afterClear.filter((q) => q.status === 'cancelled').map((q) => q.customer_name).join(', ')}). Delete: ${JSON.stringify(del.json)}. Cancel: HTTP ${cancel.status}; ALEX lead Do Not Call = ${alex.ai_do_not_call ? 'yes' : 'no'}, row "${left.find((q) => q.id === rows[0].id)?.status}". Rows left: ${left.length}. Vapi requests: ${vreq.join('; ') || 'none'}. Data rule lets a signed-out caller delete a queue row: ${anonDelOk ? 'yes' : 'no'}.`,
            code: {
              says: 'None of the three functions asks who is calling; all write with the service role, which bypasses the data rules. The live call is protected from clear and delete, but cancel sends Vapi a DELETE for the call and marks the lead Do Not Call.',
              excerpts: [
                snip(t, CLEAR, /const base44 = createClientFromRequest\(req\);/, 0, 12, 'clearAICallQueue: no sign-in check'),
                snip(t, BULKDEL, /const safeIds = rows\.filter/, 0, 5, 'bulkDelete: deletes everything not calling'),
                snip(t, CANCEL, /const markDNC = reason === 'do_not_call';/, 0, 16, 'cancel: marks the lead Do Not Call'),
              ],
            },
            table: { title: 'Queue rows left', columns: QCOLS, rows: left.map((q) => qRow(t, q)), highlight: ['status', 'do_not_call'] },
            where: `${CLEAR}:${lineNo(t, CLEAR, /const base44 = createClientFromRequest/)}; ${BULKDEL}:${lineNo(t, BULKDEL, /const safeIds/)}; ${CANCEL}:${lineNo(t, CANCEL, /const markDNC/)}; ${QUEUE_ENTITY} (delete rule)`,
            related: 'S7, NEW-EXT-6 (cancel uses DELETE /call, no login check).',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V12
    {
      id: 'V12', area: 'AI phone calls', title: 'Call recordings are limited to sales managers, admins and data admins on screen, but the consultant can still read the recording link and full transcript from the stored call record',
      plain: 'On the AI call screens, requests with no login and other reps are refused, the assigned consultant sees only the summary, and sales managers, admins and data admins see everything (correct). But the database permission for the stored call record lets the assigned consultant read the whole record, which includes the recording link and the full transcript, so the screen limit can be bypassed.',
      why: 'Recordings and transcripts are personal information. The app\'s own screens say only managers should hear them.',
      see: 'Live check (needs a developer): signed in as a rep, read the stored AI call record for one of your own leads directly from Base44; the recording link and full transcript are in it.',
      impact: "The app limits recordings and transcripts to managers on screen, but the consultant can read the stored call record directly, recording link and full transcript included. That is personal data the company said only managers see.",
      reproduce: [
        "Log in as a rep and open the AI call details for your own lead: only the summary is shown (correct).",
        "(developer) As the same rep, read the AICallLog record for that call through the Base44 API.",
        "The record includes recording_url and transcript_text.",
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const { l } = await seedCall(t, lead, 'lab-call-v12', { log: { call_status: 'answered', recording_url: 'https://recordings.example.test/lab-call-v12.wav', transcript_text: 'assistant: Hi Pat.\nuser: My budget is about 20k.', summary: 'Budget about 20k.' } });
          const sm = 'manager.lab@example.test';
          const m = await t.mark();
          const det = {
            anon: await t.call('getAICallDetails', { call_log_id: l.id }),
            rep2: await t.callAs('rep2@example.com', 'getAICallDetails', { call_log_id: l.id }, 'user'),
            rep1: await t.callAs('rep1@example.com', 'getAICallDetails', { call_log_id: l.id }, 'user'),
            sm: await t.callAs(sm, 'getAICallDetails', { call_log_id: l.id }, 'sales_manager'),
          };
          const recRep1 = await t.callAs('rep1@example.com', 'getAICallRecordingUrl', { call_log_id: l.id }, 'user');
          const recSm = await t.callAs(sm, 'getAICallRecordingUrl', { call_log_id: l.id }, 'sales_manager');
          const lisRep1 = await t.callAs('rep1@example.com', 'getAICallListenUrl', { call_log_id: l.id }, 'user');
          const lisSm = await t.callAs(sm, 'getAICallListenUrl', { call_log_id: l.id }, 'sales_manager');
          const d = await t.since(m);
          const rec = await t.get('AICallLog', l.id);
          const ruleRep1 = allows('user', 'AICallLog', 'read', rec, 'rep1@example.com');
          const ruleRep2 = allows('user', 'AICallLog', 'read', rec, 'rep2@example.com');
          const gateOk = det.anon.status === 401 && det.rep2.status === 403 && det.rep1.status === 200 && det.rep1.json?.log?.recording_url === undefined
            && det.sm.json?.log?.recording_url && recRep1.status === 403 && lisRep1.status === 403 && recSm.status !== 403 && lisSm.status !== 403;
          const rows = [
            { who: 'Signed out', details: det.anon.status, rec: '-', listen: '-', rule: 'no' },
            { who: 'rep2 (not assigned)', details: det.rep2.status, rec: '-', listen: '-', rule: ruleRep2 ? 'yes' : 'no' },
            { who: 'rep1 (assigned consultant)', details: `${det.rep1.status}, recording ${det.rep1.json?.log?.recording_url ? 'shown' : 'hidden'}`, rec: recRep1.status, listen: lisRep1.status, rule: ruleRep1 ? 'yes (recording_url + transcript_text included)' : 'no' },
            { who: 'sales manager', details: `${det.sm.status}, recording ${det.sm.json?.log?.recording_url ? 'shown' : 'hidden'}`, rec: recSm.status, listen: lisSm.status, rule: 'yes' },
          ];
          return t.result({
            result: gateOk && ruleRep1 ? t.YES : gateOk ? t.NO : t.YES,
            steps: [
              'An answered call to PAT EXAMPLE (consultant Test Rep One) has a recording link and a transcript.',
              'getAICallDetails, getAICallRecordingUrl and getAICallListenUrl are called signed out, as rep2, as rep1 and as a sales manager.',
              'The AICallLog read rule is checked for rep1 and rep2 (the lab does not enforce data rules; the rule from the entity file is evaluated).',
            ],
            expected: 'Only managers can reach the recording or transcript in any way.',
            observed: `Functions: ${rows.map((r) => `${r.who}: details ${r.details}, recording ${r.rec}, listen ${r.listen}`).join('; ')}. Manager recording/listen got past the access check and asked Vapi: ${vapiReqs(d).map(fmtReq).join('; ') || 'none'} (the lab's Vapi stub returns no signed recording link, so recording answers ${recSm.status}; listen answers ${lisSm.status} with monitorEnabled ${lisSm.json?.monitorEnabled}). Data rule: rep1 may read the whole call record: ${ruleRep1 ? 'yes' : 'no'}; rep2: ${ruleRep2 ? 'yes' : 'no'}.`,
            code: {
              says: 'The functions hide recording_url and transcript_text from the consultant. The AICallLog data rule lets the consultant read the record, and Base44 rules apply to whole records, so those two fields come with it.',
              excerpts: [
                snip(t, DETAILS, /const isPrivileged = \['admin', 'sales_manager', 'data_admin'\]\.includes\(user\.role\);/, 0, 15, 'Function: recording hidden from the consultant'),
                snip(t, LOG_ENTITY, /"rls": \{/, 0, 8, 'Data rule: the consultant can read the record'),
              ],
            },
            table: { title: 'Who can reach the recording', columns: [['who', 'Who'], ['details', 'Call details'], ['rec', 'Recording link'], ['listen', 'Live listen'], ['rule', 'Data rule: read record']], rows, highlight: ['rule'] },
            where: `${DETAILS}:${lineNo(t, DETAILS, /const isPrivileged/)}; ${LOG_ENTITY}:${lineNo(t, LOG_ENTITY, /"rls": \{/)}`,
            related: 'The function gates: No issue. Data-rule bypass: New. Recordings kept and not announced: P2, N5.',
            note: 'getAICallRecordingUrl and getAICallListenUrl read the Vapi key from process.env (the others use Base44 secrets); the lab set a placeholder for both. Whether process.env works on Base44 needs a live check.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V13
    {
      id: 'V13', area: 'AI phone calls', title: 'Only admins can change AI calling settings; the store allow-list then blocks other stores',
      plain: 'AI calling settings can only be saved by an admin; the list of stores allowed for AI calling by an admin or data admin. Reps and sales managers are refused. Once the store list is saved, a lead from a store not on the list cannot be queued.',
      why: 'These settings decide who gets phoned by the AI and when.',
      see: 'AI Calling settings: saved (last by the data admin, who saved the store list); store list 7001 only; a BC (7002) lead shows "Store not enabled for AI calling".',
      impact: "If these checks regressed, a rep could change who the AI phones and when, or switch on calling for other stores. Here only admins (and data admins for stores) can.",
      reproduce: [
        "Log in as a rep and try to save AI Calling settings: refused.",
        "Log in as admin and save the store list with only 7001.",
        "Create a lead for store 7002 (BC) and try to queue it: \"Store not enabled for AI calling\".",
      ],
      register: [],
      async run(t) {
        return withVapi(t, async () => {
          const admin = 'admin.lab@example.test';
          const sset = { automatic_calling_enabled: true, ...OPEN_HOURS, max_attempts: 2 };
          const qs = [{ question_text: 'Do you own the home?', question_key: 'ownership' }];
          const rep = await t.callAs('rep1@example.com', 'saveAICallingSettings', { settings: sset, questions: qs }, 'user');
          const smr = await t.callAs('manager.lab@example.test', 'saveAICallingSettings', { settings: sset, questions: qs }, 'sales_manager');
          const anon = await t.call('saveAICallingSettings', { settings: sset });
          const adm = await t.callAs(admin, 'saveAICallingSettings', { settings: sset, questions: qs }, 'admin');
          const stRep = await t.callAs('rep1@example.com', 'saveAICallingStores', { store_numbers: ['7002'] }, 'user');
          const stDa = await t.callAs('data.lab@example.test', 'saveAICallingStores', { store_numbers: ['7001', ' 7001 ', ''] }, 'data_admin');
          const saved = (await t.all('AICallingSettings'))[0] || {};
          const questions = await t.all('AIQualificationQuestion');
          const bc = await newLead(t, 'TAYLOR EXAMPLE', '+1(555)010-0061', { store_number: '7002', region: 'British Columbia', assigned_to_email: 'rep.bc@example.com', assigned_to_name: 'Test Rep BC' });
          const on = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const enqBc = await t.callAs(admin, 'enqueueLeadForAICall', { lead_id: bc.id, source: 'manual_queue' }, 'admin');
          const enqOn = await t.callAs(admin, 'enqueueLeadForAICall', { lead_id: on.id, source: 'manual_queue' }, 'admin');
          const ok = rep.status === 403 && smr.status === 403 && anon.status === 403 && adm.json?.ok && stRep.status === 403 && stDa.json?.count === 1
            && saved.updated_by_email && JSON.stringify(saved.allowed_store_numbers) === '["7001"]' && !enqBc.json?.ok && enqOn.json?.ok;
          return t.result({
            result: ok ? t.NO : t.YES,
            steps: [
              'saveAICallingSettings is called by rep1, a sales manager, a request with no login, and an admin.',
              'saveAICallingStores is called by rep1 (store 7002) and by a data admin (["7001", " 7001 ", ""]).',
              'An admin then queues a BC lead (store 7002) and an Ontario lead (store 7001).',
            ],
            expected: 'Only admin (settings) and admin/data admin (stores) succeed; the store list is cleaned to ["7001"]; only the 7001 lead is queued.',
            observed: `Settings: rep ${rep.status}, manager ${smr.status}, signed out ${anon.status}, admin ${adm.status} ${JSON.stringify(adm.json)}. Stores: rep ${stRep.status}, data admin ${JSON.stringify(stDa.json)}. Saved: max attempts ${saved.max_attempts}, stores ${JSON.stringify(saved.allowed_store_numbers)}, filter on ${saved.store_filter_enabled}, last saved by ${saved.updated_by_email}. Questions saved: ${questions.length}. Queue BC lead: ${JSON.stringify(enqBc.json)}. Queue Ontario lead: ok ${enqOn.json?.ok}.`,
            code: {
              says: 'Both save functions read the signed-in user and check the role before writing. The eligibility check refuses leads whose store is not on the saved list.',
              excerpts: [
                snip(t, SAVESET, /if \(!user \|\| user\.role !== 'admin'\)/, 1, 2, 'Settings: admin only'),
                snip(t, SAVESTORES, /if \(!user \|\| !\['admin', 'data_admin'\]/, 1, 2, 'Stores: admin or data admin'),
                snip(t, AIC, /if \(settings\.store_filter_enabled\)/, 0, 4, 'Store allow-list in the eligibility check'),
              ],
            },
            table: { title: 'Saved AI calling settings', columns: [['automatic_calling_enabled', 'Automatic'], ['max_attempts', 'Max attempts'], ['store_filter_enabled', 'Store filter'], ['allowed_store_numbers', 'Stores'], ['updated_by_email', 'Saved by']], rows: [t.pick(saved, ['automatic_calling_enabled', 'max_attempts', 'store_filter_enabled', 'allowed_store_numbers', 'updated_by_email'])], highlight: ['allowed_store_numbers', 'updated_by_email'] },
            where: `${SAVESET}:${lineNo(t, SAVESET, /user\.role !== 'admin'/)}; ${SAVESTORES}:${lineNo(t, SAVESTORES, /'admin', 'data_admin'/)}`,
            related: 'No issue.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V14
    {
      id: 'V14', area: 'AI phone calls', title: 'The AI\'s opening line does not say it is an AI or that the call is recorded; the "recording off" setting is not sent',
      plain: 'When the app starts a call it sends Vapi the first sentence the customer hears. It names "Alex with TriCoast Renovations" but does not say Alex is an AI, and does not say the call is recorded. An admin switched recording off in the settings; nothing about recording is sent to Vapi, so the switch does nothing.',
      why: 'Canadian privacy guidance requires notice of recording at the start of a call, and CRTC rules require clear identification; recordings kept against the setting are personal data held without need.',
      see: 'Live check: listen to one AI call opening, and check Vapi\'s recording setting for the assistant.',
      impact: "Customers are not told at the start that they are talking to an AI or that the call is recorded, which Canadian privacy guidance and CRTC rules expect. The \"recording off\" setting does nothing, so recordings are kept against the owner's choice.",
      reproduce: [
        "Log in as admin, AI Calling settings: switch recording off and save.",
        "Start an AI call to PAT EXAMPLE from the lead.",
        "(developer) Read the request sent to Vapi (lab outbox): the opening line names \"Alex with TriCoast Renovations\" with no AI or recording notice, and no recording option is sent.",
      ],
      register: ['P2','N5','N4'],
      async run(t) {
        return withVapi(t, async () => {
          const admin = 'admin.lab@example.test';
          await t.callAs(admin, 'saveAICallingSettings', { settings: { ...OPEN_HOURS, recording_enabled: false } }, 'admin');
          const saved = (await t.all('AICallingSettings'))[0] || {};
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const m = await t.mark();
          const r = await t.callAs(admin, 'startLeadQualificationCall', { lead_id: lead.id }, 'admin');
          const d = await t.since(m);
          const dial = vapiDials(d)[0];
          const p = dial ? bodyOf(dial) : {};
          const first = p.assistantOverrides?.firstMessage || '';
          const raw = JSON.stringify(p);
          const saysAI = /\b(ai|artificial|virtual|automated|assistant|bot)\b/i.test(first);
          const saysRec = /record/i.test(first);
          const recordingSent = /recording|recordingEnabled|artifactPlan/i.test(raw);
          const secretInUrl = /\?secret=/.test(p.assistantOverrides?.serverUrl || '');
          return t.result({
            result: !saysAI || !saysRec || !recordingSent ? t.YES : t.NO,
            steps: [
              'An admin saves AI calling settings with recording switched OFF.',
              'The admin starts an AI call to PAT EXAMPLE; the request the app sends to Vapi is read from the outbox.',
            ],
            expected: 'The opening says it is an automated/AI assistant and that the call is recorded (and why); with recording off, the request tells Vapi not to record.',
            observed: `Saved recording_enabled = ${saved.recording_enabled}. Call start: HTTP ${r.status}, ok ${r.json?.ok}. Opening line sent: "${first}". Says AI: ${saysAI ? 'yes' : 'no'}; mentions recording: ${saysRec ? 'yes' : 'no'}; any recording setting in the request: ${recordingSent ? 'yes' : 'no'}. Webhook secret travels in the server URL: ${secretInUrl ? 'yes' : 'no'}.`,
            code: {
              says: 'The opening line is built here; a comment says "virtual assistant" was left out on purpose. The request includes no recording option; the recording_enabled setting is never read when building it.',
              excerpts: [
                snip(t, AIC, /const firstMessage = `Hi/, 4, 0, 'Opening line, AI mention removed on purpose'),
                snip(t, AIC, /assistantOverrides: \{/, 0, 12, 'What is sent: no recording option'),
              ],
            },
            table: { title: 'Call request sent to Vapi', columns: [['field', 'Field'], ['value', 'Value']], rows: [{ field: 'customer.number', value: p.customer?.number }, { field: 'firstMessage', value: first }, { field: 'recording setting', value: recordingSent ? 'present' : 'absent' }, { field: 'serverUrl', value: String(p.assistantOverrides?.serverUrl || '').replace(/secret=[^&]+/, 'secret=(hidden)') }], highlight: ['value'] },
            where: `${AIC}:${lineNo(t, AIC, /const firstMessage = `Hi/)}`,
            related: 'P2, N5, N4. Secret in URL: S26.',
            note: 'The assistant\'s main prompt and recording plan live in the Vapi dashboard (not in the code); a disclosure later in the call, or recording turned off there, would need a live check.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V15
    {
      id: 'V15', area: 'AI phone calls', title: 'AI calling dashboard and analytics: sales managers, admins and data admins only, and the counts match the calls',
      plain: 'The AI Calling page\'s summary and charts come from two functions. Reps and requests with no login are refused; sales managers, admins and data admins get counts that match the queue and the calls.',
      why: 'The dashboard lists customers\' phone numbers, transcripts and recordings of live calls, so it must stay with managers; wrong counts would mislead decisions.',
      see: 'AI Calling page (as a manager): Waiting 2, In progress 1, Answered 1, Qualified 1.',
      impact: "If this regressed, reps, or anyone on the internet who knows the app’s address, could see customers' phone numbers, transcripts and live calls, or managers would make decisions on wrong counts. Here it works.",
      reproduce: [
        "Log in as a rep and open the AI Calling page: refused.",
        "Log in as a sales manager and open it.",
        "The summary shows Waiting 2, In progress 1, Answered 1, Qualified 1, matching the queue.",
      ],
      register: [],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const a = await newLead(t, 'ALEX EXAMPLE', '+1(555)010-0071');
          const b = await newLead(t, 'CASEY EXAMPLE', '+1(555)010-0072');
          const c = await newLead(t, 'DREW EXAMPLE', '+1(555)010-0073');
          await queueRow(t, a); await queueRow(t, b);
          const live = await seedCall(t, c, 'lab-call-v15');
          await t.svc().AICallLog.create({ lead_id: a.id, consultant_email: 'rep1@example.com', consultant_name: 'Test Rep One', call_status: 'answered', qualification_outcome: 'Hot Lead', duration_seconds: 120, start_time: minsFromNow(-60) });
          await t.svc().AICallLog.create({ lead_id: b.id, consultant_email: 'rep1@example.com', consultant_name: 'Test Rep One', call_status: 'no_answer', qualification_outcome: 'No Answer', duration_seconds: 0, start_time: minsFromNow(-50) });
          const sm = 'manager.lab@example.test';
          const dRep = await t.callAs('rep1@example.com', 'getAICallingDashboard', {}, 'user');
          const aRep = await t.callAs('rep1@example.com', 'getAICallingAnalytics', {}, 'user');
          const dAnon = await t.call('getAICallingDashboard', {});
          const dSm = await t.callAs(sm, 'getAICallingDashboard', {}, 'sales_manager');
          const aSm = await t.callAs(sm, 'getAICallingAnalytics', {}, 'sales_manager');
          const s = dSm.json?.summary || {};
          const mix = aSm.json?.outcome_mix || [];
          const ok = dRep.status === 403 && aRep.status === 403 && dAnon.status === 403 && s.waiting_to_call === 2 && s.in_progress === 1 && s.answered === 1 && s.qualified === 1
            && (dSm.json?.live_calls || []).length === 1 && aSm.json?.total_calls === 3;
          return t.result({
            result: ok ? t.NO : t.YES,
            steps: [
              'Queue: ALEX and CASEY queued, DREW calling (live). Calls logged: ALEX answered (Hot Lead, 2 min), CASEY no answer, DREW ringing.',
              'getAICallingDashboard and getAICallingAnalytics are called by rep1, signed out, and by a sales manager.',
            ],
            expected: 'Rep and signed out: refused. Manager: waiting 2, in progress 1, answered 1, qualified 1, one live call, 3 calls in analytics.',
            observed: `Rep: dashboard ${dRep.status}, analytics ${aRep.status}. Signed out: ${dAnon.status}. Manager summary: ${JSON.stringify(t.pick(s, ['waiting_to_call', 'in_progress', 'calls_today', 'answered', 'qualified', 'qualification_rate', 'average_call_duration']))}; live calls ${(dSm.json?.live_calls || []).map((x) => x.customer_name).join(', ')}. Analytics: total ${aSm.json?.total_calls}, outcomes ${JSON.stringify(mix)}.`,
            code: {
              says: 'Both functions check the role (admin, sales manager, data admin) before reading anything, then count the queue rows and call logs.',
              excerpts: [snip(t, DASH, /if \(!user \|\| !\['admin', 'sales_manager', 'data_admin'\]/, 1, 2, 'Role check'), snip(t, DASH, /const summary = \{/, 0, 6, 'Summary counts')],
            },
            table: { title: 'Manager dashboard summary', columns: [['waiting_to_call', 'Waiting'], ['in_progress', 'In progress'], ['answered', 'Answered'], ['qualified', 'Qualified'], ['calls_today', 'Calls today']], rows: [t.pick(s, ['waiting_to_call', 'in_progress', 'answered', 'qualified', 'calls_today'])], highlight: [] },
            where: `${DASH}:${lineNo(t, DASH, /const summary = \{/)}; ${ANALYTICS}`,
            related: 'No issue. "Calls today" counts by the UTC date, so in the evening (Toronto) it switches day early (D6).',
            note: `Run at Toronto time ${torontoNow()}; calls_today depends on the UTC date and is not used to classify.`,
            evidence: { live: live.q.id },
          });
        });
      },
    },

    // ------------------------------------------------------------------ V16
    {
      id: 'V16', area: 'AI phone calls', title: 'Anyone on the internet who knows the app’s address — no login needed — can trigger "urgent callback" alerts through the live-transfer function',
      plain: 'Live transfer passes a qualified call to the consultant. It is refused while the setting is off (works) and, outside transfer hours, creates an "Urgent callback needed" alert for the consultant instead (works). But it has no login check: anyone on the internet who knows the app’s address — no login needed — who has a call id can repeat it with hand-made requests and create as many urgent alerts as they like.',
      why: 'False urgent alerts waste consultants\' time and train them to ignore real ones.',
      see: 'Notifications for Test Rep One: three identical "Urgent callback needed for PAT EXAMPLE".',
      impact: "Anyone with a call id can create unlimited \"urgent callback\" alerts for a consultant, wasting their time and training them to ignore real ones.",
      reproduce: [
        "(developer) With live transfer on and outside transfer hours, call transferQualifiedLead three times without signing in for PAT EXAMPLE's call.",
        "Log in as Test Rep One and open notifications.",
        "Three identical \"Urgent callback needed for PAT EXAMPLE\".",
      ],
      register: ['NEW-EXT-6'],
      async run(t) {
        return withVapi(t, async () => {
          const s = await settings(t, { live_transfer_enabled: false });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          const { l } = await seedCall(t, lead, 'lab-call-v16', { log: { call_status: 'answered' } });
          const m = await t.mark();
          const off = await t.call('transferQualifiedLead', { call_log_id: l.id });
          // Start 23:59, end 00:00: no minute of the day is inside this window, so it is always "outside transfer hours".
          await t.svc().AICallingSettings.update(s.id, { live_transfer_enabled: true, live_transfer_hours_start: '23:59', live_transfer_hours_end: '00:00' });
          const r = [];
          for (let i = 0; i < 3; i++) r.push(await t.call('transferQualifiedLead', { call_log_id: l.id }));
          const d = await t.since(m);
          const notes = (d.created.Notification || []).filter((n) => n.user_email === 'rep1@example.com');
          const logAfter = await t.get('AICallLog', l.id);
          return t.result({
            result: notes.length >= 3 ? t.YES : t.NO,
            steps: [
              'An answered AI call to PAT EXAMPLE (consultant Test Rep One).',
              'With no sign-in, transferQualifiedLead is called with live transfer OFF, then three times with it ON and a transfer window that never includes the current time.',
            ],
            expected: 'Refused for a request with no login that does not come from the AI phone service (Vapi). With transfer off: refused (it is).',
            observed: `Off: ${JSON.stringify(off.json)}. On, 3 calls: ${r.map((x) => x.json?.reason).join(', ')}. Notifications to rep1: ${notes.length} ("${notes[0]?.message || ''}"). Call log: transfer_result "${logAfter.transfer_result}". Vapi requests: ${vapiReqs(d).length}.`,
            code: {
              says: 'The function takes the call id from the request and never asks who is calling. Outside transfer hours it creates a new urgent notification every time.',
              excerpts: [snip(t, TRANSFER, /const \{ call_log_id \} = await req\.json\(\)/, 2, 26, 'No sign-in check; a new alert on every call')],
            },
            table: { title: 'Notifications to Test Rep One', columns: [['user_email', 'To'], ['message', 'Message']], rows: notes.map((n) => t.pick(n, ['user_email', 'message'])), highlight: ['message'] },
            where: `${TRANSFER}:${lineNo(t, TRANSFER, /const \{ call_log_id \} = await req\.json\(\)/)}`,
            related: 'NEW-EXT-6 (no login check; transfer endpoint probably wrong).',
            note: 'Transfer hours ignore weekends set in calling days (fixed Mon-Fri) and use the lead\'s region time zone. The successful-transfer path was not run (it needs a consultant phone and calls an undocumented Vapi endpoint).',
          });
        });
      },
    },
    // ------------------------------------------------------------------ V17
    {
      id: 'V17', area: 'AI phone calls', title: 'AI call scoring reads a budget range as one huge number, and "No leaks" sends a call to human review',
      plain: 'After an answered AI call the app scores the lead out of 100 from the customer\'s answers. For the budget it deletes every character that is not a digit and reads the rest as one number, so "between $1,000 and $2,000" becomes 10002000 and earns the top budget points, while "$5k" becomes 5 and earns the lowest. Separately, any answer containing the word "leak" (even "No leaks") sends the call to "Human Review Required".',
      why: 'The score decides whether a lead is Hot, Qualified or Nurture, so small-budget customers are pushed up and real big-budget ones pushed down; false "human review" alerts waste consultants\' time.',
      see: 'AI Calling page, call log for each lead: LOW BUDGET EXAMPLE scores higher than BIG BUDGET EXAMPLE; NO LEAK EXAMPLE shows outcome "Human Review Required".',
      impact: 'Consultants are steered to the wrong leads: a $1,000–$2,000 job scores as a top budget while a $5,000 job ("$5k") scores as the lowest, and calls where the customer said "No leaks" are flagged for urgent human review. Sales time goes to the wrong customers.',
      reproduce: [
        '(developer) Create three answered AI call logs (lab: seeded) for three leads, each with the same answers except the budget or notes.',
        '(developer) Call processLeadCallOutcome with each call_log_id (the webhook does this after every call).',
        'Log in as admin, open the AI Calling page and the call details for each lead.',
        'Compare the scores: "between $1,000 and $2,000" scores higher than "$5k"; the call with "No leaks" is "Human Review Required".',
      ],
      register: ['NEW-G1-1', 'NEW-AIX-9'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const base = { timeline: 'thinking about it', ownership: 'yes, I own it', availability: 'not sure yet', interest_level: 'medium' };
          const cases = [
            ['LOW BUDGET EXAMPLE', '+1(555)010-0041', { ...base, budget: 'between $1,000 and $2,000' }],
            ['BIG BUDGET EXAMPLE', '+1(555)010-0042', { ...base, budget: '$5k' }],
            ['NO LEAK EXAMPLE', '+1(555)010-0043', { ...base, budget: '$20,000', notes: 'No leaks, the tub is just old' }],
          ];
          const rows = [];
          for (const [name, phone, answers] of cases) {
            const lead = await newLead(t, name, phone);
            const { l } = await seedCall(t, lead, `lab-call-${phone.slice(-2)}`, { log: { call_status: 'answered', structured_answers: answers, summary: 'Lab summary.' } });
            const r = await t.callAsService('processLeadCallOutcome', { call_log_id: l.id });
            const after = await t.get('AICallLog', l.id);
            rows.push({ customer: name, budget: answers.budget, notes: answers.notes || '', score: after.qualification_score, outcome: after.qualification_outcome, budget_points: (String(after.score_explanation || '').match(/Budget suitability[^,;\n]*?(\d+)\s*(?:\/|pts|points)/i) || [])[1] || '', http: r.status });
          }
          const [low, big, leak] = rows;
          const scoreWrong = Number(low.score) > Number(big.score);
          const leakWrong = leak.outcome === 'Human Review Required';
          return t.result({
            result: scoreWrong || leakWrong ? t.YES : t.NO,
            steps: [
              'Three answered AI calls are seeded with the same answers (timeline "thinking about it", owner, availability "not sure yet", interest medium).',
              'Only the budget differs: "between $1,000 and $2,000", "$5k", and "$20,000" with the note "No leaks, the tub is just old".',
              'processLeadCallOutcome is called for each call (as the webhook does after a call).',
            ],
            expected: 'The $5k customer scores at least as high as the $1,000–$2,000 customer; "No leaks" does not trigger human review.',
            observed: rows.map((r) => `${r.customer} (budget "${r.budget}"${r.notes ? `, notes "${r.notes}"` : ''}): HTTP ${r.http}, score ${r.score}, outcome "${r.outcome}"`).join('; ') + '.',
            code: {
              says: 'Budget: every non-digit is removed and the rest compared with 5000. Escalation: the whole answers object is turned into text and searched for "leak", "emergency", "safety" or "complaint", so a negative ("No leaks") matches too.',
              excerpts: [
                snip(t, AIC, /const bdNum = /, 2, 3, 'Budget digits glued together'),
                snip(t, OUTCOME, /JSON\.stringify\(log\.structured_answers\)\.toLowerCase\(\)\.match/, 1, 2, 'Keyword search over the answers'),
              ],
            },
            table: { title: 'Score per call', columns: [['customer', 'Lead'], ['budget', 'Budget answer'], ['notes', 'Notes'], ['score', 'Score'], ['outcome', 'Outcome']], rows, highlight: ['score', 'outcome'] },
            where: `${AIC}:${lineNo(t, AIC, /const bdNum = /)}; ${OUTCOME}:${lineNo(t, OUTCOME, /JSON\.stringify\(log\.structured_answers\)\.toLowerCase\(\)\.match/)}`,
            related: 'NEW-G1-1 (budget), NEW-AIX-9 (escalation keyword check; the other parts of that item are not tested here).',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V18
    {
      id: 'V18', area: 'AI phone calls', title: 'A personal voicemail greeting is recorded as an answered call',
      plain: 'When a call ends the app decides whether a person answered or it reached voicemail. It removes known voicemail phrases from what the other side said and, if three or more words are left, treats it as a live person. A greeting such as "You have reached the Test family, please leave a message after the tone" leaves "the Test family" and counts as answered.',
      why: 'An answered call is not retried, so the customer is never reached, and the call counts as a contact in the reports.',
      see: 'AI Calling page: the call to VOICEMAIL EXAMPLE shows "answered"; the call to MACHINE EXAMPLE (plain greeting) shows "voicemail".',
      impact: 'Customers whose voicemail has a personal greeting (very common) are logged as reached, so the AI does not try again and the consultant is told a conversation happened. Those leads go cold and the contact-rate reports are inflated.',
      reproduce: [
        '(developer) Have two AI calls in progress (lab: seeded).',
        '(developer) POST a signed Vapi end-of-call-report to receiveVapiCallWebhook whose transcript is only "user: You have reached the Test family, please leave a message after the tone."',
        '(developer) POST another whose transcript is only "user: Please leave a message after the tone."',
        'Log in as admin, open the AI Calling page: the first call is "answered", the second "voicemail".',
      ],
      register: ['NEW-SEC-3'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          t.aiAnswer(() => ({ summary: 'Lab summary.' }));
          const a = await newLead(t, 'VOICEMAIL EXAMPLE', '+1(555)010-0051');
          const b = await newLead(t, 'MACHINE EXAMPLE', '+1(555)010-0052');
          const ca = await seedCall(t, a, 'lab-call-vm-a'); const cb = await seedCall(t, b, 'lab-call-vm-b');
          const personal = 'user: You have reached the Test family, please leave a message after the tone.';
          const plainVm = 'user: Please leave a message after the tone.';
          const ra = await postWebhook(t, endEvent('lab-call-vm-a', { transcript: personal, summary: 'Greeting only.' }));
          const rb = await postWebhook(t, endEvent('lab-call-vm-b', { transcript: plainVm, summary: 'Greeting only.' }));
          const la = await t.get('AICallLog', ca.l.id); const lb = await t.get('AICallLog', cb.l.id);
          const qa = await t.get('AICallQueue', ca.q.id); const qb = await t.get('AICallQueue', cb.q.id);
          const rows = [
            { customer: 'VOICEMAIL EXAMPLE', transcript: personal, status: la.call_status, outcome: la.qualification_outcome, queue: qa.status },
            { customer: 'MACHINE EXAMPLE', transcript: plainVm, status: lb.call_status, outcome: lb.qualification_outcome, queue: qb.status },
          ];
          return t.result({
            result: la.call_status === 'answered' ? t.YES : t.NO,
            steps: [
              'Two AI calls are in progress (VOICEMAIL EXAMPLE and MACHINE EXAMPLE).',
              `A signed end-of-call report arrives for each. The only words from the other side: "${personal.slice(6)}" and "${plainVm.slice(6)}".`,
            ],
            expected: 'Both are recorded as voicemail and the leads are queued for another try.',
            observed: `HTTP ${ra.status}/${rb.status}. VOICEMAIL EXAMPLE: call status "${la.call_status}", outcome "${la.qualification_outcome}", queue "${qa.status}". MACHINE EXAMPLE: call status "${lb.call_status}", outcome "${lb.qualification_outcome}", queue "${qb.status}".`,
            code: {
              says: 'The check strips the known voicemail phrases and counts what is left; three remaining words ("the test family") mean "live person", so the voicemail rules are skipped.',
              excerpts: [snip(t, AIC, /function hasLiveUserDialogue/, 0, 11, 'Three leftover words = a live person')],
            },
            table: { title: 'Call classification', columns: [['customer', 'Lead'], ['transcript', 'What the other side said'], ['status', 'Call status'], ['outcome', 'Outcome'], ['queue', 'Queue']], rows, highlight: ['status'] },
            where: `${AIC}:${lineNo(t, AIC, /function hasLiveUserDialogue/)}`,
            related: 'NEW-SEC-3. Calls marked answered are not retried: A1.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V19
    {
      id: 'V19', area: 'AI phone calls', title: 'The customer asked for a site visit, the booking did not go through, and nobody is told',
      plain: 'During an AI call the customer can ask for a visit. If the booking step fails (no free time, error), the call log says "appointment requested" but no appointment exists. The outcome step then closes the queue row as completed, the lead is not Qualified, and the consultant gets no notification or email.',
      why: 'A customer who asked to be visited is left waiting; nobody follows up, and the AI will not call again.',
      see: 'AI Calling page: the call for VISIT EXAMPLE is completed with outcome Nurture (or lower); Test Rep One has no notification about it.',
      impact: 'The warmest leads (customers who asked for a visit) can be lost: the queue row is closed, the consultant is not alerted and the AI will not call back. Each one is a likely sale that nobody follows up.',
      reproduce: [
        '(developer) Have an answered AI call for VISIT EXAMPLE whose call log has appointment_requested = true and no appointment_id (the booking failed).',
        '(developer) Call processLeadCallOutcome with that call_log_id.',
        'Log in as Test Rep One: no notification or email about VISIT EXAMPLE.',
        'Log in as admin, AI Calling page: the queue row is "completed" and the outcome is not Qualified.',
      ],
      register: ['NEW-AI-1'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const lead = await newLead(t, 'VISIT EXAMPLE', '+1(555)010-0061');
          const answers = { timeline: 'thinking about it', ownership: 'yes, I own it', availability: 'not sure yet', interest_level: 'medium', budget: 'not sure' };
          const { q, l } = await seedCall(t, lead, 'lab-call-visit', { log: { call_status: 'answered', appointment_requested: true, structured_answers: answers, summary: 'Customer asked for a site visit next Tuesday morning; the booking did not complete.' } });
          const m = await t.mark();
          const r = await t.callAsService('processLeadCallOutcome', { call_log_id: l.id });
          const d = await t.since(m);
          const logAfter = await t.get('AICallLog', l.id); const qAfter = await t.get('AICallQueue', q.id);
          const notes = (d.created.Notification || []).filter((n) => n.user_email === 'rep1@example.com');
          const mails = d.emails.filter((e) => toList(e.to).includes('rep1@example.com'));
          const silent = !notes.length && !mails.length;
          return t.result({
            result: silent ? t.YES : t.NO,
            steps: [
              'An answered AI call for VISIT EXAMPLE (rep Test Rep One) is seeded: the customer asked for a visit (appointment_requested = true) but no appointment was booked. Answers: owner, timeline "thinking about it", budget "not sure", availability "not sure yet" (a middle score, below the Hot Lead mark of 80).',
              'processLeadCallOutcome is called for the call (as the webhook does).',
            ],
            expected: 'The consultant is notified (and/or emailed) that the customer wants a visit that is not booked; the row stays open for follow-up. (A call that scores 80 or more is a Hot Lead and does notify; the gap is for every lower score.)',
            observed: `HTTP ${r.status}. Outcome "${logAfter.qualification_outcome}", score ${logAfter.qualification_score}. Queue row "${qAfter.status}". Notifications to rep1: ${notes.length}${notes.length ? ` (${notes.map((n) => n.message).join(' | ')})` : ''}. Emails to rep1: ${mails.length}.`,
            code: {
              says: '"Qualified" needs an appointment id. appointment_requested only closes the queue row as completed; the notification goes out only for Hot Lead, Qualified, Callback Requested or Human Review Required.',
              excerpts: [
                snip(t, OUTCOME, /const siteVisitBooked = /, 0, 9, 'No booking: at most Nurture'),
                snip(t, OUTCOME, /if \(stopOutcomes\.includes\(outcome\) \|\| log\.appointment_requested\)/, 0, 1, 'Requested visit closes the row'),
                snip(t, OUTCOME, /const actionRequired = /, 0, 1, 'Who gets notified'),
              ],
            },
            table: { title: 'After the outcome step', columns: [['field', 'Field'], ['value', 'Value']], rows: [{ field: 'appointment_requested', value: String(logAfter.appointment_requested) }, { field: 'appointment_id', value: logAfter.appointment_id || '(none)' }, { field: 'outcome', value: logAfter.qualification_outcome }, { field: 'queue status', value: qAfter.status }, { field: 'notifications to the rep', value: String(notes.length) }], highlight: ['value'] },
            where: `${OUTCOME}:${lineNo(t, OUTCOME, /log\.appointment_requested\)/)}`,
            related: 'NEW-AI-1.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V20
    {
      id: 'V20', area: 'AI phone calls', title: 'A phone number with an extension is dialled as an international number',
      plain: 'Before calling, the app turns the lead\'s phone into international format. It keeps only the digits; anything that is not 10 or 11 digits just gets a "+" in front. "905-555-1234 x22" becomes +905555123422 (a number in Turkey) and a 7-digit "555-1234" becomes +5551234.',
      why: 'The AI dials whoever owns an unrelated foreign number (cost, privacy) instead of the customer, and the customer is never reached.',
      see: 'Live check not needed: the request the app sends to Vapi is shown below.',
      impact: 'Leads whose phone was typed with an extension or without area code are dialled as foreign numbers: the call costs international minutes, whoever owns that foreign number hears the customer’s name, and the real customer is never called. The same normaliser pattern is used for texts (sendSms.ts, not run here).',
      reproduce: [
        'Log in as admin and create a lead EXT EXAMPLE with phone "905-555-1234 x22", and one SHORT EXAMPLE with phone "555-1234".',
        'Start an AI call on each from the lead (AI Calling must be set up).',
        '(developer) Read the call request sent to Vapi (lab outbox): customer.number is +905555123422 and +5551234.',
      ],
      register: ['NEW-EXT-4'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, OPEN_HOURS);
          const admin = 'admin.lab@example.test';
          const leads = [await newLead(t, 'EXT EXAMPLE', '905-555-1234 x22'), await newLead(t, 'SHORT EXAMPLE', '555-1234'), await newLead(t, 'NORMAL EXAMPLE', '+1(555)010-0071')];
          const rows = [];
          for (const ld of leads) {
            const m = await t.mark();
            const r = await t.callAs(admin, 'startLeadQualificationCall', { lead_id: ld.id }, 'admin');
            const d = await t.since(m);
            const dial = vapiDials(d)[0];
            rows.push({ customer: ld.customer_name, typed: ld.phone, dialled: dial ? bodyOf(dial).customer?.number : '(no call)', http: r.status });
          }
          const bad = rows.slice(0, 2).filter((r) => r.dialled && !/^\+1\d{10}$/.test(r.dialled));
          return t.result({
            result: bad.length ? t.YES : t.NO,
            steps: [
              'Three leads: phone "905-555-1234 x22" (with extension), "555-1234" (no area code), and a normal "+1(555)010-0071".',
              'An admin starts an AI call on each; the number in the request to Vapi is read from the outbox.',
            ],
            expected: 'The extension is dropped (+19055551234) or the lead is refused as having an unusable phone; a 7-digit number is refused. Nothing is dialled outside North America.',
            observed: rows.map((r) => `"${r.typed}" → ${r.dialled} (HTTP ${r.http})`).join('; ') + '.',
            code: { says: 'Digits only; 10 digits get +1, 11 starting with 1 get +, everything else just gets + in front.', excerpts: [snip(t, AIC, /export function normalizePhone/, 0, 8, 'Phone normaliser')] },
            table: { title: 'Number dialled', columns: [['customer', 'Lead'], ['typed', 'Phone on the lead'], ['dialled', 'Number sent to Vapi']], rows, highlight: ['dialled'] },
            where: `${AIC}:${lineNo(t, AIC, /export function normalizePhone/)}`,
            related: 'NEW-EXT-4 (sendSms.ts has the same pattern; not run here).',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V21
    {
      id: 'V21', area: 'AI phone calls', title: 'Internal lead notes, other customers\' names and access codes are sent to the AI phone service',
      plain: 'When a call starts, the app adds the lead\'s internal notes to the AI\'s instructions and again as call data, and tells the AI to confirm "buzz code, lockbox, parking, concierge" details with whoever answers the customer’s phone (it may not be the customer). The notes can hold another customer\'s name (duplicate flags), text from inbound emails and lockbox codes. The consultant\'s own email and phone are sent too.',
      why: 'Personal data of other customers and home access codes go to an outside vendor (Vapi, US) and its AI provider, and the AI may read them out to whoever picks up the customer’s phone.',
      see: 'Not visible in a screen; the request sent to Vapi is shown below.',
      impact: 'Privacy: other customers\' names, inbound email text and home access codes leave the company for a US vendor on every call, and the AI is told to repeat access details to whoever answers the customer’s phone. Someone else in the house or a wrong number answering could learn a lockbox code.',
      reproduce: [
        'Log in as admin and open lead PAT EXAMPLE.',
        'Put in its notes: "DUPLICATE CLIENT — matched existing lead #1042 (SAM EXAMPLE). Lockbox code 4321 at side door."',
        'Start an AI call on the lead.',
        '(developer) Read the call request sent to Vapi (lab outbox): the notes appear in the system message and in variableValues (customer_notes, notes), with the consultant\'s email.',
      ],
      register: ['NEW-AIX-2', 'NEW-EXT-8'],
      async run(t) {
        return withVapi(t, async () => {
          // An assistant id is always configured on live (calls need one); without it the app skips adding the notes to the AI instructions.
          await settings(t, { ...OPEN_HOURS, vapi_assistant_id: 'lab-assistant-placeholder' });
          const admin = 'admin.lab@example.test';
          const notes = 'DUPLICATE CLIENT — matched existing lead #1042 (SAM EXAMPLE). Lockbox code 4321 at side door. Email text: "Hi, my neighbour JO EXAMPLE recommended you."';
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001', { notes });
          const m = await t.mark();
          const r = await t.callAs(admin, 'startLeadQualificationCall', { lead_id: lead.id }, 'admin');
          const d = await t.since(m);
          const dial = vapiDials(d)[0];
          const p = dial ? bodyOf(dial) : {};
          const vv = p.assistantOverrides?.variableValues || {};
          const sys = (p.assistantOverrides?.model?.messages || []).map((x) => x.content).join('\n') + (p.assistantOverrides?.model?.systemPrompt || '');
          const inPrompt = sys.includes('SAM EXAMPLE') && sys.includes('4321');
          const inVars = String(vv.customer_notes || '').includes('SAM EXAMPLE') || String(vv.notes || '').includes('SAM EXAMPLE');
          const asksAccess = /buzz code, lockbox/i.test(sys);
          const rows = [
            { place: 'System instructions (model messages)', has: inPrompt ? 'other customer\'s name + lockbox code' : 'not present' },
            { place: 'variableValues.customer_notes / notes', has: inVars ? 'full notes' : 'not present' },
            { place: 'Instruction to confirm access details', has: asksAccess ? 'yes ("buzz code, lockbox, parking, concierge")' : 'no' },
            { place: 'variableValues.consultant_email / consultant_phone', has: `${vv.consultant_email || '(empty)'} / ${vv.consultant_phone || '(empty)'}` },
            { place: 'variableValues.customer_email / address', has: `${vv.customer_email || '(empty)'} / ${vv.address || '(empty)'}` },
          ];
          return t.result({
            result: inPrompt || inVars ? t.YES : t.NO,
            steps: [
              `Lead PAT EXAMPLE has internal notes: "${notes}"`,
              'An admin starts an AI call; the request to Vapi is read from the outbox.',
            ],
            expected: 'Only what the AI needs for this call (first name, project type, store) is sent; internal notes, other customers\' names and access codes are not.',
            observed: `HTTP ${r.status}. Notes in the AI instructions: ${inPrompt ? 'yes' : 'no'}; in call data: ${inVars ? 'yes' : 'no'}; AI told to confirm access details: ${asksAccess ? 'yes' : 'no'}. Consultant email sent: ${vv.consultant_email ? 'yes' : 'no'}.`,
            code: {
              says: 'The notes (up to 1,500 characters) are added as a system message with an instruction to confirm site-access details, and sent again in full as customer_notes and notes.',
              excerpts: [
                snip(t, AIC, /const notesBlock = leadNotes/, 1, 4, 'Notes in the AI instructions'),
                snip(t, AIC, /customer_notes: lead\.notes/, 0, 4, 'Notes and consultant contact in the call data'),
              ],
            },
            table: { title: 'What the request to Vapi carries', columns: [['place', 'Where'], ['has', 'What']], rows, highlight: ['has'] },
            where: `${AIC}:${lineNo(t, AIC, /const notesBlock = leadNotes/)},${lineNo(t, AIC, /customer_notes: lead\.notes/)}`,
            related: 'NEW-AIX-2, NEW-EXT-8.',
            note: 'In the lab the Vapi assistant is a placeholder with an empty prompt, so the notes are the only extra system messages; on live they are appended to the assistant\'s own prompt. The consultant phone is empty here only because the lab rep has none on file.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V22
    {
      id: 'V22', area: 'AI phone calls', title: 'A lead with region "BC" is called on Toronto time',
      plain: 'Calling hours are checked in the lead\'s local time. The time-zone list only knows the full names ("British Columbia", "Alberta", "Ontario"...). A lead whose region is written "BC" falls back to Toronto time, so it can be called three hours early (6 am in Vancouver for a 9 am window). There are no public holidays either.',
      why: 'Calls outside permitted hours break telemarketing rules and annoy customers.',
      see: 'AI Calling page: BC EXAMPLE shows "calling" while BRITISH COLUMBIA EXAMPLE was refused as outside calling hours.',
      impact: 'Customers in BC, Alberta and other provinces whose region is stored as a short code can be phoned by the AI hours before the allowed window, a CRTC calling-hours breach and an early-morning call for the customer. Holidays are never excluded.',
      reproduce: [
        'Log in as admin, AI Calling settings: calling hours from one hour before to one hour after the current Toronto time, every day.',
        'Create two leads in Vancouver: one with region "BC", one with region "British Columbia".',
        'Start an AI call on each (not forced).',
        'The "British Columbia" lead is refused (outside hours in Vancouver); the "BC" lead is called.',
      ],
      register: ['A6'],
      async run(t) {
        return withVapi(t, async () => {
          const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
          const T = (Number(parts.find((x) => x.type === 'hour').value) % 24) * 60 + Number(parts.find((x) => x.type === 'minute').value);
          const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
          const win = { calling_days: ALL_DAYS, calling_hours_start: hm(Math.max(0, T - 60)), calling_hours_end: hm(Math.min(1439, T + 60)) };
          await settings(t, win);
          const vanNow = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
          const admin = 'admin.lab@example.test';
          const rows = [];
          for (const [name, phone, region] of [['BC EXAMPLE', '+1(555)010-0081', 'BC'], ['BRITISH COLUMBIA EXAMPLE', '+1(555)010-0082', 'British Columbia']]) {
            const ld = await newLead(t, name, phone, { region, store_number: '7002', assigned_to_email: 'rep.bc@example.com', assigned_to_name: 'Test Rep BC', address: '1 EXAMPLE STREET, VANCOUVER BC' });
            const m = await t.mark();
            const r = await t.callAs(admin, 'startLeadQualificationCall', { lead_id: ld.id }, 'admin');
            const d = await t.since(m);
            rows.push({ customer: name, region, called: vapiDials(d).length ? 'yes' : 'no', answer: JSON.stringify(r.json).slice(0, 160) });
          }
          const [bc, full] = rows;
          return t.result({
            result: bc.called === 'yes' && full.called === 'no' ? t.YES : bc.called === 'no' ? t.NO : t.INFO,
            steps: [
              `Calling hours ${win.calling_hours_start}–${win.calling_hours_end}, every day (the current Toronto time ±1 hour; Vancouver is now ${vanNow}, outside that window).`,
              'Two Vancouver leads: region "BC" and region "British Columbia". An admin starts an AI call on each (no force).',
            ],
            expected: 'Both are refused: it is outside calling hours in Vancouver.',
            observed: rows.map((r) => `${r.customer} (region "${r.region}"): call placed ${r.called}; answer ${r.answer}`).join('; ') + '.',
            code: { says: 'Only full region names are in the map; anything else uses the default time zone (Toronto).', excerpts: [snip(t, AIC, /const REGION_TZ/, 0, 13, 'Region → time zone, Toronto fallback')] },
            table: { title: 'Call attempts', columns: [['customer', 'Lead'], ['region', 'Region'], ['called', 'Call placed']], rows, highlight: ['called'] },
            where: `${AIC}:${lineNo(t, AIC, /const REGION_TZ/)}`,
            related: 'A6.',
            note: 'Whether live leads store "BC"/"AB"/"ON" depends on the intake route (the Home Depot API converts codes to full names, L01); hand-entered or imported leads may not. Holidays are not tested here.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V23
    {
      id: 'V23', area: 'AI phone calls', title: 'When no sales consultant is free, the AI offers site visits with a subcontractor or a finance user',
      plain: 'When the lead\'s own consultant has no slot, the AI\'s availability check widens the search. Its last fallback is every active user who is not an admin, so subcontractors, finance, scheduling and project managers count as consultants; their calendars are empty, so they look fully available.',
      why: 'The customer is promised a site visit with someone who does not do sales visits; nobody turns up, or the wrong person is sent.',
      see: 'The availability answer offers times "with Lab Subcontractor" / "Lab Finance".',
      impact: 'A customer can be booked, and told by the AI, that a subcontractor or finance employee will come to do the sales visit. The visit fails or the wrong person goes, and the lead is lost.',
      reproduce: [
        'Log in as admin and put all sales consultants on leave (Rep Capacity: on leave, no dates).',
        'Make sure a subcontractor user and a finance user exist and are active.',
        'Create a Quebec lead with an address and no assigned consultant.',
        '(developer) Call vapiCheckAvailability with that lead id and a date next week: the offered slots name the subcontractor or the finance user.',
      ],
      register: ['NEW-G1-5'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { calling_days: ['mon', 'tue', 'wed', 'thu', 'fri'], calling_hours_start: '09:00', calling_hours_end: '20:00' });
          await t.user('sub.lab@example.test', 'subcontractor', { full_name: 'Lab Subcontractor', region: 'Quebec' });
          await t.user('finance.lab@example.test', 'finance', { full_name: 'Lab Finance', region: 'Quebec' });
          for (const rep of ['rep1@example.com', 'rep2@example.com', 'rep.bc@example.com']) await t.svc().RepCapacityConfig.create({ rep_email: rep, on_leave: true });
          // Lab artefact: the lab's own service account is a User row (role service) and would also count; it does not exist on live, so it is set inactive here.
          for (const u of (await t.all('User')).filter((x) => x.role === 'service')) await t.svc().User.update(u.id, { is_active: false });
          const lead = await newLead(t, 'QUINN EXAMPLE', '+1(555)010-0091', { region: 'Quebec', store_number: '', store_name: '', assigned_to_email: '', assigned_to_name: '', address: '1 EXAMPLE STREET, TESTVILLE QC', latitude: 45.5, longitude: -73.57 });
          const date = weekdayAhead(7);
          const r = await t.call('vapiCheckAvailability', { lead_id: lead.id, toolCallList: [{ id: 'tc1', function: { name: 'checkAvailability', arguments: { RequestedDateTime: date } } }] });
          let res = {}; try { res = JSON.parse(r.json?.results?.[0]?.result || '{}'); } catch { /* keep empty */ }
          const users = await t.all('User');
          const roleOf = (name) => users.find((u) => u.full_name === name)?.role || '?';
          const offered = (res.available_slots || []).map((s) => ({ date: s.date, start: s.start, consultant: s.consultant, role: roleOf(s.consultant) }));
          const nonSales = offered.filter((s) => ['subcontractor', 'finance'].includes(s.role));
          return t.result({
            result: nonSales.length ? t.YES : offered.length ? t.INFO : t.NO,
            steps: [
              'All three sales consultants are on leave (RepCapacityConfig on_leave, no dates). A subcontractor and a finance user (both region Quebec) exist.',
              `A Quebec lead (QUINN EXAMPLE) with an address and no assigned consultant asks the AI's availability check for ${date}.`,
            ],
            expected: 'No slot is offered (or only with a sales consultant); the AI says a consultant will call back.',
            observed: `HTTP ${r.status}. Offered: ${offered.length ? offered.map((s) => `${s.date} ${s.start} with ${s.consultant} (role ${s.role})`).join('; ') : 'none'}. Message: "${String(res.message || res.error || '').slice(0, 200)}".`,
            code: { says: 'The last fallback adds every user who is not admin and not inactive, whatever their job.', excerpts: [snip(t, ROUTE, /\/\/ 4\. Fallback/, 0, 4, 'Fallback: any non-admin user')] },
            table: { title: 'Slots offered to the customer', columns: [['date', 'Date'], ['start', 'Time'], ['consultant', 'With'], ['role', 'Role']], rows: offered, highlight: ['role'] },
            where: `${ROUTE}:${lineNo(t, ROUTE, /\/\/ 4\. Fallback/)}`,
            related: 'NEW-G1-5. vapiCheckAvailability has no caller check: S7.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V24
    {
      id: 'V24', area: 'AI phone calls', title: 'The AI still calls a customer who already has a booked visit and a quote',
      plain: 'A lead stays callable while its status is New or Pending and it is not marked qualified. Booking a site visit or creating a quote does not change that, and the call check does not look at either. So a queued call (for example a retry) still goes out to a customer who already has a visit booked and a quote.',
      why: 'The customer is called again by a robot asking to book a visit they already have; on a booking the AI overwrites the existing visit.',
      see: 'AI Calling page: PAT EXAMPLE goes to "calling" although the lead shows a site visit date and has a quote.',
      impact: 'Customers who are already booked, or already have a quote, get an AI sales call asking them to book, which looks disorganised and can overwrite the real visit date. It also spends Vapi minutes for nothing.',
      reproduce: [
        'Log in as admin and open a New lead PAT EXAMPLE that has a site visit date set (in 3 days) and a quote created from it.',
        'Make sure the lead has a queued AI call that is due (e.g. a retry).',
        '(developer) Run processAICallQueue (the 10-minute automation).',
        'AI Calling page: PAT EXAMPLE goes to "calling".',
      ],
      register: ['NEW-JRN-11'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { automatic_calling_enabled: true, ...OPEN_HOURS });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001', { site_visit_date: weekdayAhead(3) });
          const quote = await t.svc().Quote.create({ quote_number: 'Q-TEST-0001', lead_id: lead.id, customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', store_number: '7001', sales_rep_email: 'rep1@example.com', status: 'Draft', total: 22600 });
          const q = await queueRow(t, lead, { attempts: 1, source: 'retry' });
          const m = await t.mark();
          const run = await t.callAsService('processAICallQueue', { max_per_run: 10 });
          const d = await t.since(m);
          const dials = vapiDials(d);
          const after = await t.get('AICallQueue', q.id);
          return t.result({
            result: dials.length ? t.YES : t.NO,
            steps: [
              `Lead PAT EXAMPLE (status New) has a site visit on ${lead.site_visit_date} and a quote ${quote.quote_number}.`,
              'A retry for the lead is queued and due; automatic calling is on, inside calling hours.',
              'processAICallQueue is called (as the 10-minute automation would).',
            ],
            expected: 'The call is skipped (and the row closed) because the customer already has a visit and a quote.',
            observed: `Processor: ${JSON.stringify(run.json)}. Calls sent to Vapi: ${dials.length}${dials.length ? ` (to ${bodyOf(dials[0]).customer?.number})` : ''}. Queue row now "${after.status}".`,
            code: {
              says: 'Eligibility looks at phone, Do Not Call, status New/Pending, already-qualified and the store list. A booked visit or an existing quote is not checked.',
              excerpts: [snip(t, AIC, /export function isLeadEligible/, 0, 16, 'What makes a lead callable')],
            },
            table: { title: 'Queue row', columns: QCOLS, rows: [qRow(t, after)], highlight: ['status'] },
            where: `${AIC}:${lineNo(t, AIC, /export function isLeadEligible/)}`,
            related: 'NEW-JRN-11.',
          });
        });
      },
    },

    // ------------------------------------------------------------------ V25
    {
      id: 'V25', area: 'AI phone calls', title: 'AI call results are sent back to an address the app no longer answers on',
      plain: 'When the app starts an AI call it tells the phone service (Vapi) where to send the result of the call. That address is written into the code. In the reviewed code it is the old Base44 address (tricoast-os.base44.app), which does not answer any more since the app moved to tricoast-os.com.',
      why: 'Call results (booked, not interested, Do Not Call, call summary) never come back to the app, so leads stay "calling" and Do Not Call requests are lost.',
      see: 'AI Calling page: calls stay "calling" and never get a result; the call log has no transcript or summary.',
      impact: 'Every AI call result is lost: customers who asked not to be called again can be called again, and qualified leads are not marked. Found on the Live monitor (L17/L18).',
      reproduce: [
        'Log in as admin and turn on automatic calling inside calling hours.',
        'Queue an AI call for a New lead PAT EXAMPLE and let the 10-minute automation run.',
        '(developer) Look at the call request sent to Vapi: the serverUrl field is the address results are sent to.',
      ],
      register: ['L17', 'L18'],
      async run(t) {
        return withVapi(t, async () => {
          await settings(t, { automatic_calling_enabled: true, ...OPEN_HOURS });
          const lead = await newLead(t, 'PAT EXAMPLE', '+1(555)010-0001');
          await queueRow(t, lead);
          const m = await t.mark();
          const run = await t.callAsService('processAICallQueue', { max_per_run: 10 });
          const d = await t.since(m);
          const dials = vapiDials(d);
          const url = dials.length ? String(bodyOf(dials[0]).assistantOverrides?.serverUrl || bodyOf(dials[0]).serverUrl || '') : '';
          let host = '';
          try { host = url ? new URL(url).host : ''; } catch { host = url; }
          const dead = /base44\.app$/i.test(host);
          return t.result({
            result: !url ? t.INFO : dead ? t.YES : t.NO,
            steps: [
              'Automatic calling is on, inside calling hours; a call for the New lead PAT EXAMPLE is queued and due.',
              'processAICallQueue is called (as the 10-minute automation would).',
              'The serverUrl (assistantOverrides) in the call request sent to Vapi is read (the secret in it is not shown).',
            ],
            expected: 'Results are sent to the address the app answers on (tricoast-os.com).',
            observed: dials.length
              ? 'Call sent to Vapi. Results go to host "' + (host || 'none') + '" (path ' + (url ? new URL(url).pathname : 'none') + ').'
              : 'No call was sent to Vapi (processor: ' + JSON.stringify(run.json) + '), so the address could not be checked.',
            code: { says: 'The address results are sent to is written into the code as baseUrl.', excerpts: [snip(t, AIC, /const baseUrl = /, 1, 6, 'Where call results are sent')] },
            where: AIC + ':' + lineNo(t, AIC, /const baseUrl = /),
            related: 'Live System Log L17/L18 (old base44.app address).',
          });
        });
      },
    },
  ],
};
