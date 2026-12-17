import { expect, test } from "vitest";
import type { Snapshot } from "../execution/contracts.ts";
import { parseAndAnchorReview } from "./line-anchor.ts";
import { verifyCitationsDeterministically } from "./verifier.ts";

const files = [
  {
    path: "src/a.ts",
    patch: "@@ -9,3 +9,3 @@\n context\n-old\n+new\n context2",
    changedLines: [10],
    hunkRightLines: [9, 10, 11],
  },
];

function reviewJson(finding: Record<string, unknown>) {
  return JSON.stringify({
    summary: "Summary",
    findings: [{ path: "src/a.ts", line: 10, body: "Fix it", severity: "medium", ...finding }],
  });
}

test("parseAndAnchorReview accepts a contiguous startLine range inside a hunk", () => {
  const parsed = parseAndAnchorReview(reviewJson({ startLine: 9 }), files, 20);
  expect(parsed.findings[0]).toMatchObject({ path: "src/a.ts", line: 10, startLine: 9 });
});

test("parseAndAnchorReview rejects non-contiguous or inverted startLine ranges", () => {
  expect(() => parseAndAnchorReview(reviewJson({ startLine: 5 }), files, 20)).toThrow();
  expect(() => parseAndAnchorReview(reviewJson({ startLine: 10 }), files, 20)).toThrow();
  expect(() => parseAndAnchorReview(reviewJson({ startLine: "9" }), files, 20)).toThrow();
});

function snapshot(): Snapshot {
  return {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files,
    partial: false,
    trustedInstructions: "",
  };
}

test("verifier keeps valid multi-line suggestions and downgrades malformed ones", () => {
  const twoLineSuggestion = "Fix:\n\n```suggestion\nconst a = 1;\nconst b = 2;\n```";
  const valid = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 10,
        startLine: 9,
        body: twoLineSuggestion,
        severity: "medium",
      },
    ],
    snapshot(),
  );
  expect(valid.findings[0]?.body).toContain("```suggestion");

  const missingRange = verifyCitationsDeterministically(
    [{ path: "src/a.ts", line: 10, body: twoLineSuggestion, severity: "medium" }],
    snapshot(),
  );
  expect(missingRange.findings).toHaveLength(1);
  expect(missingRange.findings[0]?.body).toContain("```text");
  expect(missingRange.findings[0]?.body).not.toContain("```suggestion");

  const singleLine = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 10,
        body: "Fix:\n\n```suggestion\nconst fixed = true;\n```",
        severity: "medium",
      },
    ],
    snapshot(),
  );
  expect(singleLine.findings[0]?.body).toContain("```suggestion");

  const nonContiguous = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 10,
        startLine: 4,
        body: twoLineSuggestion,
        severity: "medium",
      },
    ],
    snapshot(),
  );
  expect(nonContiguous.findings[0]?.body).toContain("```text");
});
