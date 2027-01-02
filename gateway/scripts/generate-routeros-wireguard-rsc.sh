#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Generate a RouterOS v7 import file from an already-provisioned WireGuard peer.
# The router private key is read from the root-only peer key directory and is
# written only to the output file (mode 0600). It is never printed to stdout.
# Usage: sudo ./generate-routeros-wireguard-rsc.sh <router-slug> <vpn-ipv4> <endpoint-host:port> <output.rsc>

WG_INTERFACE="${WG_INTERFACE:-wg0}"
KEY_DIR="${KEY_DIR:-/etc/wireguard/sib-peer-keys}"
[[ $# -eq 4 ]] || { echo "Usage: $0 <router-slug> <vpn-ipv4> <endpoint-host:port> <output.rsc>" >&2; exit 2; }
SLUG="$1"; VPN_IP="$2"; ENDPOINT="$3"; OUTPUT="$4"
[[ "$SLUG" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{1,39}$ ]] || { echo "Invalid router slug" >&2; exit 2; }
KEY_FILE="$KEY_DIR/$SLUG.key"
[[ -f "$KEY_FILE" && -r "$KEY_FILE" ]] || { echo "Router private key not found/readable: $KEY_FILE" >&2; exit 1; }
[[ "$(stat -c '%a' "$KEY_FILE")" == "600" ]] || { echo "Router private key must have mode 0600" >&2; exit 1; }
command -v wg >/dev/null || { echo "wireguard-tools is required" >&2; exit 1; }
SERVER_PUBLIC="$(wg show "$WG_INTERFACE" public-key)"
[[ -n "$SERVER_PUBLIC" ]] || { echo "Cannot read gateway public key" >&2; exit 1; }

python3 - "$VPN_IP" "$ENDPOINT" "$SERVER_PUBLIC" "$KEY_FILE" "$OUTPUT" "$SLUG" <<'PY'
import ipaddress, os, pathlib, re, sys, tempfile
ip, endpoint, server_public, key_path, output, slug = sys.argv[1:]
try:
    addr = ipaddress.ip_address(ip)
except ValueError:
    raise SystemExit("Invalid VPN IPv4 address")
if addr.version != 4 or addr not in ipaddress.ip_network("10.80.0.0/24") or str(addr) != ip:
    raise SystemExit("VPN address must be canonical IPv4 inside 10.80.0.0/24")
m = re.fullmatch(r"([A-Za-z0-9.-]+):([0-9]{1,5})", endpoint)
if not m or not 1 <= int(m.group(2)) <= 65535:
    raise SystemExit("Invalid endpoint; expected hostname-or-ip:port")
key = pathlib.Path(key_path).read_text().strip()
if not re.fullmatch(r"[A-Za-z0-9+/]{43}=", key):
    raise SystemExit("Invalid WireGuard private key format")
if not re.fullmatch(r"[A-Za-z0-9+/]{43}=", server_public):
    raise SystemExit("Invalid WireGuard gateway public key format")
# RouterOS string values are validated to a restricted alphabet before insertion.
safe_endpoint = endpoint
safe_name = "sib-wg"
peer_comment = "SIB-WireGuard-" + slug
content = f"""# SIB WiFi Manager - RouterOS v7 WireGuard client
# Router: {slug}
# Import with: /import file-name=<this-file>
# Protect this file: it contains the router's WireGuard private key.

/interface wireguard
:if ([:len [find where name="{safe_name}"]] = 0) do={{
    add name="{safe_name}" private-key="{key}" mtu=1420
}}
/ip address
:if ([:len [find where address="{ip}/32" and interface="{safe_name}"]] = 0) do={{
    add address="{ip}/32" interface="{safe_name}" comment="{peer_comment}"
}}
/interface wireguard peers
:if ([:len [find where comment="{peer_comment}"]] = 0) do={{
    add interface="{safe_name}" public-key="{server_public}" endpoint-address="{m.group(1)}" endpoint-port={m.group(2)} allowed-address=10.80.0.0/24 persistent-keepalive=25s comment="{peer_comment}"
}}
"""
dest = pathlib.Path(output).expanduser()
dest.parent.mkdir(parents=True, exist_ok=True)
fd, tmp = tempfile.mkstemp(prefix=".sib-routeros-", dir=str(dest.parent), text=True)
try:
    with os.fdopen(fd, "w") as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.chmod(tmp, 0o600)
    os.replace(tmp, dest)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
print(f"RouterOS v7 configuration generated: {dest}")
print("File permissions: 0600. Transfer through an approved secure channel; delete it after import.")
PY
