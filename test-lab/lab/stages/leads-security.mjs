// Stage 1: Leads — security review findings (LX tests). Background steps of the
// Leads stage that answer requests with no login (or let any rep change records
// that are not theirs). Each test proves the gap with the app's real code on fake
// data. Merged into the Leads stage (same key).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../repo');
const F = (n) => `base44/functions/${n}/entry.ts`;
const PROGRESS = F('autoProgressLead');
const SOLD = F('syncLeadStatusOnQuoteSold');
const NUDGE = F('notifyLeadNudge');
const STALE_NEW = F('notifyStaleNewLeads');
const STALE = F('staleLadReminder');
const DUPES = F('notifyDataAdminDuplicates');
const CLEANUP = F('sendLeadCleanupReminder');
const WEEKLY = F('weeklyRepSummaryEmail');
const POLL = F('pollOutlookInboxForLeads');
const PARSE = F('parseOutlookLeadEmail');
const AICALL = 'base44/shared/aiCalling.ts';
const ACT_DEF = 'base44/entities/LeadActivity.jsonc';
const REACT = 'src/components/leads/ActivityReactions.jsx';

// ---- Small helpers for this file (not in the kit) ----

function snip(t, file, re, before, after, label) {
  const at = t.findLines(file, re)[0];
  if (!at) throw new Error(`code pattern ${re} not found in ${file}`);
  return t.codeAt(file, at - before, at + after, label);
}
const lineNo = (t, file, re) => t.findLines(file, re)[0] || '?';
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const toList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** Lab admin accounts (the owner's logins) survive resets; never show their addresses. */
const shown = (e) => (/@example\.(test|com)$/i.test(String(e)) ? e : '(a lab admin account)');
const realEmails = (list) => (list || []).filter((e) => toList(e.to).length);
const fmtEmails = (list) => (list.length ? list.map((e) => `"${e.subject}" to ${toList(e.to).map(shown).join(', ')}`).join('; ') : 'none');
const short = (v, n = 500) => { const s = JSON.stringify(v); return s && s.length > n ? `${s.slice(0, n)}…` : s; };

/** A lead saved straight into the test DB. */
function newLead(t, extra = {}) {
  return t.svc().Lead.create({
    customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-0001', address: '1 EXAMPLE STREET',
    city: 'TESTVILLE', region: 'Ontario', store_number: '7001', store_name: 'TESTVILLE', renovation_type: '4 Piece Bathroom',
    status: 'New', source: 'Home Depot', assigned_to_email: 'rep1@example.com', assigned_to_name: 'Test Rep One', ...extra,
  });
}

/** Entity data rules (base44/entities/*.jsonc "rls"): the lab does not enforce them, so tests evaluate them here. */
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
    const want = String(v).replace('{{user.email}}', user.email).replace('{{user.id}}', user.id);
    const have = k.startsWith('data.') ? rec[k.slice(5)] : rec[k];
    if (typeof v === 'string' && /\{\{/.test(v)) return have != null && String(have).toLowerCase() === want.toLowerCase();
    throw new Error(`rule shape not understood: ${k}`);
  });
}

