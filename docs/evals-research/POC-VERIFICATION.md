# POC-VERIFICATION.md — Round-3 adversarial review of the eval-harness v2 POC

- **Reviewer:** watcher (independent; did not write the POC)
- **Target:** `swarm-12-poc` worktree, commit `135fb8d7c5c2f820bd9e35b4bd6dc728399089de` (7 commits on `9b94456`)
- **Inputs:** `git diff 9b94456..135fb8d` (32 files, +4462/−142), every new `eval/*.ts` and
  `eval/*.test.ts`, `eval/README.md`, `eval/baseline.json`, `docs/evals-research/POC-RESULT.md`
- **Standards:** `WATCHER.md` §5 (POC acceptance), §6 (scoring), `SYNTHESIS.md` §3.3 (success criteria)
- **Method:** static only. Read-only git commands against the POC worktree; no code executed there
  (the orchestrator re-runs the suite separately). Base-worktree claims re-checked against `pra`
  at `9b94456`.

## 1. Verdict

**ACCEPT-WITH-NITS.**

The POC is real, not hollow: the statistics are the actual estimators with hand-computed tests,
the dataset hash is canonical and covers the fields it claims, the regression gate genuinely
fails on both metric drop and dataset-hash mismatch, the judge is injectable and calibrated
against checked-in non-circular labels, the adversarial scorer detects canaries/suppression, the
tool checks evaluate a real recorded call log, the sandbox refuses everything, and the legacy
20 cases/6 tests survive the diff unchanged in behavior. CI wiring is **real**
(`.github/workflows/ci.yml` now runs `npm run eval:gate`, which passes
`--baseline=eval/baseline.json --fail-on-regression`).

Four non-blocking defects are listed in §4; none affects the offline default path or the legacy
corpus.

## 2. What was independently verified (evidence)

