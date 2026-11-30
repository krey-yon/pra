# Strivon production architecture

Status: target architecture, adopted for implementation on 2026-11-30. This is an independent design for this repository, not a claim that the target system is shipped. [Delivery status](delivery.md) is the implementation ledger. Application changes must follow these contracts; deviations need a recorded decision.

## Product objective

Build a self-hosted, provider-independent, open-source code reviewer that finds consequential defects with reproducible evidence and keeps operator control over credentials, cost, context and publication. Competing with Greptile is a quality and operational goal; it is not established by a provider count or an unverified benchmark claim.

The original [60-plan hub](../../../output/execution-plans/index.html) is the source backlog, not a six-feature summary. [Full traceability](traceability.md) covers every original item and new requirements. PoC-specific cuts do not permanently constrain the production target. Existing research stays historical evidence; this architecture records the production decisions that supersede it.

## Architecture documents

- [System and code boundaries](system.md): independent modules, ports, deployment and migration strategy.
- [Persistence and execution](data-and-execution.md): ownership, transactions, lifecycle, publication, retries, retention.
- [Security and credentials](security.md): trust boundaries, host secret storage, bootstrap, authentication, sandboxing and recovery.
- [Models and providers](providers.md): registry, connections, discovery, selection, Copilot, fallbacks and usage.
- [Review quality and context](review-quality.md): context indexing, verification, feedback and evaluation gates.
- [Product/API/operations contracts](interfaces-and-operations.md): dashboard, APIs, accessibility, SLOs and deployment.
- [Worker runbook](worker-runbook.md): live adapter configuration, supported commands and recovery limits.
- [Foundation runbook](foundation-runbook.md): current capability, safe local setup and DB test requirements.
- [Delivery plan and status](delivery.md): ordered production increments, dependencies and acceptance evidence.
- [All 60 original plans + extensions](traceability.md), with a machine-readable [source snapshot](roadmap-source.json).
- [Decision record](adrs/0001-modular-monolith.md).

## Non-negotiable invariants

1. A webhook is acknowledged as accepted only after durable application commit. Delivery replay is idempotent; database failure is visible to the sender.
2. All state required after restart lives in PostgreSQL or a durable artifact store, not process Maps/Sets. Caches are replaceable.
3. No secret is hardcoded, emitted in API DTOs, put in a URL, or passed into model context. Host-provided references and encrypted credential records are distinct from public configuration.
4. Repository content, PR prose, CI output, tickets, tool responses and model output are untrusted data. They cannot grant capabilities or modify host security policy.
5. Only the publisher adapter owns SCM write credentials. Generation and retrieval cannot directly comment, merge, execute arbitrary commands or read secrets.
6. Review identity, model attempts, findings, publication and feedback have separate identities. Retries must not inflate review KPIs or create new comments without reconciliation.
7. Every provider/model in the public support matrix has versioned contract evidence. Catalog presence is not verified integration.
8. Every finding cites its commit, file and valid location plus evidence. Unverified hypotheses are not presented as confirmed defects. Coverage gaps are explicit.
9. No claim of review-quality superiority without a reproducible held-out evaluation with documented cost, latency and uncertainty.
10. Delivery phases are complete only when their acceptance gates pass. Documentation, mock UI and pure helpers never count as a working production feature.

## Architecture-first execution

The documentation and full backlog mapping are written before application implementation. Begin with runtime configuration, secrets, schema/migrations and durable ingress. Then connect worker execution, real review, identity, model settings, live dashboard and quality improvements. Do not build a large empty package tree or rewrite tested domain code to mimic a diagram.

Source and research checked 2026-11-30. Detailed external references are in the relevant documents. Existing package license metadata remains ISC; license changes require a deliberate maintainer decision, not an incidental architecture refactor.
