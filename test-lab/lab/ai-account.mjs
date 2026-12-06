// Which Claude account the Test Lab's AI features use, chosen in the page (🤖 AI account).
//
// Two ways, both through Claude Code (claude.exe), so every AI feature behaves the same:
//   - subscription: the person signs in to Claude Code with their own Claude account
//     (the sign-in is stored in their Windows profile, never in this folder);
//   - api_key: an Anthropic API key saved in ai-key.local.json in the Test Lab folder,
//     passed to Claude Code as ANTHROPIC_API_KEY. Billed per use.
// A saved key wins. The key is never sent back to the page, only a masked form.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LAB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KEY_FILE = path.join(LAB_DIR, 'ai-key.local.json');
const EXE_NAME = process.platform === 'win32' ? 'claude.exe' : 'claude';
export const INSTALL_COMMAND = 'irm https://claude.ai/install.ps1 | iex';

// ------------------------------------------------------------------ Claude Code program
/** Finds claude.exe: CLAUDE_EXE, the standalone install, the PATH, then the VS Code extension. */
export function locateClaude() {
  if (process.env.CLAUDE_EXE && fs.existsSync(process.env.CLAUDE_EXE)) return { exe: process.env.CLAUDE_EXE, source: 'CLAUDE_EXE setting' };
  const standalone = path.join(os.homedir(), '.local', 'bin', EXE_NAME);
  if (fs.existsSync(standalone)) return { exe: standalone, source: 'Claude Code program' };
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', [EXE_NAME], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s));
    if (found) return { exe: found, source: 'Claude Code program' };
  } catch { /* not on PATH */ }
  for (const base of ['.vscode', '.vscode-insiders', '.cursor']) {
    const extDir = path.join(os.homedir(), base, 'extensions');
    let dirs = [];
    try { dirs = fs.readdirSync(extDir).filter((d) => /^anthropic\.claude-code-[\d.]+/.test(d)); } catch { continue; }
    const ver = (d) => (d.match(/claude-code-([\d.]+)/)?.[1] || '0').split('.').map(Number);
    dirs.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; });
    for (const d of dirs) {
      const exe = path.join(extDir, d, 'resources', 'native-binary', EXE_NAME);
      if (fs.existsSync(exe)) return { exe, source: 'VS Code extension' };
    }
  }
  return null;
}

// ------------------------------------------------------------------ API key
export function getApiKey() {
  try { const k = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')).apiKey; return typeof k === 'string' && k ? k : null; } catch { return null; }
}
const mask = (k) => (k ? `${k.slice(0, 7)}…${k.slice(-4)}` : null);
export function saveApiKey(raw) {
  const k = String(raw || '').trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) throw Object.assign(new Error('That does not look like an Anthropic API key. It starts with "sk-ant-".'), { status: 400 });
  fs.writeFileSync(KEY_FILE, JSON.stringify({ apiKey: k, savedAt: new Date().toISOString(), note: 'Anthropic API key for the Test Lab AI buttons. Private: do not share or zip this file.' }, null, 1));
  return mask(k);
}
export function removeApiKey() {
  try { fs.unlinkSync(KEY_FILE); } catch { /* already gone */ }
  // The separate Claude Code profile used with a key (holds its approval) goes too.
  try { fs.rmSync(path.join(LAB_DIR, '.ai-run', 'api-key-profile'), { recursive: true, force: true }); } catch { /* not there */ }
}

/** Environment for a Claude Code run: the saved key, or no key so the signed-in subscription is used. */
export function claudeEnv() {
  const key = getApiKey();
  if (!key) return { ...process.env, ANTHROPIC_API_KEY: '' };
  // With a key, Claude Code gets its own empty profile folder. Otherwise it quietly keeps using
  // the Windows user's subscription sign-in and ignores the key (seen in testing).
  const profile = path.join(LAB_DIR, '.ai-run', 'api-key-profile');
  fs.mkdirSync(profile, { recursive: true });
  // Claude Code only uses an API key it has been told to accept (it keys this on the last 20 characters).
  const cfgFile = path.join(profile, '.claude.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch { /* new profile */ }
  const tail = key.slice(-20);
  if (!cfg.customApiKeyResponses?.approved?.includes(tail) || !cfg.hasCompletedOnboarding) {
    cfg.hasCompletedOnboarding = true;
    cfg.customApiKeyResponses = { approved: [tail], rejected: [] };
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1));
  }
  return { ...process.env, ANTHROPIC_API_KEY: key, CLAUDE_CONFIG_DIR: profile };
}

// ------------------------------------------------------------------ subscription sign-in
/** Whether Claude Code has a stored sign-in for this Windows user (no secrets read or returned). */
function subscriptionInfo() {
  const home = os.homedir();
  const credFile = path.join(home, '.claude', '.credentials.json');
  let signedIn = fs.existsSync(credFile);
  let account = null;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).oauthAccount;
    if (o) {
      signedIn = true;
      // Only the email's domain is shown (the page masks real addresses).
      const em = String(o.emailAddress || '');
      const at = em.indexOf('@');
      account = { email: at > 0 ? `•••${em.slice(at)}` : null, plan: /subscription/i.test(String(o.billingType || '')) ? 'Claude subscription' : null };
    }
  } catch { /* no profile file */ }
  return { signedIn, account };
}

export function accountStatus() {
  const loc = locateClaude();
  const key = getApiKey();
  const sub = subscriptionInfo();
  const mode = !loc ? 'none' : key ? 'api_key' : sub.signedIn ? 'subscription' : 'none';
  return {
    claude: loc ? { found: true, source: loc.source } : { found: false },
    mode,
    apiKey: key ? { saved: true, masked: mask(key) } : { saved: false },
    subscription: sub,
    installCommand: INSTALL_COMMAND,
    keyFile: path.basename(KEY_FILE),
  };
}

// ------------------------------------------------------------------ windows the person uses
/** Opens a visible terminal window (Windows) running the given command line. */
function openWindow(title, commandLine) {
  if (process.platform !== 'win32') throw Object.assign(new Error('Opening a sign-in window is only set up for Windows.'), { status: 400 });
  const child = spawn('cmd.exe', ['/c', 'start', `"${title}"`, 'cmd.exe', '/k', commandLine], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
  child.unref();
}
export function openSignIn() {
  const loc = locateClaude();
  if (!loc) throw Object.assign(new Error('Claude Code is not installed yet. Install it first.'), { status: 400 });
  // Interactive Claude Code: it asks to sign in if needed; /login switches account. The window
  // runs without an API key so the sign-in is for the subscription.
  openWindow('Claude sign-in', `set ANTHROPIC_API_KEY=&& echo. && echo  Sign in to YOUR Claude account here. If it is already signed in, type /login to switch account. && echo  Close this window when done, then press "Check again" in the Test Lab. && echo. && "${loc.exe}"`);
}
export function openInstall() {
  openWindow('Install Claude Code', `echo. && echo  Installing Claude Code from claude.ai (official installer)... && echo. && powershell -NoProfile -ExecutionPolicy Bypass -Command "${INSTALL_COMMAND}" && echo. && echo  Done. Close this window and press "Check again" in the Test Lab.`);
}
