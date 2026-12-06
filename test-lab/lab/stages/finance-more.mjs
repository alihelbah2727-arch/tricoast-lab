// Stage 8: Commission & Finance, part 2 (F13-F23): notifications, digests,
// reporting endpoints, consultant uploads, AFS add-ons, SharePoint export.
// Name and blurb come from finance.mjs (same stage key, merged by the kit).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FN = (n) => `base44/functions/${n}/entry.ts`;
const NOTIFY = FN('notifyConsultantPaymentVerified');
const DIGEST = FN('financeWeeklyDigest');
const REPORT = FN('getReportingOverview');
const STATS = FN('getQuoteStats');
const UPLOAD = FN('sendConsultantUploadedInvoice');
const WINDOW = 'base44/shared/consultantBillingWindow.ts';
const SP = FN('exportFinancialReportsToSharePoint');
const SUBINV = FN('getSubcontractorInvoicing');
const AFS = FN('createAfsAddon');
const AFS_UI = 'src/components/quote/AfsConfiguratorPanel.jsx';
const WEEKLY = FN('weeklyRepSummaryEmail');
const PAYABLES = FN('getSubcontractorPayables');
const TRADECOST = 'base44/shared/subcontractorTradeCost.ts';
const SCOPEDOC = 'src/lib/buildTradeScopeHtml.js';
const FIN = 'finance.lab@example.test';
const ADMIN = 'admin.lab@example.test';

