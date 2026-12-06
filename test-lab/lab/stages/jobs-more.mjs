// Stage 7 (part 2): Installation & Jobs — scope sending, scope PDFs and panel data,
// installer matching, contractor reminders and job notices. Joined with jobs.mjs
// (same key), which carries the stage name and blurb. See lab/kit.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { UPLOADS_DIR } from '../../../repo/server/config.js';
import { readUpload } from '../../../repo/server/integrations.js';

const F = (n) => `base44/functions/${n}/entry.ts`;
const SCOPE_PDF = F('sendScopePDF');
const TRADE_PDF = F('getTradeScopePdfUrl');
const PANEL = F('getScopePanelData');
const MATCH = F('matchInstallersToSubcontractors');
const UNACC = F('notifyUnacceptedJobs');
const TASK = F('notifyTaskAssigned');
const REPLY = F('sendJobReply');
const PERMIT = F('notifyPermitRequired');
const DOCFLAG = F('notifyDocumentationFlagged');
const ESCREP = F('generateEscalationReport');
const SCOPEOK = F('notifyScopeReviewApproved');
const DEFER = 'base44/shared/postSendMarks.ts';
const ASSIGNEE = 'base44/shared/taskAssigneeEmail.ts';
const ACCEPT_UI = 'src/components/contractors/ContractorJobDetailSheet.jsx';
const QUOTE_RULE = 'base44/entities/Quote.jsonc';

const WF_UNACC = 'Weekly Unaccepted Job Alert';
const WF_DOC = 'Notify on Documentation Flagged';
const CREDF = F('checkCredentialExpiry');
const SIGLIB = 'base44/shared/userSignature.ts';
const KILL = 'base44/shared/killSwitch.ts';
const QUEUE = 'base44/shared/emailQueue.ts';

