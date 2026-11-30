# Contributing to Strivon

Thank you for helping improve Strivon.

## Prerequisites

- Node.js `>= 24.22.2`
- npm `>= 11.19.1 < 12`
- PostgreSQL (for database integration tests via `TEST_DATABASE_URL`)
- Docker / Docker Compose (for `scripts/try-strivon.sh` and `scripts/install.sh`)

## Architecture Overview

- Architecture Decision Records: [`docs/architecture/production/adrs/`](docs/architecture/production/adrs/)
- System diagram (Excalidraw): [`docs/architecture/strivon-agentic-architecture.excalidraw`](docs/architecture/strivon-agentic-architecture.excalidraw)
- Execution boundary (`webhook -> outbox -> pg-boss -> ExecutionStore -> orchestrator`): [`src/execution/`](src/execution/)
- AI review runtime (`risk-profile -> symbol-impact -> prompts -> agent-loop -> verifier -> memory`): [`src/runtime/`](src/runtime/)

## Local Verification

Run checks before opening a pull request:

```bash
npm run typecheck
npm run check:runtime
npm run lint
npm run build:console
npx astryx doctor --built src/console/ui
npm run eval
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/strivon_test npm test
```

To run the live PR benchmark against an actual model provider:

```bash
MODEL_API_KEY=... npm run eval -- --provider openai --model gpt-5-mini
```

If your changes touch `site/`:

```bash
npm --prefix site run lint
npm --prefix site run build
```

## Extending Strivon

1. **Adding a slash command**:
   - Parse the command in [`src/execution/admission.ts`](src/execution/admission.ts) (never trust webhook actor identity during admission; let `performRun` enforce collaborator permission via `canExecute`).
   - Add execution handling in [`src/execution/orchestrator.ts`](src/execution/orchestrator.ts) and update command tests in [`src/execution/admission.test.ts`](src/execution/admission.test.ts).
2. **Adding an AI model provider**:
   - Register the provider factory in [`src/runtime/provider-catalog.ts`](src/runtime/provider-catalog.ts) and display entry in `providerChoices` inside [`src/console/connections.ts`](src/console/connections.ts).
   - Verify compatibility with `npx vitest run src/runtime/provider-catalog.test.ts`.
3. **Adding a read-only agent tool**:
   - Expose typed methods on `RepoToolGateway` in [`src/execution/contracts.ts`](src/execution/contracts.ts), implement safely in [`src/runtime/github.ts`](src/runtime/github.ts) (`buildRepoTools` — enforce path/size bounds), and register the TypeBox schema in [`src/runtime/agent-loop.ts`](src/runtime/agent-loop.ts).
4. **Adding benchmark PR cases**:
   - Add annotated bug or clean trap PR fixtures to [`eval/fixtures.ts`](eval/fixtures.ts) and confirm `npm run eval` passes cleanly.

## UI Conventions

- The self-hosted console UI (`src/console/ui/`) uses React 19 and `@astryxdesign/core` (`AGENTS.md`). Avoid raw `<div>` wrappers or hardcoded hex/px values where Astryx layout components and theme tokens apply, and rebuild `src/console/assets/` with `npm run build:console` before committing UI changes.
- The docs and landing page (`site/`) uses Next.js App Router (`site/AGENTS.md`) and semantic Warm Paper CSS tokens in `site/src/app/globals.css`.

## Pull Requests

- Keep changes focused and include tests for new behavior or bug fixes.
- Ensure no secrets, `.env` files, or `.pem` private keys are staged.
