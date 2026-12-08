// Whole job: ONE job followed from the lead email to the final payment.
//
// Every other stage file tests one thing and starts mid-way (a quote that already
// exists, a job that is already sold). This file walks a single customer through the
// whole flow with the app's real backend functions and automations, in order, and
// checks the outcome of each stage. Each stage reports what was done, what the app
// should have done and what it did; the first stage that is not as expected is
// "where it goes wrong". Later stages still run where they can, so every problem on
// the path is listed.
//
// The job is left in the test database, so it can be followed in the local app
// (Leads, the quote, Payment Summary, Scheduling, Material Orders).

const DAY = 86400000;
const day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const usd = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '(none)' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const cents = (n) => Math.round(Number(n || 0) * 100);

const REP = 'rep1@example.com';
const FIN = 'fin1@example.com';
const SCHED = 'sched1@example.com';
const PM = 'pm1@example.com';

const WF = {
  pay: 'Auto-populate Payment Amounts on Sold',
  lock: 'Lock Contract Value on Sold or Signed',
  leadSold: 'Sync Lead Status on Quote Sold',
  ready: 'Check Scheduling Readiness on Sold',
  recheck: 'Re-check Scheduling Readiness on Payment Verification',
  commission: 'Auto-populate commission on payment verification',
};

const ROUGH = [
  { description: 'PORCELAIN WALL TILE 12X24', sku: '1000300003', store_qty: 30, shop_qty: 0, unit: 'BOX', unit_price: 45 },
  { description: 'ACRYLIC SHOWER BASE 60X32', sku: '1000300010', store_qty: 1, shop_qty: 0, unit: 'EA', unit_price: 689 },
  { description: 'PRESSURE BALANCE SHOWER VALVE', sku: '1000300011', store_qty: 1, shop_qty: 0, unit: 'EA', unit_price: 249 },
  { description: 'DENSSHIELD 1/2 IN 4X8', sku: '1000222222', store_qty: 8, shop_qty: 0, unit: 'SHEET', unit_price: 38.5 },
];
const ROUGH_TOTAL = ROUGH.reduce((a, m) => a + (m.store_qty + m.shop_qty) * m.unit_price, 0);

/**
 * Walk one job from the lead email to the final payment and check every stage.
 * opts.newTotal: finance corrects the contract value to this amount after the deposit (J02).
 */
