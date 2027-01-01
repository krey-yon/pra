import type { TSchema } from "typebox";
import { Check, Errors } from "typebox/value";
import type {
  FindReferencesArguments,
  ListDirectoryArguments,
  NormalizedArguments,
  ReadFileArguments,
  SearchCodeArguments,
  ToolName,
} from "./registry.ts";
import { TOOL_LIMITS } from "./limits.ts";

const RESERVED_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const SYMBOL_RE = /^[A-Za-z_$][A-Za-z0-9_$]{1,79}$/;

export type ArgumentValidation =
  | { ok: true; value: Record<string, unknown>; repairedFields: string[] }
  | { ok: false; field?: string; message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Finds reserved prototype-related keys at any nesting level of a JSON value. */
function findReservedKey(value: unknown, depth = 0): string | undefined {
  if (depth > 8 || value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 100)) {
      const found = findReservedKey(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (RESERVED_KEYS.has(key)) return key;
    const found = findReservedKey((value as Record<string, unknown>)[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

function serializedBytes(value: Record<string, unknown>): number | null {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return null;
  }
}

function schemaProperties(schema: TSchema): Set<string> {
  const properties = (schema as { properties?: Record<string, unknown> }).properties;
  return new Set(properties ? Object.keys(properties) : []);
}

function schemaRequired(schema: TSchema): string[] {
  const required = (schema as { required?: unknown }).required;
  return Array.isArray(required)
    ? required.filter((entry): entry is string => typeof entry === "string")
    : [];
}

type SchemaErrorLike = {
  keyword?: string;
  instancePath?: string;
  schemaPath?: string;
  params?: Record<string, unknown>;
  message?: string;
};

function messageFor(error: SchemaErrorLike): string {
  // TypeBox reports additional-property violations twice: a nested
  // `schema is false` error and a top-level `additionalProperties` error.
  if (error.schemaPath?.includes("/additionalProperties")) return "unknown argument";
  const params = error.params ?? {};
  switch (error.keyword) {
    case "type":
      return `expected ${typeof params.type === "string" ? params.type : "the declared type"}`;
    case "minimum":
      return `must be >= ${String(params.limit ?? "")}`.trim();
    case "maximum":
      return `must be <= ${String(params.limit ?? "")}`.trim();
    case "const":
    case "enum":
    case "anyOf":
      return "expected one of the allowed values";
    default:
      return typeof error.message === "string" ? error.message : "invalid value";
  }
}

function describeFirstProblem(errors: Iterable<SchemaErrorLike>): {
  field?: string;
  message: string;
} {
  let fallback: { field?: string; message: string } | undefined;
  for (const error of errors) {
    const params = error.params ?? {};
    if (error.keyword === "required") {
      const missing = Array.isArray(params.requiredProperties)
        ? params.requiredProperties[0]
        : undefined;
      return {
        field: typeof missing === "string" ? missing : undefined,
        message: "required argument is missing",
      };
    }
    if (error.keyword === "additionalProperties") {
      const extra = Array.isArray(params.additionalProperties)
        ? params.additionalProperties[0]
        : undefined;
      if (typeof extra === "string") return { field: extra, message: "unknown argument" };
    }
    const field = (error.instancePath ?? "").split("/").filter(Boolean)[0];
    if (field) return { field, message: messageFor(error) };
    fallback ??= { message: messageFor(error) };
  }
  return fallback ?? { message: "expected an object with valid arguments" };
}

/**
 * Validates raw model-supplied arguments against the definition schema without
 * coercion. Exactly one repair retry is allowed: null values on known optional
 * fields are removed. Unknown properties are never repaired away.
 */
export function validateToolArguments(schema: TSchema, raw: unknown): ArgumentValidation {
  if (!isPlainRecord(raw)) return { ok: false, message: "arguments must be an object" };
  const reserved = findReservedKey(raw);
  if (reserved) return { ok: false, field: reserved, message: "reserved property name" };
  const bytes = serializedBytes(raw);
  if (bytes === null) return { ok: false, message: "arguments must be JSON-serializable" };
  if (bytes > TOOL_LIMITS.maxArgumentBytes) {
    return { ok: false, message: `arguments exceed ${TOOL_LIMITS.maxArgumentBytes} bytes` };
  }
  if (Check(schema, raw)) return { ok: true, value: raw, repairedFields: [] };

  const repaired: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) repaired[key] = raw[key];
  const repairedFields: string[] = [];
  const properties = schemaProperties(schema);
  const required = new Set(schemaRequired(schema));
  for (const key of Object.keys(repaired)) {
    if (repaired[key] === null && properties.has(key) && !required.has(key)) {
      delete repaired[key];
      repairedFields.push(key);
    }
  }
  if (repairedFields.length > 0 && Check(schema, repaired)) {
    return { ok: true, value: repaired, repairedFields };
  }
  return { ok: false, ...describeFirstProblem(Errors(schema, repaired)) };
}

/**
 * Validates a repository-relative path or directory prefix before any
 * normalization: no absolute paths, drive letters, backslashes, control
 * characters, traversal or empty/ambiguous segments.
 */
export function validateRepoPath(
  value: unknown,
  options: { allowEmpty?: boolean } = {},
): { ok: true; path: string } | { ok: false; message: string } {
  if (typeof value !== "string") return { ok: false, message: "path must be a string" };
  const allowEmpty = options.allowEmpty ?? false;
  if (value.length === 0) {
    return allowEmpty ? { ok: true, path: "" } : { ok: false, message: "path is required" };
  }
  if (value.length > TOOL_LIMITS.maxPathChars) {
    return { ok: false, message: `path exceeds ${TOOL_LIMITS.maxPathChars} characters` };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false, message: "path contains control characters" };
  }
  if (value.includes("\\")) return { ok: false, message: "path must use forward slashes" };
  if (value.startsWith("/")) return { ok: false, message: "path must be repository-relative" };
  if (/^[A-Za-z]:/.test(value)) {
    return { ok: false, message: "path must not include a drive letter" };
  }
  const normalized = value.endsWith("/") ? value.slice(0, -1) : value;
  if (normalized === "") {
    return allowEmpty ? { ok: true, path: "" } : { ok: false, message: "path is required" };
  }
  for (const segment of normalized.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      return { ok: false, message: "path contains an empty or ambiguous segment" };
    }
  }
  return { ok: true, path: normalized };
}

function normalizeReadFile(args: Record<string, unknown>): NormalizedArguments {
  const read = args as ReadFileArguments;
  const path = validateRepoPath(read.path);
  if (!path.ok) return { ok: false, field: "path", message: path.message };
  const startLine = read.startLine ?? 1;
  if (!Number.isSafeInteger(startLine) || startLine < 1) {
    return { ok: false, field: "startLine", message: "startLine must be a positive safe integer" };
  }
  const requestedEnd = read.endLine;
  if (requestedEnd !== undefined && (!Number.isSafeInteger(requestedEnd) || requestedEnd < 1)) {
    return { ok: false, field: "endLine", message: "endLine must be a positive safe integer" };
  }
  if (requestedEnd !== undefined && requestedEnd < startLine) {
    return { ok: false, field: "endLine", message: "endLine must be >= startLine" };
  }
  const spanEnd = startLine + TOOL_LIMITS.maxReadLines - 1;
  if (!Number.isSafeInteger(spanEnd)) {
    return { ok: false, field: "startLine", message: "startLine is too large" };
  }
  return {
    ok: true,
    tool: "read_file",
    path: path.path,
    ref: read.ref === "base" ? "base" : "head",
    startLine,
    endLine: requestedEnd === undefined ? spanEnd : Math.min(requestedEnd, spanEnd),
  };
}

function normalizeSearchCode(args: Record<string, unknown>): NormalizedArguments {
  const search = args as SearchCodeArguments;
  const query = search.query.trim();
  if (query.length === 0) return { ok: false, field: "query", message: "query is required" };
  if (query.length > TOOL_LIMITS.maxSearchQueryChars) {
    return {
      ok: false,
      field: "query",
      message: `query exceeds ${TOOL_LIMITS.maxSearchQueryChars} characters`,
    };
  }
  let pathPrefix: string | undefined;
  if (search.pathPrefix !== undefined) {
    const prefix = validateRepoPath(search.pathPrefix, { allowEmpty: true });
    if (!prefix.ok) return { ok: false, field: "pathPrefix", message: prefix.message };
    pathPrefix = prefix.path || undefined;
  }
  return { ok: true, tool: "search_code", query, ...(pathPrefix ? { pathPrefix } : {}) };
}

function normalizeListDirectory(args: Record<string, unknown>): NormalizedArguments {
  const list = args as ListDirectoryArguments;
  const path = validateRepoPath(list.path, { allowEmpty: true });
  if (!path.ok) return { ok: false, field: "path", message: path.message };
  return {
    ok: true,
    tool: "list_directory",
    path: path.path,
    ref: list.ref === "base" ? "base" : "head",
  };
}

function normalizeFindReferences(args: Record<string, unknown>): NormalizedArguments {
  const refs = args as FindReferencesArguments;
  const symbol = refs.symbol.trim();
  if (!SYMBOL_RE.test(symbol)) {
    return {
      ok: false,
      field: "symbol",
      message: "symbol must be a valid identifier (2-80 chars)",
    };
  }
  let pathPrefix: string | undefined;
  if (refs.pathPrefix !== undefined) {
    const prefix = validateRepoPath(refs.pathPrefix, { allowEmpty: true });
    if (!prefix.ok) return { ok: false, field: "pathPrefix", message: prefix.message };
    pathPrefix = prefix.path || undefined;
  }
  let definedIn: string | undefined;
  if (refs.definedIn !== undefined) {
    const defined = validateRepoPath(refs.definedIn);
    if (!defined.ok) return { ok: false, field: "definedIn", message: defined.message };
    definedIn = defined.path;
  }
  return {
    ok: true,
    tool: "find_references",
    symbol,
    ...(pathPrefix ? { pathPrefix } : {}),
    ...(definedIn ? { definedIn } : {}),
    includeTests: refs.includeTests !== false,
  };
}

const normalizers: {
  [K in ToolName]: (args: Record<string, unknown>) => NormalizedArguments;
} = {
  read_file: normalizeReadFile,
  search_code: normalizeSearchCode,
  list_directory: normalizeListDirectory,
  find_references: normalizeFindReferences,
};

/** Applies safe defaults and cross-field checks after schema validation. */
export function normalizeToolArguments(
  name: ToolName,
  args: Record<string, unknown>,
): NormalizedArguments {
  return normalizers[name](args);
}
