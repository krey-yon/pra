import { expect, test } from "vitest";
import type { SnapshotFile } from "../execution/contracts.ts";
import { formatCommentableRanges, parseAndAnchorReview } from "./line-anchor.ts";

function reviewJson(
  findings: Array<{
    path: string;
    line: number;
    startLine?: number;
    body: string;
    severity: "low" | "medium" | "high";
  }>,
): string {
  return JSON.stringify({ summary: "Review summary", findings });
}

test("parseAndAnchorReview requires exact RIGHT-side line matches in hunkRightLines", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "@@ -8,5 +8,5 @@",
      changedLines: [12],
      hunkRightLines: [8, 9, 10, 12],
    },
    {
      path: "src/fallback.ts",
      patch: "@@ -20,2 +20,2 @@",
      changedLines: [20, 21],
      hunkRightLines: [],
    },
  ];

  const exactContext = parseAndAnchorReview(
    reviewJson([{ path: "src/a.ts", line: 9, body: "Context line", severity: "medium" }]),
    files,
  );
  expect(exactContext.findings).toEqual([
    { path: "src/a.ts", line: 9, body: "Context line", severity: "medium" },
  ]);

  const exactFallback = parseAndAnchorReview(
    reviewJson([{ path: "src/fallback.ts", line: 21, body: "Fallback changed", severity: "low" }]),
    files,
  );
  expect(exactFallback.findings[0]?.line).toBe(21);
});

test("parseAndAnchorReview rejects off-by-1 and off-by-2 lines without snapping and includes range hints", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "@@ -8,5 +8,5 @@",
      changedLines: [12],
      hunkRightLines: [8, 9, 10, 12],
    },
  ];

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/a.ts", line: 11, body: "Off by 1", severity: "high" }]),
      files,
    ),
  ).toThrow(/invalid_model_output|anchored.*\[8-10, 12\]/);

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/a.ts", line: 14, body: "Off by 2", severity: "medium" }]),
      files,
    ),
  ).toThrow(/\[8-10, 12\]/);

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/a.ts", line: 7, body: "Off by -1", severity: "low" }]),
      files,
    ),
  ).toThrow(/\[8-10, 12\]/);
});

test("parseAndAnchorReview validates contiguous multi-line suggestion ranges", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "@@ -8,5 +8,5 @@",
      changedLines: [10],
      hunkRightLines: [8, 9, 10, 12],
    },
  ];

  const validSpan = parseAndAnchorReview(
    reviewJson([{ path: "src/a.ts", startLine: 8, line: 10, body: "Span", severity: "high" }]),
    files,
  );
  expect(validSpan.findings[0]).toMatchObject({ path: "src/a.ts", startLine: 8, line: 10 });

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/a.ts", startLine: 10, line: 12, body: "Gap at 11", severity: "high" }]),
      files,
    ),
  ).toThrow(/multi-line suggestion range/);
});

test("parseAndAnchorReview with allowPartialDrop preserves exact valid siblings and fails with range hint when zero survive", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "@@ -10,2 +10,2 @@",
      changedLines: [10],
      hunkRightLines: [10, 11],
    },
  ];

  const partial = parseAndAnchorReview(
    reviewJson([
      { path: "src/missing.ts", line: 1, body: "Unknown file", severity: "low" },
      { path: "src/a.ts", line: 12, body: "Off by 1", severity: "low" },
      { path: "src/a.ts", line: 11, body: "Exact valid", severity: "high" },
    ]),
    files,
    20,
    { allowPartialDrop: true },
  );
  expect(partial.findings).toEqual([
    { path: "src/a.ts", line: 11, body: "Exact valid", severity: "high" },
  ]);

  expect(() =>
    parseAndAnchorReview(
      reviewJson([
        { path: "src/a.ts", line: 12, body: "Off by 1", severity: "low" },
        { path: "src/missing.ts", line: 1, body: "Unknown file", severity: "low" },
      ]),
      files,
      20,
      { allowPartialDrop: true },
    ),
  ).toThrow(/\[10-11\]/);

  const empty = parseAndAnchorReview(reviewJson([]), files, 20, { allowPartialDrop: true });
  expect(empty.findings).toEqual([]);
});

test("formatCommentableRanges compresses contiguous RIGHT-side lines", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "",
      changedLines: [10],
      hunkRightLines: [12, 8, 9, 10, 12, 15, 16],
    },
    {
      path: "src/b.ts",
      patch: "",
      changedLines: [3, 4],
    },
    {
      path: "src/empty.ts",
      patch: "",
      changedLines: [],
      hunkRightLines: [],
    },
  ];

  expect(formatCommentableRanges(files)).toBe(
    ["- src/a.ts: [8-10, 12, 15-16]", "- src/b.ts: [3-4]", "- src/empty.ts: []"].join("\n"),
  );
});
