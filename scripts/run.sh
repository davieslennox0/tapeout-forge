#!/usr/bin/env bash
# Build, prove and test the private-run spike. Test circuits only. Run from the repo root.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf out && mkdir -p out
python3 tools/run_cases.py "$PWD/out" | tee out/run.log
python3 tools/run_chips.py "$PWD/out" | tee out/chips.log
cd tap-verifier
forge install foundry-rs/forge-std --no-git --no-commit >/dev/null 2>&1 || true
forge build --sizes | tee ../out/sizes.log
