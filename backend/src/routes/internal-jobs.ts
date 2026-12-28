import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptDeliveryToken } from "../services/ticket-delivery.js";
import { NotificationDeliveryError, sendTicketDeliveryNotification } from "../services/notification-transport.js";

const router = Router();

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
