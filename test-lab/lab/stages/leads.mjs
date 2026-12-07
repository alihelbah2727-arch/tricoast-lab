// Stage 1: Leads — intake from the Home Depot API (JSON and XML) and Meta forms,
// assignment to a rep (automatic, claim, reassignment, leave cover), activity
// notes and their notifications, daily/monthly reminders, duplicate alerts,
// admin data-repair tools and address lookups.
// Email intake (parseOutlookLeadEmail) is covered by lab/hunt.mjs and is not repeated here.

const F = (n) => `base44/functions/${n}/entry.ts`;
const HDI = F('hdLeadIntake');
const HDC = F('hdLeadCreate');
const HDXML = 'base44/shared/hdXmlUtils.ts';
const META = 'base44/shared/importMetaLead.js';
const GATE = 'base44/shared/leadTypeIntake.ts';
const CLAIM = F('claimLeadAssignment');
const ACTS = F('getLeadActivities');
const REASSIGN = F('notifyLeadReassigned');
const ACTNOTE = F('notifyLeadActivity');
const PROGRESS = F('autoProgressLead');
const NUDGE = F('notifyLeadNudge');
const STALE_NEW = F('notifyStaleNewLeads');
const STALE = F('staleLadReminder');
const CLEANUP = F('sendLeadCleanupReminder');
const DUPES = F('notifyDataAdminDuplicates');
const COVER = F('assignLeaveCoverage');
const REVERT = F('revertLeaveCoverage');
const REPCFG = F('getRepConfig');
const UNCALLED = F('getUncalledLeadsReport');
const BACKFILL = F('backfillLeadNumbers');
const REMEDIATE = F('remediateCustomerLeadRefs');
const SUGGEST = F('suggestAddresses');
const GEOCODE = F('geocodeAddresses');
const BULKFILL = F('bulkFillLeadLocations');
const GENNUM = F('generateLeadNumber');
const NEWLEAD = F('notifyNewLeadOrSoldQuote');
const PARSE = F('parseOutlookLeadEmail');
const NOMI = 'base44/shared/nominatim.ts';

// ---- Small helpers for this stage (not in the kit) ----

