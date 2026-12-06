// Building blocks shared by the form (server.mjs) and the issue hunt (hunt.mjs).
// Everything works on the LOCAL test database only.

import { buildMessage, DEFAULT_LEAD } from './emails.mjs';
import { diffFromNormal } from './differ.mjs';

export const LEAD_TYPES = ['Bathroom', 'Tub to Shower Conversion', 'Kitchen', 'Basement', 'Tiles', 'INSTALL', 'Measure', 'Accessible Homes', 'Renos for Realtors'];
export const REPS = [
  { email: 'rep1@example.com', full_name: 'Test Rep One', region: 'Ontario' },
  { email: 'rep2@example.com', full_name: 'Test Rep Two', region: 'Ontario' },
  { email: 'rep.bc@example.com', full_name: 'Test Rep BC', region: 'British Columbia' },
];
export const STORES = [
  { store_number: '7001', store_name: 'TESTVILLE', region: 'Ontario', rep: REPS[0] },
  { store_number: '7002', store_name: 'TESTBURG', region: 'British Columbia', rep: REPS[2] },
];

export const REASONS = {
  not_a_lead: 'SKIPPED: the AI said this email is not a lead. Nothing is saved and nobody is told.',
  lead_type_unrecognized: 'SKIPPED: no lead type could be worked out from the service. Nothing is saved and nobody is told.',
  lead_type_not_allowed: 'SKIPPED: that lead type is switched off in Lead Type Intake. Nothing is saved and nobody is told.',
  duplicate_email: 'SKIPPED as a duplicate: a lead with the same booking ID or email already exists.',
  duplicate_email_attachments_linked: 'SKIPPED as a duplicate: matched an existing lead (any attachments were linked to that lead).',
};

// The email body exactly as the app handed it to the AI (HTML stripped, cut at 3,000 characters).
export function aiInputOf(prompt) {
  const m = String(prompt || '').match(/\nBody:\n([\s\S]*?)\n\nExtract the following/);
  return m ? m[1] : null;
}