export default {
  key: 'leads',
  cases: [
    // ------------------------------------------------------------------ LX01
    {
      id: 'LX01', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can switch a fresh lead from New to In Progress, so nobody chases it',
      plain: 'When a rep logs a call, an automation moves the lead from New to In Progress. The step that does this has no login check and never checks that a call was really logged. Anyone on the internet who knows the app’s address, no login needed, can send it a lead id and the lead becomes In Progress.',
      why: 'Many safety nets look only at New leads: the 24-hour rep nudge, the "stuck in New" alert to sales managers, and the AI call queue (only New and Pending leads are called). A lead moved this way silently drops out of all of them.',
      see: 'Leads page: PAT EXAMPLE shows In Progress although its activity box has no call, email or note.',
      impact: 'A competitor (or anyone) could quietly stop Tri Coast from following up fresh Home Depot leads. Lead ids are handed out by another open step (the 24-hour nudge "trial run", leads:L11).',
      reproduce: [
        '(developer) Without signing in, call notifyLeadNudge with {dry_run: true}: it lists waiting leads with their ids (leads:L11).',
        '(developer) Without signing in, call autoProgressLead with {lead_id: <PAT EXAMPLE\'s id>, type: "phone_call"}.',
        'Log in as admin, open Leads: PAT EXAMPLE is In Progress; its activity box shows no call.',
        '(developer) Call notifyLeadNudge {dry_run: true} again: PAT is no longer listed.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        await t.user('manager.lab@example.test', 'sales_manager', { full_name: 'Lab Sales Manager', region: 'Ontario' });
        const lead = await newLead(t, { customer_name: 'PAT EXAMPLE', assigned_at: hoursAgo(6 * 24) });
        await t.setFields('Lead', lead.id, { created_date: hoursAgo(6 * 24) });
        const dry1 = await t.call('notifyLeadNudge', { dry_run: true });
        const stale1 = await t.call('notifyStaleNewLeads', {});
        const leakedId = (dry1.json?.candidates || [])[0]?.lead_id || null;
        const actsBefore = (await e.LeadActivity.filter({ lead_id: lead.id })).length;
        const r = await t.call('autoProgressLead', { lead_id: leakedId || lead.id, type: 'phone_call' });
        const after = await t.get('Lead', lead.id);
        const actsAfter = (await e.LeadActivity.filter({ lead_id: lead.id })).length;
        const dry2 = await t.call('notifyLeadNudge', { dry_run: true });
        const stale2 = await t.call('notifyStaleNewLeads', {});
        const listed2 = (dry2.json?.candidates || []).some((c) => c.lead_id === lead.id);
        const moved = r.status === 200 && after.status === 'In Progress';
        return t.result({
          result: moved ? t.YES : t.NO,
          steps: [
            'PAT EXAMPLE: a New lead assigned to rep1 six days ago, never contacted (no activity). A sales manager exists.',
            'With no login, notifyLeadNudge {dry_run: true} is called (this hands out lead ids, leads:L11), and the "stuck in New" check (notifyStaleNewLeads) is run.',
            'With no login, autoProgressLead is called with PAT\'s lead id (taken from that list) and type "phone_call". No call is logged anywhere.',
            'The nudge list and the "stuck in New" check are run again.',
          ],
          expected: 'A request with no login is refused, and a lead only moves when a real call/email/follow-up is logged on it. PAT stays New and stays on the nudge list and in the stale alert.',
          observed: `Nudge list before: ${dry1.json?.considered ?? 0} lead(s)${leakedId ? ', including PAT\'s id' : ''}. Stuck-in-New check before: ${short(stale1.json?.stale_count ?? stale1.json)} stale lead(s). autoProgressLead with no login: HTTP ${r.status} ${short(r.json)}. PAT now: status "${after.status}". Activity records on PAT: ${actsBefore} before, ${actsAfter} after (no call exists). Nudge list after: ${dry2.json?.considered ?? 0} lead(s), PAT listed: ${listed2 ? 'yes' : 'no'}. Stuck-in-New check after: "${stale2.json?.message || short(stale2.json)}".`,
          code: {
            says: 'No login check: the lead id and the activity type are taken from the request as they are, the lead is loaded and changed with full access. Nothing checks that an activity record exists. The nudge, the stale alert and the AI call queue only look at New (and Pending) leads.',
            excerpts: [
              t.codeAt(PROGRESS, 5, 35, 'autoProgressLead: no caller check, no activity check'),
              snip(t, NUDGE, /Lead\.filter\(\{ status: 'New' \}/, 0, 0, '24-hour nudge: New leads only'),
              snip(t, STALE_NEW, /Lead\.filter\(\{ status: 'New' \}/, 0, 0, 'Stuck-in-New alert: New leads only'),
              snip(t, AICALL, /export const ELIGIBLE_STATUSES/, 0, 0, 'AI call queue: New and Pending only'),
            ],
          },
          where: `${PROGRESS}:5-32`,
          related: 'Security review V-A-06; related leads:L10 (its note), leads:L11, NEW-N1, S10.',
          note: 'The lab calls the function with no login, the way the internet reaches it on live (Base44 deploys each function as a public web address). Live check: call autoProgressLead with an unknown lead id from outside the app; a "Lead not found" answer instead of a login error confirms it is open.',
          evidence: { lead_id: lead.id, status_after: after.status, nudge_before: dry1.json?.considered, nudge_after: dry2.json?.considered, stale_before: stale1.json?.stale_count ?? null, stale_after: stale2.json },
        });
      },
    },

    // ------------------------------------------------------------------ LX02
    {
      id: 'LX02', area: 'Security', severity: 'High',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can mark any lead as Sold, so it drops out of the rep’s pipeline and reminders',
      plain: 'When a quote is marked Sold, an automation marks its lead Sold too. The step that does it has no login check and does not look for a Sold quote. Anyone on the internet who knows the app’s address, no login needed, can send it a lead id and the lead becomes Sold.',
      why: 'A Sold lead leaves the open-lead lists, the 24-hour nudge, the stale-lead reminders and the monthly clean-up count. The customer is never called, and sales figures count a sale that did not happen.',
      see: 'Leads page: PAT EXAMPLE shows Sold, but there is no quote for PAT anywhere (Quotes page).',
      impact: 'Fresh Home Depot leads can be made to vanish from every follow-up list; the sale is lost and the reports are wrong. Lead ids come from the open nudge "trial run" (leads:L11).',
      reproduce: [
        '(developer) Without signing in, call notifyLeadNudge with {dry_run: true} and copy a lead_id.',
        '(developer) Without signing in, call syncLeadStatusOnQuoteSold with {lead_id: <that id>}.',
        'Log in as admin, open Leads: the lead shows Sold; the Quotes page has no quote for it.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const lead = await newLead(t, { customer_name: 'PAT EXAMPLE', assigned_at: hoursAgo(30) });
        const dry1 = await t.call('notifyLeadNudge', { dry_run: true });
        const leakedId = (dry1.json?.candidates || [])[0]?.lead_id || null;
        const r = await t.call('syncLeadStatusOnQuoteSold', { lead_id: leakedId || lead.id });
        const after = await t.get('Lead', lead.id);
        const quotes = (await e.Quote.list()).filter((q) => q.lead_id === lead.id);
        const dry2 = await t.call('notifyLeadNudge', { dry_run: true });
        const listed2 = (dry2.json?.candidates || []).some((c) => c.lead_id === lead.id);
        const sold = r.status === 200 && after.status === 'Sold';
        return t.result({
          result: sold ? t.YES : t.NO,
          steps: [
            'PAT EXAMPLE: a New lead assigned to rep1 30 hours ago; no quote exists.',
            'With no login, notifyLeadNudge {dry_run: true} is called; it lists PAT with the lead id.',
            'With no login, syncLeadStatusOnQuoteSold is called with that lead id only.',
            'The nudge list is read again.',
          ],
          expected: 'A request with no login is refused; a lead becomes Sold only when one of its quotes is really Sold.',
          observed: `Lead id handed out by the nudge list: ${leakedId ? 'yes' : 'no'}. syncLeadStatusOnQuoteSold with no login: HTTP ${r.status} ${short(r.json)}. PAT now: "${after.status}". Quotes for PAT: ${quotes.length}. Nudge list after: ${dry2.json?.considered ?? 0} lead(s), PAT listed: ${listed2 ? 'yes' : 'no'}.`,
          code: {
            says: 'No login or secret check; the lead id comes from the request and the lead is set to Sold with full access. No quote is looked up. The stale-lead reminder skips Sold leads.',
            excerpts: [
              t.codeAt(SOLD, 3, 31, 'syncLeadStatusOnQuoteSold: no caller check, no quote check'),
              snip(t, STALE, /\['Lost', 'Sold', 'No Opportunity'\]/, 0, 0, 'Stale-lead reminder skips Sold'),
              snip(t, NUDGE, /if \(dryRun\)/, 0, 11, 'The open trial run hands out lead ids'),
            ],
          },
          where: `${SOLD}:3-23`,
          related: 'Security review V-D-02; related leads:L11, NEW-N1, S10.',
          note: 'The lab calls the function with no login, as the internet reaches it on live. The automation "Sync Lead Status on Quote Sold" is the only intended caller.',
          evidence: { lead_id: lead.id, status_after: after.status, quotes: quotes.length },
        });
      },
    },

    // ------------------------------------------------------------------ LX03
    {
      id: 'LX03', area: 'Security', severity: 'High',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can list the lead inbox (subjects, senders, lead ids, customer names) for any period and make the AI re-read every email in it',
      plain: 'The 5-minute inbox check accepts optional "catch-up" settings meant for a one-time admin job: a start date or a number of hours to look back. Anyone on the internet who knows the app’s address, no login needed, can pass them. The check then hands every email in that period (up to 100 per request) to the AI email reader again, and answers with each email’s subject, sender, lead id and customer name.',
      why: 'It leaks customers’ names, emails and Home Depot order subjects, and the lead ids that unlock other open steps. Every request costs up to 100 AI reads, with no limit, on emails of any age. Old emails that were never turned into leads can become leads now.',
      see: 'Not visible on a screen. Base44 function logs would show pollOutlookInboxForLeads runs that were not started by the 5-minute schedule.',
      impact: 'Personal data leak (customer names and emails, order subjects, lead ids) and an unlimited AI bill: up to 100 AI calls per request, repeatable. Walking the date window back request by request reads the whole mailbox history.',
      reproduce: [
        '(developer) Without signing in, call pollOutlookInboxForLeads with {since_iso: "2020-01-01T00:00:00Z"}.',
        'The answer lists every inbox email since 2020 (up to 100): message id, subject, sender, date, and for each the lead id and customer name.',
        'Repeat the call: the AI reads the same emails again.',
      ],
      register: [],
      async run(t) {
        const A = t.A;
        const env = t.platform.env;
        const sent = [
          { booking_id: '701009101', customer_name: 'PAT EXAMPLE', email: 'pat.example@example.test', phone: '+1(555)010-9101', address: '9101 OLD ROAD' },
          { booking_id: '701009102', customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', phone: '+1(555)010-9102', address: '9102 OLD ROAD' },
          { booking_id: '701009103', customer_name: 'JO EXAMPLE', email: 'jo.example@example.test', phone: '+1(555)010-9103', address: '9103 OLD ROAD' },
        ];
        const msgs = sent.map((f) => A.deliver(f));
        // Email 1 was already turned into a lead long ago.
        const first = await A.parseEmail(msgs[0].id);
        // Make all three old (2024), well outside the normal 60-minute window.
        msgs.forEach((m, i) => { m.message.receivedDateTime = `2024-0${i + 3}-15T14:00:00Z`; });
        const leadsBefore = (await A.leads()).length;
        const graphMark = env.fetchCalls(/graph\.microsoft\.com\/v1\.0\/me\/mailFolders\/inbox\/messages/).length;
        const ai0 = t.platform.aiLogMark();
        const r1 = await t.call('pollOutlookInboxForLeads', { since_iso: '2020-01-01T00:00:00Z' });
        const ai1 = t.platform.aiLogSince(ai0);
        const aiMid = t.platform.aiLogMark();
        const r2 = await t.call('pollOutlookInboxForLeads', { since_iso: '2020-01-01T00:00:00Z' });
        const ai2 = t.platform.aiLogSince(aiMid);
        const listUrls = env.fetchCalls(/graph\.microsoft\.com\/v1\.0\/me\/mailFolders\/inbox\/messages/).slice(graphMark).map((c) => decodeURIComponent(c.url));
        const filterSent = (listUrls[0] || '').match(/\$filter=([^&]*)/)?.[1] || '(not seen)';
        const leadsAfter = await A.leads();
        const rows = (r1.json?.results || []).map((x) => {
          const p = (x.parse?.results || [])[0] || {};
          return { subject: x.subject, from: x.from, received: x.received, outcome: p.created ? 'new lead created' : /^duplicate_email/.test(p.reason || '') ? 'already a lead (read by the AI again)' : p.reason || (p.error ? `error: ${p.error}` : '—'), lead_id: p.lead_id || p.existing_lead_id || '—', customer: p.customer_name || '—' };
        });
        const leaked = r1.status === 200 && rows.length === 3 && rows.every((x) => x.subject && x.from) && rows.some((x) => x.lead_id !== '—');
        return t.result({
          result: leaked && ai1.length >= 3 ? t.YES : t.NO,
          steps: [
            'Three fake Home Depot lead emails (PAT, SAM, JO EXAMPLE) are put in the lab’s stand-in for the Outlook lead mailbox; PAT’s email is read once so PAT is already a lead.',
            'All three are dated 2024 (March to May), far outside the normal 60-minute window.',
            'With no login, pollOutlookInboxForLeads is called with {since_iso: "2020-01-01T00:00:00Z"}; then the same request again.',
            'The AI calls made by each request are counted (the AI is a scripted stand-in; no real AI is used).',
          ],
          expected: 'A request with no login is refused. The catch-up settings are for admins only, and the answer gives counts only, never subjects, senders, customer names or lead ids. An email already turned into a lead is not sent to the AI again.',
          observed: `First request: HTTP ${r1.status}, ${r1.json?.polled ?? 0} email(s) listed. Date filter the app sent to Outlook: "${filterSent}". Answer per email: ${rows.map((x) => `"${x.subject}" from ${x.from} (${x.received}) → ${x.outcome}, lead id ${x.lead_id}${x.customer !== '—' ? `, customer ${x.customer}` : ''}`).join('; ')}. AI reads: ${ai1.length} on the first request, ${ai2.length} on the second (including PAT’s email, already a lead). Leads: ${leadsBefore} before, ${leadsAfter.length} after${leadsAfter.length > leadsBefore ? ' (old emails that were never leads became leads now, and their reps were emailed "New Lead Assigned")' : ''}. Second request: HTTP ${r2.status}, ${r2.json?.polled ?? 0} email(s).`,
          code: {
            says: 'No login check. lookback_hours, since_iso and until_iso are taken from the request and put into the Outlook date filter as they are (not checked or encoded). Up to 100 emails are each handed to the lead-email reader, and the answer includes each email’s id, subject, sender, date and the reader’s result. The reader calls the AI before it checks for a duplicate, and its result carries the lead id and customer name.',
            excerpts: [
              t.codeAt(POLL, 27, 35, 'Catch-up settings taken from any caller'),
              t.codeAt(POLL, 46, 53, 'Put into the Outlook date filter unchecked'),
              t.codeAt(POLL, 88, 99, 'Subject, sender, date and lead result returned to the caller'),
              snip(t, PARSE, /const extracted = poLead \|\| await extractLeadFromEmail/, 0, 0, 'AI read first…'),
              snip(t, PARSE, /reason: 'duplicate_email', existing_lead_id/, 0, 0, '…duplicate check later'),
            ],
          },
          table: { title: 'What the request with no login returned', columns: [['subject', 'Subject'], ['from', 'Sender'], ['received', 'Received'], ['outcome', 'Outcome'], ['lead_id', 'Lead id'], ['customer', 'Customer']], rows, highlight: ['lead_id', 'customer'] },
          where: `${POLL}:27-35,46-53,88-99`,
          related: 'Security review V-C-04; related TC-U4, D10, AI-P1, AI-P7, NEW-N3, leads:L08, NEW-LEAD-1. Glossary: "Inbox check (5-minute poll)", "Email flood", "100-email limit per check".',
          note: `The lab’s mailbox stand-in returns every email it holds and ignores the date filter; on live, Outlook applies the filter the app sends, so the request reads exactly the emails since the start date (at most 100 per request). PAT’s email was first read once (${first.json?.results?.[0]?.created ? 'lead created' : 'no lead'}). Live check: whether the shared Outlook connection can read the whole mailbox history (it normally can).`,
          evidence: { graph_filter: filterSent, ai_first: ai1.length, ai_second: ai2.length, rows, leads_before: leadsBefore, leads_after: leadsAfter.length },
        });
      },
    },

    // ------------------------------------------------------------------ LX04
    {
      id: 'LX04', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can re-send the daily manager and data-admin lead digests as often as they like, and the answer gives the recipients’ email addresses',
      plain: 'Two daily lead emails, "stuck in New" (to sales managers) and "duplicate clients" (to data admins), are started by a timer. Their steps have no login check and do not remember that they already sent today. Anyone on the internet who knows the app’s address, no login needed, can start them again and again, and each answer lists who was emailed.',
      why: 'Managers’ and data admins’ inboxes fill with copies of real customer lists, so genuine alerts get ignored. The answer tells a stranger exactly which addresses belong to sales managers and data admins, which helps target phishing (see after:WX01).',
      see: 'Email Logs: five identical "Leads Stuck in New" emails to the sales manager within seconds.',
      impact: 'Inbox flooding with customer names, mail-provider quota and reputation used up, and the addresses of the people with the widest access handed to anyone who asks.',
      reproduce: [
        '(developer) Without signing in, call notifyStaleNewLeads with an empty body five times.',
        'Log in as admin, open Email Logs: five identical stale-lead emails to the sales manager.',
        '(developer) Each answer contains managers_notified with the manager’s address. notifyDataAdminDuplicates answers with data_admins_notified the same way.',
      ],
      register: [],
      async run(t) {
        await t.user('manager.lab@example.test', 'sales_manager', { full_name: 'Lab Sales Manager', region: 'Ontario' });
        await t.user('data.admin@example.test', 'data_admin', { full_name: 'Lab Data Admin' });
        const old = await newLead(t, { customer_name: 'PAT EXAMPLE' });
        await t.setFields('Lead', old.id, { created_date: hoursAgo(6 * 24) });
        await newLead(t, { customer_name: 'P EXAMPLE', email: 'p.example@example.test', phone: '555-010-0001', address: '9 OTHER ROAD', assigned_to_email: 'rep2@example.com' });
        const m = await t.mark();
        const answers = [];
        for (let i = 0; i < 5; i++) answers.push(await t.call('notifyStaleNewLeads', {}));
        const staleMails = realEmails((await t.since(m)).emails).filter((x) => toList(x.to).includes('manager.lab@example.test'));
        const m2 = await t.mark();
        const d1 = await t.call('notifyDataAdminDuplicates', {});
        const d2 = await t.call('notifyDataAdminDuplicates', {});
        const dupMails = realEmails((await t.since(m2)).emails).filter((x) => toList(x.to).includes('data.admin@example.test'));
        const addrStale = answers.map((a) => toList(a.json?.managers_notified).map(shown).join(', '));
        const addrDup = toList(d1.json?.data_admins_notified).map(shown).join(', ');
        const repeated = staleMails.length >= 5 && answers.every((a) => a.status === 200) && toList(answers[0].json?.managers_notified).includes('manager.lab@example.test');
        return t.result({
          result: repeated ? t.YES : t.NO,
          steps: [
            'A sales manager and a data admin exist. PAT EXAMPLE has been New for 6 days; P EXAMPLE has the same phone written another way (a duplicate client).',
            'With no login, notifyStaleNewLeads is called five times in a row.',
            'With no login, notifyDataAdminDuplicates is called twice.',
          ],
          expected: 'Requests with no login are refused (only the daily timer runs these), each digest goes out at most once a day, and the answer gives counts, not addresses.',
          observed: `notifyStaleNewLeads x5: HTTP ${answers.map((a) => a.status).join(', ')}; managers_notified in each answer: ${addrStale.join(' | ')}. Emails to the sales manager: ${staleMails.length} (${fmtEmails(staleMails.slice(0, 1))}${staleMails.length > 1 ? ' …' : ''}). notifyDataAdminDuplicates x2: HTTP ${d1.status}, ${d2.status}; data_admins_notified: ${addrDup || '(none)'}; group_count ${d1.json?.group_count ?? '—'}. Emails to the data admin: ${dupMails.length}.`,
          code: {
            says: 'Neither step checks who is calling or records that it already ran today. Both answer with the list of addresses they emailed. (notifyPaymentMilestones, the third digest in this finding, has the same shape; it was not run here.)',
            excerpts: [
              t.codeAt(STALE_NEW, 4, 12, 'notifyStaleNewLeads: no caller check'),
              t.codeAt(STALE_NEW, 84, 88, 'Answer lists the managers’ addresses'),
              snip(t, DUPES, /data_admins_notified:/, 0, 0, 'notifyDataAdminDuplicates: answer lists the data admins’ addresses'),
            ],
          },
          table: { title: 'Requests with no login', columns: [['call', 'Request'], ['status', 'HTTP'], ['addresses', 'Addresses in the answer']], rows: [...answers.map((a, i) => ({ call: `notifyStaleNewLeads #${i + 1}`, status: a.status, addresses: addrStale[i] || '—' })), { call: 'notifyDataAdminDuplicates #1', status: d1.status, addresses: addrDup || '—' }, { call: 'notifyDataAdminDuplicates #2', status: d2.status, addresses: toList(d2.json?.data_admins_notified).map(shown).join(', ') || '—' }], highlight: ['addresses'] },
          where: `${STALE_NEW}:4-12,84-88; ${DUPES}:${lineNo(t, DUPES, /data_admins_notified:/)}`,
          related: 'Security review V-C-06; related S10, NEW-N1, S20, TC-U4, leads:L12, leads:L14.',
          note: 'The "stuck in New" email also puts customer names into the HTML unescaped (S20). Turning the Notification Rule off stops the emails but not the open request.',
          evidence: { stale_emails: staleMails.length, dup_emails: dupMails.length, stale_answer: answers[0].json, dup_answer: d1.json },
        });
      },
    },

    // ------------------------------------------------------------------ LX05
    {
      id: 'LX05', area: 'Security', severity: 'Medium',
      title: 'Anyone on the internet who knows the app’s address, no login needed, can fire the reps’ scheduled reminder emails at will, and the answer lists every sales rep’s email address',
      plain: 'The monthly "clean up your leads" email and the weekly rep summary are meant to be started only by the app’s timer. Their steps do not check who is calling. Anyone on the internet who knows the app’s address, no login needed, can start them as often as they like; each answer lists every rep it emailed, with their open-lead or pending-quote count.',
      why: 'Reps’ inboxes can be flooded with real-looking reminders until they ignore them, and a stranger gets the full list of sales-staff addresses for targeted phishing.',
      see: 'Email Logs: "Monthly Reminder: Clean Up Your Lead Flow" twice to each rep with open leads; "Weekly Summary" to rep1.',
      impact: 'Staff email flooding, mail-provider quota and reputation used up, and the sales team’s email list given to anyone who asks.',
      reproduce: [
        '(developer) Without signing in, call sendLeadCleanupReminder with an empty body, twice.',
        'Each answer lists every rep emailed (results[].rep) with their open-lead count; Email Logs show each reminder twice.',
        '(developer) Without signing in, call weeklyRepSummaryEmail: the answer lists every rep with quotes and their pending-quote count.',
      ],
      register: [],
      async run(t) {
        await newLead(t, { customer_name: 'PAT EXAMPLE' });
        await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', status: 'In Progress', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two' });
        await t.svc().Quote.create({ customer_name: 'PAT EXAMPLE', sales_rep_email: 'rep1@example.com', sales_rep_name: 'Test Rep One', status: 'Pending', total: 12000 });
        const m = await t.mark();
        const c1 = await t.call('sendLeadCleanupReminder', {});
        const c2 = await t.call('sendLeadCleanupReminder', {});
        const cleanMails = realEmails((await t.since(m)).emails).filter((x) => /Clean Up Your Lead Flow/.test(x.subject || ''));
        const m2 = await t.mark();
        const w1 = await t.call('weeklyRepSummaryEmail', {});
        const weeklyMails = realEmails((await t.since(m2)).emails).filter((x) => /Weekly Summary/.test(x.subject || ''));
        const fmtRes = (j) => toList(j?.results).map((x) => `${shown(x.rep)} (${x.status}${x.openLeads != null ? `, ${x.openLeads} open leads` : ''}${x.pendingCount != null ? `, ${x.pendingCount} pending quotes` : ''})`).join('; ') || short(j);
        const leaked = c1.status === 200 && toList(c1.json?.results).some((x) => /@/.test(x.rep || ''));
        return t.result({
          result: leaked && cleanMails.length >= 2 ? t.YES : t.NO,
          steps: [
            'rep1 has an open New lead and a Pending quote; rep2 has an In Progress lead.',
            'With no login, sendLeadCleanupReminder is called twice (it is meant to run on the 10th of each month).',
            'With no login, weeklyRepSummaryEmail is called once (meant for Monday mornings).',
          ],
          expected: 'Requests with no login are refused (only the timer runs these), and answers give counts, never addresses.',
          observed: `sendLeadCleanupReminder #1: HTTP ${c1.status}; results: ${fmtRes(c1.json)}. #2: HTTP ${c2.status}; results: ${fmtRes(c2.json)}. Clean-up emails sent: ${cleanMails.length} (${fmtEmails(cleanMails)}). weeklyRepSummaryEmail: HTTP ${w1.status}; results: ${fmtRes(w1.json)}; emails: ${fmtEmails(weeklyMails)}.`,
          code: {
            says: 'Neither step checks who is calling. Both read every rep (role "user") with full access, email them, and answer with each rep’s address and count. Failed sends are listed with the address too.',
            excerpts: [
              t.codeAt(CLEANUP, 8, 13, 'sendLeadCleanupReminder: no caller check'),
              snip(t, CLEANUP, /results\.push\(\{ rep: rep\.email, status: 'sent'/, 0, 0, 'Rep address in the answer'),
              snip(t, CLEANUP, /return Response\.json\(\{ sent:/, 0, 0, 'Answer returned to the caller'),
              t.codeAt(WEEKLY, 5, 10, 'weeklyRepSummaryEmail: no caller check'),
              t.codeAt(WEEKLY, 72, 75, 'Results (with addresses) returned to the caller'),
            ],
          },
          where: `${CLEANUP}:8-60; ${WEEKLY}:5-75`,
          related: 'Security review V-D-05; related S10, TC-U4, A2, NEW-SEND-10, leads:L13, finance:F23. staleLadReminder, weeklyDeliveryStartReminder, weeklyMissingMaterialsReport and sendMaterialChangeSummary have the same open shape (not run here).',
          note: 'These two send through the caller’s own connection (base44.integrations), not the full-access one. Live check: whether Base44 sends that email when there is no login. The address list leaks either way, because a failed send is also listed with the rep’s address.',
          evidence: { cleanup_1: c1.json, cleanup_2: c2.json, weekly: w1.json, cleanup_emails: cleanMails.length },
        });
      },
    },

    // ------------------------------------------------------------------ LX06
    {
      id: 'LX06', area: 'Security', severity: 'Low',
      title: 'Anyone with the sales-rep role (also the default role for self-registered accounts) can rewrite any lead’s activity history, including who wrote a note',
      plain: 'The lead’s activity history (calls, texts, notes) is the record of who contacted the customer and what was agreed. Its data rule lets every account with the sales-rep role change every entry, not only their own; it was opened up so reps can add emoji reactions. A rep can change another rep’s note and put their own name on it.',
      why: 'Disputes over who owns a lead, and commission, rely on this history. It can be silently rewritten or credited to someone else.',
      see: 'Lead detail → activity box of SAM EXAMPLE (rep2’s lead): the call note now reads "changed" and shows rep1 as the author.',
      impact: 'The lead timeline cannot be trusted as evidence: any rep can edit what a colleague logged and claim it. Activity ids are needed (reps see them for their own leads; see V-E-03 for how guessable they are).',
      reproduce: [
        'rep2 logs a call on their lead SAM EXAMPLE.',
        '(developer) Signed in as rep1 (sales rep), update that activity record through the app’s normal data access: notes "changed", actor_email rep1@example.com.',
        'Open SAM EXAMPLE’s activity box: the call now shows rep1 as author and the new text.',
      ],
      register: [],
      async run(t) {
        const e = t.svc();
        const lead = await newLead(t, { customer_name: 'SAM EXAMPLE', email: 'sam.example@example.test', assigned_to_email: 'rep2@example.com', assigned_to_name: 'Test Rep Two', status: 'In Progress' });
        const act = await e.LeadActivity.create({ lead_id: lead.id, type: 'phone_call', title: 'Called SAM', notes: 'Customer agreed to a site visit on Friday with rep2', actor_email: 'rep2@example.com', actor_name: 'Test Rep Two', timestamp: new Date().toISOString() });
        const before = await t.get('LeadActivity', act.id);
        const rep1 = { id: await t.userId('rep1@example.com'), email: 'rep1@example.com', role: 'user' };
        const readBefore = ruleAllows(entityRule('LeadActivity', 'read'), rep1, before);
        const updOk = ruleAllows(entityRule('LeadActivity', 'update'), rep1, before);
        // The lab does not enforce data rules: save as rep1 only if the LeadActivity update rule allows it.
        if (updOk) await t.platform.env.clientFor({ id: rep1.id }).entities.LeadActivity.update(act.id, { notes: 'changed', actor_email: 'rep1@example.com', actor_name: 'Test Rep One' });
        const after = await t.get('LeadActivity', act.id);
        const readAfter = ruleAllows(entityRule('LeadActivity', 'read'), rep1, after);
        const rewritten = updOk && after.actor_email === 'rep1@example.com' && after.notes === 'changed';
        return t.result({
          result: rewritten ? t.YES : t.NO,
          steps: [
            'SAM EXAMPLE is rep2’s lead; rep2 has logged a call: "Customer agreed to a site visit on Friday with rep2".',
            'The LeadActivity data rules (base44/entities/LeadActivity.jsonc) are checked for rep1 (role "user") against that record.',
            'Where the update rule allows it, rep1 saves notes "changed" and actor_email rep1@example.com on it through the app’s normal data access.',
          ],
          expected: 'rep1 can only add a reaction or change entries they wrote; rep2’s note and author stay as they are.',
          observed: `Rule check for rep1 before: may read ${readBefore ? 'yes' : 'no'}, may update ${updOk ? 'yes' : 'no'}. Record before: notes "${before.notes}", author ${before.actor_email}. After rep1’s save: notes "${after.notes}", author ${after.actor_email}. rep1 may now read it: ${readAfter ? 'yes' : 'no'}.`,
          code: {
            says: 'The update rule has an extra clause "role is user", which lets every sales rep update every activity record (all fields). The screen only uses it to save reactions, but the rule does not limit fields.',
            excerpts: [
              snip(t, ACT_DEF, /"update": \{/, 0, 25, 'LeadActivity update rule: any role "user"'),
              snip(t, REACT, /LeadActivity\.update\(activity\.id/, 0, 3, 'Why it was opened: reactions'),
            ],
          },
          where: `${ACT_DEF}:${lineNo(t, ACT_DEF, /"update": \{/)}`,
          related: 'Security review V-E-05; related NEW-OPS-7, S23, S21, leads:L07.',
          note: 'The lab does not enforce data rules; the test reads the rule and saves only because the rule allows it. Live check: Base44 applies the update rule (not the read rule) to an update by id; rep1 cannot read the record before the change, but can after, because they are then its author.',
          evidence: { before: t.pick(before, ['notes', 'actor_email']), after: t.pick(after, ['notes', 'actor_email']), rule: { read_before: readBefore, update: updOk, read_after: readAfter } },
        });
      },
    },
  ],
};
