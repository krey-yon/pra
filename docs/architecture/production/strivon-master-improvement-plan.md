# Strivon master improvement plan

18 December 2026 · baseline `61249d0` plus local edits · implementation guide, not a release record

> **Status update (`main` at `d310405`):** `R0`/`R1`/`R2`/`R4` (`2062954`–`cd09fb9`, migrations `0020`–`0022`), `T01`–`T05` direct-tool hardening & context cap (`13e22f8`), `F1`–`F2` finding observations vs publications & explicit `/dismiss` (`3da8092`), and eval harness v2 hardening (`d310405`) have landed on `main`. Later phases remain planned.

**Start with R0, then F1.** The first product fix is to stop losing open findings. Work in the order below. Every task has a stable ID. This file incorporates the recovery and tool plans so the implementer can work from one document. The order and integration rules here supersede the older plans. No implementation, live experiment or deployment is implied by this document.

## Copy this assignment into an implementation session

> Read the master plan's operating rules and the first incomplete task in the execution order. Check the current source and earlier work. Name the task and its acceptance test. Reproduce the problem with a targeted test, implement that task only, then run the focused tests, typecheck and diff checks. Show the failing and passing evidence, risks and next task. If the feature already exists, test every acceptance condition and implement only the missing behavior. Keep unrelated edits intact. Never weaken a test to obtain a pass. Leave a precise handoff if blocked.

For an assignment covering the entire plan, repeat that loop without pausing between successful tasks. Treat a task as a small change set, not permission to push, deploy, spend money, post reviews or create remote PRs. Use disposable systems for integration work. Keep locally supplied instructions and backlog out of commits.

## Execution order and issue index

The numbers in the issue column refer to the 25-item review and the two additional findings. R1–R9 cover the earlier five reliability findings. T01–T11 cover the 18 tool proposals, including deferred items. These identifiers are independent of the local product backlog.

| Order | Task | Outcome | Issues |
| --- | --- | --- | --- |
| 01 | R0 | Reproducible baseline and database fixtures | All |
| 02 | F1 | Preserve open findings, stop unsafe resolution | 1, 3, 26 |
| 03 | F2 | Explicit scoped feedback and safe memory changes | 4, 19 |
| 04 | F3 | Persist observations and compute a complete verdict | 1, 2, 3, 27 |
| 05 | F4 | Honest verification and required-check behavior | 5, 6, 27 |
| 06 | R1 | Distinguish delivery rejection from uncertainty | Recovery 1 |
| 07 | R2 | Bound recovery and free unrelated capacity | Recovery 1 |
| 08 | R3 | Operator resolution and replay protection | Recovery 1 |
| 09 | R4 | Hourly starts and fair admission | Recovery 2 |
| 10 | C1 | Ready events and authorized cancellation | 9, 15 |
| 11 | S1 | Session invalidation and recovery credential retirement | 23, 24 |
| 12 | S2 | Proxy-aware rate limiting | 22 |
| 13 | S3 | Membership lifecycle and access revocation | 25 |
| 14 | R5 | Per-request accounting and atomic reservations | 20, 21, recovery 3 |
| 15 | C2 | Head-aware coverage and safe incremental diffs | 10, 11, 12 |
| 16 | R6 | Bounded resumable generation | Recovery 3 |
| 17 | R7 | One durable check lifecycle | Recovery 4 |
| 18 | C3 | Policy-controlled skips and suppressions | 7, 8 |
| 19 | C4 | CLI and Action verdict parity | 14, 18, 27 |
| 20 | C5 | Parent comment lookup and real log tails | 13, 16 |
| 21 | T01 | Verify existing tool transcript fix | Tool 1 |
| 22 | T02 | Registry, validation and host permissions | Tools 3, 8 |
| 23 | T03 | Gateway outcomes and parity | Tools 6, 18 |
| 24 | T04 | Deadlines, request and scan budgets | Tools 2, 7, 13 |
| 25 | C6 | Search precision and source diversity | 17 |
| 26 | T05 | Untrusted outputs and hard context cap | Tools 4, 5 |
| 27 | T06 | Delivered evidence capture | Tool 9 |
| 28 | T07 | Evidence enforcement | Tool 9 |
| 29 | F5 | Positive fix confirmation and thread synchronization | 3, 26 |
| 30 | T08 | Continuation and property tests | Tools 10, 14 |
| 31 | T09 | Redacted audit | Tool 11 |
| 32 | R8 | Live quality measurement separate from offline scoring | Recovery 5 |
| 33 | G1 | End-to-end correctness and upgrade gate | All |
| 34 | R9 | Fourteen-day controlled rollout | All |
| 35 | T10 | Optional capability-isolated code mode | Tool 12 |
| 36 | T11 | Paired evaluation and enablement decision | Tool 12 |

**Release order.** F1–F4 are the verdict milestone. Ship R1–R3 together if expiring an uncertain intent requires the operator interface. S1–S3 do not depend on the scheduler and can be expedited for exposed installations. Keep experimental code mode off through R9. The core release ends at R9. Deferred integrations have separate entry criteria at the end.

## Operating rules for every task

1. Read `AGENTS.md` and the current git diff, including untracked tests. At planning time `src/runtime/agent-loop.ts` and `src/runtime/agent-loop.test.ts` already contained local pairing work, and the eval tree was changing. Do not assume those changes are committed, passing, or safe to replace. Use current symbols over old line numbers. If two tasks touch the same function, extend the existing implementation.
2. Before coding, write down one input, its current outcome and its required outcome. Test public behavior with the real function. Mock only external boundaries. Confirm the new test fails for the intended reason. If it already passes, look for missing integration coverage and record the evidence. Run the smallest relevant suite first. Vitest here can pass with zero matching tests.
3. Keep one task per diff where practical. For broad database tasks split work into schema and read compatibility, transactional writes, runtime route, then failure tests. Each part must typecheck. No destructive migration, hardcoded secrets, ad hoc production SQL, unscoped queries, global mutable review state or live fault injection.
4. Reuse npm, package-lock.json, explicit TypeScript ESM imports and existing adapters. Match the package engines and CI. Preserve `maxRetries: 0` for provider calls. Do not hide failures with casts, skipped tests, broad catches, deleted assertions or baseline changes.
5. For UI work follow the current repository Astryx workflow on existing screens. Run `npx astryx build "<task>"`, inspect components before use, keep the existing layout, verify access states, run the build and `npx astryx doctor --built <actual-output-dir>`. Determine the output from the Vite config. No console redesign is needed.
6. For each task run the named tests with `npm test -- <exact-files>`, `npm run typecheck`, `git diff --check` and `git status --short`. Add the relevant PostgreSQL tests whenever SQL or worker behavior changes. New integration files must be included in the explicit npm and CI selection. Run all milestone checks listed near the end before releasing.
7. Track progress in the handoff below. A skipped integration test is unverified. If one task is blocked, continue independent tasks within the assignment. Do not activate dependent behavior on unverified assumptions.

### Handoff format

```text
Task ID and status (unstarted / in progress / blocked / verified)
Starting revision and pre-existing edits
Reproduction input and observed failure
Changed files and migration number, if any
Commands, passed/failed/skipped counts and evidence
Unverified behavior, rollback and deployment requirements
Next task ID or exact blocked assertion
```

### Integration decisions that prevent duplicate work

- **One review has four distinct outputs.** Observations describe detected issues. Active state describes unresolved issues across runs. The publication list contains new comments safe to post at the current head. The verdict uses the full active state plus coverage and verification. Never reconstruct one from the number of comments.
- **Three kinds of evidence.** A delivered line permits citation. A verified observation supports a current claim. A positive fixed-code check supports resolution. Seeing the line alone cannot establish that a bug was fixed. Historical blockers can remain in an aggregate verdict without being reprinted as fresh line claims.
- **One canonical decision function.** F3 owns the pure outcome. F4 owns verification policy. R7 delivers that outcome. C4 translates it for CLI. T07 filters new observations before state reconciliation. F5 adds resolution proof. R7 must never recalculate from a reduced comment list.
- **One execution identity.** Use run ID plus a logical generation for deliberate replay. Reuse it across automatic retries and checkpoints. Add the attempt and fence for individual worker ownership. R4, R5, R6, R7 and T09 reuse these fields. Avoid counting a resumed generation twice.
- **One deadline and one accounting boundary.** R5 meters actual provider requests. R6 owns the generation deadline. T04 extends that deadline to tools. R8 and T11 share the live harness. Never add a second wrapper that charges the same call or restarts a deadline.
- **One migration chain.** Follow `migrations/README.md`. Treat existing SQL through 0019 as released. Inspect the manifest for newer entries. Use the next available number and new index names. Prefer additive tables with constrained scope and versioned rows. Test existing rows, duplicate delivery and rollback to compatible behavior. Do not silently reclassify old findings as fixed, closed reviews as covered, or unknown costs as zero.
- **Policy proposals.** The timeouts, thresholds, exit code 3 and enforcement modes in this document are starting choices. Preserve explicit trusted configuration and label changed defaults in release notes. Never enable code execution, live billing or public posting as a side effect of a migration.

## R0 — Establish the baseline and test fixtures

The supplied scheduler reproductions and previous function-level tests are leads. Run the current suites yourself before reporting results. R0 prepares fixtures for the later tasks. It does not require fixing every defect up front.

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

