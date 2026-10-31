import { Pool } from "pg";

export function openDatabasePool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl });
}
