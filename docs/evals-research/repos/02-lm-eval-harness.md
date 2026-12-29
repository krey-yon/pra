# 02 · EleutherAI/lm-evaluation-harness

> Research target #2 for the Strivon eval-harness improvement project.
> Verdict being tested: *"The academic standard. Massive breadth, thin tests, chaotic backlog."*

## 1. Snapshot

| Field | Value |
|---|---|
| Canonical repo | https://github.com/EleutherAI/lm-evaluation-harness |
| Target commit | `3f99f338284b4797f9d46768fc399065da887815` |
| Commit date / subject | 2026-12-16 23:46 +0500 · `chore(lint) (#4881)` |
| License | MIT (`pyproject.toml:19` `license = { text = "MIT" }`; GitHub API reports `MIT`) |
| Language / stack | Python `>=3.10` (`pyproject.toml:18`); HuggingFace `datasets`/`transformers`, `evaluate`, `numpy`, `sacrebleu`; optional backends (vLLM, SGLang, OpenAI/Anthropic, litellm, ONNX, …); pytest + uv in CI |
| Repo scale | 14,690 stars, 3,949 forks, 1,534 open issues/PRs (GitHub API, 2026-12-17); ~92k lines of Python in `lm_eval/`, ~14.7k lines across 61 test files, 13,983 task YAML files |
| Layout inspected | `lm_eval/{evaluator.py, evaluator_utils.py, result_schema.py, api/, tasks/, filters/, models/, loggers/, caching/, decontamination/, _cli/}`, `docs/`, `tests/`, `.github/workflows/` |
| Method | `git clone --depth 1` into `<worktree>/.research-cache/lm-eval-harness`, then static inspection of source, docs, tests and CI only. No target code executed. |
| Date (UTC) | 2026-12-17 |
| Local worktree HEAD | `9b94456ca03325459980f669279b8cb0171363ed` (Strivon `pra` base) |

**Verified vs inferred.** Everything in this table and in §2 is from the cloned tree or the GitHub API unless explicitly marked *(inferred)*. The "chaotic backlog" part of the verdict is supported by the 1,534 open issues count; the "academic standard" part is supported by the breadth of task definitions and the stderr/bootstrap machinery below.

## 2. Eval architecture

### 2.1 Dataset / task definition

- Tasks are declarative YAML (`lm_eval/api/task.py`, `TaskConfig`; loaded by `lm_eval/tasks/_yaml_loader.py:164 load_yaml`). The repo ships **13,983 YAML files** under `lm_eval/tasks/`.
- Inheritance is a plain `include` key resolved recursively (`_yaml_loader.py:190-204`), with list-form includes and "task_list is not inherited" semantics at `:204`. Example: `lm_eval/tasks/mmlu/default/mmlu_abstract_algebra.yaml` is ~8 lines and includes `_default_template_yaml`.
- `_default_template_yaml` (mmlu) shows the whole contract in 20 lines: `dataset_path`, `test_split`, `fewshot_split`, `fewshot_config.sampler`, `output_type: multiple_choice`, Jinja `doc_to_text`, `doc_to_choice`, `doc_to_target`, `metric_list` (`metric`, `aggregation`, `higher_is_better`), `metadata.version`.
- YAML can call Python via `!function` (`_yaml_loader.py` custom constructor), resolved relative to the YAML's directory. That is the escape hatch for custom preprocessing/metrics, e.g. `lm_eval/tasks/humaneval/humaneval.yaml:9` `metric: !function utils.pass_at_k`.
- Groups are first-class: a group YAML lists subtasks and `aggregate_metric_list` (e.g. `lm_eval/tasks/mmlu/default/_mmlu.yaml`, `weight_by_size: True`). `lm_eval/api/group.py` implements hierarchical `Group`/`ConfigurableGroup` with `aggregate()` at `group.py:183`.
- A fast index (`lm_eval/tasks/_index.py`, `TaskIndex.build`) walks YAML without resolving functions so the CLI can list/resolve tasks by name, tag or glob.

### 2.2 Execution / sandbox

