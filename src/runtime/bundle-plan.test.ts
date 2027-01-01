import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { SnapshotFile } from "../execution/contracts.ts";
import {
  buildBundlePlan,
  buildInitialShadowComparison,
  computeCoverageReport,
  computePlanCoverage,
  finalizeShadowComparison,
  ProviderSemaphore,
  rankPendingCandidates,
  resolveEffectiveSchedulerConfig,
  selectCandidates,
} from "./bundle-plan.ts";

function file(path: string, lines = 5, patchExtra = ""): SnapshotFile {
  const changedLines = Array.from({ length: lines }, (_, i) => i + 1);
  const body = changedLines.map((n) => `+const v${n} = ${n};${patchExtra}`).join("\n");
  return {
    path,
    patch: `@@ -1,${lines} +1,${lines} @@\n${body}`,
    changedLines,
  };
}

function keyOf(files: readonly SnapshotFile[]): string {
  return createHash("sha256")
    .update(files.map((f) => f.path).sort().join("\n"))
    .digest("hex")
    .slice(0, 16);
}

describe("bundle-plan pure admission and invariants", () => {
  test("matches Plan 03 examples/schedule.mjs worked case and 10,000-case oracle", () => {
    const items = [
      { id: "A", reserveMicros: 60_000n, predictedMs: 22_000 },
      { id: "B", reserveMicros: 45_000n, predictedMs: 15_000 },
      { id: "C", reserveMicros: 100_000n, predictedMs: 30_000 },
      { id: "D", reserveMicros: 40_000n, predictedMs: 14_000 },
      { id: "E", reserveMicros: 30_000n, predictedMs: 11_000 },
      { id: "F", reserveMicros: 20_000n, predictedMs: 8_000 },
    ];
    expect(
      selectCandidates(items, { spendableMicros: 200_000n, workTimeMs: 75_000, maxBundles: 8 }),
    ).toEqual({
      accepted: ["A", "B", "D", "E", "F"],
      gaps: [{ id: "C", reason: "budget" }],
      remainingMicros: 5_000n,
      remainingMs: 5_000,
    });
    expect(
      selectCandidates(items, { spendableMicros: 200_000n, workTimeMs: 8_000, maxBundles: 8 })
        .accepted,
    ).toEqual(["F"]);
    expect(
      selectCandidates(items, { spendableMicros: 200_000n, workTimeMs: 75_000, maxBundles: 1 })
        .accepted,
    ).toHaveLength(1);
    expect(
      selectCandidates(items, { spendableMicros: 0n, workTimeMs: 75_000, maxBundles: 8 }).accepted,
    ).toHaveLength(0);

    // Strict monetary cap rejects unknown-rate items; unbounded cap admits them.
    expect(
      selectCandidates([{ id: "U", reserveMicros: null, predictedMs: 5_000 }], {
        spendableMicros: 100_000n,
        workTimeMs: 30_000,
        maxBundles: 4,
      }),
    ).toEqual({
      accepted: [],
      gaps: [{ id: "U", reason: "budget" }],
      remainingMicros: 100_000n,
      remainingMs: 30_000,
    });
    expect(
      selectCandidates([{ id: "U", reserveMicros: null, predictedMs: 5_000 }], {
        spendableMicros: null,
        workTimeMs: 30_000,
        maxBundles: 4,
      }).accepted,
    ).toEqual(["U"]);

    // 10,000 seeded invariant cases matching examples/schedule.mjs.
    let seed = 541;
    const draw = (n: number) =>
      ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
    for (let i = 0; i < 10_000; i++) {
      const grants = Array.from({ length: draw(31) }, (_, j) => ({
        id: String(j),
        reserveMicros: BigInt(1 + draw(50_000)),
        predictedMs: 1 + draw(25),
      }));
      const budget = BigInt(draw(300_001));
      const time = draw(150);
      const cap = draw(10);
      const r = selectCandidates(grants, {
        spendableMicros: budget,
        workTimeMs: time,
        maxBundles: cap,
      });
      const partition = [...r.accepted, ...r.gaps.map((g) => g.id)].sort((a, b) => Number(a) - Number(b));
      expect(partition).toEqual(grants.map((g) => g.id));
      expect(r.accepted.length).toBeLessThanOrEqual(cap);
      expect(r.remainingMicros! >= 0n).toBe(true);
      expect(r.remainingMs >= 0).toBe(true);
      expect(
        r.accepted.reduce((sum, id) => sum + grants[Number(id)]!.reserveMicros, r.remainingMicros!),
      ).toBe(budget);
      expect(
        r.accepted.reduce((sum, id) => sum + grants[Number(id)]!.predictedMs, r.remainingMs),
      ).toBe(time);
    }
  });

  test("handles 1, 4, 5, 12 bundles, 100-file fixtures, round-robin fairness, and latency-independent planIdentity", () => {
    const baseOpts = {
      maxBundleBytes: 2_000,
      maxFilesPerBundle: 10,
      hasTools: true,
      requiredPasses: 1,
      baseSha: "base",
      headSha: "head",
      modelRoute: "openai/gpt-4o",
      promptVersion: "v1",
      policyHash: "p1",
      computeBundleKey: keyOf,
    };

    const onePlan = buildBundlePlan({ ...baseOpts, files: [file("src/a/one.ts")] });
    expect(onePlan.candidates).toHaveLength(1);

    const hundredFiles = Array.from({ length: 100 }, (_, i) =>
      file(`src/mod${i % 12}/file_${i}.ts`, 3, "x".repeat(40)),
    );
    const hundredPlan = buildBundlePlan({ ...baseOpts, files: hundredFiles });
    expect(hundredPlan.candidates.length).toBeGreaterThanOrEqual(10);
    expect(hundredPlan.totalEligibleChangedLines).toBe(300);

    // Changing predictedMs must not change planIdentity.
    const slowPlan = buildBundlePlan({
      ...baseOpts,
      files: hundredFiles,
      predictedBundleMs: () => 25_000,
    });
    expect(slowPlan.planIdentity).toBe(hundredPlan.planIdentity);

    // Priority band ordering + module round-robin + 200-line weight cap.
    const mixed = [
      file("docs/readme.md", 500),
      file("src/auth/login.ts", 5),
      file("src/api/a.ts", 10),
      file("src/api/b.ts", 300),
      file("src/ui/page.ts", 2),
    ];
    const mixedPlan = buildBundlePlan({
      ...baseOpts,
      maxFilesPerBundle: 1,
      files: mixed,
    });
    const ranked = rankPendingCandidates(mixedPlan.candidates);
    expect(ranked[0]?.priority).toBe("critical");
    // Normal band visits src/api once and src/ui once before src/api's second bundle.
    const normal = ranked.filter((c) => c.priority === "normal");
    expect(new Set(normal.slice(0, 2).map((c) => c.module)).size).toBe(2);
    expect(mixedPlan.candidates.find((c) => c.paths[0] === "src/api/b.ts")?.weightedLines).toBe(200);
    expect(ranked.at(-1)?.priority).toBe("low");
  });

  test("repo overrides may only narrow scheduler limits", () => {
    const resolved = resolveEffectiveSchedulerConfig(
      {
        mode: "enforce",
        maxBundles: 6,
        maxActiveCalls: 2,
        maxRunMicros: "250000",
        finalReserveMicros: "50000",
        finalReserveMs: 15_000,
      },
      {
        maxBundles: 12, // attempted raise -> ignored
        maxActiveCalls: 1, // narrowed -> applied
        maxRunMicros: "500000", // attempted raise -> ignored
        finalReserveMicros: "80000", // raised reserve -> applied
        finalReserveMs: 5_000, // attempted lower reserve -> ignored
      },
    );
    expect(resolved).toEqual({
      mode: "enforce",
      maxBundles: 6,
      maxActiveBundles: 1,
      maxActiveCalls: 1,
      maxRunMicros: "250000",
      finalReserveMicros: "80000",
      finalReserveMs: 15_000,
      maxOptionalCalls: 1,
    });
  });

  test("computePlanCoverage counts distinct changed lines and ProviderSemaphore caps concurrency", async () => {
    const plan = buildBundlePlan({
      files: [file("src/a.ts", 4)],
      maxBundleBytes: 10_000,
      hasTools: true,
      requiredPasses: 1,
      baseSha: "b",
      headSha: "h",
      modelRoute: "m",
      promptVersion: "v1",
      policyHash: "p",
      computeBundleKey: keyOf,
    });
    const cov = computePlanCoverage(plan, [
      {
        scope: { runId: "r", headSha: "h", bundleKey: "k", pass: 0, role: "review", attempt: 1 },
        callId: "c1",
        turn: 0,
        spans: [{ path: "src/a.ts", start: 1, end: 2, origin: "patch", contentId: "x" }],
        completed: true,
      },
    ]);
    expect(cov).toEqual({ eligibleChangedLines: 4, coveredChangedLines: 2, coverageRatio: 0.5 });

    const sem = new ProviderSemaphore(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        const release = await sem.acquire();
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active--;
        release();
      }),
    );
    expect(peak).toBe(2);
    expect(sem.inFlight).toBe(0);
  });

  test("shadow comparison snapshots initial remaining time, restored items, and prior spend before work (Probe 9)", () => {
    const fourFiles = Array.from({ length: 4 }, (_, i) => file(`src/m${i}/f.ts`, 4));
    const plan = buildBundlePlan({
      files: fourFiles,
      maxBundleBytes: 100,
      maxFilesPerBundle: 1,
      hasTools: true,
      requiredPasses: 1,
      baseSha: "b",
      headSha: "h",
      modelRoute: "m",
      promptVersion: "v1",
      policyHash: "p",
      predictedBundleMs: () => 10_000,
      computeBundleKey: keyOf,
    });
    const scheduler = resolveEffectiveSchedulerConfig({
      mode: "shadow",
      maxBundles: 8,
      maxRunMicros: null,
      finalReserveMs: 15_000,
    });
    const initial = buildInitialShadowComparison({
      plan,
      restoredPlanIndexes: [],
      priorUsedMicros: 0n,
      remainingMs: 60_000,
      scheduler,
    });
    expect(initial.schedulerAdmittedIds).toHaveLength(4);
    expect(initial.initialRemainingMs).toBe(60_000);

    // Even if 40 seconds elapse during execution, projected stays 4 and unexecuted items stay explicit.
    const report = finalizeShadowComparison(initial, {
      attemptedIds: ["0", "1"],
      completedIds: ["0", "1"],
      elapsedMs: 40_000,
      spentMicros: 20_000n,
    });
    expect(report.projected.schedulerAdmittedIds).toHaveLength(4);
    expect(report.observed.unexecutedSchedulerAdmittedIds).toEqual(["2", "3"]);

    // Five-group replay with 1 restored checkpoint and priorUsedMicros deducting headroom.
    const fiveFiles = Array.from({ length: 5 }, (_, i) => file(`src/p${i}/f.ts`, 4));
    const fivePlan = buildBundlePlan({
      files: fiveFiles,
      maxBundleBytes: 100,
      maxFilesPerBundle: 1,
      hasTools: true,
      requiredPasses: 1,
      baseSha: "b",
      headSha: "h",
      modelRoute: "m",
      promptVersion: "v1",
      policyHash: "p",
      modelRates: { input: 2, output: 8, cacheRead: 0, cacheWrite: 0 },
      maxTokens: 1_000,
      predictedBundleMs: () => 5_000,
      computeBundleKey: keyOf,
    });
    const pricedScheduler = resolveEffectiveSchedulerConfig({
      mode: "shadow",
      maxBundles: 8,
      maxRunMicros: "100000",
      finalReserveMicros: "50000",
      finalReserveMs: 10_000,
    });
    const withPrior = buildInitialShadowComparison({
      plan: fivePlan,
      restoredPlanIndexes: [0],
      priorUsedMicros: 45_000n,
      remainingMs: 60_000,
      scheduler: pricedScheduler,
    });
    expect(withPrior.restoredIds).toEqual(["0"]);
    expect(withPrior.pendingIds).toEqual(["1", "2", "3", "4"]);
    expect(withPrior.schedulerAdmittedIds).toEqual([]);
    expect(withPrior.deferredByReason.budget).toBe(4);
  });

  test("deletion-only coverage reports N/A ratio, tracks unreviewed deletions, and cancellation wakes queued waiters (Probe 11)", async () => {
    const deletedFile: SnapshotFile = {
      path: "src/old/fallback.ts",
      patch: "@@ -1,3 +0,0 @@\n-export const a = 1;\n-export const b = 2;\n-export const c = 3;",
      changedLines: [],
      deletions: 3,
      status: "removed",
    };
    const delPlan = buildBundlePlan({
      files: [deletedFile],
      maxBundleBytes: 10_000,
      hasTools: true,
      requiredPasses: 1,
      baseSha: "b",
      headSha: "h",
      modelRoute: "m",
      promptVersion: "v1",
      policyHash: "p",
      computeBundleKey: keyOf,
    });
    expect(computePlanCoverage(delPlan, [])).toEqual({
      eligibleChangedLines: 0,
      coveredChangedLines: 0,
      coverageRatio: null,
    });
    const report = computeCoverageReport(delPlan, [], {
      skippedFiles: [
        { path: "dist/app.js", reason: "ignored" },
        { path: "vendor/lib.js", reason: "ignored" },
        { path: "huge.json", reason: "too_large" },
      ],
      checkedContracts: 1,
      verificationFinished: true,
    });
    expect(report).toEqual({
      eligibleChangedLines: 0,
      coveredChangedLines: 0,
      coverageRatio: null,
      displayRatio: "N/A",
      deletionOnlyFiles: ["src/old/fallback.ts"],
      unreviewedDeletionOnlyFiles: ["src/old/fallback.ts"],
      skippedFilesByReason: { ignored: 2, too_large: 1 },
      checkedContracts: 1,
      verificationFinished: true,
    });

    const reviewedReport = computeCoverageReport(delPlan, [
      {
        scope: { runId: "r", headSha: "h", bundleKey: "k", pass: 0, role: "review", attempt: 1 },
        callId: "c1",
        turn: 0,
        spans: [{ path: "src/old/fallback.ts", start: 1, end: 3, origin: "patch", contentId: "x" }],
        completed: true,
      },
    ]);
    expect(reviewedReport.unreviewedDeletionOnlyFiles).toEqual([]);

    // Aborting a queued semaphore waiter rejects immediately without leaking the active slot.
    const sem = new ProviderSemaphore(1);
    const releaseFirst = await sem.acquire();
    const controller = new AbortController();
    const waiter = sem.acquire(controller.signal);
    controller.abort();
    await expect(waiter).rejects.toThrow(/Aborted/);
    expect(sem.inFlight).toBe(1);
    releaseFirst();
    expect(sem.inFlight).toBe(0);
  });
});
