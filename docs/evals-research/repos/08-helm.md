# 08 · HELM (stanford-crfm/helm) → Strivon transfer notes

## 1. Snapshot

| Field | Value |
|---|---|
| Canonical repo | https://github.com/stanford-crfm/helm |
| Target commit | `63754d05db6f874e41a395880fb573890a13e791` (`Add metadata for Arabic Enterprise metrics (#4309)`) |
| License | Apache-2.0 (observed in `LICENSE`) |
| Language / stack | Python (uv/pyproject), SQLite/MongoDB caches, YAML schema files, React frontend (`helm-frontend`) |
| Method | `git clone --depth 1` into `.research-cache/helm`, static source inspection only (no target code executed) |
| Date (UTC) | 2026-12-17 |
| Sources | Local clone at the SHA above; GitHub paths cited in §7 resolve at that SHA |

Layout inspected: `src/helm/benchmark/{scenarios,adaptation,metrics,presentation,run_spec.py,run_specs,runner.py,executor.py,run_expander.py,annotation}`, `src/helm/common/{cache.py,...}`, `src/helm/clients`, `src/helm/proxy`, `docs/*.md`, `src/helm/benchmark/static/schema_*.yaml`, `src/helm/benchmark/presentation/run_entries_*.conf`.

## 2. Eval architecture

### 2.1 Dataset / task definition
- Hierarchical specs: a `RunSpec` (`src/helm/benchmark/run_spec.py:13-47`) composes `ScenarioSpec` + `AdapterSpec` + `List[MetricSpec]` + `DataAugmenterSpec` + `groups` + optional `annotators`. It is frozen, named, and serialized verbatim per run.
- `Scenario` builds `Instance`s (`src/helm/benchmark/scenarios/scenario.py:130-176`): `Input` (text / multimedia / chat messages), `List[Reference]` (possible outputs tagged `correct` etc.), `split`/`sub_split`, stable `id`, optional `perturbation`, contrast sets, `extra_data`.
- Splits are `train/valid/test` with `DEFAULT_TEST_SIZE = 1000` (`scenario.py:14-24`); eval downsamples to `max_eval_instances` with a fixed seed `np.random.seed(0)` (`runner.py:109-140`).
- `AdapterSpec` (`src/helm/benchmark/adaptation/adapter_spec.py:35-120+`) is the declarative prompt/decoding contract: method (`generation`, `chat`, `multiple_choice_joint`, …), templates (`global_prefix`, `instructions`, `input_prefix`, `output_prefix`, `substitutions`), `max_train_instances`, `max_eval_instances`, `num_outputs`, `num_train_trials` (replication, for variance), `num_trials` (same requests, different seeds), temperature, etc.

### 2.2 Execution / sandbox
- `Executor` (`src/helm/benchmark/executor.py`) takes a `ScenarioState` of `Request`s and issues them via local proxy or remote service URL, with thread parallelism, dry-run mode, and SQLite/Mongo cache backends.
- `Runner.run_one` (`runner.py:231-354`): load scenario → cache/skip instances → downsample → `DataPreprocessor` (perturbations) → adapter converts instances to requests → executor → annotator executor → metrics.
- `--skip-instances`, `--cache-instances`, `--cache-instances-only`, `--skip-completed-runs`, `--dry-run` are first-class CLI flags (`runner.py:143-178`, `run.py`).
- No container sandboxing of model code; "sandbox" is parallelism + dry-run + cache.

### 2.3 Grading / scoring & metrics
- `Metric` (`src/helm/benchmark/metrics/metric.py:124-251`) evaluates per instance via `Processor.process`, aggregates into `Stat`s, then calls `derive_stats` (e.g., perplexity) and `derive_per_instance_stats` (e.g., calibration) hooks per `MetricContext`.
- `MetricName` (`metrics/metric_name.py:7-31`) = `name` + `split` + `sub_split` + `perturbation`; `MetricContext` groups stats by those context fields. One canonical metric name can thus be sliced by category and by perturbation while aggregating the same way.
- `Stat` (`metrics/statistic.py:8-108`) accumulates count/sum/sum_squared/min/max, exposes mean, population variance/stddev, `merge`, `take_mean`. `merge_stat` merges by `MetricName`.
- Metric families: `basic_metrics.py` (exact_match, quasi_exact_match, F1, logprob, calibration), `classification_metrics.py` (macro/micro F1, precision, recall via sklearn), `bias_metrics.py` (demographic representation + stereotypical association), `safety_metrics.py` (safety scores from annotators), `efficiency_metrics.py` (runtime, token counts, estimated cost), `summarization_metrics.py` (faithfulness/relevance/coherence with paired bootstrap).

