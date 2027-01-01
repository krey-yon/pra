import { expect, test } from "vitest";
import {
  extractCodeGraph,
  findSymbolReferencesInSource,
  tokenizeCode,
} from "./code-graph.ts";

test("tokenizeCode skips comments, strings, regexes, and tracks exact 1-based line and col", () => {
  const source = [
    "// skipComment()",
    "/* block",
    "   stillComment() */",
    "const re = /['\"`]/g;",
    'const s = "fakeCall()";',
    "const tpl = `hello ${realCall()} ignored() ${`nested ${innerCall()}`}`;",
    "const obj = this.#secret;",
    "alpha(beta);",
  ].join("\n");

  const tokens = tokenizeCode(source, "src/example.ts");
  const idents = tokens.filter((t) => t.kind === "ident").map((t) => t.value);

  expect(idents).toContain("realCall");
  expect(idents).toContain("innerCall");
  expect(idents).toContain("alpha");
  expect(idents).toContain("beta");
  expect(idents).toContain("secret");
  expect(idents).not.toContain("skipComment");
  expect(idents).not.toContain("block");
  expect(idents).not.toContain("stillComment");
  expect(idents).not.toContain("fakeCall");
  expect(idents).not.toContain("ignored");

  const alphaTok = tokens.find((t) => t.value === "alpha");
  expect(alphaTok).toEqual({ kind: "ident", value: "alpha", line: 8, col: 1 });
  const betaTok = tokens.find((t) => t.value === "beta");
  expect(betaTok).toEqual({ kind: "ident", value: "beta", line: 8, col: 7 });
});

test("tokenizeCode handles Python hash comments and triple-quoted strings without false positives", () => {
  const source = [
    "# fake_comment()",
    '"""',
    "docstring_call()",
    '"""',
    "'''",
    "single_triple_call()",
    "'''",
    "def run():",
    "    return real_call('ignored_str()')",
  ].join("\n");

  const tokens = tokenizeCode(source, "scripts/job.py");
  const idents = tokens.filter((t) => t.kind === "ident").map((t) => t.value);

  expect(idents).toEqual(["run", "real_call"]);
  expect(tokens.find((t) => t.value === "real_call")).toEqual({
    kind: "ident",
    value: "real_call",
    line: 9,
    col: 12,
  });
});

test("tokenizeCode preserves Rust attributes, lifetimes, and char literals", () => {
  const source = [
    "#[derive(Debug)]",
    "pub fn parse<'a>(input: &'a str) -> char {",
    "    let quote = '\\'';",
    "    helper(input)",
    "}",
  ].join("\n");

  const tokens = tokenizeCode(source, "src/lib.rs");
  const idents = tokens.filter((t) => t.kind === "ident").map((t) => t.value);

  expect(idents).toContain("derive");
  expect(idents).toContain("parse");
  expect(idents).toContain("helper");
  expect(idents).not.toContain("a");
});

test("tokenizeCode treats Go backtick strings as raw strings with no backslash escaping", () => {
  const source = [
    "package main",
    "func Run() {",
    "\ts := `fakeCall() \\`",
    "\trealCall(s)",
    "}",
  ].join("\n");

  const idents = tokenizeCode(source, "main.go")
    .filter((t) => t.kind === "ident")
    .map((t) => t.value);

  expect(idents).toContain("realCall");
  expect(idents).not.toContain("fakeCall");
});

