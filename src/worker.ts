import { type Pool } from "pg";
import { openDatabasePool } from "./database.ts";
import { logInfo } from "./log.ts";

const workerHoldMs = 2 ** 30;

export function startWorkerProcess(databaseUrl: string): void {
  const pool = openDatabasePool(databaseUrl);
  logInfo("worker ready");
  stayAliveUntilStop(pool);
}

function stayAliveUntilStop(pool: Pool): void {
  const hold = setInterval(keepWorkerScheduled, workerHoldMs);
  exitWorkerOn("SIGINT", hold, pool);
  exitWorkerOn("SIGTERM", hold, pool);
}

function keepWorkerScheduled(): void {
  return;
}

function exitWorkerOn(
  signal: NodeJS.Signals,
  hold: ReturnType<typeof setInterval>,
  pool: Pool,
): void {
  process.once(signal, () => {
    clearInterval(hold);
    void closePoolThenExit(pool);
  });
}

async function closePoolThenExit(pool: Pool): Promise<void> {
  await pool.end();
  process.exit(0);
}
