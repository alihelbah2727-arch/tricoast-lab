// Helpers for story strips (flows/<stage>.mjs). Plain words in titles; real data in details.
//
// A story: (r, c) => ({ headline, impact_big, steps: [step(...)] })
//   r = the finished result (result, observed, expected, steps, evidence, table, sent, emails, note)
//   c = the case catalog entry (id, title, plain, impact, register ...)

/** One step. state: ok | bad | warn | info. `should` = what should have happened (bad/warn). */
export const step = (icon, who, title, detail = '', state = 'info', should) => ({ icon, who, title, detail, state, ...(should ? { should } : {}) });

/** Did the test confirm the problem? */
export const hit = (r) => r.result === 'Reproduced';
/** 'bad' when the problem was confirmed, else 'ok'. */
export const st = (r, bad = 'bad') => (hit(r) ? bad : 'ok');

/** First regex group (or whole match) found in s, else d. */
export function grab(s, re, d = '') {
  const m = String(s ?? '').match(re);
  if (!m) return d;
  return String(m[1] ?? m[0]).trim();
}
/** All matches of a regex with one group. */
export const grabAll = (s, re) => [...String(s ?? '').matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))].map((m) => (m[1] ?? m[0]).trim());

/** Number found after a label, e.g. num(r.observed, /tax_rate = ([\d.]+)/). */
export const num = (s, re) => { const v = grab(s, re, null); return v == null ? null : Number(String(v).replace(/[$,]/g, '')); };

/** $1,234.50 (no cents when whole). */
export function money(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return '?';
  const v = Number(n);
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-CA', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
}

/** Shorten for a detail line. */
export const short = (s, n = 90) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/** Table rows (r.table.rows) or []. */
export const rows = (r) => r?.table?.rows || [];
/** Emails the app tried to send: [{to, subject}] */
export const sent = (r) => r?.sent || [];
/** "2 emails: To x (Subject)" */
export function sentLine(r, max = 2) {
  const s = sent(r);
  if (!s.length) return 'No email sent';
  const one = (e) => `${Array.isArray(e.to) ? e.to.join(', ') : e.to}: "${short(e.subject, 60)}"`;
  return `${s.length} email${s.length > 1 ? 's' : ''}: ${s.slice(0, max).map(one).join(' · ')}${s.length > max ? ' …' : ''}`;
}

// ---------------------------------------------------------------- lead emails (H tests)

/** The n-th email of a lead test (r.emails). */
export const mail = (r, n = 0) => r?.emails?.[n] || null;
/** The "Service:" line of an email's html. */
export const serviceOf = (e) => grab(e?.html, /Service:<\/b><\/td><td>([^<]*)/i, '') || grab(e?.subject, / - ([^-]+)$/, '');

/** 📧 Home Depot sends the email: subject as detail. */
export function hdEmail(e, title = 'Home Depot sends a lead email') {
  return step('📧', 'Home Depot', title, e ? short(e.subject, 110) : '', 'info');
}

/** 🤖 What the AI answered for an email. */
export function aiRead(e, { state, title, should } = {}) {
  const a = e?.ai?.answer;
  if (!e?.ai) return step('🤖', 'AI', 'The AI does not read it', '', state || 'info');
  if (e.ai.error) return step('🤖', 'AI', 'The AI fails to answer', short(e.ai.error, 100), state || 'bad', should);
  const isLead = a?.is_lead !== false;
  const bits = [`Lead: ${isLead ? 'yes' : 'NO'}`];
  if (a?.service_name) bits.push(`service: ${a.service_name}`);
  if (a?.customer_name) bits.push(`name: ${a.customer_name}`);
  if (a?.booking_id) bits.push(`booking: ${a.booking_id}`);
  const forced = e.ai.simulated && (e.ai.behaviour && e.ai.behaviour !== 'perfect' || e.ai.override) ? ' (answer set by the test)' : '';
  return step('🤖', 'AI', title || (isLead ? 'The AI reads it as a lead' : 'The AI says "not a lead"'), short(bits.join(', '), 120) + forced, state || (isLead ? 'ok' : 'bad'), should);
}
