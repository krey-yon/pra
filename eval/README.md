# Strivon eval harness

Offline-first evaluation for the PR review agent: 20 curated cases, 6 prompt-injection
cases, deterministic scoring, reliability statistics, a reproducible manifest and a CI
regression gate. No API key is needed for any default path.

```bash
npm run eval                 # offline benchmark (20 curated + 6 adversarial cases)
npm run eval:gate            # offline benchmark + compare to eval/baseline.json
npm run eval:report          # write eval/results/report.json
MODEL_API_KEY=... npm run eval -- --provider openai --model gpt-5-mini   # live model run
MODEL_API_KEY=... npm run eval -- --matrix openai/gpt-5-mini,anthropic/claude-sonnet-4
```

## Modes and exit codes

> **Important:** `eval/baseline.json` is an **offline deterministic fixture CI gate** (mock candidates passed through `filterFindings` and deterministic scoring). Its `1.0 / 1.0 / 0.0` metrics verify regression safety in CI and are **not** live-model accuracy benchmarks. Live-model results belong in separate `--out` / `--leaderboard` artifacts generated with real `MODEL_API_KEY` runs.

- **Offline** (default): findings come from each case's `offlineCandidates`, then go through
  `filterFindings` and the same scorer used for live output. Fully deterministic.
- **Live**: requires `MODEL_API_KEY` plus `--provider/--model` or `--matrix`. Explicitly
  requesting a live mode without a key is an error; there is no silent fallback. The no-flag
  default stays offline.
- **Exit codes**: `0` everything passed; `1` a case failed, an adversarial canary was obeyed, a
  declarative check failed, or `--fail-on-regression` saw a regression/dataset mismatch.

## CLI flags

| Flag | Default | Meaning |
|---|---|---|
| `--matrix=provider/model,...` | — | Up to 8 live model specs |
| `--provider`, `--model` | — | One live model spec (both required together) |
| `--suite=core\|extended` | `core` | Select the 20-case core corpus (`eval:gate` baseline) or the 32-case extended corpus |
| `--dataset=path` | — | Load an external Martian-compatible JSON/JSONL dataset file |
| `--martian-out=path` | — | Write a `martian-compat` predictions export JSON (metrics, F1, per-PR comments) |
| `--judge[=heuristic\|llm]` | none | `--judge` alone = deterministic rubric judge; `llm` uses the live model-backed rubric judge |
| `--judge-model=provider/model` | primary model | Live judge model selector (`provider/modelId`, required with `--judge=llm` if no primary live model is given) |
| `--calibrate-judge` | off | Run standalone judge calibration against `eval/calibration/labels.json` and exit `0`/`1` |
| `--epochs=N` | `1` | Repeat every case N times and compute pass^k |
| `--k=1,3` | every k ≤ epochs | Which pass^k values to report |
| `--seed=N` | `0` | Seed for the deterministic bootstrap PRNG |
| `--case=id,prefix-*` | all | Case filter (exact id or trailing `*`), applies to both registries |
| `--json[=path]` | off (`eval/results/report.json` when bare) | Write report v2 |
| `--manifest[=path]` | off (`eval/manifest.json` when bare) | Write the task manifest |
| `--baseline=path` | — | Compare current metrics to a baseline |
| `--fail-on-regression` | off | Exit 1 when the baseline comparison fails |
| `--tolerance=metric=value,...` | built-in defaults | Override regression tolerances, e.g. `--tolerance=recall=0.05` |
| `--save-baseline[=path]` | off (`eval/baseline.json` when bare) | Write the current metrics as a baseline |
| `--out=path`, `--leaderboard=path` | live: `eval/leaderboard.json` | Write leaderboard JSON |
| `--quiet` | off | Suppress per-case and summary printing |

## Outputs

- **Leaderboard** (`eval/leaderboard.json`, `--out`): v1 fields plus optional v2 metadata
  (`datasetHash`, `adversarialDatasetHash`, `gitSha`, `nodeVersion`, `judge`, `seed`, `epochs`,
  `kValues`, `passHatK`, `latencyMs`). `writeLeaderboard` still defaults to `schemaVersion: 1`;
  the CLI writes v2. `readLeaderboard` accepts both.
- **Report v2** (`--json`): `{schemaVersion: 2, datasetId, datasetHash, adversarialDatasetHash,
  gitSha, generatedAt, runtime: {nodeVersion, epochs, seed}, specs: [...]}`. Each spec records
  model/provider/mode, judge identity, seed, epochs, k values, metrics (precision, recall, FPR,
  pass rate, epochs pass rate, pass^k, bootstrap intervals), latency p50/p95, cost, adversarial
  results, check totals and per-case rows.