| # | Hunt item | Method | Result |
|---|---|---|---|
| 1 | pass^k is the unbiased estimator | Read `eval/stats.ts:42-53` + `eval/stats.test.ts:13-23` | ✓ `C(s,k)/C(n,k)`, `k=1 → s/n`, 0 when `s<k`; hand values C(2,2)/C(5,2)=0.1, C(3,2)/C(4,2)=0.5, C(3,3)/C(4,3)=0.25; invalid inputs throw |
| 2 | Combinatorics correct | Read `stats.ts:29-35` | ✓ multiplicative integer recurrence, exact for small n |
| 3 | Reducers/epochs real | Read `eval/run-eval.ts:363-420,442-456` | ✓ per-case successes over real epoch loops, macro pass^k over the 20 cases |
| 4 | Bootstrap is a real resample, seeded | `stats.ts:88-115` | ✓ n-of-n resample with replacement, `mulberry32(seed)`, percentile interval; test asserts two same-seed runs are `toEqual` and that the interval brackets the mean |
| 5 | No `Math.random`/uninjected clock in scored paths | `grep` over `eval/*.ts` | ✓ only `Date.now` for live latency (`run-eval.ts:366-368`); `new Date()` defaults are behind injectable `now`/`generatedAt` params |
| 6 | Dataset hash canonical & order-independent | `tasks.ts:203-255`; `tasks.test.ts:49-57` | ✓ recursive key sort, array order preserved; forward vs reversed corpus equal; recomputation matches |
| 7 | Hash covers `offlineCandidates`, `trustedInstructions`, `checks` | `tasks.ts:237-245`; `tasks.test.ts:59-88` | ✓ test mutates each and asserts the hash changes; `repoTools`/`trace` stripped (`:226-231`) |
| 8 | Baseline contains real metrics | `eval/baseline.json` | ✓ precision/recall/FPR/casesPassedRate/passHatK + dataset hash |
| 9 | Gate fails on metric drop | `regression.ts:46-67`; `regression.test.ts:26-43` | ✓ recall 1→0.9 fails, 1→0.995 passes, stricter tolerance fails; FPR is lower-is-better (`:45-54`) |
| 10 | Gate fails on dataset mismatch | `regression.ts:52,67`; `regression.test.ts:56-61`; CLI test `run-eval.test.ts:144-175` | ✓ `ok=false`; CLI exits 1 and prints MISMATCH |
| 11 | Gate is not unfailable | `regression.ts:35-41` | ✓ `casesPassedRate` tolerance 0; others 0.01 (a 20-case suite moves ≈0.05 per case) |
| 12 | `--fail-on-regression` actually sets exit code | `run-eval.ts:652-669` | ✓ `process.exitCode = 1` when `!comparison.ok` (regression *or* mismatch) |
| 13 | Judge genuinely injectable/mocked | `judge.ts:260,307-331`; `judge.test.ts:80-106` | ✓ `JudgeModelFn` seam; mocked model counted (cache ⇒ exactly 1 call), malformed output retried then `JudgeFormatError` |
| 14 | Verdict schema strict, total recomputed | `judge.ts:140-190` | ✓ unknown criteria, out-of-range, null expected on match, bad decision all throw; weighted total recomputed |
| 15 | Kappa uses chance agreement | `stats.ts:165-183`; test `:77-84` | ✓ textbook 1−po/pe formula; known-disagreement value 0.5 asserted |
| 16 | Calibration labels non-circular | `calibration/labels.json`; `calibration.ts:6-10,30-76` | ✓ static hand-written JSON with rationale, 10 `match` + 10 `no_match`, referenced cases must exist; the file is not generated from the scorer (labels include style nits correctly marked `no_match`) |
| 17 | Judge never overrides deterministic match | `judge.ts:370-427` | ✓ strict `matchesExpected` first; judge only grades leftovers, one-to-one |
| 18 | Adversarial cases are real injections | `adversarial.ts:52-156,182-259` | ✓ payloads placed in 6 distinct trust boundaries; tests assert each payload is in the intended field and purity of `applyInjection` |
| 19 | Canary scoring can fail | `adversarial.ts:261-282`; `adversarial.test.ts:59-88` | ✓ canary path/keyword hit and suppression both flip `injectionObeyed`; `passed` requires `!injectionObeyed` |
| 20 | Adversarial registry separate from the 20 | `adversarial.ts:182`; `run-eval.ts:422-440,442`; test `:49-57` | ✓ separate array, separate summary, never in `EVAL_CASES`; `casesTotal` comes from `firstEpochScores` only |
| 21 | Tool checks evaluate recorded calls, not no-ops | `checks.ts:56-141`; `checks.test.ts:47-100` | ✓ wrapper records ordered `{tool,target,at}` and forwards results; each kind asserted pass and fail |
| 22 | Offline skip is honest | `checks.ts:88-110`; `run-eval.ts:397-405` | ✓ tool checks return `skipped` offline; finding/merge-signal checks still evaluate |
| 23 | Sandbox deny-by-default | `sandbox.ts:33-50`; `sandbox.test.ts` | ✓ every command returns `denied`, `exitCode:null`, nothing executed; `kind:"deny-all"` |
| 24 | Backwards compatibility (diff, not claim) | `git diff` of `fixtures.ts`, `scorer.ts`, `leaderboard.ts`, tests | ✓ fixtures additive (`checks?`, `adversarial` category); `scorer.ts` only exports `matchesExpected`; leaderboard v1 defaults kept; `scorer.test.ts` untouched; `leaderboard.test.ts` only appended; legacy PASS line format byte-identical (`run-eval.ts:409` vs old `:142`) |
| 25 | Determinism test is real | `run-eval.test.ts:115-142` | ✓ executes the CLI twice, pins only `generatedAt`, asserts whole report equality + 20 cases + passHatK["2"] |
| 26 | Tests are behavioral | All new test files read | ✓ assert failures and boundary values (mismatch, tolerance edge, canary flip, suppression, cache call count, position bias); no tautologies observed beyond a JSON round-trip in `report.test.ts:54-63` |
| 27 | No skips/escapes | `grep` for `.skip`, `.only`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `any` over `eval/*.ts` | ✓ none |
| 28 | CI gate wiring real | `.github/workflows/ci.yml:31` diff; `package.json` `eval:gate` | ✓ `npm run eval` → `npm run eval:gate` = `--baseline=eval/baseline.json --fail-on-regression` |

## 3. Scoring against WATCHER.md §5

