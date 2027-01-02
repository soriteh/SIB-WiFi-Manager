import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/require-auth.js";
import { executeRouterOsRead, fetchRouterOsArtifact } from "../services/routeros-gateway.js";

const router = Router();
const paramsSchema = z.object({ routerId: z.string().uuid() });

router.get("/network/overview", requireAuth, async (req, res) => {
  const requested = Number(req.query.limit) || 10;
  const limit = Number.isInteger(requested) ? Math.min(50, Math.max(1, requested)) : 10;
  const { data, error } = await req.supabaseUserClient!.rpc("get_organization_network_overview", { p_limit: limit });
  if (error) {
    const message = error.message || "";
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    return void res.status(500).json({ error: "NETWORK_OVERVIEW_FAILED" });
  }
  return void res.json(data);
});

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

router.get("/routers/:routerId/tunnel/provisioning-status", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const { data, error } = await req.supabaseUserClient!.rpc("get_router_tunnel_provisioning_status", {
    p_router_id: parsed.data.routerId,
  });
  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
  }
  return void res.json(data);
});

// Reserve a tenant-scoped WireGuard address. This does not create keys or
// configure a peer; the SECURITY DEFINER RPC enforces organization role checks.
router.post("/routers/:routerId/tunnel/reserve-address", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });

  const db = req.supabaseUserClient!;
  const { data, error } = await db.rpc("reserve_router_tunnel_address", {
    p_router_id: parsed.data.routerId,
  });

  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) {
      return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    }
    if (message.includes("INSUFFICIENT_ORGANIZATION_ROLE")) {
      return void res.status(403).json({ error: "INSUFFICIENT_ORGANIZATION_ROLE" });
    }
    if (message.includes("WIREGUARD_ADDRESS_POOL_EXHAUSTED")) {
      return void res.status(409).json({ error: "WIREGUARD_ADDRESS_POOL_EXHAUSTED" });
    }
    if (message.includes("AUTHENTICATION_REQUIRED")) {
      return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    }
    return void res.status(500).json({ error: "TUNNEL_ADDRESS_RESERVATION_FAILED" });
  }

  return void res.status(200).json({ allocation: data });
});

// Queue provisioning after an address has been reserved. This endpoint does
// not expose private keys or execute host commands.
router.post("/routers/:routerId/tunnel/provision", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });

  const db = req.supabaseUserClient!;
  const { data, error } = await db.rpc("request_router_tunnel_provisioning", {
    p_router_id: parsed.data.routerId,
  });

  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) {
      return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    }
    if (message.includes("INSUFFICIENT_ORGANIZATION_ROLE")) {
      return void res.status(403).json({ error: "INSUFFICIENT_ORGANIZATION_ROLE" });
    }
    if (message.includes("ACTIVE_TUNNEL_ADDRESS_RESERVATION_REQUIRED")) {
      return void res.status(409).json({ error: "TUNNEL_ADDRESS_RESERVATION_REQUIRED" });
    }
    if (message.includes("AUTHENTICATION_REQUIRED")) {
      return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    }
    return void res.status(500).json({ error: "TUNNEL_PROVISION_REQUEST_FAILED" });
  }

  return void res.status(202).json({ request: data, execution: "QUEUED_FOR_PRIVATE_WORKER" });
});

