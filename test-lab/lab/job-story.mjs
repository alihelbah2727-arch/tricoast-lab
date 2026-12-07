// 📜 Job flow: the whole path of one job (a quote and its lead) through the 9 stages,
// as data the page draws as a flow chart. Works on the live system (read-only, through
// lab/live.mjs) or on the Test Lab's own database (fake data), with the same code.
//
// Privacy: only record ids, quote / lead / order numbers, dates, statuses, types and
// amounts are read. Never names, emails, phones, addresses, notes or free text.

export const STAGES = [
  ['leads', 'Lead'], ['quotes', 'Site visit & Quote'], ['contract', 'Sold & Contract'], ['payments', 'Payments'],
  ['scheduling', 'Scheduling'], ['materials', 'Materials & Purchasing'], ['jobs', 'Installation & Jobs'],
  ['finance', 'Commission & Finance'], ['after', 'Warranty & Support'],
];
const SOLD = new Set(['Sold', 'Sold Paid in Full']);
const LOCKS_FROM = '2026-10-20'; // contract value locks exist on live from this date
const C = (fields) => ['id', 'created_date', ...fields];

// What is read per record type (non-personal fields only), and how it links to the job.
export const READS = {
  Lead: C(['lead_number', 'lead_type', 'renovation_type', 'store_number', 'status', 'source', 'assigned_at', 'date_lead_captured', 'site_visit_date', 'ai_qualified_at', 'ai_opt_out_at', 'lead_nudge_sent_at']),
  LeadActivity: C(['type', 'old_status', 'new_status', 'follow_up_date']),
  AICallQueue: C(['status', 'attempts', 'max_attempts', 'last_outcome', 'scheduled_call_at', 'last_contacted_at', 'locked_at', 'source']),
  AICallLog: C(['call_status', 'attempt_number', 'qualification_outcome', 'duration_seconds', 'transfer_attempted']),
  Quote: C(['quote_number', 'status', 'is_deleted', 'deleted_at', 'sold_date', 'total', 'manual_total_override', 'parent_quote_id', 'lead_id', 'renovation_type', 'region', 'is_private', 'approval_status', 'cancelled_at', 'cancellation_reason_category', 'documentation_status', 'signed_contract_uploaded_date', 'manually_archived', 'lifecycle_archived_at', 'rep_signature_date', 'customer_signature_date', 'contract_value_lock_id', 'contract_value_locked_at', 'job_start_date']),
  QuoteVersion: C(['version_number', 'total']),
  QuoteSendSnapshot: C(['version_number', 'total', 'sent_at', 'channel']),
  QuoteView: C(['view_type']),
  QuoteActivityLog: C(['action', 'old_value', 'new_value']),
  CustomerSignatureLog: C(['customer_signature_date', 'signed_at']),
  SignedContractUploadLog: C(['uploaded_date', 'file_type']),
  ContractValueLock: C(['locked_at', 'locked_trigger', 'reconciliation_status', 'mismatch_amount', 'revised_value', 'correction_count']),
  QuoteReport: C(['quote_id', 'site_visit_date', ...[1, 2, 3].flatMap((n) => [`payment_${n}_amount`, `payment_${n}_date`, `payment_${n}_verified`, `payment_${n}_status`, `payment_${n}_reprocess_date`, `commission_billed_${n}`, `commission_billed_${n}_date`, `commission_paid_${n}`]), 'addon_payment_date', 'addon_payment_verified']),
  ScheduleTask: C(['trade', 'start_date', 'end_date', 'status']),
  JobSchedulerAssignment: C(['assigned_at']),
  ScheduleRescheduleAlert: C(['trade', 'previous_start_date', 'new_start_date', 'acknowledged_at']),
  RoughMaterialRun: C(['status', 'started_at', 'completed_at', 'list_item_count']),
  MaterialOrder: C(['order_number', 'status', 'po_status', 'approval_status', 'approved_at', 'order_date', 'delivery_date', 'total_amount', 'final_order_sent_date', 'order_confirmation_received_date']),
  MaterialRequest: C(['quantity', 'status', 'needed_by_date', 'fulfilled_at']),
  MaterialLineItem: C(['material_order_id', 'total_allowance']),
  WorkLog: C(['work_date', 'trade']),
  JobIssue: C(['trade', 'status', 'resolved_at']),
  CommissionDeduction: C(['amount', 'deduction_date']),
  SubcontractorPayout: C(['trade', 'payout_amount', 'charge_type', 'payout_date']),
  ContractorInvoice: C(['invoice_date', 'trade', 'total_amount', 'status']),
  EmailLog: C(['type', 'status', 'sent_at', 'delivered_at']),
};
const BY_QUOTE = ['QuoteVersion', 'QuoteSendSnapshot', 'QuoteView', 'QuoteActivityLog', 'CustomerSignatureLog', 'SignedContractUploadLog', 'ContractValueLock', 'QuoteReport', 'ScheduleTask', 'JobSchedulerAssignment', 'ScheduleRescheduleAlert', 'RoughMaterialRun', 'MaterialOrder', 'MaterialRequest', 'MaterialLineItem', 'WorkLog', 'JobIssue', 'CommissionDeduction', 'SubcontractorPayout', 'ContractorInvoice', 'EmailLog'];
const BY_LEAD = ['LeadActivity', 'AICallQueue', 'AICallLog'];

