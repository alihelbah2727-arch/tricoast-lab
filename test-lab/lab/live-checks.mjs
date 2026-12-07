// 🩺 Live monitor checks: each reads named, non-personal fields from live (lab/live.mjs),
// and returns one row per record checked: pass / fail, and why it failed, in plain words.
// Rows hold record ids, dates, statuses and amounts only: never names, emails, phones,
// addresses or notes (those fields are never even requested).

import { LIVE_APP } from './live.mjs';

const SOLD = new Set(['Sold', 'Sold Paid in Full']);
const ROLES = ['admin', 'user', 'sales_manager', 'scheduling', 'po_orderer', 'contractor', 'subcontractor', 'finance', 'data_admin', 'project_manager', 'senior_project_manager', 'operations_manager', 'contract_admin'];
const ADMIN_LEVEL = new Set(['admin', 'data_admin', 'finance', 'contract_admin', 'sales_manager']);
const day = (d) => (d ? String(d).slice(0, 10) : '');
const money = (n) => (Number.isFinite(n) ? `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Number(v) : null);
const daysAgo = (d) => (d ? Math.floor((Date.now() - Date.parse(d)) / 86400000) : null);
const quoteLink = (id) => (id ? `${LIVE_APP}/quote/${id}` : null);

/**
 * Data loaders shared by the checks of one run (each data type is read once).
 * `since` (YYYY-MM-DD) limits the big tables to records created from that date.
 */
function loaders(s, since, progress) {
  const cache = {};
  const from = since ? { created_date: { $gte: since } } : undefined;
  const load = (key, entity, fields, query) => (cache[key] ||= s.all(entity, { fields, query, sort: '-created_date', max: 20000, onPage: (n) => progress(`${entity}: ${n} read`) }));
  return {
    backups: () => load('backups', 'BackupRun', ['id', 'created_date', 'status', 'trigger', 'run_date', 'started_at', 'completed_at', 'verified', 'entities_failed', 'count_mismatches', 'missing_object_count', 'size_mismatch_count']),
    leads: () => load('leads', 'Lead', ['id', 'lead_number', 'created_date', 'status'], from),
    quotes: () => load('quotes', 'Quote', ['id', 'quote_number', 'status', 'is_deleted', 'sold_date', 'created_date', 'total', 'manual_total_override', 'parent_quote_id']),
    reports: () => load('reports', 'QuoteReport', ['id', 'quote_id', 'created_date', 'payment_1_amount', 'payment_2_amount', 'payment_3_amount'], from),
    locks: () => load('locks', 'ContractValueLock', ['id', 'quote_id', 'locked_at', 'locked_trigger', 'reconciliation_status', 'mismatch_amount', 'created_date']),
    users: () => load('users', 'User', ['id', 'role', 'last_active_at', 'created_date']),
  };
}

export const CHECKS = [
  {
    id: 'backups', title: 'Backups run and succeed', finding: 'Phase 0 · D24', reads: 'BackupRun',
    cols: [['started', 'Started'], ['status', 'Status'], ['verified', 'Verified'], ['problems', 'Failed / mismatched']],
    async run(d) {
      const { items } = await d.backups();
      const rows = items.map((b) => {
        const why = [];
        if (b.status !== 'completed') why.push(`status "${b.status || 'none'}"`);
        if (b.verified === false) why.push('not verified');
        if (num(b.entities_failed)) why.push(`${b.entities_failed} data type(s) failed`);
        if (num(b.missing_object_count)) why.push(`${b.missing_object_count} file(s) missing`);
        if (num(b.count_mismatches)) why.push(`${b.count_mismatches} count mismatch(es)`);
        if (num(b.size_mismatch_count)) why.push(`${b.size_mismatch_count} size mismatch(es)`);
        return { id: b.id, result: why.length ? 'fail' : 'pass', why: why.join('; '), started: day(b.started_at || b.run_date || b.created_date), status: b.status || '—', verified: b.verified === true ? 'yes' : b.verified === false ? 'no' : '—', problems: [b.entities_failed, b.missing_object_count, b.count_mismatches].map((x) => num(x) || 0).join(' / ') };
      });
      const good = items.filter((b) => b.status === 'completed' && b.verified !== false).map((b) => b.completed_at || b.started_at || b.created_date).filter(Boolean).sort().pop();
      const age = daysAgo(good);
      const extra = good ? `Last good backup: ${day(good)} (${age} day${age === 1 ? '' : 's'} ago).` : 'No good backup found.';
      return { rows, overall: !good || age > 2 ? 'fail' : undefined, note: extra + (age > 2 ? ' Backups are expected nightly.' : '') };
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
      return { rows, note: `${dupNums} lead number(s) used more than once.${capped ? ' (Stopped at the read limit: use a from date.)' : ''}` };
    },
  },
  {
    id: 'schedules', title: 'One payment schedule per sold quote', finding: 'D22 · D13', reads: 'QuoteReport + Quote', since: 'created_date (schedules)',
    cols: [['kind', 'Record'], ['quote', 'Quote'], ['quote_status', 'Quote status'], ['created', 'Created']],
    async run(d) {
      const [{ items: reps }, { items: quotes }] = [await d.reports(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const perQuote = {};
      for (const r of reps) if (r.quote_id) (perQuote[r.quote_id] ||= []).push(r.id);
      const rows = reps.map((r) => {
        const q = qById.get(r.quote_id);
        const why = !r.quote_id ? 'not linked to any quote' : !q ? 'its quote does not exist' : q.is_deleted ? 'its quote is deleted' : perQuote[r.quote_id].length > 1 ? `${perQuote[r.quote_id].length} schedules for the same quote` : '';
        return { id: r.id, result: why ? 'fail' : 'pass', why, kind: 'Payment schedule', quote: q?.quote_number || (r.quote_id ? r.quote_id.slice(-6) : '—'), quote_status: q ? (q.is_deleted ? 'deleted' : q.status || '—') : 'missing', created: day(r.created_date), link: quoteLink(q && r.quote_id) };
      });
      // Sold quotes with no schedule (only when schedules were read in full).
      if (!d.since) for (const q of quotes) if (SOLD.has(q.status) && !q.is_deleted && !perQuote[q.id]) rows.push({ id: q.id, result: 'fail', why: 'sold, but has no payment schedule', kind: 'Sold quote', quote: q.quote_number || '—', quote_status: q.status, created: day(q.sold_date || q.created_date), link: quoteLink(q.id) });
      const dups = Object.values(perQuote).filter((v) => v.length > 1).length;
      return { rows, note: `${reps.length} schedules for ${Object.keys(perQuote).length} quotes; ${dups} quote(s) have more than one.${d.since ? ' Sold quotes without a schedule are only counted without a from date.' : ''}` };
    },
  },
  {
    id: 'schedule_totals', title: 'Payment schedule adds up to the quote total', finding: 'M-series · D22', reads: 'QuoteReport + Quote', since: 'created_date (schedules)',
    cols: [['quote', 'Quote'], ['type', 'Quote type'], ['total', 'Quote total'], ['sum', 'P1 + P2 + P3'], ['diff', 'Difference']],
    async run(d) {
      const [{ items: reps }, { items: quotes }] = [await d.reports(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const rows = [];
      for (const r of reps) {
        const q = qById.get(r.quote_id);
        if (!q || q.is_deleted || !SOLD.has(q.status)) continue; // only sold, existing quotes
        const total = num(q.manual_total_override) ?? num(q.total);
        const parts = [r.payment_1_amount, r.payment_2_amount, r.payment_3_amount].map(num);
        const set = parts.filter((x) => x !== null);
        const sum = Math.round(set.reduce((a, b) => a + b, 0) * 100) / 100;
        const diff = total === null ? null : Math.round((sum - total) * 100) / 100;
        // Plain reasons, most specific first, so the table shows what kind of problem it is.
        const why = (!set.length || sum === 0) && total > 0 ? 'no payment amounts entered (all $0)'
          : total === null ? 'quote has no total'
          : Math.abs(diff) <= 1 ? '' // matches (a credit with matching negative payments is fine too)
          : total <= 0 ? `quote total is ${money(total)} (a credit) but the payments add up to ${money(sum)}`
          : `payments ${diff > 0 ? 'exceed' : 'fall short of'} the total by ${money(Math.abs(diff))}`;
        rows.push({ id: r.id, result: why ? 'fail' : 'pass', why, quote: q.quote_number || '—', type: q.parent_quote_id ? 'add-on' : 'main', total: money(total), sum: set.length ? money(sum) : '—', diff: diff === null || !set.length || sum === 0 ? '—' : money(diff), link: quoteLink(q.id) });
      }
      return { rows, note: 'Sold quotes only. A difference of up to $1 counts as rounding.' };
    },
  },
  {
    id: 'locks', title: 'Sold jobs have a contract value lock', finding: 'C01 · D13', reads: 'ContractValueLock + Quote',
    cols: [['kind', 'Record'], ['quote', 'Quote'], ['date', 'Sold / locked'], ['state', 'Lock check']],
    async run(d) {
      const [{ items: locks }, { items: quotes }] = [await d.locks(), await d.quotes()];
      const qById = new Map(quotes.map((q) => [q.id, q]));
      const perQuote = {};
      for (const l of locks) if (l.quote_id) (perQuote[l.quote_id] ||= []).push(l.id);
      const firstLock = locks.map((l) => l.locked_at || l.created_date).filter(Boolean).sort()[0];
      const rows = locks.map((l) => {
        const q = qById.get(l.quote_id);
        const why = !q ? 'its quote does not exist' : perQuote[l.quote_id].length > 1 ? `${perQuote[l.quote_id].length} locks for the same quote` : l.reconciliation_status === 'mismatch_review' ? `flagged: value differs by ${money(num(l.mismatch_amount))}` : '';
        return { id: l.id, result: why ? 'fail' : 'pass', why, kind: 'Lock', quote: q?.quote_number || '—', date: day(l.locked_at || l.created_date), state: l.reconciliation_status || 'not_checked', link: quoteLink(q && l.quote_id) };
      });
      for (const q of quotes) {
        const sold = q.sold_date || q.created_date;
        if (SOLD.has(q.status) && !q.is_deleted && !perQuote[q.id] && firstLock && sold >= firstLock) rows.push({ id: q.id, result: 'fail', why: 'sold, but has no contract value lock', kind: 'Sold quote', quote: q.quote_number || '—', date: day(sold), state: '—', link: quoteLink(q.id) });
      }
      return { rows, note: firstLock ? `Locks exist from ${day(firstLock)}; quotes sold before that date are not counted.` : 'No locks found on live.' };
    },
  },
  {
    id: 'roles', title: 'Roles: known, and admin access in use', finding: 'Phase 0 · S1 · S22', reads: 'User',
    cols: [['role', 'Role'], ['active', 'Last active'], ['created', 'Created']],
    async run(d) {
      let items;
      try { ({ items } = await d.users()); }
      catch (err) { if (/User entity|users endpoints/i.test(err.message)) throw new Error('Base44 does not let an access token read the list of users (it keeps users in a separate service). Review roles on the Users page of the app for now.'); throw err; }
      const rows = items.map((u) => {
        const age = daysAgo(u.last_active_at);
        const why = !u.role ? 'no role' : !ROLES.includes(u.role) ? `unknown role "${u.role}"` : ADMIN_LEVEL.has(u.role) && (age === null || age > 90) ? `${u.role} access, ${age === null ? 'never active' : `not active for ${age} days`}` : '';
        return { id: u.id, result: why ? 'fail' : 'pass', why, role: u.role || '—', active: day(u.last_active_at) || 'never', created: day(u.created_date), link: `${LIVE_APP}/users` };
      });
      const byRole = {};
      for (const u of items) byRole[u.role || '(none)'] = (byRole[u.role || '(none)'] || 0) + 1;
      return { rows, note: 'Accounts per role: ' + Object.entries(byRole).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(' · ') };
    },
  },
];

/** Run the checks; `onStep(text)` reports progress. Each check's error is kept, the others still run. */
export async function runChecks(s, { since = '', ids = null, onStep = () => {} } = {}) {
  const d = loaders(s, since, (t) => onStep(t));
  d.since = since;
  const out = [];
  for (const c of CHECKS.filter((x) => !ids || ids.includes(x.id))) {
    onStep(c.title);
    const t0 = Date.now(), r0 = s.stats.requests;
    try {
      const r = await c.run(d);
      const failed = r.rows.filter((x) => x.result === 'fail').length;
      out.push({ id: c.id, title: c.title, finding: c.finding, reads: c.reads, since: c.since && since ? `${c.since} from ${since}` : '', cols: c.cols, status: r.overall || (failed ? 'fail' : 'pass'), checked: r.rows.length, failed, passed: r.rows.length - failed, note: r.note, rows: r.rows, ms: Date.now() - t0, requests: s.stats.requests - r0 });
    } catch (err) {
      if (err.stopped || err.limit) { out.push({ id: c.id, title: c.title, finding: c.finding, status: 'error', error: err.message, rows: [], cols: c.cols }); break; }
      out.push({ id: c.id, title: c.title, finding: c.finding, status: 'error', error: err.message, rows: [], cols: c.cols, ms: Date.now() - t0, requests: s.stats.requests - r0 });
    }
  }
  return out;
}