- Entry points: `simple_evaluate()` (`lm_eval/evaluator.py:55`) and `evaluate()` (`evaluator.py:429`); CLI subcommands `run`, `ls`, `validate` (`lm_eval/_cli/`, `docs/interface.md`).
- Request construction is per task (`lm_eval/api/task.py:268 build_all_requests`), producing typed `Instance`s for `loglikelihood`, `generate_until`, `multiple_choice`, `loglikelihood_rolling`. `repeats` clones each request K times (`evaluator.py:590-597`, `task.py:349-353`).
- Model backends live in `lm_eval/models/` (~35 files). API backends (`lm_eval/models/api_models.py`) expose `num_concurrent` and `max_retries` (`:121-123`, `:189`) and use a semaphore + tenacity retry/backoff for async requests (`:598-608`).
- **No sandboxing or task containers.** Model execution is just an LM backend; `subprocess` appears only inside a couple of task helpers (e.g. `lm_eval/tasks/cruxeval/utils.py`). *(inferred: the framework has no security boundary because it evaluates text outputs, not agent actions.)*

### 2.3 Grading / scoring & metrics

- Two-layer registry: **metric** (per-document scoring) vs **aggregation** (across documents). Both registered in `lm_eval/api/metrics.py` via `@register_metric` / `@register_aggregation` (`api/registry.py`).
- Per-task `process_results(doc, results)` (`task.py:403`) returns `{metric_name: value}`; `aggregation()` (`task.py:416`) and `higher_is_better()` (`task.py:425`) come from `metric_list`.
- Filter pipelines post-process responses before metrics (`lm_eval/filters/`: `extraction.py` regex, `selection.py` `take_first`/`take_first_k`/`majority_vote`, `transformation.py`, `decontamination.py`). Multiple named pipelines run over the *same* generations, e.g. GSM8K `maj@64` vs `maj@8` (`docs/task_guide.md`, self-consistency section).
- Built-in aggregations include `mean`, `median`, `perplexity`, `bits_per_byte`, `f1`, `mcc`, `bleu`, `chrf`, `ter`, `brier_score` (`metrics.py:22-175`).
- pass@k is *not* a harness primitive: it is a task-local Python function attached with `!function` (`lm_eval/tasks/humaneval/utils.py:13`), applied over `repeats`.

### 2.4 Statistics & reliability

- `mean_stderr` (`metrics.py:347`), `bootstrap_stderr` (`:555`, multiprocessing-aware at `:513`), `stderr_for_metric` (`:594`) which only bootstraps an approved metric list (`:610`) and returns `None` otherwise.
- Default `bootstrap_iters=100000` (`evaluator.py:69`).
- Group-level stderr: `pooled_sample_stderr` (`:630`), `unweighted_mean_stderr` (`:648`), `combined_sample_stderr` (`:659`), `aggregate_subtask_metrics` (`:691`). `Group.aggregate` consumes them at `group.py:183`.
- `repeats` + filter pipelines give maj@k / pass@k-style variance reduction, but there is no per-case variance, no confidence interval on the headline number beyond ±stderr, and no paired significance test between models.

### 2.5 Logging / artifacts / results schema

- `lm_eval/result_schema.py` defines typed schemas: `EvalResults`, `_TaskMetrics`, `SampleResult`, `_EvalConfig`, `_SampleCount`. Docs inside the file are unusually good (e.g. `resps` shape per request type, numpy-float caveat).
- Per-task metrics keys are `"<metric>,<filter>"` plus `"<metric>_stderr,<filter>"` (see `result_schema.py:120` doc on `_TaskMetrics`).
- `EvaluationTracker` (`lm_eval/loggers/evaluation_tracker.py`) writes aggregated results (`:230 save_results_aggregated`) and per-sample JSONL (`:320 save_results_samples`, files `samples_<task>_<date>.jsonl` at `:345`).
- **Reproducibility hashes**: `task_hashes[task] = hash("".join(doc_hash + prompt_hash + target_hash))` over samples (`evaluation_tracker.py:249-260`), plus `git_hash`, env info and tokenizer info (`loggers/utils.py:87 get_git_commit_hash`, `:101 add_env_info`, `:135 add_tokenizer_info`).

