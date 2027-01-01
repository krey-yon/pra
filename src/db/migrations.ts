import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../errors/app-error.ts";
import { inTransaction } from "./transaction.ts";

const migrationFiles = [
  "0001_durable_webhook_intake.sql",
  "0002_durable_execution.sql",
  "0003_console.sql",
  "0004_instance_settings.sql",
  "0005_agent_memory.sql",
  "0006_diagram_command.sql",
  "0007_memory_wontfix_split.sql",
  "0008_finding_identity.sql",
  "0009_thread_resolution.sql",
  "0010_path_scoped_memory.sql",
  "0011_repo_index.sql",
  "0012_checks_command.sql",
  "0013_spend_caps.sql",
  "0014_fallback_chains.sql",
  "0015_utility_routing.sql",
  "0016_repo_limits.sql",
  "0017_fork_approval.sql",
  "0018_worker_heartbeat.sql",
  "0019_team.sql",
  "0020_publication_recovery.sql",
  "0021_reconciliation_schedule.sql",
  "0022_run_starts.sql",
  "0023_check_run_and_budget_reservations.sql",
  "0024_bundle_checkpoints.sql",
  "0025_usage_attempt_journal.sql",
  "0026_memory_decision_basis.sql",
  "0027_usage_attempt_transport_fields.sql",
  "0028_recheck_events.sql",
] as const;
const migrationLock = "736498237401";

type Migration = { id: string; sql: string; checksum: string };
type AppliedMigration = { id: string; checksum: string };

async function readMigrations(): Promise<Migration[]> {
  return Promise.all(
    migrationFiles.map(async (id) => {
      const sql = await readFile(new URL(`../../migrations/${id}`, import.meta.url), "utf8");
      return { id, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

function validateApplied(
  applied: AppliedMigration[],
  expected: Migration[],
  complete: boolean,
): void {
  if (applied.length > expected.length || (complete && applied.length !== expected.length)) {
    throw new AppError(
      "schema_not_ready",
      "database schema is incompatible; run reviewed migrations",
    );
  }
  for (const [index, row] of applied.entries()) {
    if (expected[index]?.id !== row.id || expected[index]?.checksum !== row.checksum) {
      throw new AppError(
        "migration_mismatch",
        "database migration history does not match this release",
      );
    }
  }
}

/** Explicit deployment operation. Normal web/worker startup must not invoke this. */
export async function runMigrations(pool: Pool): Promise<void> {
  const expected = await readMigrations();
  await inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [migrationLock]);
    await client.query("CREATE SCHEMA IF NOT EXISTS strivon");
    await client.query(`CREATE TABLE IF NOT EXISTS strivon.schema_migration (
      id text PRIMARY KEY,
      checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    const result = await client.query<AppliedMigration>(
      "SELECT id, checksum FROM strivon.schema_migration ORDER BY id",
    );
    validateApplied(result.rows, expected, false);
    for (const migration of expected.slice(result.rows.length)) {
      await applyMigration(client, migration);
    }
  });
}

async function applyMigration(client: PoolClient, migration: Migration): Promise<void> {
  await client.query(migration.sql);
  await client.query("INSERT INTO strivon.schema_migration (id, checksum) VALUES ($1, $2)", [
    migration.id,
    migration.checksum,
  ]);
}

/** Reject missing, newer or modified migration histories without exposing DB error details. */
export async function assertSchemaReady(pool: Pool): Promise<void> {
  try {
    const expected = await readMigrations();
    const result = await pool.query<AppliedMigration>(
      "SELECT id, checksum FROM strivon.schema_migration ORDER BY id",
    );
    validateApplied(result.rows, expected, true);
    await pool.query("SELECT id FROM strivon.webhook_delivery LIMIT 0");
    await pool.query("SELECT id FROM strivon.outbox_message LIMIT 0");
    await pool.query("SELECT id,check_run_id FROM strivon.review_run LIMIT 0");
    await pool.query("SELECT id FROM strivon.budget_reservation LIMIT 0");
    await pool.query("SELECT run_id,bundle_index FROM strivon.review_bundle_checkpoint LIMIT 0");
    await pool.query("SELECT id FROM strivon.publication_intent LIMIT 0");
    await pool.query("SELECT id FROM strivon.console_user LIMIT 0");
    await pool.query("SELECT org_id FROM strivon.app_configuration LIMIT 0");
    await pool.query(
      "SELECT id,code_line_hash,rule_key,external_comment_id,thread_node_id FROM strivon.pr_finding_memory LIMIT 0",
    );
    await pool.query("SELECT id,path_globs FROM strivon.repo_memory LIMIT 0");
    await pool.query("SELECT commit_sha FROM strivon.repo_index_state LIMIT 0");
    await pool.query("SELECT id FROM strivon.repo_code_chunk LIMIT 0");
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError("schema_not_ready", "database schema is unavailable or incompatible");
  }
}
