import { expect, test } from "vitest";
import type { SnapshotFile } from "../../execution/contracts.ts";
import { EvidenceLedger } from "../evidence-ledger.ts";
import {
  createSubmitReviewTerminalTool,
  SUBMIT_REVIEW_TOOL,
  SUBMIT_REVIEW_TOOL_NAME,
} from "./submit-review.ts";

const anchorFiles: SnapshotFile[] = [
  {
    path: "src/auth.ts",
    status: "modified",
    patch: "@@ -10,3 +10,4 @@\n const a = 1;\n+checkTenant();\n+const b = 2;\n return true;",
    changedLines: [11, 12],
    hunkRightLines: [10, 11, 12, 13],
  },
];

test("exposes submit_review tool schema with strict additionalProperties", () => {
  expect(SUBMIT_REVIEW_TOOL_NAME).toBe("submit_review");
  expect(SUBMIT_REVIEW_TOOL.name).toBe("submit_review");
  const params = SUBMIT_REVIEW_TOOL.parameters as {
    additionalProperties?: unknown;
    properties?: {
      findings?: {
        items?: {
          additionalProperties?: unknown;
        };
      };
    };
  };
  expect(params.additionalProperties).toBe(false);
  expect(params.properties?.findings?.items?.additionalProperties).toBe(false);
});

test("accepts valid submission with exact in-diff anchor", () => {
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");

  const terminal = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: false,
    evidenceLedger: ledger,
  });

  const accepted = terminal.accept({
    summary: "Tenant guard added in src/auth.ts.",
    findings: [
      {
        path: "src/auth.ts",
        line: 11,
        title: "Missing org id check",
        category: "security",
        body: "checkTenant() runs without verifying orgId on the request.",
        severity: "high",
      },
    ],
  });

  expect(accepted.ok).toBe(true);
  if (!accepted.ok) return;
  const parsed = JSON.parse(accepted.text) as {
    summary: string;
    findings: Array<{ path: string; line: number; severity: string; title?: string; category?: string }>;
  };
  expect(parsed.summary).toBe("Tenant guard added in src/auth.ts.");
  expect(parsed.findings).toEqual([
    {
      path: "src/auth.ts",
      line: 11,
      body: "checkTenant() runs without verifying orgId on the request.",
      severity: "high",
      title: "Missing org id check",
      category: "security",
    },
  ]);
});

test("rejects off-by-1 and off-by-2 anchors with commentable range hints", () => {
  const terminal = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: false,
  });

  for (const badLine of [9, 14, 15]) {
    const res = terminal.accept({
      summary: "Review summary.",
      findings: [
        {
          path: "src/auth.ts",
          line: badLine,
          body: "Anchored outside the diff hunk.",
          severity: "medium",
        },
      ],
    });
    expect(res.ok).toBe(false);
    if (res.ok) continue;
    expect(res.message).toContain(`src/auth.ts:${badLine}`);
    expect(res.message).toContain("Commentable RIGHT-side diff ranges:");
    expect(res.message).toContain("- src/auth.ts: [10-13]");
  }
});

test("rejects non-object or malformed args with range hints and delivered summary", () => {
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");
  const terminal = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: false,
    evidenceLedger: ledger,
  });

  const res = terminal.accept({ summary: 123, findings: "nope" });
  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.message).toContain("Invalid submit_review arguments");
  expect(res.message).toContain("- src/auth.ts: [10-13]");
  expect(res.message).toContain("Delivered head-ref evidence ranges:");
});

test("rejects uncovered evidence with rejection reason and delivered summary", () => {
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");

  const terminal = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: true,
    evidenceLedger: ledger,
  });

  const res = terminal.accept({
    summary: "Found issue in helper.",
    findings: [
      {
        path: "src/helper.ts",
        line: 25,
        body: "Unhandled null return crashes caller.",
        severity: "high",
      },
    ],
  });

  expect(res.ok).toBe(false);
  if (res.ok) return;
  expect(res.message).toContain("- src/helper.ts:25 (no_evidence):");
  expect(res.message).toContain("Commentable RIGHT-side diff ranges:");
  expect(res.message).toContain("- src/auth.ts: [10-13]");
  expect(res.message).toContain("Delivered head-ref evidence ranges:");
  expect(res.message).toContain("- src/auth.ts: [10-13]");
});

test("accepts out-of-diff finding when allowOutOfDiff is true and evidenceLedger covers read head lines", () => {
  const ledger = new EvidenceLedger("head-sha");
  ledger.recordDiffFiles(anchorFiles, "head-sha");
  ledger.recordReadOutcome({
    ok: true,
    tool: "read_file",
    data: {
      kind: "read",
      path: "src/helper.ts",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 40,
      startLine: 20,
      endLine: 30,
      rows: Array.from({ length: 11 }, (_, idx) => ({
        line: 20 + idx,
        text: `const line${20 + idx} = true;`,
      })),
      truncated: false,
    },
    completeness: { status: "complete" },
    repairedFields: [],
  });

  const terminal = createSubmitReviewTerminalTool({
    anchorFiles,
    maxFindings: 10,
    allowOutOfDiff: true,
    evidenceLedger: ledger,
  });

  const accepted = terminal.accept({
    summary: "Found caller bug in read file.",
    findings: [
      {
        path: "src/helper.ts",
        line: 25,
        body: "Caller skips checking null returned from auth helper.",
        severity: "medium",
      },
    ],
  });

  expect(accepted.ok).toBe(true);
  if (!accepted.ok) return;
  const parsed = JSON.parse(accepted.text) as {
    summary: string;
    findings: Array<{ path: string; line: number; anchorScope?: string }>;
  };
  expect(parsed.findings).toHaveLength(1);
  expect(parsed.findings[0]).toMatchObject({
    path: "src/helper.ts",
    line: 25,
    anchorScope: "file",
  });
});
