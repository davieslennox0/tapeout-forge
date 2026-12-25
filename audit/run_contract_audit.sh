#!/usr/bin/env bash
# Run the project's and the audit's contract tests in a scratch copy; changes nothing in the repo.
# Needs the pinned tools (scripts/install-tools.sh) on PATH. Usage: audit/run_contract_audit.sh <empty scratch dir>
# PREPARE_ONLY=1 builds the copy (for mutate_contract.py) without running the tests.
set -euo pipefail
R=$(cd "$(dirname "$0")/.." && pwd); D=${1:?scratch dir}; mkdir -p "$D"; D=$(cd "$D" && pwd)
[ -z "$(ls -A "$D")" ] || { echo "scratch dir must be empty"; exit 1; }
cp -r "$R/circuits" "$R/tools" "$R/scripts" "$R/tap-verifier" "$D/"
SKIP_CHIPS=1 "$D/scripts/run.sh" > "$D/run.log" || { tail -20 "$D/run.log"; exit 1; }   # verifier and fixtures
cp "$R/audit/test/Audit.t.sol" "$D/tap-verifier/test/"
[ "${PREPARE_ONLY:-}" = 1 ] || { cd "$D/tap-verifier"; forge test --chain-id 196 -vv; }
