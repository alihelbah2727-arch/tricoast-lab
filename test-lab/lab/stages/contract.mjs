// Stage 3: Sold & Contract. Test cases run the app's real backend functions on
// fake data in the local test database. See lab/kit.mjs for the helpers.

const LOCK = 'base44/functions/lockContractValue/entry.ts';
const LOCKLIB = 'base44/shared/contractLock.ts';
const ENFORCE = 'base44/functions/enforceContractValueLock/entry.ts';
const CORRECT = 'base44/functions/correctContractValue/entry.ts';
const PAY = 'base44/functions/autoPopulatePayments/entry.ts';
const SOLDMAIL = 'base44/functions/notifyQuoteSold/entry.ts';
const SIGN = 'base44/functions/submitCustomerSignature/entry.ts';
const LEADSYNC = 'base44/functions/syncLeadContactToQuotes/entry.ts';
const LEADSOLD = 'base44/functions/syncLeadStatusOnQuoteSold/entry.ts';
const RECON = 'base44/functions/reconcileContractValueLocks/entry.ts';
const QB = 'src/pages/QuoteBuilder.jsx';
const PANEL = 'src/components/quote/ContractValueLockPanel.jsx';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const usd = (n) => (n == null || n === '' ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const today = () => new Date().toISOString().slice(0, 10);
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/**
 * The lab runs with no Resend key, and notifyQuoteSold silently skips every
 * email when the key is missing. On live the key exists, so for one call we give
 * it a placeholder key. Sending stays blocked and recorded as usual.
 */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** A fake quote for PAT EXAMPLE (store 7001, rep1). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

/** Mark the quote Sold and fire the lock automation (its condition applies: Sold and not locked yet). */
async function sellAndLock(t, q, extra = {}) {
  const sold = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: today(), ...extra });
  const f = await t.fire('Lock Contract Value on Sold or Signed', { entity_id: q.id, data: sold, type: 'update' });
  return { sold, run: f.runs[0] || {} };
}
const locksOf = async (t, qid) => (await t.all('ContractValueLock')).filter((l) => l.quote_id === qid);

