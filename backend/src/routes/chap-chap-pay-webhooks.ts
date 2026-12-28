import { Router, Request, Response } from "express";
import express from "express";
import { verifyChapChapSignature, processChapChapWebhook } from "../services/chap-chap-pay.js";

const router = Router();
router.post("/chap-chap-pay", express.raw({ type: "application/json", limit: "1mb" }), async (req: Request, res: Response) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signature = req.header("CCP-HMAC-Signature") ?? "";
  const secret = process.env.CHAPCHAP_ENCRYPTION_PASSWORD ?? "";
  if (!rawBody.length || !verifyChapChapSignature(rawBody, signature, secret)) {
    res.status(400).json({ error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }
  try {
    const result = await processChapChapWebhook(rawBody);
    res.status(200).json({ received: true, result });
  } catch {
    res.status(503).json({ error: "WEBHOOK_PROCESSING_FAILED" });
  }
});
export default router;
