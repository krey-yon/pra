# Strivon reliability plan for review, publication and recovery

18 December 2026 · working tree at `61249d0` · proposed engineering work · no implementation or deployment

> **Status update (`main` at `d310405`):** `R0` (`review-reliability-baseline.md`), `R1` (`2062954`, migration `0020`), `R2` (`96b1230`, migration `0021`), and `R4` (`cd09fb9`, migration `0022`) have landed on `main`. Remaining `R3`/`R5`+ work remains planned.

**Start here.** Freeze feature expansion. Fix publication recovery first, hourly admission second, cost accounting and resumability third, check lifecycle fourth, and live evaluation fifth. Finish with a 14-day monitored rollout. Prioritize this plan over the optional code-mode work in [the tool-calling plan](./programmable-tool-calling-plan.md). The two plans share one deadline mechanism, one completion boundary and one eval harness.

**First assignment for an implementing agent** — Complete R0 and R1 only if assigned the first slice. For a full implementation, continue in order. Each R-number is one reviewable change. Start with a failing test, make the smallest change that passes it, run the relevant integration cases, and record evidence before moving on. Never publish to a real PR, trigger paid evals or inject real faults as part of local implementation.

## What was checked

The supplied review reports a Postgres 16 reproduction of blocked slots and hourly starvation. This plan is based on reading the current checkout. The author of this plan did not rerun those reproductions or validate the reported test count. Treat the scenarios as test specifications. The current eval directory contains local changes. Recheck the starting revision and preserve existing work.

| Problem | Current path to inspect | Required outcome |
| --- | --- | --- |
| Frozen repository | `src/runtime/github.ts::json,publish,reconcile`, `src/execution/orchestrator.ts::executeRun,performRun`, `src/execution/store.ts::unknown,claimRun,rejectPublication` | Two uncertain writes cannot starve a third PR. A confirmed rejection releases the PR gate. Uncertainty never authorizes an automatic duplicate. |
| Queue deadlock | `store.ts::claimRun,pendingRunIds,replayRun` and `worker.ts` | With six queued and a limit of five, five first starts can proceed as capacity frees. The sixth gets a definite next eligibility time. |
| Lost cost and repeated work | `orchestrator.ts`, `store.ts::checkBudgetCap`, `src/runtime/generation.ts`, `src/console/queries.ts` | Charge every known billable call once across retries. Track unknown costs visibly. Resume only compatible work. No paid request on a failed budget lookup. |
| Abandoned checks | `github.ts::publishCheckRun`, `src/console/worker-runtime.ts`, orchestrator and all terminal SQL writers | A created check reaches a terminal conclusion on its original ID, or surfaces an actionable delivery failure. |
| Misleading eval scores | `.github/workflows/ci.yml`, `eval/run-eval.ts`, `eval/README.md` | Separate deterministic filter regressions from measured model performance. Report outages and failures alongside quality. |

## R0 — Establish the baseline and test fixtures

1. Read project instructions, `docs/architecture/production/adrs/0002-durable-execution-and-fencing.md`, `migrations/README.md`, `src/db/migrations.ts` and the existing store/worker integration helpers. Use the required Node 24 and npm versions in package.json. Do not bypass engine checks.
2. Run the commands below. Use PostgreSQL 16 and a dedicated test role with CREATE DATABASE. The integration helpers create and remove disposable databases. Never point them at production. If a database is unavailable, implement unit-level cases and mark the PostgreSQL gate unverified. A skipped suite is not evidence of recovery.
3. Build fixtures for one repository with PRs A, B, C, six queued runs, two worker connections, a controllable SCM adapter recording remote writes, a metered fake completion and a crash point immediately before/after each durable boundary. Capture both SQL rows and outbound requests. Use deterministic barriers or controlled timestamps instead of wall-clock sleeps.
4. Reproduce the reported failure paths before changing behavior. Preserve redacted baseline results. Add regressions with the fix they cover. Do not merge an intentionally failing suite.

