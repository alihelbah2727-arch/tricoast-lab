// One-off, read-only: which lead sources the leads without a lead number come from (since Sep 1).
// Reads only id, lead_number, source and created_date through the lab's gentle live session.
import { liveSession } from '../lab/live.mjs';
const s = liveSession();
const { items } = await s.all('Lead', { fields: ['id', 'lead_number', 'source', 'created_date'], query: { created_date: { $gte: '2026-09-01' } }, sort: '-created_date', max: 6000 });
const g = {};
for (const l of items) {
  const k = String(l.source || '(none)');
  g[k] ||= { total: 0, noNumber: 0, first: null, last: null };
  g[k].total += 1;
  if (!l.lead_number || !String(l.lead_number).trim()) { g[k].noNumber += 1; const d = String(l.created_date).slice(0, 10); if (!g[k].first || d < g[k].first) g[k].first = d; if (!g[k].last || d > g[k].last) g[k].last = d; }
}
console.log(`${items.length} leads since 2026-09-01 · ${s.stats.requests} requests`);
for (const [k, v] of Object.entries(g).sort((a, b) => b[1].total - a[1].total)) console.log(k.padEnd(28), 'total', String(v.total).padStart(5), ' no number', String(v.noNumber).padStart(5), v.noNumber ? ` (${v.first} → ${v.last})` : '');
