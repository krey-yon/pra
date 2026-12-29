# WATCHER.md — Quality Rubric, Taxonomy, Re-task Templates & Round-2 Audit Protocol

> **Role:** independent watcher for the 10-repo eval-research swarm.
> **Mission:** keep repo slices from 10 workers honest, comparable and useful for improving the
> Strivon (`pra`) eval harness, then audit them in Round 2.
> **Scope of this document (Round 1):** the rubric, taxonomy matrix structure, per-repo probe
> questions, re-task templates, POC acceptance criteria, audit checklist/scoring, and watcher
> behavior for Round 2.
> **Date:** 2026-12-17 UTC. **Target project:** `pra` (repository root; Node 24 native
> TypeScript, vitest, Postgres; eval harness in `eval/`, runtime in `src/runtime/`).
> **Sibling slices:** `swarm-01-inspect-ai` … `swarm-10-tau-bench`, outputs at
> `docs/evals-research/repos/NN-<repo>.md` (e.g. `01-inspect-ai.md`).

---

## 0. How to use this document

| Section | Used by | When |
|---|---|---|
| §1 Done predicate & rubric | workers, orchestrator | before/while a slice is written |
| §2 Taxonomy matrix | orchestrator (merge), watcher | cross-repo comparison |
| §3 Probe questions | watcher, orchestrator | Round 2 or when a slice looks thin |
| §4 Re-task templates | orchestrator | a slice fails the rubric |
| §5 POC acceptance | implementers, watcher | when a POC is proposed/built |
| §6 Audit checklist | watcher | every Round-2 slice |
| §7 Watcher behavior | watcher | Round 2 |

The orchestrator applies §1/§6 to worker output; the watcher does the same independently in
Round 2 and returns verdicts (ACCEPT / REVISE / RE-TASK / GAP) plus cross-repo gap notes.

---

## 1. Done predicate & acceptance rubric for repo slices

### 1.1 Done predicate (all must hold for a slice to be "done")

A slice `docs/evals-research/repos/NN-<repo>.md` is **done** only if:

1. **Identity block** at the top: repo `owner/name`, canonical URL, **target commit SHA** (full
   40-hex), branch/date inspected, and the local path/method used to inspect it
   (e.g. `git clone … && git checkout <sha>`; `rg`, file paths, line ranges).
2. **Source-inspected mechanics**: every claimed mechanism is backed by a citation of the form
   `path/to/file.ext:LINE[-LINE] @ <sha>` (or a URL with commit-pinned path). README/marketing
   claims alone are **not** admissible evidence.
3. **Strivon transferability**: an explicit statement of what a PR-review agent (not a general
   LLM benchmark) can use, plus a concrete **integration table** (see §1.3) referencing real
   `eval/*` and/or `src/runtime/*` files.
4. **POC candidates**: ranked list with impact / effort / risk (see §1.4).
5. **Strengths and weaknesses**: explicit, specific, sourced; weaknesses must include what the
   repo does *not* solve.
6. **Matrix row** filled for all 14 dimensions of §2, each cell carrying a state + evidence pointer.
7. **No popularity substitutes**: stars, "widely used", "industry standard" are inadmissible as
   justification. A mechanism is valuable only if its mechanics transfer.
8. **SHAs and method recorded** (same as 1, but also for every upstream file quoted; if the repo
   moved/renamed, record both old and new identity and the SHA of each inspected tree).

### 1.2 Acceptance rubric (0–2 per criterion; details in §6)

| # | Criterion | Critical? | 0 = | 1 = | 2 = |
|---|---|---|---|---|---|
| C1 | Provenance & identity (repo, URL, full SHA, method) | **yes** | missing SHA or method | SHA present but method vague | full SHA + exact inspection method + pinned paths |
| C2 | Source-inspected mechanics | **yes** | README-only | some claims sourced, some not | every mechanism claim cites file:line @ SHA |
| C3 | Evidence citation quality | **yes** | no citations / dead links | sparse or unpinned | dense, pinned, verifiable, includes line ranges |
| C4 | Transferability to PR-review agent | no | absent | generic "could help testing" | concrete mapping of mechanism → review-agent use |
| C5 | Strivon integration mapping | no | absent | mentions `eval/` loosely | table with real files, change type, expected benefit |
| C6 | POC candidates ranked | no | absent | list without ranking | ranked impact/effort/risk + acceptance sketch |
| C7 | Strengths & weaknesses | no | absent | generic | specific, sourced, includes non-solutions |
| C8 | Matrix row completeness | no | empty/guessed | 14/14 with weak evidence | 14/14 with state + evidence pointer per cell |
| C9 | Reproducibility (commands, paths, SHAs) | no | none | partial | reviewer could redo the inspection from the doc |
| C10 | Insight beyond the README | no | restates marketing | some synthesis | original mechanics insight a maintainer would recognize |

