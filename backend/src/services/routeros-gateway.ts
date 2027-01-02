export type RouterOsOperation = "hotspot.overview" | "system.identity" | "network.overview" | "installation.preflight";

export interface RouterOsGatewayResult {
  ok: boolean;
  routerId: string;
  operation: RouterOsOperation;
  data?: {
    profiles?: unknown[];
    users?: unknown[];
    activeSessions?: unknown[];
    system?: { identity?: string | null; boardName?: string | null; version?: string | null; architecture?: string | null; uptime?: string | null; cpuLoad?: string | null; freeMemory?: string | null; totalMemory?: string | null; serialNumber?: string | null };
    network?: { interfaces?: unknown[]; addresses?: unknown[]; routes?: unknown[] };
  };
  error?: string;
}

export async function executeRouterOsRead(
  routerId: string,
  operation: RouterOsOperation,
): Promise<RouterOsGatewayResult> {
  const baseUrl = process.env.ROUTEROS_GATEWAY_URL?.trim();
  const token = process.env.ROUTEROS_GATEWAY_TOKEN?.trim();

  if (!baseUrl || !token) {
    throw new Error("ROUTEROS_GATEWAY_NOT_CONFIGURED");
  }

  const url = new URL("/v1/routeros/read", baseUrl);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ routerId, operation }),
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    if (response.status === 404) throw new Error("ROUTEROS_GATEWAY_ROUTER_UNAVAILABLE");
    if (response.status === 401 || response.status === 403) throw new Error("ROUTEROS_GATEWAY_AUTH_FAILED");
    throw new Error("ROUTEROS_GATEWAY_REQUEST_FAILED");
  }

  const payload = await response.json() as RouterOsGatewayResult;
  if (!payload || payload.ok !== true || payload.routerId !== routerId || payload.operation !== operation) {
    throw new Error("ROUTEROS_GATEWAY_INVALID_RESPONSE");
  }
  return payload;
}

export async function fetchRouterOsArtifact(routerId: string): Promise<string> {
  const baseUrl = process.env.ROUTEROS_GATEWAY_URL?.trim();
  const token = process.env.ROUTEROS_GATEWAY_TOKEN?.trim();
  if (!baseUrl || !token) throw new Error("ROUTEROS_GATEWAY_NOT_CONFIGURED");

  const url = new URL(`/v1/tunnel/artifacts/${encodeURIComponent(routerId)}`, baseUrl);
  const response = await fetch(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "text/plain" },
    signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 404) throw new Error("ROUTEROS_ARTIFACT_NOT_AVAILABLE");
  if (response.status === 401 || response.status === 403) throw new Error("ROUTEROS_GATEWAY_AUTH_FAILED");
  if (!response.ok) throw new Error("ROUTEROS_ARTIFACT_FETCH_FAILED");
  const content = await response.text();
  if (!content || content.length > 128 * 1024 || !content.startsWith("# SIB WiFi Manager")) {
    throw new Error("ROUTEROS_ARTIFACT_INVALID");
  }
  return content;
}
