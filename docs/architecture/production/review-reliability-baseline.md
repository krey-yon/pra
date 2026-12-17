# Reliability baseline evidence (R0)

17–18 December 2026 · starting revision `61249d0` · local checkout with unrelated eval edits preserved

This record preserves redacted baseline results for
[the reliability plan](./review-reliability-recovery-plan.md) before behavior changed. Reproduction
fixtures were temporary and are not part of the suite; each merged regression test accompanies its
fix.

## Environment

| Item | Value |
| --- | --- |
| Node | v26.13.0 (satisfies `>=24.22.2`) |
| npm | 11.20.0 (satisfies `>=11.19.1 <12`) |
| PostgreSQL | 16.16 (Homebrew), dedicated role with `CREATEDB` |
| Database URL | local disposable server; integration suites create and drop their own databases |

## Green baseline

| Command | Result |
| --- | --- |
| `npx vitest run src/execution/orchestrator.test.ts src/execution/limits-replay.test.ts src/runtime/github.test.ts src/runtime/generation.test.ts` | 4 files, 91 tests passed |
| `npm run test:integration` (with `TEST_DATABASE_URL`) | 7 files, 51 tests passed |

## Reproduced failure paths

A temporary fixture used one repository, a `console_repository` row with `hourly_run_limit=5`,
`max_concurrent_runs=2`, and the real migration set. Exact console output:

| Scenario | Baseline output | Plan reference |
| --- | --- | --- |
| Six queued runs, hourly limit five, each claimed in turn | `BASELINE hourly: started=0 deferred=6` | R4 — every queued run counts against the window, so none can start |
| PRs A and B uncertain (`publication_intent.status='uncertain'`, runs in `reconciling`), then PR C | `BASELINE concurrency: third claimed=no` | R2.1 — waiting reconciliation work occupies both execution slots |
| Review POST answered `422` with a structured `Validation Failed` body | `BASELINE 422: code=scm_request_failed status=absent` | R1 — status is lost at the HTTP boundary and the outcome becomes generic uncertainty |

## Notes

- The eval directory contained local changes from separate work at the starting revision; they were
  not modified or used as evidence.
- PostgreSQL was unavailable in the original environment; a local PostgreSQL 16 instance was
  provisioned for these runs so the database gates executed instead of skipping.
- The R1 regressions now live in `src/runtime/github.test.ts`,
  `src/execution/orchestrator.test.ts`, `src/execution/store.integration.test.ts` and
  `src/execution/worker.integration.test.ts`.
