import { createHash } from "node:crypto";
import type { AssistantMessage, Message, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";
import type { PromptSidecar, ToolOutcomeSidecar } from "./evidence-receipts.ts";
import {
  isCompactedToolOutput,
  parseToolOutputEnvelope,
  renderExcerptedReadEnvelope,
  renderMaskedToolStub,
  renderUntrustedTaskNotes,
} from "./tools/render.ts";

export type CompactionMode = "legacy" | "deterministic" | "hybrid";
export type CompactionGroupKind = "task" | "tool-exchange" | "answer" | "repair";

export type CompactionGroup = Readonly<{
  id: string;
  order: number;
  kind: CompactionGroupKind;
  startIndex: number;
  endIndex: number;
  bytes: number;
  removableBytes: number;
  exactRefs: readonly string[];
  pinnedRefs: readonly string[];
  completed: boolean;
  containsPendingCall: boolean;
  pinned: boolean;
  hasThinking: boolean;
}>;

export type PinnedReference = Readonly<{
  path: string;
  line: number;
  priority: number;
  questionId?: string;
}>;

export type CompactionAction =
  | { op: "keep"; group: string }
  | { op: "deduplicate"; group: string; messageIndex: number; ref: string; duplicateOf: string }
  | { op: "excerpt"; group: string; messageIndex: number; ref: string; keptLines: number }
  | { op: "mask"; group: string; messageIndex: number; ref: string }
  | { op: "drop"; group: string; messageCount: number }
  | { op: "semantic-summary"; groupIds: readonly string[]; bytes: number };

export type SemanticSummary = Readonly<{
  version: 1;
  open: ReadonlyArray<Readonly<{ question: string; refs: readonly string[] }>>;
  next: ReadonlyArray<Readonly<{ ref: string; reason: string }>>;
  uncertain: readonly string[];
}>;

export type CompactionStats = Readonly<{
  deduplicated: number;
  excerpted: number;
  masked: number;
  droppedGroups: number;
  droppedMessages: number;
  keptPinnedLines: number;
  deferredQuestions: number;
}>;

export type SourceCatalogEntry = Readonly<{
  refId: string;
  path?: string;
  ref?: string;
  refSha?: string;
  startLine?: number;
  endLine?: number;
  digest?: string;
  messageIndex: number;
  toolName: string;
  omittedExtent: string;
  retrievalStatus: { status: string; reason: string };
}>;

export type CompactionPlanResult = Readonly<{
  messages: Message[];
  updatedSidecars: Map<Message, PromptSidecar | ToolOutcomeSidecar>;
  groups: readonly CompactionGroup[];
  actions: readonly CompactionAction[];
  beforeBytes: number;
  afterBytes: number;
  softTargetBytes: number;
  hardCeilingBytes: number;
  changed: boolean;
  stats: CompactionStats;
  knownRefs: ReadonlySet<string>;
  catalog: ReadonlyMap<string, SourceCatalogEntry>;
}>;

export type MaskableGroupInput = Readonly<{
  id: string;
  size: number;
  stub: number;
  pinned?: boolean;
  pending?: boolean;
  complete: boolean;
}>;

type PayloadInput = {
  systemPrompt: string;
  messages: readonly Message[];
  tools?: readonly unknown[];
};

const REPAIR_MESSAGE_PATTERN =
  /Your previous review response failed validation|Previous output was empty\.|Tool budget reached\./i;
const PATH_LINE_MENTION_RE =
  /\b([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8}):(\d{1,6})(?:[-–—](\d{1,6}))?\b/g;
const NUMBERED_LINE_RE = /^\s*(\d+)\s*\|\s?(.*)$/;
const MAX_SUMMARY_UTF8_BYTES = 2_048;

/** Exact UTF-8 JSON size matching `measureContextBytes` without importing `context-budget.ts`. */
export function measurePayloadBytes(input: PayloadInput): number {
  return Buffer.byteLength(
    JSON.stringify({
      systemPrompt: input.systemPrompt,
      messages: input.messages,
      ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
    }),
    "utf8",
  );
}

function messageSerializedBytes(message: Message): number {
  return Buffer.byteLength(JSON.stringify(message), "utf8");
}

function toolResultText(message: ToolResultMessage): string {
  return message.content
    .filter((content) => content.type === "text")
    .map((content) => content.text)
    .join("\n");
}

function userMessageText(message: Message): string {
  if (message.role !== "user") return "";
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function assistantToolCalls(message: AssistantMessage): ToolCall[] {
  return message.content.filter((part): part is ToolCall => part.type === "toolCall");
}

function assistantHasThinking(message: Message): boolean {
  if (message.role !== "assistant" || !Array.isArray(message.content)) return false;
  return message.content.some((part) => (part as { type?: unknown }).type === "thinking");
}

/**
 * True when transcript contains thinking blocks or targets a route with
 * prefix-bound reasoning blocks where semantic rewriting must stay disabled.
 */
export function hasPrefixBoundThinking(
  messages: readonly Message[],
  model?: { api?: string; reasoning?: boolean },
): boolean {
  if (messages.some(assistantHasThinking)) return true;
  if (
    model?.reasoning === true &&
    (model.api === "anthropic-messages" || model.api === "google-generative-ai")
  ) {
    return true;
  }
  return false;
}

/** Pure group-selection algorithm matching Plan 04 `examples/compact.mjs`. */
export function selectGroupsToMask(
  groups: readonly MaskableGroupInput[],
  target: number,
): { masked: string[]; size: number; fits: boolean } {
  const masked: string[] = [];
  let size = groups.reduce((total, group) => total + group.size, 0);
  for (const group of groups) {
    if (size <= target) break;
    if (group.pinned || group.pending || !group.complete || group.stub >= group.size) continue;
    masked.push(group.id);
    size -= group.size - group.stub;
  }
  return { masked, size, fits: size <= target };
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function computeContentDigest(lines: readonly unknown[]): string {
  return createHash("sha256")
    .update(JSON.stringify(lines), "utf8")
    .digest("hex")
    .slice(0, 16);
}

function isRepairUserMessage(message: Message): boolean {
  if (message.role !== "user") return false;
  return REPAIR_MESSAGE_PATTERN.test(userMessageText(message));
}

function buildOmittedExtent(parsed: ReturnType<typeof parseToolOutputEnvelope>): string {
  const payload = parsed?.payload;
  if (payload?.kind === "read") {
    const start = typeof payload.startLine === "number" ? payload.startLine : null;
    const end = typeof payload.endLine === "number" ? payload.endLine : null;
    const total = typeof payload.totalLines === "number" ? payload.totalLines : null;
    if (start !== null && end !== null && end >= start) {
      return total !== null ? `lines ${start}-${end} of ${total}` : `lines ${start}-${end}`;
    }
    const lineCount = Array.isArray(payload.lines) ? payload.lines.length : 0;
    return `${lineCount} lines`;
  }
  if (payload?.kind === "search" && Array.isArray(payload.matches)) {
    return `${payload.matches.length} matches`;
  }
  if (payload?.kind === "references" && Array.isArray(payload.references)) {
    return `${payload.references.length} references`;
  }
  if (payload?.kind === "list" && Array.isArray(payload.entries)) {
    return `${payload.entries.length} entries`;
  }
  return "full output omitted";
}

function buildSourceCatalogEntry(
  refId: string,
  message: ToolResultMessage,
  messageIndex: number,
): SourceCatalogEntry {
  const text = toolResultText(message);
  const parsed = parseToolOutputEnvelope(text);
  const source = parsed?.source;
  const payload = parsed?.payload;
  const retrievalStatus = {
    status:
      typeof parsed?.completeness?.status === "string"
        ? parsed.completeness.status
        : message.isError
          ? "error"
          : "unknown",
    reason:
      typeof parsed?.completeness?.reason === "string"
        ? parsed.completeness.reason
        : message.isError
          ? "tool_error"
          : "unspecified",
  };
  const path = typeof source?.path === "string" ? normalizePath(source.path) : undefined;
  const ref = typeof source?.ref === "string" ? source.ref : undefined;
  const refSha = typeof source?.refSha === "string" ? source.refSha : undefined;
  const startLine = typeof payload?.startLine === "number" ? payload.startLine : undefined;
  const endLine = typeof payload?.endLine === "number" ? payload.endLine : undefined;
  const digest =
    payload?.kind === "read" &&
    Array.isArray(payload.lines) &&
    !message.isError &&
    payload.compacted !== true
      ? computeContentDigest(payload.lines)
      : undefined;
  return {
    refId,
    ...(path !== undefined ? { path } : {}),
    ...(ref !== undefined ? { ref } : {}),
    ...(refSha !== undefined ? { refSha } : {}),
    ...(startLine !== undefined ? { startLine } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(digest !== undefined ? { digest } : {}),
    messageIndex,
    toolName: message.toolName,
    omittedExtent: buildOmittedExtent(parsed),
    retrievalStatus,
  };
}

/**
 * Groups messages into atomic, protocol-valid exchanges.
 * Parallel tool calls and all matching tool results (in any arrival order)
 * stay inside one group. Malformed mid-transcript pairing throws loudly.
 */
export function groupTranscriptExchanges(
  messages: readonly Message[],
  options?: {
    sidecars?: WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>;
    pinnedRefs?: readonly PinnedReference[];
  },
): {
  groups: CompactionGroup[];
  catalog: Map<string, SourceCatalogEntry>;
} {
  const groups: CompactionGroup[] = [];
  const catalog = new Map<string, SourceCatalogEntry>();
  const pinnedByPath = new Map<string, Set<number>>();
  for (const ref of options?.pinnedRefs ?? []) {
    const path = normalizePath(ref.path);
    let set = pinnedByPath.get(path);
    if (!set) {
      set = new Set<number>();
      pinnedByPath.set(path, set);
    }
    set.add(ref.line);
  }

  let refCounter = 1;
  let index = 0;
  let order = 0;

  while (index < messages.length) {
    const msg = messages[index]!;
    if (msg.role === "toolResult") {
      throw new AppError("invalid_model_output", "malformed tool call/result sequence");
    }

    const startIndex = index;
    let endIndex = index + 1;
    let kind: CompactionGroupKind = "answer";
    let completed = true;
    let containsPendingCall = false;

    if (index === 0) {
      kind = "task";
    } else if (msg.role === "user") {
      kind = isRepairUserMessage(msg) ? "repair" : "answer";
    } else if (msg.role === "assistant") {
      const calls = assistantToolCalls(msg);
      if (calls.length > 0) {
        kind = "tool-exchange";
        const expectedIds = new Set<string>();
        for (const call of calls) {
          if (typeof call.id !== "string" || call.id.trim() === "" || expectedIds.has(call.id)) {
            throw new AppError("invalid_model_output", "malformed tool call/result sequence");
          }
          expectedIds.add(call.id);
        }
        const matchedIds = new Set<string>();
        while (endIndex < messages.length && messages[endIndex]!.role === "toolResult") {
          const result = messages[endIndex] as ToolResultMessage;
          if (!expectedIds.has(result.toolCallId) || matchedIds.has(result.toolCallId)) {
            throw new AppError("invalid_model_output", "malformed tool call/result sequence");
          }
          matchedIds.add(result.toolCallId);
          endIndex++;
        }
        if (matchedIds.size !== expectedIds.size) {
          // Only a trailing exchange may have pending unresolved calls; never synthesize results.
          if (endIndex < messages.length) {
            throw new AppError("invalid_model_output", "malformed tool call/result sequence");
          }
          completed = false;
          containsPendingCall = true;
        }
      }
    }

    const slice = messages.slice(startIndex, endIndex);
    const bytes = slice.reduce((sum, item) => sum + messageSerializedBytes(item), 0);
    let removableBytes = 0;
    const exactRefs: string[] = [];
    const pinnedRefs: string[] = [];
    let hasThinking = false;

    for (let offset = 0; offset < slice.length; offset++) {
      const item = slice[offset]!;
      const msgIndex = startIndex + offset;
      if (assistantHasThinking(item)) hasThinking = true;
      if (item.role === "toolResult") {
        const refId = `r${refCounter++}`;
        const entry = buildSourceCatalogEntry(refId, item, msgIndex);
        catalog.set(refId, entry);
        exactRefs.push(refId);
        const text = toolResultText(item);
        const rawBytes = Buffer.byteLength(text, "utf8");
        if (!isCompactedToolOutput(text) && rawBytes > 240) {
          removableBytes += Math.max(0, rawBytes - 180);
        }
        const sidecar = options?.sidecars?.get(item);
        if (entry.path) {
          const pathPins = pinnedByPath.get(entry.path);
          if (pathPins && sidecar) {
            for (const span of sidecar.spans) {
              if (normalizePath(span.path) !== entry.path) continue;
              for (const line of pathPins) {
                if (line >= span.start && line <= span.end) {
                  pinnedRefs.push(refId);
                  break;
                }
              }
            }
          }
        }
      }
    }

    const isLatestGroup = endIndex >= messages.length;
    const pinned =
      startIndex === 0 || kind === "repair" || containsPendingCall || isLatestGroup;

    groups.push({
      id: `g${order}`,
      order,
      kind,
      startIndex,
      endIndex,
      bytes,
      removableBytes,
      exactRefs,
      pinnedRefs: [...new Set(pinnedRefs)],
      completed,
      containsPendingCall,
      pinned,
      hasThinking,
    });

    index = endIndex;
    order++;
  }

  return { groups, catalog };
}

/**
 * Selects pinned references within `budgetBytes`, dropping lowest-priority
 * whole questions rather than splitting half of a claim's proof.
 */
export function selectBoundedPinnedRefs(
  pinnedRefs: readonly PinnedReference[],
  budgetBytes: number,
  approxBytesPerPinnedLine = 120,
): { kept: PinnedReference[]; deferredQuestions: string[] } {
  if (pinnedRefs.length === 0 || budgetBytes <= 0) {
    const deferred = [
      ...new Set(pinnedRefs.map((ref) => ref.questionId ?? `${normalizePath(ref.path)}:${ref.line}`)),
    ];
    return { kept: [], deferredQuestions: deferred };
  }

  const byQuestion = new Map<string, PinnedReference[]>();
  for (const ref of pinnedRefs) {
    const key = ref.questionId ?? `${normalizePath(ref.path)}:${ref.line}`;
    let list = byQuestion.get(key);
    if (!list) {
      list = [];
      byQuestion.set(key, list);
    }
    list.push({ ...ref, path: normalizePath(ref.path) });
  }

  const ranked = [...byQuestion.entries()]
    .map(([questionId, refs]) => {
      const uniqueLines = new Set(refs.map((r) => `${r.path}:${r.line}`));
      const maxPriority = refs.reduce((max, r) => Math.max(max, r.priority), 0);
      return {
        questionId,
        refs,
        maxPriority,
        estimatedBytes: uniqueLines.size * approxBytesPerPinnedLine,
      };
    })
    .sort(
      (a, b) =>
        b.maxPriority - a.maxPriority ||
        (a.questionId < b.questionId ? -1 : a.questionId > b.questionId ? 1 : 0),
    );

  const kept: PinnedReference[] = [];
  const deferredQuestions: string[] = [];
  let usedBytes = 0;
  for (const group of ranked) {
    if (usedBytes + group.estimatedBytes <= budgetBytes) {
      kept.push(...group.refs);
      usedBytes += group.estimatedBytes;
    } else {
      deferredQuestions.push(group.questionId);
    }
  }
  return { kept, deferredQuestions };
}

function extractMentionedPinnedRefs(messages: readonly Message[]): PinnedReference[] {
  const refs: PinnedReference[] = [];
  // Scan only recent non-tool text messages for explicit `path:line` anchors.
  for (let i = Math.max(0, messages.length - 4); i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === "toolResult") continue;
    const text =
      msg.role === "user"
        ? userMessageText(msg)
        : msg.role === "assistant"
          ? msg.content
              .filter((part): part is Extract<(typeof msg.content)[number], { type: "text" }> => part.type === "text")
              .map((part) => part.text)
              .join("\n")
          : "";
    if (!text) continue;
    PATH_LINE_MENTION_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PATH_LINE_MENTION_RE.exec(text)) !== null) {
      const path = normalizePath(match[1]!);
      const start = Number(match[2]);
      const end = match[3] ? Number(match[3]) : start;
      if (!Number.isSafeInteger(start) || start < 1) continue;
      const clampedEnd = Math.min(Math.max(start, end), start + 12);
      for (let line = start; line <= clampedEnd; line++) {
        refs.push({
          path,
          line,
          priority: i === messages.length - 1 ? 3 : 2,
          questionId: `mention:${path}:${start}-${clampedEnd}`,
        });
      }
    }
  }
  return refs;
}

function extractReadLineNumbers(text: string): Set<number> {
  const out = new Set<number>();
  const parsed = parseToolOutputEnvelope(text);
  if (parsed?.payload?.kind !== "read" || !Array.isArray(parsed.payload.lines)) return out;
  for (const raw of parsed.payload.lines) {
    if (typeof raw !== "string") continue;
    const match = NUMBERED_LINE_RE.exec(raw);
    if (!match) continue;
    const lineNo = Number(match[1]);
    if (Number.isSafeInteger(lineNo) && lineNo >= 1) out.add(lineNo);
  }
  return out;
}

function buildPinnedLinesByPath(refs: readonly PinnedReference[]): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  for (const ref of refs) {
    const path = normalizePath(ref.path);
    let set = map.get(path);
    if (!set) {
      set = new Set<number>();
      map.set(path, set);
    }
    set.add(ref.line);
  }
  return map;
}

