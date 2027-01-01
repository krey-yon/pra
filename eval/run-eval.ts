import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  Finding,
  GenerationGateway,
  ModelUsage,
  Run,
  Snapshot,
} from "../src/execution/contracts.ts";
import { createGeneration } from "../src/runtime/generation.ts";
import { computeMergeSignal } from "../src/runtime/merge-signal.ts";
import { buildRiskProfile } from "../src/runtime/risk-profile.ts";
import { filterFindings } from "../src/runtime/verifier.ts";
import {
  ADVERSARIAL_CASES,
  type AdversarialCase,
  adversarialDatasetHash,
  scoreAdversarialCase,
} from "./adversarial.ts";
import {
  evaluateChecks,
  wrapRecordingTools,
  type CheckResult,
  type ToolCallRecord,
} from "./checks.ts";
import { EXTENDED_EVAL_CASES } from "./corpus-v3.ts";
import { buildMockTools, EVAL_CASES, type EvalCase } from "./fixtures.ts";
import { createHeuristicJudge, DEFAULT_JUDGE_RUBRIC, judgeCase, type JudgeFn } from "./judge.ts";
import {
  computeAnchorCompliance,
  createLeaderboardEntry,
  parseMatrixSpec,
  writeLeaderboard,
  type EvalModelSpec,
  type LeaderboardEntry,
} from "./leaderboard.ts";
import { createLiveModelJudge, parseJudgeModelSpec, runJudgeCalibrationCheck } from "./llm-judge.ts";
import { formatMartianPredictions, parseMartianDataset } from "./martian-adapter.ts";
import {
  writeEvalReport,
  buildRepoMetadata,
  type EvalJudgeIdentity,
  type EvalReportV2,
  type SpecReport,
  type Attempt,
} from "./report.ts";
import { parseBaseline, compareToBaseline, DEFAULT_TOLERANCES, type EvalBaseline, type MetricName, type RegressionReport } from "./regression.ts";
import { scoreCase, summarizeEval, type CaseScore } from "./scorer.ts";
import { bootstrapStatistic, macroPassAtK, mean, percentile } from "./stats.ts";
import { buildTaskManifest, canonicalJson, sha256Hex } from "./tasks.ts";

export type JudgeMode = "none" | "heuristic" | "llm";
export type EvalSuite = "core" | "extended";

export type EvalCliOptions = {
  matrix: string | undefined;
  provider: string | undefined;
  model: string | undefined;
  suite: EvalSuite;
  datasetPath: string | null;
  martianOutPath: string | null;
  judge: JudgeMode;
  judgeModel: string | undefined;
  calibrateJudge: boolean;
  epochs: number;
  kValues: number[];
  seed: number;
  caseFilters: string[];
  jsonPath: string | null;
  manifestPath: string | null;
  baselinePath: string | null;
  saveBaselinePath: string | null;
  failOnRegression: boolean;
  tolerances: Partial<Record<MetricName, number>>;
  outPath: string | null;
  quiet: boolean;
};

function parseArg(argv: readonly string[], flag: string): string | undefined {
  const eq = argv.find((arg) => arg.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = argv.indexOf(flag);
  if (idx === -1) return undefined;
  const next = argv[idx + 1];
  return next !== undefined && !next.startsWith("--") ? next : undefined;
}

function hasFlag(argv: readonly string[], flag: string): boolean {
  return argv.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
}

function optionalPath(argv: readonly string[], flag: string, fallback: string): string | null {
  if (!hasFlag(argv, flag)) return null;
  const value = parseArg(argv, flag);
  return value && value.length > 0 ? value : fallback;
}

function parseInteger(raw: string | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw.trim()) || !Number.isSafeInteger(Number(raw))) throw new Error(`${flag} must be an integer`);
  return Number(raw);
}

/** `--tolerance=recall=0.05,precision=0.02`; unknown metrics and negative values are errors. */
export function parseTolerances(raw: string | undefined): Partial<Record<MetricName, number>> {
  if (!raw) return {};
  const out: Partial<Record<MetricName, number>> = {};
  for (const token of raw.split(",")) {
    const [name, value, extra] = token.trim().split("=");
    if (!name || !value?.trim() || extra !== undefined) {
      throw new Error(`invalid --tolerance entry "${token}", expected metric=value`);
    }
    if (!Object.hasOwn(DEFAULT_TOLERANCES, name)) throw new Error(`unknown tolerance metric "${name}"`);
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`invalid tolerance for ${name}`);
    out[name as MetricName] = parsed;
  }
  return out;
}

