import type { AssistantMessage, Context, ToolCall } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoToolCompleteness,
  RepoToolGateway,
  RepoReadResult,
  RepoSearchResult,
} from "../execution/contracts.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";
import { measureContextBytes } from "./context-budget.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";
import { createRunBudget } from "./tools/budget.ts";
import { createSubmitReviewTerminalTool, SUBMIT_REVIEW_TOOL_NAME } from "./tools/submit-review.ts";

const model = {
  id: "fixture-model",
  name: "fixture-model",
  provider: "custom",
  api: "openai-completions" as const,
  baseUrl: "http://127.0.0.1:8000/v1",
  reasoning: false,
  input: ["text"] as ("text" | "image")[],
  contextWindow: 32_000,
  maxTokens: 4096,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function assistant(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"] = "stop",
  tokens = { input: 10, output: 5 },
): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    responseModel: "fixture-model",
    content,
    stopReason,
    timestamp: Date.now(),
    usage: {
      input: tokens.input,
      output: tokens.output,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: tokens.input + tokens.output,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

function call(index: number, name = "read_file", path = `src/f${index}.ts`): ToolCall {
  return {
    type: "toolCall",
    id: `tc-${index}`,
    name,
    arguments: name === "search_code" ? { query: `symbol${index}` } : { path },
  };
}

function readSuccess(path: string, totalLines = 3): RepoReadResult {
  return {
    ok: true,
    path,
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines,
    startLine: 1,
    endLine: totalLines,
    rows: Array.from({ length: totalLines }, (_, index) => ({
      line: index + 1,
      text: `line ${index + 1}`,
    })),
    truncated: false,
  };
}

const UNKNOWN_COMPLETENESS: RepoToolCompleteness = {
  status: "unknown",
  reason: "gateway_does_not_report_completeness",
};

function makeGateway(overrides: Partial<RepoToolGateway> = {}): RepoToolGateway {
  return {
    readFile: vi.fn(async (path) => readSuccess(path)),
    searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
      ok: true,
      items: [],
      completeness: UNKNOWN_COMPLETENESS,
    })),
    listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: UNKNOWN_COMPLETENESS,
    })),
    ...overrides,
  };
}

/**
 * Strict provider-side transcript check: every assistant tool-call group must be
 * answered by adjacent tool results with the same IDs, in the same order.
 */
function assertPairedTranscript(messages: readonly unknown[]): void {
  const msgs = messages as Array<{ role: string; content?: unknown; toolCallId?: string }>;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]!;
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const calls = (m.content as Array<{ type: string; id?: string }>).filter(
      (c) => c.type === "toolCall",
    );
    for (let j = 0; j < calls.length; j++) {
      const next = msgs[i + 1 + j];
      if (!next || next.role !== "toolResult" || next.toolCallId !== calls[j]!.id) {
        throw new Error(`orphan or reordered tool result for ${calls[j]!.id}`);
      }
    }
  }
}

function toolResultText(message: unknown): string {
  const content = (message as { content: Array<{ type: string; text?: string }> }).content;
  return content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}

function toolResultsAfter(messages: readonly unknown[], assistantIndex: number): unknown[] {
  const results: unknown[] = [];
  for (let i = assistantIndex + 1; i < messages.length; i++) {
    const m = messages[i] as { role: string };
    if (m.role !== "toolResult") break;
    results.push(m);
  }
  return results;
}

function findAssistantWithCalls(messages: readonly unknown[]): number {
  return messages.findIndex(
    (m) =>
      (m as { role: string }).role === "assistant" &&
      Array.isArray((m as { content: unknown }).content) &&
      ((m as { content: Array<{ type: string }> }).content as Array<{ type: string }>).some(
        (c) => c.type === "toolCall",
      ),
  );
}

