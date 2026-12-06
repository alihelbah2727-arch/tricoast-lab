// More lead-email scenarios (H24–H34). Same rules as hunt.mjs: each starts from
// an empty LOCAL test database with the standard setup, invented data only,
// scripted AI answers (no Claude usage), nothing reaches the live system.

import { buildMessage, DEFAULT_LEAD } from './emails.mjs';

const PARSE = 'base44/functions/parseOutlookLeadEmail/entry.ts';
const YES = 'Reproduced';
const NO = 'Not reproduced';
const CONFIRM = 'Behaviour to confirm';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Believable Home Depot service names. `want` = the lead type a person would pick
// (null = any type is acceptable, it just must not be dropped).
export const SERVICE_NAMES = [
  ['Bathroom Renovation Services', 'Bathroom'],
  ['Tub to Shower Conversion', 'Tub to Shower Conversion'],
  ['Tub-to-Shower', 'Tub to Shower Conversion'],
  ['Tub to Walk-in Shower Conversion', 'Tub to Shower Conversion'],
  ['Bath to Shower Conversion', 'Tub to Shower Conversion'],
  ['Shower Conversion', 'Tub to Shower Conversion'],
  ['Bathroom Tile Installation', 'Bathroom'],
  ['Basement Flooring Installation', 'Basement'],
  ['Accessible Bathroom Renovation', 'Accessible Homes'],
  ['Walk-in Tub Installation', null],
  ['Shower Door Installation', null],
  ['Kitchen Backsplash Tile', null],
  ['Kitchen Measure', null],
  ['In-Home Measure', 'Measure'],
  ['Vanity Supply & Install', null],
  ['Bathroom Renovation Services - Labour Only', 'Bathroom'],
];

