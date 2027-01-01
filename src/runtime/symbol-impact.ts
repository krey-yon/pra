import type { RepoToolGateway, SnapshotFile } from "../execution/contracts.ts";
import { findSymbolReferencesInSource, tokenizeCode } from "./code-graph.ts";
import { runWithConcurrency } from "./tools/budget.ts";
import { resolveToolAllowlist } from "./tools/registry.ts";

export type ChangedSymbol = {
  name: string;
  filePath: string;
  kind: "function" | "class" | "type" | "route";
};

export type SymbolImpactEntry = {
  symbol: string;
  definedIn: string;
  callers: string[];
  tests: string[];
};

const commonSkipNames = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "async",
  "await",
  "export",
  "default",
  "const",
  "let",
  "var",
  "function",
  "class",
  "interface",
  "type",
  "test",
  "describe",
  "expect",
  "it",
  "main",
]);

function isTestPath(path: string): boolean {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /_test\.(go|py|rs)$/i.test(path) ||
    path.includes("/__tests__/") ||
    path.startsWith("tests/")
  );
}

/**
 * Verifies whether a candidate file genuinely imports, calls, instantiates, or references
 * `symbol` as a code token rather than appearing only in comments or string literals.
 */
export function verifySymbolReferenceInCode(
  source: string,
  symbol: string,
  filePath?: string,
): boolean {
  if (!symbol || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(symbol)) return false;
  return tokenizeCode(source, filePath).some(
    (token) => token.kind === "ident" && token.value === symbol,
  );
}

/**
 * Extracts changed declarations (functions, classes, types, interfaces, methods) across
 * modified files without external native dependencies.
 */
