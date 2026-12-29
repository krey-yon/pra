<div align="center">
  <img src="site/public/logo-owl.webp" alt="Strivon logo" width="68" height="68" />
  <h1>Strivon</h1>
  <p><strong>Self-hosted GitHub pull request review agent with durable PostgreSQL execution, ReAct code inspection, and cross-run repository memory.</strong></p>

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

Strivon runs on infrastructure you control, keeps your GitHub App private key and AI provider credentials encrypted in your own PostgreSQL instance, and charges **$0 per developer seat**.

## Key Capabilities

- **Durable & Fenced Execution Lifecycle**: Signed GitHub webhooks persist atomically in PostgreSQL (`outbox_message` + `pg-boss`). Runs are fenced by monotonic tokens and TTL leases, eagerly supersede outdated commits on new pushes, support in-flight `/cancel`, and reconcile ambiguous remote writes via hidden markers.
- **Adaptive ReAct Code Review**: Deterministically strips lockfiles and generated assets, groups large diffs into cohesive batches, classifies PR risk (`security_auth`, `concurrency_state`, `api_contract`, `resource_lifecycle`, `test_gaps`), and runs a bounded ReAct loop with read-only GitHub API tools (`read_file`, `search_code`, `list_directory`).
- **Proactive Symbol Impact Pre-Pass**: Extracts modified functions, classes, and types before Turn 1, verifies real cross-file callers and associated tests, and injects `<change_impact_summary>` directly into context.
- **Evidence-Gated Verification**: Filters duplicates against prior PR comments and memory, validates line anchors against diff hunks, checks citation & suggestion fence integrity deterministically, and runs an adversarial reflection pass requiring concrete trigger conditions.
- **Cross-Run Repository Memory**: Loads base-branch `.strivon.yml`, `.strivon/rules.md`, `AGENTS.md`, and `CLAUDE.md`, persists finding lifecycle & team conventions in PostgreSQL (`migrations/0005_agent_memory.sql`), learns from `/remember`, `/forget`, and dismissed threads, and replies conversationally inside inline review threads.
- **GitHub Check Runs & Incremental Diffs**: Emits `Strivon Review` Check Runs (`in_progress` -> `completed`) with configurable blocking (`fail_on` in `.strivon.yml`), and uses `/compare/{prev}...{head}` on follow-up pushes to review only new commits (override with `/review full`).
- **Rich `mdxcn` & Self-Hosted PR UX**: Renders Merge Signal (`Grade A+`–`F`), Important Files Changed grades, `mdxcn` ASCII walkthrough/verification blocks, GitDiagram-style `/diagram` graphs with clickable source links, collapsible **Prompt To Fix With AI** toggles, **Fix in Claude / Codex** links, and self-hosted dark/light SVG cards + HMAC-signed 1-click trigger buttons (with automatic text fallback on private/local hosts).
- **17+ BYOK AI Providers & Web Admin Console**: Built-in routing for 17 providers (OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Groq, xAI, Cerebras, Together AI, Fireworks AI, NVIDIA, Hugging Face, Moonshot AI, MiniMax, Z.AI, Baseten, OpenCode) plus custom OpenAI/Anthropic/Google-compatible HTTPS endpoints, bundled Caddy auto-HTTPS, and a single-use `#setup=...` onboarding flow.

## Architecture Overview

```mermaid
flowchart LR
  GH["GitHub Webhooks"] --> Intake["HMAC Verify & Outbox (Postgres)"]
  Intake --> Boss["pg-boss + Fenced ExecutionStore"]
  Boss --> Context["Incremental Diff + Risk Profile + Symbol Impact"]
  Context --> Loop["Bounded ReAct Loop (read_file / search_code / list_directory)"]
  Loop --> Gate["Line Anchor + Citation Verifier + Adversarial Reflection"]
  Gate --> Pub["Idempotent PR Review + Check Run + Memory Record"]
```

