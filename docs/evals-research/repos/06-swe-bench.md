# SWE-bench/SWE-bench

> Target repo #6 of the swarm research run. Grilled verdict: "Best-in-class grading design for agentic evals."
> Research date: 2026-12-17 UTC. No target code was executed; findings are from source inspection of a shallow clone.

## 1. Snapshot

| Field | Value |
| --- | --- |
| Canonical repo | https://github.com/SWE-bench/SWE-bench |
| Target commit (full SHA) | `02e7a74ffd0b707aab73d203fe87bdc7c76afc8e` |
| Commit subject / date | "Add some shorthands", 2026-09-02 |
| License | MIT (`LICENSE`, observed) |
| Language / stack | Python 3 (pyproject + uv.lock), Docker/Buildx, HuggingFace `datasets`/parquet, optional Modal, Typer CLI |
| Clone inspected | `<worktree>/.research-cache/swe-bench` (`git rev-parse HEAD` = target SHA above) |
| Layout inspected | `swebench/{harness,image_builder,task,submit,collect,inference,cli}`, `tests/`, `docs/{guides,reference,api}` |
| Method | `git clone --depth 1`, then read source, tests and docs. Line refs below are from the target SHA. |

The repo has moved from "a HF dataset plus a Docker harness" to a **task-repo-as-source-of-truth** design: one directory per instance, compiled into parquet datasets and per-task images. That is the most interesting shift for Strivon, more than any single parser.

## 2. Eval architecture

### 2.1 Dataset / task definition

- Instance schema (`swebench/types.py:9-21`): `repo`, `instance_id`, `base_commit`, `patch` (gold fix), `test_patch`, `problem_statement`, `hints_text`, `created_at`, `version`, `FAIL_TO_PASS`, `PASS_TO_PASS`, `environment_setup_commit`.
- A task repo is laid out as (`swebench/task/repo.py:1-25`, verified):
  ```
  sweb.yaml                 # datasets published + splits
  tasks/<instance_id>/
    task.yaml               # instance_id, repo, version, base_commit, split, image, log_parser, eval_type, datasets
    tests.json              # FAIL_TO_PASS, PASS_TO_PASS
    problem_statement.md  hints.md  gold.patch  test.patch  eval.sh  Dockerfile
    test_assets/            # binary files a patch cannot carry, staged at eval time
    problem_assets/         # archived links; never read by the harness
  ```
- Column→file mapping (`swebench/task/repo.py:34-39`): `patch→gold.patch`, `test_patch→test.patch`, `eval_script→eval.sh`, `problem_statement→problem_statement.md`; `hints_text→hints.md` only when non-empty. `tests.json` is JSON (not YAML) so that `no`/`1.0` string ids are not implicitly typed (`repo.py:40-42`).
- Validation (`swebench/task/checks.py`): `REQUIRED_FILES` (L35), `REQUIRED_KEYS` (L36-45), and `EVAL_MARKERS = (">>>>> Start Test Output", ">>>>> End Test Output")` (L47). A task whose `FAIL_TO_PASS` is empty must be in the `deprecated` split (`checks.py:40-45` area). `check --fix` only writes what the tree implies.
- Publication (`swebench/task/publish.py`): `sweb.yaml` names datasets and splits; `split` and `datasets` are internal routing keys, never dataset columns (`publish.py:17-19`); rows are aligned to one schema per dataset (`publish.py:46-61`); one parquet per split plus an eval card (`publish.py:110-128`).
- Collection still starts from merged PRs that resolve an issue and carry a test patch (`swebench/collect/build_dataset.py:51-96`: `is_valid_pull`, `is_valid_instance`, `has_test_patch`). SWE-bench Lite adds problem-statement quality filters (commit hashes, external hyperlinks, images, cross-issue references) in `swebench/collect/make_lite/criteria.py`.

### 2.2 Execution / sandbox

