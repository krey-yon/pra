import { AppError } from "../errors/app-error.ts";
import { mintGithubAppJwt } from "../github/auth/github-app-jwt.ts";
import {
  PublicationNotSent,
  classifyPublicationRejection,
  type PublicationOperation,
} from "../execution/publication-error.ts";
import type {
  BotReviewThread,
  CheckRunOutcome,
  CheckSummary,
  CiFailureContext,
  ExpandedHunkContext,
  Finding,
  LinkedIssue,
  PriorComment,
  Reconciliation,
  RememberedFinding,
  RepoListResult,
  RepoPolicy,
  RepoReadResult,
  RepoSearchResult,
  RepoToolCompleteness,
  RepoToolError,
  RepoToolErrorCode,
  RepoToolGateway,
  Run,
  ScmGateway,
  SkippedFile,
  Snapshot,
} from "../execution/contracts.ts";
import {
  classifyIgnoredPath,
  extractRightLineContents,
  parsePatchHunks,
  prioritizeFiles,
} from "./diff-context.ts";
import {
  DEFAULT_MAX_HUNK_AFTER,
  DEFAULT_MAX_HUNK_BEFORE,
  expandPatchHunks,
  hasExpandableHunk,
  isExpandableCodeFile,
} from "./hunk-expansion.ts";
import { createRunBudget, runWithConcurrency } from "./tools/budget.ts";
import { TOOL_LIMITS } from "./tools/limits.ts";
import { windowLines } from "./tools/lines.ts";
import { renderInlineFindingComment, renderPrComment } from "./comment-renderer.ts";
import { DEFAULT_REPO_POLICY, parseRepoPolicyYaml } from "./repo-policy.ts";
import {
  BASE_INSTRUCTION_FILES,
  SCOPED_RULE_DIRS,
  parseRuleMarkdown,
  ruleAppliesToPaths,
} from "./rules.ts";
import { boundLinkedIssues, extractIssueReferences } from "./linked-issues.ts";
import { resolveGithubApiOrigin } from "../github/api-origin.ts";
import { isPublicCamoReachableUrl } from "./visuals/badges.ts";
import { actionsLogMaxBytes, readActionsLog } from "../github/surface/actions-log.ts";
import { redactSecrets } from "../log/redact.ts";

export type GithubConfig = {
  appId: string;
  privateKey: string;
  apiOrigin?: string;
  publicBaseUrl?: string | null;
  triggerSecret?: string | null;
  getPublicBaseUrl?: () => Promise<string | null | undefined>;
  searchRepositoryCode?: (
    run: Run,
    query: string,
    pathPrefix?: string,
    signal?: AbortSignal,
  ) => Promise<{ path: string; fragment: string }[]>;
};
export type Fetch = typeof globalThis.fetch;
const maxResponseBytes = 2_097_152;
const maxPatchCharsPerFile = 40_000;
const maxTotalPatchBytes = 420_000;
const maxRepoFileReadBytes = 128_000;
const maxRepoHttpAttempts = TOOL_LIMITS.maxHttpAttemptsPerRun;
const maxHunkExpansionFiles = 8;
const maxHunkExpansionBytes = 24_000;
const maxErrorBodyBytes = 64_000;
/** Per repository-tool request deadline; the parent cancellation signal always wins. */
const repoToolRequestTimeoutMs = 10_000;

const scmErrorMessages: Record<string, string> = {
  scm_auth: "GitHub authentication failed",
  scm_permission: "GitHub permission denied",
  scm_rate_limit: "GitHub request rate limited",
  scm_request_failed: "GitHub request failed",
  scm_repository_unavailable: "Repository unavailable to installation",
};

/**
 * A non-success HTTP response with its transport facts preserved before any generic mapping.
 * Classification decides whether a publication refusal is definitive; nothing here implies
 * that an ambiguous outcome is safe to resend.
 */
class ScmResponseError extends AppError {
  readonly status: number;
  readonly rateLimited: boolean;
  readonly retryAfterSeconds: number | null;
  readonly validationFields: readonly string[];

  constructor(input: {
    code: string;
    status: number;
    rateLimited: boolean;
    retryAfterSeconds: number | null;
    validationFields?: readonly string[];
  }) {
    super(input.code, scmErrorMessages[input.code] ?? "GitHub request failed");
    this.status = input.status;
    this.rateLimited = input.rateLimited;
    this.retryAfterSeconds = input.retryAfterSeconds;
    this.validationFields = input.validationFields ?? [];
  }
}

function retryAfterSeconds(headers: Headers): number | null {
  const retryAfter = Number(headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(86_400, retryAfter);
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) {
    return Math.min(86_400, Math.max(1, Math.ceil(reset - Date.now() / 1000)));
  }
  return null;
}

/** Bounded structured field names from a GitHub validation body; never retains free text. */
async function validationFields(response: Response): Promise<string[]> {
  const reader = response.body?.getReader();
  if (!reader) return [];
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < maxErrorBodyBytes) {
      const part = await reader.read();
      if (part.done) break;
      const remaining = maxErrorBodyBytes - size;
      chunks.push(part.value.byteLength > remaining ? part.value.slice(0, remaining) : part.value);
      size += part.value.byteLength;
    }
  } catch {
    return [];
  } finally {
    reader.releaseLock();
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
    const errors = (parsed as Record<string, unknown>).errors;
    if (!Array.isArray(errors)) return [];
    const fields: string[] = [];
    for (const entry of errors.slice(0, 8)) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const field = (entry as Record<string, unknown>).field;
      const code = (entry as Record<string, unknown>).code;
      if (typeof field === "string" && typeof code === "string" && field.length <= 120) {
        fields.push(field);
      }
    }
    return fields;
  } catch {
    return [];
  }
}

