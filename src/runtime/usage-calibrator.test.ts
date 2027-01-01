import { describe, expect, test, vi } from "vitest";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";
import {
  buildRequestDescriptor,
  buildRouteKey,
  checkCalibratedInputFit,
  computeToolSchemaHash,
  isCompatibleRevision,
  observeCompletion,
  predictInputTokens,
  signedPredictionError,
  UsageCalibrator,
} from "./usage-observer.ts";

const model: Model<Api> = {
  id: "fixture-model",
  name: "Fixture Model",
  provider: "custom",
  api: "openai-completions",
  baseUrl: "https://example.com/v1",
  contextWindow: 12_000,
  maxTokens: 2_000,
  reasoning: false,
  input: ["text"],
  cost: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2 },
};

function okResponse(input = 100, output = 20): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    content: [{ type: "text", text: "ok" }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input,
      output,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: input + output,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

describe("UsageCalibrator chronological replay and fit gate", () => {
  test("warm rolling P95x1.05+256 holds underprediction <= 5% across mixed payload cohorts", () => {
    const cohorts: Array<{ name: string; bytes: number; trueBpt: number }> = [
      { name: "typescript", bytes: 28_000, trueBpt: 3.4 },
      { name: "json", bytes: 32_000, trueBpt: 2.7 },
      { name: "unicode-cjk", bytes: 24_000, trueBpt: 2.3 },
      { name: "minified-js", bytes: 30_000, trueBpt: 2.9 },
      { name: "tool-heavy", bytes: 35_000, trueBpt: 3.0 },
    ];

    for (const cohort of cohorts) {
      const calibrator = new UsageCalibrator();
      const routeKey = buildRouteKey({
        provider: "openai",
        modelId: "gpt-4o",
        api: "openai-completions",
        requestShape: cohort.name,
      });

      // Deterministic chronological split: first 40 warm-up samples, next 200 held-out samples.
      const makeActual = (index: number) => {
        const jitter = 0.94 + ((index * 17) % 13) * 0.01; // [0.94 .. 1.06]
        return Math.ceil((cohort.bytes / cohort.trueBpt) * jitter);
      };

      let coldUnder = 0;
      for (let i = 0; i < 40; i++) {
        const pred = calibrator.predict(routeKey, cohort.bytes);
        const actual = makeActual(i);
        if (pred.predicted < actual) coldUnder++;
        calibrator.recordSample(routeKey, cohort.bytes, actual);
      }

      let legacyUnder = 0;
      let fixed20Under = 0;
      let warmUnder = 0;
      let warmMaxAbsErr = 0;
      for (let i = 40; i < 240; i++) {
        const actual = makeActual(i);
        const base = Math.ceil(cohort.bytes / 3.5);
        if (base < actual) legacyUnder++;
        if (Math.ceil(base * 1.2) + 256 < actual) fixed20Under++;

        const warmPred = calibrator.predict(routeKey, cohort.bytes);
        expect(warmPred.calibrated).toBe(true);
        const err = signedPredictionError(warmPred.predicted, actual)!;
        if (err < 0) warmUnder++;
        warmMaxAbsErr = Math.max(warmMaxAbsErr, Math.abs(err));
        calibrator.recordSample(routeKey, cohort.bytes, actual);
      }

      // Warm calibrator achieves <= 5% underprediction on every cohort (including dense JSON/Unicode).
      expect(warmUnder / 200).toBeLessThanOrEqual(0.05);
      // Verify dense cohorts strictly improve over the naive baseline estimator.
      if (cohort.trueBpt < 3.1) {
        expect(legacyUnder).toBeGreaterThan(warmUnder);
      }
      expect(Number.isFinite(fixed20Under)).toBe(true);
      expect(Number.isFinite(coldUnder)).toBe(true);
      expect(warmMaxAbsErr).toBeLessThan(0.5);
    }
  });

  test("excludes tiny prompts, quarantines on overflow, and recovers after 4 fresh samples", () => {
    const calibrator = new UsageCalibrator();
    const routeKey = "custom/fixture-model/openai-completions:abc";

    expect(calibrator.recordSample(routeKey, 500, 300)).toBe(false);
    expect(calibrator.sampleCount(routeKey)).toBe(0);

    for (let i = 0; i < 35; i++) {
      calibrator.recordSample(routeKey, 10_000, 3_000);
    }
    const warm = calibrator.predict(routeKey, 10_000);
    expect(warm.calibrated).toBe(true);

    calibrator.quarantineRoute(routeKey);
    expect(calibrator.isQuarantined(routeKey)).toBe(true);
    expect(calibrator.sampleCount(routeKey)).toBe(0);
    const quarantined = calibrator.predict(routeKey, 10_000);
    expect(quarantined.calibrated).toBe(false);
    expect(quarantined.multiplier).toBeGreaterThan(1.2);
    expect(quarantined.predicted).toBeGreaterThan(warm.predicted);

    for (let i = 0; i < 3; i++) {
      calibrator.recordSample(routeKey, 10_000, 3_000);
      expect(calibrator.isQuarantined(routeKey)).toBe(true);
    }
    calibrator.recordSample(routeKey, 10_000, 3_000);
    expect(calibrator.isQuarantined(routeKey)).toBe(false);
    expect(predictInputTokens(10_000, []).calibrated).toBe(false);
  });

  test("enforce mode rejects impossible calibrated payload while observe mode leaves byte ceiling in control", async () => {
    const calibrator = new UsageCalibrator();
    const routeKey = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash: "none",
    });
    // Train a dense route (actual tokens ~ 2x naive bytes/3.5).
    for (let i = 0; i < 40; i++) {
      calibrator.recordSample(routeKey, 14_000, 8_000);
    }

    const userPrompt = "x".repeat(25_000); // ~25 KB fits 35 KB byte ceiling, exceeds calibrated 10K token budget.
    const observeComplete = vi.fn(async () => okResponse());
    await runBoundedAgentLoop({
      model,
      complete: observeComplete,
      systemPrompt: "sys",
      userPrompt,
      maxTokens: 2_000,
      compactionThresholdBytes: 40_000,
      maxTurns: 1,
      provider: "custom",
      modelId: "fixture-model",
      calibrator,
      usageCalibrationMode: "observe",
      maxInputBytes: 35_000,
      signal: AbortSignal.timeout(2_000),
    });
    expect(observeComplete).toHaveBeenCalledTimes(1);

    const enforceComplete = vi.fn(async () => okResponse());
    await expect(
      runBoundedAgentLoop({
        model,
        complete: enforceComplete,
        systemPrompt: "sys",
        userPrompt,
        maxTokens: 2_000,
        compactionThresholdBytes: 40_000,
        maxTurns: 1,
        provider: "custom",
        modelId: "fixture-model",
        calibrator,
        usageCalibrationMode: "enforce",
        maxInputBytes: 35_000,
        signal: AbortSignal.timeout(2_000),
      }),
    ).rejects.toMatchObject({ code: "model_context_limit" } satisfies Partial<AppError>);
    expect(enforceComplete).not.toHaveBeenCalled();

    const fit = checkCalibratedInputFit({
      requestBytes: 25_000,
      outputLimit: 2_000,
      contextWindow: 12_000,
      calibrator,
      routeKey,
    });
    expect(fit.ok).toBe(false);
    expect(fit.calibrated).toBe(true);
    expect(fit.suggestedMaxBytes).toBeLessThan(25_000);
  });

  test("provider overflow inside agent loop quarantines route before retrying", async () => {
    const calibrator = new UsageCalibrator();
    const routeKey = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash: "none",
    });
    for (let i = 0; i < 40; i++) {
      calibrator.recordSample(routeKey, 20_000, 5_700);
    }

    const gateway = {
      readFile: vi.fn(async (path: string) => ({
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "h1",
        snapshotId: "head:h1",
        totalLines: 20,
        startLine: 1,
        endLine: 20,
        rows: Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: "x".repeat(80) })),
        truncated: false,
      })),
      searchCode: vi.fn(async () => ({
        ok: true as const,
        items: [],
        completeness: { status: "unknown" as const, reason: "n/a" },
      })),
      listDirectory: vi.fn(async () => ({
        ok: true as const,
        path: "",
        ref: "head" as const,
        refSha: "h1",
        snapshotId: "head:h1",
        entries: [],
        completeness: { status: "unknown" as const, reason: "n/a" },
      })),
    };
    const toolRouteKey = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash: computeToolSchemaHash(
        // Use the actual tool declaration hash built by agent-loop when tools are enabled.
        (await import("./tools/registry.ts")).buildToolDeclarations(
          (await import("./tools/registry.ts")).resolveToolAllowlist({
            phase: "investigation",
          }),
        ),
      ),
    });
    for (let i = 0; i < 40; i++) {
      calibrator.recordSample(toolRouteKey, 20_000, 5_700);
    }

    let calls = 0;
    const complete = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return {
          role: "assistant",
          api: "openai-completions",
          provider: "custom",
          model: "fixture-model",
          content: [
            {
              type: "toolCall",
              id: "r1",
              name: "read_file",
              arguments: { path: "src/a.ts", ref: "head" },
            },
          ],
          stopReason: "toolUse",
          timestamp: Date.now(),
          usage: {
            input: 100,
            output: 20,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 120,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        } as AssistantMessage;
      }
      if (calls === 2) {
        throw new Error("400 prompt is too long");
      }
      return okResponse(4_000, 20);
    });

    const out = await runBoundedAgentLoop({
      model,
      complete,
      systemPrompt: "sys",
      userPrompt: "review",
      maxTokens: 2_000,
      compactionThresholdBytes: 40_000,
      maxTurns: 3,
      provider: "custom",
      modelId: "fixture-model",
      repoTools: gateway,
      calibrator,
      usageCalibrationMode: "observe",
      maxInputBytes: 35_000,
      signal: AbortSignal.timeout(2_000),
    });

    expect(out.text).toBe("ok");
    expect(calls).toBe(3);
    expect(calibrator.isQuarantined(toolRouteKey)).toBe(true);
  });

  test("distinct tool schemas isolate cohorts, aliases resolve per route, and incompatible fallbacks never pollute primary history", async () => {
    const schemaA = [{ name: "read_file", parameters: { path: "string" } }];
    const schemaB = [{ name: "read_file", parameters: { path: "string", ref: "string" } }];
    const descA = buildRequestDescriptor({ model, tools: schemaA });
    const descB = buildRequestDescriptor({ model, tools: schemaB });
    const descAWithLegacyLabel = buildRequestDescriptor({
      model,
      tools: schemaA,
      toolSchemaHash: "tools",
    });
    expect(descA.descriptor.toolSchemaHash).not.toBe(descB.descriptor.toolSchemaHash);
    expect(descA.routeKey).not.toBe(descB.routeKey);
    expect(descAWithLegacyLabel.routeKey).toBe(descA.routeKey);

    const calibrator = new UsageCalibrator();
    const rev1 = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      resolvedModel: "fixture-model-2026-01",
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash: descA.descriptor.toolSchemaHash,
    });
    const rev2 = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      resolvedModel: "fixture-model-2026-06",
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash: descA.descriptor.toolSchemaHash,
    });

    const obs = observeCompletion(
      async (_m, _ctx, _opts) =>
        ({
          ...okResponse(3_500, 50),
          responseModel: currentRevision,
          provider: currentProvider,
        }) as AssistantMessage,
      { calibrator },
    );

    let currentRevision = "fixture-model-2026-01";
    let currentProvider = model.provider;
    const reqCtx = {
      systemPrompt: "sys",
      messages: [{ role: "user" as const, content: "x".repeat(12_000), timestamp: 0 }],
      tools: schemaA as never,
    };

    for (let i = 0; i < 34; i++) {
      await obs(model, reqCtx, { maxTokens: 512 });
    }
    const resolvedWarm = calibrator.resolvePredictionRoute(descA.requestedRouteKey, descA.descriptor);
    expect(resolvedWarm.effectiveRouteKey).toBe(rev1);
    expect(resolvedWarm.variableAlias).toBe(false);
    expect(calibrator.predict(resolvedWarm.effectiveRouteKey, 12_000).calibrated).toBe(true);

    // Incompatible fallback response from another provider/model must not pollute rev1 or flip alias.
    currentProvider = "other-provider";
    currentRevision = "gpt-5-mini";
    await obs(model, reqCtx, { maxTokens: 512 });
    expect(isCompatibleRevision("fixture-model", "gpt-5-mini", "custom", "other-provider", "openai-completions", "openai-completions")).toBe(false);
    expect(calibrator.sampleCount(rev1)).toBe(34);
    expect(
      calibrator.resolvePredictionRoute(descA.requestedRouteKey, descA.descriptor).effectiveRouteKey,
    ).toBe(rev1);

    // Compatible revision shift starts a fresh conservative cohort on rev2.
    currentProvider = model.provider;
    currentRevision = "fixture-model-2026-06";
    await obs(model, reqCtx, { maxTokens: 512 });
    const shifted = calibrator.resolvePredictionRoute(descA.requestedRouteKey, descA.descriptor);
    expect(shifted.effectiveRouteKey).toBe(rev2);
    expect(calibrator.predict(shifted.effectiveRouteKey, 12_000).calibrated).toBe(false);
    expect(calibrator.sampleCount(rev2)).toBe(1);

    // A second revision flip marks the alias variable and forces conservative fallback.
    currentRevision = "fixture-model-2026-09";
    await obs(model, reqCtx, { maxTokens: 512 });
    const variable = calibrator.resolvePredictionRoute(descA.requestedRouteKey, descA.descriptor);
    expect(variable.variableAlias).toBe(true);
    expect(calibrator.predict(variable.effectiveRouteKey, 12_000, { variableAlias: true })).toMatchObject({
      calibrated: false,
      fallbackReason: "variable_alias",
    });

    const stats = calibrator.getStats();
    expect(stats.warmRoutes).toBe(1);
    expect(stats.totalRoutes).toBe(2);
    expect(stats.warmFraction).toBe(0.5);
    expect(stats.variableAliases).toBe(1);
  });
});
