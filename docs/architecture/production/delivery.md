# Delivery plan and implementation ledger

Architecture adopted 2026-11-30. Target production architecture is larger than the original PoC. Status must be backed by repository evidence; passing units alone does not make a phase production-ready.

| Phase | Deliverable | Dependencies | Required evidence | Status |
|---|---|---|---|---|
| P0 | Architecture, all-60 traceability, supersessions and competitive quality contract | Source audit | All 60 IDs mapped, N01–N12 mapped, independent architecture documents and HTML linked from hub | Documented |
| P1 | Strict config/secrets, migrations/schema, durable intake/outbox foundation | P0 | No production credential defaults; invalid config fails safely; transaction/replay/schema tests; DB-outage non-202 | Foundation implemented; isolated checks passed |
| P2 | Dispatcher/consumers, durable runs/fences/budgets, real review/describe/ask and reconciled publisher | P1 | Signed event → queue → fake model → acknowledged publish; DB restart, duplicate/crash/concurrent/stale-head/fork cases | Core runtime implemented and tested; remaining release gates below |
| P3 | Hardened admin/bootstrap/login, sessions, org/repo scope, onboarding | P1 | Bootstrap concurrency/CSRF/rate/session/authorization tests; real wizard persistence | Implemented owner/bootstrap/session/onboarding; broader team roles deferred |
| P4 | Provider registry + Copilot/auth/selection/fallback, live console and KPI projections | P2/P3 | Adapter contract suites; scoped live APIs, unavailable-cost behavior; UI e2e and secret isolation | API-key registry, saved connections, live console implemented; OAuth/fallback deferred |
| P5 | Commit-scoped indexing, trusted policy/rules, incremental review, finding lifecycle | P2/P4 | Provenance/force-push/retrieval coverage tests and baseline quality corpus | Planned |
| P6 | Independent verification, feedback, suggestions, security context and measured specialists | P5 | Held-out quality/cost/latency results; sandbox safety and reviewer adjudication | Planned |
| P7 | Install/upgrade, backup/restore, optional telemetry, release artifacts and honest docs | P1–P6 | Fresh-host install + deployed smoke + restore/failure drills; CI release gates | One-command install/domain UI/proxy implemented; release/restore gates remain |
| P8 | Team invites/SSO, CLI/Action/MCP, response language, additional SCM/notifications | Stable P2–P7 contracts | Shared-engine/client contract tests, scoped authorization, per-adapter support evidence | Planned |

## Execution rules

Implement vertical slices inside this repository, not a disconnected replacement. Each slice identifies owned files, integration points and failure modes. Preserve useful tests; add persistence/concurrency/security tests where the change affects them. If a feature is unfinished, leave it unavailable and record the remaining work. Never auto-enable a stub feature because a feature flag exists.

P1 implementation is limited to host configuration/credential references and durable application persistence/intake. Do not report P2 review execution or the product as complete from this foundation. Subsequent phases remain required work under the production objective, not optional cleanup.

## Verification tiers

- Static: TypeScript and lint; migration/catalog/docs structural checks.
- Unit/contract: parsers, safe config errors, secret resolver, routing, state transitions, SDK normalization.
- Database integration: actual PostgreSQL transaction/rollback/replay/lease/checksum/concurrency/restart behavior.
- Deterministic end-to-end: signed webhook with isolated DB/queue, fake model and fake SCM recording acknowledgement. No external credentials/spend.
- UI e2e: real authenticated API, permission boundaries, setup/test/discovery and sample/loading/empty/stale/error states.
- Release/live: isolated deployment, optional credentialed provider smoke, controlled GitHub test repository, restore drill, budgeted quality evaluation.

Unavailable external credentials do not waive deterministic tests. If the environment cannot run PostgreSQL/Docker, state that the DB integration gate remains unverified; do not silently replace it with mocks or call the slice production ready.

## Audited pre-implementation baseline

`src/app/index.ts` discards parsed webhook results; `src/app/worker.ts` has no consumers; `src/db/database.ts` only probes connectivity; coordination helpers use process-local state. These are audited starting conditions, not the target design. The status ledger will record concrete changes and checks as implementation proceeds.

## P1 verification evidence · 2026-11-30

- 378 tests passed across 172 files with TEST_DATABASE_URL enabled; no skipped DB suites or unhandled errors in the final run.
- TypeScript and lint of application/source scripts passed. Repository-wide `npm run lint` still reports two pre-existing unused-function warnings in `docs/design/_gen-architecture-roadmap.mjs` (`vArrow`, `label`); that unrelated design generator was preserved.
- Actual PostgreSQL tests cover concurrent replay, digest/event conflicts, independent SCM host identity, outbox failure rollback, concurrent migrations, schema history mismatch and HTTP non-202 on unavailable persistence.
- Production image built. A separate Compose project with generated temporary secrets successfully ran migration, nonroot startup, `/health`, `/ready`, signed intake and exact replay with one durable command. Restart retained that command and readiness recovered.
- Independent architecture review corrected remote-publication race guarantees, consumer acknowledgement recovery and historical/production acceptance wording. Independent code review's schema-startup issue was fixed and regression tested.
- Architecture HTML local links and all 60 ordered source-plan mappings verified.

