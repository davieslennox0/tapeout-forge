#!/usr/bin/env bash
# Install the pinned nargo, bb and foundry (x86-64 Linux) into a directory, checking every checksum.
# Usage: scripts/install-tools.sh <dir>      then put <dir> on PATH
set -euo pipefail
. "$(dirname "$0")/tool-versions.sh"
D=${1:?target directory}; mkdir -p "$D"
get() { # url sha256 files...
  local t; t=$(mktemp); curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "$t" "$1"
  echo "$2  $t" | sha256sum -c --quiet - || { echo "checksum mismatch: $1" >&2; rm -f "$t"; exit 1; }
  tar xzf "$t" -C "$D" "${@:3}"; rm -f "$t"
}
get "$NARGO_URL" "$NARGO_SHA256" nargo noir-execute
get "$BB_URL" "$BB_SHA256" bb
get "$FOUNDRY_URL" "$FOUNDRY_SHA256" forge cast