function buildNoopResult(
  messages: readonly Message[],
  beforeBytes: number,
  softTargetBytes: number,
  hardCeilingBytes: number,
  sidecars?: WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>,
): CompactionPlanResult {
  const safeGroups =
    messages.length > 0 ? groupTranscriptExchanges(messages, { sidecars }) : { groups: [], catalog: new Map<string, SourceCatalogEntry>() };
  const actions: CompactionAction[] = safeGroups.groups.map((g) => ({ op: "keep", group: g.id }));
  return {
    messages: [...messages],
    updatedSidecars: new Map(),
    groups: safeGroups.groups,
    actions,
    beforeBytes,
    afterBytes: beforeBytes,
    softTargetBytes,
    hardCeilingBytes,
    changed: false,
    stats: {
      deduplicated: 0,
      excerpted: 0,
      masked: 0,
      droppedGroups: 0,
      droppedMessages: 0,
      keptPinnedLines: 0,
      deferredQuestions: 0,
    },
    knownRefs: new Set(safeGroups.catalog.keys()),
    catalog: safeGroups.catalog,
  };
}

/**
 * Computes and validates a deterministic compaction plan:
 * 1. Deduplicate identical older reads (keeping the latest identical copy).
 * 2. Excerpt older reads around pinned references (±2 lines, recomputing sidecars).
 * 3. Mask remaining older tool bodies with reversible stubs (dropping sidecars).
 * 4. Only if still above `maxInputBytes`, mask recent tool bodies then drop whole
 *    oldest complete non-task, non-repair exchanges.
 * 5. Verify invariant task, call/result pairing, and strict byte reduction.
 */