P1 does not include queue dispatch/consumers, authorization/onboarding, live model execution or publication. These are explicitly tracked P2 onward. No Greptile parity or production release is claimed. Runtime/migration database-role separation, deploy signing, backup/restore and UI/evaluation gates remain required before release.

## P2 execution milestone · 2026-11-30

Implemented durable outbox dispatch and consumer acknowledgement, idempotent logical runs, fair recovery scheduling, expiring fenced ownership, saved generated output, per-PR publication gates and reconciliation. Worker now registers real inbox/run consumers before readiness and handles bounded shutdown.

`src/runtime` provides real bounded Pi inference for review/describe/ask and GitHub App authentication, current-PR/fork/head/permission checks, base-SHA instructions, changed-line validation, commit-pinned review comments and App-author-verified reconciliation. `/describe` publishes a proposed-description comment rather than risking concurrent human PR-body edits. Live configuration is documented in [worker-runbook.md](worker-runbook.md).

Verification: 439 tests passed across 177 files with actual PostgreSQL/pg-boss enabled; TypeScript and application/scripts lint pass. Store tests include replay, lease loss, attempt caps, fairness, uncertain-gate protection and safe rejection of proven-unsent writes. End-to-end tests cover signed HTTP intake through queue consumption to acknowledged publication, fork/stale-head admission, output reuse and lost-response reconciliation after worker stop. Runtime adapters have 42 offline tests. Both scoped independent reviewers confirmed their findings resolved. No paid/live provider or GitHub writes were performed.

Remaining P2/release gates: durable monetary/ask quotas and configurable route budgets; richer coverage/verification semantics; explicit persisted maintainer approval; cancellation; operator adjudication of unresolved remote writes; controlled live credentialed smoke; deployment/restore/failure drills. Context indexing, fallback/Copilot, auth/UI and quality comparisons remain later phases. The functioning core does not establish production release readiness or competitor parity.

P2 deployment evidence: the actual nonroot Node image ran migrations and pg-boss execution against an isolated PostgreSQL container, producing exactly one acknowledged fake-SCM publication. Native Node import checks and `erasableSyntaxOnly` now prevent test-transpilation from hiding unsupported TypeScript runtime syntax. The final reviewed source passes 439 tests, TypeScript, native runtime imports and source/script lint. No external paid inference or GitHub mutation was performed.

## First-install trial · 2026-11-30

`bash scripts/try-strivon.sh` now builds an isolated trial with Docker only on the host, generates separate secrets, migrates its own labelled database volume, waits for readiness and prints http://localhost:7334 plus VM SSH-tunnel instructions. Repeated execution retains the same credentials and volume. Status/logs/stop and explicit reset --yes operate only on ownership-checked trial resources.

Historical trial baseline: the initial welcome/status page has since been replaced by the real account/onboarding/console implementation described below.

Validation: actual trial startup, schema readiness, headless browser render with live Ready indicator, repeat-install credential/volume preservation, Bash syntax/help checks and reset/collision/symlink safety tests. The trial was intentionally left running for user inspection. [Trial guide](../../try-strivon.md).

## Self-hosted UI and configuration milestone · 2026-11-30

The first-account claim, owner login/session, encrypted GitHub/model configuration, tested repository selection and live console are implemented. Settings now provides 17 native API-key providers plus custom, multiple encrypted saved connections and an active model, primary/alias domains with DNS checking, and persistent allowed-host/TLS authorization. The production installer exposes its selected port and starts the bundled Caddy proxy; trials remain loopback-only. Landing-page owl, Geist fonts and Vitrum assets carry into the admin UI. Provider editing uses a native modal drawer; review/finding filters persist in the URL, and dashboard charts read scoped PostgreSQL aggregates.

The actual Docker trial builds, migrates and starts successfully while retaining credentials/data. The actual Caddy image validates the on-demand HTTPS configuration. Chrome tests use real accounts/PostgreSQL plus isolated GitHub/model fixtures and cover onboarding, reload/login, saved-provider activation, domains, filters and 375/768/1440px layouts. Full local results and remaining live/release gates are in [readiness](../../readiness.md). No live GitHub publication, paid model test or public ACME issuance is claimed. Historical tests/counts above describe their original milestones.
