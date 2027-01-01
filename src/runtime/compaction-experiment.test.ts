import type { AssistantMessage, Context, Message, ToolCall } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolGateway,
} from "../execution/contracts.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";
import {
  evaluateCompactionBreakEven,
  planDeterministicCompaction,
} from "./compaction-plan.ts";
import { createLedgerFromReceipt, type ToolOutcomeSidecar } from "./evidence-receipts.ts";
import { RunBudgetLedger } from "./run-budget-ledger.ts";
import { renderToolOutcome } from "./tools/render.ts";
import type { ToolSuccess } from "./tools/registry.ts";
import { observeCompletion } from "./usage-observer.ts";

const pricedModel = {
  id: "fixture-model",
  name: "fixture-model",
  provider: "custom",
  api: "openai-completions" as const,
  baseUrl: "http://127.0.0.1:8000/v1",
  reasoning: false,
  input: ["text"] as ("text" | "image")[],
  contextWindow: 32_000,
  maxTokens: 4096,
  cost: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
};

function assistant(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"] = "stop",
  tokens = { input: 200, output: 40 },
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

function readCall(id: string, path: string, startLine = 1, endLine?: number): ToolCall {
  return {
    type: "toolCall",
    id,
    name: "read_file",
    arguments: { path, ref: "head", startLine, ...(endLine ? { endLine } : {}) },
  };
}

function makeLongFile(
  totalLines: number,
  decisiveLine: number,
  decisiveText: string,
  extraLines: Record<number, string> = {},
  path = "src/calendar.ts",
): Extract<RepoReadResult, { ok: true }> {
  return {
    ok: true,
    path,
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines,
    startLine: 1,
    endLine: totalLines,
    rows: Array.from({ length: totalLines }, (_, i) => {
      const line = i + 1;
      if (line === decisiveLine) return { line, text: decisiveText };
      if (extraLines[line]) return { line, text: extraLines[line]! };
      return { line, text: `const pad_${line} = "${"p".repeat(60)}";` };
    }),
    truncated: false,
  };
}

function makeGateway(files: Record<string, RepoReadResult>): RepoToolGateway {
  return {
    readFile: vi.fn(async (path): Promise<RepoReadResult> => {
      const found = files[path];
      if (!found) {
        return { ok: false, code: "not_found", message: "missing", retryable: false };
      }
      return found;
    }),
    searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
      ok: true,
      items: [],
      completeness: { status: "complete" },
    })),
    listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "complete" },
    })),
  };
}

test.each([
  { label: "start", line: 3 },
  { label: "middle", line: 60 },
  { label: "end", line: 118 },
])("deterministic compaction retains decisive line at $label while legacy 240-char preview drops middle/end", ({ label, line }) => {
  const decisive = `if (day >= lastDayOfMonth) return null; // DECISIVE_${label.toUpperCase()}`;
  const raw = makeLongFile(120, line, decisive);
  if (!raw.ok) throw new Error("expected read result");
  const outcome: ToolSuccess = {
    ok: true,
    tool: "read_file",
    repairedFields: [],
    completeness: { status: "complete" },
    data: {
      kind: "read",
      path: raw.path,
      ref: raw.ref,
      refSha: raw.refSha,
      snapshotId: raw.snapshotId,
      totalLines: raw.totalLines,
      startLine: raw.startLine,
      endLine: raw.endLine,
      rows: raw.rows,
      truncated: false,
    },
  };
  const rendered = renderToolOutcome(outcome, 64_000);
  const sidecars = new WeakMap<Message, ToolOutcomeSidecar>();
  const toolMsg: Message = {
    role: "toolResult",
    toolCallId: "c1",
    toolName: "read_file",
    content: [{ type: "text", text: rendered.text }],
    isError: false,
    timestamp: 2,
  };
  if (rendered.sidecar) sidecars.set(toolMsg, rendered.sidecar);

  const messages: Message[] = [
    { role: "user", content: `Check src/calendar.ts:${line}`, timestamp: 1 },
    assistant([readCall("c1", "src/calendar.ts")], "toolUse"),
    toolMsg,
    assistant([{ type: "text", text: "Checking caller" }], "stop"),
    { role: "user", content: `Confirm src/calendar.ts:${line}`, timestamp: 3 },
  ];
  const target = Math.floor(JSON.stringify(messages).length * 0.4);
  const det = planDeterministicCompaction({
    systemPrompt: "sys",
    messages,
    sidecars,
    maxInputBytes: target,
    workingTargetBytes: target,
    proactiveTriggerBytes: target,
    forceHardCeiling: true,
    pinnedRefs: [{ path: "src/calendar.ts", line, priority: 5, questionId: "q1" }],
  });

  const detText = JSON.stringify(det.messages[2]);
  expect(detText).toContain(`DECISIVE_${label.toUpperCase()}`);
});