test("extractCodeGraph extracts TS symbols, endLines, imports, and reference classifications", () => {
  const source = [
    'import { computeTax as calcTax, type TaxRate } from "./tax.ts";',
    'import defaultLogger from "./logger.ts";',
    "import {",
    "  formatMoney,",
    "} from './money.ts';",
    "",
    "export interface Invoice {",
    "  total: number;",
    "}",
    "",
    "export type Currency = 'USD' | 'EUR';",
    "",
    "export class BillingService {",
    "  private async chargeCustomer(amount: number, rate: TaxRate): Promise<Invoice> {",
    "    const tax = calcTax<TaxRate>(amount);",
    "    const err = new BillingError('bad');",
    "    defaultLogger(formatMoney(tax));",
    "    return { total: amount + tax } satisfies Invoice;",
    "  }",
    "}",
    "",
    "export const computeFee = ({ base }: { base: number }) => {",
    "  return calcTax(base);",
    "};",
    "",
    "export const MAX_RETRIES = 3;",
    "",
    "/* fake import inside comment",
    'import { ghost } from "./ghost.ts";',
    "*/",
  ].join("\n");

  const graph = extractCodeGraph("src/billing.ts", source);
  expect(graph.language).toBe("typescript");

  expect(graph.symbols).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: "Invoice",
        kind: "interface",
        startLine: 7,
        endLine: 9,
        exported: true,
      }),
      expect.objectContaining({
        name: "Currency",
        kind: "type",
        startLine: 11,
        endLine: 11,
        exported: true,
      }),
      expect.objectContaining({
        name: "BillingService",
        kind: "class",
        startLine: 13,
        endLine: 20,
        exported: true,
      }),
      expect.objectContaining({
        name: "chargeCustomer",
        kind: "method",
        startLine: 14,
        endLine: 19,
        exported: false,
      }),
      expect.objectContaining({
        name: "computeFee",
        kind: "function",
        startLine: 22,
        endLine: 24,
        exported: true,
      }),
      expect.objectContaining({
        name: "MAX_RETRIES",
        kind: "function",
        startLine: 26,
        endLine: 26,
        exported: true,
      }),
    ]),
  );

  expect(graph.imports).toEqual([
    { localName: "calcTax", importedName: "computeTax", source: "./tax.ts", line: 1 },
    { localName: "TaxRate", importedName: "TaxRate", source: "./tax.ts", line: 1 },
    { localName: "defaultLogger", importedName: "default", source: "./logger.ts", line: 2 },
    { localName: "formatMoney", importedName: "formatMoney", source: "./money.ts", line: 3 },
  ]);

  expect(graph.references.find((r) => r.symbol === "calcTax" && r.line === 1)).toMatchObject({
    kind: "import",
  });
  expect(graph.references.find((r) => r.symbol === "calcTax" && r.line === 15)).toMatchObject({
    kind: "call",
    callerSymbol: "chargeCustomer",
  });
  expect(graph.references.find((r) => r.symbol === "BillingError" && r.line === 16)).toMatchObject({
    kind: "new",
    callerSymbol: "chargeCustomer",
  });
  expect(graph.references.find((r) => r.symbol === "TaxRate" && r.line === 14)).toMatchObject({
    kind: "type_ref",
    callerSymbol: "chargeCustomer",
  });
  expect(graph.references.find((r) => r.symbol === "Invoice" && r.line === 18)).toMatchObject({
    kind: "type_ref",
    callerSymbol: "chargeCustomer",
  });
  expect(graph.references.find((r) => r.symbol === "calcTax" && r.line === 23)).toMatchObject({
    kind: "call",
    callerSymbol: "computeFee",
  });
});

test("extractCodeGraph tracks Python indentation scopes and imports", () => {
  const source = [
    "from pkg.tax import compute_tax as calc_tax",
    "import os",
    "",
    "def top_level(amount):",
    "    return calc_tax(amount)",
    "",
    "class Worker:",
    "    def _private(self):",
    "        return os.getcwd()",
    "",
    "    async def execute(self):",
    "        return top_level(10)",
    "",
    "def trailing():",
    "    return 1",
  ].join("\n");

  const graph = extractCodeGraph("src/worker.py", source);
  expect(graph.language).toBe("python");
  expect(graph.imports).toEqual([
    { localName: "calc_tax", importedName: "compute_tax", source: "pkg.tax", line: 1 },
    { localName: "os", importedName: "os", source: "os", line: 2 },
  ]);
  expect(graph.symbols).toEqual([
    expect.objectContaining({
      name: "top_level",
      kind: "function",
      startLine: 4,
      endLine: 5,
      exported: true,
    }),
    expect.objectContaining({
      name: "Worker",
      kind: "class",
      startLine: 7,
      endLine: 12,
      exported: true,
    }),
    expect.objectContaining({
      name: "_private",
      kind: "method",
      startLine: 8,
      endLine: 9,
      exported: false,
    }),
    expect.objectContaining({
      name: "execute",
      kind: "method",
      startLine: 11,
      endLine: 12,
      exported: true,
    }),
    expect.objectContaining({
      name: "trailing",
      kind: "function",
      startLine: 14,
      endLine: 15,
      exported: true,
    }),
  ]);
  expect(graph.references.find((r) => r.symbol === "top_level" && r.line === 12)).toMatchObject({
    kind: "call",
    callerSymbol: "execute",
  });
});

