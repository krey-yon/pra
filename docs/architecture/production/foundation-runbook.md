# P1 foundation operating notes

Current capability: validated host configuration, migrations and durable signed webhook intake. Normal Compose starts PostgreSQL, migration and HTTP. Live execution is now available through the opt-in worker configuration described in [worker-runbook.md](worker-runbook.md); admin UI and later release gates remain unfinished.

## New isolated install

```sh
npm run init:secrets
export STRIVON_SECRETS_DIR="$PWD/.secrets"
docker compose up --build -d
```

The initializer creates a private 0700 directory with generated database/webhook values in read-only files. It never prints secrets or rotates an existing database password. Compose mounts only required individual secret files read-only; nonroot app users can read them inside the container. The host parent directory prevents traversal by other host users. Never copy those files into a shared directory. `.gitignore` and `.dockerignore` exclude the default secret directory; an externally chosen secret root must remain outside the build context or be explicitly ignored.

The database remains internal to the Compose network; HTTP binds 127.0.0.1:7224. Use `/health` for process liveness and `/ready` for a compatible database schema. The web process also checks schema before binding. A host reverse proxy manages public HTTPS; no UI TLS or Docker control exists.

An existing PostgreSQL volume keeps its old credentials. Do not regenerate files to rotate a database password. Back up and update the existing role/password plus matching host connection secret deliberately, or use a fresh explicitly named deployment/volume. Do not remove a volume to bypass a credential mismatch.

To run migrations outside Compose, supply `DATABASE_URL` or `DATABASE_URL_FILE` under a host-controlled `SECRET_FILE_ROOT`, then `npm run db:migrate`. No webhook secret is required for this worker-role migration command. Migrations need schema creation privileges; runtime roles should be separately restricted in a production deployment. The current Compose single-role setup is a foundation convenience; role separation is a remaining release-hardening gate.

## Intake contract

Signed recognized events require `x-github-event` and bounded `x-github-delivery` identity. They commit a delivery record and versioned normalized outbox payload atomically. Exact replay returns 202 already accepted; same identity with changed body/event returns 409. Invalid signature returns 401, invalid metadata/payload returns 400, oversized body returns 413 and unavailable persistence returns 503. Verified unsupported events/ping return 200 ignored; no work is claimed for them.

The foundation alone does not execute reviews. The P2 worker now adds dispatch, durable runs, fork/actor/head policy and publication gates; enable it only through the explicit worker configuration. Do not confuse the web-only default with a functioning reviewer.

## Tests

```sh
npm run typecheck
npx oxlint --deny-warnings src scripts
npm test
TEST_DATABASE_URL='postgres://test-user@127.0.0.1:5432/test-db' npm run test:integration
```

Integration tests require CREATE DATABASE on an isolated test server. Each suite creates a unique database and removes only that database after sessions close; it never drops the configured application's schema. Without TEST_DATABASE_URL, integration suites explicitly skip during ordinary unit runs. The CI job supplies an ephemeral PostgreSQL service so these suites run there.

No production credentials or source are sent to models in these tests. Secret bootstrap fixtures use temporary directories with generated values. The architecture/research HTML pages are planning documents; opening them does not run or configure the application.