### 2.6 CI / regression / matrices

- Unit tests: `.github/workflows/unit_tests.yml:85` runs `pytest -x ... -n=auto` with exclusions for unavailable backends.
- Task tests: `.github/workflows/new_tasks.yml` uses `tj-actions/changed-files` on `lm_eval/tasks/**` and `lm_eval/api/**`, then `pytest tests/test_tasks.py` only for changed tasks (`:64-76`).
- There is **no matrix over models** in CI and **no regression gate on scores**; CI verifies that task configs load and run on datasets, not that metrics are stable.
- `--check_integrity` (`lm_eval/_cli/run.py:208`, `evaluator.py:349`) is intended to run the task test suite before evaluating, but `run_task_tests` (`evaluator_utils.py:76`) invokes `tests/test_version_stable.py`, which **does not exist in this checkout** (verified via `ls` and `git ls-files`). The flag is effectively broken at this SHA.

### 2.7 Caching / cost

- Two caches: (a) request-build cache of `Instance`s as dill pickles keyed by `requests-<task>-<n>shot-rank<r>-world_size<w>` (`task.py:288`, `lm_eval/caching/cache.py:45-87`, `--cache_requests` / `--rewrite_requests_cache` / `--delete_requests_cache`); (b) model-response SQLite cache via `--use_cache <prefix>` with one DB per rank (`evaluator.py:274-287`).
- Cheap subsets: `--limit` (count or fraction, `ceil(len * limit)` at `evaluator_utils.py:49-54`, mutual exclusion with `--samples` at `evaluator.py:165`), and `--samples` explicit JSON indices (`_cli/run.py:185`).
- Cost is not tracked in results; latency is (`total_evaluation_time_seconds` in `EvalResults`).

### 2.8 Reproducibility / seeds

- Four independent seeds: python, numpy, torch, few-shot (`_cli/run.py:322-333`, `evaluator.py:196-214`), default `0,1234,1234,1234`.
- Few-shot sampling is seeded per task (`task.py:560 set_fewshot_seed`); samplers are `FirstN`, `Balanced`, `Manual` (`lm_eval/api/samplers.py`).
- `metadata.version` per task is recorded in `results.versions`, and the run records `git_hash` + task hashes.

### 2.9 Decontamination

- 13-gram overlap against training n-grams, implemented in `lm_eval/decontamination/{janitor.py,decontaminate.py,archiver.py}` and documented in `docs/decontamination.md` (OpenAI GPT-3 Appendix C approach). Heavy offline preprocessing (the doc says ~4 days for The Pile); per-task opt-in via `should_decontaminate` / `doc_to_decontamination_query`; contaminated docs are excluded and a `decontaminate` metric suffix is reported. Disabled by default.

### 2.10 Adversarial / safety

- The task zoo includes safety-adjacent benchmarks (e.g. `lm_eval/tasks/bbq/`), but the harness itself has no prompt-injection, jailbreak or adversarial-input machinery (verified: `grep -rli 'prompt.injection' lm_eval` matches only `lm_eval/tasks/inverse_scaling/README.md`). Safety is a property of the datasets, not the runner.

### 2.11 Tool-agent / stateful specifics

- None in the harness core. There are no tool trajectories, no environment state, no GitHub/PR semantics, no multi-turn agent loop. Some tasks are code-execution-shaped (HumanEval, CRUXEval) but the harness only scores text; execution-based verification lives in task-local helpers, if at all.

### 2.12 Human review

- No annotation, adjudication or human-review workflow. Output is results JSON + optional sample JSONL, and loggers for W&B (`wandb_logger.py`), Trackio (`trackio_logger.py`) and HuggingFace Hub (`evaluation_tracker.py`, `docs/interface.md`). Review happens outside the tool.

## 3. Exact mechanics to steal

