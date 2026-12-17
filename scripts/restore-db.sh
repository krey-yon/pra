#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ $# != 2 || ! -f $1 || ! $2 =~ ^[a-z][a-z0-9_]{0,62}$ || $2 == pra ]]; then
  echo "Usage: scripts/restore-db.sh BACKUP.gpg NEW_DATABASE" >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
export STRIVON_SECRETS_DIR="${STRIVON_SECRETS_DIR:-$root/.strivon/secrets}"
tmp=$(mktemp "${TMPDIR:-/tmp}/strivon-restore.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
gpg --decrypt -- "$1" > "$tmp"
db=(docker compose --env-file /dev/null --project-directory "$root" --project-name "${STRIVON_TRIAL_PROJECT:-strivon}" -f "$root/docker-compose.yml" exec -T postgres)
"${db[@]}" pg_restore --list < "$tmp" > /dev/null
"${db[@]}" createdb -U pra -- "$2"
"${db[@]}" pg_restore -U pra --single-transaction --no-owner --no-acl --dbname="$2" < "$tmp"
