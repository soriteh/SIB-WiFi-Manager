import { Router, Request, Response } from "express";
import express from "express";
import { verifyMonerailsSignature, processMonerailsWebhook } from "../services/monerails.js";

const router = Router();
router.post("/monerails", express.raw({ type: "application/json", limit: "1mb" }), async (req: Request, res: Response) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signature = req.header("Monerail-Signature") ?? "";
  const eventId = req.header("Monerail-Event-Id") ?? "";
  const eventType = req.header("Monerail-Event-Type") ?? "";
  const secret = process.env.MONERAIL_WEBHOOK_SECRET ?? "";
  if (!rawBody.length || !verifyMonerailsSignature(rawBody, signature, secret)) {
    res.status(400).json({ error: "INVALID_WEBHOOK_SIGNATURE" });
    return;
  }
  try {
    const result = await processMonerailsWebhook(rawBody, { signature, eventId, eventType });
    res.status(200).json({ received: true, result });
  } catch {
    // A 5xx asks Monerails to retry. Never disclose secrets or provider payloads.
    res.status(503).json({ error: "WEBHOOK_PROCESSING_FAILED" });
  }
});
export default router;
