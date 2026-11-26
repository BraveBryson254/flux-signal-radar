import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Request signing for the engine -> website webhook.
 *
 *   X-Flux-Timestamp: unix seconds (UTC)
 *   X-Flux-Signature: hex( HMAC-SHA256( secret, `${timestamp}.${rawBody}` ) )
 *
 * The timestamp is part of the signed message and must be within
 * MAX_SKEW_SECONDS of server time, so a captured request cannot be replayed
 * later. Replays inside the window are harmless: ingestion is idempotent.
 */

export const MAX_SKEW_SECONDS = 300;

export function sign(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export type AuthResult = { ok: true } | { ok: false; reason: string };

export function verifySignature(opts: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowMs?: number;
}): AuthResult {
  const { secret, timestamp, signature, rawBody, nowMs = Date.now() } = opts;
  if (!timestamp || !signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{10}$/.test(timestamp)) return { ok: false, reason: "bad_timestamp" };

  const skew = Math.abs(nowMs / 1000 - Number(timestamp));
  if (skew > MAX_SKEW_SECONDS) return { ok: false, reason: "stale_timestamp" };

  if (!/^[0-9a-f]{64}$/i.test(signature)) return { ok: false, reason: "bad_signature" };
  const expected = Buffer.from(sign(secret, timestamp, rawBody), "hex");
  const given = Buffer.from(signature, "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}
