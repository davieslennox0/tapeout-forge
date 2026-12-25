#!/usr/bin/env bash
# Fetch forge-std at the pinned commit. Usage: scripts/install-forge-std.sh <foundry project>
set -euo pipefail
. "$(dirname "$0")/tool-versions.sh"
L=${1:?project}/lib/forge-std
if [ ! -d "$L/.git" ]; then git init -q "$L"; git -C "$L" fetch -q --depth 1 "$FORGE_STD_URL" "$FORGE_STD_COMMIT"; git -C "$L" checkout -q FETCH_HEAD; fi
[ "$(git -C "$L" rev-parse HEAD)" = "$FORGE_STD_COMMIT" ] || { echo "forge-std is not at the pinned commit" >&2; exit 1; }
