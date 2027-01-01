# Strivon Security Architecture

This document summarizes the verified security boundaries and controls implemented in `krey-yon/pra`.

## 1. Secrets & Data at Rest

- **Encryption at rest:** GitHub App private keys and AI provider credentials stored through the Admin Console are encrypted with AES-256-GCM (`src/console/crypto.ts`).
- **Host secret files:** Production Compose mounts secrets from `/run/secrets/*` via `*_FILE` environment variables (`src/config/host-secret.ts`).
- **Secret redaction:** `redactSecrets` (`src/log/redact.ts`) redacts PostgreSQL URL passwords, PEM blocks, GitHub tokens (`github_pat_`, `gh[pousr]_`), AWS access keys (`AKIA`/`ASIA`), OpenAI/Anthropic keys (`sk-`), Slack tokens (`xox[baprs]-`), Stripe live keys (`sk_live_`/`rk_live_`), and Google API keys (`AIza...`). It runs in logging paths and in `formatContextPrompt` (`src/runtime/prompts.ts`) by default (opt out per repo via `redact_secrets: false` in `.strivon.yml`).

## 2. Webhook Intake & Execution Trust Boundaries

- **Signed webhooks:** Incoming GitHub webhooks are HMAC-verified before durable persistence (`src/github/webhook/`, `src/db/webhook-inbox.ts`).
- **Durable fenced execution:** Runs execute under monotonic fencing tokens and TTL leases (`src/execution/store.ts`), preventing stale workers from publishing superseded results.
- **Admission controls:** Draft PRs and bot authors are skipped before LLM execution (`src/execution/admission.ts`), and `FEATURE_REVIEW=approval` requires explicit maintainer approval before running untrusted PRs.
- **Trusted policy loading:** `.strivon.yml`, `AGENTS.md`, `CLAUDE.md`, `.strivon/rules.md`, `.github/copilot-instructions.md`, `.cursorrules`, `.strivon/rules/*.md`, and `.cursor/rules/*.mdc` are always loaded from the base branch (`baseSha`), never from the PR head branch (`src/runtime/github.ts`, `src/cli/local-scm.ts`). Tool allowlists (`tools:` in `.strivon.yml`) can only narrow the read-only tool set.

## 3. Prompt-Injection Defense

- **Explicit untrusted envelopes:** PR titles, descriptions, commits, diffs, linked issues, prior comments, CI failures, and tool results are framed inside explicit untrusted delimiters with `UNTRUSTED_DATA_BOUNDARY` rules (`src/runtime/prompts.ts`).
- **Tag-opener neutralization:** `neutralizeTagOpeners` (`src/runtime/tools/render.ts`) escapes XML-like tags in untrusted data, and `encodeEnvelopeJson` unicode-escapes `<`, `>`, `&`, `U+2028`, and `U+2029` inside `<tool_output trust="untrusted">` envelopes.
- **Invisible Unicode stripping:** `stripInvisibleUnicode` (`src/runtime/tools/render.ts`) removes zero-width characters (`U+200B–U+200F`), bidi controls/isolates (`U+202A–U+202E`, `U+2066–U+2069`), BOM (`U+FEFF`), and Unicode tag characters (`U+E0000–U+E007F`) before prompt assembly.
- **Adversarial eval corpus:** `eval/adversarial.ts` tracks canary-scored prompt-injection cases covering PR metadata, code comments, poisoned repo files, memory rules, linked issues, invisible Unicode, bidi overrides, forged closing tags, base64 directives, and secret-exfiltration requests.

## 4. Network & SSRF Protections

- **Pinned DNS validation:** `publicModelEndpoint` (`src/console/connections.ts`) rejects embedded URL credentials, query strings, fragments, non-HTTPS public endpoints, and cloud metadata addresses (`169.254.169.254`, `fe80::`, `metadata.google.internal`) even when private hosts are allowlisted.
- **Local/private model opt-in:** Loopback/LAN model endpoints require explicit operator configuration via `STRIVON_ALLOW_LOCAL_MODELS=true` (`localhost`, `127.0.0.1`, `::1`, `host.docker.internal`) or `STRIVON_ALLOW_PRIVATE_MODEL_HOSTS`.
- **GitHub Enterprise Server origin checks:** `resolveGithubApiOrigin` (`src/github/api-origin.ts`) enforces HTTPS without embedded credentials, query strings, or fragments and rejects cloud metadata hosts.
- **No redirects on authenticated calls:** GitHub API requests use `redirect: "error"` so bearer tokens are never forwarded across unexpected redirects.

## 5. Container Hardening

- The container image (`Dockerfile`) runs as the unprivileged system user `pra` rather than `root`.
- `docker-compose.yml` and `docker-compose.paas.yml` apply `no-new-privileges:true` to exposed services.

## 6. Known Gaps (Tracked)

- Pre-LLM redaction uses deterministic high-confidence regex patterns rather than entropy or full secret-scanner engines (e.g., Gitleaks/Semgrep sidecars).
- Console authentication currently uses local accounts and invites rather than OIDC/SAML SSO.
- Full air-gapped egress enforcement and automated retention sweeping are tracked in [`docs/roadmap-status.md`](roadmap-status.md).
