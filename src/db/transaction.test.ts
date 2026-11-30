import type { Pool, PoolClient } from "pg";
import { expect, test, vi } from "vitest";
import { inTransaction } from "./transaction.ts";
import { acceptWebhookDelivery } from "./webhook-inbox.ts";

test("a failed operation is rolled back before its connection is reused", async () => {
  const { pool, query, release } = fixture();
  const failure = new Error("operation failed");
  await expect(inTransaction(pool, () => Promise.reject(failure))).rejects.toBe(failure);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "ROLLBACK"]);
  expect(release).toHaveBeenCalledWith(false);
});

test("a failed rollback discards the connection and preserves the original failure", async () => {
  const { pool, query, release } = fixture();
  query.mockImplementation(async (sql: string) => {
    if (sql === "ROLLBACK") {
      throw new Error("lost connection");
    }
    return { rows: [] };
  });
  const failure = new Error("original operation failure");
  await expect(inTransaction(pool, () => Promise.reject(failure))).rejects.toBe(failure);
  expect(release).toHaveBeenCalledWith(true);
});

test("a failed commit is not reported as a successful intake", async () => {
  const { pool, query, release } = fixture();
  query.mockImplementation(async (sql: string) => {
    if (sql === "COMMIT") {
      throw new Error("commit failed");
    }
    return { rows: [] };
  });
  await expect(inTransaction(pool, () => Promise.resolve("accepted"))).rejects.toThrow(
    "commit failed",
  );
  expect(query.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "COMMIT", "ROLLBACK"]);
  expect(release).toHaveBeenCalledOnce();
});

test("invalid metadata and nonserializable normalized payloads are rejected before a DB checkout", async () => {
  const { pool, connect } = fixture();
  const input = {
    deliveryId: "id",
    event: "pull_request",
    bodySha256: "a".repeat(64),
    payload: {},
  };
  await expect(
    acceptWebhookDelivery(pool, { ...input, deliveryId: "secret-value\ninvalid" }),
  ).rejects.toMatchObject({
    code: "invalid_delivery",
    message: "invalid webhook delivery metadata",
  });
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  await expect(acceptWebhookDelivery(pool, { ...input, payload: circular })).rejects.toMatchObject({
    code: "invalid_payload",
  });
  expect(connect).not.toHaveBeenCalled();
});

function fixture() {
  const query = vi.fn(async (_sql: string) => ({ rows: [] }));
  const release = vi.fn();
  const client = { query, release } as unknown as PoolClient;
  const connect = vi.fn(async () => client);
  return { pool: { connect } as unknown as Pool, connect, query, release };
}
