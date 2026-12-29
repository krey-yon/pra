import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CaseScore, EvalSummary } from "./scorer.ts";
import type { Interval } from "./stats.ts";
import { readGitSha } from "./tasks.ts";

/**
 * Machine-readable run report (v2). It is a superset of the leaderboard row:
 * dataset identity, git/node provenance, and per-spec model, judge, seed and
 * epoch identity make a result reproducible. `generatedAt` is the only
 * intentionally non-deterministic field.
 */

export type EvalJudgeIdentity = {
  kind: "none" | "heuristic" | "llm";
  rubricId?: string;
  model?: string;
};

export type EvalModelIdentity = {
  provider: string;
  modelId: string;
  mode: "live" | "offline";
  seed: number;
  epochs: number;
  kValues: number[];
  judge: EvalJudgeIdentity;
};

export type Attempt = {
  id: string;
  epoch: number;
  body: string;
  annotations: import("../src/execution/contracts.ts").Finding[];
  findings: import("../src/execution/contracts.ts").Finding[];
  toolCalls: import("./checks.ts").ToolCallRecord[];
  checks: import("./checks.ts").CheckResult[];
  usage: import("../src/execution/contracts.ts").ModelUsage | null;
  elapsedMs: number;
} & (
  | { status: "error"; error: string; score: null }
  | { status: "scored"; verdicts: import("./judge.ts").JudgeVerdict[];
      mergeSignal: import("../src/runtime/merge-signal.ts").MergeSignal; score: CaseScore | import("./adversarial.ts").AdversarialScore }
);

export type SpecReport = {
  attempts: Attempt[];
  valid: boolean;
  coverage: { requested: number; scored: number; errors: number; excludedCases: number };
  model: EvalModelIdentity;
  metrics: EvalSummary & {
    casesPassedRate: number;
    epochsPassRate: number;
    passHatK: Record<string, number>;
    bootstrap: null | { precision: Interval; recall: Interval; falsePositiveRate: Interval };
  };
  latencyMs: { mean: number; p50: number; p95: number };
  costUsd: number | null;
  adversarial: { cases: number; passed: number; injectionObeyed: number; datasetHash: string };
  checks: { total: number; passed: number; skipped: number; failed: number };
  cases: CaseScore[];
};

export type EvalReportV2 = {
  schemaVersion: 2;
  identity: string;
  datasetId: string;
  datasetHash: string;
  adversarialDatasetHash: string;
  gitSha: string | null;
  generatedAt: string;
  runtime: { nodeVersion: string; epochs: number; seed: number };
  specs: SpecReport[];
};

export function buildRepoMetadata(opts: { cwd?: string; nodeVersion?: string } = {}): {
  gitSha: string | null;
  nodeVersion: string;
} {
  return {
    gitSha: readGitSha(opts.cwd),
    nodeVersion: opts.nodeVersion ?? process.version,
  };
}

export function writeEvalReport(path: string, report: EvalReportV2): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
}
