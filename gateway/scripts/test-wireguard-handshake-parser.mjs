import assert from "node:assert/strict";
import { parseWireGuardHandshakeDump } from "../src/wireguard-handshake.js";

const dump = [
  "private-key\tpublic-key\tlisten-port\tfwmark",
  "peer-a\t(none)\t(endpoint)\tallowed-ips\t10.80.0.2/32,10.80.0.3/32\t1735780000\t0\t0\t0",
  "peer-b\t(none)\t(endpoint)\tallowed-ips\t10.80.0.2/32\t1735780005\t0\t0\t0",
  "peer-c\t(none)\t(endpoint)\tallowed-ips\t10.80.0.255/32\t1735780010\t0\t0\t0",
  "peer-d\t(none)\t(endpoint)\tallowed-ips\t10.80.0.4/32\t0\t0\t0\t0"
].join("\n");

const result = parseWireGuardHandshakeDump(dump);
assert.equal(result.get("10.80.0.2"), 1735780005);
assert.equal(result.get("10.80.0.3"), 1735780000);
assert.equal(result.has("10.80.0.255"), false);
assert.equal(result.has("10.80.0.4"), false);
console.log("WireGuard handshake dump parser tests passed.");
