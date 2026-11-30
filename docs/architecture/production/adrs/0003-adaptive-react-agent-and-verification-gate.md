# ADR 0003 — Adaptive ReAct agent, proactive symbol impact, and evidence-gated reflection

Date: 2026-12-01. Status: accepted.

Context: Multi-agent architectures run multiple independent LLM passes per PR regardless of change size, multiplying cost and latency while still missing cross-file caller context unless agents share graph state. Conversely, a naive single-pass prompt struggles when diff hunks omit surrounding callers or misread defensive guards.

Decision: Retain one bounded ReAct agent (`runBoundedAgentLoop`) backed by read-only GitHub API tools (`read_file`, `search_code`, `list_directory`) and deterministic message compaction, augmented before Turn 1 by:
1. `buildRiskProfile` — activates specialized `security_auth`, `concurrency_state`, `api_contract`, and `test_gaps` instructions only when diff paths/APIs match those risk domains.
2. `buildSymbolImpactSummary` — extracts changed symbols and fetches cross-file callers + sibling test files into `<change_impact_summary>`.
3. `reflectOnFindings` — evaluates candidate findings with structured `evidence_status` (`confirmed|refuted|unverified`) and `trigger_condition`, dropping refuted or unsupported claims before posting.

Alternatives: Always-on 3+ specialist agents per PR (rejected: redundant token burn on trivial PRs); Neo4j or external code-graph indexing daemon (rejected: heavy operational dependency; PostgreSQL + incremental GitHub API search/tree inspection covers cross-file context cleanly).

Consequences: Complex multi-file PRs receive focused domain scrutiny and caller awareness in Turn 1 without spinning up external indexers. Tradeoff: cross-repository monorepo symbol resolution remains bounded to GitHub code search and snapshot diffs rather than whole-repo static compilation.