test("eight calls in one turn produce eight adjacent results in order with two budget errors", async () => {
  const gateway = makeGateway();
  const submitted: Context[] = [];
  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        Array.from({ length: 8 }, (_, i) => call(i + 1)),
        "toolUse",
        { input: 100, output: 20 },
      );
    }
    assertPairedTranscript(ctx.messages);
    submitted.push(structuredClone(ctx));
    return assistant([{ type: "text", text: "final answer" }], "stop", { input: 50, output: 10 });
  });
  const traceEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    trace: (event, payload) => traceEvents.push({ event, payload }),
    signal: AbortSignal.timeout(2_000),
  });

  expect(complete).toHaveBeenCalledTimes(2);
  expect(gateway.readFile).toHaveBeenCalledTimes(6);
  expect(out.text).toBe("final answer");
  expect(out.usage?.inputTokens).toBe(150);
  expect(out.usage?.outputTokens).toBe(30);

  const messages = submitted[0]!.messages;
  const assistantIndex = findAssistantWithCalls(messages);
  const results = toolResultsAfter(messages, assistantIndex);
  expect(results).toHaveLength(8);
  expect(results.map((r) => (r as { toolCallId: string }).toolCallId)).toEqual(
    Array.from({ length: 8 }, (_, i) => `tc-${i + 1}`),
  );
  expect(results.map((r) => (r as { toolName: string }).toolName)).toEqual(
    Array.from({ length: 8 }, () => "read_file"),
  );
  for (const r of results.slice(0, 6)) {
    expect((r as { isError: boolean }).isError).toBe(false);
  }
  for (const r of results.slice(6)) {
    expect((r as { isError: boolean }).isError).toBe(true);
    expect(toolResultText(r)).toContain("budget_exhausted");
  }

  const toolTraces = traceEvents.filter((e) => e.event === "repo_tool_call");
  expect(toolTraces).toHaveLength(8);
  expect(toolTraces.filter((e) => e.payload.status !== "skipped")).toHaveLength(6);
  expect(toolTraces.filter((e) => e.payload.status === "skipped")).toHaveLength(2);
});

test.each([1, 6, 7, 8])("%i calls: executes up to six and pairs every call", async (count) => {
  const gateway = makeGateway();
  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        Array.from({ length: count }, (_, i) => call(i + 1)),
        "toolUse",
      );
    }
    assertPairedTranscript(ctx.messages);
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  expect(gateway.readFile).toHaveBeenCalledTimes(Math.min(count, 6));
});

test("an empty tool-use turn is invalid model output", async () => {
  const gateway = makeGateway();
  const complete = vi.fn(async () => assistant([{ type: "text", text: "thinking" }], "toolUse"));

  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 3,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "invalid_model_output" });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test.each([
  ["duplicate", [call(1), { ...call(1), arguments: { path: "src/other.ts" } }]],
  ["blank", [call(1), { ...call(2), id: "  " }]],
  ["missing", [call(1), { ...call(2), id: undefined as unknown as string }]],
] as const)("%s tool call IDs are rejected before any side effect", async (_label, calls) => {
  const gateway = makeGateway();
  const complete = vi.fn(async () => assistant([...calls], "toolUse"));

  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 3,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "invalid_model_output" });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("mixed text and calls keeps the assistant message intact and pairs every call", async () => {
  const gateway = makeGateway();
  let turn = 0;
  let secondContext: Context | undefined;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        [
          { type: "text", text: "I will inspect these files." },
          call(1),
          { type: "text", text: "And search for the symbol." },
          call(2, "search_code"),
        ],
        "toolUse",
      );
    }
    assertPairedTranscript(ctx.messages);
    secondContext = structuredClone(ctx);
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  const assistantIndex = findAssistantWithCalls(secondContext!.messages);
  const assistantMsg = secondContext!.messages[assistantIndex] as {
    content: Array<{ type: string; text?: string }>;
  };
  expect(
    assistantMsg.content.filter((c) => c.type === "text").map((c) => c.text),
  ).toEqual(["I will inspect these files.", "And search for the symbol."]);
  expect(toolResultsAfter(secondContext!.messages, assistantIndex)).toHaveLength(2);
  expect(gateway.readFile).toHaveBeenCalledTimes(1);
  expect(gateway.searchCode).toHaveBeenCalledTimes(1);
});

test("invalid and failed attempts count toward the six-call budget", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => {
      if (path === "src/f3.ts") throw new Error("gateway failure");
      return readSuccess(path, 1);
    }),
  });
  let turn = 0;
  let secondContext: Context | undefined;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        [
          call(1),
          // Missing required path: an invalid attempt that never reaches the gateway.
          { type: "toolCall", id: "tc-2", name: "read_file", arguments: {} },
          call(3),
          call(4),
          call(5),
          call(6),
          call(7),
          call(8),
        ],
        "toolUse",
      );
    }
    assertPairedTranscript(ctx.messages);
    secondContext = structuredClone(ctx);
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  // Six attempts: call 1 ok, call 2 invalid args, call 3 gateway failure, calls 4-6 ok.
  expect(gateway.readFile).toHaveBeenCalledTimes(5);
  const assistantIndex = findAssistantWithCalls(secondContext!.messages);
  const results = toolResultsAfter(secondContext!.messages, assistantIndex);
  expect(results).toHaveLength(8);
  expect((results[1] as { isError: boolean }).isError).toBe(true);
  expect((results[2] as { isError: boolean }).isError).toBe(true);
  expect((results[3] as { isError: boolean }).isError).toBe(false);
  for (const r of results.slice(6)) {
    expect((r as { isError: boolean }).isError).toBe(true);
    expect(toolResultText(r)).toContain("budget_exhausted");
  }
});

