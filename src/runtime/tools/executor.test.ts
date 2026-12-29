import type { ToolCall } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolCompleteness,
  RepoToolError,
  RepoToolGateway,
} from "../../execution/contracts.ts";
import { createRunBudget } from "./budget.ts";
import { executeToolCall } from "./executor.ts";
import { resolveToolAllowlist } from "./registry.ts";

const allTools = resolveToolAllowlist({ phase: "investigation" });

const OPEN = '<tool_output trust="untrusted">\n';

function parseEnvelope(text: string): Record<string, unknown> {
  expect(text.startsWith(OPEN)).toBe(true);
  expect(text.endsWith("\n</tool_output>")).toBe(true);
  return JSON.parse(text.slice(OPEN.length, -"\n</tool_output>".length)) as Record<
    string,
    unknown
  >;
}

/** The gateway caps results, so it can never claim a complete scan. */
const UNKNOWN_COMPLETENESS: RepoToolCompleteness = {
  status: "unknown",
  reason: "gateway_does_not_report_completeness",
};

function toolError(code: RepoToolError["code"], message: string): RepoToolError {
  return { ok: false, code, message, retryable: false };
}

/** Typed read fixture; `truncated` always agrees with totalLines > endLine. */
function readSuccess(
  options: {
    path?: string;
    totalLines?: number;
    startLine?: number;
    endLine?: number;
    rows?: Array<{ line: number; text: string }>;
  } = {},
): RepoReadResult {
  const startLine = options.startLine ?? 1;
  const totalLines = options.totalLines ?? 3;
  const endLine = options.endLine ?? totalLines;
  return {
    ok: true,
    path: options.path ?? "src/a.ts",
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines,
    startLine,
    endLine,
    rows:
      options.rows ??
      Array.from({ length: Math.max(0, endLine - startLine + 1) }, (_, index) => ({
        line: startLine + index,
        text: `line ${startLine + index}`,
      })),
    truncated: totalLines > endLine,
  };
}

function searchSuccess(items: Array<{ path: string; fragment: string }> = []): RepoSearchResult {
  return { ok: true, items, completeness: UNKNOWN_COMPLETENESS };
}

function listSuccess(
  entries: Array<{ name: string; path: string; type: "file" | "dir" }> = [],
): RepoListResult {
  return {
    ok: true,
    path: "src",
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    entries,
    completeness: UNKNOWN_COMPLETENESS,
  };
}

function call(id: string, name: string, args: ToolCall["arguments"]): ToolCall {
  return { type: "toolCall", id, name, arguments: args };
}

function makeGateway(overrides: Partial<RepoToolGateway> = {}): RepoToolGateway {
  return {
    readFile: vi.fn(async (path) => readSuccess({ path })),
    searchCode: vi.fn(async () => searchSuccess()),
    listDirectory: vi.fn(async () => listSuccess()),
    ...overrides,
  };
}

const base = { allowlist: allTools, signal: AbortSignal.timeout(2_000), turn: 0 };

test("a tool outside the allowlist is denied without touching the gateway or budget", async () => {
  const gateway = makeGateway();
  const budget = { remaining: 6 };
  const { outcome } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    allowlist: new Set(["search_code"]),
    budget,
  });
  expect(outcome).toMatchObject({ ok: false, code: "denied" });
  expect(gateway.readFile).not.toHaveBeenCalled();
  expect(budget.remaining).toBe(6);
});

test("unknown tool names are rejected and prototype names never resolve", async () => {
  const gateway = makeGateway();
  for (const name of ["shell", "constructor", "__proto__"]) {
    const { outcome } = await executeToolCall({
      ...base,
      call: call("t1", name, {}),
      gateway,
      budget: { remaining: 6 },
    });
    expect(outcome, name).toMatchObject({ ok: false, code: "unknown_tool" });
  }
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("an exhausted budget produces one bounded skipped result", async () => {
  const gateway = makeGateway();
  const { outcome, message } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 0 },
  });
  expect(outcome).toMatchObject({ ok: false, code: "budget_exhausted" });
  expect(message).toMatchObject({ toolCallId: "t1", toolName: "read_file", isError: true });
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("invalid arguments consume the call budget and never reach the gateway", async () => {
  const gateway = makeGateway();
  const budget = { remaining: 6 };
  const { outcome } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "../escape.ts" }),
    gateway,
    budget,
  });
  expect(outcome).toMatchObject({ ok: false, code: "invalid_arguments", field: "path" });
  expect(budget.remaining).toBe(5);
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("a successful read carries completeness and pairs the result", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => readSuccess({ path, totalLines: 500, endLine: 260 })),
  });
  const { outcome, message } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(outcome).toMatchObject({
    ok: true,
    tool: "read_file",
    completeness: { status: "partial", reason: "line_span_limit" },
    continuation: { kind: "read", nextLine: 261 },
  });
  expect(message).toMatchObject({ toolCallId: "t1", toolName: "read_file", isError: false });
});

