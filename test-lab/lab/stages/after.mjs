// Stage 9: Warranty & Support — everything after the job: support requests and
// replies, customer surveys (VOC), inbound customer emails, Home Depot status
// sync, and deleting customer / staff data. Returns are covered by Materials.

import crypto from 'node:crypto';

const F = (n) => `base44/functions/${n}/entry.ts`;
const SUPPORT = F('notifySupportRequest');
const REPLY = F('replySupportTicket');
const VOCREQ = F('requestVocReview');
const VOCRESP = F('processVocResponse');
const INBOUND = F('inboundEmail');
const RESEND_IN = F('resendInboundWebhook');
const DEL_LEAD = F('deleteLeadCascade');
const DEL_ME = F('deleteMyAccount');
const HD_STATUS = F('hdLeadStatus');
const HDXML = 'base44/shared/hdXmlUtils.ts';
const REPLYTO = 'base44/shared/replyToAddress.ts';
const TICKET = 'base44/entities/SupportTicket.jsonc';
const VOCPAGE = 'src/pages/VocResponse.jsx';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Emails with a real recipient (drops the Resend "fetch received email" GET the outbox also lists). */
const realEmails = (list) => (list || []).filter((e) => toList(e.to).length);
const fmtEmails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).join(', ')}${toList(e.cc).length ? ` (cc ${toList(e.cc).join(', ')})` : ''}`).join('; ') : 'none');

/** Same pattern as contract.mjs: these functions skip sending when RESEND_API_KEY is missing; live has it. */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

// inboundEmail reads its webhook secret and Resend key ONCE, when the function
// file is first loaded. Every call from this stage goes through postInbound, which
// sets lab placeholder values first, so the first load captures them (the lab
// function runner then keeps that copy for the rest of the process).
const LAB_WEBHOOK_SECRET = 'whsec_' + Buffer.from('lab-only-webhook-secret-0123456').toString('base64');
async function postInbound(t, event, { sign = true } = {}) {
  const env = t.platform.env;
  env.setSecret('RESEND_WEBHOOK_SECRET', LAB_WEBHOOK_SECRET);
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try {
    const raw = JSON.stringify(event);
    const headers = {};
    if (sign) {
      const id = `msg_lab_${crypto.randomBytes(4).toString('hex')}`;
      const ts = String(Math.floor(Date.now() / 1000));
      const key = Buffer.from(LAB_WEBHOOK_SECRET.slice(6), 'base64');
      const sig = crypto.createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64');
      Object.assign(headers, { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` });
    }
    return await rawCall(t, 'inboundEmail', { body: raw, headers });
  } finally {
    env.setSecret('RESEND_WEBHOOK_SECRET', undefined);
    env.setSecret('RESEND_API_KEY', undefined);
  }
}

/** Call a function with custom headers / Authorization (t.call cannot pass headers). */
async function rawCall(t, name, { body, headers = {}, authorization = null, contentType = 'application/json' }) {
  const res = await t.platform.runner.call(name, { body, headers, authorization, contentType });
  const text = await res.text();
  await t.platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 600) }; }
  return { status: res.status, json };
}

