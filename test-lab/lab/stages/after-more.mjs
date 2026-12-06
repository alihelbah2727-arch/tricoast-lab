// Stage 9 (part 2): Warranty & Support — the Undo Send email queue, Resend delivery
// status, re-reading customer replies, and the Home Depot SFI order / status /
// survey interfaces. Joined with after.mjs (same key), which carries the stage name
// and blurb. See lab/kit.mjs.

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const F = (n) => `base44/functions/${n}/entry.ts`;
const QUEUE = F('queueEmail');
const PROCESS = F('processQueuedEmails');
const CANCEL = F('cancelQueuedEmail');
const SUBMIT = F('submitQueuedEmailNow');
const STATUS_WH = F('resendEmailStatusWebhook');
const REFETCH = F('fetchInboundReplyBody');
const SFI_STATUS = F('hdSfiStatus');
const SURVEY = F('hdSurveyQuestionnaires');
const SFI_OUT = F('hdSfiOrderOutbound');
const EQ = 'base44/shared/emailQueue.ts';
const HDXML = 'base44/shared/hdXmlUtils.ts';
const MO = 'base44/entities/MaterialOrder.jsonc';
const WF_QUEUE = 'Process Queued Emails';
const VOCRESP = F('processVocResponse');
const SUPPORT = F('notifySupportRequest');
const SENDEMAIL = F('sendEmail');
const KILL = 'base44/shared/killSwitch.ts';

// ---- Small helpers for this stage part (not in the kit) ----

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const toList = (v) => (Array.isArray(v) ? v : v ? String(v).split(',').map((s) => s.trim()) : []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** Call a function with custom headers / Authorization (t.call cannot pass headers). */
async function rawCall(t, name, { body, headers = {}, authorization = null, contentType = 'application/json' }) {
  const res = await t.platform.runner.call(name, { body, headers, authorization, contentType });
  const text = await res.text();
  await t.platform.env.flush().catch(() => {});
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 600) }; }
  return { status: res.status, json };
}

/** Requests the functions made to the (blocked) outside world since index n0, as recorded by the fetch stub. */
const fetchMark = (t) => t.platform.env.fetch.calls().length;
const fetchesSince = (t, n0, re) => t.platform.env.fetch.calls().slice(n0).filter((c) => re.test(c.url));
const resendSends = (t, n0) => fetchesSince(t, n0, /api\.resend\.com\/emails\/?$/).filter((c) => c.method === 'POST').map((c) => c.json || {});
const sendsLine = (list) => (list.length ? list.map((s) => `"${s.subject}" to ${toList(s.to).join(', ')}`).join('; ') : 'none');

/** Undo window down to its 30-second minimum. */
const shortUndo = (t) => t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
/** Move a queued email's submit time into the past (what waiting out the window would do). */
const closeWindow = (t, id, msAgo = 5000) => t.setFields('ScheduledEmail', id, { scheduled_for: new Date(Date.now() - msAgo).toISOString() });
/** Wait (really) until `ms` after an ISO time: the queue's own background sender wakes at the end of the window. */
async function waitUntil(iso, ms) { const until = Date.parse(iso) + ms; while (Date.now() < until) await sleep(250); }

// Lab-only stand-ins for outside answers, active only inside the case that sets them.
const LAB = { slowResendMs: 0, receiving: null };
function installResponders(t) {
  const env = t.platform.env;
  if (env.__labAfterMore) return;
  env.__labAfterMore = true;
  env.onFetch((req) => LAB.slowResendMs > 0 && req.method === 'POST' && /api\.resend\.com\/emails\/?$/.test(req.url), async () => { await sleep(LAB.slowResendMs); return { json: { id: 're_lab_slow_1' } }; });
  env.onFetch((req) => !!LAB.receiving && /api\.resend\.com\/emails\/receiving\//.test(req.url), () => ({ json: LAB.receiving }));
}

const SCHED = 'sched1@example.test';
const SCHED2 = 'sched2@example.test';
const ADMIN = 'admin1@example.test';

function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'TC-20261001-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sold', sold_date: day(-60), subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}
const reply = (q, extra = {}) => ({ kind: 'job_reply', quote_id: q.id, quote_number: q.quote_number, customer_name: 'PAT EXAMPLE', to: 'pat.example@example.test', subject: 'Re: TC-20261001-0001 warranty visit', body: 'Hello,\nThe warranty visit is booked.', ...extra });
const queue = (t, email, role, payload) => withResendKey(t, () => t.callAs(email, 'queueEmail', payload, role));

