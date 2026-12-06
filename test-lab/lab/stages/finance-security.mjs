// Stage 8: Commission & Finance — security review (2026-11-30). Holes found by the
// full-code security review that no earlier test covered. Merged into the Finance
// stage (same key). Fake data only; links are example.test placeholders.

const FN = (n) => `base44/functions/${n}/entry.ts`;
const DIGEST = FN('financeWeeklyDigest');
const LOCKFN = FN('enforceContractValueLock');
const POP = FN('populateCommissionOnVerification');
const LOCKLIB = 'base44/shared/commissionLock.ts';
const UPLOAD = FN('sendConsultantUploadedInvoice');

const FIN = 'finance.lab@example.test';
const ADMIN = 'admin.lab@example.test';
const SCHED = 'sched.lab@example.test';
const SUBLOGIN = 'crew@testelectric.example.test';
const DAY = 86400000;
const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
/** Show only fake lab addresses; anything else (e.g. an address hard-coded in app code) is counted, never shown. */
const fakeOnly = (list = []) => {
  const mine = list.filter((e) => /@example\.(test|com)$/i.test(String(e)));
  const other = list.length - mine.length;
  return `${mine.join(', ') || '(none)'}${other ? ` plus ${other} other address(es)` : ''}`;
};
const emailsIn = (v) => [...new Set((JSON.stringify(v || {}).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []))];

