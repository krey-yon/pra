import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import type { Run } from "../execution/contracts.ts";
import { createGithub, type Fetch } from "./github.ts";
import {
  buildCodeChunks,
  extractSymbolNames,
  formatIndexedExcerpt,
  indexRepository,
  sanitizePathPrefix,
  searchRepoCodeIndex,
  shouldIndexPath,
  type RepoIndexSource,
} from "./repo-index.ts";
import { buildSymbolImpactSummary } from "./symbol-impact.ts";

const scope = {
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
};

test("chunk builder extracts symbol names and line spans", () => {
  expect(shouldIndexPath("src/app.ts")).toBe(true);
  expect(shouldIndexPath("node_modules/pkg/index.js")).toBe(false);
  expect(shouldIndexPath("package-lock.json")).toBe(false);
  expect(shouldIndexPath("src/app.min.js")).toBe(false);
  expect(sanitizePathPrefix("src/api/")).toBe("src/api");
  expect(sanitizePathPrefix("../src")).toBe("src");
  const source = [
    "export function loadUser(id: string) {",
    "  return id;",
    "}",
    "export type User = { id: string };",
    ...Array.from({ length: 78 }, (_, index) => `const line${index} = ${index};`),
  ].join("\n");
  expect(extractSymbolNames(source)).toEqual(expect.arrayContaining(["loadUser", "User"]));
  const chunks = buildCodeChunks("src/users.ts", source, "blob-sha");
  expect(chunks).toHaveLength(2);
  expect(chunks[0]).toMatchObject({
    path: "src/users.ts",
    blobSha: "blob-sha",
    startLine: 1,
    endLine: 80,
  });
  expect(chunks[1]?.startLine).toBe(81);
});

test("formatIndexedExcerpt returns real line-numbered matches", () => {
  const content = "const a = 1;\nconst specialNeedle = 2;\nconst b = 3;";
  const excerpt = formatIndexedExcerpt(content, "specialNeedle", 10);
  expect(excerpt).toBe("L11: const specialNeedle = 2;");
});

test("searchRepoCodeIndex queries tsvector/ILIKE and formats real excerpts", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return {
        rows: [
          {
            path: "src/a.ts",
            start_line: 20,
            end_line: 40,
            content: "const other = 1;\nfunction specialNeedle() {}",
          },
        ],
        rowCount: 1,
      };
    }),
  } as unknown as Pool;
  const results = await searchRepoCodeIndex(pool, scope, "specialNeedle", "src/");
  expect(results).toEqual([{ path: "src/a.ts", fragment: "L21: function specialNeedle() {}" }]);
  expect(queries[0]?.sql).toContain("plainto_tsquery('simple',$5)");
  expect(queries[0]?.params).toEqual(["github.com", 1, "acme", "repo", "specialNeedle", "src", 10]);
});

