# WATCHER-AUDIT.md — Round-2 independent audit of 10 repo slices + harness POC design

- **Auditor:** watcher (independent of the 10 repo workers and the POC designer)
- **Rubric:** `docs/evals-research/WATCHER.md` (§1 done predicate, §6 0–2 scheme)
- **Date:** 2026-12-17 UTC
- **Inputs:** `docs/evals-research/repos/01-*.md` … `10-*.md` from sibling worktrees + `swarm-12-poc/docs/evals-research/POC-DESIGN.md`
- **Method:** read every slice fully; checked identity blocks; independently opened cited paths in the cached clones (`.research-cache/` in each worktree) and re-counted verifiable numbers. No worker output was trusted on faith.

## 1. Executive verdict

| Metric | Result |
|---|---|
| Slices audited | 10 |
| **ACCEPT** | **10** |
| REWORK | 0 |
| GAP | 0 |
| POC design | **ACCEPT** (with 3 implementation notes, §6) |
| Overall run verdict (§6.4) | **PASS** |

Every slice records the full commit SHA, a reproducible inspection method and a dense
`path:line @ sha` evidence ledger. Spot checks found **no fabricated citations, no
popularity-only claims, no generic filler**. Low-severity nits are listed per slice; none
justifies rework.

> **C8 adaptation (documented, not silent):** the workers were never given the 14-dimension
> matrix template (it lived in the watcher worktree), so C8 is scored as *"structured coverage
> sufficient to fill the matrix row"* rather than literal matrix presence. Everything else is
> scored exactly as written in WATCHER.md §6.

## 2. Independent evidence spot-checks (watcher-run)

Each check re-opened the claim in the cached clone at the reported SHA.

| # | Slice | Claim checked | Result |
|---|---|---|---|
| 1 | 01 | `pass_at`/`pass_k` in `scorer/_reducer/reducer.py` | ✓ lines 178/223, functions present |
| 2 | 01 | `bootstrap_stderr`/`ci_wilson` in `scorer/_metrics/std.py` | ✓ lines 18/270 |
| 3 | 02 | “13,983 task YAML files” | ✓ exact count `find … -name '*.yaml' \| wc -l` = 13983 |
| 4 | 02 | `--check_integrity` calls a missing test file | ✓ `evaluator_utils.py:66,85` references `tests/test_version_stable.py`; file absent |
| 5 | 02 | `requires-python >= 3.10` at `pyproject.toml:18` | ✓ |
| 6 | 03 | `--fail-on-error` documented but absent in `src/commands/eval.ts` | ✓ 0 hits in source; documented at `site/docs/integrations/ci-cd.md:115` |
| 7 | 03 | `WILSON_Z_95` in `repeatStability.ts` | ✓ line 1, `unstable` field present |
| 8 | 04 | “463 eval YAMLs” | ✓ exact count |
| 9 | 04 | half-sample “bootstrap” std | ✓ `metrics.py:21-23` resamples half the values and takes `np.std` |
| 10 | 05 | `must`/`must_not` in `dataset/expectations.py` | ✓ lines 46–47 |
| 11 | 06 | `SUITE_RAN` guard | ✓ `grading.py:31`, used at `:155` |
| 12 | 06 | “57 parsers in PARSER_REGISTRY” | ✓ registry at `log_parsers/__init__.py:69`; 57 entries counted |
| 13 | 07 | `safe_nanmean` is the only aggregate | ✓ `utils.py:46` |
| 14 | 07 | answer-relevancy score fn | ✓ `_answer_relevance.py:114` |
| 15 | 08 | worst-case aggregation | ✓ `metric.py:253` |
| 16 | 08 | paired bootstrap only in summarization | ✓ `summarization_metrics.py:379`; grep shows no other bootstrap in `src/helm/benchmark` |
| 17 | 09 | oracle/nop CI gates | ✓ `.github/workflows/test-tasks.yaml:17-24`; summary fails on oracle fail / nop pass |
| 18 | 09 | “241 tasks” | ✓ 241 dirs under `original-tasks/` |
| 19 | 10 | pass^k implementation | ✓ `tau_bench/run.py:180-203` (`C(c,k)/C(n,k)` averaged over tasks) |
| 20 | POC | `eval/fixtures.ts` 476 lines, `eval/scorer.ts` 243 lines | ✓ exact |
| 21 | POC | all 20 cases `maxAllowedFalsePositives: 0`; no case sets `repoFiles` | ✓ 20 occurrences; `repoFiles` only in the type/helpers |
| 22 | POC | 6 existing eval tests | ✓ 2 in `scorer.test.ts` + 4 in `leaderboard.test.ts` |
| 23 | POC | leaderboard written only on live/matrix; exit 1 on failure | ✓ `run-eval.ts:180-184` |

