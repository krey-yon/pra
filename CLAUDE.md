# CLAUDE.md

Project instructions for AI coding agents working in **Strivon (`pra`)**.

## Tech Stack
- **Runtime & Language:** Node.js `>=24.22.2` (native TypeScript execution, `erasableSyntaxOnly: true`, `.ts` import extensions), TypeScript `7.0.2`
- **Backend:** Native `node:http` server (`src/app/index.ts`), PostgreSQL (`pg`), durable job queue (`pg-boss`), GitHub App (`@octokit/rest`, `@octokit/auth-app`)
- **AI Runtime:** `@earendil-works/pi-agent-core` + `@earendil-works/pi-ai` (`1.4.0`), `typebox` (`1.3.27`), `quickjs-emscripten`
- **Admin Console UI:** React `19.3.1`, `@astryxdesign/core` (`0.7.17`), Vite `8.3.5` (`vite.console.config.ts`) -> outputs to `src/console/assets/`
- **Tooling & Tests:** `vitest`, `oxlint`, `oxfmt`

## Build, Lint & Test
- Typecheck & build console: `npm run build` (`tsc --noEmit && tsc -p tsconfig.console.json --noEmit && vite build --config vite.console.config.ts`)
- Lint: `npm run lint` (`oxlint`)
- Format: `npm run fmt` (`oxfmt`)
- Unit tests (no DB required): `npx vitest run --exclude '**/*.integration.test.ts'`
- Integration tests (requires `TEST_DATABASE_URL` Postgres): `npm run test:integration`
- Runtime import check: `npm run check:runtime`
- Eval regression gate: `npm run eval:gate`
- Astryx UI check (required after console UI edits): `npx astryx doctor --built src/console/assets`

## Project Structure
- `src/app/` — HTTP server (`index.ts`) and `pg-boss` worker bootstrap (`worker.ts`)
- `src/cli/` — Local review CLI (`review.ts`) and local-git `RepoToolGateway` (`local-scm.ts`)
- `src/config/` — Env config, host secret encryption, webhook URL resolution
- `src/console/` — Admin console API (`server.ts`, `auth.ts`, `connections.ts`, `queries.ts`), React UI (`ui/`), built assets (`assets/`)
- `src/db/` — Postgres pool, SQL migrations runner (`migrations/`), webhook inbox outbox
- `src/execution/` — Admission gating, run orchestrator (`orchestrator.ts`), durable worker & publication intents
- `src/github/` — Webhook signature verification, event parsing, PR read/mutation surfaces, unified comment renderer
- `src/runtime/` — Agentic review loop (`agent-loop.ts`), typed repo tools (`tools/`), context budget (`context-budget.ts`), prompts, diff context, symbol impact, provider catalog, Merge Signal
- `src/work/` — `pg-boss` queue wrapper
- `migrations/` — Sequential SQL schema files (`0001_*.sql` – `0022_*.sql`) under schema `strivon`
- `eval/` — 20-case benchmark, adversarial suite, baseline v2 regression gate
- `site/` — Separate Next.js marketing/docs site (independent `package.json`)

## Code & UI Rules
- **Backend TypeScript:** Keep `verbatimModuleSyntax` and `erasableSyntaxOnly` (no `enum` or parameter properties); always include `.ts` extensions in relative imports.
- **Console UI (`src/console/ui/`):** Follow `AGENTS.md` Astryx rules — no raw `<div>`/`<span>` or hardcoded hex/px; use `@astryxdesign/core` components (`Token`/`StatusToken` for statuses, `Badge` for counts only), and rebuild + run `astryx doctor --built src/console/assets`.
- **Git & Error Handling:** Use `AppError` (`src/errors/app-error.ts`) and structured logging (`src/log/log.ts`, redacted via `src/log/redact.ts`). Follow Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `test(scope): ...`, `docs: ...`).
