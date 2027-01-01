import { describe, expect, test, vi } from "vitest";
import type { Api, AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import {
  buildRouteKey,
  checkCalibratedInputFit,
  computeCostMicros,
  microsToUsd,
  normalizePiAssistantUsage,
  normalizeUsageBuckets,
  observeCompletion,
  predictInputTokens,
  resolvePiAdapterContract,
  signedPredictionError,
  sumKnownMicros,
  sumStrictMicros,
  UsageCalibrator,
  usdToMicros,
  withCallUsageContext,
  type UsageEvent,
} from "./usage-observer.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";

const baseModel: Model<Api> = {
  id: "gpt-4o",
  name: "GPT-4o",
  provider: "openai",
  api: "openai-completions",
  baseUrl: "https://api.openai.com/v1?secret=should-not-appear",
  contextWindow: 32_000,
  maxTokens: 2_048,
  reasoning: false,
  input: ["text"],
  cost: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2.5 },
};

function makeAssistant(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "openai",
    model: "gpt-4o",
    content: [{ type: "text", text: "ok" }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 3_000,
      output: 500,
      cacheRead: 6_000,
      cacheWrite: 1_000,
      totalTokens: 10_500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    ...overrides,
  } as AssistantMessage;
}

describe("usage-observer arithmetic and adapter contracts", () => {
  test("matches Plan 02 examples/usage.mjs specification exactly", () => {
    const inclusive = normalizeUsageBuckets("inclusive", 10_000, 6_000, 1_000, 500);
    const disjoint = normalizeUsageBuckets("disjoint", 3_000, 6_000, 1_000, 500);
    expect(inclusive).toEqual(disjoint);
    expect(normalizeUsageBuckets("inclusive", 6_000, 6_000, 1_000, 500)).toBeNull();
    expect(normalizeUsageBuckets("unknown", 10_000, 0, 0, 500)).toBeNull();
    expect(normalizeUsageBuckets("disjoint", -1, 0, 0, 10)).toBeNull();
    expect(normalizeUsageBuckets("disjoint", 1.5, 0, 0, 10)).toBeNull();

    // 3000*2 + 6000*0.5 + 1000*2.5 + 500*8 = 15500 microdollars ($0.0155)
    expect(
      computeCostMicros(inclusive, { input: 2, cacheRead: 0.5, cacheWrite: 2.5, output: 8 }),
    ).toBe("15500");
    expect(microsToUsd("15500")).toBe(0.0155);
    expect(usdToMicros(0.0155)).toBe("15500");

    // Fractional per-million rate ($0.075/M) rounds half-up cleanly with BigInt math.
    expect(
      computeCostMicros(
        { total: 100, ordinary: 100, read: 0, write: 0, output: 0 },
        { input: 0.075, cacheRead: 0, cacheWrite: 0, output: 0 },
      ),
    ).toBe("8");

    expect(predictInputTokens(35_000, []).predicted).toBe(12_256);
    expect(predictInputTokens(35_000, Array(40).fill(1)).predicted).toBe(10_756);
    expect(predictInputTokens(35_000, Array(40).fill(1.4)).predicted).toBeGreaterThan(14_000);

    expect(sumKnownMicros(["1000", null, "2500"])).toBe("3500");
    expect(sumStrictMicros(["1000", null, "2500"])).toBeNull();
    expect(sumStrictMicros(["1000", "2500"])).toBe("3500");
  });

  test("normalizes all four pinned Pi adapters and rejects unknown adapters", () => {
    for (const api of [
      "openai-completions",
      "openai-responses",
      "anthropic-messages",
      "google-generative-ai",
    ] as const) {
      expect(resolvePiAdapterContract(api)).toBe("disjoint");
      const msg = makeAssistant({
        api,
        usage: {
          input: 1_200,
          output: 400,
          cacheRead: 800,
          cacheWrite: 200,
          reasoning: 150,
          totalTokens: 2_600,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        } as AssistantMessage["usage"],
      });
      // Reasoning is already nested inside output by Pi, never double-counted.
      expect(normalizePiAssistantUsage(msg, api)).toEqual({
        total: 2_200,
        ordinary: 1_200,
        read: 800,
        write: 200,
        output: 400,
      });
    }
    expect(resolvePiAdapterContract("unknown-vendor-api")).toBe("unknown");
    expect(normalizePiAssistantUsage(makeAssistant({ api: "unknown-vendor-api" }))).toBeNull();
  });

  test("observeCompletion wraps once, shares callId with receipt, preserves privacy, and marks unknown cost uncertain", async () => {
    const events: UsageEvent[] = [];
    const traces: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const raw = vi.fn(async () => makeAssistant());
    const wrappedOnce = observeCompletion(raw, {
      onEvent: (ev) => events.push(ev),
    });
    const wrappedTwice = observeCompletion(wrappedOnce, {
      onEvent: (ev) => events.push(ev),
    });
    expect(wrappedTwice).toBe(wrappedOnce);

    const out = await runBoundedAgentLoop({
      model: baseModel,
      complete: wrappedTwice,
      systemPrompt: "secret-system-prompt",
      userPrompt: "src/secret/file.ts contents",
      maxTokens: 512,
      compactionThresholdBytes: 50_000,
      maxTurns: 1,
      provider: "openai",
      modelId: "gpt-4o",
      trace: (event, payload) => traces.push({ event, payload }),
      signal: AbortSignal.timeout(2_000),
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.callId).toBe(out.receipts[0]?.callId);
    expect(events[0]?.costMicros).toBe("15500");
    expect(events[0]?.status).toBe("known");
    expect(events[0]?.measuredInput).toBe(10_000);

    const usageTrace = traces.find((t) => t.event === "usage_observed");
    expect(usageTrace).toBeDefined();
    const serialized = JSON.stringify(usageTrace?.payload);
    expect(serialized).not.toContain("should-not-appear");
    expect(serialized).not.toContain("secret-system-prompt");
    expect(serialized).not.toContain("src/secret/file.ts");

    // Unknown rates keep status uncertain and costMicros null (never 0).
    const unknownEvents: UsageEvent[] = [];
    const unpricedModel: Model<Api> = {
      ...baseModel,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const obsUnpriced = observeCompletion(async () => makeAssistant(), {
      onEvent: (ev) => unknownEvents.push(ev),
    });
    await obsUnpriced(
      unpricedModel,
      { systemPrompt: "s", messages: [{ role: "user", content: "u", timestamp: 0 }] },
      { maxTokens: 512 },
    );
    expect(unknownEvents[0]?.status).toBe("uncertain");
    expect(unknownEvents[0]?.costMicros).toBeNull();
    expect(unknownEvents[0]?.measuredInput).toBe(10_000);
  });

  test("handles pre-dispatch abort as released, thrown/error as uncertain, and quarantines overflow routes", async () => {
    const calibrator = new UsageCalibrator();
    const routeKey = buildRouteKey({
      provider: baseModel.provider,
      modelId: baseModel.id,
      api: baseModel.api,
      baseUrl: baseModel.baseUrl,
      toolSchemaHash: "none",
    });
    for (let i = 0; i < 40; i++) {
      calibrator.recordSample(routeKey, 35_000, 10_000);
    }
    expect(calibrator.sampleCount(routeKey)).toBe(40);

    const events: UsageEvent[] = [];
    const ctx: Context = {
      systemPrompt: "sys",
      messages: [{ role: "user", content: "u".repeat(35_000), timestamp: 0 }],
    };

    const abortedObs = observeCompletion(async () => makeAssistant(), {
      calibrator,
      onEvent: (ev) => events.push(ev),
    });
    await expect(
      abortedObs(baseModel, ctx, { maxTokens: 512, signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(events[0]?.status).toBe("released");

    const overflowObs = observeCompletion(
      async () => {
        throw new Error("400 context_length_exceeded");
      },
      { calibrator, onEvent: (ev) => events.push(ev) },
    );
    await expect(overflowObs(baseModel, ctx, { maxTokens: 512 })).rejects.toThrow();
    expect(events[1]?.status).toBe("uncertain");
    expect(calibrator.isQuarantined(routeKey)).toBe(true);
    expect(calibrator.sampleCount(routeKey)).toBe(0);

    // Model alias change maps to a distinct route key (cold margin).
    const aliasKey = buildRouteKey({
      provider: baseModel.provider,
      modelId: baseModel.id,
      resolvedModel: "gpt-4o-2026-11-20",
      api: baseModel.api,
      baseUrl: baseModel.baseUrl,
      toolSchemaHash: "none",
    });
    expect(aliasKey).not.toBe(routeKey);

    expect(signedPredictionError(12_000, 10_000)).toBeCloseTo(0.2, 9);
    expect(signedPredictionError(12_000, 0)).toBeNull();
    expect(checkCalibratedInputFit({
      requestBytes: 35_000,
      outputLimit: 2_048,
      contextWindow: 32_000,
      calibrator,
      routeKey,
    }).ok).toBe(true);

    // Explicit AsyncLocalStorage context propagates callId.
    const linkedEvents: UsageEvent[] = [];
    const linked = observeCompletion(async () => makeAssistant(), {
      onEvent: (ev) => linkedEvents.push(ev),
    });
    await withCallUsageContext(
      { runId: "run-99", callId: "shared-call-99", logicalStepId: "b0:turn:0", phase: "review" },
      () => linked(baseModel, ctx, { maxTokens: 512 }),
    );
    expect(linkedEvents[0]?.callId).toBe("shared-call-99");
    expect(linkedEvents[0]?.runId).toBe("run-99");
  });

  test("refuses duplicate pre-send authorization, enforces strictLedger with maxRetries=0, and records failure phases", async () => {
    const ctx: Context = {
      systemPrompt: "sys",
      messages: [{ role: "user", content: "hello", timestamp: 0 }],
    };

    const dupEvents: UsageEvent[] = [];
    const dupDispatch = vi.fn(async () => makeAssistant());
    const dupObserved = observeCompletion(dupDispatch, {
      onEvent: (ev) => dupEvents.push(ev),
      journal: {
        onBeforeSend: async () => ({ ok: true, inserted: false, existingStatus: "sent" }),
      },
    });
    await expect(dupObserved(baseModel, ctx, { maxTokens: 128 })).rejects.toMatchObject({
      code: "duplicate_attempt",
    });
    expect(dupDispatch).not.toHaveBeenCalled();
    expect(dupEvents[0]?.failurePhase).toBe("pre_send");
    expect(dupEvents[0]?.status).toBe("released");

    const strictEvents: UsageEvent[] = [];
    const strictDispatch = vi.fn(async () => makeAssistant());
    const strictObserved = observeCompletion(strictDispatch, {
      strictLedger: true,
      onEvent: (ev) => strictEvents.push(ev),
      journal: {
        onBeforeSend: async () => ({ ok: false, error: "db_down" }),
      },
    });
    await expect(strictObserved(baseModel, ctx, { maxTokens: 128 })).rejects.toMatchObject({
      code: "usage_ledger_unavailable",
    });
    expect(strictDispatch).not.toHaveBeenCalled();
    expect(strictEvents[0]?.failurePhase).toBe("pre_send");

    let seenMaxRetries: number | undefined;
    const retryCheck = observeCompletion(
      async (_m, _c, opts) => {
        seenMaxRetries = opts.maxRetries;
        throw new Error("socket hang up");
      },
      {
        strictLedger: true,
        onEvent: (ev) => strictEvents.push(ev),
        journal: {
          onBeforeSend: async () => ({ ok: true, inserted: true, status: "sent" }),
        },
      },
    );
    await expect(
      retryCheck(baseModel, ctx, { maxTokens: 128, maxRetries: 3 }),
    ).rejects.toThrow(/socket hang up/);
    expect(seenMaxRetries).toBe(0);
    expect(strictEvents.at(-1)?.status).toBe("uncertain");
    expect(strictEvents.at(-1)?.failurePhase).toBe("post_send_uncertain");
  });
});
