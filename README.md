<div align="center">
  <img src="site/public/logo-owl.webp" alt="Strivon logo" width="72" height="72" />
  <h1>Strivon</h1>
  <p><strong>Open-source (ISC) PR review agent that inspects your codebase, verifies its own findings before commenting, remembers your team's rules, and runs anywhere — GitHub Action, local CLI, or self-hosted Docker &amp; PostgreSQL.</strong></p>

  <p>
    <a href="https://github.com/krey-yon/pra/actions/workflows/ci.yml">
      <img src="https://github.com/krey-yon/pra/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/license-ISC-bc4724" alt="ISC License" />
    </a>
    <img src="https://img.shields.io/badge/node-%3E%3D24.22-26231e" alt="Node.js >= 24.22" />
    <img src="https://img.shields.io/badge/postgres-16-554e43" alt="PostgreSQL 16" />
    <a href="https://strivon.dev">
      <img src="https://img.shields.io/badge/docs-strivon.dev-d5683e" alt="strivon.dev" />
    </a>
  </p>
</div>

---

Strivon runs on infrastructure you control, keeps your GitHub App private key and AI provider credentials encrypted in your own PostgreSQL instance, is **permissively licensed under ISC** (no AGPL copyleft, no core feature gating), and charges **$0 per developer seat**.

Start in **30 seconds** with the zero-server GitHub Action or local CLI, or deploy the full self-hosted platform with durable execution, Admin Console, cross-PR memory, and automatic Caddy HTTPS.

## Three Ways to Run Strivon

### 1. GitHub Action (Zero Server / Zero Database)

```yaml
permissions:
  contents: read
  pull-requests: write

steps:
  - uses: actions/checkout@v4
    with:
      fetch-depth: 0
  - uses: krey-yon/pra@main
    with:
      base: origin/${{ github.base_ref }}
      model-provider: openai
      model-id: gpt-5-mini
      model-api-key: ${{ secrets.MODEL_API_KEY }}
      github-token: ${{ secrets.GITHUB_TOKEN }}
      post-review: "true"
      sarif-output: strivon.sarif
      max-cost-usd: "0.50"
```

The [composite action](action.yml) caches `node_modules`, posts deduplicated inline PR review comments + a summary comment (falling back to summary-only on HTTP 422 anchor errors), writes a rich `$GITHUB_STEP_SUMMARY`, exports structured Action outputs (`findings-count`, `high-count`, `medium-count`, `low-count`, `verdict`, `decision`, `partial`, `cost-usd`, `sarif-path`), and supports GitHub Enterprise Server via `github-api-url`. Full guide: [`docs/github-action-and-cli.md`](docs/github-action-and-cli.md).

Starter templates for **GitLab CI** and **Bitbucket Pipelines** live in [`deploy/ci/`](deploy/ci/).

### 2. Local CLI (Pre-Commit / CI / Air-Gapped Diffs)

Requires Node.js `>= 24.22.2` and `npm ci` in the Strivon checkout. No database or GitHub App needed:

```sh
node src/cli/review.ts review --cwd /path/to/repo --staged
node src/cli/review.ts ci --cwd /path/to/repo --base origin/main --fail-on high --sarif-out strivon.sarif --json
```

Supports `--staged`, `--base <ref>`, `--sarif <path>` (ingest & adjudicate external alerts), `--sarif-out <path>` (SARIF 2.1.0 export), `--timeout <sec>`, `--max-cost-usd <usd>`, `--fail-on <none|low|medium|high>`, `--post`, and `--json`.

### 3. Self-Hosted Platform (Docker + PostgreSQL + Admin Console)

```bash
# Isolated local Docker trial on localhost:7334
bash scripts/try-strivon.sh

# Full production stack with bundled Caddy auto-HTTPS
bash scripts/install.sh
```

Open the single-use `#setup=...` URL printed by the installer to create your owner account, connect a GitHub App, configure any of 17+ AI providers (or local Ollama/vLLM via `STRIVON_ALLOW_LOCAL_MODELS=true`), and select repositories.

For **Coolify, Railway, Render, Fly.io, or shared reverse proxies**, use [`docker-compose.paas.yml`](docker-compose.paas.yml) or the ready-made [`railway.json`](railway.json), [`render.yaml`](render.yaml), and [`fly.toml`](fly.toml) templates. See [`docs/paas.md`](docs/paas.md).

