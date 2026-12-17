import { startHeartbeat } from "../app/heartbeat.ts";
import { systemStatus, systemDiagnostics } from "./system.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { beforeAll, afterAll, describe, expect, test, vi } from "vitest";
import { runMigrations } from "../db/migrations.ts";
import { AuthService } from "./auth.ts";
import { ConsoleStore } from "./store.ts";
import { createDatabaseRuntime } from "./worker-runtime.ts";
import type { Run, RuntimeDependencies, Snapshot } from "../execution/contracts.ts";
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)(
  "browser-saved configuration drives the real worker without environment edits",
  () => {
    let admin: Pool,
      pool: Pool,
      store: ConsoleStore,
      org: string,
      created = false;
    const name = `strivon_settings_worker_${randomUUID().replaceAll("-", "")}`;
    const key = randomBytes(32).toString("hex"),
      bootstrap = randomBytes(32).toString("hex");
    const output = { body: "Fixture", findings: [], partial: false, usage: null };
    const publish = vi.fn(async () => "remote-id");
    const publishCheckRun = vi.fn(async () => {});
    const factory = vi.fn((): RuntimeDependencies => ({
      generation: { generate: async () => output },
      scm: {
        snapshot: async () => snapshot,
        canExecute: async () => true,
        currentHead: async () => ({ headSha: "head", open: true, isFork: false }),
        publish,
        reconcile: async () => ({ kind: "absent" }),
        publishCheckRun,
      },
    }));
    let runtime: RuntimeDependencies;
    const snapshot: Snapshot = {
      headSha: "head",
      baseSha: "base",
      title: "Fixture",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [],
      partial: false,
      trustedInstructions: "",
    };
    const run: Run = {
      id: randomUUID(),
      sourceHost: "github.com",
      installationId: 10,
      owner: "fixture",
      repository: "project",
      prNumber: 1,
      command: "review",
      requestedHead: "head",
      headSha: "head",
      actor: null,
      question: null,
      dedupeKey: "fixture",
      status: "running",
      attempts: 1,
      output: null,
    };
    beforeAll(async () => {
      admin = new Pool({ connectionString: url });
      await admin.query(`CREATE DATABASE ${name}`);
      created = true;
      const connection = new URL(url!);
      connection.pathname = `/${name}`;
      pool = new Pool({ connectionString: connection.toString() });
      await runMigrations(pool);
      store = new ConsoleStore(pool, key);
      const auth = new AuthService(pool, { bootstrapToken: bootstrap, encryptionKey: key });
      const claim = await auth.claimBootstrap(bootstrap);
      const owner = await auth.register({
        email: "worker@example.test",
        password: randomBytes(20).toString("hex"),
        claim,
      });
      org = owner.user.orgId;
      await store.saveGithub(
        org,
        { appId: "42", privateKey: "fixture-key", installationId: 10 },
        true,
      );
      await store.syncRepositories(org, [
        {
          githubId: "123",
          installationId: 10,
          owner: "fixture",
          name: "project",
          url: "https://github.com/fixture/project",
          private: true,
          defaultBranch: "main",
          description: null,
          enabled: false,
        },
      ]);
      await store.selectRepositories(org, ["123"]);
      await store.saveModel(
        org,
        { provider: "custom", modelId: "model-one", apiKey: "fixture-secret-one" },
        true,
      );
      await store.completeSetup(org);
      runtime = createDatabaseRuntime(pool, key, factory);
    });
    afterAll(async () => {
      await pool?.end();
      if (created) {
        for (let i = 0; i < 100; i++) {
          const r = await admin.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1",
            [name],
          );
          if (!r.rows[0].n) break;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        await admin.query(`DROP DATABASE ${name}`);
      }
      await admin?.end();
    });
    test("reports worker liveness and delivery failures without exporting credentials", async () => {
      expect((await systemStatus(pool)).worker).toBe("missing");
      const stop = startHeartbeat(pool);
      try {
        await expect.poll(async () => (await systemStatus(pool)).worker).toBe("online");
      } finally {
        stop();
      }
      await pool.query(
        "UPDATE strivon.worker_heartbeat SET seen_at = now() - interval '2 minutes'",
      );
      await pool.query(`WITH delivery AS (
        INSERT INTO strivon.webhook_delivery(source_host, delivery_id, event, body_sha256)
        VALUES ('github.com','fixture','push',repeat('a',64)) RETURNING id
      ) INSERT INTO strivon.outbox_message(delivery_id, topic, schema_version, payload, failed_at)
        SELECT id, 'fixture', 1, '{"secret":"private-payload"}', now() FROM delivery`);
      const diagnostics = await systemDiagnostics({
        pool,
        encryptionKey: key,
        bootstrapToken: bootstrap,
        webhookSecret: "private-secret",
      });
      expect(diagnostics.status).toMatchObject({ worker: "stale", deadLetters: 1 });
      expect(diagnostics.queue.pending).toBe(0);
      expect(diagnostics.migrations).toContainEqual(
        expect.objectContaining({ id: "0018_worker_heartbeat.sql" }),
      );
      for (const secret of [key, bootstrap, "private-secret", "private-payload"])
        expect(JSON.stringify(diagnostics)).not.toContain(secret);
    });
    test("uses encrypted UI settings and refreshes changed model configuration", async () => {
      await expect(
        runtime.generation.generate(run, snapshot, AbortSignal.timeout(1000)),
      ).resolves.toEqual(output);
      expect(factory).toHaveBeenCalledOnce();
      await store.saveModel(
        org,
        { provider: "custom", modelId: "model-two", apiKey: "fixture-secret-two" },
        true,
      );
      await runtime.generation.generate(run, snapshot, AbortSignal.timeout(1000));
      expect(factory).toHaveBeenCalledTimes(2);
      expect(
        (
          factory.mock.calls as unknown as [
            [{ model: { modelId: string } }],
            [{ model: { modelId: string } }],
          ]
        )[1][0].model.modelId,
      ).toBe("model-two");
    });
    test("forwards publishCheckRun through the worker SCM proxy", async () => {
      const outcome = {
        conclusion: "failure" as const,
        title: "1 blocking finding",
        summary: "Strivon review completed.",
      };
      const signal = AbortSignal.timeout(1000);
      expect(runtime.scm.publishCheckRun).toBeTypeOf("function");
      await runtime.scm.publishCheckRun!(run, "in_progress", undefined, signal);
      await runtime.scm.publishCheckRun!(run, "completed", outcome, signal);
      expect(publishCheckRun).toHaveBeenCalledWith(run, "in_progress", undefined, signal);
      expect(publishCheckRun).toHaveBeenCalledWith(run, "completed", outcome, signal);
    });
    test("unselected repositories and other installations cannot reach the provider", async () => {
      await expect(
        runtime.generation.generate(
          { ...run, repository: "other" },
          snapshot,
          AbortSignal.timeout(1000),
        ),
      ).rejects.toMatchObject({ code: "repository_disabled" });
      await expect(
        runtime.scm.snapshot({ ...run, installationId: 99 }, AbortSignal.timeout(1000)),
      ).rejects.toMatchObject({ code: "repository_disabled" });
    });
    test("disabling repositories stops an already-prepared publication before sending", async () => {
      await store.selectRepositories(org, []);
      await expect(
        runtime.scm.publish(run, output, "marker", AbortSignal.timeout(1000)),
      ).rejects.toMatchObject({ code: "publication_not_sent" });
      expect(publish).not.toHaveBeenCalled();
    });
  },
);
