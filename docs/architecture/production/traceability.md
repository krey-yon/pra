# Full roadmap traceability

Current delivery: [self-hosted readiness](../../readiness.md). The latest user requirement supersedes the original domain/TLS exclusion: persistent domain settings and bundled Caddy are now implemented; live ACME issuance remains unverified.

Every original plan is preserved below. Original GO/HOLD/CUT labels describe the PoC; production disposition is explicit. Status at architecture adoption: planned unless noted in the delivery ledger. No original item is treated as implemented merely because a helper or static page exists.

| ID | Original plan / verdict | Production module | Phase | Production decision | Historical PoC acceptance (not production gate) |
|---|---|---|---|---|---|
| 01 | Install prints your URL · GO | operations | P7 | Retain original requirement | You run install and the terminal shows a URL you can open. No scavenger hunt. |
| 02 | Create admin on first open · GO | identity | P3 | Harden first-admin with host bootstrap token and race protection | First browser open asks you to create admin. Health and webhooks still answer without login. |
| 03 | Wizard: Admin → GitHub → Keys · GO | identity/settings | P3 | Managed secret store replaces arbitrary .env rewriting | You finish Admin → GitHub → Keys without a domain/TLS step and secrets stick on the VM. |
| 04 | HTTPS stays with your proxy · CUT | operations | Host | Keep host-managed; no in-app TLS/restart capability | Operators know HTTPS is their proxy's job, and Strivon never pretends otherwise. |
| 05 | Copy-ready webhook URL · GO | settings/scm | P3 | Retain original requirement | You never guess the hostname — the URL is on screen and copyable. |
| 06 | Paste your GitHub App · GO | scm/security | P3 | Settings credential lifecycle replaces wizard-only restriction | You paste your App once in the wizard and move on. No scavenger hunt in Settings. |
| 07 | Your keys. Test once. · GO | models | P4 | Provider registry replaces four-provider-only ceiling | You pick a provider, paste a key, test once, and the secret never leaves your box. |
| 08 | Pick your primary model · GO | models | P4 | Explicit connection/model + advanced fallback policy | One clear primary is selected and reviews run against it — no second picker. |
| 09 | Health stays in the terminal · CUT | operations/analytics | P7 | Safe dependency status in operator Activity; host control stays external | You check health from the terminal, not a fake dashboard Strivon never owned. |
| 10 | Restart from compose · CUT | operations | Host | Keep host-managed; no in-app TLS/restart capability | Operators restart from the host. The panel never pretends to be Coolify. |
| 11 | Backup on your host · GO | operations/security | P7 | Retain original requirement | You can rebuild a VM from the tar + docs. The panel never pretends to be Coolify backups. |
| 12 | Proxy tips, not ACME · GO | operations | P7 | Retain original requirement | Operators know which proxy to put in front and what to set — without a fake domain panel. |
| 13 | Invite — not yet · HOLD | identity | P8 | Production identity/roles now; invitations in P8 | Roadmap and docs say not yet — and no fake invite screen exists to confuse the PoC. |
| 14 | Ship .env.example · GO | platform/config | P1 | Retain original requirement | You copy the example and fill your secrets. Marketing no longer points at a missing file. |
| 15 | Install like Coolify energy · GO | docs | P7 | Retain original requirement | An operator can follow install docs and feel Coolify energy without being lied to about screens that do not exist yet. |
| 16 | Webhook becomes work · GO | scm/execution | P1/P2 | Retain original requirement | A real GitHub ping leaves a durable delivery and a queue job on your box. Accept no longer means drop. |
| 17 | Worker claims the job · GO | execution | P2 | Retain original requirement | Jobs leave the queue as finished work — not forever-waiting theater. triage/verify stay silent and off the homepage. |
| 18 | Review posts findings · GO | review/publication | P2 | Retain original requirement | You open a PR and see real findings from your box. Comment first. Check optional. |
| 19 | /describe uses the model · GO | review/publication | P2 | Retain original requirement | /describe posts a real model summary into the managed block. Echo is gone. Your notes outside the block stay. |
| 20 | /ask answers for real · GO | review/context | P2 | Retain original requirement | /ask returns a model answer from the PR checkout. Fence holds. Quota still refuses. Echo is dead. |
| 21 | Drop the /cancel lie · GO | execution | P2/P5 | Keep absent until durable cancellation is verified | You cannot find /cancel on the site or in /help. Marketing matches what parse can resolve. |
| 22 | Leases and quota on Postgres · GO | execution | P2 | Retain original requirement | You restart the box and ask remaining is still correct. Two workers do not both hold the same PR. |
| 23 | Hide triage and verify · GO | review/product | P2 | Hide public commands until genuine implementation; internal verification is allowed | You cannot find triage or verify on the homepage, examples, or /help. Stub breadth is gone. |
| 24 | Site matches the PoC · GO | docs/product | P7 | Retain original requirement | A stranger reads the homepage and can only expect what 16–20 actually do. Copy and /help agree. |
| 25 | Action — not yet · HOLD | clients | P8 | Shared-engine Action after core release | Roadmap and docs say not yet — and no Action screenshot or install path confuses the PoC. |
| 26 | Thin CLI, same brain · GO | clients | P8 | Retain original requirement | You run one PR from your shell and get the same review brain as the webhook path. No auth fork. No Action cosplay. |
| 27 | Review when you open · GO | execution/repositories | P2 | Retain original requirement | You open a PR and a review job appears. Push does nothing until you flip cadence. Closed stays quiet. |
| 28 | Last head in Postgres · GO | context/review | P5 | True incremental context and finding reconciliation beyond last-head dedupe | You restart the box and cadence once still knows that head. Docs never claim incremental review. |
| 29 | Huge PRs stay honest · GO | context | P2/P5 | Budgeted context and explicit coverage beyond maxPaths | A huge PR still posts findings and names what it skipped. Nothing drops quiet. |
| 30 | AGENTS.md from base · GO | context/security | P2/P5 | Retain original requirement | You put AGENTS.md on the default branch and the review prompt sees it. Head-only plants do not. |
| 31 | Ticket from Fixes #N · GO | context | P5 | Retain original requirement | You write Fixes #N and the review prompt sees that issue. No keyword or bad link? Review still posts. Site never claims Jira. |
| 32 | CI logs — not yet · HOLD | context/security | P6 | Bounded/redacted CI context after security controls | Roadmap says not yet — and no CI-log screenshot or prompt section pretends you already ship it. |
| 33 | No labels zoo · CUT | product | Excluded | Exclude labels/changelog/docs mutation suite from core; no stub commands | You cannot find labels, changelog, or add-docs on the site or in /help. The cut stays cut — not a tease. |
| 34 | Suggestions — after trust · HOLD | publication/review | P6 | Verified hunk suggestions; no unreviewed auto-commit | Docs say after trust — and no one-click suggestion screenshot pretends you ship apply before quality. |
| 35 | GitHub only · CUT | scm | P8 | Narrow SCM port now, additional hosts after GitHub stability | A stranger sees one forge: GitHub. FAQ and marketing never pretend otherwise. |
| 36 | Repo auto — file, not panels · GO | repositories/security | P2/P5 | Retain original requirement | You flip auto in .strivon.toml on the base SHA and the queue obeys. Site never sells a Repo Auto settings panel. |
| 37 | Chat sinks — cut · CUT | integrations | P8 | Optional scoped notifications later, no general chat agent | A stranger sees one publish surface: GitHub. No chat sink screenshot pretends otherwise. |
| 38 | Dashboard — Sample KPIs · GO | analytics/console | P3/P4 | Live persisted data is production default; samples remain previews | You open admin and see Sample KPIs you own — never mistakable for live ops, never a 404. |
| 39 | PR list — GitHub is viewer · GO | analytics/console | P4 | Full PR/finding detail after persistence, not GitHub-only viewer | You finish a review and see that PR in admin with a working GitHub link. Findings page does not pretend to exist. |
| 40 | Pause — not yet · HOLD | repositories | P4 | Durable authorized repo settings and pause checks | Docs say not yet — and no Pause screenshot pretends you mute repos before Repos exists. |
| 41 | Fork hold — live path · GO | scm/security | P2 | Retain original requirement | You open a fork with auto on and nothing burns. Same-repo still auto-reviews. Site never sells a Fork allowlist panel. |
| 42 | Fence PR prose · GO | review/security | P2 | Retain original requirement | A hostile PR body cannot leave the fence in live review/describe. You never brand a trust dashboard for this. |
| 43 | Lease — ship 22 · GO | execution/publication | P2 | Retain original requirement | You run two workers on one PR and only one holds the write. Site never sells a Lease panel or Redis. |
| 44 | Redact on errors · GO | platform/security | P1 | Retain original requirement | You fail a boot with a real key in the message and the log shows redacted. Docs do not claim CI prompt coverage. |
| 45 | Keys on your VM · GO | security/settings | P1/P4 | Retain original requirement | A stranger reads the site and knows keys never leave their VM. 07 inherits the exact Connected sentence — no softer rewrite. |
| 46 | Host-only denylist · GO | security/repositories | P1/P5 | Retain original requirement | A fork parks a secret next to auto.ask and the host still owns it. Site never sells a Host-only settings panel. |
| 47 | Durable KPIs · GO | analytics | P4 | Retain original requirement | You restart and yesterday's reviews still count. Dashboard never pretends Sample is live or sells Grafana. |
| 48 | OTel / Grafana — not yet · CUT | telemetry | P7 | Optional exporter becomes production extension | Roadmap says not yet — and no Grafana screenshot or OTel install path confuses the PoC. |
| 49 | Install + cheat sheet truth · GO | docs | P7 | Retain original requirement | A stranger follows install.md to /help without a docs portal. Cheat sheet never lists triage or verify. |
| 50 | Curated models example · GO | models | P4 | Registry support matrix, Copilot, capability/discovery modes | Example and FAQ name the same four. A stranger never thinks Strivon ships a sixth brand yet. |
| 51 | Language — English only · CUT | review/settings | P8 | Scoped response language later; does not alter security policy | Roadmap says English only — and no Language Settings screenshot or locale picker confuses the PoC. |
| 52 | Ignore rules — not yet · HOLD | context/repositories | P5 | Budgeted include/exclude/generated-file policy | Operators hear path budget + Partial — never an Ignore rules panel or glob Settings tease. |
| 53 | Thin admin shell · GO | identity/console | P3/P4 | Full operator console supersedes three-navigation PoC ceiling | You land on /admin and it feels like your console — three nav items, cream/copper/owl, no second Coolify health theater. |
| 54 | Stub smoke webhook→comment · GO | integration tests | P2 | Retain original requirement | CI fails when publish never runs. A Coolify demo is not the only proof that webhook→comment works. |
| 55 | Purity — your App, your keys, your VM · GO | architecture | All | Retain original requirement | A stranger reads the site and knows there is no Strivon cloud holding their keys or steering their box. Later PRs that smell like SaaS get a hard NO. |
| 56 | Brand continuity into admin · GO | console/design | P3/P4 | Retain original requirement | You open /admin and it feels like the same Strivon paper as the homepage — same copper, same owl, no second console skin. |
| 57 | Multi-specialist → judge — not yet · HOLD | review/evals | P6 | Promote specialists/judge only after evaluation improvement | Operators hear one specialist reviews — never a four-pass grid or judge theater before 18 is trusted. |
| 58 | Coolify + Hermes wedge · GO | settings/operations | P3/P4 | Host ownership + tested provider UX, no cloned Hermes runtime | A stranger installs, opens /admin, and feels Coolify ownership — without ever seeing a second Coolify health cockpit or Hermes zoo. |
| 59 | Test discipline — glue first · GO | quality gates | All | Retain original requirement | Reviewers fail PRs that grow unit zoo while 54 is red — and CI already proves the comment lands without live GitHub. |
| 60 | Triage and verify — cut marketed · CUT | review/product | P2/P6 | No marketed stub commands; real verifier can be an internal stage | You cannot find triage, verify, or Coming soon for them on the site or in /help — and no stub screenshot pretends they shipped. |

