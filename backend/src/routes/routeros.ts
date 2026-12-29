import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/require-auth.js";
import { executeRouterOsRead } from "../services/routeros-gateway.js";

const router = Router();
const paramsSchema = z.object({ routerId: z.string().uuid() });

router.get("/routers/:routerId/connection-status", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });

  const db = req.supabaseUserClient!;
  const { data: routerRecord, error: routerError } = await db
    .from("routers")
    .select("id, display_name, model, routeros_version, subscription_status, tunnel_status, hotspot_status, updated_at")
    .eq("id", parsed.data.routerId)
    .maybeSingle();

  if (routerError) return void res.status(500).json({ error: "ROUTER_STATUS_LOOKUP_FAILED" });
  if (!routerRecord) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });

  const { data: tunnel, error: tunnelError } = await db
    .from("tunnel_sessions")
    .select("tunnel_provider, public_key_fingerprint, script_version, status, generated_at, connected_at, last_seen_at, revoked_at")
    .eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (tunnelError) return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });

  const tunnelConnected = routerRecord.tunnel_status === "connected" && tunnel?.status === "connected" && !tunnel?.revoked_at;
  const gatewayConfigured = Boolean(process.env.ROUTEROS_GATEWAY_URL && process.env.ROUTEROS_GATEWAY_TOKEN);
  res.json({
    router: routerRecord,
    tunnel: tunnel ?? null,
    capabilities: {
      databaseStatus: true,
      tunnelRegistered: Boolean(tunnel),
      tunnelConnected,
      routerosCommandTransport: gatewayConfigured,
      liveHotspotRead: false,
      liveHotspotWrite: false,
    },
    nextRequirement: tunnelConnected ? "VERIFY_GATEWAY_AND_ROUTEROS_READ_ACCESS" : "PROVISION_AND_CONNECT_WIREGUARD_TUNNEL",
  });
});

// Read-only operation. RLS first verifies that the caller can see this router.
router.get("/routers/:routerId/hotspot/overview", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });

  const db = req.supabaseUserClient!;
  const { data: routerRecord, error } = await db
    .from("routers")
    .select("id, tunnel_status")
    .eq("id", parsed.data.routerId)
    .maybeSingle();

  if (error) return void res.status(500).json({ error: "ROUTER_LOOKUP_FAILED" });
  if (!routerRecord) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
  if (routerRecord.tunnel_status !== "connected") return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });

  const { data: tunnel, error: tunnelError } = await db
    .from("tunnel_sessions")
    .select("status, revoked_at")
    .eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (tunnelError) return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
  if (!tunnel || tunnel.status !== "connected" || tunnel.revoked_at) {
    return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  }

  try {
    const result = await executeRouterOsRead(parsed.data.routerId, "hotspot.overview");
    return void res.json({ routerId: parsed.data.routerId, readOnly: true, data: result.data ?? {} });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_GATEWAY_REQUEST_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
});

export default router;
