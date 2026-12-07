// ⚡ Performance: scan the app code under test (repo/) for how it reads data, measured
// against the size of the live data (from the Live monitor's last "Data on live" count).
// Reads only the code on this PC and the saved counts: nothing is sent anywhere.
//
// Finds:
//   partial   - "newest N" reads where live holds more than N (the code silently sees part)
//   everything - list() with no limit on data with many records (downloads all of it, every field)
//   large     - one read asking for 2,000+ records at once (slow screens, heavy memory)
//   refresh   - a large read that a screen repeats automatically (refetchInterval)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../repo');
const LIVE_DIR = path.resolve(HERE, '..', 'results', 'live');
export const PERF_DIR = path.resolve(HERE, '..', 'results', 'perf');

function latest(kind) {
  try { const f = fs.readdirSync(LIVE_DIR).filter((x) => x.endsWith(`-${kind}.json`)).sort().pop(); return f ? JSON.parse(fs.readFileSync(path.join(LIVE_DIR, f), 'utf8')) : null; } catch { return null; }
}
/** Live record counts, and creation dates (newest first) for the data the checks read in full. */
function liveFacts() {
  const inv = latest('inventory');
  const sizes = Object.fromEntries((inv?.rows || []).map((r) => [r.entity, r.count]));
  const checks = latest('checks');
  const datesOf = (id, filt = () => true) => (checks?.checks?.find((c) => c.id === id)?.rows || []).filter(filt).map((r) => r.created).filter(Boolean).sort().reverse();
  const dates = { Lead: datesOf('lead_numbers'), QuoteReport: datesOf('schedules', (r) => r.kind === 'Payment schedule') };
  return { sizes, dates, sizesAt: inv?.at || null };
}

