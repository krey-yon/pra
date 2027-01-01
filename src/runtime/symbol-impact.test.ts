import { expect, test, vi } from "vitest";
import { buildSymbolImpactSummary, verifySymbolReferenceInCode } from "./symbol-impact.ts";

function makeReadResponse(path: string, content: string) {
  const rows = content.split("\n").map((text, index) => ({ line: index + 1, text }));
  return {
    ok: true as const,
    path,
    ref: "head" as const,
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines: rows.length,
    startLine: 1,
    endLine: rows.length,
    rows,
    truncated: false,
  };
}

test("verifySymbolReferenceInCode rejects comments, strings, template literals, and substrings", () => {
  expect(verifySymbolReferenceInCode("// chargeFee(1)", "chargeFee", "src/a.ts")).toBe(false);
  expect(verifySymbolReferenceInCode("/* chargeFee(1) */", "chargeFee", "src/a.ts")).toBe(false);
  expect(verifySymbolReferenceInCode('const x = "chargeFee(1)";', "chargeFee", "src/a.ts")).toBe(
    false,
  );
  expect(verifySymbolReferenceInCode("const x = `chargeFee(1)`;", "chargeFee", "src/a.ts")).toBe(
    false,
  );
  expect(verifySymbolReferenceInCode("chargeFeeTotal();", "chargeFee", "src/a.ts")).toBe(false);
  expect(verifySymbolReferenceInCode("const x = `${chargeFee()}`;", "chargeFee", "src/a.ts")).toBe(
    true,
  );
});

test("buildSymbolImpactSummary formats line and enclosing callerSymbol citations and rejects comment-only matches", async () => {
  const filesByPath: Record<string, string> = {
    "src/billing.ts": [
      'import { chargeFee } from "./fees.ts";',
      "",
      "export function chargeCustomer(amount: number) {",
      "  return chargeFee(amount);",
      "}",
    ].join("\n"),
    "src/top-level.ts": [
      "const result = chargeFee(10);",
      "export { result };",
    ].join("\n"),
    "src/comment-only.ts": [
      "// chargeFee(1) is mentioned only in a comment",
      'const label = "chargeFee";',
    ].join("\n"),
    "src/billing.test.ts": [
      'import { chargeFee } from "./fees.ts";',
      "export function testCharge() {",
      "  return chargeFee(5);",
      "}",
    ].join("\n"),
  };

  const summary = await buildSymbolImpactSummary({
    files: [
      {
        path: "src/fees.ts",
        patch: "@@ -1 +1 @@\n+export function chargeFee(amount: number) { return amount; }",
        changedLines: [1],
      },
    ],
    repoTools: {
      readFile: vi.fn(async (path: string) => {
        const content = filesByPath[path];
        if (content === undefined) {
          return { ok: false as const, code: "not_found" as const, message: "missing", retryable: false };
        }
        return makeReadResponse(path, content);
      }),
      searchCode: vi.fn(async () => ({
        ok: true as const,
        items: [
          { path: "src/billing.ts", fragment: "matched repository index" },
          { path: "src/top-level.ts", fragment: "const result = chargeFee(10);" },
          { path: "src/comment-only.ts", fragment: "chargeFee" },
          { path: "src/unavailable.ts", fragment: "const x = chargeFee(1);" },
          { path: "src/billing.test.ts", fragment: "matched repository index" },
        ],
        completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
      })),
      listDirectory: vi.fn(async () => ({
        ok: true as const,
        path: "",
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        entries: [],
        completeness: { status: "complete" as const },
      })),
    },
    signal: AbortSignal.timeout(2_000),
  });

  expect(summary).toContain("`chargeFee` (src/fees.ts)");
  expect(summary).toContain("src/billing.ts:4 (chargeCustomer)");
  expect(summary).toContain("src/top-level.ts:1");
  expect(summary).toContain("src/unavailable.ts");
  expect(summary).toContain("tests: src/billing.test.ts:3 (testCharge)");
  expect(summary).not.toContain("src/comment-only.ts");
});
