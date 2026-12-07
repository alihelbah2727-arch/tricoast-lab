// ⚡ Performance: scan the app code under test (repo/) for how it reads data, measured
// against the size of the live data (from the Live monitor's last "Data on live" count).
// Reads only the code on this PC and the saved counts: nothing is sent anywhere.
//
// Finds (only for reads of a whole kind of data: list(), or filter({}) with no conditions;
// a filter with conditions reads one job's records and is left out):
//   partial    - "newest N" reads where live holds more than N (the code silently sees part)
//   everything - no limit given: the server's documented default is 5,000 records (every field);
//                past 5,000 on live it silently becomes a partial read. Also whole downloads
//                through the app's paging helpers (fetchCompleteRecords / fetchAllRecords, up to 20,000)
//   large      - one read asking for 2,000+ records at once (slow screens, heavy memory)
//   refresh    - a large read that a screen repeats automatically (refetchInterval)
// Checked against the code in the Dec 6 accuracy review (SDK 0.8.63: list/filter default limit 5,000;
// the options style {sort, limit} returns one page of 100).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../repo');
const LIVE_DIR = path.resolve(HERE, '..', 'results', 'live');
export const PERF_DIR = path.resolve(HERE, '..', 'results', 'perf');
const SDK_DEFAULT = 5000; // list()/filter() with no limit (entities.types.d.ts: "Defaults to 5000")

function latest(kind) {
  try { const f = fs.readdirSync(LIVE_DIR).filter((x) => x.endsWith(`-${kind}.json`)).sort().pop(); return f ? JSON.parse(fs.readFileSync(path.join(LIVE_DIR, f), 'utf8')) : null; } catch { return null; }
}
/** Live record counts, and creation dates (newest first) for the data the checks read in full. */
function liveFacts() {
  const inv = latest('inventory');
  const sizes = Object.fromEntries((inv?.rows || []).map((r) => [r.entity, r.count]));
  const checks = latest('checks');
  const datesOf = (id, filt = () => true) => (checks?.checks?.find((c) => c.id === id)?.rows || []).filter(filt).map((r) => r.created).filter(Boolean).sort().reverse();
  const dates = { Lead: datesOf('lead_numbers'), QuoteReport: datesOf('schedules', (r) => /Quote report|Payment schedule/.test(r.kind || '')) };
  return { sizes, dates, sizesAt: inv?.at || null };
}

