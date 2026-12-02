import type { Snapshot, SnapshotFile } from "../../execution/contracts.ts";
import { extractImportedModules } from "../risk-profile.ts";
import { extractChangedSymbols } from "../symbol-impact.ts";

export type SourceIndexEntry = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  imports: string[];
  symbols: string[];
};

export type PrSourceIndex = {
  entries: SourceIndexEntry[];
  extraKnownPaths: string[];
  formattedBlock: string;
};

/**
 * Builds a deterministic GitDiagram-style SOURCE INDEX summarizing changed files,
 * imports, declared/modified symbols, and cross-file callers for architecture mapping.
 */
export function buildPrSourceIndex(snapshot: Snapshot): PrSourceIndex {
  const allSymbols = extractChangedSymbols(snapshot.files);
  const symbolsByFile = new Map<string, string[]>();
  for (const sym of allSymbols) {
    const list = symbolsByFile.get(sym.filePath) ?? [];
    if (!list.includes(sym.name)) list.push(sym.name);
    symbolsByFile.set(sym.filePath, list);
  }

  const entries: SourceIndexEntry[] = snapshot.files.slice(0, 35).map((file: SnapshotFile) => {
    const imports = [...new Set(extractImportedModules(file.patch))].slice(0, 8);
    const symbols = (symbolsByFile.get(file.path) ?? []).slice(0, 8);
    return {
      path: file.path,
      status: file.status ?? "modified",
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
      imports,
      symbols,
    };
  });

  const extraKnownPaths: string[] = [];
  if (snapshot.impactSummary) {
    const matches = snapshot.impactSummary.match(/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+/g) ?? [];
    for (const p of matches) {
      if (!extraKnownPaths.includes(p)) extraKnownPaths.push(p);
    }
  }

  const lines: string[] = [
    `CHANGED FILES (${snapshot.files.length} total):`,
    ...entries.map((e) => {
      const parts = [`- ${e.path} (${e.status}, +${e.additions}/-${e.deletions})`];
      if (e.symbols.length > 0) parts.push(`symbols: ${e.symbols.join(", ")}`);
      if (e.imports.length > 0) parts.push(`imports: ${e.imports.join(", ")}`);
      return parts.join(" | ");
    }),
  ];

  if (snapshot.impactSummary?.trim()) {
    lines.push("", "CROSS-FILE CALLERS & TESTS:", snapshot.impactSummary.trim().slice(0, 2_000));
  }

  if (snapshot.skippedFiles?.length) {
    lines.push(
      "",
      `SKIPPED FILES (${snapshot.skippedFiles.length}): ${snapshot.skippedFiles
        .slice(0, 15)
        .map((s) => s.path)
        .join(", ")}`,
    );
  }

  return {
    entries,
    extraKnownPaths,
    formattedBlock: lines.join("\n").slice(0, 8_000),
  };
}
