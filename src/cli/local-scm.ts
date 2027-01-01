import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { AppError } from "../errors/app-error.ts";
import type {
  ExpandedHunkContext,
  Finding,
  GeneratedOutput,
  Reconciliation,
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolError,
  RepoToolErrorCode,
  ScmGateway,
  SkippedFile,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { classifyIgnoredPath, parsePatchHunks, prioritizeFiles } from "../runtime/diff-context.ts";
import { allObservations } from "../runtime/review-views.ts";
import {
  DEFAULT_MAX_HUNK_AFTER,
  DEFAULT_MAX_HUNK_BEFORE,
  expandPatchHunks,
  hasExpandableHunk,
  isExpandableCodeFile,
} from "../runtime/hunk-expansion.ts";
import { createRunBudget } from "../runtime/tools/budget.ts";
import { windowLines } from "../runtime/tools/lines.ts";
import { TOOL_LIMITS } from "../runtime/tools/limits.ts";
import { DEFAULT_REPO_POLICY, parseRepoPolicyYaml } from "../runtime/repo-policy.ts";
import {
  BASE_INSTRUCTION_FILES,
  SCOPED_RULE_DIRS,
  parseRuleMarkdown,
  ruleAppliesToPaths,
} from "../runtime/rules.ts";
import { fingerprintFinding } from "../runtime/memory.ts";
import { resolveGithubApiOrigin } from "../github/api-origin.ts";
import { renderInlineFindingComment, renderPrComment } from "../runtime/comment-renderer.ts";

const execFileAsync = promisify(execFile);
const emptyTreeSha = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export type GitExec = (args: string[], cwd: string, signal?: AbortSignal) => Promise<string>;

export type LocalDiffEntry = {
  path: string;
  patch: string | null;
  status?: string;
  previousPath?: string;
};

/** Parses `git diff --no-color --unified=3` output into per-file patch records. */
export function parseUnifiedDiff(diffText: string): LocalDiffEntry[] {
  const entries: LocalDiffEntry[] = [];
  const lines = diffText.split("\n");
  let current: {
    headerPath?: string;
    oldPath?: string;
    newPath?: string;
    previousPath?: string;
    status?: string;
    deleted?: boolean;
    added?: boolean;
    binary?: boolean;
    patchLines: string[];
    startedHunks: boolean;
  } | null = null;
  const flush = () => {
    if (!current) return;
    const path = current.newPath ?? current.headerPath ?? current.oldPath;
    if (!path) {
      current = null;
      return;
    }
    const status =
      current.status ??
      (current.added
        ? "added"
        : current.deleted
          ? "removed"
          : current.previousPath
            ? "renamed"
            : "modified");
    entries.push({
      path,
      patch:
        current.binary || current.patchLines.length === 0 ? null : current.patchLines.join("\n"),
      status,
      ...(current.previousPath ? { previousPath: current.previousPath } : {}),
    });
    current = null;
  };
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flush();
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      current = {
        headerPath: match?.[2],
        patchLines: [],
        startedHunks: false,
      };
      continue;
    }
    if (!current) continue;
    if (current.startedHunks) {
      current.patchLines.push(line);
      continue;
    }
    if (line.startsWith("new file mode")) {
      current.added = true;
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      current.deleted = true;
      continue;
    }
    if (line.startsWith("rename from ")) {
      current.previousPath = line.slice("rename from ".length).trim();
      current.status = "renamed";
      continue;
    }
    if (line.startsWith("rename to ")) {
      current.newPath = line.slice("rename to ".length).trim();
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      current.binary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const value = line.slice(4).trim();
      if (value !== "/dev/null") current.oldPath = value.replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const value = line.slice(4).trim();
      if (value !== "/dev/null") current.newPath = value.replace(/^b\//, "");
      continue;
    }
    if (line.startsWith("@@ ")) {
      current.startedHunks = true;
      current.patchLines.push(line);
      continue;
    }
  }
  flush();
  return entries;
}

export type LocalGitScmOptions = {
  cwd: string;
  staged?: boolean;
  baseRef?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  exec?: GitExec;
};

function safeLocalPath(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 1_000 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(value) &&
    !value.split("/").some((part) => part === ".." || part === ".")
  );
}

const maxRepoFileBytes = 256_000;
const maxHunkExpansionFiles = 8;
const maxHunkExpansionBytes = 24_000;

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