function files(dir) {
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!/^(node_modules|tests?|__tests__|dist)$/.test(f.name)) walk(p); } else if (/\.(jsx?|tsx?)$/.test(f.name) && !/\.test\./.test(f.name)) out.push(p); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/** Split a call's argument text into its top-level arguments (commas outside brackets and strings). */
function splitArgs(args) {
  const out = []; let d = 0, q = null, cur = '';
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (q) { cur += c; if (c === '\\') { cur += args[++i] || ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; cur += c; continue; }
    if ('{[('.includes(c)) d++; else if ('}])'.includes(c)) d--;
    if (c === ',' && d === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim());
}
/** A limit held in a name: the last `name = <number>` before the call (const, let, or a default parameter). */
function resolveNumber(text, idx, name) {
  const re = new RegExp(`(?:^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\s*=\\s*(\\d[\\d_]*)\\b`, 'g');
  let m, n = null; const before = text.slice(0, idx);
  while ((m = re.exec(before))) n = Number(m[1].replace(/_/g, ''));
  return n;
}
/** Is the query argument "everything"? yes = {}; maybe = {} unless filters are set; no = has conditions. */
function wholeQuery(text, idx, arg) {
  if (/^\{\s*\}$/.test(arg)) return 'yes';
  if (/\?[\s\S]*:\s*\{\s*\}$/.test(arg)) return 'maybe'; // cond ? { ... } : {}
  if (/^[A-Za-z_$][\w$]*$/.test(arg)) {
    const re = new RegExp(`\\b(?:const|let|var)\\s+${arg.replace(/\$/g, '\\$')}\\s*=\\s*\\{\\s*\\}`, 'g');
    if (re.test(text.slice(Math.max(0, idx - 6000), idx))) return 'maybe'; // const q = {}; then keys added only when filters are set
    // const query = useMemo(() => { const q = {}; ...; return q; }, [...])
    const mm = text.slice(Math.max(0, idx - 6000), idx).match(new RegExp(`\\bconst\\s+${arg.replace(/\$/g, '\\$')}\\s*=\\s*useMemo\\(\\s*\\(\\)\\s*=>\\s*\\{\\s*(?:const|let)\\s+(\\w+)\\s*=\\s*\\{\\s*\\}([\\s\\S]{0,1500}?)return\\s+(\\w+)\\s*;`));
    if (mm && mm[1] === mm[3]) return 'maybe';
  }
  return 'no';
}
/** The refetchInterval of the useQuery({ ... }) block a read sits in. */
function refreshOf(text, idx) {
  const uq = text.lastIndexOf('useQuery(', idx);
  if (uq < 0 || idx - uq > 4000) return null;
  let dd = 0, k = uq + 'useQuery'.length;
  for (; k < text.length; k++) { if (text[k] === '(') dd++; else if (text[k] === ')') { dd--; if (!dd) break; } }
  if (k <= idx) return null;
  const r = (text.slice(uq, k).match(/refetchInterval:\s*([\d_]+(?:\s*\*\s*[\d_]+)*)/) || [])[1];
  return r ? r.split('*').reduce((a, x) => a * Number(x.replace(/[_\s]/g, '')), 1) : null;
}
const isComment = (text, idx) => { const ls = text.lastIndexOf('\n', idx) + 1; const b = text.slice(ls, idx).trim(); return b.startsWith('//') || b.startsWith('*') || b.startsWith('/*'); };
const argsAt = (text, open) => { let depth = 1, j = open; while (j < text.length && depth) { if (text[j] === '(') depth++; else if (text[j] === ')') depth--; j++; } return text.slice(open, j - 1); };

/**
 * Who starts each backend function:
 *   automatic   - named in a workflow (base44/workflows), or started by an automatic function
 *   backend-screen - started from a screen (functions.invoke('name') or functions.name(...)), directly or through another function
 *   both        - both of the above
 *   backend     - only started by other functions that are neither
 *   manual      - no caller found in the code: run by hand, or called from outside (a webhook / API)
 */
function functionAreas(srcFiles) {
  const callsIn = (text) => { const out = new Set(); for (const m of text.matchAll(/invoke\(\s*['"`]([\w-]+)['"`]/g)) out.add(m[1]); for (const m of text.matchAll(/functions\.(\w+)\(/g)) if (m[1] !== 'invoke') out.add(m[1]); return out; };
  const screen = new Set();
  for (const f of srcFiles) for (const n of callsIn(fs.readFileSync(f, 'utf8'))) screen.add(n);
  const wf = new Set();
  const wfDir = path.join(REPO, 'base44', 'workflows');
  if (fs.existsSync(wfDir)) for (const f of fs.readdirSync(wfDir)) { const t = fs.readFileSync(path.join(wfDir, f), 'utf8'); for (const m of t.matchAll(/"(?:function_name|legacy_payload_function)"\s*:\s*"([\w-]+)"/g)) wf.add(m[1]); }
  // edges: function -> functions it starts (shared modules count for every function that imports them)
  const fnDir = path.join(REPO, 'base44', 'functions'), shDir = path.join(REPO, 'base44', 'shared');
  const fnText = {};
  if (fs.existsSync(fnDir)) for (const fn of fs.readdirSync(fnDir)) { const p = path.join(fnDir, fn); if (fs.statSync(p).isDirectory()) fnText[fn] = files(p).map((f) => fs.readFileSync(f, 'utf8')).join('\n'); }
  const sharedCalls = {};
  for (const f of files(shDir)) { const c = callsIn(fs.readFileSync(f, 'utf8')); if (c.size) sharedCalls[path.basename(f).replace(/\.[jt]sx?$/, '')] = c; }
  const edges = {};
  for (const [fn, t] of Object.entries(fnText)) {
    const e = callsIn(t);
    for (const [mod, c] of Object.entries(sharedCalls)) if (new RegExp(`shared/${mod}(\\.[jt]sx?)?['"]`).test(t)) for (const n of c) e.add(n);
    e.delete(fn); edges[fn] = e;
  }
  const closure = (roots) => { const set = new Set(roots), todo = [...roots]; while (todo.length) for (const n of edges[todo.pop()] || []) if (!set.has(n)) { set.add(n); todo.push(n); } return set; };
  const auto = closure(wf), fromScreen = closure(screen);
  const calledByFn = new Set(Object.values(edges).flatMap((e) => [...e]));
  return (fn) => auto.has(fn) && fromScreen.has(fn) ? 'both' : auto.has(fn) ? 'automatic' : fromScreen.has(fn) ? 'backend-screen' : calledByFn.has(fn) ? 'backend' : 'manual';
}

/** The app's paging helpers that download a whole query, and where they stop. */
function pagingHelpers() {
  let kpiMax = 20000, kpiPage = 500;
  try { const t = fs.readFileSync(path.join(REPO, 'src', 'lib', 'kpiPaging.js'), 'utf8'); kpiMax = Number((t.match(/KPI_MAX_RECORDS\s*=\s*([\d_]+)/) || [, '20000'])[1].replace(/_/g, '')); kpiPage = Number((t.match(/KPI_PAGE_SIZE\s*=\s*([\d_]+)/) || [, '500'])[1].replace(/_/g, '')); } catch { /* defaults */ }
  const out = { fetchCompleteRecords: { cap: kpiMax, page: kpiPage, refuses: true }, fetchAllRecords: { cap: kpiMax, page: kpiPage }, fetchAllQuotes: { cap: kpiMax, page: kpiPage, entity: 'Quote' } };
  // backend helper base44/shared/readAll.ts (only in versions that have it)
  try {
    const t = fs.readFileSync(path.join(REPO, 'base44', 'shared', 'readAll.ts'), 'utf8');
    out.readAll = { cap: Number((t.match(/READ_MAX\s*=\s*([\d_]+)/) || [, '20000'])[1].replace(/_/g, '')), page: Number((t.match(/READ_PAGE\s*=\s*([\d_]+)/) || [, '500'])[1].replace(/_/g, '')) };
  } catch { /* not in this version */ }
  return out;
}

/** Every whole-collection read: entities.X.list / filter calls, and the app's paging helpers. */
function readsInCode() {
  const calls = [];
  const srcFiles = files(path.join(REPO, 'src'));
  const areaOf = functionAreas(srcFiles);
  const HELPERS = pagingHelpers();
  for (const f of [...srcFiles, ...files(path.join(REPO, 'base44'))]) {
    const text = fs.readFileSync(f, 'utf8');
    const rel = path.relative(REPO, f).split(path.sep).join('/');
    const fn = rel.startsWith('base44/functions/') ? rel.split('/')[2] : null;
    const area = fn ? areaOf(fn) : rel.startsWith('base44/') ? 'shared' : 'screen';
    const lineOf = (i) => text.slice(0, i).split('\n').length;
    // 1) entities.X.list(...) / entities.X.filter(...)
    const re = /entities\.([A-Za-z]+)\.(list|filter)\(/g;
    let m;
    while ((m = re.exec(text))) {
      if (isComment(text, m.index)) continue;
      const args = splitArgs(argsAt(text, m.index + m[0].length));
      let whole = 'yes', rest = args;
      if (m[2] === 'filter') { whole = wholeQuery(text, m.index, args[0] || ''); rest = args.slice(1); }
      let sort = null, limit = null, kindOfLimit, fields = false, paged = false, limitName = null;
      if (/^\{/.test(rest[0] || '')) {
        // newer style: list({ sort, limit, fields }) / filter(q, { ... }) returns ONE page (100 records by default)
        paged = true;
        const o = rest[0];
        sort = (o.match(/sort:\s*(['"`])([^'"`]*)\1/) || [])[2] || null;
        const n = o.match(/limit:\s*(\d[\d_]*)/), v = o.match(/limit:\s*([A-Za-z_$][\w$]*)/) || (/[{,]\s*limit\s*[,}]/.test(o) ? [, 'limit'] : null);
        if (n) limit = Number(n[1].replace(/_/g, ''));
        else if (v) { limitName = v[1]; limit = resolveNumber(text, m.index, v[1]); }
        else limit = 100;
        kindOfLimit = limit !== null ? 'number' : 'variable';
        fields = /fields/.test(o);
      } else {
        sort = ((rest[0] || '').match(/^(['"`])([^'"`]*)\1$/) || [])[2] || null;
        const l = rest[1];
        if (l && /^\d[\d_]*$/.test(l)) { limit = Number(l.replace(/_/g, '')); kindOfLimit = 'number'; }
        else if (l && /^[A-Za-z_$][\w$]*$/.test(l) && l !== 'undefined' && l !== 'null') { limitName = l; limit = resolveNumber(text, m.index, l); kindOfLimit = limit !== null ? 'number' : 'variable'; }
        else kindOfLimit = 'none';
        fields = rest.length >= 4; // list(sort, limit, skip, fields)
      }
      const defaultPage = paged && limit === 100 && !/limit/.test(rest[0] || '');
      calls.push({ entity: m[1], kind: m[2], whole, limit, limitKind: kindOfLimit, limitName, sort, file: rel, line: lineOf(m.index), area, refreshMs: refreshOf(text, m.index), fields, paged, defaultPage });
    }
    // 2) paging helpers that download a whole query: fetchCompleteRecords('X', {}), fetchAllRecords('X', {}), fetchAllQuotes({})
    const hre = /\b(fetchCompleteRecords|fetchAllRecords|fetchAllQuotes)\(/g;
    while ((m = hre.exec(text))) {
      if (isComment(text, m.index) || /function\s*$/.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
      const h = HELPERS[m[1]];
      const args = splitArgs(argsAt(text, m.index + m[0].length));
      let entity = h.entity, qi = 0;
      if (!entity) { entity = ((args[0] || '').match(/^(['"`])(\w+)\1$/) || [])[2]; qi = 1; }
      if (!entity) continue;
      const whole = args[qi] === undefined ? 'yes' : wholeQuery(text, m.index, args[qi]);
      calls.push({ entity, kind: m[1], helper: true, whole, limit: h.cap, page: h.page, refuses: !!h.refuses, limitKind: 'helper', sort: ((args[qi + 1] || '').match(/sort:\s*(['"`])([^'"`]*)\1/) || [])[2] || null, file: rel, line: lineOf(m.index), area, refreshMs: refreshOf(text, m.index), fields: /fields/.test(args[qi + 1] || '') });
    }
    // 3) a paging loop defined in the same file: async function fetchAll(entity, query, sort) { for (i < N) ... filter(query, { limit: P, cursor }) }
    for (const d of text.matchAll(/(?:async\s+)?function\s+(fetchAll\w*)\s*\(\s*entity\b[^)]*\)\s*\{([\s\S]{0,800}?)\n\}/g)) {
      if (!/base44\.entities\[entity\]\.filter\(/.test(d[2])) continue;
      const pages = Number((d[2].match(/i\s*<\s*(\d+)/) || [])[1] || 0), size = Number((d[2].match(/limit:\s*(\d+)/) || [])[1] || 0);
      if (!pages || !size) continue;
      for (const c of text.matchAll(new RegExp(`\\b${d[1]}\\(\\s*(['"\`])(\\w+)\\1\\s*,`, 'g'))) {
        const args = splitArgs(argsAt(text, c.index + d[1].length + 1));
        calls.push({ entity: c[2], kind: d[1], helper: true, whole: wholeQuery(text, c.index, args[1] || ''), limit: pages * size, page: size, refuses: false, limitKind: 'helper', sort: ((args[2] || '').match(/^(['"`])([^'"`]*)\1$/) || [])[2] || null, file: rel, line: lineOf(c.index), area, refreshMs: refreshOf(text, c.index), fields: false });
      }
    }
    // 4) backend paging helper (shared/readAll.ts, only in some versions): readAll(base44...entities.X, query, { fields, max })
    if (HELPERS.readAll) {
      const rre = /\breadAll\(\s*[\w.]*entities\.([A-Za-z]+)\s*,/g;
      while ((m = rre.exec(text))) {
        if (isComment(text, m.index)) continue;
        const args = splitArgs(argsAt(text, m.index + 'readAll('.length));
        const opts = args[2] || '';
        const max = Number((opts.match(/max:\s*(\d[\d_]*)/) || [])[1]?.replace(/_/g, '') || HELPERS.readAll.cap);
        calls.push({ entity: m[1], kind: 'readAll', helper: true, whole: args[1] === undefined ? 'yes' : wholeQuery(text, m.index, args[1]), limit: max, page: HELPERS.readAll.page, refuses: false, limitKind: 'helper', sort: (opts.match(/sort:\s*(['"`])([^'"`]*)\1/) || [])[2] || null, file: rel, line: lineOf(m.index), area, refreshMs: null, fields: /fields/.test(opts) });
      }
    }
  }
  return calls;
}

const dayOfNth = (arr, n) => (arr?.length > n ? arr[n - 1] : null);
const DATE_SORT = /^-?(created_date|updated_date|\w*_date|\w*_at)$/;
const AUTO_AREAS = new Set(['automatic', 'both', 'shared']);

/** Scan the code in repo/ and return the findings, measured against live data. */
export function scanCode(code) {
  const { sizes, dates, sizesAt } = liveFacts();
  const calls = readsInCode();
  const findings = [];
  for (const c of calls) {
    if (c.whole === 'no') continue; // a filter with conditions reads one job's records: the collection size says nothing
    const live = sizes[c.entity];
    const maybe = c.whole === 'maybe' ? ' (when no filters are set)' : '';
    // "back to <date>" only when the read really keeps the newest by creation (no sort = -created_date)
    const byCreated = !c.sort || c.sort === '-created_date';
    const automatic = AUTO_AREAS.has(c.area);
    const callText = c.helper ? `${c.kind}('${c.entity}', ${c.whole === 'yes' ? '{}' : 'query'})` : `${c.kind}(${c.kind === 'filter' ? (c.whole === 'yes' ? '{}, ' : 'query, ') : ''}${c.sort ? `'${c.sort}'` : c.limit !== null || c.limitName ? 'null' : ''}${c.limitName ? `, ${c.limitName}${c.limit !== null ? ` = ${c.limit}` : ''}` : c.limit !== null && !c.defaultPage ? `, ${c.limit}` : ''})`;
    const base = { fields: c.fields, entity: c.entity, call: callText, file: c.file, line: c.line, area: c.area, limit: c.limit, live: live ?? null, refreshMs: c.refreshMs, maybe: c.whole === 'maybe' };
    const sortWords = (s) => `sorted by ${s.replace(/^-/, '').replace(/_/g, ' ')}${s.startsWith('-') ? (DATE_SORT.test(s) ? ' (newest first)' : ' (descending)') : ''}`;
    if (c.helper) {
      // reads every page: complete up to the helper's cap
      if (live && live > c.limit) findings.push({ ...base, type: 'partial', severity: 'high', what: `stops at ${c.limit.toLocaleString()} of ${live.toLocaleString()}${c.refuses ? ': the helper then refuses and the screen shows an error' : ''}${maybe}` });
      else if (live >= 300) findings.push({ ...base, type: 'everything', severity: live >= 1000 || automatic ? 'high' : 'medium', what: `downloads all ${live.toLocaleString()} records in pages of ${c.page}${c.fields ? '' : ', every field'} (the helper stops at ${c.limit.toLocaleString()})${maybe}` });
      if (c.refreshMs && live >= 300) findings.push({ ...base, type: 'refresh', severity: 'medium', what: `repeated every ${Math.round(c.refreshMs / 1000)} s while the screen is open${maybe}` });
      continue;
    }
    const sees = c.limitKind === 'number' ? c.limit : c.limitKind === 'none' ? SDK_DEFAULT : null;
    if (sees !== null && (c.limitKind === 'none' || c.limit >= 100) && live && live > sees) { // under 100 = a deliberate "latest few"
      const reach = byCreated ? dayOfNth(dates[c.entity], sees) : null;
      const share = Math.round((sees / live) * 100);
      const sev = automatic ? 'high' : share < 25 ? 'high' : 'medium';
      findings.push({ ...base, type: 'partial', severity: sev, what: `sees ${sees.toLocaleString()} of ${live.toLocaleString()} (${share < 1 ? 'under 1' : share}%)${reach ? `, back to ${reach}` : !byCreated ? (/^-updated_date$/.test(c.sort) ? `: the ${sees.toLocaleString()} most recently changed` : `: the first ${sees.toLocaleString()} ${sortWords(c.sort)}`) : ''}${c.defaultPage ? ' (one page of 100: no limit given)' : c.limitKind === 'none' ? ' (no limit given: the documented default is 5,000)' : ''}${c.limitName ? ` (the limit comes from ${c.limitName} = ${sees.toLocaleString()} in the code)` : ''}${maybe}`, reach });
    }
    if (c.limitKind === 'none' && live >= 300 && live <= SDK_DEFAULT) findings.push({ ...base, type: 'everything', severity: live >= 1000 ? 'high' : 'medium', what: `downloads all ${live.toLocaleString()} records, every field${live > SDK_DEFAULT * 0.8 ? ` (past the documented default of ${SDK_DEFAULT.toLocaleString()} it will silently miss records)` : ''}${maybe}` });
    if (c.limitKind === 'number' && c.limit >= 2000 && (live ?? 0) >= 1000) findings.push({ ...base, type: 'large', severity: 'low', what: `asks for up to ${c.limit.toLocaleString()} records at once (live has ${live.toLocaleString()})${c.limit > SDK_DEFAULT ? `; may be capped at ${SDK_DEFAULT.toLocaleString()} by the server` : ''}${maybe}` });
    if (c.refreshMs && ((c.limitKind === 'none' && live >= 300) || (c.limit ?? 0) >= 1000)) findings.push({ ...base, type: 'refresh', severity: 'medium', what: `repeated every ${Math.round(c.refreshMs / 1000)} s while the screen is open${maybe}` });
  }
  const count = (t) => findings.filter((f) => f.type === t).length;
  return {
    at: new Date().toISOString(), code, sizesAt,
    summary: { reads: calls.length, partial: count('partial'), everything: count('everything'), large: count('large'), refresh: count('refresh'), high: findings.filter((f) => f.severity === 'high').length },
    findings,
  };
}

// ------------------------------------------------------------------ saved scans (one per code version)
export function saveScan(scan) {
  fs.mkdirSync(PERF_DIR, { recursive: true });
  const id = `${scan.at.replace(/[-:]/g, '').replace(/\..*/, '')}-${scan.code?.short || 'nocode'}`;
  fs.writeFileSync(path.join(PERF_DIR, `${id}.json`), JSON.stringify({ id, ...scan }));
  return id;
}
export function listScans() {
  if (!fs.existsSync(PERF_DIR)) return [];
  return fs.readdirSync(PERF_DIR).filter((f) => f.endsWith('.json')).map((f) => { try { const { findings, ...s } = JSON.parse(fs.readFileSync(path.join(PERF_DIR, f), 'utf8')); return s; } catch { return null; } }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at));
}
export function getScan(id) { if (!/^[\w-]{1,80}$/.test(String(id))) return null; try { return JSON.parse(fs.readFileSync(path.join(PERF_DIR, `${id}.json`), 'utf8')); } catch { return null; } }
/** What changed between two scans: fixed (gone) and new findings, matched by type + data + file. */
export function compareScans(a, b) {
  const key = (f) => `${f.type}|${f.entity}|${f.file}|${f.limit ?? ''}`;
  const A = new Map(a.findings.map((f) => [key(f), f])), B = new Map(b.findings.map((f) => [key(f), f]));
  return { fixed: a.findings.filter((f) => !B.has(key(f))), added: b.findings.filter((f) => !A.has(key(f))), same: b.findings.filter((f) => A.has(key(f))).length };
}