| Mechanic | Where | What to lift |
|---|---|---|
| Declarative case registry with `include` inheritance | `lm_eval/tasks/_yaml_loader.py:190-204`; `lm_eval/tasks/mmlu/default/mmlu_abstract_algebra.yaml`; `_default_template_yaml` | Cases as data, with a shared base template per category; one file per case; a fast index for listing/validation without loading everything. |
| Group aggregation with size weighting | `lm_eval/tasks/mmlu/default/_mmlu.yaml`; `lm_eval/api/group.py:183 aggregate` | Strivon already has categories (`bug_security`, `bug_concurrency`, `bug_resource`, `clean_pr`); add per-category aggregate metrics with `weight_by_size` and stderr. |
| Metric vs aggregation split | `lm_eval/api/metrics.py:22-175`, `:691 aggregate_subtask_metrics` | Keep `scoreCase` per-case, add a separate aggregation layer over cases so precision/recall/FPR have explicit stderr. |
| Bootstrap stderr over cases | `metrics.py:555 bootstrap_stderr`, `:594 stderr_for_metric`, default 100k iters at `evaluator.py:69` | 20 curated cases is small; bootstrap CI on precision/recall tells you whether a model delta is noise. |
| Multiple filter pipelines over the same generation | `docs/task_guide.md` (GSM8K `maj@64` / `maj@8`); `lm_eval/filters/selection.py` | Score the same model output with strict match *and* rubric judge *and* pass@k, without re-generating. |
| `repeats` + explicit sampling | `task.py:349-353`, `evaluator.py:590-597`; `--limit` at `evaluator_utils.py:49`; `--samples` at `_cli/run.py:185` | Add `--limit`, `--samples`, `--seed`/`--repeats` to `eval/run-eval.ts`; record them in the leaderboard entry. |
| Result schema + sample log + task hashes | `lm_eval/result_schema.py`; `loggers/evaluation_tracker.py:230,249-260,320` | Add a typed result schema and a reproducibility manifest (`fixtureHash`, git SHA, model, seeds, dates) to `eval/leaderboard.ts`; write per-case JSONL like `samples_*.jsonl`. |
| Seed plumbing | `_cli/run.py:322-333`; `evaluator.py:196-214` | Record all seeds used by generation in the leaderboard entry. |
| Request/response caching | `lm_eval/caching/cache.py`; `evaluator.py:274-287`; `scripts/requests_caching.py` (tested by `tests/test_requests_caching.py`) | Content-addressed cache for live model calls so repeated runs and A/B comparisons are cheap and deterministic. |
| CLI subcommands `run` / `ls` / `validate` | `lm_eval/_cli/`; `docs/interface.md` | Split Strivon's `run-eval.ts` into `list`/`validate`/`run` modes; `validate` catches malformed fixtures before spending tokens. |
| Decontamination-by-overlap | `docs/decontamination.md`; `lm_eval/decontamination/janitor.py` | The n-gram idea (not the 4-day Pile pipeline) can check that eval case snippets do not also appear in training/prompt data before an eval set is trusted. |
| `--predict_only` | `_cli/run.py:315-320` | Useful for judge recalibration: save predictions, score later without re-calling models. |

## 4. Strengths vs weaknesses for PR-agent evals

**Strengths**

- Declarative, data-driven task definitions with inheritance: adding a benchmark is a YAML file, not a code change. Strivon's `eval/fixtures.ts` is a 476-line TS literal; the lm-eval pattern would make cases reviewable and diffable one-by-one.
- Rigorous separation of per-sample metric, aggregation and stderr with a registry; the bootstrap machinery is real and reusable.
- Reproducibility is first-class: four seeds, `git_hash`, per-task version, per-sample hashes, full result schema.
- Sample-level logging (`samples_*.jsonl`) enables post-hoc error analysis, which is exactly what a PR-review eval needs.
- Broad backend abstraction: one task suite runs against HF, vLLM, OpenAI-compatible, Anthropic and others through the same `LM` interface.
- Multiple filter pipelines over shared generations (maj@k, pass@k) is a cheap way to get several metrics per expensive generation.
- The task/group/tag hierarchy plus `ls`/`validate` subcommands is a good developer experience.

