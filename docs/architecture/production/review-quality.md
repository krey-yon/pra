# Review quality, context and measured competition

## Competitive baseline, not a parity claim

Greptile publicly describes repository graph context, parallel review, feedback learning, configurable rules, inline findings/fixes, CLI and self-hosting. Those claims establish product areas to evaluate, not independently verified effectiveness or implementation details. [Greptile overview](https://www.greptile.com/docs/introduction), [context documentation](https://www.greptile.com/docs/how-greptile-works/graph-based-codebase-context), [agent description](https://www.greptile.com/agent).

Strivon's proposed differentiation is transparent evidence, reproducible evaluations, host ownership, provider independence and an understandable operational footprint. No provider catalog or dashboard establishes finding quality. Avoid adopting a vendor's marketed safety score as a merge guarantee.

## Review pipeline contract

1. Admission: authorized installation/repository, explicit trigger and fork policy, trusted configuration, immutable base/head and budget.
2. Prepare: bounded checkout/artifact fetch, diff/hunks, file categorization, language/framework hints, large-PR coverage plan.
3. Retrieve: changed symbols, callers/callees/imports, neighboring tests, trusted rules, related authorized repositories and bounded ticket/CI context. Every excerpt cites source, commit, scope and trust level.
4. Generate: one evaluator-backed reviewer first, returning schema-validated defect hypotheses. Each records causal mechanism, affected scenario, location, evidence and suggested remediation.
5. Verify: independently challenge hypotheses against actual context; validate changed-line anchoring, severity and evidence. Use deterministic rules/static analyzers where applicable. Optional isolated tests require an explicit sandbox policy.
6. Filter: discard unsupported/duplicate/non-actionable comments; honor approved repo rules. A clean review means no verified findings under stated coverage, not proof of correctness.
7. Publish: only validated evidence through fenced intents, with partial/uncertain coverage visible.
8. Learn: authorized reactions/dispositions form auditable feedback; proposed suppressions/rules require approval and retain provenance. A malicious commenter cannot poison global memory.

`/describe` edits a managed block while preserving user prose; `/ask` uses bounded read/search tools and cannot mutate code or policy. Implement cancellation as durable state with cooperative abort and a pre-publication fence before advertising it. Triage and verify are internal stages until genuine end-user workflows pass acceptance gates. No command list composed of stubs.

## Repository intelligence

Index by repository, commit, parser/schema version and content digest. Start with lexical search and imports/symbols for supported languages; add semantic/vector retrieval only when ablation tests show better defect detection within budget. Store symbol/reference relationships in PostgreSQL initially; pgvector is optional behind a retrieval port, not a baseline install requirement. An incomplete language parser reports partial coverage.

Index default-branch/base snapshots incrementally; head changes form an overlay. Never mix stale index excerpts with a current commit without explicit provenance. Force-push/rebase invalidates head mappings, not the base content-addressed cache. Workspaces are isolated and cleaned under quotas. No arbitrary postinstall/build hooks execute while indexing.

Context packing reserves system/schema/output tokens first, prioritizes changed symbols and causal paths, deduplicates excerpts and records omitted content. Related-repo context is opt-in and permission checked for both requesting and source repositories. Ticket and CI sources are bounded, redacted and treated as untrusted. Index unavailability falls back to bounded exact reads with an explicit coverage warning.

## Findings and feedback

Keep current `low | medium | high` severity stable until a versioned schema migration justifies another taxonomy. Severity is impact-based; confidence is evidence strength; neither alone is a merge score. Each finding contains a rule/category, causal scenario, file/side/range anchored to SHA, evidence excerpts or references, fingerprint, verifier outcome, proposed fix and publication identifiers.

Fingerprint uses repository + semantic location/category/causal identity, not raw wording or head SHA alone. Reconcile incrementally: open, resolved, dismissed, superseded, uncertain. Do not mark resolved solely because a comment disappeared or code shifted lines. Attribute feedback separately from objective labels; addressed code and a thumbs-up are useful signals, not proof of true positives. Retain disputed labels and adjudication history.

## Evaluation gates

Create a license-reviewed corpus of historical bug-introducing and fixing PR pairs plus clean changes. Split by repository/time to prevent leakage. Include multi-file, security, permissions, data integrity, concurrency, migrations, config, tests and large-PR cases. Retain anonymization/license/provenance metadata. Customer code is excluded unless explicitly authorized.

Measure precision, recall on known labelled defects, false positives per PR, duplicate rate, valid line anchoring, actionable evidence, cost/PR, p50/p95 latency, coverage and failure rate. Human adjudication includes disagreement and uncertainty. Repeat a pinned model/prompt/adapter/config suite; save requested/resolved model and any provider-side drift. Ground truth is incomplete: report that recall is measured against labelled defects, not all possible bugs.

Release gates: no safety/security regression, no duplicate publications in replay tests, valid evidence/anchors, and no material precision/noise regression versus the current accepted baseline on the held-out set. Set numerical quality thresholds after a baseline dataset exists; do not fabricate a 95% target from nothing. Product SLO targets can be provisional, evaluation results cannot. A specialist/judge policy is promoted only after controlled comparisons beat the one-reviewer baseline within the agreed latency/cost budget.

Compare against Greptile or other tools only on legally usable data, equivalent configuration/context/time windows and disclosed model versions; use authorized accounts and report uncertainty. CI never spends against external competitor accounts without an explicit evaluation run. [Greptile publishes CLI evaluation guidance](https://www.greptile.com/docs/code-review/evaluate-with-cli); that is a reference for comparable workflows, not evidence of Strivon performance.