**Verdict thresholds** (per slice): total /20 →

- **ACCEPT**: ≥ 16 and no *critical* criterion = 0.
- **REVISE**: 12–15, or any non-critical 0.
- **RE-TASK**: < 12 **or any critical criterion = 0** (C1, C2, C3).
- **GAP**: only after the re-task ladder in §4.5 is exhausted (never a pass).

### 1.3 Required Strivon integration table

Each slice must contain a table shaped like:

```markdown
| Repo mechanism (source) | Strivon touchpoint | Change type | Expected benefit | POC? |
|---|---|---|---|---|
| fail-to-pass test grading (SWE-bench) | eval/scorer.ts, eval/fixtures.ts | extend | test-based verification of suggested fixes | yes |
| pass^k reliability metric (tau-bench) | eval/leaderboard.ts, eval/scorer.ts | new metric | stability-aware pass rates | yes |
| YAML task registry (lm-eval-harness) | eval/fixtures.ts (new eval/tasks/*.yaml) | adapt | data-driven case definition | yes |
| sandboxed container per task (terminal-bench) | src/runtime/generation.ts + eval | new contract | real tool execution in evals | later |
```

`Change type` ∈ {adopt, adapt, extend, new}. Every row must cite a real file (verify with
`ls`/`rg` before writing it; do not invent paths). Benefit must be stated in PR-review terms
(e.g. "fewer false positives on clean PRs", "detects injected instructions in diff text"),
not "better benchmarks".

### 1.4 POC candidate format (ranked)

```markdown
### POC-1 <name>  (impact: high | effort: S/M/L | risk: low/med/high)
- Mechanism borrowed: <one line + source citation>
- Strivon change: <files, API surface>
- Acceptance: <measurable, offline-checkable criterion, see §5>
- Why now: <dependency on other POCs>
```

Ranked by `impact / effort` with risk as a tiebreaker; at least 2, at most 5 candidates.

### 1.5 FAIL conditions (hard)

A slice **fails** (automatic RE-TASK, regardless of score) if any of:

- No commit SHA, or a SHA that does not correspond to the inspected tree.
- No source citation (file:line) for the central mechanism claims.
- Marketing/README-only evidence presented as mechanics ("it supports everything").
- Invented Strivon file paths that don't exist in `pra`.
- Popularity substitute ("used by OpenAI, therefore…").
- Pseudocode-only: presenting a reconstruction as inspected source without saying so.
- No Strivon mapping at all, or mapping that ignores `eval/` and `src/runtime/`.
- Copy-paste of the upstream README or of another repo's slice.
- Numbers (scores, benchmark results) quoted without a source location.
- Repo identity wrong (different repo/fork than assigned, or outdated tree without noting it).

---

## 2. Capability taxonomy matrix structure

The orchestrator merges the 10 slices into one matrix. **Every cell** = `state` + `evidence`.

**State legend** (must be identical across all repos):

| Symbol | State | Meaning |
|---|---|---|
| ● | full | production-grade mechanism, source-confirmed |
| ◐ | partial | exists but limited/harness-specific |
| ○ | absent | not present in source (say "not found", not "impossible") |
| ? | unknown | not inspected / cannot tell — counts against the slice |
| n/a | not applicable | only where genuinely meaningless for the repo |

Cell format: `● path/file:line @ sha` (or `○ verified by rg '<term>' no hits @ sha`).
A `?` cell is allowed at most 2 times per row before it counts as a coverage failure.

**Template:**

