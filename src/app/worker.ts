import { type Pool } from "pg";
import { openDatabasePool } from "../db/database.ts";
import { logError, logInfo } from "../log/log.ts";
import { drainWorkQueue, openWorkQueue, startWorkQueue } from "../work/work-queue.ts";

const workerHoldMs = 2 ** 30;

export function startWorkerProcess(databaseUrl: string): void {
  const pool = openDatabasePool(databaseUrl);
  const boss = openWorkQueue(databaseUrl);
  logInfo("worker ready");
  void startWorkQueue(boss).catch(() => {
    logError("work queue failed");
  });
  stayAliveUntilStop(pool, boss);
}

function stayAliveUntilStop(pool: Pool, boss: WorkQueue): void {
  const hold = setInterval(keepWorkerScheduled, workerHoldMs);
  exitWorkerOn("SIGINT", hold, pool, boss);
  exitWorkerOn("SIGTERM", hold, pool, boss);
}

function keepWorkerScheduled(): void {
  return;
}

function exitWorkerOn(
  signal: NodeJS.Signals,
  hold: ReturnType<typeof setInterval>,
  pool: Pool,
  boss: WorkQueue,
): void {
  process.once(signal, () => {
    clearInterval(hold);
    void closePoolThenExit(pool, boss);
  });
}

async function closePoolThenExit(pool: Pool, boss: WorkQueue): Promise<void> {
  try {
    await drainWorkQueue(boss);
  } catch {
    logError("work queue drain failed");
  }
  await pool.end();
  process.exit(0);
}

type WorkQueue = {
  stop: () => Promise<void>;
};
