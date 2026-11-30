# System and code architecture

## Decision: modular monolith with separately scalable processes

Keep TypeScript/Node and the installed Pi integration, PostgreSQL and pg-boss. Run HTTP/API and worker roles as independent processes from the same versioned image. Add indexing workers and publication workers as role-specific pools when measured load requires them. Start with one database; do not add Redis, a graph database, Kafka, a vector service or Kubernetes as mandatory dependencies.

This limits operational failure modes while preserving clear ownership. Domain/application modules depend on contracts, never HTTP, SDK clients, environment variables or concrete SQL pools. Adapters implement those contracts. Composition roots read validated configuration and construct dependencies once. Process-global secrets and hidden singleton connections are prohibited outside composition.

```mermaid
flowchart TD
  GH[GitHub events] --> HTTP[HTTP ingress + signature verification]
  UI[Operator console / CLI / Action / MCP] --> AUTH[Identity + authorization]
  AUTH --> APP[Application use cases]
  HTTP --> INBOX[Durable delivery inbox]
  APP --> DB[(PostgreSQL: module-owned tables)]
  INBOX --> DB
  DB --> DISPATCH[Outbox dispatcher + pg-boss]
  DISPATCH --> WORK[Review orchestrator]
  WORK --> CTX[Commit-scoped retrieval]
  CTX --> IDX[Index + artifact storage]
  WORK --> MODEL[Model gateway / Pi adapters]
  WORK --> VERIFY[Verifier + publication policy]
  VERIFY --> INTENT[Durable publication intent]
  INTENT --> PUB[Restricted SCM publisher]
  PUB --> GHAPI[GitHub API]
  DB --> KPI[Authorized read models / KPI API]
  KPI --> UI
```

## Module contracts and ownership

| Module | Owns | Inbound use cases / ports | May depend on |
|---|---|---|---|
| identity | users, org membership, sessions, bootstrap state, audit actors | BootstrapAdmin, Login, Logout, Authorize | security ports, own repository |
| integrations/scm | installations, delivery inbox, repository permissions, host identity | ReceiveWebhook, FetchPR, ResolveInstallation | signature verification, SCM HTTP adapter, own repository |
| repositories | repository settings, policy versions, pause state, index scheduling | ConfigureRepo, PauseRepo, ResolvePolicy | identity authorization, SCM read port |
| execution | logical runs, attempts, leases, cancellation, budget reservations | EnqueueRun, ClaimRun, CancelRun, ReconcileRun | queue/clock/transaction ports |
| context | immutable snapshots, symbols/edges, rules, provenance, retrieval | IndexCommit, RetrieveContext, ExplainCoverage | SCM read port, artifact/parser/search ports |
| models | provider definitions, connections, model metadata, credential status, usage | ListAvailableModels, TestConnection, InvokeModel | secret store, provider/Pi adapter, clock |
| review | findings, hypotheses, verification, severity, review/describe/ask results | ReviewPR, DescribePR, AnswerQuestion | context/model ports and budget; no SCM writes |
| publication | write intent, external IDs, head fences, reconciliation | PublishReview, ReconcilePublication | SCM write port, execution fence, own repository |
| feedback | reactions, dispositions, proposed rules, approved memories | RecordFeedback, ProposeRule, ApproveRule | SCM read port, review IDs, policy repository |
| analytics | projections, usage/cost aggregates, coverage/freshness | GetKPIs, ListRuns, ListFindings | read-only views/events, authorization |
| platform | database, migrations, queue, config, crypto, telemetry adapters | lifecycle and technical ports | external libraries; no product decisions |

Expose module public APIs; another module must not reach into private repositories or write its tables. One physical transaction may coordinate modules through an application unit of work. Use foreign keys and indexed organization/repository scope in all durable entities. Even a single-operator install receives an organization identity to avoid unsafe later retrofits.

## Target code layout; migrate by vertical slice

```text
src/
  app/                   # composition roots: web, worker, CLI; lifecycle only
  modules/
    identity/{domain,application,ports,adapters}/
    integrations/scm/{domain,application,ports,adapters}/
    repositories/{domain,application,ports,adapters}/
    execution/{domain,application,ports,adapters}/
    context/{domain,application,ports,adapters}/
    models/{domain,application,ports,adapters}/
    review/{domain,application,ports,adapters}/
    publication/{domain,application,ports,adapters}/
    feedback/{domain,application,ports,adapters}/
    analytics/{application,ports,adapters}/
  platform/{config,secrets,database,queue,telemetry,http}/
  contracts/             # stable DTOs/event envelopes; never domain implementation
console/                 # operator app; UI has no database or secret access
migrations/              # forward-only reviewed schema evolution
scripts/                 # migration/install/backup/evaluation commands
 evals/                  # fixtures, runners, rubrics; no customer code by default
```

This is a destination map, not permission to create dozens of empty directories. Current `src/agent`, `src/review`, `src/work`, `src/github`, `src/state` and other tested helpers remain in place until a vertical slice replaces a concrete caller. Compatibility exports can bridge migrations; remove old implementations only after consumers and tests move. Distinguish interface DTOs from persisted records; use runtime validation at trust boundaries.

Use explicit result/outcome types for business states; typed exceptions for technical failures. Attach stable safe error codes to HTTP/problem responses, not raw SDK/SQL messages. Inject clocks/IDs where deterministic tests require them. Share small technical utilities; do not build a universal repository or generic workflow framework.

## Process and dependency rules

- Web: limits bodies, verifies signatures, authorizes APIs, commits durable commands, reads projections. It never runs long model inference inside a webhook request.
- Dispatcher: leases outbox entries and sends small ID-based pg-boss jobs; duplicate dispatch is expected and harmless.
- Worker: loads command by ID, checks current policy/head/cancellation/budget, resolves scoped context and model, writes events and intents.
- Publisher: performs fenced writes using narrowly scoped installation credentials. A network timeout after a write creates an uncertain state requiring reconciliation.
- Indexer: indexes permitted immutable commits using read-only credentials and resource limits. It is never a prerequisite for accepting webhook delivery.
- Database: bounded pools per process, least-privileged runtime role, separate migration role, schema version checks and explicit shutdown.
- Frontend: depends only on versioned authorized APIs; fixtures must carry Sample mode and cannot share production aggregation paths.

## Extraction criteria

Extract a module into a service only after measured independent scaling, isolation or ownership needs justify a network boundary. Keep versioned ports/events stable first. Do not trade local transactions for distributed protocols before there is a demonstrated requirement.