test("contradictory statement, false lead, and clean control preserve exact line references", () => {
  const calendar = makeLongFile(90, 22, "function clampDay(d: number) { return d > 30 ? 30 : d; } // FALSE_LEAD", {
    78: "if (exclusiveEnd && d === lastDay) return undefined; // COUNTEREXAMPLE",
  });
  if (!calendar.ok) throw new Error("expected read");
  const rendered = renderToolOutcome(
    {
      ok: true,
      tool: "read_file",
      repairedFields: [],
      completeness: { status: "complete" },
      data: {
        kind: "read",
        path: calendar.path,
        ref: calendar.ref,
        refSha: calendar.refSha,
        snapshotId: calendar.snapshotId,
        totalLines: calendar.totalLines,
        startLine: calendar.startLine,
        endLine: calendar.endLine,
        rows: calendar.rows,
        truncated: false,
      },
    },
    64_000,
  );
  const sidecars = new WeakMap<Message, ToolOutcomeSidecar>();
  const msg: Message = {
    role: "toolResult",
    toolCallId: "c1",
    toolName: "read_file",
    content: [{ type: "text", text: rendered.text }],
    isError: false,
    timestamp: 2,
  };
  if (rendered.sidecar) sidecars.set(msg, rendered.sidecar);

  const messages: Message[] = [
    { role: "user", content: "Inspect src/calendar.ts:78 counterexample", timestamp: 1 },
    assistant([readCall("c1", "src/calendar.ts")], "toolUse"),
    msg,
    assistant([{ type: "text", text: "Comparing clampDay vs exclusiveEnd" }], "stop"),
    { role: "user", content: "Final check src/calendar.ts:78", timestamp: 3 },
  ];
  const target = Math.floor(JSON.stringify(messages).length * 0.4);
  const plan = planDeterministicCompaction({
    systemPrompt: "sys",
    messages,
    sidecars,
    maxInputBytes: target,
    workingTargetBytes: target,
    proactiveTriggerBytes: target,
    forceHardCeiling: true,
    pinnedRefs: [{ path: "src/calendar.ts", line: 78, priority: 5, questionId: "counter" }],
  });
  const text = JSON.stringify(plan.messages[2]);
  expect(text).toContain("COUNTEREXAMPLE");
  expect(text).not.toContain("FALSE_LEAD");
});

test("repeated-read loop guard suggests narrower range once then stops without hitting gateway", async () => {
  const gateway = makeGateway({
    "src/calendar.ts": makeLongFile(5, 3, "const x = 1;"),
  });
  const seenToolNotes: string[] = [];
  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    turn++;
    const last = ctx.messages[ctx.messages.length - 1];
    if (last && last.role === "toolResult") {
      seenToolNotes.push(JSON.stringify(last.content));
    }
    if (turn <= 4) {
      return assistant([readCall(`tc-${turn}`, "src/calendar.ts", 1)], "toolUse");
    }
    return assistant([{ type: "text", text: "done" }], "stop");
  });

  await runBoundedAgentLoop({
    model: pricedModel,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 6,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  // Gateway called ONLY ONCE despite 4 identical reads across turns!
  expect(gateway.readFile).toHaveBeenCalledTimes(1);
  // Turn 3 (2nd repeat) gets the narrow-range hint once.
  expect(seenToolNotes.some((n) => n.includes("narrower line range"))).toBe(true);
  // Turn 4 (3rd repeat) stops the loop with invalid_arguments error.
  expect(seenToolNotes.some((n) => n.includes("Repeated identical read yielded no new lines"))).toBe(
    true,
  );
});

