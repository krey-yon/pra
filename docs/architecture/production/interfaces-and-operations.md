# Product, API and operations contracts

## Operator console

Keep the existing warm-paper/copper visual system and reuse actual site tokens. Navigation: Dashboard, Pull requests, Findings, Repositories, Activity, Settings. Organization/member controls appear when collaboration is enabled. A feature is absent or explicitly unavailable until backed by an authorized API; no simulated success flows in the production console.

Dashboard answers volume, completion, findings, time and measured model usage. Filters share `[from,to)`, timezone, organization, repository, provider, model and command semantics with drill-downs. Distinguish logical runs, unique PRs, model attempts, check conclusion and publication outcome. Missing usage/price means unavailable; no samples means latency/ratio unavailable. Errors never become zeros. Sample fixtures remain a separate preview mode. Refresh has as-of/last-success/stale/error metadata.

Findings expose severity, evidence, head/commit, verification, disposition and GitHub links. Runs show stage timeline, coverage, actual model and fallback reasons, partial publication and recovery status. Repository settings expose trusted config provenance, pause/resume and index freshness. Settings separates GitHub installation, provider connections/models, credentials, policy, identity and host-only read-only guidance.

## Proposed API surface

All `/api/v1` routes require authenticated, scoped authorization except bootstrap/login endpoints; existing `/webhooks`, `/health` and `/ready` remain explicitly public with their own trust contracts. During migration old proposed `/admin/api` paths are translated once at the router; do not implement two services.

| Route | Contract |
|---|---|
| POST /api/v1/bootstrap | One-time host token, atomic admin creation, rate limited |
| POST /api/v1/sessions; DELETE current session | Validated login, CSRF/session rotation/revocation |
| GET /api/v1/runs; GET /runs/:id | Scoped list/detail, stable cursor pagination, stage and coverage |
| POST /api/v1/runs; POST /runs/:id/cancel | Validated manual command; idempotency key and authorization |
| GET /api/v1/findings | Same filters/authorization as drill-down origin |
| GET/PATCH /api/v1/repositories/:id | Versioned settings, If-Match/optimistic concurrency, pause policy |
| GET /api/v1/providers; GET /connections | Registry support evidence + masked connection metadata |
| POST/PATCH /api/v1/connections; POST /:id/test | Write-only secrets, host endpoint policy, bounded probe budget |
| POST /api/v1/connections/:id/auth/start; GET auth status | Expiring OAuth flow bound to actor/connection; no token in URL |
| GET /api/v1/connections/:id/models | Credential-aware available models, mode and metadata freshness |
| GET /api/v1/analytics/kpis | Durable aggregates, coverage and asOf, consistent time boundaries |
| GET /api/v1/activity | Safe events only; no raw prompts/keys |
| POST /api/v1/feedback | Authorized dispositions/proposed rule inputs with audit source |

Version DTOs and validate inputs at boundary. Standard safe problem response: stable code, safe message, correlation ID and retryable flag; field errors contain names, not secret values. Rate-limit expensive tests/reviews. Use bounded page size and lookback. Long operations return 202 with durable run ID/location. Streaming updates may use SSE after polling works; resume cursors follow committed events and authorization.

Keyboard operation, labelled controls, semantic tables, visible focus, contrast, text severity/status, reduced motion and narrow-screen overflow are acceptance requirements. Error recovery and empty states are product behavior, not finishing polish.

## Shared clients

CLI, GitHub Action and future MCP invoke the same application commands/API and configuration policy. They do not create separate review engines. Local CLI runs use the same review/context/model ports with a local read-only workspace; publication is an explicit separate capability. Machine-readable JSON output has a versioned schema and meaningful exit codes. Action credentials are minimal and never printed.

GitHub is the first shipping SCM. Define a narrow SCM boundary around existing read/write surfaces now; GitLab/Bitbucket are later adapters after GitHub contract tests, not promised launch features. Host restart/TLS/ACME/DB operations remain in Coolify/Compose/operator tools; the application receives no Docker socket. Notification sinks are optional future adapters with separate secrets; not required for review quality.

## Deployment and release

Single-host baseline: reverse proxy (operator controlled), web, worker and PostgreSQL. Optional artifact volume, index worker and telemetry collector. No mandatory Strivon SaaS control plane, external vault or hosted inference. Document egress to configured SCM/model endpoints and artifact/registry sources; choosing a remote model sends allowed context there, even on self-hosted Strivon.

Use one versioned nonroot image with role-specific entrypoints, immutable lockfile, minimal runtime packages (including git if workspace adapter requires it), read-only config and explicit writable temp/artifact directories. Database password and encryption key are external secrets, never Compose defaults. Loopback exposure by default; configure public HTTPS URL and trusted proxy explicitly.

Release process: schema backup → reviewed forward migration → deploy compatible web/worker images → readiness/smoke → drain old workers. Use expand/contract migrations for live upgrades; no destructive down-migration as routine rollback. Failed migration leaves version unchanged and startup fails. Graceful SIGTERM stops admissions/claims, drains within deadline, aborts cancellable calls and lets leases recover safely.

## Reliability targets and evidence

Provisional engineering targets to validate in a stated reference environment: webhook acceptance p95 under 1 second excluding outages, bounded payload size and under provider webhook timeout; no acknowledged lost delivery in crash tests; no duplicated logical runs in replay/concurrency tests. Model review latency is workload/provider-dependent: report p50/p95 by PR-size/provider rather than promise universal three-minute completion. Queue age and run deadlines are visible.

Health = process liveness. Readiness = DB connectivity, compatible schema and required role initialization; worker readiness follows queue/consumer registration. Metrics include delivery accepted/duplicate/rejected, outbox backlog/age, job stages/retries, model latency/error/usage, publish uncertain state and index coverage. Bound metric label cardinality; no PR IDs or paths in metric labels. Keep detailed IDs in logs/traces. OTel is an optional exporter; dashboard truth remains persisted application records. Version evolving GenAI conventions. [Official OpenTelemetry GenAI specification](https://github.com/open-telemetry/semantic-conventions-genai)

Before a production release run DB integration, signed-webhook-to-published-comment deterministic smoke, restart/concurrency/failure-injection checks, permission/secret tests, dashboard e2e and deployment/restore drill. Optional live provider/SCM smoke requires test credentials and a spend ceiling. Publish exact support matrix and limitations alongside release artifacts.
