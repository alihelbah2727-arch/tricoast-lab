// Stage 3: Sold & Contract, part 2 (C13+). Same stage as contract.mjs (merged by
// key). Covers sending/fetching the contract PDF, the signed-contract notice, the
// SharePoint export of sold jobs and the bulk restore of auto-archived sold jobs.
// See lab/kit.mjs for the helpers.

const SENDPDF = 'base44/functions/sendContractPDF/entry.ts';
const PDFURL = 'base44/functions/getContractPdfUrl/entry.ts';
const SIGNED = 'base44/functions/sendSignedContractNotification/entry.ts';
const SPFOLDER = 'base44/functions/createSharePointCustomerFolder/entry.ts';
const SPEXPORT = 'base44/functions/exportSoldQuoteDocuments/entry.ts';
const SPLIB = 'base44/shared/soldQuoteDocuments.ts';
const RESTORE = 'base44/functions/restoreAutoArchivedSoldJobs/entry.ts';
const LIFE = 'base44/shared/quoteLifecycle.ts';
const SIGN = 'base44/functions/submitCustomerSignature/entry.ts';
const BUILD = 'base44/shared/contractBuilders.ts';
const LOCKLIB = 'base44/shared/contractLock.ts';
const SAVE = 'base44/functions/saveQuoteLineItems/entry.ts';

// ---- Small helpers (copied from contract.mjs; not in the kit) ----

/** Code excerpt located by a pattern (first match), `before`/`after` lines around it. */
function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const today = () => new Date().toISOString().slice(0, 10);
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const recips = (sent) => [...new Set((sent || []).flatMap((m) => toList(m.to)))];

/** A placeholder Resend key for one call (sending stays blocked and recorded). */
async function withResendKey(t, fn) {
  const env = t.platform.env;
  env.setSecret('RESEND_API_KEY', 'lab-placeholder-not-a-real-key');
  try { return await fn(); } finally { env.setSecret('RESEND_API_KEY', undefined); }
}

/** A fake quote for PAT EXAMPLE (store 7001, rep1). */
function newQuote(t, extra = {}) {
  return t.svc().Quote.create({
    quote_number: 'Q-TEST-0001', customer_name: 'PAT EXAMPLE', customer_email: 'pat.example@example.test', customer_phone: '+1(555)010-0001',
    customer_address: '1 EXAMPLE STREET', region: 'Ontario', store_number: '7001', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One',
    renovation_type: 'Bathroom', status: 'Sent', subtotal: 20000, tax_amount: 2600, total: 22600, ...extra,
  });
}

/** Mark the quote Sold and fire the lock automation (its condition applies: Sold and not locked yet). */
async function sellAndLock(t, q, extra = {}) {
  const sold = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: today(), ...extra });
  const f = await t.fire('Lock Contract Value on Sold or Signed', { entity_id: q.id, data: sold, type: 'update' });
  return { sold, run: f.runs[0] || {} };
}

/**
 * A signed quote becomes Sold and the "Notify Quote Sold" automation runs
 * notifyQuoteSold, which builds the signed contract (shared contractBuilders)
 * and posts it to the PDF service. That post is blocked and recorded by the
 * lab's network guard; this returns the contract HTML it carried.
 */
async function soldContractHtml(t, extra = {}, lines = [{ line_item_name: 'BATHROOM RENOVATION', service_type: 'Labour', quantity: 1, unit_price: 8849.56, total_price: 8849.56 }]) {
  const q = await newQuote(t, { customer_signature: 'data:image/png;base64,iVBORw0KGgo=', customer_printed_name: 'PAT EXAMPLE', ...extra });
  for (const l of lines) await t.svc().ServiceLineItem.create({ quote_id: q.id, ...l });
  const sold = await t.svc().Quote.update(q.id, { status: 'Sold', sold_date: today() });
  const n = t.platform.env.fetch.calls(/docraptor\.com/).length;
  const f = await withResendKey(t, () => t.fire('Notify Quote Sold', { entity_id: q.id, data: sold, old_data: { ...q, status: 'Sent' }, type: 'update' }));
  const call = t.platform.env.fetch.calls(/docraptor\.com/).slice(n)[0];
  return { q, html: String(call?.json?.doc?.document_content || ''), run: f.runs[0] || {} };
}