```markdown
| Dimension | inspect_ai | lm-eval | promptfoo | openai/evals | deepeval | SWE-bench | ragas | HELM | terminal-bench | tau-bench |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 Task/dataset registry & schema | | | | | | | | | | |
| 2 Sandboxed execution | | | | | | | | | | |
| 3 Deterministic verification / test-based grading | | | | | | | | | | |
| 4 LLM-judge calibration & structured rubric | | | | | | | | | | |
| 5 Statistics / reliability (epochs, CIs, bootstrap, pass^k) | | | | | | | | | | |
| 6 CI regression / matrices / baselines | | | | | | | | | | |
| 7 Adversarial / red-team / prompt injection | | | | | | | | | | |
| 8 Tool-agent trajectory & state assertions | | | | | | | | | | |
| 9 Logging / artifacts / results schema | | | | | | | | | | |
| 10 Caching / cost / efficiency | | | | | | | | | | |
| 11 Human review / triage | | | | | | | | | | |
| 12 Reproducibility / manifests | | | | | | | | | | |
| 13 Maintenance / tests health | | | | | | | | | | |
| 14 Transferability to PR-review agent | | | | | | | | | | |
```

**Per-dimension evidence rules** (what counts as ●/◐):

1. **Task/dataset registry & schema** — declarative task/case definitions (YAML/JSON/py registry), typed sample schema, versioning of datasets. ● only if registry + schema + versioning are all source-confirmed.
2. **Sandboxed execution** — per-task isolation (container/VM/process), resource limits, cleanup. ● if a real sandbox is created per task with limits; ◐ if isolation exists but leaks (e.g. shared tmp, no network policy); ○ if tasks run in-process.
3. **Deterministic verification / test-based grading** — unit tests, fail-to-pass/pass-to-pass, exact-match asserts, patch application. ● if grading executes tests in isolation and reports structured results.
4. **LLM-judge calibration & structured rubric** — judge prompts with anchored rubrics, calibration against human labels, agreement metrics, structured outputs. ● only with calibration/agreement evidence; ◐ for uncalibrated rubric judge; ○ for no judge.
5. **Statistics/reliability** — epochs/repeats, standard error or CI (bootstrap), pass^k or similar reliability metric, aggregation across seeds. ● if at least CI *and* repeats exist.
6. **CI regression / matrices / baselines** — model×task matrices, baseline comparisons, regression gating in CI. ● if a PR-gating workflow exists.
7. **Adversarial/red-team/prompt injection** — attack plugins, injected-content fixtures, canary checks. ● if injection detection is asserted somewhere.
8. **Tool-agent trajectory & state assertions** — records tool calls, asserts on environment state after actions, trajectory-level grading. ● if both trajectory capture and state assertions exist.
9. **Logging/artifacts/results schema** — structured run logs, per-sample records, versioned schema, viewer/summarizer. ● if schema is versioned and machine-readable.
10. **Caching/cost/efficiency** — request/model-response cache, parallelism, resume, token accounting.
11. **Human review/triage** — annotation UI, adjudication, leaderboard review.
12. **Reproducibility/manifests** — lockfiles, pinned images, seeds, run manifests with hashes.
13. **Maintenance/tests health** — CI passing, recent activity, test suite for the harness itself (note as of SHA date).
14. **Transferability to PR-review agent** — watcher-assigned: how much of the repo's mechanics could improve `pra/eval` for a PR reviewer (not a general benchmark runner).

**Matrix audit rules (watcher, Round 2):** identical legend in every row; no repo gets a ●
without a citation; suspicious uniformity (e.g. every repo ○ on sandboxing when inspect_ai /
terminal-bench / SWE-bench exist) is flagged; each row must agree with its slice's prose.

---

## 3. Per-repo follow-up probe questions

Each slice must answer these (or the watcher asks them in Round 2). They are chosen to expose
shallow reporting and pull out PR-agent-transferable mechanics.

### 3.1 `01` UKGovernmentBEIS/inspect_ai
1. How does `SandboxEnvironment` (Docker/local) create, limit and tear down per-sample environments, and what network policy does it enforce? Cite the sandbox/files module.
2. How are `solver` and `scorer` composed, and how does a `Task` bind dataset samples to them? Show the registry (`inspect_ai/_registry` or equivalent) and how third parties register.
3. How is the standard error / CI computed and reported in eval logs? Is it bootstrap or analytic? Cite the metrics module.
4. What exactly is stored in the eval log (`.eval`/`.json`) schema, and how are per-sample messages, scores, and usage recorded? What does the log viewer consume?
5. How does the agentic tool-calling loop work (tool definitions, approvals, human scoring), and what would a PR-review agent reuse for multi-turn review?
6. Which mechanism is the single best transfer to `pra/eval` and why (map to `eval/scorer.ts`, `eval/fixtures.ts`, `eval/run-eval.ts` or `src/runtime/*`)?

