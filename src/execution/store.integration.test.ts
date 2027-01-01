import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { runMigrations } from "../db/migrations.ts";
import { acceptWebhookDelivery } from "../db/webhook-inbox.ts";
import type { BundleCheckpoint, GeneratedOutput, RunInput, RunLease } from "./contracts.ts";
import { PublicationRejected } from "./publication-error.ts";
import { ExecutionStore } from "./store.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)("durable execution store", () => {
  let admin: Pool;
  let pool: Pool;
  let store: ExecutionStore;
  let created = false;
  const name = `strivon_execution_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
    await admin.query(`CREATE DATABASE ${name}`);
    created = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${name}`;
    pool = new Pool({ connectionString: url.toString(), max: 10, connectionTimeoutMillis: 5_000 });
    store = new ExecutionStore(pool);
  });
  beforeEach(async () => {
    await pool.query("DROP SCHEMA IF EXISTS strivon CASCADE");
    await runMigrations(pool);
  });
  afterAll(async () => {
    try {
      await pool?.end();
      if (created) {
        const deadline = Date.now() + 5_000;
        while (Date.now() < deadline) {
          const result = await admin.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
            [name],
          );
          if (result.rows[0].n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        await admin.query(`DROP DATABASE ${name}`);
      }
    } finally {
      await admin?.end();
    }
  }, 10_000);

  async function envelope(): Promise<string> {
    const id = randomUUID();
    await acceptWebhookDelivery(pool, {
      deliveryId: id,
      event: "pull_request",
      bodySha256: "a".repeat(64),
      payload: { kind: "pull_request", payload: {} },
    });
    const row = await pool.query(
      "SELECT o.id FROM strivon.outbox_message o JOIN strivon.webhook_delivery d ON d.id=o.delivery_id WHERE d.delivery_id=$1",
      [id],
    );
    return row.rows[0].id;
  }
  async function run(input: RunInput = fixture()): Promise<string> {
    return (await store.accept(await envelope(), [input]))[0]!;
  }
  async function claim(id: string): Promise<RunLease> {
    const lease = await store.claimRun(id);
    if (!lease) throw new Error("expected lease");
    return lease;
  }
  async function prepared(input = fixture()): Promise<RunLease> {
    const lease = await claim(await run(input));
    await store.setHead(lease, "current-head");
    await store.saveOutput(lease, output);
    return lease;
  }
  async function makeDue(id: string): Promise<void> {
    await pool.query(
      "UPDATE strivon.review_run SET schedule_after=clock_timestamp()-interval '1 second' WHERE id=$1",
      [id],
    );
  }

  test("concurrent outbox claims do not duplicate owners; expired dispatch is recoverable", async () => {
    const id = await envelope();
    const batches = await Promise.all([store.claimOutbox(), store.claimOutbox()]);
    const claims = batches.flat();
    expect(claims).toHaveLength(1);
    expect(claims[0]!.id).toBe(id);
    const original = claims[0]!;
    const job = randomUUID();
    expect(await store.dispatched(original, job)).toBe(true);
    expect(await store.claimOutbox()).toEqual([]);
    await pool.query(
      "UPDATE strivon.outbox_message SET dispatched_at=clock_timestamp()-interval '31 seconds' WHERE id=$1",
      [id],
    );
    const recovered = (await store.claimOutbox())[0]!;
    expect(recovered.queueJobId).toBe(job);
    expect(recovered.token).not.toBe(original.token);
    expect(await store.dispatched(original, randomUUID())).toBe(false);
    await store.releaseOutbox(recovered, "queue_unavailable");
  });

  test("delivery acknowledgements and logical-run linkage survive replay and multiple deliveries", async () => {
    const a = await envelope(),
      b = await envelope();
    const input = fixture();
    const [first, repeated, other] = await Promise.all([
      store.accept(a, [input]),
      store.accept(a, [input]),
      store.accept(b, [input]),
    ]);
    expect(first).toEqual(repeated);
    expect(first).toEqual(other);
    expect((await pool.query("SELECT 1 FROM strivon.review_run")).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM strivon.outbox_run")).rowCount).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT 1 FROM strivon.outbox_message WHERE consumer_accepted_at IS NOT NULL",
        )
      ).rowCount,
    ).toBe(2);
    expect(await store.claimOutbox()).toEqual([]);
    const ignored = await envelope();
    expect(await store.accept(ignored, [])).toEqual([]);
    expect(
      (
        await pool.query("SELECT consumer_accepted_at FROM strivon.outbox_message WHERE id=$1", [
          ignored,
        ])
      ).rows[0].consumer_accepted_at,
    ).not.toBeNull();
  });

  test("lease expiry increments fences and prevents every stale-owner mutation", async () => {
    const id = await run();
    const old = await claim(id);
    expect(await store.claimRun(id)).toBeNull();
    await pool.query(
      "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [id],
    );
    const current = await claim(id);
    expect(current.fence).toBe(old.fence + 1);
    expect(await store.renew(old)).toBe(false);
    await expect(store.setHead(old, "stale")).rejects.toMatchObject({ code: "lease_lost" });
    await expect(store.finish(old, "failed", "stale")).rejects.toMatchObject({
      code: "lease_lost",
    });
    await store.setHead(current, "fresh");
    expect(current.run.headSha).toBe("fresh");
  });

  test("prepared output is durable and recovery does not consume generation attempts", async () => {
    const lease = await prepared();
    const id = lease.run.id;
    await store.releaseRun(lease, "transient_failure");
    for (let i = 0; i < 4; i++) {
      const next = await claim(id);
      expect(next.run.attempts).toBe(1);
      expect(next.run.output).toEqual(output);
      await store.releaseRun(next, "publication_busy");
    }
    expect(await new ExecutionStore(pool).pendingRunIds()).toContain(id);
  });

  test("uncertain publication blocks successor and may only be resolved by acknowledgement", async () => {
    const first = await prepared(fixture("head-one"));
    const intent = await store.preparePublication(first);
    expect(intent?.status).toBe("inflight");
    expect(await store.recordReconciliation(first, { kind: "absent" })).toBe("scheduled");
    const second = await prepared(fixture("head-two"));
    expect(await store.preparePublication(second)).toBeNull();
    await makeDue(first.run.id);
    const recovered = await claim(first.run.id);
    expect(recovered.run.status).toBe("reconciling");
    expect((await store.getPublication(first.run.id))?.marker).toBe(intent?.marker);
    await expect(store.finish(recovered, "superseded", "new_head")).rejects.toMatchObject({
      code: "lease_lost",
    });
    await store.acknowledge(recovered, "github-review-1");
    expect(await store.claimRun(first.run.id)).toBeNull();
    expect((await store.getPublication(first.run.id))?.externalId).toBe("github-review-1");
    expect(await store.preparePublication(second)).not.toBeNull();
  });

  test("proven-unsent publication releases its gate and retains generated output", async () => {
    const first = await prepared(fixture("unsent-one"));
    await store.preparePublication(first);
    await store.rejectPublication(first, "preflight_unavailable");
    expect(await store.getPublication(first.run.id)).toBeNull();
    const scheduled = await pool.query<{
      publication_attempts: number;
      publication_retry_at: Date | null;
    }>("SELECT publication_attempts,publication_retry_at FROM strivon.review_run WHERE id=$1", [
      first.run.id,
    ]);
    expect(scheduled.rows[0]?.publication_attempts).toBe(1);
    expect(scheduled.rows[0]?.publication_retry_at).toBeInstanceOf(Date);
    // A proven-unsent retry is deferred until its persisted backoff time.
    expect(await store.claimRun(first.run.id)).toBeNull();
    await pool.query(
      `UPDATE strivon.review_run SET publication_retry_at=clock_timestamp()-interval '1 second',
       schedule_after=clock_timestamp()-interval '1 second' WHERE id=$1`,
      [first.run.id],
    );
    const recovered = await claim(first.run.id);
    expect(recovered.run.status).toBe("prepared");
    expect(recovered.run.output).toEqual(output);
    const successor = await prepared(fixture("unsent-two"));
    expect(await store.preparePublication(successor)).not.toBeNull();
    const events = await pool.query(
      "SELECT event FROM strivon.run_event WHERE run_id=$1 ORDER BY sequence",
      [first.run.id],
    );
    expect(events.rows.map((row) => row.event)).toContain("publication_not_sent");
  });

  test("uncertain publications cannot be rejected even by a current recovery owner", async () => {
    const first = await prepared(fixture("unknown-one"));
    await store.preparePublication(first);
    expect(await store.recordReconciliation(first, { kind: "unknown" })).toBe("scheduled");
    await makeDue(first.run.id);
    const recovery = await claim(first.run.id);
    await expect(store.rejectPublication(recovery, "claimed_unsent")).rejects.toMatchObject({
      code: "publication_not_rejectable",
    });
    expect((await store.getPublication(first.run.id))?.status).toBe("uncertain");
    const successor = await prepared(fixture("unknown-two"));
    expect(await store.preparePublication(successor)).toBeNull();
  });

  test("expired owners cannot reject an inflight publication or release its gate", async () => {
    const first = await prepared(fixture("expired-one"));
    await store.preparePublication(first);
    await pool.query(
      "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [first.run.id],
    );
    await expect(store.rejectPublication(first, "claimed_unsent")).rejects.toMatchObject({
      code: "lease_lost",
    });
    expect((await store.getPublication(first.run.id))?.status).toBe("inflight");
    const successor = await prepared(fixture("expired-two"));
    expect(await store.preparePublication(successor)).toBeNull();
  });

  test("stale publisher cannot acknowledge after another worker acquires ownership", async () => {
    const old = await prepared();
    await store.preparePublication(old);
    await pool.query(
      "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [old.run.id],
    );
    const current = await claim(old.run.id);
    await expect(store.acknowledge(old, "wrong-owner")).rejects.toMatchObject({
      code: "lease_lost",
    });
    await store.acknowledge(current, "observed-remote-id");
    expect((await store.getPublication(old.run.id))?.externalId).toBe("observed-remote-id");
  });

  test("generation and outbox dispatch have finite visible attempt budgets", async () => {
    const id = await run();
    for (let i = 0; i < 3; i++) await store.releaseRun(await claim(id), "model_timeout");
    expect(await store.claimRun(id)).toBeNull();
    expect(
      (await pool.query("SELECT status,last_error_code FROM strivon.review_run WHERE id=$1", [id]))
        .rows[0],
    ).toEqual({ status: "failed", last_error_code: "attempts_exhausted" });
    const outbox = await envelope();
    await pool.query("UPDATE strivon.outbox_message SET attempts=8 WHERE id=$1", [outbox]);
    expect(await store.claimOutbox()).toEqual([]);
    expect(
      (
        await pool.query(
          "SELECT last_error_code,failed_at FROM strivon.outbox_message WHERE id=$1",
          [outbox],
        )
      ).rows[0],
    ).toMatchObject({ last_error_code: "dispatch_exhausted", failed_at: expect.any(Date) });
  });

  test("recovery scheduling fairly rotates batches and survives dispatcher loss", async () => {
    const ids = await Promise.all(
      Array.from({ length: 5 }, (_, i) => run({ ...fixture(`fair-${i}`), prNumber: 10 + i })),
    );
    const batches = await Promise.all([store.pendingRunIds(2), store.pendingRunIds(2)]);
    expect(new Set(batches.flat()).size).toBe(4);
    const last = await store.pendingRunIds(2);
    expect(last).toHaveLength(1);
    expect(new Set([...batches.flat(), ...last])).toEqual(new Set(ids));
    expect(await store.pendingRunIds(2)).toEqual([]);
    await pool.query(
      `UPDATE strivon.review_run SET schedule_after=clock_timestamp()-interval '1 second',
       dispatch_reserved_until=clock_timestamp()-interval '1 second'`,
    );
    expect(await new ExecutionStore(pool).pendingRunIds(2)).toHaveLength(2);
  });

  test("envelope versions and event history are explicit", async () => {
    const id = await envelope();
    expect(await store.loadEnvelope(id)).toMatchObject({
      sourceHost: "github.com",
      dispatch: { kind: "pull_request" },
    });
    await pool.query("UPDATE strivon.outbox_message SET schema_version=2 WHERE id=$1", [id]);
    await expect(store.loadEnvelope(id)).rejects.toMatchObject({ code: "invalid_work_envelope" });
    const lease = await prepared();
    await store.finish(lease, "held", "fork_policy");
    const events = await pool.query(
      "SELECT event FROM strivon.run_event WHERE run_id=$1 ORDER BY sequence",
      [lease.run.id],
    );
    expect(events.rows.map((row) => row.event)).toEqual([
      "queued",
      "claimed",
      "head_selected",
      "prepared",
      "held",
    ]);
  });

  test("newer review commit supersedes stale active review runs and tracks last completed head", async () => {
    const firstId = await run(fixture("sha-1"));
    const firstLease = await claim(firstId);
    await store.setHead(firstLease, "sha-1");
    await store.saveOutput(firstLease, output);
    await store.preparePublication(firstLease);
    await store.acknowledge(firstLease, "rev-1");

    const queuedId = await run(fixture("sha-2"));
    const nextId = await run(fixture("sha-3"));
    expect(nextId).not.toBe(queuedId);

    const stale = await pool.query<{ status: string; last_error_code: string }>(
      "SELECT status, last_error_code FROM strivon.review_run WHERE id=$1",
      [queuedId],
    );
    expect(stale.rows[0]).toEqual({
      status: "superseded",
      last_error_code: "superseded_by_newer_commit",
    });

    const latestLease = await claim(nextId);
    expect(await store.lastCompletedReviewHead(latestLease.run)).toBe("sha-1");

    const cancelledCount = await store.cancelActiveRuns({
      ...latestLease.run,
      id: randomUUID(),
    });
    expect(cancelledCount).toBe(1);
    expect(await store.renew(latestLease)).toBe(false);
  });

  test("completeDryRun marks prepared run completed without touching publication tables", async () => {
    const lease = await prepared(fixture("dry-run-head"));
    await store.completeDryRun(lease);

    expect(await store.claimRun(lease.run.id)).toBeNull();
    const row = (
      await pool.query<{
        status: string;
        last_error_code: string | null;
        published_at: Date | null;
        terminal_at: Date | null;
        owner_token: string | null;
      }>(
        "SELECT status,last_error_code,published_at,terminal_at,owner_token FROM strivon.review_run WHERE id=$1",
        [lease.run.id],
      )
    ).rows[0];
    expect(row).toMatchObject({
      status: "completed",
      last_error_code: "dry_run",
      published_at: null,
      owner_token: null,
    });
    expect(row?.terminal_at).toBeInstanceOf(Date);
    expect((await pool.query("SELECT 1 FROM strivon.publication_gate")).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM strivon.publication_intent")).rowCount).toBe(0);

    const events = await pool.query(
      "SELECT event FROM strivon.run_event WHERE run_id=$1 ORDER BY sequence",
      [lease.run.id],
    );
    expect(events.rows.map((r) => r.event)).toEqual([
      "queued",
      "claimed",
      "head_selected",
      "prepared",
      "dry_run_completed",
    ]);

    await expect(store.completeDryRun(lease)).rejects.toMatchObject({ code: "lease_lost" });
  });

  test("definitive rejections free the PR gate, fail terminally, and admit the next PR", async () => {
    const a = await prepared({ ...fixture("reject-a"), prNumber: 10 });
    await store.preparePublication(a);
    await store.recordPublicationRejection(a, invalidRejection());
    expect(await store.getPublication(a.run.id)).toBeNull();
    const rowA = (
      await pool.query<{
        status: string;
        last_error_code: string;
        output: GeneratedOutput;
        publication_attempts: number;
      }>("SELECT status,last_error_code,output,publication_attempts FROM strivon.review_run WHERE id=$1", [
        a.run.id,
      ])
    ).rows[0];
    expect(rowA).toMatchObject({
      status: "failed",
      last_error_code: "invalid_anchor",
      publication_attempts: 1,
    });
    expect(rowA?.output).toEqual(output);
    expect(await store.claimRun(a.run.id)).toBeNull();

    const b = await prepared({ ...fixture("reject-b"), prNumber: 10 });
    expect(await store.preparePublication(b)).not.toBeNull();
    await store.recordPublicationRejection(
      b,
      new PublicationRejected({
        operation: "comment_post",
        status: 422,
        reason: "validation_failed",
        retry: "never",
        outcome: "invalid_payload",
      }),
    );
    expect(
      (await pool.query("SELECT 1 FROM strivon.publication_gate WHERE run_id=$1", [b.run.id]))
        .rowCount,
    ).toBe(0);

    const c = await prepared({ ...fixture("reject-c"), prNumber: 10 });
    expect(await store.preparePublication(c)).not.toBeNull();
    expect((await pool.query("SELECT run_id FROM strivon.publication_gate")).rows).toEqual([
      { run_id: c.run.id },
    ]);
  });

  test("retryable rejection keeps the intent, bounds attempts and ends in a visible hold", async () => {
    const lease = await prepared({ ...fixture("throttle"), prNumber: 20 });
    await store.preparePublication(lease);
    await store.recordPublicationRejection(lease, throttledRejection());
    expect((await store.getPublication(lease.run.id))?.status).toBe("inflight");
    let row = (
      await pool.query<{
        status: string;
        publication_attempts: number;
        publication_retry_at: Date | null;
      }>(
        "SELECT status,publication_attempts,publication_retry_at FROM strivon.review_run WHERE id=$1",
        [lease.run.id],
      )
    ).rows[0];
    expect(row).toMatchObject({ status: "prepared", publication_attempts: 1 });
    expect(row?.publication_retry_at).toBeInstanceOf(Date);
    expect(await store.claimRun(lease.run.id)).toBeNull();

    for (let attempt = 2; attempt <= 3; attempt++) {
      await pool.query(
        `UPDATE strivon.review_run SET publication_retry_at=clock_timestamp()-interval '1 second',
         schedule_after=clock_timestamp()-interval '1 second' WHERE id=$1`,
        [lease.run.id],
      );
      const retry = await claim(lease.run.id);
      await store.recordPublicationRejection(retry, throttledRejection());
    }
    const finalRow = (
      await pool.query<{
        status: string;
        publication_attempts: number;
        publication_retry_at: Date | null;
      }>(
        "SELECT status,publication_attempts FROM strivon.review_run WHERE id=$1",
        [lease.run.id],
      )
    ).rows[0];
    expect(finalRow).toMatchObject({ status: "held", publication_attempts: 3 });
    expect(
      (
        await pool.query<{ last_error_code: string }>(
          "SELECT last_error_code FROM strivon.review_run WHERE id=$1",
          [lease.run.id],
        )
      ).rows[0]?.last_error_code,
    ).toBe("publication_retries_exhausted");
    expect(await store.getPublication(lease.run.id)).toBeNull();
    expect((await pool.query("SELECT 1 FROM strivon.publication_gate")).rowCount).toBe(0);
  });

  test("a revoked-permission refusal holds for intervention instead of failing", async () => {
    const lease = await prepared({ ...fixture("revoked"), prNumber: 40 });
    await store.preparePublication(lease);
    await store.recordPublicationRejection(
      lease,
      new PublicationRejected({
        operation: "comment_post",
        status: 403,
        reason: "scm_permission",
        retry: "never",
        outcome: "permission_revoked",
      }),
    );
    const row = (
      await pool.query<{ status: string; last_error_code: string }>(
        "SELECT status,last_error_code FROM strivon.review_run WHERE id=$1",
        [lease.run.id],
      )
    ).rows[0];
    expect(row).toMatchObject({ status: "held", last_error_code: "scm_permission" });
    expect(await store.getPublication(lease.run.id)).toBeNull();
  });

  test("a stale publisher cannot reject a successor's intent", async () => {
    const old = await prepared({ ...fixture("stale-reject"), prNumber: 30 });
    await store.preparePublication(old);
    await pool.query(
      "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [old.run.id],
    );
    const current = await claim(old.run.id);
    await expect(store.recordPublicationRejection(old, invalidRejection())).rejects.toMatchObject({
      code: "lease_lost",
    });
    expect((await store.getPublication(old.run.id))?.status).toBe("inflight");
    await store.recordPublicationRejection(current, invalidRejection());
    expect(await store.getPublication(old.run.id)).toBeNull();
  });

  test("waiting reconciliation releases capacity while live leases still gate", async () => {
    for (const prNumber of [60, 61]) {
      const waiting = await prepared({ ...fixture(`cap-${prNumber}`), prNumber });
      await store.preparePublication(waiting);
      expect(await store.recordReconciliation(waiting, { kind: "absent" })).toBe("scheduled");
    }
    const c = await claim(await run({ ...fixture("cap-c"), prNumber: 62 }));
    const d = await claim(await run({ ...fixture("cap-d"), prNumber: 63 }));
    expect(c.run.status).toBe("running");
    expect(d.run.status).toBe("running");
    const waiting = await run({ ...fixture("cap-e"), prNumber: 64 });
    expect(await store.claimRun(waiting)).toBeNull();
    await store.releaseRun(d, "test_release");
    await makeDue(waiting);
    expect(await store.claimRun(waiting)).not.toBeNull();
  });

  test("probes back off, persist before release, and the horizon holds the PR for operators", async () => {
    const lease = await prepared({ ...fixture("probe"), prNumber: 70 });
    await store.preparePublication(lease);
    expect(await store.recordReconciliation(lease, { kind: "absent" })).toBe("scheduled");
    for (let i = 0; i < 4; i++) {
      await makeDue(lease.run.id);
      const probe = await claim(lease.run.id);
      expect(await store.recordReconciliation(probe, { kind: "absent" })).toBe("scheduled");
      // A redelivered job cannot jump the persisted probe time.
      expect(await store.claimRun(lease.run.id)).toBeNull();
    }
    const intent = (
      await pool.query<{ next_probe_at: Date | null; probe_count: number }>(
        "SELECT next_probe_at,probe_count FROM strivon.publication_intent WHERE run_id=$1",
        [lease.run.id],
      )
    ).rows[0]!;
    expect(intent.probe_count).toBe(5);
    expect(intent.next_probe_at).toBeInstanceOf(Date);

    await pool.query(
      "UPDATE strivon.publication_intent SET uncertain_at=clock_timestamp()-interval '3 hours' WHERE run_id=$1",
      [lease.run.id],
    );
    await makeDue(lease.run.id);
    const late = await claim(lease.run.id);
    expect(await store.recordReconciliation(late, { kind: "absent" })).toBe("held");
    expect(
      (
        await pool.query<{ status: string; last_error_code: string }>(
          "SELECT status,last_error_code FROM strivon.review_run WHERE id=$1",
          [lease.run.id],
        )
      ).rows[0],
    ).toMatchObject({ status: "held", last_error_code: "publication_resolution_required" });
    // The unresolved PR stays protected, and ordinary replay is refused.
    expect((await store.getPublication(lease.run.id))?.status).toBe("uncertain");
    expect(
      (await pool.query("SELECT 1 FROM strivon.publication_gate WHERE run_id=$1", [lease.run.id]))
        .rowCount,
    ).toBe(1);
    const org = (
      await pool.query<{ id: string }>(
        "INSERT INTO strivon.organization(id) VALUES (gen_random_uuid()) RETURNING id",
      )
    ).rows[0]!;
    await pool.query(
      `INSERT INTO strivon.console_repository
       (org_id,github_id,installation_id,owner,name,url,private,default_branch)
       VALUES ($1,'1',11,'fixture','repo','https://example.test',false,'main')`,
      [org.id],
    );
    await expect(store.replayRun(org.id, lease.run.id)).rejects.toMatchObject({
      code: "publication_unresolved",
    });
    expect(await store.getPublication(lease.run.id)).not.toBeNull();
  });

  test("two old stranded intents are upgraded and resolved sequentially", async () => {
    const stranded = [
      await prepared({ ...fixture("stranded-a"), prNumber: 80 }),
      await prepared({ ...fixture("stranded-b"), prNumber: 81 }),
    ];
    for (const lease of stranded) {
      await store.preparePublication(lease);
      // Shape of a pre-migration row: no probe state, uncertainty recorded long ago.
      await pool.query(
        `UPDATE strivon.publication_intent SET uncertain_at=clock_timestamp()-interval '10 minutes',
         probe_count=0,next_probe_at=NULL,last_probe_outcome=NULL WHERE run_id=$1`,
        [lease.run.id],
      );
      // Simulated crash: the publisher is gone and its lease has expired.
      await pool.query(
        "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [lease.run.id],
      );
    }
    for (const [index, lease] of stranded.entries()) {
      await makeDue(lease.run.id);
      const probe = await claim(lease.run.id);
      expect(
        await store.recordReconciliation(probe, {
          kind: "found",
          externalId: `old-remote-${index}`,
        }),
      ).toBe("found");
      expect((await store.getPublication(lease.run.id))?.status).toBe("acknowledged");
    }
  });

  async function setLimits(hourly: number, concurrent = 2): Promise<string> {
    const org = (
      await pool.query<{ id: string }>(
        "INSERT INTO strivon.organization(id) VALUES (gen_random_uuid()) RETURNING id",
      )
    ).rows[0]!;
    await pool.query(
      `INSERT INTO strivon.console_repository
       (org_id,github_id,installation_id,owner,name,url,private,default_branch,max_concurrent_runs,hourly_run_limit)
       VALUES ($1,'1',11,'fixture','repo','https://example.test',false,'main',$2,$3)`,
      [org.id, concurrent, hourly],
    );
    return org.id;
  }

  test("six-run burst at hourly limit five starts five, defers one with zero attempts, then admits it after the window", async () => {
    await setLimits(5);
    const ids = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        run({ ...fixture(`hourly-${i}`), prNumber: 100 + i }),
      ),
    );
    for (const id of ids.slice(0, 5)) {
      const lease = await claim(id);
      await store.finish(lease, "failed", "fixture_done");
    }
    const sixth = ids[5]!;
    expect(await store.claimRun(sixth)).toBeNull();
    const deferred = (
      await pool.query<{ attempts: number; schedule_after: Date }>(
        "SELECT attempts,schedule_after FROM strivon.review_run WHERE id=$1",
        [sixth],
      )
    ).rows[0]!;
    expect(deferred.attempts).toBe(0);
    expect(deferred.schedule_after.getTime()).toBeGreaterThan(Date.now());
    // Another repository is not starved by this window.
    const otherRepo = await run({ ...fixture("hourly-other"), repository: "other" });
    expect(await store.claimRun(otherRepo)).not.toBeNull();
    // The window rolls over and the sixth run is admitted.
    await pool.query("UPDATE strivon.run_start SET started_at=started_at-interval '61 minutes'");
    await makeDue(sixth);
    expect(await store.claimRun(sixth)).not.toBeNull();
  });

  test("simultaneous claims cannot oversubscribe the hourly window", async () => {
    await setLimits(1);
    const ids = await Promise.all([
      run({ ...fixture("race-a"), prNumber: 110 }),
      run({ ...fixture("race-b"), prNumber: 111 }),
    ]);
    const results = await Promise.all(ids.map((id) => store.claimRun(id)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("a replay begins one fresh counted execution while an automatic retry reuses its start", async () => {
    const orgId = await setLimits(2);
    const id = await run({ ...fixture("replay-start"), prNumber: 120 });
    const first = await claim(id);
    const starts = async () =>
      (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM strivon.run_start")).rows[0]!
        .n;
    expect(await starts()).toBe(1);
    await store.releaseRun(first, "transient_failure");
    await makeDue(id);
    const retry = await claim(id);
    expect(await starts()).toBe(1);
    await store.finish(retry, "failed", "fixture_done");
    await store.replayRun(orgId, id);
    await makeDue(id);
    expect(await store.claimRun(id)).not.toBeNull();
    expect(await starts()).toBe(2);
  });

  async function setBudget(repoBudgetUsd: number | null, policy: "hold" | "fallback" = "hold") {
    const org = (
      await pool.query<{ id: string }>(
        "INSERT INTO strivon.organization(id) VALUES (gen_random_uuid()) RETURNING id",
      )
    ).rows[0]!;
    await pool.query(
      `INSERT INTO strivon.app_configuration(org_id,monthly_budget_usd,budget_policy)
       VALUES ($1,NULL,$2)`,
      [org.id, policy],
    );
    await pool.query(
      `INSERT INTO strivon.console_repository
       (org_id,github_id,installation_id,owner,name,url,private,default_branch,monthly_budget_usd,budget_policy)
       VALUES ($1,'1',11,'fixture','repo','https://example.test',false,'main',$2,$3)`,
      [org.id, repoBudgetUsd, policy],
    );
    return org.id;
  }

  test("setCheckRunId persists across claims and enforces lease fencing", async () => {
    const id = await run(fixture("check-run-id"));
    const first = await claim(id);
    await store.setCheckRunId(first, "987654321");
    expect(first.run.checkRunId).toBe("987654321");
    await store.releaseRun(first, "transient_failure");
    await expect(store.setCheckRunId(first, "111")).rejects.toMatchObject({ code: "lease_lost" });
    await makeDue(id);
    const second = await claim(id);
    expect(second.run.checkRunId).toBe("987654321");
  });

  test("concurrent reserveBudget calls enforce monthly cap atomically", async () => {
    await setBudget(0.4, "hold");
    const first = await claim(await run({ ...fixture("budget-a"), prNumber: 130 }));
    const second = await claim(await run({ ...fixture("budget-b"), prNumber: 131 }));
    const results = await Promise.all([
      store.reserveBudget(first.run, 0.25),
      store.reserveBudget(second.run, 0.25),
    ]);
    const allowed = results.filter((r) => r.allowed);
    const held = results.filter((r) => !r.allowed);
    expect(allowed).toHaveLength(1);
    expect(allowed[0]!.reservationId).toBeDefined();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ allowed: false, policy: "hold", limitUsd: 0.4 });
  });

  test("settleBudget(id, null) counts conservative spend on failed runs and releaseBudget frees reserved spend", async () => {
    await setBudget(0.4, "hold");
    const failedLease = await claim(await run({ ...fixture("budget-fail"), prNumber: 140 }));
    const failedRes = await store.reserveBudget(failedLease.run, 0.25);
    expect(failedRes.allowed).toBe(true);
    await store.finish(failedLease, "failed", "provider_error");
    await store.settleBudget(failedRes.reservationId!, null);

    // Failed run with NULL actual_usd keeps conservative reserved_usd ($0.25) counted against cap.
    const nextLease = await claim(await run({ ...fixture("budget-next"), prNumber: 141 }));
    const blocked = await store.reserveBudget(nextLease.run, 0.2);
    expect(blocked).toMatchObject({
      allowed: false,
      policy: "hold",
      limitUsd: 0.4,
      spentUsd: 0.25,
    });

    // A reservation within remaining headroom succeeds and releasing it restores headroom.
    const smallRes = await store.reserveBudget(nextLease.run, 0.15);
    expect(smallRes.allowed).toBe(true);
    const fullCheck = await store.checkBudgetCap(nextLease.run);
    expect(fullCheck).toMatchObject({ allowed: false, spentUsd: 0.4, limitUsd: 0.4 });

    await store.releaseBudget(smallRes.reservationId!);
    const afterRelease = await store.checkBudgetCap(nextLease.run);
    expect(afterRelease).toMatchObject({ allowed: true, spentUsd: 0.25, limitUsd: 0.4 });
  });

  test("bundle checkpoints round-trip ordered, isolate stale heads, upsert idempotently, and enforce leases", async () => {
    const id = await run(fixture("checkpoint-run"));
    const first = await claim(id);
    const cp1: BundleCheckpoint = {
      bundleIndex: 1,
      headSha: "sha-a",
      bundleKey: "bundle-1",
      body: "Second bundle",
      findings: [
        {
          path: "src/b.ts",
          line: 12,
          body: "Check null",
          severity: "medium",
        },
      ],
      partial: false,
      usage: {
        provider: "anthropic",
        model: "claude",
        resolvedModel: "claude-sonnet",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        costUsd: 0.01,
      },
      toolEvidence: ["read src/b.ts:1-20"],
    };
    const cp0: BundleCheckpoint = {
      bundleIndex: 0,
      headSha: "sha-a",
      bundleKey: "bundle-0",
      body: "First bundle",
      findings: [],
      partial: true,
      usage: null,
      toolEvidence: [],
    };

    await store.saveBundleCheckpoint(first, cp1);
    await store.saveBundleCheckpoint(first, cp0);

    // Round-trip returns ordered by bundleIndex ASC.
    expect(await store.loadBundleCheckpoints(id, "sha-a")).toEqual([cp0, cp1]);

    // Stale/different headSha returns [].
    expect(await store.loadBundleCheckpoints(id, "sha-other")).toEqual([]);

    // Upsert idempotency on same (run_id, bundle_index).
    const cp0Updated: BundleCheckpoint = {
      ...cp0,
      bundleKey: "bundle-0-v2",
      body: "First bundle updated",
      partial: false,
    };
    await store.saveBundleCheckpoint(first, cp0Updated);
    expect(await store.loadBundleCheckpoints(id, "sha-a")).toEqual([cp0Updated, cp1]);

    // Typed evidenceManifest round-trips verbatim and enforces the 256 KB ceiling.
    const cpWithManifest: BundleCheckpoint = {
      ...cp0Updated,
      bundleIndex: 2,
      evidenceManifest: {
        version: 1,
        scope: {
          runId: id,
          headSha: "sha-a",
          bundleKey: "bundle-2",
          pass: 0,
          role: "review",
          attempt: 1,
        },
        planIdentity: "plan-1",
        policyHash: "policy-1",
        modelRoute: "anthropic/claude-sonnet",
        promptVersion: "v1",
        snapshotContentId: "snap-1",
        spans: [
          {
            path: "src/b.ts",
            start: 10,
            end: 14,
            origin: "patch",
            contentId: "cid-10-14",
          },
        ],
        clampedLines: [{ path: "src/b.ts", lines: [15] }],
        receipts: [{ callId: "call-1", turn: 0, completed: true }],
        acceptedCandidateIds: ["cand-1"],
      },
    };
    await store.saveBundleCheckpoint(first, cpWithManifest);
    const reloaded = await store.loadBundleCheckpoints(id, "sha-a");
    expect(reloaded[2]).toEqual(cpWithManifest);

    // Oversized manifest payload rejected without truncating proof.
    await expect(
      store.saveBundleCheckpoint(first, {
        ...cpWithManifest,
        bundleIndex: 3,
        evidenceManifest: {
          ...cpWithManifest.evidenceManifest!,
          acceptedCandidateIds: Array.from({ length: 20_000 }, (_, i) => `cand-${i}-padded-id`),
        },
      }),
    ).rejects.toMatchObject({ code: "invalid_checkpoint" });

    // Oversized checkpoint rejected before persisting.
    await expect(
      store.saveBundleCheckpoint(first, {
        ...cp0,
        body: "x".repeat(256_001),
      }),
    ).rejects.toMatchObject({ code: "invalid_checkpoint" });

    // Lost-lease rejection.
    await pool.query(
      "UPDATE strivon.review_run SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [id],
    );
    await expect(store.saveBundleCheckpoint(first, cp0)).rejects.toMatchObject({
      code: "lease_lost",
    });
  });

  test("usage_attempt journal reconciles idempotently, preserves exact monthly spend across failed/completed and UTC boundaries", async () => {
    await setBudget(10, "hold");
    const runId = await run({ ...fixture("usage-journal-1"), prNumber: 210 });
    const lease = await claim(runId);
    const res = await store.reserveBudget(lease.run, 0.25);
    expect(res.allowed).toBe(true);
    const reservationId = res.reservationId!;

    const baseEv = {
      runId,
      callId: "call-1",
      logicalStepId: "b0:turn:0",
      routeKey: "openai/gpt-4o/openai-completions:abc",
      phase: "review" as const,
      requestBytes: 4_000,
      predictedInput: 1_500,
      outputLimit: 512,
      measuredInput: null,
      ordinary: null,
      read: null,
      write: null,
      generated: null,
      costMicros: null,
      status: "sent" as const,
      pricingVersion: "v1",
    };

    // First call records sent ($0.05 reserved hold) -> settles known ($0.03).
    const firstInsert = await store.recordUsageAttemptSent(lease, reservationId, baseEv, "50000");
    expect(firstInsert).toEqual({ ok: true, inserted: true, status: "sent" });
    // Duplicate pre-send intent returns existing status without overwriting reserved_micros.
    const dupInsert = await store.recordUsageAttemptSent(lease, reservationId, baseEv, "99000");
    expect(dupInsert).toEqual({ ok: true, inserted: false, existingStatus: "sent" });
    const firstSettle = await store.settleUsageAttempt(runId, "call-1", {
      status: "known",
      measuredInput: 1_200,
      ordinary: 1_000,
      read: 200,
      write: 0,
      generated: 100,
      costMicros: "30000",
      pricingVersion: "v1",
    });
    expect(firstSettle).toEqual({ updated: true });
    // Duplicate completion event cannot overwrite terminal known cost.
    const dupSettle = await store.settleUsageAttempt(runId, "call-1", {
      status: "known",
      costMicros: "999999",
    });
    expect(dupSettle).toEqual({ updated: false });

    // While reservation is active ($0.25) and call-1 is $0.03, total stays $0.25 (no double-count).
    const activeCheck = await store.checkBudgetCap(lease.run);
    expect(activeCheck.spentUsd).toBeCloseTo(0.25, 6);

    // Second call crashes after send -> uncertain ($0.04 hold), then reconciles known ($0.02).
    await store.recordUsageAttemptSent(
      lease,
      reservationId,
      { ...baseEv, callId: "call-2", logicalStepId: "b1:turn:0" },
      "40000",
    );
    const uncertainSettle = await store.settleUsageAttempt(runId, "call-2", {
      status: "uncertain",
      failurePhase: "post_send_uncertain",
    });
    expect(uncertainSettle).toEqual({ updated: true });
    await store.settleBudget(reservationId, null);

    // Run fails before completion: journal counts $0.03 known + $0.04 uncertain hold = $0.07.
    await store.finish(lease, "failed", "worker_crash");
    const afterCrash = await store.checkBudgetCap(lease.run);
    expect(afterCrash.spentUsd).toBeCloseTo(0.07, 6);

    // Reconcile uncertain call-2 to known $0.02 -> total $0.05 (matches invoice).
    const reconciled = await store.settleUsageAttempt(runId, "call-2", {
      status: "known",
      measuredInput: 800,
      costMicros: "20000",
    });
    expect(reconciled).toEqual({ updated: true });
    const summary = await store.loadRunUsageJournalSummary(runId);
    expect(summary).toEqual({
      attemptCount: 2,
      knownMicros: "50000",
      uncertainHoldMicros: "0",
    });

    // Even when status changes to completed with output.usage.costUsd = 0.05, journal run is counted ONCE.
    await pool.query(
      `UPDATE strivon.review_run
       SET status='completed', output=$2::jsonb
       WHERE id=$1`,
      [
        runId,
        JSON.stringify({
          body: "Done",
          findings: [],
          partial: false,
          usage: {
            provider: "openai",
            model: "gpt-4o",
            resolvedModel: "gpt-4o",
            inputTokens: 2000,
            outputTokens: 200,
            cacheReadTokens: 200,
            cacheWriteTokens: 0,
            costUsd: 0.05,
          },
        }),
      ],
    );
    const afterComplete = await store.checkBudgetCap(lease.run);
    expect(afterComplete.spentUsd).toBeCloseTo(0.05, 6);

    // Pre-dispatch abort (sent -> released) adds $0.00.
    await store.recordUsageAttemptSent(
      lease,
      null,
      { ...baseEv, callId: "call-aborted", logicalStepId: "b2:turn:0" },
      "50000",
    ).catch(async () => {
      // Expected lease rejection after finish; re-test on an active run below.
    });
    const abortRunId = await run({ ...fixture("usage-journal-abort"), prNumber: 211 });
    const abortLease = await claim(abortRunId);
    await store.recordUsageAttemptSent(
      abortLease,
      null,
      { ...baseEv, runId: abortRunId, callId: "call-rel", logicalStepId: "b0:turn:0" },
      "50000",
    );
    await store.settleUsageAttempt(abortRunId, "call-rel", { status: "released" });
    const afterRelease = await store.checkBudgetCap(abortLease.run);
    expect(afterRelease.spentUsd).toBeCloseTo(0.05, 6);

    // UTC billing-month boundary: previous-month queued_at is excluded from current month.
    await pool.query(
      `UPDATE strivon.review_run
       SET queued_at = (date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 minute'
       WHERE id = $1`,
      [runId],
    );
    const afterMonthShift = await store.checkBudgetCap(abortLease.run);
    expect(afterMonthShift.spentUsd).toBeCloseTo(0, 6);
  });

  test("two workers competing for final monthly balance alongside active journal settlement grant at most one", async () => {
    await setBudget(0.4, "hold");

    // Run A settles $0.15 in usage_attempt, leaving exact $0.25 headroom.
    const runA = await run({ ...fixture("race-a"), prNumber: 220 });
    const leaseA = await claim(runA);
    const resA = await store.reserveBudget(leaseA.run, 0.2);
    expect(resA.allowed).toBe(true);
    await store.recordUsageAttemptSent(
      leaseA,
      resA.reservationId!,
      {
        runId: runA,
        callId: "race-call-a",
        logicalStepId: "b0:turn:0",
        routeKey: "openai/gpt-4o/openai-completions:race",
        phase: "review",
        requestBytes: 2_000,
        predictedInput: 600,
        outputLimit: 512,
        measuredInput: null,
        ordinary: null,
        read: null,
        write: null,
        generated: null,
        costMicros: null,
        status: "sent",
      },
      "150000",
    );
    await store.settleUsageAttempt(runA, "race-call-a", {
      status: "known",
      measuredInput: 500,
      costMicros: "150000",
    });
    await store.settleBudget(resA.reservationId!, 0.15);
    await store.finish(leaseA, "failed", "partial_stop");

    // Workers B and C race concurrently for $0.20 each out of remaining $0.25 headroom.
    const leaseB = await claim(await run({ ...fixture("race-b"), prNumber: 221 }));
    const leaseC = await claim(await run({ ...fixture("race-c"), prNumber: 222 }));
    const [resB, resC] = await Promise.all([
      store.reserveBudget(leaseB.run, 0.2),
      store.reserveBudget(leaseC.run, 0.2),
    ]);
    const allowed = [resB, resC].filter((entry) => entry.allowed);
    const denied = [resB, resC].filter((entry) => !entry.allowed);
    expect(allowed).toHaveLength(1);
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({ reason: "monthly_budget_exceeded" });

    // Winner settles $0.12 in usage_attempt -> total exact $0.27 with zero double settlement.
    const winnerLease = resB.allowed ? leaseB : leaseC;
    const winnerResId = allowed[0]!.reservationId!;
    await store.recordUsageAttemptSent(
      winnerLease,
      winnerResId,
      {
        runId: winnerLease.run.id,
        callId: "race-call-winner",
        logicalStepId: "b0:turn:0",
        routeKey: "openai/gpt-4o/openai-completions:race",
        phase: "review",
        requestBytes: 2_000,
        predictedInput: 600,
        outputLimit: 512,
        measuredInput: null,
        ordinary: null,
        read: null,
        write: null,
        generated: null,
        costMicros: null,
        status: "sent",
      },
      "120000",
    );
    await store.settleUsageAttempt(winnerLease.run.id, "race-call-winner", {
      status: "known",
      measuredInput: 400,
      costMicros: "120000",
    });
    await store.settleBudget(winnerResId, 0.12);
    const finalCheck = await store.checkBudgetCap(winnerLease.run);
    expect(finalCheck.spentUsd).toBeCloseTo(0.27, 6);
  });

  test("reserveOptionalAttempt races compact and join against one slot durably across reload", async () => {
    const runId = await run({ ...fixture("opt-race"), prNumber: 230 });
    const lease = await claim(runId);
    const makeEv = (callId: string, phase: "compact" | "join") => ({
      runId,
      callId,
      logicalStepId: `${phase}:0`,
      routeKey: "openai/gpt-4o/openai-completions:opt",
      phase,
      attemptOrdinal: 1,
      requestBytes: 2_000,
      predictedInput: 600,
      outputLimit: 512,
      measuredInput: null,
      ordinary: null,
      read: null,
      write: null,
      generated: null,
      costMicros: null,
      status: "sent" as const,
      pricingVersion: "v1",
    });
    const limits = {
      maxOptionalCalls: 1,
      capMicros: "200000",
      finalReserveMicros: "50000",
    };

    const [compactRes, joinRes] = await Promise.all([
      store.reserveOptionalAttempt(lease, null, makeEv("opt-compact", "compact"), "10000", limits),
      store.reserveOptionalAttempt(lease, null, makeEv("opt-join", "join"), "10000", limits),
    ]);
    const granted = [compactRes, joinRes].filter((entry) => entry.allowed);
    const declined = [compactRes, joinRes].filter((entry) => !entry.allowed);
    expect(granted).toHaveLength(1);
    expect(declined).toEqual([{ allowed: false, reason: "optional_limit" }]);

    // Simulate process restart by reading durable ledger state from PostgreSQL.
    const reloaded = await store.loadRunUsageLedgerState(runId);
    expect(reloaded.optionalAttemptsUsed).toBe(1);
    expect(reloaded.attemptCount).toBe(1);
    expect(reloaded.attemptIds).toHaveLength(1);

    const afterRestart = await store.reserveOptionalAttempt(
      lease,
      null,
      makeEv("opt-after-restart", "join"),
      "10000",
      limits,
    );
    expect(afterRestart).toEqual({ allowed: false, reason: "optional_limit" });
  });
});
const output: GeneratedOutput = {
  body: "Verified result",
  findings: [],
  partial: false,
  usage: null,
};
function invalidRejection(): PublicationRejected {
  return new PublicationRejected({
    operation: "review_post",
    status: 422,
    reason: "invalid_anchor",
    retry: "never",
    outcome: "invalid_payload",
  });
}
function throttledRejection(): PublicationRejected {
  return new PublicationRejected({
    operation: "review_post",
    status: 429,
    reason: "scm_rate_limit",
    retry: "after_interval",
    retryAfterSeconds: 1,
    outcome: "throttled",
  });
}
function fixture(key = "head"): RunInput {
  return {
    sourceHost: "github.com",
    installationId: 11,
    owner: "fixture",
    repository: "repo",
    prNumber: 4,
    command: "review",
    requestedHead: key,
    actor: null,
    question: null,
    dedupeKey: key,
  };
}
