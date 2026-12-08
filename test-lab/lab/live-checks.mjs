// 🩺 Live monitor checks: each reads named, non-personal fields from live (lab/live.mjs),
// and returns one row per record checked: pass / fail / info, and why, in plain words.
// Rows hold record ids, dates, statuses and amounts only: never names, emails, phones,
// addresses or notes (those fields are never even requested).
//
// result: 'fail' = a real problem by the app's own rules; 'info' = worth knowing, but the app
// does this on purpose (e.g. an archived quote keeps its records); 'pass' = fine.
// Each rule below was checked against the app code (Dec 6 accuracy review): the code
// reference is next to the rule.

import { cachedAll, cachedChildren } from './live-cache.mjs';
import { LIVE_APP } from './live.mjs';

const SOLD = new Set(['Sold', 'Sold Paid in Full']);
// the app's definition of a sold job (src/lib/kpiDefinitions.js): sold status, active, not archived
const isSold = (q) => q && SOLD.has(q.status) && q.is_active !== false && !q.is_deleted;
const ROLES = ['admin', 'user', 'sales_manager', 'scheduling', 'po_orderer', 'contractor', 'subcontractor', 'finance', 'data_admin', 'project_manager', 'senior_project_manager', 'operations_manager', 'contract_admin'];
const ADMIN_LEVEL = new Set(['admin', 'data_admin', 'finance', 'contract_admin', 'sales_manager']);
const day = (d) => (d ? String(d).slice(0, 10) : '');
const money = (n) => (Number.isFinite(n) ? `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Number(v) : null);
// The quote's total as the app uses it: a manual override of $0 or more wins; a negative override is ignored (quoteUtils hasManualTotalOverride)
const qTotal = (q) => { const o = num(q?.manual_total_override); return o !== null && o >= 0 ? o : num(q?.total); };
const daysAgo = (d) => (d ? Math.floor((Date.now() - Date.parse(d)) / 86400000) : null);
const hoursAgo = (d) => (d ? (Date.now() - Date.parse(d)) / 3600e3 : null);
const quoteLink = (id) => (id ? `${LIVE_APP}/quote/${id}` : null);
const isId = (v) => /^[a-f0-9]{24}$/.test(String(v || ''));

/**
 * Data loaders shared by the checks of one run (each data type is read once).
 * `since` (YYYY-MM-DD) limits the big tables to records created from that date.
 */
function loaders(s, since, progress, { full = false, report = () => {} } = {}) {
  const cache = {};
  const from = since ? { created_date: { $gte: since } } : undefined;
  // Without a from date, each kind of data comes from the local copy, brought up to date with only
  // what changed on live since the last read (lab/live-cache.mjs). With a from date, live is read directly.
  const onPage = (entity) => (n) => progress(`${entity}: ${n} read`);
  const load = (key, entity, fields, query, opts = {}) => (cache[key] ||= since
    ? s.all(entity, { fields, query, sort: '-created_date', max: 20000, onPage: onPage(entity) })
    : cachedAll(s, entity, entity, fields, { query, full, report, onPage: onPage(entity), ...opts }));
  const day90 = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
  return {
    // failed_entities = names of data types (no personal data); the free-text "notes" are not read
    backups: () => load('backups', 'BackupRun', ['id', 'created_date', 'status', 'trigger', 'run_date', 'started_at', 'completed_at', 'verified', 'entities_failed', 'failed_entities', 'count_mismatches', 'missing_object_count', 'size_mismatch_count', 'extra_object_count']),
    leads: () => load('leads', 'Lead', ['id', 'lead_number', 'created_date', 'status', 'customer_id'], from),
    quotes: () => load('quotes', 'Quote', ['id', 'quote_number', 'status', 'is_deleted', 'is_active', 'sold_date', 'created_date', 'total', 'manual_total_override', 'parent_quote_id', 'job_start_date', 'contract_value_lock_id']),
    reports: () => load('reports', 'QuoteReport', ['id', 'quote_id', 'created_date', 'payment_1_amount', 'payment_2_amount', 'payment_3_amount', 'payment_1_verified', 'payment_2_verified', 'payment_3_verified', 'commission_billed_1', 'commission_billed_2', 'commission_billed_3', 'commission_billed_1_date', 'commission_billed_2_date', 'commission_billed_3_date'], from),
    allReports: () => load('allReports', 'QuoteReport', ['id', 'quote_id', 'payment_1_verified', 'payment_2_verified', 'payment_3_verified', 'commission_billed_1', 'commission_billed_2', 'commission_billed_3', 'commission_billed_1_date', 'commission_billed_2_date', 'commission_billed_3_date']),
    // email log is big (12,000+): the last 90 days unless a from date is given
    emails: () => load('emails', 'EmailLog', ['id', 'created_date', 'type', 'status', 'direction', 'sent_at', 'quote_id'], { created_date: { $gte: since || day90 } }, { base: 'last-90-days', keep: (x) => String(x.created_date || '') >= day90 }),
    aiLogs: () => load('aiLogs', 'AICallLog', ['id', 'created_date', 'lead_id', 'call_status', 'duration_seconds', 'qualification_outcome', 'start_time', 'end_time', 'webhook_event_id']),
    aiQueue: () => load('aiQueue', 'AICallQueue', ['id', 'created_date', 'lead_id', 'status', 'locked_at', 'last_contacted_at', 'attempts']),
    orders: () => load('orders', 'MaterialOrder', ['id', 'created_date', 'quote_id', 'order_number', 'status', 'po_status', 'approval_status', 'total_amount', 'order_date']),
    /** Line totals (total_allowance) of the given orders: read in batches of 40 order ids. */
    orderLines: async (orderIds) => {
      if (!since) return cachedChildren(s, 'MaterialOrderLines', 'MaterialLineItem', ['id', 'material_order_id', 'total_allowance'], 'material_order_id', orderIds.filter(isId), { full, report, onPage: onPage('MaterialLineItem') });
      const ids = orderIds.filter(isId), out = [];
      for (let i = 0; i < ids.length; i += 40) {
        const { items } = await s.all('MaterialLineItem', { fields: ['id', 'material_order_id', 'total_allowance'], query: { material_order_id: { $in: ids.slice(i, i + 40) } }, max: 5000, onPage: (n) => progress(`MaterialLineItem: ${out.length + n} read`) });
        out.push(...items);
      }
      return out;
    },
    switches: () => load('switches', 'LeadTypeIntakeControl', ['id', 'lead_type', 'store_number', 'enabled', 'created_date', 'updated_date']),
    customers: () => load('customers', 'Customer', ['id', 'lead_id', 'region', 'created_date']), // links only: never name, email, phone or address
    payouts: () => load('payouts', 'SubcontractorPayout', ['id', 'created_date', 'quote_id', 'trade', 'payout_amount', 'payout_date']),
    locks: () => load('locks', 'ContractValueLock', ['id', 'quote_id', 'locked_at', 'locked_trigger', 'reconciliation_status', 'mismatch_amount', 'revised_value', 'approved_changes_amount', 'credits_amount', 'created_date']),
    users: () => load('users', 'User', ['id', 'role', 'available_roles', 'last_active_at', 'created_date']),
    usersCount: () => (cache.usersCount ||= s.count('User')),
  };
}

export const CHECKS = [
  {
    id: 'backups', title: 'Backups run and succeed', finding: 'Phase 0 · D24', reads: 'BackupRun',
    cols: [['started', 'Started'], ['status', 'Status'], ['verified', 'Verified'], ['problems', 'Failed / missing / count / size'], ['failed', 'Data that failed']],
    async run(d) {
      const { items } = await d.backups();
      const good = items.filter((b) => b.status === 'completed' && b.verified === true).map((b) => b.completed_at || b.started_at || b.created_date).filter(Boolean).sort().pop();
      const rows = items.map((b) => {
        const started = b.started_at || b.run_date || b.created_date;
        const why = [];
        // exporting / exported / verifying = still running (runScheduledBackup): only a problem when it has been stuck for a day
        const running = ['exporting', 'exported', 'verifying'].includes(b.status);
        if (running && hoursAgo(started) > 24) why.push(`stuck "${b.status}" since ${day(started)}`);
        if (!running && b.status !== 'completed') why.push(`status "${b.status || 'none'}"`);
        if (b.status === 'completed' && b.verified === false) why.push('not verified');
        const failedList = Array.isArray(b.failed_entities) ? b.failed_entities.filter((x) => typeof x === 'string') : [];
        if (failedList.length) why.push(`could not export: ${failedList.slice(0, 5).join(', ')}${failedList.length > 5 ? ' …' : ''}`);
        else if (num(b.entities_failed)) why.push(`${b.entities_failed} data type(s) failed`);
        if (num(b.missing_object_count)) why.push(`${b.missing_object_count} file(s) missing`);
        if (num(b.count_mismatches)) why.push(`${b.count_mismatches} count mismatch(es)`);
        if (num(b.size_mismatch_count)) why.push(`${b.size_mismatch_count} size mismatch(es)`);
        if (num(b.extra_object_count)) why.push(`${b.extra_object_count} unexpected file(s)`);
        // an old bad run with good runs after it is history, not a current problem
        const superseded = why.length && good && good > (b.completed_at || started || '');
        if (b.status === 'partial' && !failedList.length && !num(b.entities_failed) && !num(b.missing_object_count) && !num(b.count_mismatches)) why.push('no reason recorded in the counts (the app writes "partial" when it gives up on a stalled run)');
        return { id: b.id, result: !why.length ? 'pass' : superseded ? 'info' : 'fail', why: why.join('; ') + (superseded && why.length ? ' · later backups completed' : ''), started: day(started), status: b.status || '—', verified: b.verified === true ? 'yes' : b.verified === false ? 'no' : '—', problems: [b.entities_failed, b.missing_object_count, b.count_mismatches, b.size_mismatch_count].map((x) => num(x) || 0).join(' / '), failed: failedList.join(', ') || '—' };
      });
      const age = daysAgo(good);
      const extra = good ? `Last good backup: ${day(good)} (${age} day${age === 1 ? '' : 's'} ago).` : 'No good backup found.';
      return { rows, overall: !good || age > 2 ? 'fail' : undefined, note: extra + (age > 2 ? ' Backups are expected nightly.' : '') + ' Older failed runs followed by good ones are shown as notes.' };
    },
  },
  {
    id: 'lead_numbers', title: 'Lead numbers are present and unique', finding: 'D11 · H07', reads: 'Lead', since: 'created_date',
    cols: [['created', 'Created'], ['number', 'Lead number'], ['status', 'Status']],
    async run(d) {
      const { items, capped } = await d.leads();
      const byNum = {};
      for (const l of items) if (l.lead_number) (byNum[String(l.lead_number).trim()] ||= []).push(l.id);
      const rows = items.map((l) => {
        const n = l.lead_number ? String(l.lead_number).trim() : '';
        const why = !n ? 'no lead number' : byNum[n].length > 1 ? `number shared by ${byNum[n].length} leads` : '';
        return { id: l.id, result: why ? 'fail' : 'pass', why, created: day(l.created_date), number: n || '—', status: l.status || '—', link: `${LIVE_APP}/leads?leadId=${l.id}` };
      });
      const dupNums = Object.values(byNum).filter((v) => v.length > 1).length;
      const missing = items.filter((l) => !l.lead_number || !String(l.lead_number).trim()).length;
      return { rows, note: `${missing} lead(s) have no number; ${dupNums} lead number(s) are used more than once (each lead with a shared number is one row).${capped ? ' (Stopped at the read limit: use a from date.)' : ''} In the reviewed code a lead is saved with no number by the Leads page "New lead" form (it fetches a number and drops it), by Customers, New Quote, the quote's customer section and Bulk Import, and by the intakes when generateLeadNumber refuses them (no login). The number is filled in later when someone opens and saves the lead, which is also how two leads days apart can get the same number. Fixed on the local branch lab-fix-trial, not on live.` };
    },
  },
  {
    id: 'schedules', title: 'One payment schedule per sold quote', finding: 'D22 · D13', reads: 'QuoteReport + Quote', since: 'created_date (quote reports)',
    cols: [['kind', 'Record'], ['quote', 'Quote'], ['quote_status', 'Quote status'], ['created', 'Created']],
    async run(d) {
      const [{ items: reps }, { items: quotes }] = [await d.reports(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const perQuote = {};
      for (const r of reps) if (r.quote_id) (perQuote[r.quote_id] ||= []).push(r);
      const hasAmounts = (r) => [1, 2, 3].some((n) => num(r[`payment_${n}_amount`]));
      const rows = reps.map((r) => {
        const q = qById.get(r.quote_id);
        const copies = perQuote[r.quote_id]?.length || 0;
        let why = '', result = 'pass';
        if (!r.quote_id) { why = 'not linked to any quote'; result = 'fail'; }
        // a quote can be removed for good (deleteLeadCascade deletes quotes, never their reports)
        else if (!q) { why = 'its quote was permanently deleted; this record was left behind'; result = hasAmounts(r) ? 'fail' : 'info'; }
        // archived = recoverable: the app keeps the quote's records on purpose (base44/shared/quoteArchive.ts)
        else if (q.is_deleted) { why = 'its quote is archived (can be restored); the record is kept on purpose'; result = 'info'; }
        else if (copies > 1) {
          // a quote report is made for every quote (createQuoteFromLead, mergeQuotes …): extra copies only matter once it is sold or carries amounts
          const matters = isSold(q) || perQuote[r.quote_id].some(hasAmounts);
          why = `${copies} quote reports for the same ${isSold(q) ? 'sold ' : ''}quote${matters ? '' : ' (not sold, no payment amounts: harmless)'}`;
          result = matters ? 'fail' : 'info';
        }
        return { id: r.id, result, why, kind: 'Quote report (payments)', quote: q?.quote_number || (r.quote_id ? r.quote_id.slice(-6) : '—'), quote_status: q ? (q.is_deleted ? 'archived' : q.is_active === false ? `${q.status || '—'} (inactive)` : q.status || '—') : 'removed', created: day(r.created_date), link: quoteLink(q && r.quote_id) };
      });
      // Sold quotes with no schedule (only when quote reports were read in full).
      if (!d.since) for (const q of quotes) if (isSold(q) && !perQuote[q.id]) { const t = qTotal(q); const credit = t !== null && t <= 0; rows.push({ id: q.id, result: credit ? 'info' : 'fail', why: credit ? `sold ${t < 0 ? 'credit' : '$0 quote'} (${money(t)}): the app makes no payment schedule when the total is $0 or less (autoPopulatePayments)` : q.parent_quote_id ? 'sold add-on with no payment schedule: Add Add-on creates it already Sold, and the "Auto-populate Payment Amounts on Sold" automation runs only on updates' : 'sold, but has no payment schedule', kind: q.parent_quote_id ? 'Sold add-on' : 'Sold quote', quote: q.quote_number || '—', quote_status: q.status, created: day(q.sold_date || q.created_date), link: quoteLink(q.id) }); }
      const dupQuotes = new Set(rows.filter((x) => x.result === 'fail' && /quote reports for the same/.test(x.why)).map((x) => x.quote)).size;
      return { rows, note: `${reps.length} quote reports for ${Object.keys(perQuote).length} quotes. A quote report is created for every quote; it holds the payment schedule once the quote is sold. ${dupQuotes} sold (or priced) quote(s) have more than one, which is a problem; extra copies on unsold quotes and records of archived quotes are notes.${d.since ? ' Sold quotes without a schedule are only counted without a from date.' : ''}` };
    },
  },
  {
    id: 'schedule_totals', title: 'Payment schedule adds up to the contract value', finding: 'M-series · D22', reads: 'QuoteReport + Quote + ContractValueLock', since: 'created_date (quote reports)',
    cols: [['quote', 'Quote'], ['type', 'Quote type'], ['total', 'Quote total'], ['locked', 'Contract value (lock)'], ['sum', 'P1 + P2 + P3'], ['diff', 'Difference']],
    async run(d) {
      const [{ items: reps }, { items: quotes }, { items: locks }] = [await d.reports(), await d.quotes(), await d.locks()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const lockById = new Map(locks.map((l) => [l.id, l]));
      const rows = [];
      // one schedule per quote: the one with amounts / verifications (like autoPopulatePayments' scoreData); extra copies are counted by the schedules check
      const score = (r) => [1, 2, 3].reduce((a, n) => a + (num(r[`payment_${n}_amount`]) ? 1 : 0) + (r[`payment_${n}_verified`] ? 2 : 0), 0);
      const best = {};
      for (const r of reps) if (r.quote_id && (!best[r.quote_id] || score(r) > score(best[r.quote_id]))) best[r.quote_id] = r;
      let copiesSkipped = 0;
      for (const r of reps) {
        const q = qById.get(r.quote_id);
        if (!isSold(q)) continue; // only sold, active quotes
        if (best[r.quote_id] !== r) { copiesSkipped += 1; continue; }
        const total = qTotal(q);
        // after the sale the agreed value is the lock: original total + approved changes - credits (ContractValueLock.revised_value)
        const lock = q.contract_value_lock_id && lockById.get(q.contract_value_lock_id);
        const locked = lock ? num(lock.revised_value) : null;
        // the main quote's own value at the sale = revised − approved changes + credits (summarizeContractChanges)
        const original = lock && locked !== null ? Math.round((locked - (num(lock.approved_changes_amount) || 0) + (num(lock.credits_amount) || 0)) * 100) / 100 : null;
        const hasChanges = original !== null && Math.abs(original - locked) > 1;
        const parts = [r.payment_1_amount, r.payment_2_amount, r.payment_3_amount].map(num);
        const set = parts.filter((x) => x !== null);
        const sum = Math.round(set.reduce((a, b) => a + b, 0) * 100) / 100;
        const near = (x) => x !== null && Math.abs(sum - x) <= 1;
        const diff = total === null ? null : Math.round((sum - total) * 100) / 100;
        let why = '', result = 'pass';
        if (total === null) { why = 'quote has no total'; result = 'fail'; }
        else if ((!set.length || sum === 0) && total <= 0) { why = `${total < 0 ? 'credit' : '$0 quote'} (${money(total)}): the app leaves payment amounts empty when the total is $0 or less (autoPopulatePayments)`; result = 'info'; }
        else if (!set.length || sum === 0) { why = 'no payment amounts entered (all $0)'; result = 'fail'; }
        else if (near(total)) { why = ''; }
        else if (!q.parent_quote_id && near(original)) { why = `matches the main quote's value at the sale (${money(original)}); the quote total changed after the sale`; result = 'info'; }
        else if (!q.parent_quote_id && hasChanges && near(locked)) { why = `matches the revised contract value ${money(locked)}, which includes add-ons and credits that have their own payments: they may be counted twice`; result = 'fail'; }
        else if (near(locked)) { why = `matches the locked contract value (${money(locked)}); the quote total changed after the sale`; result = 'info'; }
        else { why = `payments ${diff > 0 ? 'exceed' : 'fall short of'} the quote total by ${money(Math.abs(diff))}${locked !== null ? ` (and differ from the locked value ${money(locked)})` : ''}`; result = 'fail'; }
        rows.push({ id: r.id, result, why, when: day(r.created_date), quote: q.quote_number || '—', type: q.parent_quote_id ? (total !== null && total < 0 ? 'credit' : 'add-on') : 'main', total: money(total), locked: locked === null ? '—' : money(locked), sum: set.length ? money(sum) : '—', diff: diff === null || !set.length || sum === 0 ? '—' : money(diff), link: quoteLink(q.id) });
      }
      return { rows, note: `Sold, active quotes only, one payment schedule per quote (${copiesSkipped} extra cop${copiesSkipped === 1 ? 'y' : 'ies'} left to the schedules check). A difference of up to $1 counts as rounding. Main quotes are compared with their own value at the sale (the lock's revised value minus add-ons plus credits), because add-ons get their own payments.` + ' The app writes the 40/40/20 split once (autoPopulatePayments) and does not update it when the quote changes, so a schedule that matches the value at the sale is shown as a note.' };
    },
  },
  {
    id: 'locks', title: 'Sold jobs have one contract value lock', finding: 'C01 · C03 · D13', reads: 'ContractValueLock + Quote',
    cols: [['kind', 'Record'], ['quote', 'Quote'], ['date', 'Sold / locked'], ['state', 'Lock check']],
    async run(d) {
      const [{ items: locks }, { items: quotes }] = [await d.locks(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const perQuote = {};
      for (const l of locks) if (l.quote_id) (perQuote[l.quote_id] ||= []).push(l);
      const firstLock = day(locks.map((l) => l.locked_at || l.created_date).filter(Boolean).sort()[0]);
      const rows = locks.map((l) => {
        const q = qById.get(l.quote_id);
        const copies = perQuote[l.quote_id]?.length || 0;
        // the lock that counts: the one the quote points to, else the oldest
        const keep = q?.contract_value_lock_id && perQuote[l.quote_id].some((x) => x.id === q.contract_value_lock_id) ? q.contract_value_lock_id : perQuote[l.quote_id]?.slice().sort((a, b) => String(a.locked_at || a.created_date).localeCompare(String(b.locked_at || b.created_date)))[0]?.id;
        let why = '', result = 'pass';
        if (!q) { why = 'its quote does not exist'; result = 'fail'; }
        else if (copies > 1 && l.id !== keep) { why = `extra lock: ${copies} locks for the same quote`; result = 'fail'; }
        // a task waiting for finance (correctContractValue), not a broken record
        else if (l.reconciliation_status === 'mismatch_review') { why = `waiting for finance review: the sale value differs from a line-item recalculation by ${money(num(l.mismatch_amount))}`; result = 'info'; }
        else if (copies > 1) { why = `the lock the quote uses (${copies - 1} extra cop${copies === 2 ? 'y' : 'ies'})`; result = 'info'; }
        return { id: l.id, result, why, kind: 'Lock', quote: q?.quote_number || '—', date: day(l.locked_at || l.created_date), state: l.reconciliation_status || 'not_checked', link: quoteLink(q && l.quote_id) };
      });
      for (const q of quotes) {
        if (!isSold(q) || perQuote[q.id]) continue;
        const sold = day(q.sold_date || q.created_date);
        const before = firstLock && sold < firstLock;
        // an add-on's value is counted in its main job's lock (summarizeContractChanges): it needs no lock of its own
        const addon = Boolean(q.parent_quote_id);
        // reconcileContractValueLocks is meant to lock older sold jobs too (no date limit)
        rows.push({ id: q.id, result: before || addon ? 'info' : 'fail', why: addon ? 'sold add-on with no lock of its own: its value is counted in the main job\'s lock. (Add Add-on creates it already Sold; the lock automation runs only on updates.)' : before ? 'sold before locks started; not locked yet (the app\'s reconcile step should lock it)' : 'sold, but has no contract value lock', kind: addon ? 'Sold add-on' : 'Sold quote', quote: q.quote_number || '—', date: sold, state: '—', link: quoteLink(q.id) });
      }
      const extra = rows.filter((r) => /^extra lock/.test(r.why)).length;
      const orphan = rows.filter((r) => r.why === 'its quote does not exist').length;
      return { rows, note: `${firstLock ? `Locks exist from ${firstLock}. ` : 'No locks found on live. '}${extra} extra lock(s); only the extra copies count as problems (the lock the quote uses is a note). Sold jobs from before locks started, sold add-ons (counted in the main job's lock) and locks waiting for finance review are notes.${orphan ? ` ${orphan} lock(s) belong to a quote that was permanently deleted (deleteLeadCascade does not delete locks).` : ''}` };
    },
  },
  {
    id: 'roles', title: 'Roles: known, and admin access in use', finding: 'Phase 0 · S1 · S22', reads: 'User',
    cols: [['role', 'Role'], ['extra', 'Can switch to'], ['active', 'Last active'], ['created', 'Created']],
    async run(d) {
      let items;
      try { ({ items } = await d.users()); }
      catch (err) {
        if (!/User entity|users endpoints/i.test(err.message)) throw err;
        // the list is refused, but the number of accounts can be counted
        let n = null;
        try { n = await d.usersCount(); } catch { /* count refused too */ }
        throw new Error(`Base44 refuses to list users through the data route the monitor uses ("Not available for the User entity; use the app users endpoints"), so roles cannot be checked here.${n != null ? ` Accounts on live: ${n} (count only).` : ''} Review roles on the Users page of the app for now.`);
      }
      const rows = items.map((u) => {
        const age = daysAgo(u.last_active_at);
        const extra = Array.isArray(u.available_roles) ? u.available_roles.filter((x) => typeof x === 'string') : [];
        const adminVia = [u.role, ...extra].find((r) => ADMIN_LEVEL.has(r)); // the sidebar role switcher grants these too
        const why = !u.role ? 'no role' : ![u.role, ...extra].every((r) => ROLES.includes(r)) ? `unknown role "${[u.role, ...extra].find((r) => !ROLES.includes(r))}"` : adminVia && (age === null || age > 90) ? `${adminVia} access${adminVia !== u.role ? ' (by role switch)' : ''}, ${age === null ? 'never active' : `not active for ${age} days`}` : '';
        return { id: u.id, result: why ? 'fail' : 'pass', why, role: u.role || '—', extra: extra.join(', ') || '—', active: day(u.last_active_at) || 'never', created: day(u.created_date), link: `${LIVE_APP}/users` };
      });
      const byRole = {};
      for (const u of items) byRole[u.role || '(none)'] = (byRole[u.role || '(none)'] || 0) + 1;
      return { rows, note: 'Accounts per role: ' + Object.entries(byRole).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(' · ') };
    },
  },
  {
    id: 'emails', title: 'Emails are sent (none failed or stuck)', finding: 'A5 · W19 · P16', reads: 'EmailLog (last 90 days unless a from date)',
    cols: [['date', 'Date'], ['type', 'Type'], ['direction', 'Direction'], ['status', 'Status']],
    async run(d) {
      const { items, capped } = await d.emails();
      const KNOWN = new Set(['pending', 'sending', 'sent', 'delivered', 'cancelled', 'failed', 'success']);
      const OK = new Set(['sent', 'delivered', 'success']);
      // a later successful email of the same type for the same quote = it was sent again
      const okLater = {};
      for (const e of items) if (OK.has(e.status) && e.quote_id) { const k = `${e.quote_id}|${e.type}`; if (!okLater[k] || e.created_date > okLater[k]) okLater[k] = e.created_date; }
      const rows = items.map((e) => {
        const resent = e.quote_id && okLater[`${e.quote_id}|${e.type}`] > e.created_date ? okLater[`${e.quote_id}|${e.type}`] : null;
        let why = '', result = 'pass';
        if (e.status === 'failed') { why = resent ? `failed, then sent again successfully on ${day(resent)}` : 'failed to send'; result = resent ? 'info' : 'fail'; }
        else if (e.status === 'partial') { why = 'sent to some recipients only (the others failed)'; result = 'fail'; }
        // the undo window is under a minute and a claimed send is closed after 3 minutes (base44/shared/emailQueue.ts)
        else if ((e.status === 'pending' || e.status === 'sending') && hoursAgo(e.created_date) > 1) { const h = hoursAgo(e.created_date); why = `stuck "${e.status}" for ${h > 48 ? Math.round(h / 24) + ' days' : Math.round(h) + ' hours'}`; result = 'fail'; }
        else if (e.status && !KNOWN.has(e.status)) { why = `unexpected status "${e.status}"`; result = 'fail'; }
        return { id: e.id, result, why, date: day(e.created_date), type: e.type || '—', direction: e.direction || '—', status: e.status || '—', link: e.quote_id ? quoteLink(e.quote_id) : null, _k: e.status === 'failed' && e.quote_id ? `${e.quote_id}|${e.type}` : null, _at: e.created_date };
      });
      // One failed send can write several "failed" records (sendScopePDF logs every attempt, the email queue retries up to 3 times):
      // count one problem per email (quote + type), the newest attempt; the earlier attempts are notes.
      const newestFail = {};
      for (const r of rows) if (r.result === 'fail' && r._k && (!newestFail[r._k] || r._at > newestFail[r._k]._at)) newestFail[r._k] = r;
      let attempts = 0;
      for (const r of rows) {
        if (r.result === 'fail' && r._k && newestFail[r._k] !== r) { r.result = 'info'; r.why = 'an earlier failed attempt of the same email (counted once, on its newest attempt)'; attempts += 1; }
        delete r._k; delete r._at;
      }
      const byType = {};
      for (const r of rows.filter((x) => x.result === 'fail')) byType[r.type] = (byType[r.type] || 0) + 1;
      return { rows, note: `${items.length} emails ${d.since ? 'from ' + d.since : 'in the last 90 days'}.${Object.keys(byType).length ? ' Problems by type: ' + Object.entries(byType).map(([k, v]) => k + ' ' + v).join(' · ') + '.' : ''} A failed email followed by a successful one of the same type for the same quote is a note; repeated failed attempts of the same email count once (${attempts} earlier attempt(s) shown as notes). "Sent again" matches on quote and type only: the trade of a scope email is not in the log.${capped ? ' (Stopped at the read limit: use a later from date.)' : ''} The sender address is not stored in the email log, so it cannot be checked here.` };
    },
  },
  {
    id: 'ai_calls', title: 'AI call results come back', finding: 'A1 · A2 · V09', reads: 'AICallLog + AICallQueue',
    cols: [['kind', 'Record'], ['date', 'Date'], ['status', 'Status'], ['outcome', 'Outcome / attempts']],
    async run(d) {
      const [{ items: logs }, { items: queue }] = [await d.aiLogs(), await d.aiQueue()];
      const rows = logs.map((c) => {
        let why = '';
        if ((c.call_status === 'ringing' || c.call_status === 'queued') && hoursAgo(c.created_date) > 1) why = `still "${c.call_status}": the call result never came back`;
        // "answered" is also a final status (set by the webhook, with its event id): stuck only with no event and no end time
        else if (c.call_status === 'answered' && !c.webhook_event_id && !c.end_time && hoursAgo(c.created_date) > 1) why = 'still "answered" with no end: the call result never came back';
        // processAICallQueue rewrites a call stuck for 15 minutes to "no_answer"; one the phone service reported has a webhook event id
        else if (c.call_status === 'no_answer' && !c.webhook_event_id && !num(c.duration_seconds) && hoursAgo(c.created_date) > 1) why = '"no answer" set by the 15-minute clean-up: no result came back from the phone service';
        return { id: c.id, result: why ? 'fail' : 'pass', why, kind: 'AI call', date: day(c.created_date), status: c.call_status || '—', outcome: c.qualification_outcome || '—', link: c.lead_id ? `${LIVE_APP}/leads?leadId=${c.lead_id}` : null };
      });
      for (const q of queue) {
        const why = q.status === 'calling' && hoursAgo(q.locked_at || q.last_contacted_at || q.created_date) > 1 ? 'queue entry stuck on "calling"' : '';
        rows.push({ id: q.id, result: why ? 'fail' : 'pass', why, kind: 'Call queue', date: day(q.created_date), status: q.status || '—', outcome: `${q.attempts ?? 0} attempt(s)`, link: q.lead_id ? `${LIVE_APP}/leads?leadId=${q.lead_id}` : null });
      }
      const last = logs.map((c) => c.created_date).sort().pop();
      const lastBack = logs.filter((c) => c.webhook_event_id).map((c) => c.created_date).sort().pop();
      return { rows, note: `Last AI call: ${day(last) || 'none'}. Last call whose result came back from the phone service: ${day(lastBack) || 'none'}. The reviewed code tells the phone service to send results to tricoast-os.base44.app (base44/shared/aiCalling.ts), which answered "App not found" when the lab tried it on Dec 6, 2026 (the app now answers on tricoast-os.com: Live System Log L17; Test Lab V25). Results came back until at least ${day(lastBack) || '—'}. A call left "ringing" is only closed by the 10-minute clean-up while its queue row is still "calling", so older stuck calls stay open until they are repaired by hand.` };
    },
  },
  {
    id: 'zero_orders', title: 'Material orders with priced items have a saved total', finding: 'M05', reads: 'MaterialOrder + MaterialLineItem (line totals of $0 orders)',
    cols: [['order', 'Order'], ['date', 'Created'], ['status', 'Status'], ['approval', 'Approval'], ['po', 'PO status (set by hand)'], ['total', 'Saved total'], ['lines', 'Items total']],
    async run(d) {
      const { items } = await d.orders();
      const zero = items.filter((o) => !num(o.total_amount) && o.approval_status !== 'rejected');
      // every order's items are read, so a saved total that is not $0 but out of date is found too
      const lines = await d.orderLines(items.filter((o) => o.approval_status !== 'rejected').map((o) => o.id));
      const lineSum = {}, lineCount = {};
      for (const l of lines) { lineSum[l.material_order_id] = (lineSum[l.material_order_id] || 0) + (num(l.total_allowance) || 0); lineCount[l.material_order_id] = (lineCount[l.material_order_id] || 0) + 1; }
      const rows = items.map((o) => {
        const t = num(o.total_amount);
        const items$ = Math.round((lineSum[o.id] || 0) * 100) / 100, n = lineCount[o.id] || 0;
        let why = '', result = 'pass';
        if (!t) {
          // orders are created at $0 and filled later (saveRoughMaterials, submitMaterialRequest); the saved total is written when someone saves the order (MaterialOrderEdit)
          if (o.approval_status === 'rejected') { why = 'saved total $0; order rejected (cancelled job)'; result = 'info'; }
          else if (items$ > 0) { why = `saved total is $0 but its ${n} item(s) add up to ${money(items$)}: the Purchasing Hub uses the saved total`; result = 'fail'; }
          else { why = n ? `${n} item(s), none priced yet` : 'no items yet (an empty order created by the app)'; result = 'info'; }
        } else if (n && o.approval_status !== 'rejected' && Math.abs(items$ - t) > 1) {
          // the edit screen saves the plain sum of the items (MaterialOrderEdit); a different saved total is out of date
          const crosses = (t < 5000) !== (items$ < 5000);
          why = `saved total ${money(t)} but its ${n} item(s) add up to ${money(items$)}${crosses ? ': the difference crosses the $5,000 approval line' : ''}`;
          result = crosses ? 'fail' : 'info';
        }
        return { id: o.id, result, why, order: o.order_number || '—', date: day(o.created_date), status: o.status || '—', approval: o.approval_status || '—', po: o.po_status || '—', total: money(t ?? 0), lines: n ? `${money(items$)} (${n})` : '—', link: `${LIVE_APP}/material-order/${o.id}` };
      });
      const stale = rows.filter((r) => /^saved total \$/.test(r.why)).length;
      return { rows, note: `The app creates orders at $0 and adds items later; the saved total is written when someone saves the order. Problems: orders whose items are priced but whose saved total is still $0, and orders whose out-of-date saved total is on the wrong side of the $5,000 approval line. The Purchasing Hub uses the saved total for the $5,000 approval (PurchasingActionItems); the order edit screen uses the items total (Test Lab M05). Other out-of-date totals (${stale} in all, including the problems) are notes. Read the items of ${items.length - items.filter((o) => o.approval_status === 'rejected').length} orders (${zero.length} at $0).` };
    },
  },
  {
    id: 'commission_early', title: 'Commission billed only after the payment is verified', finding: 'F-series', reads: 'QuoteReport + Quote',
    cols: [['quote', 'Quote'], ['payment', 'Payment'], ['billed', 'Billed on']],
    async run(d) {
      const [{ items: reps }, { items: quotes }] = [await d.allReports(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const rows = [];
      for (const r of reps) for (const n of [1, 2, 3]) {
        if (!r[`commission_billed_${n}`]) continue;
        const ok = Boolean(r[`payment_${n}_verified`]);
        const q = qById.get(r.quote_id);
        rows.push({ id: r.id, result: ok ? 'pass' : q ? 'fail' : 'info', why: ok ? '' : q ? `commission on P${n} billed, but P${n} is not verified now` : `commission on P${n} billed, P${n} not verified; its quote was permanently deleted (a leftover record)`, quote: q?.quote_number || '—', payment: `P${n}`, billed: day(r[`commission_billed_${n}_date`]) || '—', link: quoteLink(q && r.quote_id) });
      }
      return { rows, note: 'One row per billed commission (P1, P2, P3). The app refuses to bill before the payment is verified (sendConsultantInvoice), so a failure here means the payment was un-verified later or the record is old.' };
    },
  },
  {
    id: 'payout_early', title: 'Subcontractors paid only when the job is ready to pay', finding: 'F12 · Q11', reads: 'SubcontractorPayout + QuoteReport + Quote',
    cols: [['quote', 'Quote'], ['trade', 'Trade'], ['date', 'Paid'], ['amount', 'Amount'], ['p2', 'P2 verified'], ['start', 'Job start date']],
    async run(d) {
      const [{ items: payouts }, { items: reps }, { items: quotes }] = [await d.payouts(), await d.allReports(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const p2Verified = new Set(reps.filter((r) => r.payment_2_verified === true).map((r) => r.quote_id));
      const job = (q) => { const main = q?.parent_quote_id ? qById.get(q.parent_quote_id) || q : q; return main ? [main, ...quotes.filter((x) => x.parent_quote_id === main.id)] : []; };
      const rows = payouts.map((p) => {
        const q = qById.get(p.quote_id), group = job(q);
        // the app's rule (getSubcontractorPayables): payable once P2 is verified on any quote of the job, or the job has a start date
        const p2 = group.some((x) => p2Verified.has(x.id)), start = group.map((x) => day(x.job_start_date)).filter(Boolean)[0] || '';
        let why = '', result = 'pass';
        if (!q) { why = 'its quote does not exist'; result = 'fail'; }
        else if (!p2 && !start) { why = 'paid before the job was ready to pay (P2 not verified and no job start date)'; result = 'fail'; }
        else if (!p2) { why = `paid before P2 was verified: the app allows it because the job has a start date (${start}); business rule question 11 is still open`; result = 'info'; }
        return { id: p.id, result, why, quote: q?.quote_number || '—', trade: p.trade || '—', date: day(p.payout_date || p.created_date), amount: money(num(p.payout_amount)), p2: p2 ? 'yes' : 'no', start: start || '—', link: quoteLink(q && p.quote_id) };
      });
      return { rows, note: 'All payouts and all payment schedules are read (a from date is not used here). The app lists a job as payable once P2 is verified on any quote of the job, or once the job has a start date (getSubcontractorPayables). The brief says "at P2"; business rule question 11 (P2 or full payment) is still open with the owner.' };
    },
  },
  {
    id: 'addons_cancelled', title: 'Cancelled jobs have no add-ons still sold', finding: 'Q38 · M18', reads: 'Quote',
    cols: [['addon', 'Add-on / credit'], ['main', 'Main job'], ['status', 'Status'], ['total', 'Total']],
    async run(d) {
      const { items: quotes } = await d.quotes();
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const root = (q) => { let x = q, n = 0; while (x?.parent_quote_id && qById.get(x.parent_quote_id) && n++ < 5) x = qById.get(x.parent_quote_id); return x; };
      const rows = [];
      for (const a of quotes) {
        if (!a.parent_quote_id || a.is_deleted) continue;
        const main = root(a);
        if (!main || main === a || main.status !== 'Cancelled') continue;
        const live = SOLD.has(a.status), t = qTotal(a), kind = t < 0 ? 'credit' : 'add-on';
        rows.push({ id: a.id, result: live ? 'fail' : 'pass', why: live ? `main job cancelled, ${kind} still "${a.status}"` : '', when: day(a.sold_date || a.created_date), addon: `${a.quote_number || '—'} (${kind})`, main: main.quote_number || '—', status: a.status || '—', total: money(t), link: quoteLink(a.id) });
      }
      return { rows, note: 'One row per add-on or credit of a cancelled main job (add-ons of add-ons included). Test Lab Q38 reproduces this: cancelling a sold job leaves its add-ons sold. Whether an add-on may stay sold (for example one already paid in full) is an owner decision (business rule 12): until it is answered, review each row rather than treat it as an error.' };
    },
  },

  {
    id: 'lead_type_switches', title: 'One lead-type switch per type and store', finding: 'H31', reads: 'LeadTypeIntakeControl',
    cols: [['type', 'Lead type'], ['where', 'Applies to'], ['enabled', 'This copy'], ['changed', 'Last changed'], ['copies', 'Copies']],
    async run(d) {
      const { items } = await d.switches();
      const groups = {};
      for (const c of items) (groups[`${c.lead_type}|${String(c.store_number || '').trim()}`] ||= []).push(c); // the app trims store numbers
      const rows = [];
      let ignored = 0;
      for (const list of Object.values(groups)) {
        // The app reads the switches newest first and lets each later one overwrite the earlier one: the OLDEST copy wins (base44/shared/leadTypeIntake.ts).
        list.sort((a, b) => String(b.updated_date || b.created_date).localeCompare(String(a.updated_date || a.created_date)));
        const newest = list[0], wins = list[list.length - 1];
        const conflict = list.length > 1 && Boolean(newest.enabled) !== Boolean(wins.enabled);
        if (conflict) ignored += 1;
        list.forEach((c, i) => {
          let why = '', result = 'pass';
          if (list.length > 1 && conflict) { result = 'fail'; why = i === 0 ? `latest change (${c.enabled ? 'on' : 'off'}) is ignored: the oldest copy (${wins.enabled ? 'on' : 'off'}) wins` : c === wins ? `${list.length} copies that disagree: the app follows this oldest one` : `${list.length} copies of the same switch`; }
          else if (list.length > 1) { result = 'info'; why = `${list.length} copies, all ${c.enabled ? 'on' : 'off'}: harmless today, but a later change to one copy may be ignored`; }
          rows.push({ id: c.id, result, why, type: c.lead_type || '—', where: String(c.store_number || '').trim() ? `store ${String(c.store_number).trim()}` : 'all stores (global)', enabled: c.enabled ? 'on' : 'off', changed: day(c.updated_date || c.created_date), copies: String(list.length), link: `${LIVE_APP}/lead-automation` });
        });
      }
      const dupGroups = Object.values(groups).filter((l) => l.length > 1).length;
      return { rows, note: `${items.length} switches for ${Object.keys(groups).length} type/store pairs; ${dupGroups} pair(s) have more than one copy; in ${ignored} the copies disagree, so the latest change is being ignored. The app reads at most 2,000 switches (base44/shared/leadTypeIntake.ts): ${items.length} now.` };
    },
  },
  {
    id: 'customers', title: 'Customer and lead links point to existing records', finding: 'D10', reads: 'Customer + Lead (links only)',
    cols: [['kind', 'Record'], ['region', 'Region'], ['created', 'Created'], ['lead', 'Link']],
    async run(d) {
      const [{ items: custs }, { items: leads }] = [await d.customers(), await d.leads()];
      const leadIds = new Set(leads.map((l) => l.id)), custIds = new Set(custs.map((c) => c.id));
      const perLead = {};
      for (const c of custs) if (c.lead_id) (perLead[c.lead_id] ||= []).push(c.id);
      const rows = custs.map((c) => {
        let why = '', result = 'pass';
        if (c.lead_id && perLead[c.lead_id].length > 1) { why = `${perLead[c.lead_id].length} customer records for the same lead`; result = 'fail'; }
        // deleteLeadCascade removes quotes and leads, never the customer: a customer of a deleted lead is left behind (expected)
        else if (c.lead_id && !d.since && !leadIds.has(c.lead_id)) { why = 'its lead was deleted; the customer record was left behind'; result = 'info'; }
        return { id: c.id, result, why, kind: 'Customer', region: c.region || '—', created: day(c.created_date), lead: c.lead_id ? `${leadIds.has(c.lead_id) ? 'lead linked' : d.since ? 'lead not read' : 'lead deleted'} (…${String(c.lead_id).slice(-6)})` : 'no lead', link: c.lead_id && leadIds.has(c.lead_id) ? `${LIVE_APP}/leads?leadId=${c.lead_id}` : `${LIVE_APP}/customers` };
      });
      // the app's main link is Lead.customer_id (createQuoteFromLead, hdLeadIntake): a lead pointing at a missing customer is broken
      for (const l of leads) if (l.customer_id && !custIds.has(l.customer_id)) rows.push({ id: l.id, result: 'fail', why: 'this lead points to a customer record that does not exist', kind: 'Lead', region: '—', created: day(l.created_date), lead: 'customer missing', link: `${LIVE_APP}/leads?leadId=${l.id}` });
      const shared = {};
      for (const l of leads) if (l.customer_id) shared[l.customer_id] = (shared[l.customer_id] || 0) + 1;
      const multi = Object.values(shared).filter((n) => n > 1).length;
      const noLead = custs.filter((c) => !c.lead_id).length;
      const dupLeads = Object.values(perLead).filter((v) => v.length > 1).length;
      return { rows, note: `${dupLeads} lead(s) have more than one customer record (the Link column ends with the lead id, to group them). ${custs.length} customer records; ${noLead} have no lead (allowed: Home Depot intake links from the lead instead). ${multi} customer record(s) are shared by several leads (normal for a returning customer). Only the links are checked: finding the same person entered twice would need names, emails or phones, which the monitor never reads.` };
    },
  },

];

/**
 * "Still happening?": when the failing records were created. Uses the row's own date
 * (created / date / started); rows without a date are counted as "no date".
 */
export function recentOf(rows) {
  const now = Date.now(), dates = [];
  let undated = 0;
  for (const r of rows) {
    if (r.result !== 'fail') continue;
    const d = r.when || r.created || r.date || r.started || '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dates.push(d); else undated += 1;
  }
  dates.sort();
  const within = (days) => dates.filter((d) => now - Date.parse(d + 'T12:00:00Z') <= days * 86400000).length;
  return { last7: within(7), last30: within(30), newest: dates[dates.length - 1] || '', oldest: dates[0] || '', undated };
}

/** Run the checks; `onStep(text)` reports progress. Each check's error is kept, the others still run. */
export async function runChecks(s, { since = '', ids = null, onStep = () => {}, full = false } = {}) {
  // how each kind of data was read this run: from the copy as it was, the copy plus changes, or everything
  const reads = [];
  const d = loaders(s, since, (t) => onStep(t), { full, report: (i) => { const k = reads.findIndex((x) => x.name === i.name); if (k < 0) reads.push(i); else if (i.mode !== 'copy') reads[k] = { ...i, requests: i.requests + reads[k].requests }; } });
  d.since = since;
  const out = [];
  for (const c of CHECKS.filter((x) => !ids || ids.includes(x.id))) {
    onStep(c.title);
    const t0 = Date.now(), r0 = s.stats.requests;
    try {
      const r = await c.run(d);
      const failed = r.rows.filter((x) => x.result === 'fail').length, info = r.rows.filter((x) => x.result === 'info').length;
      out.push({ id: c.id, title: c.title, finding: c.finding, reads: c.reads, since: c.since && since ? `${c.since} from ${since}` : '', cols: c.cols, status: r.overall || (failed ? 'fail' : 'pass'), checked: r.rows.length, failed, info, passed: r.rows.length - failed - info, recent: recentOf(r.rows), note: r.note, rows: r.rows, ms: Date.now() - t0, requests: s.stats.requests - r0 });
    } catch (err) {
      if (err.stopped || err.limit) { out.push({ id: c.id, title: c.title, finding: c.finding, status: 'error', error: err.message, rows: [], cols: c.cols }); break; }
      out.push({ id: c.id, title: c.title, finding: c.finding, status: 'error', error: err.message, rows: [], cols: c.cols, ms: Date.now() - t0, requests: s.stats.requests - r0 });
    }
  }
  out.reads = reads;
  return out;
}