function files(dir) {
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!/^(node_modules|tests?|__tests__|dist)$/.test(f.name)) walk(p); } else if (/\.(jsx?|tsx?)$/.test(f.name) && !/\.test\./.test(f.name)) out.push(p); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/** Every entities.X.list / filter call: entity, limit, sort, place, and whether it is refreshed automatically. */
function readsInCode() {
  const calls = [];
  for (const f of [...files(path.join(REPO, 'src')), ...files(path.join(REPO, 'base44'))]) {
    const text = fs.readFileSync(f, 'utf8');
    const rel = path.relative(REPO, f).split(path.sep).join('/');
    const area = rel.startsWith('base44/functions') ? 'backend' : rel.startsWith('base44/') ? 'shared' : 'screen';
    const re = /entities\.([A-Za-z]+)\.(list|filter)\(/g;
    let m;
    while ((m = re.exec(text))) {
      let depth = 1, j = m.index + m[0].length;
      while (j < text.length && depth) { if (text[j] === '(') depth++; else if (text[j] === ')') depth--; j++; }
      const args = text.slice(m.index + m[0].length, j - 1);
      // arguments after the filter object (for filter) / from the start (for list)
      let rest = args;
      if (m[2] === 'filter') { let d = 0, k = 0; for (; k < args.length; k++) { const c = args[k]; if ('{[('.includes(c)) d++; else if ('}])'.includes(c)) d--; else if (c === ',' && d === 0) break; } rest = args.slice(k + 1); }
      let sort, limit = null, kindOfLimit, fields = false, paged = false;
      if (/^\s*\{/.test(rest)) {
        // newer style: list({ sort, limit, fields }) / filter(q, { ... }) returns ONE page (100 records by default)
        paged = true;
        sort = (rest.match(/sort:\s*(['"`])([^'"`]*)\1/) || [])[2] || null;
        const n = rest.match(/limit:\s*(\d[\d_]*)/);
        limit = n ? Number(n[1].replace(/_/g, '')) : /limit:\s*[A-Za-z_$]/.test(rest) ? null : 100;
        kindOfLimit = limit !== null ? 'number' : 'variable';
        fields = /fields:/.test(rest);
      } else {
        sort = (rest.match(/^\s*(['"`])([^'"`]*)\1/) || [])[2] || null;
        const num = rest.match(/,\s*(\d[\d_]*)\b/);
        const hasVar = /,\s*[A-Za-z_$][\w.$]*\s*(,|$)/.test(rest);
        limit = num ? Number(num[1].replace(/_/g, '')) : null;
        kindOfLimit = limit !== null ? 'number' : hasVar ? 'variable' : 'none';
        fields = (rest.match(/,/g) || []).length >= 3; // list(sort, limit, skip, fields)
      }
      const line = text.slice(0, m.index).split('\n').length;
      // auto-refresh: the refetchInterval of the useQuery({ ... }) block this read sits in
      let near = '';
      const uq = text.lastIndexOf('useQuery(', m.index);
      if (uq >= 0 && m.index - uq < 4000) {
        let dd = 0, k = uq + 'useQuery'.length;
        for (; k < text.length; k++) { if (text[k] === '(') dd++; else if (text[k] === ')') { dd--; if (!dd) break; } }
        if (k > m.index) near = text.slice(uq, k);
      }
      const refresh = (near.match(/refetchInterval:\s*([\d_]+(?:\s*\*\s*[\d_]+)*)/) || [])[1];
      const refreshMs = refresh ? refresh.split('*').reduce((a, x) => a * Number(x.replace(/[_\s]/g, '')), 1) : null;
      const defaultPage = paged && !/limit:/.test(rest);
      calls.push({ entity: m[1], kind: m[2], limit, limitKind: kindOfLimit, sort, file: rel, line, area, refreshMs, fields, paged, defaultPage });
    }
  }
  return calls;
}

const dayOfNth = (arr, n) => (arr?.length > n ? arr[n - 1] : null);

/** Scan the code in repo/ and return the findings, measured against live data. */
export function scanCode(code) {
  const { sizes, dates, sizesAt } = liveFacts();
  const calls = readsInCode();
  const findings = [];
  for (const c of calls) {
    const live = sizes[c.entity];
    const newestFirst = !c.sort || c.sort.startsWith('-');
    const base = { fields: c.fields, entity: c.entity, call: `${c.kind}(${c.sort ? `'${c.sort}'` : ''}${c.limit !== null ? `, ${c.limit}` : c.limitKind === 'variable' ? ', (variable)' : ''})`, file: c.file, line: c.line, area: c.area, limit: c.limit, live: live ?? null, refreshMs: c.refreshMs };
    if (c.kind === 'list' && c.limitKind === 'number' && c.limit >= 100 && live && live > c.limit) { // under 100 = a deliberate "latest few"
      const reach = newestFirst ? dayOfNth(dates[c.entity], c.limit) : null;
      const share = Math.round((c.limit / live) * 100);
      const sev = c.area !== 'screen' ? 'high' : share < 25 ? 'high' : 'medium';
      findings.push({ ...base, type: 'partial', severity: sev, what: `sees ${c.limit.toLocaleString()} of ${live.toLocaleString()} (${share < 1 ? 'under 1' : share}%)${reach ? `, back to ${reach}` : ''}${c.defaultPage ? ' (one page of 100: no limit given)' : ''}`, reach });
    }
    if (c.kind === 'list' && c.limitKind === 'none' && live >= 300) findings.push({ ...base, type: 'everything', severity: live >= 1000 ? 'high' : 'medium', what: `downloads all ${live.toLocaleString()} records, every field` });
    if (c.limitKind === 'number' && c.limit >= 2000 && (live ?? 0) >= 1000) findings.push({ ...base, type: 'large', severity: 'low', what: `asks for up to ${c.limit.toLocaleString()} records at once (live has ${live.toLocaleString()})` });
    if (c.refreshMs && ((c.limitKind === 'none' && live >= 300) || (c.limit ?? 0) >= 1000)) findings.push({ ...base, type: 'refresh', severity: 'medium', what: `repeated every ${Math.round(c.refreshMs / 1000)} s while the screen is open` });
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
