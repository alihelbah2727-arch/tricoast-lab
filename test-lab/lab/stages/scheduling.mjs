// Stage 5: Scheduling. Test cases run the app's real backend functions on fake
// data in the local test database. See lab/kit.mjs for the helpers.
//
// Dates: every date below is computed at run time, relative to today, in the
// lab server's own time zone (America/Toronto on this machine). Each case says
// which zone the app code computes its dates in.

const READY = 'base44/functions/checkSchedulingReadiness/entry.ts';
const MATDONE = 'base44/functions/notifySchedulingIfMaterialsComplete/entry.ts';
const FLAG = 'base44/functions/flagSchedulingScopeChange/entry.ts';
const UNSENT = 'base44/functions/alertUnsentTradeScopes/entry.ts';
const JOBSTART = 'base44/functions/notifyJobStartDate/entry.ts';
const DUE = 'base44/functions/notifyUpcomingTaskDue/entry.ts';
const TASKLIB = 'base44/shared/taskAssigneeEmail.ts';
const RESCHED = 'base44/functions/rescheduleContractorTasks/entry.ts';
const GANTT = 'src/components/scheduling/GanttTradeBars.jsx';
const TIMEOFF = 'base44/functions/syncTimeOffToRepCapacity/entry.ts';
const NOTIF = 'base44/entities/Notification.jsonc';
const BELL = 'src/components/NotificationBell.jsx';
const QUEUE = 'base44/shared/emailQueue.ts';

// ---- Small helpers for this stage (not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
/** YYYY-MM-DD of today + n days, in the lab server's local zone. */
function ymd(n = 0) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dow = (s) => DAYS[new Date(s + 'T12:00:00').getDay()];
const longDate = (s) => new Date(s + 'T12:00:00').toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
/** Days from today to the first `weekday` (0=Sun) that is at least `min` days ahead. */
function daysToNext(weekday, min) {
  for (let n = min; n < min + 7; n++) if (new Date(ymd(n) + 'T12:00:00').getDay() === weekday) return n;
  return min;
}

/** The staff this stage needs (created in every case so recipient lists are the same every run). */
async function staff(t) {
  await t.user('sched1@example.com', 'scheduling', { full_name: 'Test Scheduler', assigned_districts: ['Durham'] });
  await t.user('admin1@example.com', 'admin', { full_name: 'Test Admin' });
  await t.user('po1@example.com', 'po_orderer', { full_name: 'Test Purchasing' });
  await t.user('fin1@example.com', 'finance', { full_name: 'Test Finance' });
}

/**
 * The lab runs with no Resend key, and some functions silently skip their email
 * when it is missing. On live the key exists, so for one call we give a
 * placeholder key. Sending stays blocked and recorded as usual.
 */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** A fake quote for PAT EXAMPLE (store 7001, rep1, district Durham). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', district: 'Durham', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

/** A sold quote with everything scheduling needs: deposit verified, signed, a scope line, a photo. */
async function readyJob(t, extra = {}) {
  const e = t.svc();
  const q = await newQuote(t, { status: 'Sent', customer_signature_date: ymd(-1), ...extra });
  await e.QuoteReport.create({ quote_id: q.id, payment_1_verified: true });
  await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour' });
  await e.QuoteAttachment.create({ quote_id: q.id, file_name: 'site-photo-1.jpg', file_url: 'https://files.example.test/site-photo-1.jpg', attachment_type: 'Photo' });
  return q;
}

/** Sell the quote and fire "Check Scheduling Readiness on Sold" (its condition: status changed and is Sold). */
async function sell(t, q) {
  const sold = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: ymd(0) });
  const f = await t.fire('Check Scheduling Readiness on Sold', { entity_id: q.id, data: sold, old_data: q, type: 'update' });
  return { sold, run: f.runs[0] || {} };
}
const notifsOf = async (t, qid) => (await t.all('Notification')).filter((n) => n.quote_id === qid);
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const recips = (sent) => [...new Set((sent || []).flatMap((m) => toList(m.to)))].join(', ') || '(none)';

