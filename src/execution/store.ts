import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../errors/app-error.ts";
import { inTransaction } from "../db/transaction.ts";
import type {
  BudgetReservation,
  BundleCheckpoint,
  GeneratedOutput,
  OutboxClaim,
  Publication,
  Reconciliation,
  Run,
  RunInput,
  RunLease,
  RunStatus,
  UsageEvent,
} from "./contracts.ts";
import { sanitizeTracePayload, traceEventNames } from "../runtime/trace.ts";
import type {
  RecordUsageAttemptResult,
  UsageFailurePhase,
  UsageStatus,
} from "../runtime/usage-observer.ts";
import type { PublicationRejected } from "./publication-error.ts";

type RunRow = {
  id: string;
  input: RunInput;
  status: RunStatus;
  head_sha: string | null;
  check_run_id?: string | null;
  output: GeneratedOutput | null;
  attempts: number;
  owner_token: string;
  fence: string;
  approved_by?: string | null;
  approved_at?: Date | string | null;
  publication_attempts: number;
  publication_retry_at?: Date | string | null;
};
type PublicationRow = {
  id: string;
  run_id: string;
  marker: string;
  status: Publication["status"];
  external_id: string | null;
  created_at?: Date | string;
  uncertain_at?: Date | string | null;
  probe_count?: number;
};
const terminal = "'completed','held','superseded','failed'";
const maxPublicationAttempts = 3;
const maxRetryIntervalSeconds = 3_600;
const nonRetryablePreflight = new Set([
  "invalid_publication",
  "scm_auth",
  "scm_permission",
  "scm_repository_unavailable",
]);
const repositoryRecoveryLimit = 1;
const globalRecoveryLimit = 4;
const recoveryAdvisoryLock = "736498237402";
const probeIntervalsSeconds = [15, 60, 300, 900, 1_800] as const;
const reconciliationHorizonSeconds = 7_200;

/** Backoff for delivery retries: 30s, then 2min, bounded by a server-provided interval. */
function publicationBackoffSeconds(attempt: number): number {
  return Math.min(maxRetryIntervalSeconds, 30 * 4 ** Math.max(0, attempt - 1));
}

/** Application state is durable; no SQL transaction spans an external call. */
export class ExecutionStore {
  private readonly pool: Pool;
  constructor(pool: Pool) {
    this.pool = pool;
  }

  async claimOutbox(limit = 20): Promise<OutboxClaim[]> {
    boundedLimit(limit);
    return inTransaction(this.pool, async (client) => {
      await client.query(`UPDATE strivon.outbox_message SET failed_at=clock_timestamp(),last_error_code='dispatch_exhausted'
        WHERE consumer_accepted_at IS NULL AND failed_at IS NULL AND attempts>=8
        AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())
        AND (dispatched_at IS NULL OR dispatched_at<clock_timestamp()-interval '30 seconds')`);
      const result = await client.query<{
        id: string;
        lease_token: string;
        attempts: number;
        queue_job_id: string | null;
      }>(
        `WITH eligible AS (
        SELECT id FROM strivon.outbox_message WHERE consumer_accepted_at IS NULL AND failed_at IS NULL AND attempts<8
        AND available_at<=clock_timestamp() AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())
        AND (dispatched_at IS NULL OR dispatched_at<clock_timestamp()-interval '30 seconds')
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT $1)
        UPDATE strivon.outbox_message m SET lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '30 seconds',attempts=attempts+1
        FROM eligible e WHERE m.id=e.id RETURNING m.id,m.lease_token,m.attempts,m.queue_job_id`,
        [limit],
      );
      return result.rows.map((row) => ({
        id: row.id,
        token: row.lease_token,
        attempts: row.attempts,
        queueJobId: row.queue_job_id,
      }));
    });
  }