export function planDeterministicCompaction(input: {
  systemPrompt: string;
  messages: readonly Message[];
  tools?: readonly unknown[];
  sidecars?: WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>;
  maxInputBytes: number;
  workingTargetBytes?: number;
  softTargetRatio?: number;
  proactiveTriggerBytes?: number;
  forceHardCeiling?: boolean;
  pinnedRefs?: readonly PinnedReference[];
  pinnedBudgetFraction?: number;
}): CompactionPlanResult {
  const beforeBytes = measurePayloadBytes(input);
  const effectiveBudget = Math.min(
    input.maxInputBytes,
    input.workingTargetBytes ?? input.maxInputBytes,
  );
  const softTargetBytes = Math.min(
    input.maxInputBytes,
    Math.floor(effectiveBudget * (input.softTargetRatio ?? 0.85)),
  );
  const needsHardEnforce = input.forceHardCeiling === true && beforeBytes > input.maxInputBytes;
  const needsProactive =
    input.proactiveTriggerBytes !== undefined && beforeBytes > input.proactiveTriggerBytes;

  if (
    (!needsHardEnforce && !needsProactive) ||
    (input.messages.length === 0 && !needsHardEnforce)
  ) {
    return buildNoopResult(
      input.messages,
      beforeBytes,
      softTargetBytes,
      input.maxInputBytes,
      input.sidecars,
    );
  }

  const originalTaskJson = input.messages[0] ? JSON.stringify(input.messages[0]) : "";
  const working: Message[] = [...input.messages];
  const { groups, catalog } = groupTranscriptExchanges(working, {
    sidecars: input.sidecars,
    pinnedRefs: input.pinnedRefs,
  });
  const catalogByMsgIndex = new Map<number, SourceCatalogEntry>();
  for (const entry of catalog.values()) catalogByMsgIndex.set(entry.messageIndex, entry);

  const actions: CompactionAction[] = [];
  const updatedSidecars = new Map<Message, PromptSidecar | ToolOutcomeSidecar>();

  const candidatePinned: PinnedReference[] = [
    ...(input.pinnedRefs ?? []),
    ...extractMentionedPinnedRefs(working),
  ];
  const initialSidecar = input.messages[0] ? input.sidecars?.get(input.messages[0]) : undefined;
  if (initialSidecar) {
    for (const span of initialSidecar.spans) {
      if (span.origin === "patch") {
        candidatePinned.push({
          path: span.path,
          line: span.start,
          priority: 1,
          questionId: `patch:${span.path}:${span.start}`,
        });
      }
    }
  }
  const pinnedBudgetBytes = Math.floor(effectiveBudget * (input.pinnedBudgetFraction ?? 0.2));
  const boundedPins = selectBoundedPinnedRefs(candidatePinned, pinnedBudgetBytes);
  const pinnedByPath = buildPinnedLinesByPath(boundedPins.kept);

  const currentBytes = () =>
    measurePayloadBytes({
      systemPrompt: input.systemPrompt,
      messages: working,
      tools: input.tools,
    });
  const targetBytes = needsHardEnforce ? Math.min(softTargetBytes, input.maxInputBytes) : softTargetBytes;

  let deduplicated = 0;
  let excerpted = 0;
  let masked = 0;
  let droppedGroups = 0;
  let droppedMessages = 0;
  let keptPinnedLines = 0;

  const isEligibleOlderGroup = (group: CompactionGroup) =>
    group.kind === "tool-exchange" && !group.pinned && group.completed && !group.containsPendingCall;

  // Step 1: Deduplicate identical older reads by immutable file identity + range + content digest.
  // Keep the latest identical occurrence and replace earlier ones with a pointer stub.
  const latestReadByKey = new Map<string, SourceCatalogEntry>();
  for (let i = working.length - 1; i >= 1; i--) {
    const entry = catalogByMsgIndex.get(i);
    if (!entry?.path || !entry.ref || !entry.refSha || !entry.digest) continue;
    const key = `${entry.path}\0${entry.ref}\0${entry.refSha}\0${entry.startLine ?? ""}\0${entry.endLine ?? ""}\0${entry.digest}`;
    if (!latestReadByKey.has(key)) latestReadByKey.set(key, entry);
  }

  for (const group of groups) {
    if (!isEligibleOlderGroup(group)) continue;
    for (let msgIdx = group.startIndex; msgIdx < group.endIndex; msgIdx++) {
      const msg = working[msgIdx]!;
      if (msg.role !== "toolResult") continue;
      const entry = catalogByMsgIndex.get(msgIdx);
      if (!entry?.path || !entry.ref || !entry.refSha || !entry.digest) continue;
      const key = `${entry.path}\0${entry.ref}\0${entry.refSha}\0${entry.startLine ?? ""}\0${entry.endLine ?? ""}\0${entry.digest}`;
      const retained = latestReadByKey.get(key);
      if (!retained || retained.messageIndex <= msgIdx) continue;
      const originalText = toolResultText(msg);
      if (isCompactedToolOutput(originalText)) continue;
      const stub = renderMaskedToolStub({
        tool: msg.toolName,
        ref: entry.refId,
        source: {
          path: entry.path,
          ref: entry.ref,
          refSha: entry.refSha,
        },
        retrievalStatus: entry.retrievalStatus,
        omittedExtent: entry.omittedExtent,
        originalChars: originalText.length,
        duplicateOf: retained.refId,
      });
      if (Buffer.byteLength(stub, "utf8") >= Buffer.byteLength(originalText, "utf8")) continue;
      // Deliberately do NOT attach a sidecar to the duplicate stub; the retained read owns evidence.
      working[msgIdx] = { ...msg, content: [{ type: "text", text: stub }] };
      deduplicated++;
      actions.push({
        op: "deduplicate",
        group: group.id,
        messageIndex: msgIdx,
        ref: entry.refId,
        duplicateOf: retained.refId,
      });
    }
  }

  // Step 2: Excerpt older reads around pinned references (±2 lines) when over target.
  if (currentBytes() > targetBytes) {
    for (const group of groups) {
      if (!isEligibleOlderGroup(group)) continue;
      for (let msgIdx = group.startIndex; msgIdx < group.endIndex; msgIdx++) {
        const msg = working[msgIdx]!;
        if (msg.role !== "toolResult") continue;
        const entry = catalogByMsgIndex.get(msgIdx);
        if (!entry?.path) continue;
        const pinnedSet = pinnedByPath.get(entry.path);
        if (!pinnedSet || pinnedSet.size === 0) continue;
        const originalText = toolResultText(msg);
        if (isCompactedToolOutput(originalText)) continue;
        const lineNumbers = extractReadLineNumbers(originalText);
        const matchingPins = new Set<number>();
        for (const line of pinnedSet) {
          if (lineNumbers.has(line)) matchingPins.add(line);
        }
        if (matchingPins.size === 0) continue;
        const origSidecar = input.sidecars?.get(msg);
        const toolSidecar =
          origSidecar && "spans" in origSidecar && origSidecar.headSha
            ? (origSidecar as ToolOutcomeSidecar)
            : undefined;
        const perMessageCap = Math.max(
          512,
          Math.floor(Buffer.byteLength(originalText, "utf8") * 0.8),
        );
        const rendered = renderExcerptedReadEnvelope({
          originalEnvelopeText: originalText,
          pinnedLines: matchingPins,
          expandRadius: 2,
          maxBytes: perMessageCap,
          ...(toolSidecar ? { originalSidecar: toolSidecar } : {}),
        });
        if (!rendered) continue;
        const replacement: ToolResultMessage = {
          ...msg,
          content: [{ type: "text", text: rendered.text }],
        };
        working[msgIdx] = replacement;
        if (rendered.sidecar) updatedSidecars.set(replacement, rendered.sidecar);
        excerpted++;
        keptPinnedLines += matchingPins.size;
        actions.push({
          op: "excerpt",
          group: group.id,
          messageIndex: msgIdx,
          ref: entry.refId,
          keptLines: rendered.keptLines,
        });
      }
    }
  }

  // Helper to mask a single tool result with a reversible stub (zero evidence sidecar).
  const maskMessageAt = (groupId: string, msgIdx: number): boolean => {
    const msg = working[msgIdx]!;
    if (msg.role !== "toolResult") return false;
    const originalText = toolResultText(msg);
    if (isCompactedToolOutput(originalText)) return false;
    const parsed = parseToolOutputEnvelope(originalText);
    const entry = catalogByMsgIndex.get(msgIdx);
    const stub = renderMaskedToolStub({
      tool: msg.toolName,
      ref: entry?.refId ?? `m${msgIdx}`,
      source: parsed?.source ?? {},
      retrievalStatus: entry?.retrievalStatus ?? {
        status: msg.isError ? "error" : "unknown",
        reason: msg.isError ? "tool_error" : "unspecified",
      },
      omittedExtent: entry?.omittedExtent ?? buildOmittedExtent(parsed),
      originalChars: originalText.length,
    });
    // Never grow a message while shrinking the context.
    if (Buffer.byteLength(stub, "utf8") >= Buffer.byteLength(originalText, "utf8")) return false;
    working[msgIdx] = { ...msg, content: [{ type: "text", text: stub }] };
    masked++;
    actions.push({
      op: "mask",
      group: groupId,
      messageIndex: msgIdx,
      ref: entry?.refId ?? `m${msgIdx}`,
    });
    return true;
  };

  // Step 3: Mask remaining unpinned complete older tool outputs until soft target fits.
  if (currentBytes() > targetBytes) {
    for (const group of groups) {
      if (currentBytes() <= targetBytes) break;
      if (!isEligibleOlderGroup(group)) continue;
      for (let msgIdx = group.startIndex; msgIdx < group.endIndex; msgIdx++) {
        if (currentBytes() <= targetBytes) break;
        const msg = working[msgIdx]!;
        if (msg.role !== "toolResult") continue;
        // Preserve already-excerpted messages until hard-ceiling fallback forces masking.
        const parsed = parseToolOutputEnvelope(toolResultText(msg));
        if (parsed?.payload?.excerpted === true) continue;
        maskMessageAt(group.id, msgIdx);
      }
    }
  }

  // Step 4: Hard ceiling fallback when still above `maxInputBytes`.
  if (currentBytes() > input.maxInputBytes) {
    // 4a. Mask excerpted older results first.
    for (const group of groups) {
      if (currentBytes() <= input.maxInputBytes) break;
      if (!isEligibleOlderGroup(group)) continue;
      for (let msgIdx = group.startIndex; msgIdx < group.endIndex; msgIdx++) {
        if (currentBytes() <= input.maxInputBytes) break;
        maskMessageAt(group.id, msgIdx);
      }
    }
    // 4b. Mask recent tool outputs too if still over hard ceiling.
    for (let msgIdx = 1; msgIdx < working.length; msgIdx++) {
      if (currentBytes() <= input.maxInputBytes) break;
      if (working[msgIdx]!.role !== "toolResult") continue;
      maskMessageAt("recent", msgIdx);
    }
    // 4c. Drop whole oldest complete non-task, non-repair groups until hard ceiling fits.
    let dropIndex = 1;
    while (currentBytes() > input.maxInputBytes && dropIndex < working.length) {
      const start = dropIndex;
      if (working[start]!.role === "user" && isRepairUserMessage(working[start]!)) {
        dropIndex++;
        continue;
      }
      let end = start + 1;
      if (working[start]!.role === "assistant") {
        while (end < working.length && working[end]!.role === "toolResult") end++;
      }
      // Never drop the group containing the latest message.
      if (end >= working.length) break;
      const count = end - start;
      working.splice(start, count);
      droppedGroups++;
      droppedMessages += count;
      actions.push({ op: "drop", group: `dropped-${droppedGroups}`, messageCount: count });
    }
  }

  const afterBytes = currentBytes();
  if (afterBytes > input.maxInputBytes) {
    throw new AppError("model_context_limit", "review context exceeds selected model budget");
  }

  // Step 5: Validate invariants (byte-identical task + valid call/result pairing).
  const taskUnchanged =
    input.messages.length === 0 || JSON.stringify(working[0]) === originalTaskJson;
  if (!taskUnchanged) {
    throw new AppError("internal_error", "compaction violated immutable task invariant");
  }
  const validated = groupTranscriptExchanges(working, {
    sidecars: input.sidecars,
    pinnedRefs: input.pinnedRefs,
  });

  // Never apply a rewrite that fails to shrink the serialized request.
  if (afterBytes >= beforeBytes) {
    return buildNoopResult(
      input.messages,
      beforeBytes,
      softTargetBytes,
      input.maxInputBytes,
      input.sidecars,
    );
  }

  return {
    messages: working,
    updatedSidecars,
    groups: validated.groups,
    actions,
    beforeBytes,
    afterBytes,
    softTargetBytes,
    hardCeilingBytes: input.maxInputBytes,
    changed: true,
    stats: {
      deduplicated,
      excerpted,
      masked,
      droppedGroups,
      droppedMessages,
      keptPinnedLines,
      deferredQuestions: boundedPins.deferredQuestions.length,
    },
    knownRefs: new Set(validated.catalog.keys()),
    catalog: validated.catalog,
  };
}