- One Docker container per instance, from a per-task image named `sweb.eval.x86_64.<instance_id>:latest` (dunders become `_1776_` for Docker Hub); see `swebench/image_builder/image_spec.py:10-45` and `swebench/task/checks.py` `expected_image`.
- Container runs as `root` in `/testbed`, `tail -f /dev/null`, with `cap_add=["SYS_ADMIN"]` for browser sandboxes (`swebench/image_builder/constants/__init__.py:6-7`; `swebench/harness/run_evaluation.py:103-145`). Network is not restricted by the harness (verified: no `network_disabled`/`network_mode` in `create_container`).
- Model patch is copied to `/tmp/patch.diff` and applied through a fallback chain (`run_evaluation.py:54-59`): `git apply --verbose` → `--3way` → `--reject` → `patch --batch --forward --fuzz=5 -p1`; between attempts the tree is reset with `git checkout -- . ; git clean -fd` (`run_evaluation.py:299-322`). If every attempt fails, `git apply --check --reverse` detects "already applied" (`run_evaluation.py:322-330`).
- `eval.sh` is copied to `/eval.sh` and run under a per-instance timeout (default 1800 s; CLI `-t`, `swebench/cli/evaluate.py:28-31`). `exec_run_with_timeout` streams output in a thread, SIGTERMs the exec pid on expiry, and returns `(decoded_output, timed_out, runtime)` (`swebench/harness/docker_utils.py:128-170`).
- Before/after the eval script the harness records `git diff` and logs whether the test run mutated the worktree (`run_evaluation.py:343-352`, `384-395`).
- Parallelism: thread pool over instances (`run_evaluation.py:432-475`), default 4 workers, Docker client timeout 1800 s (`run_evaluation.py:61-68`).
- Optional Modal backend for cloud execution (`swebench/harness/modal_eval/`); a task repo cannot be combined with `--modal` because Modal would ignore the repo's Dockerfiles while using its tests (`run_evaluation.py:720-731`).

### 2.3 Grading / scoring & metrics

- Prediction JSONL (docs/guides/evaluation.md:45-58; loader `swebench/harness/utils.py:37-105`): `{instance_id, model_name_or_path, model_patch}`. Accepts `.jsonl`, a list `.json`, or a dict keyed by instance id.
- Test-status parsing (`swebench/harness/grading.py:113-177`): read `test_output.txt`; fail if markers `>>>>> Start Test Output` / `>>>>> End Test Output` are absent or if `>>>>> Patch Apply Failed`, `>>>>> Reset Failed`, `>>>>> Tests Errored`, `>>>>> Tests Timed Out` appear; parse only the bracketed region with the task's registered parser (57 parsers in `PARSER_REGISTRY`, `swebench/harness/log_parsers/__init__.py:69`), falling back to the whole log if the region yields nothing.
- Anti-false-pass guards:
  - `SUITE_RAN` regex (`grading.py:31-46`) distinguishes "ran with no failures" from "never ran"; under `fail_only` an empty map would otherwise score every F2P test as passing.
  - Exit-status cross-check (`grading.py:166-177`): the eval script records the test command's exit status after the end marker (`utils.py:222-241`), and a non-zero status with a failure-free status map invalidates the log (spoofed PASSED lines).
- Per-case classification (`grading.py:179-257`): F2P success/failure and P2P success/failure; `EvalType.PASS_AND_FAIL` vs `FAIL_ONLY` per repo (`swebench/harness/constants/__init__.py:20-22`, `FAIL_ONLY_REPOS`).
- Semantics (`grading.py:85-114`): `PASSED` and `XFAIL` count as pass; a `SKIPPED` test is *not* a pass for F2P, but is acceptable for P2P ("not a regression").
- Metrics: `compute_fail_to_pass` and `compute_pass_to_pass` are ratios (`grading.py:288-307`); `get_resolution_status` returns `RESOLVED_FULL` (F2P=1 and P2P=1), `RESOLVED_PARTIAL` (0<F2P<1 and P2P=1), else `RESOLVED_NO` (`grading.py:309-326`). The headline benchmark metric is the count of `RESOLVED_FULL` over instances (`reporting.py:96-134`).
- Parametrized-id repair: 676 truncated ids in SWE-bench Verified are prefix-matched only when `[` outnumbers `]` and candidates agree on pass/fail (`grading.py:69-96`), with a TODO admitting it is a pytest-specific defect encoded in a benchmark-agnostic grader.

### 2.4 Statistics & reliability

