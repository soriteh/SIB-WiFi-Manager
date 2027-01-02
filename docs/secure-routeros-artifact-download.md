# Secure RouterOS configuration download

The private WireGuard worker writes RouterOS v7 import files to
`WG_ROUTEROS_OUTPUT_DIR` (default: `/var/lib/sib-wifi-manager/routeros`).
Files contain the router's WireGuard private key and must remain private.

## Download flow

1. An authenticated user calls
   `GET /api/v1/routers/:routerId/tunnel/routeros-script`.
2. The API uses the caller's Supabase session to execute
   `authorize_router_tunnel_artifact_download`.
3. The database verifies that the caller is a `super_admin` or `technician`
   in the router's organization, and that the latest provisioning request is
   `peer_created` or `connected`.
4. The database records the user, organization, router and timestamp in
   `router_tunnel_artifact_downloads`.
5. The API fetches the artifact from the private gateway over the configured
   `ROUTEROS_GATEWAY_URL` using `ROUTEROS_GATEWAY_TOKEN`, then streams it
   with `Cache-Control: no-store`.

The gateway endpoint
`GET /v1/tunnel/artifacts/:routerId` is not a public download URL. It requires
the gateway bearer token, validates the UUID, applies a per-router rate limit,
and only reads the deterministically named file from the configured artifact
directory. It returns a bounded text file and never returns the server's
WireGuard private key.

## Deployment requirements

- Apply migration `0035_secure_routeros_artifact_download.sql` to Supabase.
- Configure the same `ROUTEROS_GATEWAY_TOKEN` on the API and `GATEWAY_TOKEN`
  on the private gateway (32+ random bytes).
- Configure `WG_ROUTEROS_OUTPUT_DIR` on the gateway to the same directory used
  by the worker. The gateway process needs read-only access to that directory.
- Keep the gateway on a private network or behind a firewall that only permits
  API-origin traffic. Do not expose the gateway artifact endpoint directly.
- Keep the artifact directory and files restricted (directory 0700, files 0600).
- Delete a downloaded RouterOS script from the technician workstation after
  importing it. The file contains the router's WireGuard private key.

## Security scope

The endpoint is authenticated and tenant/role scoped, and downloads are audited.
The gateway bearer token is a service credential, not a user-facing download
token. This implementation does not claim a one-time link or automatic expiry
of the stored artifact; rotation and cleanup of old artifacts remain operational
tasks. A later iteration can add expiring one-time download grants if required.
