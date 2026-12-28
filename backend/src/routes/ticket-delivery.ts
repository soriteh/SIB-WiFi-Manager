import { Router } from "express";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptTicketPassword } from "../services/ticket-delivery.js";

const router = Router();
const claimSchema = /^[A-Za-z0-9_-]{40,60}$/;

router.post("/ticket-delivery/claim", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Referrer-Policy", "no-referrer");
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (!claimSchema.test(token)) {
    res.status(400).json({ error: "INVALID_DELIVERY_TOKEN" });
    return;
  }
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) {
    res.status(503).json({ error: "TICKET_DELIVERY_NOT_CONFIGURED" });
    return;
  }
  const admin = createClient(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data, error } = await admin.rpc("claim_online_ticket_delivery", {
    p_token_hash: tokenHash,
  });
  if (error || !data) {
    res.status(410).json({ error: "DELIVERY_LINK_INVALID_EXPIRED_OR_USED" });
    return;
  }
  try {
    const tickets = (data.tickets ?? []).map((ticket: {
      voucher_code: string; username: string; password_ciphertext: string;
      duration_seconds: number | null; data_limit_bytes: number | null;
    }) => ({
      voucherCode: ticket.voucher_code,
      username: ticket.username,
      password: decryptTicketPassword(ticket.password_ciphertext),
      durationSeconds: ticket.duration_seconds,
      dataLimitBytes: ticket.data_limit_bytes,
    }));
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Pragma", "no-cache");
    res.json({ orderId: data.order_id, ticketCount: tickets.length, tickets });
  } catch {
    res.status(500).json({ error: "TICKET_CREDENTIAL_DECRYPTION_FAILED" });
  }
});

export default router;
