// "Ask AI about this test": answers the owner's questions about one test, using
// Claude Opus 5.5 through Claude Code on the owner's subscription (same as the lab's
// Sonnet mode: no API key, no separate bill; it counts toward the plan's usage).
//
// Claude gets only this test's context: what it checks, its impact and steps to
// reproduce, its last result, the linked bug-register entries, and the backend
// source files it points at. It can also search and read a read-only copy of the
// app's source code (lab/code-snapshot.mjs: src, base44, server; no .env or notes).
// Its only tools are Read, Grep and Glob in that copy: it cannot change files, run
// anything or reach the network. Test data is
// invented; any real-looking email address is replaced before sending.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sonnetAnswer, OPUS_MODEL } from './ai.mjs';
import { ensureCodeSnapshot } from './code-snapshot.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../repo');
const BUGS = path.resolve(REPO, '../main/report/register/bugs.json');
const FAKE = /@(example\.(test|com|org|net)|[\w.-]*\.example\.test|[\w.-]*\.base44\.local|no-reply\.base44\.com)$/i;
export const mask = (s) => String(s ?? '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, (a) => (FAKE.test(a) ? a : '(real address hidden)'));
const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}\n…(cut)` : t; };
const j = (v, n) => cut(typeof v === 'string' ? v : JSON.stringify(v, null, 1), n);

const SYSTEM = [
  'You explain results from the Tri Coast OS Test Lab to the business owner, who is not a developer.',
  'Tri Coast is a renovation contractor that does Home Depot installs; Tri Coast OS is its Base44 app (leads, quotes, contracts, payments, scheduling, materials, installers, commission, support).',
  'The Test Lab runs the app\'s real backend code on invented data in a local copy; it never touches the live system.',
  'Lab limits to keep in mind when relevant: it does not enforce the app\'s data-access rules (tests judge access by the rule written in the code); automations are started by the test, not by Base44; email, Stripe, SharePoint, Outlook and phone calls are blocked stand-ins; Base44 itself may behave differently.',
  'You can search and read the app\'s full source code in your working folder (a read-only copy: src = screens, base44/functions = backend functions, base44/shared = shared backend code, base44/entities = data definitions, server = the local stand-in for Base44). When the context does not answer the question, look it up in the code before answering, and keep the look-up short and targeted. Mention the file (and line) you relied on, briefly, at the end.',
  'Whenever you mention a person, say exactly who that can be, checked in the code: "anyone on the internet who knows the app\'s address, no login needed" (no login check), "anyone with a login to the app, whatever their role, including subcontractor accounts" (login checked, role not), or the specific role (sales rep, scheduler, purchasing, finance, admin, subcontractor, the customer). Never write vague words like "outsider", "someone", "anyone" or "a user" on their own.',
  'Answer only from the context and the code. If neither says, say so plainly and suggest how to find out. Never invent numbers, names or behaviour.',
  'Write in plain English for a non-technical reader: short paragraphs or a few bullet points, normally under 200 words unless asked for more. Explain any technical word you must use. When asked how to fix something, describe the fix in plain terms and then, briefly, what a developer would change and where.',
].join(' ');

let bugs = null;
function registerEntries(ids) {
  if (!ids?.length) return [];
  try { bugs ||= (() => { const b = JSON.parse(fs.readFileSync(BUGS, 'utf8')); return Array.isArray(b) ? b : b.bugs; })(); } catch { return []; }
  return ids.map((id) => bugs.find((b) => b.id === id)).filter(Boolean)
    .map((b) => ({ id: b.id, title: b.title, severity: b.severity, status: b.status, what_is_wrong: b.what_is_wrong, impact: b.impact, where: b.where, fix: b.fix }));
}

// Backend files the test points at (functions and shared libraries), at most 2, trimmed.
function sourceFiles(result, maxLines = 260, maxFiles = 2) {
  const text = [result?.where, ...(result?.code?.excerpts || []).map((x) => x.file)].filter(Boolean).join(' ');
  const files = [...new Set(text.match(/base44\/(functions\/[\w-]+\/entry\.ts|shared\/[\w-]+\.ts)/g) || [])].slice(0, maxFiles);
  return files.map((f) => {
    try {
      const lines = fs.readFileSync(path.join(REPO, f), 'utf8').split(/\r?\n/);
      return `--- ${f} (${lines.length} lines${lines.length > maxLines ? `, first ${maxLines} shown` : ''})\n${lines.slice(0, maxLines).map((l, i) => `${i + 1}: ${l}`).join('\n')}`;
    } catch { return null; }
  }).filter(Boolean);
}

export function context({ stageName, test, result }, { srcLines = 260, srcFiles = 2 } = {}) {
  const parts = [];
  parts.push(`STAGE: ${stageName}`);
  parts.push(`TEST ${test.id}: ${test.title}\nArea: ${test.area}\nWhat it checks: ${test.plain || ''}\nImpact: ${test.impact || test.why || ''}${test.severity ? `\nSeverity: ${test.severity}` : ''}\nWhat to look for in the app: ${test.see || ''}${test.reproduce?.length ? `\nHow to reproduce by hand:\n- ${test.reproduce.join('\n- ')}` : ''}`);
  const reg = registerEntries(test.register);
  if (reg.length) parts.push(`BUG REGISTER ENTRIES THIS TEST CHECKS (from the code review):\n${j(reg, 6000)}`);
  if (result) {
    parts.push(`LAST RESULT IN THE LAB: ${result.result}\nExpected: ${result.expected || ''}\nWhat happened: ${result.observed || ''}${result.note ? `\nAlso noticed: ${result.note}` : ''}${result.steps?.length ? `\nSteps the test ran:\n- ${result.steps.join('\n- ')}` : ''}`);
    if (result.flow) parts.push(`STORY SHOWN ON SCREEN: ${result.flow.headline || ''} | ${result.flow.impact_big || ''}\n${(result.flow.steps || []).map((s) => `- [${s.state}] ${s.who}: ${s.title} (${s.detail || ''})${s.should ? ` should: ${s.should}` : ''}`).join('\n')}`);
    if (result.code?.says) parts.push(`WHAT THE CODE DOES (lab's explanation): ${result.code.says}`);
    for (const x of result.code?.excerpts || []) parts.push(`CODE EXCERPT ${x.file}:${x.from}-${x.to} (${x.says || ''})\n${cut(x.text, 3000)}`);
    if (result.table?.rows?.length) parts.push(`RECORDS LEFT IN THE TEST DATABASE (${result.table.title || ''}):\n${j(result.table.rows.slice(0, 15), 4000)}`);
    if (result.sent?.length) parts.push(`EMAILS THE APP TRIED TO SEND (blocked):\n${result.sent.slice(0, 12).map((e) => `- "${e.subject}" to ${Array.isArray(e.to) ? e.to.join(', ') : e.to}`).join('\n')}`);
    for (const e of (result.emails || []).slice(0, 3)) parts.push(`LEAD EMAIL "${e.subject}"\nWhat is different from a normal lead: ${(e.diff?.items || []).map((x) => x.what).join(' ') || 'nothing'}\nWhat the app sent to the AI:\n${cut(e.ai?.input_body, 1500)}\nAI answer: ${j(e.ai?.answer ?? e.ai?.error, 800)}`);
    if (result.where) parts.push(`WHERE IN THE CODE: ${result.where}`);
    if (result.related) parts.push(`RELATED: ${result.related}`);
    if (result.evidence) parts.push(`EVIDENCE (test data):\n${j(result.evidence, 3000)}`);
    const src = sourceFiles(result, srcLines, srcFiles);
    if (src.length) parts.push(`SOURCE FILES (read-only, for "why" and "how to fix" questions):\n${src.join('\n\n')}`);
  } else {
    parts.push('LAST RESULT: this test has not been run in the owner\'s browser yet, so there is no result. Answer from what the test checks, and suggest pressing Run.');
  }
  return mask(parts.join('\n\n'));
}