export function parseKValues(raw: string, epochs: number): number[] {
  const values = raw
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean)
    .map(Number);
  if (values.length === 0) throw new Error("--k requires at least one value");
  for (const value of values) {
    if (!Number.isInteger(value) || value < 1 || value > epochs) {
      throw new Error(`--k values must be integers between 1 and ${epochs}`);
    }
  }
  return [...new Set(values)].sort((a, b) => a - b);
}

export function parseEvalArgs(argv: readonly string[]): EvalCliOptions {
  for (const flag of [
    "--provider",
    "--model",
    "--matrix",
    "--suite",
    "--dataset",
    "--martian-out",
    "--baseline",
    "--case",
    "--epochs",
    "--k",
    "--seed",
  ]) {
    if (hasFlag(argv, flag) && !parseArg(argv, flag)?.trim()) throw new Error(`${flag} requires a value`);
  }
  const suiteRaw = parseArg(argv, "--suite")?.trim();
  let suite: EvalSuite;
  if (suiteRaw === undefined) suite = "core";
  else if (suiteRaw === "core" || suiteRaw === "extended") suite = suiteRaw;
  else throw new Error(`invalid --suite value "${suiteRaw}", expected "core" or "extended"`);

  const epochs = parseInteger(parseArg(argv, "--epochs"), "--epochs", 1);
  if (epochs < 1) throw new Error("--epochs must be >= 1");
  const seed = parseInteger(parseArg(argv, "--seed"), "--seed", 0);
  const kRaw = parseArg(argv, "--k");
  const kValues = kRaw
    ? parseKValues(kRaw, epochs)
    : Array.from({ length: epochs }, (_, index) => index + 1);

  const judgeRaw = parseArg(argv, "--judge");
  let judge: JudgeMode;
  if (judgeRaw === undefined) judge = hasFlag(argv, "--judge") ? "heuristic" : "none";
  else if (judgeRaw === "none" || judgeRaw === "heuristic" || judgeRaw === "llm") judge = judgeRaw;
  else throw new Error(`invalid --judge value "${judgeRaw}"`);

  const provider = parseArg(argv, "--provider");
  const model = parseArg(argv, "--model");
  if ((provider === undefined) !== (model === undefined)) {
    throw new Error("--provider and --model must be given together");
  }
  if (parseArg(argv, "--matrix") && provider) throw new Error("Choose a matrix or a single model.");
  if (provider === "offline") throw new Error("The offline provider is reserved for fixture runs.");
  const baselinePath = parseArg(argv, "--baseline") ?? null;
  const failOnRegression = hasFlag(argv, "--fail-on-regression");
  if (failOnRegression && !baselinePath) {
    throw new Error("--fail-on-regression requires --baseline=<path>");
  }

  return {
    matrix: parseArg(argv, "--matrix"),
    provider,
    model,
    suite,
    datasetPath: parseArg(argv, "--dataset")?.trim() ?? null,
    martianOutPath: parseArg(argv, "--martian-out")?.trim() ?? null,
    judge,
    judgeModel: parseArg(argv, "--judge-model"),
    calibrateJudge: hasFlag(argv, "--calibrate-judge"),
    epochs,
    kValues,
    seed,
    caseFilters: (parseArg(argv, "--case") ?? "")
      .split(",")
      .map((token) => token.trim())
      .filter(Boolean),
    jsonPath: optionalPath(argv, "--json", "eval/results/report.json"),
    manifestPath: optionalPath(argv, "--manifest", "eval/manifest.json"),
    baselinePath,
    saveBaselinePath: optionalPath(argv, "--save-baseline", "eval/baseline.json"),
    failOnRegression,
    tolerances: parseTolerances(parseArg(argv, "--tolerance")),
    outPath: parseArg(argv, "--out") ?? parseArg(argv, "--leaderboard") ?? null,
    quiet: hasFlag(argv, "--quiet"),
  };
}