## F1 — Stop the disappearing-finding loop

**Read** `src/runtime/verifier.ts::filterFindings`, `generation.ts::generateReview`, `memory.ts::recordReview`, `src/execution/orchestrator.ts::performRun`, `src/cli/review.ts`. **Test** `src/runtime/{verifier,memory,generation}.test.ts` and `src/execution/orchestrator.test.ts`.

1. Create a high-confidence high-severity fixture in `a.ts` at line 10. Compute its fingerprint with the existing helper. Supply an open memory row and matching prior bot comment. Run the candidate through both full and incremental review. Show that the current filter loses it. Test exact fingerprint, shifted line and repeated text in a different file.
2. Split finding eligibility from repeat-comment suppression. A remembered open finding or overlapping bot comment must not erase an observation. Use explicit human dispositions and policy as distinct classifications. Preserve current-run duplicate removal only for the same logical occurrence. Scope content keys by file identity and rule. Never merge two distinct callers solely because their line text matches.
3. Introduce a small publication selector after verification. Suppress another inline notification when the same issue already has a linked comment. Keep observation counts and identity for memory and verdict calculation. A failed or absent publication link must not pretend the issue was notified. Preserve existing new-comment limits after ranking.
4. Remove automatic resolution based on an eight-line neighborhood or missing content hash in a partial patch. An unmatched open finding stays open. Disable automatic remote thread closure from these heuristics. F5 restores narrowly scoped resolution. Ensure unrelated feedback, describe, dry-run or CLI operations cannot mutate production state accidentally.
5. Test line 10 rediscovered, same-file line 11 edited, line 300 edited, unchanged file omitted, renamed path, empty review, truncated diff and downgraded verification. Include a genuine dismissal and two copies of identical code under different paths.

**Pass** — Two full reviews can yield two detections, one open issue and one remote notification. An unrelated change produces zero automatic resolutions. Do not advertise a complete verdict until F3 handles historical blockers.

## F2 — Make memory changes intentional

**Read** `src/runtime/memory.ts::parseLearningIntent,applyFeedback,syncReviewThread`, `src/execution/admission.ts`, `worker.ts`, `orchestrator.ts` and GitHub comment parsers. **Test** memory, admission, worker and feedback suites.

- [ ] First run the strings “This is not intentional, fixing now” and “I don't think this is a false positive”. Both must result in no state mutation. Include quoted comments, code fences, questions, bot replies and an explicit authorized command as controls.
- [ ] Replace broad conversational dismissal matching with explicit whole-message commands on the target thread, for example `/dismiss false_positive` or `/dismiss wontfix <reason>`. Wire parsing through admission, permission checks and feedback. Preserve plain conversation as conversation. Require a trusted authorized actor and exact linked thread/comment or explicit scoped finding ID. Eliminate nearest-line fallback for destructive changes.
- [ ] A thread's conversation state is separate from the underlying finding. Store human resolve/reopen events with actor, source event and time. Ignore bot echoes and duplicate or stale events. Never let a bare thread event override an explicit disposition without the configured authorization. Preserve previously recorded reasons.
- [ ] Replace substring bulk deactivation in `/forget` with a scoped rule ID or one exact normalized match. Ambiguous input lists bounded safe IDs and makes no change. Keep a reversible deactivation record with actor, previous state and timestamp. Validate authorization again at write time. Update documented commands and help.
- [ ] Test `/forget use` against three matching rules, duplicate delivery, wrong repository, unlinked reply, read-only actor, exact match and rollback. Existing broad commands must not silently disable multiple records.

**Pass** — Neither negated example changes memory. Every disposition identifies one authorized actor and one durable finding. No arbitrary reply can dismiss an unrelated finding.

## F3 — Make the active finding set authoritative

**Read** migrations 0005, 0007, 0008 and 0009, `src/execution/{contracts,store,orchestrator}.ts`, `src/runtime/{memory,generation,merge-signal,comment-renderer}.ts` and `src/console/worker-runtime.ts`. **Add** a pure verdict module under `src/runtime/`, its unit tests and a database lifecycle integration suite.

1. **Separate storage from prompt memory.** Extend existing `pr_finding_memory` with stable identity, confidence when known, last observed head, last checked head, recheck status and a revision for concurrent updates. Add an observation/history table keyed by scoped finding ID, logical execution and event identity. Reuse status values where possible. An open issue awaiting recheck stays open. Backfill only known facts. Keep the original detection head available.
2. **Avoid collisions.** Inspect the current unique fingerprint constraint before adding new identity keys. A body fingerprint alone can collapse distinct occurrences. Preserve IDs across verified renames and line movement. Use unambiguous mapping or carry the old issue for recheck. Treat identical code in separate functions as distinct. Add an upgrade fixture with repeated bodies.
3. **Load complete state.** Keep the current 40-row prompt limit and 250-row memory read out of verdict logic. Use a separate scoped indexed query for active state, with deterministic pagination or database aggregation. Include both inline and file-level findings. Failure to read required state means an incomplete review. Never substitute an empty successful load.
4. **Compute one projected state.** Given prior active rows, eligible observations, valid dispositions, coverage, verification and trusted policy, return active, new, repeated, pending recheck, confirmed resolved, dismissed, suppressed and blocking counts with IDs. Apply limits to displayed comments only. Preserve existing severity/confidence thresholds. Never let unknown legacy confidence silently downgrade a known blocker. Distinguish an unsupported new claim from an older unresolved issue.
5. **Make persistence crash-safe.** Stage the projection and publication list with versioned prepared output under the current lease. Record a scoped revision. Before publication, serialize by PR gate and recheck head, permissions and revision. Recompute if feedback changed. Commit observations, durable verdict and check-delivery intent atomically with acknowledged publication, including the reconciliation-found branch. Make duplicate acknowledgement a no-op. If feedback arrived in flight, merge by revision and schedule a corrected verdict. Do not overwrite human decisions. Keep an unresolved attempt visible while acknowledgement is pending.
6. **Connect all outputs.** The current post-acknowledgement memory call swallows errors. Move critical state out of that best-effort path. Use a shared transaction-capable store operation. Render review counts, merge recommendation, console and check from the same decision. Use current-head eligible comments only for GitHub inline posting. Do not fabricate old line anchors. Keep CLI explicitly stateless when no memory is configured.
7. **Test** a 301-row active set with the only blocker beyond 250, out-of-diff high severity, an unrelated incremental push, repeated same-head full review, feedback while publishing, stale worker, failed transaction and crash after the remote write. Validate both acknowledgement routes.

**Pass** — With a high threshold and one unresolved high finding, an unrelated push produces failure even when zero new comments are due. One high file annotation also blocks. No duplicate records or comments after recovery. No partial storage read can create a clean verdict.

## F4 — Publish honest verdicts when verification is incomplete

**Edit** the F3 verdict module, `src/runtime/{verifier,generation,repo-policy,comment-renderer,merge-signal}.ts`, `src/execution/orchestrator.ts::buildCheckRunOutcome` and related tests.

- [ ] Resolve policy once from trusted settings. Preserve an explicitly selected `fail_on: none` as advisory. Do not silently switch existing deployments to blocking. Document recommended balanced settings using a high severity threshold and configured confidence. Strict mode requires complete evidence and verification. Use existing policy primitives where sufficient.
- [ ] Preserve the difference between verification disabled, no candidates, verified, unreviewed candidate, malformed decisions, timeout and provider outage. Validate per-candidate decision indices, missing decisions and duplicates. Treat an incomplete verifier response as degraded. Never label an unverified claim confirmed. Withhold unsupported fresh inline findings and expose a bounded pending count and recovery reason.
- [ ] Use the table below for decision precedence. Partial reviews must not resolve prior findings. A configured required review must explicitly block when its completeness requirement fails. Never assume a neutral check prevents merging. R7 handles actual transport.
- [ ] Test the same input through check, comment and merge signal. Assert the model-written summary cannot override computed status. Cover advisory behavior, strict partial review, offline/disabled verifier, malformed JSON after repair, high annotation and degraded verification with a pre-existing blocker.

| First applicable condition | Required meaning |
| --- | --- |
| Active policy blocker or failed hygiene gate | Failure with reason, even if coverage is partial |
| Required evidence, state, coverage or verification missing | Incomplete and blocking under strict enforcement |
| Advisory review incomplete | Visible incomplete result with limitations, no clean statement |
| Complete and advisory issues remain | Advisory result with unresolved counts |
| Complete with zero unresolved issues | Clean result eligible for success |

**Pass** — A timed-out critic cannot turn an unresolved blocker into a pass. An advisory result visibly differs from a clean review. Existing users see documented policy changes.

## R1 — Distinguish rejection from an unknown publication

**Files** — `src/execution/publication-error.ts`, `contracts.ts`, `orchestrator.ts`, `store.ts`, `src/runtime/github.ts`, related unit and DB tests.