/**
 * @param {{stageName: string, test: object, result?: object, question: string, history?: {q: string, a: string}[]}} o
 * @returns {Promise<{answer: string, meta: object}>}
 */
export async function askAboutTest({ stageName, test, result, question, history = [] }) {
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) throw Object.assign(new Error('Type a question first.'), { status: 400 });
  const past = history.slice(-4).map((h) => `Owner asked: ${cut(h.q, 600)}\nYou answered: ${cut(h.a, 1500)}`).join('\n\n');
  const prompt = `${context({ stageName, test, result })}\n\n${past ? `EARLIER IN THIS CONVERSATION:\n${past}\n\n` : ''}OWNER'S QUESTION: ${mask(q)}`;
  const { answer, meta } = await sonnetAnswer({ prompt, system: SYSTEM, model: OPUS_MODEL, timeoutMs: 360000, codeDir: ensureCodeSnapshot(), maxTurns: 25 });
  return { answer: mask(answer), meta: { model: meta.model, ms: meta.ms } };
}

// ------------------------------------------------------------------ Ask AI about a LIVE job (Live monitor → 📜 Job flow)
// The job's flow holds only ids, numbers, dates, statuses and amounts (no customer details).
// Before anything is sent, every record id, quote / lead / order number is replaced by a
// placeholder (Q1, LEAD1, ORDER1, R1…); the answer is translated back on this PC.
const JOB_SYSTEM = SYSTEM.replace('You explain results from the Tri Coast OS Test Lab to the business owner, who is not a developer.',
  'You explain what happened to one REAL job on the live Tri Coast OS system to the business owner, who is not a developer, using its "job flow": the job\'s steps through the 9 stages (lead, site visit & quote, sold & contract, payments, scheduling, materials, installation, commission, warranty), read from the live records. Identifiers are placeholders (Q1, LEAD1, R1…): use them as given.')
  + ' For every problem, say whether it is a known code bug: if a linked Test Lab test with link "same" has the result "Reproduced", it is a code bug the lab reproduces; name the test (e.g. contract:C03) and explain the cause from its code excerpt or by reading the code. If the linked test passes ("Not reproduced") or there is no test, say so plainly: it may be old data, a manual action, or a gap the lab does not test yet. Never claim a cause you did not see in the code or the job data. Date-only values (sold date, start dates, payment dates) are local calendar dates; full timestamps are UTC.'
  + ' The step titles and details (for example "due on delivery", "received …, not verified yet", "days past the contract terms") are written by the Test Lab from the live records: they are not labels shown in the app, so never report them as app bugs. For payments, "due" follows the terms printed on that job\'s contract form: the standard (Ontario) and Alberta contracts say deposit at signing, P2 on delivery, P3 on completion; BC and private contracts say P2 at job start; Quebec P2 during installation; add-ons and tile installs are paid in full at signing. The app records no delivery date for a job, so for "on delivery" the lab uses the first material order marked received. The app itself stores no due date, and its Overdue Payments screen counts days from the site visit instead, so its numbers can differ. "Work starts" is the quote\'s scheduled job start date (the Labour start set by scheduling, not a confirmation) when set; "first booking" is only the lab\'s estimate. payment_N_date in the app is the date a payment was received. Subcontractor payouts: the app lists a job as payable once P2 is verified on any quote of the job or the job has a start date (getSubcontractorPayables; the lab reads only the main quote\'s P2); whether that should be the rule is the owner\'s open business question 11. An archived (deleted) quote is recoverable and keeps its records on purpose. A material order saved at $0 is only a problem when its items are priced. "Commission is billed, but P_n is not verified now" means the payment was un-verified after billing or the field was set by hand: the app refuses to bill an unverified payment. A rejected approval or rejected contractor invoice is a decision, not an error. Scheduling is gated on P1 verified and the contract signed.';

