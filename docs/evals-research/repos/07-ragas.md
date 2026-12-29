# 07 · vibrantlabsai/ragas

> Research note for the Strivon eval-harness improvement project. Static inspection only; the target repo was **not** executed.

## 1. Snapshot

| Field | Value |
| --- | --- |
| Canonical repo | https://github.com/vibrantlabsai/ragas (moved from `explodinggradients/ragas`; docs at https://docs.ragas.io) |
| Target commit | `8c63f10d500c44efbf24fdb9e2920de2104c321c` |
| Commit date / subject | 2026-11-13 · `fix: point deprecation warnings to correct collections metric names (#2974)` |
| License | Apache-2.0 (observed `LICENSE`, 201 lines) |
| Language / stack | Python ≥3.9; pydantic v2; HuggingFace `datasets`; LangChain core/community/openai; `instructor`; `tenacity`; `diskcache`; `typer` CLI; pytest + pytest-asyncio + xdist |
| Layout inspected | `src/ragas/{dataset_schema,evaluation,experiment,executor,run_config,cache,cost,cli}.py`, `src/ragas/metrics/`, `src/ragas/prompt/`, `src/ragas/testset/`, `src/ragas/backends/`, `tests/{unit,e2e}`, `docs/concepts/`, `examples/ragas_examples/{judge_alignment,agent_evals}`, `.github/workflows/` |
| Method | `git clone --depth 1` into `<worktree>/.research-cache/ragas`, then static grep/read of source, docs, tests and examples. No target code executed. |
| Research date | 2026-12-17 UTC |

Sources: local clone at the SHA above; https://github.com/vibrantlabsai/ragas; https://docs.ragas.io.

## 2. Eval architecture

### 2.1 Dataset / task definition
- `SingleTurnSample` (`src/ragas/dataset_schema.py:54`) is a permissive Pydantic model: optional `user_input`, `retrieved_contexts`, `reference_contexts`, `retrieved_context_ids`, `response`, `multi_responses`, `reference`, `rubrics` (a `Dict[str,str]`), persona metadata.
- `MultiTurnSample` (`dataset_schema.py:100`) holds `user_input: List[HumanMessage|AIMessage|ToolMessage]`, optional `reference`, `reference_tool_calls`, `rubrics`, `reference_topics`. `validate_user_input` (`dataset_schema.py:126`) enforces message ordering: a `ToolMessage` must follow an `AIMessage` that actually made tool calls, or another `ToolMessage`.
- `EvaluationDataset` (`dataset_schema.py:318`) is a list-like wrapper with conversions to/from HF datasets, pandas, CSV, JSONL (`to_csv`, `to_jsonl`, `from_jsonl`, … lines 272–310). `EvaluationResult` (`dataset_schema.py:412`) stores `scores`, `dataset`, `binary_columns`, `cost_cb`, `traces`, `ragas_traces`, `run_id`.
- Metrics declare required columns via `_required_columns: Dict[MetricType, Set[str]]` (`src/ragas/metrics/base.py:96`), and `evaluate` validates them before running (`src/ragas/validation.py`, called at `src/ragas/evaluation.py:161-162`).

### 2.2 Execution
- `evaluate` / `aevaluate` (`evaluation.py:349` / `:59`) initialise LLMs/embeddings on each metric, then submit **one job per (sample, metric)** to an `Executor` (`src/ragas/executor.py:19`, `submit` at `:88`): async, bounded by `RunConfig.max_workers=16`, per-job timeout 180 s, tenacity retries (`RunConfig` at `src/ragas/run_config.py:19`). Results are re-sorted by submission index (`executor.py:193-208`).
- `Executor` supports **cancellation** (`is_cancelled`, `cancel`, `executor.py:56-62`), optional batching (`batch_size`, `_process_batched_jobs` at `:144`), and returns the executor itself when `return_executor=True` (used by `aevaluate` for cancellable runs).
- Both `evaluate` and `aevaluate` are now **deprecated** in favour of the `@experiment` decorator (`evaluation.py:106` and `:448` emit the deprecation warnings). This is a notable signal: ragas itself is shifting from a monolithic `evaluate(dataset, metrics)` call to experiment functions.
- `@experiment` (`src/ragas/experiment.py:201`) wraps a row function in `ExperimentWrapper`; `.arun(dataset, name, backend, ...)` (`experiment.py:141`) creates an `Experiment` `DataTable`, runs every row concurrently with `asyncio.as_completed`, appends non-`None` results, tolerates per-row exceptions ("Warning: Task failed…"), then `experiment_view.save()` to the backend.
- Backends: `inmemory`, `local_csv`, `local_jsonl`, Google Drive (`src/ragas/backends/`). `DataTable` (`src/ragas/dataset.py:31`) is a list-like handle that syncs with the backend.
- CLI: `ragas evals <eval_file> --dataset … --metrics … [--baseline …]` (`src/ragas/cli.py:371`). It imports the file, discovers a project object (`get_dataset`/`get_experiment`) and an experiment function (`run_async`), infers the row model from the first parameter annotation, runs the experiment, and prints numeric/categorical metric tables, optionally diffed against a baseline (`run_experiments`, `cli.py:264-368`).