test("indexRepository performs full and incremental indexing", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  let stateSha: string | null = null;
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.startsWith("SELECT commit_sha FROM strivon.repo_index_state")) {
        return { rows: stateSha ? [{ commit_sha: stateSha }] : [], rowCount: stateSha ? 1 : 0 };
      }
      if (sql.includes("count(DISTINCT path)")) {
        return { rows: [{ files: "1", chunks: "2" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const content = Array.from({ length: 90 }, (_, index) => `line ${index}`).join("\n");
  const source: RepoIndexSource = {
    headSha: vi.fn(async () => "head-sha"),
    tree: vi.fn(async () => [
      { path: "src/a.ts", type: "blob" },
      { path: "node_modules/x.js", type: "blob" },
      { path: "package-lock.json", type: "blob" },
    ]),
    readFile: vi.fn(async () => content),
    compare: vi.fn(async () => ({
      status: "ahead",
      files: [
        { filename: "src/a.ts", status: "modified" },
        { filename: "src/b.ts", status: "removed" },
      ],
    })),
  };
  const full = await indexRepository(pool, scope, "main", source);
  expect(full).toEqual({ commitSha: "head-sha", mode: "full", files: 1, chunks: 2 });
  const insertQueries = queries.filter((query) =>
    query.sql.includes("INSERT INTO strivon.repo_code_chunk"),
  );
  expect(insertQueries).toHaveLength(2);
  expect(source.tree).toHaveBeenCalledTimes(1);

  stateSha = "old-sha";
  queries.length = 0;
  const incremental = await indexRepository(pool, scope, "main", source);
  expect(incremental.mode).toBe("incremental");
  expect(source.compare).toHaveBeenCalledWith("old-sha", "head-sha", undefined);
  expect(source.tree).toHaveBeenCalledTimes(1);
  expect(
    queries.some(
      (query) =>
        query.sql.includes("DELETE FROM strivon.repo_code_chunk") &&
        query.params.at(-1) === "src/b.ts",
    ),
  ).toBe(true);
  expect(
    queries.filter((query) => query.sql.includes("INSERT INTO strivon.repo_code_chunk")),
  ).toHaveLength(2);
});

test("snapshot repo search overlays fresh head patches over indexed results", async () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const config = {
    appId: "123",
    privateKey: key,
    searchRepositoryCode: vi.fn(async () => [
      { path: "src/fresh.ts", fragment: "L99: stale indexed line" },
    ]),
  };
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const path = String(url).slice("https://api.github.com".length);
    let value: unknown;
    if (path === "/app") value = { id: 123, slug: "fixture-agent" };
    else if (path.endsWith("/access_tokens"))
      value = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    else if (path.includes("/files?"))
      value = [
        {
          filename: "src/fresh.ts",
          patch: "@@ -1,2 +1,4 @@\n context\n+const specialNeedle = 1;\n more\n+const other = 2;",
        },
      ];
    else if (path.includes("/contents/")) value = new Response("", { status: 404 });
    else
      value = {
        number: 2,
        head: { sha: "head", repo: { id: 10 } },
        base: { sha: "base", repo: { id: 10 } },
        title: "Change",
        body: "",
        state: "open",
        draft: false,
        changed_files: 1,
      };
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 2,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const gateway = createGithub(config, fetcher as Fetch);
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  const results = await snapshot.repoTools!.searchCode("specialNeedle");
  expect(results.ok).toBe(true);
  if (!results.ok) throw new Error("expected the repository search to succeed");
  const fresh = results.items[0];
  expect(fresh).toMatchObject({ path: "src/fresh.ts" });
  expect(fresh?.fragment).toContain("L2:");
  expect(fresh?.fragment).toContain("specialNeedle");
  expect(fresh?.fragment).not.toContain("stale indexed line");
});

test("symbol impact verification paginates beyond the first 220 lines", async () => {
  const readFile = vi.fn(async (_path: string, _ref: "head" | "base", startLine = 1) => {
    if (startLine >= 261) {
      return {
        ok: true as const,
        path: "src/caller.ts",
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: 400,
        startLine: 261,
        endLine: 400,
        rows: [{ line: 261, text: "export const used = deepCaller();" }],
        truncated: false,
      };
    }
    return {
      ok: true as const,
      path: "src/caller.ts",
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 400,
      startLine: 1,
      endLine: 260,
      rows: Array.from({ length: 260 }, (_, index) => ({
        line: index + 1,
        text: `const filler${index} = ${index};`,
      })),
      truncated: true,
    };
  });
  const summary = await buildSymbolImpactSummary({
    files: [
      {
        path: "src/defs.ts",
        patch: "@@ -1 +1 @@\n+export function deepCaller() {}",
        changedLines: [1],
      },
    ],
    repoTools: {
      readFile,
      searchCode: vi.fn(async () => ({
        ok: true as const,
        items: [{ path: "src/caller.ts", fragment: "matched repository index" }],
        completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
      })),
      listDirectory: vi.fn(async () => ({
        ok: true as const,
        path: "",
        ref: "head" as const,
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        entries: [],
        completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
      })),
    },
    signal: AbortSignal.timeout(2_000),
  });
  expect(readFile).toHaveBeenCalledWith("src/caller.ts", "head", 261, 520, expect.any(AbortSignal));
  expect(summary).toContain("deepCaller");
  expect(summary).toContain("src/caller.ts:261");
});

test("extractSymbolNames uses code-graph across languages and caps deduped results at 60", () => {
  const pySource = [
    "# def ignored_comment(): pass",
    '"""',
    "def ignored_docstring(): pass",
    '"""',
    "class Worker:",
    "    async def process(self):",
    "        return 1",
    "def helper():",
    "    return 2",
  ].join("\n");
  const pySymbols = extractSymbolNames(pySource, "src/worker.py");
  expect(pySymbols).toEqual(expect.arrayContaining(["Worker", "process", "helper"]));
  expect(pySymbols).not.toContain("ignored_comment");
  expect(pySymbols).not.toContain("ignored_docstring");

  const manyFunctions = Array.from(
    { length: 75 },
    (_, index) => `export function fn${index}() { return ${index}; }`,
  ).join("\n");
  const capped = extractSymbolNames(manyFunctions, "src/many.ts");
  expect(capped).toHaveLength(60);
  expect(new Set(capped).size).toBe(60);
});