// ---- Helpers (copied from finance.mjs, which does not export them) ----
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const DAY = 86400000;
const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const cents = (n) => Math.round(Number(n || 0) * 100);
const fakeOnly = (list = []) => {
  const mine = list.filter((e) => /@example\.(test|com)$/i.test(String(e)));
  const other = list.length - mine.length;
  return `${mine.join(', ') || '(none)'}${other ? ` plus ${other} other office address(es) already in the lab database` : ''}`;
};
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).toLowerCase());
function torontoMonday() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (k) => p.find((x) => x.type === k).value;
  const d = new Date(`${g('year')}-${g('month')}-${g('day')}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}
const torontoWeekday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', weekday: 'short' }).format(new Date());
async function openBillingWindow(t) {
  const next = new Date(new Date(`${torontoMonday()}T12:00:00Z`).getTime() + 7 * DAY).toISOString().slice(0, 10);
  await t.svc().AppSettings.create({ key: 'consultant_billing_anchor_monday', value: next });
  return next;
}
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

/** Emails sent through Core.SendEmail since mark m, with their bodies (the kit's list has no body). */
async function mails(t, m) {
  const d = await t.since(m);
  return d.outbox.filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail')
    .map((o) => ({ to: toList(o.payload?.to), subject: o.payload?.subject || '', body: String(o.payload?.body || '') }));
}

/** A fake quote. */
let seqNo = 0;
function quote(t, extra = {}) {
  seqNo += 1;
  const subtotal = extra.subtotal ?? 10000;
  return t.svc().Quote.create({
    quote_number: `Q-FIN-${String(100 + seqNo)}`, customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_address: '1 EXAMPLE STREET',
    region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One', renovation_type: 'Bathroom',
    status: 'Sold', sold_date: day(-5), quote_date: day(-10), subtotal, tax_amount: Math.round(subtotal * 13) / 100, total: Math.round(subtotal * 113) / 100, tax_rate: 13, ...extra,
  });
}
/** Sold job plus its payment record (40/40/20). */
async function job(t, extra = {}, reportExtra = {}) {
  const q = await quote(t, { subtotal: 20000, ...extra });
  const r = await t.svc().QuoteReport.create({
    quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, sales_rep_email: q.sales_rep_email,
    payment_1_amount: Math.round(q.total * 40) / 100, payment_2_amount: Math.round(q.total * 40) / 100, payment_3_amount: Math.round(q.total * 20) / 100, ...reportExtra,
  });
  return { q, r };
}

/** Reporting test data: 3 sold jobs in the last 30 days (one with a sold add-on), plus noise. */
async function reportingData(t) {
  const j1 = await quote(t, { subtotal: 20000, sold_date: day(-5), customer_name: 'PAT EXAMPLE' });
  const addon = await quote(t, { subtotal: 3000, sold_date: day(-2), renovation_type: 'AFS Add-on', parent_quote_id: j1.id, customer_name: 'PAT EXAMPLE' });
  const j2 = await quote(t, { subtotal: 15000, sold_date: day(-12), status: 'Sold Paid in Full', sales_rep_email: 'rep2@example.com', sales_rep_name: 'Test Rep Two', customer_name: 'SAM EXAMPLE' });
  const j3 = await quote(t, { subtotal: 10000, sold_date: day(-8), region: 'BC', store_number: '7002', sales_rep_email: 'rep.bc@example.com', sales_rep_name: 'Test Rep BC', customer_name: 'LEE EXAMPLE' });
  const old = await quote(t, { subtotal: 12000, sold_date: day(-45), customer_name: 'OLD EXAMPLE' });
  const canc = await quote(t, { subtotal: 8000, sold_date: day(-3), status: 'Cancelled', customer_name: 'CAN EXAMPLE' });
  const merged = await quote(t, { subtotal: 7000, sold_date: day(-3), status: 'Merged', customer_name: 'MERGE EXAMPLE' });
  return { j1, addon, j2, j3, old, canc, merged };
}
const REPORT_STEPS = [
  'Fake data, sold dates relative to today: rep1 Ontario job $20,000 (sold 5 days ago) with a sold $3,000 AFS add-on (2 days ago); rep2 Ontario job $15,000 "Sold Paid in Full" (12 days ago); rep.bc BC job $10,000 (8 days ago).',
  'Noise: an Ontario job $12,000 sold 45 days ago (outside the range), a Cancelled $8,000 quote and a Merged $7,000 quote (both 3 days ago). Amounts are before tax.',
];

export default {
  key: 'finance', order: 8,
  cases: [
    {
      id: 'F13', area: 'Consultant billing', title: 'When Payment 2 is verified, the consultant gets one notice for Payment 2 ($9,040) and nothing for an unrelated edit',
      plain: 'When finance ticks a payment as verified, an automation tells the job\'s consultant that payment is verified and they can bill. It looks at which field changed so it does not repeat earlier payments.',
      why: 'Consultants bill from this notice; a missing or repeated notice means late or duplicate billing.',
      see: 'rep1\'s bell and inbox: "Payment 2 Verified - Quote ..." once; no notice after a plain edit.',
      impact: 'Passing check. If it broke, consultants would miss the "you can now bill" notice (late billing) or get repeats for older payments (duplicate billing).',
      reproduce: [
        'A sold job of rep1 with Payment 1 already verified.',
        'Log in as finance; Payment Summary: tick Payment 2 verified and save.',
        'Log in as rep1: one bell notice and one email "Payment 2 Verified - Quote ..." showing $9,040.00.',
        'As finance edit only the notes of the payment record: rep1 gets nothing new.',
      ],
      register: [],
      async run(t) {
        const { q, r } = await job(t, {}, { payment_1_verified: true, payment_1_date: day(-20) });
        const before = await t.get('QuoteReport', r.id);
        await t.setFields('QuoteReport', r.id, { payment_2_verified: true, payment_2_date: day(0) });
        const now = await t.get('QuoteReport', r.id);
        const wf = t.workflow('Notify Consultant on Payment Verified');
        const m1 = await t.mark();
        const f1 = await t.fire('Notify Consultant on Payment Verified', { entity_id: r.id, data: now, old_data: before, changed_fields: ['payment_2_verified', 'payment_2_date'] });
        const e1 = await mails(t, m1);
        const n1 = (await t.since(m1)).created.Notification || [];
        const m2 = await t.mark();
        const f2 = await t.fire('Notify Consultant on Payment Verified', { entity_id: r.id, data: now, old_data: now, changed_fields: ['notes'] });
        const e2 = await mails(t, m2);
        const ok = e1.length === 1 && e1[0].to.includes('rep1@example.com') && /Payment 2 Verified/.test(e1[0].subject) && /\$9,040\.00/.test(e1[0].body)
          && n1.length === 1 && n1[0].user_email === 'rep1@example.com' && e2.length === 0;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `A fake $22,600 job (with tax) of rep1@example.com; Payment 1 verified 20 days ago.`,
            'Finance verifies Payment 2 ($9,040). The automation "Notify Consultant on Payment Verified" is fired with changed fields payment_2_verified, payment_2_date (its condition, a payment_N_verified field changed to true, applies).',
            'Then the automation is fired again for an edit of the notes only (its condition would not apply on Base44; the test checks the function also ignores it).',
          ],
          expected: 'One email and one bell notice to rep1@example.com for Payment 2 ($9,040.00); nothing for Payment 1 again; nothing after the notes edit.',
          observed: `First run: "${JSON.stringify(f1.runs[0]?.json)}"; ${e1.length} email(s) to ${fakeOnly(e1.flatMap((x) => x.to))} "${e1.map((x) => x.subject).join(' | ')}", amount in the email ${(e1[0]?.body.match(/\$[\d,]+\.\d\d/) || ['(none)'])[0]}; ${n1.length} bell notice(s). Second run: "${f2.runs[0]?.json?.message}", ${e2.length} email(s).`,
          code: {
            says: 'The function re-reads the payment record and only notifies payments whose "verified" field is in the list of changed fields and is now true, so earlier payments and unrelated edits send nothing.',
            excerpts: [snip(t, NOTIFY, /const changedFields = event\?\.changed_fields/, 0, 11, 'Only the payments that just changed')],
          },
          table: { title: 'What rep1 received', columns: [['run', 'Run'], ['emails', 'Emails'], ['subject', 'Subject'], ['notices', 'Bell notices']], rows: [{ run: 'Payment 2 verified', emails: e1.length, subject: e1.map((x) => x.subject).join(' | '), notices: n1.length }, { run: 'Notes edited', emails: e2.length, subject: '', notices: ((await t.since(m2)).created.Notification || []).length }], highlight: ['emails'] },
          where: `${NOTIFY}:${lineNo(t, NOTIFY, /const changedFields = /)}; ${wf.file}`,
          related: 'No issue.',
          note: 'Whether Base44 passes changed_fields in this shape is a live detail; the workflow file maps it explicitly.',
        });
      },
    },
    {
      id: 'F14', area: 'Finance digest and reports', title: 'The finance weekly digest lists a job sold 3 days ago as "Overdue (>60 days)"',
      plain: 'Every Monday finance gets a digest with the sold pipeline, unsigned contracts and "overdue jobs (more than 60 days, no recent activity)". Overdue is counted from the date the quote was written, not from the sale or any later activity, so a quote written three months ago and sold this week is called overdue. The pipeline adds up prices including tax, while Reporting uses prices before tax.',
      why: 'Finance chases the wrong jobs, and the digest\'s pipeline ($33,900) does not match Reporting ($30,000) for the same jobs.',
      see: 'The Monday "Finance Weekly Digest" email: Overdue Jobs 1, Active Sold Pipeline $33,900.',
      impact: 'Finance chases jobs sold this week as "overdue", and the Monday digest’s pipeline ($33,900 with tax) disagrees with Reporting ($30,000 before tax), so finance cannot trust either number.',
      reproduce: [
        'A sold job whose quote was written 90 days ago and sold 3 days ago; another sold 10 days ago.',
        '(developer) Run the "Finance Weekly Digest" automation (financeWeeklyDigest with no login, as the Monday schedule does).',
        'Open the finance digest email: Overdue Jobs 1, Active Sold Pipeline $33,900.',
        'Compare with Reporting, Overview for the same jobs: $30,000.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await t.user(FIN, 'finance');
        await quote(t, { subtotal: 20000, quote_date: day(-90), sold_date: day(-3), customer_name: 'PAT EXAMPLE' });
        await quote(t, { subtotal: 10000, quote_date: day(-20), sold_date: day(-10), customer_name: 'SAM EXAMPLE', signed_contract_url: 'https://files.example.test/signed.pdf', customer_signature: 'signed' });
        await quote(t, { subtotal: 5000, is_active: false, customer_name: 'ARCHIVED EXAMPLE' });
        await quote(t, { subtotal: 30000, status: 'Sold Paid in Full', customer_name: 'PAID EXAMPLE' });
        await quote(t, { subtotal: 8000, status: 'Cancelled', customer_name: 'CAN EXAMPLE' });
        const m = await t.mark();
        const f = await t.fire('Finance Weekly Digest', {});
        const e = await mails(t, m);
        const byRep = await t.callAs('rep1@example.com', 'financeWeeklyDigest', {}, 'user');
        const mine = e.find((x) => x.to.includes(FIN));
        const tiles = mine ? [...mine.body.matchAll(/font-size:22px[^>]*>([^<]+)<\/div>/g)].map((x) => x[1].trim()) : [];
        const [pipeline, unsigned, overdue] = tiles;
        const bad = overdue === '1';
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            `Finance user ${FIN}. Sold jobs: PAT EXAMPLE $20,000 before tax ($22,600 with tax), quote written 90 days ago, sold 3 days ago, not signed; SAM EXAMPLE $10,000 ($11,300), written 20 days ago, signed.`,
            'Noise: an archived Sold job ($5,000), a "Sold Paid in Full" job ($30,000), a Cancelled quote ($8,000).',
            'The scheduled automation "Finance Weekly Digest" is run (no signed-in user, as the Monday schedule does). Then rep1 tries to run the digest.',
          ],
          expected: 'Overdue Jobs 0 (both jobs were sold within the last 10 days); pipeline $30,000 for 2 jobs (the pre-tax basis Reporting uses); unsigned 1; a rep is refused.',
          observed: `Digest sent to ${fakeOnly(e.flatMap((x) => x.to))}. Tiles: Active Sold Pipeline ${pipeline}, Unsigned ${unsigned}, Overdue ${overdue}. Reply ${JSON.stringify(f.runs[0]?.json)}. rep1: HTTP ${byRep.status} "${byRep.json?.error || ''}".`,
          code: {
            says: '"Overdue" is any active Sold job whose quote_date is more than 60 days ago; sale date and activity are not looked at. The pipeline sums total (with tax).',
            excerpts: [snip(t, DIGEST, /const overdueQuotes = activeQuotes\.filter/, 0, 6, 'Overdue from quote date; pipeline with tax')],
          },
          table: { title: 'Digest tiles', columns: [['tile', 'Tile'], ['got', 'In the email'], ['want', 'Expected']], rows: [{ tile: 'Active Sold Pipeline', got: pipeline, want: '$30,000 (pre-tax) / 2 jobs' }, { tile: 'Unsigned Contracts', got: unsigned, want: '1' }, { tile: 'Overdue Jobs (>60 days)', got: overdue, want: '0' }], highlight: ['got'] },
          where: `${DIGEST}:${lineNo(t, DIGEST, /const overdueQuotes = /)}`,
          related: 'New. Pre-tax vs with-tax: NEW-TST-6, M26.',
        });
      },
    },
    {
      id: 'F15', area: 'Finance digest and reports', title: 'Reporting totals are right for finance ($48,000, 3 jobs), but a BC sales manager is shown the Ontario add-on as a BC sale',
      plain: 'The Reporting overview folds a sold add-on into its parent job and ignores cancelled, merged and out-of-range jobs; for finance the numbers are right. For a manager limited to BC, Ontario jobs are filtered out but the add-on list is not, so the Ontario add-on (its parent now "missing") is counted as a BC sale of its own.',
      why: 'A regional manager\'s sales and revenue include another region\'s money, and the add-on\'s customer appears in their list.',
      see: 'Reporting, Overview, as a BC sales manager: 2 sold jobs, $13,000, including PAT EXAMPLE (Ontario).',
      impact: 'A regional manager’s sales and revenue include another region’s add-on money and that customer’s name, so regional results (and anything paid on them) are wrong.',
      reproduce: [
        'An Ontario $20,000 job with a sold $3,000 AFS add-on, and a BC $10,000 job, all sold this month.',
        'Log in as a sales manager whose managed region is BC only.',
        'Open Reporting, Overview for the last 30 days: 2 sold jobs, $13,000, including PAT EXAMPLE (Ontario).',
        'Log in as finance: the same screen shows 3 jobs, $48,000 (correct).',
      ],
      register: ['NEW-ADM-4'],
      async run(t) {
        const d = await reportingData(t);
        await t.user(FIN, 'finance');
        await t.user('manager.bc@example.test', 'sales_manager', { managed_regions: ['BC'] });
        const range = { date_from: day(-30), date_to: day(0) };
        const fin = await t.callAs(FIN, 'getReportingOverview', range, 'finance');
        const mgr = await t.callAs('manager.bc@example.test', 'getReportingOverview', range, 'sales_manager');
        const fs_ = fin.json?.sales || {}, ms = mgr.json?.sales || {};
        const finOk = fs_.sold_count === 3 && cents(fs_.sold_revenue) === 4800000 && cents(fs_.avg_ticket) === 1600000;
        const mgrRows = (mgr.json?.drill?.sold_jobs || []);
        const mgrOk = ms.sold_count === 1 && cents(ms.sold_revenue) === 1000000;
        return t.result({
          result: finOk && mgrOk ? t.NO : t.YES,
          steps: [...REPORT_STEPS, `Finance and a sales manager limited to BC (manager.bc@example.test) open Reporting for ${range.date_from} to ${range.date_to}.`],
          expected: 'Finance: 3 sold jobs, $48,000, average $16,000 (add-on folded into its parent; cancelled, merged and old jobs left out). BC manager: 1 job, $10,000.',
          observed: `Finance: ${fs_.sold_count} jobs, ${usd(fs_.sold_revenue)}, average ${usd(fs_.avg_ticket)}. BC manager: ${ms.sold_count} jobs, ${usd(ms.sold_revenue)}: ${mgrRows.map((r) => `${r.customer_name} (${r.region}) ${usd(r.amount)}`).join('; ')}.`,
          code: {
            says: 'The sold jobs are read with the region filter, but the add-ons are read without it. An add-on whose parent is not in the filtered list is kept "as its own row" so its money is not lost, which here puts the Ontario add-on into the BC report.',
            excerpts: [snip(t, REPORT, /const \[allSold, afsChildren\] = await Promise\.all/, 0, 9, 'Add-ons read without the region filter'), snip(t, REPORT, /const orphanAddOns = /, 3, 1, 'Unmatched add-ons counted as jobs')],
          },
          table: { title: 'Reporting overview, last 30 days', columns: [['who', 'Viewer'], ['count', 'Sold jobs'], ['revenue', 'Revenue'], ['want', 'Expected']], rows: [{ who: 'Finance', count: fs_.sold_count, revenue: usd(fs_.sold_revenue), want: '3 / $48,000.00' }, { who: 'BC sales manager', count: ms.sold_count, revenue: usd(ms.sold_revenue), want: '1 / $10,000.00' }], highlight: ['count', 'revenue'] },
          where: `${REPORT}:${lineNo(t, REPORT, /const orphanAddOns = /)}`,
          related: 'NEW-ADM-4.',
        });
      },
    },
    {
      id: 'F16', area: 'Who can see finance numbers', title: 'A sales rep can read company-wide revenue ($48,000) and other reps\' customers from Reporting',
      plain: 'The Reporting overview is limited only for sales managers. Every other login, including a sales rep, gets the whole company: all regions, all reps, revenue and customer names. The Dashboard narrows it to the rep\'s own jobs only by asking for it from the browser.',
      why: 'Reps see each other\'s sales and customers and the company\'s revenue, which the Quote access rules do not allow.',
      see: 'Signed in as a rep, Reporting, Overview: SAM EXAMPLE (rep2) and LEE EXAMPLE (BC) in the sold list.',
      impact: 'Any rep (and any other login) can read company-wide revenue, other reps’ sales and customers’ names. This breaks pay confidentiality and customer privacy.',
      reproduce: [
        'Sold jobs for several reps and regions this month.',
        'Log in as rep1.',
        '(developer) From the browser call getReportingOverview with only date_from and date_to (the Dashboard normally adds the rep’s email; a changed request leaves it out).',
        'The reply lists rep2’s and the BC rep’s customers and a total of $48,000.',
      ],
      register: ['NEW-ADM-3'],
      async run(t) {
        const d = await reportingData(t);
        const range = { date_from: day(-30), date_to: day(0) };
        const res = await t.callAs('rep1@example.com', 'getReportingOverview', range, 'user');
        const rows = res.json?.drill?.sold_jobs || [];
        const others = rows.filter((r) => r.sales_rep_name !== 'Test Rep One');
        const ruleR2 = await allows(t, 'rep1@example.com', 'user', 'Quote', 'read', d.j2);
        return t.result({
          result: res.status === 200 && others.length > 0 ? t.YES : t.NO,
          steps: [...REPORT_STEPS, 'rep1@example.com (sales rep) calls the Reporting overview for the last 30 days without naming a rep (the Dashboard adds the rep\'s email itself; a changed request leaves it out).'],
          expected: 'Refused, or only rep1\'s own job ($20,000 plus the $3,000 add-on).',
          observed: `HTTP ${res.status}; ${res.json?.sales?.sold_count} jobs, ${usd(res.json?.sales?.sold_revenue)}; scope restricted = ${res.json?.scope?.restricted}. Other reps' jobs in the list: ${others.map((r) => `${r.customer_name} (${r.sales_rep_name}, ${r.region}) ${usd(r.amount)}`).join('; ') || 'none'}. The Quote read rule lets rep1 read rep2's job: ${ruleR2}.`,
          code: {
            says: 'Only the sales_manager role is restricted; any other role, including a rep, is unrestricted. The rep filter is whatever the request sends.',
            excerpts: [snip(t, 'base44/shared/reportingScope.ts', /export function resolveReportingScope/, 0, 8, 'Only sales managers are limited'), snip(t, REPORT, /const repFilter = pick\(body\.sales_rep_email\)/, 0, 0, 'Rep filter comes from the request')],
          },
          table: { title: 'Sold jobs rep1 received', columns: [['customer_name', 'Customer'], ['sales_rep_name', 'Rep'], ['region', 'Region'], ['amount', 'Amount']], rows: rows.map((r) => ({ ...t.pick(r, ['customer_name', 'sales_rep_name', 'region']), amount: usd(r.amount) })), highlight: ['sales_rep_name'] },
          where: `base44/shared/reportingScope.ts:${lineNo(t, 'base44/shared/reportingScope.ts', /export function resolveReportingScope/)}`,
          related: 'NEW-ADM-3.',
        });
      },
    },
    {
      id: 'F17', area: 'Who can see finance numbers', title: 'Quote statistics count a deleted job and an add-on as sold jobs (4 instead of 2), and anyone with a login can read them',
      plain: 'A quote-statistics endpoint (used by the assistant, no screen calls it) counts quotes by status across the whole company. It counts a deleted job and an AFS add-on as sold jobs, unlike every dashboard, and it answers anyone with a login to the app, whatever their role — including a subcontractor or installer account.',
      why: 'Numbers quoted by the assistant disagree with the dashboards, and a rep can learn company-wide sales counts.',
      see: 'Ask the assistant how many jobs are sold: it says 4 where the dashboard says 2.',
      impact: 'The assistant quotes sold-job counts (4) that disagree with the dashboards (2), so staff get wrong answers, and anyone with a login, whatever their role, can learn company-wide sales counts.',
      reproduce: [
        'Quotes: a sold job with a sold add-on, a "Sold Paid in Full" job, a deleted sold job, and Cancelled, Merged and Pending ones.',
        'Log in as rep1 and ask the assistant how many jobs are sold, or (developer) call getQuoteStats with an empty payload.',
        'The answer is sold_total 4; the Sales dashboard shows 2.',
      ],
      register: ['NEW-AIX-7'],
      async run(t) {
        const j1 = await quote(t, { subtotal: 20000 });
        await quote(t, { subtotal: 3000, renovation_type: 'AFS Add-on', parent_quote_id: j1.id });
        await quote(t, { subtotal: 15000, status: 'Sold Paid in Full', sales_rep_email: 'rep2@example.com' });
        await quote(t, { subtotal: 9000, is_deleted: true, sales_rep_email: 'rep.bc@example.com', region: 'BC' });
        await quote(t, { status: 'Cancelled' });
        await quote(t, { status: 'Merged' });
        await quote(t, { status: 'Pending', sold_date: null });
        const res = await t.callAs('rep1@example.com', 'getQuoteStats', {}, 'user');
        const anon = await t.call('getQuoteStats', {});
        const s = res.json || {};
        return t.result({
          result: res.status === 200 && s.sold_total !== 2 ? t.YES : t.NO,
          steps: [
            'Fake quotes: rep1 Sold job with a sold AFS add-on; rep2 "Sold Paid in Full" job; a BC Sold job marked deleted; one Cancelled, one Merged, one Pending.',
            'rep1@example.com (sales rep) calls getQuoteStats; then a call with no login.',
          ],
          expected: '2 sold jobs (add-on folded into its parent, deleted job left out), as the dashboards count; a rep refused or limited to own quotes.',
          observed: `rep1: HTTP ${res.status}; sold_total ${s.sold_total}, sold_paid_in_full ${s.sold_paid_in_full}, total ${s.total}, total_active ${s.total_active}, by status ${JSON.stringify(s.by_status)}. No login: HTTP ${anon.status}.`,
          code: {
            says: 'Counts every quote not archived; "sold" is any Sold / Sold Paid in Full quote. It does not drop deleted quotes or fold add-ons, and it only checks that someone is signed in.',
            excerpts: [snip(t, STATS, /const user = await base44\.auth\.me\(\)/, 0, 12, 'Any login; raw status counts')],
          },
          table: { title: 'Counts returned to a rep', columns: [['k', 'Figure'], ['v', 'Returned'], ['want', 'Dashboard rule']], rows: [{ k: 'Sold jobs', v: s.sold_total, want: 2 }, { k: 'Total quotes', v: s.total, want: '6 (not deleted)' }], highlight: ['v'] },
          where: `${STATS}:${lineNo(t, STATS, /const sold = allQuotes\.filter/)}`,
          related: 'NEW-AIX-7; S10.',
        });
      },
    },
    {
      id: 'F18', area: 'Consultant billing', title: 'A consultant\'s uploaded commission report accepts any link, even a .exe on another site, and bills $0.00',
      plain: 'Consultants can upload their own commission report. The screen uploads the file and sends its link; the server accepts any text as the link, without checking it is a file the app stored, and emails it to every finance and admin user. Another rep is correctly refused. As with the generated report (F04) the amount is the payout already recorded, $0.00.',
      why: 'A link to any outside site or file type is put in front of finance as "the consultant\'s report"; the job is then marked billed with $0.00.',
      see: 'Finance inbox: "Commission Report (Uploaded)" with an "Open report" link to files.elsewhere.example.test/report.exe.',
      impact: 'Finance is handed a link to any outside site or file type (here a .exe) as "the consultant’s report", a phishing and malware risk, and the payment is marked billed at $0.00 so it cannot be billed correctly.',
      reproduce: [
        'Billing open (off week). A rep1 job with Payment 1 verified.',
        '(developer) As rep1 call sendConsultantUploadedInvoice with the payment record id, payment 1 and invoice_file_url https://files.elsewhere.example.test/report.exe (the screen normally sends its own upload link).',
        'Finance inbox: "Commission Report (Uploaded)" with an "Open report" link to the .exe, amount $0.00.',
        'Commission Tracker: P1 shows Billed.',
      ],
      register: ['M15'],
      severity: 'Medium',
      async run(t) {
        await openBillingWindow(t);
        await t.user(FIN, 'finance');
        const { r } = await job(t, {}, { payment_1_verified: true, payment_1_date: day(-2) });
        const url = 'https://files.elsewhere.example.test/report.exe';
        const other = await t.callAs('rep2@example.com', 'sendConsultantUploadedInvoice', { report_id: r.id, payment_num: 1, invoice_file_url: url }, 'user');
        const nofile = await t.callAs('rep1@example.com', 'sendConsultantUploadedInvoice', { report_id: r.id, payment_num: 1 }, 'user');
        const m = await t.mark();
        const res = await t.callAs('rep1@example.com', 'sendConsultantUploadedInvoice', { report_id: r.id, payment_num: 1, invoice_file_url: url }, 'user');
        const e = await mails(t, m);
        const after = await t.get('QuoteReport', r.id);
        const linked = e.filter((x) => x.body.includes(url)).length;
        return t.result({
          result: res.status === 200 && after.commission_invoice_url_1 === url ? t.YES : t.NO,
          steps: [
            'Billing window opened for the test (off week). A fake $22,600 job of rep1@example.com; deposit ($9,040) verified; no payout recorded yet.',
            `rep2 tries to submit an uploaded report for rep1's job; rep1 submits with no file; rep1 submits with the link ${url}.`,
          ],
          expected: 'rep2 refused; no file refused; a link that is not a file stored by the app (or not a PDF/image) refused; amount = commission earned.',
          observed: `rep2: HTTP ${other.status} "${other.json?.error}". No file: HTTP ${nofile.status} "${nofile.json?.error}". With the .exe link: HTTP ${res.status}, amount ${usd(res.json?.commission_amount)}, sent to ${fakeOnly(res.json?.recipients)} plus a copy to rep1 (${e.length} emails, ${linked} contain the link). Payment record: billed_1 = ${after.commission_billed_1}, invoice link saved = ${after.commission_invoice_url_1}.`,
          code: {
            says: 'The only check on the file is "a non-empty text". It is placed as-is in the email link and saved on the payment record. The amount is commission_paid_1.',
            excerpts: [snip(t, UPLOAD, /if \(!invoice_file_url \|\| typeof invoice_file_url/, 0, 2, 'Only file check'), snip(t, UPLOAD, /<strong>Report file:<\/strong>/, 0, 1, 'Link goes into the office email'), snip(t, UPLOAD, /const commissionAmount = report\[/, 0, 0, 'Amount = payout recorded')],
          },
          table: { title: 'Payment 1 after the upload', columns: [['billed', 'Marked billed'], ['url', 'Saved report link'], ['amt', 'Amount billed']], rows: [{ billed: String(after.commission_billed_1), url: after.commission_invoice_url_1, amt: usd(res.json?.commission_amount) }], highlight: ['url', 'amt'] },
          where: `${UPLOAD}:${lineNo(t, UPLOAD, /if \(!invoice_file_url/)}`,
          related: 'New (link check). Amount: M15 (see F04).',
          note: 'The screen uploads the file with UploadPublicFile, so the stored report (with the consultant\'s GST number) is at a public address; that is a live Base44 detail.',
        });
      },
    },
    {
      id: 'F19', area: 'Consultant billing', title: 'The billing window follows the pay-week setting: closed after Monday of a pay week, open in an off week',
      plain: 'Consultants may bill only in the week before a pay week, or on the Monday of the pay week. The pay-week rhythm comes from a setting. The check is done in Toronto time.',
      why: 'If the window is wrong, consultants are blocked from billing or bill too late for the pay run.',
      see: 'Commission Tracker: the "billing closed" banner and its reopening date.',
      impact: 'Passing check. If it broke, consultants would be blocked from billing in the right week, or could bill too late for the pay run.',
      reproduce: [
        'As admin set the pay-week setting (consultant_billing_anchor_monday) to this week’s Monday.',
        'Log in as rep1 and open Commission Tracker: unless today is Monday, a "billing closed" banner names next Monday as the reopening date, and billing is refused.',
        'Set the setting to next Monday: billing is open.',
      ],
      register: [],
      async run(t) {
        const thisMon = torontoMonday();
        const wd = torontoWeekday();
        const nextMon = new Date(new Date(`${thisMon}T12:00:00Z`).getTime() + 7 * DAY).toISOString().slice(0, 10);
        const s = await t.svc().AppSettings.create({ key: 'consultant_billing_anchor_monday', value: thisMon });
        const pay = await t.callAs('rep1@example.com', 'getConsultantBillingWindow', {}, 'user');
        const { r } = await job(t, {}, { payment_1_verified: true, payment_1_date: day(-2) });
        const tryPay = await t.callAs('rep1@example.com', 'sendConsultantUploadedInvoice', { report_id: r.id, payment_num: 1, invoice_file_url: 'https://files.example.test/r.pdf' }, 'user');
        await t.svc().AppSettings.update(s.id, { value: nextMon });
        const off = await t.callAs('rep1@example.com', 'getConsultantBillingWindow', {}, 'user');
        const anon = await t.call('getConsultantBillingWindow', {});
        const payAllowed = wd === 'Mon';
        const ok = pay.json?.allowed === payAllowed && pay.json?.is_pay_week === true && (payAllowed || (tryPay.status === 403 && tryPay.json?.billing_closed === true && pay.json?.next_allowed_date === nextMon))
          && off.json?.allowed === true && off.json?.is_pay_week === false && anon.status >= 400;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Today in Toronto is ${wd}; this week's Monday is ${thisMon}.`,
            `Pay-week setting = ${thisMon} (this is a pay week). rep1 asks for the billing window and tries to submit an uploaded report.`,
            `Pay-week setting = ${nextMon} (this is an off week). rep1 asks again. Then a call with no login.`,
          ],
          expected: `Pay week: ${payAllowed ? 'open (it is Monday)' : `closed, reopening ${nextMon}, and the upload refused`}. Off week: open. No login: refused.`,
          observed: `Pay week: allowed ${pay.json?.allowed}, pay week ${pay.json?.is_pay_week}, reopens ${pay.json?.next_allowed_date}; upload HTTP ${tryPay.status} ${tryPay.json?.billing_closed ? '(billing closed)' : ''}. Off week: allowed ${off.json?.allowed}, pay week ${off.json?.is_pay_week}. No login: HTTP ${anon.status} (refused; locally the missing login surfaces as an error 500 rather than 401).`,
          code: {
            says: 'Counts whole weeks from the setting\'s Monday to this Toronto Monday; even = pay week. In a pay week only Monday is open.',
            excerpts: [snip(t, WINDOW, /const weeksDiff = /, 0, 4, 'Pay-week parity and Monday rule')],
          },
          where: `${WINDOW}:${lineNo(t, WINDOW, /const weeksDiff = /)}`,
          related: 'No issue.',
          note: 'If the setting is missing the code falls back to a fixed Monday (2026-09-07); whether that matches the real pay calendar is for the owner.',
        });
      },
    },
    {
      id: 'F20', area: 'Finance digest and reports', title: 'Only an admin can start the SharePoint finance export; locally it stops at the first call to Microsoft',
      plain: 'The finance export copies every sold job\'s money (totals, payments, commission, trade costs) to a SharePoint list. Finance and reps are refused; an admin call reaches Microsoft, which is blocked in the lab, so the run stops before any job data is sent.',
      why: 'Access is correctly admin-only. Whether finance should also be able to run it is the owner\'s call. The export itself can only be checked on the live system.',
      see: 'Settings, SharePoint export panel: finance gets "Forbidden".',
      impact: 'Access is correctly admin-only. If it broke, non-admins could push every job’s money figures to SharePoint. The export itself (and how it matches Microsoft’s answers to jobs) can only be checked on live.',
      reproduce: [
        'Log in as finance, open the SharePoint finance export panel in Settings and start the export: "Forbidden".',
        'Do the same as a rep: "Forbidden".',
        'On live only: as admin run it and check each SharePoint row carries the right job’s figures.',
      ],
      register: [],
      async run(t) {
        await job(t);
        await t.user(FIN, 'finance');
        const fin = await t.callAs(FIN, 'exportFinancialReportsToSharePoint', {}, 'finance');
        const rep = await t.callAs('rep1@example.com', 'exportFinancialReportsToSharePoint', {}, 'user');
        const m = await t.mark();
        const adm = await t.callAs(ADMIN, 'exportFinancialReportsToSharePoint', {}, 'admin');
        const d = await t.since(m);
        const graph = d.outbox.filter((o) => /graph\.microsoft\.com/i.test(o.name || '') || /graph\.microsoft\.com/i.test(String(o.payload?.url || '')));
                return t.result({
          result: fin.status === 403 && rep.status === 403 ? t.LIVE : t.YES,
          steps: [
            'A fake sold job exists. Finance, then rep1, then an admin start the SharePoint finance export.',
            'All calls to Microsoft are blocked in the lab.',
          ],
          expected: 'Finance and rep refused; admin runs the export (live only).',
          observed: `Finance: HTTP ${fin.status} "${fin.json?.error}". rep1: HTTP ${rep.status} "${rep.json?.error}". Admin: HTTP ${adm.status} "${adm.json?.error || JSON.stringify(adm.json)}"; Microsoft calls ${graph.length} (${graph.map((o) => o.name).join('; ')}); no job data sent.`,
          code: {
            says: 'Admin-only check first; then it asks Microsoft for the tenant name. In the lab that call is blocked and its reply is not JSON, so the run fails there with an error 500 (a lab effect). Note for the live check: results of each batch of 20 are matched to jobs by position.',
            excerpts: [snip(t, SP, /if \(user\.role !== 'admin'\)/, 0, 8, 'Admin only; tenant lookup'), snip(t, SP, /const responses = await batchGraphRequests/, 0, 9, 'Batch results matched by position')],
          },
          where: `${SP}:${lineNo(t, SP, /if \(user\.role !== 'admin'\)/)}`,
          related: 'NEW-ADM-5 (the quote export); S18.',
        });
      },
    },
    {
      id: 'F21', area: 'Who can see finance numbers', title: 'A sales rep opening Subcontractor Invoicing gets the plumber\'s payout ledger ($1,200 paid)',
      plain: 'Subcontractor Invoicing shows a subcontractor their own jobs, invoices and payouts. To find "their" company the code compares the login\'s email with a list that always includes the login\'s own email, so every login matches the first subcontractor alphabetically.',
      why: 'Any rep or other login sees what the company pays a subcontractor, job by job; the payout access rule allows only office roles.',
      see: 'Signed in as a rep, open /subcontractor-invoicing: EXAMPLE PLUMBING LTD with its $1,200 payout.',
      impact: 'Any rep or other login sees what the company pays a subcontractor, job by job, with that sub’s customers. Payout confidentiality is broken for the first subcontractor alphabetically.',
      reproduce: [
        'A subcontractor EXAMPLE PLUMBING LTD with a $1,200 payout recorded on a job.',
        'Log in as rep2, who has no link to the plumber.',
        'Open Subcontractor Invoicing.',
        'It shows EXAMPLE PLUMBING LTD’s job and the $1,200 payout instead of an empty page.',
      ],
      register: ['NEW-B2'],
      async run(t) {
        const sub = await t.svc().Subcontractor.create({ name: 'EXAMPLE PLUMBING LTD', trade: 'Plumbing', email: 'plumbing@example.test', is_active: true });
        const { q } = await job(t, { job_start_date: day(10), trade_contractors: { Plumbing: 'EXAMPLE PLUMBING LTD' } });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour', quantity: 1, unit_price: 20000, total_price: 20000, scope_labour_prices: { Plumbing: 1200 }, assigned_contractor_trade: 'Plumbing', assigned_contractor_name: 'EXAMPLE PLUMBING LTD' });
        const payout = await t.svc().SubcontractorPayout.create({ subcontractor_id: sub.id, subcontractor_name: sub.name, trade: 'Plumbing', quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, payout_amount: 1200, payout_date: day(-1) });
        const res = await t.callAs('rep2@example.com', 'getSubcontractorInvoicing', {}, 'user');
        const rule = await allows(t, 'rep2@example.com', 'user', 'SubcontractorPayout', 'read', payout);
        const got = res.json || {};
        const paid = (got.payouts || []).reduce((s, p) => s + (Number(p.amount ?? p.payout_amount) || 0), 0);
        return t.result({
          result: got.subcontractor?.name === 'EXAMPLE PLUMBING LTD' ? t.YES : t.NO,
          steps: [
            'Subcontractor EXAMPLE PLUMBING LTD (plumbing@example.test) on a fake job of rep1; $1,200 plumbing scope; finance recorded a $1,200 payout yesterday.',
            'rep2@example.com, a sales rep with nothing to do with the job or the plumber, calls getSubcontractorInvoicing (as the Subcontractor Invoicing page does).',
          ],
          expected: 'Empty result: rep2 is not a subcontractor.',
          observed: `HTTP ${res.status}; matched subcontractor "${got.subcontractor?.name}"; ${(got.jobs || []).length} job(s) (${(got.jobs || []).map((j) => j.customerName).join(', ')}); ${(got.payouts || []).length} payout(s) totalling ${usd(paid)}; totals paid ${usd(got.totals?.paid)}. The SubcontractorPayout read rule allows rep2: ${rule}.`,
          code: {
            says: 'emailsForSub starts its list with the caller\'s own email, so "is my email in this subcontractor\'s list" is always true and the first subcontractor (sorted by name) is returned. There is no role check.',
            excerpts: [snip(t, SUBINV, /const emailsForSub = /, 0, 6, 'Caller\'s email is put in every list'), snip(t, SUBINV, /const sub = subcontractors\.find/, 0, 2, 'So the first subcontractor always matches')],
          },
          table: { title: 'Payouts rep2 received', columns: [['subcontractor', 'Subcontractor'], ['customer', 'Customer'], ['amount', 'Amount']], rows: (got.payouts || []).map((p) => ({ subcontractor: got.subcontractor?.name, customer: p.customerName || p.customer_name || '', amount: usd(p.amount ?? p.payout_amount) })), highlight: ['amount'] },
          where: `${SUBINV}:${lineNo(t, SUBINV, /push\(userEmail\)/)}`,
          related: 'NEW-B2; NEW-B1.',
        });
      },
    },
    {
      id: 'F22', area: 'Add-ons', title: 'A $1,000 AFS add-on with a $500 "internal" contingency is saved at $1,695 to the customer; another rep is refused',
      plain: 'The rep who owns a sold job can add an AFS change order; other reps are refused. The add-on form has an internal contingency amount that the code comments say must never appear on the customer\'s add-on, but the code adds it to the add-on\'s subtotal, tax and total.',
      why: 'The customer is charged the internal contingency (plus tax) on the change order, and the consultant\'s commission is worked out on it.',
      see: 'The AFS add-on of PAT EXAMPLE: subtotal $1,500.00, total $1,695.00 for a $1,000 extra.',
      impact: 'The customer is charged the "internal" contingency plus tax on the change order ($565 extra here) and commission is worked out on it. That is overbilling and a likely customer dispute.',
      reproduce: [
        'Log in as rep1 on their sold $20,000 job.',
        'Create an AFS add-on with one added service "Extra shower niche" $1,000; switch on the internal contingency, $500; save.',
        'Open the add-on: subtotal $1,500.00, total $1,695.00 instead of $1,130.00.',
        'Log in as rep2 and try to create an add-on on the same job: refused.',
      ],
      register: ['M18'],
      async run(t) {
        const { q } = await job(t);
        const payload = { quoteId: q.id, taxRate: 13, mode: 'create', serviceAfsItems: [{ origin: 'added', line_item_name: 'Extra shower niche', quantity: 1, price_per_unit_sold: 1000, unit_price: 1000 }], contingencyEnabled: true, contingencyAmount: 500 };
        const other = await t.callAs('rep2@example.com', 'createAfsAddon', payload, 'user');
        const res = await t.callAs('rep1@example.com', 'createAfsAddon', payload, 'user');
        const a = res.json?.addonId ? await t.get('Quote', res.json.addonId) : {};
        const ok = cents(a.total) === 113000;
        return t.result({
          result: res.status === 200 && !ok ? t.YES : t.NO,
          steps: [
            'A fake sold $20,000 job of rep1@example.com (13% tax).',
            'rep2 tries to create an AFS add-on on it; then rep1 creates one: one added service "Extra shower niche" $1,000, internal contingency $500 switched on.',
          ],
          expected: 'rep2 refused. Add-on: subtotal $1,000.00, tax $130.00, total $1,130.00; the $500 kept only in the internal contingency fields.',
          observed: `rep2: HTTP ${other.status} "${other.json?.error}". rep1: HTTP ${res.status}; add-on ${a.quote_number} for ${a.sales_rep_email}, status ${a.status}, parent ${a.parent_quote_id === q.id ? 'the sold job' : a.parent_quote_id}: subtotal ${usd(a.subtotal)}, tax ${usd(a.tax_amount)}, total ${usd(a.total)}; contingency fields ${a.afs_contingency_enabled} / ${usd(a.afs_contingency_amount)}.`,
          code: {
            says: 'One comment says the contingency is "deliberately kept out of totalDiff / tax / total"; a few lines later it is added to totalDiff, so it reaches subtotal, tax and total.',
            excerpts: [snip(t, AFS, /Internal-only AFS contingency/, 0, 5, 'Says: kept out of the totals'), snip(t, AFS, /const totalDiff = itemsDiff/, 2, 2, 'Does: added to the totals')],
          },
          table: { title: 'AFS add-on saved', columns: [['subtotal', 'Subtotal'], ['tax_amount', 'Tax'], ['total', 'Total'], ['afs_contingency_amount', 'Internal contingency']], rows: [{ subtotal: usd(a.subtotal), tax_amount: usd(a.tax_amount), total: usd(a.total), afs_contingency_amount: usd(a.afs_contingency_amount) }], highlight: ['subtotal', 'total'] },
          where: `${AFS}:${lineNo(t, AFS, /const totalDiff = itemsDiff/)}`,
          related: 'M18; commission on add-ons: M21 (F03).',
        });
      },
    },
    {
      id: 'F23', area: 'Finance digest and reports', title: 'The weekly rep summary goes to the right rep with their own quotes, but never shows the quote waiting 12 days',
      plain: 'Every Monday each rep is emailed their pending quotes plus an "Action required: pending 7+ days" list of quotes sent a week or more ago. The 7+ day list is picked from the "Pending" quotes only and then requires the status "Sent", so it is always empty, and sent quotes are not listed at all.',
      why: 'The reminder meant to stop quotes going cold never fires; the rep is not told about a quote the customer has had for 12 days.',
      see: 'rep1\'s Monday email "Weekly Summary: 1 Pending Quotes" with no "Action Required" box.',
      impact: 'Reps never get the "pending 7+ days" reminder, so quotes the customer has had for over a week go cold without follow-up. That costs sales.',
      reproduce: [
        'rep1 has a Sent quote dated 12 days ago and a Pending quote 3 days old.',
        '(developer) Run the "Weekly Rep Summary Email" automation (weeklyRepSummaryEmail, no login, as the Monday schedule does).',
        'Open rep1’s email: the Pending quote is listed, there is no "Action Required" box, and the 12-day-old Sent quote is not mentioned.',
      ],
      register: ['NEW-SEND-10'],
      async run(t) {
        await quote(t, { status: 'Pending', sold_date: null, quote_date: day(-3), subtotal: 5000, customer_name: 'PAT EXAMPLE' });
        await quote(t, { status: 'Sent', sold_date: null, quote_date: day(-12), subtotal: 8000, customer_name: 'SENT EXAMPLE' });
        await quote(t, { status: 'Pending', sold_date: null, quote_date: day(-2), subtotal: 6000, customer_name: 'SAM EXAMPLE', sales_rep_email: 'rep2@example.com', sales_rep_name: 'Test Rep Two' });
        const m = await t.mark();
        const f = await t.fire('Weekly Rep Summary Email', {});
        const e = await mails(t, m);
        const r1 = e.find((x) => x.to.includes('rep1@example.com'));
        const r2 = e.find((x) => x.to.includes('rep2@example.com'));
        const ownOnly = r1 && r2 && /PAT EXAMPLE/.test(r1.body) && !/SAM EXAMPLE/.test(r1.body) && /SAM EXAMPLE/.test(r2.body) && !/PAT EXAMPLE/.test(r2.body);
        const alert = r1 ? /Action Required/.test(r1.body) && /SENT EXAMPLE/.test(r1.body) : false;
        const m2 = await t.mark();
        const anyUser = await t.callAs('rep.bc@example.com', 'weeklyRepSummaryEmail', {}, 'user');
        const again = await mails(t, m2);
        return t.result({
          result: !alert ? t.YES : t.NO,
          steps: [
            'rep1@example.com: a Pending quote PAT EXAMPLE ($5,000, 3 days old) and a Sent quote SENT EXAMPLE ($8,000, sent 12 days ago). rep2@example.com: a Pending quote SAM EXAMPLE ($6,000).',
            'The scheduled automation "Weekly Rep Summary Email" is run (no signed-in user, as the Monday schedule does). Then rep.bc calls the function directly.',
          ],
          expected: 'rep1: own quotes only, with an "Action Required" box naming SENT EXAMPLE (12 days). rep2: SAM EXAMPLE only.',
          observed: `${e.length} email(s) to ${fakeOnly(e.flatMap((x) => x.to))}. rep1: "${r1?.subject}", lists PAT EXAMPLE ${/PAT EXAMPLE/.test(r1?.body || '')}, SENT EXAMPLE ${/SENT EXAMPLE/.test(r1?.body || '')}, Action Required box ${alert}. rep2: "${r2?.subject}". Each rep sees only their own quotes: ${!!ownOnly}. rep.bc (a rep) can also start the run: HTTP ${anyUser.status} "${anyUser.json?.message || anyUser.json?.error}", sending ${again.length} more summaries to ${fakeOnly(again.flatMap((x) => x.to))}.`,
          code: {
            says: 'pendingQuotes keeps only status "Pending"; deadlineAlerts then keeps those whose status is "Sent", which none can be. There is also no check on who calls the function.',
            excerpts: [snip(t, WEEKLY, /const pendingQuotes = quotes\.filter/, 0, 8, 'Alerts filtered from Pending, require Sent')],
          },
          table: { title: 'Weekly summaries sent', columns: [['to', 'To'], ['subject', 'Subject'], ['alert', 'Action Required box']], rows: e.map((x) => ({ to: fakeOnly(x.to), subject: x.subject, alert: /Action Required/.test(x.body) ? 'yes' : 'no' })), highlight: ['alert'] },
          where: `${WEEKLY}:${lineNo(t, WEEKLY, /const deadlineAlerts = /)}`,
          related: 'NEW-SEND-10.',
          note: ownOnly ? 'Right rep, own numbers: works.' : 'Check the emails: a rep\'s summary did not match their own quotes.',
        });
      },
    },
    {
      id: 'F24', area: 'Subcontractor payables', title: 'Payables say the plumber is owed $1,400, but the plumber’s scope document shows $1,000: a $400 line hidden from the plumber is counted',
      plain: 'A scope line can be marked "hidden from subcontractor": the plumber’s scope document leaves it out. Subcontractor payables (and invoicing) still count it in what the plumber is owed.',
      why: 'Finance pays the plumber for work the plumber was never shown, or the plumber’s invoice ($1,000) never matches payables ($1,400) and every job needs a manual reconciliation.',
      see: 'Finance Hub, Subcontractor Payments: EXAMPLE PLUMBING LTD owed $1,400.00; the plumbing scope document for the same job totals $1,000.00.',
      impact: 'Finance overpays subcontractors by the value of hidden lines ($400 here), or the sub’s invoice never reconciles with payables.',
      reproduce: [
        'A sold job with a start date; plumbing assigned to EXAMPLE PLUMBING LTD.',
        'In Scheduling, scope editor: a plumbing line with installer price $1,000, and a second plumbing line $400 ticked "hidden from subcontractor".',
        'Open the plumbing scope document for the job: total $1,000.00 (the hidden line is not on it).',
        'Log in as finance, Finance Hub, Subcontractor Payments: EXAMPLE PLUMBING LTD owed $1,400.00.',
      ],
      register: ['M24'],
      async run(t) {
        await t.user(FIN, 'finance');
        await t.svc().Subcontractor.create({ name: 'EXAMPLE PLUMBING LTD', trade: 'Plumbing', email: 'plumbing@example.test', is_active: true });
        const { q } = await job(t, { job_start_date: day(10), trade_contractors: { Plumbing: 'EXAMPLE PLUMBING LTD' } });
        const base = { quote_id: q.id, quantity: 1, assigned_contractor_trade: 'Plumbing', assigned_contractor_name: 'EXAMPLE PLUMBING LTD' };
        const lines = [
          await t.svc().ServiceLineItem.create({ ...base, line_item_name: 'Rough-in plumbing', unit_price: 3000, total_price: 3000, scope_labour_prices: { Plumbing: 1000 } }),
          await t.svc().ServiceLineItem.create({ ...base, line_item_name: 'Internal plumbing allowance', unit_price: 600, total_price: 600, scope_labour_prices: { Plumbing: 400 }, is_hidden_from_subcontractor: true }),
        ];
        const res = await t.callAs(FIN, 'getSubcontractorPayables', {}, 'finance');
        const row = (res.json?.rows || []).find((x) => x.name === 'EXAMPLE PLUMBING LTD');
        const jobRow = row?.jobs?.[0];
        // The scope document's own filter (buildTradeScopeHtml.js, quoted below): hidden lines are left out unless includeHidden.
        const docLines = lines.filter((s) => (s.line_item_name || s.description) && !s.is_hidden_from_subcontractor);
        const docTotal = docLines.reduce((s, x) => s + Number(x.scope_labour_prices?.Plumbing || 0) * (x.quantity || 1), 0);
        const owed = Number(jobRow?.amount ?? row?.totalOwed);
        const bad = row && cents(owed) === 140000 && cents(docTotal) === 100000;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake sold job of rep1, start date in 10 days, plumbing assigned to EXAMPLE PLUMBING LTD.',
            'Two plumbing scope lines: "Rough-in plumbing" installer price $1,000; "Internal plumbing allowance" $400, marked hidden from the subcontractor.',
            `${FIN} loads subcontractor payables (getSubcontractorPayables). The plumber’s scope document total is worked out with the document’s own line filter (quoted below), not by rendering the page.`,
          ],
          expected: 'Payables and the plumber’s scope document agree: $1,000.00 owed (or the hidden line is shown to the plumber).',
          observed: row ? `Payables: ${row.name} trade cost ${usd(jobRow?.amount)}, owed ${usd(row.totalOwed)}, status ${row.status}. Scope document lines: ${docLines.map((x) => x.line_item_name).join(', ')}; total ${usd(docTotal)}.` : `HTTP ${res.status}; no payables row for the plumber: ${JSON.stringify(res.json).slice(0, 200)}`,
          code: {
            says: 'addLineCost adds every line’s trade price to the job’s trade cost; it never looks at is_hidden_from_subcontractor. The scope document filters those lines out.',
            excerpts: [snip(t, TRADECOST, /export function addLineCost/, 0, 17, 'Payables: every line counted'), snip(t, SCOPEDOC, /const filteredItems = items\.filter/, 0, 4, 'Scope document: hidden lines left out')],
          },
          table: { title: 'Plumbing on the job', columns: [['where', 'Where'], ['amount', 'Amount']], rows: [{ where: 'Scope document (what the plumber sees)', amount: usd(docTotal) }, { where: 'Subcontractor payables (what finance pays)', amount: usd(jobRow?.amount) }], highlight: ['amount'] },
          where: `${TRADECOST}:${lineNo(t, TRADECOST, /export function addLineCost/)}; ${SCOPEDOC}:${lineNo(t, SCOPEDOC, /const filteredItems = items\.filter/)}`,
          related: 'M24; fee rules: NEW-DUP-9.',
        });
      },
    },
    {
      id: 'F25', area: 'Who can see finance numbers', title: 'A sales rep whose display name matches a subcontractor company gets that company’s payout ledger ($900)',
      plain: 'Subcontractor Invoicing first picks the company whose name equals the logged-in person’s display name, before looking at emails, and never checks the role. A sales rep named "Pipe Pros Example" is shown PIPE PROS EXAMPLE’s jobs and payouts.',
      why: 'Display names are free text; any login, whatever its role, whose display name matches a company’s name reads that company’s ledger.',
      see: 'Signed in as the rep named Pipe Pros Example, Subcontractor Invoicing shows PIPE PROS EXAMPLE with its $900 payout.',
      impact: 'A rep or any staff login whose name matches a subcontractor company sees what the company pays that subcontractor, job by job, with customer names.',
      reproduce: [
        'Two subcontractors: AAA EXAMPLE TILE and PIPE PROS EXAMPLE; a $900 payout recorded for PIPE PROS EXAMPLE on a job.',
        'As admin create a sales rep login with full name "Pipe Pros Example" (role user).',
        'Log in as that rep and open Subcontractor Invoicing.',
        'It shows PIPE PROS EXAMPLE’s job and the $900 payout (not the first company, so this is the name match, not the email bug of F21).',
      ],
      register: ['NEW-B1'],
      async run(t) {
        await t.svc().Subcontractor.create({ name: 'AAA EXAMPLE TILE', trade: 'Tile', email: 'aaa.tile@example.test', is_active: true });
        const sub = await t.svc().Subcontractor.create({ name: 'PIPE PROS EXAMPLE', trade: 'Plumbing', email: 'pipepros@example.test', is_active: true });
        const { q } = await job(t, { job_start_date: day(10), trade_contractors: { Plumbing: 'PIPE PROS EXAMPLE' } });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Rough-in plumbing', quantity: 1, unit_price: 3000, total_price: 3000, scope_labour_prices: { Plumbing: 900 }, assigned_contractor_trade: 'Plumbing', assigned_contractor_name: 'PIPE PROS EXAMPLE' });
        await t.svc().SubcontractorPayout.create({ subcontractor_id: sub.id, subcontractor_name: sub.name, trade: 'Plumbing', quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, payout_amount: 900, payout_date: day(-1) });
        await t.user('pipe.rep@example.test', 'user', { full_name: 'Pipe Pros Example' });
        const res = await t.callAs('pipe.rep@example.test', 'getSubcontractorInvoicing', {}, 'user');
        const got = res.json || {};
        const paid = (got.payouts || []).reduce((s, p) => s + (Number(p.amount ?? p.payout_amount) || 0), 0);
        return t.result({
          result: got.subcontractor?.name === 'PIPE PROS EXAMPLE' ? t.YES : t.NO,
          steps: [
            'Subcontractors AAA EXAMPLE TILE (first by name) and PIPE PROS EXAMPLE. A fake job of rep1 with $900 plumbing assigned to PIPE PROS EXAMPLE; a $900 payout recorded yesterday.',
            'A sales rep login pipe.rep@example.test (role "user") whose display name is "Pipe Pros Example" calls getSubcontractorInvoicing, as the Subcontractor Invoicing page does.',
          ],
          expected: 'Empty result: the logged-in person is a sales rep, not a subcontractor login.',
          observed: `HTTP ${res.status}; matched subcontractor "${got.subcontractor?.name}"; ${(got.jobs || []).length} job(s) (${(got.jobs || []).map((j) => j.customerName).join(', ')}); ${(got.payouts || []).length} payout(s) totalling ${usd(paid)}.`,
          code: {
            says: 'The first match is the subcontractor whose name equals the caller’s full_name; only then the email list. No role is checked.',
            excerpts: [snip(t, SUBINV, /const sub = subcontractors\.find/, 0, 2, 'Name match first, no role check')],
          },
          where: `${SUBINV}:${lineNo(t, SUBINV, /const sub = subcontractors\.find/)}`,
          related: 'NEW-B1; NEW-B2 (F21).',
        });
      },
    },
    {
      id: 'F26', area: 'Add-ons', title: 'Swapping a $400 tile for another tile with no new price gives the customer a $452 credit and the new tile free',
      plain: 'On an AFS change order, changing a material’s SKU counts as a replacement: the original is credited in full and the new item is charged at its change-order price. When no price is entered for the new item, the charge is $0, so the customer is refunded the old tile and gets the new one free.',
      why: 'A sales rep swapping a tile colour without typing a price gives away the material; the add-on’s commission and payments are worked out on the negative amount.',
      see: 'The AFS add-on: subtotal -$400.00, total -$452.00 for a tile swap.',
      impact: 'Each SKU swap entered without a price refunds the customer the full allowance and gives the new item free, which loses money on materials. The owner has to decide the rule (block the save, or charge the same allowance).',
      reproduce: [
        'Log in as rep1 on their sold job that has a $400 tile allowance (LAB TILE A, SKU TILE-A).',
        'Create an AFS add-on; on the tile row change the SKU to TILE-B and the name to LAB TILE B; leave the AFS price empty; save.',
        'Open the add-on: subtotal -$400.00, tax -$52.00, total -$452.00.',
      ],
      register: ['NEW-TST-2'],
      async run(t) {
        const { q } = await job(t);
        const payload = { quoteId: q.id, taxRate: 13, mode: 'create', afsItems: [{ origin: 'parent', material: 'LAB TILE B', sku: 'TILE-B', orig_material: 'LAB TILE A', orig_sku: 'TILE-A', quantity: 1, total_allowance: 400, retail: 0, price_per_unit_sold: '' }] };
        const res = await t.callAs('rep1@example.com', 'createAfsAddon', payload, 'user');
        const a = res.json?.addonId ? await t.get('Quote', res.json.addonId) : {};
        const free = res.status === 200 && cents(a.subtotal) === -40000 && cents(a.total) === -45200;
        return t.result({
          result: free ? t.CONFIRM : (res.status === 200 ? t.INFO : t.NO),
          steps: [
            'A fake sold $20,000 job of rep1 (13% tax) with a $400 tile allowance: LAB TILE A, SKU TILE-A.',
            'rep1 creates an AFS add-on with that tile row changed to LAB TILE B, SKU TILE-B, and no AFS price for the new tile.',
          ],
          expected: 'Owner to decide. Either the save is refused until the new tile has a price, or the new tile is charged (e.g. at the same $400 allowance, net $0).',
          observed: `HTTP ${res.status}${res.json?.error ? ` "${res.json.error}"` : ''}; add-on ${a.quote_number || '(none)'}: subtotal ${usd(a.subtotal)}, tax ${usd(a.tax_amount)}, total ${usd(a.total)}.`,
          code: {
            says: 'A changed SKU makes the row a replacement; the diff is the AFS price (blank = $0) minus the original allowance, so the whole $400 is credited.',
            excerpts: [snip(t, AFS, /const isRepl = isReplacement\(it\)/, 0, 2, 'Replacement: new price (0) minus the old value'), snip(t, AFS, /const isReplacement = \(it\) =>/, 0, 10, 'A SKU change is a replacement')],
          },
          table: { title: 'AFS add-on saved', columns: [['subtotal', 'Subtotal'], ['tax_amount', 'Tax'], ['total', 'Total']], rows: [{ subtotal: usd(a.subtotal), tax_amount: usd(a.tax_amount), total: usd(a.total) }], highlight: ['total'] },
          where: `${AFS}:${lineNo(t, AFS, /const isRepl = isReplacement\(it\)/)}`,
          related: 'NEW-TST-2 (pending owner decision).',
        });
      },
    },
    {
      id: 'F27', area: 'Add-ons', title: 'Change-order tax: a tax-exempt (0%) job is charged 13%, and a request edited to say 5% beats the job’s 13%',
      plain: 'Both the add-on screen and the server treat a 0% job rate as "no rate" and fall back to 13%, so a tax-exempt customer’s change order is charged 13%. The server also takes whatever rate the request names before the job’s own rate, so a request edited to say 5% on a 13% job is accepted.',
      why: 'Change orders charge the wrong tax: under-collecting HST that the company still owes, or charging tax to an exempt customer.',
      see: 'AFS add-on on the Ontario job: tax $50.00 on $1,000 instead of $130.00; on the exempt job: tax $130.00 instead of $0.00.',
      impact: 'The company under-collects tax it must still remit (5% instead of 13% here), or overcharges a tax-exempt customer $130 on a $1,000 change order. Both are wrong customer invoices and tax filings.',
      reproduce: [
        '(developer) On rep1’s sold Ontario job (tax rate 13%) call createAfsAddon as rep1 with taxRate 5 and one added $1,000 service.',
        'Open the add-on: tax $50.00, total $1,050.00.',
        'On a sold job whose tax rate is 0% (exempt), create an AFS add-on with one added $1,000 service from the job screen (the screen sends 13% for a 0% job).',
        'Open that add-on: tax $130.00, total $1,130.00.',
      ],
      register: ['NEW-TST-3', 'M6'],
      async run(t) {
        const item = [{ origin: 'added', line_item_name: 'Extra shower niche', quantity: 1, price_per_unit_sold: 1000, unit_price: 1000 }];
        const { q: on } = await job(t, { tax_rate: 13 });
        const { q: ex } = await job(t, { tax_rate: 0, tax_amount: 0, total: 20000, customer_name: 'SAM EXAMPLE', customer_email: 'sam.example@example.test' });
        const r1 = await t.callAs('rep1@example.com', 'createAfsAddon', { quoteId: on.id, taxRate: 5, mode: 'create', serviceAfsItems: item }, 'user');
        // The add-on screen sends taxRate: parentQuote.tax_rate || 13, i.e. 13 for a 0% job (quoted below).
        const r2 = await t.callAs('rep1@example.com', 'createAfsAddon', { quoteId: ex.id, taxRate: 13, mode: 'create', serviceAfsItems: item }, 'user');
        const a1 = r1.json?.addonId ? await t.get('Quote', r1.json.addonId) : {};
        const a2 = r2.json?.addonId ? await t.get('Quote', r2.json.addonId) : {};
        const reqWins = cents(a1.tax_amount) === 5000;
        const exemptTaxed = cents(a2.tax_amount) === 13000;
        return t.result({
          result: reqWins || exemptTaxed ? t.YES : t.NO,
          steps: [
            'Two fake sold jobs of rep1: PAT EXAMPLE, Ontario, tax rate 13%; SAM EXAMPLE, tax rate 0% (exempt).',
            'rep1 creates an AFS add-on on the 13% job with one added $1,000 service and taxRate 5 in the request.',
            'rep1 creates an AFS add-on on the 0% job with the same service, sending taxRate 13 exactly as the add-on screen does for a 0% job (parentQuote.tax_rate || 13).',
          ],
          expected: '13% job: tax $130.00 (the job’s contract rate). Exempt job: tax $0.00.',
          observed: `13% job, request 5%: HTTP ${r1.status}, tax ${usd(a1.tax_amount)}, total ${usd(a1.total)}, rate saved ${a1.tax_rate ?? '(none)'}. 0% job, rate sent as the screen does (13): HTTP ${r2.status}, tax ${usd(a2.tax_amount)}, total ${usd(a2.total)}, rate saved ${a2.tax_rate ?? '(none)'}.`,
          code: {
            says: 'Server: parseFloat(taxRate) || parent.tax_rate || 13: the request wins, and 0 is treated as missing at both steps. Screen: taxRate = parentQuote.tax_rate || 13, so a 0% job is sent as 13.',
            excerpts: [snip(t, AFS, /const rate = parseFloat\(taxRate\) \|\| parent\.tax_rate \|\| 13/, 0, 0, 'Server: tax rate order'), snip(t, AFS_UI, /taxRate: parentQuote\.tax_rate \|\| 13/, 0, 0, 'Screen: 0% sent as 13')],
          },
          table: { title: 'Add-on tax', columns: [['job', 'Job'], ['want', 'Expected tax'], ['tax', 'Tax saved']], rows: [{ job: '13% job, request says 5%', want: '$130.00', tax: usd(a1.tax_amount) }, { job: '0% (exempt) job, as the screen sends it', want: '$0.00', tax: usd(a2.tax_amount) }], highlight: ['tax'] },
          where: `${AFS}:${lineNo(t, AFS, /const rate = parseFloat\(taxRate\)/)}`,
          related: 'NEW-TST-3; M6 (0% becomes 13%).',
        });
      },
    },
    {
      id: 'F28', area: 'Subcontractor payables', title: 'A plumbing line reassigned to a second plumber: payables owe the whole $1,200 to the first, while both plumbers see the job as theirs',
      plain: 'Who does a trade is stored in several places. Payables take the job’s trade assignment first and put the whole trade cost under that company. Subcontractor Invoicing finds jobs by the copy saved on each line. When the line is reassigned to another plumber, the two screens disagree.',
      why: 'The plumber who did the work is not shown as owed anything in payables, while the original plumber is owed money for work reassigned away; both see the job in their invoicing.',
      see: 'Finance Hub, Subcontractor Payments: EXAMPLE PLUMBING LTD owed $1,200.00; OTHER PLUMBING INC not listed. Subcontractor Invoicing for OTHER PLUMBING INC lists the job.',
      impact: 'Finance pays the wrong subcontractor or pays twice, and the subcontractor who did the work is not in payables at all.',
      reproduce: [
        'A sold job with a start date; job trade assignment Plumbing = EXAMPLE PLUMBING LTD.',
        'In the scope editor reassign the $1,200 plumbing line to OTHER PLUMBING INC.',
        'Log in as finance, Finance Hub, Subcontractor Payments: the whole $1,200 is owed to EXAMPLE PLUMBING LTD.',
        'Log in as OTHER PLUMBING INC’s login and open Subcontractor Invoicing: the job is listed as theirs too.',
      ],
      register: ['NEW-DUP-1'],
      async run(t) {
        await t.user(FIN, 'finance');
        await t.svc().Subcontractor.create({ name: 'EXAMPLE PLUMBING LTD', trade: 'Plumbing', email: 'plumbing@example.test', is_active: true });
        await t.svc().Subcontractor.create({ name: 'OTHER PLUMBING INC', trade: 'Plumbing', email: 'other.plumbing@example.test', is_active: true });
        const { q } = await job(t, { job_start_date: day(10), trade_contractors: { Plumbing: 'EXAMPLE PLUMBING LTD' } });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Rough-in plumbing', quantity: 1, unit_price: 3000, total_price: 3000, scope_labour_prices: { Plumbing: 1200 }, assigned_contractor_trade: 'Plumbing', assigned_contractor_name: 'OTHER PLUMBING INC' });
        const pay = await t.callAs(FIN, 'getSubcontractorPayables', {}, 'finance');
        const rows = pay.json?.rows || [];
        const owedTo = (n) => rows.find((x) => x.name === n);
        await t.user('plumbing@example.test', 'subcontractor', { full_name: 'EXAMPLE PLUMBING LTD' });
        await t.user('other.plumbing@example.test', 'subcontractor', { full_name: 'OTHER PLUMBING INC' });
        const invA = await t.callAs('plumbing@example.test', 'getSubcontractorInvoicing', {}, 'subcontractor');
        const invB = await t.callAs('other.plumbing@example.test', 'getSubcontractorInvoicing', {}, 'subcontractor');
        const hasJob = (r) => (r.json?.jobs || []).some((j) => (j.quoteId || j.quote_id || j.id) === q.id || j.customerName === 'PAT EXAMPLE');
        const a = owedTo('EXAMPLE PLUMBING LTD'), b = owedTo('OTHER PLUMBING INC');
        const split = a && cents(a.totalOwed) === 120000 && !b && hasJob(invB);
        return t.result({
          result: split ? t.YES : t.NO,
          steps: [
            'Two plumbers: EXAMPLE PLUMBING LTD and OTHER PLUMBING INC. A fake sold job of rep1 starting in 10 days; the job’s trade assignment says Plumbing = EXAMPLE PLUMBING LTD.',
            'Its $1,200 plumbing line is assigned (on the line) to OTHER PLUMBING INC, as a reassignment in the scope editor saves it.',
            `${FIN} loads payables; each plumber’s login (display name = company name) opens Subcontractor Invoicing.`,
          ],
          expected: 'One answer everywhere: the $1,200 is owed to OTHER PLUMBING INC only.',
          observed: `Payables: ${rows.map((x) => `${x.name} owed ${usd(x.totalOwed)}`).join('; ') || 'no rows'}. Invoicing: EXAMPLE PLUMBING LTD sees the job ${hasJob(invA)} (position ${usd(invA.json?.totals?.position)}); OTHER PLUMBING INC sees the job ${hasJob(invB)} (position ${usd(invB.json?.totals?.position)}).`,
          code: {
            says: 'Payables resolve the trade from Quote.trade_contractors first and only fall back to the line’s assignment. Invoicing counts a job as "mine" if either trade_contractors or a line names the company.',
            excerpts: [snip(t, PAYABLES, /const jobAssignments = \{\};/, 0, 10, 'Payables: job trade assignment wins'), snip(t, SUBINV, /const isMine = \(q/, 0, 4, 'Invoicing: either copy makes it mine')],
          },
          table: { title: 'Who is owed the $1,200', columns: [['screen', 'Screen'], ['example', 'EXAMPLE PLUMBING LTD'], ['other', 'OTHER PLUMBING INC']], rows: [{ screen: 'Payables (owed)', example: usd(a?.totalOwed || 0), other: usd(b?.totalOwed || 0) }, { screen: 'Invoicing (job listed)', example: String(hasJob(invA)), other: String(hasJob(invB)) }], highlight: ['example', 'other'] },
          where: `${PAYABLES}:${lineNo(t, PAYABLES, /const jobAssignments = \{\};/)}; ${SUBINV}:${lineNo(t, SUBINV, /const isMine = \(q/)}`,
          related: 'NEW-DUP-1.',
        });
      },
    },
  ],
};
