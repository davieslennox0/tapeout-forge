#!/usr/bin/env bash
# Pack-install-run check for the npm package. Packs this package, installs the tarball into an
# empty temp folder outside the repo, and runs the installed `forgeout` binary there, asserting
# each exit code. No network calls except `npm install` of the local tarball (no dependencies),
# no secrets, no RPC.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
pkg="$(cd "$here/.." && pwd)"
repo="$(cd "$pkg/../.." && pwd)"
fx="$repo/packages/cli/test/fixtures"

work="$(mktemp -d "${TMPDIR:-/tmp}/forgeout-smoke.XXXXXX")"
trap 'rm -rf "$work"' EXIT

(cd "$pkg" && npm pack --pack-destination "$work" --silent >/dev/null)
tgz="$(ls "$work"/forgeout-*.tgz)"

consumer="$work/consumer"
mkdir -p "$consumer"
cd "$consumer"
npm init -y >/dev/null
npm install --no-audit --no-fund "$tgz" >/dev/null
bin="$consumer/node_modules/.bin/forgeout"
[ -x "$bin" ] || { echo "FAIL: installed package has no forgeout bin"; exit 1; }

# expect <exit code> <command...>: runs the command, fails the script on any other exit code.
expect() {
  local want="$1"; shift
  local out got
  set +e
  out="$("$@" 2>&1)"
  got=$?
  set -e
  if [ "$got" -ne "$want" ]; then
    echo "FAIL: exit $got, want $want: $*"
    echo "$out"
    exit 1
  fi
  echo "ok (exit $want): ${*//$work/<tmp>}"
  printf '%s\n' "$out" | sed 's/^/    /' | head -3
}

cp "$fx"/small-4in.original.json "$fx"/small-4in.optimized.json "$fx"/small-4in.tampered.json .
cp "$fx"/optimize-input.expr .
printf '0x00000002000002\n' > nand21.hex

expect 0 "$bin" optimize optimize-input.expr --format expr --objective area --out optimized.hex
expect 0 "$bin" optimize optimized.hex --format netlist --nin 6 --nout 1 --objective depth --out resynth.hex
expect 0 "$bin" verify --original optimized.hex --optimized resynth.hex --nin 6 --nout 1
expect 0 "$bin" verify --original small-4in.original.json --optimized small-4in.optimized.json
expect 1 "$bin" verify --original small-4in.original.json --optimized small-4in.tampered.json
expect 1 "$bin" verify --original small-4in.original.json --optimized "$fx"/small-6in.optimized.json
expect 2 "$bin" verify --original missing.json --optimized small-4in.optimized.json
expect 2 "$bin" verify --original optimized.hex --optimized resynth.hex
expect 2 "$bin" verify --original nand21.hex --optimized nand21.hex --nin 21 --nout 1
expect 0 "$bin" replay
expect 0 "$bin" export-silicon 12 --slug gc012 --out "$consumer/silicon-export"

echo "all package smoke checks passed"
