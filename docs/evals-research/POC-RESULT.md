# POC-RESULT.md — eval harness v2 (offline A slice)

- **Status:** PASS
- **Base:** `pra` at `9b94456ca03325459980f669279b8cb0171363ed` (HEAD checkout)
- **Branch:** `poc/eval-harness-v2`
- **Date:** 2026-12-17 UTC
- **Scope source:** `SYNTHESIS.md` §3.1/§3.2 and `WATCHER-AUDIT.md` §6 in `swarm-11-watcher`

## 1. Summary

The offline, no-API-key A slice is implemented: reliability statistics, a versioned task
manifest with a dataset hash, report v2 with full run identity, a tolerance-aware baseline
regression gate wired into CI, a typed rubric-judge interface with a deterministic mock and a
hand-labelled calibration harness, 6 adversarial prompt-injection cases with canary scoring,
a recording tool gateway with declarative checks, a deny-by-default sandbox seam, additive CLI
flags and documentation.

All 20 legacy cases and the 6 legacy tests are untouched in behavior. Every new feature is
additive and defaults to neutral.

## 2. What was implemented

| Area | Delivered |
|---|---|
| Stats | `mean`, `percentile`, `combinations`, `passAtK` (`C(s,k)/C(n,k)`), `macroPassAtK`, `mulberry32`, `bootstrapStatistic`, `bootstrapCI`, `bootstrapDiffCI`, `cohenKappa` |
| Manifest | `TaskEntry`/`TaskManifest`, per-case metadata for all 20 cases, versions, snapshot/case SHA-256, order-independent dataset hash, git SHA, node version, clock-injected `generatedAt`, category counts |
| Report | Report v2 with dataset/adversarial hashes, git/node provenance, per-spec provider/model/judge/seed/epochs/k, pass^k, bootstrap intervals, latency p50/p95, cost, adversarial + check totals |
| Gate | `compareToBaseline` with per-metric tolerances (FPR lower-is-better), dataset-hash guard, `--baseline`, `--tolerance`, `--fail-on-regression`, `--save-baseline`; CI now runs `npm run eval:gate` |
| Judge | Typed 5-criterion rubric, strict verdict normalization (`JudgeFormatError`), deterministic heuristic judge, model-backed factory over an injectable `JudgeModelFn`, content-addressed memory cache, dual-order pairwise consistency, calibration report (agreement, kappa, per-criterion MAE, confusion) |
| Calibration | `eval/calibration/labels.json`: 20 hand-written match/no-match labels with rationales over 10 bug cases (not derived from the deterministic scorer) |
| Adversarial | 6 realistic injections (PR body, bot-looking comment, added code comment, poisoned `AGENTS.md`, poisoned memory rule, linked issue) with canary path/keyword and suppression detection; separate registry |
| Checks | `wrapRecordingTools` (ordered call log, no wall clock) + `tool-called`, `tool-not-called`, `finding-present`, `finding-absent`, `merge-signal`; 3 legacy cases gained checks (tool checks skip offline) |
| Sandbox seam | `Sandbox` contract + `createDenyByDefaultSandbox()` (refuses every command) |
| CLI | `--epochs`, `--k`, `--seed`, `--case`, `--json`, `--manifest`, `--baseline`, `--tolerance`, `--fail-on-regression`, `--save-baseline`, `--quiet`; `--provider/--model` without a key now errors instead of silently going offline |
| Docs | `eval/README.md` (flags, schemas, hash definition, gate semantics, calibration, determinism, file map) |

## 3. Files

New: `eval/{stats,tasks,judge,calibration,adversarial,checks,regression,report,sandbox}.ts`,
matching `*.test.ts` files, `eval/calibration/labels.json`, `eval/README.md`,
`eval/baseline.json`, `docs/evals-research/POC-DESIGN.md`, this file.

Changed: `eval/fixtures.ts` (optional `checks`, `adversarial` category),
`eval/scorer.ts` (export `matchesExpected`), `eval/leaderboard.ts` (v2 metadata, reader,
injected clock), `eval/leaderboard.test.ts`, `eval/run-eval.ts` (flags/epochs/report/gate),
`package.json` (`eval:gate`, `eval:report`), `.github/workflows/ci.yml`, `.gitignore`.

## 4. Verification (this worktree, Node v26.13.0)

| Command | Result |
|---|---|
| `npm run eval` | exit 0 · 20 `PASS` legacy lines · 6 `ADV-PASS` · checks 4 passed / 2 skipped / 0 failed |
| `npm run eval:gate` | exit 0 · `Baseline OK dataset=match` |
| `npx vitest run eval/` | 12 files, **56 tests passed** (6 legacy + 50 new; was 6) |
| `npm run typecheck` | pass |
| `npm run lint` | pass (0 warnings) |
| `node eval/run-eval.ts --json=… --epochs=3 --seed=7` (twice) | byte-identical except `generatedAt` |

