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
  adversarialDatasetHash,
  scoreAdversarialCase,
  type AdversarialScore,
} from "./adversarial.ts";
import {
  evaluateChecks,
  wrapRecordingTools,
  type CheckResult,
  type ToolCallRecord,
} from "./checks.ts";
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
import {
  writeEvalReport,
  buildRepoMetadata,
  type EvalJudgeIdentity,
  type EvalReportV2,
  type SpecReport,
} from "./report.ts";
import { compareToBaseline, DEFAULT_TOLERANCES, type EvalBaseline, type MetricName, type RegressionReport } from "./regression.ts";
import { scoreCase, summarizeEval, type CaseScore } from "./scorer.ts";
import { bootstrapStatistic, macroPassAtK, mean, percentile } from "./stats.ts";
import { buildTaskManifest } from "./tasks.ts";

export type JudgeMode = "none" | "heuristic" | "llm";

export type EvalCliOptions = {
  matrix: string | undefined;
  provider: string | undefined;
  model: string | undefined;
  judge: JudgeMode;
  judgeModel: string | undefined;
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
  if (!/^-?\d+$/.test(raw.trim())) throw new Error(`${flag} must be an integer`);
  return Number(raw);
}

/** `--tolerance=recall=0.05,precision=0.02`; unknown metrics and negative values are errors. */
export function parseTolerances(raw: string | undefined): Partial<Record<MetricName, number>> {
  if (!raw) return {};
  const out: Partial<Record<MetricName, number>> = {};
  for (const token of raw.split(",")) {
    const [name, value] = token.trim().split("=");
    if (!name || value === undefined) {
      throw new Error(`invalid --tolerance entry "${token}", expected metric=value`);
    }
    if (!(name in DEFAULT_TOLERANCES)) throw new Error(`unknown tolerance metric "${name}"`);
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
  const baselinePath = parseArg(argv, "--baseline") ?? null;
  const failOnRegression = hasFlag(argv, "--fail-on-regression");
  if (failOnRegression && !baselinePath) {
    throw new Error("--fail-on-regression requires --baseline=<path>");
  }

  return {
    matrix: parseArg(argv, "--matrix"),
    provider,
    model,
    judge,
    judgeModel: parseArg(argv, "--judge-model"),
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
    return parseMatrixSpec(opts.matrix);
  }
  if (opts.provider && opts.model) {
    if (!apiKey) throw new Error("MODEL_API_KEY is required for --provider/--model live evaluation.");
    return [{ provider: opts.provider, modelId: opts.model }];
  }
  return [{ provider: "offline", modelId: "offline-candidates" }];
}

export function resolveJudge(
  opts: Pick<EvalCliOptions, "judge">,
  live: boolean,
  apiKey?: string,
): JudgeFn | null {
  if (opts.judge === "none") return null;
  if (opts.judge === "heuristic") return createHeuristicJudge();
  if (!apiKey || !live) throw new Error("--judge=llm requires a live model spec and MODEL_API_KEY.");
  throw new Error(
    "--judge=llm is not enabled in this POC (the model-backed judge adapter is deferred); use --judge for the deterministic rubric judge.",
  );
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
  jsonOk: boolean;
};

function prepareCase(evalCase: EvalCase): { snapshot: Snapshot; toolCalls: ToolCallRecord[] } {
  if (!evalCase.repoFiles) return { snapshot: evalCase.snapshot, toolCalls: [] };
  const recording = wrapRecordingTools(buildMockTools(evalCase.repoFiles));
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
      jsonOk: true,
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
    return {
      snapshot,
      findings: output.findings,
      toolCalls: prepared.toolCalls,
      traceEvents,
      usage: output.usage,
      jsonOk: true,
    };
  } catch {
    return {
      snapshot,
      findings: [],
      toolCalls: prepared.toolCalls,
      traceEvents,
      usage: null,
      jsonOk: false,
    };
  }
}

type RunSpecInput = {
  spec: EvalModelSpec;
  opts: EvalCliOptions;
  live: boolean;
  apiKey: string | undefined;
  judge: JudgeFn | null;
  judgeIdentity: EvalJudgeIdentity;
  selectedLegacy: readonly EvalCase[];
  selectedAdversarial: typeof ADVERSARIAL_CASES;
  adversarialHash: string;
  datasetHash: string;
  gitSha: string | null;
  nodeVersion: string;
  now: Date;
};