function torontoMonday() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (k) => p.find((x) => x.type === k).value;
  const d = new Date(`${g('year')}-${g('month')}-${g('day')}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}
async function openBillingWindow(t) {
  const next = new Date(new Date(`${torontoMonday()}T12:00:00Z`).getTime() + 7 * DAY).toISOString().slice(0, 10);
  await t.svc().AppSettings.create({ key: 'consultant_billing_anchor_monday', value: next });
  return next;
}

const fetchMark = (t) => t.platform.env.fetch.calls().length;
const resendCount = (t, n0) => t.platform.env.fetch.calls().slice(n0).filter((c) => /api\.resend\.com\/emails\/?$/.test(c.url) && c.method === 'POST').length;

const soldJob = (t, extra = {}) => t.svc().Quote.create({
  quote_number: 'Q-TEST-0880', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0880',
  customer_address: '880 EXAMPLE STREET', customer_city: 'Toronto', region: 'Ontario', store_number: '7001',
  sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One', renovation_type: 'Bathroom', status: 'Sold',
  subtotal: 20000, tax_amount: 2600, total: 22600, sold_date: day(-30), ...extra,
});

// The nine scheduled jobs from the review, and the body each needs.
const DIGESTS = [
  ['alertDeliveryRisk7Days', {}],
  ['alertOverdueMaterials', {}],
  ['alertPurchasingReadiness14Days', {}],
  ['alertUnapprovedPO10Days', {}],
  ['checkStalePaymentAction', {}],
  ['checkCredentialExpiry', {}],
  ['checkSchedulingReadiness', 'job'],
  ['financeWeeklyDigest', {}],
  ['enforceContractValueLock', 'job'],
];

export default {
  key: 'finance',
  cases: [
    {
      id: 'FX01', area: 'Security', severity: 'Medium', appPath: '/finance',
      title: 'Anyone on the internet, no login needed, can run nine scheduled alert and digest jobs as often as they like; two of them refuse staff but let a caller with no login through',
      plain: 'Nine jobs that Base44 runs on a timer (delivery-risk, overdue-material, purchasing, PO, stale-payment, credential-expiry and scheduling alerts, the finance weekly digest and the contract value lock) can also be started by anyone on the internet who knows the app’s address, no login needed, as often as they like. Two of them even turn away a logged-in finance user or rep but let a caller with no login through.',
      why: 'Each run can send staff another round of alert emails, so repeated calls flood inboxes and make real alerts easy to miss. Some replies list staff email addresses or a job’s locked contract total.',
      see: 'Staff inboxes: the same alert or digest arriving again and again outside its schedule.',
      impact: 'Staff stop trusting the alerts (alert fatigue), inboxes fill up, staff addresses and contract totals are handed to whoever asks.',
      reproduce: [
        '(developer) With no login, call each function in the table (financeWeeklyDigest, enforceContractValueLock with a job id, …) twice.',
        'Each call answers normally; the ones with data to report send their emails again.',
        '(developer) Call financeWeeklyDigest logged in as a finance user: refused. Call it with no login: it runs.',
      ],
      register: [],
      async run(t) {
        await t.user(FIN, 'finance');
        await t.user(ADMIN, 'admin');
        await t.user(SCHED, 'scheduling');
        const job = await soldJob(t);
        await t.svc().QuoteReport.create({ quote_id: job.id, quote_number: job.quote_number, payment_1_verified: false, payment_1_amount: 9040, payment_1_due_date: day(-20) });
        await t.svc().ContractValueLock.create({ quote_id: job.id, locked_total: 22600, locked_at: new Date(Date.now() - 20 * DAY).toISOString() }).catch(() => null);
        const rows = [];
        for (const [name, body] of DIGESTS) {
          const b = body === 'job' ? { quote_id: job.id } : body;
          const out = [];
          for (let i = 0; i < 2; i++) {
            const m = await t.mark(); const n0 = fetchMark(t);
            const r = await t.call(name, b);
            const d = await t.since(m);
            out.push({ status: r.status, emails: d.emails.length + resendCount(t, n0), leaked: emailsIn(r.json) });
          }
          rows.push({ fn: name, first: `HTTP ${out[0].status}, ${out[0].emails} email(s)`, second: `HTTP ${out[1].status}, ${out[1].emails} email(s)`, reply: out[1].leaked.length ? fakeOnly(out[1].leaked) : '—', open: out.every((o) => o.status < 400) ? 'yes' : 'no' });
        }
        const finAsk = await t.callAs(FIN, 'financeWeeklyDigest', {}, 'finance');
        const repAsk = await t.callAs('rep1@example.com', 'enforceContractValueLock', { quote_id: job.id }, 'user');
        const open = rows.filter((r) => r.open === 'yes');
        return t.result({
          result: open.length ? t.YES : t.NO,
          steps: [
            `Fake data: a finance user, an admin, a scheduler, sold job Q-TEST-0880 (PAT EXAMPLE) with an unverified deposit.`,
            'Each of the nine scheduled functions is called twice with no login, as anyone on the internet who knows the app’s address could.',
            'For comparison: financeWeeklyDigest called by a logged-in finance user, enforceContractValueLock by a logged-in sales rep.',
          ],
          expected: 'Scheduled jobs only run from Base44’s scheduler (or for admins); a caller with no login is refused, and nobody can make them send twice in a row.',
          observed: `${open.length} of ${rows.length} ran for a caller with no login, both times: ${open.map((r) => r.fn).join(', ')}. Logged-in finance user on financeWeeklyDigest: HTTP ${finAsk.status} "${finAsk.json?.error || ''}". Logged-in rep on enforceContractValueLock: HTTP ${repAsk.status} "${repAsk.json?.error || ''}".`,
          code: {
            says: 'None of the nine checks who is calling. financeWeeklyDigest and enforceContractValueLock check the role only “if there is a user”, so a caller with no login skips the check entirely (fail open).',
            excerpts: [
              snip(t, DIGEST, /const user = await base44\.auth\.me\(\)/, 0, 3, 'Finance digest: role checked only when logged in'),
              snip(t, LOCKFN, /if \(user && !ENFORCE_ROLES\.includes/, 0, 2, 'Contract value lock: same pattern'),
            ],
          },
          table: { title: 'Each scheduled job, called twice with no login', columns: [['fn', 'Function'], ['first', '1st call'], ['second', '2nd call'], ['reply', 'Addresses in the reply'], ['open', 'Runs with no login']], rows, highlight: ['open'] },
          where: `${DIGEST}:${lineNo(t, DIGEST, /const user = await base44\.auth\.me\(\)/)}`,
          related: 'Security review V-A-07; related S10, NEW-N2 (same “no caller check” pattern on other notifiers).',
          note: 'Who: anyone on the internet who knows the app’s address, no login needed. How many emails each run sends depends on the data that day: with this small fake data set some send none; on live, each run sends whatever alerts are due. checkCredentialExpiry marks what it already alerted, so it does not repeat; the others have no such guard.',
          evidence: { rows, finance_login: finAsk.status, rep_login: repAsk.status },
        });
      },
    },
    {
      id: 'FX02', area: 'Security', severity: 'Medium', appPath: '/finance',
      title: 'Anyone on the internet, no login needed, can make the app recalculate a job’s commission after it was paid, or give 9% to a job whose deposit was never verified',
      plain: 'Once finance records a commission payout, the job’s commission is meant to be frozen. The function that recalculates commission checks that freeze on the record sent in the request, not on the stored one. Anyone on the internet who knows the app’s address, no login needed, can send a made-up record without the payout and the app recalculates anyway; it also sets 9% on a job whose deposit was never verified.',
      why: 'The real automation sends the stored record, so the freeze works there. A hand-made request simply leaves out the payout, so the freeze never triggers.',
      see: 'Commission Tracker: the job’s commission % and amount change after the payout was recorded (here from a finance-entered amount to 9%).',
      impact: 'Commission figures that finance already settled can change behind their back, so payouts and reports stop matching; a rep (or anyone) can push a 9% commission onto a job whose deposit never arrived.',
      reproduce: [
        'Job Q-TEST-0880: finance entered a commission of $1,500 and paid it out (Payment 1 payout recorded).',
        '(developer) With no login, call populateCommissionOnVerification with a record for that job that says Payment 1 was just verified but leaves out the payout.',
        'Commission Tracker: the commission is recalculated to 9% of the job.',
      ],
      register: [],
      async run(t) {
        const paid = await soldJob(t, { commission_amount: 1500, commission_percent: 0 });
        const report = await t.svc().QuoteReport.create({ quote_id: paid.id, quote_number: paid.quote_number, payment_1_verified: true, commission_paid_1: 1500 });
        const before = await t.get('Quote', paid.id);
        // 1) What the real automation sends: the stored record (with the payout). The freeze holds.
        const honest = await t.call('populateCommissionOnVerification', { event: { type: 'update', entity_name: 'QuoteReport', entity_id: report.id }, data: await t.get('QuoteReport', report.id), old_data: { ...(await t.get('QuoteReport', report.id)), payment_1_verified: false } });
        const mid = await t.get('Quote', paid.id);
        // 2) A hand-made record without the payout.
        const crafted = await t.call('populateCommissionOnVerification', { event: { type: 'update', entity_name: 'QuoteReport', entity_id: report.id }, data: { id: report.id, quote_id: paid.id, payment_1_verified: true }, old_data: { payment_1_verified: false } });
        const after = await t.get('Quote', paid.id);
        // 3) A job whose deposit was never verified.
        const unpaid = await soldJob(t, { quote_number: 'Q-TEST-0881', customer_name: 'SAM EXAMPLE', commission_amount: 0, commission_percent: 0 });
        const r2 = await t.svc().QuoteReport.create({ quote_id: unpaid.id, quote_number: unpaid.quote_number, payment_1_verified: false });
        const crafted2 = await t.call('populateCommissionOnVerification', { event: { type: 'update', entity_name: 'QuoteReport', entity_id: r2.id }, data: { id: r2.id, quote_id: unpaid.id, payment_1_verified: true }, old_data: { payment_1_verified: false } });
        const unpaidAfter = await t.get('Quote', unpaid.id);
        const storedR2 = await t.get('QuoteReport', r2.id);
        const rows = [
          { job: 'Q-TEST-0880 (paid out $1,500)', call: 'Real automation (stored record)', reply: honest.json?.message || `HTTP ${honest.status}`, pct: `${mid.commission_percent ?? 0}%`, amt: usd(mid.commission_amount) },
          { job: 'Q-TEST-0880 (paid out $1,500)', call: 'Hand-made record, no login', reply: crafted.json?.message || `HTTP ${crafted.status}`, pct: `${after.commission_percent ?? 0}%`, amt: usd(after.commission_amount) },
          { job: 'Q-TEST-0881 (deposit NOT verified)', call: 'Hand-made record, no login', reply: crafted2.json?.message || `HTTP ${crafted2.status}`, pct: `${unpaidAfter.commission_percent ?? 0}%`, amt: usd(unpaidAfter.commission_amount) },
        ];
        const changed = Number(after.commission_amount) !== Number(before.commission_amount) || Number(after.commission_percent) !== Number(before.commission_percent);
        const unpaidSet = Number(unpaidAfter.commission_percent) > 0 && storedR2.payment_1_verified !== true;
        return t.result({
          result: changed || unpaidSet ? t.YES : t.NO,
          steps: [
            'Job Q-TEST-0880: finance set the commission to $1,500 and recorded a $1,500 payout for Payment 1.',
            'The commission function is called the way the real automation calls it (with the stored record): it should stay frozen.',
            'It is called again with no login and a hand-made record that leaves out the payout.',
            'Job Q-TEST-0881 (deposit not verified) gets the same hand-made call.',
          ],
          expected: 'Once a payout is recorded, the commission never changes; a job whose deposit is not verified gets no commission; and nobody without a login can start the calculation.',
          observed: `Before: ${before.commission_percent ?? 0}% / ${usd(before.commission_amount)}. Real automation: "${honest.json?.message}" → ${mid.commission_percent ?? 0}% / ${usd(mid.commission_amount)}. Hand-made, no login: "${crafted.json?.message}" → ${after.commission_percent ?? 0}% / ${usd(after.commission_amount)}. Unverified job: "${crafted2.json?.message}" → ${unpaidAfter.commission_percent ?? 0}% / ${usd(unpaidAfter.commission_amount)} (its stored deposit is still unverified: ${storedR2.payment_1_verified !== true ? 'yes' : 'no'}).`,
          code: {
            says: 'No login check. The freeze (isCommissionLocked) and the “payment just verified” test both read the record sent in the request, not the stored one, so a hand-made record decides the outcome. With no finance rate set, 9% is applied.',
            excerpts: [
              snip(t, POP, /const \{ event, data, old_data \} = await req\.json\(\)/, 1, 1, 'Record taken from the request, no login check'),
              snip(t, POP, /if \(isCommissionLocked\(data\)\)/, 0, 2, 'Freeze checked on the request’s record'),
              snip(t, LOCKLIB, /export function isCommissionLocked/, 0, 3, 'Freeze = a payout field above 0 on the given record'),
            ],
          },
          table: { title: 'Commission on the job after each call', columns: [['job', 'Job'], ['call', 'Call'], ['reply', 'Reply'], ['pct', 'Commission %'], ['amt', 'Commission $']], rows, highlight: ['amt'] },
          where: `${POP}:${lineNo(t, POP, /if \(isCommissionLocked\(data\)\)/)}`,
          related: 'Security review V-C-03; related F08 (the honest automation path).',
          note: 'Who: anyone on the internet who knows the app’s address, no login needed, who has a job’s payment record id and job id (any rep sees these for their own jobs).',
          evidence: { before: { pct: before.commission_percent, amt: before.commission_amount }, after: { pct: after.commission_percent, amt: after.commission_amount }, unpaid: { pct: unpaidAfter.commission_percent, amt: unpaidAfter.commission_amount } },
        });
      },
    },
    {
      id: 'FX03', area: 'Security', severity: 'Medium', appPath: '/commission-tracker',
      title: 'Any login, even a subcontractor account, can bill the commission on a job with no rep, choose the report link finance opens, and learn finance’s and admins’ addresses',
      plain: 'The “upload your own commission report” button is meant for the job’s rep. The function behind it only refuses a caller who is a different rep. On a job with no rep set, anyone with a login to the app, whatever their role, including subcontractor accounts, can submit it: finance and admins get an email with an “Open report” link the caller chose, the payment is marked billed for good, and the reply lists finance’s and admins’ email addresses.',
      why: 'Jobs without a rep exist (imports, reassignments). F06 shows the same gap for the generated invoice; this is the upload path, open to any role, not only reps.',
      see: 'Finance inbox: “Commission Report (Uploaded)” for a job that has no rep, with an “Open report” link to an outside address. Commission Tracker: the payment shows Billed.',
      impact: 'Finance is sent a link of the caller’s choosing as “the consultant’s report”; the payment is locked as billed so the real rep cannot bill it; the office’s addresses are handed out.',
      reproduce: [
        'Billing week open. Job Q-TEST-0880 has no sales rep set; Payment 1 is verified.',
        '(developer) Log in as a subcontractor account and call sendConsultantUploadedInvoice for that job’s payment record, payment 1, with a report link of your choice.',
        'Finance and admin get “Commission Report (Uploaded)”; the reply lists their addresses; Commission Tracker shows Payment 1 billed.',
      ],
      register: [],
      async run(t) {
        await openBillingWindow(t);
        await t.user(FIN, 'finance');
        await t.user(ADMIN, 'admin');
        await t.user(SUBLOGIN, 'subcontractor');
        const URL_ = 'https://files.example.test/LAB-MARKER-report.pdf';
        const noRep = await soldJob(t, { sales_rep_email: '', sales_rep_name: '' });
        const r = await t.svc().QuoteReport.create({ quote_id: noRep.id, quote_number: noRep.quote_number, payment_1_verified: true, payment_1_verified_date: day(-3), commission_paid_1: 0 });
        const withRep = await soldJob(t, { quote_number: 'Q-TEST-0882' });
        const r2 = await t.svc().QuoteReport.create({ quote_id: withRep.id, quote_number: withRep.quote_number, payment_1_verified: true });
        const m = await t.mark();
        const res = await t.callAs(SUBLOGIN, 'sendConsultantUploadedInvoice', { report_id: r.id, payment_num: 1, invoice_file_url: URL_ }, 'subcontractor');
        const d = await t.since(m);
        const blocked = await t.callAs(SUBLOGIN, 'sendConsultantUploadedInvoice', { report_id: r2.id, payment_num: 1, invoice_file_url: URL_ }, 'subcontractor');
        const after = await t.get('QuoteReport', r.id);
        // The kit's email list has no body; the outbox keeps the full Core.SendEmail payload.
        const office = d.outbox.filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail')
          .map((o) => ({ to: o.payload?.to, subject: o.payload?.subject || '', body: String(o.payload?.body || '') }))
          .filter((e) => !/^\[Copy\]/.test(e.subject));
        const linked = office.filter((e) => String(e.body || '').includes(URL_)).length;
        const problem = res.status === 200 && after.commission_billed_1 === true;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            'Billing week open. Job Q-TEST-0880 (PAT EXAMPLE) has no sales rep set and Payment 1 verified; job Q-TEST-0882 belongs to rep1.',
            `A subcontractor account (${SUBLOGIN}) submits an uploaded commission report for Q-TEST-0880 with a report link it chose (${URL_}).`,
            'For comparison it tries the same on rep1’s job Q-TEST-0882.',
          ],
          expected: 'Only the job’s own rep (and only a sales rep) can bill its commission; a job with no rep is refused; the report link must be a file the app stored; the reply does not list office addresses.',
          observed: `Job with no rep: HTTP ${res.status} "${res.json?.message || res.json?.error || ''}"; ${office.length} office email(s) to ${fakeOnly(office.flatMap((e) => [].concat(e.to)))}, ${linked} with the caller’s link; reply lists ${fakeOnly(res.json?.recipients || [])}; Payment 1 billed = ${after.commission_billed_1}, saved link = ${after.commission_invoice_url_1 || '(none)'}. rep1’s job: HTTP ${blocked.status} "${blocked.json?.error || ''}".`,
          code: {
            says: 'Any login passes. The ownership check runs only when the job has a rep email, so a job with no rep is open to every login. The link from the request goes into the email as-is, the payment is marked billed, and the reply returns the office recipients.',
            excerpts: [
              snip(t, UPLOAD, /if \(quote\.sales_rep_email && user\.email/, 1, 2, 'Ownership checked only when the job has a rep'),
              snip(t, UPLOAD, /<a href="\$\{invoice_file_url\}"/, 1, 0, 'Caller’s link in the finance email'),
              snip(t, UPLOAD, /recipients: emailRecipients/, 3, 0, 'Office recipients returned to the caller'),
            ],
          },
          where: `${UPLOAD}:${lineNo(t, UPLOAD, /if \(quote\.sales_rep_email && user\.email/)}`,
          related: 'Security review V-D-06; related F06 (same no-rep gap on the generated invoice), F18 (any link, by the job’s own rep), NEW-B4.',
          note: 'Who: anyone with a login to the app, whatever their role, including subcontractor accounts, on any job that has no rep set. The link is a harmless example.test placeholder.',
          evidence: { status: res.status, billed: after.commission_billed_1, office_emails: office.length, linked, rep_job_status: blocked.status },
        });
      },
    },
  ],
};
