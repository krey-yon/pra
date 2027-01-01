import type { Message } from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";
import {
  planDeterministicCompaction,
  type CompactionMode,
  type CompactionStats,
  type PinnedReference,
} from "./compaction-plan.ts";
import type { PromptSidecar, ToolOutcomeSidecar } from "./evidence-receipts.ts";
import {
  isCompactedToolOutput,
  readableToolText,
  renderCompactedToolOutput,
} from "./tools/render.ts";

type BudgetInput = {
  systemPrompt: string;
  messages: readonly Message[];
  tools?: readonly unknown[];
};

/**
 * UTF-8 bytes of the complete serialized Pi context. This is an application
 * byte ceiling; provider token accounting may differ.
 */
export function measureContextBytes(input: BudgetInput): number {
  return Buffer.byteLength(
    JSON.stringify({
      systemPrompt: input.systemPrompt,
      messages: input.messages,
      ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
    }),
    "utf8",
  );
}

function toolText(message: Message & { role: "toolResult" }): string {
  return message.content
    .filter((content) => content.type === "text")
    .map((content) => content.text)
    .join("\n");
}

function summarizeForBudget(text: string): string {
  const readable = readableToolText(text).replace(/\s+/g, " ").trim();
  return readable.length > 240 ? `${readable.slice(0, 237)}...` : readable;
}

function summarizeAt(messages: Message[], index: number): boolean {
  const message = messages[index]!;
  if (message.role !== "toolResult") return false;
  const text = toolText(message);
  if (text.length <= 320 || isCompactedToolOutput(text)) return false;
  const compacted = renderCompactedToolOutput(
    message.toolName,
    text,
    summarizeForBudget(text),
  );
  // Never grow a message while trying to shrink the context.
  if (compacted.length >= text.length) return false;
  messages[index] = {
    ...message,
    content: [{ type: "text", text: compacted }],
  };
  return true;
}

/**
 * Enforces the hard input ceiling immediately before a completion.
 *
 * Uses the deterministic Plan 04 compaction planner by default (deduplicating
 * identical reads, excerpting pinned references, masking older outputs with
 * reversible stubs, then dropping whole oldest groups if still over ceiling).
 * Pass `mode: "legacy"` for the previous 240-character preview rollback path.
 */
export function enforceContextBudget(
  input: BudgetInput & {
    maxInputBytes: number;
    mode?: CompactionMode;
    sidecars?: WeakMap<Message, PromptSidecar | ToolOutcomeSidecar>;
    pinnedRefs?: readonly PinnedReference[];
    workingTargetBytes?: number;
    softTargetRatio?: number;
  },
): {
  messages: Message[];
  summarized: number;
  dropped: number;
  updatedSidecars?: Map<Message, PromptSidecar | ToolOutcomeSidecar>;
  stats?: CompactionStats;
} {
  const messages = [...input.messages];
  const fits = () => measureContextBytes({ ...input, messages }) <= input.maxInputBytes;
  if (fits()) return { messages, summarized: 0, dropped: 0 };

  if ((input.mode ?? "deterministic") !== "legacy") {
    const plan = planDeterministicCompaction({
      systemPrompt: input.systemPrompt,
      messages: input.messages,
      tools: input.tools,
      sidecars: input.sidecars,
      maxInputBytes: input.maxInputBytes,
      workingTargetBytes: input.workingTargetBytes,
      softTargetRatio: input.softTargetRatio,
      pinnedRefs: input.pinnedRefs,
      forceHardCeiling: true,
    });
    return {
      messages: plan.messages,
      summarized: plan.stats.deduplicated + plan.stats.excerpted + plan.stats.masked,
      dropped: plan.stats.droppedMessages,
      ...(plan.updatedSidecars.size > 0 ? { updatedSidecars: plan.updatedSidecars } : {}),
      stats: plan.stats,
    };
  }

  let summarized = 0;
  const keepTail = 4;
  for (let index = 1; index < messages.length - keepTail; index++) {
    if (summarizeAt(messages, index)) {
      summarized++;
      if (fits()) return { messages, summarized, dropped: 0 };
    }
  }
  for (let index = Math.max(1, messages.length - keepTail); index < messages.length; index++) {
    if (summarizeAt(messages, index)) {
      summarized++;
      if (fits()) return { messages, summarized, dropped: 0 };
    }
  }

  let dropped = 0;
  let index = 1;
  while (index < messages.length) {
    const start = index;
    let end = index + 1;
    if (messages[start]!.role === "assistant") {
      while (end < messages.length && messages[end]!.role === "toolResult") end++;
    }
    // The group containing the latest message is never dropped.
    if (end >= messages.length) break;
    messages.splice(start, end - start);
    dropped += end - start;
    if (fits()) return { messages, summarized, dropped };
  }

  throw new AppError("model_context_limit", "review context exceeds selected model budget");
}
