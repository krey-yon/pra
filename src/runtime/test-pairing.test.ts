import { expect, test, vi } from "vitest";
import type { Run, Snapshot, SnapshotFile } from "../execution/contracts.ts";
import {
  buildTestContextSummary,
  groupFilesForReview,
  isTestFilePath,
  testStem,
} from "./diff-context.ts";
import { formatContextPrompt } from "./prompts.ts";

test("test path detection and stem pairing handle common conventions", () => {
  expect(isTestFilePath("src/a.test.ts")).toBe(true);
  expect(isTestFilePath("src/a.spec.tsx")).toBe(true);
  expect(isTestFilePath("tests/test_foo.py")).toBe(true);
  expect(isTestFilePath("src/__tests__/helper.ts")).toBe(true);
  expect(isTestFilePath("src/contest.ts")).toBe(false);
  expect(testStem("src/foo.ts")).toBe("foo");
  expect(testStem("tests/test_foo.py")).toBe("foo");
  expect(testStem("src/foo.spec.ts")).toBe("foo");
});

test("groupFilesForReview keeps paired source and tests in the same bundle across directories", () => {
  const patch = `@@ -1 +1 @@\n+${"x".repeat(520)}`;
  const files: SnapshotFile[] = [
    {
      path: "src/feature/foo.ts",
      patch,
      changedLines: [1],
    },
    {
      path: "tests/test_foo.py",
      patch,
      changedLines: [1],
    },
    ...Array.from({ length: 10 }, (_, index) => ({
      path: `src/feature/mod${index}.ts`,
      patch,
      changedLines: [1],
    })),
  ];
  const bundles = groupFilesForReview(files, 900, 3);
  expect(bundles.length).toBeGreaterThan(1);
  const pairBundle = bundles.find((bundle) =>
    bundle.some((file) => file.path === "src/feature/foo.ts"),
  );
  expect(pairBundle?.some((file) => file.path === "tests/test_foo.py")).toBe(true);
  for (const bundle of bundles) {
    const hasSource = bundle.some((file) => file.path === "src/feature/foo.ts");
    const hasTest = bundle.some((file) => file.path === "tests/test_foo.py");
    expect(hasSource).toBe(hasTest);
  }
});

test("buildTestContextSummary extracts headers from changed tests and sibling repo files", async () => {
  const changedSummary = await buildTestContextSummary({
    files: [
      {
        path: "src/utils.ts",
        patch: "@@ -1 +1 @@\n+export const value = 1;",
        changedLines: [1],
      },
      {
        path: "src/utils.test.ts",
        patch:
          "@@ -1 +1,3 @@\n+describe('utils', () => {\n+  it('handles empty input', () => {\n+  });",
        changedLines: [1, 2, 3],
      },
    ],
  });
  expect(changedSummary).toContain("src/utils.test.ts (in PR diff)");
  expect(changedSummary).toContain("utils");
  expect(changedSummary).toContain("handles empty input");

  const readFile = vi.fn(async (path: string) => {
    if (path !== "src/helper.test.ts") {
      return { ok: false as const, code: "not_found" as const, message: "missing", retryable: false };
    }
    return {
      ok: true as const,
      path,
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 4,
      startLine: 1,
      endLine: 3,
      rows: [
        { line: 1, text: 'describe("helper", () => {' },
        { line: 2, text: '  test("computes values", () => {' },
        { line: 3, text: "  });" },
      ],
      truncated: true,
    };
  });
  const siblingSummary = await buildTestContextSummary({
    files: [
      {
        path: "src/helper.ts",
        patch: "@@ -1 +1 @@\n+export const helper = () => 1;",
        changedLines: [1],
      },
    ],
    repoTools: {
      readFile,
      searchCode: vi.fn(async () => ({
        ok: true as const,
        items: [],
        completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
      })),
      listDirectory: vi.fn(async () => ({
        ok: true as const,
        path: "",
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        entries: [],
        completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
      })),
    },
  });
  expect(siblingSummary).toContain("src/helper.test.ts");
  expect(siblingSummary).toContain("helper");
  expect(siblingSummary).toContain("computes values");
});

test("formatContextPrompt injects the related_tests block inside the untrusted boundary", () => {
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "Change",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [],
    partial: false,
    trustedInstructions: "",
  };
  const prompt = formatContextPrompt({
    run,
    snapshot,
    files: [],
    budgetBytes: 10_000,
    relatedTests: "- src/utils.test.ts: utils; handles empty input",
  });
  expect(prompt.text).toContain(
    "<related_tests>\n- src/utils.test.ts: utils; handles empty input\n</related_tests>",
  );
});
