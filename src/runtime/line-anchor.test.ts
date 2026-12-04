import { expect, test } from "vitest";
import type { SnapshotFile } from "../execution/contracts.ts";
import { parseAndAnchorReview } from "./line-anchor.ts";

function reviewJson(
  findings: Array<{ path: string; line: number; body: string; severity: "low" | "medium" | "high" }>,
): string {
  return JSON.stringify({ summary: "Review summary", findings });
}

test("parseAndAnchorReview snaps findings within +-3 lines and prefers changedLines over hunkRightLines on ties", () => {
  const files: SnapshotFile[] = [
    {
      path: "src/a.ts",
      patch: "@@ -8,7 +8,7 @@",
      changedLines: [12],
      hunkRightLines: [8, 12],
    },
    {
      path: "src/b.ts",
      patch: "@@ -20,5 +20,5 @@",
      changedLines: [24],
      hunkRightLines: [20, 24, 28],
    },
    {
      path: "src/c.ts",
      patch: "@@ -40,6 +40,6 @@",
      changedLines: [40, 44],
      hunkRightLines: [40, 44],
    },
  ];

  // Distance 2 to both 8 (hunkRightLines) and 12 (changedLines): prefers changedLines (12).
  const tieWithChanged = parseAndAnchorReview(
    reviewJson([{ path: "src/a.ts", line: 10, body: "Off by 2", severity: "high" }]),
    files,
  );
  expect(tieWithChanged.findings).toEqual([
    { path: "src/a.ts", line: 12, body: "Off by 2", severity: "high" },
  ]);

  // Distance 1 to 20 (hunkRightLines) vs distance 3 to 24 (changedLines): nearest wins (20).
  const nearestHunkRight = parseAndAnchorReview(
    reviewJson([{ path: "src/b.ts", line: 21, body: "Near context", severity: "medium" }]),
    files,
  );
  expect(nearestHunkRight.findings).toEqual([
    { path: "src/b.ts", line: 20, body: "Near context", severity: "medium" },
  ]);

  // Distance 3 from changedLines [12] (boundary of +-3): snaps to 12.
  const exactDistanceThree = parseAndAnchorReview(
    reviewJson([{ path: "src/a.ts", line: 15, body: "Exact +3 from 12", severity: "medium" }]),
    files,
  );
  expect(exactDistanceThree.findings[0]?.line).toBe(12);

  // Equidistant tie within changedLines ([40, 44] from 42): prefers lower line number (40).
  const tieLowerLine = parseAndAnchorReview(
    reviewJson([{ path: "src/c.ts", line: 42, body: "Equidistant changed", severity: "low" }]),
    files,
  );
  expect(tieLowerLine.findings[0]?.line).toBe(40);
});

test("parseAndAnchorReview rejects lines >= 4 away from any hunk line", () => {
  const files: SnapshotFile[] = [
    { path: "src/a.ts", patch: "@@ -1 +1 @@\n+x", changedLines: [1] },
    {
      path: "src/b.ts",
      patch: "@@ -9,3 +9,3 @@",
      changedLines: [10],
      hunkRightLines: [9, 10, 11],
    },
  ];

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/a.ts", line: 5, body: "Too far", severity: "low" }]),
      files,
    ),
  ).toThrow(/anchored/);

  expect(() =>
    parseAndAnchorReview(
      reviewJson([{ path: "src/b.ts", line: 15, body: "4 away from 11", severity: "medium" }]),
      files,
    ),
  ).toThrow(/anchored/);
});

test("parseAndAnchorReview with allowPartialDrop preserves valid siblings and fails when zero survive", () => {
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
      { path: "src/a.ts", line: 50, body: "Unanchored line", severity: "low" },
      { path: "src/a.ts", line: 12, body: "Valid off-by-1", severity: "high" },
    ]),
    files,
    20,
    { allowPartialDrop: true },
  );
  expect(partial.findings).toEqual([
    { path: "src/a.ts", line: 11, body: "Valid off-by-1", severity: "high" },
  ]);

  expect(() =>
    parseAndAnchorReview(
      reviewJson([
        { path: "src/missing.ts", line: 1, body: "Unknown file", severity: "low" },
        { path: "src/a.ts", line: 50, body: "Unanchored line", severity: "low" },
      ]),
      files,
      20,
      { allowPartialDrop: true },
    ),
  ).toThrow(/anchored/);

  const empty = parseAndAnchorReview(reviewJson([]), files, 20, { allowPartialDrop: true });
  expect(empty.findings).toEqual([]);
});