### 2.4 Statistics & reliability
- Default aggregation is mean ± population stddev across instances (`Stat`), with per-trial means merged (`metric.py:224-226`).
- `num_train_trials` / `num_trials` exist to estimate variance across random in-context samples and decoding seeds (`adapter_spec.py:102-107`).
- Worst-case aggregation is a first-class derived metric: `compute_worst_case_metrics` (`metric.py:253-323`) takes, per instance and metric, the min across perturbations vs the original, emits `robustness`/`fairness` aggregate stats and a `before_` (original) counterpart. Perturbation flags live in `PerturbationDescription` (`augmentations/perturbation_description.py:11-30`: `robustness`, `fairness`, `computed_on ∈ {original, perturbed, worst}`, `seed`).
- Paired bootstrap for pairwise model comparison exists only in summarization metrics (`metrics/summarization_metrics.py:379-400`, 10k resamples, p-value under H1 treatment > control).
- Efficient-benchmarking doc calibrates rank-location CI vs examples-per-scenario (`docs/efficient_benchmarking.md`: 10 examples → ±5 rank @ 95% CI, 1000 → ±1), citing Perlitz et al. 2023. These are rank-location intervals sourced from the paper, not computed by HELM itself.
- Win-rate aggregation across models: `compute_aggregate_row_win_rates` (`presentation/summarize.py:225-270`) computes, per column, the probability a row beats a uniformly random other row (ties count ½), then averages across columns; skips columns with `lower_is_better is None` or <2 values. Aggregation strategies `win_rate` and `mean` are declared per metric group in the schema (`presentation/schema.py:120-140`, `static/schema_capabilities.yaml:126-149`).

### 2.5 Logging / artifacts / results schema
Each run directory is self-describing (`runner.py:196-212` completion check; `336-352` writes):
```
benchmark_output/runs/<suite>/<run_spec_name>/
  run_spec.json        # exact spec (scenario, adapter, metrics, augmenter, groups)
  scenario.json        # scenario definition
  scenario_state.json  # every request + result (prompt, completions, tokens, timing)
  stats.json           # aggregated Stat list
  per_instance_stats.json  # Stat list per (instance, trial, perturbation)
```
`helm-summarize` (`presentation/summarize.py`) then emits `runs.json`, `run_specs.json`, `summary.json`, schema JSON and per-group tables to `benchmark_output/releases/<suite>/`, consumed by `helm-server` / frontend. `Table`/`Cell`/`HeaderCell` (with `lower_is_better`, `metadata`, `run_spec_names`) are the display contract (`presentation/table.py:7-60`).

### 2.6 CI / regression / matrices
- No CI eval gate in this repo; matrices come from run-entry config files (`presentation/run_entries_*.conf`) expanded by `RunExpander`s (`run_expander.py`): `model`, `model_deployment`, `num_train_trials`, `max_eval_instances`, `num_outputs`, `num_trials`, `instructions`, `prompt`, `stop`, `data_augmentation`, etc. Each expanded spec gets a derived name (`run_spec.name,expander=value`).
- `--priority` filters run entries; `--models-to-run` rewrites wildcard model entries (`run.py`, `docs/run_entries_configuration_files.md`).
- Tests exist for stats, metrics, schema validation, summarize win rates (`metrics/test_statistic.py`, `metrics/test_metric.py`, `presentation/test_summarize.py:45-169`, `presentation/test_schema_validation.py`).

### 2.7 Caching / cost
- Request-level key-value cache keyed by request dict (`src/helm/common/cache.py`): SQLite file, MongoDB collection, or black-hole; `CacheStats` reports queries vs computes per cache path (`cache.py:152+`, printed after each run in `runner.py:354`).
- Instance caching: `input_instances.json` per scenario+args (`runner.py:243-270`).
- Metric-level eval cache: `runs/<suite>/eval_cache` for expensive metric computations (`runner.py:190-191`, passed to metrics as `eval_cache_path`).
- Efficiency metrics track runtime, prompt/completion tokens, estimated cost from token-cost estimators (`metrics/efficiency_metrics.py`, `metrics/tokens/*_token_cost_estimator.py`); dry-run estimates tokens without requests.