test("evidenceLedger records delivered head read_file rows, excludes clamped lines, and ignores base or mismatched refSha", async () => {
  const ledger = new EvidenceLedger("head-sha");
  const gateway = makeGateway({
    readFile: vi.fn(async (path, ref) => {
      if (path === "src/head.ts") {
        return {
          ok: true as const,
          path,
          ref: "head" as const,
          refSha: "head-sha",
          snapshotId: "head:head-sha",
          totalLines: 3,
          startLine: 1,
          endLine: 3,
          rows: [
            { line: 1, text: "const a = 1;" },
            { line: 2, text: "x".repeat(2_000) },
            { line: 3, text: "const c = 3;" },
          ],
          truncated: false,
          clampedLines: [2],
        };
      }
      if (path === "src/base.ts") {
        return {
          ok: true as const,
          path,
          ref: ref ?? "base",
          refSha: "base-sha",
          snapshotId: "base:base-sha",
          totalLines: 2,
          startLine: 1,
          endLine: 2,
          rows: [
            { line: 1, text: "base 1" },
            { line: 2, text: "base 2" },
          ],
          truncated: false,
        };
      }
      return {
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "other-head-sha",
        snapshotId: "head:other-head-sha",
        totalLines: 2,
        startLine: 1,
        endLine: 2,
        rows: [
          { line: 1, text: "stale 1" },
          { line: 2, text: "stale 2" },
        ],
        truncated: false,
      };
    }),
  });

  let turn = 0;
  const complete = vi.fn(async () => {
    turn++;
    if (turn === 1) {
      return assistant(
        [
          { type: "toolCall", id: "tc-head", name: "read_file", arguments: { path: "src/head.ts", ref: "head" } },
          { type: "toolCall", id: "tc-base", name: "read_file", arguments: { path: "src/base.ts", ref: "base" } },
          { type: "toolCall", id: "tc-stale", name: "read_file", arguments: { path: "src/stale.ts", ref: "head" } },
        ],
        "toolUse",
      );
    }
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    evidenceLedger: ledger,
    signal: AbortSignal.timeout(2_000),
  });

  expect(ledger.covers("src/head.ts", 1)).toEqual({ ok: true });
  expect(ledger.covers("src/head.ts", 2)).toEqual({
    ok: false,
    reason: "clamped_line",
    missingRange: [2, 2],
  });
  expect(ledger.covers("src/head.ts", 3)).toEqual({ ok: true });
  expect(ledger.covers("src/base.ts", 1)).toMatchObject({ ok: false, reason: "no_evidence" });
  expect(ledger.covers("src/stale.ts", 1)).toMatchObject({ ok: false, reason: "no_evidence" });
});

test("tools disabled: a tool-use response is invalid output", async () => {
  const complete = vi.fn(async () => assistant([call(1)], "toolUse"));
  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 3,
      provider: "custom",
      modelId: "fixture-model",
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "invalid_model_output" });
  expect(complete).toHaveBeenCalledTimes(1);
});

test("a one-turn tools-enabled loop forces a tool-free final answer", async () => {
  let capturedOptions: Record<string, unknown> | undefined;
  const complete = vi.fn(async (_m: unknown, _ctx: Context, opts: unknown) => {
    capturedOptions = opts as Record<string, unknown>;
    return assistant([{ type: "text", text: "final" }], "stop");
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 1,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    signal: AbortSignal.timeout(2_000),
  });

  expect(out.text).toBe("final");
  expect(capturedOptions?.toolChoice).toBe("none");
});

test("a provider ignoring the final-turn tool ban is invalid output", async () => {
  const complete = vi.fn(async () => assistant([call(1)], "toolUse"));
  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 1,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: makeGateway(),
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "invalid_model_output" });
  expect(complete).toHaveBeenCalledTimes(1);
});

test("cancellation mid-turn abandons the turn without submitting a partial transcript", async () => {
  const controller = new AbortController();
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => {
      if (path === "src/f2.ts") controller.abort();
      return readSuccess(path, 1);
    }),
  });
  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) return assistant([call(1), call(2), call(3)], "toolUse");
    assertPairedTranscript(ctx.messages);
    return assistant([{ type: "text", text: "unexpected" }], "stop");
  });

  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 3,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ code: "model_aborted" });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(gateway.readFile).toHaveBeenCalledTimes(2);
});

