import { expect, test } from "vitest";
import {
  DEFAULT_MAX_HUNK_AFTER,
  DEFAULT_MAX_HUNK_BEFORE,
  expandPatchHunks,
  hasExpandableHunk,
  isExpandableCodeFile,
} from "./hunk-expansion.ts";

test("isExpandableCodeFile accepts common source code extensions and rejects docs/configs/lockfiles", () => {
  const codeFiles = [
    "src/app.ts",
    "src/Button.tsx",
    "lib/index.js",
    "lib/view.jsx",
    "scripts/run.mjs",
    "scripts/legacy.cjs",
    "worker/main.py",
    "cmd/server.go",
    "src/lib.rs",
    "src/Main.java",
    "src/App.kt",
    "app/models/user.rb",
    "public/index.php",
    "native/core.c",
    "native/core.cpp",
    "native/core.h",
    "native/core.hpp",
    "src/Program.cs",
    "Sources/App.swift",
    "src/Main.scala",
    "migrations/001.sql",
    "scripts/deploy.sh",
  ];
  for (const path of codeFiles) {
    expect(isExpandableCodeFile(path), `expected ${path} to be expandable`).toBe(true);
  }

  const nonCodeFiles = [
    "README.md",
    "docs/guide.mdx",
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "Cargo.lock",
    ".strivon.yml",
    "tsconfig.json",
    "styles.css",
    "index.html",
    ".env",
    "Dockerfile",
    "Makefile",
  ];
  for (const path of nonCodeFiles) {
    expect(isExpandableCodeFile(path), `expected ${path} not to be expandable`).toBe(false);
  }
});

test("hasExpandableHunk excludes empty patches and single-hunk file creation from line 1", () => {
  expect(hasExpandableHunk("")).toBe(false);
  expect(hasExpandableHunk("not a unified diff")).toBe(false);
  expect(hasExpandableHunk("@@ -0,0 +1,4 @@\n+const a = 1;\n+const b = 2;\n+const c = 3;\n+const d = 4;")).toBe(
    false,
  );
  expect(hasExpandableHunk("@@ -1,0 +1,2 @@\n+line 1\n+line 2")).toBe(false);

  // Modified file at line 1 still has context/old lines and can expand afterLines
  expect(hasExpandableHunk("@@ -1,3 +1,4 @@\n+import { x } from './x';\n const a = 1;\n const b = 2;\n const c = 3;")).toBe(
    true,
  );
  // Single hunk starting below line 1 is expandable
  expect(hasExpandableHunk("@@ -15,3 +15,4 @@\n const a = 1;\n+const b = 2;\n return a;")).toBe(
    true,
  );
});

test("expandPatchHunks captures enclosing function and auth guard without crossing into preceding function", () => {
  const headLines = [
    "export function unrelatedHelper(x: number) {", // 1
    "  const secret = x * 2;", // 2
    "  return secret;", // 3
    "}", // 4
    "", // 5
    "export async function deleteProject(user: User, projectId: string) {", // 6
    "  if (!user.isAdmin) {", // 7
    '    throw new Error("Forbidden");', // 8
    "  }", // 9
    "", // 10
    "  const audit = createAudit(user.id);", // 11
    "  await db.deleteProject(projectId);", // 12
    "  await audit.commit();", // 13
    "  return { ok: true };", // 14
    "}", // 15
    "", // 16
    "export function trailingUnrelated() {", // 17
    "  return 42;", // 18
    "}", // 19
  ];
  const headContent = headLines.join("\n");
  const patch = [
    "@@ -11,3 +11,3 @@",
    "   const audit = createAudit(user.id);",
    "-  await db.softDelete(projectId);",
    "+  await db.deleteProject(projectId);",
    "   await audit.commit();",
  ].join("\n");

  const result = expandPatchHunks(patch, headContent);
  expect(result).toHaveLength(1);
  const hunk = result[0]!;
  expect(hunk.hunkStartLine).toBe(11);
  expect(hunk.beforeLines.map((l) => l.line)).toEqual([6, 7, 8, 9, 10]);
  expect(hunk.beforeLines[0]?.text).toContain("export async function deleteProject");
  expect(hunk.beforeLines[1]?.text).toContain("if (!user.isAdmin)");
  // Stops at closing brace of deleteProject (line 15) and does not leak trailingUnrelated
  expect(hunk.afterLines?.map((l) => l.line)).toEqual([14, 15]);
});

