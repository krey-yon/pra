import type { AssistantMessage, Context, ToolCall } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolGateway,
  Run,
  Snapshot,
} from "../execution/contracts.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";
import { createGeneration } from "./generation.ts";
import {
  buildInitialOpenQuestions,
  formatScopedRef,
  MAX_OPEN_QUESTIONS_PER_PASS,
  MAX_REFS_PER_QUESTION,
  OpenQuestionRegistry,
  parseScopedRef,
} from "./open-questions.ts";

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
  path: string,
  totalLines: number,
  overrides: Record<number, string> = {},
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
      return {
        line,
        text: overrides[line] ?? `const pad_${line} = "${"p".repeat(64)}";`,
      };
    }),
    truncated: false,
  };
}

function makeGateway(
  files: Record<string, RepoReadResult>,
  searchItems: Array<{ path: string; fragment: string }> = [],
): RepoToolGateway {
  return {
    readFile: vi.fn(async (path): Promise<RepoReadResult> => {
      return (
        files[path] ?? { ok: false, code: "not_found", message: "missing", retryable: false }
      );
    }),
    searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
      ok: true,
      items: searchItems,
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

test("buildInitialOpenQuestions returns empty for ordinary changed lines alone", () => {
  const questions = buildInitialOpenQuestions({
    head: "head-sha",
    bundleFiles: [
      {
        path: "src/log.ts",
        patch: "@@ -10,1 +10,1 @@\n-console.log('old');\n+console.log('new');",
        changedLines: [10],
      },
    ],
  });
  expect(questions).toEqual([]);
});

test("buildInitialOpenQuestions extracts bounded caller, conversion, and open prior-fix questions", () => {
  const questions = buildInitialOpenQuestions({
    head: "head-sha",
    bundleFiles: [
      {
        path: "src/list.ts",
        patch: [
          "@@ -1,4 +1,5 @@",
          " export function listPages(cursor: number) {",
          "-  return -1;",
          "+  return 0;",
          " }",
        ].join("\n"),
        changedLines: [3],
      },
    ],
    impactSummary: [
      "- `listPages` (src/list.ts) | callers: src/adapter.ts:14 (normalizeCursor), src/view.ts:22 (render), src/a.ts:1 (f1), src/b.ts:2 (f2), src/c.ts:3 (f3)",
      "- `otherFn` (src/list.ts) | callers: src/d.ts:4 (f4)",
      "- `thirdFn` (src/list.ts) | callers: src/e.ts:5 (f5)",
      "- `fourthFn` (src/list.ts) | callers: src/f.ts:6 (f6)",
    ].join("\n"),
    priorFindings: [
      {
        fingerprint: "fp-open",
        path: "src/list.ts",
        line: 2,
        severity: "high",
        body: "Empty cursor skips reset",
        status: "open",
        headSha: "prev-sha",
      },
      {
        fingerprint: "fp-dismissed",
        path: "src/list.ts",
        line: 4,
        severity: "low",
        body: "Already dismissed",
        status: "dismissed",
        headSha: "prev-sha",
      },
    ],
  });

  expect(questions.length).toBeLessThanOrEqual(MAX_OPEN_QUESTIONS_PER_PASS);
  expect(questions.some((q) => q.question.kind === "prior-fix")).toBe(true);
  expect(questions.some((q) => q.question.kind === "conversion")).toBe(true);
  expect(questions.some((q) => q.question.id.includes("fp-dismissed"))).toBe(false);
  for (const item of questions) {
    expect(item.question.requiredRefs.length).toBeLessThanOrEqual(MAX_REFS_PER_QUESTION);
    expect(item.question.head).toBe("head-sha");
  }
});

test("scoped refs reject mismatched heads and retain contraryRefs with higher pin priority", () => {
  const valid = formatScopedRef("head-1", "src/adapter.ts", 14);
  expect(parseScopedRef(valid, "head-1")).toEqual({
    head: "head-1",
    path: "src/adapter.ts",
    startLine: 14,
    endLine: 14,
  });
  expect(parseScopedRef(valid, "head-2")).toBeNull();
  expect(parseScopedRef("head-1:../escape.ts:1", "head-1")).toBeNull();

  const registry = new OpenQuestionRegistry({
    head: "head-1",
    initial: [
      {
        question: {
          id: "q1",
          head: "head-1",
          kind: "conversion",
          ask: "Does adapter normalize cursor 0?",
          requiredRefs: [formatScopedRef("head-1", "src/list.ts", 3)],
          contraryRefs: [valid],
          status: "open",
          impact: "high",
        },
      },
    ],
  });

  const pins = registry.derivePinnedRefs();
  expect(pins).toHaveLength(2);
  const reqPin = pins.find((p) => p.path === "src/list.ts")!;
  const contraryPin = pins.find((p) => p.path === "src/adapter.ts")!;
  expect(contraryPin.priority).toBeGreaterThan(reqPin.priority);
});

test("recordToolOutcome closes disproved callers, empty searches, and marks missing files unavailable", () => {
  const registry = new OpenQuestionRegistry({
    head: "head-sha",
    initial: [
      {
        question: {
          id: "q-conv",
          head: "head-sha",
          kind: "conversion",
          ask: "Does adapter normalize cursor 0?",
          requiredRefs: [formatScopedRef("head-sha", "src/list.ts", 3)],
          contraryRefs: [],
          status: "open",
          impact: "high",
        },
        hint: { targetPath: "src/adapter.ts", targetSymbol: "listPages", producerPath: "src/list.ts" },
      },
      {
        question: {
          id: "q-search",
          head: "head-sha",
          kind: "caller",
          ask: "Are there any callers of orphanFn?",
          requiredRefs: [formatScopedRef("head-sha", "src/list.ts", 8)],
          contraryRefs: [],
          status: "open",
          impact: "medium",
        },
        hint: { targetSymbol: "orphanFn", producerPath: "src/list.ts" },
      },
      {
        question: {
          id: "q-missing",
          head: "head-sha",
          kind: "caller",
          ask: "Does deleted.ts call listPages?",
          requiredRefs: [formatScopedRef("head-sha", "src/deleted.ts", 1)],
          contraryRefs: [],
          status: "open",
          impact: "low",
        },
        hint: { targetPath: "src/deleted.ts", targetSymbol: "listPages", producerPath: "src/list.ts" },
      },
    ],
  });

  // Adapter read normalizes cursor zero -> closes q-conv with contrary ref.
  registry.recordToolOutcome({
    head: "head-sha",
    callArgs: { path: "src/adapter.ts" },
    outcome: {
      ok: true,
      tool: "read_file",
      repairedFields: [],
      completeness: { status: "complete" },
      data: {
        kind: "read",
        path: "src/adapter.ts",
        ref: "head",
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: 10,
        startLine: 1,
        endLine: 10,
        rows: [
          { line: 4, text: "if (cursor === 0) return END_MARKER;" },
        ],
        truncated: false,
      },
    },
  });
  expect(registry.getAll().find((q) => q.id === "q-conv")?.status).toBe("answered");
  expect(registry.getAll().find((q) => q.id === "q-conv")?.contraryRefs).toEqual([
    "head-sha:src/adapter.ts:4",
  ]);

  // Complete search with zero external matches -> closes q-search.
  registry.recordToolOutcome({
    head: "head-sha",
    callArgs: { query: "orphanFn" },
    outcome: {
      ok: true,
      tool: "search_code",
      repairedFields: [],
      completeness: { status: "complete" },
      data: { kind: "search", query: "orphanFn", matches: [] },
    },
  });
  expect(registry.getAll().find((q) => q.id === "q-search")?.status).toBe("answered");

  // Missing file -> marks q-missing unavailable.
  registry.recordToolOutcome({
    head: "head-sha",
    callArgs: { path: "src/deleted.ts" },
    outcome: { ok: false, code: "not_found", message: "missing", retryable: false },
  });
  expect(registry.getAll().find((q) => q.id === "q-missing")?.status).toBe("unavailable");
  expect(registry.derivePendingQuestions()).toEqual([]);
  expect(registry.derivePinnedRefs()).toEqual([]);
});

test("Probe 5 contract: plain diff buys 0 summaries, open caller question opens hybrid gate, disproved caller closes it", async () => {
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
  const fileA = makeBigFile("src/a.ts", "alpha");
  const fileB = makeBigFile("src/b.ts", "beta");
  const fileC = makeBigFile("src/c.ts", "gamma");
  const fileD = makeBigFile("src/d.ts", "delta");
  const adapterClean = makeLongFile("src/adapter.ts", 20, {
    10: "export function adapt(cursor: number) { if (cursor === 0) return END_MARKER; return cursor; }",
  });

  const runCase = async (options: {
    registry: OpenQuestionRegistry;
    readAdapterFirst: boolean;
  }) => {
    const traceEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const trace = (event: string, payload: Record<string, unknown>) => {
      traceEvents.push({ event, payload });
    };
    const summaryCalls: Context[] = [];
    let turn = 0;
    const res = await runBoundedAgentLoop({
      model: pricedModel,
      complete: async (_m, ctx, opts) => {
        if (opts.toolChoice === "none") {
          summaryCalls.push(ctx);
          return assistant(
            [{ type: "text", text: JSON.stringify({ version: 1, open: [], next: [], uncertain: [] }) }],
            "stop",
            { input: 100, output: 50 },
          );
        }
        turn++;
        if (turn === 1) return assistant([readCall("c1", "src/a.ts", 1, 120)], "toolUse");
        if (turn === 2) {
          return assistant(
            [
              readCall("c2", "src/b.ts", 1, 120),
              ...(options.readAdapterFirst ? [readCall("c-adapt", "src/adapter.ts", 1, 20)] : []),
            ],
            "toolUse",
          );
        }
        if (turn === 3) return assistant([readCall("c3", "src/c.ts", 1, 120)], "toolUse");
        if (turn === 4) return assistant([readCall("c4", "src/d.ts", 1, 120)], "toolUse");
        return assistant([{ type: "text", text: '{"summary":"ok","findings":[]}' }], "stop");
      },
      systemPrompt: "sys",
      userPrompt: `diff ${"u".repeat(200)}`,
      maxTokens: 1024,
      compactionThresholdBytes: 12_000,
      maxInputBytes: 80_000,
      maxTurns: 9,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: makeGateway({
        "src/a.ts": fileA,
        "src/b.ts": fileB,
        "src/c.ts": fileC,
        "src/d.ts": fileD,
        "src/adapter.ts": adapterClean,
      }),
      compactionMode: "hybrid",
      openQuestionRegistry: options.registry,
      reviewScope: {
        runId: "run-p5",
        headSha: "head-sha",
        bundleKey: "b0",
        pass: 0,
        role: "review",
        attempt: 1,
      },
      trace,
      signal: new AbortController().signal,
    });
    const statuses = traceEvents
      .filter((e) => e.event === "agent_turn" && typeof e.payload.semanticSummaryStatus === "string")
      .map((e) => e.payload.semanticSummaryStatus);
    return { res, summaryCalls, statuses };
  };

  // 1. Empty registry (plain diff) -> 0 summary calls, skipped (pressure resolved or no unresolved questions).
  const emptyRun = await runCase({
    registry: new OpenQuestionRegistry({ head: "head-sha" }),
    readAdapterFirst: false,
  });
  expect(emptyRun.summaryCalls).toHaveLength(0);
  expect(emptyRun.statuses.length).toBeGreaterThan(0);
  expect(emptyRun.statuses.every((s) => typeof s === "string" && s.startsWith("skipped:"))).toBe(true);

  const makeTwoOpenQuestions = () =>
    new OpenQuestionRegistry({
      head: "head-sha",
      initial: [
        {
          question: {
            id: "q-open-a",
            head: "head-sha",
            kind: "conversion",
            ask: "Does src/adapter.ts normalize cursor 0 for a.ts?",
            requiredRefs: [
              formatScopedRef("head-sha", "src/a.ts", 10),
              formatScopedRef("head-sha", "src/a.ts", 30),
              formatScopedRef("head-sha", "src/a.ts", 50),
            ],
            contraryRefs: [],
            status: "open",
            impact: "high",
          },
          hint: { targetPath: "src/adapter.ts", targetSymbol: "listPages", producerPath: "src/a.ts" },
        },
        {
          question: {
            id: "q-open-b",
            head: "head-sha",
            kind: "conversion",
            ask: "Does src/adapter.ts normalize cursor 0 for b.ts?",
            requiredRefs: [
              formatScopedRef("head-sha", "src/b.ts", 10),
              formatScopedRef("head-sha", "src/b.ts", 30),
              formatScopedRef("head-sha", "src/b.ts", 50),
            ],
            contraryRefs: [],
            status: "open",
            impact: "high",
          },
          hint: { targetPath: "src/adapter.ts", targetSymbol: "listPages", producerPath: "src/b.ts" },
        },
      ],
    });

  // 2. Unresolved caller/conversion questions -> pinned excerpts keep pressure high and hybrid gate opens.
  const openRun = await runCase({
    registry: makeTwoOpenQuestions(),
    readAdapterFirst: false,
  });
  expect(openRun.summaryCalls).toHaveLength(1);

  // 3. Disproved caller read before compaction -> closes both questions, 0 summary calls.
  const disprovedRun = await runCase({
    registry: makeTwoOpenQuestions(),
    readAdapterFirst: true,
  });
  expect(disprovedRun.summaryCalls).toHaveLength(0);
});

test("createGeneration passes live open questions into hybrid loop without creating questions for plain diffs", async () => {
  const plainSnapshot: Snapshot = {
    headSha: "head-sha",
    baseSha: "base-sha",
    title: "Update log line",
    body: "Minor text tweak",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "",
    files: [
      {
        path: "src/log.ts",
        status: "modified",
        patch: "@@ -1,2 +1,2 @@\n-export const msg = 'a';\n+export const msg = 'b';",
        changedLines: [1],
      },
    ],
    repoTools: makeGateway({
      "src/log.ts": makeLongFile("src/log.ts", 20),
    }),
  };
  const run: Run = {
    id: "run-gen-p5",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "app",
    prNumber: 7,
    command: "review",
    requestedHead: "head-sha",
    headSha: "head-sha",
    actor: "dev",
    question: null,
    dedupeKey: "review:7:head-sha",
    status: "running",
    output: null,
    attempts: 1,
  };
  const summaryCalls: Context[] = [];
  const gen = createGeneration(
    {
      provider: "custom",
      modelId: "fixture-model",
      api: "openai-completions",
      apiKey: "test-key",
      baseUrl: "http://127.0.0.1:8000/v1",
      contextWindow: 32_000,
      maxTokens: 4096,
      pricing: {
        inputPerMillion: 2,
        outputPerMillion: 8,
        cacheReadPerMillion: 0.5,
        cacheWritePerMillion: 0,
      },
    },
    async (_m, ctx, opts) => {
      if (opts.toolChoice === "none") summaryCalls.push(ctx);
      return assistant([{ type: "text", text: '{"summary":"ok","findings":[]}' }], "stop");
    },
    { compactionMode: "hybrid" },
  );
  const out = await gen.generate(run, plainSnapshot, new AbortController().signal);
  expect(out.findings).toEqual([]);
  expect(summaryCalls).toHaveLength(0);
});