const day = (d) => (d ? String(d).slice(0, 10) : '');
const t = (d) => (d ? String(d).replace('T', ' ').slice(0, 16) : '');
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const money = (n) => (n === null ? '—' : `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const addDays = (d, n) => { if (!d) return null; const x = new Date(String(d).slice(0, 10) + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// today as a LOCAL calendar date (the app's date-only fields are local dates, not UTC)
const today = () => new Date().toLocaleDateString('en-CA');
// Lead.source is free text in the app: only a known source name is shown (and sent to the AI)
const sourceName = (v) => { const x = String(v || ''); return !x ? '' : /home ?depot|\bhd\b/i.test(x) ? 'Home Depot' : /meta|facebook|instagram/i.test(x) ? 'Meta' : /private/i.test(x) ? 'Private' : /manual/i.test(x) ? 'Manual' : /outlook|email/i.test(x) ? 'Email' : /walk/i.test(x) ? 'Walk-in' : /phone/i.test(x) ? 'Phone' : /online|web/i.test(x) ? 'Online' : 'other source'; };
const first = (arr, f) => arr.map(f).filter(Boolean).sort()[0] || null;

/**
 * Build the flow of one job. `src.find(entity, field, value, fields)` returns the records
 * where field = value (only `fields`). `want`: { quoteId | quoteNumber | leadId | leadNumber }.
 * `progress(stageKey, partial)` is called as data arrives, so the page can fill in step by step.
 */
export async function buildJobFlow(src, want, progress = () => {}) {
  // 1. Find the main quote and the lead.
  let quote = null, lead = null;
  if (want.quoteId) quote = (await src.find('Quote', 'id', want.quoteId, READS.Quote))[0] || null;
  else if (want.quoteNumber) quote = (await src.find('Quote', 'quote_number', want.quoteNumber, READS.Quote))[0] || null;
  if (want.leadId || want.leadNumber) lead = (await src.find('Lead', want.leadId ? 'id' : 'lead_number', want.leadId || want.leadNumber, READS.Lead))[0] || null;
  if (quote?.parent_quote_id) { const parent = (await src.find('Quote', 'id', quote.parent_quote_id, READS.Quote))[0]; if (parent) quote = parent; } // start from the main job
  if (!lead && quote?.lead_id) lead = (await src.find('Lead', 'id', quote.lead_id, READS.Lead))[0] || null;
  if (!quote && lead) { const qs = await src.find('Quote', 'lead_id', lead.id, READS.Quote); const mains = qs.filter((q) => !q.parent_quote_id && !q.is_deleted).sort((a, b) => String(b.created_date).localeCompare(String(a.created_date))); quote = mains.find((q) => SOLD.has(q.status) || q.sold_date) || mains[0] || qs[0] || null; }
  if (!quote && !lead) throw Object.assign(new Error('No job found for that number.'), { status: 404 });
  progress('leads', { quote, lead });

  // 2. Read everything linked to the lead and to the quote (and its add-ons).
  const R = {};
  if (lead) for (const e of BY_LEAD) R[e] = await src.find(e, 'lead_id', lead.id, READS[e]);
  const addons = quote ? (await src.find('Quote', 'parent_quote_id', quote.id, READS.Quote)) : [];
  const otherQuotes = lead ? (await src.find('Quote', 'lead_id', lead.id, READS.Quote)).filter((q) => q.id !== quote?.id && !q.parent_quote_id) : [];
  if (quote) for (const e of BY_QUOTE) { R[e] = await src.find(e, 'quote_id', quote.id, READS[e], e === 'QuoteActivityLog' ? { action: 'status_changed' } : undefined); progress(stageOf(e), { entity: e }); }
  if (lead?.lead_number) R.sameNumber = (await src.find('Lead', 'lead_number', lead.lead_number, ['id'])).length;

  return assemble({ quote, lead, R, addons, otherQuotes, capped: [...new Set(src.capped || [])] });
}
function stageOf(e) {
  return /Lead|AICall/.test(e) ? 'leads' : /QuoteVersion|SendSnapshot|QuoteView|ActivityLog/.test(e) ? 'quotes' : /Signature|SignedContract|ValueLock/.test(e) ? 'contract' : e === 'QuoteReport' ? 'payments'
    : /Schedule/.test(e) ? 'scheduling' : /Material|RoughMaterial/.test(e) ? 'materials' : /WorkLog|JobIssue/.test(e) ? 'jobs' : /Commission|Payout|ContractorInvoice/.test(e) ? 'finance' : 'quotes';
}

// ------------------------------------------------------------------ turning records into stages, steps and problems
function assemble({ quote: q, lead: l, R, addons, otherQuotes, capped = [] }) {
  const st = Object.fromEntries(STAGES.map(([k, name]) => [k, { key: k, name, steps: [], problems: 0 }]));
  const step = (k, s) => { st[k].steps.push(s); if (s.state === 'bad' || s.state === 'missing') st[k].problems += 1; return s; };
  const at = (rows) => rows.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  const list = (e) => R[e] || [];
  const cancelled = q?.status === 'Cancelled';
  const sold = q && (SOLD.has(q.status) || (cancelled && Boolean(q.sold_date)));
  const soldDate = q?.sold_date || null;

  // Lead
  if (l) {
    step('leads', { id: l.id, kind: 'Lead', title: `Lead arrived${sourceName(l.source) ? ` (${sourceName(l.source)})` : ''}`, date: l.date_lead_captured || l.created_date, detail: [l.lead_type, l.renovation_type, l.store_number && `store ${l.store_number}`].filter(Boolean).join(' · '), ids: { lead: l.lead_number || null }, state: 'ok' });
    if (!l.lead_number) step('leads', { id: l.id, kind: 'Lead', title: 'No lead number', date: l.created_date, state: 'bad', problem: { text: 'The lead was saved without a lead number.', check: 'lead_numbers', test: 'H07 / D11' } });
    else if (R.sameNumber > 1) step('leads', { id: l.id, kind: 'Lead', title: `Lead number ${l.lead_number} is shared`, date: l.created_date, state: 'bad', problem: { text: `${R.sameNumber} leads have the same number.`, check: 'lead_numbers', test: 'H07' } });
    if (l.assigned_at) step('leads', { id: l.id, kind: 'Lead', title: 'Rep assigned (or last re-assigned)', date: l.assigned_at, state: 'ok' });
    for (const a of list('AICallQueue')) step('leads', { id: a.id, kind: 'AI call queue', title: a.status === 'failed' ? `AI calling stopped after ${a.attempts ?? '?'} attempt(s)` : `AI calling: ${a.status}`, date: a.scheduled_call_at || a.created_date, detail: `${a.attempts ?? 0} of ${a.max_attempts ?? '?'} attempts${a.last_outcome ? ` · last: ${a.last_outcome}` : ''}`, state: a.status === 'failed' ? 'info' : a.status === 'calling' ? 'wait' : 'ok', problem: a.status === 'calling' && Date.now() - Date.parse(a.locked_at || a.scheduled_call_at || a.created_date) > 3600e3 ? { text: 'Still marked "calling" more than an hour after the call started.', check: 'ai_calls' } : undefined });
    for (const c of at(list('AICallLog').map((c) => ({ ...c, date: c.created_date })))) {
      const stuck = c.call_status === 'ringing' && Date.now() - Date.parse(c.created_date) > 3600e3;
      step('leads', { id: c.id, kind: 'AI call', title: `AI call ${c.attempt_number ? '#' + c.attempt_number : ''}: ${c.call_status || '?'}`, date: c.created_date, detail: [c.qualification_outcome, num(c.duration_seconds) ? `${c.duration_seconds}s` : null].filter(Boolean).join(' · '), state: stuck || c.call_status === 'failed' ? 'bad' : 'ok', problem: stuck ? { text: 'The call result never came back: still "ringing".', check: 'ai_calls' } : c.call_status === 'failed' ? { text: 'The AI call failed (the phone service reported an error).', check: 'ai_calls' } : undefined });
    }
    for (const a of list('LeadActivity').filter((x) => x.type === 'status_change')) step('leads', { id: a.id, kind: 'Lead activity', title: `Lead status: ${a.old_status || '?'} → ${a.new_status || '?'}`, date: a.created_date, state: 'ok' });
    const calls = list('LeadActivity').filter((x) => x.type !== 'status_change');
    if (calls.length) step('leads', { id: calls[0].id, kind: 'Lead activity', title: `${calls.length} follow-up activit${calls.length === 1 ? 'y' : 'ies'} logged`, date: first(calls, (x) => x.created_date), detail: [...new Set(calls.map((x) => x.type))].join(', '), state: 'ok' });
    if (l.site_visit_date) { const future = day(l.site_visit_date) > today(); step('quotes', { id: l.id, kind: 'Lead', title: future ? 'Site visit scheduled' : 'Site visit', date: l.site_visit_date, detail: future ? 'not happened yet' : 'the scheduled date (the app does not record the visit itself)', state: future ? 'wait' : 'ok' }); }
  } else step('leads', { title: 'a lead for this quote', state: 'missing', problem: { text: 'The quote is not linked to a lead.' } });
  if (otherQuotes.length) step('leads', { title: `${otherQuotes.length} other quote(s) for this lead`, detail: otherQuotes.map((x) => x.quote_number).join(', '), state: 'ok', ids: { quotes: otherQuotes.map((x) => ({ id: x.id, number: x.quote_number })) } });

  if (!q) return finish(st, { lead: l, quote: null, addons, capped });

  // Site visit & Quote
  step('quotes', { id: q.id, kind: 'Quote', title: 'Quote created', date: q.created_date, detail: q.renovation_type || '', ids: { quote: q.quote_number }, state: 'ok' });
  for (const v of at(list('QuoteVersion').map((v) => ({ ...v, date: v.created_date })))) step('quotes', { id: v.id, kind: 'Quote version', title: `Version ${v.version_number ?? '?'} saved`, date: v.created_date, detail: money(num(v.total)), state: 'ok' });
  if (q.approval_status && q.approval_status !== 'not_required') step('quotes', { id: q.id, kind: 'Quote', title: `Approval: ${q.approval_status}`, detail: q.approval_status === 'rejected' ? 'the approver turned it down (a decision, not an error)' : '', state: q.approval_status === 'rejected' ? 'info' : q.approval_status === 'pending_approval' ? 'wait' : 'ok' });
  for (const s of at(list('QuoteSendSnapshot').map((s) => ({ ...s, date: s.sent_at || s.created_date })))) step('quotes', { id: s.id, kind: 'Quote sent', title: `Sent version saved${s.version_number ? ` (version ${s.version_number})` : ''}`, date: s.date, detail: [s.channel && `by ${String(s.channel).replace(/_/g, ' ')}`, money(num(s.total)), 'saved when the quote is sent (also for an Outlook draft)'].filter(Boolean).join(' · '), state: 'ok' });
  const views = list('QuoteView');
  if (views.length) step('quotes', { id: views[0].id, kind: 'Quote views', title: `Quote link opened ${views.length}×`, date: first(views, (x) => x.created_date), detail: [...new Set(views.map((x) => x.view_type))].join(', ') + ' · includes staff opening the customer link', state: 'ok' });
  for (const a of list('QuoteActivityLog').filter((x) => x.action === 'status_changed')) step('quotes', { id: a.id, kind: 'Quote activity', title: `Status: ${String(a.old_value || '?').slice(0, 30)} → ${String(a.new_value || '?').slice(0, 30)}`, date: a.created_date, state: 'ok' });

  // Sold & Contract
  if (sold || soldDate) {
    step('contract', { id: q.id, kind: 'Quote', title: 'Sold', date: soldDate || null, detail: money(num(q.manual_total_override) ?? num(q.total)) + (soldDate ? '' : ' · sold date not recorded'), state: 'ok' });
    if (q.status === 'Cancelled') step('contract', { id: q.id, kind: 'Quote', title: 'Cancelled after the sale', date: q.cancelled_at || null, detail: [q.cancellation_reason_category && `reason: ${q.cancellation_reason_category}`, q.cancelled_at ? null : 'date not recorded'].filter(Boolean).join(' · '), state: 'stop' });
    const sigs = list('CustomerSignatureLog'), uploads = list('SignedContractUploadLog');
    if (q.rep_signature_date) step('contract', { id: q.id, kind: 'Quote', title: 'Rep signed', date: q.rep_signature_date, state: 'ok' });
    if (q.customer_signature_date) step('contract', { id: q.id, kind: 'Quote', title: 'Customer signed', date: q.customer_signature_date, state: 'ok' });
    for (const s of sigs) step('contract', { id: s.id, kind: 'Signature log', title: 'Customer signature logged', date: s.signed_at || s.customer_signature_date || s.created_date, state: 'ok' });
    for (const u of uploads) step('contract', { id: u.id, kind: 'Signed contract', title: `Signed contract uploaded${u.file_type ? ` (${u.file_type})` : ''}`, date: u.uploaded_date || u.created_date, state: 'ok' });
    if (!q.customer_signature_date && !sigs.length && !uploads.length && !q.signed_contract_uploaded_date) step('contract', { title: 'a signature', state: 'missing', problem: { text: 'Sold, but no customer e-signature and no uploaded signed contract were found.' } });
    const signedDay = day(q.customer_signature_date) || first(sigs, (s) => day(s.signed_at || s.customer_signature_date)) || day(q.signed_contract_uploaded_date) || first(uploads, (u) => day(u.uploaded_date || u.created_date)) || day(soldDate);
    if (signedDay) step('contract', { title: 'Cooling-off period ends (about)', date: addDays(signedDay, 10), detail: `the contract counts 10 days from when the customer receives a signed copy; the lab counts from ${day(q.customer_signature_date) || sigs.length || uploads.length || q.signed_contract_uploaded_date ? 'signing' : 'the sold date (no signing date found)'}`, state: 'info' });
    const locks = at(list('ContractValueLock').map((x) => ({ ...x, date: x.locked_at || x.created_date })));
    const mainLock = locks.find((k) => k.id === q.contract_value_lock_id) || locks[0];
    locks.forEach((k) => { const extra = k !== mainLock; const gap = Math.round((Date.parse(k.date) - Date.parse(mainLock.date)) / 1000); step('contract', { id: k.id, kind: 'Contract value lock', title: !extra ? `Contract value locked${q.contract_value_lock_id === k.id ? ' (the lock the quote uses)' : ''}` : 'Extra contract value lock', date: k.date, detail: [k.locked_trigger && `by: ${k.locked_trigger}`, num(k.revised_value) !== null ? `value ${money(num(k.revised_value))}` : '', k.reconciliation_status === 'mismatch_review' ? `held for review: ${money(num(k.mismatch_amount))} from a line-item recalculation` : k.reconciliation_status].filter(Boolean).join(' · '), state: extra || k.reconciliation_status === 'mismatch_review' ? 'bad' : 'ok',
      problem: extra ? { text: `${locks.length} locks for the same quote (this one ${Math.abs(gap)} s ${gap < 0 ? 'before' : 'after'} the one in use).`, check: 'locks', test: 'contract:C03' } : k.reconciliation_status === 'mismatch_review' ? { text: `Held for review: the sale value differs from a line-item recalculation by ${money(num(k.mismatch_amount))}.`, check: 'locks' } : undefined }); });
    if (!locks.length && soldDate && day(soldDate) >= LOCKS_FROM) step('contract', { title: 'a contract value lock', state: 'missing', problem: { text: 'Sold after locks started (Oct 20), but no contract value lock was created.', check: 'locks', test: 'contract:C01' } });
  } else step('contract', { title: `Not sold (status: ${q.status || '?'})`, state: q.status === 'Cancelled' ? 'skip' : 'none', date: q.cancelled_at || null, detail: q.cancellation_reason_category || '' });

  // Payments: the schedule, then P1, P2, P3 each with their status and commission
  const reps = list('QuoteReport');
  const total = num(q.manual_total_override) ?? num(q.total);
  if (!reps.length) { if (sold) step('payments', { title: 'a payment schedule', state: 'missing', problem: { text: 'Sold, but there is no payment schedule.', check: 'schedules' } }); }
  // When each payment is due by the CONTRACT's terms. The contract form follows buildContractHtmlForQuote:
  // tile install / add-on = 100% at signing; private = P2 at start; BC = P2 at job start; Quebec = P2 during installation;
  // Ontario (default) and Alberta = P2 on delivery. P3 is due on completion.
  // The app itself has no due date: its Overdue Payments screen counts days from the site visit instead.
  // payment_N_date in the app is the date the payment was RECEIVED, not a due date.
  const tasks = list('ScheduleTask').filter((k) => k.start_date);
  const firstStart = (f) => tasks.filter(f).map((k) => day(k.start_date)).sort()[0] || null;
  const workStart = day(q.job_start_date) || firstStart((k) => /labou?r/i.test(k.trade || '')) || firstStart(() => true);
  const firstBooking = firstStart(() => true);
  const workStartFrom = q.job_start_date ? `scheduled job start (Labour)${firstBooking && firstBooking !== day(q.job_start_date) ? `; bookings start ${firstBooking}` : ''}` : workStart ? 'lab estimate: first booking' : null;
  const finished = tasks.length && tasks.every((k) => k.status === 'Completed') ? tasks.map((k) => day(k.end_date || k.start_date)).sort().pop() : null;
  const signedAt = day(q.customer_signature_date) || day(q.signed_contract_uploaded_date) || day(soldDate);
  const todayDay = today();
  const region = String(q.region || '').trim().toLowerCase();
  const form = q.renovation_type === 'Tile Install' ? 'tile' : q.is_private ? 'private' : q.parent_quote_id ? 'addon'
    : ['quebec', 'québec', 'qc', 'montreal', 'montréal', 'quebec city', 'québec city'].includes(region) ? 'quebec'
    : ['british columbia', 'bc', 'vancouver - mainland', 'vancouver mainland', 'victoria', 'kelowna'].includes(region) ? 'bc'
    : ['calgary', 'edmonton'].includes(region) ? 'alberta' : 'ontario';
  const formName = { tile: 'tile install contract', private: 'private contract', addon: 'add-on contract', quebec: 'Quebec contract', bc: 'BC contract', alberta: 'Alberta contract', ontario: 'standard (Ontario) contract' }[form];
  const p2OnDelivery = form === 'ontario' || form === 'alberta';
  const received = list('MaterialOrder').filter((o) => o.po_status === 'Received' && o.delivery_date).map((o) => day(o.delivery_date)).sort()[0] || null;
  const daysLate = (d) => Math.round((Date.parse(todayDay) - Date.parse(d)) / 86400000);
  const dueOf = (n) => {
    const [d, why, until, note] = n === 1 ? [signedAt, 'at signing', 'at signing', ''] : n === 2 ? (p2OnDelivery ? [received, 'on delivery', 'on delivery: no delivery recorded yet', received ? ' (lab: first material order marked received)' : ''] : [workStart, 'when work starts', 'when work starts: no start date yet', ` (${workStartFrom})`]) : [finished, 'on completion', 'on completion', ''];
    if ((form === 'tile' || form === 'addon') && n > 1) return { text: `${formName}: the full amount is due at signing`, late: false };
    if (!d) return { text: `${formName}: due ${until}`, late: false };
    const late = daysLate(d);
    return late > 0 ? { text: `${late} day${late === 1 ? '' : 's'} past the ${formName} terms: due ${why}, ${d}${note}`, late: true } : { text: `${formName}: due ${why}: ${d}${note}`, late: false };
  };
  reps.forEach((r, i) => {
    if (i > 0) { step('payments', { id: r.id, kind: 'Payment schedule', title: `Extra payment schedule #${i + 1}`, date: r.created_date, state: 'bad', problem: { text: `${reps.length} payment schedules for the same quote.`, check: 'schedules', test: 'D22' } }); return; }
    const parts = [1, 2, 3].map((n) => num(r[`payment_${n}_amount`]));
    const sum = Math.round(parts.reduce((a, b) => a + (b || 0), 0) * 100) / 100;
    const diff = total === null ? null : Math.round((sum - total) * 100) / 100;
    // after the sale the agreed value is the lock in use: original + approved changes - credits (ContractValueLock.revised_value)
    const lockInUse = list('ContractValueLock').find((x) => x.id === q.contract_value_lock_id);
    const locked = lockInUse ? num(lockInUse.revised_value) : null;
    const matchesLock = locked !== null && Math.abs(sum - locked) <= 1;
    const off = sold && diff !== null && sum !== 0 && Math.abs(diff) > 1 && !matchesLock;
    step('payments', { id: r.id, kind: 'Payment schedule', title: 'Payment schedule created', date: r.created_date, detail: `P1 + P2 + P3 = ${money(sum)} · quote total ${money(total)}${locked !== null ? ` · locked contract value ${money(locked)}` : ''}${matchesLock && Math.abs(diff) > 1 ? ' (matches the lock: the quote changed after the sale)' : ''}`, state: off ? 'bad' : 'ok', problem: off ? { text: `The payments ${diff > 0 ? 'exceed' : 'fall short of'} the quote total by ${money(Math.abs(diff))}${locked !== null ? ' and do not match the locked contract value' : ''}.`, check: 'schedule_totals' } : sold && sum === 0 && total > 0 ? { text: 'No payment amounts entered.', check: 'schedule_totals' } : undefined });
    for (const n of [1, 2, 3]) {
      const amt = parts[n - 1], ver = r[`payment_${n}_verified`], stat = r[`payment_${n}_status`], date = r[`payment_${n}_date`], re = r[`payment_${n}_reprocess_date`];
      const declinedOpen = stat === 'Declined' && !ver;
      const out = ver && n > 1 && !r[`payment_${n - 1}_verified`];
      step('payments', { id: r.id, kind: `Payment ${n}`, payment: n, title: `P${n} ${money(amt)}`, date: date || null,
        detail: ver ? `verified${date ? ` · received ${day(date)}` : ''}` : stat === 'Declined' ? `declined${re ? ` · retry ${day(re)}` : ' · no retry set'}` : stat === 'Processed' ? 'processed, not verified' : cancelled ? (date ? `received ${day(date)}, not verified · job cancelled` : 'job cancelled') : date ? `received ${day(date)}, not verified yet` : !sold ? 'not sold' : !amt ? 'no amount entered' : dueOf(n).text,
        state: declinedOpen || out ? 'bad' : ver ? 'ok' : cancelled ? (date ? 'wait' : 'skip') : date || (sold && amt && dueOf(n).late) ? 'wait' : 'none',
        problem: declinedOpen ? { text: `P${n} was declined${re ? '' : ' and no retry date is set'}.` } : out ? { text: `P${n} is verified but P${n - 1} is not.` } : undefined });
      if (r[`commission_billed_${n}`] || num(r[`commission_paid_${n}`])) step('finance', { id: r.id, kind: `Commission ${n}`, title: `Commission on P${n}: ${num(r[`commission_paid_${n}`]) ? `paid ${money(num(r[`commission_paid_${n}`]))}` : 'billed'}`, date: r[`commission_billed_${n}_date`] || null, detail: r[`commission_billed_${n}`] ? `billed${r[`commission_billed_${n}_date`] ? ' ' + day(r[`commission_billed_${n}_date`]) : ''}` : 'paid (no billing recorded)', state: !ver ? 'bad' : 'ok', problem: !ver ? { text: `Commission on P${n} is ${r[`commission_billed_${n}`] ? 'billed' : 'paid'}, but P${n} is not verified now (the app only bills verified payments, so it was un-verified later or set by hand).`, check: 'commission_early' } : undefined });
    }
    if (r.addon_payment_date) step('payments', { id: r.id, kind: 'Add-on payment', title: 'Add-on payment', date: r.addon_payment_date, detail: r.addon_payment_verified ? 'verified' : 'not verified', state: r.addon_payment_verified ? 'ok' : 'wait' });
  });
  const p1v = reps[0]?.payment_1_verified || reps[0]?.addon_payment_verified;
  const signedOk = Boolean(q.customer_signature_date || q.signed_contract_uploaded_date || list('CustomerSignatureLog').length || list('SignedContractUploadLog').length);

  // Scheduling
  for (const a of list('JobSchedulerAssignment')) step('scheduling', { id: a.id, kind: 'Scheduler assigned', title: 'Scheduler assigned', date: a.assigned_at || a.created_date, state: 'ok' });
  for (const k of at(list('ScheduleTask').map((x) => ({ ...x, date: x.start_date || x.created_date })))) {
    const early = sold && (!p1v || !signedOk);
    const gap = [!p1v && 'the deposit (P1) is still not verified', !signedOk && 'no customer signature is on record'].filter(Boolean).join(' and ');
    step('scheduling', { id: k.id, kind: 'Schedule task', title: `${k.trade || 'Task'} booked`, date: k.start_date, detail: `${day(k.start_date)} → ${day(k.end_date)} · ${k.status || ''}`, state: early ? 'bad' : k.status === 'Completed' ? 'ok' : 'wait', problem: early ? { text: `Booked, but ${gap} (the app's scheduling gate needs both).` } : undefined });
  }
  for (const a of list('ScheduleRescheduleAlert')) step('scheduling', { id: a.id, kind: 'Rescheduled', title: `${a.trade || 'Task'} moved`, date: a.created_date, detail: `${day(a.previous_start_date)} → ${day(a.new_start_date)}`, state: 'ok' });

  // Materials
  for (const m of list('RoughMaterialRun')) step('materials', { id: m.id, kind: 'Rough materials run', title: `Rough-materials advisor: ${m.status}`, date: m.started_at || m.created_date, detail: m.list_item_count ? `${m.list_item_count} items` : '', state: m.status === 'failed' ? 'bad' : 'ok', problem: m.status === 'failed' ? { text: 'The rough-materials advisor run failed.' } : undefined });
  for (const o of at(list('MaterialOrder').map((x) => ({ ...x, date: x.order_date || x.created_date })))) {
    const items = list('MaterialLineItem').filter((x) => x.material_order_id === o.id);
    const itemsTotal = Math.round(items.reduce((a, x) => a + (num(x.total_allowance) || 0), 0) * 100) / 100;
    const zero = !num(o.total_amount), rejected = o.approval_status === 'rejected';
    // orders are created at $0 and filled later; the saved total is written when someone saves the order (MaterialOrderEdit)
    const bad0 = zero && !rejected && itemsTotal > 0;
    step('materials', { id: o.id, kind: 'Material order', title: `Material order ${o.order_number || ''}`.trim(), date: o.date, ids: { order: o.order_number || null }, detail: [o.po_status && `PO status ${o.po_status} (set by hand)`, o.approval_status, `saved total ${money(num(o.total_amount) ?? 0)}`, items.length ? `items ${money(itemsTotal)} (${items.length})` : 'no items yet'].filter(Boolean).join(' · '), state: bad0 ? 'bad' : rejected ? 'skip' : o.po_status === 'Received' ? 'ok' : 'wait', problem: bad0 ? { text: `The material order total is $0, but its items add up to ${money(itemsTotal)}.`, check: 'zero_orders', test: 'materials:M05' } : undefined });
    if (o.delivery_date) { const got = o.po_status === 'Received'; step('materials', { id: o.id, kind: 'Delivery', title: got ? 'Materials received' : 'Delivery expected', date: o.delivery_date, detail: got ? '' : 'the expected delivery date', state: got ? 'ok' : 'wait' }); }
  }
  for (const r2 of list('MaterialRequest')) step('materials', { id: r2.id, kind: 'Material request', title: `Material request: ${r2.status}`, date: r2.created_date, state: r2.status === 'pending' ? 'wait' : 'ok' });

  // Installation & Jobs
  const logs = list('WorkLog');
  if (logs.length) step('jobs', { id: logs[0].id, kind: 'Work log', title: `${logs.length} work day(s) logged`, date: first(logs, (x) => x.work_date || x.created_date), detail: [...new Set(logs.map((x) => x.trade).filter(Boolean))].join(', '), state: 'ok' });
  for (const i of list('JobIssue')) step('jobs', { id: i.id, kind: 'Job issue', title: `Issue (${i.trade || 'general'}): ${i.status}`, date: i.created_date, detail: i.resolved_at ? `resolved ${day(i.resolved_at)}` : '', state: i.status === 'Resolved' ? 'ok' : 'wait' });

  // Commission & Finance (commission per payment was added with the payments above)
  for (const d of list('CommissionDeduction')) step('finance', { id: d.id, kind: 'Commission deduction', title: `Commission deduction ${money(num(d.amount))}`, date: d.deduction_date || d.created_date, state: 'ok' });
  const p2v = reps[0]?.payment_2_verified;
  // getSubcontractorPayables: a job is payable once P2 is verified, or once it has a start date
  const jobStart = [q, ...(addons || [])].map((x) => day(x.job_start_date)).filter(Boolean)[0] || '';
  for (const p of list('SubcontractorPayout')) { const ready = p2v || jobStart; /* P2 of the main quote only: add-on schedules are not read */ step('finance', { id: p.id, kind: 'Subcontractor payout', title: `${p.trade || 'Trade'} paid ${money(num(p.payout_amount))}`, date: p.payout_date || p.created_date, detail: p2v ? 'P2 verified' : jobStart ? `paid before P2 was verified; allowed by the app because the job has a start date (${jobStart}); business rule question 11 is open` : '', state: !ready ? 'bad' : p2v ? 'ok' : 'info', problem: ready ? undefined : { text: 'A subcontractor was paid before the job was ready to pay (P2 not verified, no job start date).', check: 'payout_early' } }); }
  for (const v of list('ContractorInvoice')) step('finance', { id: v.id, kind: 'Contractor invoice', title: `Contractor invoice (${v.trade || ''}): ${v.status}`, date: v.invoice_date || v.created_date, detail: money(num(v.total_amount)) + (v.status === 'rejected' ? ' · turned down by finance (a decision, not an error)' : ''), state: v.status === 'rejected' ? 'info' : 'ok' });

  // Emails: a small marker per type on the stage they belong to
  const mails = list('EmailLog');
  const mailStage = (ty) => ({ quote: 'quotes', contract: 'contract', payment_verification: 'payments', scope: 'scheduling', purchase_order: 'materials', material_request: 'materials', onboarding: 'leads', lead: 'leads' }[ty] || 'quotes');
  const byType = {};
  for (const e of mails) (byType[e.type || 'general'] ||= []).push(e);
  for (const [ty, es] of Object.entries(byType)) {
    const failed = es.filter((e) => /failed|bounced/i.test(e.status || ''));
    step(mailStage(ty), { id: es[0].id, kind: 'Email', title: `${es.length} ${ty.replace(/_/g, ' ')} email${es.length === 1 ? '' : 's'}`, date: first(es, (x) => x.sent_at || x.created_date), detail: [...new Set(es.map((x) => x.status))].join(', '), state: failed.length ? 'bad' : 'ok', problem: failed.length ? { text: `${failed.length} email(s) failed to send.` } : undefined });
  }

  if (cancelled) for (const a of addons || []) if (SOLD.has(a.status) && !a.is_deleted) step('contract', { id: a.id, kind: 'Add-on quote', title: `Add-on ${a.quote_number || ''} still ${a.status}`.trim(), date: a.sold_date || a.created_date, detail: money(num(a.manual_total_override) ?? num(a.total)), ids: { quote: a.quote_number || null }, state: 'bad', problem: { text: `The main job is cancelled, but add-on ${a.quote_number || ''} is still "${a.status}" (${money(num(a.manual_total_override) ?? num(a.total))}). Check whether it should be cancelled or refunded.` } });
  if (q.is_deleted) step('after', { id: q.id, kind: 'Quote', title: 'Quote archived: can be restored', date: q.deleted_at, detail: 'the app calls this "deleted" but keeps all records on purpose, so a restore brings everything back', state: 'info' });
  return finish(st, { lead: l, quote: q, addons, capped });
}

