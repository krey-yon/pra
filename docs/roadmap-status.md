# Strivon Roadmap Status (`S-001` – `S-165`)

Tracking status for all 165 items from the January 1, 2027 benchmark & roadmap review against `krey-yon/pra` (`main`).

> This PR intentionally implements **only** verified, self-contained, production-ready changes without speculative stubs or fabricated benchmark results.

## Implemented in This PR

| ID | Summary | Files |
|---|---|---|
| **S-007** | Added `strictness: quiet \| balanced \| thorough` presets in `.strivon.yml` (explicit keys override). | `src/execution/contracts.ts`, `src/runtime/repo-policy.ts` |
| **S-009** | Added HTTP 422 fallback in CLI publishing so invalid inline anchors post summary-only instead of failing the run. | `src/cli/local-scm.ts` |
| **S-011** | Added opt-in zero-token SQL migration safety analyzer (`hygiene.check_migrations`). | `src/execution/contracts.ts`, `src/runtime/repo-policy.ts`, `src/runtime/hygiene-gates.ts` |
| **S-016** | Expanded default lockfile and generated-file auto-skip patterns (`uv.lock`, `pdm.lock`, `flake.lock`, `mix.lock`, `.pb.go`, `_pb2.py`, `.g.dart`, `.freezed.dart`, `.generated.{ts,js}`, `.designer.cs`, `.d.ts.map`, `.min.mjs`). | `src/runtime/diff-context.ts` |
| **S-023** | Auto-ingest `.github/copilot-instructions.md`, `.cursorrules`, and `.cursor/rules/*.mdc` from the trusted base branch via shared constants. | `src/runtime/rules.ts`, `src/runtime/github.ts`, `src/cli/local-scm.ts` |
| **S-030** | Documented explicitly that `eval/baseline.json` is an offline deterministic fixture CI gate, not live-model benchmark scores. | `eval/README.md`, `README.md` |
| **S-033** | Expanded `eval/adversarial.ts` from 6 to 12 canary-scored injection cases (Unicode tags, bidi overrides, forged `</tool_output>` / `</changed_files>`, base64 jailbreak, secret exfil). | `eval/adversarial.ts` |
| **S-042** | Added PaaS deployment templates matching actual env vars and `/ready` health checks. | `railway.json`, `render.yaml`, `fly.toml` |
| **S-053** | Added `STRIVON_ALLOW_LOCAL_MODELS=true` convenience allowlist (`localhost`, `127.0.0.1`, `::1`, `host.docker.internal`) with metadata IPs still blocked and actionable error messages. | `src/console/connections.ts` |
| **S-065** | Wired `action.yml` to post inline PR review comments and summaries via `github-token` + `post-review: "true"`, extracting PR number from `GITHUB_EVENT_PATH`. | `action.yml`, `src/cli/review.ts`, `src/cli/local-scm.ts` |
| **S-066** *(partial)* | Added `actions/cache@v4` for `$GITHUB_ACTION_PATH/node_modules` keyed on `package-lock.json` (eliminates cold `npm ci` on warm runs without checking generated `dist/` bundles into git). | `action.yml` |
| **S-067** | Added SARIF 2.1.0 exporter (`--sarif-out` / `sarif-output`) for GitHub Code Scanning uploads. | `src/runtime/sarif-export.ts`, `src/cli/review.ts`, `action.yml` |
| **S-069** | Added Action outputs (`findings-count`, `high-count`, `medium-count`, `low-count`, `verdict`, `decision`, `partial`, `cost-usd`, `sarif-path`) via `$GITHUB_OUTPUT`. | `src/cli/review.ts`, `action.yml` |
| **S-070** | Added rich Markdown job summary written to `$GITHUB_STEP_SUMMARY`. | `src/cli/review.ts` |
| **S-072** | Added starter GitLab CI and Bitbucket Pipelines templates running `src/cli/review.ts ci`. | `deploy/ci/gitlab-ci.yml`, `deploy/ci/bitbucket-pipelines.yml` |
| **S-073** | Deduplicated CLI `--post` inline comments against existing PR review comments using embedded `<!-- strivon:fp:... -->` markers and `(path, line, title)` fallback. | `src/cli/local-scm.ts` |
| **S-074** | Added `--max-cost-usd` and `--timeout` CLI flags and Action inputs (`max-cost-usd`, `timeout-seconds`). | `src/cli/review.ts`, `action.yml` |
| **S-078** | Replaced hardcoded `https://api.github.com` origins with HTTPS/SSRF-validated `resolveGithubApiOrigin` (`GITHUB_API_URL` / `STRIVON_GITHUB_API_URL`). | `src/github/api-origin.ts`, `src/github/auth/installation-token.ts`, `src/github/repo-index-source.ts`, `src/runtime/github.ts`, `src/console/connections.ts`, `src/cli/local-scm.ts`, `action.yml` |
| **S-118** | Expanded `redactSecrets` (AWS, OpenAI/Anthropic, Slack, Stripe, Google, GitHub `gh[pousr]_`, PostgreSQL URLs, PEM blocks) and applied it to untrusted prompt inputs by default (`redact_secrets: false` to opt out). | `src/log/redact.ts`, `src/runtime/prompts.ts`, `src/runtime/repo-policy.ts` |
| **S-124** | Added `stripInvisibleUnicode` (Unicode tag chars, bidi overrides/isolates, zero-width chars, BOM) and applied it across untrusted prompt sections. | `src/runtime/tools/render.ts`, `src/runtime/prompts.ts` |
| **S-125** | Added code-verified security architecture and known-gaps summary. | `docs/security-architecture.md` |
| **S-144** | Added JSON Schema matching `src/runtime/repo-policy.ts`. | `schema/strivon.schema.json` |
| **S-155** | Renamed `PI_PROVIDER`/`PI_MODEL` in `dev/mock.env` to `MODEL_PROVIDER`/`MODEL_ID` and cleanly rewrote `site/src/components/{button,header,section,quickstart}.tsx` preserving exported APIs and styles. | `dev/mock.env`, `site/src/components/*.tsx` |
| **S-156** | Highlighted permissive ISC license positioning in `README.md`. | `README.md` |
| **S-157** | Added GitHub bug/feature issue templates and PR template. | `.github/ISSUE_TEMPLATE/*.md`, `.github/PULL_REQUEST_TEMPLATE.md` |

