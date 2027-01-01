import { expect, test } from "vitest";
import { getToolDefinition } from "./registry.ts";
import { normalizeToolArguments, validateRepoPath, validateToolArguments } from "./validate.ts";

const readSchema = getToolDefinition("read_file")!.parameters;
const searchSchema = getToolDefinition("search_code")!.parameters;
const listSchema = getToolDefinition("list_directory")!.parameters;
const findReferencesSchema = getToolDefinition("find_references")!.parameters;

function raw(json: string): Record<string, unknown> {
  return JSON.parse(json) as Record<string, unknown>;
}

test("non-object arguments are rejected", () => {
  for (const value of [null, "src/a.ts", 42, ["src/a.ts"], true]) {
    expect(validateToolArguments(readSchema, value)).toMatchObject({ ok: false });
  }
});

test("unknown, required-null, coercible and malformed values are rejected without repair", () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["unknown property", { path: "src/a.ts", extra: 1 }, "extra"],
    ["unknown property null", { path: "src/a.ts", extra: null }, "extra"],
    ["required null", { path: null }, "path"],
    ["numeric string", { path: "src/a.ts", startLine: "5" }, "startLine"],
    ["array for scalar", { path: ["src/a.ts"] }, "path"],
    ["invalid ref", { path: "src/a.ts", ref: "HEAD" }, "ref"],
    ["negative line", { path: "src/a.ts", startLine: -1 }, "startLine"],
    ["fractional line", { path: "src/a.ts", endLine: 1.5 }, "endLine"],
  ];
  for (const [label, value, field] of cases) {
    const result = validateToolArguments(readSchema, value);
    expect(result, label).toMatchObject({ ok: false, field });
    if (!result.ok && typeof value[field] === "string") {
      expect(result.message).not.toContain(value[field]);
    }
  }
});

test("reserved prototype keys are rejected at any nesting level", () => {
  expect(validateToolArguments(readSchema, '{"path":"src/a.ts"}')).toMatchObject({
    ok: false,
    message: "arguments must be an object",
  });
  for (const key of ["__proto__", "prototype", "constructor"]) {
    const value = raw(`{"path":"src/a.ts","${key}":{"nested":{"__proto__":{"polluted":true}}}}`);
    expect(validateToolArguments(readSchema, value), key).toMatchObject({
      ok: false,
      field: key,
    });
  }
});

test("oversized argument payloads are rejected before validation", () => {
  const value = { path: "a".repeat(9_000) };
  expect(validateToolArguments(readSchema, value)).toMatchObject({ ok: false });
});

test("one null-optional repair retry is allowed and counted by field name", () => {
  const result = validateToolArguments(readSchema, {
    path: "src/a.ts",
    ref: null,
    startLine: null,
  });
  expect(result).toMatchObject({
    ok: true,
    repairedFields: ["ref", "startLine"],
  });
  if (result.ok) {
    expect(result.value).toEqual({ path: "src/a.ts" });
  }
  expect(validateToolArguments(searchSchema, { query: "x", pathPrefix: null })).toMatchObject({
    ok: true,
    repairedFields: ["pathPrefix"],
  });
});

test("path validation rejects unsafe forms before normalization", () => {
  const rejected = [
    "/etc/passwd",
    "C:/Windows/system.ini",
    "src\\auth.ts",
    "../secret.ts",
    "src/../secret.ts",
    "src/./auth.ts",
    "src//auth.ts",
    "src/\u0000auth.ts",
    `src/${"a".repeat(1_100)}.ts`,
  ];
  for (const value of rejected) {
    expect(validateRepoPath(value), value).toMatchObject({ ok: false });
  }
  expect(validateRepoPath("src/auth.ts")).toEqual({ ok: true, path: "src/auth.ts" });
  expect(validateRepoPath(".github/workflows/ci.yml")).toEqual({
    ok: true,
    path: ".github/workflows/ci.yml",
  });
  expect(validateRepoPath("src/")).toEqual({ ok: true, path: "src" });
  expect(validateRepoPath("", { allowEmpty: true })).toEqual({ ok: true, path: "" });
  expect(validateRepoPath("")).toMatchObject({ ok: false });
});

