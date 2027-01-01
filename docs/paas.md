# Deploy on Coolify, PaaS, or Shared Servers

Strivon supports two deployment models:

1. **Dedicated VM (`bash scripts/install.sh`)** — Installs Postgres, file-mounted secrets, separate web/worker containers, and a bundled Caddy HTTPS proxy on ports `80`/`443`.
2. **Coolify / PaaS / Shared Proxy (`docker-compose.paas.yml`)** — Runs without bundled Caddy or host port bindings, reads configuration from standard environment variables, optionally runs migrations on boot (`AUTO_MIGRATE=true`), and can combine web + worker into one container (`ROLE=all`).

---

## Coolify (Docker Compose)

1. Create a **New Resource -> Public/Private Repository -> Docker Compose** pointing to `krey-yon/pra` (or your fork) and set **Docker Compose Location** to `docker-compose.paas.yml`.
2. In **Domains** for the `strivon` service, assign your HTTPS domain (for example `https://strivon.example.com`) targeting port `7224`. Coolify automatically sets `SERVICE_URL_STRIVON` and `SERVICE_PASSWORD_POSTGRES`.
3. Add these three required environment variables (generate 64-char hex strings with `openssl rand -hex 32`):
   - `WEBHOOK_SECRET` — random secret string (will also be copied into your GitHub App settings, or overridden in the Strivon UI)
   - `ENCRYPTION_KEY` — 64 hex characters (`openssl rand -hex 32`)
   - `BOOTSTRAP_TOKEN` — 64 hex characters (`openssl rand -hex 32`)
4. Deploy. On first boot, `strivon` applies PostgreSQL migrations (`AUTO_MIGRATE=true`) and starts both the web console/webhook intake and the background worker (`ROLE=all`).
5. Open your domain, paste your `BOOTSTRAP_TOKEN` into the **Unlock setup** field (or open `https://your-domain/#setup=<BOOTSTRAP_TOKEN>`), and create the owner account.

---

## Railway, Render, Fly.io, Dokploy, or Cloud Run

You can deploy directly from [`Dockerfile`](../Dockerfile) (or pull the multi-arch GHCR image published by `.github/workflows/publish-image.yml`) alongside any PostgreSQL 16+ database (managed Postgres, Neon, Supabase, RDS, or Cloud SQL). Ready-to-customize starter manifests are included at the repository root:

- **Railway:** [`railway.json`](../railway.json)
- **Render:** [`render.yaml`](../render.yaml)
- **Fly.io:** [`fly.toml`](../fly.toml)

### Single-Container Mode (Simplest)

Run one service with:

```env
ROLE=all
AUTO_MIGRATE=true
CONFIG_MODE=database
PORT=7224
PUBLIC_BASE_URL=https://your-service-domain.example
STRIVON_MANAGED_HTTPS=false
DATABASE_URL=postgresql://...
WEBHOOK_SECRET=...
ENCRYPTION_KEY=<64 hex chars>
BOOTSTRAP_TOKEN=<64 hex chars>
# Optional:
# GITHUB_API_URL=https://ghe.example.com/api/v3
# STRIVON_ALLOW_LOCAL_MODELS=true
```

### Split Web + Worker Mode (Recommended at Scale)

For independent scaling or zero-downtime deploys:

- **Release / Pre-deploy command**: `node scripts/migrate.ts` (needs `ROLE=worker` and `DATABASE_URL`)
- **Web service**: `ROLE=web`, `PORT=7224` (or platform `$PORT`), `PUBLIC_BASE_URL=https://...`, `DATABASE_URL`, `WEBHOOK_SECRET`, `ENCRYPTION_KEY`, `BOOTSTRAP_TOKEN`
- **Worker service(s)**: `ROLE=worker`, `CONFIG_MODE=database`, `DATABASE_URL`, `ENCRYPTION_KEY` (no inbound ports required)

---

## Existing VPS Reverse Proxy

If another Caddy, Traefik, or Nginx instance already owns ports `80` and `443` on your host, either:

- Run `docker compose -f docker-compose.paas.yml up -d --build` with `PUBLIC_BASE_URL=https://...` and proxy `https://your-domain` -> container `strivon:7224`, **or**
- Use the standard installer with `--no-proxy`: `bash scripts/install.sh --bind 127.0.0.1 --no-proxy`.

---

## Headless Mode (`CONFIG_MODE=host`)

If you manage GitHub App and AI provider secrets via Kubernetes Secrets, Vault, or AWS Secrets Manager rather than the web UI, set `CONFIG_MODE=host` on the worker and provide `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (or `_FILE`), `MODEL_PROVIDER`, `MODEL_ID`, and `MODEL_API_KEY` (or `_FILE`). See [`config/worker.env.example`](../config/worker.env.example).

For server-free CI execution, see [`docs/github-action-and-cli.md`](github-action-and-cli.md) and [`deploy/ci/`](../deploy/ci/).