---

## Key Capabilities

- **Durable & Fenced Execution Lifecycle**: Signed GitHub webhooks persist atomically in PostgreSQL (`outbox_message` + `pg-boss`). Runs use monotonic fencing tokens and TTL leases, cancel superseded commits on new pushes, support in-flight `/cancel`, handle worker heartbeats, checkpoint large bundle plans (`migrations/0024_bundle_checkpoints.sql`), and journal usage/spend reservations (`migrations/0025_usage_attempt_journal.sql`).
- **Adaptive ReAct Code Review**: Deterministically skips lockfiles (incl. `uv.lock`, `pdm.lock`, `flake.lock`, `mix.lock`), generated artifacts (`.pb.go`, `_pb2.py`, `.g.dart`, `.freezed.dart`, `.generated.{ts,js}`, `.designer.cs`, `.d.ts.map`, `.min.mjs`), and assets; classifies PR risk (`security_auth`, `concurrency_state`, `api_contract`, `resource_lifecycle`, `test_gaps`); expands asymmetric enclosing scope before Turn 1; groups large diffs into cohesive bundles with cross-bundle joint review; and runs a bounded ReAct loop with read-only tools (`read_file`, `search_code`, `list_directory`).
- **Proactive Symbol Impact Pre-Pass**: Extracts modified functions, classes, and types before Turn 1, resolves real cross-file callers and related tests, and injects `<change_impact_summary>` into context.
- **Evidence-Gated Verification & Consensus**: Validates line anchors with bounded fuzzy snapping, checks citations and suggestion fences deterministically, deduplicates against prior comments and memory, runs an adversarial reflection pass requiring concrete trigger conditions, and supports configurable multi-pass consensus (`consensus_passes: 1 | 2 | 3`).
- **Deterministic Hygiene Gates & SARIF**: Zero-token PR checks for diff size, description length, lockfile sync, changelog updates, and opt-in **SQL migration safety** (`hygiene.check_migrations` — flags locking/destructive DDL in added SQL lines). Supports both **SARIF import/adjudication** (`--sarif`) and **SARIF 2.1.0 export** (`--sarif-out`).
- **Cross-Run Memory & Multi-Tool Rules**: Loads base-branch `.strivon.yml`, owner `.github/.strivon.yml`, `AGENTS.md`, `CLAUDE.md`, `.strivon/rules.md`, `.github/copilot-instructions.md`, `.cursorrules`, `.strivon/rules/*.md`, and `.cursor/rules/*.mdc` (glob/frontmatter-scoped). Persists team conventions and finding lifecycle in PostgreSQL via `/remember`, `/forget`, `/dismiss`, and dismissed threads.
- **GitHub Check Runs, CI Diagnosis & Incremental Diffs**: Emits `Strivon Review` Check Runs with configurable `fail_on` merge gates, diagnoses failed workflows automatically or via `/checks`, and reviews commit deltas on follow-up pushes (override with `/review full`).
- **Rich PR UX (`mdxcn` + Diagrams + Fix Links)**: Renders Merge Signal (`A+`–`F`), Important Files Changed grades, `mdxcn` ASCII walkthrough/verification blocks, GitDiagram-style `/diagram` Mermaid graphs with clickable source links, collapsible **Prompt To Fix With AI** toggles, **Fix in Claude / Codex** links, and self-hosted SVG cards + HMAC-signed 1-click trigger buttons.
- **17+ BYOK Providers, Local Models & GHES**: Built-in routing for 17 native providers (OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Groq, xAI, Cerebras, Together AI, Fireworks AI, NVIDIA, Hugging Face, Moonshot AI, MiniMax, Z.AI, Baseten, OpenCode), local **Ollama / vLLM** presets (`STRIVON_ALLOW_LOCAL_MODELS=true`), custom OpenAI/Anthropic/Google-compatible endpoints, and **GitHub Enterprise Server** (`GITHUB_API_URL` / `STRIVON_GITHUB_API_URL`).
- **Security Hardening**: AES-256-GCM encrypted credentials at rest, pinned DNS SSRF protection, pre-LLM high-confidence secret redaction (`redactSecrets`, default on; opt out with `redact_secrets: false`), invisible Unicode / bidi override stripping (`stripInvisibleUnicode`), tag-opener neutralization, non-root `USER pra` container, and a 12-case adversarial prompt-injection corpus. Details: [`docs/security-architecture.md`](docs/security-architecture.md).

