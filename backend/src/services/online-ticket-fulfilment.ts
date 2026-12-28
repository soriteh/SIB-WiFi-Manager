import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export type SupportedProvider = "orange_money" | "mtn_momo" | "chap_chap_pay" | "monerails";

export interface VerifiedOnlinePayment {
  paymentIntentId: string;
  provider: SupportedProvider;
  providerReference: string;
  providerEventId: string;
  eventType: string;
  payloadDigest: string;
  paidAmountGnf: number;
}

/**
 * Called only by a provider adapter after authenticating the provider notification
 * and independently verifying its payment status, amount, currency and reference.
 * This module deliberately does not parse or trust raw HTTP webhook payloads.
 */
function ticketSecrets() {
  const keyHex = process.env.TICKET_ENCRYPTION_KEY ?? "";
  const pepper = process.env.TICKET_PASSWORD_PEPPER ?? "";
  if (!/^[a-fA-F0-9]{64}$/.test(keyHex) || pepper.length < 32) {
    throw new Error("TICKET_SECRETS_NOT_CONFIGURED");
  }
  return { key: Buffer.from(keyHex, "hex"), pepper };
}

function credential() {
  return randomBytes(16).toString("base64url").replace(/[-_]/g, "").slice(0, 18).toUpperCase();
}

function encrypt(value: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export async function fulfilVerifiedOnlinePayment(payment: VerifiedOnlinePayment) {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("SUPABASE_SECRET_KEY_NOT_CONFIGURED");
  if (!Number.isFinite(payment.paidAmountGnf) || payment.paidAmountGnf <= 0) {
    throw new Error("INVALID_VERIFIED_PAYMENT_AMOUNT");
  }
  if (!payment.providerReference || !payment.providerEventId || !payment.payloadDigest) {
    throw new Error("VERIFIED_PROVIDER_EVENT_FIELDS_REQUIRED");
  }

  const { key, pepper } = ticketSecrets();
  const admin = createClient(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  // The order quantity is not accepted from the provider callback. It is read from
  // the trusted order referenced by the locked payment intent inside the SQL routine.
  const { data: intent, error: intentError } = await admin.from("payment_intents")
    .select("ticket_order_id,purpose,provider,amount_gnf")
    .eq("id", payment.paymentIntentId).maybeSingle();
  if (intentError || !intent || intent.purpose !== "online_ticket"
      || intent.provider !== payment.provider
      || Number(intent.amount_gnf) !== payment.paidAmountGnf) {
    throw new Error("PAYMENT_INTENT_NOT_MATCHED");
  }

  const { data: order, error: orderError } = await admin.from("wifi_ticket_orders")
    .select("quantity,unit_price_gnf")
    .eq("id", intent.ticket_order_id).maybeSingle();
  if (orderError || !order) throw new Error("TICKET_ORDER_NOT_FOUND");

  const tickets = Array.from({ length: order.quantity }, () => {
    const username = credential();
    const password = credential();
    const voucherCode = credential();
    return {
      voucher_code: voucherCode,
      username,
      password_hash: createHash("sha256").update(password + pepper).digest("hex"),
      password_ciphertext: encrypt(password, key),
    };
  });

  const { data, error } = await admin.rpc("fulfil_paid_online_ticket_order", {
    p_payment_intent_id: payment.paymentIntentId,
    p_provider_reference: payment.providerReference,
    p_provider_event_id: payment.providerEventId,
    p_event_type: payment.eventType,
    p_payload_digest: payment.payloadDigest,
    p_paid_amount_gnf: payment.paidAmountGnf,
    p_tickets: tickets,
  });
  if (error || !data) throw new Error(error?.message ?? "ONLINE_TICKET_FULFILMENT_FAILED");

  // Plain credentials are intentionally not persisted or returned by this service.
  // A separately authenticated delivery workflow must retrieve/decrypt them under
  // an expiring, one-time delivery token before sending them to the buyer.
  return data;
}