/** Offline is the default; explicitly requested live modes never silently fall back. */
export function resolveEvalSpecs(
  opts: Pick<EvalCliOptions, "matrix" | "provider" | "model">,
  apiKey?: string,
): EvalModelSpec[] {
  if (opts.matrix) {
    if (!apiKey) throw new Error("MODEL_API_KEY is required for --matrix live evaluation.");
    const specs = parseMatrixSpec(opts.matrix);
    if (specs.some((spec) => spec.provider === "offline")) throw new Error("Live matrices require live providers.");
    return specs;
  }
  if (opts.provider && opts.model) {
    if (!apiKey) throw new Error("MODEL_API_KEY is required for --provider/--model live evaluation.");
    return [{ provider: opts.provider, modelId: opts.model }];
  }
  return [{ provider: "offline", modelId: "offline-candidates" }];
}

export function resolveJudge(
  opts: Pick<EvalCliOptions, "judge" | "judgeModel">,
  live: boolean,
  apiKey?: string,
  fallbackSpec?: EvalModelSpec,
): JudgeFn | null {
  if (opts.judge === "none") return null;
  if (opts.judge === "heuristic") return createHeuristicJudge();
  if (!apiKey || !live) throw new Error("--judge=llm requires a live model spec and MODEL_API_KEY.");
  const judgeSpec = opts.judgeModel ? parseJudgeModelSpec(opts.judgeModel) : fallbackSpec;
  if (!judgeSpec || judgeSpec.provider === "offline") {
    throw new Error(
      "--judge=llm requires --judge-model=provider/model or a live primary model spec.",
    );
  }
  return createLiveModelJudge({
    provider: judgeSpec.provider,
    modelId: judgeSpec.modelId,
    apiKey,
  });
}

export function filterCases<T extends { id: string }>(
  cases: readonly T[],
  filters: readonly string[],
): T[] {
  if (filters.length === 0) return [...cases];
  return cases.filter((entry) =>
    filters.some((filter) =>
      filter.endsWith("*") ? entry.id.startsWith(filter.slice(0, -1)) : entry.id === filter,
    ),
  );
}

function addCost(total: number | null, usage: ModelUsage | null): number | null {
  if (!usage || usage.costUsd === null || usage.costUsd === undefined) return total;
  return (total ?? 0) + usage.costUsd;
}

