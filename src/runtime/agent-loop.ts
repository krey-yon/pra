import { createHash, randomUUID } from "node:crypto";
import {
  type Api,
  type AssistantMessage,
  type CacheRetention,
  type Context,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type ToolCall,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";
import { logError } from "../log/log.ts";
import { enforceContextBudget, measureContextBytes } from "./context-budget.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";
import {
  createLedgerFromReceipt,
  deduplicateSpans,
  mergeClampedLineGroups,
  type ClampedLineGroup,
  type EvidenceReceipt,
  type EvidenceSpan,
  type PromptSidecar,
  type ReviewScope,
  type ToolOutcomeSidecar,
} from "./evidence-receipts.ts";
import { reviewBudget } from "./model-budget.ts";
import { roundCostUsd } from "./pricing.ts";
import type { ModelUsage, RepoToolGateway, Snapshot } from "../execution/contracts.ts";
import { emitTrace } from "./trace.ts";
import { createRunBudget, type RunBudget } from "./tools/budget.ts";
import { executeToolCall } from "./tools/executor.ts";
import { TOOL_LIMITS } from "./tools/limits.ts";
import {
  isCompactedToolOutput,
  readableToolText,
  renderCompactedToolOutput,
  renderToolOutcome,
  sliceCodePoints,
} from "./tools/render.ts";
import { resolveToolAllowlist } from "./tools/registry.ts";
import { buildToolDeclarations, getToolDefinition } from "./tools/registry.ts";
import type { ReservedTerminalTool } from "./tools/submit-review.ts";
import {
  buildRouteKey,
  checkCalibratedInputFit,
  withCallUsageContext,
  type UsageCalibrationMode,
  type UsageCalibrator,
  type UsagePhase,
} from "./usage-observer.ts";

export type CompleteFn = (
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions,
) => Promise<AssistantMessage>;

/** Computes USD cost from the provider-reported cost snapshot or configured/known model rates. */
export function computeUsageCostUsd(
  result: Pick<AssistantMessage, "usage">,
  model: Pick<Model<Api>, "cost">,
): number | null {
  const u = result.usage;
  if (!u) return null;
  const reported = (u as { cost?: { total?: unknown } }).cost;
  if (
    reported &&
    typeof reported.total === "number" &&
    Number.isFinite(reported.total) &&
    reported.total > 0
  ) {
    return roundCostUsd(reported.total);
  }
  const rates = model.cost;
  const hasKnownRates =
    rates &&
    [rates.input, rates.output, rates.cacheRead, rates.cacheWrite].some(
      (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
    );
  if (!hasKnownRates) return null;
  const tokens = [u.input, u.output, u.cacheRead, u.cacheWrite];
  if (tokens.some((value) => typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
    return null;
  }
  const total =
    (u.input * rates.input +
      u.output * rates.output +
      u.cacheRead * rates.cacheRead +
      u.cacheWrite * rates.cacheWrite) /
    1_000_000;
  return roundCostUsd(total);
}

export function mergeUsage(
  existing: ModelUsage | null,
  result: AssistantMessage,
  provider: string,
  modelId: string,
  model?: Pick<Model<Api>, "cost">,
): ModelUsage {
  const u = result.usage;
  const known = u !== undefined && u.input + u.output + u.cacheRead + u.cacheWrite > 0;
  const val = (n: unknown) =>
    known && typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  const costUsd = model ? computeUsageCostUsd(result, model) : null;
  const next: ModelUsage = {
    provider,
    model: modelId,
    resolvedModel: result.responseModel ?? result.model,
    inputTokens: val(u?.input),
    outputTokens: val(u?.output),
    cacheReadTokens: val(u?.cacheRead),
    cacheWriteTokens: val(u?.cacheWrite),
    costUsd,
  };
  if (!existing) return next;
  const sum = (a: number | null, b: number | null) =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  const combinedCost =
    existing.costUsd === null || existing.costUsd === undefined || costUsd === null
      ? null
      : roundCostUsd(existing.costUsd + costUsd);
  return {
    provider,
    model: modelId,
    resolvedModel: next.resolvedModel || existing.resolvedModel,
    inputTokens: sum(existing.inputTokens, next.inputTokens),
    outputTokens: sum(existing.outputTokens, next.outputTokens),
    cacheReadTokens: sum(existing.cacheReadTokens, next.cacheReadTokens),
    cacheWriteTokens: sum(existing.cacheWriteTokens, next.cacheWriteTokens),
    costUsd: combinedCost,
  };
}

function messageBytes(messages: readonly Message[]): number {
  let bytes = 0;
  for (const m of messages) {
    bytes += Buffer.byteLength(JSON.stringify(m), "utf8");
  }
  return bytes;
}

const COMPACTABLE_MIN_CHARS = 320;
const COMPACT_BATCH_MIN_COUNT = 2;
const STRUCTURAL_LINE_PATTERN =
  /^(?:\d+\s*\|\s*)?(?:export\b|async\s+function\b|function\b|class\b|interface\b|type\b|const\b|def\b|fn\b|pub\b|return\b|throw\b|-\s+\S+)/;

function extractToolText(msg: ToolResultMessage): string {
  return msg.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

function summarizeToolOutput(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLine = (lines[0] ?? "").slice(0, 100);
  const highlights: string[] = [];
  for (const line of lines.slice(1)) {
    if (STRUCTURAL_LINE_PATTERN.test(line)) {
      highlights.push(line.slice(0, 80));
      if (highlights.length >= 2) break;
    }
  }
  const combined = highlights.length > 0 ? `${firstLine} | ${highlights.join(" | ")}` : firstLine;
  return combined.length > 240 ? `${combined.slice(0, 237)}...` : combined;
}

function countUncompactedOversizedToolResults(messages: readonly Message[]): number {
  if (messages.length <= 5) return 0;
  const keepTailStart = Math.max(1, messages.length - 4);
  let count = 0;
  for (let idx = 1; idx < keepTailStart; idx++) {
    const msg = messages[idx]!;
    if (msg.role !== "toolResult") continue;
    const text = extractToolText(msg);
    if (text.length > COMPACTABLE_MIN_CHARS && !isCompactedToolOutput(text)) {
      count++;
    }
  }
  return count;
}

/**
 * Deterministically compacts older verbose tool outputs once multi-turn context
 * exceeds `thresholdBytes`, preserving the initial user prompt, recent turns,
 * already-compacted entries, and concise structural code highlights.
 */
export function compactMessages(messages: Message[], thresholdBytes: number): Message[] {
  if (messages.length <= 5 || messageBytes(messages) <= thresholdBytes) {
    return messages;
  }
  const keepTailStart = Math.max(1, messages.length - 4);
  return messages.map((msg, idx) => {
    if (idx === 0 || idx >= keepTailStart || msg.role !== "toolResult") {
      return msg;
    }
    const text = extractToolText(msg);
    if (text.length <= COMPACTABLE_MIN_CHARS || isCompactedToolOutput(text)) {
      return msg;
    }
    const summary = summarizeToolOutput(readableToolText(text));
    const compacted: ToolResultMessage = {
      ...msg,
      content: [
        {
          type: "text",
          text: renderCompactedToolOutput(msg.toolName, text, summary),
        },
      ],
    };
    return compacted;
  });
}

/**
 * Validates a complete tool-call group before it is added to the transcript.
 * Missing, blank or duplicate IDs (and empty tool-use turns) are invalid model
 * output; no replacement IDs are ever manufactured.
 */
function validateToolCallGroup(toolCalls: readonly ToolCall[]): void {
  if (toolCalls.length === 0) {
    throw new AppError("invalid_model_output", "model did not produce a complete response");
  }
  const seen = new Set<string>();
  for (const call of toolCalls) {
    if (typeof call.id !== "string" || call.id.trim() === "" || seen.has(call.id)) {
      throw new AppError("invalid_model_output", "model produced invalid tool call identifiers");
    }
    seen.add(call.id);
  }
}

const CONTEXT_OVERFLOW_PATTERN =
  /context[_ ]?length[_ ]?exceeded|maximum context length|prompt is too long|input is too long|exceeds the maximum number of tokens|too many tokens|max_tokens_exceeded|context window.*exceed|request too large/i;

export function isContextOverflowError(raw: unknown): boolean {
  const msg = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  return CONTEXT_OVERFLOW_PATTERN.test(msg);
}

function classifyModelError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  const statusMatch = msg.match(/\b(400|401|403|404|408|409|413|422|429|500|502|503|504)\b/);
  const status = statusMatch ? `status=${statusMatch[1]}` : "";
  const tags: string[] = [];
  if (status) tags.push(status);
  if (isContextOverflowError(raw)) tags.push("context_overflow");
  if (/Custom fetch is not supported/i.test(msg)) tags.push("custom_fetch");
  if (/timeout|timed out|ETIMEDOUT/i.test(msg)) tags.push("timeout");
  if (/abort/i.test(msg)) tags.push("aborted");
  if (/INVALID_ARGUMENT|invalid.*schema|function.*declaration|parametersJsonSchema/i.test(msg)) {
    tags.push("invalid_argument");
  }
  if (/rate[_ ]?limit|quota|RESOURCE_EXHAUSTED|too many requests/i.test(msg)) {
    tags.push("rate_limit");
  }
  if (/MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL/i.test(msg)) tags.push("tool_call_error");
  if (/SAFETY|PROHIBITED|BLOCKLIST/i.test(msg)) tags.push("safety");
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|socket hang up/i.test(msg)) tags.push("network");
  return tags.length > 0 ? tags.join(",") : "unknown";
}

function summarizeStopError(result: AssistantMessage): string {
  const base = classifyModelError(result.errorMessage ?? "");
  return base === "unknown" ? `stopReason=${result.stopReason}` : base;
}

function hashMessagesPayload(messages: readonly Message[]): string {
  return createHash("sha256").update(JSON.stringify(messages), "utf8").digest("hex");
}

function syncReceiptReadsToLedger(
  receipt: EvidenceReceipt,
  evidenceLedger: EvidenceLedger | undefined,
): void {
  if (!evidenceLedger || !receipt.completed) return;
  for (const group of receipt.clampedLines ?? []) {
    evidenceLedger.recordClampedLines(group.path, receipt.scope.headSha, group.lines);
  }
  for (const span of receipt.spans) {
    if (span.origin === "head-read") {
      evidenceLedger.recordInterval(span.path, receipt.scope.headSha, span.start, span.end);
    }
  }
}

function mapRoleToUsagePhase(role: ReviewScope["role"]): UsagePhase {
  if (role === "repair") return "repair";
  if (role === "judge") return "verify";
  if (role === "join") return "join";
  return "review";
}

export async function runBoundedAgentLoop(options: {
  model: Model<Api>;
  complete: CompleteFn;
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  compactionThresholdBytes: number;
  maxTurns: number;
  provider: string;
  modelId: string;
  repoTools?: RepoToolGateway;
  /** Host-resolved allowlist; defaults to every registered tool for this phase. */
  allowedTools?: ReadonlySet<string>;
  /** Run-scoped deadline and counters; defaults to this loop's deadline. */
  runBudget?: RunBudget;
  /** Records delivered head-ref read_file line coverage after a call completes. */
  evidenceLedger?: EvidenceLedger;
  /** Request-scoped identity for receipts emitted by this loop. */
  reviewScope?: ReviewScope;
  /** Source spans present in the initial userPrompt; kept outside provider JSON. */
  initialPromptSidecar?: PromptSidecar;
  /** Optional observer invoked whenever a request receipt is sealed or invalidated. */
  onReceipt?: (receipt: EvidenceReceipt) => void;
  /** Optional usage calibrator shared across requests for this route. */
  calibrator?: UsageCalibrator;
  /** Whether calibrated token checks only observe (default) or enforce tighter packing. */
  usageCalibrationMode?: UsageCalibrationMode;
  /** Optional reserved terminal tool appended when repo tools are enabled. */
  reservedTerminalTool?: ReservedTerminalTool;
  /** Hard UTF-8 byte ceiling of the serialized context; defaults from the model window. */
  maxInputBytes?: number;
  trace?: Snapshot["trace"];
  sessionId?: string;
  cacheRetention?: CacheRetention;
  signal: AbortSignal;
}): Promise<{
  text: string;
  resolvedModel: string;
  usage: ModelUsage | null;
  toolEvidence: string[];
  receipts: EvidenceReceipt[];
  deliveredReadBlocks: Array<{ text: string; sidecar: ToolOutcomeSidecar }>;
}> {
  const {
    model,
    complete,
    systemPrompt,
    userPrompt,
    maxTokens,
    compactionThresholdBytes,
    maxTurns,
    provider,
    modelId,
    repoTools,
    evidenceLedger,
    reviewScope,
    initialPromptSidecar,
    onReceipt,
    calibrator,
    usageCalibrationMode = "observe",
    reservedTerminalTool,
    trace,
    sessionId,
    cacheRetention = "short",
    signal,
  } = options;

  const allowedTools =
    options.allowedTools ?? resolveToolAllowlist({ phase: "investigation" });
  const repoToolDeclarations = repoTools ? buildToolDeclarations(allowedTools) : [];
  const toolsEnabled = repoTools !== undefined && repoToolDeclarations.length > 0;
  const terminalToolName =
    toolsEnabled && reservedTerminalTool ? reservedTerminalTool.tool.name : undefined;
  const toolDeclarations =
    toolsEnabled && reservedTerminalTool
      ? [...repoToolDeclarations, reservedTerminalTool.tool]
      : repoToolDeclarations;
  const runBudget =
    options.runBudget ??
    createRunBudget({ deadlineMs: TOOL_LIMITS.reviewerLoopDeadlineMs });
  const initialMessage: Message = { role: "user", content: userPrompt, timestamp: Date.now() };
  let messages: Message[] = [initialMessage];
  const messageSidecars = new WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>();
  if (initialPromptSidecar) {
    messageSidecars.set(initialMessage, initialPromptSidecar);
  }
  const effectiveScope: ReviewScope = reviewScope ?? {
    runId: sessionId ?? "",
    headSha: initialPromptSidecar?.headSha ?? evidenceLedger?.headSha ?? "",
    bundleKey: "",
    pass: 0,
    role: "review",
    attempt: 0,
  };
  let usage: ModelUsage | null = null;
  let lastResolvedModel = modelId;
  const toolEvidence: string[] = [];
  const receipts: EvidenceReceipt[] = [];
  const deliveredReadBlocks: Array<{ text: string; sidecar: ToolOutcomeSidecar }> = [];
  const effectiveMaxTurns = toolsEnabled ? Math.max(1, maxTurns) : 1;
  let currentMaxInputBytes =
    options.maxInputBytes ??
    reviewBudget(model.contextWindow, model.maxTokens, { reasoning: model.reasoning }).inputBytes;
  let totalOverflowRetries = 0;

  for (let turn = 0; turn < effectiveMaxTurns; turn++) {
    if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
    if (runBudget.expired()) {
      throw new AppError("model_timeout", "model request timed out");
    }
    const turnStartedAt = Date.now();
    const isFinalTurn = turn === effectiveMaxTurns - 1;
    // Reserve time for one final tool-free answer instead of starting a tool turn
    // that could not finish.
    const finalTurn =
      isFinalTurn || runBudget.remainingMs() <= TOOL_LIMITS.finalCallReserveMs;
    if (toolsEnabled && finalTurn && turn > 0) {
      messages.push({
        role: "user",
        content: "Tool budget reached. Provide your final response now using gathered evidence.",
        timestamp: Date.now(),
      });
    }
    let watermarkCompacted = 0;
    if (
      messageBytes(messages) > compactionThresholdBytes &&
      countUncompactedOversizedToolResults(messages) >= COMPACT_BATCH_MIN_COUNT
    ) {
      const before = countUncompactedOversizedToolResults(messages);
      messages = compactMessages(messages, compactionThresholdBytes);
      watermarkCompacted = Math.max(0, before - countUncompactedOversizedToolResults(messages));
    }

    let result: AssistantMessage | undefined;
    let contextBytes = 0;
    let compactedCount = watermarkCompacted;
    let droppedGroups = 0;
    let overflowRecoveredThisTurn = false;
    let attemptCallId = "";
    let pendingSpans: EvidenceSpan[] = [];
    let pendingClamped: ClampedLineGroup[] = [];
    let adapterMutated = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      // Hard application byte ceiling, counted immediately before the completion.
      let enforced = enforceContextBudget({
        systemPrompt,
        messages,
        ...(toolsEnabled ? { tools: toolDeclarations } : {}),
        maxInputBytes: currentMaxInputBytes,
      });
      messages = enforced.messages;
      compactedCount += enforced.summarized;
      droppedGroups += enforced.dropped;
      contextBytes = measureContextBytes({
        systemPrompt,
        messages,
        ...(toolsEnabled ? { tools: toolDeclarations } : {}),
      });

      const routeKey = calibrator
        ? buildRouteKey({
            provider: model.provider,
            modelId: model.id,
            api: model.api,
            baseUrl: model.baseUrl,
            toolSchemaHash: toolsEnabled ? "tools" : "none",
          })
        : "";
      if (calibrator && usageCalibrationMode === "enforce") {
        const fit = checkCalibratedInputFit({
          requestBytes: contextBytes,
          outputLimit: maxTokens,
          contextWindow: model.contextWindow,
          calibrator,
          routeKey,
        });
        if (!fit.ok) {
          currentMaxInputBytes = Math.min(currentMaxInputBytes, fit.suggestedMaxBytes);
          enforced = enforceContextBudget({
            systemPrompt,
            messages,
            ...(toolsEnabled ? { tools: toolDeclarations } : {}),
            maxInputBytes: currentMaxInputBytes,
          });
          messages = enforced.messages;
          compactedCount += enforced.summarized;
          droppedGroups += enforced.dropped;
          contextBytes = measureContextBytes({
            systemPrompt,
            messages,
            ...(toolsEnabled ? { tools: toolDeclarations } : {}),
          });
          const recheck = checkCalibratedInputFit({
            requestBytes: contextBytes,
            outputLimit: maxTokens,
            contextWindow: model.contextWindow,
            calibrator,
            routeKey,
          });
          if (!recheck.ok) {
            throw new AppError("model_context_limit", "review context exceeds calibrated model budget");
          }
        }
      }

      const collectedSpans: EvidenceSpan[] = [];
      const collectedClamped: ClampedLineGroup[] = [];
      for (const msg of messages) {
        const sidecar = messageSidecars.get(msg);
        if (!sidecar) continue;
        if (!effectiveScope.headSha || sidecar.headSha === effectiveScope.headSha) {
          collectedSpans.push(...sidecar.spans);
          collectedClamped.push(...sidecar.clampedLines);
        }
      }
      pendingSpans = deduplicateSpans(collectedSpans);
      pendingClamped = mergeClampedLineGroups(collectedClamped);
      attemptCallId = randomUUID();
      const preDispatchHash = hashMessagesPayload(messages);

      const completionScope = runBudget.scoped(45_000, signal);
      let attemptResult: AssistantMessage;
      try {
        attemptResult = await withCallUsageContext(
          {
            runId: effectiveScope.runId,
            callId: attemptCallId,
            logicalStepId: `${effectiveScope.bundleKey || effectiveScope.role}:turn:${turn}`,
            phase: mapRoleToUsagePhase(effectiveScope.role),
            ...(toolsEnabled ? { toolSchemaHash: "tools" } : {}),
            trace,
          },
          () =>
            complete(
              model,
              {
                systemPrompt,
                messages,
                ...(toolsEnabled ? { tools: toolDeclarations } : {}),
              },
              {
                signal: completionScope.signal,
                maxTokens,
                timeoutMs: 45_000,
                maxRetries: 0,
                cacheRetention,
                ...(sessionId ? { sessionId } : {}),
                ...(toolsEnabled && finalTurn ? { toolChoice: "none" as const } : {}),
              },
            ),
        );
      } catch (err) {
        logError(
          `model_call_error:${provider}:${modelId}:turn=${turn}:tools=${toolsEnabled}:${classifyModelError(err)}`,
        );
        if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
        if (completionScope.signal.aborted) {
          throw new AppError("model_timeout", "model request timed out");
        }
        if (isContextOverflowError(err)) {
          if (calibrator && routeKey) calibrator.quarantineRoute(routeKey);
          if (!overflowRecoveredThisTurn && totalOverflowRetries < 2) {
            overflowRecoveredThisTurn = true;
            totalOverflowRetries++;
            currentMaxInputBytes = Math.max(
              1_024,
              Math.floor(Math.min(currentMaxInputBytes, contextBytes) * 0.75),
            );
            logError(
              `model_context_overflow_retry:${provider}:${modelId}:turn=${turn}:nextBudget=${currentMaxInputBytes}`,
            );
            continue;
          }
          throw new AppError("model_context_limit", "review context exceeds provider context limit");
        }
        throw new AppError("model_request_failed", "model request failed");
      } finally {
        completionScope.dispose();
      }
      adapterMutated = hashMessagesPayload(messages) !== preDispatchHash;

      if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
      if (attemptResult.stopReason === "error") {
        logError(
          `model_stop_error:${provider}:${modelId}:turn=${turn}:tools=${toolsEnabled}:${summarizeStopError(attemptResult)}`,
        );
        if (isContextOverflowError(attemptResult.errorMessage ?? "")) {
          if (calibrator && routeKey) calibrator.quarantineRoute(routeKey);
          if (!overflowRecoveredThisTurn && totalOverflowRetries < 2) {
            overflowRecoveredThisTurn = true;
            totalOverflowRetries++;
            currentMaxInputBytes = Math.max(
              1_024,
              Math.floor(Math.min(currentMaxInputBytes, contextBytes) * 0.75),
            );
            logError(
              `model_context_overflow_retry:${provider}:${modelId}:turn=${turn}:nextBudget=${currentMaxInputBytes}`,
            );
            continue;
          }
          throw new AppError("model_context_limit", "review context exceeds provider context limit");
        }
        throw new AppError("model_request_failed", "model request failed");
      }

      result = attemptResult;
      break;
    }

    if (!result) {
      throw new AppError("model_context_limit", "review context exceeds provider context limit");
    }

    usage = mergeUsage(usage, result, provider, modelId, model);
    lastResolvedModel = result.responseModel ?? result.model ?? lastResolvedModel;

    const turnTelemetry = {
      contextBytes,
      budgetBytes: currentMaxInputBytes,
      compactedCount,
      droppedGroups,
      cacheReadTokens: result.usage?.cacheRead ?? null,
      cacheWriteTokens: result.usage?.cacheWrite ?? null,
      ...(overflowRecoveredThisTurn ? { overflowRecovered: true } : {}),
    };

    if (result.stopReason === "toolUse" && toolsEnabled && !finalTurn) {
      const sealedReceipt: EvidenceReceipt = adapterMutated
        ? {
            scope: effectiveScope,
            callId: attemptCallId,
            turn,
            spans: [],
            completed: false,
          }
        : {
            scope: effectiveScope,
            callId: attemptCallId,
            turn,
            spans: pendingSpans,
            ...(pendingClamped.length > 0 ? { clampedLines: pendingClamped } : {}),
            completed: true,
          };
      receipts.push(sealedReceipt);
      onReceipt?.(sealedReceipt);
      syncReceiptReadsToLedger(sealedReceipt, evidenceLedger);
      const turnEvidenceLedger = adapterMutated
        ? new EvidenceLedger(effectiveScope.headSha)
        : initialPromptSidecar
          ? createLedgerFromReceipt(sealedReceipt)
          : evidenceLedger;

      const toolCalls = result.content.filter((c): c is ToolCall => c.type === "toolCall");
      validateToolCallGroup(toolCalls);
      const repoCalls = terminalToolName
        ? toolCalls.filter((c) => c.name !== terminalToolName)
        : toolCalls;
      const terminalCalls = terminalToolName
        ? toolCalls.filter((c) => c.name === terminalToolName)
        : [];
      const resultsById = new Map<string, ToolResultMessage>();
      if (terminalCalls.length === 0) {
        emitTrace(trace, "agent_turn", {
          turn,
          stopReason: "toolUse",
          latencyMs: Date.now() - turnStartedAt,
          inputTokens: result.usage?.input ?? null,
          outputTokens: result.usage?.output ?? null,
          toolCalls: toolCalls.map((c) => c.name),
          ...turnTelemetry,
        });
      }

      const budget = { remaining: TOOL_LIMITS.maxCallsPerTurn };
      const reserveMs = TOOL_LIMITS.finalCallReserveMs;
      const MAX_PARALLEL_TOOL_CALLS = 3;
      const batches: ToolCall[][] = [];
      for (const call of repoCalls) {
        const isParallel = getToolDefinition(call.name)?.executionMode === "parallel";
        const prev = batches[batches.length - 1];
        if (
          isParallel &&
          prev &&
          prev.length < MAX_PARALLEL_TOOL_CALLS &&
          getToolDefinition(prev[0]!.name)?.executionMode === "parallel"
        ) {
          prev.push(call);
        } else {
          batches.push([call]);
        }
      }
      for (const batch of batches) {
        const isParallelBatch =
          batch.length > 1 && getToolDefinition(batch[0]!.name)?.executionMode === "parallel";
        const executions = isParallelBatch
          ? await Promise.all(
              batch.map((call) => {
                // Reserve slots in original call order before any async work runs.
                const admitted =
                  allowedTools.has(call.name) &&
                  !signal.aborted &&
                  runBudget.remainingMs() > reserveMs;
                const reserved = admitted && budget.remaining > 0;
                if (reserved) budget.remaining -= 1;
                return executeToolCall({
                  call,
                  gateway: repoTools,
                  allowlist: allowedTools,
                  budget: { remaining: reserved ? 1 : 0 },
                  signal,
                  trace,
                  turn,
                  runBudget,
                  reserveMs,
                });
              }),
            )
          : [
              await executeToolCall({
                call: batch[0]!,
                gateway: repoTools,
                allowlist: allowedTools,
                budget,
                signal,
                trace,
                turn,
                runBudget,
                reserveMs,
              }),
            ];
        for (const { message, outcome, sidecar } of executions) {
          const resultText = message.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
          if (outcome.ok) {
            if (sidecar && (sidecar.spans.length > 0 || sidecar.clampedLines.length > 0)) {
              messageSidecars.set(message, sidecar);
              if (deliveredReadBlocks.length < 32 && resultText && sidecar.spans.length > 0) {
                deliveredReadBlocks.push({ text: resultText, sidecar });
              }
            }
            if (toolEvidence.length < 32 && resultText) {
              toolEvidence.push(sliceCodePoints(resultText, 4_000));
            }
          }
          resultsById.set(message.toolCallId, message);
        }
        if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
      }

      if (reservedTerminalTool && terminalCalls.length > 0) {
        for (const call of terminalCalls) {
          const accepted = reservedTerminalTool.accept(
            call.arguments,
            turnEvidenceLedger ? { evidenceLedger: turnEvidenceLedger } : undefined,
          );
          if (accepted.ok) {
            emitTrace(trace, "agent_turn", {
              turn,
              stopReason: "terminalTool",
              latencyMs: Date.now() - turnStartedAt,
              inputTokens: result.usage?.input ?? null,
              outputTokens: result.usage?.output ?? null,
              toolCalls: toolCalls.map((c) => c.name),
              ...turnTelemetry,
            });
            return {
              text: accepted.text,
              resolvedModel: lastResolvedModel,
              usage,
              toolEvidence,
              receipts,
              deliveredReadBlocks,
            };
          }
          const rendered = renderToolOutcome(
            {
              ok: false,
              code: "invalid_arguments",
              message: accepted.message,
              retryable: true,
            },
            TOOL_LIMITS.maxSearchResultBytes,
          );
          resultsById.set(call.id, {
            role: "toolResult",
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: "text", text: rendered.text }],
            isError: true,
            timestamp: Date.now(),
          });
        }
      }

      if (terminalCalls.length > 0) {
        emitTrace(trace, "agent_turn", {
          turn,
          stopReason: "toolUse",
          latencyMs: Date.now() - turnStartedAt,
          inputTokens: result.usage?.input ?? null,
          outputTokens: result.usage?.output ?? null,
          toolCalls: toolCalls.map((c) => c.name),
          ...turnTelemetry,
        });
      }
      messages.push(result);
      for (const call of toolCalls) {
        const message = resultsById.get(call.id);
        if (message) messages.push(message);
      }
      continue;
    }

    if (result.stopReason !== "stop") {
      throw new AppError(
        result.stopReason === "aborted" ? "model_aborted" : "invalid_model_output",
        "model did not produce a complete response",
      );
    }

    const sealedReceipt: EvidenceReceipt = adapterMutated
      ? {
          scope: effectiveScope,
          callId: attemptCallId,
          turn,
          spans: [],
          completed: false,
        }
      : {
          scope: effectiveScope,
          callId: attemptCallId,
          turn,
          spans: pendingSpans,
          ...(pendingClamped.length > 0 ? { clampedLines: pendingClamped } : {}),
          completed: true,
        };
    receipts.push(sealedReceipt);
    onReceipt?.(sealedReceipt);
    syncReceiptReadsToLedger(sealedReceipt, evidenceLedger);

    const text = result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    emitTrace(trace, "agent_turn", {
      turn,
      stopReason: "stop",
      latencyMs: Date.now() - turnStartedAt,
      inputTokens: result.usage?.input ?? null,
      outputTokens: result.usage?.output ?? null,
      ...turnTelemetry,
    });
    return {
      text,
      resolvedModel: lastResolvedModel,
      usage,
      toolEvidence,
      receipts,
      deliveredReadBlocks,
    };
  }

  throw new AppError("invalid_model_output", "model did not produce a complete response");
}