/** A fake finished job for PAT EXAMPLE (store 7001, rep1, PM pm.lab). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'TC-20261001-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    project_manager_email: 'pm.lab@example.test', project_manager_name: 'Lab PM',
    renovation_type: 'Bathroom', status: 'Sold', sold_date: day(-60), subtotal: 20000, tax_amount: 2600, total: 22600, voc_review_status: 'none', ...extra,
  });
}

export default {
  key: 'after', order: 9, name: 'Warranty & Support',
  blurb: 'After the job: support requests and replies, the customer satisfaction survey (VOC), customer replies arriving by email, Home Depot status updates, and deleting customer or staff data.',
  appPath: '/support-tickets',
  cases: [
    // ------------------------------------------------------------------ W01
    {
      id: 'W01', area: 'Support requests', title: 'Anyone on the internet who knows the app’s address — no login needed — can file a support ticket under a staff member’s name and email',
      plain: 'The "send a support request" function has no login check (check on live that Base44 lets this through without a login). Whoever sends the request types any name and email, and the ticket is saved and emailed to tech support as if that person sent it.',
      why: 'Tech support may act on (or reply to) a request the named staff member never sent; the inbox can be flooded, and the email carries the sender’s raw HTML (links that look like app buttons).',
      see: 'Support Tickets page: a ticket from "Test Rep One" (rep1@example.com) that rep1 never sent; rep1 also sees it in their own list.',
      impact: 'Anyone on the internet, no login needed, can file tickets in a staff member’s name and flood tech support. The email carries the sender’s HTML, so a phishing link arrives looking like a colleague’s request.',
      reproduce: [
        '(developer) Without logging in, call notifySupportRequest with user_name "Test Rep One", user_email rep1@example.com, category hr, and a message containing an <a href> link.',
        'Log in as admin, open Support Tickets: a ticket from Test Rep One that rep1 never sent.',
        'Open the tech support email: the link is a live HTML link.',
        'Log in as rep1: the ticket shows in rep1’s own support history.',
      ],
      register: ['S20'],
      severity: 'High',
      appPath: '/support-tickets',
      async run(t) {
        const m = await t.mark();
        const msg = 'Please reset my password here: <a href="https://phish.example.test/login">Open Tri Coast OS</a>';
        const r = await t.call('notifySupportRequest', { message: msg, user_name: 'Test Rep One', user_email: 'rep1@example.com', type: 'direct', category: 'hr' });
        const d = await t.since(m);
        const tickets = (d.created.SupportTicket || []);
        const tk = tickets[0];
        const sent = realEmails(d.emails);
        const body = (t.platform.env.emails().filter((e) => /Support Ticket from/.test(e.subject || '')).pop() || {}).body || '';
        const rawLink = body.includes('<a href="https://phish.example.test/login">');
        const forged = r.status === 200 && tk && tk.reporter_email === 'rep1@example.com';
        return t.result({
          result: forged ? t.YES : t.NO,
          steps: [
            'With no sign-in, notifySupportRequest is called with name "Test Rep One", email rep1@example.com, category HR, and a message containing a link to phish.example.test.',
            'The saved ticket, the email to tech support and rep1\'s own ticket list are checked.',
          ],
          expected: 'The function refuses a request without a login, takes the reporter from the signed-in account, and escapes HTML in the message.',
          observed: `HTTP ${r.status}. Ticket saved: ${tk ? `yes, reporter "${tk.reporter_name}" <${tk.reporter_email}>, status ${tk.status}` : 'no'}. Emails: ${fmtEmails(sent)}. The link is inside the email as a live HTML link: ${rawLink ? 'yes' : 'no'}. Because the ticket read rule matches on reporter email, this ticket counts as rep1's own and shows in rep1's support history.`,
          code: {
            says: 'The function never asks who is calling (no sign-in check). Name and email come straight from the request body, the ticket is saved with the service role, and the message is pasted into the email HTML unchanged.',
            excerpts: [
              snip(t, SUPPORT, /const \{ message, user_name, user_email/, 3, 17, 'No sign-in check; reporter taken from the request'),
              snip(t, SUPPORT, /message\.replace\(\/\\n\/g/, 3, 3, 'Message pasted into the email as HTML'),
            ],
          },
          table: { title: 'Ticket saved', columns: [['reporter_name', 'Reporter'], ['reporter_email', 'Reporter email'], ['category', 'Category'], ['status', 'Status']], rows: tickets.map((x) => t.pick(x, ['reporter_name', 'reporter_email', 'category', 'status'])), highlight: ['reporter_email'] },
          where: `${SUPPORT}:${lineNo(t, SUPPORT, /const \{ message, user_name, user_email/)}-${lineNo(t, SUPPORT, /SupportTicket\.create/)},${lineNo(t, SUPPORT, /message\.replace/)}`,
          related: 'S20 (no HTML escaping). The missing sign-in check itself: New.',
        });
      },
    },

    // ------------------------------------------------------------------ W02
    {
      id: 'W02', area: 'Support requests', title: 'Ticket privacy depends on Base44\'s access rule; the rule is right, but reporters can also read the "internal" admin notes',
      plain: 'Who may read a ticket is set by an access rule on the ticket table: the reporter and admins. The rule is written correctly. Base44 applies it to whole records, so the reporter also gets the admin_notes field, which is labelled "internal notes".',
      why: 'Support tickets can hold HR, payroll or customer details. If admins write private remarks in the notes, the reporter can read them.',
      see: 'Live check: sign in as a rep and open the support history; only your own tickets should be listed. Open one with admin notes: the notes are readable.',
      impact: 'If admins write private remarks (HR, payroll, customer details) in a ticket’s admin notes, the staff member who filed it can read them.',
      reproduce: [
        'Log in as rep1 and send a support request.',
        'Log in as admin, open it in Support Tickets and add admin notes such as "internal: check payroll".',
        'Log in as rep1 and open the ticket in the support history ((developer) read the SupportTicket record through the data client).',
        'admin_notes is returned to rep1. On live also check rep2 cannot list rep1’s ticket.',
      ],
      register: [],
      severity: 'Low',
      appPath: '/support',
      async run(t) {
        const e = t.svc();
        const a = await e.SupportTicket.create({ reporter_name: 'Test Rep One', reporter_email: 'rep1@example.com', type: 'direct', category: 'hr', message: 'Question about my commission statement', status: 'open' });
        await e.SupportTicket.create({ reporter_name: 'Test Rep Two', reporter_email: 'rep2@example.com', type: 'bug', category: 'bug', message: 'Calendar does not load', status: 'open' });
        await t.user('admin.lab@example.test', 'admin');
        await t.callAs('admin.lab@example.test', 'replySupportTicket', { ticket_id: a.id, reply_message: 'Answered.', reporter_email: 'rep1@example.com', reporter_name: 'Test Rep One' }, 'admin');
        await e.SupportTicket.update(a.id, { admin_notes: `${(await t.get('SupportTicket', a.id)).admin_notes}\n\nInternal: check payroll file before answering` });
        const rep2 = await t.userId('rep2@example.com');
        let list2 = []; try { list2 = await t.platform.env.clientFor({ id: rep2 }).entities.SupportTicket.list(); } catch { list2 = []; }
        const rec = await t.get('SupportTicket', a.id);
        return t.result({
          result: t.LIVE,
          steps: [
            'Two tickets: rep1\'s HR question and rep2\'s bug report.',
            'An admin replies to rep1 (replySupportTicket writes the reply into admin_notes), then adds an internal remark to the same field.',
            'The ticket read rule is checked in the entity file. As a lab check, rep2 lists tickets through the app\'s normal data access.',
          ],
          expected: 'rep2 sees only rep2\'s ticket; internal remarks are kept somewhere the reporter cannot read.',
          observed: `The read rule allows the reporter (reporter_email = your email) or an admin. In the lab rep2 listed ${list2.length} ticket(s), but the local server does not apply access rules at all (repo/server/rls.js), so this proves nothing either way. rep1's ticket record holds admin_notes: "${String(rec.admin_notes || '').replace(/\n+/g, ' / ').slice(0, 160)}", and Base44 rules cover whole records, not single fields.`,
          code: {
            says: 'Read is allowed when the record\'s reporter_email equals the signed-in user\'s email, or for admins. replySupportTicket stores every reply in admin_notes, the field the schema calls "Internal notes from admin".',
            excerpts: [
              snip(t, TICKET, /"rls"/, 0, 14, 'Ticket read rule'),
              snip(t, TICKET, /"admin_notes"/, 0, 3, 'admin_notes is described as internal'),
            ],
          },
          where: `${TICKET}:${lineNo(t, TICKET, /"rls"/)},${lineNo(t, TICKET, /"admin_notes"/)}; ${REPLY}:${lineNo(t, REPLY, /admin_notes: updatedNotes/)}`,
          related: 'No issue on the rule; the notes visibility is New.',
          note: 'Lab limitation: access rules (rls) are not enforced by the local server, so the "rep2 cannot see rep1\'s ticket" part has to be checked on live.',
        });
      },
    },
    {
      id: 'W03', area: 'Support requests', title: 'An admin\'s reply to a ticket reaches the reporter and is logged on the ticket; non-admins are refused',
      plain: 'Only admins can reply to support tickets. The reply is emailed to the reporter, saved in the ticket history and the ticket moves to "in progress".',
      why: 'Staff must get answers to their requests, and only support/admins should answer on the company\'s behalf.',
      see: 'Support Tickets page: the ticket shows the reply in its notes and status In Progress.',
      impact: 'Passing check. If it broke, staff would not get answers to their requests, or non-admins could reply on the company’s behalf.',
      reproduce: [
        'Log in as rep1 and send a support request.',
        'Log in as rep2 and try to reply to it ((developer) replySupportTicket): refused.',
        'Log in as admin, Support Tickets, open the ticket, write a reply and send.',
        'rep1 gets the reply by email; the ticket shows the reply in its notes and status In Progress.',
      ],
      register: [],
      appPath: '/support-tickets',
      async run(t) {
        const tk = await t.svc().SupportTicket.create({ reporter_name: 'Test Rep Two', reporter_email: 'rep2@example.com', type: 'bug', category: 'bug', message: 'Calendar does not load', status: 'open' });
        const payload = { ticket_id: tk.id, reply_message: 'Fixed, please refresh the page.', reporter_email: tk.reporter_email, reporter_name: tk.reporter_name };
        const m0 = await t.mark();
        const deny = await t.callAs('rep1@example.com', 'replySupportTicket', payload, 'user');
        const denySent = realEmails((await t.since(m0)).emails);
        await t.user('admin.lab@example.test', 'admin');
        const m = await t.mark();
        const ok = await t.callAs('admin.lab@example.test', 'replySupportTicket', payload, 'admin');
        const sent = realEmails((await t.since(m)).emails);
        const after = await t.get('SupportTicket', tk.id);
        const good = deny.status === 403 && !denySent.length && ok.status === 200 && sent.some((x) => toList(x.to).includes('rep2@example.com')) && after.status === 'in_progress' && /Fixed, please refresh/.test(after.admin_notes || '');
        return t.result({
          result: good ? t.NO : t.YES,
          steps: [
            'rep2 has an open bug ticket.',
            'rep1 (role user) tries to reply to it.',
            'admin.lab@example.test (admin) replies "Fixed, please refresh the page."',
          ],
          expected: 'rep1 is refused; the admin\'s reply is emailed to rep2, added to the ticket notes, and the ticket becomes In Progress.',
          observed: `rep1: HTTP ${deny.status}, emails ${denySent.length}. Admin: HTTP ${ok.status}, emails: ${fmtEmails(sent)}. Ticket after: status ${after.status}, notes "${(after.admin_notes || '').replace(/\n/g, ' ').slice(0, 120)}".`,
          code: {
            says: 'The function refuses everyone except an admin, emails the reply to the reporter address, then appends the reply with the admin\'s email and time to the ticket notes and sets it In Progress.',
            excerpts: [
              snip(t, REPLY, /user\?\.role !== 'admin'/, 0, 3, 'Admins only'),
              snip(t, REPLY, /SupportTicket\.filter\(\{ id: ticket_id \}\)/, 0, 12, 'Reply saved on the ticket'),
            ],
          },
          where: `${REPLY}:${lineNo(t, REPLY, /user\?\.role !== 'admin'/)},${lineNo(t, REPLY, /SupportTicket\.filter/)}`,
          related: 'No issue.',
          note: 'Worth knowing: the email goes to whatever reporter_email the page sends, not the address stored on the ticket, and the reply text is pasted into the email as HTML (S20). Only admins can call it, so this is low risk.',
        });
      },
    },

    // ------------------------------------------------------------------ W04
    {
      id: 'W04', area: 'Customer survey (VOC)', title: 'Asking for the customer survey again after it was sent: the customer gets a second survey',
      plain: 'Requesting a VOC review never checks whether one was already requested or sent. A second request resets the job to "requested", so the PM\'s next "Yes" sends the customer the survey again.',
      why: 'Customers who already answered get duplicate survey emails, which looks careless and annoys happy customers.',
      see: 'Sold Jobs progress: the job is back to "VOC requested" although the customer was already surveyed; Email Logs show two "How did we do?" emails to the customer.',
      impact: 'Customers who already got or answered the survey are surveyed again, which looks careless to happy customers and may breach consent rules.',
      reproduce: [
        'A finished job. Request a VOC review from the job’s progress; the PM clicks Yes in the email; the customer gets the survey.',
        'Request a VOC review on the same job again: the job goes back to "VOC requested".',
        'The PM clicks Yes again.',
        'Email Logs: two "How did we do?" emails to the same customer.',
      ],
      register: [],
      severity: 'Low',
      appPath: '/dashboard',
      async run(t) {
        const q = await newQuote(t);
        const m = await t.mark();
        const r1 = await withResendKey(t, () => t.callAs('rep1@example.com', 'requestVocReview', { quote_id: q.id }, 'user'));
        const a1 = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const mid = await t.get('Quote', q.id);
        const r2 = await withResendKey(t, () => t.callAs('rep1@example.com', 'requestVocReview', { quote_id: q.id }, 'user'));
        const reset = await t.get('Quote', q.id);
        const a2 = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const end = await t.get('Quote', q.id);
        const sent = realEmails((await t.since(m)).emails);
        const toCustomer = sent.filter((x) => toList(x.to).includes('pat.example@example.test'));
        const toPm = sent.filter((x) => toList(x.to).includes('pm.lab@example.test'));
        return t.result({
          result: toCustomer.length > 1 ? t.YES : t.NO,
          steps: [
            `A fake finished job for PAT EXAMPLE (Sold ${day(-60)}, PM pm.lab@example.test).`,
            'rep1 requests a VOC review (requestVocReview); the PM clicks "Yes" (processVocResponse, no sign-in, as the email link does).',
            'Later rep1 requests a VOC review again for the same job; the PM clicks "Yes" again.',
          ],
          expected: 'The second request is refused (survey already sent), or at least the customer is not surveyed twice.',
          observed: `Request 1: HTTP ${r1.status}; approve 1: HTTP ${a1.status} (status ${mid.voc_review_status}, survey sent ${!!mid.voc_customer_email_sent}). Request 2: HTTP ${r2.status}, status reset to "${reset.voc_review_status}". Approve 2: HTTP ${a2.status}, ${JSON.stringify(a2.json)}. Survey emails to the customer: ${toCustomer.length}; review requests to the PM: ${toPm.length}. Final status ${end.voc_review_status}.`,
          code: {
            says: 'requestVocReview only checks that the quote exists and has a PM, then sends and sets the status back to "requested". processVocResponse\'s only guard against repeats is "status is already approved or declined", which the second request has just cleared.',
            excerpts: [
              snip(t, VOCREQ, /if \(!quote\.project_manager_email\)/, 0, 3, 'No check for an earlier request or survey'),
              snip(t, VOCREQ, /voc_review_status: 'requested'/, 2, 2, 'Status reset to "requested"'),
              snip(t, VOCRESP, /Idempotency: if already approved/, 0, 3, 'The only repeat guard'),
            ],
          },
          table: { title: 'The job after each step', columns: [['step', 'Step'], ['voc_review_status', 'VOC status'], ['voc_customer_email_sent', 'Survey sent flag']], rows: [{ step: 'After first Yes', ...t.pick(mid, ['voc_review_status', 'voc_customer_email_sent']) }, { step: 'After second request', ...t.pick(reset, ['voc_review_status', 'voc_customer_email_sent']) }, { step: 'After second Yes', ...t.pick(end, ['voc_review_status', 'voc_customer_email_sent']) }], highlight: ['voc_review_status'] },
          where: `${VOCREQ}:${lineNo(t, VOCREQ, /if \(!quote\.project_manager_email\)/)},${lineNo(t, VOCREQ, /voc_review_status: 'requested'/)}; ${VOCRESP}:${lineNo(t, VOCRESP, /Idempotency: if already approved/)}`,
          related: 'N2 (survey consent). Duplicate sending: New.',
        });
      },
    },

    // ------------------------------------------------------------------ W05
    {
      id: 'W05', area: 'Customer survey (VOC)', title: 'A survey can be requested for a cancelled job, by a rep who is not on it',
      plain: 'Anyone with a login to the app, whatever their role (including a subcontractor or installer account), can ask for a VOC review on any job, including a cancelled one. Nothing checks the job status or that the requester works on the job.',
      why: 'A customer whose job was cancelled can be asked "How did we do?" for work that never happened.',
      see: 'Email Logs: a "VOC Review Request" for the cancelled job, sent by rep2.',
      impact: 'Customers whose job was cancelled can be asked to rate work that never happened, and any rep can start surveys on jobs that are not theirs.',
      reproduce: [
        'A Cancelled job of rep1.',
        'Log in as rep2 and request a VOC review on it ((developer) requestVocReview with the job id).',
        'Email Logs: a "VOC Review Request" for the cancelled job, sent by rep2.',
      ],
      register: [],
      severity: 'Medium',
      appPath: '/email-logs',
      async run(t) {
        const q = await newQuote(t, { status: 'Cancelled' });
        const m = await t.mark();
        const r = await withResendKey(t, () => t.callAs('rep2@example.com', 'requestVocReview', { quote_id: q.id }, 'user'));
        const after = await t.get('Quote', q.id);
        const sent = realEmails((await t.since(m)).emails);
        const a = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const sent2 = realEmails((await t.since(m)).emails).filter((x) => toList(x.to).includes('pat.example@example.test'));
        return t.result({
          result: r.status === 200 && sent.length ? t.YES : t.NO,
          steps: [
            'A fake job for PAT EXAMPLE with status Cancelled; rep1 is its rep.',
            'rep2 (role user, not on the job) calls requestVocReview for it.',
            'The PM clicks "Yes" in the email (processVocResponse).',
          ],
          expected: 'Refused: the job is cancelled, and rep2 is not on it.',
          observed: `HTTP ${r.status}; emails: ${fmtEmails(sent)}; job VOC status now "${after.voc_review_status}". After "Yes": HTTP ${a.status}, survey emails to the customer: ${sent2.length}.`,
          code: {
            says: 'The only checks are "signed in", "quote exists" and "has a PM". No role check, no check that the user is on the job, no check of the job status.',
            excerpts: [snip(t, VOCREQ, /const user = await base44\.auth\.me\(\)/, 0, 11, 'All the checks there are')],
          },
          where: `${VOCREQ}:${lineNo(t, VOCREQ, /const user = await base44\.auth\.me\(\)/)}-${lineNo(t, VOCREQ, /if \(!quote\.project_manager_email\)/)}`,
          related: 'New.',
          note: 'The PM still has to click "Yes" for the customer email in the normal flow; see W06 for how that click is not protected.',
        });
      },
    },

    // ------------------------------------------------------------------ W06
    {
      id: 'W06', area: 'Customer survey (VOC)', title: 'Anyone on the internet who has a job id can send the customer the survey, with no request and no login',
      plain: 'The "PM approves the survey" step is a public link with only the job id in it. Calling it with "approved" emails the customer even when nobody ever asked for a review.',
      why: 'Email link scanners, or anyone on the internet who has a job id (no login needed), can trigger customer emails; the PM\'s yes/no decision is not really protected.',
      see: 'Email Logs: "How did we do?" sent to the customer, sent by "system", for a job whose VOC status was "none".',
      impact: 'Anyone on the internet who has a job id (no login needed), or an email link scanner, can make the app email the customer the survey with no request and no PM approval.',
      reproduce: [
        'A finished job whose VOC status is "none" (no review requested).',
        'In a private browser window, not logged in, open http://127.0.0.1:5173/voc-response/<job id>?response=approved.',
        'Log in as admin, Email Logs: "How did we do?" sent to the customer.',
        'The job’s VOC status is now "approved".',
      ],
      register: ['S25'],
      appPath: '/voc-response/1',
      async run(t) {
        const q = await newQuote(t);
        const m = await t.mark();
        const r = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const after = await t.get('Quote', q.id);
        const sent = realEmails((await t.since(m)).emails);
        const toCust = sent.filter((x) => toList(x.to).includes('pat.example@example.test'));
        return t.result({
          result: toCust.length ? t.YES : t.NO,
          steps: [
            'A fake finished job for PAT EXAMPLE, VOC status "none" (no review was ever requested).',
            'With no sign-in and no token, processVocResponse is called with the job id and response "approved" (what /voc-response/<id>?response=approved does on page load).',
          ],
          expected: 'Refused: no review was requested, and the link carries no secret proving it came from the PM\'s email.',
          observed: `HTTP ${r.status}, ${JSON.stringify(r.json)}. Emails: ${fmtEmails(sent)}. Job VOC status "none" -> "${after.voc_review_status}", survey sent flag ${!!after.voc_customer_email_sent}.`,
          code: {
            says: 'The function is public and takes the job id and the answer from the request. It only refuses jobs already answered; a job that was never requested ("none") goes straight to sending the survey.',
            excerpts: [
              snip(t, VOCRESP, /This is a public endpoint/, 0, 7, 'Public, no token'),
              snip(t, VOCRESP, /Idempotency: if already approved/, 0, 3, 'No check that a review was requested'),
            ],
          },
          where: `${VOCRESP}:${lineNo(t, VOCRESP, /This is a public endpoint/)},${lineNo(t, VOCRESP, /Idempotency: if already approved/)}; ${VOCPAGE}`,
          related: 'S25, N2.',
        });
      },
    },

    // ------------------------------------------------------------------ W07
    {
      id: 'W07', area: 'Inbound customer email', title: 'A forged "customer reply" posted without Resend\'s signature is refused by the main inbound handler',
      plain: 'The main inbound email handler (inboundEmail) checks Resend\'s signature. A post without it is rejected and nothing is saved.',
      why: 'Otherwise anyone on the internet, with no login, could plant fake customer replies in Email Logs and the rep\'s notification bell.',
      see: 'Email Logs: no new inbound entry; the rep has no new notification.',
      impact: 'Passing check. If it broke, anyone on the internet, with no login, could plant fake customer replies in Email Logs and in reps’ notifications.',
      reproduce: [
        '(developer) POST a Resend "email.received" event to inboundEmail without the svix signature headers.',
        'The call is refused.',
        'Log in as admin: Email Logs has no new inbound entry and rep1 has no new notification.',
      ],
      register: [],
      appPath: '/email-logs',
      async run(t) {
        const q = await newQuote(t);
        const event = { type: 'email.received', data: { email_id: 'lab-em-1', from: 'PAT EXAMPLE <pat.example@example.test>', to: [`reply+quote.${q.id}@inbound.tricoast-os.com`], subject: 'Re: TC-20261001-0001', message_id: '<lab-1@example.test>' } };
        const m = await t.mark();
        const r = await postInbound(t, event, { sign: false });
        const d = await t.since(m);
        const logs = d.created.EmailLog || [];
        const notes = d.created.Notification || [];
        // Same message, signed, to confirm the handler itself works in the lab.
        const r2 = await postInbound(t, event, { sign: true });
        const logs2 = ((await t.since(m)).created.EmailLog || []);
        const good = r.status >= 400 && !logs.length && !notes.length;
        return t.result({
          result: good ? t.NO : t.YES,
          steps: [
            'A fake job TC-20261001-0001 for PAT EXAMPLE (rep1).',
            'A "customer reply" event is posted to inboundEmail with no svix signature headers.',
            'Control: the same event is posted again with a valid signature (made with a lab-only webhook secret).',
          ],
          expected: 'Unsigned: refused, nothing saved. Signed: saved as an inbound reply.',
          observed: `Unsigned: HTTP ${r.status} ${JSON.stringify(r.json)}; Email Log entries ${logs.length}, notifications ${notes.length}. Signed control: HTTP ${r2.status}; Email Log entries ${logs2.length}.`,
          code: {
            says: 'The handler verifies the Resend (svix) signature, timestamp within 5 minutes and HMAC of the raw body, before reading the event.',
            excerpts: [snip(t, INBOUND, /if \(!\(await verifySvix\(rawBody/, 1, 3, 'Signature checked first')],
          },
          where: `${INBOUND}:${lineNo(t, INBOUND, /async function verifySvix/)},${lineNo(t, INBOUND, /if \(!\(await verifySvix\(rawBody/)}`,
          related: 'No issue (see W08 for the second, unsigned handler).',
          note: 'Lab detail: the function reads its secret when first loaded, so the lab sets a placeholder secret before the first call.',
        });
      },
    },

    // ------------------------------------------------------------------ W08
    {
      id: 'W08', area: 'Inbound customer email', title: 'The second inbound webhook (resendInboundWebhook) accepts unsigned posts and logs fake replies',
      plain: 'An older inbound webhook has no signature check at all. Anyone on the internet who knows its address — no login needed — can post a "reply" and it is saved in Email Logs as a successful inbound email.',
      why: 'Email Logs are the record of what customers said; anyone on the internet who knows the address can plant fake entries there, no login needed.',
      see: 'Email Logs: an entry "Inbound reply received via Resend" from an address that never wrote.',
      impact: 'Anyone on the internet who knows the webhook address (no login needed) can plant fake customer replies in Email Logs, the company’s record of what customers said.',
      reproduce: [
        '(developer) POST an unsigned inbound email JSON to resendInboundWebhook, from a made-up address.',
        'Log in as admin, open Email Logs.',
        'A new entry "Inbound reply received via Resend" from that address, marked successful.',
      ],
      register: ['S26'],
      appPath: '/email-logs',
      async run(t) {
        const m = await t.mark();
        const r = await t.call('resendInboundWebhook', { type: 'email.received', data: { from: 'pat.example@example.test', to: ['rep1@example.com'], subject: 'Re: please cancel my job and refund me', message_id: '<forged-1@example.test>' } });
        const logs = (await t.since(m)).created.EmailLog || [];
        return t.result({
          result: logs.length ? t.YES : t.NO,
          steps: ['With no sign-in and no signature, a made-up "email.received" event (from pat.example@example.test, subject "Re: please cancel my job and refund me") is posted to resendInboundWebhook.'],
          expected: 'Refused (no valid Resend signature), nothing saved; or the old webhook removed if unused.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Email Log entries created: ${logs.length}${logs[0] ? ` (status ${logs[0].status}, from ${logs[0].sent_by_email}, subject "${logs[0].subject}")` : ''}.`,
          code: {
            says: 'The handler reads the JSON and writes an Email Log entry with status "success" for any "email.received" event. There is no signature or secret check.',
            excerpts: [snip(t, RESEND_IN, /const event = await req\.json\(\)/, 0, 20, 'No signature check before saving')],
          },
          table: { title: 'Email Log entry created', columns: [['sent_by_email', 'From'], ['recipient_email', 'To'], ['subject', 'Subject'], ['status', 'Status']], rows: logs.map((x) => t.pick(x, ['sent_by_email', 'recipient_email', 'subject', 'status'])), highlight: ['status'] },
          where: `${RESEND_IN}:${lineNo(t, RESEND_IN, /const event = await req\.json\(\)/)}-${lineNo(t, RESEND_IN, /EmailLog\.create/)}`,
          related: 'S26, NEW-EXT-5.',
          note: 'Whether this webhook is still registered in Resend is a live check; the code itself accepts anything.',
        });
      },
    },

    // ------------------------------------------------------------------ W09
    {
      id: 'W09', area: 'Inbound customer email', title: 'An inbound email forwards itself to any outside address written into the reply-to code',
      plain: 'The "reply+..." address tells the app whom to forward the customer\'s reply to. That person is just a base64-encoded email inside the address, and the app forwards to it without checking it is a staff member.',
      why: 'Anyone with an email address (no login needed — any stranger) can make the company’s mail server send their message (with their HTML) to any address, from noreply@tricoast-os.com: an open relay that can be used for phishing and can get the domain blacklisted.',
      see: 'An email "FW: ..." from Tri Coast Reply Capture to an outside address; a notification row for that outside address.',
      impact: 'Anyone with an email address, no login needed, can make the company’s mail domain send their own HTML to any address (an open relay). It can be used for phishing in the company’s name and can get the domain blacklisted, so real customer emails stop arriving.',
      reproduce: [
        '(developer) Build a reply+ address whose code is an outside address in base64.',
        '(developer) POST a correctly signed inbound event to inboundEmail addressed to it, with an HTML body.',
        'The outbox shows "FW: ..." from Tri Coast Reply Capture to the outside address.',
        'A notification row is created for the outside address.',
      ],
      register: ['NEW-SEND-5'],
      appPath: '/email-logs',
      async run(t) {
        const q = await newQuote(t);
        const outsider = 'victim@example.test';
        const enc = Buffer.from(outsider).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const to = `reply+quote.${q.id}.${enc}@inbound.tricoast-os.com`;
        const event = { type: 'email.received', data: { email_id: 'lab-em-2', from: 'stranger@example.test', to: [to], subject: 'Your account is locked - click here', message_id: '<lab-2@example.test>' } };
        const m = await t.mark();
        const r = await postInbound(t, event, { sign: true });
        const d = await t.since(m);
        const fw = realEmails(d.emails).filter((x) => /^FW:/.test(x.subject || ''));
        const notes = d.created.Notification || [];
        const toOut = fw.filter((x) => toList(x.to).includes(outsider));
        if (r.status === 400 && /signature/i.test(JSON.stringify(r.json))) throw new Error('lab artefact: inboundEmail was loaded before the lab secret was set; rerun the stage in a fresh process');
        return t.result({
          result: toOut.length ? t.YES : t.NO,
          steps: [
            `A fake job for PAT EXAMPLE (rep rep1@example.com). The reply-to address is built by hand with the outside address ${outsider} encoded in it: ${to}.`,
            'An email from stranger@example.test (any person with an email account, not staff) to that address arrives through Resend (signed event, lab-only secret).',
          ],
          expected: 'The reply is logged; any forward goes only to the job\'s staff (rep1 or another real user), never to an outside address.',
          observed: `HTTP ${r.status}. Forwards: ${fmtEmails(fw)}. Notifications: ${notes.map((n) => `${n.user_email} (${n.type})`).join(', ') || 'none'}. Email Log entries: ${(d.created.EmailLog || []).length}.`,
          code: {
            says: 'The forward target is decoded from the address the email was sent to. The only checks are "looks like an email" and "not the sender". The message body (HTML if present) is forwarded from noreply@tricoast-os.com.',
            excerpts: [
              snip(t, REPLYTO, /3\+ parts: \[type, id, senderEnc/, 0, 2, 'Forward target = decoded part of the address'),
              snip(t, INBOUND, /let forwardTo = match\?\.sender/, 0, 4, 'Used as is'),
              snip(t, INBOUND, /await fetch\('https:\/\/api\.resend\.com\/emails'/, 0, 9, 'Forwarded from the company domain'),
            ],
          },
          where: `${INBOUND}:${lineNo(t, INBOUND, /let forwardTo = match\?\.sender/)}-${lineNo(t, INBOUND, /from: 'Tri Coast Reply Capture/)}; ${REPLYTO}:${lineNo(t, REPLYTO, /3\+ parts/)}`,
          related: 'NEW-SEND-5.',
          note: 'Lab detail: the Resend signature is made with a lab-only placeholder secret; on live only Resend can sign, but Resend signs every email sent to the inbound domain, by anyone with an email address.',
        });
      },
    },

    // ------------------------------------------------------------------ W10
    {
      id: 'W10', area: 'Deleting data', title: 'Deleting a lead leaves the customer\'s details behind in six other places',
      plain: 'Deleting a lead removes the lead and its quotes, nothing else. The customer record, warranty, activity notes, payment record, email log and notifications keep the customer\'s name, email, phone and address.',
      why: 'A customer who asks to be deleted is not really deleted (privacy law); the leftovers also point at a lead and quote that no longer exist.',
      see: 'After deleting the lead: Warranties, Customers and Email Logs still show PAT EXAMPLE.',
      impact: 'A customer who asks to be deleted keeps their name, email, phone and address in six places, a privacy-law problem. The sold, paid quote is deleted with no warning, losing financial records.',
      reproduce: [
        'Lead PAT EXAMPLE with a sold, paid quote, a customer record, warranty, activity notes, payment record, email log and notification.',
        'Log in as admin, open Leads and delete the lead.',
        'Quotes: the sold quote is gone without any warning.',
        'Warranties, Customers and Email Logs still show PAT EXAMPLE.',
      ],
      register: ['N7', 'D8'],
      appPath: '/leads',
      async run(t) {
        const e = t.svc();
        const L = await e.Lead.create({ customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001', address: '1 EXAMPLE STREET', store_number: '7001', region: 'Ontario', assigned_to_email: 'rep1@example.com', status: 'Sold' });
        const L2 = await e.Lead.create({ customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', phone: '+1(555)010-0002', store_number: '7001', region: 'Ontario', assigned_to_email: 'rep1@example.com', status: 'New' });
        const q = await newQuote(t, { lead_id: L.id });
        const q2 = await newQuote(t, { lead_id: L2.id, quote_number: 'TC-20261001-0002', customer_name: 'SAM EXAMPLE', customer_email: 'sam.example@example.test', status: 'Sent' });
        await e.QuoteReport.create({ quote_id: q.id, lead_id: L.id, payment_1_amount: 9040 });
        await e.Customer.create({ name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001', address: '1 EXAMPLE STREET', region: 'Ontario', lead_id: L.id, assigned_to_email: 'rep1@example.com' });
        await e.LeadActivity.create({ lead_id: L.id, type: 'phone_call', title: 'Called PAT EXAMPLE', notes: 'Customer at +1(555)010-0001 asked about tiles', actor_email: 'rep1@example.com' });
        await e.Warranty.create({ customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001', customer_address: '1 EXAMPLE STREET', linked_lead_id: L.id, linked_quote_id: q.id, quote_number: q.quote_number, warranty_type: 'Workmanship', status: 'Active', start_date: day(-30) });
        await e.EmailLog.create({ type: 'general', status: 'success', quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE', recipient_email: 'pat.example@example.test', recipients: 'pat.example@example.test', subject: 'Your contract' });
        await e.Notification.create({ user_email: 'rep1@example.com', type: 'customer_reply', message: 'Customer pat.example@example.test replied', quote_id: q.id, quote_number: q.quote_number, read: false });
        await t.user('admin.lab@example.test', 'admin');
        const r = await t.callAs('admin.lab@example.test', 'deleteLeadCascade', { lead_id: L.id }, 'admin');
        const ENT = ['Lead', 'Quote', 'QuoteReport', 'Customer', 'LeadActivity', 'Warranty', 'EmailLog', 'Notification'];
        const rows = [];
        for (const en of ENT) {
          const all = await t.all(en);
          const left = all.filter((x) => /PAT EXAMPLE|pat\.example@/i.test(JSON.stringify(x)) || x.lead_id === L.id || x.linked_lead_id === L.id || x.quote_id === q.id);
          rows.push({ entity: en, left: left.length, state: left.length ? 'LEFT BEHIND' : 'deleted', detail: left.length ? Object.entries(t.pick(left[0], ['customer_name', 'name', 'email', 'customer_email', 'recipient_email', 'phone', 'customer_phone', 'notes', 'message'])).map(([k, v]) => `${k}: ${v}`).join('; ').slice(0, 120) : '' });
        }
        const otherLead = await t.get('Lead', L2.id);
        const otherQuote = await t.get('Quote', q2.id);
        const leftovers = rows.filter((x) => x.left && !['Lead', 'Quote'].includes(x.entity));
        return t.result({
          result: leftovers.length ? t.YES : t.NO,
          steps: [
            'Fake lead PAT EXAMPLE (Sold) with its quote, payment record, customer record, an activity note, a warranty, an email log entry and a notification for rep1.',
            'A second, unrelated lead SAM EXAMPLE with its own quote (control).',
            'admin.lab@example.test (admin) deletes the PAT EXAMPLE lead (deleteLeadCascade).',
          ],
          expected: 'Every record about PAT EXAMPLE is deleted (or anonymised); SAM EXAMPLE is untouched.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. Left behind: ${leftovers.map((x) => `${x.entity} (${x.left})`).join(', ') || 'nothing'}. Control: SAM EXAMPLE lead ${otherLead ? 'kept' : 'DELETED'}, its quote ${otherQuote ? 'kept' : 'DELETED'}.`,
          code: {
            says: 'The function deletes quotes whose lead_id matches, then the leads. No other table is touched, and there is no check that the quote is sold or paid.',
            excerpts: [snip(t, DEL_LEAD, /Delete every quote tied to the selected leads/, 0, 2, 'Only quotes and leads are deleted')],
          },
          table: { title: 'Records about PAT EXAMPLE after the delete', columns: [['entity', 'Table'], ['state', 'After delete'], ['left', 'Rows'], ['detail', 'What is still stored']], rows, highlight: ['state', 'detail'] },
          where: `${DEL_LEAD}:${lineNo(t, DEL_LEAD, /Delete every quote tied/)}-${lineNo(t, DEL_LEAD, /Lead\.deleteMany/)}`,
          related: 'N7, D8.',
          note: `The sold, paid quote was deleted with no warning (D8). In the lab, the "$in" filter worked and the unrelated lead/quote survived; D8's worry that Base44 ignores "$in" (deleting every quote) needs a live check.`,
        });
      },
    },

    // ------------------------------------------------------------------ W11
    {
      id: 'W11', area: 'Deleting data', title: 'A rep deletes their own account: stores keep sending new leads to the deleted account',
      plain: 'Any staff member can delete their own account from their profile. Only the login is removed; the store still lists them as its representative, so new Home Depot leads for that store keep going to an address nobody manages.',
      why: 'Leads for the store are assigned to a rep whose account was deleted, and no manager or admin is told.',
      see: 'Stores page: store 7001 still lists rep1@example.com; Users no longer has rep1.',
      impact: 'New Home Depot leads for the store go to a deleted account that nobody reads, so customers are not called and leads are lost.',
      reproduce: [
        'Log in as rep1 (the representative of store 7001).',
        'Profile: delete my account, confirm.',
        'Log in as admin. Users: rep1 is gone. Stores: store 7001 still lists rep1@example.com.',
        'A new Home Depot lead for store 7001 is assigned to rep1.',
      ],
      register: [],
      severity: 'Medium',
      appPath: '/profile',
      async run(t) {
        const rep1 = await t.userId('rep1@example.com');
        const r = await t.callAs('rep1@example.com', 'deleteMyAccount', {}, 'user');
        const userLeft = await t.get('User', rep1);
        const stores = (await t.all('StoreCatalog')).filter((s) => toList(s.representative_emails).includes('rep1@example.com'));
        const assigns = (await t.all('StoreAssignment')).filter((s) => s.rep_email === 'rep1@example.com');
        const rows = [
          ...stores.map((s) => ({ table: 'StoreCatalog', store: s.store_number, rep: toList(s.representative_emails).join(', '), state: 'still routes to rep1' })),
          ...assigns.map((s) => ({ table: 'StoreAssignment', store: s.store_number, rep: s.rep_email, state: 'still routes to rep1' })),
        ];
        const bad = !userLeft && rows.length;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'Standard setup: store 7001 (Ontario) has rep1@example.com as its representative.',
            'rep1 (role user) deletes their own account (deleteMyAccount, the "Delete account" button on the profile).',
          ],
          expected: 'Either the store is reassigned (or a manager alerted) before the account goes, or self-deletion is limited to non-staff accounts.',
          observed: `HTTP ${r.status} ${JSON.stringify(r.json)}. rep1 user record: ${userLeft ? 'still there' : 'deleted'}. Store routing still pointing at rep1: ${rows.map((x) => `${x.table} ${x.store}`).join(', ') || 'none'}.`,
          code: {
            says: 'The function deletes only the logged-in user’s own User record, with the service role. It does not look at stores, assigned leads or open jobs.',
            excerpts: [snip(t, DEL_ME, /const user = await base44\.auth\.me\(\)/, 0, 10, 'Only the login is deleted')],
          },
          table: { title: 'Store routing after rep1 deleted their account', columns: [['table', 'Table'], ['store', 'Store'], ['rep', 'Representative'], ['state', 'State']], rows, highlight: ['state'] },
          where: `${DEL_ME}:${lineNo(t, DEL_ME, /User\.delete\(user\.id\)/)}`,
          related: 'New.',
          note: 'The same function lets an admin delete their own account, with no check that another admin remains (not run here, because admin accounts are shared across lab cases).',
        });
      },
    },

    // ------------------------------------------------------------------ W12
    {
      id: 'W12', area: 'Home Depot status sync', title: 'Home Depot status updates: the key is enforced, but a normal XML message is refused and the lead is not updated',
      plain: 'Home Depot sends lead status changes as XML. Messages without the API key are refused (correct). A properly keyed, normal message is also refused, because the XML reader nests the message one level too deep and cannot find the lead id.',
      why: 'Cancellations and status changes from Home Depot never reach the lead; staff keep working leads Home Depot has closed.',
      see: 'HD Integration Log: the status message shows "Failed — Missing HDLeadID"; the lead\'s status is unchanged.',
      impact: 'Home Depot cancellations and status changes never reach the lead, so staff keep working leads Home Depot has closed.',
      reproduce: [
        '(developer) POST a normal lead status XML message for an existing HD lead to hdLeadStatus without the HD API key: refused (correct).',
        '(developer) POST it again with the key.',
        'Reply: Failure "Missing HDLeadID"; HD Integration Log shows Failed.',
        'Open the lead: its status is unchanged.',
      ],
      register: ['NEW-OPS-2'],
      appPath: '/hd-integration',
      async run(t) {
        const L = await t.svc().Lead.create({ customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', booking_id: 'HDLAB0001', store_number: '7001', region: 'Ontario', assigned_to_email: 'rep1@example.com', status: 'In Progress' });
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<MI_LeadStatusSAM_oa_OB><Header><LeadID>HDLAB0001</LeadID></Header><Body><LeadStatus><HDLeadID>HDLAB0001</HDLeadID><Status>CANCELLED</Status><Reason>Customer cancelled</Reason><StatusDate>${day(-1)}</StatusDate></LeadStatus></Body></MI_LeadStatusSAM_oa_OB>`;
        const env = t.platform.env;
        env.setSecret('HD_API_KEY', 'lab-hd-key-placeholder');
        let noKey, withKey;
        try {
          noKey = await rawCall(t, 'hdLeadStatus', { body: xml, contentType: 'application/xml', headers: { 'x-forwarded-for': '203.0.113.9' } });
          withKey = await rawCall(t, 'hdLeadStatus', { body: xml, contentType: 'application/xml', authorization: 'Bearer lab-hd-key-placeholder', headers: { 'x-forwarded-for': '203.0.113.9' } });
        } finally { env.setSecret('HD_API_KEY', undefined); }
        const after = await t.get('Lead', L.id);
        const logs = await t.all('HDIntegrationLog');
        const ack = (x) => String(x.json?.raw || JSON.stringify(x.json)).replace(/\s+/g, ' ').slice(0, 160);
        const keyOk = noKey.status === 401;
        const updated = after.status === 'No Opportunity';
        return t.result({
          result: keyOk && updated ? t.NO : t.YES,
          ...(updated ? { title: 'Home Depot status updates: key enforced and a cancellation updates the lead' } : {}),
          steps: [
            'A fake lead PAT EXAMPLE, Home Depot id HDLAB0001, status In Progress. A lab-only HD API key is configured.',
            `A normal Home Depot status XML (root MI_LeadStatusSAM_oa_OB, Header + Body, Status CANCELLED dated ${day(-1)}) is posted without the key.`,
            'The same message is posted with the key (Authorization: Bearer ...).',
          ],
          expected: 'Without key: refused (401). With key: lead becomes "No Opportunity" and the reason is added to its notes.',
          observed: `Without key: HTTP ${noKey.status}. With key: HTTP ${withKey.status}, reply ${ack(withKey)}. Lead status now "${after.status}". Integration log: ${logs.map((l) => `${l.processing_status}${l.error_message ? ` (${l.error_message})` : ''}`).join(', ') || 'none'}.`,
          code: {
            says: 'parseXml stores the whole document under the root tag name, but the whole document already starts with that tag, so the result is Root -> Root -> Header/Body. hdLeadStatus looks for Body directly under Root, finds nothing, reads every field as empty and refuses the message.',
            excerpts: [
              snip(t, HDXML, /const rootMatch = clean\.match/, 1, 5, 'Whole document stored under its own root name'),
              snip(t, HD_STATUS, /const root = parsed\['MI_LeadStatusSAM_oa_OB'\]/, 0, 6, 'Looks for Body one level too high'),
            ],
          },
          table: { title: 'Lead after the keyed message', columns: [['customer_name', 'Lead'], ['booking_id', 'HD id'], ['status', 'Status']], rows: [t.pick(after, ['customer_name', 'booking_id', 'status'])], highlight: ['status'] },
          where: `${HDXML}:${lineNo(t, HDXML, /const rootMatch = clean\.match/)}; ${HD_STATUS}:${lineNo(t, HD_STATUS, /const root = parsed\['MI_LeadStatusSAM_oa_OB'\]/)}`,
          related: 'NEW-OPS-2; also NEW-JRN-12 (once parsing works, HD status overwrites the lead with no date/order check).',
        });
      },
    },
  ],
};
