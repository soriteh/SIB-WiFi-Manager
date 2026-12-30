#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Provision one WireGuard peer on the gateway host.
# Usage: sudo ./provision-wireguard-peer.sh <router-slug> <vpn-ipv4>
# Example: sudo ./provision-wireguard-peer.sh site-conakry-01 10.80.0.2

WG_INTERFACE="${WG_INTERFACE:-wg0}"
WG_CONFIG="${WG_CONFIG:-/etc/wireguard/${WG_INTERFACE}.conf}"
KEY_DIR="${KEY_DIR:-/etc/wireguard/sib-peer-keys}"
PEER_DIR="${PEER_DIR:-/etc/wireguard/sib-peers}"

fail() { echo "ERROR: $*" >&2; exit 1; }

[[ $# -eq 2 ]] || fail "Usage: $0 <router-slug> <vpn-ipv4>"
SLUG="$1"
IP="$2"

# Explicit length-safe slug validation (2-40 characters).
[[ "$SLUG" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{1,39}$ ]] || fail "Invalid router slug"

python3 - "$IP" <<'PY'
import ipaddress, sys
try:
    address = ipaddress.ip_address(sys.argv[1])
except ValueError:
    raise SystemExit("Invalid IPv4 address")
if address.version != 4 or address not in ipaddress.ip_network("10.80.0.0/24"):
    raise SystemExit("Address must be inside the SIB WireGuard pool 10.80.0.0/24")
if address in (ipaddress.ip_address("10.80.0.0"), ipaddress.ip_address("10.80.0.1"), ipaddress.ip_address("10.80.0.255")):
    raise SystemExit("Address is reserved for the network, gateway, or broadcast")
if str(address) != sys.argv[1]:
    raise SystemExit("Use canonical IPv4 notation")
PY

[[ -f "$WG_CONFIG" ]] || fail "WireGuard config not found: $WG_CONFIG"
command -v wg >/dev/null || fail "wireguard-tools (wg) is required"
command -v python3 >/dev/null || fail "python3 is required"

install -d -m 700 "$KEY_DIR" "$PEER_DIR"
PRIVATE_FILE="$KEY_DIR/$SLUG.key"
PUBLIC_FILE="$KEY_DIR/$SLUG.pub"
PEER_FILE="$PEER_DIR/$SLUG.conf"

[[ ! -e "$PRIVATE_FILE" && ! -e "$PUBLIC_FILE" && ! -e "$PEER_FILE" ]] || fail "Peer files already exist; refusing to overwrite"
grep -qF "AllowedIPs = $IP/32" "$WG_CONFIG" && fail "VPN address already present in WireGuard config"
wg show "$WG_INTERFACE" allowed-ips | grep -qE "(^|[[:space:],])$IP/32([[:space:],]|$)" && fail "VPN address already present on live WireGuard interface"
ip -4 addr show dev "$WG_INTERFACE" >/dev/null 2>&1 || fail "WireGuard interface $WG_INTERFACE is not up"

TMP_PRIVATE="$(mktemp "$KEY_DIR/.peer.XXXXXX")"
TMP_PUBLIC="$(mktemp "$KEY_DIR/.peerpub.XXXXXX")"
TMP_PEER="$(mktemp "$PEER_DIR/.peer.XXXXXX")"
cleanup() { rm -f "$TMP_PRIVATE" "$TMP_PUBLIC" "$TMP_PEER"; }
trap cleanup EXIT

wg genkey > "$TMP_PRIVATE"
wg pubkey < "$TMP_PRIVATE" > "$TMP_PUBLIC"
chmod 600 "$TMP_PRIVATE"
chmod 644 "$TMP_PUBLIC"

CLIENT_PUBLIC="$(cat "$TMP_PUBLIC")"
SERVER_PUBLIC="$(wg show "$WG_INTERFACE" public-key)"
SERVER_ENDPOINT="${WG_SERVER_ENDPOINT:-}"

[[ -n "$SERVER_ENDPOINT" ]] || fail "Set WG_SERVER_ENDPOINT (public DNS/IP:port) before provisioning"
[[ "$SERVER_ENDPOINT" =~ ^[a-zA-Z0-9.-]+:([0-9]{1,5})$ ]] || fail "Invalid WG_SERVER_ENDPOINT"
PORT="${BASH_REMATCH[1]}"
(( PORT >= 1 && PORT <= 65535 )) || fail "Invalid WG_SERVER_ENDPOINT port"

cat > "$TMP_PEER" <<EOF
[Peer]
# SIB router: $SLUG
PublicKey = $CLIENT_PUBLIC
AllowedIPs = $IP/32
PersistentKeepalive = 25
EOF

cat >> "$WG_CONFIG" <<EOF

# SIB router: $SLUG
[Peer]
PublicKey = $CLIENT_PUBLIC
AllowedIPs = $IP/32
PersistentKeepalive = 25
EOF

if ! wg set "$WG_INTERFACE" peer "$CLIENT_PUBLIC" allowed-ips "$IP/32" persistent-keepalive 25; then
  # Roll back the persistent config append if runtime registration fails.
  python3 - "$WG_CONFIG" "$SLUG" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1]); slug=sys.argv[2]
text=p.read_text()
marker=f"\n# SIB router: {slug}\n[Peer]\n"
idx=text.rfind(marker)
if idx >= 0: p.write_text(text[:idx].rstrip()+"\n")
PY
  fail "Could not add peer to live WireGuard interface"
fi

install -m 600 "$TMP_PRIVATE" "$PRIVATE_FILE"
install -m 644 "$TMP_PUBLIC" "$PUBLIC_FILE"
install -m 600 "$TMP_PEER" "$PEER_FILE"

cat <<EOF
Peer provisioned on $WG_INTERFACE.
Router: $SLUG
VPN address: $IP/32
Gateway public key: $SERVER_PUBLIC
Gateway endpoint: $SERVER_ENDPOINT

Router private key was saved to: $PRIVATE_FILE
IMPORTANT: deliver that key to the router owner through a secure channel.
Do not paste it into tickets, logs, chat, Git, or support messages.

RouterOS peer values:
- public-key: $SERVER_PUBLIC
- endpoint-address: $SERVER_ENDPOINT
- allowed-address: 10.80.0.0/24
- persistent-keepalive: 25s
- interface address: $IP/32
EOF