// ---- Small helpers for this stage part (not in the kit) ----

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
function day(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const toList = (v) => (Array.isArray(v) ? v : v ? String(v).split(',').map((s) => s.trim()) : []);
const mails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).join(', ')}`).join('; ') : '(none)');
/** A no-login call was turned away: 401/403, or the platform's own 'must be logged in' error (auth.me() throws, the function answers 500). */
const refused = (r) => r.status === 401 || r.status === 403 || (r.status === 500 && /logged in|unauthori/i.test(JSON.stringify(r.json || {})));
const said = (r) => `HTTP ${r.status}${r.json?.error ? ` ("${String(r.json.error).slice(0, 60)}")` : ''}`;

async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** Every request the functions made to the (blocked) outside world since index n0, as recorded by the fetch stub. */
const fetchMark = (t) => t.platform.env.fetch.calls().length;
const fetchesSince = (t, n0, re) => t.platform.env.fetch.calls().slice(n0).filter((c) => re.test(c.url));
const resendSends = (t, n0) => fetchesSince(t, n0, /api\.resend\.com\/emails\/?$/).filter((c) => c.method === 'POST').map((c) => c.json || {});

/**
 * Lab stand-in for Base44's file server: the local platform hands out file links on
 * 127.0.0.1:8787 but does not listen on that port in the lab. For the duration of fn,
 * those links are answered from the lab's upload folder (read only). Nothing else changes.
 */
async function withLocalFiles(fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    const m = /^http:\/\/127\.0\.0\.1:8787\/api\/apps\/[^/]+\/files\/([0-9a-f]{32})\/([^?]+)/.exec(String(url || ''));
    if (m) {
      const hit = readUpload(m[1], decodeURIComponent(m[2]), UPLOADS_DIR);
      return hit ? new Response(fs.readFileSync(hit.file), { status: 200, headers: { 'content-type': hit.type } }) : new Response('not found', { status: 404 });
    }
    return prev(input, init);
  };
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

/** Files under repo/src that mention a backend function by name (to show it has no caller). */
function srcCallers(name) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo/src');
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(jsx?|tsx?)$/.test(f.name) && fs.readFileSync(p, 'utf8').includes(`'${name}'`)) out.push(path.relative(root, p)); } };
  walk(root);
  return out;
}
/** Undo window down to its minimum (30 s) for queued sends. */
const shortUndo = (t) => t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
/** The undo window is over: move the queued email's submit time into the past (what 30 s of waiting would do). */
const closeWindow = (t, id) => t.setFields('ScheduledEmail', id, { scheduled_for: new Date(Date.now() - 5000).toISOString() });

/** Entity data rule checker (same as finance.mjs): the lab does not enforce data rules. */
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
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}
async function allows(t, email, role, entity, op, rec) {
  return ruleAllows(entityRule(entity, op), { id: await t.userId(email), email, role }, rec);
}

const SUB_A = 'TEST PLUMBING LTD';
const SUB_A_MAIL = 'office@testplumbing.example.test';
const SUB_B = 'TEST ELECTRIC CO';
const SUB_B_MAIL = 'office@testelectric.example.test';
const SCHED = 'sched1@example.test';
const ADMIN = 'admin1@example.test';
const SUBLOGIN = 'crew@testelectric.example.test';

function newSub(t, extra = {}) {
  return t.svc().Subcontractor.create({
    name: SUB_A, email: SUB_A_MAIL, phone: '+1(555)010-0101', trade: 'Plumbing', is_active: true, onboarding_status: 'Active',
    installers: [{ name: 'SAM INSTALLER', email: 'sam@testplumbing.example.test', trade: 'Plumbing', phone: '+1(555)010-0102' }], ...extra,
  });
}
const newSubB = (t, extra = {}) => t.svc().Subcontractor.create({ name: SUB_B, email: SUB_B_MAIL, phone: '+1(555)010-0201', trade: 'Electrical', is_active: true, onboarding_status: 'Active', ...extra });
function newJob(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0701', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', customer_city: 'Toronto', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com',
    sales_rep_name: 'Test Rep One', renovation_type: 'Bathroom', status: 'Sold', subtotal: 20000, tax_amount: 2600, total: 22600,
    trade_contractors: { Plumbing: SUB_A }, trade_start_dates: { Plumbing: day(14) }, ...extra,
  });
}
const SCOPE_HTML = '<html><body><h1>Plumbing Scope</h1><div class="meta-value">Issued: 01 JAN 2026</div><ul><li>Rough-in for new shower valve</li><li>Install toilet and vanity</li></ul></body></html>';
/** Scheduler sends the Plumbing scope, the undo window closes, the page submits it (as in J13). */
async function scopeSend(t, job) {
  const send = await withLocalFiles(() => t.callAs(SCHED, 'sendScopePDF', { quoteId: job.id, trade: 'Plumbing', toEmail: SUB_A_MAIL, htmlContent: SCOPE_HTML, message: 'Please confirm the start date.', post_send: { scope: { quote_id: job.id, trade: 'Plumbing', option: 'Option A', sent_to: SUB_A_MAIL } } }, 'scheduling'));
  const id = send.json?.id;
  if (id) await closeWindow(t, id);
  const submit = id ? await withLocalFiles(() => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling')) : { status: 0, json: null };
  return { send, submit, id };
}

export default {
  key: 'jobs', order: 7,
  cases: [
    // ------------------------------------------------------------------ scope sending
    {
      id: 'J13', area: 'Sending scopes to contractors', appPath: '/scheduling',
      title: 'Scheduling sends the Plumbing scope: it waits out the Undo window, then goes once to the contractor with the PDF',
      plain: 'Scope emails are held for the Undo Send window and only then built and sent. The test checks the held state, the single send after the window, the PDF and the "Sent:" date stamp.',
      why: 'The scope is what the crew builds from. It must reach the right contractor exactly once, with the document attached.',
      see: 'Scheduling, job Q-TEST-0701, Communications: one Plumbing scope email to TEST PLUMBING LTD marked Sent.',
      impact: 'If this regressed, contractors could get a scope twice, too early (before Undo), or without the PDF, and build from the wrong document. Here it is held, then sent once with the PDF.',
      reproduce: [
        'Log in as a scheduler. Open a sold job with Plumbing assigned to a subcontractor.',
        'In the scope panel, send the Plumbing scope with a short message.',
        'Wait for the Undo countdown to finish.',
        'Open Communications / Email Logs: one Plumbing scope email to the contractor, marked Sent, with the scope PDF attached.',
      ],
      register: [],
      async run(t) {
        await newSub(t);
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await shortUndo(t);
        const m = await t.mark();
        const n0 = fetchMark(t);
        const send = await withLocalFiles(() => t.callAs(SCHED, 'sendScopePDF', { quoteId: job.id, trade: 'Plumbing', toEmail: SUB_A_MAIL, htmlContent: SCOPE_HTML, message: 'Please confirm the start date.' }, 'scheduling'));
        const id = send.json?.id;
        const held = id ? await t.get('ScheduledEmail', id) : null;
        const sentDuringWindow = resendSends(t, n0).length;
        if (id) await closeWindow(t, id);
        const submit = id ? await withLocalFiles(() => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling')) : { status: 0, json: null };
        const again = id ? await withLocalFiles(() => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling')) : { status: 0, json: null };
        const rec = id ? await t.get('ScheduledEmail', id) : null;
        const sends = resendSends(t, n0);
        const pdfReq = fetchesSince(t, n0, /docraptor\.com/).map((c) => c.json?.doc?.document_content || '');
        const att = (sends[0]?.attachments || []).map((a) => a.filename);
        const emails = (await t.since(m)).emails;
        const ok = held?.status === 'pending' && sentDuringWindow === 0 && sends.length === 1 && toList(sends[0].to).includes(SUB_A_MAIL)
          && att.includes('scope-Plumbing-Q-TEST-0701.pdf') && rec?.status === 'sent' && pdfReq.some((h) => /Sent: /.test(h));
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `Fake sold job Q-TEST-0701 (PAT EXAMPLE), Plumbing assigned to ${SUB_A} (${SUB_A_MAIL}). Undo window set to its 30-second minimum.`,
            'A scheduling user sends the Plumbing scope (sendScopePDF) with a short message.',
            'The undo window is closed (submit time moved into the past) and the sender\'s page submits it (submitQueuedEmailNow), as the countdown does at zero. It then asks again.',
          ],
          expected: 'Held as "pending" with nothing sent; after the window exactly one email to the contractor with the scope PDF; the PDF says "Sent:" instead of "Issued:"; a second submit sends nothing.',
          observed: `Send: HTTP ${send.status}, queued ${send.json?.queued}, status "${held?.status}", ${sentDuringWindow} sent during the window. Submit: HTTP ${submit.status} ${JSON.stringify(submit.json)}. Second submit: ${JSON.stringify(again.json)}. Emails: ${mails(emails)}; attachments ${att.join(', ') || 'none'}. Queue record now "${rec?.status}". PDF built ${pdfReq.length}x; "Sent:" stamp ${pdfReq.some((h) => /Sent: /.test(h)) ? 'present' : 'missing'}.`,
          code: {
            says: 'The first call stores the scope document privately and queues a "deferred send". When the window closes the queue replays sendScopePDF with the queue record id; only then is the PDF made (DocRaptor) and the email sent. A claim on the record lets only one submitter win.',
            excerpts: [
              snip(t, SCOPE_PDF, /if \(!deferred\) \{/, 0, 12, 'First call: store the scope and queue it'),
              snip(t, SCOPE_PDF, /const scopePdfBase64 = await htmlToPdfBase64/, 0, 5, 'Replay: build the PDF and attach it'),
            ],
          },
          table: { title: 'Queue record after the send', columns: [['to_emails', 'To'], ['subject', 'Subject'], ['status', 'Status'], ['defer_function', 'Replayed by']], rows: rec ? [rec] : [], highlight: ['status'] },
          where: `${SCOPE_PDF}:${lineNo(t, SCOPE_PDF, /if \(!deferred\) \{/)}`,
          related: 'No issue. (Duplicate scope history rows are NEW-SEND-3; dropped signatures NEW-SEND-4.)',
          note: 'Lab: the 30-second wait is replaced by moving the submit time into the past. The local platform hands out file links it does not serve in the lab; this case answers them from the lab upload folder.',
        });
      },
    },
    {
      id: 'J14', area: 'Sending scopes to contractors', appPath: '/scheduling',
      title: 'A subcontractor login can email any private stored file, as a PDF, to any outside address',
      plain: 'The scope sender lets whoever sends it point at any file already stored in the app instead of a scope. It opens that file with full access, turns it into a PDF and emails it to whatever address is typed in. It only checks for a login, not the role, so anyone with a login to the app, whatever their role — including a subcontractor or installer account — passes.',
      why: 'Private files (contracts, customer documents) can be sent out of the company under a Tri Coast sender name, with a Tri Coast reply-to.',
      see: 'Email Logs: a "Plumbing Scope" email to outsider@example.test sent by the subcontractor login, carrying the private file.',
      impact: 'Anyone with a login to the app, whatever their role (even a subcontractor), can have any private file (signed contracts, customer documents) turned into a PDF and emailed to any outside address under Tri Coast\'s name: a serious privacy and data-leak risk.',
      reproduce: [
        '(developer) Log in as a subcontractor.',
        '(developer) Call the backend function sendScopePDF with a job id, trade Plumbing, toEmail = an outside address, no htmlContent, and scope_html_uri = the stored uri of a private file (e.g. from a queue record or Email Log).',
        '(developer) After the Undo window, submit it with submitQueuedEmailNow.',
        'The outside address receives the private file as a PDF.',
      ],
      register: ['L1', 'S19'],
      async run(t) {
        const job = await newJob(t);
        await shortUndo(t);
        const priv = await t.platform.env.anonymousClient.asServiceRole.integrations.Core.UploadPrivateFile({
          file: new File(['<html><body><h1>PRIVATE: signed contract PAT EXAMPLE</h1><p>Contract value $22,600. Customer phone +1(555)010-0001.</p></body></html>'], 'contract-PAT-EXAMPLE.html', { type: 'text/html' }),
        });
        await t.user(SUBLOGIN, 'subcontractor', { full_name: 'Crew Lead' });
        const n0 = fetchMark(t);
        const m = await t.mark();
        const send = await withLocalFiles(() => t.callAs(SUBLOGIN, 'sendScopePDF', { quoteId: job.id, trade: 'Plumbing', toEmail: 'outsider@example.test', scope_html_uri: priv.file_uri }, 'subcontractor'));
        const id = send.json?.id;
        if (id) await closeWindow(t, id);
        const submit = id ? await withLocalFiles(() => t.callAs(SUBLOGIN, 'submitQueuedEmailNow', { id }, 'subcontractor')) : { status: 0, json: null };
        const sends = resendSends(t, n0);
        const pdfHtml = fetchesSince(t, n0, /docraptor\.com/).map((c) => c.json?.doc?.document_content || '').join(' ');
        const leaked = sends.some((s) => toList(s.to).includes('outsider@example.test')) && /PRIVATE: signed contract/.test(pdfHtml);
        const emails = (await t.since(m)).emails;
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            'A private file (contract-PAT-EXAMPLE.html, "PRIVATE: signed contract PAT EXAMPLE") is stored with Base44\'s private upload, as the app stores documents.',
            'A user with the subcontractor role calls sendScopePDF for job Q-TEST-0701 with toEmail outsider@example.test and scope_html_uri = that private file, no scope content of its own.',
            'After the undo window the same login submits the queued email (submitQueuedEmailNow).',
          ],
          expected: 'Refused: a subcontractor cannot send scopes, and no login can name an arbitrary stored file.',
          observed: `Send: HTTP ${send.status}, queued ${send.json?.queued}. Submit: ${JSON.stringify(submit.json)}. Emails: ${mails(emails)}. The PDF sent to DocRaptor ${/PRIVATE: signed contract/.test(pdfHtml) ? 'contains the private contract text' : 'does not contain the private text'}; from "${sends[0]?.from || '-'}", reply-to ${sends[0]?.reply_to || '-'}.`,
          code: {
            says: 'Only a login is required. When no scope content is posted, the file named in scope_html_uri is opened with the service role (full access), and the result is queued and emailed to the posted toEmail.',
            excerpts: [
              snip(t, SCOPE_PDF, /let user = await base44\.auth\.me\(\)/, 0, 4, 'Only "logged in" is checked'),
              snip(t, SCOPE_PDF, /if \(!request\.htmlContent && request\.scope_html_uri\)/, 0, 9, 'Opens any stored file the caller names'),
            ],
          },
          table: { title: 'Emails sent', columns: [['to', 'To'], ['subject', 'Subject']], rows: emails.map((e) => ({ to: toList(e.to).join(', '), subject: e.subject })), highlight: ['to'] },
          where: `${SCOPE_PDF}:${lineNo(t, SCOPE_PDF, /request\.htmlContent && request\.scope_html_uri/)}`,
          related: 'L1, S19',
          note: 'Lab: file links are answered from the lab upload folder (the local platform does not serve them in the lab). On live, a stored file\'s private uri must be known; the app writes them into queue records and Email Logs.',
        });
      },
    },
    // ------------------------------------------------------------------ scope documents
    {
      id: 'J15', area: 'Scope documents', appPath: '/scheduling',
      title: 'The "download scope PDF" button stores the job\'s scope as a public file with a permanent link; anyone with a login, whatever their role, can create one',
      plain: 'The scope panel’s "Download PDF" turns the scope into a PDF and saves it as a public file: the link never expires and opens without signing in. It does not check the job or the role: anyone with a login to the app, whatever their role — including a subcontractor or installer account — can use it; only a request with no login is refused (correct).',
      why: 'Scope PDFs carry the customer\'s name and home address. A forwarded or leaked link stays open forever. Other reports (escalations) already use private storage with a 15-minute link.',
      see: 'Scheduling, scope panel, "Download PDF": the link opens without signing in.',
      impact: 'Scope PDFs are saved as public files whose links never expire and need no login, so a forwarded or leaked link exposes the customer\'s scope for good; anyone with a login, whatever their role (including a subcontractor), can create such public files.',
      reproduce: [
        'Log in as a scheduler. Open a job\'s scope panel and click "Download PDF"; copy the link.',
        'Open the link in a private window without signing in: it opens.',
        '(developer) Call getTradeScopePdfUrl logged in with any role (e.g. a subcontractor) with any HTML: it is stored publicly too.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const job = await newJob(t);
        const html = '<html><body><h1>Plumbing Scope</h1><p>PAT EXAMPLE, 1 EXAMPLE STREET, Toronto</p></body></html>';
        const anon = await t.call('getTradeScopePdfUrl', { html_content: html, quote_number: job.quote_number, trade: 'Plumbing' });
        await t.user(SUBLOGIN, 'subcontractor');
        const m = await t.mark();
        const n0 = fetchMark(t);
        const r = await t.callAs(SUBLOGIN, 'getTradeScopePdfUrl', { html_content: html, quote_number: job.quote_number, trade: 'Plumbing' }, 'subcontractor');
        const out = (await t.since(m)).outbox;
        const uploads = out.filter((o) => o.kind === 'integration' && /^Core\.Upload/.test(o.name)).map((o) => o.name);
        const doc = fetchesSince(t, n0, /docraptor\.com/)[0]?.json?.doc || {};
        const isPublic = uploads.includes('Core.UploadFile') && !uploads.includes('Core.UploadPrivateFile') && /^https?:/.test(r.json?.file_url || '');
        return t.result({
          result: refused(anon) && isPublic ? t.CONFIRM : !refused(anon) ? t.YES : t.NO,
          steps: [
            'Scope HTML for job Q-TEST-0701 (PAT EXAMPLE, 1 EXAMPLE STREET) is posted to getTradeScopePdfUrl with no login.',
            'The same is posted by a subcontractor-role login (not assigned to the job).',
          ],
          expected: 'No login: refused. A scope PDF of a customer\'s job should be private with a short-lived link (owner to confirm), and made only for staff on the job.',
          observed: `No login: ${said(anon)}. Subcontractor: HTTP ${r.status}, file_url ${r.json?.file_url ? r.json.file_url.replace(/[0-9a-f]{32}/, '<id>') : '-'}; storage used: ${uploads.join(', ') || 'none'}. DocRaptor request: test=${doc.test}, ${String(doc.document_content || '').length} characters of posted HTML.`,
          code: {
            says: 'Any login passes; the posted HTML is rendered as-is and the PDF is saved with UploadFile (public, permanent link). quote_number and trade only name the file; the job is never looked up. Compare generateEscalationReport, which uses UploadPrivateFile and a 900-second signed link.',
            excerpts: [
              snip(t, TRADE_PDF, /const user = await base44\.auth\.me\(\)/, 0, 4, 'Login only'),
              snip(t, TRADE_PDF, /const uploadResult = await base44\.asServiceRole\.integrations\.Core\.UploadFile/, 0, 1, 'Public upload'),
              snip(t, ESCREP, /UploadPrivateFile/, 0, 1, 'The escalation report stores privately'),
            ],
          },
          where: `${TRADE_PDF}:${lineNo(t, TRADE_PDF, /Core\.UploadFile/)}`,
          related: 'New.',
          note: 'Lab: DocRaptor is blocked and answers with a fake PDF; whether a public Base44 file link needs a login is a Base44 setting (public uploads do not).',
        });
      },
    },
    {
      id: 'J16', area: 'Scope documents', appPath: '/scheduling',
      title: 'A subcontractor login can open the scope panel data of any job, including the customer, the price and every contractor\'s contacts',
      plain: 'The scope panel only checks that the person may open the job, then loads everything else with full access. The app’s access rules let every subcontractor login open every job, so a contractor gets jobs that are not theirs, every email on the job (the customer’s included) and the whole active contractor list with contacts.',
      why: 'Contractors see competitors\' contacts, other jobs\' customers and prices, and the customer email thread.',
      see: 'Log in as a subcontractor and open a job in Scheduling that belongs to another contractor.',
      impact: 'A subcontractor login can open jobs that are not theirs and see the job\'s email history and the whole active contractor list (names, emails, phones), exposing other customers\' and contractors\' data.',
      reproduce: [
        'Log in as a subcontractor.',
        'Open Scheduling and select a job assigned to another contractor.',
        'Open its scope panel: the job, all its Email Logs and the active contractor list load.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        await newSub(t);
        await newSubB(t);
        const job = await newJob(t);
        await t.svc().EmailLog.create({ type: 'general', direction: 'inbound', quote_id: job.id, recipient_email: 'rep1@example.com', sent_by_email: 'pat.example@example.test', subject: 'Re: my bathroom', body_text: 'Please call me after 5, the code for the side gate is 1234.', status: 'success' });
        const anon = await t.call('getScopePanelData', { quoteId: job.id });
        await t.user(SUBLOGIN, 'subcontractor');
        const r = await t.callAs(SUBLOGIN, 'getScopePanelData', { quoteId: job.id }, 'subcontractor');
        const ruleOk = await allows(t, SUBLOGIN, 'subcontractor', 'Quote', 'read', await t.get('Quote', job.id));
        const j = r.json || {};
        const subs = (j.subcontractors || []).map((s) => `${s.name} <${s.email}>`);
        const problem = r.status === 200 && ruleOk && (j.emailLogs || []).length > 0 && subs.length > 1;
        return t.result({
          result: refused(anon) && problem ? t.YES : t.NO,
          steps: [
            `Job Q-TEST-0701 (PAT EXAMPLE) is assigned to ${SUB_A} only. A second contractor ${SUB_B} exists. The job has one inbound customer email.`,
            'getScopePanelData is called with no login, then by a subcontractor-role login (not on this job).',
            'The Quote read rule in the entity file is checked for that login (the lab does not enforce data rules).',
          ],
          expected: 'No login: refused. A subcontractor not on the job: refused, or at least no customer emails, price or other contractors\' contacts.',
          observed: `No login: ${said(anon)}. Subcontractor: HTTP ${r.status}; Quote rule allows this login to read the job: ${ruleOk}. Returned: job total $${j.quote?.total}, customer ${j.quote?.customer_email} / ${j.quote?.customer_phone}; ${(j.emailLogs || []).length} email log(s) ("${(j.emailLogs || [])[0]?.body_text || ''}"); contractors: ${subs.join(', ')}.`,
          code: {
            says: 'The only gate is reading the job with the caller\'s own client. The Quote read rule includes role subcontractor with no job condition, so it passes for every job. The rest (email logs, all active subcontractors) is read with the service role.',
            excerpts: [
              snip(t, PANEL, /quote = await base44\.entities\.Quote\.get\(quoteId\)/, 0, 0, 'Gate: caller can read the job'),
              snip(t, PANEL, /const \[services, scopeLineItems, attachments/, 0, 8, 'Everything else with full access'),
              snip(t, QUOTE_RULE, /"role": "subcontractor"/, 2, 1, 'Quote read rule: every subcontractor'),
            ],
          },
          where: `${PANEL}:${lineNo(t, PANEL, /const svc = base44\.asServiceRole/)}; ${QUOTE_RULE}:${lineNo(t, QUOTE_RULE, /"role": "subcontractor"/)}`,
          related: 'New.',
        });
      },
    },
    // ------------------------------------------------------------------ installers
    {
      id: 'J17', area: 'Installer matching', appPath: '/installer-matching',
      title: 'Badge-list import matches a different company\'s installer to our subcontractor and accepts an expired badge without a word',
      plain: 'The Home Depot badge spreadsheet is matched to subcontractors by name. A loose "contains" match puts TEST PLUMBING & HEATING INC\'s installer under TEST PLUMBING LTD; an expired badge date is carried over with no warning; an inactive subcontractor is matched; an unknown trade becomes "Labour". Non-admins are refused (correct).',
      why: 'Installers who are not ours, or whose Home Depot badge has expired, end up listed as ours and can be sent to a customer\'s home.',
      see: 'Installer Matching page: upload a badge list and look at the proposed matches.',
      impact: 'Badge spreadsheets can attach an installer to the wrong company, carry over expired badges, match inactive subcontractors and file unknown trades as "Labour", so the wrong or non-compliant installer is approved for Home Depot jobs.',
      reproduce: [
        'Log in as admin. Open Installer Matching.',
        'Upload a badge spreadsheet with an installer of TEST PLUMBING & HEATING INC, one with an expired badge date, one for an inactive company and one with an unknown trade.',
        'Look at the proposed matches: the first goes under TEST PLUMBING LTD, the expired date and inactive company pass with no warning, the unknown trade shows "Labour".',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await newSub(t);
        await newSubB(t, { is_active: false });
        const xlsx = createRequire(new URL('../../../repo/server/index.js', import.meta.url))('xlsx');
        const rows = [
          { 'Company Name': 'Test Plumbing', 'First Name': 'SAM', 'Last Name': 'INSTALLER', 'Badge EXPIRY date': day(-30), Cell: '+1(555)010-0102', Email: 'sam@testplumbing.example.test', 'Type of Trade': 'Plumbing', 'EntuitiveID#': 'LAB-1' },
          { 'Company Name': 'TEST PLUMBING & HEATING INC', 'First Name': 'LEE', 'Last Name': 'OTHERCO', 'Badge EXPIRY date': day(200), Cell: '+1(555)010-0301', Email: 'lee@otherco.example.test', 'Type of Trade': 'Plumbing', 'EntuitiveID#': 'LAB-2' },
          { 'Company Name': 'Test Electric Co', 'First Name': 'KIM', 'Last Name': 'WIRES', 'Badge EXPIRY date': day(100), Cell: '+1(555)010-0202', Email: 'kim@testelectric.example.test', 'Type of Trade': 'Gas Fitting', 'EntuitiveID#': 'LAB-3' },
        ];
        const wb = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(rows), 'Badges');
        const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const env = t.platform.env;
        if (!env.__labJobsBadgeFile) { env.onFetch((req) => /files\.example\.test\/lab-badges/.test(req.url), () => new Response(env.__labJobsBadgeFile(), { status: 200 })); }
        env.__labJobsBadgeFile = () => buf;
        const url = 'https://files.example.test/lab-badges.xlsx';
        const rep = await t.callAs('rep1@example.com', 'matchInstallersToSubcontractors', { file_url: url }, 'user');
        const r = await t.callAs(ADMIN, 'matchInstallersToSubcontractors', { file_url: url }, 'admin');
        const g = r.json?.groupedMatches || [];
        const flat = g.flatMap((x) => x.installers.map((i) => ({ sub: x.subcontractorName, installer: i.name, email: i.email, trade: i.trade, badge: i.license_expiry })));
        const lee = flat.find((x) => x.installer === 'LEE OTHERCO');
        const sam = flat.find((x) => x.installer === 'SAM INSTALLER');
        const kim = flat.find((x) => x.installer === 'KIM WIRES');
        const warnings = (r.json?.warnings || []).map((w) => w.reason);
        const expiredWarned = warnings.some((w) => /expir/i.test(w));
        const problem = lee?.sub === SUB_A || (sam && sam.badge < day(0) && !expiredWarned) || kim?.sub === SUB_B;
        return t.result({
          result: rep.status === 403 && problem ? t.YES : t.NO,
          steps: [
            `Subcontractors: ${SUB_A} (active) and ${SUB_B} (inactive).`,
            `A badge spreadsheet with 3 rows: "Test Plumbing" SAM INSTALLER, badge expired ${day(-30)}; "TEST PLUMBING & HEATING INC" LEE OTHERCO (a different company); "Test Electric Co" KIM WIRES, trade "Gas Fitting".`,
            'A rep uploads it (matchInstallersToSubcontractors), then an admin does.',
          ],
          expected: 'Rep refused. Admin: LEE left unmatched (different company), SAM flagged for the expired badge, KIM flagged (inactive subcontractor, unknown trade).',
          observed: `Rep: HTTP ${rep.status}. Admin: HTTP ${r.status}. Matches: ${flat.map((x) => `${x.installer} -> ${x.sub} (${x.trade}, badge ${x.badge || '-'})`).join('; ')}. Unmatched: ${(r.json?.noMatches || []).map((n) => n.companyName).join(', ') || 'none'}. Warnings: ${warnings.join('; ') || 'none'}.`,
          code: {
            says: 'After exact and suffix-stripped names, any subcontractor name contained in the company name (or the other way round) counts as a match, with only a "partial match" warning. The badge date is copied as license_expiry without comparing it to today. is_active is never read. Unknown trades fall back to Labour.',
            excerpts: [
              snip(t, MATCH, /\/\/ Try partial match/, 0, 11, 'Loose "contains" match'),
              snip(t, MATCH, /license_expiry: parseExpiry\(badgeExpiry\)/, 4, 2, 'Expiry copied, never checked'),
              snip(t, MATCH, /return tradeMap\[normalized\] \|\| 'Labour'/, 0, 0, 'Unknown trade becomes Labour'),
            ],
          },
          table: { title: 'Proposed matches', columns: [['installer', 'Installer'], ['sub', 'Matched to'], ['trade', 'Trade'], ['badge', 'Badge expiry']], rows: flat, highlight: ['sub', 'badge'] },
          where: `${MATCH}:${lineNo(t, MATCH, /\/\/ Try partial match/)}`,
          related: 'New. (The spreadsheet library version is V2.)',
          note: 'Lab: the spreadsheet is served by a stand-in for the file link (outside calls are blocked).',
        });
      },
    },
    // ------------------------------------------------------------------ reminders
    {
      id: 'J18', area: 'Contractor reminders', appPath: '/scheduling',
      title: 'Weekly unaccepted-job reminder: once one trade accepts, the other trade\'s contractor is never reminded; internal CC addresses are put in the contractor\'s To line',
      plain: 'The job has one "accepted" mark for all its trades. When the plumber accepts, the electrician on the same job drops out of the weekly reminder. The reminder to each contractor also lists the company\'s internal CC addresses as recipients. Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can trigger the whole send.',
      why: 'A contractor who never accepted can be a no-show on start day. Contractors see (and can reply-all to) internal staff addresses.',
      see: 'Job Q-TEST-0701 shows "accepted" although only the plumber accepted; the electrician\'s reminder lists only the other job.',
      impact: 'When one trade accepts a job, the other trades on it stop getting the weekly "please accept" reminder, so a contractor who never accepted can be assumed booked; internal CC addresses are shown to contractors, and anyone with a login, whatever their role, can trigger the send.',
      reproduce: [
        'Log in as a scheduler. Assign Plumbing and Electrical on a sold job to two companies.',
        'Log in as the plumber and accept the job.',
        '(developer) Run notifyUnacceptedJobs (the "Weekly Unaccepted Job Alert").',
        'The job shows "accepted", and the electrician\'s reminder no longer lists it; the reminder shows internal CC addresses.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await newSub(t);
        await newSubB(t);
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.svc().AppSettings.create({ key: 'notification_cc_emails', value: JSON.stringify(['ops.cc@example.test']) });
        const j1 = await newJob(t, { trade_contractors: { Plumbing: SUB_A, Electrical: SUB_B }, job_accepted_by_contractor: true, job_accepted_by_name: SUB_A, job_accepted_by_email: SUB_A_MAIL, job_start_date: day(10) });
        await newJob(t, { quote_number: 'Q-TEST-0702', customer_name: 'ALEX SAMPLE', customer_address: '2 SAMPLE ROAD', trade_contractors: { Electrical: SUB_B }, job_accepted_by_contractor: false, job_start_date: day(12) });
        const m = await t.mark();
        const n0 = fetchMark(t);
        const f = await withResendKey(t, () => t.fire(WF_UNACC, { as: 'service' }));
        const run = f.runs[0] || {};
        const sends = resendSends(t, n0);
        const toB = sends.find((s) => toList(s.to).includes(SUB_B_MAIL));
        const bJobs = toB ? ['Q-TEST-0701', 'Q-TEST-0702'].filter((q) => String(toB.html).includes(q)) : [];
        const n1 = fetchMark(t);
        const rep = await withResendKey(t, () => t.callAs('rep1@example.com', 'notifyUnacceptedJobs', {}, 'user'));
        const repSends = resendSends(t, n1).length;
        const ccInTo = toB && toList(toB.to).includes('ops.cc@example.test');
        const problem = toB && !bJobs.includes('Q-TEST-0701');
        await t.since(m);
        return t.result({
          result: problem || ccInTo ? t.YES : t.NO,
          steps: [
            `Job Q-TEST-0701: Plumbing ${SUB_A}, Electrical ${SUB_B}. ${SUB_A} accepted it from the contractor sheet (which sets job_accepted_by_contractor on the job). Job Q-TEST-0702: Electrical ${SUB_B}, not accepted.`,
            'AppSettings notification_cc_emails = ops.cc@example.test. An admin exists.',
            `Scheduled run of "${f.workflow}" fired as the automation service account (it requires a login).`,
            'A rep (role user) then calls notifyUnacceptedJobs directly.',
          ],
          expected: `${SUB_B} is reminded about both jobs (it accepted neither). Internal CC addresses are not shown to contractors. Only scheduling/admin or the schedule can trigger it.`,
          observed: `Workflow: HTTP ${run.status} ${JSON.stringify(run.json).slice(0, 120)}. Emails: ${sends.map((s) => `"${s.subject}" to ${toList(s.to).join(', ')}`).join('; ') || 'none'}. ${SUB_B}'s reminder lists: ${bJobs.join(', ') || 'none'}. Rep call: HTTP ${rep.status}, ${repSends} more email(s) sent.`,
          code: {
            says: 'Jobs are picked by one job-level flag job_accepted_by_contractor, which the contractor sheet sets for the whole job when any one contractor accepts. Each contractor email is sent to [contractor, ...ccEmails] in one To list. The function only checks that someone is logged in.',
            excerpts: [
              snip(t, UNACC, /job_accepted_by_contractor: \{ \$ne: true \}/, 3, 1, 'One flag per job'),
              snip(t, ACCEPT_UI, /job_accepted_by_contractor: true,/, 2, 4, 'Contractor sheet: any contractor sets it'),
              snip(t, UNACC, /const allToEmails = \[contractorEmail, \.\.\.ccEmails\]/, 0, 6, 'CC addresses in the contractor\'s To'),
            ],
          },
          table: { title: 'Jobs', columns: [['quote_number', 'Job'], ['trade_contractors', 'Trades'], ['job_accepted_by_contractor', 'Accepted (job-level)'], ['job_accepted_by_name', 'Accepted by']], rows: [{ ...(await t.get('Quote', j1.id)), trade_contractors: 'Plumbing, Electrical' }, { ...(await t.all('Quote')).find((q) => q.quote_number === 'Q-TEST-0702'), trade_contractors: 'Electrical' }], highlight: ['job_accepted_by_contractor'] },
          where: `${UNACC}:${lineNo(t, UNACC, /job_accepted_by_contractor: \{ \$ne: true \}/)}; ${UNACC}:${lineNo(t, UNACC, /const allToEmails/)}; ${ACCEPT_UI}:${lineNo(t, ACCEPT_UI, /job_accepted_by_contractor: true,/)}`,
          related: 'New. (Its sender address is A5.)',
        });
      },
    },
    {
      id: 'J19', area: 'Contractor reminders', appPath: '/scheduling',
      title: 'Assigning a Gantt task to a subcontractor emails nobody when the company email is on its main record',
      plain: 'The task notice only looks at the subcontractor\'s "contacts" list, not its main company email (which the job-assignment notice and the weekly reminder use). A subcontractor with only a main email gets no task notice; once a contact is added the notice goes out correctly.',
      why: 'Crews are not told about tasks they were booked for.',
      see: 'Scheduling Gantt: assign a task to TEST PLUMBING LTD; no email appears in Email Logs.',
      impact: 'A subcontractor set up with only a main company email gets no notice when a task is assigned, so the crew does not know about the work.',
      reproduce: [
        'Log in as admin. Make sure TEST PLUMBING LTD has a company email but no contacts.',
        'As a scheduler, open the Gantt and assign a task to TEST PLUMBING LTD.',
        'Email Logs: no task email. Add a contact with an email and assign again: the notice goes out.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const sub = await newSub(t);
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        const task = await t.svc().ScheduleTask.create({ quote_id: job.id, name: 'Plumbing rough-in', trade: 'Plumbing', start_date: day(14), end_date: day(15), duration_days: 2, status: 'Not Started', assigned_contractor_name: SUB_A });
        const m1 = await t.mark();
        const a = await t.callAs(SCHED, 'notifyTaskAssigned', { taskId: task.id }, 'scheduling');
        const e1 = (await t.since(m1)).emails;
        await t.svc().Subcontractor.update(sub.id, { contacts: [{ name: 'DISPATCH', email: 'dispatch@testplumbing.example.test' }] });
        const m2 = await t.mark();
        const b = await t.callAs(SCHED, 'notifyTaskAssigned', { taskId: task.id }, 'scheduling');
        const e2 = (await t.since(m2)).emails;
        const problem = e1.length === 0 && e2.length === 1;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `${SUB_A} with its main email ${SUB_A_MAIL} (as the subcontractor form saves it) and no contacts. A Gantt task "Plumbing rough-in" on job Q-TEST-0701 is assigned to it.`,
            'The Gantt sends the task notice (notifyTaskAssigned) as a scheduling user.',
            'A contact DISPATCH <dispatch@testplumbing.example.test> is added and the notice is sent again.',
          ],
          expected: `First send reaches ${SUB_A_MAIL}; second reaches the contact (and the main email).`,
          observed: `First: ${JSON.stringify(a.json)}; emails ${mails(e1)}. After adding a contact: ${JSON.stringify(b.json)}; emails ${mails(e2)}.`,
          code: {
            says: 'resolveAssigneeEmails collects contacts[].email and users whose name equals the assignee. It never reads the subcontractor\'s email field.',
            excerpts: [
              snip(t, ASSIGNEE, /if \(subcontractor && Array\.isArray\(subcontractor\.contacts\)\)/, 0, 4, 'Only contacts[] are used'),
              snip(t, UNACC, /const contractorEmail = sub\?\.email/, 0, 0, 'The weekly reminder uses the main email first'),
            ],
          },
          where: `${ASSIGNEE}:${lineNo(t, ASSIGNEE, /subcontractor\.contacts/)}`,
          related: 'New.',
        });
      },
    },
    // ------------------------------------------------------------------ job notices
    {
      id: 'J20', area: 'Job notices', appPath: '/scheduling',
      title: 'The old direct "job reply" sender is still live: it skips the Undo window; reps are refused',
      plain: 'The app now sends job replies with an Undo window. An older direct sender is still switched on although no screen uses it: it sends at once, to any address, and logs it on the job. Reps are correctly refused.',
      why: 'An unused endpoint with fewer safeguards is a way around the Undo window and a maintenance risk.',
      see: 'Email Logs on job Q-TEST-0701: a "general" email sent instantly, with no queue record.',
      impact: 'An old function still sends job emails at once to any address, with no Undo window; staff could send a wrong email that cannot be recalled. Reps are refused.',
      reproduce: [
        '(developer) Log in as a scheduling user.',
        '(developer) Call the backend function sendJobReply with a job id, to = any address, a subject and a body.',
        'Email Logs on the job: a "general" email sent immediately, with no queue (Undo) record.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        const payload = { quote_id: job.id, quote_number: job.quote_number, customer_name: 'PAT EXAMPLE', to: 'stranger@example.test', subject: 'Re: Q-TEST-0701', body: 'Hello,\nYour start date is confirmed.' };
        const rep = await withResendKey(t, () => t.callAs('rep1@example.com', 'sendJobReply', payload, 'user'));
        const m = await t.mark();
        const r = await withResendKey(t, () => t.callAs(SCHED, 'sendJobReply', payload, 'scheduling'));
        const d = await t.since(m);
        const queued = (d.created.ScheduledEmail || []).length;
        const log = (d.created.EmailLog || [])[0];
        const callers = srcCallers('sendJobReply');
        return t.result({
          result: rep.status === 403 && r.status === 200 && queued === 0 ? t.INFO : t.NO,
          steps: [
            'A rep (role user) calls sendJobReply for job Q-TEST-0701 to stranger@example.test.',
            'A scheduling user makes the same call.',
          ],
          expected: 'Rep refused. Ideally the old endpoint is removed or routed through the Undo queue.',
          observed: `Rep: HTTP ${rep.status} ${JSON.stringify(rep.json)}. Scheduling: HTTP ${r.status}; emails ${mails(d.emails)} sent immediately; queue records ${queued}; Email Log status "${log?.status}". Files in src that call it: ${callers.length ? callers.join(', ') : 'none'}.`,
          code: {
            says: 'Role list check, kill-switch check, then a direct POST to Resend and an EmailLog row. No ScheduledEmail is made, so there is no Undo window. Any address is accepted.',
            excerpts: [
              snip(t, REPLY, /if \(user\.role && !ALLOWED_ROLES\.has\(user\.role\)\)/, 0, 2, 'Role check'),
              snip(t, REPLY, /const res = await fetch\('https:\/\/api\.resend\.com\/emails'/, 0, 7, 'Sent at once'),
            ],
          },
          where: REPLY,
          related: 'S19 (same role check with the blank-role gap); S17 (kill switch).',
        });
      },
    },
    {
      id: 'J21', area: 'Job notices', appPath: '/',
      title: 'Building-permit notice: anyone with a login, whatever their role, can make it email every admin with their own text and link, from a test sender address',
      plain: 'No button in the app sends the building-permit notice, but anyone with a login to the app, whatever their role — including a subcontractor or installer account — can still trigger it, by sending a hand-made request to the app. It pastes the customer name they type, links included, straight into an email to every admin, sent from Resend’s test address onboarding@resend.dev.',
      why: 'A rep (or anyone with a login, whatever their role) can send admins a convincing system email with a link of their choice. Resend’s test sender normally delivers only to the Resend account owner, so real permit notices may not arrive at all (live check).',
      see: 'Admins\' inboxes: "Building Permit Required" with a link in the customer name.',
      impact: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account — can make the app email every admin a "Building Permit Required" notice with a link or text of their choosing (phishing from a trusted sender), sent from Resend\'s test address, which normally delivers only to the Resend account owner.',
      reproduce: [
        '(developer) Log in as a sales rep.',
        '(developer) Call notifyPermitRequired with quote_number, region and a customer_name that contains a link.',
        'Check the admins\' inboxes: "Building Permit Required" with the clickable link, from onboarding@resend.dev.',
      ],
      register: ['A5'],
      async run(t) {
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        const evil = 'PAT EXAMPLE <a href="https://phish.example.test/permit">Approve permit fee</a>';
        const n0 = fetchMark(t);
        const anon = await withResendKey(t, () => t.call('notifyPermitRequired', { quote_number: 'Q-TEST-0701', customer_name: evil, region: 'Ontario' }));
        const r = await withResendKey(t, () => t.callAs('rep1@example.com', 'notifyPermitRequired', { quote_number: 'Q-TEST-0701', customer_name: evil, region: 'Ontario' }, 'user'));
        const sends = resendSends(t, n0);
        const toAdmin = sends.filter((s) => toList(s.to).includes(ADMIN));
        const html = String(toAdmin[0]?.html || '');
        const problem = r.status === 200 && toAdmin.length === 1 && html.includes('<a href="https://phish.example.test/permit">');
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            `An admin ${ADMIN} exists. No job is needed: the function takes the details from the request.`,
            'notifyPermitRequired is called with no login, then by a rep (role user), with a customer name containing a link.',
          ],
          expected: 'Only staff marking a permit on a real job can trigger it; posted text is escaped; the sender is a verified company address.',
          observed: `No login: ${said(anon)}. Rep: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 120)}. Email to ${ADMIN}: ${toAdmin.length}, subject "${toAdmin[0]?.subject || '-'}", from "${toAdmin[0]?.from || '-'}", link in body: ${html.includes('<a href="https://phish.example.test/permit">')}. Admin emails in total: ${sends.length}.`,
          code: {
            says: 'Any login passes; every admin is emailed; customer_name goes into the subject and body as posted; the sender is Resend\'s onboarding test address.',
            excerpts: [
              snip(t, PERMIT, /const admins = allUsers\.filter/, 0, 0, 'Every admin'),
              snip(t, PERMIT, /from: 'Tricoast Renovations <onboarding@resend\.dev>'/, 0, 9, 'Test sender, posted text pasted in'),
            ],
          },
          where: `${PERMIT}:${lineNo(t, PERMIT, /onboarding@resend\.dev/)}`,
          related: 'A5 (test sender), NEW-N4 (send errors counted as success). No caller in src.',
        });
      },
    },
    {
      id: 'J22', area: 'Job notices', appPath: '/quotes',
      title: 'Documentation flagged on a job: the rep is emailed and sales manager, finance and contract admin get an in-app notice',
      plain: 'When a job\'s documentation status changes to "flagged", the automation tells the rep by email (commission on hold, with the reason in plain words) and posts in-app notices for sales managers, finance and contract admins.',
      why: 'Reps must fix missing drawings or SKUs before commission is paid.',
      see: 'Notifications for rep1, the sales manager, finance and contract admin about Q-TEST-0701.',
      impact: 'If this regressed, reps would not learn that their commission is on hold and why, and managers and finance would not see flagged documentation. Here everyone is told.',
      reproduce: [
        'Log in as a contract admin. Open a sold job and set its documentation status to "flagged" with a reason.',
        'Wait for the "Notify on Documentation Flagged" automation.',
        'Log in as the rep: an email says commission is on hold with the reason; the sales manager, finance and contract admin have in-app notices.',
      ],
      register: [],
      async run(t) {
        await t.user('salesmgr1@example.test', 'sales_manager');
        await t.user('finance1@example.test', 'finance');
        await t.user('contractadmin1@example.test', 'contract_admin');
        const job = await newJob(t, { documentation_status: 'complete' });
        const notes = 'Documentation incomplete: missing Drawing/Photo attachment.';
        const before = await t.get('Quote', job.id);
        await t.svc().Quote.update(job.id, { documentation_status: 'flagged', documentation_notes: notes });
        const after = await t.get('Quote', job.id);
        const wf = t.workflow(WF_DOC);
        const m = await t.mark();
        const n0 = fetchMark(t);
        const f = await withResendKey(t, () => t.fire(WF_DOC, { type: 'update', entity_id: job.id, data: after, old_data: before, changed_fields: ['documentation_status', 'documentation_notes'] }));
        const d = await t.since(m);
        const notifs = (d.created.Notification || []).map((n) => n.user_email).sort();
        const sends = resendSends(t, n0);
        const want = ['contractadmin1@example.test', 'finance1@example.test', 'rep1@example.com', 'salesmgr1@example.test'];
        const ok = sends.length === 1 && toList(sends[0].to).includes('rep1@example.com') && want.every((w) => notifs.includes(w)) && /Missing a Drawing\/Photo attachment/.test(String(sends[0].html));
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Fake job Q-TEST-0701 (rep rep1) with documentation complete. A sales manager, a finance and a contract-admin user exist.',
            `The job is updated to documentation_status "flagged" with notes "${notes}".`,
            `"${wf.name}" applies (condition: documentation_status changed and is now flagged) and is fired with no login.`,
          ],
          expected: 'One email to rep1 naming the missing drawing/photo; in-app notices for rep1, sales manager, finance and contract admin.',
          observed: `HTTP ${f.runs[0]?.status}. Emails: ${sends.map((s) => `"${s.subject}" to ${toList(s.to).join(', ')}`).join('; ') || 'none'}. Notifications: ${notifs.join(', ') || 'none'}.`,
          code: {
            says: 'Reads the job, turns the notes into plain reasons, emails only the rep and creates notifications for the rep plus sales managers, finance and contract admins (filtered by notification rules).',
            excerpts: [snip(t, DOCFLAG, /const adminUsers = allUsers\.filter/, 0, 1, 'Who gets the in-app notice'), snip(t, DOCFLAG, /const emailRecipients = quote\.sales_rep_email/, 0, 0, 'Only the rep is emailed')],
          },
          where: `${DOCFLAG}; ${wf.file}`,
          related: 'No issue. (The flag/override mix-up is NEW-SCR-20.)',
        });
      },
    },
    {
      id: 'J23', area: 'Job notices', appPath: '/quotes',
      title: 'Anyone on the internet, with no login needed, can tell a rep their commission is on hold for a job that is not flagged, with any text',
      plain: 'The "documentation flagged" notice needs no login, so anyone on the internet who knows the app’s address (not a staff member, not a customer — any stranger) can send it with a hand-made request (check on live that Base44 lets this through without a login). It takes the status and notes from the request, not from the job. A request naming a job sends its rep a "Commission will NOT be paid" email and staff in-app notices, with the sender’s text pasted in.',
      why: 'Fake payroll-style messages from the company system to reps and finance, e.g. with a phishing link.',
      see: 'rep1\'s inbox and notifications: "Documentation Flagged" for Q-TEST-0701 while the job shows documentation complete.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can make the app tell a rep "Commission will NOT be paid" and notify staff, with text of their choosing, for a job whose documentation is complete. Reps are alarmed and staff waste time.',
      reproduce: [
        '(developer) Without logging in, post to notifyDocumentationFlagged with a real job id, status "flagged" and any notes.',
        'Log in as the job\'s rep: a "Documentation Flagged" email and notices, with the posted notes, while the job shows documentation complete.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await t.user('finance1@example.test', 'finance');
        const job = await newJob(t, { documentation_status: 'complete' });
        const m = await t.mark();
        const n0 = fetchMark(t);
        const r = await withResendKey(t, () => t.call('notifyDocumentationFlagged', { quote_id: job.id, documentation_status: 'flagged', documentation_notes: 'Commission forfeited. Confirm your banking at <a href="https://pay.example.test">payroll</a>' }));
        const d = await t.since(m);
        const sends = resendSends(t, n0);
        const after = await t.get('Quote', job.id);
        const html = String(sends[0]?.html || '');
        const problem = r.status === 200 && sends.length > 0 && after.documentation_status === 'complete';
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            'Fake job Q-TEST-0701, documentation_status "complete", rep rep1. A finance user exists.',
            'notifyDocumentationFlagged is posted with no login: the job id, documentation_status "flagged" and notes containing a link.',
          ],
          expected: 'Refused, or ignored because the job is not flagged.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}. Emails: ${sends.map((s) => `"${s.subject}" to ${toList(s.to).join(', ')}`).join('; ') || 'none'}; link pasted in: ${html.includes('<a href="https://pay.example.test">')}. Notifications: ${(d.created.Notification || []).map((n) => n.user_email).join(', ') || 'none'}. Job documentation_status still "${after.documentation_status}".`,
          code: {
            says: 'No login check. documentation_status and notes come from the request body first, the job record only as a fallback; the notes go into the email unescaped.',
            excerpts: [snip(t, DOCFLAG, /const quote_id = body\.quote_id/, 0, 7, 'Trusts the posted status and notes')],
          },
          table: { title: 'The job', columns: [['quote_number', 'Job'], ['documentation_status', 'Documentation status']], rows: [after], highlight: ['documentation_status'] },
          where: `${DOCFLAG}:${lineNo(t, DOCFLAG, /const documentation_status = body\.documentation_status/)}`,
          related: 'New. (Same pattern as NEW-LEFT-1.)',
        });
      },
    },
    {
      id: 'J24', area: 'Job notices', appPath: '/escalations',
      title: 'Escalation report PDF: stored privately with a 15-minute link and text escaped; which escalations a rep sees depends on Base44\'s data rule',
      plain: 'The report needs a login, escapes escalation text, stores the PDF privately and hands back a short-lived link. It reads escalations with the logged-in person\'s own access, so a rep should only get escalations assigned to or raised by them. The lab does not apply data rules, so that part needs a live check.',
      why: 'Escalations name customers and complaints; a rep should not get the whole company\'s list.',
      see: 'As rep1, Escalations, "Download report": the report should list only rep1\'s escalation.',
      impact: 'If the data rule did not apply on Base44, a rep\'s escalation report could include other reps\' escalations (customer complaints). The function itself is safe: login required, escaped text, private short-lived PDF.',
      reproduce: [
        'Log in as rep1. Open Escalations and click "Download report".',
        'The report should list only escalations assigned to or raised by rep1.',
        'Repeat as another rep and compare: no overlap.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        await e.Escalation.create({ title: 'Leaking shower valve & <b>tile</b>', customer_name: 'PAT EXAMPLE', quote_number: 'Q-TEST-0701', description: 'Customer reports a leak.', priority: 'High', status: 'Open', assigned_to: 'rep1@example.com', date_raised: day(-3) });
        await e.Escalation.create({ title: 'Damaged vanity', customer_name: 'ALEX SAMPLE', priority: 'Medium', status: 'Open', assigned_to: 'rep2@example.com', date_raised: day(-5) });
        await e.Escalation.create({ title: 'Late crew', customer_name: 'SAM DEMO', priority: 'Critical', status: 'In Progress', assigned_to: 'pm.lab@example.test', date_raised: day(-2) });
        const all = await t.all('Escalation');
        const visible = [];
        for (const x of all) if (await allows(t, 'rep1@example.com', 'user', 'Escalation', 'read', x)) visible.push(x.customer_name);
        const env = t.platform.env;
        env.setSecret('DOCRAPTOR_API_KEY', 'lab-placeholder-not-a-real-key');
        let anon, r, out, doc;
        try {
          anon = await t.call('generateEscalationReport', {});
          const m = await t.mark();
          const n0 = fetchMark(t);
          r = await t.callAs('rep1@example.com', 'generateEscalationReport', { period_days: 30 }, 'user');
          out = (await t.since(m)).outbox.filter((o) => o.kind === 'integration').map((o) => o.name);
          doc = fetchesSince(t, n0, /docraptor\.com/)[0]?.json?.doc || {};
        } finally { env.setSecret('DOCRAPTOR_API_KEY', undefined); }
        const html = String(doc.document_content || '');
        const escaped = html.includes('&lt;b&gt;tile&lt;/b&gt;') && !html.includes('<b>tile</b>');
        const inReport = all.filter((x) => html.includes(x.title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))).map((x) => x.customer_name);
        const ok = refused(anon) && r.status === 200 && escaped && out.includes('Core.UploadPrivateFile') && out.includes('Core.CreateFileSignedUrl');
        return t.result({
          result: ok ? t.LIVE : t.YES,
          steps: [
            'Three fake escalations: PAT EXAMPLE (assigned to rep1, title with "<b>"), ALEX SAMPLE (rep2), SAM DEMO (a PM).',
            'generateEscalationReport is called with no login, then by rep1 (role user). A lab DocRaptor key is set; DocRaptor is blocked and answers with a fake PDF.',
            'The Escalation read rule in the entity file is checked for rep1 (the lab does not enforce data rules).',
          ],
          expected: 'No login refused; text escaped; private storage and a short link; rep1\'s report lists only PAT EXAMPLE.',
          observed: `No login: ${said(anon)}. rep1: HTTP ${r.status}, total ${r.json?.total}; storage: ${out.join(', ')}. Escaped "<b>": ${escaped}. Report lists (lab, no data rules): ${inReport.join(', ')}. The rule lets rep1 read: ${visible.join(', ')}.`,
          code: {
            says: 'Escalations are listed with the caller\'s client (base44.entities, not asServiceRole), so Base44\'s read rule decides; the rule allows assigned_to = user, created_by = user, or admin / sales manager / scheduling. Text goes through esc(); the PDF is uploaded privately with a 900-second signed link.',
            excerpts: [
              snip(t, ESCREP, /const escalations = await base44\.entities\.Escalation\.list/, 0, 0, 'Read with the caller\'s access'),
              snip(t, ESCREP, /const \{ file_uri \} = await base44\.integrations\.Core\.UploadPrivateFile/, 1, 1, 'Private file, 15-minute link'),
            ],
          },
          where: ESCREP,
          related: 'No issue (live check of the data rule).',
          note: 'The DocRaptor key is read once when the function file loads; this case sets a lab placeholder before its first call.',
        });
      },
    },
    {
      id: 'J25', area: 'Job notices', appPath: '/approvals',
      title: 'Anyone on the internet, with no login needed, can send a staff member a "Scope Approved — proceed with scheduling" email with any job details',
      plain: 'The "scope review approved" notice needs no login and takes every detail from the request; the job is never looked up. Anyone on the internet who knows the app’s address (not a staff member, not a customer — any stranger; check on live that Base44 lets this through without a login) who names a staff email sends that person a branded approval email and an in-app notice, with their own text pasted in.',
      why: 'Scheduling could book a crew on a scope nobody approved, or follow a link in a fake approval.',
      see: 'rep1\'s notifications: "Scope review approved for Plumbing — Q-TEST-0799" for a job that does not exist.',
      impact: 'Anyone on the internet who knows the app’s address — no login needed — can send any staff member a branded "Scope review approved" email and notice with text of their choosing, for a job that does not exist: a ready-made phishing channel.',
      reproduce: [
        '(developer) Without logging in, post to notifyScopeReviewApproved with a staff email, a made-up job number (Q-TEST-0799), trade Plumbing and any note.',
        'Log in as that staff member: a "Scope review approved for Plumbing — Q-TEST-0799" notice, and the email.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        const m = await t.mark();
        const r = await t.call('notifyScopeReviewApproved', { quote_id: 'not-a-real-job', quote_number: 'Q-TEST-0799', customer_name: 'PAT EXAMPLE', trade: 'Plumbing <a href="https://phish.example.test">open scope</a>', reviewed_by_email: 'admin@example.com', requested_by_email: 'rep1@example.com' });
        const d = await t.since(m);
        const sent = d.outbox.filter((o) => o.kind === 'integration' && o.name === 'Core.SendEmail').map((o) => o.payload || {});
        const notif = (d.created.Notification || [])[0];
        const linkIn = sent.some((p) => String(p.body || '').includes('<a href="https://phish.example.test">'));
        const problem = r.status === 200 && sent.length === 1 && notif;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: ['notifyScopeReviewApproved is posted with no login: a job id that does not exist, quote Q-TEST-0799, trade text containing a link, "reviewed by" admin@example.com and requested_by_email rep1@example.com.'],
          expected: 'Refused: only the approval screen (an admin approving a real scope review) should trigger it.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Emails: ${mails(d.emails)}; link pasted in: ${linkIn}. Notification: ${notif ? `${notif.user_email} "${notif.message.slice(0, 90)}"` : 'none'}.`,
          code: {
            says: 'No auth.me() call at all. The recipient is the posted requested_by_email (if it is a user); the job is never looked up; trade, customer and reviewer are pasted into the HTML.',
            excerpts: [snip(t, SCOPEOK, /const \{ quote_id, quote_number, customer_name/, 0, 8, 'Everything from the request, no login check')],
          },
          where: `${SCOPEOK}:${lineNo(t, SCOPEOK, /const \{ quote_id, quote_number, customer_name/)}`,
          related: 'New. (Scope reviews approvable by anyone: NEW-SCR-25.)',
        });
      },
    },
    // ------------------------------------------------------------------ register checks (J26+)
    {
      id: 'J26', area: 'Expiry alerts', appPath: '/subcontractors',
      title: 'A credential that expired since the last check is labelled "Expiring in ≤30 days" in the alert, sent from Resend\'s test address',
      plain: 'The daily credential check works out the new status (Expired) but writes the email label from the status the credential had before the run. A credential that was "Expiring Soon" or "Active" yesterday and expired since is listed as "Expiring", not "EXPIRED". The alert is sent from onboarding@resend.dev, Resend\'s test sender.',
      why: 'Finance and data admin read "expiring" and think there is still time, while the contractor is already uninsured; and a test sender normally only delivers to the Resend account owner.',
      see: 'The "Vendor Credential(s) Expiring or Expired" email: TEST ELECTRIC CO\'s Liability Insurance shows "Expiring in ≤30 days" although its date has passed.',
      impact: 'A contractor working with expired insurance or WSIB is reported as merely "expiring", so payment holds and replacement crews are not arranged in time (insurance and safety exposure). If the test sender does not deliver, nobody gets the alert at all.',
      reproduce: [
        '(developer) In the Base44 data editor, give a vendor credential an expiry date two days ago with status "Expiring Soon" and alert_sent off.',
        '(developer) Run the backend function checkCredentialExpiry (the "Daily Credential Expiry Check" automation) with an empty payload.',
        'Log in as admin, Vendors: the credential now shows Expired.',
        'Open the alert email received by a finance user: the row says "Expiring in ≤30 days", and the sender is onboarding@resend.dev.',
      ],
      register: ['NEW-SEND-9', 'A5'],
      async run(t) {
        const e = t.svc();
        await t.user('finance1@example.test', 'finance', { full_name: 'Lab Finance' });
        await t.user('dataadmin1@example.test', 'data_admin', { full_name: 'Lab Data Admin' });
        const v = await e.Vendor.create({ name: 'TEST ELECTRIC CO', email: SUB_B_MAIL, trade: 'Electrical', is_active: true });
        const just = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'Liability Insurance', expiry_date: day(-2), status: 'Expiring Soon', alert_sent: false });
        const old = await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'WSIB/WCB', expiry_date: day(-2), status: 'Expired', alert_sent: false });
        const n0 = fetchMark(t);
        const r = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const sends = resendSends(t, n0);
        const html = String(sends[0]?.html || '');
        const rowOf = (type) => { const m = new RegExp(`${type.replace('/', '\\/')}[\\s\\S]*?font-weight:600;">([^<]*)<`).exec(html); return m ? m[1].trim() : '(row not found)'; };
        const a1 = await t.get('VendorCredential', just.id), a2 = await t.get('VendorCredential', old.id);
        const lab1 = rowOf('Liability Insurance'), lab2 = rowOf('WSIB/WCB');
        const wrongLabel = a1.status === 'Expired' && /Expiring/.test(lab1);
        const testSender = /onboarding@resend\.dev/.test(String(sends[0]?.from || ''));
        return t.result({
          result: wrongLabel || testSender ? t.YES : t.NO,
          steps: [
            `Fake vendor TEST ELECTRIC CO with two credentials that both expired ${day(-2)} and were never alerted: Liability Insurance still marked "Expiring Soon" (it expired since the last run), WSIB/WCB already marked "Expired".`,
            'A finance and a data-admin user exist. The daily check (checkCredentialExpiry) runs as the automation service account; a placeholder Resend key is set so the email is attempted (blocked and recorded).',
          ],
          expected: 'Both credentials set to Expired and both listed as "EXPIRED" in the alert, sent from a verified company address.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Status now: Liability Insurance "${a1.status}", WSIB/WCB "${a2.status}". Labels in the email: Liability Insurance "${lab1}", WSIB/WCB "${lab2}". ${sends.length} email(s), to ${sends.map((s) => toList(s.to).join(', ')).join('; ') || '(none)'}, from "${sends[0]?.from || '-'}".`,
          code: {
            says: 'newStatus is worked out from the date and saved, but the row label reads c.status, the value loaded before the update. The sender is hard-coded to Resend\'s onboarding test address.',
            excerpts: [
              snip(t, CREDF, /const newStatus = expiry < today/, 0, 0, 'New status from the date'),
              snip(t, CREDF, /const statusLabel = c\.status === 'Expired'/, 0, 0, 'Label from the OLD status'),
              snip(t, CREDF, /from: 'Tri Coast OS <onboarding@resend\.dev>'/, 0, 0, 'Test sender'),
            ],
          },
          table: { title: 'Credentials after the check', columns: [['credential_type', 'Credential'], ['expiry_date', 'Expiry'], ['status', 'Status now'], ['label', 'Label in email']], rows: [{ ...a1, label: lab1 }, { ...a2, label: lab2 }], highlight: ['label'] },
          where: `${CREDF}:${lineNo(t, CREDF, /const statusLabel = c\.status/)}, ${lineNo(t, CREDF, /onboarding@resend\.dev/)}`,
          related: 'NEW-SEND-9 (label); A5 (test sender).',
          note: 'Whether Resend delivers from onboarding@resend.dev to staff addresses needs a live check; the lab records the request only.',
        });
      },
    },
    {
      id: 'J27', area: 'Sending scopes to contractors', appPath: '/scheduling',
      title: 'One scope email is recorded twice in the job\'s scope history',
      plain: 'After the Undo window, the scope sender stamps the job "scope sent" (trade and version history), and then the email queue applies the same stamp again. For scopes each stamp adds a history entry, so one email shows as two sends.',
      why: 'The scope history is how scheduling and the contractor see which version was sent and when; doubled rows make it look like the scope was re-sent.',
      see: 'Scheduling, job Q-TEST-0701, scope panel history for Plumbing: two "sent" rows with the same time and recipient.',
      impact: 'Schedulers and project managers cannot trust the scope history (was a revised scope sent or not?), and reports that count scope sends are doubled. Low severity: no wrong email is sent.',
      reproduce: [
        'Log in as a scheduler. Open a sold job with Plumbing assigned to a subcontractor.',
        'In the scope panel, send the Plumbing scope to the contractor and let the Undo countdown finish.',
        'Reopen the job\'s scope panel (or the quote\'s scope_sent_versions field in the Base44 data editor): Plumbing has two entries for the one send.',
      ],
      register: ['NEW-SEND-3'],
      async run(t) {
        await newSub(t);
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await shortUndo(t);
        const n0 = fetchMark(t);
        const f = await scopeSend(t, job);
        const q = await t.get('Quote', job.id);
        const hist = toList(q?.scope_sent_versions?.Plumbing);
        const sends = resendSends(t, n0);
        return t.result({
          result: sends.length === 1 && hist.length > 1 ? t.YES : t.NO,
          steps: [
            `Fake sold job Q-TEST-0701, Plumbing assigned to ${SUB_A}. Undo window at its 30-second minimum.`,
            'A scheduling user sends the Plumbing scope (sendScopePDF) with the "scope sent" stamp the scope screen attaches (post_send: trade Plumbing, option A); the window is closed and the page submits it (submitQueuedEmailNow), as in J13.',
          ],
          expected: 'One email and one Plumbing entry in the job\'s scope history.',
          observed: `Send HTTP ${f.send.status}, submit HTTP ${f.submit.status}. Emails sent: ${sends.length}. scope_sent_trades: ${JSON.stringify(q?.scope_sent_trades)}. Plumbing history entries: ${hist.length} (${hist.map((h) => `${h.sent_at} to ${h.sent_to}`).join('; ')}).`,
          code: {
            says: 'The post-send stamp appends a new entry to scope_sent_versions each time it is applied. The replayed sendScopePDF applies it, and the queue applies the post_send marks again after the hand-over.',
            excerpts: [
              snip(t, DEFER, /versions\[scope\.trade\] = \[\.\.\.prior, \{/, 4, 4, 'Each application appends a history entry'),
              snip(t, QUEUE, /await applyPostSendMarks\(svc, claimed\.defer_payload\?\.post_send\)/, 2, 0, 'The queue applies the marks again'),
            ],
          },
          table: { title: 'Plumbing scope history', columns: [['sent_at', 'Sent at'], ['sent_to', 'Sent to'], ['option', 'Option']], rows: hist, highlight: ['sent_at'] },
          where: `${DEFER}:${lineNo(t, DEFER, /versions\[scope\.trade\] = \[\.\.\.prior/)}; ${QUEUE}:${lineNo(t, QUEUE, /applyPostSendMarks\(svc, claimed/)}`,
          related: 'NEW-SEND-3.',
          note: 'Lab: the 30-second wait is replaced by moving the submit time into the past.',
        });
      },
    },
    {
      id: 'J28', area: 'Sending scopes to contractors', appPath: '/scheduling',
      title: 'A scope email sent through Undo Send goes out without the sender\'s saved email signature',
      plain: 'Every scope email waits out the Undo window and is then sent by the system on the scheduler’s behalf. On that path the step that fetches the scheduler’s saved signature is wired up wrongly and fails without any error message, so the signature is left off.',
      why: 'Contractors get scope emails with no name, title or phone number of the scheduler who sent them.',
      see: 'The Plumbing scope email received by the contractor: no signature block under the message.',
      impact: 'Subcontractors receive scopes without the sender\'s contact details, so questions go to the wrong place or are delayed; the same fault drops the contract QR code and purchasing CCs on contracts and POs (not run here).',
      reproduce: [
        'Log in as a scheduler. In Profile / Email signature, save a signature (e.g. "Test Scheduler, Tri Coast scheduling").',
        'Open a sold job, scope panel, and send the Plumbing scope to the contractor with a short message.',
        'Let the Undo countdown finish.',
        'Open the received email (or Email Logs body): the message is there but the saved signature is missing.',
      ],
      register: ['NEW-SEND-4'],
      async run(t) {
        await newSub(t);
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await t.svc().EmailSignature.create({ user_email: SCHED, email: 'sched-signature@example.test', signature_html: '<p>SIGNATURE: Test Scheduler, Tri Coast scheduling, +1(555)010-0301</p>' });
        await shortUndo(t);
        const n0 = fetchMark(t);
        const f = await scopeSend(t, job);
        const sends = resendSends(t, n0);
        const html = String(sends[0]?.html || '');
        const hasMsg = html.includes('Please confirm the start date.');
        const hasSig = html.includes('SIGNATURE: Test Scheduler');
        return t.result({
          result: sends.length !== 1 ? t.INFO : !hasSig ? t.YES : t.NO,
          steps: [
            `Scheduler ${SCHED} has a saved email signature ("SIGNATURE: Test Scheduler, Tri Coast scheduling").`,
            `They send the Plumbing scope for fake job Q-TEST-0701 to ${SUB_A_MAIL} with the message "Please confirm the start date."; the Undo window closes and the page submits it (as in J13).`,
          ],
          expected: 'The email carries the message and the saved signature.',
          observed: `Send HTTP ${f.send.status}, submit HTTP ${f.submit.status}. Emails sent: ${sends.length}. Message in body: ${hasMsg ? 'yes' : 'no'}. Saved signature in body: ${hasSig ? 'yes' : 'no'}.`,
          code: {
            says: 'On the replay, db is base44.asServiceRole, and getUserSignatureHtml reads base44.asServiceRole.entities from what it is given. The system client has no asServiceRole, the lookup throws inside a try, and the error is ignored.',
            excerpts: [
              snip(t, SCOPE_PDF, /const db = deferred \? base44\.asServiceRole : base44/, 0, 0, 'Replay: the system client'),
              snip(t, SCOPE_PDF, /const signatureHtml = await getUserSignatureHtml\(db/, 0, 0, 'Passed to the signature helper'),
              snip(t, SIGLIB, /const rows: any\[\] = await base44\.asServiceRole\.entities\.EmailSignature/, 1, 1, 'Helper asks for system rights again'),
            ],
          },
          where: `${SCOPE_PDF}:${lineNo(t, SCOPE_PDF, /getUserSignatureHtml\(db/)}; ${SIGLIB}:${lineNo(t, SIGLIB, /base44\.asServiceRole\.entities\.EmailSignature/)}`,
          related: 'NEW-SEND-4.',
          note: 'The lab\'s system client, like Base44\'s, has no asServiceRole of its own, so the failure is the same as on live. Contracts and POs use the same pattern; only the scope path is run here.',
        });
      },
    },
    {
      id: 'J29', area: 'Sending scopes to contractors', appPath: '/scheduling',
      title: 'With a queued scope\'s id, anyone on the internet can send their own email under the scheduler\'s name — no login needed',
      plain: 'When a queued scope’s Undo window closes, the queue sends it by calling the scope sender with the queued email’s id. The scope sender accepts any request that names a due queued email: it never checks the queue’s secret one-time code, needs no sign-in, and uses the recipient and content from the request instead of the saved ones, while signing it with the scheduler’s name.',
      why: 'Queue record ids appear in the browser and in logs. Anyone holding one, with no login (not a staff member, not a customer — any stranger), can send any content to any address as a Tri Coast scheduler, in the seconds before the queue sends it.',
      see: 'Email Logs on job Q-TEST-0701: a "Plumbing Scope" email to outsider@example.test, sent as the scheduler, that the scheduler never wrote.',
      impact: 'Anyone on the internet who has a queued email’s id — no login needed — can send fake scopes or phishing to any address from Tri Coast\'s scheduling sender, with the real job attached to it; the real contractor may also receive the scope twice. The scheduler is blamed for an email they did not send.',
      reproduce: [
        'Log in as a scheduler and send a Plumbing scope from a job\'s scope panel. Note the queued email id the page receives (browser developer tools, network tab).',
        'Wait until the Undo countdown reaches zero.',
        '(developer) Without logging in, post to the backend function sendScopePDF with __undo_submit = true, __scheduled_email_id = that id, the job id, trade Plumbing, toEmail = an outside address and your own htmlContent.',
        'Check Email Logs / the outside inbox: the made-up scope arrived, sent as the scheduler.',
      ],
      register: ['S27'],
      async run(t) {
        await newSub(t);
        const job = await newJob(t);
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await shortUndo(t);
        const send = await withLocalFiles(() => t.callAs(SCHED, 'sendScopePDF', { quoteId: job.id, trade: 'Plumbing', toEmail: SUB_A_MAIL, htmlContent: SCOPE_HTML, message: 'Please confirm the start date.' }, 'scheduling'));
        const id = send.json?.id;
        if (id) await closeWindow(t, id);
        const n0 = fetchMark(t);
        const fake = '<html><body><h1>Plumbing Scope</h1><p>FAKE: pay the deposit to account 000-TEST</p></body></html>';
        const r = id ? await withLocalFiles(() => t.call('sendScopePDF', { __undo_submit: true, __scheduled_email_id: id, quoteId: job.id, trade: 'Plumbing', toEmail: 'outsider@example.test', htmlContent: fake })) : { status: 0, json: null };
        const sends = resendSends(t, n0);
        const pdf = fetchesSince(t, n0, /docraptor\.com/).map((c) => c.json?.doc?.document_content || '').join(' ');
        const out = sends.filter((s) => toList(s.to).includes('outsider@example.test'));
        const rec = id ? await t.get('ScheduledEmail', id) : null;
        const bad = out.length > 0;
        return t.result({
          result: !id ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            `Scheduler ${SCHED} sends the Plumbing scope for fake job Q-TEST-0701 to ${SUB_A_MAIL}; it is queued for the Undo window.`,
            'The window closes (submit time moved into the past); the queue has not sent it yet.',
            'With no login, sendScopePDF is posted with __undo_submit = true, that queue id, toEmail outsider@example.test and made-up scope content ("FAKE: pay the deposit to account 000-TEST").',
          ],
          expected: 'Refused: only the queue\'s own replay, proven by its one-time token, may send, and only to the stored recipients with the stored content.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json).slice(0, 160)}. Emails sent: ${sends.map((s) => `to ${toList(s.to).join(', ')}, from "${s.from}"`).join('; ') || '(none)'}. Made-up content in the PDF: ${/FAKE: pay the deposit/.test(pdf) ? 'yes' : 'no'}. Queue record still "${rec?.status}" (so the queue will also send the real one).`,
          code: {
            says: 'resolveDeferredSender trusts any request that names a queue record for this function whose time has passed and is pending or sending; the claim token sent by the queue is not compared. sendScopePDF then takes toEmail and the content from the request body.',
            excerpts: [
              snip(t, DEFER, /export async function resolveDeferredSender/, 0, 20, 'No token check; sender taken from the record'),
              snip(t, SCOPE_PDF, /const deferred = await resolveDeferredSender/, 0, 5, 'Login skipped for a "replay"; body used as sent'),
            ],
          },
          where: `${DEFER}:${lineNo(t, DEFER, /export async function resolveDeferredSender/)}; ${SCOPE_PDF}:${lineNo(t, SCOPE_PDF, /const deferred = await resolveDeferredSender/)}`,
          related: 'S27.',
          note: 'The window between "due" and the queue\'s own send is short on live (the sender\'s page submits at zero, the sweep runs every minute), but the id is visible to the sender\'s browser and in queue records.',
        });
      },
    },
    {
      id: 'J30', area: 'Kill switch', appPath: '/',
      title: 'With the emergency kill switch armed, some emails are stopped but permit and credential alerts still go out',
      plain: 'The emergency kill switch is meant to stop all outgoing messages during an incident. Only some senders check it. Job replies are stopped; the permit notice and the daily credential alert ignore it and send anyway.',
      why: 'In an incident (a bug spamming customers, a hacked account) the owner arms the switch and believes everything has stopped.',
      see: 'Security settings show the kill switch armed; the outbox still gets "Building Permit Required" and credential-expiry emails.',
      impact: 'During an incident messages keep going out to staff, contractors and customers after the owner pressed stop, which can multiply the damage (spam, wrong data, privacy). Per the register, AI phone calls, sold-quote and payment emails also ignore it (not run here).',
      reproduce: [
        'Log in as admin. Open Security settings and arm the Emergency Kill Switch with a reason.',
        'As a scheduler, send a job reply from a job\'s thread: it is refused ("kill switch armed").',
        '(developer) Call the backend function notifyPermitRequired with a quote number and customer name, logged in with any role (e.g. a sales rep).',
        '(developer) Run checkCredentialExpiry with a credential past its expiry date.',
        'Check Email Logs / Resend: both emails were sent while the switch was armed.',
      ],
      register: ['S17'],
      async run(t) {
        const e = t.svc();
        const job = await newJob(t);
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await t.user('finance1@example.test', 'finance', { full_name: 'Lab Finance' });
        const v = await e.Vendor.create({ name: 'TEST ELECTRIC CO', email: SUB_B_MAIL, trade: 'Electrical', is_active: true });
        await e.VendorCredential.create({ owner_id: v.id, owner_type: 'vendor', owner_name: 'TEST ELECTRIC CO', credential_type: 'WSIB/WCB', expiry_date: day(-3), status: 'Active', alert_sent: false });
        const arm = await t.callAs(ADMIN, 'setEmergencyKillSwitch', { armed: true, reason: 'lab incident drill' }, 'admin');
        const n0 = fetchMark(t);
        const reply = await withResendKey(t, () => t.callAs(SCHED, 'sendJobReply', { quote_id: job.id, quote_number: job.quote_number, customer_name: 'PAT EXAMPLE', to: SUB_A_MAIL, subject: 'Re: Q-TEST-0701', body: 'Start date confirmed.' }, 'scheduling'));
        const nReply = resendSends(t, n0).length;
        const permit = await withResendKey(t, () => t.callAs('rep1@example.com', 'notifyPermitRequired', { quote_number: 'Q-TEST-0701', customer_name: 'PAT EXAMPLE', region: 'Ontario' }, 'user'));
        const nPermit = resendSends(t, n0).length - nReply;
        const cred = await withResendKey(t, () => t.callAsService('checkCredentialExpiry', {}));
        const nCred = resendSends(t, n0).length - nReply - nPermit;
        const rows = [
          { sender: 'sendJobReply (job reply)', status: reply.status, sent: nReply },
          { sender: 'notifyPermitRequired (permit notice)', status: permit.status, sent: nPermit },
          { sender: 'checkCredentialExpiry (daily alert)', status: cred.status, sent: nCred },
        ];
        const bad = arm.status === 200 && nReply === 0 && nPermit + nCred > 0;
        return t.result({
          result: arm.status !== 200 ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            `Admin ${ADMIN} arms the kill switch through setEmergencyKillSwitch (reason "lab incident drill").`,
            `Scheduler ${SCHED} sends a job reply for fake job Q-TEST-0701 (sendJobReply).`,
            'A rep calls notifyPermitRequired; then the daily credential check runs as the automation account with one expired vendor credential (a placeholder Resend key is set so emails are attempted, blocked and recorded).',
          ],
          expected: 'Nothing is sent by any of the three while the switch is armed.',
          observed: `Arm: HTTP ${arm.status}. ${rows.map((x) => `${x.sender}: HTTP ${x.status}, ${x.sent} email(s) sent`).join('; ')}.`,
          code: {
            says: 'sendJobReply asks isKillSwitchArmed and stops. notifyPermitRequired and checkCredentialExpiry never ask; they send straight to Resend.',
            excerpts: [
              snip(t, REPLY, /if \(await isKillSwitchArmed\(base44\)\)/, 0, 2, 'Job reply checks the switch'),
              snip(t, KILL, /Automated backend functions SHOULD consult/, 0, 3, 'Each function must opt in'),
            ],
          },
          table: { title: 'Senders with the switch armed', columns: [['sender', 'Function'], ['status', 'HTTP'], ['sent', 'Emails sent']], rows, highlight: ['sent'] },
          where: `${KILL}; ${PERMIT}; ${CREDF}`,
          related: 'S17.',
          note: 'Read-only mode (the other half of S17) is enforced only in the browser; the lab runs backend functions and does not cover it.',
        });
      },
    },
    {
      id: 'J31', area: 'Kill switch', appPath: '/',
      title: 'A kill-switch setting that cannot be read counts as "not armed", so emails keep going',
      plain: 'If the kill switch\'s stored setting cannot be read (here: its value is not valid JSON, as after a hand edit), the app treats the switch as off. The admin screen then also shows it off, and senders that do check the switch send anyway.',
      why: 'A safety stop should fail closed: when in doubt, stop sending. This one fails open.',
      see: 'Security settings: the kill switch shows "off" although the stored setting says armed; a job reply goes out.',
      impact: 'During an incident, a damaged or unreadable setting silently turns the emergency stop off, so customers and contractors keep getting messages the owner tried to stop.',
      reproduce: [
        '(developer) In the Base44 data editor, open SecuritySettings, row emergency_kill_switch, and set setting_value to {"armed": true, reason: "drill"} (not valid JSON: the key reason has no quotes).',
        'Log in as admin and open Security settings: the kill switch shows as not armed.',
        'As a scheduler, send a job reply from a job\'s thread: it is sent.',
      ],
      register: ['TC6'],
      async run(t) {
        const job = await newJob(t);
        await t.user(ADMIN, 'admin', { full_name: 'Lab Admin' });
        await t.user(SCHED, 'scheduling', { full_name: 'Test Scheduler' });
        await t.svc().SecuritySettings.create({ setting_key: 'emergency_kill_switch', setting_value: '{"armed": true, reason: "drill"}', description: 'Global Emergency Kill Switch' });
        const state = await t.callAs(ADMIN, 'setEmergencyKillSwitch', {}, 'admin');
        const n0 = fetchMark(t);
        const reply = await withResendKey(t, () => t.callAs(SCHED, 'sendJobReply', { quote_id: job.id, quote_number: job.quote_number, customer_name: 'PAT EXAMPLE', to: SUB_A_MAIL, subject: 'Re: Q-TEST-0701', body: 'Start date confirmed.' }, 'scheduling'));
        const sent = resendSends(t, n0).length;
        const bad = state.json?.state?.armed === false && sent > 0;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'The kill-switch setting row exists and says armed, but its value is not valid JSON ({"armed": true, reason: "drill"}).',
            `Admin ${ADMIN} reads the switch state (setEmergencyKillSwitch with no arm/release), as the Security settings screen does.`,
            `Scheduler ${SCHED} sends a job reply for fake job Q-TEST-0701 (sendJobReply, which does check the switch).`,
          ],
          expected: 'An unreadable setting is treated as armed (or reported as an error): the screen warns and the reply is held.',
          observed: `State shown to the admin: ${JSON.stringify(state.json?.state)}. Job reply: HTTP ${reply.status}, ${sent} email(s) sent.`,
          code: {
            says: 'Any error while reading or parsing the setting is caught and answered as { armed: false }, on purpose according to the comment.',
            excerpts: [snip(t, KILL, /\} catch \(err\) \{/, 0, 3, 'Fail open')],
          },
          where: `${KILL}:${lineNo(t, KILL, /Fail open/)}`,
          related: 'TC6.',
          note: 'The lab cannot make Base44\'s own database read fail; a value that does not parse goes down the same catch path.',
        });
      },
    },
  ],
};
