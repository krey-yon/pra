import { Type, type Tool } from "@earendil-works/pi-ai";
import type { Static, TSchema } from "typebox";
import type {
  RepoPolicy,
  RepoToolCompleteness,
  RepoToolError,
  RepoToolErrorCode,
  RepoToolGateway,
} from "../../execution/contracts.ts";
import { findSymbolReferencesInSource } from "../code-graph.ts";
import { runWithConcurrency } from "./budget.ts";
import { TOOL_LIMITS } from "./limits.ts";

export type ToolName = "read_file" | "search_code" | "list_directory" | "find_references";
export type ToolAbility = "read" | "search" | "list";
export type ToolPhase = "investigation" | "verification" | "prefetch";
export type ToolEvidencePolicy = "records" | "navigation-only";
export type ToolExecutionMode = "parallel" | "sequential";

const readFileParameters = Type.Object(
  {
    path: Type.String({
      description: "Repository-relative file path",
      maxLength: TOOL_LIMITS.maxPathChars,
    }),
    ref: Type.Optional(
      Type.Union([Type.Literal("head"), Type.Literal("base")], {
        description: "Commit ref to read from (default: head)",
      }),
    ),
    startLine: Type.Optional(
      Type.Integer({ minimum: 1, description: "1-based start line (default: 1)" }),
    ),
    endLine: Type.Optional(
      Type.Integer({
        minimum: 1,
        description: `1-based inclusive end line (max ${TOOL_LIMITS.maxReadLines} lines)`,
      }),
    ),
  },
  { additionalProperties: false },
);

const searchCodeParameters = Type.Object(
  {
    query: Type.String({
      description: "Identifier or short code string to search",
      maxLength: TOOL_LIMITS.maxSearchQueryChars,
    }),
    pathPrefix: Type.Optional(
      Type.String({
        description: "Optional directory prefix to narrow results",
        maxLength: TOOL_LIMITS.maxPathChars,
      }),
    ),
  },
  { additionalProperties: false },
);

const listDirectoryParameters = Type.Object(
  {
    path: Type.String({
      description: "Directory path (empty string for repo root)",
      maxLength: TOOL_LIMITS.maxPathChars,
    }),
    ref: Type.Optional(
      Type.Union([Type.Literal("head"), Type.Literal("base")], {
        description: "Commit ref (default: head)",
      }),
    ),
  },
  { additionalProperties: false },
);

const findReferencesParameters = Type.Object(
  {
    symbol: Type.String({
      description: "Exact identifier/symbol name to find references for",
      minLength: 1,
      maxLength: 80,
    }),
    pathPrefix: Type.Optional(
      Type.String({
        description: "Optional directory prefix to narrow results",
        maxLength: TOOL_LIMITS.maxPathChars,
      }),
    ),
    definedIn: Type.Optional(
      Type.String({
        description: "Optional repository-relative path where the symbol is declared",
        maxLength: TOOL_LIMITS.maxPathChars,
      }),
    ),
    includeTests: Type.Optional(
      Type.Boolean({
        description: "Include test files in references (default: true)",
      }),
    ),
  },
  { additionalProperties: false },
);

export type ReadFileArguments = Static<typeof readFileParameters>;
export type SearchCodeArguments = Static<typeof searchCodeParameters>;
export type ListDirectoryArguments = Static<typeof listDirectoryParameters>;
export type FindReferencesArguments = Static<typeof findReferencesParameters>;

export type ToolErrorCode = RepoToolErrorCode;

export type ToolFailure = RepoToolError;

export type ToolCompleteness = RepoToolCompleteness;

export type ToolData =
  | {
      kind: "read";
      path: string;
      ref: "head" | "base";
      refSha: string;
      snapshotId: string;
      totalLines: number;
      startLine: number;
      endLine: number;
      rows: Array<{ line: number; text: string }>;
      truncated: boolean;
      clampedLines?: number[];
    }
  | {
      kind: "search";
      query: string;
      pathPrefix?: string;
      matches: Array<{ path: string; fragment: string }>;
    }
  | {
      kind: "list";
      path: string;
      ref: "head" | "base";
      refSha: string;
      snapshotId: string;
      entries: Array<{ name: string; path: string; type: "file" | "dir" }>;
    }
  | {
      kind: "references";
      symbol: string;
      pathPrefix?: string;
      references: Array<{
        path: string;
        line: number;
        kind: "call" | "new" | "import" | "type_ref" | "reference";
        callerSymbol?: string;
        snippet: string;
      }>;
    };