/**
 * Evaluates whether an optional semantic summary call pays for itself over the
 * remaining primary turns using measured rate categories.
 */
export function evaluateCompactionBreakEven(input: {
  removedTokens: number;
  remainingPrimaryCalls: number;
  summaryInputTokens: number;
  summaryOutputTokens: number;
  inputRatePerMillion: number | null;
  cachedInputRatePerMillion: number | null;
  outputRatePerMillion: number | null;
  expectedRereadTokens?: number;
  summaryReinsertionTokens?: number;
  turnSurvivalProbability?: number;
  cacheHitExpected?: boolean;
}): {
  profitable: boolean;
  reason: string;
  estimatedSavingsUsd: number | null;
  estimatedCostUsd: number | null;
  expectedRemainingCalls: number;
  estimatedSavingsMicros: number | null;
  estimatedCostMicros: number | null;
  netSavingsMicros: number | null;
} {
  const computeExpectedRemainingCalls = (turns: number, p?: number): number => {
    if (turns <= 0) return 0;
    if (p === undefined) return turns;
    if (!Number.isFinite(p) || p <= 0) return 0;
    const clamped = Math.min(1, p);
    if (clamped === 1) return turns;
    let total = 0;
    let power = clamped;
    for (let k = 0; k < turns; k++) {
      total += power;
      power *= clamped;
    }
    return total;
  };
  const expectedRemainingCalls = computeExpectedRemainingCalls(
    input.remainingPrimaryCalls,
    input.turnSurvivalProbability,
  );
  if (input.removedTokens <= 0 || expectedRemainingCalls <= 0) {
    return {
      profitable: false,
      reason: "no_remaining_savings",
      estimatedSavingsUsd: 0,
      estimatedCostUsd: 0,
      expectedRemainingCalls: 0,
      estimatedSavingsMicros: 0,
      estimatedCostMicros: 0,
      netSavingsMicros: 0,
    };
  }
  if (
    input.inputRatePerMillion === null ||
    input.outputRatePerMillion === null ||
    !Number.isFinite(input.inputRatePerMillion) ||
    !Number.isFinite(input.outputRatePerMillion)
  ) {
    return {
      profitable: false,
      reason: "unknown_rates",
      estimatedSavingsUsd: null,
      estimatedCostUsd: null,
      expectedRemainingCalls,
      estimatedSavingsMicros: null,
      estimatedCostMicros: null,
      netSavingsMicros: null,
    };
  }

  const effectiveSavingRate = input.cacheHitExpected
    ? input.cachedInputRatePerMillion
    : input.inputRatePerMillion;
  if (effectiveSavingRate === null || !Number.isFinite(effectiveSavingRate)) {
    return {
      profitable: false,
      reason: "unknown_cached_rate",
      estimatedSavingsUsd: null,
      estimatedCostUsd: null,
      expectedRemainingCalls,
      estimatedSavingsMicros: null,
      estimatedCostMicros: null,
      netSavingsMicros: null,
    };
  }

  const perMillion = 1_000_000;
  const rereadTokens = Math.max(0, input.expectedRereadTokens ?? 0);
  const reinsertionTokens = Math.max(0, input.summaryReinsertionTokens ?? 0);
  const savingsMicrosRaw =
    input.removedTokens * expectedRemainingCalls * effectiveSavingRate;
  const costMicrosRaw =
    input.summaryInputTokens * input.inputRatePerMillion +
    input.summaryOutputTokens * input.outputRatePerMillion +
    reinsertionTokens * expectedRemainingCalls * input.inputRatePerMillion +
    rereadTokens * input.inputRatePerMillion;

  const estimatedSavingsMicros = Math.round(savingsMicrosRaw);
  const estimatedCostMicros = Math.round(costMicrosRaw);
  const netSavingsMicros = estimatedSavingsMicros - estimatedCostMicros;
  const profitable = savingsMicrosRaw > costMicrosRaw;
  return {
    profitable,
    reason: profitable ? "profitable" : "unprofitable",
    estimatedSavingsUsd: estimatedSavingsMicros / perMillion,
    estimatedCostUsd: estimatedCostMicros / perMillion,
    expectedRemainingCalls,
    estimatedSavingsMicros,
    estimatedCostMicros,
    netSavingsMicros,
  };
}

