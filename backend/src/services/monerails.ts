import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { fulfilVerifiedOnlinePayment } from "./ticket-delivery.js";

const API_BASE = "https://api.monerails.com/v1";
type MonerailsCollection = {
  id: string; object: string; status: string; amount: number; currency: string; livemode?: boolean;
  client_reference?: string | null; operator?: string;
  next_action?: { type?: string; message?: string | null; ussd_code?: string | null; url?: string | null } | null;
};
function apiKey() {
  const key = process.env.MONERAIL_API_KEY ?? "";
  if (!key) throw new Error("MONERAIL_API_KEY_NOT_CONFIGURED");
  return key;
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => ({})) as T & { error?: { code?: string; message?: string } };
  if (!response.ok) throw new Error(body.error?.code ?? `MONERAILS_HTTP_${response.status}`);
  return body;
}
export async function createMonerailsCollection(input: {
  amountGnf: number; phone: string; customerName: string; operator: "MTN" | "ORANGE";
  paymentIntentId: string; idempotencyKey: string;
}) {
  if (!Number.isSafeInteger(input.amountGnf) || input.amountGnf <= 0) throw new Error("INVALID_GNF_AMOUNT");
  return request<MonerailsCollection>("/collections", {
    method: "POST",
    headers: { "Idempotency-Key": input.idempotencyKey },
    body: JSON.stringify({
      amount: input.amountGnf,
      currency: "GNF",
      country: "GN",
      phone: input.phone,
      operator: input.operator,
      customer: { name: input.customerName },
      description: "Achat de tickets Wi-Fi SIB",
      client_reference: input.paymentIntentId,
      metadata: { payment_intent_id: input.paymentIntentId },
    }),
  });
}
export async function getMonerailsCollection(id: string) {
  return request<MonerailsCollection>(`/collections/${encodeURIComponent(id)}`);
}
export function verifyMonerailsSignature(rawBody: Buffer, header: string, secret: string, now = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const item of header.split(",")) {
    const index = item.indexOf("=");
    if (index < 1) continue;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    if (key === "t") timestamp = value;
    if (key === "v1") signatures.push(value);
  }
  const parsedTimestamp = Number(timestamp);
  if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(parsedTimestamp)
      || Math.abs(now - parsedTimestamp) > 300 || signatures.length === 0) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest();
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const received = Buffer.from(signature, "hex");
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}
export async function processMonerailsWebhook(rawBody: Buffer, headers: {
  signature: string; eventId: string; eventType: string;
}) {
  const event = JSON.parse(rawBody.toString("utf8")) as {
    id?: string; type?: string; livemode?: boolean;
    data?: { object?: MonerailsCollection };
  };
  const collection = event.data?.object;
  if (!event.id || event.id !== headers.eventId || event.type !== headers.eventType
      || !collection?.id || collection.object !== "collection") {
    throw new Error("INVALID_MONERAILS_EVENT");
  }
  const expectedLivemode = process.env.MONERAIL_LIVEMODE === "true";
  if (event.livemode !== expectedLivemode) throw new Error("MONERAILS_MODE_MISMATCH");

  // Re-fetch the collection from Monerails before changing any local payment state.
  const verified = await getMonerailsCollection(collection.id);
  if (verified.currency !== "GNF" || verified.amount !== collection.amount
      || verified.client_reference !== collection.client_reference
      || !verified.client_reference || verified.status !== collection.status) {
    throw new Error("MONERAILS_COLLECTION_VERIFICATION_FAILED");
  }

  const paymentIntentId = verified.client_reference;
  if (verified.status === "failed" || verified.status === "expired") {
    const { createClient } = await import("@supabase/supabase-js");
    const url = process.env.SUPABASE_URL;
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!url || !secret) throw new Error("SUPABASE_SECRET_KEY_NOT_CONFIGURED");
    const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: intent, error } = await admin.from("payment_intents")
      .select("ticket_order_id,provider,provider_reference")
      .eq("id", paymentIntentId).maybeSingle();
    if (error || !intent || intent.provider !== "monerails" || intent.provider_reference !== verified.id) {
      throw new Error("PAYMENT_INTENT_NOT_MATCHED");
    }
    await admin.from("payment_intents").update({ status: verified.status, updated_at: new Date().toISOString() }).eq("id", paymentIntentId);
    await admin.from("wifi_ticket_orders").update({ status: verified.status, updated_at: new Date().toISOString() }).eq("id", intent.ticket_order_id);
    return { status: verified.status, paymentIntentId };
  }
  if (verified.status !== "succeeded" || event.type !== "collection.succeeded") {
    return { status: "ignored_non_final_event" };
  }
  const payloadDigest = createHash("sha256").update(rawBody).digest("hex");
  return fulfilVerifiedOnlinePayment({
    paymentIntentId,
    provider: "monerails",
    providerReference: verified.id,
    providerEventId: event.id,
    eventType: event.type,
    payloadDigest,
    paidAmountGnf: verified.amount,
  });
}
