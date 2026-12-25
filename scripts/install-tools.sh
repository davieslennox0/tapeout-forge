#!/usr/bin/env bash
# Install the pinned nargo, bb and foundry (x86-64 Linux) into a directory, checking every checksum.
# Usage: scripts/install-tools.sh <dir>      then put <dir> on PATH
set -euo pipefail
. "$(dirname "$0")/tool-versions.sh"
D=${1:?target directory}; mkdir -p "$D"
get() { # url sha256 files...
  local t f; t=$(mktemp -d); curl -fsSL --retry 5 --retry-delay 10 --retry-all-errors -o "$t/a.tgz" "$1"
  echo "$2  $t/a.tgz" | sha256sum -c --quiet - || { echo "checksum mismatch: $1" >&2; rm -rf "$t"; exit 1; }
  mkdir "$t/x"; tar xzf "$t/a.tgz" -C "$t/x"
  for f in "${@:3}"; do install -m 755 "$t/x/$f" "$D/$f"; done
  rm -rf "$t"
}
get "$NARGO_URL" "$NARGO_SHA256" nargo noir-execute
get "$BB_URL" "$BB_SHA256" bb
get "$FOUNDRY_URL" "$FOUNDRY_SHA256" forge cast