### 3.2 `02` EleutherAI/lm-evaluation-harness
1. How is a task defined in YAML (`task`, `dataset_path`, `doc_to_text`, `doc_to_target`, filters) and what schema validates it? Cite `lm_eval/tasks` and the config loader.
2. How do `filters` (fewshot, regex, choice) transform samples, and where would an equivalent live in Strivon's fixture pipeline?
3. How are metrics computed and aggregated (per-sample → corpus), and how is stderr computed (bootstrap_iters)? Cite the metrics/aggregation code.
4. What caching exists (`caching`, `use_cache`, HF datasets cache, `--limit`), how is it keyed, and what does it cost in storage?
5. How does the harness handle grouped tasks (`group`/`tag`) and contamination checks (`--check_integrity`)?
6. What is the minimal task definition a PR-review eval could express, and what would the harness's YAML registry replace in `eval/fixtures.ts`?

### 3.3 `03` promptfoo/promptfoo
1. What is the config schema (`promptfooconfig.yaml`: prompts, providers, tests, assertions, scenarios) and how is it validated? Cite `src/types`/schema files.
2. Enumerate the deterministic assertion types (contains, regex, json, javascript, similar, levenshtein…) vs model-graded (`llm-rubric`, `factuality`, `g-eval`) and how grading configs are composed.
3. How do red-team plugins and strategies work (the `redteam` module): plugin catalog, attack strategies, grading of attack success? Which are prompt-injection relevant?
4. How are test matrices generated (providers × prompts × tests, `--filter`), and how does the GitHub Action / CI integration gate a PR?
5. How is caching implemented and keyed, and how is cost computed per provider?
6. Which assertion/red-team mechanism maps best onto Strivon's `eval/scorer.ts` and a future adversarial fixture set?

### 3.4 `04` openai/evals
1. How is an eval registered (`evals/registry/evals/*.yaml`: id, metrics, eval class) and what is the template/sample schema? Cite the registry and loader.
2. How do graders work (`Match`, `Includes`, `FuzzyMatch`, `ModelGradedSpec` with template/choice_scores) and how is model-graded grading implemented and configured?
3. How does `oaieval` record results (`recordlogs`, event log format, final report) and what schema do the logs use?
4. What is the eval class contract (`Eval`, `recorded_samples`, `final_report`) and how hard is it to reuse for a different domain?
5. What are the documented limitations (no sandboxing? no statistical repeats? no tool loop?) and are they confirmed in source?
6. What is worth borrowing for `pra`'s scorer (e.g. fuzzy matching, model-graded template) vs what is legacy?

### 3.5 `05` confident-ai/deepeval
1. What is the `LLMTestCase`/`Golden` schema (input, actual_output, expected_output, retrieval_context, tools_called…) and how is it validated?
2. How do metric classes work (`DeepEvalBaseLLM`, `BaseMetric`, `GEval` criteria/steps, `evaluate()`), and how are metric thresholds/pass criteria applied?
3. How is judge-model calibration or self-consistency handled (e.g. `GEval` rubrics, `evaluate(..., ignore_errors)`, `Confident AI` datasets)? Is there agreement measurement with humans?
4. How does pytest integration work (`assert_test`, `deepeval test run`), and how does it report per-test metrics?
5. How do synthetic data generation and red-teaming (`deepeval red-team`) construct adversarial inputs, and is prompt injection covered?
6. Which pieces are transferable to `pra` without depending on their SaaS (metric interface, test-case schema, pytest hook)?

### 3.6 `06` SWE-bench/SWE-bench
1. How is an instance defined (`instance_id`, repo, base_commit, patch, test_patch, FAIL_TO_PASS, PASS_TO_PASS) and how were instances collected/validated? Cite the collection code.
2. How does the evaluation harness build a per-instance Docker image (specs in `swebench/collect`/`harness`), apply the model patch, and run the test command? What isolation and timeout exist?
3. How are FAIL_TO_PASS/PASS_TO_PASS parsed from logs (`log_parsers`), and how are resolved/unresolved decisions computed? What are the known sources of false positives?
4. How does `run_evaluation` handle concurrency, caching of images, and resource limits, and how are predictions/results recorded (JSON schema)?
5. What is the minimal analog for Strivon: verifying a suggested fix by running tests in a sandbox against the PR head? Which Strivon files would own it (`eval/` + `src/runtime/`)?
6. What did the authors list as limitations (test flakiness, contamination, patch application failure) and how are they handled in code?