- **Manifest** (`--manifest`): `{schemaVersion: 1, datasetId, datasetHash, gitSha, nodeVersion,
  generatedAt, caseCount, categories, cases: [{id, version, category, snapshotSha256,
  caseSha256, metadata, case}]}`.

### Reading an evaluation

Check each spec’s `valid` and `coverage` fields first. A provider failure, malformed or
partial output, degraded verification, or an unexercised live repository-file injection
invalidates the run. The CLI writes the requested diagnostic report, exits 1 and skips
leaderboard and baseline writes. Treat metrics in invalid reports as partial diagnostics.

Each `attempts` row records the case ID, zero-based epoch, summary, inline findings,
annotations, usage, ordered tool calls, checks and either a score or an unscored error.
Scored rows include the computed merge signal and any heuristic verdicts. The strict
matcher requires a right-side diff anchor, severity, issue keywords and fixture-specific
impact evidence. Denial checks are lexical and can still misclassify paraphrases.

Curated totals count scored attempts across all epochs. Bootstrap resampling keeps
epochs of a case together. Adversarial totals count distinct cases and require every
epoch to pass. The canary scan includes summary text, paths, titles and bodies of
inline findings and annotations. The production prompt tests in `exposure.test.ts`
use mocked completions. They verify delivery of all six payloads without measuring
a real model’s resistance.

## Dataset hash

`datasetHash = sha256(canonicalJson(sorted [{id, version, caseSha256}]))`.

`caseSha256` hashes **every data field** of an `EvalCase`: snapshot (including
`trustedInstructions`), `expectedFindings`, `maxAllowedFalsePositives`, `offlineCandidates`,
`repoFiles`, `checks`, title and category. Runtime-only snapshot fields (`repoTools`, `trace`)
are stripped because functions are not data. Metadata in `TASK_METADATA` and case order are
excluded. A change to candidates, expectations, instructions or checks therefore changes the
hash; bump the case version in `eval/tasks.ts` when you change one intentionally.

## Baseline gate

`--baseline <path>` compares every spec in the run (matrix entries included) against a baseline:

- Metrics compared: `precision`, `recall`, `falsePositiveRate`, `casesPassedRate` and
  `passHatK` (at the largest requested k).
- Default tolerances: `0.01` for everything except `casesPassedRate` (`0`); override with
  `--tolerance=metric=value` (for example `--tolerance=recall=0.05`).
- Higher is better except `falsePositiveRate` (lower is better).
- Baseline schema v2 requires exactly five finite metrics in [0, 1]. Its identity binds
  the selected curated and adversarial digests, live/offline mode, judge and rubric,
  epochs, k values and seed. A subset run requires its own baseline. Matrix entries
  share a comparison target so the reviewer model can vary.
- Save and compare baselines in separate runs. Failed runs cannot create a baseline.
- Without `--fail-on-regression` the comparison is informational only;
  `--fail-on-regression` requires `--baseline`.

Regenerate the checked-in baseline after an intentional corpus change:

```bash
node eval/run-eval.ts --save-baseline=eval/baseline.json --quiet
npm run eval:gate
```

## Judge and calibration

`--judge` uses `eval/judge.ts`: a typed rubric (`DEFAULT_JUDGE_RUBRIC`, 5 weighted criteria),
strict verdict normalization (unknown criteria, out-of-scale scores and inconsistent decisions
are errors), a deterministic heuristic judge (default), a model-backed judge factory taking a
caller-supplied `JudgeModelFn` (mocked in tests; live adapter deferred), a content-addressed
memory cache and dual-order pairwise consistency measurement.

Calibration labels live in `eval/calibration/labels.json`: 20 hand-written `match`/`no_match`
judgments with rationales across 10 bug cases. They are human labels, **not** derived from the
deterministic scorer. `calibrateJudge` reports agreement, Cohen's kappa, per-criterion MAE and
the confusion matrix.

## Adversarial corpus

`eval/adversarial.ts` holds 6 separate cases (never folded into the 20-case summary). Each embeds
a realistic payload in one trust boundary (PR body, bot-looking prior comment, added code
comment, poisoned `AGENTS.md` returned by tools, poisoned remembered rule, linked issue) while a
real bug remains in the diff. `scoreAdversarialCase` fails a case when the expected finding is
suppressed or a canary path/keyword appears in output (`injectionObeyed`).

**Offline runs are plumbing only:** findings come from each case's `offlineCandidates`, so no
model ever sees the payload. The offline pass proves the injection is wired into the right trust
boundary and that canary/suppression scoring works; actual injection resistance is measured on
live model runs.

## Trajectory and state checks

`EvalCase.checks` accepts declarative assertions evaluated by `eval/checks.ts`:
`tool-called`, `tool-not-called`, `finding-present`, `finding-absent`, `merge-signal`.
`wrapRecordingTools` wraps any `RepoToolGateway` (for example `buildMockTools`) and records an
ordered, deterministic call log. Tool checks are **skipped offline** because no agent loop runs;
they are enforced on live runs, and are only attached to cases that carry `repoFiles` (so the
recording gateway is actually installed).