export function createGithub(config: GithubConfig, request: Fetch = globalThis.fetch): ScmGateway {
  const origin = config.apiOrigin
    ? resolveGithubApiOrigin({ GITHUB_API_URL: config.apiOrigin })
    : resolveGithubApiOrigin();
  const tokens = new Map<string, { token: string; expires: number }>();
  const orgPolicies = new Map<string, { policy: RepoPolicy; expires: number }>();
  let botLogin: string | undefined;

  async function json(
    path: string,
    method: string,
    token: string,
    signal: AbortSignal,
    body?: unknown,
    allow404 = false,
  ): Promise<unknown> {
    try {
      const response = await request(origin + path, {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "x-github-api-version": "2022-11-28",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // A successful mutation is complete even when the response reports zero remaining quota:
      // its external ID is the only authority on whether the write happened.
      if (response.ok) {
        const reader = response.body?.getReader();
        if (!reader) throw malformed();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            size += part.value.byteLength;
            if (size > maxResponseBytes) {
              await reader.cancel();
              throw malformed();
            }
            chunks.push(part.value);
          }
        } finally {
          reader.releaseLock();
        }
        try {
          return JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          throw malformed();
        }
      }
      if (response.status === 404 && allow404) return null;
      const rateLimited =
        response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0";
      const fields =
        response.status === 422 ? await validationFields(response).catch(() => []) : [];
      if (response.status !== 422) await response.body?.cancel().catch(() => {});
      const facts = {
        status: response.status,
        rateLimited,
        retryAfterSeconds: retryAfterSeconds(response.headers),
        validationFields: fields,
      };
      const code =
        (response.status === 422 || response.status === 404) && path.endsWith("/access_tokens")
          ? "scm_repository_unavailable"
          : response.status === 401
            ? "scm_auth"
            : rateLimited
              ? "scm_rate_limit"
              : response.status === 403
                ? "scm_permission"
                : "scm_request_failed";
      throw new ScmResponseError({ code, ...facts });
    } catch (error) {
      if (error instanceof AppError) throw error;
      // Preserve transport abort/timeout identity so the caller can classify it.
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw error;
      }
      throw new AppError("scm_request_failed", "GitHub request failed");
    }
  }

  async function token(run: Run, signal: AbortSignal): Promise<string> {
    checkRun(run);
    const cacheKey = `${run.installationId}:${run.owner}/${run.repository}`;
    const old = tokens.get(cacheKey);
    if (old && old.expires > Date.now() + 60_000) return old.token;
    let jwt: string;
    try {
      jwt = mintGithubAppJwt(config.appId, config.privateKey, Math.floor(Date.now() / 1000));
    } catch {
      throw new AppError("scm_auth", "invalid GitHub App signing configuration");
    }
    if (!botLogin) {
      const app = record(await json("/app", "GET", jwt, signal));
      if (String(integer(app.id)) !== config.appId)
        throw new AppError("scm_auth", "GitHub App identity mismatch");
      const slug = string(app.slug);
      if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw malformed();
      botLogin = `${slug}[bot]`;
    }
    const raw = record(
      await json(`/app/installations/${run.installationId}/access_tokens`, "POST", jwt, signal, {
        repositories: [run.repository],
      }),
    );
    const value = string(raw.token),
      expires = Date.parse(string(raw.expires_at));
    if (!Number.isFinite(expires) || expires <= Date.now()) throw malformed();
    tokens.set(cacheKey, { token: value, expires });
    return value;
  }

  async function api(
    run: Run,
    path: string,
    signal: AbortSignal,
    method = "GET",
    body?: unknown,
    allow404 = false,
  ) {
    return json(path, method, await token(run, signal), signal, body, allow404);
  }

  function base(run: Run): string {
    checkRun(run);
    return `/repos/${encodeURIComponent(run.owner)}/${encodeURIComponent(run.repository)}`;
  }

  async function resolvePublicBaseUrl(): Promise<string | null> {
    return (await config.getPublicBaseUrl?.().catch(() => null)) ?? config.publicBaseUrl ?? null;
  }

  async function pr(run: Run, signal: AbortSignal) {
    return readPR(await api(run, `${base(run)}/pulls/${run.prNumber}`, signal));
  }

  async function guard(run: Run, signal: AbortSignal) {
    const current = await pr(run, signal);
    if (
      !run.headSha ||
      current.headSha !== run.headSha ||
      current.state !== "open" ||
      (current.isFork && !run.approvedBy) ||
      current.draft
    )
      throw new AppError("scm_stale_head", "PR is no longer eligible for publication");
    return current;
  }

  async function readBaseTextFile(
    run: Run,
    path: string,
    ref: string | null,
    signal: AbortSignal,
    maxBytes = 8_000,
  ): Promise<{ content: string; oversized: boolean; denied?: boolean; missing?: boolean } | null> {
    if (!safePath(path)) return null;
    const raw = await api(
      run,
      `${base(run)}/contents/${encodeRepoPath(path)}${ref === null ? "" : `?ref=${encodeURIComponent(ref)}`}`,
      signal,
      "GET",
      undefined,
      true,
    );
    if (raw === null) return { content: "", oversized: false, missing: true };
    if (typeof raw !== "object" || Array.isArray(raw)) return null;
    const file = raw as Record<string, unknown>;
    if (file.type === "symlink") {
      return { content: "", oversized: false, denied: true };
    }
    if (file.type !== "file") return null;
    // GitHub omits base64 content for files over its own limit (encoding "none"),
    // so size must be classified as oversize before the encoding check.
    if (typeof file.size === "number" && file.size > maxBytes) {
      return { content: "", oversized: true };
    }
    if (file.encoding !== "base64" || typeof file.content !== "string") return null;
    const decoded = Buffer.from(file.content, "base64");
    if (decoded.byteLength > maxBytes || decoded.includes(0))
      return { content: "", oversized: true };
    return { content: decoded.toString("utf8"), oversized: false };
  }

  async function organizationPolicy(run: Run, signal: AbortSignal): Promise<RepoPolicy> {
    if (run.repository.toLowerCase() === ".github") return DEFAULT_REPO_POLICY;
    const key = `${run.installationId}:${run.owner.toLowerCase()}`;
    const cached = orgPolicies.get(key);
    if (cached && cached.expires > Date.now()) return cached.policy;
    let policy = DEFAULT_REPO_POLICY;
    try {
      const file = await readBaseTextFile(
        { ...run, repository: ".github" },
        ".strivon.yml",
        null,
        signal,
        16_000,
      );
      if (file && !file.oversized) policy = parseRepoPolicyYaml(file.content);
    } catch (error) {
      if (
        !(error instanceof AppError) ||
        !["scm_repository_unavailable", "scm_permission"].includes(error.code)
      )
        throw error;
    }
    orgPolicies.set(key, { policy, expires: Date.now() + 60_000 });
    return policy;
  }

  async function listBaseDirectory(
    run: Run,
    path: string,
    ref: string,
    signal: AbortSignal,
  ): Promise<{ name: string; type: "file" | "dir"; path: string }[]> {
    if (!safePath(path)) return [];
    try {
      const raw = await api(
        run,
        `${base(run)}/contents/${encodeRepoPath(path)}?ref=${encodeURIComponent(ref)}`,
        signal,
        "GET",
        undefined,
        true,
      );
      if (!Array.isArray(raw)) return [];
      const entries: { name: string; type: "file" | "dir"; path: string }[] = [];
      for (const item of raw.slice(0, 100)) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        if (
          typeof entry.name === "string" &&
          typeof entry.path === "string" &&
          (entry.type === "file" || entry.type === "dir") &&
          !entry.name.includes("/") &&
          entry.name !== "." &&
          entry.name !== ".."
        ) {
          entries.push({ name: entry.name, type: entry.type, path: entry.path });
        }
      }
      return entries;
    } catch {
      return [];
    }
  }

  async function safeOptionalArray(
    run: Run,
    path: string,
    signal: AbortSignal,
  ): Promise<unknown[]> {
    try {
      const raw = await api(run, path, signal, "GET", undefined, true);
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  async function safeOptionalRecord(
    run: Run,
    path: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown> | null> {
    try {
      const raw = await api(run, path, signal, "GET", undefined, true);
      return raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  function buildRepoTools(
    run: Run,
    headSha: string,
    baseSha: string,
    cachedFiles: Snapshot["files"],
    preloadedHeadFiles?: ReadonlyMap<string, string>,
  ): RepoToolGateway {
    // Positive entries live for the run (pinned refs); negative entries expire.
    const positiveCache = new Map<string, string>();
    const negativeCache = new Map<string, number>();
    const runBudget = createRunBudget({
      deadlineMs: TOOL_LIMITS.generationDeadlineMs,
      maxHttpAttempts: maxRepoHttpAttempts,
    });
    if (preloadedHeadFiles) {
      for (const [filePath, content] of preloadedHeadFiles) {
        positiveCache.set(`head:${filePath}`, content);
      }
    }
    const searchCache = new Map<
      string,
      { items: { path: string; fragment: string }[]; completeness: RepoToolCompleteness }
    >();

    function reserveHttpAttempt(): RepoToolError | undefined {
      if (!runBudget.reserveHttpAttempt()) {
        return failure(
          "budget_exhausted",
          "Repository request budget exhausted for this run.",
          true,
        );
      }
      return undefined;
    }

    function failure(
      code: RepoToolErrorCode,
      message: string,
      retryable: boolean,
      field?: string,
    ): RepoToolError {
      return { ok: false, code, message, retryable, ...(field ? { field } : {}) };
    }

    /** Exact directory boundary: "src" contains "src/x" but never "src2/x". */
    function withinPrefix(value: string, prefix: string | undefined): boolean {
      if (!prefix) return true;
      return value === prefix || value.startsWith(`${prefix}/`);
    }

    function scopedSignal(signal?: AbortSignal): {
      signal: AbortSignal;
      deadline: AbortSignal;
    } {
      const deadline = AbortSignal.timeout(repoToolRequestTimeoutMs);
      return { signal: signal ? AbortSignal.any([signal, deadline]) : deadline, deadline };
    }

    /**
     * Maps transport facts to the typed tool contract before any generic null.
     * Headers, URLs, tokens, retry-after and response bodies never reach a message.
     */
    function classify(
      error: unknown,
      signal: AbortSignal | undefined,
      deadline: AbortSignal,
    ): RepoToolError {
      if (signal?.aborted) return failure("aborted", "Request was cancelled.", true);
      if (deadline.aborted) return failure("timeout", "GitHub request timed out.", true);
      if (error instanceof ScmResponseError) {
        if (error.status === 401) return failure("unauthorized", "GitHub authorization failed.", false);
        if (error.status === 429 || (error.status === 403 && error.rateLimited)) {
          return failure("rate_limited", "GitHub rate limit exceeded.", true);
        }
        if (error.status === 403) return failure("unauthorized", "GitHub permission denied.", false);
        if (error.status === 404) return failure("not_found", "Repository path not found.", false);
        return failure("internal", "GitHub request failed.", true);
      }
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError") return failure("timeout", "GitHub request timed out.", true);
      if (name === "AbortError") {
        // The transport combines the caller signal with a request deadline:
        // without a caller abort, an AbortError means our deadline fired.
        return signal?.aborted
          ? failure("aborted", "Request was cancelled.", true)
          : failure("timeout", "GitHub request timed out.", true);
      }
      if (error instanceof AppError) {
        if (error.code === "scm_auth") {
          return failure("unauthorized", "GitHub authorization failed.", false);
        }
        if (error.code === "scm_rate_limit") {
          return failure("rate_limited", "GitHub rate limit exceeded.", true);
        }
        if (error.code === "scm_permission") {
          return failure("unauthorized", "GitHub permission denied.", false);
        }
        if (error.code === "scm_repository_unavailable") {
          return failure("not_found", "Repository path not found.", false);
        }
      }
      return failure("internal", "GitHub request failed.", true);
    }

    async function fetchFullFile(
      filePath: string,
      ref: "head" | "base",
      signal?: AbortSignal,
    ): Promise<{ ok: true; content: string } | RepoToolError> {
      if (!safePath(filePath)) {
        return failure("invalid_arguments", "Invalid repository path.", false, "path");
      }
      if (signal?.aborted) return failure("aborted", "Request was cancelled.", true);
      const cacheKey = `${ref}:${filePath}`;
      const cachedPositive = positiveCache.get(cacheKey);
      if (cachedPositive !== undefined) return { ok: true, content: cachedPositive };
      const negativeUntil = negativeCache.get(cacheKey);
      if (negativeUntil !== undefined) {
        if (negativeUntil > Date.now()) {
          return failure("not_found", "File not found at the requested ref.", false);
        }
        negativeCache.delete(cacheKey);
      }
      const reserved = reserveHttpAttempt();
      if (reserved) return reserved;
      const sha = ref === "base" ? baseSha : headSha;
      const scoped = scopedSignal(signal);
      try {
        const res = await readBaseTextFile(
          run,
          filePath,
          sha,
          scoped.signal,
          maxRepoFileReadBytes,
        );
        if (res === null) {
          // Malformed or unavailable response: report a miss but do not cache it.
          return failure("not_found", "File not found at the requested ref.", false);
        }
        if (res.missing) {
          // Only a definitive miss is cached, and only for the negative TTL.
          negativeCache.set(cacheKey, Date.now() + TOOL_LIMITS.negativeCacheTtlMs);
          return failure("not_found", "File not found at the requested ref.", false);
        }
        if (res.denied) {
          return failure("denied", "The path is a symbolic link.", false, "path");
        }
        if (res.oversized) {
          return failure("too_large", "File is too large or binary to read.", false);
        }
        positiveCache.set(cacheKey, res.content);
        return { ok: true, content: res.content };
      } catch (error) {
        return classify(error, signal, scoped.deadline);
      }
    }

    return {
      async readFile(filePath, ref, startLine = 1, endLine, signal): Promise<RepoReadResult> {
        const selectedRef: "head" | "base" = ref === "base" ? "base" : "head";
        const fetched = await fetchFullFile(filePath, selectedRef, signal);
        if (!fetched.ok) return fetched;
        const window = windowLines(fetched.content, startLine, endLine);
        if (window.beyondEof) {
          // The requested line does not exist; never clamp it onto another line.
          return failure(
            "not_found",
            "The requested start line is beyond the end of the file.",
            false,
            "startLine",
          );
        }
        const refSha = selectedRef === "base" ? baseSha : headSha;
        const clampedLines = (window as { clampedLines?: number[] }).clampedLines;
        return {
          ok: true,
          path: filePath,
          ref: selectedRef,
          refSha,
          snapshotId: `${selectedRef}:${refSha}`,
          totalLines: window.totalLines,
          startLine: window.startLine,
          endLine: window.endLine,
          rows: window.rows,
          truncated: window.truncated,
          ...(clampedLines && clampedLines.length > 0 ? { clampedLines } : {}),
        };
      },

      async searchCode(query, pathPrefix, signal): Promise<RepoSearchResult> {
        if (signal?.aborted) return failure("aborted", "Request was cancelled.", true);
        const trimmed = query.trim().slice(0, 120);
        if (!trimmed) {
          return failure("invalid_arguments", "Search query is required.", false, "query");
        }
        if (pathPrefix && !safePath(pathPrefix)) {
          // Never broaden an invalid prefix to the repository root.
          return failure("invalid_arguments", "Invalid search path prefix.", false, "pathPrefix");
        }
        const cleanPrefix = pathPrefix || undefined;
        const cacheKey = `head::${trimmed}::${cleanPrefix ?? ""}::page=1`;
        const cached = searchCache.get(cacheKey);
        if (cached) {
          return { ok: true, items: cached.items, completeness: cached.completeness };
        }

        const lowerQuery = trimmed.toLowerCase();
        const tokens = lowerQuery.split(/[^a-z0-9_$]+/).filter((token) => token.length >= 2);
        const results: { path: string; fragment: string }[] = [];
        const addResult = (path: string, fragment: string, preferHeadOfPath = false) => {
          if (!safePath(path) || !withinPrefix(path, cleanPrefix)) return;
          const existingIndex = results.findIndex((item) => item.path === path);
          if (existingIndex !== -1) {
            if (preferHeadOfPath) results.splice(existingIndex, 1);
            else return;
          }
          if (preferHeadOfPath) results.unshift({ path, fragment: fragment.slice(0, 600) });
          else results.push({ path, fragment: fragment.slice(0, 600) });
        };

        // 1. Commit-indexed PostgreSQL FTS/symbol search (when the worker runtime is configured).
        let indexedCount = 0;
        if (config.searchRepositoryCode) {
          try {
            const indexed = await config.searchRepositoryCode(run, trimmed, cleanPrefix, signal);
            for (const item of indexed.slice(0, 10)) {
              if (typeof item?.path === "string" && typeof item?.fragment === "string") {
                const before = results.length;
                addResult(item.path, item.fragment);
                if (results.length > before) indexedCount++;
              }
            }
          } catch {
            // Index lookup is optional; fall through to snapshot overlay and GitHub search.
          }
        }

        // 2. Overlay current PR head patches so changed files are always fresh and line-anchored.
        for (const file of cachedFiles) {
          if (!withinPrefix(file.path, cleanPrefix)) continue;
          const contents = extractRightLineContents(file.patch);
          for (const [lineNumber, text] of contents) {
            const lower = text.toLowerCase();
            if (lower.includes(lowerQuery) || tokens.some((token) => lower.includes(token))) {
              addResult(file.path, `L${lineNumber}: ${text.slice(0, 160)}`, true);
              break;
            }
          }
        }

        // 3. Fall back to GitHub /search/code whenever the repo index is absent or returned < 10 hits
        // (and we still have fewer than 10 merged results). Matching the PR diff alone must not
        // short-circuit repository-wide caller search.
        let searchFailure: RepoToolError | undefined;
        let searchCompleteness: RepoToolCompleteness | undefined;
        if ((!config.searchRepositoryCode || indexedCount < 10) && results.length < 10) {
          const q = `${trimmed} repo:${run.owner}/${run.repository}${cleanPrefix ? ` path:${cleanPrefix}` : ""}`;
          const reserved = reserveHttpAttempt();
          if (reserved) {
            searchFailure = reserved;
          } else {
            const scoped = scopedSignal(signal);
            try {
              const raw = await api(
                run,
                `/search/code?q=${encodeURIComponent(q)}&per_page=10`,
                scoped.signal,
                "GET",
                undefined,
                true,
              );
              if (raw === null) {
                searchFailure = failure("not_found", "Code search is unavailable.", false);
              } else if (typeof raw !== "object" || Array.isArray(raw)) {
                searchFailure = failure("internal", "GitHub request failed.", true);
              } else {
                const items = (raw as { items?: unknown }).items;
                if (!Array.isArray(items)) {
                  searchFailure = failure("internal", "GitHub request failed.", true);
                } else {
                  const total = (raw as { total_count?: unknown }).total_count;
                  searchCompleteness =
                    typeof total !== "number"
                      ? { status: "unknown", reason: "gateway_does_not_report_completeness" }
                      : total > Math.min(items.length, 10)
                        ? { status: "partial", reason: "result_limit" }
                        : { status: "complete" };
                  let stopFetches = false;
                  const resolved = await runWithConcurrency(
                    items.slice(0, 10),
                    TOOL_LIMITS.maxConcurrentGitHubFetches,
                    async (item) => {
                      if (!item || typeof item !== "object") return undefined;
                      const rec = item as { path?: unknown; name?: unknown };
                      if (typeof rec.path !== "string" || !safePath(rec.path)) return undefined;
                      if (!withinPrefix(rec.path, cleanPrefix)) return undefined;
                      let fragment = "matched repository index";
                      const full = await fetchFullFile(rec.path, "head", signal);
                      if (full.ok) {
                        const lines = full.content.split(/\r?\n/);
                        const index = lines.findIndex((line) => {
                          const lower = line.toLowerCase();
                          return (
                            lower.includes(lowerQuery) ||
                            tokens.some((token) => lower.includes(token))
                          );
                        });
                        if (index >= 0) {
                          fragment = `L${index + 1}: ${lines[index]!.trim().slice(0, 160)}`;
                        }
                      } else if (full.code === "aborted" || full.code === "budget_exhausted") {
                        stopFetches = true;
                        if (full.code === "aborted") {
                          searchFailure = full;
                        }
                      }
                      return { path: rec.path, fragment };
                    },
                    () => Boolean(signal?.aborted) || stopFetches,
                  );
                  for (const entry of resolved) {
                    if (entry) addResult(entry.path, entry.fragment);
                  }
                }
              }
            } catch (error) {
              // Search API has stricter rate limits; classify it, then keep any index/overlay hits.
              // An empty local scan cannot prove absence when it failed.
              searchFailure = classify(error, signal, scoped.deadline);
            }
          }
        }

        if (searchFailure?.code === "aborted") return searchFailure;

        const finalResults: { path: string; fragment: string }[] = [];
        const seenPaths = new Set<string>();
        for (const item of results) {
          if (seenPaths.has(item.path)) continue;
          seenPaths.add(item.path);
          finalResults.push(item);
          if (finalResults.length >= 10) break;
        }
        if (finalResults.length === 0 && searchFailure) return searchFailure;
        const completeness: RepoToolCompleteness =
          searchCompleteness ??
          {
            status: "unknown",
            reason: searchFailure
              ? "search_unavailable"
              : "gateway_does_not_report_completeness",
          };
        searchCache.set(cacheKey, { items: finalResults, completeness });
        return { ok: true, items: finalResults, completeness };
      },

      async listDirectory(dirPath, ref, signal): Promise<RepoListResult> {
        if (signal?.aborted) return failure("aborted", "Request was cancelled.", true);
        const cleaned = dirPath.trim().replace(/^\/+|\/+$/g, "");
        if (cleaned && !safePath(cleaned)) {
          return failure("invalid_arguments", "Invalid directory path.", false, "path");
        }
        const selectedRef: "head" | "base" = ref === "base" ? "base" : "head";
        const sha = selectedRef === "base" ? baseSha : headSha;
        const reserved = reserveHttpAttempt();
        if (reserved) return reserved;
        const scoped = scopedSignal(signal);
        try {
          const raw = await api(
            run,
            `${base(run)}/contents/${cleaned ? encodeRepoPath(cleaned) : ""}?ref=${encodeURIComponent(sha)}`,
            scoped.signal,
            "GET",
            undefined,
            true,
          );
          if (raw === null) {
            return failure("not_found", "Directory not found at the requested ref.", false, "path");
          }
          if (!Array.isArray(raw)) {
            return failure("invalid_arguments", "Path is not a directory.", false, "path");
          }
          const prefix = cleaned ? `${cleaned}/` : "";
          const entries: { name: string; path: string; type: "file" | "dir" }[] = [];
          for (const entry of raw.slice(0, 80)) {
            if (!entry || typeof entry !== "object") continue;
            const e = entry as Record<string, unknown>;
            if (typeof e.name !== "string" || typeof e.path !== "string") continue;
            if (e.type !== "file" && e.type !== "dir") continue;
            if (!e.name || e.name.includes("/") || e.name === "." || e.name === "..") continue;
            if (!safePath(e.path)) continue;
            // Containment, not just the entry name: a child of the requested directory only.
            if (e.path !== `${prefix}${e.name}`) continue;
            entries.push({ name: e.name, type: e.type, path: e.path });
          }
          return {
            ok: true,
            path: cleaned,
            ref: selectedRef,
            refSha: sha,
            snapshotId: `${selectedRef}:${sha}`,
            entries,
            completeness:
              raw.length > 80
                ? { status: "partial", reason: "result_limit" }
                : { status: "complete" },
          };
        } catch (error) {
          return classify(error, signal, scoped.deadline);
        }
      },
    };
  }

  async function fetchActionsLogTail(
    run: Run,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    try {
      const auth = await token(run, signal);
      const response = await request(
        `${origin}/repos/${encodeURIComponent(run.owner)}/${encodeURIComponent(run.repository)}/actions/jobs/${encodeURIComponent(jobId)}/logs`,
        {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          headers: {
            authorization: `Bearer ${auth}`,
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
          },
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        return undefined;
      }
      const reader = response.body?.getReader();
      if (!reader) return undefined;
      const maxStreamBytes = 2_000_000;
      const retainBytes = actionsLogMaxBytes;
      let streamedBytes = 0;
      let retainedBytes = 0;
      const chunks: Uint8Array[] = [];
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          let value = part.value;
          if (value.byteLength === 0) continue;
          const remaining = maxStreamBytes - streamedBytes;
          const hitCeiling = value.byteLength >= remaining;
          if (value.byteLength > remaining) {
            value = value.subarray(0, remaining);
          }
          streamedBytes += value.byteLength;
          if (value.byteLength >= retainBytes) {
            chunks.length = 0;
            const tail = value.subarray(value.byteLength - retainBytes);
            chunks.push(tail);
            retainedBytes = tail.byteLength;
          } else {
            chunks.push(value);
            retainedBytes += value.byteLength;
            while (chunks.length > 0 && retainedBytes - chunks[0]!.byteLength >= retainBytes) {
              retainedBytes -= chunks.shift()!.byteLength;
            }
          }
          if (hitCeiling) {
            await reader.cancel();
            break;
          }
        }
      } finally {
        reader.releaseLock();
      }
      let buffer = Buffer.concat(chunks);
      if (buffer.byteLength > retainBytes) {
        buffer = buffer.subarray(buffer.byteLength - retainBytes);
      }
      return redactSecrets(readActionsLog(buffer));
    } catch {
      return undefined;
    }
  }

  async function findSlotCommentId(
    run: Run,
    auth: string,
    slotMarker: string,
    signal: AbortSignal,
  ): Promise<number | null> {
    for (let page = 1; page <= 5; page++) {
      const raw = await json(
        `${base(run)}/issues/${run.prNumber}/comments?per_page=100&page=${page}`,
        "GET",
        auth,
        signal,
      );
      if (!Array.isArray(raw)) throw malformed();
      for (const entry of raw) {
        const item = record(entry);
        const user =
          item.user && typeof item.user === "object"
            ? (item.user as Record<string, unknown>)
            : null;
        const login = typeof user?.login === "string" ? user.login : "";
        if (
          login === botLogin &&
          typeof item.body === "string" &&
          item.body.includes(slotMarker) &&
          typeof item.id === "number" &&
          Number.isSafeInteger(item.id) &&
          item.id > 0
        ) {
          return item.id;
        }
      }
      if (raw.length < 100) return null;
    }
    return null;
  }

  const botThreadsQuery = `query($owner:String!,$name:String!,$number:Int!,$cursor:String){
    repository(owner:$owner,name:$name){
      pullRequest(number:$number){
        reviewThreads(first:100, after:$cursor){
          pageInfo{hasNextPage endCursor}
          nodes{
            id
            isResolved
            path
            line
            comments(first:20){ nodes{ databaseId body author{ login } } }
          }
        }
      }
    }
  }`;
  const resolveThreadMutation = `mutation($threadId:ID!){
    resolveReviewThread(input:{threadId:$threadId}){ thread{ id isResolved } }
  }`;

  async function botReviewThreads(run: Run, signal: AbortSignal): Promise<BotReviewThread[]> {
    const auth = await token(run, signal);
    const threads: BotReviewThread[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const raw = record(
        await json("/graphql", "POST", auth, signal, {
          query: botThreadsQuery,
          variables: { owner: run.owner, name: run.repository, number: run.prNumber, cursor },
        }),
      );
      if (Array.isArray(raw.errors) && raw.errors.length > 0)
        throw new AppError("scm_request_failed", "GitHub request failed");
      const data = record(raw.data);
      const repository = record(data.repository);
      const pullRequest = record(repository.pullRequest);
      const reviewThreads = record(pullRequest.reviewThreads);
      const nodes = Array.isArray(reviewThreads.nodes) ? reviewThreads.nodes : [];
      for (const nodeRaw of nodes) {
        if (!nodeRaw || typeof nodeRaw !== "object") continue;
        const node = nodeRaw as Record<string, unknown>;
        const comments =
          node.comments && typeof node.comments === "object"
            ? (node.comments as Record<string, unknown>)
            : null;
        const commentNodes = comments && Array.isArray(comments.nodes) ? comments.nodes : [];
        const first =
          commentNodes[0] && typeof commentNodes[0] === "object"
            ? (commentNodes[0] as Record<string, unknown>)
            : null;
        const author =
          first?.author && typeof first.author === "object"
            ? (first.author as Record<string, unknown>)
            : null;
        const authorLogin = typeof author?.login === "string" ? author.login : "";
        if (!botLogin || authorLogin !== botLogin) continue;
        if (typeof node.id !== "string" || !node.id) continue;
        threads.push({
          threadNodeId: node.id,
          commentId:
            typeof first?.databaseId === "number" && Number.isSafeInteger(first.databaseId)
              ? String(first.databaseId)
              : null,
          path: typeof node.path === "string" ? node.path : "",
          line: typeof node.line === "number" ? node.line : null,
          isResolved: node.isResolved === true,
          body: typeof first?.body === "string" ? first.body : "",
        });
      }
      const pageInfo =
        reviewThreads.pageInfo && typeof reviewThreads.pageInfo === "object"
          ? (reviewThreads.pageInfo as Record<string, unknown>)
          : null;
      if (pageInfo?.hasNextPage !== true || typeof pageInfo.endCursor !== "string") break;
      cursor = pageInfo.endCursor;
    }
    return threads;
  }

  return {
    async snapshot(run, signal) {
      const current = await pr(run, signal);
      const allRawFiles: unknown[] = [];
      let partial = false;
      let incrementalFromSha: string | null = null;

      let prFiles: unknown[] | null = null;
      let prFilesPartial = false;
      const fetchPrFiles = async (): Promise<unknown[]> => {
        if (prFiles !== null) return prFiles;
        const collected: unknown[] = [];
        // Paginate up to 5 pages (500 changed files) so large PRs don't lose tail files at page 1.
        for (let page = 1; page <= 5; page++) {
          const pageItems = await api(
            run,
            `${base(run)}/pulls/${run.prNumber}/files?per_page=100&page=${page}`,
            signal,
          );
          if (!Array.isArray(pageItems)) throw malformed();
          collected.push(...pageItems);
          if (pageItems.length < 100) break;
          if (page === 5 && current.changedFiles > collected.length) prFilesPartial = true;
        }
        if (current.changedFiles > collected.length && collected.length >= 500) {
          prFilesPartial = true;
        }
        prFiles = collected;
        return collected;
      };

      if (
        run.command === "review" &&
        run.reviewMode !== "full" &&
        run.previousReviewedHead &&
        run.previousReviewedHead !== current.headSha
      ) {
        try {
          const rawCmp = await api(
            run,
            `${base(run)}/compare/${encodeURIComponent(run.previousReviewedHead)}...${encodeURIComponent(current.headSha)}`,
            signal,
            "GET",
            undefined,
            true,
          );
          const cmp = rawCmp ? record(rawCmp) : null;
          if (
            cmp &&
            cmp.status !== "diverged" &&
            Array.isArray(cmp.files) &&
            cmp.files.length > 0 &&
            cmp.files.length < 300
          ) {
            const currentPrFiles = await fetchPrFiles();
            const prFilePaths = new Set<string>();
            for (const entry of currentPrFiles) {
              if (entry && typeof entry === "object") {
                const name = (entry as { filename?: unknown }).filename;
                if (typeof name === "string") prFilePaths.add(name);
              }
            }
            const intersected = cmp.files.filter((entry) => {
              if (!entry || typeof entry !== "object") return false;
              const name = (entry as { filename?: unknown }).filename;
              return typeof name === "string" && prFilePaths.has(name);
            });
            if (!prFilesPartial && intersected.length > 0) {
              allRawFiles.push(...intersected);
              incrementalFromSha = run.previousReviewedHead;
            }
          }
        } catch {
          // Force push, deleted base commit, or compare API failure safely falls back to full PR diff.
        }
      }

      if (!incrementalFromSha) {
        allRawFiles.push(...(await fetchPrFiles()));
        if (prFilesPartial) partial = true;
      }

      // Load trusted repo policy & root instructions from baseSha before filtering diffs.
      const orgPolicy = await organizationPolicy(run, signal);
      const policyYaml =
        (await readBaseTextFile(run, ".strivon.yml", current.baseSha, signal, 16_000)) ??
        (await readBaseTextFile(run, ".strivon.yaml", current.baseSha, signal, 16_000));
      const repoPolicy = parseRepoPolicyYaml(policyYaml?.content ?? "", orgPolicy);

      const candidateFiles: Snapshot["files"] = [];
      const skippedFiles: SkippedFile[] = [];

      for (const raw of allRawFiles) {
        const f = record(raw);
        const path = string(f.filename);
        if (!safePath(path)) throw malformed();
        const ignoreReason = classifyIgnoredPath(path, repoPolicy.ignorePatterns);
        if (ignoreReason) {
          skippedFiles.push({ path, reason: ignoreReason });
          continue;
        }
        if (typeof f.patch !== "string") {
          skippedFiles.push({ path, reason: "binary or patch omitted by GitHub" });
          partial = true;
          continue;
        }
        if (f.patch.length > maxPatchCharsPerFile) {
          skippedFiles.push({ path, reason: `large patch (${f.patch.length} chars)` });
          partial = true;
          continue;
        }
        const hunks = parsePatchHunks(f.patch);
        candidateFiles.push({
          path,
          patch: f.patch,
          changedLines: hunks.changedLines,
          hunkRightLines: hunks.hunkRightLines,
          status: typeof f.status === "string" ? f.status : undefined,
          additions: typeof f.additions === "number" ? f.additions : undefined,
          deletions: typeof f.deletions === "number" ? f.deletions : undefined,
          ...(typeof f.previous_filename === "string" && safePath(f.previous_filename)
            ? { previousPath: f.previous_filename }
            : {}),
        });
      }

      const prioritized = prioritizeFiles(candidateFiles);
      const files: Snapshot["files"] = [];
      let bytes = 0;
      for (const file of prioritized) {
        if (bytes + file.patch.length > maxTotalPatchBytes) {
          skippedFiles.push({ path: file.path, reason: "exceeded aggregate patch budget" });
          partial = true;
          continue;
        }
        bytes += file.patch.length;
        files.push(file);
      }

      // Load trusted instructions from baseSha (root + up to 2 touched directories).
      let trustedInstructions = "";
      const touchedDirs = [
        ...new Set(
          files
            .map((f) => f.path.split("/")[0])
            .filter((d): d is string => Boolean(d) && d.includes(".") === false),
        ),
      ].slice(0, 2);

      const instructionPaths = [
        ...BASE_INSTRUCTION_FILES,
        ...touchedDirs.map((d) => `${d}/AGENTS.md`),
      ];
      for (const path of instructionPaths) {
        const res = await readBaseTextFile(run, path, current.baseSha, signal, 8_000);
        if (!res) continue;
        if (res.oversized) {
          partial = true;
          continue;
        }
        if (res.content.trim()) {
          trustedInstructions += `\n[${path} @ ${current.baseSha.slice(0, 7)}]\n${res.content}`;
        }
      }
      if (repoPolicy.extraInstructions) {
        trustedInstructions += `\n[.strivon.yml @ ${current.baseSha.slice(0, 7)}]\n${repoPolicy.extraInstructions}`;
      }

      // Path-scoped rules from baseSha `.strivon/rules/*.md` and `.cursor/rules/*.mdc` (frontmatter globs/alwaysApply).
      const changedPaths = files.map((file) => file.path);
      if (changedPaths.length > 0) {
        let ruleBudget = 6_000;
        for (const { dir, extensions } of SCOPED_RULE_DIRS) {
          if (ruleBudget <= 0) break;
          const ruleEntries = (await listBaseDirectory(run, dir, current.baseSha, signal))
            .filter(
              (entry) =>
                entry.type === "file" &&
                extensions.some((ext) => entry.name.toLowerCase().endsWith(ext)),
            )
            .slice(0, 20);
          for (const entry of ruleEntries) {
            if (ruleBudget <= 0) break;
            const rulePath = `${dir}/${entry.name}`;
            const res = await readBaseTextFile(run, rulePath, current.baseSha, signal, 8_000);
            if (!res || res.oversized || !res.content.trim()) continue;
            const rule = parseRuleMarkdown(rulePath, res.content);
            if (!ruleAppliesToPaths(rule, changedPaths)) continue;
            const clipped = rule.body.slice(0, ruleBudget);
            ruleBudget -= clipped.length;
            if (clipped.trim()) {
              trustedInstructions += `\n[${rule.path} @ ${current.baseSha.slice(0, 7)}]\n${clipped}`;
            }
          }
        }
      }

      // Enrich with commit messages, prior review comments, and CI check status (all optional/safe).
      const [rawCommits, rawComments, rawChecks] = await Promise.all([
        safeOptionalArray(run, `${base(run)}/pulls/${run.prNumber}/commits?per_page=20`, signal),
        safeOptionalArray(run, `${base(run)}/pulls/${run.prNumber}/comments?per_page=40`, signal),
        safeOptionalRecord(
          run,
          `${base(run)}/commits/${encodeURIComponent(current.headSha)}/check-runs?per_page=20`,
          signal,
        ),
      ]);

      const commitMessages: string[] = [];
      for (const c of rawCommits) {
        if (!c || typeof c !== "object") continue;
        const commit = (c as { commit?: { message?: unknown } }).commit;
        if (commit && typeof commit.message === "string" && commit.message.trim()) {
          commitMessages.push(commit.message.split("\n")[0]!.trim().slice(0, 200));
        }
      }

      const toPriorComment = (c: unknown): PriorComment | null => {
        if (!c || typeof c !== "object") return null;
        const item = c as Record<string, unknown>;
        const user =
          item.user && typeof item.user === "object"
            ? (item.user as Record<string, unknown>)
            : null;
        const login = typeof user?.login === "string" ? user.login : "unknown";
        if (typeof item.id !== "number" || typeof item.body !== "string") return null;
        return {
          id: item.id,
          author: login,
          isBot: login.endsWith("[bot]") || (Boolean(botLogin) && login === botLogin),
          path: typeof item.path === "string" ? item.path : undefined,
          line:
            typeof item.line === "number"
              ? item.line
              : typeof item.original_line === "number"
                ? item.original_line
                : undefined,
          body: item.body.slice(0, 800),
          inReplyToId: typeof item.in_reply_to_id === "number" ? item.in_reply_to_id : undefined,
        };
      };

      const priorReviewComments: PriorComment[] = [];
      for (const c of rawComments) {
        const mapped = toPriorComment(c);
        if (mapped) priorReviewComments.push(mapped);
      }
      if (
        typeof run.replyToCommentId === "number" &&
        Number.isSafeInteger(run.replyToCommentId) &&
        run.replyToCommentId > 0 &&
        !priorReviewComments.some((c) => c.id === run.replyToCommentId)
      ) {
        const parent = await safeOptionalRecord(
          run,
          `${base(run)}/pulls/comments/${run.replyToCommentId}`,
          signal,
        );
        const mapped = parent ? toPriorComment(parent) : null;
        if (mapped) priorReviewComments.push(mapped);
      }

      const checkRuns: CheckSummary[] = [];
      const runsList = rawChecks && Array.isArray(rawChecks.check_runs) ? rawChecks.check_runs : [];
      for (const cr of runsList.slice(0, 20)) {
        if (!cr || typeof cr !== "object") continue;
        const r = cr as Record<string, unknown>;
        if (typeof r.name !== "string" || typeof r.status !== "string") continue;
        const output =
          r.output && typeof r.output === "object" ? (r.output as Record<string, unknown>) : null;
        checkRuns.push({
          name: r.name,
          status: r.status,
          conclusion: typeof r.conclusion === "string" ? r.conclusion : null,
          title: typeof output?.title === "string" ? output.title.slice(0, 200) : undefined,
        });
      }

      const ciFailures: CiFailureContext[] = [];
      if (run.command === "checks") {
        for (const cr of runsList.slice(0, 20)) {
          if (!cr || typeof cr !== "object") continue;
          const r = cr as Record<string, unknown>;
          const conclusion = typeof r.conclusion === "string" ? r.conclusion : null;
          if (
            !conclusion ||
            !["failure", "timed_out", "action_required"].includes(conclusion) ||
            typeof r.name !== "string"
          ) {
            continue;
          }
          const output =
            r.output && typeof r.output === "object" ? (r.output as Record<string, unknown>) : null;
          const title = typeof output?.title === "string" ? output.title.slice(0, 300) : undefined;
          const summary =
            typeof output?.summary === "string" ? output.summary.slice(0, 1_500) : undefined;
          let annotations: string[] | undefined;
          const checkId = typeof r.id === "number" ? r.id : null;
          if (checkId !== null) {
            try {
              const rawAnnotations = await api(
                run,
                `${base(run)}/check-runs/${checkId}/annotations?per_page=50`,
                signal,
                "GET",
                undefined,
                true,
              );
              if (Array.isArray(rawAnnotations)) {
                const collected: string[] = [];
                for (const entry of rawAnnotations.slice(0, 20)) {
                  if (!entry || typeof entry !== "object") continue;
                  const annotation = entry as Record<string, unknown>;
                  if (typeof annotation.message !== "string") continue;
                  const location =
                    typeof annotation.path === "string"
                      ? `${annotation.path}${
                          typeof annotation.start_line === "number"
                            ? `:${annotation.start_line}`
                            : ""
                        }`
                      : "";
                  collected.push(
                    `${location ? `[${location}] ` : ""}${annotation.message.slice(0, 300)}`,
                  );
                }
                if (collected.length > 0) annotations = collected;
              }
            } catch {
              // Annotations are optional context for diagnosis.
            }
          }
          const detailsUrl = typeof r.details_url === "string" ? r.details_url : undefined;
          const jobMatch = detailsUrl ? /\/job\/(\d+)/.exec(detailsUrl) : null;
          const logTail = jobMatch?.[1]
            ? await fetchActionsLogTail(run, jobMatch[1], signal)
            : undefined;
          ciFailures.push({
            name: r.name,
            conclusion,
            ...(title ? { title } : {}),
            ...(summary ? { summary } : {}),
            ...(annotations ? { annotations } : {}),
            ...(logTail ? { logTail } : {}),
            ...(detailsUrl ? { jobUrl: detailsUrl } : {}),
          });
          if (ciFailures.length >= 4) break;
        }
      }

      const issueNumbers = extractIssueReferences(`${current.title}\n${current.body}`, 2);
      const rawLinkedIssues: LinkedIssue[] = [];
      for (const issueNumber of issueNumbers) {
        if (rawLinkedIssues.length >= 2) break;
        try {
          const rawIssue = await api(
            run,
            `${base(run)}/issues/${issueNumber}`,
            signal,
            "GET",
            undefined,
            true,
          );
          if (!rawIssue || typeof rawIssue !== "object" || Array.isArray(rawIssue)) continue;
          const issue = rawIssue as Record<string, unknown>;
          if (issue.pull_request && typeof issue.pull_request === "object") continue;
          if (typeof issue.title !== "string") continue;
          rawLinkedIssues.push({
            number: issueNumber,
            title: issue.title.trim().slice(0, 200),
            body: typeof issue.body === "string" ? issue.body.slice(0, 2_000) : "",
            ...(typeof issue.state === "string" ? { state: issue.state.slice(0, 20) } : {}),
          });
        } catch {
          // Linked issues are optional context; missing/private issues degrade cleanly.
        }
      }
      const linkedIssues = boundLinkedIssues(rawLinkedIssues);

      const preloadedHeadFiles = new Map<string, string>();
      const expansionCandidates = files
        .filter(
          (f) => f.status !== "removed" && isExpandableCodeFile(f.path) && hasExpandableHunk(f.patch),
        )
        .slice(0, maxHunkExpansionFiles);

      if (expansionCandidates.length > 0) {
        let stopFetches = false;
        const fetched = await runWithConcurrency(
          expansionCandidates,
          TOOL_LIMITS.maxConcurrentGitHubFetches,
          async (file) => {
            try {
              const res = await readBaseTextFile(
                run,
                file.path,
                current.headSha,
                signal,
                maxRepoFileReadBytes,
              );
              return { file, res };
            } catch (error) {
              const code = error instanceof AppError ? error.code : "";
              if (code === "scm_rate_limit" || code === "scm_auth" || code === "scm_permission") {
                // Throttled or unauthorized: stop dequeueing further fetches.
                stopFetches = true;
              }
              return { file, res: null };
            }
          },
          () => signal.aborted || stopFetches,
        );

        let expandedBytesUsed = 0;
        for (const entry of fetched) {
          if (!entry) continue;
          const { file, res } = entry;
          if (!res || res.oversized || !res.content) continue;
          preloadedHeadFiles.set(file.path, res.content);
          if (expandedBytesUsed >= maxHunkExpansionBytes) continue;

          const hunks = expandPatchHunks(file.patch, res.content, {
            maxBefore: DEFAULT_MAX_HUNK_BEFORE,
            maxAfter: DEFAULT_MAX_HUNK_AFTER,
          });
          const accepted: ExpandedHunkContext[] = [];
          for (const hunk of hunks) {
            const hunkBytes = expandedHunkByteLength(hunk);
            if (expandedBytesUsed + hunkBytes > maxHunkExpansionBytes) break;
            expandedBytesUsed += hunkBytes;
            accepted.push(hunk);
          }
          if (accepted.length > 0) {
            file.expandedContext = accepted;
          }
        }
      }
      const after = await pr(run, signal);
      if (after.headSha !== current.headSha || after.baseSha !== current.baseSha)
        throw new AppError("scm_stale_head", "PR changed during context retrieval");

      return {
        ...current,
        files,
        partial,
        ...(incrementalFromSha ? { incrementalFromSha } : {}),
        trustedInstructions,
        skippedFiles,
        commitMessages,
        priorReviewComments,
        checkRuns,
        ...(ciFailures.length ? { ciFailures } : {}),
        ...(linkedIssues.length ? { linkedIssues } : {}),
        repoPolicy,
        repoTools: buildRepoTools(
          run,
          current.headSha,
          current.baseSha,
          files,
          preloadedHeadFiles,
        ),
      };
    },

    async canExecute(run, signal) {
      if (run.actor === null) return true;
      const raw = record(
        await api(
          run,
          `${base(run)}/collaborators/${encodeURIComponent(run.actor)}/permission`,
          signal,
        ),
      );
      return ["admin", "maintain", "write"].includes(String(raw.permission));
    },

    async currentHead(run, signal) {
      const current = await pr(run, signal);
      return {
        headSha: current.headSha,
        open: current.state === "open" && !current.draft,
        isFork: current.isFork,
      };
    },

    async publish(run, output, marker, signal) {
      let prepared: { path: string; method: "POST" | "PATCH"; token: string; body: unknown };
      try {
        signal.throwIfAborted();
        if (!/^<!-- strivon:run:[a-f0-9-]{36} -->$/.test(marker))
          throw new AppError("invalid_publication", "invalid publication marker");
        const current = await guard(run, signal);
        if (run.actor !== null) {
          const permission = record(
            await api(
              run,
              `${base(run)}/collaborators/${encodeURIComponent(run.actor)}/permission`,
              signal,
            ),
          );
          if (!["admin", "maintain", "write"].includes(String(permission.permission)))
            throw new AppError("scm_permission", "GitHub permission denied");
        }
        const publicBaseUrl = await resolvePublicBaseUrl();
        const useSvgBadges = isPublicCamoReachableUrl(publicBaseUrl);
        const synthesizedFiles = output.mergeSignal?.fileGrades.map((fg) => ({
          path: fg.path,
          patch: "",
          changedLines: [],
          additions: fg.additions,
          deletions: fg.deletions,
        }));
        const body = renderPrComment({
          run,
          output,
          headSha: current.headSha,
          headBranch: current.headBranch,
          files: synthesizedFiles,
          marker,
          publicBaseUrl,
          triggerSecret: config.triggerSecret,
          enableTriggers: output.renderOptions?.enableTriggerButtons,
          enableFixLinks: output.renderOptions?.enableFixLinks,
        });
        const authToken = await token(run, signal);
        const commentMode = output.renderOptions?.commentMode ?? "sticky";
        const describeMode = output.renderOptions?.describeMode ?? "comment";

        if (run.command === "describe" && describeMode === "fenced_pr_body") {
          const startTag = "<!-- strivon:describe:start -->";
          const endTag = "<!-- strivon:describe:end -->";
          const existingBody = current.body ?? "";
          const start = existingBody.indexOf(startTag);
          const end = start >= 0 ? existingBody.indexOf(endTag, start + startTag.length) : -1;
          const section = `${startTag}\n${body.trim()}\n${endTag}`;
          const nextBody =
            start >= 0 && end >= 0
              ? `${existingBody.slice(0, start)}${section}${existingBody.slice(end + endTag.length)}`
              : existingBody.trim()
                ? `${existingBody.trimEnd()}\n\n${section}`
                : section;
          prepared = {
            path: `${base(run)}/pulls/${run.prNumber}`,
            method: "PATCH",
            token: authToken,
            body: { body: nextBody },
          };
        } else if (run.command === "review") {
          prepared = {
            path: `${base(run)}/pulls/${run.prNumber}/reviews`,
            method: "POST",
            token: authToken,
            body: {
              commit_id: current.headSha,
              body,
              event: "COMMENT",
              comments: output.findings.map((f) => ({
                path: f.path,
                line: f.line,
                side: "RIGHT",
                ...(typeof f.startLine === "number" && f.startLine < f.line
                  ? { start_line: f.startLine, start_side: "RIGHT" }
                  : {}),
                body: renderInlineFindingComment({
                  run,
                  finding: f,
                  headBranch: current.headBranch,
                  publicBaseUrl,
                  useSvgBadges,
                  enableFixLinks: output.renderOptions?.enableFixLinks,
                }),
              })),
            },
          };
        } else if (run.command === "ask" && run.replyToCommentId) {
          prepared = {
            path: `${base(run)}/pulls/${run.prNumber}/comments/${run.replyToCommentId}/replies`,
            method: "POST",
            token: authToken,
            body: { body },
          };
        } else {
          let path = `${base(run)}/issues/${run.prNumber}/comments`;
          let method: "POST" | "PATCH" = "POST";
          if (commentMode === "sticky") {
            const slot =
              run.command === "describe"
                ? "describe"
                : run.command === "diagram"
                  ? "diagram"
                  : "summary";
            const slotMarker = `<!-- strivon:slot:${slot} -->`;
            const existingId = await findSlotCommentId(run, authToken, slotMarker, signal).catch(
              () => null,
            );
            if (existingId !== null) {
              path = `${base(run)}/issues/comments/${existingId}`;
              method = "PATCH";
            }
          }
          prepared = {
            path,
            method,
            token: authToken,
            body: { body },
          };
        }
        signal.throwIfAborted();
      } catch (error) {
        // Only guards/read/auth preparation are covered. No publication request has begun.
        throw new PublicationNotSent(
          error instanceof AppError ? error.code : "publication_preflight_failed",
        );
      }
      // Once the mutation starts, every transport/response failure is potentially issued.
      // The orchestrator must reconcile, never infer safe resend from HTTP error text.
      try {
        const raw = record(
          await json(prepared.path, prepared.method, prepared.token, signal, prepared.body),
        );
        return String(integer(raw.id));
      } catch (error) {
        if (error instanceof ScmResponseError) {
          const rejection = classifyPublicationRejection(
            publicationOperation(prepared.path, prepared.method),
            {
              status: error.status,
              rateLimited: error.rateLimited,
              retryAfterSeconds: error.retryAfterSeconds,
              validationFailure: error.validationFields.length > 0,
              validationFields: error.validationFields,
            },
          );
          if (
            rejection &&
            rejection.status === 422 &&
            prepared.method === "POST" &&
            run.command === "review" &&
            output.findings.length > 0 &&
            prepared.path.endsWith("/reviews") &&
            typeof prepared.body === "object" &&
            prepared.body !== null &&
            !Array.isArray(prepared.body)
          ) {
            const reviewPayload = prepared.body as {
              commit_id: string;
              body: string;
              event: string;
              comments: unknown[];
            };
            if (Array.isArray(reviewPayload.comments) && reviewPayload.comments.length > 0) {
              const fallbackBody = appendDowngradedFindings(reviewPayload.body, output.findings);
              try {
                const retryRaw = record(
                  await json(prepared.path, prepared.method, prepared.token, signal, {
                    ...reviewPayload,
                    body: fallbackBody,
                    comments: [],
                  }),
                );
                return String(integer(retryRaw.id));
              } catch (retryError) {
                if (retryError instanceof ScmResponseError) {
                  const retryRejection = classifyPublicationRejection(
                    publicationOperation(prepared.path, prepared.method),
                    {
                      status: retryError.status,
                      rateLimited: retryError.rateLimited,
                      retryAfterSeconds: retryError.retryAfterSeconds,
                      validationFailure: retryError.validationFields.length > 0,
                      validationFields: retryError.validationFields,
                    },
                  );
                  if (retryRejection) throw retryRejection;
                }
                throw retryError;
              }
            }
          }
          if (rejection) throw rejection;
        }
        throw error;
      }
    },

    async reconcile(run, marker, signal): Promise<Reconciliation> {
      const resource =
        run.command === "review"
          ? `pulls/${run.prNumber}/reviews`
          : run.command === "ask" && run.replyToCommentId
            ? `pulls/${run.prNumber}/comments`
            : `issues/${run.prNumber}/comments`;
      for (let page = 1; page <= 10; page++) {
        const entries = await api(
          run,
          `${base(run)}/${resource}?per_page=100&page=${page}`,
          signal,
        );
        if (!Array.isArray(entries)) throw malformed();
        for (const entry of entries) {
          const item = record(entry);
          if (
            typeof item.user === "object" &&
            item.user !== null &&
            "login" in item.user &&
            item.user.login === botLogin &&
            typeof item.body === "string" &&
            item.body.includes(marker)
          )
            return { kind: "found", externalId: String(integer(item.id)) };
        }
        if (entries.length < 100) {
          // A complete list without the marker is absence, except for a mutable PR body:
          // it carries no author, so a copied marker is not proof and absence is not either.
          if (run.command === "describe") {
            const current = await pr(run, signal);
            if (current.body.includes(marker)) return { kind: "unknown" };
          }
          return { kind: "absent" };
        }
      }
      return { kind: "unknown" };
    },

    async listBotReviewThreads(run, signal): Promise<BotReviewThread[]> {
      return botReviewThreads(run, signal);
    },

    async resolveReviewThreads(
      run,
      findings: readonly RememberedFinding[],
      signal,
    ): Promise<number> {
      if (findings.length === 0) return 0;
      const auth = await token(run, signal);
      const threads = await botReviewThreads(run, signal);
      const used = new Set<string>();
      let resolved = 0;
      for (const finding of findings) {
        const match = threads.find(
          (thread) =>
            !thread.isResolved &&
            !used.has(thread.threadNodeId) &&
            thread.path === finding.path &&
            (thread.line === finding.line ||
              (thread.line !== null && Math.abs(thread.line - finding.line) <= 4) ||
              threadBodyOverlap(thread.body, finding.body) >= 0.5),
        );
        if (!match) continue;
        const raw = record(
          await json("/graphql", "POST", auth, signal, {
            query: resolveThreadMutation,
            variables: { threadId: match.threadNodeId },
          }),
        );
        if (Array.isArray(raw.errors) && raw.errors.length > 0)
          throw new AppError("scm_request_failed", "GitHub request failed");
        used.add(match.threadNodeId);
        resolved++;
      }
      return resolved;
    },

    async dismissReview(run, reviewId, message, signal): Promise<void> {
      await api(
        run,
        `${base(run)}/pulls/${run.prNumber}/reviews/${encodeURIComponent(reviewId)}/dismissals`,
        signal,
        "PUT",
        { message: message.slice(0, 500) },
      );
    },

    async publishCheckRun(
      run,
      status,
      outcome,
      signal = AbortSignal.timeout(10_000),
    ): Promise<string | void> {
      if (!run.headSha) return;
      const commonPayload = {
        name: "Strivon Review",
        status,
        ...(status === "completed" && outcome
          ? {
              conclusion: outcome.conclusion,
              completed_at: new Date().toISOString(),
              output: {
                title: outcome.title.slice(0, 140),
                summary: outcome.summary.slice(0, 8_000),
                ...(outcome.annotations?.length
                  ? { annotations: outcome.annotations.slice(0, 50) }
                  : {}),
              },
            }
          : {}),
      };
      const patchRemainingAnnotations = async (checkRunId: string) => {
        if (status !== "completed" || !outcome?.annotations || outcome.annotations.length <= 50) {
          return;
        }
        for (let offset = 50; offset < outcome.annotations.length; offset += 50) {
          const batch = outcome.annotations.slice(offset, offset + 50);
          try {
            await api(
              run,
              `${base(run)}/check-runs/${encodeURIComponent(checkRunId)}`,
              signal,
              "PATCH",
              {
                output: {
                  title: outcome.title.slice(0, 140),
                  summary: outcome.summary.slice(0, 8_000),
                  annotations: batch,
                },
              },
              true,
            );
          } catch {
            break;
          }
        }
      };

      if (run.checkRunId) {
        try {
          const updated = await api(
            run,
            `${base(run)}/check-runs/${encodeURIComponent(run.checkRunId)}`,
            signal,
            "PATCH",
            commonPayload,
            true,
          );
          if (updated !== null) {
            await patchRemainingAnnotations(run.checkRunId);
            return run.checkRunId;
          }
          // Only HTTP 404 (updated === null) falls back to POST below.
        } catch {
          // Transient PATCH failure: keep existing checkRunId instead of creating a duplicate.
          return run.checkRunId;
        }
      }

      let shouldFallback = false;
      try {
        const created = await api(
          run,
          `${base(run)}/check-runs`,
          signal,
          "POST",
          { ...commonPayload, head_sha: run.headSha },
          true,
        );
        // `allow404` returns null on HTTP 404; HTTP 403 throws `scm_permission`.
        if (created === null) {
          shouldFallback = true;
        } else {
          const rawId =
            typeof created === "object" && !Array.isArray(created)
              ? (created as Record<string, unknown>).id
              : undefined;
          if (typeof rawId === "number" || typeof rawId === "string") {
            const checkRunId = String(rawId);
            await patchRemainingAnnotations(checkRunId);
            return checkRunId;
          }
          return undefined;
        }
      } catch (error) {
        if (error instanceof AppError && error.code === "scm_permission") {
          shouldFallback = true;
        }
      }
      if (!shouldFallback) return undefined;
      try {
        const publicBaseUrl = await resolvePublicBaseUrl();
        await api(
          run,
          `${base(run)}/statuses/${encodeURIComponent(run.headSha)}`,
          signal,
          "POST",
          buildCommitStatusPayload(status, outcome, publicBaseUrl),
        );
      } catch {
        // Check Runs and Commit Statuses require optional write scopes; degrade gracefully if ungranted.
      }
      return undefined;
    },
  };
}

type CommitStatusPayload = {
  state: "pending" | "success" | "failure" | "error";
  context: string;
  description: string;
  target_url?: string;
};

const CONCLUSION_STATUS_STATE: Record<CheckRunOutcome["conclusion"], CommitStatusPayload["state"]> =
  {
    success: "success",
    neutral: "success",
    failure: "failure",
    cancelled: "error",
  };

function resolveCommitStatusTargetUrl(rawUrl: string | null | undefined): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return undefined;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost")) {
      return undefined;
    }
    return `${trimmed.replace(/\/+$/, "")}/#reviews`;
  } catch {
    return undefined;
  }
}