Deep dives: [`docs/architecture/strivon-agentic-architecture.excalidraw`](docs/architecture/strivon-agentic-architecture.excalidraw) · [`docs/architecture/production/`](docs/architecture/production/) · [ADRs `0001`–`0004`](docs/architecture/production/adrs/)

---

## Pull Request Commands

| Command | Behavior |
| :--- | :--- |
| `/review` | Run an agentic ReAct review (incremental on subsequent pushes) |
| `/review full` | Force a complete PR diff review instead of commit delta |
| `/improve` | Focus specifically on reliability improvements and targeted fixes |
| `/describe` | Generate or refresh the PR summary and change walkthrough |
| `/diagram [focus]` | Generate a GitDiagram-style Mermaid architecture diagram with clickable PR file links and `mdxcn` module tree |
| `/ask <question>` | Ask a question in the PR conversation or inline inside any review thread |
| `/remember <rule>` | Save a team convention into PostgreSQL repository memory |
| `/forget <rule>` | Remove a saved convention or suppression rule from memory |
| `/cancel` | Cancel active queued or running Strivon jobs on the PR |

## Optional `.strivon.yml` Policy

Place `.strivon.yml` (or `.strivon.yaml`) on your default branch to customize repository behavior:

```yaml
min_severity: medium        # low | medium | high
fail_on: high               # none | low | medium | high (controls GitHub Check conclusion)
max_findings: 12            # 1..30
verify_findings: true
enable_suggestions: true
fix_links: true
trigger_buttons: true
ignore:
  - "**/generated/**"
tools:                      # optional allowlist; omit to keep all read-only tools
  - read_file
  - search_code
  - list_directory
extra_instructions: |
  Always enforce org_id tenant isolation on database queries.
```

`tools` can only narrow the read-only tool set (`read_file`, `search_code`, `list_directory`); it never adds capabilities, and an empty list disables repository tools for the run. A tool denied by policy is not exposed to the model and cannot run even if the model calls it by name.

On GitHub, Strivon reads the owner’s `.github` repository for a default-branch `.strivon.yml` using the same installation. Grant that installation access to the repository to share policy. Defaults are cached for 60 seconds. A repository can select built-in presets with `extends: [preset:strict, preset:security]`. Presets apply in order, followed by explicit repository values. Ignore patterns and excluded checks accumulate across layers. Remote URLs are ignored.

---

## Quick Start

### Review a local Git checkout

Use Node.js 24.22.2 or newer and run `npm ci` in the Strivon checkout. Set `MODEL_PROVIDER`, `MODEL_ID` and the provider’s `MODEL_API_KEY` in your environment. The model receives review context from tracked files. Local runs need no database or GitHub installation.

```sh
node src/cli/review.ts review --cwd /path/to/repo --staged
node src/cli/review.ts ci --cwd /path/to/repo --base origin/main --fail-on high --json
```

Without a selector, the CLI compares tracked working-tree changes with HEAD. Use `--base` for committed changes since the merge base. CI defaults to failing on high severity. Use `--fail-on none` to report findings without blocking. Posting requires an explicit `--post --base <ref>` and the environment variables `GITHUB_TOKEN`, `GITHUB_REPOSITORY` and `GITHUB_PR_NUMBER`.

The [composite action](action.yml) runs CI on a checkout with the base branch available. Use full history (`fetch-depth: 0`), a trusted revision of the action and the inputs `base`, `model-provider`, `model-id` and `model-api-key`. Pass the key through Actions secrets. For models outside the catalog, also supply `model-base-url` and set `MODEL_API`, `MODEL_CONTEXT_WINDOW` and `MODEL_MAX_TOKENS` in the step environment.

### Isolated Local Docker Trial

Run an isolated local stack on port `7334` without touching existing host files:

```bash
bash scripts/try-strivon.sh
```

Manage the trial instance:

