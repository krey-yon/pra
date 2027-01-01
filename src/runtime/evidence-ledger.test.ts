import { describe, expect, test } from "vitest";
import type { Finding, SnapshotFile } from "../execution/contracts.ts";
import { EvidenceLedger, segmentsExcluding } from "./evidence-ledger.ts";
import { MAX_EVIDENCE_LINE_CHARS, windowLines } from "./tools/lines.ts";
import type { ToolOutcome } from "./tools/registry.ts";

const HEAD = "head-sha-1";

function readOutcome(overrides: {
  path?: string;
  ref?: "head" | "base";
  refSha?: string;
  rows: Array<{ line: number; text: string }>;
  clampedLines?: number[];
}): ToolOutcome {
  const first = overrides.rows[0]?.line ?? 1;
  const last = overrides.rows[overrides.rows.length - 1]?.line ?? first;
  return {
    ok: true,
    tool: "read_file",
    data: {
      kind: "read",
      path: overrides.path ?? "src/a.ts",
      ref: overrides.ref ?? "head",
      refSha: overrides.refSha ?? HEAD,
      snapshotId: `${overrides.ref ?? "head"}:${overrides.refSha ?? HEAD}`,
      totalLines: 200,
      startLine: first,
      endLine: last,
      rows: overrides.rows,
      truncated: false,
      ...(overrides.clampedLines ? { clampedLines: overrides.clampedLines } : {}),
    },
    completeness: { status: "complete" },
    repairedFields: [],
  };
}

function finding(overrides: Partial<Finding> & Pick<Finding, "path" | "line">): Finding {
  return {
    body: "Issue description",
    severity: "medium",
    ...overrides,
  };
}

describe("segmentsExcluding", () => {
  test("splits around interior, boundary, and adjacent excluded lines", () => {
    expect(segmentsExcluding(1, 10, new Set())).toEqual([[1, 10]]);
    expect(segmentsExcluding(1, 10, new Set([1, 4, 5, 10]))).toEqual([
      [2, 3],
      [6, 9],
    ]);
    expect(segmentsExcluding(5, 5, new Set([5]))).toEqual([]);
    expect(segmentsExcluding(5, 10, new Set([1, 20]))).toEqual([[5, 10]]);
    expect(segmentsExcluding(10, 5, new Set())).toEqual([]);
    expect(segmentsExcluding(0, 5, new Set())).toEqual([]);
  });
});

