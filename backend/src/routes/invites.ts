import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuth } from "../middleware/require-auth.js";

const router = Router();
const inviteSchema = z.object({
  organizationId: z.string().uuid(),
  email: z.string().email().max(254),
  fullName: z.string().trim().min(2).max(120),
  role: z.enum(["technician", "client", "reseller"]),
  clientId: z.string().uuid().optional(),
});

router.post("/invites", requireAuth, async (req, res) => {
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_INVITATION", details: parsed.error.flatten() });
    return;
  }
  const { organizationId, email, fullName, role, clientId } = parsed.data;
  if ((role === "client") !== Boolean(clientId)) {
    res.status(400).json({ error: role === "client" ? "CLIENT_ID_REQUIRED" : "CLIENT_ID_NOT_ALLOWED_FOR_ROLE" });
    return;
  }

  const actor = req.authUser!;
  const userDb = req.supabaseUserClient!;
  const { data: membership, error: membershipError } = await userDb
    .from("organization_members").select("role")
    .eq("organization_id", organizationId).eq("user_id", actor.id)
    .eq("is_active", true).maybeSingle();

  if (membershipError || !membership || !["super_admin", "organization_admin"].includes(membership.role)) {
    res.status(403).json({ error: "ORGANIZATION_ADMIN_REQUIRED" });
    return;
  }

  const secret = process.env.SUPABASE_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!secret || !supabaseUrl) {
    res.status(503).json({ error: "INVITATION_SERVICE_NOT_CONFIGURED" });
    return;
  }

  const admin = createClient(supabaseUrl, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const redirectTo = process.env.INVITE_REDIRECT_URL;
  const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: fullName },
    ...(redirectTo ? { redirectTo } : {}),
  });

  if (inviteError || !inviteData.user) {
    res.status(409).json({ error: "INVITATION_FAILED", message: inviteError?.message ?? "Invitation could not be created." });
    return;
  }

  const invitedUserId = inviteData.user.id;
  const { error: profileError } = await admin.from("profiles").upsert({
    id: invitedUserId, full_name: fullName, preferred_language: "fr",
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(invitedUserId);
    res.status(500).json({ error: "PROFILE_CREATION_FAILED" });
    return;
  }

  const { error: memberError } = await admin.from("organization_members").insert({
    organization_id: organizationId, user_id: invitedUserId, role, is_active: true,
  });
  if (memberError) {
    await admin.auth.admin.deleteUser(invitedUserId);
    res.status(500).json({ error: "MEMBERSHIP_CREATION_FAILED" });
    return;
  }

  if (role === "client" && clientId) {
    const { data: client } = await admin.from("clients").select("id")
      .eq("id", clientId).eq("organization_id", organizationId).maybeSingle();
    if (!client) {
      await admin.from("organization_members").delete().eq("organization_id", organizationId).eq("user_id", invitedUserId);
      await admin.auth.admin.deleteUser(invitedUserId);
      res.status(400).json({ error: "CLIENT_NOT_FOUND_IN_ORGANIZATION" });
      return;
    }
    const { error: clientUserError } = await admin.from("client_users").insert({
      client_id: clientId, user_id: invitedUserId, access_role: "owner",
    });
    if (clientUserError) {
      await admin.from("organization_members").delete().eq("organization_id", organizationId).eq("user_id", invitedUserId);
      await admin.auth.admin.deleteUser(invitedUserId);
      res.status(500).json({ error: "CLIENT_ACCESS_CREATION_FAILED" });
      return;
    }
  }

  await admin.from("audit_logs").insert({
    organization_id: organizationId, actor_user_id: actor.id,
    action: "organization.user_invited", entity_type: "user", entity_id: invitedUserId,
    metadata: { role, email },
  });

  res.status(201).json({ invited: true, userId: invitedUserId, role });
});

export default router;
