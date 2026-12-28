import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuth } from "../middleware/require-auth.js";

const router = Router();
const schema = z.object({
  workspaceName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).optional().default(""),
});

router.post("/workspaces/bootstrap", requireAuth, async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_WORKSPACE_DETAILS" });
    return;
  }

  const secret = process.env.SUPABASE_SECRET_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  if (!secret || !supabaseUrl) {
    res.status(503).json({ error: "WORKSPACE_BOOTSTRAP_NOT_CONFIGURED" });
    return;
  }

  const admin = createClient(supabaseUrl, secret, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  const { data, error } = await admin.rpc("bootstrap_self_service_workspace", {
    target_user_id: req.authUser!.id,
    workspace_name: parsed.data.workspaceName,
    user_phone: parsed.data.phone || null,
  });

  if (error) {
    const known = error.message.includes("EMAIL_NOT_VERIFIED")
      ? "EMAIL_NOT_VERIFIED"
      : error.message.includes("INVALID_WORKSPACE_DETAILS")
        ? "INVALID_WORKSPACE_DETAILS"
        : "WORKSPACE_CREATION_FAILED";
    res.status(400).json({ error: known });
    return;
  }

  res.status(201).json({ created: true, organizationId: data });
});

export default router;