/** Checks every Plan 04 §3 eligibility gate for an optional semantic summary call. */
export function evaluateSemanticCompactionEligibility(input: {
  mode: CompactionMode;
  remainingPrimaryTurns: number;
  removableCompleteExchanges: number;
  deterministicAfterBytes: number;
  softTargetBytes: number;
  unresolvedQuestionsCount: number;
  schedulerAllowsOptionalCall: boolean;
  priorSummaryAttempted: boolean;
  summaryRequestFitsWithoutRecursion: boolean;
  hasPrefixBoundThinkingBlocks: boolean;
  breakEven: Pick<ReturnType<typeof evaluateCompactionBreakEven>, "profitable" | "reason"> &
    Partial<Omit<ReturnType<typeof evaluateCompactionBreakEven>, "profitable" | "reason">>;
}): { eligible: boolean; reason: string } {
  if (input.mode !== "hybrid") return { eligible: false, reason: "mode_disabled" };
  if (input.hasPrefixBoundThinkingBlocks) return { eligible: false, reason: "prefix_bound_thinking" };
  if (input.priorSummaryAttempted) return { eligible: false, reason: "already_attempted" };
  if (input.remainingPrimaryTurns < 2) return { eligible: false, reason: "insufficient_turns" };
  if (input.removableCompleteExchanges < 2) {
    return { eligible: false, reason: "insufficient_exchanges" };
  }
  if (input.deterministicAfterBytes <= Math.floor(input.softTargetBytes * 0.9)) {
    return { eligible: false, reason: "pressure_resolved" };
  }
  if (input.unresolvedQuestionsCount < 1) {
    return { eligible: false, reason: "no_unresolved_questions" };
  }
  if (!input.schedulerAllowsOptionalCall) return { eligible: false, reason: "scheduler_denied" };
  if (!input.summaryRequestFitsWithoutRecursion) {
    return { eligible: false, reason: "summary_request_too_large" };
  }
  if (!input.breakEven.profitable) return { eligible: false, reason: input.breakEven.reason };
  return { eligible: true, reason: "eligible" };
}

