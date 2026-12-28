import { Router } from "express";
import { requireAuth } from "../middleware/require-auth.js";

const router = Router();

router.get("/me", requireAuth, async (req, res) => {
  const client = req.supabaseUserClient!;
  const user = req.authUser!;

  const [{ data: profile, error: profileError }, { data: memberships, error: membershipError }] = await Promise.all([
    client.from("profiles").select("id, full_name, phone, preferred_language").eq("id", user.id).maybeSingle(),
    client.from("organization_members").select("organization_id, role, is_active").eq("user_id", user.id).eq("is_active", true),
  ]);

  if (profileError || membershipError) {
    res.status(500).json({ error: "ACCOUNT_LOOKUP_FAILED" });
    return;
  }

  res.json({
    user: { id: user.id, email: user.email },
    profile,
    memberships: memberships ?? [],
  });
});

router.get("/clients", requireAuth, async (req, res) => {
  const client = req.supabaseUserClient!;
  const { data, error } = await client
    .from("clients")
    .select("id, organization_id, assigned_technician_id, name, phone, email, address, status, created_at")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    res.status(403).json({ error: "CLIENTS_UNAVAILABLE", message: error.message });
    return;
  }
  res.json({ data: data ?? [] });
});

router.get("/sites", requireAuth, async (req, res) => {
  const client = req.supabaseUserClient!;
  const { data, error } = await client
    .from("sites")
    .select("id, organization_id, client_id, name, address, status, created_at")
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) {
    res.status(403).json({ error: "SITES_UNAVAILABLE", message: error.message });
    return;
  }
  res.json({ data: data ?? [] });
});

router.get("/routers", requireAuth, async (req, res) => {
  const client = req.supabaseUserClient!;
  const { data, error } = await client
    .from("routers")
    .select("id, organization_id, client_id, site_id, display_name, model, subscription_status, tunnel_status, hotspot_status, registered_at")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    res.status(403).json({ error: "ROUTERS_UNAVAILABLE", message: error.message });
    return;
  }
  res.json({ data: data ?? [] });
});

export default router;
