import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { AppError } from "../errors/app-error.ts";
import type {
  Finding,
  GeneratedOutput,
  Reconciliation,
  ScmGateway,
  SkippedFile,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { classifyIgnoredPath, parsePatchHunks, prioritizeFiles } from "../runtime/diff-context.ts";
import { DEFAULT_REPO_POLICY, parseRepoPolicyYaml } from "../runtime/repo-policy.ts";
import { parseRuleMarkdown, ruleAppliesToPaths } from "../runtime/rules.ts";
import { renderInlineFindingComment, renderPrComment } from "../runtime/comment-renderer.ts";

const execFileAsync = promisify(execFile);
const emptyTreeSha = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export type GitExec = (args: string[], cwd: string) => Promise<string>;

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
    !value.split("/").some((part) => part === ".." || part === ".")
  );
}

function numberedLines(content: string, startLine = 1, endLine?: number) {
  const all = content.split(/\r?\n/);
  const totalLines = all.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(startLine)));
  const maxSpan = 260;
  const rawEnd = endLine ? Math.floor(endLine) : start + maxSpan - 1;
  const end = Math.max(start, Math.min(totalLines, start + maxSpan - 1, rawEnd));
  return {
    totalLines,
    content: all
      .slice(start - 1, end)
      .map((line, index) => `${String(start + index).padStart(4)} | ${line}`)
      .join("\n"),
  };
}

/** Zero-infrastructure local git SCM adapter backed by the runtime Snapshot contract. */
export function createLocalGitScmGateway(options: LocalGitScmOptions): ScmGateway {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const root = resolve(options.cwd);
  const git: GitExec =
    options.exec ??
    (async (args, cwd) => {
      const { stdout } = await execFileAsync("git", args, {
        cwd,
        maxBuffer: 12 * 1024 * 1024,
      });
      return stdout;
    });
  let snapshotCache: Snapshot | undefined;

  async function readGitFile(ref: string, path: string): Promise<string | null> {
    if (!safeLocalPath(path)) return null;
    try {
      return await git(["show", `${ref}:${path}`], root);
    } catch {
      return null;
    }
  }

  async function readBaseFile(baseSha: string, ref: string, path: string): Promise<string | null> {
    if (!safeLocalPath(path)) return null;
    if (options.baseRef || options.staged)
      return readGitFile(baseSha === "WORKTREE" ? ref : baseSha, path);
    return readGitFile("HEAD", path);
  }

  let tracked = new Set<string>();
  let headRef = "";
  async function readHeadFile(path: string): Promise<string | null> {
    if (!safeLocalPath(path)) return null;
    if (!tracked.has(path)) return null;
    if (options.staged || options.baseRef) return readGitFile(headRef, path);
    try {
      const file = await realpath(join(root, path));
      if (!safeLocalPath(relative(await realpath(root), file)) || (await stat(file)).size > 256000)
        return null;
      const content = await readFile(file, "utf8");
      return content;
    } catch {
      return null;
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
          options.baseRef ? ["ls-tree", "-rz", "--name-only", headSha] : ["ls-files", "-z"],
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
      (await readBaseFile(baseSha, options.baseRef ?? "HEAD", ".strivon.yml").catch(() => null)) ??
      (await readBaseFile(baseSha, options.baseRef ?? "HEAD", ".strivon.yaml").catch(() => null));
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
        skippedFiles.push({ path: entry.path, reason: "binary or patch omitted" });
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
    let trustedInstructions = "";
    const pathsToRead = ["AGENTS.md", "CLAUDE.md", ".strivon/rules.md"];
    for (const path of pathsToRead) {
      const content = await readBaseFile(baseSha, options.baseRef ?? "HEAD", path).catch(
        () => null,
      );
      if (content?.trim()) {
        trustedInstructions += `\n[${path}]\n${content.slice(0, 8_000)}`;
      }
    }
    try {
      const entriesFs = (
        await git(["ls-tree", "--name-only", baseSha + ":.strivon/rules"], root)
      ).split("\n");
      let budget = 6_000;
      for (const name of entriesFs.filter((n) => n.endsWith(".md")).slice(0, 20)) {
        if (budget <= 0) break;
        const content = await readGitFile(baseSha, ".strivon/rules/" + name);
        if (!content?.trim()) continue;
        const rule = parseRuleMarkdown(`.strivon/rules/${name}`, content);
        if (
          !ruleAppliesToPaths(
            rule,
            allFiles.map((file) => file.path),
          )
        )
          continue;
        const clipped = rule.body.slice(0, budget);
        budget -= clipped.length;
        trustedInstructions += `\n[${rule.path}]\n${clipped}`;
      }
    } catch {
      // No local rules directory.
    }
    if (repoPolicy.extraInstructions) {
      trustedInstructions += `\n[.strivon.yml]\n${repoPolicy.extraInstructions}`;
    }

    const snapshot: Snapshot = {
      headSha,
      baseSha,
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
        async readFile(path, ref, startLine = 1, endLine) {
          const content =
            ref === "base"
              ? await readBaseFile(baseSha, options.baseRef ?? "HEAD", path)
              : await readHeadFile(path);
          if (content === null) return null;
          return { path, ref, ...numberedLines(content, startLine, endLine) };
        },
        async searchCode(query, pathPrefix) {
          const terms = query
            .trim()
            .toLowerCase()
            .split(/[^a-z0-9_$]+/)
            .filter((term) => term.length >= 2);
          if (terms.length === 0) return [];
          const results: { path: string; fragment: string }[] = [];
          const filesToScan = [...tracked]
            .filter((path) => path.startsWith(pathPrefix ?? ""))
            .slice(0, 600);
          for (const rel of filesToScan) {
            if (results.length >= 10) break;
            const content = await readHeadFile(rel);
            if (content === null || content.includes("\0")) continue;
            const lines = content.split(/\r?\n/);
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
          return results;
        },
        async listDirectory(path) {
          const cleaned = path.trim().replace(/^\/+|\/+$/g, "");
          const prefix = cleaned ? cleaned + "/" : "";
          const entries = new Map<string, "dir" | "file">();
          for (const path of tracked) {
            if (!path.startsWith(prefix)) continue;
            const [name, child] = path.slice(prefix.length).split("/");
            if (name) entries.set(name, child ? "dir" : "file");
            if (entries.size >= 200) break;
          }
          return [...entries].map(([name, type]) => ({ name, type, path: prefix + name }));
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
      const snapshot = await buildSnapshot();
      const body = renderPrComment({
        run,
        output,
        headSha: snapshot.headSha,
        headBranch: snapshot.headBranch,
        files: snapshot.files,
        marker,
      });
      const response = await fetchImpl(
        `https://api.github.com/repos/${repoSlug}/pulls/${prNumber}/reviews`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/vnd.github+json",
            "content-type": "application/json",
            "x-github-api-version": "2022-11-28",
          },
          body: JSON.stringify({
            commit_id: snapshot.headSha,
            body,
            event: "COMMENT",
            comments: output.findings.flatMap((finding) => {
              if (
                !safeLocalPath(finding.path) ||
                !Number.isSafeInteger(finding.line) ||
                finding.line < 1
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
                  body: renderInlineFindingComment({
                    run,
                    finding,
                    headBranch: snapshot.headBranch,
                  }),
                },
              ];
            }),
          }),
        },
      );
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
        partial: output.partial,
        usage: output.usage,
      },
      null,
      2,
    );
  }
  const lines: string[] = ["Strivon review", "", output.body.trim(), ""];
  const allFindings: Finding[] = [...output.findings, ...(output.annotationFindings ?? [])];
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
