// 📝 Comments and saved AI conversations, one thread per issue (Live monitor rows and Job flow steps).
// Kept on this PC only: results/live/notes.json (git-ignored with the other live results), because
// comments and AI answers are about real jobs.
//
// Thread keys (built by the page):
//   rec:<record id>            a record (a check row, or the same record's step in the job flow)
//   rec:<record id>:p<1|2|3>   one payment of a payment schedule
//   job:<quote or lead id>[:<step>]  the job as a whole, or a step with no record (e.g. "expected, missing")

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(HERE, '..', 'results', 'live', 'notes.json');
const KEY = /^(rec|job):[a-f0-9]{24}(:[a-z0-9-]{1,60})?$/;
const ID = /^[a-f0-9]{24}$/;

function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function save(all) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 1));
  fs.renameSync(tmp, FILE);
}
const bad = (m) => Object.assign(new Error(m), { status: 400 });
const str = (v, max) => String(v ?? '').slice(0, max);

/** Count per thread, for the badges on rows and flow steps. */
export function notesSummary() {
  const out = {};
  for (const [k, t] of Object.entries(load())) {
    const notes = t.entries.filter((e) => e.kind === 'note'), ai = t.entries.filter((e) => e.kind === 'ai');
    if (!t.entries.length) continue;
    const last = t.entries[t.entries.length - 1];
    out[k] = { notes: notes.length, ai: ai.length, at: last.at, last: last.kind === 'note' ? last.text.slice(0, 140) : `AI: ${last.q.slice(0, 120)}` };
  }
  return out;
}
export function getThread(key) {
  if (!KEY.test(String(key))) throw bad('Bad thread key.');
  return load()[key] || { key, meta: {}, entries: [] };
}
/** Every thread about one job: its own threads, and those of the records shown in its flow. */
export function jobThreads(jobId, recordIds = []) {
  if (!ID.test(String(jobId))) throw bad('Bad job id.');
  const ids = new Set(recordIds.filter((x) => ID.test(x)));
  return Object.values(load()).filter((t) => t.entries.length && (t.meta?.jobId === jobId || ids.has(t.key.split(':')[1])));
}
export function addEntry(key, meta, entry) {
  if (!KEY.test(String(key))) throw bad('Bad thread key.');
  let e;
  if (entry?.kind === 'note') { const text = str(entry.text, 5000).trim(); if (!text) throw bad('Write a comment first.'); e = { kind: 'note', text }; }
  else if (entry?.kind === 'ai') { const q = str(entry.q, 4000).trim(), a = str(entry.a, 60000); if (!q || !a) throw bad('Empty AI answer.'); e = { kind: 'ai', q, a, ms: Number(entry.ms) || null, about: str(entry.about, 200) }; }
  else throw bad('Unknown entry.');
  const all = load();
  const t = all[key] || { key, meta: {}, entries: [] };
  // what the thread is about (ids, check and a short title only)
  const m = meta || {};
  t.meta = { ...t.meta, ...(ID.test(m.jobId || '') ? { jobId: m.jobId } : {}), ...(m.check ? { check: str(m.check, 40) } : {}), ...(m.title ? { title: str(m.title, 200) } : {}) };
  t.entries.push({ id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), ...e });
  all[key] = t; save(all);
  return t;
}
export function deleteEntry(key, id) {
  if (!KEY.test(String(key))) throw bad('Bad thread key.');
  const all = load(); const t = all[key]; if (!t) return { key, meta: {}, entries: [] };
  t.entries = t.entries.filter((e) => e.id !== id);
  if (!t.entries.length) delete all[key]; else all[key] = t;
  save(all);
  return t;
}