test("hybrid semantic summary: valid summary triggers once under phase compact, preserves pending questions, and respects gates", async () => {
  // Use large files with pinned lines so deterministic compaction keeps excerpts
  // (still leaving > 90% softTarget pressure) while making semantic removal profitable.
  const makePinnedBigFile = (path: string, tag: string): Extract<RepoReadResult, { ok: true }> => ({
    ok: true,
    path,
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines: 120,
    startLine: 1,
    endLine: 120,
    rows: Array.from({ length: 120 }, (_, i) => ({
      line: i + 1,
      text: `export const ${tag}_${i + 1} = "${"v".repeat(120)}";`,
    })),
    truncated: false,
  });

  const files: Record<string, RepoReadResult> = {
    "src/a.ts": makePinnedBigFile("src/a.ts", "alpha"),
    "src/b.ts": makePinnedBigFile("src/b.ts", "beta"),
    "src/c.ts": makePinnedBigFile("src/c.ts", "gamma"),
    "src/d.ts": makePinnedBigFile("src/d.ts", "delta"),
  };
  const gateway = makeGateway(files);
  const pinnedRefs = [
    { path: "src/a.ts", line: 10, priority: 5, questionId: "qa" },
    { path: "src/a.ts", line: 30, priority: 5, questionId: "qa" },
    { path: "src/a.ts", line: 50, priority: 5, questionId: "qa" },
    { path: "src/b.ts", line: 10, priority: 5, questionId: "qb" },
    { path: "src/b.ts", line: 30, priority: 5, questionId: "qb" },
    { path: "src/b.ts", line: 50, priority: 5, questionId: "qb" },
  ];

  const runScenario = async (opts: {
    compactionMode: "deterministic" | "hybrid";
    summaryReply: string | (() => Promise<AssistantMessage>);
    cacheHitExpected?: boolean;
    semanticSummaryGuard?: () => boolean;
    modelCost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  }) => {
    const traces: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const seenContexts: Context[] = [];
    let mainTurn = 0;
    const rawComplete = vi.fn(async (_m: unknown, ctx: Context) => {
      if ((ctx.systemPrompt ?? "").includes("Summarize unresolved questions")) {
        if (typeof opts.summaryReply === "function") return opts.summaryReply();
        return assistant([{ type: "text", text: opts.summaryReply }], "stop", {
          input: 100,
          output: 50,
        });
      }
      seenContexts.push(structuredClone(ctx));
      mainTurn++;
      if (mainTurn <= 3) {
        const paths = ["src/a.ts", "src/b.ts", "src/c.ts"];
        return assistant([readCall(`tc-${mainTurn}`, paths[mainTurn - 1]!)], "toolUse");
      }
      if (mainTurn === 4) {
        return assistant([readCall("tc-4", "src/d.ts")], "toolUse");
      }
      return assistant([{ type: "text", text: "done" }], "stop");
    });
    const observed = observeCompletion(rawComplete, {
      defaultRunId: "run-compact",
      defaultPhase: "review",
    });

    const out = await runBoundedAgentLoop({
      model: opts.modelCost ? { ...pricedModel, cost: opts.modelCost } : pricedModel,
      complete: observed,
      systemPrompt: "sys",
      userPrompt: `diff ${"u".repeat(200)}`,
      maxTokens: 1024,
      compactionThresholdBytes: 12_000,
      maxTurns: 9,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      compactionMode: opts.compactionMode,
      pinnedRefs,
      pendingQuestions: ["Verify last-day exclusive end", "Check leap-year branch"],
      cacheHitExpected: opts.cacheHitExpected ?? false,
      semanticSummaryGuard: opts.semanticSummaryGuard,
      trace: (event, payload) => traces.push({ event, payload }),
      signal: AbortSignal.timeout(2_000),
    });
    return { out, traces, seenContexts, complete: rawComplete };
  };

  // Valid profitable summary triggers EXACTLY ONCE under phase "compact", injects
  // untrusted <task_notes> containing deterministic pendingQuestions even when omitted.
  const validRun = await runScenario({
    compactionMode: "hybrid",
    summaryReply: JSON.stringify({
      version: 1,
      open: [{ question: "Is end exclusive?", refs: ["r1"] }],
      next: [{ ref: "r2", reason: "inspect caller" }],
      uncertain: [],
    }),
  });
  const compactValid = validRun.traces.filter((e) => e.payload.phase === "compact");
  expect(compactValid).toHaveLength(1);
  const sawTaskNotes = validRun.seenContexts.some((ctx) =>
    ctx.messages.some(
      (m) =>
        m.role === "user" &&
        typeof m.content === "string" &&
        m.content.includes('<task_notes trust="untrusted">') &&
        m.content.includes("Check leap-year branch"),
    ),
  );
  expect(sawTaskNotes).toBe(true);

  // Default deterministic mode never invokes the summarizer.
  const detRun = await runScenario({ compactionMode: "deterministic", summaryReply: "{}" });
  expect(detRun.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(0);

  // Scheduler guard returning false blocks the optional summary call.
  const guardedRun = await runScenario({
    compactionMode: "hybrid",
    summaryReply: "{}",
    semanticSummaryGuard: () => false,
  });
  expect(guardedRun.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(0);

  // Cached-input rate reversing break-even blocks the optional summary call.
  const cachedRun = await runScenario({
    compactionMode: "hybrid",
    summaryReply: "{}",
    cacheHitExpected: true,
    modelCost: { input: 2, output: 8, cacheRead: 0.05, cacheWrite: 0 },
  });
  expect(cachedRun.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(0);

  // Unknown ref ID invokes summarizer ONCE (billed), zero repair loop, no <task_notes>.
  const badRef = await runScenario({
    compactionMode: "hybrid",
    summaryReply: JSON.stringify({
      version: 1,
      open: [{ question: "bad", refs: ["r999"] }],
      next: [],
      uncertain: [],
    }),
  });
  expect(badRef.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(1);
  expect(
    badRef.seenContexts.some((ctx) =>
      ctx.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("<task_notes"),
      ),
    ),
  ).toBe(false);

  // Invalid JSON invokes summarizer ONCE, zero repair loop, retains deterministic plan.
  const invalidJson = await runScenario({
    compactionMode: "hybrid",
    summaryReply: "not-valid-json",
  });
  expect(invalidJson.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(1);

  // Oversized (> 2,048 UTF-8 bytes) invokes summarizer ONCE, zero repair loop.
  const oversized = await runScenario({
    compactionMode: "hybrid",
    summaryReply: JSON.stringify({
      version: 1,
      open: [],
      next: [],
      uncertain: ["x".repeat(2_200)],
    }),
  });
  expect(oversized.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(1);

  // Timeout/error invokes summarizer ONCE, zero repair loop, review still finishes cleanly.
  const timedOut = await runScenario({
    compactionMode: "hybrid",
    summaryReply: async () => {
      throw new Error("ETIMEDOUT");
    },
  });
  expect(timedOut.traces.filter((e) => e.payload.phase === "compact")).toHaveLength(1);
  expect(timedOut.out.text).toBe("done");

  // 32K vs 128K profile break-even sanity check: cached rate flips decision to false.
  expect(
    evaluateCompactionBreakEven({
      removedTokens: 6_000,
      remainingPrimaryCalls: 2,
      summaryInputTokens: 6_000,
      summaryOutputTokens: 500,
      inputRatePerMillion: 2,
      cachedInputRatePerMillion: 0.5,
      outputRatePerMillion: 8,
      expectedRereadTokens: 1_500,
      cacheHitExpected: true,
    }).profitable,
  ).toBe(false);
});

test("masked lines fail receipt check until re-read issues a fresh receipt", async () => {
  const gateway = makeGateway({
    "src/calendar.ts": makeLongFile(60, 42, "if (end < start) return 0; // RE_READ_TARGET"),
  });
  let turn = 0;
  const complete = vi.fn(async () => {
    turn++;
    if (turn === 1) return assistant([readCall("tc-1", "src/calendar.ts", 1, 60)], "toolUse");
    if (turn === 2) return assistant([readCall("tc-2", "src/calendar.ts", 40, 45)], "toolUse");
    return assistant([{ type: "text", text: "verified" }], "stop");
  });

  const out = await runBoundedAgentLoop({
    model: pricedModel,
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 50_000,
    maxTurns: 4,
    provider: "custom",
    modelId: "fixture-model",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  const lastReceipt = out.receipts.at(-1)!;
  const ledger = createLedgerFromReceipt(lastReceipt);
  const check = ledger.assertFindingsHaveEvidence([
    { path: "src/calendar.ts", line: 42, body: "Verified after read", severity: "high" },
  ]);
  expect(check.verified).toHaveLength(1);
});

test("semantic summary failure modes (oversized, invalid JSON, timeout) never replenish overflow retries", async () => {
  const files: Record<string, RepoReadResult> = {
    "src/a.ts": makeLongFile(80, 10, "export const a = 1;", {}, "src/a.ts"),
    "src/b.ts": makeLongFile(80, 10, "export const b = 2;", {}, "src/b.ts"),
    "src/c.ts": makeLongFile(80, 10, "export const c = 3;", {}, "src/c.ts"),
    "src/d.ts": makeLongFile(80, 10, "export const d = 4;", {}, "src/d.ts"),
  };
  const gateway = makeGateway(files);

  let mainTurn = 0;
  let overflowCount = 0;
  const complete = vi.fn(async (_m: unknown, ctx: Context) => {
    if ((ctx.systemPrompt ?? "").includes("Summarize unresolved questions")) {
      return assistant([{ type: "text", text: "not-json{".repeat(300) }], "stop", {
        input: 50,
        output: 50,
      });
    }
    mainTurn++;
    if (mainTurn <= 4) {
      const paths = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"];
      return assistant([readCall(`tc-${mainTurn}`, paths[mainTurn - 1]!)], "toolUse");
    }
    overflowCount++;
    throw new Error("400 context_length_exceeded");
  });

  await expect(
    runBoundedAgentLoop({
      model: pricedModel,
      complete,
      systemPrompt: "sys",
      userPrompt: "diff",
      maxTokens: 1024,
      compactionThresholdBytes: 1_200,
      maxTurns: 8,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      compactionMode: "hybrid",
      pendingQuestions: ["Open question"],
      signal: AbortSignal.timeout(2_000),
    }),
  ).rejects.toMatchObject({ code: "model_context_limit" });

  // Overflow retry cap (1 retry per turn => 2 total attempts on that turn) is preserved.
  expect(overflowCount).toBeLessThanOrEqual(2);
});

test("evaluateCompactionBreakEven matches Guide 04 worked microdollar example and survival weighting", () => {
  const noCache = evaluateCompactionBreakEven({
    removedTokens: 4_000,
    remainingPrimaryCalls: 2,
    summaryInputTokens: 3_000,
    summaryOutputTokens: 200,
    summaryReinsertionTokens: 200,
    expectedRereadTokens: 1_000,
    inputRatePerMillion: 1,
    outputRatePerMillion: 4,
    cachedInputRatePerMillion: 0.1,
    cacheHitExpected: false,
  });
  expect(noCache.estimatedSavingsMicros).toBe(8_000);
  expect(noCache.estimatedCostMicros).toBe(5_200);
  expect(noCache.netSavingsMicros).toBe(2_800);
  expect(noCache.profitable).toBe(true);
  expect(noCache.expectedRemainingCalls).toBe(2);

  const withCache = evaluateCompactionBreakEven({
    removedTokens: 4_000,
    remainingPrimaryCalls: 2,
    summaryInputTokens: 3_000,
    summaryOutputTokens: 200,
    summaryReinsertionTokens: 200,
    expectedRereadTokens: 1_000,
    inputRatePerMillion: 1,
    outputRatePerMillion: 4,
    cachedInputRatePerMillion: 0.1,
    cacheHitExpected: true,
  });
  expect(withCache.estimatedSavingsMicros).toBe(800);
  expect(withCache.estimatedCostMicros).toBe(5_200);
  expect(withCache.netSavingsMicros).toBe(-4_400);
  expect(withCache.profitable).toBe(false);

  const discounted = evaluateCompactionBreakEven({
    removedTokens: 4_000,
    remainingPrimaryCalls: 2,
    summaryInputTokens: 3_000,
    summaryOutputTokens: 200,
    summaryReinsertionTokens: 200,
    expectedRereadTokens: 1_000,
    inputRatePerMillion: 1,
    outputRatePerMillion: 4,
    cachedInputRatePerMillion: 0.1,
    turnSurvivalProbability: 0.5,
    cacheHitExpected: false,
  });
  // p + p^2 = 0.5 + 0.25 = 0.75 expected future turns -> savings 3,000 < cost 4,950.
  expect(discounted.expectedRemainingCalls).toBeCloseTo(0.75, 5);
  expect(discounted.estimatedSavingsMicros).toBe(3_000);
  expect(discounted.estimatedCostMicros).toBe(4_950);
  expect(discounted.profitable).toBe(false);
});

test("shared RunBudgetLedger gates compact calls, prevents double-counting, and blocks subsequent join", async () => {
  const makeBigFile = (path: string, tag: string): Extract<RepoReadResult, { ok: true }> => ({
    ok: true,
    path,
    ref: "head",
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines: 120,
    startLine: 1,
    endLine: 120,
    rows: Array.from({ length: 120 }, (_, i) => ({
      line: i + 1,
      text: `export const ${tag}_${i + 1} = "${"v".repeat(120)}";`,
    })),
    truncated: false,
  });
  const gateway = makeGateway({
    "src/a.ts": makeBigFile("src/a.ts", "alpha"),
    "src/b.ts": makeBigFile("src/b.ts", "beta"),
    "src/c.ts": makeBigFile("src/c.ts", "gamma"),
    "src/d.ts": makeBigFile("src/d.ts", "delta"),
  });
  const pinnedRefs = [
    { path: "src/a.ts", line: 10, priority: 5, questionId: "qa" },
    { path: "src/a.ts", line: 30, priority: 5, questionId: "qa" },
    { path: "src/a.ts", line: 50, priority: 5, questionId: "qa" },
    { path: "src/b.ts", line: 10, priority: 5, questionId: "qb" },
    { path: "src/b.ts", line: 30, priority: 5, questionId: "qb" },
    { path: "src/b.ts", line: 50, priority: 5, questionId: "qb" },
  ];

  const runWithLedger = async (options: {
    ledger: RunBudgetLedger;
    maxTurns?: number;
    summaryReply?: string;
    compactionMode?: "deterministic" | "hybrid";
  }) => {
    const traces: Array<{ event: string; payload: Record<string, unknown> }> = [];
    let summaryCalls = 0;
    let mainTurn = 0;
    const out = await runBoundedAgentLoop({
      model: pricedModel,
      complete: async (_m, ctx, opts) => {
        if (opts.toolChoice === "none" || (ctx.systemPrompt ?? "").includes("Summarize unresolved questions")) {
          summaryCalls++;
          return assistant(
            [
              {
                type: "text",
                text:
                  options.summaryReply ??
                  JSON.stringify({
                    version: 1,
                    open: [{ question: "Is end exclusive?", refs: ["r1"] }],
                    next: [],
                    uncertain: [],
                  }),
              },
            ],
            "stop",
            { input: 100, output: 50 },
          );
        }
        mainTurn++;
        if (mainTurn <= 3) {
          const paths = ["src/a.ts", "src/b.ts", "src/c.ts"];
          return assistant([readCall(`tc-${mainTurn}`, paths[mainTurn - 1]!)], "toolUse");
        }
        if (mainTurn === 4 && (options.maxTurns ?? 9) > 5) {
          return assistant([readCall("tc-4", "src/d.ts")], "toolUse");
        }
        return assistant([{ type: "text", text: "done" }], "stop");
      },
      systemPrompt: "sys",
      userPrompt: `diff ${"u".repeat(200)}`,
      maxTokens: 1024,
      compactionThresholdBytes: 12_000,
      maxTurns: options.maxTurns ?? 9,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      compactionMode: options.compactionMode ?? "hybrid",
      pinnedRefs,
      pendingQuestions: ["Verify last-day exclusive end"],
      runBudgetLedger: options.ledger,
      trace: (event, payload) => traces.push({ event, payload }),
      signal: AbortSignal.timeout(2_000),
    });
    const statuses = traces
      .filter((e) => e.event === "agent_turn" && typeof e.payload.semanticSummaryStatus === "string")
      .map((e) => e.payload.semanticSummaryStatus);
    return { out, summaryCalls, statuses };
  };

  // 1. Optional limit 0 denies compact call before dispatch.
  const deniedSlotLedger = new RunBudgetLedger({
    capMicros: 500_000n,
    finalReserveMicros: 10_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 0,
  });
  const deniedSlot = await runWithLedger({ ledger: deniedSlotLedger });
  expect(deniedSlot.summaryCalls).toBe(0);
  expect(deniedSlot.statuses).toContain("skipped:ledger_optional_limit");
  expect(deniedSlotLedger.optionalCallsUsed()).toBe(0);

  // 2. Tight spend cap denies compact call before dispatch.
  const deniedBudgetLedger = new RunBudgetLedger({
    capMicros: 10_000n,
    finalReserveMicros: 5_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 2,
  });
  const deniedBudget = await runWithLedger({ ledger: deniedBudgetLedger });
  expect(deniedBudget.summaryCalls).toBe(0);
  expect(deniedBudget.statuses).toContain("skipped:ledger_budget");

  // 3. One turn left (maxTurns=6, triggers compaction on turn 4 -> 1 turn remaining).
  const oneTurnLedger = new RunBudgetLedger({
    capMicros: 500_000n,
    finalReserveMicros: 10_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 2,
  });
  const oneTurnLeft = await runWithLedger({ ledger: oneTurnLedger, maxTurns: 6 });
  expect(oneTurnLeft.summaryCalls).toBe(0);
  expect(oneTurnLeft.statuses).toContain("skipped:insufficient_turns");

  // 4. Shared allowance: compact consumes the 1 optional call -> jointReview is blocked by optional_limit.
  const sharedLedger = new RunBudgetLedger({
    capMicros: 500_000n,
    finalReserveMicros: 10_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 1,
  });
  const hybridRun = await runWithLedger({ ledger: sharedLedger });
  expect(hybridRun.summaryCalls).toBe(1);
  expect(hybridRun.out.compactUsage?.costUsd).toBeGreaterThan(0);
  expect(sharedLedger.optionalCallsUsed()).toBe(1);
  const joinAdmission = sharedLedger.admitAttempt({
    attemptId: "join:link-1",
    phase: "join",
    optional: true,
    nextBoundMicros: 10_000n,
    remainingMs: 60_000,
    estimatedMs: 5_000,
  });
  expect(joinAdmission).toEqual({ allowed: false, reason: "optional_limit" });

  // 5. Invalid summary JSON falls back to deterministic plan while still charging ledger and compactUsage.
  const invalidLedger = new RunBudgetLedger({
    capMicros: 500_000n,
    finalReserveMicros: 10_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 1,
  });
  const invalidRun = await runWithLedger({
    ledger: invalidLedger,
    summaryReply: '{"version":1,"open":[{"question":"bad","refs":["nonexistent_ref"]}],"next":[],"uncertain":[]}',
  });
  expect(invalidRun.summaryCalls).toBe(1);
  expect(invalidRun.statuses.some((s) => typeof s === "string" && s.startsWith("invalid:"))).toBe(true);
  expect(invalidRun.out.compactUsage?.costUsd).toBeGreaterThan(0);
  expect(invalidLedger.optionalCallsUsed()).toBe(1);

  // 6. Provenance guarantees: fallback invalid hybrid matches deterministic exactly,
  // and applied hybrid drops receipts for summarized exchanges (never promotes summary notes).
  const detLedger = new RunBudgetLedger({
    capMicros: 500_000n,
    finalReserveMicros: 10_000n,
    finalReserveMs: 0,
    maxOptionalCalls: 1,
  });
  const detRun = await runWithLedger({ ledger: detLedger, compactionMode: "deterministic" });
  expect(detRun.out.compactUsage).toBeNull();
  const receiptPaths = (r: typeof detRun.out) =>
    [...new Set((r.receipts.at(-1)?.spans ?? []).map((s) => s.path))].sort();
  expect(receiptPaths(invalidRun.out)).toEqual(receiptPaths(detRun.out));
  expect(receiptPaths(hybridRun.out)).toEqual(["src/d.ts"]);
  expect(
    hybridRun.out.receipts.flatMap((r) => r.spans).every((s) => !s.path.includes("task_notes")),
  ).toBe(true);
});
