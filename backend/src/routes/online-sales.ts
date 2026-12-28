import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createMonerailsCollection, getMonerailsCollection } from "../services/monerails.js";
import { createChapChapCheckout, getChapChapOperation } from "../services/chap-chap-pay.js";

const router = Router();
const planQuery = z.object({ organizationId: z.string().uuid().optional(), clientId: z.string().uuid().optional() });
const orderSchema = z.object({
  planId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  buyerName: z.string().trim().min(2).max(80),
  buyerPhone: z.string().trim().min(6).max(30),
  buyerEmail: z.string().trim().email().max(254).optional(),
  buyerWhatsAppOptIn: z.boolean().optional().default(false),
  buyerSmsOptIn: z.boolean().optional().default(false),
  provider: z.enum(["orange_money", "mtn_momo", "chap_chap_pay", "monerails"]),
  operator: z.enum(["MTN", "ORANGE"]).optional(),
}).refine(input => Boolean(input.buyerEmail || input.buyerWhatsAppOptIn || input.buyerSmsOptIn), {
  message: "Un e-mail ou un consentement explicite WhatsApp/SMS est requis pour recevoir les tickets.",
  path: ["buyerPhone"],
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
  if (input.provider === "monerails" && !input.operator) {
    res.status(400).json({ error: "MONERAILS_OPERATOR_REQUIRED", allowed: ["MTN", "ORANGE"] });
    return;
  }
  if (!["monerails", "chap_chap_pay"].includes(input.provider)) {
    res.status(503).json({ error: "PAYMENT_PROVIDER_NOT_CONFIGURED", provider: input.provider });
    return;
  }
  const admin = adminClient();
  if (!admin) {
    res.status(503).json({ error: "ONLINE_SALES_NOT_CONFIGURED" });
    return;
  }

  const { data: plan, error: planError } = await admin.from("wifi_ticket_plans")
    .select("price_gnf").eq("id", input.planId).eq("is_active", true).maybeSingle();
  if (planError || !plan) {
    res.status(404).json({ error: "TICKET_PLAN_NOT_AVAILABLE" });
    return;
  }
  const expectedAmount = Number(plan.price_gnf) * input.quantity;
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0) {
    res.status(400).json({ error: "GNF_AMOUNT_MUST_BE_A_POSITIVE_INTEGER" });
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
  const { error: consentError } = await admin.from("wifi_ticket_orders")
    .update({
      buyer_whatsapp_opt_in: input.buyerWhatsAppOptIn,
      buyer_sms_opt_in: input.buyerSmsOptIn,
    })
    .eq("id", data.order_id);
  if (consentError) {
    res.status(503).json({ error: "DELIVERY_CONSENT_SAVE_FAILED" });
    return;
  }
  const { data: intent, error: intentError } = await admin.from("payment_intents")
    .select("id,amount_gnf,provider_reference,provider")
    .eq("id", data.payment_intent_id).single();
  const { data: order, error: orderError } = await admin.from("wifi_ticket_orders")
    .select("buyer_name,buyer_phone,buyer_email")
    .eq("id", data.order_id).single();
  if (intentError || orderError || !intent || !order
      || intent.provider !== input.provider || Number(intent.amount_gnf) !== expectedAmount) {
    res.status(503).json({ error: "PAYMENT_INTENT_LOOKUP_FAILED" });
    return;
  }

  try {
    if (input.provider === "monerails") {
      const collection = intent.provider_reference
        ? await getMonerailsCollection(intent.provider_reference)
        : await createMonerailsCollection({
            amountGnf: Number(intent.amount_gnf),
            phone: order.buyer_phone,
            customerName: order.buyer_name ?? input.buyerName,
            operator: input.operator!,
            paymentIntentId: intent.id,
            idempotencyKey,
          });
      if (collection.client_reference !== intent.id || collection.amount !== Number(intent.amount_gnf)
          || collection.currency !== "GNF" || collection.livemode !== (process.env.MONERAIL_LIVEMODE === "true")) throw new Error("MONERAILS_COLLECTION_MISMATCH");
      if (!intent.provider_reference) {
        const { error: saveError } = await admin.from("payment_intents")
          .update({ provider_reference: collection.id, updated_at: new Date().toISOString() })
          .eq("id", intent.id);
        if (saveError) throw new Error("PAYMENT_REFERENCE_SAVE_FAILED");
      }
      res.status(202).json({
        orderId: data.order_id, paymentIntentId: intent.id, amountGnf: Number(intent.amount_gnf),
        payment: {
          provider: "monerails", operator: input.operator, collectionId: collection.id,
          status: collection.status, currency: collection.currency,
          nextAction: collection.next_action ?? null, checkoutReady: true,
        },
        nextStep: "CUSTOMER_MUST_COMPLETE_MOBILE_MONEY_APPROVAL",
      });
      return;
    }

    const orderId = `SIB-${intent.id}`;
    const operation = intent.provider_reference
      ? await getChapChapOperation(intent.provider_reference)
      : await createChapChapCheckout({
          amountGnf: Number(intent.amount_gnf),
          paymentIntentId: intent.id,
          buyerName: order.buyer_name ?? input.buyerName,
          buyerPhone: order.buyer_phone,
          buyerEmail: order.buyer_email ?? undefined,
        });
    if (operation.order_id !== orderId || Number(operation.amount) !== Number(intent.amount_gnf)
        || !operation.payment_url) throw new Error("CHAPCHAP_OPERATION_MISMATCH");
    if (!intent.provider_reference) {
      const { error: saveError } = await admin.from("payment_intents")
        .update({ provider_reference: operation.operation_id, updated_at: new Date().toISOString() })
        .eq("id", intent.id);
      if (saveError) throw new Error("PAYMENT_REFERENCE_SAVE_FAILED");
    }
    res.status(202).json({
      orderId: data.order_id, paymentIntentId: intent.id, amountGnf: Number(intent.amount_gnf),
      payment: {
        provider: "chap_chap_pay", operationId: operation.operation_id,
        status: operation.status?.code ?? "new", checkoutUrl: operation.payment_url,
        checkoutReady: true,
      },
      nextStep: "REDIRECT_CUSTOMER_TO_CHECKOUT",
    });
  } catch {
    res.status(502).json({ error: "PAYMENT_CHECKOUT_CREATION_FAILED" });
  }
});

export default router;
