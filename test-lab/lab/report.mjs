// Writes the issue-hunt results as a standalone HTML report for the dev team.

import fs from 'node:fs';
import path from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CLASS = {
  'Reproduced': 'r-yes', 'Not reproduced': 'r-no', 'Behaviour to confirm': 'r-confirm',
  'Observation': 'r-info', 'Needs a live check': 'r-live', 'Test error': 'r-err',
};

export function writeReport(results, { dir, withSonnet, startedAt, finishedAt }) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const base = `lead-email-issue-hunt-${stamp}`;
  const tally = {};
  for (const r of results) tally[r.result] = (tally[r.result] || 0) + 1;

  const rows = results.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.area || '')}</td><td>${esc(r.title)}</td><td><span class="tag ${CLASS[r.result] || ''}">${esc(r.result)}</span></td></tr>`).join('');
  const cards = results.map((r) => `
<section class="card" id="${esc(r.id)}">
  <h3>${esc(r.id)} · ${esc(r.title)} <span class="tag ${CLASS[r.result] || ''}">${esc(r.result)}</span></h3>
  ${r.steps?.length ? `<p class="lbl">What we did</p><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
  ${r.expected ? `<p class="lbl">What should happen</p><p>${esc(r.expected)}</p>` : ''}
  <p class="lbl">What happened</p><p>${esc(r.observed)}</p>
  ${r.note ? `<p class="lbl">Also noticed</p><p>${esc(r.note)}</p>` : ''}
  ${r.where ? `<p class="lbl">Where in the code</p><p><code>${esc(r.where)}</code></p>` : ''}
  ${r.related ? `<p class="lbl">Related</p><p>${esc(r.related)}</p>` : ''}
  ${(r.emails || []).length ? `<details><summary>The email${r.emails.length > 1 ? 's' : ''} and what the AI saw (${r.emails.length})</summary>${r.emails.map((e) => `
    <p class="lbl">${esc(e.subject)}${e.ai_reads > 1 ? ` · read by AI ${e.ai_reads} times` : ''}</p>
    <p class="lbl">What's different from a normal lead email</p>${e.diff?.normal ? '<p>Nothing: it looks exactly like a normal Home Depot lead.</p>' : `<ol>${(e.diff?.items || []).map((x) => `<li><b>${esc(x.what)}</b> ${esc(x.why)}</li>`).join('')}</ol>`}
    <p class="lbl">Exactly what the app sent to the AI${e.ai?.input_cut ? ' (cut at 3,000 characters)' : ''}</p><pre>${esc(e.ai?.input_body ?? '(not sent to the AI)')}</pre>
    ${e.ai ? `<p class="lbl">AI answer: ${e.ai.simulated ? `simulated (${esc(e.ai.behaviour || 'perfect')})` : esc(e.ai.model || 'Claude Sonnet')}</p><pre>${esc(JSON.stringify(e.ai.answer ?? e.ai.error, null, 2))}</pre>` : ''}`).join('')}</details>` : ''}
  <details><summary>Evidence (test data only)</summary><pre>${esc(JSON.stringify(r.evidence ?? {}, null, 2))}</pre></details>
</section>`).join('');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lead Email Issue Hunt</title>
<style>
  body { margin:0; padding:24px 20px 48px; background:#fafaf8; color:#1d1d1b; font:14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:960px; margin:0 auto; }
  h1 { font-size:22px; margin:0 0 4px; } h2 { font-size:17px; margin:28px 0 10px; } h3 { font-size:15px; margin:0 0 8px; }
  .muted { color:#6b6a66; }
  table { border-collapse:collapse; width:100%; font-size:13px; background:#fff; }
  td, th { text-align:left; padding:6px 8px; border-bottom:1px solid #e2e0da; vertical-align:top; }
  th { background:#f1efe9; }
  .wrap { overflow-x:auto; }
  .card { background:#fff; border:1px solid #e2e0da; border-radius:8px; padding:14px 16px; margin:12px 0; }
  .lbl { font-size:11px; text-transform:uppercase; letter-spacing:.04em; color:#6b6a66; margin:10px 0 2px; }
  .card p { margin:0 0 4px; } ol { margin:0 0 4px 18px; padding:0; }
  .tag { display:inline-block; font-size:11px; font-weight:600; padding:2px 7px; border-radius:10px; white-space:nowrap; vertical-align:middle; }
  .r-yes { background:#fdecea; color:#b3261e; } .r-no { background:#e6f4ea; color:#1f7a3f; } .r-confirm { background:#fff3e0; color:#a15c00; }
  .r-info { background:#e8f0fe; color:#1a56b0; } .r-live { background:#f3e8fd; color:#6a2fb0; } .r-err { background:#eee; color:#555; }
  pre { background:#f3f2ee; padding:8px; border-radius:5px; overflow:auto; font-size:12px; white-space:pre-wrap; word-break:break-word; }
  code { font-size:12px; background:#f3f2ee; padding:1px 4px; border-radius:3px; word-break:break-word; }
  ul.key li { margin:2px 0; }
</style></head><body><main>
<h1>Lead Email Issue Hunt</h1>
<p class="muted">Tri Coast OS · Home Depot lead email step (parseOutlookLeadEmail, the 5-minute inbox poll, and the two automations that fire on a new lead) · run ${esc(startedAt.toLocaleString())} (${Math.round((finishedAt - startedAt) / 1000)} s)</p>

<h2>How this was tested</h2>
<ul class="key">
  <li>The app's real backend code, unchanged, run on a local copy of the platform against a local test database. Nothing touched the live system.</li>
  <li>All data is invented. Emails, AI phone calls and Outlook calls were blocked and logged, not sent.</li>
  <li>The AI that reads emails was scripted (known answers, including deliberate AI mistakes)${withSonnet ? '; H21–H22 used Claude Sonnet with the app\'s exact AI instructions' : ''}. The live app uses Base44's "Automatic" model, which is unknown.</li>
  <li>The local platform was made to act like live in two proven ways: automations run as the service account, and records they create are stamped as created by it.</li>
  <li>Not covered: Purchase Order emails with PDF attachments, the real Home Depot email layout (labels and order are guessed), Base44's own trigger behaviour.</li>
</ul>

<h2>Results</h2>
<p>${Object.entries(tally).map(([k, v]) => `<span class="tag ${CLASS[k] || ''}">${esc(k)}: ${v}</span>`).join(' ')}</p>
<ul class="key muted">
  <li><b>Reproduced</b>: the problem happened in the test.</li>
  <li><b>Not reproduced</b>: the app handled it correctly.</li>
  <li><b>Behaviour to confirm</b>: works as coded; the business rule needs the owner's decision.</li>
  <li><b>Observation</b>: worth knowing; not clearly a bug.</li>
  <li><b>Needs a live check</b>: depends on how Base44 behaves.</li>
</ul>
<div class="wrap"><table><thead><tr><th>ID</th><th>Area</th><th>Scenario</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div>

<h2>Details</h2>
${cards}
</main></body></html>`;

  const htmlPath = path.join(dir, `${base}.html`);
  fs.writeFileSync(htmlPath, html);
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify({ startedAt, finishedAt, withSonnet, results }, null, 2));
  return { htmlPath, file: `${base}.html` };
}