function buildCommitStatusPayload(
  status: "in_progress" | "completed",
  outcome?: CheckRunOutcome,
  publicBaseUrl?: string | null,
): CommitStatusPayload {
  const state: CommitStatusPayload["state"] =
    status === "in_progress"
      ? "pending"
      : outcome
        ? CONCLUSION_STATUS_STATE[outcome.conclusion]
        : "success";
  const description = (
    status === "in_progress"
      ? "Strivon review in progress"
      : outcome?.title.trim() || "Strivon review completed"
  ).slice(0, 140);
  const targetUrl = resolveCommitStatusTargetUrl(publicBaseUrl);
  return {
    state,
    context: "strivon/review",
    description,
    ...(targetUrl ? { target_url: targetUrl } : {}),
  };
}

function readPR(raw: unknown) {
  const p = record(raw),
    head = record(p.head),
    base = record(p.base),
    hr = record(head.repo),
    br = record(base.repo);
  const headId = integer(hr.id),
    baseId = integer(br.id);
  if (p.state !== "open" && p.state !== "closed") throw malformed();
  const user =
    typeof p.user === "object" && p.user !== null && !Array.isArray(p.user)
      ? (p.user as Record<string, unknown>)
      : null;
  const labels = Array.isArray(p.labels)
    ? p.labels
        .filter(
          (entry): entry is Record<string, unknown> =>
            typeof entry === "object" && entry !== null && !Array.isArray(entry),
        )
        .map((entry) => entry.name)
        .filter((name): name is string => typeof name === "string" && name.length > 0)
    : [];
  return {
    headSha: string(head.sha),
    baseSha: string(base.sha),
    headBranch: typeof head.ref === "string" && head.ref ? head.ref : null,
    baseBranch: typeof base.ref === "string" && base.ref ? base.ref : null,
    authorLogin: typeof user?.login === "string" && user.login ? user.login : null,
    authorType: typeof user?.type === "string" && user.type ? user.type : null,
    labels,
    title: string(p.title),
    body: p.body === null ? "" : string(p.body, true),
    state: p.state as "open" | "closed",
    isFork: headId !== baseId,
    draft: p.draft === true,
    changedFiles: integer(p.changed_files, true),
  };
}