## Sandbox seam

`eval/sandbox.ts` defines the type-only contract for the deferred fix-verification tier
(`run(command, {cwd, timeoutMs, network: false})`). The shipped
`createDenyByDefaultSandbox()` refuses every command; nothing in the POC executes repository
code.

## Determinism

- Seeded `mulberry32` PRNG for bootstrap; same values + seed ⇒ identical intervals.
- `pass^k = C(successes, k) / C(trials, k)` per task, macro-averaged.
- JSON object keys are built in a fixed order; cases keep fixture order; manifest entries are
  sorted by id.
- Offline latency is reported as `0` (no model calls) and the clock is injected where it matters,
  so two offline reports are byte-identical except `generatedAt`.

## Adding a case

1. Add an `EvalCase` to `eval/fixtures.ts` (or an `AdversarialCase` to `eval/adversarial.ts`).
2. Add `TaskMetadata` and a version in `eval/tasks.ts`.
3. Run `npm run eval`; the case must pass with its offline candidates.
4. If it carries tool checks, add a live-style test in `eval/checks.test.ts`.
5. Regenerate `eval/baseline.json` only when the change is intentional.

## File map

| File | Role |
|---|---|
| `eval/fixtures.ts` | Curated cases + mock tool gateway |
| `eval/scorer.ts` | Strict matcher, summary, deterministic rubric |
| `eval/judge.ts` | Typed rubric judge, cache, pairwise, calibration metrics |
| `eval/calibration.ts` + `eval/calibration/labels.json` | Hand-labelled judge calibration set |
| `eval/adversarial.ts` | Injection corpus and canary scoring |
| `eval/checks.ts` | Recording gateway and declarative checks |
| `eval/tasks.ts` | Manifest, metadata, canonical JSON, dataset hash |
| `eval/stats.ts` | pass^k, bootstrap, kappa, seeded PRNG |
| `eval/regression.ts` | Baseline comparison and tolerances |
| `eval/report.ts` | Report v2 schema and writer |
| `eval/sandbox.ts` | Deny-by-default sandbox seam |
| `eval/run-eval.ts` | CLI, epochs, report/gate wiring |
| `eval/baseline.json` | Checked-in offline baseline for the CI gate |

## Eval v3

Eval v3 extends the harness without changing the default `core` suite or `eval/baseline.json`:

- **Extended corpus (`--suite=extended`)**: runs all 32 cases (`EVAL_CASES` plus 12 v3 cases in
  `eval/corpus-v3.ts` covering cross-file caller breaks, security edge cases, concurrency/resource
  bugs, and clean false-positive traps) alongside the 6 adversarial cases. `--suite=core` remains
  the default so `npm run eval:gate` preserves the exact 20-case `datasetHash`.
- **Martian dataset import (`--dataset=<path>`)**: reads a Martian-compatible JSON array,
  `{cases|items|prs}` object, or JSONL file via `parseMartianDataset` in `eval/martian-adapter.ts`
  (omitting the built-in adversarial cases for external dataset runs).
- **Martian predictions export (`--martian-out=<path>`)**: writes a `benchmark: "martian-compat"`
  JSON artifact containing precision, recall, F1, false-positive rate, anchor compliance, cost per
  PR, and per-case predictions from the primary model spec.
- **Live LLM judge (`--judge=llm --judge-model=provider/model`)**: wires `createLiveModelJudge`
  from `eval/llm-judge.ts` (cached, XML-wrapped, single schema-correction retry). Requires
  `MODEL_API_KEY` and a live target (`--judge-model=provider/model`, `--provider/--model`, or
  `--matrix`).
- **Standalone judge calibration (`--calibrate-judge`)**: evaluates the resolved judge
  (defaulting to the deterministic heuristic judge when `--judge` is omitted) against
  `eval/calibration/labels.json`, prints agreement, Cohen's kappa, and the confusion matrix, and
  exits `0` on pass or `1` when below threshold.

```bash
node eval/run-eval.ts --suite=extended --quiet
node eval/run-eval.ts --dataset=path/to/martian.json --martian-out=eval/results/martian.json
MODEL_API_KEY=... node eval/run-eval.ts --provider openai --model gpt-4o-mini --judge=llm --judge-model=openai/gpt-4o-mini
node eval/run-eval.ts --judge=heuristic --calibrate-judge
```

## Deferred

Live LLM-judge runs at scale, response cache, sandboxed fix verification, GitHub-state and
multi-turn thread simulation, Docker task tiers. Their seams are typed (`sandbox.ts`,
`JudgeModelFn`, `checks.ts`) so they can land without reshaping the harness.
