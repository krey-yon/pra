# ADR 0002 — Durable execution, lease fencing, eager superseding, and Check Runs

Date: 2026-12-01. Status: accepted.

Context: GitHub webhooks, queue deliveries, long LLM runs, and GitHub review mutations fail independently. Naive job workers post duplicate comments after timeouts, leak stale reviews on outdated commits after force-pushes, or let unprivileged users trigger or abort executions.

Decision: Persist webhook deliveries atomically in PostgreSQL (`strivon.webhook_delivery` + `strivon.outbox_message`), lease `strivon.review_run` records using UUID `owner_token` + monotonic `fence` + 60s TTL renewed every 10s, gate remote writes with `strivon.publication_gate` and reconcilable hidden HTML markers (`<!-- strivon:run:<id> -->`), eagerly supersede stale active `review` runs when a newer `requestedHead` is admitted, check collaborator permissions in the worker (`canExecute`) before executing `/cancel` or generating output, and emit optional GitHub Check Runs (`Strivon Review`, configurable blocking via `.strivon.yml` `fail_on:`).

Alternatives: External workflow engines like Temporal or Redis-backed queues (rejected: adds operational moving parts for single-VPS self-hosting when PostgreSQL is already required); stateless webhook handlers (rejected: no crash recovery or publication deduplication).

Consequences: All durability invariants rest on transactional PostgreSQL guarantees tested via real Postgres integration tests (`src/execution/store.integration.test.ts` and `worker.integration.test.ts`). Enabling optional merge-blocking Checks requires `Checks: Read & write` permission on the GitHub App and graceful degradation when omitted.