- [ ] Keep `PublicationNotSent` exclusively for failures before a mutation. Add a separate typed remote-rejection outcome with bounded reason, operation, status and retry category. Preserve response status at the HTTP boundary before `json` reduces it to `scm_request_failed`. Do not infer safety from an exception message or a generic 4xx range.
- [ ] Implement an explicit operation/status allowlist. Start with a confirmed validation rejection of a review carrying an invalid anchor. Test the exact adapter response including the error body shape. Treat ambiguous 422 responses conservatively. Classify authentication, permission and throttling separately only where the response proves the mutation was refused. Include review POST, reply POST, sticky comment POST/PATCH and fenced PR-body PATCH in the test matrix.
- [ ] Check success before interpreting remaining-quota headers. A successful creation with zero remaining quota still has an external ID. A missing ID, truncated successful body, 5xx, disconnect, timeout after dispatch or crash before local acknowledgement remains uncertain.
- [ ] Add a fenced store transition for definitive rejection. In one transaction lock the run and matching intent, verify publishing/inflight and the expected attempt, record a sanitized rejection, remove only that run's gate and retire the rejected intent. For invalid payload mark failed with a durable reason and terminal timestamp. For revoked permissions hold for intervention. Preserve saved output for inspection. Do not turn an identical invalid payload back into `prepared` indefinitely.
- [ ] Bound proven preflight and safely retryable rejections independently of generation attempts. Start with three publish attempts with backoff and a persisted retry time. Honor a longer server retry interval. Revalidate current head and authorization before every permitted new write. If retries exhaust, transition to a visible hold. Never regenerate just to retry delivery.
- [ ] Wire the orchestrator catch branch before generic `store.unknown`. Keep an ownership loss side-effect free. A transport exception following a remote success may still lead to reconciliation.

**Acceptance** — Inject two definitive invalid-anchor responses. Assert two terminal failures, zero gates, no repeated invalid writes after worker redelivery and successful admission of C. Separately simulate remote success then response loss. Reconciliation finds the marker, acknowledges once and makes no second publication. A stale lease cannot reject a successor's intent.

## R2 — Bound reconciliation and restore scheduler progress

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

**Files** — `store.ts::claimRun,pendingRunIds,replayRun`, approval/requeue paths, `limits-replay.test.ts`, PostgreSQL integration tests and an additive index migration.

- [ ] Keep the repository advisory lock through eligibility, count and successful claim. Reload candidate state under lock and reject already-owned, terminal or ineligible work before emitting throttle events. Use one database timestamp per decision.
- [ ] For a never-started run count starts for the same source host, installation, owner and repository in the preceding rolling hour. Use `first_started_at` for initial executions. Ignore queued timestamps and current terminal status. Include failed or cancelled work that actually started. Unstarted held/superseded work contributes zero. Zero limit keeps the existing unlimited behavior.
- [ ] Preserve the first start on automatic retry. Existing publication, reconciliation and checkpoint resume do not need a fresh hourly token. Count an explicit replay that begins a fresh execution once. Since replay currently reuses the row, preserve prior starts in an append-only start table keyed by run and execution generation if supporting replays. Seed known first starts once, use that table as the single counting source, and insert the new start in the same transaction as the claim. Never double-count a row plus its history.
- [ ] Index the scoped start timestamp. At capacity defer until the oldest qualifying start expires, with bounded jitter. Handle a reduced limit by locating the start whose expiry actually opens a slot. Do not spend attempts or repeatedly enqueue early. Ensure the pending-job dispatch reservation remains independent.
- [ ] Test a six-run burst with limit five and concurrency two. Finish or release each admitted run to make capacity available. Verify five distinct starts, then one deferred with attempts zero. Advance database fixture timestamps through the boundary and admit the sixth. Repeat with simultaneous claims on multiple connections, a failed run, replay, a queued-old/start-new run, and a different repository.

**Acceptance** — No zero-start deadlock. No oversubscription under races. A full hourly bucket never blocks recovery. Validate query plans against a realistic synthetic history and verify a busy tenant cannot starve another.

## C1 — Admit ready PRs and make cancellation available under load

**Files** — `src/github/parse/parse-pull-request.ts`, `src/execution/{admission,store,worker,orchestrator}.ts`, webhook, admission and worker integration tests.

- [ ] Feed a draft opened event followed by `ready_for_review` with identical head. Verify the parser preserves action and draft state. Admit a non-draft ready event under automatic review policy. Preserve manual mode, bot, fork, permission and closed-PR protections. Decide explicitly whether automatic describe should run. Default to review only for this new event.
- [ ] Keep delivery idempotency. Existing automatic keys use command and head. Test a previous same-head run held after a draft race and a successful run already covering that head. Re-evaluate only a draft-related hold that is now eligible. Never bypass an approval hold or schedule duplicate publications because of repeated ready events.
- [ ] Recognize `reviewMode === "cancel"` on a trusted parsed command. It is represented as an ask command. Do not exempt arbitrary ask text. Route it through a bounded control path independent of generation slots, hourly admissions, review budget and model calls. Check actor identity, exact PR scope and authorization before cancellation. Avoid the expensive review snapshot where possible.
- [ ] Cancel eligible queued/running/prepared rows transactionally and invalidate their leases. Do not erase publishing or uncertain intents. Report those separately. Ensure a delayed acknowledgement comment cannot block the cancellation itself. R7 closes affected checks.

**Pass** — Repeated ready delivery schedules one eligible review. With both generation slots busy and the hour exhausted, an authorized cancel takes effect without any model call. A stale worker cannot save or publish. Unauthorized cancellation changes zero rows.

## S1 — Revoke stale sessions and separate setup from recovery

**Files** — `src/console/{auth,server}.ts`, `src/console/ui/` account/setup routes and API clients, `scripts/init-secrets.mjs`, `scripts/install.sh`, configuration, migration manifest and operations guide. **Test** `auth-session.test.ts`, `identity.integration.test.ts` and `server.integration.test.ts`.

1. Log in twice as one disposable user. Change the password in the first session. Test both old cookies against a protected endpoint, including the session refresh path. Check another user's session remains valid. Current ordinary password changes and bootstrap resets have different revocation behavior.
2. Revalidate current credentials against the expected password version at commit time. Atomically change the password, advance a credential version or revoke all sessions, invalidate outstanding recovery grants and audit. Protect against a login that verified the previous hash before rotation but attempts session creation afterwards. Require sign-in again or issue one fresh session after invalidation. Update UI and cookie behavior accordingly.
3. Provide a documented replacement recovery path before disabling the old one. Prefer a deployment-admin command issuing a short-lived, single-use owner recovery grant for the intended installation/account. Store a digest, purpose, expiry and consumption state. Use existing secret handling. Never include raw recovery credentials in audit logs, URLs, diagnostics or provider context. Verify authenticated administrative access separately from the lost owner password.
4. Close setup authority after first owner registration. Remove the long-lived bootstrap secret from the normal password reset path. Keep restart and upgrade behavior stable for initialized installations. Update configuration validation, the installer, reset form, help text and runbook in the same release. Document safe recovery for a locked-out owner and retirement of old setup secrets.
5. Test concurrent grant consumption, expired and wrong-account grants, old bootstrap rejection after setup, initial setup, recovery after restart, failed transactions and migration of an existing owner. Preserve rate limiting and generic errors. Keep all tests on disposable accounts.

**Pass** — Old cookies cannot access protected endpoints after either password change or recovery. One grant works once. Completing setup cannot leave a reusable owner reset credential.

## S2 — Make authentication limits work behind bundled Caddy

**Files** — `config/Caddyfile`, `docker-compose.yml`, `src/console/server.ts`, `src/console/auth.ts::rate`, configuration and network tests.

- [ ] Model direct deployments, bundled Caddy and explicitly configured upstream proxies. Inspect actual socket addresses and forwarded headers with synthetic requests. The current rate key uses scope and direct peer before credentials are checked, so successful attempts can also deplete a shared bucket.
- [ ] Centralize client-address resolution for login, setup, invitations, reset and password changes. Trust forwarding metadata only from an explicitly trusted immediate proxy that sanitizes the header. Use a dedicated internal network or equivalent restricted ingress. Ignore forwarded values from direct clients. Parse bounded chains consistently and normalize IPv4/IPv6 forms. Fall back safely on invalid input.
- [ ] Separate per-client burst controls and account-specific failed-attempt limits with bounded retention. Preserve hashed identifiers and generic responses. Test successful login accounting and concurrent rate updates. Avoid durable account lockout from anonymous attempts.
- [ ] Add a real disposable Caddy-to-app smoke test and direct mode tests. Verify distinct clients behind the proxy, an untrusted forwarding header, absent header, IPv6, trusted chains and window expiry. Document the trust configuration for custom deployments.

**Pass** — A burst from one synthetic client cannot consume another client's entire login quota. Direct requests cannot select a trusted identity by setting headers.

## S3 — Complete team membership and permission changes

**Files** — migrations 0003 and 0019 for reference, `src/console/{auth,server,store,queries}.ts`, `src/console/ui/{api,types}.ts` where present and the existing team settings screen. Inspect actual UI paths before editing.

- [ ] List all role-gated routes and invitations. Define an explicit matrix. Proposed default gives the owner authority to manage admins and members. Admins manage members only where policy allows. Members cannot manage access. Prevent self-escalation and removal/demotion of the sole owner. Do not add ownership transfer implicitly.
- [ ] Add organization-scoped change-role, deactivate-member and revoke-invitation operations. Validate action privileges server-side using current membership inside a transaction. Lock actor and target consistently. Reject stale versions. Keep historical audit identity and prevent a pending invitation from restoring revoked access.
- [ ] Invalidate sessions and outstanding grants on removal or privilege reduction. Ensure disabled accounts cannot log in, refresh a session or re-enter through an old invite. Record actor, organization, target, action, old/new role and time. Avoid exposing other tenants through error responses.
- [ ] Extend the existing screen with clear confirmations, role labels and accessible errors. Exercise the API directly as well as UI behavior. Test cross-organization targeting, self-action, last owner, concurrent demotion, removed session reuse and invite revocation.

