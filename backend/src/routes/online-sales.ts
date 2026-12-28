import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const router = Router();
const planQuery = z.object({ organizationId: z.string().uuid().optional(), clientId: z.string().uuid().optional() });
const orderSchema = z.object({
  planId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  buyerName: z.string().trim().max(120).optional(),
  buyerPhone: z.string().trim().min(6).max(30),
  buyerEmail: z.string().trim().email().max(254).optional(),
  provider: z.enum(["orange_money", "mtn_momo", "chap_chap_pay", "monerails"]),
});

function adminClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

router.get("/ticket-plans", async (req, res) => {
  const parsed = planQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_PLAN_FILTER" });
    return;
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    res.status(503).json({ error: "CATALOGUE_NOT_CONFIGURED" });
    return;
  }
  const db = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  let query = db.from("wifi_ticket_plans")
    .select("id,organization_id,client_id,site_id,router_id,name,description,price_gnf,duration_seconds,data_limit_bytes")
    .eq("is_active", true).order("display_order", { ascending: true }).limit(100);
  if (parsed.data.organizationId) query = query.eq("organization_id", parsed.data.organizationId);
  if (parsed.data.clientId) query = query.eq("client_id", parsed.data.clientId);
  const { data, error } = await query;
  if (error) {
    res.status(503).json({ error: "CATALOGUE_UNAVAILABLE" });
    return;
  }
  res.json({ data: data ?? [] });
});

router.post("/ticket-orders", async (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_TICKET_ORDER", details: parsed.error.flatten() });
    return;
  }
  const idempotencyKey = req.header("idempotency-key")?.trim() ?? "";
  if (idempotencyKey.length < 12 || idempotencyKey.length > 128) {
    res.status(400).json({ error: "VALID_IDEMPOTENCY_KEY_REQUIRED" });
    return;
  }
  const admin = adminClient();
  if (!admin) {
    res.status(503).json({ error: "ONLINE_SALES_NOT_CONFIGURED" });
    return;
  }
  const input = parsed.data;
  const { data, error } = await admin.rpc("create_online_ticket_order", {
    p_plan_id: input.planId,
    p_quantity: input.quantity,
    p_buyer_name: input.buyerName ?? null,
    p_buyer_phone: input.buyerPhone,
    p_buyer_email: input.buyerEmail ?? null,
    p_provider: input.provider,
    p_idempotency_key: idempotencyKey,
  });
  if (error || !data) {
    res.status(400).json({ error: "TICKET_ORDER_CREATION_FAILED", message: error?.message });
    return;
  }
  // No checkout URL is fabricated. A provider adapter must create it using official merchant APIs.
  res.status(202).json({
    ...data,
    payment: { provider: input.provider, status: "pending", checkoutReady: false },
    nextStep: "PAYMENT_PROVIDER_ADAPTER_REQUIRED",
  });
});

export default router;