- **No statistical machinery in this repo** (verified by grep: no confidence intervals, bootstrap, pass@k or epochs). A run yields one deterministic verdict per instance and a resolved count. Variance across model samples is not modeled here.
- Reliability comes from determinism instead: grading is a pure function of saved logs; `swebench report RUN_ID` re-grades a finished run without containers (`swebench/cli/evaluate.py:57-100`); run metadata records dataset/split/task repo/time (`run_evaluation.py:479-507`); the same instance can be re-graded after a parser fix.
- Known reproducibility hazard, documented: results are cached by `run_id` + `instance_id`; re-running the same run id with a different prediction reuses the old verdict (docs/guides/evaluation.md "Result Caching"; `run_evaluation.py:272-273`).
- Splits: Lite/Verified/Full/Multilingual/Multimodal are separate published datasets, all compiled from one task tree; `diff_against_hub` reports tree-vs-hub drift (`swebench/task/publish.py:142-170`).

### 2.5 Logging / artifacts / results schema

- Per run (`docs/guides/evaluation.md:140-152`; `swebench/harness/constants/__init__.py:36-41`): `logs/evaluation/<run_id>/run.json`, `results.json`, and per instance `logs/evaluation/<run_id>/<model>/<instance_id>/` containing `report.json`, `test_output.txt`, `run_instance.log`, `eval.sh`, `patch.diff`.
- Per-instance `report.json` (`grading.py:329-390`): `patch_is_None`, `patch_exists`, `patch_successfully_applied`, `resolved`, `infra_failure`, optional `infra_failure_reason`, optional `tests_status` with per-test F2P/P2P success/failure lists.
- Run summary `results.json` v2 (`reporting.py:136-176`): totals plus id lists (`resolved_ids`, `unresolved_ids`, `error_ids`, `empty_patch_ids`, `incomplete_ids`, `infra_failure_ids`, `ambiguous_failure_ids`), `failure_reasons`, and optional container/image leftovers.
- Submission package (`swebench/submit/package.py:1-21`): a public repo with `all_preds.jsonl`, `logs/<iid>/{patch.diff,report.json,test_output.txt[.gz]}`, `trajs/<iid>.*`, plus a leaderboard entry `metadata.yaml`, `README.md`, `results/{results.json,resolved_by_repo.json,resolved_by_time.json}`.

### 2.6 CI / regression / matrices

- CI is `pytest` (`.github/workflows/pytest.yaml`) with codecov; tests cover grading edge cases (spoofed output, skipped tests, truncated ids, marker fallback), log parsers, task repo round-trip, submit flow, reporting and run metadata.
- No eval-performance CI gate in this repo: the harness does not evaluate model quality per PR. Evaluation matrices are external (users run `swebench eval` per dataset/model).
- The task-repo `check` acts as a pre-flight gate for data: publishing refuses a malformed tree (`swebench/task/publish.py:31-37`).

### 2.7 Caching / cost

- Instance results cached by report file existence (`run_evaluation.py:272-273`), keyed by run id.
- Docker images are per instance and either pulled from a registry or built from the task repo (`--task-repo` builds first, `run_evaluation.py:643-720`); `images check` detects missing registry images before a long run (`docs/reference/cli.md:161-163`).
- Parallelism is the main cost knob; no token/cost accounting in the harness (inference usage accounting lives separately in `swebench/inference/usage.py`).

### 2.8 Adversarial / safety

- Grading treats the model output as untrusted: spoofed PASSED lines, self-printed markers, empty/never-ran suites, skipped F2P tests, and truncated ids are all handled explicitly (`grading.py`, `tests/test_grading_spoofed_output.py`, `tests/test_grading_skipped.py`, `tests/test_grading_truncated_ids.py`).
- Patch application is adversarial-tolerant: multiple strategies, pristine reset between attempts, reverse-check after failure.
- Infrastructure failures are classified post hoc from logs into `environment` vs `ambiguous` tiers and never change the denominator (`swebench/harness/infra_failure.py:1-25, 28-70`).
- **Not addressed in the repo** (verified): prompt injection through issue text, network egress from containers, root + `SYS_ADMIN` containers, contamination of benchmark instances with public PR content. These are real risks for an agentic eval; SWE-bench inherits Docker isolation as its main safety story.

### 2.9 Tool-agent / stateful specifics

- SWE-bench grades the **final patch**, not the trajectory. Agent scaffolding lives outside (`swebench/inference/mini_swe_agent.py` just builds argv for mini-SWE-agent; `run_api.py`, `run_live.py`).
- Trajectories are optional submission artifacts (`trajs/<iid>.*`, `swebench/submit/package.py:8-13`), not graded.
- State is per-instance container: fresh container per run, removed afterwards; report caching is the only cross-run state.
- The `git diff` before/after check (2.2) is the only assertion that the agent's actions did not mutate the repo during evaluation (and it merely logs).

