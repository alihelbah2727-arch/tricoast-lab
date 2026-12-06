// Stand-ins for Base44's AI (Core.InvokeLLM) while the app reads a lead email.
//
// The app builds its own instructions and JSON shape and hands them to
// InvokeLLM; whichever mode is active receives exactly that, unchanged.
//
//   scripted  - no AI. Answers from the form fields the email was built from,
//               so the app's own logic can be tested with a known AI answer.
//               Behaviours simulate common AI mistakes.
//   sonnet    - Claude Sonnet through Claude Code (claude.exe, the program the
//               VS Code extension ships) on the user's Claude subscription.
//               No API key and no separate bill; counts against the plan's
//               usage limits. Claude Code runs with no tools, no MCP servers,
//               no settings and a one-line system prompt, so the app's own
//               instructions are close to all the model sees.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVINCES } from './emails.mjs';
import { locateClaude, claudeEnv, getApiKey } from './ai-account.mjs';
export const SONNET_MODEL = 'sonnet'; // Claude Code alias for the current Sonnet
// Model for the owner-facing chat and fix proposals (Ask AI, Fix with AI).
export const OPUS_MODEL = 'claude-opus-5-5';
const RUN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.ai-run');
const SYSTEM_PROMPT = 'You are a data extraction service. Follow the instructions in the message and answer only with the requested JSON.';
const TIMEOUT_MS = 120000;

export const SCRIPTED_BEHAVIOURS = {
  perfect: 'Reads everything correctly',
  not_a_lead: 'Wrongly says "not a lead"',
  no_service: 'Misses the service type',
  swap_numbers: 'Swaps booking ID and order number',
  ai_down: 'AI service is down (error)',
};

export function scriptedAnswer(f, behaviour = 'perfect') {
  const out = {
    is_lead: true,
    customer_name: f.customer_name || null,
    email: f.email || null,
    phone: f.phone || null,
    address: f.address ? `${f.address}, ${f.city}, ${f.province} ${f.postal_code}` : null,
    city: f.city || null,
    postal_code: f.postal_code || null,
    service_name: f.service_name || null,
    renovation_type: /tub[\s-]*to[\s-]*shower/i.test(f.service_name || '') ? 'Tub to Shower Conversion' : null,
    booking_id: f.booking_id || null,
    order_number: f.order_number || null,
    store_number: f.store_number || null,
    region: PROVINCES[String(f.province || '').toUpperCase()] || null,
    notes: f.comments || null,
    source: 'Home Depot',
  };
  if (behaviour === 'not_a_lead') return { is_lead: false };
  if (behaviour === 'no_service') { out.service_name = null; out.renovation_type = null; }
  if (behaviour === 'swap_numbers') {
    const b = out.booking_id; out.booking_id = out.order_number || b; out.order_number = out.order_number ? b : null;
  }
  return out;
}

// claude.exe: found by ai-account.mjs (CLAUDE_EXE, standalone install, PATH, VS Code extension).
export function findClaudeExe() {
  return locateClaude()?.exe || null;
}

export function sonnetAvailable() {
  return Boolean(findClaudeExe());
}

/**
 * Ask Claude Sonnet (via Claude Code on the subscription) with the app's own prompt and JSON shape.
 * @param {{prompt: string, response_json_schema?: object}} args  exactly what the app passed to InvokeLLM
 */
export async function sonnetAnswer(args) {
  const exe = findClaudeExe();
  if (!exe) throw new Error('Claude Code (claude.exe) was not found. Set CLAUDE_EXE to its path and restart the test lab.');
  fs.mkdirSync(RUN_DIR, { recursive: true });
  const cli = [
    '-p', '--model', args.model || SONNET_MODEL, '--output-format', 'json',
    // args.codeDir: let Claude search and read a read-only code copy (no edits, no commands,
    // no web). dontAsk refuses anything not allowed by default, including reads outside codeDir.
    '--tools', args.codeDir ? 'Read,Grep,Glob' : '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    ...(args.codeDir ? ['--permission-mode', 'dontAsk', '--max-turns', String(args.maxTurns || 30)] : []),
    '--system-prompt', args.system || SYSTEM_PROMPT,
  ];
  if (args.response_json_schema) cli.push('--json-schema', JSON.stringify(args.response_json_schema));

  const started = Date.now();
  const { code, stdout, stderr } = await new Promise((resolve, reject) => {
    const child = spawn(exe, cli, { cwd: args.codeDir || RUN_DIR, windowsHide: true, env: claudeEnv() });
    let out = '', err = '';
    const limit = args.timeoutMs || TIMEOUT_MS;
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Claude Code did not answer within ${limit / 1000}s.`)); }, limit);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (c) => { clearTimeout(timer); resolve({ code: c, stdout: out, stderr: err }); });
    child.stdin.end(args.prompt);
  });

  let r;
  try { r = JSON.parse(stdout); } catch {
    throw Object.assign(new Error(`Claude Code returned something unexpected (exit ${code}).`), { meta: { raw: (stdout || stderr).slice(0, 2000) } });
  }
  const models = Object.keys(r.modelUsage || {});
  // Claude Code may also use a small model for background chores; report the Sonnet one.
  const family = /opus/i.test(args.model || '') ? /opus/i : /sonnet/i;
  const model = models.find((m) => family.test(m)) || models[0] || args.model || SONNET_MODEL;
  const mu = r.modelUsage?.[model] || {};
  const meta = {
    model,
    via: getApiKey() ? 'Claude Code with the saved API key' : 'Claude Code on the signed-in Claude account',
    all_models: models,
    ms: Date.now() - started,
    input_tokens: (mu.inputTokens || 0) + (mu.cacheReadInputTokens || 0) + (mu.cacheCreationInputTokens || 0),
    output_tokens: mu.outputTokens || 0,
  };
  if (r.is_error || r.subtype !== 'success') {
    throw Object.assign(new Error(`Claude Code reported an error: ${r.result || r.subtype || r.api_error_status || 'unknown'}`), { meta });
  }
  if (!args.response_json_schema) return { answer: r.result, meta };
  if (r.structured_output && typeof r.structured_output === 'object') return { answer: r.structured_output, meta };
  try { return { answer: JSON.parse(r.result), meta }; } catch {
    throw Object.assign(new Error('Claude did not return valid JSON.'), { meta: { ...meta, raw: String(r.result).slice(0, 2000) } });
  }
}
