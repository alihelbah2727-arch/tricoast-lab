// Read-only copy of the app's source code for the AI assistant (Ask AI / Fix with AI).
//
// Only tracked source files are copied (git ls-files: src, base44, server,
// package.json). Never copied: .env files, CLAUDE.local.md, uploads, test results,
// node_modules. The repo itself is only read, never changed.
// The copy is refreshed when the repo's commit changes.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../repo');
export const CODE_DIR = path.resolve(HERE, '..', '.ai-code');
const PATHS = ['src', 'base44', 'server', 'package.json'];
const STAMP = path.join(CODE_DIR, '.commit');

export function ensureCodeSnapshot() {
  const head = execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  try { if (fs.readFileSync(STAMP, 'utf8').trim() === head) return CODE_DIR; } catch {}
  fs.rmSync(CODE_DIR, { recursive: true, force: true });
  fs.mkdirSync(CODE_DIR, { recursive: true });
  // Tracked files only (git ls-files), copied as they are in the repo folder.
  const files = execFileSync('git', ['-C', REPO, 'ls-files', '-z', '--', ...PATHS], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  for (const f of files) {
    const src = path.join(REPO, f);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(CODE_DIR, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  // Belt and braces: drop anything that looks like secrets, even if it was committed.
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/^\.env|\.pem$|\.key$|^CLAUDE\.local\.md$/i.test(e.name)) fs.rmSync(p, { force: true });
  } };
  walk(CODE_DIR);
  fs.writeFileSync(STAMP, head);
  return CODE_DIR;
}