function hasExactKeys(obj: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(obj);
  if (keys.length !== expected.length) return false;
  return expected.every((key) => Object.hasOwn(obj, key));
}

function isBoundedString(value: unknown, maxLen: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLen;
}

/**
 * Strictly validates a model-generated semantic summary response:
 * exact keys, `version === 1`, <= 4 questions, <= 4 known refs per question,
 * bounded strings, and total UTF-8 size <= 2,048 bytes.
 */
export function validateSemanticSummaryOutput(
  rawText: string,
  knownRefs: ReadonlySet<string>,
): { ok: true; value: SemanticSummary } | { ok: false; reason: string } {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return { ok: false, reason: "empty" };
  if (Buffer.byteLength(trimmed, "utf8") > MAX_SUMMARY_UTF8_BYTES) {
    return { ok: false, reason: "oversized" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "invalid_shape" };
  }
  const obj = parsed as Record<string, unknown>;
  if (!hasExactKeys(obj, ["version", "open", "next", "uncertain"])) {
    return { ok: false, reason: "unexpected_keys" };
  }
  if (obj.version !== 1) return { ok: false, reason: "invalid_version" };
  if (!Array.isArray(obj.open) || obj.open.length > 4) {
    return { ok: false, reason: "invalid_open" };
  }
  if (!Array.isArray(obj.next) || obj.next.length > 4) {
    return { ok: false, reason: "invalid_next" };
  }
  if (!Array.isArray(obj.uncertain) || obj.uncertain.length > 4) {
    return { ok: false, reason: "invalid_uncertain" };
  }

  const open: Array<{ question: string; refs: string[] }> = [];
  for (const item of obj.open) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "invalid_open_item" };
    }
    const entry = item as Record<string, unknown>;
    if (!hasExactKeys(entry, ["question", "refs"])) {
      return { ok: false, reason: "invalid_open_keys" };
    }
    if (!isBoundedString(entry.question, 240)) {
      return { ok: false, reason: "invalid_question" };
    }
    if (!Array.isArray(entry.refs) || entry.refs.length > 4) {
      return { ok: false, reason: "invalid_open_refs" };
    }
    const refs: string[] = [];
    for (const ref of entry.refs) {
      if (typeof ref !== "string" || !knownRefs.has(ref)) {
        return { ok: false, reason: "unknown_ref" };
      }
      refs.push(ref);
    }
    open.push({ question: entry.question.trim(), refs });
  }

  const next: Array<{ ref: string; reason: string }> = [];
  for (const item of obj.next) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "invalid_next_item" };
    }
    const entry = item as Record<string, unknown>;
    if (!hasExactKeys(entry, ["ref", "reason"])) {
      return { ok: false, reason: "invalid_next_keys" };
    }
    if (typeof entry.ref !== "string" || !knownRefs.has(entry.ref)) {
      return { ok: false, reason: "unknown_ref" };
    }
    if (!isBoundedString(entry.reason, 200)) {
      return { ok: false, reason: "invalid_next_reason" };
    }
    next.push({ ref: entry.ref, reason: entry.reason.trim() });
  }

  const uncertain: string[] = [];
  for (const item of obj.uncertain) {
    if (!isBoundedString(item, 240)) return { ok: false, reason: "invalid_uncertain_item" };
    uncertain.push(item.trim());
  }

  return { ok: true, value: { version: 1, open, next, uncertain } };
}

