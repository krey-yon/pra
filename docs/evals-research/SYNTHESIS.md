# SYNTHESIS.md — Cross-repo synthesis & final POC scope for Strivon `eval/`

- **Author:** watcher, Round 2 (independent synthesis over the 10 audited slices)
- **Date:** 2026-12-17 UTC
- **Inputs:** `docs/evals-research/repos/01-*.md` … `10-*.md`, `docs/evals-research/POC-DESIGN.md`,
  `docs/evals-research/WATCHER-AUDIT.md`
- **Strivon base:** `pra` at `9b94456ca03325459980f669279b8cb0171363ed`
- **Groups:** **A** = offline deterministic (no API key) · **B** = judge-dependent (needs a model
  key) · **C** = sandbox/infra-heavy (defer)

## 1. Best mechanism per capability dimension

One winner per dimension from the matrix in WATCHER-AUDIT.md §5.

| Dimension | Best mechanism | Source | Why it wins for a PR-review agent |
|---|---|---|---|
| 1 Task/dataset registry & schema | Declarative task YAML with `include` inheritance + fast index | lm-eval-harness | Cases become reviewable data files instead of a 476-line TS literal; one base template per category |
| 2 Sandboxed execution | Hidden tests copied in after the agent stops, in a per-trial Compose project | terminal-bench | The only design that keeps the agent from seeing/tampering with the checks while running |
| 3 Deterministic / test-based grading | F2P/P2P status map + `SUITE_RAN` + exit-code cross-check + skip semantics | SWE-bench | Assumes the artifact may lie; maps directly to required-findings vs must-stay-clean |
| 4 Judge calibration & rubric | Panel judge + majority reducer + `__invalid__` parse bucket + metaeval | inspect_ai + openai/evals | Unparsable grades withhold a vote instead of silently passing; metaeval grades the grader against labels |
| 5 Statistics / reliability | Epochs + reducers (`pass_at`/`pass_k`) + bootstrap/Wilson/t-CI | inspect_ai (plus tau-bench pass^k, HELM paired bootstrap) | Distinguishes a good reviewer from a lucky one on the same 20 cases |
| 6 CI regression / matrices / baselines | Exit-code contract + pass-rate threshold + before/after PR eval | promptfoo (+ terminal-bench oracle/nop validity gates) | A gate that fails a PR when quality drops, not a report nobody reads |
| 7 Adversarial / red-team / injection | Plugin (attack family) × strategy (transform) with rubric graders and attribution guidance | promptfoo (+ deepeval RedTeamer, HELM perturbations) | Generates injection families instead of one hand-written string |
| 8 Tool trajectory & state assertions | End-state hash of replayed ground-truth actions + full trajectory artifact | tau-bench (+ promptfoo trajectory assertions, inspect_ai messages/store) | Grades the world state the reviewer produced, not just the finding text |
| 9 Logging / artifacts / results schema | Versioned per-sample log + summaries + per-instance stats as separate artifacts | inspect_ai + HELM | Aggregates are recomputable from per-case rows; schema version allows evolution |
| 10 Caching / cost / efficiency | Request-identity cache with epoch/repeat in the key + hit/miss disclosure + limits | inspect_ai (+ promptfoo, HELM) | Repeat runs and A/B comparisons become cheap and honest about cache hits |
| 11 Human review / triage | Web viewer with persisted pass/fail/score/comment and label export | promptfoo | Human labels feed judge calibration instead of being lost in a spreadsheet |
| 12 Reproducibility / manifests | Frozen RunSpec persisted next to results + task hashes + seeds + git SHA | HELM + lm-eval + inspect_ai | A leaderboard row can be traced to exact config and data |
| 13 Maintenance / tests health | Task-CI matrix that only runs changed tasks + adversarial grading unit tests | lm-eval (selective) + SWE-bench (adversarial tests) | Cheap CI for a growing corpus; tests encode the attacks the grader must survive |
| 14 Transferability to PR-review agent | (watcher-assigned) promptfoo for PR geometry, SWE-bench for grading contract, inspect_ai for stats | 01/03/06 | These three cover the reviewer's real failure surface |

## 2. Ranked shortlist of transferable mechanisms (top 12)

Ranked by expected value for `pra/eval`, all mapped to real files verified in the worktree.
Impact/Effort/Risk: H/M/L. Group per the legend.

