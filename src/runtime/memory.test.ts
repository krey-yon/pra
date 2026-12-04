import type { Pool } from "pg";
import { expect, test, vi } from "vitest";
import type { Run } from "../execution/contracts.ts";
import { PostgresAgentMemory, parseLearningIntent } from "./memory.ts";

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
  expect(queries[0]!.params).toEqual(["github.com", 42, "acme", "app", 12, 5001]);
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