function placeholderMap(flow) {
  const map = new Map(); let n = { Q: 0, LEAD: 0, ORDER: 0, R: 0 };
  const put = (v, pre) => { if (v && !map.has(String(v))) map.set(String(v), `${pre}${++n[pre]}`); };
  put(flow.ids?.quote_number, 'Q'); put(flow.ids?.lead_number, 'LEAD');
  for (const a of flow.addons || []) put(a.number, 'Q');
  for (const s of flow.stages || []) for (const x of s.steps || []) { put(x.ids?.quote, 'Q'); put(x.ids?.lead, 'LEAD'); put(x.ids?.order, 'ORDER'); for (const q of x.ids?.quotes || []) put(q.number, 'Q'); }
  return map;
}
function hideIds(text, map) {
  let t = String(text ?? '');
  for (const [real, ph] of [...map].sort((a, b) => b[0].length - a[0].length)) t = t.split(real).join(ph);
  const ids = new Map(); let k = 0;
  t = t.replace(/\b[a-f0-9]{24}\b/gi, (m) => { if (!ids.has(m)) ids.set(m, `R${++k}`); return ids.get(m); });
  for (const [real, ph] of ids) map.set(real, ph);
  return t;
}
function showIds(text, map) {
  let t = String(text ?? '');
  for (const [real, ph] of [...map].sort((a, b) => b[1].length - a[1].length)) t = t.replace(new RegExp(`\\b${ph}\\b`, 'g'), real);
  return t;
}

/**
 * @param {{flow: object, node?: {stage: string, index: number}|null, tests: object[], question: string, history?: {q:string,a:string}[]}} o
 */