describe("EvidenceLedger", () => {
  test("merges overlapping and contiguous intervals and ignores mismatched headSha", () => {
    const ledger = new EvidenceLedger(HEAD);
    expect(ledger.recordInterval("src/a.ts", "other-sha", 1, 10)).toBe(false);
    expect(ledger.recordInterval("src/a.ts", HEAD, 10, 5)).toBe(false);
    expect(ledger.recordInterval("src/a.ts", HEAD, 0, 5)).toBe(false);

    expect(ledger.recordInterval("./src/a.ts", HEAD, 10, 15)).toBe(true);
    expect(ledger.recordInterval("src/a.ts", HEAD, 16, 20)).toBe(true); // contiguous
    expect(ledger.recordInterval("src/a.ts", HEAD, 5, 12)).toBe(true); // overlapping

    expect(ledger.covers("src/a.ts", 5, 20)).toEqual({ ok: true });
    expect(ledger.covers("src/a.ts", 4, 20)).toEqual({
      ok: false,
      reason: "range_gap",
      missingRange: [4, 4],
    });
    expect(ledger.formatDeliveredSummary()).toBe("- src/a.ts: [5-20]");
  });

  test("excludes clamped lines and reports clamped_line reason explicitly", () => {
    const ledger = new EvidenceLedger(HEAD);
    expect(ledger.recordInterval("src/min.ts", HEAD, 1, 10, [4, 5])).toBe(true);

    expect(ledger.covers("src/min.ts", 1, 3)).toEqual({ ok: true });
    expect(ledger.covers("src/min.ts", 6, 10)).toEqual({ ok: true });
    expect(ledger.covers("src/min.ts", 4, 4)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [4, 4],
    });
    expect(ledger.covers("src/min.ts", 3, 7)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [4, 5],
    });
    expect(ledger.formatDeliveredSummary()).toBe("- src/min.ts: [1-3, 6-10]");

    // Even a subsequent read claiming [4, 5] without clampedLines does not erase clamped status.
    expect(ledger.recordInterval("src/min.ts", HEAD, 4, 5)).toBe(false);
    expect(ledger.covers("src/min.ts", 4, 4)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [4, 4],
    });
  });

  test("recordReadOutcome ignores base ref, mismatched sha, failures, and non-read tools", () => {
    const ledger = new EvidenceLedger(HEAD);
    expect(
      ledger.recordReadOutcome(readOutcome({ ref: "base", rows: [{ line: 1, text: "a" }] })),
    ).toBe(false);
    expect(
      ledger.recordReadOutcome(readOutcome({ refSha: "wrong-sha", rows: [{ line: 1, text: "a" }] })),
    ).toBe(false);
    expect(
      ledger.recordReadOutcome({
        ok: false,
        code: "not_found",
        message: "missing",
        retryable: false,
      }),
    ).toBe(false);
    expect(
      ledger.recordReadOutcome({
        ok: true,
        tool: "search_code",
        data: { kind: "search", query: "foo", matches: [{ path: "src/a.ts", fragment: "foo" }] },
        completeness: { status: "complete" },
        repairedFields: [],
      }),
    ).toBe(false);

    // Non-contiguous rows + clamped line from windowLines.
    const longLine = "x".repeat(MAX_EVIDENCE_LINE_CHARS + 1);
    const win = windowLines(`line1\n${longLine}\nline3`, 1, 3);
    expect(win.clampedLines).toEqual([2]);
    expect(win.rows[1]?.text.length).toBe(MAX_EVIDENCE_LINE_CHARS);

    expect(
      ledger.recordReadOutcome(
        readOutcome({ path: "src/long.ts", rows: win.rows, clampedLines: win.clampedLines }),
      ),
    ).toBe(true);
    expect(ledger.covers("src/long.ts", 1)).toEqual({ ok: true });
    expect(ledger.covers("src/long.ts", 2)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [2, 2],
    });
    expect(ledger.covers("src/long.ts", 3)).toEqual({ ok: true });
  });

  test("recordDiffFiles seeds hunkRightLines (falling back to changedLines) and excludes clamped patch lines", () => {
    const longCode = "a".repeat(MAX_EVIDENCE_LINE_CHARS + 5);
    const files: Array<Pick<SnapshotFile, "path" | "patch" | "hunkRightLines" | "changedLines">> = [
      {
        path: "src/diff.ts",
        patch: [
          "@@ -10,3 +10,3 @@",
          " const ok = 1;",
          "-const old = 2;",
          `+${longCode}`,
          " const tail = 3;",
        ].join("\n"),
        changedLines: [11],
        hunkRightLines: [10, 11, 12],
      },
      {
        path: "src/fallback.ts",
        patch: "@@ -5,1 +5,1 @@\n+const fine = true;",
        changedLines: [5],
      },
      {
        path: "src/exact-limit.ts",
        patch: `@@ -1,1 +1,1 @@\n+${"b".repeat(MAX_EVIDENCE_LINE_CHARS)}`,
        changedLines: [1],
      },
    ];

    const ledger = new EvidenceLedger(HEAD);
    ledger.recordDiffFiles(files, "stale-sha");
    expect(ledger.covers("src/diff.ts", 10)).toMatchObject({ ok: false, reason: "no_evidence" });

    ledger.recordDiffFiles(files, HEAD);
    expect(ledger.covers("src/diff.ts", 10)).toEqual({ ok: true });
    expect(ledger.covers("src/diff.ts", 11)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [11, 11],
    });
    expect(ledger.covers("src/diff.ts", 12)).toEqual({ ok: true });
    expect(ledger.covers("src/fallback.ts", 5)).toEqual({ ok: true });
    expect(ledger.covers("src/exact-limit.ts", 1)).toEqual({ ok: true });
  });

  test("assertFindingsHaveEvidence checks primary ranges and prose refs without false positives on URLs or timestamps", () => {
    const ledger = new EvidenceLedger(HEAD);
    ledger.recordInterval("src/a.ts", HEAD, 10, 20, [15]);
    ledger.recordInterval("src/b.ts", HEAD, 1, 10);

    const okWithUrlAndTimestamp = finding({
      path: "src/a.ts",
      line: 12,
      body:
        "See https://github.com/org/repo/blob/main/src/uncovered.ts:99 and http://localhost:3000/api/v1/users:8080 " +
        "at 12:34:56. Valid ref `src/b.ts:3-5` matches.",
    });
    const badUncoveredFile = finding({ path: "src/missing.ts", line: 4 });
    const badRangeGap = finding({ path: "src/a.ts", startLine: 8, line: 12 });
    const badClamped = finding({ path: "src/a.ts", line: 15 });
    const badProseRef = finding({
      path: "src/a.ts",
      line: 12,
      body: "Breaks caller in src/caller.ts:42-45.",
    });
    const badProseRangeGap = finding({
      path: "src/a.ts",
      line: 12,
      body: "Calls helper in src/b.ts:8-12 without guard.",
    });

    const result = ledger.assertFindingsHaveEvidence([
      okWithUrlAndTimestamp,
      badUncoveredFile,
      badRangeGap,
      badClamped,
      badProseRef,
      badProseRangeGap,
    ]);

    expect(result.verified).toEqual([okWithUrlAndTimestamp]);
    expect(result.rejected.map((r) => r.reason)).toEqual([
      "no_evidence",
      "range_gap",
      "clamped_line",
      "uncited_prose_ref",
      "uncited_prose_ref",
    ]);
  });

  test("formatDeliveredSummary is deterministic and bounded for many files", () => {
    const ledger = new EvidenceLedger(HEAD);
    expect(ledger.formatDeliveredSummary()).toBe("(none)");

    for (let i = 0; i < 80; i++) {
      const name = `src/module-${String(i).padStart(2, "0")}.ts`;
      ledger.recordInterval(name, HEAD, 1, 5);
      ledger.recordInterval(name, HEAD, 10, 10);
    }
    const summary = ledger.formatDeliveredSummary();
    expect(summary).toContain("- src/module-00.ts: [1-5, 10]");
    expect(summary).toContain("more files");
    expect(summary.length).toBeLessThanOrEqual(4_100);
  });
});
