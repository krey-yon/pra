import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { extractRightLineContents } from "./diff-context.ts";
import {
  codeLineHashFromContents,
  computeFindingContentIdentity,
  findingRuleKey,
  fingerprintFinding,
  parseLearningIntent,
  PostgresAgentMemory,
} from "./memory.ts";
import { filterFindings } from "./verifier.ts";

const patch = [
  "@@ -9,3 +9,4 @@",
  " const before = 1;",
  "+const guard = checkActor(actor);",
  "+const after = 2;",
  " export function run() {}",
].join("\n");

const run: Run = {
  id: "run-1",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 5,
  command: "review",
  requestedHead: "head-2",
  headSha: "head-2",
  actor: null,
  question: null,
  dedupeKey: "d",
  status: "running",
  output: null,
  attempts: 1,
};

test("normalized target line +/-1 context produces stable content hash across whitespace", () => {
  const first = extractRightLineContents(patch);
  const whitespacePatch = patch.replace(
    "const guard = checkActor(actor);",
    "  const   guard =  checkActor(actor);  ",
  );
  const second = extractRightLineContents(whitespacePatch);
  expect(codeLineHashFromContents(first, 10)).toBe(codeLineHashFromContents(second, 10));
  expect(codeLineHashFromContents(first, 10)).not.toBe(codeLineHashFromContents(first, 11));
  expect(codeLineHashFromContents(first, 99)).toBeNull();
  expect(findingRuleKey("Security")).toBe("security");
  expect(findingRuleKey(undefined)).toBe("general");
});

test("filterFindings suppresses reworded findings by content identity and rename aliases", () => {
  const contentHash = codeLineHashFromContents(extractRightLineContents(patch), 10)!;
  const snapshot: Snapshot = {
    headSha: "head-2",
    baseSha: "base",
    title: "Rename",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      {
        path: "src/new.ts",
        previousPath: "src/old.ts",
        patch,
        changedLines: [10, 11],
        hunkRightLines: [9, 10, 11, 12],
      },
    ],
    partial: false,
    trustedInstructions: "",
    memory: {
      prFindings: [
        {
          fingerprint: "src/old.ts#legacy",
          path: "src/old.ts",
          line: 10,
          severity: "high",
          body: "Original wording that was completely rewritten",
          status: "open",
          headSha: "head-1",
          codeLineHash: contentHash,
          ruleKey: "security",
        },
      ],
      repoRules: [],
    },
    priorReviewComments: [
      {
        id: 1,
        author: "strivon[bot]",
        isBot: true,
        path: "src/old.ts",
        line: 10,
        body: "checkActor call is missing error handling for revoked actors",
      },
    ],
  };
  const reworded = {
    path: "src/new.ts",
    line: 10,
    body: "Totally different prose about authorization checks",
    severity: "high" as const,
    category: "security",
  };
  expect(fingerprintFinding(reworded.path, reworded.body)).not.toBe("src/old.ts#legacy");
  expect(filterFindings([reworded], snapshot).findings).toHaveLength(0);

  const differentCategory = filterFindings([{ ...reworded, category: "reliability" }], {
    ...snapshot,
    memory: { prFindings: [], repoRules: [] },
    priorReviewComments: [],
  }).findings;
  expect(differentCategory).toHaveLength(1);

  const renamedBotComment = filterFindings(
    [
      {
        path: "src/new.ts",
        line: 10,
        body: "checkActor call is missing error handling for revoked actors",
        severity: "high",
        category: "reliability",
      },
    ],
    { ...snapshot, memory: { prFindings: [], repoRules: [] } },
  );
  expect(renamedBotComment.findings).toHaveLength(0);
});

test("content identity resolves renamed files through previousPath", () => {
  const identity = computeFindingContentIdentity(
    { path: "src/new.ts", line: 10, category: "security" },
    [{ path: "src/new.ts", previousPath: "src/old.ts", patch }],
  );
  expect(identity).toEqual({
    codeLineHash: codeLineHashFromContents(extractRightLineContents(patch), 10),
    ruleKey: "security",
  });
});

function fakePool(rows: unknown[]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id,fingerprint")) return { rows, rowCount: rows.length };
      if (sql.includes("UPDATE strivon.pr_finding_memory")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }),
  };
  return { pool: pool as unknown as Pool, queries };
}