test("expandPatchHunks captures full multi-line function and arrow signatures without cutting mid-signature", () => {
  const headLines = [
    "function ignoredPrior() {", // 1
    "  return 0;", // 2
    "}", // 3
    "", // 4
    "export const createInvoice = async (", // 5
    "  tenantId: string,", // 6
    "  amountCents: number,", // 7
    "  options: { currency: string; idempotencyKey: string },", // 8
    "): Promise<Invoice> => {", // 9
    "  assertPositive(amountCents);", // 10
    "  const fee = calcFee(amountCents);", // 11
    "  return insertInvoice(tenantId, amountCents + fee, options);", // 12
    "};", // 13
  ];
  const patch = [
    "@@ -11,2 +11,2 @@",
    "   const fee = calcFee(amountCents);",
    "-  return insertInvoice(tenantId, amountCents, options);",
    "+  return insertInvoice(tenantId, amountCents + fee, options);",
  ].join("\n");

  const result = expandPatchHunks(patch, headLines.join("\n"));
  expect(result).toHaveLength(1);
  expect(result[0]!.beforeLines.map((l) => l.line)).toEqual([5, 6, 7, 8, 9, 10]);
  expect(result[0]!.beforeLines[0]?.text).toBe("export const createInvoice = async (");
  expect(result[0]!.afterLines?.map((l) => l.line)).toEqual([13]);
});

test("expandPatchHunks enforces +25 before / +8 after asymmetric bounds", () => {
  expect(DEFAULT_MAX_HUNK_BEFORE).toBe(25);
  expect(DEFAULT_MAX_HUNK_AFTER).toBe(8);

  const lines: string[] = [];
  for (let i = 1; i <= 60; i++) {
    lines.push(`  const v${i} = ${i};`);
  }
  const patch = [
    "@@ -40,3 +40,3 @@",
    "   const v40 = 40;",
    "-  const v41 = 410;",
    "+  const v41 = 41;",
    "   const v42 = 42;",
  ].join("\n");

  const result = expandPatchHunks(patch, lines.join("\n"));
  expect(result).toHaveLength(1);
  const hunk = result[0]!;
  expect(hunk.beforeLines).toHaveLength(25);
  expect(hunk.beforeLines[0]?.line).toBe(15);
  expect(hunk.beforeLines[24]?.line).toBe(39);
  expect(hunk.afterLines).toHaveLength(8);
  expect(hunk.afterLines?.[0]?.line).toBe(43);
  expect(hunk.afterLines?.[7]?.line).toBe(50);
});

test("expandPatchHunks isolates sibling class methods and Python defs from preceding closed functions", () => {
  const tsClass = [
    "class TokenService {", // 1
    "  private revokeAll(", // 2
    "    userId: string,", // 3
    "  ): void {", // 4
    "    this.store.clear(userId);", // 5
    "  }", // 6
    "", // 7
    "  public verify(token: string): boolean {", // 8
    "    return token.length > 0;", // 9
    "  }", // 10
    "}", // 11
  ].join("\n");

  const tsPatch = [
    "@@ -8,3 +8,3 @@",
    "   public verify(token: string): boolean {",
    "-    return token.length > 5;",
    "+    return token.length > 0;",
    "   }",
  ].join("\n");

  const tsRes = expandPatchHunks(tsPatch, tsClass);
  // Blank line above public verify() and closed revokeAll() should not leak into beforeLines
  expect(tsRes[0]?.beforeLines ?? []).toEqual([]);
  expect(tsRes[0]?.afterLines?.map((l) => l.line)).toEqual([11]);

  const pyFile = [
    "def unrelated_prev():", // 1
    "    return 1", // 2
    "", // 3
    "def compute_total(", // 4
    "    items,", // 5
    "    tax_rate,", // 6
    "):", // 7
    "    subtotal = sum(items)", // 8
    "    return subtotal * (1 + tax_rate)", // 9
  ].join("\n");

  const pyPatch = [
    "@@ -8,2 +8,2 @@",
    "     subtotal = sum(items)",
    "-    return subtotal",
    "+    return subtotal * (1 + tax_rate)",
  ].join("\n");

  const pyRes = expandPatchHunks(pyPatch, pyFile);
  expect(pyRes).toHaveLength(1);
  expect(pyRes[0]!.beforeLines.map((l) => l.line)).toEqual([4, 5, 6, 7]);
  expect(pyRes[0]!.beforeLines[0]?.text).toBe("def compute_total(");
});