/** Byte-bounded LRU: evicts least recently used entries when over capacity. */
export class ByteBoundedLruCache {
  private readonly entries = new Map<string, string>();
  private bytes = 0;
  private readonly maxBytes: number;
  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  get(key: string): string | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    const previous = this.entries.get(key);
    if (previous !== undefined) {
      this.bytes -= Buffer.byteLength(previous, "utf8");
      this.entries.delete(key);
    }
    const size = Buffer.byteLength(value, "utf8");
    if (size > this.maxBytes) return;
    this.entries.set(key, value);
    this.bytes += size;
    while (this.bytes > this.maxBytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      const oldestValue = this.entries.get(oldest.value)!;
      this.entries.delete(oldest.value);
      this.bytes -= Buffer.byteLength(oldestValue, "utf8");
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Internal read outcome. The reason survives long enough for the tool gateway
 * to report a typed error instead of collapsing every failure to null.
 */
type LocalRead =
  | { ok: true; content: string }
  | { ok: false; code: "not_found" | "too_large" | "denied" | "invalid_arguments" | "internal" };

function toolError(code: RepoToolErrorCode, message: string, field?: string): RepoToolError {
  return {
    ok: false,
    code,
    message,
    retryable: false,
    ...(field ? { field } : {}),
  };
}

function abortedError(): RepoToolError {
  return toolError("aborted", "The operation was aborted.");
}

function readError(result: {
  code: "not_found" | "too_large" | "denied" | "invalid_arguments" | "internal";
}): RepoToolError {
  switch (result.code) {
    case "not_found":
      return toolError("not_found", "The requested file was not found.");
    case "too_large":
      return toolError("too_large", `The file exceeds the ${maxRepoFileBytes}-byte read limit.`);
    case "denied":
      return toolError("denied", "The path is outside the repository or is not a regular file.");
    case "invalid_arguments":
      return toolError("invalid_arguments", "The path is not repository-relative.", "path");
    default:
      return toolError("internal", "The repository could not be read.");
  }
}

/** Classifies a git failure without exposing its stderr or message text. */
function classifyGitFailure(error: unknown): "not_found" | "internal" {
  const record = error as { stderr?: unknown; message?: unknown } | null;
  const text = [
    typeof record?.stderr === "string" ? record.stderr : "",
    typeof record?.message === "string" ? record.message : "",
  ]
    .join("\n")
    .toLowerCase();
  if (
    /does not exist|not in the working tree|exists on disk, but not in|bad file|bad object|invalid object name|not a valid object name|unknown revision|ambiguous argument|bad revision/.test(
      text,
    )
  ) {
    return "not_found";
  }
  return "internal";
}

/** Exact directory boundaries: `src` matches `src/x` but never `src2/x`. */
function pathWithinPrefix(path: string, prefix: string): boolean {
  if (!prefix) return true;
  return path === prefix || path.startsWith(`${prefix}/`);
}

async function textOrNull(result: Promise<LocalRead>): Promise<string | null> {
  const read = await result;
  return read.ok ? read.content : null;
}

/** Zero-infrastructure local git SCM adapter backed by the runtime Snapshot contract. */
export function createLocalGitScmGateway(options: LocalGitScmOptions): ScmGateway {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const root = resolve(options.cwd);
  const git: GitExec =
    options.exec ??
    (async (args, cwd, signal) => {
      const { stdout } = await execFileAsync("git", args, {
        cwd,
        maxBuffer: 12 * 1024 * 1024,
        ...(signal ? { signal } : {}),
      });
      return stdout;
    });
  let snapshotCache: Snapshot | undefined;
  const pinnedContentCache = new ByteBoundedLruCache(TOOL_LIMITS.maxLocalSnapshotCacheBytes);

  async function gitEntryMode(
    ref: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    try {
      const listing =
        ref === ""
          ? await git(["--literal-pathspecs", "ls-files", "-s", "-z", "--", path], root, signal)
          : await git(["--literal-pathspecs", "ls-tree", "-r", "-z", ref, "--", path], root, signal);
      const entry = listing.split("\0").find(Boolean)?.trimStart();
      return entry?.split(/\s+/)[0];
    } catch {
      return undefined;
    }
  }

  async function readGitFile(
    ref: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<LocalRead> {
    if (!safeLocalPath(path)) return { ok: false, code: "invalid_arguments" };
    const objectRef = `${ref}:${path}`;
    // Only immutable object IDs are cached; HEAD and the index can move.
    const cacheKey = objectRef;
    const immutableRef = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(ref);
    if (immutableRef) {
      const cached = pinnedContentCache.get(cacheKey);
      if (cached !== undefined) return { ok: true, content: cached };
    }
    try {
      const mode = await gitEntryMode(ref, path, signal);
      if (mode === "120000") return { ok: false, code: "denied" };
      const size = Number((await git(["cat-file", "-s", objectRef], root, signal)).trim());
      if (Number.isFinite(size) && size > maxRepoFileBytes) return { ok: false, code: "too_large" };
    } catch (error) {
      return { ok: false, code: classifyGitFailure(error) };
    }
    try {
      const content = await git(["cat-file", "blob", objectRef], root, signal);
      if (content.includes("\0")) return { ok: false, code: "too_large" };
      if (immutableRef) pinnedContentCache.set(cacheKey, content);
      return { ok: true, content };
    } catch (error) {
      return { ok: false, code: classifyGitFailure(error) };
    }
  }

  async function readBaseFile(
    baseSha: string,
    ref: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<LocalRead> {
    if (!safeLocalPath(path)) return { ok: false, code: "invalid_arguments" };
    if (options.baseRef || options.staged)
      return readGitFile(baseSha === "WORKTREE" ? ref : baseSha, path, signal);
    return readGitFile("HEAD", path, signal);
  }

  let tracked = new Set<string>();
  let headRef = "";
  let repositoryRoot: string | undefined;
  async function readHeadFile(path: string, signal?: AbortSignal): Promise<LocalRead> {
    if (!safeLocalPath(path)) return { ok: false, code: "invalid_arguments" };
    if (!tracked.has(path)) return { ok: false, code: "not_found" };
    if (options.staged || options.baseRef) return readGitFile(headRef, path, signal);
    try {
      repositoryRoot ??= await realpath(root);
      const file = await realpath(join(root, path));
      if (!safeLocalPath(relative(repositoryRoot, file))) return { ok: false, code: "denied" };
      const info = await stat(file);
      if (!info.isFile()) return { ok: false, code: "not_found" };
      if (info.size > maxRepoFileBytes) return { ok: false, code: "too_large" };
      const content = await readFile(file, "utf8");
      if (content.includes("\0")) return { ok: false, code: "too_large" };
      return { ok: true, content };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT") return { ok: false, code: "not_found" };
      if (code === "EACCES" || code === "EPERM") return { ok: false, code: "denied" };
      return { ok: false, code: "internal" };
    }
  }

  async function buildSnapshot(): Promise<Snapshot> {
    if (snapshotCache) return snapshotCache;
    let baseSha = emptyTreeSha;
    let headSha = "WORKTREE";
    let diffArgs: string[];
    if (options.staged) {
      try {
        baseSha = (await git(["rev-parse", "--verify", "HEAD"], root)).trim() || emptyTreeSha;
      } catch {
        baseSha = emptyTreeSha;
      }
      headSha = "STAGED";
      diffArgs = ["diff", "--cached", "--no-color", "--unified=3", "--find-renames"];
    } else if (options.baseRef) {
      baseSha = (
        await git(
          ["rev-parse", "--verify", "--end-of-options", options.baseRef + "^{commit}"],
          root,
        )
      ).trim();
      headSha = (await git(["rev-parse", "HEAD"], root)).trim();
      diffArgs = ["diff", "--no-color", "--unified=3", "--find-renames", `${baseSha}...${headSha}`];
    } else {
      baseSha =
        (await git(["rev-parse", "--verify", "HEAD"], root).catch(() => emptyTreeSha)).trim() ||
        emptyTreeSha;
      headSha = "WORKTREE";
      diffArgs = ["diff", "--no-color", "--unified=3", "--find-renames", "HEAD"];
    }
    headRef = options.staged ? "" : headSha;
    tracked = new Set(
      (
        await git(
          options.baseRef ? ["ls-tree", "-r", "-rz", "--name-only", headSha] : ["ls-files", "-z"],
          root,
        )
      )
        .split("\0")
        .filter(safeLocalPath),
    );
    let headBranch: string | null = null;
    try {
      headBranch = (await git(["symbolic-ref", "--short", "-q", "HEAD"], root)).trim() || null;
    } catch {
      headBranch = null;
    }
    let title = "Local review";
    try {
      const subject = (await git(["log", "-1", "--format=%s"], root)).trim();
      if (subject) title = subject.slice(0, 300);
    } catch {
      // Unborn branch: keep generic title.
    }

    const policyText =
      (await textOrNull(readBaseFile(baseSha, options.baseRef ?? "HEAD", ".strivon.yml"))) ??
      (await textOrNull(readBaseFile(baseSha, options.baseRef ?? "HEAD", ".strivon.yaml")));
    const repoPolicy = policyText ? parseRepoPolicyYaml(policyText) : { ...DEFAULT_REPO_POLICY };

    const diffText = await git(
      ["-c", "core.quotePath=false", ...diffArgs, "--no-ext-diff", "--no-textconv", "--"],
      root,
    );
    const entries = parseUnifiedDiff(diffText);
    const files: SnapshotFile[] = [];
    const skippedFiles: SkippedFile[] = [];
    for (const entry of entries) {
      if (!safeLocalPath(entry.path)) {
        skippedFiles.push({ path: entry.path, reason: "invalid path" });
        continue;
      }
      const ignoreReason = classifyIgnoredPath(entry.path, repoPolicy.ignorePatterns);
      if (ignoreReason) {
        skippedFiles.push({ path: entry.path, reason: ignoreReason });
        continue;
      }
      if (entry.patch === null) {
        skippedFiles.push({
          path: entry.path,
          reason: "binary or patch omitted",
        });
        continue;
      }
      const hunks = parsePatchHunks(entry.patch);
      files.push({
        path: entry.path,
        patch: entry.patch,
        changedLines: hunks.changedLines,
        hunkRightLines: hunks.hunkRightLines,
        ...(entry.status ? { status: entry.status } : {}),
        ...(entry.previousPath ? { previousPath: entry.previousPath } : {}),
      });
    }
    const allFiles = prioritizeFiles(files);
    const expansionCandidates = allFiles
      .filter(
        (file) =>
          file.status !== "removed" &&
          isExpandableCodeFile(file.path) &&
          hasExpandableHunk(file.patch),
      )
      .slice(0, maxHunkExpansionFiles);
    let expandedBytesUsed = 0;
    for (const file of expansionCandidates) {
      if (expandedBytesUsed >= maxHunkExpansionBytes) break;
      const content = await textOrNull(readHeadFile(file.path));
      if (!content) continue;
      const hunks = expandPatchHunks(file.patch, content, {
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
    let trustedInstructions = "";
    for (const path of BASE_INSTRUCTION_FILES) {
      const content = await textOrNull(readBaseFile(baseSha, options.baseRef ?? "HEAD", path));
      if (content?.trim()) {
        trustedInstructions += `\n[${path}]\n${content.slice(0, 8_000)}`;
      }
    }
    let ruleBudget = 6_000;
    for (const { dir, extensions } of SCOPED_RULE_DIRS) {
      if (ruleBudget <= 0) break;
      try {
        const entriesFs = (await git(["ls-tree", "--name-only", `${baseSha}:${dir}`], root)).split(
          "\n",
        );
        const matching = entriesFs
          .filter((name) => extensions.some((ext) => name.toLowerCase().endsWith(ext)))
          .slice(0, 20);
        for (const name of matching) {
          if (ruleBudget <= 0) break;
          const content = await textOrNull(readGitFile(baseSha, `${dir}/${name}`));
          if (!content?.trim()) continue;
          const rule = parseRuleMarkdown(`${dir}/${name}`, content);
          if (
            !ruleAppliesToPaths(
              rule,
              allFiles.map((file) => file.path),
            )
          )
            continue;
          const clipped = rule.body.slice(0, ruleBudget);
          ruleBudget -= clipped.length;
          trustedInstructions += `\n[${rule.path}]\n${clipped}`;
        }
      } catch {
        // Directory not present on base branch.
      }
    }
    if (repoPolicy.extraInstructions) {
      trustedInstructions += `\n[.strivon.yml]\n${repoPolicy.extraInstructions}`;
    }

    let baseTracked: Set<string> | undefined;
    async function trackedAtBase(): Promise<Set<string>> {
      if (baseTracked) return baseTracked;
      if (baseSha === emptyTreeSha) {
        baseTracked = new Set();
        return baseTracked;
      }
      const listing = await git(["ls-tree", "-r", "-rz", "--name-only", baseSha], root);
      baseTracked = new Set(listing.split("\0").filter(safeLocalPath));
      return baseTracked;
    }
    const headSnapshotRef = (): string =>
      options.staged ? "STAGED" : options.baseRef ? headSha : "WORKTREE";
    const baseSnapshotRef = (): string => baseSha;

    const diffHash = createHash("sha256").update(diffText, "utf8").digest("hex").slice(0, 16);
    const snapshotContentId = options.staged
      ? `staged:${baseSha}:${diffHash}`
      : options.baseRef
        ? `commit:${headSha}`
        : `worktree:${baseSha}:${diffHash}`;

    const snapshot: Snapshot = {
      headSha,
      baseSha,
      snapshotContentId,
      headBranch,
      title,
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: allFiles,
      partial: false,
      trustedInstructions: trustedInstructions.trim().slice(0, 41_000),
      skippedFiles,
      repoPolicy,
      repoTools: {
        async readFile(path, ref, startLine = 1, endLine, signal): Promise<RepoReadResult> {
          if (signal?.aborted) return abortedError();
          const read =
            ref === "base"
              ? await readBaseFile(baseSha, options.baseRef ?? "HEAD", path, signal)
              : await readHeadFile(path, signal);
          if (signal?.aborted) return abortedError();
          if (!read.ok) return readError(read);
          const window = windowLines(read.content, startLine, endLine);
          if (window.beyondEof) {
            return toolError(
              "not_found",
              "The requested start line is past the end of the file.",
              "startLine",
            );
          }
          const refSha = ref === "base" ? baseSnapshotRef() : headSnapshotRef();
          const clampedLines = (window as { clampedLines?: number[] }).clampedLines;
          return {
            ok: true,
            path,
            ref,
            refSha,
            snapshotId: `${ref}:${refSha}`,
            totalLines: window.totalLines,
            startLine: window.startLine,
            endLine: window.endLine,
            rows: window.rows,
            truncated: window.truncated,
            ...(clampedLines?.length ? { clampedLines } : {}),
          };
        },
        async searchCode(query, pathPrefix, signal): Promise<RepoSearchResult> {
          if (signal?.aborted) return abortedError();
          const terms = query
            .trim()
            .toLowerCase()
            .split(/[^a-z0-9_$]+/)
            .filter((term) => term.length >= 2);
          if (terms.length === 0) {
            return toolError("invalid_arguments", "Query must contain a searchable term.", "query");
          }
          const prefix = (pathPrefix ?? "").trim().replace(/^\/+|\/+$/g, "");
          if (prefix && !safeLocalPath(prefix)) {
            return toolError(
              "invalid_arguments",
              "Path prefix is not repository-relative.",
              "pathPrefix",
            );
          }
          const maxResults = 10;
          const candidates = [...tracked].filter((path) => pathWithinPrefix(path, prefix));
          const filesToScan = candidates.slice(0, TOOL_LIMITS.maxLocalSearchPaths);
          // Any cap or unreadable source means coverage is partial; a fully
          // scanned zero-match result is a confirmed empty scan.
          let capped = candidates.length > filesToScan.length;
          let incompleteSource = false;
          let scannedBytes = 0;
          const results: { path: string; fragment: string }[] = [];
          for (const rel of filesToScan) {
            if (signal?.aborted) return abortedError();
            if (results.length >= maxResults) {
              capped = true;
              break;
            }
            if (!safeLocalPath(rel)) continue;
            const read = await readHeadFile(rel, signal);
            if (signal?.aborted) return abortedError();
            if (!read.ok) {
              incompleteSource = true;
              continue;
            }
            if (read.content.includes("\0")) continue;
            scannedBytes += Buffer.byteLength(read.content, "utf8");
            if (scannedBytes > TOOL_LIMITS.maxLocalSearchBytes) {
              capped = true;
              break;
            }
            const lines = read.content.split(/\r?\n/);
            for (let index = 0; index < lines.length; index++) {
              const lower = lines[index]!.toLowerCase();
              if (terms.some((term) => lower.includes(term))) {
                results.push({
                  path: rel,
                  fragment: `L${index + 1}: ${lines[index]!.trim().slice(0, 160)}`,
                });
                break;
              }
            }
          }
          return {
            ok: true,
            items: results,
            completeness:
              capped || incompleteSource
                ? { status: "partial", reason: capped ? "result_limit" : "source_unavailable" }
                : { status: "complete" },
          };
        },
        async listDirectory(path, ref, signal): Promise<RepoListResult> {
          if (signal?.aborted) return abortedError();
          const cleaned = path.trim().replace(/^\/+|\/+$/g, "");
          if (cleaned && !safeLocalPath(cleaned)) {
            return toolError("invalid_arguments", "Path is not repository-relative.", "path");
          }
          let paths: Set<string>;
          try {
            paths = ref === "base" ? await trackedAtBase() : tracked;
          } catch {
            return toolError("internal", "The repository tree could not be listed.");
          }
          if (signal?.aborted) return abortedError();
          if (cleaned && paths.has(cleaned)) {
            return toolError("invalid_arguments", "Path is not a directory.", "path");
          }
          const prefix = cleaned ? `${cleaned}/` : "";
          const entries = new Map<string, "dir" | "file">();
          let found = cleaned === "";
          let capped = false;
          for (const trackedPath of paths) {
            if (!safeLocalPath(trackedPath)) continue;
            if (!pathWithinPrefix(trackedPath, cleaned)) continue;
            found = true;
            if (trackedPath === cleaned) continue;
            const [name, child] = trackedPath.slice(prefix.length).split("/");
            if (!name) continue;
            const entryPath = prefix + name;
            if (!safeLocalPath(entryPath)) continue;
            if (!entries.has(name)) {
              if (entries.size >= 200) {
                capped = true;
                continue;
              }
              entries.set(name, child ? "dir" : "file");
            }
          }
          if (!found) return toolError("not_found", "The requested directory was not found.");
          const refSha = ref === "base" ? baseSnapshotRef() : headSnapshotRef();
          return {
            ok: true,
            path: cleaned,
            ref,
            refSha,
            snapshotId: `${ref}:${refSha}`,
            entries: [...entries].map(([name, type]) => ({
              name,
              path: prefix + name,
              type,
            })),
            completeness: capped
              ? { status: "partial", reason: "result_limit" }
              : { status: "complete" },
          };
        },
      },
      trace: undefined,
    };
    snapshotCache = snapshot;
    return snapshot;
  }

  return {
    async snapshot() {
      const snapshot = await buildSnapshot();
      return { ...snapshot, trace: undefined };
    },
    async canExecute() {
      return true;
    },
    async currentHead() {
      const snapshot = await buildSnapshot();
      return { headSha: snapshot.headSha, open: true, isFork: false };
    },
    async publish(run, output, marker, signal) {
      const token = env.GITHUB_TOKEN?.trim();
      const repoSlug = env.GITHUB_REPOSITORY?.trim();
      const prNumber = Number(env.GITHUB_PR_NUMBER ?? env.PR_NUMBER ?? "0");
      if (
        !token ||
        !repoSlug ||
        !/^[\w.-]+\/[\w.-]+$/.test(repoSlug) ||
        !Number.isSafeInteger(prNumber) ||
        prNumber <= 0
      ) {
        throw new AppError(
          "local_publish_unavailable",
          "Set GITHUB_TOKEN, GITHUB_REPOSITORY, and GITHUB_PR_NUMBER to post to GitHub.",
        );
      }
      const apiOrigin = resolveGithubApiOrigin(env);
      const snapshot = await buildSnapshot();
      const body = renderPrComment({
        run,
        output,
        headSha: snapshot.headSha,
        headBranch: snapshot.headBranch,
        files: snapshot.files,
        marker,
      });
      const budget = createRunBudget({ deadlineMs: 15_000, maxHttpAttempts: 4 });
      const headers = {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
      };
      const existingFingerprints = new Set<string>();
      const existingTitleKeys = new Set<string>();
      try {
        if (budget.reserveHttpAttempt()) {
          const scopedGet = budget.scoped(5_000, signal);
          try {
            const existingRes = await fetchImpl(
              `${apiOrigin}/repos/${repoSlug}/pulls/${prNumber}/comments?per_page=100`,
              { method: "GET", redirect: "error", signal: scopedGet.signal, headers },
            );
            if (existingRes.ok) {
              const existing = (await existingRes.json()) as unknown;
              if (Array.isArray(existing)) {
                for (const item of existing) {
                  if (!item || typeof item !== "object") continue;
                  const rec = item as { path?: unknown; line?: unknown; body?: unknown };
                  if (typeof rec.body !== "string") continue;
                  const fpMatch = /<!--\s*strivon:fp:([^\s>]+)\s*-->/.exec(rec.body);
                  if (fpMatch?.[1]) existingFingerprints.add(fpMatch[1]);
                  if (typeof rec.path === "string" && typeof rec.line === "number") {
                    existingTitleKeys.add(`${rec.path}\0${rec.line}\0${rec.body}`);
                  }
                }
              }
            } else {
              await existingRes.body?.cancel();
            }
          } finally {
            scopedGet.dispose();
          }
        }
      } catch {
        // Best-effort dedupe read; continue publishing if existing comments cannot be fetched.
      }
      const reviewComments = output.findings.flatMap((finding) => {
        if (
          !safeLocalPath(finding.path) ||
          !Number.isSafeInteger(finding.line) ||
          finding.line < 1
        ) {
          return [];
        }
        const fp = fingerprintFinding(finding.path, finding.body);
        if (existingFingerprints.has(fp)) return [];
        const title = finding.title?.trim();
        if (
          title &&
          [...existingTitleKeys].some((entry) => {
            const [p, l, b] = entry.split("\0");
            return p === finding.path && Number(l) === finding.line && Boolean(b?.includes(title));
          })
        ) {
          return [];
        }
        return [
          {
            path: finding.path,
            line: finding.line,
            side: "RIGHT",
            ...(typeof finding.startLine === "number" && finding.startLine < finding.line
              ? { start_line: finding.startLine, start_side: "RIGHT" }
              : {}),
            body: `${renderInlineFindingComment({
              run,
              finding,
              headBranch: snapshot.headBranch,
            })}\n<!-- strivon:fp:${fp} -->`,
          },
        ];
      });
      const postReview = async (comments: typeof reviewComments): Promise<Response> => {
        if (!budget.reserveHttpAttempt()) {
          throw new AppError("scm_rate_limit", "Local publish HTTP budget exhausted");
        }
        const scoped = budget.scoped(15_000, signal);
        try {
          return await fetchImpl(`${apiOrigin}/repos/${repoSlug}/pulls/${prNumber}/reviews`, {
            method: "POST",
            redirect: "error",
            signal: scoped.signal,
            headers,
            body: JSON.stringify({
              commit_id: snapshot.headSha,
              body,
              event: "COMMENT",
              comments,
            }),
          });
        } finally {
          scoped.dispose();
        }
      };
      let response: Response;
      try {
        response = await postReview(reviewComments);
        if (response.status === 422 && reviewComments.length > 0) {
          await response.body?.cancel();
          response = await postReview([]);
        }
      } finally {
        budget.dispose();
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new AppError("scm_request_failed", "GitHub request failed");
      }
      const raw = (await response.json()) as { id?: unknown };
      if (typeof raw.id !== "number" && typeof raw.id !== "string") {
        throw new AppError("scm_response_invalid", "GitHub returned an invalid response");
      }
      return String(raw.id);
    },
    async reconcile(): Promise<Reconciliation> {
      return { kind: "absent" };
    },
  };
}

export function renderLocalOutput(
  output: GeneratedOutput,
  options: { json?: boolean } = {},
): string {
  if (options.json) {
    return JSON.stringify(
      {
        body: output.body,
        findings: output.findings,
        annotationFindings: output.annotationFindings ?? [],
        ...(output.observations !== undefined ? { observations: output.observations } : {}),
        ...(output.verdict !== undefined ? { verdict: output.verdict } : {}),
        ...(output.executionOutcome !== undefined
          ? { executionOutcome: output.executionOutcome }
          : {}),
        partial: output.partial,
        usage: output.usage,
      },
      null,
      2,
    );
  }
  const lines: string[] = ["Strivon review", "", output.body.trim(), ""];
  const allFindings: Finding[] = allObservations(output);
  if (allFindings.length === 0) {
    lines.push("No findings.");
  } else {
    lines.push(`Findings (${allFindings.length}):`);
    for (const finding of allFindings) {
      const title = finding.title ? ` — ${finding.title}` : "";
      lines.push(
        `- [${finding.severity}] ${finding.path}:${finding.line}${title}\n  ${finding.body.replace(/\s+/g, " ")}`,
      );
    }
  }
  if (output.partial) lines.push("", "Coverage is partial.");
  return lines.join("\n");
}
