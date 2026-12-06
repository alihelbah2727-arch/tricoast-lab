// Story strips: plain-words "what happened" steps for each test result.
// flows/<stageKey>.mjs default-exports { [caseId]: (r, c) => ({ headline, impact_big, steps }) }.
// Files are re-imported when they change. A broken story never breaks a test.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const cache = new Map(); // stageKey -> { mtime, mod }

async function load(stageKey) {
  const file = path.join(DIR, `${stageKey}.mjs`);
  if (!/^[a-z0-9_-]+$/i.test(stageKey) || !fs.existsSync(file)) return null;
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(stageKey);
  if (hit && hit.mtime === mtime) return hit.mod;
  const mod = (await import(`./${stageKey}.mjs?v=${mtime}`)).default || {};
  cache.set(stageKey, { mtime, mod });
  return mod;
}

const STATES = new Set(['ok', 'bad', 'warn', 'info']);
const clip = (v, n) => (v == null ? '' : String(v).slice(0, n));

/** Build result.flow for one finished result. Never throws. */
export async function attachFlow(stageKey, result, caseEntry = {}) {
  try {
    if (!result || result.result === 'Test error') return result;
    const mod = await load(stageKey);
    const fn = mod?.[result.id || caseEntry.id];
    if (typeof fn !== 'function') return result;
    const f = fn(result, caseEntry || {});
    if (!f || !Array.isArray(f.steps) || !f.steps.length) return result;
    result.flow = {
      headline: clip(f.headline, 300),
      impact_big: clip(f.impact_big, 160),
      steps: f.steps.filter(Boolean).map((s) => ({
        icon: clip(s.icon || '•', 8), who: clip(s.who, 30), title: clip(s.title, 160),
        detail: clip(s.detail, 260), state: STATES.has(s.state) ? s.state : 'info',
        ...(s.should ? { should: clip(s.should, 220) } : {}),
      })),
    };
  } catch (err) {
    result.flow_error = String(err?.message || err).slice(0, 300);
  }
  return result;
}

/** Which case ids have a story, per stage file: { leads: ['H01', ...], quotes: [...] }. */
export async function storyIds() {
  const out = {};
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.mjs') && !x.startsWith('_') && x !== 'index.mjs')) {
    const key = f.slice(0, -4);
    try { out[key] = Object.keys((await load(key)) || {}); } catch { out[key] = []; }
  }
  return out;
}