  async dispatched(claim: OutboxClaim, jobId: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE strivon.outbox_message SET queue_job_id=$3,dispatched_at=clock_timestamp(),
      lease_token=NULL,lease_expires_at=NULL,last_error_code=NULL WHERE id=$1 AND lease_token=$2
      AND lease_expires_at>clock_timestamp()`,
      [claim.id, claim.token, jobId],
    );
    return result.rowCount === 1;
  }

  async releaseOutbox(claim: OutboxClaim, code: string): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.outbox_message SET lease_token=NULL,lease_expires_at=NULL,
      available_at=clock_timestamp()+make_interval(secs=>LEAST(60,power(2,attempts)::integer)),last_error_code=$3
      WHERE id=$1 AND lease_token=$2 AND lease_expires_at>clock_timestamp()`,
      [claim.id, claim.token, safeCode(code)],
    );
  }

  async loadEnvelope(outboxId: string): Promise<{ sourceHost: string; dispatch: unknown }> {
    const result = await this.pool.query<{
      source_host: string;
      schema_version: number;
      payload: { schemaVersion?: unknown; dispatch?: unknown };
    }>(
      `SELECT d.source_host,o.schema_version,o.payload FROM strivon.outbox_message o
       JOIN strivon.webhook_delivery d ON d.id=o.delivery_id WHERE o.id=$1`,
      [outboxId],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.schema_version !== 1 ||
      row.payload.schemaVersion !== 1 ||
      !row.payload.dispatch
    ) {
      throw new AppError("invalid_work_envelope", "invalid persisted work envelope");
    }
    return { sourceHost: row.source_host, dispatch: row.payload.dispatch };
  }

  async accept(outboxId: string, inputs: RunInput[]): Promise<string[]> {
    for (const input of inputs) validateInput(input);
    return inTransaction(this.pool, async (client) => {
      const outbox = await client.query<{ consumer_accepted_at: Date | null }>(
        "SELECT consumer_accepted_at FROM strivon.outbox_message WHERE id=$1 FOR UPDATE",
        [outboxId],
      );
      if (!outbox.rows[0]) throw new AppError("work_not_found", "persisted work not found");
      if (outbox.rows[0].consumer_accepted_at === null) {
        for (const input of inputs) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO strivon.review_run
            (source_host,installation_id,owner,repository,pr_number,command,dedupe_key,input)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT ON CONSTRAINT run_identity DO NOTHING RETURNING id`,
            [...identity(input), input.command, input.dedupeKey, JSON.stringify(input)],
          );
          let runId = inserted.rows[0]?.id;
          if (!runId) {
            const existing = await client.query<{ id: string }>(
              `SELECT id FROM strivon.review_run
              WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5 AND command=$6 AND dedupe_key=$7`,
              [...identity(input), input.command, input.dedupeKey],
            );
            runId = existing.rows[0]?.id;
          }
          if (!runId) throw new AppError("run_not_found", "logical run unavailable");
          await client.query(
            "INSERT INTO strivon.outbox_run(outbox_id,run_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
            [outboxId, runId],
          );
          if (inserted.rows.length) await event(client, runId, "queued");
          if (input.command === "review" && input.requestedHead) {
            const superseded = await client.query<{ id: string }>(
              `UPDATE strivon.review_run
              SET status='superseded',last_error_code='superseded_by_newer_commit',
                  terminal_at=clock_timestamp(),owner_token=NULL,lease_expires_at=NULL
              WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
                AND pr_number=$5 AND command='review' AND id<>$6
                AND status IN ('queued','running','prepared')
                AND (input->>'requestedHead' IS DISTINCT FROM $7)
              RETURNING id`,
              [...identity(input), runId, input.requestedHead],
            );
            for (const stale of superseded.rows) {
              await event(client, stale.id, "superseded", {
                code: "superseded_by_newer_commit",
                replacedBy: runId,
              });
            }
          }
        }
        await client.query(
          `UPDATE strivon.outbox_message SET consumer_accepted_at=clock_timestamp(),
          failed_at=NULL,last_error_code=NULL,lease_token=NULL,lease_expires_at=NULL WHERE id=$1`,
          [outboxId],
        );
      }
      const linked = await client.query<{ run_id: string }>(
        "SELECT run_id FROM strivon.outbox_run WHERE outbox_id=$1 ORDER BY run_id",
        [outboxId],
      );
      return linked.rows.map((row) => row.run_id);
    });
  }

  async claimRun(runId: string): Promise<RunLease | null> {
    return inTransaction(this.pool, async (client) => {
      const exhausted = await client.query<{ id: string }>(
        `UPDATE strivon.review_run SET status='failed',terminal_at=clock_timestamp(),
        owner_token=NULL,lease_expires_at=NULL,last_error_code='attempts_exhausted' WHERE id=$1 AND status IN ('queued','running')
        AND output IS NULL AND attempts>=3 AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp()) RETURNING id`,
        [runId],
      );
      if (exhausted.rowCount) {
        await event(client, runId, "failed", { code: "attempts_exhausted" });
        return null;
      }
      const scopeRow = await client.query<{
        source_host: string;
        installation_id: string;
        owner: string;
        repository: string;
      }>(
        `SELECT r.source_host,r.installation_id,r.owner,r.repository
         FROM strivon.review_run r WHERE r.id=$1`,
        [runId],
      );
      const scope = scopeRow.rows[0];
      if (!scope) return null;
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        `${scope.source_host}:${scope.installation_id}:${scope.owner}:${scope.repository}`,
      ]);
      // Reload under the repository lock: terminal, owned or not-yet-eligible work is
      // rejected before any throttle decision is recorded.
      const candidate = await client.query<{
        status: RunStatus;
        execution_generation: number;
        leased: boolean;
        eligible: boolean;
        recovering: boolean;
      }>(
        `SELECT r.status,r.execution_generation,
         (r.lease_expires_at IS NOT NULL AND r.lease_expires_at>clock_timestamp()) AS leased,
         (r.schedule_after<=clock_timestamp()) AS eligible,
         EXISTS(SELECT 1 FROM strivon.publication_intent p
                WHERE p.run_id=r.id AND p.status<>'acknowledged') AS recovering
         FROM strivon.review_run r WHERE r.id=$1 FOR UPDATE`,
        [runId],
      );
      const current = candidate.rows[0];
      if (
        !current ||
        ["completed", "held", "superseded", "failed"].includes(current.status) ||
        current.leased ||
        !current.eligible
      ) {
        return null;
      }
      const limits = await client.query<{
        max_concurrent_runs: number;
        hourly_run_limit: number;
      }>(
        `SELECT max_concurrent_runs,hourly_run_limit FROM strivon.console_repository
         WHERE installation_id=$1 AND owner=$2 AND name=$3 ORDER BY synced_at DESC LIMIT 1`,
        [scope.installation_id, scope.owner, scope.repository],
      );
      const maxConcurrent = limits.rows[0]?.max_concurrent_runs ?? 2;
      const hourlyLimit = limits.rows[0]?.hourly_run_limit ?? 0;
      if (current.recovering) {
        // Recovery is a read-only lane: it never occupies a generation slot, even when
        // the intent still carries a live-looking run status.
        const recovery = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM strivon.review_run r
           WHERE r.source_host=$1 AND r.installation_id=$2 AND r.owner=$3 AND r.repository=$4
             AND r.id<>$5 AND r.lease_expires_at>clock_timestamp()
             AND EXISTS(SELECT 1 FROM strivon.publication_intent p
                        WHERE p.run_id=r.id AND p.status<>'acknowledged')`,
          [scope.source_host, scope.installation_id, scope.owner, scope.repository, runId],
        );
        if (Number(recovery.rows[0]?.count ?? 0) >= repositoryRecoveryLimit) {
          await client.query(
            `UPDATE strivon.review_run SET schedule_after=GREATEST(schedule_after,clock_timestamp()+interval '10 seconds')
             WHERE id=$1 AND status NOT IN (${terminal})
               AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())`,
            [runId],
          );
          await event(client, runId, "throttled", { code: "recovery_lane_busy" });
          return null;
        }
        await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [recoveryAdvisoryLock]);
        const global = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM strivon.review_run r
           WHERE r.id<>$1 AND r.lease_expires_at>clock_timestamp()
             AND EXISTS(SELECT 1 FROM strivon.publication_intent p
                        WHERE p.run_id=r.id AND p.status<>'acknowledged')`,
          [runId],
        );
        if (Number(global.rows[0]?.count ?? 0) >= globalRecoveryLimit) {
          await client.query(
            `UPDATE strivon.review_run SET schedule_after=GREATEST(schedule_after,clock_timestamp()+interval '10 seconds')
             WHERE id=$1 AND status NOT IN (${terminal})
               AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())`,
            [runId],
          );
          await event(client, runId, "throttled", { code: "recovery_lane_busy" });
          return null;
        }
      } else {
        // Only live, leased execution occupies a generation slot. Idle prepared work,
        // expired leases and waiting reconciliation do not.
        const active = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM strivon.review_run
           WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
             AND id<>$5 AND status IN ('running','prepared','publishing')
             AND lease_expires_at>clock_timestamp()`,
          [scope.source_host, scope.installation_id, scope.owner, scope.repository, runId],
        );
        if (Number(active.rows[0]?.count ?? 0) >= maxConcurrent) {
          // Throttled runs are deferred without consuming a retry attempt.
          await client.query(
            `UPDATE strivon.review_run SET schedule_after=GREATEST(schedule_after,clock_timestamp()+interval '2 seconds')
             WHERE id=$1 AND status IN ('queued','running') AND output IS NULL
               AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())`,
            [runId],
          );
          await event(client, runId, "throttled", { code: "per_repo_concurrency_limit" });
          return null;
        }
        if (hourlyLimit > 0) {
          const hourly = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM strivon.run_start
             WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
               AND started_at > clock_timestamp()-interval '1 hour'
               AND NOT (run_id=$5 AND execution_generation=$6)`,
            [
              scope.source_host,
              scope.installation_id,
              scope.owner,
              scope.repository,
              runId,
              current.execution_generation,
            ],
          );
          const used = Number(hourly.rows[0]?.count ?? 0);
          if (used >= hourlyLimit) {
            // Wait for the start whose expiry actually opens a slot: with N counted
            // starts and limit L, N-L+1 must expire, so target the (N-L)-th oldest.
            const wait = await client.query<{ wait_seconds: string | null }>(
              `SELECT EXTRACT(EPOCH FROM (
                 (SELECT started_at FROM strivon.run_start
                  WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
                    AND started_at > clock_timestamp()-interval '1 hour'
                    AND NOT (run_id=$5 AND execution_generation=$6)
                  ORDER BY started_at OFFSET $7 LIMIT 1)
                 + interval '1 hour' - clock_timestamp()))::text AS wait_seconds`,
              [
                scope.source_host,
                scope.installation_id,
                scope.owner,
                scope.repository,
                runId,
                current.execution_generation,
                Math.max(0, used - hourlyLimit),
              ],
            );
            const parsedWait = Number(wait.rows[0]?.wait_seconds);
            const base = Number.isFinite(parsedWait) && parsedWait > 0 ? parsedWait : 60;
            const jitter =
              createHash("sha256").update(`${runId}:hourly:${used}`).digest()[0]! % 5;
            const delay = Math.max(1, Math.ceil(base) + jitter);
            await client.query(
              `UPDATE strivon.review_run SET schedule_after=GREATEST(schedule_after,clock_timestamp()+make_interval(secs=>$2))
               WHERE id=$1 AND status NOT IN (${terminal})
                 AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())`,
              [runId, delay],
            );
            await event(client, runId, "throttled", {
              code: "hourly_run_limit_exceeded",
              retryAfterSeconds: delay,
            });
            return null;
          }
        }
      }
      const result = await client.query<RunRow>(
        `UPDATE strivon.review_run SET owner_token=gen_random_uuid(),fence=fence+1,
        lease_expires_at=clock_timestamp()+interval '60 seconds',first_started_at=COALESCE(first_started_at,clock_timestamp()),
        attempts=attempts+CASE WHEN output IS NULL THEN 1 ELSE 0 END,
        status=CASE WHEN output IS NULL THEN 'running' ELSE status END
        WHERE id=$1 AND status NOT IN (${terminal})
          AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())
          AND schedule_after<=clock_timestamp() RETURNING *`,
        [runId],
      );
      const row = result.rows[0];
      if (!row) return null;
      // The start is recorded in the same transaction as the claim. Automatic retries and
      // recovery reuse the generation row; an explicit replay increments the generation.
      await client.query(
        `INSERT INTO strivon.run_start
         (run_id,execution_generation,source_host,installation_id,owner,repository)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (run_id,execution_generation) DO NOTHING`,
        [
          runId,
          current.execution_generation,
          scope.source_host,
          scope.installation_id,
          scope.owner,
          scope.repository,
        ],
      );
      await event(client, runId, "claimed", { fence: Number(row.fence) });
      return { run: mapRun(row), token: row.owner_token, fence: Number(row.fence) };
    });
  }

  async renew(lease: RunLease): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()+interval '60 seconds'
      WHERE id=$1 AND owner_token=$2 AND fence=$3 AND lease_expires_at>clock_timestamp() AND status NOT IN (${terminal})`,
      leaseArgs(lease),
    );
    return result.rowCount === 1;
  }

  async setHead(lease: RunLease, head: string): Promise<void> {
    if (!head || head.length > 128) throw new AppError("invalid_head", "invalid review head");
    await this.change(
      lease,
      "UPDATE strivon.review_run SET head_sha=$4",
      [head],
      "head_selected",
      {},
      "AND status='running'",
    );
    lease.run.headSha = head;
  }

  async setCheckRunId(lease: RunLease, checkRunId: string): Promise<void> {
    if (!checkRunId || checkRunId.length > 128)
      throw new AppError("invalid_check_run_id", "invalid check run id");
    await this.change(
      lease,
      "UPDATE strivon.review_run SET check_run_id=$4",
      [checkRunId],
      "check_run_linked",
      { checkRunId },
    );
    lease.run.checkRunId = checkRunId;
  }

  async saveOutput(lease: RunLease, output: GeneratedOutput): Promise<void> {
    const value = JSON.stringify(output);
    if (Buffer.byteLength(value) > 262_144)
      throw new AppError("output_too_large", "generated output too large");
    await this.change(
      lease,
      "UPDATE strivon.review_run SET output=$4::jsonb,status='prepared'",
      [value],
      "prepared",
      {},
      "AND status='running' AND output IS NULL AND head_sha IS NOT NULL",
    );
    lease.run.output = output;
    lease.run.status = "prepared";
  }

  async loadBundleCheckpoints(runId: string, headSha: string): Promise<BundleCheckpoint[]> {
    const result = await this.pool.query<{
      bundle_index: number;
      head_sha: string;
      bundle_key: string;
      result: unknown;
    }>(
      `SELECT bundle_index,head_sha,bundle_key,result
       FROM strivon.review_bundle_checkpoint
       WHERE run_id=$1 AND head_sha=$2
       ORDER BY bundle_index ASC`,
      [runId, headSha],
    );
    return result.rows.map((row) => {
      const data =
        row.result && typeof row.result === "object" && !Array.isArray(row.result)
          ? (row.result as Record<string, unknown>)
          : {};
      return {
        bundleIndex: Number(row.bundle_index),
        headSha: row.head_sha,
        bundleKey: row.bundle_key,
        body: typeof data.body === "string" ? data.body : "",
        findings: Array.isArray(data.findings)
          ? (data.findings as BundleCheckpoint["findings"])
          : [],
        partial: Boolean(data.partial),
        usage:
          data.usage && typeof data.usage === "object" && !Array.isArray(data.usage)
            ? (data.usage as BundleCheckpoint["usage"])
            : null,
        toolEvidence: Array.isArray(data.toolEvidence)
          ? data.toolEvidence.filter((entry): entry is string => typeof entry === "string")
          : [],
        ...(data.evidenceManifest &&
        typeof data.evidenceManifest === "object" &&
        !Array.isArray(data.evidenceManifest)
          ? { evidenceManifest: data.evidenceManifest as BundleCheckpoint["evidenceManifest"] }
          : {}),
      };
    });
  }

  async saveBundleCheckpoint(lease: RunLease, checkpoint: BundleCheckpoint): Promise<void> {
    const payload = JSON.stringify({
      body: checkpoint.body,
      findings: checkpoint.findings,
      partial: checkpoint.partial,
      usage: checkpoint.usage,
      toolEvidence: checkpoint.toolEvidence,
      ...(checkpoint.evidenceManifest ? { evidenceManifest: checkpoint.evidenceManifest } : {}),
    });
    if (Buffer.byteLength(payload, "utf8") > 256_000) {
      throw new AppError("invalid_checkpoint", "bundle checkpoint exceeds size limit");
    }
    await inTransaction(this.pool, async (client) => {
      await requireLease(client, lease);
      await client.query(
        `INSERT INTO strivon.review_bundle_checkpoint
         (run_id,bundle_index,head_sha,bundle_key,result,created_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,clock_timestamp())
         ON CONFLICT (run_id,bundle_index) DO UPDATE
           SET head_sha=EXCLUDED.head_sha,
               bundle_key=EXCLUDED.bundle_key,
               result=EXCLUDED.result,
               created_at=clock_timestamp()`,
        [lease.run.id, checkpoint.bundleIndex, checkpoint.headSha, checkpoint.bundleKey, payload],
      );
    });
  }

  async finish(
    lease: RunLease,
    status: "held" | "superseded" | "failed",
    code: string,
  ): Promise<void> {
    await this.change(
      lease,
      "UPDATE strivon.review_run SET status=$4,last_error_code=$5,terminal_at=clock_timestamp(),owner_token=NULL,lease_expires_at=NULL",
      [status, safeCode(code)],
      status,
      { code: safeCode(code) },
      "AND status NOT IN ('publishing','reconciling')",
    );
    lease.run.status = status;
  }

  async completeDryRun(lease: RunLease): Promise<void> {
    await this.change(
      lease,
      "UPDATE strivon.review_run SET status='completed',terminal_at=clock_timestamp(),last_error_code='dry_run',owner_token=NULL,lease_expires_at=NULL",
      [],
      "dry_run_completed",
      {},
      "AND status='prepared' AND output IS NOT NULL",
    );
    lease.run.status = "completed";
  }

  async releaseRun(lease: RunLease, code: string): Promise<void> {
    await this.change(
      lease,
      `UPDATE strivon.review_run SET status=CASE WHEN status IN ('publishing','reconciling') THEN 'reconciling'
      WHEN output IS NOT NULL THEN 'prepared' ELSE 'queued' END,owner_token=NULL,lease_expires_at=NULL,last_error_code=$4`,
      [safeCode(code)],
      "released",
      { code: safeCode(code) },
    );
  }

  async preparePublication(lease: RunLease): Promise<Publication | null> {
    return inTransaction(this.pool, async (client) => {
      const row = await requireLease(client, lease);
      const existing = await client.query<PublicationRow>(
        "SELECT * FROM strivon.publication_intent WHERE run_id=$1",
        [lease.run.id],
      );
      if (existing.rows[0]) return mapPublication(existing.rows[0]);
      if (row.status !== "prepared" || row.output === null || row.head_sha === null) {
        throw new AppError("run_not_prepared", "review output is not ready for publication");
      }
      const gate = await client.query(
        `INSERT INTO strivon.publication_gate
        (source_host,installation_id,owner,repository,pr_number,run_id) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT DO NOTHING RETURNING run_id`,
        [...identity(row.input), row.id],
      );
      if (!gate.rowCount) return null;
      const intent = await client.query<PublicationRow>(
        `INSERT INTO strivon.publication_intent(run_id,marker,status)
        VALUES ($1,$2,'inflight') RETURNING *`,
        [row.id, `<!-- strivon:run:${row.id} -->`],
      );
      await client.query("UPDATE strivon.review_run SET status='publishing' WHERE id=$1", [row.id]);
      await event(client, row.id, "publishing");
      lease.run.status = "publishing";
      return mapPublication(intent.rows[0]!);
    });
  }

  async getPublication(runId: string): Promise<Publication | null> {
    const result = await this.pool.query<PublicationRow>(
      "SELECT * FROM strivon.publication_intent WHERE run_id=$1",
      [runId],
    );
    return result.rows[0] ? mapPublication(result.rows[0]) : null;
  }

  /**
   * Persists the outcome of one bounded reconciliation probe. A found marker is the only
   * outcome that acknowledges the write; everything else schedules the next probe or the
   * horizon hold, always before the lease is released.
   */
  async recordReconciliation(
    lease: RunLease,
    result: Reconciliation | { kind: "error" },
  ): Promise<"found" | "scheduled" | "held"> {
    return inTransaction(this.pool, async (client) => {
      await requireLease(client, lease);
      const intent = await client.query<PublicationRow>(
        "SELECT * FROM strivon.publication_intent WHERE run_id=$1 FOR UPDATE",
        [lease.run.id],
      );
      const row = intent.rows[0];
      if (!row) throw new AppError("publication_not_found", "publication intent unavailable");
      if (row.status === "acknowledged") return "found";
      if (result.kind === "found") {
        await client.query(
          `UPDATE strivon.publication_intent SET status='acknowledged',external_id=$2,
          acknowledged_at=clock_timestamp(),last_probe_at=clock_timestamp(),last_probe_outcome='found'
          WHERE run_id=$1`,
          [lease.run.id, result.externalId],
        );
        await client.query(
          `UPDATE strivon.review_run SET status='completed',terminal_at=clock_timestamp(),
          published_at=clock_timestamp(),owner_token=NULL,lease_expires_at=NULL,
          publication_attempts=0,publication_retry_at=NULL WHERE id=$1`,
          [lease.run.id],
        );
        await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]);
        await event(client, lease.run.id, "completed");
        lease.run.status = "completed";
        return "found";
      }
      const probed = await client.query<{ probe_count: number; elapsed_seconds: string }>(
        `UPDATE strivon.publication_intent
         SET status='uncertain',uncertain_at=COALESCE(uncertain_at,created_at),
             probe_count=probe_count+1,last_probe_at=clock_timestamp(),last_probe_outcome=$2
         WHERE run_id=$1
         RETURNING probe_count,
           EXTRACT(EPOCH FROM (clock_timestamp()-uncertain_at))::text AS elapsed_seconds`,
        [lease.run.id, result.kind],
      );
      const probeCount = probed.rows[0]!.probe_count;
      const elapsed = Number(probed.rows[0]!.elapsed_seconds);
      if (!Number.isFinite(elapsed) || elapsed >= reconciliationHorizonSeconds) {
        // Stop automatic polling. The PR stays protected by its gate and intent until an
        // operator resolves it, and the run releases all execution capacity.
        await client.query(
          `UPDATE strivon.review_run SET status='held',terminal_at=clock_timestamp(),
          last_error_code='publication_resolution_required',owner_token=NULL,
          lease_expires_at=NULL WHERE id=$1`,
          [lease.run.id],
        );
        await event(client, lease.run.id, "publication_resolution_required", {
          probeCount,
          lastOutcome: result.kind,
        });
        lease.run.status = "held";
        return "held";
      }
      const delay = Math.max(
        1,
        Math.min(
          probeDelaySeconds(probeCount, lease.run.id),
          reconciliationHorizonSeconds - elapsed,
        ),
      );
      await client.query(
        `UPDATE strivon.review_run SET status='reconciling',owner_token=NULL,
        lease_expires_at=NULL,schedule_after=clock_timestamp()+make_interval(secs=>$2)
        WHERE id=$1`,
        [lease.run.id, delay],
      );
      await client.query(
        `UPDATE strivon.publication_intent SET next_probe_at=clock_timestamp()+make_interval(secs=>$2)
        WHERE run_id=$1`,
        [lease.run.id, delay],
      );
      await event(client, lease.run.id, "publication_probe_scheduled", {
        outcome: result.kind,
        probeCount,
        retryAfterSeconds: Math.round(delay),
      });
      lease.run.status = "reconciling";
      return "scheduled";
    });
  }

  /** Only for a proven local/preflight failure before any remote mutation was started. */
  async rejectPublication(lease: RunLease, code: string): Promise<void> {
    await inTransaction(this.pool, async (client) => {
      const run = await requireLease(client, lease);
      const intent = await client.query<PublicationRow>(
        "SELECT * FROM strivon.publication_intent WHERE run_id=$1 FOR UPDATE",
        [lease.run.id],
      );
      if (run.status !== "publishing" || intent.rows[0]?.status !== "inflight") {
        throw new AppError(
          "publication_not_rejectable",
          "publication outcome requires reconciliation",
        );
      }
      const attempts = run.publication_attempts + 1;
      const permanent = nonRetryablePreflight.has(code);
      if (!permanent && attempts < maxPublicationAttempts) {
        await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]);
        await client.query("DELETE FROM strivon.publication_intent WHERE run_id=$1", [lease.run.id]);
        const delay = publicationBackoffSeconds(attempts);
        await client.query(
          `UPDATE strivon.review_run SET status='prepared',owner_token=NULL,lease_expires_at=NULL,
          publication_attempts=$2,publication_retry_at=clock_timestamp()+make_interval(secs=>$3),
          schedule_after=clock_timestamp()+make_interval(secs=>$3),last_error_code=$4 WHERE id=$1`,
          [lease.run.id, attempts, delay, safeCode(code)],
        );
        await event(client, lease.run.id, "publication_not_sent", {
          code: safeCode(code),
          attempt: attempts,
        });
        await event(client, lease.run.id, "publication_retry_scheduled", {
          code: safeCode(code),
          attempt: attempts,
          retryAfterSeconds: delay,
        });
        lease.run.status = "prepared";
        return;
      }
      await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]);
      await client.query("DELETE FROM strivon.publication_intent WHERE run_id=$1", [lease.run.id]);
      const status = code === "invalid_publication" ? "failed" : "held";
      const terminalCode = permanent ? safeCode(code) : "publication_retries_exhausted";
      await client.query(
        `UPDATE strivon.review_run SET status=$2,terminal_at=clock_timestamp(),owner_token=NULL,
        lease_expires_at=NULL,publication_attempts=$3,publication_retry_at=NULL,last_error_code=$4
        WHERE id=$1`,
        [lease.run.id, status, attempts, terminalCode],
      );
      await event(client, lease.run.id, "publication_held", {
        code: terminalCode,
        attempt: attempts,
      });
      lease.run.status = status;
    });
  }

  /**
   * Fenced transition for a remote refusal that proves the mutation did not happen.
   * Retryable refusals keep the intent and gate and schedule one bounded retry; definitive
   * refusals retire the intent, release only this run's gate and leave a terminal outcome.
   */
  async recordPublicationRejection(
    lease: RunLease,
    rejection: PublicationRejected,
  ): Promise<void> {
    await inTransaction(this.pool, async (client) => {
      const run = await requireLease(client, lease);
      const intent = await client.query<PublicationRow>(
        "SELECT * FROM strivon.publication_intent WHERE run_id=$1 FOR UPDATE",
        [lease.run.id],
      );
      if (!["publishing", "prepared"].includes(run.status) || intent.rows[0]?.status !== "inflight") {
        throw new AppError(
          "publication_not_rejectable",
          "publication outcome requires reconciliation",
        );
      }
      await client.query(
        `UPDATE strivon.publication_intent SET last_rejection=$2,last_status=$3
        WHERE run_id=$1 AND status='inflight'`,
        [lease.run.id, rejection.reason, rejection.status],
      );
      const attempts = run.publication_attempts + 1;
      if (rejection.retry === "after_interval" && attempts < maxPublicationAttempts) {
        const delay = Math.min(
          maxRetryIntervalSeconds,
          Math.max(publicationBackoffSeconds(attempts), rejection.retryAfterSeconds ?? 0),
        );
        await client.query(
          `UPDATE strivon.review_run SET status='prepared',owner_token=NULL,lease_expires_at=NULL,
          publication_attempts=$2,publication_retry_at=clock_timestamp()+make_interval(secs=>$3),
          schedule_after=clock_timestamp()+make_interval(secs=>$3),last_error_code=$4 WHERE id=$1`,
          [lease.run.id, attempts, delay, rejection.reason],
        );
        await event(client, lease.run.id, "publication_retry_scheduled", {
          reason: rejection.reason,
          operation: rejection.operation,
          status: rejection.status,
          attempt: attempts,
          retryAfterSeconds: delay,
        });
        lease.run.status = "prepared";
        return;
      }
      await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]);
      await client.query("DELETE FROM strivon.publication_intent WHERE run_id=$1", [lease.run.id]);
      const status = rejection.outcome === "invalid_payload" ? "failed" : "held";
      const code =
        rejection.retry === "after_interval"
          ? "publication_retries_exhausted"
          : rejection.reason;
      await client.query(
        `UPDATE strivon.review_run SET status=$2,terminal_at=clock_timestamp(),owner_token=NULL,
        lease_expires_at=NULL,publication_attempts=$3,publication_retry_at=NULL,last_error_code=$4
        WHERE id=$1`,
        [lease.run.id, status, attempts, code],
      );
      await event(client, lease.run.id, "publication_rejected", {
        reason: rejection.reason,
        operation: rejection.operation,
        status: rejection.status,
        outcome: rejection.outcome,
        attempt: attempts,
      });
      lease.run.status = status;
    });
  }

  /** True when a prepared run has a proven-safe delivery retry that is due. */
  async publicationRetryDue(runId: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM strivon.review_run
       WHERE id=$1 AND publication_retry_at IS NOT NULL
         AND publication_retry_at<=clock_timestamp()`,
      [runId],
    );
    return result.rowCount === 1;
  }

  async acknowledge(lease: RunLease, externalId: string): Promise<void> {
    if (!externalId || externalId.length > 256)
      throw new AppError("invalid_acknowledgement", "invalid publication acknowledgement");
    await inTransaction(this.pool, async (client) => {
      await requireLease(client, lease);
      const intent = await client.query(
        `UPDATE strivon.publication_intent SET status='acknowledged',external_id=$2,
        acknowledged_at=clock_timestamp() WHERE run_id=$1 AND status IN ('inflight','uncertain') RETURNING id`,
        [lease.run.id, externalId],
      );
      if (intent.rowCount !== 1)
        throw new AppError("publication_not_found", "publication intent unavailable");
      await client.query(
        `UPDATE strivon.review_run SET status='completed',terminal_at=clock_timestamp(),published_at=clock_timestamp(),
        owner_token=NULL,lease_expires_at=NULL,publication_attempts=0,publication_retry_at=NULL WHERE id=$1`,
        [lease.run.id],
      );
      await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]);
      await event(client, lease.run.id, "completed");
      lease.run.status = "completed";
    });
  }

  /** Atomically checks monthly per-repo/org spend caps before a model call starts. */
  async checkBudgetCap(run: Run): Promise<{
    allowed: boolean;
    policy: "hold" | "fallback";
    limitUsd?: number;
    spentUsd?: number;
  }> {
    return inTransaction(this.pool, async (client) => {
      const config = await loadBudgetConfig(client, run);
      if (!config) return { allowed: true, policy: "hold" as const };
      if (config.limitUsd === null) return { allowed: true, policy: config.policy };
      const spentUsd = await queryMonthlySpentUsd(client, {
        usingRepoBudget: config.usingRepoBudget,
        orgId: config.orgId,
        installationId: run.installationId,
        owner: run.owner,
        repository: run.repository,
      });
      if (spentUsd >= config.limitUsd) {
        return {
          allowed: config.policy === "fallback",
          policy: config.policy,
          limitUsd: config.limitUsd,
          spentUsd,
        };
      }
      return { allowed: true, policy: config.policy, limitUsd: config.limitUsd, spentUsd };
    });
  }

  /**
   * Atomically reserves estimated spend against the monthly repo/org cap before a model
   * call starts, preventing concurrent runs from breaching the limit together.
   */
  async reserveBudget(run: Run, estimatedUsd = 0.25): Promise<BudgetReservation> {
    const safeEstimate =
      Number.isFinite(estimatedUsd) && estimatedUsd >= 0 ? estimatedUsd : 0.25;
    return inTransaction(this.pool, async (client) => {
      const config = await loadBudgetConfig(client, run);
      if (!config) return { allowed: true, policy: "hold" };
      const spentUsd = await queryMonthlySpentUsd(client, {
        usingRepoBudget: config.usingRepoBudget,
        orgId: config.orgId,
        installationId: run.installationId,
        owner: run.owner,
        repository: run.repository,
      });
      if (config.limitUsd !== null && spentUsd + safeEstimate > config.limitUsd) {
        if (config.policy !== "fallback") {
          return {
            allowed: false,
            policy: "hold",
            limitUsd: config.limitUsd,
            spentUsd,
            reason: "monthly_budget_exceeded",
          };
        }
      }
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO strivon.budget_reservation
         (run_id,org_id,installation_id,owner,repository,reserved_usd,status)
         VALUES ($1,$2,$3,$4,$5,$6,'reserved')
         RETURNING id`,
        [run.id, config.orgId, run.installationId, run.owner, run.repository, safeEstimate],
      );
      return {
        allowed: true,
        policy: config.policy,
        reservationId: inserted.rows[0]!.id,
        ...(config.limitUsd !== null ? { limitUsd: config.limitUsd } : {}),
        spentUsd,
      };
    });
  }

  /**
   * Settles an active budget reservation. Storing NULL for actualUsd keeps the conservative
   * reserved_usd estimate counted for non-completed runs via COALESCE(actual_usd, reserved_usd).
   */
  async settleBudget(reservationId: string, actualUsd: number | null): Promise<void> {
    const safeActual =
      actualUsd !== null && Number.isFinite(actualUsd) && actualUsd >= 0 ? actualUsd : null;
    await this.pool.query(
      `UPDATE strivon.budget_reservation
       SET status='settled',actual_usd=$2,settled_at=clock_timestamp()
       WHERE id=$1 AND status='reserved'`,
      [reservationId, safeActual],
    );
  }

  /** Releases an active reservation when a model call never started or incurred no spend. */
  async releaseBudget(reservationId: string): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.budget_reservation
       SET status='released',settled_at=clock_timestamp()
       WHERE id=$1 AND status='reserved'`,
      [reservationId],
    );
  }

  /**
   * Records a durable pre-dispatch attempt intent bound to the current run lease.
   * Returns existing status on conflict so callers never treat a duplicate insert as fresh authorization.
   */
  async recordUsageAttemptSent(
    lease: RunLease,
    reservationId: string | null,
    event: UsageEvent,
    reservedMicros: string,
  ): Promise<RecordUsageAttemptResult> {
    const safeReserved = /^\d+$/.test(reservedMicros) ? reservedMicros : "0";
    return inTransaction(this.pool, async (client) => {
      await requireLease(client, lease);
      const inserted = await client.query<{ status: UsageStatus }>(
        `INSERT INTO strivon.usage_attempt
         (run_id,call_id,logical_step_id,reservation_id,lease_epoch,route_key,phase,
          attempt_ordinal,failure_phase,request_bytes,predicted_input,output_limit,reserved_micros,pricing_version,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::bigint,$14,'sent')
         ON CONFLICT (run_id,call_id) DO NOTHING
         RETURNING status`,
        [
          lease.run.id,
          event.callId,
          event.logicalStepId,
          reservationId,
          lease.fence,
          event.routeKey,
          event.phase,
          event.attemptOrdinal ?? 1,
          event.failurePhase ?? null,
          Math.max(0, Math.trunc(event.requestBytes)),
          Math.max(0, Math.trunc(event.predictedInput)),
          Math.max(0, Math.trunc(event.outputLimit)),
          safeReserved,
          event.pricingVersion ?? null,
        ],
      );
      if ((inserted.rowCount ?? 0) === 1 && inserted.rows[0]) {
        return { ok: true, inserted: true, status: inserted.rows[0].status };
      }
      const existing = await client.query<{ status: UsageStatus }>(
        `SELECT status FROM strivon.usage_attempt WHERE run_id=$1 AND call_id=$2`,
        [lease.run.id, event.callId],
      );
      return {
        ok: true,
        inserted: false,
        existingStatus: existing.rows[0]?.status ?? "sent",
      };
    });
  }

  /**
   * Idempotently settles a usage attempt. `known` and `released` are terminal;
   * `uncertain` may transition once to `known` during reconciliation.
   */
  async settleUsageAttempt(
    runId: string,
    callId: string,
    update: {
      status: "known" | "uncertain" | "released";
      measuredInput?: number | null;
      ordinary?: number | null;
      read?: number | null;
      write?: number | null;
      generated?: number | null;
      costMicros?: string | null;
      pricingVersion?: string | null;
      failurePhase?: UsageFailurePhase | null;
    },
  ): Promise<{ updated: boolean }> {
    const safeCost =
      update.costMicros !== null &&
      update.costMicros !== undefined &&
      /^\d+$/.test(update.costMicros)
        ? update.costMicros
        : null;
    const allowedFrom =
      update.status === "known"
        ? `status IN ('reserved','sent','uncertain')`
        : `status IN ('reserved','sent')`;
    const res = await this.pool.query(
      `UPDATE strivon.usage_attempt
       SET status=$3,
           measured_input=COALESCE($4, measured_input),
           ordinary_tokens=COALESCE($5, ordinary_tokens),
           cache_read_tokens=COALESCE($6, cache_read_tokens),
           cache_write_tokens=COALESCE($7, cache_write_tokens),
           generated_tokens=COALESCE($8, generated_tokens),
           cost_micros=COALESCE($9::bigint, cost_micros),
           pricing_version=COALESCE($10, pricing_version),
           failure_phase=COALESCE($11, failure_phase),
           settled_at=clock_timestamp()
       WHERE run_id=$1 AND call_id=$2 AND ${allowedFrom}`,
      [
        runId,
        callId,
        update.status,
        update.measuredInput ?? null,
        update.ordinary ?? null,
        update.read ?? null,
        update.write ?? null,
        update.generated ?? null,
        safeCost,
        update.pricingVersion ?? null,
        update.failurePhase ?? null,
      ],
    );
    return { updated: (res.rowCount ?? 0) > 0 };
  }

  /** Summarizes durable attempt counts and integer microdollar totals for a run. */
  async loadRunUsageJournalSummary(runId: string): Promise<{
    attemptCount: number;
    knownMicros: string;
    uncertainHoldMicros: string;
  }> {
    const result = await this.pool.query<{
      attempt_count: string;
      known_micros: string;
      uncertain_hold_micros: string;
    }>(
      `SELECT
         count(*)::text AS attempt_count,
         COALESCE(sum(CASE WHEN status='known' THEN COALESCE(cost_micros, reserved_micros) ELSE 0 END), 0)::text AS known_micros,
         COALESCE(sum(CASE WHEN status IN ('sent','uncertain') THEN reserved_micros ELSE 0 END), 0)::text AS uncertain_hold_micros
       FROM strivon.usage_attempt
       WHERE run_id=$1`,
      [runId],
    );
    const row = result.rows[0];
    return {
      attemptCount: Number(row?.attempt_count ?? 0),
      knownMicros: row?.known_micros ?? "0",
      uncertainHoldMicros: row?.uncertain_hold_micros ?? "0",
    };
  }

  /**
   * Loads full authoritative ledger state including optional slot count,
   * released count, and unique attempt IDs for replay deduplication.
   */
  async loadRunUsageLedgerState(runId: string): Promise<{
    attemptCount: number;
    knownMicros: string;
    uncertainHoldMicros: string;
    releasedCount: number;
    optionalAttemptsUsed: number;
    attemptIds: string[];
  }> {
    const [summaryRes, idsRes] = await Promise.all([
      this.pool.query<{
        attempt_count: string;
        known_micros: string;
        uncertain_hold_micros: string;
        released_count: string;
        optional_used: string;
      }>(
        `SELECT
           count(*)::text AS attempt_count,
           COALESCE(sum(CASE WHEN status='known' THEN COALESCE(cost_micros, reserved_micros) ELSE 0 END), 0)::text AS known_micros,
           COALESCE(sum(CASE WHEN status IN ('reserved','sent','uncertain') THEN reserved_micros ELSE 0 END), 0)::text AS uncertain_hold_micros,
           count(*) FILTER (WHERE status='released')::text AS released_count,
           count(*) FILTER (WHERE phase IN ('compact','join') AND status <> 'released')::text AS optional_used
         FROM strivon.usage_attempt
         WHERE run_id=$1`,
        [runId],
      ),
      this.pool.query<{ call_id: string }>(
        `SELECT call_id FROM strivon.usage_attempt WHERE run_id=$1 ORDER BY call_id`,
        [runId],
      ),
    ]);
    const row = summaryRes.rows[0];
    return {
      attemptCount: Number(row?.attempt_count ?? 0),
      knownMicros: row?.known_micros ?? "0",
      uncertainHoldMicros: row?.uncertain_hold_micros ?? "0",
      releasedCount: Number(row?.released_count ?? 0),
      optionalAttemptsUsed: Number(row?.optional_used ?? 0),
      attemptIds: idsRes.rows.map((entry) => entry.call_id),
    };
  }

  /**
   * Transactionally reserves an optional attempt (`compact` or `join`) under the
   * run budget row lock, guaranteeing at-most-once slot allocation across workers.
   */
  async reserveOptionalAttempt(
    lease: RunLease,
    reservationId: string | null,
    event: UsageEvent,
    reservedMicros: string | null,
    limits: {
      maxOptionalCalls: number;
      capMicros: string | null;
      finalReserveMicros: string;
    },
  ): Promise<
    | { allowed: true; inserted: true }
    | {
        allowed: false;
        reason: "duplicate_attempt" | "optional_limit" | "budget" | "unknown_cost_bound";
        existingStatus?: UsageStatus;
      }
  > {
    return inTransaction(this.pool, async (client) => {
      await client.query(`SELECT id FROM strivon.review_run WHERE id=$1 FOR UPDATE`, [
        lease.run.id,
      ]);
      await requireLease(client, lease);
      const existing = await client.query<{ status: UsageStatus }>(
        `SELECT status FROM strivon.usage_attempt WHERE run_id=$1 AND call_id=$2`,
        [lease.run.id, event.callId],
      );
      if ((existing.rowCount ?? 0) > 0 && existing.rows[0]) {
        return {
          allowed: false as const,
          reason: "duplicate_attempt" as const,
          existingStatus: existing.rows[0].status,
        };
      }
      const stateRes = await client.query<{
        used_and_held: string;
        optional_used: string;
      }>(
        `SELECT
           COALESCE(sum(CASE
             WHEN status='known' THEN COALESCE(cost_micros, reserved_micros)
             WHEN status IN ('reserved','sent','uncertain') THEN reserved_micros
             ELSE 0
           END), 0)::text AS used_and_held,
           count(*) FILTER (WHERE phase IN ('compact','join') AND status <> 'released')::text AS optional_used
         FROM strivon.usage_attempt
         WHERE run_id=$1`,
        [lease.run.id],
      );
      const usedAndHeld = BigInt(stateRes.rows[0]?.used_and_held ?? "0");
      const optionalUsed = Number(stateRes.rows[0]?.optional_used ?? 0);
      if (optionalUsed >= Math.max(0, Math.trunc(limits.maxOptionalCalls))) {
        return { allowed: false as const, reason: "optional_limit" as const };
      }
      const safeCap =
        limits.capMicros !== null && /^\d+$/.test(limits.capMicros)
          ? BigInt(limits.capMicros)
          : null;
      const safeFinalReserve = /^\d+$/.test(limits.finalReserveMicros)
        ? BigInt(limits.finalReserveMicros)
        : 0n;
      const safeReserved =
        reservedMicros !== null && /^\d+$/.test(reservedMicros) ? BigInt(reservedMicros) : null;
      if (safeCap !== null) {
        if (safeReserved === null) {
          return { allowed: false as const, reason: "unknown_cost_bound" as const };
        }
        if (usedAndHeld + safeReserved + safeFinalReserve > safeCap) {
          return { allowed: false as const, reason: "budget" as const };
        }
      }
      await client.query(
        `INSERT INTO strivon.usage_attempt
         (run_id,call_id,logical_step_id,reservation_id,lease_epoch,route_key,phase,
          attempt_ordinal,failure_phase,request_bytes,predicted_input,output_limit,reserved_micros,pricing_version,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::bigint,$14,'sent')`,
        [
          lease.run.id,
          event.callId,
          event.logicalStepId,
          reservationId,
          lease.fence,
          event.routeKey,
          event.phase,
          event.attemptOrdinal ?? 1,
          event.failurePhase ?? null,
          Math.max(0, Math.trunc(event.requestBytes)),
          Math.max(0, Math.trunc(event.predictedInput)),
          Math.max(0, Math.trunc(event.outputLimit)),
          (safeReserved ?? 0n).toString(),
          event.pricingVersion ?? null,
        ],
      );
      return { allowed: true as const, inserted: true as const };
    });
  }

  /** Persists a bounded, redacted turn/tool/verifier trace event for the Console timeline. */
  async recordRunEvent(
    runId: string,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!traceEventNames.has(event)) return;
    const safe = sanitizeTracePayload(payload);
    await this.pool.query(
      "INSERT INTO strivon.run_event(run_id,event,payload) VALUES($1,$2,$3::jsonb)",
      [runId, event, safe],
    );
  }

  async repositoryApprovalMode(run: Run): Promise<"forks" | "none" | "all"> {
    const result = await this.pool.query<{ approval_mode: string }>(
      `SELECT approval_mode FROM strivon.console_repository
       WHERE installation_id=$1 AND owner=$2 AND name=$3 ORDER BY synced_at DESC LIMIT 1`,
      [run.installationId, run.owner, run.repository],
    );
    const mode = result.rows[0]?.approval_mode;
    return mode === "none" || mode === "all" ? mode : "forks";
  }

  async recordForkApproval(runId: string, actor: string): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.review_run SET approved_by=$2,approved_at=clock_timestamp() WHERE id=$1`,
      [runId, actor.slice(0, 300)],
    );
  }

  async approveHeldRun(
    orgId: string,
    runId: string,
    actor: string,
  ): Promise<{ approved: true; runId: string }> {
    if (!/^[a-f0-9-]{36}$/i.test(runId) || !actor.trim()) {
      throw new AppError("run_not_found", "review run not found");
    }
    return inTransaction(this.pool, async (client) => {
      const found = await client.query<{ id: string; status: RunStatus }>(
        `SELECT r.id,r.status FROM strivon.review_run r
         WHERE r.id=$2 AND EXISTS (
           SELECT 1 FROM strivon.console_repository cr
           WHERE cr.org_id=$1 AND cr.installation_id=r.installation_id
             AND cr.owner=r.owner AND cr.name=r.repository
         ) FOR UPDATE OF r`,
        [orgId, runId],
      );
      const row = found.rows[0];
      if (!row) throw new AppError("run_not_found", "review run not found");
      if (row.status !== "held") {
        throw new AppError("run_not_held", "Only held runs can be approved or declined.");
      }
      const unresolved = await client.query(
        "SELECT 1 FROM strivon.publication_intent WHERE run_id=$1 AND status<>'acknowledged' FOR UPDATE",
        [runId],
      );
      if (unresolved.rowCount) {
        throw new AppError(
          "publication_unresolved",
          "Resolve the publication outcome before approving this run.",
        );
      }
      const updated = await client.query(
        `UPDATE strivon.review_run
         SET status='queued',approved_by=$2,approved_at=clock_timestamp(),
             last_error_code=NULL,terminal_at=NULL,published_at=NULL,
             attempts=0,publication_attempts=0,publication_retry_at=NULL,
             execution_generation=execution_generation+1,
             owner_token=NULL,lease_expires_at=NULL,schedule_after=clock_timestamp()
         WHERE id=$1 AND status='held'`,
        [runId, actor.slice(0, 300)],
      );
      if (updated.rowCount !== 1) {
        throw new AppError("run_not_held", "Only held runs can be approved or declined.");
      }
      await event(client, runId, "approved", { approvedBy: actor.slice(0, 300) });
      return { approved: true as const, runId };
    });
  }

  async declineHeldRun(
    orgId: string,
    runId: string,
    actor: string,
  ): Promise<{ declined: true; runId: string }> {
    if (!/^[a-f0-9-]{36}$/i.test(runId) || !actor.trim()) {
      throw new AppError("run_not_found", "review run not found");
    }
    return inTransaction(this.pool, async (client) => {
      const found = await client.query<{ id: string; status: RunStatus }>(
        `SELECT r.id,r.status FROM strivon.review_run r
         WHERE r.id=$2 AND EXISTS (
           SELECT 1 FROM strivon.console_repository cr
           WHERE cr.org_id=$1 AND cr.installation_id=r.installation_id
             AND cr.owner=r.owner AND cr.name=r.repository
         ) FOR UPDATE OF r`,
        [orgId, runId],
      );
      const row = found.rows[0];
      if (!row) throw new AppError("run_not_found", "review run not found");
      if (row.status !== "held") {
        throw new AppError("run_not_held", "Only held runs can be approved or declined.");
      }
      const updated = await client.query(
        `UPDATE strivon.review_run
         SET status='superseded',last_error_code='fork_declined',terminal_at=clock_timestamp(),
             owner_token=NULL,lease_expires_at=NULL
         WHERE id=$1 AND status='held'`,
        [runId],
      );
      if (updated.rowCount !== 1) {
        throw new AppError("run_not_held", "Only held runs can be approved or declined.");
      }
      await event(client, runId, "declined", { actor: actor.slice(0, 300) });
      return { declined: true as const, runId };
    });
  }

  /**
   * Requeues a failed or held run for fresh execution. Completed, publishing, and
   * reconciling runs are never replayable.
   */
  async replayRun(orgId: string, runId: string): Promise<{ replayed: true; runId: string }> {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) {
      throw new AppError("run_not_found", "review run not found");
    }
    return inTransaction(this.pool, async (client) => {
      const found = await client.query<{ id: string; status: RunStatus }>(
        `SELECT r.id,r.status FROM strivon.review_run r
         WHERE r.id=$2 AND EXISTS (
           SELECT 1 FROM strivon.console_repository cr
           WHERE cr.org_id=$1 AND cr.installation_id=r.installation_id
             AND cr.owner=r.owner AND cr.name=r.repository
         ) FOR UPDATE OF r`,
        [orgId, runId],
      );
      const row = found.rows[0];
      if (!row) throw new AppError("run_not_found", "review run not found");
      if (row.status !== "failed" && row.status !== "held") {
        throw new AppError("run_not_replayable", "Only failed or held runs can be replayed.");
      }
      // An unresolved write must never be replayed: a timeout is not resend permission.
      const unresolved = await client.query(
        "SELECT 1 FROM strivon.publication_intent WHERE run_id=$1 AND status<>'acknowledged' FOR UPDATE",
        [runId],
      );
      if (unresolved.rowCount) {
        throw new AppError(
          "publication_unresolved",
          "Resolve the publication outcome before replaying this run.",
        );
      }
      await client.query("DELETE FROM strivon.publication_intent WHERE run_id=$1", [runId]);
      await client.query("DELETE FROM strivon.publication_gate WHERE run_id=$1", [runId]);
      const updated = await client.query(
        `UPDATE strivon.review_run
         SET status='queued',last_error_code=NULL,terminal_at=NULL,published_at=NULL,
             head_sha=NULL,output=NULL,attempts=0,publication_attempts=0,publication_retry_at=NULL,
             execution_generation=execution_generation+1,
             owner_token=NULL,lease_expires_at=NULL,
             schedule_after=clock_timestamp()
         WHERE id=$1 AND status IN ('failed','held')`,
        [runId],
      );
      if (updated.rowCount !== 1) {
        throw new AppError("run_not_replayable", "Only failed or held runs can be replayed.");
      }
      await event(client, runId, "replayed", {});
      return { replayed: true as const, runId };
    });
  }

  async lastCompletedReviewHead(run: Run): Promise<string | null> {
    const result = await this.pool.query<{ head_sha: string | null }>(
      `SELECT head_sha FROM strivon.review_run
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
         AND command='review' AND status='completed' AND head_sha IS NOT NULL
         AND COALESCE(last_error_code, '') <> 'dry_run' AND id<>$6
       ORDER BY published_at DESC NULLS LAST, terminal_at DESC NULLS LAST LIMIT 1`,
      [...identity(run), run.id],
    );
    return result.rows[0]?.head_sha ?? null;
  }

  async cancelActiveRuns(run: Run): Promise<number> {
    return inTransaction(this.pool, async (client) => {
      const cancelled = await client.query<{ id: string }>(
        `UPDATE strivon.review_run
         SET status='superseded',last_error_code='cancelled_by_user',
             terminal_at=clock_timestamp(),owner_token=NULL,lease_expires_at=NULL
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4
           AND pr_number=$5 AND id<>$6 AND status IN ('queued','running','prepared')
         RETURNING id`,
        [...identity(run), run.id],
      );
      for (const row of cancelled.rows) {
        await event(client, row.id, "superseded", {
          code: "cancelled_by_user",
          cancelledBy: run.id,
        });
      }
      return cancelled.rowCount ?? 0;
    });
  }

  async pendingRunIds(limit = 20): Promise<string[]> {
    boundedLimit(limit);
    const result = await this.pool.query<{ id: string }>(
      `WITH ready AS (
      SELECT id FROM strivon.review_run WHERE status NOT IN (${terminal})
      AND schedule_after<=clock_timestamp()
      AND (dispatch_reserved_until IS NULL OR dispatch_reserved_until<=clock_timestamp())
      AND (lease_expires_at IS NULL OR lease_expires_at<=clock_timestamp())
      ORDER BY schedule_after,queued_at FOR UPDATE SKIP LOCKED LIMIT $1)
      UPDATE strivon.review_run r SET dispatch_reserved_until=clock_timestamp()+interval '30 seconds'
      FROM ready WHERE r.id=ready.id RETURNING r.id`,
      [limit],
    );
    return result.rows.map((row) => row.id);
  }

  private async change(
    lease: RunLease,
    update: string,
    values: unknown[],
    name: string,
    payload: object,
    extra = "",
  ): Promise<void> {
    await inTransaction(this.pool, async (client) => {
      const changed = await client.query(
        `${update} WHERE id=$1 AND owner_token=$2 AND fence=$3
        AND lease_expires_at>clock_timestamp() AND status NOT IN (${terminal}) ${extra}`,
        [...leaseArgs(lease), ...values],
      );
      if (changed.rowCount !== 1) throw lostLease();
      await event(client, lease.run.id, name, payload);
    });
  }
}

