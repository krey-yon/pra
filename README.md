# Strivon

Self-hosted GitHub pull request review agent with a web admin console, multi-provider AI model routing, PostgreSQL job queue, and bundled Caddy HTTPS.

## Highlights

- **Agentic ReAct PR review**: Inspects diffs with explicit line-numbered hunks, filters lockfiles/generated noise deterministically, groups large PRs into cohesive bundles, and explores full files, callers, and directory trees via read-only GitHub API tools before commenting.
- **Verification & line-anchoring gate**: Filters duplicates against prior PR comments and memory, validates findings against diff hunks, and runs an adversarial reflection pass to cut false positives.
- **Cross-run PR & repo memory**: Persists open/resolved/dismissed findings across commits (`migrations/0005_agent_memory.sql`), reads base-branch `.strivon.yml` / `.strivon/rules.md` / `AGENTS.md` / `CLAUDE.md` conventions, learns from `/remember`, `/forget`, and review-thread dismissals, and answers in-thread follow-ups.
- **Self-hosted GitHub App worker**: Verifies webhook signatures, queues runs durably in PostgreSQL via `pg-boss`, and supports `/review`, `/improve`, `/describe`, `/ask`, `/remember`, and `/forget`.
- **UI-guided onboarding & multi-provider routing**: One-command installer generates a single-use `#setup=...` claim link for admin auth, encrypted GitHub App + AI provider credentials (17 providers + custom endpoints), repository selection, and bundled Caddy HTTPS (`config/Caddyfile`).
- **Docs & marketing site**: Next.js documentation and landing site under `site/`, including an end-to-end GitHub App setup guide at `/docs`.

## Quick Start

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

Requires Docker and Docker Compose on your host:

```bash
bash scripts/install.sh
```

Then open the printed `#setup=...` URL in your browser to complete onboarding:
1. Create your admin account.
2. Connect a GitHub App with `Contents: Read-only`, `Pull requests: Read & write`, `Issues: Read & write`, and webhook events `pull_request` and `issue_comment`.
3. Add an AI provider API key and enable target repositories.
4. Configure your domain for automatic HTTPS (see [docs/install.md](docs/install.md) and [docs/readiness.md](docs/readiness.md)).

## Development

Install dependencies (Node.js `>= 24.22.2`, npm `>= 11.19.1 < 12`):

```bash
npm install
```

Common commands from [package.json](package.json):

```bash
npm run typecheck      # Typecheck backend and console UI
npm run lint           # Run oxlint with --deny-warnings
npm run build:console  # Bundle React/Astryx console UI into src/console/assets/
npm run build          # Typecheck + build console assets
npm test               # Run Vitest unit & integration suite (set TEST_DATABASE_URL for DB tests)
npm run check:runtime  # Verify ESM runtime module entrypoint
```

For the Next.js docs/marketing site in `site/`:

```bash
npm --prefix site install
npm --prefix site run lint
npm --prefix site run build
```

## Repository Layout

- `src/app/` — HTTP server, GitHub webhook intake, and process entrypoint
- `src/console/` — Admin console API, auth/crypto, network settings, and `src/console/ui/` React + Astryx frontend
- `src/execution/` — Durable worker orchestration and job processing
- `src/agent/` — Review agent runtime and git workspace helpers
- `migrations/` — PostgreSQL schema migrations
- `config/` — Bundled `Caddyfile` and runtime config
- `scripts/` — Self-hosting installer (`install.sh`), local trial (`try-strivon.sh`), and smoke/secret helpers
- `site/` — Landing page and documentation web app
- `docs/` — Installation, trial, readiness, and architecture documentation

## Security & License

- Security reporting policy: [SECURITY.md](SECURITY.md)
- Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- License: [ISC](LICENSE)
