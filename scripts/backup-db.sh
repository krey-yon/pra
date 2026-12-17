#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ $# != 2 || -z $1 || -z $2 || -e $2 || -L $2 || $2 == -* ]]; then
  echo "Usage: scripts/backup-db.sh RECIPIENT_FINGERPRINT NEW_FILE.gpg" >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
export STRIVON_SECRETS_DIR="${STRIVON_SECRETS_DIR:-$root/.strivon/secrets}"
tmp=$(mktemp "$2.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
dump=(docker compose --env-file /dev/null --project-directory "$root" --project-name "${STRIVON_TRIAL_PROJECT:-strivon}" -f "$root/docker-compose.yml" exec -T postgres pg_dump -U pra -Fc pra)
"${dump[@]}" | gpg --batch --encrypt --recipient "$1" > "$tmp"
ln "$tmp" "$2"
