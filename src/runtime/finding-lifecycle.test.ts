import { expect, test } from "vitest";
import type { Finding, Snapshot } from "../execution/contracts.ts";
import { extractRightLineContents } from "./diff-context.ts";
import { codeLineHashFromContents, fingerprintFinding } from "./memory.ts";
import { filterFindings, selectPublications } from "./verifier.ts";

const twelveLines = Array.from({ length: 12 }, (_, i) => `const value${i + 1} = ${i + 1};`);
const patch = ["@@ -1,12 +1,12 @@", ...twelveLines.map((line) => `+${line}`)].join("\n");

const finding: Finding = {
  path: "src/a.ts",
  line: 10,
  body: "Actor guard is missing before the privileged write",
  severity: "high",
  confidence: "high",
  category: "security",
};

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    headSha: "head-2",
    baseSha: "base",
    title: "Fixture",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [{ path: "src/a.ts", patch, changedLines: [10], hunkRightLines: [1, 12] }],
    partial: false,
    trustedInstructions: "",
    ...overrides,
  };
}

function memoryRow(overrides: Record<string, unknown> = {}) {
  return {
    fingerprint: fingerprintFinding(finding.path, finding.body),
    path: finding.path,
    line: finding.line,
    severity: "high" as const,
    body: finding.body,
    status: "open" as const,
    headSha: "head-1",
    codeLineHash: codeLineHashFromContents(extractRightLineContents(patch), 10),
    ruleKey: "security",
    ...overrides,
  };
}

test("an open remembered finding never erases a rediscovered observation", () => {
  const snap = snapshot({
    memory: { prFindings: [memoryRow()], repoRules: [] },
    priorReviewComments: [
      {
        id: 7,
        author: "strivon[bot]",
        isBot: true,
        path: "src/a.ts",
        line: 10,
        body: finding.body,
      },
    ],
  });

  // Full review: kept as an observation, no second notification.
  expect(filterFindings([finding], snap).findings).toHaveLength(1);
  const full = selectPublications([finding], snap);
  expect(full.publications).toHaveLength(0);
  expect(full.suppressed[0]?.reason).toBe("existing_memory");

  // Incremental/truncated review: same result; a partial patch is not a fix.
  const incremental = snapshot({
    ...snap,
    partial: true,
    files: [
      {
        path: "src/a.ts",
        patch: "@@ -9,3 +9,3 @@\n context\n+changed\n context",
        changedLines: [10],
      },
    ],
  });
  expect(filterFindings([finding], incremental).findings).toHaveLength(1);
  expect(selectPublications([finding], incremental).publications).toHaveLength(0);
});

test("shifted line, rename alias and identical text in another file stay distinct", () => {
  const memory = { prFindings: [memoryRow()], repoRules: [] };

  // Same issue one line lower: still the same notification target.
  const shifted = { ...finding, line: 11 };
  expect(selectPublications([shifted], snapshot({ memory })).publications).toHaveLength(0);

  // Renamed file: previousPath is a valid alias.
  const renamed = snapshot({
    memory,
    files: [
      {
        path: "src/b.ts",
        previousPath: "src/a.ts",
        patch,
        changedLines: [10],
        hunkRightLines: [1, 12],
      },
    ],
  });
  expect(selectPublications([{ ...finding, path: "src/b.ts" }], renamed).publications).toHaveLength(
    0,
  );

  // Identical text in a different file is a different logical occurrence.
  const otherFile = snapshot({
    memory: { prFindings: [], repoRules: [] },
    files: [...snapshot().files],
  });
  const twoCopies = [finding, { ...finding, path: "src/b.ts" }];
  expect(filterFindings(twoCopies, otherFile).findings).toHaveLength(2);
  expect(selectPublications(twoCopies, otherFile).publications).toHaveLength(2);
});

test("a far edit or unrelated change allows a fresh notification; empty review is safe", () => {
  const memory = { prFindings: [memoryRow()], repoRules: [] };
  const far = { ...finding, line: 300, body: "Unrelated new defect in another region" };
  expect(selectPublications([far], snapshot({ memory })).publications).toHaveLength(1);

  expect(filterFindings([], snapshot({ memory }))).toEqual({ findings: [], suppressedCount: 0 });
  expect(selectPublications([], snapshot({ memory })).publications).toEqual([]);
});

test("explicit human dispositions suppress notification but not the observation", () => {
  for (const status of ["dismissed", "false_positive", "wontfix"] as const) {
    const snap = snapshot({
      memory: { prFindings: [memoryRow({ status })], repoRules: [] },
    });
    expect(filterFindings([finding], snap).findings).toHaveLength(1);
    const selected = selectPublications([finding], snap);
    expect(selected.publications).toHaveLength(0);
    expect(selected.suppressed[0]?.reason).toBe("existing_memory");
  }
});

test("publication limits apply after repeat suppression, not to observations", () => {
  const candidates = Array.from({ length: 5 }, (_, i) => ({
    ...finding,
    line: i + 1,
    body: [
      "Missing actor guard",
      "Unbounded retry loop",
      "Leaked file handle",
      "SQL string concat",
      "Path traversal",
    ][i]!,
  }));
  const policy = {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 3,
    minSeverity: "low" as const,
    verifyFindings: true,
    enableSuggestions: true,
  };
  const snap = snapshot({
    memory: { prFindings: [memoryRow({ line: 1, body: candidates[0]!.body })], repoRules: [] },
  });
  const filtered = filterFindings(candidates, snap, policy);
  expect(filtered.findings).toHaveLength(3);
  const selected = selectPublications(filtered.findings, snap, policy);
  expect(selected.publications).toHaveLength(2);
  expect(selected.suppressed.map((s) => s.path)).toEqual(["src/a.ts"]);
  expect(selected.publications.map((f) => f.line)).toEqual([2, 3]);
});