export default {
  key: 'contract', order: 3,
  cases: [
    {
      id: 'C13', area: 'Sending the contract', title: 'Anyone with a login to the app, whatever their role, can email another rep\'s contract to any address',
      plain: 'The "send contract for signing" function checks only that the request comes from a logged-in account, whatever its role (a subcontractor or installer account included). A rep who is not on the job can send that customer\'s contract (with the signing link) to any email address, under the company\'s name.',
      why: 'The contract carries the customer\'s name, address, price and a link to sign. Sending it to the wrong person leaks customer data and could let a person other than the customer sign.',
      see: 'Email Logs: a "contract" entry for Q-TEST-0001 sent by rep2 to someone.else@example.test.',
      impact: 'Anyone with a login to the app, whatever their role — including a subcontractor or installer account, or a rep not on the job — can email a customer\'s contract and signing link to any address under Tri Coast\'s name. Customer data leaks and a person other than the customer could sign.',
      reproduce: [
        'Log in as rep2 at http://127.0.0.1:5173 (not the rep on quote Q-TEST-0001).',
        '(developer) As rep2, call sendContractPDF (the "send contract for signing" action) for Q-TEST-0001 with to = someone.else@example.test.',
        'Open Email Logs as admin: a "contract" email for Q-TEST-0001 went to someone.else@example.test, sent by rep2.',
      ],
      register: [],
      severity: 'High',
      async run(t) {
        await t.svc().AppSettings.create({ key: 'email_undo_delay_seconds', value: '30' });
        const q = await newQuote(t);
        const payload = { to: ['someone.else@example.test'], subject: `Contract for Signing – ${q.quote_number}`, verbiage: '<p>Please sign here.</p>', quoteNumber: q.quote_number, quote_id: q.id, customer_name: 'PAT EXAMPLE' };
        const anon = await t.call('sendContractPDF', payload);
        const m = await t.mark();
        const r = await withResendKey(t, () => t.callAs('rep2@example.com', 'sendContractPDF', payload, 'user'));
        const d = await t.since(m); // emails that left at once (none expected: the send is queued)
        const logs = (await t.all('EmailLog')).filter((l) => l.type === 'contract');
        const queued = (await t.all('ScheduledEmail'))[0] || {};
        const to = recips(d.emails);
        const queuedFor = String(queued.recipients || queued.to_emails || queued.recipient_email || '');
        const leaked = r.status === 200 && (queuedFor.includes('someone.else@example.test') || to.includes('someone.else@example.test'));
        return t.result({
          result: leaked ? t.YES : t.NO,
          steps: [
            'A fake quote Q-TEST-0001 for PAT EXAMPLE, sales rep rep1@example.com. Undo window set to 30 seconds (the minimum).',
            'Without signing in, sendContractPDF is called for that quote.',
            'rep2@example.com (a sales rep, not on this job) calls sendContractPDF for it, addressed to someone.else@example.test.',
          ],
          expected: 'The anonymous call is refused, and rep2 is refused (or at least may only send to the customer on file, pat.example@example.test).',
          observed: `Anonymous: HTTP ${anon.status} ${JSON.stringify(anon.json)}. rep2: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 120)}; the contract is queued for "${queuedFor || '(nothing)'}" (status "${queued.status || '(none)'}", goes out when the Undo window closes). Email log: ${logs.map((l) => `${l.recipients} sent by ${l.sent_by_email}`).join('; ') || '(none)'}.`,
          code: {
            says: 'After the login check the function takes the "to" list from the request as it is. It never compares it with the customer on the quote and never checks that the sender is the job\'s rep, a manager or an admin.',
            excerpts: [snip(t, SENDPDF, /let user = await base44\.auth\.me\(\)/, 0, 10, 'Only a login check; recipients come from the request')],
          },
          table: {
            title: 'Contract email log',
            columns: [['quote_number', 'Quote'], ['recipients', 'Sent to'], ['sent_by_email', 'Sent by'], ['status', 'Status']],
            rows: logs.length ? logs : [{ quote_number: queued.quote_number, recipients: queuedFor, sent_by_email: queued.sent_by_email, status: queued.status }], highlight: ['recipients', 'sent_by_email'],
          },
          where: `${SENDPDF}:${lineNo(t, SENDPDF, /const recipients = normalizeEmailList\(to\)/)}`,
          related: 'S6 (same pattern: contract sent to an address taken from the request)',
          note: 'The send waits out the Undo window (30 s) in the background; the lab run ends before that, so the judgment is on the queued email, which Base44 sends unchanged when the window closes. Nothing left the machine. A rep can legitimately add a spouse\'s address, so the owner may prefer "rep of the job, managers and admins only" over a fixed recipient.',
        });
      },
    },
    {
      id: 'C14', area: 'Sending the contract', title: 'Anyone on the internet who has a quote id (no login needed) can download the contract, and the first anonymous view freezes the "signed contract" copy',
      plain: 'The function that produces the contract PDF has no login check. Anyone on the internet who knows a quote id (not a staff member, not the customer — any stranger) gets the contract (name, address, price). For a fully signed job with no stored copy yet, that anonymous request is also what creates and saves the permanent "signed contract" file.',
      why: 'Customer data is exposed, every call runs a paid PDF job, and the archived signed contract is whatever the data says at the moment of that first view.',
      see: 'Quote Q-TEST-0002 now has a stored "signed contract" file, created by a request with no login.',
      impact: 'Anyone on the internet who has a quote id, with no login (check on live that Base44 lets this through without a login), can download the customer\'s contract (name, address, price), every call costs a paid PDF job, and the first anonymous view decides what the permanent "signed contract" copy contains.',
      reproduce: [
        '(developer) Have a fully signed quote with no stored signed contract yet (signed_contract_url empty).',
        '(developer) With no login, call getContractPdfUrl with that quote id: a PDF link comes back.',
        'Log in as admin at http://127.0.0.1:5173 and open the quote: signed_contract_url is now set, created by that anonymous request.',
      ],
      register: ['S11', 'D37', 'M7'],
      async run(t) {
        const q1 = await newQuote(t);
        const q2 = await newQuote(t, { quote_number: 'Q-TEST-0002', status: 'Sold', customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: today(), rep_signature: 'data:image/png;base64,BBBB' });
        await t.svc().ServiceLineItem.create({ quote_id: q2.id, line_item_name: 'Bathroom renovation labour' });
        const m = await t.mark();
        const a = await t.call('getContractPdfUrl', { quote_id: q1.id });
        const b = await t.call('getContractPdfUrl', { quote_id: q2.id });
        const d = await t.since(m);
        const pdfJobs = d.outbox.filter((o) => /docraptor/.test(o.name)).length;
        const after = await t.get('Quote', q2.id);
        const gotPdf = !!a.json?.pdf_base64;
        const frozen = !!after.signed_contract_url;
        return t.result({
          result: gotPdf || frozen ? t.YES : t.NO,
          steps: [
            'Two fake quotes for PAT EXAMPLE: Q-TEST-0001 (sent, unsigned) and Q-TEST-0002 (sold, signed by customer and rep, no stored signed copy yet).',
            'Without signing in, getContractPdfUrl is called with each quote id.',
          ],
          expected: 'Both calls refused without a login (or a valid customer link token); the signed copy is frozen at signing, not by a request with no login.',
          observed: `Q-TEST-0001: HTTP ${a.status}, ${gotPdf ? `PDF returned (${a.json.file_name})` : JSON.stringify(a.json).slice(0, 150)}. Q-TEST-0002: HTTP ${b.status} ${JSON.stringify(b.json).slice(0, 150)}; quote signed_contract_url now ${after.signed_contract_url || '(not set)'}. PDF jobs sent to DocRaptor: ${pdfJobs}.`,
          code: {
            says: 'The function reads the quote with full rights straight from the posted id ("public page — no user auth required"), builds the contract, sends it to DocRaptor with test: false (a billed job), and if both signatures exist but no copy is stored, uploads the result and saves it as the signed contract.',
            excerpts: [
              snip(t, PDFURL, /const \{ quote_id \} = await req\.json\(\)/, 0, 22, 'No login; quote read by id with full rights'),
              snip(t, PDFURL, /if \(fullySigned && !quote\.signed_contract_url\)/, 0, 12, 'First view after signing freezes the copy'),
            ],
          },
          table: {
            title: 'Quotes after the anonymous calls',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['customer_name', 'Customer'], ['signed_contract_url', 'Stored signed contract']],
            rows: [await t.get('Quote', q1.id), after], highlight: ['signed_contract_url'],
          },
          where: `${PDFURL}:${lineNo(t, PDFURL, /no user auth required/)},${lineNo(t, PDFURL, /if \(fullySigned && !quote\.signed_contract_url\)/)}`,
          related: 'S11, D37, M7',
          note: 'DocRaptor is blocked in the lab and answers with a fake PDF; the upload goes to the local file store (fake-files.test link). The customer portal and email logs call this same function, so a fix needs a token for those pages.',
        });
      },
    },
    {
      id: 'C15', area: 'Signed contract notice', title: 'The signed-contract notice can be triggered by anyone on the internet with no login, as often as they like',
      plain: 'An old "contract signed" notice emails the rep a "Deal Signed!" alert and the customer a copy of the signed contract (PDF). Nothing in the app uses it any more, but it can still be reached from the internet with no login: every call sends both emails again.',
      why: 'Customers can be spammed with their own contract, and reps get repeated "deal signed" alerts that look real.',
      see: 'Nothing on screen; the emails appear in the lab outbox (and on live in the rep\'s and customer\'s inboxes).',
      impact: 'Anyone on the internet who knows a quote id, with no login (check on live that Base44 lets this through without a login), can make the app email a customer their signed contract and send the rep a "Deal Signed!" alert, as often as they like. Customers are spammed and reps get fake sale alerts, all from Tri Coast\'s address.',
      reproduce: [
        '(developer) Have a signed quote.',
        '(developer) With no login, call sendSignedContractNotification with that quote id twice.',
        'Check the email log: each call sent the customer a contract copy and the rep a "Deal Signed!" email (four emails).',
      ],
      register: ['D37'],
      async run(t) {
        const q = await newQuote(t, { status: 'Sold', customer_signature: 'data:image/png;base64,AAAA', customer_signature_date: '2026-11-20T19:42:00.000Z' });
        await t.svc().ServiceLineItem.create({ quote_id: q.id, line_item_name: 'Bathroom renovation labour' });
        const m = await t.mark();
        const r1 = await t.call('sendSignedContractNotification', { quote_id: q.id });
        const r2 = await t.call('sendSignedContractNotification', { quote_id: q.id });
        const d = await t.since(m);
        const unsigned = await newQuote(t, { quote_number: 'Q-TEST-0003' });
        const r3 = await t.call('sendSignedContractNotification', { quote_id: unsigned.id });
        const rows = d.emails.map((e) => ({ to: toList(e.to).join(', '), subject: e.subject }));
        const repBody = d.outbox.find((o) => /resend/.test(o.name) && /Deal Signed/.test(String(o.payload?.body || '')));
        const showsTotal = /\$22,600\.00/.test(String(repBody?.payload?.body || ''));
        const showsRawDate = /2026-11-20T19:42:00\.000Z/.test(String(repBody?.payload?.body || ''));
        return t.result({
          result: d.emails.length >= 4 ? t.YES : t.NO,
          steps: [
            'A fake sold quote Q-TEST-0001 signed by PAT EXAMPLE (signature date stored as 2026-11-20T19:42:00.000Z), total $22,600, rep rep1@example.com.',
            'Without signing in, sendSignedContractNotification is called twice for it, then once for an unsigned quote Q-TEST-0003.',
          ],
          expected: 'Anonymous calls refused; at most one notice per signing.',
          observed: `Calls: HTTP ${r1.status} ${JSON.stringify(r1.json)}, HTTP ${r2.status}. Emails: ${d.emails.length} (${rows.map((x) => `${x.to}: "${x.subject}"`).join('; ')}). Rep email shows total $22,600.00: ${showsTotal ? 'yes' : 'no'}; "Date Signed" printed as the raw stored value: ${showsRawDate ? 'yes (2026-11-20T19:42:00.000Z)' : 'no'}. Unsigned quote: HTTP ${r3.status} ${JSON.stringify(r3.json)}.`,
          code: {
            says: 'The function takes the quote id from the request, skips only quotes without a customer signature, and sends both emails with no login check and no record of an earlier notice. It prints the stored signature date as it is.',
            excerpts: [
              snip(t, SIGNED, /const quoteId = body\?\.event\?\.entity_id/, 0, 21, 'No login; only "is it signed?"'),
              snip(t, SIGNED, /Date Signed/, 0, 0, 'Date printed as stored'),
            ],
          },
          table: { title: 'Emails sent by two anonymous calls', columns: [['to', 'To'], ['subject', 'Subject']], rows, highlight: ['to'] },
          where: `${SIGNED}:${lineNo(t, SIGNED, /const quoteId = body/)}`,
          related: 'D37',
          note: 'No workflow file or screen calls this function (only documentation pages name it), so on live it only runs if someone calls it directly. The lab gives the mail and PDF services fake answers; nothing left the machine. The signature date shown is whatever the signing page stored.',
        });
      },
    },
    {
      id: 'C16', area: 'Auto-archive', title: 'Restore auto-archived sold jobs: only managers and admins, only sold jobs, nothing else changed',
      plain: 'Sold jobs that the 60-day auto-archive caught can be put back in bulk from the Quotes page. Only admins and sales managers may do it, and only sold, auto-archived, not-deleted jobs are touched.',
      why: 'A sold job hidden in the archive can be missed by scheduling and payments; but unsold or deleted quotes must stay where they are.',
      see: 'Quotes > Lifecycle archive tab: "Restore sold jobs" returns the two sold jobs to the active list.',
      impact: 'If this check regressed, reps could bring back unsold or deleted quotes, or sold jobs could stay hidden in the archive where scheduling and payments miss them. Here it works.',
      reproduce: [
        'Log in as a sales manager at http://127.0.0.1:5173 and open Quotes > Lifecycle archive.',
        'Click "Restore sold jobs".',
        'The sold auto-archived jobs return to the active list; unsold and deleted quotes stay archived. As a rep the button is refused.',
      ],
      register: [],
      async run(t) {
        const arch = { lifecycle_state: 'archived', lifecycle_archived_at: '2026-09-01T10:00:00.000Z', lifecycle_archived_by: 'system' };
        const mk = (n, extra) => newQuote(t, { quote_number: `Q-TEST-00${n}`, ...arch, ...extra });
        const qs = [
          await mk('11', { status: 'Sold' }),
          await mk('12', { status: 'Sold Paid in Full', manually_archived: true }),
          await mk('13', { status: 'Sent' }),
          await mk('14', { status: 'Sold', is_deleted: true }),
          await mk('15', { status: 'Sold', lifecycle_state: 'trashed' }),
        ];
        const rep = await t.callAs('rep1@example.com', 'restoreAutoArchivedSoldJobs', {}, 'user');
        const mgr = await t.callAs('manager.test@example.test', 'restoreAutoArchivedSoldJobs', {}, 'sales_manager');
        const again = await t.callAs('manager.test@example.test', 'restoreAutoArchivedSoldJobs', {}, 'sales_manager');
        const after = await Promise.all(qs.map((q) => t.get('Quote', q.id)));
        const logs = (await t.all('QuoteActivityLog')).filter((l) => /Restored from auto-archive/.test(l.description || ''));
        const st = after.map((q) => q.lifecycle_state);
        const ok = rep.status === 403 && mgr.json?.restored === 2 && again.json?.restored === 0
          && st.join() === 'active,active,archived,archived,trashed' && after[1].manually_archived === true
          && after.every((q, i) => q.status === qs[i].status && Number(q.total) === 22600) && logs.length === 2;
        return t.result({
          result: ok ? t.NO : t.YES,
          steps: [
            'Five fake quotes, all auto-archived: Q-TEST-0011 Sold; Q-TEST-0012 Sold Paid in Full (also hidden by scheduling, manually_archived); Q-TEST-0013 Sent (unsold); Q-TEST-0014 Sold but deleted; Q-TEST-0015 Sold but in Trash.',
            'rep1 (a sales rep) runs "restore sold jobs" (restoreAutoArchivedSoldJobs).',
            'A sales manager runs it, then runs it again.',
          ],
          expected: 'Rep refused. Manager: Q-TEST-0011 and 0012 back to active with status, price and the scheduling flag unchanged; the other three untouched; one activity entry each; second run restores nothing.',
          observed: `Rep: HTTP ${rep.status} "${rep.json?.error || ''}". Manager: HTTP ${mgr.status}, restored ${mgr.json?.restored}, skipped ${mgr.json?.skipped}, errors ${mgr.json?.errors}. Second run: restored ${again.json?.restored}. States after: ${after.map((q) => `${q.quote_number} ${q.lifecycle_state}`).join(', ')}. Q-TEST-0012 manually_archived still ${after[1].manually_archived}. Activity entries: ${logs.length}.`,
          code: {
            says: 'The function refuses anyone but admin and sales_manager, reads only quotes that are archived, not deleted and Sold / Sold Paid in Full, re-checks each one, and clears only the three archive markers.',
            excerpts: [
              snip(t, RESTORE, /const role = String\(user\.role/, 0, 6, 'Role check'),
              snip(t, LIFE, /export function soldArchivedCandidateFilter/, 0, 6, 'Which quotes are picked'),
            ],
          },
          table: {
            title: 'Quotes after the restore',
            columns: [['quote_number', 'Quote'], ['status', 'Status'], ['is_deleted', 'Deleted'], ['manually_archived', 'Hidden by scheduling'], ['lifecycle_state', 'Lifecycle'], ['total', 'Total']],
            rows: after, highlight: ['lifecycle_state'],
          },
          where: `${RESTORE}:${lineNo(t, RESTORE, /const role = String\(user\.role/)}`,
          related: ok ? 'No issue.' : 'New.',
          note: 'A sold job that was moved on to Trash is not restored by this action (by design of the filter). Base44\'s list for the role sales_manager may differ from the lab\'s; the lab uses the role name the code checks.',
        });
      },
    },
    {
      id: 'C17', area: 'SharePoint documents', title: 'A sale in a region SharePoint does not know (e.g. Red Deer) fails silently',
      plain: 'When a quote is marked Sold, an automation files the contract and documents in the region\'s SharePoint site. Only four regions are mapped (Ontario, British Columbia, Calgary, Edmonton). A sale with any other region text stops with an error, and nobody is told.',
      why: 'The office relies on the SharePoint folder for the signed contract and paperwork. A missing folder is only noticed when the office goes looking.',
      see: 'No notification, email or activity entry for the Red Deer job; the automation log on Base44 shows the error.',
      impact: 'Sales in regions other than the four mapped ones (e.g. Red Deer) get no SharePoint folder, contract or paperwork filed, and nobody is told. The office finds out only when it looks for the documents.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and mark a quote with region "Red Deer" Sold.',
        'Wait for the SharePoint folder automation.',
        'Check notifications, email and the activity log: nothing reports a problem. On Base44 the automation log shows the error; SharePoint has no folder.',
      ],
      register: ['NEW-JRN-6'],
      async run(t) {
        const e = t.svc();
        const wf = t.workflow('Create SharePoint Customer Folder on Quote Sold');
        const fire = async (q) => {
          const sold = await e.Quote.update(q.id, { status: 'Sold', sold_date: today() });
          return (await t.fire('Create SharePoint Customer Folder on Quote Sold', { entity_id: q.id, data: sold, old_data: q, changed_fields: ['status'] })).runs[0] || {};
        };
        const qa = await newQuote(t, { quote_number: 'Q-TEST-0021', region: 'Red Deer' });
        const qb = await newQuote(t, { quote_number: 'Q-TEST-0022', region: 'Ontario' });
        const m = await t.mark();
        const ra = await fire(qa);
        const rb = await fire(qb);
        const d = await t.since(m);
        const told = (d.created.Notification || []).length + d.emails.length + (d.created.QuoteActivityLog || []).length;
        const graph = d.outbox.filter((o) => /graph\.microsoft\.com/.test(o.name)).length;
        const silent = ra.status >= 400 && /No SharePoint site mapped/.test(ra.json?.error || '') && told === 0;
        return t.result({
          result: silent ? t.YES : t.NO,
          steps: [
            'Two fake quotes for PAT EXAMPLE: Q-TEST-0021 with region "Red Deer" (a region the Quote Builder offers) and Q-TEST-0022 with region "Ontario".',
            `Each is marked Sold and the automation "${wf.name}" fires (its condition: status changed and is "Sold"; true for both), calling createSharePointCustomerFolder.`,
          ],
          expected: 'Both jobs get their SharePoint folder, or a failure is reported to the office or an admin (a notice).',
          observed: `Red Deer: HTTP ${ra.status} "${ra.json?.error || JSON.stringify(ra.json)}". Ontario: HTTP ${rb.status} "${rb.json?.error || 'ok'}" after ${graph} SharePoint (Graph) request(s). Notifications, emails or activity entries created: ${told}.`,
          code: {
            says: 'The region is looked up in a fixed map of four names; any other value throws "No SharePoint site mapped". The function only returns the error to the automation; it does not notify anyone or mark the quote.',
            excerpts: [
              snip(t, SPLIB, /export const REGION_TO_SITE/, 0, 6, 'Only four regions'),
              snip(t, SPLIB, /if \(!siteName\) throw new Error/, 1, 1, 'Unknown region: error'),
              snip(t, SPFOLDER, /catch \(error\) \{/, 0, 3, 'Error only logged and returned'),
            ],
          },
          table: {
            title: 'Automation results',
            columns: [['quote', 'Quote'], ['region', 'Region'], ['status', 'HTTP'], ['error', 'Error']],
            rows: [{ quote: 'Q-TEST-0021', region: 'Red Deer', status: ra.status, error: ra.json?.error }, { quote: 'Q-TEST-0022', region: 'Ontario', status: rb.status, error: rb.json?.error }],
            highlight: ['error'],
          },
          where: `${SPLIB}:${lineNo(t, SPLIB, /export const REGION_TO_SITE/)}; ${SPFOLDER}:${lineNo(t, SPFOLDER, /getSharePointDrive\(accessToken, region\)/)}`,
          related: 'NEW-JRN-6',
          note: 'SharePoint (Microsoft Graph) is blocked in the lab, so the Ontario job also fails here, at the first Graph request; that failure is a lab artefact. The Red Deer failure happens before any outside call and is the same on live.',
        });
      },
    },
    {
      id: 'C18', area: 'SharePoint documents', title: 'The admin SharePoint re-export includes deleted sold jobs and only reports the unmapped regions as a count',
      plain: 'Settings has a "re-export all sold jobs to SharePoint" tool. Only admins can run it (checked). It picks every quote with status Sold, including quotes that were deleted, and jobs in unmapped regions are just counted as "skipped" without naming them.',
      why: 'A deleted job would be written back into the customer folders, and the office cannot tell which jobs have no folder.',
      see: 'Settings > SharePoint export: total includes the deleted job; "skipped: 1" with no quote number.',
      impact: 'Re-exporting writes deleted jobs back into customer folders, and the office cannot tell which jobs were skipped for having no mapped region. The deleted-job part is a new finding.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open Settings > SharePoint export (a rep is refused).',
        'With one deleted sold quote and one sold quote in Red Deer in the data, run "re-export all sold jobs".',
        'Read the result: the total includes the deleted job, and "skipped: 1" names no quote.',
      ],
      register: ['NEW-JRN-6'],
      async run(t) {
        await newQuote(t, { quote_number: 'Q-TEST-0031', status: 'Sold' });
        await newQuote(t, { quote_number: 'Q-TEST-0032', status: 'Sold', is_deleted: true });
        await newQuote(t, { quote_number: 'Q-TEST-0033', status: 'Sold', region: 'Red Deer' });
        await newQuote(t, { quote_number: 'Q-TEST-0034', status: 'Sent' });
        const rep = await t.callAs('rep1@example.com', 'exportSoldQuoteDocuments', { offset: 0, batchSize: 10 }, 'user');
        const adm = await t.callAs('admin.test@example.test', 'exportSoldQuoteDocuments', { offset: 0, batchSize: 10 }, 'admin');
        const tried = (adm.json?.errors || []).map((x) => x.quoteNumber);
        const deletedIncluded = tried.includes('Q-TEST-0032');
        return t.result({
          result: rep.status === 403 && deletedIncluded ? t.CONFIRM : rep.status !== 403 ? t.YES : t.NO,
          steps: [
            'Four fake quotes: Q-TEST-0031 Sold (Ontario), Q-TEST-0032 Sold but deleted (Ontario), Q-TEST-0033 Sold in "Red Deer", Q-TEST-0034 Sent.',
            'rep1 (sales rep) runs exportSoldQuoteDocuments; then an admin runs it.',
          ],
          expected: 'Rep refused. Admin export covers the live sold Ontario job only, and names the job it could not file.',
          observed: `Rep: HTTP ${rep.status} "${rep.json?.error || ''}". Admin: HTTP ${adm.status}, total ${adm.json?.total}, processed ${adm.json?.processed}, skipped ${adm.json?.skipped}, jobs attempted: ${tried.join(', ') || '(none)'}.`,
          code: {
            says: 'The tool checks for the admin role, then keeps every quote whose status is Sold / Sold Paid in Full and whose region is in the four-region map. It never looks at is_deleted, and the other sold jobs are only counted.',
            excerpts: [snip(t, SPEXPORT, /if \(user\.role !== 'admin'\)/, 0, 19, 'Admin only; selection ignores deleted flag')],
          },
          table: {
            title: 'Jobs the export tried to file',
            columns: [['quoteNumber', 'Quote'], ['error', 'Result in the lab']],
            rows: adm.json?.errors || [], highlight: ['quoteNumber'],
          },
          where: `${SPEXPORT}:${lineNo(t, SPEXPORT, /const soldQuotes = allQuotes\.filter/)}`,
          related: 'NEW-JRN-6 (unmapped regions); deleted jobs: New.',
          note: 'SharePoint is blocked in the lab, so every attempted job ends as an error here; which jobs were attempted is what matters. Whether a deleted sold job should still be archived is an owner decision. The tool reads at most 2,000 quotes.',
        });
      },
    },
    {
      id: 'C19', area: 'Customer signature', title: 'The signing function accepts a 3 MB "signature" that is not an image',
      plain: 'The public signing page sends the drawn signature as an image. The function saves whatever it receives as the signature, with no size limit, no resizing and no check that it is an image. On live, Base44 then rejects very large signatures with "Field \'customer_signature\' exceeds the maximum allowed size", and the customer cannot sign.',
      why: 'The register records customers who failed to sign 5 times because the signature was too large. Nothing in the function shrinks or checks it, so it will happen again.',
      see: 'Signed Contracts: Q-TEST-0001 is Sold with a "signature" of 3 MB of text.',
      impact: 'Customers on large or high-resolution screens can be blocked from signing (lost or delayed sales, calls to the office). The same gap lets anyone on the internet, with no login, store arbitrary content as a legal signature.',
      reproduce: [
        '(developer) Have a quote that is Sent (not Sold).',
        '(developer) With no login, call submitCustomerSignature with quote_id = that quote, customer_printed_name = "PAT EXAMPLE" and customer_signature = a 3 MB text that is not an image (or a very large PNG data URL).',
        'Open the quote in the app as admin: it is Sold and the signature field holds the 3 MB text.',
        'On live Base44, the same call with a large real signature fails with "exceeds the maximum allowed size".',
      ],
      register: ['L2'],
      async run(t) {
        const q = await newQuote(t);
        const huge = 'data:text/plain;base64,' + 'A'.repeat(3 * 1024 * 1024);
        const res = await t.call('submitCustomerSignature', { quote_id: q.id, customer_signature: huge, customer_printed_name: 'PAT EXAMPLE', customer_signature_date: today() });
        const after = await t.get('Quote', q.id);
        const logs = (await t.all('CustomerSignatureLog')).filter((l) => l.quote_id === q.id);
        const stored = String(after?.customer_signature || '').length;
        const accepted = res.status === 200 && stored >= huge.length;
        return t.result({
          result: accepted ? t.YES : t.NO,
          steps: [
            'A fake quote Q-TEST-0001 for PAT EXAMPLE, status Sent.',
            'With no login (as the public signing page does), submitCustomerSignature is called with a 3 MB text (not an image) as the signature.',
          ],
          expected: 'The function checks the signature is a PNG/JPEG image of reasonable size (or shrinks it), and refuses anything else with a clear message.',
          observed: `HTTP ${res.status}. Quote status after: ${after?.status}. Stored signature length: ${stored.toLocaleString('en-US')} characters, starts "${String(after?.customer_signature || '').slice(0, 24)}...". Backup signature log entries: ${logs.length}.`,
          code: {
            says: 'The function only checks that quote_id and customer_signature are present, then writes the signature as received onto the quote and into the backup log.',
            excerpts: [snip(t, SIGN, /const \{ quote_id, customer_signature/, 0, 5, 'Only presence is checked'), snip(t, SIGN, /const updateData: Record<string, unknown> = \{ customer_signature/, 0, 1, 'Saved as received')],
          },
          where: `${SIGN}:${lineNo(t, SIGN, /if \(!quote_id \|\| !customer_signature\)/)},${lineNo(t, SIGN, /const updateData: Record<string, unknown>/)}`,
          related: 'L2',
          note: 'The local platform has no field size limit, so the live failure ("exceeds the maximum allowed size") cannot happen here; what is shown is that nothing in the function limits or checks the signature. Base44\'s exact limit needs a live check.',
        });
      },
    },
    {
      id: 'C20', area: 'Contract document', title: 'A $10,000 private contract shows four payment boxes adding up to $14,000',
      plain: 'Private (non-Home Depot) contracts print the payment schedule in boxes. The builder works out 40/40/20 but prints four boxes and uses the second 40% twice: Deposit, Due Upon Start, Due Mid-Project, Due on Completion.',
      why: 'The customer signs a contract whose payment boxes ask for 140% of the price shown beside them.',
      see: 'The signed-contract PDF for a private $10,000 job: Deposit $4,000, Due Upon Start $4,000, Due Mid-Project $4,000, Due on Completion $2,000, Total $10,000.',
      impact: 'Every private contract misstates the payment schedule by 40% of the price. Customers may refuse to pay or dispute the contract, and staff cannot rely on the signed document for collection.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173 and open a quote marked Private with a total of $10,000.',
        'Open the contract preview (or have the customer sign so the signed contract is emailed).',
        'Read the payment boxes under the totals: four boxes of $4,000 / $4,000 / $4,000 / $2,000 next to Total $10,000.00.',
      ],
      register: ['NEW-G3-9'],
      async run(t) {
        const { html, run } = await soldContractHtml(t, { is_private: true, subtotal: 8849.56, tax_amount: 1150.44, total: 10000 });
        const boxes = {};
        for (const m of html.matchAll(/<span class="tl">(Deposit Upon Signing|Due Upon Start|Due Mid-Project|Due on Completion|Total)<\/span><span class="tv">([^<]*)<\/span>/g)) boxes[m[1]] = m[2];
        const parse = (s) => Number(String(s || '').replace(/[^0-9.]/g, ''));
        const sched = ['Deposit Upon Signing', 'Due Upon Start', 'Due Mid-Project', 'Due on Completion'];
        const sum = sched.reduce((a, k) => a + parse(boxes[k]), 0);
        const bad = Math.abs(sum - 10000) > 0.01;
        return t.result({
          result: !html ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            'A fake private quote (is_private) for PAT EXAMPLE: total $10,000 (subtotal $8,849.56 + tax $1,150.44), signed by the customer, one service line.',
            `The quote becomes Sold and the "Notify Quote Sold" automation runs notifyQuoteSold (HTTP ${run.status}), which builds the signed contract and sends it to the PDF service (blocked; the lab reads the HTML that would have been printed).`,
          ],
          expected: 'Payment boxes that add up to the $10,000 total (40/40/20: $4,000 / $4,000 / $2,000).',
          observed: html ? `Payment boxes: ${sched.map((k) => `${k} ${boxes[k] || '(missing)'}`).join(', ')}; Total box ${boxes.Total || '(missing)'}. The boxes add up to $${sum.toLocaleString('en-US', { minimumFractionDigits: 2 })}.` : 'No contract HTML was produced.',
          code: {
            says: 'p1, p2 and p3 are 40%, 40% and 20% of the total, but the template prints p1, p2, p2 and p3.',
            excerpts: [snip(t, BUILD, /const p1 = total \* 0\.40;/, 0, 2, 'Three amounts'), snip(t, BUILD, /<span class="tl">Deposit Upon Signing<\/span>/, 0, 7, 'Four boxes, p2 used twice')],
          },
          table: { title: 'Payment boxes on the private contract', columns: [['box', 'Box'], ['amount', 'Printed amount']], rows: [...sched, 'Total'].map((k) => ({ box: k, amount: boxes[k] || '(missing)' })), highlight: ['amount'] },
          where: `${BUILD}:${lineNo(t, BUILD, /const p1 = total \* 0\.40;/)},${lineNo(t, BUILD, /<span class="tl">Due Mid-Project<\/span>/)}; src/lib/contractUtils.js (browser copy, same template)`,
          related: 'NEW-G3-9',
          note: 'The browser preview (src/lib/contractUtils.js) has the same template; only the server copy is run here.',
        });
      },
    },
    {
      id: 'C21', area: 'Contract document', title: 'A private contract with a lower-case postal code ("l6t 5j6") prints an empty Postal box',
      plain: 'The private contract splits the customer address into street, city, province and postal code. The postal-code pattern only matches capital letters, so "l6t 5j6" is not found and the Postal box is left empty.',
      why: 'Addresses are typed by reps and often in lower case. The signed contract then lacks the customer\'s postal code.',
      see: 'Private contract for 1 TEST ST, Brampton, ON, l6t 5j6: the Postal box is blank.',
      impact: 'Signed private contracts can be missing part of the customer\'s address, which weakens the document if it is ever disputed and confuses permit or delivery paperwork that copies it.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a quote marked Private.',
        'Set the customer address to "1 Test St, Brampton, ON, l6t 5j6" (lower-case postal code) and save.',
        'Open the contract preview: the Postal box is empty. Change the postal code to upper case: it appears.',
      ],
      register: ['NEW-G4-10'],
      async run(t) {
        const { html, run } = await soldContractHtml(t, { is_private: true, customer_address: '1 Test St, Brampton, ON, l6t 5j6' });
        const postal = (html.match(/<td class="label">Postal:<\/td><td>([^<]*)<\/td>/) || [])[1];
        const { html: upper } = await soldContractHtml(t, { is_private: true, quote_number: 'Q-TEST-0002', customer_address: '1 Test St, Brampton, ON, L6T 5J6' });
        const postalUpper = (upper.match(/<td class="label">Postal:<\/td><td>([^<]*)<\/td>/) || [])[1];
        const bad = postal === '' && /L6T/.test(postalUpper || '');
        return t.result({
          result: postal == null ? t.INFO : bad ? t.YES : t.NO,
          steps: [
            'A fake private quote Q-TEST-0001 (signed) with customer address "1 Test St, Brampton, ON, l6t 5j6".',
            `It becomes Sold and the "Notify Quote Sold" automation runs notifyQuoteSold (HTTP ${run.status}); the lab reads the contract HTML sent to the (blocked) PDF service.`,
            'For comparison, the same with "L6T 5J6" in capitals (Q-TEST-0002).',
          ],
          expected: 'The Postal box shows the postal code in both cases (ideally as "L6T 5J6").',
          observed: `Lower-case address: Postal box "${postal ?? '(not found)'}". Upper-case address: Postal box "${postalUpper ?? '(not found)'}".`,
          code: {
            says: 'The postal code is found with /[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d/, which has no case-insensitive flag.',
            excerpts: [snip(t, BUILD, /if \(addressParts\.length >= 4\) \{/, 0, 6, 'Capital letters only')],
          },
          where: `${BUILD}:${t.findLines(BUILD, /match\(\/\[A-Z\]\\d\[A-Z\]\\s\?\\d\[A-Z\]\\d\/\)/).join(',')}`,
          related: 'NEW-G4-10',
        });
      },
    },
    {
      id: 'C22', area: 'Contract document', title: 'A change order prints "Removed : Niche" instead of "Removed: Niche"',
      plain: 'Change-order (add-on) contracts remove the words "after signing" from line names before printing. The replacement leaves a space, so "Removed after signing: Niche" prints as "Removed : Niche".',
      why: 'A small wording fault, but it is on the document the customer signs for a change.',
      see: 'The signed change-order PDF: the line reads "Removed : Niche".',
      impact: 'Customers see sloppy wording on a signed change order. No money is affected.',
      reproduce: [
        'Log in as a rep at http://127.0.0.1:5173 and open a change order (add-on) of a sold job.',
        'Add a service line named "Removed after signing: Niche" and save.',
        'Open the change-order contract preview: the line reads "Removed : Niche".',
      ],
      register: ['NEW-G3-8'],
      async run(t) {
        const parent = await newQuote(t, { quote_number: 'Q-TEST-0100', status: 'Sold', sold_date: today() });
        const { html, run } = await soldContractHtml(t, { quote_number: 'Q-TEST-0100-A1', parent_quote_id: parent.id, renovation_type: 'Add-on', subtotal: 500, tax_amount: 65, total: 565 }, [{ line_item_name: 'Removed after signing: Niche', service_type: 'Tile', quantity: 1, unit_price: 500, total_price: 500 }]);
        const m = html.match(/Removed\s*:?\s*:\s*Niche|Removed[^<]{0,20}Niche/);
        const printed = m ? m[0] : null;
        return t.result({
          result: printed == null ? t.INFO : printed === 'Removed : Niche' ? t.YES : t.NO,
          steps: [
            'A fake sold job Q-TEST-0100 and a signed change order Q-TEST-0100-A1 for it ($565) with one line named "Removed after signing: Niche".',
            `The change order becomes Sold and the "Notify Quote Sold" automation runs notifyQuoteSold (HTTP ${run.status}); the lab reads the change-order contract HTML sent to the (blocked) PDF service.`,
          ],
          expected: 'The line prints as "Removed: Niche".',
          observed: `The line prints as "${printed ?? '(not found)'}".`,
          code: {
            says: 'stripAfterSigning replaces "after signing" (with the spaces around it) by one space, so the space before the colon remains.',
            excerpts: [snip(t, BUILD, /const stripAfterSigning = /, 2, 0, 'Replaced by a space')],
          },
          where: `${BUILD}:${lineNo(t, BUILD, /const stripAfterSigning = /)}; src/lib/afsChangeRows.js`,
          related: 'NEW-G3-8',
        });
      },
    },
    {
      id: 'C23', area: 'Contract value lock', title: 'After the background SKU fix, an admin can no longer save a wording change on the sold job',
      plain: 'When a sold job\'s material is missing its SKU, a background fix (reconcileAfsMissingSku) copies the SKU from the job\'s AFS add-on onto the material line. The SKU is part of the locked contract scope, so from then on every line-item save of that job is refused as a "price change", even a wording-only edit.',
      why: 'Staff cannot correct descriptions or notes on the job, and the error tells them the contract value is locked, which is misleading.',
      see: 'Quote Builder, sold job Q-TEST-0001: saving a changed description gives "This contract value is locked (Sold/signed)...".',
      impact: 'Sold jobs touched by the SKU fix become uneditable for line items, even for admins and finance, until an admin, finance or a contract admin corrects the lock by hand. Work orders and material lists can stay wrong because nobody can fix the wording.',
      reproduce: [
        'Log in as admin at http://127.0.0.1:5173. Have a sold, locked job with a material line (e.g. LAB VANITY 36IN) with no SKU, and an AFS add-on whose archived line for the same material has a SKU.',
        'Run the AFS missing-SKU reconciliation for that job (admin tool, or reconcileAfsMissingSku with quote_id).',
        'Open the sold job in the Quote Builder, change only a line description, and save.',
        'The save is refused with "This contract value is locked..."; the activity log shows contract_value_lock_blocked.',
      ],
      register: ['D39'],
      async run(t) {
        const e = t.svc();
        const q = await newQuote(t);
        const svc = await e.ServiceLineItem.create({ quote_id: q.id, line_item_name: 'VANITY INSTALL', service_type: 'Plumbing', quantity: 1, unit_price: 20000, total_price: 20000, description: 'Install vanity' });
        const mat = await e.MaterialLineItem.create({ quote_id: q.id, material: 'LAB VANITY 36IN', sku: '', quantity: 1, unit_price: 0, material_allowance: 0, source: 'Home Depot' });
        await sellAndLock(t, q);
        const save = async (label) => {
          const services = (await e.ServiceLineItem.filter({ quote_id: q.id })).map((s) => ({ ...s, description: `Install vanity (${label})` }));
          const materials = await e.MaterialLineItem.filter({ quote_id: q.id });
          return t.callAs('admin.lab@example.test', 'saveQuoteLineItems', { quoteId: q.id, services, materials }, 'admin');
        };
        const before = await save('wording edit 1');
        const addon = await e.Quote.create({ quote_number: 'Q-TEST-0001-AFS', parent_quote_id: q.id, renovation_type: 'AFS Add-on', status: 'Sold', customer_name: 'PAT EXAMPLE', store_number: '7001', region: 'Ontario', total: 0 });
        await e.MaterialLineItem.create({ quote_id: addon.id, material: 'LAB VANITY 36IN', sku: '1001234567', quantity: 1, unit_price: 0, source: 'AFS Archive' });
        const fix = await t.callAs('admin.lab@example.test', 'reconcileAfsMissingSku', { quote_id: q.id }, 'admin');
        const matAfter = await t.get('MaterialLineItem', mat.id);
        const after = await save('wording edit 2');
        const blocked = (await t.all('QuoteActivityLog')).filter((l) => l.quote_id === q.id && l.action === 'contract_value_lock_blocked');
        const bad = before.status === 200 && matAfter?.sku === '1001234567' && after.status === 403;
        return t.result({
          result: bad ? t.YES : t.NO,
          steps: [
            'A fake $22,600 quote with a service line VANITY INSTALL and a material LAB VANITY 36IN with no SKU; it is marked Sold and the lock automation freezes it (scope snapshot includes the empty SKU).',
            'An admin saves the line items with only the service description changed: allowed (control).',
            'The job gets an AFS add-on whose archived line for LAB VANITY 36IN has SKU 1001234567. An admin runs reconcileAfsMissingSku for the job.',
            'The admin saves again with only the description changed.',
          ],
          expected: 'Filling in a missing SKU does not change the price, so wording edits still save after the fix (or the fix updates the lock\'s scope too).',
          observed: `First wording save: HTTP ${before.status}. SKU fix: HTTP ${fix.status}, resolved ${fix.json?.resolved_count ?? '?'}; material SKU now "${matAfter?.sku}". Second wording save: HTTP ${after.status} ${JSON.stringify(after.json?.error || after.json).slice(0, 140)}. "Lock blocked" log entries: ${blocked.length}.`,
          code: {
            says: 'The locked scope and the comparison key both include each material\'s SKU. The SKU fix writes the SKU onto the line but not into the lock, so every later save differs from the lock and is refused.',
            excerpts: [snip(t, LOCKLIB, /m\.sku \|\| '',$/, 2, 3, 'SKU is part of the priced scope key'), snip(t, SAVE, /if \(pricedScopeChanged\(baseline, services, materials\)\)/, 4, 0, 'Save refused when the key differs from the lock')],
          },
          where: `${LOCKLIB}:${lineNo(t, LOCKLIB, /m\.sku \|\| '',$/)}; ${SAVE}:${lineNo(t, SAVE, /pricedScopeChanged\(baseline/)}; base44/functions/reconcileAfsMissingSku/entry.ts`,
          related: 'D39',
        });
      },
    },
    {
      id: 'C24', area: 'Customer signature', title: 'Signing makes the job Sold at once: no cooling-off end date is recorded and the documentation check is not run',
      plain: 'The contract gives the customer 10 days to cancel. E-signing marks the quote Sold and locks the price immediately; nothing records when the 10 days end or holds ordering until then. The signing also does not evaluate documentation (drawing/photo, SKUs); only a staff save in the Quote Builder sets that status.',
      why: 'Materials can be ordered inside the cancellation window, and jobs signed online sit without a documentation status until a rep or manager opens and saves them in the Quote Builder.',
      see: 'Quote Q-TEST-0001 right after signing: status Sold, no cooling-off date, documentation status still "pending" (as created).',
      impact: 'If a customer cancels within 10 days after materials were ordered, Tri Coast carries the cost. Documentation problems on e-signed jobs are found late, which delays scheduling. The owner decides the rule.',
      reproduce: [
        '(developer) Have a Sent quote with no drawing/photo attachments.',
        '(developer) With no login, call submitCustomerSignature with quote_id, a small signature image and customer_printed_name (as the public signing page does).',
        'Log in as admin at http://127.0.0.1:5173 and open the quote: status Sold, contract locked, no "cancel by" date anywhere, documentation status still "pending".',
        'Open and save it in the Quote Builder: only now is a documentation status set.',
      ],
      register: ['NEW-JRN-10'],
      async run(t) {
        const q = await newQuote(t);
        const res = await t.call('submitCustomerSignature', { quote_id: q.id, customer_signature: 'data:image/png;base64,iVBORw0KGgo=', customer_printed_name: 'PAT EXAMPLE', customer_signature_date: today() });
        const after = await t.get('Quote', q.id);
        const coolingKeys = Object.keys(after || {}).filter((k) => /cool|cancel_by|rescission|cancellation/i.test(k));
        return t.result({
          result: t.CONFIRM,
          steps: [
            'A fake quote Q-TEST-0001 for PAT EXAMPLE, status Sent, no drawing or photo attachments.',
            'With no login (as the public signing page does), submitCustomerSignature is called with a small signature image.',
          ],
          expected: 'Owner decision: either the job waits (or is marked) until the 10-day cancellation window ends, with its end date recorded, and signing runs the documentation check; or the current behaviour is intended.',
          observed: `HTTP ${res.status}. Status after signing: ${after?.status}; contract_value_locked: ${after?.contract_value_locked}. Cooling-off/cancel-by fields on the quote: ${coolingKeys.join(', ') || 'none'}. documentation_status: "${after?.documentation_status ?? '(not set)'}" (before signing: "${q.documentation_status ?? '(not set)'}", so signing did not evaluate it).`,
          code: {
            says: 'Signing writes the signature, date and status Sold in one update and then creates the value lock. It never writes documentation_status or any date for the end of the cancellation window. The contract text promises the 10-day cancellation right.',
            excerpts: [snip(t, SIGN, /const updateData: Record<string, unknown> = \{ customer_signature/, 3, 1, 'Sold at signing'), snip(t, BUILD, /You may cancel this agreement at any time during the period that ends/, 0, 0, 'What the contract promises')],
          },
          where: `${SIGN}:${lineNo(t, SIGN, /const updateData: Record<string, unknown>/)}; ${BUILD}:${t.findLines(BUILD, /ten \(10\) days<\/strong> after the day/).join(',')}; src/pages/QuoteBuilder.jsx:${lineNo(t, 'src/pages/QuoteBuilder.jsx', /documentation_status: newDocStatus/)}`,
          related: 'NEW-JRN-10 (pending owner decision)',
          note: 'That deposit verification immediately starts the materials list and order is covered by the materials stage, not here.',
        });
      },
    },
  ],
};