```sh
git status --short
git rev-parse --short HEAD
node --version
npm --version
rg -n 'claimRun|pendingRunIds|publication_intent|publication_gate|checkBudgetCap|publishCheckRun|completeSimple|offlineCandidates' src eval
npm test -- src/execution/orchestrator.test.ts src/execution/limits-replay.test.ts src/runtime/github.test.ts src/runtime/generation.test.ts
npm run test:integration
```

**Database rules for every slice.** Add the next unused numbered SQL file and register it in `src/db/migrations.ts`. Never edit released migrations or pg-boss tables. Test upgrades from existing rows and empty installs. Use database time, include source host and installation in tenant keys, and preserve owner token, fence and live lease checks. Lock rows in a consistent order. Never hold a transaction open across HTTP or model calls. Coordinate worker drain and upgrade where migration history checks or older worker behavior make mixed versions unsafe. All timing and retry numbers below are proposed starting values.

## R1 — Distinguish rejection from an unknown publication

**Status** — done in `1c1e5b1`; regressions in the adapter, orchestrator, store and worker suites.

**Files** — `src/execution/publication-error.ts`, `contracts.ts`, `orchestrator.ts`, `store.ts`, `src/runtime/github.ts`, related unit and DB tests.

- [x] Keep `PublicationNotSent` exclusively for failures before a mutation. Add a separate typed remote-rejection outcome with bounded reason, operation, status and retry category. Preserve response status at the HTTP boundary before `json` reduces it to `scm_request_failed`. Do not infer safety from an exception message or a generic 4xx range.
- [x] Implement an explicit operation/status allowlist. Start with a confirmed validation rejection of a review carrying an invalid anchor. Test the exact adapter response including the error body shape. Treat ambiguous 422 responses conservatively. Classify authentication, permission and throttling separately only where the response proves the mutation was refused. Include review POST, reply POST, sticky comment POST/PATCH and fenced PR-body PATCH in the test matrix.
- [x] Check success before interpreting remaining-quota headers. A successful creation with zero remaining quota still has an external ID. A missing ID, truncated successful body, 5xx, disconnect, timeout after dispatch or crash before local acknowledgement remains uncertain.
- [x] Add a fenced store transition for definitive rejection. In one transaction lock the run and matching intent, verify publishing/inflight and the expected attempt, record a sanitized rejection, remove only that run's gate and retire the rejected intent. For invalid payload mark failed with a durable reason and terminal timestamp. For revoked permissions hold for intervention. Preserve saved output for inspection. Do not turn an identical invalid payload back into `prepared` indefinitely.
- [x] Bound proven preflight and safely retryable rejections independently of generation attempts. Start with three publish attempts with backoff and a persisted retry time. Honor a longer server retry interval. Revalidate current head and authorization before every permitted new write. If retries exhaust, transition to a visible hold. Never regenerate just to retry delivery.
- [x] Wire the orchestrator catch branch before generic `store.unknown`. Keep an ownership loss side-effect free. A transport exception following a remote success may still lead to reconciliation.

**Acceptance** — Inject two definitive invalid-anchor responses. Assert two terminal failures, zero gates, no repeated invalid writes after worker redelivery and successful admission of C. Separately simulate remote success then response loss. Reconciliation finds the marker, acknowledges once and makes no second publication. A stale lease cannot reject a successor's intent.

## R2 — Bound reconciliation and restore scheduler progress

**Status** — done in `82f23df`; probe scheduling, recovery lane and replay guard covered by DB tests.

**Files** — store, worker, orchestrator, publication contracts, migrations, `src/execution/store.integration.test.ts`, `worker.integration.test.ts`.

