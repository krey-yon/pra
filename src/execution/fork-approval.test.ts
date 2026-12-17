import { expect, test, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import { ExecutionStore } from "./store.ts";
import { parseRepoPolicyYaml } from "../runtime/repo-policy.ts";

test("repo policy parses approval_mode values safely", () => {
  expect(parseRepoPolicyYaml("approval_mode: none").approvalMode).toBe("none");
  expect(parseRepoPolicyYaml("approval_mode: all").approvalMode).toBe("all");
  expect(parseRepoPolicyYaml("approval_mode: forks").approvalMode).toBe("forks");
  expect(parseRepoPolicyYaml("approval_mode: bogus").approvalMode).toBeUndefined();
});

function fakeApprovalPool(options: {
  status?: string;
  rowCount?: number;
  approvalMode?: string;
  unresolved?: boolean;
}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("SELECT r.id,r.status FROM strivon.review_run")) {
        return options.status === "missing"
          ? { rows: [], rowCount: 0 }
          : { rows: [{ id: "run-1", status: options.status ?? "held" }], rowCount: 1 };
      }
      if (sql.includes("FROM strivon.publication_intent")) {
        return options.unresolved
          ? { rows: [{ "?column?": 1 }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes("WHERE id=$1 AND status='held'")) {
        return { rows: [], rowCount: options.rowCount ?? 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  } as unknown as PoolClient;
  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(async (sql: string) => {
      queries.push({ sql, params: [] });
      if (sql.includes("SELECT approval_mode")) {
        return {
          rows: options.approvalMode ? [{ approval_mode: options.approvalMode }] : [],
          rowCount: options.approvalMode ? 1 : 0,
        };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  return { pool, queries };
}

test("approveHeldRun queues a held run with durable approver metadata", async () => {
  const { pool, queries } = fakeApprovalPool({ status: "held" });
  const store = new ExecutionStore(pool);
  expect(
    await store.approveHeldRun(
      "org-1",
      "11111111-1111-4111-8111-111111111111",
      "alice@example.com",
    ),
  ).toEqual({
    approved: true,
    runId: "11111111-1111-4111-8111-111111111111",
  });
  const update = queries.find((query) => query.sql.includes("SET status='queued'"));
  expect(update?.sql).toContain("approved_by=$2");
  expect(update?.params).toEqual(["11111111-1111-4111-8111-111111111111", "alice@example.com"]);
  const event = queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(event?.params[1]).toBe("approved");

  const notHeld = fakeApprovalPool({ status: "completed" });
  await expect(
    new ExecutionStore(notHeld.pool).approveHeldRun(
      "org-1",
      "11111111-1111-4111-8111-111111111111",
      "alice@example.com",
    ),
  ).rejects.toMatchObject({ code: "run_not_held" });
  const missing = fakeApprovalPool({ status: "missing" });
  await expect(
    new ExecutionStore(missing.pool).approveHeldRun(
      "org-1",
      "11111111-1111-4111-8111-111111111111",
      "alice@example.com",
    ),
  ).rejects.toMatchObject({ code: "run_not_found" });
  const unresolved = fakeApprovalPool({ status: "held", unresolved: true });
  await expect(
    new ExecutionStore(unresolved.pool).approveHeldRun(
      "org-1",
      "11111111-1111-4111-8111-111111111111",
      "alice@example.com",
    ),
  ).rejects.toMatchObject({ code: "publication_unresolved" });
});

test("declineHeldRun marks a held fork run superseded with fork_declined", async () => {
  const { pool, queries } = fakeApprovalPool({ status: "held" });
  const store = new ExecutionStore(pool);
  expect(
    await store.declineHeldRun("org-1", "11111111-1111-4111-8111-111111111111", "alice"),
  ).toEqual({ declined: true, runId: "11111111-1111-4111-8111-111111111111" });
  const update = queries.find((query) => query.sql.includes("fork_declined"));
  expect(update?.sql).toContain("status='superseded'");
  const event = queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(event?.params[1]).toBe("declined");
});

test("repositoryApprovalMode defaults safely to forks", async () => {
  const all = fakeApprovalPool({ approvalMode: "all" });
  const store = new ExecutionStore(all.pool);
  expect(
    await store.repositoryApprovalMode({
      id: "r",
      sourceHost: "github.com",
      installationId: 1,
      owner: "acme",
      repository: "repo",
      prNumber: 1,
      command: "review",
      requestedHead: null,
      actor: null,
      question: null,
      dedupeKey: "d",
      status: "queued",
      headSha: null,
      output: null,
      attempts: 0,
    }),
  ).toBe("all");
  const missing = fakeApprovalPool({});
  expect(
    await new ExecutionStore(missing.pool).repositoryApprovalMode({
      id: "r",
      sourceHost: "github.com",
      installationId: 1,
      owner: "acme",
      repository: "repo",
      prNumber: 1,
      command: "review",
      requestedHead: null,
      actor: null,
      question: null,
      dedupeKey: "d",
      status: "queued",
      headSha: null,
      output: null,
      attempts: 0,
    }),
  ).toBe("forks");
});
