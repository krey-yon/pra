import { createHmac, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runMigrations, assertSchemaReady } from "../db/migrations.ts";
import { handleHttpRequest } from "./index.ts";

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)("signed HTTP delivery with actual durable PostgreSQL intake", () => {
  let admin: Pool;
  let pool: Pool;
  const name = `strivon_http_${randomUUID().replaceAll("-", "")}`;
  let created = false;
  const secret = randomUUID();

  beforeAll(async () => {
    admin = new Pool({ connectionString: testUrl, connectionTimeoutMillis: 5_000 });
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    const url = new URL(testUrl!);
    url.pathname = `/${name}`;
    pool = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 5_000 });
    await runMigrations(pool);
  });
  afterAll(async () => {
    await pool?.end();
    if (created) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const remaining = await admin.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1",
          [name],
        );
        if (remaining.rows[0].n === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await admin.query(`DROP DATABASE ${name}`);
    }
    await admin?.end();
  });

  function request(id: string, title = "Fix parser", signatureValid = true): IncomingMessage {
    const body = Buffer.from(
      JSON.stringify({
        action: "opened",
        installation: { id: 11 },
        repository: { full_name: "acme/widget", name: "widget", owner: { login: "acme" } },
        pull_request: {
          number: 42,
          title,
          state: "open",
          head: { sha: "a", ref: "feature" },
          base: { sha: "b", ref: "main" },
        },
        sender: { login: "developer" },
      }),
    );
    return {
      method: "POST",
      url: "/webhooks",
      headers: {
        "x-github-event": "pull_request",
        "x-github-delivery": id,
        "x-hub-signature-256": `sha256=${createHmac("sha256", signatureValid ? secret : "wrong")
          .update(body)
          .digest("hex")}`,
      },
      async *[Symbol.asyncIterator]() {
        yield body;
      },
    } as unknown as IncomingMessage;
  }

  async function send(req: IncomingMessage): Promise<number> {
    let status = 0;
    const response = {
      writeHead(code: number) {
        status = code;
      },
      end() {},
    } as unknown as ServerResponse;
    await handleHttpRequest(req, response, pool, assertSchemaReady, secret);
    return status;
  }

  test("concurrent signed replays commit one durable command before acknowledgement", async () => {
    const id = randomUUID();
    expect(await Promise.all(Array.from({ length: 5 }, () => send(request(id))))).toEqual([
      202, 202, 202, 202, 202,
    ]);
    const result = await pool.query(
      `SELECT count(*)::int AS count
      FROM strivon.webhook_delivery d JOIN strivon.outbox_message o ON o.delivery_id = d.id
      WHERE d.delivery_id = $1`,
      [id],
    );
    expect(result.rows[0].count).toBe(1);
    expect(await send(request(id, "Different body"))).toBe(409);
  });

  test("invalid signatures never create a durable delivery", async () => {
    const id = randomUUID();
    expect(await send(request(id, "Fix", false))).toBe(401);
    expect(
      (await pool.query("SELECT 1 FROM strivon.webhook_delivery WHERE delivery_id = $1", [id]))
        .rowCount,
    ).toBe(0);
  });

  test("missing application schema returns unavailable rather than accepted", async () => {
    await pool.query("ALTER TABLE strivon.outbox_message RENAME TO outbox_unavailable");
    try {
      expect(await send(request(randomUUID()))).toBe(503);
    } finally {
      await pool.query("ALTER TABLE strivon.outbox_unavailable RENAME TO outbox_message");
    }
  });
});
