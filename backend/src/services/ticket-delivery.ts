import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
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
function adminClient() {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("SUPABASE_SECRET_KEY_NOT_CONFIGURED");
  return createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

export async function fulfilVerifiedOnlinePayment(payment: VerifiedOnlinePayment) {
  if (!Number.isFinite(payment.paidAmountGnf) || payment.paidAmountGnf <= 0
      || !payment.providerReference || !payment.providerEventId || !payment.payloadDigest) {
    throw new Error("INVALID_VERIFIED_PAYMENT_EVENT");
  }
  const { key, pepper } = ticketSecrets();
  const admin = adminClient();
  const { data: intent, error: intentError } = await admin.from("payment_intents")
    .select("ticket_order_id,purpose,provider,amount_gnf")
    .eq("id", payment.paymentIntentId).maybeSingle();
  if (intentError || !intent || intent.purpose !== "online_ticket"
      || intent.provider !== payment.provider || Number(intent.amount_gnf) !== payment.paidAmountGnf) {
    throw new Error("PAYMENT_INTENT_NOT_MATCHED");
  }
  const { data: order, error: orderError } = await admin.from("wifi_ticket_orders")
    .select("quantity").eq("id", intent.ticket_order_id).maybeSingle();
  if (orderError || !order) throw new Error("TICKET_ORDER_NOT_FOUND");

  const tickets = Array.from({ length: order.quantity }, () => {
    const username = credential();
    const password = credential();
    return {
      voucher_code: credential(),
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
  if (data.status !== "fulfilled" && data.status !== "already_fulfilled") return data;

  if (data.status === "already_fulfilled") {
    const { data: existingToken } = await admin.from("ticket_delivery_tokens")
      .select("consumed_at,expires_at").eq("order_id", data.order_id).maybeSingle();
    if (existingToken?.consumed_at) {
      return { ...data, deliveryClaimed: true };
    }
    const { data: existingNotification } = await admin.from("ticket_delivery_notifications")
      .select("channel,status,expires_at").eq("order_id", data.order_id).maybeSingle();
    const stillValid = existingToken && new Date(existingToken.expires_at).getTime() > Date.now();
    const notificationStillUsable = existingNotification
      && ["pending", "submitted", "delivered", "sent"].includes(existingNotification.status)
      && new Date(existingNotification.expires_at).getTime() > Date.now();
    if (stillValid && notificationStillUsable) {
      return { ...data, deliveryQueued: true, notificationChannel: existingNotification.channel,
        deliveryTokenExpiresAt: existingNotification.expires_at };
    }
  }

  // Store only a hash for validation and AES-GCM ciphertext in the notification outbox.
  // The raw token never leaves this trusted backend process.
  const deliveryToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(deliveryToken).digest("hex");
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const { data: buyer, error: buyerError } = await admin.from("wifi_ticket_orders")
    .select("buyer_phone,buyer_email,buyer_whatsapp_opt_in,buyer_sms_opt_in")
    .eq("id", data.order_id).single();
  if (buyerError || !buyer) throw new Error("DELIVERY_DESTINATION_NOT_FOUND");
  const channel = buyer.buyer_email ? "email"
    : buyer.buyer_whatsapp_opt_in ? "whatsapp"
    : buyer.buyer_sms_opt_in ? "sms" : null;
  if (!channel) throw new Error("DELIVERY_CHANNEL_CONSENT_REQUIRED");
  const destination = channel === "email" ? buyer.buyer_email : buyer.buyer_phone;
  const { error: issueError } = await admin.rpc("issue_ticket_delivery_token", {
    p_order_id: data.order_id,
    p_token_hash: tokenHash,
    p_token_ciphertext: encrypt(deliveryToken, key),
    p_channel: channel,
    p_destination: destination,
    p_expires_at: expiresAt,
  });
  if (issueError) throw new Error("DELIVERY_TOKEN_AND_NOTIFICATION_QUEUE_FAILED");
  return { ...data, deliveryQueued: true, notificationChannel: channel, deliveryTokenExpiresAt: expiresAt };
}

export function decryptTicketSecret(ciphertext: string) {
  const { key } = ticketSecrets();
  const parts = ciphertext.split(".");
  if (parts.length !== 3) throw new Error("INVALID_TICKET_CIPHERTEXT");
  const [iv, tag, body] = parts.map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

export const decryptTicketPassword = decryptTicketSecret;
export const decryptDeliveryToken = decryptTicketSecret;
