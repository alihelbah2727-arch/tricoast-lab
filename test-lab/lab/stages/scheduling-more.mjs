// Stage 5: Scheduling, part 2 (S13+). Same stage as scheduling.mjs (merged by
// key). Covers the scheduling gate (updateSchedulingStep), trade / delivery-date
// notices to purchasing and finance, the weekly purchasing reminder, "materials
// arrived", the Map's "Find best appointment" and the Outlook calendar.
//
// Dates are computed at run time relative to today. Functions that compute dates
// are run with the process time zone set to UTC (Base44 runs in UTC).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STEP = 'base44/functions/updateSchedulingStep/entry.ts';
const TRADE = 'base44/functions/notifyTradeScheduled/entry.ts';
const TRADEDLG = 'src/components/quote/TradeScheduleDialog.jsx';
const DELIV = 'base44/functions/notifyCustomerDeliveryDate/entry.ts';
const GRID = 'src/components/scheduling/SchedulingDataGrid.jsx';
const WEEKLY = 'base44/functions/weeklyDeliveryStartReminder/entry.ts';
const ARRIVED = 'base44/functions/notifySchedulingMaterialsArrived/entry.ts';
const BEST = 'base44/functions/findBestAppointment/entry.ts';
const ROUTE = 'base44/shared/routeScheduling.ts';
const CAL = 'base44/functions/getOutlookCalendarEvents/entry.ts';
const OSTAT = 'base44/functions/getOutlookConnectionStatus/entry.ts';
const FUCAL = 'src/components/leads/FollowUpCalendar.jsx';
const QUOTE_ENTITY = 'base44/entities/Quote.jsonc';
const READY = 'base44/functions/checkSchedulingReadiness/entry.ts';
const AUTOASSIGN = 'base44/shared/autoAssignRep.ts';
const TIMEOFF = 'base44/functions/syncTimeOffToRepCapacity/entry.ts';
const ROUGH = 'base44/functions/saveRoughMaterials/entry.ts';

// ---- Small helpers (copied from scheduling.mjs / payments.mjs / finance.mjs; not in the kit) ----

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
function ymd(n = 0) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dow = (s) => DAYS[new Date(s + 'T12:00:00').getDay()];
const longDate = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function daysToNext(weekday, min) {
  for (let n = min; n < min + 7; n++) if (new Date(ymd(n) + 'T12:00:00').getDay() === weekday) return n;
  return min;
}
/** Run with the process time zone set to UTC, as on Base44. */
async function inUTC(fn) {
  const old = process.env.TZ;
  process.env.TZ = 'UTC';
  try { return await fn(); } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
}

async function staff(t) {
  await t.user('sched1@example.com', 'scheduling', { full_name: 'Test Scheduler', assigned_districts: ['Durham'] });
  await t.user('admin1@example.com', 'admin', { full_name: 'Test Admin' });
  await t.user('po1@example.com', 'po_orderer', { full_name: 'Test Purchasing' });
  await t.user('fin1@example.com', 'finance', { full_name: 'Test Finance' });
}
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', district: 'Durham', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}
async function readyJob(t, extra = {}) {
  const e = t.svc();
  const q = await newQuote(t, { status: 'Sold', sold_date: ymd(-2), customer_signature_date: ymd(-1), ...extra });
  await e.QuoteReport.create({ quote_id: q.id, payment_1_verified: true });
  return q;
}
const notifsOf = async (t, qid) => (await t.all('Notification')).filter((n) => n.quote_id === qid);
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Only invented addresses are shown; other accounts in the lab database (e.g. admins kept between resets) are counted. */
const lab = (e) => /@example\.(com|test)$/i.test(String(e || ''));
const showList = (arr) => { const a = [...new Set(arr)]; const s = a.filter(lab); const o = a.length - s.length; return `${s.join(', ') || '(none)'}${o ? ` (+${o} other admin account(s) of the lab database)` : ''}`; };

/** Entity data rule checker (the lab does not enforce entity rules). Copied from finance.mjs. */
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
async function allows(t, email, role, entity, op, rec) {
  return ruleAllows(entityRule(entity, op), { id: await t.userId(email), email, role }, rec);
}

/**
 * Microsoft Graph calendar answers for one case. The lab's Graph stand-in only
 * knows mailbox calls and answers anything else with HTTP 400; this adds a
 * /me/calendarView answer (registered once per platform). With no events set it
 * gives the same 400 answer as before, so other cases see no difference.
 */
const calState = new WeakMap();
function calendarGraph(t, events) {
  const env = t.platform.env;
  if (!calState.has(env)) {
    const st = { events: null };
    calState.set(env, st);
    env.onFetch(/graph\.microsoft\.com\/v1\.0\/me\/calendarView/, (req) => {
      if (!st.events) return { status: 400, body: `test lab: unexpected Graph call ${req.method} ${new URL(req.url).pathname}` };
      const top = Number(new URL(req.url).searchParams.get('$top')) || 10;
      return { json: { value: st.events.slice(0, top), ...(st.events.length > top ? { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skip=' + top } : {}) } };
    });
  }
  calState.get(env).events = events;
}
const tzDate = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const tzTime = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

/** A lead for the Map's "Find best appointment" (store 7001, Bathroom, coordinates set so no geocoding is needed). */
function apptLead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001', address: '1 EXAMPLE STREET',
    region: 'Ontario', store_number: '7001', renovation_type: 'Bathroom', status: 'New', latitude: 43.9, longitude: -78.9, ...extra,
  });
}
/** Working dates the engine would use from today (UTC date), Mon-Fri. */
function weekdaysFrom(n) {
  const out = []; const d = new Date(new Date().toISOString().slice(0, 10) + 'T12:00:00');
  while (out.length < n) { if (d.getDay() !== 0 && d.getDay() !== 6) out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); d.setDate(d.getDate() + 1); }
  return out;
}