test("expandPatchHunks prevents overlap across adjacent and separate hunks", () => {
  const lines = [
    "export function alpha(a: number) {", // 1
    "  const x = a + 1;", // 2
    "  const y = x + 2;", // 3
    "  return y;", // 4
    "}", // 5
    "", // 6
    "export function beta(b: number) {", // 7
    "  if (b <= 0) throw new Error('bad');", // 8
    "  const p = b * 2;", // 9
    "  const q = p + 1;", // 10
    "  const r = q + 2;", // 11
    "  const s = r + 3;", // 12
    "  return s;", // 13
    "}", // 14
  ];
  const patch = [
    "@@ -2,2 +2,2 @@",
    "-  const x = a;",
    "+  const x = a + 1;",
    "   const y = x + 2;",
    "@@ -10,2 +10,2 @@",
    "   const q = p + 1;",
    "-  const r = q;",
    "+  const r = q + 2;",
  ].join("\n");

  const res = expandPatchHunks(patch, lines.join("\n"));
  expect(res).toHaveLength(2);
  const [h1, h2] = res;
  expect(h1!.hunkStartLine).toBe(2);
  expect(h1!.beforeLines.map((l) => l.line)).toEqual([1]);
  expect(h1!.afterLines?.map((l) => l.line)).toEqual([4, 5]);

  expect(h2!.hunkStartLine).toBe(10);
  expect(h2!.beforeLines.map((l) => l.line)).toEqual([7, 8, 9]);
  expect(h2!.afterLines?.map((l) => l.line)).toEqual([12, 13, 14]);

  // Verify strictly disjoint line numbers between h1.afterLines and h2.beforeLines
  const h1Lines = new Set([
    ...h1!.beforeLines.map((l) => l.line),
    ...(h1!.afterLines ?? []).map((l) => l.line),
  ]);
  for (const entry of h2!.beforeLines) {
    expect(h1Lines.has(entry.line)).toBe(false);
  }
});

test("expandPatchHunks handles tight multi-hunk gap inside one function without line duplication", () => {
  const lines = Array.from({ length: 16 }, (_, i) => `  const line${i + 1} = ${i + 1};`);
  lines[0] = "function big() {";
  lines[15] = "}";
  const patch = [
    "@@ -3,2 +3,2 @@",
    "   const line3 = 3;",
    "-  const line4 = 0;",
    "+  const line4 = 4;",
    "@@ -9,2 +9,2 @@",
    "   const line9 = 9;",
    "-  const line10 = 0;",
    "+  const line10 = 10;",
  ].join("\n");

  const res = expandPatchHunks(patch, lines.join("\n"));
  const emitted = new Set<number>();
  for (const h of res) {
    for (const l of [...h.beforeLines, ...(h.afterLines ?? [])]) {
      expect(emitted.has(l.line), `line ${l.line} duplicated across hunks`).toBe(false);
      emitted.add(l.line);
    }
  }
  // Gap lines 5, 6, 7, 8 must appear at most once and never overlap hunk lines [3,4] or [9,10]
  expect(emitted.has(3)).toBe(false);
  expect(emitted.has(4)).toBe(false);
  expect(emitted.has(9)).toBe(false);
  expect(emitted.has(10)).toBe(false);
  for (const gap of [5, 6, 7, 8]) {
    expect(emitted.has(gap)).toBe(true);
  }
});

test("expandPatchHunks captures Rust pub fn, Go func, and top-level guard blocks", () => {
  const rustFile = [
    "fn helper() -> bool { true }", // 1
    "", // 2
    "pub async fn validate_session(", // 3
    "    store: &SessionStore,", // 4
    "    token: &str,", // 5
    ") -> Result<Session, AuthError> {", // 6
    "    let session = store.load(token).await?;", // 7
    "    Ok(session)", // 8
    "}", // 9
  ].join("\n");
  const rustPatch = [
    "@@ -7,2 +7,2 @@",
    "     let session = store.load(token).await?;",
    "-    Ok(session)",
    "+    ensure_active(&session)?;",
  ].join("\n");
  const rustRes = expandPatchHunks(rustPatch, rustFile);
  expect(rustRes[0]!.beforeLines.map((l) => l.line)).toEqual([3, 4, 5, 6]);
  expect(rustRes[0]!.afterLines?.map((l) => l.line)).toEqual([9]);

  const guardScript = [
    "const boot = initEnv();", // 1
    "", // 2
    "if (req.headers.authorization) {", // 3
    "  const token = parseBearer(req);", // 4
    "  verifyJwt(token);", // 5
    "}", // 6
  ].join("\n");
  const guardPatch = [
    "@@ -4,2 +4,2 @@",
    "   const token = parseBearer(req);",
    "-  verifyJwt(token);",
    "+  verifyJwtStrict(token);",
  ].join("\n");
  const guardRes = expandPatchHunks(guardPatch, guardScript);
  expect(guardRes[0]!.beforeLines.map((l) => l.line)).toEqual([3]);
  expect(guardRes[0]!.afterLines?.map((l) => l.line)).toEqual([6]);
});