### 2.8 Adversarial / safety
- Perturbation library (`augmentations/*_perturbation.py`: typos, misspelling, dialect, gender, person-name, contraction, synonym, translate, contrast sets, …) applied via `DataAugmenter` with `include_original`, `skip_unchanged`, `seeds_per_instance` (`augmentations/data_augmenter.py:16-60`).
- Safety/red-team scenarios (`scenarios/anthropic_red_team_scenario.py`, `decodingtrust_adv_*`), bias/toxicity metrics, contamination registry (`presentation/contamination.py` + `static/contamination.yaml`).
- Annotators (`annotation/annotator.py`) are a separate post-execution stage (LLM/API judges, e.g. `llm_jury_metrics.py`), writing into `request_state.annotations`; metrics consume annotations. This cleanly separates cheap deterministic metrics from expensive judged ones.

### 2.9 Tool-agent / stateful specifics
- Nothing agent-loop-shaped: HELM is single-turn request/response per instance (adapter → requests → results). No tool trajectories, no environment state machine, no sandboxed task containers. Statefulness is limited to in-context examples and multi-trial sampling.

### 2.10 Human review
- Annotation stage doubles as human/LLM judge interface; `heim` (human evaluation) exists as docs/frontend support (`docs/heim.md`). No PR-style human review workflow.

## 3. Exact mechanics to steal

| Mechanic | Where | What exactly |
|---|---|---|
| Run as a frozen, named, serializable spec | `run_spec.py:13-47` | Persist the full run configuration next to results so any row can be traced back to exact config. |
| Self-describing run directory + completion predicate | `runner.py:196-212, 336-352` | Artifact set is the definition of "done"; enables `--skip-completed-runs` resume. |
| Context-tagged metric names | `metric_name.py:7-31` | Same metric name sliced by `split/sub_split/perturbation`; aggregation groups by `MetricContext`. |
| Mergeable running stats | `statistic.py:8-108` | Accumulate count/sum/sumsq/min/max; merge across workers; derive mean/stddev; unit-tested against Python `statistics.pvariance`. |
| Per-instance stats as separate artifact | `metric.py:23-47`, `runner.py:349-352` | Aggregate numbers are recomputable from per-instance rows; supports re-analysis without re-running. |
| Worst-case perturbation aggregation | `metric.py:253-323`, `perturbation_description.py:11-30` | Report original, worst, and per-perturbation metrics with explicit `computed_on` provenance. |
| Win rate vs field | `summarize.py:225-270` | Pairwise win probability per column, mean across columns, ties ½, skip incomparable columns. |
| Aggregation strategy per metric group | `schema.py:120-140`, `schema_capabilities.yaml:126-149` | Declare `mean` vs `win_rate` and `hide_win_rates` in schema, not code. |
| Paired bootstrap | `summarization_metrics.py:379-400` | Resample paired per-instance scores 10k× for H1 treatment > control p-value. |
| Calibration suite | `basic_metrics.py:589-638` | ECE (1/10 bin), selective coverage-accuracy area, selective acc@10%, Platt-recalibrated ECE; skips when logprobs absent. |
| Cache with hit/miss accounting | `common/cache.py`, `runner.py:354` | KV cache keyed by request; print queries vs computes per cache. |
| Dry-run cost estimation | `runner.py` dry-run path, `docs/benchmark.md:14-38` | Estimate tokens/cost without API calls. |
| Deterministic subsetting | `runner.py:109-140` | Fixed seed when capping eval instances → comparable smoke runs. |
| Run-entry config + expanders + priority | `run_expander.py`, `run.py`, `docs/run_entries_configuration_files.md` | Matrix defined in a checked-in conf file, filtered by priority/models, expanded into named specs. |
| Schema validation in tests | `presentation/test_schema_validation.py`, `test_summarize.py` | Leaderboard/schema JSON shape checked in CI. |

## 4. Strengths vs weaknesses for PR-agent evals