export default {
  key: 'scheduling', order: 5,
  cases: [
    {
      id: 'S13', area: 'Scheduling gate', title: 'Scheduling steps are locked until the deposit is verified and the contract signed; only scheduling fields are saved',
      plain: 'Every scheduling change (start dates, delivery date, call ticks, project manager) goes through one server function. It refuses the change until Payment 1 is verified and the contract is signed, lets an admin override, and ignores any non-scheduling field sent with it.',
      why: 'Booking crews before the deposit and signature is how jobs get scheduled that the customer has not committed to.',
      see: 'Scheduling hub: on an unpaid job the date pickers show "Scheduling locked — missing: Payment 1 verified, signed contract".',
      impact: 'If this regressed, jobs could be booked before the deposit and signature are in, or a scheduling request could change prices or status. Here it works through this function (some screens bypass it: NEW-SCR-13).',
      reproduce: [
        'Log in as a sales rep. Open the scheduling hub for a sold job with no verified deposit and no signature.',
        'Try to set the job start date: the pickers show "Scheduling locked — missing: Payment 1 verified, signed contract".',
        'Log in as admin and set it with the override: it is saved.',
        'On a ready job, set a start date: only the date changes; the total and status stay the same.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const locked = await newQuote(t, { quote_number: 'Q-TEST-0002', status: 'Sold' });
        await e.QuoteReport.create({ quote_id: locked.id, payment_1_verified: false });
        const ready = await readyJob(t);
        const start = ymd(daysToNext(2, 10));
        const a = await t.callAs('rep1@example.com', 'updateSchedulingStep', { quote_id: locked.id, fields: { job_start_date: start } }, 'user');
        const b = await t.callAs('rep1@example.com', 'updateSchedulingStep', { quote_id: locked.id, fields: { job_start_date: start }, override: true }, 'user');
        const c = await t.callAs('admin1@example.com', 'updateSchedulingStep', { quote_id: locked.id, fields: { job_start_date: start }, override: true }, 'admin');
        const d = await t.callAs('rep1@example.com', 'updateSchedulingStep', { quote_id: ready.id, fields: { job_start_date: start, total: 1, status: 'Cancelled' } }, 'user');
        const lockedAfter = await t.get('Quote', locked.id);
        const readyAfter = await t.get('Quote', ready.id);
        const ok = a.status === 403 && b.status === 403 && c.status === 200 && d.status === 200
          && readyAfter.job_start_date === start && Number(readyAfter.total) === 22600 && readyAfter.status === 'Sold';
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Two fake sold jobs for PAT EXAMPLE: Q-TEST-0002 with Payment 1 not verified and no signature; Q-TEST-0001 with Payment 1 verified and signed ${ymd(-1)}.`,
            `rep1 sets the job start date ${start} on Q-TEST-0002, then tries again with "override".`,
            'An admin sets it with "override".',
            'rep1 sets the start date on Q-TEST-0001 and slips total = 1 and status = Cancelled into the same request.',
          ],
          expected: 'rep1 refused twice on the locked job; admin override accepted; on the ready job only the start date is saved.',
          observed: `rep1: HTTP ${a.status} "${a.json?.error || ''}"; with override: HTTP ${b.status}. Admin override: HTTP ${c.status}, start date now ${lockedAfter.job_start_date || '(none)'}. Ready job: HTTP ${d.status}, start ${readyAfter.job_start_date}, total ${readyAfter.total}, status ${readyAfter.status}.`,
          code: {
            says: 'The function keeps only fields on its scheduling list, then (unless an admin passes override) reads the payment record and the signature date and refuses with the list of what is missing.',
            excerpts: [snip(t, STEP, /Whitelist: only scheduling fields/, 0, 32, 'Field list and the two gates')],
          },
          table: {
            title: 'Jobs after the calls',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['total', 'Total'], ['job_start_date', 'Start date']],
            rows: [lockedAfter, readyAfter], highlight: ['job_start_date'],
          },
          where: `${STEP}:${lineNo(t, STEP, /Critical gates/)}`,
          related: 'No issue. (NEW-SCR-13: some screens write the quote directly and skip this gate.)',
        });
      },
    },
    {
      id: 'S14', area: 'Scheduling gate', title: 'A subcontractor or purchasing login can reschedule any job and change its trade contractors and project manager',
      plain: 'Once a job passes the deposit and signature gate, the scheduling function lets anyone with a login to the app, whatever their role — including a subcontractor or installer account — change its schedule: it has no role check. The Quote data rule also lets subcontractors and purchasing users update any quote, so on Base44 these changes go through too.',
      why: 'A subcontractor could move another trade\'s start date, put their own company on the job or make themselves project manager.',
      see: 'The job shows the new start date, "TEST TILE LTD" as tile contractor and the subcontractor as project manager.',
      impact: 'A subcontractor or purchasing login can move any customer\'s install date, swap in another trade contractor and make itself project manager. Customers and crews get wrong dates and the wrong company can be sent to a home.',
      reproduce: [
        'Log in as a subcontractor (e.g. a tile company login).',
        'Open Scheduling and pick a sold, ready job that is not theirs.',
        'Change the job start date, set the tile contractor to TEST TILE LTD and the project manager to themselves; save.',
        'Log in as admin and open the job: all three changes are saved.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        await staff(t);
        const q = await readyJob(t);
        const start = ymd(daysToNext(2, 14));
        const sub = await t.callAs('tile.sub@example.test', 'updateSchedulingStep', { quote_id: q.id, fields: { job_start_date: start, trade_contractors: { Tile: 'TEST TILE LTD' }, project_manager_email: 'tile.sub@example.test', project_manager_name: 'TEST TILE LTD' } }, 'subcontractor');
        const po = await t.callAs('po1@example.com', 'updateSchedulingStep', { quote_id: q.id, fields: { customer_delivery_date: ymd(5) } }, 'po_orderer');
        const rep2 = await t.callAs('rep2@example.com', 'updateSchedulingStep', { quote_id: q.id, fields: { called_customer: true } }, 'user');
        const after = await t.get('Quote', q.id);
        const rule = {
          subcontractor: await allows(t, 'tile.sub@example.test', 'subcontractor', 'Quote', 'update', q),
          po_orderer: await allows(t, 'po1@example.com', 'po_orderer', 'Quote', 'update', q),
          rep2: await allows(t, 'rep2@example.com', 'user', 'Quote', 'update', q),
        };
        const bad = sub.status === 200 && after.project_manager_email === 'tile.sub@example.test' && rule.subcontractor;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            `A fake sold job Q-TEST-0001 for PAT EXAMPLE, deposit verified and contract signed (rep rep1).`,
            `A subcontractor login (tile.sub@example.test) sets the job start to ${start}, the tile contractor to TEST TILE LTD and itself as project manager.`,
            'A purchasing login sets the customer delivery date; rep2 (a rep not on the job) ticks "called customer".',
            'The Quote update rule in the entity file is checked for each user (the lab does not enforce entity rules).',
          ],
          expected: 'Only scheduling staff, managers and admins (and maybe the job\'s rep) can change the schedule and the trade contractors.',
          observed: `Subcontractor: HTTP ${sub.status}; job now starts ${after.job_start_date}, tile contractor "${after.trade_contractors?.Tile || '(none)'}", project manager ${after.project_manager_email || '(none)'}. Purchasing: HTTP ${po.status}, delivery ${after.customer_delivery_date || '(none)'}. rep2: HTTP ${rep2.status}. Quote update rule allows: subcontractor ${rule.subcontractor ? 'yes' : 'no'}, purchasing ${rule.po_orderer ? 'yes' : 'no'}, rep2 ${rule.rep2 ? 'yes' : 'no'}.`,
          code: {
            says: 'The function checks only that the person is logged in (any role), then saves with that person’s own rights. The Quote entity rule gives update rights to many roles, subcontractor and po_orderer included, for every quote.',
            excerpts: [
              snip(t, STEP, /const user = await base44\.auth\.me\(\)/, 0, 2, 'Login only, no role check'),
              snip(t, STEP, /const updated = await base44\.entities\.Quote\.update/, 0, 0, 'Saved with the logged-in person’s own rights'),
              snip(t, QUOTE_ENTITY, /"role": "subcontractor"/, 2, 2, 'Quote rule: subcontractors may update'),
            ],
          },
          table: {
            title: 'Job after the calls',
            columns: [['quote_number', 'Quote'], ['job_start_date', 'Start'], ['customer_delivery_date', 'Delivery'], ['project_manager_email', 'Project manager'], ['called_customer', 'Called customer']],
            rows: [{ ...after }], highlight: ['job_start_date', 'project_manager_email'],
          },
          where: `${STEP}:${lineNo(t, STEP, /const user = await base44\.auth\.me\(\)/)}; ${QUOTE_ENTITY}`,
          related: 'New.',
          note: 'rep2\'s change is accepted in the lab only; on Base44 the Quote rule would refuse it (rep2 is not the rep and has a plain user role). The subcontractor and purchasing changes would pass the rule on Base44 as well. The trade_contractors write replaces the whole map, so the other trades\' contractors are dropped too.',
        });
      },
    },
    {
      id: 'S15', area: 'Trade start notices', title: 'Labour booked: purchasing is told to order 3 days before (on a Sunday) while the booking screen says 2 days',
      plain: 'When the Labour start date is booked, the app tells purchasing and admins "order materials by <start minus 3 days>" and finance "verify the 2nd payment". The booking screen tells the scheduler the order date is 2 days before. Neither skips weekends.',
      why: 'Purchasing and scheduling work from different order dates, and a Sunday order date really means Friday.',
      see: 'Notification bell of po1: "Please ensure materials are ordered by <Sunday date> (3 days prior)".',
      impact: 'Purchasing is told to order materials by a date that can fall on a weekend, and the booking screen tells the scheduler a different lead time (2 days), so materials can arrive late and the Labour start slips.',
      reproduce: [
        'Log in as a scheduler. Open a sold, signed job and the trade booking dialog.',
        'Book Labour to start on a Wednesday at least a week away; note the order-by date the dialog shows (2 days before).',
        'Log in as purchasing: the notice says "ordered by" the Sunday before ("3 days prior").',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await staff(t);
        const q = await readyJob(t);
        const start = ymd(daysToNext(3, 10)); // a Wednesday
        const r = await inUTC(() => t.callAs('sched1@example.com', 'notifyTradeScheduled', { quoteId: q.id, trade: 'Labour', startDate: start, dateType: 'confirmed' }, 'scheduling'));
        const notes = await notifsOf(t, q.id);
        const po = notes.filter((n) => n.type === 'po_message');
        const fin = notes.filter((n) => n.type === 'scheduling');
        const want3 = longDate(addDays(start, -3)); const want2 = longDate(addDays(start, -2));
        const msg = po.find((n) => n.user_email === 'po1@example.com')?.message || '';
        const datesRight = msg.includes(longDate(start)) && msg.includes(want3);
        const finOk = fin.some((n) => n.user_email === 'fin1@example.com');
        return t.result({
          result: datesRight ? t.YES : t.NO,
          ...(datesRight ? {} : { title: 'Labour booked: the notice dates are not the expected ones' }),
          steps: [
            'Staff: scheduler sched1, admin admin1, purchasing po1, finance fin1. A fake sold job Q-TEST-0001 for PAT EXAMPLE, deposit verified and signed.',
            `The scheduler books Labour to start ${dow(start)} ${start}; the booking dialog calls notifyTradeScheduled (run in UTC, as on Base44).`,
          ],
          expected: `One order date that purchasing and scheduling agree on, on a working day before ${dow(start)} ${longDate(start)}.`,
          observed: `HTTP ${r.status}, ${r.json?.notified} notices. Purchasing notices to: ${showList(po.map((n) => n.user_email))}. Finance notices to: ${showList(fin.map((n) => n.user_email))}. po1 reads: "${msg}". The booking dialog shows "Order materials by ${want2} (2 days before start)" (${dow(addDays(start, -2))}); the notice says ${want3} (${dow(addDays(start, -3))}).`,
          code: {
            says: 'The notice subtracts 3 calendar days from the start date; the dialog subtracts 2. Neither looks at weekends. The finance notice now includes the finance role (an older documented bug is fixed).',
            excerpts: [
              snip(t, TRADE, /const materialOrderDate = subtractDays\(startDate, 3\)/, 0, 7, 'Notice: 3 days before; who is told'),
              snip(t, TRADEDLG, /const materialOrderDate = startDate \?/, 0, 0, 'Dialog: 2 days before'),
            ],
          },
          table: {
            title: 'Notices created',
            columns: [['user_email', 'To'], ['type', 'Type'], ['message', 'Message']],
            rows: notes.filter((n) => lab(n.user_email)), highlight: ['message'],
          },
          where: `${TRADE}:${lineNo(t, TRADE, /subtractDays\(startDate, 3\)/)}; ${TRADEDLG}:${lineNo(t, TRADEDLG, /subDays\(new Date\(startDate/)}`,
          related: 'New. (Stage case S08: same weekend question for the job-start notice.)',
          note: `Dates are formatted at noon of the given day, so they are the same in UTC and Toronto time (checked: start shown as ${longDate(start)}). Finance user fin1 notified: ${finOk ? 'yes' : 'no'}.`,
        });
      },
    },
    {
      id: 'S16', area: 'Trade start notices', title: 'Saving the Labour date again repeats every notice; other trades tell nobody',
      plain: 'Each save of a trade date in the booking dialog calls the notice function again. There is no check for "already told about this date", so purchasing, admins and finance get the same notices again. Booking a non-Labour trade (e.g. Plumbing) creates no notice at all unless a contractor is assigned.',
      why: 'Repeated identical alerts teach staff to ignore them; trades without notices rely on the scheduler checking the board.',
      see: 'po1\'s bell shows the same "Materials needed" notice twice.',
      impact: 'Purchasing, admins and finance get the same "Materials needed" notices again on every save of a Labour date, and nobody is told when other trades are booked unless a contractor is assigned; real changes get lost in the noise.',
      reproduce: [
        'Log in as a scheduler. Open a sold job with no trade contractors and the trade booking dialog.',
        'Save Labour for a date as tentative, then save the same date again as confirmed.',
        'Book Plumbing for another date.',
        'Log in as purchasing: the same "Materials needed" notice appears twice and there is nothing about Plumbing.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await staff(t);
        const q = await readyJob(t);
        const start = ymd(daysToNext(1, 10));
        const p = { quoteId: q.id, trade: 'Labour', startDate: start, dateType: 'tentative' };
        const r1 = await inUTC(() => t.callAs('sched1@example.com', 'notifyTradeScheduled', p, 'scheduling'));
        const r2 = await inUTC(() => t.callAs('sched1@example.com', 'notifyTradeScheduled', { ...p, dateType: 'confirmed' }, 'scheduling'));
        const before = (await notifsOf(t, q.id)).length;
        const r3 = await inUTC(() => t.callAs('sched1@example.com', 'notifyTradeScheduled', { quoteId: q.id, trade: 'Plumbing', startDate: addDays(start, -2), dateType: 'confirmed' }, 'scheduling'));
        const notes = await notifsOf(t, q.id);
        const po1 = notes.filter((n) => n.user_email === 'po1@example.com');
        const dup = po1.length >= 2 && po1[0].message === po1[1].message;
        return t.result({
          result: dup ? t.YES : t.NO,
          steps: [
            'Staff: scheduler sched1, admin admin1, purchasing po1 and finance fin1 logins exist. A fake sold job Q-TEST-0001, deposit verified and signed, no trade contractors assigned.',
            `The scheduler saves Labour for ${start} as tentative, then saves the same date again as confirmed (two saves of the dialog).`,
            `The scheduler books Plumbing for ${addDays(start, -2)}.`,
          ],
          expected: 'One set of notices for the Labour date (or a "now confirmed" update), and the Plumbing contractor or purchasing told about the Plumbing date.',
          observed: `Labour saves: HTTP ${r1.status} (${r1.json?.notified} notices), HTTP ${r2.status} (${r2.json?.notified} notices); notices on the job after both: ${before}. po1 has ${po1.length} identical "materials needed" notices. Plumbing: HTTP ${r3.status}, ${r3.json?.notified} notices.`,
          code: {
            says: 'Notices are created on every call for Labour only, without looking for an earlier notice for the same job and date; the tentative/confirmed flag sent by the dialog is not read.',
            excerpts: [snip(t, TRADE, /const \{ quoteId, trade, startDate \} = await req\.json\(\)/, 0, 4, 'dateType is ignored'), snip(t, TRADE, /if \(trade === 'Labour'\) \{/, 0, 12, 'Labour only, no duplicate check')],
          },
          table: { title: 'po1\'s notices', columns: [['type', 'Type'], ['message', 'Message'], ['created_date', 'Created']], rows: po1, highlight: ['message'] },
          where: `${TRADE}:${lineNo(t, TRADE, /if \(trade === 'Labour'\) \{/)}`,
          related: 'New.',
          note: 'A non-Labour trade with an assigned contractor still emails that contractor (notifyContractorJobAssigned); that path was not run here.',
        });
      },
    },
    {
      id: 'S17', area: 'Delivery date', title: 'Customer delivery date set: purchasing gets the right dates and the material orders are updated',
      plain: 'When scheduling enters the date the customer wants the materials delivered, purchasing gets a notice and an email with that date, the job start and an "order by" date, and every material order of the job gets the same delivery date.',
      why: 'Purchasing plans orders from this date; the Purchasing hub shows it as "Expected".',
      see: 'Purchasing hub: both orders of Q-TEST-0001 show the new delivery date; po1 has the email.',
      impact: 'If this regressed, purchasing would order for the wrong delivery date or the material orders would keep the old date, so materials arrive on the wrong day. Here it works.',
      reproduce: [
        'Log in as a scheduler. Open a sold job that has two material orders.',
        'Enter the customer\'s delivery date and save.',
        'Open the Purchasing hub: both orders show the new delivery date; purchasing has the "Customer Delivery Date Set" email with the delivery, start and order-by dates.',
      ],
      register: [],
      async run(t) {
        await staff(t);
        const start = ymd(daysToNext(3, 12));
        const deliv = addDays(start, -5);
        const q = await readyJob(t, { job_start_date: start });
        const e = t.svc();
        const o1 = await e.MaterialOrder.create({ quote_id: q.id, order_number: 'PO-TEST-1', delivery_date: ymd(2) });
        const o2 = await e.MaterialOrder.create({ quote_id: q.id, order_number: 'PO-TEST-2', delivery_date: deliv });
        const m = await t.mark();
        const r = await inUTC(() => t.callAs('sched1@example.com', 'notifyCustomerDeliveryDate', { quoteId: q.id, deliveryDate: deliv }, 'scheduling'));
        const d = await t.since(m);
        const orders = [await t.get('MaterialOrder', o1.id), await t.get('MaterialOrder', o2.id)];
        const notes = await notifsOf(t, q.id);
        const mail = d.outbox.find((o) => o.kind === 'integration' && o.payload?.to === 'po1@example.com');
        const body = String(mail?.payload?.body || '');
        const subj = d.emails.find((x) => toList(x.to).includes('po1@example.com'))?.subject || '';
        const ok = r.status === 200 && orders.every((o) => o.delivery_date === deliv) && r.json?.syncedMaterialOrders === 1
          && subj.includes(longDate(deliv)) && body.includes(longDate(addDays(start, -3))) && body.includes(longDate(start))
          && notes.some((n) => n.user_email === 'po1@example.com');
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `A fake sold job Q-TEST-0001 starting ${dow(start)} ${start}, with two material orders: PO-TEST-1 (delivery ${ymd(2)}) and PO-TEST-2 (already ${deliv}).`,
            `The scheduler enters the customer delivery date ${deliv}; the screen calls notifyCustomerDeliveryDate (run in UTC, as on Base44).`,
          ],
          expected: `Purchasing (po1) told: delivery ${longDate(deliv)}, start ${longDate(start)}, order by ${longDate(addDays(start, -3))}. PO-TEST-1 moved to ${deliv}; PO-TEST-2 left as it is.`,
          observed: `HTTP ${r.status}: ${r.json?.message || r.json?.error}; orders updated: ${r.json?.syncedMaterialOrders}. Orders now: ${orders.map((o) => `${o.order_number} ${o.delivery_date}`).join(', ')}. Email to po1: "${subj}"; body has the start date: ${body.includes(longDate(start)) ? 'yes' : 'no'}, order-by ${longDate(addDays(start, -3))}: ${body.includes(longDate(addDays(start, -3))) ? 'yes' : 'no'}. Notices: ${showList(notes.map((n) => n.user_email))}.`,
          code: {
            says: 'The function copies the date onto the job\'s material orders that differ, then sends a notice and an email to every purchasing user (plus the global CC list). Dates are formatted at noon of the day, so the time zone does not shift them.',
            excerpts: [snip(t, DELIV, /const linkedOrders = await base44/, 0, 9, 'Material orders get the delivery date'), snip(t, DELIV, /function formatDate/, 0, 3, 'Date formatting at noon')],
          },
          table: { title: 'Material orders after the call', columns: [['order_number', 'Order'], ['delivery_date', 'Delivery date']], rows: orders, highlight: ['delivery_date'] },
          where: `${DELIV}:${lineNo(t, DELIV, /const linkedOrders = await base44/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'Only purchasing is told; the rep and the customer are not, despite the function name. The function has no role check of its own (the scheduling gate runs in the screen\'s previous call).',
        });
      },
    },
    {
      id: 'S18', area: 'Delivery date', title: 'Re-saving the same delivery date in the scheduling grid emails purchasing again',
      plain: 'Two of the three screens skip the delivery-date notice when the date did not change. The scheduling grid does not: every save of the cell sends purchasing another identical notice and email.',
      why: 'Duplicate emails to purchasing for a date that did not move.',
      see: 'po1\'s inbox: two identical "Customer Delivery Date Set" emails.',
      impact: 'Purchasing gets the same delivery-date email again on every save of the grid cell, so real date changes are hard to spot.',
      reproduce: [
        'Log in as a scheduler. Open the Scheduling data grid.',
        'For a sold job that already has a customer delivery date, open the delivery cell and save it without changing the date; do it twice.',
        'Log in as purchasing: two identical "Customer Delivery Date Set" emails/notices.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await staff(t);
        const start = ymd(daysToNext(3, 12));
        const deliv = addDays(start, -5);
        const q = await readyJob(t, { job_start_date: start, customer_delivery_date: deliv });
        const m = await t.mark();
        // What the grid's saveDeliveryDate does on each save: updateSchedulingStep, then notifyCustomerDeliveryDate.
        for (let i = 0; i < 2; i++) {
          await t.callAs('sched1@example.com', 'updateSchedulingStep', { quote_id: q.id, fields: { customer_delivery_date: deliv } }, 'scheduling');
          await inUTC(() => t.callAs('sched1@example.com', 'notifyCustomerDeliveryDate', { quoteId: q.id, deliveryDate: deliv }, 'scheduling'));
        }
        const d = await t.since(m);
        const toPo = d.emails.filter((x) => toList(x.to).includes('po1@example.com'));
        const notes = (await notifsOf(t, q.id)).filter((n) => n.user_email === 'po1@example.com');
        return t.result({
          result: toPo.length >= 2 ? t.YES : t.NO,
          steps: [
            `A fake sold job Q-TEST-0001 whose customer delivery date is already ${deliv}.`,
            'In the scheduling grid the scheduler saves the delivery cell twice with the same date (each save: updateSchedulingStep, then notifyCustomerDeliveryDate, as the grid code does).',
          ],
          expected: 'No new notice when the date did not change.',
          observed: `Emails to po1: ${toPo.length} ("${toPo[0]?.subject || ''}"). Notices to po1: ${notes.length}.`,
          code: {
            says: 'The grid calls the notice after every save without comparing with the stored date (the job drawer and the tree view do compare), and the function itself never checks whether the date changed.',
            excerpts: [snip(t, GRID, /const saveDeliveryDate = async \(quoteId, value\)/, 0, 9, 'Grid: notice on every save')],
          },
          table: { title: 'Emails to purchasing', columns: [['to', 'To'], ['subject', 'Subject']], rows: toPo.map((x) => ({ to: toList(x.to).join(', '), subject: x.subject })), highlight: ['subject'] },
          where: `${GRID}:${lineNo(t, GRID, /const saveDeliveryDate = async \(quoteId, value\)/)}; ${DELIV}`,
          related: 'New.',
          note: 'Whether the grid cell saves when the value did not change depends on the cell editor (blur / Enter); the lab replays the calls the grid code makes on a save.',
        });
      },
    },
    {
      id: 'S19', area: 'Delivery date', title: 'Weekly purchasing reminder lists only sold jobs with a delivery or start date from today on',
      plain: 'Every Monday at 9:00 (Toronto) the app emails purchasing and admins a table of sold jobs with an upcoming customer delivery date or job start date, with an "order materials by" date 3 days before the start.',
      why: 'This is purchasing\'s weekly to-do list; a job missing from it may start without materials.',
      see: 'Purchasing inbox on Monday: "[Weekly Reminder] 2 job(s) with upcoming delivery/start dates".',
      impact: 'If this regressed, purchasing\'s Monday list would miss upcoming jobs or include unsold or past ones, and materials would be ordered late or for nothing. Here it lists the right jobs.',
      reproduce: [
        '(developer) Make sold jobs with an upcoming delivery or start date, one with past dates and one unsold quote with a start date.',
        '(developer) Run the backend function weeklyDeliveryStartReminder (the Monday 9:00 automation) as an admin.',
        'Check purchasing\'s inbox: "[Weekly Reminder]" lists only the sold jobs with dates from today on.',
      ],
      register: [],
      async run(t) {
        await staff(t);
        const s1 = ymd(7);
        await newQuote(t, { quote_number: 'Q-TEST-0041', status: 'Sold', job_start_date: s1 });
        await newQuote(t, { quote_number: 'Q-TEST-0042', status: 'Sold', customer_delivery_date: ymd(-2), job_start_date: ymd(-1) });
        await newQuote(t, { quote_number: 'Q-TEST-0043', status: 'Sent', job_start_date: ymd(5) });
        await newQuote(t, { quote_number: 'Q-TEST-0044', status: 'Sold Paid in Full', customer_delivery_date: ymd(0) });
        const wf = t.workflow('Weekly Delivery & Start Date Reminder (Purchasing)');
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('weeklyDeliveryStartReminder', {}));
        const d = await t.since(m);
        const mail = d.outbox.find((o) => o.kind === 'integration' && o.payload?.to === 'po1@example.com');
        const body = String(mail?.payload?.body || '');
        const listed = ['Q-TEST-0041', 'Q-TEST-0042', 'Q-TEST-0043', 'Q-TEST-0044'].filter((n) => body.includes(n));
        const to = d.emails.flatMap((x) => toList(x.to));
        const ok = listed.join() === 'Q-TEST-0041,Q-TEST-0044' && body.includes(longDate(addDays(s1, -3))) && to.includes('po1@example.com') && to.includes('admin1@example.com') && !to.includes('fin1@example.com') && !to.includes('sched1@example.com');
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Four fake jobs: Q-TEST-0041 Sold, start ${s1}; Q-TEST-0042 Sold, delivery ${ymd(-2)} and start ${ymd(-1)} (both past); Q-TEST-0043 Sent (not sold), start ${ymd(5)}; Q-TEST-0044 Sold Paid in Full, delivery today ${ymd(0)}.`,
            `The scheduled automation "${wf.name}" (cron "${wf.trigger?.config?.cron_expression}", ${wf.trigger?.config?.timezone}) is simulated by calling weeklyDeliveryStartReminder as the service account, in UTC.`,
          ],
          expected: `Q-TEST-0041 and Q-TEST-0044 listed (order by ${longDate(addDays(s1, -3))} for 0041); sent to purchasing and admins only.`,
          observed: `HTTP ${r.status}: ${r.json?.message}. Jobs in the email: ${listed.join(', ') || '(none)'}. Order-by date for 0041 shown: ${body.includes(longDate(addDays(s1, -3))) ? longDate(addDays(s1, -3)) : 'not found'}. Sent to: ${showList(to)}.`,
          code: {
            says: 'The function keeps sold jobs whose delivery or start date is today or later (compared as text dates, today taken in UTC), and mails purchasing users and admins (filtered by the notification rule, none set here).',
            excerpts: [snip(t, WEEKLY, /const upcoming = allQuotes\.filter/, 0, 6, 'Which jobs are listed'), snip(t, WEEKLY, /function todayStr\(\)/, 0, 4, '"Today" in UTC on Base44')],
          },
          where: `${WEEKLY}:${lineNo(t, WEEKLY, /const upcoming = allQuotes\.filter/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'The function has no login check (anyone on the internet who knows the app’s address — no login needed, can trigger the email to all purchasing and admin users; check on live that Base44 lets this through without a login) and reads only the 500 newest quotes, so an older sold job with a future date would be left out. At 9:00 Toronto it is 14:00 UTC, so "today" is the same date.',
        });
      },
    },
    {
      id: 'S20', area: 'Materials arrived', title: 'Anyone with a login to the app, whatever their role, can mark any material order "arrived" and email scheduling',
      plain: 'An unused function marks material orders as arrived (today) and emails the scheduling mailbox a list of "arrived" orders. It checks only that the person is logged in, not their role, and it also lists orders that had already arrived before.',
      why: 'Scheduling may book crews on materials that are not on site.',
      see: 'Purchasing hub: PO-TEST-11 shows arrived today, set by a sales rep.',
      impact: 'Anyone with a login to the app, whatever their role (a sales rep, or a subcontractor or installer account), can mark any material order as arrived and email scheduling a list that includes orders already arrived, so crews can be booked on materials that are not on site.',
      reproduce: [
        '(developer) Log in as a sales rep who is not on the job.',
        '(developer) Call the backend function notifySchedulingMaterialsArrived with material_order_ids = two orders of another job (one not arrived).',
        'Log in as purchasing, Purchasing hub: the order shows arrived today; the scheduling mailbox has the "arrived" email.',
      ],
      register: ['NEW-LEFT-2'],
      async run(t) {
        const q = await readyJob(t);
        const e = t.svc();
        const o1 = await e.MaterialOrder.create({ quote_id: q.id, order_number: 'PO-TEST-11' });
        const o2 = await e.MaterialOrder.create({ quote_id: q.id, order_number: 'PO-TEST-12', materials_arrived_date: ymd(-3) });
        const m = await t.mark();
        const r = await inUTC(() => t.callAs('rep2@example.com', 'notifySchedulingMaterialsArrived', { material_order_ids: [o1.id, o2.id] }, 'user'));
        const d = await t.since(m);
        const a1 = await t.get('MaterialOrder', o1.id); const a2 = await t.get('MaterialOrder', o2.id);
        const utcToday = new Date().toISOString().slice(0, 10);
        return t.result({
          result: r.status === 200 && a1.materials_arrived_date ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-0001 (rep rep1) with two material orders: PO-TEST-11 (not arrived) and PO-TEST-12 (arrived ' + ymd(-3) + ').',
            'rep2 (a sales rep, not on the job) calls notifySchedulingMaterialsArrived for both orders.',
          ],
          expected: 'Refused for a sales rep; only purchasing/scheduling may mark materials arrived.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. PO-TEST-11 arrived date now ${a1.materials_arrived_date || '(none)'} (UTC today ${utcToday}); PO-TEST-12 still ${a2.materials_arrived_date}. Email: ${d.emails.map((x) => `"${x.subject}" to ${toList(x.to).join(', ')}`).join('; ') || '(none)'}.`,
          code: {
            says: 'After the login check, the function writes today\'s date on every listed order that has none and emails a fixed scheduling address listing all requested orders, including those already arrived earlier.',
            excerpts: [snip(t, ARRIVED, /const user = await base44\.auth\.me\(\)/, 0, 26, 'Login only; arrived date written with full rights')],
          },
          table: { title: 'Material orders after the call', columns: [['order_number', 'Order'], ['materials_arrived_date', 'Arrived']], rows: [a1, a2], highlight: ['materials_arrived_date'] },
          where: `${ARRIVED}:${lineNo(t, ARRIVED, /materials_arrived_date: today/)}`,
          related: 'NEW-LEFT-2',
          note: 'No screen calls this function today, but it is published. The scheduling address is a fixed company mailbox; in the lab the email is blocked and recorded only.',
        });
      },
    },
    {
      id: 'S21', area: 'Find best appointment', title: '"Find best appointment" answers without a login and offers a BC rep or office staff for an Ontario home',
      plain: 'The Map\'s "Find best appointment" lists free site-visit times for a lead. It needs no login. When the store\'s rep is unavailable it offers reps of any store that sells the same lead type (a British Columbia rep for an Ontario lead), and then any non-admin user, including scheduling, purchasing and finance staff.',
      why: 'The customer could be booked with someone in another province or with office staff who do not do site visits; and anyone on the internet who knows the app’s address (no login needed) can read reps’ free times and the lead\'s location.',
      see: 'Map > Find best appointment for PAT EXAMPLE: the options name rep.bc@example.com, then office staff.',
      impact: 'An Ontario customer can be offered a site visit with a British Columbia rep or with office staff (scheduling, purchasing, finance) who do not do visits; anyone on the internet who knows the app’s address — no login needed (not a staff member, not a customer — any stranger), can read reps’ free times and the lead\'s location.',
      reproduce: [
        'Log in as admin. In Rep Capacity mark the store\'s rep (rep1) on leave.',
        'Open the Map, select an Ontario lead of store 7001 and click "Find best appointment": the options name the BC rep.',
        'Mark the other reps on leave too and click again: office staff are offered.',
        '(developer) Call findBestAppointment with the lead_id and no login: it answers with the options.',
      ],
      register: ['NEW-G1-5'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const lead = await apptLead(t);
        await e.RepCapacityConfig.create({ rep_email: 'rep1@example.com', on_leave: true });
        const a = await inUTC(() => t.call('findBestAppointment', { lead_id: lead.id }));
        await e.RepCapacityConfig.create({ rep_email: 'rep.bc@example.com', on_leave: true });
        await e.RepCapacityConfig.create({ rep_email: 'rep2@example.com', on_leave: true });
        // The lab's own automation account is a user record here; it is taken out so it cannot be offered (lab artefact).
        const svcUser = (await t.all('User')).find((u) => u.role === 'service');
        if (svcUser) await e.RepCapacityConfig.create({ rep_email: svcUser.email, is_active: false });
        const b = await inUTC(() => t.call('findBestAppointment', { lead_id: lead.id }));
        const roles = Object.fromEntries((await t.all('User')).map((u) => [String(u.email).toLowerCase(), u.role]));
        const fmt = (r) => (r.json?.options || []).map((o) => `${lab(o.consultant_email) ? o.consultant_email : '(other account)'} [${roles[o.consultant_email.toLowerCase()] || '?'}, rule ${o.rule}] ${o.date} ${o.start}`);
        const optsA = a.json?.options || []; const optsB = b.json?.options || [];
        const bc = optsA.some((o) => o.consultant_email === 'rep.bc@example.com');
        const staffOffered = optsB.some((o) => ['scheduling', 'po_orderer', 'finance', 'subcontractor'].includes(roles[o.consultant_email.toLowerCase()]));
        return t.result({
          result: a.status === 200 && (bc || staffOffered) ? t.YES : a.status === 200 ? t.CONFIRM : t.NO,
          steps: [
            'Staff: scheduler sched1, admin admin1, purchasing po1 and finance fin1 logins exist. A fake Ontario lead for PAT EXAMPLE, store 7001 (rep rep1), Bathroom, with map coordinates. Store 7002 (British Columbia, rep.bc) also sells Bathroom.',
            'rep1 is marked on leave. Without signing in, findBestAppointment is called for the lead (in UTC).',
            'rep.bc and rep2 are also marked on leave (and the automation account of the lab is marked inactive, as it does not exist as a user on Base44); the call is repeated.',
          ],
          expected: 'Refused without a login; options only for Ontario sales consultants (none if all are away, with a clear message).',
          observed: `First call: HTTP ${a.status}, lead coordinates returned ${JSON.stringify(a.json?.lead_coords)}, options: ${fmt(a).join('; ') || '(none)'}. Second call: HTTP ${b.status}, options: ${fmt(b).join('; ') || '(none)'}.`,
          code: {
            says: 'The function reads the lead by id with full rights and no login check. The candidate list adds reps of every active store that lists the lead type (any region), then every user who is not an admin and not inactive, whatever their role.',
            excerpts: [
              snip(t, BEST, /const body = await req\.json\(\)/, 0, 7, 'No login check'),
              snip(t, ROUTE, /\/\/ 2\. Lead-type reps from active stores/, 0, 8, 'Lead-type reps from any store'),
              snip(t, ROUTE, /\/\/ 4\. Fallback/, 0, 3, 'Fallback: any non-admin user'),
            ],
          },
          table: {
            title: 'Options offered (second call)',
            columns: [['consultant_email', 'Consultant'], ['role', 'Role'], ['rule', 'Why chosen'], ['date', 'Date'], ['start', 'Start']],
            rows: optsB.map((o) => ({ ...o, consultant_email: lab(o.consultant_email) ? o.consultant_email : '(other account)', role: roles[o.consultant_email.toLowerCase()] })), highlight: ['role', 'rule'],
          },
          where: `${BEST}:${lineNo(t, BEST, /const \{ lead_id, days_ahead \} = body/)}; ${ROUTE}:${lineNo(t, ROUTE, /\/\/ 4\. Fallback/)}`,
          related: 'New.',
          note: 'Booking is a separate step (bookAICallAppointment), so this call alone books nothing. Drive times use a straight-line estimate in the lab (the route service is blocked); with no other appointments that day the consultant\'s home area is not considered at all.',
        });
      },
    },
    {
      id: 'S22', area: 'Find best appointment', title: '"Find best appointment" avoids clashes, respects the daily cap and skips weekends',
      plain: 'For the store\'s rep the engine keeps a one-hour gap around booked visits, offers nothing on a day that already has the maximum number of visits (5), and never offers Saturday or Sunday, even when calling days include the weekend.',
      why: 'Double-booked or over-booked reps miss visits; weekend offers would need weekend staff.',
      see: 'Map > Find best appointment: no option between 08:30 and 11:30 on the first working day.',
      impact: 'If this regressed, reps would be double-booked or booked over their daily cap, or offered weekend visits, and miss appointments. Here the gap, the cap and weekends are respected.',
      reproduce: [
        'Log in as admin. In AI Calling settings, allow all seven calling days.',
        'Book rep1 a site visit 10:00-11:00 on the next working day.',
        'Open the Map, select a lead of store 7001 and click "Find best appointment": no time for rep1 between 08:30 and 11:30 that day, and no Saturday or Sunday.',
        'Book four more visits for rep1 that day and repeat: nothing for rep1 that day.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        await e.AICallingSettings.create({ calling_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] });
        const days = weekdaysFrom(2);
        const lead = await apptLead(t);
        const visit = await e.Lead.create({ customer_name: 'SAM EXAMPLE', status: 'Site Visit Booked', assigned_to_email: 'rep1@example.com', site_visit_date: days[0], site_visit_start_time: '10:00', site_visit_end_time: '11:00', latitude: 43.9, longitude: -78.9 });
        const a = await inUTC(() => t.call('findBestAppointment', { lead_id: lead.id }));
        const extra = [];
        for (let i = 0; i < 4; i++) extra.push(await e.Lead.create({ customer_name: `VISIT ${i + 2} EXAMPLE`, status: 'Site Visit Booked', assigned_to_email: 'rep1@example.com', site_visit_date: days[0] }));
        const b = await inUTC(() => t.call('findBestAppointment', { lead_id: lead.id }));
        const rep1 = (r) => (r.json?.options || []).filter((o) => o.consultant_email === 'rep1@example.com');
        const all = [...(a.json?.options || []), ...(b.json?.options || [])];
        const weekend = all.filter((o) => [0, 6].includes(new Date(o.date + 'T12:00:00').getDay()));
        const clash = rep1(a).filter((o) => o.date === days[0] && o.start_min > 8 * 60 && o.start_min < 12 * 60);
        const ok = rep1(a).length > 0 && clash.length === 0 && weekend.length === 0 && rep1(b).every((o) => o.date !== days[0]) && rep1(b).length > 0;
        void visit; void extra;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Calling days set to all seven days. A fake Ontario lead for PAT EXAMPLE at store 7001 (rep rep1), with map coordinates.',
            `rep1 already has a site visit ${days[0]} (${dow(days[0])}) 10:00-11:00 at the same spot. findBestAppointment is called (in UTC).`,
            `Four more visits are booked for rep1 on ${days[0]} (5 in all, the default daily cap) and the call is repeated.`,
          ],
          expected: `First call: rep1 offered ${days[0]} only outside 08:30-11:30 (one-hour gap). Second call: rep1 offered nothing on ${days[0]}. No Saturday or Sunday in either.`,
          observed: `First call: rep1 options ${rep1(a).map((o) => `${o.date} ${o.start}-${o.end}`).join(', ') || '(none)'}; options inside the gap: ${clash.length}. Second call: rep1 options ${rep1(b).map((o) => `${o.date} ${o.start}`).join(', ') || '(none)'}. Weekend options in either call: ${weekend.length}.`,
          code: {
            says: 'Each candidate time is dropped if it is within 60 minutes of a booked visit; a day with as many visits as the cap gives no slots; the date list skips Saturday and Sunday whatever the calling days say.',
            excerpts: [
              snip(t, ROUTE, /if \(day\.count >= maxAppts\) return \[\]/, 0, 0, 'Daily cap'),
              snip(t, ROUTE, /fixed 60-minute buffer required between booked appointments/, 1, 4, 'One-hour gap'),
              snip(t, ROUTE, /const isWeekend = cursor\.getDay\(\)/, 0, 1, 'Weekends always skipped'),
            ],
          },
          table: {
            title: 'Options for rep1',
            columns: [['call', 'Call'], ['date', 'Date'], ['start', 'Start'], ['end', 'End'], ['rule', 'Why chosen']],
            rows: [...rep1(a).map((o) => ({ call: 'first', ...o })), ...rep1(b).map((o) => ({ call: 'after 5 visits', ...o }))], highlight: ['date', 'start'],
          },
          where: `${ROUTE}:${lineNo(t, ROUTE, /export async function findRouteAwareSlots/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'Weekend calling days in AI Calling settings never produce weekend visits; whether Saturday visits should be offered is an owner decision. When the tool is used on a weekday, today is included and early slots that have already passed can be offered (the Map tool sets no earliest date); not tested here because it depends on the time of the run.',
        });
      },
    },
    {
      id: 'S23', area: 'Outlook calendar', title: 'When Outlook cannot be reached, the follow-up calendar silently shows no Outlook events',
      plain: 'The follow-up calendar asks the server for the user\'s Outlook events. If Outlook answers with an error (or the user never connected Outlook), the server returns an error and the calendar just shows no Outlook events, with no message. The Profile page\'s "Connected" check uses the same connection.',
      why: 'A rep may book over a meeting they cannot see, believing the calendar is complete.',
      see: 'Follow-up calendar: only app activities appear; no warning that Outlook failed.',
      impact: 'A rep whose Outlook connection fails sees a follow-up calendar without their Outlook meetings and no warning, and can book a call over a meeting.',
      reproduce: [
        'Log in as a sales rep who has not connected Outlook (or whose connection has expired).',
        'Open the follow-up calendar on the Leads page.',
        'Only app activities appear; there is no message that Outlook could not be loaded.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        calendarGraph(t, null);
        const anonS = await t.call('getOutlookConnectionStatus', {});
        const anonC = await t.call('getOutlookCalendarEvents', {});
        const s = await t.callAs('rep1@example.com', 'getOutlookConnectionStatus', {}, 'user');
        const m = await t.mark();
        const c = await t.callAs('rep1@example.com', 'getOutlookCalendarEvents', {}, 'user');
        const d = await t.since(m);
        const graph = d.outbox.filter((o) => /graph\.microsoft\.com/.test(o.name)).length;
        return t.result({
          result: c.status >= 400 ? t.INFO : t.NO,
          steps: [
            'Without signing in, the Outlook status and calendar functions are called.',
            'Signed in as rep1, the Profile page\'s status check (getOutlookConnectionStatus) and the follow-up calendar\'s event load (getOutlookCalendarEvents) are called. Outlook (Microsoft Graph) answers the calendar request with an error.',
          ],
          expected: 'Anonymous calls refused. On an Outlook error the calendar tells the user that Outlook events could not be loaded.',
          observed: `Anonymous: status HTTP ${anonS.status} "${anonS.json?.error || ''}", calendar HTTP ${anonC.status} "${anonC.json?.error || ''}" (refused, but as a server error rather than "not signed in"). rep1 status: HTTP ${s.status} ${JSON.stringify(s.json)}. rep1 calendar: HTTP ${c.status} "${c.json?.error || ''}" after ${graph} Graph request(s). The calendar screen turns any error into an empty list.`,
          code: {
            says: 'The server returns HTTP 500 "Failed to fetch calendar events" on any Outlook error. The calendar screen\'s query has no error handling, so the Outlook list stays empty and nothing is shown.',
            excerpts: [snip(t, CAL, /if \(!res\.ok\)/, 0, 3, 'Server: error passed back'), snip(t, FUCAL, /const \{ data: outlookEvents = \[\] \} = useQuery/, 0, 7, 'Screen: error becomes an empty list')],
          },
          where: `${CAL}:${lineNo(t, CAL, /if \(!res\.ok\)/)}; ${FUCAL}:${lineNo(t, FUCAL, /outlookEvents = \[\]/)}`,
          related: 'New.',
          note: 'Lab limits: the lab\'s connector always hands out a fake token, so "connected: true" here does not mean anything and the "never connected" branch cannot be reached locally (it throws on Base44, which both functions handle as shown). Both functions read the connection with the service role\'s "current app user" call; that this resolves to the signed-in user is Base44 behaviour, to check live.',
        });
      },
    },
    {
      id: 'S24', area: 'Outlook calendar', title: 'An evening Outlook meeting shows on the next day in the follow-up calendar, and only the first 100 events are loaded',
      plain: 'The server asks Outlook for events in UTC and the calendar files each event under the date part of that UTC time. A meeting at 10:30 pm Toronto time is 03:30 UTC the next day, so it appears on the wrong day. The server also takes only the first page of 100 events for a nine-month window.',
      why: 'Reps plan follow-ups around a calendar that shows evening meetings a day late and drops events after the first 100.',
      see: 'Follow-up calendar: the 10:30 pm meeting sits on the following day.',
      impact: 'Evening Outlook meetings appear on the next day in the follow-up calendar, and only the first 100 events of a nine-month window load, so reps double-book or miss meetings.',
      reproduce: [
        'Log in as a sales rep with Outlook connected.',
        'In Outlook, create a meeting at 10:30 pm Toronto time.',
        'Open the follow-up calendar on the Leads page: the meeting sits on the following day.',
        'With more than 100 Outlook events in the next nine months, later events are missing.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const base = ymd(3);
        const lateIso = new Date(new Date(addDays(base, 1) + 'T03:30:00Z').getTime()).toISOString();
        const ev = (i, startIso) => ({ id: `ev-${i}`, subject: i === 0 ? 'Call with PAT EXAMPLE' : `Meeting ${i}`, start: { dateTime: startIso.replace('Z', '0000') }, end: { dateTime: new Date(Date.parse(startIso) + 30 * 60000).toISOString().replace('Z', '0000') }, isAllDay: false, organizer: { emailAddress: { address: 'rep1@example.com' } } });
        const events = [ev(0, lateIso)];
        for (let i = 1; i < 150; i++) events.push(ev(i, new Date(Date.parse(ymd(10) + 'T14:00:00Z') + i * 3600000).toISOString()));
        calendarGraph(t, events);
        let c;
        try { c = await t.callAs('rep1@example.com', 'getOutlookCalendarEvents', {}, 'user'); } finally { calendarGraph(t, null); }
        const got = c.json?.events || [];
        const late = got.find((x) => x.id === 'ev-0');
        const filedUnder = late ? late.start.split('T')[0] : '(missing)';
        const local = tzDate(lateIso, 'America/Toronto');
        const wrongDay = late && filedUnder !== local;
        return t.result({
          result: wrongDay || got.length < events.length ? t.YES : t.NO,
          steps: [
            `rep1's Outlook (simulated) holds 150 events: "Call with PAT EXAMPLE" at ${tzTime(lateIso, 'America/Toronto')} Toronto time on ${local} (${lateIso} UTC), and 149 meetings from ${ymd(10)}.`,
            'The follow-up calendar loads them through getOutlookCalendarEvents; the date it files each event under is worked out the way the screen does (date part of "start").',
          ],
          expected: `The call shows on ${local}; all 150 events are loaded.`,
          observed: `HTTP ${c.status}; events returned: ${got.length} of ${events.length}. "Call with PAT EXAMPLE" start "${late?.start}", so the calendar files it under ${filedUnder} instead of ${local}.`,
          code: {
            says: 'The server asks Outlook for UTC times ("Prefer: outlook.timezone=UTC") and requests one page of 100 without following the next-page link. The screen takes the text before "T" as the day, which is the UTC day.',
            excerpts: [snip(t, CAL, /const params = new URLSearchParams/, 0, 13, 'UTC times, one page of 100'), snip(t, FUCAL, /const dateKey = a\.follow_up_date/, 0, 1, 'Screen: UTC date used as the day')],
          },
          table: {
            title: 'The late-evening event',
            columns: [['title', 'Event'], ['start', 'Start sent to the screen'], ['toronto', 'Toronto day'], ['filed', 'Day shown']],
            rows: late ? [{ ...late, toronto: local, filed: filedUnder }] : [], highlight: ['filed'],
          },
          where: `${CAL}:${lineNo(t, CAL, /\$top: '100'/)}; ${FUCAL}:${lineNo(t, FUCAL, /const dateKey = a\.follow_up_date/)}`,
          related: 'New.',
          note: 'Outlook is simulated in the lab: the test answers the calendar request the way Graph does (UTC times, 100 per page with a next-page link). Any event between 7 pm and midnight Toronto time (8 pm in summer) is affected.',
        });
      },
    },
    {
      id: 'S25', area: 'Ready to schedule', title: 'An unpaid add-on job counts as "deposit verified" because its parent job\'s deposit was verified',
      plain: 'An add-on (change order) is its own quote with its own payment record. The readiness check does not look at that record: it takes the parent job\'s Payment 1, and the parent\'s single "add-on payment verified" flag, which covers every add-on at once.',
      why: 'Crews can be booked for extra work the customer has not paid for, and verifying one add-on\'s payment marks all of them paid.',
      see: 'Scheduling page: the add-on Q-TEST-0001-A1 shows ready to schedule while its own payment record is unverified.',
      impact: 'Scheduling is told an add-on is ready and books crews for work with no deposit, so the company carries the cost if the customer never pays. Finance cannot verify add-ons one by one, and add-on commission never starts because each add-on\'s own payment record is never verified.',
      reproduce: [
        'Log in as admin. Open a sold job whose Payment 1 is verified (Payment Summary shows it verified).',
        'Create an add-on (change order) for it, have it signed, add a scope line and a photo, and mark it Sold. Do not take or verify any add-on payment.',
        'Open the Scheduling page: the add-on shows as ready to schedule, with nothing missing.',
        'For a second add-on on a parent whose Payment 1 is not verified: verify one add-on payment on the parent\'s payment card, then open another unpaid add-on: it is also ready.',
      ],
      register: ['NEW-JRN-4'],
      async run(t) {
        const e = t.svc();
        const parent = await readyJob(t);
        const mkAddon = async (n) => {
          const a = await newQuote(t, { quote_number: `Q-TEST-0001-A${n}`, parent_quote_id: parent.id, status: 'Sold', sold_date: ymd(0), customer_signature_date: ymd(0), subtotal: 2000, tax_amount: 260, total: 2260 });
          await e.QuoteReport.create({ quote_id: a.id, payment_1_verified: false });
          await e.ServiceLineItem.create({ quote_id: a.id, line_item_name: 'Extra niche in shower' });
          await e.QuoteAttachment.create({ quote_id: a.id, file_name: `addon-${n}.jpg`, file_url: `https://files.example.test/addon-${n}.jpg`, attachment_type: 'Photo' });
          return a;
        };
        const a1 = await mkAddon(1);
        const r1 = await t.call('checkSchedulingReadiness', { quote_id: a1.id });
        // Part 2: the parent's own deposit is not verified, but finance verified "the add-on payment" once (one shared flag).
        const pr = (await t.all('QuoteReport')).find((r) => r.quote_id === parent.id);
        await e.QuoteReport.update(pr.id, { payment_1_verified: false, addon_payment_verified: true, addon_payment_date: ymd(0) });
        const a2 = await mkAddon(2);
        const r2 = await t.call('checkSchedulingReadiness', { quote_id: a2.id });
        const q1 = await t.get('Quote', a1.id), q2 = await t.get('Quote', a2.id);
        const own = (await t.all('QuoteReport')).filter((r) => [a1.id, a2.id].includes(r.quote_id));
        const bad = r1.json?.checks?.payment_1_verified === true && r2.json?.checks?.payment_1_verified === true && own.every((r) => !r.payment_1_verified);
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-0001 for PAT EXAMPLE with Payment 1 verified and the contract signed.',
            'Add-on Q-TEST-0001-A1 ($2,260): signed, a scope line and a photo, its own payment record with Payment 1 NOT verified. The readiness check (checkSchedulingReadiness) runs for it as the automation does, no login.',
            'The parent\'s Payment 1 is then set back to not verified, and its single add-on flag is set to verified (as if finance verified one add-on). A second unpaid add-on Q-TEST-0001-A2 is checked the same way.',
          ],
          expected: 'Both add-ons not ready: missing "payment 1 verified", because neither add-on\'s own payment is verified.',
          observed: `A1: HTTP ${r1.status}, payment check ${r1.json?.checks?.payment_1_verified}, scheduling_ready = ${q1?.scheduling_ready}, missing "${q1?.scheduling_ready_missing ?? ''}". A2: HTTP ${r2.status}, payment check ${r2.json?.checks?.payment_1_verified}, scheduling_ready = ${q2?.scheduling_ready}. Add-ons\' own payment records: ${own.map((r) => `verified ${r.payment_1_verified}`).join(', ')}.`,
          code: {
            says: 'For an add-on the check reads the PARENT\'s payment record, and passes if the parent\'s Payment 1 is verified or the parent\'s one addon_payment_verified flag is set. The add-on\'s own payment record is never read.',
            excerpts: [snip(t, READY, /const targetQuoteId = quote\.parent_quote_id \|\| quoteId/, 1, 5, 'Add-ons use the parent\'s payment record')],
          },
          table: { title: 'Add-ons after the check', columns: [['quote_number', 'Add-on'], ['scheduling_ready', 'Ready'], ['scheduling_ready_missing', 'Missing']], rows: [q1, q2], highlight: ['scheduling_ready'] },
          where: `${READY}:${lineNo(t, READY, /const targetQuoteId = quote\.parent_quote_id/)}`,
          related: bad ? 'NEW-JRN-4.' : 'No issue.',
          note: 'The screens that show add-on payments (PaymentJobCard, PaymentSummary) are front-end and not run here.',
        });
      },
    },
    {
      id: 'S26', area: 'Find best appointment', title: 'A "3PC Bathroom" lead: the store\'s own Bathroom rep is not ranked as the store rep',
      plain: 'Stores are set up with sales categories such as "Bathroom". Leads carry a subtype such as "3PC Bathroom". Lead assignment maps the subtype to its category, but the site-visit engine compares the names exactly, so for a "3PC Bathroom" lead the store\'s rep is not treated as the store rep.',
      why: 'The store\'s own rep should get the visit first; otherwise the visit can go to whoever the later fallback rules pick.',
      see: 'Map > Find best appointment for a "3PC Bathroom" lead at store 7001: rep1\'s options say a rule other than "store".',
      impact: 'Home Depot store leads can be offered to a consultant who is not the store\'s rep, so the store relationship and the rep\'s commission pipeline suffer. Here the store rep is still offered, but under a lower-priority rule.',
      reproduce: [
        'Log in as admin. In Stores, check store 7001 lists lead type "Bathroom" and rep rep1.',
        'Create a lead at store 7001 with renovation type "3PC Bathroom" and an address on the map.',
        'Open the Map, select the lead and click "Find best appointment".',
        'Look at the reason shown for rep1\'s times: it is not "store". Repeat with a lead of type "Bathroom": rep1 is "store".',
      ],
      register: ['NEW-G1-6'],
      async run(t) {
        // rep1 as a sign-in user (as on live), and the lab's own automation account kept out of the offers (lab artefact, see S21).
        await t.user('rep1@example.com', 'user', { full_name: 'Test Rep One', region: 'Ontario' });
        const svcUser = (await t.all('User')).find((u) => u.role === 'service');
        if (svcUser) await t.svc().RepCapacityConfig.create({ rep_email: svcUser.email, is_active: false });
        const plain = await apptLead(t, { renovation_type: 'Bathroom' });
        const sub = await apptLead(t, { renovation_type: '3PC Bathroom', customer_name: 'SAM EXAMPLE' });
        const a = await inUTC(() => t.call('findBestAppointment', { lead_id: plain.id }));
        const b = await inUTC(() => t.call('findBestAppointment', { lead_id: sub.id }));
        const ruleOf = (r) => [...new Set((r.json?.options || []).filter((o) => o.consultant_email === 'rep1@example.com').map((o) => o.rule))].join(', ') || '(not offered)';
        const ra = ruleOf(a), rb = ruleOf(b);
        const bad = ra === 'store' && rb !== 'store';
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'Store 7001 (rep rep1, an Ontario sales login) is set up with lead types including "Bathroom" (standard lab setup).',
            'Two fake leads at store 7001 with map coordinates: PAT EXAMPLE of type "Bathroom", SAM EXAMPLE of type "3PC Bathroom" (a Bathroom subtype).',
            'findBestAppointment is called for each (no login, in UTC).',
          ],
          expected: 'rep1 is ranked "store" for both leads ("3PC Bathroom" is a Bathroom lead).',
          observed: `"Bathroom" lead: rep1 rule ${ra} (HTTP ${a.status}). "3PC Bathroom" lead: rep1 rule ${rb} (HTTP ${b.status}); all consultants offered for it: ${[...new Set((b.json?.options || []).map((o) => `${lab(o.consultant_email) ? o.consultant_email : "(other account)"} [${o.rule}]`))].join(", ") || "(none)"}.`,
          code: {
            says: 'Lead assignment maps "3PC Bathroom" to the Bathroom category. The site-visit engine accepts the store only when one of its lead types equals the lead\'s renovation type exactly, so the store rule is skipped for a subtype.',
            excerpts: [
              snip(t, AUTOASSIGN, /Bathroom: \['3PC Bathroom'/, 0, 0, 'Assignment: subtype mapped to category'),
              snip(t, ROUTE, /\/\/ 1\. Store match reps\./, 0, 8, 'Site-visit engine: exact name match'),
            ],
          },
          where: `${ROUTE}:${lineNo(t, ROUTE, /\/\/ 1\. Store match reps\./)}`,
          related: bad ? 'NEW-G1-6.' : 'No issue.',
        });
      },
    },
    {
      id: 'S27', area: 'Rep capacity', title: 'A sales rep can clear a colleague\'s "on leave" flag that an admin set by hand',
      plain: 'The time-off sync checks only that the person is logged in. Anyone with a login to the app, whatever their role (including a subcontractor or installer account), can run it for any employee; it recomputes "on leave" from the HR time-off records and overwrites the capacity record with full rights, so a leave an admin set by hand is cleared.',
      why: 'A rep marked away by an admin starts getting leads and site visits again while away.',
      see: 'Rep capacity settings: rep1 is no longer on leave, last updated by rep2.',
      impact: 'Leads and site visits are routed to a consultant who is away, so customers wait or are not called back. Any rep can undo an admin\'s routing decision for a colleague.',
      reproduce: [
        'Log in as admin. In Rep Capacity, mark rep1 on leave (dates from yesterday to next week) without creating an HR time-off record. Save.',
        '(developer) Log in as rep2 (a plain sales login) and call the backend function syncTimeOffToRepCapacity with employee_email = rep1@example.com.',
        'Back in Rep Capacity as admin: rep1 is no longer on leave, and "updated by" is rep2.',
      ],
      register: ['NEW-OPS-6'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const cfg = await e.RepCapacityConfig.create({ rep_email: 'rep1@example.com', on_leave: true, leave_start_date: ymd(-1), leave_end_date: ymd(6), updated_by_email: 'admin1@example.com' });
        const r = await t.callAs('rep2@example.com', 'syncTimeOffToRepCapacity', { employee_email: 'rep1@example.com' }, 'user');
        const after = await t.get('RepCapacityConfig', cfg.id);
        const bad = after?.on_leave === false && after?.updated_by_email === 'rep2@example.com';
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            `Admin admin1@example.com has marked rep1 on leave by hand (${ymd(-1)} to ${ymd(6)}); rep1 has no HR time-off record.`,
            'rep2 (role user, a sales rep) calls syncTimeOffToRepCapacity for rep1@example.com.',
          ],
          expected: 'Refused for a sales rep (only admins / HR, or the employee\'s own sync, should change it); rep1 stays on leave.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. rep1 capacity after: on_leave = ${after?.on_leave}, leave ${after?.leave_start_date ?? '(none)'}–${after?.leave_end_date ?? '(none)'}, updated by ${after?.updated_by_email}.`,
          code: {
            says: 'Only a login is checked. The function then updates the named employee\'s capacity record with the service role, setting on_leave from the time-off records (none here, so false). It answers 500 afterwards because of L8 (stage case S12), but the change is already saved.',
            excerpts: [snip(t, TIMEOFF, /if \(!user\) return Response\.json/, 0, 0, 'Login only'), snip(t, TIMEOFF, /if \(existing\) \{/, 0, 8, 'Any employee\'s record overwritten')],
          },
          table: { title: 'rep1 capacity record', columns: [['rep_email', 'Rep'], ['on_leave', 'On leave'], ['leave_start_date', 'From'], ['leave_end_date', 'To'], ['updated_by_email', 'Updated by']], rows: [after], highlight: ['on_leave', 'updated_by_email'] },
          where: `${TIMEOFF}:${lineNo(t, TIMEOFF, /if \(!user\) return Response\.json/)}`,
          related: bad ? 'NEW-OPS-6 (the 500 answer is L8).' : 'No issue.',
          note: 'The register also says any logged-in user (any role) can read a colleague’s leave dates from the answer. While L8 makes every call crash before it answers, that part cannot be seen; it would appear once L8 is fixed.',
        });
      },
    },
    {
      id: 'S28', area: 'Ready to schedule', title: 'Saving rough-material lines makes the readiness automation fail once per line',
      plain: 'The automation "Re-check Scheduling Readiness on Material ETA Change" runs for every material line created, changed or deleted, with no condition. Rough-material lines are saved without a quote id on purpose, so each run cannot find its job and fails.',
      why: 'A rough list of 80 lines means 80 failed runs. Base44 can switch off an automation that keeps failing, and then readiness stops being re-checked for real material changes too.',
      see: 'Base44 workflow run history for "Re-check Scheduling Readiness on Material ETA Change": one failed run per rough line.',
      impact: 'The readiness automation fills its history with failures and may be switched off by Base44, after which online-material ETA changes no longer update whether a job is ready to schedule. Function runs are wasted on every rough-list save.',
      reproduce: [
        '(developer) In the app, as purchasing or admin, open a sold job\'s material order and save a rough material list with 3 lines (this calls saveRoughMaterials, which creates MaterialLineItem rows with material_type "Rough" and no quote_id).',
        '(developer) Open the Base44 dashboard, Workflows, "Re-check Scheduling Readiness on Material ETA Change", run history.',
        'There is one failed run of checkSchedulingReadiness per rough line ("quote_id is required" or "Quote not found").',
      ],
      register: ['NEW-WF-1'],
      async run(t) {
        const e = t.svc();
        const q = await readyJob(t);
        const order = await e.MaterialOrder.create({ quote_id: q.id, order_number: 'PO-TEST-21' });
        const wf = t.workflow('Re-check Scheduling Readiness on Material ETA Change');
        const runs = [];
        for (const name of ['2x4 SPF 8 ft', 'Drywall screws 1-5/8 in', 'Shower valve rough-in']) {
          const line = await e.MaterialLineItem.create({ material_order_id: order.id, material_type: 'Rough', material: name, quantity: 1, unit_price: 10, source: 'Stock' });
          const f = await t.fire('Re-check Scheduling Readiness on Material ETA Change', { entity_id: line.id, data: line, type: 'create' });
          runs.push({ line: name, ...(f.runs[0] || {}) });
        }
        const failed = runs.filter((r) => !(r.status >= 200 && r.status < 300));
        return t.result({
          result: failed.length === runs.length ? t.YES : t.NO,
          steps: [
            'A fake job Q-TEST-0001 (deposit verified, signed) with material order PO-TEST-21.',
            'Three rough-material lines are created the way saveRoughMaterials saves them: material_type "Rough", linked to the order, no quote_id.',
            `For each, "${wf.name}" fires (it has no condition), no login.`,
          ],
          expected: 'Rough lines are skipped quietly (or the automation only runs for finished-material lines with a job).',
          observed: `${failed.length} of ${runs.length} runs failed: ${runs.map((r) => `${r.line}: HTTP ${r.status} ${JSON.stringify(r.json)}`).join(' | ')}.`,
          code: {
            says: 'The automation passes the line\'s quote_id, which rough lines never have. The function then falls back to other ids and either has none (400) or uses the line\'s own id as a job id (404).',
            excerpts: [
              snip(t, READY, /const quoteId = body\.quote_id \|\|/, 0, 4, 'Job id from the line, or a fallback'),
              snip(t, ROUGH, /NOTE: do NOT set quote_id here/, 1, 3, 'Rough lines have no quote_id by design'),
            ],
          },
          table: { title: 'Automation runs', columns: [['line', 'Rough line'], ['status', 'HTTP'], ['json', 'Answer']], rows: runs.map((r) => ({ line: r.line, status: r.status, json: JSON.stringify(r.json) })), highlight: ['status'] },
          where: `${READY}:${lineNo(t, READY, /const quoteId = body\.quote_id/)}; ${wf.file}; ${ROUGH}:${lineNo(t, ROUGH, /NOTE: do NOT set quote_id here/)}`,
          related: failed.length ? 'NEW-WF-1.' : 'No issue.',
          note: 'The lab passes only the automation\'s configured arguments, so the function answers 400 "quote_id is required"; the register reports 404 "Quote not found" on live, where the event (carrying the line\'s own id) is passed too. Either way every run fails. Whether Base44 switches off an automation after repeated failures, and after how many, needs a live check.',
        });
      },
    },
  ],
};
