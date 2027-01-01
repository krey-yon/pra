import path from "node:path";
import type { RepoToolGateway, SnapshotFile } from "../execution/contracts.ts";
import { extractCodeGraph, findSymbolReferencesInSource, type FileCodeGraph } from "./code-graph.ts";
import { normalizeEvidencePath } from "./evidence-ledger.ts";
import { extractChangedSymbols } from "./symbol-impact.ts";

export type Relation = "caller" | "reexport" | "schema-consumer" | "test-contract";
export type LinkAmbiguity =
  | "resolved"
  | "ambiguous_alias"
  | "dynamic_dispatch"
  | "missing_intermediate";

export type ReviewLink = Readonly<{
  key: string;
  headSha: string;
  producer: string;
  consumer: string;
  producerPath: string;
  producerLine: number;
  consumerPath: string;
  consumerLine: number;
  symbol: string;
  relation: Relation;
  anchorId: string;
  anchorPath: string;
  anchorLine: number;
  producerBundleKey: string;
  consumerBundleKey: string;
  sourceIds: readonly string[];
  adapterPaths: readonly string[];
  counterexampleIds: readonly string[];
  testPaths: readonly string[];
  score: number;
  ambiguity: LinkAmbiguity;
  required: boolean;
  reason: string;
}>;

export type ReviewLinkIndex = Readonly<{
  headSha: string;
  links: readonly ReviewLink[];
  eligibleLinks: readonly ReviewLink[];
  producersScanned: number;
  truncated: boolean;
  skippedSameBundle: number;
  rejectedNameOnly: number;
}>;

export const DEFAULT_JOINT_SCORE_THRESHOLD = 7;
export const MAX_LINKS_PER_PRODUCER = 12;
export const MAX_CANDIDATE_LINKS_PER_RUN = 64;
export const MAX_INTERMEDIATE_HOPS = 1;

const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const CONTRACT_CHANGE_RE =
  /\breturn\b|<=|>=|===|!==|[<>]|\b(?:ms|millis|milliseconds|sec|secs|seconds|sort|order|status|default|retry|continue|continuation|cursor|first|last|end|start|exclusive|inclusive|length|count|total)\b|export\s+(?:type|interface|function|class|const)\b|\w+\s*:/i;
const REEXPORT_NAMED_RE =
  /^\s*export\s+(?:type\s+)?\{\s*([^}]+)\s*\}\s*from\s*["']([^"']+)["']/gm;
const REEXPORT_STAR_RE =
  /^\s*export\s+\*\s+(?:as\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+)?from\s*["']([^"']+)["']/gm;
const DYNAMIC_DISPATCH_RE =
  /\bReflect\.apply\b|\b[A-Za-z_$][A-Za-z0-9_$]*\s*\[[^\]]*[A-Za-z_$][A-Za-z0-9_$]*[^\]]*\]\s*\(/;

type ParsedSource = {
  path: string;
  source: string;
  graph: FileCodeGraph;
  lines: string[];
};

type ReexportEdge = {
  exportedName: string;
  sourceName: string;
  targetSpecifier: string;
  isStar: boolean;
  line: number;
};

/** Stable identifier for a changed declaration or reference location. */
export function buildDeclarationId(
  headSha: string,
  filePath: string,
  symbol: string,
  startLine: number,
  endLine = startLine,
): string {
  const norm = normalizeEvidencePath(filePath);
  return `${headSha}:${norm}:${symbol}:${startLine}-${endLine}`;
}

function isTestFilePath(filePath: string): boolean {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(filePath) ||
    /_test\.(go|py|rs)$/i.test(filePath) ||
    filePath.includes("/__tests__/") ||
    filePath.startsWith("tests/")
  );
}

