import { expect, test } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  computeCostMicros,
  normalizePiAssistantUsage,
  normalizeUsageBuckets,
} from "./usage-observer.ts";
import {
  generateSyntheticUsagePayloads,
  oneSided95OverflowUpperBound,
  replayChronologicalCalibration,
  type HistoricalCallRecord,
} from "./usage-eval.ts";

test("generateSyntheticUsagePayloads covers all six drift regimes with positive byte sizes", () => {
  const payloads = generateSyntheticUsagePayloads();
  expect(payloads.map((p) => p.kind)).toEqual([
    "unicode",
    "long_identifiers",
    "numeric_table",
    "dense_punctuation",
    "tool_schemas",
    "repeated_reads",
  ]);
  for (const payload of payloads) {
    expect(payload.requestBytes).toBeGreaterThan(200);
    expect(payload.text.length).toBeGreaterThan(0);
  }
  expect(payloads.find((p) => p.kind === "tool_schemas")?.tools).toHaveLength(2);
});

test("oneSided95OverflowUpperBound matches exact binomial upper confidence limits", () => {
  const zeroIn100 = oneSided95OverflowUpperBound(0, 100)!;
  expect(zeroIn100).toBeCloseTo(0.029513, 4);
  expect(oneSided95OverflowUpperBound(0, 200)!).toBeLessThan(zeroIn100);
  expect(oneSided95OverflowUpperBound(2, 100)!).toBeGreaterThan(zeroIn100);
  expect(oneSided95OverflowUpperBound(10, 10)).toBe(1);
  expect(oneSided95OverflowUpperBound(0, 0)).toBeNull();
});

test("chronological replay isolates tool schemas, excludes missing measurements, and tracks quarantine recovery", () => {
  const lightTools = [{ name: "read_file", description: "Read" }];
  const denseTools = [{ name: "search_code", description: "Search", schema: "x".repeat(400) }];
  const records: HistoricalCallRecord[] = [];

  for (let i = 0; i < 45; i++) {
    records.push({
      provider: "openai",
      modelId: "gpt-4o",
      resolvedRevision: "gpt-4o-2026-01",
      api: "openai-completions",
      tools: lightTools,
      requestBytes: 14_000,
      outputLimit: 1_000,
      contextWindow: 32_000,
      measuredInput: 3_900,
      stratum: "light",
    });
    records.push({
      provider: "openai",
      modelId: "gpt-4o",
      resolvedRevision: "gpt-4o-2026-01",
      api: "openai-completions",
      tools: denseTools,
      requestBytes: 14_000,
      outputLimit: 1_000,
      contextWindow: 32_000,
      measuredInput: 6_600,
      stratum: "dense",
    });
  }

  // Inject missing measurements that must be excluded from error calculations.
  records.push({
    provider: "openai",
    modelId: "gpt-4o",
    resolvedRevision: "gpt-4o-2026-01",
    api: "openai-completions",
    tools: denseTools,
    requestBytes: 14_000,
    outputLimit: 1_000,
    contextWindow: 32_000,
    measuredInput: null,
    stratum: "dense",
  });

  // Inject an overflow on denseTools followed by 4 recovery calls.
  records.push({
    provider: "openai",
    modelId: "gpt-4o",
    resolvedRevision: "gpt-4o-2026-01",
    api: "openai-completions",
    tools: denseTools,
    requestBytes: 14_000,
    outputLimit: 1_000,
    contextWindow: 32_000,
    measuredInput: null,
    overflowed: true,
    stratum: "dense",
  });
  for (let i = 0; i < 4; i++) {
    records.push({
      provider: "openai",
      modelId: "gpt-4o",
      resolvedRevision: "gpt-4o-2026-01",
      api: "openai-completions",
      tools: denseTools,
      requestBytes: 14_000,
      outputLimit: 1_000,
      contextWindow: 32_000,
      measuredInput: 6_600,
      stratum: "dense",
    });
  }

  // Trigger a model revision shift.
  records.push({
    provider: "openai",
    modelId: "gpt-4o",
    resolvedRevision: "gpt-4o-2026-06",
    api: "openai-completions",
    tools: lightTools,
    requestBytes: 14_000,
    outputLimit: 1_000,
    contextWindow: 32_000,
    measuredInput: 4_100,
    stratum: "light",
  });

  const report = replayChronologicalCalibration(records);
  expect(report.estimators.aligned_descriptor.missingCount).toBe(2);
  expect(report.estimators.aligned_descriptor.missingFraction).toBeCloseTo(2 / records.length, 6);
  expect(report.estimators.aligned_descriptor.quarantineCount).toBe(1);
  expect(report.estimators.aligned_descriptor.meanRecoverySamples).toBe(4);
  expect(report.estimators.aligned_descriptor.overflowCount).toBe(1);
  expect(report.byStratum.light!.aligned_descriptor.p95AbsRelError!).toBeLessThan(
    report.byStratum.light!.generic_tools_label.p95AbsRelError!,
  );
  // Splitting schemas isolates dense errors from light predictions; compare post-warmup
  // steady state by checking dense's warm-up vs generic's pooled contamination on light.
  expect(report.byStratum.light!.aligned_descriptor.underpredictionCount).toBe(0);
  expect(report.byStratum.dense!.aligned_descriptor.underpredictionCount).toBeGreaterThan(0);
  expect(report.byStratum.dense!.generic_tools_label.p95AbsRelError!).toBeGreaterThan(0);
});

test("invoice usage normalization avoids double-counting cache hits and drops zero error usage", () => {
  const inclusive = normalizeUsageBuckets("inclusive", 10_000, 6_000, 1_500, 400);
  const disjoint = normalizeUsageBuckets("disjoint", 2_500, 6_000, 1_500, 400);
  expect(inclusive).toEqual(disjoint);
  expect(inclusive?.total).toBe(10_000);
  // 2500*2 + 6000*0.5 + 1500*2.5 + 400*8 = 5000 + 3000 + 3750 + 3200 = 14950 microdollars
  expect(
    computeCostMicros(inclusive, { input: 2, cacheRead: 0.5, cacheWrite: 2.5, output: 8 }),
  ).toBe("14950");

  const zeroErr = {
    role: "assistant",
    api: "openai-completions",
    provider: "openai",
    model: "gpt-4o",
    content: [],
    stopReason: "error",
    timestamp: 0,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
  expect(normalizePiAssistantUsage(zeroErr, "openai-completions")).toBeNull();
});