## Production extensions absent from the original sixty

| ID | Requirement | Phase | Acceptance gate |
|---|---|---|---|
| N01 | Typed host config and secret references; migrations | P1 | Invalid config fails safely; transactional checksummed migration and schema readiness |
| N02 | Durable inbox/outbox and replay conflict detection | P1/P2 | Replay/concurrency/crash tests with real PostgreSQL; no accepted loss |
| N03 | Publication reconciliation and monotonic fencing | P2 | Timeout-after-write and expired owner cannot duplicate publication |
| N04 | Organization/repository authorization and hardened bootstrap | P3 | Bootstrap races, session/CSRF and cross-repository isolation tests |
| N05 | 55-entry provider candidate catalog incl. Copilot | P4 | Maintained SDK adapter + auth + capability/model tests before supported label |
| N06 | Discoverable/manual/deployment/fixed model selection + fallback | P4 | Exact request target, credential origin isolation and bounded route budgets |
| N07 | Context snapshots, symbol graph and incremental retrieval | P5 | Commit-correct provenance and retrieval ablation corpus |
| N08 | Structured evidence, verified findings, feedback lifecycle | P5/P6 | Held-out precision/noise baseline; authorized feedback with provenance |
| N09 | Safe optional sandbox/static/security verification | P6 | Resource/egress/secret containment and demonstrated quality benefit |
| N10 | Reproducible competitive evaluation and cost/latency reporting | P6 | Published dataset/config/splits/results and uncertainty; no invented superiority |
| N11 | Retention/deletion, artifact quotas, backup/restore | P7 | Restore drill and scoped deletion tests |
| N12 | Release provenance, dependency/secret scanning, support matrix | P7 | Repeatable release checks, non-root deploy smoke and documented limits |