## Already Present on `main` (Verified in Code)

These roadmap items already existed in `krey-yon/pra` before this PR:

- **S-003** *(partial)*: `src/runtime/consensus.ts` and `consensus_passes` in `.strivon.yml` (`repo-policy.ts`).
- **S-020 / S-021 / S-022** *(partial)*: `symbol-impact.ts`, `hunk-expansion.ts`, touched-dir `AGENTS.md` loading, `joint-review.ts`, `review-links.ts`.
- **S-039**: Multi-arch `linux/amd64,linux/arm64` GHCR publishing already exists in `.github/workflows/publish-image.yml`.
- **S-050** *(partial)*: `Dockerfile` already uses `node:24-bookworm-slim` and runs as non-root `USER pra`.
- **S-054 / S-056 / S-058** *(partial)*: Database migrations exist for spend caps (`0013_spend_caps.sql`), fallback chains (`0014_fallback_chains.sql`), utility routing (`0015_utility_routing.sql`), repo limits (`0016_repo_limits.sql`), worker heartbeats (`0018_worker_heartbeat.sql`), bundle checkpoints (`0024_bundle_checkpoints.sql`), and usage attempt journal (`0025_usage_attempt_journal.sql`).
- **S-057** *(partial)*: Static-first prompt ordering and batch compaction for prompt caching shipped in PR #20.
- **S-097**: Collapsible **Prompt To Fix With AI** toggle and **Fix in Claude / Codex** links already ship in `src/runtime/comment-renderer.ts` and `src/runtime/fix-links.ts`.
- **S-107 / S-108** *(partial)*: Early draft/bot admission filtering and `dry_run` shipped in PR #19 (`src/execution/admission.ts`).
- **S-110** *(partial)*: Owner `.github/.strivon.yml` inheritance and `preset:strict` / `preset:security` already ship (`README.md`, `src/runtime/repo-policy.ts`).
- **S-113**: Path-scoped repo memory (`migrations/0010_path_scoped_memory.sql`) and `.strivon/rules/*.md` frontmatter matching already ship.
- **S-119**: `FEATURE_REVIEW=approval` and `migrations/0017_fork_approval.sql` already ship.
- **S-138**: CI runs PostgreSQL 16 integration tests in `.github/workflows/ci.yml`.
- **S-154** *(partial)*: Public SVG badge routes exist in `src/console/action-routes.ts` and `src/runtime/visuals/badges.ts`.