export type ToolContinuation = { kind: "read"; nextLine: number };

export type ToolSuccess = {
  ok: true;
  tool: ToolName;
  data: ToolData;
  completeness: ToolCompleteness;
  continuation?: ToolContinuation;
  repairedFields: string[];
};

export type ToolOutcome = ToolSuccess | ToolFailure;

export function toolFailure(
  code: ToolErrorCode,
  message: string,
  retryable: boolean,
  field?: string,
): ToolFailure {
  return { ok: false, code, message, retryable, ...(field ? { field } : {}) };
}

export type NormalizedReadFile = {
  ok: true;
  tool: "read_file";
  path: string;
  ref: "head" | "base";
  startLine: number;
  endLine: number;
};

export type NormalizedSearchCode = {
  ok: true;
  tool: "search_code";
  query: string;
  pathPrefix?: string;
};

export type NormalizedListDirectory = {
  ok: true;
  tool: "list_directory";
  path: string;
  ref: "head" | "base";
};

export type NormalizedFindReferences = {
  ok: true;
  tool: "find_references";
  symbol: string;
  pathPrefix?: string;
  definedIn?: string;
  includeTests: boolean;
};

export type AdmittedArguments =
  | NormalizedReadFile
  | NormalizedSearchCode
  | NormalizedListDirectory
  | NormalizedFindReferences;

export type NormalizedArguments =
  | AdmittedArguments
  | { ok: false; field?: string; message: string };

export type ToolExecuteContext = {
  gateway: RepoToolGateway;
  signal: AbortSignal;
};

const FIND_REF_MAX_CANDIDATES = 6;
const FIND_REF_MAX_PAGES_PER_FILE = 6;
const FIND_REF_MAX_REFS_PER_FILE = 5;
const FIND_REF_MAX_TOTAL_REFS = 20;
const FIND_REF_CONCURRENCY = 3;

const TEST_EXT_RE = /\.(test|spec)\.[cm]?[jt]sx?$/i;
const TEST_SUFFIX_RE = /_test\.(go|py|rs)$/i;

function isTestFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return (
    TEST_EXT_RE.test(normalized) ||
    TEST_SUFFIX_RE.test(normalized) ||
    /(?:^|\/)__tests__\//.test(normalized) ||
    /(?:^|\/)tests\//.test(normalized)
  );
}

/**
 * One tool definition is the single source of truth: provider declarations,
 * runtime validation, dispatch and outcome semantics all derive from it.
 */
export type ToolDefinition = {
  name: ToolName;
  description: string;
  parameters: TSchema;
  requiredAbility: ToolAbility;
  timeoutMs: number;
  maxOutputBytes: number;
  executionMode: ToolExecutionMode;
  evidencePolicy: ToolEvidencePolicy;
  execute(args: AdmittedArguments, context: ToolExecuteContext): Promise<ToolOutcome>;
};

