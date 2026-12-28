import { Router } from "express";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { requireAuth } from "../middleware/require-auth.js";

const router = Router();
const schema = z.object({
  organizationId: z.string().uuid(),
  clientId: z.string().uuid(),
  siteId: z.string().uuid(),
  routerId: z.string().uuid(),
  label: z.string().trim().min(2).max(100),
  count: z.number().int().min(1).max(500),
  durationSeconds: z.number().int().positive().optional(),
  dataLimitBytes: z.number().int().positive().optional(),
  priceGnf: z.number().nonnegative(),
});

function loadSecrets() {
  const encryptionHex = process.env.TICKET_ENCRYPTION_KEY ?? "";
  const pepper = process.env.TICKET_PASSWORD_PEPPER ?? "";
  if (!/^[a-fA-F0-9]{64}$/.test(encryptionHex) || pepper.length < 32) {
    throw new Error("TICKET_SECRETS_NOT_CONFIGURED");
  }
  return { key: Buffer.from(encryptionHex, "hex"), pepper };
}
function encrypt(value: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}
function decrypt(payload: string, key: Buffer) {
  const [iv, tag, data] = payload.split(".");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
function randomCredential() {
  return randomBytes(12).toString("base64url").replace(/[-_]/g, "").slice(0, 14).toUpperCase();
}

router.post("/ticket-batches", requireAuth, async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_TICKET_BATCH", details: parsed.error.flatten() });
    return;
  }
  const input = parsed.data;
  const actor = req.authUser!;
  const userDb = req.supabaseUserClient!;
  const { data: member, error: memberError } = await userDb.from("organization_members")
    .select("role").eq("organization_id", input.organizationId)
    .eq("user_id", actor.id).eq("is_active", true).maybeSingle();
  if (memberError || !member || !["super_admin", "technician"].includes(member.role)) {
    res.status(403).json({ error: "TECHNICIAN_PERMISSION_REQUIRED" });
    return;
  }

  const { data: client } = await userDb.from("clients").select("id")
    .eq("id", input.clientId).eq("organization_id", input.organizationId).maybeSingle();
  const { data: site } = await userDb.from("sites").select("id")
    .eq("id", input.siteId).eq("client_id", input.clientId).eq("organization_id", input.organizationId).maybeSingle();
  const { data: routerRow } = await userDb.from("routers").select("id")
    .eq("id", input.routerId).eq("client_id", input.clientId)
    .eq("site_id", input.siteId).eq("organization_id", input.organizationId)
    .eq("subscription_status", "active").maybeSingle();
  if (!client || !site || !routerRow) {
    res.status(404).json({ error: "CLIENT_SITE_OR_ACTIVE_ROUTER_NOT_FOUND" });
    return;
  }

  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!secretKey || !supabaseUrl) {
    res.status(503).json({ error: "TICKET_SERVICE_NOT_CONFIGURED" });
    return;
  }

  let key: Buffer;
  let pepper: string;
  try { ({ key, pepper } = loadSecrets()); }
  catch { res.status(503).json({ error: "TICKET_SECRET_CONFIGURATION_MISSING" }); return; }

  const rows = Array.from({ length: input.count }, () => {
    const username = randomCredential();
    const password = randomCredential();
    const voucherCode = randomCredential();
    return {
      voucher_code: voucherCode, username,
      password_hash: createHash("sha256").update(password + pepper).digest("hex"),
      password_ciphertext: encrypt(password, key),
      price_gnf: input.priceGnf,
      duration_seconds: input.durationSeconds ?? null,
      data_limit_bytes: input.dataLimitBytes ?? null,
    };
  });

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: batchId, error: rpcError } = await admin.rpc("create_ticket_batch", {
    p_batch: {
      organization_id: input.organizationId, client_id: input.clientId,
      site_id: input.siteId, router_id: input.routerId, label: input.label,
      duration_seconds: input.durationSeconds ?? null,
      data_limit_bytes: input.dataLimitBytes ?? null,
      price_gnf: input.priceGnf, batch_type: "physical", created_by: actor.id,
    },
    p_tickets: rows,
  });
  if (rpcError || !batchId) {
    res.status(400).json({ error: "TICKET_BATCH_CREATION_FAILED", message: rpcError?.message });
    return;
  }

  // Plain credentials are returned only once for immediate printing/export.
  res.status(201).json({
    batchId, count: rows.length,
    tickets: rows.map((row, index) => ({
      number: index + 1, voucherCode: row.voucher_code,
      username: row.username, password: decrypt(row.password_ciphertext, key),
      priceGnf: row.price_gnf,
    })),
  });
});

export default router;