test("a clamped span that covers the whole file is complete with no continuation", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => readSuccess({ path, totalLines: 10 })),
  });
  const { outcome } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts", startLine: 1, endLine: 1_000 }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(outcome).toMatchObject({ ok: true, completeness: { status: "complete" } });
  expect((outcome as { continuation?: unknown }).continuation).toBeUndefined();
});

test("missing files and out-of-range starts are not_found, not empty success", async () => {
  const missing = makeGateway({
    readFile: vi.fn(async () => toolError("not_found", "File not found.")),
  });
  const first = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/gone.ts" }),
    gateway: missing,
    budget: { remaining: 6 },
  });
  expect(first.outcome).toMatchObject({ ok: false, code: "not_found" });

  const short = makeGateway({
    readFile: vi.fn(async () => toolError("not_found", "Start line is past the end of the file.")),
  });
  const second = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts", startLine: 5 }),
    gateway: short,
    budget: { remaining: 6 },
  });
  expect(second.outcome).toMatchObject({ ok: false, code: "not_found" });
});

test("empty search and list results are explicitly unknown, not proof of absence", async () => {
  const gateway = makeGateway();
  const search = await executeToolCall({
    ...base,
    call: call("t1", "search_code", { query: "missingSymbol" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(search.outcome).toMatchObject({
    ok: true,
    completeness: { status: "unknown" },
  });

  const list = await executeToolCall({
    ...base,
    call: call("t2", "list_directory", { path: "src" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(list.outcome).toMatchObject({ ok: true, completeness: { status: "unknown" } });
});

test("gateway exceptions become internal failures without leaking their message", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async () => {
      throw new Error("Authorization: super-secret-token");
    }),
  });
  const { outcome, message } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(outcome).toMatchObject({ ok: false, code: "internal" });
  const text = (message.content[0] as { text: string }).text;
  expect(text).not.toContain("super-secret-token");
  expect(text).not.toContain("Authorization");
});

test("non-empty search and list results still report unknown completeness", async () => {
  const gateway = makeGateway({
    searchCode: vi.fn(async () => searchSuccess([{ path: "src/a.ts", fragment: "hit" }])),
    listDirectory: vi.fn(async () =>
      listSuccess([{ name: "a.ts", path: "src/a.ts", type: "file" }]),
    ),
  });
  const search = await executeToolCall({
    ...base,
    call: call("t1", "search_code", { query: "hit" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(search.outcome).toMatchObject({ ok: true, completeness: { status: "unknown" } });

  const list = await executeToolCall({
    ...base,
    call: call("t2", "list_directory", { path: "src" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(list.outcome).toMatchObject({ ok: true, completeness: { status: "unknown" } });
});

test("a first record too large for the budget is too_large, not a broken envelope", async () => {
  const gateway = makeGateway({
    readFile: vi.fn(async (path) =>
      readSuccess({ path, totalLines: 1, rows: [{ line: 1, text: `𝄞${"x".repeat(20_000)}` }] }),
    ),
  });
  const { outcome, message } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
  });
  const text = (message.content[0] as { text: string }).text;
  expect(outcome).toMatchObject({ ok: false, code: "too_large" });
  expect(parseEnvelope(text)).toMatchObject({ payload: { code: "too_large" } });
  expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(1_024);
  expect(text.isWellFormed()).toBe(true);
});

test("oversized result sets deliver whole records only and mark byte truncation", async () => {
  const rows = Array.from({ length: 500 }, (_, index) => ({
    line: index + 1,
    text: "y".repeat(80),
  }));
  const gateway = makeGateway({
    readFile: vi.fn(async (path) => readSuccess({ path, totalLines: 500, rows })),
  });
  const { outcome, message } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
  });
  const text = (message.content[0] as { text: string }).text;
  expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(16_384);
  expect(text.isWellFormed()).toBe(true);
  const envelope = parseEnvelope(text) as {
    payload: { lines: string[]; endLine: number };
    completeness: { status: string; reason?: string };
    continuation?: { nextLine: number };
  };
  expect(envelope.payload.lines.length).toBeGreaterThan(0);
  expect(envelope.payload.lines.length).toBeLessThan(500);
  for (const line of envelope.payload.lines) expect(line).toMatch(/^\s*\d+ \| /);
  expect(envelope.completeness).toMatchObject({
    status: "partial",
    reason: "result_byte_limit",
  });
  expect(envelope.continuation?.nextLine).toBe(envelope.payload.endLine + 1);
  expect(outcome).toMatchObject({
    ok: true,
    completeness: { status: "partial", reason: "result_byte_limit" },
  });
});

test("an aborted signal stops the call before the gateway", async () => {
  const controller = new AbortController();
  controller.abort();
  const gateway = makeGateway();
  const { outcome } = await executeToolCall({
    ...base,
    signal: controller.signal,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
  });
  expect(outcome).toMatchObject({ ok: false, code: "aborted" });
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("trace records ok, skipped and error statuses with stable codes", async () => {
  const events: Array<Record<string, unknown>> = [];
  const trace = (_event: string, payload: Record<string, unknown>) => events.push(payload);
  const gateway = makeGateway();

  await executeToolCall({
    ...base,
    trace,
    call: call("t1", "read_file", { path: "src/a.ts", ref: null }),
    gateway,
    budget: { remaining: 6 },
  });
  await executeToolCall({
    ...base,
    trace,
    call: call("t2", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 0 },
  });
  await executeToolCall({
    ...base,
    trace,
    call: call("t3", "read_file", { path: "../bad" }),
    gateway,
    budget: { remaining: 6 },
  });

  expect(events[0]).toMatchObject({
    status: "ok",
    ok: true,
    repairedFields: ["ref"],
  });
  expect(events[1]).toMatchObject({ status: "skipped", ok: false, code: "budget_exhausted" });
  expect(events[2]).toMatchObject({ status: "error", ok: false, code: "invalid_arguments" });
});

test("a never-resolving gateway is settled as one timeout result and late success is discarded", async () => {
  vi.useFakeTimers();
  try {
    const runBudget = createRunBudget({ deadlineMs: 60_000, now: () => Date.now() });
    let resolveRead: (value: RepoReadResult) => void = () => {};
    let observedSignal: AbortSignal | undefined;
    const gateway = makeGateway({
      readFile: vi.fn((_path, _ref, _start, _end, signal) => {
        observedSignal = signal;
        return new Promise<RepoReadResult>((resolve) => {
          resolveRead = resolve;
        });
      }),
    });

    const pending = executeToolCall({
      ...base,
      signal: AbortSignal.timeout(120_000),
      call: call("t1", "read_file", { path: "src/a.ts" }),
      gateway,
      budget: { remaining: 6 },
      runBudget,
    });

    await vi.advanceTimersByTimeAsync(9_999);
    expect(observedSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const { outcome, message } = await pending;
    expect(outcome).toMatchObject({ ok: false, code: "timeout" });
    expect(message).toMatchObject({ toolCallId: "t1", isError: true });
    expect(observedSignal?.aborted).toBe(true);

    // The late result is observed and discarded: no second message, no evidence.
    resolveRead(readSuccess());
    await vi.advanceTimersByTimeAsync(0);
    expect(message.content).toHaveLength(1);
    runBudget.dispose();
  } finally {
    vi.useRealTimers();
  }
});

test("an expired run budget skips the call without touching the gateway", async () => {
  const gateway = makeGateway();
  const runBudget = createRunBudget({ deadlineMs: 0 });
  const { outcome } = await executeToolCall({
    ...base,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
    runBudget,
  });
  expect(outcome).toMatchObject({ ok: false, code: "budget_exhausted" });
  expect(gateway.readFile).not.toHaveBeenCalled();
});

test("caller cancellation also aborts the scoped tool signal", async () => {
  const controller = new AbortController();
  let observedSignal: AbortSignal | undefined;
  const gateway = makeGateway({
    readFile: vi.fn((_path, _ref, _start, _end, signal) => {
      observedSignal = signal;
      controller.abort();
      return Promise.resolve(readSuccess());
    }),
  });
  const runBudget = createRunBudget({ deadlineMs: 60_000 });
  const { outcome } = await executeToolCall({
    ...base,
    signal: controller.signal,
    call: call("t1", "read_file", { path: "src/a.ts" }),
    gateway,
    budget: { remaining: 6 },
    runBudget,
  });
  expect(observedSignal?.aborted).toBe(true);
  expect(outcome).toMatchObject({ ok: false, code: "aborted" });
  runBudget.dispose();
});

test("the final-answer reserve stops further calls inside a batch", async () => {
  vi.useFakeTimers();
  try {
    const runBudget = createRunBudget({ deadlineMs: 13_000, now: () => Date.now() });
    const gateway = makeGateway({
      readFile: vi.fn(async (path) => {
        vi.advanceTimersByTime(2_000);
        return readSuccess({ path });
      }),
    });
    const budget = { remaining: 6 };
    const run = (id: string) =>
      executeToolCall({
        ...base,
        signal: AbortSignal.timeout(120_000),
        call: call(id, "read_file", { path: `src/${id}.ts` }),
        gateway,
        budget,
        runBudget,
        reserveMs: 10_000,
      });

    expect((await run("t1")).outcome.ok).toBe(true); // 11 s left
    expect((await run("t2")).outcome.ok).toBe(true); // 9 s left
    const third = await run("t3");
    expect(third.outcome).toMatchObject({ ok: false, code: "budget_exhausted" });
    expect(gateway.readFile).toHaveBeenCalledTimes(2);
    runBudget.dispose();
  } finally {
    vi.useRealTimers();
  }
});
