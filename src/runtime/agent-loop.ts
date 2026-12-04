import {
  Type,
  type Api,
  type AssistantMessage,
  type CacheRetention,
  type Context,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type Tool,
  type ToolCall,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";
import { logError } from "../log/log.ts";
import type { ModelUsage, RepoToolGateway } from "../execution/contracts.ts";

export type CompleteFn = (
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions,
) => Promise<AssistantMessage>;

const repoToolSchemas: Tool[] = [
  {
    name: "read_file",
    description:
      "Read lines from a repository file at the PR head or base commit. Use to inspect full functions, types, guards, and callers outside diff hunks.",
    parameters: Type.Object({
      path: Type.String({ description: "Repository-relative file path" }),
      ref: Type.Optional(
        Type.Union([Type.Literal("head"), Type.Literal("base")], {
          description: "Commit ref to read from (default: head)",
        }),
      ),
      startLine: Type.Optional(
        Type.Integer({ minimum: 1, description: "1-based start line (default: 1)" }),
      ),
      endLine: Type.Optional(
        Type.Integer({ minimum: 1, description: "1-based inclusive end line (max 260 lines)" }),
      ),
    }),
  },
  {
    name: "search_code",
    description:
      "Search repository source code for a symbol, function name, import, or identifier to check callers and related usage.",
    parameters: Type.Object({
      query: Type.String({ description: "Identifier or short code string to search" }),
      pathPrefix: Type.Optional(
        Type.String({ description: "Optional directory prefix to narrow results" }),
      ),
    }),
  },
  {
    name: "list_directory",
    description: "List files and subdirectories at a repository path on head or base.",
    parameters: Type.Object({
      path: Type.String({ description: "Directory path (empty string for repo root)" }),
      ref: Type.Optional(
        Type.Union([Type.Literal("head"), Type.Literal("base")], {
          description: "Commit ref (default: head)",
        }),
      ),
    }),
  },
];

export function mergeUsage(
  existing: ModelUsage | null,
  result: AssistantMessage,
  provider: string,
  modelId: string,
): ModelUsage {
  const u = result.usage;
  const known = u !== undefined && u.input + u.output + u.cacheRead + u.cacheWrite > 0;
  const val = (n: unknown) =>
    known && typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  const next: ModelUsage = {
    provider,
    model: modelId,
    resolvedModel: result.responseModel ?? result.model,
    inputTokens: val(u?.input),
    outputTokens: val(u?.output),
    cacheReadTokens: val(u?.cacheRead),
    cacheWriteTokens: val(u?.cacheWrite),
  };
  if (!existing) return next;
  const sum = (a: number | null, b: number | null) =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  return {
    provider,
    model: modelId,
    resolvedModel: next.resolvedModel || existing.resolvedModel,
    inputTokens: sum(existing.inputTokens, next.inputTokens),
    outputTokens: sum(existing.outputTokens, next.outputTokens),
    cacheReadTokens: sum(existing.cacheReadTokens, next.cacheReadTokens),
    cacheWriteTokens: sum(existing.cacheWriteTokens, next.cacheWriteTokens),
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
const COMPACTED_PREFIX = "[Compacted earlier ";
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
    if (text.length > COMPACTABLE_MIN_CHARS && !text.startsWith(COMPACTED_PREFIX)) {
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
    if (text.length <= COMPACTABLE_MIN_CHARS || text.startsWith(COMPACTED_PREFIX)) {
      return msg;
    }
    const summary = summarizeToolOutput(text);
    const compacted: ToolResultMessage = {
      ...msg,
      content: [
        {
          type: "text",
          text: `${COMPACTED_PREFIX}${msg.toolName} output (${text.length} chars): ${summary}]`,
        },
      ],
    };
    return compacted;
  });
}

async function executeRepoTool(
  call: ToolCall,
  repoTools: RepoToolGateway,
  signal: AbortSignal,
): Promise<ToolResultMessage> {
  const args = (call.arguments ?? {}) as Record<string, unknown>;
  try {
    if (call.name === "read_file") {
      const filePath = typeof args.path === "string" ? args.path : "";
      const ref = args.ref === "base" ? "base" : "head";
      const startLine = typeof args.startLine === "number" ? args.startLine : 1;
      const endLine = typeof args.endLine === "number" ? args.endLine : undefined;
      if (!filePath) {
        return toolResult(call, "Missing required `path` argument.", true);
      }
      const res = await repoTools.readFile(filePath, ref, startLine, endLine, signal);
      if (!res) {
        return toolResult(call, `File unavailable or unreadable at ${ref}: ${filePath}`, true);
      }
      return toolResult(
        call,
        `File: ${res.path} (ref=${res.ref}, totalLines=${res.totalLines})\n${res.content}`,
        false,
      );
    }

    if (call.name === "search_code") {
      const query = typeof args.query === "string" ? args.query : "";
      const pathPrefix = typeof args.pathPrefix === "string" ? args.pathPrefix : undefined;
      if (!query.trim()) {
        return toolResult(call, "Missing required `query` argument.", true);
      }
      const matches = await repoTools.searchCode(query, pathPrefix, signal);
      if (matches.length === 0) {
        return toolResult(call, `No code matches found for "${query}".`, false);
      }
      const formatted = matches.map((m) => `- ${m.path}: ${m.fragment}`).join("\n");
      return toolResult(call, formatted, false);
    }

    if (call.name === "list_directory") {
      const dirPath = typeof args.path === "string" ? args.path : "";
      const ref = args.ref === "base" ? "base" : "head";
      const entries = await repoTools.listDirectory(dirPath, ref, signal);
      if (entries.length === 0) {
        return toolResult(call, `Directory empty or unavailable: ${dirPath || "/"}`, false);
      }
      const formatted = entries
        .map((e) => `${e.type === "dir" ? "[dir]" : "[file]"} ${e.path}`)
        .join("\n");
      return toolResult(call, formatted, false);
    }

    return toolResult(call, `Unknown tool: ${call.name}`, true);
  } catch {
    return toolResult(call, `Tool execution failed for ${call.name}.`, true);
  }
}

function toolResult(call: ToolCall, text: string, isError: boolean): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
  };
}