test("recordReview reopens a resolved finding matched by content hash after rename", async () => {
  const contentHash = codeLineHashFromContents(extractRightLineContents(patch), 10)!;
  const { pool, queries } = fakePool([
    {
      id: "row-1",
      fingerprint: "src/old.ts#legacy",
      file_path: "src/old.ts",
      line: 10,
      status: "resolved",
      body: "Old prose",
      code_line_hash: contentHash,
      rule_key: "security",
    },
  ]);
  const memory = new PostgresAgentMemory(pool);
  const result = await memory.recordReview(
    run,
    "head-2",
    [
      {
        path: "src/new.ts",
        line: 10,
        body: "Reworded description of the same security defect",
        severity: "high",
        category: "security",
      },
    ],
    [
      {
        path: "src/new.ts",
        previousPath: "src/old.ts",
        patch,
        changedLines: [10, 11],
        hunkRightLines: [9, 10, 11, 12],
      },
    ],
  );
  expect(result.resolvedCount).toBe(0);
  expect(queries.some((q) => q.sql.includes("INSERT INTO strivon.pr_finding_memory"))).toBe(false);
  const update = queries.find((q) => q.sql.includes("SET run_id=$2"));
  expect(update?.params[0]).toBe("row-1");
  expect(update?.params[2]).toBe("src/new.ts");
  expect(update?.sql).toContain(
    "status=CASE WHEN status IN ('dismissed', 'false_positive', 'wontfix') THEN status ELSE 'open' END",
  );
});

test("recordReview resolves an open finding after rename when flagged content disappears", async () => {
  const staleHash = "0".repeat(24);
  const { pool, queries } = fakePool([
    {
      id: "row-2",
      fingerprint: "src/old.ts#stale",
      file_path: "src/old.ts",
      line: 40,
      status: "open",
      body: "Old bug",
      code_line_hash: staleHash,
      rule_key: "reliability",
    },
  ]);
  const memory = new PostgresAgentMemory(pool);
  const result = await memory.recordReview(
    run,
    "head-2",
    [],
    [
      {
        path: "src/new.ts",
        previousPath: "src/old.ts",
        patch,
        changedLines: [10, 11],
        hunkRightLines: [9, 10, 11, 12],
      },
    ],
  );
  expect(result.resolvedCount).toBe(1);
  const resolved = queries.find((q) => q.sql.includes("SET status='resolved'"));
  expect(resolved?.params[5]).toBe("src/old.ts#stale");
});

test("linkFindingThread stores GitHub comment/thread ids and syncReviewThread mirrors human state", async () => {
  const { pool, queries } = fakePool([]);
  const memory = new PostgresAgentMemory(pool);
  await memory.linkFindingThread(run, "src/new.ts", 10, "555", "PRRT_1");
  expect(queries[0]?.sql).toContain("external_comment_id=COALESCE($8");
  expect(queries[0]?.params.slice(5, 9)).toEqual(["src/new.ts", 10, "555", "PRRT_1"]);

  const ignored = await memory.syncReviewThread({
    action: "resolved",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 5,
    threadNodeId: "PRRT_1",
    commentId: "555",
    actorLogin: "strivon[bot]",
    isBotActor: true,
  });
  expect(ignored.updated).toBe(false);

  const resolved = await memory.syncReviewThread({
    action: "resolved",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 5,
    threadNodeId: "PRRT_1",
    commentId: "555",
    actorLogin: "alice",
    isBotActor: false,
  });
  expect(resolved.updated).toBe(true);
  const update = queries.at(-1)!;
  expect(update.sql).toContain("thread_node_id=$6");
  expect(update.sql).toContain("status='dismissed'");
  expect(update.params[6]).toContain("alice");
});

test("recordReview returns resolvedFindings with stored thread identifiers", async () => {
  const { pool } = fakePool([
    {
      id: "row-3",
      fingerprint: "src/old.ts#bug",
      file_path: "src/old.ts",
      line: 9,
      severity: "high",
      status: "open",
      body: "Old bug",
      head_sha: "head-1",
      resolution_note: null,
      code_line_hash: "f".repeat(24),
      rule_key: "security",
      external_comment_id: "777",
      thread_node_id: "PRRT_777",
    },
  ]);
  const memory = new PostgresAgentMemory(pool);
  const result = await memory.recordReview(
    run,
    "head-2",
    [],
    [
      {
        path: "src/old.ts",
        patch: "@@ -8,3 +8,3 @@\n a\n-bad\n+good\n c",
        changedLines: [9],
        hunkRightLines: [8, 9, 10],
      },
    ],
  );
  expect(result.resolvedCount).toBe(1);
  expect(result.resolvedFindings?.[0]).toMatchObject({
    fingerprint: "src/old.ts#bug",
    status: "resolved",
    path: "src/old.ts",
    externalCommentId: "777",
    threadNodeId: "PRRT_777",
  });
});

