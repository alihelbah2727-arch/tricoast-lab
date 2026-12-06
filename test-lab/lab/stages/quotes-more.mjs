// Stage 2 (part 2): Site visit & Quote. More cases for the same stage (key 'quotes'):
// the public quote page, PDF and sending, approvals, archive / reactivation, custom
// line items, the service catalog, the site-visit route map and the AI helpers.
// Name and blurb come from quotes.mjs; the lab joins the two files.
//
// Helpers copied from quotes.mjs (same behaviour): at(), callAs(), lead(), quote(),
// serviceLine(). Extra helpers here:
//   getWithQuery()  calls a function the way a link click does (GET with ?query),
//                   which the kit's call() cannot do (it always POSTs to a bare URL).
//   ruleAllows()    evaluates an entity's access rule (the lab does not enforce them),
//                   copied from finance.mjs with $exists added.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const F = (n) => `base44/functions/${n}/entry.ts`;
const COMMENT_SUBMIT = F('submitPublicQuoteComment');
const COMMENT_GET = F('getPublicQuoteComments');
const VIEW = F('recordQuoteView');
const TRACK = F('trackAndRedirectPdf');
const PDFURL = F('getQuotePdfUrl');
const GENPDF = F('generateQuotePDF');
const SEND = F('sendQuoteEmail');
const SNAPFN = F('createQuoteSendSnapshot');
const SNAPLIB = 'base44/shared/quoteSnapshot.ts';
const APPROVAL_REQ = F('notifyQuoteApprovalRequest');
const APPROVAL_DEC = F('notifyApprovalDecision');
const ARCHIVE = F('archiveQuote');
const RESTORE = F('restoreQuote');
const REQ_REACT = F('requestQuoteReactivation');
const DECIDE = F('decideQuoteReactivation');
const REACT = F('reactivateQuote');
const REACTLIB = 'base44/shared/quoteReactivation.ts';
const SLI = F('onServiceLineItemChange');
const CLI_PENDING = F('notifyAdminCustomLineItemPending');
const CLI_CHANGE = F('notifyOnCustomLineItemChange');
const STALE = F('notifyCustomLineItemStaleApproval');
const LOG = F('logQuoteActivity');
const SUGGEST = F('notifyAdminServiceCatalogSuggestion');
const REVIEW = F('reviewServiceCatalogSuggestion');
const PREFS = F('saveServiceDescriptionPreferences');
const ROUTES = F('getConsultantRoutes');
const ROUTELIB = 'base44/shared/routeScheduling.ts';
const COMPETE = F('analyzeCompetingQuote');
const TRACE = F('traceDrawing');
const INTERPRET = F('interpretQuoteAttachments');
const SYNCNAME = F('syncCustomerNameToQuotes');
const NOTIF_SCHEMA = 'base44/entities/Notification.jsonc';
const LOG_SCHEMA = 'base44/entities/QuoteActivityLog.jsonc';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const dayOf = (msAhead) => new Date(Date.now() + msAhead).toISOString().slice(0, 10);
const lc = (s) => String(s || '').trim().toLowerCase();
const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(lc).filter(Boolean);
/** Only invented addresses are printed; other admin accounts in the lab database are counted, not named. */
const shown = (list) => {
  const fake = list.filter((e) => /@example\.(com|test)$/i.test(e));
  const other = list.length - fake.length;
  return `${fake.join(', ') || '(none)'}${other ? ` + ${other} other admin account(s) in the lab database` : ''}`;
};

/** Excerpt starting `before` lines above the first line matching `re`, `len` lines long. */
function at(t, file, re, before, len, label) {
  const n = t.findLines(file, re)[0];
  if (!n) throw new Error(`could not find ${re} in ${file}`);
  return t.codeAt(file, n - before, n - before + len - 1, label);
}
const lineOf = (t, file, re) => `${file}:${t.findLines(file, re)[0]}`;

/** Call a backend function as a signed-in user (copy of quotes.mjs's callAs). */
async function callAs(t, email, name, payload, role = 'user') {
  const { platform } = t;
  let id = await t.userId(email);
  if (id) await platform.store.patch('User', id, { role });
  else id = (await t.user(email, role)).id;
  const res = await platform.runner.call(name, { authorization: platform.authFor(id), body: JSON.stringify(payload ?? {}) });
  const text = await res.text();
  await platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 2000) }; }
  return { status: res.status, json };
}

/**
 * Open a function URL with a query string and no login, as a customer clicking a
 * link does. The first call goes through the lab runner (so it is counted) with no
 * query; the following ones load the same handler and pass the query string.
 */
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

async function lead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001',
    address: '1 TEST STREET', city: 'TESTVILLE', postal_code: 'A1A 1A1', region: 'Ontario',
    store_number: '7001', store_name: 'TESTVILLE', renovation_type: 'Bathroom', lead_type: 'Bathroom',
    assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', status: 'New',
    booking_id: 'LAB1001', ...extra,
  });
}

async function quote(t, extra = {}) {
  return t.svc().Quote.create({
    customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 TEST STREET', region: 'Ontario', store_number: '7001', store_name: 'TESTVILLE',
    renovation_type: 'Bathroom', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    status: 'Pending', is_active: true, tax_rate: 13, quote_number: 'TC-LAB5001', total: 24000, ...extra,
  });
}

async function serviceLine(t, quoteId, name, price, extra = {}) {
  return t.svc().ServiceLineItem.create({ quote_id: quoteId, line_item_name: name, quantity: 1, unit_price: price, total_price: price, ...extra });
}