function snip(t, file, re, before, after, label) {
  return t.snip(file, re, before, after, label); // never throws: an out-of-date pointer is shown and recorded (kit.mjs)
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Lab admin accounts (the owner's logins) survive resets; never show their addresses. */
const shown = (e) => (/@example\.(test|com)$/i.test(String(e)) ? e : '(a lab admin account)');
const realEmails = (list) => (list || []).filter((e) => toList(e.to).length);
const fmtEmails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).map(shown).join(', ')}${toList(e.cc).length ? ` (cc ${toList(e.cc).map(shown).join(', ')})` : ''}`).join('; ') : 'none');

/** Snapshot of the outgoing-mail logs (Resend fetches + Core.SendEmail) to read full bodies afterwards. */
function mailMark(t) { const env = t.platform.env; return { f: env.fetchCalls(/api\.resend\.com\/emails/).length, i: env.integrationCalls('SendEmail').length }; }
function mailsSince(t, m) {
  const env = t.platform.env;
  const viaResend = env.fetchCalls(/api\.resend\.com\/emails/).slice(m.f).filter((r) => r.method === 'POST' && r.json)
    .map((r) => ({ to: toList(r.json.to), cc: toList(r.json.cc), reply_to: r.json.reply_to || null, subject: r.json.subject, html: r.json.html || '' }));
  const viaCore = env.integrationCalls('SendEmail').slice(m.i)
    .map((c) => ({ to: toList(c.args?.to), cc: toList(c.args?.cc), reply_to: null, subject: c.args?.subject, html: c.args?.body || '' }));
  return [...viaResend, ...viaCore];
}

/** These senders read RESEND_API_KEY when the file is first loaded; set a lab placeholder around every call (live has the key). */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** Call a function with custom headers (t.call cannot pass headers). */
async function rawCall(t, name, { body, headers = {}, authorization = null, contentType = 'application/json' }) {
  const res = await t.platform.runner.call(name, { body, headers, authorization, contentType });
  const text = await res.text();
  await t.platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 800) }; }
  return { status: res.status, json };
}

// Home Depot API key: a lab placeholder, set only around each call.
const LAB_HD_KEY = 'lab-hd-key-not-real-7f3a';
async function hdCall(t, fn, body, { key = LAB_HD_KEY, configured = true, contentType = 'application/json' } = {}) {
  const env = t.platform.env;
  env.setSecret('HD_API_KEY', configured ? LAB_HD_KEY : undefined);
  try {
    const headers = { 'x-forwarded-for': '203.0.113.10' };
    return await rawCall(t, fn, { body: typeof body === 'string' ? body : JSON.stringify(body), headers, contentType, authorization: key ? `Bearer ${key}` : null });
  } finally { env.setSecret('HD_API_KEY', undefined); }
}

function hdLead(extra = {}) {
  return {
    booking_id: 'HD-LAB-1001', customer_name: 'PAT EXAMPLE', email: 'Pat.Example@Example.test', phone: '+1(555)010-0001',
    address: '1 EXAMPLE STREET', city: 'TESTVILLE', province: 'ON', postal_code: 'A1A 1A1',
    store_number: '7001', store_name: 'TESTVILLE', lead_type: '4PC', ...extra,
  };
}

/** A lead saved straight into the test DB. */
function newLead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001', address: '1 EXAMPLE STREET',
    city: 'TESTVILLE', region: 'Ontario', store_number: '7001', store_name: 'TESTVILLE', renovation_type: '4 Piece Bathroom',
    status: 'New', source: 'Home Depot', assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', ...extra,
  });
}

// One fake OpenStreetMap (Nominatim) answer, used only while a case sets `geo`.
let geo = null;
function nominatim(t) {
  const env = t.platform.env;
  if (!env.__labLeadsGeo) { env.onFetch(/nominatim\.openstreetmap\.org/, (req) => (geo ? geo(req) : { json: [] })); env.__labLeadsGeo = true; }
}
const GEO_HIT = [{ lat: '43.6500', lon: '-79.3800', display_name: '1 Example Street, Testville, Ontario, A1A 1A1, Canada', address: { house_number: '1', road: 'Example Street', city: 'Testville', state: 'Ontario', postcode: 'A1A1A1', country_code: 'ca' } }];

export default {
  key: 'leads', order: 1, name: 'Leads',
  blurb: 'From a Home Depot lead (email or API) to a lead assigned to a rep, followed up and kept tidy.',
  appPath: '/leads',
  cases: [
    // ------------------------------------------------------------------ L01
    {
      id: 'L01', area: 'Home Depot API intake', title: 'Home Depot API: only Home Depot’s system (which holds the API key) gets in, and a lead is saved with the right fields, but its lead number is blank',
      plain: 'Home Depot can send leads straight into the app instead of by email (the “Home Depot API”). The app checks Home Depot’s password (API key), saves the lead and the customer with the right province and project type, and emails the rep. But every lead that arrives this way gets no lead number.',
      why: 'Staff use the lead number to find and talk about a lead; these leads cannot be found or referred to by number.',
      see: 'Leads page: open PAT EXAMPLE (booking HD-LAB-1001). Region Ontario and type 4 Piece Bathroom are right, but the lead shows only “Booking #HD-LAB-1001” and no “Lead #”.',
      impact: "Every lead that arrives through the Home Depot API is saved with no lead number, so staff cannot find it or refer to it by number the way they do for every other lead.",
      reproduce: [
        "(developer) POST to the hdLeadIntake function with a valid Home Depot API key and a JSON lead (booking HD-LAB-1001, PAT EXAMPLE, province ON, type 4PC, store 7001).",
        "Also try once with no key and once with a wrong key: both answer 401.",
        "Log in as admin at http://127.0.0.1:5173 and open Leads.",
        "Open PAT EXAMPLE (booking HD-LAB-1001): region and type are right, but there is no Lead # next to the Booking #.",
      ],
      register: ['D11'],
      async run(t) {
        const e = t.svc();
        const noKey = await hdCall(t, 'hdLeadIntake', hdLead(), { key: null });
        const badKey = await hdCall(t, 'hdLeadIntake', hdLead(), { key: 'wrong-key' });
        const notSet = await hdCall(t, 'hdLeadIntake', hdLead(), { configured: false });
        const logsAfterRefusals = (await e.HDLeadIntakeLog.list()).length;
        const m = await t.mark();
        const appt = day(3);
        const ok = await hdCall(t, 'hdLeadIntake', hdLead({ preferred_appointment_date: appt, preferred_appointment_time: '10:00' }));
        const d = await t.since(m);
        const lead = (await e.Lead.filter({ booking_id: 'HD-LAB-1001' }))[0];
        const cust = (await e.Customer.list())[0];
        const log = (await e.HDLeadIntakeLog.list())[0];
        const notes = await e.Notification.filter({ user_email: lead?.assigned_to_email || '-' });
        const sent = realEmails(d.emails);
        const refusedOk = [noKey, badKey, notSet].every((r) => r.status === 401) && logsAfterRefusals === 0;
        const mapped = lead && lead.region === 'Ontario' && lead.renovation_type === '4 Piece Bathroom' && lead.email === 'pat.example@example.test'
          && lead.address === '1 EXAMPLE STREET, TESTVILLE, Ontario, A1A 1A1' && lead.source === 'Home Depot API' && String(lead.notes || '').includes(`Preferred appointment: ${appt} at 10:00`)
          && cust && cust.email === 'pat.example@example.test' && lead.customer_id === cust.id;
        const blankNumber = lead && !lead.lead_number;
        return t.result({
          result: !refusedOk || !mapped ? t.YES : blankNumber ? t.YES : t.NO,
          steps: [
            'hdLeadIntake is called three times with a valid lead but: no Authorization header; a wrong key; and with no HD_API_KEY configured on the server.',
            `It is then called with the right key (lab placeholder) and a lead: PAT EXAMPLE, Pat.Example@Example.test, province "ON", lead type "4PC", store 7001, preferred appointment ${appt} 10:00.`,
            'The saved lead, customer, intake log, emails and in-app notifications are checked.',
          ],
          expected: 'All three refused with 401 and nothing saved. The good call saves the lead with province "Ontario", type "4 Piece Bathroom", lower-case email, full address, the appointment in the notes, a linked customer, and a lead number like the other leads.',
          observed: `Refusals: HTTP ${noKey.status} / ${badKey.status} / ${notSet.status}, intake logs saved: ${logsAfterRefusals}. Good call: HTTP ${ok.status}, answer ${JSON.stringify(ok.json)}. Lead: region "${lead?.region}", type "${lead?.renovation_type}", email "${lead?.email}", address "${lead?.address}", notes "${String(lead?.notes || '').replace(/\n/g, ' / ')}", customer linked: ${lead?.customer_id === cust?.id ? 'yes' : 'no'}, lead number "${lead?.lead_number ?? ''}". Intake log status ${log?.intake_status}, key hint stored "${log?.api_key_used}". Emails: ${fmtEmails(sent)}. In-app notifications for the rep: ${notes.length}.`,
          code: {
            says: blankNumber
              ? 'The key check and the field conversion work. The lead is saved without a lead number: the intake asks generateLeadNumber through functions.invoke, which wraps the answer in "data" (this code reads it one level too high) and refuses a call with no logged-in user.'
              : 'The key check and the field conversion work, and the lead gets a lead number: this code numbers the lead itself (shared/leadNumber.ts) instead of invoking generateLeadNumber, which needs a logged-in user the intake does not have.',
            excerpts: [
              snip(t, HDI, /const validKey = Deno\.env\.get\('HD_API_KEY'\)/, 3, 5, 'API key check'),
              snip(t, HDI, /GENERATE LEAD NUMBER/, 0, 7, blankNumber ? 'Lead number: left blank' : 'Lead number: set by the intake'),
            ],
          },
          table: { title: 'Lead saved from the API', columns: [['booking_id', 'Booking'], ['customer_name', 'Customer'], ['region', 'Region'], ['renovation_type', 'Type'], ['email', 'Email'], ['assigned_to_email', 'Rep'], ['lead_number', 'Lead #']], rows: lead ? [t.pick(lead, ['booking_id', 'customer_name', 'region', 'renovation_type', 'email', 'assigned_to_email', 'lead_number'])] : [], highlight: ['lead_number'] },
          where: `${HDI}:${lineNo(t, HDI, /GENERATE LEAD NUMBER/)}`,
          related: 'D11 (blank lead numbers). Key check and field mapping: No issue.',
        });
      },
    },

    // ------------------------------------------------------------------ L02
    {
      id: 'L02', area: 'Home Depot API intake', title: 'Home Depot API leads ignore the store\'s rep list and can go to any non-admin staff member in the province, including a project manager',
      plain: 'For leads sent by the Home Depot API, the app ignores the Store Catalog (which says store 7001 belongs to Test Rep One). It gives the lead to whichever non-admin staff member in the lead’s province has the fewest “New” leads, so a project manager in Ontario counts as a rep.',
      why: 'Leads land with the wrong person: another rep, or staff who do not sell at all, so the customer waits and the store rep loses the lead.',
      see: 'Leads page: HD-LAB-1101 is assigned to Test Rep Two and HD-LAB-1102 to Lab Project Manager, although store 7001 lists only Test Rep One.',
      impact: "Home Depot API leads skip the store's own rep and can land with another rep or with staff who do not sell (a project manager). The customer waits for a call that never comes and the store rep loses the sale.",
      reproduce: [
        "(developer) Make sure store 7001 lists only rep1 in Store Catalog and a project manager with region Ontario exists.",
        "(developer) POST two leads for store 7001 to hdLeadIntake with the API key (bookings HD-LAB-1101 and HD-LAB-1102).",
        "Log in as admin, open Leads and look at Assigned to for both leads.",
        "The leads go to the non-admin staff member with the fewest New leads in Ontario (e.g. Test Rep Two, Lab Project Manager), not to rep1.",
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const e = t.svc();
        await t.user('pm.lab@example.test', 'project_manager', { full_name: 'Lab Project Manager', region: 'Ontario' });
        await newLead(t, { booking_id: 'HD-LAB-1100', customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', phone: '+1(555)010-0009' });
        const store = (await e.StoreCatalog.filter({ store_number: '7001' }))[0];
        const r1 = await hdCall(t, 'hdLeadIntake', hdLead({ booking_id: 'HD-LAB-1101', email: 'lee.example@example.test', phone: '+1(555)010-0011', customer_name: 'LEE EXAMPLE' }));
        const r2 = await hdCall(t, 'hdLeadIntake', hdLead({ booking_id: 'HD-LAB-1102', email: 'kim.example@example.test', phone: '+1(555)010-0012', customer_name: 'KIM EXAMPLE' }));
        const leads = (await e.Lead.list()).filter((l) => /HD-LAB-110[12]/.test(l.booking_id || ''));
        const wrong = leads.filter((l) => !toList(store.representative_emails).includes(l.assigned_to_email));
        return t.result({
          result: wrong.length ? t.YES : t.NO,
          steps: [
            'Store 7001 (Ontario) lists one rep in Store Catalog: rep1@example.com. rep1 already has one New lead.',
            'A project manager, pm.lab@example.test (role project_manager, region Ontario), exists.',
            'Two Home Depot API leads for store 7001 arrive (HD-LAB-1101, HD-LAB-1102).',
          ],
          expected: 'Both leads go to the store\'s rep (rep1), as Store Catalog routing does for email leads; never to staff who are not sales consultants.',
          observed: `HTTP ${r1.status} / ${r2.status}. ${leads.map((l) => `${l.booking_id} → ${l.assigned_to_name} <${l.assigned_to_email}>`).join('; ')}. Store 7001 reps: ${toList(store.representative_emails).join(', ')}.`,
          code: {
            says: 'Eligible reps are all users that are not admin and are active; store reps are only those with the store in User.assigned_stores (a field the store setup does not fill), otherwise every user whose region is the province. The one with the fewest New leads wins. hdLeadCreate (XML) uses the shared autoAssignRep instead, so the two Home Depot routes assign differently.',
            excerpts: [
              snip(t, HDI, /const salesReps = allUsers\.filter/, 1, 18, 'Who counts as a rep, and how one is picked'),
            ],
          },
          table: { title: 'API leads and who got them', columns: [['booking_id', 'Booking'], ['store_number', 'Store'], ['assigned_to_name', 'Assigned to'], ['assigned_to_email', 'Email']], rows: leads.map((l) => t.pick(l, ['booking_id', 'store_number', 'assigned_to_name', 'assigned_to_email'])), highlight: ['assigned_to_email'] },
          where: `${HDI}:${lineNo(t, HDI, /const salesReps = allUsers\.filter/)}-${lineNo(t, HDI, /assignedName = minRep\.full_name/)}`,
          related: 'New.',
        });
      },
    },

    // ------------------------------------------------------------------ L03
    {
      id: 'L03', area: 'Home Depot API intake', title: 'Home Depot API: repeats and switched-off lead types are held out, but the same phone written differently makes a second lead',
      plain: 'The Home Depot API skips a lead whose booking ID, email or phone (same store) is already in the app, and holds back lead types switched off in Lead Type Intake. But the phone check compares the number exactly as written, so "+1(555)010-0002" and "5550100002" count as two different customers.',
      why: 'A customer re-sent by Home Depot with a differently formatted phone becomes two leads, possibly with two reps calling.',
      see: 'Leads page: only HD-LAB-2001, HD-LAB-2003 and HD-LAB-2006 exist; HD-LAB-2006 is the same customer as HD-LAB-2001.',
      impact: "A customer that Home Depot re-sends with the phone written differently becomes a second lead, so two reps may call the same person and reports count them twice.",
      reproduce: [
        "(developer) Create a lead HD-LAB-2001 with phone +1(555)010-0002 for store 7001.",
        "(developer) POST a new Home Depot API lead (booking HD-LAB-2006) for the same store with the same phone written 5550100002.",
        "Log in as admin and open Leads.",
        "There are now two leads for the same customer (HD-LAB-2001 and HD-LAB-2006).",
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const e = t.svc();
        await newLead(t, { booking_id: 'HD-LAB-2001', customer_name: 'ALEX EXAMPLE', email: 'info@homedepot.com', phone: '+1(555)010-0002' });
        const kitchen = (await e.LeadTypeIntakeControl.filter({ lead_type: 'Kitchen' })).find((c) => !c.store_number);
        await e.LeadTypeIntakeControl.update(kitchen.id, { enabled: false });
        const base = { customer_name: 'ALEX EXAMPLE', email: 'info@homedepot.com' };
        const sends = [
          ['same booking ID', hdLead({ ...base, booking_id: 'HD-LAB-2001', phone: '+1(555)010-0002' }), 'duplicate'],
          ['new booking ID, same phone, same store', hdLead({ ...base, booking_id: 'HD-LAB-2002', phone: '+1(555)010-0002' }), 'duplicate'],
          ['new booking ID, same generic email info@homedepot.com, new phone', hdLead({ ...base, booking_id: 'HD-LAB-2003', customer_name: 'JO EXAMPLE', phone: '+1(555)010-0003' }), 'success'],
          ['Kitchen lead while Kitchen is switched off', hdLead({ ...base, booking_id: 'HD-LAB-2004', customer_name: 'RAY EXAMPLE', phone: '+1(555)010-0004', lead_type: 'KITCHEN' }), 'paused'],
          ['unknown lead type "DECK"', hdLead({ ...base, booking_id: 'HD-LAB-2005', customer_name: 'MO EXAMPLE', phone: '+1(555)010-0005', lead_type: 'DECK' }), 'unrecognized'],
          ['new booking ID, same phone written 5550100002', hdLead({ ...base, booking_id: 'HD-LAB-2006', phone: '5550100002' }), 'duplicate'],
        ];
        const out = [];
        for (const [label, body, want] of sends) {
          const r = await hdCall(t, 'hdLeadIntake', body);
          out.push({ label, want, got: r.json?.status || `HTTP ${r.status}` });
        }
        const leads = await e.Lead.list();
        const logs = await e.HDLeadIntakeLog.list();
        const firstFive = out.slice(0, 5).every((o) => o.got === o.want);
        const phoneMiss = out[5].got !== 'duplicate';
        return t.result({
          result: !firstFive || phoneMiss ? t.YES : t.NO,
          steps: [
            'Existing lead HD-LAB-2001, ALEX EXAMPLE, phone +1(555)010-0002, store 7001, email info@homedepot.com (a generic address Home Depot uses when the customer gave none).',
            'Lead Type Intake: Kitchen switched off.',
            ...out.map((o, i) => `${i + 1}. API lead: ${o.label}.`),
          ],
          expected: '1–2 and 6 skipped as duplicates; 3 saved (a generic email identifies no one); 4 held as paused; 5 held as unrecognised. Nothing saved for the held ones.',
          observed: `${out.map((o, i) => `${i + 1}: ${o.got}`).join('; ')}. Leads in the app: ${leads.map((l) => l.booking_id).join(', ')}. Intake log statuses: ${logs.map((l) => l.intake_status).join(', ')}.`,
          code: {
            says: 'Duplicates are looked up by booking ID, then by email + store (skipping generic inboxes) and phone + store. The phone lookup is an exact text match with no clean-up of brackets, dashes or the +1. The lead-type gate after it works as intended.',
            excerpts: [
              snip(t, HDI, /If no booking_id match, check email\+store/, 0, 11, 'Duplicate check (exact phone text)'),
              snip(t, HDI, /const gateLeadType = deriveCanonicalLeadType/, 0, 2, 'Lead-type gate'),
            ],
          },
          table: { title: 'What each send did', columns: [['label', 'Send'], ['want', 'Expected'], ['got', 'Result']], rows: out, highlight: ['got'] },
          where: `${HDI}:${lineNo(t, HDI, /Lead\.filter\(\{ phone, store_number/)}`,
          related: 'New (phone format). Booking/email duplicates and the gate: No issue.',
        });
      },
    },

    // ------------------------------------------------------------------ L04
    {
      id: 'L04', area: 'Home Depot API intake', title: 'Home Depot XML intake refuses a normal lead message as "missing fields"',
      plain: 'Home Depot has a second way to send leads, as XML messages (a structured text format). A complete, correct lead message is refused as “missing fields”: the app’s reader for these messages wraps them in one extra layer, so the code looks in the wrong place and finds no booking ID, name or store.',
      why: 'If Home Depot switches to the XML interface, every lead is refused and none reach the reps; Home Depot sees a failure answer.',
      see: 'Leads page: no lead HD-LAB-3001. Home Depot integration log: one Failed entry with "Missing required fields".',
      impact: "If Home Depot sends leads in XML, every lead is refused as \"missing fields\" and none reach a rep; the business loses those leads without any staff member noticing.",
      reproduce: [
        "(developer) POST a well-formed Home Depot XML lead message (booking HD-LAB-3001, customer name, store 7001) to the hdLeadCreate function with the API key.",
        "Read the answer: a failure saying \"Missing required fields\".",
        "Log in as admin, open the Home Depot integration log: one Failed entry.",
        "Open Leads: there is no HD-LAB-3001.",
      ],
      register: ['NEW-OPS-2','NEW-G3-5'],
      async run(t) {
        const e = t.svc();
        const xml = '<?xml version="1.0" encoding="UTF-8"?><MI_LeadCreateSAM_oa_OB><Header><StoreNumber>7001</StoreNumber></Header><Body><Lead>'
          + '<HDLeadID>HD-LAB-3001</HDLeadID><CustomerFirstName>PAT</CustomerFirstName><CustomerLastName>EXAMPLE</CustomerLastName>'
          + '<CustomerEmail>pat.example@example.test</CustomerEmail><CustomerPhone>+1(555)010-0001</CustomerPhone><Address>1 EXAMPLE STREET</Address>'
          + '<City>TESTVILLE</City><Province>ON</Province><PostalCode>A1A 1A1</PostalCode><StoreNumber>7001</StoreNumber><LeadType>4PC BATHROOM</LeadType>'
          + '</Lead></Body></MI_LeadCreateSAM_oa_OB>';
        const noKey = await hdCall(t, 'hdLeadCreate', xml, { key: null, contentType: 'application/xml' });
        const ok = await hdCall(t, 'hdLeadCreate', xml, { contentType: 'application/xml' });
        const leads = await e.Lead.list();
        const logs = await e.HDIntegrationLog.list();
        const created = leads.some((l) => l.booking_id === 'HD-LAB-3001');
        return t.result({
          result: created ? t.NO : t.YES,
          steps: [
            'hdLeadCreate is called without the API key.',
            'It is called with the key and a standard lead message: <MI_LeadCreateSAM_oa_OB><Header/><Body><Lead> with HDLeadID HD-LAB-3001, PAT EXAMPLE, store 7001, 4PC BATHROOM.',
          ],
          expected: 'No key: 401. With key: lead HD-LAB-3001 saved, success answer to Home Depot.',
          observed: `No key: HTTP ${noKey.status}. With key: HTTP ${ok.status}, answer ${String(ok.json?.raw || JSON.stringify(ok.json)).replace(/\s+/g, ' ').slice(0, 260)}. Leads saved: ${leads.length}. Integration log: ${logs.map((l) => `${l.processing_status} "${l.error_message || ''}"`).join('; ')}.`,
          code: {
            says: 'parseXml returns { Root: { Root: {...} } }. hdLeadCreate looks for Body under the first Root, finds none, falls back to the whole object, and every field read comes back empty.',
            excerpts: [
              snip(t, HDC, /const root = parsed\['MI_LeadCreateSAM_oa_OB'\]/, 1, 3, 'Where hdLeadCreate expects the fields'),
              snip(t, HDXML, /export function parseXml/, 0, 10, 'XML reader'),
            ],
          },
          table: { title: 'Integration log', columns: [['hd_lead_id', 'HD lead ID'], ['processing_status', 'Status'], ['http_status', 'HTTP'], ['error_message', 'Error']], rows: logs.map((l) => t.pick(l, ['hd_lead_id', 'processing_status', 'http_status', 'error_message'])), highlight: ['error_message'] },
          where: `${HDXML}:${lineNo(t, HDXML, /export function parseXml/)}; ${HDC}:${lineNo(t, HDC, /const root = parsed/)}`,
          related: 'NEW-OPS-2, NEW-G3-5.',
        });
      },
    },

    // ------------------------------------------------------------------ L05
    {
      id: 'L05', area: 'Meta (Facebook) intake', title: 'Meta lead import checks its key and skips repeats, but saves leads even when Tub to Shower intake is switched off',
      plain: 'Facebook/Instagram lead forms are imported with a shared key. Repeats are skipped. Unlike the email and Home Depot routes, the import never checks the Lead Type Intake switches, so turning Tub to Shower off does not stop Meta leads.',
      why: 'When the business pauses a lead type (e.g. no installer capacity), Meta leads keep arriving and are assigned anyway.',
      see: 'Lead Type Intake: Tub to Shower is off. Leads page: META:900001 (CASEY EXAMPLE) is there anyway.',
      impact: "When the owner pauses a lead type (for example no installer capacity for Tub to Shower), Facebook/Instagram leads of that type still arrive and are assigned, so reps sell work the business cannot deliver.",
      reproduce: [
        "Log in as admin, go to Settings → Lead Type Intake and switch Tub to Shower off.",
        "(developer) POST a Meta lead (id 900001, CASEY EXAMPLE, Tub to Shower) to the Meta import function with the shared key.",
        "Open Leads: META:900001 (CASEY EXAMPLE) is there and assigned anyway.",
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const e = t.svc();
        const env = t.platform.env;
        const tts = (await e.LeadTypeIntakeControl.filter({ lead_type: 'Tub to Shower Conversion' })).find((c) => !c.store_number);
        await e.LeadTypeIntakeControl.update(tts.id, { enabled: false });
        const body = JSON.stringify({ meta_lead_id: '900001', full_name: 'CASEY EXAMPLE', email: 'casey.example@example.test', phone: '+1(555)010-0021', city: 'TESTVILLE', postal_code: 'A1A 1A1', region: 'Ontario', submitted_at: new Date().toISOString() });
        const call = async (key, header) => {
          env.setSecret('META_MAKE_IMPORT_KEY', key);
          try { return await rawCall(t, 'import-meta-lead', { body, headers: header ? { 'x-integration-key': header } : {} }); } finally { env.setSecret('META_MAKE_IMPORT_KEY', undefined); }
        };
        const K = 'lab-meta-key-not-real-19';
        const notSet = await call(undefined, K);
        const wrong = await call(K, 'wrong');
        const first = await call(K, K);
        const again = await call(K, K);
        const leads = await e.Lead.list();
        const ok = notSet.status === 503 && wrong.status === 401 && again.json?.duplicate === true && leads.length === 1;
        const savedWhileOff = leads.some((l) => l.booking_id === 'META:900001');
        return t.result({
          result: !ok ? t.YES : savedWhileOff ? t.CONFIRM : t.NO,
          steps: [
            'Lead Type Intake: Tub to Shower Conversion switched off.',
            'import-meta-lead is called with no import key configured, then with a wrong key.',
            'It is called twice with the right key (lab placeholder) and the same Meta lead 900001, CASEY EXAMPLE.',
          ],
          expected: '503 then 401; the second good call is reported as a duplicate. Since Tub to Shower is off, the lead should be held out like on the other intake routes (or the owner confirms Meta is meant to bypass the switch).',
          observed: `No key set: HTTP ${notSet.status}. Wrong key: HTTP ${wrong.status}. First: HTTP ${first.status} ${JSON.stringify(first.json)}. Second: HTTP ${again.status} ${JSON.stringify(again.json)}. Leads: ${leads.map((l) => `${l.booking_id} ${l.customer_name} type "${l.renovation_type}" rep "${l.assigned_to_email || '(none)'}"`).join('; ')}.`,
          code: {
            says: 'The import fixes the type to Tub to Shower Conversion and goes straight to assignment and saving; there is no call to isLeadTypeAllowed, which the email and Home Depot routes use.',
            excerpts: [
              snip(t, META, /const renovation = 'Tub to Shower Conversion'/, 2, 6, 'Fixed lead type, no intake check'),
              snip(t, GATE, /^\/\/ Lead Type intake controls/, 0, 3, 'The gate is meant for every intake route'),
            ],
          },
          table: { title: 'Lead saved while the type was off', columns: [['booking_id', 'Booking'], ['customer_name', 'Customer'], ['renovation_type', 'Type'], ['source', 'Source'], ['assigned_to_email', 'Rep']], rows: leads.map((l) => t.pick(l, ['booking_id', 'customer_name', 'renovation_type', 'source', 'assigned_to_email'])), highlight: ['renovation_type'] },
          where: `${META}:${lineNo(t, META, /const renovation = 'Tub to Shower Conversion'/)}`,
          related: 'New.',
          note: 'Lab artefact: the lead is unassigned because the nearest-store lookup needs OpenStreetMap, which is blocked in the lab (the test stores have no city in their address for the offline fallback).',
        });
      },
    },

    // ------------------------------------------------------------------ L06
    {
      id: 'L06', area: 'Assignment', title: 'A rep can claim only a lead they created themselves',
      plain: 'When a rep adds a lead by hand, it arrives unassigned and the app "claims" it for them. The claim is refused for another rep’s lead and for automated (Home Depot) leads.',
      why: 'Stops reps grabbing other reps\' or store leads by calling the claim directly.',
      see: 'Leads page: the lead rep1 created is assigned to Test Rep One; the automated lead keeps its assignment.',
      impact: "If this check regressed, any rep could take another rep's or a store's lead by calling the claim function, and commission would go to the wrong person. Here it works.",
      reproduce: [
        "Log in as a rep (rep1) and add a lead by hand on the Leads page.",
        "The lead shows as assigned to that rep straight away.",
        "(developer) As rep2, call claimLeadAssignment with that lead id: refused (403).",
        "Open the lead again: still assigned to rep1.",
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const rep1 = await t.userId('rep1@example.com');
        const own = await t.platform.env.clientFor({ id: rep1 }).entities.Lead.create({ customer_name: 'DREW EXAMPLE', phone: '+1(555)010-0031', store_number: '7001', status: 'New', source: 'Manual' });
        const ownRec = await t.get('Lead', own.id);
        const r0 = await t.call('claimLeadAssignment', { lead_id: own.id });
        const r2 = await t.callAs('rep2@example.com', 'claimLeadAssignment', { lead_id: own.id }, 'user');
        const auto = await newLead(t, { customer_name: 'HD AUTO EXAMPLE', assigned_to_email: 'rep.bc@example.com', assigned_to_name: 'Test Rep BC' });
        await t.setFields('Lead', auto.id, { created_by: 'service+lab@no-reply.example.test' });
        const r3 = await t.callAs('rep2@example.com', 'claimLeadAssignment', { lead_id: auto.id }, 'user');
        const r1 = await t.callAs('rep1@example.com', 'claimLeadAssignment', { lead_id: own.id }, 'user');
        const a = await t.get('Lead', own.id), b = await t.get('Lead', auto.id);
        const good = r0.status === 401 && r2.status === 403 && r3.status === 403 && r1.status === 200 && a.assigned_to_email === 'rep1@example.com' && a.assigned_at && b.assigned_to_email === 'rep.bc@example.com';
        return t.result({
          result: good ? t.NO : t.YES,
          steps: [
            `rep1 creates a lead (DREW EXAMPLE); its creator is recorded as "${ownRec.created_by}".`,
            'claimLeadAssignment is called with no sign-in, then by rep2 for rep1\'s lead.',
            'rep2 tries to claim an automated lead (created by the automation account, assigned to rep.bc).',
            'rep1 claims their own lead.',
          ],
          expected: 'No sign-in: 401. rep2: 403 both times, nothing changed. rep1: 200, lead assigned to rep1 with an assignment time.',
          observed: `No sign-in: ${r0.status}. rep2 on rep1's lead: ${r2.status}. rep2 on automated lead: ${r3.status}. rep1: ${r1.status} → assigned to ${a.assigned_to_email}, assigned_at ${a.assigned_at ? 'set' : 'empty'}. Automated lead still with ${b.assigned_to_email}.`,
          code: { says: 'The caller must be signed in and must be the lead\'s creator; only then is the lead assigned to them with the service role.', excerpts: [snip(t, CLAIM, /const creator = String\(lead\.created_by/, 0, 9, 'Creator check, then assign')] },
          where: `${CLAIM}:${lineNo(t, CLAIM, /const creator = String/)}`,
          related: 'No issue.',
          note: 'A lead with no recorded creator at all can be claimed by anyone with a login to the app, whatever their role (the check only runs when created_by is filled). On live, records made by automations carry the service account, so this only matters for old or imported records.',
        });
      },
    },

    // ------------------------------------------------------------------ L07
    {
      id: 'L07', area: 'Activity notes', title: 'A rep can read a colleague\'s private lead notes by asking for them together with one of their own leads',
      plain: 'A rep may read the notes on their own leads. When the app is asked for the notes of several leads at once, it checks only that ONE of them belongs to the rep, then hands over the notes of all of them.',
      why: 'Notes hold customer details, prices and internal remarks. Any rep who knows a colleague’s lead id (it appears in the page address) can read that lead’s history.',
      see: 'Not visible on a screen (the app’s pages never ask this way); the answer the app gave is shown below.',
      impact: "Any rep can read another rep's lead history (customer details, prices, internal remarks) if they know the lead id, which appears in links. That is a privacy leak inside the company.",
      reproduce: [
        "Log in as admin and add a private note to a lead assigned to rep2 (SAM EXAMPLE); note its lead id from the address bar.",
        "(developer) As rep1, call getLeadActivities with only SAM's lead id: refused (403).",
        "(developer) As rep1, call it again with [rep1's own lead id, SAM's lead id]: SAM's note is returned.",
      ],
      register: ['NEW-OPS-7'],
      async run(t) {
        const e = t.svc();
        const mine = await newLead(t, { customer_name: 'PAT EXAMPLE' });
        const theirs = await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two' });
        await e.LeadActivity.create({ lead_id: mine.id, type: 'note', title: 'Manager note', notes: 'Offer the spring promo', actor_email: 'manager.lab@example.test', actor_name: 'Lab Manager' });
        await e.LeadActivity.create({ lead_id: theirs.id, type: 'note', title: 'Private', notes: 'Customer budget 18k, gate code 4321', actor_email: 'rep2@example.com', actor_name: 'Test Rep Two' });
        const anon = await t.call('getLeadActivities', { lead_ids: [mine.id] });
        const onlyTheirs = await t.callAs('rep1@example.com', 'getLeadActivities', { lead_ids: [theirs.id] }, 'user');
        const own = await t.callAs('rep1@example.com', 'getLeadActivities', { lead_ids: [mine.id] }, 'user');
        const both = await t.callAs('rep1@example.com', 'getLeadActivities', { lead_ids: [mine.id, theirs.id] }, 'user');
        const leaked = (both.json?.items || []).filter((a) => a.lead_id === theirs.id);
        return t.result({
          result: leaked.length ? t.YES : t.NO,
          steps: [
            'rep1 owns PAT EXAMPLE (with a manager\'s note); rep2 owns SAM EXAMPLE (with rep2\'s private note).',
            'getLeadActivities is called with no sign-in; by rep1 for SAM only; by rep1 for PAT only; by rep1 for [PAT, SAM].',
          ],
          expected: 'No sign-in 401; SAM alone 403; PAT alone returns the manager\'s note; [PAT, SAM] returns only PAT\'s notes (or is refused).',
          observed: `No sign-in: ${anon.status}. SAM alone: ${onlyTheirs.status}. PAT alone: ${own.status}, ${(own.json?.items || []).length} note(s). [PAT, SAM]: ${both.status}, notes returned: ${(both.json?.items || []).map((a) => `"${a.notes}" (by ${a.actor_email})`).join('; ')}.`,
          code: { says: 'authorized = the rep is assigned to SOME of the requested leads; the notes are then read for ALL requested ids.', excerpts: [snip(t, ACTS, /let authorized = isElevated/, 0, 10, 'One owned lead unlocks all')] },
          table: { title: 'Notes rep1 received', columns: [['customer', 'Lead'], ['notes', 'Note'], ['actor_email', 'Written by']], rows: (both.json?.items || []).map((a) => ({ customer: a.lead_id === mine.id ? 'PAT EXAMPLE (rep1)' : 'SAM EXAMPLE (rep2)', notes: a.notes, actor_email: a.actor_email })), highlight: ['customer'] },
          where: `${ACTS}:${lineNo(t, ACTS, /let authorized = isElevated/)}-${lineNo(t, ACTS, /lead_id: \{ \$in: leadIds \}/)}`,
          related: 'NEW-OPS-7.',
        });
      },
    },

    // ------------------------------------------------------------------ L08
    {
      id: 'L08', area: 'Assignment', title: 'Anyone on the internet who knows the app’s address — no login needed — can get a copy of a lead’s customer details, if they know its id, by naming themselves as the person who assigned it',
      plain: 'The "lead reassigned" email goes to the new rep and is copied to whoever the request says made the change. The app has no login check, so anyone on the internet who knows the app’s address — no login needed (not a staff member, not a customer — any stranger) — can send a hand-made request with a lead id, name themselves and receive the customer\'s name, phone, email and address.',
      why: 'Customer personal data leaks outside the company, and the email comes from the company address.',
      see: 'Email Logs: "New Lead Assigned: PAT EXAMPLE" to rep2, copied to outsider@example.test (the stranger’s address).',
      impact: "Anyone on the internet who knows the app’s address — no login needed — who also knows a lead id can get the customer's name, phone, email and address sent to their own mailbox, from the company's address. That is a privacy breach the business would have to report.",
      reproduce: [
        "(developer) Without signing in, call notifyLeadReassigned for lead PAT EXAMPLE, new rep rep2, and \"assigned by\" outsider@example.test.",
        "Log in as admin and open Email Logs.",
        "Find \"New Lead Assigned: PAT EXAMPLE\": it was sent to rep2 and copied to outsider@example.test, with the customer's details in the body.",
      ],
      register: [],
      severity: 'High',
      async run(t) {
        const lead = await newLead(t, { assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two', booking_id: 'HD-LAB-4001', notes: 'Side door, dog on site' });
        const mm = mailMark(t);
        const stale = await withResendKey(t, () => t.call('notifyLeadReassigned', { lead_id: lead.id, assigned_to_email: 'rep1@example.com', assigned_by_email: 'outsider@example.test' }));
        const self = await withResendKey(t, () => t.call('notifyLeadReassigned', { lead_id: lead.id, assigned_to_email: 'rep2@example.com', assigned_by_email: 'rep2@example.com' }));
        const r = await withResendKey(t, () => t.call('notifyLeadReassigned', { lead_id: lead.id, assigned_to_email: 'rep2@example.com', assigned_by_email: 'outsider@example.test' }));
        const mails = mailsSince(t, mm);
        const toOut = mails.filter((x) => [...x.to, ...x.cc].includes('outsider@example.test'));
        const html = toOut[0]?.html || '';
        const hasPhone = html.includes('+1(555)010-0001'), hasAddr = html.includes('1 EXAMPLE STREET');
        const after = await t.get('Lead', lead.id);
        return t.result({
          result: toOut.length && r.status === 200 ? t.YES : t.NO,
          steps: [
            'Lead PAT EXAMPLE is assigned to rep2.',
            'With no sign-in, notifyLeadReassigned is called saying the lead went to rep1 (it did not), then as a self-assignment by rep2, then saying rep2 was assigned "by outsider@example.test".',
          ],
          expected: 'The call is refused without sign-in, and the "assigned by" person is taken from the signed-in account, never from the request.',
          observed: `Wrong assignee: ${JSON.stringify(stale.json)}. Self-assignment: ${JSON.stringify(self.json)}. Outsider call: HTTP ${r.status} ${JSON.stringify(r.json)}. Emails: ${mails.map((x) => `"${x.subject}" to ${x.to.join(', ')} cc ${x.cc.join(', ') || '-'} reply-to ${x.reply_to || '-'}`).join('; ') || 'none'}. The outsider's copy contains the phone: ${hasPhone ? 'yes' : 'no'}, the address: ${hasAddr ? 'yes' : 'no'}. Lead assigned_at was reset to ${after.assigned_at ? 'now' : '(empty)'}.`,
          code: {
            says: 'No sign-in check. assigned_by_email comes from the request and is put in the CC list and reply-to; the lead\'s customer fields are written into the email.',
            excerpts: [
              snip(t, REASSIGN, /const \{ lead_id, assigned_to_email, assigned_to_name, assigned_by_email \}/, 2, 2, 'Everything comes from the request'),
              snip(t, REASSIGN, /const cc = Array\.from\(new Set\(\[/, 0, 4, 'Caller-supplied address copied'),
            ],
          },
          where: `${REASSIGN}:${lineNo(t, REASSIGN, /const \{ lead_id, assigned_to_email/)},${lineNo(t, REASSIGN, /const cc = Array\.from/)}`,
          related: 'New: the same missing caller check as the activity email (L09), in a different function.',
          note: 'The two guards work: a call naming a rep who is not the current assignee is skipped, and a self-assignment is skipped.',
        });
      },
    },

    // ------------------------------------------------------------------ L09
    {
      id: 'L09', area: 'Activity notes', title: 'Anyone on the internet who knows the app’s address — no login needed — can send company-branded email, using a lead id,, with their own links, to any address',
      plain: 'The "new activity on lead" email can be triggered by anyone on the internet who knows the app’s address — no login needed — with a hand-made request (no screen does this). That person chooses who supposedly wrote it, what it says and who is "@mentioned". Any outside address can be mentioned and gets the email from noreply@tricoast-os.com, and links typed into the text arrive as real, clickable links.',
      why: 'Anyone on the internet who knows the app’s address — no login needed — can send convincing phishing from the company domain to customers or staff, appearing to come from a named rep.',
      see: 'Email Logs: "New activity on lead — PAT EXAMPLE" to rep1 and to victim@example.test, with replies going to rep2. The bell shows a notification for rep1.',
      impact: "Anyone on the internet who knows the app’s address — no login needed — can send real company-branded email, with their own links, to customers or staff, appearing to come from a named rep. This is a ready-made phishing tool on the company domain.",
      reproduce: [
        "(developer) Without signing in, call notifyLeadActivity for lead PAT EXAMPLE with actor rep2, notes containing a link to https://phish.example.test/sign, and mentioned_emails victim@example.test.",
        "Log in as admin and open Email Logs.",
        "Find \"New activity on lead — PAT EXAMPLE\" sent to victim@example.test with reply-to rep2 and a clickable link.",
        "The bell for rep1 also shows the fake activity.",
      ],
      register: ['NEW-N3','NEW-SEND-6'],
      async run(t) {
        const lead = await newLead(t);
        const mm = mailMark(t);
        const link = '<a href="https://phish.example.test/sign">Open the signed contract</a>';
        const r = await withResendKey(t, () => t.call('notifyLeadActivity', { lead_id: lead.id, actor_email: 'rep2@example.com', actor_name: 'Test Rep Two', activity_type: 'note', title: 'Contract ready', notes: `Please review: ${link}`, mentioned_emails: ['victim@example.test'] }));
        const mails = mailsSince(t, mm);
        const victim = mails.find((x) => x.to.includes('victim@example.test'));
        const notes = await t.svc().Notification.list();
        return t.result({
          result: r.status === 200 && victim ? t.YES : t.NO,
          steps: [
            'Lead PAT EXAMPLE is assigned to rep1.',
            `With no sign-in, notifyLeadActivity is called as "Test Rep Two" <rep2@example.com>, notes "Please review: ${link}", mentioning victim@example.test.`,
          ],
          expected: 'Refused without sign-in; the author comes from the signed-in account; only staff can be mentioned; text is escaped.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Emails: ${mails.map((x) => `"${x.subject}" to ${x.to.join(', ')} cc ${x.cc.join(', ') || '-'} reply-to ${x.reply_to || '-'}`).join('; ')}. Live link inside the victim's email: ${victim?.html.includes('href="https://phish.example.test/sign"') ? 'yes' : 'no'}. In-app notifications: ${notes.map((n) => `${n.user_email}: "${n.message}"`).join('; ')}.`,
          code: {
            says: 'No sign-in check; actor, notes and mentions come from the request. esc() replaces each character with itself, so the HTML link goes into the email as is.',
            excerpts: [
              snip(t, ACTNOTE, /function esc\(v: any\)/, 0, 7, 'esc() does nothing'),
              snip(t, ACTNOTE, /const mentioned = Array\.isArray\(mentioned_emails\)/, 0, 5, 'Any address can be mentioned'),
            ],
          },
          where: `${ACTNOTE}:${lineNo(t, ACTNOTE, /function esc/)},${lineNo(t, ACTNOTE, /const mentioned = Array/)}`,
          related: 'NEW-N3, S20.',
        });
      },
    },

    // ------------------------------------------------------------------ L10
    {
      id: 'L10', area: 'Follow-up', title: 'Logging a call moves a New lead to In Progress, but logging a text message does not',
      plain: 'When a call, email or follow-up is logged on a New lead, an automation moves it to In Progress. The status-change code is written to count a text message too, but the automation is set to start only for calls, emails and follow-ups, so a lead followed up by text stays New.',
      why: 'A lead the rep has texted still looks untouched: it keeps triggering the "stuck in New" reminders (L11, L12) and skews the uncalled reports.',
      see: 'Leads page: PAT EXAMPLE is In Progress; SAM EXAMPLE (texted) is still New.',
      impact: "A lead the rep followed up by text still looks untouched: it keeps triggering \"stuck in New\" reminders and shows up in uncalled reports, wasting manager and rep time.",
      reproduce: [
        "Log in as a rep and open a New lead (SAM EXAMPLE).",
        "Log a text message on it.",
        "Open another New lead (PAT EXAMPLE) and log a phone call.",
        "Back on Leads: PAT is In Progress, SAM is still New.",
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const e = t.svc();
        const wf = t.workflow('Auto-Progress Lead on Interaction');
        const condHas = (type) => new RegExp(`type == \\\\?"${type}\\\\?"`).test(wf.condition || '');
        const a = await newLead(t, { customer_name: 'PAT EXAMPLE' });
        const b = await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test' });
        const c = await newLead(t, { customer_name: 'JO EXAMPLE', email: 'jo.example@example.test' });
        const actA = await e.LeadActivity.create({ lead_id: a.id, type: 'phone_call', title: 'Called', actor_email: 'rep1@example.com' });
        const actB = await e.LeadActivity.create({ lead_id: b.id, type: 'text', title: 'Texted', actor_email: 'rep1@example.com' });
        const actC = await e.LeadActivity.create({ lead_id: c.id, type: 'note', title: 'Note', actor_email: 'rep1@example.com' });
        const runs = [];
        for (const [act, type] of [[actA, 'phone_call'], [actB, 'text'], [actC, 'note']]) {
          if (condHas(type)) runs.push([type, (await t.fire('Auto-Progress Lead on Interaction', { type: 'create', data: act })).runs[0]?.json]);
          else runs.push([type, 'automation not started (condition false)']);
        }
        const direct = await t.call('autoProgressLead', { lead_id: 'no-such-lead-x', type: 'text' });
        const [la, lb, lc] = [await t.get('Lead', a.id), await t.get('Lead', b.id), await t.get('Lead', c.id)];
        const fnTypes = (t.codeAt(PROGRESS, lineNo(t, PROGRESS, /const interactionTypes/), lineNo(t, PROGRESS, /const interactionTypes/)).text.match(/'(\w+)'/g) || []).join(', ');
        return t.result({
          result: la.status === 'In Progress' && lb.status === 'New' && !condHas('text') ? t.CONFIRM : la.status !== 'In Progress' ? t.YES : t.NO,
          steps: [
            'Three New leads; a phone call is logged on PAT, a text on SAM, a note on JO.',
            `The automation's condition is checked for each (it reads: ${wf.condition}); where it is true the automation is fired.`,
          ],
          expected: 'Every interaction the function counts (call, text, email, follow-up) moves the lead to In Progress; a plain note does not.',
          observed: `Runs: ${runs.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ')}. Statuses after: PAT ${la.status}, SAM ${lb.status}, JO ${lc.status}. The function itself accepts: ${fnTypes}. Unknown lead id: ${JSON.stringify(direct.json)}.`,
          code: {
            says: 'The function treats phone_call, text, email and follow_up as interactions; the automation only starts for phone_call, email and follow_up, so "text" never reaches it.',
            excerpts: [snip(t, PROGRESS, /const interactionTypes/, 0, 4, 'Function: text counts'), snip(t, wf.file, /"condition"/, 0, 0, 'Automation: text missing')],
          },
          where: `${wf.file}:${lineNo(t, wf.file, /"condition"/)}; ${PROGRESS}:${lineNo(t, PROGRESS, /const interactionTypes/)}`,
          related: 'New.',
          note: 'The function has no login check; anyone on the internet who knows the app’s address — no login needed — can move a New lead to In Progress with a lead id (low impact).',
        });
      },
    },

    // ------------------------------------------------------------------ L11
    {
      id: 'L11', area: 'Reminders', title: 'The 24-hour follow-up nudge reaches the right rep once, but anyone on the internet who knows the app’s address — no login needed — can list waiting leads',
      plain: 'Each day reps get one reminder per lead still New 24 hours after it was assigned. Anyone on the internet who knows the app’s address — no login needed — can ask the same reminder job, by a hand-made request, for a "trial run" and get back the list of those leads with customer names and rep emails.',
      why: 'Anyone on the internet who knows the app’s address — no login needed — can see who the new customers are and which rep has them, and can trigger the reminder emails at will.',
      see: 'Email Logs: one "Reminder: Follow up with PAT EXAMPLE" to rep1; running it again sends nothing.',
      impact: "Anyone on the internet who knows the app’s address — no login needed — can list new customers' names and which rep has them, and can trigger the reminder emails at will. The nudge itself works.",
      reproduce: [
        "(developer) Without signing in, call notifyLeadNudge with {dry_run: true}: it answers with leads, customer names and rep emails.",
        "(developer) Run the \"Lead Assignment Nudge (Daily)\" automation twice.",
        "Log in as admin, open Email Logs: one \"Reminder: Follow up with PAT EXAMPLE\" to rep1 and nothing more on the second run.",
      ],
      register: ['NEW-N1'],
      async run(t) {
        const a = await newLead(t, { customer_name: 'PAT EXAMPLE', assigned_at: hoursAgo(30) });
        await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two', assigned_at: hoursAgo(2) });
        await newLead(t, { customer_name: 'JO EXAMPLE', email: 'jo.example@example.test', status: 'In Progress', assigned_at: hoursAgo(72) });
        await newLead(t, { customer_name: 'MO EXAMPLE', email: 'mo.example@example.test', assigned_to_email: '', assigned_to_name: '', assigned_at: hoursAgo(72) });
        const dry = await t.call('notifyLeadNudge', { dry_run: true });
        const mm = mailMark(t);
        const run1 = await withResendKey(t, () => t.fire('Lead Assignment Nudge (Daily)', {}));
        const sent1 = mailsSince(t, mm);
        const mm2 = mailMark(t);
        const run2 = await withResendKey(t, () => t.fire('Lead Assignment Nudge (Daily)', {}));
        const sent2 = mailsSince(t, mm2);
        const la = await t.get('Lead', a.id);
        const logicOk = sent1.length === 1 && sent1[0].to.includes('rep1@example.com') && sent2.length === 0 && la.lead_nudge_sent_at;
        const exposed = dry.status === 200 && (dry.json?.candidates || []).some((c) => c.customer_name);
        return t.result({
          result: exposed || !logicOk ? t.YES : t.NO,
          steps: [
            'Leads: PAT (New, rep1, assigned 30 h ago); SAM (New, rep2, 2 h ago); JO (In Progress, 72 h); MO (New, unassigned, 72 h).',
            'notifyLeadNudge is called with no sign-in and {dry_run: true}.',
            'The daily automation "Lead Assignment Nudge (Daily)" is fired (scheduled; no condition), then fired again.',
          ],
          expected: 'Dry run refused when there is no login. First run: one email to rep1 about PAT; PAT marked as nudged. Second run: nothing.',
          observed: `Dry run without sign-in: HTTP ${dry.status}, ${JSON.stringify(dry.json?.candidates || dry.json)}. Run 1: ${JSON.stringify(run1.runs[0]?.json)}; emails: ${sent1.map((x) => `"${x.subject}" to ${x.to.join(', ')}`).join('; ') || 'none'}. Run 2: ${JSON.stringify(run2.runs[0]?.json)}; emails ${sent2.length}. PAT lead_nudge_sent_at ${la.lead_nudge_sent_at ? 'set' : 'empty'}.`,
          code: {
            says: 'No caller check at all; dry_run returns the candidate list. The nudge logic (New, assigned, older than 24 h, not yet nudged) is correct.',
            excerpts: [snip(t, NUDGE, /const dryRun = !!payload\.dry_run/, 0, 29, 'Candidates and the open dry run')],
          },
          where: `${NUDGE}:${lineNo(t, NUDGE, /export default async function/)}-${lineNo(t, NUDGE, /dry_run: true,/) + 10}`,
          related: 'NEW-N1. Nudge logic: No issue.',
        });
      },
    },

    // ------------------------------------------------------------------ L12
    {
      id: 'L12', area: 'Reminders', title: 'Stale-lead alerts: managers hear about leads New for 5+ days, reps about leads untouched for 48 h / 3 days, and the switch in Notification Rules works',
      plain: 'Two daily checks. One emails sales managers a list of leads still New after 5 days. The other emails each rep their leads not updated for 48 hours (and a stronger one after 3 days). Both obey Notification Rules.',
      why: 'These are the safety net that stops leads being forgotten.',
      see: 'Email Logs: one "Stuck in New" alert to the sales manager; "Overdue (3+ days)" to rep1 and "Follow-Up (48h)" to rep2.',
      impact: "If these alerts regressed, leads would sit untouched for days without managers or reps knowing, and customers would go to a competitor. Here they work and obey Notification Rules.",
      reproduce: [
        "Have a lead that has been New for 6 days and one In Progress lead not updated for 4 days.",
        "(developer) Run the \"Stale New Lead Alert (Daily)\" and \"Stale Lead Reminder\" automations (they are scheduled).",
        "Log in as admin, open Email Logs: one \"Stuck in New\" alert to the sales manager and \"Overdue (3+ days)\" to the rep.",
        "Switch the stale_new_lead rule off in Settings → Notification Rules and run it again: no alert.",
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        await t.user('manager.lab@example.test', 'sales_manager', { full_name: 'Lab Sales Manager', region: 'Ontario' });
        const old = await newLead(t, { customer_name: 'PAT EXAMPLE' });
        const fresh = await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test' });
        const r3 = await newLead(t, { customer_name: 'JO EXAMPLE', email: 'jo.example@example.test', status: 'In Progress' });
        const r48 = await newLead(t, { customer_name: 'KIM EXAMPLE', email: 'kim.example@example.test', status: 'In Progress', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two' });
        const sold = await newLead(t, { customer_name: 'LEE EXAMPLE', email: 'lee.example@example.test', status: 'Sold' });
        await t.setFields('Lead', old.id, { created_date: hoursAgo(6 * 24), updated_date: hoursAgo(12) });
        await t.setFields('Lead', fresh.id, { created_date: hoursAgo(2 * 24), updated_date: hoursAgo(1) });
        await t.setFields('Lead', r3.id, { updated_date: hoursAgo(4 * 24) });
        await t.setFields('Lead', r48.id, { updated_date: hoursAgo(50) });
        await t.setFields('Lead', sold.id, { updated_date: hoursAgo(20 * 24) });
        const m1 = await t.mark();
        const mm = mailMark(t);
        const s1 = await t.fire('Stale New Lead Alert (Daily)', {});
        const sentStale = realEmails((await t.since(m1)).emails);
        const html = mailsSince(t, mm)[0]?.html || '';
        const rule = await e.NotificationRule.create({ notification_key: 'stale_new_lead', enabled: false, enabled_roles: ['sales_manager'] });
        const m2 = await t.mark();
        const s2 = await t.fire('Stale New Lead Alert (Daily)', {});
        const sentOff = realEmails((await t.since(m2)).emails);
        await e.NotificationRule.delete(rule.id);
        const m3 = await t.mark();
        const s3 = await t.fire('Stale Lead Reminder', {});
        const sentReps = realEmails((await t.since(m3)).emails);
        const dow = new Date().getDay();
        const repMails = sentReps.filter((x) => /@example\.com$/.test(toList(x.to)[0] || ''));
        const ok = sentStale.length === 1 && toList(sentStale[0].to)[0] === 'manager.lab@example.test' && html.includes('PAT EXAMPLE') && !html.includes('SAM EXAMPLE')
          && sentOff.length === 0
          && repMails.some((x) => toList(x.to).includes('rep1@example.com') && /Overdue \(3\+ days\)/.test(x.subject))
          && repMails.some((x) => toList(x.to).includes('rep2@example.com') && /\(48h\)/.test(x.subject));
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Leads: PAT New for 6 days; SAM New for 2 days; JO In Progress (rep1) not updated for 4 days; KIM In Progress (rep2) not updated for 50 h; LEE Sold, untouched 20 days. A sales manager exists.',
            '"Stale New Lead Alert (Daily)" is fired; then again with its Notification Rule switched off.',
            '"Stale Lead Reminder" (scheduled Mon and Fri) is fired.',
          ],
          expected: 'Manager gets one alert listing PAT only; nothing when the rule is off. rep1 gets the 3-day email (JO), rep2 the 48 h email (KIM); the Sold lead is ignored.',
          observed: `Stale New alert: ${JSON.stringify(s1.runs[0]?.json)}; emails: ${fmtEmails(sentStale)}; lists PAT: ${html.includes('PAT EXAMPLE') ? 'yes' : 'no'}, SAM: ${html.includes('SAM EXAMPLE') ? 'yes' : 'no'}. With rule off: ${JSON.stringify(s2.runs[0]?.json)}, emails ${sentOff.length}. Stale Lead Reminder: ${JSON.stringify(s3.runs[0]?.json)}; rep emails: ${fmtEmails(repMails)}. Manager roll-up: only on Monday/Friday (today is day ${dow}); sent ${s3.runs[0]?.json?.managers_sent ?? 0}.`,
          code: {
            says: 'Stale New: status New and created more than 5 days ago. Stale reminder: any open, assigned lead not updated for 48 h, split at 3 days; Lost/Sold/No Opportunity skipped. Both pass recipients through the Notification Rules filter.',
            excerpts: [snip(t, STALE_NEW, /const staleLeads = newLeads\.filter/, 0, 3, 'Stale New rule'), snip(t, STALE, /const eligible = leads\.filter/, 0, 4, 'Stale reminder rule')],
          },
          where: `${STALE_NEW}:${lineNo(t, STALE_NEW, /const staleLeads/)}; ${STALE}:${lineNo(t, STALE, /const eligible = leads/)}`,
          related: 'No issue.',
          note: 'The alert text says "no activity", but the check only looks at status New and the creation date; a lead with calls logged but still New is listed too. Customer names go into the alert HTML unescaped (S20).',
        });
      },
    },

    // ------------------------------------------------------------------ L13
    {
      id: 'L13', area: 'Reminders', title: 'The monthly lead clean-up email cannot be switched off: a disabled Notification Rule is ignored',
      plain: 'On the 10th each sales consultant with open leads gets a count of them by status. If the rule for this reminder is switched off, the rule lets nobody through, and the app reads "nobody" as "rule not set up" and sends to every consultant anyway. The rule is also missing from the Notification Rules page, so an admin cannot even try.',
      why: 'The owner has no way to stop or pause this email.',
      see: 'Email Logs: "Monthly Reminder: Clean Up Your Lead Flow" to rep1 and rep.bc, both before and after the rule is disabled.',
      impact: "The owner cannot stop or pause the monthly clean-up email: it goes to every consultant with open leads even after the rule is switched off. Staff get mail the business asked to stop.",
      reproduce: [
        "Give rep1 and rep.bc some open leads.",
        "(developer) Add a Notification Rule lead_cleanup_reminder with enabled = false (the Settings page does not offer it).",
        "(developer) Run the \"Monthly Lead Cleanup Reminder\" automation (scheduled for the 10th).",
        "Log in as admin, open Email Logs: \"Monthly Reminder: Clean Up Your Lead Flow\" still went to rep1 and rep.bc.",
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const e = t.svc();
        await newLead(t, { customer_name: 'PAT EXAMPLE', status: 'New' });
        await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', status: 'In Progress' });
        await newLead(t, { customer_name: 'LEE EXAMPLE', email: 'lee.example@example.test', status: 'Sold' });
        await newLead(t, { customer_name: 'JO EXAMPLE', email: 'jo.example@example.test', status: 'On Hold', region: 'British Columbia', store_number: '7002', assigned_to_email: 'rep.bc@example.com', assigned_to_name: 'Test Rep BC' });
        const m1 = await t.mark();
        const r1 = await t.fire('Monthly Lead Cleanup Reminder', {});
        const sent1 = realEmails((await t.since(m1)).emails);
        await e.NotificationRule.create({ notification_key: 'lead_cleanup_reminder', enabled: false, enabled_roles: [] });
        const m2 = await t.mark();
        const r2 = await t.fire('Monthly Lead Cleanup Reminder', {});
        const sent2 = realEmails((await t.since(m2)).emails);
        const inUi = t.findLines('src/components/settings/NotificationRulesSettings.jsx', /lead_cleanup_reminder/).length;
        const firstOk = sent1.length === 2 && sent1.some((x) => toList(x.to).includes('rep1@example.com') && /\(2 open leads\)/.test(x.subject));
        return t.result({
          result: !firstOk ? t.YES : sent2.length ? t.YES : t.NO,
          steps: [
            'rep1 has New, In Progress and Sold leads; rep.bc has one On Hold lead; rep2 has none.',
            '"Monthly Lead Cleanup Reminder" is fired (scheduled for the 10th).',
            'A Notification Rule "lead_cleanup_reminder" with enabled = false is added and the automation is fired again.',
          ],
          expected: 'First run: rep1 (2 open leads) and rep.bc (1), not rep2. Second run: no emails.',
          observed: `Run 1: ${JSON.stringify(r1.runs[0]?.json?.results || r1.runs[0]?.json)}; emails: ${fmtEmails(sent1)}. Run 2 (rule disabled): emails: ${fmtEmails(sent2)}. The rule key appears on the Notification Rules page: ${inUi ? 'yes' : 'no'}.`,
          code: {
            says: 'The rule filter returns nobody when the rule is disabled; the code then falls back to all consultants.',
            excerpts: [snip(t, CLEANUP, /let eligibleReps;/, 0, 9, 'Disabled rule overridden')],
          },
          where: `${CLEANUP}:${lineNo(t, CLEANUP, /eligibleReps = reps; \/\/ rule not configured/)}`,
          related: 'New.',
          note: 'The email is sent through the signed-in user\'s client (base44.integrations), not the service role; it worked when fired without a user here. Whether Base44 allows that from a scheduled automation is a live check.',
        });
      },
    },

    // ------------------------------------------------------------------ L14
    {
      id: 'L14', area: 'Duplicates', title: 'The daily duplicate-client alert finds the same phone written two ways and goes only to data admins',
      plain: 'Every morning data admins get a list of leads that look like the same client (same email, phone or address). Phone numbers are compared by digits only; generic Home Depot inboxes are ignored.',
      why: 'Duplicate clients mean two reps calling the same person; data admins clean them up.',
      see: 'Email Logs: "1 Duplicate Client Group Need Review" to data.admin@example.test only.',
      impact: "If this regressed, duplicate clients would go unnoticed and two reps could call the same person, or the alert could go to staff who should not see it. Here it works.",
      reproduce: [
        "Create two leads with the same phone written two ways (+1(555)010-0003 and 555-010-0003) and a third sharing only info@homedepot.com.",
        "(developer) Run the \"Duplicate Leads Alert (Daily)\" automation.",
        "Log in as admin, open Email Logs: one \"1 Duplicate Client Group Need Review\" to the data admin only.",
      ],
      register: [],
      async run(t) {
        await t.user('data.admin@example.test', 'data_admin', { full_name: 'Lab Data Admin' });
        await newLead(t, { customer_name: 'PAT EXAMPLE', email: 'info@homedepot.com', phone: '+1(555)010-0003', address: '1 EXAMPLE STREET' });
        await newLead(t, { customer_name: 'P EXAMPLE', email: 'p.example@example.test', phone: '555-010-0003', address: '9 OTHER ROAD', assigned_to_email: 'rep2@example.com' });
        await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'info@homedepot.com', phone: '+1(555)010-0004', address: '5 SECOND AVENUE' });
        const m = await t.mark();
        const r = await t.fire('Duplicate Leads Alert (Daily)', {});
        const sent = realEmails((await t.since(m)).emails);
        const j = r.runs[0]?.json || {};
        const ok = j.group_count === 1 && sent.length === 1 && toList(sent[0].to)[0] === 'data.admin@example.test';
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'PAT EXAMPLE (+1(555)010-0003, email info@homedepot.com) and P EXAMPLE (555-010-0003) are the same phone; SAM EXAMPLE shares only the generic email info@homedepot.com with PAT.',
            'A data admin exists; reps are role user.',
            '"Duplicate Leads Alert (Daily)" is fired.',
          ],
          expected: 'One group (same phone), emailed to the data admin only; the generic email does not group PAT with SAM.',
          observed: `${JSON.stringify(j)}. Emails: ${fmtEmails(sent)}.`,
          code: { says: 'Leads are grouped by digits of the phone, by email unless it is a generic inbox, and by an address fingerprint; only data_admin users are emailed.', excerpts: [snip(t, DUPES, /const dataAdmins = allUsers\.filter/, 1, 1, 'Recipients: data admins only')] },
          where: `${DUPES}:${lineNo(t, DUPES, /const groups = findDuplicateClientGroups/)}`,
          related: 'No issue.',
          note: 'This function\'s escapeHtml() also replaces characters with themselves (S20); customer names go into the email unescaped.',
        });
      },
    },

    // ------------------------------------------------------------------ L15
    {
      id: 'L15', area: 'Assignment', title: 'A stranger could add themselves to a store’s reps and get its leads',
      plain: 'Leave cover adds a covering rep to the on-leave rep\'s stores, and a daily job removes them after the end date. The add function has no login check, so anyone on the internet who knows the app’s address — no login needed (not a staff member, not a customer — any stranger) — can send it a hand-made request and put any email address in a store’s rep pool. A cover saved without an end date stays forever.',
      why: 'New store leads (customer details) are then routed and emailed to that address; forgotten covers keep splitting a store\'s leads.',
      see: 'Store Catalog, store 7001: representative emails include outsider@example.test (the stranger’s address) until the revert, and cover.rep@example.test stays.',
      impact: "Anyone on the internet who knows the app’s address — no login needed — can add their own email to a store's rep list; new store leads with customer details are then routed and emailed to them. Covers saved with no end date are never removed and keep splitting a store's leads.",
      reproduce: [
        "(developer) Without signing in, call assignLeaveCoverage to add outsider@example.test as cover for store 7001.",
        "Log in as admin, open Store Catalog, store 7001: outsider@example.test is now in the representative emails.",
        "Add a cover for cover.rep@example.test with no end date.",
        "(developer) Run \"Revert Leave Coverage (Daily)\": cover.rep@example.test stays on the store.",
      ],
      register: ['S8'],
      async run(t) {
        const e = t.svc();
        const r = await t.call('assignLeaveCoverage', { rep_email: 'rep1@example.com', coverage_end_date: day(7), store_coverage: [{ store_number: '7001', covering_rep_email: 'outsider@example.test' }] });
        const after1 = (await e.StoreCatalog.filter({ store_number: '7001' }))[0];
        await t.callAs('admin.lab@example.test', 'assignLeaveCoverage', { rep_email: 'rep1@example.com', store_coverage: [{ store_number: '7001', covering_rep_email: 'cover.rep@example.test', covering_rep_name: 'Lab Cover Rep' }] }, 'admin');
        const st = (await e.StoreCatalog.filter({ store_number: '7001' }))[0];
        // The leave ends: back-date the outsider's end date to yesterday, then run the daily revert.
        await e.StoreCatalog.update(st.id, { leave_coverage_added_reps: st.leave_coverage_added_reps.map((x) => (x.covering_rep_email === 'outsider@example.test' ? { ...x, leave_end_date: day(-1) } : x)) });
        const rv = await t.fire('Revert Leave Coverage (Daily)', {});
        const after2 = (await e.StoreCatalog.filter({ store_number: '7001' }))[0];
        const added = toList(after1.representative_emails).includes('outsider@example.test');
        const rows = [['after outsider call', after1], ['after revert', after2]].map(([k, s]) => ({ when: k, reps: toList(s.representative_emails).join(', '), covers: toList(s.leave_coverage_added_reps).map((x) => `${x.covering_rep_email} until ${x.leave_end_date || '(no end)'}`).join('; ') }));
        return t.result({
          result: added ? t.YES : t.NO,
          steps: [
            `With no sign-in, assignLeaveCoverage is called: rep1 on leave until ${day(7)}, store 7001 covered by outsider@example.test.`,
            'An admin adds a second cover for store 7001, cover.rep@example.test, without an end date.',
            'The end date of the stranger’s cover (outsider@example.test) is moved to yesterday and "Revert Leave Coverage (Daily)" is fired.',
          ],
          expected: 'The call with no login is refused. After the revert the expired cover is gone; covers without an end date are refused or flagged.',
          observed: `Outsider call: HTTP ${r.status} ${JSON.stringify(r.json)}. Store 7001 reps after it: ${toList(after1.representative_emails).join(', ')}. Revert: ${JSON.stringify(rv.runs[0]?.json)}. After revert: reps ${toList(after2.representative_emails).join(', ')}.`,
          code: {
            says: 'No sign-in or role check; the store pool is rewritten from the request. The revert only removes entries whose leave_end_date has passed; an entry with no date never expires.',
            excerpts: [snip(t, COVER, /const rep_email = body\?\.rep_email/, 0, 4, 'Input taken as is, no caller check'), snip(t, REVERT, /const isExpired = /, 0, 0, 'No end date = never expires')],
          },
          table: { title: 'Store 7001 rep pool', columns: [['when', 'When'], ['reps', 'Representative emails'], ['covers', 'Leave covers']], rows, highlight: ['reps'] },
          where: `${COVER}:${lineNo(t, COVER, /const rep_email = body/)},${lineNo(t, COVER, /StoreCatalog\.update/)}; ${REVERT}:${lineNo(t, REVERT, /const isExpired/)}`,
          related: 'S8 (outsider). No end date: New.',
        });
      },
    },

    // ------------------------------------------------------------------ L16
    {
      id: 'L16', area: 'Access to lead data', title: 'Anyone on the internet who knows the app’s address — no login needed — can read any rep’s commission rate and price settings; the uncalled-leads report is correctly limited to sales managers, admins and data admins',
      plain: 'The Quote Builder looks up a rep\'s pay and pricing settings through a function that has no login check. The "leads not called by the AI" report, by contrast, refuses reps and requests with no login; only a sales manager, an admin or a data admin gets it.',
      why: 'Commission rates and price mark-ups are confidential; anyone on the internet who knows the app’s address — no login needed — can read them for any rep’s email.',
      see: 'Not visible in a screen; the function answers below.',
      impact: "Anyone with the app address can read any rep's commission rate and price mark-up by guessing their email. That is confidential pay and pricing data; the uncalled-leads report is correctly limited.",
      reproduce: [
        "(developer) Without signing in, call getRepConfig with email rep1@example.com.",
        "The answer contains rep1's commission rate (0.09) and price adjustment (12 %).",
        "(developer) Call getUncalledLeadsReport without signing in and as rep2: both refused; as a sales manager: a list.",
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await t.user('rep1@example.com', 'user', { commission_rate: 0.09, service_price_adjustment_pct: 12, requires_quote_approval: true });
        const cfg = await t.call('getRepConfig', { email: 'rep1@example.com' });
        await newLead(t, { customer_name: 'PAT EXAMPLE', phone: '' });
        await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', assigned_to_email: '', assigned_to_name: '' });
        await newLead(t, { customer_name: 'JO EXAMPLE', email: 'jo.example@example.test', phone: '+1(555)010-0041' });
        const anon = await t.call('getUncalledLeadsReport', {});
        const rep = await t.callAs('rep2@example.com', 'getUncalledLeadsReport', {}, 'user');
        await t.user('manager.lab@example.test', 'sales_manager', { full_name: 'Lab Sales Manager' });
        const mgr = await t.callAs('manager.lab@example.test', 'getUncalledLeadsReport', {}, 'sales_manager');
        const reasons = (mgr.json?.report || []).map((x) => ({ customer: x.customer_name, reason: x.reason }));
        const reportOk = [401, 500].includes(anon.status) && !anon.json?.report && rep.status === 403 && mgr.status === 200 && reasons.length === 3;
        return t.result({
          result: cfg.status === 200 && cfg.json?.found ? t.YES : reportOk ? t.NO : t.YES,
          steps: [
            'rep1 has commission rate 0.09, price adjustment 12 %, quote approval required.',
            'getRepConfig is called with no sign-in for rep1@example.com.',
            'Three New leads (no phone; no rep; normal). getUncalledLeadsReport is called with no sign-in, by rep2, and by a sales manager.',
          ],
          expected: 'getRepConfig refuses a request with no login (and a rep asking about another rep). Report: refused without sign-in, 403 for a rep, then a list with a reason per lead for the manager.',
          observed: `getRepConfig without sign-in: HTTP ${cfg.status} ${JSON.stringify(cfg.json)}. Report: no sign-in HTTP ${anon.status} ${JSON.stringify(anon.json)}, rep ${rep.status}, manager ${mgr.status} with ${reasons.map((x) => `${x.customer}: ${x.reason}`).join('; ')}.`,
          code: {
            says: 'getRepConfig reads the user by the email in the request with the service role and returns the pay fields; there is no auth.me() call. The report checks sign-in and role first.',
            excerpts: [snip(t, REPCFG, /const \{ email \} = await req\.json\(\)/, 1, 11, 'No caller check'), snip(t, UNCALLED, /const user = await base44\.auth\.me\(\)/, 0, 4, 'Report: role check')],
          },
          where: `${REPCFG}:${lineNo(t, REPCFG, /const \{ email \} = await req\.json/)}`,
          related: 'New (getRepConfig). Report: No issue.',
        });
      },
    },

    // ------------------------------------------------------------------ L17
    {
      id: 'L17', area: 'Admin data repair', title: 'Admin repair tools: lead-number backfill works; the customer-link repair clears name-only matches instead of flagging them for review',
      plain: 'Two admin-only repair tools. Backfill gives numbers to leads that have none. The customer-link repair fixes customers whose lead was deleted: when another lead has the same customer name, it should leave the customer for an admin to check. But it looks for the customer’s name under the wrong label, so it never finds the name match and wipes the link instead.',
      why: 'A customer with active quotes loses its link to the lead an admin would have reconnected; the audit record says "cleared, no alternative" when there was one.',
      see: 'Customers: SAM EXAMPLE has an empty lead link after the repair, though lead SAM EXAMPLE exists.',
      impact: "The customer-link repair throws away links an admin should have reviewed: a customer with active quotes loses its link to the right lead, and the audit says there was no alternative. Staff then cannot see the lead behind a quote.",
      reproduce: [
        "Have a customer SAM EXAMPLE (no email) whose lead link points at a deleted lead, with a live lead SAM EXAMPLE and an active quote.",
        "Log in as admin and run the customer-link repair (remediateCustomerLeadRefs) with confirm.",
        "Open Customers → SAM EXAMPLE: the lead link is now empty instead of being flagged for review.",
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const e = t.svc();
        // Backfill
        const n1 = await newLead(t, { customer_name: 'PAT EXAMPLE', lead_number: '1005' });
        const n2 = await newLead(t, { customer_name: 'AL EXAMPLE', email: 'al.example@example.test', lead_number: '' });
        const n3 = await newLead(t, { customer_name: 'BO EXAMPLE', email: 'bo.example@example.test', lead_number: '' });
        await t.setFields('Lead', n2.id, { created_date: hoursAgo(48) });
        await t.setFields('Lead', n3.id, { created_date: hoursAgo(24) });
        await t.user('admin.lab@example.test', 'admin');
        const bRep = await t.callAs('rep1@example.com', 'backfillLeadNumbers', {}, 'user');
        const bAdm = await t.callAs('admin.lab@example.test', 'backfillLeadNumbers', {}, 'admin');
        const [a2, a3] = [await t.get('Lead', n2.id), await t.get('Lead', n3.id)];
        // Customer-link repair
        const samLead = await newLead(t, { customer_name: 'SAM EXAMPLE', email: '', phone: '+1(555)010-0051', lead_number: '1010' });
        const cx = await e.Customer.create({ name: 'PAT EXAMPLE', email: 'pat.example@example.test', lead_id: 'deleted-lead-001' });
        const cy = await e.Customer.create({ name: 'SAM EXAMPLE', email: '', lead_id: 'deleted-lead-002' });
        for (const c of [cx, cy]) await e.Quote.create({ quote_number: `TC-LAB-${c.name.slice(0, 3)}`, customer_id: c.id, customer_name: c.name, status: 'Sent', is_active: true });
        const rRep = await t.callAs('rep1@example.com', 'remediateCustomerLeadRefs', {}, 'user');
        const dry = await t.callAs('admin.lab@example.test', 'remediateCustomerLeadRefs', {}, 'admin');
        const afterDry = await t.get('Customer', cy.id);
        const apply = await t.callAs('admin.lab@example.test', 'remediateCustomerLeadRefs', { confirm: true }, 'admin');
        const [x, y] = [await t.get('Customer', cx.id), await t.get('Customer', cy.id)];
        const samPlan = (dry.json?.sample || []).find((c) => c.customer_id === cy.id);
        const backfillOk = bRep.status === 403 && bAdm.status === 200 && a2.lead_number === '1006' && a3.lead_number === '1007';
        return t.result({
          result: !backfillOk || samPlan?.action !== 'review' ? t.YES : t.NO,
          steps: [
            'Backfill: leads PAT (#1005), AL (no number, older) and BO (no number, newer). backfillLeadNumbers is called by rep1, then by an admin.',
            'Repair: two customers point to deleted leads and each has an active (Sent) quote. PAT EXAMPLE\'s email matches live lead PAT; SAM EXAMPLE has no email and matches live lead SAM EXAMPLE by name only.',
            'remediateCustomerLeadRefs is called by rep1, by the admin as a dry run, then by the admin with confirm.',
          ],
          expected: `Backfill: rep refused; AL gets 1006, BO 1007. Repair: rep refused; dry run changes nothing; PAT re-linked to lead PAT; SAM left unchanged and flagged "review".`,
          observed: `Backfill: rep ${bRep.status}; admin ${bAdm.status} ${JSON.stringify(bAdm.json)}; AL ${a2.lead_number}, BO ${a3.lead_number}. Repair: rep ${rRep.status}; dry run ${JSON.stringify({ relinked: dry.json?.relinked, cleared: dry.json?.cleared, review: dry.json?.review_required })}, SAM planned as "${samPlan?.action}" (${samPlan?.reason}); SAM link after dry run "${afterDry.lead_id}". Applied: ${JSON.stringify({ relinked: apply.json?.relinked, cleared: apply.json?.cleared })}. PAT lead_id → ${x.lead_id === n1.id ? 'lead PAT' : `"${x.lead_id}"`}; SAM lead_id → "${y.lead_id}" (live lead SAM is ${samLead.id}).`,
          code: {
            says: 'The name match is built from c.customer_name, but the Customer table stores the name in "name". The name list is therefore always empty for customers, and every no-email case falls to "clear".',
            excerpts: [snip(t, REMEDIATE, /const nameMatches = c\.customer_name/, 1, 0, 'Reads customer_name'), snip(t, 'base44/entities/Customer.jsonc', /"name": \{/, 0, 2, 'Customer field is "name"')],
          },
          table: { title: 'Customers after the repair', columns: [['name', 'Customer'], ['email', 'Email'], ['lead_id', 'Lead link']], rows: [x, y].map((c) => t.pick(c, ['name', 'email', 'lead_id'])), highlight: ['lead_id'] },
          where: `${REMEDIATE}:${lineNo(t, REMEDIATE, /const nameMatches = c\.customer_name/)}`,
          related: 'New. Backfill: No issue (number collisions: D11).',
        });
      },
    },

    // ------------------------------------------------------------------ L18
    {
      id: 'L18', area: 'Addresses', title: 'Address suggestions and map look-ups need a login to the app (any role) and send the typed address to OpenStreetMap',
      plain: 'Three helpers turn a typed address into suggestions, map points or a missing city/postal code. They give nothing to requests with no login (any login works, whatever the role) and remember addresses already looked up. To do the look-up they send the customer’s address to OpenStreetMap, a free public map service outside the company.',
      why: 'Correct addresses drive store routing and route planning; sending customer addresses to an outside service is a privacy point the owner should know.',
      see: 'Lead form: typing "1 EXAMPLE STREET" offers "1 Example Street, Testville, ON A1A1A1".',
      impact: "Customer addresses typed into the app are sent to the public OpenStreetMap service, a privacy point the owner should disclose. If the login check broke, anyone on the internet who knows the app’s address could use the app as a free address-lookup service.",
      reproduce: [
        "Log in as a rep and open the new-lead form.",
        "Type \"1 EXAMPLE STREET\" in the address field.",
        "Suggestions appear; in the browser network tab the address goes to nominatim.openstreetmap.org.",
      ],
      register: ['RT-5'],
      async run(t) {
        nominatim(t);
        geo = () => ({ json: GEO_HIT });
        try {
          const lead = await newLead(t, { city: '', postal_code: '' });
          const fAnon0 = t.platform.env.fetchCalls(/nominatim/).length;
          const anon = await Promise.all(['suggestAddresses', 'geocodeAddresses', 'bulkFillLeadLocations'].map((f) => t.call(f, { query: '1 EXAMPLE STREET', addresses: ['1 EXAMPLE STREET'], leads: [{ id: lead.id, address: '1 EXAMPLE STREET' }] })));
          const f0 = t.platform.env.fetchCalls(/nominatim/).length;
          const sug = await t.callAs('rep1@example.com', 'suggestAddresses', { query: '1 EXAMPLE STREET, TESTVILLE' }, 'user');
          const g1 = await t.callAs('rep1@example.com', 'geocodeAddresses', { addresses: ['1 EXAMPLE STREET, TESTVILLE', '1 example street,  testville'] }, 'user');
          const f1 = t.platform.env.fetchCalls(/nominatim/).length;
          const g2 = await t.callAs('rep1@example.com', 'geocodeAddresses', { addresses: ['1 EXAMPLE STREET, TESTVILLE'] }, 'user');
          const f2 = t.platform.env.fetchCalls(/nominatim/).length;
          const bf = await t.callAs('rep1@example.com', 'bulkFillLeadLocations', { leads: [{ id: lead.id, address: '1 EXAMPLE STREET' }, { id: 'x2', address: '' }] }, 'user');
          const cache = await t.svc().GeocodeCache.list();
          const sentUrl = t.platform.env.fetchCalls(/nominatim/).slice(f0)[0]?.url || '';
          const refused = anon.every((r) => !(r.json?.suggestions || []).length && !r.json?.results) && f0 === fAnon0;
          const ok = refused && sug.json?.suggestions?.length === 1 && g1.json?.results?.length === 1 && cache.length === 1 && f2 === f1
            && bf.json?.results?.[0]?.city === 'Testville' && bf.json?.results?.[0]?.postal_code === 'A1A 1A1' && bf.json?.results?.[1]?.status === 'no_address';
          return t.result({
            result: ok ? t.INFO : t.YES,
            steps: [
              'OpenStreetMap is replaced by a lab answer: 1 Example Street, Testville, Ontario, A1A1A1.',
              'suggestAddresses, geocodeAddresses and bulkFillLeadLocations are called with no sign-in, then by rep1.',
              'geocodeAddresses is called with the same address typed two ways, then again.',
            ],
            expected: 'No sign-in: refused by all three, no data returned and nothing looked up. Signed in: one suggestion; the two spellings count as one address, saved in the cache and not looked up again; the lead without city gets "Testville" and "A1A 1A1"; a lead with no address is reported as such.',
            observed: `No sign-in: ${anon.map((r) => `HTTP ${r.status} ${JSON.stringify(r.json)}`).join(' / ')}; OpenStreetMap look-ups made for them: ${f0 - fAnon0}. Suggestions: ${JSON.stringify(sug.json?.suggestions)}. Geocode: ${JSON.stringify(g1.json?.results)}; cache rows ${cache.length}; look-ups on the repeat call: ${f2 - f1}. Bulk fill: ${JSON.stringify(bf.json?.results)}. Address as sent to OpenStreetMap: ${decodeURIComponent((sentUrl.match(/[?&]q=([^&]*)/) || [])[1] || '').replace(/\+/g, ' ')}.`,
            code: { says: 'Each helper checks auth.me() first. geocodeAddresses normalises spacing and case, reads GeocodeCache, and only looks up what is missing.', excerpts: [snip(t, GEOCODE, /const uncached = unique\.filter/, 0, 6, 'Cache first, then OpenStreetMap')] },
            where: `${GEOCODE}:${lineNo(t, GEOCODE, /const uncached/)}; ${SUGGEST}:${lineNo(t, SUGGEST, /searchNominatim\(expanded/)}`,
            related: 'RT-5 (addresses sent to OpenStreetMap). Otherwise No issue.',
            note: 'bulkFillLeadLocations only returns the city/postal code; the page saves them. It waits 1 second per lead to respect OpenStreetMap\'s limit.',
          });
        } finally { geo = null; }
      },
    },
    // ------------------------------------------------------------------ L19
    {
      id: 'L19', area: 'Notifications', title: 'Anyone on the internet who knows the app’s address — no login needed — can make the app send a "New Lead Assigned" email with their own links to any address, and switching the new-lead rule off does not stop it',
      plain: 'When a lead is created, the app sends "New Lead" emails. That email step does not check who asked for it and trusts whatever lead details it is given, so anyone on the internet who knows the app’s address — no login needed — can send it a hand-made request with a made-up lead and any "assigned to" address. The app then emails "New Lead Assigned" from noreply@tricoast-os.com to that address, with the customer details pasted in as they are, so links can be planted. It also never looks at the "New Lead Created" Notification Rule, so switching that off changes nothing.',
      why: 'Anyone on the internet who knows the app’s address — no login needed — can send real company email with their own links (phishing) to any email address, and the owner cannot switch the new-lead emails off.',
      see: 'Email Logs: "New Lead Assigned: PAT EXAMPLE" to victim@example.test with a "Pay your deposit" link to phish.example.test, plus "New Lead Added" to the company inbox, although the "New Lead Created" rule is off.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can send company-branded email, with links they choose, to customers or staff: a phishing tool on the company domain that also hurts email deliverability. Separately, the owner\'s switch for new-lead emails does nothing (one of the many rules no code reads).',
      reproduce: [
        'Log in as admin, Settings → Notification Rules: switch "New Lead Created" off.',
        '(developer) Without signing in, POST to notifyNewLeadOrSoldQuote: event {type: create, entity_name: Lead} and data with customer_name PAT EXAMPLE, assigned_to_email victim@example.test, source Website, and an email field containing a link to https://phish.example.test/pay.',
        'Open Email Logs (or the outbox): "New Lead Assigned: PAT EXAMPLE" went to victim@example.test from noreply@tricoast-os.com with the link clickable.',
        'A "New Lead Added" email also went to the company inbox even though the rule is off.',
      ],
      register: ['NEW-N5', 'NEW-LEFT-4'],
      async run(t) {
        const e = t.svc();
        const who = (x) => (x === 'tricoastos@tricoastrenos.com' ? 'the company inbox' : shown(x));
        const rule = await e.NotificationRule.create({ notification_key: 'new_lead', enabled: false, enabled_roles: [] });
        const link = '<a href="https://phish.example.test/pay">Pay your deposit</a>';
        const body = { event: { type: 'create', entity_name: 'Lead', entity_id: 'lab-fake-lead' }, data: { id: 'lab-fake-lead', customer_name: 'PAT EXAMPLE', assigned_to_email: 'victim@example.test', assigned_to_name: 'Pat', source: 'Website', email: link, phone: '+1(555)010-0001', address: '1 EXAMPLE STREET', renovation_type: 'Bathroom', region: 'Ontario' } };
        const env = t.platform.env;
        const f0 = env.fetchCalls(/api\.resend\.com\/emails/).length;
        const r = await withResendKey(t, () => rawCall(t, 'notifyNewLeadOrSoldQuote', { body: JSON.stringify(body) }));
        const sent = env.fetchCalls(/api\.resend\.com\/emails/).slice(f0).filter((x) => x.method === 'POST' && x.json)
          .map((x) => ({ from: x.json.from, to: toList(x.json.to), cc: toList(x.json.cc), subject: x.json.subject, html: x.json.html || '' }));
        const victim = sent.find((m) => m.to.includes('victim@example.test'));
        const planted = !!victim && victim.html.includes('href="https://phish.example.test/pay"');
        const ruleIgnored = sent.length > 0;
        const rows = sent.map((m) => ({ subject: m.subject, from: m.from, to: m.to.map(who).join(', '), cc: m.cc.map(who).join(', '), link: m.html.includes('phish.example.test') ? 'yes' : 'no' }));
        return t.result({
          result: victim || ruleIgnored ? t.YES : t.NO,
          steps: [
            'Notification Rule "new_lead" is switched off (enabled = false).',
            'With no sign-in, notifyNewLeadOrSoldQuote is called with a made-up "Lead created" event: customer PAT EXAMPLE, assigned to victim@example.test, source "Website", and the email field set to an HTML link to https://phish.example.test/pay.',
          ],
          expected: 'The call is refused (only the platform\'s own automation may call it), customer fields are escaped, and with the new_lead rule off no new-lead email is sent.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Emails sent: ${sent.length ? sent.map((m) => `"${m.subject}" from ${m.from} to ${m.to.map(who).join(', ')}`).join('; ') : 'none'}. Planted link clickable in the victim\'s email: ${planted ? 'yes' : 'no'}. new_lead rule off: ${ruleIgnored ? 'ignored' : 'respected'}.`,
          code: {
            says: 'The function reads event and data from the request and sends straight away: no caller check, no Notification Rule lookup, and the fields go into the HTML unescaped.',
            excerpts: [
              snip(t, NEWLEAD, /const \{ event, data \} = await req\.json\(\);/, 2, 6, 'No caller check, no rule check'),
              snip(t, NEWLEAD, /from: `Tri Coast OS <noreply@tricoast-os\.com>`/, 1, 5, 'Sent to the address from the request'),
            ],
          },
          table: { title: 'Emails the app sent', columns: [['subject', 'Subject'], ['from', 'From'], ['to', 'To'], ['cc', 'Cc'], ['link', 'Planted link']], rows, highlight: ['to', 'link'] },
          where: `${NEWLEAD}:${lineNo(t, NEWLEAD, /const \{ event, data \} = await req\.json\(\);/)}`,
          related: 'NEW-N5, NEW-LEFT-4 (only the new_lead rule is checked here).',
          note: 'The lab blocks sending and records it; on live Resend would deliver these emails.',
        });
      },
    },

    // ------------------------------------------------------------------ L20
    {
      id: 'L20', area: 'Email intake', title: 'The Outlook inbox webhook answers 500 to an empty request, so Microsoft\'s set-up handshake fails',
      plain: 'To switch on instant “new email” alerts for the lead inbox, Microsoft first sends the app an empty test message with a code and expects the code back. The app tries to read the message’s contents before looking for the code; an empty message makes it fail with an error, so the code is never sent back.',
      why: 'Microsoft refuses to set up (or renew) the instant alerts, so the app has to rely on its 5-minute inbox check alone.',
      see: 'Not visible on a screen; the app’s answer is shown below.',
      impact: 'Instant Outlook alerts for new lead emails cannot be set up or renewed, so Home Depot lead emails are only picked up by the slower 5-minute inbox check, or not at all if that check stops too. Leads wait longer for a rep.',
      reproduce: [
        '(developer) POST to parseOutlookLeadEmail with an empty text body (as Microsoft does for the handshake, with ?validationToken=abc in the address).',
        'The answer is HTTP 500 with a JSON parse error, not the token "abc".',
        '(developer) POST again with body {} : it answers normally, showing the empty body is the cause.',
      ],
      register: ['NEW-INT-3'],
      async run(t) {
        const empty = await rawCall(t, 'parseOutlookLeadEmail', { body: '', contentType: 'text/plain' });
        const brace = await rawCall(t, 'parseOutlookLeadEmail', { body: '{}' });
        return t.result({
          result: empty.status >= 500 ? t.YES : t.NO,
          steps: [
            'parseOutlookLeadEmail is called with an empty text/plain body (the shape of Microsoft\'s validation request).',
            'It is called again with the body "{}".',
          ],
          expected: 'The empty request is answered 200 (with the validation token when one is in the address), not an error.',
          observed: `Empty body: HTTP ${empty.status} ${JSON.stringify(empty.json).slice(0, 200)}. Body "{}": HTTP ${brace.status} ${JSON.stringify(brace.json).slice(0, 200)}.`,
          code: { says: 'req.json() comes first and throws on an empty body; the validationToken check below it is never reached.', excerpts: [snip(t, PARSE, /const payload = await req\.json\(\);/, 0, 7, 'Body read before the token check')] },
          where: `${PARSE}:${lineNo(t, PARSE, /const payload = await req\.json\(\);/)}`,
          related: 'NEW-INT-3.',
          note: 'The lab cannot put a query string (?validationToken=...) on a function call, so the token itself is not sent; the failure happens before the token is read, so it does not change the result.',
        });
      },
    },

    // ------------------------------------------------------------------ L21
    {
      id: 'L21', area: 'Addresses', title: 'Address search turns "St." in a city name into "street" and "Unit E" into "Unit east"',
      plain: 'Before looking up a typed address, the app expands short words: "Rd" becomes "road", "St" becomes "street". It does this to every word, including inside place names and unit letters, so "St. Catharines" is searched as "street Catharines" and "Unit E" as "Unit east".',
      why: 'Wrong or no suggestions for towns like St. Catharines, St. Albert and St. Thomas; a wrong city or postal code feeds store routing and route planning.',
      see: 'Lead form: typing "1 Test Rd, St. Catharines" searches OpenStreetMap for "1 Test road, street Catharines".',
      impact: 'Customers in towns named "St. ..." (St. Catharines, St. Albert, St. Thomas) get poor or wrong address matches, which can give the lead the wrong city or postal code and send it to the wrong store or route.',
      reproduce: [
        'Log in as a rep and open the new-lead form.',
        'Type "1 Test Rd, St. Catharines" in the address field.',
        'In the browser network tab, look at the request to nominatim.openstreetmap.org: the q= text is "1 Test road, street Catharines".',
      ],
      register: ['NEW-G1-7'],
      async run(t) {
        nominatim(t);
        geo = () => ({ json: [] });
        try {
          const typed = ['1 Test Rd, St. Catharines', 'Unit E, 5 Example Ave, St. Albert'];
          const rows = [];
          for (const q of typed) {
            const f0 = t.platform.env.fetchCalls(/nominatim/).length;
            const r = await t.callAs('rep1@example.com', 'suggestAddresses', { query: q }, 'user');
            const url = t.platform.env.fetchCalls(/nominatim/).slice(f0)[0]?.url || '';
            rows.push({ typed: q, sent: decodeURIComponent((url.match(/[?&]q=([^&]*)/) || [])[1] || '').replace(/\+/g, ' '), http: r.status });
          }
          const broken = rows.filter((r) => /street Catharines|street Albert|Unit east/i.test(r.sent));
          return t.result({
            result: broken.length ? t.YES : t.NO,
            steps: [
              'OpenStreetMap is replaced by a lab answer (no results); only the search text the app sends is read.',
              `rep1 types "${typed[0]}" and then "${typed[1]}" in the address search (suggestAddresses).`,
            ],
            expected: 'Only street-type words are expanded ("Rd" → "road", "Ave" → "avenue"); "St." before a place name and the unit letter "E" stay as typed.',
            observed: rows.map((r) => `"${r.typed}" → sent as "${r.sent}" (HTTP ${r.http})`).join('; ') + '.',
            code: { says: 'Every word that matches the abbreviation list is replaced, wherever it is in the address.', excerpts: [snip(t, NOMI, /export function expandQuery/, 6, 8, 'Abbreviation list and expansion')] },
            table: { title: 'Search text sent to OpenStreetMap', columns: [['typed', 'Typed'], ['sent', 'Sent']], rows, highlight: ['sent'] },
            where: `${NOMI}:${lineNo(t, NOMI, /export function expandQuery/)}`,
            related: 'NEW-G1-7. Addresses go to OpenStreetMap at all: RT-5.',
            note: 'How much worse the real OpenStreetMap answers are needs a live check; the wrong search text is certain.',
          });
        } finally { geo = null; }
      },
    },
  ],
};