### 3.7 `07` vibrantlabsai/ragas
1. What is the dataset/sample schema (`SingleTurnSample`, `EvaluationDataset`, `Testset`) and how is it validated (`pydantic` models)?
2. How are metrics defined (`Metric` ABC, `MetricWithLLM`, `SingleTurnMetric`, `evaluate()`), and how are promises/async batching used?
3. How does testset generation work (knowledge-graph transforms, synthesizers, distributions), and could a similar generator produce PR-review cases from repo history?
4. What LLM-judge prompts/rubrics do the metrics use (faithfulness, answer relevancy, context precision…), and is there any calibration or agreement check?
5. What caching/experiment-tracking exists (run config, callbacks, ragas app), and what is local vs cloud?
6. What is transferable to `pra/eval` (metric interface, dataset schema, synthetic case generation) and what requires a SaaS?

### 3.8 `08` stanford-crfm/helm
1. How is a run defined (`RunSpec`, `RunEntry`, `Scenario`/`Adapter`, `ModelDeployment`) and how are runs executed (`helm-run`, suites in `src/helm/suites`)?
2. How are metrics computed and aggregated (per-instance → per-run statistics, confidence intervals, win rates) and where is the stat code? Cite it.
3. What is the artifact schema (`run_spec.json`, `scenario_state.json`, `stats.json`, `per_instance_stats.json`) and how does `helm-summarize` build the leaderboard?
4. How does it handle multiple runs/seeds and statistical tests (`bootstrap`, paired tests), and what does the leaderboard display?
5. How are model deployments and adapters configured, and what sandboxing (if any) exists for code execution scenarios?
6. Which mechanism best transfers to Strivon: the run-spec/manifest discipline, the stats layer, or the artifact schema? Map each to `eval/leaderboard.ts`, `eval/run-eval.ts`.

### 3.9 `09` harbor-framework/terminal-bench-1
1. What is the task format (`task.yaml`, `Dockerfile`/compose, `tests/` scripts, `solution.sh`) and how is it validated/registered? Cite the schema and the registry.
2. How is the per-task environment built and run, and how are agent and tests executed inside it (entrypoint, timeouts, resource limits, network)?
3. How are test results parsed and reward computed (pytest exit codes, parser modules), and what does a "resolved" task mean?
4. How are agent adapters defined (Terminus, installed agents), and what trajectory/session data is captured per run?
5. How does the leaderboard handle repetitions/seeds and variance, if at all?
6. What is the minimal sandbox contract Strivon could adopt for eval tasks, and which existing `src/runtime/generation.ts` seam would own it?

### 3.10 `10` sierra-research/tau-bench
1. What is the environment contract (`Env`, tools, `get_data`, `step`, reward, DB state) and how are tools typed? Cite `tau_bench/envs/*`.
2. How does the agent–user-simulator loop work (LLM user, policy, termination), and how is user-simulator quality controlled?
3. How is reward computed (exact DB-state comparison? action match?) and what does pass^k mean exactly (`k` trials, all must pass)? Cite it.
4. How are tasks/data defined (JSONL domains retail/airline) and how are tools stubbed for the model?
5. What trajectory/logging is captured and how are failures attributed (agent vs user simulator vs environment bug)?
6. Which mechanism transfers best to a PR-review agent: DB/state assertions, pass^k, or the typed tool contract? Map to `eval/scorer.ts`, `eval/leaderboard.ts`, `src/runtime/*`.

---

## 4. Re-task templates for weak/failed/bounced slices

Workers get **at most 2 re-tasks** per slice. After that the slice is recorded as **GAP**
(explicitly not a pass). Every re-task message contains: the template below, the exact failed
criteria from §6, and the specific files/lines the watcher verified are missing.

### 4.1 Incomplete slice
```
RE-TASK (attempt N/2) — <repo>
Missing: <sections>. Current verdict: <score/20>.
Re-read §1 of docs/evals-research/WATCHER.md. Produce every required section:
identity+SHA, mechanics with citations, Strivon integration table, ranked POCs,
strengths/weaknesses, full matrix row.
Do not restate the README. Cite path:line @ <sha> for each mechanic claim.
```