1. Separate occupied execution capacity from waiting state. Under the existing repository advisory transaction lock count other live, leased active work only. Idle prepared runs, expired leases and waiting reconciliation cannot occupy generation slots. Treat recovery of existing intents as a separate read-only lane with its own small concurrency limit, initially one per repository. Bound recovery globally and give fresh claims a fair share. Keep PR publication gates independent.
2. Add persisted first-uncertain time, probe count, next probe time and last outcome. Current `unknown` overwrites `uncertain_at` every visit. Preserve the first timestamp with COALESCE. Handle crashes leaving an inflight intent using its creation time. Backfill older rows conservatively. Index the due-work query. Keep a distinct eligibility timestamp for actual backoff. `pendingRunIds` currently advances `schedule_after` 30 seconds as a dispatch reservation. Checking that same timestamp in `claimRun` would reject the job just dispatched.
3. Only recheck the existing marker against the correct destination and bot identity. Keep found, complete-list absent, truncated-list unknown and transport failure distinct. A matching string from another author is insufficient. For mutable PR bodies require reliable attribution or operator resolution. A failed listing never proves absence.
4. Schedule probes after 15 s, 1 min, 5 min, 15 min, then every 30 min with bounded jitter. Clip to a proposed two-hour horizon. Persist each decision before releasing ownership. Enforce eligibility in claim as well as dispatch so pg-boss retries cannot jump backoff. Do not consume generation attempts during recovery.
5. On verified remote success acknowledge and release the gate atomically. At the horizon stop automatic polling, move the run to terminal held with `publication_resolution_required`, retain intent history and emit an alert. Keep the unresolved PR protected from conflicting publication until R3 resolves it. Release all repository execution capacity. A later run waiting on that PR must defer cheaply without repeatedly generating or holding a lease. Surface the blocked PR and next operator action.
6. Protect every replay and approval path in the same release. Existing `replayRun` accepts held runs and deletes intent/gate rows. Reject any unresolved intent before that deletion, including bulk replay. A timeout must never silently grant resend permission. Never ship the timeout hold without this guard.

**Acceptance** — With A and B uncertain and default capacity two, C starts while A/B remain protected. With two live generation leases, C waits. Expired owners cannot mutate. Test an occupied PR gate, queue redelivery before the next probe, repeated failed probes, clock crossing the horizon, and recovery after a worker restart. A and B perform zero repeated writes. C publishes once. Confirm two old stranded intents can be upgraded and resolved.

## R3 — Give operators a safe resolution path

**Files** — `src/console/server.ts` near single/bulk replay, scoped store methods, existing console authorization/integration tests and `docs/architecture/production/worker-runbook.md`. Start with an authenticated operator action and runbook. A new UI is optional.

- [ ] Provide an organization-scoped list showing run, PR, head, operation, age, last probe outcome, attempts and gate owner. Require existing administrative authorization and mutation protections. Bind each action to the expected intent ID and version. Require a reason. Log actor, timestamp and old/new state without credentials or payloads.
- [ ] Support **probe again**, **confirm delivered** after verifying the remote resource, and **abandon without resend**. For abandonment record the residual late-delivery risk, retain an immutable tombstone, retire the gate, block ordinary replay of that unresolved write and warn before a new conflicting publication. Separate any exceptional new publication into an explicit audited operator decision after inspecting the remote PR. Never reuse a marker left by an uncertain write.
- [ ] Recheck lease and intent version transactionally after any remote inspection. Refuse stale operations, cross-tenant access and active publishers. Two operators racing to resolve an intent must produce one state change. Normal cancel must not erase uncertainty.
- [ ] Document triage of existing stuck runs and recovery order. Include a dry inventory, marker verification, resolution, confirmation of released slots/gates and escalation when GitHub is unavailable. No manual DELETE instructions.

**Acceptance** — Test unauthorized, wrong-org, stale-version, duplicate submission and two-operator races. A resolution never performs a review POST. Verified acknowledgement or deliberate abandonment frees the PR gate exactly once. Document the trade-off that an unresolved PR remains protected while unrelated reviews continue.

## R4 — Count starts in the hourly window

**Status** — done in `00e45ce`; six-at-five, races, replay and cross-repo isolation covered by DB tests.

