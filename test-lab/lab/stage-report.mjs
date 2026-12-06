// Writes one stage's results as a standalone HTML report for the dev team.

import fs from 'node:fs';
import path from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LABEL = {
  'Reproduced': ['Problem confirmed', 'r-yes'], 'Not reproduced': ['Works correctly', 'r-no'], 'Behaviour to confirm': ['Owner decision', 'r-confirm'],
  'Observation': ['Worth knowing', 'r-info'], 'Needs a live check': ['Check on live', 'r-live'], 'Test error': ['Test error', 'r-err'],
};
const tag = (r) => { const [l, c] = LABEL[r] || [r, '']; return `<span class="tag ${c}">${esc(l)}</span>`; };

function table(t) {
  if (!t?.rows?.length) return '';
  const hl = new Set(t.highlight || []);
  return `<p class="lbl">${esc(t.title || 'Records')}</p><div class="wrap"><table><tr>${t.columns.map(([, n]) => `<th>${esc(n)}</th>`).join('')}</tr>${t.rows.map((r) => `<tr>${t.columns.map(([k]) => `<td class="${hl.has(k) ? 'hl' : ''}">${esc(typeof r[k] === 'object' && r[k] !== null ? JSON.stringify(r[k]) : r[k] ?? '—')}</td>`).join('')}</tr>`).join('')}</table></div>`;
}

export function writeStageReport(stage, results, { dir, startedAt, finishedAt }) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const base = `${stage.key}-tests-${stamp}`;
  const tally = {};
  for (const r of results) tally[r.result] = (tally[r.result] || 0) + 1;
  const cards = results.map((r) => `
<section class="card" id="${esc(r.id)}">
  <h3>${esc(r.id)} · ${esc(r.title)} ${tag(r.result)}</h3>
  ${r.steps?.length ? `<p class="lbl">What we did</p><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
  ${r.expected ? `<p class="lbl">What should happen</p><p>${esc(r.expected)}</p>` : ''}
  <p class="lbl">What happened</p><p>${esc(r.observed)}</p>
  ${r.code?.says ? `<p class="lbl">What the code does</p><p>${esc(r.code.says)}</p>` : ''}
  ${(r.code?.excerpts || []).map((x) => `<p class="lbl">${esc(x.file)}:${x.from}-${x.to}${x.says ? ` · ${esc(x.says)}` : ''}</p><pre>${esc(x.text)}</pre>`).join('')}
  ${table(r.table)}
  ${r.sent?.length ? `<p class="lbl">Emails the app tried to send (blocked)</p><ul>${r.sent.map((e) => `<li>${esc(e.subject)} → ${esc(Array.isArray(e.to) ? e.to.join(', ') : e.to)}</li>`).join('')}</ul>` : ''}
  ${r.note ? `<p class="lbl">Also noticed</p><p>${esc(r.note)}</p>` : ''}
  ${r.where ? `<p class="lbl">Where in the code</p><p><code>${esc(r.where)}</code></p>` : ''}
  ${r.related ? `<p class="lbl">Related</p><p>${esc(r.related)}</p>` : ''}
  <details><summary>Evidence (test data only)</summary><pre>${esc(JSON.stringify(r.evidence ?? {}, null, 2))}</pre></details>
</section>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(stage.name)} tests</title>
<style>
  body { margin:0; padding:24px 20px 48px; background:#fafaf8; color:#1d1d1b; font:14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:960px; margin:0 auto; } h1 { font-size:22px; margin:0 0 4px; } h2 { font-size:17px; margin:28px 0 10px; } h3 { font-size:15px; margin:0 0 8px; }
  .muted { color:#6b6a66; } table { border-collapse:collapse; width:100%; font-size:13px; background:#fff; }
  td, th { text-align:left; padding:6px 8px; border-bottom:1px solid #e2e0da; vertical-align:top; } th { background:#f1efe9; } td.hl { background:#fff3c4; font-weight:600; }
  .wrap { overflow-x:auto; } .card { background:#fff; border:1px solid #e2e0da; border-radius:8px; padding:14px 16px; margin:12px 0; }
  .lbl { font-size:11px; text-transform:uppercase; letter-spacing:.04em; color:#6b6a66; margin:10px 0 2px; } .card p { margin:0 0 4px; } ol, ul { margin:0 0 4px 18px; padding:0; }
  .tag { display:inline-block; font-size:11px; font-weight:600; padding:2px 7px; border-radius:10px; white-space:nowrap; vertical-align:middle; }
  .r-yes { background:#fdecea; color:#b3261e; } .r-no { background:#e6f4ea; color:#1f7a3f; } .r-confirm { background:#fff3e0; color:#a15c00; }
  .r-info { background:#e8f0fe; color:#1a56b0; } .r-live { background:#f3e8fd; color:#6a2fb0; } .r-err { background:#eee; color:#555; }
  pre { background:#f3f2ee; padding:8px; border-radius:5px; overflow:auto; font-size:12px; white-space:pre-wrap; word-break:break-word; }
  code { font-size:12px; background:#f3f2ee; padding:1px 4px; border-radius:3px; word-break:break-word; }
</style></head><body><main>
<h1>${esc(stage.name)}: test results</h1>
<p class="muted">Tri Coast OS · ${esc(stage.blurb)} · run ${esc(startedAt.toLocaleString())} (${Math.round((finishedAt - startedAt) / 1000)} s)</p>
<h2>How this was tested</h2>
<ul>
  <li>The app's real backend code, unchanged, on a local copy of the platform against a local test database. Nothing touched the live system.</li>
  <li>All data is invented. Every outside call (emails, SharePoint, Stripe, Outlook, phone calls) was blocked and logged, not sent.</li>
  <li>Base44 automations do not run by themselves locally, so each test fires the automation the way its configuration describes and says so in its steps.</li>
</ul>
<h2>Results</h2>
<p>${Object.entries(tally).map(([k, v]) => `${tag(k)} ${v}`).join(' &nbsp; ')}</p>
<div class="wrap"><table><tr><th>ID</th><th>Area</th><th>Test</th><th>Result</th></tr>${results.map((r) => `<tr><td><a href="#${esc(r.id)}">${esc(r.id)}</a></td><td>${esc(r.area || '')}</td><td>${esc(r.title)}</td><td>${tag(r.result)}</td></tr>`).join('')}</table></div>
<h2>Details</h2>
${cards}
</main></body></html>`;
  fs.writeFileSync(path.join(dir, `${base}.html`), html);
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify({ stage: stage.key, startedAt, finishedAt, results }, null, 2));
  return { file: `${base}.html` };
}
