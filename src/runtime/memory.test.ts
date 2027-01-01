import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { extractRightLineContents } from "./diff-context.ts";
import {
  codeLineHashFromContents,
  computeFindingContentIdentity,
  findingRuleKey,
  fingerprintFinding,
  NoopAgentMemory,
  parseLearningIntent,
  PostgresAgentMemory,
} from "./memory.ts";
import { filterFindings, selectPublications } from "./verifier.ts";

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

test("filterFindings keeps observations while selectPublications suppresses repeats by content identity and rename aliases", () => {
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
  // The observation is preserved for memory/verdict; only the repeat notification is suppressed.
  expect(filterFindings([reworded], snapshot).findings).toHaveLength(1);
  const repeated = selectPublications([reworded], snapshot);
  expect(repeated.publications).toHaveLength(0);
  expect(repeated.suppressed[0]?.reason).toBe("existing_memory");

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
  expect(renamedBotComment.findings).toHaveLength(1);
  expect(
    selectPublications(renamedBotComment.findings, {
      ...snapshot,
      memory: { prFindings: [], repoRules: [] },
    }).publications,
  ).toHaveLength(0);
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

test("recordReview leaves an unmatched open finding open instead of resolving by neighborhood", async () => {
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
  expect(result.resolvedCount).toBe(0);
  expect(queries.some((q) => q.sql.includes("SET status='resolved'"))).toBe(false);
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

test("recordReview keeps linked thread identifiers on an open finding without auto-resolution", async () => {
  const { pool, queries } = fakePool([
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
  expect(result.resolvedCount).toBe(0);
  expect(result.resolvedFindings).toEqual([]);
  expect(queries.some((q) => q.sql.includes("SET status='resolved'"))).toBe(false);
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

test("parseLearningIntent accepts explicit dismiss commands and ignores conversational prose", () => {
  // Negated and conversational examples must never mutate state.
  expect(parseLearningIntent("This is not intentional, fixing now")).toEqual({ kind: "none" });
  expect(parseLearningIntent("I don't think this is a false positive")).toEqual({ kind: "none" });
  expect(parseLearningIntent('"This is a false positive" quoted in a comment')).toEqual({
    kind: "none",
  });
  expect(parseLearningIntent("```\n/dismiss false_positive\n```")).toEqual({ kind: "none" });
  expect(parseLearningIntent("Is this a false positive?")).toEqual({ kind: "none" });
  expect(parseLearningIntent("Ignore this for now")).toEqual({ kind: "none" });

  expect(parseLearningIntent("/dismiss false_positive")).toEqual({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "",
    findingId: null,
  });
  expect(parseLearningIntent("/dismiss false-positive validated upstream")).toEqual({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "validated upstream",
    findingId: null,
  });
  expect(parseLearningIntent("/dismiss wontfix accepted risk")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "accepted risk",
    findingId: null,
  });
  expect(parseLearningIntent("/dismiss wontfix legacy call finding:row-9")).toEqual({
    kind: "dismiss",
    disposition: "wontfix",
    reason: "legacy call",
    findingId: "row-9",
  });
});

test("PostgresAgentMemory.applyFeedback dismisses only an exact linked finding", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("external_comment_id=$6")) {
        return {
          rows: [{ id: "finding-by-comment", line: 25, body: "Missing guard" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    question: "/dismiss false_positive validated by middleware",
    replyToCommentId: 5001,
  });

  expect(result.handled).toBe(true);
  expect(queries).toHaveLength(2);
  expect(queries[0]!.sql).toContain("external_comment_id=$6");
  expect(queries[0]!.params).toEqual(["github.com", 42, "acme", "app", 12, "5001"]);
  expect(queries[1]!.sql).toContain("UPDATE strivon.pr_finding_memory");
  expect(queries[1]!.sql).toContain("WHERE id=$1 AND status='open'");
  expect(queries[1]!.params).toEqual([
    "finding-by-comment",
    "false_positive",
    "validated by middleware · by octocat",
  ]);
  expect(queries.some((q) => q.sql.includes("repo_memory"))).toBe(false);
});

test("applyFeedback refuses nearest-line fallback and unlinked replies", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    question: "/dismiss wontfix accepted risk",
    replyToCommentId: 9999,
    commentPath: "src/auth.ts",
    commentLine: 25,
  });

  expect(result.handled).toBe(true);
  expect(result.responseBody).toContain("No exact linked open finding");
  expect(queries).toHaveLength(1);
  expect(queries[0]!.sql).toContain("external_comment_id=$6");
  expect(queries.some((q) => q.sql.includes("file_path=$6"))).toBe(false);
  expect(queries.some((q) => q.sql.includes("UPDATE"))).toBe(false);
});

test("applyFeedback requires an authorized actor for memory changes", async () => {
  const pool = { query: vi.fn(async () => ({ rows: [], rowCount: 1 })) } as unknown as Pool;
  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...baseRun,
    actor: null,
    question: "/dismiss false_positive",
    replyToCommentId: 5001,
  });
  expect(result.handled).toBe(true);
  expect(result.responseBody).toContain("authorized collaborator");
  expect(pool.query).not.toHaveBeenCalled();
});

test("/forget deactivates exactly one rule and lists IDs instead of bulk disabling", async () => {
  const rules = [
    { id: "rule-1", rule_text: "Always validate tenant ids" },
    { id: "rule-2", rule_text: "Always validate tenant ids!" },
    { id: "rule-3", rule_text: "Validate tenant ids in writes" },
  ];
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id,rule_text FROM strivon.repo_memory")) {
        return { rows: rules, rowCount: rules.length };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const memory = new PostgresAgentMemory(pool);

  const ambiguous = await memory.applyFeedback({
    ...baseRun,
    question: "/forget Always validate tenant ids",
  });
  expect(ambiguous.handled).toBe(true);
  expect(ambiguous.responseBody).toContain("Ambiguous");
  expect(ambiguous.responseBody).toContain("rule-1");
  expect(queries.some((q) => q.sql.includes("SET active=false"))).toBe(false);
  expect(queries[0]!.params).toEqual(["github.com", 42, "acme", "app"]);

  const exact = await memory.applyFeedback({ ...baseRun, question: "/forget rule-3" });
  expect(exact.responseBody).toContain("Disabled one memory rule");
  const update = queries.find((q) => q.sql.includes("SET active=false"));
  expect(update?.params).toEqual(["rule-3", "github.com", 42, "acme", "app"]);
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

test("PostgresAgentMemory.loadContext loads all open findings without LIMIT 40 and returns inventoryComplete", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM strivon.pr_finding_memory")) {
        return {
          rows: [
            {
              fingerprint: "src/a.ts#1",
              file_path: "src/a.ts",
              line: 10,
              severity: "high",
              body: "Open bug",
              status: "open",
              head_sha: "head-1",
              resolution_note: null,
              code_line_hash: null,
              rule_key: "security",
              external_comment_id: null,
              thread_node_id: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;

  const memory = new PostgresAgentMemory(pool);
  const context = await memory.loadContext(run, [{ path: "src/a.ts" }]);

  expect(context.inventoryComplete).toBe(true);
  expect(context.prFindings).toHaveLength(1);
  const prQuery = queries.find((q) => q.sql.includes("FROM strivon.pr_finding_memory"));
  expect(prQuery).toBeDefined();
  const [openBranch, nonOpenBranch] = prQuery!.sql.split("UNION ALL");
  expect(openBranch).toContain("status='open'");
  expect(openBranch).not.toMatch(/\bLIMIT\b/i);
  expect(nonOpenBranch).toContain("status<>'open'");
  expect(nonOpenBranch).toContain("LIMIT 40");
});

test("PostgresAgentMemory.recordReview does not truncate existing findings with LIMIT 250", async () => {
  const { pool, queries } = fakePool([]);
  const memory = new PostgresAgentMemory(pool);
  await memory.recordReview(run, "head-2", [], []);
  const selectQuery = queries.find((q) => q.sql.includes("SELECT id,fingerprint"));
  expect(selectQuery).toBeDefined();
  expect(selectQuery!.sql).not.toMatch(/\bLIMIT\s+250\b/i);
  expect(selectQuery!.sql).not.toMatch(/\bLIMIT\b/i);
});

test("NoopAgentMemory.loadContext reports inventoryComplete true", async () => {
  const memory = new NoopAgentMemory();
  expect(await memory.loadContext()).toEqual({
    prFindings: [],
    repoRules: [],
    inventoryComplete: true,
  });
});
