import { expect, test } from "vitest";
import type { RepoToolGateway } from "../../execution/contracts.ts";
import {
  REPO_TOOL_DEFINITIONS,
  buildToolDeclarations,
  buildToolRegistry,
  getToolDefinition,
  resolveToolAllowlist,
} from "./registry.ts";

const ALL_NAMES = ["read_file", "search_code", "list_directory", "find_references"];

test("registry rejects duplicate tool names", () => {
  const first = REPO_TOOL_DEFINITIONS[0]!;
  expect(() => buildToolRegistry([first, { ...first }])).toThrow(/duplicate/);
});

test("every tool schema is a closed object", () => {
  for (const definition of REPO_TOOL_DEFINITIONS) {
    const schema = definition.parameters as {
      type?: string;
      additionalProperties?: unknown;
      properties?: Record<string, { type?: string }>;
    };
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties ?? {}).length).toBeGreaterThan(0);
  }
});

test("declarations come from the same definitions and respect the allowlist", () => {
  const all = buildToolDeclarations(resolveToolAllowlist({ phase: "investigation" }));
  expect(all.map((declaration) => declaration.name)).toEqual(ALL_NAMES);

  const narrowed = buildToolDeclarations(new Set(["search_code"]));
  expect(narrowed.map((declaration) => declaration.name)).toEqual(["search_code"]);
  expect(narrowed[0]!.parameters).toBe(getToolDefinition("search_code")!.parameters);

  expect(buildToolDeclarations(new Set())).toEqual([]);
});

test("name lookup cannot resolve prototype names", () => {
  expect(getToolDefinition("constructor")).toBeUndefined();
  expect(getToolDefinition("__proto__")).toBeUndefined();
  expect(getToolDefinition("toString")).toBeUndefined();
  expect(getToolDefinition("read_file")?.name).toBe("read_file");
});

test("declarations pin the exact closed schema handed to providers", () => {
  const declarations = buildToolDeclarations(new Set(ALL_NAMES));
  expect(declarations.map((declaration) => declaration.name)).toEqual(ALL_NAMES);
  expect(declarations[0]!.parameters).toMatchObject({
    type: "object",
    additionalProperties: false,
    required: ["path"],
    properties: {
      path: { type: "string", maxLength: 1_000 },
      ref: { anyOf: [{ const: "head" }, { const: "base" }] },
      startLine: { type: "integer", minimum: 1 },
      endLine: { type: "integer", minimum: 1 },
    },
  });
  expect(declarations[1]!.parameters).toMatchObject({
    type: "object",
    additionalProperties: false,
    required: ["query"],
    properties: { query: { type: "string", maxLength: 120 } },
  });
  expect(declarations[2]!.parameters).toMatchObject({
    type: "object",
    additionalProperties: false,
    required: ["path"],
  });
  expect(declarations[3]!.parameters).toMatchObject({
    type: "object",
    additionalProperties: false,
    required: ["symbol"],
    properties: {
      symbol: { type: "string", minLength: 1, maxLength: 80 },
      pathPrefix: { type: "string", maxLength: 1_000 },
      definedIn: { type: "string", maxLength: 1_000 },
      includeTests: { type: "boolean" },
    },
  });
});

test("a definition refuses mismatched arguments instead of aliasing another tool", async () => {
  const gateway: RepoToolGateway = {
    readFile: async () => ({
      ok: false,
      code: "not_found",
      message: "not used by this test",
      retryable: false,
    }),
    searchCode: async () => ({
      ok: true,
      items: [],
      completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
    }),
    listDirectory: async () => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
    }),
  };
  const read = getToolDefinition("read_file")!;
  const outcome = await read.execute(
    { ok: true, tool: "list_directory", path: "src", ref: "head" },
    { gateway, signal: AbortSignal.timeout(1_000) },
  );
  expect(outcome).toMatchObject({ ok: false, code: "internal" });
});

