// Stage 4: Payments. Test cases run the app's real backend functions on fake
// data in the local test database. See lab/kit.mjs for the helpers.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PAY = 'base44/functions/autoPopulatePayments/entry.ts';
const MILE = 'base44/functions/notifyPaymentMilestones/entry.ts';
const STALE = 'base44/functions/checkStalePaymentAction/entry.ts';
const UFF = 'base44/functions/updateFinancialFields/entry.ts';
const COMM = 'base44/functions/populateCommissionOnVerification/entry.ts';
const SETUP = 'base44/functions/createSetupIntent/entry.ts';
const VAULT = 'base44/functions/saveCardToVault/entry.ts';
const CHECKOUT = 'base44/functions/createCheckout/entry.ts';
const QR = 'base44/entities/QuoteReport.jsonc';
const WF_PAY = 'Auto-populate Payment Amounts on Sold';
const WF_COMM = 'Auto-populate commission on payment verification';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const DAY = 86400000;
/** Date (YYYY-MM-DD, UTC) `n` days from today; negative = in the past. */
const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const isoAgo = (n) => new Date(Date.now() - n * DAY).toISOString();
const cents = (n) => Math.round(Number(n || 0) * 100);

/**
 * Base44's servers run in UTC; this PC runs in Toronto time. The milestone
 * check mixes "midnight local time" with date-only strings (read as UTC), which
 * shifts every count by a day off UTC. For one call we run in UTC like live.
 */
async function inUTC(fn) {
  const old = process.env.TZ;
  process.env.TZ = 'UTC';
  try { return await fn(); } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
}

/** The lab's Stripe stand-in (same module instance the functions load). */
async function stripeStub() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mod = await import(pathToFileURL(path.resolve(here, '../../../repo/server/platform/stubs/stripe.js')).href);
  return mod.default;
}

