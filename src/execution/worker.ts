import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { AppError } from "../errors/app-error.ts";
import type { Config } from "../config/config.ts";
import { logError } from "../log/log.ts";
import { extractReviewThreadUpdate, planRuns } from "./admission.ts";
import type { RuntimeDependencies } from "./contracts.ts";
import { executeRun } from "./orchestrator.ts";
import { ExecutionStore } from "./store.ts";
import { PostgresAgentMemory } from "../runtime/memory.ts";

export const inboxQueue = "strivon.inbox.v1";
export const runQueue = "strivon.run.v1";
type IdJob = { outboxId?: string; runId?: string };
function requireId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9-]{36}$/i.test(value))
    throw new AppError("invalid_job", "invalid execution job");
  return value;
}

/** Registers real consumers before starting the recoverable durable dispatcher. */
export async function startExecutionWorker(
  pool: Pool,
  boss: PgBoss,
  policy: Config,
  deps: RuntimeDependencies,
): Promise<{ stop: () => Promise<void>; tick: () => Promise<void> }> {
  const store = new ExecutionStore(pool);
  const baseDeps: RuntimeDependencies = deps.memory
    ? deps
    : { ...deps, memory: new PostgresAgentMemory(pool) };
  const effectiveDeps: RuntimeDependencies = {
    ...baseDeps,
    recordRunEvent:
      deps.recordRunEvent ??
      ((runId, event, payload) => store.recordRunEvent(runId, event, payload)),
  };
  const stopping = new AbortController();
  await boss.start();
  for (const name of [inboxQueue, runQueue])
    await boss.createQueue(name, { retryLimit: 3, retryDelay: 2, retryBackoff: true });
  await boss.work<IdJob>(
    inboxQueue,
    { batchSize: 1, pollingIntervalSeconds: 0.5 },
    async (jobs) => {
      for (const job of jobs) {
        const id = requireId(job.data.outboxId);
        const envelope = await store.loadEnvelope(id);
        const threadUpdate = extractReviewThreadUpdate(envelope.sourceHost, envelope.dispatch);
        if (threadUpdate && effectiveDeps.memory?.syncReviewThread) {
          await effectiveDeps.memory.syncReviewThread(threadUpdate);
        }
        const runs = await store.accept(
          id,
          planRuns(envelope.sourceHost, envelope.dispatch, policy),
        );
        for (const runId of runs) await enqueueRun(runId);
      }
    },
  );
  await boss.work<IdJob>(
    runQueue,
    { batchSize: 1, pollingIntervalSeconds: 0.5, localConcurrency: 4 },
    async (jobs) => {
      for (const job of jobs)
        await executeRun(
          store,
          requireId(job.data.runId),
          effectiveDeps,
          AbortSignal.any([job.signal, stopping.signal]),
        );
    },
  );
  async function enqueueRun(runId: string): Promise<void> {
    await boss.send(
      runQueue,
      { runId },
      { singletonKey: runId, singletonSeconds: 30, expireInSeconds: 180 },
    );
  }
  let active: Promise<void> | undefined;
  let stopped = false;
  async function dispatch(): Promise<void> {
    for (const claim of await store.claimOutbox()) {
      if (stopped) break;
      try {
        const id = await boss.send(inboxQueue, { outboxId: claim.id }, { expireInSeconds: 60 });
        if (!id) throw new AppError("queue_unavailable", "queue did not accept work");
        await store.dispatched(claim, id);
      } catch {
        await store.releaseOutbox(claim, "queue_dispatch_failed");
      }
    }
    for (const id of await store.pendingRunIds()) {
      if (stopped) break;
      await enqueueRun(id);
    }
  }
  function tick(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (active) return active;
    active = dispatch().finally(() => {
      active = undefined;
    });
    return active;
  }
  await tick();
  const timer = setInterval(() => {
    void tick().catch(() => logError("execution_dispatch_failed"));
  }, 1_000);
  let indexTimer: ReturnType<typeof setInterval> | undefined;
  let indexKick: ReturnType<typeof setTimeout> | undefined;
  if (effectiveDeps.indexRepos) {
    const kick = () => {
      if (stopped) return;
      void effectiveDeps.indexRepos?.().catch(() => logError("repo_index_failed"));
    };
    indexKick = setTimeout(kick, 2_000);
    indexKick.unref();
    indexTimer = setInterval(kick, 300_000);
    indexTimer.unref();
  }
  return {
    tick,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      if (indexTimer) clearInterval(indexTimer);
      if (indexKick) clearTimeout(indexKick);
      await active;
      // Abort any in-flight provider calls; uncertain writes remain durably gated.
      stopping.abort();
      await boss.stop({ graceful: true, timeout: 15_000 });
    },
  };
}
