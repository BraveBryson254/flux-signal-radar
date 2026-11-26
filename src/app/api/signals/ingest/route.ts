import { verifySignature } from "@/server/ingestAuth";
import { parseIngest } from "@/server/signalPayload";
import { supabaseAdmin } from "@/server/supabaseAdmin";

/**
 * POST /api/signals/ingest — the QORETRADE engine's webhook.
 *
 * Authenticated with an HMAC (see server/ingestAuth.ts), validated, then
 * written through the ingest_signal / apply_signal_event SQL functions so
 * retries are idempotent. Contract: docs/SIGNAL_INGEST.md
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 32 * 1024;

function reply(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Reads the body as text, refusing to buffer more than MAX_BODY_BYTES. */
async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.INGEST_HMAC_SECRET;
  if (!secret || secret.length < 32) {
    console.error("[ingest] INGEST_HMAC_SECRET is missing or shorter than 32 characters");
    return reply(503, { ok: false, error: "ingest_not_configured" });
  }

  const raw = await readCapped(request);
  if (raw === null) return reply(413, { ok: false, error: "payload_too_large" });

  const auth = verifySignature({
    secret,
    timestamp: request.headers.get("x-flux-timestamp"),
    signature: request.headers.get("x-flux-signature"),
    rawBody: raw,
  });
  // One generic answer for every auth failure; the reason is only logged.
  if (!auth.ok) {
    console.warn(`[ingest] rejected: ${auth.reason}`);
    return reply(401, { ok: false, error: "unauthorized" });
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return reply(400, { ok: false, error: "invalid_json" });
  }

  const parsed = parseIngest(json);
  if (!parsed.ok) return reply(422, { ok: false, error: "invalid_payload", details: parsed.errors });

  const p = parsed.value;
  const db = supabaseAdmin();

  if (p.type === "signal") {
    const { data, error } = await db.rpc("ingest_signal", { p });
    if (error) {
      console.error(`[ingest] ingest_signal failed: ${error.code ?? "?"} ${error.message}`);
      return reply(500, { ok: false, error: "database_error" });
    }
    const result = data as { created: boolean; id: string };
    return reply(200, { ok: true, created: result.created, duplicate: !result.created, id: result.id });
  }

  const { data, error } = await db.rpc("apply_signal_event", {
    p_engine_id: p.engine_id,
    p_event: p.event,
    p_event_id: p.event_id,
    p_price: p.price ?? null,
    p_r: p.r ?? null,
    p_note: p.note ?? null,
    p_occurred_at: p.occurred_at ?? null,
  });
  if (error) {
    console.error(`[ingest] apply_signal_event failed: ${error.code ?? "?"} ${error.message}`);
    return reply(500, { ok: false, error: "database_error" });
  }
  const result = data as { applied: boolean; reason?: string; status?: string };
  if (result.reason === "unknown_signal") {
    return reply(404, { ok: false, error: "unknown_signal", hint: "send the signal before its events" });
  }
  return reply(200, { ok: true, applied: result.applied, duplicate: result.reason === "duplicate", status: result.status });
}