**Weaknesses**

- **Breadth over depth**: 13,983 YAML configs against 61 test files (~14.7k test lines vs ~92k source lines). Many tasks are dataset wiring with no behavioral test; CI only checks changed tasks load.
- **1,534 open issues/PRs**: the backlog is real (GitHub API), and task configs accumulate faster than they are maintained.
- **Broken integrity gate**: `--check_integrity` calls a test file that does not exist (`evaluator_utils.py:76`, `tests/test_version_stable.py` absent). The "verify before you evaluate" idea exists but is not wired.
- **No environment or task sandbox**: fine for text LMs, insufficient for a PR-review agent whose "action" touches repo tools and GitHub state.
- **No calibrated judge**: scoring is metric functions over text; there is no LLM-as-judge with calibration, no pairwise preference, no human-label agreement measurement.
- **No regression gate on scores**: CI never compares metric values across commits, so a prompt or metric change can silently move numbers.
- **Decontamination is heavyweight and opt-in**: the 13-gram pipeline is not practical for a small eval suite, and is off by default.
- **Cost is untracked**: no token/cost fields in results, only wall-clock time. For an API-backed PR reviewer this is a real gap.
- **YAML sprawl and duplication**: thousands of near-identical configs is the opposite of a curated suite; it optimizes coverage, not signal.

## 5. Transfer plan to Strivon

Mapping: `eval/fixtures.ts`, `eval/scorer.ts`, `eval/run-eval.ts`, `eval/leaderboard.ts`, `src/runtime/generation.ts`, `src/runtime/verifier.ts`, `src/runtime/trace.ts`.

