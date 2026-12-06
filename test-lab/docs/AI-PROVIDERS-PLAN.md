# Test Lab AI: other providers (plan, not built)

Status: **plan only, agreed 2026-12-03 not to build yet.** What exists today is described first.

## What exists today (🤖 AI account panel)

Every AI feature in the Test Lab runs through **Claude Code** (`claude.exe`):

| Feature | What the AI does |
|---|---|
| Real-AI tests | Answers the app's own prompts (for example, read a Home Depot lead email and return the fields) in a fixed JSON shape. |
| Ask AI | Opens, searches and reads a read-only copy of the app's code, step by step, then answers a question about a test or term. |
| Fix with AI | The same, then proposes a code change (proposal only; nothing is applied). |

The panel (`lab/ai-account.mjs`, header button **🤖 AI account**) supports two accounts:

1. **Claude subscription**: the person signs in to Claude Code with their own Claude account. The sign-in is stored in their Windows profile, never in the project folder.
2. **Anthropic API key**: saved in `test-lab/ai-key.local.json`, shown only masked, billed per use.
   - Claude Code ignores `ANTHROPIC_API_KEY` while a subscription sign-in exists. In key mode the lab therefore runs Claude Code with its own profile folder (`.ai-run/api-key-profile`, set through `CLAUDE_CONFIG_DIR`) in which the key is approved.
   - Removing the key deletes both the key file and that folder.
   - **Never zip or share** `ai-key.local.json` or `.ai-run/api-key-profile`.

Requests that change the account must come from the page itself: JSON body and same origin.

## Step 1: Claude through any provider (small)

Claude Code itself supports Claude models bought through cloud providers, so all three features keep working unchanged and results stay comparable.

| Provider | What the panel would ask for |
|---|---|
| Amazon Bedrock | AWS region, plus AWS keys or a Bedrock API key |
| Google Vertex AI | Google Cloud project and region; the person signs in with Google Cloud (`gcloud`) |
| Microsoft Azure (Foundry) | Resource name, API key |
| Custom gateway (LiteLLM, a company proxy, OpenRouter's Anthropic-compatible endpoint) | Base address and token. Works only if the gateway speaks Anthropic's format. |

Before building, confirm the exact Claude Code settings (environment variable names) in the official Claude Code documentation; don't rely on memory.

Testing plan: made-up details for each provider, to show they are passed through and refused clearly. A real account is needed for a full check.

## Step 2: other AI companies' own keys (larger, one to two days)

This covers OpenAI, Google Gemini, xAI Grok, Mistral and similar. Claude Code cannot use these keys, so the lab would talk to the company directly.

1. **Real-AI tests:** send the same prompt and JSON shape to the company's API. This is one request per test.
2. **Ask AI and Fix with AI:** the lab runs the step-by-step loop itself.
   - The model is given three read-only tools: **search the code**, **list files** and **read a file**.
   - The lab carries out each request and sends the result back, until the model answers (about 10–25 rounds).
   - The same limits as now apply: no editing, nothing outside the code copy, and a cap on rounds and time.
3. **One engine for all companies:** use a well-known multi-provider library, so the loop is written once.
4. **Panel:** a company dropdown, a key box and a model choice. **Test the connection** works the same way.

What would be different for the person using it:
- **Answers** differ in wording and judgement from Claude's.
- **Real-AI test results** show how *that* model handles the app's prompts, which is not the same as the Claude results. Label those runs "different AI, not comparable".
- **Cost:** billed per use by that company.

Testing plan: made-up keys, to show the key is used and a bad key is refused clearly. A real paid call can only be checked with a real key.
