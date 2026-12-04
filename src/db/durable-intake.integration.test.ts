import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { assertSchemaReady, runMigrations } from "./migrations.ts";
import { acceptWebhookDelivery, type DurableWebhookInput } from "./webhook-inbox.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;

// A caller-supplied test connection must be able to CREATE DATABASE. Every test
// operates in our own temporary DB, never in the caller's application schema.
describe.skipIf(databaseUrl === undefined)("PostgreSQL durable intake and migrations", () => {
  let admin: Pool;
  let pool: Pool;
  const databaseName = `strivon_test_${randomUUID().replaceAll("-", "")}`;
  let created = false;

  beforeAll(async () => {
    if (databaseUrl === undefined) {
      throw new Error("TEST_DATABASE_URL is required");
    }
    admin = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
    await admin.query(`CREATE DATABASE ${databaseName}`);
    created = true;
    const url = new URL(databaseUrl);
    url.pathname = `/${databaseName}`;
    pool = new Pool({ connectionString: url.toString(), max: 10, connectionTimeoutMillis: 5_000 });
  }, 15_000);

  beforeEach(async () => {
    await pool.query("DROP SCHEMA IF EXISTS strivon CASCADE");
    await runMigrations(pool);
  });

  afterAll(async () => {
    try {
      await pool?.end();
      if (created) {
        await waitForConnectionsToClose(admin, databaseName);
        await admin.query(`DROP DATABASE ${databaseName}`);
      }
    } finally {
      await admin?.end();
    }
  }, 10_000);

  test("migrations are concurrent-safe, repeatable and readiness is versioned", async () => {
    await Promise.all([runMigrations(pool), runMigrations(pool)]);
    await assertSchemaReady(pool);
    const migrations = await readdir(new URL("../../migrations/", import.meta.url));
    const expectedIds = migrations.filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();
    const history = await pool.query<{ id: string }>(
      "SELECT id FROM strivon.schema_migration ORDER BY id",
    );
    expect(history.rows.map(({ id }) => id)).toEqual(expectedIds);
    await pool.query("UPDATE strivon.schema_migration SET checksum = repeat('0', 64)");
    await expect(runMigrations(pool)).rejects.toMatchObject({ code: "migration_mismatch" });
    await expect(assertSchemaReady(pool)).rejects.toMatchObject({ code: "migration_mismatch" });
  });

  test("missing schema cannot report ready", async () => {
    await pool.query("DROP SCHEMA strivon CASCADE");
    await expect(assertSchemaReady(pool)).rejects.toMatchObject({ code: "schema_not_ready" });
  });

  test("delivery replay and concurrent acceptance produce one durable outbox record", async () => {
    const input = delivery();
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => acceptWebhookDelivery(pool, input)),
    );
    expect(outcomes.filter((value) => value === "accepted")).toHaveLength(1);
    expect(outcomes.filter((value) => value === "duplicate")).toHaveLength(7);
    const records = await pool.query(`SELECT d.delivery_id, o.schema_version, o.payload
      FROM strivon.webhook_delivery d JOIN strivon.outbox_message o ON d.id = o.delivery_id`);
    expect(records.rows).toEqual([
      {
        delivery_id: input.deliveryId,
        schema_version: 1,
        payload: {
          schemaVersion: 1,
          deliveryId: input.deliveryId,
          event: input.event,
          dispatch: input.payload,
        },
      },
    ]);
    expect(await acceptWebhookDelivery(pool, input)).toBe("duplicate");
  });

  test("a reused identity with a changed body or event is rejected", async () => {
    const input = delivery();
    await acceptWebhookDelivery(pool, input);
    await expect(
      acceptWebhookDelivery(pool, { ...input, bodySha256: "b".repeat(64) }),
    ).rejects.toMatchObject({ code: "delivery_conflict" });
    await expect(
      acceptWebhookDelivery(pool, { ...input, event: "issue_comment" }),
    ).rejects.toMatchObject({ code: "delivery_conflict" });
    const result = await pool.query("SELECT count(*)::int AS n FROM strivon.outbox_message");
    expect(result.rows[0]?.n).toBe(1);
  });

  test("the same delivery ID on distinct SCM hosts has independent identity", async () => {
    const input = delivery();
    expect(await acceptWebhookDelivery(pool, input)).toBe("accepted");
    expect(
      await acceptWebhookDelivery(pool, { ...input, sourceHost: "github.example.internal" }),
    ).toBe("accepted");
  });

  test("an outbox failure rolls back the inbox insert", async () => {
    await pool.query(`CREATE FUNCTION strivon.reject_test_outbox() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'injected outbox failure'; END $$`);
    await pool.query(`CREATE TRIGGER reject_outbox BEFORE INSERT ON strivon.outbox_message
      FOR EACH ROW EXECUTE FUNCTION strivon.reject_test_outbox()`);
    await expect(acceptWebhookDelivery(pool, delivery())).rejects.toThrow(
      "injected outbox failure",
    );
    const result = await pool.query("SELECT count(*)::int AS n FROM strivon.webhook_delivery");
    expect(result.rows[0]?.n).toBe(0);
  });
});

function delivery(): DurableWebhookInput {
  return {
    deliveryId: randomUUID(),
    event: "pull_request",
    bodySha256: "a".repeat(64),
    payload: { kind: "pull_request", payload: { action: "opened", number: 5 } },
  };
}

async function waitForConnectionsToClose(admin: Pool, databaseName: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const result = await admin.query<{ remaining: number }>(
      "SELECT count(*)::int AS remaining FROM pg_stat_activity WHERE datname = $1",
      [databaseName],
    );
    if (result.rows[0]?.remaining === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("isolated test database still has active connections after pool shutdown");
}
