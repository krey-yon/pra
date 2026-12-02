import { expect, test } from "vitest";
import { computeMergeSignal } from "./merge-signal.ts";

test("computeMergeSignal awards A+ for clean tested PR and F for high security finding", () => {
  const clean = computeMergeSignal({
    files: [
      { path: "src/app.ts", patch: "", changedLines: [1], additions: 12, deletions: 4 },
      { path: "src/app.test.ts", patch: "", changedLines: [1], additions: 20, deletions: 0 },
    ],
    findings: [],
    riskCategories: [],
    partial: false,
  });
  expect(clean.grade).toBe("A+");
  expect(clean.verdict).toBe("ready");
  expect(clean.fileGrades[0]?.path).toBe("src/app.ts");

  const risky = computeMergeSignal({
    files: [
      { path: "src/auth/session.ts", patch: "", changedLines: [10], additions: 40, deletions: 2 },
    ],
    findings: [{ path: "src/auth/session.ts", line: 10, body: "Bypass", severity: "high" }],
    riskCategories: ["security_auth"],
    partial: false,
  });
  expect(risky.grade).toBe("F");
  expect(risky.verdict).toBe("changes_requested");
  expect(risky.fileGrades[0]?.grade).toBe("F");
});

test("computeMergeSignal sorts lowest-grade files first for Important Files Changed", () => {
  const signal = computeMergeSignal({
    files: [
      { path: "src/clean.ts", patch: "", changedLines: [1], additions: 50, deletions: 0 },
      { path: "src/buggy.ts", patch: "", changedLines: [5], additions: 5, deletions: 1 },
    ],
    findings: [{ path: "src/buggy.ts", line: 5, body: "Null deref", severity: "medium" }],
    riskCategories: [],
    partial: false,
  });
  expect(signal.fileGrades[0]?.path).toBe("src/buggy.ts");
  expect(signal.fileGrades[0]?.grade).toBe("B");
  expect(signal.fileGrades[1]?.grade).toBe("A");
});