test("completion receives declarations derived from the registry, narrowed by policy", async () => {
  let captured: Context | undefined;
  await runBoundedAgentLoop({
    model,
    complete: async (_m: unknown, ctx: Context) => {
      captured = ctx;
      return assistant([{ type: "text", text: "ok" }], "stop");
    },
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    allowedTools: new Set(["search_code"]),
    signal: AbortSignal.timeout(2_000),
  });

  expect(captured?.tools?.map((tool) => tool.name)).toEqual(["search_code"]);
  const schema = captured!.tools![0]!.parameters as { additionalProperties?: unknown };
  expect(schema.additionalProperties).toBe(false);
});

test("an empty allowlist exposes no tools and keeps the loop single-turn", async () => {
  let captured: Context | undefined;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    captured = ctx;
    return assistant([{ type: "text", text: "ok" }], "stop");
  });
  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 4,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    allowedTools: new Set(),
    signal: AbortSignal.timeout(2_000),
  });

  expect(out.text).toBe("ok");
  expect(complete).toHaveBeenCalledTimes(1);
  expect(captured?.tools).toBeUndefined();
});

test("an exhausted run budget fails before any completion", async () => {
  const complete = vi.fn();
  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 4,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: makeGateway(),
      runBudget: createRunBudget({ deadlineMs: 0 }),
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "model_timeout" });
  expect(complete).not.toHaveBeenCalled();
});

test("only the final-answer reserve remaining forces a tool-free turn", async () => {
  let captured: Record<string, unknown> | undefined;
  const complete = vi.fn(async (_m: unknown, _ctx: Context, opts: unknown) => {
    captured = opts as Record<string, unknown>;
    return assistant([{ type: "text", text: "final" }], "stop");
  });
  const runBudget = createRunBudget({ deadlineMs: 5_000 });
  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 5,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    runBudget,
    signal: AbortSignal.timeout(2_000),
  });
  expect(out.text).toBe("final");
  expect(complete).toHaveBeenCalledTimes(1);
  expect(captured?.toolChoice).toBe("none");
  runBudget.dispose();
});

test("every completion stays within the declared input byte ceiling", async () => {
  const maxInputBytes = 4_000;
  const seen: number[] = [];
  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    seen.push(
      measureContextBytes({
        systemPrompt: ctx.systemPrompt ?? "",
        messages: ctx.messages,
        tools: ctx.tools,
      }),
    );
    turn++;
    if (turn <= 2) {
      return assistant([call(turn)], "toolUse");
    }
    return assistant([{ type: "text", text: "final" }], "stop");
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway({
      readFile: vi.fn(async (path) => ({
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: 400,
        startLine: 1,
        endLine: 260,
        rows: Array.from({ length: 260 }, (_, index) => ({
          line: index + 1,
          text: "z".repeat(120),
        })),
        truncated: true,
      })),
    }),
    maxInputBytes,
    signal: AbortSignal.timeout(2_000),
  });

  expect(out.text).toBe("final");
  expect(seen.length).toBe(3);
  for (const bytes of seen) expect(bytes).toBeLessThanOrEqual(maxInputBytes);
});

test("an impossible input ceiling makes zero provider calls", async () => {
  const complete = vi.fn(async () => assistant([{ type: "text", text: "unused" }], "stop"));
  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "x".repeat(20_000),
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 2,
      provider: "custom",
      modelId: "fixture-model",
      maxInputBytes: 1_000,
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "model_context_limit" });
  expect(complete).not.toHaveBeenCalled();
});

test("provider context overflow retries once with a 25 percent tighter budget and records telemetry", async () => {
  const seenBytes: number[] = [];
  const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
  let attempt = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    seenBytes.push(
      measureContextBytes({
        systemPrompt: ctx.systemPrompt ?? "",
        messages: ctx.messages,
        tools: ctx.tools,
      }),
    );
    attempt++;
    if (attempt === 1) {
      return assistant([call(1)], "toolUse");
    }
    if (attempt === 2) {
      throw new Error("400 context_length_exceeded: maximum context length");
    }
    return assistant([{ type: "text", text: "recovered" }], "stop");
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 200_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway({
      readFile: vi.fn(async (path) => ({
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: 120,
        startLine: 1,
        endLine: 120,
        rows: Array.from({ length: 120 }, (_, i) => ({ line: i + 1, text: "a".repeat(80) })),
        truncated: false,
      })),
    }),
    maxInputBytes: 60_000,
    trace: (event, payload) => events.push({ event, payload }),
    signal: AbortSignal.timeout(2_000),
  });

  expect(out.text).toBe("recovered");
  expect(complete).toHaveBeenCalledTimes(3);
  expect(seenBytes[2]!).toBeLessThan(seenBytes[1]!);

  const stopTurn = events.filter((e) => e.event === "agent_turn").at(-1)!;
  expect(stopTurn.payload).toMatchObject({
    turn: 1,
    stopReason: "stop",
    overflowRecovered: true,
    contextBytes: seenBytes[2],
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  expect(stopTurn.payload.budgetBytes).toBeLessThan(60_000);
  expect(typeof stopTurn.payload.compactedCount).toBe("number");
  expect(typeof stopTurn.payload.droppedGroups).toBe("number");
});