export function extractChangedSymbols(files: readonly SnapshotFile[]): ChangedSymbol[] {
  const out: ChangedSymbol[] = [];
  const seen = new Set<string>();

  const patterns: { re: RegExp; kind: ChangedSymbol["kind"] }[] = [
    {
      re: /^[+-]\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/,
      kind: "function",
    },
    { re: /^[+-]\s*(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/, kind: "class" },
    {
      re: /^[+-]\s*(?:export\s+)?(?:type|interface)\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/,
      kind: "type",
    },
    {
      re: /^[+-]\s*export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/,
      kind: "function",
    },
    {
      re: /^[+-]\s*export\s+(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*=/,
      kind: "function",
    },
    {
      re: /^[+-]\s*(?:(?:private|protected|public)\s+)?(?:readonly\s+)?(?:static\s+)?(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/,
      kind: "function",
    },
    {
      re: /^[+-]\s*(?:pub(?:\s*\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{2,60})\b/,
      kind: "function",
    },
    { re: /^[+-]\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]{2,60})\b/, kind: "function" },
    { re: /^[+-]\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]{2,60})\b/, kind: "function" },
    {
      re: /^@@[^@]*@@\s*(?:export\s+)?(?:async\s+)?(?:function|def|fn|func|class)?\s*([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*[({]/,
      kind: "function",
    },
  ];

  for (const file of files) {
    if (isTestPath(file.path)) continue;
    for (const rawLine of file.patch.split("\n")) {
      for (const { re, kind } of patterns) {
        const match = re.exec(rawLine);
        const name = match?.[1];
        if (!name || commonSkipNames.has(name)) continue;
        const key = `${file.path}::${name}`;
        if (seen.has(key)) break;
        seen.add(key);
        out.push({ name, filePath: file.path, kind });
        break;
      }
      if (out.length >= 24) return out;
    }
  }
  return out;
}

/**
 * Proactive context builder: resolves verified callers and matching test files for up to
 * 12 modified symbols before ReAct Turn 1 using read-only search + head-file AST verification.
 */
export async function buildSymbolImpactSummary(options: {
  files: readonly SnapshotFile[];
  repoTools?: RepoToolGateway;
  allowedTools?: ReadonlySet<string>;
  signal: AbortSignal;
}): Promise<string> {
  const { files, repoTools, signal } = options;
  const allowlist = options.allowedTools ?? resolveToolAllowlist({ phase: "prefetch" });
  const canRead = allowlist.has("read_file");
  const canSearch = allowlist.has("search_code");
  if (!repoTools || signal.aborted || (!canRead && !canSearch)) return "";

  const symbols = extractChangedSymbols(files).slice(0, 12);
  if (symbols.length === 0) return "";

  const fileTextCache = new Map<string, { text: string; truncated: boolean } | null>();
  async function readCandidate(path: string): Promise<{ text: string; truncated: boolean } | null> {
    if (!canRead) return null;
    if (fileTextCache.has(path)) return fileTextCache.get(path) ?? null;
    try {
      const parts: string[] = [];
      let startLine = 1;
      let totalLines = Number.POSITIVE_INFINITY;
      let readFailed = false;
      for (let page = 0; page < 16 && startLine <= totalLines; page++) {
        const res = await repoTools!.readFile(path, "head", startLine, startLine + 259, signal);
        if (!res.ok) {
          readFailed = true;
          break;
        }
        totalLines = res.totalLines;
        const raw = res.rows.map((row) => row.text).join("\n");
        if (raw) parts.push(raw);
        startLine += 260;
        if (startLine > totalLines) break;
      }
      const entry =
        parts.length > 0
          ? { text: parts.join("\n"), truncated: readFailed || startLine <= totalLines }
          : null;
      fileTextCache.set(path, entry);
      return entry;
    } catch {
      fileTextCache.set(path, null);
      return null;
    }
  }

  const rawEntries = await runWithConcurrency(
    symbols,
    3,
    async (sym): Promise<SymbolImpactEntry | null> => {
      try {
        const searchResult = canSearch
          ? await repoTools.searchCode(sym.name, undefined, signal)
          : null;
        const matches = searchResult?.ok ? searchResult.items : [];
        const callers: string[] = [];
        const tests: string[] = [];
        const seenCallerPaths = new Set<string>();
        const seenTestPaths = new Set<string>();
        for (const m of matches.slice(0, 10)) {
          if (m.path === sym.filePath) continue;
          const isIndexStub = m.fragment.includes("matched repository index");
          let verified = false;
          let citation = m.path;
          const fullHead = await readCandidate(m.path);
          if (fullHead !== null) {
            const refs = findSymbolReferencesInSource(m.path, fullHead.text, sym.name, {
              maxReferences: 2,
            });
            if (refs.length > 0) {
              verified = true;
              const best = refs.find((r) => r.kind !== "import") ?? refs[0]!;
              citation = best.callerSymbol
                ? `${m.path}:${best.line} (${best.callerSymbol})`
                : `${m.path}:${best.line}`;
            } else if (
              fullHead.truncated &&
              verifySymbolReferenceInCode(m.fragment, sym.name, m.path)
            ) {
              verified = true;
            }
          } else if (verifySymbolReferenceInCode(m.fragment, sym.name, m.path) || isIndexStub) {
            verified = true;
          }
          if (!verified) continue;

          if (isTestPath(m.path)) {
            if (!seenTestPaths.has(m.path)) {
              seenTestPaths.add(m.path);
              tests.push(citation);
            }
          } else {
            if (!seenCallerPaths.has(m.path)) {
              seenCallerPaths.add(m.path);
              callers.push(citation);
            }
          }
        }
        if (callers.length > 0 || tests.length > 0) {
          return {
            symbol: sym.name,
            definedIn: sym.filePath,
            callers: callers.slice(0, 6),
            tests: tests.slice(0, 4),
          };
        }
        return null;
      } catch {
        // Optional pre-pass: degrade cleanly without blocking the review run.
        return null;
      }
    },
    () => signal.aborted,
  );
  const entries = rawEntries.filter((e): e is SymbolImpactEntry => e !== null && e !== undefined);

  if (entries.length === 0) return "";

  return entries
    .map((e) => {
      const parts = [`- \`${e.symbol}\` (${e.definedIn})`];
      if (e.callers.length > 0) parts.push(`callers: ${e.callers.join(", ")}`);
      if (e.tests.length > 0) parts.push(`tests: ${e.tests.join(", ")}`);
      return parts.join(" | ");
    })
    .join("\n")
    .slice(0, 3_000);
}
