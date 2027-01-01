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
import { logError, logInfo } from "../log/log.ts";
import { computeConservativeAttemptBoundMicros, type RunBudgetLedger } from "./run-budget-ledger.ts";
import { enforceContextBudget, measureContextBytes } from "./context-budget.ts";
import {
  applySemanticSummaryToMessages,
  buildSemanticSummaryPrompt,
  evaluateCompactionBreakEven,
  evaluateSemanticCompactionEligibility,
  hasPrefixBoundThinking,
  planDeterministicCompaction,
  validateSemanticSummaryOutput,
  type CompactionMode,
  type PinnedReference,
} from "./compaction-plan.ts";
import type { OpenQuestionRegistry } from "./open-questions.ts";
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
import { buildToolDeclarations, getToolDefinition, type ToolOutcome } from "./tools/registry.ts";
import type { ReservedTerminalTool } from "./tools/submit-review.ts";
import {
  buildRequestDescriptor,
  checkCalibratedInputFit,
  computeToolSchemaHash,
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

type CachedReadEntry = {
  text: string;
  outcome: ToolOutcome;
  sidecar?: ToolOutcomeSidecar;
  digest: string;
  path: string;
  startLine: number;
  endLine: number;
};

function buildReadCallKey(call: ToolCall): string | null {
  if (call.name !== "read_file") return null;
  const args = (call.arguments ?? {}) as Record<string, unknown>;
  if (typeof args.path !== "string" || args.path.trim() === "") return null;
  const path = args.path.replace(/\\/g, "/").replace(/^\.\//, "");
  const ref = typeof args.ref === "string" && args.ref.trim() ? args.ref.trim() : "head";
  const startLine =
    typeof args.startLine === "number" && Number.isSafeInteger(args.startLine) && args.startLine >= 1
      ? args.startLine
      : 1;
  const endLine =
    typeof args.endLine === "number" && Number.isSafeInteger(args.endLine) && args.endLine >= 1
      ? args.endLine
      : "";
  return `${path}\0${ref}\0${startLine}\0${endLine}`;
}

function isRangeVisibleInMessages(
  messages: readonly Message[],
  sidecars: WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>,
  path: string,
  startLine: number,
  endLine: number,
): boolean {
  const norm = path.replace(/\\/g, "/").replace(/^\.\//, "");
  for (const msg of messages) {
    if (msg.role !== "toolResult") continue;
    const sc = sidecars.get(msg);
    if (!sc) continue;
    if (
      sc.spans.some(
        (span) =>
          span.path.replace(/\\/g, "/").replace(/^\.\//, "") === norm &&
          span.start <= startLine &&
          span.end >= endLine,
      )
    ) {
      return true;
    }
  }
  return false;
}

function makeCachedToolMessage(
  call: ToolCall,
  text: string,
  note?: string,
): ToolResultMessage {
  const content: ToolResultMessage["content"] = note
    ? [{ type: "text", text }, { type: "text", text: note }]
    : [{ type: "text", text }];
  return {
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content,
    isError: false,
    timestamp: Date.now(),
  };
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
  /** Compaction strategy: deterministic (default), legacy rollback, or hybrid opt-in. */
  compactionMode?: CompactionMode;
  /** Optional caller-supplied line pins preserved during deterministic compaction. */
  pinnedRefs?: readonly PinnedReference[];
  /** Optional deterministic pending-question list kept outside semantic summaries. */
  pendingQuestions?: readonly string[];
  /** Optional per-scope registry updating open questions and live pins after tool outcomes. */
  openQuestionRegistry?: OpenQuestionRegistry;
  /** Optional scheduler/budget gate checked before an optional semantic summary call. */
  semanticSummaryGuard?: () => boolean;
  /** Optional shared in-run ledger used to reserve and settle optional compact calls. */
  runBudgetLedger?: RunBudgetLedger;
  /** Optional probability of reaching each subsequent primary turn for break-even math. */
  turnSurvivalProbability?: number;
  /** Optional hint whether provider prompt cache hits are expected for break-even math. */
  cacheHitExpected?: boolean;
  trace?: Snapshot["trace"];
  sessionId?: string;
  cacheRetention?: CacheRetention;
  signal: AbortSignal;
}): Promise<{
  text: string;
  resolvedModel: string;
  usage: ModelUsage | null;
  compactUsage: ModelUsage | null;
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
    compactionMode = "deterministic",
    pinnedRefs,
    pendingQuestions,
    openQuestionRegistry,
    semanticSummaryGuard,
    runBudgetLedger,
    turnSurvivalProbability,
    cacheHitExpected = false,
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
  let compactUsage: ModelUsage | null = null;
  let lastResolvedModel = modelId;
  const toolEvidence: string[] = [];
  const receipts: EvidenceReceipt[] = [];
  const deliveredReadBlocks: Array<{ text: string; sidecar: ToolOutcomeSidecar }> = [];
  const effectiveMaxTurns = toolsEnabled ? Math.max(1, maxTurns) : 1;
  let currentMaxInputBytes =
    options.maxInputBytes ??
    reviewBudget(model.contextWindow, model.maxTokens, { reasoning: model.reasoning }).inputBytes;
  let totalOverflowRetries = 0;
  let semanticSummaryAttempted = false;
  const inRunReadCache = new Map<string, CachedReadEntry>();
  const repeatNoNewLinesCount = new Map<string, number>();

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
    let deduplicatedCount = 0;
    let excerptedCount = 0;
    let maskedCount = 0;
    let semanticSummaryStatus: string | undefined;
    let compactionApplied = false;
    if (
      messageBytes(messages) > compactionThresholdBytes &&
      countUncompactedOversizedToolResults(messages) >= COMPACT_BATCH_MIN_COUNT
    ) {
      if (compactionMode === "legacy") {
        const before = countUncompactedOversizedToolResults(messages);
        messages = compactMessages(messages, compactionThresholdBytes);
        watermarkCompacted = Math.max(0, before - countUncompactedOversizedToolResults(messages));
        compactionApplied = watermarkCompacted > 0;
      } else {
        const registryPins = openQuestionRegistry?.derivePinnedRefs() ?? [];
        const livePinnedRefs: PinnedReference[] = [];
        const seenPinKeys = new Set<string>();
        for (const pin of [...(pinnedRefs ?? []), ...registryPins]) {
          const key = `${pin.path}:${pin.line}:${pin.questionId ?? ""}`;
          if (seenPinKeys.has(key)) continue;
          seenPinKeys.add(key);
          livePinnedRefs.push(pin);
        }
        const plan = planDeterministicCompaction({
          systemPrompt,
          messages,
          ...(toolsEnabled ? { tools: toolDeclarations } : {}),
          sidecars: messageSidecars,
          maxInputBytes: currentMaxInputBytes,
          workingTargetBytes: compactionThresholdBytes,
          proactiveTriggerBytes: compactionThresholdBytes,
          softTargetRatio: 0.85,
          ...(livePinnedRefs.length > 0 ? { pinnedRefs: livePinnedRefs } : {}),
        });
        if (plan.changed) {
          messages = plan.messages;
          for (const [msg, sc] of plan.updatedSidecars) messageSidecars.set(msg, sc);
          deduplicatedCount += plan.stats.deduplicated;
          excerptedCount += plan.stats.excerpted;
          maskedCount += plan.stats.masked;
          watermarkCompacted =
            plan.stats.deduplicated + plan.stats.excerpted + plan.stats.masked;
          compactionApplied = true;
        }

        if (compactionMode === "hybrid" && !semanticSummaryAttempted) {
          const removableGroups = plan.groups.filter(
            (g) =>
              g.kind === "tool-exchange" &&
              !g.pinned &&
              g.completed &&
              !g.containsPendingCall,
          );
          const registryQuestions = openQuestionRegistry?.derivePendingQuestions() ?? [];
          const explicitQuestions = pendingQuestions ? [...pendingQuestions] : [];
          const mergedQuestions = [...new Set([...explicitQuestions, ...registryQuestions])];
          const deterministicPendingQuestions =
            mergedQuestions.length > 0
              ? mergedQuestions
              : !openQuestionRegistry && pinnedRefs && pinnedRefs.length > 0
                ? [...new Set(pinnedRefs.map((r) => r.questionId ?? `${r.path}:${r.line}`))]
                : [];
          const summaryPrompt = buildSemanticSummaryPrompt({
            messages: plan.messages,
            removableGroups,
            catalog: plan.catalog,
            pendingQuestions: deterministicPendingQuestions,
            maxRequestBytes: currentMaxInputBytes,
          });
          const removableBytes = removableGroups.reduce((sum, g) => sum + g.bytes, 0);
          const approxRemovedTokens = Math.floor(removableBytes / 4);
          const approxSummaryInputTokens = Math.ceil(summaryPrompt.requestBytes / 4);
          const rates = model.cost;
          const hasRates =
            rates &&
            typeof rates.input === "number" &&
            rates.input > 0 &&
            typeof rates.output === "number" &&
            rates.output > 0;
          const breakEven = evaluateCompactionBreakEven({
            removedTokens: approxRemovedTokens,
            remainingPrimaryCalls: Math.max(0, effectiveMaxTurns - turn - 1),
            summaryInputTokens: approxSummaryInputTokens,
            summaryOutputTokens: 256,
            summaryReinsertionTokens: 256,
            inputRatePerMillion: hasRates ? rates.input : null,
            cachedInputRatePerMillion:
              hasRates && typeof rates.cacheRead === "number" && rates.cacheRead > 0
                ? rates.cacheRead
                : null,
            outputRatePerMillion: hasRates ? rates.output : null,
            expectedRereadTokens: Math.floor(approxRemovedTokens * 0.25),
            ...(turnSurvivalProbability !== undefined ? { turnSurvivalProbability } : {}),
            cacheHitExpected,
          });
          const eligibility = evaluateSemanticCompactionEligibility({
            mode: compactionMode,
            remainingPrimaryTurns: Math.max(0, effectiveMaxTurns - turn - 1),
            removableCompleteExchanges: removableGroups.length,
            deterministicAfterBytes: plan.afterBytes,
            softTargetBytes: plan.softTargetBytes,
            unresolvedQuestionsCount: deterministicPendingQuestions.length,
            schedulerAllowsOptionalCall: semanticSummaryGuard ? semanticSummaryGuard() : true,
            priorSummaryAttempted: semanticSummaryAttempted,
            summaryRequestFitsWithoutRecursion: summaryPrompt.fitsWithoutRecursion,
            hasPrefixBoundThinkingBlocks: hasPrefixBoundThinking(plan.messages, model),
            breakEven,
          });
          if (eligibility.eligible) {
            const summaryCallId = randomUUID();
            const summaryMaxOutputTokens = Math.min(512, maxTokens);
            const summaryBoundMicros = computeConservativeAttemptBoundMicros({
              maxInputBytes: summaryPrompt.requestBytes,
              maxOutputTokens: summaryMaxOutputTokens,
              rates: model.cost,
            });
            const admission = runBudgetLedger
              ? runBudgetLedger.admitAttempt({
                  attemptId: summaryCallId,
                  phase: "compact",
                  optional: true,
                  nextBoundMicros: summaryBoundMicros,
                  remainingMs: runBudget.remainingMs(),
                  estimatedMs: 15_000,
                })
              : ({ allowed: true, reservedMicros: summaryBoundMicros ?? 0n } as const);
            if (!admission.allowed) {
              semanticSummaryStatus = `skipped:ledger_${admission.reason}`;
              logInfo(`compact_skipped:${semanticSummaryStatus}:turn=${turn}`);
            } else {
              semanticSummaryAttempted = true;
              const summaryScope = runBudget.scoped(15_000, signal);
              try {
                const summaryResult = await withCallUsageContext(
                  {
                    runId: effectiveScope.runId,
                    callId: summaryCallId,
                    logicalStepId: `${effectiveScope.bundleKey || effectiveScope.role}:compact:${turn}`,
                    phase: "compact",
                    trace,
                  },
                  () =>
                    complete(
                      model,
                      {
                        systemPrompt: summaryPrompt.systemPrompt,
                        messages: [
                          { role: "user", content: summaryPrompt.userPrompt, timestamp: Date.now() },
                        ],
                      },
                      {
                        signal: summaryScope.signal,
                        maxTokens: summaryMaxOutputTokens,
                        timeoutMs: 15_000,
                        maxRetries: 0,
                        cacheRetention: "none",
                        ...(sessionId ? { sessionId } : {}),
                        toolChoice: "none",
                      },
                    ),
                );
                // Always bill the attempted summary call through Plan 02 even if discarded.
                usage = mergeUsage(usage, summaryResult, provider, modelId, model);
                compactUsage = mergeUsage(compactUsage, summaryResult, provider, modelId, model);
                const summaryCostUsd = computeUsageCostUsd(summaryResult, model);
                const actualMicros =
                  summaryCostUsd !== null && Number.isFinite(summaryCostUsd) && summaryCostUsd >= 0
                    ? BigInt(Math.round(summaryCostUsd * 1_000_000))
                    : null;
                runBudgetLedger?.recordSettledAttempt(summaryCallId, {
                  phase: "compact",
                  optional: true,
                  status: actualMicros !== null ? "known" : "uncertain",
                  actualMicros,
                  reservedMicros: admission.reservedMicros,
                });
                if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
                if (summaryResult.stopReason === "stop") {
                  const rawSummary = summaryResult.content
                    .filter((c) => c.type === "text")
                    .map((c) => c.text)
                    .join("\n");
                  const validatedSummary = validateSemanticSummaryOutput(
                    rawSummary,
                    plan.knownRefs,
                  );
                  if (validatedSummary.ok) {
                    const applied = applySemanticSummaryToMessages({
                      deterministicPlan: plan,
                      summary: validatedSummary.value,
                      pendingQuestions: deterministicPendingQuestions,
                      removableGroupIds: new Set(removableGroups.map((g) => g.id)),
                      maxInputBytes: currentMaxInputBytes,
                      systemPrompt,
                      ...(toolsEnabled ? { tools: toolDeclarations } : {}),
                    });
                    if (applied.applied) {
                      messages = applied.messages;
                      semanticSummaryStatus = "applied";
                      compactionApplied = true;
                    } else {
                      semanticSummaryStatus = `discarded:${applied.reason}`;
                      logInfo(`compact_fallback:${semanticSummaryStatus}:turn=${turn}`);
                    }
                  } else {
                    semanticSummaryStatus = `invalid:${validatedSummary.reason}`;
                    logInfo(`compact_fallback:${semanticSummaryStatus}:turn=${turn}`);
                  }
                } else {
                  semanticSummaryStatus = `stop:${summaryResult.stopReason}`;
                  logInfo(`compact_fallback:${semanticSummaryStatus}:turn=${turn}`);
                }
              } catch (err) {
                runBudgetLedger?.recordSettledAttempt(summaryCallId, {
                  phase: "compact",
                  optional: true,
                  status: "uncertain",
                  actualMicros: null,
                  reservedMicros: admission.reservedMicros,
                });
                if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
                semanticSummaryStatus = err instanceof AppError ? err.code : "failed";
                logInfo(`compact_fallback:${semanticSummaryStatus}:turn=${turn}`);
              } finally {
                summaryScope.dispose();
              }
            }
          } else {
            semanticSummaryStatus = `skipped:${eligibility.reason}`;
            logInfo(`compact_skipped:${semanticSummaryStatus}:turn=${turn}`);
          }
        }
      }
    }

    let result: AssistantMessage | undefined;
    let contextBytes = 0;
    let compactedCount = watermarkCompacted;
    let droppedGroups = 0;
    let overflowRecoveredThisTurn = false;
    let fitDecision: "fit" | "compacted_fit" | undefined;
    let predictedInput: number | undefined;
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
        mode: compactionMode,
        sidecars: messageSidecars,
        pinnedRefs,
      });
      messages = enforced.messages;
      if (enforced.updatedSidecars) {
        for (const [msg, sc] of enforced.updatedSidecars) messageSidecars.set(msg, sc);
      }
      if (enforced.stats) {
        deduplicatedCount += enforced.stats.deduplicated;
        excerptedCount += enforced.stats.excerpted;
        maskedCount += enforced.stats.masked;
      }
      if (enforced.summarized > 0 || enforced.dropped > 0) compactionApplied = true;
      compactedCount += enforced.summarized;
      droppedGroups += enforced.dropped;
      contextBytes = measureContextBytes({
        systemPrompt,
        messages,
        ...(toolsEnabled ? { tools: toolDeclarations } : {}),
      });

      const toolSchemaHash = computeToolSchemaHash(toolsEnabled ? toolDeclarations : undefined);
      const requestClass = options.reviewScope
        ? mapRoleToUsagePhase(effectiveScope.role)
        : undefined;
      const { descriptor, requestedRouteKey } = buildRequestDescriptor({
        model,
        tools: toolsEnabled ? toolDeclarations : undefined,
        toolSchemaHash,
        requestClass,
      });
      const routeKey = calibrator
        ? calibrator.resolvePredictionRoute(requestedRouteKey, descriptor).effectiveRouteKey
        : "";
      if (calibrator && usageCalibrationMode === "enforce") {
        const fit = checkCalibratedInputFit({
          requestBytes: contextBytes,
          outputLimit: maxTokens,
          contextWindow: model.contextWindow,
          calibrator,
          routeKey,
        });
        predictedInput = fit.predictedInput;
        fitDecision = "fit";
        if (!fit.ok) {
          currentMaxInputBytes = Math.min(currentMaxInputBytes, fit.suggestedMaxBytes);
          enforced = enforceContextBudget({
            systemPrompt,
            messages,
            ...(toolsEnabled ? { tools: toolDeclarations } : {}),
            maxInputBytes: currentMaxInputBytes,
            mode: compactionMode,
            sidecars: messageSidecars,
            pinnedRefs,
          });
          messages = enforced.messages;
          if (enforced.updatedSidecars) {
            for (const [msg, sc] of enforced.updatedSidecars) messageSidecars.set(msg, sc);
          }
          if (enforced.stats) {
            deduplicatedCount += enforced.stats.deduplicated;
            excerptedCount += enforced.stats.excerpted;
            maskedCount += enforced.stats.masked;
          }
          if (enforced.summarized > 0 || enforced.dropped > 0) compactionApplied = true;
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
          predictedInput = recheck.predictedInput;
          fitDecision = "compacted_fit";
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
            ...(toolsEnabled ? { toolSchemaHash } : {}),
            ...(requestClass ? { requestClass } : {}),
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
      ...(compactionApplied || semanticSummaryStatus
        ? {
            compactionMode,
            ...(deduplicatedCount > 0 ? { deduplicatedCount } : {}),
            ...(excerptedCount > 0 ? { excerptedCount } : {}),
            ...(maskedCount > 0 ? { maskedCount } : {}),
            ...(semanticSummaryStatus ? { semanticSummaryStatus } : {}),
          }
        : {}),
      ...(overflowRecoveredThisTurn ? { overflowRecovered: true } : {}),
      ...(fitDecision ? { fitDecision, predictedInput } : {}),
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
      const inFlightReadsThisTurn = new Map<
        string,
        Promise<{
          message: ToolResultMessage;
          outcome: ToolOutcome;
          sidecar?: ToolOutcomeSidecar;
        }>
      >();
      const executeOrReuseCall = async (
        call: ToolCall,
        callBudget: { remaining: number },
      ): Promise<{
        message: ToolResultMessage;
        outcome: ToolOutcome;
        sidecar?: ToolOutcomeSidecar;
      }> => {
        const readKey = compactionMode === "legacy" ? null : buildReadCallKey(call);
        if (readKey) {
          const cached = inRunReadCache.get(readKey);
          if (cached) {
            const visible = isRangeVisibleInMessages(
              messages,
              messageSidecars,
              cached.path,
              cached.startLine,
              cached.endLine,
            );
            if (!visible) {
              // Masked lines may be reintroduced from the approved in-run snapshot without hitting the gateway.
              const msg = makeCachedToolMessage(call, cached.text);
              return { message: msg, outcome: cached.outcome, sidecar: cached.sidecar };
            }
            const repeatKey = `${readKey}\0${cached.digest}`;
            const count = (repeatNoNewLinesCount.get(repeatKey) ?? 1) + 1;
            repeatNoNewLinesCount.set(repeatKey, count);
            if (count >= 4) {
              const rendered = renderToolOutcome(
                {
                  ok: false,
                  code: "invalid_arguments",
                  message:
                    "Repeated identical read yielded no new lines; inspect a narrower range or conclude.",
                  retryable: false,
                },
                TOOL_LIMITS.maxErrorBytes,
              );
              return {
                outcome: rendered.outcome,
                message: {
                  role: "toolResult",
                  toolCallId: call.id,
                  toolName: call.name,
                  content: [{ type: "text", text: rendered.text }],
                  isError: true,
                  timestamp: Date.now(),
                },
              };
            }
            const note =
              count === 3
                ? "Note: this exact range is already visible with no new lines. Request a narrower line range if you need different code."
                : undefined;
            const msg = makeCachedToolMessage(call, cached.text, note);
            return { message: msg, outcome: cached.outcome, sidecar: cached.sidecar };
          }
          const inFlight = inFlightReadsThisTurn.get(readKey);
          if (inFlight) {
            const firstExec = await inFlight;
            if (firstExec.outcome.ok) {
              const firstText = firstExec.message.content
                .filter((c) => c.type === "text")
                .map((c) => c.text)
                .join("\n");
              return {
                message: makeCachedToolMessage(call, firstText),
                outcome: firstExec.outcome,
                sidecar: firstExec.sidecar,
              };
            }
          }
        }

        const runPromise = executeToolCall({
          call,
          gateway: repoTools,
          allowlist: allowedTools,
          budget: callBudget,
          signal,
          trace,
          turn,
          runBudget,
          reserveMs,
        });
        if (readKey && !inFlightReadsThisTurn.has(readKey)) {
          inFlightReadsThisTurn.set(readKey, runPromise);
        }
        const exec = await runPromise;
        if (readKey && exec.outcome.ok && exec.outcome.data.kind === "read") {
          const text = exec.message.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
          const digest = createHash("sha256")
            .update(JSON.stringify(exec.outcome.data.rows), "utf8")
            .digest("hex")
            .slice(0, 16);
          if (inRunReadCache.size >= 64) {
            const oldest = inRunReadCache.keys().next().value;
            if (oldest !== undefined) inRunReadCache.delete(oldest);
          }
          inRunReadCache.set(readKey, {
            text,
            outcome: exec.outcome,
            sidecar: exec.sidecar,
            digest,
            path: exec.outcome.data.path,
            startLine: exec.outcome.data.startLine,
            endLine: exec.outcome.data.endLine,
          });
        }
        return exec;
      };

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
              batch.map(async (call) => {
                // Reserve slots in original call order before any async work runs.
                const admitted =
                  allowedTools.has(call.name) &&
                  !signal.aborted &&
                  runBudget.remainingMs() > reserveMs;
                const reserved = admitted && budget.remaining > 0;
                if (reserved) budget.remaining -= 1;
                const exec = await executeOrReuseCall(call, { remaining: reserved ? 1 : 0 });
                return { call, ...exec };
              }),
            )
          : [{ call: batch[0]!, ...(await executeOrReuseCall(batch[0]!, budget)) }];
        for (const { call, message, outcome, sidecar } of executions) {
          openQuestionRegistry?.recordToolOutcome({
            head: effectiveScope.headSha,
            outcome,
            callArgs:
              call.arguments && typeof call.arguments === "object"
                ? (call.arguments as Record<string, unknown>)
                : undefined,
          });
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
              compactUsage,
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
      compactUsage,
      toolEvidence,
      receipts,
      deliveredReadBlocks,
    };
  }

  throw new AppError("invalid_model_output", "model did not produce a complete response");
}