test("extractCodeGraph supports Go and Rust declarations and Rust use bindings", () => {
  const goSrc = [
    "package billing",
    "type Service struct {",
    "    rate int",
    "}",
    "type Runner interface {",
    "    Run() error",
    "}",
    "func (s *Service) Charge(amount int) int {",
    "    return helper(amount)",
    "}",
    "func helper(n int) int {",
    "    return n * 2",
    "}",
  ].join("\n");
  const goGraph = extractCodeGraph("billing.go", goSrc);
  expect(goGraph.language).toBe("go");
  expect(goGraph.symbols).toEqual([
    expect.objectContaining({ name: "Service", kind: "class", exported: true, startLine: 2, endLine: 4 }),
    expect.objectContaining({ name: "Runner", kind: "interface", exported: true, startLine: 5, endLine: 7 }),
    expect.objectContaining({ name: "Charge", kind: "method", exported: true, startLine: 8, endLine: 10 }),
    expect.objectContaining({ name: "helper", kind: "function", exported: false, startLine: 11, endLine: 13 }),
  ]);
  expect(goGraph.references.find((r) => r.symbol === "helper" && r.line === 9)).toMatchObject({
    kind: "call",
    callerSymbol: "Charge",
  });

  const rsSrc = [
    "use crate::foo::bar;",
    "use crate::baz::{alpha, beta as b};",
    "pub struct Engine;",
    "impl Engine {",
    "    pub fn run(&self) {",
    "        bar();",
    "    }",
    "}",
    "fn local_helper() {}",
  ].join("\n");
  const rsGraph = extractCodeGraph("src/engine.rs", rsSrc);
  expect(rsGraph.language).toBe("rust");
  expect(rsGraph.imports).toEqual([
    { localName: "bar", importedName: "bar", source: "crate::foo", line: 1 },
    { localName: "alpha", importedName: "alpha", source: "crate::baz", line: 2 },
    { localName: "b", importedName: "beta", source: "crate::baz", line: 2 },
  ]);
  expect(rsGraph.symbols).toEqual([
    expect.objectContaining({ name: "Engine", kind: "class", exported: true }),
    expect.objectContaining({ name: "run", kind: "method", exported: true, startLine: 5, endLine: 7 }),
    expect.objectContaining({ name: "local_helper", kind: "function", exported: false }),
  ]);
  expect(rsGraph.references.find((r) => r.symbol === "bar" && r.line === 6)).toMatchObject({
    kind: "call",
    callerSymbol: "run",
  });
});

test("findSymbolReferencesInSource skips declaration tokens, comments, strings, substrings, and respects maxReferences", () => {
  const source = [
    "export function charge(x: number) { return charge(x - 1); }",
    "// charge(1)",
    'const msg = "charge(2)";',
    "const chargeExtra = 1;",
    "export function run() {",
    "  charge(1);",
    "  charge(2);",
    "  charge(3);",
    "}",
  ].join("\n");

  expect(findSymbolReferencesInSource("src/a.ts", source, "invalid-name")).toEqual([]);

  const allRefs = findSymbolReferencesInSource("src/a.ts", source, "charge");
  expect(allRefs.map((r) => r.line)).toEqual([1, 6, 7, 8]);
  expect(allRefs[0]).toMatchObject({ kind: "call", callerSymbol: "charge" });
  expect(allRefs[1]).toMatchObject({ kind: "call", callerSymbol: "run" });

  const excludingDefLine = findSymbolReferencesInSource("src/a.ts", source, "charge", {
    excludeDefinitionLine: 1,
  });
  expect(excludingDefLine.map((r) => r.line)).toEqual([6, 7, 8]);

  const capped = findSymbolReferencesInSource("src/a.ts", source, "charge", {
    maxReferences: 2,
  });
  expect(capped).toHaveLength(2);
});