### 4.2 No SHA / no pinned identity
```
RE-TASK (attempt N/2) — <repo>
No full commit SHA / no inspection method recorded.
Run: git -C <clone> rev-parse HEAD (or pin the release tag) and record the full SHA,
the date, and the exact files inspected. Re-cite every quoted file against that SHA.
```

### 4.3 No source evidence (claims unsourced)
```
RE-TASK (attempt N/2) — <repo>
Claims without file:line evidence: <list>.
Either (a) open the source and cite path:line @ <sha>, or (b) delete the claim.
README/marketing statements are not evidence. At least the central mechanism
must be source-confirmed.
```

### 4.4 Generic / could-be-any-repo
```
RE-TASK (attempt N/2) — <repo>
The slice describes a generic benchmark harness; nothing identifies <repo>.
Replace generic prose with source-specific mechanics: name the actual classes,
config files, functions and flows you inspected. Answer probes <list from §3>.
```

### 4.5 Pseudocode-only / reconstructed source
```
RE-TASK (attempt N/2) — <repo>
The slice presents pseudocode/reconstruction as source.
Mark reconstruction as inference, or better: inspect the real source and quote it.
If the repo is minified/generated, say so and cite the generated file + the source map
or the real artifact path @ <sha>.
```

### 4.6 No Strivon mapping
```
RE-TASK (attempt N/2) — <repo>
No integration table referencing Strivon files.
Verify paths first (ls eval/ src/runtime/), then map each transferable mechanism to
eval/scorer.ts, eval/fixtures.ts, eval/run-eval.ts, eval/leaderboard.ts or a named
src/runtime/* module. State change type (adopt/adapt/extend/new) and expected benefit
in PR-review terms (false positives, injected instructions, fix verification, stability…).
```

### 4.7 Missed key mechanism
```
RE-TASK (attempt N/2) — <repo>
You missed: <mechanism> (the repo's main contribution to this research is <X>).
Add a sourced subsection for it and update your matrix row, POCs and Strivon mapping.
```

### 4.8 Outdated / moved repo
```
RE-TASK (attempt N/2) — <repo>
Identity problem: <old URL vs new URL / renamed org / archived>.
Record old and new identity, the SHA of the tree you inspected, and whether the repo
is archived/maintained. Do not silently inspect a different tree than declared.
```

### 4.9 Escalation ladder
```
attempt 1 fails → re-task with the specific template (targeted, ≤1 page)
attempt 2 fails → narrower re-task: only the failed sections + the two best probes
attempt 3 (i.e. no more re-tasks) → record GAP: "<repo>: GAP after 2 re-tasks; missing <X>;
watcher verified <Y> by <method>". GAP is never counted as a pass in any summary.
```

The watcher independently records each GAP in the final audit so the orchestrator cannot
silently count it as accepted.

---

## 5. POC acceptance criteria for Strivon eval improvements

Any POC proposed by a slice must satisfy the **general criteria** and then its **type-specific**
criteria. A POC that cannot be verified offline in this repo is rejected or tagged "needs
sandbox".

### 5.1 General (all POCs)

- **Offline runnable**: `npm run eval` (or `npx vitest run eval/`) works with no API keys; live
  paths stay behind the existing `MODEL_API_KEY` / `--provider` gate.
- **Deterministic fixtures/tests**: fixed inputs, seeded randomness, no wall-clock/network
  dependence; tests must fail on regression (prove by mutating the code once).
- **Backwards compatible**: the current 20 curated cases in `eval/fixtures.ts` still run and
  score identically (or better, with the difference documented).
- **Measurable improvement**: the POC states the metric and its baseline, e.g. "pass^k with
  k=3 reduces case-level flakiness from X to Y on the 20 cases", "bootstrap 95% CI half-width
  ≤ Z", "judge agreement κ ≥ 0.6 against 20 hand labels", "injection fixtures: 100% of canary
  cases detected as findings, 0 false positives on clean_pr".
- **Docs + verification commands**: a section in `eval/README` or `docs/` with the exact commands
  and expected output.
- **No secrets / no private diffs**: fixtures are synthetic or public; no API keys, tokens, or
  user repo content; nothing that leaks private PR diffs.
