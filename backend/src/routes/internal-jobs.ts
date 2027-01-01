import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptDeliveryToken } from "../services/ticket-delivery.js";
import { executeRouterOsRead } from "../services/routeros-gateway.js";
import { NotificationDeliveryError, sendTicketDeliveryNotification } from "../services/notification-transport.js";

const router = Router();

router.post("/hotspot-snapshots/run", async (req, res) => {
  const expected = process.env.SCHEDULER_SECRET ?? "";
  const supplied = req.header("x-sib-job-secret") ?? "";
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length < 32 || suppliedBytes.length !== expectedBytes.length
      || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    return void res.status(401).json({ error: "INVALID_JOB_CREDENTIAL" });
  }

  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) return void res.status(503).json({ error: "HOTSPOT_WORKER_NOT_CONFIGURED" });

  const admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: routers, error } = await admin
    .from("routers")
    .select("id, organization_id, tunnel_status")
    .limit(50);
  if (error || !routers) return void res.status(500).json({ error: "HOTSPOT_ROUTER_LOOKUP_FAILED" });

  const summary = { eligible: routers.length, sampled: 0, skipped: 0, failed: 0 };
  for (const routerRecord of routers as Array<{ id: string; organization_id: string; tunnel_status: string }>) {
    try {
      const { data: tunnel, error: tunnelError } = await admin
        .from("tunnel_sessions")
        .select("status, revoked_at")
        .eq("router_id", routerRecord.id)
        .order("generated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (tunnelError) {
        summary.failed += 1;
        continue;
      }
      const connectivityState = routerRecord.tunnel_status === "connected" && tunnel?.status === "connected" && !tunnel.revoked_at
        ? "connected" : "disconnected";
      const { error: stateError } = await admin.rpc("record_router_connectivity_state", {
        p_organization_id: routerRecord.organization_id,
        p_router_id: routerRecord.id,
        p_state: connectivityState,
        p_reason_code: connectivityState === "connected" ? null : (!tunnel ? "TUNNEL_SESSION_MISSING" : tunnel.revoked_at ? "TUNNEL_REVOKED" : "TUNNEL_NOT_CONNECTED"),
      });
      if (stateError) summary.failed += 1;
      const { data: alertSettings, error: settingsError } = await admin
        .from("router_alert_settings")
        .select("disconnect_warning_minutes,disconnect_critical_minutes,enabled,monitored_interface_name,interface_capacity_mbps")
        .eq("router_id", routerRecord.id)
        .eq("organization_id", routerRecord.organization_id)
        .maybeSingle();
      if (settingsError) {
        summary.failed += 1;
      } else if (connectivityState === "connected" || alertSettings?.enabled !== false) {
        const { error: alertError } = await admin.rpc("sync_router_connectivity_alert", {
          p_organization_id: routerRecord.organization_id,
          p_router_id: routerRecord.id,
          p_state: connectivityState,
          p_reason_code: connectivityState === "connected" ? null : (!tunnel ? "TUNNEL_SESSION_MISSING" : tunnel.revoked_at ? "TUNNEL_REVOKED" : "TUNNEL_NOT_CONNECTED"),
          p_threshold_minutes: alertSettings?.disconnect_warning_minutes ?? 10,
          p_critical_threshold_minutes: alertSettings?.disconnect_critical_minutes ?? 60,
        });
        if (alertError) summary.failed += 1;
      }
      if (connectivityState !== "connected") {
        summary.skipped += 1;
        continue;
      }
      if (alertSettings?.enabled !== false && alertSettings?.monitored_interface_name && alertSettings?.interface_capacity_mbps) {
        try {
          const networkResult = await executeRouterOsRead(routerRecord.id, "network.overview");
          const interfaces = (networkResult.data as {network?:{interfaces?:Array<{name?:string|null;running?:boolean;disabled?:boolean;rxByte?:string|number|null;txByte?:string|number|null}>}} | undefined)?.network?.interfaces ?? [];
          const monitored = interfaces.find(item => item.name === alertSettings.monitored_interface_name && item.running && !item.disabled);
          if (monitored) {
            const { error: sampleError } = await admin.rpc("record_router_interface_sample_worker", {
              p_organization_id: routerRecord.organization_id,
              p_router_id: routerRecord.id,
              p_interface_name: alertSettings.monitored_interface_name,
              p_rx_bytes: String(monitored.rxByte ?? 0),
              p_tx_bytes: String(monitored.txByte ?? 0),
            });
            if (sampleError) summary.failed += 1;
          } else {
            summary.skipped += 1;
          }
        } catch {
          summary.failed += 1;
        }
      }
      const result = await executeRouterOsRead(routerRecord.id, "hotspot.overview");
      const data = result.data ?? {};
      const sessions = Array.isArray(data.activeSessions) ? data.activeSessions as Array<{
        bytesIn?: string | number | null; bytesOut?: string | number | null
      }> : [];
      const asBytes = (value: string | number | null | undefined) => {
        try { const amount = BigInt(value ?? 0); return amount >= 0n ? amount : 0n; }
        catch { return 0n; }
      };
      const bytesIn = sessions.reduce((sum, item) => sum + asBytes(item.bytesIn), 0n);
      const bytesOut = sessions.reduce((sum, item) => sum + asBytes(item.bytesOut), 0n);
      const { data: recorded, error: insertError } = await admin.rpc("record_router_hotspot_snapshot_worker", {
        p_organization_id: routerRecord.organization_id,
        p_router_id: routerRecord.id,
        p_active_sessions: sessions.length,
        p_hotspot_users: Array.isArray(data.users) ? data.users.length : 0,
        p_hotspot_profiles: Array.isArray(data.profiles) ? data.profiles.length : 0,
        p_bytes_in: bytesIn.toString(),
        p_bytes_out: bytesOut.toString(),
      });
      if (insertError) summary.failed += 1;
      else if ((recorded as { recorded?: boolean } | null)?.recorded) summary.sampled += 1;
      else summary.skipped += 1;
    } catch {
      summary.failed += 1;
    }
  }
  return void res.status(200).json({ ok: true, summary });
});