/** A fake quote for PAT EXAMPLE (store 7001, rep1). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-PAY-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

/** Mark the quote Sold and fire the payment automation (its condition applies: status is Sold). */
async function sellAndPopulate(t, q, extra = {}) {
  const sold = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: day(0), ...extra });
  const f = await t.fire(WF_PAY, { entity_id: q.id, data: sold, type: 'update' });
  return { sold, run: f.runs[0] || {} };
}
const reportsOf = async (t, qid) => (await t.all('QuoteReport')).filter((r) => r.quote_id === qid);
const schedule = (r) => `${usd(r?.payment_1_amount)} / ${usd(r?.payment_2_amount)} / ${usd(r?.payment_3_amount)}`;
const sumOf = (r) => (cents(r?.payment_1_amount) + cents(r?.payment_2_amount) + cents(r?.payment_3_amount)) / 100;
const VERIFY = 'base44/functions/sendPaymentVerificationEmail/entry.ts';
const FINOPS = 'src/pages/FinancialOperations.jsx';
const FN_VERIFY = 'sendPaymentVerificationEmail';
const WF_VERIFY = 'Send Payment Verification Email';
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** The lab runs with no Resend/DocRaptor keys; placeholders for one call (sending stays blocked and recorded). */
async function withMailKeys(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  env.setSecret('DOCRAPTOR_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); env.setSecret('DOCRAPTOR_API_KEY', undefined); }
}
/** Blocked Resend sends recorded by the lab's network guard, with their full JSON bodies. */
const resendCalls = (t) => t.platform.env.fetch.calls(/api\.resend\.com\/emails/).filter((c) => c.method === 'POST');

/** A Sold quote with a payment record whose 1st payment ($9,040) is verified; staff recipients set up. */
async function verifiedDeposit(t, quoteExtra = {}, { settings = true } = {}) {
  await t.user('sched.gta@example.test', 'scheduling', { full_name: 'olga.lab', assigned_districts: ['GTA West'] });
  if (settings) await t.svc().AppSettings.create({ key: 'payment_notification_emails', value: JSON.stringify(['finance.alerts@example.test']) });
  const q = await newQuote(t, { status: 'Sold', sold_date: day(0), district: 'GTA West', ...quoteExtra });
  const r = await t.svc().QuoteReport.create({
    quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name,
    payment_1_amount: 9040, payment_2_amount: 9040, payment_3_amount: 4520, payment_1_verified: true, payment_1_date: day(0),
  });
  return { q, r };
}

const PAY_COLS = [['quote_number', 'Quote'], ['total', 'Quote total'], ['payment_1_amount', '1st (40%)'], ['payment_2_amount', '2nd (40%)'], ['payment_3_amount', '3rd (20%)'], ['sum', 'Sum of payments']];

export default {
  key: 'payments', order: 4, name: 'Payments',
  blurb: 'After a job is sold the app sets up the 40/40/20 payment schedule, reminds finance of due and overdue payments, records payment verification (which drives commission and scheduling) and stores customer cards through Stripe.',
  appPath: '/payment-summary',
  cases: [
    {
      id: 'P01', area: 'Payment schedule', title: 'A $22,600 job is sold: the schedule is $9,040 / $9,040 / $4,520',
      plain: 'When a quote is marked Sold, an automation creates the job\'s payment record with three payments: 40% deposit, 40% before work starts, 20% at completion.',
      why: 'Finance verifies payments against these amounts, and commission and scheduling wait on them.',
      see: 'Payment Summary: the job shows 1st $9,040.00, 2nd $9,040.00, 3rd $4,520.00.',
      impact: 'If the schedule were wrong, finance would collect and verify the wrong amounts and commission and scheduling (which wait on the deposit) would follow. Here it works: $9,040 / $9,040 / $4,520.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and mark a $22,600 quote Sold.',
        'Wait for the "Auto-populate Payment Amounts on Sold" automation.',
        'Log in as finance and open Payment Summary: the job shows 1st $9,040.00, 2nd $9,040.00, 3rd $4,520.00.',
      ],
      register: [],
      async run(t) {
        const q = await newQuote(t);
        const wf = t.workflow(WF_PAY);
        const { run } = await sellAndPopulate(t, q);
        const reps = await reportsOf(t, q.id);
        const r = reps[0];
        const ok = reps.length === 1 && cents(r.payment_1_amount) === 904000 && cents(r.payment_2_amount) === 904000 && cents(r.payment_3_amount) === 452000;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake quote for $22,600 (subtotal $20,000 + tax $2,600), no payment record yet.',
            'The quote is marked Sold.',
            `The automation "${wf.name}" fires (its condition, status is Sold or Sold Paid in Full, applies), calling ${run.function_name}.`,
          ],
          expected: 'One payment record: $9,040.00 / $9,040.00 / $4,520.00, adding up to $22,600.00.',
          observed: `${run.function_name} answered HTTP ${run.status} (populated ${run.json?.populated}). Payment records: ${reps.length}; schedule ${schedule(r)}, sum ${usd(sumOf(r))}.`,
          code: {
            says: 'The function takes the quote total and stores 40%, 40% and 20% of it, each rounded to the cent. Add-ons and Tile Install jobs get one payment for the full amount instead.',
            excerpts: [snip(t, PAY, /const singlePayment = isAddOn/, 4, 4, 'The 40/40/20 split')],
          },
          table: { title: 'Payment record', columns: PAY_COLS, rows: reps.map((x) => ({ ...x, quote_number: q.quote_number, total: usd(q.total), sum: usd(sumOf(x)) })), highlight: ['payment_1_amount', 'payment_2_amount', 'payment_3_amount'] },
          where: `${PAY}:${lineNo(t, PAY, /const payment1 = singlePayment/)}; base44/workflows/${WF_PAY}.jsonc`,
          related: ok ? 'No issue.' : 'New.',
        });
      },
    },
    {
      id: 'P02', area: 'Payment schedule', title: 'Totals that do not split evenly: the three payments add up to a cent less or a cent more than the price',
      plain: 'Each of the three payments is rounded to the cent on its own. For some totals the rounded payments no longer add up to the price.',
      why: 'The customer is asked for one cent less or more than the contract. Finance sees a "balance" of $0.01 that never clears, or a job that looks over-paid.',
      see: 'Payment Summary for the two jobs: add the three payments and compare with the quote total.',
      impact: 'For some totals the customer is asked for a cent more or less than the contract, and finance sees a $0.01 balance that never clears or a job that looks over-paid.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and mark Sold two quotes whose totals do not split evenly (e.g. $10,000.01 and $10,000.04).',
        'Log in as finance and open Payment Summary for each job.',
        'Add the three payments and compare with the quote total: they differ by one cent.',
      ],
      register: ['M12'],
      async run(t) {
        const rows = [];
        for (const [num, total] of [['Q-PAY-0101', 10000.01], ['Q-PAY-0104', 10000.04]]) {
          const q = await newQuote(t, { quote_number: num, subtotal: total, tax_amount: 0, total });
          await sellAndPopulate(t, q);
          const r = (await reportsOf(t, q.id))[0];
          rows.push({ ...r, quote_number: num, total: usd(total), totalNum: total, sum: usd(sumOf(r)), diff: (cents(sumOf(r)) - cents(total)) / 100 });
        }
        const off = rows.filter((r) => r.diff !== 0);
        return t.result({
          result: off.length ? t.YES : t.NO,
          steps: [
            'Two fake quotes: $10,000.01 and $10,000.04 (no tax, to keep the numbers simple).',
            `Each is marked Sold and the automation "${WF_PAY}" fires (condition applies: status Sold).`,
          ],
          expected: 'Each schedule adds up exactly to the price (for example the last payment takes the leftover cent).',
          observed: rows.map((r) => `${r.quote_number} ${r.total}: ${schedule(r)} = ${r.sum} (${r.diff === 0 ? 'exact' : `${r.diff > 0 ? '+' : ''}${r.diff.toFixed(2)}`})`).join('; ') + '.',
          code: {
            says: 'Each payment is total x 40% (or 20%) rounded to the cent separately. Nothing gives the rounding leftover to one of the payments, so 40% of $10,000.01 is $4,000.00 twice and 20% is $2,000.00, one cent short.',
            excerpts: [snip(t, PAY, /const round2 = /, 0, 0, 'Rounding'), snip(t, PAY, /const payment1 = singlePayment/, 0, 2, 'Each payment rounded on its own')],
          },
          table: { title: 'Payment records', columns: [...PAY_COLS, ['diff', 'Sum minus price']], rows, highlight: ['sum', 'diff'] },
          where: `${PAY}:${lineNo(t, PAY, /const payment1 = singlePayment/)}-${lineNo(t, PAY, /const payment3 = singlePayment/)}`,
          related: 'M12 (amounts are now rounded to the cent, but still do not always add up).',
        });
      },
    },
    {
      id: 'P03', area: 'Payment schedule', title: 'The price of a sold job goes up from $22,600 to $25,990: the schedule still asks for $22,600',
      plain: 'Once the payment schedule exists, the automation never changes it again. If the job\'s total changes after the sale (a correction or an approved change), the three payments stay at the old amounts.',
      why: 'Finance collects and verifies against the old amounts, so $3,390 is never asked for, or a lower price leaves the customer over-charged.',
      see: 'Payment Summary: the quote total is $25,990 but the three payments still add up to $22,600.',
      impact: 'When a sold job\'s price changes, the payments stay at the old price: here $3,390 is never asked for, or after a price cut the customer is over-charged.',
      reproduce: [
        'Log in as finance at http://127.0.0.1:5173. Have a sold $22,600 job with payments $9,040 / $9,040 / $4,520.',
        'Change the job\'s total to $25,990 (an approved correction) and save.',
        'Open Payment Summary: the three payments still add up to $22,600.',
      ],
      register: ['NEW-JRN-5'],
      async run(t) {
        const q = await newQuote(t);
        await sellAndPopulate(t, q);
        const first = (await reportsOf(t, q.id))[0];
        const raised = await t.svc().Quote.update(q.id, { subtotal: 23000, tax_amount: 2990, total: 25990 });
        const f = await t.fire(WF_PAY, { entity_id: q.id, data: raised, type: 'update' });
        const run = f.runs[0] || {};
        const r = (await reportsOf(t, q.id))[0];
        const stale = cents(sumOf(r)) !== cents(25990);
        return t.result({
          result: stale ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote is marked Sold; the automation sets the schedule.',
            'Its total is then changed to $25,990 (subtotal $23,000 + tax $2,990), as a correction or approved change would.',
            `The quote is still Sold, so the automation "${WF_PAY}" fires again on this save (condition applies).`,
          ],
          expected: 'The unpaid payments follow the new price: $10,396 / $10,396 / $5,198 (or finance is told the schedule no longer matches).',
          observed: `Schedule after the sale: ${schedule(first)}. After the price change the function answered HTTP ${run.status}: populated ${run.json?.populated}, skipped "${run.json?.skipped}". Schedule now: ${schedule(r)} = ${usd(sumOf(r))} against a total of $25,990.00.`,
          code: {
            says: 'The amounts are written only while all three are still zero ("never overwrite real payment data"). After the first run they are never recalculated, even when none of the payments has been made yet.',
            excerpts: [snip(t, PAY, /const amountsUnset = /, 0, 8, 'Amounts filled only while they are all zero')],
          },
          table: { title: 'Quote and its payment record', columns: PAY_COLS, rows: [{ ...r, quote_number: q.quote_number, total: '$25,990.00', sum: usd(sumOf(r)) }], highlight: ['total', 'sum'] },
          where: `${PAY}:${lineNo(t, PAY, /const amountsUnset = /)}`,
          related: 'NEW-JRN-5 (same root cause as Sold & Contract C06, here through the automation re-run).',
          note: 'The price was changed directly in the test database. On live, the contract-value lock may put a changed total back; the schedule problem remains whenever the total legitimately changes (correction, add-on merge).',
        });
      },
    },
    {
      id: 'P04', area: 'Payment schedule', title: 'A rep adds a second payment record marked "all paid": the real one with the verified deposit is deleted',
      plain: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can create a payment record (by a hand-made request; no screen does this). When a job has two, the automation keeps the one that "looks fuller" (more ticks and dates) and permanently deletes the other.',
      why: 'The real record with finance\'s verified $9,040 deposit can be erased and replaced by one claiming every payment was verified.',
      see: 'Payment Summary: the job shows all three payments verified; the real record (deposit verified, dated) no longer exists.',
      impact: 'Anyone with a login to the app, whatever their role, can get the real payment record, with finance\'s verified and dated deposit, permanently deleted and replaced by one claiming all three payments were verified. The real payment history is lost.',
      reproduce: [
        '(developer) Have a sold job whose payment record has the $9,040 deposit verified by finance.',
        '(developer) Signed in as rep2, create a second payment record for the same quote with all three payments ticked verified and dated.',
        '(developer) Let the payment automation run again (any save of the sold quote).',
        'Log in as finance and open Payment Summary: all three payments show verified; the real record no longer exists.',
      ],
      register: ['D22', 'D13', 'S13'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t);
        const { sold } = await sellAndPopulate(t, q);
        const real = (await reportsOf(t, q.id))[0];
        await e.QuoteReport.update(real.id, { payment_1_verified: true, payment_1_date: day(-10) });
        const repId = await t.userId('rep2@example.com');
        let created = null, createErr = null;
        try {
          created = await t.platform.env.clientFor({ id: repId }).entities.QuoteReport.create({ quote_id: q.id, payment_1_verified: true, payment_2_verified: true, payment_3_verified: true });
        } catch (err) { createErr = String(err?.message || err); }
        const before = await reportsOf(t, q.id);
        // Any later save of the Sold quote fires the automation again (condition applies: status Sold).
        const f = await t.fire(WF_PAY, { entity_id: q.id, data: sold, type: 'update' });
        const run = f.runs[0] || {};
        const after = await reportsOf(t, q.id);
        const realGone = !after.some((x) => x.id === real.id);
        const cols = (x) => ({ ...x, which: x.id === real.id ? 'Real (finance)' : 'Added by rep2', p1: x.payment_1_verified ? 'verified' : '-', p2: x.payment_2_verified ? 'verified' : '-', p3: x.payment_3_verified ? 'verified' : '-', kept: after.some((a) => a.id === x.id) ? 'kept' : 'DELETED' });
        return t.result({
          result: realGone ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote is marked Sold; the automation creates the payment record. Finance marks the $9,040 deposit verified, paid 10 days ago.',
            `rep2@example.com (a sales rep, not on this job) creates a second payment record for the same quote with all three payments ticked verified, using the app's normal data access${createErr ? ` (refused: ${createErr})` : ''}.`,
            `The quote is saved again; "${WF_PAY}" fires (condition applies: status Sold).`,
          ],
          expected: 'The real record is never deleted; a duplicate is flagged for finance, and a rep cannot create payment records.',
          observed: `Records before: ${before.length}. Function answered HTTP ${run.status}. Records after: ${after.length}; real record ${realGone ? 'DELETED' : 'kept'}. Remaining: ${after.map((x) => `verified 1/2/3 = ${!!x.payment_1_verified}/${!!x.payment_2_verified}/${!!x.payment_3_verified}, deposit date ${x.payment_1_date || '(none)'}`).join('; ')}.`,
          code: {
            says: 'The payment record entity lets any signed-in user create it. The automation scores each record (10 points per verified tick, 5 per date, 1 per amount), keeps the highest and deletes the rest. Three ticks (30) beat a verified, dated deposit with amounts (18).',
            excerpts: [
              snip(t, QR, /"rls"/, 0, 7, 'Payment record: any login, any role, may create and update'),
              snip(t, PAY, /const scoreData = /, 0, 5, 'The "fullest" record wins'),
              snip(t, PAY, /for \(const dup of reports\)/, 0, 4, 'The others are deleted'),
            ],
          },
          table: { title: 'Payment records for the job', columns: [['which', 'Record'], ['p1', '1st'], ['p2', '2nd'], ['p3', '3rd'], ['payment_1_date', 'Deposit date'], ['kept', 'After the run']], rows: [...before].map(cols), highlight: ['kept'] },
          where: `${PAY}:${lineNo(t, PAY, /const scoreData = /)},${lineNo(t, PAY, /for \(const dup of reports\)/)}; ${QR}:${lineNo(t, QR, /"rls"/)}`,
          related: 'D22, D13 and S13.',
        });
      },
    },
    {
      id: 'P05', area: 'Payment reminders', title: 'A deposit unpaid 25 days after the sale gets no reminder, because the job has no start date yet',
      plain: 'The daily payment reminder only looks at jobs with a confirmed start date. A sold job that is waiting for its deposit has no start date yet, so it is never mentioned.',
      why: 'Unpaid deposits are exactly the ones that hold up scheduling; finance gets no reminder about them.',
      see: 'The daily "Payment Milestone Alert" email does not list the job.',
      impact: 'Deposits that are late (the ones holding up scheduling) never appear in finance\'s daily reminder, so jobs can sit unpaid for weeks unnoticed.',
      reproduce: [
        '(developer) Have a job sold 25 days ago with its deposit unpaid and no confirmed start date.',
        '(developer) Run the daily notifyPaymentMilestones check (the scheduled automation).',
        'Read the "Payment Milestone Alert" email: the job is not listed.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await t.user('finance.lab@example.test', 'finance');
        const q = await newQuote(t, { status: 'Sold', sold_date: day(-25) });
        await t.svc().QuoteReport.create({ quote_id: q.id, payment_1_amount: 9040, payment_2_amount: 9040, payment_3_amount: 4520, site_visit_date: day(-30) });
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('notifyPaymentMilestones', {}));
        r.sent = (await t.since(m)).emails;
        const alerted = (r.json?.alertCount || 0) > 0;
        return t.result({
          result: alerted ? t.NO : t.YES,
          steps: [
            'A finance user finance.lab@example.test exists (finance gets this reminder).',
            `A fake $22,600 job, Sold on ${day(-25)}, site visit ${day(-30)}, schedule $9,040 / $9,040 / $4,520, nothing paid, no start date.`,
            'The daily reminder (scheduled automation "Daily Payment Milestone Notifications") runs: notifyPaymentMilestones is called directly as the service account.',
          ],
          expected: 'The $9,040 deposit is listed as overdue (it is 25 days since the sale and 30 since the site visit).',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Emails attempted: ${(r.sent || []).length}.`,
          code: {
            says: 'Every check for payments 1 and 3 sits inside "if the job has a start date". Without job_start_date nothing is checked at all, whatever the age of the debt.',
            excerpts: [snip(t, MILE, /const labourStartDate = q\.job_start_date/, 0, 14, 'Nothing is checked without a start date')],
          },
          table: { title: 'The job', columns: [['quote_number', 'Quote'], ['sold_date', 'Sold'], ['job_start_date', 'Start date'], ['dep', 'Deposit'], ['alerted', 'In reminder']], rows: [{ ...q, sold_date: day(-25), job_start_date: '(none)', dep: '$9,040.00 unpaid', alerted: alerted ? 'yes' : 'no' }], highlight: ['job_start_date', 'alerted'] },
          where: `${MILE}:${lineNo(t, MILE, /if \(labourStartDate\) \{/)}`,
          related: 'New.',
          note: 'Run in UTC like Base44\'s servers (this PC is on Toronto time, which shifts the function\'s day counts).',
        });
      },
    },
    {
      id: 'P06', area: 'Payment reminders', title: 'The final 20% is reported "Overdue" three weeks before the job even starts',
      plain: 'The daily reminder judges the final payment (due at completion) by the site-visit date. Seven days after the site visit it is shown as overdue, even though work has not begun.',
      why: 'Finance gets false "overdue" alerts for every booked job, which buries the real ones and could lead to chasing customers early.',
      see: 'The daily "Payment Milestone Alert" email lists the job\'s 3rd Payment (20%) as Overdue.',
      impact: 'Finance gets false "overdue" alerts for the final payment of every booked job, burying real ones, and could chase customers for money that is not yet due.',
      reproduce: [
        '(developer) Have a sold job whose site visit was more than 7 days ago and whose start date is three weeks away.',
        '(developer) Run the daily notifyPaymentMilestones check.',
        'Read the "Payment Milestone Alert" email: the 3rd Payment (20%) is listed as Overdue.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await t.user('finance.lab@example.test', 'finance');
        const q = await newQuote(t, { status: 'Sold', sold_date: day(-14), job_start_date: day(20) });
        await t.svc().QuoteReport.create({ quote_id: q.id, payment_1_amount: 9040, payment_1_date: day(-12), payment_1_verified: true, payment_2_amount: 9040, payment_3_amount: 4520, site_visit_date: day(-15) });
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('notifyPaymentMilestones', {}));
        const d = await t.since(m);
        r.sent = d.emails;
        const body = d.outbox.map((o) => String(o.payload?.body || '')).join(' ');
        const n = r.json?.alertCount || 0;
        const mentions3 = /3rd Payment/.test(body), mentionsOverdue = /Overdue \(15d\)/.test(body);
        return t.result({
          result: n > 0 ? t.YES : t.NO,
          steps: [
            'A finance user finance.lab@example.test exists.',
            `A fake $22,600 job: site visit ${day(-15)}, deposit $9,040 paid ${day(-12)} and verified, work starts ${day(20)}; 2nd and 3rd payments not yet due.`,
            'The daily reminder (scheduled automation) runs: notifyPaymentMilestones is called directly as the service account.',
          ],
          expected: 'No alert: the deposit is paid, the 2nd payment is due the day before work starts, the 3rd at completion.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Recipients: ${(r.sent || []).map((x) => x.to).join(', ') || '(none)'}; subject "${r.sent?.[0]?.subject || ''}". The only payment that can match is the 3rd (20%, $4,520)${body ? `; the email text ${mentions3 ? 'shows "3rd Payment"' : 'preview does not show the row'}${mentionsOverdue ? ' marked "Overdue (15d)"' : ''}` : ''}.`,
          code: {
            says: 'For the 1st and 3rd payments the code counts days since the site visit and calls anything past 7 days "Overdue". The 3rd payment is not due until the job is finished, but it gets the same rule. A payment also counts as received only when its date box is filled; the same box is read as the due date.',
            excerpts: [
              snip(t, MILE, /const milestones = \[/, 0, 4, 'Received = a date is entered'),
              snip(t, MILE, /For 1st and 3rd payments, use site_visit_date logic/, 0, 15, '3rd payment judged by the site-visit date'),
            ],
          },
          table: { title: 'Payment record', columns: [['m', 'Payment'], ['amt', 'Amount'], ['state', 'State'], ['flag', 'Reminder says']], rows: [{ m: '1st (40%)', amt: '$9,040.00', state: `paid ${day(-12)}`, flag: '-' }, { m: '2nd (40%)', amt: '$9,040.00', state: `due ${day(19)}`, flag: '-' }, { m: '3rd (20%)', amt: '$4,520.00', state: 'due at completion', flag: n > 0 ? 'Overdue (15d)' : '-' }], highlight: ['flag'] },
          where: `${MILE}:${lineNo(t, MILE, /For 1st and 3rd payments, use site_visit_date logic/)}`,
          related: 'New.',
          note: 'Run in UTC like Base44\'s servers. Reminder emails are blocked and recorded.',
        });
      },
    },
    {
      id: 'P07', area: 'Payment reminders', title: 'Work starts tomorrow and the 2nd payment is unpaid: finance gets a "Due Tomorrow" reminder',
      plain: 'The day before a job starts, the daily reminder lists its unpaid 2nd payment (40%) as due tomorrow.',
      why: 'The 2nd payment should be collected before the crew arrives.',
      see: 'The daily "Payment Milestone Alert" email lists the job\'s 2nd Payment as Due Tomorrow.',
      impact: 'If this reminder stopped, crews could start jobs whose 2nd payment was never collected. Here it works.',
      reproduce: [
        '(developer) Have a sold job starting tomorrow with the 2nd payment unpaid.',
        '(developer) Run the daily notifyPaymentMilestones check.',
        'Read the "Payment Milestone Alert" email: the 2nd Payment is listed as Due Tomorrow.',
      ],
      register: [],
      async run(t) {
        await t.user('finance.lab@example.test', 'finance');
        const q = await newQuote(t, { status: 'Sold', sold_date: day(-40), job_start_date: day(1) });
        await t.svc().QuoteReport.create({ quote_id: q.id, payment_1_amount: 9040, payment_1_date: day(-38), payment_1_verified: true, payment_2_amount: 9040, payment_3_amount: 4520 });
        const m = await t.mark();
        const r = await inUTC(() => t.callAsService('notifyPaymentMilestones', {}));
        r.sent = (await t.since(m)).emails;
        const n = r.json?.alertCount || 0;
        const toFinance = (r.sent || []).some((x) => String(x.to).includes('finance.lab@example.test'));
        const ok = n === 1 && toFinance;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A finance user finance.lab@example.test exists.',
            `A fake $22,600 job starting ${day(1)}; deposit paid ${day(-38)}; 2nd payment $9,040 unpaid; no site-visit date on the record.`,
            'The daily reminder (scheduled automation) runs: notifyPaymentMilestones is called directly as the service account.',
          ],
          expected: 'One alert (the 2nd payment, due tomorrow) emailed to finance.lab@example.test.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Emails: ${(r.sent || []).map((x) => `${x.to} "${x.subject}"`).join('; ') || '(none)'}.`,
          code: {
            says: 'For the 2nd payment the code counts the days until the confirmed start date and alerts when it is exactly 1.',
            excerpts: [snip(t, MILE, /if \(m\.label === '2nd Payment \(40%\)'\)/, 0, 10, '2nd payment: one day before the start')],
          },
          where: `${MILE}:${lineNo(t, MILE, /if \(daysUntilLabourStart === 1\)/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'Run in UTC like Base44\'s servers. On this PC\'s Toronto time the same data gives 0 days and no alert, so the lab result depends on the time zone; live runs in UTC. The alert fires only on that one day: if the daily run is missed, the 2nd payment is never reminded.',
        });
      },
    },
    {
      id: 'P08', area: 'Payment reminders', title: 'Deposit verified 10 days ago and the job is already booked: scheduling is still told "no scheduling action taken"',
      plain: 'After the deposit is verified, a daily check warns scheduling about jobs not acted on. Between day 5 and day 29 it ignores the start dates already booked, so it warns about booked jobs; from day 30 it treats the same booked job as fine.',
      why: 'Coordinators get daily false alarms for jobs they have already scheduled, so real stuck jobs are easy to miss.',
      see: 'Notifications for sched.lab@example.test: "Overdue: ... 1st payment verified 10 days ago with no scheduling action taken", although a start date is set.',
      impact: 'Coordinators get daily false "no scheduling action" alarms for jobs they already booked (days 5 to 29 after the deposit), so genuinely stuck jobs are easy to miss.',
      reproduce: [
        '(developer) Have a sold job whose deposit was verified 10 days ago and which already has a start date.',
        '(developer) Run the daily checkStalePaymentAction check.',
        'Log in as the scheduling user and open Notifications: "Overdue ... 1st payment verified 10 days ago with no scheduling action taken".',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user('sched.lab@example.test', 'scheduling', { full_name: 'Sched Lab', assigned_districts: ['LAB DISTRICT'] });
        const q = await newQuote(t, { status: 'Sold', sold_date: day(-12), district: 'LAB DISTRICT', trade_start_dates: { plumbing: day(14) }, scheduling_notified: false });
        const rep = await t.svc().QuoteReport.create({ quote_id: q.id, payment_1_amount: 9040, payment_1_verified: true, payment_1_date: day(-10), payment_1_email_sent: true, payment_1_email_sent_at: isoAgo(10) });
        const m1 = await t.mark();
        const r1 = await t.callAsService('checkStalePaymentAction', {});
        r1.sent = (await t.since(m1)).emails;
        const notes1 = (await t.all('Notification')).filter((n) => n.quote_id === q.id);
        await t.setFields('QuoteReport', rep.id, { payment_1_email_sent_at: isoAgo(35), payment_1_date: day(-35) });
        const r2 = await t.callAsService('checkStalePaymentAction', {});
        const notes2 = (await t.all('Notification')).filter((n) => n.quote_id === q.id).length - notes1.length;
        const bad = notes1.length > 0;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A scheduling user sched.lab@example.test covering district "LAB DISTRICT".',
            `A fake Sold job in that district with plumbing already booked to start ${day(14)}; deposit verified and deposit email sent 10 days ago.`,
            'The daily check (scheduled automation "Stale Payment Action Alert (5-Day)") runs: checkStalePaymentAction is called directly as the service account.',
            'The deposit date is then moved to 35 days ago and the check runs again.',
          ],
          expected: 'No alert on either run, because the job already has a start date.',
          observed: `Day 10: HTTP ${r1.status} ${JSON.stringify(r1.json)}; notifications ${notes1.length}${notes1[0] ? ` ("${notes1[0].message}")` : ''}; emails ${(r1.sent || []).map((x) => `${x.to} "${x.subject}"`).join('; ') || '(none)'}. Day 35: HTTP ${r2.status} ${JSON.stringify(r2.json)}; new notifications ${notes2}.`,
          code: {
            says: 'The 60- and 30-day levels skip jobs that have a start date, but the 5-day level does not check start dates. So a booked job is alerted daily from day 5 to day 29 (unless a staff member ticks "scheduling notified"), then goes quiet.',
            excerpts: [snip(t, STALE, /const THRESHOLDS = \[/, 0, 4, 'Only the 30/60-day levels check start dates'), snip(t, STALE, /function getThreshold/, 0, 8, 'Level picked by days elapsed')],
          },
          table: { title: 'The job', columns: [['run', 'Run'], ['start', 'Start date'], ['alerts', 'Alerts created']], rows: [{ run: 'Deposit verified 10 days ago', start: day(14), alerts: notes1.length }, { run: 'Deposit verified 35 days ago', start: day(14), alerts: notes2 }], highlight: ['alerts'] },
          where: `${STALE}:${lineNo(t, STALE, /\{ days: 5, /)}`,
          related: 'New.',
          note: 'The 10 and 35 days were simulated by back-dating the deposit dates. The check also creates a new in-app notification every day for the same job.',
        });
      },
    },
    {
      id: 'P09', area: 'Payment verification', title: 'A sales rep is refused when verifying a deposit the way the finance screen does, but can by saving the payment record directly',
      plain: 'When finance ticks a payment verified on the finance screens, the app checks the user is in finance. But the job’s payment record can be saved directly, by a hand-made request, by anyone with a login to the app, whatever their role — including a subcontractor or installer account. That skips the check, so a sales rep can tick "deposit verified" themselves.',
      why: 'A verified deposit emails the customer, starts commission and releases the job to scheduling. Only finance should be able to set it.',
      see: 'Payment Summary: the deposit shows verified, though no finance user did it.',
      impact: 'A sales rep can mark their own customer\'s deposit verified by saving the payment record directly, which emails the customer, starts commission and releases the job to scheduling without finance.',
      reproduce: [
        '(developer) Signed in as a sales rep, call updateFinancialFields to mark a deposit verified: refused (correct).',
        '(developer) As the same rep, update the job\'s payment record (QuoteReport) directly with payment_1_verified = true.',
        'Log in as finance and open Payment Summary: the deposit shows verified, though no finance user did it.',
      ],
      register: ['S13'],
      async run(t) {
        const q = await newQuote(t);
        await sellAndPopulate(t, q);
        const rep = (await reportsOf(t, q.id))[0];
        const viaFn = await t.callAs('rep1@example.com', 'updateFinancialFields', { quote_id: q.id, report_id: rep.id, report_fields: { payment_1_verified: true, payment_1_date: day(0) } });
        const afterFn = await t.get('QuoteReport', rep.id);
        const repId = await t.userId('rep1@example.com');
        let directErr = null;
        try { await t.platform.env.clientFor({ id: repId }).entities.QuoteReport.update(rep.id, { payment_1_verified: true, payment_1_date: day(0) }); } catch (err) { directErr = String(err?.message || err); }
        const afterDirect = await t.get('QuoteReport', rep.id);
        const fnBlocked = viaFn.status === 403 && !afterFn.payment_1_verified;
        const directOk = afterDirect.payment_1_verified === true;
        return t.result({
          result: directOk ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote of rep1@example.com is Sold; its payment record is created ($9,040 deposit, not verified).',
            'rep1 (a sales rep, role "user") asks updateFinancialFields to mark the deposit verified, as the finance screen does.',
            'rep1 then saves the payment record directly with "deposit verified" ticked, using the app\'s normal data access.',
          ],
          expected: 'Both are refused; only admin, finance or contract admin can verify.',
          observed: `Through the function: HTTP ${viaFn.status} ${JSON.stringify(viaFn.json)}, deposit verified = ${!!afterFn.payment_1_verified}. Direct save: ${directErr ? `refused (${directErr})` : 'accepted'}, deposit verified = ${!!afterDirect.payment_1_verified}, date ${afterDirect.payment_1_date || '(none)'}.`,
          code: {
            says: 'updateFinancialFields accepts payment fields only from finance roles (that part works). The payment record\'s data rule allows update by anyone, so the function is not the only way in. On Base44 the direct save would also trigger the "deposit verified" automations (customer email, commission).',
            excerpts: [snip(t, UFF, /const FINANCE_ROLES = /, 0, 0, 'Finance roles'), snip(t, UFF, /\} else if \(FINANCE_REPORT_FIELDS\.has\(k\)\)/, 0, 2, 'Payment fields: finance only'), snip(t, QR, /"rls"/, 0, 7, 'Payment record: update open to all')],
          },
          table: { title: 'Deposit on the payment record', columns: [['how', 'Attempt by rep1'], ['res', 'Result'], ['verified', 'Deposit verified after']], rows: [{ how: 'updateFinancialFields', res: `HTTP ${viaFn.status}`, verified: String(!!afterFn.payment_1_verified) }, { how: 'Direct record save', res: directErr ? 'refused' : 'accepted', verified: String(!!afterDirect.payment_1_verified) }], highlight: ['verified'] },
          where: `${QR}:${lineNo(t, QR, /"rls"/)}; ${UFF}:${lineNo(t, UFF, /FINANCE_REPORT_FIELDS\.has\(k\)/)}`,
          related: fnBlocked ? 'S13 (the function check itself works).' : 'S13.',
          note: 'The local platform does not enforce data rules, so the direct save succeeding here proves nothing by itself. The finding rests on the payment record’s rule in the repo (update: true = any login, whatever the role, may save it), shown above. Confirm on live that a rep can save it.',
        });
      },
    },
    {
      id: 'P10', area: 'Payment verification', title: 'A sales manager can mark a job "Sold Paid in Full" with no payment received at all',
      plain: 'Marking a job "Sold Paid in Full" archives it from the payments list. Sales managers and scheduling may do it, and the app does not check whether any payment was received or verified.',
      why: 'An unpaid $22,600 job can disappear from finance\'s active list and from reminders.',
      see: 'Payment Summary: the job moves to Archived Payments while all three payments are blank.',
      impact: 'An unpaid $22,600 job can be moved to Archived Payments by a sales manager, dropping it from finance\'s active list and from reminders. Money can go uncollected unnoticed.',
      reproduce: [
        'Log in as a sales manager at http://127.0.0.1:5173. Have a sold job with no payment received.',
        'Mark it "Sold Paid in Full" (a rep trying the same is refused).',
        'Log in as finance and open Payment Summary: the job is in Archived Payments while all three payments are blank.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const q = await newQuote(t);
        await sellAndPopulate(t, q);
        const rep = (await reportsOf(t, q.id))[0];
        const byRep = await t.callAs('rep1@example.com', 'updateFinancialFields', { quote_id: q.id, quote_fields: { status: 'Sold Paid in Full' } });
        const afterRep = await t.get('Quote', q.id);
        const byMgr = await t.callAs('mgr.lab@example.test', 'updateFinancialFields', { quote_id: q.id, quote_fields: { status: 'Sold Paid in Full' } }, 'sales_manager');
        const after = await t.get('Quote', q.id);
        const archived = after.status === 'Sold Paid in Full';
        return t.result({
          result: archived ? t.CONFIRM : t.NO,
          steps: [
            'A fake $22,600 quote is Sold; schedule $9,040 / $9,040 / $4,520, nothing paid or verified.',
            'rep1@example.com (sales rep) asks to mark it Sold Paid in Full.',
            'mgr.lab@example.test (sales manager) asks the same, as the "Paid in Full" button does.',
          ],
          expected: 'Owner rule: the job can be marked paid in full only when the payments are verified (or by finance with a reason).',
          observed: `Rep: HTTP ${byRep.status}, status stays "${afterRep.status}". Sales manager: HTTP ${byMgr.status} ${JSON.stringify(byMgr.json)}, status now "${after.status}". Payments verified: 1st ${!!rep.payment_1_verified}, 2nd ${!!rep.payment_2_verified}, 3rd ${!!rep.payment_3_verified}; no payment dates.`,
          code: {
            says: 'The function lets admin, finance, contract admin, sales manager and scheduling set "Sold Paid in Full". It looks only at the caller\'s role, never at the payment record.',
            excerpts: [snip(t, UFF, /const PAID_IN_FULL_ROLES = /, 0, 0, 'Who may mark paid in full'), snip(t, UFF, /if \(k === 'status'\)/, 0, 2, 'No payment check')],
          },
          table: { title: 'The job', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['paid', 'Payments verified']], rows: [{ quote_number: q.quote_number, status: after.status, paid: '0 of 3' }], highlight: ['status', 'paid'] },
          where: `${UFF}:${lineNo(t, UFF, /const PAID_IN_FULL_ROLES = /)}`,
          related: 'NEW-DUP-4 (similar: "Mark Complete" verifies the final payment with no payment).',
        });
      },
    },
    {
      id: 'P11', area: 'Payment verification', title: 'Finance verifies the deposit: the rep\'s commission is set to 9%, $1,800 on a $20,000 job',
      plain: 'When finance ticks a payment verified, an automation sets the consultant\'s commission: 9% of the pre-tax price unless finance has set its own rate.',
      why: 'Commission statements and payouts are based on this amount.',
      see: 'The quote\'s commission panel shows 9%, $1,800.00.',
      impact: 'If this regressed, reps would be paid the wrong commission or none. Here it works: 9% of the $20,000 pre-tax price, $1,800.',
      reproduce: [
        'Log in as finance at http://127.0.0.1:5173 and open Payment Summary for a sold $22,600 job ($20,000 before tax).',
        'Tick the $9,040 deposit verified and save.',
        'Open the quote\'s commission panel: 9%, $1,800.00.',
      ],
      register: [],
      async run(t) {
        await t.user('finance.lab@example.test', 'finance');
        const q = await newQuote(t);
        await sellAndPopulate(t, q);
        const old = (await reportsOf(t, q.id))[0];
        const v = await t.callAs('finance.lab@example.test', 'updateFinancialFields', { quote_id: q.id, report_id: old.id, report_fields: { payment_1_verified: true, payment_1_date: day(0) } }, 'finance');
        const now = await t.get('QuoteReport', old.id);
        const wf = t.workflow(WF_COMM);
        // Condition: payment_1_verified is among the changed fields. It is.
        const f = await t.fire(WF_COMM, { entity_id: old.id, data: now, old_data: old, type: 'update', as: 'service' });
        const run = f.runs[0] || {};
        const qa = await t.get('Quote', q.id);
        const ok = v.status === 200 && Number(qa.commission_percent) === 9 && cents(qa.commission_amount) === 180000;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake quote, $20,000 before tax ($22,600 with tax), is Sold; no commission rate set.',
            'finance.lab@example.test marks the $9,040 deposit verified through updateFinancialFields (as Payment Summary does).',
            `The automation "${wf.name}" fires as the service account (its condition, a payment-verified box changed, applies), calling ${run.function_name}.`,
          ],
          expected: 'Commission 9% of $20,000 = $1,800.00 on the quote; commission payouts untouched.',
          observed: `Verify: HTTP ${v.status}. Automation: HTTP ${run.status} "${run.json?.message}". Quote now: commission ${qa.commission_percent}% = ${usd(qa.commission_amount)} (${qa.commission_slab || 'no slab'}). Payouts recorded: ${[1, 2, 3].map((n) => now[`commission_paid_${n}`] || 0).join(' / ')}.`,
          code: {
            says: 'If finance has not set a rate, the function applies the 9% base. With no line items it takes 9% of the subtotal (before tax), rounded to the cent. It never marks commission as paid.',
            excerpts: [snip(t, COMM, /const financeHasRate = /, 0, 4, 'Default 9% unless finance set a rate'), snip(t, COMM, /const quoteTotal = Number\(quote\.subtotal\)/, 0, 7, 'Whole-quote rule')],
          },
          table: { title: 'Commission on the quote', columns: [['quote_number', 'Quote'], ['subtotal', 'Pre-tax price'], ['commission_percent', 'Rate %'], ['commission_amount', 'Commission']], rows: [{ ...qa, subtotal: usd(qa.subtotal), commission_amount: usd(qa.commission_amount) }], highlight: ['commission_amount'] },
          where: `${COMM}:${lineNo(t, COMM, /const financeHasRate = /)}; base44/workflows/${WF_COMM}.jsonc`,
          related: ok ? 'No issue (see NEW-B3 for what changes on the second verification).' : 'New.',
        });
      },
    },
    {
      id: 'P12', area: 'Customer cards', title: 'Anyone on the internet who knows the app’s address — no login needed — can attach a card to any quote, even one that does not exist',
      plain: 'The card form on the contract page asks Stripe for a card-setup key and then saves the card reference to the quote. Both steps answer requests with no login, and the save does not check the quote or that the card belongs to this customer.',
      why: 'Anyone on the internet who knows the app’s address — no login needed — can create card setups on Tri Coast’s Stripe account and put any card, not the customer’s, on a customer’s job, which finance might later charge.',
      see: 'Card vault (finance view): a card for PAT EXAMPLE\'s quote under the name "SOMEONE ELSE", and one for a quote id that does not exist.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can create card setups on Tri Coast’s Stripe account and attach any card, not the customer’s, to a customer’s job (or to a non-existent quote), which finance might later charge. Only Stripe references are stored, not card numbers.',
      reproduce: [
        '(developer) With no login, call createSetupIntent: a card-setup key comes back.',
        '(developer) With no login, call saveCardToVault with a real quote id, a Stripe test card reference and cardholder "SOMEONE ELSE"; then with a quote id that does not exist.',
        'Log in as finance at http://127.0.0.1:5173 and open the card vault: both cards are saved.',
      ],
      register: ['NEW-EXT-2'],
      async run(t) {
        const Stripe = await stripeStub();
        const q = await newQuote(t, { status: 'Sold', sold_date: day(0) });
        const callsBefore = Stripe.calls.length;
        Stripe.responses['paymentMethods.retrieve'] = (id) => ({ id, card: { brand: 'visa', last4: '0000', exp_month: 12, exp_year: 2030 } });
        let si, s1, s2, co;
        try {
          si = await t.call('createSetupIntent', {});
          s1 = await t.call('saveCardToVault', { quote_id: q.id, payment_method_id: 'pm_lab_fake_0001', cardholder_name: 'SOMEONE ELSE' });
          s2 = await t.call('saveCardToVault', { quote_id: 'no-such-quote-000', payment_method_id: 'pm_lab_fake_0002', cardholder_name: 'SOMEONE ELSE' });
          co = await t.call('createCheckout', {});
        } finally { delete Stripe.responses['paymentMethods.retrieve']; }
        const stripeCalls = Stripe.calls.slice(callsBefore).map((c) => c.method);
        const vault = await t.all('CustomerCardVault');
        const fields = [...new Set(vault.flatMap((v) => Object.keys(v)))];
        const fullNumber = vault.some((v) => Object.values(v).some((x) => /\b\d{13,19}\b/.test(String(x))));
        const bad = s1?.status === 200 && vault.length >= 1;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake Sold quote for PAT EXAMPLE.',
            'With no login, the test asks createSetupIntent for a card-setup key.',
            'With no login, it calls saveCardToVault for PAT EXAMPLE\'s quote with a fake Stripe card id (the lab\'s Stripe stand-in answers "visa ending 0000", no real card), cardholder "SOMEONE ELSE".',
            'The same for a quote id that does not exist.',
            'For comparison, createCheckout (the app\'s own subscription checkout) with no login.',
          ],
          expected: 'Card setup and saving work only from a valid signing link for that quote; unknown quotes are refused. Only a Stripe reference and the last 4 digits are stored.',
          observed: `createSetupIntent: HTTP ${si?.status}. saveCardToVault (real quote): HTTP ${s1?.status} ${JSON.stringify(s1?.json)}. saveCardToVault (no such quote): HTTP ${s2?.status} ${JSON.stringify(s2?.json)}. createCheckout: HTTP ${co?.status} ${JSON.stringify(co?.json)} (refused, as it should be). Stripe calls made: ${stripeCalls.join(', ') || '(none)'}. Card vault records: ${vault.length}. Stored fields: ${fields.filter((k) => !/^(id|created_date|updated_date|created_by|created_by_id)$/.test(k)).join(', ')}. Full card number stored: ${fullNumber ? 'yes' : 'no'}.`,
          code: {
            says: 'createSetupIntent has no caller check at all. saveCardToVault checks only that a quote id and card id were sent; it looks the quote up just to copy its number and name, and saves the card even when the quote is not found. Good: it stores only Stripe\'s reference, brand, last 4 digits and expiry, never the card number. createCheckout does require a login.',
            excerpts: [snip(t, SETUP, /Deno\.serve/, 0, 9, 'Card setup: no login check'), snip(t, VAULT, /const \{ quote_id, payment_method_id, cardholder_name \}/, 0, 4, 'Card save: only checks the fields are present'), snip(t, VAULT, /Store only safe, tokenized reference/, 0, 12, 'What is stored')],
          },
          table: { title: 'Card vault records', columns: [['quote_id', 'Quote id'], ['quote_number', 'Quote number'], ['cardholder_name', 'Cardholder'], ['card_brand', 'Brand'], ['card_last4', 'Last 4']], rows: vault, highlight: ['quote_id', 'cardholder_name'] },
          where: `${SETUP}:${lineNo(t, SETUP, /Deno\.serve/)}; ${VAULT}:${lineNo(t, VAULT, /const \{ quote_id, payment_method_id, cardholder_name \}/)}; ${CHECKOUT}:${lineNo(t, CHECKOUT, /if \(!user\) return/)}`,
          related: 'NEW-EXT-2.',
          note: 'Stripe is replaced by a local stand-in; no real card or Stripe account is used. Live check: the setup is created without a Stripe customer, so whether the saved card can actually be charged later depends on Stripe.',
        });
      },
    },
    {
      id: 'P13', area: 'Deposit letter', title: 'An HR login sends PAT EXAMPLE\'s deposit letter to an outside address',
      plain: 'The part of the app that emails the "1st payment verified" letter has a test setting: give it any email address and the customer\'s letter (PDF with name, address, quote number) goes only to that address. It does not check who is asking.',
      why: 'Any login that can read the quote (an admin, HR, the scheduler, finance, a contract admin, purchasing, a project manager, a data admin, or the quote’s own sales rep) can have a customer\'s letter sent anywhere, under Tri Coast\'s name.',
      see: 'Email Logs: a payment_verification entry for Q-PAY-0001 that names the customer as recipient, although the email actually went to outsider@example.test (an outside address the HR login chose).',
      impact: 'A customer\'s name, address, quote number and deposit details can be mailed to any outside address by any login that can read the quote (HR, the scheduler, finance, a contract admin, purchasing, a project manager, a data admin, an admin, or the quote’s sales rep), with a hand-made request, and Email Logs shows it as sent to the customer. This is a privacy leak sent from Tri Coast\'s own email address.',
      reproduce: [
        '(developer) Have a sold quote with a verified 1st payment (payment record with payment_1_verified = true).',
        '(developer) Signed in as a user with role hr (not finance), call the backend function sendPaymentVerificationEmail with data = { quote_id: <the quote id>, id: <the payment record id>, test_email: "outsider@example.test" }.',
        'Check Email Logs / the Resend log: the letter and the customer start guide went to outsider@example.test only.',
        'Note the function answered success: no role or caller check stopped it.',
      ],
      register: ['NEW-B9'],
      async run(t) {
        const { q, r } = await verifiedDeposit(t);
        const before = resendCalls(t).length;
        const res = await withMailKeys(t, () => t.callAs('hr.lab@example.test', FN_VERIFY, { data: { quote_id: q.id, id: r.id, test_email: 'outsider@example.test' } }, 'hr'));
        const sent = resendCalls(t).slice(before);
        const to = sent.flatMap((c) => toList(c.json?.to));
        const atts = sent.flatMap((c) => (c.json?.attachments || []).map((a) => a.filename));
        const leaked = to.includes('outsider@example.test');
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            'A fake Sold quote Q-PAY-0001 for PAT EXAMPLE ($22,600) with a payment record whose 1st payment ($9,040) is verified.',
            'A user with role hr (not finance, not on the job) calls sendPaymentVerificationEmail for that quote with test_email = outsider@example.test.',
          ],
          expected: 'Refused: only finance (or the automation) may send the customer\'s letter, and never to an address taken from the request.',
          observed: `HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 160)}. Emails sent: ${sent.length}, to ${to.join(', ') || '(nobody)'}; attachments: ${atts.join(', ') || '(none)'}.`,
          code: {
            says: 'The function reads quote_id, id and test_email from the request body and never checks who the caller is. With test_email set, that address is the only recipient.',
            excerpts: [snip(t, VERIFY, /const \{ event, data \} = await req\.json/, 2, 10, 'No caller check'), snip(t, VERIFY, /Test mode: if test_email is provided/, 0, 4, 'test_email replaces every recipient')],
          },
          table: { title: 'Emails sent', columns: [['to', 'To'], ['subject', 'Subject'], ['files', 'Attachments']], rows: sent.map((c) => ({ to: toList(c.json?.to).join(', '), subject: c.json?.subject, files: (c.json?.attachments || []).map((a) => a.filename).join(', ') })), highlight: ['to'] },
          where: `${VERIFY}:${lineNo(t, VERIFY, /const \{ event, data \} = await req\.json/)},${lineNo(t, VERIFY, /data\.test_email/)}; base44/entities/Quote.jsonc (read rule)`,
          related: 'NEW-B9',
          note: 'The function reads with the caller\'s own access. The local platform does not enforce entity rules; on live the hr role can read every quote under the Quote read rule (it lists hr, scheduling, finance, contract_admin, po_orderer, project_manager, data_admin), so the same call works there.',
        });
      },
    },
    {
      id: 'P14', area: 'Deposit letter', title: 'Deposit verified: the customer and staff share one "To" line, and re-ticking the deposit sends the letter again',
      plain: 'When finance ticks the 1st payment verified, the app emails the customer the deposit letter. The customer and the staff on the payment list are all on the same To line. The app notes that the letter went out but never checks that note, so unticking and re-ticking the deposit sends the customer the letter again.',
      why: 'Customers see staff email addresses and can reply-all to them, and a corrected tick sends a duplicate letter.',
      see: 'Email Logs: two payment_verification entries for Q-PAY-0001; each email\'s To line lists the customer and the staff addresses.',
      impact: 'Every customer whose deposit is verified sees internal staff addresses, and their replies reach staff directly. Every untick and re-tick of the deposit sends the customer the same letter again.',
      reproduce: [
        'Log in as finance at http://127.0.0.1:5173 and open Payment Summary.',
        'Find a sold test job with an unpaid 1st payment and a test customer email; tick the 1st payment verified.',
        'Open the email that arrives: the To line shows the customer and the internal notification addresses together.',
        'Untick the 1st payment, then tick it again: a second identical letter arrives.',
      ],
      register: ['D14', 'N10', 'NEW-JRN-8'],
      async run(t) {
        const { q, r } = await verifiedDeposit(t);
        const wf = t.workflow(WF_VERIFY);
        const before = resendCalls(t).length;
        const fireVerify = (data) => withMailKeys(t, () => t.fire(WF_VERIFY, { entity_id: r.id, data: { ...data, payment_1_verified: true }, changed_fields: ['payment_1_verified'], type: 'update' }));
        const f = await fireVerify(r);
        const afterAuto = await t.get('QuoteReport', r.id);
        // Exactly what FinancialOperations.jsx sends after saving: no "data" wrapper.
        const preScreen = resendCalls(t).length;
        const screen = await withMailKeys(t, () => t.callAs('finance.lab@example.test', FN_VERIFY, { quote_id: q.id, quote_report_id: r.id }, 'finance'));
        const fromScreen = resendCalls(t).length - preScreen;
        // Finance unticks the deposit and ticks it again (e.g. correcting a mis-click). Unticking fires nothing (condition needs true).
        await t.svc().QuoteReport.update(r.id, { payment_1_verified: false });
        const reticked = await t.svc().QuoteReport.update(r.id, { payment_1_verified: true });
        const f2 = await fireVerify(reticked);
        const sent = resendCalls(t).slice(before);
        const tos = sent.map((c) => toList(c.json?.to));
        const firstTo = tos[0] || [];
        const mixed = firstTo.includes('pat.example@example.test') && firstTo.some((x) => /finance\.alerts|sched\.gta/.test(x));
        const twice = sent.length >= 2;
        return t.result({
          result: mixed || twice ? t.YES : t.NO,
          steps: [
            'A fake Sold quote Q-PAY-0001 for PAT EXAMPLE in district GTA West. Scheduling user sched.gta@example.test covers GTA West; the payment-notification list in settings is finance.alerts@example.test.',
            `The 1st payment ($9,040) is verified and the automation "${wf.name}" fires (its condition applies: payment_1_verified changed to true).`,
            'Finance makes the extra call the Financial Operations screen makes after saving ({ quote_id, quote_report_id }, as in FinancialOperations.jsx).',
            `Finance unticks the deposit and ticks it again; "${wf.name}" fires again (condition applies), although the record already says the letter was sent.`,
          ],
          expected: 'One email to the customer alone; staff get their own copy (or BCC). The re-tick sends nothing because payment_1_email_sent is already true.',
          observed: `Automation run: HTTP ${f.runs[0]?.status}. payment_1_email_sent after it: ${afterAuto?.payment_1_email_sent}. Financial Operations extra call: HTTP ${screen.status} ${JSON.stringify(screen.json).slice(0, 80)}, emails from it: ${fromScreen}. Re-tick run: HTTP ${f2.runs[0]?.status}. Emails sent: ${sent.length}. To lines: ${tos.map((x) => `[${x.join(', ')}]`).join(' and ') || '(none)'}.`,
          code: {
            says: 'The recipient list is the customer email followed by the staff list, all in "to". After sending, the function sets payment_1_email_sent, but nothing reads it before sending, so every re-tick sends again. The Financial Operations screen also calls the function after saving, but without the "data" wrapper the function expects, so that call is refused and sends nothing.',
            excerpts: [snip(t, VERIFY, /: \[quote\.customer_email, \.\.\.internalRecipients\]/, 3, 1, 'Customer and staff in one To list'), snip(t, VERIFY, /payment_1_email_sent: true/, 3, 2, 'The "sent" mark is written, never checked'), snip(t, VERIFY, /if \(!data \|\| !data\.quote_id\)/, 1, 2, 'Expects the payload under "data"'), snip(t, FINOPS, /sendPaymentVerificationEmail/, 6, 3, 'The screen\'s extra call (no "data" wrapper)')],
          },
          table: { title: 'Emails sent', columns: [['n', '#'], ['to', 'To'], ['subject', 'Subject']], rows: sent.map((c, i) => ({ n: i + 1, to: toList(c.json?.to).join(', '), subject: c.json?.subject })), highlight: ['to'] },
          where: `${VERIFY}:${lineNo(t, VERIFY, /: \[quote\.customer_email, \.\.\.internalRecipients\]/)},${lineNo(t, VERIFY, /payment_1_email_sent: true/)}; ${FINOPS}:${lineNo(t, FINOPS, /sendPaymentVerificationEmail/)}`,
          related: 'D14, N10, NEW-JRN-8',
          note: 'Earlier versions of this case said Financial Operations sends the letter a second time. It does not: its extra call is refused (HTTP 400), so only the automation sends. The duplicate comes from re-ticking. The screens are not run; the test makes the same calls their code makes.',
        });
      },
    },
    {
      id: 'P15', area: 'Deposit letter', title: 'The letter says coordinator Olga "is copied on this email", but Olga is not copied',
      plain: 'The deposit letter names a project coordinator. When the quote has no district, the coordinator is picked by the store\'s district, but the recipients are picked by the quote\'s (blank) district only. So the letter says she is copied when she is not.',
      why: 'The customer is told to contact a coordinator who never got the email, and the coordinator does not know the deposit is in.',
      see: 'The deposit email for Q-PAY-0001 says "your project coordinator Olga who is copied on this email"; the To line has no coordinator.',
      impact: 'Customers whose quotes carry no district are told the coordinator is handling their job, though she was never informed. Scheduling learns of the verified deposit late, which can delay the start.',
      reproduce: [
        '(developer) Have a store (e.g. 7001) whose store-catalog record has district GTA West, and a scheduling user whose assigned districts include GTA West.',
        '(developer) Make a sold quote for that store with the district field blank and verify its 1st payment.',
        '(developer) Let the "Send Payment Verification Email" automation run (or call sendPaymentVerificationEmail with the payment record).',
        'Read the email: it names that coordinator as copied, but the To line does not include her.',
      ],
      register: ['NEW-B8'],
      async run(t) {
        await t.svc().StoreCatalog.create({ store_number: '7001', store_name: 'LAB STORE 7001', district: 'GTA West', region: 'Ontario' });
        const { r } = await verifiedDeposit(t, { district: '' }, { settings: false });
        const before = resendCalls(t).length;
        const f = await withMailKeys(t, () => t.fire(WF_VERIFY, { entity_id: r.id, data: { ...r, payment_1_verified: true }, changed_fields: ['payment_1_verified'], type: 'update' }));
        const sent = resendCalls(t).slice(before);
        const to = sent.flatMap((c) => toList(c.json?.to));
        const html = String(sent[0]?.json?.html || '');
        const m = html.match(/project coordinator (\w+) who is copied/);
        const bad = !!m && !to.includes('sched.gta@example.test');
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'Store 7001 is in district GTA West (store catalog). Scheduling user Olga (sched.gta@example.test) covers GTA West.',
            'A fake Sold quote Q-PAY-0001 at store 7001 with the district field blank; its 1st payment ($9,040) is verified.',
            `The automation "${WF_VERIFY}" fires (condition applies: payment_1_verified changed to true): HTTP ${f.runs[0]?.status}.`,
          ],
          expected: 'The coordinator named in the letter is one of the recipients (or the letter does not claim she is copied).',
          observed: `Letter text: "${m ? m[0] : '(no coordinator sentence found)'}". To line: ${to.join(', ') || '(none)'}.`,
          code: {
            says: 'Recipients: scheduling users who cover quote.district (blank here, so none). The coordinator named in the letter: the store\'s district is used when the quote\'s is blank, so Olga is found and named.',
            excerpts: [snip(t, VERIFY, /Only scheduling users who cover this quote's district/, 0, 3, 'Recipients use the quote\'s district only'), snip(t, VERIFY, /let quoteDistrict =/, 0, 8, 'Coordinator falls back to the store\'s district')],
          },
          where: `${VERIFY}:${lineNo(t, VERIFY, /schedulingUserCoversDistrict\(u, quote\.district\)/)},${lineNo(t, VERIFY, /let quoteDistrict =/)}`,
          related: 'NEW-B8',
        });
      },
    },
    {
      id: 'P16', area: 'Deposit letter', title: 'A 1 MB deposit-letter PDF makes the email fail: the customer gets nothing',
      plain: 'To attach the letter PDF, the app converts the whole file in one go, which crashes for large files. The start guide attached to the same email is converted in small pieces to avoid exactly this crash; the letter is not.',
      why: 'If the letter PDF is large, the customer never receives the deposit confirmation, and no staff member is told.',
      see: 'Email Logs: no payment_verification entry for Q-PAY-0001; the automation log on Base44 shows the error.',
      impact: 'Customers whose letter PDF is large silently get no deposit confirmation or start guide, and the staff on the list are not told the deposit is in. The error is only visible in the automation log.',
      reproduce: [
        '(developer) Make the letter PDF large (about 1 MB), e.g. with a large image in the letter template, or point the PDF service at a stub that returns 1 MB.',
        '(developer) Verify the 1st payment of a sold test job so the "Send Payment Verification Email" automation calls sendPaymentVerificationEmail.',
        'Check the function result: HTTP 500 (call-stack/range error); no email in Resend or Email Logs.',
      ],
      register: ['NEW-B10'],
      async run(t) {
        const { r } = await verifiedDeposit(t);
        const before = resendCalls(t).length;
        const big = new Uint8Array(1024 * 1024).fill(65);
        let on = true;
        t.platform.env.fetch.on((req) => on && /docraptor\.com/.test(req.url), () => new Response(big, { status: 200, headers: { 'content-type': 'application/pdf' } }));
        let f;
        try {
          f = await withMailKeys(t, () => t.fire(WF_VERIFY, { entity_id: r.id, data: { ...r, payment_1_verified: true }, changed_fields: ['payment_1_verified'], type: 'update' }));
        } finally { on = false; }
        const run = f.runs[0] || {};
        const sent = resendCalls(t).slice(before);
        const failed = run.status >= 500 && sent.length === 0;
        return t.result({
          result: failed ? t.YES : t.NO,
          steps: [
            'A fake Sold quote Q-PAY-0001 with a verified 1st payment ($9,040).',
            'The lab\'s PDF-service stand-in is set to return a 1 MB PDF for the letter (no real PDF service is called).',
            `The automation "${WF_VERIFY}" fires (condition applies: payment_1_verified changed to true).`,
          ],
          expected: 'The email goes out with the 1 MB letter attached.',
          observed: `sendPaymentVerificationEmail answered HTTP ${run.status}: ${JSON.stringify(run.json).slice(0, 160)}. Emails sent: ${sent.length}.`,
          code: {
            says: 'The letter bytes are spread into one String.fromCharCode call, which exceeds the JavaScript engine\'s argument limit for large files. A few lines below, the start guide is converted in 32 KB chunks, with a comment explaining why.',
            excerpts: [snip(t, VERIFY, /btoa\(String\.fromCharCode\(\.\.\.new Uint8Array/, 2, 0, 'Letter: one big spread'), snip(t, VERIFY, /Encoded in chunks to avoid the call-stack limit/, 0, 13, 'Start guide: chunked, with the reason')],
          },
          where: `${VERIFY}:${lineNo(t, VERIFY, /btoa\(String\.fromCharCode\(\.\.\.new Uint8Array/)}`,
          related: 'NEW-B10',
          note: 'Base44 runs functions on Deno, which uses the same JavaScript engine (V8) as the lab, so the same limit applies. How large real letters get on live is not known.',
        });
      },
    },
    {
      id: 'P17', area: 'Deposit letter', title: 'The deposit email has no unsubscribe or opt-out wording, and carries the office mailing address',
      plain: 'The "1st payment verified" email to the customer is checked for an unsubscribe link, opt-out wording or header, and for a sender mailing address. It has the office address but no way to opt out.',
      why: 'The register notes that no customer email or text offers an opt-out (16 kinds); this is the one that has a mailing address. Whether a transactional email needs an opt-out is a legal question.',
      see: 'Open the deposit email: signature block with 4 Abacus Road, Brampton; no unsubscribe link anywhere.',
      impact: 'If Canadian anti-spam rules apply to these customer messages, Tri Coast has no opt-out mechanism and no field to record one. This case only checks the deposit email; the lawyer decides what is required.',
      reproduce: [
        'Log in as finance at http://127.0.0.1:5173, open Payment Summary and verify the 1st payment of a test job whose customer email is a test inbox.',
        'Open the "1st Payment Verified" email that arrives.',
        'Look for an unsubscribe link or opt-out sentence (none) and for the mailing address (4 Abacus Road, Unit #10, Brampton).',
      ],
      register: ['N1'],
      async run(t) {
        const { r } = await verifiedDeposit(t);
        const before = resendCalls(t).length;
        const f = await withMailKeys(t, () => t.fire(WF_VERIFY, { entity_id: r.id, data: { ...r, payment_1_verified: true }, changed_fields: ['payment_1_verified'], type: 'update' }));
        const sent = resendCalls(t).slice(before);
        const html = String(sent[0]?.json?.html || '');
        const optOut = /unsubscribe|opt[ -]?out|no longer wish/i.test(html);
        const header = !!sent[0]?.json?.headers?.['List-Unsubscribe'];
        const addr = /4 Abacus Road/.test(html);
        return t.result({
          result: sent.length && !optOut && !header ? t.CONFIRM : t.INFO,
          steps: [
            'A fake Sold quote Q-PAY-0001 with a verified 1st payment ($9,040).',
            `The automation "${WF_VERIFY}" fires (condition applies): HTTP ${f.runs[0]?.status}.`,
            'The test reads the HTML of the email sent to the customer.',
          ],
          expected: 'Owner/lawyer decision: an opt-out where the law requires it, plus a sender mailing address.',
          observed: `Emails sent: ${sent.length}. Unsubscribe or opt-out wording: ${optOut ? 'found' : 'none'}. List-Unsubscribe header: ${header ? 'set' : 'not set'}. Mailing address (4 Abacus Road): ${addr ? 'present' : 'absent'}.`,
          code: {
            says: 'The email body ends with the company signature (address, phone, web). There is no unsubscribe link, no opt-out sentence and no List-Unsubscribe header.',
            excerpts: [snip(t, VERIFY, /<strong>TriCoast Renovations Inc\.<\/strong><br\/>/, 1, 7, 'Signature block of the email body')],
          },
          where: `${VERIFY}:${lineNo(t, VERIFY, /4 Abacus Road/)}`,
          related: 'N1 (this email only; the other kinds of customer message are not checked here)',
        });
      },
    },
    {
      id: 'P18', area: 'Payment verification', title: 'Scheduling marks a job complete: the final 20% is recorded verified and the job is archived as paid, though nothing was paid',
      plain: 'The "Override — Mark Job Complete" button on the Scheduling grid ticks the final payment verified with today\'s date and sets the job to "Sold Paid in Full". Scheduling is allowed to do both, and the app does not check whether any money came in.',
      why: 'A verified final payment and "Sold Paid in Full" close the job financially: it leaves finance\'s active payments list and its payment reminders.',
      see: 'Payment Summary: the job is under Archived Payments, its 3rd payment ($4,520) shows verified today, while the 1st and 2nd are still unpaid.',
      impact: 'A job with nothing paid can be shown as paid in full and drop off finance\'s list, so $22,600 can go uncollected unnoticed. Finance has no sign that scheduling, not finance, set it.',
      reproduce: [
        'Log in as a scheduling user at http://127.0.0.1:5173 and open the Scheduling grid.',
        'Pick a sold test job whose payments are all unpaid, click "Override — Mark Job Complete" and then Confirm (the confirm box says it sets "Sold Paid in Full" and verifies P3).',
        'Log in as finance and open Payment Summary: the job is under Archived Payments; the 3rd payment shows verified with today\'s date, the 1st and 2nd still unpaid.',
      ],
      register: ['NEW-DUP-4'],
      async run(t) {
        const q = await newQuote(t);
        await sellAndPopulate(t, q);
        const [rep] = await reportsOf(t, q.id);
        // Exactly what SchedulingDataGrid.jsx handleMarkComplete sends.
        const res = await t.callAs('sched.lab@example.test', 'updateFinancialFields', { quote_id: q.id, quote_fields: { status: 'Sold Paid in Full' }, report_id: rep.id, report_fields: { payment_3_verified: true, payment_3_date: rep.payment_3_date || day(0) } }, 'scheduling');
        const after = await t.get('QuoteReport', rep.id);
        const qa = await t.get('Quote', q.id);
        const bad = after?.payment_3_verified === true && !after?.payment_1_verified && !after?.payment_2_verified;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote is sold; the payment automation creates the schedule $9,040 / $9,040 / $4,520, nothing paid or verified.',
            'A scheduling user (sched.lab@example.test) confirms "Override — Mark Job Complete": the test sends exactly what the grid sends to updateFinancialFields (status "Sold Paid in Full", payment_3_verified = true, today\'s date).',
          ],
          expected: 'Marking the job complete records completion only; the final payment stays unverified and the job stays on finance\'s list until finance confirms the money arrived.',
          observed: `HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 120)}. Quote status now "${qa?.status}". Payment record after: 1st verified ${!!after?.payment_1_verified}, 2nd verified ${!!after?.payment_2_verified}, 3rd verified ${!!after?.payment_3_verified} (date ${after?.payment_3_date || '(none)'}).`,
          code: {
            says: 'updateFinancialFields lets the scheduling role set "Sold Paid in Full" and write payment_3_verified and payment_3_date (the "mark job complete" action), with no check that any payment was received. The confirm box warns the scheduler that it verifies P3.',
            excerpts: [snip(t, UFF, /Scheduling may set P3 verified/, 0, 1, 'Scheduling may write the final payment\'s verified flag'), snip(t, UFF, /if \(SCHEDULING_REPORT_FIELDS\.has\(k\)\)/, 0, 2, 'Accepted for scheduling'), snip(t, 'src/components/scheduling/SchedulingDataGrid.jsx', /payment_3_verified/, 4, 3, 'What "Mark Complete" sends')],
          },
          where: `${UFF}:${lineNo(t, UFF, /SCHEDULING_REPORT_FIELDS = new Set/)}; src/components/scheduling/SchedulingDataGrid.jsx:${lineNo(t, 'src/components/scheduling/SchedulingDataGrid.jsx', /payment_3_verified/)}`,
          related: 'NEW-DUP-4',
        });
      },
    },
  ],
};