export const REPO_TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Read lines from a repository file at the PR head or base commit. Use to inspect full functions, types, guards, and callers outside diff hunks.",
    parameters: readFileParameters,
    requiredAbility: "read",
    timeoutMs: TOOL_LIMITS.perToolDeadlineMs,
    maxOutputBytes: TOOL_LIMITS.maxReadResultBytes,
    executionMode: "parallel",
    evidencePolicy: "records",
    async execute(args, { gateway, signal }) {
      if (args.tool !== "read_file") {
        return toolFailure("internal", "Tool argument mismatch.", false);
      }
      const result = await gateway.readFile(
        args.path,
        args.ref,
        args.startLine,
        args.endLine,
        signal,
      );
      if (!result.ok) return result;
      return {
        ok: true,
        tool: "read_file",
        data: {
          kind: "read",
          path: result.path,
          ref: result.ref,
          refSha: result.refSha,
          snapshotId: result.snapshotId,
          totalLines: result.totalLines,
          startLine: result.startLine,
          endLine: result.endLine,
          rows: result.rows,
          truncated: result.truncated,
          ...(result.clampedLines && result.clampedLines.length > 0
            ? { clampedLines: result.clampedLines }
            : {}),
        },
        completeness: result.truncated
          ? { status: "partial", reason: "line_span_limit" }
          : { status: "complete" },
        ...(result.truncated
          ? { continuation: { kind: "read" as const, nextLine: result.endLine + 1 } }
          : {}),
        repairedFields: [],
      };
    },
  },
  {
    name: "search_code",
    description:
      "Search repository source code for a symbol, function name, import, or identifier to check callers and related usage.",
    parameters: searchCodeParameters,
    requiredAbility: "search",
    timeoutMs: TOOL_LIMITS.perToolDeadlineMs,
    maxOutputBytes: TOOL_LIMITS.maxSearchResultBytes,
    executionMode: "parallel",
    evidencePolicy: "navigation-only",
    async execute(args, { gateway, signal }) {
      if (args.tool !== "search_code") {
        return toolFailure("internal", "Tool argument mismatch.", false);
      }
      const result = await gateway.searchCode(args.query, args.pathPrefix, signal);
      if (!result.ok) return result;
      return {
        ok: true,
        tool: "search_code",
        data: {
          kind: "search",
          query: args.query,
          ...(args.pathPrefix ? { pathPrefix: args.pathPrefix } : {}),
          matches: result.items,
        },
        completeness: result.completeness,
        repairedFields: [],
      };
    },
  },
  {
    name: "list_directory",
    description: "List files and subdirectories at a repository path on head or base.",
    parameters: listDirectoryParameters,
    requiredAbility: "list",
    timeoutMs: TOOL_LIMITS.perToolDeadlineMs,
    maxOutputBytes: TOOL_LIMITS.maxListResultBytes,
    executionMode: "parallel",
    evidencePolicy: "navigation-only",
    async execute(args, { gateway, signal }) {
      if (args.tool !== "list_directory") {
        return toolFailure("internal", "Tool argument mismatch.", false);
      }
      const result = await gateway.listDirectory(args.path, args.ref, signal);
      if (!result.ok) return result;
      return {
        ok: true,
        tool: "list_directory",
        data: {
          kind: "list",
          path: result.path,
          ref: result.ref,
          refSha: result.refSha,
          snapshotId: result.snapshotId,
          entries: result.entries,
        },
        completeness: result.completeness,
        repairedFields: [],
      };
    },
  },
  {
    name: "find_references",
    description:
      "Find exact lexical/call-graph references to a symbol across repository source files, skipping comments, strings, and declaration lines.",
    parameters: findReferencesParameters,
    requiredAbility: "search",
    timeoutMs: TOOL_LIMITS.perToolDeadlineMs,
    maxOutputBytes: TOOL_LIMITS.maxSearchResultBytes,
    executionMode: "parallel",
    evidencePolicy: "navigation-only",
    async execute(args, { gateway, signal }) {
      if (args.tool !== "find_references") {
        return toolFailure("internal", "Tool argument mismatch.", false);
      }
      const search = await gateway.searchCode(args.symbol, args.pathPrefix, signal);
      if (!search.ok) return search;

      const seen = new Set<string>();
      const candidates: string[] = [];
      for (const item of search.items) {
        if (seen.has(item.path)) continue;
        seen.add(item.path);
        if (!args.includeTests && isTestFilePath(item.path)) continue;
        candidates.push(item.path);
      }

      let capped = candidates.length > FIND_REF_MAX_CANDIDATES;
      const toInspect = candidates.slice(0, FIND_REF_MAX_CANDIDATES);
      let partialRead = false;

      const perFile = await runWithConcurrency(
        toInspect,
        FIND_REF_CONCURRENCY,
        async (filePath) => {
          const lines: string[] = [];
          let startLine = 1;
          for (let pageIndex = 0; pageIndex < FIND_REF_MAX_PAGES_PER_FILE; pageIndex++) {
            if (signal.aborted) {
              partialRead = true;
              break;
            }
            const endLine = startLine + TOOL_LIMITS.maxReadLines - 1;
            const page = await gateway.readFile(filePath, "head", startLine, endLine, signal);
            if (!page.ok) {
              partialRead = true;
              break;
            }
            for (const row of page.rows) {
              if (row.line < 1) continue;
              lines[row.line - 1] = row.text;
            }
            if (!page.truncated) break;
            if (page.rows.length === 0 || page.endLine < startLine) {
              partialRead = true;
              break;
            }
            if (pageIndex === FIND_REF_MAX_PAGES_PER_FILE - 1) {
              partialRead = true;
              break;
            }
            startLine = page.endLine + 1;
          }

          if (lines.length === 0) return [];
          for (let i = 0; i < lines.length; i++) {
            if (lines[i] === undefined) lines[i] = "";
          }
          const content = lines.join("\n");
          const found = findSymbolReferencesInSource(filePath, content, args.symbol, {
            maxReferences: FIND_REF_MAX_REFS_PER_FILE,
          });
          if (filePath === args.definedIn && found.length === 0) return [];
          return found.map((ref) => ({
            path: filePath,
            line: ref.line,
            kind: ref.kind,
            ...(ref.callerSymbol !== undefined ? { callerSymbol: ref.callerSymbol } : {}),
            snippet: ref.snippet,
          }));
        },
        () => signal.aborted,
      );

      if (signal.aborted) partialRead = true;

      const references: Array<{
        path: string;
        line: number;
        kind: "call" | "new" | "import" | "type_ref" | "reference";
        callerSymbol?: string;
        snippet: string;
      }> = [];
      for (const fileRefs of perFile) {
        if (!fileRefs) continue;
        for (const ref of fileRefs) {
          if (references.length >= FIND_REF_MAX_TOTAL_REFS) {
            capped = true;
            break;
          }
          references.push(ref);
        }
        if (capped) break;
      }

      const completeness: ToolCompleteness =
        capped || partialRead
          ? { status: "partial", reason: capped ? "result_limit" : "source_unavailable" }
          : search.completeness;

      return {
        ok: true,
        tool: "find_references",
        data: {
          kind: "references",
          symbol: args.symbol,
          ...(args.pathPrefix ? { pathPrefix: args.pathPrefix } : {}),
          references,
        },
        completeness,
        repairedFields: [],
      };
    },
  },
];