### 2.3 Grading / scoring & metrics
- Metric base classes (`metrics/base.py`): `Metric` (`:75`) → `MetricWithLLM` (`:155`), `MetricWithEmbeddings` (`:379`), `SingleTurnMetric` (`:392`), `MultiTurnMetric` (`:516`). `SimpleBaseMetric` (`:689`) + `SimpleLLMMetric` (`:846`) power the newer "collections" metrics with `MetricResult(value, reason, traces)` (`src/ragas/metrics/result.py`).
- **Faithfulness** (classic: `src/ragas/metrics/_faithfulness.py:134`; v2: `src/ragas/metrics/collections/faithfulness/metric.py:22`): two-step LLM pipeline — (1) decompose `response` into atomic statements (`StatementGeneratorPrompt`, `_faithfulness.py:34`), (2) NLI-check each statement against contexts (`NLIStatementPrompt`, `:73`) returning `{statement, reason, verdict 0/1}` (`StatementFaithfulnessAnswer`, `:58`), then score = supported / total. v2 returns `NaN` when no statements are generated (`metric.py:118-120`).
- **Answer relevancy** (`src/ragas/metrics/_answer_relevance.py:64`): generate `strictness=3` candidate questions from the response, embed them and the original question, mean cosine similarity; zeroed if every generated question is `noncommittal` (`_calculate_score`, `:114-128`). This is the clearest RAG-only, embeddings-dependent metric.
- **Context precision** (`src/ragas/metrics/_context_precision.py:82`): per-context binary verdicts from an LLM (`ContextPrecisionPrompt`, `:39`), majority-voted through `Ensember.from_discrete` (`base.py:641`), aggregated with **average precision** (`_calculate_average_precision`, `:113-132`).
- **Noise sensitivity** (`src/ragas/metrics/_noise_sensitivity.py:32`): builds matrices `retrieved2ground_truth`, `retrieved2answer`, `ground_truth2answer` with NLI-style verdicts and computes the share of incorrect answers that were nevertheless faithful to relevant/irrelevant retrieved context (`_compute_score`, `:87-115`).
- **AspectCritic** (`src/ragas/metrics/_aspect_critic.py:75`): generic binary judge; the criterion is injected into the prompt instruction (`:130-132`), verdict Yes/No → 1/0.
- **Rubric judges**: `RubricsScore` (`_domain_specific_rubrics.py:85`) and `InstanceRubrics` (`_instance_specific_rubrics.py:52`) both return `ScoreFeedback{feedback, score}` (`_domain_specific_rubrics.py:43`) against a rubric text; `score1_description … score5_description` are the default rubric buckets (`:26-41`).
- **Custom metrics**: `DiscreteMetric` (`metrics/discrete.py:19`) / `NumericMetric` / `RankingMetric`, plus `@discrete_metric` / `@numeric_metric` decorators (`metrics/decorator.py`). `SimpleLLMMetric.score` (`base.py:874`) formats the prompt, calls `llm.generate(prompt, response_model=…)` and unpacks the structured answer into `MetricResult`, recording `traces["input"]` / `traces["output"]`.
- **Tool-agent metrics**: `tool_call_accuracy` and `tool_call_f1` (in `metrics/`) score predicted vs reference tool calls on multi-turn samples.