test("allowlist resolution defaults to all tools and only narrows", () => {
  expect([...resolveToolAllowlist({ phase: "investigation" })].sort()).toEqual(
    [...ALL_NAMES].sort(),
  );

  expect(
    resolveToolAllowlist({ phase: "investigation", repoPolicy: { allowedTools: [] } }).size,
  ).toBe(0);

  expect([
    ...resolveToolAllowlist({
      phase: "investigation",
      repoPolicy: { allowedTools: ["read_file"] },
    }),
  ]).toEqual(["read_file"]);

  // Unknown names are ignored; they can never widen the set.
  expect([
    ...resolveToolAllowlist({
      phase: "investigation",
      repoPolicy: { allowedTools: ["read_file", "shell"] },
    }),
  ]).toEqual(["read_file"]);

  // Operator allowlist is intersected with base policy.
  expect([
    ...resolveToolAllowlist({
      phase: "investigation",
      operatorAllowlist: ["read_file", "search_code"],
      repoPolicy: { allowedTools: ["search_code"] },
    }),
  ]).toEqual(["search_code"]);

  expect(resolveToolAllowlist({ phase: "verification", operatorAllowlist: [] }).size).toBe(0);
});

function makeGateway(options: {
  searchItems: Array<{ path: string; fragment: string }>;
  searchCompleteness?: { status: "complete" | "partial" | "unknown"; reason?: string };
  files: Record<string, string>;
  failingPaths?: Set<string>;
  truncatedPaths?: Set<string>;
}): RepoToolGateway {
  return {
    readFile: async (path, _ref, startLine = 1, endLine = 260) => {
      if (options.failingPaths?.has(path)) {
        return {
          ok: false,
          code: "rate_limited",
          message: "rate limited",
          retryable: true,
        };
      }
      const content = options.files[path];
      if (content === undefined) {
        return {
          ok: false,
          code: "not_found",
          message: "file not found",
          retryable: false,
        };
      }
      const allLines = content.split("\n");
      const actualEnd = Math.min(allLines.length, endLine);
      const rows = [];
      for (let line = startLine; line <= actualEnd; line++) {
        rows.push({ line, text: allLines[line - 1] ?? "" });
      }
      const truncated = options.truncatedPaths?.has(path) ? true : actualEnd < allLines.length;
      return {
        ok: true,
        path,
        ref: "head",
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: options.truncatedPaths?.has(path) ? 5_000 : allLines.length,
        startLine,
        endLine: actualEnd,
        rows,
        truncated,
      };
    },
    searchCode: async () => ({
      ok: true,
      items: options.searchItems,
      completeness: options.searchCompleteness ?? { status: "complete" },
    }),
    listDirectory: async () => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "complete" },
    }),
  };
}

test("find_references filters comments/strings and returns exact line, kind, callerSymbol, and snippet", async () => {
  const findRefs = getToolDefinition("find_references")!;
  const gateway = makeGateway({
    searchItems: [
      { path: "src/service.ts", fragment: "checkAuth" },
      { path: "src/comment-only.ts", fragment: "checkAuth" },
      { path: "src/auth.ts", fragment: "export function checkAuth" },
    ],
    files: {
      "src/service.ts": [
        'import { checkAuth } from "./auth.ts";',
        "",
        "export function handleRequest(req: Request) {",
        "  // checkAuth should run here",
        '  const note = "checkAuth";',
        "  return checkAuth(req);",
        "}",
      ].join("\n"),
      "src/comment-only.ts": [
        "// Mentions checkAuth in a comment",
        'export const LABEL = "call checkAuth later";',
      ].join("\n"),
      "src/auth.ts": ["export function checkAuth(req: Request) {", "  return Boolean(req);", "}"].join(
        "\n",
      ),
    },
  });

  const outcome = await findRefs.execute(
    {
      ok: true,
      tool: "find_references",
      symbol: "checkAuth",
      definedIn: "src/auth.ts",
      includeTests: true,
    },
    { gateway, signal: AbortSignal.timeout(1_000) },
  );

  expect(outcome).toEqual({
    ok: true,
    tool: "find_references",
    data: {
      kind: "references",
      symbol: "checkAuth",
      references: [
        {
          path: "src/service.ts",
          line: 1,
          kind: "import",
          snippet: 'import { checkAuth } from "./auth.ts";',
        },
        {
          path: "src/service.ts",
          line: 6,
          kind: "call",
          callerSymbol: "handleRequest",
          snippet: "return checkAuth(req);",
        },
      ],
    },
    completeness: { status: "complete" },
    repairedFields: [],
  });
});

