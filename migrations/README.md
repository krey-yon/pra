# Application migrations

The `strivon` schema belongs to the application. pg-boss owns its own schema; do not modify its tables here.

`src/db/migrations.ts` lists the SQL files included in a release. The migration command takes a PostgreSQL transaction-scoped advisory lock, checks the ordered SHA-256 migration history, applies pending SQL, and writes the ledger in the same transaction. A changed checksum or unknown/newer migration fails safely. Never edit a released migration; add another entry and update the manifest.

Run `node scripts/migrate.ts` with host-provided `DATABASE_URL` or `DATABASE_URL_FILE`. This is an explicit deployment step; HTTP and worker startup only check compatibility. The runtime image must include this directory. Prefer a separately credentialed migration role with DDL rights; normal runtime only needs its application/queue permissions.

The first migration persists webhook metadata and a versioned normalized outbox envelope atomically. It does not create review jobs or implement a dispatcher. Payload envelope: `{schemaVersion: 1, deliveryId, event, dispatch}`. Topic: `scm.webhook.received.v1`. A future dispatcher must lease messages, send ID-only jobs, and mark delivery with the matching lease token; repeated sends must be safe at the logical-run boundary.

Database tests are explicitly skipped unless `TEST_DATABASE_URL` is provided. That connection must have `CREATE DATABASE` permission. The suite creates and drops its own uniquely named temporary database, not the caller's application schema. Routine unit tests do not require Docker or production credentials.