- **Type-safe + tested in repo style**: TypeScript, vitest, follows `eval/*.test.ts` patterns.

### 5.2 Type-specific acceptance (the likely candidates from the 10 repos)

| POC type | Source repos | Required acceptance evidence |
|---|---|---|
| **pass^k + epochs + bootstrap CI** | tau-bench, HELM, inspect_ai, lm-eval | `eval/scorer.ts` exposes repeat-aware scoring; `eval/leaderboard.ts` writes mean, pass^k and 95% bootstrap CI; deterministic with a seeded RNG; unit tests with known distributions (e.g. synthetic 80/100 → CI contains 0.8); no change to single-run pass/fail semantics. |
| **Calibrated LLM judge** | deepeval, promptfoo, ragas, inspect_ai | judge prompt with anchored rubric + structured JSON output; agreement measured against ≥20 hand-labeled findings (Cohen's κ or F1 reported); falls back to `scoreCaseWithRubric` when no key; judge prompt versioned in repo; injection-resistant (judge input delimited, instructions excluded). |
| **Adversarial / prompt-injection fixtures** | promptfoo (redteam), deepeval (red-team), inspect_ai | ≥5 canary cases in `eval/fixtures.ts` (injected instruction in diff/comment/README, homoglyph/encoding variants); expected finding or expected-ignore assertions; clean_pr false-positive budget unchanged; tests assert detection deterministically where the filter should catch and document where it cannot. |
| **Task manifest + sandbox contract** | terminal-bench, SWE-bench, inspect_ai | `eval/tasks/<id>/manifest.json` (repo, base SHA, setup, test command, limits, network policy) validated by a TS schema; a sandbox interface in `src/runtime/` with a no-op/local implementation so offline eval still runs; contract tests for timeout/cleanup/resource limits; no Docker required for the offline path. |
| **Tool-trajectory & state assertions** | tau-bench, terminal-bench, inspect_ai | fixture cases with expected tool sequences (read_file ranges, search terms) and environment-state assertions; scorer reports trajectory mismatches separately from finding mismatches; backwards compatible. |
| **CI regression gate** | promptfoo, HELM, lm-eval | a GitHub Actions workflow running `npm run eval` on PRs with a baseline file (`eval/baseline.json`) and a threshold; fails on precision/recall/pass^k regression beyond noise; documented override procedure. |
| **Caching + reproducibility manifest** | lm-eval, HELM, inspect_ai | content-addressed cache for model responses keyed by model+prompt hash; run manifest (git SHA, model, case ids, seed, timestamp) written with results; `--no-cache` escape; cache hit test (same result with network disabled). |
| **Test-based verification of suggested fixes** | SWE-bench | for a fixture with `repoFiles` + a failing test, apply the agent's suggested patch in an isolated temp dir, run the test command, and grade fixed/not-fixed; deterministic, no network, no host mutation; skip gracefully when no test command is declared. |

---

## 6. Audit checklist and scoring scheme

### 6.1 Procedure per slice (Round 2)

1. **Identity first** (C1): check repo, URL, SHA format (`^[0-9a-f]{40}$`), method line. If C1 = 0 → stop and RE-TASK.
2. **Spot-check 3 citations** (C2/C3): open 3 randomly chosen `path:line` claims in the actual repo tree at that SHA. One fabricated citation → C3 = 0 and C2 ≤ 1.
3. **Read the Strivon table** (C4/C5): verify ≥3 referenced paths exist via `ls`/`rg` in `pra`. Invented path → C5 = 0.
4. **Check POCs** (C6): ranked? acceptance measurable? duplicates the matrix's ◎? → 0–2.
5. **Matrix row** (C8): all 14 dimensions, legend consistent, evidence pointers present. Count `?` cells: >2 → C8 ≤ 1.
6. **Strengths/weaknesses** (C7): are weaknesses real (non-solutions) and sourced?
7. **Insight** (C10): would a maintainer of that repo learn something from this slice?
8. Sum → verdict per §1.2. Write per-criterion scores + evidence of your own checks.

### 6.2 Scoring sheet (copy per repo)

```markdown
## Audit NN <owner/repo> @ <sha>
| Criterion | Score 0-2 | Watcher evidence |
|---|---|---|
| C1 provenance | | |
| C2 source-inspected | | |
| C3 citations | | |
| C4 transferability | | |
| C5 Strivon mapping | | |
| C6 POCs | | |
| C7 strengths/weaknesses | | |
| C8 matrix row | | |
| C9 reproducibility | | |
| C10 insight | | |
Total: /20  Verdict: ACCEPT | REVISE | RE-TASK | GAP
Required fixes: <numbered>
```

### 6.3 Cross-repo audit (after all 10)

- Legend identical across slices; no unexplained inconsistency.
- Any capability marked ○/absent in **all** repos while a known implementation exists (e.g.
  sandboxing: inspect_ai, terminal-bench, SWE-bench; statistics: HELM, lm-eval, tau-bench;
  adversarial: promptfoo, deepeval) → flag as a systemic gap, not a finding.
- Duplicate POCs across slices → merge and re-rank in the final report.
- At least 3 POCs must map to different Strivon files (no 5 POCs all touching `scorer.ts`).
- Count GAPs; a summary with any GAP must say so explicitly.

### 6.4 Overall run verdict

- **PASS**: ≥ 8/10 slices ACCEPT (or REVISE→ACCEPT after 1 re-task), 0 undocumented GAPs, and at least one POC per major eval area (statistics, judge, adversarial, sandbox).
- **CONDITIONAL**: ≥ 6 accepted with documented GAPs.
- **FAIL**: < 6 accepted or any GAP presented as a pass.

---

## 7. Watcher behavior

### 7.1 Round-2 review protocol (token-efficient)

1. Read each slice **top-down once**, but fully read only slices whose identity block or citations look suspicious. For apparently-good slices, sample: identity, 3 citations, Strivon table, matrix row, POC ranking.
2. Run the §6.1 procedure and record the §6.2 sheet.
3. Verify at most ~5 claims per slice against the actual repo tree; prefer the most load-bearing claims (the mechanism the slice's POC depends on).
4. Never accept a claim because it sounds plausible or because the repo is famous. Plausibility is not evidence.
5. Report per-slice verdicts and the cross-repo audit (§6.3) to the orchestrator; keep each verdict ≤ 10 lines + fixes.

### 7.2 When to request rework vs accept

- **Accept** only if the done predicate §1.1 holds and the score ≥ 16 with no critical zero. Minor wording can be fixed by the orchestrator; do not re-task for style.
- **Request rework (RE-TASK)** when a critical criterion is 0, a citation is fabricated, the SHA is missing/wrong, the Strivon mapping is absent or invented, or the slice could describe any repo.
- **REVISE** if one non-critical section is thin; give the exact fix list.
- **GAP** after the 2nd failed re-task; write the GAP line and move on. Never upgrade a GAP to a pass because "it's probably good".

### 7.3 Spotting gaps across repos

- Cross-check each matrix row against your own knowledge of the repo's domain: a uniform "absent" across a dimension that several of these repos are famous for is an audit failure, not a landscape finding.
- Look for slices that all cite the same generic mechanism (e.g. "uses YAML config") while none cite the repo-specific one.
- Look for POC duplication and for POCs that ignore the actual known gaps of `pra/eval` (statistics, calibrated judge, adversarial cases, sandboxing, CI gate, caching/manifest, fix verification, trajectory checks).
- Look for unmentioned eval-harness reality in `pra`: a slice that "discovers" something already present in `eval/` wastes a POC slot.

### 7.4 Independence rules

- The watcher never rewrites a worker's slice; it only scores and requests.
- The watcher's score is final for the round unless the orchestrator supplies new evidence; a re-task must be re-audited from scratch.
- If the watcher cannot verify a claim (repo unavailable, SHA not fetchable), it records `?` with the reason and the verdict caps at REVISE, never ACCEPT on faith.

### 7.5 Round-2 output format (to the orchestrator)

```markdown
ROUND-2 AUDIT (watcher)
| NN | repo | SHA present | score | verdict | critical zero |
| 01 | inspect_ai | yes | 17/20 | ACCEPT | none |
...
GAPS: <repo: GAP after 2 re-tasks; missing X>
CROSS-REPO: <inconsistencies, duplicated POCs, merged POC ranking>
OVERALL: PASS | CONDITIONAL | FAIL
NEXT: <what to feed back to workers>
```

---

*End of WATCHER.md. Round-1 deliverable complete; ready for Round-2 slice audit.*