router.post("/renewals/run", async (req, res) => {
  const expected = process.env.SCHEDULER_SECRET ?? "";
  const supplied = req.header("x-sib-job-secret") ?? "";
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length < 32 || suppliedBytes.length !== expectedBytes.length
      || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    res.status(401).json({ error: "INVALID_JOB_CREDENTIAL" });
    return;
  }

  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    res.status(503).json({ error: "RENEWAL_WORKER_NOT_CONFIGURED" });
    return;
  }

  const admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data, error } = await admin.rpc("process_due_router_renewals", { p_grace_days: 3 });
  if (error) {
    res.status(500).json({ error: "RENEWAL_PROCESSING_FAILED", message: error.message });
    return;
  }
  res.status(200).json({ ok: true, result: data });
});

router.post("/notifications/run", async (req, res) => {
  const expected = process.env.SCHEDULER_SECRET ?? "";
  const supplied = req.header("x-sib-job-secret") ?? "";
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length < 32 || suppliedBytes.length !== expectedBytes.length
      || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    res.status(401).json({ error: "INVALID_JOB_CREDENTIAL" });
    return;
  }

  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const claimBase = process.env.TICKET_CLAIM_BASE_URL ?? "";
  if (!url || !secretKey || !claimBase.startsWith("https://")) {
    res.status(503).json({ error: "NOTIFICATION_WORKER_NOT_CONFIGURED" });
    return;
  }

  const limitValue = Number(req.body?.limit ?? 10);
  const limit = Number.isInteger(limitValue) ? Math.min(50, Math.max(1, limitValue)) : 10;
  const admin = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: claimed, error: claimError } = await admin.rpc("claim_ticket_delivery_notifications", {
    p_limit: limit,
    p_lease_seconds: 90,
  });
  if (claimError || !Array.isArray(claimed)) {
    res.status(500).json({ error: "NOTIFICATION_CLAIM_FAILED" });
    return;
  }

  const summary = { claimed: claimed.length, accepted: 0, retryScheduled: 0, deadLetter: 0, failedToFinalize: 0 };
  for (const item of claimed as Array<{
    id: string; order_id: string; channel: "email" | "whatsapp" | "sms";
    destination: string; token_ciphertext: string; expires_at: string;
    buyer_name: string | null; buyer_whatsapp_opt_in: boolean; buyer_sms_opt_in: boolean; attempts: number;
  }>) {
    try {
      if (item.channel === "whatsapp" && !item.buyer_whatsapp_opt_in) {
        throw new NotificationDeliveryError("WHATSAPP_CONSENT_NOT_RECORDED", false);
      }
      if (item.channel === "sms" && !item.buyer_sms_opt_in) {
        throw new NotificationDeliveryError("SMS_CONSENT_NOT_RECORDED", false);
      }
      if (new Date(item.expires_at).getTime() <= Date.now()) {
        throw new NotificationDeliveryError("DELIVERY_TOKEN_EXPIRED", false);
      }
      const rawToken = decryptDeliveryToken(item.token_ciphertext);
      const claimUrl = new URL("/ticket-claim", claimBase);
      claimUrl.hash = "token=" + rawToken;
      const providerMessageId = await sendTicketDeliveryNotification({
        id: item.id,
        channel: item.channel,
        destination: item.destination,
        buyerName: item.buyer_name,
        claimUrl: claimUrl.toString(),
      });
      const { data: completed, error: completeError } = await admin.rpc("complete_ticket_delivery_notification", {
        p_notification_id: item.id,
        p_provider_message_id: providerMessageId,
      });
      if (completeError || completed !== true) {
        summary.failedToFinalize += 1;
      } else {
        summary.accepted += 1;
      }
    } catch (error) {
      const deliveryError = error instanceof NotificationDeliveryError
        ? error : new NotificationDeliveryError("NOTIFICATION_DELIVERY_FAILED", true);
      const { data: state, error: retryError } = await admin.rpc("retry_ticket_delivery_notification", {
        p_notification_id: item.id,
        p_error_code: deliveryError.code,
        p_retryable: deliveryError.retryable,
      });
      if (retryError) {
        summary.failedToFinalize += 1;
      } else if (state === "dead_letter") {
        summary.deadLetter += 1;
      } else if (state === "pending") {
        summary.retryScheduled += 1;
      }
    }
  }
  res.status(200).json({ ok: true, summary });
});

export default router;
