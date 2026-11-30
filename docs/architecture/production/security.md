# Security and credential architecture

## Host configuration and secrets

Public configuration is typed, validated once at startup and safe to serialize only through explicit allowlisted DTOs. Credentials are resolved through a secret-store port. Accept environment variables and mounted secret files, then encrypted host-managed records for settings created in the UI. Secrets have no production default. Missing DB credentials or webhook secret fail the relevant role at startup. Invalid values fail; they do not silently select localhost or a default port/role.

A runtime config file can contain `env:NAME`, `file:/run/secrets/name` or a managed credential record ID, never a pasted secret in committed JSON. Transitional literal model keys require explicit migration guidance; existing parser acceptance must not make them an endorsed production format. File reading is confined to host-configured secret roots, rejects unsafe files/symlinks as appropriate, bounds size and does not expose path/content in errors. The browser cannot choose an arbitrary server filesystem path or environment name.

Managed credentials use authenticated encryption (AES-256-GCM), random nonce, versioned key ID and organization/connection binding as additional authenticated data. The encryption key comes from an external host secret mount or configured KMS, not the database, repository or Docker image. Rotation is versioned and recoverable; losing the key makes stored credentials unavailable. UI-created credentials are write-only, returned only as masked metadata; refresh tokens rotate under an atomic per-connection lock. No auth token enters a job payload or model prompt.

Compose has no fixed database password, auth cookie key, webhook secret or master key. Generate host values at installation in a private 0700 directory, or require externally managed mounted secrets. For local Compose file-backed secrets, the initializer creates read-only 0444 files inside that inaccessible host directory so a nonroot container can read individual mounts; Compose does not remap bind-backed secret uid/gid/mode. Do not copy these files into a shared directory. Production orchestrator secret mounts may enforce their own ownership/mode. `.env.example` contains names and instructions only. Development fixtures use explicit isolated dev configuration and cannot be selected as production defaults. Read-only mounts, non-root process, no host Docker socket, minimized egress and no sensitive environment echo.

## Bootstrap and authentication

First admin registration requires a host-generated one-time bootstrap token; creation and token consumption occur under a database uniqueness/transaction gate. Public first-open must not let the first internet visitor seize the server. Store passwords using a vetted password KDF with explicit parameters; choose the supported dependency before implementing it, never invent password hashing. Provide login rate limiting and generic failure messages.

Use opaque high-entropy server-side sessions stored as hashes, rotated on login/privilege change and invalidated on logout/password reset. Cookies: HttpOnly, SameSite, Secure behind validated HTTPS; explicit trusted-proxy configuration prevents forged forwarding headers. Mutation endpoints require CSRF protection plus origin checks. Webhooks use HMAC verification and do not use session auth. Liveness exposes no dependencies or secrets; readiness exposes only safe health state.

Model org/user/repository permissions from the first schema. Start with owner/admin/member roles; teams and SSO/OIDC follow in the collaboration milestone. API authorization resolves organization/repo scope at every boundary, including search, exports, traces, findings, context and related repositories. Never trust a browser-supplied organization ID without membership checks.

## Untrusted code and capability separation

- Treat PR titles/bodies/comments, code, rule files, tickets, CI logs, provider results and indexed content as data with provenance. Base-commit trusted rule configuration has precedence over head changes; repo rules cannot enable host-only secrets, execution or outbound writes.
- Validate paths, archive entries, symlinks, file sizes, encodings and allowed repository roots. Retrieval does not follow arbitrary URLs or read host files. Pin each read to authorized repo+commit.
- Local/HTTP model endpoints require an administrator-approved origin policy. Cloud endpoints default to HTTPS; explicit local-serving exceptions are allowed only by host policy. Reject credentials in URLs, disable unsafe redirects and bind credentials to the validated origin. Prevent SSRF/DNS rebinding in any UI-supplied connection test; metadata/link-local/loopback access is denied unless explicitly allowed for local serving.
- Generation cannot execute shell or call SCM writes. Verifier execution is optional, isolated, ephemeral and read-only by default. No production credentials or host environment inside untrusted sandboxes; CPU/memory/time/process/network limits and artifact limits are enforced.
- GitHub App read credentials and publication credentials are separated by adapter capability even if sourced from one installation. Resolve least-privilege short-lived installation tokens at the boundary; do not persist them in generic queue payloads.
- MCP extensions are allowlisted, scoped, disabled by default and excluded from the review trusted policy. A third-party MCP tool is not automatically safe because it is installable.

## Auditing, dependencies and disclosure

Structured logs include safe event codes, correlation IDs, actor and resource IDs. Redact at ingestion and serialization, not only final UI. Never log raw request headers, DB URLs, key material, model prompts or arbitrary SDK exceptions. Use an audit stream for configuration, permissions, credential lifecycle and publication actions with no secret values. Record egress destination/provider and retention policy for operator review.

Release gates include lockfile dependency review, static checks, secret scanning, container vulnerability assessment, SBOM and signed/checksummed release provenance where CI supports it. Document private vulnerability reporting and supported versions. Do not claim SOC 2, zero retention agreements, air-gap compatibility or complete tenant isolation until the corresponding evidence exists.

Recovery must cover lost encryption keys, revoked OAuth access, expired GitHub credentials and restore from backup. No fallback silently reuses a different account's credentials. Production auth changes need adversarial tests for bootstrap races, scope isolation, CSRF, session fixation, secret leakage and revocation.
