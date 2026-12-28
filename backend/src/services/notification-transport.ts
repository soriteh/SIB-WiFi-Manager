import { createHash } from "node:crypto";

export class NotificationDeliveryError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean) {
    super(code);
    this.name = "NotificationDeliveryError";
  }
}

function providerError(response: Response, prefix: string): NotificationDeliveryError {
  return new NotificationDeliveryError(prefix + "_HTTP_" + response.status,
    response.status === 408 || response.status === 429 || response.status >= 500);
}

function htmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function normalizedPhone(value: string): string {
  let phone = value.replace(/[\\s().-]/g, "");
  if (phone.startsWith("00")) phone = "+" + phone.slice(2);
  else if (/^224\\d{9}$/.test(phone)) phone = "+" + phone;
  else if (/^6\\d{8}$/.test(phone)) phone = "+224" + phone;
  if (!/^\\+[1-9]\\d{7,14}$/.test(phone)) {
    throw new NotificationDeliveryError("INVALID_E164_DESTINATION", false);
  }
  return phone;
}

export async function sendTicketDeliveryNotification(input: {
  id: string;
  channel: "email" | "whatsapp" | "sms";
  destination: string;
  buyerName: string | null;
  claimUrl: string;
}): Promise<string> {
  const name = input.buyerName?.trim() || "Client";
  const claimUrl = new URL(input.claimUrl);
  if (claimUrl.protocol !== "https:") {
    throw new NotificationDeliveryError("CLAIM_URL_MUST_USE_HTTPS", false);
  }

  if (input.channel === "email") {
    const apiKey = process.env.RESEND_API_KEY ?? "";
    const from = process.env.RESEND_FROM ?? "";
    if (!apiKey || !from) throw new NotificationDeliveryError("RESEND_NOT_CONFIGURED", false);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "sib-ticket-delivery-" + input.id,
      },
      body: JSON.stringify({
        from,
        to: [input.destination],
        subject: "Vos tickets Wi-Fi sont prêts",
        text: "Bonjour " + name + ", votre achat est confirmé. Récupérez vos tickets Wi-Fi via ce lien sécurisé (valable 30 minutes et utilisable une seule fois) : " + input.claimUrl,
        html: '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#102642"><h2>Vos tickets Wi-Fi sont prêts</h2><p>Bonjour ' + htmlEscape(name) + ',</p><p>Votre achat est confirmé. Cliquez ci-dessous pour récupérer vos tickets :</p><p><a href="' + htmlEscape(input.claimUrl) + '" style="display:inline-block;background:#0057B9;color:#fff;padding:13px 20px;border-radius:6px;text-decoration:none">Récupérer mes tickets</a></p><p>Ce lien expire dans 30 minutes et ne peut être utilisé qu’une seule fois.</p><small>Soritech Innov Business · SIB WiFi Manager</small></div>',
      }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => { throw new NotificationDeliveryError("RESEND_NETWORK_ERROR", true); });
    if (!response.ok) throw providerError(response, "RESEND");
    const body = await response.json().catch(() => ({})) as { id?: string };
    if (!body.id) throw new NotificationDeliveryError("RESEND_MESSAGE_ID_MISSING", true);
    return body.id;
  }

  if (input.channel === "whatsapp") {
    const token = process.env.WHATSAPP_ACCESS_TOKEN ?? "";
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID ?? "";
    const templateName = process.env.WHATSAPP_TICKET_TEMPLATE_NAME ?? "";
    const language = process.env.WHATSAPP_TICKET_TEMPLATE_LANGUAGE ?? "fr";
    const version = process.env.WHATSAPP_GRAPH_API_VERSION ?? "v27.0";
    if (!token || !phoneNumberId || !templateName) {
      throw new NotificationDeliveryError("WHATSAPP_NOT_CONFIGURED", false);
    }
    const response = await fetch("https://graph.facebook.com/" + version + "/" + phoneNumberId + "/messages", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizedPhone(input.destination).replace("+", ""),
        type: "template",
        template: {
          name: templateName,
          language: { code: language },
          components: [{
            type: "body",
            parameters: [
              { type: "text", text: name },
              { type: "text", text: input.claimUrl },
            ],
          }],
        },
      }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => { throw new NotificationDeliveryError("WHATSAPP_NETWORK_ERROR", true); });
    if (!response.ok) throw providerError(response, "WHATSAPP");
    const body = await response.json().catch(() => ({})) as { messages?: Array<{ id?: string }> };
    const messageId = body.messages?.[0]?.id;
    if (!messageId) throw new NotificationDeliveryError("WHATSAPP_MESSAGE_ID_MISSING", true);
    return messageId;
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID ?? "";
  const authToken = process.env.TWILIO_AUTH_TOKEN ?? "";
  const senderId = process.env.TWILIO_SMS_SENDER_ID ?? "";
  if (!accountSid || !authToken || !senderId) {
    throw new NotificationDeliveryError("TWILIO_SMS_NOT_CONFIGURED", false);
  }
  const to = normalizedPhone(input.destination);
  if (!to.startsWith("+224")) {
    throw new NotificationDeliveryError("TWILIO_SMS_DESTINATION_NOT_GUINEA", false);
  }
  const form = new URLSearchParams({
    To: to,
    From: senderId,
    Body: "SIB Wi-Fi : vos tickets sont prêts. Récupération sécurisée (30 min) : " + input.claimUrl,
  });
  const statusCallback = process.env.TWILIO_STATUS_CALLBACK_URL;
  if (statusCallback) {
    if (!statusCallback.startsWith("https://")) throw new NotificationDeliveryError("TWILIO_STATUS_CALLBACK_MUST_USE_HTTPS", false);
    form.set("StatusCallback", statusCallback);
  }
  const basic = Buffer.from(accountSid + ":" + authToken).toString("base64");
  const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + accountSid + "/Messages.json", {
    method: "POST",
    headers: { Authorization: "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(15000),
  }).catch(() => { throw new NotificationDeliveryError("TWILIO_NETWORK_ERROR", true); });
  if (!response.ok) throw providerError(response, "TWILIO");
  const body = await response.json().catch(() => ({})) as { sid?: string };
  if (!body.sid) throw new NotificationDeliveryError("TWILIO_MESSAGE_ID_MISSING", true);
  return body.sid;
}

export function notificationPayloadDigest(notificationId: string, claimUrl: string): string {
  return createHash("sha256").update(notificationId).update(":").update(claimUrl).digest("hex");
}
