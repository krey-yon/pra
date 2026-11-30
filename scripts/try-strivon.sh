#!/usr/bin/env bash
# A local/VM trial of the real application, isolated from normal installations.
set -Eeuo pipefail
MODE=${STRIVON_INSTALL_MODE:-trial}
case "$MODE" in
  production) ENTRY=scripts/install.sh; DEFAULT_PROJECT=strivon; DEFAULT_PORT=7224; STATE_NAME=.strivon ;;
  trial) ENTRY=scripts/try-strivon.sh; DEFAULT_PROJECT=strivon-trial; DEFAULT_PORT=7334; STATE_NAME=.strivon-trial ;;
  *) printf 'Invalid install mode.\n' >&2; exit 1 ;;
esac

usage() {
  cat <<HELP
Usage: bash $ENTRY [start|status|logs|stop|reset] [--port PORT] [--bind IP] [--no-proxy] [--yes]

  start          Build, generate private instance secrets, migrate, and print the browser URL.
  status         Show instance containers and the browser URL.
  logs           Follow the web, worker and migration logs (Ctrl-C to exit).
  stop           Stop the instance; retain its database and secrets.
  reset --yes    Delete only this checkout's database, certificates, containers, and generated secrets.

Default: start, port $DEFAULT_PORT, Compose project $DEFAULT_PROJECT.
Use --port PORT to choose another available port.
Production exposes the dashboard on the server IP and starts HTTPS on ports 80/443.
Use --no-proxy if an existing reverse proxy owns those ports.
Use --bind 127.0.0.1 to restrict the dashboard port to this machine.
Only Docker Engine/Desktop and Docker Compose v2.24.4+ are required on the host.
HELP
}

fail() { printf 'Strivon: %s\n' "$*" >&2; exit 1; }
COMMAND=start
COMMAND_SET=false
CONFIRM=false
PORT_ARG=${STRIVON_TRIAL_PORT:-}
BIND_ARG=
PROXY_ARG=
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help|help) usage; exit 0 ;;
    start|up|status|logs|stop|reset)
      [ "$COMMAND_SET" = false ] || fail 'Choose one command.'
      COMMAND=$1; COMMAND_SET=true; shift ;;
    --port)
      [ "$#" -ge 2 ] || fail '--port requires a number.'
      PORT_ARG=$2; shift 2 ;;
    --bind)
      [ "$#" -ge 2 ] || fail '--bind requires an IPv4 address.'
      BIND_ARG=$2; shift 2 ;;
    --no-proxy) PROXY_ARG=off; shift ;;
    --yes) CONFIRM=true; shift ;;
    *) fail "Unknown argument: $1. Use --help." ;;
  esac
done
[ "$COMMAND" != up ] || COMMAND=start
[ "$CONFIRM" = false ] || [ "$COMMAND" = reset ] || fail '--yes is only valid with reset.'
if [ "$COMMAND" = reset ] && [ "$CONFIRM" != true ]; then
  fail 'Reset deletes this trial database and secrets. Run reset --yes to explicitly request that deletion.'
