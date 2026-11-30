# Contributing to Strivon

Thank you for helping improve Strivon.

## Prerequisites

- Node.js `>= 24.22.2`
- npm `>= 11.19.1 < 12`
- PostgreSQL (for database integration tests via `TEST_DATABASE_URL`)
- Docker / Docker Compose (for `scripts/try-strivon.sh` and `scripts/install.sh`)

## Local Verification

Run checks before opening a pull request:

```bash
npm run typecheck
npm run lint
npm run build:console
npx astryx doctor --built src/console/ui
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/strivon_test npm test
```

If your changes touch `site/`:

```bash
npm --prefix site run lint
npm --prefix site run build
```

## UI Conventions

- The self-hosted console UI (`src/console/ui/`) uses React 19 and `@astryxdesign/core` (`AGENTS.md`). Avoid raw `<div>` wrappers or hardcoded hex/px values where Astryx layout components and theme tokens apply, and rebuild `src/console/assets/` with `npm run build:console` before committing UI changes.
- The docs and landing page (`site/`) uses Next.js App Router (`site/AGENTS.md`) and semantic Warm Paper CSS tokens in `site/src/app/globals.css`.

## Pull Requests

- Keep changes focused and include tests for new behavior or bug fixes.
- Ensure no secrets, `.env` files, or `.pem` private keys are staged.
