#!/usr/bin/env bash
# Run the audit's contract tests in a scratch copy; changes nothing in the repo. No network except a forge-std clone.
# Needs nargo 1.0.0, bb 5.3.0, forge and GNU time on PATH. Usage: audit/run_contract_audit.sh <empty scratch dir>
set -euo pipefail
R=$(cd "$(dirname "$0")/.." && pwd); D=${1:?scratch dir}; mkdir -p "$D"
[ -z "$(ls -A "$D")" ] || { echo "scratch dir must be empty"; exit 1; }
cp -r "$R/circuits" "$R/tools" "$R/tap-verifier" "$D/"
if [ ! -d "$D/tap-verifier/lib/forge-std" ]; then git clone -q --depth 1 https://github.com/foundry-rs/forge-std "$D/tap-verifier/lib/forge-std"; fi
(cd "$D" && python3 tools/run_cases.py "$D/out" > "$D/run_cases.log")      # verifier and fixtures
cp "$R/audit/test/Audit.t.sol" "$D/tap-verifier/test/"
cd "$D/tap-verifier" && forge test --chain-id 196 -vv