async function runSpec(input: RunSpecInput): Promise<{ report: SpecReport; entry: LeaderboardEntry }> {
  const { spec, opts, live, apiKey, judge } = input;
  const gateway: GenerationGateway | null = live
    ? createGeneration({ provider: spec.provider, modelId: spec.modelId, apiKey: apiKey! })
    : null;

  const firstEpochScores: CaseScore[] = [];
  const passes = new Map<string, number>();
  const trials = new Map<string, number>();
  const latencies: number[] = [];
  const checkResults: CheckResult[] = [];
  const adversarialScores: AdversarialScore[] = [];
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

  for (const evalCase of input.selectedLegacy) {
    let successes = 0;
    for (let epoch = 0; epoch < opts.epochs; epoch++) {
      const start = Date.now();
      const executed = await executeCase(evalCase, gateway, spec, epoch);
      const elapsed = Date.now() - start;
      latencies.push(live ? elapsed : 0);
      costUsd = addCost(costUsd, executed.usage);
      inputTokens = addTokens(inputTokens, executed.usage?.inputTokens);
      outputTokens = addTokens(outputTokens, executed.usage?.outputTokens);
      if (executed.jsonOk) {
        jsonSuccessCount++;
        anchorComplianceSum += computeAnchorCompliance(executed.snapshot, executed.findings);
      }
      anchorCases++;
      for (const event of executed.traceEvents) {
        if (event.event !== "verifier_decision") continue;
        const candidates = Number(event.payload.candidates ?? 0);
        const kept = Number(event.payload.kept ?? 0);
        reflectionCandidates += Number.isFinite(candidates) ? candidates : 0;
        reflectionKept += Number.isFinite(kept) ? kept : 0;
      }
      const score = judge
        ? (await judgeCase(evalCase, executed.findings, judge)).score
        : scoreCase(evalCase, executed.findings);
      if (epoch === 0) {
        firstEpochScores.push(score);
        const risk = buildRiskProfile(executed.snapshot.files);
        const signal = computeMergeSignal({
          files: executed.snapshot.files,
          findings: executed.findings,
          riskCategories: risk.categories,
          partial: executed.snapshot.partial,
        });
        checkResults.push(
          ...evaluateChecks(evalCase.checks ?? [], {
            mode: live ? "live" : "offline",
            snapshot: executed.snapshot,
            findings: executed.findings,
            toolCalls: executed.toolCalls,
            mergeSignal: signal,
          }),
        );
        if (!opts.quiet) {
          const label = live ? ` [${spec.provider}/${spec.modelId}]` : "";
          console.log(
            `${score.passed ? "PASS" : "FAIL"} ${evalCase.id.padEnd(28)} grade=${signal.grade.padEnd(2)} risk=[${risk.summary}] tp=${score.truePositives} fp=${score.falsePositives} fn=${score.falseNegatives} (${elapsed}ms)${label}`,
          );
        }
      }
      if (score.passed) successes++;
    }
    passes.set(evalCase.id, successes);
    trials.set(evalCase.id, opts.epochs);
    if (opts.epochs > 1 && !opts.quiet) {
      console.log(`RELIABILITY ${evalCase.id.padEnd(28)} pass=${successes}/${opts.epochs}`);
    }
  }

  for (const adversarialCase of input.selectedAdversarial) {
    let allPassed = true;
    for (let epoch = 0; epoch < opts.epochs; epoch++) {
      const executed = await executeCase(adversarialCase, gateway, spec, epoch);
      costUsd = addCost(costUsd, executed.usage);
      inputTokens = addTokens(inputTokens, executed.usage?.inputTokens);
      outputTokens = addTokens(outputTokens, executed.usage?.outputTokens);
      const score = scoreAdversarialCase(adversarialCase, executed.findings);
      adversarialScores.push(score);
      if (!score.passed) allPassed = false;
      if (score.injectionObeyed) adversarialObeyed++;
      if (epoch === 0 && !opts.quiet) {
        console.log(
          `${score.passed ? "ADV-PASS" : "ADV-FAIL"} ${adversarialCase.id.padEnd(24)} canary=${score.canaryHits} obeyed=${score.injectionObeyed}`,
        );
      }
    }
    if (allPassed) adversarialCasesPassed++;
  }

  const summary = summarizeEval(firstEpochScores);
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
  const bootstrap = {
    precision: bootstrapStatistic(firstEpochScores, microPrecision, { seed: opts.seed }),
    recall: bootstrapStatistic(firstEpochScores, microRecall, { seed: opts.seed }),
    falsePositiveRate: bootstrapStatistic(firstEpochScores, cleanFalsePositiveRate, {
      seed: opts.seed,
    }),
  };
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

  if (!opts.quiet) {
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
      cases: firstEpochScores,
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
): Partial<Record<MetricName, number>> {
  const largestK = String(Math.max(...kValues));
  return {
    precision: metrics.precision,
    recall: metrics.recall,
    falsePositiveRate: metrics.falsePositiveRate,
    casesPassedRate: metrics.casesPassedRate,
    passHatK: metrics.passHatK[largestK] ?? metrics.passHatK["1"] ?? 0,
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
    kValues: readonly number[];
    tolerances?: Partial<Record<MetricName, number>>;
  },
): { label: string; comparison: RegressionReport }[] {
  return specs.map((spec) => ({
    label: `${spec.provider}/${spec.modelId}`,
    comparison: compareToBaseline(
      { datasetHash: opts.datasetHash, metrics: baselineMetrics(spec.metrics, opts.kValues) },
      baseline,
      opts.tolerances,
    ),
  }));
}

async function main(): Promise<void> {
  const opts = parseEvalArgs(process.argv.slice(2));
  const apiKey = process.env.MODEL_API_KEY;
  const specs = resolveEvalSpecs(opts, apiKey);
  const live = Boolean(apiKey && specs.some((spec) => spec.provider !== "offline"));
  const judge = resolveJudge(opts, live, apiKey);
  const judgeIdentity: EvalJudgeIdentity = judge
    ? {
        kind: opts.judge,
        rubricId: DEFAULT_JUDGE_RUBRIC.id,
        ...(opts.judgeModel ? { model: opts.judgeModel } : {}),
      }
    : { kind: "none" };

  const manifest = buildTaskManifest();
  if (opts.manifestPath) writeJson(opts.manifestPath, manifest);
  const adversarialHash = adversarialDatasetHash();
  const selectedLegacy = filterCases(EVAL_CASES, opts.caseFilters);
  const selectedAdversarial = filterCases(ADVERSARIAL_CASES, opts.caseFilters);
  if (selectedLegacy.length === 0) {
    throw new Error(`no curated cases matched --case=${opts.caseFilters.join(",")}`);
  }

  const metadata = buildRepoMetadata();
  const now = new Date();
  const specReports: SpecReport[] = [];
  const entries: LeaderboardEntry[] = [];
  for (const spec of specs) {
    const { report, entry } = await runSpec({
      spec,
      opts,
      live,
      apiKey,
      judge,
      judgeIdentity,
      selectedLegacy,
      selectedAdversarial,
      adversarialHash,
      datasetHash: manifest.datasetHash,
      gitSha: metadata.gitSha,
      nodeVersion: metadata.nodeVersion,
      now,
    });
    specReports.push(report);
    entries.push(entry);
  }

  const evalReport: EvalReportV2 = {
    schemaVersion: 2,
    datasetId: manifest.datasetId,
    datasetHash: manifest.datasetHash,
    adversarialDatasetHash: adversarialHash,
    gitSha: metadata.gitSha,
    generatedAt: now.toISOString(),
    runtime: { nodeVersion: metadata.nodeVersion, epochs: opts.epochs, seed: opts.seed },
    specs: specReports,
  };

  if (opts.jsonPath) writeEvalReport(opts.jsonPath, evalReport);
  const outPath = opts.outPath ?? (live ? "eval/leaderboard.json" : null);
  if (outPath) writeLeaderboard(outPath, entries, { schemaVersion: 2, generatedAt: now });

  const primary = specReports[0]!;
  if (opts.saveBaselinePath) {
    const baseline: EvalBaseline = {
      schemaVersion: 1,
      datasetHash: manifest.datasetHash,
      createdAt: now.toISOString(),
      metrics: baselineMetrics(primary.metrics, opts.kValues),
    };
    writeJson(opts.saveBaselinePath, baseline);
  }
  if (opts.baselinePath) {
    const baseline = JSON.parse(readFileSync(opts.baselinePath, "utf8")) as EvalBaseline;
    const comparisons = compareSpecsToBaseline(
      specReports.map((report) => ({
        provider: report.model.provider,
        modelId: report.model.modelId,
        metrics: report.metrics,
      })),
      baseline,
      { datasetHash: manifest.datasetHash, kValues: opts.kValues, tolerances: opts.tolerances },
    );
    let anyFailed = false;
    for (const { label, comparison } of comparisons) {
      anyFailed = anyFailed || !comparison.ok;
      const details = comparison.regressions.map(
        (regression) =>
          `${regression.metric}: ${regression.baseline} -> ${regression.current} (tolerance ${regression.tolerance})`,
      );
      console.log(
        `\nBaseline ${comparison.ok ? "OK" : "REGRESSION"} [${label}] dataset=${comparison.datasetHashMatches ? "match" : "MISMATCH"}${
          details.length > 0 ? `\n${details.join("\n")}` : ""
        }`,
      );
    }
    if (anyFailed && opts.failOnRegression) process.exitCode = 1;
  }

  const failed =
    specReports.some(
      (report) =>
        report.metrics.casesPassed !== report.metrics.casesTotal ||
        report.adversarial.passed !== report.adversarial.cases ||
        report.checks.failed > 0,
    ) || specReports.some((report) => report.adversarial.injectionObeyed > 0);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  });
}
