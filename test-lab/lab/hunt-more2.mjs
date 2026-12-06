// Third batch of lead-email scenarios (H35–H45): everyday situations, several of
// which are expected to pass. Same rules: empty LOCAL test database per scenario,
// invented data, nothing reaches the live system. H42 uses Claude Sonnet.

import { buildMessage, DEFAULT_LEAD } from './emails.mjs';

const PARSE = 'base44/functions/parseOutlookLeadEmail/entry.ts';
const YES = 'Reproduced';
const NO = 'Not reproduced';
const INFO = 'Observation';

export const MORE2_CATALOG = {
  'Leads lost': [
    { id: 'H38', title: 'Bathroom switched off, Tub to Shower still comes in',
      plain: 'Bathroom leads are switched off in Lead Type Intake, but Tub to Shower is its own lead type with its own switch. A Tub to Shower lead should still be created; a Bathroom lead should not.',
      why: 'The app’s own notes say Bathroom is switched off on live, so this is the everyday case for Tub to Shower leads.',
      see: 'One Tub to Shower lead, no Bathroom lead. This one works as designed.', focus: { booking: '701000381', fields: ['lead_type'] },
      impact: 'If this regressed while Bathroom is switched off on live, every Tub to Shower job would be thrown away too and never quoted. Here it works. (The Bathroom lead is thrown away, not held: see H04.)',
      reproduce: [
        'In the app at http://127.0.0.1:5173, open Lead Type Intake and switch Bathroom off.',
        '(developer) Send a lead email to the lead mailbox: booking 701000381, service line “Tub to Shower Conversion”, DREW TUB, h38.tub@example.test.',
        '(developer) Send another: booking 701000382, service line “Bathroom Renovation Services”, EVAN BATH, h38.bath@example.test.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'Open Leads: 701000381 is a Tub to Shower Conversion lead; there is no lead for 701000382.',
      ],
      register: [] },
    { id: 'H39', title: 'Kitchen off for everyone, but on for one store',
      plain: 'Kitchen is switched off company-wide but switched on for store 7001 only. A kitchen lead from 7001 should come in; the same from 7002 should not.',
      why: 'Checks that the per-store switch overrides the company-wide one.',
      see: 'Kitchen lead from store 7001 only. This one works correctly.', focus: { booking: '701000391', fields: ['store_number', 'lead_type'] },
      impact: 'If this regressed, a store that still takes kitchen jobs would lose all its kitchen leads. Here it works.',
      reproduce: [
        'In the app at http://127.0.0.1:5173, open Lead Type Intake: switch Kitchen off company-wide and on for store 7001.',
        '(developer) Send a lead email to the lead mailbox: booking 701000391, service line “Kitchen Renovation Services”, store 7001, FRAN STOREON.',
        '(developer) Send another from store 7002: booking 701000392, GLEN STOREOFF.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'Open Leads: only 701000391 has a lead.',
      ],
      register: [] },
    { id: 'H40', title: 'The AI service is down when the email arrives',
      plain: 'The AI fails with an error while reading a lead, so nothing is saved. The next 5-minute inbox check reads the email again, and once the AI is back the lead is created.',
      why: 'Shows whether an AI outage loses leads, and how long the app keeps retrying (60 minutes).',
      see: 'One lead, created on a later poll after the AI came back.', focus: { booking: '701000401', fields: ['lead_number', 'assigned_to_name'] },
      impact: 'A short AI outage is recovered. An outage longer than about 60 minutes loses every lead that arrived during it, with no alert, so those jobs are never quoted.',
      reproduce: [
        '(developer) In the Test Lab, make the AI fail for the next email (scenario H40 does this).',
        '(developer) Send a lead email to the lead mailbox: booking 701000401, HARPER OUTAGE, h40@example.test, 401 OUTAGE ROAD.',
        'Wait for the Outlook alert and one 5-minute inbox check: no lead yet.',
        '(developer) Restore the AI and wait for the next inbox check.',
        'In the app at http://127.0.0.1:5173, open Leads: one lead for 701000401.',
      ],
      register: [], severity: 'Low' },
    { id: 'H41', title: 'A customer emails the lead inbox directly (not from Home Depot)',
      plain: 'A customer writes in their own words asking for a bathroom quote. No booking ID, no store.',
      why: 'Checks whether direct enquiries become leads, and who gets them. It also shows that anyone on the internet, not only Home Depot, can create a lead just by emailing the inbox (no login needed).',
      see: 'A lead with source "Outlook Email" and who it was assigned to.', focus: { fields: ['source', 'assigned_to_name', 'store_number'] },
      impact: 'Direct enquiries do become leads (good), but the app does not check who sent the email, so anyone with any email address can create leads that reps chase and the AI may phone. A customer who names no service is dropped (as H03).',
      reproduce: [
        '(developer) From h41@example.test (name Indy Direct), send the lead mailbox an email with subject “Quote request for bathroom”: “We would like a quote to redo our main bathroom … 411 Direct Road, Testville ON X0X 0X0 … 555-014-1101”.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'In the app at http://127.0.0.1:5173, open Leads and find Indy Direct: source “Outlook Email”, lead type Bathroom, assigned to Test Rep One.',
      ],
      register: ['NEW-AIX-6'] },
    { id: 'H42', title: 'Real AI: newsletters and internal emails are ignored',
      plain: 'Claude Sonnet reads a Home Depot newsletter and an internal store email that land in the lead inbox. Neither should become a lead.',
      why: 'The other side of "leads lost": junk must not become fake leads.',
      see: 'No leads. This one works correctly with this AI.', sonnet: true,
      impact: 'If junk became leads, reps would waste time and the AI might phone people who never asked. Here a real AI ignores both; live uses Base44’s own model, which may differ.',
      reproduce: [
        '(developer) Send the lead mailbox a newsletter, subject “Pro Xtra Monthly: Spring savings on tools and paint”, from news@hd-sender.example.test.',
        '(developer) Send an internal email, subject “Store 7001: installer meeting moved to Thursday”, from store7001@hd-sender.example.test.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'In the app at http://127.0.0.1:5173, open Leads: no new leads.',
      ],
      register: [] },
  ],
  'Wrong details saved': [
    { id: 'H43', title: 'Customer comment with a web link: shows as a clickable link in the rep email',
      plain: 'A customer comment contains HTML for a link. The app puts the AI’s notes into the rep’s email without making them safe, so a link in the comment becomes a real clickable link (and could be a fake "log in" page).',
      why: 'Lead emails are a known way to send phishing links to staff, and here the link arrives in a genuine company email.',
      see: 'The lead notes contain the raw link text; the rep email shows it as a live link.', focus: { booking: '701000431', fields: ['notes'] },
      impact: 'Anyone on the internet who emails the lead inbox (no login needed; the sender is not checked) can put a phishing link inside a trusted company email to a rep; a rep who clicks may give away their login.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox: booking 701000431, JULES LINK, h43@example.test, with Customer Comments “Call after 5pm. <a href="http://lead-verify.example.test/login">Click here to verify this lead</a>”.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'Open the rep’s “new lead” email: “Click here to verify this lead” is a clickable link.',
        'In the app at http://127.0.0.1:5173, open the lead for 701000431: the notes contain the raw link.',
      ],
      register: [], severity: 'Medium' },
    { id: 'H44', title: 'Home Depot sends a correction for an existing booking',
      plain: 'Home Depot re-sends booking 701000441 with the customer’s phone corrected. The app sees the same booking, calls it a duplicate and ignores it.',
      why: 'The rep keeps calling the wrong number.',
      see: 'One lead, still with the old phone number.', focus: { booking: '701000441', fields: ['phone'] },
      impact: 'The rep cannot reach the customer and nobody is told a correction came in, so the job may be lost.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox: booking 701000441, KAI CORRECTED, h44@example.test, +1(555)014-4101.',
        'Wait for the 5-minute inbox check; the lead appears.',
        '(developer) Send “UPDATED: New Lead - Booking ID No 701000441 - Bathroom Renovation Services” with phone +1(555)014-4109.',
        'Wait for the next inbox check.',
        'In the app at http://127.0.0.1:5173, open the lead for 701000441: phone is still +1(555)014-4101.',
      ],
      register: [], severity: 'Medium' },
  ],
  'Wrong rep': [
    { id: 'H45', title: 'Lead from a province with no reps',
      plain: 'An Alberta customer from a store that is not set up. There are no Alberta reps.',
      why: 'Shows whether the lead waits for an admin or is handed to a rep in another province.',
      see: 'The Alberta lead is assigned to nobody, with no note and no email.', focus: { booking: '701000451', fields: ['region', 'assigned_to_name'] },
      impact: 'The lead sits unassigned and nobody is told when it arrives. The only catch is the daily “stale lead” email to sales managers, which lists it after 5 days, so the customer waits days or is never called.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox from store 7998 - NEWSTORE AB: booking 701000451, LANE ALBERTA, h45@example.test, 451 PRAIRIE ROAD, TESTCALGARY, AB.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'In the app at http://127.0.0.1:5173, open the lead for 701000451: region Alberta, assigned to nobody; no email was sent.',
      ],
      register: [], severity: 'Medium' },
    { id: 'H46', title: 'Store number written as "#7001" by the AI',
      plain: 'The AI returns the store as "#7001" instead of "7001". Store rules match exact text, so the store rule is missed.',
      why: 'The lead can go to a different rep than the store’s own, and any store-only Lead Type Intake setting for 7001 is ignored.',
      see: 'The lead for 701000461 shows store “#7001”. The app’s email log records that the rep was picked by lead type, not by store.', focus: { booking: '701000461', fields: ['store_number', 'assigned_to_name'] },
      impact: 'The store’s own rep is not guaranteed the lead, and store-only intake settings do not apply. Here it still reached Test Rep One only because no other Ontario rep takes leads in this test.',
      reproduce: [
        '(developer) In the Test Lab, script the AI to return store "#7001" (scenario H46 does this).',
        '(developer) Send a lead email to the lead mailbox: booking 701000461, MICKEY HASH, h46@example.test, 461 HASH ROAD, store 7001.',
        'Wait for the 5-minute inbox check (or the Outlook alert).',
        'In the app at http://127.0.0.1:5173, open the lead for 701000461: store “#7001”; the assignment rule in the rep email log is “lead_type”, not “store”.',
      ],
      register: [], severity: 'Low' },
  ],
  'Customer matching': [
    { id: 'H35', title: 'Home Depot sends the same lead email twice',
      plain: 'The exact same lead email arrives twice (Home Depot resends it, or the mailbox gets it twice).',
      why: 'Should create one lead and email the rep once.',
      see: 'One lead. This one works correctly.', focus: { booking: '701000351', fields: ['booking_id'] },
      impact: 'If this regressed, every resend would create a second lead and rep email, and two reps could call the same customer. Here it works.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox: booking 701000351, ALEX TWICE, h35@example.test, +1(555)013-3501, 351 ECHO ROAD.',
        'Wait for the 5-minute inbox check; then send the exact same email again and wait for the next check.',
        'In the app at http://127.0.0.1:5173, open Leads: one lead for 701000351; the rep was emailed once.',
      ],
      register: [] },
    { id: 'H36', title: 'Same lead again, written slightly differently',
      plain: 'The same booking arrives again as a forward, and the AI returns it with extra spaces in the booking number, the email in capitals and the phone in another format.',
      why: 'Small differences should not create a second lead.',
      see: 'One lead. This one works correctly.', focus: { booking: '701000361', fields: ['booking_id', 'email'] },
      impact: 'If this regressed, forwards and resends would create duplicate leads and double rep work. Here it works.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox: booking 701000361, BLAIR VARIANT, h36@example.test, +1(555)013-3601.',
        'Wait for the 5-minute inbox check; the lead appears.',
        '(developer) Send “FW: New Lead - Booking ID No 701000361 - Bathroom Renovation Services” with booking “ 701000361 ”, email H36@EXAMPLE.TEST, phone (555) 013-3601.',
        'Wait for the next inbox check, then open Leads at http://127.0.0.1:5173: still one lead for 701000361.',
      ],
      register: [] },
    { id: 'H37', title: 'The same lead email processed twice at the same moment',
      plain: 'The Outlook alert and the 5-minute poll can pick up the same email at the same time. Both check "does this booking exist?" before either saves, so both create a lead. It depends on timing, so it does not happen every time: in the lab it happened in 5 of 7 runs (2026-11-29). A “works correctly” result on one run does not mean it is fixed.',
      why: 'Two leads for one booking, two rep emails, two identical lead numbers. Same cause as H07: nothing stops two copies of the check working on the same email at once.',
      see: 'Booking 701000371 has two leads, both numbered 1001.', focus: { booking: '701000371', fields: ['lead_number', 'booking_id'] },
      impact: 'Two reps may call the same customer, the job is counted twice in reports, and quotes or notes end up split across two records.',
      reproduce: [
        '(developer) Send a lead email to the lead mailbox: booking 701000371, CASEY RACE, h37@example.test, +1(555)013-3701, 371 RACE ROAD, timed to arrive just before a 5-minute inbox check so the Outlook alert and the poll read it together.',
        'Wait for both to finish.',
        'In the app at http://127.0.0.1:5173, open Leads and search 701000371: two leads, both numbered 1001; the rep got two emails.',
      ],
      register: [], severity: 'Medium' },
  ],
};