test("repeated provider context overflow fails closed with model_context_limit", async () => {
  const complete = vi.fn(async () => {
    throw new Error("400 context_length_exceeded: prompt is too long");
  });
  await expect(
    runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 2,
      provider: "custom",
      modelId: "fixture-model",
      maxInputBytes: 60_000,
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "model_context_limit" });
  expect(complete).toHaveBeenCalledTimes(2);
});

test("agent_turn trace includes contextBytes, budgetBytes, compaction, drop, and cache metrics", async () => {
  const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const complete = vi.fn(async () => {
    const msg = assistant([{ type: "text", text: "ok" }], "stop");
    msg.usage.cacheRead = 42;
    msg.usage.cacheWrite = 7;
    return msg;
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    maxInputBytes: 12_345,
    trace: (event, payload) => events.push({ event, payload }),
    signal: AbortSignal.timeout(2_000),
  });

  const turn = events.find((e) => e.event === "agent_turn")!;
  expect(turn.payload).toMatchObject({
    turn: 0,
    stopReason: "stop",
    budgetBytes: 12_345,
    compactedCount: 0,
    droppedGroups: 0,
    cacheReadTokens: 42,
    cacheWriteTokens: 7,
  });
  expect(turn.payload.contextBytes).toBeGreaterThan(0);
});

test("read_file calls run concurrently in batches of up to 3 while preserving order and 7th/8th budget errors", async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => {
      inFlight++;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      await new Promise((resolve) => setTimeout(resolve, path === "src/f1.ts" ? 30 : 10));
      inFlight--;
      return readSuccess(path, 2);
    }),
  });
  let turn = 0;
  let secondContext: Context | undefined;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        Array.from({ length: 8 }, (_, i) => call(i + 1)),
        "toolUse",
      );
    }
    assertPairedTranscript(ctx.messages);
    secondContext = structuredClone(ctx);
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  expect(peakInFlight).toBeGreaterThan(1);
  expect(peakInFlight).toBeLessThanOrEqual(3);
  expect(gateway.readFile).toHaveBeenCalledTimes(6);

  const assistantIndex = findAssistantWithCalls(secondContext!.messages);
  const results = toolResultsAfter(secondContext!.messages, assistantIndex);
  expect(results).toHaveLength(8);
  expect(results.map((r) => (r as { toolCallId: string }).toolCallId)).toEqual(
    Array.from({ length: 8 }, (_, i) => `tc-${i + 1}`),
  );
  for (const r of results.slice(0, 6)) {
    expect((r as { isError: boolean }).isError).toBe(false);
  }
  for (const r of results.slice(6)) {
    expect((r as { isError: boolean }).isError).toBe(true);
    expect(toolResultText(r)).toContain("budget_exhausted");
  }
});