export function createActions(platform) {
  const { pool, env, runner, inbox } = platform;
  const svc = () => env.anonymousClient.asServiceRole.entities;

  async function counts() {
    const { rows } = await pool.query('SELECT entity, count(*)::int AS n FROM public.records GROUP BY entity');
    return Object.fromEntries(rows.map((r) => [r.entity, r.n]));
  }

  async function setupBasics({ disabledTypes = [] } = {}) {
    const e = svc();
    const done = [];
    await platform.ensureServiceUser();
    const users = await e.User.list();
    for (const r of REPS) {
      if (!users.some((u) => u.email === r.email)) {
        await platform.store.insert('User', { ...r, role: 'user', language: 'en', available_roles: [], managed_regions: [], created_by: null });
        done.push(`rep ${r.email}`);
      }
    }
    const stores = await e.StoreCatalog.list();
    for (const s of STORES) {
      if (!stores.some((x) => String(x.store_number) === s.store_number)) {
        await e.StoreCatalog.create({
          store_number: s.store_number, store_name: s.store_name, address: `${s.store_number} TEST PLAZA`, status: 'Active',
          lead_types: LEAD_TYPES, representative_emails: [s.rep.email], rep_names: [s.rep.full_name], rep_percentages: [100],
        });
        await e.StoreAssignment.create({ store_number: s.store_number, store_name: s.store_name, region: s.region, rep_email: s.rep.email, rep_name: s.rep.full_name });
        done.push(`store ${s.store_number}`);
      }
    }
    const controls = await e.LeadTypeIntakeControl.list();
    for (const t of LEAD_TYPES) {
      const want = !disabledTypes.includes(t);
      const c = controls.find((x) => x.lead_type === t && !x.store_number);
      if (!c) { await e.LeadTypeIntakeControl.create({ lead_type: t, enabled: want }); done.push(`lead type ${t} ${want ? 'on' : 'off'}`); }
      else if (c.enabled !== want) { await e.LeadTypeIntakeControl.update(c.id, { enabled: want }); done.push(`lead type ${t} ${want ? 'on' : 'off'}`); }
    }
    return done;
  }

  async function leadTypeStates() {
    const controls = await svc().LeadTypeIntakeControl.list();
    return Object.fromEntries(LEAD_TYPES.map((t) => [t, controls.find((c) => c.lead_type === t && !c.store_number)?.enabled ?? null]));
  }

  // Empties the test database except admin accounts (your login).
  async function clearTestData() {
    const a = await pool.query("DELETE FROM public.records WHERE NOT (entity = 'User' AND data->>'role' = 'admin')");
    const b = await pool.query('DELETE FROM public.dev_outbox');
    inbox.clear();
    platform.clearAiForEmails();
    await platform.ensureServiceUser();
    return { records: a.rowCount, outbox: b.rowCount };
  }

  /** Put a fake Home Depot email in the inbox and register how the AI answers it. */
  function deliver(fields = {}, ai = {}) {
    const f = { ...DEFAULT_LEAD, ...fields };
    const id = `lab-msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const message = buildMessage(f, id);
    inbox.set(id, message);
    platform.setAiForEmail(message.subject, { mode: ai.mode === 'sonnet' ? 'sonnet' : 'scripted', behaviour: ai.behaviour || 'perfect', override: ai.override || null, fields: f });
    return { id, message, fields: f };
  }

  /** Put a hand-written email (subject + HTML) in the inbox; `scriptedFields` is what a scripted AI would answer from. */
  function deliverRaw({ subject, html, from = { name: DEFAULT_LEAD.from_name, address: DEFAULT_LEAD.from_address } }, ai = {}, scriptedFields = {}) {
    const id = `lab-msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const message = { id, subject, body: { contentType: 'html', content: html }, from: { emailAddress: from }, receivedDateTime: new Date().toISOString(), isRead: false, hasAttachments: false };
    inbox.set(id, message);
    platform.setAiForEmail(subject, { mode: ai.mode === 'sonnet' ? 'sonnet' : 'scripted', behaviour: ai.behaviour || 'perfect', override: ai.override || null, fields: { ...DEFAULT_LEAD, ...scriptedFields } });
    return { id, message };
  }

  /** The emails in the inbox and every AI call made about each (since `aiMark`). */
  function emailsWithAi(aiMark) {
    const calls = platform.aiLogSince(aiMark);
    const all = [...inbox.values()];
    return all.map((m) => {
      const others = all.filter((o) => o !== m).map((o) => ({ subject: o.subject, html: o.body.content }));
      const diff = diffFromNormal({ subject: m.subject, html: m.body.content }, others);
      const mine = calls.filter((c) => (String(c.prompt || '').match(/Email Subject: ([^\n]*)/) || [])[1]?.trim() === m.subject.trim());
      const first = mine[0];
      const input = first ? aiInputOf(first.prompt) : null;
      return {
        subject: m.subject,
        from: `${m.from.emailAddress.name} <${m.from.emailAddress.address}>`,
        html: m.body.content,
        html_length: m.body.content.length,
        diff,
        ai_reads: mine.length,
        ai: first ? {
          simulated: first.mode !== 'sonnet',
          behaviour: first.behaviour || null,
          override: first.override || null,
          model: first.meta?.model || null,
          input_body: input,
          input_cut: input != null && input.length >= 3000,
          answer: first.answer ?? null,
          error: first.error || null,
          answers_differ: new Set(mine.map((c) => JSON.stringify(c.answer ?? c.error))).size > 1,
        } : null,
      };
    });
  }

  async function mark() {
    const { rows: [o] } = await pool.query('SELECT coalesce(max(id), 0)::bigint AS max FROM public.dev_outbox');
    return { outbox: Number(o.max), seq: await platform.maxSeq() };
  }

  /** What changed since mark(): new records by entity, outbox entries, AI calls. */
  async function since(m) {
    await env.flush().catch(() => {});
    await platform.stampServiceCreated(m.seq);
    const { rows: recs } = await pool.query('SELECT entity, data FROM public.records WHERE seq > $1 ORDER BY seq', [m.seq]);
    const created = {};
    for (const r of recs) (created[r.entity] ||= []).push(r.data);
    const { rows: outbox } = await pool.query('SELECT id, kind, name, payload FROM public.dev_outbox WHERE id > $1 ORDER BY id', [m.outbox]);
    // Only real sends: POST to Resend's /emails (not reads of received mail).
    const isResendSend = (o) => /^POST api\.resend\.com/.test(o.name) && /\/emails(\/batch)?\/?$/.test(String(o.payload?.url || '').split('?')[0]);
    const emails = outbox.filter((o) => isResendSend(o) || o.kind === 'email' || (o.kind === 'integration' && o.name === 'Core.SendEmail')).map((o) => {
      // Base44's own email integration (Core.SendEmail) is logged with its arguments.
      if (o.kind === 'integration') return { to: o.payload?.to ?? null, cc: o.payload?.cc ?? null, subject: o.payload?.subject ?? null };
      let b = {}; try { b = JSON.parse(o.payload?.body || '{}'); } catch {
        // The outbox keeps only a preview of long bodies; read to/subject from the text.
        const raw = String(o.payload?.body || '');
        const grab = (k) => { const m = raw.match(new RegExp(`"${k}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|\\[[^\\]]*\\])`)); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };
        b = { to: grab('to'), cc: grab('cc'), subject: grab('subject') };
      }
      return { to: b.to ?? o.payload?.to ?? null, cc: b.cc ?? null, subject: b.subject ?? o.payload?.subject ?? null };
    });
    return { created, outbox, emails, ai: platform.takeAiCalls() };
  }

  // Every function called here runs as an automation would on live, so records
  // it creates are stamped as created by the service account.
  async function callFunction(name, payload = {}) {
    const before = await platform.maxSeq();
    const res = await runner.call(name, { body: JSON.stringify(payload) });
    const text = await res.text();
    await env.flush().catch(() => {});
    await platform.stampServiceCreated(before);
    let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json };
  }

  /** The Outlook connector / poll shape for one message. */
  const notification = (id) => ({ data: { value: [{ changeType: 'created', resourceData: { id } }] } });

  async function parseEmail(id) {
    return callFunction('parseOutlookLeadEmail', notification(id));
  }

  async function poll() {
    return callFunction('pollOutlookInboxForLeads', {});
  }

  async function leads() {
    const { rows } = await pool.query("SELECT data FROM public.records WHERE entity = 'Lead' ORDER BY seq");
    return rows.map((r) => r.data);
  }

  function verdictOf(call) {
    const r0 = (call.json?.results || [])[0] || {};
    if (call.status >= 400) return `ERROR: the function failed (${call.status}): ${call.json?.error || ''}`;
    if (r0.created) return 'LEAD CREATED';
    if (r0.skipped) return REASONS[r0.reason] || `SKIPPED: ${r0.reason}`;
    if (r0.error) return `ERROR while reading this email: ${r0.error}`;
    return 'No result for this email.';
  }

  return { svc, counts, setupBasics, leadTypeStates, clearTestData, deliver, deliverRaw, emailsWithAi, mark, since, callFunction, parseEmail, poll, leads, verdictOf };
}