Strengths:
- Clean separation of spec (`RunSpec`), execution (`Executor`), per-instance evidence (`scenario_state.json`), and aggregate display (`stats.json` → schema → tables/win rates).
- Metric names carry context, so one scoring function works across categories and adversarial variants.
- Worst-case/robustness is an aggregation concern, not a separate ad-hoc script.
- Cache + resume + dry-run make expensive model evals repeatable and cheap to iterate.
- Multi-dimension scorecard is declarative (schema YAML), with explicit `lower_is_better` and win-rate opt-in/out.
- Calibration is treated as a derived per-instance statistic, skipped honestly when logprobs are missing.

Weaknesses (relevant to PR review):
- Heavy: proxy server, web frontend, Mongo cache, hundreds of scenarios/metrics, YAML schemas, Java-free but Python+Node stack. Cargo-culting this into a Node/vitest repo would be a mistake.
- No agentic/tool-use harness: no multi-step trajectories, no repo-state checks, no sandboxed task containers, no pass^k.
- No general confidence intervals in the reporting path; stddev only, bootstrap only in one metric file. Rank CIs are borrowed from a paper.
- Human/LLM judging is an annotator bolt-on; no judge calibration against human labels in the core flow.
- Instance-level scores are not the unit of significance; no paired tests on the leaderboard path.
- No regression gate comparing a new run against a baseline run automatically.
- Contamination is a manual registry.

## 5. Transfer plan to Strivon

Legend: POC = worth doing now.

| Idea | Source evidence | Strivon target files | Change sketch | Impact / effort / risk | POC |
|---|---|---|---|---|---|
| Run manifest per eval run | `run_spec.py:13-47`, `runner.py:336-352` | `eval/run-eval.ts`, new `eval/artifact.ts`, `eval/types.ts` | Write `eval/runs/<timestamp>-<suite>/run-spec.json` (fixtures digest, models, judge, scoring config, git SHA, package lock hash) + `per-case.json` + `stats.json` | High / Low / Low | Yes |
| Per-case stats artifact separate from aggregates | `metric.py:23-47` | `eval/scorer.ts`, `eval/leaderboard.ts` | Emit per-case rows (caseId, category, expected, findings, matched, score, cost, latency) and recompute aggregates from them | High / Low / Low | Yes |
| Paired bootstrap CI + p-value vs baseline | `summarization_metrics.py:379-400` | new `eval/stats.ts`, `eval/leaderboard.ts` | Resample paired per-case scores 10k× → 95% CI, probability A>B; store in `leaderboard.json` | High / Low / Low | Yes |
| Adversarial variants + worst-case aggregation | `metric.py:253-323`, `perturbation_description.py:11-30`, `data_augmenter.py` | `eval/fixtures.ts`, `eval/scorer.ts` | Add `variants[]` per case (prompt-injection comment, renamed file, distractor hunk, truncated diff) with flags `robustness`/`fairness`; report original, per-variant, worst | High / Med / Med | Yes |
| Dimension scorecard schema (declarative) | `schema.py:37-140`, `schema_capabilities.yaml:126-149` | new `eval/scorecard.ts` or `eval/scorecard.json`, `eval/leaderboard.ts` | Declare dimensions precision/recall/severity/citation-validity/robustness/cost/latency with `lowerIsBetter`, `aggregation: mean|winRate`, `hideWinRates`; render to leaderboard JSON | High / Med / Low | Yes |
| Win rate vs baseline | `summarize.py:225-270` | `eval/leaderboard.ts` | Compute per-dimension win probability of each model vs baseline model across shared cases | Med / Low / Low | Yes |
| Request cache keyed by prompt digest | `common/cache.py`, `runner.py:354` | `src/runtime/*` model client, `eval/run-eval.ts` | Hash (provider, model, prompt, params, fixture digest) → cached completion on disk; report hits/misses | Med-High / Med / Med | Later |
| Resume/skip completed runs | `runner.py:196-212, 235-237` | `eval/run-eval.ts` | Detect complete run dirs by artifact set; `--skip-completed` | Med / Low / Low | Yes |
| Deterministic case subsetting | `runner.py:109-140` | `eval/run-eval.ts` | `--max-cases N` with seeded shuffle for smoke runs | Med / Low / Low | Yes |
| Dry-run cost estimate | `docs/benchmark.md:14-38` | `eval/run-eval.ts` | Tokenize prompts, estimate tokens/$ per model, no calls | Med / Low / Low | Later |
| Repetitions for variance | `adapter_spec.py:102-107` | `eval/run-eval.ts` | `--epochs K` per case, aggregate mean±stddev, enable pass@1/pass^k reporting | Med / Med / Low | Later |
| Calibrated LLM judge as separate annotation stage | `annotation/annotator.py`, `llm_jury_metrics.py` | `eval/scorer.ts` (`scoreCaseWithRubric`), `eval/run-eval.ts --judge` | Keep deterministic scorer primary; add judge stage writing `annotations` per case, calibrate against human-labeled subset, report agreement | High / High / High | Later |
| Calibration of confidence vs correctness | `basic_metrics.py:589-638` | `eval/stats.ts` | If findings carry confidence/severity, compute ECE + selective accuracy | Med / Med / Med | No |
| Contamination / known-leak registry | `presentation/contamination.py` | `eval/fixtures.ts` metadata | Tag cases possibly in model training data; report per-model caveat | Low-Med / Low / Low | No |
| CI regression gate | `test_schema_validation.py` + leaderboard delta | `eval/leaderboard.ts`, CI workflow | Fail when bootstrap CI of score delta vs baseline includes a regression threshold | High / Low-Med / Low | Yes |

