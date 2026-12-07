// 🛠 Repair plans: what a one-off repair of the records a live check found would change.
// The fixes in the code only change what happens from now on; records already wrong stay wrong.
// This turns the failing rows of the last checks run into a plan: one line per record with
// the change (before -> after where known), how to do it in the app (an existing app function,
// or by hand on a screen), and whether it needs a decision first.
//
// Nothing here touches the live system: it reads the saved checks run (results/live/).
// The plan is for people to review and carry out in the app; the lab never writes to live.

const ID = /^[a-f0-9]{24}$/;
const num = (v) => { const n = parseInt(String(v ?? '').trim(), 10); return Number.isNaN(n) ? null : n; };

/** How each kind of repair is done, and who decides. */
const HOW = {
  backfill: 'Admin runs the app function backfillLeadNumbers (gives every lead without a number the next one, oldest first)',
  renumber: 'By hand: open the lead and change its lead number (no app function renumbers a duplicate)',
  autoPopulate: 'Run the app function autoPopulatePayments with { quote_id } (creates the 40/40/20 or single-payment schedule; merges duplicate schedules, keeping the one with the most payment data)',
  lockValue: 'Run the app function lockContractValue with { quote_id } (admin, finance or contract admin)',
  deleteLock: 'Data admin deletes this lock record (the quote keeps the lock it points to)',
  correctValue: 'Finance reviews and uses Correct contract value (correctContractValue) on the quote',
  financeReview: 'Finance compares the payment schedule with the contract and edits the amounts on the quote\'s payments',
  resend: 'Open the quote and send the email again from the app',
  closeCall: 'Data admin sets the call log to "no_answer" with an end time (the 10-minute clean-up never reaches it)',
  saveOrder: 'Open the order (link) and press Save: the edit screen writes the total from its items',
  cleanupLink: 'Data admin clears the broken link on the lead',
};

