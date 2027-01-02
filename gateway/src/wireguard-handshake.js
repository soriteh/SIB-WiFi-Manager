const RESERVED_ADDRESS = /^10\.80\.0\.(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-4])$/;

export function parseWireGuardHandshakeDump(dump) {
  const handshakes = new Map();
  const lines = String(dump || "").trim().split("\n");
  for (const line of lines.slice(1)) {
    const fields = line.split("\t");
    if (fields.length < 6) continue;
    const epoch = Number(fields[4]);
    if (!Number.isSafeInteger(epoch) || epoch <= 0) continue;
    for (const cidr of fields[3].split(",")) {
      const address = cidr.trim().split("/")[0];
      if (!RESERVED_ADDRESS.test(address)) continue;
      handshakes.set(address, Math.max(handshakes.get(address) || 0, epoch));
    }
  }
  return handshakes;
}