function reconstructRightSideFromPatch(patch: string): string {
  const byLine = new Map<number, string>();
  let maxLine = 0;
  let newLine: number | undefined;
  for (const raw of patch.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (newLine === undefined || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      byLine.set(newLine, raw.slice(1));
      if (newLine > maxLine) maxLine = newLine;
      newLine++;
    } else if (raw.startsWith("-")) {
      continue;
    } else {
      byLine.set(newLine, raw.startsWith(" ") ? raw.slice(1) : raw);
      if (newLine > maxLine) maxLine = newLine;
      newLine++;
    }
  }
  if (maxLine === 0) return "";
  const cappedMax = Math.min(maxLine, 2_000);
  const rows: string[] = [];
  for (let line = 1; line <= cappedMax; line++) {
    rows.push(byLine.get(line) ?? "");
  }
  return rows.join("\n");
}

function parseReexports(source: string): ReexportEdge[] {
  const edges: ReexportEdge[] = [];
  const lineOf = (idx: number) => source.slice(0, idx).split("\n").length;

  REEXPORT_NAMED_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = REEXPORT_NAMED_RE.exec(source)) !== null) {
    const specList = match[1] ?? "";
    const targetSpecifier = match[2] ?? "";
    const line = lineOf(match.index);
    for (const part of specList.split(",")) {
      const trimmed = part.trim().replace(/^type\s+/, "");
      if (!trimmed) continue;
      const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(trimmed);
      if (asMatch) {
        edges.push({
          sourceName: asMatch[1]!,
          exportedName: asMatch[2]!,
          targetSpecifier,
          isStar: false,
          line,
        });
      } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(trimmed)) {
        edges.push({
          sourceName: trimmed,
          exportedName: trimmed,
          targetSpecifier,
          isStar: false,
          line,
        });
      }
    }
  }

  REEXPORT_STAR_RE.lastIndex = 0;
  while ((match = REEXPORT_STAR_RE.exec(source)) !== null) {
    edges.push({
      sourceName: "*",
      exportedName: match[1] ?? "*",
      targetSpecifier: match[2] ?? "",
      isStar: true,
      line: lineOf(match.index),
    });
  }
  return edges;
}

function stripExtension(filePath: string): string {
  for (const ext of RESOLVE_EXTENSIONS) {
    if (filePath.endsWith(ext)) return filePath.slice(0, -ext.length);
  }
  return filePath;
}

function buildRelativeCandidates(fromFile: string, specifier: string): string[] {
  const dir = path.posix.dirname(normalizeEvidencePath(fromFile));
  const raw = path.posix.normalize(path.posix.join(dir, specifier));
  const base = stripExtension(raw);
  const candidates = [raw, base];
  for (const ext of RESOLVE_EXTENSIONS) {
    candidates.push(`${base}${ext}`);
    candidates.push(`${raw}/index${ext}`);
    candidates.push(`${base}/index${ext}`);
  }
  return [...new Set(candidates.map(normalizeEvidencePath))];
}

function resolveImportTarget(
  fromFile: string,
  specifier: string,
  knownPaths: ReadonlySet<string>,
): { resolved: string | null; ambiguous: boolean; rawRelativeGuess: string | null } {
  const spec = specifier.trim();
  if (!spec) return { resolved: null, ambiguous: false, rawRelativeGuess: null };

  if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) {
    const candidates = buildRelativeCandidates(fromFile, spec);
    const hits = candidates.filter((c) => knownPaths.has(c));
    if (hits.length === 1) return { resolved: hits[0]!, ambiguous: false, rawRelativeGuess: null };
    if (hits.length > 1) return { resolved: null, ambiguous: true, rawRelativeGuess: null };
    const defaultGuess = normalizeEvidencePath(
      path.posix.join(
        path.posix.dirname(normalizeEvidencePath(fromFile)),
        spec.endsWith(".ts") || spec.endsWith(".js") ? spec : `${stripExtension(spec)}.ts`,
      ),
    );
    return { resolved: null, ambiguous: false, rawRelativeGuess: defaultGuess };
  }

  // Workspace/package specifier: match strictly ONLY when a single known repo path ends with it.
  const withoutScope = spec.replace(/^@[^/]+\//, "");
  const cleanSpec = stripExtension(normalizeEvidencePath(withoutScope));
  if (!cleanSpec || !cleanSpec.includes("/")) {
    return { resolved: null, ambiguous: false, rawRelativeGuess: null };
  }
  const suffixHits: string[] = [];
  for (const candidate of knownPaths) {
    const cleanCandidate = stripExtension(candidate);
    if (
      cleanCandidate === cleanSpec ||
      cleanCandidate.endsWith(`/${cleanSpec}`) ||
      cleanCandidate.endsWith(`/${cleanSpec}/index`)
    ) {
      suffixHits.push(candidate);
    }
  }
  if (suffixHits.length === 1) {
    return { resolved: suffixHits[0]!, ambiguous: false, rawRelativeGuess: null };
  }
  if (suffixHits.length > 1) {
    return { resolved: null, ambiguous: true, rawRelativeGuess: null };
  }
  return { resolved: null, ambiguous: false, rawRelativeGuess: null };
}

