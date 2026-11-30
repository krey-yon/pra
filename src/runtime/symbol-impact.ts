import type { RepoToolGateway, SnapshotFile } from "../execution/contracts.ts";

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
 * Extracts added or modified declaration symbols from diff hunks without spawning
 * external parsers or regex backtracking hazards.
 */
export function extractChangedSymbols(files: readonly SnapshotFile[]): ChangedSymbol[] {
  const out: ChangedSymbol[] = [];
  const seen = new Set<string>();

  const patterns: { re: RegExp; kind: ChangedSymbol["kind"] }[] = [
    { re: /^[+-]\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/, kind: "function" },
    { re: /^[+-]\s*(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/, kind: "class" },
    { re: /^[+-]\s*(?:export\s+)?(?:type|interface)\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\b/, kind: "type" },
    { re: /^[+-]\s*export\s+(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*=/, kind: "function" },
    { re: /^[+-]\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{2,60})\b/, kind: "function" },
    { re: /^[+-]\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]{2,60})\b/, kind: "function" },
    { re: /^[+-]\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]{2,60})\b/, kind: "function" },
    { re: /^@@[^@]*@@\s*(?:async\s+)?(?:function|def|fn|func|class)?\s*([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*[({]/, kind: "function" },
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
      if (out.length >= 16) return out;
    }
  }
  return out;
}

/**
 * Proactive context builder: resolves callers and matching test files for top modified
 * symbols before ReAct Turn 1 so cross-file breaks aren't missed.
 */
export async function buildSymbolImpactSummary(options: {
  files: readonly SnapshotFile[];
  repoTools?: RepoToolGateway;
  signal: AbortSignal;
}): Promise<string> {
  const { files, repoTools, signal } = options;
  if (!repoTools || signal.aborted) return "";

  const symbols = extractChangedSymbols(files).slice(0, 5);
  if (symbols.length === 0) return "";

  const entries: SymbolImpactEntry[] = [];

  await Promise.all(
    symbols.map(async (sym) => {
      try {
        const matches = await repoTools.searchCode(sym.name, undefined, signal);
        const callers: string[] = [];
        const tests: string[] = [];
        for (const m of matches) {
          if (m.path === sym.filePath) continue;
          if (isTestPath(m.path)) {
            if (!tests.includes(m.path)) tests.push(m.path);
          } else {
            if (!callers.includes(m.path)) callers.push(m.path);
          }
        }
        if (callers.length > 0 || tests.length > 0) {
          entries.push({
            symbol: sym.name,
            definedIn: sym.filePath,
            callers: callers.slice(0, 4),
            tests: tests.slice(0, 3),
          });
        }
      } catch {
        // Optional pre-pass: degrade silently without blocking the review run.
      }
    }),
  );

  if (entries.length === 0) return "";

  return entries
    .map((e) => {
      const parts = [`- \`${e.symbol}\` (${e.definedIn})`];
      if (e.callers.length > 0) parts.push(`callers: ${e.callers.join(", ")}`);
      if (e.tests.length > 0) parts.push(`tests: ${e.tests.join(", ")}`);
      return parts.join(" | ");
    })
    .join("\n");
}