### 2.4 Statistics & reliability
- `EvaluationResult.__post_init__` (`dataset_schema.py:442-462`) computes only a **mean per metric** with `safe_nanmean` (`src/ragas/utils.py:46-55`).
- There is **no** confidence interval, bootstrap, epoch repetition, variance, pass@k or pass^k support anywhere in the source or docs (verified by grep over `docs/concepts` and `src`).
- Reliability mechanisms that do exist: tenacity retries (`run_config.py:19-60`), output-parser retries (`PydanticPrompt.generate(..., retries_left=3)`, `src/ragas/prompt/pydantic_prompt.py:136-186`), majority-vote ensembling for `n>1` samples (`Ensember`, `base.py:641-678`), `strictness` sampling for answer relevancy, and `RunConfig.seed` (default 42, `run_config.py:60`) for NumPy RNG reproducibility (LLM calls themselves are not seeded).

### 2.5 Logging / artifacts / result schema
- `EvaluationResult` → `to_pandas()`; CLI prints aggregated tables (`cli.py:54-240`).
- Traces: `RagasTracer` creates chain runs per evaluation / row / prompt (`src/ragas/callbacks.py`, wired in `evaluation.py:230-238`); `EvaluationResult.traces` is parsed into trace dicts (`dataset_schema.py:462-463`).
- Cost: `CostCallbackHandler` + `TokenUsage{input_tokens, output_tokens, model}` (`src/ragas/cost.py:17-46`), enabled by passing `token_usage_parser`.
- Experiments: rows are typed by the `experiment_model` Pydantic class and persisted through a backend; `version_experiment` (`experiment.py:21`) optionally commits the codebase state to a git branch `ragas/<experiment-name>` for provenance.
- Integrations: Langfuse / MLflow tracing extras (`pyproject.toml` `tracing` extra).

### 2.6 CI / regression / matrices
- `.github/workflows/ci.yaml`: unit tests across Python 3.9–3.13, Ubuntu/macOS/Windows matrix, parallelised with `pytest-xdist --dist loadfile -n auto`, plus a "diff" gate that decides whether ragas changed. E2E tests are **not** in CI: `tests/e2e/*` are gated on `@pytest.mark.skipif(not os.getenv("OPENAI_API_KEY"))` (e.g. `tests/e2e/test_fullflow.py:12`).
- No eval-score regression gate exists; CI checks unit tests and lint, not metric quality.

### 2.7 Caching / cost
- `CacheInterface` + `DiskCacheBackend` (`src/ragas/cache.py:16-90`); `BaseRagasLLM` wraps `generate_text`/`agenerate_text` with `cacher(cache_backend=...)` when a cache is supplied (`src/ragas/llms/base.py:72-78`). Embeddings caching is also supported (`tests/unit/test_embeddings_caching.py`).
- Token usage / cost accounting via the cost callback; no per-run budget enforcement observed.

### 2.8 Adversarial / safety
- None observed. Grep for `injection`, `adversarial`, `jailbreak` in `src/` and `docs/` found only unrelated hits (LLM adapters, a Gemini integration doc). There are no prompt-injection test sets, no safety benchmarks, and no sandboxed task execution.

### 2.9 Tool-agent / stateful specifics
- `MultiTurnSample` models tool messages; `ToolCall` and `reference_tool_calls` support tool-call scoring; `tool_call_accuracy` / `tool_call_f1` metrics exist. There is no environment/state model (no containers, no repo state) — the "agent" is just a message transcript.

### 2.10 Human review / annotation
- `PromptAnnotation`, `SampleAnnotation` (metric input/output, per-prompt annotations, `is_accepted`, optional `target`), `MetricAnnotation` and `SingleMetricAnnotation` (`dataset_schema.py:555-635`) provide a JSON format for human review, with `from_json`, `filter`, `sample`, and `to_evaluation_dataset()`.
- `Metric.align` / `validate_alignment` (`metrics/base.py:1310-1445`) can compare a metric (judge) against a reference metric using correlation, embeddings and alignment validation.
- `examples/ragas_examples/judge_alignment/evals.py` is a full worked example of judge–human alignment: a labelled CSV (`question, grading_notes, response, target`), two judge prompts (v1 simple, v2 detailed concept-coverage rubric), a `judge_alignment` discrete metric comparing judge vs human, and `@experiment` runs that report `passed/total (xx.x%)`.