function identity(input: RunInput): [string, number, string, string, number] {
  return [input.sourceHost, input.installationId, input.owner, input.repository, input.prNumber];
}
function leaseArgs(lease: RunLease): [string, string, number] {
  return [lease.run.id, lease.token, lease.fence];
}
async function loadBudgetConfig(
  client: PoolClient,
  run: Run,
): Promise<{
  orgId: string;
  policy: "hold" | "fallback";
  usingRepoBudget: boolean;
  limitUsd: number | null;
} | null> {
  const config = await client.query<{
    org_id: string;
    monthly_budget_usd: string | null;
    budget_policy: "hold" | "fallback";
    repo_budget: string | null;
    repo_policy: "hold" | "fallback";
  }>(
    `SELECT c.org_id,c.monthly_budget_usd,c.budget_policy,
            cr.monthly_budget_usd AS repo_budget,cr.budget_policy AS repo_policy
     FROM strivon.console_repository cr
     JOIN strivon.app_configuration c ON c.org_id=cr.org_id
     WHERE cr.owner=$1 AND cr.name=$2 AND cr.installation_id=$3
     FOR UPDATE OF c, cr`,
    [run.owner, run.repository, run.installationId],
  );
  const row = config.rows[0];
  if (!row) return null;
  const repoBudget = row.repo_budget === null ? null : Number(row.repo_budget);
  const orgBudget = row.monthly_budget_usd === null ? null : Number(row.monthly_budget_usd);
  const policy = repoBudget !== null ? row.repo_policy : row.budget_policy;
  const usingRepoBudget = repoBudget !== null && Number.isFinite(repoBudget) && repoBudget > 0;
  const limitUsd = usingRepoBudget
    ? repoBudget
    : orgBudget !== null && Number.isFinite(orgBudget) && orgBudget > 0
      ? orgBudget
      : null;
  return { orgId: row.org_id, policy, usingRepoBudget, limitUsd };
}

