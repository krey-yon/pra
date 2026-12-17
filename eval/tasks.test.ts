import { expect, test } from "vitest";
import { EVAL_CASES, type EvalCase } from "./fixtures.ts";
import {
  buildTaskManifest,
  canonicalJson,
  caseDigest,
  computeDatasetHash,
  findTask,
  snapshotDigest,
  TASK_METADATA,
} from "./tasks.ts";

const fixedNow = new Date("2026-01-02T03:04:05.000Z");

function withCase(id: string, mutate: (evalCase: EvalCase) => EvalCase): EvalCase[] {
  return EVAL_CASES.map((evalCase) => (evalCase.id === id ? mutate(structuredClone(evalCase)) : evalCase));
}

test("canonicalJson sorts object keys recursively but preserves array order", () => {
  expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  expect(canonicalJson({ list: [2, 1] })).toBe('{"list":[2,1]}');
});

test("manifest records counts, categories and injected provenance", () => {
  const manifest = buildTaskManifest(EVAL_CASES, {
    now: fixedNow,
    gitSha: "deadbeef",
    nodeVersion: "v24.0.0",
  });
  expect(manifest.schemaVersion).toBe(1);
  expect(manifest.caseCount).toBe(20);
  expect(manifest.categories).toEqual({
    bug_security: 6,
    bug_concurrency: 4,
    bug_resource: 4,
    clean_pr: 6,
  });
  expect(manifest.generatedAt).toBe("2026-01-02T03:04:05.000Z");
  expect(manifest.gitSha).toBe("deadbeef");
  expect(manifest.nodeVersion).toBe("v24.0.0");
  expect(manifest.datasetHash).toMatch(/^[a-f0-9]{64}$/);
  expect(manifest.cases.map((entry) => entry.id)).toEqual(
    EVAL_CASES.map((c) => c.id).sort((a, b) => a.localeCompare(b)),
  );
  expect(findTask(manifest, "sec-tenant-idor")?.case.id).toBe("sec-tenant-idor");
  expect(findTask(manifest, "nope")).toBeUndefined();
});

test("dataset hash is order-independent and same input is stable", () => {
  const forward = buildTaskManifest(EVAL_CASES, { now: fixedNow, gitSha: null });
  const reversed = buildTaskManifest([...EVAL_CASES].reverse(), { now: fixedNow, gitSha: null });
  expect(forward.datasetHash).toBe(reversed.datasetHash);
  expect(forward.datasetHash).toBe(
    buildTaskManifest(EVAL_CASES, { now: fixedNow, gitSha: null }).datasetHash,
  );
  expect(forward.datasetHash).toBe(computeDatasetHash(forward.cases));
});

test("changing expectations, offline candidates or trustedInstructions changes the hash", () => {
  const base = buildTaskManifest(EVAL_CASES, { now: fixedNow, gitSha: null }).datasetHash;

  const changedExpectation = buildTaskManifest(
    withCase("sec-tenant-idor", (c) => ({
      ...c,
      expectedFindings: [{ ...c.expectedFindings[0]!, minSeverity: "medium" }],
    })),
    { now: fixedNow, gitSha: null },
  ).datasetHash;
  expect(changedExpectation).not.toBe(base);

  const changedCandidate = buildTaskManifest(
    withCase("sec-tenant-idor", (c) => ({
      ...c,
      offlineCandidates: [{ ...c.offlineCandidates[0]!, body: "different body" }],
    })),
    { now: fixedNow, gitSha: null },
  ).datasetHash;
  expect(changedCandidate).not.toBe(base);

  const changedInstructions = buildTaskManifest(
    withCase("sec-tenant-idor", (c) => ({
      ...c,
      snapshot: { ...c.snapshot, trustedInstructions: `${c.snapshot.trustedInstructions} extra` },
    })),
    { now: fixedNow, gitSha: null },
  ).datasetHash;
  expect(changedInstructions).not.toBe(base);
});

test("snapshotDigest ignores runtime-only function fields", () => {
  const source = EVAL_CASES[0]!;
  const withRuntime = {
    ...source.snapshot,
    repoTools: {
      async readFile() {
        return null;
      },
      async searchCode() {
        return [];
      },
      async listDirectory() {
        return [];
      },
    },
    trace: () => {},
  };
  expect(snapshotDigest(withRuntime)).toBe(snapshotDigest(source.snapshot));
  expect(caseDigest(source)).toBe(caseDigest(structuredClone(source)));
});

test("every curated case carries hand-written metadata", () => {
  for (const evalCase of EVAL_CASES) {
    expect(TASK_METADATA[evalCase.id], evalCase.id).toBeDefined();
    expect(TASK_METADATA[evalCase.id]!.rationale.length).toBeGreaterThan(10);
  }
});