/** One plan per check id. Returns { id, title, summary, decisions, lines: [{ id, link, change, before, after, how, decision }] }. */
const PLANS = {
  lead_numbers(c) {
    const rows = c.rows || [];
    const lines = [];
    // Highest number on record (all leads are rows when the run had no from date)
    let max = 1000;
    for (const r of rows) { const n = num(r.number); if (n !== null && n > max) max = n; }
    const missing = rows.filter((r) => r.result === 'fail' && /no lead number/.test(r.why)).sort((a, b) => String(a.created).localeCompare(String(b.created)));
    let next = max;
    for (const r of missing) { next += 1; lines.push({ id: r.id, link: r.link, change: 'give the lead a number', before: '—', after: String(next), how: HOW.backfill }); }
    // Shared numbers: the oldest lead keeps it, the others get new numbers after the backfilled ones
    const groups = {};
    for (const r of rows) if (r.result === 'fail' && /number shared/.test(r.why)) (groups[r.number] ||= []).push(r);
    for (const [n, list] of Object.entries(groups)) {
      list.sort((a, b) => String(a.created).localeCompare(String(b.created)));
      list.slice(1).forEach((r) => { next += 1; lines.push({ id: r.id, link: r.link, change: `duplicate number ${n}: the oldest lead (${list[0].created}) keeps it`, before: n, after: String(next), how: HOW.renumber }); });
    }
    const decisions = [];
    if (c.since) decisions.push('This run used a from date, so the highest existing number may be higher than shown: rerun the checks without a from date first.');
    if (max >= 1e8) decisions.push(`Numbers continue from the highest on record (${max.toLocaleString()}, a 9-digit number). Whether lead numbers should look like that is an owner decision (H08); backfillLeadNumbers continues from the highest whatever it is.`);
    return { summary: `${missing.length} lead(s) get a number (from ${max + 1}, oldest first, as backfillLeadNumbers does); ${lines.length - missing.length} lead(s) with a shared number get a new one.`, decisions, lines };
  },
  schedules(c) {
    const lines = [], decisions = [];
    for (const r of c.rows || []) {
      if (r.result !== 'fail') continue;
      if (/no payment schedule/.test(r.why)) lines.push({ id: r.id, link: r.link, change: 'create the payment schedule', before: 'none', after: 'schedule from the quote total', how: HOW.autoPopulate });
      else if (/quote reports for the same/.test(r.why)) lines.push({ id: r.id, link: r.link, change: `merge duplicate schedules of ${r.quote}`, before: r.why, after: 'one schedule', how: HOW.autoPopulate });
      else if (/permanently deleted/.test(r.why)) lines.push({ id: r.id, link: r.link, change: 'schedule left behind by a deleted quote (has amounts)', before: 'kept', after: 'owner decides: keep for the records or delete', how: 'Owner decision, then data admin', decision: true });
      else lines.push({ id: r.id, link: r.link, change: r.why, before: '', after: '', how: 'Review by hand', decision: true });
    }
    // duplicates: one autoPopulatePayments call per quote is enough
    const seen = new Set();
    const out = lines.filter((l) => { if (!/^merge duplicate/.test(l.change)) return true; if (seen.has(l.change)) return false; seen.add(l.change); return true; });
    if (out.some((l) => l.decision)) decisions.push('Schedules left behind by permanently deleted quotes: keep them as records, or delete them? (They still carry payment amounts.)');
    return { summary: `${out.filter((l) => /create/.test(l.change)).length} schedule(s) to create, ${out.filter((l) => /^merge/.test(l.change)).length} quote(s) with duplicate schedules to merge, ${out.filter((l) => l.decision).length} left-behind schedule(s) for a decision.`, decisions, lines: out };
  },
  schedule_totals(c) {
    const lines = (c.rows || []).filter((r) => r.result === 'fail').map((r) => ({ id: r.id, link: r.link, change: `${r.quote} (${r.type}): ${r.why}`, before: r.sum, after: `quote total ${r.total}${r.locked && r.locked !== '—' ? ` (lock ${r.locked})` : ''}`, how: HOW.financeReview, decision: true }));
    return { summary: `${lines.length} schedule(s) for finance to review. Not automatic: the right amounts depend on what was agreed and paid.`, decisions: lines.length ? ['Finance: for each, is the schedule or the quote total right?'] : [], lines };
  },
  locks(c) {
    const lines = [];
    for (const r of c.rows || []) {
      if (r.result === 'fail' && /^extra lock/.test(r.why)) lines.push({ id: r.id, link: r.link, change: `extra lock on ${r.quote}`, before: 'lock record', after: 'deleted', how: HOW.deleteLock, decision: true });
      else if (r.result === 'fail' && /quote does not exist/.test(r.why)) lines.push({ id: r.id, link: r.link, change: 'lock of a permanently deleted quote', before: 'lock record', after: 'deleted', how: HOW.deleteLock, decision: true });
      else if (r.result === 'fail' && /has no contract value lock/.test(r.why)) lines.push({ id: r.id, link: r.link, change: `lock ${r.quote}`, before: 'no lock', after: 'locked at its current value', how: HOW.lockValue });
      else if (/waiting for finance review/.test(r.why)) lines.push({ id: r.id, link: r.link, change: `${r.quote}: ${r.why}`, before: 'mismatch_review', after: 'reviewed', how: HOW.correctValue, decision: true });
    }
    return { summary: `${lines.filter((l) => /^extra/.test(l.change)).length} extra lock(s) and ${lines.filter((l) => /deleted quote/.test(l.change)).length} orphan lock(s) to delete, ${lines.filter((l) => l.how === HOW.lockValue).length} quote(s) to lock, ${lines.filter((l) => /mismatch_review/.test(l.before)).length} waiting for finance review.`, decisions: lines.some((l) => /^extra|deleted quote/.test(l.change)) ? ['Finance signs off before lock records are deleted (they are the audit record of the agreed value).'] : [], lines };
  },
  emails(c) {
    const lines = (c.rows || []).filter((r) => r.result === 'fail').map((r) => ({ id: r.id, link: r.link, change: `${r.type} email: ${r.why}`, before: r.status, after: 'sent', how: r.link ? HOW.resend : 'By hand (no quote linked)' }));
    return { summary: `${lines.length} email(s) to check and send again if still needed (some may no longer be wanted).`, decisions: lines.length ? ['Are these emails still needed? Old scope or quote emails may be out of date.'] : [], lines };
  },
  ai_calls(c) {
    const lines = (c.rows || []).filter((r) => r.result === 'fail').map((r) => ({ id: r.id, link: r.link, change: `${r.kind}: ${r.why}`, before: r.status, after: r.kind === 'AI call' ? 'no_answer (closed)' : 'queued or failed', how: HOW.closeCall }));
    return { summary: `${lines.length} stuck call record(s) to close. Future calls are fixed by the address change (L17) once released.`, decisions: [], lines };
  },
  zero_orders(c) {
    const lines = (c.rows || []).filter((r) => r.result === 'fail').map((r) => ({ id: r.id, link: r.link, change: `order ${r.order}: ${r.why}`, before: r.total, after: String(r.lines || '').replace(/ \(\d+\)$/, ''), how: HOW.saveOrder }));
    const over = lines.filter((l) => { const v = Number(String(l.after).replace(/[$,]/g, '')); return v >= 5000; }).length;
    return { summary: `${lines.length} order total(s) to write from their items${over ? `; ${over} will reach $5,000 and then need approval in the Purchasing Hub` : ''}.`, decisions: over ? ['Orders that reach $5,000 will need approval once their totals are right: expected, but tell purchasing first.'] : [], lines };
  },
  addons_cancelled(c) {
    const lines = (c.rows || []).filter((r) => r.result === 'fail').map((r) => ({ id: r.id, link: r.link, change: `${r.addon} of cancelled job ${r.main}`, before: r.status, after: 'owner decides: cancel it or leave it', how: 'Owner decision (business rule 12), then cancel the add-on in the app', decision: true }));
    return { summary: `${lines.length} add-on(s) of cancelled jobs for a decision.`, decisions: lines.length ? ['May an add-on of a cancelled job stay sold (for example when it was paid in full)?'] : [], lines };
  },
  customers(c) {
    const lines = [];
    for (const r of c.rows || []) {
      if (r.result !== 'fail') continue;
      if (/customer records for the same lead/.test(r.why)) lines.push({ id: r.id, link: r.link, change: `${r.why} (${r.lead})`, before: 'several customer records', after: 'one (merge by hand)', how: 'By hand: compare the records on the Customers page and keep one', decision: true });
      else if (/customer record that does not exist/.test(r.why)) lines.push({ id: r.id, link: r.link, change: r.why, before: 'broken link', after: 'link cleared or pointed at the right customer', how: HOW.cleanupLink });
    }
    return { summary: `${lines.filter((l) => l.decision).length} duplicate customer record(s) to merge by hand, ${lines.filter((l) => !l.decision).length} broken lead link(s).`, decisions: lines.some((l) => l.decision) ? ['Which customer record to keep when a lead has several (they may hold different quotes)?'] : [], lines };
  },
};

/** The repair plan for one check of a saved run, or null when the check has none. */
export function repairPlan(run, checkId) {
  const c = (run?.checks || []).find((x) => x.id === checkId);
  if (!c) return null;
  const make = PLANS[checkId];
  if (!make) return { id: c.id, title: c.title, summary: c.failed ? 'No repair plan for this check yet.' : 'Nothing to repair.', decisions: [], lines: [] };
  const p = make(c);
  for (const l of p.lines) if (!ID.test(String(l.id))) l.id = String(l.id);
  return { id: c.id, title: c.title, at: run.at, since: run.since || '', ...p };
}

/** Which checks have a plan with something to do (for the buttons). */
export function repairCounts(run) {
  const out = {};
  for (const c of run?.checks || []) if (PLANS[c.id] && c.failed) out[c.id] = repairPlan(run, c.id).lines.length;
  return out;
}

/** The plan as CSV (record ids, numbers and amounts only: the checks never read personal data). */
export function planCsv(p) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return ['record_id,link,change,before,after,how,needs_decision', ...p.lines.map((l) => [l.id, l.link || '', l.change, l.before, l.after, l.how, l.decision ? 'yes' : ''].map(q).join(','))].join('\r\n');
}
