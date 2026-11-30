# Strivon readiness — 2026-11-30

The core self-hosted workflow is implemented: install → private setup link → owner account → GitHub → model/key → repositories → dashboard → worker. The admin UI uses the current landing page's owl, Geist/Geist Mono, Vitrum artwork, cream/copper palette and compact controls. Start it with `bash scripts/install.sh`; use `bash scripts/try-strivon.sh` for a local trial.

## Verified implementation

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| One install command and dashboard port | Docker-only host, generated secrets, migrations/readiness, persisted port/bind/proxy preferences | Installer safety/default tests; actual trial image/start/restart |
| First owner account | Private bootstrap claim, singleton owner, hashed password, HTTP-only sessions, CSRF and origin checks | Real PostgreSQL identity/API tests; Chrome signup/login/reload flow |
| GitHub configuration in UI | App verification, installation/repository discovery, PEM encryption, copied webhook URL/secret | Connector contracts and scoped API/browser tests |
| Provider catalog | 17 API-key providers plus Custom; supported exact models with sufficient context | Every native catalog constructs the actual worker runtime; live key test required before save |
| Multiple saved keys/models | Encrypted saved connections, explicit active model, edit/activate/remove | PostgreSQL API tests, legacy connection preservation and Chrome flow |
| Repository selection | Enabled repositories drive worker admission; settings changes load without restart | PostgreSQL worker-runtime tests and browser onboarding |
| Domain management | Primary URL, aliases, DNS comparison, persisted host access, IP/local recovery | Network validation/API/restart/host/TLS-permission regressions |
| HTTPS proxy | Production installer starts Caddy on 80/443; certificate permission checks saved domains | Actual Caddy image validates config; live issuance needs a real domain |
| Admin design | Dashboard, reviews, findings, repository code browser, activity, settings; provider grid and key drawer | Chrome screenshots at 375/768/1440px; no page overflow |
| Operational data | Persisted KPIs, daily volumes, finding severities and current queue; search/repo/status/severity filters | Scoped PostgreSQL aggregates and browser filter checks |

## Verification results

- 542 tests passed across 184 files with PostgreSQL enabled; no skipped suites.
- TypeScript, native Node runtime imports and repository-wide lint pass.
- Chrome account/onboarding/settings/filter flow passes with real PostgreSQL and isolated external-connector fixtures; dashboard/model settings checked at 375, 768 and 1440 pixels.
- Actual Docker trial image, migrations and startup pass; existing secrets are retained. Actual Caddy image validates the bundled configuration.
- Reproduce: `npm run typecheck`, `npm run check:runtime`, `npm run lint`, `TEST_DATABASE_URL=… npm test`, and `TEST_DATABASE_URL=… node scripts/console-browser-smoke.mjs` (Chrome required; optional `CHROME_BIN`).

## Scope of the execution plans

The sixty HTML plans are historical proposals with GO/HOLD/CUT decisions. They are not sixty completed features. The current implementation supersedes the old domain/TLS exclusion and the sample-only dashboard. The latest user request authorized domain management and landing-page continuity. See [traceability](architecture/production/traceability.md) and [implementation status](architecture/production/implementation-status.json).

Remaining production-roadmap work includes configurable durable monetary quotas, Copilot/OAuth and automatic fallback, commit-scoped cross-file indexing, finding lifecycle/incremental reconciliation, independent verification/quality evaluation, team invitations/SSO, CLI/Action/MCP clients, deploy signing and backup/restore/failure drills. These features are not exposed as working controls. Custom private/keyless model endpoints are also not enabled.

## Live acceptance still required

Local verification does not establish public DNS/firewall reachability, ACME certificate issuance, GitHub App authorization for your account, or paid provider access. Browser tests use isolated GitHub/model fixtures; they do not post to GitHub. A controlled live PR review with the owner's actual configuration and a domain/TLS check remain release gates. Estimated model cost is unavailable until pricing coverage is implemented; the dashboard does not invent it.

The project is ready for continued development and local evaluation of the self-hosted flow. `releaseReady` stays false for the full production roadmap. See [installation](install.md) for the actual command and setup requirements.