export default {
  key: 'contract', order: 3, name: 'Sold & Contract',
  blurb: 'A quote is marked Sold or signed by the customer. The app freezes the agreed price (contract value lock), sends the signed contract, and starts the job.',
  appPath: '/quotes',
  cases: [
    {
      id: 'C01', area: 'Contract value lock', title: 'Marking a quote Sold freezes its contract value',
      plain: 'When a quote is marked Sold, an automation takes a snapshot of the agreed price and scope, and marks the quote as locked so the price cannot drift later.',
      why: 'The locked value is what the customer agreed to pay. Commission and payments are based on it.',
      see: 'Open the quote: it shows the contract value as locked, with the total at the time it was sold.',
      impact: 'If the price is not frozen when a job is sold, later edits can silently change what the customer is billed, what the rep is paid in commission and what finance reconciles against. Here it works: the sold price is frozen.',
      reproduce: [
        'In the app, open a quote with a total (e.g. $22,600) that is not yet sold.',
        'Mark it Sold (status Sold, sold date today) and save.',
        'Wait for the "Lock Contract Value on Sold or Signed" automation to run (a few seconds on Base44).',
        'Open the quote again: the Contract Value panel shows "Locked" with the $22,600 total and trigger "sold".',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const quote = await e.Quote.create({
          quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', region: 'Ontario',
          store_number: '7001', status: 'Draft', subtotal: 20000, tax_amount: 2600, total: 22600,
        });
        const sold = await e.Quote.update(quote.id, { status: 'Sold', sold_date: new Date().toISOString().slice(0, 10) });
        const wf = t.workflow('Lock Contract Value on Sold or Signed');
        const fired = await t.fire('Lock Contract Value on Sold or Signed', { entity_id: quote.id, data: sold, type: 'update' });
        const after = await t.get('Quote', quote.id);
        const locks = (await t.all('ContractValueLock')).filter((l) => l.quote_id === quote.id);
        const run = fired.runs[0] || {};
        const ok = after?.contract_value_locked === true && locks.length === 1 && Number(locks[0]?.original?.total) === 22600;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake quote for $22,600 (subtotal $20,000 + tax $2,600).',
            'The quote is marked Sold.',
            `The automation "${wf.name}" fires (its condition: quote is Sold or signed and not already locked), calling ${run.function_name}.`,
          ],
          expected: 'One contract value lock with the $22,600 total, and the quote marked as locked.',
          observed: `${run.function_name} answered HTTP ${run.status}: ${JSON.stringify(run.json).slice(0, 200)}. Locks for this quote: ${locks.length}${locks[0] ? ` (total ${locks[0].original?.total}, trigger "${locks[0].locked_trigger}")` : ''}. Quote contract_value_locked = ${after?.contract_value_locked ?? '(not set)'}.`,
          code: {
            says: 'The function finds the quote, checks it is Sold or signed (eligibleForLock), and if no lock exists yet, saves a snapshot of the totals and scope and sets the quote\'s lock flags. If a lock already exists it never replaces it.',
            excerpts: [
              t.codeAt(LOCK, t.findLines(LOCK, /const existing = locks && locks\[0\]/)[0], t.findLines(LOCK, /const existing = locks && locks\[0\]/)[0] + 20, 'An existing lock is never replaced'),
              t.codeAt(LOCKLIB, t.findLines(LOCKLIB, /export function eligibleForLock/)[0], t.findLines(LOCKLIB, /export function eligibleForLock/)[0] + 10, 'What counts as Sold or signed'),
            ],
          },
          table: {
            title: 'Contract value locks in the test database',
            columns: [['quote_number', 'Quote'], ['status_at_lock', 'Status at lock'], ['locked_trigger', 'Trigger'], ['total', 'Locked total'], ['locked_by', 'Locked by']],
            rows: locks.map((l) => ({ ...l, total: l.original?.total })),
            highlight: ['total'],
          },
          where: `${LOCK}; ${wf.file}`,
          related: ok ? 'No issue.' : 'New.',
          evidence: { function_response: run.json, quote_flags: t.pick(after, ['status', 'contract_value_locked', 'contract_value_lock_id', 'contract_locked_at']) },
        });
      },
    },
    {
      id: 'C02', area: 'Contract value lock', title: 'A later save changes the total of a sold job: the locked price is put back',
      plain: 'After a job is sold, a save (a line-item edit, a formula, an automation) writes a different total on the quote. A second automation notices and restores the locked price.',
      why: 'The customer signed for a fixed price. Commission, payments and the contract must not drift when something is saved after the sale.',
      see: 'Open the sold quote: the total still shows the locked amount, and the activity log has a "lock enforced" entry.',
      impact: 'If this restore stopped working, any save after the sale (a line edit, a formula, an automation) could silently change what the customer is billed and what commission is paid. Here it works, with a few seconds where the wrong total is visible.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a sold, locked quote (e.g. $22,600).',
        'Change something that recalculates the total (e.g. a line price) so the quote saves with a different total, such as $25,000.12.',
        'Wait a few seconds for the "Enforce Contract Value Lock" automation, then reload the quote.',
        'The total is back to $22,600 and the activity log has a "contract value lock enforced" entry.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t);
        await sellAndLock(t, q);
        const before = await t.get('Quote', q.id);
        const drifted = await e.Quote.update(q.id, { subtotal: 22124, tax_amount: 2876.12, total: 25000.12 });
        const wf = t.workflow('Enforce Contract Value Lock');
        // Condition: quote is locked and total/subtotal/tax (etc.) were among the changed fields. Both are true here.
        const fired = await t.fire('Enforce Contract Value Lock', { entity_id: q.id, data: drifted, old_data: before, type: 'update' });
        const run = fired.runs[0] || {};
        const after = await t.get('Quote', q.id);
        const logs = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id && l.action === 'contract_value_lock_enforced');
        const ok = Number(after.total) === 22600 && Number(after.subtotal) === 20000 && Number(after.tax_amount) === 2600;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake quote for $22,600 is marked Sold; the lock automation freezes $22,600.',
            'A later save writes a new total of $25,000.12 (subtotal $22,124, tax $2,876.12) onto the sold quote.',
            `The automation "${wf.name}" fires (its condition: the quote is locked and a money field changed), calling ${run.function_name}.`,
          ],
          expected: 'The quote goes back to the locked $22,600 and the restore is logged.',
          observed: `${run.function_name} answered HTTP ${run.status}: restored = ${run.json?.restored}, changed fields = ${(run.json?.changed_fields || []).join(', ') || '(none)'}. Quote total after: ${usd(after.total)} (subtotal ${usd(after.subtotal)}, tax ${usd(after.tax_amount)}). Activity log entries for the restore: ${logs.length}${logs[0] ? ` ("${logs[0].description}")` : ''}.`,
          code: {
            says: 'The function compares the quote\'s money fields with the lock\'s snapshot. If any differ, it writes the snapshot values back onto the quote and adds an activity-log entry. It never recalculates the price.',
            excerpts: [snip(t, ENFORCE, /const drift = valueDrift\(quote, lock\)/, 0, 15, 'Drift found: write the locked values back')],
          },
          table: {
            title: 'Quote money fields',
            columns: [['moment', 'Moment'], ['subtotal', 'Subtotal'], ['tax_amount', 'Tax'], ['total', 'Total']],
            rows: [
              { moment: 'Locked at Sold', ...t.pick(before, ['subtotal', 'tax_amount', 'total']) },
              { moment: 'After the later save', ...t.pick(drifted, ['subtotal', 'tax_amount', 'total']) },
              { moment: 'After the automation', ...t.pick(after, ['subtotal', 'tax_amount', 'total']) },
            ],
            highlight: ['total'],
          },
          where: `${ENFORCE}:${lineNo(t, ENFORCE, /const drift = valueDrift/)}; ${wf.file}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'On Base44 this restore happens a moment after the bad save, so for a few seconds the wrong total is visible (and any automation that reads it in that window sees it).',
          evidence: { function_response: run.json },
        });
      },
    },
    {
      id: 'C03', area: 'Contract value lock', title: 'The lock automation runs twice at the same moment: does the job get two locks?',
      plain: 'If the lock automation runs twice at almost the same time (two quick saves of a sold quote), each run checks "is there a lock yet?", both see none, and both create one.',
      why: 'One job should have exactly one agreed price. With two locks, which one counts depends on which the database returns first.',
      see: 'As admin, open the app\'s data view for contract value locks (Data > ContractValueLock) and filter by the quote: two locks for the same job.',
      impact: 'A job with two locks has two "agreed prices"; which one commission, payments and finance use depends on database order. If the two differ, the customer can be billed or the rep paid on the wrong price.',
      reproduce: [
        '(developer) Make a quote Sent with a $22,600 total, then set it to Sold.',
        '(developer) Fire the "Lock Contract Value on Sold or Signed" automation twice at the same moment (two parallel calls to lockContractValue with the same quote id), as happens after two quick saves.',
        'In the app as admin, open Data > ContractValueLock and filter by the quote: count the lock records (should be exactly one).',
      ],
      register: ['D15', 'D32'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t);
        const sold = await e.Quote.update(q.id, { status: 'Sold', sold_date: today() });
        const wf = t.workflow('Lock Contract Value on Sold or Signed');
        const [a, b] = await Promise.all([
          t.fire('Lock Contract Value on Sold or Signed', { entity_id: q.id, data: sold, type: 'update' }),
          t.fire('Lock Contract Value on Sold or Signed', { entity_id: q.id, data: sold, type: 'update' }),
        ]);
        const locks = await locksOf(t, q.id);
        const after = await t.get('Quote', q.id);
        const dup = locks.length > 1;
        return t.result({
          result: dup ? t.YES : t.LIVE,
          steps: [
            'A fake $22,600 quote is marked Sold.',
            `The automation "${wf.name}" fires twice at the same moment (as after two quick saves; its condition applies to both because the quote is not locked yet).`,
          ],
          expected: 'Exactly one contract value lock for the job.',
          observed: `First run: ${JSON.stringify(a.runs[0]?.json)}. Second run: ${JSON.stringify(b.runs[0]?.json)}. Locks for this quote: ${locks.length}. The quote points at lock ${after.contract_value_lock_id === locks[0]?.id ? 'the first' : after.contract_value_lock_id === locks[1]?.id ? 'the second' : '(none)'} one.`,
          code: {
            says: 'The function reads the existing locks, and only if there are none does it build and create a new one. There is nothing that stops a second run from doing the same in between, so two runs that start together both create a lock.',
            excerpts: [
              snip(t, LOCK, /const \[quote, locks\] = await Promise\.all/, 0, 8, 'Read: is there a lock already?'),
              snip(t, LOCK, /const lock = await base44\.asServiceRole\.entities\.ContractValueLock\.create/, 0, 1, '...then create one (no guard against a parallel run)'),
            ],
          },
          table: {
            title: 'Contract value locks for this quote',
            columns: [['id', 'Lock id'], ['quote_number', 'Quote'], ['locked_trigger', 'Trigger'], ['total', 'Locked total'], ['locked_at', 'Locked at']],
            rows: locks.map((l) => ({ ...l, total: l.original?.total })),
            highlight: ['id'],
          },
          where: `${LOCK}:${lineNo(t, LOCK, /const existing = locks && locks\[0\]/)},${lineNo(t, LOCK, /ContractValueLock\.create/)}`,
          related: dup ? 'D15, D32' : 'D15 (not reproduced here)',
          note: dup ? 'Here both runs saw the same quote, so both locks hold the same total. D15 describes the worse case: a save between the two runs gives two locks with different totals.' : 'In the lab the two runs did not overlap (the second found the first lock and did nothing), so only one lock was made. The code has no guard against overlap; whether two Base44 automation runs can overlap this closely can only be checked live.',
          evidence: { runs: [a.runs[0]?.json, b.runs[0]?.json] },
        });
      },
    },
    {
      id: 'C04', area: 'Contract value lock', title: 'A sold job whose lines do not match its total: the "difference" shown includes the tax',
      plain: 'When a job is locked, the app checks the line items against the recorded total. If they disagree it flags the job for review and shows a difference. That difference compares lines without tax to the total with tax.',
      why: 'Finance uses the flag and the difference to decide what to correct. A difference inflated by the tax points them at the wrong amount.',
      see: 'Contract Value panel on the quote: the amber "Flagged for review" box with "difference ...".',
      impact: 'Finance sees every flagged job as out by at least the tax amount, so they chase the wrong difference or ignore real ones. On a $22,600 job missing $1,000 of lines, the panel says $3,600.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173. Have a quote with service total $20,000, tax $2,600, total $22,600, whose service lines add up to only $19,000.',
        'Mark it Sold and wait for the lock automation.',
        'Open the quote\'s Contract Value panel: it is "Flagged for review" with a difference of $3,600 instead of $1,000.',
      ],
      register: ['M31'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t, { service_total: 20000 });
        await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'TUB REMOVAL', service_type: 'Demolition', quantity: 1, unit_price: 4000, total_price: 4000 });
        await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'TILE WALLS', service_type: 'Tile', quantity: 1, unit_price: 15000, total_price: 15000 });
        const { run } = await sellAndLock(t, q);
        const [lock] = await locksOf(t, q.id);
        const realGap = 20000 - 19000;
        const shown = Number(lock?.mismatch_amount);
        const taxIn = Math.abs(shown - (realGap + 2600)) < 0.01;
        return t.result({
          result: !lock ? t.INFO : taxIn ? t.YES : t.NO,
          steps: [
            'A fake quote: recorded service total $20,000, subtotal $20,000, tax $2,600, total $22,600.',
            'Its service lines add up to $19,000 ($4,000 + $15,000), so $1,000 of service is missing from the lines.',
            'The quote is marked Sold and the lock automation fires (condition applies: Sold, not locked).',
          ],
          expected: 'The job is flagged for review with a difference of $1,000 (the missing service).',
          observed: `Lock status "${lock?.reconciliation_status}", note "${lock?.reconciliation_notes}". Line-sum estimate ${usd(lock?.recalculated_total)}, difference stored and shown: ${usd(lock?.mismatch_amount)}. That is $1,000 plus the $2,600 tax. (lockContractValue answered HTTP ${run.status}.)`,
          code: {
            says: 'The estimate adds the lines and surcharges without tax, but the difference subtracts it from the total with tax. So every lock stores a difference that is at least the tax; the panel shows it whenever the job is flagged.',
            excerpts: [
              snip(t, LOCKLIB, /const recalculated = money\(serviceSum/, 0, 13, 'Estimate without tax, difference against the total with tax'),
              snip(t, PANEL, /line-sum estimate/, 0, 1, 'What the panel shows'),
            ],
          },
          table: {
            title: 'Lock check',
            columns: [['recorded_total', 'Recorded total'], ['tax', 'Tax'], ['recalculated_total', 'Line-sum estimate'], ['mismatch_amount', 'Difference shown'], ['real', 'Real gap']],
            rows: [{ recorded_total: lock?.original?.total, tax: lock?.original?.tax_amount, recalculated_total: lock?.recalculated_total, mismatch_amount: lock?.mismatch_amount, real: realGap }],
            highlight: ['mismatch_amount'],
          },
          where: `${LOCKLIB}:${lineNo(t, LOCKLIB, /const recalculated = money/)}-${lineNo(t, LOCKLIB, /mismatch_amount: money/)}; ${PANEL}:${lineNo(t, PANEL, /line-sum estimate/)}`,
          related: 'M31',
          evidence: { lock: t.pick(lock, ['reconciliation_status', 'reconciliation_notes', 'recalculated_total', 'mismatch_amount', 'original']) },
        });
      },
    },
    {
      id: 'C05', area: 'Contract value lock', title: 'A rep cannot lock a price, but anyone on the internet with no login can, under any name',
      plain: 'The lock function refuses a signed-in sales rep. A request from anyone on the internet with no login at all is let through, and the "locked by" name is taken from the request.',
      why: 'The lock is the audit record of the agreed price. Anyone on the internet who knows a quote id — no login needed — can create it and put any staff member’s name on it.',
      see: 'Contract Value panel: "Locked by" shows the name sent in the request.',
      impact: 'Anyone on the internet who knows a quote id — no login needed (check on live that Base44 lets this through without a login) — can create the official price lock for it, under any staff name. The audit record of the agreed price can then not be trusted in a dispute or a commission question.',
      reproduce: [
        '(developer) Have a sold quote with no lock yet.',
        '(developer) Signed in as a sales rep, call lockContractValue with the quote id: refused (correct).',
        '(developer) With no login at all, call lockContractValue with the quote id and actor_name = "FAKE OWNER": accepted.',
        'In the app as admin, open the quote\'s Contract Value panel: "Locked by FAKE OWNER".',
      ],
      register: ['D32', 'S10'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t);
        await e.Quote.update(q.id, { status: 'Sold', sold_date: today() });
        const rep = await t.callAs('rep1@example.com', 'lockContractValue', { quote_id: q.id }, 'user');
        const anon = await t.call('lockContractValue', { quote_id: q.id, actor_email: 'owner.fake@example.test', actor_name: 'FAKE OWNER' });
        const [lock] = await locksOf(t, q.id);
        const forged = !!lock && lock.locked_by === 'owner.fake@example.test';
        return t.result({
          result: forged ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote is marked Sold (the automation is not fired, so it has no lock yet).',
            'rep1 (role "user") calls lockContractValue for the quote.',
            'A call with no login calls lockContractValue for the same quote, naming "FAKE OWNER <owner.fake@example.test>" as the person locking it.',
          ],
          expected: 'Both calls refused: only admin, finance or contract admin (or the automation itself) may lock, and the "locked by" name must come from the login.',
          observed: `rep1: HTTP ${rep.status} ${JSON.stringify(rep.json)}. No login: HTTP ${anon.status} ${JSON.stringify(anon.json).slice(0, 160)}. Lock record: ${lock ? `locked_by "${lock.locked_by}", locked_by_name "${lock.locked_by_name}", total ${usd(lock.original?.total)}` : 'none'}.`,
          code: {
            says: 'The role check runs only when there is a logged-in user ("if (user && ...)"), so no login skips it. The "locked by" name is then taken from actor_email/actor_name in the request body before the login is consulted.',
            excerpts: [
              snip(t, LOCK, /if \(user && !LOCK_ROLES\.includes/, 0, 2, 'Role check only for logged-in callers'),
              snip(t, LOCK, /const actorEmail = body\.actor_email/, 0, 1, 'Audit name taken from the request'),
            ],
          },
          table: {
            title: 'Lock created',
            columns: [['quote_number', 'Quote'], ['locked_by', 'Locked by'], ['locked_by_name', 'Name'], ['locked_trigger', 'Trigger'], ['total', 'Total']],
            rows: lock ? [{ ...lock, total: lock.original?.total }] : [],
            highlight: ['locked_by', 'locked_by_name'],
          },
          where: `${LOCK}:${lineNo(t, LOCK, /if \(user && !LOCK_ROLES/)},${lineNo(t, LOCK, /const actorEmail = body\.actor_email/)}`,
          related: 'D32, S10',
          note: 'The no-login path exists on purpose, for the automation. On Base44 the function URL is reachable from the internet, so the automation path is also the outsider path. The same pattern is in enforceContractValueLock.',
          evidence: { rep: rep.json, anonymous: anon.json },
        });
      },
    },
    {
      id: 'C06', area: 'Contract value correction', title: 'An approved price correction does not change the payment schedule',
      plain: 'A rep is refused; finance corrects a sold job from $20,000 to $18,000 with a reason. The lock and the quote follow, but the 40/40/20 payment amounts stay based on $20,000.',
      why: 'The customer would be billed $20,000 in instalments for an $18,000 job unless finance fixes each payment by hand.',
      see: 'Quote > Payment summary: P1/P2/P3 still $8,000 / $8,000 / $4,000 after the correction.',
      impact: 'After finance corrects a sold job\'s price, the customer is still asked for instalments on the old price (here $20,000 instead of $18,000), unless finance edits each payment by hand. Overcharging a customer or undercollecting are both possible.',
      reproduce: [
        'Log in as finance at http://127.0.0.1:5173 and open a sold job with total $20,000 and payments $8,000 / $8,000 / $4,000.',
        'In the Contract Value panel, correct the value to $18,000 with a reason and save (a rep trying the same is refused).',
        'Open Payment Summary for the job: the three payments are still $8,000 / $8,000 / $4,000.',
      ],
      register: ['NEW-JRN-5'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t, { subtotal: 17699.12, tax_amount: 2300.88, total: 20000 });
        const { sold } = await sellAndLock(t, q);
        const lockedQ = await t.get('Quote', q.id);
        // "Auto-populate Payment Amounts on Sold" (condition: status is Sold) fires on the Sold save.
        const pay1 = await t.fire('Auto-populate Payment Amounts on Sold', { entity_id: q.id, data: lockedQ, old_data: q, type: 'update' });
        const repTry = await t.callAs('rep1@example.com', 'correctContractValue', { quote_id: q.id, reason: 'Customer negotiated a discount', values: { total: 18000 } }, 'user');
        const fin = await t.callAs('finance1@example.test', 'correctContractValue', { quote_id: q.id, reason: 'Customer negotiated a $2,000 discount', values: { subtotal: 15929.20, tax_amount: 2070.80, total: 18000 } }, 'finance');
        const corrected = await t.get('Quote', q.id);
        // The correction saves the quote; it is still Sold, so the payment automation fires again, and the lock enforcer (total changed, locked) too.
        const pay2 = await t.fire('Auto-populate Payment Amounts on Sold', { entity_id: q.id, data: corrected, old_data: lockedQ, type: 'update' });
        const enf = await t.fire('Enforce Contract Value Lock', { entity_id: q.id, data: corrected, old_data: lockedQ, type: 'update' });
        const after = await t.get('Quote', q.id);
        const [lock] = await locksOf(t, q.id);
        const [rep] = (await t.all('QuoteReport')).filter((r) => r.quote_id === q.id);
        const sum = [rep?.payment_1_amount, rep?.payment_2_amount, rep?.payment_3_amount].reduce((s, v) => s + Number(v || 0), 0);
        const stale = Number(after.total) === 18000 && Math.abs(sum - 20000) < 0.01;
        return t.result({
          result: stale ? t.YES : (Math.abs(sum - Number(after.total)) < 0.01 ? t.NO : t.INFO),
          steps: [
            `A fake $20,000 quote is marked Sold; the lock automation freezes $20,000 and "Auto-populate Payment Amounts on Sold" fires (${pay1.runs[0]?.json?.populated ? 'creates' : 'does not create'} P1/P2/P3).`,
            'rep1 (role "user") tries to correct the locked value to $18,000.',
            'finance1 (role "finance") corrects it to $18,000 with the reason "Customer negotiated a $2,000 discount".',
            'The corrected quote save fires the payment automation and the lock enforcer again (both conditions apply: Sold, locked, total changed).',
          ],
          expected: 'The rep is refused. After the finance correction the lock, the quote and the payment schedule all reflect $18,000 (P1/P2/P3 $7,200 / $7,200 / $3,600).',
          observed: `rep1: HTTP ${repTry.status} (${repTry.json?.error}). finance1: HTTP ${fin.status}, corrections recorded: ${lock?.correction_count}. Lock total ${usd(lock?.original?.total)}, quote total ${usd(after.total)} (enforcer: restored = ${enf.runs[0]?.json?.restored}). Payment automation after the correction: "${pay2.runs[0]?.json?.skipped || 'populated'}". Payments: P1 ${usd(rep?.payment_1_amount)}, P2 ${usd(rep?.payment_2_amount)}, P3 ${usd(rep?.payment_3_amount)} = ${usd(sum)}.`,
          code: {
            says: 'The correction writes the new value on the lock and on the quote only. The payment automation fills P1/P2/P3 only while all three are still zero, so once they are set at Sold they never follow a correction.',
            excerpts: [
              snip(t, CORRECT, /const patch = frozenValuePatch\(corrected\)/, 0, 1, 'Correction updates the quote only'),
              snip(t, PAY, /const amountsUnset = /, 0, 8, 'Payments are filled only while they are all zero'),
            ],
          },
          table: {
            title: 'After the correction',
            columns: [['what', 'Record'], ['total', 'Total'], ['p1', 'P1'], ['p2', 'P2'], ['p3', 'P3']],
            rows: [
              { what: 'Contract value lock', total: lock?.original?.total },
              { what: 'Quote', total: after.total },
              { what: 'Payment schedule (QuoteReport)', total: sum, p1: rep?.payment_1_amount, p2: rep?.payment_2_amount, p3: rep?.payment_3_amount },
            ],
            highlight: ['p1', 'p2', 'p3'],
          },
          where: `${CORRECT}:${lineNo(t, CORRECT, /const patch = frozenValuePatch/)}; ${PAY}:${lineNo(t, PAY, /const amountsUnset = /)}`,
          related: 'NEW-JRN-5',
          evidence: { rep_attempt: repTry.json, finance: t.pick(fin.json, ['corrected', 'original']), payments_after: pay2.runs[0]?.json, sold_status: sold.status },
        });
      },
    },
    {
      id: 'C07', area: 'Sold notifications', title: 'Anyone on the internet, with no login, can fake a "quote sold" event and get the customer email sent to their own address',
      plain: 'The sold-notification function accepts a posted event with no login. It trusts the customer email, rep email and status in that post, and uses the real quote id only to stamp the sale date and read the line items.',
      why: 'Anyone on the internet who knows a quote id — no login needed (not a staff member, not a customer — any stranger) — can make the company email "Contract Signed" (with the contract PDF) to any address, and mark an unsold quote with a sold date.',
      see: 'The quote shows a sold date although it was never sold.',
      impact: 'Anyone on the internet who knows a quote id, with no login (check on live that Base44 lets this through without a login), can make Tri Coast email a "Contract Signed" message with the customer\'s contract PDF to any address, and stamp a sold date on an unsold quote. Customer data leaks and sales reports show a sale that did not happen.',
      reproduce: [
        '(developer) Have a Sent (unsold) quote with line items.',
        '(developer) With no login, post to notifyQuoteSold an event that looks like "quote changed to Sold" for that quote id, with customer_email and sales_rep_email set to outsider@example.test.',
        'Check the email log: "Contract Signed" emails went to outsider@example.test.',
        'Open the quote in the app: it now has a sold date although it was never sold.',
      ],
      register: ['S6'],
      async run(t) {
        const q = await newQuote(t, { status: 'Sent' });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'TILE WALLS', service_type: 'Tile', quantity: 1, unit_price: 20000, total_price: 20000 });
        const m = await t.mark();
        const fake = {
          event: { type: 'update', entity_name: 'Quote', entity_id: q.id },
          data: { id: q.id, quote_number: q.quote_number, status: 'Sold', customer_name: 'PAT EXAMPLE', customer_email: 'outsider@example.test', sales_rep_email: 'outsider@example.test', customer_signature: 'data:image/png;base64,AAAA', total: 22600 },
          old_data: { status: 'Sent' },
        };
        const res = await withResendKey(t, () => t.call('notifyQuoteSold', fake));
        const d = await t.since(m);
        const after = await t.get('Quote', q.id);
        const toOutsider = d.emails.filter((x) => toList(x.to).includes('outsider@example.test'));
        const pdfCalls = d.outbox.filter((o) => /docraptor/i.test(o.name || ''));
        const leaked = toOutsider.length > 0;
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            'A real (fake-data) quote for PAT EXAMPLE, status Sent, not sold.',
            'With no login, a request is posted to notifyQuoteSold that looks like a "quote became Sold" event for that quote id, but with customer and rep email set to outsider@example.test.',
          ],
          expected: 'Refused: the function should only act on real events, re-read the quote from the database and use the stored addresses.',
          observed: `HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 160)}. Emails sent to outsider@example.test: ${toOutsider.length} (${toOutsider.map((x) => `"${x.subject}"`).join(', ') || 'none'}). Contract PDF builds attempted: ${pdfCalls.length}. The real quote is still "${after.status}" but now has sold date ${after.sold_date || '(none)'}.`,
          code: {
            says: 'There is no login or secret check. The function reads status and addresses from the posted "data" and only uses data.id to write the sold date and read line items. The customer email goes to data.customer_email; the rep email (with the signed-contract PDF) to data.sales_rep_email.',
            excerpts: [
              snip(t, SOLDMAIL, /const \{ event, data, old_data \} = await req\.json\(\)/, 0, 13, 'The posted event is trusted'),
              snip(t, SOLDMAIL, /const customerEmail = data\.customer_email/, 0, 1, 'Addresses come from the post'),
            ],
          },
          table: {
            title: 'Emails the app tried to send (blocked)',
            columns: [['to', 'To'], ['subject', 'Subject']],
            rows: d.emails.map((x) => ({ to: toList(x.to).join(', '), subject: x.subject })),
            highlight: ['to'],
          },
          where: `${SOLDMAIL}:${lineNo(t, SOLDMAIL, /const \{ event, data, old_data \}/)},${lineNo(t, SOLDMAIL, /const customerEmail = data\.customer_email/)},${lineNo(t, SOLDMAIL, /if \(salesRepEmail && contractAttachment\)/)}`,
          related: 'S6',
          note: 'The lab has no Resend key, so for this one call the test gives the function a placeholder key (as live has a real one). The PDF service (DocRaptor) is blocked locally, but the code still built an attachment from the blocked answer, which is why the rep-style "Contract Signed" email (sent only with a PDF) also went out. On live that PDF is the contract built from the real quote\'s line items.',
          evidence: { response: res.json, outbox: d.outbox.map((o) => o.name) },
        });
      },
    },
    {
      id: 'C08', area: 'Sold notifications', title: 'A quote is sold before an admin saved the "Quote Sold" rule: finance is not told',
      plain: 'When a quote becomes Sold, the app emails the customer, the rep and staff teams. Which teams are emailed comes from a notification rule. If the rule was never saved in Settings, no team gets the email.',
      why: 'Finance, scheduling and contract admins rely on this email to start the job. The settings screen shows the rule as on by default, so nobody knows it is silent.',
      see: 'Settings > Notification rules: "Quote Sold" looks on. Finance inbox: no sold email until the rule is saved once.',
      impact: 'On a new or reset system, finance, scheduling and contract admins get no "quote sold" email until an admin saves the rule once in Settings, so new jobs can wait unnoticed. The settings screen shows the rule as on, so nobody suspects it.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open Settings > Notification rules: "Quote Sold" shows as on, but has never been saved.',
        'Mark a test quote Sold.',
        'Check the email log: the customer and rep got emails, no staff team did.',
        'Save the "Quote Sold" rule once without changing it and sell another quote: now the teams are emailed.',
      ],
      register: ['NEW-B7'],
      async run(t) {
        const e = t.svc();
        await t.user('finance1@example.test', 'finance');
        await t.user('contract.admin@example.test', 'contract_admin');
        const wf = t.workflow('Notify Quote Sold');
        const fireSold = async (num) => {
          const q = await newQuote(t, { quote_number: num });
          const sold = await e.Quote.update(q.id, { status: 'Sold', sold_date: today() });
          const m = await t.mark();
          // Condition: status changed to Sold (old status Sent). Applies.
          const f = await withResendKey(t, () => t.fire('Notify Quote Sold', { entity_id: q.id, data: sold, old_data: q, type: 'update' }));
          const d = await t.since(m);
          return { run: f.runs[0] || {}, to: d.emails.flatMap((x) => toList(x.to)), emails: d.emails };
        };
        const first = await fireSold('Q-TEST-0001');
        await e.NotificationRule.create({ notification_key: 'quote_sold', label: 'Quote Sold', enabled: true, enabled_roles: ['scheduling', 'finance', 'contract_admin', 'sales_manager'] });
        const second = await fireSold('Q-TEST-0002');
        const staff = ['finance1@example.test', 'contract.admin@example.test'];
        const firstStaff = first.to.filter((x) => staff.includes(x));
        const secondStaff = second.to.filter((x) => staff.includes(x));
        const silent = firstStaff.length === 0 && secondStaff.length > 0;
        return t.result({
          result: silent ? t.YES : t.NO,
          steps: [
            'Test users finance1 (finance) and contract.admin (contract admin) exist. No "quote_sold" notification rule has been saved.',
            `Quote Q-TEST-0001 is marked Sold; the automation "${wf.name}" fires (condition applies: status changed to Sold).`,
            'The "Quote Sold" rule is saved once (on, for scheduling, finance, contract admin, sales managers).',
            'Quote Q-TEST-0002 is marked Sold; the automation fires again.',
          ],
          expected: 'Finance and contract admin are emailed about both sales (the code comment and the settings screen both say the default teams apply when no rule is saved).',
          observed: `Before the rule was saved: emails to ${first.to.join(', ') || 'nobody'}; staff emailed: ${firstStaff.join(', ') || 'none'}. After saving the rule: emails to ${second.to.join(', ') || 'nobody'}; staff emailed: ${secondStaff.join(', ') || 'none'}.`,
          code: {
            says: 'The default list of teams is only used when a saved rule exists but has no roles. When no rule exists at all, the list is empty, so only the customer (and the rep, if a contract PDF was built) are emailed.',
            excerpts: [snip(t, SOLDMAIL, /const rules = await base44\.asServiceRole\.entities\.NotificationRule\.filter/, 0, 5, 'No rule saved = no teams')],
          },
          table: {
            title: 'Who was emailed',
            columns: [['when', 'Sale'], ['to', 'Recipients']],
            rows: [{ when: 'Q-TEST-0001 (no rule saved)', to: first.to.join(', ') || 'nobody' }, { when: 'Q-TEST-0002 (rule saved once)', to: second.to.join(', ') || 'nobody' }],
            highlight: ['to'],
          },
          where: `${SOLDMAIL}:${lineNo(t, SOLDMAIL, /NotificationRule\.filter/)}-${lineNo(t, SOLDMAIL, /: \[\];/)}`,
          related: 'NEW-B7',
          note: 'The lab has no Resend key; for these calls the test gives the function a placeholder key, as live has a real one. Admins were left out of the saved rule in this test so that only test accounts appear.',
          evidence: { first: first.run.json, second: second.run.json },
        });
      },
    },
    {
      id: 'C09', area: 'Signed contract data', title: 'Editing the lead rewrites the customer name and blanks the phone on a signed contract',
      plain: 'When a lead\'s contact details are edited, an automation copies them onto every quote of that lead, including quotes the customer has already signed. An empty field on the lead empties it on the contract too.',
      why: 'A signed contract should keep the name and contact details the customer signed. Rewriting them breaks the record of the agreement, and a blank phone loses data.',
      see: 'Open the sold quote / signed contract after editing the lead: the new name and an empty phone.',
      impact: 'Editing a lead silently rewrites the customer name and wipes contact details on contracts the customer already signed. The signed record no longer matches what was agreed, and a blanked phone number is lost for scheduling and follow-up.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173. Have a lead with a sold, signed quote.',
        'Open the lead, change the customer name and clear the phone field, and save.',
        'Open the sold quote / signed contract: it shows the new name and an empty phone.',
      ],
      register: ['D34'],
      async run(t) {
        const e = t.svc();
        const lead = await e.Lead.create({ customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001', address: '1 EXAMPLE STREET', status: 'Sold', store_number: '7001' });
        const q = await newQuote(t, { lead_id: lead.id, status: 'Sold', sold_date: today(), customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: today(), customer_printed_name: 'PAT EXAMPLE', contract_value_locked: true });
        const before = await t.get('Quote', q.id);
        const edited = await e.Lead.update(lead.id, { customer_name: 'PATRICIA EXAMPLE-OTHER', phone: '' });
        const wf = t.workflow('Sync Lead Contact to Quotes');
        // Condition: customer_name or phone among the changed fields. Applies. The function requires a login; run as the automation service account.
        const f = await t.fire('Sync Lead Contact to Quotes', { entity_id: lead.id, data: edited, type: 'update', as: 'service' });
        const run = f.runs[0] || {};
        const after = await t.get('Quote', q.id);
        const rewritten = after.customer_name !== before.customer_name || (after.customer_phone || '') !== (before.customer_phone || '');
        return t.result({
          result: rewritten ? t.YES : t.NO,
          steps: [
            'A fake lead PAT EXAMPLE, phone +1(555)010-0001, with a quote that is Sold and signed by "PAT EXAMPLE".',
            'A rep edits the lead: name changed to "PATRICIA EXAMPLE-OTHER", phone cleared.',
            `The automation "${wf.name}" fires (condition applies: name and phone changed), calling ${run.function_name} as the service account.`,
          ],
          expected: 'The signed contract keeps "PAT EXAMPLE" and the phone it was signed with (changes on sold jobs should go through a recorded correction).',
          observed: `${run.function_name}: HTTP ${run.status} ${JSON.stringify(run.json)}. Signed quote now: customer name "${after.customer_name}" (was "${before.customer_name}"), phone "${after.customer_phone || ''}" (was "${before.customer_phone}"), still signed by "${after.customer_printed_name}", status ${after.status}.`,
          code: {
            says: 'The function finds every quote linked to the lead, with no check for Sold or signed, and copies each contact field that exists on the lead, using an empty string when the lead\'s field is empty.',
            excerpts: [snip(t, LEADSYNC, /const updates = \{\};/, 1, 11, 'Copies lead fields onto all linked quotes')],
          },
          table: {
            title: 'Signed quote contact details',
            columns: [['moment', 'Moment'], ['customer_name', 'Customer name'], ['customer_phone', 'Phone'], ['customer_printed_name', 'Signed as'], ['status', 'Status']],
            rows: [{ moment: 'Before the lead edit', ...before }, { moment: 'After the automation', ...after }],
            highlight: ['customer_name', 'customer_phone'],
          },
          where: `${LEADSYNC}:${lineNo(t, LEADSYNC, /const updates = \{\};/)}-${lineNo(t, LEADSYNC, /updates\.customer_postal_code/)}; ${wf.file}`,
          related: 'D34',
          note: 'The function refuses calls with no login (401). Whether Base44 runs this automation as a user or the service account is not known; the test uses the service account. If Base44 ran it with no user, the sync would never happen at all.',
          evidence: { function_response: run.json },
        });
      },
    },
    {
      id: 'C10', area: 'Lead status on Sold', title: 'A Home Depot lead whose quote is sold stays "In Progress"',
      plain: 'When a quote is sold, an automation should mark its lead Sold. Quotes made from a Home Depot lead store the lead\'s booking id, not its record id, and the automation looks the lead up by record id, so it finds nothing.',
      why: 'The lead pipeline and conversion reports undercount sales, and sold customers stay in reps\' open lead lists.',
      see: 'Leads page: the lead with booking id HD-BK-70010001 still shows In Progress although its quote is Sold.',
      impact: 'Home Depot leads that turn into sales stay "In Progress", so the pipeline and conversion reports undercount sales and reps keep sold customers in their open lead lists.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a Home Depot lead (booking id like HD-BK-70010001) that is In Progress.',
        'Create a quote from that lead and mark the quote Sold.',
        'Open the Leads page: the lead still shows In Progress, not Sold.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const e = t.svc();
        const hd = await e.Lead.create({ customer_name: 'PAT EXAMPLE', booking_id: 'HD-BK-70010001', status: 'In Progress', store_number: '7001', email: 'pat.example@example.test' });
        const other = await e.Lead.create({ customer_name: 'SAM SAMPLE', status: 'In Progress', store_number: '7001', email: 'sam.sample@example.test' });
        // The quote builder stores lead_id as booking_id || lead_number || id.
        const qa = await newQuote(t, { quote_number: 'Q-TEST-0001', lead_id: hd.booking_id || hd.id });
        const qb = await newQuote(t, { quote_number: 'Q-TEST-0002', customer_name: 'SAM SAMPLE', lead_id: other.booking_id || other.lead_number || other.id });
        const wf = t.workflow('Sync Lead Status on Quote Sold');
        const runs = [];
        for (const q of [qa, qb]) {
          const sold = await e.Quote.update(q.id, { status: 'Sold', sold_date: today() });
          // Condition: status is Sold and the old status was not. Applies.
          runs.push((await t.fire('Sync Lead Status on Quote Sold', { entity_id: q.id, data: sold, old_data: q, type: 'update' })).runs[0] || {});
        }
        const hdAfter = await t.get('Lead', hd.id);
        const otherAfter = await t.get('Lead', other.id);
        const missed = hdAfter.status !== 'Sold';
        return t.result({
          result: missed ? t.YES : t.NO,
          steps: [
            'Two fake leads, both In Progress: PAT EXAMPLE (Home Depot booking id HD-BK-70010001) and SAM SAMPLE (no booking id).',
            'Each gets a quote, with lead_id filled the way the quote builder does (booking id first, else the record id).',
            `Both quotes are marked Sold; the automation "${wf.name}" fires for each (condition applies: status became Sold).`,
          ],
          expected: 'Both leads become Sold.',
          observed: `PAT EXAMPLE quote lead_id "${qa.lead_id}": ${JSON.stringify(runs[0].json)} → lead is "${hdAfter.status}". SAM SAMPLE quote lead_id "${qb.lead_id}": ${JSON.stringify(runs[1].json)} → lead is "${otherAfter.status}".`,
          code: {
            says: 'The quote builder saves the booking id as the quote\'s lead_id when the lead has one. The automation passes that value to Lead.get, which only accepts the record id, so for Home Depot leads it answers "Lead not found" and does nothing.',
            excerpts: [
              snip(t, QB, /lead_id: lead\.booking_id \|\| lead\.lead_number \|\| lead\.id/, 4, 1, 'Quote builder: lead_id = booking id first'),
              snip(t, LEADSOLD, /const lead = await base44\.asServiceRole\.entities\.Lead\.get\(leadId\)/, 0, 3, 'Automation: looks up by record id only'),
            ],
          },
          table: {
            title: 'Leads after their quotes were sold',
            columns: [['customer_name', 'Lead'], ['booking_id', 'Booking id'], ['quote_lead_id', 'Quote lead_id'], ['status', 'Lead status']],
            rows: [{ ...hdAfter, quote_lead_id: qa.lead_id }, { ...otherAfter, quote_lead_id: qb.lead_id }],
            highlight: ['status'],
          },
          where: `${LEADSOLD}:${lineNo(t, LEADSOLD, /Lead\.get\(leadId\)/)}; ${QB}:${lineNo(t, QB, /lead_id: lead\.booking_id \|\| lead\.lead_number \|\| lead\.id/)}`,
          related: 'New (same root cause as RT-7).',
          evidence: { runs: runs.map((r) => r.json) },
        });
      },
    },
    {
      id: 'C11', area: 'Customer signature', title: 'The customer signs: the job is sold and locked, but the signer chooses the signing date',
      plain: 'Signing on the public contract page marks the quote Sold, freezes the price and keeps a backup copy of the signature. The signing date is whatever the page sends, and nothing proves the signer received the link.',
      why: 'The signing date starts the cooling-off period and is evidence if a contract is disputed. It should come from the server clock, not from the browser.',
      see: 'Signed Contracts: the contract shows a signing date in 2019.',
      impact: 'Whoever signs (normally the customer) chooses the signing date, which starts the 10-day cancellation period and is the evidence in a dispute. With no signing token, anyone on the internet who has the quote id — no login needed — can sign and mark the job Sold.',
      reproduce: [
        '(developer) Have a Sent quote. With no login, call submitCustomerSignature with the quote id, a small signature image and customer_signature_date = 2019-01-01.',
        'Log in as admin at http://127.0.0.1:5173 and open Signed Contracts (or the quote).',
        'The quote is Sold and locked, and the contract shows the 2019 signing date.',
      ],
      register: ['S3'],
      async run(t) {
        const q = await newQuote(t, { status: 'Sent', total: 15000, subtotal: 13274.34, tax_amount: 1725.66 });
        const sign = await t.call('submitCustomerSignature', { quote_id: q.id, customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: '2019-01-01', customer_printed_name: 'PAT EXAMPLE' });
        const again = await t.call('submitCustomerSignature', { quote_id: q.id, customer_signature: 'data:image/png;base64,BBBB', customer_signature_date: '2019-01-02', customer_printed_name: 'SOMEONE ELSE' });
        const after = await t.get('Quote', q.id);
        const [lock] = await locksOf(t, q.id);
        const logs = (await t.all('CustomerSignatureLog')).filter((l) => l.quote_id === q.id);
        const flowOk = after.status === 'Sold' && lock?.locked_trigger === 'signed' && Number(lock?.original?.total) === 15000 && again.status === 403 && logs.length === 1;
        const backdated = after.customer_signature_date === '2019-01-01';
        return t.result({
          result: backdated ? t.YES : flowOk ? t.NO : t.INFO,
          steps: [
            'A fake $15,000 quote, status Sent.',
            'With no login (as the public signing page does), a signature is submitted for the quote id with the signing date "2019-01-01".',
            'With no login, a second signature for the same quote is submitted under the printed name "SOMEONE ELSE".',
          ],
          expected: 'The quote becomes Sold, the $15,000 is locked, one backup log is kept, the second signature is refused, and the date is the server\'s date of signing.',
          observed: `First signature: HTTP ${sign.status}. Quote status "${after.status}", lock ${lock ? `trigger "${lock.locked_trigger}" at ${usd(lock.original?.total)}` : 'none'}, signature backups: ${logs.length}. Second signature: HTTP ${again.status} (${again.json?.error || ''}). Stored signing date: "${after.customer_signature_date}" (backup log: "${logs[0]?.customer_signature_date}").`,
          code: {
            says: 'Only the quote id and a signature are required, with no signing token. The signing date is copied from the request onto the quote and the backup log. The Sold check correctly refuses a second signature.',
            excerpts: [
              snip(t, SIGN, /const \{ quote_id, customer_signature, customer_signature_date, customer_printed_name \}/, 0, 4, 'Only the quote id is needed'),
              snip(t, SIGN, /const updateData: Record<string, unknown> = /, 0, 1, 'The date comes from the request'),
            ],
          },
          table: {
            title: 'Signed quote',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['customer_printed_name', 'Signed as'], ['customer_signature_date', 'Signing date'], ['contract_value_lock_trigger', 'Lock trigger']],
            rows: [after],
            highlight: ['customer_signature_date'],
          },
          where: `${SIGN}:${lineNo(t, SIGN, /const \{ quote_id, customer_signature/)},${lineNo(t, SIGN, /const updateData: Record<string, unknown>/)}`,
          related: 'S3',
          note: flowOk ? 'The rest of the signing flow worked: Sold, price locked at signing, one backup, a second signature refused.' : 'Part of the signing flow did not behave as expected; see observed.',
          evidence: { first: t.pick(sign.json, ['success', 'error']), second: again.json },
        });
      },
    },
    {
      id: 'C12', area: 'Contract value lock', title: 'An admin locks old sold contracts in one go (batch reconciliation)',
      plain: 'For jobs sold before the lock existed, an admin presses "reconcile" and every sold or signed contract without a lock gets one at its recorded value.',
      why: 'Old jobs without a lock can still drift in price. The issue list (NEW-RC1) says the "all jobs" mode always fails on Base44.',
      see: 'Contract Value panel > Reconcile: an error, or the old jobs showing as locked.',
      impact: 'Old sold jobs without a lock stay unprotected against price drift if the batch tool fails, and admins have no way to lock them all at once. If it works, they are locked at their recorded value.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173. Have two sold quotes from before the lock existed (no contract value lock).',
        'Open a quote\'s Contract Value panel and click Reconcile (batch).',
        'Check the result message and open the two old quotes: each should show "Locked" at its recorded total.',
      ],
      register: ['NEW-RC1'],
      async run(t) {
        const e = t.svc();
        const q1 = await newQuote(t, { quote_number: 'Q-TEST-0001', status: 'Sold', sold_date: '2026-01-15' });
        const q2 = await newQuote(t, { quote_number: 'Q-TEST-0002', customer_name: 'SAM SAMPLE', status: 'Sent', signed_contract_url: 'https://files.example.test/signed-0002.pdf', total: 9040, subtotal: 8000, tax_amount: 1040 });
        const rep = await t.callAs('rep1@example.com', 'reconcileContractValueLocks', {}, 'user');
        const res = await t.callAs('admin.test@example.test', 'reconcileContractValueLocks', {}, 'admin');
        const locks = await t.all('ContractValueLock');
        const flags = await Promise.all([q1, q2].map((q) => t.get('Quote', q.id)));
        const crashed = res.status >= 500 && /iterable/i.test(String(res.json?.error));
        const worked = res.status === 200 && locks.length === 2 && flags.every((f) => f.contract_value_locked === true);
        return t.result({
          result: crashed ? t.YES : worked ? t.LIVE : t.INFO,
          steps: [
            'Two old fake jobs without a lock: Q-TEST-0001 Sold ($22,600) and Q-TEST-0002 with a signed contract file ($9,040).',
            'rep1 (role "user") presses reconcile.',
            'An admin presses reconcile (batch mode, no quote id).',
          ],
          expected: 'The rep is refused; the admin run locks both jobs at their recorded totals.',
          observed: `rep1: HTTP ${rep.status} (${rep.json?.error}). Admin: HTTP ${res.status} ${JSON.stringify(res.json).slice(0, 220)}. Locks now: ${locks.length} (${locks.map((l) => `${l.quote_number} ${usd(l.original?.total)} "${l.locked_trigger}"`).join(', ') || 'none'}).`,
          code: {
            says: 'Batch mode reads the quotes with filter(query, { sort, limit }). Given an options object like that, filter returns a page of results (an object), not a plain list, and the next line spreads it as a list, so the whole run fails with "not iterable" before any job is locked. Single-quote mode (with a quote id) does not use this form.',
            excerpts: [snip(t, RECON, /const \[sold, signed\] = await Promise\.all/, 0, 7, 'Batch read and merge of the quotes')],
          },
          table: {
            title: 'Locks after the admin run',
            columns: [['quote_number', 'Quote'], ['status_at_lock', 'Status'], ['locked_trigger', 'Trigger'], ['total', 'Locked total'], ['locked_by', 'Locked by']],
            rows: locks.map((l) => ({ ...l, total: l.original?.total })),
            highlight: ['total'],
          },
          where: `${RECON}:${lineNo(t, RECON, /const \[sold, signed\] = await Promise\.all/)}-${lineNo(t, RECON, /\[\.\.\.\(sold \|\| \[\]\)/)}`,
          related: 'NEW-RC1',
          note: crashed ? 'The rep is correctly refused. The local stand-in returns the same page object for this call form as the register describes for Base44.' : worked ? 'Here filter() returned a plain list, so batch mode worked; what Base44 returns decides whether it crashes there.' : 'See observed.',
          evidence: { rep: rep.json, admin: res.json },
        });
      },
    },
  ],
};