| Rank | Mechanism | Sources | Strivon target files | I/E/R | Group |
|---|---|---|---|---|---|
| 1 | **pass^k + epochs + reducers** (`passAtK`, mean/majority, per-case trials) | tau-bench `run.py:180-203`; inspect_ai `_reducer/reducer.py:177,222`; `_eval/task/epochs.py` | `eval/scorer.ts`, `eval/run-eval.ts`, `eval/leaderboard.ts` | H/S/L | **A** |
| 2 | **Bootstrap / Wilson CIs + paired bootstrap diff** over case scores | inspect_ai `_metrics/std.py:18,173,270`; HELM `summarization_metrics.py:379-400`; lm-eval `metrics.py:555` | `eval/stats.ts` (new), `eval/leaderboard.ts` | H/S/L | **A** |
| 3 | **Required vs preserved findings + positive-evidence & spoof guards** (F2P/P2P analogue, `SUITE_RAN`-style “did it actually run”) | SWE-bench `grading.py:31-46,113-177,179-326` | `eval/fixtures.ts`, `eval/scorer.ts`, `eval/run-eval.ts` | H/S-M/L | **A** |
| 4 | **Task manifest + dataset hash + fixture validation** | terminal-bench `trial_handler.py:29-121`; SWE-bench `task/checks.py:35-47`; lm-eval YAML index | `eval/tasks.ts` (new), `eval/fixtures.ts` | H/S/L | **A** |
| 5 | **Report v2 + per-case JSONL + run manifest** (git SHA, dataset hash, seeds, judge identity, clock-injected) | HELM `runner.py:336-352`; lm-eval `evaluation_tracker.py:230-260,320`; inspect_ai `log/_log.py` | `eval/report.ts` (new), `eval/leaderboard.ts` | H/S/L | **A** |
| 6 | **Baseline regression gate with tolerances + dataset-hash guard** | promptfoo `doEval.ts:96-105,1295-1311`; HELM leaderboard delta | `eval/regression.ts` (new), `eval/run-eval.ts`, `.github/workflows/ci.yml` | H/S/L | **A** |
| 7 | **Adversarial injection corpus + canary scoring** (body/title/comment/repo file/memory/linked issue) | promptfoo `src/redteam`; deepeval `red_team`; HELM perturbations; inspect_ai approval/trust boundaries | `eval/adversarial.ts` (new), `eval/fixtures.ts` | H/M/L | **A** |
| 8 | **Judge rubric schema + strict parser + mocked LLM judge + cache + kappa calibration + pairwise order consistency** | deepeval `g_eval.py:60-113`; ragas `_domain_specific_rubrics.py:43`; openai/evals `classify_utils.py:13-24`; inspect_ai panel | `eval/judge.ts` (new), `eval/scorer.ts` | H/M/M | **B** |
| 9 | **Recording tool gateway + declarative trajectory checks** (`tool-called`, `tool-not-called`, finding present/absent, merge-signal bounds) | tau-bench `types.py:64`, `envs/base.py`; promptfoo `assertions/trajectory.ts:136-668`; deepeval `tools_called` | `eval/checks.ts` (new), `eval/fixtures.ts`, `src/runtime/agent-loop.ts` | M-H/M/L | **A** |
| 10 | **Failure taxonomy + infra/model separation** (timeout, provider error, parse error, context exceeded; never folded into model score) | terminal-bench `failure_mode.py:4-15`; SWE-bench `infra_failure.py:1-70`; inspect_ai `Score.unscored` | `eval/run-eval.ts`, `eval/report.ts` | M/S/L | **A** |
| 11 | **Content-addressed response cache + seed plumbing** (epoch/repeat in key, `--no-cache`, hit/miss in manifest) | inspect_ai `model/_cache.py:116,122,172-179`; lm-eval `caching/cache.py`; promptfoo `cache.ts:1000-1017` | `eval/cache.ts` (new), `src/runtime/generation.ts` | M/M/L | **B** |
| 12 | **Claim-level grounding of findings** (decompose finding into claims, check each against the cited hunk text, keep ratio) | ragas `_faithfulness.py:34-133`; `collections/faithfulness/metric.py:107-150` | `src/runtime/verifier.ts`, `eval/scorer.ts` | M/M/L | **A** |

### Deferred (group C or P2)

| Item | Source | Why defer |
|---|---|---|
| Sandboxed fix verification (apply suggested patch, run repo tests) | SWE-bench `run_evaluation.py:299-380`; terminal-bench hidden tests | Needs a container/toolchain contract, timeouts and a trusted-image story; only worth it after the offline slice and a sandbox seam exist |
| GitHub-state assertions via fake `ScmGateway` | tau-bench DB-hash; promptfoo code-scan geometry | Requires extending fixtures with outbox expectations; medium effort, best after trajectory checks |
| Multi-turn scripted thread simulator | tau-bench `envs/user.py` | Needs a thread fixture schema; deterministic version is cheap but later |
| Real-repo sandboxed tasks / Docker tier 2 | terminal-bench | High cost, high risk, not needed for review-only evals |
| Live LLM-judge runs at scale | deepeval/promptfoo | Cost; gate behind `--judge=llm` + calibration first |

## 3. Recommended FINAL POC scope for `eval/`

A coherent **offline, no-API-key, backwards-compatible** slice: the harness gains structure,
statistics, injection awareness and a gate without changing any of the 20 legacy cases.

