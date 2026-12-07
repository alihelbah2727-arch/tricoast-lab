// 🩺 Live monitor: READ-ONLY access to the real Tri Coast system on Base44.
//
// Rules this file enforces (do not loosen without the owner's say-so):
//  1. GET requests only, to /apps/<app>/entities/<Entity>[/count | /v2/list | /<id>].
//     The single exception is proveReadOnly(): a PUT with an empty body to a record id
//     that does not exist, to show the token is refused for changes. Nothing can change.
//  2. Gentle on the live system: one request at a time, at least GAP_MS apart, a hard cap
//     per run (MAX_REQUESTS), and a pause when Base44 says "too many requests" (429).
//  3. No personal data: list reads must name the fields they need (ids, dates, statuses,
//     amounts). Callers keep only counts and record ids. Nothing read is written to disk
//     here, and the token is never logged or returned.
//  4. The token comes from test-lab/base44-token.local.txt (git-ignored), on this PC only.

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

// The lab replaces the global fetch with a guard that blocks every outside call (so the
// app's code under test can never reach real services). The live monitor is the one
// deliberate exception, so it sends with node:https directly, and only to base44.app.
function httpsSend(method, url, headers, body, timeout) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== 'base44.app') return reject(new Error('live reads may only go to https://base44.app'));
    const req = https.request(u, { method, headers: { ...headers, ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}) }, timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error(`no answer within ${timeout / 1000}s`)));
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOKEN_FILE = path.resolve(HERE, '..', 'base44-token.local.txt');
export const APP_ID = '69ebcaa8425be0da00726f40'; // Tri Coast OS (the id in the app's own file links)
const API = `https://base44.app/api/apps/${APP_ID}/entities`;
export const LIVE_APP = 'https://tricoast-os.com'; // the live app's address (the one its own emails use); tricoast-os.base44.app answers 404
const GAP_MS = 600;          // pause between requests
const MAX_REQUESTS = 400;    // per run, hard stop
const TIMEOUT_MS = 30000;

export function tokenPresent() { try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim().length > 20; } catch { return false; } }
function token() {
  let t = '';
  try { t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { /* missing */ }
  if (!t) throw Object.assign(new Error('No access token: save it in test-lab\\base44-token.local.txt (see ⚙ Settings).'), { status: 400 });
  return t;
}
const scrub = (s, t) => String(s || '').split(t || '\u0000').join('[token]').slice(0, 300);
const ENTITY = /^[A-Z][A-Za-z0-9]{1,60}$/;
const ID = /^[a-f0-9]{24}$/i;

/** One run's connection: queue, counters and the stop switch. */
export function liveSession() {
  const t = token();
  const s = { requests: 0, records: 0, bytes: 0, ms: 0, waits: 0, stopped: false, log: [] };
  let last = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function send(method, url, body) {
    if (s.stopped) throw Object.assign(new Error('Stopped.'), { stopped: true });
    if (s.requests >= MAX_REQUESTS) throw Object.assign(new Error(`Request limit for one run reached (${MAX_REQUESTS}). Use a "from date" to read less.`), { limit: true });
    const wait = last + GAP_MS - Date.now(); if (wait > 0) await sleep(wait);
    for (let attempt = 0; attempt < 4; attempt++) {
      s.requests += 1;
      const t0 = Date.now();
      let res;
      try {
        res = await httpsSend(method, url, { Authorization: `Bearer ${t}`, 'X-App-Id': APP_ID, 'Content-Type': 'application/json', Accept: 'application/json' }, body === undefined ? undefined : JSON.stringify(body), TIMEOUT_MS);
      } catch (err) { last = Date.now(); throw new Error('Could not reach Base44: ' + scrub(err.message, t)); }
      const text = res.text;
      last = Date.now(); s.ms += last - t0; s.bytes += text.length;
      if (res.status === 429 && attempt < 3) { // Base44 asks us to slow down
        const ra = Number(res.headers['retry-after']) || 5 * (attempt + 1);
        s.waits += 1; await sleep(Math.min(ra, 60) * 1000); continue;
      }
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
      if (res.status < 200 || res.status >= 300) throw Object.assign(new Error(`Base44 answered ${res.status}: ${scrub(json?.message || json?.detail || json?.error || text, t)}`), { status: res.status });
      if (json === null) throw Object.assign(new Error(`Base44 answered ${res.status} with no data (unexpected).`), { status: res.status, empty: true });
      return json;
    }
    throw new Error('Base44 kept saying "too many requests". Try again later.');
  }
  const ent = (e) => { if (!ENTITY.test(e)) throw new Error('bad entity name'); return `${API}/${e}`; };
  const q = (params) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, typeof v === 'string' ? v : JSON.stringify(v)); const x = u.toString(); return x ? `?${x}` : ''; };
  return {
    stats: s,
    stop() { s.stopped = true; },
    /** How many records match (no records are read). */
    async count(entity, query) { const r = await send('GET', `${ent(entity)}/count${q({ q: query })}`); return typeof r === 'number' ? r : r?.count; },
    /** One page of records, only `fields` (required). Returns { items, cursor }. */
    async page(entity, { fields, query, sort, limit = 200, cursor } = {}) {
      if (!fields?.length) throw new Error('Live reads must list the fields they need.');
      const r = await send('GET', `${ent(entity)}/v2/list${q({ q: query, sort, limit: String(limit), cursor, fields: fields.join(',') })}`);
      const items = Array.isArray(r) ? r : r?.items || r?.results || r?.data || [];
      s.records += items.length;
      return { items, cursor: Array.isArray(r) ? null : (r?.next_cursor || r?.cursor || r?.nextCursor || null), raw: Array.isArray(r) ? null : Object.keys(r || {}) };
    },
    /** Every record (page by page) with only `fields`; stops at `max` records. */
    async all(entity, { fields, query, sort, max = 5000, pageSize = 200, onPage } = {}) {
      const out = []; let cursor = null;
      do {
        const p = await this.page(entity, { fields, query, sort, limit: pageSize, cursor });
        out.push(...p.items); cursor = p.cursor; onPage?.(out.length);
        if (out.length >= max) return { items: out.slice(0, max), capped: true };
      } while (cursor);
      return { items: out, capped: false };
    },
    /** Ask to change a record that does not exist, with no changes: shows whether the token is refused for writes. */
    async proveReadOnly(entity) {
      try { await send('PUT', `${ent(entity)}/000000000000000000000000`, {}); return { refused: false, status: 200 }; }
      catch (err) { return { refused: err.status === 401 || err.status === 403, status: err.status || null, message: err.message }; }
    },
  };
}
export { ID as LIVE_ID };