```bash
bash scripts/try-strivon.sh status
bash scripts/try-strivon.sh logs
bash scripts/try-strivon.sh stop
bash scripts/try-strivon.sh reset --yes
```

See [docs/try-strivon.md](docs/try-strivon.md) for details.

### Self-Hosted Production Install

Requires Docker and Docker Compose v2.24.4+ on your host:

```bash
bash scripts/install.sh
```

Open the single-use `#setup=...` URL printed by the installer to complete onboarding:

1. Create your owner account in the Strivon Console.
2. Create & connect a GitHub App:
   - **Webhook URL**: `https://your-domain/webhooks`
   - **Repository permissions**: `Contents` (`Read-only`), `Pull requests` (`Read & write`), `Issues` (`Read & write`), `Checks` (`Read & write`, optional for Check Runs)
   - **Subscribe to events**: `Pull request`, `Issue comment`, `Pull request review comment`
3. Save one of 17 AI provider keys (or a custom HTTPS endpoint) and enable target repositories.
4. Configure your domain for automatic Caddy HTTPS (see [docs/install.md](docs/install.md) and [docs/readiness.md](docs/readiness.md)).

### Coolify, Railway, Render, Fly.io, or Shared Reverse Proxy

If another proxy already owns ports `80`/`443` or you prefer environment-variable configuration over host secret files, deploy with [`docker-compose.paas.yml`](docker-compose.paas.yml) (`ROLE=all`, `AUTO_MIGRATE=true`, no bundled Caddy). See [docs/paas.md](docs/paas.md) for Coolify and PaaS setup instructions.

---

## Evaluation & Development

Install dependencies (Node.js `>= 24.22.2`, npm `>= 11.19.1 < 12`):

```bash
npm install
```

Common commands from [package.json](package.json):

```bash
npm run typecheck         # Typecheck server and console UI
npm run check:runtime     # Verify ESM runtime module entrypoint
npm run lint              # Run oxlint with --deny-warnings
npm run build:console     # Bundle React/Astryx console UI into src/console/assets/
npm run build             # Typecheck + build console assets
npm run eval              # Run curated 20-scenario PR review benchmark (offline baseline)
npm test                  # Run Vitest suite (set TEST_DATABASE_URL for Postgres integration tests)
npm run test:integration  # Run Postgres/pg-boss/console integration suite
```

Run live model evaluation against curated fixtures:

```bash
MODEL_API_KEY=... npm run eval -- --provider openai --model gpt-5-mini
```

For the Next.js docs & marketing site in `site/`:

```bash
npm --prefix site install
npm --prefix site run lint
npm --prefix site run build
```

---

## Repository Layout

- `src/app/` — HTTP server, GitHub webhook intake, and worker process entrypoint
- `src/console/` — Admin console API, encrypted credentials, network settings, and React + Astryx UI (`src/console/ui/`)
- `src/execution/` — Admission planner, PostgreSQL `ExecutionStore`, `pg-boss` worker, and fenced `orchestrator`
- `src/runtime/` — Risk profiler, symbol impact pre-pass, bounded ReAct loop, citation/reflection gate, memory, and GitHub gateway
- `src/db/` — Database pool, transactions, webhook inbox, and checksum-verified migration runner
- `src/github/` — Webhook signature checks, App JWT minting, throttling/retry, and payload parsers
- `eval/` — 20-case PR benchmark fixtures, precision/recall scorer, and CLI runner (`npm run eval`)
- `migrations/` — Versioned PostgreSQL migrations (`0001`–`0005`)
- `config/` & `scripts/` — Bundled `Caddyfile`, installer (`install.sh`), local trial (`try-strivon.sh`), and smoke tests
- `site/` — Marketing site and end-to-end documentation (`strivon.dev`)
- `docs/` — Installation, readiness, architecture diagrams, and ADRs

## Security, Contributing & License

- Security reporting policy: [SECURITY.md](SECURITY.md)
- Contributing & extension guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- License: [ISC](LICENSE)