const baseRun: Run = {
  id: "run-1",
  sourceHost: "github.com",
  installationId: 42,
  owner: "acme",
  repository: "app",
  prNumber: 12,
  command: "ask",
  requestedHead: null,
  headSha: "head-sha",
  actor: "octocat",
  question: null,
  dedupeKey: "review_comment:99:reply",
  status: "running",
  output: null,
  attempts: 1,
  replyToCommentId: 5001,
  commentPath: "src/auth.ts",
  commentLine: 25,
};

test("parseLearningIntent splits false_positive vs wontfix dispositions", () => {
  expect(parseLearningIntent("This is a false positive")).toEqual({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "This is a false positive",
  });
  expect(parseLearningIntent("Not a bug, the input is validated upstream")).toEqual({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "Not a bug, the input is validated upstream",
  });
  expect(parseLearningIntent("Not an issue here")).toEqual({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "Not an issue here",
  });

  expect(parseLearningIntent("Intentional tradeoff for throughput")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "Intentional tradeoff for throughput",
  });
  expect(parseLearningIntent("This behavior is by design")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "This behavior is by design",
  });
  expect(parseLearningIntent("wontfix — accepted risk for internal admin")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "wontfix — accepted risk for internal admin",
  });
  expect(parseLearningIntent("Won't fix in this PR; expected behavior")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "Won't fix in this PR; expected behavior",
  });
  expect(parseLearningIntent("Ignore this for now")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "Ignore this for now",
  });
});

test("PostgresAgentMemory.applyFeedback matches external_comment_id first and never auto-inserts repo_memory", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("external_comment_id=$6")) {
        return { rows: [{ id: "finding-by-comment", line: 25, body: "Missing guard" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    question: "False positive: validated by middleware",
    replyToCommentId: 5001,
  });

  expect(result).toEqual({ handled: false });
  expect(queries).toHaveLength(2);
  expect(queries[0]!.sql).toContain("external_comment_id=$6");
  expect(queries[0]!.params).toEqual(["github.com", 42, "acme", "app", 12, "5001"]);
  expect(queries[1]!.sql).toContain("UPDATE strivon.pr_finding_memory");
  expect(queries[1]!.params).toEqual([
    "finding-by-comment",
    "false_positive",
    "False positive: validated by middleware",
  ]);
  expect(queries.some((q) => q.sql.includes("repo_memory"))).toBe(false);
});

test("PostgresAgentMemory.applyFeedback falls back to file_path and line proximity for legacy rows and marks wontfix", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("external_comment_id=$6")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("file_path=$6")) {
        return { rows: [{ id: "finding-by-line", line: 24, body: "Blocking call" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    question: "By design: accepted risk for startup path",
    replyToCommentId: 9999,
    commentPath: "src/auth.ts",
    commentLine: 25,
  });

  expect(result).toEqual({ handled: false });
  expect(queries).toHaveLength(3);
  expect(queries[0]!.sql).toContain("external_comment_id=$6");
  expect(queries[1]!.sql).toContain("file_path=$6");
  expect(queries[1]!.params).toEqual(["github.com", 42, "acme", "app", 12, "src/auth.ts", 25]);
  expect(queries[2]!.sql).toContain("UPDATE strivon.pr_finding_memory");
  expect(queries[2]!.params).toEqual([
    "finding-by-line",
    "wontfix",
    "By design: accepted risk for startup path",
  ]);
  expect(queries.some((q) => q.sql.includes("repo_memory"))).toBe(false);
});

test("PostgresAgentMemory.applyFeedback still saves repo_memory rules on explicit /remember", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    question: "/remember Never log raw session tokens",
  });

  expect(result.handled).toBe(true);
  expect(result.responseBody).toContain("Never log raw session tokens");
  expect(queries).toHaveLength(1);
  expect(queries[0]!.sql).toContain("INSERT INTO strivon.repo_memory");
  expect(queries[0]!.sql).toContain("'convention'");
});

test("PostgresAgentMemory.recordReview preserves dismissed, false_positive, and wontfix statuses on conflict", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  await memory.recordReview(
    baseRun,
    "head-sha",
    [{ path: "src/auth.ts", line: 10, body: "Missing auth check", severity: "high" }],
    [],
  );

  const insertQuery = queries.find((q) => q.sql.includes("INSERT INTO strivon.pr_finding_memory"));
  expect(insertQuery).toBeDefined();
  expect(insertQuery!.sql).toContain("'dismissed', 'false_positive', 'wontfix'");
});
