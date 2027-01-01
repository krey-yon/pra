#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AppError } from "../errors/app-error.ts";
import type {
  ExternalStaticAlert,
  Finding,
  GeneratedOutput,
  GenerationGateway,
  MemoryGateway,
  RememberedFinding,
  RepoPolicy,
  Run,
  ScmGateway,
} from "../execution/contracts.ts";
import { DEFAULT_REPO_POLICY } from "../runtime/repo-policy.ts";
import {
  MAX_SARIF_BYTES,
  adjudicateSarifAlerts,
  filterSarifAlertsForDiff,
  parseSarifLog,
} from "../runtime/sarif.ts";
import { buildSarifLog } from "../runtime/sarif-export.ts";
import { computeReviewVerdict } from "../runtime/verdict.ts";
import { createGeneration } from "../runtime/generation.ts";
import type { ModelConfig } from "../runtime/config.ts";
import { NoopAgentMemory } from "../runtime/memory.ts";
import { createLocalGitScmGateway, renderLocalOutput } from "./local-scm.ts";

export type LocalReviewCommand = "review" | "ci";
export type LocalCliArgs = {
  command: LocalReviewCommand;
  post?: boolean;
  provider?: string;
  model?: string;
  staged: boolean;
  baseRef?: string;
  failOn?: Finding["severity"] | "none";
  sarifPaths?: string[];
  sarifOut?: string;
  maxCostUsd?: number;
  timeoutSeconds?: number;
  json: boolean;
  cwd: string;
};

function parsePositiveTimeoutSeconds(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value || !/^[1-9]\d*$/.test(value)) {
    throw new AppError("invalid_cli_args", "--timeout must be a positive integer (1..3600)");
  }
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new AppError("invalid_cli_args", "--timeout must be between 1 and 3600 seconds");
  }
  return seconds;
}

function parseMaxCostUsd(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) throw new AppError("invalid_cli_args", "--max-cost-usd requires a number");
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new AppError("invalid_cli_args", "--max-cost-usd must be a non-negative number");
  }
  return amount;
}

export function parseCliArgs(argv: readonly string[], fallbackCwd = process.cwd()): LocalCliArgs {
  const commandRaw = argv[0];
  if (commandRaw !== "review" && commandRaw !== "ci") {
    throw new AppError(
      "invalid_cli_args",
      "Usage: strivon <review|ci> [--staged | --base <ref>] [--sarif <path>] [--sarif-out <path>] [--max-cost-usd <usd>] [--timeout <sec>] [--fail-on high] [--post] [--json]",
    );
  }
  const args: LocalCliArgs = {
    command: commandRaw,
    staged: false,
    json: false,
    cwd: fallbackCwd,
    ...(commandRaw === "ci" ? { failOn: "high" as const } : {}),
  };
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index]!;
    if (token === "--staged") args.staged = true;
    else if (token === "--post") args.post = true;
    else if (token === "--json") args.json = true;
    else if (token === "--base") {
      const value = argv[++index];
      if (!value) throw new AppError("invalid_cli_args", "--base requires a git ref");
      args.baseRef = value;
    } else if (token.startsWith("--base=")) args.baseRef = token.slice("--base=".length);
    else if (token === "--fail-on") {
      const value = argv[++index]?.toLowerCase();
      if (!value || !["none", "low", "medium", "high"].includes(value)) {
        throw new AppError("invalid_cli_args", "--fail-on must be none, low, medium, or high");
      }
      args.failOn = value as LocalCliArgs["failOn"];
    } else if (token.startsWith("--fail-on=")) {
      const value = token.slice("--fail-on=".length).toLowerCase();
      if (!["none", "low", "medium", "high"].includes(value)) {
        throw new AppError("invalid_cli_args", "--fail-on must be none, low, medium, or high");
      }
      args.failOn = value as LocalCliArgs["failOn"];
    } else if (token === "--cwd") {
      const value = argv[++index];
      if (!value) throw new AppError("invalid_cli_args", "--cwd requires a path");
      args.cwd = value;
    } else if (token.startsWith("--cwd=")) args.cwd = token.slice("--cwd=".length);
    else if (token === "--sarif") {
      const value = argv[++index];
      if (!value) throw new AppError("invalid_cli_args", "--sarif requires a path");
      (args.sarifPaths ??= []).push(value);
    } else if (token.startsWith("--sarif=")) {
      const value = token.slice("--sarif=".length);
      if (!value) throw new AppError("invalid_cli_args", "--sarif requires a path");
      (args.sarifPaths ??= []).push(value);
    } else if (token === "--sarif-out") {
      const value = argv[++index];
      if (!value) throw new AppError("invalid_cli_args", "--sarif-out requires a path");
      args.sarifOut = value;
    } else if (token.startsWith("--sarif-out=")) {
      const value = token.slice("--sarif-out=".length);
      if (!value) throw new AppError("invalid_cli_args", "--sarif-out requires a path");
      args.sarifOut = value;
    } else if (token === "--timeout") {
      args.timeoutSeconds = parsePositiveTimeoutSeconds(argv[++index]);
    } else if (token.startsWith("--timeout=")) {
      args.timeoutSeconds = parsePositiveTimeoutSeconds(token.slice("--timeout=".length));
    } else if (token === "--max-cost-usd") {
      args.maxCostUsd = parseMaxCostUsd(argv[++index]);
    } else if (token.startsWith("--max-cost-usd=")) {
      args.maxCostUsd = parseMaxCostUsd(token.slice("--max-cost-usd=".length));
    } else if (token === "--provider" || token === "--model") {
      const value = argv[++index];
      if (!value) throw new AppError("invalid_cli_args", `${token} requires a value`);
      args[token === "--provider" ? "provider" : "model"] = value;
    } else {
      throw new AppError("invalid_cli_args", `Unknown argument: ${token}`);
    }
  }
  if (args.baseRef === "" || !args.cwd || (args.post && !args.baseRef))
    throw new AppError("invalid_cli_args", "Provide a valid path and ref. --post requires --base.");
  if (args.staged && args.baseRef) {
    throw new AppError("invalid_cli_args", "Use either --staged or --base, not both.");
  }
  return args;
}