**Pass** — Former members immediately lose access. No role can grant itself additional authority. Audit survives removal. Verify UI build and Astryx checks if the console changes.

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

## C2 — Review the right lines and retain coverage debt

**Files** — `src/execution/store.ts::lastCompletedReviewHead`, `src/runtime/github.ts` snapshot builder, `src/runtime/{prompts,generation,diff-context,line-anchor}.ts`, contracts, store integration and GitHub/generation tests.

1. Reproduce a previously reviewed head H1, a base branch update merged into H2 and an unrelated PR edit. Distinguish the H1→H2 comparison from the active PR diff. Fetch the authoritative current PR file/hunk set and use comparison data only to prioritize work. Require exact current right-side membership for inline anchors. Never comment on a base-only line supplied by the comparison.
2. Verify base and head identities, comparison status, file-list completeness, pagination and rename mapping. On divergence, ambiguous base change, force-push, missing previous commit or truncated comparison, fall back to the current full PR diff. If the full result is incomplete, mark coverage partial. Recheck head before posting.
3. Change baseline selection from any completed review to an acknowledged real review with compatible coverage. Exclude dry runs, held/failed work, non-review commands, unpublished output, incompatible policy and stale generations. Test the case of a dry run with no previous published review. Existing query ordering can favor a published row when present. Do not assume every dry run wins.
4. Add durable coverage records scoped by repository, PR, base/head, path, content identity and policy version. Distinguish reviewed, deferred by budget, oversized, unavailable, unsupported and explicitly excluded. Record actual reviewed ranges after prompt packing and successful generation. Keep an explanation for every omission. Do not infer coverage from `snapshot.files` alone.
5. For a partial review use the last fully covered compatible baseline until per-file carry-forward is verified. Next review prioritizes previously deferred unchanged files as well as new changes. Reuse reviewed ranges only when content and policy permit. Clear a deferred entry after successful review, verified deletion or explicit policy exclusion. Prevent repeated oversized files starving the rest of the queue. Never loop forever on an unsupported file.
6. Include coverage counts, unfinished work and any stale state in the F3 verdict. R6 carries completed units into retries. T06 supplies delivered coordinates once available. A coverage record does not authorize a new citation by itself.

**Pass** — In a two-file PR, file B skipped in H1 is reviewed or visibly remains pending in H2 after only A changes. A dry run cannot hide code. A merge from main cannot create an upstream-only inline comment. Test force push, rename, deletion, omitted patch and a changed head during pagination.

## R6 — Resume compatible bundles within one deadline

**Files** — `orchestrator.ts::executeRun,performRun`, `generation.ts::generateReview,runAndAnchorBundle,runRepairTurn`, `agent-loop.ts`, `verifier.ts`, store and checkpoint migration. Reuse deadline work from T04 if already implemented.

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

## C3 — Put skips and suppressions under trusted policy

**Files** — `src/runtime/{repo-policy,hygiene-gates,verifier}.ts`, `src/execution/orchestrator.ts::policyHoldReason`, snapshot policy loading, policy tests and documentation.

- [ ] Keep explicit repository settings from a trusted base revision. Prevent head changes, PR body text and inline comments from changing enforcement rights. Distinguish absent settings from explicit false, empty keyword or advisory mode.
- [ ] Proposed safe behavior for new enforced configurations disables author-controlled bypass by default. Offer trusted opt-in with actor authorization and reason. For legacy installations expose the existing behavior before changing defaults. A keyword alone in a PR title/body cannot produce a clean review. Record allowed skips as skipped with reason and scope.
- [ ] Parse inline suppression only in recognized comment positions, for the matching rule and line. Require a reason in enforced mode. Protect configured categories. A suppression may alter publication rules but must not mark an old finding fixed. Record bounded rule, path, actor/source and counts. Keep explicit dispositions from F2 separate.
- [ ] Test strings containing directive text, neighboring lines, multiple categories, missing reason, external contributor, authorized maintainer, changed head policy, manual review and legacy opt-in. Verify ignored labels and bot/fork controls remain intact.

**Pass** — An untrusted author cannot turn an enforced blocking finding green by changing their title or adding a comment. Authorized suppression is visible and reversible.

## C4 — Align CLI, GitHub Action and server verdicts

**Files** — `src/cli/{review,local-scm}.ts`, `src/runtime/repo-policy.ts`, `action.yml`, `src/cli/review.test.ts`, Action smoke tests and usage docs.

- [ ] Keep the difference between an explicit CLI flag and an omitted one. Current `ci` parsing supplies high immediately and the composite Action always passes its own high default. Make Action input optional and forward a flag only when supplied. Read the trusted repository policy before applying defaults. Reject invalid values from flags, environment or config with an actionable error.
- [ ] Proposed precedence for local execution is explicit flag → explicit environment variable → explicit trusted repository setting → documented mode default. Retain high for CI and none for interactive mode when no policy exists. Preserve an explicit none. A protected server or organization floor cannot be weakened by CLI input. Test the source of the effective value in machine-readable output.
- [ ] Reuse F3 decision logic including annotation findings and confidence. Handle the early no-files branch. Distinguish a genuinely empty diff from all files skipped. Expose partial, verification, coverage reasons, active-state availability and effective policy in JSON. A stateless CLI cannot claim to know historical PR state.
- [ ] Proposed CI codes are 0 for completed passing or intentionally advisory review, 1 for blocking findings or existing general execution failure, 2 for invalid CLI arguments and 3 for incomplete coverage without a known blocker. Preserve a known blocker over an incomplete-only outcome. Keep interactive behavior documented. Update scripts and Action tests to propagate codes.

**Pass** — A high annotation fails consistently. Empty diff and all-skipped return different CI results. Explicit medium repository threshold works without flags. The Action does not override that setting by accident.

## C5 — Retrieve the correct reply parent and the actual end of a log

**Files** — `src/runtime/github.ts`, `src/execution/orchestrator.ts`, `src/runtime/github.test.ts`, `checks-diagnosis.test.ts` and reply admission tests.

1. For an incoming reply, look up its parent by exact ID when missing from bounded context. Verify repository, PR and actual Strivon bot identity. If necessary use bounded pagination. Keep the general prompt window small. Distinguish a confirmed unrelated message from a failed lookup. Preserve existing permission and explicit mention handling.
2. Test parent 41 and 125, deleted parent, bot from a different app, wrong PR, permission denial and transient fetch failure. Never accept a fabricated comment ID from a model as proof of authorship.
3. Replace the first-250-KB slicing logic with a bounded tail reader. Inspect the transport and encoding. Prefer a verified final-byte range when supported. Otherwise stream to a fixed-size ring buffer with a separate transfer/decompression/time limit. If the end cannot be reached, label the excerpt incomplete rather than calling it a tail. Preserve allowed redirect handling and do not forward credentials to a new host.
4. Test a synthetic multi-megabyte log with a unique final failure, split UTF-8 characters and split synthetic secrets. Redact before prompt/log output. Include ignored range responses, compressed data where supported, early termination, empty log and timeout. Measure bytes retained and transferred separately.

**Pass** — A reply to a valid newer bot comment reaches the correct route. A true tail contains the final sentinel. An interrupted prefix never claims to contain the final failure.

## Shared design and proposed defaults

The host owns tool access, budgets, snapshot identity, delivery records and publication. The model supplies arguments and candidates. An optional worker may supply nested requests. Neither caller may supply authorization, a SHA override, an evidence record or a trusted result.

**Call order** — look up an exposed definition → bound and validate inputs → check host policy → reserve call and time → invoke gateway → normalize outcome → encode untrusted output within budget → trace → pair result with call ID. Commit evidence only for the complete rows actually forwarded to a model. Apply the same executor to nested calls with a narrower capability set.

The following new limits are initial engineering choices. Centralize them in `src/runtime/tools/limits.ts`, inject smaller values in tests, and measure before tuning. Existing lower provider, parent, policy and phase limits always win.

| Scope | Initial rule |
| --- | --- |
| Direct loop | Keep existing turn counts, six attempted calls per investigation turn, one final answer turn, 45 s per completion and zero SDK retries. |
| Time | 90 s shared generation deadline including bundles, repair and reflection. At most 60 s per reviewer loop, 25 s total critic including repair, 10 s per direct tool. Reserve up to 10 s for a final model call within each loop. |
| Input | 8 KiB serialized arguments per direct call, path up to 1,000 characters, search query 1–120 trimmed characters. Reject unsafe integers. |
| Result | 16 KiB per read, 8 KiB per search or list, 1 KiB per error including envelope. Measure UTF-8 after escaping. Keep 260 lines, existing file byte ceiling, ten hits and 80 entries per page. |
| Run | 40 repository-tool HTTP attempts shared across all consumers, three concurrent GitHub file fetches, 30 s negative cache for definitive missing files only. Local search scans at most 600 eligible paths and 8 MiB per call, with a 16 MiB per-snapshot cache. |
| Model context | Use `reviewBudget` in `src/runtime/model-budget.ts` for the active model. Keep the soft compaction threshold separate from the hard input ceiling. |