test("evidenceLedger records delivered head read_file rows, excludes clamped lines, and ignores base or mismatched refSha", async () => {
  const ledger = new EvidenceLedger("head-sha");
  const gateway = makeGateway({
    readFile: vi.fn(async (path, ref) => {
      if (path === "src/head.ts") {
        return {
          ok: true as const,
          path,
          ref: "head" as const,
          refSha: "head-sha",
          snapshotId: "head:head-sha",
          totalLines: 3,
          startLine: 1,
          endLine: 3,
          rows: [
            { line: 1, text: "const a = 1;" },
            { line: 2, text: "x".repeat(2_000) },
            { line: 3, text: "const c = 3;" },
          ],
          truncated: false,
          clampedLines: [2],
        };
      }
      if (path === "src/base.ts") {
        return {
          ok: true as const,
          path,
          ref: ref ?? "base",
          refSha: "base-sha",
          snapshotId: "base:base-sha",
          totalLines: 2,
          startLine: 1,
          endLine: 2,
          rows: [
            { line: 1, text: "base 1" },
            { line: 2, text: "base 2" },
          ],
          truncated: false,
        };
      }
      return {
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "other-head-sha",
        snapshotId: "head:other-head-sha",
        totalLines: 2,
        startLine: 1,
        endLine: 2,
        rows: [
          { line: 1, text: "stale 1" },
          { line: 2, text: "stale 2" },
        ],
        truncated: false,
      };
    }),
  });

  let turn = 0;
  const complete = vi.fn(async () => {
    turn++;
    if (turn === 1) {
      return assistant(
        [
          { type: "toolCall", id: "tc-head", name: "read_file", arguments: { path: "src/head.ts", ref: "head" } },
          { type: "toolCall", id: "tc-base", name: "read_file", arguments: { path: "src/base.ts", ref: "base" } },
          { type: "toolCall", id: "tc-stale", name: "read_file", arguments: { path: "src/stale.ts", ref: "head" } },
        ],
        "toolUse",
      );
    }
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    evidenceLedger: ledger,
    signal: AbortSignal.timeout(2_000),
  });

  expect(ledger.covers("src/head.ts", 1)).toEqual({ ok: true });
  expect(ledger.covers("src/head.ts", 2)).toEqual({
    ok: false,
    reason: "clamped_line",
    missingRange: [2, 2],
  });
  expect(ledger.covers("src/head.ts", 3)).toEqual({ ok: true });
  expect(ledger.covers("src/base.ts", 1)).toMatchObject({ ok: false, reason: "no_evidence" });
  expect(ledger.covers("src/stale.ts", 1)).toMatchObject({ ok: false, reason: "no_evidence" });
});

test("valid submit_review terminates the loop, emits terminalTool trace, and returns serialized JSON", async () => {
  const anchorFiles = [
    {
      path: "src/auth.ts",
      status: "modified",
      patch: "@@ -1,2 +1,3 @@\n const a = 1;\n+checkTenant();\n return a;",
      changedLines: [2],
      hunkRightLines: [1, 2, 3],
    },
  ];
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");
  const submitTool = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: false,
    evidenceLedger: ledger,
  });

  let capturedTools: string[] | undefined;
  const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    capturedTools = ctx.tools?.map((t) => t.name);
    return assistant(
      [
        {
          type: "toolCall",
          id: "tc-submit",
          name: SUBMIT_REVIEW_TOOL_NAME,
          arguments: {
            summary: "Looks risky.",
            findings: [
              {
                path: "src/auth.ts",
                line: 2,
                body: "Missing org check.",
                severity: "high",
              },
            ],
          },
        },
      ],
      "toolUse",
      { input: 30, output: 15 },
    );
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    evidenceLedger: ledger,
    reservedTerminalTool: submitTool,
    trace: (event, payload) => events.push({ event, payload }),
    signal: AbortSignal.timeout(2_000),
  });

  expect(complete).toHaveBeenCalledTimes(1);
  expect(capturedTools).toContain(SUBMIT_REVIEW_TOOL_NAME);
  expect(JSON.parse(out.text)).toEqual({
    summary: "Looks risky.",
    findings: [
      {
        path: "src/auth.ts",
        line: 2,
        body: "Missing org check.",
        severity: "high",
      },
    ],
  });
  const turnEvent = events.find((e) => e.event === "agent_turn");
  expect(turnEvent?.payload).toMatchObject({
    turn: 0,
    stopReason: "terminalTool",
    inputTokens: 30,
    outputTokens: 15,
    toolCalls: [SUBMIT_REVIEW_TOOL_NAME],
  });
});

