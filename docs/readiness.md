# Strivon readiness — updated 2027-01-01

Strivon has grown from the initial self-hosted onboarding flow into a multi-mode PR review platform covering a **composite GitHub Action**, a **local CLI**, and a **full self-hosted Docker + PostgreSQL + Admin Console** stack. Start locally with `bash scripts/try-strivon.sh`, in production with `bash scripts/install.sh`, or in CI with [`action.yml`](../action.yml).

## Verified capabilities on `main`

| Area | Status & Evidence |
| --- | --- |
| Self-hosted installer & Console | Docker-only host, generated secrets, migrations (`0001`–`0025`), owner setup claim, RBAC/team migrations (`0019_team.sql`), provider grid, domains/Caddy TLS |
| Durable execution & cost controls | `pg-boss` + fenced `ExecutionStore`, worker heartbeats (`0018`), fork approval (`0017`), spend caps (`0013`), fallback chains (`0014`), utility routing (`0015`), bundle checkpoints (`0024`), usage attempt journal (`0025`) |
| Review & verification engine | Bounded ReAct loop, symbol impact pre-pass, asymmetric hunk expansion, cross-bundle joint review, deterministic citation verifier, adversarial reflection, optional `consensus_passes` |
| Policy, memory & rules | `.strivon.yml` + `schema/strivon.schema.json`, `strictness` presets, owner `.github/.strivon.yml`, `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.cursorrules`, `.cursor/rules/*.mdc`, `.strivon/rules/*.md`, cross-run Postgres memory |
| Hygiene & SARIF | Diff limits, lockfile sync, changelog gate, opt-in SQL migration safety (`hygiene.check_migrations`), SARIF import/adjudication (`--sarif`), SARIF 2.1.0 export (`--sarif-out`) |
| GitHub Action & CLI | `action.yml` with PR comment posting, fingerprint dedupe, HTTP 422 fallback, dependency caching, `$GITHUB_STEP_SUMMARY`, Action outputs, `--timeout`, `--max-cost-usd`, and GHES `GITHUB_API_URL` |
| Providers, local models & GHES | 17 native API-key providers, Ollama/vLLM presets (`STRIVON_ALLOW_LOCAL_MODELS=true`), `STRIVON_ALLOW_PRIVATE_MODEL_HOSTS`, custom HTTPS endpoints, `resolveGithubApiOrigin` for GHES |
| Security hardening & eval harness | AES-256-GCM secrets, SSRF DNS pinning, pre-LLM `redactSecrets`, `stripInvisibleUnicode`, tag-opener neutralization, non-root `USER pra`, 20 core + 12 adversarial offline eval cases (`eval/baseline.json`) |
| CI & packaging | GitHub Actions runs `typecheck-and-lint`, `unit-tests` (incl. `eval:gate`), `postgres-integration` (Postgres 16), `site-build`, and `docker-smoke`; multi-arch GHCR publishing in `.github/workflows/publish-image.yml`; starter manifests `railway.json`, `render.yaml`, `fly.toml`, `deploy/ci/` |

## Historical baseline record (2026-11-30)

- The earlier `2026-11-30` milestone recorded 542 tests passing across 184 files with PostgreSQL enabled, Chrome onboarding/filter smoke tests at 375/768/1440px, and real Caddy/Docker trial checks.
- Current PR CI (e.g., PR #26 merged `2027-01-01`) passes all five CI jobs (`typecheck-and-lint`, `unit-tests`, `postgres-integration`, `site-build`, `docker-smoke`) plus Vercel preview builds.

## What still requires live acceptance or future tracks

- **Live benchmarks:** `eval/baseline.json` is strictly an offline deterministic fixture CI gate (`1.0 / 1.0 / 0.0`). Reproducible live-model benchmark runs across Martian and `corpus-v3` require real API keys and have not been published yet.
- **Live host checks:** Public DNS/firewall reachability, ACME TLS issuance, and end-to-end GitHub App installation checks remain deployment-time checks.
- **Multi-PR roadmap tracks:** GitLab/Gitea/Bitbucket/Azure DevOps SCM adapters, `node:sqlite` single-container mode, Tree-sitter WASM AST graph, `pgvector` embeddings, MCP server, and Console analytics/memory screens are tracked honestly in [`docs/roadmap-status.md`](roadmap-status.md).
- **Design/plan archives:** Historical planning documents live in [`docs/architecture/production/`](architecture/production/). See [`docs/security-architecture.md`](security-architecture.md) for current security boundaries.