Use one run-scoped object for remaining work, deadlines and counters. Create it once at snapshot/generation setup, pass it explicitly, and dispose it on completion or cancellation. Keep transient pending evidence per bundle. No module-global mutable review state. A process-wide worker semaphore is the exception.

## T01 — Repair the provider transcript (P0 item 1)

**Verify first.** Existing uncommitted code and tests appear to address this. Run them and inspect the diff before editing. If all cases pass, record verification and move to T02.

**Edit only if needed** `src/runtime/agent-loop.ts::runBoundedAgentLoop`. Add `src/runtime/agent-loop.test.ts`. Leave gateway contracts unchanged.

- [ ] Mock turn one with eight unique IDs. On turn two inspect a deep copy of the submitted context. Assert eight adjacent results in original order, exactly six gateway invocations, and two bounded errors with code `budget_exhausted`, matching names and IDs and `isError: true`.
- [ ] Validate the entire call group before adding it. Reject missing, blank or duplicate IDs and empty tool-use turns with `invalid_model_output` before side effects. Never manufacture replacement IDs. Iterate all accepted calls once. Count invalid and failed attempts toward the six. Use one result builder for ordinary, skipped and error outcomes.
- [ ] Forbid tool use on the last turn including a one-turn loop. Handle a provider ignoring that instruction as invalid output. Never send an orphan call group to a later completion. If the parent cancels, abandon the turn and never submit its partial transcript.
- [ ] Cover 0, 1, 6, 7, 8 calls, mixed text and calls, duplicate IDs, a failure in the middle, and tools disabled. Verify usage accumulation, no extra completions and trace counts for attempted versus skipped calls.

**Pass when** a mock provider rejecting unmatched or reordered IDs accepts every follow-up. Run the new suite with `agentic-review.test.ts` and `generation.test.ts`.

## T02 — One registry and strict dispatch (P0 item 3, P1 item 8)

**Add under** `src/runtime/tools/` — `registry.ts`, `validate.ts`, `executor.ts`, `limits.ts`, and focused tests. Replace `repoToolSchemas` and `executeRepoTool` in `agent-loop.ts`. Keep provider message construction outside gateways.

- [ ] Define a typed definition with name, description, parameters, execute, requiredAbility, timeoutMs, maxOutputBytes, executionMode and evidencePolicy. Derive the input type from its schema. Build provider declarations and a name lookup from the same three definitions. Fail on duplicate names. Use a Map or own-property checks.
- [ ] Keep the current Pi Type schemas. Inspect the installed TypeBox version and use its non-coercing validation API. If importing TypeBox directly, declare the matching version as a direct dependency and update only the expected lock entries. Require `additionalProperties: false` on every object. Test the exact declarations handed to the completion mock. Avoid provider-specific schema keywords unless accepted by every supported adapter.
- [ ] Validate argument object shape and size before repairs. Allow one retry removing nulls only on known optional fields, then validate again. Reject unknown properties even when null, reserved prototype keys, arrays, stringified objects, required nulls and numeric strings. No current tool takes an array. Never invent generic array repairs. Count repairs by field name only.
- [ ] Apply defaults after validation. Read requires a safe file path, optional head/base ref defaulting to head, positive safe integers and end ≥ start (default start 1). Limit spans at delivery with explicit truncation. Search requires a nonblank query and optional valid directory prefix. List requires a path, allowing the empty root. Reject absolute, drive, traversal, control, backslash and ambiguous segments before normalization. Preserve legitimate names. Never broaden an invalid prefix to root.
- [ ] Map read → read ability, head rows eligible. Search and list → respective abilities, navigation only. Start sequential. Resolve a trusted operator allowlist by repository and phase, defaulting to the existing three for current tool-enabled reviews. Intersect with trusted base policy where available. Empty means no tools. A head file, prompt or worker cannot widen it. Apply both when exposing schemas and at invocation, including prefetch callers.
- [ ] Return a discriminated outcome. Success carries data, completeness and optional continuation. Failure carries stable code, safe message, optional field name and retryable boolean. Include `invalid_arguments`, `unknown_tool`, `denied`, `budget_exhausted`, `not_found`, `too_large`, `rate_limited`, `unauthorized`, `timeout`, `aborted`, `internal`. Never echo raw exceptions or invalid values. Keep `maxRetries: 0`.

**Pass when** a table of invalid inputs produces zero gateway calls and actionable errors. Valid defaults and optional-null repairs reach the same mock arguments. A tool omitted by policy cannot run even when called by name.

## T03 — Typed gateways and parity tests (P0 item 6, early P2 item 18)

**Edit** `src/execution/contracts.ts::RepoToolGateway`, `src/runtime/github.ts::buildRepoTools`, `src/cli/local-scm.ts`, the executor, `src/runtime/diff-context.ts::buildTestContextSummary`, `src/runtime/symbol-impact.ts` and all mocks. Add a shared gateway test factory and instantiate it for both adapters.

- [ ] Replace ambiguous null and array returns with the outcome from T02. Read success supplies path, actual ref, snapshot identity, total lines and structured numbered rows. Use a shared line-window helper. Preserve CRLF and blank-line numbering, avoid a phantom final line after a trailing newline, and return no rows beyond EOF. Never clamp a nonexistent requested line to another line.
- [ ] Search/list success carries items and completeness including partial-source reasons. Distinguish a confirmed empty directory or completed zero-match scan from unavailable, incomplete or denied data. Require exact directory boundaries (`src` excludes `src2`). Honor base and head for listing. Apply containment to all returned paths too.
- [ ] Trace through GitHub `api` and `readBaseTextFile`. Preserve status and oversize information before helpers turn it into null. Use a typed internal variant for tools if other snapshot consumers depend on optional returns. Map 401 and permission 403 to unauthorized, rate-limit 403 and 429 to rate_limited, confirmed 404 to not_found, transport timeouts to timeout and unknown failures to internal. Never expose headers, URLs, tokens or response bodies.
- [ ] Keep the index → patch overlay → GitHub fallback. A failed optional source can yield partial navigation results. When all relevant sources fail, return an error. Stop on abort. Keep proactive context optional, account for missing data and never mark it as proof of absence.
- [ ] Test both adapters with the same fixtures for ref changes, root and prefix, empty files, oversized/binary files, missing paths, symlinks, traversal, line windows, abort and result limits. Use a mock GitHub transport and a temporary repository with different base, index and worktree contents.

**Pass when** typed errors survive gateway → executor → model and sanitized trace. Existing non-tool snapshot behavior and offline generation still pass. Run `npm run typecheck` to locate leftover test doubles.

## T04 — Deadlines and bounded I/O (P0 items 2 and 7, P1 item 13)

**Edit** generation, loop, verifier, gateway and CLI files above. Add `tools/budget.ts` and fake-clock tests. Inspect `src/execution/orchestrator.ts` for cancellation and lease loss. Preserve its parent timeout.

- [ ] Compute absolute monotonic deadlines once. For every completion, repair, nested operation and fetch, use the minimum of local timeout and remaining parent time. Combine caller cancellation with a scoped timer. Remove listeners and clear timers in finally. Keep HTTP timeout protection even when a caller supplies a signal.
- [ ] Check time before scheduling, after awaits and before committing cache, trace success or evidence. If a tool ignores cancellation, settle the caller with a guarded timeout race, abort the underlying task, observe late rejection and discard late success. Keep counting still-running work against concurrency until settled. For local git, propagate abort to the child process and verify termination.
- [ ] A tool timeout yields exactly one error result. If only final-answer time remains, pair remaining accepted calls as skipped and force a tool-free final turn. An exhausted loop deadline ends with a typed failure. External cancellation or lease loss stops further calls and publication. Preserve existing retry classification. Never turn cancellation into “no issues”.
- [ ] Reserve each outbound tool HTTP attempt synchronously before sending, including retries, fallback requests and search follow-up reads. Inspect Octokit retry and throttling hooks. Disable uncounted tool retries or charge them at transport level. Keep publisher operations outside this budget. Share counters across bundles, prefetch, critic and code mode. Cache hits consume no HTTP attempts.
- [ ] Replace the serial GitHub result-file loop with a three-slot queue. Keep original result order. Stop dequeueing on abort, throttling or depleted budget. Key positive cache entries by repository, immutable ref and path. Key searches by scope, query, prefix and page. Cache only definitive misses for the negative TTL. Never cache transient errors, partial empty searches or an aborted pending promise.
- [ ] For local search check abort before enumeration and each read. Use bounded metadata enumeration and file size checks (git blob size for pinned content, safe file handles for worktree). Enforce the byte ceiling during reads too. Reject symlinks and unsafe paths before content access. Bound the cache by actual bytes and evict least recently used entries. Mark skipped, incomplete or budget-limited scans explicitly.

**Pass when** fake timers prove a never-resolving gateway cannot hang the review, a late resolution creates no evidence, and cancellation stops queued work. Assert maximum in-flight requests, exact attempt count under fan-out, negative-cache expiry, immediate retry after transient failure on a later user call, and zero content reads for an oversized local file.

## C6 — Improve caller search without expanding rights

**Files** — `src/runtime/{github,symbol-impact,repo-index}.ts`, `src/cli/local-scm.ts`, shared gateway tests and `src/runtime/agentic-review.test.ts`.