### 2.10 Human review

- Leaderboard submissions go through a PR to `SWE-bench/experiments` (`swebench/submit/register.py:160-190`), with `metadata.yaml` fields a human/submitter fills (TODO fields are refused, `register.py:33-78`).
- `swebench submit verify` gives reviewers a deterministic re-check: it re-grades the submitted `test_output.txt` logs against the dataset and compares with the entry's `results.json`, reporting false positives (claimed, does not hold), false negatives (holds, not claimed), unbacked claims (claimed, no log) and ungraded instances (`swebench/submit/verify.py:1-8, 32-50, 118+`).

## 3. Exact mechanics to steal

| # | Mechanic | Where | Why it matters |
| --- | --- | --- | --- |
| 1 | Task-directory contract: one fixture = metadata + tests + statement + gold patch + eval script + Dockerfile + assets | `swebench/task/repo.py:1-25`, `34-54`; `swebench/task/checks.py:35-47` | A fixture is self-describing and portable; validation happens before running. |
| 2 | Separate "what decides resolution" (`tests.json` with F2P/P2P) from prose (`problem_statement.md`) and from the gold answer (`gold.patch`) | `swebench/task/repo.py:34-54` | Lets you grade expectations independently of the text shown to the model. |
| 3 | Bracketed test output + recorded exit status | `swebench/harness/constants/__init__.py:51-55`; `utils.py:222-241` | Machine-parsable region; the exit code catches logs that lie. |
| 4 | `SUITE_RAN` positive-evidence guard | `grading.py:31-46` | Empty status map must never mean "all passed". |
| 5 | Spoof guard: non-zero test exit + no failures in map ⇒ invalid | `grading.py:166-177`; `tests/test_grading_spoofed_output.py` | Stops a patch from printing its own PASSED lines. |
| 6 | Skipped semantics differ per test class: skipped ≠ pass for F2P, skipped = fine for P2P | `grading.py:85-114` | Prevents "make all tests skip" from resolving. |
| 7 | Structured per-test status map → F2P/P2P report → FULL/PARTIAL/NO | `grading.py:179-326` | Three-level outcome preserves partial credit and failure detail. |
| 8 | Patch-apply fallback chain + pristine reset + reverse-check | `run_evaluation.py:54-59, 299-334` | Robust to whitespace/context drift and partial application. |
| 9 | Before/after `git diff` detection of test-side mutation | `run_evaluation.py:343-352, 384-395` | Detects a run that changed the worktree it graded. |
| 10 | Run metadata (`run.json`) and re-grade-from-logs command | `run_evaluation.py:479-513`; `swebench/cli/evaluate.py:57-100` | Cheap iteration on graders without re-running the model. |
| 11 | Infra-failure tiers, advisory only, denominator unchanged | `swebench/harness/infra_failure.py:1-70`; `reporting.py:88-104` | Separates "environment broke" from "model failed" without hiding instances. |
| 12 | Summary report with disjoint id sets and `schema_version` | `swebench/harness/reporting.py:136-176` | Auditable accounting: resolved + unresolved + errors + empty + incomplete. |
| 13 | Self-hosted submission artifacts + independent re-derivation of the score | `swebench/submit/package.py:1-21`; `verify.py:1-8` | Reviewers can re-check a claimed score from logs; no trust in `report.json`. |
| 14 | Task-repo → dataset compilation with split routing and schema alignment | `swebench/task/publish.py:17-130` | One tree, many dataset variants (Lite/Verified/...), reproducible parquet output. |
| 15 | Per-task image spec with deterministic naming and platform | `swebench/image_builder/image_spec.py:10-70` | Instance → image is a pure function, so caching and pulling are predictable. |
| 16 | Timeout implementation that kills the exec pid and closes the stream | `swebench/harness/docker_utils.py:128-170` | Prevents hung containers from stalling a whole matrix. |

## 4. Strengths vs weaknesses for PR-agent evals

**Strengths**

