// HMAC-SHA256 signing shared by outbound webhooks and inbound HTTP endpoints.
// Signature = hex(HMAC(secret, `${timestamp}.${payload}`)), sent as
//   X-LendLoop-Timestamp: <unix seconds>
//   X-LendLoop-Signature: v1=<hex>
// Requests older than 5 minutes are rejected to limit replay.

const MAX_SKEW_SECONDS = 300;
const enc = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signHeaders(secret: string, payload: string): Promise<Record<string, string>> {
  const ts = Math.floor(Date.now() / 1000).toString();
  return {
    "X-LendLoop-Timestamp": ts,
    "X-LendLoop-Signature": `v1=${await hmacHex(secret, `${ts}.${payload}`)}`,
  };
}

/** payload is the raw request body for POST, or "METHOD /path" for GET. */
export async function verify(req: Request, secret: string | undefined, payload: string): Promise<boolean> {
  if (!secret) return false;
  const ts = req.headers.get("X-LendLoop-Timestamp") ?? "";
  const sig = (req.headers.get("X-LendLoop-Signature") ?? "").replace(/^v1=/, "");
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!ts || !Number.isFinite(age) || age > MAX_SKEW_SECONDS) return false;
  return timingSafeEqual(sig, await hmacHex(secret, `${ts}.${payload}`));
}
