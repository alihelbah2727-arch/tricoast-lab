// Stage 8: Commission & Finance. Test cases run the app's real backend functions
// on fake data in the local test database. See lab/kit.mjs for the helpers.
// (The 40/40/20 schedule, deposit verification and the first 9% commission are
// covered by the Payments stage, P01-P11.)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const COMM = 'base44/functions/populateCommissionOnVerification/entry.ts';
const CALC = 'base44/shared/commissionCalc.ts';
const LOCK = 'base44/shared/commissionLock.ts';
const UFF = 'base44/functions/updateFinancialFields/entry.ts';
const INV = 'base44/functions/sendConsultantInvoice/entry.ts';
const BATCH = 'base44/functions/sendConsultantBatchInvoice/entry.ts';
const BACKFILL = 'base44/functions/backfillSoldCommissions/entry.ts';
const PAYABLES = 'base44/functions/getSubcontractorPayables/entry.ts';
const SETTINGS = 'src/components/settings/FinancialSettings.jsx';
const KPI = 'src/lib/kpiDefinitions.js';
const KPIQ = 'src/lib/useKpiQuotes.js';
const QR = 'base44/entities/QuoteReport.jsonc';
const QUOTE = 'base44/entities/Quote.jsonc';
const WF_COMM = 'Auto-populate commission on payment verification';
const FIN = 'finance.lab@example.test';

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
const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const cents = (n) => Math.round(Number(n || 0) * 100);
/** Only invented addresses are shown; anything else in the lab DB is counted, not printed. */
const fakeOnly = (list = []) => {
  const mine = list.filter((e) => /@example\.(test|com)$/i.test(String(e)));
  const other = list.length - mine.length;
  return `${mine.join(', ') || '(none)'}${other ? ` plus ${other} other office address(es) already in the lab database` : ''}`;
};

/** Slabs as finance would enter them in dollars ($11,000 / $15,000 / $20,000 tiers). */
const DOLLAR_SLABS = [
  { min_total: 0, max_total: 11000, rate: 9, sort_order: 1 },
  { min_total: 11000.01, max_total: 15000, rate: 10, sort_order: 2 },
  { min_total: 15000.01, max_total: 20000, rate: 10.5, sort_order: 3 },
  { min_total: 20000.01, max_total: 100000000000000, rate: 11, sort_order: 4 },
];
/** The slabs Financial Settings seeds when none exist (copied from the screen's code). */
const DEFAULT_SLABS = [
  { min_total: 0, max_total: 1100000, rate: 9, sort_order: 1 },
  { min_total: 1100001, max_total: 1500000, rate: 10, sort_order: 2 },
  { min_total: 1500001, max_total: 2000000, rate: 10.5, sort_order: 3 },
  { min_total: 2000001, max_total: 100000000000000, rate: 11, sort_order: 4 },
];
const slabText = (s) => s.map((x) => `${usd(x.min_total)}-${x.max_total > 1e12 ? 'up' : usd(x.max_total)}: ${x.rate}%`).join('; ');

/** A sold job for PAT EXAMPLE with its payment record (40/40/20 of the total). */
async function newJob(t, extra = {}, reportExtra = {}) {
  const subtotal = extra.subtotal ?? 20000;
  const total = extra.total ?? Math.round(subtotal * 1.13 * 100) / 100;
  const q = await t.svc().Quote.create({
    quote_number: 'Q-FIN-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', sold_date: day(-7), subtotal, tax_amount: Math.round((total - subtotal) * 100) / 100, total, ...extra,
  });
  const r = await t.svc().QuoteReport.create({
    quote_id: q.id, quote_number: q.quote_number, customer_name: q.customer_name, sales_rep_email: q.sales_rep_email,
    payment_1_amount: Math.round(total * 40) / 100, payment_2_amount: Math.round(total * 40) / 100, payment_3_amount: Math.round(total * 20) / 100, ...reportExtra,
  });
  return { q, r };
}
const lineItem = (t, q, price, extra = {}) => t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour', quantity: 1, unit_price: price, total_price: price, ...extra });

/**
 * Finance verifies payment n through updateFinancialFields (as Payment Summary
 * does), then the commission automation fires as the service account. Its
 * condition (a payment_N_verified field changed) applies.
 */
async function verify(t, qid, reportId, n) {
  await t.user(FIN, 'finance');
  const before = await t.get('QuoteReport', reportId);
  const v = await t.callAs(FIN, 'updateFinancialFields', { quote_id: qid, report_id: reportId, report_fields: { [`payment_${n}_verified`]: true, [`payment_${n}_date`]: day(0) } }, 'finance');
  const now = await t.get('QuoteReport', reportId);
  const f = await t.fire(WF_COMM, { entity_id: reportId, data: now, old_data: before, type: 'update', as: 'service' });
  return { v, run: f.runs[0] || {}, quote: await t.get('Quote', qid) };
}

