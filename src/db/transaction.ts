import type { Pool, PoolClient } from "pg";

/** Keep transactions short. Never place a provider/SCM/network call inside operation. */
export async function inTransaction<T>(
  pool: Pool,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discardConnection = false;
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error: unknown) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // An uncertain transaction must never return to the available pool.
      discardConnection = true;
    }
    throw error;
  } finally {
    client.release(discardConnection);
  }
}