/**
 * Builds the name lookup and rejects duplicate definitions. A Map is used so
 * prototype names such as `constructor` can never resolve as tools.
 */
export function buildToolRegistry(
  definitions: readonly ToolDefinition[],
): ReadonlyMap<string, ToolDefinition> {
  const registry = new Map<string, ToolDefinition>();
  for (const definition of definitions) {
    if (registry.has(definition.name)) {
      throw new Error(`duplicate tool definition: ${definition.name}`);
    }
    registry.set(definition.name, definition);
  }
  return registry;
}

const TOOL_REGISTRY = buildToolRegistry(REPO_TOOL_DEFINITIONS);

export function getToolDefinition(name: string): ToolDefinition | undefined {
  return TOOL_REGISTRY.get(name);
}

export function listToolDefinitions(): readonly ToolDefinition[] {
  return REPO_TOOL_DEFINITIONS;
}

/** Provider declarations derived from the same definitions used for dispatch. */
export function buildToolDeclarations(allowlist: ReadonlySet<string>): Tool[] {
  return REPO_TOOL_DEFINITIONS.filter((definition) => allowlist.has(definition.name)).map(
    (definition) => ({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
    }),
  );
}

/**
 * Defaults per phase. The explicit tool list means a future tool is not
 * auto-exposed; its exposure must be decided. The phase parameter exists so a
 * later change can narrow a phase without touching callers.
 */
const PHASE_DEFAULTS: Record<ToolPhase, readonly ToolName[]> = {
  investigation: ["read_file", "search_code", "list_directory", "find_references"],
  verification: ["read_file", "search_code", "list_directory", "find_references"],
  prefetch: ["read_file", "search_code", "list_directory", "find_references"],
};

/**
 * Resolves the trusted allowlist for one phase. The operator allowlist is
 * host-owned (defaults to the phase set); trusted base policy can only narrow
 * it. Unknown names are ignored, and an empty result means no tools.
 */
export function resolveToolAllowlist(options: {
  phase: ToolPhase;
  repoPolicy?: Pick<RepoPolicy, "allowedTools">;
  operatorAllowlist?: readonly string[];
}): ReadonlySet<string> {
  const operator = options.operatorAllowlist ?? PHASE_DEFAULTS[options.phase];
  const policy = options.repoPolicy?.allowedTools;
  const allowed = new Set<string>();
  for (const name of operator) {
    if (!TOOL_REGISTRY.has(name)) continue;
    if (policy !== undefined && !policy.includes(name)) continue;
    allowed.add(name);
  }
  return allowed;
}