function finish(st, { lead, quote, addons, capped = [] }) {
  for (const s of Object.values(st)) for (const x of s.steps) if (x.problem) Object.assign(x.problem, kindOf(x.problem.text)); // kind + Test Lab tests
  const stages = STAGES.map(([k]) => {
    const s = st[k];
    s.steps.sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')));
    // a stage is reached by real work, not by emails alone, notes or not-applicable steps
    const real = s.steps.filter((x) => !['missing', 'none', 'info', 'skip'].includes(x.state) && x.kind !== 'Email');
    const open = s.steps.some((x) => x.state === 'wait' || x.state === 'none');
    s.state = s.problems ? 'problem' : !real.length ? (s.steps.length && s.steps.every((x) => x.state === 'skip') ? 'skip' : 'none') : s.steps.some((x) => x.state === 'stop') ? 'stopped' : open ? 'active' : 'done';
    s.from = first(real, (x) => x.date && day(x.date)); s.to = real.map((x) => x.date && day(x.date)).filter(Boolean).sort().pop() || null;
    return s;
  });
  const seen = new Set();
  const problems = stages.flatMap((s) => s.steps.filter((x) => x.problem).map((x) => ({ stage: s.key, stageName: s.name, title: x.title, id: x.id || null, ...x.problem }))).filter((p) => { const k = p.stage + '|' + p.text; if (seen.has(k)) return false; seen.add(k); return true; });
  const reached = stages.filter((s) => s.state !== 'none' && s.state !== 'skip').map((s) => s.key);
  const q = quote;
  return {
    ids: { lead_id: lead?.id || null, lead_number: lead?.lead_number || null, quote_id: q?.id || null, quote_number: q?.quote_number || null },
    header: q ? { status: q.status, cancelled_at: q.cancelled_at || null, deleted: Boolean(q.is_deleted), total: num(q.manual_total_override) ?? num(q.total), sold_date: q.sold_date || null, type: q.parent_quote_id ? 'add-on' : 'main', renovation: q.renovation_type || lead?.renovation_type || '' } : { status: lead?.status || '?', renovation: lead?.renovation_type || '' },
    addons: (addons || []).map((a) => ({ id: a.id, number: a.quote_number, status: a.status, total: num(a.manual_total_override) ?? num(a.total), date: day(a.created_date) })),
    stages, problems, reached, capped,
    summary: [q ? (q.status === 'Cancelled' ? `Cancelled${q.cancelled_at ? ` ${day(q.cancelled_at)}` : ''}${q.sold_date ? ` (sold ${day(q.sold_date)})` : ''}` : `${q.status || '?'}${q.sold_date ? ` ${day(q.sold_date)}` : ''}`) : `Lead ${lead?.status || ''}`, `${reached.length} of 9 stages reached`, capped.length ? `only the first 500 records read of: ${capped.join(', ')}` : '', problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}` : 'no problems found'].filter(Boolean).join(' · '),
  };
}


// ------------------------------------------------------------------ which Test Lab tests are behind a live problem
// link 'same' = the test reproduces this exact bug on fake data; 'related' = same area, not the same bug.
// Problems with no entry have no Test Lab test yet (a gap worth a new test).
export const PROBLEM_KINDS = [
  { kind: 'lock_duplicate', re: /locks for the same quote/, name: 'Several contract value locks for one job', tests: [['contract:C03', 'same']] },
  { kind: 'lock_missing', re: /no contract value lock was created/, name: 'Sold without a contract value lock', tests: [['contract:C01', 'related'], ['contract:C03', 'related']] },
  { kind: 'lock_mismatch', re: /line-item recalculation/, name: 'Contract value lock flagged as different', tests: [['contract:C02', 'related']] },
  { kind: 'addon_on_cancelled', re: /main job is cancelled, but add-on/, name: 'Add-on still sold on a cancelled job', tests: [['quotes:Q38', 'same'], ['materials:M18', 'related']] },
  { kind: 'zero_order', re: /material order total is \$0/, name: 'Material order saved at $0', tests: [['materials:M05', 'same']] },
  { kind: 'lead_number_shared', re: /leads have the same number/, name: 'Two leads with the same lead number', tests: [['H07', 'same'], ['H08', 'related']] },
  { kind: 'lead_number_missing', re: /saved without a lead number/, name: 'Lead without a lead number', tests: [['leads:L17', 'related']] },
  { kind: 'schedule_duplicate', re: /payment schedules for the same quote/, name: 'More than one payment schedule', tests: [['payments:P04', 'related']] },
  { kind: 'schedule_total', re: /payments (exceed|fall short)|no payment amounts entered/i, name: 'Payments do not add up to the quote total', tests: [] },
  { kind: 'schedule_missing', re: /no payment schedule/, name: 'Sold without a payment schedule', tests: [] },
  { kind: 'booked_early', re: /^Booked, but /, name: 'Booked before the deposit was verified and the contract signed', tests: [['scheduling:S13', 'related'], ['scheduling:S04', 'related']] },
  { kind: 'call_stuck', re: /still "ringing"|Still marked "calling"/, name: 'AI call result never came back', tests: [['leads:V05', 'related']] },
  { kind: 'call_failed', re: /The AI call failed/, name: 'AI call failed', tests: [] },
  { kind: 'rough_failed', re: /rough-materials advisor run failed/, name: 'Rough-materials advisor run failed', tests: [] },
  { kind: 'commission_early', re: /Commission on P\d is (billed|paid), but P\d is not verified/, name: 'Commission billed on a payment that is not verified now', tests: [['finance:F04', 'related']] },
  { kind: 'payout_early', re: /subcontractor was paid before the job was ready/, name: 'Subcontractor paid before the job was ready to pay', tests: [] },
  { kind: 'payment_declined', re: /was declined/, name: 'Declined payment not retried', tests: [] },
  { kind: 'payment_order', re: /is verified but P\d is not/, name: 'Payments verified out of order', tests: [] },
  { kind: 'no_lead', re: /not linked to a lead/, name: 'Quote not linked to a lead', tests: [] },
  { kind: 'no_signature', re: /no customer e-signature/, name: 'Sold without a signature on record', tests: [] },
  { kind: 'email_failed', re: /email\(s\) failed/, name: 'Email failed to send', tests: [['payments:P16', 'related']] },
];
function kindOf(text) {
  const k = PROBLEM_KINDS.find((x) => x.re.test(text || ''));
  return k ? { kind: k.kind, kindName: k.name, tests: k.tests.map(([key, link]) => ({ key, link })) } : { kind: 'other', kindName: 'Other', tests: [] };
}

// ------------------------------------------------------------------ data sources
/** Live (read-only) source: one filtered read per record type. */
export function liveSource(session) {
  return {
    capped: [],
    async find(entity, field, value, fields, extra) {
      if (!value) return [];
      if ((field === 'id' || /_id$/.test(field)) && !/^[a-f0-9]{24}$/i.test(String(value))) return []; // not a real record id: nothing to find
      const { items, capped } = await session.all(entity, { fields, query: { [field]: value, ...(extra || {}) }, max: 500, pageSize: 200 });
      if (capped) this.capped.push(entity);
      return items;
    },
  };
}
/** The Test Lab's own database (fake data). */
export function localSource(pool) {
  return {
    async find(entity, field, value, fields, extra) {
      if (!value) return [];
      const sql = field === 'id' ? "SELECT id, created_date, data FROM public.records WHERE entity = $1 AND id = $2" : "SELECT id, created_date, data FROM public.records WHERE entity = $1 AND data->>$3 = $2";
      const { rows } = await pool.query(sql, field === 'id' ? [entity, String(value)] : [entity, String(value), field]);
      return rows.filter((r) => !extra || Object.entries(extra).every(([k, v]) => r.data?.[k] === v)).map((r) => Object.fromEntries(fields.map((f) => [f, f === 'id' ? r.id : f === 'created_date' ? (r.data.created_date || r.created_date?.toISOString?.() || r.created_date) : r.data[f]])));
    },
  };
}