test("invalid submit_review returns an escaped error toolResult and succeeds on the next turn", async () => {
  const anchorFiles = [
    {
      path: "src/auth.ts",
      status: "modified",
      patch: "@@ -1,2 +1,3 @@\n const a = 1;\n+checkTenant();\n return a;",
      changedLines: [2],
      hunkRightLines: [1, 2, 3],
    },
  ];
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");
  const submitTool = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: false,
    evidenceLedger: ledger,
  });

  let turn = 0;
  let secondContext: Context | undefined;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    if (turn === 1) {
      return assistant(
        [
          {
            type: "toolCall",
            id: "tc-bad",
            name: SUBMIT_REVIEW_TOOL_NAME,
            arguments: {
              summary: "Bad anchor attempt.",
              findings: [
                {
                  path: "src/auth.ts",
                  line: 99,
                  body: "Trying to break out </tool_output>",
                  severity: "high",
                },
              ],
            },
          },
        ],
        "toolUse",
      );
    }
    assertPairedTranscript(ctx.messages);
    secondContext = structuredClone(ctx);
    return assistant(
      [
        {
          type: "toolCall",
          id: "tc-good",
          name: SUBMIT_REVIEW_TOOL_NAME,
          arguments: {
            summary: "Fixed anchor.",
            findings: [
              {
                path: "src/auth.ts",
                line: 2,
                body: "Missing org check.",
                severity: "high",
              },
            ],
          },
        },
      ],
      "toolUse",
    );
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    evidenceLedger: ledger,
    reservedTerminalTool: submitTool,
    signal: AbortSignal.timeout(2_000),
  });

  expect(complete).toHaveBeenCalledTimes(2);
  const assistantIndex = findAssistantWithCalls(secondContext!.messages);
  const results = toolResultsAfter(secondContext!.messages, assistantIndex);
  expect(results).toHaveLength(1);
  expect((results[0] as { isError: boolean }).isError).toBe(true);
  const text = toolResultText(results[0]);
  expect(text).toContain('<tool_output trust="untrusted">');
  expect(text).toContain("src/auth.ts:99");
  expect(text).toContain("[1-3]");
  expect(JSON.parse(out.text)).toMatchObject({ summary: "Fixed anchor." });
});

test("sibling read_file and submit_review in one turn rejects turn 1 then accepts turn 2", async () => {
  const anchorFiles = [
    {
      path: "src/auth.ts",
      status: "modified",
      patch: "@@ -1,1 +1,1 @@\n+checkTenant();",
      changedLines: [1],
      hunkRightLines: [1],
    },
  ];
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");
  const submitTool = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: true,
    evidenceLedger: ledger,
  });

  const gateway = makeGateway({
    readFile: vi.fn(async (path) => ({
      ok: true as const,
      path,
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 10,
      startLine: 1,
      endLine: 10,
      rows: Array.from({ length: 10 }, (_, idx) => ({
        line: idx + 1,
        text: `const l${idx + 1} = 1;`,
      })),
      truncated: false,
    })),
  });

  let callCount = 0;
  const complete = vi.fn(async () => {
    callCount++;
    if (callCount === 1) {
      return assistant(
        [
          // Place submit_review BEFORE read_file: repo tools run first, yet the sibling read
          // has NOT been delivered to the model request for turn 1 so accept() must reject it.
          {
            type: "toolCall",
            id: "tc-submit",
            name: SUBMIT_REVIEW_TOOL_NAME,
            arguments: {
              summary: "Out-of-diff caller bug.",
              findings: [
                {
                  path: "src/caller.ts",
                  line: 5,
                  body: "Caller ignores auth check failure.",
                  severity: "medium",
                },
              ],
            },
          },
          {
            type: "toolCall",
            id: "tc-read",
            name: "read_file",
            arguments: { path: "src/caller.ts", ref: "head" },
          },
        ],
        "toolUse",
      );
    }
    return assistant(
      [
        {
          type: "toolCall",
          id: "tc-submit-2",
          name: SUBMIT_REVIEW_TOOL_NAME,
          arguments: {
            summary: "Out-of-diff caller bug.",
            findings: [
              {
                path: "src/caller.ts",
                line: 5,
                body: "Caller ignores auth check failure.",
                severity: "medium",
              },
            ],
          },
        },
      ],
      "toolUse",
    );
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 3,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    evidenceLedger: ledger,
    reservedTerminalTool: submitTool,
    signal: AbortSignal.timeout(2_000),
  });

  expect(gateway.readFile).toHaveBeenCalledTimes(1);
  expect(complete).toHaveBeenCalledTimes(2);
  expect(ledger.covers("src/caller.ts", 5)).toEqual({ ok: true });
  expect(out.receipts).toHaveLength(2);
  expect(out.receipts[0]?.spans.some((s) => s.path === "src/caller.ts")).toBe(false);
  expect(out.receipts[1]?.spans.some((s) => s.path === "src/caller.ts" && s.start <= 5 && s.end >= 5)).toBe(true);
  expect(JSON.parse(out.text)).toEqual({
    summary: "Out-of-diff caller bug.",
    findings: [
      {
        path: "src/caller.ts",
        line: 5,
        body: "Caller ignores auth check failure.",
        severity: "medium",
        anchorScope: "file",
      },
    ],
  });
});