/**
 * Checks whether the diff modifies contract semantics (return value, boundary
 * comparison, signature, exported property, unit, sort order, status, default).
 */
export function hasObservableContractChange(
  file: SnapshotFile,
  symbol: string,
  startLine: number,
  endLine: number,
): boolean {
  let newLine: number | undefined;
  let sawAnyChangeNear = false;
  let sawContractToken = false;
  const nearStart = Math.max(1, startLine - 3);
  const nearEnd = endLine + 3;

  for (const raw of file.patch.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (newLine === undefined || raw.startsWith("\\")) continue;
    if (raw.startsWith("+") || raw.startsWith("-")) {
      const content = raw.slice(1);
      const inRange = newLine >= nearStart && newLine <= nearEnd;
      if (inRange) {
        sawAnyChangeNear = true;
        if (CONTRACT_CHANGE_RE.test(content)) sawContractToken = true;
      } else if (content.includes(symbol) && CONTRACT_CHANGE_RE.test(content)) {
        sawContractToken = true;
      }
      if (raw.startsWith("+")) newLine++;
    } else {
      newLine++;
    }
  }

  return sawContractToken || (sawAnyChangeNear && file.changedLines.length > 0);
}

function firstChangedLineInRange(
  file: SnapshotFile,
  fallbackLine: number,
  startLine?: number,
  endLine?: number,
): number {
  if (startLine !== undefined && endLine !== undefined) {
    const inside = file.changedLines.find((line) => line >= startLine && line <= endLine);
    if (inside !== undefined) return inside;
  }
  return file.changedLines[0] ?? fallbackLine;
}

function parseImpactTests(impactSummary: string | undefined): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!impactSummary) return map;
  const lines = impactSummary.split(/\r?\n/);
  let currentSymbol = "";
  for (const raw of lines) {
    const symMatch = /`([A-Za-z_$][A-Za-z0-9_$]*)`/.exec(raw);
    if (symMatch && (raw.startsWith("-") || raw.startsWith("*"))) {
      currentSymbol = symMatch[1]!;
    }
    if (!currentSymbol || !/test/i.test(raw)) continue;
    const pathMatches = raw.match(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g) ?? [];
    for (const p of pathMatches) {
      if (!isTestFilePath(p)) continue;
      const list = map.get(currentSymbol) ?? [];
      const norm = normalizeEvidencePath(p);
      if (!list.includes(norm)) list.push(norm);
      map.set(currentSymbol, list);
    }
  }
  return map;
}

function detectDynamicDispatch(source: string, symbol: string): boolean {
  for (const line of source.split(/\r?\n/)) {
    if (!line.includes(symbol)) continue;
    if (DYNAMIC_DISPATCH_RE.test(line)) return true;
  }
  return false;
}

