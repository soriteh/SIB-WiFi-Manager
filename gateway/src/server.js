import express from "express";
import helmet from "helmet";
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "8kb", strict: true }));

const port = Number(process.env.PORT || 4100);
const token = process.env.GATEWAY_TOKEN || "";
if (Buffer.byteLength(token) < 32) {
  throw new Error("GATEWAY_TOKEN must contain at least 32 bytes");
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isPrivateIPv4(host) {
  if (isIP(host) !== 4) return false;
  const octets = host.split(".").map(Number);
  return octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

function loadInventory() {
  let parsed;
  try {
    parsed = JSON.parse(process.env.ROUTER_INVENTORY_JSON || "[]");
  } catch {
    throw new Error("ROUTER_INVENTORY_JSON must be valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("Router inventory must be an array");
  const map = new Map();
  for (const item of parsed) {
    if (!item || typeof item.routerId !== "string" || map.has(item.routerId)) {
      throw new Error("Invalid or duplicate router inventory ID");
    }
    const url = new URL(item.url);
    if (url.protocol !== "https:" || !isPrivateIPv4(url.hostname) ||
        url.username || url.password || url.search || url.hash) {
      throw new Error("Each router URL must be HTTPS on a private WireGuard IPv4 address");
    }
    if (typeof item.username !== "string" || typeof item.password !== "string" ||
        !item.username || !item.password) {
      throw new Error("Router credentials are missing");
    }
    map.set(item.routerId, { url: url.origin, username: item.username, password: item.password });
  }
  return map;
}

const inventory = loadInventory();

// Process-local guardrail. Production deployments should also enforce limits
// at the private reverse proxy/firewall layer.
const requestWindows = new Map();
function withinRateLimit(key, limit = 60, windowMs = 60_000) {
  const now = Date.now();
  const current = requestWindows.get(key);
  if (!current || now - current.startedAt >= windowMs) {
    // Bound memory use if the gateway receives many distinct source IPs.
    if (!current && requestWindows.size >= 10_000) return false;
    requestWindows.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of requestWindows) {
    if (now - value.startedAt > 120_000) requestWindows.delete(key);
  }
}, 60_000).unref();

app.get("/health", (_req, res) => {
  res.status(200).json({ service: "sib-routeros-gateway", status: "ok" });
});

app.post("/v1/routeros/read", async (req, res) => {
  const supplied = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!supplied || !safeEqual(supplied, token)) {
    return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
  }

  const { routerId, operation } = req.body || {};
  if (typeof routerId !== "string" || !["hotspot.overview", "system.identity", "network.overview", "installation.preflight"].includes(operation)) {
    return res.status(400).json({ ok: false, error: "OPERATION_NOT_ALLOWED" });
  }
  const clientKey = req.ip || "unknown";
  if (!withinRateLimit(`client:${clientKey}`, 120) ||
      !withinRateLimit(`router:${routerId}`, 60)) {
    return res.status(429).json({ ok: false, error: "RATE_LIMITED" });
  }

  const router = inventory.get(routerId);
  if (!router) return res.status(404).json({ ok: false, error: "ROUTER_NOT_PROVISIONED" });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const auth = Buffer.from(`${router.username}:${router.password}`).toString("base64");
    const read = async (path) => {
      const response = await fetch(`${router.url}/rest/${path}`, {
        headers: { authorization: `Basic ${auth}`, accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) throw new Error("ROUTEROS_READ_FAILED");
      const data = await response.json();
      return Array.isArray(data) ? data : [];
    };

    if (operation === "network.overview") {
      const [interfacesRaw, addressesRaw, routesRaw] = await Promise.all([
        read("interface"),
        read("ip/address"),
        read("ip/route")
      ]);
      return res.json({
        ok: true, routerId, operation,
        data: { network: {
          interfaces: interfacesRaw.map(x => ({
            name: x.name ?? null, type: x.type ?? null,
            running: x.running === "true" || x.running === true,
            disabled: x.disabled === "true" || x.disabled === true,
            mtu: x.mtu ?? null, speed: x.speed ?? x["rate"] ?? null, macAddress: x["mac-address"] ?? null,
            rxByte: x["rx-byte"] ?? null, txByte: x["tx-byte"] ?? null,
            rxPacket: x["rx-packet"] ?? null, txPacket: x["tx-packet"] ?? null
          })),
          addresses: addressesRaw.map(x => ({
            address: x.address ?? null, interface: x.interface ?? null,
            network: x.network ?? null, disabled: x.disabled === "true" || x.disabled === true
          })),
          routes: routesRaw.filter(x => x.active === "true" || x.active === true).slice(0, 50).map(x => ({
            dstAddress: x["dst-address"] ?? null, gateway: x.gateway ?? null,
            distance: x.distance ?? null, routingTable: x["routing-table"] ?? null
          }))
        }}
      });
    }

    if (operation === "installation.preflight") {
      const [identityRaw, resourceRaw, boardRaw, interfacesRaw, addressesRaw, routesRaw] = await Promise.all([
        read("system/identity"), read("system/resource"), read("system/routerboard"),
        read("interface"), read("ip/address"), read("ip/route")
      ]);
      const identity = identityRaw[0] || {};
      const resource = resourceRaw[0] || {};
      const board = boardRaw[0] || {};
      return res.json({
        ok: true, routerId, operation,
        data: { system: {
          identity: identity.name ?? null,
          boardName: board["model"] ?? board["board-name"] ?? null,
          version: resource.version ?? null,
          architecture: resource["architecture-name"] ?? null,
          serialNumber: board["serial-number"] ?? null
        }, network: {
          interfaces: interfacesRaw.slice(0, 100).map(x => ({
            name: x.name ?? null, type: x.type ?? null,
            running: x.running === "true" || x.running === true,
            disabled: x.disabled === "true" || x.disabled === true,
            mtu: x.mtu ?? null, macAddress: x["mac-address"] ?? null
          })),
          addresses: addressesRaw.slice(0, 200).map(x => ({
            address: x.address ?? null, interface: x.interface ?? null,
            network: x.network ?? null, disabled: x.disabled === "true" || x.disabled === true
          })),
          routes: routesRaw.filter(x => x.active === "true" || x.active === true).slice(0, 50).map(x => ({
            dstAddress: x["dst-address"] ?? null, gateway: x.gateway ?? null,
            distance: x.distance ?? null, routingTable: x["routing-table"] ?? null
          }))
        }}
      });
    }

    if (operation === "system.identity") {
      const [identityRaw, resourceRaw, boardRaw] = await Promise.all([
        read("system/identity"),
        read("system/resource"),
        read("system/routerboard")
      ]);
      const identity = identityRaw[0] || {};
      const resource = resourceRaw[0] || {};
      const board = boardRaw[0] || {};
      return res.json({
        ok: true, routerId, operation,
        data: { system: {
          identity: identity.name ?? null,
          boardName: board["model"] ?? board["board-name"] ?? null,
          version: resource.version ?? null,
          architecture: resource["architecture-name"] ?? null,
          uptime: resource.uptime ?? null,
          cpuLoad: resource["cpu-load"] ?? null,
          freeMemory: resource["free-memory"] ?? null,
          totalMemory: resource["total-memory"] ?? null,
          serialNumber: board["serial-number"] ?? null
        }}
      });
    }

    const [profilesRaw, usersRaw, activeRaw] = await Promise.all([
      read("ip/hotspot/profile"),
      read("ip/hotspot/user"),
      read("ip/hotspot/active")
    ]);

    const profiles = profilesRaw.map(x => ({
      name: x.name ?? null,
      rateLimit: x["rate-limit"] ?? null,
      sessionTimeout: x["session-timeout"] ?? null,
      sharedUsers: x["shared-users"] ?? null
    }));
    const users = usersRaw.map(x => ({
      name: x.name ?? null,
      profile: x.profile ?? null,
      disabled: x.disabled === "true" || x.disabled === true,
      comment: x.comment ?? null
    }));
    const activeSessions = activeRaw.map(x => ({
      user: x.user ?? null,
      address: x.address ?? null,
      macAddress: x["mac-address"] ?? null,
      uptime: x.uptime ?? null,
      bytesIn: x["bytes-in"] ?? null,
      bytesOut: x["bytes-out"] ?? null
    }));

    return res.json({
      ok: true,
      routerId,
      operation,
      data: { profiles, users, activeSessions }
    });
  } catch {
    return res.status(502).json({ ok: false, error: "ROUTEROS_UNAVAILABLE" });
  } finally {
    clearTimeout(timeout);
  }
});


app.get("/v1/tunnel/artifacts/:routerId", async (req, res) => {
  const supplied = (req.get("authorization") || "").replace(/^Bearer\\s+/i, "");
  if (!supplied || !safeEqual(supplied, token)) {
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  const routerId = req.params.routerId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(routerId)) {
    return res.status(400).json({ error: "INVALID_ROUTER_ID" });
  }
  if (!withinRateLimit(`artifact:${routerId}`, 10, 60_000)) {
    return res.status(429).json({ error: "RATE_LIMITED" });
  }
  const slug = `r-${routerId.toLowerCase().replace(/[^a-f0-9-]/g, "").replace(/-/g, "").slice(0, 32)}`;
  const artifactPath = path.join(process.env.WG_ROUTEROS_OUTPUT_DIR || "/var/lib/sib-wifi-manager/routeros", `${slug}.rsc`);
  try {
    const info = await stat(artifactPath);
    if (!info.isFile() || info.size < 1 || info.size > 128 * 1024) {
      return res.status(404).json({ error: "ARTIFACT_NOT_AVAILABLE" });
    }
    const content = await readFile(artifactPath, "utf8");
    res.set({
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="${slug}.rsc"`,
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff"
    });
    return res.status(200).send(content);
  } catch {
    return res.status(404).json({ error: "ARTIFACT_NOT_AVAILABLE" });
  }
});

app.use((_req, res) => res.status(404).json({ error: "NOT_FOUND" }));
app.listen(port, "0.0.0.0", () => {
  console.log(`SIB RouterOS Gateway listening on ${port}`);
});