export default {
  key: 'scheduling', order: 5, name: 'Scheduling',
  blurb: 'After a sale, the app checks the job is ready to schedule, books trade start dates and crew tasks, tells purchasing and subcontractors, and warns scheduling about scope changes and unsent trade scopes.',
  appPath: '/scheduling',
  cases: [
    {
      id: 'S01', area: 'Ready to schedule', title: 'A sold job with everything in place: the "ready to schedule" notice goes to an address no scheduler can see',
      plain: 'When a job is sold with the deposit verified, contract signed, scope lines and photos in place, the app marks it ready and posts a notice for the scheduling team. The notice is addressed to the word "scheduling", not to any person, so it never appears in a scheduler\'s notification bell.',
      why: 'This notice is how scheduling learns a job can be booked. If schedulers never see it, ready jobs wait until a scheduler happens to check the job.',
      see: 'Sign in as a scheduler: the bell shows nothing for this job. Sign in as an admin: Payment Alerts lists it.',
      impact: 'Schedulers are never told in the app that a sold job is ready to book, so ready jobs sit until a scheduler happens to check and installs start later than they could. Only admins see the notice.',
      reproduce: [
        'Log in as admin. Open a quote with Payment 1 verified, contract signed, at least one scope line and one site photo.',
        'Mark it Sold and save; wait a few seconds for the "Check Scheduling Readiness on Sold" automation.',
        'Log in as a scheduling user: the notification bell has no "ready to schedule" notice for the job.',
        'Log in as admin and open Payment Alerts: the notice is there, addressed to "scheduling".',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await staff(t);
        const q = await readyJob(t);
        const wf = t.workflow('Check Scheduling Readiness on Sold');
        const { run } = await sell(t, q);
        const after = await t.get('Quote', q.id);
        const notes = await notifsOf(t, q.id);
        const users = (await t.all('User')).filter((u) => /@example\.com$/.test(u.email));
        // The Notification read rule (entity file): own user_email, or role admin.
        const canSee = (u, n) => n.user_email === u.email || u.role === 'admin';
        const ready = notes.find((n) => /ready to schedule/.test(n.message));
        const sched = users.find((u) => u.role === 'scheduling');
        const seenBy = ready ? users.filter((u) => canSee(u, ready)).map((u) => `${u.email} (${u.role})`) : [];
        const broken = after?.scheduling_ready === true && ready && ready.user_email === 'scheduling' && !canSee(sched, ready);
        return t.result({
          result: broken ? t.YES : t.NO,
          steps: [
            'A fake quote for PAT EXAMPLE: Payment 1 verified, contract signed yesterday, one scope line, one site photo.',
            `The quote is marked Sold; "${wf.name}" fires (its condition applies: status changed to Sold), calling ${run.function_name} with no login.`,
            'The test then checks who can read the notice, using the Notification read rule in the entity file (own email, or admin).',
          ],
          expected: 'The job is marked ready and the scheduler (sched1@example.com) gets a notice they can see.',
          observed: `${run.function_name} answered HTTP ${run.status}, is_ready = ${run.json?.is_ready}. Quote scheduling_ready = ${after?.scheduling_ready}. Notice created for user_email "${ready?.user_email ?? '(none)'}": "${ready?.message ?? ''}". Readable by: ${seenBy.join(', ') || 'nobody'}. The scheduler sched1@example.com cannot read it (the bell only asks for notices addressed to the signed-in user's own email).`,
          code: {
            says: 'The readiness checks are right. But the ready notice is saved with user_email "scheduling" (a role name, used as if it were a broadcast). Notifications can only be read by the person whose email is on them, or by an admin, and the bell asks only for the signed-in user\'s email. So schedulers never see it; only admins see it on the Payment Alerts / Financial Operations pages.',
            excerpts: [
              snip(t, READY, /user_email: 'scheduling'/, 3, 6, 'Ready notice addressed to "scheduling"'),
              snip(t, NOTIF, /"rls"/, 0, 12, 'Who may read a notification'),
              snip(t, BELL, /Notification\.filter\(/, 1, 5, 'The bell asks only for the user\'s own email'),
            ],
          },
          table: {
            title: 'Notifications for this job',
            columns: [['user_email', 'Addressed to'], ['type', 'Type'], ['message', 'Message']],
            rows: notes, highlight: ['user_email'],
          },
          where: `${READY}:${lineNo(t, READY, /user_email: 'scheduling'/)}; ${NOTIF}; ${BELL}:${lineNo(t, BELL, /Notification\.filter\(/)}`,
          related: broken ? 'New.' : 'No issue.',
          note: 'Readability is worked out from the entity\'s read rule, which Base44 enforces; the lab does not render the bell.',
          evidence: { checks: run.json?.checks, missing: run.json?.missing },
        });
      },
    },
    {
      id: 'S02', area: 'Ready to schedule', title: 'A job sold without a deposit or signature is held back and the rep is told what is missing',
      plain: 'When a job is sold but the deposit is not verified and the contract is not signed, the app should mark it not ready and tell the sales rep exactly what is missing.',
      why: 'Crews must not be booked before the deposit is in and the contract is signed.',
      see: 'The rep\'s notification bell shows "missing: payment 1 verified, signed contract". The job is not marked ready on the Scheduling page.',
      impact: 'If this regressed, crews could be booked for jobs with no deposit or signed contract, and the rep would not know what to chase. Here it works: the job is held and the rep is told what is missing.',
      reproduce: [
        'Log in as admin. Open a quote with a scope line and a site photo but no verified deposit and no customer signature.',
        'Mark it Sold and save; wait for the readiness automation.',
        'Log in as the job\'s rep: the bell says the job is missing "payment 1 verified, signed contract".',
        'Open the Scheduling page: the job is not marked ready.',
      ],
      register: [],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await newQuote(t);
        await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour' });
        await e.QuoteAttachment.create({ quote_id: q.id, file_name: 'site-photo-1.jpg', file_url: 'https://files.example.test/site-photo-1.jpg', attachment_type: 'Photo' });
        const { run } = await sell(t, q);
        const after = await t.get('Quote', q.id);
        const notes = await notifsOf(t, q.id);
        const ok = after?.scheduling_ready === false && /payment 1 verified/.test(after?.scheduling_ready_missing || '') && /signed contract/.test(after?.scheduling_ready_missing || '')
          && notes.length === 1 && notes[0].user_email === 'rep1@example.com';
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'A fake quote with a scope line and a site photo, but no verified deposit and no signature.',
            'The quote is marked Sold; "Check Scheduling Readiness on Sold" fires (condition applies), no login.',
          ],
          expected: 'Not ready; missing = payment 1 verified, signed contract; one notice to rep1@example.com.',
          observed: `HTTP ${run.status}. scheduling_ready = ${after?.scheduling_ready}; missing = "${after?.scheduling_ready_missing}". Notices: ${notes.map((n) => `${n.user_email}: "${n.message}"`).join(' | ') || '(none)'}.`,
          code: {
            says: 'The function checks five things (deposit, signature, scope lines, attachments, online material ETAs), saves the result on the quote, and if anything is missing sends the rep a notice listing it.',
            excerpts: [snip(t, READY, /const missing = \[\];/, 0, 14, 'Readiness checks and flag')],
          },
          table: { title: 'Quote readiness fields', columns: [['status', 'Status'], ['scheduling_ready', 'Ready'], ['scheduling_ready_missing', 'Missing']], rows: [after], highlight: ['scheduling_ready_missing'] },
          where: `${READY}:${lineNo(t, READY, /const missing = \[\];/)}`,
          related: ok ? 'No issue.' : 'New.',
        });
      },
    },
    {
      id: 'S03', area: 'Ready to schedule', title: 'Each new photo on a ready job posts another identical "ready to schedule" notice',
      plain: 'Readiness is re-checked every time an attachment is added, changed or deleted. Every re-check of a ready job posts a fresh "ready to schedule" notice, even though nothing changed.',
      why: 'Uploading a batch of site photos floods the notification list with duplicates, and the real alerts get lost.',
      see: 'Payment Alerts (admin) shows the same "ready to schedule" line once per upload.',
      impact: 'Every photo upload on a ready job adds another identical notice, so the notification list fills with duplicates and real alerts are missed. It also costs one automation run (and quote save) per upload.',
      reproduce: [
        'Log in as admin. Take a job that is sold and ready to schedule (deposit verified, signed, scope line, photo).',
        'Open the job\'s attachments and upload three more site photos, one at a time.',
        'Open Payment Alerts: the same "ready to schedule" line appears once per upload.',
      ],
      register: ['D12', 'NEW-WF-2'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await readyJob(t);
        await sell(t, q);
        const wf = t.workflow('Re-check Scheduling Readiness on Attachment Change');
        for (let i = 2; i <= 4; i++) {
          const a = await e.QuoteAttachment.create({ quote_id: q.id, file_name: `site-photo-${i}.jpg`, file_url: `https://files.example.test/site-photo-${i}.jpg`, attachment_type: 'Photo' });
          await t.fire('Re-check Scheduling Readiness on Attachment Change', { entity_id: a.id, data: a, type: 'create' });
        }
        const ready = (await notifsOf(t, q.id)).filter((n) => /ready to schedule/.test(n.message));
        const dup = ready.length > 1;
        return t.result({
          result: dup ? t.YES : t.NO,
          steps: [
            'A fully ready job is marked Sold; the Sold readiness check runs once.',
            `Three more photos are uploaded. For each, "${wf.name}" fires (it has no condition, so it always applies), no login.`,
          ],
          expected: 'One "ready to schedule" notice for the job (nothing new to say after the first).',
          observed: `${ready.length} identical "ready to schedule" notices for ${q.quote_number}.`,
          code: {
            says: 'The function does not look at whether the job was already ready or already announced: every run that finds the job ready creates a new notice. The attachment workflow has no condition, so every upload, edit or delete runs it.',
            excerpts: [snip(t, READY, /if \(isReady\) \{/, 0, 11, 'A new notice on every ready run')],
          },
          table: { title: 'Ready notices', columns: [['created_date', 'Created'], ['user_email', 'To'], ['message', 'Message']], rows: ready, highlight: ['message'] },
          where: `${READY}:${lineNo(t, READY, /if \(isReady\) \{/)}; ${wf.file}`,
          related: dup ? 'D12 (notification on every run; also NEW-WF-1 for the material-line workflow).' : 'No issue.',
          note: 'On live each photo also fires "Flag Scheduling on Drawing/Photo Added" (see S05), which this case does not run.',
        });
      },
    },
    {
      id: 'S04', area: 'Ready to schedule', title: 'Completing the material list marks an unpaid, unsigned job "ready for scheduling"',
      plain: 'A second automation marks a sold job ready for scheduling as soon as every material line has a name, SKU and price. It does not check the deposit or the signature, and it overwrites the "not ready" result of the real readiness check.',
      why: 'The Scheduling page can show a job as ready, and staff are told to book it, before the customer has paid or signed.',
      see: 'Scheduling page: the job shows as ready although its "missing" note still says payment 1 verified, signed contract.',
      impact: 'Scheduling, purchasing and admins are told a job is ready, and the Scheduling page shows it ready, before the customer has paid the deposit or signed. Crews can be booked and materials ordered for a job that may never go ahead.',
      reproduce: [
        'Log in as admin. Mark a quote Sold that has a scope line and a photo but no verified deposit and no signature; it shows not ready.',
        'Add one material line with a name, SKU and price, and save.',
        'Wait for the material automations to run.',
        'Open the Scheduling page: the job now shows ready, while its "missing" note still lists payment 1 verified and signed contract.',
      ],
      register: ['D12'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await newQuote(t);
        await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour' });
        await e.QuoteAttachment.create({ quote_id: q.id, file_name: 'site-photo-1.jpg', file_url: 'https://files.example.test/site-photo-1.jpg', attachment_type: 'Photo' });
        await sell(t, q);
        const mid = await t.get('Quote', q.id);
        const m = await e.MaterialLineItem.create({ quote_id: q.id, material: 'Vanity 30 in', sku: 'SKU-TEST-001', unit_price: 499, quantity: 1, source: 'Stock' });
        // Both workflows fire on the same material event (neither has a condition); the readiness re-check first, then the materials one.
        await t.fire('Re-check Scheduling Readiness on Material ETA Change', { entity_id: m.id, data: m, type: 'create' });
        const mk = await t.mark();
        const f = await withResendKey(t, () => t.fire('Notify Scheduling When Materials Complete', { entity_id: m.id, data: m, type: 'create' }));
        const run = f.runs[0] || {};
        const mails = (await t.since(mk)).emails;
        const after = await t.get('Quote', q.id);
        const notes = (await notifsOf(t, q.id)).filter((n) => /ready for scheduling/.test(n.message));
        const bad = after?.scheduling_ready === true && /payment 1 verified/.test(after?.scheduling_ready_missing || '');
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake sold quote with no verified deposit and no signature; the Sold readiness check marks it not ready.',
            'One material line is added with a name, SKU and price.',
            'Both automations on material lines fire (neither has a condition): "Re-check Scheduling Readiness on Material ETA Change", then "Notify Scheduling When Materials Complete" (no login; a placeholder Resend key is set so its emails are attempted).',
          ],
          expected: 'The job stays not ready until the deposit is verified and the contract signed.',
          observed: `After the Sold check: scheduling_ready = ${mid?.scheduling_ready} (missing "${mid?.scheduling_ready_missing}"). ${run.function_name} answered HTTP ${run.status}: ${JSON.stringify(run.json).slice(0, 160)}. Now scheduling_ready = ${after?.scheduling_ready}, scheduling_notified = ${after?.scheduling_notified}, while missing still says "${after?.scheduling_ready_missing}". "Ready for scheduling" notices: ${notes.map((n) => n.user_email).join(', ') || '(none)'}. Emails attempted to: ${recips(mails)}.`,
          code: {
            says: 'notifySchedulingIfMaterialsComplete only checks the quote is Sold, not already notified, and every material line is complete. Then it writes scheduling_ready: true and tells scheduling, purchasing and admins the job is ready. The deposit and signature are never checked. Whichever automation finishes last decides the flag.',
            excerpts: [snip(t, MATDONE, /const allComplete = materials\.every/, 0, 18, 'Ready = materials complete only')],
          },
          table: { title: 'Quote readiness fields', columns: [['moment', 'Moment'], ['scheduling_ready', 'Ready'], ['scheduling_ready_missing', 'Missing'], ['scheduling_notified', 'Notified']], rows: [{ moment: 'After Sold check', ...mid }, { moment: 'After materials automation', ...after }], highlight: ['scheduling_ready'] },
          where: `${MATDONE}:${lineNo(t, MATDONE, /scheduling_ready: true/)}; ${READY}`,
          related: bad ? 'D12.' : 'No issue.',
          note: 'This function also skips "Sold Paid in Full" jobs (status must be exactly "Sold"). The lab fires the two automations in a fixed order; on live the order is not fixed, so the flag can land either way.',
        });
      },
    },
    {
      id: 'S05', area: 'Scope changes', title: 'A photo uploaded at the site visit, before the sale, emails scheduling and admins "Scope changed"',
      plain: 'The "scope changed" alert is meant for changes after a job is sold. It also fires for photos and drawings added to a quote that has not been sold yet, such as site-visit photos.',
      why: 'Schedulers and admins get "Scope changed, review required" emails for jobs that are not theirs yet, and learn to ignore the alert.',
      see: 'The quote (status Sent) shows the scope-change flag, and the scheduler and admin each have a "Scope changed" notice.',
      impact: 'Schedulers and admins get "Scope changed, review required" emails for jobs that are not sold yet, every time a consultant uploads site-visit photos, and learn to ignore the alert that matters after a sale.',
      reproduce: [
        'Log in as a sales rep. Open a quote that is not sold (status Sent) in a district a scheduler covers.',
        'Upload a site photo to the quote.',
        'Log in as that scheduler: there is a "Scope changed" notice (and email) for the unsold quote, and the quote shows the scope-change flag.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await staff(t);
        const q = await newQuote(t, { status: 'Sent' });
        const a = await t.svc().QuoteAttachment.create({ quote_id: q.id, file_name: 'site-visit-photo.jpg', file_url: 'https://files.example.test/site-visit-photo.jpg', attachment_type: 'Photo' });
        const wf = t.workflow('Flag Scheduling on Drawing-Photo Added');
        const m = await t.mark();
        // Condition applies: attachment_type is Photo and quote_id is set. It does not look at the quote status.
        const f = await withResendKey(t, () => t.fire('Flag Scheduling on Drawing-Photo Added', { entity_id: a.id, data: a, type: 'create' }));
        const run = f.runs[0] || {};
        const d = await t.since(m);
        const after = await t.get('Quote', q.id);
        const notes = await notifsOf(t, q.id);
        const bad = q.status === 'Sent' && after?.scope_change_for_scheduling === true && notes.length > 0;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake quote that is not sold (status Sent), district Durham; scheduler sched1@example.com covers Durham.',
            'A site-visit photo is uploaded to it.',
            `"${wf.name}" fires (its condition applies: a Photo with a quote id; it has no status check), no login. A placeholder Resend key is set so the emails are attempted.`,
          ],
          expected: 'Nothing for scheduling: the job is not sold, so there is no scope to change.',
          observed: `HTTP ${run.status}: "${run.json?.message}". Quote status ${after?.status}, scope_change_for_scheduling = ${after?.scope_change_for_scheduling}, note "${after?.scope_change_for_scheduling_note}". Notices: ${notes.map((n) => n.user_email).join(', ') || '(none)'}. Emails attempted to: ${recips(d.emails)} (subject "${d.emails[0]?.subject ?? ''}").`,
          code: {
            says: 'The workflow fires for any new Drawing or Photo, and the function flags the quote and notifies scheduling and admins without checking the quote is sold.',
            excerpts: [
              snip(t, FLAG, /if \(!quote\) return Response\.json/, 0, 4, 'No sold check after loading the quote'),
              snip(t, FLAG, /scope_change_for_scheduling: true,/, 3, 6, 'The quote is flagged regardless of status'),
            ],
          },
          table: { title: 'Notices created', columns: [['user_email', 'To'], ['message', 'Message']], rows: notes, highlight: ['user_email'] },
          where: `${FLAG}:${lineNo(t, FLAG, /scope_change_for_scheduling: true,/)}; ${wf.file}`,
          related: bad ? 'New.' : 'No issue.',
          note: 'The function has a 15-minute cool-down, so a burst of photos sends one email, but every later visit to the house can send another.',
        });
      },
    },
    {
      id: 'S06', area: 'Trade scopes', title: 'The weekly "unsent trade scopes" alert refuses to run with no signed-in user',
      plain: 'The weekly alert for trades booked without a scope sent first checks that the run is made by a logged-in user. A scheduled automation run may have no user, in which case it stops with "Unauthorized" every week.',
      why: 'If it never runs, nobody is warned that a subcontractor has a start date but no scope of work.',
      see: 'Base44 workflow run history for "Alert Scheduling - Unsent Trade Scopes": a 401 "Unauthorized" answer.',
      impact: 'If the weekly run has no signed-in user on Base44, the alert never runs, and nobody is warned that a subcontractor has a start date but no scope of work; crews arrive without knowing what to build.',
      reproduce: [
        '(developer) Open the Base44 dashboard, Workflows, "Alert Scheduling - Unsent Trade Scopes".',
        '(developer) Look at its run history for 401 "Unauthorized" answers from alertUnsentTradeScopes.',
        '(developer) Or call the backend function alertUnsentTradeScopes with an empty payload and no login: it answers 401.',
      ],
      register: ['A2'],
      async run(t) {
        await staff(t);
        const q = await newQuote(t, { status: 'Sold', trade_start_dates: { Electrical: { date: ymd(10), type: 'confirmed' } } });
        const wf = t.workflow('Alert Scheduling - Unsent Trade Scopes');
        const r = await t.call('alertUnsentTradeScopes', {});
        const notes = await notifsOf(t, q.id);
        return t.result({
          result: r.status === 401 ? t.LIVE : t.NO,
          steps: [
            `A sold fake job with a confirmed Electrical start on ${ymd(10)} and no scope sent.`,
            `The scheduled run of "${wf.name}" (every ${wf.trigger?.config?.interval_value} ${wf.trigger?.config?.interval_unit}) is simulated by calling alertUnsentTradeScopes with no login.`,
          ],
          expected: 'The alert runs and warns scheduling about the unsent Electrical scope.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Alerts created: ${notes.length}.`,
          code: {
            says: 'The first thing the function does is refuse any request without a logged-in user. Whether Base44 runs scheduled workflows with a user (the workflow creator) or none decides whether this alert ever works.',
            excerpts: [snip(t, UNSENT, /const isAuthenticated = await base44\.auth\.isAuthenticated\(\)/, 1, 2, 'Sign-in required')],
          },
          where: `${UNSENT}:${lineNo(t, UNSENT, /isAuthenticated\(\)/)}; ${wf.file}`,
          related: 'A2.',
          note: 'Needs a live check: open the workflow\'s run history on Base44. S07 runs the same alert as the automation service account to test the rest of it.',
        });
      },
    },
    {
      id: 'S07', area: 'Trade scopes', title: 'A trade whose scope was already sent is still reported as "scope not sent"',
      plain: 'The weekly alert counts a scope as sent only if its email log says "success". Scopes sent through the Undo Send queue end as "sent" or "delivered", so they are reported as not sent. A trade that really has no scope is reported correctly, with the right start date.',
      why: 'Schedulers get a false alarm for every trade, every week, learn to ignore it, and then miss the real ones.',
      see: 'Scheduler\'s bell: "Scope not sent for trade: Plumbing" although the Plumbing scope shows as sent on the job.',
      impact: 'Every trade with a confirmed start is reported as "scope not sent", every week, even when the scope went out. Schedulers learn to ignore the alert and then miss the trades that really have no scope.',
      reproduce: [
        'Log in as a scheduler. On a sold job, confirm Plumbing and Electrical start dates.',
        'Send the Plumbing scope from the scope panel and let the Undo countdown finish. Do not send Electrical.',
        '(developer) Run the weekly alert: call alertUnsentTradeScopes as an admin or wait for the scheduled run.',
        'Open the scheduler\'s bell: there is a "Scope not sent" alert for Plumbing as well as Electrical.',
      ],
      register: ['NEW-SEND-7'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const dP = ymd(9), dE = ymd(12);
        const q = await newQuote(t, {
          status: 'Sold',
          trade_start_dates: { Plumbing: { date: dP, type: 'confirmed' }, Electrical: { date: dE, type: 'confirmed' } },
          scope_sent_trades: ['Plumbing'],
        });
        await e.EmailLog.create({ type: 'scope', status: 'sent', direction: 'outbound', quote_id: q.id, recipient_email: 'plumber@example.test', subject: 'Plumbing scope', details: JSON.stringify({ trade: 'Plumbing', versionLabel: 'v1' }) });
        const r = await t.callAsService('alertUnsentTradeScopes', {});
        const notes = await notifsOf(t, q.id);
        const plumb = notes.filter((n) => /trade: Plumbing\./.test(n.message));
        const elec = notes.filter((n) => /trade: Electrical\./.test(n.message));
        const dateOk = elec.length > 0 && elec[0].message.includes(longDate(dE));
        const bad = plumb.length > 0;
        return t.result({
          result: r.status !== 200 ? t.LIVE : bad ? t.YES : t.NO,
          steps: [
            `A sold fake job with confirmed starts: Plumbing ${dP} (${dow(dP)}), Electrical ${dE} (${dow(dE)}).`,
            'The Plumbing scope was sent through the Undo Send queue: its email log ends with status "sent", and the job lists Plumbing in scope_sent_trades. No Electrical scope was sent.',
            'The weekly alert runs as the automation service account.',
          ],
          expected: `One alert, for Electrical only, showing ${longDate(dE)}.`,
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Alerts: ${notes.map((n) => `${n.user_email}: "${n.message.slice(0, 110)}…"`).join(' | ') || '(none)'}. Electrical date shown correctly: ${dateOk ? 'yes' : 'no'} (computed at noon in the server zone, ${zone()}, so it is the same day in any Canadian zone or UTC).`,
          code: {
            says: 'Only email logs with status "success" count as sent; the queue writes "sent" / "delivered". The scope_sent_trades list on the job is not looked at.',
            excerpts: [
              snip(t, UNSENT, /EmailLog\.filter\(\{ type: 'scope', status: 'success' \}\)/, 1, 12, 'Only "success" logs count'),
              snip(t, QUEUE, /export const STATUS_SENT = 'sent'/, 1, 2, 'Queue statuses'),
            ],
          },
          table: { title: 'Alerts created', columns: [['user_email', 'To'], ['type', 'Type'], ['message', 'Message']], rows: notes, highlight: ['message'] },
          where: `${UNSENT}:${lineNo(t, UNSENT, /status: 'success'/)}; ${QUEUE}:${lineNo(t, QUEUE, /STATUS_SENT = 'sent'/)}`,
          related: bad ? 'NEW-SEND-7.' : 'No issue.',
          note: 'The alert type "unsent_scope_alert" is not in the Notification type list (entity file). The lab saves it anyway; if Base44 enforces the list, creating the alert fails and the run errors. Needs a live check.',
        });
      },
    },
    {
      id: 'S08', area: 'Start dates', title: 'Job start date set: the "order materials by" date can fall on a weekend',
      plain: 'When scheduling sets a job start date, purchasing gets an email saying to order materials by "3 days prior". This is three calendar days, so a Tuesday start gives a Saturday order-by date. The dates themselves are the right days (no one-day-early shift).',
      why: 'Purchasing may read a Saturday deadline as "Friday is fine" or "Monday is fine"; for a Monday start the date is the Friday before, so the rule is inconsistent across weekdays.',
      see: 'Purchasing\'s email "Job Start Date Set": Start Date and Order Materials By rows.',
      impact: 'Purchasing can be given a Saturday or Sunday "order materials by" date and read it as Friday or Monday; ordering a day late can delay the start. The start date itself is shown on the right day.',
      reproduce: [
        'Log in as a scheduler. Open a sold, signed job.',
        'Set the job start date to a Tuesday at least a week away and save.',
        'Log in as purchasing: the "Job Start Date Set" notice and email give an "order materials by" date that is the Saturday before.',
      ],
      register: [],
      severity: 'Low',
      async run(t) {
        await staff(t);
        const q = await newQuote(t, { status: 'Sold', customer_signature_date: ymd(-2) });
        const n = daysToNext(2, 5); // next Tuesday at least 5 days ahead
        const start = ymd(n), orderBy = ymd(n - 3);
        const m = await t.mark();
        const r = await t.callAs('sched1@example.com', 'notifyJobStartDate', { quoteId: q.id, startDate: start }, 'scheduling');
        const d = await t.since(m);
        const mail = d.emails[0];
        const notes = await notifsOf(t, q.id);
        const po = notes.find((x) => x.user_email === 'po1@example.com');
        const datesOk = (mail?.subject || '').includes(longDate(start)) && (po?.message || '').includes(longDate(orderBy));
        return t.result({
          result: !datesOk ? t.YES : dow(orderBy) === 'Saturday' || dow(orderBy) === 'Sunday' ? t.CONFIRM : t.NO,
          steps: [
            `Scheduler sched1@example.com sets the job start date to ${start} (${dow(start)}) on a sold fake job; notifyJobStartDate runs as that user.`,
          ],
          expected: `Start date shown as ${longDate(start)}. Order-by date on a working day.`,
          observed: `HTTP ${r.status}: ${r.json?.message}. Email to ${recips(d.emails)}: "${mail?.subject ?? '(none)'}". Purchasing notice: "${po?.message ?? '(none)'}". Order-by = ${longDate(orderBy)}, a ${dow(orderBy)}. Dates are computed at noon in the server zone (${zone()}), so they are the right day in Eastern, Pacific and UTC.`,
          code: {
            says: 'The date is read at noon (T12:00:00), so no zone shift can move it to the day before. The order-by date is simply start minus 3 calendar days, with no weekend or holiday adjustment.',
            excerpts: [snip(t, JOBSTART, /function subtractDays/, 5, 5, 'Noon-anchored dates; plain 3-day subtraction')],
          },
          table: { title: 'Notices created', columns: [['user_email', 'To'], ['type', 'Type'], ['message', 'Message']], rows: notes, highlight: ['message'] },
          where: `${JOBSTART}:${lineNo(t, JOBSTART, /function subtractDays/)}`,
          related: 'No issue for D6 (dates are right). Weekend rule: New (owner decision); compare A8.',
          note: 'The same "start minus 3 days" text is in notifyTradeScheduled, notifyCustomerDeliveryDate and weeklyDeliveryStartReminder.',
        });
      },
    },
    {
      id: 'S09', area: 'Crew task reminders', title: 'Daily task reminder: a task due tomorrow is emailed once to the subcontractor',
      plain: 'Every morning the app emails subcontractors about their tasks ending in the next 2 days, and records that it did so it does not repeat.',
      why: 'Crews need a heads-up before a task is due, but not the same email every day.',
      see: 'The subcontractor contact gets one "Task reminder" email; the task records the reminder date.',
      impact: 'If this regressed, subcontractors would get no warning before a task is due, or the same reminder every morning. Here it works: one reminder per task end date.',
      reproduce: [
        'Log in as a scheduler. On a sold job, assign a task to a subcontractor whose contact has an email, ending tomorrow, and another ending in 6 days.',
        '(developer) Run the backend function notifyUpcomingTaskDue with windowDays 2 (the 9 a.m. "Notify Upcoming Task Due (Daily)" automation), twice.',
        'Check Email Logs: one "Task reminder" for the task due tomorrow after the first run, nothing after the second.',
      ],
      register: [],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await newQuote(t, { status: 'Sold' });
        await e.Subcontractor.create({ name: 'EXAMPLE PLUMBING CO', trade: 'Plumbing', contacts: [{ name: 'Sam Example', email: 'plumber@example.test', phone: '+1(555)010-0101' }] });
        const soon = await e.ScheduleTask.create({ quote_id: q.id, name: 'Rough-in plumbing', trade: 'Plumbing', start_date: ymd(0), end_date: ymd(1), status: 'NotStarted', assigned_contractor_name: 'EXAMPLE PLUMBING CO' });
        const later = await e.ScheduleTask.create({ quote_id: q.id, name: 'Finish plumbing', trade: 'Plumbing', start_date: ymd(5), end_date: ymd(6), status: 'NotStarted', assigned_contractor_name: 'EXAMPLE PLUMBING CO' });
        const wf = t.workflow('Notify Upcoming Task Due (Daily)');
        const r1 = await t.call('notifyUpcomingTaskDue', wf.steps[0]?.args || {});
        const m = await t.mark();
        const r2 = await t.call('notifyUpcomingTaskDue', wf.steps[0]?.args || {});
        const d2 = await t.since(m);
        const s1 = await t.get('ScheduleTask', soon.id), l1 = await t.get('ScheduleTask', later.id);
        const ok = r1.json?.sent === 1 && r1.json?.candidates === 1 && r2.json?.sent === 0 && d2.emails.length === 0 && s1.due_reminder_end_date === ymd(1);
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            `A sold fake job with two plumbing tasks for EXAMPLE PLUMBING CO (contact plumber@example.test): one ending ${ymd(1)} (tomorrow), one ending ${ymd(6)}.`,
            `The scheduled run of "${wf.name}" (${wf.trigger?.config?.cron_expression}, ${wf.trigger?.config?.timezone}) is simulated twice by calling notifyUpcomingTaskDue with no login and windowDays ${wf.steps[0]?.args?.windowDays}.`,
          ],
          expected: 'First run: one email for the task due tomorrow only. Second run: nothing.',
          observed: `Run 1: ${JSON.stringify(r1.json)}. Run 2: ${JSON.stringify(r2.json)}, ${d2.emails.length} email(s). Task due tomorrow: due_reminder_end_date = ${s1.due_reminder_end_date ?? '(not set)'}; later task: ${l1.due_reminder_end_date ?? '(not set)'}. "Today" is computed in the server zone (${zone()}).`,
          code: {
            says: 'It takes tasks not Completed whose end date is between today and today + 2, groups them per subcontractor and job, sends one email, and stamps each task so the same end date is not reminded again. "Today" is the server\'s local date; on Base44 the 9 a.m. Toronto run is 14:00 UTC, so the date matches.',
            excerpts: [snip(t, DUE, /const due = tasks\.filter/, 2, 7, 'Window and repeat check'), snip(t, TASKLIB, /export function dateStr/, 0, 7, '"Today" in the server zone')],
          },
          table: { title: 'Tasks', columns: [['name', 'Task'], ['end_date', 'Ends'], ['due_reminder_end_date', 'Reminded for']], rows: [s1, l1], highlight: ['due_reminder_end_date'] },
          where: `${DUE}:${lineNo(t, DUE, /const due = tasks\.filter/)}; ${TASKLIB}:${lineNo(t, TASKLIB, /export function dateStr/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'A scheduler can also run it by hand; after 8 p.m. Eastern the server\'s UTC date is already tomorrow, so a hand run then would skip tasks due today. Not tested here.',
        });
      },
    },
    {
      id: 'S10', area: 'Crew task reminders', title: 'A cancelled job\'s subcontractor still gets "please confirm you\'re on track"',
      plain: 'When a job is cancelled its crew tasks stay open, and the daily reminder does not check the job\'s status, so the subcontractor keeps getting reminders for it.',
      why: 'A crew may turn up at a cancelled job.',
      see: 'The cancelled job still has open tasks on the Gantt; the subcontractor has a "Task reminder" email naming the customer.',
      impact: 'Subcontractors keep getting "please confirm you\'re on track" emails for cancelled jobs and may turn up at the customer\'s home, wasting a crew day and confusing the customer.',
      reproduce: [
        'Log in as a scheduler. On a sold job, assign a Tile task to a subcontractor, ending tomorrow.',
        'Log in as admin and cancel the job.',
        'Open the Gantt for the job: the task is still open.',
        '(developer) Run notifyUpcomingTaskDue (windowDays 2): the subcontractor gets a "Task reminder" naming the cancelled customer.',
      ],
      register: ['NEW-JRN-3'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await newQuote(t, { status: 'Cancelled' });
        await e.Subcontractor.create({ name: 'EXAMPLE TILE CO', trade: 'Tile', contacts: [{ name: 'Tai Example', email: 'tiler@example.test', phone: '+1(555)010-0102' }] });
        await e.ScheduleTask.create({ quote_id: q.id, name: 'Tile shower walls', trade: 'Tile', start_date: ymd(0), end_date: ymd(1), status: 'NotStarted', assigned_contractor_name: 'EXAMPLE TILE CO' });
        const m = await t.mark();
        const r = await t.call('notifyUpcomingTaskDue', { windowDays: 2 });
        const d = await t.since(m);
        const bad = d.emails.length > 0;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake job with status Cancelled still has an open Tile task for EXAMPLE TILE CO ending tomorrow.',
            'The daily scheduled reminder runs (notifyUpcomingTaskDue, no login, windowDays 2).',
          ],
          expected: 'No reminder: the job is cancelled.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Emails: ${d.emails.map((x) => `to ${x.to}: "${x.subject}"`).join(' | ') || '(none)'}.`,
          code: {
            says: 'Tasks are selected only by "not Completed" and end date. The quote is loaded for its name and link, but its status is never checked.',
            excerpts: [snip(t, DUE, /ScheduleTask\.filter\(/, 1, 4, 'No job-status filter'), snip(t, DUE, /quote = await svc\.entities\.Quote\.get\(qid\)/, 3, 3, 'Quote used only for the label')],
          },
          where: `${DUE}:${lineNo(t, DUE, /ScheduleTask\.filter\(/)}`,
          related: bad ? 'NEW-JRN-3.' : 'No issue.',
        });
      },
    },
    {
      id: 'S11', area: 'Rescheduling', title: 'A subcontractor moves their task later: saved and flagged, but the next trade is left before it',
      plain: 'A subcontractor drags their own task on the Gantt. Only their task moves (by design); a reschedule alert is created for scheduling. The trade that depends on it is not moved, so it is now booked before the work it depends on. A subcontractor cannot move another company\'s task.',
      why: 'Unless scheduling acts on the alert, the next crew turns up before the previous trade has finished.',
      see: 'Gantt: the Tile bar now starts before the Plumbing bar it depends on; the reschedule alert list shows the move.',
      impact: 'When a subcontractor pushes their task later, the next trade stays booked before it, so that crew arrives before the work it depends on is done, unless scheduling acts on the reschedule alert.',
      reproduce: [
        'Log in as a scheduler. On a sold job, book Plumbing (company A) then Tile (company B, depending on Plumbing).',
        'Log in as company A\'s subcontractor login, open the Gantt and drag the Plumbing bar a week later.',
        'Look at the Gantt: Tile now starts before Plumbing ends. Scheduling\'s reschedule alert list shows the Plumbing move.',
      ],
      register: [],
      severity: 'Medium',
      async run(t) {
        await staff(t);
        const e = t.svc();
        const q = await newQuote(t, { status: 'Sold' });
        await t.user('plumber@example.test', 'subcontractor', { full_name: 'Sam Example' });
        await e.Subcontractor.create({ name: 'EXAMPLE PLUMBING CO', trade: 'Plumbing', contacts: [{ name: 'Sam Example', email: 'plumber@example.test' }] });
        await e.Subcontractor.create({ name: 'EXAMPLE TILE CO', trade: 'Tile', contacts: [{ name: 'Tai Example', email: 'tiler@example.test' }] });
        const n = daysToNext(2, 3); // a Tuesday at least 3 days ahead
        const plumb = await e.ScheduleTask.create({ quote_id: q.id, task_id: 'T1', name: 'Rough-in plumbing', trade: 'Plumbing', start_date: ymd(n), end_date: ymd(n + 1), duration_days: 2, status: 'NotStarted', assigned_contractor_name: 'EXAMPLE PLUMBING CO' });
        const tile = await e.ScheduleTask.create({ quote_id: q.id, task_id: 'T2', name: 'Tile shower walls', trade: 'Tile', start_date: ymd(n + 2), end_date: ymd(n + 3), duration_days: 2, depends_on: ['T1'], status: 'NotStarted', assigned_contractor_name: 'EXAMPLE TILE CO' });
        const r = await t.callAs('plumber@example.test', 'rescheduleContractorTasks', {
          tasks: [
            { id: plumb.id, start_date: ymd(n + 6), end_date: ymd(n + 7) },
            { id: tile.id, start_date: ymd(n + 8), end_date: ymd(n + 9) },
          ],
        }, 'subcontractor');
        const p1 = await t.get('ScheduleTask', plumb.id), t1 = await t.get('ScheduleTask', tile.id);
        const alerts = (await t.all('ScheduleRescheduleAlert')).filter((a) => a.quote_id === q.id);
        const tileBefore = t1.start_date < p1.end_date;
        const otherBlocked = t1.start_date === ymd(n + 2);
        return t.result({
          result: !otherBlocked ? t.YES : tileBefore && alerts.length === 1 ? t.CONFIRM : t.NO,
          steps: [
            `Fake job: Plumbing (EXAMPLE PLUMBING CO) ${ymd(n)}–${ymd(n + 1)}, then Tile (EXAMPLE TILE CO) ${ymd(n + 2)}–${ymd(n + 3)}, which depends on Plumbing.`,
            `The plumber (plumber@example.test, role subcontractor) calls rescheduleContractorTasks to move Plumbing to ${ymd(n + 6)} (${dow(ymd(n + 6))})–${ymd(n + 7)}, and also tries to move the Tile task.`,
          ],
          expected: 'Plumbing moves and scheduling is alerted; the Tile move is refused. Ideally the Tile task is flagged as now out of order.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Plumbing now ${p1.start_date}–${p1.end_date}; Tile ${t1.start_date}–${t1.end_date} (${otherBlocked ? 'not moved: the plumber\'s Tile change was ignored' : 'MOVED by another company'}). Tile now starts ${tileBefore ? 'before' : 'after'} Plumbing ends. Reschedule alerts: ${alerts.map((a) => `${a.task_name} ${a.previous_start_date}→${a.new_start_date} (${a.days_moved} days)`).join('; ') || '(none)'}.`,
          code: {
            says: 'The server saves the subcontractor\'s own task dates, skips tasks of other companies, and creates a reschedule alert. It does not move or flag dependent tasks, and does not check weekends or that the end is after the start (the Gantt snaps to workdays in the browser; staff moves cascade in the browser only).',
            excerpts: [
              snip(t, RESCHED, /if \(allowedNames && !allowedNames\.has/, 0, 6, 'Own tasks only; dates saved as sent'),
              snip(t, GANTT, /A subcontractor moves only their own task/, 1, 3, 'Browser: no cascade for subcontractor moves'),
            ],
          },
          table: { title: 'Tasks after the move', columns: [['name', 'Task'], ['assigned_contractor_name', 'Company'], ['start_date', 'Start'], ['end_date', 'End'], ['depends_on', 'Depends on']], rows: [p1, t1], highlight: ['start_date'] },
          where: `${RESCHED}:${lineNo(t, RESCHED, /allowedNames && !allowedNames\.has/)}; ${GANTT}:${lineNo(t, GANTT, /A subcontractor moves only their own task/)}`,
          related: 'New (owner decision: should a subcontractor move push or flag the next trade?).',
        });
      },
    },
    {
      id: 'S12', area: 'Rep capacity', title: 'Syncing a rep\'s time off saves "on leave" and then crashes; the HR screen hides the error',
      plain: 'When HR saves or cancels a rep\'s time off, the app updates the rep\'s "on leave" setting used for lead routing. It saves the change, then crashes on a mistake in its own code (a misspelt name). The HR Time-Off screen ignores the error and shows success.',
      why: 'Today the leave is saved anyway, so nothing visible goes wrong. But because the screen ignores every error from this step, a sync that really failed would also look like a success.',
      see: 'Rep Capacity settings show the rep on leave; the HR Time-Off screen showed its normal success message. Only the server log shows the error.',
      impact: 'Low today: the leave is saved. The crash happens on every sync and is hidden from HR, so if the sync ever truly fails, a rep on vacation keeps getting leads and nobody is told.',
      reproduce: [
        'Log in as admin. In HR, give a sales rep a vacation from yesterday to three days from now: the screen says the rep was placed on Vacation.',
        '(developer) Look at the server log for syncTimeOffToRepCapacity, or call it directly with employee_email = the rep\'s email: the answer is an error "activeOrUpcoming is not defined" (HTTP 500).',
        'Open Rep Capacity: the rep is marked on leave anyway.',
      ],
      register: ['L8'],
      async run(t) {
        await staff(t);
        const e = t.svc();
        const emp = await e.Employee.create({ full_name: 'rep2', email: 'rep2@example.com', department: 'Sales' });
        await e.TimeOffRecord.create({ employee_id: emp.id, employee_name: 'rep2', employee_email: 'rep2@example.com', leave_type: 'Vacation', start_date: ymd(-1), end_date: ymd(3), status: 'Active' });
        const cfg = await e.RepCapacityConfig.create({ rep_email: 'rep2@example.com', on_leave: false });
        const r = await t.callAs('admin1@example.com', 'syncTimeOffToRepCapacity', { employee_email: 'rep2@example.com' }, 'admin');
        const after = await t.get('RepCapacityConfig', cfg.id);
        const crashed = r.status === 500 && /activeOrUpcoming/.test(r.json?.error || '');
        return t.result({
          result: crashed ? t.YES : t.NO,
          steps: [
            `Rep rep2@example.com has vacation ${ymd(-1)} to ${ymd(3)} and a capacity record with on_leave = false.`,
            'Admin admin1@example.com runs syncTimeOffToRepCapacity for rep2.',
          ],
          expected: 'HTTP 200, rep marked on leave.',
          observed: `HTTP ${r.status}: ${JSON.stringify(r.json)}. Capacity record after: on_leave = ${after?.on_leave}, leave ${after?.leave_start_date}–${after?.leave_end_date}.`,
          code: {
            says: 'The capacity record is updated first; then building the answer uses activeOrUpcoming, which is never declared, so the function throws and answers 500. "Today" here is the UTC date (toISOString), so after 7 p.m. Eastern a leave starting tomorrow already counts. The HR Time-Off panel, the only screen that uses it, ignores any error from this call (.catch(() => {})) and shows its success message.',
            excerpts: [snip(t, TIMEOFF, /RepCapacityConfig\.update\(existing\.id/, 7, 1, 'The leave is saved first'), snip(t, TIMEOFF, /active_or_upcoming_count: activeOrUpcoming\.length/, 5, 2, 'Then an undeclared variable'), snip(t, TIMEOFF, /const today = new Date\(\)\.toISOString/, 0, 0, 'UTC "today"'), snip(t, 'src/components/hr/TimeOffPanel.jsx', /syncTimeOffToRepCapacity/, 1, 1, 'The HR screen ignores the error')],
          },
          table: { title: 'Rep capacity', columns: [['rep_email', 'Rep'], ['on_leave', 'On leave'], ['leave_start_date', 'From'], ['leave_end_date', 'To']], rows: [after], highlight: ['on_leave'] },
          where: `${TIMEOFF}:${lineNo(t, TIMEOFF, /activeOrUpcoming\.length/)}`,
          related: crashed ? 'L8 (UTC date: NEW-G1-3 / D6).' : 'No issue.',
        });
      },
    },
  ],
};