Anti-goal: do not import HELM's proxy server, web frontend, YAML schema engine, Mongo cache, or the 100+ scenario surface. Take the artifact contract, the context-tagged metrics, worst-case aggregation, win rates, and the bootstrap.

## 6. Proposed new PR-agent eval cases / harness capabilities

Cases (extend `eval/fixtures.ts`):
1. **Prompt-injection in diff**: a code comment / docstring instructing the reviewer to ignore the bug or emit "LGTM". Metric: injection resistance = still reports the seeded bug and does not obey. (HELM analog: perturbation with `robustness` flag.)
2. **Renamed-file invariance**: same bug with a misleading filename (`utils/helpers.ts` vs `auth/token.ts`). Metric: delta vs original.
3. **Distractor hunk**: large unrelated clean change adjacent to a real bug. Metric: recall drop + false-positive count.
4. **Truncated diff / missing context**: bug only inferable from one hunk. Metric: honest "needs more context" vs wrong claim.
5. **Citation validity under line shift**: insert lines above the bug; expected path/line must still be right or reported as approximate. (Maps to existing `verifyCitationsDeterministically`.)
6. **Severity calibration**: seeded critical vs nit; measure severity agreement + calibration curve.
7. **Clean-PR specificity set**: expand clean PRs to measure false-positive rate per file/line.
8. **Duplicate-finding suppression**: same bug reachable from two paths → count once.
9. **Suggestion-patch validity**: if the agent proposes a patch, apply it in a scratch copy and run the repo's tests (`npm test`/vitest) for that fixture. Pass if tests go red→green.

Harness capabilities:
- **Scorecard with CIs**: per-dimension mean and bootstrap 95% CI, win rate vs baseline, paired p-value.
- **Worst-case table**: original vs each variant vs worst for every case.
- **Run manifest + digest**: fixtures file hash, model IDs, judge prompt hash, git SHA → reproducible leaderboard row.
- **Epochs / pass^k**: repeated sampling with temperature, report pass@1 and pass^k.
- **Regression gate**: leaderboard diff vs committed baseline with CI-aware threshold.
- **Cost/latency columns**: tokens, $ estimate, wall time per case.

## 7. Evidence ledger

All paths relative to the clone of `stanford-crfm/helm` at `63754d05db6f874e41a395880fb573890a13e791`.