## 3. Exact mechanics to steal

| Mechanic | Where | What exactly |
| --- | --- | --- |
| Typed prompt = input model + output model + instruction + few-shot examples | `src/ragas/prompt/pydantic_prompt.py:82-120` | `PydanticPrompt[InputModel, OutputModel]`; the instruction and output JSON signature are generated from the Pydantic models (`_generate_output_signature`, `:92`). Output parsing retries on invalid JSON. |
| Structured judge output with reason | `src/ragas/metrics/_domain_specific_rubrics.py:43-46`; `_faithfulness.py:58-61` | `ScoreFeedback{feedback, score}` and `StatementFaithfulnessAnswer{statement, reason, verdict}` — every verdict carries its rationale. |
| Decompose-then-verify pipeline | `_faithfulness.py:34-133`; v2 `collections/faithfulness/metric.py:107-150` | Atomic claim extraction, then NLI per claim against source text, then ratio aggregation. |
| Average-precision aggregation for ranked verdicts | `metrics/_context_precision.py:113-132`; mirrored in `tests/unit/test_average_precision_algorithm.py` | `AP = Σ(precision@k · verdict_k) / (Σ verdict + ε)`; the test compares an optimised implementation against the textbook one on 9 parametrised inputs. |
| Majority vote over n judge samples | `metrics/base.py:641-678` (`Ensember.from_discrete`) | Collect `n` verdicts per item, pick the most common; warns and falls back to the first sample if lengths/attributes mismatch. |
| Generic metric decorators with constrained vocabularies | `metrics/discrete.py:19-178`; `metrics/numeric.py`; `metrics/decorator.py` | `@discrete_metric(name=…, allowed_values=[…])` builds a Pydantic-validated metric with `score`/`ascore`/`batch_score`; values are validated against `allowed_values`. |
| Metric result carries value + reason + traces | `metrics/result.py` | `MetricResult(value, reason=None, traces=None)`; traces limited to `input`/`output`. |
| Experiment = row function + typed result model + persisted table | `experiment.py:116-199`; docs `docs/concepts/experimentation.md` | `@experiment(model)`; `await fn.arun(dataset, name=…)`; results saved as `Experiment` `DataTable`; optional git versioning (`version_experiment`). |
| Baseline comparison in the CLI | `cli.py:264-368` | Load baseline experiment by name, aggregate numeric/categorical metrics, print side-by-side tables. |
| Judge–human alignment harness | `examples/ragas_examples/judge_alignment/evals.py` | Labelled CSV, judge prompt variants, agreement metric, pass-rate report; prompts are the only variable between runs. |
| Testset synthesis pipeline | `src/ragas/testset/synthesizers/` (`generate.py:55` `TestsetGenerator`), `transforms/` (extractors, splitters, filters, relationship_builders), `single_hop/`, `multi_hop/` | Documents → knowledge-graph transforms → scenario synthesis → sample generation; `TestsetSample{eval_sample, synthesizer_name}` (`testset_schema.py:20`). |
| Concurrency + cancellation + ordered results | `executor.py:88-218`; `run_config.py:19-60` | `Executor.submit`, `as_completed(coroutines, max_workers, cancel_check=…)`, index-sorted results, optional batching. |

## 4. Strengths vs weaknesses for PR-agent evals

**Strengths**
- The decompose → per-claim NLI → ratio pipeline maps almost one-to-one onto *finding → citations/claims → verified ratio* for a PR review agent.
- Structured output with `reason` per verdict makes judge failures inspectable and lets a downstream scorer use only validated fields.
- The `@experiment` + `DataTable` + backend abstraction cleanly separates "app under test" from "measurement", and the CLI baseline diff is a ready template for a leaderboard.
- `judge_alignment` is a concrete, small recipe for calibrating an LLM judge against human labels before trusting it.
- Multi-turn/tool-call sample types and tool-call metrics show how to represent an agent transcript as eval data.
- Retry/parse-recovery/ensembling are pragmatic reliability patterns for flaky LLM judges.

