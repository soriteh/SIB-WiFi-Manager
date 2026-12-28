import type { NextFunction, Request, Response } from "express";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!supabaseUrl || !supabasePublishableKey) {
    res.status(503).json({ error: "AUTH_NOT_CONFIGURED", message: "Supabase Auth is not configured on the API." });
    return;
  }

  const authorization = req.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }

  const userClient = createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) {
    res.status(401).json({ error: "INVALID_SESSION" });
    return;
  }

  req.authUser = data.user;
  req.supabaseUserClient = userClient;
  next();
}