// Download a generated RouterOS script only after Supabase authorizes the
// current organization member and records the download in the audit table.
router.get("/routers/:routerId/tunnel/routeros-script", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const { data, error } = await req.supabaseUserClient!.rpc("authorize_router_tunnel_artifact_download", {
    p_router_id: parsed.data.routerId,
  });
  if (error || data !== true) {
    const message = error?.message || "";
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("INSUFFICIENT_ORGANIZATION_ROLE")) return void res.status(403).json({ error: "INSUFFICIENT_ORGANIZATION_ROLE" });
    if (message.includes("ROUTEROS_ARTIFACT_NOT_READY")) return void res.status(409).json({ error: "ROUTEROS_ARTIFACT_NOT_READY" });
    return void res.status(500).json({ error: "ROUTEROS_ARTIFACT_AUTHORIZATION_FAILED" });
  }
  try {
    const content = await fetchRouterOsArtifact(parsed.data.routerId);
    res.set({
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="sib-router-${parsed.data.routerId}.rsc"`,
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    });
    return void res.status(200).send(content);
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_ARTIFACT_FETCH_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_ARTIFACT_NOT_AVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
});

router.get("/routers/:routerId/connectivity/history", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const daysValue = Number(req.query.days) || 30;
  const days = Math.min(90, Math.max(1, daysValue));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await req.supabaseUserClient!.rpc("get_router_connectivity_history", {
    p_router_id: parsed.data.routerId, p_since: since, p_limit: 500,
  });
  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    return void res.status(500).json({ error: "CONNECTIVITY_HISTORY_LOOKUP_FAILED" });
  }
  return void res.json(data);
});

router.get("/routers/:routerId/hotspot/usage-summary", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const requestedDays = Number(req.query.days) || 7;
  const days = Number.isInteger(requestedDays) ? Math.min(30, Math.max(1, requestedDays)) : 7;
  const requestedLimit = Number(req.query.limit) || 20;
  const limit = Number.isInteger(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 20;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await req.supabaseUserClient!.rpc("get_router_hotspot_usage_summary", {
    p_router_id: parsed.data.routerId, p_since: since, p_limit: limit,
  });
  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    return void res.status(500).json({ error: "HOTSPOT_USAGE_SUMMARY_FAILED" });
  }
  return void res.json(data);
});

router.get("/routers/:routerId/hotspot/session-history", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const days = Math.min(30, Math.max(1, Number(req.query.days) || 7));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const requested = Number(req.query.limit) || 500;
  const limit = Number.isInteger(requested) ? Math.min(1000, Math.max(1, requested)) : 500;
  const { data, error } = await req.supabaseUserClient!.rpc("get_router_hotspot_session_history", {
    p_router_id: parsed.data.routerId, p_since: since, p_limit: limit,
  });
  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    return void res.status(500).json({ error: "HOTSPOT_SESSION_HISTORY_LOOKUP_FAILED" });
  }
  return void res.json(data);
});

router.get("/routers/:routerId/hotspot/history", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const hours = Math.min(168, Math.max(1, Number(req.query.hours) || 24));
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const { data, error } = await req.supabaseUserClient!.rpc("get_router_hotspot_history", {
    p_router_id: parsed.data.routerId, p_since: since, p_limit: 500,
  });
  if (error) {
    const message = error.message || "";
    if (message.includes("ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE")) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
    if (message.includes("ORGANIZATION_ACCESS_REQUIRED")) return void res.status(403).json({ error: "ORGANIZATION_ACCESS_REQUIRED" });
    if (message.includes("AUTHENTICATION_REQUIRED")) return void res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
    return void res.status(500).json({ error: "HOTSPOT_HISTORY_LOOKUP_FAILED" });
  }
  return void res.json(data);
});


// Read-only installation preflight: collect RouterOS identity and network facts.
// This endpoint never applies configuration changes.
router.get("/routers/:routerId/installation/preflight", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const db = req.supabaseUserClient!;
  const { data: routerRecord, error } = await db.from("routers")
    .select("id,tunnel_status").eq("id", parsed.data.routerId).maybeSingle();
  if (error) return void res.status(500).json({ error: "ROUTER_LOOKUP_FAILED" });
  if (!routerRecord) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
  if (routerRecord.tunnel_status !== "connected") return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  const { data: tunnel, error: tunnelError } = await db.from("tunnel_sessions")
    .select("status,revoked_at").eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false }).limit(1).maybeSingle();
  if (tunnelError) return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
  if (!tunnel || tunnel.status !== "connected" || tunnel.revoked_at) {
    return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  }
  try {
    const result = await executeRouterOsRead(parsed.data.routerId, "installation.preflight");
    const data = result.data as { system?: unknown; network?: unknown } | undefined;
    return void res.json({ routerId: parsed.data.routerId, readOnly: true, system: data?.system ?? null, network: data?.network ?? null, checkedAt: new Date().toISOString() });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_GATEWAY_REQUEST_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
});

// Read-only system diagnostics. No RouterOS configuration is changed.
router.get("/routers/:routerId/system/diagnostics", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const db = req.supabaseUserClient!;
  const { data: routerRecord, error } = await db.from("routers")
    .select("id,tunnel_status").eq("id", parsed.data.routerId).maybeSingle();
  if (error) return void res.status(500).json({ error: "ROUTER_LOOKUP_FAILED" });
  if (!routerRecord) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
  if (routerRecord.tunnel_status !== "connected") return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  const { data: tunnel, error: tunnelError } = await db.from("tunnel_sessions")
    .select("status,revoked_at").eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false }).limit(1).maybeSingle();
  if (tunnelError) return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
  if (!tunnel || tunnel.status !== "connected" || tunnel.revoked_at) {
    return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  }
  try {
    const result = await executeRouterOsRead(parsed.data.routerId, "system.identity");
    return void res.json({ routerId: parsed.data.routerId, readOnly: true, diagnostics: result.data?.system ?? null, checkedAt: new Date().toISOString() });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_GATEWAY_REQUEST_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
});

// Tenant-scoped, read-only network inventory from RouterOS.
router.get("/routers/:routerId/network/diagnostics", requireAuth, async (req, res) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) return void res.status(400).json({ error: "INVALID_ROUTER_ID" });
  const db = req.supabaseUserClient!;
  const { data: routerRecord, error } = await db.from("routers")
    .select("id,tunnel_status").eq("id", parsed.data.routerId).maybeSingle();
  if (error) return void res.status(500).json({ error: "ROUTER_LOOKUP_FAILED" });
  if (!routerRecord) return void res.status(404).json({ error: "ROUTER_NOT_FOUND" });
  if (routerRecord.tunnel_status !== "connected") return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  const { data: tunnel, error: tunnelError } = await db.from("tunnel_sessions")
    .select("status,revoked_at").eq("router_id", parsed.data.routerId)
    .order("generated_at", { ascending: false }).limit(1).maybeSingle();
  if (tunnelError) return void res.status(500).json({ error: "TUNNEL_STATUS_LOOKUP_FAILED" });
  if (!tunnel || tunnel.status !== "connected" || tunnel.revoked_at) return void res.status(409).json({ error: "ROUTER_TUNNEL_NOT_CONNECTED" });
  try {
    const result = await executeRouterOsRead(parsed.data.routerId, "network.overview");
    return void res.json({ routerId: parsed.data.routerId, readOnly: true, network: result.data?.network ?? null, checkedAt: new Date().toISOString() });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_GATEWAY_REQUEST_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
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
    const data = (result.data ?? {}) as {
      profiles?: unknown[];
      users?: unknown[];
      activeSessions?: Array<{ user?: string|null; address?:string|null; macAddress?:string|null; uptime?:string|null; bytesIn?: string | number | null; bytesOut?: string | number | null }>;
    };
    const sessions = Array.isArray(data.activeSessions) ? data.activeSessions : [];
    const toBytes = (value: string | number | null | undefined) => {
      try {
        const parsedBytes = BigInt(value ?? 0);
        return parsedBytes >= 0n ? parsedBytes : 0n;
      } catch {
        return 0n;
      }
    };
    const bytesIn = sessions.reduce((sum, session) => sum + toBytes(session.bytesIn), 0n);
    const bytesOut = sessions.reduce((sum, session) => sum + toBytes(session.bytesOut), 0n);
    const { error: snapshotError } = await db.rpc("record_router_hotspot_snapshot", {
      p_router_id: parsed.data.routerId,
      p_active_sessions: sessions.length,
      p_hotspot_users: Array.isArray(data.users) ? data.users.length : 0,
      p_hotspot_profiles: Array.isArray(data.profiles) ? data.profiles.length : 0,
      p_bytes_in: bytesIn.toString(),
      p_bytes_out: bytesOut.toString(),
    });
    if (snapshotError) console.warn("HOTSPOT_SNAPSHOT_WRITE_FAILED", snapshotError.code ?? "UNKNOWN");
    const { error: sessionSampleError } = await db.rpc("record_router_hotspot_session_samples", {
      p_router_id: parsed.data.routerId,
      p_sessions: sessions,
    });
    if (sessionSampleError) console.warn("HOTSPOT_SESSION_SAMPLE_WRITE_FAILED", sessionSampleError.code ?? "UNKNOWN");
    return void res.json({ routerId: parsed.data.routerId, readOnly: true, data });
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : "ROUTEROS_GATEWAY_REQUEST_FAILED";
    const status = code === "ROUTEROS_GATEWAY_NOT_CONFIGURED" ? 503 : code === "ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE" ? 404 : 502;
    return void res.status(status).json({ error: code });
  }
});

export default router;