**Files** — `store.ts::claimRun,pendingRunIds,replayRun`, approval/requeue paths, `limits-replay.test.ts`, PostgreSQL integration tests and an additive index migration.

- [ ] Keep the repository advisory lock through eligibility, count and successful claim. Reload candidate state under lock and reject already-owned, terminal or ineligible work before emitting throttle events. Use one database timestamp per decision.
- [ ] For a never-started run count starts for the same source host, installation, owner and repository in the preceding rolling hour. Use `first_started_at` for initial executions. Ignore queued timestamps and current terminal status. Include failed or cancelled work that actually started. Unstarted held/superseded work contributes zero. Zero limit keeps the existing unlimited behavior.
- [ ] Preserve the first start on automatic retry. Existing publication, reconciliation and checkpoint resume do not need a fresh hourly token. Count an explicit replay that begins a fresh execution once. Since replay currently reuses the row, preserve prior starts in an append-only start table keyed by run and execution generation if supporting replays. Seed known first starts once, use that table as the single counting source, and insert the new start in the same transaction as the claim. Never double-count a row plus its history.
- [ ] Index the scoped start timestamp. At capacity defer until the oldest qualifying start expires, with bounded jitter. Handle a reduced limit by locating the start whose expiry actually opens a slot. Do not spend attempts or repeatedly enqueue early. Ensure the pending-job dispatch reservation remains independent.
- [ ] Test a six-run burst with limit five and concurrency two. Finish or release each admitted run to make capacity available. Verify five distinct starts, then one deferred with attempts zero. Advance database fixture timestamps through the boundary and admit the sixth. Repeat with simultaneous claims on multiple connections, a failed run, replay, a queued-old/start-new run, and a different repository.

**Acceptance** — No zero-start deadlock. No oversubscription under races. A full hourly bucket never blocks recovery. Validate query plans against a realistic synthetic history and verify a busy tenant cannot starve another.

## R5 — Account for each model request and enforce spending limits

**Files** — `src/execution/{contracts,store,orchestrator}.ts`, `src/runtime/{generation,pricing,agent-loop,verifier}.ts`, provider routing, `src/console/{worker-runtime,queries}.ts`, migrations and budget tests. Search for `completeSimple`, `fallbackConnections`, `costUsd` and `monthlySpendUsd` across the whole repository before editing.

1. Add a durable call ledger with unique request ID, run ID, execution generation, lease fence, attempt, phase, bundle/turn, organization and repository scope, provider/model, UTC dispatch time, status, usage, price version, reserved amount, actual amount and safe error code. Use fixed-precision money. No prompts, source, completions or tokens containing credentials. Distinguish missing usage from a reported zero.
2. Inject a per-execution metering interface at the actual provider request boundary. Cover main, utility, reflection, repair, diagram and fallback calls. A fresh outbound request gets a fresh ID even if retrying an identical prompt. Retrying persistence of the same outcome reuses its ID. Keep run-local context out of shared provider singletons. Preserve offline mocks and avoid double metering wrapper layers.
3. Before dispatch, resolve trusted budget settings and price, lock the relevant monthly budget scope in a stable order, and compare settled charges plus outstanding reservations plus the proposed conservative maximum against the effective cap. Reserve atomically before network I/O. Preserve the configured repository/organization precedence unless deliberately changed and documented. For fallback policy require an explicitly eligible priced route that passes its own authorization and budget check. No implicit unlimited route.
4. Replace the orchestrator catch returning `allowed: true`. A lookup or reservation failure prevents provider dispatch. Distinguish no configured limit from an unavailable budget service. If a price is unknown under a cap, hold or use a configured conservative ceiling. Record a typed operational reason. If the database itself is unavailable, fail without sending and rely on lease recovery. Budget errors must not block reconciliation or check closure.
5. Persist reported usage immediately on response, including error or malformed responses carrying usage, before parsing model output. Reuse pricing logic and cache-token accounting. Settle the reservation once. A proven pre-dispatch failure releases it. An ambiguous timeout, crash or settlement failure keeps an outstanding charge estimate until reconciled. Never silently convert missing billing information to zero. Allow late settlement for an existing request ID without allowing an expired worker to change run output.
6. Route cap checks, repository/org console totals and exports through the same accounting query. Count calls by UTC billing month across all run statuses. Keep output usage as a display rollup only. For cutover import previously known completed costs once as tagged legacy totals for runs without ledger data. Avoid double counting and label historical failed-call costs unknowable where records are missing.
7. Alert on outstanding reservations past a defined age and settled amounts above estimates. Provide a documented audited reconciliation path. A timeout alone cannot determine the provider invoice.