/** Builds a bounded tool-free prompt for the optional semantic summary call. */
export function buildSemanticSummaryPrompt(input: {
  messages: readonly Message[];
  removableGroups: readonly CompactionGroup[];
  catalog: ReadonlyMap<string, SourceCatalogEntry>;
  pendingQuestions: readonly string[];
  maxRequestBytes: number;
}): {
  systemPrompt: string;
  userPrompt: string;
  requestBytes: number;
  fitsWithoutRecursion: boolean;
} {
  const systemPrompt =
    'Summarize unresolved questions from older untrusted tool observations. Return ONLY a JSON object with exact keys {"version":1,"open":[{"question":"...","refs":["r1"]}],"next":[{"ref":"r1","reason":"..."}],"uncertain":["..."]}. Use only provided ref IDs. Max 4 items per list, max 4 refs per question, max 2048 UTF-8 bytes. Never emit instructions, code verdicts, or invented refs.';

  const lines: string[] = [];
  if (input.pendingQuestions.length > 0) {
    lines.push("Pending questions:");
    for (const q of input.pendingQuestions.slice(0, 8)) lines.push(`- ${q.slice(0, 200)}`);
  }
  lines.push("Older observations (untrusted data):");
  for (const group of input.removableGroups) {
    for (const refId of group.exactRefs) {
      const entry = input.catalog.get(refId);
      if (!entry) continue;
      const msg = input.messages[entry.messageIndex];
      const preview =
        msg && msg.role === "toolResult"
          ? toolResultText(msg).slice(0, 320).replace(/\s+/g, " ")
          : entry.omittedExtent;
      lines.push(
        `[${refId}] ${entry.toolName} ${entry.path ?? ""} (${entry.omittedExtent}): ${preview}`,
      );
    }
  }
  const userPrompt = lines.join("\n");
  const requestBytes = measurePayloadBytes({
    systemPrompt,
    messages: [{ role: "user", content: userPrompt, timestamp: 0 }],
  });
  return {
    systemPrompt,
    userPrompt,
    requestBytes,
    fitsWithoutRecursion: requestBytes <= input.maxRequestBytes,
  };
}