function findExportingDeclaration(
  graph: FileCodeGraph,
  symbol: string,
  file: SnapshotFile,
): { name: string; kind: string; startLine: number; endLine: number } | null {
  const exact = graph.symbols.find((decl) => decl.name === symbol);
  if (exact) {
    return {
      name: exact.name,
      kind: exact.kind,
      startLine: exact.startLine,
      endLine: exact.endLine,
    };
  }
  const line = file.changedLines[0] ?? 1;
  return { name: symbol, kind: "function", startLine: line, endLine: line };
}

/**
 * Discovers cross-bundle producer-consumer relationships deterministically from
 * code graphs, imports, aliases, 1-hop re-exports/adapters, and tests.
 * Makes zero model calls.
 */
export async function discoverReviewLinks(options: {
  headSha: string;
  files: readonly SnapshotFile[];
  fileToBundleKey: ReadonlyMap<string, string>;
  repoTools?: RepoToolGateway;
  allowedTools?: ReadonlySet<string>;
  impactSummary?: string;
  threshold?: number;
  maxLinksPerProducer?: number;
  maxCandidates?: number;
  signal: AbortSignal;
}): Promise<ReviewLinkIndex> {
  const {
    headSha,
    files,
    fileToBundleKey,
    repoTools,
    impactSummary,
    signal,
  } = options;
  const threshold = options.threshold ?? DEFAULT_JOINT_SCORE_THRESHOLD;
  const maxPerProducer = options.maxLinksPerProducer ?? MAX_LINKS_PER_PRODUCER;
  const maxCandidates = options.maxCandidates ?? MAX_CANDIDATE_LINKS_PER_RUN;
  const canRead = Boolean(
    repoTools && (options.allowedTools ? options.allowedTools.has("read_file") : true),
  );

  const fileByPath = new Map<string, SnapshotFile>();
  for (const file of files) {
    fileByPath.set(normalizeEvidencePath(file.path), file);
  }
  const knownPaths = new Set<string>(fileByPath.keys());

  const parsedCache = new Map<string, ParsedSource | null>();
  const unreadablePaths = new Set<string>();

  async function loadParsed(rawPath: string): Promise<ParsedSource | null> {
    const norm = normalizeEvidencePath(rawPath);
    if (parsedCache.has(norm)) return parsedCache.get(norm) ?? null;

    let source = "";
    if (canRead && repoTools && !signal.aborted) {
      try {
        const res = await repoTools.readFile(norm, "head", 1, 400, signal);
        if (res.ok && res.rows.length > 0) {
          source = res.rows.map((r) => r.text).join("\n");
        } else if (!res.ok) {
          unreadablePaths.add(norm);
        }
      } catch {
        unreadablePaths.add(norm);
      }
    }

    const snapFile = fileByPath.get(norm);
    if (!source && snapFile) {
      source = reconstructRightSideFromPatch(snapFile.patch);
      if (source) unreadablePaths.delete(norm);
    }
    if (!source) {
      parsedCache.set(norm, null);
      return null;
    }
    knownPaths.add(norm);
    const parsed: ParsedSource = {
      path: norm,
      source,
      graph: extractCodeGraph(norm, source),
      lines: source.split(/\r?\n/),
    };
    parsedCache.set(norm, parsed);
    return parsed;
  }

  // Preload all changed files so import resolution sees every file in the PR.
  for (const file of files) {
    if (signal.aborted) break;
    await loadParsed(file.path);
  }

  // Build re-export and adapter maps for 1-hop traversal.
  const reexportsByFile = new Map<string, ReexportEdge[]>();
  for (const [normPath, parsed] of parsedCache.entries()) {
    if (!parsed) continue;
    reexportsByFile.set(normPath, parseReexports(parsed.source));
  }

  const impactTests = parseImpactTests(impactSummary);
  const changedSymbols = extractChangedSymbols(files);
  const producersByFile = new Map<string, Array<{ name: string; kind: string; startLine: number; endLine: number }>>();

  for (const sym of changedSymbols) {
    const norm = normalizeEvidencePath(sym.filePath);
    const snapFile = fileByPath.get(norm);
    const parsed = parsedCache.get(norm);
    if (!snapFile || !parsed || isTestFilePath(norm)) continue;
    const decl = findExportingDeclaration(parsed.graph, sym.name, snapFile);
    if (!decl) continue;
    const list = producersByFile.get(norm) ?? [];
    if (!list.some((item) => item.name === decl.name)) list.push(decl);
    producersByFile.set(norm, list);
  }

  // Also index exported declarations in parsed changed files if extractChangedSymbols missed a re-export/type.
  for (const [norm, parsed] of parsedCache.entries()) {
    if (!parsed || isTestFilePath(norm)) continue;
    const snapFile = fileByPath.get(norm);
    if (!snapFile) continue;
    for (const decl of parsed.graph.symbols) {
      if (!decl.exported) continue;
      const touchesChanged = snapFile.changedLines.some(
        (line) => line >= decl.startLine - 1 && line <= decl.endLine + 1,
      );
      if (!touchesChanged) continue;
      const list = producersByFile.get(norm) ?? [];
      if (!list.some((item) => item.name === decl.name)) {
        list.push({
          name: decl.name,
          kind: decl.kind,
          startLine: decl.startLine,
          endLine: decl.endLine,
        });
        producersByFile.set(norm, list);
      }
    }
  }

  const dedupedLinks = new Map<string, ReviewLink>();
  const linksPerProducer = new Map<string, number>();
  let producersScanned = 0;
  let skippedSameBundle = 0;
  let rejectedNameOnly = 0;
  let truncated = false;

  const isSameBundle = (a: string, b: string): boolean => {
    const ba = fileToBundleKey.get(a);
    const bb = fileToBundleKey.get(b);
    return ba !== undefined && bb !== undefined && ba === bb;
  };

  for (const [producerPath, decls] of producersByFile.entries()) {
    const producerFile = fileByPath.get(producerPath)!;
    const producerBundleKey = fileToBundleKey.get(producerPath) ?? "";

    for (const decl of decls) {
      producersScanned++;
      const producerId = buildDeclarationId(
        headSha,
        producerPath,
        decl.name,
        decl.startLine,
        decl.endLine,
      );
      const contractChange = hasObservableContractChange(
        producerFile,
        decl.name,
        decl.startLine,
        decl.endLine,
      );
      const producerAnchorLine = firstChangedLineInRange(
        producerFile,
        decl.startLine,
        decl.startLine,
        decl.endLine,
      );

      // Collect test files referencing this producer.
      const testPaths = new Set<string>(impactTests.get(decl.name) ?? []);
      for (const [candidatePath, parsed] of parsedCache.entries()) {
        if (!parsed || !isTestFilePath(candidatePath)) continue;
        const importsProducer = parsed.graph.imports.some((imp) => {
          const target = resolveImportTarget(candidatePath, imp.source, knownPaths);
          return target.resolved === producerPath && imp.importedName === decl.name;
        });
        if (importsProducer) testPaths.add(candidatePath);
      }

      // Trace 1-hop re-exports and adapters that expose or wrap this producer.
      type HopTarget = {
        intermediatePath: string;
        exposedNames: Set<string>;
        relation: "reexport" | "adapter";
      };
      const oneHopTargets: HopTarget[] = [];
      const visited = new Set<string>([producerPath]);

      for (const [midPath, midParsed] of parsedCache.entries()) {
        if (!midParsed || visited.has(midPath) || isTestFilePath(midPath)) continue;

        // Case A: Re-export barrel file (`export { foo } from "./producer"` or `export *`).
        const reexports = reexportsByFile.get(midPath) ?? [];
        const matchedReexports = new Set<string>();
        for (const rx of reexports) {
          const target = resolveImportTarget(midPath, rx.targetSpecifier, knownPaths);
          if (target.resolved !== producerPath) continue;
          if (rx.isStar) matchedReexports.add(decl.name);
          else if (rx.sourceName === decl.name) matchedReexports.add(rx.exportedName);
        }
        if (matchedReexports.size > 0) {
          visited.add(midPath);
          oneHopTargets.push({
            intermediatePath: midPath,
            exposedNames: matchedReexports,
            relation: "reexport",
          });
          continue;
        }

        // Case B: Intermediate adapter file that imports producer and exports a wrapper function.
        const importsProducer = midParsed.graph.imports.find((imp) => {
          const target = resolveImportTarget(midPath, imp.source, knownPaths);
          return target.resolved === producerPath && imp.importedName === decl.name;
        });
        if (importsProducer) {
          const localName = importsProducer.localName;
          const exportedWrappers = new Set<string>();
          for (const midDecl of midParsed.graph.symbols) {
            if (!midDecl.exported) continue;
            const bodyLines = midParsed.lines.slice(
              Math.max(0, midDecl.startLine - 1),
              Math.min(midParsed.lines.length, midDecl.endLine),
            );
            if (bodyLines.some((l) => l.includes(localName))) {
              exportedWrappers.add(midDecl.name);
            }
          }
          if (exportedWrappers.size > 0) {
            visited.add(midPath);
            oneHopTargets.push({
              intermediatePath: midPath,
              exposedNames: exportedWrappers,
              relation: "adapter",
            });
          }
        }
      }

      // Inspect every other parsed non-test file for direct, aliased, or 1-hop consumers.
      for (const [consumerPath, consumerParsed] of parsedCache.entries()) {
        if (!consumerParsed || consumerPath === producerPath || isTestFilePath(consumerPath)) {
          continue;
        }
        const consumerFile = fileByPath.get(consumerPath);
        if (!consumerFile) continue;
        const consumerBundleKey = fileToBundleKey.get(consumerPath) ?? "";

        let matchedLocalName: string | null = null;
        let relation: Relation = decl.kind === "type" || decl.kind === "interface" ? "schema-consumer" : "caller";
        const adapterPaths: string[] = [];
        let ambiguity: LinkAmbiguity = "resolved";
        let resolvedImportEdge = false;

        // 1. Direct import (including alias).
        for (const imp of consumerParsed.graph.imports) {
          const res = resolveImportTarget(consumerPath, imp.source, knownPaths);
          if (res.resolved === producerPath && imp.importedName === decl.name) {
            matchedLocalName = imp.localName;
            resolvedImportEdge = true;
            break;
          }
          if (res.ambiguous && imp.importedName === decl.name) {
            ambiguity = "ambiguous_alias";
          }
          // Unreadable intermediate file referenced with matching symbol.
          if (
            res.resolved === null &&
            !res.ambiguous &&
            res.rawRelativeGuess &&
            !res.rawRelativeGuess.startsWith("../") &&
            imp.importedName === decl.name
          ) {
            // Check once via repoTools if this intermediate file is missing/unreadable.
            if (canRead && repoTools && !parsedCache.has(res.rawRelativeGuess)) {
              await loadParsed(res.rawRelativeGuess);
            }
            if (unreadablePaths.has(res.rawRelativeGuess)) {
              matchedLocalName = imp.localName;
              resolvedImportEdge = true;
              ambiguity = "missing_intermediate";
              adapterPaths.push(res.rawRelativeGuess);
              break;
            }
          }
        }

        // 2. 1-hop re-export or adapter chain.
        if (!resolvedImportEdge) {
          for (const hop of oneHopTargets) {
            if (hop.intermediatePath === consumerPath) continue;
            for (const imp of consumerParsed.graph.imports) {
              const res = resolveImportTarget(consumerPath, imp.source, knownPaths);
              if (res.resolved === hop.intermediatePath && hop.exposedNames.has(imp.importedName)) {
                matchedLocalName = imp.localName;
                resolvedImportEdge = true;
                adapterPaths.push(hop.intermediatePath);
                if (hop.relation === "reexport") relation = "reexport";
                break;
              }
            }
            if (resolvedImportEdge) break;
          }
        }

        // Reject name-only matches regardless of score.
        if (!resolvedImportEdge || !matchedLocalName) {
          const hasBareToken = consumerParsed.source.includes(decl.name);
          if (hasBareToken) rejectedNameOnly++;
          continue;
        }

        // Check if consumer actually references or calls the imported binding.
        const refs = findSymbolReferencesInSource(
          consumerPath,
          consumerParsed.source,
          matchedLocalName,
          { maxReferences: 6 },
        );
        const nonImportRef = refs.find((ref) => ref.kind !== "import") ?? refs[0];
        if (!nonImportRef) continue;

        if (detectDynamicDispatch(consumerParsed.source, matchedLocalName)) {
          ambiguity = "dynamic_dispatch";
        }

        // Restrict automatic candidates to cross-bundle links.
        if (isSameBundle(producerPath, consumerPath)) {
          skippedSameBundle++;
          continue;
        }

        const consumerLine = nonImportRef.line;
        const consumerId = buildDeclarationId(
          headSha,
          consumerPath,
          decl.name,
          consumerLine,
          consumerLine,
        );
        const anchorPath = consumerFile.changedLines.length > 0 ? consumerPath : producerPath;
        const anchorLine =
          consumerFile.changedLines.length > 0
            ? firstChangedLineInRange(consumerFile, consumerLine, consumerLine - 2, consumerLine + 2)
            : producerAnchorLine;
        const anchorId = buildDeclarationId(headSha, anchorPath, decl.name, anchorLine, anchorLine);

        const linkKey = `${headSha}:${producerId}->${consumerId}:${relation}`;
        if (dedupedLinks.has(linkKey)) continue;

        const producerCount = linksPerProducer.get(producerId) ?? 0;
        if (producerCount >= maxPerProducer) {
          truncated = true;
          continue;
        }
        if (dedupedLinks.size >= maxCandidates) {
          truncated = true;
          continue;
        }

        const crossBundle = producerBundleKey !== consumerBundleKey;
        const hasTest = testPaths.size > 0;
        const score =
          4 +
          (contractChange ? 3 : 0) +
          (crossBundle ? 2 : 0) +
          (hasTest ? 1 : 0) +
          (ambiguity !== "resolved" ? -3 : 0);

        const counterexampleIds = adapterPaths.map(
          (adapterPath) => `${headSha}:${normalizeEvidencePath(adapterPath)}`,
        );
        const sourceIds = [
          producerId,
          consumerId,
          ...counterexampleIds,
          ...[...testPaths].map((t) => `${headSha}:${t}`),
        ];

        const reasons = [
          adapterPaths.length > 0
            ? `1-hop ${relation} via ${adapterPaths.join(", ")}`
            : `direct import of ${decl.name}`,
          contractChange ? "contract change" : "no contract keyword",
          crossBundle ? "cross-bundle" : "same-bundle",
          hasTest ? "test contract present" : "no test",
          ...(ambiguity !== "resolved" ? [`ambiguity=${ambiguity}`] : []),
        ];

        dedupedLinks.set(linkKey, {
          key: linkKey,
          headSha,
          producer: producerId,
          consumer: consumerId,
          producerPath,
          producerLine: producerAnchorLine,
          consumerPath,
          consumerLine,
          symbol: decl.name,
          relation,
          anchorId,
          anchorPath,
          anchorLine,
          producerBundleKey,
          consumerBundleKey,
          sourceIds,
          adapterPaths,
          counterexampleIds,
          testPaths: [...testPaths].slice(0, 4),
          score,
          ambiguity,
          required: false,
          reason: reasons.join("; "),
        });
        linksPerProducer.set(producerId, producerCount + 1);
      }
    }
  }

  const links = [...dedupedLinks.values()].sort(
    (a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  const eligibleLinks = links.filter((link) => link.score >= threshold);

  return {
    headSha,
    links,
    eligibleLinks,
    producersScanned,
    truncated,
    skippedSameBundle,
    rejectedNameOnly,
  };
}
