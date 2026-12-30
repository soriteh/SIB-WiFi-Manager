#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/provision-wireguard-peer.sh"
TMP_CONFIG="$(mktemp -u /tmp/sib-wg-missing.XXXXXX)"
export WG_CONFIG="$TMP_CONFIG"
export WG_INTERFACE="sib-test-interface"

expect_rejected() {
  local value="$1"
  if bash "$SCRIPT" "test-router" "$value" >/tmp/sib-wg-test.out 2>&1; then
    echo "Expected rejection for $value" >&2
    exit 1
  fi
  if ! grep -Eq "Address must be inside|Address is reserved|Invalid IPv4|Use canonical" /tmp/sib-wg-test.out; then
    echo "Unexpected failure for $value:" >&2
    cat /tmp/sib-wg-test.out >&2
    exit 1
  fi
}

expect_rejected "8.8.8.8"
expect_rejected "10.80.0.0"
expect_rejected "10.80.0.1"
expect_rejected "10.80.0.255"
expect_rejected "10.80.0.256"

# A valid pool address must pass IP validation and reach the environment
# prerequisite check (the deliberately missing test config).
if bash "$SCRIPT" "test-router" "10.80.0.2" >/tmp/sib-wg-test.out 2>&1; then
  echo "Expected prerequisite failure without a WireGuard config" >&2
  exit 1
fi
grep -q "WireGuard config not found" /tmp/sib-wg-test.out

rm -f /tmp/sib-wg-test.out
echo "WireGuard peer input validation tests passed."
