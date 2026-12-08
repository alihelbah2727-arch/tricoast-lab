// "Is this happening on the live system?" for one Test Lab test.
//
// A test reproduces a problem on fake data. Some of those problems leave a trace in the
// live data that a read-only Live monitor check already reads. This file says, per test,
// which check that is and which of its records are this test's problem (`pick`), in words
// that say exactly what is counted (`what`) and what the count cannot tell (`note`).
//
// Only links that were checked against the test and the check are listed. A test that is
// not listed has no live check: the page says so instead of showing a loosely related number.
// Nothing here contacts the live system: answers are read from saved check runs
// (results/live). Running a check again goes through the Live monitor's own read-only rules.

import fs from 'node:fs';
import path from 'node:path';
import { LIVE_DIR } from './live-monitor.mjs';

const amount = (s) => { const n = Number(String(s ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };
const why = (re) => (r) => re.test(r.why || '');

const OFF_PRICE = {
  check: 'schedule_totals',
  pick: (r) => r.result === 'fail' && /payments (exceed|fall short)/.test(r.why || '') || /changed after the sale/.test(r.why || ''),
  what: 'sold jobs whose three payments do not add up to the job\'s price today (by more than $1)',
  note: 'The live data shows the mismatch, not its cause: a price changed after the sale (this test) is one cause, payments edited by hand are another.',
};

export const LIVE_LINKS = {
  'leads:L01': [{ check: 'lead_numbers', pick: why(/no lead number/), what: 'leads saved with no lead number', note: 'Counted for every source: the live data read here does not say which leads came from the Home Depot API.' }],
  'leads:H07': [{ check: 'lead_numbers', pick: why(/number shared by/), what: 'leads that share their lead number with another lead', note: 'The check finds shared numbers, whatever caused them (two emails at the same moment is one way).' }],
  'leads:H31': [{ check: 'lead_type_switches', pick: (r) => r.result !== 'pass', what: 'lead-type switches saved more than once', note: 'Copies that agree are harmless today; copies that disagree mean the latest change is ignored (the row says which).' }],
  'leads:V25': [{ check: 'ai_calls', pick: (r) => r.result === 'fail', what: 'AI calls and call-queue entries whose result never came back', note: 'A result can go missing for other reasons too; the dead call-back address is the cause found in the code.' }],
  'contract:C01': [{ check: 'locks', pick: why(/sold, but has no contract value lock/), what: 'sold main jobs with no contract value lock (sold since locks started)', note: '' }],
  'contract:C03': [{ check: 'locks', pick: why(/^extra lock/), what: 'extra contract value locks (a second, third or fourth lock on one sold job)', note: '' }],
  'payments:P01': [{ check: 'schedules', pick: (r) => r.result === 'fail' && /no payment schedule/.test(r.why || ''), what: 'sold quotes with no payment schedule', note: 'Credits and $0 quotes are not counted: the app makes no schedule for them on purpose.' }],
  'payments:P02': [{ check: 'schedule_totals', pick: (r) => { const d = amount(r.diff); return d !== null && Math.abs(d) >= 0.005 && Math.abs(d) <= 0.05; }, what: 'sold jobs whose three payments are a few cents (1 to 5) off the price', note: 'The Live monitor counts differences up to $1 as rounding, so these do not show as problems there.' }],
  'payments:P03': [OFF_PRICE],
  'journey:J02': [OFF_PRICE],
  'materials:M05': [{ check: 'zero_orders', pick: why(/saved total is \$0 but/), what: 'material orders with priced items but a saved total of $0', note: '' }],
  'quotes:Q38': [{ check: 'addons_cancelled', pick: (r) => r.result === 'fail', what: 'add-ons and credits still sold while their main job is cancelled', note: 'Whether an add-on may stay sold is an owner decision; each needs a look.' }],
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const rowDate = (r) => [r.when, r.created, r.date, r.started].find((d) => DATE.test(String(d || ''))) || '';

/** Saved check runs, newest first: full runs and single-check runs. */
function runFiles() {
  try { return fs.readdirSync(LIVE_DIR).filter((f) => /-(checks|checkpart)\.json$/.test(f)).sort().reverse(); } catch { return []; }
}

/**
 * The answer for one test: per linked check, how many live records show this test's problem,
 * from the newest saved run of that check. { covered: false } when no check is linked.
 */
export function liveAnswer(key) {
  const links = LIVE_LINKS[key];
  if (!links) return { key, covered: false, links: [] };
  const cache = new Map();
  const load = (f) => { if (!cache.has(f)) { try { cache.set(f, JSON.parse(fs.readFileSync(path.join(LIVE_DIR, f), 'utf8'))); } catch { cache.set(f, null); } } return cache.get(f); };
  const out = [];
  for (const l of links) {
    let found = null, lastError = null, title = '', requests = null;
    for (const f of runFiles().slice(0, 12)) {
      const run = load(f);
      const c = run?.checks?.find((x) => x.id === l.check);
      if (!c) continue;
      title = title || c.title;
      if (c.status === 'error' || !Array.isArray(c.rows)) { lastError = lastError || c.error || 'the check could not run'; continue; }
      found = { run, c }; requests = c.requests ?? null;
      break;
    }
    if (!found) { out.push({ check: l.check, title, what: l.what, note: l.note, never: true, error: lastError }); continue; }
    const rows = found.c.rows.filter(l.pick);
    const dates = rows.map(rowDate).filter(Boolean).sort();
    const within = (days) => dates.filter((d) => Date.now() - Date.parse(d + 'T12:00:00Z') <= days * 86400000).length;
    out.push({
      check: l.check, title: found.c.title, what: l.what, note: l.note,
      count: rows.length, checked: found.c.checked ?? found.c.rows.length,
      last7: within(7), last30: within(30), newest: dates[dates.length - 1] || '', oldest: dates[0] || '', dated: dates.length,
      at: found.run.at, since: found.run.since || '', requests,
      // the records themselves (newest first), with the check's own columns: what the Live monitor shows, filtered
      cols: found.c.cols || [],
      rows: rows.slice().sort((a, b) => rowDate(b).localeCompare(rowDate(a))).slice(0, 3000),
    });
  }
  return { key, covered: true, links: out };
}