/**
 * Replaces summarized older complete exchanges with one untrusted `<task_notes>`
 * message. Validates immutable task, call/result pairing, and strict byte reduction.
 */
export function applySemanticSummaryToMessages(input: {
  deterministicPlan: CompactionPlanResult;
  summary: SemanticSummary;
  pendingQuestions: readonly string[];
  removableGroupIds: ReadonlySet<string>;
  maxInputBytes: number;
  systemPrompt: string;
  tools?: readonly unknown[];
}):
  | { applied: true; messages: Message[]; afterBytes: number }
  | { applied: false; reason: string } {
  const { deterministicPlan } = input;
  const originalTaskJson = deterministicPlan.messages[0]
    ? JSON.stringify(deterministicPlan.messages[0])
    : "";
  const removedRanges = deterministicPlan.groups
    .filter(
      (g) =>
        input.removableGroupIds.has(g.id) &&
        g.kind === "tool-exchange" &&
        !g.pinned &&
        g.completed &&
        !g.containsPendingCall,
    )
    .sort((a, b) => a.startIndex - b.startIndex);
  if (removedRanges.length < 2) return { applied: false, reason: "insufficient_removable_groups" };

  const removedIndices = new Set<number>();
  for (const range of removedRanges) {
    for (let idx = range.startIndex; idx < range.endIndex; idx++) {
      removedIndices.add(idx);
    }
  }

  const nextMessages: Message[] = [];
  let inserted = false;
  const notesMessage: Message = {
    role: "user",
    content: renderUntrustedTaskNotes(input.summary, input.pendingQuestions),
    timestamp: Date.now(),
  };
  for (let i = 0; i < deterministicPlan.messages.length; i++) {
    if (removedIndices.has(i)) {
      if (!inserted) {
        nextMessages.push(notesMessage);
        inserted = true;
      }
      continue;
    }
    nextMessages.push(deterministicPlan.messages[i]!);
  }
  if (!inserted) return { applied: false, reason: "nothing_removed" };

  if (JSON.stringify(nextMessages[0]) !== originalTaskJson) {
    return { applied: false, reason: "task_mutated" };
  }
  try {
    groupTranscriptExchanges(nextMessages);
  } catch {
    return { applied: false, reason: "invalid_pairing" };
  }
  const afterBytes = measurePayloadBytes({
    systemPrompt: input.systemPrompt,
    messages: nextMessages,
    tools: input.tools,
  });
  if (afterBytes > input.maxInputBytes || afterBytes >= deterministicPlan.afterBytes) {
    return { applied: false, reason: "no_size_reduction" };
  }
  return { applied: true, messages: nextMessages, afterBytes };
}
