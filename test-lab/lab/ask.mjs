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

const TERM_SYSTEM = SYSTEM + ' This time the owner is asking about one word or phrase from the Test Lab\'s glossary (the Terms page), not about one test. Explain what it means in the app and in the business, where they would see it, and how it relates to the tests listed, checking the code when the glossary entry does not answer the question.';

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