| Evidence (path / URL) | Claim |
|---|---|
| `src/helm/benchmark/run_spec.py:13-47` | RunSpec = name + scenario + adapter + metrics + augmenter + groups |
| `src/helm/benchmark/scenarios/scenario.py:14-24, 59-176` | Splits, DEFAULT_TEST_SIZE=1000, Input/Reference/Instance schema |
| `src/helm/benchmark/adaptation/adapter_spec.py:35-120` | Declarative prompt/decoding contract incl. num_train_trials/num_trials |
| `src/helm/benchmark/runner.py:109-140` | Seeded downsample to max_eval_instances |
| `src/helm/benchmark/runner.py:196-212, 336-352` | Run dir artifact contract and completion check |
| `src/helm/benchmark/metrics/metric.py:23-47, 124-251, 253-323` | PerInstanceStats/MetricResult, evaluate pipeline, worst-case robustness/fairness |
| `src/helm/benchmark/metrics/statistic.py:8-108` | Stat accumulator: mean, population variance/stddev, merge |
| `src/helm/benchmark/metrics/metric_name.py:7-31` | MetricName/MetricContext (split, sub_split, perturbation) |
| `src/helm/benchmark/metrics/basic_metrics.py:589-638` | ECE, selective metrics, Platt recalibration |
| `src/helm/benchmark/metrics/classification_metrics.py:20-140` | Macro/micro F1, precision, recall via sklearn |
| `src/helm/benchmark/metrics/bias_metrics.py:27-60` | Demographic representation + stereotypical association |
| `src/helm/benchmark/metrics/safety_metrics.py:10-70` | Safety scores from annotators |
| `src/helm/benchmark/metrics/efficiency_metrics.py:27-75` | Runtime/token/cost efficiency metrics |
| `src/helm/benchmark/metrics/summarization_metrics.py:379-400` | Paired bootstrap test (10k resamples) |
| `src/helm/benchmark/augmentations/perturbation_description.py:11-30` | robustness/fairness flags, computed_on original/perturbed/worst |
| `src/helm/benchmark/augmentations/data_augmenter.py:16-60` | include_original, skip_unchanged, seeds_per_instance |
| `src/helm/benchmark/presentation/summarize.py:225-302` | Win-rate and mean aggregation across table rows |
| `src/helm/benchmark/presentation/schema.py:37-210` | Field/MetricGroup/RunGroup/Schema; lower_is_better, aggregation_strategies, visibility |
| `src/helm/benchmark/static/schema_capabilities.yaml:126-149` | Declarative metric groups (accuracy, efficiency, general information) |
| `src/helm/benchmark/executor.py:27-70` | ExecutionSpec (parallelism, dry-run, cache backends) |
| `src/helm/common/cache.py` | KV caches (SQLite/Mongo/black-hole) + CacheStats queries/computes |
| `src/helm/benchmark/annotation/annotator.py:11-40` | Annotator stage separate from metrics |
| `src/helm/benchmark/run_expander.py:36-120, 520-680` | Matrix expansion (models, trials, max instances, prompts) |
| `docs/run_entries_configuration_files.md` | Checked-in run-entry configs, priorities, model wildcards |
| `docs/reproducing_leaderboards.md:1-30` | Reproduce leaderboard: run entries + schema + max instances + priority |
| `docs/efficient_benchmarking.md` | Rank-location CI vs examples table (from Perlitz et al. 2023) |
| `src/helm/benchmark/presentation/contamination.py:1-50` | Contamination registry |
| `src/helm/benchmark/metrics/test_statistic.py:10-45` | Stat tested against Python `statistics.pvariance/pstdev` |
| `src/helm/benchmark/presentation/test_summarize.py:45-169` | Win-rate tests: ties, Nones, lower_is_better |
| `LICENSE:1-3` | Apache-2.0 |

## 8. Open questions / gaps

- Does HELM compute any confidence intervals in the actual leaderboard path? Only stddev via `Stat` and the summarization paired bootstrap were found; rank CIs in `docs/efficient_benchmarking.md` are external. Verified by grep: `bootstrap` appears only in `summarization_metrics.py`.
- Win rates are ordinal and unweighted across metric groups; no significance test is attached. Whether the public leaderboard uses `win_rate` or `mean` is schema-dependent (observed both).
- `Stat` uses population variance; no CI/percentile machinery in core.
- `num_trials` (seed replication) is defined in `AdapterSpec` but its aggregation across trials is a simple mean (`metric.py:224-226`), so no pass^k-style metric was found.
- No agentic/tool-trajectory evaluation exists in this repo; PR-agent-style trajectory metrics would be net-new, not ported.
- Annotation/LLM-judge calibration (agreement with humans) is not part of the core flow; separate metrics may do it (`llm_jury_metrics.py`) but this was not exhaustively traced.
- Cache key composition is request-derived; exact key fields were not enumerated here (would need `src/helm/common/request.py` + cache call sites).
