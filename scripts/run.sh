#!/usr/bin/env bash
# Build, prove and test the private-run spike. Test circuits only. Run from the repo root.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf out && mkdir -p out
python3 tools/run_cases.py "$PWD/out" | tee out/run.log
# the generated verifier and key must be the recorded ones
sha256sum -c tap-verifier/VERIFIER.sha256 | tee out/verifier-hash.log
[ "${SKIP_CHIPS:-}" = 1 ] || python3 tools/run_chips.py "$PWD/out" | tee out/chips.log
scripts/install-forge-std.sh tap-verifier
cd tap-verifier
forge build --sizes | tee ../out/sizes.log