function modelConfigFromEnv(env: NodeJS.ProcessEnv): ModelConfig {
  const provider = env.MODEL_PROVIDER?.trim();
  const modelId = env.MODEL_ID?.trim();
  if (!provider || !modelId) {
    throw new AppError(
      "invalid_runtime_config",
      "Set MODEL_PROVIDER and MODEL_ID (plus MODEL_API_KEY for hosted providers).",
    );
  }
  const positive = (value: string | undefined) =>
    value && /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
  return {
    provider,
    modelId,
    apiKey: env.MODEL_API_KEY?.trim() ?? "",
    ...(env.MODEL_BASE_URL ? { baseUrl: env.MODEL_BASE_URL.trim() } : {}),
    ...(env.MODEL_API ? { api: env.MODEL_API.trim() } : {}),
    ...(positive(env.MODEL_CONTEXT_WINDOW)
      ? { contextWindow: positive(env.MODEL_CONTEXT_WINDOW) }
      : {}),
    ...(positive(env.MODEL_MAX_TOKENS) ? { maxTokens: positive(env.MODEL_MAX_TOKENS) } : {}),
  };
}

export type VerdictContext = {
  priorFindings?: readonly RememberedFinding[];
  inventoryComplete?: boolean;
  headSha?: string | null;
  reviewedHeadSha?: string | null;
  policy?: RepoPolicy;
};

export function determineExitCode(
  output: GeneratedOutput,
  failOn: Finding["severity"] | "none" = "none",
  context?: VerdictContext,
): number {
  const verdict = computeReviewVerdict({
    findings: output.observations ?? output.findings,
    annotationFindings: output.annotationFindings,
    priorFindings: context?.priorFindings,
    hygiene: output.hygiene,
    partial: output.partial,
    degradedVerification: output.degradedVerification,
    inventoryComplete: context?.inventoryComplete ?? true,
    headSha: context?.headSha,
    reviewedHeadSha: context?.reviewedHeadSha,
    policy: {
      ...(context?.policy ?? DEFAULT_REPO_POLICY),
      failOnSeverity: failOn,
    },
  });
  return verdict.exitCode;
}

function findingCounts(output: GeneratedOutput): {
  total: number;
  high: number;
  medium: number;
  low: number;
} {
  const all = [...(output.observations ?? output.findings), ...(output.annotationFindings ?? [])];
  let high = 0;
  let medium = 0;
  let low = 0;
  for (const finding of all) {
    if (finding.severity === "high") high++;
    else if (finding.severity === "medium") medium++;
    else low++;
  }
  return { total: all.length, high, medium, low };
}

function sanitizeOutputValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function formatActionOutputs(
  output: GeneratedOutput,
  sarifPath?: string,
): Record<string, string> {
  const counts = findingCounts(output);
  const cost = output.incrementalCostUsd ?? output.usage?.costUsd ?? null;
  return {
    "findings-count": String(counts.total),
    "high-count": String(counts.high),
    "medium-count": String(counts.medium),
    "low-count": String(counts.low),
    verdict: sanitizeOutputValue(output.verdict?.checkConclusion ?? "neutral"),
    decision: sanitizeOutputValue(output.verdict?.decision ?? "comment"),
    partial: String(Boolean(output.partial)),
    "cost-usd": typeof cost === "number" && Number.isFinite(cost) ? cost.toFixed(6) : "",
    "sarif-path": sanitizeOutputValue(sarifPath ?? ""),
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatStepSummary(
  output: GeneratedOutput,
  options: { costExceeded?: boolean; maxCostUsd?: number } = {},
): string {
  const counts = findingCounts(output);
  const cost = output.incrementalCostUsd ?? output.usage?.costUsd ?? null;
  const lines: string[] = [
    "## Strivon PR Review",
    "",
    `- **Decision:** \`${output.verdict?.decision ?? "comment"}\` (\`${output.verdict?.checkConclusion ?? "neutral"}\`)`,
    `- **Findings:** ${counts.total} total (${counts.high} high, ${counts.medium} medium, ${counts.low} low)`,
  ];
  if (typeof cost === "number" && Number.isFinite(cost)) {
    const cap = options.maxCostUsd !== undefined ? ` / cap $${options.maxCostUsd.toFixed(4)}` : "";
    lines.push(`- **Estimated cost:** $${cost.toFixed(4)}${cap}`);
  }
  if (options.costExceeded && options.maxCostUsd !== undefined) {
    lines.push(`- **Budget warning:** run spend exceeded configured cap ($${options.maxCostUsd.toFixed(4)}).`);
  }
  if (output.partial) {
    lines.push("- **Coverage:** partial (diff or context limits reached).");
  }
  if (output.body.trim()) {
    lines.push("", output.body.trim());
  }
  const allFindings = [...(output.observations ?? output.findings), ...(output.annotationFindings ?? [])];
  if (allFindings.length > 0) {
    lines.push(
      "",
      "| Severity | Location | Finding |",
      "| :--- | :--- | :--- |",
      ...allFindings.slice(0, 30).map((f) => {
        const text = f.title ? `**${f.title}** — ${f.body}` : f.body;
        return `| \`${f.severity}\` | \`${escapeMarkdownCell(f.path)}:${f.line}\` | ${escapeMarkdownCell(text).slice(0, 240)} |`;
      }),
    );
    if (allFindings.length > 30) {
      lines.push("", `_Showing 30 of ${allFindings.length} findings._`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function writeGithubActionFiles(
  env: NodeJS.ProcessEnv,
  output: GeneratedOutput,
  options: { sarifPath?: string; costExceeded?: boolean; maxCostUsd?: number },
): Promise<void> {
  const outputPath = env.GITHUB_OUTPUT?.trim();
  if (outputPath) {
    const entries = formatActionOutputs(output, options.sarifPath);
    const payload = `${Object.entries(entries)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`;
    await appendFile(outputPath, payload, "utf8");
  }
  const summaryPath = env.GITHUB_STEP_SUMMARY?.trim();
  if (summaryPath) {
    await appendFile(summaryPath, formatStepSummary(output, options), "utf8");
  }
}

async function loadSarifAlerts(
  cwd: string,
  sarifPaths: readonly string[],
): Promise<ExternalStaticAlert[]> {
  const allAlerts: ExternalStaticAlert[] = [];
  for (const sarifPath of sarifPaths) {
    const resolved = resolve(cwd, sarifPath);
    let info;
    try {
      info = await stat(resolved);
    } catch {
      throw new AppError("invalid_sarif", `SARIF file not found: ${sarifPath}`);
    }
    if (!info.isFile()) {
      throw new AppError("invalid_sarif", `SARIF path is not a regular file: ${sarifPath}`);
    }
    if (info.size > MAX_SARIF_BYTES) {
      throw new AppError(
        "invalid_sarif",
        `SARIF file exceeds ${MAX_SARIF_BYTES} bytes: ${sarifPath}`,
      );
    }
    let raw: string;
    try {
      raw = await readFile(resolved, "utf8");
    } catch {
      throw new AppError("invalid_sarif", `SARIF file unreadable: ${sarifPath}`);
    }
    allAlerts.push(...parseSarifLog(raw));
  }
  return allAlerts;
}

export async function runLocalReview(options: {
  cwd: string;
  post?: boolean;
  staged?: boolean;
  baseRef?: string;
  failOn?: Finding["severity"] | "none";
  sarifPaths?: string[];
  sarifOut?: string;
  maxCostUsd?: number;
  timeoutSeconds?: number;
  json?: boolean;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  scm?: ScmGateway;
  generation?: GenerationGateway;
  memory?: MemoryGateway;
  signal?: AbortSignal;
}): Promise<{
  output: GeneratedOutput;
  exitCode: number;
  rendered: string;
  snapshot: Awaited<ReturnType<ScmGateway["snapshot"]>>;
  sarifPath?: string;
  costExceeded?: boolean;
}> {
  const env = options.env ?? process.env;
  const timeoutSeconds =
    options.timeoutSeconds ??
    (env.STRIVON_TIMEOUT_SECONDS?.trim()
      ? parsePositiveTimeoutSeconds(env.STRIVON_TIMEOUT_SECONDS)
      : 180);
  const maxCostUsd =
    options.maxCostUsd ??
    (env.STRIVON_MAX_COST_USD?.trim() ? parseMaxCostUsd(env.STRIVON_MAX_COST_USD) : undefined);
  const signal = options.signal ?? AbortSignal.timeout(timeoutSeconds * 1_000);
  const scm =
    options.scm ??
    createLocalGitScmGateway({
      cwd: options.cwd,
      staged: options.staged,
      baseRef: options.baseRef,
      env,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  const run: Run = {
    id: `local-${Date.now()}`,
    sourceHost: "local",
    installationId: 1,
    owner: "local",
    repository: "repository",
    prNumber: 0,
    command: "review",
    requestedHead: null,
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: `local:${Date.now()}`,
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot = await scm.snapshot(run, signal);
  run.headSha = snapshot.headSha;
  run.requestedHead = snapshot.headSha;
  const loadedAlerts = options.sarifPaths?.length
    ? await loadSarifAlerts(options.cwd, options.sarifPaths)
    : [];
  if (!snapshot.files.length) {
    const output: GeneratedOutput = {
      body: "No reviewable changes.",
      findings: [],
      partial: Boolean(snapshot.skippedFiles?.length),
      usage: null,
    };
    let sarifPath: string | undefined;
    if (options.sarifOut) {
      sarifPath = resolve(options.cwd, options.sarifOut);
      await mkdir(dirname(sarifPath), { recursive: true });
      await writeFile(sarifPath, `${JSON.stringify(buildSarifLog(output), null, 2)}\n`, "utf8");
    }
    await writeGithubActionFiles(env, output, { sarifPath });
    return {
      output,
      snapshot,
      exitCode: 0,
      rendered: renderLocalOutput(output, { json: options.json }),
      ...(sarifPath ? { sarifPath } : {}),
    };
  }
  if (loadedAlerts.length > 0) {
    const filteredAlerts = filterSarifAlertsForDiff(loadedAlerts, snapshot.files);
    if (filteredAlerts.length > 0) snapshot.externalAlerts = filteredAlerts;
  }
  const memory: MemoryGateway = options.memory ?? new NoopAgentMemory();
  snapshot.memory = await memory.loadContext(run, snapshot.files).catch(() => ({
    prFindings: [],
    repoRules: [],
    inventoryComplete: false,
  }));
  const generation = options.generation ?? createGeneration(modelConfigFromEnv(env));
  const output = await generation.generate(run, snapshot, signal);
  const outputWithSarif: GeneratedOutput =
    snapshot.externalAlerts?.length && !output.sarifAdjudication
      ? {
          ...output,
          sarifAdjudication: adjudicateSarifAlerts(
            snapshot.externalAlerts,
            output.observations ?? output.findings,
          ),
        }
      : output;
  // Memory is only mutated when this invocation actually posts; a dry local review stays read-only.
  if (options.post) {
    await memory
      .recordReview(run, snapshot.headSha, outputWithSarif.observations ?? outputWithSarif.findings, snapshot.files)
      .catch(() => {});
  }
  const failOn = options.failOn ?? (env.STRIVON_FAIL_ON as LocalCliArgs["failOn"]) ?? "none";
  const verdictContext: VerdictContext = {
    priorFindings: snapshot.memory?.prFindings,
    inventoryComplete: snapshot.memory?.inventoryComplete ?? true,
    headSha: snapshot.headSha,
    reviewedHeadSha: snapshot.headSha,
    policy: snapshot.repoPolicy,
  };
  const resolvedOutput: GeneratedOutput = outputWithSarif.verdict
    ? outputWithSarif
    : {
        ...outputWithSarif,
        verdict: computeReviewVerdict({
          findings: outputWithSarif.observations ?? outputWithSarif.findings,
          annotationFindings: outputWithSarif.annotationFindings,
          priorFindings: verdictContext.priorFindings,
          hygiene: outputWithSarif.hygiene,
          partial: outputWithSarif.partial,
          degradedVerification: outputWithSarif.degradedVerification,
          inventoryComplete: verdictContext.inventoryComplete,
          headSha: verdictContext.headSha,
          reviewedHeadSha: verdictContext.reviewedHeadSha,
          policy: {
            ...(verdictContext.policy ?? DEFAULT_REPO_POLICY),
            failOnSeverity: failOn,
          },
        }),
      };
  const observedCost = resolvedOutput.incrementalCostUsd ?? resolvedOutput.usage?.costUsd ?? null;
  const costExceeded =
    maxCostUsd !== undefined &&
    typeof observedCost === "number" &&
    Number.isFinite(observedCost) &&
    observedCost > maxCostUsd;
  let sarifPath: string | undefined;
  if (options.sarifOut) {
    sarifPath = resolve(options.cwd, options.sarifOut);
    await mkdir(dirname(sarifPath), { recursive: true });
    await writeFile(sarifPath, `${JSON.stringify(buildSarifLog(resolvedOutput), null, 2)}\n`, "utf8");
  }
  if (options.post) await scm.publish(run, resolvedOutput, "<!-- strivon:cli -->", signal);
  await writeGithubActionFiles(env, resolvedOutput, { sarifPath, costExceeded, maxCostUsd });
  const verdictExitCode = determineExitCode(resolvedOutput, failOn, verdictContext);
  return {
    output: resolvedOutput,
    exitCode: costExceeded ? 1 : verdictExitCode,
    rendered: renderLocalOutput(resolvedOutput, { json: options.json }),
    snapshot,
    ...(sarifPath ? { sarifPath } : {}),
    ...(costExceeded ? { costExceeded } : {}),
  };
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  try {
    const args = parseCliArgs(argv, env.INIT_CWD ?? process.cwd());
    const result = await runLocalReview({
      cwd: args.cwd,
      staged: args.staged,
      ...(args.baseRef ? { baseRef: args.baseRef } : {}),
      ...(args.failOn ? { failOn: args.failOn } : {}),
      ...(args.sarifPaths?.length ? { sarifPaths: args.sarifPaths } : {}),
      ...(args.sarifOut ? { sarifOut: args.sarifOut } : {}),
      ...(args.maxCostUsd !== undefined ? { maxCostUsd: args.maxCostUsd } : {}),
      ...(args.timeoutSeconds !== undefined ? { timeoutSeconds: args.timeoutSeconds } : {}),
      json: args.json,
      post: args.post,
      env: {
        ...env,
        MODEL_PROVIDER: args.provider ?? env.MODEL_PROVIDER,
        MODEL_ID: args.model ?? env.MODEL_ID,
      },
    });
    if (result.costExceeded) {
      process.stderr.write("Strivon review spend exceeded configured --max-cost-usd cap.\n");
    }
    process.stdout.write(`${result.rendered}\n`);
    return result.exitCode;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Local review failed";
    process.stderr.write(`${message}\n`);
    return error instanceof AppError && error.code === "invalid_cli_args" ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
