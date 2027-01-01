# Install Strivon

Run this from a checkout of this repository on a Linux server or a local Docker host:

```sh
bash scripts/install.sh
```

Docker Engine/Desktop and Docker Compose v2.24.4+ are the host dependencies. You do not need Node.js, a model key, a GitHub key, or an edited `.env` to start. The installer builds the application, generates private secrets, runs versioned PostgreSQL migrations, starts the web service and worker, and starts the bundled Caddy proxy. It waits for readiness before printing the private first-account link.

The production dashboard is available on **http://SERVER_IP:7224**. Open the full setup link printed by the installer, including its `#setup=…` fragment. This link authorizes the first owner account; it cannot create another owner after registration. A plain dashboard visit cannot claim an unconfigured installation.

## Complete setup in your browser

1. Create the owner account with an email and a password of at least 12 characters.
2. Optionally expand **Set up a public domain** in the GitHub step. Save `https://reviews.example.com` and your server IP, then point the domain's DNS to the server. You can also do this later in **Settings → Domains**.
3. Create your GitHub App on GitHub. The UI shows the public webhook URL and a generated webhook secret to copy. Grant Contents: read, Pull requests: write, Issues: write, and subscribe to `pull_request` and `issue_comment`. Generate a PEM key and install the App on the repositories you want reviewed.
4. Enter the App ID and private key in Strivon. Verify the installation.
5. Choose a model provider, supply its API key and exact model, and run the connection test. The test makes one small provider request and may incur a charge; it does not send repository source.
6. Select repositories and finish setup. The worker loads the encrypted configuration from PostgreSQL and activates automatically.

GitHub App creation and provider key issuance happen at those services. All configuration of Strivon happens in its own UI. Changing keys, switching the active model, and enabling/disabling repositories do not require editing files or restarting the worker.

## Domains and HTTPS

In **Settings → Domains**, set a primary HTTPS URL and optional additional domains. Up to ten saved hostnames are supported. Domain changes persist across application/container restarts. Removing a domain revokes its dashboard access. The server IP and localhost remain available for recovery. Sign in again when moving to a different hostname: browser sessions are scoped to their host.

At your DNS provider, point the domain's A record to the server's public IPv4 address, and any AAAA record to the correct IPv6 address. **Check DNS** compares the resolved addresses with the server IP you entered. DNS edits still happen at your DNS provider; Strivon does not have your DNS account credentials. A matching DNS check does not prove firewall reachability or certificate issuance.

