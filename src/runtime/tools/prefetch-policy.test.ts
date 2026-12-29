import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoToolGateway,
  RepoReadResult,
  RepoSearchResult,
} from "../../execution/contracts.ts";
import { buildTestContextSummary } from "../diff-context.ts";
import { buildSymbolImpactSummary } from "../symbol-impact.ts";

function makeGateway(): RepoToolGateway {
  return {
    readFile: vi.fn(async (path): Promise<RepoReadResult> => ({
      ok: true,
      path,
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 5,
      startLine: 1,
      endLine: 5,
      rows: [{ line: 1, text: "export function chargeCustomer(id: string) {" }],
      truncated: false,
    })),
    searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
      ok: true,
      items: [{ path: "src/api/checkout.ts", fragment: "await chargeCustomer(id)" }],
      completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
    })),
    listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
    })),
  };
}

const files = [
  {
    path: "src/billing/charge.ts",
    patch:
      "@@ -1,2 +1,3 @@\n+export async function chargeCustomer(id: string) {\n+  return id;\n+}",
    changedLines: [1, 2, 3],
  },
];

test("prefetch callers honour an empty allowlist without touching the gateway", async () => {
  const gateway = makeGateway();
  const none = new Set<string>();

  expect(
    await buildTestContextSummary({
      files,
      repoTools: gateway,
      allowedTools: none,
      signal: AbortSignal.timeout(1_000),
    }),
  ).toBe("");
  expect(
    await buildSymbolImpactSummary({
      files,
      repoTools: gateway,
      allowedTools: none,
      signal: AbortSignal.timeout(1_000),
    }),
  ).toBe("");
  expect(gateway.readFile).not.toHaveBeenCalled();
  expect(gateway.searchCode).not.toHaveBeenCalled();
});

test("symbol impact prefetch never searches when search_code is denied", async () => {
  const gateway = makeGateway();
  await buildSymbolImpactSummary({
    files,
    repoTools: gateway,
    allowedTools: new Set(["read_file"]),
    signal: AbortSignal.timeout(1_000),
  });
  expect(gateway.searchCode).not.toHaveBeenCalled();

  const allowed = makeGateway();
  await buildSymbolImpactSummary({
    files,
    repoTools: allowed,
    allowedTools: new Set(["read_file", "search_code"]),
    signal: AbortSignal.timeout(1_000),
  });
  expect(allowed.searchCode).toHaveBeenCalled();
});
