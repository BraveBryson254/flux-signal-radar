// Sends a sample signal and its lifecycle events to a running site, signed the
// same way the EA must sign them.
//
//   INGEST_URL=http://localhost:3000/api/signals/ingest \
//   INGEST_HMAC_SECRET=<same value as the server> \
//   node scripts/ingest-smoke.mjs
//
// Safe to run repeatedly: ids are timestamped, and each call is also replayed
// once to prove the endpoint is idempotent.
import { createHmac } from "node:crypto";

const url = process.env.INGEST_URL ?? "http://localhost:3000/api/signals/ingest";
const secret = process.env.INGEST_HMAC_SECRET;
if (!secret) {
  console.error("Set INGEST_HMAC_SECRET to the value configured on the server.");
  process.exit(1);
}

async function post(payload) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-flux-timestamp": ts, "x-flux-signature": signature },
    body: raw,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const id = `SMOKE-${Date.now()}`;
const steps = [
  {
    type: "signal", engine_id: id, engine_version: "smoke", instrument: "XAUUSD", asset_class: "metals",
    direction: "long", order_type: "limit", confluence: 82, session: "london", timeframe: "H1",
    strategies: ["ict", "snr"], entry: 2412.4, stop: 2406.8, target: 2429.2, target2: 2440,
    trend: [0.3, 0.35, 0.4, 0.5, 0.6], meta: { source: "smoke-test" },
  },
  { type: "event", engine_id: id, event_id: "e-entry", event: "entry", price: 2412.4 },
  { type: "event", engine_id: id, event_id: "e-tp1", event: "tp1", price: 2429.2, r: 3 },
  { type: "event", engine_id: id, event_id: "e-closed", event: "closed", price: 2429.2, r: 3 },
];

let failed = false;
for (const step of steps) {
  const label = step.type === "signal" ? "signal" : `event:${step.event}`;
  const first = await post(step);
  const replay = await post(step);
  const ok = first.status === 200 && replay.status === 200 && replay.body?.duplicate === true;
  failed ||= !ok;
  console.log(`${ok ? "OK  " : "FAIL"} ${label.padEnd(14)} first=${first.status} ${JSON.stringify(first.body)}  replay=${replay.status} duplicate=${replay.body?.duplicate}`);
}
process.exit(failed ? 1 : 0);