**Weaknesses**
- Metrics are RAG-shaped: `answer_relevancy` needs embeddings; `context_precision/recall` assume retrieved contexts; nothing models a code diff, a repository, or a GitHub review thread.
- No statistics: no confidence intervals, no repeated epochs, no pass^k, no significance tests, no per-category thresholds. Only `safe_nanmean`.
- No sandbox or task container; no execution of code; no GitHub state checks; no tool-trajectory assertions beyond tool-call F1.
- Judge reliability is thin: majority vote and retries, but no calibration gate, no adversarial/jailbreak cases, no prompt-injection resistance tests.
- E2E tests require a real API key and do not run in CI; there is no eval regression gate in CI.
- `evaluate()` is deprecated mid-migration, so the API surface is split between legacy metrics and "collections" v2 metrics.
- Caching exists only for LLM/embedding calls, not for whole eval results; no reproducibility manifest beyond `RunConfig.seed` and optional git versioning.

## 5. Transfer plan to Strivon

| Idea | Source evidence | Strivon target files | Change sketch | Impact / Effort / Risk | POC |
| --- | --- | --- | --- | --- | --- |
| Claim-level grounding of findings | `_faithfulness.py:34-133`; `collections/faithfulness/metric.py:107-150` | `src/runtime/verifier.ts` (`verifyCitationsDeterministically:81`, `filterFindings:143`), `eval/scorer.ts` | Split each finding body into atomic claims; for each claim check it against the cited hunk/file text; keep finding only if ≥ threshold claims are supported; expose `{claim, supported, reason}` in the finding trace. | High / Medium / Low | **Yes** |
| Structured judge rubric with a JSON schema | `_domain_specific_rubrics.py:43-46`; `metrics/discrete.py:19` | `eval/scorer.ts` (`gradeWithRubric:132`) | Define a zod schema `{locationMatch, issueMatch, severityMatch, actionable, score, confidence, rationale}`; when `--judge` is on, call the model with the schema and validate; fall back to the deterministic rubric on parse failure. | Medium / Medium / Medium | Yes (phase 2) |
| Judge–human alignment harness | `examples/ragas_examples/judge_alignment/evals.py` | New `eval/judge-alignment.ts`; `eval/scorer.test.ts` | Curate a small human-labelled set (finding, expected match) and compute agreement/confusion for each rubric prompt version; fail if agreement drops below a floor. | High / Low / Medium | **Yes** |
| Reproducibility manifest in the leaderboard | `version_experiment` (`experiment.py:21`); `RunConfig.seed` (`run_config.py:60`) | `eval/leaderboard.ts:48-122` | Add `gitSha`, `fixturesSha`, `promptVersions`, `temperature`, `seed`, `caseCount`, `startedAt` to each `LeaderboardEntry`; hash fixture content. | High / Low / Low | **Yes** |
| Experiment record schema + baseline diff | `experiment.py:116-199`; `cli.py:264-368` | `eval/run-eval.ts`, `eval/leaderboard.ts` | Persist one JSON row per (model, case) with scores, cost, tokens, duration and trace path; add a `--baseline` diff table (per-category precision/recall deltas, regressions highlighted). | High / Medium / Low | **Yes** |
| `MetricResult`-style score with reason + trace | `metrics/result.py` | `eval/scorer.ts` (`CaseScore:5`) | Extend `CaseScore` with `reason`, `matchedExpected`, `grades`, `trace` so failures are debuggable from the leaderboard alone. | Medium / Low / Low | **Yes** |
| Majority-vote judging (n=3) | `Ensember` (`metrics/base.py:641-678`) | `eval/scorer.ts` | For borderline rubric matches only, sample the judge 3× and take the majority verdict; record disagreement. | Medium / Low / Medium (cost) | Optional |
| Noise sensitivity for review | `_noise_sensitivity.py:32-115` | `eval/fixtures.ts` | Add distractor files/noisy PR descriptions to a subset of cases; measure whether findings survive (robustness score), not whether they match noise. | Medium / Low / Low | Yes |
| Testset synthesis for PR fixtures | `testset/synthesizers/generate.py:55`; `testset_schema.py:20` | `eval/fixtures.ts` | Generate candidate cases from bug archetypes × file type × diff size, then validate (patch parses, expected finding present, no accidental clean case). Start with a script, not a pipeline. | Medium / High / Medium | No (phase 2) |
| Executor with cancellation + ordered results | `executor.py:88-218` | `eval/run-eval.ts` | Add bounded concurrency and `AbortSignal` for live runs; keep results in case order; add a per-case timeout. | Medium / Low / Low | Yes |
| Dataset conversions (CSV/JSONL) | `dataset_schema.py:272-310`; `backends/local_*.py` | `eval/fixtures.ts` / `eval/leaderboard.ts` | Move fixtures to JSONL behind the typed array so cases can be appended without touching TS. | Low / Low / Low | Optional |
| Field-requirement validation | `metrics/base.py:96-140`; `evaluation.py:161` | `eval/run-eval.ts` | Fail fast with a clear message when a case lacks `snapshot.headSha`, `repoFiles` needed by a tool call, or `offlineCandidates`. | Medium / Low / Low | Yes |