The bundled Caddy proxy listens on ports **80 and 443**. Allow those ports through the server/network firewall. It requests and renews certificates on the first HTTPS visit to an allowed hostname. Its on-demand certificate permission endpoint accepts only domains saved in Strivon (or the explicit legacy `PUBLIC_BASE_URL`); arbitrary hostnames are denied. Certificate storage persists in dedicated Docker volumes. This uses [Caddy’s on-demand TLS permission mechanism](https://caddyserver.com/docs/automatic-https#on-demand-tls). Local trial installations do not start this proxy.

If another proxy already owns ports 80/443:

```sh
bash scripts/install.sh --no-proxy
```

Configure your existing proxy to forward the public HTTPS hostname to port 7224 and preserve the Host header. Save that hostname in Settings. The Domains screen reports whether managed HTTPS is enabled. The optional legacy `STRIVON_PUBLIC_URL` environment setting remains supported, but UI-managed domains do not need it.

## Available model connections

The UI supports 17 built-in API-key providers (OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, Groq, xAI, Cerebras, Together AI, Fireworks AI, NVIDIA, Hugging Face, Moonshot AI, MiniMax, Z.AI, Baseten, and OpenCode), local presets (**Ollama** and **vLLM** with optional API keys), and custom compatible endpoints.

The installed SDK supplies exact model metadata. Models with an unsupported protocol or insufficient review context are excluded. An actual connection test must succeed before a model becomes active. Several tested connections can be stored encrypted; choose **Use model** to switch. The active connection cannot be removed until another model is selected.

Custom endpoints support OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, and Google Generative AI. Public endpoints require HTTPS and an API key. Loopback and LAN endpoints (such as Ollama or vLLM) are blocked by default for SSRF protection; enable them explicitly by setting `STRIVON_ALLOW_LOCAL_MODELS=true` (allows `localhost`, `127.0.0.1`, `::1`, `host.docker.internal`) or `STRIVON_ALLOW_PRIVATE_MODEL_HOSTS=<host[:port],...>` and restarting. Cloud metadata addresses (`169.254.169.254`, `fe80::`, `metadata.google.internal`) are always rejected. For GitHub Enterprise Server, set `GITHUB_API_URL` (or `STRIVON_GITHUB_API_URL`) to your HTTPS API origin (e.g., `https://ghe.example.com/api/v3`). No provider credentials are returned by settings read APIs.

Base-branch instruction files loaded automatically include `AGENTS.md`, `CLAUDE.md`, `.strivon/rules.md`, `.github/copilot-instructions.md`, `.cursorrules`, `.strivon/rules/*.md`, and `.cursor/rules/*.mdc` alongside `.strivon.yml` (`schema/strivon.schema.json`). See [Security Architecture](security-architecture.md) and [GitHub Action & Local CLI](github-action-and-cli.md).

## Ports, local use, and repeat runs

```sh
bash scripts/install.sh --port 7444
bash scripts/install.sh --bind 127.0.0.1 --no-proxy
bash scripts/install.sh status
bash scripts/install.sh logs
bash scripts/install.sh stop
```

Port/bind/proxy preferences are saved in `.strivon/`. Repeating install retains the database and secrets. `stop` retains data. For local evaluation without public ports or HTTPS, use [the isolated trial](try-strivon.md), which defaults to localhost:7334.

The database and encrypted credentials are durable Docker data. Preserve both the PostgreSQL volume and `.strivon/secrets/`; the encryption key is necessary to recover saved credentials. Deliberate removal of an instance, its certificates and secrets requires `bash scripts/install.sh reset --yes`.

## Verification boundaries

Automated PostgreSQL and browser tests exercise account creation, encryption, settings persistence, repository selection, worker configuration, provider switching, domain access restrictions and responsive layouts. GitHub/model responses in browser tests are isolated fixtures. The real image/installer is smoke-tested locally. The Caddy configuration is validated in the actual Caddy image. Public DNS, ACME issuance and a paid model posting to a real GitHub PR require your domain and credentials; those live gates are not implied by local tests. See [current readiness](readiness.md) for the distinction between the working self-hosted flow and the broader production roadmap.

## Worker health and recovery

After setup, the console checks `GET /api/system/status` every 30 seconds. A ready worker writes a heartbeat every 30 seconds. “Stale” means no worker has checked in for 90 seconds. “Missing” means none has checked in yet. A heartbeat confirms process liveness only. Failed deliveries count outbox rows marked failed. Inspect worker logs with `STRIVON_SECRETS_DIR="$PWD/.strivon/secrets" docker compose -p strivon logs --tail 100 pra-worker`. Owners and admins can save `/api/system/diagnostics` from a signed-in browser to inspect applied migrations, pending deliveries, review totals by state and runtime settings.

For the default Compose installation, install GnuPG on the host and import a trusted backup recipient's public key. Verify its full fingerprint. Store the corresponding private key and a protected copy of `.strivon/secrets/` separately from the dump. The original `encryption_key` is required to decrypt saved credentials. A new key cannot recover them.

Run the following from the project root with Postgres running. Set `BACKUP_FINGERPRINT` to the verified fingerprint. Choose a fresh filename and database name for each drill.

```sh
scripts/backup-db.sh "$BACKUP_FINGERPRINT" strivon.dump.gpg
scripts/restore-db.sh strivon.dump.gpg strivon_drill
STRIVON_SECRETS_DIR="$PWD/.strivon/secrets" docker compose -p strivon exec -T postgres psql -U pra -d strivon_drill -c 'SELECT id FROM strivon.schema_migration ORDER BY id'
```

Restore only trusted backups. The host needs access to the private key and enough private temporary storage for a decrypted dump. Restore creates a separate database and refuses existing targets. It leaves the running instance untouched. Check migrations and review counts before switching services. For disaster recovery, stop web and worker processes, restore matching secrets and point the database URL at the recovered database before restarting. Keep drill workers offline to avoid replaying queued reviews.

## Invite teammates

Owners and admins can open **Activity logs → Invite teammate**. Enter an email address and choose whether to grant admin access. Send the token privately to the recipient. Strivon stores its hash and sends no email. The recipient selects **Use an invitation** on the sign-in page and sets a password. Tokens expire after 24 hours and work once. Creating another token for the same address invalidates the previous one.

Members can read reviews, findings and activity and approve or decline held fork runs. Admins can also change instance settings and issue invitations. Review administrative changes in **Activity logs → Admin audit**. The initial account remains the only owner.