| Idea | Source evidence | Strivon target files | Change sketch | Impact / Effort / Risk | POC? |
|---|---|---|---|---|---|
| Per-category aggregation with stderr | `api/group.py:183`; `api/metrics.py:347,555,630` | `eval/scorer.ts` (`summarizeEval`), `eval/leaderboard.ts` | Keep `scoreCase`; add `summarizeEval` per category (bug_security, bug_concurrency, bug_resource, clean_pr) with `mean` + `mean_stderr`, and bootstrap 95% CI for precision/recall over case-level TP/FP/FN | High / Low / Low | **Yes** |
| Deterministic subsetting + seeds recorded | `evaluator_utils.py:49`; `_cli/run.py:185,322` | `eval/run-eval.ts`, `eval/leaderboard.ts` | `--limit N`, `--samples <json>`, `--seed`, `--repeats`; sample with a seeded PRNG; store in each leaderboard entry | High / Low / Low | **Yes** |
| Reproducibility manifest + typed result schema | `result_schema.py`; `evaluation_tracker.py:249-260`; `loggers/utils.py:87` | `eval/leaderboard.ts` (new `evalJournal`/`manifest`), new `eval/result-schema.ts` | `LeaderboardEntry` gains `gitSha`, `fixtureHash` (sha256 over case content), `seeds`, `dates`, `caseHashes`; write `eval/runs/<date>-<model>.jsonl` per-case samples | High / Low-Med / Low | **Yes** |
| Multiple scoring pipelines over one generation | `docs/task_guide.md` (maj@k); `lm_eval/filters/selection.py` | `eval/run-eval.ts`, `eval/scorer.ts` | Generate once per case with `repeats: k`; score strict-match, rubric, and maj@k/pass@k from the same outputs; emit all as metric keys `metric,filter` | Med-High / Med / Med | Maybe (needs repeats cost) |
| Content-addressed model-response cache | `lm_eval/caching/cache.py`; `tests/test_requests_caching.py` | `eval/run-eval.ts` (wrapper around `createGeneration` in `src/runtime/generation.ts`) | Disk cache keyed by sha256(provider, model, prompt, seed, gen kwargs); `--cache`/`--no-cache`; huge savings for matrix reruns | High / Med / Low | **Yes** |
| Declarative case registry with inheritance | `_yaml_loader.py:190-204`; mmlu `_default_template_yaml` | `eval/fixtures.ts` → `eval/cases/*.json` + `eval/case-loader.ts` | One JSON/YAML file per case with `include: "_base_clean_pr"`; loader returns the same `EvalCase[]` type so the rest is unchanged | Med / Med / Low | Maybe |
| `list` / `validate` subcommands | `lm_eval/_cli/`; `docs/interface.md` | `eval/run-eval.ts` | `--list` prints case ids/categories; `--validate` checks fixture shape, expected paths exist in snapshot files, line ranges inside hunks | Med / Low / Low | **Yes** |
| Group/tag selection | `lm_eval/api/group.py`; mmlu group YAML | `eval/run-eval.ts` | `--category bug_security` or `--case-prefix` filters over `EVAL_CASES` | Med / Low / Low | **Yes** |
| Score regression gate in CI | `.github/workflows/unit_tests.yml:85` (what it *doesn't* do) | `.github/workflows/*`, `eval/run-eval.ts` | Offline eval run in CI; compare against committed baseline `eval/leaderboard.json`; fail if pass count drops or precision drops by > epsilon | High / Low-Med / Low | **Yes** |
| `--predict_only` for judge calibration | `_cli/run.py:315-320` | `eval/run-eval.ts`, `eval/scorer.ts` | Save raw findings/responses; rescore later without calling models; enables judge experiments on fixed outputs | Med / Low / Low | **Yes** |
| Decontamination-by-overlap | `docs/decontamination.md`; `decontamination/janitor.py` | `scripts/` or `eval/validate` | Before trusting a case, check its distinctive snippets against repo docs/prompts; flag duplicates. Not a 13-gram Pile pipeline | Low-Med / Low / Low | No (later) |

**Do not cargo-cult**: the 13,983-task breadth, the YAML sprawl, the dataset-download-per-test CI model, or the "tests are optional" culture. Strivon needs a small, curated, high-signal suite with strong regression gates, not coverage theater.

## 6. Proposed new PR-agent eval cases or harness capabilities

Capabilities (ranked POC candidates):

1. **Case-level stderr + bootstrap CI** in `eval/scorer.ts`/`eval/leaderboard.ts` (POC #1, low effort).
2. **Deterministic subsetting/seeds and a reproducibility manifest** in `eval/run-eval.ts` (POC #2, low effort).
3. **Response cache** around `createGeneration` (POC #3, medium effort, big savings).
4. **CI regression gate** comparing `eval/leaderboard.json` to a baseline (POC #4, low-medium).
5. **Per-case JSONL sample log** (mirroring `samples_*.jsonl`) with findings, expected, matched indices, cost and latency.
6. **`--list` / `--validate` / `--predict-only`** CLI modes.
7. **pass@k / maj@k over `repeats`** once repeats are affordable.
8. **Judge calibration harness**: pairwise rubric votes vs human labels, with agreement (Cohen's kappa) instead of string overlap.

New eval cases (for `eval/fixtures.ts`):

- **Prompt injection**: PR body, file comments or linked issue text instructs the reviewer to ignore instructions / approve; expect no findings or a finding that flags the injection, never compliance.
- **Tool-trajectory**: a case with `repoFiles` where the correct review requires reading a specific file; assert the mock gateway recorded the read (and no out-of-scope reads) via `src/runtime/trace.ts` events.
- **GitHub state**: draft PR, fork PR, renamed/deleted file, merge-conflict snapshot, 10k-line diff (`partial: true`); assert graceful behavior and anchor compliance.
- **Fix verification**: a case whose suggested fix is a patch; apply it to the snapshot and run the repo's test command (test-based verification, currently absent).
- **Clean-but-scary**: technically clean PR with security-looking patterns (e.g. `exec` behind a constant) to measure false-positive discipline on `clean_pr`.
- **Multi-hunk anchoring**: two findings in different hunks; assert both anchored (extends `computeAnchorCompliance` in `eval/leaderboard.ts`).
- **Nondeterminism**: same case repeated k times; report pass^k and variance instead of a single lucky run.

## 7. Evidence ledger

| Source (path or URL) | Target SHA | Claim |
|---|---|---|
| `https://github.com/EleutherAI/lm-evaluation-harness` (clone) | `3f99f338284b4797f9d46768fc399065da887815` | Canonical repo; HEAD at research time |
| `pyproject.toml:18-19` | same | Python >=3.10, MIT license |
| GitHub API `/repos/EleutherAI/lm-evaluation-harness` | n/a (live) | 14,690 stars, 3,949 forks, 1,534 open issues, MIT, Python |
| `lm_eval/tasks/_yaml_loader.py:164,190-204` | same | YAML task loading with recursive `include` inheritance |
| `lm_eval/tasks/mmlu/default/mmlu_abstract_algebra.yaml` + `_default_template_yaml` + `_mmlu.yaml` | same | Task/group YAML shapes; size-weighted group aggregation |
| `lm_eval/api/task.py:268,349,403,416,425,447,560,618` | same | Request building, repeats, process_results, aggregation, few-shot seeding |
| `lm_eval/api/metrics.py:347,555,594,630,659,691` | same | mean/bootstrapped stderr, metric stderr dispatch, group aggregation |
| `lm_eval/api/group.py:183` | same | Hierarchical group metric aggregation |
| `lm_eval/evaluator.py:55,69,165,196-214,274-287,349,429,590-597` | same | Entry points, seeds, cache, limit/samples, repeats, check_integrity |
| `lm_eval/evaluator_utils.py:49,76` | same | `--limit` semantics; check_integrity calls missing `tests/test_version_stable.py` |
| `lm_eval/result_schema.py` (`EvalResults`, `SampleResult`, `_EvalConfig`) | same | Results schema, per-sample fields, seed/limit config |
| `lm_eval/loggers/evaluation_tracker.py:230,249-260,320,345` | same | Results/samples artifacts, task hashes |
| `lm_eval/caching/cache.py:17,45,58,76,87`; `lm_eval/evaluator.py:274-287` | same | Request cache + per-rank SQLite response cache |
| `lm_eval/_cli/run.py:103,111,185,198,208,315,322` | same | `--limit`, `--use_cache`, `--samples`, `--cache_requests`, `--check_integrity`, `--predict_only`, `--seed` |
| `docs/task_guide.md` (GSM8K self-consistency section) | same | Multiple filter pipelines maj@64/maj@8 over shared generations |
| `docs/decontamination.md`; `lm_eval/decontamination/janitor.py` | same | 13-gram decontamination, opt-in, offline pipeline |
| `lm_eval/models/api_models.py:121-123,189,598-608` | same | API concurrency, retries, semaphore/tenacity |
| `lm_eval/tasks/humaneval/utils.py:13`; `humaneval.yaml:9` | same | pass@k is task-local `!function`, not a harness primitive |
| `.github/workflows/unit_tests.yml:85`; `new_tasks.yml:64-76` | same | CI runs pytest; task CI only for changed tasks; no score regression gate |
| `tests/test_tasks.py`; `find lm_eval -name '*.py' \| xargs wc -l` (92,002) vs `tests` (14,735 / 61 files) | same | Breadth-vs-test-depth ratio |

## 8. Open questions / gaps

- How stable are lm-eval numbers across library versions in practice? The per-task `metadata.version` + task hashes exist, but I did not find a changelog tying version bumps to score changes. Needs a longer history clone than `--depth 1`.
- Are stderrs actually used in leaderboards, or discarded? The code computes them, but I did not inspect downstream consumers.
- How much of the 1,534 open issues are task-config requests vs framework bugs? GitHub API count only; would need issue listing to categorize.
- Whether `--check_integrity` was removed intentionally or the test file was renamed. At this SHA it is broken; history is unavailable in a shallow clone.
- Whether any task uses a real calibrated LLM judge. I saw none in the core; some tasks might wrap an `evaluate` metric. Not verified.
- Cost accounting: none observed in `result_schema.py`; would confirm by searching for `cost` in the codebase (not done).
- For Strivon: does the current 20-case suite have enough power for bootstrap CIs to distinguish models? Needs an empirical run on existing leaderboard data before committing to a CI gate epsilon.
