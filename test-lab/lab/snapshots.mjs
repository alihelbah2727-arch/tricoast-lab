// Before / after pictures of the local Tri Coast OS app (http://127.0.0.1:5173)
// while an issue is reproduced. Only the LOCAL copy on fake test data is opened;
// the live Base44 site is never visited.
//
// Uses Playwright from repo/node_modules with the installed Microsoft Edge,
// signed in to the local app as the fake admin admin1@example.test.
// Before each picture, any email on the page that is not a test address
// (example.test / example.com) is blanked, so real accounts kept in the
// test database never end up in a picture.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getConfigValue } from '../../repo/server/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SNAP_DIR = path.join(here, '..', 'results', 'snapshots');
const APP = 'http://127.0.0.1:5173';
const LOGIN_AS = 'admin1@example.test';
const VIEW = { width: 1280, height: 900 };

let browser = null, context = null, loggedIn = false;

function loadPlaywright() {
  try { return createRequire(new URL('../../repo/package.json', import.meta.url))('playwright'); } catch { return null; }
}

/** Is the local app answering? (No picture is attempted when it is not.) */
export async function appRunning() {
  try { const r = await fetch(APP, { signal: AbortSignal.timeout(10000) }); return r.ok; } catch { return false; }
}

async function page() {
  if (!browser || !browser.isConnected()) {
    const pw = loadPlaywright();
    if (!pw) throw new Error('Playwright is not installed in the app folder (repo/node_modules).');
    browser = await pw.chromium.launch({ channel: 'msedge', headless: true });
    context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
    loggedIn = false;
  }
  const p = await context.newPage();
  p.setDefaultTimeout(60000);
  return p;
}

async function login(p) {
  const pw = getConfigValue('DEV_LOGIN_PASSWORD');
  if (!pw) throw new Error('The local app has no dev login password set.');
  await p.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#email', { timeout: 120000 });
  await p.fill('#email', LOGIN_AS);
  await p.fill('#password', pw);
  await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 120000 }), p.click('button[type=submit]')]);
  loggedIn = true;
}

// Sign in once before several pictures are taken at the same time.
async function signedIn() { if (loggedIn && browser?.isConnected()) return; const p = await page(); try { await login(p); } finally { await p.close().catch(() => {}); } }

const settle = async (p, ms) => { await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(ms); };

// Blank every email address that is not a test address, in text and in form fields.
function blankRealEmails() {
  const RX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const keep = (m) => /@example\.(test|com)$/i.test(m) || /@homedepot\.com$/i.test(m);
  const fix = (s) => s.replace(RX, (m) => (keep(m) ? m : 'admin (hidden)'));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
  for (const el of document.querySelectorAll('input, textarea')) { const v = fix(el.value || ''); if (v !== el.value) el.value = v; }
}

/**
 * Take one picture of an app page. Never throws: returns { label, file, path, at } or { label, error }.
 * @param {string} key   test key, e.g. "H07" or "leads:L15" (folder name)
 * @param {string} label "before", "after" or a step label
 * @param {string} appPath page in the app, e.g. "/leads"
 */
