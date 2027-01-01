import { createHash } from "node:crypto";
import type { Finding, ModelUsage } from "../execution/contracts.ts";
import type { ModelConfig } from "./config.ts";
import { roundCostUsd } from "./pricing.ts";

const SEVERITY_RANK: Record<Finding["severity"], number> = {
  low: 1,
  medium: 2,
  high: 3,
};

const MAX_TOOL_EVIDENCE = 32;
const MIN_TOKEN_LENGTH = 4;
const JACCARD_THRESHOLD = 0.4;
const LINE_DISTANCE_THRESHOLD = 3;

export type ConsensusPassResult = {
  body: string;
  findings: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
  toolEvidence: string[];
};

export type ConsensusMergedResult = ConsensusPassResult & {
  passCount: number;
  succeededCount: number;
};

/**
 * Deterministically permutes changed files for a consensus pass to counter
 * ordering bias across parallel model invocations.
 */
export function permuteFilesForPass<T extends { path: string }>(
  files: readonly T[],
  passIndex: number,
): T[] {
  if (passIndex <= 0) return [...files];
  if (passIndex === 1) return [...files].reverse();
  return files
    .map((file) => ({
      file,
      digest: createHash("sha256").update(`${passIndex}\0${file.path}`).digest("hex"),
    }))
    .sort((a, b) => {
      if (a.digest !== b.digest) return a.digest < b.digest ? -1 : 1;
      if (a.file.path === b.file.path) return 0;
      return a.file.path < b.file.path ? -1 : 1;
    })
    .map((entry) => entry.file);
}

function normalizePath(path: string): string {
  return path.trim().replace(/^\.\//, "");
}

function normalizeCategory(category: string | undefined): string {
  return category?.trim().toLowerCase() ?? "";
}

function lineRange(finding: Finding): [number, number] {
  const start = finding.startLine ?? finding.line;
  return start <= finding.line ? [start, finding.line] : [finding.line, start];
}

function linesCloseOrOverlapping(a: Finding, b: Finding): boolean {
  if (Math.abs(a.line - b.line) <= LINE_DISTANCE_THRESHOLD) return true;
  const [aStart, aEnd] = lineRange(a);
  const [bStart, bEnd] = lineRange(b);
  return aStart <= bEnd && bStart <= aEnd;
}

function bodyTokens(body: string): Set<string> {
  const tokens = new Set<string>();
  const matches = body.toLowerCase().match(/[a-z0-9_]+/g);
  if (!matches) return tokens;
  for (const token of matches) {
    if (token.length >= MIN_TOKEN_LENGTH) tokens.add(token);
  }
  return tokens;
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const smaller = a.size <= b.size ? a : b;
  const larger = a.size <= b.size ? b : a;
  for (const token of smaller) {
    if (larger.has(token)) intersection++;
  }
  return intersection / (a.size + b.size - intersection);
}

function hasSuggestionFence(finding: Finding): boolean {
  return finding.body.includes("```suggestion");
}

function isStrongerFinding(candidate: Finding, current: Finding): boolean {
  const severityDiff = SEVERITY_RANK[candidate.severity] - SEVERITY_RANK[current.severity];
  if (severityDiff !== 0) return severityDiff > 0;
  const suggestionDiff = Number(hasSuggestionFence(candidate)) - Number(hasSuggestionFence(current));
  if (suggestionDiff !== 0) return suggestionDiff > 0;
  const titleDiff = Number(Boolean(candidate.title?.trim())) - Number(Boolean(current.title?.trim()));
  if (titleDiff !== 0) return titleDiff > 0;
  return candidate.body.length > current.body.length;
}

type FindingCluster = {
  path: string;
  representative: Finding;
  tokens: Set<string>;
  category: string;
  passes: Set<number>;
};

/**
 * Clusters equivalent findings across consensus passes, selects the strongest
 * representative per cluster, and annotates each with distinct-pass `agreementCount`.
 */
export function clusterConsensusFindings(passFindings: readonly (readonly Finding[])[]): Finding[] {
  const clusters: FindingCluster[] = [];

  for (let passIndex = 0; passIndex < passFindings.length; passIndex++) {
    const findings = passFindings[passIndex]!;
    for (const finding of findings) {
      const path = normalizePath(finding.path);
      const category = normalizeCategory(finding.category);
      const tokens = bodyTokens(finding.body);

      const match = clusters.find((cluster) => {
        if (cluster.path !== path) return false;
        if (!linesCloseOrOverlapping(cluster.representative, finding)) return false;
        if (!cluster.category || !category || cluster.category === category) return true;
        return tokenJaccard(cluster.tokens, tokens) >= JACCARD_THRESHOLD;
      });

      if (!match) {
        clusters.push({
          path,
          representative: finding,
          tokens,
          category,
          passes: new Set([passIndex]),
        });
        continue;
      }

      match.passes.add(passIndex);
      if (isStrongerFinding(finding, match.representative)) {
        match.representative = finding;
        match.tokens = tokens;
        match.category = category;
      }
    }
  }

  return clusters
    .map((cluster) => ({
      ...cluster.representative,
      agreementCount: cluster.passes.size,
    }))
    .sort((a, b) => {
      const agreementDiff = (b.agreementCount ?? 0) - (a.agreementCount ?? 0);
      if (agreementDiff !== 0) return agreementDiff;
      const severityDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
      if (severityDiff !== 0) return severityDiff;
      const pathA = normalizePath(a.path);
      const pathB = normalizePath(b.path);
      if (pathA !== pathB) return pathA < pathB ? -1 : 1;
      return a.line - b.line;
    });
}

function classifyFamily(value: string): string | null {
  if (!value) return null;
  if (value.includes("anthropic") || value.includes("claude")) return "anthropic";
  if (
    value.includes("openai") ||
    value.includes("chatgpt") ||
    value.includes("codex") ||
    value.includes("gpt") ||
    /(^|[^a-z0-9])o[134]($|[^a-z0-9])/.test(value)
  ) {
    return "openai";
  }
  if (
    value.includes("google") ||
    value.includes("gemini") ||
    value.includes("gemma") ||
    value.includes("palm") ||
    value.includes("vertex")
  ) {
    return "google";
  }
  if (value.includes("deepseek")) return "deepseek";
  if (value.includes("grok") || /(^|[^a-z0-9])x-?ai($|[^a-z0-9])/.test(value)) return "xai";
  if (value.includes("llama") || /(^|[^a-z0-9])meta($|[^a-z0-9])/.test(value)) return "meta";
  if (value.includes("qwen") || value.includes("qwq") || value.includes("alibaba")) return "qwen";
  if (
    value.includes("mistral") ||
    value.includes("mixtral") ||
    value.includes("codestral") ||
    value.includes("devstral") ||
    value.includes("pixtral") ||
    value.includes("magistral")
  ) {
    return "mistral";
  }
  return null;
}

/**
 * Classifies a model config into a canonical vendor family for cross-family judge selection.
 */
export function inferModelFamily(config: Pick<ModelConfig, "provider" | "modelId">): string {
  const modelId = config.modelId.trim().toLowerCase();
  const provider = config.provider.trim().toLowerCase();
  return classifyFamily(modelId) ?? classifyFamily(provider) ?? (provider || "unknown");
}

/**
 * Picks the first candidate model belonging to a different vendor family than `primary`.
 */
export function selectCrossFamilyJudge(
  primary: ModelConfig,
  candidates: readonly ModelConfig[],
): ModelConfig | undefined {
  const primaryFamily = inferModelFamily(primary);
  return candidates.find((candidate) => inferModelFamily(candidate) !== primaryFamily);
}

function sumNullable(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

function mergeConsensusUsage(usages: readonly (ModelUsage | null)[]): ModelUsage | null {
  let merged: ModelUsage | null = null;
  for (const usage of usages) {
    if (!usage) continue;
    if (!merged) {
      merged = { ...usage };
      continue;
    }
    const costUsd: number | null =
      merged.costUsd === null ||
      merged.costUsd === undefined ||
      usage.costUsd === null ||
      usage.costUsd === undefined
        ? null
        : roundCostUsd(merged.costUsd + usage.costUsd);
    merged = {
      provider: merged.provider,
      model: merged.model,
      resolvedModel: merged.resolvedModel || usage.resolvedModel,
      inputTokens: sumNullable(merged.inputTokens, usage.inputTokens),
      outputTokens: sumNullable(merged.outputTokens, usage.outputTokens),
      cacheReadTokens: sumNullable(merged.cacheReadTokens, usage.cacheReadTokens),
      cacheWriteTokens: sumNullable(merged.cacheWriteTokens, usage.cacheWriteTokens),
      costUsd,
    };
  }
  return merged;
}

function mergeToolEvidence(lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item)) continue;
      seen.add(item);
      merged.push(item);
      if (merged.length >= MAX_TOOL_EVIDENCE) return merged;
    }
  }
  return merged;
}

