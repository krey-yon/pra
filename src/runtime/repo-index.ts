import type { Pool } from "pg";
import { extractCodeGraph, tokenizeCode } from "./code-graph.ts";

export type RepoScope = {
  sourceHost: string;
  installationId: number;
  owner: string;
  repository: string;
};

export type RepoIndexSource = {
  headSha(branch: string, signal?: AbortSignal): Promise<string>;
  tree(sha: string, signal?: AbortSignal): Promise<{ path: string; type: string; sha?: string }[]>;
  readFile(path: string, sha: string, signal?: AbortSignal): Promise<string | null>;
  compare(
    base: string,
    head: string,
    signal?: AbortSignal,
  ): Promise<{ status: string; files: { filename: string; status?: string }[] }>;
};

export type CodeChunk = {
  path: string;
  blobSha: string;
  symbolNames: string[];
  startLine: number;
  endLine: number;
  content: string;
};

const indexableExtensions = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".cs",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".swift",
  ".scala",
  ".sql",
  ".sh",
  ".md",
]);

export function shouldIndexPath(path: string): boolean {
  const lower = path.toLowerCase();
  if (!path || path.length > 800 || path.startsWith("/") || path.includes("\\")) return false;
  if (path.split("/").some((part) => part === ".." || part === "." || part === "node_modules")) {
    return false;
  }
  const base = lower.split("/").pop() ?? lower;
  if (
    base.endsWith(".min.js") ||
    base.endsWith(".min.css") ||
    base.endsWith(".map") ||
    base.endsWith(".d.ts") ||
    base.endsWith(".snap") ||
    base.endsWith("lock.json") ||
    base.endsWith("lock.yaml") ||
    base === "yarn.lock" ||
    base.endsWith(".lock")
  ) {
    return false;
  }
  const dot = base.lastIndexOf(".");
  return dot !== -1 && indexableExtensions.has(base.slice(dot));
}

export function extractSymbolNames(content: string, path?: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    if (!name || seen.has(name) || names.length >= 60) return;
    seen.add(name);
    names.push(name);
  };

  for (const sym of extractCodeGraph(path ?? "file.ts", content).symbols) {
    add(sym.name);
    if (names.length >= 60) return names;
  }

  const patterns = [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]{1,60})\b/,
    /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{1,60})\b/,
    /^\s*(?:export\s+)?(?:type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]{1,60})\b/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]{1,60})\s*=/,
    /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]{1,60})\b/,
    /^\s*class\s+([A-Za-z_][A-Za-z0-9_]{1,60})\b/,
    /^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]{1,60})\b/,
    /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{1,60})\b/,
    /^\s*(?:public|private|protected|static|async|\s)*([A-Za-z_$][A-Za-z0-9_$]{2,60})\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/,
  ];
  const activeLines = new Set(tokenizeCode(content, path).map((token) => token.line));
  const rawLines = content.split("\n");
  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    if (!activeLines.has(lineIdx + 1)) continue;
    const rawLine = rawLines[lineIdx]!;
    const line = rawLine.trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) continue;
    for (const pattern of patterns) {
      const match = pattern.exec(rawLine);
      const name = match?.[1];
      if (name && !["if", "for", "while", "switch", "catch", "return"].includes(name)) {
        add(name);
        break;
      }
    }
    if (names.length >= 60) break;
  }
  return names;
}

export function buildCodeChunks(
  path: string,
  content: string,
  blobSha: string,
  chunkLines = 80,
): CodeChunk[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (content.length === 0) return [];
  const chunks: CodeChunk[] = [];
  for (let start = 0; start < lines.length; start += chunkLines) {
    const slice = lines.slice(start, start + chunkLines);
    if (slice.every((line) => line.trim().length === 0)) continue;
    const text = slice.join("\n");
    chunks.push({
      path,
      blobSha,
      symbolNames: extractSymbolNames(text, path),
      startLine: start + 1,
      endLine: start + slice.length,
      content: text,
    });
  }
  return chunks;
}

/** Formats real line-numbered excerpts around query token matches in indexed chunk content. */
export function formatIndexedExcerpt(
  content: string,
  query: string,
  baseLine = 1,
  maxExcerpts = 3,
): string {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_$]+/)
    .filter((token) => token.length >= 2);
  const lines = content.split("\n");
  const matches: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const lower = lines[index]!.toLowerCase();
    if (tokens.length === 0 || tokens.some((token) => lower.includes(token))) {
      matches.push(`L${baseLine + index}: ${lines[index]!.trim().slice(0, 180)}`);
      if (matches.length >= maxExcerpts) break;
    }
  }
  if (matches.length === 0 && lines[0]) {
    return `L${baseLine}: ${lines[0].trim().slice(0, 180)}`;
  }
  return matches.join(" | ");
}

export function sanitizePathPrefix(pathPrefix?: string): string {
  if (!pathPrefix) return "";
  return pathPrefix
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter((part) => part && part !== "." && part !== ".." && !part.includes("\\"))
    .join("/")
    .replace(/[%_]/g, "")
    .slice(0, 400);
}