export async function capture(key, label, appPath = '/', fileTag = label) {
  const at = new Date().toISOString();
  const safeKey = String(key).replace(/[^\w-]/g, '_');
  const safeLabel = String(fileTag).toLowerCase().replace(/[^\w-]+/g, '-').slice(0, 40) || 'shot';
  let p = null;
  try {
    p = await page();
    if (!loggedIn) await login(p);
    await p.goto(APP + appPath, { waitUntil: 'domcontentloaded' });
    if (new URL(p.url()).pathname.startsWith('/login')) { await login(p); await p.goto(APP + appPath, { waitUntil: 'domcontentloaded' }); }
    await settle(p, 1500);
    await p.evaluate(blankRealEmails);
    // The visible text below the app menu, to tell what changed (clock times removed).
    const text = await p.evaluate(() => {
      const h = document.querySelector('header'); const all = document.body.innerText; const head = h ? h.innerText : '';
      const body = head && all.startsWith(head) ? all.slice(head.length) : all;
      // Values typed in form fields are not page text: add them as "Field: value" lines.
      const label = (el) => (el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name || '').trim().slice(0, 40);
      const fields = [...document.querySelectorAll('main input, main textarea, main select, input, textarea, select')]
        .filter((el, i, a) => a.indexOf(el) === i && el.offsetParent && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'hidden' && el.type !== 'search')
        .map((el) => { const v = el.tagName === 'SELECT' ? el.selectedOptions?.[0]?.text : el.value; return v ? `${label(el) || 'Field'}: ${v}` : ''; })
        .filter(Boolean);
      return body + '\n' + fields.join('\n');
    }).catch(() => '');
    const dir = path.join(SNAP_DIR, safeKey);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${safeLabel}.png`;
    // Crop to the page content: below the app's top menu, down to the last visible content (no empty space).
    const clip = await p.evaluate(({ w, h }) => {
      const head = document.querySelector('header') || document.querySelector('nav');
      const top = Math.max(0, Math.min(200, Math.round(head ? head.getBoundingClientRect().bottom : 0)));
      let bottom = 0;
      const floating = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return true; } return false; };
      for (const el of document.body.querySelectorAll('*')) {
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || floating(el)) continue;
        // only things you can see: text, pictures, icons, form fields, table rows, bordered boxes
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
        const boxed = parseFloat(cs.borderBottomWidth) > 0 && el.getBoundingClientRect().height < h * 0.9;
        if (!own && !boxed && !/^(IMG|SVG|INPUT|SELECT|TEXTAREA|BUTTON|TR|CANVAS)$/i.test(el.tagName)) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.height && r.top < h && r.bottom > top) bottom = Math.max(bottom, Math.min(h, r.bottom));
      }
      const end = Math.min(h, Math.max(top + 360, Math.round(bottom) + 16));
      return { x: 0, y: top, width: w, height: end - top };
    }, { w: VIEW.width, h: VIEW.height });
    await p.screenshot({ path: path.join(dir, file), clip });
    return { label, path: appPath, at, text, file: `/snapshots/${safeKey}/${file}?t=${Date.parse(at)}` };
  } catch (err) {
    return { label, path: appPath, at, error: String(err?.message || err).split('\n')[0].slice(0, 300) };
  } finally {
    await p?.close().catch(() => {});
  }
}

// ------------------------------------------------------------------ which pages to photograph
// A record is shown on the page of the thing it belongs to: a quote and everything
// hanging off it on /quote/<id>, a material order and its lines on the Edit PO page.
// Records without their own page fall back to the list page of their kind.
const LIST_PAGE = {
  Lead: '/leads', LeadActivity: '/leads', Customer: '/customers', EmailLog: '/email-logs', ScheduledEmail: '/email-logs',
  Subcontractor: '/subcontractors', SubcontractorPayout: '/subcontractor-payments', Vendor: '/vendors', SupportTicket: '/support-tickets',
  Escalation: '/escalations', MaterialRequest: '/material-orders', ScheduleTask: '/scheduling', Warranty: '/warranties',
};
const IGNORE = new Set(['User', 'StoreAssignment', 'StoreCatalog', 'LeadTypeIntakeControl', 'AppSettings', 'NotificationRule', 'SecuritySettings', 'MaterialPriceCache']);
const NAME = { Quote: 'Quote', MaterialOrder: 'Material order (Edit PO)', Lead: 'Leads list' };

async function pageOf(pool, entity, id, data) {
  if (IGNORE.has(entity)) return null;
  if (entity === 'Quote') return { path: `/quote/${id}`, title: `Quote ${data.quote_number || ''}`.trim(), rank: 1 };
  if (entity === 'MaterialOrder') return { path: `/material-order-edit/${id}`, title: 'Material order (Edit PO page)', rank: 1 };
  if (data.material_order_id) return { path: `/material-order-edit/${data.material_order_id}`, title: 'Material order (Edit PO page)', rank: 1 };
  let quoteId = data.quote_id;
  if (!quoteId && data.list_id) { const { rows } = await pool.query("SELECT data->>'quote_id' q FROM public.records WHERE id = $1", [data.list_id]); quoteId = rows[0]?.q; }
  if (quoteId) { const { rows } = await pool.query("SELECT data->>'quote_number' n FROM public.records WHERE entity = 'Quote' AND id = $1", [quoteId]); return { path: `/quote/${quoteId}`, title: `Quote ${rows[0]?.n || ''}`.trim(), rank: 1 }; }
  if (LIST_PAGE[entity]) return { path: LIST_PAGE[entity], title: NAME[entity] || entity.replace(/([a-z])([A-Z])/g, '$1 $2') + ' list', rank: 2 };
  return null;
}

/**
 * A picture-taker for one reproduce run.
 *  snap('before'): the stage's list page plus the page of every record that already exists
 *                  (taken right before the test's first call into the app).
 *  snap('after'):  the same pages again plus the pages of records the steps created or changed.
 *  snap(label, path): one extra picture part-way through.
 * result() pairs the pictures by page and keeps the pairs where something changed.
 */
export function snapper(key, appPath, pool) {
  const dirKey = String(key).replace(/[^\w-]/g, '_');
  const pages = new Map(); // path -> { path, title, rank, before, after, steps: [] }
  let enabled = true, skipped = null, since = null;
  const slug = (p) => p.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'home';
  const add = (pg) => { if (pg && !pages.has(pg.path)) pages.set(pg.path, { ...pg, steps: [] }); return pages.get(pg?.path); };
  async function recordPages(where, params) {
    const { rows } = await pool.query(`SELECT entity, id, data FROM public.records WHERE ${where} ORDER BY seq DESC LIMIT 40`, params);
    const out = [];
    for (const r of rows) { const pg = await pageOf(pool, r.entity, r.id, r.data || {}); if (pg && !out.some((x) => x.path === pg.path)) out.push(pg); }
    return out.sort((a, b) => a.rank - b.rank).slice(0, 3);
  }
  return {
    async start() {
      if (!(await appRunning())) { enabled = false; skipped = 'The Tri Coast app (127.0.0.1:5173) is not running, so no pictures were taken. Start it and run the issue again.'; return; }
      fs.rmSync(path.join(SNAP_DIR, dirKey), { recursive: true, force: true }); // never show a stale picture
    },
    snap: async (label, pagePath) => {
      if (!enabled) return;
      try {
        if (label === 'before') {
          const { rows: [n] } = await pool.query('SELECT now() AS t, coalesce(max(seq), 0)::bigint AS s FROM public.records');
          since = { t: n.t, s: n.s };
          pages.clear();
          add({ path: appPath, title: 'Stage page', rank: 3 });
          for (const pg of await recordPages(`entity <> ALL($1)`, [[...IGNORE]])) add(pg);
          await signedIn();
          await Promise.all([...pages.values()].map(async (pg) => { pg.before = await capture(key, 'before', pg.path, `before-${slug(pg.path)}`); }));
        } else if (label === 'after') {
          if (since) for (const pg of await recordPages(`entity <> ALL($1) AND (seq > $2 OR updated_date >= $3)`, [[...IGNORE], since.s, since.t])) add(pg);
          else add({ path: appPath, title: 'Stage page', rank: 3 });
          await signedIn();
          await Promise.all([...pages.values()].slice(0, 5).map(async (pg) => { pg.after = await capture(key, 'after', pg.path, `after-${slug(pg.path)}`); }));
        } else {
          const pg = add({ path: pagePath || appPath, title: pagePath || 'Stage page', rank: 2 });
          pg.steps.push(await capture(key, label, pg.path, `${label}-${slug(pg.path)}`));
        }
      } catch (err) { skipped = 'Pictures could not be taken: ' + String(err?.message || err).slice(0, 200); }
    },
    result() {
      // Compare the page TEXT (clock times and "x minutes ago" removed), not the pixels:
      // a blinking cursor or a clock would otherwise count as a change.
      const lines = (s) => String(s?.text || '').replace(/\b\d{1,2}:\d{2}(:\d{2})?\s*([AaPp]\.?[Mm]\.?)?/g, '')
        .replace(/\b(just now|\d+\s+(seconds?|minutes?|mins?|hours?)\s+ago|less than a minute ago|a minute ago|about \d+ hours? ago)\b/gi, '')
        .split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 1);
      const diff = (a, b) => {
        const left = new Map(); for (const l of a) left.set(l, (left.get(l) || 0) + 1);
        const added = []; for (const l of b) { if (left.get(l)) left.set(l, left.get(l) - 1); else added.push(l); }
        const removed = []; for (const [l, n] of left) for (let i = 0; i < n; i++) removed.push(l);
        return { added, removed };
      };
      const pairs = [...pages.values()].filter((p) => p.after || p.steps.length).map((p) => {
        const d = p.before && p.after && !p.before.error && !p.after.error ? diff(lines(p.before), lines(p.after)) : null;
        const state = !p.before ? 'new' : d && !d.added.length && !d.removed.length && !p.steps.length ? 'same' : 'changed';
        return {
          path: p.path, title: p.title, rank: p.rank, state,
          added: d ? d.added.slice(0, 8) : [], removed: d ? d.removed.slice(0, 8) : [], more: d ? Math.max(0, d.added.length + d.removed.length - 16) : 0,
          shots: [p.before && { ...p.before, label: 'before' }, ...p.steps, p.after && { ...p.after, label: 'after' }].filter(Boolean).map(({ text, ...s }) => s),
        };
      });
      const changed = pairs.filter((p) => p.state !== 'same').sort((a, b) => (a.state === 'changed' ? 0 : 1) - (b.state === 'changed' ? 0 : 1) || a.rank - b.rank);
      return { page: appPath, skipped, pairs: changed.slice(0, 3), unchanged: !skipped && !changed.length, looked: pairs.map((p) => p.path) };
    },
  };
}

export async function closeSnapshots() { await browser?.close().catch(() => {}); browser = null; context = null; loggedIn = false; }
