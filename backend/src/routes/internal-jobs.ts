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

export default router;