test("read arguments reject unsafe integers and apply defaults", () => {
  expect(normalizeToolArguments("read_file", { path: "src/a.ts" })).toEqual({
    ok: true,
    tool: "read_file",
    path: "src/a.ts",
    ref: "head",
    startLine: 1,
    endLine: 260,
  });
  expect(normalizeToolArguments("read_file", { path: "src/a.ts", ref: "base" })).toMatchObject({
    ref: "base",
  });
  expect(
    normalizeToolArguments("read_file", { path: "src/a.ts", startLine: 10, endLine: 1_000 }),
  ).toEqual({
    ok: true,
    tool: "read_file",
    path: "src/a.ts",
    ref: "head",
    startLine: 10,
    endLine: 269,
  });
  expect(
    normalizeToolArguments("read_file", { path: "src/a.ts", startLine: 10, endLine: 5 }),
  ).toMatchObject({ ok: false, field: "endLine" });
  expect(normalizeToolArguments("read_file", { path: "../secret" })).toMatchObject({
    ok: false,
    field: "path",
  });
  expect(normalizeToolArguments("read_file", { path: "src/a.ts", startLine: 2 ** 53 })).toMatchObject(
    { ok: false, field: "startLine" },
  );
  expect(normalizeToolArguments("read_file", { path: "src/a.ts", endLine: 1e300 })).toMatchObject({
    ok: false,
    field: "endLine",
  });
});

test("search and list arguments are trimmed and validated", () => {
  expect(normalizeToolArguments("search_code", { query: "  checkTenant  " })).toEqual({
    ok: true,
    tool: "search_code",
    query: "checkTenant",
  });
  expect(normalizeToolArguments("search_code", { query: "   " })).toMatchObject({
    ok: false,
    field: "query",
  });
  expect(
    normalizeToolArguments("search_code", { query: "x", pathPrefix: "../outside" }),
  ).toMatchObject({ ok: false, field: "pathPrefix" });

  expect(normalizeToolArguments("list_directory", { path: "" })).toEqual({
    ok: true,
    tool: "list_directory",
    path: "",
    ref: "head",
  });
  expect(normalizeToolArguments("list_directory", { path: "src", ref: "base" })).toEqual({
    ok: true,
    tool: "list_directory",
    path: "src",
    ref: "base",
  });
  expect(normalizeToolArguments("list_directory", { path: "/etc" })).toMatchObject({
    ok: false,
    field: "path",
  });
});

test("schemas reject a null required field for every tool", () => {
  expect(validateToolArguments(searchSchema, { query: null })).toMatchObject({ ok: false });
  expect(validateToolArguments(listSchema, { path: null })).toMatchObject({ ok: false });
  expect(validateToolArguments(findReferencesSchema, { symbol: null })).toMatchObject({
    ok: false,
  });
});

test("find_references arguments validate symbol, paths, and includeTests defaults", () => {
  expect(normalizeToolArguments("find_references", { symbol: "  checkAuth  " })).toEqual({
    ok: true,
    tool: "find_references",
    symbol: "checkAuth",
    includeTests: true,
  });
  expect(
    normalizeToolArguments("find_references", {
      symbol: "checkAuth",
      pathPrefix: "src/",
      definedIn: "src/auth.ts",
      includeTests: false,
    }),
  ).toEqual({
    ok: true,
    tool: "find_references",
    symbol: "checkAuth",
    pathPrefix: "src",
    definedIn: "src/auth.ts",
    includeTests: false,
  });
  expect(
    normalizeToolArguments("find_references", { symbol: "checkAuth", pathPrefix: "" }),
  ).toEqual({
    ok: true,
    tool: "find_references",
    symbol: "checkAuth",
    includeTests: true,
  });

  for (const invalidSymbol of ["x", "", "   ", "1abc", "foo bar", "a".repeat(81)]) {
    expect(
      normalizeToolArguments("find_references", { symbol: invalidSymbol }),
      invalidSymbol,
    ).toMatchObject({ ok: false, field: "symbol" });
  }
  expect(
    normalizeToolArguments("find_references", { symbol: "checkAuth", pathPrefix: "../outside" }),
  ).toMatchObject({ ok: false, field: "pathPrefix" });
  expect(
    normalizeToolArguments("find_references", { symbol: "checkAuth", definedIn: "" }),
  ).toMatchObject({ ok: false, field: "definedIn" });
  expect(
    normalizeToolArguments("find_references", { symbol: "checkAuth", definedIn: "/etc/passwd" }),
  ).toMatchObject({ ok: false, field: "definedIn" });
  expect(
    validateToolArguments(findReferencesSchema, {
      symbol: "checkAuth",
      pathPrefix: null,
      definedIn: null,
      includeTests: null,
    }),
  ).toMatchObject({
    ok: true,
    repairedFields: ["pathPrefix", "definedIn", "includeTests"],
  });
});