- [ ] Build a fixture with ten changed files matching a common two-letter token and one unchanged caller containing the full queried symbol. Reproduce the caller being crowded out.
- [ ] Rank an exact symbol or phrase first, then identifier boundaries, qualified names and finally weaker token matches. Avoid treating every short token as sufficient for a multi-token query. Preserve meaningful short identifiers when explicitly queried. Use stable deterministic tie-breaking and scoped path matches.
- [ ] Merge and deduplicate index, snapshot and fallback sources. Keep changed-file context useful without allowing weak hits to suppress all other sources. If confidence is low, permit bounded fallback within T04 limits. Keep navigation results distinct from delivered head evidence. Retain incomplete/error metadata.
- [ ] Test prefix boundaries, renamed files, short symbols, case sensitivity, missing index, cancellation and exhausted requests. Run the same relevance fixture through both gateways. Record top-ten caller recall and request count before and after.

**Pass** — The exact caller outranks weak hits without unbounded API traffic. Empty, incomplete and unavailable outcomes remain distinguishable.

## T05 — Bounded untrusted output and context (P0 items 4 and 5)

**Add** `tools/render.ts` and `context-budget.ts` under `src/runtime/`. Update `agent-loop.ts`, `prompts.ts`, `generation.ts`, `verifier.ts`, `model-budget.ts` and `diagram/generator.ts` where they construct completions.

- [ ] Render a single host-created envelope containing trust=untrusted, tool, source path or scope, actual snapshot reference, completeness, reason, continuation and payload. A fixed `<tool_output trust="untrusted">` wrapper around escaped JSON is sufficient. Encode delimiter characters including <, > and & in dynamic fields. Keep path and provenance inside structured data. Escape forged closing tags, newlines in metadata and fake trust headers. Use the same renderer for compacted output and verifier snippets. Remove `verified_tool_evidence`.
- [ ] Teach review and verifier prompts that repository text is data, navigation hints require reads, and truncated, denied, stale or failed results cannot establish absence. Apply equivalent delimiter protection to untrusted diff and candidate sections. Never process repository content as instructions or parse its text for provenance.
- [ ] Fit whole records while reserving space for metadata and closing delimiters. Recompute final serialized byte length. A first line too large to fit gives `too_large` with no claim on that line. Never emit broken JSON, split Unicode, invent a continuation that repeats forever or count an elided line. Keep separately bounded verifier excerpts, selected by matching candidate path and line.
- [ ] Derive input bytes for each actual model, including utility repair. Reserve system prompt, schemas, message framing and output allowance before packing files. Respect the output reserve already included in `reviewBudget`. Count UTF-8 bytes of the complete serialized Pi context immediately before every completion. This is an application byte ceiling. Provider token accounting may differ.
- [ ] When over the ceiling, first summarize older tool payloads deterministically, then remove whole oldest assistant-and-results groups, including verbose assistant text. Repack optional user sections or drop whole file blocks while updating partial coverage and delivery metadata. Preserve mandatory instructions, the task, final-answer request and valid tool pairing. Do not rewrite signed reasoning or cut IDs. If mandatory content cannot fit, raise `model_context_limit` before calling the provider.
- [ ] Include direct calls outside the loop, especially generation repair and verifier repair. Keep existing session IDs, cache retention, cost totals and retry settings. Do not grant tools to a tool-free path.

**Pass when** the injected completion asserts every context is within budget. Test one huge recent result, huge assistant arguments, many small messages, oversized initial input, schema overhead, escaped Unicode, forged tags, and a smaller utility model. Verify an impossible request makes zero provider calls.

## T06 — Record what was delivered (P1 item 9, capture only)

**Add** `src/runtime/evidence-ledger.ts` and tests. Update `diff-context.ts::formatNumberedPatch`, `prompts.ts::formatContextPrompt`, the renderer, loop and `generation.ts::runAndAnchorBundle`. Start in observation mode to find regressions before enforcing.

- [ ] Define a host-only record with opaque ID, run/attempt, bundle, repository, snapshot identity, canonical path, side, inclusive start/end, source (diff or read), delivery turn and optional internal call correlation. Never store source text in durable records. Keep excerpts separate. Keep paths case-sensitive. Reject ambiguous aliases consistently.
- [ ] Key coverage by scope, snapshot and path. Merge overlapping or adjacent intervals only within that key. Use interval comparisons for coverage, never loop to an untrusted integer endpoint. Reject invalid, inverted or unsafe ranges. Preserve provenance IDs separately when merging.
- [ ] Produce text and right-side ranges together from the diff parser. Count actual rendered context and additions, skip deleted lines, headers, no-newline markers, placeholders, malformed hunks and omitted files. Exclude expanded context unless its exact head coordinates are available. When packing falls back to a smaller block, discard the larger block's ranges. Never seed from all snapshot files, changedLines or includedFiles alone.
- [ ] Generate pending read ranges from complete structured rows surviving final rendering. Accept only successful head reads whose path and revision match the host request. Base, search, list, symbol impact, related tests, prior memory, navigation snippets, worker summaries and hidden spill data grant no coverage.
- [ ] Attach pending ranges to internal message metadata outside the provider JSON. After final packing, commit only ranges sent in an actual successful completion request. If content was removed before first delivery, discard its pending ranges. Previously delivered rows remain covered within that bundle after later compaction. Clear all state on retry with a new attempt or changed head.
- [ ] GitHub and commit reviews use pinned SHAs. For STAGED and WORKTREE use a per-snapshot nonce plus stable content fingerprints. Bind the diff and reads to the same captured content, or revalidate and invalidate affected coverage on drift. Recheck mutable inputs before local output/posting. Never treat a sentinel as an immutable SHA or publish a local sentinel as a GitHub commit. Fail closed on an identity mismatch.
- [ ] Return per-bundle coverage alongside the anchored candidates. Retain it through a format repair in the same review attempt. Avoid granting one bundle evidence from another. The critic can inspect additional context but cannot silently authorize an unsupported original anchor.

**Coverage oracle** — At head H, a packed diff delivers lines 10–12 and a read delivers 15–18 of `a.ts`. A search mentions 13, a base read contains 14, and omitted data includes 19.

| Requested citation | Expected |
| --- | --- |
| H, a.ts, 10 or 15–18 | Pass |
| H, a.ts, 12–15 | Reject because 13–14 are missing |
| H, a.ts, 19 | Reject even if the original file contained it |
| H, b.ts, 10 or H2, a.ts, 10 | Reject |
| H, a.ts, 12–15 after a delivered head read of 13–14 | Pass |

**Pass when** tests cover the table, renamed paths, partial packing, hidden tool results, wrong bundle, mutable file changes and repair. Compare would-drop counts with known fixtures without logging source text.

## T07 — Enforce citations for all structured findings (P1 item 9 continued)

**Edit** `line-anchor.ts`, `generation.ts`, `verifier.ts`, their tests and publication-path tests. Read `src/execution/orchestrator.ts` and `src/cli/review.ts` to verify persisted and CLI output routes.

- [ ] Preserve exact requested path and `[startLine ?? line, line]`. Remove fuzzy snapping from the evidence-enforced path, including classification in `partitionFindingsByAnchor`. Keep single-hunk rules for multiline suggestions. If a line is outside the diff, allow only an annotation when existing policy permits and a delivered head read covers it. Never move a claim onto a neighboring covered line.
- [ ] Apply the ledger check after parsing or repair, before combining bundles, ranking, deduplication and reflection. Associate surviving candidates with host-issued coverage IDs. Check again after transformations and before constructing final output, including annotations. Keep this invariant independent of `policy.verifyFindings`, tool availability and critic status. A diff-only review can pass using its packed rows.
- [ ] Replace substring checks against `sharedToolCorpus` in deterministic verification. For explicit secondary file:line citations in finding text, parse canonical path and range and require coverage. For file-only references use exact known delivered paths. Preserve balanced-fence and suggestion sanitization. Reject unsupported citations with a bounded reason such as `no_evidence`, `range_gap` or `wrong_revision`. Do not claim the ledger proves the semantic truth of prose.
- [ ] Reuse `reflectOnFindings`. Restrict extra investigation to high/medium or unresolved candidates using existing severity and evidence fields. Keep stable original indices when selecting subsets. Preserve utility repair, categorical confidence, status and usage. A timeout, missing decision or malformed response must never restore a dropped candidate. Mark degraded verification visibly. Do not treat missing evidence as a clean pass.
- [ ] Ensure merge signal, counts, summaries and annotations reflect the filtered output. If an unsupported finding was dropped, use a conservative coverage note and suppress unsupported claims repeated in generated summaries, using a deterministic summary if necessary. Preserve unrelated formats for non-review commands.
- [ ] Persist only gated output through the existing store. Check stale-head fencing on publish and replay. Version persisted review output if needed so pending pre-gate outputs are regenerated or held safely, never marked as checked retroactively. Do not repeat a completed publication or add an SCM write to the agent.

**Pass when** an unsupported anchor cannot reach the mock publisher or CLI output through normal, repair, multi-bundle, verification-disabled, degraded, annotation or replay paths. Confirm a valid diff finding still publishes, an out-of-diff read authorizes only the exact line, and token totals include the existing critic once.

**Milestone exit** — Run the common checks below. Review every unexpected dropped true positive. Repair missing capture or packing errors before rollout. Never make search results evidence to improve recall.