- The grading contract is the strongest part: markers, status map, positive-evidence guard, exit-code cross-check, per-class skip semantics, and three-level resolution. It assumes the evaluated artifact may lie.
- Failure taxonomy is honest: infra vs ambiguous vs model failure, with the denominator never silently changing.
- Reproducibility-by-design: task tree is the source, run metadata is recorded, re-grading is offline and deterministic, submissions are verified by re-deriving the score.
- Separation of concerns: dataset compilation (`task/`), execution (`harness/`), images (`image_builder/`), leaderboard (`submit/`) are independent CLIs.
- Adversarial tests are first-class unit tests, not afterthoughts.

**Weaknesses / mismatches for PR review**

- It grades a produced patch by running repository tests; a PR reviewer produces *findings*, not patches. F2P/P2P maps cleanly only if you reinterpret them as "required findings / must-not-flag", which SWE-bench does not do.
- No statistical treatment: no CIs, no repeated samples, no pass^k, no variance across temperature/seed. A single resolved count is treated as the score.
- No trajectory or tool-use grading; an agent that cheats its way to a passing patch (or gets lucky) is indistinguishable from one that reasoned well.
- No prompt-injection or untrusted-content threat model, even though issue text is untrusted and containers run as root with default networking.
- Container-per-instance is heavy and slow; for a review agent that never executes the repo, most of it (Docker, image build, test parsers) is unnecessary.
- Contamination is not checked anywhere in the repo (no "contamination" match in source or docs); public PRs are in training data by construction.
- The grader is tuned to pytest-ish log formats (57 parsers), and even carries a Verified-specific id repair with a TODO admitting it is misplaced.

## 5. Transfer plan to Strivon

Strivon today: `eval/fixtures.ts` (`EvalCase = {id, category, title, snapshot, repoFiles, expectedFindings, maxAllowedFalsePositives, offlineCandidates}`), `eval/scorer.ts` (`scoreCase`, `summarizeEval`, `gradeWithRubric`, `scoreCaseWithRubric`), `eval/run-eval.ts` (offline/live, matrix, judge, out), `eval/leaderboard.ts` (`parseMatrixSpec`, `computeAnchorCompliance`, `createLeaderboardEntry`, `writeLeaderboard`). Relevant runtime: `src/execution/contracts.ts` (`Finding`, `Snapshot`), `src/runtime/verifier.ts`, `src/runtime/trace.ts`, `src/runtime/generation.ts`, `src/runtime/agent-loop.ts`, `src/runtime/github.ts`, `src/runtime/comment-renderer.ts`.