test("find_references respects includeTests: false", async () => {
  const findRefs = getToolDefinition("find_references")!;
  const gateway = makeGateway({
    searchItems: [
      { path: "src/app.ts", fragment: "runTask" },
      { path: "src/app.test.ts", fragment: "runTask" },
      { path: "src/app.spec.tsx", fragment: "runTask" },
      { path: "pkg/task_test.go", fragment: "runTask" },
      { path: "src/__tests__/helper.ts", fragment: "runTask" },
      { path: "tests/integration.ts", fragment: "runTask" },
    ],
    files: {
      "src/app.ts": "export function main() { runTask(); }",
      "src/app.test.ts": "runTask();",
      "src/app.spec.tsx": "runTask();",
      "pkg/task_test.go": "func TestTask() { runTask() }",
      "src/__tests__/helper.ts": "runTask();",
      "tests/integration.ts": "runTask();",
    },
  });

  const outcome = await findRefs.execute(
    {
      ok: true,
      tool: "find_references",
      symbol: "runTask",
      includeTests: false,
    },
    { gateway, signal: AbortSignal.timeout(1_000) },
  );

  expect(outcome.ok).toBe(true);
  if (!outcome.ok || outcome.data.kind !== "references") {
    throw new Error("expected references outcome");
  }
  expect(outcome.data.references.map((ref) => ref.path)).toEqual(["src/app.ts"]);
  expect(outcome.completeness).toEqual({ status: "complete" });
});

test("find_references marks completeness partial on failed or truncated reads and caps", async () => {
  const findRefs = getToolDefinition("find_references")!;

  const failGateway = makeGateway({
    searchItems: [
      { path: "src/ok.ts", fragment: "doWork" },
      { path: "src/fail.ts", fragment: "doWork" },
    ],
    files: {
      "src/ok.ts": "export function caller() { doWork(); }",
    },
    failingPaths: new Set(["src/fail.ts"]),
  });
  const failOutcome = await findRefs.execute(
    { ok: true, tool: "find_references", symbol: "doWork", includeTests: true },
    { gateway: failGateway, signal: AbortSignal.timeout(1_000) },
  );
  expect(failOutcome.ok).toBe(true);
  if (!failOutcome.ok || failOutcome.data.kind !== "references") {
    throw new Error("expected references outcome");
  }
  expect(failOutcome.data.references).toHaveLength(1);
  expect(failOutcome.completeness).toEqual({ status: "partial", reason: "source_unavailable" });

  const truncatedGateway = makeGateway({
    searchItems: [{ path: "src/huge.ts", fragment: "doWork" }],
    files: {
      "src/huge.ts": Array.from({ length: 1_800 }, (_, idx) =>
        idx === 0 ? "doWork();" : `const v${idx} = ${idx};`,
      ).join("\n"),
    },
  });
  const truncatedOutcome = await findRefs.execute(
    { ok: true, tool: "find_references", symbol: "doWork", includeTests: true },
    { gateway: truncatedGateway, signal: AbortSignal.timeout(1_000) },
  );
  expect(truncatedOutcome.ok).toBe(true);
  if (!truncatedOutcome.ok) throw new Error("expected ok outcome");
  expect(truncatedOutcome.completeness).toEqual({ status: "partial", reason: "source_unavailable" });

  const cappedGateway = makeGateway({
    searchItems: Array.from({ length: 7 }, (_, idx) => ({
      path: `src/f${idx}.ts`,
      fragment: "doWork",
    })),
    files: Object.fromEntries(
      Array.from({ length: 7 }, (_, idx) => [`src/f${idx}.ts`, "doWork();"]),
    ),
  });
  const cappedOutcome = await findRefs.execute(
    { ok: true, tool: "find_references", symbol: "doWork", includeTests: true },
    { gateway: cappedGateway, signal: AbortSignal.timeout(1_000) },
  );
  expect(cappedOutcome.ok).toBe(true);
  if (!cappedOutcome.ok) throw new Error("expected ok outcome");
  expect(cappedOutcome.completeness).toEqual({ status: "partial", reason: "result_limit" });
});
