import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { fulfilVerifiedOnlinePayment } from "./ticket-delivery.js";

const API_BASE = "https://chapchappay.com/api";
function credentials() {
  const apiKey = process.env.CHAPCHAP_API_KEY ?? "";
  const encryptionPassword = process.env.CHAPCHAP_ENCRYPTION_PASSWORD ?? "";
  const publicUrl = process.env.SIB_PUBLIC_URL ?? "";
  const returnUrl = process.env.CHAPCHAP_RETURN_URL ?? "";
  const cancelUrl = process.env.CHAPCHAP_CANCEL_URL ?? "";
  if (!apiKey || !encryptionPassword || !publicUrl.startsWith("https://")
      || !returnUrl.startsWith("https://") || !cancelUrl.startsWith("https://")) {
    throw new Error("CHAPCHAP_NOT_CONFIGURED");
  }
  return { apiKey, encryptionPassword, publicUrl, returnUrl, cancelUrl };
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { apiKey } = credentials();
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "CCP-Api-Key": apiKey, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) throw new Error(`CHAPCHAP_HTTP_${response.status}`);
  return body;
}
type ChapStatus = { code?: string; description?: string };
type ChapOperation = {
  operation_id: string; order_id: string; amount: number; payment_url?: string;
  status?: ChapStatus; transaction?: { payment_reference?: string | null };
};
export async function createChapChapCheckout(input: {
  amountGnf: number; paymentIntentId: string; buyerName: string; buyerPhone: string; buyerEmail?: string;
}) {
  if (!Number.isSafeInteger(input.amountGnf) || input.amountGnf <= 0) throw new Error("INVALID_GNF_AMOUNT");
  const { publicUrl, returnUrl, cancelUrl } = credentials();
  const names = input.buyerName.trim().split(/\s+/);
  const firstname = names.shift() ?? input.buyerName;
  const lastname = names.join(" ") || firstname;
  return request<ChapOperation>("/ecommerce/create", {
    method: "POST",
    body: JSON.stringify({
      amount: input.amountGnf,
      order_id: `SIB-${input.paymentIntentId}`,
      description: "Achat de tickets Wi-Fi SIB",
      fee_handling: "add",
      callback_url: `${publicUrl.replace(/\/$/, "")}/webhooks/chap-chap-pay`,
      return_url: returnUrl,
      cancel_url: cancelUrl,
      options: {
        customer: {
          firstname, lastname, email: input.buyerEmail,
          tel: input.buyerPhone, allow_edit: true,
        },
        "auto-redirect": true,
      },
    }),
  });
}
export function verifyChapChapSignature(rawBody: Buffer, signature: string, secret: string) {
  if (!signature || !secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
export async function processChapChapWebhook(rawBody: Buffer) {
  const event = JSON.parse(rawBody.toString("utf8")) as {
    order_id?: string; operation_id?: string; amount?: number;
    status?: { code?: string };
    transaction?: { payment_reference?: string | null };
  };
  if (!event.order_id || !event.operation_id || !Number.isFinite(event.amount) || !event.status?.code) {
    throw new Error("INVALID_CHAPCHAP_EVENT");
  }
  const { apiKey } = credentials();
  const response = await fetch(`${API_BASE}/ecommerce/${encodeURIComponent(event.operation_id)}`, {
    headers: { "CCP-Api-Key": apiKey },
    signal: AbortSignal.timeout(15000),
  });
  const verified = await response.json() as ChapOperation;
  if (!response.ok || verified.operation_id !== event.operation_id
      || verified.order_id !== event.order_id || Number(verified.amount) !== Number(event.amount)
      || verified.status?.code !== event.status.code) {
    throw new Error("CHAPCHAP_OPERATION_VERIFICATION_FAILED");
  }

  const paymentIntentId = event.order_id.startsWith("SIB-") ? event.order_id.slice(4) : "";
  if (!paymentIntentId) throw new Error("CHAPCHAP_ORDER_REFERENCE_INVALID");
  const { encryptionPassword } = credentials();
  const payloadDigest = createHash("sha256").update(rawBody).digest("hex");

  if (verified.status?.code === "success") {
    return fulfilVerifiedOnlinePayment({
      paymentIntentId,
      provider: "chap_chap_pay",
      providerReference: verified.operation_id,
      providerEventId: verified.transaction?.payment_reference || verified.operation_id,
      eventType: "ecommerce.success",
      payloadDigest,
      paidAmountGnf: Number(verified.amount),
    });
  }

  if (["failed", "canceled", "expired", "error"].includes(verified.status?.code ?? "")) {
    const url = process.env.SUPABASE_URL;
    const secret = process.env.SUPABASE_SECRET_KEY;
    if (!url || !secret) throw new Error("SUPABASE_SECRET_KEY_NOT_CONFIGURED");
    const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: intent, error } = await admin.from("payment_intents")
      .select("ticket_order_id,provider,provider_reference").eq("id", paymentIntentId).maybeSingle();
    if (error || !intent || intent.provider !== "chap_chap_pay"
        || intent.provider_reference !== verified.operation_id) throw new Error("PAYMENT_INTENT_NOT_MATCHED");
    const status = verified.status.code === "expired" ? "expired" : "failed";
    await admin.from("payment_intents").update({ status, updated_at: new Date().toISOString() }).eq("id", paymentIntentId);
    await admin.from("wifi_ticket_orders").update({ status, updated_at: new Date().toISOString() }).eq("id", intent.ticket_order_id);
    return { status, paymentIntentId };
  }
  return { status: "pending" };
}