## Architecture Overview

```mermaid
flowchart LR
  GH["GitHub Webhooks / Action / CLI"] --> Intake["HMAC Verify & Admission (Draft/Bot/Hygiene)"]
  Intake --> Boss["pg-boss + Fenced ExecutionStore"]
  Boss --> Context["Incremental Diff + Hunk Expansion + Symbol Impact"]
  Context --> Loop["Bounded ReAct Loop + Joint Bundle Review"]
  Loop --> Gate["Secret/Unicode Sanitize + Verifier + Reflection + Consensus"]
  Gate --> Pub["Deduplicated PR Review + Check Run + SARIF + Memory"]
```

Deep dives: [`docs/architecture/strivon-agentic-architecture.excalidraw`](docs/architecture/strivon-agentic-architecture.excalidraw) · [`docs/architecture/production/`](docs/architecture/production/) · [ADRs `0001`–`0004`](docs/architecture/production/adrs/)

---

## Pull Request Commands

Comment any command below on a pull request as a repository owner, member, or collaborator (external accounts are ignored):

| Command | Behavior |
| :--- | :--- |
| `/review` | Run an agentic ReAct review (incremental on subsequent pushes) |
| `/review full` | Force a complete PR diff review instead of the commit delta |
| `/improve` | Focus specifically on reliability improvements and targeted fixes |
| `/describe` | Generate or refresh the PR summary and change walkthrough |
| `/diagram [focus]` | Generate a Mermaid architecture diagram with clickable PR file links and `mdxcn` module tree |
| `/checks [focus]` | Diagnose failing CI checks using annotations and tail-sliced Actions logs |
| `/ask <question>` | Ask a question in the PR conversation or inline inside any review thread |
| `/remember <rule>` | Save a team convention into PostgreSQL repository memory |
| `/forget <rule>` | Remove a saved convention or suppression rule from memory |
| `/dismiss <reason>` | Dismiss a finding with a recorded reason (`false_positive` / `wontfix` split) |
| `/cancel` | Cancel active queued or running Strivon jobs on the PR |

## Optional `.strivon.yml` Policy

Place `.strivon.yml` (or `.strivon.yaml`) on your default branch to customize repository behavior (IDE schema: [`schema/strivon.schema.json`](schema/strivon.schema.json)):

```yaml
strictness: balanced        # quiet | balanced | thorough (explicit keys override)
min_severity: medium        # low | medium | high
fail_on: high               # none | low | medium | high (controls GitHub Check conclusion)
max_findings: 12            # 1..30
consensus_passes: 2         # 1 | 2 | 3
verify_findings: true
redact_secrets: true        # pre-LLM high-confidence token/key redaction
enable_suggestions: true
fix_links: true
trigger_buttons: true
ignore:
  - "**/generated/**"
hygiene:
  max_lines: 1200
  require_lockfile_sync: true
  check_migrations: true    # zero-token SQL locking/destructive DDL warnings
tools:                      # optional allowlist; can only narrow read-only tools
  - read_file
  - search_code
  - list_directory
extra_instructions: |
  Always enforce org_id tenant isolation on database queries.
```

On GitHub, Strivon inherits organization defaults from `<owner>/.github/.strivon.yml` (cached 60 seconds). Built-in presets (`extends: [preset:strict, preset:security]`) and `strictness` presets apply before explicit repository values. Remote URLs are ignored.

---

## How Strivon Compares

| Capability | **Strivon** | **The-PR-Agent** | **Kodus AI** | **Hosted SaaS (e.g., CodeRabbit)** |
| :--- | :--- | :--- | :--- | :--- |
| License | **ISC (Permissive)** | Apache 2.0 | AGPL-3.0 | Proprietary |
| Codebase-aware agent + symbol impact | **Yes** | Diff + context | Yes | Yes |
| Citation verifier + reflection + consensus | **Yes** | Partial | Partial | Partial |
| Zero-server GitHub Action + local CLI | **Yes** | Yes | CLI only | Paid CLI |
| Self-hosted Web Admin Console | **Yes** | No | Yes | Enterprise only |
| Cross-PR memory + Cursor/Copilot rules | **Yes** | No | Yes | Yes |
| BYOK + local Ollama/vLLM + GHES | **Yes** | Yes | Yes | SaaS-managed |
| Seat fees | **$0 / seat** | $0 / seat | Open-core / AGPL | Per-seat subscription |