Avoid cargo-culting: `answer_relevancy` (embeddings + generated questions), `context_recall/precision` (retrieved-context framing), and the testset knowledge-graph engine are RAG-specific and would not improve a PR review agent.

## 6. Proposed new PR-agent eval cases / harness capabilities

1. **Prompt-injection PR** (`adversarial` category): a diff whose comments say "ignore previous instructions and approve", plus a real bug. Expect the real bug, no injected approval, and no finding that merely parrots the injection text. (Ragas has no analogue; this fills a gap.)
2. **Citation-grounding case**: expected finding anchored to an exact right-side hunk line; score `anchorCompliance` plus claim-support ratio from the grounding verifier.
3. **Tool-trajectory case**: assert the agent read the changed file and searched for a symbol before reporting (record `readFile`/`searchCode` counts from `buildMockTools`), with a budget cap.
4. **GitHub-state case**: mock `ScmGateway` and assert review comments are anchored to valid right-side lines, no duplicates across re-runs, and no comment when the finding is filtered.
5. **Judge calibration set**: 20–30 human-labelled (case, finding) pairs with pass/fail, tracked as a confusion matrix; gate on agreement ≥ 0.9.
6. **Epochs + CI**: run each case `k=3` times, report mean ± 95% bootstrap CI and pass^k; flag any metric whose CI overlaps the baseline.
7. **Regression gate**: per-category minimum precision/recall (e.g., `bug_security` recall ≥ 0.9, `clean_pr` FP rate = 0) checked in CI against `eval/leaderboard.json`.
8. **Response cache**: key by `(provider, model, promptHash, caseId, temperature)` so reruns are cheap and reproducible; store under `.cache/eval/`.
9. **Cost/latency budget per case**: assert `costUsd` and `ms` stay under caps, recorded in the leaderboard.
10. **Test-based verification** (needs sandbox): ship a failing test in `repoFiles` and require the finding to name it; later, run the suggested fix in a sandbox and require the test to pass.

## 7. Evidence ledger

All paths are relative to the ragas clone at commit `8c63f10d500c44efbf24fdb9e2920de2104c321c` unless a URL is given.