const maxReviewBodyChars = 64_000;

function appendDowngradedFindings(body: string, findings: readonly Finding[]): string {
  const section = [
    "",
    "",
    "### Findings moved to summary (line anchor rejected by GitHub)",
    "",
    ...findings.map((f) => {
      const location =
        typeof f.startLine === "number" && f.startLine < f.line
          ? `${f.path}:${f.startLine}-${f.line}`
          : `${f.path}:${f.line}`;
      const title = f.title ? ` — ${f.title}` : "";
      return `- **[${f.severity.toUpperCase()}] \`${location}\`${title}**\n\n  ${f.body.replace(/\n/g, "\n  ")}`;
    }),
  ].join("\n");
  const remaining = Math.max(0, maxReviewBodyChars - body.length);
  if (remaining === 0) return body;
  return `${body}${section.slice(0, remaining)}`;
}

function publicationOperation(path: string, method: "POST" | "PATCH"): PublicationOperation {
  if (path.endsWith("/reviews")) return "review_post";
  if (path.endsWith("/replies")) return "reply_post";
  if (path.includes("/issues/comments/")) return "comment_patch";
  if (path.includes("/issues/") && method === "POST") return "comment_post";
  return "pr_body_patch";
}

function checkRun(run: Run): void {
  if (
    run.sourceHost !== "github.com" ||
    !Number.isSafeInteger(run.installationId) ||
    run.installationId <= 0 ||
    !Number.isSafeInteger(run.prNumber) ||
    run.prNumber <= 0 ||
    [".", ".."].includes(run.owner) ||
    [".", ".."].includes(run.repository) ||
    !/^[A-Za-z0-9_.-]+$/.test(run.owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(run.repository)
  )
    throw new AppError("scm_config", "invalid GitHub run target");
}

function safePath(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 1000 &&
    !value.startsWith("/") &&
    !value.split("/").includes("..") &&
    !value.split("/").includes(".") &&
    ![...value].some((c) => c.charCodeAt(0) <= 31 || c === "\\")
  );
}

function encodeRepoPath(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/");
}

export function addedLines(patch: string): number[] {
  return parsePatchHunks(patch).changedLines;
}

function expandedHunkByteLength(hunk: ExpandedHunkContext): number {
  let bytes = 0;
  for (const entry of hunk.beforeLines) {
    bytes += Buffer.byteLength(entry.text, "utf8") + 16;
  }
  for (const entry of hunk.afterLines ?? []) {
    bytes += Buffer.byteLength(entry.text, "utf8") + 16;
  }
  return bytes;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw malformed();
  return value as Record<string, unknown>;
}

function string(value: unknown, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value)) throw malformed();
  return value;
}

function integer(value: unknown, zero = false): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (zero ? 0 : 1))
    throw malformed();
  return value;
}

function malformed(): AppError {
  return new AppError("scm_response_invalid", "GitHub returned an invalid response");
}

function threadBodyOverlap(a: string, b: string): number {
  const words = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    );
  const setA = words(a);
  const setB = words(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const word of setA) if (setB.has(word)) shared++;
  return shared / Math.min(setA.size, setB.size);
}