export async function askAboutJob({ flow, node = null, tests = [], question, history = [] }) {
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) throw Object.assign(new Error('Type a question first.'), { status: 400 });
  const map = placeholderMap(flow);
  const lines = [];
  lines.push(`JOB: ${flow.summary}. Main quote ${flow.ids?.quote_number || '(none)'}, lead ${flow.ids?.lead_number || '(no lead number)'}. ${JSON.stringify(flow.header || {})}`);
  if (flow.addons?.length) lines.push(`ADD-ON QUOTES: ${flow.addons.map((a) => `${a.number} ${a.status} ${a.total}`).join('; ')}`);
  for (const s of flow.stages || []) {
    lines.push(`\nSTAGE ${s.name} [${s.state}]`);
    s.steps.forEach((x, i) => lines.push(`  ${i}. [${x.state}] ${x.kind ? x.kind + ': ' : ''}${x.title}${x.date ? ' @ ' + x.date : ''}${x.detail ? ' (' + x.detail + ')' : ''}${x.id ? ' id ' + x.id : ''}${x.problem ? ` PROBLEM: ${x.problem.text} [kind: ${x.problem.kindName}; tests: ${(x.problem.tests || []).map((t) => t.key + ' ' + t.link).join(', ') || 'none'}]` : ''}`));
  }
  if (node) { const s = (flow.stages || []).find((x) => x.key === node.stage); const x = s?.steps?.[node.index]; if (x) lines.push(`\nTHE OWNER IS LOOKING AT THIS STEP: stage ${s.name}, step ${node.index}: ${x.title}`); }
  if (tests.length) lines.push(`\nTEST LAB TESTS LINKED TO THIS JOB'S PROBLEMS (the lab runs the app's real code on fake data):\n${tests.map((t) => `- ${t.key} (${t.link}): ${t.title}\n  Lab result: ${t.result || 'not run'}${t.codeVersion ? ` on ${t.codeVersion}` : ''}${t.where ? `\n  Where in the code: ${t.where}` : ''}${t.says ? `\n  What the code does: ${t.says}` : ''}${t.excerpt ? `\n  Code excerpt:\n${cut(t.excerpt, 1500)}` : ''}`).join('\n')}`);
  const past = history.slice(-4).map((h) => `Owner asked: ${cut(h.q, 600)}\nYou answered: ${cut(h.a, 1500)}`).join('\n\n');
  const prompt = hideIds(mask(`${lines.join('\n')}\n\n${past ? `EARLIER IN THIS CONVERSATION:\n${past}\n\n` : ''}OWNER'S QUESTION: ${q}`), map);
  const { answer, meta } = await sonnetAnswer({ prompt, system: JOB_SYSTEM, model: OPUS_MODEL, timeoutMs: 360000, codeDir: ensureCodeSnapshot(), maxTurns: 25 });
  return { answer: showIds(mask(answer), map), meta: { model: meta.model, ms: meta.ms, placeholders: map.size } };
}

const TERM_SYSTEM = SYSTEM +' This time the owner is asking about one word or phrase from the Test Lab\'s glossary (the Terms page), not about one test. Explain what it means in the app and in the business, where they would see it, and how it relates to the tests listed, checking the code when the glossary entry does not answer the question.';

/**
 * @param {{stageName: string, term: object, tests?: string[], question: string, history?: {q: string, a: string}[]}} o
 * @returns {Promise<{answer: string, meta: object}>}
 */
export async function askAboutTerm({ stageName, term, tests = [], question, history = [] }) {
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) throw Object.assign(new Error('Type a question first.'), { status: 400 });
  const ctx = [
    `STAGE: ${stageName}`,
    `GLOSSARY TERM: ${term.term}${term.aka?.length ? `\nOther names: ${term.aka.join(', ')}` : ''}\nMeaning: ${term.what || ''}${term.where ? `\nWhere in the app: ${term.where}` : ''}${term.example ? `\nExample: ${term.example}` : ''}${term.watch ? `\nWatch out: ${term.watch}` : ''}`,
    tests.length ? `TESTS THAT INVOLVE THIS TERM:\n- ${tests.join('\n- ')}` : '',
  ].filter(Boolean).join('\n\n');
  const past = history.slice(-4).map((h) => `Owner asked: ${cut(h.q, 600)}\nYou answered: ${cut(h.a, 1500)}`).join('\n\n');
  const prompt = `${mask(ctx)}\n\n${past ? `EARLIER IN THIS CONVERSATION:\n${mask(past)}\n\n` : ''}OWNER'S QUESTION: ${mask(q)}`;
  const { answer, meta } = await sonnetAnswer({ prompt, system: TERM_SYSTEM, model: OPUS_MODEL, timeoutMs: 360000, codeDir: ensureCodeSnapshot(), maxTurns: 25 });
  return { answer: mask(answer), meta: { model: meta.model, ms: meta.ms } };
}
