import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildRepoMetadata, writeEvalReport, type EvalReportV2 } from "./report.ts";

const report: EvalReportV2 = {
  schemaVersion: 2,
  identity: "a".repeat(64),
  datasetId: "strivon-curated-pr-v1",
  datasetHash: "hash",
  adversarialDatasetHash: "adv-hash",
  gitSha: "abc123",
  generatedAt: "2026-01-02T03:04:05.000Z",
  runtime: { nodeVersion: "v24.0.0", epochs: 3, seed: 7 },
  specs: [
    {
      valid: true,
      coverage: { requested: 0, scored: 0, errors: 0, excludedCases: 0 },
      attempts: [],
      model: {
        provider: "offline",
        modelId: "offline-candidates",
        mode: "offline",
        seed: 7,
        epochs: 3,
        kValues: [1, 3],
        judge: { kind: "heuristic", rubricId: "strivon-finding-rubric" },
      },
      metrics: {
        casesTotal: 20,
        casesPassed: 20,
        truePositives: 14,
        falsePositives: 0,
        falseNegatives: 0,
        precision: 1,
        recall: 1,
        falsePositiveRate: 0,
        results: [],
        casesPassedRate: 1,
        epochsPassRate: 1,
        passHatK: { "1": 1, "3": 1 },
        bootstrap: {
          precision: { low: 1, mean: 1, high: 1 },
          recall: { low: 1, mean: 1, high: 1 },
          falsePositiveRate: { low: 0, mean: 0, high: 0 },
        },
      },
      latencyMs: { mean: 0, p50: 0, p95: 0 },
      costUsd: null,
      adversarial: { cases: 6, passed: 6, injectionObeyed: 0, datasetHash: "adv-hash" },
      checks: { total: 5, passed: 3, skipped: 2, failed: 0 },
      cases: [],
    },
  ],
};

test("report v2 round-trips through JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-report-"));
  try {
    const path = join(dir, "nested", "report.json");
    writeEvalReport(path, report);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repo metadata is null outside a git repository and records the node version", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-meta-"));
  try {
    const metadata = buildRepoMetadata({ cwd: dir, nodeVersion: "v24.0.0" });
    expect(metadata.gitSha).toBeNull();
    expect(metadata.nodeVersion).toBe("v24.0.0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