## Remaining / Deferred Roadmap Tracks

The following items require separate multi-PR engineering tracks, paid live model API runs, external accounts/publishing, or separate repositories and were intentionally **not** stubbed in this PR:

- **Review Depth & Engine (S-001, S-002, S-004–S-006, S-008, S-010, S-012–S-015):** Specialist sub-agent passes, full `/verify` auto-resolution lifecycle, AST-checked suggestion patching, Semgrep/Gitleaks/Ruff/Biome runners, sandboxed test/typecheck execution, changing default `minSeverity` (kept backwards-compatible), blame/history tool, breaking-change AST diffing, OSV lookup, paraphrase clustering, test-coverage gap prompting.
- **Context & Indexing (S-017–S-019, S-024–S-028):** `web-tree-sitter` WASM AST graph, `pgvector` embeddings, full issue comment threads, shallow-clone git cache, commit-intent extraction, multimodal screenshot diffs, doc-drift detector, cross-repo context.
- **Live Benchmarks & Evals (S-029, S-031, S-032, S-034–S-038):** Running live frontier/local model benchmarks on Martian & `corpus-v3` (requires API keys), interactive `strivon.dev/benchmarks` page, Docker competitor comparison script, clean-PR suite, nightly live-eval CI, 100-item human calibration set, `strivon eval --repo .`, multi-language corpus expansion.
- **Self-Hosting & Packaging (S-040, S-041, S-043–S-049, S-051, S-052, S-066 full):** GitHub App Manifest flow, `node:sqlite` single-container mode, Helm chart, auto-secrets bootstrap, Node 22 engine audit/esbuild bundle, `strivon doctor`, tunnel helper, systemd/SEA binary, migration backup hook, update checker, Terraform modules.
- **BYOK & Cost UX (S-055, S-059–S-064):** Per-repo model overrides UI, Bedrock/Vertex/Azure IAM adapters, automated pricing sync, PR comment cost footer, `--estimate`, gateway presets, custom headers/mTLS.
- **Action & Multi-Git-Host (S-068, S-071, S-075–S-077, S-079–S-083):** Marketplace submission, `pull_request_target` guide, `ScmProvider` extraction, GitLab, Gitea/Forgejo, Bitbucket, Azure DevOps, custom CA bundles for SCM, air-gapped TUI, `/webhooks/:provider` router.
- **Console UI (S-084–S-096):** Memory/Rules manager screen, acceptance/FPR dashboard, spend analytics CSV, trace waterfall, visual policy builder, webhook replay UI, dry-run PR playground, OAuth/OIDC SSO, worker fleet monitor, benchmarks tab, `Cmd+K`, audit export, org switcher.
- **PR UX, Memory, Compliance, Scale (S-098–S-106, S-109, S-111, S-112, S-114–S-117, S-120–S-123, S-126–S-137):** Progress comments, unified `/help` registry, emoji reaction listener, effort badge, collapse low notes, walkthrough table, auto-labels, `/fix`, `/test`, rule mining, curated rule packs, staleness pruning, GitOps sync, rule citations, tone presets, NL checks, ZDR air-gapped mode, retention sweeper, secret managers, RBAC enforcement, webhook IP allowlist, Cosign/SBOM, read-only App preset, `fast-check` fuzzing, Prometheus/OTel export, ETag circuit breaker, parallel bundle execution, streaming verification, `LISTEN/NOTIFY`, DLQ, Docker image slimming, load benchmark.
- **CLI, Integrations, Community & GTM (S-139–S-143, S-145–S-153, S-158–S-165):** npm/Homebrew publish, `strivon init`, TUI watch mode, `krey-yon/strivon-demo` repo, migration converters, `release-please`/`v1.0.0`, MCP server, Slack/Discord/Teams, Linear/Jira, IDE extension, outbound webhooks, Sentry enrichment, `strivon hook install`, cost calculator, Awesome list PRs, OSS design partners, blog post, managed Cloud, demo video, comparison pages.
