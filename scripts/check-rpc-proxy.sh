#!/usr/bin/env bash
# Checks the testnet RPC proxy on forgeout.xyz: chain ID, CORS, a read, an error passed through, and the site.
# Usage: scripts/check-rpc-proxy.sh [base-url]   (default https://forgeout.xyz)
# Read-only: it sends no transactions.
set -u
BASE="${1:-https://forgeout.xyz}"
FAIL=0
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1 -> $2"; FAIL=1; }
rpc() { curl -s -X POST -H 'content-type: application/json' -H 'Origin: https://example.com' --data "$1" "$2"; }

# 1. chain ID is X Layer testnet (1952 = 0x7a0)
out=$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$BASE/rpc")
echo "$out" | grep -q '"result":"0x7a0"' && pass "eth_chainId is 0x7a0 (1952)" || fail "eth_chainId" "$out"

# 2. the proxied answer allows any origin, so a wallet's in-app browser can read it
hdr=$(curl -s -D - -o /dev/null -X POST -H 'content-type: application/json' -H 'Origin: https://example.com' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$BASE/rpc" | tr -d '\r')
echo "$hdr" | grep -qi '^access-control-allow-origin: \*' && pass "CORS allow-origin on POST" || fail "CORS on POST" "$(echo "$hdr" | grep -i access-control)"

# 3. the preflight a browser sends before a JSON POST
pre=$(curl -s -D - -o /dev/null -X OPTIONS -H 'Origin: https://example.com' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type' "$BASE/rpc" | tr -d '\r')
echo "$pre" | grep -qi '^access-control-allow-headers:' && echo "$pre" | grep -q '^HTTP/[0-9.]* 204' && pass "CORS preflight (204 with allow-headers)" || fail "CORS preflight" "$(echo "$pre" | head -1)"

# 4. a path under /rpc reaches the same upstream
out=$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$BASE/rpc/x")
echo "$out" | grep -q '"result":"0x7a0"' && pass "path /rpc/anything is proxied" || fail "/rpc/anything" "$out"

# 5. a read returns a result
out=$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' "$BASE/rpc")
echo "$out" | grep -q '"result":"0x' && pass "eth_blockNumber returns a result" || fail "eth_blockNumber" "$out"

# 6. an error from the node is passed through, not replaced
out=$(rpc '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0xD9D6F9d92b9AEf6E63C5D501D54Eb5A37Fe470A1","data":"0xdeadbeef"},"latest"]}' "$BASE/rpc")
echo "$out" | grep -q '"error"' && pass "node errors are passed through" || fail "error pass-through" "$out"

# 7. the site itself still serves its pages, and the Guess page is still gone
for p in / /private.html /verify.html; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE$p")
  [ "$code" = "200" ] && pass "$p is 200" || fail "$p" "HTTP $code"
done
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/guess.html")
[ "$code" = "404" ] && pass "/guess.html is 404" || fail "/guess.html" "HTTP $code"

if [ $FAIL -eq 0 ]; then echo "all checks passed"; else echo "some checks failed"; fi
exit $FAIL
