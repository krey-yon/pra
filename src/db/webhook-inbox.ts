import type { Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { inTransaction } from "./transaction.ts";

export type DurableWebhookInput = {
  deliveryId: string;
  event: string;
  bodySha256: string;
  /** A validated normalized dispatch object, never the raw webhook byte buffer. */
  payload: unknown;
  sourceHost?: string;
};

export type DurableWebhookResult = "accepted" | "duplicate";

/** Commit intake and its outbox message atomically before acknowledging delivery. */
export async function acceptWebhookDelivery(
  pool: Pool,
  input: DurableWebhookInput,
): Promise<DurableWebhookResult> {
  const sourceHost = (input.sourceHost ?? "github.com").toLowerCase();
  validateDelivery(input, sourceHost);
  const payload = serializeEnvelope(input);
  return inTransaction(pool, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO strivon.webhook_delivery (source_host, delivery_id, event, body_sha256)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (source_host, delivery_id) DO NOTHING RETURNING id`,
      [sourceHost, input.deliveryId, input.event, input.bodySha256],
    );
    const row = inserted.rows[0];
    if (row === undefined) {
      const existing = await client.query<{ event: string; body_sha256: string }>(
        `SELECT event, body_sha256 FROM strivon.webhook_delivery
         WHERE source_host = $1 AND delivery_id = $2`,
        [sourceHost, input.deliveryId],
      );
      if (
        existing.rows[0]?.event !== input.event ||
        existing.rows[0]?.body_sha256 !== input.bodySha256
      ) {
        throw new AppError(
          "delivery_conflict",
          "delivery identity conflicts with an earlier request",
        );
      }
      return "duplicate";
    }
    await client.query(
      `INSERT INTO strivon.outbox_message (delivery_id, topic, schema_version, payload)
       VALUES ($1, $2, 1, $3::jsonb)`,
      [row.id, "scm.webhook.received.v1", payload],
    );
    return "accepted";
  });
}

function validateDelivery(input: DurableWebhookInput, sourceHost: string): void {
  if (
    !validHeader(input.deliveryId, 200) ||
    !validHeader(input.event, 100) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(sourceHost) ||
    !/^[0-9a-f]{64}$/.test(input.bodySha256)
  ) {
    throw new AppError("invalid_delivery", "invalid webhook delivery metadata");
  }
}

function validHeader(value: string, maxLength: number): boolean {
  return value.length <= maxLength && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(value);
}

function serializeEnvelope(input: DurableWebhookInput): string {
  if (
    typeof input.payload !== "object" ||
    input.payload === null ||
    (Object.getPrototypeOf(input.payload) !== Object.prototype &&
      Object.getPrototypeOf(input.payload) !== null)
  ) {
    throw new AppError("invalid_payload", "invalid normalized webhook payload");
  }
  try {
    const value = JSON.stringify({
      schemaVersion: 1,
      deliveryId: input.deliveryId,
      event: input.event,
      dispatch: input.payload,
    });
    if (Buffer.byteLength(value, "utf8") > 2_097_152) {
      throw new Error("payload limit");
    }
    return value;
  } catch {
    throw new AppError("invalid_payload", "invalid normalized webhook payload");
  }
}