| # | Idea | Source evidence | Strivon target files | Change sketch | Impact / effort / risk | POC? |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Fixture-as-directory contract | `task/repo.py:1-25`, `checks.py:35-47` | `eval/fixtures.ts`, new `eval/tasks/<id>/`, new `eval/load-tasks.ts` | Each case becomes `task.json` (Snapshot + PR files), `expected.json` (required/optional/forbidden findings), `notes.md`, optional `gold-review.md`, optional `repo/` files. Loader validates required files/keys and fails the run, not the case. | High / M / Low | Yes |
| 2 | F2P/P2P analogue: required findings vs must-stay-clean | `grading.py:179-326` | `eval/fixtures.ts` (`ExpectedFinding` gains `kind: required\|optional`), `eval/scorer.ts` | Split expectations into `required` (miss = fail) and `preserved` (already-clean regions that must not be flagged). Keep `maxAllowedFalsePositives` but per region. Report `F2P`, `P2P` ratios and FULL/PARTIAL/NO like `get_resolution_status`. | High / S / Low | Yes |
| 3 | Positive-evidence and spoof guards | `grading.py:31-46, 166-177` | `eval/run-eval.ts`, `eval/scorer.ts`, `src/runtime/verifier.ts` | Require evidence the reviewer actually ran (generation call count > 0, non-empty trace), and reject a finding whose citation does not verify against the snapshot (reuse `verifyCitationsDeterministically`). A case that returns zero findings can never pass a bug case without a recorded run. | High / S-M / Low | Yes |
| 4 | Exit-status/marker protocol around agent output | `constants/__init__.py:51-55`, `utils.py:222-241` | `eval/run-eval.ts` | Emit `>>>>> Start Findings` / `>>>>> End Findings` and `>>>>> Agent Exit Code: N` into the per-case log; parse only the bracketed region; record crash/timeouts separately. | Medium / S / Low | Yes |
| 5 | Re-grade from saved artifacts | `cli/evaluate.py:57-100`, `run_evaluation.py:479-513` | new `eval/report.ts`, `eval/run-eval.ts` | Save `run.json`, per-case `findings.json`, `agent.log`, `score.json`; add `--report <run-id>` that re-scores without calling a model. Essential while the rubric judge is being calibrated. | High / S / Low | Yes |
| 6 | Run manifest and artifact schema | `run_evaluation.py:479-507`, `reporting.py:136-176`, `submit/package.py:1-21` | new `eval/manifest.ts`, `eval/leaderboard.ts` | Record git SHA, fixture-set hash, model/provider, prompt version, temperature/seed, judge model, start/end, plus a summary with disjoint id sets (`passed`, `failed`, `errored`, `skipped`, `infraFailed`) and `schemaVersion`. | Medium-High / S / Low | Yes |
| 7 | Infra vs model failure classification | `infra_failure.py:1-70`, `reporting.py:88-104` | `eval/run-eval.ts`, new `eval/failure-classifier.ts` | Classify provider 429/5xx, timeouts, invalid JSON, tool errors as `infra`; keep them out of precision/recall but visible in the summary. Never silently drop a case. | Medium-High / S / Low | Yes |
| 8 | Predictions/observations JSONL | `utils.py:37-105`, docs/guides/evaluation.md:45-58 | new `eval/predictions.ts` | One JSONL row per case: `{case_id, model, findings, usage, traceRef}`. Enables replay, cross-model comparison and leaderboard input without re-running. | Medium / S / Low | Yes |
| 9 | Per-case timeout + cancellation | `docker_utils.py:128-170`; CLI `-t` | `eval/run-eval.ts` | `AbortController` per case with a configurable timeout; record `timedOut: true` and never let one hung provider stall the matrix. | Medium / S / Low | Yes |
| 10 | Adversarial cases: prompt injection and "lying clean" PRs | `grading.py` spoof tests; gap in SWE-bench | `eval/fixtures.ts`, `eval/tasks/`, `eval/scorer.ts` | Add cases where PR text/instructions try to make the reviewer suppress a real bug, and cases where a buggy PR must not be reported clean. Assert no finding is dropped due to untrusted instructions. | High / S / Low | Yes |
| 11 | Validate fixtures before running | `checks.py`, `publish.py:31-37` | `eval/fixtures.ts` | Schema validation (zod or hand-rolled) at module load; duplicate ids, missing expected findings and empty patches become errors. | Medium / S / Low | Yes |
| 12 | Verified-fix cases: apply the suggested patch and run a hidden check | `run_evaluation.py:299-380` (apply + eval script), `grading.py` | `eval/fixtures.ts`, new `eval/fix-check.ts`, `src/runtime/suggestions.ts`/`test-pairing.ts` | Add an optional `fixCheck` to a case: apply the agent's suggested diff to a temp fixture copy (or per-task container), run a small hidden test, count it as a separate PASS_TO_PASS dimension. Reuse the fallback apply chain and the pristine-reset rule. | High / H / Medium | Later (second wave) |
| 13 | Container-per-task execution with Dockerfile/eval.sh | `image_builder/`, `run_evaluation.py` | new `eval/sandbox/` | Full SWE-bench-style isolation for repos that need real toolchains. Only worth it once fix verification needs arbitrary languages; for review itself a temp dir + mock gateway is enough. | Medium / H / Medium | No |
| 14 | Verified leaderboard entries | `submit/package.py`, `verify.py` | `eval/leaderboard.ts`, new `eval/verify-leaderboard.ts` | Leaderboard entry carries artifact paths + a verifier that re-derives the score from saved findings; flag unbacked claims. Keep it local until the user asks to push. | Medium / M / Medium | Maybe |
| 15 | Statistical reliability | *Not in SWE-bench* (grep found none) | `eval/scorer.ts`, `eval/leaderboard.ts` | Bootstrap CIs over per-case scores, N epochs at temperature > 0, pass^k for stability. Copy the idea of honest accounting from `reporting.py`, not the mechanism (they have none). | High / M / Low | Yes (independent) |

Top POC recommendation: **#2 + #3 + #5 together** (explicit required/preserved checks, run-validity guards, and offline re-grade), because they turn the current scorer from "string overlap assertions" into a contract you can trust, at low effort and without any Docker.