fi

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)
case "$ROOT" in *$'\n'*|*','*) fail 'The checkout path must not contain a newline or comma (Docker bind-mount limitation).' ;; esac
PROJECT=${STRIVON_TRIAL_PROJECT:-$DEFAULT_PROJECT}
case "$PROJECT" in "$DEFAULT_PROJECT"|"$DEFAULT_PROJECT"-*) ;; *) fail "Project names must start with $DEFAULT_PROJECT." ;; esac
[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Invalid STRIVON_TRIAL_PROJECT.'
STATE="$ROOT/$STATE_NAME"
SECRETS="$STATE/secrets"
OVERRIDE="$STATE/compose.override.yml"
OWNER="$STATE/owner"
PORT_FILE="$STATE/port"
BIND_FILE="$STATE/bind"
PROXY_FILE="$STATE/proxy"
IMAGE="$PROJECT:local"

[ ! -L "$STATE" ] || fail 'Refusing a symlink at .strivon-trial.'
if [ ! -d "$STATE" ] && [ "$COMMAND" != start ]; then
  printf 'No trial state exists in this checkout. Run bash scripts/try-strivon.sh first.\n'
  exit 0
fi
command -v docker >/dev/null 2>&1 || fail 'Docker is required. Install Docker Engine/Desktop and its Compose plugin, then run this command again.'
docker compose version >/dev/null 2>&1 || fail 'Docker Compose v2.24.4+ is required (the docker compose plugin).'
docker info >/dev/null 2>&1 || fail 'Docker is not running or is not accessible. Start the Docker daemon/Desktop and try again.'
umask 077
mkdir -p "$STATE"
chmod 700 "$STATE"
for path in "$OWNER" "$PORT_FILE" "$BIND_FILE" "$PROXY_FILE" "$OVERRIDE" "$SECRETS"; do
  [ ! -L "$path" ] || fail 'Refusing symlinked trial state. Inspect .strivon-trial manually.'
done
if [ -e "$OWNER" ]; then
  [ -f "$OWNER" ] || fail 'Invalid trial ownership marker.'
  [ "$(sed -n '1p' "$OWNER")" = "$ROOT" ] && [ "$(sed -n '2p' "$OWNER")" = "$PROJECT" ] || fail 'Trial state belongs to a different checkout or project. Do not reuse its data.'
else
  # Exclusive creation prevents two installers claiming one state directory.
  (set -C; printf '%s\n%s\n' "$ROOT" "$PROJECT" > "$OWNER") || fail 'Another installer claimed the trial directory. Retry after it exits.'
fi

PORT=$PORT_ARG
if [ -z "$PORT" ] && [ -f "$PORT_FILE" ]; then PORT=$(cat "$PORT_FILE"); fi
PORT=${PORT:-$DEFAULT_PORT}
[[ "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$PORT" -le 65535 ] || fail 'Port must be an integer from 1 to 65535.'

BIND=$BIND_ARG
if [ -z "$BIND" ] && [ -f "$BIND_FILE" ]; then BIND=$(cat "$BIND_FILE"); fi
if [ -z "$BIND" ]; then
  if [ "$MODE" = production ]; then BIND=0.0.0.0; else BIND=127.0.0.1; fi
fi
[[ "$BIND" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || fail '--bind must be an IPv4 address.'
IFS=. read -r ip1 ip2 ip3 ip4 <<< "$BIND"
for octet in "$ip1" "$ip2" "$ip3" "$ip4"; do [ "$((10#$octet))" -le 255 ] || fail 'Invalid bind address.'; done
PROXY=$PROXY_ARG
if [ -z "$PROXY" ] && [ -f "$PROXY_FILE" ]; then PROXY=$(cat "$PROXY_FILE"); fi
if [ -z "$PROXY" ]; then
  if [ "$MODE" = production ]; then PROXY=on; else PROXY=off; fi
fi
PROFILE=
MANAGED_HTTPS=false
if [ "$PROXY" = on ]; then PROFILE=managed-proxy; MANAGED_HTTPS=true; fi

# Refuse both container and orphan-volume collisions before build/start/stop/reset.
for container in $(docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --format '{{.ID}}'); do
  label=$(docker inspect --format '{{ index .Config.Labels "io.strivon.trial.root" }}' "$container")
  [ "$label" = "$ROOT" ] || fail 'This Compose trial project is owned by another checkout or installation. Choose a new STRIVON_TRIAL_PROJECT.'
done
VOLUME="$PROJECT"_pra-postgres
VOLUME_EXISTS=false
if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
  VOLUME_EXISTS=true
  label=$(docker volume inspect --format '{{ index .Labels "io.strivon.trial.root" }}' "$VOLUME")
  [ "$label" = "$ROOT" ] || fail 'An existing trial-named volume is not owned by this checkout. Refusing to touch it.'
fi
for suffix in strivon-caddy-data strivon-caddy-config; do
  proxy_volume="${PROJECT}_${suffix}"
  if docker volume inspect "$proxy_volume" >/dev/null 2>&1; then
    label=$(docker volume inspect --format '{{ index .Labels "io.strivon.trial.root" }}' "$proxy_volume")
    [ "$label" = "$ROOT" ] || fail 'An existing certificate volume is not owned by this checkout. Refusing to touch it.'
  fi
done
for network in $(docker network ls --filter "label=com.docker.compose.project=$PROJECT" --format '{{.ID}}'); do
  label=$(docker network inspect --format '{{ index .Labels "io.strivon.trial.root" }}' "$network")
  [ "$label" = "$ROOT" ] || fail 'An existing trial-named network is not owned by this checkout. Refusing to touch it.'
done

# Values interpolate as Compose strings; no secret contents enter this configuration.
cat > "$OVERRIDE" <<'YAML'
services:
  proxy:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  postgres:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  migrate:
    image: "${STRIVON_TRIAL_IMAGE}"
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  pra-worker:
    image: "${STRIVON_TRIAL_IMAGE}"
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  pra-web:
    image: "${STRIVON_TRIAL_IMAGE}"
    ports: !override
      - "${STRIVON_BIND}:${STRIVON_TRIAL_PORT}:7224"
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
volumes:
  strivon-caddy-data:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  strivon-caddy-config:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
  pra-postgres:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
networks:
  default:
    labels:
      io.strivon.trial.root: "${STRIVON_TRIAL_ROOT}"
YAML

compose() {
  STRIVON_SECRETS_DIR="$SECRETS" STRIVON_TRIAL_ROOT="$ROOT" \
    STRIVON_MANAGED_HTTPS="$MANAGED_HTTPS" STRIVON_BIND="$BIND" STRIVON_TRIAL_PORT="$PORT" STRIVON_TRIAL_IMAGE="$IMAGE" COMPOSE_PROFILES="$PROFILE" \
    docker compose --env-file /dev/null --project-directory "$ROOT" --project-name "$PROJECT" \
    --file "$ROOT/docker-compose.yml" --file "$OVERRIDE" "$@"
}
if ! compose config --quiet >/dev/null 2>&1; then
  fail 'Compose configuration could not be read. Use Docker Compose v2.24.4+ (required for port replacement), and keep the checkout files intact.'
fi

on_error() {
  code=$?
  trap - ERR
  printf '\nInstance command failed. Existing data was retained.\nRun the installer logs command to inspect it. If a port is occupied, retry with --port PORT or --no-proxy.\n' >&2
  exit "$code"
}
trap on_error ERR
trap 'printf "\nInterrupted. Trial data is retained; use the status or stop command.\n" >&2; exit 130' INT TERM

show_url() {
  setup=""
  if token=$(compose exec -T pra-web node -e "const fs=require('node:fs');fetch('http://127.0.0.1:7224/api/session',{headers:process.env.PUBLIC_BASE_URL?{host:new URL(process.env.PUBLIC_BASE_URL).host}:{}}).then(r=>r.json()).then(j=>{if(j.hasOwner===false){const t=fs.readFileSync(process.env.BOOTSTRAP_TOKEN_FILE,'utf8').trim();if(/^[a-f0-9]{64}$/.test(t))process.stdout.write(t);}}).catch(()=>process.exit(1));" 2>/dev/null); then
    if [[ "$token" =~ ^[a-f0-9]{64}$ ]]; then setup="#setup=$token"; fi
  fi
  target=${STRIVON_PUBLIC_URL:-http://localhost:$PORT}
  if [ "$BIND" != 127.0.0.1 ]; then
    printf '\nRemote access: http://YOUR_SERVER_IP:%s/%s\n' "$PORT" "$setup"
    printf 'In Settings → Domains, add your domain and point its DNS to this server.\n'
  fi
  printf '\nDone installing. Open your Strivon instance:\n%s/%s\n' "${target%/}" "$setup"
  printf 'Remote VM? Run on your laptop: ssh -N -L %s:127.0.0.1:%s USER@VM\n' "$PORT" "$PORT"
  printf 'Then open the same localhost URL. Keep the tunnel running.\n'
  if [ -n "$setup" ]; then printf 'The setup link authorizes the first account. Keep it private; it stops working after account creation.\n'; fi
}

case "$COMMAND" in
  status) compose ps --all; show_url ;;
  logs) compose logs --follow --tail 80 pra-web pra-worker migrate ;;
  stop)
    compose stop
    printf 'Instance stopped. Database and secrets retained. Run the script again to resume.\n' ;;
  reset)
    compose down --volumes
    # Fixed file names only: no recursive deletion and no production paths.
    for name in postgres_password database_url webhook_secret encryption_key bootstrap_token console_keys_initialized; do
      path="$SECRETS/$name"
      [ ! -L "$path" ] || fail 'Unexpected secret symlink; stopped before deleting trial files.'
      if [ -e "$path" ]; then
        [ -f "$path" ] || fail 'Unexpected secret file type; inspect the trial directory.'
        rm -- "$path"
      fi
    done
    if [ -d "$SECRETS" ]; then rmdir -- "$SECRETS" || fail 'Trial secrets directory contains other files; retained for inspection.'; fi
    rm -- "$OVERRIDE" "$OWNER"
    if [ -f "$PORT_FILE" ]; then rm -- "$PORT_FILE"; fi
    if [ -f "$BIND_FILE" ]; then rm -- "$BIND_FILE"; fi
    if [ -f "$PROXY_FILE" ]; then rm -- "$PROXY_FILE"; fi
    rmdir -- "$STATE" || printf 'Additional files remain in .strivon-trial; retained for inspection.\n'
    printf 'Trial reset. Only this checkout\047s trial resources were removed. Run the script again for a fresh installation.\n' ;;
  start)
    if [ "$VOLUME_EXISTS" = true ]; then
      for name in postgres_password database_url webhook_secret; do
        [ -f "$SECRETS/$name" ] || fail 'The trial database exists but its secrets are missing. Restore them, or explicitly reset --yes for a clean trial.'
      done
    fi
    mkdir -p "$SECRETS"
    chmod 700 "$SECRETS"
    printf 'Building Strivon…\n'
    compose build pra-web
    printf 'Preparing instance secrets…\n'
    docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
      --user "$(id -u):$(id -g)" \
      --mount "type=bind,source=$SECRETS,target=/run/secrets" \
      --env STRIVON_SECRETS_DIR=/run/secrets \
      "$IMAGE" node scripts/init-secrets.mjs
    printf '%s\n' "$PORT" > "$PORT_FILE"
    printf 'Starting database, migrations, web and worker services…\n'
    printf '%s\n' "$BIND" > "$BIND_FILE"
    printf '%s\n' "$PROXY" > "$PROXY_FILE"
    compose up --detach --no-build postgres migrate pra-web pra-worker
    if [ "$PROXY" = on ]; then compose up --detach --no-build proxy; fi
    printf 'Waiting for schema readiness…\n'
    ready=false
    deadline=$((SECONDS + 120))
    while [ "$SECONDS" -lt "$deadline" ]; do
      if compose exec -T pra-web node -e "fetch('http://127.0.0.1:7224/ready',{signal:AbortSignal.timeout(1500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
        ready=true; break
      fi
      sleep 2
    done
    [ "$ready" = true ] || fail 'The trial did not become ready. Run the logs command to inspect startup.'
    show_url
    printf '\nCreate your account, connect GitHub, choose a model, and enable repositories in the browser.\n'
    printf 'Your credentials are encrypted on this instance; the worker activates when setup is complete.\n'
    printf '\nManage it:\n  bash %s status\n  bash %s logs\n  bash %s stop\n  bash %s reset --yes\n' "$ENTRY" "$ENTRY" "$ENTRY" "$ENTRY"
    ;;
esac