async function walk(t, opts = {}) {
  const e = t.svc();
  const stages = [];
  const errors = [];
  /** Record the outcome of one stage. checks: [[what, ok, got]] */
  const stage = (icon, who, title, did, checks, page) => {
    const n = stages.length + 1;
    const bad = checks.filter((c) => !c[1]);
    const s = { n, icon, who, title, did, ok: bad.length === 0, checks: checks.map(([what, ok, got]) => ({ what, ok: Boolean(ok), got: String(got ?? '') })), page };
    stages.push(s);
    t.say(`Stage ${n} checked: ${s.ok ? 'as expected' : 'NOT as expected: ' + bad.map((c) => `${c[0]} (${c[2]})`).join('; ')}.`, { stage: n, ok: s.ok });
    return s;
  };
  /** Run one part; a crash is recorded and the walk continues. */
  const attempt = async (label, fn) => { try { return await fn(); } catch (err) { errors.push(`${label}: ${String(err?.message || err).slice(0, 200)}`); return null; } };
  const fire = (name, ev) => attempt(`automation "${name}"`, () => t.fire(name, ev));
  // Say which stage starts now (shown live), and photograph a page for the stage under way.
  const begin = (text) => t.say(`Stage ${stages.length + 1}: ${text}`, { stage: stages.length + 1 });
  const shot = (page, caption) => t.snap(`stage ${stages.length + 1} ${shots++}`, page, `Stage ${stages.length + 1} · ${caption}`);
  let shots = 0;

  // The "before" picture is the empty Leads page, taken now (not at the first function call, which comes in stage 2).
  t.setFirstCallHook(null);
  await t.snap('before');
  await t.user(FIN, 'finance', { full_name: 'Test Finance' });
  await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
  await t.user(PM, 'project_manager', { full_name: 'Test Project Manager' });

  // ------------------------------------------------------------ 1. The lead email arrives
  begin('a Home Depot lead email for PAT EXAMPLE arrives in the lead inbox.');
  const mail = t.A.deliver({});
  const parsed = await attempt('reading the lead email', () => t.A.parseEmail(mail.id));
  const lead = (await t.all('Lead'))[0] || null;
  await shot('/leads', 'Leads page: the new lead from the email');
  stage('📧', 'App', 'The lead email becomes a lead', 'A Home Depot email for a bathroom job at store 7001 is read by the app.', [
    ['one lead is created', Boolean(lead) && (await t.all('Lead')).length === 1, `${(await t.all('Lead')).length} lead(s); the reader answered HTTP ${parsed?.status ?? '?'}`],
    ['the lead has a lead number', Boolean(lead?.lead_number), lead?.lead_number ? `number ${lead.lead_number}` : 'no number'],
    ['it is given to the store\'s rep', lead?.assigned_to_email === REP, lead?.assigned_to_email || 'nobody'],
  ], '/leads');

  // ------------------------------------------------------------ 2. Site visit and quote
  let quote = null;
  if (lead) {
    begin('the rep creates the quote from the lead and prices the job at $22,600.');
    const made = await attempt('creating the quote', () => t.callAs(REP, 'createQuoteFromLead', { lead_id: lead.id, site_visit_date: day(2) }, 'user'));
    quote = (await t.all('Quote')).find((q) => q.lead_id === lead.id) || (await t.all('Quote'))[0] || null;
    if (quote) {
      // The quote editor saves the priced lines and the totals; here the same records are written directly.
      await e.ServiceLineItem.create({ quote_id: quote.id, line_item_name: 'Bathroom renovation labour', quantity: 1, unit_price: 20000, total_price: 20000 });
      await e.QuoteAttachment.create({ quote_id: quote.id, file_name: 'site-photo-1.jpg', file_url: 'https://files.example.test/site-photo-1.jpg', attachment_type: 'Photo' }).catch(() => {});
      await e.Quote.update(quote.id, { subtotal: 20000, tax_amount: 2600, total: 22600, status: 'Sent', renovation_type: quote.renovation_type || 'Bathroom' });
      quote = await t.get('Quote', quote.id);
      await shot(`/quote/${quote.id}`, 'The quote: priced at $22,600 and sent');
    }
    stage('📝', 'Rep', 'The rep creates and prices the quote', 'The rep creates the quote from the lead (createQuoteFromLead), adds the labour line and the totals: $20,000 + $2,600 tax.', [
      ['a quote is created for the lead', Boolean(quote) && quote.lead_id === lead.id, quote ? `quote ${quote.quote_number || quote.id}` : `no quote; the function answered HTTP ${made?.status ?? '?'}: ${JSON.stringify(made?.json || {}).slice(0, 120)}`],
      ['the customer\'s details are carried over', quote?.customer_name === lead.customer_name, `quote customer "${quote?.customer_name ?? ''}", lead customer "${lead.customer_name ?? ''}"`],
      ['the quote belongs to the lead\'s rep', quote?.sales_rep_email === REP, quote?.sales_rep_email || 'nobody'],
    ], quote ? `/quote/${quote.id}` : '/quotes');
  } else stage('📝', 'Rep', 'The rep creates and prices the quote', 'Not possible: there is no lead to quote.', [['a quote is created for the lead', false, 'skipped: stage 1 made no lead']], '/quotes');

  let report = null, lockCount = 0;
  if (quote) {
    // ---------------------------------------------------------- 3. The customer signs
    begin('the customer signs the contract online.');
    const sign = await attempt('the customer signature', () => t.call('submitCustomerSignature', { quote_id: quote.id, customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: day(0), customer_printed_name: 'PAT EXAMPLE' }));
    let signed = await t.get('Quote', quote.id);
    await fire(WF.lock, { entity_id: quote.id, data: signed, old_data: quote, type: 'update' });
    signed = await t.get('Quote', quote.id);
    lockCount = (await t.all('ContractValueLock')).filter((l) => l.quote_id === quote.id).length;
    const lock1 = (await t.all('ContractValueLock')).find((l) => l.quote_id === quote.id);
    await shot(`/quote/${quote.id}`, 'The quote after the customer signed: the contract value is locked');
    stage('✍️', 'Customer', 'The customer signs the contract', 'The customer signs on the public signing page (submitCustomerSignature); the "lock contract value" automation runs.', [
      ['the signature is saved on the quote', Boolean(signed?.customer_signature), signed?.customer_signature ? 'signature saved' : `not saved; HTTP ${sign?.status ?? '?'}: ${JSON.stringify(sign?.json || {}).slice(0, 120)}`],
      ['the agreed price is locked once, at $22,600', lockCount === 1 && cents(lock1?.original?.total) === 2260000, `${lockCount} lock(s)${lock1 ? `, value ${usd(lock1.original?.total)}` : ''}`],
    ], `/quote/${quote.id}`);

    // ---------------------------------------------------------- 4. Sold
    begin('the rep marks the job Sold. The automations set up the payments and update the lead.');
    const beforeSold = await t.get('Quote', quote.id);
    const sold = await e.Quote.update(quote.id, { status: 'Sold', sold_date: day(0) });
    await fire(WF.pay, { entity_id: quote.id, data: sold, old_data: beforeSold, type: 'update' });
    await fire(WF.lock, { entity_id: quote.id, data: sold, old_data: beforeSold, type: 'update' });
    await fire(WF.leadSold, { entity_id: quote.id, data: sold, old_data: beforeSold, type: 'update' });
    await fire(WF.ready, { entity_id: quote.id, data: sold, old_data: beforeSold, type: 'update' });
    const reports = (await t.all('QuoteReport')).filter((r) => r.quote_id === quote.id);
    report = reports.slice().sort((a, b) => cents(b.payment_1_amount) - cents(a.payment_1_amount))[0] || null;
    lockCount = (await t.all('ContractValueLock')).filter((l) => l.quote_id === quote.id).length;
    const leadNow = lead ? await t.get('Lead', lead.id) : null;
    await shot('/payment-summary', 'Payment Summary: the sold job with its three payments');
    stage('🤝', 'Rep', 'The job is marked Sold', 'The rep marks the quote Sold. Automations: payment schedule, contract value lock, lead status, scheduling readiness.', [
      ['one payment schedule: $9,040 / $9,040 / $4,520', reports.length === 1 && cents(report?.payment_1_amount) === 904000 && cents(report?.payment_2_amount) === 904000 && cents(report?.payment_3_amount) === 452000, `${reports.length} schedule(s): ${usd(report?.payment_1_amount)} / ${usd(report?.payment_2_amount)} / ${usd(report?.payment_3_amount)}`],
      ['still exactly one contract value lock', lockCount === 1, `${lockCount} lock(s)`],
      ['the lead is marked Sold', leadNow?.status === 'Sold', `lead status "${leadNow?.status ?? '?'}"`],
    ], '/payment-summary');

    // ---------------------------------------------------------- 5. Deposit verified
    if (report) {
      begin('the customer pays the deposit and finance verifies it.');
      const r0 = await t.get('QuoteReport', report.id);
      const v1 = await attempt('verifying the deposit', () => t.callAs(FIN, 'updateFinancialFields', { quote_id: quote.id, report_id: report.id, report_fields: { payment_1_verified: true, payment_1_date: day(0) } }, 'finance'));
      const r1 = await t.get('QuoteReport', report.id);
      await fire(WF.commission, { entity_id: report.id, data: r1, old_data: r0, type: 'update', as: 'service' });
      await fire(WF.recheck, { entity_id: report.id, data: r1, old_data: r0, type: 'update' });
      const q5 = await t.get('Quote', quote.id);
      await shot('/payment-summary', 'Payment Summary: the deposit is verified');
      stage('💵', 'Finance', 'The deposit (1st payment) is verified', 'Finance ticks the deposit as verified on Payment Summary (updateFinancialFields); the commission and scheduling automations run.', [
        ['the deposit is recorded as verified', r1?.payment_1_verified === true, r1?.payment_1_verified === true ? `verified, dated ${r1.payment_1_date}` : `not verified; HTTP ${v1?.status ?? '?'}: ${JSON.stringify(v1?.json || {}).slice(0, 120)}`],
        ['the rep\'s commission is set on the job', Number(q5?.commission_amount) > 0, Number(q5?.commission_amount) > 0 ? `${q5.commission_percent ?? '?'}%, ${usd(q5.commission_amount)}` : 'no commission amount on the quote'],
        ['the job is flagged ready for scheduling', q5?.ready_for_scheduling === true || q5?.scheduling_ready === true, `ready_for_scheduling = ${q5?.ready_for_scheduling ?? q5?.scheduling_ready ?? 'not set'}`],
      ], '/payment-summary');

      // -------------------------------------------------------- (J02) the price is corrected after the deposit
    if (opts.newTotal) {
      const nt = opts.newTotal, sub = Math.round((nt / 1.13) * 100) / 100;
      begin(`the customer adds work; finance corrects the contract value from $22,600 to ${usd(nt)}.`);
      const qa = await t.get('Quote', quote.id);
      const fix = await attempt('correcting the contract value', () => t.callAs(FIN, 'correctContractValue', { quote_id: quote.id, reason: 'Customer added a second vanity and extra tile work', values: { subtotal: sub, tax_amount: Math.round((nt - sub) * 100) / 100, total: nt } }, 'finance'));
      const qb = await t.get('Quote', quote.id);
      // the quote changed while Sold: the payment automation fires again
      await fire(WF.pay, { entity_id: quote.id, data: qb, old_data: qa, type: 'update' });
      const rc = await t.get('QuoteReport', report.id);
      const sum = (cents(rc?.payment_1_amount) + cents(rc?.payment_2_amount) + cents(rc?.payment_3_amount)) / 100;
      await shot(`/quote/${quote.id}`, 'The quote after the price correction: total $25,990');
      await shot('/payment-summary', 'Payment Summary after the price correction: the total is new, the three payments are not');
      stage('✏️', 'Finance', 'The price is corrected after the deposit', `Finance corrects the locked contract value to ${usd(nt)} (correctContractValue); the payment automation runs again.`, [
        ['the job\'s price is now the corrected one', cents(qb?.total) === cents(nt), `quote total ${usd(qb?.total)}; HTTP ${fix?.status ?? '?'}${fix?.status >= 300 ? ': ' + JSON.stringify(fix?.json || {}).slice(0, 120) : ''}`],
        ['the three payments add up to the new price', cents(sum) === cents(nt), `payments ${usd(rc?.payment_1_amount)} / ${usd(rc?.payment_2_amount)} / ${usd(rc?.payment_3_amount)} = ${usd(sum)}, price ${usd(qb?.total)}: ${usd(Math.abs((cents(qb?.total) - cents(sum)) / 100))} ${cents(qb?.total) > cents(sum) ? 'is never asked for' : 'too much is asked for'}`],
      ], '/payment-summary');
    }

    // -------------------------------------------------------- 6. Scheduling
      begin('scheduling books the job start date.');
      const start = day(21);
      const sch = await attempt('booking the start date', () => t.callAs(SCHED, 'updateSchedulingStep', { quote_id: quote.id, fields: { job_start_date: start } }, 'scheduling'));
      const q6 = await t.get('Quote', quote.id);
      await shot('/scheduling', 'Scheduling: the job with its start date');
      stage('📅', 'Scheduling', 'The job start date is booked', `Scheduling sets the start date to ${start} (updateSchedulingStep).`, [
        ['the start date is saved on the job', String(q6?.job_start_date || '').slice(0, 10) === start, q6?.job_start_date ? `start ${String(q6.job_start_date).slice(0, 10)}` : `not saved; HTTP ${sch?.status ?? '?'}: ${JSON.stringify(sch?.json || {}).slice(0, 140)}`],
      ], '/scheduling');

      // -------------------------------------------------------- 7. Materials
      begin('the project manager saves the rough materials list; the app creates the material order.');
      const rm = await attempt('saving the rough materials', () => t.callAs(PM, 'saveRoughMaterials', { customer_name: quote.customer_name, quote_id: quote.id, quote_number: quote.quote_number, materials: ROUGH }, 'project_manager'));
      const order = (await t.all('MaterialOrder')).find((o) => o.quote_id === quote.id) || null;
      const lines = order ? (await t.all('MaterialLineItem')).filter((l) => l.material_order_id === order.id) : [];
      const lineSum = lines.reduce((a, l) => a + Number(l.total_allowance || 0), 0);
      if (order) await shot(`/material-order-edit/${order.id}`, 'The material order created from the rough materials');
      stage('🧱', 'Project manager', 'Rough materials become a material order', `The project manager saves ${ROUGH.length} rough materials worth ${usd(ROUGH_TOTAL)} (saveRoughMaterials).`, [
        ['a material order is created with the items', Boolean(order) && lines.length > 0, order ? `order ${order.order_number || order.id}, ${lines.length} item(s)` : `no order; HTTP ${rm?.status ?? '?'}: ${JSON.stringify(rm?.json || {}).slice(0, 140)}`],
        ['the order\'s saved total matches its items', Boolean(order) && Math.abs(Number(order.total_amount || 0) - lineSum) < 0.01 && lineSum > 0, order ? `saved total ${usd(order.total_amount)}, items add up to ${usd(lineSum)}` : 'no order'],
      ], order ? `/material-order-edit/${order.id}` : '/material-orders');

      // -------------------------------------------------------- 8. Second payment
      begin('work is about to start; finance verifies the second payment.');
      const r7 = await t.get('QuoteReport', report.id);
      const v2 = await attempt('verifying the second payment', () => t.callAs(FIN, 'updateFinancialFields', { quote_id: quote.id, report_id: report.id, report_fields: { payment_2_verified: true, payment_2_date: day(0) } }, 'finance'));
      const r8 = await t.get('QuoteReport', report.id);
      await fire(WF.commission, { entity_id: report.id, data: r8, old_data: r7, type: 'update', as: 'service' });
      await shot('/payment-summary', 'Payment Summary: the second payment is verified');
      stage('💵', 'Finance', 'The 2nd payment is verified', 'Finance verifies the second 40% (updateFinancialFields).', [
        ['the 2nd payment is recorded as verified', r8?.payment_2_verified === true, r8?.payment_2_verified === true ? `verified, dated ${r8.payment_2_date}` : `not verified; HTTP ${v2?.status ?? '?'}`],
        ['the deposit is still verified', r8?.payment_1_verified === true, `deposit verified = ${r8?.payment_1_verified}`],
      ], '/payment-summary');

      // -------------------------------------------------------- 9. Final payment
      begin('the job is finished; finance verifies the final payment and the job is paid in full.');
      const v3 = await attempt('verifying the final payment', () => t.callAs(FIN, 'updateFinancialFields', { quote_id: quote.id, quote_fields: { status: 'Sold Paid in Full' }, report_id: report.id, report_fields: { payment_3_verified: true, payment_3_date: day(0) } }, 'finance'));
      const r9 = await t.get('QuoteReport', report.id);
      const q9 = await t.get('Quote', quote.id);
      const paid = [1, 2, 3].reduce((a, n) => a + (r9?.[`payment_${n}_verified`] ? cents(r9[`payment_${n}_amount`]) : 0), 0) / 100;
      const lockNow = (await t.all('ContractValueLock')).filter((l) => l.quote_id === quote.id);
      await shot('/payment-summary', 'Payment Summary at the end of the job');
      await shot(`/quote/${quote.id}`, 'The quote at the end of the job');
      stage('🏁', 'Finance', 'The final payment is verified: paid in full', 'Finance verifies the last 20% and the job becomes "Sold Paid in Full" (updateFinancialFields).', [
        ['all three payments are verified', r9?.payment_1_verified === true && r9?.payment_2_verified === true && r9?.payment_3_verified === true, `verified: 1st ${r9?.payment_1_verified === true}, 2nd ${r9?.payment_2_verified === true}, 3rd ${r9?.payment_3_verified === true}; HTTP ${v3?.status ?? '?'}`],
        ['the job is "Sold Paid in Full"', q9?.status === 'Sold Paid in Full', `status "${q9?.status}"`],
        ['money verified equals the price and the locked contract value', cents(paid) === cents(q9?.total) && lockNow.length === 1 && cents(lockNow[0]?.original?.total) === cents(q9?.total), `verified ${usd(paid)}, quote total ${usd(q9?.total)}, ${lockNow.length} lock(s)${lockNow[0] ? ` at ${usd(lockNow[0].original?.total)}` : ''}`],
      ], '/payment-summary');
    } else {
      for (const [icon, who, title] of [['💵', 'Finance', 'The deposit (1st payment) is verified'], ['📅', 'Scheduling', 'The job start date is booked'], ['🧱', 'Project manager', 'Rough materials become a material order'], ['💵', 'Finance', 'The 2nd payment is verified'], ['🏁', 'Finance', 'The final payment is verified: paid in full']]) {
        stage(icon, who, title, 'Not possible: the sold job has no payment schedule.', [['this stage could run', false, 'skipped: stage 4 made no payment schedule']], '/payment-summary');
      }
    }
  } else {
    for (const [icon, who, title] of [['✍️', 'Customer', 'The customer signs the contract'], ['🤝', 'Rep', 'The job is marked Sold'], ['💵', 'Finance', 'The deposit (1st payment) is verified'], ['📅', 'Scheduling', 'The job start date is booked'], ['🧱', 'Project manager', 'Rough materials become a material order'], ['💵', 'Finance', 'The 2nd payment is verified'], ['🏁', 'Finance', 'The final payment is verified: paid in full']]) {
      stage(icon, who, title, 'Not possible: there is no quote.', [['this stage could run', false, 'skipped: stage 2 made no quote']], '/quotes');
    }
  }

  const bad = stages.filter((s) => !s.ok);
  const firstBad = bad[0] || null;
  const line = (s) => `Stage ${s.n} (${s.title}): ${s.checks.filter((c) => !c.ok).map((c) => `${c.what}: ${c.got}`).join('; ')}`;
  return t.result({
    result: bad.length ? t.YES : t.NO,
    title: bad.length
      ? `Followed from lead email to final payment, the job first goes wrong at stage ${firstBad.n}: ${firstBad.title.toLowerCase()}`
      : 'One job followed from the lead email to the final payment: every stage did what it should',
    steps: stages.map((s) => `Stage ${s.n}. ${s.did}`),
    expected: 'Every stage does what it should: a numbered lead for the store\'s rep, a quote for it, a saved signature and one locked price, a 40/40/20 schedule, each payment verified in turn, a saved start date, a material order whose total matches its items, and at the end the money verified equals the price.',
    observed: (bad.length ? `${bad.length} of ${stages.length} stages were not as expected. ${bad.map(line).join(' | ')}` : `All ${stages.length} stages were as expected.`) + (errors.length ? ` Errors while running: ${errors.join(' | ')}` : ''),
    table: {
      title: 'The job, stage by stage',
      columns: [['n', 'Stage'], ['title', 'What happens'], ['who', 'Who'], ['outcome', 'Result'], ['detail', 'What the app did']],
      rows: stages.map((s) => ({ n: s.n, title: s.title, who: s.who, outcome: s.ok ? 'as expected' : 'NOT as expected', detail: s.checks.map((c) => `${c.ok ? '✓' : '✕'} ${c.what}: ${c.got}`).join(' · ') })),
      highlight: ['outcome'],
    },
    where: 'base44/functions: parseOutlookLeadEmail, createQuoteFromLead, submitCustomerSignature, lockContractValue, autoPopulatePayments, syncLeadStatusOnQuoteSold, checkSchedulingReadiness, updateFinancialFields, populateCommissionOnVerification, updateSchedulingStep, saveRoughMaterials',
    related: 'Each stage has its own detailed tests in stages 1 to 9.',
    note: 'The rep\'s pricing (the labour line and the totals) and the "Sold" status are written straight to the records, as the quote editor does; everything else goes through the app\'s functions and automations. Automations are fired by the lab in the order Base44 would fire them.',
    evidence: { stages, errors },
  });
}

