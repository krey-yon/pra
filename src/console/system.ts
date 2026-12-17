import type { Pool } from "pg";
import { redactSecrets } from "../log/redact.ts";
import type { ConsoleOptions } from "./types.ts";

export async function systemStatus(pool: Pool) {
  const { rows } = await pool.query<{
    worker: "online" | "stale" | "missing";
    lastHeartbeat: Date | null;
    deadLetters: number;
  }>(`SELECT max(seen_at) AS "lastHeartbeat",
       CASE WHEN max(seen_at) IS NULL THEN 'missing'
            WHEN max(seen_at) < clock_timestamp() - interval '90 seconds' THEN 'stale'
            ELSE 'online' END AS worker,
       (SELECT count(*)::integer FROM strivon.outbox_message WHERE failed_at IS NOT NULL)
         AS "deadLetters"
     FROM strivon.worker_heartbeat`);
  return rows[0]!;
}

export async function systemDiagnostics({ pool, managedHttps }: ConsoleOptions) {
  const status = await systemStatus(pool);
  const migrations = await pool.query(
    "SELECT id, applied_at FROM strivon.schema_migration ORDER BY id",
  );
  const runs = await pool.query(
    "SELECT status, count(*)::integer AS count FROM strivon.review_run GROUP BY status ORDER BY status",
  );
  const pending = await pool.query(
    "SELECT count(*)::integer AS count FROM strivon.outbox_message WHERE consumer_accepted_at IS NULL AND failed_at IS NULL",
  );
  return JSON.parse(
    redactSecrets(
      JSON.stringify({
        status,
        migrations: migrations.rows,
        queue: { pending: pending.rows[0].count, runs: runs.rows },
        config: { managedHttps: !!managedHttps, node: process.version },
      }),
    ),
  );
}