**Acceptance** — Simulate two calls costing $0.03 and $0.04 followed by a timeout. The ledger shows $0.07 known plus one unresolved reservation even if the run fails. Duplicate settlement leaves totals unchanged. Two workers each requesting $0.08 with $0.10 left cannot both dispatch. Cover data-store failure, unknown pricing, month rollover, fallback and utility requests, late settlement after lease loss and a retry crossing midnight.

## R6 — Resume compatible bundles within one deadline

**Files** — `orchestrator.ts::executeRun,performRun`, `generation.ts::generateReview,runAndAnchorBundle,runRepairTurn`, `agent-loop.ts`, `verifier.ts`, store and checkpoint migration. Reuse deadline work from the companion plan if already implemented.

- [ ] Keep the 120 s parent ceiling initially. Pass an absolute monotonic deadline to every phase. Reserve time for checkpoint writes, final verification and publication. Start with a 90 s generation ceiling clipped by the parent and remaining time. Clamp each model timeout to the smaller of its existing limit and remaining usable time. Do not launch another call when the reserve is exhausted. A renew heartbeat never extends the parent deadline.
- [ ] Persist each validated bundle immediately in a fenced transaction. Key it by run, execution generation, base/head, ordered bundle content digest, packed prompt/context digest, effective policy, model route and schema/prompt version. Include findings, summary, coverage/partial flags, evidence references required for validation and usage record IDs. Keep input secrets and raw transcripts out of checkpoints. Apply output-equivalent retention and access rules.
- [ ] Recompute the bundle plan on resume. Verify current head, permissions, policy and every compatibility key. Reuse only exact matches, in original order. Discard incompatible artifacts. A completed bundle never incurs a second model charge on a compatible resume. If a call completed before its checkpoint was saved, a new request may still be needed. Account for both honestly.
- [ ] Separate a planned yield with durable progress from a failed attempt. The current store increments attempts when output is null and fails after three. Persist a bounded continuation count and overall age limit, for example four progress yields and 30 minutes per logical review. Allow a yield only after a new checkpoint. A no-progress timeout consumes the ordinary retry budget. Do not reset hourly admission or skip monthly checks.
- [ ] Merge bundle results once, execute remaining verification, reapply the evidence gate and save final output before preparing publication. Never publish an incomplete checkpoint as a complete review. Preserve existing prepared output across publish retries. Invalidate checkpoint reuse on explicit fresh replay. Never erase historical spend.

**Acceptance** — In a four-bundle fixture stop after two commits, restart on another worker and observe only bundles three and four generated. Test crashes before and after each checkpoint, changed head, policy/route change, duplicate queue delivery, lease loss and timeout during verification. Assert exactly one eligible publication and ledger totals equal all actual requests. Repeated no-progress work terminates within the configured limits.

## R7 — Persist one check lifecycle per review execution

**Files** — `src/execution/contracts.ts::CheckRunOutcome`, `orchestrator.ts::buildCheckRunOutcome`, store/worker and terminal SQL writers, `src/runtime/github.ts::publishCheckRun`, `src/console/worker-runtime.ts`, migrations and check tests.