All 23 checks matched. Clone HEADs in the sampled worktrees equalled the reported target SHAs
(01, 02, 03, 04, 05, 06, 07, 08, 09, 10 all inspected where cached).

## 3. Scores (0–2 per criterion; /20)

C1 provenance · C2 source-inspected · C3 citations · C4 transferability · C5 Strivon mapping ·
C6 POCs · C7 strengths/weaknesses · C8 matrix coverage · C9 reproducibility · C10 insight.
C1–C3 are critical.

| NN | Repo | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 | Total | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 01 | inspect_ai | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | **20** | ACCEPT |
| 02 | lm-eval-harness | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | **20** | ACCEPT |
| 03 | promptfoo | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | **20** | ACCEPT |
| 04 | openai/evals | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |
| 05 | deepeval | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |
| 06 | SWE-bench | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | 2 | **20** | ACCEPT |
| 07 | ragas | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |
| 08 | HELM | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |
| 09 | terminal-bench | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |
| 10 | tau-bench | 2 | 2 | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | **19** | ACCEPT |

**C6 = 1 rationale (only deduction):** the slice's POC table carries impact/effort/risk and a
POC column, but no explicit consolidated ranking or acceptance criterion for the POCs. This is a
formatting nit, not a quality failure; 01 (explicit ranking at the end), 02 (ranked list),
03 (“Ranked by impact/effort”) and 06 (explicit “#2 + #3 + #5 together” recommendation) earn 2.

### 3.1 Per-slice notes (low-severity only)

- **01 inspect_ai** — strongest statistical layer in the set; explicit denominator policy
  (`Score.unscored`), epoch-keyed cache and pass^k NaN guard are well sourced. Minor: one
  Strivon line ref points at the enclosing declaration (`trustedInstructions` is at
  `eval/fixtures.ts:44`, cited under `:32`); the claim is still true. Sandbox security posture
  is honestly listed as skimmed in §8.
- **02 lm-eval-harness** — best “broken gate” discovery of the run (missing
  `tests/test_version_stable.py`). Honest about breadth-vs-depth. No issues.
- **03 promptfoo** — unusually strong on PR-specific machinery (diff line ranges, fork gating,
  SARIF). The documented-but-absent `--fail-on-error` flag is a real, verified doc/code drift.
  No issues.
- **04 openai/evals** — correctly debunks the “bootstrap” as a half-sample std; metaeval and
  `__invalid__` parse contract well captured. Only C6 nit.
- **05 deepeval** — good separation of what transfers (metric contract, expectations,
  pytest-native) from cloud coupling. Only C6 nit.
- **06 SWE-bench** — best grading-contract analysis (SUITE_RAN, exit-code cross-check, skip
  semantics, spoof tests). No issues.
- **07 ragas** — correctly handles the moved repo (explodinggradients → vibrantlabsai) with both
  identities and one SHA. Decompose→verify and judge-alignment example are the transferable gems.
  Only C6 nit.
- **08 HELM** — run-artifact contract and worst-case/win-rate aggregation well sourced; the
  “rank-location CIs are borrowed from a paper, not computed” distinction is exactly the kind of
  honesty this audit wants. Only C6 nit.
- **09 terminal-bench** — handles the repo move (`laude-institute` → `harbor-framework`) with
  both URLs and the old registry pinning noted. Oracle/NOP gates verified. Only C6 nit.
- **10 tau-bench** — best state-based grading writeup; records that the repo is outdated
  (README) and lists real code smells (inclusive `randint`, dead `rules.py`). Only C6 nit.

## 4. Verdicts and re-task briefs

| NN | Verdict | Action |
|---|---|---|
| 01–10 | ACCEPT | none |

**Re-task briefs issued: none.** No slice hit a critical zero, no citation was fabricated, no
SHA was missing or wrong, and no slice was generic or README-only. Optional polish (not
required): add a one-line ranked POC summary to 04, 05, 07, 08, 09, 10.

**GAPs: none.**

## 5. Capability matrix (14 dimensions × 10 repos)

Legend: ● full · ◐ partial · ○ absent · ? unknown · n/a not applicable. Every cell is derived
from the cited slice and its evidence ledger; the pointer names one representative source file.

| Dimension | 01 inspect_ai | 02 lm-eval | 03 promptfoo | 04 openai/evals | 05 deepeval | 06 SWE-bench | 07 ragas | 08 HELM | 09 terminal-bench | 10 tau-bench |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 Task/dataset registry & schema | ● `_eval/task/task.py` | ● `_yaml_loader.py` | ● `src/types/index.ts` | ● `evals/registry` | ● `dataset_schema` | ● `task/repo.py` | ● `dataset_schema.py` | ● `run_spec.py` | ● `trial_handler.py` | ◐ `types.py` |
| 2 Sandboxed execution | ● `_sandbox/environment.py` | ○ | ◐ provider-only | ○ | ○ | ● `run_evaluation.py` | ○ | ○ | ● `docker-compose.yaml` | ○ |
| 3 Deterministic / test-based grading | ◐ scorers | ◐ metrics | ◐ assertions | ◐ `elsuite/basic` | ◐ exact/pattern | ● `grading.py` | ○ LLM-only | ◐ exact/F1 | ● `pytest_parser.py` | ● `envs/base.py` |
| 4 Judge calibration & rubric | ◐ panel, no calib. | ○ | ◐ rubric, no calib. | ◐ metaeval | ◐ GEval | ○ | ◐ rubric + alignment example | ◐ annotator | ○ | ○ |
| 5 Statistics / reliability | ● `std.py:18-270` | ◐ bootstrap stderr | ◐ repeat+Wilson | ○ half-sample std | ○ | ○ | ○ | ◐ stddev, 1 bootstrap | ◐ pass@k | ◐ pass^k |
| 6 CI regression / matrices / baselines | ◐ matrix, no gate | ◐ changed-task tests | ● exit gate + Action | ◐ registry smoke | ◐ docs pattern | ◐ pytest only | ◐ unit only | ◐ run entries, no gate | ● oracle/nop gates | ○ no CI |
| 7 Adversarial / red-team / injection | ◐ approval+scanners | ○ | ● `src/redteam` | ◐ task-specific suites | ● `RedTeamer` | ◐ adversarial grading | ○ | ◐ perturbations+safety | ○ | ○ |
| 8 Tool trajectory & state assertions | ● messages+store | ○ | ● `assertions/trajectory.ts` | ◐ solver stack | ◐ `tools_called` | ○ final patch only | ◐ tool-call F1 | ○ | ◐ end-state tests | ● DB state + traj |
| 9 Logging / artifacts / results schema | ● `log/_log.py` v2 | ● `result_schema.py` | ● `EvaluateSummaryV3` | ● recorder events | ◐ JSON run + SQLite | ● `results.json` v2 | ◐ pandas/DataTable | ● run-dir contract | ● `results.json` per trial | ◐ ad-hoc JSON |
| 10 Caching / cost / efficiency | ● cache+limits | ● request+SQLite | ● HTTP cache+cost | ○ API-side only | ◐ opt-in cache+cost | ◐ image/result | ◐ LLM-call cache | ● KV+instance+eval | ◐ Docker layers | ○ |
| 11 Human review / triage | ● reviewer+viewer | ○ | ● web UI labels | ○ | ○ | ● submission verify | ◐ annotation schemas | ◐ annotator/heim | ◐ PR review+checker | ◐ human user sim |
| 12 Reproducibility / manifests | ● spec in log | ● seeds+hashes | ◐ config in results | ◐ RunSpec+seed | ◐ cache key | ● metadata+re-grade | ◐ seed+git version | ● RunSpec per run | ● run lock+pin | ◐ seed only |
| 13 Maintenance / tests health | ● 834 test files | ◐ 61 files, backlog | ● 914 test files | ◐ pytest, dated | ◐ 1,138 issues | ● pytest+codecov | ◐ no e2e in CI | ◐ core tests | ● validation workflows | ○ no tests, outdated |
| 14 Transferability to PR-review agent (watcher) | ● | ● | ● | ◐ | ● | ● | ◐ | ● | ● | ● |

**Matrix audit (§6.3):** legend consistent; no ● without a source; no systemic false “absent”
across repos. The uniform ○ on *judge calibration* (dim. 4) is a genuine landscape fact, not an
audit failure: no repo ships a calibrated judge with agreement metrics; the closest artifacts are
openai/evals metaeval, ragas' judge-alignment example and inspect_ai's panel/krippendorff metric.
The uniform ○/◐ on *CI score gates* (dim. 6) is also genuine: only promptfoo (exit contract) and
terminal-bench (task-validity gates) gate anything in CI.

## 6. POC-DESIGN.md audit

Scored against WATCHER.md §5 (general + type-specific acceptance). The design is concrete,
line-anchored and implementable; all audited claims about `eval/*` matched the actual code
(checks 20–23 above).

| §5 criterion | Status | Evidence |
|---|---|---|
| Offline runnable, no API key | ✓ | §3.8: no new network; `--judge=llm` requires spec+key |
| Deterministic fixtures/tests | ✓ | seeded PRNG, injected clock, canonical JSON (§3.4/§3.7) |
| Backwards compatible with the 20 cases | ✓ | additive `EvalCase.checks?`, v2 superset of v1, legacy tests unchanged (§3.3/§3.5) |
| Measurable improvement claims | ✓ | `passHatK`, bootstrap intervals, kappa, canary hits, regression deltas (§3.4/§3.9) |
| Docs + verification commands | ✓ | `eval/README.md` + step-by-step verify table (§4) |
| No secrets / private diffs | ✓ | synthetic adversarial payloads only |
| pass^k + bootstrap CI | ✓ (A) | `eval/stats.ts` |
| Calibrated judge | ◐ | schema/parser/mock/cache/pairwise/kappa all designed, but **the source of ≥20 gold calibration labels is unspecified** (tests use synthetic labels) |
| Adversarial fixtures | ✓ (A) | 6 offline cases across body/title/comment/repo file/memory/linked issue |
| Task manifest + sandbox contract | ◐ | manifest ✓; **no sandbox seam is defined** (“typed seams prepared” is asserted, not specified) |
| CI regression gate | ✓ (A) | `eval/regression.ts` + optional CI step (§4 step 10) |
| Caching + reproducibility manifest | ✓/◐ | manifest ✓; response cache is deferred (correctly, it is live-only) |
| Test-based fix verification | deferred (C) | explicitly P1/P2 (§3.2 rank 10) |

**Implementation notes (fix before or during Round 2):**

1. **Calibration labels.** Define where the ≥20 hand-labeled `CalibrationExample`s come from and
   check them in (e.g. `eval/calibration/labels.json` with a one-line rationale each). Deriving
   labels from the deterministic scorer is circular and must be rejected.
2. **Sandbox seam.** Add a minimal type-only contract now (`eval/sandbox.ts`:
   `run(command, {cwd, timeoutMs, network: false}) → {exitCode, stdout, stderr}` with a
   deny-by-default local implementation) so the deferred fix-verification tier has a stable
   interface and can be tested with a stub. This satisfies the §5 “no-op local implementation”
   criterion without Docker.
3. **Dataset-hash stability.** `caseDigest` must be defined over canonical JSON of the case
   *including* `offlineCandidates` and `trustedInstructions`, or excluded explicitly and
   documented; otherwise the hash can silently not change when `offlineCandidates` change.
4. **CLI behavior change.** Making `--provider/--model` without a key an error is sensible but is
   the one intentional break; document it in `eval/README.md` and add a test for both the error
   and the unchanged no-flag offline default.
5. **CI wiring.** The gate is only real once `npm run eval:gate` runs in CI; schedule step 10 in
   the same POC, not after it.

## 7. Overall run verdict

**PASS** per WATCHER.md §6.4: 10/10 slices ACCEPT, 0 undocumented GAPs, and the POC set covers
all four major eval areas (statistics, judge, adversarial, manifest/gate) with sandboxing
explicitly deferred. No rework is requested; the four POC implementation notes in §6 are
advisory and should be folded into the Round-2 POC work.
