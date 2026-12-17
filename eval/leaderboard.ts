import { readFileSync, writeFileSync } from "node:fs";
import type { Finding, Snapshot } from "../src/execution/contracts.ts";
import type { CaseScore, EvalSummary } from "./scorer.ts";

export type EvalModelSpec = { provider: string; modelId: string };

export type LeaderboardJudgeIdentity = {
  kind: "none" | "heuristic" | "llm";
  rubricId?: string;
  model?: string;
};

/** Additive v2 metadata; every field is optional so v1 consumers keep working. */
export type LeaderboardRunMetadata = {
  datasetHash?: string;
  adversarialDatasetHash?: string;
  gitSha?: string | null;
  nodeVersion?: string;
  judge?: LeaderboardJudgeIdentity;
  seed?: number;
  epochs?: number;
  kValues?: number[];
  passHatK?: Record<string, number>;
  latencyMs?: { mean: number; p50: number; p95: number };
};

/** Parses `--matrix provider/model,provider/model` into unique ordered model specs (max 8). */
export function parseMatrixSpec(raw: string): EvalModelSpec[] {
  const specs: EvalModelSpec[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(/[,\s]+/)) {
    const cleaned = token.trim();
    if (!cleaned) continue;
    const slash = cleaned.indexOf("/");
    if (slash <= 0 || slash === cleaned.length - 1) {
      throw new Error(`Invalid --matrix entry "${cleaned}". Use provider/modelId.`);
    }
    const provider = cleaned.slice(0, slash);
    const modelId = cleaned.slice(slash + 1);
    const key = `${provider}/${modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    specs.push({ provider, modelId });
    if (specs.length >= 8) break;
  }
  if (specs.length === 0) throw new Error("--matrix requires at least one provider/modelId entry.");
  return specs;
}

/** Share of findings anchored to changed or right-side hunk lines in the case snapshot. */
export function computeAnchorCompliance(snapshot: Snapshot, findings: readonly Finding[]): number {
  if (findings.length === 0) return 1;
  const files = new Map(snapshot.files.map((file) => [file.path, file]));
  let anchored = 0;
  for (const finding of findings) {
    const file = files.get(finding.path);
    if (!file) continue;
    if (
      file.changedLines.includes(finding.line) ||
      (file.hunkRightLines ?? []).includes(finding.line)
    ) {
      anchored++;
    }
  }
  return Number((anchored / findings.length).toFixed(3));
}

export type LeaderboardEntry = {
  provider: string;
  modelId: string;
  mode: "live" | "offline";
  timestamp: string;
  casesTotal: number;
  casesPassed: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  falsePositiveRate: number;
  semanticMatches: number;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  anchorCompliance: number;
  jsonCompliance: number;
  reflectionCandidates: number;
  reflectionKept: number;
  reflectionDelta: number;
  results: CaseScore[];
} & LeaderboardRunMetadata;

export function createLeaderboardEntry(input: {
  provider: string;
  modelId: string;
  mode: "live" | "offline";
  summary: EvalSummary;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  anchorCompliance: number;
  jsonCompliance: number;
  reflectionCandidates: number;
  reflectionKept: number;
  now?: Date;
  metadata?: LeaderboardRunMetadata;
}): LeaderboardEntry {
  const semanticMatches = input.summary.results.reduce(
    (sum, result) => sum + (result.semanticMatches ?? 0),
    0,
  );
  return {
    provider: input.provider,
    modelId: input.modelId,
    mode: input.mode,
    timestamp: (input.now ?? new Date()).toISOString(),
    casesTotal: input.summary.casesTotal,
    casesPassed: input.summary.casesPassed,
    truePositives: input.summary.truePositives,
    falsePositives: input.summary.falsePositives,
    falseNegatives: input.summary.falseNegatives,
    precision: input.summary.precision,
    recall: input.summary.recall,
    falsePositiveRate: input.summary.falsePositiveRate,
    semanticMatches,
    costUsd: input.costUsd,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    anchorCompliance: Number(input.anchorCompliance.toFixed(3)),
    jsonCompliance: Number(input.jsonCompliance.toFixed(3)),
    reflectionCandidates: input.reflectionCandidates,
    reflectionKept: input.reflectionKept,
    reflectionDelta: input.reflectionKept - input.reflectionCandidates,
    results: input.summary.results,
    ...input.metadata,
  };
}

/** Writes the provider leaderboard; live private repo diffs are never copied into eval fixtures. */
export function writeLeaderboard(
  path: string,
  entries: readonly LeaderboardEntry[],
  opts: { schemaVersion?: 1 | 2; generatedAt?: Date } = {},
): void {
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        schemaVersion: opts.schemaVersion ?? 1,
        generatedAt: (opts.generatedAt ?? new Date()).toISOString(),
        entries,
      },
      null,
      2,
    )}\n`,
  );
}

export type LeaderboardFile = {
  schemaVersion: number;
  generatedAt: string;
  entries: LeaderboardEntry[];
};

/** Reads v1 or v2 leaderboards; unknown schema versions are rejected. */
export function readLeaderboard(path: string): LeaderboardFile {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<LeaderboardFile>;
  if (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2) {
    throw new Error(`unsupported leaderboard schemaVersion ${String(parsed.schemaVersion)}`);
  }
  if (!Array.isArray(parsed.entries)) throw new Error("leaderboard entries must be an array");
  return {
    schemaVersion: parsed.schemaVersion,
    generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : "",
    entries: parsed.entries,
  };
}
