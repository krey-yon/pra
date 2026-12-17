import { expect, test, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import { ConsoleQueries } from "../console/queries.ts";
import { ExecutionStore } from "./store.ts";

function fakeExecutionPool(options: {
  runStatus?: string;
  scopeExists?: boolean;
  recovering?: boolean;
  recoveryCount?: number;
  limits?: { max_concurrent_runs: number; hourly_run_limit: number };
  activeCount?: number;
  hourlyCount?: number;
  claimRow?: Record<string, unknown> | null;
  replayRowCount?: number;
  unresolvedPublication?: boolean;
  leased?: boolean;
  eligible?: boolean;
  waitSeconds?: string;
}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("last_error_code='attempts_exhausted'")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("SELECT r.source_host,r.installation_id,r.owner,r.repository")) {
        return options.scopeExists === false
          ? { rows: [], rowCount: 0 }
          : {
              rows: [
                {
                  source_host: "github.com",
                  installation_id: "11",
                  owner: "acme",
                  repository: "repo",
                },
              ],
              rowCount: 1,
            };
      }
      if (sql.startsWith("SELECT r.status,r.execution_generation")) {
        return {
          rows: [
            {
              status: options.runStatus ?? "queued",
              execution_generation: 1,
              leased: options.leased ?? false,
              eligible: options.eligible ?? true,
              recovering: options.recovering ?? false,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("pg_advisory_xact_lock")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT max_concurrent_runs")) {
        return {
          rows: [options.limits ?? { max_concurrent_runs: 2, hourly_run_limit: 0 }],
          rowCount: 1,
        };
      }
      if (sql.includes("SELECT count(*)::int AS count")) {
        if (sql.includes("EXISTS(SELECT 1 FROM strivon.publication_intent")) {
          return { rows: [{ count: options.recoveryCount ?? 0 }], rowCount: 1 };
        }
        if (sql.includes("FROM strivon.run_start")) {
          return { rows: [{ count: options.hourlyCount ?? 0 }], rowCount: 1 };
        }
        if (sql.includes("status IN ('running','prepared','publishing')")) {
          return { rows: [{ count: options.activeCount ?? 0 }], rowCount: 1 };
        }
        return { rows: [{ count: options.hourlyCount ?? 0 }], rowCount: 1 };
      }
      if (sql.includes("SELECT EXTRACT(EPOCH FROM (")) {
        return { rows: [{ wait_seconds: options.waitSeconds ?? "30" }], rowCount: 1 };
      }
      if (sql.includes("RETURNING *")) {
        return options.claimRow === undefined || options.claimRow === null
          ? { rows: [], rowCount: 0 }
          : { rows: [options.claimRow], rowCount: 1 };
      }
      if (sql.includes("SELECT 1 FROM strivon.publication_intent WHERE run_id=$1 AND status<>'acknowledged'")) {
        return options.unresolvedPublication
          ? { rows: [{ "?column?": 1 }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.startsWith("SELECT r.id,r.status FROM strivon.review_run")) {
        if (options.scopeExists === false) return { rows: [], rowCount: 0 };
        return {
          rows: [{ id: "run-1", status: options.runStatus ?? "failed" }],
          rowCount: 1,
        };
      }
      if (sql.includes("WHERE id=$1 AND status IN ('failed','held')")) {
        return { rows: [], rowCount: options.replayRowCount ?? 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  } as unknown as PoolClient;
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
  return { pool, queries };
}

test("claimRun defers runs at the per-repo concurrency cap without burning attempts", async () => {
  const { pool, queries } = fakeExecutionPool({
    limits: { max_concurrent_runs: 1, hourly_run_limit: 0 },
    activeCount: 1,
  });
  const store = new ExecutionStore(pool);
  expect(await store.claimRun("run-1")).toBeNull();
  expect(queries.some((query) => query.sql.includes("attempts=attempts+CASE"))).toBe(false);
  const deferred = queries.find((query) => query.sql.includes("interval '2 seconds'"));
  expect(deferred).toBeDefined();
  const event = queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(event?.params.slice(0, 2)).toEqual(["run-1", "throttled"]);
  expect(JSON.parse(String(event?.params[2]))).toMatchObject({
    code: "per_repo_concurrency_limit",
  });
});

test("claimRun enforces hourly repo limits and defers without retry consumption", async () => {
  const { pool, queries } = fakeExecutionPool({
    limits: { max_concurrent_runs: 4, hourly_run_limit: 3 },
    activeCount: 0,
    hourlyCount: 3,
  });
  const store = new ExecutionStore(pool);
  expect(await store.claimRun("run-1")).toBeNull();
  expect(
    queries.some((query) => query.sql.includes("make_interval(secs=>$2)")),
  ).toBe(true);
  const wait = queries.find((query) => query.sql.includes("SELECT EXTRACT(EPOCH FROM ("));
  expect(wait?.params[6]).toBe(0);
  expect(queries.some((query) => query.sql.includes("attempts=attempts+CASE"))).toBe(false);
  const event = queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(JSON.parse(String(event?.params[2]))).toMatchObject({
    code: "hourly_run_limit_exceeded",
  });
});

test("claimRun still claims within limits and increments attempts", async () => {
  const runInput = {
    sourceHost: "github.com",
    installationId: 11,
    owner: "acme",
    repository: "repo",
    prNumber: 5,
    command: "review",
    requestedHead: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
  };
  const { pool, queries } = fakeExecutionPool({
    limits: { max_concurrent_runs: 2, hourly_run_limit: 0 },
    activeCount: 0,
    claimRow: {
      id: "run-1",
      input: runInput,
      status: "running",
      head_sha: null,
      output: null,
      attempts: 1,
      owner_token: "lease-token",
      fence: "2",
    },
  });
  const store = new ExecutionStore(pool);
  const lease = await store.claimRun("run-1");
  expect(lease).toMatchObject({
    token: "lease-token",
    fence: 2,
    run: { id: "run-1", status: "running", attempts: 1 },
  });
  expect(queries.some((query) => query.sql.includes("attempts=attempts+CASE"))).toBe(true);
  const claimedEvent = queries.find(
    (query) => query.sql.includes("INSERT INTO strivon.run_event") && query.params[1] === "claimed",
  );
  expect(claimedEvent).toBeDefined();
});

test("replayRun requeues failed/held runs and rejects completed or foreign runs", async () => {
  const failed = fakeExecutionPool({ runStatus: "failed" });
  const store = new ExecutionStore(failed.pool);
  expect(await store.replayRun("org-1", "11111111-1111-4111-8111-111111111111")).toEqual({
    replayed: true,
    runId: "11111111-1111-4111-8111-111111111111",
  });
  const update = failed.queries.find((query) => query.sql.includes("SET status='queued'"));
  expect(update?.sql).toContain("output=NULL");
  expect(update?.sql).toContain("attempts=0");
  expect(
    failed.queries.some((query) => query.sql.startsWith("DELETE FROM strivon.publication_intent")),
  ).toBe(true);
  const event = failed.queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(event?.params[1]).toBe("replayed");

  const completed = fakeExecutionPool({ runStatus: "completed" });
  await expect(
    new ExecutionStore(completed.pool).replayRun("org-1", "11111111-1111-4111-8111-111111111111"),
  ).rejects.toMatchObject({ code: "run_not_replayable" });
  expect(completed.queries.some((query) => query.sql.includes("SET status='queued'"))).toBe(false);

  const foreign = fakeExecutionPool({ runStatus: "failed", scopeExists: false });
  await expect(
    new ExecutionStore(foreign.pool).replayRun("org-1", "11111111-1111-4111-8111-111111111111"),
  ).rejects.toMatchObject({ code: "run_not_found" });
  await expect(
    new ExecutionStore(foreign.pool).replayRun("org-1", "invalid-id"),
  ).rejects.toMatchObject({ code: "run_not_found" });
});

test("replayRun refuses an unresolved publication instead of deleting its intent", async () => {
  const { pool, queries } = fakeExecutionPool({
    runStatus: "held",
    unresolvedPublication: true,
  });
  await expect(
    new ExecutionStore(pool).replayRun("org-1", "11111111-1111-4111-8111-111111111111"),
  ).rejects.toMatchObject({ code: "publication_unresolved" });
  expect(
    queries.some((query) => query.sql.startsWith("DELETE FROM strivon.publication_intent")),
  ).toBe(false);
});

test("recovery work uses its own lane instead of a generation slot", async () => {
  const busy = fakeExecutionPool({ recovering: true, recoveryCount: 1 });
  expect(await new ExecutionStore(busy.pool).claimRun("run-1")).toBeNull();
  const event = busy.queries.find((query) => query.sql.includes("INSERT INTO strivon.run_event"));
  expect(JSON.parse(String(event?.params[2]))).toMatchObject({ code: "recovery_lane_busy" });
  expect(
    busy.queries.some((query) => query.sql.includes("status IN ('running','prepared','publishing')")),
  ).toBe(false);
});

test("ConsoleQueries exposes lastErrorCode/attempts and failed outbox rows", async () => {
  const pool = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("FROM strivon.outbox_message")) {
        return {
          rows: [
            {
              id: "outbox-1",
              delivery_id: "delivery-1",
              topic: "scm.webhook.received.v1",
              attempts: 8,
              last_error_code: "dispatch_exhausted",
              created_at: new Date("2026-01-01T00:00:00.000Z"),
              available_at: new Date("2026-01-01T00:00:00.000Z"),
              failed_at: new Date("2026-01-01T01:00:00.000Z"),
            },
          ],
        };
      }
      return {
        rows: [
          {
            id: "run-1",
            owner: "acme",
            repository: "repo",
            pr_number: 5,
            command: "review",
            status: "failed",
            head_sha: "head",
            queued_at: new Date("2026-01-01T00:00:00.000Z"),
            published_at: null,
            findings: 0,
            merge_grade: null,
            merge_score: null,
            last_error_code: "model_request_failed",
            attempts: 3,
          },
        ],
      };
    }),
  } as unknown as Pool;
  const queries = new ConsoleQueries(pool);
  const reviews = await queries.reviews("org-1");
  expect(reviews[0]).toMatchObject({
    status: "failed",
    lastErrorCode: "model_request_failed",
    attempts: 3,
  });
  const failed = await queries.failedOutbox(25);
  expect(failed).toEqual([
    {
      id: "outbox-1",
      deliveryId: "delivery-1",
      topic: "scm.webhook.received.v1",
      attempts: 8,
      lastErrorCode: "dispatch_exhausted",
      createdAt: "2026-01-01T00:00:00.000Z",
      availableAt: "2026-01-01T00:00:00.000Z",
      failedAt: "2026-01-01T01:00:00.000Z",
    },
  ]);
});