---

## Documentation

- **Hosted docs & visual walkthrough:** [strivon.dev/docs](https://strivon.dev/docs)
- **GitHub Action & local CLI guide:** [docs/github-action-and-cli.md](docs/github-action-and-cli.md)
- **Production Docker install:** [docs/install.md](docs/install.md)
- **Isolated local Docker trial:** [docs/try-strivon.md](docs/try-strivon.md)
- **Coolify, Railway, Render, Fly.io & PaaS:** [docs/paas.md](docs/paas.md)
- **Security architecture & known gaps:** [docs/security-architecture.md](docs/security-architecture.md)
- **Readiness & verification scope:** [docs/readiness.md](docs/readiness.md)
- **Full roadmap status (`S-001`–`S-165`):** [docs/roadmap-status.md](docs/roadmap-status.md)

## Evaluation & Development

Install dependencies (Node.js `>= 24.22.2`, npm `>= 11.19.1 < 12`):

```bash
npm ci
```

Common commands from [package.json](package.json):

```bash
npm run typecheck         # Typecheck server and console UI
npm run check:runtime     # Verify ESM runtime module entrypoint
npm run lint              # Run oxlint with --deny-warnings
npm run build:console     # Bundle React/Astryx console UI into src/console/assets/
npm run build             # Typecheck + build console assets
npm run eval:gate         # Offline deterministic fixture CI gate (NOT live-model accuracy)
npm test                  # Run Vitest suite (set TEST_DATABASE_URL for Postgres integration tests)
npm run test:integration  # Run Postgres/pg-boss/console integration suite
```

> **Note on eval metrics:** `eval/baseline.json` is an **offline deterministic fixture CI gate** (mock candidates checked for regression safety — 20 core + 12 adversarial cases). Live-model benchmarks require a real `MODEL_API_KEY`:

```bash
MODEL_API_KEY=... npm run eval -- --provider openai --model gpt-5-mini
```

For the Next.js docs & landing site in `site/`:

```bash
npm --prefix site ci
npm --prefix site run lint
npm --prefix site run build
```

## Repository Layout

- `src/app/` — HTTP server, GitHub webhook intake, and worker process entrypoint
- `src/console/` — Admin console API, encrypted credentials, network settings, and React + Astryx UI (`src/console/ui/`)
- `src/execution/` — Admission planner, PostgreSQL `ExecutionStore`, `pg-boss` worker, and fenced `orchestrator`
- `src/runtime/` — Risk profiler, symbol impact pre-pass, asymmetric hunk expansion, joint review, bounded ReAct loop, verifier/consensus, hygiene gates, memory, SARIF import/export, and GitHub gateway
- `src/db/` — Database pool, transactions, webhook inbox, and checksum-verified migration runner
- `src/github/` — GHES-capable API origin resolver, webhook signature checks, App JWT minting, throttling/retry, and payload parsers
- `eval/` — Core/extended PR fixtures, 12-case adversarial prompt-injection corpus, scorer, Martian adapter, and CLI runner
- `migrations/` — Versioned PostgreSQL migrations (`0001`–`0025`)
- `config/`, `deploy/`, & `scripts/` — Bundled `Caddyfile`, GitLab/Bitbucket CI templates, installer (`install.sh`), local trial (`try-strivon.sh`), DB backup/restore, and smoke tests
- `schema/` — JSON Schema for `.strivon.yml`
- `site/` — Landing page and end-to-end documentation (`strivon.dev`)
- `docs/` — Action/CLI, install, PaaS, security architecture, readiness, roadmap status, architecture diagrams, and ADRs

## Security, Contributing & License

- Security reporting policy: [SECURITY.md](SECURITY.md)
- Contributing & extension guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- License: [ISC](LICENSE) (permissive — no AGPL)