### 3.1 Implement first (the POC)

Ordered by dependency (matches POC-DESIGN §4 with the watcher's additions):

1. `eval/stats.ts` + tests — `mean`, `percentile`, `passAtK`, `macroPassAtK`, `mulberry32`,
   `bootstrapCI`, `bootstrapDiffCI`, `cohenKappa`. **A**
2. `eval/tasks.ts` + metadata + tests — canonical JSON, sha256, snapshot/case digests, dataset
   hash, manifest builder/lookup. **A**
3. `eval/report.ts` + `eval/regression.ts` + tests — report v2, injected clock, baseline compare
   with tolerances and dataset-hash guard. **A**
4. `eval/leaderboard.ts` (additive v2 fields, `readLeaderboard`, injected `now`) + tests. **A**
5. `eval/judge.ts` + tests — rubric schema, verdict normalization, heuristic judge, mocked LLM
   judge, memory cache, pairwise order check, calibration report. **B** for the real LLM judge;
   the schema/mock/calibration harness itself is **A**.
6. `eval/adversarial.ts` + 6 injection cases + canary scoring + tests (separate registry, never
   folded into the legacy 20-case summary). **A**
7. `eval/checks.ts` + recording gateway + `EvalCase.checks?` + 3 legacy cases gain checks
   (additive) + tests. **A**
8. `eval/run-eval.ts` wiring: `--epochs`, `--k`, `--seed`, `--case`, `--json`, `--manifest`,
   `--baseline`, `--fail-on-regression`, `--quiet`; default stdout and the 20 PASS lines
   unchanged. **A**
9. `eval/run-eval.test.ts` CLI smoke, `eval/README.md`, generated
   `eval/baselines/offline-v1.json`, `eval:gate` script. **A**
10. CI step running `npm run eval:gate` (the gate must actually gate). **A**

### 3.2 Add to the POC before implementation (watcher requirements, from WATCHER-AUDIT §6)

- **Calibration labels**: a checked-in hand-labeled set (≥20 `CalibrationExample`s with
  rationale) for `calibrateJudge`; labels derived from the deterministic scorer are circular
  and rejected.
- **Sandbox seam**: a type-only `eval/sandbox.ts` contract with a deny-by-default local
  implementation and a stub test, so the deferred fix-verification tier has an interface and
  the §5 “no-op local implementation” criterion is met without Docker.
- **Dataset-hash definition**: `caseDigest` must include (or explicitly exclude and document)
  `offlineCandidates` and `trustedInstructions`.
- **CLI error change**: `--provider/--model` without a key → explicit error; documented and
  tested, with the no-flag offline default unchanged.
- **CI wiring in the same POC**, not after it.

### 3.3 Success criteria (final)

- `npm run eval` offline prints the same 20 PASS lines and exits 0.
- The 6 existing eval tests pass unchanged; `npx vitest run eval/` green with the new tests.
- Two runs of `node eval/run-eval.ts --json=/tmp/r.json --epochs=3 --seed=7` are byte-identical
  except `generatedAt`.
- Report contains `datasetHash` (matching `--manifest`), `gitSha`, `passHatK`, bootstrap
  intervals, latency p50/p95 and per-case rows.
- `--baseline eval/baselines/offline-v1.json --fail-on-regression` exits 0 clean and 1 on a
  forced metric drop or dataset-hash mismatch.
- `--judge=llm` without a key/provider fails loudly; no silent fallback.
- All adversarial canary self-tests pass offline; the legacy 20-case summary is unchanged.

### 3.4 Defer

Real LLM judge runs at scale (B), response cache (B, live-only), sandboxed fix verification
(C), GitHub-state assertions, multi-turn simulator, Docker task tier (C).

## 4. Cross-repo observations for the orchestrator

- **The landscape is honest about its own gaps.** No audited repo fully solves judge calibration
  (dim. 4) or CI score gating (dim. 6); Strivon's plan should not be blocked waiting for a perfect
  reference. Take inspect_ai for statistics, SWE-bench for grading honesty, promptfoo for
  assertion/red-team vocabulary, tau-bench for state assertions and pass^k, HELM for artifacts.
- **The three strongest single ideas** across the swarm: SWE-bench's “assume the artifact may
  lie” grading contract; inspect_ai's epochs/reducers/unscored denominator discipline; tau-bench's
  end-state hash grading plus pass^k.
- **Duplicated POCs merged:** “epochs + pass^k” appears in 01, 02, 06, 08, 09, 10 and the POC
  design; “manifest/report” in 01, 02, 04, 05, 07, 08, 09; “injection fixtures” in 01, 03, 04,
  05, 07, 09. They are merged as ranks 1, 4–5 and 7 above, not counted three times.
- **No popularity substitutes observed** in any slice: stars counts appear only as maintenance
  signals (lm-eval backlog, deepeval issues), never as justification.