export async function searchRepoCodeIndex(
  pool: Pool,
  scope: RepoScope,
  query: string,
  pathPrefix?: string,
  limit = 10,
): Promise<{ path: string; fragment: string }[]> {
  const clean = query.trim().slice(0, 120);
  if (!clean) return [];
  const prefix = sanitizePathPrefix(pathPrefix);
  const safeLimit = Math.min(25, Math.max(1, Math.floor(limit)));
  const result = await pool.query<{
    path: string;
    start_line: number;
    end_line: number;
    content: string;
  }>(
    `SELECT path,start_line,end_line,content
     FROM strivon.repo_code_chunk
     WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
       AND ($6='' OR path LIKE $6 || '%')
       AND (tsv @@ plainto_tsquery('simple',$5) OR content ILIKE '%' || $5 || '%')
     ORDER BY ts_rank(tsv, plainto_tsquery('simple',$5)) DESC, path ASC, start_line ASC
     LIMIT $7`,
    [
      scope.sourceHost,
      scope.installationId,
      scope.owner,
      scope.repository,
      clean,
      prefix,
      safeLimit,
    ],
  );
  return result.rows.map((row) => ({
    path: row.path,
    fragment: formatIndexedExcerpt(row.content, clean, row.start_line),
  }));
}

export async function indexRepository(
  pool: Pool,
  scope: RepoScope,
  defaultBranch: string,
  source: RepoIndexSource,
  options: { maxFiles?: number; signal?: AbortSignal } = {},
): Promise<{
  commitSha: string;
  mode: "full" | "incremental";
  files: number;
  chunks: number;
}> {
  const maxFiles = Math.min(2000, Math.max(1, options.maxFiles ?? 400));
  const signal = options.signal;
  const head = await source.headSha(defaultBranch, signal);
  const scopeArgs = [scope.sourceHost, scope.installationId, scope.owner, scope.repository];
  const previous = await pool.query<{ commit_sha: string | null }>(
    `SELECT commit_sha FROM strivon.repo_index_state
     WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4`,
    scopeArgs,
  );
  const previousSha = previous.rows[0]?.commit_sha ?? null;
  let mode: "full" | "incremental" = "full";
  let changedPaths: string[] | null = null;
  let removedPaths = new Set<string>();
  if (previousSha && previousSha !== head) {
    try {
      const comparison = await source.compare(previousSha, head, signal);
      if (comparison.status !== "diverged") {
        mode = "incremental";
        changedPaths = comparison.files
          .filter((file) => file.status !== "removed")
          .map((file) => file.filename)
          .filter((path) => shouldIndexPath(path));
        removedPaths = new Set(
          comparison.files.filter((file) => file.status === "removed").map((file) => file.filename),
        );
      }
    } catch {
      mode = "full";
    }
  }

  await pool.query(
    `INSERT INTO strivon.repo_index_state(source_host,installation_id,owner,repository,status,updated_at)
     VALUES($1,$2,$3,$4,'indexing',clock_timestamp())
     ON CONFLICT (source_host,installation_id,owner,repository)
     DO UPDATE SET status='indexing',updated_at=clock_timestamp()`,
    scopeArgs,
  );

  let paths: string[] = [];
  if (mode === "incremental" && changedPaths) {
    paths = changedPaths.slice(0, maxFiles);
    for (const removed of removedPaths) {
      await pool.query(
        `DELETE FROM strivon.repo_code_chunk
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND path=$5`,
        [...scopeArgs, removed],
      );
    }
    for (const path of paths) {
      await pool.query(
        `DELETE FROM strivon.repo_code_chunk
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND path=$5`,
        [...scopeArgs, path],
      );
    }
  } else {
    const tree = await source.tree(head, signal);
    paths = tree
      .filter((entry) => entry.type === "blob" && shouldIndexPath(entry.path))
      .map((entry) => entry.path)
      .slice(0, maxFiles);
    await pool.query(
      `DELETE FROM strivon.repo_code_chunk
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4`,
      scopeArgs,
    );
  }

  let chunkCount = 0;
  let fileCount = 0;
  for (const path of paths) {
    if (signal?.aborted)
      throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
    const content = await source.readFile(path, head, signal).catch(() => null);
    if (content === null || content.includes("\0")) continue;
    const chunks = buildCodeChunks(path, content.slice(0, 1_500_000), head);
    fileCount++;
    for (const chunk of chunks) {
      await pool.query(
        `INSERT INTO strivon.repo_code_chunk
         (source_host,installation_id,owner,repository,path,blob_sha,symbol_names,start_line,end_line,content)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          ...scopeArgs,
          chunk.path,
          chunk.blobSha,
          chunk.symbolNames,
          chunk.startLine,
          chunk.endLine,
          chunk.content,
        ],
      );
      chunkCount++;
    }
  }

  const total = await pool.query<{ files: string; chunks: string }>(
    `SELECT count(DISTINCT path)::text AS files,count(*)::text AS chunks
     FROM strivon.repo_code_chunk
     WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4`,
    scopeArgs,
  );
  const indexedFiles = Number(total.rows[0]?.files ?? fileCount);
  const indexedChunks = Number(total.rows[0]?.chunks ?? chunkCount);
  await pool.query(
    `UPDATE strivon.repo_index_state SET commit_sha=$5,status='ready',file_count=$6,chunk_count=$7,
       last_error_code=NULL,indexed_at=clock_timestamp(),updated_at=clock_timestamp()
     WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4`,
    [...scopeArgs, head, indexedFiles, indexedChunks],
  );
  return {
    commitSha: head,
    mode,
    files: mode === "incremental" ? fileCount : indexedFiles,
    chunks: indexedChunks,
  };
}