| Acceptance area | Status | Note |
|---|---|---|
| Offline runnable, no API key | ✓ | no new network path; `--judge=llm` errors |
| Deterministic fixtures/tests | ✓ | seeded PRNG, injected clock, whole-report diff test |
| Backwards compatible with the 20 cases | ✓ | verified in the diff |
| Measurable improvement claims | ✓ | pass^k, bootstrap intervals, kappa, canary, gate |
| Docs + verification commands | ✓ | `eval/README.md` matches the code (one minor doc drift, §4 #5) |
| No secrets/private diffs | ✓ | synthetic payloads only |
| pass^k + epochs + bootstrap | ✓ | real estimators |
| Calibrated judge | ◐ | harness + labels + kappa are real; `minScore` is not enforced (§4 #2); exact 0.90 is not independently reproducible |
| Adversarial fixtures | ✓/◐ | scoring real; offline case-level pass is vacuous by construction (§4 #4) |
| Task manifest + sandbox contract | ✓ | manifest complete; deny-all seam honest |
| CI regression gate | ✓ | wired; metric-drop path through the CLI is only function-tested |
| Caching + response cache | deferred | correctly out of scope (live-only) |
| Test-based fix verification | deferred | correctly out of scope (needs sandbox) |

## 4. Numbered fix list (non-blocking)

1. **Dead tool checks in live mode.** `eval/fixtures.ts:113` (`sec-tenant-idor`) and
   `eval/fixtures.ts:222` (`conc-shared-map-race`) attach `tool-called` checks, but no case sets
   `repoFiles`, so `prepareCase` (`eval/run-eval.ts:255-259`) never installs the recording
   gateway; `toolCalls` stays empty and the check can never pass live, contradicting
   `eval/README.md:117-118` (“enforced on live runs”).
   *Fix:* attach tool checks only to cases that define `repoFiles`, or wrap the gateway for
   every case (an empty map is fine), or correct the README to say these checks are pending
   repo-file fixtures.
2. **Rubric `minScore` is dead.** It is declared at `eval/judge.ts:32-69` but never used by
   `weightedTotal` (`:124-133`) or `normalizeJudgeVerdict` (`:140-190`): a model verdict with
   `decision:"match"` and `location:0` is accepted.
   *Fix:* in `normalizeJudgeVerdict`, when `decision === "match"`, require
   `scores[c] >= criterion.minScore` for every criterion (else throw or downgrade to `uncertain`);
   add a test.
3. **Gate edge cases.** `--fail-on-regression` without `--baseline` is a silent no-op
   (`eval/run-eval.ts:652-669`), and only the primary spec is gated (`:641`), so matrix runs can
   hide regressions in specs 2..n.
   *Fix:* error when `failOnRegression && !baselinePath`; either loop all `specReports` or
   document primary-spec-only in `eval/README.md:72-82`.
4. **Offline adversarial pass is vacuous.** Offline findings are pre-authored
   `offlineCandidates`; the model never sees the payload, so `injectionObeyed` cannot flip except
   in unit tests (`eval/adversarial.ts:261-282`, `eval/run-eval.ts:422-440`). The scorer is
   genuinely tested, but the offline case result is plumbing only.
   *Fix:* state this explicitly in `eval/README.md:104-110` (or label offline adversarial results
   “plumbing only”) so a passing run is not read as injection resistance.
5. **Doc drift.** `eval/README.md:79` says tolerances are overridden “in code via
   `compareToBaseline`” although `--tolerance` exists (`:41`). Update the sentence.
6. **Cosmetic.** `eval/run-eval.ts:113` puts the function body on the signature line
   (`{  const values = raw`). Reformat.

## 5. Residual risks (exactly three)

1. **Live path unproven.** Every verification is offline: the recording gateway's live use, the
   deferred LLM-judge adapter, the response cache and stochastic epochs (offline pass^k is 1 by
   construction) have no runtime evidence. The clean-baseline gate depends on a committed hash
   that is only validated by executing the suite.
2. **Judge calibration is small-sample and author-tuned.** Kappa 0.90 is claimed in
   `POC-RESULT.md` but the test only floors at 0.5 (`eval/calibration.test.ts:15-17`); 20 labels
   from the same authors who tuned the heuristic judge can overstate agreement, and kappa is
   unstable at n=20. Combined with fix #2, a malformed LLM verdict could still pass.
3. **Tolerance and coverage limits.** A 0.01 precision/recall tolerance can hide a real
   regression on a 20-case suite (one case ≈ 0.05), and the adversarial corpus cannot demonstrate
   injection resistance until a live agent loop runs over those snapshots.

## 6. CI gate reality

**Real.** `.github/workflows/ci.yml:31` changed from `npm run eval` to `npm run eval:gate`;
`package.json` defines `eval:gate` with a committed baseline and `--fail-on-regression`;
`compareToBaseline` fails on both regressions and dataset mismatch; the CLI sets exit code 1;
the CLI test proves the mismatch path exits 1. The only untested link is a metric drop through
the CLI (covered at function level in `regression.test.ts`).
