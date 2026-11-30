import { loadConfig } from "../src/config/config.ts";
import { openDatabasePool } from "../src/db/database.ts";
import { runMigrations } from "../src/db/migrations.ts";

async function main(): Promise<void> {
  const config = loadConfig({ ...process.env, ROLE: "worker" });
  const pool = openDatabasePool(config.databaseUrl);
  try {
    await runMigrations(pool);
    console.info("database migrations applied");
  } finally {
    await pool.end();
  }
}

void main().catch(() => {
  console.error("database migration failed; inspect configuration and migration history");
  process.exitCode = 1;
});
