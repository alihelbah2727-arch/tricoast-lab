// A local copy of the live data the checks read, so the lab does not re-read
// everything from Base44 on every run.
//
// How it works (tested on live, Dec 7 2026: asking for "changed since" returned every new
// and every changed lead and contract lock, and missed none):
//   1. First read of a kind of data: everything, once. Saved in results/live/cache/<Kind>.json
//      (the same non-personal fields the checks always read; the folder is git-ignored).
//   2. Later reads: only the records created or changed since the last read
//      (updated_date >= last read, minus an overlap), merged into the copy.
//   3. Deletions cannot be seen that way. So after merging, the number of records on live
//      is counted (one request). If it differs from the copy, the ids are read again and
//      the records that are gone are removed.
//   4. A copy read less than FRESH_MS ago is used as it is: no request at all.
//   5. Safety net: a copy older than FULL_DAYS is read again in full; `full: true` forces it.
//
// Every request still goes through the live session (lab/live.mjs): GET only, one at a
// time, paced, capped per run.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CACHE_DIR = path.resolve(HERE, '..', 'results', 'live', 'cache');
export const FRESH_MS = 15 * 60 * 1000;      // a copy this new is used without asking live
const OVERLAP_MS = 10 * 60 * 1000;           // re-ask this far back, so nothing slips between two reads
const FULL_DAYS = 7;                         // re-read everything when the last full read is older
const MAX = 40000;

const fileOf = (name) => path.join(CACHE_DIR, `${name.replace(/[^\w-]/g, '_')}.json`);
const readFile = (name) => { try { return JSON.parse(fs.readFileSync(fileOf(name), 'utf8')); } catch { return null; } };
const writeFile = (name, data) => { fs.mkdirSync(CACHE_DIR, { recursive: true }); const tmp = fileOf(name) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data)); fs.renameSync(tmp, fileOf(name)); };
// Base44 writes dates without a zone ("2026-12-07T10:54:51.868000"): they are UTC.
const ms = (d) => { if (!d) return NaN; const s = String(d); return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); };
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const byCreatedDesc = (a, b) => String(b.created_date || '').localeCompare(String(a.created_date || ''));

/** What the copies hold now (for the page): [{ name, entity, records, readAt, fullAt }] */
export function cacheStatus() {
  try {
    return fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith('.json')).map((f) => {
      try { const c = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), 'utf8')); return { name: c.name, entity: c.entity, records: Object.keys(c.items || {}).length, readAt: c.readAt, fullAt: c.fullAt }; } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

/** Forget every local copy (the next run reads everything again). */
export function clearCache() { try { fs.rmSync(CACHE_DIR, { recursive: true, force: true }); } catch { /* nothing to clear */ } }

/**
 * The records of one kind of data, from the local copy brought up to date.
 * @param s        live session (lab/live.mjs)
 * @param name     name of this copy (one per kind of data and base query)
 * @param entity   Base44 entity
 * @param fields   fields the caller needs (id, created_date and updated_date are added)
 * @param opts.query   base query the copy is limited to (e.g. the last 90 days), or undefined
 * @param opts.keep    (record) => boolean: drop records that fell out of the base query (a sliding window)
 * @param opts.full    read everything again
 * @param opts.report  (info) => void, info = { name, entity, mode: 'copy'|'changes'|'full', records, changed, removed, requests, readAt }
 * @returns {{ items: object[], capped: boolean }} newest created first, like a direct read
 */
export async function cachedAll(s, name, entity, fields, { query, base, keep, full = false, onPage, report = () => {} } = {}) {
  const want = [...new Set(['id', 'created_date', 'updated_date', ...fields])];
  // `base` names a base query whose values move (a sliding window), so the copy is not thrown away each day
  const baseKey = base || JSON.stringify(query || {});
  const r0 = s.stats.requests;
  let c = readFile(name);
  const usable = c && c.entity === entity && c.base === baseKey && want.every((f) => c.fields.includes(f));
  const done = (mode, extra = {}) => {
    const items = Object.values(c.items).sort(byCreatedDesc);
    report({ name, entity, mode, records: items.length, changed: 0, removed: 0, ...extra, requests: s.stats.requests - r0, readAt: c.readAt });
    return { items, capped: Boolean(c.capped) };
  };
  const fullRead = async () => {
    const startedAt = new Date().toISOString();
    const all = await s.all(entity, { fields: usable ? c.fields : [...new Set([...(c && c.entity === entity ? c.fields : []), ...want])], query, sort: '-created_date', max: MAX, onPage });
    c = { name, entity, base: baseKey, fields: usable ? c.fields : [...new Set([...(c && c.entity === entity ? c.fields : []), ...want])], readAt: startedAt, fullAt: startedAt, capped: all.capped, items: Object.fromEntries(all.items.map((x) => [x.id, x])) };
    writeFile(name, c);
    return done('full');
  };

  if (!usable || full || c.capped) return fullRead();
  const age = Date.now() - Date.parse(c.readAt);
  if (age >= 0 && age < FRESH_MS) return done('copy');
  if (Date.now() - Date.parse(c.fullAt || c.readAt) > FULL_DAYS * 86400000) return fullRead();

  // ---- only what was created or changed since the last read
  const startedAt = new Date().toISOString();
  // Base44 stamps updated_date with its own clock: go back from the newest stamp we hold (or our read time, if earlier).
  let newest = NaN;
  for (const x of Object.values(c.items)) { const t = ms(x.updated_date); if (!(t <= newest)) newest = t; }
  const from = new Date(Math.min(Date.parse(c.readAt), Number.isNaN(newest) ? Infinity : newest) - OVERLAP_MS).toISOString();
  const ch = await s.all(entity, { fields: c.fields, query: { ...(query || {}), updated_date: { $gte: from } }, sort: '-updated_date', max: MAX, onPage });
  if (ch.capped) return fullRead();
  let changed = 0;
  for (const x of ch.items) { const old = c.items[x.id]; if (!old || JSON.stringify(old) !== JSON.stringify(x)) changed += 1; c.items[x.id] = x; }
  let removed = 0;
  if (keep) for (const [id, x] of Object.entries(c.items)) if (!keep(x)) { delete c.items[id]; removed += 1; }

  // ---- deletions: the count on live must match the copy
  const liveCount = await s.count(entity, query);
  if (typeof liveCount === 'number' && liveCount !== Object.keys(c.items).length) {
    const ids = await s.all(entity, { fields: ['id'], query, sort: '-created_date', max: MAX });
    const live = new Set(ids.items.map((x) => x.id));
    for (const id of Object.keys(c.items)) if (!live.has(id)) { delete c.items[id]; removed += 1; }
    // a record on live that the copy does not hold (should not happen): read everything again
    if (ids.capped || [...live].some((id) => !c.items[id])) return fullRead();
  }
  c.readAt = startedAt;
  writeFile(name, c);
  return done('changes', { changed, removed });
}