function pickRepresentativeBody(results: readonly ConsensusPassResult[]): string {
  let best = "";
  for (const result of results) {
    if (result.body.trim().length > best.trim().length) {
      best = result.body;
    }
  }
  return best;
}

/**
 * Executes 1 to 3 consensus review passes in parallel and merges findings,
 * token usage, tool evidence, and representative summary.
 */
export async function runConsensusPasses<T extends ConsensusPassResult>(options: {
  passCount: number;
  runPass: (passIndex: number) => Promise<T>;
}): Promise<ConsensusMergedResult> {
  const raw = Number.isFinite(options.passCount) ? Math.trunc(options.passCount) : 1;
  const passCount = Math.min(3, Math.max(1, raw));

  if (passCount === 1) {
    const result = await options.runPass(0);
    return {
      body: result.body,
      findings: result.findings,
      partial: result.partial,
      usage: result.usage,
      toolEvidence: result.toolEvidence,
      passCount: 1,
      succeededCount: 1,
    };
  }

  const settled = await Promise.allSettled(
    Array.from({ length: passCount }, (_, index) => options.runPass(index)),
  );
  const succeeded: T[] = [];
  let hasRejection = false;
  let firstRejection: unknown;
  for (const entry of settled) {
    if (entry.status === "fulfilled") {
      succeeded.push(entry.value);
    } else if (!hasRejection) {
      hasRejection = true;
      firstRejection = entry.reason;
    }
  }

  if (succeeded.length === 0) throw firstRejection;

  return {
    body: pickRepresentativeBody(succeeded),
    findings: clusterConsensusFindings(succeeded.map((entry) => entry.findings)),
    partial: hasRejection || succeeded.some((entry) => entry.partial),
    usage: mergeConsensusUsage(succeeded.map((entry) => entry.usage)),
    toolEvidence: mergeToolEvidence(succeeded.map((entry) => entry.toolEvidence)),
    passCount,
    succeededCount: succeeded.length,
  };
}