## Research references

Provider/KPI research: `output/execution-plans/research-hermes-providers.md`, `research-implementation-kpis-providers.md`, `strivon-provider-candidates.json`. Original teardown: `output/strivon-vs-pr-agent.html`. UI tokens and frames: `docs/design/README.md`. The architecture deliberately separates source facts from proposed product scope.

## Authoritative production acceptance for superseded scope

The final column above preserves historical source text. Where it conflicts, the production decisions and gates below are authoritative.

| Plans | Production acceptance |
|---|---|
| 02/03/06 | Bootstrap requires one-time host token; atomic admin/session creation; authorized credential lifecycle and setup persistence pass security tests |
| 07/08/50/58 | Shared registry supports independently tested connections, selection modes and explicit fallback; catalog breadth remains candidate-only until adapter evidence exists |
| 09/13 | Safe dependency health and scoped roles/memberships; no Docker control or cross-repository data access |
| 21/23/60 | Public commands exist only after real end-to-end workflow tests; durable cancellation and internal verification have distinct contracts |
| 25/26/35/37/51 | Shared engine and scoped adapters/clients; each distributed feature has protocol/auth/support evidence before exposure |
| 28/29/30/31/32/36/52 | Incremental commit-correct retrieval and coverage; trusted rules; bounded/redacted ticket/CI data; head changes cannot corrupt finding lifecycle |
| 34/57 | Verified line/hunk suggestions and evaluator-backed multi-pass quality gains within budget; no implicit code commits |
| 38/39/40/47/53 | Authenticated live Dashboard/PR/Findings/Repos/Activity/Settings; durable scoped data, consistent drill-down filters and real pause admission |
| 48 | Optional exporter failure does not affect durable KPIs or core operation |
| 45/55 | Host-controlled credential storage; origin-bound transmission to authorized providers only; no Strivon-hosted credential custody. Credentials necessarily reach configured remote authentication endpoints |


## Plan 19 production safety refinement

The implemented `/describe` generates a proposed description as an App-authored issue comment with reviewed commit and marker. It never automatically replaces the PR body: a latest-read/managed-block/PATCH sequence can overwrite a racing human edit, and the current adapter has no supported body compare-and-swap. A safe explicit apply workflow remains future work. Historical managed-body acceptance above is superseded by preservation of human edits.