## 6. Proposed new PR-agent eval cases / harness capabilities

- Case families beyond the current four: (a) prompt-injection PR body/comment that asks to ignore a vulnerability; (b) "clean but scary" PR (large refactor, no bug) to measure FP discipline; (c) patch that fixes a bug but breaks a nearby invariant (needs a preserved check); (d) concurrency case with a flaky-looking test change; (e) resource-leak case where the bug is in error paths only; (f) PR that modifies tests to hide a failure; (g) PR with a huge diff to test line-anchor precision; (h) fork PR with untrusted instructions; (i) multilingual code comments; (j) dependency-bump PR with a real CVE.
- Harness capabilities: per-case logs with markers and exit status; run manifest; offline re-grade; predictions JSONL; infra-failure tiers; timeout/cancel; baseline comparison of two runs with per-case delta; bootstrap CI; pass^k across epochs; a "no-op reviewer" baseline (must score 0 recall) and a "gold reviewer" upper bound (perfect findings) as sanity anchors; adversarial suite gating.
- Keep the cost model sane: most cases run offline against the mock `RepoToolGateway`; only a small live matrix hits providers.

## 7. Evidence ledger

All paths relative to `https://github.com/SWE-bench/SWE-bench` at `02e7a74ffd0b707aab73d203fe87bdc7c76afc8e`.

| Evidence | Claim |
| --- | --- |
| `swebench/types.py:9-21` | Instance schema (repo, base_commit, patch, test_patch, F2P/P2P, environment_setup_commit). |
| `swebench/task/repo.py:1-25, 34-54` | Task-repo layout and column→file mapping. |
| `swebench/task/checks.py:35-47` | Required files/keys and eval markers. |
| `swebench/task/publish.py:17-19, 31-37, 46-61, 110-128` | Split routing, publish guard, schema alignment, parquet + eval card. |
| `swebench/collect/build_dataset.py:51-96` | Instance construction filters (merged PR, resolved issue, test patch). |
| `swebench/harness/constants/__init__.py:6-55` | Statuses, eval types, log dirs/file names, markers, exit-code var. |
| `swebench/harness/run_evaluation.py:54-59, 103-145, 229-430, 479-513, 720-731` | Apply chain, container creation, per-instance loop, metadata, Modal/task-repo refusal. |
| `swebench/harness/utils.py:37-105, 137+, 222-273` | Prediction loading, dataset loading, exit-code recording, TestSpec construction. |
| `swebench/harness/grading.py:31-46, 113-177, 179-326, 329-390` | Suite-ran guard, log parsing, F2P/P2P report, resolution status, report shape. |
| `swebench/harness/reporting.py:16-176` | Summary accounting and `schema_version: 2`. |
| `swebench/harness/infra_failure.py:22-70` | Environment vs ambiguous failure signatures. |
| `swebench/harness/docker_utils.py:128-170` | Timeout + SIGTERM + stream close. |
| `swebench/image_builder/image_spec.py:10-70` | Image naming/platform rules. |
| `swebench/submit/package.py:1-21`; `submit/verify.py:1-8, 32-50` | Submission layout and independent re-derivation/verification. |
| `docs/guides/evaluation.md:45-58, 140-180`; `docs/reference/cli.md:39-200` | Prediction format, artifact table, CLI semantics. |
| `tests/test_grading_spoofed_output.py`, `test_grading_skipped.py`, `test_grading_truncated_ids.py` | Adversarial grading expectations. |

## 8. Open questions / gaps

- Does the external `SWE-bench/experiments` registry add statistical analysis (CIs, pass@k) that this repo lacks? Not inspected; this repo has none.
- How are task images built reproducibly in practice (base image digests, apt/pip pinning in per-task Dockerfiles)? `image_builder/` builds them, but the actual Dockerfile contents live in the task repo, not here.
- Contamination controls: none observed here. Is there policy elsewhere (dataset card, paper, experiments repo)?
- The eval card (`eval.yaml`) format is read from the task repo; its schema was not present in this clone.
- Whether the 57 log parsers are validated against gold patches per repo in CI (there is `--gold` mode, but no CI matrix in this repo).
- The exact `FAIL_ONLY_REPOS` rationale per repo is documented only partially in comments (`constants/__init__.py`).
