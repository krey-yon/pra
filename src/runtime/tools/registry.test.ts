import { expect, test } from "vitest";
import type { RepoToolGateway } from "../../execution/contracts.ts";
import {
  REPO_TOOL_DEFINITIONS,
  buildToolDeclarations,
  buildToolRegistry,
  getToolDefinition,
  resolveToolAllowlist,
} from "./registry.ts";

const ALL_NAMES = ["read_file", "search_code", "list_directory"];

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
