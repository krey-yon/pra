#!/usr/bin/env bash
# The normal first-install entry point. Docker is the only host dependency.
set -Eeuo pipefail
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
export STRIVON_INSTALL_MODE=production
exec bash "$SCRIPT_DIR/try-strivon.sh" "$@"