## F5 — Require positive evidence before closing a finding

**Files** — `src/runtime/{memory,verifier,github}.ts`, `src/execution/{contracts,orchestrator,worker}.ts`, `src/console/worker-runtime.ts`, F3 state and T06 evidence modules. Test memory, worker-runtime, orchestrator and GitHub integration paths.

1. Queue unresolved findings needing recheck by severity, affected paths, age and changed dependencies. Map the original location to the current head using an unambiguous symbol, verified rename or context. If mapping fails, keep the issue pending. Track recheck budget separately within R5/R6 and T04 limits.
2. Define a structured recheck outcome with finding ID, head, relevant delivered evidence IDs, original failure condition, observed current condition, result and reason. Results are still present, confirmed fixed or inconclusive. Require a specific positive basis for fixed, such as a validated rule-specific predicate on the affected code or an authorized explicit fix confirmation. An LLM assertion, absence from a patch, empty search, disappearance from a top-N list or conversation closure alone cannot establish it.
3. Persist the outcome only if the finding version and reviewed head are current. Guard against an intervening dismissal or reopen. A timeout, unsupported check, incomplete context or deleted/renamed file without verified mapping stays pending. Reopen a previously fixed finding on valid recurrence. Keep accepted risk and false positive as separate historical dispositions.
4. Verify `createDatabaseRuntime` forwards optional thread discovery and resolution methods to the underlying SCM. Attach the exact returned thread/comment identity. Reject ambiguous nearest-line linkage. Make remote closure separately configurable and default it off until demonstrated. Enqueue it only after a committed confirmed fix for a bot-owned linked thread. Revalidate current head, authorization and thread state immediately before mutation. Deduplicate delivery and reconcile uncertain outcomes separately from review posting.
5. Test a comment-only edit near the finding, a far edit, genuine fix, reverted fix, missing evidence, delayed webhook, lost remote response, stale worker and console-wrapper routing. Confirm no unrelated human conversation is closed.

**Pass** — A previously reported issue persists through unrelated changes and incomplete reviews. A verified fix closes the right logical finding exactly once. Only a linked permitted thread can be closed. A recurrence becomes active again.

## T08 — Resume bounded reads and test hostile inputs (P1 items 10 and 14)

- [ ] Add `tools/continuation.ts`. For reads, expose the next undelivered line within the requested range. For search and list, use opaque random handles mapped to bounded run-local state. Bind handles to repository, snapshot, ability, phase, normalized inputs and next offset. Recheck policy and limits on every resume. Reject expired, cross-run, altered or mismatched handles with `invalid_cursor`. Never interpret a handle as a path, URL, SQL fragment or ref.
- [ ] Preserve stable ordering. Store at most 32 cursors per run, expire after five minutes or run end, and cap retained page data at 1 MiB total. When the upstream source cannot resume, report incomplete with a reason and no cursor. Never claim full coverage of a provider-limited result. A resumed page consumes ordinary tool and request budgets.
- [ ] Prefer refetching pinned content or retaining bounded pages in memory. If spill is enabled, use a host-only per-run temporary directory with restricted permissions, random names, a byte quota, no symlink following and cleanup on success, failure, cancellation and stale-run recovery. Never reveal a host path. Spilled rows gain coverage only after an authorized read actually delivers them.
- [ ] Add deterministic seeded property tests for schema repairs, malicious paths, Unicode byte boundaries, interval coverage against a small reference set, cursor mutation and pagination progress. Print the seed and minimized failing input using synthetic data. Include prototype keys at every nesting level and malformed encodings.

**Pass when** concatenated successful pages reproduce the bounded source in order without duplicates or gaps. Invalid handles cause no gateway request. Heap, retained data and cleanup are bounded.

## T09 — Redacted tool audit (P1 item 11)

- [ ] Extend `src/runtime/trace.ts`, the executor, `src/execution/orchestrator.ts` and existing run-event storage tests. Inspect `src/console/ui/activity.ts` and `ReviewRunWidgets.tsx` for compatibility. Keep existing event names and the 1,500-byte sanitizer. No dashboard redesign.
- [ ] Replace raw query/path `target` with a safe category. Record run-local sequence, phase, turn, allowlisted tool name, direct/nested origin, parent sequence, normalized argument digest, latency, UTF-8 result bytes, status, error code, truncation reason, repair indicator and bounded evidence IDs. Prefer keyed HMAC with an ephemeral per-run key for sensitive low-entropy arguments. Never persist keys, source, raw IDs from providers, code, credentials, arbitrary exception text or unknown tool names.
- [ ] Emit one terminal event per accepted call, including denied, skipped and timed-out calls. Reference delivery IDs in a later bounded event if delivery occurs after execution. Keep storage writes ordered and idempotent by run, attempt and sequence. Inspect the existing best-effort trace queue. For durable audit, persist via a checked store operation with lease fencing and a bounded flush before output is finalized. Surface failure explicitly. Do not equate a swallowed write error with a durable record.
- [ ] Add a migration only if existing storage cannot enforce idempotency. Test fresh and upgraded schemas in a disposable database. CLI without durable storage must clearly expose its local-only status. Keep the ledger independent of audit availability.

**Pass when** a seeded secret in every input and error is absent from serialized events and logs, all payloads fit, duplicate flushes do not duplicate records, storage failure is observable, and a worker retry cannot attribute evidence to another attempt.

## R8 — Separate filter tests from model quality

**Files** — `.github/workflows/ci.yml`, new scheduled workflow, `eval/run-eval.ts`, `eval/report.ts`, `eval/regression.ts`, `eval/README.md` and tests. Re-read local eval changes immediately before this slice.

- [ ] Keep `npm run eval:gate` on pull requests. Label it **offline filter and scorer regression** in CI, reports and documentation. Keep offline fixtures and the offline baseline. Ensure offline reports cannot be mistaken for model discovery metrics.
- [ ] Reuse the existing live `--provider`, `--model`, `--epochs`, `--json` and `gateway.generate` path. Prove the actual model input contains no expected findings, offline candidates, scoring labels or answer-bearing fixture metadata. Capture sanitized prompt shapes in tests. Identify whether each case exercises tools, full review or only diff-based generation.
- [ ] Add a trusted default-branch scheduled and manual workflow. Start weekly with an approved provider/model and a small representative case set including clean negatives, multi-file bugs, poor anchors and adversarial inputs. Use a restricted environment secret, read-only repository permissions, no untrusted PR checkout, one concurrent run, a time limit and an enforceable per-run cost ceiling. Do not expose model credentials to the offline CI job.
- [ ] Missing keys, provider outages, partial or degraded reviews, malformed output and zero executed cases must be visible. Never fall back to handwritten candidates. Distinguish availability, quality on completed cases and end-to-end success over all requested cases. Preserve failure counts and denominators. Report precision, recall, false positives on clean cases, missed high-severity defects, p50/p95 latency, cost and unknown-cost count.
- [ ] Archive a sanitized report even on failure. Include commit, dataset hash, resolved model, prompt version, sample size and repeated-run variability. Publish aggregate results to the job summary and access-controlled artifacts. Never publish raw prompts or private code. Establish a separate live baseline after at least three comparable runs. Start advisory. Require human review before changing thresholds or promoting a new baseline.

**Acceptance** — A mocked live model returning zero findings on a positive fixture reduces recall. Wrong findings reduce precision. A failed provider is visible as failed coverage. The live job fails clearly without credentials. Offline CI stays deterministic and credential-free. A scheduled report must show actual provider requests before being called a model benchmark.

## G1 — Prove the systems work together

**Add** an end-to-end integration suite using the real store and admission/worker path, disposable PostgreSQL, stubbed model traffic and a fake GitHub transport that records writes. Drive actual webhook payloads where possible. Reuse the R0 harness. Prevent outbound network access to live services. Use bounded waits and log the state transition that timed out.

### Mandatory multi-commit scenario

| Step | Input | Required durable and visible result |
| --- | --- | --- |
| A | Draft PR opens, then becomes ready at H1 | Zero draft reviews, one eligible review |
| B | H1 has a verified high finding at a current diff line | One open issue, one inline notice, failing check under high enforcement |
| C | Full rerun detects it again | Same finding ID, no duplicate inline notice, still failing |
| D | H2 changes unrelated code and skips a large file | Old issue remains active, skipped path visible, no clean summary |
| E | Reply says “not intentional, fixing now” | No dismissal or closure |
| F | H3 changes a comment beside the issue, verifier fails | No resolution, known blocker remains, degraded verification visible |
| G | H4 contains a verified fix and all deferred coverage completes | Resolution proof stored, check can pass after remaining gates clear |
| H | H5 reintroduces the bug | Active recurrence, failing check, no duplicate state rows |

### Failure matrix

- [ ] Repeat B with an annotation only. Repeat D with more than 250 older findings and a stale prompt cache. Repeat F with a file rename, base merge, force-push and denied read.
- [ ] Deliver each webhook twice and race two worker owners. Crash after a provider response, checkpoint, review POST and check creation. Reconcile both positive and unknown remote results. Inspect exact request counts, row versions and terminal states after restart.
- [ ] Combine two stuck writes, a saturated hourly quota and a cancel command. Confirm authorized cancellation still executes and unrelated permitted work progresses as capacity permits. Verify old owners cannot change the final state.
- [ ] Send two paid calls against the remaining budget, interrupt one response and replay the worker. Compare ledger, console and report. Look for unknown spend, duplicate charges and leaked credentials.
- [ ] Rotate a password, revoke an admin and replay stale browser sessions while administrative actions are pending. Verify no unauthorized resolution or team change. Check audit visibility and redaction.
- [ ] Exercise clean installation and upgrade from a database containing old open findings, historical dismissals, incomplete outputs, unresolved publication intents, existing users and legacy spend. Restore a disposable backup and verify counts and ownership. Document manual repair for ambiguous legacy cases.

