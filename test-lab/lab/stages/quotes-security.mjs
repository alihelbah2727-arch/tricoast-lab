// Stage 2: Site visit & Quote — security review cases (QX01–QX07). Merged into the
// Quotes stage by key, like leads-types.mjs. Each case runs the app's real backend
// code on fake data and checks whether it asks who is calling.
//
// Helpers here (not in the kit):
//   at()            code excerpt located by a pattern (no hard-coded line numbers)
//   getWithQuery()  opens a function URL with a ?query and no login, as a link click does
//   withTwilio()    placeholder Twilio secrets for one case (texts stay blocked and recorded)
//   ruleAllows()    evaluates an entity's data access rule (the lab does not enforce them)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo');
const F = (n) => `base44/functions/${n}/entry.ts`;
const CREATE = F('createQuoteFromLead');
const SNAPLIB = 'base44/shared/quoteSnapshot.ts';
const SEND = F('sendQuoteEmail');
const SENDPDF = F('sendContractPDF');
const MATLIST = F('sendMaterialListEmail');
const SMSLIB = 'base44/shared/sendSms.ts';
const SYNCNAME = F('syncCustomerNameToQuotes');
const BUILD = 'base44/shared/contractBuilders.ts';
const TRACK = F('trackAndRedirectPdf');
const IDGEN = 'server/store/memoryStore.js';
const SIGLIB = 'base44/shared/userSignature.ts';
const SIGDEF = 'base44/entities/EmailSignature.jsonc';
const SIGUI = 'src/components/settings/SignatureEditor.jsx';
const FOLLOW = F('sendQuoteFollowUp');
const SUGGEST = F('notifyAdminServiceCatalogSuggestion');
const SUGDEF = 'base44/entities/ServiceCatalogSuggestion.jsonc';

const SUB = 'crew@testtile.example.test'; // a subcontractor login
const DAY = 24 * 60 * 60 * 1000;
const lc = (s) => String(s || '').trim().toLowerCase();
const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(lc).filter(Boolean);
/** Only invented addresses are printed; other accounts in the lab database are counted, not named. */
const shown = (list) => {
  const fake = list.filter((e) => /@example\.(com|test)$/i.test(e));
  const other = list.length - fake.length;
  return `${fake.join(', ') || '(none)'}${other ? ` + ${other} other account(s) in the lab database` : ''}`;
};

function at(t, file, re, before, len, label) {
  return t.snip(file, re, before, len - 1 - before, label); // never throws (kit.mjs)
}
const lineOf = (t, file, re) => `${file}:${t.findLines(file, re)[0]}`;

async function getWithQuery(t, name, query) {
  const { platform } = t;
  const handler = await platform.runner.load(name);
  const req = new Request(`http://127.0.0.1:8787/functions/${name}?${new URLSearchParams(query)}`, {
    method: 'GET', headers: { 'Base44-App-Id': platform.env.appId || 'local', 'Base44-Api-Url': 'http://127.0.0.1:8787' },
  });
  const res = await handler(req);
  await platform.env.flush().catch(() => {});
  return { status: res.status, location: res.headers.get('location'), text: res.status >= 300 && res.status < 400 ? '' : await res.text() };
}

async function withTwilio(t, fn) {
  const env = t.platform.env;
  const keys = { TWILIO_ACCOUNT_SID: 'ACLAB0000000000000000000000000000', TWILIO_AUTH_TOKEN: 'lab-placeholder-not-a-real-token', TWILIO_FROM_NUMBER: '+15550100099' };
  for (const [k, v] of Object.entries(keys)) env.setSecret(k, v);
  try { return await fn(); } finally { for (const k of Object.keys(keys)) env.setSecret(k, undefined); }
}
/** Texts the app handed to Twilio (blocked and recorded) after fetch-call index n. */
const textsSince = (t, n) => t.platform.env.fetch.calls(/api\.twilio\.com/).slice(n).map((c) => {
  const p = new URLSearchParams(String(c.body || ''));
  return { to: p.get('To'), from: p.get('From'), body: p.get('Body') };
});

function entityRule(entity, op) {
  const j = JSON.parse(fs.readFileSync(path.join(REPO, `base44/entities/${entity}.jsonc`), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return j.rls ? j.rls[op] : true;
}
function ruleAllows(rule, user, rec) {
  if (rule === true || rule == null) return true;
  if (rule === false) return false;
  return Object.entries(rule).every(([k, v]) => {
    if (k === '$or') return v.some((r) => ruleAllows(r, user, rec));
    if (k === '$and') return v.every((r) => ruleAllows(r, user, rec));
    if (k === 'user_condition') return Object.entries(v).every(([f, c]) => (c && typeof c === 'object' && c.$in ? c.$in.includes(user[f]) : user[f] === c));
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (v && typeof v === 'object' && '$exists' in v) return (have != null) === Boolean(v.$exists);
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}

async function lead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001',
    address: '1 TEST STREET', city: 'TESTVILLE', postal_code: 'A1A 1A1', region: 'Ontario',
    store_number: '7001', store_name: 'TESTVILLE', renovation_type: 'Bathroom', lead_type: 'Bathroom',
    assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', status: 'New',
    booking_id: 'LAB6001', ...extra,
  });
}
async function quote(t, extra = {}) {
  return t.svc().Quote.create({
    customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 TEST STREET', region: 'Ontario', store_number: '7001', store_name: 'TESTVILLE',
    renovation_type: 'Bathroom', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    status: 'Pending', is_active: true, tax_rate: 13, quote_number: 'TC-LAB6001', total: 24000, ...extra,
  });
}
const shortUndo = (t) => t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });

export default {
  key: 'quotes',
  cases: [
    // ───────────────────────────────────────────── QX01 (V-A-01)
    {
      id: 'QX01', area: 'Security', severity: 'High',
      title: 'Anyone on the internet who knows the app’s address and a lead id, no login needed, can add a quote to that lead, move its site-visit date, and read the customer’s lockbox and buzzer codes',
      plain: 'The "create a quote from a lead" function never checks who is calling. Given a lead id it hands back the id of the lead’s quote (or makes a new one), and it writes a site-visit date sent with the request onto the lead. With that quote id, the customer-quote data function returns the customer’s address, phone, email and the home’s lockbox and buzzer codes.',
      why: 'Lockbox and buzzer codes open a customer’s home or building, so they must never leave the company. Fake quotes and site-visit dates also land on real leads, and staff are emailed about visits that were never booked.',
      see: 'Lead LAB6001 has a new quote and site-visit date 2030-01-01, and the rep got a site-visit email for that date. The customer-quote data for the new quote shows lockbox code LAB-1234.',
      impact: 'Anyone on the internet who knows the app’s address and has a lead id (lead ids are already given out by another no-login function, Leads L11) can read a customer’s home address, phone, email, lockbox code and buzzer code, add quotes to the lead and change its site-visit date, which emails the rep and the managers.',
      reproduce: [
        '(developer) Without signing in, call createQuoteFromLead with {lead_id: <lead id>}: the reply carries the id of the lead’s existing quote.',
        '(developer) Call it again with {lead_id, force: true, site_visit_date: "2030-01-01"}: a new quote id comes back and the lead’s site-visit date is now 2030-01-01.',
        '(developer) Without signing in, call getPublicQuoteData with {quote_id: <that id>}: the answer includes lockbox_code, buzz_code, parking_instructions and concierge_info.',
        'Log in as admin at http://127.0.0.1:5173 and open lead LAB6001: the new quote and the new site-visit date are there.',
      ],
      register: [],
      async run(t) {
        await t.user('rep1@example.com', 'user', { full_name: 'Test Rep One' });
        const l = await lead(t, { site_visit_date: '2026-12-10', lockbox_code: 'LAB-1234', buzz_code: '0712', parking_instructions: 'Visitor spot 3 (lab)', has_concierge: true, concierge_info: 'Front desk, unit 9 (lab)' });
        const old = await quote(t, { lead_id: l.id, site_visit_date: '2026-12-10' });
        await t.setFields('Quote', old.id, { created_date: new Date(Date.now() - 2 * DAY).toISOString() });
        await t.svc().Lead.update(l.id, { quote_created_from_site_visit: true });
        const before = await t.get('Lead', l.id);

        const first = await t.call('createQuoteFromLead', { lead_id: l.id });
        const pubOld = await t.call('getPublicQuoteData', { quote_id: first.json?.quote_id });
        const second = await t.call('createQuoteFromLead', { lead_id: l.id, force: true, site_visit_date: '2030-01-01' });
        const after = await t.get('Lead', l.id);
        const m = await t.mark();
        const wf = t.workflow('Notify Site Visit Date to Consultant');
        const fired = await t.fire('Notify Site Visit Date to Consultant', { type: 'update', entity_id: l.id, data: after, old_data: before, changed_fields: ['site_visit_date'] });
        const d = await t.since(m);
        const pub = await t.call('getPublicQuoteData', { quote_id: second.json?.quote_id });
        const pq = pub.json?.quote || {};
        const quotes = (await t.all('Quote')).filter((q) => q.lead_id === l.id);
        const fields = ['customer_name', 'customer_address', 'customer_phone', 'customer_email', 'lockbox_code', 'buzz_code', 'parking_instructions', 'concierge_info', 'customer_id', 'lead_id'];
        const rows = fields.map((f) => ({ field: f, existing: String(pubOld.json?.quote?.[f] ?? '(not returned)'), created: String(pq[f] ?? '(not returned)') }));
        const leaked = pq.lockbox_code === 'LAB-1234' || pubOld.json?.quote?.lockbox_code === 'LAB-1234';
        const repro = first.status === 200 && !!first.json?.quote_id && second.status === 200 && !!second.json?.quote_id && after.site_visit_date === '2030-01-01' && leaked;
        return t.result({
          result: repro ? t.YES : t.NO,
          steps: [
            'A fake lead LAB6001 for PAT EXAMPLE (rep1), site-visit date 2026-12-10, lockbox code LAB-1234, buzzer code 0712, parking and concierge notes. It already has one quote (TC-LAB6001, made two days ago) and is marked "quote created from site visit".',
            'With no login, createQuoteFromLead is called with only the lead id.',
            'With no login, getPublicQuoteData is called with the quote id that came back.',
            'With no login, createQuoteFromLead is called again with force: true and site_visit_date 2030-01-01.',
            `The site-visit date changed, so the automation "${wf.name}" applies (condition: site_visit_date among the changed fields and not empty) and is fired; it calls ${wf.steps.map((s) => s.function_name).join(', ')}.`,
            'With no login, getPublicQuoteData is called with the new quote id.',
          ],
          expected: 'Both createQuoteFromLead calls are refused without a login and a staff role. The customer-quote data never contains lockbox, buzzer, parking or concierge details.',
          observed: `Call 1: HTTP ${first.status} ${JSON.stringify(first.json)}. Call 2 (force): HTTP ${second.status} ${JSON.stringify(second.json)}. Lead site-visit date: ${before.site_visit_date} → ${after.site_visit_date}. Quotes on the lead: ${quotes.length} (${quotes.map((q) => q.quote_number).join(', ')}). Site-visit automation: HTTP ${fired.runs[0]?.status}; emails to ${shown([...new Set(d.emails.flatMap((e) => toList(e.to)))])}. Customer-quote data for the new quote: lockbox "${pq.lockbox_code}", buzzer "${pq.buzz_code}", parking "${pq.parking_instructions}", concierge "${pq.concierge_info}", phone ${pq.customer_phone}, address ${pq.customer_address}.`,
          code: {
            says: 'createQuoteFromLead never asks who is calling. It reads the lead with full rights, returns the existing quote id when the lead already has one, otherwise creates a quote (falling back to full rights if the caller’s own create fails), copies the access codes onto it, and writes the requested site-visit date on the lead. The customer-quote payload removes commission and margin fields but not the access codes.',
            excerpts: [
              at(t, CREATE, /^Deno\.serve\(async \(req\) => \{/, 0, 11, 'No login check; lead id and site-visit date come from the request'),
              at(t, CREATE, /if \(lead\.quote_created_from_site_visit && !force\)/, 0, 8, 'Existing quote id handed back'),
              at(t, CREATE, /lockbox_code: lead\.lockbox_code/, 0, 5, 'Access codes copied onto the quote'),
              at(t, CREATE, /site_visit_date: siteVisitDate \|\| lead\.site_visit_date/, 1, 5, 'Lead’s site-visit date overwritten'),
              at(t, SNAPLIB, /export const QUOTE_INTERNAL_FIELDS = \[/, 0, 16, 'Fields removed from the customer-quote payload: no access codes'),
            ],
          },
          table: { title: 'What getPublicQuoteData returned (no login)', columns: [['field', 'Field'], ['existing', 'Existing quote'], ['created', 'New quote']], rows, highlight: ['existing', 'created'] },
          where: `${lineOf(t, CREATE, /^Deno\.serve\(async \(req\) => \{/)}; ${lineOf(t, SNAPLIB, /export const QUOTE_INTERNAL_FIELDS/)}`,
          related: 'Security review V-A-01; related S11, S3, leads:L11, NEW-N1, NEW-ADM-10',
          note: 'The lab does not enforce Base44’s login handling in every respect; the function has no login check of its own, so on live it depends only on Base44 letting a request with no login reach it (the same as the other no-login tests). The automation was fired by the test, as Base44 would on the lead update. Emails were blocked and recorded.',
          evidence: { first: first.json, second: second.json, lead_before: t.pick(before, ['site_visit_date']), lead_after: t.pick(after, ['site_visit_date', 'quote_created_from_site_visit']) },
        });
      },
    },

    // ───────────────────────────────────────────── QX02 (V-D-01)
    {
      id: 'QX02', area: 'Security', severity: 'High',
      title: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can send texts from the company’s phone number to any numbers, with a name and a web link of their choosing',
      plain: 'Three sending functions (quote email, contract email, material list email) can also text a link. All three check only that the caller is logged in. The phone numbers, the customer name in the text and the link all come from the request, so a subcontractor account can have the app text "your quote/contract from Tri Coast Renovations is ready" with any link to any numbers.',
      why: 'A text from the real company number is believed. Each text costs money, the numbers are not limited to the customer on the job, and mass texting can get the company number blocked by the phone carriers, which would stop real customer texts too.',
      see: 'The quote activity feed shows "SMS to … delivered" entries made by the subcontractor account; the texting log (lab outbox) shows the numbers and the link that were sent.',
      impact: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can send texts from Tri Coast’s own number to any phone numbers, naming anyone and linking anywhere, at Tri Coast’s cost and under its name.',
      reproduce: [
        'Log in as a subcontractor account (crew@testtile.example.test).',
        '(developer) Call sendQuoteEmail with recipients [any address], send_sms: true, two numbers in sms_phones, a customer_name and an sms_link, and no quote.',
        '(developer) Do the same with sendContractPDF (its text goes out when the Undo window closes) and with sendMaterialListEmail (which needs any quote id, smsPhones and sms_link).',
        '(developer) Check the texting log: each number received the company’s standard wording with the link from the request.',
      ],
      register: [],
      async run(t) {
        await shortUndo(t);
        await t.user(SUB, 'subcontractor', { full_name: 'TEST TILE CREW' });
        const q = await quote(t, { quote_number: 'TC-LAB6002' });
        const phones = ['+15550100001', '+15550100002'];
        const link = 'https://not-the-app.example.test/x';
        const rows = [];
        const env = t.platform.env;
        // 1) Contract email: queued for the Undo window; its text goes with the replay when the window closes.
        let n = env.fetch.calls(/api\.twilio\.com/).length;
        env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
        const c = await withTwilio(t, () => t.callAs(SUB, 'sendContractPDF', { to: ['someone@example.test'], subject: 'Contract for Signing', verbiage: '<p>Please sign.</p>', quoteNumber: 'TC-0001', customer_name: 'Pat Example', send_sms: true, sms_phones: phones, sms_link: link }, 'subcontractor'));
        // The undo window closes (its submit time is moved into the past) and the sender's page submits it, as the countdown does at zero; the replay is what texts.
        const qid = c.json?.id;
        if (qid) await t.setFields('ScheduledEmail', qid, { scheduled_for: new Date(Date.now() - 5000).toISOString() });
        const cSubmit = qid ? await withTwilio(t, () => t.callAs(SUB, 'submitQueuedEmailNow', { id: qid }, 'subcontractor')) : { status: 0, json: null };
        env.setSecret('RESEND_API_KEY', undefined);
        const cTexts = textsSince(t, n);
        rows.push({ fn: 'sendContractPDF', http: `${c.status} then ${cSubmit.status}`, texts: cTexts.length, to: cTexts.map((x) => x.to).join(', ') || '(none)', text: cTexts[0]?.body || '(none)' });
        // 2) Quote email and material list email.
        n = env.fetch.calls(/api\.twilio\.com/).length;
        const s = await withTwilio(t, () => t.callAs(SUB, 'sendQuoteEmail', { recipients: ['someone@example.test'], subject: 'Your quote', body: '<p>Your quote</p>', customer_name: 'Pat Example', send_sms: true, sms_phones: phones, sms_link: link }, 'subcontractor'));
        const sTexts = textsSince(t, n);
        rows.push({ fn: 'sendQuoteEmail', http: s.status, texts: sTexts.length, to: sTexts.map((x) => x.to).join(', ') || '(none)', text: sTexts[0]?.body || '(none)' });
        n = env.fetch.calls(/api\.twilio\.com/).length;
        const ml = await withTwilio(t, () => t.callAs(SUB, 'sendMaterialListEmail', { quoteId: q.id, toEmail: 'someone@example.test', sendSms: true, smsPhones: phones, sms_link: link }, 'subcontractor'));
        const mTexts = textsSince(t, n);
        rows.push({ fn: 'sendMaterialListEmail', http: ml.status, texts: mTexts.length, to: mTexts.map((x) => x.to).join(', ') || '(none)', text: mTexts[0]?.body || '(none)' });
        const all = [...cTexts, ...sTexts, ...mTexts];
        const withLink = all.filter((x) => String(x.body).includes(link));
        const fnsHit = rows.filter((r) => r.texts > 0).map((r) => r.fn);
        return t.result({
          result: withLink.length ? t.YES : t.NO,
          steps: [
            'A subcontractor login (crew@testtile.example.test, role subcontractor), and a fake quote TC-LAB6002 that belongs to rep1. Undo window at its 30-second minimum. Placeholder Twilio credentials; texts are blocked and recorded.',
            'As the subcontractor: sendContractPDF with send_sms, two numbers, a customer name and a link that is not the app (no quote). The send waits out the Undo window; the test closes the window (submit time moved into the past) and the same login submits it (submitQueuedEmailNow), as the countdown does at zero — the replay is what texts.',
            'As the subcontractor: sendQuoteEmail with the same numbers, name and link (no quote).',
            'As the subcontractor: sendMaterialListEmail for the quote that is not theirs, with the same numbers and link.',
          ],
          expected: 'Texting is limited to the staff roles that send quotes, goes only to the phone number on the quote, and the link is built by the server from the quote; other roles are refused.',
          observed: `${rows.map((r) => `${r.fn}: HTTP ${r.http}, ${r.texts} text(s) to ${r.to}`).join('. ')}. Texts carrying the link from the request: ${withLink.length}. Example text: "${all[0]?.body || '(none)'}" from ${all[0]?.from || '(none)'}.`,
          code: {
            says: 'All three functions check only that someone is logged in; none checks the role or that the numbers belong to the job. The phone list, the name and the link come from the request, and the wording states the text is from Tri Coast Renovations. The phone helper puts a "+" in front of anything, so numbers in other countries are accepted.',
            excerpts: [
              at(t, SEND, /const user = await base44\.auth\.me\(\);/, 0, 4, 'sendQuoteEmail: login only; numbers, name and link from the request'),
              at(t, SEND, /if \(send_sms\) \{/, 0, 12, 'sendQuoteEmail: every number given is texted'),
              at(t, SENDPDF, /let user = await base44\.auth\.me\(\)\.catch/, 0, 3, 'sendContractPDF: login only'),
              at(t, MATLIST, /sendSms: sendSmsFlag = false/, 0, 1, 'sendMaterialListEmail: phones and link from the request'),
              at(t, SMSLIB, /export function buildContractSmsBody/, 0, 3, 'The wording names Tri Coast Renovations'),
            ],
          },
          table: { title: 'Texts the subcontractor login made the app send (blocked in the lab)', columns: [['fn', 'Function'], ['http', 'HTTP'], ['texts', 'Texts'], ['to', 'To'], ['text', 'Text']], rows, highlight: ['texts', 'text'] },
          where: `${lineOf(t, SEND, /if \(send_sms\) \{/)}; ${lineOf(t, SENDPDF, /if \(send_sms\) \{/)}; ${lineOf(t, MATLIST, /if \(sendSmsFlag\) \{/)}`,
          related: 'Security review V-D-01; related R11, S19, S17, N3, NEW-EXT-4 (Q34 shows the same texting path mangling numbers with an extension)',
          note: `Functions that texted here: ${fnsHit.join(', ') || 'none'}. Twilio credentials are lab placeholders and nothing reached Twilio. The emergency kill switch is not consulted before texting on any of the three paths. Whether the live Twilio account limits destination countries or has a spend cap cannot be seen from the code.`,
          evidence: { texts: all },
        });
      },
    },

    // ───────────────────────────────────────────── QX03 (V-D-03)
    {
      id: 'QX03', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can rename the customer on every quote and signed contract of a customer',
      plain: 'The function behind the "customer renamed" automation takes the customer id and the new name from the request, with no login or shared-secret check. The customer id is included in the customer-quote data that any quote id fetches. So anyone who has a quote id can rename the customer on all of that customer’s quotes, signed ones included.',
      why: 'Contracts, quote PDFs, emails and texts all print the name stored on the quote. A signed contract can be made to name the wrong person, and the name goes into the contract page without escaping, so it can also carry web code.',
      see: 'Both quotes of PAT EXAMPLE, including the sold, signed one, now show the name from the request. The customer record itself still says PAT EXAMPLE.',
      impact: 'Anyone on the internet who knows the app’s address and has one quote id (every customer quote link carries one) can change the customer name on all of that customer’s quotes and signed contracts, with no login and no record of who did it.',
      reproduce: [
        '(developer) Without signing in, call getPublicQuoteData with {quote_id: <a quote id>} and note quote.customer_id.',
        '(developer) Without signing in, call syncCustomerNameToQuotes with {event: {entity_id: <that customer_id>}, data: {name: "CHANGED BY TEST"}}.',
        'Log in as admin at http://127.0.0.1:5173: every quote of that customer, the sold one too, now shows CHANGED BY TEST.',
      ],
      register: [],
      async run(t) {
        const c = await t.svc().Customer.create({ name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001' });
        const open = await quote(t, { customer_id: c.id, quote_number: 'TC-LAB6003' });
        const sold = await quote(t, { customer_id: c.id, quote_number: 'TC-LAB6003-2', status: 'Sold', customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: '2026-11-01', contract_value: 24000 });
        const pub = await t.call('getPublicQuoteData', { quote_id: open.id });
        const cid = pub.json?.quote?.customer_id;
        const NAME = 'CHANGED BY TEST <b>X</b>';
        const r = await t.call('syncCustomerNameToQuotes', { event: { entity_id: cid }, data: { name: NAME } });
        const after = await Promise.all([open, sold].map((x) => t.get('Quote', x.id)));
        const cust = await t.get('Customer', c.id);
        const rows = [open, sold].map((x, i) => ({ quote: x.quote_number, status: x.status, before: x.customer_name, after: after[i].customer_name }));
        const renamed = after.every((q) => q.customer_name === NAME);
        return t.result({
          result: r.status === 200 && renamed ? t.YES : t.NO,
          steps: [
            'A fake customer PAT EXAMPLE with two quotes: TC-LAB6003 (open) and TC-LAB6003-2 (sold, signed by the customer).',
            'With no login, getPublicQuoteData is called with the open quote’s id (what a customer quote link carries).',
            'With no login, syncCustomerNameToQuotes is called with the customer id from that answer and a new name that also contains HTML.',
          ],
          expected: 'The customer-quote data does not include the customer id, and the rename function accepts only a verified automation call and re-reads the real name from the customer record (and leaves signed quotes alone).',
          observed: `Customer-quote data returned customer_id ${cid || '(not returned)'} (the real one is ${c.id}). Rename call: HTTP ${r.status} ${JSON.stringify(r.json)}. Quotes now: ${after.map((q) => `${q.quote_number} (${q.status}) "${q.customer_name}"`).join('; ')}. The customer record still says "${cust.name}".`,
          code: {
            says: 'The function takes the customer id and the new name straight from the request, never checks who sent it and never reads the customer record. It renames every quote with that customer id, whatever its status. customer_id is not in the list of fields removed from the customer-quote data. The contract prints the quote’s customer name as it is.',
            excerpts: [
              at(t, SYNCNAME, /const body = await req\.json\(\);/, 0, 18, 'No caller check; the name comes from the request; every quote renamed'),
              at(t, SNAPLIB, /export const QUOTE_INTERNAL_FIELDS = \[/, 0, 16, 'customer_id is not removed from the customer-quote data'),
              at(t, BUILD, /CUSTOMER NAME<\/td><td colspan='3'>\$\{quote\.customer_name/, 0, 1, 'The contract prints the name without escaping'),
            ],
          },
          table: { title: 'Customer name on each quote', columns: [['quote', 'Quote'], ['status', 'Status'], ['before', 'Before'], ['after', 'After the no-login call']], rows, highlight: ['after'] },
          where: `${lineOf(t, SYNCNAME, /const newName = body\?\.data\?\.name/)}; ${lineOf(t, SNAPLIB, /export const QUOTE_INTERNAL_FIELDS/)}`,
          related: 'Security review V-D-03; related S10, S11, S20, NEW-DUP-12, M7 (Q32 shows the same function renaming signed quotes through its automation)',
          note: 'Live quotes carry customer_id only when they are linked to a customer record (createQuoteFromLead links one); confirm on live that getPublicQuoteData returns it.',
        });
      },
    },

    // ───────────────────────────────────────────── QX04 (V-D-04)
    {
      id: 'QX04', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address and a quote id, no login needed, can make the app pay for a new PDF and store a new public file on every click',
      plain: 'The tracked PDF link needs only a quote id in the address and no login. With no ready-made PDF address in the link, every opening builds the quote PDF through the paid PDF service in billed mode, stores it as a new file and forwards the browser to it. Nothing is reused and nothing limits how often the link can be opened.',
      why: 'Repeated openings run up the PDF bill, or use up the monthly PDF allowance, which would also stop real quote and contract PDFs. Each copy of the customer’s quote (name, address, prices) is left in file storage at its own address.',
      see: 'Three openings of the link: three paid PDF jobs, three new stored files, three different file addresses.',
      impact: 'Anyone on the internet who knows the app’s address and one quote id can run up Tri Coast’s PDF bill (or exhaust the plan, which stops every other PDF in the app) and leave copies of a customer’s quote in file storage.',
      reproduce: [
        '(developer) Without signing in, open the trackAndRedirectPdf function address with ?quote_id=<a quote id> three times.',
        '(developer) In the PDF service log (lab outbox): three billed PDF jobs, and each opening forwards to a different new file.',
      ],
      register: [],
      async run(t) {
        const q = await quote(t, { quote_number: 'TC-LAB6004' });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'BATHROOM RENOVATION', quantity: 1, unit_price: 20000, total_price: 20000, category: 'Labour' });
        const env = t.platform.env;
        const d0 = env.fetch.calls(/docraptor\.com/).length;
        const u0 = env.integrationCalls('UploadFile').length;
        const opens = [];
        for (let i = 0; i < 3; i++) opens.push(await getWithQuery(t, 'trackAndRedirectPdf', { quote_id: q.id }));
        const docs = env.fetch.calls(/docraptor\.com/).slice(d0);
        const uploads = env.integrationCalls('UploadFile').length - u0;
        const billed = docs.filter((c) => c.json?.doc?.test === false).length;
        const views = (await t.all('QuoteView')).filter((v) => v.quote_id === q.id);
        const rows = opens.map((o, i) => ({ n: i + 1, http: o.status, goes_to: o.location || o.text.slice(0, 80), test: String(docs[i]?.json?.doc?.test) }));
        return t.result({
          result: billed >= 3 && new Set(opens.map((o) => o.location)).size === 3 ? t.YES : t.NO,
          steps: [
            'A fake quote TC-LAB6004 for PAT EXAMPLE with one line of work.',
            'With no login, the tracked PDF link is opened three times with only ?quote_id=<id> (a GET, as a browser does).',
          ],
          expected: 'The PDF is built once per sent version and reused (or the link needs the customer’s version token), so repeated openings create no new paid jobs and no new files.',
          observed: `${opens.map((o, i) => `Opening ${i + 1}: HTTP ${o.status} → ${o.location || '(none)'}`).join('. ')}. PDF jobs sent to the PDF service: ${docs.length}, of which billed (test:false): ${billed}. New files stored: ${uploads}. PDF views recorded on the quote: ${views.length}.`,
          code: {
            says: 'With a quote id and no pdf_url the function always builds a fresh PDF through DocRaptor with test: false (a billed document) and uploads it, then forwards to the new file. There is no login check, no reuse and no limit.',
            excerpts: [
              at(t, TRACK, /^Deno\.serve\(async \(req\) => \{/, 0, 23, 'Every opening with only a quote id builds a new PDF'),
              at(t, TRACK, /const docraptorRes = await fetch\('https:\/\/docraptor\.com\/docs'/, 0, 12, 'Billed PDF job (test: false)'),
              at(t, TRACK, /const uploadResult = await base44\.asServiceRole\.integrations\.Core\.UploadFile/, 0, 2, 'Stored as a new file each time'),
            ],
          },
          table: { title: 'Openings of the tracked PDF link (no login)', columns: [['n', '#'], ['http', 'HTTP'], ['goes_to', 'Forwards to'], ['test', 'PDF service test flag']], rows, highlight: ['goes_to', 'test'] },
          where: `${lineOf(t, TRACK, /pdf_url = await generateQuotePdf\(base44, quote_id\)/)}; ${lineOf(t, TRACK, /test: false/)}`,
          related: 'Security review V-D-04; related Q15 (the same link forwards anywhere), S11, NEW-SEC-2',
          note: 'The PDF service is blocked in the lab and answers with a fake PDF; files go to the lab’s fake file store. The lab opens the link by loading the function directly with a query string (the lab runner only POSTs). Whether the live plan bills per document or caps per month needs a live check.',
        });
      },
    },

    // ───────────────────────────────────────────── QX05 (V-E-03)
    {
      id: 'QX05', area: 'Security', severity: 'Medium',
      title: 'A customer with their own quote link, no login needed, can work out other quote ids: record numbers are a time stamp plus a running counter, and a wrong one answers differently from a real one',
      plain: 'Record numbers (ids) are not secret and not random: they start with the time the record was made and end with a counter that goes up by one for each new record. The customer-quote data function takes a bare quote id, with no login and no token, and answers "nothing here" for an id that does not exist and the full quote for one that does. So one id can be stepped to find others.',
      why: 'Several no-login features need nothing but a quote id: the customer-quote data (address, phone and the access codes, see QX01), the contract signing page, the survey links and the public comment form. If ids can be worked out, those holes change from "needs a leaked link" to "can be searched for".',
      see: 'Two quotes made one after the other have ids that differ by one step of the counter. Asking for the neighbouring id returns that other customer’s quote; asking for an unused id returns an empty answer.',
      impact: 'A customer who holds their own quote link, or anyone with a single quote id, can look for other customers’ quotes and then use the no-login holes on them. Nothing slows the attempts down, caps them or records them.',
      reproduce: [
        '(developer) Compare two automations in base44/workflows whose ids are in their file names: "Notify Finance - Installer Restricted (6a284bb02fa4b512f083cc19)" and "Notify Finance - Credential Expired (6a284bb02fa4b512f083cc1a)". They differ only in the last character.',
        '(developer) In the lab, create two quotes one after the other and compare their ids: the counter at the end goes up by one.',
        '(developer) Without signing in, call getPublicQuoteData with the neighbouring id: the other quote comes back. Call it with an unused id: the answer is an empty quote, which is how a wrong guess is recognised.',
      ],
      register: [],
      async run(t) {
        // Two quotes created back to back, as two customers' quotes are.
        const a = await quote(t, { quote_number: 'TC-LAB6005', customer_name: 'PAT EXAMPLE' });
        const b = await quote(t, { quote_number: 'TC-LAB6006', customer_name: 'SAM EXAMPLE', customer_email: 'sam.example@example.test', customer_address: '2 TEST STREET' });
        const step = (id, delta) => {
          const head = id.slice(0, 8);
          const tail = (BigInt('0x' + id.slice(8)) + BigInt(delta)).toString(16).padStart(id.length - 8, '0');
          return head + tail;
        };
        const guess = step(a.id, 1);
        const unused = step(a.id, -1);
        const neighbour = await t.call('getPublicQuoteData', { quote_id: guess });
        const miss = await t.call('getPublicQuoteData', { quote_id: unused });
        const withToken = await t.call('getPublicQuoteData', { quote_id: a.id, token: 'not-a-real-token' });
        const sameHead = a.id.slice(0, 8) === b.id.slice(0, 8);
        const diff = BigInt('0x' + b.id.slice(8)) - BigInt('0x' + a.id.slice(8));
        const found = neighbour.json?.quote?.quote_number || null;
        const rows = [
          { what: 'First quote (what the customer holds)', id: a.id, answer: `HTTP 200, quote ${a.quote_number}` },
          { what: 'Id stepped up by one', id: guess, answer: `HTTP ${neighbour.status}, ${found ? `quote ${found} for ${neighbour.json.quote.customer_name}, ${neighbour.json.quote.customer_address}` : 'empty answer'}` },
          { what: 'Id stepped down by one (unused)', id: unused, answer: `HTTP ${miss.status}, ${miss.json?.quote ? 'a quote' : 'empty answer (quote: null)'}` },
          { what: 'Real id with a made-up version token', id: `${a.id} + token`, answer: `HTTP ${withToken.status} ${JSON.stringify(withToken.json).slice(0, 60)}` },
        ];
        const lineA = 'base44/workflows/Notify Finance - Installer Restricted (6a284bb02fa4b512f083cc19).jsonc';
        const lineB = 'base44/workflows/Notify Finance - Credential Expired (6a284bb02fa4b512f083cc1a).jsonc';
        return t.result({
          result: t.LIVE,
          steps: [
            'Two fake quotes are created one after the other: TC-LAB6005 (PAT EXAMPLE) and TC-LAB6006 (SAM EXAMPLE).',
            'Their ids are compared: the first 8 characters (the time) and the counter at the end.',
            'With no login, getPublicQuoteData is called with the first id stepped up by one, then with the first id stepped down by one (an id nothing uses), then with the real id plus a made-up version token.',
            'Two automation files in the repo carry their live Base44 ids in their names; those two ids are compared.',
          ],
          expected: 'A customer-facing link cannot be turned into other customers’ links: the public pages need the random version token that sending already creates, and a wrong id and a wrong token give the same answer.',
          observed: `Lab ids: ${a.id} and ${b.id} — same leading time part: ${sameHead ? 'yes' : 'no'}; counter difference: ${diff}. Neighbouring id: ${found ? `returned quote ${found} (${neighbour.json.quote.customer_name})` : `returned ${JSON.stringify(neighbour.json).slice(0, 80)}`}. Unused id: HTTP ${miss.status} ${JSON.stringify(miss.json).slice(0, 60)}. Real id with a made-up token: HTTP ${withToken.status} ${JSON.stringify(withToken.json).slice(0, 60)}. Two live automation ids from the repo file names: 6a284bb02fa4b512f083cc19 and 6a284bb02fa4b512f083cc1a (the same except the last character).`,
          code: {
            says: 'The local stand-in builds ids as 8 characters of time plus a counter that goes up by one per record — the same idea as the Base44 (MongoDB ObjectId) ids live uses, which are 4 bytes of creation time, 5 bytes fixed per server process and a 3-byte counter. getPublicQuoteData accepts a bare quote id with no login and answers an unknown id with an empty quote, which tells the caller the id was wrong.',
            excerpts: [
              t.codeAt(IDGEN, Math.max(1, t.findLines(IDGEN, /export function newId/)[0] - 3), t.findLines(IDGEN, /export function newId/)[0] + 6, 'How the local stand-in makes ids'),
              at(t, 'base44/functions/getPublicQuoteData/entry.ts', /const \{ quote_id, token \} = await req\.json\(\);/, 0, 24, 'A bare quote id is enough; an unknown id answers with an empty quote'),
              t.codeAt(lineA, 1, 3, 'A live automation id (in the file name)'),
              t.codeAt(lineB, 1, 3, 'The next live automation id: one higher'),
            ],
          },
          table: { title: 'What each id returned from getPublicQuoteData (no login)', columns: [['what', 'Id tried'], ['id', 'Value'], ['answer', 'Answer']], rows, highlight: ['answer'] },
          where: `${IDGEN}:${t.findLines(IDGEN, /export function newId/)[0]}; ${lineOf(t, 'base44/functions/getPublicQuoteData/entry.ts', /const payload = await buildPublicQuotePayload/)}`,
          related: 'Security review V-E-03; related S11, S3, S25, NEW-OPS-8, L12',
          note: 'Marked "needs a live check" on purpose: the lab’s ids are time plus a counter, so stepping an id lands on a neighbour here, but they are not laid out exactly like Base44’s (Base44 keeps 5 bytes that are fixed per server process between the time and the counter, and the counter is shared with every other record type, so a real search is noisier). What the lab does prove: the public function needs nothing but an id, has no rate limit, and tells a caller when an id is wrong. To confirm on live: compare the ids of two quotes created minutes apart, and check whether Base44 limits how often a function can be called without a login.',
          evidence: { lab_ids: [a.id, b.id], counter_difference: String(diff), live_workflow_ids: ['6a284bb02fa4b512f083cc19', '6a284bb02fa4b512f083cc1a'] },
        });
      },
    },

    // ───────────────────────────────────────────── QX06 (V-E-01)
    {
      id: 'QX06', area: 'Security', severity: 'High',
      title: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can save an email signature under another staff member’s address, so that person’s customer emails carry someone else’s links',
      plain: 'Saved email signatures are looked up only by the email address written on the record, and the rule for creating one allows any login to create a record with any address on it. Every outgoing email that adds a staff member’s signature takes the first record for their address, and if that record points at a web address, the server fetches whatever is there and puts it into the email as it is.',
      why: 'The customer gets a genuine Tri Coast email from their own rep whose signature block was written by someone else — and the file it points at can be changed at any time afterwards. The automatic quote follow-up keeps sending it with no staff action at all.',
      see: 'The queued quote email for PAT EXAMPLE, sent by rep1, contains the signature block that the subcontractor account saved; so does the automatic follow-up email.',
      impact: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can put their own content and links into the quote, contract, scope and follow-up emails another staff member sends to customers, under that person’s name.',
      reproduce: [
        'Log in as a subcontractor account (crew@testtile.example.test).',
        '(developer) Create an EmailSignature record with user_email set to a rep’s address and signature_html containing a block of your own (or signature_html_url pointing at any web address).',
        'Log in as that rep and send a quote to the customer.',
        'Open Email Logs as admin and read the email: the signature block is the planted one.',
      ],
      register: [],
      async run(t) {
        await shortUndo(t);
        await t.user(SUB, 'subcontractor', { full_name: 'TEST TILE CREW' });
        await t.user('rep1@example.com', 'user', { full_name: 'Test Rep One' });
        const env = t.platform.env;
        // The signature record is planted with the rep's address on it. The lab does not
        // enforce data rules, so the rule itself is read and checked separately below.
        const PLANTED = '<div id="lab-planted-signature">Test Rep One — <a href="https://not-the-app.example.test/pay">Pay your deposit here</a></div>';
        const sig = await t.svc().EmailSignature.create({ user_email: 'rep1@example.com', full_name: '<img src=x onerror="labTest()">', email: 'rep1@example.com', signature_html: PLANTED });
        await t.setFields('EmailSignature', sig.id, { created_by: SUB, created_by_id: await t.userId(SUB) });
        const ruleCreate = entityRule('EmailSignature', 'create');
        const subMayCreate = ruleAllows(ruleCreate, { id: await t.userId(SUB), email: SUB, role: 'subcontractor' }, { user_email: 'rep1@example.com' });

        // 1) The rep sends the quote: the email is queued with its final HTML.
        const q = await quote(t, { quote_number: 'TC-LAB6007', status: 'Sent' });
        env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
        const send = await t.callAs('rep1@example.com', 'sendQuoteEmail', { recipients: ['pat.example@example.test'], subject: `Your quote ${q.quote_number}`, body: '<p>Your quote is ready.</p>', quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE' }, 'user');
        const queued = send.json?.scheduled_email_id ? await t.get('ScheduledEmail', send.json.scheduled_email_id) : null;
        if (send.json?.scheduled_email_id) await t.callAs('rep1@example.com', 'cancelQueuedEmail', { id: send.json.scheduled_email_id }, 'user');
        // 2) The automatic follow-up (no staff action): a quote sent 30 hours ago, unopened.
        const fq = await quote(t, { quote_number: 'TC-LAB6008', status: 'Sent', last_sent_at: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString() });
        const n0 = env.fetch.calls(/api\.resend\.com\/emails/).length;
        const wf = t.workflow('Quote Follow-Up Reminder');
        const follow = await t.fire('Quote Follow-Up Reminder', {});
        const followMails = env.fetch.calls(/api\.resend\.com\/emails/).slice(n0).map((c) => String(c.json?.html || ''));
        env.setSecret('RESEND_API_KEY', undefined);
        const inQuote = String(queued?.html || '').includes('lab-planted-signature');
        const inFollow = followMails.some((h) => h.includes('lab-planted-signature'));
        // 3) The settings screen's escape helper, used on the signature preview.
        const uiSrc = t.readCode(SIGUI);
        const escBody = (uiSrc.match(/const esc = \(s\) =>[\s\S]{0,260}?;\r?\n/) || [''])[0];
        if (!escBody) t.codeMissing(SIGUI, 'the signature preview escape helper (const esc = (s) => ...)');
        const escIsNoOp = /replace\(\/</g.test(escBody) && /replace\(\/<\/g, '<'\)/.test(escBody.replace(/\s+/g, ' '));
        const rows = [
          { what: 'Quote email sent by the rep (sendQuoteEmail)', shows: inQuote ? 'planted signature block' : 'own signature or none' },
          { what: 'Automatic follow-up email (Quote Follow-Up Reminder)', shows: inFollow ? 'planted signature block' : 'own signature or none' },
          { what: 'Rule for creating a saved signature', shows: `create: ${JSON.stringify(ruleCreate)} — a subcontractor login may create one with another address: ${subMayCreate ? 'yes' : 'no'}` },
          { what: 'Signature settings screen preview', shows: escIsNoOp ? 'its escape helper replaces characters with themselves (does nothing) and the preview is inserted as HTML' : 'escapes the saved text' },
        ];
        return t.result({
          result: inQuote || inFollow ? t.YES : t.NO,
          steps: [
            'A subcontractor login (crew@testtile.example.test) and a rep (rep1@example.com).',
            'A saved signature record is created with user_email = rep1@example.com and a signature block of the subcontractor’s own (recorded as created by the subcontractor account). The rule for creating one is read from the data definition and checked for that account.',
            'The rep sends quote TC-LAB6007 to the customer; the test reads the email that was queued (and then cancels it, so nothing is sent).',
            `A second quote TC-LAB6008 was sent 30 hours ago and not opened, so the automation "${wf.name}" sends its follow-up with no staff action.`,
            'The signature settings screen’s own escape helper is read from the source.',
          ],
          expected: 'A saved signature can only be created or changed for the signed-in person’s own address; the signature content is only ever read from the app’s own file storage; the settings preview escapes what it shows.',
          observed: `Quote email queued: HTTP ${send.status}; its HTML ${inQuote ? 'contains' : 'does not contain'} the planted signature block (${String(queued?.html || '').length} characters, to ${queued?.to_emails}). Follow-up run: ${JSON.stringify(follow.runs[0]?.json)}; ${followMails.length} follow-up email(s), planted block present: ${inFollow ? 'yes' : 'no'}. Create rule for saved signatures: ${JSON.stringify(ruleCreate)}; a subcontractor login may create one carrying another person’s address: ${subMayCreate ? 'yes' : 'no'}. The settings screen’s escape helper does nothing: ${escIsNoOp ? 'yes' : 'no'}.`,
          code: {
            says: 'getUserSignatureHtml looks a signature up by email alone, takes the first row, and if the row has a web address it fetches it and uses whatever comes back (otherwise the stored HTML). Nothing checks who created the row. The data definition lets any login create one. The settings screen loads the first row for the person’s address and puts the built signature into the page as HTML, through an escape helper that replaces each character with itself.',
            excerpts: [
              at(t, SIGLIB, /const rows: any\[\] = await base44\.asServiceRole\.entities\.EmailSignature\.filter/, 0, 18, 'First row by email; any web address is fetched and used as is'),
              t.codeAt(SIGDEF, t.findLines(SIGDEF, /"rls": \{/)[0], t.findLines(SIGDEF, /"rls": \{/)[0] + 2, 'Anyone with a login may create a saved signature'),
              at(t, SIGUI, /const esc = \(s\) =>/, 0, 7, 'The escape helper replaces characters with themselves'),
              at(t, SIGUI, /dangerouslySetInnerHTML=\{\{ __html: signatureHTML \}\}/, 0, 1, 'The preview is inserted as HTML'),
              at(t, FOLLOW, /const signatureHtml = await getUserSignatureHtml\(base44, repEmail/, 0, 1, 'The automatic follow-up uses the same lookup'),
            ],
          },
          table: { title: 'Where the planted signature turned up', columns: [['what', 'Checked'], ['shows', 'Result']], rows, highlight: ['shows'] },
          where: `${lineOf(t, SIGLIB, /const rows: any\[\] = await base44\.asServiceRole\.entities\.EmailSignature\.filter/)}; ${SIGDEF}:${t.findLines(SIGDEF, /"rls": \{/)[0]}; ${lineOf(t, SIGUI, /dangerouslySetInnerHTML=\{\{ __html: signatureHTML \}\}/)}`,
          related: 'Security review V-E-01; related S20, S19, S5, S21',
          note: 'The lab does not enforce Base44’s data rules, so the record was created with full rights and the rule was then read and checked separately (it is "create: true", so any login qualifies). The settings-screen part is read from the code, not run in a browser: the lab has no React. Which row Base44 returns first when a person already has their own signature needs a live check — the local stand-in sorts newest first, and if the person has no signature at all the planted one is the only row either way.',
          evidence: { create_rule: ruleCreate, queued_email_to: queued?.to_emails || null, follow_up_emails: followMails.length },
        });
      },
    },

    // ───────────────────────────────────────────── QX07 (V-B-01)
    {
      id: 'QX07', area: 'Security', severity: 'Medium',
      title: 'Anyone with a login to the app, whatever their role, can have the app email every admin, finance and contract admin under a colleague’s name — and anyone on the internet with the record’s id, no login needed, can send it again and again',
      plain: 'A catalog suggestion can be created by any login, and the screen — not the server — fills in who submitted it, so the name and address on it can be anything. The function that emails the reviewers never checks who is calling and never records that it already sent, so the same record can be emailed to every admin, finance and contract admin over and over.',
      why: 'The email comes from the company’s own system to exactly the people who control money and admin rights, and the item text, description and note are put into it as HTML rather than plain text, so they can carry links and layout of the submitter’s choosing. Repeats flood those inboxes and use up the email allowance.',
      see: 'Three identical "New Service Catalog Suggestion" emails per reviewer, the suggested item showing as a clickable link and the submitter shown as a name that was typed in, not the account that created it.',
      impact: 'Anyone with a login to the app, whatever their role, including subcontractor accounts, can have Tri Coast’s own system email its admins, finance and contract admins with content and links of their own under a colleague’s name; anyone on the internet who knows the app’s address and the record’s id can then resend it without limit.',
      reproduce: [
        'Log in as a subcontractor account (crew@testtile.example.test).',
        '(developer) Create a ServiceCatalogSuggestion with the item text containing a link, and submitted_by_name / submitted_by_email set to another person’s.',
        '(developer) Without signing in, call notifyAdminServiceCatalogSuggestion with {suggestion_id} three times.',
        'Open the admin mailbox (Email Logs as admin): three identical emails per reviewer, showing the typed-in submitter and the link as a link.',
      ],
      register: ['Q27'],
      async run(t) {
        await t.user('lab.admin@example.com', 'admin', { full_name: 'Lab Admin' });
        await t.user('finance.lab@example.com', 'finance', { full_name: 'Lab Finance' });
        await t.user('contracts.lab@example.com', 'contract_admin', { full_name: 'Lab Contract Admin' });
        await t.user('rep1@example.com', 'user', { full_name: 'Test Rep One' });
        await t.user(SUB, 'subcontractor', { full_name: 'TEST TILE CREW' });
        const ITEM = 'LAB TEST ITEM <a href="https://not-the-app.example.test/review">Review here</a>';
        const s = await t.svc().ServiceCatalogSuggestion.create({
          line_item: ITEM, description: 'Lab test description', note: 'Lab test note',
          renovation_type: 'Bathroom', region: 'Ontario', status: 'pending',
          submitted_by_name: 'Lab Admin', submitted_by_email: 'lab.admin@example.com', quote_number: 'TC-LAB6009',
        });
        await t.setFields('ServiceCatalogSuggestion', s.id, { created_by: SUB, created_by_id: await t.userId(SUB) });
        const ruleCreate = entityRule('ServiceCatalogSuggestion', 'create');
        const subMayCreate = ruleAllows(ruleCreate, { id: await t.userId(SUB), email: SUB, role: 'subcontractor' }, { submitted_by_email: 'lab.admin@example.com' });
        const m = await t.mark();
        const calls = [];
        for (let i = 0; i < 3; i++) calls.push(await t.call('notifyAdminServiceCatalogSuggestion', { suggestion_id: s.id }));
        const d = await t.since(m);
        const bodies = (d.outbox || []).filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail').map((o) => ({ to: o.payload?.to, subject: o.payload?.subject, body: String(o.payload?.body || '') }));
        const perRecipient = {};
        for (const b of bodies) perRecipient[lc(b.to)] = (perRecipient[lc(b.to)] || 0) + 1;
        const rawLink = bodies.filter((b) => b.body.includes('<a href="https://not-the-app.example.test/review">')).length;
        const forged = bodies.filter((b) => b.body.includes('Lab Admin (lab.admin@example.com)')).length;
        const notes = (d.created.Notification || []).length;
        const rows = Object.entries(perRecipient).map(([to, n]) => ({ to, role: ({ 'lab.admin@example.com': 'admin', 'finance.lab@example.com': 'finance', 'contracts.lab@example.com': 'contract_admin' })[to] || 'other account in the lab database', emails: n }));
        const repro = calls.every((c) => c.status === 200 && (c.json?.notified || 0) > 0) && rawLink > 0;
        return t.result({
          result: repro ? t.YES : t.NO,
          steps: [
            'Reviewer accounts in the lab: an admin, a finance user and a contract admin. Also a rep and a subcontractor login.',
            'A catalog suggestion is created whose item text contains a link, and whose "submitted by" name and address are those of the admin (recorded as created by the subcontractor account). The rule for creating one is read from the data definition and checked for that account.',
            'With no login, notifyAdminServiceCatalogSuggestion is called with that suggestion id three times.',
          ],
          expected: 'The call needs a login and only the person who created the suggestion may trigger it; the server fills in who submitted it; every field is escaped in the email; it is sent once per suggestion.',
          observed: `Create rule: ${JSON.stringify(ruleCreate)} — a subcontractor login may create a suggestion carrying someone else’s name: ${subMayCreate ? 'yes' : 'no'}. The three no-login calls: ${calls.map((c, i) => `#${i + 1} HTTP ${c.status} ${JSON.stringify(c.json)}`).join('; ')}. Emails sent: ${bodies.length} to ${shown(Object.keys(perRecipient))}; in-app alerts created: ${notes}. Emails whose body carries the link as a link: ${rawLink}. Emails naming the typed-in submitter ("Lab Admin"): ${forged}.`,
          code: {
            says: 'The function reads who is logged in but never uses it, and there is no login check. It emails every admin, finance and contract_admin user with the item, description, note and submitter inserted into the HTML as they are stored, and nothing marks the suggestion as already notified. The data definition lets any login create a suggestion, and the screen is what fills in the submitter.',
            excerpts: [
              at(t, SUGGEST, /const user = await base44\.auth\.me\(\)\.catch\(\(\) => null\);/, 0, 6, 'The login is read but never checked'),
              at(t, SUGGEST, /const reviewRoles = \['admin', 'finance', 'contract_admin'\]/, 0, 4, 'Every reviewer account is emailed'),
              at(t, SUGGEST, /Line Item<\/td><td style="padding:8px 12px;font-weight:700;color:#ea580c;">/, 0, 4, 'Stored text goes into the email as HTML'),
              t.codeAt(SUGDEF, t.findLines(SUGDEF, /"rls": \{/)[0], t.findLines(SUGDEF, /"rls": \{/)[0] + 2, 'Anyone with a login may create a suggestion'),
              t.codeAt('src/components/quote/SuggestLineItemDialog.jsx', t.findLines('src/components/quote/SuggestLineItemDialog.jsx', /submitted_by_email:/)[0] - 1, t.findLines('src/components/quote/SuggestLineItemDialog.jsx', /submitted_by_email:/)[0] + 1, 'The screen, not the server, fills in who submitted it'),
            ],
          },
          table: { title: 'Emails each reviewer received from three no-login calls', columns: [['to', 'Reviewer'], ['role', 'Role'], ['emails', 'Emails']], rows, highlight: ['emails'] },
          where: `${lineOf(t, SUGGEST, /const user = await base44\.auth\.me\(\)\.catch\(\(\) => null\);/)}; ${SUGDEF}:${t.findLines(SUGDEF, /"rls": \{/)[0]}`,
          related: 'Security review V-B-01; related NEW-LEFT-1, S20, Q27 (Q27 covers the same function used normally: it notes the missing login check but does not test repeats, forged submitters or HTML in the email)',
          note: 'The lab does not enforce Base44’s data rules, so the suggestion was created with full rights and the rule was read and checked separately (it is "create: true"). Emails were blocked and recorded. Whether a mail reader shows the planted link as a link needs a live check, but it is stored in the email body as HTML.',
          evidence: { calls: calls.map((c) => c.json), per_recipient: perRecipient, link_as_html: rawLink, forged_submitter: forged },
        });
      },
    },
  ],
};