1. Record run, execution generation, repository, head, check name, deterministic external correlation ID, remote check ID, delivery mode, desired and observed state, version, retry time, attempts and last error. Enforce one logical check per execution/head. Reuse the ID across retries. A genuine new replay has a new generation.
2. Split creation and update. POST in-progress once with correlation ID, store the returned ID, then PATCH that ID on completion. The existing PATCH loop for extra annotations does not close the original check. Preserve batching. Prevent duplicated annotations on ambiguous retries by verifying delivered batches or omitting uncertain optional annotations while prioritizing terminal closure.
3. Persist desired check state and a durable delivery job in the same transaction as the relevant run transition. Reuse an appropriate outbox pattern or a dedicated pending-check table with fenced workers. Never couple a check failure to resending the review. Handle the race where terminal state is recorded while creation is in flight. A late in-progress job cannot overwrite terminal state.
4. For a lost create response reconcile the app identity, repository, head and external ID before considering another creation. Treat incomplete lookup as unknown. Never blindly POST again. Preserve commit-status fallback for installations lacking Checks permission, with the same context and a terminal status. Do not switch channels on ambiguous network errors. Surface missing permissions.
5. Audit every terminal path, including direct SQL updates outside `performRun`, attempts exhausted, cancellation, approval decline, supersession, failed budget checks, recovered acknowledgement and operator resolution. Persist the computed success outcome before sending the review so reconciliation can close the check without regenerating. Skip dry runs. If no start was ever requested, do not create a stray check solely to close it.

| Run outcome | Proposed check behavior |
| --- | --- |
| Published or reconciled successfully | Use the saved `buildCheckRunOutcome` result on the original ID. |
| Cancelled or superseded | Complete as cancelled with a bounded reason. |
| Policy, budget or unresolved-publication hold | Complete as action_required with a remediation message. Never imply a passed review. |
| Execution exhausted or confirmed invalid publication | Complete as failure, or timed_out for a terminal deadline. |
| Temporary retry | Retain the existing check and ensure a durable follow-up is scheduled. |

6. Use independent bounded retries with backoff and alert on terminal runs with open checks after five minutes. Provide a repair sweep for stranded legacy checks. Link a historic check only when identity is unambiguous. Flag ambiguous matches for manual review. Verify proposed conclusions against the installed adapter types and repository merge policy before rollout.

**Acceptance** — Inspect mocked GitHub request history for one creation and terminal PATCH to the same ID. Exercise every table row, response loss, completion before create acknowledgement, exhausted retries, denied permissions, annotation batching, app restart and successful publication via reconciliation. An outage in check delivery never duplicates model work or review publication.

## R8 — Separate filter tests from model quality

**Files** — `.github/workflows/ci.yml`, new scheduled workflow, `eval/run-eval.ts`, `eval/report.ts`, `eval/regression.ts`, `eval/README.md` and tests. Re-read local eval changes immediately before this slice.

- [ ] Keep `npm run eval:gate` on pull requests. Label it **offline filter and scorer regression** in CI, reports and documentation. Keep offline fixtures and the offline baseline. Ensure offline reports cannot be mistaken for model discovery metrics.
- [ ] Reuse the existing live `--provider`, `--model`, `--epochs`, `--json` and `gateway.generate` path. Prove the actual model input contains no expected findings, offline candidates, scoring labels or answer-bearing fixture metadata. Capture sanitized prompt shapes in tests. Identify whether each case exercises tools, full review or only diff-based generation.
- [ ] Add a trusted default-branch scheduled and manual workflow. Start weekly with an approved provider/model and a small representative case set including clean negatives, multi-file bugs, poor anchors and adversarial inputs. Use a restricted environment secret, read-only repository permissions, no untrusted PR checkout, one concurrent run, a time limit and an enforceable per-run cost ceiling. Do not expose model credentials to the offline CI job.
- [ ] Missing keys, provider outages, partial or degraded reviews, malformed output and zero executed cases must be visible. Never fall back to handwritten candidates. Distinguish availability, quality on completed cases and end-to-end success over all requested cases. Preserve failure counts and denominators. Report precision, recall, false positives on clean cases, missed high-severity defects, p50/p95 latency, cost and unknown-cost count.
- [ ] Archive a sanitized report even on failure. Include commit, dataset hash, resolved model, prompt version, sample size and repeated-run variability. Publish aggregate results to the job summary and access-controlled artifacts. Never publish raw prompts or private code. Establish a separate live baseline after at least three comparable runs. Start advisory. Require human review before changing thresholds or promoting a new baseline.