// Resend (Svix) webhook signing with a lab-only secret.
const LAB_WEBHOOK_SECRET = 'whsec_' + Buffer.from('lab-only-webhook-secret-0123456').toString('base64');
async function postStatus(t, event, { sign = true, tsSec = Math.floor(Date.now() / 1000) } = {}) {
  const env = t.platform.env;
  env.setSecret('RESEND_WEBHOOK_SECRET', LAB_WEBHOOK_SECRET);
  try {
    const raw = JSON.stringify(event);
    const headers = {};
    if (sign) {
      const id = `msg_lab_${crypto.createHash('sha1').update(raw + tsSec).digest('hex').slice(0, 8)}`;
      const ts = String(tsSec);
      const sig = crypto.createHmac('sha256', Buffer.from(LAB_WEBHOOK_SECRET.slice(6), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64');
      Object.assign(headers, { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` });
    }
    return await rawCall(t, 'resendEmailStatusWebhook', { body: raw, headers });
  } finally { env.setSecret('RESEND_WEBHOOK_SECRET', undefined); }
}

const HD_KEY = 'lab-hd-key-placeholder';
async function postHd(t, name, xml, { key = HD_KEY, ip }) {
  const env = t.platform.env;
  env.setSecret('HD_API_KEY', HD_KEY);
  try { return await rawCall(t, name, { body: xml, contentType: 'application/xml', authorization: key ? `Bearer ${key}` : null, headers: { 'x-forwarded-for': ip } }); } finally { env.setSecret('HD_API_KEY', undefined); }
}
/** The Status and Message of an XML acknowledgement. */
const ack = (x) => {
  const raw = String(x.json?.raw || JSON.stringify(x.json));
  const g = (tag) => (raw.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g')) || []).map((m) => m.replace(/<[^>]+>/g, '')).pop() || '-';
  return `${g('Status')}: "${g('Message')}"`;
};

export default {
  key: 'after', order: 9,
  cases: [
    // ------------------------------------------------------------------ Undo Send queue
    {
      id: 'W13', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: 'Undo Send works: only the sender can cancel, and a cancelled email is never sent, even after the window',
      plain: 'A job reply waits in the queue for the Undo window. Another staff member cannot cancel it; the sender can. The test then really waits out the window: the queue\'s own background sender, the 5-minute sweep and a late "send now" all leave it unsent.',
      why: 'Undo is what lets a scheduler stop a wrong email to a customer. "Cancelled" must mean nothing went out.',
      see: 'Email Logs: the reply to PAT EXAMPLE shows Cancelled, and the draft comes back to the sender.',
      impact: 'Passing check. If it broke, "Cancelled" would not mean nothing went out, and wrong emails would reach customers.',
      reproduce: [
        'Log in as a scheduler and send a job reply to PAT EXAMPLE (it waits in the Undo window).',
        'Log in as another scheduler and try to cancel it: refused.',
        'As the sender, click Undo send: cancelled.',
        'Wait past the window. Email Logs: the reply stays Cancelled; nothing was sent.',
      ],
      register: [],
      async run(t) {
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling'); await t.user(SCHED2, 'scheduling'); await t.user(ADMIN, 'admin');
        await shortUndo(t);
        const n0 = fetchMark(t);
        const m = await t.mark();
        const qd = await queue(t, SCHED, 'scheduling', reply(q));
        const id = qd.json?.id;
        const byRep = await t.callAs('rep2@example.com', 'cancelQueuedEmail', { id }, 'user');
        const byOther = await t.callAs(SCHED2, 'cancelQueuedEmail', { id }, 'scheduling');
        const bySender = await t.callAs(SCHED, 'cancelQueuedEmail', { id }, 'scheduling');
        await waitUntil(qd.json?.scheduled_for, 3000); // the background sender has woken and looked by now
        const sweep = await withResendKey(t, () => t.callAs(ADMIN, 'processQueuedEmails', { limit: 20 }, 'admin'));
        const late = await withResendKey(t, () => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling'));
        const rec = await t.get('ScheduledEmail', id);
        const log = rec?.email_log_id ? await t.get('EmailLog', rec.email_log_id) : null;
        const sends = resendSends(t, n0);
        await t.since(m);
        const ok = byRep.json?.reason === 'forbidden' && byOther.json?.reason === 'forbidden' && bySender.json?.cancelled === true && sends.length === 0 && rec?.status === 'cancelled' && log?.status === 'cancelled';
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Undo window set to 30 seconds. A scheduling user queues a reply to PAT EXAMPLE on job TC-20261001-0001 (queueEmail).',
            'A rep, then a second scheduling user, try to cancel it; then the sender cancels it.',
            'The test waits until 3 seconds after the window closes (the queue\'s background sender wakes then), runs the sweep as an admin, and the sender\'s page tries "send now".',
          ],
          expected: 'Rep and other scheduler refused; sender\'s cancel succeeds with the draft returned; no email at all; queue record and Email Log both Cancelled.',
          observed: `Queued: HTTP ${qd.status}, ${qd.json?.delay_seconds}s window. Rep: ${byRep.json?.reason}. Other scheduler: ${byOther.json?.reason}. Sender: cancelled ${bySender.json?.cancelled}, draft subject "${bySender.json?.draft?.subject || '-'}". Sweep: due ${sweep.json?.due}, sent ${sweep.json?.sent}. Late send-now: ${JSON.stringify(late.json)}. Emails sent: ${sends.length}. Queue "${rec?.status}", Email Log "${log?.status}".`,
          code: {
            says: 'Cancel is allowed for the sender or an admin, and only while the record is pending; it flips pending to cancelled with a conditional update. The background sender, the sweep and send-now all act only on a pending record.',
            excerpts: [
              snip(t, EQ, /if \(!isAdmin && String\(record\.sent_by_email/, 0, 7, 'Only the sender or an admin'),
              snip(t, QUEUE, /const fresh = await base44\.asServiceRole\.entities\.ScheduledEmail\.get\(record\.id\)/, 0, 1, 'Background sender skips a cancelled email'),
            ],
          },
          table: { title: 'Queue record', columns: [['to_emails', 'To'], ['subject', 'Subject'], ['status', 'Status'], ['cancelled_by', 'Cancelled by']], rows: rec ? [rec] : [], highlight: ['status'] },
          where: `${EQ}:${lineNo(t, EQ, /export async function cancelQueuedEmail/)}`,
          related: 'No issue. (The race while a send is in flight is W15 / NEW-G2-2.)',
          note: 'This case really waits about 33 seconds for the window to pass.',
        });
      },
    },
    {
      id: 'W14', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: 'Queued email: reps are refused, but a login with no role gets through, and the "raw" kind sends under any sender name and reply-to',
      plain: 'queueEmail lets in a fixed list of staff roles; a rep is refused. An account with no role set skips the check. Allowed roles (admin, sales manager, scheduler, PM, purchasing, finance, contract admin, data admin) can use the "raw" kind to send any HTML with any display name (e.g. "Home Depot Canada") and any reply-to address, from the company domain.',
      why: 'The company mail domain can be used to send convincing messages to customers that steer replies to an outside address.',
      see: 'Email Logs: "Refund of your deposit" to PAT EXAMPLE from "Home Depot Canada", reply-to refunds@outside.example.test.',
      impact: 'Any office role (scheduler, PM, purchasing, finance, admin and others), and any account with no role set, can send any HTML from the company domain under a name like "Home Depot Canada", with replies going to an outside address. That is convincing phishing aimed at customers.',
      reproduce: [
        '(developer) As a scheduler call queueEmail with kind "raw", from_name "Home Depot Canada", reply_to refunds@outside.example.test, to the customer.',
        'Email Logs: "Refund of your deposit" to PAT EXAMPLE from "Home Depot Canada".',
        'Repeat as an account with no role set: accepted. As a sales rep: refused.',
      ],
      register: ['S19'],
      async run(t) {
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling');
        await shortUndo(t);
        const rep = await queue(t, 'rep1@example.com', 'user', reply(q));
        const blank = await queue(t, 'norole@example.test', '', reply(q));
        if (blank.json?.id) await t.callAs('norole@example.test', 'cancelQueuedEmail', { id: blank.json.id }, '');
        const n0 = fetchMark(t);
        const raw = await queue(t, SCHED, 'scheduling', { kind: 'raw', to: 'pat.example@example.test', subject: 'Refund of your deposit', from_name: 'Home Depot Canada', reply_to: 'refunds@outside.example.test', html: '<p>Your deposit refund is ready. Reply with your banking details.</p>' });
        if (raw.json?.id) await closeWindow(t, raw.json.id);
        const sub = raw.json?.id ? await withResendKey(t, () => t.callAs(SCHED, 'submitQueuedEmailNow', { id: raw.json.id }, 'scheduling')) : { json: null };
        const sent = resendSends(t, n0)[0] || {};
        const problem = blank.status === 200 && /Home Depot Canada/.test(sent.from || '') && sent.reply_to === 'refunds@outside.example.test';
        return t.result({
          result: rep.status === 403 && problem ? t.YES : t.NO,
          steps: [
            'A rep (role user) queues a job reply (queueEmail). An account with no role set does the same (then cancels it).',
            'A scheduling user queues kind "raw": to PAT EXAMPLE, from_name "Home Depot Canada", reply_to refunds@outside.example.test, own HTML.',
            'The window is closed and the sender\'s page submits it (submitQueuedEmailNow).',
          ],
          expected: 'Rep and blank role refused. Sender name and reply-to fixed by the app (the staff member\'s name, the job\'s reply address).',
          observed: `Rep: HTTP ${rep.status} ${JSON.stringify(rep.json)}. Blank role: HTTP ${blank.status}, queued ${blank.json?.status || '-'}. Raw: HTTP ${raw.status}; submit ${JSON.stringify(sub.json)}; sent "${sent.subject}" to ${toList(sent.to).join(', ')}, from "${sent.from}", reply-to ${sent.reply_to}.`,
          code: {
            says: 'The role test only runs when user.role is set, so a blank role passes. For kind "raw" the from name, reply-to, HTML and attachments all come from the request.',
            excerpts: [
              snip(t, QUEUE, /if \(user\.role && !ALLOWED_ROLES\.has\(role\)\)/, 0, 2, 'Blank role skips the check'),
              snip(t, QUEUE, /fromName: body\.from_name \|\| sentByName/, 1, 3, 'Raw: sender name and reply-to from the request'),
            ],
          },
          where: `${QUEUE}:${lineNo(t, QUEUE, /if \(user\.role && !ALLOWED_ROLES/)}; ${QUEUE}:${lineNo(t, QUEUE, /fromName: body\.from_name/)}`,
          related: 'S19',
        });
      },
    },
    {
      id: 'W15', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: 'Undo during the send: the sender is told "cancelled, never submitted" while the email is already with the mail provider',
      plain: 'When the window ends, the queue\'s background sender reads the record (still "pending") and calls Resend without first claiming it. If the sender presses Undo while that call is under way, the cancel succeeds and says the email was never submitted. The email is delivered anyway, and the record then flips from Cancelled to Sent.',
      why: 'Staff believe a wrong email (wrong customer, wrong price) was stopped when it was not.',
      see: 'Email Logs: the sender saw "Email cancelled", but the record shows Sent and the customer has the email.',
      impact: 'Staff are told a wrong email (wrong customer, wrong price) was cancelled when the customer actually receives it.',
      reproduce: [
        'Log in as a scheduler and send a job reply; wait for the Undo window to end.',
        'While the send is in flight (about a second), click Undo send in Email Logs.',
        'The message says "Email cancelled ... will not reach the recipient".',
        'Later the record shows Sent and the customer has the email. (Timing-dependent; the lab adds a 4-second provider delay to make it repeatable.)',
      ],
      register: ['NEW-G2-2'],
      async run(t) {
        installResponders(t);
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling');
        await shortUndo(t);
        const n0 = fetchMark(t);
        const qd = await queue(t, SCHED, 'scheduling', reply(q, { subject: 'Re: TC-20261001-0001 price change' }));
        const id = qd.json?.id;
        LAB.slowResendMs = 4000; // the mail provider takes 4 s to answer
        let cancel = { json: null };
        let seenInFlight = false;
        try {
          const deadline = Date.parse(qd.json?.scheduled_for) + 8000;
          while (Date.now() < deadline) { if (resendSends(t, n0).length) { seenInFlight = true; break; } await sleep(100); }
          if (seenInFlight) cancel = await t.callAs(SCHED, 'cancelQueuedEmail', { id }, 'scheduling');
          const until = Date.now() + 6000;
          while (Date.now() < until) { const r = await t.get('ScheduledEmail', id); if (r?.status === 'sent') break; await sleep(200); }
        } finally { LAB.slowResendMs = 0; }
        const rec = await t.get('ScheduledEmail', id);
        const log = rec?.email_log_id ? await t.get('EmailLog', rec.email_log_id) : null;
        const sends = resendSends(t, n0);
        const problem = seenInFlight && cancel.json?.cancelled === true && sends.length === 1;
        return t.result({
          result: problem ? t.YES : t.NO,
          steps: [
            'Undo window 30 seconds. A scheduling user queues a reply to PAT EXAMPLE (queueEmail).',
            'The lab makes the (blocked) mail provider take 4 seconds to answer. The test waits for the window to end and the background sender\'s request to reach the provider.',
            'While that request is under way, the sender presses Undo (cancelQueuedEmail).',
          ],
          expected: 'Undo is refused ("already being sent") because the email is with the provider.',
          observed: `Send request seen at the provider: ${seenInFlight}. Undo answer: ${JSON.stringify({ cancelled: cancel.json?.cancelled, message: cancel.json?.message })}. Emails handed to the provider: ${sends.length} (${sendsLine(sends)}). Queue record now "${rec?.status}" (cancelled_by ${rec?.cancelled_by || '-'}), Email Log "${log?.status}".`,
          code: {
            says: 'The background sender checks status === pending and calls submitQueuedEmail directly. submitQueuedEmail does not claim (pending -> sending) before calling Resend, so the record stays pending during the call and cancel still wins its conditional update. When Resend answers, the record is updated to Sent.',
            excerpts: [
              snip(t, QUEUE, /if \(!fresh \|\| fresh\.status !== STATUS_PENDING\) return;/, 0, 2, 'Background sender: no claim'),
              snip(t, EQ, /export async function submitQueuedEmail/, 0, 10, 'Submit: straight to Resend'),
            ],
          },
          table: { title: 'Queue record after the race', columns: [['subject', 'Subject'], ['status', 'Status'], ['cancelled_by', 'Cancelled by'], ['resend_email_id', 'Provider id']], rows: rec ? [rec] : [], highlight: ['status', 'cancelled_by'] },
          where: `${QUEUE}:${lineNo(t, QUEUE, /fresh\.status !== STATUS_PENDING/)}; ${EQ}:${lineNo(t, EQ, /export async function submitQueuedEmail/)}`,
          related: 'NEW-G2-2',
          note: 'The 4-second provider delay is a lab stand-in for a normal network round trip; the gap exists on live for as long as Resend takes to answer. This case waits about 35 seconds.',
        });
      },
    },
    {
      id: 'W16', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: '"Send now" after the window sends once; a second "send now", the sweep and the background sender do not send it again',
      plain: 'The sender\'s page submits the email when the countdown ends. Another scheduler cannot submit another staff member’s email, and an early submit is refused. After the real send, nothing sends it a second time.',
      why: 'Customers must not get the same email twice.',
      see: 'Email Logs: one Sent row for the reply.',
      impact: 'Passing check. If it broke, customers would get the same email twice, or one scheduler could send another’s email.',
      reproduce: [
        'Log in as a scheduler and send a job reply.',
        'As a second scheduler try "Send now" on it: refused. As the sender, try during the window: refused.',
        'After the window press "Send now", then "Send now" again.',
        'Email Logs: one Sent row; the customer got one email.',
      ],
      register: ['S27'],
      async run(t) {
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling'); await t.user(SCHED2, 'scheduling'); await t.user(ADMIN, 'admin');
        await shortUndo(t);
        const n0 = fetchMark(t);
        const qd = await queue(t, SCHED, 'scheduling', reply(q));
        const id = qd.json?.id;
        const other = await withResendKey(t, () => t.callAs(SCHED2, 'submitQueuedEmailNow', { id }, 'scheduling'));
        const early = await withResendKey(t, () => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling'));
        await closeWindow(t, id);
        const now = await withResendKey(t, () => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling'));
        const again = await withResendKey(t, () => t.callAs(SCHED, 'submitQueuedEmailNow', { id }, 'scheduling'));
        const sweep = await withResendKey(t, () => t.callAs(ADMIN, 'processQueuedEmails', {}, 'admin'));
        await waitUntil(qd.json?.scheduled_for, 3000);
        const rec = await t.get('ScheduledEmail', id);
        const sends = resendSends(t, n0);
        const ok = other.status === 403 && early.json?.reason === 'undo_window_open' && now.json?.submitted === true && again.json?.submitted === false && sends.length === 1 && rec?.status === 'sent';
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Undo window 30 seconds. A scheduling user queues a reply to PAT EXAMPLE.',
            'A second scheduler tries "send now" on it; the sender tries "send now" inside the window.',
            'The window is closed (submit time moved into the past); the sender submits, then submits again; an admin runs the sweep; the test waits for the background sender to wake.',
          ],
          expected: 'Other scheduler refused; early submit refused; exactly one email; record Sent.',
          observed: `Other scheduler: HTTP ${other.status}. Early: ${early.json?.reason}. Send now: ${JSON.stringify(now.json)}. Again: ${again.json?.message}. Sweep: due ${sweep.json?.due}. Emails: ${sends.length} (${sendsLine(sends)}). Record "${rec?.status}".`,
          code: {
            says: 'Send-now checks the sender, refuses before scheduled_for, then claims the record (pending -> sending) so only one submitter wins. Later attempts see "sent".',
            excerpts: [snip(t, SUBMIT, /if \(!isAdmin && String\(record\.sent_by_email/, 0, 17, 'Owner check, window check, claim')],
          },
          where: SUBMIT,
          related: 'No issue on this path. (A9: resend after a timeout; NEW-G2-2: the background sender does not claim.)',
          note: 'This case really waits about 33 seconds.',
        });
      },
    },
    {
      id: 'W17', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: 'The 5-minute queue sweep refuses to run unless an admin is signed in',
      plain: 'processQueuedEmails is the safety net that sends queued emails whose own sender was interrupted. It requires a signed-in admin. Run as the schedule runs (no login, or the automation account), it refuses and the overdue email stays unsent; an admin call sends it.',
      why: 'If the in-page or background sender is interrupted, customer and contractor emails sit in the queue forever.',
      see: 'Email Logs: a reply stuck at Pending well past its undo time.',
      impact: 'If the in-page sender is interrupted, queued customer and contractor emails stay unsent forever, because the scheduled sweep refuses to run without an admin signed in.',
      reproduce: [
        '(developer) Queue a job reply and move its send time 10 minutes into the past.',
        '(developer) Run the "Process Queued Emails" automation (processQueuedEmails with no login, then as the automation account): refused; the email stays Pending.',
        '(developer) Call it as an admin: the email is sent.',
        'On live: check the automation’s run history for 401/403 errors.',
      ],
      register: ['A2'],
      async run(t) {
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling'); await t.user(ADMIN, 'admin');
        await shortUndo(t);
        const n0 = fetchMark(t);
        const qd = await queue(t, SCHED, 'scheduling', reply(q));
        const id = qd.json?.id;
        await closeWindow(t, id, 10 * 60 * 1000);
        const wf = t.workflow(WF_QUEUE);
        const anon = await withResendKey(t, () => t.fire(WF_QUEUE, {}));
        const svc = await withResendKey(t, () => t.fire(WF_QUEUE, { as: 'service' }));
        const mid = await t.get('ScheduledEmail', id);
        const sentBefore = resendSends(t, n0).length;
        const admin = await withResendKey(t, () => t.callAs(ADMIN, 'processQueuedEmails', { limit: 20 }, 'admin'));
        const rec = await t.get('ScheduledEmail', id);
        const r0 = anon.runs[0] || {}; const r1 = svc.runs[0] || {};
        return t.result({
          result: r0.status >= 400 && r1.status >= 400 && admin.json?.sent === 1 ? t.LIVE : t.NO,
          steps: [
            'A scheduling user queues a reply; its submit time is moved 10 minutes into the past (its own sender "was interrupted").',
            `"${wf.name}" (every 5 minutes, args ${JSON.stringify(wf.steps[0]?.args)}) is fired with no login, then as the automation service account.`,
            'An admin calls processQueuedEmails directly.',
          ],
          expected: 'The scheduled sweep sends the overdue email.',
          observed: `No login: HTTP ${r0.status} ${JSON.stringify(r0.json)}. Service account: HTTP ${r1.status} ${JSON.stringify(r1.json)}. Record after both: "${mid?.status}", emails ${sentBefore}. Admin: ${JSON.stringify({ due: admin.json?.due, sent: admin.json?.sent })}; record "${rec?.status}".`,
          code: {
            says: 'The function returns 401 with no user and 403 unless the user\'s role is admin. A scheduled automation runs as whatever identity Base44 gives it; unless that is an admin, the sweep never runs.',
            excerpts: [snip(t, PROCESS, /const user = await base44\.auth\.me\(\)\.catch/, 0, 7, 'Admin login required')],
          },
          where: `${PROCESS}:${lineNo(t, PROCESS, /!== 'admin'/)}; ${wf.file}`,
          related: 'A2',
          note: 'Which identity Base44 uses for scheduled runs is not known locally: check the automation\'s run history on live for 401/403.',
        });
      },
    },
    {
      id: 'W18', area: 'Email Undo Send queue', appPath: '/email-logs',
      title: 'Queue backlog: the sweep sends the newest overdue email first and leaves the oldest waiting',
      plain: 'The sweep takes up to 20 overdue emails per run, sorted newest first. With a backlog, an email that has been waiting an hour is passed over for one that became due a minute ago.',
      why: 'During an outage the longest-waiting customers wait longest.',
      see: 'Email Logs after a backlog: older Pending rows stay Pending while newer ones are Sent.',
      impact: 'During a backlog the customers who have waited longest wait longer still; the oldest emails can be passed over run after run.',
      reproduce: [
        '(developer) Create 21 overdue queued emails: one due an hour ago, the rest due a minute ago.',
        '(developer) As admin run processQueuedEmails.',
        'Email Logs: the hour-old email is still Pending; 20 newer ones were sent.',
      ],
      register: ['NEW-G2-3'],
      async run(t) {
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling'); await t.user(ADMIN, 'admin');
        await shortUndo(t);
        const a = await queue(t, SCHED, 'scheduling', reply(q, { subject: 'OLD: waiting an hour' }));
        const b = await queue(t, SCHED, 'scheduling', reply(q, { subject: 'NEW: due a minute ago' }));
        await closeWindow(t, a.json.id, 60 * 60 * 1000);
        await closeWindow(t, b.json.id, 60 * 1000);
        const n0 = fetchMark(t);
        const sweep = await withResendKey(t, () => t.callAs(ADMIN, 'processQueuedEmails', { limit: 1 }, 'admin'));
        const sends = resendSends(t, n0);
        const ra = await t.get('ScheduledEmail', a.json.id);
        const rb = await t.get('ScheduledEmail', b.json.id);
        await t.callAs(SCHED, 'cancelQueuedEmail', { id: a.json.id }, 'scheduling'); // tidy: stop its background sender
        return t.result({
          result: rb.status === 'sent' && ra.status === 'pending' ? t.YES : t.NO,
          steps: [
            'Two replies are queued; one is made overdue by an hour ("OLD"), the other by a minute ("NEW").',
            'An admin runs the sweep with a batch size of 1 (the live batch is 20; the order rule is the same).',
          ],
          expected: 'The oldest overdue email goes first.',
          observed: `Sweep: ${JSON.stringify({ due: sweep.json?.due, sent: sweep.json?.sent })}. Sent: ${sendsLine(sends)}. OLD now "${ra.status}", NEW now "${rb.status}".`,
          code: {
            says: 'Overdue emails are read sorted "-scheduled_for" (latest first) with the batch limit.',
            excerpts: [snip(t, EQ, /status: STATUS_PENDING, scheduled_for: \{ \$lte/, 1, 3, 'Newest first')],
          },
          table: { title: 'Queue records after one sweep', columns: [['subject', 'Subject'], ['scheduled_for', 'Due at'], ['status', 'Status after the sweep']], rows: [{ ...ra, status: ra.status }, rb], highlight: ['status'] },
          where: `${EQ}:${lineNo(t, EQ, /'-scheduled_for',/)}`,
          related: 'NEW-G2-3',
        });
      },
    },
    // ------------------------------------------------------------------ delivery status
    {
      id: 'W19', area: 'Email delivery status', appPath: '/email-logs',
      title: 'Resend delivery webhook: unsigned posts are refused, but a later complaint flips Delivered to Failed and a days-old replay is accepted',
      plain: 'The delivery-status webhook checks Resend\'s signature (correct). A signed "delivered" marks the email Delivered. A later "complained" (customer pressed spam) turns it into Failed, although it was delivered. A correctly signed event from three days ago is accepted again: there is no age check.',
      why: 'Email Logs say a scope or contract "failed" when it reached the customer; replayed events can flip statuses back and forth.',
      see: 'Email Logs: the reply shows Failed after showing Delivered.',
      impact: 'Email Logs say a delivered email "failed" after a spam complaint, and old events can be replayed to flip statuses, so staff resend or chase emails that did arrive.',
      reproduce: [
        '(developer) POST an unsigned "email.delivered" event to resendEmailStatusWebhook: refused (correct).',
        '(developer) POST signed events for a sent email: email.delivered, then email.complained.',
        'Email Logs: Delivered, then Failed.',
        '(developer) POST a signed delivered event with a timestamp 3 days old: accepted.',
      ],
      register: ['NEW-EXT-7'],
      async run(t) {
        const e = t.svc();
        const log = await e.EmailLog.create({ type: 'general', direction: 'outbound', recipient_email: 'pat.example@example.test', subject: 'Re: warranty visit', status: 'sent', resend_email_id: 're_lab_001' });
        const rec = await e.ScheduledEmail.create({ kind: 'job_reply', status: 'sent', to_emails: 'pat.example@example.test', subject: 'Re: warranty visit', resend_email_id: 're_lab_001', email_log_id: log.id, sent_by_email: SCHED, audit_events: [] });
        const ev = (type, extra = {}) => ({ type, created_at: new Date().toISOString(), data: { email_id: 're_lab_001', to: ['pat.example@example.test'], ...extra } });
        const unsigned = await postStatus(t, ev('email.delivered'), { sign: false });
        const s0 = (await t.get('ScheduledEmail', rec.id)).status;
        const delivered = await postStatus(t, ev('email.delivered'));
        const s1 = (await t.get('ScheduledEmail', rec.id)).status;
        const complained = await postStatus(t, ev('email.complained'));
        const s2 = (await t.get('ScheduledEmail', rec.id)).status;
        const old = await postStatus(t, ev('email.delivered'), { tsSec: Math.floor(Date.now() / 1000) - 3 * 86400 });
        const s3 = (await t.get('ScheduledEmail', rec.id)).status;
        const logAfter = await t.get('EmailLog', log.id);
        const problem = s1 === 'delivered' && s2 === 'failed' && old.status === 200;
        return t.result({
          result: unsigned.status === 401 && problem ? t.YES : t.NO,
          steps: [
            'A sent reply to PAT EXAMPLE (queue record + Email Log, provider id re_lab_001). A lab-only webhook secret is set.',
            'Resend events are posted: "delivered" unsigned; "delivered" signed; "complained" signed; then "delivered" signed with a timestamp 3 days old.',
          ],
          expected: 'Unsigned refused; Delivered stays Delivered (a complaint is not a failed delivery); the 3-day-old event refused as a replay.',
          observed: `Unsigned: HTTP ${unsigned.status} (status "${s0}"). Delivered: HTTP ${delivered.status} -> "${s1}". Complained: HTTP ${complained.status} -> "${s2}". 3-day-old replay: HTTP ${old.status} -> "${s3}". Email Log now "${logAfter?.status}".`,
          code: {
            says: 'The Svix signature (or a ?secret= query value) is checked, but svix-timestamp is never compared to the clock. email.complained maps to "failed", and markDeliveryOutcome applies failed/delivered over any status except Cancelled.',
            excerpts: [
              snip(t, STATUS_WH, /if \(type === 'email\.bounced' \|\| type === 'email\.failed' \|\| type === 'email\.complained'\)/, 1, 0, 'Complaint counted as failure'),
              snip(t, STATUS_WH, /const timestamp = headers\.get\('svix-timestamp'\)/, 0, 2, 'Timestamp only signed, never checked for age'),
              snip(t, EQ, /if \(outcome === 'delivered'\) \{/, 0, 6, 'Overwrites Delivered'),
            ],
          },
          table: { title: 'Status after each event', columns: [['event', 'Event'], ['http', 'HTTP'], ['status', 'Queue status']], rows: [{ event: 'delivered (unsigned)', http: unsigned.status, status: s0 }, { event: 'delivered', http: delivered.status, status: s1 }, { event: 'complained', http: complained.status, status: s2 }, { event: 'delivered, 3 days old', http: old.status, status: s3 }], highlight: ['status'] },
          where: `${STATUS_WH}:${lineNo(t, STATUS_WH, /email\.complained/)}; ${EQ}:${lineNo(t, EQ, /export async function markDeliveryOutcome/)}`,
          related: 'NEW-EXT-7 (also NEW-EXT-5: one secret shared by two webhooks)',
        });
      },
    },
    {
      id: 'W20', area: 'Inbound customer email', appPath: '/scheduling',
      title: 'Re-reading a customer reply: only permitted staff can, the body is saved, but HTML entities are left as "&amp;" and "&lt;"',
      plain: 'When a captured reply has no text, the communications panel asks fetchInboundReplyBody to read it again from Resend. A rep who is neither sender nor recipient is refused (correct); a scheduler gets the text and it is saved on the log. The HTML-to-text step\'s entity decoding replaces each character with itself, so "&amp;" stays "&amp;".',
      why: 'Customer replies show garbled text such as "Tom &amp; Jerry" in the job thread.',
      see: 'Scheduling, job thread: the reply reads "Tom &amp; Jerry ...".',
      impact: 'Customer replies show garbled text such as "Tom &amp; Jerry" in the job thread, so staff misread what the customer wrote.',
      reproduce: [
        'A captured customer reply with an empty body, containing "Tom & Jerry" in the original email.',
        'Log in as rep2 (not on the email) and ask to reload it ((developer) fetchInboundReplyBody): refused.',
        'Log in as a scheduler, Scheduling, open the job thread and load the reply.',
        'The text reads "Tom &amp; Jerry".',
      ],
      register: ['S20', 'NEW-SEND-6'],
      async run(t) {
        installResponders(t);
        const q = await newQuote(t);
        await t.user(SCHED, 'scheduling');
        const log = await t.svc().EmailLog.create({ type: 'general', direction: 'inbound', quote_id: q.id, sent_by_email: 'pat.example@example.test', recipient_email: 'rep1@example.com', subject: 'Re: warranty visit', body_text: '', resend_email_id: 'lab-in-001', status: 'success' });
        const env = t.platform.env;
        // The function reads the Resend key once, when its file is first loaded: set a lab placeholder first.
        env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
        LAB.receiving = { data: { text: '', html: '<p>Tom &amp; Jerry say &quot;yes&quot; &lt;3</p><p>Thursday works.</p>' } };
        let rep2, sched;
        try {
          rep2 = await t.callAs('rep2@example.com', 'fetchInboundReplyBody', { emailLogId: log.id }, 'user');
          sched = await t.callAs(SCHED, 'fetchInboundReplyBody', { emailLogId: log.id }, 'scheduling');
        } finally { LAB.receiving = null; env.setSecret('RESEND_API_KEY', undefined); }
        const saved = await t.get('EmailLog', log.id);
        const text = String(saved?.body_text || '');
        const garbled = /&amp;|&lt;|&quot;/.test(text);
        return t.result({
          result: rep2.status === 403 && sched.status === 200 && garbled ? t.YES : rep2.status === 403 && sched.status === 200 ? t.NO : t.YES,
          steps: [
            'An inbound reply from PAT EXAMPLE to rep1 on job TC-20261001-0001 was captured with an empty body (provider id lab-in-001).',
            'Resend\'s "received email" answer is stood in by the lab: no text, HTML "<p>Tom &amp; Jerry say &quot;yes&quot; &lt;3</p><p>Thursday works.</p>".',
            'rep2 (not on the email) asks to re-read it, then a scheduling user does.',
          ],
          expected: 'rep2 refused; scheduler gets "Tom & Jerry say "yes" <3 / Thursday works." saved on the log.',
          observed: `rep2: HTTP ${rep2.status} ${JSON.stringify(rep2.json)}. Scheduler: HTTP ${sched.status}. Saved text: ${JSON.stringify(text)}.`,
          code: {
            says: 'Access mirrors the EmailLog read rule (sender, recipient or a staff role). The text conversion strips tags, then "decodes" entities with replace(/&/g, \'&\') and similar lines that change nothing.',
            excerpts: [
              snip(t, REFETCH, /const allowed =/, 0, 4, 'Who may re-read'),
              snip(t, REFETCH, /\.replace\(\/&nbsp;\/g, ' '\)/, 0, 5, 'Entity "decoding" that does nothing'),
            ],
          },
          table: { title: 'Email Log after the re-read', columns: [['subject', 'Subject'], ['recipient_email', 'To'], ['body_text', 'Saved text']], rows: [saved], highlight: ['body_text'] },
          where: `${REFETCH}:${lineNo(t, REFETCH, /\.replace\(\/&nbsp;\/g/)}`,
          related: 'NEW-SEND-6 (no-op escape/decode helpers)',
          note: 'Lab: Resend is blocked; its answer is a stand-in returned only inside this case.',
        });
      },
    },
    // ------------------------------------------------------------------ Home Depot SFI
    {
      id: 'W21', area: 'Home Depot SFI orders', appPath: '/hd-integration',
      title: 'Home Depot SFI order status: the key is enforced, but a normal status message is refused and the material order is never updated',
      plain: 'Home Depot posts SFI order status (e.g. SHIPPED) as XML. Without the key it is refused (correct). With the key, a normal message is refused as "Missing HDOrderID or CompassOrderID" because the XML reader nests it one level too deep. Even once parsing works, the mapped statuses (Shipped, Delivered...) do not fit the material order\'s status list (Incomplete / Complete) and the THD order number field does not exist.',
      why: 'Purchasing never sees Home Depot\'s order number or shipping status; materials look "Incomplete" while they are on the truck.',
      see: 'HD Integration Log: "Failed — Missing HDOrderID or CompassOrderID"; the material order is unchanged.',
      impact: 'Purchasing never sees Home Depot’s order number or shipping status; materials look "Incomplete" while they are on the truck.',
      reproduce: [
        '(developer) POST a normal SFI order status XML (SHIPPED) to hdSfiStatus without the HD key: refused (correct).',
        '(developer) POST it with the key: Failure "Missing HDOrderID or CompassOrderID".',
        'HD Integration Log: Failed. The material order is unchanged.',
      ],
      register: ['NEW-OPS-2'],
      async run(t) {
        const q = await newQuote(t, { booking_id: 'HDLAB0001' });
        const mo = await t.svc().MaterialOrder.create({ quote_id: q.id, status: 'Incomplete' });
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<MI_SFIOrderCreateStatus_oa_OB><Header><OrderID>HDORD-LAB-1</OrderID></Header><Body><SFIOrder><HDOrderID>HDORD-LAB-1</HDOrderID><CompassOrderID>${mo.id}</CompassOrderID><THDOrderNumber>THD-555-0101</THDOrderNumber><Status>SHIPPED</Status><StatusDate>${day(-1)}T15:00:00Z</StatusDate></SFIOrder></Body></MI_SFIOrderCreateStatus_oa_OB>`;
        const noKey = await postHd(t, 'hdSfiStatus', xml, { key: null, ip: '203.0.113.21' });
        const wrong = await postHd(t, 'hdSfiStatus', xml, { key: 'wrong-key', ip: '203.0.113.21' });
        const withKey = await postHd(t, 'hdSfiStatus', xml, { ip: '203.0.113.21' });
        const after = await t.get('MaterialOrder', mo.id);
        const logs = await t.all('HDIntegrationLog');
        const updated = after.status !== 'Incomplete' || !!after.thd_order_number;
        return t.result({
          result: noKey.status === 401 && wrong.status === 401 && !updated ? t.YES : t.NO,
          steps: [
            `A fake material order (status Incomplete) on job TC-20261001-0001, Home Depot lead HDLAB0001. A lab-only HD API key is configured.`,
            `A normal SFI status XML (root MI_SFIOrderCreateStatus_oa_OB, Header + Body/SFIOrder, CompassOrderID = the order id, Status SHIPPED, THD order THD-555-0101) is posted with no key, a wrong key and the right key.`,
          ],
          expected: 'No/wrong key refused (401). Right key: the order records SHIPPED and THD-555-0101.',
          observed: `No key: HTTP ${noKey.status}. Wrong key: HTTP ${wrong.status}. Right key: HTTP ${withKey.status}, reply ${ack(withKey)}. Order now: status "${after.status}", THD number ${after.thd_order_number || 'none'}. Integration log: ${logs.map((l) => `${l.processing_status}${l.error_message ? ` (${l.error_message})` : ''}`).join(', ')}.`,
          code: {
            says: 'parseXml stores the document under its root tag although the parsed node already contains that tag (Root -> Root -> Body), so Body/SFIOrder are not found and every field reads empty. The intended update writes "Shipped" etc. into MaterialOrder.status, whose allowed values are Incomplete / Complete, and thd_order_number / status_updated_at, which the entity does not define.',
            excerpts: [
              snip(t, SFI_STATUS, /const root = parsed\['MI_SFIOrderCreateStatus_oa_OB'\]/, 0, 3, 'Looks for Body one level too high'),
              snip(t, SFI_STATUS, /if \(thdOrderNumber\) updatePayload\['thd_order_number'\]/, 0, 4, 'Intended update'),
              snip(t, MO, /"status": \{/, 0, 7, 'MaterialOrder status: Incomplete / Complete only'),
            ],
          },
          table: { title: 'Material order after the keyed message', columns: [['status', 'Status'], ['thd_order_number', 'THD order #']], rows: [{ status: after.status, thd_order_number: after.thd_order_number || '(none)' }], highlight: ['status', 'thd_order_number'] },
          where: `${HDXML}:${lineNo(t, HDXML, /const rootMatch = clean\.match/)}; ${SFI_STATUS}:${lineNo(t, SFI_STATUS, /const root = parsed/)}; ${MO}:${lineNo(t, MO, /"status": \{/)}`,
          related: 'NEW-OPS-2 (the status/field mismatch is New).',
        });
      },
    },
    {
      id: 'W22', area: 'Home Depot SFI orders', appPath: '/hd-integration',
      title: 'Home Depot survey questions: a normal questionnaire message is refused as "No Question elements found"; nothing is stored',
      plain: 'Home Depot sends its customer-survey questions as XML. The key check works. A normal message with two questions is refused because of the same XML nesting fault, so the app never gets Home Depot\'s current survey.',
      why: 'Surveys sent to customers may use outdated or missing Home Depot questions.',
      see: 'HD Integration Log: the questionnaire shows "Failed — No Question elements found in payload".',
      impact: 'Surveys sent to customers may use outdated or missing Home Depot questions, because Home Depot’s question list is never accepted.',
      reproduce: [
        '(developer) POST a questionnaire XML with two Question elements to hdSurveyQuestionnaires with the HD key.',
        'Reply: Failure "No Question elements found in payload".',
        'HD Integration Log: Failed; no questions stored.',
      ],
      register: ['NEW-OPS-2'],
      async run(t) {
        const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<MI_SurveyQuestionnaireSAM_oa_OB><Header><Sender>HD</Sender></Header><Body><Questions>'
          + '<Question><QuestionID>HDQ-LAB-1</QuestionID><QuestionText>How satisfied were you with the installer?</QuestionText><QuestionType>Rating</QuestionType><Answers><Answer><AnswerID>A1</AnswerID><AnswerText>Very satisfied</AnswerText></Answer></Answers></Question>'
          + '<Question><QuestionID>HDQ-LAB-2</QuestionID><QuestionText>Was the site left clean?</QuestionText><QuestionType>YesNo</QuestionType></Question>'
          + '</Questions></Body></MI_SurveyQuestionnaireSAM_oa_OB>';
        const wrong = await postHd(t, 'hdSurveyQuestionnaires', xml, { key: 'wrong-key', ip: '203.0.113.22' });
        const withKey = await postHd(t, 'hdSurveyQuestionnaires', xml, { ip: '203.0.113.22' });
        const qs = await t.all('HDSurveyQuestion');
        const logs = await t.all('HDIntegrationLog');
        return t.result({
          result: wrong.status === 401 && qs.length === 0 ? t.YES : t.NO,
          steps: ['A normal survey questionnaire XML with two questions (HDQ-LAB-1 with one answer, HDQ-LAB-2) is posted with a wrong key, then with the lab HD key.'],
          expected: 'Wrong key refused; right key: two survey questions stored.',
          observed: `Wrong key: HTTP ${wrong.status}. Right key: HTTP ${withKey.status}, reply ${ack(withKey)}. Survey questions stored: ${qs.length}. Integration log: ${logs.map((l) => `${l.processing_status}${l.error_message ? ` (${l.error_message})` : ''}`).join(', ')}.`,
          code: {
            says: 'Same parser result (Root -> Root -> Body): body falls back to the outer object, which has no Question or Questions, so the message is refused.',
            excerpts: [snip(t, SURVEY, /const root = parsed\['MI_SurveyQuestionnaireSAM_oa_OB'\]/, 0, 2, 'Body not found'), snip(t, SURVEY, /let rawQuestions = body\['Question'\]/, 0, 0, 'No questions found')],
          },
          where: `${SURVEY}:${lineNo(t, SURVEY, /let rawQuestions = body/)}`,
          related: 'NEW-OPS-2',
        });
      },
    },
    {
      id: 'W23', area: 'Home Depot SFI orders', appPath: '/hd-integration',
      title: 'Sending an SFI order to Home Depot: no login needed, the XML is not escaped, and Home Depot\'s own key is sent to whatever URL is configured',
      plain: 'hdSfiOrderOutbound (no caller yet) waits when its interface is not configured (correct). Once active, anyone on the internet who knows the app’s address can trigger it, no login needed. Customer and material text is pasted into the XML, so "PAT & SONS" and a description with tags make invalid or altered XML. The Authorization header carries the HD_API_Key secret to the configured endpoint.',
      why: 'Home Depot would reject (or misread) orders; anyone on the internet can push orders, no login needed; the key Home Depot uses to call us goes to an editable URL.',
      see: 'HD Integration Log: an outbound SFI order logged as Processed with the unescaped XML.',
      impact: 'Once switched on, Home Depot would reject or misread orders whose names contain "&" or tags, anyone on the internet could push orders, no login needed, and Home Depot’s key is sent to whatever URL is configured.',
      reproduce: [
        '(developer) Configure the SFI outbound interface as active with an endpoint URL.',
        '(developer) Without logging in, call hdSfiOrderOutbound for an order of customer "PAT & SONS".',
        'HD Integration Log: the outbound order is logged Processed; its XML contains the raw "&" (invalid XML).',
        'The request to the endpoint carries the HD API key in its Authorization header.',
      ],
      register: ['NEW-OPS-3', 'NEW-EXT-7'],
      async run(t) {
        const q = await newQuote(t, { customer_name: 'PAT & SONS EXAMPLE', booking_id: 'HDLAB0001' });
        const mo = await t.svc().MaterialOrder.create({ quote_id: q.id, status: 'Incomplete' });
        await t.svc().MaterialLineItem.create({ quote_id: q.id, material_order_id: mo.id, material: 'Vanity 36"', sku: '1000123456', quantity: 1, unit_price: 499, description: 'White vanity</Description><UnitPrice>0.01</UnitPrice><Description>', vendor_name: 'TEST VENDOR' });
        const queued = await t.call('hdSfiOrderOutbound', { order_id: mo.id });
        await t.svc().HDIntegrationConfig.create({ interface_name: 'MI_SFIOrderCreate_oa_IB', endpoint_url: 'https://sfi.homedepot.example.test/order', is_active: true, max_retries: 1, retry_delay_seconds: 1, timeout_seconds: 5 });
        const env = t.platform.env;
        env.setSecret('HD_API_Key', HD_KEY);
        const n0 = fetchMark(t);
        let sent;
        try { sent = await t.call('hdSfiOrderOutbound', { order_id: mo.id }); } finally { env.setSecret('HD_API_Key', undefined); }
        const req = fetchesSince(t, n0, /sfi\.homedepot\.example\.test/)[0] || {};
        const xml = String(req.body || '');
        const bareAmp = /&(?!amp;|lt;|gt;|quot;|apos;|#)/.test(xml);
        const prices = (xml.match(/<UnitPrice>/g) || []).length;
        const keySent = String(req.headers?.authorization || '') === `Bearer ${HD_KEY}`;
        const problem = sent.status === 200 && (bareAmp || prices > 1);
        return t.result({
          result: queued.json?.status === 'queued' && problem ? t.YES : t.NO,
          steps: [
            'A fake job for "PAT & SONS EXAMPLE" with a material order and one line whose description contains "</Description><UnitPrice>0.01</UnitPrice><Description>".',
            'hdSfiOrderOutbound is called with no login while no interface config exists.',
            'An active config pointing at https://sfi.homedepot.example.test/order is added (admins can edit it in the app); a lab HD key is set; the call is repeated with no login.',
          ],
          expected: 'Login (or system) required; customer and material text XML-escaped; one UnitPrice per line; credentials meant for this endpoint only.',
          observed: `Not configured: ${JSON.stringify({ status: queued.json?.status })}. Active: HTTP ${sent.status}, status "${sent.json?.status}". Posted XML: unescaped "&" ${bareAmp}; <UnitPrice> tags ${prices} for 1 line; customer ${(xml.match(/<CustomerName>[^<]*<\/CustomerName>/) || ['-'])[0]}. Authorization header carries the HD_API_Key value: ${keySent}.`,
          code: {
            says: 'No auth check at all. buildSfiOrderXml pastes values into the tags (buildXml from hdXmlUtils, which escapes values, is imported but not used). The request sends "Bearer " + HD_API_Key, the same secret validateApiKey accepts from Home Depot, to config.endpoint_url.',
            excerpts: [
              snip(t, SFI_OUT, /const body = await req\.json\(\);/, 0, 4, 'No login check'),
              snip(t, SFI_OUT, /'Authorization': `Bearer \$\{Deno\.env\.get\('HD_API_Key'\)/, 2, 2, 'Our inbound key sent to the configured URL'),
              snip(t, SFI_OUT, /<CustomerName>\$\{quote\?\.customer_name/, 0, 1, 'Unescaped values'),
            ],
          },
          where: `${SFI_OUT}:${lineNo(t, SFI_OUT, /<CustomerName>/)}; ${SFI_OUT}:${lineNo(t, SFI_OUT, /'Authorization'/)}`,
          related: 'NEW-OPS-3, NEW-EXT-7. No caller in src.',
          note: 'Lab: the Home Depot endpoint is blocked and answers 200 with an empty body.',
        });
      },
    },
    {
      id: 'W24', area: 'Customer survey (VOC)', appPath: '/voc-response/1',
      title: 'A survey approval that fails (no customer email) leaves the job "approved": after the email is added, every retry says "already responded" and no survey goes out',
      plain: 'When the PM approves the survey, the job is marked "approved" before the survey email is sent. If sending fails, for example because the job has no customer email yet, the job stays "approved". Fixing the email and clicking the PM link again only gets "already responded".',
      why: 'The customer never gets the survey, and nobody is told it was not sent.',
      see: 'The VOC page says "already responded"; Email Logs have no "How did we do?" email to the customer; the job’s VOC status is "approved".',
      impact: 'Customers on jobs whose first survey send failed are never surveyed, so satisfaction scores (and Home Depot’s VOC numbers) miss them, with no error shown to the PM or staff.',
      reproduce: [
        'A finished job with no customer email; request a VOC review.',
        'The PM clicks Yes in the request email (/voc-response/<job id>?response=approved): error "Customer email not available".',
        'Add the customer’s email on the job.',
        'Click the PM’s Yes link again: "already responded"; Email Logs show no survey to the customer.',
      ],
      register: ['NEW-OPS-9'],
      async run(t) {
        const q = await newQuote(t, { customer_email: null, voc_review_status: 'requested' });
        const m = await t.mark();
        const first = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const mid = await t.get('Quote', q.id);
        await t.svc().Quote.update(q.id, { customer_email: 'pat.example@example.test' });
        const retry = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
        const after = await t.get('Quote', q.id);
        const toCust = ((await t.since(m)).emails || []).filter((e) => toList(e.to).includes('pat.example@example.test'));
        const stuck = first.status >= 400 && mid.voc_review_status === 'approved' && retry.json?.error === 'already_responded' && toCust.length === 0;
        return t.result({
          result: stuck ? t.YES : t.NO,
          steps: [
            'A fake finished job for PAT EXAMPLE with no customer email; VOC status "requested".',
            'The PM approves (processVocResponse, response "approved", no login, as the VOC page does).',
            'The customer’s email pat.example@example.test is added to the job; the PM approves again.',
          ],
          expected: 'The first attempt fails without changing the job (or marks it failed), and the retry sends the survey to pat.example@example.test.',
          observed: `First: HTTP ${first.status} "${first.json?.error || ''}"; VOC status then "${mid.voc_review_status}". Retry: HTTP ${retry.status} "${retry.json?.error || retry.json?.message || ''}"; VOC status "${after.voc_review_status}". Survey emails to the customer: ${toCust.length}.`,
          code: {
            says: 'The quote is updated to the PM’s answer first; only then does the code check for a customer email and send. Any later call returns already_responded.',
            excerpts: [snip(t, VOCRESP, /Idempotency: if already approved/, 0, 3, 'Retry blocked once the status is set'), snip(t, VOCRESP, /Update PM response on the quote/, 0, 9, 'Status saved before the send can fail')],
          },
          where: `${VOCRESP}:${lineNo(t, VOCRESP, /Update PM response on the quote/)}`,
          related: 'NEW-OPS-9; S25 (no token on the link, W06).',
        });
      },
    },
    {
      id: 'W25', area: 'Home Depot SFI orders', appPath: '/hd-integration',
      title: 'The Home Depot XML reader decodes "&amp;lt;" twice: text meant as "&lt;b&gt;" arrives as a real "<b>" tag',
      plain: 'When Home Depot sends text that itself contains an escaped character (for example a note reading "&lt;b&gt;", sent as "&amp;lt;b&amp;gt;"), the XML reader turns "&amp;" into "&" first and then decodes the result again, so the note becomes "<b>".',
      why: 'Home Depot text (customer notes, names) can change meaning, and text that was safe can turn into HTML tags when shown in the app.',
      see: 'HD Integration Log / the lead’s notes: "Use <b> here" where Home Depot sent "Use &lt;b&gt; here".',
      impact: 'Customer notes and names from Home Depot can be altered on the way in, and characters Home Depot escaped can turn into live HTML tags in the app (a small injection risk). Dormant today, since normal messages are refused (W12), but it applies once that is fixed.',
      reproduce: [
        '(developer) Take a Home Depot XML message whose note element contains "Use code &amp;lt;b&amp;gt; here &amp;amp; there".',
        '(developer) Parse it with parseXml from base44/shared/hdXmlUtils.ts (the reader every HD endpoint uses).',
        'The note comes out as "Use code <b> here &amp; there": the "&lt;b&gt;" part is decoded twice into a real tag.',
      ],
      register: ['NEW-G3-4'],
      async run(t) {
        const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo/', HDXML);
        const { parseXml } = await import(pathToFileURL(lib).href);
        const xml = '<MI_LeadStatus_oa_OB><Header/><Body><Lead><HDLeadID>HD-LAB-0001</HDLeadID><Notes>Use code &amp;lt;b&amp;gt; here &amp;amp; there</Notes></Lead></Body></MI_LeadStatus_oa_OB>';
        const parsed = parseXml(xml);
        const find = (o, k) => { if (!o || typeof o !== 'object') return undefined; if (k in o) return o[k]; for (const v of Object.values(o)) { const r = find(v, k); if (r !== undefined) return r; } return undefined; };
        const notes = String(find(parsed, 'Notes'));
        const want = 'Use code &lt;b&gt; here &amp; there';
        return t.result({
          result: notes !== want && notes.includes('<b>') ? t.YES : t.NO,
          steps: [
            `A Home Depot style message with <Notes>Use code &amp;lt;b&amp;gt; here &amp;amp; there</Notes> (the literal text "Use code &lt;b&gt; here &amp; there", correctly escaped once for XML).`,
            'The app’s own parseXml (base44/shared/hdXmlUtils.ts) reads it; the Notes value is compared with what Home Depot meant.',
          ],
          expected: `Notes = "${want}".`,
          observed: `Notes = "${notes}".`,
          code: {
            says: '"&amp;" is replaced first, which creates new "&lt;" / "&gt;" / "&amp;" sequences that the next replacements decode again.',
            excerpts: [snip(t, HDXML, /function decodeXmlEntities/, 0, 8, '&amp; decoded first')],
          },
          where: `${HDXML}:${lineNo(t, HDXML, /function decodeXmlEntities/)}`,
          related: 'NEW-G3-4; NEW-OPS-2 (normal messages are refused before this matters, W12/W21/W22).',
          note: 'Runs the shared parser directly (pure code, no database), because every HD endpoint refuses normal messages first (NEW-OPS-2).',
        });
      },
    },
    {
      id: 'W26', area: 'Emergency kill switch',
      title: 'With the emergency kill switch armed, the general email sender stops, but support-ticket emails and the customer survey still go out',
      plain: 'Admins can arm an emergency kill switch to stop all outgoing messages during an incident. Only a few senders check it. The general email sender refuses (correct); the support-ticket notifier and the customer survey sender ignore it and send anyway.',
      why: 'During an incident (a bug mailing customers, a leaked account) the owner arms the switch expecting silence, but customer emails keep leaving.',
      see: 'Security settings show the kill switch armed; Email Logs still show "How did we do?" to the customer and a support-ticket email after it was armed.',
      impact: 'When the owner arms the kill switch during an incident, customer-facing emails (and, per the review, AI calls, sale notices and follow-ups) keep going out. The emergency stop does not stop the system.',
      reproduce: [
        'Log in as admin and arm the emergency kill switch (Security settings; (developer) setEmergencyKillSwitch with armed true).',
        '(developer) Call sendEmail as admin with a test message: refused with "kill switch armed" (correct).',
        '(developer) Without logging in call notifySupportRequest with a test message: a support email is sent.',
        'Open /voc-response/<job id>?response=approved for a finished job: the customer gets the survey.',
        'Disarm the kill switch afterwards.',
      ],
      register: ['S17'],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const q = await newQuote(t, { voc_review_status: 'requested' });
        const arm = await t.callAs(ADMIN, 'setEmergencyKillSwitch', { armed: true, reason: 'lab test: incident drill' }, 'admin');
        try {
          const n0 = fetchMark(t);
          const m = await t.mark();
          const general = await withResendKey(t, () => t.callAs(ADMIN, 'sendEmail', { to: 'pat.example@example.test', subject: 'Lab kill switch check', body: 'Test' }, 'admin'));
          const generalSends = resendSends(t, n0).length;
          const m1 = await t.mark();
          const support = await withResendKey(t, () => t.call('notifySupportRequest', { message: 'Lab: printer offline', user_name: 'Test Rep One', user_email: 'rep1@example.com', type: 'direct', category: 'it' }));
          const supportMails = ((await t.since(m1)).emails || []).filter((e) => toList(e.to).length);
          const m2 = await t.mark();
          const voc = await withResendKey(t, () => t.call('processVocResponse', { quote_id: q.id, response: 'approved' }));
          const vocMails = ((await t.since(m2)).emails || []).filter((e) => toList(e.to).includes('pat.example@example.test'));
          const leaked = supportMails.length + vocMails.length;
          return t.result({
            result: general.status === 423 && leaked > 0 ? t.YES : (general.status !== 423 ? t.INFO : t.NO),
            steps: [
              `${ADMIN} arms the emergency kill switch (setEmergencyKillSwitch, armed true).`,
              'sendEmail (the general sender, which checks the switch) is asked to email pat.example@example.test.',
              'notifySupportRequest is called with no login (a support request), then processVocResponse approves the survey of a finished job (as the PM link does).',
              'All sending is blocked and recorded in the lab; the switch is disarmed at the end.',
            ],
            expected: 'Every sender refuses while the switch is armed: no emails at all.',
            observed: `Arm: HTTP ${arm.status}. sendEmail: HTTP ${general.status} "${general.json?.error || ''}", sends ${generalSends}. Support request: HTTP ${support.status}, emails ${supportMails.length} (${supportMails.map((e) => `"${e.subject}"`).join(', ')}). Survey: HTTP ${voc.status}, emails to the customer ${vocMails.length} (${vocMails.map((e) => `"${e.subject}"`).join(', ')}).`,
            code: {
              says: 'sendEmail calls isKillSwitchArmed first and returns 423. notifySupportRequest and processVocResponse never call it; the kill-switch file itself says each function has to opt in.',
              excerpts: [snip(t, SENDEMAIL, /if \(await isKillSwitchArmed\(base44\)\)/, 1, 3, 'sendEmail: checks the switch'), snip(t, KILL, /Automated backend functions SHOULD consult/, 0, 3, 'Opt-in per function'), snip(t, VOCRESP, /const RESEND_API_KEY = Deno\.env\.get/, 0, 1, 'Survey sender: no kill-switch check')],
            },
            table: { title: 'Senders while armed', columns: [['sender', 'Sender'], ['status', 'HTTP'], ['sent', 'Emails sent']], rows: [{ sender: 'sendEmail', status: general.status, sent: generalSends }, { sender: 'notifySupportRequest', status: support.status, sent: supportMails.length }, { sender: 'processVocResponse (customer survey)', status: voc.status, sent: vocMails.length }], highlight: ['sent'] },
            where: `${KILL}:${lineNo(t, KILL, /export async function isKillSwitchArmed/)}; ${SUPPORT}; ${VOCRESP}`,
            related: 'S17; TC6 (fails open, W27).',
          });
        } finally {
          await t.callAs(ADMIN, 'setEmergencyKillSwitch', { armed: false }, 'admin');
          for (const r of await t.svc().SecuritySettings.filter({ setting_key: 'emergency_kill_switch' })) await t.svc().SecuritySettings.delete(r.id);
        }
      },
    },
    {
      id: 'W27', area: 'Emergency kill switch',
      title: 'A kill-switch setting that cannot be read counts as "not armed": email keeps going out',
      plain: 'The kill switch is stored as a small text record. If that text cannot be read (damaged, half-written, or the read fails), the code treats the switch as off. Here the record says armed but is cut short, and the general email sender sends.',
      why: 'An emergency stop should fail closed: when in doubt, stop. This one fails open, so an incident can continue unnoticed.',
      see: 'Security settings: the kill switch record says armed; Email Logs still show the email sent.',
      impact: 'If the kill-switch record is damaged or cannot be read during an incident, every sender that checks it carries on sending, the opposite of what an emergency stop is for.',
      reproduce: [
        '(developer) Save the SecuritySettings record emergency_kill_switch with a damaged value such as {"armed": true, "reason": "incident (cut off).',
        '(developer) As admin call sendEmail with a test message to an @example.test address.',
        'The email is sent (HTTP 200) although the record says armed.',
        'Delete or repair the record afterwards.',
      ],
      register: ['TC6'],
      async run(t) {
        await t.user(ADMIN, 'admin');
        const rec = await t.svc().SecuritySettings.create({ setting_key: 'emergency_kill_switch', setting_value: '{"armed": true, "reason": "incident', description: 'lab: damaged kill switch record' });
        try {
          const n0 = fetchMark(t);
          const res = await withResendKey(t, () => t.callAs(ADMIN, 'sendEmail', { to: 'pat.example@example.test', subject: 'Lab kill switch read check', body: 'Test' }, 'admin'));
          const sends = resendSends(t, n0);
          return t.result({
            result: res.status !== 423 && sends.length > 0 ? t.YES : t.NO,
            steps: [
              'The kill switch record is saved armed but cut short: {"armed": true, "reason": "incident (not valid JSON, as a damaged or half-written value would be).',
              `${ADMIN} asks sendEmail (which checks the kill switch) to email pat.example@example.test. Sending is blocked and recorded in the lab.`,
            ],
            expected: 'The send is refused: a kill switch that cannot be read is treated as armed.',
            observed: `sendEmail: HTTP ${res.status} ${res.json?.error ? `"${res.json.error}"` : ''}; sends to the mail provider ${sends.length} (${sendsLine(sends)}).`,
            code: {
              says: 'Any error while reading or parsing the record is caught and returns armed: false, with a comment saying this is deliberate.',
              excerpts: [snip(t, KILL, /export async function getKillSwitchState/, 0, 16, 'Fails open on any error')],
            },
            where: `${KILL}:${lineNo(t, KILL, /Fail open/)}`,
            related: 'TC6; S17 (W26).',
            note: 'The same fail-open applies when the database read itself fails; the lab simulates the failure with an unreadable value, the simplest deterministic trigger.',
          });
        } finally {
          await t.svc().SecuritySettings.delete(rec.id);
        }
      },
    },
  ],
};
