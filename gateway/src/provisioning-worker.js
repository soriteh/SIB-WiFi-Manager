import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, access } from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);
const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const endpoint = process.env.WG_SERVER_ENDPOINT || "";
const workerId = process.env.WG_WORKER_ID || `sib-wg-worker-${process.pid}`;
const pollMs = Math.max(3000, Number(process.env.WG_WORKER_POLL_MS || 10000));
const keyDir = process.env.WG_KEY_DIR || "/etc/wireguard/sib-peer-keys";
const peerDir = process.env.WG_PEER_DIR || "/etc/wireguard/sib-peers";
const outputDir = process.env.WG_ROUTEROS_OUTPUT_DIR || "/var/lib/sib-wifi-manager/routeros";
const wgInterface = process.env.WG_INTERFACE || "wg0";
const scriptsDir = path.resolve(process.env.WG_SCRIPTS_DIR || new URL("../scripts", import.meta.url).pathname);

if (!/^https:\/\//.test(supabaseUrl) || serviceKey.length < 40) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
}
if (!/^[A-Za-z0-9.-]+:[0-9]{1,5}$/.test(endpoint)) {
  throw new Error("WG_SERVER_ENDPOINT must be a public hostname-or-ip:port");
}
if (!/^[a-zA-Z0-9-]{3,80}$/.test(workerId)) throw new Error("Invalid WG_WORKER_ID");

await mkdir(outputDir, { recursive: true, mode: 0o700 });

async function rpc(name, args) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
      accept: "application/json"
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`SUPABASE_RPC_${name.toUpperCase()}_${response.status}: ${body.slice(0, 300)}`);
  }
  return response.json();
}

function routerSlug(routerId) {
  return `r-${routerId.toLowerCase().replace(/[^a-f0-9-]/g, "").replace(/-/g, "").slice(0, 32)}`;
}

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

async function processJob(job) {
  const slug = routerSlug(job.router_id);
  const vpnIp = job.vpn_address;
  if (!vpnIp || !/^10\.80\.0\.(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$/.test(vpnIp)) {
    throw new Error("INVALID_RESERVED_VPN_ADDRESS");
  }
  const privateFile = path.join(keyDir, `${slug}.key`);
  const peerFile = path.join(peerDir, `${slug}.conf`);
  const provisionScript = path.join(scriptsDir, "provision-wireguard-peer.sh");
  const generateScript = path.join(scriptsDir, "generate-routeros-wireguard-rsc.sh");

  // Resume safely if the peer was created but the worker lost its lease before
  // recording completion. Never overwrite an existing private key or peer.
  const privateExists = await exists(privateFile);
  const peerExists = await exists(peerFile);
  if (privateExists !== peerExists) {
    throw new Error("PARTIAL_EXISTING_WIREGUARD_PEER_STATE");
  }
  if (!privateExists) {
    await execFileAsync("bash", [provisionScript, slug, vpnIp], {
      env: { ...process.env, WG_INTERFACE: wgInterface, WG_SERVER_ENDPOINT: endpoint, KEY_DIR: keyDir, PEER_DIR: peerDir },
      timeout: 30000,
      maxBuffer: 2048
    });
  }

  const outputFile = path.join(outputDir, `${slug}.rsc`);
  await execFileAsync("bash", [generateScript, slug, vpnIp, endpoint, outputFile], {
    env: { ...process.env, WG_INTERFACE: wgInterface, KEY_DIR: keyDir },
    timeout: 15000,
    maxBuffer: 2048
  });
  return { slug, outputFile };
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { stopping = true; });
}

console.log(`SIB WireGuard worker started: ${workerId}`);
while (!stopping) {
  try {
    const jobs = await rpc("claim_router_tunnel_provisioning_requests", {
      p_worker_id: workerId,
      p_limit: 3,
      p_lease_seconds: 180
    });
    for (const job of Array.isArray(jobs) ? jobs : []) {
      try {
        const result = await processJob(job);
        const finished = await rpc("finish_router_tunnel_provisioning_request", {
          p_request_id: job.request_id,
          p_worker_id: workerId,
          p_status: "peer_created",
          p_error_code: null
        });
        if (finished !== true) throw new Error("LEASE_LOST_BEFORE_COMPLETION");
        console.log(`Peer prepared for router ${job.router_id}; protected artifact: ${result.outputFile}`);
      } catch (error) {
        const code = String(error?.message || "PROVISIONING_FAILED")
          .toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 64) || "PROVISIONING_FAILED";
        try {
          await rpc("finish_router_tunnel_provisioning_request", {
            p_request_id: job.request_id,
            p_worker_id: workerId,
            p_status: "failed",
            p_error_code: code
          });
        } catch (finishError) {
          console.error(`Could not finalize request ${job.request_id}: ${finishError.message}`);
        }
        console.error(`Provisioning failed for router ${job.router_id}: ${code}`);
      }
    }

    // A peer is only marked connected after a recent handshake is observed
    // on the live WireGuard interface for its exact reserved /32 address.
    const candidates = await rpc("list_router_wireguard_handshake_candidates", {});
    if (Array.isArray(candidates) && candidates.length) {
      const { stdout } = await execFileAsync("wg", ["show", wgInterface, "dump"], {
        timeout: 10000,
        maxBuffer: 1024 * 1024
      });
      const handshakesByAddress = new Map();
      for (const line of stdout.trim().split("\\n").slice(1)) {
        const fields = line.split("\\t");
        if (fields.length < 6) continue;
        const allowed = fields[4].split(",").map(value => value.trim());
        const epoch = Number(fields[5]);
        if (!Number.isSafeInteger(epoch) || epoch <= 0) continue;
        for (const cidr of allowed) {
          const address = cidr.split("/")[0];
          if (/^10\\.80\\.0\\.(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$/.test(address)) {
            handshakesByAddress.set(address, Math.max(handshakesByAddress.get(address) || 0, epoch));
          }
        }
      }
      for (const candidate of candidates) {
        const epoch = handshakesByAddress.get(candidate.vpn_address);
        if (!epoch) continue;
        const confirmed = await rpc("record_router_wireguard_handshake", {
          p_request_id: candidate.request_id,
          p_handshake_epoch: epoch
        });
        if (confirmed === true) {
          console.log(`WireGuard handshake confirmed for router ${candidate.router_id}`);
        }
      }
    }
  } catch (error) {
    console.error(`Worker polling error: ${error.message}`);
  }
  if (!stopping) await new Promise(resolve => setTimeout(resolve, pollMs));
}
console.log("SIB WireGuard worker stopped.");