**Acceptance** — A mocked live model returning zero findings on a positive fixture reduces recall. Wrong findings reduce precision. A failed provider is visible as failed coverage. The live job fails clearly without credentials. Offline CI stays deterministic and credential-free. A scheduled report must show actual provider requests before being called a model benchmark.

## R9 — Cross-system recovery drill and 14-day rollout

Run automated fault injection in disposable infrastructure first. For live observation obtain authorization for the repository and spending envelope. Use a busy opt-in repository with a separate canary installation or shadow queue. Keep injected faults in the canary adapter against a test destination. Never deliberately disrupt contributors' required checks or issue duplicate public comments.

| Period | Activity | Evidence to retain |
| --- | --- | --- |
| Before day 1 | Inventory old intents, overdue checks, queues, current spend and unresolved estimates. Test migrations and rollback on a restored copy. | Redacted before/after counts, migration version, recovery owner and stop switch. |
| Days 1–3 | Observe ordinary traffic. Compare accepted, started, held, prepared, published and reconciled counts by repo and reason. | Queue age, time to first start, lease churn, terminal latency and check closure. |
| Days 4–7 | Reproduce paired 422s, six-at-five admission, delayed marker, missing response after successful write, throttling and GitHub outage. | Actual remote write count, gate age, probe history and progress on unrelated PRs. |
| Days 8–11 | Inject provider timeout after a paid call, worker death between bundles, budget DB outage, competing reservations and lost check-create response. | Call IDs, reserved/settled amounts, checkpoint hits and final remote check IDs. |
| Days 12–14 | Repeat peak bursts with multiple workers, run live evaluation if authorized, reconcile incidents and compare against baseline. | Daily trend, outstanding manual resolutions, availability and quality report, rollout decision. |

**Release gates** — Zero duplicate review writes, unauthorized replays, lost known charges or paid calls on budget lookup failure in the drill. Five first starts from six eligible runs at limit five. No repository blocked solely by idle recovery work. Every uncertain intent reaches confirmation or explicit operator hold by its horizon plus one dispatcher interval. Every terminal check closes within five minutes when GitHub is available, or has a visible retry/alert. No stale worker publishes or replaces output. Do not declare success from elapsed time alone. Repeat missing scenarios synthetically if real traffic is insufficient.

**Rollback** — Stop expanding the canary on any safety breach. Pause new paid generation or affected publication, retain reconciliation and terminal check repair, and preserve intents, reservations, checkpoints and audit history. Do not roll old workers onto an incompatible schema. Use a compatible corrective release, inventory unresolved work and verify remote markers before resuming. Never clear gates in bulk or restore fail-open spending.

## Verification and implementation handoff

Run focused tests after each slice. Before rollout execute the following from a clean test environment with the required Postgres role configured. Inspect the test count and failures, including skipped DB cases. Add any new integration test files to the explicit `test:integration` script and CI selection.

```sh
npm run typecheck
npm run lint
npm run check:runtime
npx vitest run --exclude '**/*.integration.test.ts'
npm run test:integration
npm run eval:gate
git diff --check
git status --short
```

For each slice report the starting revision, reproduced failure, files changed, schema/upgrade impact, assertions passed, skipped checks, rollout risk and next slice. Update the production worker runbook and architecture decisions alongside behavior changes. Keep the local backlog and unrelated working-tree edits untouched. Real provider runs, production deployment and the 14-day observation period are future operational steps.
