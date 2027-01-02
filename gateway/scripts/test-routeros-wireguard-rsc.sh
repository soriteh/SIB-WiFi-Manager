#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$ROOT/gateway/scripts/generate-routeros-wireguard-rsc.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -m 700 "$TMP/keys" "$TMP/bin"
KEY='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
printf '%s\n' "$KEY" > "$TMP/keys/test-router.key"
chmod 600 "$TMP/keys/test-router.key"
cat > "$TMP/bin/wg" <<'SH'
#!/usr/bin/env bash
[[ "$1" == "show" && "$3" == "public-key" ]] || exit 2
printf '%s\n' 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='
SH
chmod +x "$TMP/bin/wg"

export PATH="$TMP/bin:$PATH"
export KEY_DIR="$TMP/keys"
export WG_INTERFACE="wg0"

bash "$SCRIPT" test-router 10.80.0.2 vpn.example.net:51820 "$TMP/router.rsc" >/dev/null
[[ "$(stat -c '%a' "$TMP/router.rsc")" == "600" ]]
grep -q 'private-key="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="' "$TMP/router.rsc"
grep -q 'public-key="BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="' "$TMP/router.rsc"
grep -q 'endpoint-address="vpn.example.net" endpoint-port=51820' "$TMP/router.rsc"
grep -q 'allowed-address=10.80.0.0/24 persistent-keepalive=25s' "$TMP/router.rsc"

if bash "$SCRIPT" test-router 8.8.8.8 vpn.example.net:51820 "$TMP/invalid.rsc" >/dev/null 2>&1; then
  echo "Expected out-of-pool address to be rejected" >&2
  exit 1
fi
if bash "$SCRIPT" test-router 10.80.0.2 'vpn.example.net:99999' "$TMP/invalid.rsc" >/dev/null 2>&1; then
  echo "Expected invalid endpoint port to be rejected" >&2
  exit 1
fi
echo "RouterOS v7 WireGuard generator tests passed."
