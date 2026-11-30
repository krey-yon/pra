# ADR 0001 — evolve the existing codebase through production vertical slices

Date: 2026-11-30. Status: accepted for implementation.

Context: roughly sixty PoC plans and later provider/KPI research sit above a codebase with tested safety/domain helpers, but no persistent webhook execution, migrations or live console. A clean second scaffold would repeat the runtime gap. A premature distributed architecture would add failure modes before core review works.

Decision: retain the existing TypeScript/Node, Pi, PostgreSQL and pg-boss foundation. Establish domain/application ports and explicit adapters; web and workers are role-specific processes from one codebase. Use durable inbox/outbox, fenced run lifecycle and reconcilable publication. Introduce modules as consumers move, not as empty directories. Schema migrations and strict secret-free configuration precede feature wiring.

Alternatives: wholesale rewrite (reject: discards tested helpers and delays end-to-end value); microservices-first (reject: distributed state/operations without measured need); keep ad-hoc global state and patch UI (reject: no restart/concurrency correctness).

Consequences: shared database requires table ownership discipline and intentional transactions; module isolation is enforced in review and later import-boundary checks. Deployment can begin on one VM. Independently scalable queues/processes remain possible. Feature breadth is gated by integration and quality evidence rather than marketing.

Supersession: original PoC cuts on full settings/navigation, teams, indexing, provider breadth and optional observability become phased production requirements where mapped in traceability. Host-level TLS/restart and unimplemented command claims remain excluded. “Everything” means complete tracked coverage, not unsafe activation of every stub.