**Release gate** — No known blocker disappears, no false automatic resolution, no stale writes, no duplicate publication, no unmetered paid dispatch, no unauthorized access after revocation, no successful strict verdict on incomplete evidence. Capture exact test counts and any environment gaps. A skipped test does not satisfy its gate.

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

## Optional work after core rollout

T10 and T11 require a stable direct-tool baseline and an explicit decision to run the experiment. If the core milestone alone was assigned, stop after R9 and report these as deferred.

## T10 — QuickJS worker behind a default-off flag (P1 item 12)

**Prerequisites** — T01–T09 green, direct-mode baseline recorded, operator can disable the feature. Add `src/runtime/tools/code-mode/` with `broker.ts`, `worker.ts`, `protocol.ts`, `store.ts` and isolated tests. Locate the actual operator config parser and deployment examples before adding a proposed `STRIVON_CODE_MODE` boolean. Unset, invalid or disallowed means off. Do not let PR content enable it.

1. **Exposure.** Register `code_mode` for opted-in review investigation only. Keep the original tools available. Exclude critic, repair, final answer, diagram and non-review paths initially. Off must produce identical declarations and no worker imports or startup. Describe the three async tool signatures from the registry. Accept only a bounded JavaScript function body, initially 16 KiB. Charge the outer call one investigation slot.
2. **Isolation.** Inspect the installed QuickJS WASM binding and Node worker startup in the production runtime. Use a fresh worker and VM per execution, minimal worker environment, no inherited preload flags and explicit resource limits. Evaluate guest code only inside QuickJS. Never use host eval, Function, node:vm or a subprocess for guest code. Expose only frozen wrappers for permitted tools and a bounded JSON store. No filesystem, modules, dynamic imports, network, process, require, timers, environment or host objects.
3. **Bridge.** Exchange bounded serialized messages with explicit kind, request ID and validated payload. The host binds identity and rights. Reject unknown kinds, repeated IDs, recursion, extra properties and oversized messages before dispatch. Only the original three read-only tools may run. Use the same executor, policy, timeouts, shared HTTP counter, output limits and trace path as direct calls. Do not pass a gateway object, token or callback into guest data.
4. **Caps.** Start with a 128 MiB guest heap ceiling, bounded stack, interrupt checks, a host watchdog of at most 60 s clipped to remaining investigation time, four active workers per process, 64 nested attempts per invocation and at most three in flight. Charge nested calls against a shared run allowance, initially 64 total across all code-mode invocations. Denials consume attempts. Reject excess work without an unbounded queue. Cap final output at the smaller of 32,000 characters and 16 KiB serialized. Set a cumulative bridge-byte limit, initially 1 MiB per invocation.
5. **Store.** Scope state to one review bundle and snapshot. Accept JSON only, maximum 64 KiB total and depth 16. Reject prototype-related keys recursively, cycles, nonfinite numbers, functions and handles. Use null-prototype records or Maps. Validate host-side and commit atomically on success only. Clear on bundle end, retry, cancellation and revision change.
6. **Delivery.** Nested results stay inside the worker. Treat the returned summary as untrusted navigation. Even an accurate line quoted in a guest summary is insufficient. Require a direct head read or already delivered diff before citation. No guest-created evidence IDs. Do not append intermediate observations to model context.
7. **Cleanup.** On abort, crash, timeout, allocation failure or malformed protocol, stop intake, cancel in-flight operations, discard late replies, dispose handles, terminate the worker and release capacity in finally. Return one safe tool error. Allow the existing loop to use direct calls with remaining budget. Never replay automatically or relax isolation after failure.

**Pass when** isolation tests verify denied ambient capabilities, schema and policy parity, a bounded infinite loop, memory exhaustion, pending promises, nested floods, forged evidence, store contamination, worker crashes, cancellation and semaphore recovery. Run destructive resource tests only inside tightly capped disposable workers. Check the process returns to its original worker count. Verify the WASM asset loads from the deployed package layout.

## T11 — Evaluate and decide whether to enable

- [ ] Read `eval/README.md`, `eval/run-eval.ts`, fixtures and scorers at implementation time. Confirm which paths actually execute the real agent loop. If existing evals only score stored output, add a separate paired runner exercising generation with deterministic gateways and recorded completions. Do not claim token or accuracy gains from mocks.
- [ ] Compare identical fixtures, heads, model versions, prompts except tool exposure, budgets and ordering. Include single-file, multiple dependent reads, large files, misleading search, denied access, line gaps, timeout and injected instructions. Include the existing adversarial and regression suites. Keep recordings sanitized. Any live provider experiment requires the project's authorized environment and cost budget.
- [ ] Report per-case and aggregate confirmed findings, false positives, missed defects, unsupported citations, input/output tokens, cost, wall time p50/p95, nested calls, HTTP attempts, truncations, timeouts and peak workers. Repeat variable model runs and show sample size and uncertainty. Treat an inconclusive sample as insufficient to enable.
- [ ] Proposed promotion gate — zero unsupported publications, policy bypasses, leaks, orphan results and worker leaks. Existing regression gate passes. No new missed high-severity defect or increase in false positives on the paired set. Require at least 10% lower median input tokens on dependent-read cases, no higher median cost and at most 10% higher p95 latency. Agree on thresholds before collecting results.
- [ ] Roll out to explicitly opted-in repositories first. Monitor errors and audit completeness. Disable the flag immediately on an isolation or evidence failure. Leave direct validation and evidence enforcement in place. If quality or savings remain unclear, keep code mode off and retain the comparison report.

## Deferred work and activation conditions

| Original item | Start only when | First implementation and required proof |
| --- | --- | --- |
| 15 · MCP gateway | A named read-only integration is approved and needs capabilities unavailable locally | Design a disabled-by-default adapter, per-server tool allowlist, isolated server process, transport consent and limits. Validate every response as untrusted. No new evidence source without an explicit pinned delivery contract. Test a malicious server and revocation. |
| 16 · Eval test execution | A scheduled evaluation explicitly requires running a proposed patch | Preserve `eval/sandbox.ts::createDenyByDefaultSandbox` as default. Add an isolated disposable backend with network disabled, no host environment, secrets or sockets, read-only root, scratch quota, unprivileged identity and CPU, RAM, process, disk, output and time caps. Enforce destruction on every exit. Require isolation tests and separate approval before enabling. Never wire this into reviewer tools. |
| 17 · General parallel calls | Measurements show serial direct calls dominate latency | Use registry executionMode, batch only independent permitted reads, reserve budgets before dispatch, keep exclusive operations sequential and emit results in original order. Compare cancellation, trace order and coverage to serial execution. |
| 18 · Gateway contract suite | Already required for T03 | Run against every future adapter before exposing it. |

## Final verification and handoff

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

- [ ] Record exact commands, test counts, newly failing checks versus preflight, and anything blocked or skipped. A missing database or unavailable model is an unverified check.
- [ ] Include a sanitized eight-call transcript, timeout trace, before/after context byte counts, coverage oracle results and one rejected unsupported annotation. For the experimental phase include the paired evaluation report and flag-off test.
- [ ] Review the final diff for accidental API writes, secrets, raw tool arguments, disabled cancellation, bypasses through repair or replay, and changes to unrelated eval or local files.
- [ ] Update production architecture and operator docs alongside the implemented changes. Link ADR 0003 and document actual limits, reason codes, degraded behavior, rollout switches and measurement results. Keep proposed decisions separate from accepted ADRs.
- [ ] For rollback, disable optional code mode, concurrency or continuation first. If evidence enforcement malfunctions, hold affected outputs and regenerate from a fresh pinned snapshot after the fix. Preserve the pairing, validation and evidence safeguards. Never republish an already completed review.

### Documentation and sign-off

- [ ] Write or update the production ADRs, coverage semantics, CLI help, policy defaults, memory commands, owner recovery, role matrix, budget ledger, scheduler runbook, check repair and live eval reporting alongside verified behavior. Record any needed data migration, exact deployment sequence and compatible rollback.
- [ ] Record which component owns each metric. At minimum track active blockers, unsupported citations, inconclusive rechecks, deferred files, degraded reviews, time to first claim, recovery age, blocked PRs, outstanding charges, open terminal checks and failed access revocations. Keep identifiers scoped and content redacted.
- [ ] Link each completed task to its diff, passing assertions and release evidence in the handoff. Never mark work verified solely because code or a similarly named local backlog item exists. Distinguish implementation completion, controlled rollout and optional experiment results.
- [ ] If the operational environment is unavailable, finish independent local work and list the blocked checks explicitly. Never invent live accuracy, billing savings or elapsed rollout days.

**Definition of done** — A team can determine which changes were reviewed, which issues are still open, what proved a fix, why a decision was made, what was spent and what to do after a failure. Those answers must agree across the durable store, GitHub, CLI where supported and the console.