/** Toronto date parts, as consultantBillingWindow.ts computes them. */
function torontoMonday() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (k) => p.find((x) => x.type === k).value;
  const d = new Date(`${g('year')}-${g('month')}-${g('day')}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}
/**
 * Consultants may bill only in an "off week" or on the Monday of a pay week. To
 * make the test independent of today's date, point the pay-week anchor at next
 * Monday, so this week is an off week and billing is open.
 */
async function openBillingWindow(t) {
  const next = new Date(new Date(`${torontoMonday()}T12:00:00Z`).getTime() + 7 * DAY).toISOString().slice(0, 10);
  await t.svc().AppSettings.create({ key: 'consultant_billing_anchor_monday', value: next });
  return next;
}

/**
 * The lab platform does NOT enforce entity data rules (see repo/server/platform/
 * fakeBase44.js). This small checker evaluates a rule from the repo's entity file
 * for one user and one record, for the shapes these entities use: true/false,
 * $or, user_condition.role (value or $in), "data.<field>" / "created_by_id"
 * equal to {{user.email}} / {{user.id}}.
 */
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

/** The app's own sold-job dataset logic (src/lib/kpiDefinitions.js, pure JS). */
async function kpiDefs() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return import(pathToFileURL(path.resolve(here, '../../../repo/src/lib/kpiDefinitions.js')).href);
}

/** A plumbing subcontractor and a job with one $1,200 plumbing scope line assigned to it. */
async function plumbingJob(t, quoteExtra = {}) {
  const sub = await t.svc().Subcontractor.create({ name: 'EXAMPLE PLUMBING LTD', trade: 'Plumbing', email: 'plumbing@example.test', is_active: true });
  const { q, r } = await newJob(t, { job_start_date: day(10), trade_contractors: { Plumbing: 'EXAMPLE PLUMBING LTD' }, ...quoteExtra });
  await lineItem(t, q, 20000, { scope_labour_prices: { Plumbing: 1200 }, assigned_contractor_trade: 'Plumbing', assigned_contractor_name: 'EXAMPLE PLUMBING LTD' });
  return { sub, q, r };
}

export default {
  key: 'finance', order: 8, name: 'Commission & Finance',
  blurb: 'After payments are verified the app works out each consultant\'s commission (9% base, tier slabs, Tub-to-Shower floor), lets consultants bill their commission to the office, rolls add-ons into their parent job, and shows finance what is owed to subcontractors.',
  appPath: '/finance',
  cases: [
    {
      id: 'F01', area: 'Commission tiers', title: 'A $25,000 job earns 11% ($2,750) at the deposit, then drops to 9% ($2,250) when the second payment is verified',
      plain: 'With commission tiers set up, the first verified payment pays the job\'s tier rate (11% here) but also writes "9%" into the job\'s rate box. At the next verified payment the app reads that 9% as a rate finance chose, and recalculates the whole commission at 9%.',
      why: 'The consultant\'s commission shrinks by $500 on this job without finance or a manager deciding it, and the amount shown depends on how many payments have been verified.',
      see: 'Finance Hub, Commissions: the job shows $2,750.00 after the deposit and $2,250.00 after the second payment.',
      impact: 'Consultants are underpaid on every job above the first tier once the second payment is verified: $500 less on a $25,000 job. The commission finance sees changes over time with nobody deciding it.',
      reproduce: [
        'Log in as admin. Settings, Financial: set tiers 9% up to $11,000, 10% to $15,000, 10.5% to $20,000, 11% above.',
        'Mark a $25,000 (before tax) quote of a rep Sold, with one $25,000 labour line.',
        'Log in as finance. Payment Summary for that job: tick Payment 1 verified and save.',
        'Finance Hub, Commissions: the job shows 11%, $2,750.00.',
        'Back in Payment Summary tick Payment 2 verified and save: Finance Hub now shows 9%, $2,250.00.',
      ],
      register: ['NEW-B3'],
      async run(t) {
        for (const s of DOLLAR_SLABS) await t.svc().CommissionSlab.create(s);
        const { q, r } = await newJob(t, { subtotal: 25000, total: 28250 });
        await lineItem(t, q, 25000);
        const p1 = await verify(t, q.id, r.id, 1);
        const p2 = await verify(t, q.id, r.id, 2);
        const a1 = p1.quote, a2 = p2.quote;
        const changed = cents(a1.commission_amount) !== cents(a2.commission_amount);
        return t.result({
          result: changed ? t.YES : t.NO,
          steps: [
            `Commission tiers set up in dollars: ${slabText(DOLLAR_SLABS)}.`,
            'A fake job for rep1@example.com is Sold: $25,000 before tax ($28,250 with tax), one $25,000 labour line, no rate set by finance.',
            `${FIN} verifies the $11,300 deposit; the automation "${WF_COMM}" fires as the service account (its condition, a payment-verified field changed, applies).`,
            'A week later in real life: finance verifies the 2nd payment ($11,300); the automation fires again.',
          ],
          expected: 'The commission stays at the tier rate, 11% = $2,750.00, after every verification.',
          observed: `After the deposit: ${a1.commission_slab}, ${usd(a1.commission_amount)}, rate box ${a1.commission_percent}%. After the 2nd payment: ${a2.commission_slab}, ${usd(a2.commission_amount)}, rate box ${a2.commission_percent}% (automation replies "${p1.run.json?.message}" / "${p2.run.json?.message}").`,
          code: {
            says: 'On the first run "finance has a rate" is false, so the tier slabs are used (11%), but the code also stores commission_percent = 9. On the second run commission_percent is 9, which counts as "finance has a rate", so 9% is applied to the whole job instead of the tier.',
            excerpts: [snip(t, COMM, /let commissionPercent = Number\(quote\.commission_percent\)/, 0, 13, 'Stores 9% and then treats any stored percent as finance\'s rate'), snip(t, COMM, /const salesRepRate = financeHasRate/, 0, 6, 'A "rep rate" overrides the slabs')],
          },
          table: { title: 'Commission on the job', columns: [['when', 'After'], ['commission_slab', 'Tier used'], ['commission_percent', 'Rate box'], ['commission_amount', 'Commission']], rows: [{ when: 'Deposit verified', ...t.pick(a1, ['commission_slab', 'commission_percent']), commission_amount: usd(a1.commission_amount) }, { when: '2nd payment verified', ...t.pick(a2, ['commission_slab', 'commission_percent']), commission_amount: usd(a2.commission_amount) }], highlight: ['commission_percent', 'commission_amount'] },
          where: `${COMM}:${lineNo(t, COMM, /const financeHasRate = /)}`,
          related: 'NEW-B3; M35 (the rate-overwrite claim, refuted for a finance-set rate).',
        });
      },
    },
    {
      id: 'F02', area: 'Commission tiers', title: 'The default commission tiers start at $1,100,001, so every real job is paid 9%',
      plain: 'When no tiers exist, Financial Settings fills in 9% / 10% / 10.5% / 11% with limits 1,100,000 / 1,500,000 / 2,000,000. The commission code compares those numbers with the job\'s price in dollars, so the 10% tier only starts at a $1.1 million job. The numbers look like $11,000 / $15,000 / $20,000 written in cents.',
      why: 'If the owner meant per-job tiers of $11,000 / $15,000 / $20,000, every job over $11,000 is underpaid (on a $25,000 job: $2,250 instead of $2,750). If tiers are meant to be per consultant per year, the code does not do that either.',
      see: 'Settings, Financial: the tier table shows 1100001 / 1500001 / 2000001; Finance Hub shows 9% on every job.',
      impact: 'If the tiers are meant as per-job limits of $11,000 / $15,000 / $20,000, every consultant job over $11,000 is paid 9% instead of 10-11% ($2,250 instead of $2,750 on a $25,000 job). The owner has to confirm what the tiers mean.',
      reproduce: [
        'Log in as admin on a system with no commission tiers saved. Open Settings, Financial and let the default tiers load.',
        'Look at the tier table: limits 1100001 / 1500001 / 2000001.',
        'Mark a $25,000 (before tax) job Sold with one $25,000 labour line.',
        'Log in as finance, verify Payment 1 in Payment Summary.',
        'Finance Hub, Commissions: 9%, $2,250.00.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        for (const s of DEFAULT_SLABS) await t.svc().CommissionSlab.create(s);
        const { q, r } = await newJob(t, { subtotal: 25000, total: 28250 });
        await lineItem(t, q, 25000);
        const p1 = await verify(t, q.id, r.id, 1);
        const a = p1.quote;
        const nine = Number(a.commission_percent) === 9 && cents(a.commission_amount) === 225000;
        return t.result({
          result: nine ? t.CONFIRM : t.INFO,
          steps: [
            `Commission tiers saved exactly as Financial Settings seeds them: ${slabText(DEFAULT_SLABS)}.`,
            'A fake job is Sold: $25,000 before tax, one $25,000 labour line.',
            `${FIN} verifies the deposit; the commission automation fires as the service account.`,
          ],
          expected: 'Owner to decide what the tiers mean. If they are per-job dollar limits ($11,000 / $15,000 / $20,000), this job should earn 11% = $2,750.00.',
          observed: `Commission: ${a.commission_slab}, ${usd(a.commission_amount)}. With these tiers a job must be over $1,100,000 before tax to earn 10%.`,
          code: {
            says: 'The seeded limits are 1,100,000 / 1,500,000 / 2,000,000 and the commission code matches them against the job\'s pre-tax price in dollars. The built-in fallback (used when no tiers are saved) has the same $1.1M / $1.5M / $2M limits.',
            excerpts: [snip(t, SETTINGS, /Seed with the default slabs/, 0, 6, 'Seeded tiers'), snip(t, CALC, /function percentageAmount/, 0, 12, 'Tier matched against the job price')],
          },
          table: { title: 'Tiers and the job', columns: [['tier', 'Tier'], ['from', 'From'], ['to', 'To'], ['applies', 'Applies to this $25,000 job']], rows: DEFAULT_SLABS.map((s) => ({ tier: `${s.rate}%`, from: usd(s.min_total), to: s.max_total > 1e12 ? '(no limit)' : usd(s.max_total), applies: 25000 >= s.min_total && 25000 <= s.max_total ? 'yes' : 'no' })), highlight: ['from', 'applies'] },
          where: `${SETTINGS}:${lineNo(t, SETTINGS, /Seed with the default slabs/)}; ${CALC}:${lineNo(t, CALC, /function percentageAmount/)}`,
          related: 'New (see also M20/TC2: two commission rules in the tests).',
          note: 'Which tiers are saved in the live CommissionSlab table needs a live check; this case uses the screen\'s defaults.',
        });
      },
    },
    {
      id: 'F03', area: 'Add-ons', title: 'A $3,000 AFS add-on earns $270 commission, but the commission screens show only the parent job\'s $1,800',
      plain: 'Commission screens read sold jobs through one shared list that folds each AFS add-on into its parent job. The fold adds the add-on\'s price to the parent but not its commission, and the add-on itself is removed from the list.',
      why: 'Commissions Payable under-reports what the consultant is owed on every job with an AFS add-on.',
      see: 'Finance Hub, Commissions Payable: the job shows $23,000 sold and $1,800.00 commission; the $270 add-on commission is nowhere.',
      impact: 'Commissions Payable and Reporting under-state what consultants are owed on every job with an AFS add-on ($270 missing here), so reps are underpaid unless finance reconciles by hand.',
      reproduce: [
        'Mark a $20,000 job of rep1 Sold, then create and sell a $3,000 AFS add-on on it.',
        'Log in as finance and verify Payment 1 on the job and on the add-on (Payment Summary).',
        'Finance Hub, Commissions Payable: the job shows $23,000 sold but $1,800.00 commission.',
        'Look for the add-on: it is not listed, and its $270 commission appears nowhere.',
      ],
      register: ['M21'],
      async run(t) {
        const { q, r } = await newJob(t);
        await lineItem(t, q, 20000);
        const { q: a, r: ar } = await newJob(t, { quote_number: 'Q-FIN-0001-AFS1', renovation_type: 'AFS Add-on', parent_quote_id: q.id, subtotal: 3000, total: 3390 });
        await lineItem(t, a, 3000, { line_item_name: 'Added niche' });
        await verify(t, q.id, r.id, 1);
        await verify(t, a.id, ar.id, 1);
        const parent = await t.get('Quote', q.id), addon = await t.get('Quote', a.id);
        const K = await kpiDefs();
        const rows = K.foldAfsAddOnsIntoParents(K.dedupeById(await t.all('Quote')).filter(K.isSoldJob));
        const row = rows.find((x) => x.id === q.id) || {};
        const addonShown = rows.some((x) => x.id === a.id);
        const lost = !addonShown && cents(row.commission_amount) === cents(parent.commission_amount) && cents(addon.commission_amount) > 0;
        return t.result({
          result: lost ? t.YES : t.NO,
          steps: [
            'A fake $20,000 job for rep1@example.com is Sold; an AFS add-on of $3,000 (before tax) is Sold against it.',
            `${FIN} verifies the deposit on each; the commission automation fires for each as the service account.`,
            'The app\'s own sold-job logic (foldAfsAddOnsIntoParents from src/lib/kpiDefinitions.js, used by useKpiSoldQuotes for Commissions Payable) is run on the stored quotes.',
          ],
          expected: `The parent job row carries ${usd(cents(parent.commission_amount) / 100 + cents(addon.commission_amount) / 100)} commission (job + add-on), or the add-on stays listed.`,
          observed: `Stored: job ${usd(parent.commission_amount)}, add-on ${usd(addon.commission_amount)}. Folded list: ${rows.length} row(s); job row subtotal ${usd(row.subtotal)}, commission ${usd(row.commission_amount)}; add-on listed separately: ${addonShown ? 'yes' : 'no'}.`,
          code: {
            says: 'The fold sums only subtotal and total of the add-ons into the parent and drops the add-on rows. commission_amount is copied from the parent unchanged, so the add-on\'s commission disappears from anything built on this list.',
            excerpts: [snip(t, KPI, /return rows\.map\(\(q\) => \{/, 10, 10, 'Fold: price added, commission not'), snip(t, KPIQ, /A sold AFS add-on is a change on its parent job/, 0, 2, 'Every commission screen reads through it')],
          },
          table: { title: 'Commission as stored vs as listed', columns: [['what', 'Record'], ['subtotal', 'Pre-tax'], ['commission', 'Commission']], rows: [{ what: 'Job (stored)', subtotal: usd(parent.subtotal), commission: usd(parent.commission_amount) }, { what: 'AFS add-on (stored)', subtotal: usd(addon.subtotal), commission: usd(addon.commission_amount) }, { what: 'Job row on commission screens', subtotal: usd(row.subtotal), commission: usd(row.commission_amount) }], highlight: ['commission'] },
          where: `${KPI}:${lineNo(t, KPI, /export function foldAfsAddOnsIntoParents/)}; ${KPIQ}:${lineNo(t, KPIQ, /foldAfsAddOnsIntoParents\(/)}`,
          related: 'M21.',
          note: 'The fold is the app\'s browser code run on the lab\'s records; how each panel then adds up commission (src/lib/commissionRollup.js) was read, not run: it only sees add-ons still in the list.',
        });
      },
    },
    {
      id: 'F04', area: 'Consultant billing', title: 'A consultant bills a verified $9,040 deposit: the office is told "Commission Owed $0.00"',
      plain: 'After a payment is verified the consultant is told "you can now bill for the job". Billing sends the office a commission report, but the amount comes from the payout finance has already recorded, which is zero until finance pays. The job is then marked billed, so it cannot be billed again.',
      why: 'Every commission report sent before payout says $0.00, and the consultant cannot resend it with the right amount.',
      see: 'Commission Tracker: P1 shows "Billed"; the office email says Commission Owed $0.00.',
      impact: 'Every commission report sent before finance records a payout reaches the office as $0.00, and the payment is then locked as billed, so the consultant cannot resend the right amount. Commission claims get lost or handled outside the system.',
      reproduce: [
        'Make sure billing is open (an off week, or Monday of a pay week).',
        'Mark a $20,000 job of rep1 Sold; log in as finance and verify Payment 1 ($9,040).',
        'Log in as rep1, open Commission Tracker and click Bill on Payment 1.',
        'Open the office email: "Commission Owed $0.00".',
        'Commission Tracker now shows P1 "Billed"; it cannot be billed again.',
      ],
      register: ['M15'],
      async run(t) {
        await openBillingWindow(t);
        const { q, r } = await newJob(t);
        await lineItem(t, q, 20000);
        await verify(t, q.id, r.id, 1);
        const qa = await t.get('Quote', q.id);
        const res = await t.callAs('rep1@example.com', 'sendConsultantInvoice', { report_id: r.id, payment_num: 1 }, 'user');
        const after = await t.get('QuoteReport', r.id);
        const zero = res.status === 200 && Number(res.json?.commission_amount) === 0 && after.commission_billed_1 === true;
        return t.result({
          result: zero ? t.YES : t.NO,
          steps: [
            'Billing window opened for the test (pay-week anchor set to next Monday, so this is an off week).',
            'A fake $20,000 job of rep1@example.com is Sold; finance verifies the $9,040 deposit; the automation sets the commission.',
            'rep1 bills Payment 1 from the Commission Tracker (sendConsultantInvoice).',
          ],
          expected: `The report to the office shows the commission owed for the deposit (40% of ${usd(qa.commission_amount)} = ${usd(Math.round(qa.commission_amount * 40) / 100)}, or the full ${usd(qa.commission_amount)}).`,
          observed: `HTTP ${res.status}; amount on the report ${usd(res.json?.commission_amount)}; sent to ${fakeOnly(res.json?.recipients)} and a copy to rep1@example.com (see emails below). Job commission ${usd(qa.commission_amount)}; payment record now billed_1 = ${after.commission_billed_1}.`,
          code: {
            says: 'The amount billed is commission_paid_1, the payout finance records after paying, not the commission earned. It is $0 until finance pays, and the job is marked billed regardless.',
            excerpts: [snip(t, INV, /const commissionAmount = report\[`commission_paid_\$\{num\}`\]/, 6, 1, 'Amount = payout already recorded'), snip(t, INV, /const updateField = `commission_billed_\$\{num\}`/, 0, 5, 'Marked billed')],
          },
          table: { title: 'Payment 1 on the job', columns: [['earned', 'Commission earned'], ['paid', 'Payout recorded'], ['billed_amt', 'Amount billed'], ['billed', 'Marked billed']], rows: [{ earned: usd(qa.commission_amount), paid: usd(after.commission_paid_1 || 0), billed_amt: usd(res.json?.commission_amount), billed: String(after.commission_billed_1) }], highlight: ['billed_amt', 'billed'] },
          where: `${INV}:${lineNo(t, INV, /const commissionAmount = report\[/)}; ${BATCH}:${lineNo(t, BATCH, /const commissionAmount = report\[/)}`,
          related: 'M15.',
        });
      },
    },
    {
      id: 'F05', area: 'Consultant billing', title: 'An edited batch commission report that lists the same $720 payment twice is billed as $1,440',
      plain: 'The batch report lets a consultant bill several payments at once. The Commission Tracker screen lists each payment once, but the server never checks for repeats: a request edited to list the same payment twice passes the "already billed" check both times and is added twice.',
      why: 'A rep who edits the request can ask the office for double the commission on a payment.',
      see: 'The batch commission email shows two identical lines and a doubled total.',
      impact: 'Finance receives a commission report asking for double the amount on one payment ($1,440 instead of $720). If it is paid as billed, the rep is overpaid. It takes a deliberately edited request; the normal screen sends each payment once.',
      reproduce: [
        'Billing open (off week). Finance verifies Payment 1 of a rep1 job and records a $720 commission payout.',
        '(developer) As rep1 call sendConsultantBatchInvoice with items listing the same report id and payment 1 twice (the Commission Tracker itself sends each payment once, so this is an edited request).',
        'Open the batch commission email: two identical lines and a total of $1,440.00.',
      ],
      register: ['NEW-B5'],
      async run(t) {
        await openBillingWindow(t);
        await t.user(FIN, 'finance');
        const { q, r } = await newJob(t, {}, { payment_1_verified: true, payment_1_date: day(-3), commission_paid_1: 720 });
        const res = await t.callAs('rep1@example.com', 'sendConsultantBatchInvoice', { items: [{ report_id: r.id, payment_num: 1 }, { report_id: r.id, payment_num: 1 }] }, 'user');
        const doubled = res.status === 200 && cents(res.json?.grand_total) === 144000;
        return t.result({
          result: doubled ? t.YES : t.NO,
          steps: [
            'Billing window opened for the test (off week).',
            'A fake job of rep1@example.com: deposit verified, finance recorded a $720 commission payout for Payment 1, not yet billed.',
            'rep1 submits a batch commission report listing Payment 1 of that job twice (an edited request: the Commission Tracker builds its list from a set, one entry per payment).',
          ],
          expected: 'Payment 1 is billed once: $720.00.',
          observed: `HTTP ${res.status}; report total ${usd(res.json?.grand_total)}; items ${res.json?.item_count ?? res.json?.items ?? '(not returned)'}.`,
          code: {
            says: 'Each item re-reads the payment record and checks commission_billed_1, which is only set after the loop. Nothing removes repeated items, so both copies are added to the total.',
            excerpts: [snip(t, BATCH, /for \(const item of items\)/, 0, 24, 'No de-duplication; billed flag checked before any is set'), snip(t, BATCH, /const grandTotal = /, 3, 1, 'Total')],
          },
          where: `${BATCH}:${lineNo(t, BATCH, /for \(const item of items\)/)}`,
          related: 'NEW-B5.',
        });
      },
    },
    {
      id: 'F06', area: 'Consultant billing', title: 'A job with no consultant on it can be billed by anyone with a login, whatever their role',
      plain: 'Billing checks "only the assigned consultant can bill this job", but skips the check when the job has no consultant email. Anyone with a login to the app, whatever their role (a rep from the billing screen; a subcontractor by a hand-made request), can then submit the commission report for it, under their own name.',
      why: 'A rep can claim commission on a job that is not theirs; the office receives a report naming the wrong consultant.',
      see: 'Office email "Commission Report ... submitted by Test Rep Two" on a job that has no rep.',
      impact: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can claim the commission on a job that has no consultant recorded, under their own name, and lock the payment as billed so the real consultant cannot bill it.',
      reproduce: [
        'Billing open (off week). A sold job with no sales rep email; finance verifies Payment 1 and records a $720 payout.',
        'Log in as rep2, who has nothing to do with the job.',
        '(developer) The tracker lists only own jobs, so call sendConsultantInvoice as rep2 with that payment record id and payment 1.',
        'Office email: "Commission Report ... submitted by Test Rep Two"; the job’s P1 shows Billed.',
      ],
      register: ['NEW-B4'],
      async run(t) {
        await openBillingWindow(t);
        await t.user(FIN, 'finance');
        const { q, r } = await newJob(t, { sales_rep_email: null, sales_rep_name: null }, { sales_rep_email: null, payment_1_verified: true, payment_1_date: day(-3), commission_paid_1: 720 });
        const res = await t.callAs('rep2@example.com', 'sendConsultantInvoice', { report_id: r.id, payment_num: 1 }, 'user');
        const after = await t.get('QuoteReport', r.id);
        const ok = res.status === 200 && after.commission_billed_1 === true;
        return t.result({
          result: ok ? t.YES : t.NO,
          steps: [
            'Billing window opened for the test (off week).',
            'A fake job with no consultant email; deposit verified; $720 payout recorded for Payment 1.',
            'rep2@example.com (a rep with no link to the job) bills Payment 1.',
          ],
          expected: 'Refused: only the job\'s consultant (or finance) can bill it.',
          observed: `HTTP ${res.status} "${res.json?.message || res.json?.error}"; amount ${usd(res.json?.commission_amount)}; office recipients ${fakeOnly(res.json?.recipients)}; copy sent to the caller, rep2@example.com (see emails below); job marked billed = ${after.commission_billed_1}.`,
          code: {
            says: 'The ownership check runs only when quote.sales_rep_email is filled in. With no email the condition is false and anyone signed in passes; the report then uses the caller\'s name and email.',
            excerpts: [snip(t, INV, /Only the assigned consultant can bill their own job/, 0, 3, 'Check skipped when no rep email'), snip(t, INV, /const consultantName = quote\.sales_rep_name \|\| user\.full_name/, 0, 4, 'Caller becomes the consultant')],
          },
          where: `${INV}:${lineNo(t, INV, /Only the assigned consultant can bill/)}; ${BATCH}:${lineNo(t, BATCH, /Only the assigned consultant can bill/)}`,
          related: 'NEW-B4.',
        });
      },
    },
    {
      id: 'F07', area: 'Commission tools', title: 'The admin commission backfill fixes a $0 job with no line items, but silently skips a $0 job that has line items',
      plain: 'An admin tool recalculates commission for sold jobs that show $0 (sold before any payment was verified). It reads the commission tiers in the wrong shape. For a job with line items the calculation then crashes; the crash is hidden, the job stays at $0 and the tool reports success.',
      why: 'Almost every real job has line items, so the tool leaves most $0 jobs at $0 and finance gets no sign it failed.',
      see: 'Run the commission backfill from admin tools: one job gets $1,800, the other stays $0.00, and the reply says nothing failed.',
      impact: 'The admin backfill reports success but leaves most $0-commission jobs (every job with line items) at $0, so those consultants are not paid and finance gets no sign that it failed.',
      reproduce: [
        'Two sold $20,000 jobs with commission $0 and no payment verified: one with no line items, one with a $20,000 labour line.',
        'Log in as admin and run the commission backfill ((developer) backfillSoldCommissions with an empty payload).',
        'Open both jobs: the first now has $1,800.00, the second still $0.00.',
        'The reply lists only the first job and reports no error.',
      ],
      register: ['NEW-B6'],
      async run(t) {
        const admin = await t.user('admin.lab@example.test', 'admin');
        try {
          const { q: plain } = await newJob(t);
          const { q: withItems } = await newJob(t, { quote_number: 'Q-FIN-0002', customer_name: 'SAM EXAMPLE', customer_email: 'sam.example@example.test' });
          await lineItem(t, withItems, 20000);
          const res = await t.callAs('admin.lab@example.test', 'backfillSoldCommissions', {}, 'admin');
          const a1 = await t.get('Quote', plain.id), a2 = await t.get('Quote', withItems.id);
          const okPlain = cents(a1.commission_amount) === 180000, okItems = cents(a2.commission_amount) === 180000;
          const skipped = okPlain && !okItems;
          const rows = [{ ...t.pick(a1, ['quote_number']), items: 'none', commission_amount: usd(a1.commission_amount || 0), listed: (res.json?.results || []).some((x) => x.id === plain.id) ? 'yes' : 'no' }, { ...t.pick(a2, ['quote_number']), items: '1 ($20,000)', commission_amount: usd(a2.commission_amount || 0), listed: (res.json?.results || []).some((x) => x.id === withItems.id) ? 'yes' : 'no' }];
          return t.result({
            result: skipped ? t.YES : (okPlain && okItems ? t.NO : t.INFO),
            steps: [
              'Two fake $20,000 jobs of rep1@example.com are Sold, no payment verified, commission empty: Q-FIN-0001 without line items, Q-FIN-0002 with one $20,000 labour line. No tiers saved.',
              'admin.lab@example.test runs backfillSoldCommissions.',
            ],
            expected: 'Both jobs get 9% of $20,000 = $1,800.00; the reply counts 2 updated.',
            observed: `HTTP ${res.status}; scanned ${res.json?.scanned}, updated ${res.json?.updated}, results listed ${(res.json?.results || []).length}. Q-FIN-0001 now ${usd(a1.commission_amount || 0)}; Q-FIN-0002 now ${usd(a2.commission_amount || 0)}.`,
            code: {
              says: 'Tiers are read with list({ sort, limit }), which returns a page object, not a list. With no line items the simple 9% rule never looks at the tiers. With line items computeQuoteCommission does: the page object has no length, so the "no tiers" test fails and it tries to sort the object, which throws. Promise.allSettled swallows the error, so the job is not updated and not reported.',
              excerpts: [snip(t, BACKFILL, /slabs = await svc\.entities\.CommissionSlab\.list\(/, 3, 1, 'Tiers read as a page'), snip(t, CALC, /function matchedSlabRate/, 0, 7, '"length === 0" is false for a page object, then sort fails'), snip(t, BACKFILL, /for \(const s of settled\)/, 0, 5, 'Failures dropped silently')],
            },
            table: { title: 'Jobs after the backfill', columns: [['quote_number', 'Quote'], ['items', 'Line items'], ['commission_amount', 'Commission after'], ['listed', 'In the reply']], rows, highlight: ['commission_amount', 'listed'] },
            where: `${BACKFILL}:${lineNo(t, BACKFILL, /CommissionSlab\.list\(/)}; ${CALC}:${lineNo(t, CALC, /function matchedSlabRate/)}`,
            related: 'NEW-B6.',
          });
        } finally {
          await t.platform.store.patch('User', admin.id, { role: 'user' }); // so the clean-up removes this test admin
        }
      },
    },
    {
      id: 'F08', area: 'Commission tools', title: 'Once finance records a $720 payout, a price rise to $30,000 does not change the $1,800 commission',
      plain: 'After finance records any commission payout on a job, the commission is frozen: later payment verifications (for example after an add-on price change) do not recalculate it.',
      why: 'Paid and remaining commission must not drift after money has gone out.',
      see: 'Finance Hub: commission stays $1,800.00 with $720 paid.',
      impact: 'Passing check. If it broke, a commission already paid out could change after the money went out, and paid versus remaining commission would no longer add up.',
      reproduce: [
        'Mark a $20,000 job Sold; as finance verify Payment 1 (commission $1,800).',
        'In Payment Summary record a $720 commission payout for Payment 1.',
        'Raise the job’s price to $30,000 before tax, then verify Payment 2.',
        'Finance Hub: the commission is still $1,800.00.',
      ],
      register: [],
      async run(t) {
        const { q, r } = await newJob(t);
        await lineItem(t, q, 20000);
        const p1 = await verify(t, q.id, r.id, 1);
        await t.callAs(FIN, 'updateFinancialFields', { quote_id: q.id, report_id: r.id, report_fields: { commission_paid_1: 720 } }, 'finance');
        await t.svc().Quote.update(q.id, { subtotal: 30000, total: 33900 });
        const p2 = await verify(t, q.id, r.id, 2);
        const a2 = p2.quote;
        const frozen = cents(a2.commission_amount) === cents(p1.quote.commission_amount);
        return t.result({
          result: frozen ? t.NO : t.YES,
          steps: [
            'A fake $20,000 job is Sold; finance verifies the deposit; commission set by the automation.',
            `${FIN} records a $720 commission payout for Payment 1.`,
            'The job\'s pre-tax price rises to $30,000 (add-on pricing); finance verifies the 2nd payment; the automation fires.',
          ],
          expected: `Commission stays ${usd(p1.quote.commission_amount)}.`,
          observed: `After the deposit: ${usd(p1.quote.commission_amount)}. After the price rise and 2nd payment: ${usd(a2.commission_amount)} (automation: "${p2.run.json?.message}").`,
          code: {
            says: 'Any non-zero commission_paid_1/2/3 on the payment record counts as "locked"; the automation then returns before recomputing.',
            excerpts: [snip(t, LOCK, /export function isCommissionLocked/, 1, 3, 'Lock rule'), snip(t, COMM, /if \(isCommissionLocked\(data\)\)/, 4, 2, 'Automation stops')],
          },
          where: `${COMM}:${lineNo(t, COMM, /if \(isCommissionLocked\(data\)\)/)}`,
          related: 'No issue.',
        });
      },
    },
    {
      id: 'F09', area: 'Who can see and change commission', title: 'A rep cannot set their own commission rate through the finance tools, but can by saving the quote directly: 15% = $3,000',
      plain: 'The finance tools let only finance change the commission rate. But the app’s access rules let a rep save any field on their own quote, the commission rate included, straight from the browser (no screen offers it). The next verified payment then treats that rate as finance’s choice.',
      why: 'A rep can raise their own commission from $1,800 to $3,000 on a $20,000 job, and finance sees it as a finance-set rate.',
      see: 'Finance Hub: the job shows 15% and $3,000.00 commission; nobody in finance set it.',
      impact: 'A rep can raise their own commission rate (15% = $3,000 instead of $1,800 on a $20,000 job) by saving the quote, and finance sees it as a rate finance set. The company overpays commission.',
      reproduce: [
        'Log in as rep1 on their own sold $20,000 job (no rate set by finance).',
        '(developer) Through the app’s normal data access, update that quote with commission_percent 15 (the Quote rule lets the quote’s rep update any field). The finance function itself refuses rep1.',
        'Log in as finance and verify Payment 1 in Payment Summary.',
        'Finance Hub, Commissions: the job shows 15%, $3,000.00.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        const { q, r } = await newJob(t);
        await lineItem(t, q, 20000);
        const viaFn = await t.callAs('rep1@example.com', 'updateFinancialFields', { quote_id: q.id, quote_fields: { commission_percent: 15 } }, 'user');
        const afterFn = await t.get('Quote', q.id);
        // The lab does not enforce data rules: check the Quote update rule for rep1, and save only if it allows it.
        const ruleOk = await allows(t, 'rep1@example.com', 'user', 'Quote', 'update', await t.get('Quote', q.id));
        const directErr = ruleOk ? null : 'the Quote update rule refuses rep1';
        if (ruleOk) await t.platform.env.clientFor({ id: await t.userId('rep1@example.com') }).entities.Quote.update(q.id, { commission_percent: 15 });
        const afterDirect = await t.get('Quote', q.id);
        const p1 = await verify(t, q.id, r.id, 1);
        const a = p1.quote;
        const raised = Number(a.commission_percent) === 15 && cents(a.commission_amount) === 300000;
        return t.result({
          result: raised && ruleOk ? t.YES : t.NO,
          steps: [
            'A fake $20,000 job of rep1@example.com is Sold; no rate set.',
            'rep1 (role "user") asks updateFinancialFields to set commission_percent 15.',
            'rep1 then saves commission_percent 15 on the quote directly, using the app\'s normal data access.',
            `${FIN} verifies the deposit; the commission automation fires as the service account.`,
          ],
          expected: 'Both attempts refused; commission 9% = $1,800.00.',
          observed: `Function: HTTP ${viaFn.status} "${viaFn.json?.error || ''}", rate ${afterFn.commission_percent ?? '(none)'}. Direct save: ${directErr ? `refused (${directErr})` : 'allowed by the Quote update rule (rep1 is the sales rep on the quote) and saved'}, rate ${afterDirect.commission_percent}. After verification: ${a.commission_percent}%, ${usd(a.commission_amount)} (${a.commission_slab}).`,
          code: {
            says: 'updateFinancialFields blocks commission fields for non-finance roles (works). The Quote data rule lets the quote\'s own rep update the whole record, and the commission automation treats any stored percent as finance\'s rate.',
            excerpts: [snip(t, UFF, /} else if \(FINANCE_QUOTE_FIELDS\.has\(k\)\)/, 4, 2, 'Function: finance only'), snip(t, QUOTE, /"update": \{/, 0, 5, 'Quote: its rep may update it'), snip(t, COMM, /const financeHasRate = /, 0, 4, 'Stored percent = finance rate')],
          },
          table: { title: 'Commission on the job', columns: [['step', 'After'], ['commission_percent', 'Rate'], ['commission_amount', 'Commission']], rows: [{ step: 'Function attempt', commission_percent: afterFn.commission_percent ?? '(none)', commission_amount: usd(afterFn.commission_amount) }, { step: 'Direct save', commission_percent: afterDirect.commission_percent ?? '(none)', commission_amount: usd(afterDirect.commission_amount) }, { step: 'Deposit verified', commission_percent: a.commission_percent, commission_amount: usd(a.commission_amount) }], highlight: ['commission_percent', 'commission_amount'] },
          where: `${QUOTE}:${lineNo(t, QUOTE, /"update": \{/)}; ${COMM}:${lineNo(t, COMM, /const financeHasRate = /)}`,
          related: 'S13 (open data rules); NEW-SCR-20 (the override flag).',
          note: 'The lab applies the entity data rules from the repo; Base44\'s own enforcement needs a live check.',
        });
      },
    },
    {
      id: 'F10', area: 'Who can see and change commission', title: 'Rep 2 cannot open Rep 1\'s quote or deductions, but can read Rep 1\'s payment record with the $720 commission payout',
      plain: 'Quotes, commission deductions and sales targets are limited to their own rep and office roles. The payment record, which holds the payments and the commission payouts, is readable by anyone with a login to the app, whatever their role — including a subcontractor or installer account.',
      why: 'Any rep (or anyone with a login, whatever their role) can see what other reps are paid and what customers have paid.',
      see: 'Signed in as another rep, the payment record of Rep 1\'s job is readable.',
      impact: 'Anyone with a login to the app, whatever their role (reps and subcontractors included), can read any job’s payment record: what the customer paid and what the rep was paid in commission. This is a pay and privacy leak.',
      reproduce: [
        'A sold job of rep1 with Payment 1 verified and a $720 commission payout recorded.',
        'Log in as rep2.',
        '(developer) In the browser, use the app’s data client to read the QuoteReport (payment record) of rep1’s job.',
        'It comes back with commission_paid_1 = 720 and the payment amounts; reading rep1’s Quote or commission deduction is refused.',
      ],
      register: ['S13'],
      async run(t) {
        const { q, r } = await newJob(t, {}, { payment_1_verified: true, payment_1_date: day(-3), commission_paid_1: 720 });
        const ded = await t.svc().CommissionDeduction.create({ rep_email: 'rep1@example.com', rep_name: 'Test Rep One', quote_id: q.id, quote_number: q.quote_number, amount: 150, reason_code: 'Admin Fee' });
        const tgt = await t.svc().SalesTarget.create({ rep_email: 'rep1@example.com', rep_name: 'Test Rep One', target_amount: 500000 });
        const reads = [];
        for (const [entity, id, label] of [['Quote', q.id, 'Quote'], ['QuoteReport', r.id, 'Payment record'], ['CommissionDeduction', ded.id, 'Commission deduction'], ['SalesTarget', tgt.id, 'Sales target']]) {
          const rec = await t.get(entity, id);
          const ok = await allows(t, 'rep2@example.com', 'user', entity, 'read', rec);
          reads.push({ label, seen: ok ? 'yes' : 'no', detail: ok ? (entity === 'QuoteReport' ? `readable: commission paid ${usd(rec.commission_paid_1)}, deposit ${usd(rec.payment_1_amount)} verified` : 'readable') : 'refused by the rule' });
        }
        const reportSeen = reads[1].seen === 'yes';
        const othersHidden = reads[0].seen === 'no' && reads[2].seen === 'no' && reads[3].seen === 'no';
        return t.result({
          result: reportSeen ? t.YES : t.NO,
          steps: [
            'A fake job of rep1@example.com: deposit verified, $720 commission payout recorded; a $150 admin-fee deduction and a sales target for rep1.',
            'rep2@example.com (another Ontario rep) reads each record through the app\'s normal data access.',
          ],
          expected: 'rep2 sees none of rep1\'s records.',
          observed: reads.map((x) => `${x.label}: ${x.detail}`).join('; ') + '.',
          code: {
            says: 'The Quote, CommissionDeduction and SalesTarget rules limit reading to the record\'s own rep and office roles (works). The QuoteReport rule is "read: true" (anyone signed in).',
            excerpts: [snip(t, QR, /"rls"/, 0, 4, 'Payment record: anyone may read')],
          },
          table: { title: 'What rep2 can read of rep1\'s job', columns: [['label', 'Record'], ['seen', 'Readable'], ['detail', 'What came back']], rows: reads, highlight: ['seen'] },
          where: `${QR}:${lineNo(t, QR, /"rls"/)}`,
          related: othersHidden ? 'S13 (the quote, deduction and target rules work).' : 'S13.',
          note: 'The lab applies the entity data rules from the repo; Base44\'s own enforcement needs a live check.',
        });
      },
    },
    {
      id: 'F11', area: 'Subcontractor payables', title: 'A sales rep can pull the full subcontractor payables list, including other reps\' jobs',
      plain: 'The payables function is meant for finance and operations roles, but its role check also lets through the plain "user" role that sales reps have. A rep gets every subcontractor\'s amounts owed and paid, with customer names and job totals.',
      why: 'Subcontractor costs and margins are visible to every sales rep.',
      see: 'Finance Hub, Subcontractor Payments loads for a rep (if the page itself lets them in).',
      impact: 'Every sales rep can download what the company pays each subcontractor, job by job, with customer names and job totals. Costs and margins are exposed to the whole sales team.',
      reproduce: [
        'A sold job of rep2 starting in 10 days with a $1,200 plumbing scope assigned to a plumbing subcontractor.',
        'Log in as rep1 (sales rep).',
        'Open Subcontractor Payments, or (developer) call getSubcontractorPayables with an empty payload.',
        'The reply lists the plumber, $1,200 owed, rep2’s customer and the job total. A subcontractor login is refused.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        await plumbingJob(t, { sales_rep_email: 'rep2@example.com', sales_rep_name: 'Test Rep Two' });
        const byRep = await t.callAs('rep1@example.com', 'getSubcontractorPayables', {}, 'user');
        const bySub = await t.callAs('sub.lab@example.test', 'getSubcontractorPayables', {}, 'subcontractor');
        const row = byRep.json?.rows?.[0];
        const job = row?.jobs?.[0];
        const leaked = byRep.status === 200 && !!row;
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            'A fake Sold job of rep2@example.com, start date in 10 days, plumbing scope $1,200 assigned to EXAMPLE PLUMBING LTD.',
            'rep1@example.com (sales rep, role "user") calls getSubcontractorPayables.',
            'For comparison, sub.lab@example.test with the "subcontractor" role calls it.',
          ],
          expected: 'Both refused (403); only admin, finance, contract admin, data admin and operations manager.',
          observed: `rep1: HTTP ${byRep.status}${row ? `, ${byRep.json.rows.length} subcontractor(s); first: ${row.name}, owed ${usd(row.totalOwed)}, job ${job?.quoteNumber} for ${job?.customerName}, job total ${usd(job?.jobTotal)}` : ''}. Subcontractor login: HTTP ${bySub.status}.`,
          code: {
            says: 'The check refuses a caller only when the role is not in the allowed list AND is not "user". Sales reps have role "user", so they pass.',
            excerpts: [snip(t, PAYABLES, /const ALLOWED_ROLES = /, 1, 3, 'Allowed roles'), snip(t, PAYABLES, /if \(!ALLOWED_ROLES\.includes\(user\.role\) && user\.role !== 'user'\)/, 3, 2, '"user" let through')],
          },
          table: row ? { title: 'What rep1 received', columns: [['name', 'Subcontractor'], ['quoteNumber', 'Job'], ['customerName', 'Customer'], ['amount', 'Trade cost'], ['jobTotal', 'Job total']], rows: [{ name: row.name, quoteNumber: job?.quoteNumber, customerName: job?.customerName, amount: usd(job?.amount), jobTotal: usd(job?.jobTotal) }], highlight: ['amount', 'jobTotal'] } : undefined,
          where: `${PAYABLES}:${lineNo(t, PAYABLES, /user\.role !== 'user'/)}`,
          related: 'New (similar to NEW-ADM-3 for Reporting).',
          note: 'Whether the Finance Hub page itself is hidden from reps was not checked; the function answers any rep who calls it.',
        });
      },
    },
    {
      id: 'F12', area: 'Subcontractor payables', title: 'A job marked "Sold Paid in Full" shows its plumber as Paid $1,200 with no payout recorded',
      plain: 'Subcontractor payables treat a job as settled when the customer has paid in full, whether or not any payout to the subcontractor was recorded.',
      why: 'Finance can believe a subcontractor was paid when nothing was released; the $1,200 owed vanishes from the payables list.',
      see: 'Finance Hub, Subcontractor Payments: EXAMPLE PLUMBING LTD shows Paid, balance $0.00.',
      impact: 'Finance believes a subcontractor was paid when nothing was released: the $1,200 owed disappears from payables, so the sub goes unpaid or a payment dispute follows.',
      reproduce: [
        'A job with a start date and a $1,200 plumbing scope assigned to a plumber; no subcontractor payout recorded.',
        'Set the job status to "Sold Paid in Full" (the customer has paid).',
        'Log in as finance, open Finance Hub, Subcontractor Payments.',
        'The plumber shows Paid, balance $0.00, although no payout exists.',
      ],
      register: ['M23'],
      async run(t) {
        await plumbingJob(t, { status: 'Sold Paid in Full' });
        const res = await t.callAs(FIN, 'getSubcontractorPayables', {}, 'finance');
        const row = res.json?.rows?.[0];
        const job = row?.jobs?.[0];
        const payouts = (await t.all('SubcontractorPayout')).length;
        const wrong = row && row.status === 'Paid' && cents(job?.paid) === 120000 && payouts === 0;
        return t.result({
          result: wrong ? t.YES : t.NO,
          steps: [
            'A fake job, status "Sold Paid in Full", start date in 10 days, plumbing scope $1,200 assigned to EXAMPLE PLUMBING LTD; no subcontractor payout recorded.',
            `${FIN} loads subcontractor payables (getSubcontractorPayables).`,
          ],
          expected: 'EXAMPLE PLUMBING LTD: owed $1,200.00, paid $0.00, Pending.',
          observed: row ? `${row.name}: status ${row.status}, paid ${usd(row.totalPaid)}, owed ${usd(row.totalOwed)}; job paid ${usd(job?.paid)}, recorded payouts ${usd(job?.recordedPayout)}. Payout records in the database: ${payouts}.` : `HTTP ${res.status}, no rows: ${JSON.stringify(res.json).slice(0, 200)}`,
          code: {
            says: 'isPaid is true when every document of the job is "Sold Paid in Full" (a customer payment status). Then the paid amount is set to the full trade cost instead of the recorded payouts.',
            excerpts: [snip(t, PAYABLES, /const isPaid = jobGroup\.every/, 4, 0, 'Customer paid in full'), snip(t, PAYABLES, /const paidAmount = isPaid \? amount/, 3, 3, 'Counts as subcontractor paid')],
          },
          table: row ? { title: 'Payables row', columns: [['name', 'Subcontractor'], ['amount', 'Trade cost'], ['recorded', 'Payouts recorded'], ['paid', 'Shown paid'], ['status', 'Status']], rows: [{ name: row.name, amount: usd(job?.amount), recorded: usd(job?.recordedPayout), paid: usd(job?.paid), status: row.status }], highlight: ['recorded', 'paid', 'status'] } : undefined,
          where: `${PAYABLES}:${lineNo(t, PAYABLES, /const isPaid = jobGroup\.every/)}; ${PAYABLES}:${lineNo(t, PAYABLES, /const paidAmount = isPaid/)}`,
          related: 'M23.',
        });
      },
    },
  ],
};
