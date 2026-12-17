import type { Pool } from "pg";
import { logError } from "../log/log.ts";

export function startHeartbeat(pool: Pool) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  async function tick() {
    try {
      await pool.query(`INSERT INTO strivon.worker_heartbeat DEFAULT VALUES
        ON CONFLICT (singleton) DO UPDATE SET seen_at = clock_timestamp()`);
    } catch {
      logError("worker_heartbeat_failed");
    }
    if (!stopped) timer = setTimeout(tick, 30_000).unref();
  }
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
