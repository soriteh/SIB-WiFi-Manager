import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import accountRouter from "./routes/account.js";
import inviteRouter from "./routes/invites.js";
import workspaceRouter from "./routes/workspaces.js";
import ticketRouter from "./routes/tickets.js";
import routerosRouter from "./routes/routeros.js";
import internalJobsRouter from "./routes/internal-jobs.js";
import onlineSalesRouter from "./routes/online-sales.js";
import ticketDeliveryRouter from "./routes/ticket-delivery.js";
import monerailsWebhookRouter from "./routes/monerails-webhooks.js";
import chapChapPayWebhookRouter from "./routes/chap-chap-pay-webhooks.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use((helmet as unknown as () => import("express").RequestHandler)());
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? false }));
// Mount signed raw-body webhooks before express.json; signature checks require exact bytes.
app.use("/webhooks", monerailsWebhookRouter);
app.use("/webhooks", chapChapPayWebhookRouter);
// Vercel catch-all functions are mounted below /api.
app.use("/api/webhooks", monerailsWebhookRouter);
app.use("/api/webhooks", chapChapPayWebhookRouter);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.status(200).json({ service: "sib-wifi-manager-api", status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/v1", accountRouter);
app.use("/api/v1", inviteRouter);
app.use("/api/v1", workspaceRouter);
app.use("/api/v1", ticketRouter);
app.use("/api/v1", routerosRouter);
app.use("/api/v1", onlineSalesRouter);
app.use("/api/v1", ticketDeliveryRouter);
app.use("/internal/jobs", internalJobsRouter);
app.use("/api/internal/jobs", internalJobsRouter);
app.get("/api/health", (_req, res) => {
  res.status(200).json({ service: "sib-wifi-manager-api", status: "ok", timestamp: new Date().toISOString() });
});
app.use((_req, res) => res.status(404).json({ error: "NOT_FOUND" }));

export default app;

// Vercel invokes the exported Express app as a serverless function.
if (process.env.VERCEL !== "1") {
  app.listen(port, () => {
    console.log(`SIB WiFi Manager API listening on port ${port}`);
  });
}