test("receipts drop spans removed by compaction, discard failed calls, invalidate adapter mutation, and leak zero sidecar keys", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => ({
      ok: true as const,
      path,
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 40,
      startLine: 1,
      endLine: 40,
      rows: Array.from({ length: 40 }, (_, idx) => ({
        line: idx + 1,
        text: `export const line_${idx + 1} = "${"v".repeat(30)}";`,
      })),
      truncated: false,
    })),
  });

  const seenContexts: Array<Record<string, unknown>> = [];
  let turn = 0;
  const complete = vi.fn(async (_m, ctx) => {
    seenContexts.push(JSON.parse(JSON.stringify(ctx)) as Record<string, unknown>);
    turn++;
    if (turn === 1) {
      return assistant(
        [{ type: "toolCall", id: "r1", name: "read_file", arguments: { path: "src/big.ts", ref: "head" } }],
        "toolUse",
      );
    }
    if (turn === 2) {
      return assistant(
        [{ type: "toolCall", id: "r2", name: "read_file", arguments: { path: "src/pad1.ts", ref: "head" } }],
        "toolUse",
      );
    }
    if (turn === 3) {
      return assistant(
        [{ type: "toolCall", id: "r3", name: "read_file", arguments: { path: "src/pad2.ts", ref: "head" } }],
        "toolUse",
      );
    }
    if (turn === 4) {
      return assistant(
        [{ type: "toolCall", id: "r4", name: "read_file", arguments: { path: "src/pad3.ts", ref: "head" } }],
        "toolUse",
      );
    }
    return assistant([{ type: "text", text: "done" }]);
  });

  const out = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 500,
    maxTurns: 6,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    initialPromptSidecar: {
      headSha: "head-sha",
      spans: [{ path: "src/entry.ts", start: 1, end: 1, origin: "patch", contentId: "cid-1" }],
      clampedLines: [],
    },
    reviewScope: {
      runId: "run-1",
      headSha: "head-sha",
      bundleKey: "b1",
      pass: 0,
      role: "review",
      attempt: 1,
    },
    signal: AbortSignal.timeout(2_000),
  });

  // Provider JSON must never contain sidecar metadata.
  expect(JSON.stringify(seenContexts)).not.toContain("contentId");
  expect(JSON.stringify(seenContexts)).not.toContain("sidecar");

  // src/big.ts appeared on turn 2 before compaction, then was compacted away before the final turn.
  const turn2Receipt = out.receipts[1]!;
  const finalReceipt = out.receipts[out.receipts.length - 1]!;
  expect(turn2Receipt.spans.some((s) => s.path === "src/big.ts")).toBe(true);
  expect(finalReceipt.spans.some((s) => s.path === "src/big.ts")).toBe(false);
  expect(finalReceipt.spans.some((s) => s.path === "src/entry.ts")).toBe(true);

  // Adapter mutation invalidates the receipt.
  const mutatedOut = await runBoundedAgentLoop({
    model,
    complete: vi.fn(async (_m, ctx) => {
      (ctx as { messages: Array<{ content: unknown }> }).messages[0]!.content = "tampered";
      return assistant([{ type: "text", text: "ok" }]);
    }),
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 1,
    provider: "custom",
    modelId: "fixture-model",
    initialPromptSidecar: {
      headSha: "head-sha",
      spans: [{ path: "src/entry.ts", start: 1, end: 1, origin: "patch", contentId: "cid-1" }],
      clampedLines: [],
    },
    signal: AbortSignal.timeout(2_000),
  });
  expect(mutatedOut.receipts).toHaveLength(1);
  expect(mutatedOut.receipts[0]?.completed).toBe(false);
  expect(mutatedOut.receipts[0]?.spans).toEqual([]);

  // Failed/aborted calls emit zero receipts.
  const seenReceipts: unknown[] = [];
  await expect(
    runBoundedAgentLoop({
      model,
      complete: vi.fn(async () => {
        throw new Error("network boom");
      }),
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 50_000,
      maxTurns: 1,
      provider: "custom",
      modelId: "fixture-model",
      onReceipt: (r) => seenReceipts.push(r),
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toThrow();
  expect(seenReceipts).toEqual([]);
});

test("reservedTerminalTool is not exposed when repo tools are absent or allowlist is empty", async () => {
  const submitTool = createSubmitReviewTerminalTool({
    anchorFiles: [],
    maxFindings: 10,
    allowOutOfDiff: false,
  });
  const captured: Array<string[] | undefined> = [];
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    captured.push(ctx.tools?.map((t) => t.name));
    return assistant([{ type: "text", text: "ok" }], "stop");
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    reservedTerminalTool: submitTool,
    signal: AbortSignal.timeout(2_000),
  });

  await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: makeGateway(),
    allowedTools: new Set(),
    reservedTerminalTool: submitTool,
    signal: AbortSignal.timeout(2_000),
  });

  expect(captured).toEqual([undefined, undefined]);
});
