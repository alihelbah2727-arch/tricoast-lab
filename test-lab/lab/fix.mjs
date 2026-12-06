// "Fix with AI": Claude Opus 5.5 (through Claude Code on the owner's subscription)
// proposes a fix for one test's problem. PROPOSAL ONLY: nothing in the app's code
// is changed. The owner's standing rule is that app code is never changed without
// their say-so; the proposal is for the developers.
//
// The proposed code change is checked with `git apply --check`, which only reads
// the repo: it says whether the change would apply cleanly to today's code,
// without applying it.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sonnetAnswer, OPUS_MODEL } from './ai.mjs';
import { context, mask } from './ask.mjs';
import { ensureCodeSnapshot } from './code-snapshot.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../repo');

const SYSTEM = [
  'You are a senior engineer proposing a fix for one problem found by the Tri Coast OS Test Lab.',
  'Tri Coast OS is a Base44 app (Deno backend functions in base44/functions/<name>/entry.ts, shared code in base44/shared, React front end in src).',
  'Your working folder is a read-only copy of the whole app source (same paths as the repo). Search and read it as needed (for example other callers of a function, the screen that sends the request, the entity definition) so the fix is complete and does not break other callers. Diffs must use these same repo-relative paths.',
  'The owner is not a developer: the summary, decision and risk fields must be plain English. The code change is for developers.',
  'Propose the SMALLEST safe change that makes the app do what the test expects, in the files shown. Do not refactor, rename or reformat unrelated code. Keep the existing style.',
  'Give the code change as a unified diff against the files exactly as shown (paths relative to the repo root, a/ and b/ prefixes, correct @@ line numbers and enough unchanged context lines that it applies with git apply).',
  'If the right behaviour is a business decision (e.g. who may do something, which rule applies), say so in owner_decision and propose the most sensible default.',
  'If the fix needs files you were not shown, say which in needs_files and give your best change for the shown files only.',
  'Never invent APIs; use only what the shown code uses. Never include secrets.',
].join(' ');

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Plain-English: what the fix does, 2-4 sentences.' },
    owner_decision: { type: 'string', description: 'Plain-English decision the owner must make first, or empty string if none.' },
    risk: { type: 'string', description: 'Plain-English: what could go wrong or what else this touches.' },
    expected_after_fix: { type: 'string', description: 'What the lab test should show after the fix (e.g. turns to Works correctly because ...).' },
    developer_notes: { type: 'string', description: 'Short technical notes for the developer (tests to add, follow-ups).' },
    needs_files: { type: 'array', items: { type: 'string' } },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          explanation: { type: 'string', description: 'Plain-English: what changes in this file.' },
          diff: { type: 'string', description: 'Unified diff for this one file.' },
        },
        required: ['file', 'explanation', 'diff'],
      },
    },
  },
  required: ['summary', 'owner_decision', 'risk', 'expected_after_fix', 'changes'],
};

// Read-only check: would this diff apply to the current repo? (git apply --check never writes.)
function applyCheck(diff) {
  return new Promise((resolve) => {
    const child = spawn('git', ['-C', REPO, 'apply', '--check', '--recount', '--whitespace=nowarn', '-'], { windowsHide: true });
    let err = '';
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', (e) => resolve({ ok: false, message: `git not available: ${e.message}` }));
    child.on('close', (code) => resolve(code === 0 ? { ok: true, message: 'Applies cleanly to the current code.' } : { ok: false, message: err.trim().split('\n').slice(0, 4).join(' ') || `git apply --check exited ${code}` }));
    child.stdin.end(diff.endsWith('\n') ? diff : `${diff}\n`);
  });
}

/**
 * @param {{stageName: string, test: object, result?: object}} o
 * @returns {Promise<{proposal: object, meta: object}>}
 */
export async function proposeFix({ stageName, test, result }) {
  if (!result) throw Object.assign(new Error('Run the test first: the fix is based on its result.'), { status: 400 });
  const prompt = `${context({ stageName, test, result }, { srcLines: 900, srcFiles: 3 })}\n\nTASK: Propose the fix for the problem this test shows. Answer with the JSON fields requested.`;
  const { answer, meta } = await sonnetAnswer({ prompt, system: SYSTEM, model: OPUS_MODEL, response_json_schema: SCHEMA, timeoutMs: 600000, codeDir: ensureCodeSnapshot(), maxTurns: 40 });
  const changes = [];
  for (const c of answer.changes || []) {
    const diff = String(c.diff || '');
    changes.push({ ...c, file: mask(c.file), explanation: mask(c.explanation), diff, check: diff.trim() ? await applyCheck(diff) : { ok: false, message: 'No diff given.' } });
  }
  const proposal = {
    summary: mask(answer.summary), owner_decision: mask(answer.owner_decision || ''), risk: mask(answer.risk || ''),
    expected_after_fix: mask(answer.expected_after_fix || ''), developer_notes: mask(answer.developer_notes || ''),
    needs_files: answer.needs_files || [], changes,
  };
  return { proposal, meta: { model: meta.model, ms: meta.ms } };
}