export default {
  key: 'journey', order: 0, name: 'Whole job',
  blurb: 'One job followed from start to finish: the lead email, the quote, the signature, the sale, the three payments, scheduling and materials. Each stage is checked, and the result shows the first place where the app does not do what it should.',
  appPath: '/leads',
  cases: [
    {
      id: 'J01', area: 'One job, start to finish', title: 'One bathroom job from the Home Depot lead email to the final payment',
      plain: 'A single customer, PAT EXAMPLE, is taken through the whole flow with the app\'s real functions and automations: the lead email arrives, the rep quotes $22,600, the customer signs, the job is sold, finance verifies the deposit, scheduling books the start, the rough materials are saved, and finance verifies the second and final payments. After each stage the test checks what the app did.',
      why: 'The other tests each look at one step. This one shows how the steps fit together, and where a job first goes off the rails when it is followed all the way through.',
      see: 'Open the app: the lead is on Leads, the job on Quotes and Payment Summary, the start date on Scheduling and the order on Material Orders. The pictures below show each of those pages at each stage.',
      impact: 'Any stage that is not as expected is a problem a real job would hit on its way from lead to final payment.',
      severity: 'High',
      reproduce: [
        'Log in at http://127.0.0.1:5173 as admin and follow one new lead through: create its quote, sign it, mark it Sold.',
        'As finance, verify the deposit on Payment Summary; as scheduling, set the job start date; as a project manager, save the rough materials.',
        'As finance, verify the second and the final payment, and compare each page with the expected result of that stage.',
      ],
      register: [],
      async run(t) { return walk(t, {}); },
    },
    {
      id: 'J02', area: 'One job, start to finish', title: 'The same job, but the price goes up after the deposit: at the end $3,390 was never asked for',
      plain: 'The same customer and the same steps as J01, with one thing that happens on real jobs: after the deposit, the customer adds work and finance corrects the contract value from $22,600 to $25,990. The job is then followed to the final payment.',
      why: 'It shows where a real job goes wrong when it is followed all the way through: the price changes, but the three payments stay at the old amounts, so the job ends "Sold Paid in Full" with less money verified than the price.',
      see: 'Payment Summary: the job total is $25,990 but the three payments still add up to $22,600; at the end the job is paid in full with $22,600 verified.',
      impact: 'When a sold job\'s price is corrected, the payment schedule does not follow: here $3,390 is never asked for and the job still closes as paid in full.',
      severity: 'High',
      reproduce: [
        'Log in at http://127.0.0.1:5173 and take a $22,600 job to Sold with the deposit verified.',
        'As finance, use Correct contract value to change the price to $25,990.',
        'Open Payment Summary: the three payments still add up to $22,600. Verify the 2nd and final payments: the job becomes Sold Paid in Full.',
      ],
      register: ['NEW-JRN-5'],
      async run(t) { return walk(t, { newTotal: 25990 }); },
    },
  ],
};