/**
 * Sums current-month spend across:
 * 1) completed review runs (actual recorded cost),
 * 2) active unexpired budget reservations (reserved_usd), and
 * 3) settled reservations for non-completed runs (conservative COALESCE(actual_usd, reserved_usd)).
 */
async function queryMonthlySpentUsd(
  client: PoolClient,
  scope: {
    usingRepoBudget: boolean;
    orgId: string;
    installationId: number;
    owner: string;
    repository: string;
  },
): Promise<number> {
  const costExpr = `CASE WHEN (r.output->'usage'->>'costUsd') ~ '^[0-9]+(\\.[0-9]+)?$'
    THEN (r.output->'usage'->>'costUsd')::numeric ELSE 0 END`;
  const monthStart = `date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
  const journalSumForRun = `(SELECT COALESCE(sum(
      CASE
        WHEN ua.status = 'known' THEN COALESCE(ua.cost_micros, ua.reserved_micros)
        WHEN ua.status IN ('sent', 'uncertain') THEN ua.reserved_micros
        ELSE 0
      END
    ), 0) / 1000000.0 FROM strivon.usage_attempt ua WHERE ua.run_id = r.id)`;
  const journalSumForReservation = `(SELECT COALESCE(sum(
      CASE
        WHEN ua.status = 'known' THEN COALESCE(ua.cost_micros, ua.reserved_micros)
        WHEN ua.status IN ('sent', 'uncertain') THEN ua.reserved_micros
        ELSE 0
      END
    ), 0) / 1000000.0 FROM strivon.usage_attempt ua WHERE ua.reservation_id = b.id)`;
  const runBranchExpr = `CASE
      WHEN EXISTS (SELECT 1 FROM strivon.usage_attempt ua WHERE ua.run_id = r.id)
        THEN ${journalSumForRun}
      WHEN r.status = 'completed' THEN ${costExpr}
      ELSE 0
    END`;
  const monthFilter = `r.source_host='github.com' AND r.queued_at >= ${monthStart}`;
  const completedQuery = scope.usingRepoBudget
    ? client.query<{ spent: string }>(
        `SELECT COALESCE(sum(${runBranchExpr}),0)::text AS spent FROM strivon.review_run r
         WHERE r.installation_id=$1 AND r.owner=$2 AND r.repository=$3 AND ${monthFilter}`,
        [scope.installationId, scope.owner, scope.repository],
      )
    : client.query<{ spent: string }>(
        `SELECT COALESCE(sum(${runBranchExpr}),0)::text AS spent FROM strivon.review_run r
         JOIN strivon.console_repository cr ON cr.org_id=$1 AND cr.installation_id=r.installation_id
           AND cr.owner=r.owner AND cr.name=r.repository
         WHERE ${monthFilter}`,
        [scope.orgId],
      );
  const completed = await completedQuery;
  const reservationWhere = scope.usingRepoBudget
    ? `b.installation_id=$1 AND b.owner=$2 AND b.repository=$3`
    : `b.org_id=$1`;
  const reservationParams = scope.usingRepoBudget
    ? [scope.installationId, scope.owner, scope.repository]
    : [scope.orgId];
  const reserved = await client.query<{ spent: string }>(
    `SELECT COALESCE(sum(
       CASE
         WHEN EXISTS (SELECT 1 FROM strivon.usage_attempt ua WHERE ua.run_id = r.id) THEN
           CASE
             WHEN b.status='reserved' AND b.expires_at > clock_timestamp() AND r.queued_at >= ${monthStart}
               THEN GREATEST(0, b.reserved_usd - ${journalSumForReservation})
             ELSE 0
           END
         WHEN b.status='reserved' AND b.expires_at > clock_timestamp() THEN b.reserved_usd
         WHEN b.status='settled' AND r.status <> 'completed' AND b.created_at >= ${monthStart}
           THEN COALESCE(b.actual_usd, b.reserved_usd)
         ELSE 0
       END
     ),0)::text AS spent
     FROM strivon.budget_reservation b
     JOIN strivon.review_run r ON r.id=b.run_id
     WHERE ${reservationWhere}`,
    reservationParams,
  );
  return Number(completed.rows[0]?.spent ?? 0) + Number(reserved.rows[0]?.spent ?? 0);
}

function mapRun(row: RunRow): Run {
  return {
    ...row.input,
    id: row.id,
    status: row.status,
    headSha: row.head_sha,
    checkRunId: row.check_run_id ?? null,
    output: row.output,
    attempts: row.attempts,
    approvedBy: row.approved_by ?? null,
    approvedAt:
      row.approved_at instanceof Date
        ? row.approved_at.toISOString()
        : typeof row.approved_at === "string"
          ? row.approved_at
          : null,
  };
}
function mapPublication(row: PublicationRow): Publication {
  return {
    id: row.id,
    runId: row.run_id,
    marker: row.marker,
    status: row.status,
    externalId: row.external_id,
  };
}
function lostLease(): AppError {
  return new AppError("lease_lost", "execution ownership expired or changed");
}
function safeCode(code: string): string {
  return /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : "execution_failed";
}
function boundedLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new AppError("invalid_limit", "invalid execution batch limit");
}
/** Interval-bounded probe schedule with deterministic, bounded jitter. */
function probeDelaySeconds(probeCount: number, seed: string): number {
  const index = Math.min(Math.max(probeCount - 1, 0), probeIntervalsSeconds.length - 1);
  const base = probeIntervalsSeconds[index]!;
  const jitter = createHash("sha256").update(`${seed}:${probeCount}`).digest()[0]! % 5;
  return base + jitter;
}
async function requireLease(client: PoolClient, lease: RunLease): Promise<RunRow> {
  const result = await client.query<RunRow>(
    `SELECT * FROM strivon.review_run WHERE id=$1 AND owner_token=$2 AND fence=$3
    AND lease_expires_at>clock_timestamp() AND status NOT IN (${terminal}) FOR UPDATE`,
    leaseArgs(lease),
  );
  if (!result.rows[0]) throw lostLease();
  return result.rows[0];
}
async function event(
  client: PoolClient,
  runId: string,
  name: string,
  payload: object = {},
): Promise<void> {
  await client.query(
    "INSERT INTO strivon.run_event(run_id,event,payload) VALUES ($1,$2,$3::jsonb)",
    [runId, name, JSON.stringify(payload)],
  );
}
function validateInput(input: RunInput): void {
  if (
    !["review", "describe", "ask", "diagram", "checks"].includes(input.command) ||
    !Number.isSafeInteger(input.installationId) ||
    input.installationId < 1 ||
    !Number.isSafeInteger(input.prNumber) ||
    input.prNumber < 1 ||
    !input.sourceHost ||
    !input.owner ||
    !input.repository ||
    !input.dedupeKey ||
    input.dedupeKey.length > 512 ||
    JSON.stringify(input).length > 32_768
  ) {
    throw new AppError("invalid_run", "invalid logical run input");
  }
}