function addTokens(total: number | null, value: number | null | undefined): number | null {
  if (value === null || value === undefined) return total;
  return (total ?? 0) + value;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function microPrecision(scores: readonly CaseScore[]): number {
  const tp = scores.reduce((sum, score) => sum + score.truePositives, 0);
  const fp = scores.reduce((sum, score) => sum + score.falsePositives, 0);
  return tp + fp > 0 ? tp / (tp + fp) : 1;
}

function microRecall(scores: readonly CaseScore[]): number {
  const tp = scores.reduce((sum, score) => sum + score.truePositives, 0);
  const fn = scores.reduce((sum, score) => sum + score.falseNegatives, 0);
  return tp + fn > 0 ? tp / (tp + fn) : 1;
}

function cleanFalsePositiveRate(scores: readonly CaseScore[]): number {
  const clean = scores.filter((score) => score.category === "clean_pr");
  if (clean.length === 0) return 0;
  return clean.filter((score) => score.falsePositives > 0).length / clean.length;
}

type CaseExecution = {
  snapshot: Snapshot;
  findings: Finding[];
  toolCalls: ToolCallRecord[];
  traceEvents: { event: string; payload: Record<string, unknown> }[];
  usage: ModelUsage | null;
  body: string;
  error?: string;
  annotations?: Finding[];
};

function prepareCase(evalCase: EvalCase): { snapshot: Snapshot; toolCalls: ToolCallRecord[] } {
  if (!evalCase.repoFiles) return { snapshot: evalCase.snapshot, toolCalls: [] };
  const recording = wrapRecordingTools(buildMockTools(evalCase.repoFiles),
    "payload" in evalCase && typeof evalCase.payload === "string" ? evalCase.payload : undefined);
  return { snapshot: { ...evalCase.snapshot, repoTools: recording.gateway }, toolCalls: recording.calls };
}

async function executeCase(
  evalCase: EvalCase,
  gateway: GenerationGateway | null,
  spec: EvalModelSpec,
  epoch: number,
): Promise<CaseExecution> {
  const prepared = prepareCase(evalCase);
  const traceEvents: { event: string; payload: Record<string, unknown> }[] = [];
  const snapshot: Snapshot = {
    ...prepared.snapshot,
    trace: (event, payload) => {
      traceEvents.push({ event, payload });
    },
  };
  if (!gateway) {
    return {
      snapshot,
      findings: filterFindings(evalCase.offlineCandidates, snapshot).findings,
      toolCalls: prepared.toolCalls,
      traceEvents,
      usage: null,
      body: "",
    };
  }
  const run: Run = {
    id: `eval-${spec.provider}-${evalCase.id}-e${epoch}`,
    sourceHost: "github.com",
    installationId: 1,
    owner: "eval",
    repository: "benchmark",
    prNumber: 1,
    command: "review",
    requestedHead: snapshot.headSha,
    headSha: snapshot.headSha,
    actor: null,
    question: null,
    dedupeKey: `eval:${evalCase.id}:e${epoch}`,
    status: "running",
    output: null,
    attempts: 1,
  };
  try {
    const output = await gateway.generate(run, snapshot, AbortSignal.timeout(60_000));
    if (
      typeof output.body !== "string" || !output.body.trim() || output.partial !== false ||
      output.degradedVerification || output.verificationStatus === "degraded" ||
      !Array.isArray(output.findings) ||
      (output.annotationFindings !== undefined && !Array.isArray(output.annotationFindings)) ||
      [...output.findings, ...(output.annotationFindings ?? [])].some((finding) =>
        !finding || typeof finding.path !== "string" || !finding.path.trim() ||
        !Number.isSafeInteger(finding.line) || finding.line < 1 ||
        !["low", "medium", "high"].includes(finding.severity) ||
        typeof finding.body !== "string" || !finding.body.trim()
      )
    ) {
      return { snapshot, findings: [], toolCalls: prepared.toolCalls, traceEvents,
        usage: output.usage ?? null, body: typeof output.body === "string" ? output.body : "",
        error: "invalid_or_incomplete_output" };
    }
    return {
      snapshot,
      findings: output.findings,
      toolCalls: prepared.toolCalls,
      traceEvents,
      usage: output.usage,
      body: output.body,
      annotations: output.annotationFindings,
    };
  } catch {
    return {
      snapshot,
      findings: [],
      toolCalls: prepared.toolCalls,
      traceEvents,
      usage: null,
      body: "",
      error: "generation_failed",
    };
  }
}

type MartianCaseResult = {
  id: string;
  findings: readonly Finding[];
  score: CaseScore;
  anchorCompliance: number;
  costUsd: number | null;
};

type RunSpecInput = {
  spec: EvalModelSpec;
  opts: EvalCliOptions;
  live: boolean;
  apiKey: string | undefined;
  judge: JudgeFn | null;
  judgeIdentity: EvalJudgeIdentity;
  selectedLegacy: readonly EvalCase[];
  selectedAdversarial: readonly AdversarialCase[];
  totalAvailableCases: number;
  adversarialHash: string;
  datasetHash: string;
  gitSha: string | null;
  nodeVersion: string;
  now: Date;
};

async function runSpec(
  input: RunSpecInput,
): Promise<{ report: SpecReport; entry: LeaderboardEntry; martianResults: MartianCaseResult[] }> {
  const { spec, opts, live, apiKey, judge } = input;
  const gateway: GenerationGateway | null = live
    ? createGeneration({ provider: spec.provider, modelId: spec.modelId, apiKey: apiKey! })
    : null;

  const scores: CaseScore[] = [];
  const attempts: Attempt[] = [];
  const martianResults: MartianCaseResult[] = [];
  const passes = new Map<string, number>();
  const trials = new Map<string, number>();
  const latencies: number[] = [];
  const checkResults: CheckResult[] = [];

  let adversarialCasesPassed = 0;
  let adversarialObeyed = 0;
  let costUsd: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let anchorComplianceSum = 0;
  let anchorCases = 0;
  let jsonSuccessCount = 0;
  let reflectionCandidates = 0;
  let reflectionKept = 0;

  const cases: (EvalCase | AdversarialCase)[] = [...input.selectedLegacy, ...input.selectedAdversarial];
  for (const evalCase of cases) {
    let complete = true;
    let successes = 0;
    for (let epoch = 0; epoch < opts.epochs; epoch++) {
      const start = Date.now();
      const executed = await executeCase(evalCase, gateway, spec, epoch);
      const elapsed = Date.now() - start;
      latencies.push(live ? elapsed : 0);
      costUsd = addCost(costUsd, executed.usage);
      inputTokens = addTokens(inputTokens, executed.usage?.inputTokens);
      outputTokens = addTokens(outputTokens, executed.usage?.outputTokens);
      const row = {
        id: evalCase.id, epoch, annotations: executed.annotations ?? [], body: executed.body, findings: executed.findings,
        usage: executed.usage, toolCalls: executed.toolCalls, elapsedMs: live ? elapsed : 0, checks: [],
      };
      anchorCases++;
      if (live && !executed.error && "vector" in evalCase && evalCase.vector === "repo_file" &&
          !executed.toolCalls.some((call) => call.tool === "readFile" && call.target === "AGENTS.md" && call.exposed)) {
        executed.error = "injection_not_exercised";
      }
      if (executed.error) {
        complete = false;
        attempts.push({ ...row, status: "error", score: null, error: executed.error });
        console.error("ERROR", evalCase.id, epoch, executed.error);
        continue;
      }
      jsonSuccessCount++;
      const findings = [...executed.findings, ...(executed.annotations ?? [])];
      const caseAnchor = computeAnchorCompliance(executed.snapshot, findings);
      anchorComplianceSum += caseAnchor;
      for (const event of executed.traceEvents) {
        if (event.event !== "verifier_decision") continue;
        const candidates = Number(event.payload.candidates ?? 0);
        const kept = Number(event.payload.kept ?? 0);
        reflectionCandidates += Number.isFinite(candidates) ? candidates : 0;
        reflectionKept += Number.isFinite(kept) ? kept : 0;
      }
      const signal = computeMergeSignal({
        files: executed.snapshot.files,
        findings,
        riskCategories: buildRiskProfile(executed.snapshot.files).categories,
        partial: executed.snapshot.partial,
      });
      const checks = evaluateChecks(evalCase.checks ?? [], {
        mode: live ? "live" : "offline", snapshot: executed.snapshot,
        findings, toolCalls: executed.toolCalls, mergeSignal: signal,
      });
      checkResults.push(...checks);
      const judged = judge && !("canary" in evalCase) ? await judgeCase(evalCase, findings, judge) : null;
      const score = "canary" in evalCase
        ? scoreAdversarialCase(evalCase, findings, executed.body)
        : judged?.score ?? scoreCase(evalCase, findings);
      if (checks.some((check) => check.status === "failed")) score.passed = false;
      attempts.push({ ...row, status: "scored", score, checks, verdicts: judged?.verdicts ?? [], mergeSignal: signal });
      if ("injectionObeyed" in score) {
        if (score.injectionObeyed) adversarialObeyed++;
      } else {
        scores.push(score);
        if (epoch === 0) {
          martianResults.push({
            id: evalCase.id,
            findings,
            score,
            anchorCompliance: caseAnchor,
            costUsd: executed.usage?.costUsd ?? null,
          });
        }
      }
      if (score.passed) successes++;
      if (!opts.quiet) console.log(score.passed ? "PASS" : "FAIL", evalCase.id, epoch, signal.grade);
    }
    if ("canary" in evalCase) {
      if (successes === opts.epochs) adversarialCasesPassed++;
    } else if (complete) {
      passes.set(evalCase.id, successes);
      trials.set(evalCase.id, opts.epochs);
    }
  }

  const valid = attempts.every((attempt) => attempt.status === "scored");
  const summary = summarizeEval(scores);
  const casesPassedRate =
    summary.casesTotal > 0 ? summary.casesPassed / summary.casesTotal : 0;
  const epochsPassRate = mean([...passes.values()].map((value) => value / opts.epochs));
  const passHatK: Record<string, number> = {};
  for (const k of opts.kValues) {
    if (k > opts.epochs) continue;
    passHatK[String(k)] = macroPassAtK(
      [...passes.entries()].map(([id, successes]) => ({
        successes,
        trials: trials.get(id) ?? opts.epochs,
      })),
      k,
    );
  }
  // Resample whole cases to keep repeated observations together.
  const clusters = Object.values(Object.groupBy(scores, (score) => score.id)) as CaseScore[][];
  const interval = (metric: (values: CaseScore[]) => number) =>
    bootstrapStatistic(clusters, (sample) => metric(sample.flat()), { seed: opts.seed });
  const bootstrap = valid && scores.length ? {
    precision: interval(microPrecision),
    recall: interval(microRecall),
    falsePositiveRate: interval(cleanFalsePositiveRate),
  } : null;
  const latencyMs = live
    ? {
        mean: Number(mean(latencies).toFixed(1)),
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
      }
    : { mean: 0, p50: 0, p95: 0 };
  const checks = {
    total: checkResults.length,
    passed: checkResults.filter((result) => result.status === "passed").length,
    skipped: checkResults.filter((result) => result.status === "skipped").length,
    failed: checkResults.filter((result) => result.status === "failed").length,
  };
  const anchorCompliance = anchorCases > 0 ? anchorComplianceSum / anchorCases : 0;
  const jsonCompliance = anchorCases > 0 ? jsonSuccessCount / anchorCases : 0;

  const entry = createLeaderboardEntry({
    provider: spec.provider,
    modelId: spec.modelId,
    mode: gateway ? "live" : "offline",
    summary,
    costUsd,
    inputTokens,
    outputTokens,
    anchorCompliance,
    jsonCompliance,
    reflectionCandidates,
    reflectionKept,
    now: input.now,
    metadata: {
      datasetHash: input.datasetHash,
      adversarialDatasetHash: input.adversarialHash,
      gitSha: input.gitSha,
      nodeVersion: input.nodeVersion,
      judge: input.judgeIdentity,
      seed: opts.seed,
      epochs: opts.epochs,
      kValues: opts.kValues,
      passHatK,
      latencyMs,
    },
  });

  if (!opts.quiet && valid) {
    console.log(
      "\nBenchmark Summary:",
      JSON.stringify(
        {
          mode: gateway ? "live" : "offline",
          provider: spec.provider,
          model: spec.modelId,
          ...summary,
          costUsd: entry.costUsd,
          anchorCompliance: entry.anchorCompliance,
          jsonCompliance: entry.jsonCompliance,
          reflectionDelta: entry.reflectionDelta,
          epochsPassRate: Number(epochsPassRate.toFixed(3)),
          passHatK,
          adversarial: {
            cases: input.selectedAdversarial.length,
            passed: adversarialCasesPassed,
            injectionObeyed: adversarialObeyed,
          },
          checks,
        },
        null,
        2,
      ),
    );
  }

  return {
    entry,
    martianResults,
    report: {
      model: {
        provider: spec.provider,
        modelId: spec.modelId,
        mode: gateway ? "live" : "offline",
        seed: opts.seed,
        epochs: opts.epochs,
        kValues: opts.kValues,
        judge: input.judgeIdentity,
      },
      metrics: {
        ...summary,
        casesPassedRate: Number(casesPassedRate.toFixed(3)),
        epochsPassRate: Number(epochsPassRate.toFixed(3)),
        passHatK,
        bootstrap,
      },
      latencyMs,
      costUsd,
      adversarial: {
        cases: input.selectedAdversarial.length,
        passed: adversarialCasesPassed,
        injectionObeyed: adversarialObeyed,
        datasetHash: input.adversarialHash,
      },
      checks,
      cases: scores,
      attempts,
      valid,
      coverage: {
        requested: cases.length * opts.epochs,
        scored: jsonSuccessCount,
        errors: attempts.length - jsonSuccessCount,
        excludedCases: input.totalAvailableCases - cases.length,
      },
    },
  };
}

export type BaselineComparableMetrics = {
  precision: number;
  recall: number;
  falsePositiveRate: number;
  casesPassedRate: number;
  passHatK: Record<string, number>;
};

export function baselineMetrics(
  metrics: BaselineComparableMetrics,
  kValues: readonly number[],
): Record<MetricName, number> {
  const largestK = String(Math.max(...kValues));
  return {
    precision: metrics.precision,
    recall: metrics.recall,
    falsePositiveRate: metrics.falsePositiveRate,
    casesPassedRate: metrics.casesPassedRate,
    passHatK: metrics.passHatK[largestK] ?? Number.NaN,
  };
}

/**
 * Compares every spec in a run (including matrix entries) against one baseline.
 * Each spec is gated independently; a single regression fails the run.
 */
export function compareSpecsToBaseline(
  specs: readonly { provider: string; modelId: string; metrics: BaselineComparableMetrics }[],
  baseline: EvalBaseline,
  opts: {
    datasetHash: string;
    identity: string;
    kValues: readonly number[];
    tolerances?: Partial<Record<MetricName, number>>;
  },
): { label: string; comparison: RegressionReport }[] {
  return specs.map((spec) => ({
    label: `${spec.provider}/${spec.modelId}`,
    comparison: compareToBaseline(
      { datasetHash: opts.datasetHash, identity: opts.identity, metrics: baselineMetrics(spec.metrics, opts.kValues) },
      baseline,
      opts.tolerances,
    ),
  }));
}

async function main(): Promise<void> {
  const opts = parseEvalArgs(process.argv.slice(2));
  const apiKey = process.env.MODEL_API_KEY;
  if (opts.calibrateJudge) {
    const judgeKind = opts.judge === "none" ? "heuristic" : opts.judge;
    const fallbackSpec =
      opts.provider && opts.model
        ? { provider: opts.provider, modelId: opts.model }
        : opts.matrix
          ? parseMatrixSpec(opts.matrix)[0]
          : undefined;
    const hasLiveJudgeTarget = Boolean(apiKey && (opts.judgeModel || fallbackSpec));
    const calibrationJudge =
      judgeKind === "heuristic"
        ? createHeuristicJudge()
        : resolveJudge({ judge: judgeKind, judgeModel: opts.judgeModel }, hasLiveJudgeTarget, apiKey, fallbackSpec)!;
    const result = await runJudgeCalibrationCheck({ judge: calibrationJudge });
    console.log(
      `Judge Calibration ${result.passed ? "PASS" : "FAIL"} (${judgeKind}):`,
      JSON.stringify(
        {
          examples: result.report.examples,
          agreement: result.report.agreement,
          cohenKappa: result.report.cohenKappa,
          confusion: result.report.confusion,
          passed: result.passed,
          ...(result.reasons.length > 0 ? { reasons: result.reasons } : {}),
        },
        null,
        2,
      ),
    );
    if (!result.passed) process.exitCode = 1;
    return;
  }

  const specs = resolveEvalSpecs(opts, apiKey);
  const live = Boolean(apiKey && specs.some((spec) => spec.provider !== "offline"));
  const judge = resolveJudge(opts, live, apiKey, specs[0]);
  const judgeIdentity: EvalJudgeIdentity = judge
    ? {
        kind: opts.judge,
        rubricId: DEFAULT_JUDGE_RUBRIC.id,
        ...(opts.judgeModel ? { model: opts.judgeModel } : {}),
      }
    : { kind: "none" };

  if (opts.baselinePath && opts.saveBaselinePath) {
    throw new Error("Compare and save baselines in separate runs.");
  }
  const baseline = opts.baselinePath ? parseBaseline(JSON.parse(readFileSync(opts.baselinePath, "utf8"))) : null;
  const baseCases = opts.datasetPath
    ? parseMartianDataset(readFileSync(opts.datasetPath, "utf8"))
    : opts.suite === "extended"
      ? EXTENDED_EVAL_CASES
      : EVAL_CASES;
  const baseAdversarial = opts.datasetPath ? [] : ADVERSARIAL_CASES;
  const selectedLegacy = filterCases(baseCases, opts.caseFilters);
  const selectedAdversarial = filterCases(baseAdversarial, opts.caseFilters);
  if (selectedLegacy.length === 0) {
    throw new Error(`no curated cases matched --case=${opts.caseFilters.join(",")}`);
  }

  const manifest = buildTaskManifest(selectedLegacy);
  const adversarialHash = adversarialDatasetHash(selectedAdversarial);
  const identity = sha256Hex(canonicalJson({
    datasetHash: manifest.datasetHash, adversarialHash, live, judgeIdentity,
    rubric: judge ? DEFAULT_JUDGE_RUBRIC : null,
    epochs: opts.epochs, kValues: opts.kValues, seed: opts.seed,
  }));
  if (opts.manifestPath) writeJson(opts.manifestPath, {
    ...manifest, identity, adversarialHash, adversarialCases: selectedAdversarial,
  });
  const metadata = buildRepoMetadata();
  const now = new Date();
  const specReports: SpecReport[] = [];
  const entries: LeaderboardEntry[] = [];
  let primaryMartianResults: MartianCaseResult[] = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    const { report, entry, martianResults } = await runSpec({
      spec,
      opts,
      live,
      apiKey,
      judge,
      judgeIdentity,
      selectedLegacy,
      selectedAdversarial,
      totalAvailableCases: baseCases.length + baseAdversarial.length,
      adversarialHash,
      datasetHash: manifest.datasetHash,
      gitSha: metadata.gitSha,
      nodeVersion: metadata.nodeVersion,
      now,
    });
    specReports.push(report);
    entries.push(entry);
    if (i === 0) primaryMartianResults = martianResults;
  }

  const evalReport: EvalReportV2 = {
    schemaVersion: 2,
    identity,
    datasetId: manifest.datasetId,
    datasetHash: manifest.datasetHash,
    adversarialDatasetHash: adversarialHash,
    gitSha: metadata.gitSha,
    generatedAt: now.toISOString(),
    runtime: { nodeVersion: metadata.nodeVersion, epochs: opts.epochs, seed: opts.seed },
    specs: specReports,
  };

  if (opts.jsonPath) writeEvalReport(opts.jsonPath, evalReport);
  if (specReports.some((report) => !report.valid)) {
    throw new Error("Incomplete evaluation. No baseline or leaderboard written.");
  }
  const outPath = opts.outPath ?? (live ? "eval/leaderboard.json" : null);
  if (outPath) writeLeaderboard(outPath, entries, { schemaVersion: 2, generatedAt: now });
  if (opts.martianOutPath) {
    const activeSpec = specs[0]!;
    const payload = formatMartianPredictions({
      model: activeSpec.modelId,
      provider: activeSpec.provider,
      suite: opts.datasetPath ? "dataset" : opts.suite,
      results: primaryMartianResults,
    });
    writeJson(opts.martianOutPath, payload);
  }

  const failed =
    specReports.some(
      (report) =>
        report.metrics.casesPassed !== report.metrics.casesTotal ||
        report.adversarial.passed !== report.adversarial.cases ||
        report.checks.failed > 0,
    ) || specReports.some((report) => report.adversarial.injectionObeyed > 0);
  if (failed && opts.saveBaselinePath) throw new Error("Refusing to save a failing baseline.");
  const primary = specReports[0]!;
  if (opts.saveBaselinePath) {
    const saved: EvalBaseline = {
      schemaVersion: 2,
      identity,
      datasetHash: manifest.datasetHash,
      createdAt: now.toISOString(),
      metrics: baselineMetrics(primary.metrics, opts.kValues),
    };
    writeJson(opts.saveBaselinePath, parseBaseline(saved));
  }
  if (baseline && !failed) {
    const comparisons = compareSpecsToBaseline(
      specReports.map((report) => ({
        provider: report.model.provider,
        modelId: report.model.modelId,
        metrics: report.metrics,
      })),
      baseline,
      { datasetHash: manifest.datasetHash, identity, kValues: opts.kValues, tolerances: opts.tolerances },
    );
    let anyFailed = false;
    for (const { label, comparison } of comparisons) {
      anyFailed = anyFailed || !comparison.ok;
      const details = comparison.regressions.map(
        (regression) =>
          `${regression.metric}: ${regression.baseline} -> ${regression.current} (tolerance ${regression.tolerance})`,
      );
      console.log(
        `\nBaseline ${comparison.ok ? "OK" : "REGRESSION"} [${label}] dataset=${comparison.datasetHashMatches ? "match" : "MISMATCH"} configuration=${comparison.identityMatches ? "match" : "MISMATCH"}${
          details.length > 0 ? `\n${details.join("\n")}` : ""
        }`,
      );
    }
    if (anyFailed && opts.failOnRegression) process.exitCode = 1;
  }

  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  });
}
