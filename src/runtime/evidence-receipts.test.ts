import { describe, expect, test } from "vitest";
import type { RepoPolicy, Snapshot, SnapshotFile } from "../execution/contracts.ts";
import {
  computeCandidateId,
  computePolicyHash,
  computeSnapshotContentId,
  computeSpanContentId,
  createLedgerFromReceipt,
  extractPromptFileSpans,
  extractToolReadSidecar,
  receiptSupportsRange,
  rehydrateAndVerifyCheckpointSpans,
  REVIEW_PROMPT_VERSION,
  validateCheckpointManifest,
  type CheckpointEvidenceManifest,
  type EvidenceReceipt,
  type ReviewScope,
} from "./evidence-receipts.ts";
import { MAX_EVIDENCE_LINE_CHARS } from "./tools/lines.ts";
import type { ToolOutcome } from "./tools/registry.ts";

const HEAD = "head-sha-1";

function makeScope(overrides: Partial<ReviewScope> = {}): ReviewScope {
  return {
    runId: "run-1",
    headSha: HEAD,
    bundleKey: "bundle-a",
    pass: 0,
    role: "review",
    attempt: 1,
    ...overrides,
  };
}

function makeReadOutcome(overrides: {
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
      path: overrides.path ?? "calendar.ts",
      ref: overrides.ref ?? "head",
      refSha: overrides.refSha ?? HEAD,
      snapshotId: `${overrides.ref ?? "head"}:${overrides.refSha ?? HEAD}`,
      totalLines: 100,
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

describe("evidence-receipts", () => {
  test("computeSpanContentId distinguishes identical text across paths and headShas", () => {
    const lines = [{ line: 10, text: "return true;" }];
    const idA = computeSpanContentId("src/a.ts", "h1", lines);
    const idB = computeSpanContentId("src/b.ts", "h1", lines);
    const idH2 = computeSpanContentId("src/a.ts", "h2", lines);
    const idNormalized = computeSpanContentId("./src/a.ts", "h1", lines);

    expect(idA).not.toBe(idB);
    expect(idA).not.toBe(idH2);
    expect(idA).toBe(idNormalized);
  });

  test("extractPromptFileSpans omits expanded spans when useExpanded is false and splits clamped lines", () => {
    const longLine = "x".repeat(MAX_EVIDENCE_LINE_CHARS + 10);
    const file: SnapshotFile = {
      path: "src/calendar.ts",
      patch: `@@ -10,3 +10,3 @@\n+line 10\n+${longLine}\n+line 12`,
      changedLines: [10, 11, 12],
      hunkRightLines: [10, 11, 12],
      expandedContext: [
        {
          hunkStartLine: 10,
          beforeLines: [{ line: 8, text: "before 8" }, { line: 9, text: "before 9" }],
          afterLines: [{ line: 13, text: "after 13" }],
        },
      ],
    };

    const compact = extractPromptFileSpans(file, HEAD, false);
    expect(compact.clampedLines).toEqual([11]);
    expect(compact.spans.every((s) => s.origin === "patch")).toBe(true);
    expect(compact.spans.map((s) => [s.start, s.end])).toEqual([
      [10, 10],
      [12, 12],
    ]);

    const expanded = extractPromptFileSpans(file, HEAD, true);
    expect(expanded.clampedLines).toEqual([11]);
    expect(expanded.spans.filter((s) => s.origin === "expanded").map((s) => [s.start, s.end])).toEqual([
      [8, 9],
      [13, 13],
    ]);
  });

  test("extractToolReadSidecar returns null for non-read tools, base reads, and failures", () => {
    expect(
      extractToolReadSidecar(makeReadOutcome({ ref: "base", rows: [{ line: 1, text: "a" }] })),
    ).toBeNull();
    expect(
      extractToolReadSidecar({
        ok: false,
        code: "not_found",
        message: "missing",
        retryable: false,
      }),
    ).toBeNull();
    expect(
      extractToolReadSidecar({
        ok: true,
        tool: "search_code",
        data: { kind: "search", query: "foo", matches: [] },
        completeness: { status: "complete" },
        repairedFields: [],
      }),
    ).toBeNull();

    const ok = extractToolReadSidecar(
      makeReadOutcome({
        rows: [
          { line: 40, text: "a" },
          { line: 41, text: "b" },
          { line: 42, text: "c" },
        ],
        clampedLines: [41],
      }),
    );
    expect(ok).not.toBeNull();
    expect(ok?.clampedLines).toEqual([{ path: "calendar.ts", lines: [41] }]);
    expect(ok?.spans.map((s) => [s.start, s.end])).toEqual([
      [40, 40],
      [42, 42],
    ]);
  });

  test("createLedgerFromReceipt enforces completed flag and preserves clamped_line reason", () => {
    const scope = makeScope();
    const receipt: EvidenceReceipt = {
      scope,
      callId: "call-1",
      turn: 0,
      spans: [
        {
          path: "calendar.ts",
          start: 40,
          end: 40,
          origin: "head-read",
          contentId: "cid-40",
        },
        {
          path: "calendar.ts",
          start: 42,
          end: 42,
          origin: "head-read",
          contentId: "cid-42",
        },
      ],
      clampedLines: [{ path: "calendar.ts", lines: [41] }],
      completed: true,
    };

    const ledger = createLedgerFromReceipt(receipt);
    expect(ledger.covers("calendar.ts", 40, 40)).toEqual({ ok: true });
    expect(ledger.covers("calendar.ts", 41, 41)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [41, 41],
    });
    expect(ledger.covers("calendar.ts", 40, 42)).toEqual({
      ok: false,
      reason: "clamped_line",
      missingRange: [41, 41],
    });

    const uncompleted = createLedgerFromReceipt({ ...receipt, completed: false });
    expect(uncompleted.covers("calendar.ts", 40, 40).ok).toBe(false);
  });

  test("matches an explicit Set<number> oracle across 10,000 seeded overlapping range cases", () => {
    const scopeA = makeScope({ bundleKey: "A", headSha: "h1" });
    const scopeB = makeScope({ bundleKey: "B", headSha: "h1" });
    const scopeH2 = makeScope({ bundleKey: "A", headSha: "h2" });

    // Hand-checked Plan 01 boundary invariants.
    const makeRow = (
      scope: ReviewScope,
      callId: string,
      lo: number,
      hi: number,
      completed: boolean,
    ): EvidenceReceipt => ({
      scope,
      callId,
      turn: 0,
      spans: [
        {
          path: "calendar.ts",
          start: lo,
          end: hi,
          origin: "head-read",
          contentId: `c-${lo}-${hi}`,
        },
      ],
      completed,
    });
    const base = [makeRow(scopeA, "3", 40, 40, true), makeRow(scopeA, "3", 42, 42, true)];
    expect(
      receiptSupportsRange([...base, makeRow(scopeB, "3", 41, 41, true)], {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 42,
      }),
    ).toBe(false);
    expect(
      receiptSupportsRange([...base, makeRow(scopeA, "2", 41, 41, true)], {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 42,
      }),
    ).toBe(false);
    expect(
      receiptSupportsRange([...base, makeRow(scopeH2, "3", 41, 41, true)], {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 42,
      }),
    ).toBe(false);
    expect(
      receiptSupportsRange([...base, makeRow(scopeA, "3", 41, 41, false)], {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 42,
      }),
    ).toBe(false);
    expect(
      receiptSupportsRange([...base, makeRow(scopeA, "3", 41, 41, true)], {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 42,
      }),
    ).toBe(true);
    expect(
      receiptSupportsRange(base, {
        scope: scopeA,
        callId: "3",
        path: "calendar.ts",
        start: 40,
        end: 39,
      }),
    ).toBe(false);

    // 10,000 seeded randomized cases including gaps, touching ranges, renames, clamped lines, and duplicates.
    let seed = 147;
    const draw = (n: number) =>
      ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;

    for (let i = 0; i < 10_000; i++) {
      const lo = 1 + draw(48);
      const hi = lo + draw(6);
      const targetPath = draw(2) === 0 ? "calendar.ts" : "renamed/calendar.ts";
      const count = 1 + draw(20);
      const receipts: EvidenceReceipt[] = [];
      const seen = new Set<number>();
      const clamped = new Set<number>();

      for (let j = 0; j < count; j++) {
        const a = 1 + draw(50);
        const b = a + draw(8);
        const inScopeA = draw(3) > 0;
        const rightCall = draw(4) > 0;
        const done = draw(4) > 0;
        const samePath = draw(5) > 0;
        const path = samePath ? (draw(2) === 0 ? targetPath : `./${targetPath}`) : "other.ts";
        const clampedLine = draw(8) === 0 ? a + draw(b - a + 1) : null;
        const r: EvidenceReceipt = {
          scope: inScopeA ? scopeA : scopeB,
          callId: rightCall ? "3" : "2",
          turn: 0,
          spans: [
            {
              path,
              start: a,
              end: b,
              origin: "head-read",
              contentId: `c-${a}-${b}`,
            },
          ],
          ...(clampedLine !== null ? { clampedLines: [{ path, lines: [clampedLine] }] } : {}),
          completed: done,
        };
        receipts.push(r);
        if (done && inScopeA && rightCall && samePath) {
          if (clampedLine !== null) clamped.add(clampedLine);
          for (let line = a; line <= b; line++) seen.add(line);
        }
      }

      let expected = true;
      for (let line = lo; line <= hi; line++) {
        expected = expected && seen.has(line) && !clamped.has(line);
      }

      const actual = receiptSupportsRange(receipts, {
        scope: scopeA,
        callId: "3",
        path: targetPath,
        start: lo,
        end: hi,
      });
      expect(actual).toBe(expected);
    }
  });

  test("validateCheckpointManifest and rehydrateAndVerifyCheckpointSpans enforce bindings, digests, and path ignores", async () => {
    const file: SnapshotFile = {
      path: "src/app.ts",
      patch: "@@ -1,2 +1,2 @@\n+const a = 1;\n+const b = 2;",
      changedLines: [1, 2],
      hunkRightLines: [1, 2],
    };
    const policy: RepoPolicy = {
      ignorePatterns: [],
      extraInstructions: "",
      maxFindings: 20,
      minSeverity: "low",
      verifyFindings: true,
      enableSuggestions: true,
    };
    const extracted = extractPromptFileSpans(file, HEAD, false);
    const snapshotContentId = computeSnapshotContentId(HEAD, [file]);
    const policyHash = computePolicyHash(policy);
    const expected = {
      headSha: HEAD,
      bundleKey: "bundle-a",
      planIdentity: "plan-1",
      policyHash,
      modelRoute: "openai/gpt-5",
      promptVersion: REVIEW_PROMPT_VERSION,
      snapshotContentId,
    };
    const manifest: CheckpointEvidenceManifest = {
      version: 1,
      scope: makeScope(),
      planIdentity: "plan-1",
      policyHash,
      modelRoute: "openai/gpt-5",
      promptVersion: REVIEW_PROMPT_VERSION,
      snapshotContentId,
      spans: extracted.spans,
      receipts: [{ callId: "c1", turn: 0, completed: true }],
      acceptedCandidateIds: [
        computeCandidateId({ path: "src/app.ts", line: 1, body: "bug" }),
      ],
    };

    expect(validateCheckpointManifest(manifest, expected)).toEqual(manifest);
    expect(validateCheckpointManifest({ ...manifest, version: 2 }, expected)).toBeNull();
    expect(validateCheckpointManifest({ ...manifest, modelRoute: "other" }, expected)).toBeNull();
    expect(validateCheckpointManifest({ ...manifest, policyHash: "bad" }, expected)).toBeNull();
    expect(
      validateCheckpointManifest({ ...manifest, snapshotContentId: "stale" }, expected),
    ).toBeNull();

    const snapshot: Snapshot = {
      headSha: HEAD,
      baseSha: "base",
      title: "t",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [file],
      partial: false,
      trustedInstructions: "",
    };

    const rehydrated = await rehydrateAndVerifyCheckpointSpans(manifest, snapshot, policy);
    expect(rehydrated.ok).toBe(true);
    if (rehydrated.ok) {
      expect(rehydrated.ledger.covers("src/app.ts", 1, 2)).toEqual({ ok: true });
    }

    const restricted = await rehydrateAndVerifyCheckpointSpans(manifest, snapshot, {
      ...policy,
      ignorePatterns: ["src/app.ts"],
    });
    expect(restricted).toEqual({ ok: false, reason: "path_restricted" });

    const tamperedFile: SnapshotFile = {
      ...file,
      patch: "@@ -1,2 +1,2 @@\n+const a = 999;\n+const b = 2;",
    };
    const tampered = await rehydrateAndVerifyCheckpointSpans(
      manifest,
      { ...snapshot, files: [tamperedFile] },
      policy,
    );
    expect(tampered).toEqual({ ok: false, reason: "digest_mismatch" });
  });
});