/**
 * Child records read per parent (material order lines by order id): the copy holds the
 * lines of the parents asked for so far.
 *  - lines of parents not yet in the copy are read (in batches of 40 parent ids);
 *  - lines changed since the last read are fetched with one "changed since" query;
 *  - deletions: the line count per batch of parents is compared with the copy; a batch that
 *    differs is read again.
 */
export async function cachedChildren(s, name, entity, fields, parentField, parentIds, { full = false, onPage, report = () => {} } = {}) {
  const want = [...new Set(['id', 'created_date', 'updated_date', parentField, ...fields])];
  const r0 = s.stats.requests;
  let c = readFile(name);
  const usable = c && c.entity === entity && c.parentField === parentField && sameSet(c.fields, want);
  if (!usable || full || Date.now() - Date.parse(c.fullAt || 0) > FULL_DAYS * 86400000) c = { name, entity, parentField, fields: want, readAt: null, fullAt: new Date().toISOString(), parents: [], items: {} };
  const ids = [...new Set(parentIds)];
  const finish = (mode, extra = {}) => {
    const set = new Set(ids);
    const items = Object.values(c.items).filter((x) => set.has(x[parentField]));
    report({ name, entity, mode, records: items.length, changed: 0, removed: 0, ...extra, requests: s.stats.requests - r0, readAt: c.readAt });
    return items;
  };
  const readBatch = async (batch) => {
    const { items } = await s.all(entity, { fields: want, query: { [parentField]: { $in: batch } }, max: 10000, onPage });
    for (const id of Object.keys(c.items)) if (batch.includes(c.items[id][parentField])) delete c.items[id];
    for (const x of items) c.items[x.id] = x;
  };
  const covered = new Set(c.parents);
  const missing = ids.filter((id) => !covered.has(id));
  const fresh = c.readAt && Date.now() - Date.parse(c.readAt) < FRESH_MS;
  if (fresh && !missing.length) return finish('copy');

  const startedAt = new Date().toISOString();
  let changed = 0, removed = 0;
  if (c.readAt && !fresh) {
    let newest = NaN;
    for (const x of Object.values(c.items)) { const t = ms(x.updated_date); if (!(t <= newest)) newest = t; }
    const from = new Date(Math.min(Date.parse(c.readAt), Number.isNaN(newest) ? Infinity : newest) - OVERLAP_MS).toISOString();
    const ch = await s.all(entity, { fields: want, query: { updated_date: { $gte: from } }, sort: '-updated_date', max: MAX, onPage });
    for (const x of ch.items) if (covered.has(x[parentField])) { const old = c.items[x.id]; if (!old || JSON.stringify(old) !== JSON.stringify(x)) changed += 1; c.items[x.id] = x; }
    // a line moved to another parent or cleared: it is in the copy under its old parent, and now says otherwise
    for (const x of ch.items) if (!covered.has(x[parentField]) && c.items[x.id]) { delete c.items[x.id]; removed += 1; }
    // deletions, per batch of parents already in the copy
    const old = ids.filter((id) => covered.has(id));
    const perParent = {};
    for (const x of Object.values(c.items)) perParent[x[parentField]] = (perParent[x[parentField]] || 0) + 1;
    for (let i = 0; i < old.length; i += 40) {
      const batch = old.slice(i, i + 40);
      const n = await s.count(entity, { [parentField]: { $in: batch } });
      const mine = batch.reduce((a, id) => a + (perParent[id] || 0), 0);
      if (typeof n === 'number' && n !== mine) { await readBatch(batch); removed += Math.max(0, mine - n); }
    }
  }
  for (let i = 0; i < missing.length; i += 40) await readBatch(missing.slice(i, i + 40));
  c.parents = [...new Set([...c.parents, ...ids])];
  c.readAt = startedAt;
  writeFile(name, c);
  return finish(missing.length === ids.length ? 'full' : 'changes', { changed, removed });
}