function classifyModelError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  const statusMatch = msg.match(/\b(400|401|403|404|408|409|413|422|429|500|502|503|504)\b/);
  const status = statusMatch ? `status=${statusMatch[1]}` : "";
  const tags: string[] = [];
  if (status) tags.push(status);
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
  sessionId?: string;
  cacheRetention?: CacheRetention;
  signal: AbortSignal;
}): Promise<{
  text: string;
  resolvedModel: string;
  usage: ModelUsage | null;
  toolEvidence: string[];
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
    sessionId,
    cacheRetention = "short",
    signal,
  } = options;

  let messages: Message[] = [{ role: "user", content: userPrompt, timestamp: Date.now() }];
  let usage: ModelUsage | null = null;
  let lastResolvedModel = modelId;
  const toolEvidence: string[] = [];
  const toolsEnabled = repoTools !== undefined;
  const effectiveMaxTurns = toolsEnabled ? Math.max(1, maxTurns) : 1;

  for (let turn = 0; turn < effectiveMaxTurns; turn++) {
    if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
    const isFinalTurn = turn === effectiveMaxTurns - 1;
    if (toolsEnabled && isFinalTurn && turn > 0) {
      messages.push({
        role: "user",
        content: "Tool budget reached. Provide your final response now using gathered evidence.",
        timestamp: Date.now(),
      });
    }
    if (
      messageBytes(messages) > compactionThresholdBytes &&
      countUncompactedOversizedToolResults(messages) >= COMPACT_BATCH_MIN_COUNT
    ) {
      messages = compactMessages(messages, compactionThresholdBytes);
    }

    let result: AssistantMessage;
    try {
      result = await complete(
        model,
        {
          systemPrompt,
          messages,
          ...(toolsEnabled ? { tools: repoToolSchemas } : {}),
        },
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
          maxTokens,
          timeoutMs: 45_000,
          maxRetries: 0,
          cacheRetention,
          ...(sessionId ? { sessionId } : {}),
          ...(toolsEnabled && isFinalTurn && turn > 0 ? { toolChoice: "none" } : {}),
        },
      );
    } catch (err) {
      logError(
        `model_call_error:${provider}:${modelId}:turn=${turn}:tools=${toolsEnabled}:${classifyModelError(err)}`,
      );
      throw new AppError("model_request_failed", "model request failed");
    }

    if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
    if (result.stopReason === "error") {
      logError(
        `model_stop_error:${provider}:${modelId}:turn=${turn}:tools=${toolsEnabled}:${summarizeStopError(result)}`,
      );
      throw new AppError("model_request_failed", "model request failed");
    }

    usage = mergeUsage(usage, result, provider, modelId);
    lastResolvedModel = result.responseModel ?? result.model ?? lastResolvedModel;

    if (result.stopReason === "toolUse" && toolsEnabled && !isFinalTurn) {
      const toolCalls = result.content.filter((c): c is ToolCall => c.type === "toolCall");
      if (toolCalls.length === 0) {
        throw new AppError("invalid_model_output", "model did not produce a complete response");
      }
      messages.push(result);
      for (const call of toolCalls.slice(0, 6)) {
        const resMsg = await executeRepoTool(call, repoTools, signal);
        if (!resMsg.isError && toolEvidence.length < 16) {
          const text = resMsg.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
          if (text) toolEvidence.push(text.slice(0, 2_400));
        }
        messages.push(resMsg);
      }
      continue;
    }

    if (result.stopReason !== "stop") {
      throw new AppError(
        result.stopReason === "aborted" ? "model_aborted" : "invalid_model_output",
        "model did not produce a complete response",
      );
    }

    const text = result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    return { text, resolvedModel: lastResolvedModel, usage, toolEvidence };
  }

  throw new AppError("invalid_model_output", "model did not produce a complete response");
}
