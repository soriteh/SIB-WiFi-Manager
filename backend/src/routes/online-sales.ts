import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createMonerailsCollection } from "../services/monerails.js";

const router = Router();
const planQuery = z.object({ organizationId: z.string().uuid().optional(), clientId: z.string().uuid().optional() });
const orderSchema = z.object({
  planId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  buyerName: z.string().trim().min(2).max(80),
  buyerPhone: z.string().trim().min(6).max(30),
  buyerEmail: z.string().trim().email().max(254).optional(),
  provider: z.enum(["orange_money", "mtn_momo", "chap_chap_pay", "monerails"]),
  operator: z.enum(["MTN", "ORANGE"]).optional(),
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
  const input = parsed.data;
  // Only Monerails has a provider adapter implemented from its published Guinea API.
  // Other providers remain explicitly unavailable rather than creating unpaid orphan orders.
  if (input.provider !== "monerails") {
    res.status(503).json({ error: "PAYMENT_PROVIDER_NOT_CONFIGURED", provider: input.provider });
    return;
  }
  if (!input.operator) {
    res.status(400).json({ error: "MONERAILS_OPERATOR_REQUIRED", allowed: ["MTN", "ORANGE"] });
    return;
  }
  const admin = adminClient();
  if (!admin) {
    res.status(503).json({ error: "ONLINE_SALES_NOT_CONFIGURED" });
    return;
  }
  const { data, error } = await admin.rpc("create_online_ticket_order", {
    p_plan_id: input.planId,
    p_quantity: input.quantity,
    p_buyer_name: input.buyerName,
    p_buyer_phone: input.buyerPhone,
    p_buyer_email: input.buyerEmail ?? null,
    p_provider: input.provider,
    p_idempotency_key: idempotencyKey,
  });
  if (error || !data) {
    res.status(400).json({ error: "TICKET_ORDER_CREATION_FAILED", message: error?.message });
    return;
  }

  const { data: intent, error: intentError } = await admin.from("payment_intents")
    .select("id,amount_gnf,provider_reference")
    .eq("id", data.payment_intent_id).single();
  const { data: order, error: orderError } = await admin.from("wifi_ticket_orders")
    .select("buyer_name,buyer_phone")
    .eq("id", data.order_id).single();
  if (intentError || orderError || !intent || !order) {
    res.status(503).json({ error: "PAYMENT_INTENT_LOOKUP_FAILED" });
    return;
  }

  try {
    const collection = await createMonerailsCollection({
      amountGnf: Number(intent.amount_gnf),
      phone: order.buyer_phone,
      customerName: order.buyer_name ?? input.buyerName,
      operator: input.operator,
      paymentIntentId: intent.id,
      idempotencyKey,
    });
    if (intent.provider_reference && intent.provider_reference !== collection.id) {
      res.status(409).json({ error: "PAYMENT_REFERENCE_CONFLICT" });
      return;
    }
    const { error: saveError } = await admin.from("payment_intents")
      .update({ provider_reference: collection.id, updated_at: new Date().toISOString() })
      .eq("id", intent.id);
    if (saveError) {
      res.status(503).json({ error: "PAYMENT_REFERENCE_SAVE_FAILED" });
      return;
    }
    res.status(202).json({
      orderId: data.order_id,
      paymentIntentId: intent.id,
      amountGnf: Number(intent.amount_gnf),
      payment: {
        provider: "monerails",
        operator: input.operator,
        collectionId: collection.id,
        status: collection.status,
        currency: collection.currency,
        nextAction: collection.next_action ?? null,
        checkoutReady: true,
      },
      nextStep: "CUSTOMER_MUST_COMPLETE_MOBILE_MONEY_APPROVAL",
    });
  } catch {
    res.status(502).json({ error: "MONERAILS_COLLECTION_CREATION_FAILED" });
  }
});

export default router;