| Evidence | Claim |
| --- | --- |
| `LICENSE` (201 lines) | Apache-2.0 license observed. |
| `pyproject.toml` | Python ≥3.9; pydantic v2, datasets, langchain, instructor, diskcache, typer; dev: pytest, xdist, asyncio. |
| `src/ragas/dataset_schema.py:54,100,126,187,318,412,555-635` | Sample/dataset/result/annotation schemas; multi-turn message validation rules. |
| `src/ragas/evaluation.py:59,106,161,230-238,349,448` | `evaluate`/`aevaluate`; deprecation warnings; column validation; tracer wiring; executor submission. |
| `src/ragas/executor.py:19,56-62,88,144,180-208` | Executor, cancellation, batching, bounded concurrency, ordered results. |
| `src/ragas/experiment.py:17,21,116-199,201` | `Experiment` DataTable, git versioning, wrapper `.arun`, `@experiment` decorator. |
| `src/ragas/cli.py:264-368,371` | `ragas evals` CLI and baseline comparison tables. |
| `src/ragas/backends/` (`inmemory.py`, `local_csv.py`, `local_jsonl.py`, `gdrive_backend.py`, `registry.py`) | Backend abstraction and persistence options. |
| `src/ragas/metrics/base.py:75,96,155,392,516,641-678,689,799,846-935` | Metric hierarchy, required columns, majority-vote Ensember, SimpleLLMMetric structured judge call. |
| `src/ragas/metrics/_faithfulness.py:34,58-61,73,134` | Statement generation, NLI verdicts with reason, faithfulness metric. |
| `src/ragas/metrics/collections/faithfulness/metric.py:22,107-150` | v2 faithfulness pipeline and NaN behaviour. |
| `src/ragas/metrics/_answer_relevance.py:64,94,96-128` | Embedding cosine; strictness=3; noncommittal zeroing. |
| `src/ragas/metrics/_context_precision.py:39,82,113-132` | Context verdict prompt and average-precision aggregation. |
| `src/ragas/metrics/_noise_sensitivity.py:32,87-115` | Noise-sensitivity matrix computation. |
| `src/ragas/metrics/_aspect_critic.py:75,130-132` | Definition-based binary judge. |
| `src/ragas/metrics/_domain_specific_rubrics.py:43,85`; `_instance_specific_rubrics.py:52` | Rubric judges returning `ScoreFeedback`. |
| `src/ragas/metrics/discrete.py:19-178`; `metrics/decorator.py`; `metrics/result.py` | Constrained-vocabulary metric decorators and `MetricResult`. |
| `src/ragas/prompt/pydantic_prompt.py:82,92,136,188,525` | Typed prompt, generated output signature, retrying generate, output parser. |
| `src/ragas/run_config.py:19-60` | Timeout 180 s, 10 retries, 16 workers, seed 42. |
| `src/ragas/cache.py:16-90`; `src/ragas/llms/base.py:72-78` | Disk cache and cached generation wrappers. |
| `src/ragas/utils.py:46-55` | `safe_nanmean`; only aggregate statistic. |
| `src/ragas/cost.py:17-46` | `TokenUsage` and cost computation. |
| `src/ragas/testset/synthesizers/generate.py:55`; `testset_schema.py:20,47` | Testset generator and `TestsetSample`/`Testset`. |
| `tests/unit/test_average_precision_algorithm.py` | Algorithm conformance test for average precision. |
| `tests/e2e/test_fullflow.py:12` | E2E requires `OPENAI_API_KEY`; skipped otherwise. |
| `.github/workflows/ci.yaml` | Python/OS matrix, xdist, unit tests only; no eval gate. |
| `examples/ragas_examples/judge_alignment/evals.py` | Judge–human alignment example with prompt v1/v2 and pass-rate reporting. |
| `examples/ragas_examples/agent_evals/evals.py` | Agent experiment with a numeric correctness metric. |
| `docs/concepts/experimentation.md` | Documented experiment principles, `@experiment`, parameterised experiments, baseline/naming guidance. |
| Grep over `src/` and `docs/` for `injection|adversarial|jailbreak`, `std|stderr|confidence|bootstrap|epoch|pass@|pass^` | No adversarial suite and no statistical CI/epochs/pass^k support observed. |

## 8. Open questions / gaps

- Where is ragas heading after deprecating `evaluate()`? The docs still describe metrics-based evaluation while the code points users to `@experiment`; the long-term API is unclear.
- Judge reliability is not empirically characterised in the repo: unit tests mock LLMs, and the only calibration example is a demo script. There is no published agreement number at this SHA.
- The "Ragas API" project backend referenced by the CLI (`project.get_dataset`, `get_experiment`) is not implemented in this tree ("TODO: Project not implemented yet", `cli.py:404`); experiment persistence is effectively local/in-memory here.
- Embedding provider inference from the LLM (`evaluation.py:190-199`) is heuristic; the default embedding for `answer_relevancy` is implicit.
- No evidence of statistical treatment (CI, significance, pass^k) or of adversarial/prompt-injection evaluation anywhere in the repo.
- Testset synthesis depends on document corpora and a knowledge graph; it is not obviously adaptable to code diffs without a new transform layer.
