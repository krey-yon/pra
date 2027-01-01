import type { RepoToolGateway, SnapshotFile } from "../execution/contracts.ts";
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

function usesHashComments(filePath?: string): boolean {
  if (!filePath) return false;
  const lower = filePath.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return true;
  return /\.(?:py|rb|sh|bash|yml|yaml|toml|dockerfile|pl|r)$/.test(base);
}

/** Strips single-line/block comments and quoted strings so call-site verification avoids false matches. */
function stripCommentsAndStrings(source: string, filePath?: string): string {
  let stripped = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  if (usesHashComments(filePath)) {
    stripped = stripped.replace(/#[^\n]*/g, " ");
  }
  return stripped.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, " ");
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
  const code = stripCommentsAndStrings(source, filePath);
  return new RegExp(`\\b${symbol}\\b`).test(code);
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

  const fileTextCache = new Map<string, string | null>();
  async function readCandidate(path: string): Promise<string | null> {
    if (!canRead) return null;
    if (fileTextCache.has(path)) return fileTextCache.get(path) ?? null;
    try {
      const parts: string[] = [];
      let startLine = 1;
      let totalLines = Number.POSITIVE_INFINITY;
      for (let page = 0; page < 16 && startLine <= totalLines; page++) {
        const res = await repoTools!.readFile(path, "head", startLine, startLine + 259, signal);
        if (!res.ok) break;
        totalLines = res.totalLines;
        const raw = res.rows.map((row) => row.text).join("\n");
        if (raw) parts.push(raw);
        if (startLine + 259 > totalLines) break;
        startLine += 260;
      }
      const joined = parts.length > 0 ? parts.join("\n") : null;
      fileTextCache.set(path, joined);
      return joined;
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
        for (const m of matches.slice(0, 10)) {
          if (m.path === sym.filePath) continue;
          // If snippet clearly shows call/import OR file content verifies token usage, accept it.
          let verified = verifySymbolReferenceInCode(m.fragment, sym.name, m.path);
          if (!verified) {
            const fullHead = await readCandidate(m.path);
            if (fullHead !== null) {
              verified = verifySymbolReferenceInCode(fullHead, sym.name, m.path);
            } else if (m.fragment.includes("matched repository index")) {
              // GitHub search index match when contents unavailable: retain bounded candidate.
              verified = true;
            }
          }
          if (!verified) continue;

          if (isTestPath(m.path)) {
            if (!tests.includes(m.path)) tests.push(m.path);
          } else {
            if (!callers.includes(m.path)) callers.push(m.path);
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
