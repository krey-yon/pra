# Persistence, execution and recovery

## Data ownership and identity

Use PostgreSQL UUID identifiers and database-generated UTC timestamps for authoritative lifecycle changes. Distinguish logical run identity from webhook delivery and attempts. A redelivery keeps its original delivery identity; an intentional rerun has a new run ID and links to the earlier run. Scope uniqueness to SCM host and installation/repository where relevant.

| Entity | Essential fields / invariants | Owner |
|---|---|---|
| webhook_delivery | provider/host + delivery_id unique, event, digest, received_at, decision, normalized payload | SCM ingress |
| outbox_message | id, topic, aggregate_id, dedupe key unique, available_at, lease token/expiry, attempts, dispatched_at | execution infrastructure |
| review_run | org/repo/PR, base/head SHA, command, policy version, idempotency key, status, queued/started/terminal/published timestamps | execution |
| run_attempt | run ID, stage, attempt ordinal, owner token, heartbeat, deadline, error code | execution |
| run_event | unique event ID, run ID, monotonic sequence, schema version, actor, event time, safe payload | execution |
| publication_intent | run/head, desired output fingerprint, idempotency marker, status, external ID, uncertain_at | publication |
| finding | run, path, side, line range, low/medium/high severity, confidence, evidence, fingerprint, verification status | review |
| model_attempt | connection/provider, requested + resolved model, start/end, usage status/categories, error class, price snapshot | models |
| credential | connection/ref, ciphertext or external secret reference, key version, rotation state; never plain API DTO | security/models |
| context_snapshot | repo + commit + parser version, artifact digest, coverage state, provenance | context |
| feedback_event | finding, authorized actor, source event identity, disposition, time, provenance | feedback |

Preserve payload digests and minimal normalized work; do not retain arbitrary whole webhook payloads or private source forever. Retention defaults are operator-visible and configurable: initial proposal raw payloads 7 days if enabled, operational events 90 days, usage aggregates 365 days, current/recent commit indexes with per-repository limits. Security audit retention is separately configurable. Deletion removes associated artifacts/indices after the configured recovery window; backups follow documented retention.

## Durable intake and dispatch

1. Read a bounded raw byte body. Validate event/delivery headers and signature before JSON interpretation or external work.
2. Parse/validate only recognized events; unsupported events have an explicit ignored response and safe audit record if configured.
3. Normalize immutable work intent; apply fork/repository eligibility before privileged work. Sender identity alone does not authorize comment commands: check the actor's repository permissions.
4. In a short transaction, insert delivery by unique identity. Insert normalized outbox work with the same transaction. A conflicting identity with a different body digest is a conflict, not a fresh delivery.
5. Return accepted only after COMMIT. Respond retryable failure on unavailable DB. A verified ping can return success without queueing review work.
6. Dispatcher selects ready records with `FOR UPDATE SKIP LOCKED`, commits a bounded lease, then sends an ID-only job. Mark dispatched using the matching lease token. Crash after send causes repeat dispatch, so consumer run creation uses a durable unique idempotency key.

A queue acknowledgement is not consumer acknowledgement. Persist the queue job ID and a consumer-accepted timestamp/run ID. A reconciler scans dispatched commands with no accepted run, checks queue state and either re-dispatches idempotently or records inspectable terminal failure after the recovery budget. Queue expiry/deletion/retry exhaustion must not silently abandon an outbox command. Test crash after queue acknowledgement but before run creation, including exhausted/deleted jobs.

An alternative is pg-boss send inside the same caller-owned DB transaction via its documented `db` adapter. Pick and test one atomic strategy per slice. The explicit outbox makes work inspectable independently of queue retention and is the initial design. Never INSERT then send with no atomic handoff record.

[pg-boss transaction adapters](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md) support participating in existing transactions. [PostgreSQL row/transaction locking](https://www.postgresql.org/docs/18/explicit-locking.html) supplies the concurrency primitives. Check installed library/server versions before relying on newer APIs.

## Run lifecycle and fencing

`queued → preparing → retrieving → generating → verifying → publishing → completed`

Terminal alternatives: `failed`, `cancelled`, `superseded`, `held`, `partial`, `docs_only`. `reconciling` represents uncertain publication. A stage transition commits state and an event together, conditional on the prior version and current ownership token. Heartbeats extend leases only for current owners. Another worker acquiring an expired lease receives a monotonically increasing fencing token. Old workers cannot finalize or reserve budget, and must be denied new publication requests. A request already sent to GitHub cannot be revoked by a database fence.

Do not keep SQL transactions or row locks open during SCM/model calls. Atomically claim the stage, do external work under deadline/cancellation, then conditionally commit the result. New PR heads supersede obsolete runs; check current head immediately before publication. Order installation changes and permission revocations ahead of new writes.

## External publication is not exactly once

GitHub and PostgreSQL do not share a transaction. Before sending, persist an output intent and stable hidden marker/fingerprint. After success, persist external IDs/acknowledgement. If the connection fails after a possible write, reconcile by marker and head before retrying. If reconciliation cannot prove the outcome, keep it uncertain and expose an operator action; never blindly create another review.

Maintain a durable per-PR publication gate: one current intent/request owner at a time. On timeout, lease loss, cancellation or head change while a request may be in flight, retain an uncertain gate and deny successor publication until reconciliation establishes its outcome. A paused old publisher resuming after lease loss must fail its next local gate check. GitHub cannot enforce our fencing token, so an already-issued request may still land after a local state change; record/reconcile that outcome and expose stale publication rather than promising perfect external fencing. Test this unavoidable remote race explicitly.

Reconcile summary, inline comments and Check Runs separately because a partially published review is possible. Batch safe operations within host API limits. All writing is denied for stale heads, lost leases, cancellation, revoked permission or untrusted-fork policy. Suggestions do not imply auto-commit or merge.

## Retry, backpressure and budgets

Classify errors: auth/config/permanent request failures stop visibly; 429/timeout/selected 5xx can retry with exponential jitter, Retry-After and bounded elapsed deadline. A publication timeout triggers reconciliation, not a new generation. Retries consume model budget and are separate model attempts. Poison work moves to a durable failed state with a safe reason and explicit replay command.

Limit global, organization, repository and provider concurrency. Reserve token/cost estimates atomically before a call; settle using known usage, conservatively retain unknown usage until reconciliation/expiry policy. Enforce total run token/cost/deadline limits across fallback attempts. Queue depth and oldest age drive intake warnings/backpressure; no silent loss or indefinite retries.

## Migrations and recovery

Forward-only versioned SQL with checksum ledger and migration advisory lock. Each transactional migration updates schema and ledger atomically; checksum mismatch fails startup. Handle large online index migrations explicitly outside an implicit transaction in future versions. Runtime readiness checks connectivity and compatible schema; runtime never auto-migrates under normal worker startup.

Back up database plus encrypted credential records and artifact manifests; keep decryption keys outside those backups. Document restore order and exercise it in integration/release environments. Test crash windows (before/after commit, queue send, model completion and SCM acknowledgement), redelivery, two concurrent workers and lease expiry. GitHub does not automatically redeliver failed webhook deliveries; provide inspection and authorized redelivery/recovery instructions. [GitHub redelivery docs](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks)