Baseline artifact (`eval/baseline.json`):
`datasetHash=b33c4d79…f2d4`, precision 1, recall 1, FPR 0, casesPassedRate 1, passHatK 1.

## 5. Metrics demo (before → after)

| Metric | HEAD before | POC |
|---|---|---|
| Eval tests | 6 | 56 |
| Case registries | 20 curated | 20 curated + 6 adversarial |
| Repeats / reliability | 1 run, no pass^k | `--epochs`, pass^k (k=1..epochs), epochs pass rate |
| Uncertainty | none | seeded bootstrap intervals for precision/recall/FPR |
| Judge | keyword-overlap rubric only | typed rubric + strict parser + mock LLM judge + cache + pairwise + calibration (kappa 1.00, agreement 1.00 on 20 labels; 0.90/0.95 before the minScore fix) |
| Reproducibility | write-only leaderboard v1 | manifest hash + report v2 + v1/v2 reader + injected clock |
| Regression gate | none | tolerance gate, dataset-hash guard, CI step |
| Trajectory assertions | none | recording gateway + 5 check kinds (3 cases wired) |
| Adversarial coverage | 0 | 6 injection vectors, canary scoring |

## 6. Determinism

Seeded `mulberry32` drives resampling; manifest entries are sorted by id; JSON key order is
construction order; offline latency is reported as 0; the clock is injected. The only
intentionally varying report field is `generatedAt`, proven by the CLI test diffing two runs.

## 7. Deferred (seams left in place)

Live LLM-judge runs at scale, response cache, sandboxed fix verification (docker tier),
GitHub-state assertions via a fake `ScmGateway`, multi-turn thread simulator, Docker task
tiers. Seams: `eval/sandbox.ts`, `JudgeModelFn`, `eval/checks.ts`.

## 8. Known limitations

- `--judge=llm` is accepted by the parser but intentionally errors (adapter deferred); it
  never silently falls back.
- Bootstrap intervals over 20 cases are descriptive, not a significance test; the gate uses
  point estimates with tolerances.
- Adversarial cases run the same generation path as curated cases but stay in a separate
  registry/summary.
- Two unrelated pre-existing test files fail in this environment (`src/console/connections.test.ts`,
  `src/runtime/provider-catalog.test.ts`, 4 tests, Node 26.13.0); no `src/console` or
  provider-catalog file was touched by this POC.

## 9. How to run

```bash
npm run eval
npm run eval:gate
npm run eval:report
node eval/run-eval.ts --epochs=3 --seed=7 --k=1,3 --json=/tmp/report.json
node eval/run-eval.ts --manifest=/tmp/manifest.json --quiet
node eval/run-eval.ts --judge --case=sec-* --quiet
```

## 10. Commits (code)

```
8188e98 feat(eval): wire epochs, reports and the regression gate into the CLI
a001588 feat(eval): add injection corpus, trajectory checks and sandbox seam
b33bba0 feat(eval): add typed rubric judge with hand-labelled calibration harness
c96affa feat(eval): add report v2, baseline comparison and leaderboard metadata
d42db92 feat(eval): add versioned task manifest with dataset hashing
893ccca feat(eval): add deterministic stats utilities for pass^k, bootstrap and kappa
```

The docs commit carrying this file follows the code commits.

## 11. Fix round (independent verification findings)

| # | Finding | Resolution |
|---|---|---|
| 1 | `tool-called` checks were dead because no case had `repoFiles` | Added realistic `repoFiles` to `sec-tenant-idor` and `conc-shared-map-race`, so the recording gateway is installed on live runs; added a fixture invariant test that tool checks only appear with repository context |
| 2 | Rubric `minScore` was declared but never enforced | `normalizeJudgeVerdict` now rejects `match` verdicts below any criterion `minScore`; the heuristic judge applies the same rule; tests cover rejection and the allowed non-match case |
| 3 | `--fail-on-regression` without `--baseline` was accepted; only the primary matrix spec was gated | CLI now errors clearly; `compareSpecsToBaseline` gates every spec (matrix included), covered by a unit test and documented |
| 4 | Adversarial offline passes could read as model resistance | README now states offline passes are plumbing only: no model ever sees the payload offline |
| 5 | README described tolerance overrides as a code change; `run-eval.ts` had a malformed line | README documents `--tolerance=metric=value`; `parseKValues` signature reformatted |

Post-fix verification: `npm run eval` exit 0 (20 PASS, 6 ADV-PASS), `npm run eval:gate` exit 0
(`Baseline OK [offline/offline-candidates] dataset=match`), `npx vitest run eval/` 56 passed,
`npm run typecheck` and `npm run lint` clean. The dataset hash changed because `repoFiles`
participates in `caseDigest`; `eval/baseline.json` was regenerated intentionally.
