import { createHmac, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { handleHttpRequest } from "../app/index.ts";
import { loadConfig } from "../config/config.ts";
import { runMigrations, assertSchemaReady } from "../db/migrations.ts";
import { startExecutionWorker } from "./worker.ts";
import { PublicationNotSent, PublicationRejected } from "./publication-error.ts";
import { executeRun } from "./orchestrator.ts";
import { ExecutionStore } from "./store.ts";
import type { Run, RuntimeDependencies, Snapshot } from "./contracts.ts";

const testUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!testUrl)(
  "signed webhook → PostgreSQL outbox → pg-boss → reviewer → acknowledged SCM publication",
  () => {
    let admin: Pool, pool: Pool, boss: PgBoss;
    let worker: Awaited<ReturnType<typeof startExecutionWorker>>;
    const databaseName = `strivon_worker_${randomUUID().replaceAll("-", "")}`;
    let created = false;
    const secret = randomUUID();
    const remote = new Map<string, string>();
    let unsentBlocked = true;
    const writes = new Map<string, number>();
    const publicationAttempts = new Map<string, number>();
    const generated = vi.fn(async () => ({
      body: "Reviewed with evidence",
      findings: [],
      partial: false,
      usage: null,
    }));
    const publications = vi.fn(async (run: Run, _output: unknown, marker: string) => {
      publicationAttempts.set(run.repository, (publicationAttempts.get(run.repository) ?? 0) + 1);
      if (run.repository === "invalid")
        throw new PublicationRejected({
          operation: "review_post",
          status: 422,
          reason: "invalid_anchor",
          retry: "never",
          outcome: "invalid_payload",
        });
      if (run.repository === "unsent" && unsentBlocked)
        throw new PublicationNotSent("preflight_unavailable");
      writes.set(run.id, (writes.get(run.id) ?? 0) + 1);
      const id = randomUUID();
      remote.set(marker, id);
      if (run.repository === "uncertain")
        throw new Error("connection lost after remote acknowledgement");
      return id;
    });
    function snapshot(run: Run): Snapshot {
      return {
        headSha: run.repository === "stale" ? "new-head" : "head",
        baseSha: "base",
        title: "Fixture",
        body: "",
        state: "open",
        isFork: run.repository === "fork",
        draft: false,
        files: [],
        partial: false,
        trustedInstructions: "",
      };
    }
    const deps: RuntimeDependencies = {
      generation: { generate: generated },
      scm: {
        snapshot: async (run) => snapshot(run),
        canExecute: async (run) => run.actor !== "outsider",
        currentHead: async (run) => ({
          headSha: snapshot(run).headSha,
          open: true,
          isFork: snapshot(run).isFork,
        }),
        publish: publications,
        reconcile: async (_run, marker) =>
          remote.has(marker)
            ? { kind: "found", externalId: remote.get(marker)! }
            : { kind: "absent" },
      },
    };
    beforeAll(async () => {
      admin = new Pool({ connectionString: testUrl, connectionTimeoutMillis: 5_000 });
      await admin.query(`CREATE DATABASE ${databaseName}`);
      created = true;
      const url = new URL(testUrl!);
      url.pathname = `/${databaseName}`;
      pool = new Pool({ connectionString: url.toString(), connectionTimeoutMillis: 5_000 });
      await runMigrations(pool);
      boss = new PgBoss(url.toString());
      const policy = loadConfig({
        DATABASE_URL: url.toString(),
        WEBHOOK_SECRET: secret,
        FEATURE_DESCRIBE: "off",
      });
      worker = await startExecutionWorker(pool, boss, policy, deps);
    }, 30_000);
    afterAll(async () => {
      await worker?.stop();
      await pool?.end();
      if (created) {
        const until = Date.now() + 5_000;
        while (Date.now() < until) {
          const remaining = await admin.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
            [databaseName],
          );
          if (remaining.rows[0].n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await admin.query(`DROP DATABASE ${databaseName}`);
      }
      await admin?.end();
    }, 30_000);
    async function deliver(repository: string, deliveryId = randomUUID()): Promise<void> {
      const body = Buffer.from(
        JSON.stringify({
          action: "opened",
          installation: { id: 11 },
          repository: {
            full_name: `fixture/${repository}`,
            owner: { login: "fixture" },
            name: repository,
          },
          pull_request: {
            number: 1,
            title: "Fixture",
            state: "open",
            head: { sha: "head", ref: "feature" },
            base: { sha: "base", ref: "main" },
          },
          sender: { login: "maintainer" },
        }),
      );
      const request = {
        method: "POST",
        url: "/webhooks",
        headers: {
          "x-github-event": "pull_request",
          "x-github-delivery": deliveryId,
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
        },
        async *[Symbol.asyncIterator]() {
          yield body;
        },
      } as unknown as IncomingMessage;
      let code = 0;
      const response = {
        writeHead(status: number) {
          code = status;
        },
        end() {},
      } as unknown as ServerResponse;
      await handleHttpRequest(request, response, pool, assertSchemaReady, secret);
      expect(code).toBe(202);
      await worker.tick();
    }
    async function waitStatus(repo: string, status: string): Promise<string> {
      let id = "";
      await vi.waitFor(
        async () => {
          const result = await pool.query(
            "SELECT id,status FROM strivon.review_run WHERE repository=$1",
            [repo],
          );
          expect(result.rows).toHaveLength(1);
          expect(result.rows[0].status).toBe(status);
          id = result.rows[0].id;
        },
        { timeout: 12_000, interval: 100 },
      );
      return id;
    }
    test("replays and independent delivery IDs for one head publish once", async () => {
      const id = randomUUID();
      await deliver("happy", id);
      await deliver("happy", id);
      await deliver("happy");
      await waitStatus("happy", "completed");
      expect(publications.mock.calls.filter(([run]) => run.repository === "happy")).toHaveLength(1);
      const ack = await pool.query(
        "SELECT p.status,p.external_id FROM strivon.publication_intent p JOIN strivon.review_run r ON r.id=p.run_id WHERE r.repository='happy'",
      );
      expect(ack.rows[0].external_id).toBeTruthy();
    }, 20_000);
    test("fork and stale head are held/superseded before generation", async () => {
      const before = generated.mock.calls.length;
      await deliver("fork");
      await deliver("stale");
      await waitStatus("fork", "held");
      await waitStatus("stale", "superseded");
      expect(generated.mock.calls.length).toBe(before);
    }, 20_000);
    test("proven-unsent preflight failure releases the gate and reuses saved generation", async () => {
      await deliver("unsent");
      const id = await waitStatus("unsent", "prepared");
      const count = generated.mock.calls.length;
      expect(writes.get(id)).toBeUndefined();
      expect(
        (await pool.query("SELECT 1 FROM strivon.publication_gate WHERE run_id=$1", [id])).rowCount,
      ).toBe(0);
      unsentBlocked = false;
      // The proven-unsent retry is deferred by its persisted backoff.
      await pool.query(
        `UPDATE strivon.review_run SET publication_retry_at=clock_timestamp()-interval '1 second',
         schedule_after=clock_timestamp()-interval '1 second' WHERE id=$1`,
        [id],
      );
      await executeRun(new ExecutionStore(pool), id, deps);
      await waitStatus("unsent", "completed");
      expect(generated.mock.calls.length).toBe(count);
      expect(writes.get(id)).toBe(1);
    }, 20_000);
    test("definitive invalid-anchor rejection fails the run, frees its gate and is never reposted", async () => {
      await deliver("invalid");
      const id = await waitStatus("invalid", "failed");
      expect(publicationAttempts.get("invalid")).toBe(1);
      expect(
        (await pool.query("SELECT 1 FROM strivon.publication_gate WHERE run_id=$1", [id])).rowCount,
      ).toBe(0);
      // A redelivered job cannot claim terminal work or issue a second write.
      await executeRun(new ExecutionStore(pool), id, deps);
      expect(publicationAttempts.get("invalid")).toBe(1);
    }, 20_000);
    test("lost publication response is reconciled after worker restart without regenerating or reposting", async () => {
      await deliver("uncertain");
      const runId = await waitStatus("uncertain", "reconciling");
      const before = generated.mock.calls.length;
      await worker.stop();
      // A new store/worker process can resume only from persisted state and remote marker.
      // The bounded probe becomes eligible after its persisted backoff.
      await pool.query(
        "UPDATE strivon.review_run SET schedule_after=clock_timestamp()-interval '1 second' WHERE id=$1",
        [runId],
      );
      await executeRun(new ExecutionStore(pool), runId, deps);
      await waitStatus("uncertain", "completed");
      expect(generated.mock.calls.length).toBe(before);
      expect(
        publications.mock.calls.filter(([run]) => run.repository === "uncertain"),
      ).toHaveLength(1);
    }, 20_000);
  },
);
