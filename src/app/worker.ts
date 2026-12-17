import { startHeartbeat } from "./heartbeat.ts";
import { setTimeout as wait } from "node:timers/promises";
import { loadConfig, type Config } from "../config/config.ts";
import { resolveHostSecret } from "../config/host-secret.ts";
import { connectDatabase, openDatabasePool } from "../db/database.ts";
import { assertSchemaReady } from "../db/migrations.ts";
import { logError, logInfo } from "../log/log.ts";
import { openWorkQueue } from "../work/work-queue.ts";
import { startExecutionWorker } from "../execution/worker.ts";
import { createRuntime } from "../runtime/index.ts";
import { createDatabaseRuntime } from "../console/worker-runtime.ts";
import { ConsoleStore } from "../console/store.ts";
import { AppError } from "../errors/app-error.ts";

export type WorkerProcessHandle = {
  stop: () => Promise<void>;
};

export async function startWorkerProcess(
  config: Config = loadConfig(),
  env: NodeJS.ProcessEnv = process.env,
  options: { manageSignals?: boolean; signal?: AbortSignal } = {},
): Promise<WorkerProcessHandle> {
  const mode = env.CONFIG_MODE ?? "host";
  if (mode !== "host" && mode !== "database")
    throw new AppError("invalid_config", "invalid worker configuration mode");
  const key = mode === "database" ? resolveHostSecret(env, "ENCRYPTION_KEY", true)! : undefined;
  const hostDependencies = mode === "host" ? createRuntime(env) : undefined;
  const pool = openDatabasePool(config.databaseUrl);
  const boss = openWorkQueue(config.databaseUrl);
  boss.on("error", () => logError("work_queue_error"));
  const controller = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  let worker: Awaited<ReturnType<typeof startExecutionWorker>> | undefined;
  let stopHeartbeat: (() => void) | undefined;
  let stopping: Promise<void> | undefined;
  let initial: Promise<void> | undefined;
  async function shutdown(): Promise<void> {
    if (stopping) return stopping;
    controller.abort();
    stopping = (async () => {
      const deadline = setTimeout(() => {
        logError("worker_shutdown_timeout");
        process.exit(1);
      }, 20_000);
      deadline.unref();
      try {
        await initial?.catch(() => {});
        stopHeartbeat?.();
        if (worker) await worker.stop();
        else await boss.stop();
        await pool.end();
      } finally {
        clearTimeout(deadline);
      }
    })();
    return stopping;
  }
  const onSignal = () => {
    void shutdown().catch(() => {
      logError("worker_shutdown_failed");
      process.exitCode = 1;
    });
  };
  const manageSignals = options.manageSignals !== false;
  if (manageSignals) {
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }
  initial = (async () => {
    await connectDatabase(pool);
    await assertSchemaReady(pool);
    if (mode === "database") {
      const store = new ConsoleStore(pool, key!);
      let announced = false;
      while (!controller.signal.aborted) {
        const settings = await store.runtimeConfiguration();
        if (settings?.completedAt && settings.github && settings.model) break;
        if (!announced) {
          logInfo("worker_waiting_for_browser_setup");
          announced = true;
        }
        try {
          await wait(1_000, undefined, { signal: controller.signal });
        } catch {
          break;
        }
      }
    }
    if (controller.signal.aborted) return;
    worker = await startExecutionWorker(
      pool,
      boss,
      config,
      hostDependencies ?? createDatabaseRuntime(pool, key!),
    );
    stopHeartbeat = startHeartbeat(pool);
    logInfo("worker_ready");
  })();
  try {
    await initial;
    return { stop: shutdown };
  } catch (error) {
    if (manageSignals) {
      process.removeListener("SIGINT", onSignal);
      process.removeListener("SIGTERM", onSignal);
    }
    try {
      await boss.stop();
    } catch {
      logError("work_queue_cleanup_failed");
    }
    await pool.end();
    throw error;
  }
}