export async function runMore(A, platform, { scenario, fresh, add, pick, byBooking }) {
  // ------------------------------------------------------------------ H24
  await scenario('H24', async () => {
    await fresh();
    const rows = [];
    for (let i = 0; i < SERVICE_NAMES.length; i++) {
      const [service, want] = SERVICE_NAMES[i];
      const n = String(i + 1).padStart(2, '0');
      const booking = `7010024${n}`;
      const { id } = A.deliver({
        booking_id: booking, service_name: service, customer_name: `SERVICE TEST${n}`,
        email: `h24.${n}@example.test`, phone: `+1(555)012-24${n}`, address: `24${n} KEYWORD ROAD`,
      });
      const call = await A.parseEmail(id);
      const lead = await byBooking(booking);
      const r0 = (call.json?.results || [])[0] || {};
      const got = lead?.lead_type || null;
      const problem = !lead ? 'dropped' : (want && got !== want) ? `filed as ${got}` : '';
      rows.push({ service, app_lead_type: got, outcome: lead ? 'lead created' : `dropped (${r0.reason || 'no result'})`, should_be: want || 'any type', assigned_to: lead?.assigned_to_email || null, problem });
    }
    await A.since(await A.mark());
    const bad = rows.filter((r) => r.problem);
    add({
      id: 'H24', area: 'Silent loss', title: 'Believable Home Depot service names that the app drops or files under the wrong lead type',
      result: bad.length ? YES : NO,
      steps: [`${rows.length} normal lead emails, each with a different service name; everything else correct and the AI reads perfectly.`],
      expected: 'Every one becomes a lead, filed under the lead type a sales rep would pick.',
      observed: rows.map((r) => `"${r.service}" → ${r.outcome === 'lead created' ? (r.app_lead_type || '(no type)') : 'DROPPED'}${r.problem && r.problem !== 'dropped' ? ` (should be ${r.should_be})` : ''}`).join(' | ')
        + `. Problems: ${bad.length} of ${rows.length} (${bad.filter((r) => r.problem === 'dropped').length} dropped, ${bad.filter((r) => r.problem !== 'dropped').length} filed wrong).`,
      where: 'base44/shared/leadTypeMapper.ts:23-51 (first keyword wins, in this order: tub to shower, realtor, tile / floor+install, kitchen, basement, bath, measure, accessible, supply & install); ' + `${PARSE}:483-487 (no type → dropped)`,
      related: 'Extends H03 / NEW-LEAD-1. The code comment says Bathroom is paused at intake on live, so a tub-to-shower job filed as Bathroom would also be dropped there.',
      note: '"Vanity Supply & Install" becomes INSTALL, which always goes to one fixed person (see H34).',
      evidence: { rows },
    });
  });

  // ------------------------------------------------------------------ H25
  await scenario('H25', async () => {
    await fresh();
    // A second Ontario store with its own rep, so the wrong rep is visible.
    const e = A.svc();
    await e.StoreCatalog.create({ store_number: '7003', store_name: 'TESTFORD', address: '7003 TEST PLAZA', status: 'Active', lead_types: ['Bathroom', 'Kitchen', 'Tub to Shower Conversion'], representative_emails: ['rep2@example.com'], rep_names: ['Test Rep Two'], rep_percentages: [100] });
    await e.StoreAssignment.create({ store_number: '7003', store_name: 'TESTFORD', region: 'Ontario', rep_email: 'rep2@example.com', rep_name: 'Test Rep Two' });
    const a = A.deliver({ booking_id: '701000251', customer_name: 'JOHN SMITH', email: 'h25.first@example.test', phone: '+1(555)012-2501', address: '251 MAPLE AVENUE', city: 'TESTVILLE' });
    await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ booking_id: '701000252', customer_name: 'JOHN SMITH', email: 'h25.second@example.test', phone: '+1(555)012-2502', address: '9 RIVERSIDE DRIVE', city: 'TESTFORD', store_number: '7003', store_name: 'TESTFORD' });
    const call = await A.parseEmail(b.id);
    const d = await A.since(m);
    const first = await byBooking('701000251');
    const second = await byBooking('701000252');
    const merged = Boolean(second?.parent_lead_id) || /DUPLICATE CLIENT/.test(second?.notes || '');
    add({
      id: 'H25', area: 'Matching', title: 'Two different customers with the same common name in the same province are linked as one client',
      result: merged ? YES : NO,
      steps: ['JOHN SMITH at 251 MAPLE AVENUE, TESTVILLE (store 7001, Test Rep One).', 'A different JOHN SMITH at 9 RIVERSIDE DRIVE, TESTFORD (store 7003, whose rep is Test Rep Two): different phone, different email, different address.'],
      expected: 'Two separate clients. The second one goes to store 7003\'s rep, Test Rep Two.',
      observed: `${A.verdictOf(call)} Second lead: linked to the first = ${merged ? 'yes' : 'no'}${second?.parent_lead_id ? ` (parent_lead_id = the first lead)` : ''}; assigned to ${second?.assigned_to_name || '(nobody)'}; rep email subject: ${d.emails.map((x) => `"${x.subject}"`).join(', ') || 'none'}.`,
      where: 'base44/shared/duplicateClientMatch.ts:139-150 (same name + different phone or email counts as the same client when only the REGION matches)',
      related: 'New. Region is the whole province, so the "anchor" is almost always true for two Ontario leads.',
      evidence: { first: pick(first || {}), second: { ...pick(second || {}), parent_lead_id: second?.parent_lead_id || null }, emails: d.emails },
    });
  });

  // ------------------------------------------------------------------ H26
  await scenario('H26', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000261', customer_name: 'ELLIS NOMAIL', email: '', phone: '+1(555)012-2601', address: '261 BLANK ROAD' });
    const ca = await A.parseEmail(a.id);
    const b = A.deliver({ booking_id: '701000262', customer_name: '', email: 'h26.noname@example.test', phone: '+1(555)012-2602', address: '262 NAMELESS ROAD' });
    const cb = await A.parseEmail(b.id);
    await A.since(await A.mark());
    const la = await byBooking('701000261');
    const lb = await byBooking('701000262');
    const sender = DEFAULT_LEAD.from_address;
    const senderName = DEFAULT_LEAD.from_name;
    const bad = (la && la.email === sender) || (lb && lb.customer_name === senderName);
    add({
      id: 'H26', area: 'Wrong data', title: 'Missing customer email or name is filled in with the Home Depot sender\'s',
      result: bad ? YES : NO,
      steps: ['Lead email 1: the customer has no email (the Email line is empty).', 'Lead email 2: the Customer Name line is empty.'],
      expected: 'The missing detail stays empty (or is flagged), so nobody emails or addresses Home Depot as the customer.',
      observed: `Email 1: ${A.verdictOf(ca)} Customer email saved as "${la?.email ?? '(none)'}"${la?.email === sender ? ' = the Home Depot sender address' : ''}. Email 2: ${A.verdictOf(cb)} Customer name saved as "${lb?.customer_name ?? '(none)'}"${lb?.customer_name === senderName ? ' = the sender\'s name' : ''}.`,
      where: `${PARSE}:~714-715 (customer_name: extracted.customer_name || fromName; email: extracted.email || fromEmail)`,
      related: 'New. On live the sender is Home Depot\'s lead mailbox, so customer emails (quote, contract, reminders, review requests) for these leads go to Home Depot.',
      evidence: { no_email: pick({ ...la, email: la?.email }) , no_name: pick(lb || {}), lead_emails: { no_email: la?.email ?? null } },
    });
  });

  // ------------------------------------------------------------------ H27
  await scenario('H27', async () => {
    await fresh();
    const comments = 'Please call to book the measure 5550110271 is my cell, after 5pm works best.';
    const a = A.deliver({ booking_id: '701000271', customer_name: 'MORGAN MEASURE', email: 'h27@example.test', phone: '+1(555)011-0271', address: '271 METRE STREET', comments });
    const call = await A.parseEmail(a.id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0] || {};
    // Home Depot follows up on the real booking a day later.
    const m = await A.mark();
    const b = A.deliver({ booking_id: '701000271', customer_name: 'MORGAN MEASURE', email: 'h27@example.test', phone: '+1(555)011-0271', address: '271 METRE STREET', comments: 'Customer still waiting for a call.', subject: 'Reminder: Booking ID No 701000271 not yet contacted' });
    const call2 = await A.parseEmail(b.id);
    const d2 = await A.since(m);
    const leadsNow = await A.leads();
    add({
      id: 'H27', area: 'Wrong data', title: '"measure" followed by a phone number in the customer\'s note replaces the Booking ID',
      result: lead.booking_id !== '701000271' ? YES : NO,
      steps: ['Normal lead, Booking ID No 701000271. The customer comment says "book the measure 5550110271 is my cell".', 'The AI reads the booking ID correctly.', 'Home Depot then sends a reminder about booking 701000271.'],
      expected: 'Booking ID 701000271. The reminder is recognised as the same lead.',
      observed: `${A.verdictOf(call)} Saved booking_id=${lead.booking_id}, order_number=${lead.order_number ?? '(none)'}. Reminder: ${A.verdictOf(call2)} Leads now: ${leadsNow.length}${(d2.created.Lead || []).length ? ` (the reminder created a second lead${(d2.created.Lead[0] || {}).parent_lead_id ? ', linked as a duplicate client' : ''})` : ''}.`,
      where: `${PARSE}:147-151 (any "measure" + 6 or more digits, anywhere in subject or body) and 431-437 (that number always replaces the AI's booking ID)`,
      related: 'New. The real booking is moved to order_number, which is never saved (H06), so it is lost. Also affects real measure emails whose text has a different number after "measure".',
      evidence: { first: pick(lead), leads_now: leadsNow.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H28
  await scenario('H28', async () => {
    await fresh();
    const users = await A.svc().User.list();
    if (!users.some((u) => u.email === 'sm@example.com')) {
      await platform.store.insert('User', { email: 'sm@example.com', full_name: 'Test Sales Manager', role: 'sales_manager', region: 'Ontario', is_active: true, language: 'en', available_roles: [], managed_regions: [], created_by: null });
    }
    const same = { customer_name: 'DANA REPEAT', email: 'h28@example.test', phone: '+1(555)012-2801', address: '281 LOYAL LANE' };
    const a = A.deliver({ ...same, booking_id: '701000281', service_name: 'Bathroom Renovation Services' });
    await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ ...same, booking_id: '701000282', service_name: 'Kitchen Renovation Services', comments: 'Loved the bathroom, now wants the kitchen done.' });
    const call = await A.parseEmail(b.id);
    const d = await A.since(m);
    const second = await byBooking('701000282');
    add({
      id: 'H28', area: 'Wrong assignment', title: 'The "high-value repeat customer → Sales Manager" rule never fires for a returning customer',
      result: second && second.source !== 'Repeat Customer' ? YES : NO,
      steps: ['A Sales Manager exists (Test Sales Manager).', 'DANA REPEAT has a bathroom lead with Test Rep One.', 'Home Depot sends a new kitchen booking for DANA REPEAT (same email, phone, address).'],
      expected: 'Per the code\'s own rule: a "HIGH-VALUE REPEAT CUSTOMER" lead, source "Repeat Customer", routed to the Sales Manager.',
      observed: `${A.verdictOf(call)} Kitchen lead: source "${second?.source ?? '—'}", assigned to ${second?.assigned_to_name || '(nobody)'}; rep email subject: ${d.emails.map((x) => `"${x.subject}"`).join(', ') || 'none'}.`,
      where: `${PARSE}:~590 (repeat-customer check only runs when !duplicateClient) and base44/shared/duplicateClientMatch.ts:118 (same email is the first duplicate-client rule, so a returning customer is always a duplicate client)`,
      related: 'New. Owner to decide which rule is wanted; today the repeat-customer path is unreachable whenever the earlier lead is in the latest 500.',
      evidence: { second: pick(second || {}), emails: d.emails },
    });
  });

  // ------------------------------------------------------------------ H29
  await scenario('H29', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000291', customer_name: 'NOEL NULL', email: 'h29@example.test', phone: '+1(555)012-2901', address: '291 VOID ROAD' },
      { override: { phone: 'null', email: 'N/A', city: 'null', postal_code: 'n/a', booking_id: 'N/A' } });
    const call = await A.parseEmail(a.id);
    await A.since(await A.mark());
    const lead = (await A.leads())[0] || {};
    const literal = ['phone', 'email', 'city', 'postal_code', 'booking_id'].filter((k) => /^(null|n\/a)$/i.test(String(lead[k] ?? '')));
    add({
      id: 'H29', area: 'Wrong data', title: 'AI answers the words "null" / "N/A" instead of leaving fields empty: saved as real values',
      result: literal.length ? YES : NO,
      steps: ['Normal lead email.', 'The AI answers phone "null", email "N/A", city "null", postal code "n/a", booking "N/A" (a known AI habit; the app\'s own code comment mentions it).'],
      expected: 'Every "null" / "N/A" answer is treated as empty, as the app already does for the service fields.',
      observed: `${A.verdictOf(call)} Saved: phone="${lead.phone}", email="${lead.email}", city="${lead.city}", postal_code="${lead.postal_code}", booking_id="${lead.booking_id}". Saved as words: ${literal.join(', ') || 'none'}.`,
      where: `${PARSE}:411-418 (nullIfEmpty is applied to renovation_type and service_name only)`,
      related: 'New.',
      evidence: { lead: { ...pick(lead), phone: lead.phone, email: lead.email, city: lead.city, postal_code: lead.postal_code } },
    });
  });

  // ------------------------------------------------------------------ H30
  await scenario('H30', async () => {
    const run = async (label, booking, n, region) => {
      await fresh();
      const { id } = A.deliver({ booking_id: booking, customer_name: `ROWAN ${label}`, email: `h30.${n}@example.test`, phone: `+1(555)012-30${n}`, address: `30${n} REGION ROAD`, store_number: '7999', store_name: 'NEWSTORE' }, { override: { region } });
      const call = await A.parseEmail(id);
      await A.since(await A.mark());
      const lead = await byBooking(booking);
      const users = await A.svc().User.list();
      const rep = users.find((u) => u.email === lead?.assigned_to_email);
      return { region_from_ai: region, verdict: A.verdictOf(call), assigned_to: lead?.assigned_to_name || null, rep_region: rep?.region || null };
    };
    const full = await run('FULLNAME', '701000301', '01', 'Ontario');
    const abbr = await run('ABBREV', '701000302', '02', 'ON');
    add({
      id: 'H30', area: 'Wrong assignment', title: 'AI gives the province as "ON" instead of "Ontario": a lead from a store not set up in the app gets no rep',
      result: abbr.rep_region !== 'Ontario' ? YES : (full.assigned_to !== abbr.assigned_to ? CONFIRM : NO),
      steps: ['Two Ontario leads from store 7999 (not set up), each run on a fresh test database.', 'The AI answers region "Ontario" for one and "ON" for the other.'],
      expected: 'Both go to an Ontario rep.',
      observed: `Region "Ontario" → ${full.assigned_to || 'nobody'} (${full.rep_region || '—'}). Region "ON" → ${abbr.assigned_to || 'nobody'} (${abbr.rep_region || '—'}).`,
      where: 'base44/shared/autoAssignRep.ts:393, 430, 452 (u.region === ctx.region, exact text)',
      related: 'New. The AI instructions ask for the full name, but nothing checks the answer. Related to H15.',
      evidence: { full, abbr },
    });
  });

  // ------------------------------------------------------------------ H31
  await scenario('H31', async () => {
    await fresh();
    const e = A.svc();
    const kitchen = async () => (await e.LeadTypeIntakeControl.list('-updated_date', 2000)).filter((c) => c.lead_type === 'Kitchen' && !c.store_number);
    // The screen and the backend both read the list newest-changed first and keep the LAST one,
    // so the copy that was changed longest ago is the one that counts (and the one the screen shows and edits).
    const counted = async () => (await kitchen()).pop();
    const original = (await kitchen())[0];
    await e.LeadTypeIntakeControl.update(original.id, { enabled: false });
    await pause(30);
    const extra = await e.LeadTypeIntakeControl.create({ lead_type: 'Kitchen', enabled: false }); // the second saved copy
    await pause(30);
    const before = await counted();
    // The admin clicks Kitchen ON. The screen edits the copy it is showing (same rule as above).
    await e.LeadTypeIntakeControl.update(before.id, { enabled: true });
    const after = await counted();
    const copies = (await kitchen()).map((c) => (c.enabled ? 'on' : 'off'));
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000311', service_name: 'Kitchen Renovation Services', customer_name: 'KIT SWITCH', email: 'h31@example.test', phone: '+1(555)012-3101', address: '311 TOGGLE ROAD' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0];
    add({
      id: 'H31', area: 'Silent loss', title: 'Kitchen is saved twice in Lead Type Intake: switching it on does not work',
      result: !lead ? YES : NO,
      steps: [
        'Kitchen is off, and (as can happen when two admins set it at the same moment) it is saved twice in Lead Type Intake: two Kitchen settings, both off.',
        'The admin clicks Kitchen ON on the Lead Type Intake screen and gets the message “Intake resumed — Kitchen”.',
        'A Kitchen lead email arrives.',
      ],
      expected: 'Kitchen is on, the switch stays on and the lead is created. Better: a lead type can only be saved once.',
      observed: `${A.verdictOf(call)} The click changed one Kitchen copy to on; the other copy is still off and is the one the app obeys. Screen after the click shows Kitchen: ${after.enabled ? 'on' : 'off'}. Kitchen copies (newest change first): ${copies.join(', ')}.`,
      where: 'base44/shared/leadTypeIntake.ts getAllowedLeadTypes and src/components/leads/LeadTypeIntakeControls.jsx (both read newest-changed first and keep the last one, so the copy changed longest ago wins; each click edits that copy, after which the OTHER copy wins)',
      related: 'New. Live check: does Lead Type Intake on live have more than one saved setting for any lead type?',
      evidence: { clicked_copy: before.id, counted_after_click: { id: after.id, enabled: after.enabled }, kitchen_copies: copies, function_response: call.json, extra_id: extra?.id || null },
    });
  });

  // ------------------------------------------------------------------ H32
  await scenario('H32', async () => {
    await fresh();
    const base = buildMessage({ ...DEFAULT_LEAD, booking_id: '701000321', customer_name: 'PIXEL PHOTO', email: 'h32@example.test', phone: '+1(555)012-3201', address: '321 IMAGE ROAD' }, 'x');
    const html = base.body.content
      .replace('<body>', '<body>\n<p><img src="https://www.homedepot.ca/static/images/hd-logo.png" alt="The Home Depot"></p>')
      .replace('</body>', '<img src="https://email-tracking.hd-sender.example.test/open.gif?m=lead701000321" width="1" height="1" alt="">\n</body>');
    const m = await A.mark();
    A.deliverRaw({ subject: base.subject, html }, {}, { booking_id: '701000321', customer_name: 'PIXEL PHOTO', email: 'h32@example.test', phone: '+1(555)012-3201', address: '321 IMAGE ROAD' });
    const id = [...platform.inbox.keys()].pop();
    const call = await A.parseEmail(id);
    await A.since(m);
    const lead = (await A.leads())[0] || {};
    const photos = lead.project_photo_urls || [];
    add({
      id: 'H32', area: 'Wrong data', title: 'Home Depot\'s logo and an invisible tracking image are saved as customer project photos',
      result: photos.length ? YES : NO,
      steps: ['A normal lead email with the Home Depot logo at the top and a 1-pixel tracking image at the bottom (both normal in marketing-style emails). No real photos.'],
      expected: 'No project photos.',
      observed: `${A.verdictOf(call)} Project photo links on the lead: ${photos.length ? photos.join(' , ') : 'none'}. Notes: ${JSON.stringify((lead.notes || '').slice(-160))}.`,
      where: `${PARSE}:117-130 (every href/src link) and 389-403 (any .png/.gif/.jpg link → project photo)`,
      related: 'New. Only the link is saved; nothing is downloaded.',
      evidence: { project_photo_urls: photos },
    });
  });

  // ------------------------------------------------------------------ H33
  await scenario('H33', async () => {
    await fresh();
    const a = A.deliver({ booking_id: '701000331', customer_name: 'QUINN REPLY', email: 'h33@example.test', phone: '+1(555)012-3301', address: '331 THREAD ROAD' });
    await A.parseEmail(a.id);
    const m = await A.mark();
    const html = '<html><body><p>Hi, thanks for calling yesterday. We would also like a quote for our kitchen while you are here. Please note my new cell number is 555-012-3309, and weekends work best for us.</p><p>Thanks, Quinn</p><p>-----Original Message-----<br>From: The Home Depot - Installation Services<br>Subject: New Lead - Booking ID No 701000331</p></body></html>';
    A.deliverRaw({ subject: 'RE: Your bathroom renovation', html, from: { name: 'Quinn Reply', address: 'h33@example.test' } }, {},
      { booking_id: '', order_number: '', store_number: '', store_name: '', customer_name: 'QUINN REPLY', email: 'h33@example.test', phone: '555-012-3309', address: '', city: '', province: '', postal_code: '', service_name: 'Kitchen Renovation Services', comments: 'Also wants a kitchen quote. New cell number 555-012-3309. Weekends work best.' });
    const id = [...platform.inbox.keys()].pop();
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = await byBooking('701000331');
    const kept = /kitchen|3309/i.test(`${lead?.notes || ''} ${lead?.phone || ''}`) || (d.created.Lead || []).length > 0;
    add({
      id: 'H33', area: 'Silent loss', title: 'Customer replies with a new request and a new phone number: the reply is discarded as a duplicate',
      result: kept ? NO : YES,
      steps: ['QUINN REPLY has a lead (booking 701000331).', 'Quinn replies to the thread: wants a kitchen quote too, new cell number, weekends best. The AI reads it as a lead with no booking ID.'],
      expected: 'The reply reaches the rep: a note on the lead, a new kitchen lead, or an alert.',
      observed: `${A.verdictOf(call)} New records: ${Object.values(d.created).flat().length}. Lead phone still ${lead?.phone}; kitchen request on the lead: ${/kitchen/i.test(lead?.notes || '') ? 'yes' : 'no'}. Rep emails: ${d.emails.length}.`,
      where: `${PARSE}:~540-575 (email-only match within 45 days → skipped; only attachments are linked, the message itself is dropped)`,
      related: 'New. A real AI may instead call the reply "not a lead"; either way the message is lost.',
      evidence: { function_response: call.json, lead: { ...pick(lead || {}), phone: lead?.phone } },
    });
  });

  // ------------------------------------------------------------------ H34
  await scenario('H34', async () => {
    await fresh();
    const same = { customer_name: 'SKYLER INSTALL', email: 'h34@example.test', phone: '+1(555)012-3401', address: '341 VANITY ROAD' };
    const a = A.deliver({ ...same, booking_id: '701000341', service_name: 'Bathroom Renovation Services' });
    await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ ...same, booking_id: '701000342', service_name: 'Vanity Supply & Install' });
    const call = await A.parseEmail(b.id);
    const d = await A.since(m);
    const first = await byBooking('701000341');
    const second = await byBooking('701000342');
    const users = await A.svc().User.list();
    const hasAccount = users.some((u) => String(u.email).toLowerCase() === String(second?.assigned_to_email || '').toLowerCase());
    add({
      id: 'H34', area: 'Wrong assignment', title: 'Every INSTALL lead goes to one staff address written into the code',
      result: second && second.assigned_to_email !== first?.assigned_to_email ? CONFIRM : NO,
      steps: ['SKYLER INSTALL has a bathroom lead with Test Rep One.', 'Home Depot sends a "Vanity Supply & Install" booking for the same customer.'],
      expected: 'Owner decision. If INSTALL work has one owner, that person should be a setting (not code), and should exist as a user.',
      observed: `${A.verdictOf(call)} Lead type ${second?.lead_type ?? '—'}, assigned to ${/@example.(test|com)$/i.test(second?.assigned_to_email || '') ? second.assigned_to_name : 'a staff member whose name and address are written into the app code (hidden here)'} instead of the client's rep ${first?.assigned_to_name || '—'}. That address has an account in this test database: ${hasAccount ? 'yes' : 'no'}. Rep email went to: ${d.emails.map((x) => (/@example.(test|com)$/i.test(x.to) ? x.to : 'that staff member (address hidden)')).join('; ') || 'nobody'} (blocked, not sent).`,
      where: `${PARSE}:~680-700 (INSTALL_ASSIGNEE_EMAIL constant overrides duplicate-client and all routing rules); base44/shared/leadTypeMapper.ts:47 ("supply & install" → INSTALL)`,
      related: 'New. Check on live that this person is still the right owner.',
      evidence: { first: pick(first || {}), second: pick(second || {}) },
    });
  });
}
