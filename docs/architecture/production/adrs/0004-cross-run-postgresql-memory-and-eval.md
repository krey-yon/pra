# ADR 0004 — Scoped PostgreSQL memory, trust boundaries, and benchmark evaluation

Date: 2026-12-01. Status: accepted.

Context: Stateless reviewers repeat dismissed findings across commits and force teams to re-explain codebase conventions. Prompt changes without objective precision/recall metrics risk introducing noisy regressions.

Decision: Persist per-PR finding states (`open`, `resolved`, `dismissed`) and repository conventions/suppressions (`convention`, `suppression`) in PostgreSQL (`migrations/0005_agent_memory.sql`) managed via `/remember`, `/forget`, and review-thread dismissals. Isolate untrusted PR diffs/comments from trusted conventions fetched strictly from `baseSha` (`AGENTS.md`, `CLAUDE.md`, `.strivon/rules.md`, `.strivon.yml`). Measure review quality continuously via `eval/` fixtures covering security/concurrency/resource bugs alongside clean false-positive traps (`npm run eval`).

Alternatives: Unscoped global vector embeddings over raw PR comments (rejected: prompt-injection surface and hard-to-debug retrieval); manual subjective spot-checks on prompts (rejected: cannot catch precision/recall regressions across releases).

Consequences: Memory stays inspectable and deletable per repository (`Migrations 0005`), and prompt/verifier refactors can be scored reproducibly offline (`vitest run eval/scorer.test.ts`, `npm run eval`) or live against real providers.
