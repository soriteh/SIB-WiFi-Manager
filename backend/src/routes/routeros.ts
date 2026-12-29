import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/require-auth.js";

const router = Router();
const paramsSchema = z.object({ routerId: z.string().uuid() });

// Read-only readiness endpoint. It deliberately does not claim a live RouterOS
// connection: the WireGuard gateway and RouterOS command transport are separate
// infrastructure components and must be deployed before commands are enabled.
router.get("/routers/:routerId/connection-status", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_ROUTER_ID" });
    return;
  }

  const db = req.supabaseUserClient!;
  const { data: routerRecord, error: routerError } = await db
    .from("routers")
    .select("id, display_name, model, routeros_version, subscription_status, tunnel_status, hotspot_status, updated_at")
    .eq("id", parsed.data.routerId)
    .maybeSingle();

  if (routerError) {
    res.status(500).json({ error: "ROUTER_STATUS_LOOKUP_FAILED" });
    return;
  }
  if (!routerRecord) {
    res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    return;
  }

  const { data: tunnel, error: tunnelError } = await db
    .from("tunnel_sessions")
    .select("tunnel_provider, public_key_fingerprint, script_version, status, generated_at, connected_at, last_seen_at, revoked_at")
    .eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (tunnelError) {
    res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
    return;
  }

  const tunnelConnected = routerRecord.tunnel_status === "connected" && tunnel?.status === "connected" && !tunnel?.revoked_at;
  res.json({
    router: routerRecord,
    tunnel: tunnel ?? null,
    capabilities: {
      databaseStatus: true,
      tunnelRegistered: Boolean(tunnel),
      tunnelConnected,
      routerosCommandTransport: false,
      liveHotspotRead: false,
      liveHotspotWrite: false,
    },
    nextRequirement: tunnelConnected
      ? "DEPLOY_ROUTEROS_GATEWAY_AND_AUTHENTICATED_COMMAND_TRANSPORT"
      : "PROVISION_AND_CONNECT_WIREGUARD_TUNNEL",
  });
});

export default router;