export async function runMore2(A, platform, { scenario, fresh, add, pick, byBooking, withSonnet }) {
  const leadsFor = async (b) => (await A.leads()).filter((l) => String(l.booking_id || '').trim() === b);

  // ------------------------------------------------------------------ H35
  await scenario('H35', async () => {
    await fresh();
    const m = await A.mark();
    const f = { booking_id: '701000351', customer_name: 'ALEX TWICE', email: 'h35@example.test', phone: '+1(555)013-3501', address: '351 ECHO ROAD' };
    const a = A.deliver(f); const c1 = await A.parseEmail(a.id);
    const b = A.deliver(f); const c2 = await A.parseEmail(b.id);
    const d = await A.since(m);
    const ls = await leadsFor('701000351');
    add({
      id: 'H35', area: 'Matching', title: 'The same Home Depot lead email arrives twice',
      result: ls.length === 1 && d.emails.length === 1 ? NO : YES,
      steps: ['A normal lead email (booking 701000351).', 'The identical email arrives again.'],
      expected: 'One lead, one rep email.',
      observed: `First: ${A.verdictOf(c1)} Second: ${A.verdictOf(c2)} Leads for the booking: ${ls.length}. Rep emails: ${d.emails.length}.`,
      where: `${PARSE}:~505-512 (booking ID lookup)`,
      related: ls.length === 1 ? 'No issue.' : 'New.',
      evidence: { leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H36
  await scenario('H36', async () => {
    await fresh();
    const f = { booking_id: '701000361', customer_name: 'BLAIR VARIANT', email: 'h36@example.test', phone: '+1(555)013-3601', address: '361 VARIANT ROAD' };
    const a = A.deliver(f); await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ ...f, subject: 'FW: New Lead - Booking ID No 701000361 - Bathroom Renovation Services' },
      { override: { booking_id: ' 701000361 ', email: 'H36@EXAMPLE.TEST', phone: '(555) 013-3601' } });
    const c2 = await A.parseEmail(b.id);
    const d = await A.since(m);
    const ls = await A.leads();
    add({
      id: 'H36', area: 'Matching', title: 'Same lead again with spaces in the booking number, email in capitals, phone in another format',
      result: ls.length === 1 ? NO : YES,
      steps: ['Lead for booking 701000361.', 'The same booking arrives as a forward; the AI answers booking " 701000361 ", email "H36@EXAMPLE.TEST", phone "(555) 013-3601".'],
      expected: 'Recognised as the same lead; no second lead.',
      observed: `${A.verdictOf(c2)} Leads now: ${ls.length}. New records: ${Object.values(d.created).flat().length}.`,
      where: `${PARSE}:~443-449 (trims booking, lowercases email before matching)`,
      related: ls.length === 1 ? 'No issue.' : 'New.',
      evidence: { leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H37
  await scenario('H37', async () => {
    await fresh();
    const f = { booking_id: '701000371', customer_name: 'CASEY RACE', email: 'h37@example.test', phone: '+1(555)013-3701', address: '371 RACE ROAD' };
    const a = A.deliver(f);
    const b = A.deliver(f);
    const m = await A.mark();
    const [c1, c2] = await Promise.all([A.parseEmail(a.id), A.parseEmail(b.id)]);
    const d = await A.since(m);
    const ls = await leadsFor('701000371');
    add({
      id: 'H37', area: 'Matching', title: 'The same lead email processed twice at the same moment (Outlook alert + poll)',
      result: ls.length > 1 ? YES : NO,
      steps: ['The same lead email is processed by two runs at the same moment, as when the Outlook alert and the 5-minute poll overlap.'],
      expected: 'One lead.',
      observed: `Run 1: ${A.verdictOf(c1)} Run 2: ${A.verdictOf(c2)} Leads for booking 701000371: ${ls.length} (lead numbers ${ls.map((l) => l.lead_number || '—').join(', ')}). Rep emails: ${d.emails.length}.`,
      where: `${PARSE}:~505-575 (check, then create; nothing stops two runs at once) and the Outlook webhook + pollOutlookInboxForLeads both calling it`,
      related: ls.length > 1 ? 'New. Same root cause as H07 (no lock), on the booking check.' : 'No issue in this run (timing dependent).',
      note: 'This depends on timing. Locally both runs share one database and start together; on live they would need to overlap by a few seconds, which the alert + poll design makes possible.',
      evidence: { leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H38
  await scenario('H38', async () => {
    await fresh({ disabledTypes: ['Bathroom'] });
    const t = A.deliver({ booking_id: '701000381', service_name: 'Tub to Shower Conversion', customer_name: 'DREW TUB', email: 'h38.tub@example.test', phone: '+1(555)013-3801', address: '381 TUB ROAD' });
    const ct = await A.parseEmail(t.id);
    const bth = A.deliver({ booking_id: '701000382', service_name: 'Bathroom Renovation Services', customer_name: 'EVAN BATH', email: 'h38.bath@example.test', phone: '+1(555)013-3802', address: '382 BATH ROAD' });
    const cb = await A.parseEmail(bth.id);
    await A.since(await A.mark());
    const tub = await byBooking('701000381');
    const bath = await byBooking('701000382');
    add({
      id: 'H38', area: 'Silent loss', title: 'Bathroom switched off: Tub to Shower leads still come in, Bathroom leads are dropped',
      result: tub && !bath ? NO : YES,
      steps: ['Bathroom switched off in Lead Type Intake (as the code says it is on live).', 'A Tub to Shower lead and a Bathroom lead arrive.'],
      expected: 'Tub to Shower lead created; no Bathroom lead (Bathroom is switched off).',
      observed: `Tub to Shower: ${A.verdictOf(ct)}${tub ? ` (lead type ${tub.lead_type})` : ''}. Bathroom: ${A.verdictOf(cb)}`,
      where: `${PARSE}:~420-430 (tub-to-shower override) and 488-492 (intake gate)`,
      related: tub && !bath ? 'No issue: works as designed. The dropped Bathroom lead is H04 (dropped, not held).' : 'New.',
      evidence: { tub: pick(tub || {}), bath: pick(bath || {}) },
    });
  });

  // ------------------------------------------------------------------ H39
  await scenario('H39', async () => {
    await fresh({ disabledTypes: ['Kitchen'] });
    await A.svc().LeadTypeIntakeControl.create({ lead_type: 'Kitchen', store_number: '7001', enabled: true });
    const on = A.deliver({ booking_id: '701000391', service_name: 'Kitchen Renovation Services', customer_name: 'FRAN STOREON', email: 'h39.on@example.test', phone: '+1(555)013-3901', address: '391 OPEN ROAD' });
    const c1 = await A.parseEmail(on.id);
    const off = A.deliver({ booking_id: '701000392', service_name: 'Kitchen Renovation Services', customer_name: 'GLEN STOREOFF', email: 'h39.off@example.test', phone: '+1(555)013-3902', address: '392 CLOSED ROAD', store_number: '7002', store_name: 'TESTBURG', city: 'TESTBURG', province: 'BC' });
    const c2 = await A.parseEmail(off.id);
    await A.since(await A.mark());
    const l1 = await byBooking('701000391');
    const l2 = await byBooking('701000392');
    add({
      id: 'H39', area: 'Silent loss', title: 'Kitchen off company-wide but on for store 7001',
      result: l1 && !l2 ? NO : YES,
      steps: ['Kitchen switched off company-wide; a store switch turns Kitchen on for store 7001.', 'Kitchen leads arrive from store 7001 and from store 7002.'],
      expected: 'Store 7001 lead created; no lead from store 7002 (Kitchen is off there).',
      observed: `Store 7001: ${A.verdictOf(c1)} Store 7002: ${A.verdictOf(c2)}`,
      where: 'base44/shared/leadTypeIntake.ts getAllowedLeadTypes (store switches override company-wide ones)',
      related: l1 && !l2 ? 'No issue: the per-store switch works. (If the AI misreads the store number, the store switch is missed; see H46.)' : 'New.',
      evidence: { store_7001: pick(l1 || {}), store_7002: pick(l2 || {}) },
    });
  });

  // ------------------------------------------------------------------ H40
  await scenario('H40', async () => {
    await fresh();
    const f = { booking_id: '701000401', customer_name: 'HARPER OUTAGE', email: 'h40@example.test', phone: '+1(555)014-0001', address: '401 OUTAGE ROAD' };
    const m = await A.mark();
    const { id, message } = A.deliver(f, { behaviour: 'ai_down' });
    const c1 = await A.parseEmail(id);
    const p1 = await A.poll();
    const afterOutage = (await A.leads()).length;
    platform.setAiForEmail(message.subject, { mode: 'scripted', behaviour: 'perfect', fields: { ...DEFAULT_LEAD, ...f } });
    const p2 = await A.poll();
    const d = await A.since(m);
    const ls = await A.leads();
    const r0 = (c1.json?.results || [])[0] || {};
    add({
      id: 'H40', area: 'Silent loss', title: 'The AI service fails while reading a lead: retried by the poll, created once the AI is back',
      result: ls.length === 1 ? INFO : YES,
      steps: ['A normal lead email arrives while the AI service is failing.', 'The 5-minute poll runs once while it is still failing.', 'The AI recovers; the poll runs again.'],
      expected: 'No lead lost; an admin is alerted if the AI stays down.',
      observed: `While down: alert run → ${r0.error ? `error "${r0.error}"` : A.verdictOf(c1)}; poll → HTTP ${p1.status}. Leads after the outage: ${afterOutage}. After recovery: poll HTTP ${p2.status}, leads: ${ls.length}. Alerts or emails about the failure: ${d.emails.filter((e) => !/New Lead Assigned/.test(e.subject || '')).length}.`,
      where: `${PARSE}:~833 (error is recorded in the response only); pollOutlookInboxForLeads (60-minute look-back)`,
      related: 'Recovers if the AI is back within about 60 minutes. Longer than that and the email is never read again, with no alert. Related to H04 (60-minute window).',
      evidence: { first_response: c1.json, leads: ls.map(pick) },
    });
  });

  // ------------------------------------------------------------------ H41
  await scenario('H41', async () => {
    await fresh();
    const html = '<html><body><p>Hello, I saw your company at the Home Depot. We would like a quote to redo our main bathroom (new tub, tiles and vanity). We are at 411 Direct Road, Testville ON X0X 0X0. You can reach me at 555-014-1101. Thanks, Indy Direct</p></body></html>';
    const m = await A.mark();
    A.deliverRaw({ subject: 'Quote request for bathroom', html, from: { name: 'Indy Direct', address: 'h41@example.test' } },
      { override: { source: 'Outlook Email' } },
      { booking_id: '', order_number: '', store_number: '', store_name: '', customer_name: 'Indy Direct', email: 'h41@example.test', phone: '555-014-1101', address: '411 Direct Road', city: 'Testville', province: 'ON', postal_code: 'X0X 0X0', service_name: 'Bathroom renovation', comments: 'New tub, tiles and vanity.' });
    const id = [...platform.inbox.keys()].pop();
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0];
    add({
      id: 'H41', area: 'Silent loss', title: 'A customer emails the lead inbox directly, in their own words',
      result: lead ? INFO : YES,
      steps: ['A customer (not Home Depot) asks for a bathroom quote by email: no booking ID, no store, no table.', 'The AI reads it as a lead, service "Bathroom renovation", source "Outlook Email".'],
      expected: 'A lead, assigned to a rep in the customer\'s region.',
      observed: `${A.verdictOf(call)}${lead ? ` Source "${lead.source}", lead type ${lead.lead_type}, region ${lead.region || '—'}, assigned to ${lead.assigned_to_name || 'nobody'}.` : ''}`,
      where: `${PARSE} (same flow as Home Depot emails; the lead type still comes from the service words)`,
      related: 'Works if the AI writes a service with a keyword in it. A customer who just says "a quote for our place" has no service and is dropped (as H03).',
      evidence: { lead: pick(lead || {}) },
    });
  });

  // ------------------------------------------------------------------ H42 (Claude Sonnet)
  if (withSonnet) {
    await scenario('H42', async () => {
      await fresh();
      const emails = [
        { subject: 'Pro Xtra Monthly: Spring savings on tools and paint', from: { name: 'The Home Depot Pro (TEST)', address: 'news@hd-sender.example.test' },
          html: '<html><body><p>The Home Depot Pro Xtra</p><p>Spring savings are here. Save up to 30% on select power tools, paint and outdoor equipment this month. Members earn double points on bathroom fixtures.</p><p><a href="https://www.homedepot.ca/pro">Shop now</a> | <a href="https://www.homedepot.ca/unsubscribe">Unsubscribe</a></p></body></html>' },
        { subject: 'Store 7001: installer meeting moved to Thursday', from: { name: 'Store 7001 Services Desk (TEST)', address: 'store7001@hd-sender.example.test' },
          html: '<html><body><p>Hi all, this week\'s installer meeting at store 7001 is moved to Thursday at 8am. Coffee provided. Please bring your updated insurance certificates. Thanks, the Services Desk</p></body></html>' },
      ];
      const rows = [];
      for (const e of emails) {
        A.deliverRaw({ subject: e.subject, html: e.html, from: e.from }, { mode: 'sonnet' });
        const id = [...platform.inbox.keys()].pop();
        const m = await A.mark();
        const call = await A.parseEmail(id);
        const d = await A.since(m);
        const a = d.ai[0] || {};
        rows.push({ email: e.subject, outcome: A.verdictOf(call), ai_is_lead: a.answer?.is_lead ?? null, ai_error: a.error || null, model: a.meta?.model || null });
      }
      const ls = await A.leads();
      add({
        id: 'H42', area: 'Real AI (Claude Sonnet)', title: 'Real AI: a Home Depot newsletter and an internal store email do not become leads',
        result: ls.length ? YES : NO,
        steps: ['A Home Depot marketing newsletter and an internal store email land in the lead inbox.', 'Each is read by Claude Sonnet with the app\'s exact instructions.'],
        expected: 'No leads.',
        observed: rows.map((r) => `"${r.email}" → ${r.outcome} (AI: ${r.ai_is_lead === false ? 'not a lead' : r.ai_is_lead === true ? 'a lead' : r.ai_error || '—'})`).join(' | ') + `. Leads created: ${ls.length}.`,
        where: `${PARSE}:63-127 (AI instructions), 471-474`,
        related: ls.length ? 'New: junk became a lead.' : 'No issue with this AI. Live uses Base44\'s "Automatic" model.',
        evidence: { rows },
      });
    });
  }

  // ------------------------------------------------------------------ H43
  await scenario('H43', async () => {
    await fresh();
    const comments = 'Call after 5pm. <a href="http://lead-verify.example.test/login">Click here to verify this lead</a>';
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000431', customer_name: 'JULES LINK', email: 'h43@example.test', phone: '+1(555)014-3101', address: '431 LINK ROAD', comments });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0] || {};
    const raw = d.outbox.filter((o) => /api\.resend\.com/.test(o.name)).map((o) => String(o.payload?.body || '')).join('\n');
    const inEmail = /<a href=\\?"http:\/\/lead-verify/.test(raw);
    const inNotes = /<a href="http:\/\/lead-verify/.test(lead.notes || '');
    add({
      id: 'H43', area: 'Wrong data', title: 'HTML in a customer comment becomes a real clickable link in the rep\'s email',
      result: inNotes ? YES : NO,
      steps: ['A lead whose customer comment contains a link written in HTML ("Click here to verify this lead").', 'The AI copies the comment into the lead notes (answer set by the test; the AI is asked to keep customer comments).'],
      expected: 'The rep email shows the comment as plain text; nothing in it is clickable.',
      observed: `${A.verdictOf(call)} Lead notes contain the raw link: ${inNotes ? 'yes' : 'no'}. Seen as a live link in the rep email: ${inEmail ? 'yes' : 'not visible in the stored preview (the lab keeps only the first 4,000 characters of each email)'}.`,
      where: `${PARSE}:~770 (\${leadData.notes} is put into the email HTML as-is; the same for customer name, address and service)`,
      related: 'New. Any value from the email (name, address, notes) is inserted into the rep email without escaping.',
      evidence: { notes: lead.notes || null },
    });
  });

  // ------------------------------------------------------------------ H44
  await scenario('H44', async () => {
    await fresh();
    const f = { booking_id: '701000441', customer_name: 'KAI CORRECTED', email: 'h44@example.test', phone: '+1(555)014-4101', address: '441 FIX ROAD' };
    const a = A.deliver(f); await A.parseEmail(a.id);
    const m = await A.mark();
    const b = A.deliver({ ...f, phone: '+1(555)014-4109', comments: 'UPDATED: customer phone number corrected.', subject: 'UPDATED: New Lead - Booking ID No 701000441 - Bathroom Renovation Services' });
    const c2 = await A.parseEmail(b.id);
    const d = await A.since(m);
    const lead = await byBooking('701000441');
    add({
      id: 'H44', area: 'Wrong data', title: 'Home Depot re-sends a booking with a corrected phone number: the correction is ignored',
      result: lead?.phone === f.phone ? YES : NO,
      steps: ['Lead for booking 701000441, phone +1(555)014-4101.', 'Home Depot sends an UPDATED email for the same booking with phone +1(555)014-4109.'],
      expected: 'The lead is updated, or the rep is told about the change.',
      observed: `${A.verdictOf(c2)} Lead phone: ${lead?.phone}. Rep emails: ${d.emails.length}.`,
      where: `${PARSE}:~505-560 (booking match → skipped; only attachments are copied across)`,
      related: 'New. Same family as NEW-LEAD-2 (updates for an existing booking are dropped).',
      evidence: { lead: { ...pick(lead || {}), phone: lead?.phone } },
    });
  });

  // ------------------------------------------------------------------ H45
  await scenario('H45', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000451', customer_name: 'LANE ALBERTA', email: 'h45@example.test', phone: '+1(555)014-5101', address: '451 PRAIRIE ROAD', city: 'TESTCALGARY', province: 'AB', store_number: '7998', store_name: 'NEWSTORE AB' });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0] || {};
    const users = await A.svc().User.list();
    const rep = users.find((u) => u.email === lead.assigned_to_email);
    add({
      id: 'H45', area: 'Wrong assignment', title: 'Lead from a province with no reps (Alberta)',
      result: !lead.assigned_to_email ? (/AUTO-ASSIGNMENT FAILED/.test(lead.notes || '') || d.emails.length ? INFO : YES) : rep?.region !== 'Alberta' ? YES : NO,
      steps: ['An Alberta customer, store 7998 (not set up). No rep covers Alberta.'],
      expected: 'The lead waits unassigned and an admin is told, or goes to a named fallback person.',
      observed: `${A.verdictOf(call)} Region ${lead.region || '—'}; assigned to ${lead.assigned_to_name || 'nobody'}${rep ? ` (${rep.region || 'no region'})` : ''}. Emails: ${d.emails.map((e) => e.to).join('; ') || 'none'}. Note on the lead: ${/AUTO-ASSIGNMENT FAILED/.test(lead.notes || '') ? 'assignment failed warning' : 'none'}.`,
      where: 'base44/shared/autoAssignRep.ts (store → lead type → region capacity → none)',
      related: 'New. The lead sits unassigned with no warning note and no email to anyone. Compare H15 (no province → any rep) and H30 (region "ON" → nobody).',
      evidence: { lead: pick(lead) },
    });
  });

  // ------------------------------------------------------------------ H46
  await scenario('H46', async () => {
    await fresh();
    const m = await A.mark();
    const { id } = A.deliver({ booking_id: '701000461', customer_name: 'MICKEY HASH', email: 'h46@example.test', phone: '+1(555)014-6101', address: '461 HASH ROAD' }, { override: { store_number: '#7001' } });
    const call = await A.parseEmail(id);
    const d = await A.since(m);
    const lead = (d.created.Lead || [])[0] || {};
    const log = (d.created.EmailLog || [])[0];
    const rule = (String(log?.details || '').match(/rule=([\w_]+)/) || [])[1] || null;
    add({
      id: 'H46', area: 'Wrong assignment', title: 'AI returns the store as "#7001": the store rule is missed',
      result: rule && rule !== 'store' ? YES : NO,
      steps: ['A normal lead from store 7001 (store rep: Test Rep One).', 'The AI answers store_number "#7001".'],
      expected: 'Matched to store 7001 by the store rule.',
      observed: `${A.verdictOf(call)} Saved store_number "${lead.store_number}"; assigned to ${lead.assigned_to_name || 'nobody'} by rule "${rule || '—'}".`,
      where: `${PARSE}:~447 (store number is only trimmed) and base44/shared/autoAssignRep.ts:280 (exact text match)`,
      related: rule && rule !== 'store' ? 'New. The right rep here can be luck (lightest load in the region); the store rule and the per-store intake switches are both missed.' : 'No issue.',
      evidence: { lead: pick(lead), rule },
    });
  });
}