// ---- entity access rules (the lab does not enforce them; see finance.mjs) ----
function entityRule(entity, op) {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../repo/base44/entities/${entity}.jsonc`);
  const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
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
async function allows(t, email, role, entity, op, rec) {
  return ruleAllows(entityRule(entity, op), { id: await t.userId(email), email, role }, rec);
}

function notificationTypes() {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo/base44/entities/Notification.jsonc');
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')).properties.type.enum;
}

async function adminEmails(t) { return (await t.all('User')).filter((u) => u.role === 'admin').map((u) => lc(u.email)); }
const recipientsOf = (d) => [...new Set(d.emails.flatMap((e) => toList(e.to)))].sort();
const coreBodies = (d) => (d.outbox || []).filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail').map((o) => ({ to: o.payload?.to, subject: o.payload?.subject, body: String(o.payload?.body || '') }));
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

const ADMIN = 'lab.admin@example.com';

// ---- helpers for Q33–Q44
const CANCEL = F('cancelQuote');
const SAVE = F('saveQuoteLineItems');
const MERGE = F('mergeQuotes');
const SMSLIB = 'base44/shared/sendSms.ts';
const QUEUE = 'base44/shared/emailQueue.ts';
const QUOTEUTILS = 'src/lib/quoteUtils.js';
const CONTRACTUTILS = 'src/lib/contractUtils.js';
const money = (n) => (n == null || n === '' ? '(not set)' : `$${Number(n).toLocaleString('en-CA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);

/**
 * Placeholder Twilio secrets for one case (live has real ones; without them sendSms
 * refuses before it looks at the number). The Twilio request is still blocked and
 * recorded in the outbox like every outside call.
 */
async function withTwilio(t, fn) {
  const env = t.platform.env;
  const keys = { TWILIO_ACCOUNT_SID: 'ACLAB0000000000000000000000000000', TWILIO_AUTH_TOKEN: 'lab-placeholder-not-a-real-token', TWILIO_FROM_NUMBER: '+15550100099' };
  for (const [k, v] of Object.entries(keys)) env.setSecret(k, v);
  try { return await fn(); } finally { for (const k of Object.keys(keys)) env.setSecret(k, undefined); }
}
/** Numbers the app tried to text (the "To" field of each blocked Twilio request). */
const smsNumbers = (d) => (d.outbox || []).filter((o) => o.kind === 'fetch' && /api\.twilio\.com/.test(String(o.payload?.url || '')))
  .map((o) => new URLSearchParams(String(o.payload?.body || '')).get('To'));

/**
 * Capture the full HTML sent to the PDF service (DocRaptor) during one case. The
 * outbox keeps only the first 4,000 characters of a blocked request, too little for
 * the totals at the end of a quote PDF. The responder answers only while a capture is
 * open, so other stages' DocRaptor responders are unaffected.
 */
const LABQ = { docs: null };
function captureDocraptor(t) {
  const env = t.platform.env;
  if (!env.__labQuotesDocraptor) {
    env.onFetch((req) => Array.isArray(LABQ.docs) && /docraptor\.com\/docs/.test(req.url), (req) => {
      LABQ.docs.push(String(req.json?.doc?.document_content || ''));
      return { body: '%PDF-1.4 lab placeholder', headers: { 'content-type': 'application/pdf' } };
    });
    env.__labQuotesDocraptor = true;
  }
  LABQ.docs = [];
  return { take: () => { const d = LABQ.docs || []; LABQ.docs = []; return d; }, stop: () => { LABQ.docs = null; } };
}
/** Text of a PDF's HTML with tags removed, for "what the customer reads". */
const textOf = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export default {
  key: 'quotes', order: 2,
  cases: [
    // ───────────────────────────────────────────── customer quote page
    {
      id: 'Q13', area: 'Customer quote page', title: 'Anyone who has a customer quote link (no login needed) can post a comment as the customer; its text goes unescaped into the rep\'s email',
      plain: 'The comment box on the customer quote page saves a comment for whatever quote id it is given, with whatever name and email the visitor types, and needs no login. The comment text is pasted as-is into the email sent to the rep. Reading the comments back correctly hides internal staff comments.',
      why: 'Anyone who has the quote link, with no login (not a staff member, not the customer), can make it look as if the customer asked for something, and can put a working link in an email that reaches the rep from the company system. Reps trust these emails.',
      see: 'In the quote\'s comments, a comment from "PAT EXAMPLE" that the customer never wrote; in the rep\'s email, a clickable link.',
      impact: 'Anyone who has seen one customer quote link (a forwarded email, a shared screen), with no login, can post comments as the customer and make the company system email the rep a working phishing link. Reps trust these emails, so staff accounts and customer data are at risk.',
      reproduce: [
        'Open a quote\'s customer link (/public-quote/<id>) at http://127.0.0.1:5173 without logging in.',
        'In the comment box, type any name and email and a message containing <a href="https://phish.example.test">a link</a>; post it.',
        'Log in as the quote\'s rep: the comment appears under the customer\'s name, and the notification email to the rep contains a clickable link.',
      ],
      register: ['NEW-OPS-8', 'S20', 'NEW-LEFT-2'],
      async run(t) {
        const q = await quote(t);
        await t.svc().QuoteComment.create({ quote_id: q.id, author_name: 'Test Rep One', author_email: 'rep1@example.com', author_role: 'admin', message: 'INTERNAL: customer budget is tight, offer 5% max' });
        const msg = 'Please call me. <a href="https://phish.example.test/login">See my updated budget here</a>';
        const m = await t.mark();
        const r = await t.call('submitPublicQuoteComment', { quote_id: q.id, author_name: 'PAT EXAMPLE', author_email: 'pat.example@example.test', message: msg });
        const d = await t.since(m);
        const bad = await t.call('submitPublicQuoteComment', { quote_id: 'no-such-quote', author_name: 'X', author_email: 'x@example.test', message: 'hi' });
        const read = await t.call('getPublicQuoteComments', { quote_id: q.id });
        const comments = await t.all('QuoteComment');
        const mail = coreBodies(d).find((e) => lc(e.to) === 'rep1@example.com');
        const rawLink = !!mail && mail.body.includes('<a href="https://phish.example.test/login">');
        const shownPublic = (read.json?.comments || []).map((c) => c.author_role);
        const internalHidden = !(read.json?.comments || []).some((c) => /INTERNAL/.test(c.message));
        return t.result({
          result: r.status === 200 && rawLink ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} for PAT EXAMPLE (rep1), with one internal staff comment.`,
            'With no login, the test posts a comment on that quote id as "PAT EXAMPLE <pat.example@example.test>" whose text contains a link (submitPublicQuoteComment).',
            'The same with a quote id that does not exist.',
            'With no login, the test reads the quote\'s comments back (getPublicQuoteComments).',
          ],
          expected: 'Posting proves the poster is the customer (for example the sent-version token from the link), and the comment text is escaped in the email so it shows as plain text. Internal comments stay hidden.',
          observed: `Post: HTTP ${r.status}, comment saved as author_role "${r.json?.comment?.author_role}". Email to the rep: "${mail?.subject || '(none)'}"; the link is ${rawLink ? 'inside the email as a working <a href> tag' : 'not present as a tag'}. Unknown quote id: HTTP ${bad.status} (${bad.json?.error || ''}). Reading back with no login: HTTP ${read.status}, ${shownPublic.length} comment(s) returned (${shownPublic.join(', ') || 'none'}); internal staff comment ${internalHidden ? 'hidden (correct)' : 'SHOWN'}.`,
          code: {
            says: 'The function only checks that the quote exists, then saves the comment as the customer with the name and email from the request. The message goes straight into the email HTML. Reading comments needs only the quote id, and filters to customer/consultant comments.',
            excerpts: [
              at(t, COMMENT_SUBMIT, /Verify the quote exists/, 0, 7, 'Only check: the quote exists'),
              at(t, COMMENT_SUBMIT, /<blockquote/, 2, 3, 'Message pasted into the email'),
              at(t, COMMENT_GET, /Only expose customer-facing/, 1, 3, 'Public read filters internal comments'),
            ],
          },
          table: {
            title: 'Comments on the quote after the test',
            columns: [['author_name', 'Name'], ['author_email', 'Email'], ['author_role', 'Role'], ['message', 'Message']],
            rows: comments, highlight: ['author_role', 'message'],
          },
          where: `${lineOf(t, COMMENT_SUBMIT, /Verify the quote exists/)}; ${lineOf(t, COMMENT_SUBMIT, /<blockquote/)}`,
          related: 'S20 (no HTML escaping), S10; NEW-LEFT-2 lists getPublicQuoteComments as open.',
          note: 'A quote id is part of every customer link, so anyone who has seen one link (forwarded email, shared screen) has the id.',
        });
      },
    },
    {
      id: 'Q14', area: 'Customer quote page', title: 'One customer visit to the quote page can be counted as two views',
      plain: 'The quote page records a view when it opens ("start") and updates it while open. The app saves a new view for every "start", even when the same browser visit already has one. If the page reports "start" twice in one visit (a quick reload, a second tab in the same browser window) the rep sees two views.',
      why: 'Reps use view counts and time spent to judge whether the customer is interested and when to follow up. Doubled views overstate interest.',
      see: 'The quote\'s engagement panel shows two views for one visit.',
      impact: 'Reps see inflated view counts and time spent, so they follow up at the wrong moment or over-rate a customer\'s interest.',
      reproduce: [
        'Send a quote to a test address and open its customer link at http://127.0.0.1:5173 without logging in.',
        'Reload the page a few times quickly (or open it in two tabs of the same browser window).',
        'Log in as the rep and open the quote\'s Engagement panel: more than one view for one visit, some with no length.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const q = await quote(t);
        const sid = 'lab-session-0001';
        const start = iso(10 * 60 * 1000);
        const a = await t.call('recordQuoteView', { quote_id: q.id, quote_number: q.quote_number, action: 'start', session_id: sid, view_start: start, viewer_email: 'pat.example@example.test', viewer_name: 'PAT EXAMPLE' });
        const b = await t.call('recordQuoteView', { quote_id: q.id, quote_number: q.quote_number, action: 'start', session_id: sid, view_start: start, viewer_email: 'pat.example@example.test', viewer_name: 'PAT EXAMPLE' });
        const hb = await t.call('recordQuoteView', { quote_id: q.id, action: 'heartbeat', session_id: sid, view_end: iso(-50 * 60 * 1000) });
        const views = (await t.all('QuoteView')).filter((v) => v.quote_id === q.id);
        const notes = await t.all('Notification');
        const dup = views.filter((v) => v.session_id === sid).length;
        return t.result({
          result: dup > 1 ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number}.`,
            `With no login, the page reports "start" twice for the same session ${sid} (recordQuoteView), as when the page starts twice in one visit.`,
            'Then one "heartbeat" with an end time 60 minutes after the start (a tab left open).',
          ],
          expected: 'One view for the session; its length capped at 30 minutes (the code\'s own rule). Recording a view sends nobody anything.',
          observed: `Answers: ${a.status}, ${b.status}, ${hb.status}. ${dup} view record(s) for session ${sid}; durations ${views.map((v) => v.duration_seconds ?? '(open)').join(' / ')} seconds. Notifications created: ${notes.length}.`,
          code: {
            says: 'For "start" the function always creates a new QuoteView; it never looks for an existing one with the same session id. Only "end"/"heartbeat" look it up, and they update just the first match, so the second record stays open with no length.',
            excerpts: [
              at(t, VIEW, /action === 'end' \|\| action === 'heartbeat'/, 0, 4, 'Only end/heartbeat look up the session'),
              at(t, VIEW, /action = 'start' or legacy/, 0, 10, 'Start always creates a new view'),
            ],
          },
          table: {
            title: 'View records for the quote',
            columns: [['session_id', 'Session'], ['viewer_email', 'Viewer'], ['view_start', 'Start'], ['view_end', 'End'], ['duration_seconds', 'Seconds']],
            rows: views, highlight: ['session_id', 'duration_seconds'],
          },
          where: lineOf(t, VIEW, /action = 'start' or legacy/),
          related: 'New. (Recording views without telling the customer is a separate privacy item, not tested here.)',
          note: 'The 30-minute cap works: the 60-minute heartbeat was stored as 1800 seconds. Whether the live page actually sends "start" twice depends on the browser; the server does not protect against it. Viewer name and email are taken from the request.',
        });
      },
    },
    {
      id: 'Q15', area: 'Customer quote page', title: 'The quote PDF link forwards to any website and logs a "view" under any email',
      plain: 'The PDF link in quote emails goes through a company address that records the view and then forwards the browser to the PDF. The address to forward to is taken from the link itself and is not checked, and no login is needed.',
      why: 'A link that starts with the company\'s own address but lands on a fake login page is ideal for phishing customers. Fake views also pollute the rep\'s engagement data.',
      see: 'Opening a crafted link lands on the outside site; the quote shows a PDF view by the customer that never happened.',
      impact: 'Anyone on the internet, with no login, can send customers a link that starts with the company\'s own address but lands on a fake login or payment page. Fake "PDF viewed" entries also mislead the rep about the customer\'s interest.',
      reproduce: [
        '(developer) Open the trackAndRedirectPdf function URL in a browser with ?pdf_url=https://phish.example.test/login and no login.',
        'The browser is forwarded to the outside site.',
        '(developer) Open it again with ?quote_id=<a quote id>&customer_email=anyone@example.test&pdf_url=https://phish.example.test/quote.pdf.',
        'Log in as the rep at http://127.0.0.1:5173: the quote shows a PDF view by anyone@example.test.',
      ],
      register: ['S11'],
      async run(t) {
        const q = await quote(t);
        const plain = await t.platform.runner.call('trackAndRedirectPdf', { method: 'GET' });
        const legacy = await getWithQuery(t, 'trackAndRedirectPdf', { pdf_url: 'https://phish.example.test/login' });
        const tracked = await getWithQuery(t, 'trackAndRedirectPdf', { quote_id: q.id, quote_number: q.quote_number, customer_email: 'pat.example@example.test', pdf_url: 'https://phish.example.test/quote.pdf' });
        const views = (await t.all('QuoteView')).filter((v) => v.quote_id === q.id);
        const open = /phish\.example\.test/.test(legacy.location || '') || /phish\.example\.test/.test(tracked.location || '');
        return t.result({
          result: open ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number}.`,
            'With no login, the test opens the PDF tracking link with no parameters, then with only pdf_url=https://phish.example.test/login (the "legacy" form).',
            'Then with quote_id, customer_email=pat.example@example.test and pdf_url=https://phish.example.test/quote.pdf.',
          ],
          expected: 'The link only ever forwards to the company\'s own file storage (or rebuilds the PDF itself), and refuses outside addresses.',
          observed: `No parameters: HTTP ${plain.status}. Legacy form: HTTP ${legacy.status} to ${legacy.location || '(none)'}. With quote id: HTTP ${tracked.status} to ${tracked.location || '(none)'}; ${views.length} PDF view(s) recorded for the quote, viewer ${views.map((v) => v.viewer_email).join(', ') || '(none)'}.`,
          code: {
            says: 'Without a quote id the function forwards straight to pdf_url. With a quote id and a pdf_url it skips building the PDF, records a view with the email from the link, and forwards to pdf_url. pdf_url is never checked.',
            excerpts: [
              at(t, TRACK, /Legacy: direct pdf_url/, 0, 4, 'Forward to any address'),
              at(t, TRACK, /Track the view \(best-effort\)/, 0, 12, 'View recorded with the email from the link'),
            ],
          },
          table: { title: 'View records for the quote', columns: [['viewer_email', 'Viewer'], ['session_id', 'Session'], ['duration_seconds', 'Seconds']], rows: views, highlight: ['viewer_email'] },
          where: lineOf(t, TRACK, /Legacy: direct pdf_url/),
          related: 'S11 (open redirect).',
          note: 'The lab opens the link with a GET and a query string by loading the function directly (the lab runner only POSTs to a bare address). Nothing was fetched from the outside site.',
        });
      },
    },

    // ───────────────────────────────────────────── PDF and sending
    {
      id: 'Q16', area: 'Quote PDF and sending', title: 'A rep can generate the PDF of another rep\'s quote; the old "PDF" tool makes an HTML file',
      plain: 'The quote PDF function requires a login, but then reads the quote with full access, so anyone with a login to the app, whatever their role — including a subcontractor or installer account — can build the PDF of any quote, including quotes the data rules hide from them. A second, older function named generateQuotePDF does not make a PDF at all: it uploads whatever HTML it is sent as a file.',
      why: 'Customer names, addresses and prices are visible to any login to the app, whatever its role, that knows a quote id. The older function is a way to host any HTML file on the company\'s file storage.',
      see: 'Signed in as rep2, asking for rep1\'s quote PDF goes to the PDF service with rep1\'s customer in it.',
      impact: 'Anyone with a login to the app, whatever their role (subcontractor and installer accounts included), can get the full quote PDF (customer name, address, scope, prices) of any quote id. The old generateQuotePDF tool lets any login, whatever its role, host arbitrary HTML files on company storage.',
      reproduce: [
        'Log in as rep2 at http://127.0.0.1:5173 (a rep who is not on rep1\'s quotes).',
        '(developer) Call getQuotePdfUrl as rep2 with the id of one of rep1\'s quotes.',
        'Open the returned file link: it is rep1\'s customer\'s quote PDF.',
        '(developer) Call generateQuotePDF as rep2 with { html_content: "<h1>any page</h1>" }: an .html file is uploaded and its link returned.',
      ],
      register: ['S10'],
      async run(t) {
        const q = await quote(t);
        await serviceLine(t, q.id, 'LAB VANITY INSTALL', 1800, { category: 'Plumbing', service_type: 'Install' });
        const anon = await t.call('getQuotePdfUrl', { quote_id: q.id });
        const ruleOk = await allows(t, 'rep2@example.com', 'user', 'Quote', 'read', await t.get('Quote', q.id));
        const m = await t.mark();
        const asRep2 = await callAs(t, 'rep2@example.com', 'getQuotePdfUrl', { quote_id: q.id }, 'user');
        const d = await t.since(m);
        const doc = (d.outbox || []).find((o) => /docraptor/i.test(`${o.name} ${o.payload?.url || ''}`));
        const docHasCustomer = !!doc && JSON.stringify(doc.payload || {}).includes('PAT EXAMPLE');
        const genAnon = await t.call('generateQuotePDF', { html_content: '<p>x</p>', quote_number: 'X' });
        const gen = await callAs(t, 'rep2@example.com', 'generateQuotePDF', { html_content: '<h1>Any page at all</h1>', quote_number: 'LAB-HTML' }, 'user');
        const reached = !ruleOk && !!doc && docHasCustomer;
        return t.result({
          result: reached ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} for PAT EXAMPLE, rep1, with one service line.`,
            'With no login, ask for its PDF (getQuotePdfUrl).',
            'Signed in as rep2 (another Ontario rep, not on the quote), ask for the same PDF.',
            'Call generateQuotePDF with no login, then as rep2 with a small HTML page.',
          ],
          expected: 'Only people allowed to read the quote (its rep, managers, admins and back-office roles, per the Quote read rule) can build its PDF.',
          observed: `No login: HTTP ${anon.status} (refused, correct). The Quote read rule ${ruleOk ? 'allows' : 'refuses'} rep2 for this quote. As rep2: the function built the document and sent it to the PDF service: ${doc ? `yes (${doc.name}), customer name inside: ${docHasCustomer ? 'yes' : 'no'}` : 'no'}; answer HTTP ${asRep2.status} ${asRep2.json?.error || asRep2.json?.file_url || ''} (the PDF service is blocked in the lab). generateQuotePDF: no login HTTP ${genAnon.status} "${genAnon.json?.error || ''}" (refused); as rep2 HTTP ${gen.status}, file ${gen.json?.file_url || gen.json?.error || ''}.`,
          code: {
            says: 'getQuotePdfUrl checks only that someone is signed in, then loads the quote, its lines and materials as the service role, so the Quote read rule never applies. generateQuotePDF wraps the posted HTML in a .html file and uploads it.',
            excerpts: [
              at(t, PDFURL, /Require an authenticated user/, 0, 12, 'Login check, then full-access reads'),
              at(t, GENPDF, /const blob = new Blob/, 0, 4, 'generateQuotePDF uploads HTML, not a PDF'),
            ],
          },
          where: `${lineOf(t, PDFURL, /Require an authenticated user/)}; ${lineOf(t, GENPDF, /const blob = new Blob/)}`,
          related: 'S10 (full data access without caller check); S11 for the contract PDF equivalent.',
          note: 'The PDF service (DocRaptor) is blocked in the lab and the lab answers blocked calls with an empty success, so the "PDF" link rep2 got points to an empty placeholder file; on Base44 it would be the real PDF. generateQuotePDF has no caller in the app (only documentation pages mention it). The uploaded test file stays in the local server\'s upload folder.',
        });
      },
    },
    {
      id: 'Q17', area: 'Quote PDF and sending', title: 'Quote email: blocked while awaiting approval; once approved it freezes the sent version and links to it',
      plain: 'A quote waiting for approval cannot be emailed by a rep. After approval the rep\'s send is held for the Undo window, freezes a "sent version" of the quote, rewrites the quote link in the message to that version, resets the view counter and stamps the send date.',
      why: 'Customers must see exactly what was sent, and unapproved prices must never reach them.',
      see: 'The send is refused until approval; afterwards the Sent copy carries a link ending in a version token.',
      impact: 'Works today. If it regressed, unapproved prices could reach customers, or customers could sign a live quote that differs from what they were sent.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote that is pending approval; try to Send it: refused.',
        'Log in as admin and approve the quote.',
        'Log in as the rep again and send it: the email waits for the Undo window, and the link in the Sent copy ends with a version token (/public-quote/<id>/<token>).',
        'The quote\'s Engagement panel is reset and it is listed as Sent today.',
      ],
      register: [],
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        const q = await quote(t, { approval_status: 'pending_approval' });
        await t.svc().QuoteView.create({ quote_id: q.id, viewer_email: 'pat.example@example.test', session_id: 'old-send', view_start: iso(2 * DAY) });
        const body = `<p>Hi Pat, here is your quote: https://tricoast-os.base44.app/public-quote/${q.id}</p>`;
        const payload = { recipients: ['pat.example@example.test'], subject: `Your quote ${q.quote_number}`, body, quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE' };
        const blocked = await callAs(t, 'rep1@example.com', 'sendQuoteEmail', payload, 'user');
        await t.svc().Quote.update(q.id, { approval_status: 'approved' });
        const m = await t.mark();
        const sent = await callAs(t, 'rep1@example.com', 'sendQuoteEmail', payload, 'user');
        const d = await t.since(m);
        const snaps = (await t.all('QuoteSendSnapshot')).filter((s) => s.quote_id === q.id);
        const after = await t.get('Quote', q.id);
        const views = (await t.all('QuoteView')).filter((v) => v.quote_id === q.id);
        const queued = (await t.all('ScheduledEmail'))[0] || {};
        const token = snaps[0]?.token || '';
        const linkPinned = !!token && String(sent.json?.body_text || '').includes(`/public-quote/${q.id}/${token}`);
        const toCustomer = toList(queued.to_emails).includes('pat.example@example.test');
        const ok = blocked.status === 403 && sent.status === 200 && snaps.length === 1 && linkPinned && views.length === 0 && !!after.last_sent_at && toCustomer;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `A fake quote ${q.quote_number} marked "pending approval", with one view left from an earlier send. Undo window set to 30 seconds (the minimum).`,
            'rep1 sends the quote email to pat.example@example.test (sendQuoteEmail).',
            'An admin approves the quote; rep1 sends again. The test reads the queued email, the sent-version record and the quote.',
          ],
          expected: 'First send refused. Second send: one sent version recorded with the recipient, the link in the message ends with that version\'s token, old views cleared, last-sent date stamped, the email queued to the customer behind the Undo window.',
          observed: `While pending: HTTP ${blocked.status} "${blocked.json?.error || ''}". After approval: HTTP ${sent.status}, queued for ${sent.json?.delay_seconds}s, queued email to ${queued.to_emails || '(none)'}, status "${queued.status || '(none)'}". Sent versions: ${snaps.length} (version ${snaps[0]?.version_number}, recipients ${JSON.stringify(snaps[0]?.recipients || [])}). Link pinned to the version: ${linkPinned ? 'yes' : 'no'}. Views left: ${views.length}. last_sent_at: ${after.last_sent_at ? 'set' : 'not set'}. Emails handed to the mail service during the call: ${d.emails.length}.`,
          code: {
            says: 'The server refuses a pending-approval quote for anyone but admins and sales managers, creates the sent-version snapshot, rewrites plain quote links to the versioned link, queues the email behind the Undo window, then clears old views.',
            excerpts: [
              at(t, SEND, /Approval gate: a quote awaiting approval/, 0, 12, 'Approval gate'),
              at(t, SEND, /let sentVersionToken = version_token/, 0, 22, 'Freeze the version and pin the link'),
            ],
          },
          table: { title: 'Sent version recorded', columns: [['version_number', 'Version'], ['recipients', 'Recipients'], ['total', 'Total'], ['sent_by_email', 'Sent by']], rows: snaps, highlight: ['version_number', 'recipients'] },
          where: lineOf(t, SEND, /Approval gate: a quote awaiting approval/),
          related: 'No issue. (How the frozen version is used when the customer signs is covered by Q04.)',
          note: 'Recipients are whatever the sender types; the server does not compare them with the customer email on the quote (the rep may legitimately add a spouse). The lab does not wait out the Undo window (minimum 30 seconds), so the hand-over to the mail service after the window is not part of this test. The frozen version is written to the local upload folder.',
        });
      },
    },
    {
      id: 'Q18', area: 'Quote PDF and sending', title: 'Any signed-in rep can freeze a "sent version" of another rep\'s quote and get its customer link',
      plain: 'The function that freezes a sent version of a quote checks only that the request comes from a logged-in account, whatever its role. It reads the quote with full access and returns a working customer-link token and the quote total, whoever owns the quote.',
      why: 'The version token is all the customer page needs, so a rep (or anyone with a login to the app, whatever their role — including a subcontractor or installer account) can open another rep\'s customer quote, and the quote\'s send history shows a send that never went to the customer.',
      see: 'In the quote\'s send history, a version "sent" by rep2 on rep1\'s quote.',
      impact: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can freeze a "sent version" of any quote and get its customer link, so customer quotes are readable by every login, and the send history shows sends that never happened.',
      reproduce: [
        'Log in as rep2 at http://127.0.0.1:5173.',
        '(developer) Call createQuoteSendSnapshot as rep2 with the id of one of rep1\'s quotes.',
        'Open /public-quote/<quote id>/<returned token>: rep1\'s customer quote is shown.',
        'Log in as rep1: the quote\'s send history lists a version made by rep2.',
      ],
      register: ['S11'],
      async run(t) {
        const q = await quote(t);
        const anon = await t.call('createQuoteSendSnapshot', { quote_id: q.id });
        const ruleOk = await allows(t, 'rep2@example.com', 'user', 'Quote', 'read', await t.get('Quote', q.id));
        const r2 = await callAs(t, 'rep2@example.com', 'createQuoteSendSnapshot', { quote_id: q.id, channel: 'copy_link' }, 'user');
        const r1 = await callAs(t, 'rep1@example.com', 'createQuoteSendSnapshot', { quote_id: q.id, channel: 'email', recipients: ['pat.example@example.test'] }, 'user');
        const snaps = (await t.all('QuoteSendSnapshot')).filter((s) => s.quote_id === q.id);
        const leak = !ruleOk && r2.status === 200 && !!r2.json?.token;
        return t.result({
          result: leak ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} (rep1, total $24,000).`,
            'With no login, ask for a sent version (createQuoteSendSnapshot).',
            'Signed in as rep2 (not on the quote), ask for one.',
            'Then rep1 asks for one, as a normal send would.',
          ],
          expected: 'Only staff allowed to read the quote (its rep, managers, admins and back-office roles) can freeze a version of it; versions are numbered 1, 2, ...',
          observed: `No login: HTTP ${anon.status} "${anon.json?.error || ''}" (refused, correct). Quote read rule for rep2: ${ruleOk ? 'allowed' : 'refused'}. rep2: HTTP ${r2.status}, token ${r2.json?.token ? 'returned' : 'none'}, version ${r2.json?.version_number}, total $${r2.json?.total}. rep1: HTTP ${r1.status}, version ${r1.json?.version_number}.`,
          code: {
            says: 'The function checks only for a login and passes the quote id to the shared snapshot code, which reads the quote, lines and materials as the service role.',
            excerpts: [
              at(t, SNAPFN, /const user = await base44\.auth\.me\(\)/, 0, 10, 'Login only, no access check'),
              at(t, SNAPLIB, /export async function buildPublicQuotePayload/, 0, 6, 'Reads with full access'),
            ],
          },
          table: { title: 'Sent versions of the quote', columns: [['version_number', 'Version'], ['sent_by_email', 'Frozen by'], ['channel', 'Channel'], ['recipients', 'Recipients']], rows: snaps, highlight: ['sent_by_email'] },
          where: lineOf(t, SNAPFN, /const user = await base44\.auth\.me\(\)/),
          related: 'S11 (mentions createQuoteSendSnapshot).',
          note: 'Version numbering works (1 then 2). Internal cost and commission fields are removed from the frozen copy by a deny-list (S11 notes new fields leak by default).',
        });
      },
    },

    // ───────────────────────────────────────────── approvals
    {
      id: 'Q19', area: 'Approvals', title: 'Approval request: the right managers are emailed, but the in-app alert uses a type the database does not accept',
      plain: 'When a quote is marked "pending approval", an automation emails every admin and the sales managers of that region (managers with no regions get all). It also creates an in-app alert of type "approval", which is not one of the allowed alert types.',
      why: 'If Base44 rejects the alert, the approvers get the email but no in-app badge, and the function reports an error; approvals then wait longer.',
      see: 'Admins and the Ontario manager receive "Quote Approval Request" emails; check whether the bell shows the alert on live.',
      impact: 'If Base44 refuses the "approval" alert type, approvers get the email but no in-app badge and the function reports an error, so quotes waiting for approval sit longer and reps cannot send them.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and submit a quote for approval.',
        'Log in as an admin or the region\'s sales manager: the "Quote Approval Request" email arrives.',
        'Check the bell icon for the in-app alert (on live; the lab database accepts any type).',
        '(developer) Check the function log of notifyQuoteApprovalRequest for an error about the Notification type "approval".',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user('mgr.on@example.com', 'sales_manager', { managed_regions: ['Ontario'] });
        await t.user('mgr.bc@example.com', 'sales_manager', { managed_regions: ['British Columbia'] });
        await t.user('mgr.all@example.com', 'sales_manager', { managed_regions: [] });
        const empty = await t.call('notifyQuoteApprovalRequest', {});
        const q = await quote(t, { approval_status: 'pending_approval' });
        const wf = t.workflow('Quote Submitted for Approval — Notify Managers');
        const m = await t.mark();
        const fired = await t.fire('Quote Submitted for Approval — Notify Managers', { type: 'update', data: await t.get('Quote', q.id), old_data: { ...q, approval_status: 'none' }, changed_fields: ['approval_status'] });
        const d = await t.since(m);
        const want = [...new Set([...(await adminEmails(t)), 'mgr.on@example.com', 'mgr.all@example.com'])].sort();
        const got = recipientsOf(d);
        const notes = await t.all('Notification');
        const types = [...new Set(notes.map((n) => n.type))];
        const badType = types.filter((x) => !notificationTypes().includes(x));
        const right = sameSet(got, want) && !got.includes('mgr.bc@example.com');
        return t.result({
          result: !right ? t.YES : (badType.length ? t.LIVE : t.NO),
          steps: [
            'Users: an admin, an Ontario sales manager, a BC sales manager and a manager with no regions.',
            'The approval function is called with nothing at all.',
            `An Ontario quote ${q.quote_number} changes to "pending approval"; the automation "${wf.name}" applies (its condition: approval_status changed and is pending_approval) and calls ${wf.steps[0]?.function_name}.`,
          ],
          expected: 'No email for an empty call. Emails and in-app alerts to every admin, the Ontario manager and the all-regions manager; none to the BC manager. Alerts use an allowed type (pending_approval).',
          observed: `Empty call: HTTP ${empty.status} "${empty.json?.error || ''}". Automation answered ${fired.runs[0]?.status} ${JSON.stringify(fired.runs[0]?.json)}. Emailed: ${shown(got)}. In-app alerts: ${notes.length}, type ${types.join(', ') || '(none)'}${badType.length ? ` (not in the Notification type list: ${notificationTypes().join(', ')})` : ''}.`,
          code: {
            says: 'Recipients are all admins plus managers whose regions include the quote\'s region (or who have none). The alert is created with type "approval"; the Notification table only lists pending_approval, approved, rejected and a few others.',
            excerpts: [
              at(t, APPROVAL_REQ, /const relevantManagers = salesManagers\.filter/, 0, 7, 'Who is notified'),
              at(t, APPROVAL_REQ, /type: 'approval',/, 3, 6, 'Alert type "approval"'),
              at(t, NOTIF_SCHEMA, /"enum": \[/, 0, 8, 'Allowed alert types'),
            ],
          },
          where: lineOf(t, APPROVAL_REQ, /type: 'approval',/),
          related: 'New. (NEW-N6: the email\'s link follows the caller\'s Origin header.)',
          note: 'The lab database does not check allowed values, so the alerts were saved here. Whether Base44 refuses the value (and so fails the whole send with an error after some emails went out) needs a live check.',
        });
      },
    },
    {
      id: 'Q20', area: 'Approvals', title: 'Anyone on the internet who knows the app’s address — no login needed — can make the system send an "Approved" email with any text to any address',
      plain: 'The function that tells a requester their approval was granted or rejected needs no login and takes the recipient, the item name and the reviewer\'s notes from the request. The notes go into the email unescaped.',
      why: 'Anyone on the internet (not a staff member, not a customer — any stranger) can send official-looking "Your quote has been approved — sign here" emails from the company\'s system to customers or staff, with their own links.',
      see: 'An "Approved" email in the outbox to an outside address with the link written into the request.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed (check on live that Base44 lets this through without a login) — can make the company\'s mail system send "Your quote has been approved" emails with their own links to customers or staff. This is a ready-made phishing tool that also damages the email domain\'s reputation.',
      reproduce: [
        '(developer) Without logging in, call notifyApprovalDecision with requester_email outsider@example.test, decision "approved", item_type "Quote" and notes containing <a href="https://phish.example.test/pay">Pay your deposit here</a>.',
        'Log in as admin at http://127.0.0.1:5173 and open Email Logs (or the lab outbox): an "Approved" email to outsider@example.test.',
        'Open that email: the notes appear as a working "Pay your deposit here" link, sent from the company\'s address.',
      ],
      register: ['S5', 'S20'],
      async run(t) {
        const m = await t.mark();
        const r = await t.call('notifyApprovalDecision', {
          requester_email: 'outsider@example.test', decision: 'approved', item_type: 'Quote', item_label: 'TC-LAB5001',
          customer_name: 'PAT EXAMPLE', reviewed_by: 'Tri Coast Finance', notes: '<a href="https://phish.example.test/pay">Pay your deposit here</a>',
        });
        const d = await t.since(m);
        const crash = await t.call('notifyApprovalDecision', { requester_email: 'outsider@example.test', decision: 'rejected' });
        const mail = coreBodies(d).find((e) => lc(e.to) === 'outsider@example.test');
        const link = !!mail && mail.body.includes('<a href="https://phish.example.test/pay">');
        return t.result({
          result: r.status === 200 && mail ? t.YES : t.NO,
          steps: [
            'With no login, the test asks for an approval-decision email to outsider@example.test, decision "approved", with notes holding a payment link (notifyApprovalDecision).',
            'Then again with no item type.',
          ],
          expected: 'Only the app itself (an approver acting in the app) can trigger this email, and only to the person who made the request.',
          observed: `HTTP ${r.status}. Email: ${mail ? `"${mail.subject}" to ${mail.to}, link ${link ? 'present as a working tag' : 'not present'}` : 'none'}. Without item type: HTTP ${crash.status} "${crash.json?.error || ''}".`,
          code: {
            says: 'The function never checks who is calling and sends to requester_email from the request. Notes and labels are put into the HTML as given.',
            excerpts: [
              at(t, APPROVAL_DEC, /const base44 = createClientFromRequest\(req\);/, 0, 16, 'No caller check; everything from the request'),
              at(t, APPROVAL_DEC, /base44\.asServiceRole\.integrations\.Core\.SendEmail/, 1, 7, 'Sent to the given address'),
            ],
          },
          where: lineOf(t, APPROVAL_DEC, /const base44 = createClientFromRequest\(req\);/),
          related: 'S5 (names notifyApprovalDecision), S20.',
          note: 'The in-app alert types "approval_approved"/"approval_rejected" are also not in the Notification type list (that write is caught, so the email still goes).',
        });
      },
    },

    // ───────────────────────────────────────────── archive and reactivation
    {
      id: 'Q21', area: 'Archive and reactivation', title: 'Delete and restore work as designed, but a restore leaves no valid history entry',
      plain: 'Deleting a quote moves it and its add-ons to the Deleted Archive and is refused when any quote in the tree is sold. Only admins can restore. The restore writes its history entry with a field name the history table does not have, and without the required "action".',
      why: 'The quote\'s activity history is the audit trail. A restore that is not recorded makes it look as if a deleted quote came back by itself.',
      see: 'After a restore, the quote\'s activity feed has the delete entry but no restore entry (on live).',
      impact: 'Restores of deleted quotes leave no valid history entry on Base44, so the audit trail shows a deleted quote coming back with no explanation. The delete and restore themselves work.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and delete a quote that has a sold add-on: refused. Delete an unsold quote with an unsold add-on: both go to the Deleted Archive.',
        'As the rep, try Restore: refused. Log in as admin and Restore it: both come back.',
        'Open the quote\'s activity feed (on live): the delete entry is there, the restore entry is missing.',
      ],
      register: ['NEW-FLD-1'],
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        const p1 = await quote(t, { quote_number: 'TC-LAB6001' });
        const c1 = await quote(t, { quote_number: 'TC-LAB6001-A', parent_quote_id: p1.id, status: 'Sold' });
        const p2 = await quote(t, { quote_number: 'TC-LAB6002' });
        const c2 = await quote(t, { quote_number: 'TC-LAB6002-A', parent_quote_id: p2.id });
        const soldTry = await callAs(t, 'rep1@example.com', 'archiveQuote', { quote_id: p1.id }, 'user');
        const arch = await callAs(t, 'rep1@example.com', 'archiveQuote', { quote_id: p2.id }, 'user');
        const repRestore = await callAs(t, 'rep1@example.com', 'restoreQuote', { quote_id: p2.id }, 'user');
        const midP2 = await t.get('Quote', p2.id);
        const adminRestore = await callAs(t, ADMIN, 'restoreQuote', { quote_id: p2.id }, 'admin');
        const rows = await Promise.all([p1, c1, p2, c2].map((x) => t.get('Quote', x.id)));
        const logs = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === p2.id);
        const restoreLog = logs.find((l) => /restored/i.test(l.description || ''));
        const flowOk = soldTry.status === 400 && !rows[0].is_deleted && arch.json?.archived === 2 && repRestore.status === 403 && midP2.is_deleted === true && adminRestore.json?.restored === 2 && !rows[2].is_deleted && !rows[3].is_deleted;
        const logBad = !restoreLog || !restoreLog.action;
        return t.result({
          result: flowOk && logBad ? t.YES : (flowOk ? t.NO : t.YES),
          steps: [
            'Quote TC-LAB6001 with a SOLD add-on, and quote TC-LAB6002 with an unsold add-on (all rep1).',
            'rep1 deletes TC-LAB6001, then TC-LAB6002 (archiveQuote).',
            'rep1 tries to restore TC-LAB6002 (restoreQuote); then an admin restores it.',
          ],
          expected: 'Delete of the sold tree refused, nothing hidden. TC-LAB6002 and its add-on archived together. Rep refused; admin restores both. Each step leaves an activity entry with an action.',
          observed: `Sold tree: HTTP ${soldTry.status} "${soldTry.json?.error || ''}"; TC-LAB6001 deleted = ${rows[0].is_deleted ?? false}. Unsold tree: archived ${arch.json?.archived}. Rep restore: HTTP ${repRestore.status}. Admin restore: restored ${adminRestore.json?.restored}; is_deleted now ${rows[2].is_deleted} / ${rows[3].is_deleted}. Restore history entry: ${restoreLog ? `action = ${restoreLog.action ?? '(missing)'}, activity_type = ${restoreLog.activity_type ?? '(none)'}` : 'none'}.`,
          code: {
            says: 'archiveQuote checks every quote in the add-on tree for Sold before archiving anything. restoreQuote is admin-only, but its log entry sets activity_type, which the history table does not have, and leaves out action, which is required. The failure is caught and only logged to the console.',
            excerpts: [
              at(t, ARCHIVE, /const sold = await findSoldQuotesInTree/, 0, 6, 'Sold check over the whole tree'),
              at(t, RESTORE, /QuoteActivityLog\.create\(\{/, 1, 9, 'Restore log: activity_type, no action'),
              at(t, LOG_SCHEMA, /"required": \[/, 0, 5, 'action is required'),
            ],
          },
          table: { title: 'Quotes after the test', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['is_deleted', 'Deleted'], ['deleted_by', 'Deleted by']], rows, highlight: ['is_deleted'] },
          where: lineOf(t, RESTORE, /activity_type: 'status_change'/),
          related: 'NEW-FLD-1 (restoreQuote logs activity_type instead of action). The shared helper without the sold check is Q45.',
          note: 'The lab database does not enforce required fields, so the entry was saved here without an action; Base44 would refuse it and the function would swallow the error. The data-rule check that a rep may only delete quotes they can read is not tested (the lab does not enforce data rules).',
        });
      },
    },
    {
      id: 'Q22', area: 'Archive and reactivation', title: 'A rep can ask to reactivate an archived quote; only a manager or admin can decide, once',
      plain: 'A rep cannot bring back an auto-archived quote directly. They send a request; every admin and sales manager is emailed and alerted; a second request while one is pending is refused; approving puts the quote back to New with approval required.',
      why: 'Old prices must be reviewed before an archived quote is sent again.',
      see: 'Approvals page shows one pending request; after approval the quote is active, New, pending approval.',
      impact: 'Works today. If it regressed, reps could bring archived quotes with outdated prices back to customers without review, or approvers would not be told about requests.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173, open an Auto-Archived quote and click Request Reactivation with a reason.',
        'Click it again: refused (a request is already pending).',
        'Log in as a sales manager, open Approvals and approve the request.',
        'The quote is back on the active list as New and pending approval.',
      ],
      register: [],
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user('mgr.on@example.com', 'sales_manager', { managed_regions: ['Ontario'] });
        const q = await quote(t, { lifecycle_state: 'archived', lifecycle_archived_at: iso(5 * DAY), status: 'Pending' });
        const m = await t.mark();
        const req1 = await callAs(t, 'rep1@example.com', 'requestQuoteReactivation', { quote_id: q.id, reason: 'Customer called back, wants to go ahead' }, 'user');
        const d = await t.since(m);
        const req2 = await callAs(t, 'rep1@example.com', 'requestQuoteReactivation', { quote_id: q.id }, 'user');
        const direct = await callAs(t, 'rep1@example.com', 'reactivateQuote', { quote_id: q.id }, 'user');
        const repDecide = await callAs(t, 'rep1@example.com', 'decideQuoteReactivation', { request_id: req1.json?.request?.id, decision: 'approved' }, 'user');
        const dec = await callAs(t, 'mgr.on@example.com', 'decideQuoteReactivation', { request_id: req1.json?.request?.id, decision: 'approved', note: 'ok, re-price' }, 'sales_manager');
        const again = await callAs(t, ADMIN, 'decideQuoteReactivation', { request_id: req1.json?.request?.id, decision: 'closed' }, 'admin');
        const after = await t.get('Quote', q.id);
        const reqRec = (await t.all('QuoteReactivationRequest'))[0] || {};
        const want = [...new Set([...(await adminEmails(t)), 'mgr.on@example.com'])].sort();
        const got = recipientsOf(d);
        const ok = req1.status === 200 && req2.status === 409 && direct.status === 403 && repDecide.status === 403 && dec.status === 200 && again.status === 409
          && after.lifecycle_state === 'active' && after.status === 'New' && after.approval_status === 'pending_approval' && sameSet(got, want);
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `An auto-archived quote ${q.quote_number} (rep1). Users: an admin and an Ontario sales manager.`,
            'rep1 requests reactivation (requestQuoteReactivation), then requests again.',
            'rep1 tries to reactivate directly (reactivateQuote) and to approve the request (decideQuoteReactivation).',
            'The sales manager approves; then an admin tries to close the same request.',
          ],
          expected: 'Request saved and approvers emailed; second request 409; rep refused twice (403); manager approval reactivates the quote as New + pending approval; a second decision 409.',
          observed: `Request: ${req1.status}; emailed ${shown(got)}. Second request: ${req2.status}. Rep direct: ${direct.status}; rep decide: ${repDecide.status}. Manager approve: ${dec.status}; admin afterwards: ${again.status}. Quote now: lifecycle ${after.lifecycle_state}, status ${after.status}, approval ${after.approval_status}, review required ${after.lifecycle_review_required}. Request: ${reqRec.status}, decided by ${reqRec.decided_by_email}.`,
          code: {
            says: 'Requests are refused when one is pending; deciding is limited to admin and sales_manager and refused once decided; approval reuses the shared reactivation code.',
            excerpts: [
              at(t, DECIDE, /const DECIDER_ROLES/, 0, 1, 'Who may decide'),
              at(t, DECIDE, /if \(request\.status !== 'Pending'\)/, 0, 3, 'Decide once'),
              at(t, REACTLIB, /lifecycle_state: 'active',/, 1, 13, 'What reactivation sets'),
            ],
          },
          table: { title: 'Reactivation request', columns: [['quote_number', 'Quote'], ['requested_by_email', 'Requested by'], ['status', 'Status'], ['decided_by_email', 'Decided by'], ['decision_note', 'Note']], rows: [reqRec], highlight: ['status'] },
          where: REQ_REACT,
          related: 'No issue.',
          note: 'The request email\'s button link follows the caller\'s Origin header (see NEW-N6).',
        });
      },
    },
    {
      id: 'Q23', area: 'Archive and reactivation', title: 'Reactivating an archived quote that has since been sold turns it back to "New"',
      plain: 'A quote can be auto-archived at 60 days and sold afterwards; until the nightly job restores it, it sits in Auto-Archived with status Sold. The Reactivate button (and approving a rep\'s request) always sets the status to New and approval to pending, without checking for Sold.',
      why: 'A sold job falls out of sold reports, commission, scheduling and the contract value checks, and needs approval again. The safer "restore sold jobs" tool keeps the status, so the two paths disagree.',
      see: 'After Reactivate, the sold job shows status New and "pending approval".',
      impact: 'A sold job that was auto-archived and then reactivated turns back into an unsold "New" quote needing approval, so it drops out of sold reports, commission, scheduling and contract checks.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and find a quote in Auto-Archived whose status is Sold (archived at 60 days, sold afterwards).',
        'Click Reactivate.',
        'Open the quote: status New, approval "pending approval"; it is no longer listed among sold jobs.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        const q = await quote(t, { status: 'Sold', lifecycle_state: 'archived', lifecycle_archived_at: iso(3 * DAY), sold_date: dayOf(-DAY), approval_status: 'approved', contract_value: 24000 });
        const r = await callAs(t, ADMIN, 'reactivateQuote', { quote_id: q.id }, 'admin');
        const after = await t.get('Quote', q.id);
        const logs = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id);
        return t.result({
          result: after.status !== 'Sold' ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} with status Sold (sold yesterday) still in Auto-Archived (archived 3 days ago).`,
            'An admin clicks Reactivate (reactivateQuote).',
          ],
          expected: 'The quote comes back to the active list still Sold and approved (as restoreAutoArchivedSoldJobs does), or the action is refused for sold quotes.',
          observed: `HTTP ${r.status}, previous status ${r.json?.previous_status}. Quote now: status ${after.status}, approval ${after.approval_status}, lifecycle ${after.lifecycle_state}, sold_date ${after.sold_date || '(none)'}. History: ${logs.map((l) => `${l.old_value} -> ${l.new_value}`).join('; ')}.`,
          code: {
            says: 'The shared reactivation code checks only that the quote is archived or trashed, then always writes status New and approval pending.',
            excerpts: [
              at(t, REACTLIB, /if \(quote\.lifecycle_state !== LIFECYCLE_ARCHIVED/, 0, 3, 'Only checks archived/trashed'),
              at(t, REACTLIB, /status: 'New',/, 0, 3, 'Status forced to New'),
            ],
          },
          table: { title: 'The quote before and after', columns: [['when', 'When'], ['status', 'Status'], ['approval_status', 'Approval'], ['lifecycle_state', 'Lifecycle']], rows: [{ when: 'Before', ...q }, { when: 'After', ...after }], highlight: ['status', 'approval_status'] },
          where: lineOf(t, REACTLIB, /status: 'New',/),
          related: 'New (the same un-selling effect as the register\'s "Restore version" item, by a different path).',
          note: 'restoreAutoArchivedSoldJobs\' own comments say quotes archived at 60 days can be sold afterwards. The same happens through decideQuoteReactivation, which calls the same code.',
        });
      },
    },

    // ───────────────────────────────────────────── custom line items
    {
      id: 'Q24', area: 'Custom line items', title: 'A custom item waiting for approval alerts nobody unless roles are ticked in its notification rule',
      plain: 'When a rep adds a custom (non-catalog) item, it waits for approval and the line-item automation should alert the approvers. If the "custom line item pending" notification rule has never been saved in Settings, the code alerts no one. Once a rule is saved, only the roles ticked in it are alerted (by default none). Two older functions that also send this alert, each to a different list, are no longer connected and need no login.',
      why: 'Custom items carry prices outside the catalog and block the quote until approved. If no one is told, quotes stall without anyone knowing why.',
      see: 'After a rep adds a custom item, no approver has an alert or email, until an admin saves the rule in Settings > Notifications.',
      impact: 'Quotes with custom (non-catalog) items stall waiting for approval because no approver is told, unless an admin happened to save the notification rule (Settings > Notifications) with roles ticked. Customers wait and sales are lost.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and check Settings > Notifications: the "custom line item pending" rule has never been saved (or has no roles ticked).',
        'Log in as a rep, add a custom line item to a quote and save.',
        'Log in as an admin or estimator: no alert and no email about the pending item.',
        'Save the rule with admin + estimator ticked, add another custom item: now they are alerted.',
      ],
      register: ['NEW-LEFT-2'],
      severity: 'Medium',
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user('estimator@example.com', 'estimator');
        await t.user('mgr.on@example.com', 'sales_manager', { managed_regions: ['Ontario'] });
        const q = await quote(t);
        const line = await serviceLine(t, q.id, 'LAB CUSTOM NICHE', 650, { is_custom: true, approval_status: 'Pending' });
        const rec = await t.get('ServiceLineItem', line.id);
        const ev = { event_type: 'create', type: 'create', entity_name: 'ServiceLineItem', entity_id: line.id, data: rec, old_data: null };
        const alerted = (d) => [...new Set((d.created.Notification || []).map((n) => lc(n.user_email)))].sort();
        const m1 = await t.mark();
        const noRule = await t.callAsService('onServiceLineItemChange', { event: ev });
        const d1 = await t.since(m1);
        const ruleRec = await t.svc().NotificationRule.create({ notification_key: 'custom_line_item_pending', enabled: true });
        const m1a = await t.mark();
        const emptyRule = await t.callAsService('onServiceLineItemChange', { event: ev });
        const d1a = await t.since(m1a);
        await t.svc().NotificationRule.update(ruleRec.id, { enabled_roles: ['admin', 'estimator'] });
        const m1b = await t.mark();
        const withRule = await t.callAsService('onServiceLineItemChange', { event: ev });
        const d1b = await t.since(m1b);
        const m2 = await t.mark();
        const other = await t.fire('Notify on Custom Line Item Approval Change', { type: 'create', data: rec });
        const d2 = await t.since(m2);
        const m3 = await t.mark();
        const old1 = await t.call('notifyAdminCustomLineItemPending', { event: { type: 'create', entity_name: 'ServiceLineItem' }, data: rec });
        const d3 = await t.since(m3);
        const m4 = await t.mark();
        const old2 = await t.call('notifyOnCustomLineItemChange', { event: { type: 'create', entity_name: 'ServiceLineItem' }, data: rec });
        const d4 = await t.since(m4);
        const nobody = alerted(d1).length === 0 && d1.emails.length === 0;
        return t.result({
          result: nobody ? t.YES : t.NO,
          steps: [
            'Users: an admin, an estimator and an Ontario sales manager. No notification rule saved yet.',
            `A custom line "LAB CUSTOM NICHE" ($650, Pending) is added to ${q.quote_number}.`,
            'The automation "Service Line Item Change Audit" passes the whole trigger to onServiceLineItemChange; the lab calls it with that shape as the service account (the kit cannot fill "${ .trigger }").',
            'The rule "custom_line_item_pending" is saved enabled with no roles ticked (the table fills roles with an empty list) and the call repeated; then roles admin + estimator are ticked and the call repeated.',
            'The second automation "Notify on Custom Line Item Approval Change" (condition is_custom = true) is fired as the lab fires workflows with empty args.',
            'The two unconnected functions notifyAdminCustomLineItemPending and notifyOnCustomLineItemChange are called with no login and the same record.',
          ],
          expected: 'Approvers are alerted even when the rule was never saved or has no roles ticked (the code intends admin + estimator as the default).',
          observed: `No rule: HTTP ${noRule.status}, alerts to ${shown(alerted(d1))}, ${d1.emails.length} email(s). Rule saved, no roles: HTTP ${emptyRule.status}, ${alerted(d1a).length} alert(s). Rule with admin + estimator: alerts to ${shown(alerted(d1b))}, ${d1b.emails.length} email(s); sales manager ${alerted(d1b).includes('mgr.on@example.com') ? 'included' : 'not included'}. Second automation: ${JSON.stringify(other.runs[0]?.json)}, ${(d2.created.Notification || []).length} alert(s). notifyAdminCustomLineItemPending (no login): HTTP ${old1.status}, alerts to ${shown(alerted(d3))}. notifyOnCustomLineItemChange (no login): HTTP ${old2.status}, alerts to ${shown(alerted(d4))}.`,
          code: {
            says: 'With no rule record the role list is empty, so nobody is alerted. The fallback "admin, estimator" applies only to a rule whose roles field is missing, but the table fills it with an empty list, so the fallback is never used: only roles ticked in the rule are alerted. The second automation calls the same function with no args; it then finds no event type and does nothing. The older functions use their own lists and no caller check.',
            excerpts: [
              at(t, SLI, /const enabledRoles = \(rule && rule\.enabled !== false\)/, 0, 3, 'No rule record = empty list'),
              at(t, 'base44/entities/NotificationRule.jsonc', /"enabled_roles": {/, 0, 6, 'Roles default to an empty list'),
              at(t, SLI, /const trigger = body\?\.event \|\| body;/, 0, 3, 'Needs event_type'),
              at(t, CLI_PENDING, /const recipients = allUsers\.filter/, 0, 1, 'Older list: admin + sales_manager'),
            ],
          },
          where: lineOf(t, SLI, /const enabledRoles = \(rule && rule\.enabled !== false\)/),
          related: 'New (the same "rule never saved = nobody told" pattern as the sale notices). NEW-LEFT-2 for notifyOnCustomLineItemChange (called here with no login).',
          note: 'Whether live has a saved "custom_line_item_pending" rule is not known here; check Settings > Notifications. What Base44 passes to a workflow step with empty args is not known (see Leads H19); if it passes event_type, the second automation would send the same alerts a second time. The owner may also want sales managers on the list.',
        });
      },
    },
    {
      id: 'Q25', area: 'Custom line items', title: 'The history says the rep approved their own custom item',
      plain: 'When an admin approves a custom item, the rep is notified correctly, but the activity history records the approval under the person who created the item (the rep), not the admin who approved it.',
      why: 'The history is the audit trail for price exceptions. It shows reps approving their own prices, and hides who really approved.',
      see: 'Quote activity feed: "Custom item ... approved" by Test Rep One.',
      impact: 'The audit trail for price exceptions shows reps approving their own custom prices and hides the admin who really approved, which undermines price control and any later dispute.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and add a custom line item to a quote.',
        'Log in as admin and approve the item.',
        'Open the quote\'s activity feed: "Custom item ... approved" is credited to the rep.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        const q = await quote(t);
        const line = await serviceLine(t, q.id, 'LAB CUSTOM BENCH', 900, { is_custom: true, approval_status: 'Pending' });
        await t.setFields('ServiceLineItem', line.id, { created_by: 'rep1@example.com' });
        const before = await t.get('ServiceLineItem', line.id);
        await t.svc().ServiceLineItem.update(line.id, { approval_status: 'Approved', approved_unit_price: 900, approved_by: ADMIN, approved_at: new Date().toISOString() });
        await t.setFields('ServiceLineItem', line.id, { updated_by: ADMIN });
        const after = await t.get('ServiceLineItem', line.id);
        const wf = t.workflow('Log Custom Service Item Approvals');
        const fired = await t.fire('Log Custom Service Item Approvals', { type: 'update', data: after, old_data: before });
        const m = await t.mark();
        const notify = await t.callAsService('onServiceLineItemChange', { event: { event_type: 'update', type: 'update', entity_name: 'ServiceLineItem', data: after, old_data: before } });
        const d = await t.since(m);
        const logs = (await t.all('QuoteActivityLog')).filter((l) => l.action === 'custom_item_approved');
        const repTold = (d.created.Notification || []).some((n) => lc(n.user_email) === 'rep1@example.com' && n.type === 'approved');
        const wrongActor = logs[0] && lc(logs[0].actor_email) !== ADMIN;
        return t.result({
          result: wrongActor ? t.YES : t.NO,
          steps: [
            `rep1 adds custom line "LAB CUSTOM BENCH" ($900, Pending) to ${q.quote_number}.`,
            `${ADMIN} approves it (approved_by set to the admin).`,
            `The automation "${wf.name}" (condition is_custom = true) calls ${wf.steps[0]?.function_name}; the line-item automation calls onServiceLineItemChange (lab: as the service account).`,
          ],
          expected: 'History entry "custom item approved" with the admin as actor; rep1 alerted and emailed that it was approved.',
          observed: `History: ${logs.map((l) => `"${l.description}" by ${l.actor_email}`).join('; ') || 'none'} (workflow answered ${fired.runs[0]?.status}). Rep alert: ${repTold ? 'yes' : 'no'}; emails: ${d.emails.map((e) => `"${e.subject}" to ${e.to}`).join('; ') || 'none'}.`,
          code: {
            says: 'For custom line items the log takes the actor from data.created_by, the person who added the line, even for approval and rejection entries. approved_by on the record is not used.',
            excerpts: [
              at(t, LOG, /ServiceLineItem changes \(custom items only\)/, 0, 4, 'Actor = creator of the line'),
              at(t, LOG, /Pending: 'custom_item_pending'/, 2, 16, 'Approval entry written with that actor'),
            ],
          },
          table: { title: 'Approval history entries', columns: [['description', 'Entry'], ['actor_email', 'Actor'], ['old_value', 'From'], ['new_value', 'To']], rows: logs, highlight: ['actor_email'] },
          where: lineOf(t, LOG, /ServiceLineItem changes \(custom items only\)/),
          related: 'New.',
          note: 'On Base44 created_by is the creator\'s email, as set here. The rep notification path works.',
        });
      },
    },
    {
      id: 'Q26', area: 'Custom line items', title: 'A custom item sent back for approval an hour ago is reported as "waiting over 48 hours"',
      plain: 'Every 6 hours a check alerts approvers about custom items pending for more than 48 hours. It measures from the day the line was created, not from when it went to Pending. An item approved days ago and edited back to Pending today is reported at once.',
      why: 'False "overdue" alerts teach approvers to ignore the alert, so real overdue items wait.',
      see: 'The "over 48 hours" email lists an item that went to Pending an hour ago.',
      impact: 'Approvers get false "waiting over 48 hours" alerts for items that just went back to pending, learn to ignore the alert, and real overdue items wait longer.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and approve an old custom line item (created several days ago).',
        'As the rep, edit it so it goes back to Pending.',
        '(developer) Run notifyCustomLineItemStaleApproval (the 6-hourly check).',
        'The "over 48 hours" email and alert list the item that has been pending for minutes.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        const q = await quote(t);
        const a = await serviceLine(t, q.id, 'LAB CUSTOM SHELF (re-submitted today)', 400, { is_custom: true, approval_status: 'Pending', approved_at: iso(4 * DAY) });
        await t.setFields('ServiceLineItem', a.id, { created_date: iso(5 * DAY), updated_date: iso(HOUR) });
        const b = await serviceLine(t, q.id, 'LAB CUSTOM LEDGE (new today)', 300, { is_custom: true, approval_status: 'Pending' });
        await t.setFields('ServiceLineItem', b.id, { created_date: iso(HOUR), updated_date: iso(HOUR) });
        const m = await t.mark();
        const r1 = await t.callAsService('notifyCustomLineItemStaleApproval', {});
        const d = await t.since(m);
        const r2 = await t.callAsService('notifyCustomLineItemStaleApproval', {});
        const lines = (await t.all('ServiceLineItem')).map((x) => ({ ...x, waited_since_pending: '1 hour', counted_from_created: `${Math.round((Date.now() - Date.parse(x.created_date)) / HOUR)} hours` }));
        const alertTypes = [...new Set((d.created.Notification || []).map((n) => n.type))];
        const flagged = r1.json?.staleCount > 0;
        return t.result({
          result: flagged ? t.YES : t.NO,
          steps: [
            'Line A: created 5 days ago, approved 4 days ago, edited back to Pending 1 hour ago. Line B: created Pending 1 hour ago.',
            'The 6-hourly check runs (notifyCustomLineItemStaleApproval, called directly as the service account, as its schedule would).',
            'It runs a second time the same day.',
          ],
          expected: 'Neither line has waited 48 hours since going to Pending: no alert. A second run the same day never repeats an alert.',
          observed: `First run: ${JSON.stringify(r1.json)}; emails to ${shown(recipientsOf(d))}; alert type ${alertTypes.join(', ') || '(none)'}${alertTypes.some((x) => !notificationTypes().includes(x)) ? ' (not in the Notification type list)' : ''}. Second run: ${JSON.stringify(r2.json)}.`,
          code: {
            says: 'Age is created_date to now. The line has no "submitted for approval" time, so a re-submitted line looks old. The alert type "alert" is not in the Notification type list.',
            excerpts: [
              at(t, STALE, /const staleLines = pendingLines\.filter/, 0, 5, 'Age measured from creation'),
              at(t, STALE, /type: 'alert',/, 3, 6, 'Alert type "alert"'),
            ],
          },
          table: { title: 'Custom lines', columns: [['line_item_name', 'Line'], ['approval_status', 'Status'], ['counted_from_created', 'Age used by the check'], ['waited_since_pending', 'Actually pending for'], ['stale_notified_at', 'Alert stamped']], rows: lines, highlight: ['counted_from_created'] },
          where: lineOf(t, STALE, /const staleLines = pendingLines\.filter/),
          related: 'New.',
          note: 'Same-day repeat is correctly skipped. On Base44, if the "alert" type is refused, the in-app step fails after the lines are stamped as notified and before the email, so that day\'s email is lost; needs a live check.',
        });
      },
    },

    // ───────────────────────────────────────────── service catalog
    {
      id: 'Q27', area: 'Service catalog', title: 'Catalog suggestions reach the reviewers; only reviewers can approve, once',
      plain: 'A rep can suggest a new catalog item from a quote. Admins, finance and contract admins are emailed. Only those roles can approve; approval creates one catalog entry per chosen renovation type and region, and emails the rep. A second decision is refused.',
      why: 'The catalog sets prices for every rep; only trusted roles may add to it.',
      see: 'Settings > Service Catalog Suggestions shows the item as approved and the catalog has the new entries.',
      impact: 'Works today. If it regressed, reps could add their own items and prices to the catalog every rep uses, or suggestions would go unreviewed.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173, open a quote and suggest a new catalog item.',
        'Log in as admin: the suggestion email arrives. Open Settings > Service Catalog Suggestions and approve it for two renovation types.',
        'The catalog now has two new entries and the rep receives an "approved" email; approving again is refused.',
      ],
      register: [],
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user('finance@example.com', 'finance');
        const s = await t.svc().ServiceCatalogSuggestion.create({ line_item: 'LAB NICHE SHELF', description: 'Tiled niche shelf', renovation_type: 'Bathroom', region: 'Ontario', submitted_by_email: 'rep1@example.com', submitted_by_name: 'Test Rep One', quote_number: 'TC-LAB5001', status: 'pending' });
        const m = await t.mark();
        const n = await callAs(t, 'rep1@example.com', 'notifyAdminServiceCatalogSuggestion', { suggestion_id: s.id }, 'user');
        const d = await t.since(m);
        const repTry = await callAs(t, 'rep1@example.com', 'reviewServiceCatalogSuggestion', { suggestion_id: s.id, decision: 'approve' }, 'user');
        const m2 = await t.mark();
        const ok = await callAs(t, ADMIN, 'reviewServiceCatalogSuggestion', { suggestion_id: s.id, decision: 'approve', placement: { renovation_types: ['Bathroom', 'Kitchen'], regions: ['Ontario'], unit_price: 250, service_type: 'Tile' } }, 'admin');
        const d2 = await t.since(m2);
        const again = await callAs(t, ADMIN, 'reviewServiceCatalogSuggestion', { suggestion_id: s.id, decision: 'reject' }, 'admin');
        const services = (await t.all('Services')).filter((x) => x.line_item === 'LAB NICHE SHELF');
        const sug = await t.get('ServiceCatalogSuggestion', s.id);
        const want = [...new Set([...(await adminEmails(t)), 'finance@example.com'])].sort();
        const inApp = [...new Set((d.created.Notification || []).map((x) => x.type))];
        const pass = sameSet(recipientsOf(d), want) && repTry.status === 403 && ok.status === 200 && services.length === 2 && again.status === 409 && recipientsOf(d2).includes('rep1@example.com');
        return t.result({
          result: pass ? t.NO : t.YES,
          steps: [
            'rep1 suggests "LAB NICHE SHELF" (Bathroom, Ontario); the dialog calls notifyAdminServiceCatalogSuggestion.',
            'rep1 tries to approve it (reviewServiceCatalogSuggestion).',
            'An admin approves it for Bathroom and Kitchen, Ontario, $250; then tries to reject it.',
          ],
          expected: 'Reviewers emailed (admins, finance, contract admins). Rep refused. Two catalog entries created; rep emailed; second decision 409.',
          observed: `Notify: HTTP ${n.status}, emailed ${shown(recipientsOf(d))}, in-app type ${inApp.join(', ') || '(none)'}. Rep approve: ${repTry.status}. Admin approve: ${ok.status}; catalog entries ${services.length}; rep emailed: ${recipientsOf(d2).includes('rep1@example.com') ? 'yes' : 'no'}. Second decision: ${again.status}. Suggestion now ${sug.status}, reviewed by ${sug.reviewed_by_email}.`,
          code: {
            says: 'Review is limited to admin, finance and contract_admin and refused once decided; one catalog entry is created per renovation type and region.',
            excerpts: [
              at(t, REVIEW, /const allowedRoles = \['admin', 'finance', 'contract_admin'\]/, 0, 4, 'Who may review'),
              at(t, REVIEW, /for \(const renovation_type of renoTypes\)/, 0, 4, 'One entry per type and region'),
            ],
          },
          table: { title: 'Catalog entries created', columns: [['line_item', 'Item'], ['renovation_type', 'Renovation'], ['region', 'Region'], ['unit_price', 'Price']], rows: services, highlight: ['renovation_type'] },
          where: REVIEW,
          related: 'No issue.',
          note: 'The notify function needs no login and alerts with type "approval", which is not in the Notification type list (the write is caught; emails still go). Base44 may refuse that alert; needs a live check.',
        });
      },
    },
    {
      id: 'Q28', area: 'Service catalog', title: 'Personal service descriptions are saved only for the signed-in user and updated in place',
      plain: 'When a rep rewrites a service description in the Quote Builder, it is saved as their own preference for future quotes. The server always files it under the caller, even if the request names another rep, and saving again updates the same record.',
      why: 'One rep\'s wording must not change another rep\'s quotes or the shared catalog.',
      see: 'Only rep1\'s preference list changes.',
      impact: 'Works today. If it regressed, one rep\'s wording could overwrite another rep\'s service descriptions on their quotes.',
      reproduce: [
        'Log in as rep1 at http://127.0.0.1:5173, open the Quote Builder and rewrite a service description, choosing to keep it for future quotes.',
        'Rewrite it again and save.',
        'Log in as rep2 and add the same service: rep2 sees the catalog wording, not rep1\'s.',
      ],
      register: [],
      async run(t) {
        const anon = await t.call('saveServiceDescriptionPreferences', { preferences: [{ service_key: 'svc-1', description: 'x' }] });
        const r1 = await callAs(t, 'rep1@example.com', 'saveServiceDescriptionPreferences', { preferences: [{ service_key: 'svc-1', description: 'Remove and dispose of existing tub', user_email: 'rep2@example.com', line_item: 'TUB REMOVAL' }] }, 'user');
        const r2 = await callAs(t, 'rep1@example.com', 'saveServiceDescriptionPreferences', { preferences: [{ service_key: 'svc-1', description: 'Remove existing tub and haul away', line_item: 'TUB REMOVAL' }, { service_key: '', description: 'no key' }] }, 'user');
        const prefs = await t.all('ServiceDescriptionPreference');
        const pass = anon.status >= 400 && prefs.length === 1 && lc(prefs[0].user_email) === 'rep1@example.com' && prefs[0].description === 'Remove existing tub and haul away' && r2.json?.saved === 1;
        return t.result({
          result: pass ? t.NO : t.YES,
          steps: [
            'With no login, save a preference.',
            'rep1 saves a description for service svc-1, with user_email set to rep2 in the request.',
            'rep1 saves a new wording for svc-1, plus one entry with no service key.',
          ],
          expected: 'No login refused. One record, owned by rep1, holding the latest wording; the entry with no key ignored.',
          observed: `No login: HTTP ${anon.status} "${anon.json?.error || ''}" (refused). Saves: ${JSON.stringify(r1.json)}, ${JSON.stringify(r2.json)}. Records: ${prefs.length}, owner ${prefs.map((p) => p.user_email).join(', ')}, text "${prefs[0]?.description}".`,
          code: {
            says: 'The owner is always the signed-in user; the record is found by owner + service key and updated, or created.',
            excerpts: [at(t, PREFS, /const existing = await svc\.filter/, 0, 6, 'Upsert by caller and service key')],
          },
          table: { title: 'Saved preferences', columns: [['user_email', 'Owner'], ['service_key', 'Service'], ['description', 'Wording']], rows: prefs, highlight: ['user_email'] },
          where: PREFS,
          related: 'No issue.',
        });
      },
    },

    // ───────────────────────────────────────────── site visit
    {
      id: 'Q29', area: 'Site visit', title: 'The consultant route map gives anyone on the internet, with no login, customers\' names and home locations',
      plain: 'The map\'s route function takes a date range and returns each consultant\'s site visits for those days: consultant email, customer name and the exact map position of the customer\'s home. It needs no login.',
      why: 'Anyone on the internet who knows the app’s address — no login needed (not a staff member, not a customer — any stranger) — can list who is getting a renovation, where they live and when the house will be visited.',
      see: 'Calling the function from outside the app returns tomorrow\'s visits.',
      impact: 'Anyone on the internet who knows the app’s address, with no login (check on live that Base44 lets this through without a login), can list which customers are getting a renovation, where they live (map position) and when the house will be visited. This is a privacy breach and a safety risk for customers.',
      reproduce: [
        '(developer) Without logging in, call getConsultantRoutes with start_date and end_date set to tomorrow.',
        'The answer lists each consultant\'s stops with customer names and map positions.',
        'Compare with the Route Map page at http://127.0.0.1:5173, which requires a login.',
      ],
      register: ['S10'],
      async run(t) {
        const tomorrow = dayOf(DAY);
        await lead(t, { booking_id: 'LAB8001', site_visit_date: tomorrow, site_visit_start_time: '09:00', latitude: 43.7001, longitude: -79.4001 });
        await lead(t, { booking_id: 'LAB8002', customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', site_visit_date: tomorrow, site_visit_start_time: '11:00', latitude: 43.8002, longitude: -79.2002 });
        const bad = await t.call('getConsultantRoutes', {});
        const r = await t.call('getConsultantRoutes', { start_date: tomorrow, end_date: tomorrow });
        const routes = r.json?.routes || [];
        const stops = routes.flatMap((x) => x.stops.map((s) => ({ consultant_email: x.consultant_email, date: x.date, ...s })));
        const leaked = r.status === 200 && stops.some((s) => /EXAMPLE/.test(s.title) && typeof s.lat === 'number');
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            `Two fake leads for rep1 with site visits tomorrow (${tomorrow}) at 09:00 and 11:00, with map positions.`,
            'With no login, call getConsultantRoutes without dates, then for tomorrow.',
          ],
          expected: 'A login is required (staff who schedule visits), as for the map page itself.',
          observed: `No dates: HTTP ${bad.status}. Tomorrow, no login: HTTP ${r.status}, ${routes.length} route(s), ${stops.length} stop(s): ${stops.map((s) => `${s.title} at ${s.lat},${s.lng} (${s.start}) for ${s.consultant_email}`).join('; ')}.`,
          code: {
            says: 'The function never asks who is calling; the shared route code reads up to 1,000 leads and quotes with full access and puts the customer name and coordinates in each stop.',
            excerpts: [
              at(t, ROUTES, /Deno\.serve\(async \(req\) => \{/, 0, 9, 'No caller check'),
              at(t, ROUTELIB, /pendingStops\.push\(\{ email: l\.assigned_to_email/, 0, 1, 'Stop = consultant, customer name, position'),
            ],
          },
          table: { title: 'What a request with no login receives', columns: [['consultant_email', 'Consultant'], ['date', 'Date'], ['start', 'Time'], ['title', 'Stop'], ['lat', 'Lat'], ['lng', 'Lng']], rows: stops, highlight: ['title', 'lat', 'lng'] },
          where: lineOf(t, ROUTES, /Deno\.serve\(async \(req\) => \{/),
          related: 'S10 (full data access, no caller check).',
          note: 'Drive-time lookups (OSRM) are blocked in the lab, so legs show 0 minutes; the stop data does not depend on them.',
        });
      },
    },

    // ───────────────────────────────────────────── AI tools
    {
      id: 'Q30', area: 'AI tools', title: 'Competitor-quote and drawing AI run for anyone on the internet with no login; the price verdict uses a total sent in the request',
      plain: 'The "compare a competitor\'s quote" tool on the customer page and the drawing tracer both run AI with no login. The comparison saves a verdict ("we are cheaper", ...) against any quote id, computed from a total sent in the request, not the quote\'s real total.',
      why: 'Anyone on the internet who knows the app’s address, with no login, can run up AI costs, and the comparison log used to judge pricing can be filled with wrong verdicts.',
      see: 'The quote\'s comparison log says "we are cheaper" though the real quote is $6,000 more than the competitor.',
      impact: 'Anyone on the internet, with no login (check on live that Base44 lets this through without a login), can run up the company\'s AI bill through the competitor-quote and drawing tools, and fill the pricing comparison log with false "we are cheaper" verdicts that mislead pricing decisions.',
      reproduce: [
        '(developer) Without logging in, call analyzeCompetingQuote with a file URL, a real quote_id and our_quote.total = 5000.',
        'Log in as admin at http://127.0.0.1:5173 and look at the quote\'s comparison log: the verdict was computed from $5,000, not the quote\'s real $24,000.',
        '(developer) Without logging in, call traceDrawing with an image URL: the AI runs and its result is returned.',
      ],
      register: ['S12', 'AI-P4', 'NEW-AIX-3'],
      async run(t) {
        const q = await quote(t, { total: 24000 });
        t.aiAnswer((args) => {
          if (/floor plan/i.test(args.prompt || '')) return { segments: [{ roomIndex: 0, start: { x: 100, y: 80 }, end: { x: 5000, y: 80 } }] };
          if (Array.isArray(args.file_urls) && args.file_urls.length) return { competitor_name: 'EXAMPLE RENO CO', total_cost: 18000, total_cost_includes_tax: true, permits_included: false, warranty_stated: '1 year', not_a_quote: false, line_items: [] };
          return { summary: 'Simulated comparison.', normalized_competitor_total: 18000, comparison: [], our_advantages: [], gap_analysis: [{ title: 'Permits Not Included', risk: 'x', severity: 'high' }], hidden_costs: [] };
        });
        const comp = await t.call('analyzeCompetingQuote', { file_url: 'http://127.0.0.1:8787/files/lab-competitor.pdf', renovation_type: 'Bathroom', our_quote: { total: 5000 }, quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE' });
        const logRows = (await t.all('QuoteComparisonLog')).filter((l) => l.quote_id === q.id);
        const trace = await t.call('traceDrawing', { image_url: 'http://127.0.0.1:8787/files/lab-sketch.png', canvas_width: 800, canvas_height: 480 });
        const ai = t.aiCalls();
        const wrong = logRows[0] && logRows[0].our_total !== 24000;
        return t.result({
          result: comp.status === 200 && (wrong || trace.status === 200) ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} with a real total of $24,000.`,
            'With no login, the competitor tool is called for that quote with our_quote.total = 5,000 (analyzeCompetingQuote). The AI answer is simulated: competitor total $18,000.',
            'With no login, the drawing tracer is called (traceDrawing). Simulated AI answer: one wall ending at x = 5,000 on an 800-pixel canvas.',
          ],
          expected: 'Both need a login (or, for the customer page, the quote\'s sent-version token). The verdict uses the stored quote total. Traced walls are kept inside the canvas.',
          observed: `Competitor tool: HTTP ${comp.status}; log saved for the quote: our_total ${logRows[0]?.our_total}, competitor ${logRows[0]?.competitor_normalized_total}, verdict "${logRows[0]?.overall_verdict}". Drawing tracer: HTTP ${trace.status}, ${trace.json?.segments?.length ?? 0} wall(s), first ends at x = ${trace.json?.segments?.[0]?.end?.x}. AI calls made: ${ai.length} (simulated).`,
          code: {
            says: 'analyzeCompetingQuote skips the login on purpose and uses our_quote.total from the request for the verdict and the log. traceDrawing has no caller check and returns the AI segments unchanged.',
            excerpts: [
              at(t, COMPETE, /This function is called from the public quote view/, 0, 4, 'No login by design'),
              at(t, COMPETE, /const ourTotal = our_quote\?\.total/, 1, 8, 'Verdict from the caller\'s total'),
              at(t, TRACE, /return Response\.json\(\{ segments: result\.segments/, 0, 1, 'Segments returned as given'),
            ],
          },
          table: { title: 'Comparison log for the quote', columns: [['quote_number', 'Quote'], ['our_total', 'Our total (from the request)'], ['competitor_normalized_total', 'Competitor'], ['overall_verdict', 'Verdict']], rows: logRows, highlight: ['our_total', 'overall_verdict'] },
          where: `${lineOf(t, COMPETE, /const ourTotal = our_quote\?\.total/)}; ${TRACE}`,
          related: 'S12, AI-P4 (no login); NEW-AIX-3 for the comparison content.',
          note: 'AI answers are simulated by the lab (no AI service was called). The real customer page sends the quote total it shows, so the wrong verdict needs a crafted request; the open AI cost does not.',
        });
      },
    },
    {
      id: 'Q31', area: 'AI tools', title: 'Any login to the app, whatever its role, can get AI descriptions of another rep\'s customer photos',
      plain: 'The Rough Materials Advisor asks AI to describe a quote\'s photos and drawings. The function requires a login but not access to the quote, and the photo table lets any logged-in account, whatever its role, read any photo that belongs to a quote.',
      why: 'Photos of the inside of customers\' homes, described in words, are available to every login, including subcontractors.',
      see: 'Signed in as rep2, the advisor returns descriptions of rep1\'s customer\'s bathroom.',
      impact: 'Photos of the inside of customers\' homes, described in words by AI, are available to every login to the app, whatever its role — including a subcontractor or installer account. This is a privacy breach and also spends AI calls on quotes that login has no business with.',
      reproduce: [
        'Log in as rep2 at http://127.0.0.1:5173.',
        '(developer) Call interpretQuoteAttachments as rep2 with the id of one of rep1\'s quotes that has photos.',
        'The answer contains AI descriptions of rep1\'s customer\'s photos and the photo links.',
      ],
      register: ['S13'],
      async run(t) {
        const q = await quote(t);
        const att = await t.svc().QuoteAttachment.create({ quote_id: q.id, attachment_type: 'Photo', room_type: 'Bathroom', stage: 'Before', file_name: 'lab-bathroom.jpg', file_url: 'http://127.0.0.1:8787/files/lab-bathroom.jpg', file_type: 'image/jpeg' });
        t.aiAnswer(() => 'Simulated: small bathroom, alcove tub on the left, vanity under the window, about 5 x 8 ft.');
        const anon = await t.call('interpretQuoteAttachments', { quote_id: q.id });
        const quoteOk = await allows(t, 'rep2@example.com', 'user', 'Quote', 'read', await t.get('Quote', q.id));
        const photoOk = await allows(t, 'rep2@example.com', 'user', 'QuoteAttachment', 'read', await t.get('QuoteAttachment', att.id));
        const r = await callAs(t, 'rep2@example.com', 'interpretQuoteAttachments', { quote_id: q.id }, 'user');
        const got = r.json?.interpretations || [];
        return t.result({
          result: !quoteOk && r.status === 200 && got.length > 0 ? t.YES : t.NO,
          steps: [
            `A fake quote ${q.quote_number} (rep1) with one "Before" bathroom photo.`,
            'With no login, ask for the photo descriptions (interpretQuoteAttachments).',
            'Signed in as rep2 (not on the quote), ask again. The AI answer is simulated.',
          ],
          expected: 'Only staff who can read the quote (its rep, managers, admins and back-office roles) get its photos or their descriptions.',
          observed: `No login: HTTP ${anon.status} "${anon.json?.error || ''}" (refused, correct). Rules for rep2: Quote read ${quoteOk ? 'allowed' : 'refused'}; photo read ${photoOk ? 'allowed (any record with a quote id)' : 'refused'}. rep2: HTTP ${r.status}, ${got.length} description(s): "${got[0]?.interpretation || ''}", file ${got[0]?.file_url || ''}.`,
          code: {
            says: 'After the login check the function reads the quote\'s photos as the caller, but the photo read rule allows any record that has a quote id, so the read succeeds for everyone. It never checks the quote itself.',
            excerpts: [
              at(t, INTERPRET, /const attachments: Attachment\[\] = await base44\.entities\.QuoteAttachment\.filter/, 0, 3, 'Photos read without a quote check'),
              at(t, 'base44/entities/QuoteAttachment.jsonc', /"read": \{/, 0, 4, 'Photo read rule: any record with a quote id'),
            ],
          },
          where: lineOf(t, INTERPRET, /const attachments: Attachment\[\] = await base44\.entities\.QuoteAttachment\.filter/),
          related: 'S13 (data access rules leave core data open).',
          note: 'The lab does not enforce data rules; the result follows from the photo rule in the entity file, evaluated by the test. AI answer simulated.',
        });
      },
    },

    // ───────────────────────────────────────────── customer records
    {
      id: 'Q32', area: 'Customer records', title: 'Renaming a customer renames their signed quotes too, and the next lead edit puts the old name back',
      plain: 'When a customer record\'s name changes, an automation copies the new name onto every quote linked to that customer, including sold quotes with a signed contract. The lead is not updated. When the lead is next edited (even just its phone number), a second automation copies the lead\'s details, including the old name, back onto every quote.',
      why: 'The name on a signed contract should stay as signed, or change only as a deliberate correction. Here it changes by itself and then flips back, so contract copies, invoices and emails show different names for the same customer.',
      see: 'After the rename, both quotes show the new name; after a phone change on the lead, both show the old name again.',
      impact: 'Signed contracts silently change customer names after the fact, and the next lead edit writes the old name back to every quote, so the name on quotes and contracts flips depending on which record was edited last.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a customer who has an open quote and a sold, signed quote.',
        'Rename the customer (e.g. PAT EXAMPLE to PATRICIA EXAMPLE): both quotes show the new name, the lead keeps the old one.',
        'Open the lead and change only the phone number; save.',
        'Open both quotes: the name is back to PAT EXAMPLE.',
      ],
      register: ['NEW-DUP-12'],
      async run(t) {
        const c = await t.svc().Customer.create({ name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001' });
        const l = await lead(t, { booking_id: 'LAB9101' });
        const open = await quote(t, { customer_id: c.id, lead_id: 'LAB9101', quote_number: 'TC-LAB9101' });
        const sold = await quote(t, { customer_id: c.id, lead_id: 'LAB9101', quote_number: 'TC-LAB9101-2', status: 'Sold', signature_date: dayOf(-3 * DAY), contract_value: 24000 });
        const before = await t.get('Customer', c.id);
        await t.svc().Customer.update(c.id, { name: 'PATRICIA EXAMPLE' });
        const after = await t.get('Customer', c.id);
        const wf = t.workflow('Sync Customer Name to Quotes');
        const fired = await t.fire('Sync Customer Name to Quotes', { type: 'update', data: after, old_data: before, changed_fields: ['name'] });
        const mid = await Promise.all([open, sold].map((x) => t.get('Quote', x.id)));
        const leadMid = await t.get('Lead', l.id);
        await t.svc().Lead.update(l.id, { phone: '+1(555)010-0009' });
        const wf2 = t.workflow('Sync Lead Contact to Quotes');
        const fired2 = await t.fire('Sync Lead Contact to Quotes', { type: 'update', entity_id: l.id, data: await t.get('Lead', l.id), old_data: leadMid, changed_fields: ['phone'], as: 'service' });
        const end = await Promise.all([open, sold].map((x) => t.get('Quote', x.id)));
        const rows = [open, sold].map((x, i) => ({ quote_number: x.quote_number, status: x.status, signature_date: x.signature_date || '', after_rename: mid[i].customer_name, after_lead_edit: end[i].customer_name }));
        const reverted = mid[1].customer_name === 'PATRICIA EXAMPLE' && end[1].customer_name === 'PAT EXAMPLE';
        return t.result({
          result: reverted ? t.YES : (mid[1].customer_name === 'PATRICIA EXAMPLE' ? t.CONFIRM : t.NO),
          steps: [
            'A fake customer PAT EXAMPLE and lead LAB9101, with an open quote TC-LAB9101 and a sold, signed quote TC-LAB9101-2, both linked to the customer and the lead.',
            `The customer is renamed PATRICIA EXAMPLE; the automation "${wf.name}" applies (condition: name changed) and calls ${wf.steps[0]?.function_name}.`,
            `A rep then changes only the lead's phone number; the automation "${wf2.name}" applies (condition: phone changed) and calls ${wf2.steps[0]?.function_name} (lab: as the automation service account, since the function needs a login).`,
          ],
          expected: 'Owner to decide whether signed quotes follow a rename. Either way the name must not flip back: the lead gets the new name too, and a phone change does not rewrite names.',
          observed: `Rename: ${JSON.stringify(fired.runs[0]?.json)}; quotes now "${mid[0].customer_name}" / "${mid[1].customer_name}"; lead still "${leadMid?.customer_name}". Lead phone edit: ${JSON.stringify(fired2.runs[0]?.json)}; quotes now "${end[0].customer_name}" / sold "${end[1].customer_name}".`,
          code: {
            says: 'syncCustomerNameToQuotes renames every quote with this customer_id (status not checked) and never touches the lead. syncLeadContactToQuotes copies the lead\'s name, phone, email and address onto every quote of the lead whenever any one of them changes.',
            excerpts: [
              at(t, SYNCNAME, /const quotes = await base44\.asServiceRole\.entities\.Quote\.filter\(\{ customer_id/, 0, 9, 'All linked quotes renamed, lead untouched'),
              at(t, F('syncLeadContactToQuotes'), /if \(lead\.customer_name !== undefined\)/, 2, 6, 'Lead edit writes the lead\'s (old) name back'),
            ],
          },
          table: { title: 'Customer name on each quote', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['after_rename', 'After customer rename'], ['after_lead_edit', 'After lead phone edit']], rows, highlight: ['after_rename', 'after_lead_edit'] },
          where: `${SYNCNAME}; ${lineOf(t, F('syncLeadContactToQuotes'), /if \(lead\.customer_name !== undefined\)/)}`,
          related: 'NEW-DUP-12.',
        });
      },
    },
    // ───────────────────────────────────────────── register checks (Q33–Q44)
    {
      id: 'Q33', area: 'Quote PDF and sending', title: 'Undo Send stops the quote email, but the customer already got the text and the quote already looks "sent"',
      plain: 'When a rep sends a quote by email (with the "also text the link" option on), the email waits 30 seconds or more so the rep can click Undo. Everything else happens straight away: the customer is texted the quote link, the quote\'s view history is wiped, and the quote is stamped as sent. Undo cancels only the email.',
      why: 'Undo exists for "wrong customer / wrong price" mistakes. After Undo the customer still has a text with the link, and the rep\'s engagement data (who opened the quote, when) is gone for good.',
      see: 'After Undo: the email shows Cancelled, but the quote is in the Sent list with today\'s date, its earlier views are gone, and the activity feed shows "SMS ... delivered".',
      impact: 'A rep who sends to the wrong customer, or with the wrong price, and clicks Undo still leaks the quote link to that customer by text. The view history used to judge interest and time follow-ups is deleted on every send, even one that was undone.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open one of your quotes that the customer has already viewed (Engagement panel shows views).',
        'Click Send, keep the customer\'s email, tick "Also send as text message" and send.',
        'Within the Undo window, click Undo in the toast.',
        'Look at the quote: it is listed as Sent with today\'s date and the Engagement panel shows no views; the activity feed shows "SMS to ... delivered".',
      ],
      register: ['NEW-SEND-1', 'N3'],
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        const q = await quote(t, { status: 'Pending', approval_status: 'approved' });
        await t.svc().QuoteView.create({ quote_id: q.id, viewer_email: 'pat.example@example.test', session_id: 'earlier-visit', view_start: iso(2 * DAY), duration_seconds: 420 });
        const body = `<p>Hi Pat, here is your quote: https://tricoast-os.base44.app/public-quote/${q.id}</p>`;
        const m = await t.mark();
        const sent = await withTwilio(t, () => callAs(t, 'rep1@example.com', 'sendQuoteEmail', {
          recipients: ['pat.example@example.test'], subject: `Your quote ${q.quote_number}`, body, quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE',
          send_sms: true, sms_link: `https://tricoast-os.base44.app/public-quote/${q.id}`,
        }, 'user'));
        const undo = await callAs(t, 'rep1@example.com', 'cancelQueuedEmail', { id: sent.json?.scheduled_email_id, reason: 'Undo Send' }, 'user');
        const d = await t.since(m);
        const queued = sent.json?.scheduled_email_id ? await t.get('ScheduledEmail', sent.json.scheduled_email_id) : null;
        const after = await t.get('Quote', q.id);
        const views = (await t.all('QuoteView')).filter((v) => v.quote_id === q.id);
        const texts = smsNumbers(d);
        const smsLogs = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id && /^sms_/.test(l.action || ''));
        const cancelled = undo.json?.cancelled === true && queued?.status === 'cancelled';
        const leftovers = texts.length > 0 || views.length === 0 || !!after?.last_sent_at;
        return t.result({
          result: !cancelled ? t.INFO : (leftovers ? t.YES : t.NO),
          steps: [
            `A fake approved quote ${q.quote_number} for PAT EXAMPLE (phone +1(555)010-0001), with one earlier customer view (7 minutes, 2 days ago). Undo window 30 seconds.`,
            'rep1 sends the quote email with "also text the link" on (sendQuoteEmail with send_sms). The lab gives the function placeholder Twilio credentials so it gets as far as the text; the text itself is blocked and recorded.',
            'Straight away, rep1 clicks Undo (cancelQueuedEmail with the queued email id).',
          ],
          expected: 'Undo puts everything back: no text to the customer (or the text waits for the same window), the earlier view kept, the quote not marked as sent.',
          observed: `Send: HTTP ${sent.status}, email queued for ${sent.json?.delay_seconds}s. Undo: cancelled = ${undo.json?.cancelled} ("${undo.json?.message || undo.json?.error || ''}"); queued email now "${queued?.status}". Texts already handed to Twilio: ${texts.length} (to ${texts.join(', ') || '-'}); activity feed: ${smsLogs.map((l) => `"${l.description}"`).join(', ') || 'none'}. Earlier views left: ${views.length} of 1. Quote last_sent_at: ${after?.last_sent_at ? 'set' : 'not set'}.`,
          code: {
            says: 'sendQuoteEmail queues the email (createQueuedEmail), then immediately sends the sender\'s "[Sent]" copy, deletes the quote\'s views, stamps last_sent_at and texts every phone. cancelQueuedEmail only marks the queued email cancelled; nothing reverses the rest.',
            excerpts: [
              at(t, SEND, /Send the triggering user a guaranteed primary copy/, 0, 16, 'Done at once, before the Undo window'),
              at(t, SEND, /if \(send_sms\) \{/, 0, 18, 'Text sent at once'),
              at(t, QUEUE, /export async function cancelQueuedEmail/, 0, 1, 'Undo touches only the queued email'),
              at(t, QUEUE, /\$set: \{ status: STATUS_CANCELLED/, 1, 3, 'Undo: status cancelled'),
            ],
          },
          table: {
            title: 'What Undo did and did not reverse',
            columns: [['item', 'Item'], ['after', 'After Undo']],
            rows: [
              { item: 'Quote email', after: queued?.status || '(none)' },
              { item: 'Text to the customer', after: texts.length ? `sent to ${texts.join(', ')}` : 'not sent' },
              { item: 'Earlier customer view', after: views.length ? 'kept' : 'deleted' },
              { item: 'Quote last_sent_at', after: after?.last_sent_at ? 'stamped' : 'not set' },
            ],
            highlight: ['after'],
          },
          where: `${lineOf(t, SEND, /Send the triggering user a guaranteed primary copy/)}; ${lineOf(t, SEND, /if \(send_sms\) \{/)}`,
          related: 'NEW-SEND-1; N3 (texts skip the Undo delay emails have; STOP handling and the vendor list are not tested here).',
          note: 'The sender\'s "[Sent]" copy is also sent at once in the code, but the lab has no Resend key so that copy is skipped here (code only). The Twilio credentials are lab placeholders; nothing reached Twilio.',
        });
      },
    },
    {
      id: 'Q34', area: 'Quote PDF and sending', title: 'A phone number with an extension is texted as a foreign number',
      plain: 'Before texting the quote link, the app turns the phone number into international format. It keeps only the digits; 10 digits get +1 in front, but anything else (a number with an extension, a 7-digit local number) just gets a "+" in front, which is a different country.',
      why: 'Business phone numbers are often stored with an extension. The customer never gets the text, and whoever owns that number abroad receives a link to the customer\'s quote.',
      see: 'The activity feed says "SMS to 555-010-0002 x22 — delivered" although the number dialled was +555010000222.',
      impact: 'Customers whose phone is stored with an extension (or without an area code) never receive the quote text, and the link to their quote, name and price goes to a number in another country. Twilio charges international rates for each wrong text.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote; set the customer phone to "555-010-0002 x22" and save.',
        'Click Send, tick "Also send as text message", add a second number "010-0003" and send.',
        'Open the quote\'s activity feed: both texts show as delivered.',
        '(developer) In the Twilio log (or the lab outbox) the "To" numbers are +555010000222 and +0100003, not Canadian numbers.',
      ],
      register: ['NEW-EXT-4'],
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        const q = await quote(t, { approval_status: 'approved', customer_phone: '555-010-0002 x22' });
        const m = await t.mark();
        const r = await withTwilio(t, () => callAs(t, 'rep1@example.com', 'sendQuoteEmail', {
          recipients: ['pat.example@example.test'], subject: `Your quote ${q.quote_number}`, body: '<p>Your quote</p>', quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE',
          send_sms: true, sms_phones: ['+1 (555) 010-0001', '010-0003'], sms_link: `https://tricoast-os.base44.app/public-quote/${q.id}`,
        }, 'user'));
        await callAs(t, 'rep1@example.com', 'cancelQueuedEmail', { id: r.json?.scheduled_email_id }, 'user');
        const d = await t.since(m);
        const dialled = smsNumbers(d);
        const rows = (r.json?.sms_results || []).map((s, i) => ({ typed: s.to, dialled: dialled[i] || '(none)', reported: s.success ? 'delivered' : `failed: ${s.error}` }));
        const foreign = dialled.filter((n) => n && !/^\+1\d{10}$/.test(n));
        return t.result({
          result: dialled.length === 0 ? t.INFO : (foreign.length ? t.YES : t.NO),
          steps: [
            `A fake approved quote ${q.quote_number}; the customer phone on the quote is "555-010-0002 x22" (a number with an extension).`,
            'rep1 sends the quote with "also text the link", adding the numbers "+1 (555) 010-0001" and "010-0003" (sendQuoteEmail with send_sms, sms_phones). Placeholder Twilio credentials; texts blocked and recorded.',
            'The test reads the "To" number of each text request and the result the function reported. (The email is then undone.)',
          ],
          expected: 'Each number becomes +1 and 10 digits, or is refused as not a valid Canadian number; the extension is dropped, never glued on.',
          observed: `Texts handed to Twilio: ${dialled.length}. ${rows.map((x) => `"${x.typed}" → ${x.dialled} (${x.reported})`).join('; ')}. Not a +1 number: ${foreign.join(', ') || 'none'}.`,
          code: {
            says: 'normalizePhone strips everything but digits and "+"; 10 digits get "+1", 11 starting with 1 get "+", and everything else also just gets "+". So "555-010-0002 x22" (12 digits) becomes +555010000222 and "010-0003" becomes +0100003.',
            excerpts: [at(t, SMSLIB, /function normalizePhone/, 1, 9, 'Anything not 10/11 digits gets a bare "+"')],
          },
          table: { title: 'Numbers typed and numbers texted', columns: [['typed', 'Number on the quote / typed'], ['dialled', 'Number texted'], ['reported', 'What the rep is told']], rows, highlight: ['dialled'] },
          where: `${lineOf(t, SMSLIB, /function normalizePhone/)}; ${lineOf(t, SEND, /if \(send_sms\) \{/)}`,
          related: 'NEW-EXT-4 (the AI calling normaliser in base44/shared/aiCalling.ts has the same rule; not run here).',
          note: 'Typed numbers and dialled numbers are listed in the order the function processed them (typed list first, then the quote\'s phone). The Twilio credentials are lab placeholders; nothing reached Twilio.',
        });
      },
    },
    {
      id: 'Q35', area: 'Approvals', title: 'A rep who must get every quote approved can email a quote that was never submitted for approval',
      plain: 'An admin can set a rep to "requires quote approval". The send function on the server only blocks a quote whose status is "pending approval". A quote the rep never submitted (approval "none") is sent without any approval.',
      why: 'The approval setting is how managers control prices from new or junior reps. If the server does not enforce it, any path that skips the screen\'s button (a second tab, an old screen, a script) sends unapproved prices to customers.',
      see: 'The quote reaches the Sent list with approval "none" although the rep is marked "requires quote approval".',
      impact: 'Unapproved prices from reps who are under approval control can reach customers, who can then sign them. The company loses the price check it believes it has.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173, open Users, and tick "Requires quote approval" for a rep.',
        'Log in as that rep, open one of their quotes that was never submitted for approval.',
        '(developer) Call the sendQuoteEmail function as that rep with the quote id and the customer email (the screen may hide the Send button, the server does not).',
        'Open the quote: it is marked sent and an email is queued to the customer, with approval still "none".',
      ],
      register: ['NEW-SCR-5'],
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        await t.user('rep1@example.com', 'user', { requires_quote_approval: true });
        const q = await quote(t, { approval_status: 'none' });
        const r = await callAs(t, 'rep1@example.com', 'sendQuoteEmail', { recipients: ['pat.example@example.test'], subject: `Your quote ${q.quote_number}`, body: '<p>Your quote</p>', quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE' }, 'user');
        const queued = r.json?.scheduled_email_id ? await t.get('ScheduledEmail', r.json.scheduled_email_id) : null;
        await callAs(t, 'rep1@example.com', 'cancelQueuedEmail', { id: r.json?.scheduled_email_id }, 'user');
        const rep = (await t.all('User')).find((u) => lc(u.email) === 'rep1@example.com');
        const after = await t.get('Quote', q.id);
        return t.result({
          result: r.status === 200 && queued ? t.YES : t.NO,
          steps: [
            'rep1 is set to "requires quote approval" (User.requires_quote_approval = true).',
            `A fake quote ${q.quote_number} of rep1 with approval status "none" (never submitted).`,
            'rep1 sends it to the customer (sendQuoteEmail). The queued email is then undone so nothing would go out.',
          ],
          expected: 'Refused (403) until a manager approves the quote, because the rep requires approval.',
          observed: `rep1 requires_quote_approval = ${rep?.requires_quote_approval}. Send: HTTP ${r.status}${r.json?.error ? ` "${r.json.error}"` : ''}; email queued to ${queued?.to_emails || '(none)'}. Quote approval_status still "${after?.approval_status}", last_sent_at ${after?.last_sent_at ? 'set' : 'not set'}.`,
          code: {
            says: 'The only approval check on the server is approval_status === pending_approval. The sender\'s requires_quote_approval flag is never read, so a quote that was never submitted passes.',
            excerpts: [at(t, SEND, /Approval gate: a quote awaiting approval/, 0, 12, 'Only "pending approval" is blocked')],
          },
          where: lineOf(t, SEND, /Approval gate: a quote awaiting approval/),
          related: 'NEW-SCR-5 (server half; the self-approve banner on Quote Preview is front-end and not tested here).',
        });
      },
    },
    {
      id: 'Q36', area: 'Quote PDF and sending', title: 'The quote email function sends any quote to any address, with a fresh link to the customer\'s quote',
      plain: 'The quote email function takes the recipient addresses from the request and never compares them with the customer on the quote. Each send freezes a new "sent version" and puts a working link to the customer\'s quote page in the email.',
      why: 'The AI assistant\'s "Send follow-up email" button calls this function with an address written by the AI. If the AI is misled (for example by text in an inbound email), the rep\'s one click sends the customer\'s quote to a person outside the company; the server does nothing to stop it.',
      see: 'A queued email to stranger@example.test containing the customer\'s quote link, and a new sent version listing that address.',
      impact: 'A customer\'s name, address, scope and price can be sent to a person outside the company with one click by the rep and no warning. This is a privacy breach the company would have to report, and that outside person gets a link that lets them view and sign the quote.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open one of your quotes.',
        'Click Send and replace the customer email with an unrelated address (or use the AI assistant\'s "Send follow-up email" button with an address it suggested).',
        'Send: no warning appears that the address is not the customer\'s.',
        'Open the quote\'s send history: a new sent version lists the unrelated address.',
      ],
      register: ['NEW-AIX-1'],
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        const q = await quote(t, { approval_status: 'approved' });
        const body = `<p>Here is the quote you asked for: https://tricoast-os.base44.app/public-quote/${q.id}</p>`;
        const r = await callAs(t, 'rep1@example.com', 'sendQuoteEmail', { recipients: ['stranger@example.test'], subject: `Quote ${q.quote_number}`, body, quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE' }, 'user');
        const queued = r.json?.scheduled_email_id ? await t.get('ScheduledEmail', r.json.scheduled_email_id) : null;
        await callAs(t, 'rep1@example.com', 'cancelQueuedEmail', { id: r.json?.scheduled_email_id }, 'user');
        const snaps = (await t.all('QuoteSendSnapshot')).filter((s) => s.quote_id === q.id);
        const link = (String(r.json?.body_text || '').match(/https:\/\/\S+\/public-quote\/[^\s"<]+/) || [])[0] || '';
        const toStranger = toList(queued?.to_emails).includes('stranger@example.test');
        return t.result({
          result: r.status === 200 && toStranger ? t.YES : t.NO,
          steps: [
            `A fake approved quote ${q.quote_number} for PAT EXAMPLE (pat.example@example.test).`,
            'rep1 calls the quote email function with recipient stranger@example.test, the address an AI-written button could carry (sendQuoteEmail). The queued email is then undone so nothing would go out.',
          ],
          expected: 'The server refuses, or at least asks for confirmation, when no recipient matches the quote\'s customer email.',
          observed: `HTTP ${r.status}; email queued to ${queued?.to_emails || '(none)'} (customer on the quote: ${q.customer_email}). Sent versions: ${snaps.length}, recipients ${JSON.stringify(snaps[0]?.recipients || [])}. Link in the email: ${link || '(none)'}.`,
          code: {
            says: 'Recipients go straight from the request into the sent version and the queue. The only checks are login and the pending-approval gate.',
            excerpts: [
              at(t, SEND, /const snapshot = await createQuoteSendSnapshot\(base44, \{/, 0, 7, 'Sent version made for whatever recipients were given'),
              at(t, SEND, /const queued = await createQueuedEmail\(base44\.asServiceRole, \{/, 0, 4, 'Queued to those recipients'),
            ],
          },
          table: { title: 'Sent version recorded', columns: [['version_number', 'Version'], ['recipients', 'Recipients'], ['sent_by_email', 'Sent by']], rows: snaps, highlight: ['recipients'] },
          where: lineOf(t, SEND, /const queued = await createQueuedEmail\(base44\.asServiceRole, \{/),
          related: 'NEW-AIX-1 (server half only: the AI assistant button that fills in the address is front-end and not tested here).',
          note: 'A rep may legitimately add a spouse or a second email; the register asks for at least a confirmation showing the recipient. The frozen version is written to the local upload folder.',
        });
      },
    },
    {
      id: 'Q37', area: 'Cancelling and clean-up', title: 'Cancelling a $400 add-on marks the customer of a $25,000 sold job as "No Opportunity"',
      plain: 'Add-on quotes (extra work on a sold job) carry the same lead as the main job. Cancelling any quote sets its lead to "No Opportunity / Project Cancelled", without checking whether the lead still has a sold job.',
      why: 'The lead is how sales, reports and follow-ups see the customer. A live $25,000 job now reads as a lost customer.',
      see: 'After cancelling the add-on, the lead shows status "No Opportunity", reason "Project Cancelled", while the main job is still Sold.',
      impact: 'Sales reports count a paying customer as lost, close-rate figures drop, and the customer can be picked up by "lost lead" follow-ups while their job is in progress. Nothing puts the lead back.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a sold job that has an add-on quote.',
        'Open the add-on quote and click Cancel Quote; enter a reason and confirm.',
        'Open the customer\'s lead: status is "No Opportunity", closing reason "Project Cancelled".',
        'Open the main job: it is still Sold.',
      ],
      register: ['NEW-DUP-8'],
      async run(t) {
        const l = await lead(t, { booking_id: 'LAB7701', status: 'Sold' });
        const main = await quote(t, { quote_number: 'TC-LAB7701', lead_id: l.id, status: 'Sold', sold_date: dayOf(-10 * DAY), subtotal: 22124, tax_amount: 2876, total: 25000 });
        const addon = await quote(t, { quote_number: 'TC-LAB7701-A1', lead_id: l.id, parent_quote_id: main.id, status: 'Pending', subtotal: 354, tax_amount: 46, total: 400 });
        const c = await callAs(t, ADMIN, 'cancelQuote', { quote_id: addon.id, cancellation_reason: 'TEST: customer dropped the extra shelf' }, 'admin');
        const leadAfter = await t.get('Lead', l.id);
        const mainAfter = await t.get('Quote', main.id);
        const addonAfter = await t.get('Quote', addon.id);
        return t.result({
          result: leadAfter?.status === 'No Opportunity' && mainAfter?.status === 'Sold' ? t.YES : t.NO,
          steps: [
            'A fake lead (status Sold) with its sold main job TC-LAB7701 ($25,000) and a $400 add-on TC-LAB7701-A1 on the same lead.',
            'An admin cancels the add-on only (cancelQuote).',
          ],
          expected: 'The add-on is cancelled; the lead stays Sold because its main job is still sold.',
          observed: `Cancel: HTTP ${c.status}. Add-on now ${addonAfter?.status}. Main job still ${mainAfter?.status}. Lead now: status "${leadAfter?.status}", reason "${leadAfter?.closing_reason_category || ''}" (was Sold).`,
          code: {
            says: 'If the cancelled quote has a lead_id, the lead is set to No Opportunity / Project Cancelled. There is no check for a parent job or other sold quotes on the lead.',
            excerpts: [at(t, CANCEL, /if \(quote\.lead_id\) \{/, 0, 12, 'Any cancel closes the lead')],
          },
          table: {
            title: 'After cancelling the add-on',
            columns: [['record', 'Record'], ['status', 'Status'], ['total', 'Total']],
            rows: [{ record: 'Main job TC-LAB7701', status: mainAfter?.status, total: money(25000) }, { record: 'Add-on TC-LAB7701-A1', status: addonAfter?.status, total: money(400) }, { record: 'Lead', status: `${leadAfter?.status} (${leadAfter?.closing_reason_category || ''})`, total: '' }],
            highlight: ['status'],
          },
          where: lineOf(t, CANCEL, /if \(quote\.lead_id\) \{/),
          related: 'NEW-DUP-8.',
        });
      },
    },
    {
      id: 'Q38', area: 'Cancelling and clean-up', title: 'Cancelling a sold job leaves its add-ons sold and puts an already-ordered PO back to "pending approval"',
      plain: 'When an admin cancels a sold job, only the job itself and its own purchase orders are touched. Its add-on quotes stay Sold with their purchase orders. A purchase order that was already placed with the supplier is set back to "pending approval", which looks the same as a new PO waiting to be approved.',
      why: 'Add-on work and materials for a cancelled job keep moving through scheduling and purchasing. Approving the "pending" PO reads as "PO approved", not "void / credit".',
      see: 'After the cancel, the add-on still reads Sold and its PO is untouched; the job\'s ordered PO shows "pending approval".',
      impact: 'The company can keep ordering materials and booking trades for a job the customer cancelled, and finance has no clear signal that a supplier credit is due. Money is spent on cancelled work and refunds are missed.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a sold job with a sold add-on; the job has a PO marked Ordered and the add-on has a pending PO.',
        'Cancel the main job (Cancel Quote, enter a reason, confirm).',
        'Open the add-on: still Sold. Open Material Orders: the add-on\'s PO is unchanged.',
        'Open the job\'s Ordered PO: its approval shows "pending approval" (same as a new PO), with a VOID note only in the notes.',
      ],
      register: ['NEW-JRN-2'],
      async run(t) {
        const main = await quote(t, { quote_number: 'TC-LAB7801', status: 'Sold', sold_date: dayOf(-10 * DAY), total: 30000 });
        const addon = await quote(t, { quote_number: 'TC-LAB7801-A1', parent_quote_id: main.id, status: 'Sold', sold_date: dayOf(-3 * DAY), total: 2400 });
        const ordered = await t.svc().MaterialOrder.create({ quote_id: main.id, order_number: 'PO-LAB-1', po_status: 'Ordered', status: 'Incomplete', approval_status: 'approved' });
        const addonPo = await t.svc().MaterialOrder.create({ quote_id: addon.id, order_number: 'PO-LAB-2', po_status: 'Pending', status: 'Incomplete', approval_status: 'approved' });
        const c = await callAs(t, ADMIN, 'cancelQuote', { quote_id: main.id, cancellation_reason: 'TEST: customer cancelled the whole job' }, 'admin');
        const rows = await Promise.all([main, addon].map((x) => t.get('Quote', x.id)));
        const pos = await Promise.all([ordered, addonPo].map((x) => t.get('MaterialOrder', x.id)));
        const addonLive = rows[1]?.status === 'Sold' && rows[1]?.is_active !== false;
        const orderedBack = pos[0]?.approval_status === 'pending_approval';
        return t.result({
          result: c.status !== 200 ? t.INFO : (addonLive || orderedBack ? t.YES : t.NO),
          steps: [
            'A fake sold job TC-LAB7801 ($30,000) with an Ordered, approved PO (PO-LAB-1), and a sold add-on TC-LAB7801-A1 ($2,400) with its own pending, approved PO (PO-LAB-2).',
            'An admin cancels the main job (cancelQuote).',
          ],
          expected: 'The add-on is cancelled with the job and its pending PO cancelled; the ordered PO is marked for void/credit in a way that cannot be mistaken for a new approval.',
          observed: `Cancel: HTTP ${c.status}. Job ${rows[0]?.status}; add-on ${rows[1]?.status} (active ${rows[1]?.is_active}). PO-LAB-1 (ordered): approval "${pos[0]?.approval_status}" (was approved). PO-LAB-2 (add-on): approval "${pos[1]?.approval_status}", status ${pos[1]?.status} (unchanged).`,
          code: {
            says: 'cancelQuote updates only the quote it was given and the POs whose quote_id is that quote. Add-ons (parent_quote_id) are never looked up. Ordered or received POs get approval_status pending_approval with a VOID note.',
            excerpts: [
              at(t, CANCEL, /const linkedPOs = await base44\.entities\.MaterialOrder\.filter\(\{ quote_id \}\)/, 0, 3, 'Only this quote\'s POs'),
              at(t, CANCEL, /Ordered or Received — must go through Finance void/, 0, 8, 'Ordered PO back to "pending approval"'),
            ],
          },
          table: {
            title: 'After cancelling the job',
            columns: [['record', 'Record'], ['state', 'State']],
            rows: [
              { record: 'Job TC-LAB7801', state: rows[0]?.status },
              { record: 'Add-on TC-LAB7801-A1', state: rows[1]?.status },
              { record: 'PO-LAB-1 (ordered)', state: `approval ${pos[0]?.approval_status}` },
              { record: 'PO-LAB-2 (add-on)', state: `approval ${pos[1]?.approval_status}` },
            ],
            highlight: ['state'],
          },
          where: `${lineOf(t, CANCEL, /const linkedPOs = await base44\.entities\.MaterialOrder\.filter\(\{ quote_id \}\)/)}`,
          related: 'NEW-JRN-2 (the rough-materials, sendPOEmail and refund-field parts are not run here).',
        });
      },
    },
    {
      id: 'Q39', area: 'Line items', title: 'Saving a quote undoes purchasing and scheduling changes made by other staff while it was open',
      plain: 'The quote editor sends back its whole copy of every line when the rep saves. Fields the rep never touched but other staff changed meanwhile (PO sent date and vendor set by purchasing, the contractor assigned by scheduling) are written back with the editor\'s old values.',
      why: 'A PO that purchasing already sent shows "not sent" again; a trade loses its assigned contractor. Neither team is told.',
      see: 'After the rep\'s save, the material line\'s PO-sent date and vendor are empty again and the service line\'s contractor is gone.',
      impact: 'Purchasing may send the same PO twice or think it was never sent, and a subcontractor silently loses a job assignment, so crews do not show up. The cause is invisible: the rep only changed a quantity.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote in the Quote Builder; leave it open.',
        'In another browser, log in as purchasing and mark one of its material lines as PO sent to a vendor; as scheduling, assign a contractor to a service line.',
        'Back in the rep\'s tab, change a quantity and save.',
        'Reload the quote as purchasing: the PO-sent date and vendor are blank again; the contractor assignment is gone.',
      ],
      register: ['D27'],
      async run(t) {
        const q = await quote(t, { quote_number: 'TC-LAB7901' });
        const svc0 = await serviceLine(t, q.id, 'PLUMBING ROUGH-IN', 1800, { category: 'Plumbing', assigned_contractor_name: '' });
        const mat0 = await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'LAB VANITY 36IN', quantity: 1, unit_price: 600, po_sent_date: null, po_sent_to: '', vendor_name: '' });
        const editorSvc = await t.get('ServiceLineItem', svc0.id);
        const editorMat = await t.get('MaterialLineItem', mat0.id);
        await t.svc().MaterialLineItem.update(mat0.id, { po_sent_date: dayOf(0), po_sent_to: 'orders@vendor.example.test', vendor_name: 'LAB SUPPLY CO' });
        await t.svc().ServiceLineItem.update(svc0.id, { assigned_contractor_name: 'LAB PLUMBING SUB' });
        const between = { mat: await t.get('MaterialLineItem', mat0.id), svc: await t.get('ServiceLineItem', svc0.id) };
        const r = await callAs(t, 'rep1@example.com', 'saveQuoteLineItems', {
          quoteId: q.id,
          services: [{ ...editorSvc }],
          materials: [{ ...editorMat, quantity: 2 }],
          manageLineIds: { services: [svc0.id], materials: [mat0.id] },
        }, 'user');
        const mat = await t.get('MaterialLineItem', mat0.id);
        const svc = await t.get('ServiceLineItem', svc0.id);
        const lost = [];
        if (!mat?.po_sent_date) lost.push('po_sent_date');
        if (!mat?.vendor_name) lost.push('vendor_name');
        if (!mat?.po_sent_to) lost.push('po_sent_to');
        if (!svc?.assigned_contractor_name) lost.push('assigned_contractor_name');
        const rows = [
          { field: 'Material: PO sent date', before: between.mat?.po_sent_date, after: mat?.po_sent_date || '(blank)' },
          { field: 'Material: PO sent to', before: between.mat?.po_sent_to, after: mat?.po_sent_to || '(blank)' },
          { field: 'Material: vendor', before: between.mat?.vendor_name, after: mat?.vendor_name || '(blank)' },
          { field: 'Material: quantity (the rep\'s edit)', before: between.mat?.quantity, after: mat?.quantity },
          { field: 'Service: assigned contractor', before: between.svc?.assigned_contractor_name, after: svc?.assigned_contractor_name || '(blank)' },
        ];
        return t.result({
          result: r.status !== 200 ? t.INFO : (lost.length ? t.YES : t.NO),
          steps: [
            `A fake unsold quote ${q.quote_number} with one service line (no contractor) and one material line (PO not sent). The rep opens it in the editor (the editor's copy is taken now).`,
            'Purchasing marks the material line PO sent today to LAB SUPPLY CO; scheduling assigns LAB PLUMBING SUB to the service line.',
            'rep1 changes the material quantity from 1 to 2 and saves with the editor\'s copy of both lines (saveQuoteLineItems).',
          ],
          expected: 'The quantity changes to 2; the PO-sent date, vendor and contractor set by other staff are kept (the save writes only fields the editor owns, or refuses a stale copy).',
          observed: `Save: HTTP ${r.status}. Fields put back to the editor's old (blank) values: ${lost.join(', ') || 'none'}. Quantity now ${mat?.quantity}.`,
          code: {
            says: 'For each line in the payload the function strips only id, dates and created_by and writes every other field onto the stored line (update in place). There is no list of editor-owned fields and no check that the line changed since the editor loaded it.',
            excerpts: [
              at(t, SAVE, /const \{ _key, id, created_date, updated_date, created_by, \.\.\.sData \} = s;/, 0, 7, 'Services: every field written back'),
              at(t, SAVE, /const \{ _key, id, created_date, updated_date, created_by, \.\.\.mData \} = m;/, 0, 7, 'Materials: every field written back'),
            ],
          },
          table: { title: 'Line fields: after other staff\'s change vs after the rep\'s save', columns: [['field', 'Field'], ['before', 'Set by other staff'], ['after', 'After the rep\'s save']], rows, highlight: ['after'] },
          where: lineOf(t, SAVE, /const \{ _key, id, created_date, updated_date, created_by, \.\.\.sData \} = s;/),
          related: 'D27.',
          note: 'The editor\'s copy is simulated by reading the lines before the other staff\'s changes and sending them back as the Quote Builder does (whole rows with their ids).',
        });
      },
    },
    {
      id: 'Q40', area: 'Line items', title: 'The quote history over-counts added lines on every save',
      plain: 'Each line-item save writes a one-line summary to the quote\'s history ("+1 service line, -1 service line"). Lines that were only updated are counted twice, so a save that adds one line and removes one says "+2 service lines".',
      why: 'The history is how managers see what changed on a quote. Wrong counts make a normal edit look like extra scope was added.',
      see: 'Quote activity feed: "Line items saved by ... — +2 service lines, -1 service line" after adding one line and removing one.',
      impact: 'Managers and finance reviewing a quote\'s history are told more lines were added than really were, which hides real changes among false ones and makes the audit trail unreliable in a dispute.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote with two service lines.',
        'Delete one service line, add one new service line, and save.',
        'Open the quote\'s activity feed: the entry reads "+2 service lines, -1 service line" instead of "+1, -1".',
      ],
      register: ['NEW-SQ2'],
      async run(t) {
        const q = await quote(t, { quote_number: 'TC-LAB8101' });
        const a = await serviceLine(t, q.id, 'DEMOLITION', 1200, { category: 'Demolition' });
        const b = await serviceLine(t, q.id, 'TILE INSTALL', 3000, { category: 'Tile' });
        const keepA = await t.get('ServiceLineItem', a.id);
        const r = await callAs(t, 'rep1@example.com', 'saveQuoteLineItems', {
          quoteId: q.id,
          services: [{ ...keepA }, { line_item_name: 'GLASS SHOWER DOOR', quantity: 1, unit_price: 900, total_price: 900, category: 'Glass', _key: 'new-1' }],
          materials: [],
          manageLineIds: { services: [a.id, b.id], materials: [] },
        }, 'user');
        const lines = (await t.all('ServiceLineItem')).filter((x) => x.quote_id === q.id);
        const log = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id && l.action === 'line_items_saved').pop();
        const summary = String(log?.description || '').split('—').pop().trim();
        const added = Number((summary.match(/\+(\d+) service line/) || [])[1] || 0);
        const removed = Number((summary.match(/-(\d+) service line/) || [])[1] || 0);
        return t.result({
          result: !log ? t.INFO : (added !== 1 || removed !== 1 ? t.YES : t.NO),
          steps: [
            `A fake quote ${q.quote_number} with two service lines: DEMOLITION and TILE INSTALL.`,
            'rep1 saves with DEMOLITION kept, TILE INSTALL removed and a new GLASS SHOWER DOOR line (saveQuoteLineItems).',
            'The test reads the history entry the save wrote.',
          ],
          expected: 'History summary "+1 service line, -1 service line" (one added, one removed).',
          observed: `Save: HTTP ${r.status}. Lines now: ${lines.map((x) => x.line_item_name).join(', ')}. History entry: "${log?.description || '(none)'}" (added ${added}, removed ${removed}).`,
          code: {
            says: 'The "after" list is the payload names plus keptServices. keptServices is every stored line that was not deleted, which includes DEMOLITION, already in the payload, so DEMOLITION is counted twice and reported as added.',
            excerpts: [
              at(t, SAVE, /const keptServices = oldServices\.filter/, 0, 1, 'Kept = every stored line not deleted (updated ones too)'),
              at(t, SAVE, /const newSvcNames = \[/, 0, 4, 'Payload names + kept names'),
            ],
          },
          table: { title: 'Lines after the save', columns: [['line_item_name', 'Line'], ['total_price', 'Price']], rows: lines, highlight: ['line_item_name'] },
          where: lineOf(t, SAVE, /const newSvcNames = \[/),
          related: 'NEW-SQ2.',
        });
      },
    },
    {
      id: 'Q41', area: 'Merged quotes', title: 'A merged quote is re-priced when opened ($2,000 of tile materials becomes $3,100) and its commission is set to $0',
      plain: 'Tile Install quotes bill materials at cost; other quotes add a 55% markup. When a Tile Install quote is merged into a Bathroom quote, the server prices the tile materials at cost, but the editor applies the markup by the merged quote\'s type (Bathroom) when the quote is opened. The merge also sets the commission to $0.',
      why: 'The customer sees one price in the merged quote and a higher one as soon as a rep opens and saves it. The rep\'s commission disappears until the rep or finance notices.',
      see: 'Open the merged quote in the editor: the materials total jumps from $2,000 to $3,100. The commission field shows $0.',
      impact: 'Customers on merged quotes can be overcharged 55% on materials that should be at cost, or see the price change between versions. Reps lose commission on every merge unless finance fixes it by hand.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173. Have a Bathroom quote and a Tile Install quote with $2,000 of tile materials for the same customer.',
        'Select both on the Quotes page and click Merge (Bathroom first).',
        'Note the merged quote\'s materials total ($2,000) in the list, then open it in the Quote Builder: the materials total shows $3,100.',
        'Look at the merged quote\'s commission: $0, although the originals had commission.',
      ],
      register: ['M16'],
      async run(t) {
        const a = await quote(t, { quote_number: 'TC-LAB8201', renovation_type: 'Bathroom', subtotal: 10000, total: 11300, commission_amount: 800 });
        const b = await quote(t, { quote_number: 'TC-LAB8202', renovation_type: 'Tile Install', subtotal: 2000, total: 2260, commission_amount: 150 });
        await serviceLine(t, a.id, 'BATHROOM RENOVATION', 10000, { category: 'Labour' });
        await t.svc().MaterialLineItem.create({ quote_id: b.id, material: 'LAB PORCELAIN TILE', quantity: 1, unit_price: 2000 });
        const mr = await callAs(t, 'rep1@example.com', 'mergeQuotes', { quoteIds: [a.id, b.id] }, 'user');
        const m = mr.json?.mergedQuoteId ? await t.get('Quote', mr.json.mergedQuoteId) : null;
        const svcs = m ? (await t.all('ServiceLineItem')).filter((x) => x.quote_id === m.id) : [];
        const mats = m ? (await t.all('MaterialLineItem')).filter((x) => x.quote_id === m.id) : [];
        const libPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo/', QUOTEUTILS);
        const { calculateQuoteTotals } = await import(pathToFileURL(libPath).href);
        const editor = m ? calculateQuoteTotals(svcs, mats, m.management_fee_enabled, m.materials_markup_pct, m.tax_rate, m.condo_charge_enabled, [], m.contingency_enabled, m.contingency_amount, m.permit_enabled, m.permit_amount, m.renovation_type) : null;
        const serverMat = m ? Number(m.subtotal) - svcs.filter((s) => !s.is_optional).reduce((s, x) => s + Number(x.total_price || 0), 0) : null;
        const repriced = editor && Math.abs(editor.materialTotal - serverMat) > 0.5;
        const commissionLost = m && Number(m.commission_amount || 0) === 0;
        return t.result({
          result: !m ? t.INFO : (repriced || commissionLost ? t.YES : t.NO),
          steps: [
            'A fake Bathroom quote TC-LAB8201 ($10,000 labour, commission $800) and a Tile Install quote TC-LAB8202 with $2,000 of tile at cost (commission $150).',
            'rep1 merges them, Bathroom first (mergeQuotes).',
            `The test runs the editor\'s own price calculation (calculateQuoteTotals from ${QUOTEUTILS}, the code the Quote Builder runs when the quote is opened) on the merged quote\'s lines.`,
          ],
          expected: 'The editor shows the same materials total as the merge ($2,000 at cost), and the merged quote keeps a commission (or is flagged for recalculation).',
          observed: `Merge: HTTP ${mr.status}; merged quote ${m?.quote_number || '(none)'} type ${m?.renovation_type}, subtotal ${money(m?.subtotal)} (materials part ${money(serverMat)}), commission ${money(m?.commission_amount)}. Editor calculation on open: materials ${money(editor?.materialTotal)}, subtotal ${money(editor?.subtotal)}, total ${money(editor?.total)}.`,
          code: {
            says: 'The merge applies the 1.55 markup per line, skipping lines whose source type is Tile Install. The editor applies one multiplier for the whole quote from the quote\'s own type (Bathroom), so the tile line is marked up. The merged quote is created with commission_amount 0.',
            excerpts: [
              at(t, MERGE, /const multiplier = m\.source_renovation_type === 'Tile Install'/, 1, 6, 'Server: markup per line'),
              at(t, QUOTEUTILS, /const markupMultiplier = renovationType === 'Tile Install'/, 0, 1, 'Editor: one markup for the whole quote'),
              at(t, MERGE, /commission_amount: 0,/, 0, 1, 'Merged quote commission set to 0'),
            ],
          },
          table: {
            title: 'Merged quote: server price vs editor price',
            columns: [['what', 'What'], ['server', 'Stored by the merge'], ['editor', 'Editor on open']],
            rows: [
              { what: 'Materials', server: money(serverMat), editor: money(editor?.materialTotal) },
              { what: 'Subtotal', server: money(m?.subtotal), editor: money(editor?.subtotal) },
              { what: 'Total', server: money(m?.total), editor: money(editor?.total) },
              { what: 'Commission', server: money(m?.commission_amount), editor: '(not recalculated)' },
            ],
            highlight: ['editor'],
          },
          where: `${lineOf(t, MERGE, /const multiplier = m\.source_renovation_type === 'Tile Install'/)}; ${QUOTEUTILS}:${t.findLines(QUOTEUTILS, /const markupMultiplier = renovationType === 'Tile Install'/)[0]}`,
          related: 'M16.',
          note: 'The editor calculation is the app\'s own browser function (src/lib/quoteUtils.js) run by the lab with the arguments the Quote Builder passes; the screen itself is not opened. Whether the editor then saves the new price depends on the rep saving.',
        });
      },
    },
    {
      id: 'Q42', area: 'Quote PDF and sending', title: 'The quote PDF for an Alberta customer says "+HST" (Alberta has GST only)',
      plain: 'The quote PDF labels tax "GST" only when the region is exactly "British Columbia"; every other region, including "Alberta", "Red Deer", "Calgary" and "Edmonton", is labelled "HST" (the Ontario harmonised tax).',
      why: 'An Alberta customer receives a quote showing a tax that does not exist in their province. Together with the 13% default rate (M2) they are also charged Ontario\'s rate.',
      see: 'Open the PDF of an Alberta quote: the subtotal line ends with "(+HST)".',
      impact: 'Alberta customers get quotes and PDFs with the wrong tax name (and, with M2, the wrong amount), which looks unprofessional and can make a signed price legally disputable. The signed contract for "Alberta" or "Red Deer" regions also uses the Ontario agreement (front-end part, not run here).',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open (or create) a quote whose region is Alberta or Red Deer.',
        'Click Download PDF (or Preview PDF).',
        'Look at the subtotal line: it reads "(+HST)". Do the same for a British Columbia quote: it reads "(+GST)".',
      ],
      register: ['M4'],
      async run(t) {
        const cap = captureDocraptor(t);
        const regions = ['Alberta', 'Red Deer', 'Calgary', 'British Columbia', 'Ontario'];
        const rows = [];
        try {
          for (const region of regions) {
            const q = await quote(t, { quote_number: `TC-LAB83-${region.slice(0, 3).toUpperCase()}`, region, subtotal: 10000, tax_rate: region === 'Ontario' ? 13 : 5, tax_amount: region === 'Ontario' ? 1300 : 500, total: region === 'Ontario' ? 11300 : 10500 });
            await serviceLine(t, q.id, 'BATHROOM RENOVATION', 10000, { category: 'Labour' });
            const r = await callAs(t, 'rep1@example.com', 'getQuotePdfUrl', { quote_id: q.id }, 'user');
            const html = cap.take()[0] || '';
            const label = (textOf(html).match(/\(\+(\w+)\)/) || [])[1] || '(none)';
            rows.push({ region, status: r.status, label, right: region === 'Ontario' ? 'HST' : 'GST' });
          }
        } finally { cap.stop(); }
        const wrong = rows.filter((x) => x.label !== x.right);
        return t.result({
          result: rows.every((x) => x.label === '(none)') ? t.INFO : (wrong.length ? t.YES : t.NO),
          steps: [
            'Five fake quotes for $10,000, one each in Alberta, Red Deer, Calgary, British Columbia and Ontario.',
            'rep1 downloads each quote\'s PDF (getQuotePdfUrl). The lab captures the page sent to the PDF service and reads the tax label on the subtotal line.',
          ],
          expected: 'GST for Alberta, Red Deer, Calgary and British Columbia; HST for Ontario.',
          observed: rows.map((x) => `${x.region}: "+${x.label}" (HTTP ${x.status})`).join('; ') + `. Wrong: ${wrong.map((x) => x.region).join(', ') || 'none'}.`,
          code: {
            says: 'getTaxLabel returns GST only for the exact text "British Columbia". trackAndRedirectPdf has the same line. The contract helper in the browser knows Calgary and Edmonton only, so "Alberta" and "Red Deer" fall through there too.',
            excerpts: [
              at(t, PDFURL, /const getTaxLabel = /, 0, 1, 'Quote PDF: GST only for "British Columbia"'),
              at(t, TRACK, /const getTaxLabel = /, 0, 1, 'Tracked PDF: same rule'),
              at(t, CONTRACTUTILS, /const getTaxLabel = /, 0, 2, 'Contract (browser): Alberta = Calgary or Edmonton only'),
            ],
          },
          table: { title: 'Tax label on each quote PDF', columns: [['region', 'Region'], ['label', 'Label printed'], ['right', 'Correct label']], rows, highlight: ['label'] },
          where: `${lineOf(t, PDFURL, /const getTaxLabel = /)}; ${lineOf(t, TRACK, /const getTaxLabel = /)}`,
          related: 'M4 (PDF label part; the Ontario agreement chosen for Alberta / Red Deer is in the browser contract code and is not run here). M2 for the rate.',
          note: 'The PDF service is blocked; the lab answers with a placeholder PDF and reads the HTML the function sent.',
        });
      },
    },
    {
      id: 'Q43', area: 'Quote PDF and sending', title: 'The PDF link in quote emails leaves out custom lines that have no category',
      plain: 'There are two ways to build the quote PDF: the Download button (getQuotePdfUrl) and the tracked PDF link in emails (trackAndRedirectPdf). The Download version includes a custom line with no category; the emailed link\'s version drops it, so the two PDFs of the same quote differ.',
      why: 'The customer opens the PDF from the email and does not see a custom item they are paying for; the totals no longer add up to the lines shown.',
      see: 'Download PDF shows "LAB CUSTOM NICHE"; the PDF opened from the email link does not, although the total is the same.',
      impact: 'Customers receive a PDF whose listed lines do not add up to the total, which causes questions, delays signing and can lead to disputes about what was included.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote; add a custom line item (not from the catalog) and leave its category empty.',
        'Click Download PDF: the custom line is listed.',
        'Send the quote email to a test address you control and open the "View PDF" link in it: the custom line is missing, the total is unchanged.',
      ],
      register: ['NEW-SEC-2'],
      async run(t) {
        const q = await quote(t, { quote_number: 'TC-LAB8401', subtotal: 3650, tax_amount: 474.5, total: 4124.5 });
        await serviceLine(t, q.id, 'TILE INSTALL', 3000, { category: 'Tile' });
        await serviceLine(t, q.id, 'LAB CUSTOM NICHE', 650, { is_custom: true, approval_status: 'Approved' });
        const cap = captureDocraptor(t);
        let viaButton, viaLink, htmlButton = '', htmlLink = '';
        try {
          viaButton = await callAs(t, 'rep1@example.com', 'getQuotePdfUrl', { quote_id: q.id }, 'user');
          htmlButton = cap.take()[0] || '';
          viaLink = await getWithQuery(t, 'trackAndRedirectPdf', { quote_id: q.id, quote_number: q.quote_number, customer_email: 'pat.example@example.test' });
          htmlLink = cap.take()[0] || '';
        } finally { cap.stop(); }
        const has = (h, s) => textOf(h).includes(s);
        const rows = ['TILE INSTALL', 'LAB CUSTOM NICHE'].map((name) => ({ line: name, button: has(htmlButton, name) ? 'listed' : 'missing', link: has(htmlLink, name) ? 'listed' : 'missing' }));
        const dropped = has(htmlButton, 'LAB CUSTOM NICHE') && !has(htmlLink, 'LAB CUSTOM NICHE');
        return t.result({
          result: !htmlButton || !htmlLink ? t.INFO : (dropped ? t.YES : t.NO),
          steps: [
            `A fake quote ${q.quote_number}: TILE INSTALL ($3,000, category Tile) and an approved custom line LAB CUSTOM NICHE ($650, no category).`,
            'rep1 downloads the PDF (getQuotePdfUrl).',
            'The customer opens the tracked PDF link from the email with no login (trackAndRedirectPdf with the quote id), which builds its own PDF.',
            'The lab captures both pages sent to the PDF service and looks for each line.',
          ],
          expected: 'Both PDFs list both lines.',
          observed: `Download: HTTP ${viaButton?.status}; email link: HTTP ${viaLink?.status}. ${rows.map((x) => `${x.line}: download ${x.button}, email link ${x.link}`).join('; ')}.`,
          code: {
            says: 'getQuotePdfUrl keeps a line that has a category, a service type or is custom. trackAndRedirectPdf keeps only lines with a category.',
            excerpts: [
              at(t, PDFURL, /\.filter\(s => s\.line_item_name && !s\.is_optional && \(s\.category/, 0, 1, 'Download: category OR service type OR custom'),
              at(t, TRACK, /\.filter\(s => s\.category && s\.line_item_name && !s\.is_optional\)/, 0, 1, 'Email link: category only'),
            ],
          },
          table: { title: 'Lines in each PDF', columns: [['line', 'Line'], ['button', 'Download PDF'], ['link', 'Email PDF link']], rows, highlight: ['link'] },
          where: lineOf(t, TRACK, /\.filter\(s => s\.category && s\.line_item_name && !s\.is_optional\)/),
          related: 'NEW-SEC-2.',
          note: 'The PDF service is blocked; the lab answers with a placeholder PDF and reads the HTML each function sent. The email link was opened by loading the function directly with a query string, as in Q15.',
        });
      },
    },
    {
      id: 'Q44', area: 'AI tools', title: 'Order sheets and signed contracts are sent to the photo-reading AI as if they were site photos',
      plain: 'The Rough Materials Advisor asks an AI to describe a quote\'s site photos and drawings. The function treats every PDF attached to the quote as a photo, whatever it is filed as, so material order PDFs and an "Other" PDF such as the signed contract are each sent to the AI, one call per file.',
      why: 'The AI describes an order sheet or a contract as if it were a room, which feeds wrong information into the materials estimate. Every extra file is an extra AI call, and documents with customer details go to the AI provider for no reason.',
      see: 'The advisor\'s photo notes include descriptions of the Home Depot order PDF and the signed contract.',
      impact: 'Rough-material estimates can be built on descriptions of the wrong documents, so jobs are under- or over-ordered. Signed contracts (names, addresses, prices, signatures) are sent to an outside AI service without need, and AI costs grow with every PDF on the quote.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote; on the Attachments tab add one site photo, one PDF filed as "Material" and one PDF filed as "Other".',
        'Open the Rough Materials Advisor on that quote and run it.',
        'Look at the photo notes it used: there is a description for each of the three files, including the two PDFs that are not photos.',
      ],
      register: ['NEW-RM-5'],
      async run(t) {
        const q = await quote(t);
        const files = [
          { attachment_type: 'Photo', file_name: 'lab-bathroom.jpg', file_type: 'image/jpeg', room_type: 'Bathroom', stage: 'Before', expected: 'yes' },
          { attachment_type: 'Material', file_name: 'lab-hd-order.pdf', file_type: 'application/pdf', expected: 'no' },
          { attachment_type: 'Other', file_name: 'lab-signed-contract.pdf', file_type: 'application/pdf', expected: 'no' },
        ];
        for (const f of files) await t.svc().QuoteAttachment.create({ quote_id: q.id, attachment_type: f.attachment_type, file_name: f.file_name, file_type: f.file_type, room_type: f.room_type, stage: f.stage, file_url: `http://127.0.0.1:8787/files/${f.file_name}` });
        t.aiAnswer(() => 'Simulated description of the file.');
        const r = await callAs(t, 'rep1@example.com', 'interpretQuoteAttachments', { quote_id: q.id }, 'user');
        const ai = t.aiCalls();
        const sent = (r.json?.interpretations || []).map((x) => x.file_name);
        const rows = files.map((f) => ({ ...f, sent: sent.includes(f.file_name) ? 'yes' : 'no' }));
        const wrong = rows.filter((x) => x.expected === 'no' && x.sent === 'yes');
        return t.result({
          result: r.status !== 200 ? t.INFO : (wrong.length ? t.YES : t.NO),
          steps: [
            `A fake quote ${q.quote_number} (rep1) with three attachments: a Before bathroom photo, a Home Depot order PDF filed as "Material", and the signed contract PDF filed as "Other".`,
            'rep1 runs the photo interpretation the Rough Materials Advisor uses (interpretQuoteAttachments). The AI answer is simulated.',
          ],
          expected: 'Only the photo (and drawings) go to the photo AI; order sheets and contracts are left out.',
          observed: `HTTP ${r.status}; files described: ${sent.join(', ') || 'none'}; AI calls made: ${ai.length} (one per file). Not photos but sent: ${wrong.map((x) => `${x.file_name} (${x.attachment_type})`).join(', ') || 'none'}.`,
          code: {
            says: 'isVisual accepts Drawing, Photo, Visualizer images, any image, and any PDF whatever its type. Each file is then sent to the AI in its own call.',
            excerpts: [
              at(t, INTERPRET, /const isVisual = \(a: Attachment\) =>/, 0, 6, 'Any PDF counts as a photo'),
              at(t, INTERPRET, /const res = await base44\.asServiceRole\.integrations\.Core\.InvokeLLM\(\{/, 0, 4, 'One AI call per file'),
            ],
          },
          table: { title: 'Attachments and what was sent to the AI', columns: [['file_name', 'File'], ['attachment_type', 'Filed as'], ['expected', 'Should go to the photo AI'], ['sent', 'Sent to the AI']], rows, highlight: ['sent'] },
          where: lineOf(t, INTERPRET, /const isVisual = \(a: Attachment\) =>/),
          related: 'NEW-RM-5.',
          note: 'AI answers are simulated by the lab (no AI service was called). The files themselves do not exist locally; only the selection and the number of AI calls are checked.',
        });
      },
    },
    {
      id: 'Q45', area: 'Archive and reactivation', title: 'The shared delete helper deletes a sold job if it is ever called without the delete screen\'s check',
      plain: 'Deleting a quote goes through a shared helper (archiveQuoteTree) that hides the quote and all its add-ons. The helper itself does not refuse sold quotes; only the one function that uses it today (archiveQuote, behind the Delete button) checks for sold quotes first.',
      why: 'Any future function or automation that reuses the helper, without copying the check, can hide a sold, paid job and its add-ons from every list.',
      see: 'A sold job given to the helper directly is marked deleted, with its sold add-on.',
      impact: 'Today the Delete button is protected (see Q21). If another function reuses the helper, sold jobs could disappear from sold reports, scheduling and finance with no warning. Low risk now, a trap for later changes.',
      reproduce: [
        '(developer) In a scratch script, import archiveQuoteTree from base44/shared/quoteArchive.ts.',
        '(developer) Call it with a service-role client, the id of a Sold quote that has a Sold add-on, and any email.',
        'Log in as admin at http://127.0.0.1:5173 and open Deleted Archive: the sold job and its add-on are there.',
      ],
      register: ['NEW-G3-1'],
      async run(t) {
        const parent = await quote(t, { quote_number: 'TC-LAB8501', status: 'Sold', sold_date: dayOf(-5 * DAY) });
        const child = await quote(t, { quote_number: 'TC-LAB8501-A1', parent_quote_id: parent.id, status: 'Sold' });
        const viaButton = await callAs(t, 'rep1@example.com', 'archiveQuote', { quote_id: parent.id }, 'user');
        const afterButton = await t.get('Quote', parent.id);
        const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo/base44/shared/quoteArchive.ts');
        const { archiveQuoteTree } = await import(pathToFileURL(lib).href);
        const res = await archiveQuoteTree({ asServiceRole: { entities: t.svc() } }, [parent.id], 'lab.script@example.test');
        const rows = await Promise.all([parent, child].map((x) => t.get('Quote', x.id)));
        const deleted = rows.filter((x) => x?.is_deleted === true).length;
        return t.result({
          result: deleted === 2 ? t.YES : t.NO,
          steps: [
            'A fake sold job TC-LAB8501 with a sold add-on TC-LAB8501-A1.',
            'rep1 clicks Delete on the job (archiveQuote): archiveQuote’s own sold check applies.',
            'The test then calls the shared helper archiveQuoteTree directly with the job\'s id, as any other backend code could (service-role client).',
          ],
          expected: 'Both refuse: a sold quote tree is never hidden, whoever calls the helper.',
          observed: `Delete button: HTTP ${viaButton.status} "${viaButton.json?.error || ''}"; job deleted = ${afterButton?.is_deleted ?? false}. Helper called directly: ${JSON.stringify(res)}; ${deleted} of 2 sold quotes now marked deleted (deleted_by ${rows[0]?.deleted_by || '-'}).`,
          code: {
            says: 'archiveQuoteTree collects the tree and sets is_deleted on every quote; there is no status check inside it. findSoldQuotesInTree exists, but only archiveQuote calls it.',
            excerpts: [
              at(t, 'base44/shared/quoteArchive.ts', /export async function archiveQuoteTree/, 0, 14, 'Helper: no sold check'),
              at(t, ARCHIVE, /const sold = await findSoldQuotesInTree/, 0, 6, 'The only guard, in the caller'),
            ],
          },
          table: { title: 'The sold tree after the direct helper call', columns: [['quote_number', 'Quote'], ['status', 'Status'], ['is_deleted', 'Deleted'], ['deleted_by', 'Deleted by']], rows, highlight: ['is_deleted'] },
          where: lineOf(t, 'base44/shared/quoteArchive.ts', /export async function archiveQuoteTree/),
          related: 'NEW-G3-1.',
          note: 'The direct call is a lab script imitating a future caller; no function in the app calls the helper without the check today.',
        });
      },
    },
    {
      id: 'Q46', area: 'Line items', title: 'After a SKU is filled in on a sold job\'s material, even a wording change to that job is refused',
      plain: 'When a job is sold, its line items are frozen in a "contract value lock", including each material\'s SKU. A background fix (reconcileAfsMissingSku) later writes missing SKUs onto sold jobs\' materials. From then on every save of the job\'s lines differs from the frozen copy in the SKU, so each save is refused as a "value change", even one that only edits a description.',
      why: 'Finance and admins can no longer correct wording, notes or descriptions on that job; the only way out is a formal correction for a change that is not a price change.',
      see: 'Editing only a description on the sold job and saving shows "This contract value is locked..." and nothing is saved.',
      impact: 'Staff lose time on sold jobs that cannot be edited at all, and are pushed to use the contract-value correction tool for non-price changes, which muddies the audit trail of real price corrections.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a sold, locked job whose material line has no SKU.',
        '(developer) Run reconcileAfsMissingSku for that job (or set the SKU on the material line directly, as it does).',
        'In the Quote Builder, change only the description of a service line and save.',
        'The save is refused with "This contract value is locked (Sold/signed)..." and the activity feed shows "Blocked a value-changing line-item save".',
      ],
      register: ['D39'],
      async run(t) {
        const q = await quote(t, { quote_number: 'TC-LAB8601', status: 'Draft', subtotal: 2600, tax_amount: 338, total: 2938 });
        const s = await serviceLine(t, q.id, 'VANITY INSTALL', 1400, { category: 'Plumbing', description: 'Install vanity' });
        const mt = await t.svc().MaterialLineItem.create({ quote_id: q.id, material: 'LAB VANITY 36IN', quantity: 1, unit_price: 774.19, sku: '' });
        const soldRec = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: dayOf(0) });
        const lock = await t.fire('Lock Contract Value on Sold or Signed', { entity_id: q.id, data: soldRec, type: 'update' });
        const locked = await t.get('Quote', q.id);
        const control = await callAs(t, ADMIN, 'saveQuoteLineItems', { quoteId: q.id, services: [{ ...(await t.get('ServiceLineItem', s.id)), description: 'Install vanity (wording 1)' }], materials: [{ ...(await t.get('MaterialLineItem', mt.id)) }], manageLineIds: { services: [s.id], materials: [mt.id] } }, 'admin');
        // What the SKU fix writes (lab: written directly; the real function matches SKUs from AFS archive rows).
        await t.svc().MaterialLineItem.update(mt.id, { sku: '1001234567' });
        const svcNow = await t.get('ServiceLineItem', s.id);
        const matNow = await t.get('MaterialLineItem', mt.id);
        const r = await callAs(t, ADMIN, 'saveQuoteLineItems', {
          quoteId: q.id,
          services: [{ ...svcNow, description: 'Install vanity and faucet (wording only)' }],
          materials: [{ ...matNow }],
          manageLineIds: { services: [s.id], materials: [mt.id] },
        }, 'admin');
        const svcAfter = await t.get('ServiceLineItem', s.id);
        const blocked = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id && l.action === 'contract_value_lock_blocked');
        return t.result({
          result: !locked?.contract_value_locked || control.status !== 200 ? t.INFO : (r.status === 403 && r.json?.contract_locked ? t.YES : t.NO),
          steps: [
            `A fake job ${q.quote_number} with one service line and one material line with no SKU; it is marked Sold and the lock automation "Lock Contract Value on Sold or Signed" fires (the frozen copy has SKU "").`,
            'Control: an admin changes only the service description and saves; this must work.',
            'The SKU fix writes SKU 1001234567 onto the material line (lab: written directly, the same field reconcileAfsMissingSku sets).',
            'The admin changes only the description again and saves (saveQuoteLineItems with the lines as stored).',
          ],
          expected: 'A description-only edit saves; a SKU filled in after the sale is not treated as a price change.',
          observed: `Lock: ${lock.runs[0]?.status}, quote locked = ${locked?.contract_value_locked}. Control wording save before the SKU: HTTP ${control.status}. Wording save after the SKU: HTTP ${r.status} "${String(r.json?.error || 'saved').slice(0, 120)}". Description now "${svcAfter?.description}". "Blocked" history entries: ${blocked.length}.`,
          code: {
            says: 'The lock compares priced keys of the frozen scope with the incoming lines, and the material key includes the SKU. A SKU written after the lock makes every later save look like a value change.',
            excerpts: [
              at(t, 'base44/shared/contractLock.ts', /const mat = \(materials \|\| \[\]\)/, 0, 9, 'Material key includes the SKU'),
              at(t, SAVE, /if \(pricedScopeChanged\(baseline, services, materials\)\) \{/, 0, 1, 'Any difference refuses the save'),
            ],
          },
          where: `${lineOf(t, 'base44/shared/contractLock.ts', /const mat = \(materials \|\| \[\]\)/)}; ${lineOf(t, SAVE, /if \(pricedScopeChanged\(baseline, services, materials\)\) \{/)}`,
          related: 'D39.',
          note: 'The SKU fix itself (reconcileAfsMissingSku) was not run: it needs an AFS add-on with archive rows to match against. The test writes the same field it writes. The lock and the save are the app\'s real functions.',
        });
      },
    },
  ],
};
