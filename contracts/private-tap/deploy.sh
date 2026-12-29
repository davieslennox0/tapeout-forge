#!/usr/bin/env bash
# Deploys PrivateTap and its verifier to X Layer TESTNET (chain 1952) only.
#
# Dry run by default: checks the chain, the keystore and the balance, builds, and simulates the library
# deployments. It prints the exact commands for the real deploy. Nothing is sent without --broadcast.
#
# The key is never read or printed by this script. forge reads the keystore and the password file itself;
# this script only passes their paths and checks that they exist and are owner-only.
#
# Usage (dry run):
#   KEYSTORE=/path/to/keystore-file PASSWORD_FILE=/path/to/.password ./deploy.sh
# Usage (real deploy, run by the owner):
#   KEYSTORE=... PASSWORD_FILE=... ./deploy.sh --broadcast
set -euo pipefail

RPC_URL="${RPC_URL:-https://testrpc.xlayer.tech/terigon}"
EXPECTED_CHAIN=1952
BROADCAST=0
[[ "${1:-}" == "--broadcast" ]] && BROADCAST=1
export PATH="${FOUNDRY_BIN:-/root/tmp/priv/foundry}:$PATH"

die() { echo "refused: $*" >&2; exit 1; }

command -v forge >/dev/null || die "forge not found (set FOUNDRY_BIN)"
command -v cast >/dev/null || die "cast not found"
[[ -n "${KEYSTORE:-}" ]] || die "set KEYSTORE to the keystore file path"
[[ -n "${PASSWORD_FILE:-}" ]] || die "set PASSWORD_FILE to the password file path"
[[ -f "$KEYSTORE" ]] || die "keystore file not found"
[[ -f "$PASSWORD_FILE" ]] || die "password file not found"
mode=$(stat -c %a "$PASSWORD_FILE")
[[ "$mode" == "600" || "$mode" == "400" ]] || die "password file must be owner-only (mode 600), is $mode"

chain=$(cast chain-id --rpc-url "$RPC_URL")
if [[ "$chain" != "$EXPECTED_CHAIN" ]]; then
  die "RPC reports chain $chain; this script only deploys to chain $EXPECTED_CHAIN (X Layer testnet). Nothing sent."
fi

addr=$(cast wallet address --keystore "$KEYSTORE" --password-file "$PASSWORD_FILE")
bal_wei=$(cast balance "$addr" --rpc-url "$RPC_URL")
echo "chain:    $chain (X Layer testnet)"
echo "rpc:      $RPC_URL"
echo "deployer: $addr"
echo "balance:  $(cast from-wei "$bal_wei") OKB"

cd "$(dirname "$0")"
forge build --silent

common=(--rpc-url "$RPC_URL" --keystore "$KEYSTORE" --password-file "$PASSWORD_FILE" --json)
if [[ $BROADCAST -eq 0 ]]; then
  echo
  echo "DRY RUN: simulating the library deployments (no --broadcast, nothing sent)."
  for lib in RelationsLib ZKTranscriptLib; do
    out=$(forge create "src/HonkVerifier.sol:$lib" "${common[@]}" 2>&1) || { echo "$out" >&2; die "simulation of $lib failed"; }
    echo "  $lib: simulated ok"
  done
  echo
  echo "Dry run passed. The real deploy, run by you from the deployer wallet, is:"
  echo "  cd contracts/private-tap"
  echo "  KEYSTORE=$KEYSTORE PASSWORD_FILE=$PASSWORD_FILE ./deploy.sh --broadcast"
  echo "The broadcast step deploys RelationsLib, ZKTranscriptLib, HonkVerifier (linked) and PrivateTap,"
  echo "then prints the PrivateTap address and its explorer link."
  exit 0
fi

echo
echo "BROADCAST: sending transactions to chain $EXPECTED_CHAIN from $addr."
read -r -p "Type the chain id ($EXPECTED_CHAIN) to continue: " typed
[[ "$typed" == "$EXPECTED_CHAIN" ]] || die "not confirmed"

deploy() {
  forge create "$1" "${common[@]}" --broadcast "${@:2}" 2>&1 | python3 -c "import json,sys
txt=sys.stdin.read()
start=txt.find('{')
d=json.loads(txt[start:]) if start>=0 else {}
print(d.get('deployedTo',''))"
}
rel=$(deploy src/HonkVerifier.sol:RelationsLib)
zkt=$(deploy src/HonkVerifier.sol:ZKTranscriptLib)
[[ -n "$rel" && -n "$zkt" ]] || die "library deploy did not return addresses"
ver=$(deploy src/HonkVerifier.sol:HonkVerifier --libraries "src/HonkVerifier.sol:RelationsLib:$rel" --libraries "src/HonkVerifier.sol:ZKTranscriptLib:$zkt")
[[ -n "$ver" ]] || die "verifier deploy did not return an address"
tap=$(deploy src/PrivateTap.sol:PrivateTap --constructor-args "$ver")
[[ -n "$tap" ]] || die "PrivateTap deploy did not return an address"
echo
echo "RelationsLib:     $rel"
echo "ZKTranscriptLib:  $zkt"
echo "HonkVerifier:     $ver"
echo "PrivateTap:       $tap"
echo "Set VITE_PRIVATE_TAP_ADDRESS=$tap for the Private page build."
echo "Explorer: https://www.okx.com/web3/explorer/xlayer-test/address/$tap"
