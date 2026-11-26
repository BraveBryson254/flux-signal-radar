// Unit tests for the webhook's auth and validation.  Run: npm run test:ingest
import test from "node:test";
import assert from "node:assert/strict";
import { sign, verifySignature, MAX_SKEW_SECONDS } from "../src/server/ingestAuth.ts";
import { parseIngest } from "../src/server/signalPayload.ts";

const SECRET = "x".repeat(40);
const NOW = Date.UTC(2026, 10, 24, 12, 0, 0);
const ts = String(NOW / 1000);

test("accepts a correctly signed request", () => {
  const body = '{"a":1}';
  const r = verifySignature({ secret: SECRET, timestamp: ts, signature: sign(SECRET, ts, body), rawBody: body, nowMs: NOW });
  assert.equal(r.ok, true);
});

test("rejects tampered body, wrong secret, missing headers, bad formats", () => {
  const body = '{"a":1}';
  const sig = sign(SECRET, ts, body);
  const base = { secret: SECRET, timestamp: ts, signature: sig, rawBody: body, nowMs: NOW };
  assert.equal(verifySignature({ ...base, rawBody: '{"a":2}' }).ok, false);
  assert.equal(verifySignature({ ...base, secret: "y".repeat(40) }).ok, false);
  assert.equal(verifySignature({ ...base, signature: null }).ok, false);
  assert.equal(verifySignature({ ...base, timestamp: null }).ok, false);
  assert.equal(verifySignature({ ...base, signature: "zz" }).ok, false);
  assert.equal(verifySignature({ ...base, timestamp: "12345" }).ok, false);
  // signature covers the timestamp: reusing it with another timestamp fails
  const other = String(NOW / 1000 + 1);
  assert.equal(verifySignature({ ...base, timestamp: other }).ok, false);
});

test("rejects stale and future timestamps beyond the skew window", () => {
  const body = "{}";
  const old = String(NOW / 1000 - MAX_SKEW_SECONDS - 1);
  const fut = String(NOW / 1000 + MAX_SKEW_SECONDS + 1);
  for (const t of [old, fut]) {
    const r = verifySignature({ secret: SECRET, timestamp: t, signature: sign(SECRET, t, body), rawBody: body, nowMs: NOW });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "stale_timestamp");
  }
  const edge = String(NOW / 1000 - MAX_SKEW_SECONDS);
  assert.equal(verifySignature({ secret: SECRET, timestamp: edge, signature: sign(SECRET, edge, body), rawBody: body, nowMs: NOW }).ok, true);
});

const longSignal = (over = {}) => ({
  type: "signal", engine_id: "QT-XAUUSD-H1-20261124-1200", engine_version: "S36",
  instrument: "xauusd", asset_class: "metals", direction: "long", order_type: "limit",
  confluence: 84.4, session: "london", timeframe: "H1", strategies: ["ICT", "snr"],
  entry: 2412.4, stop: 2406.8, target: 2429.2, trend: [0.1, 0.2], meta: { grade: "A" },
  published_at: new Date(NOW - 60_000).toISOString(), ...over,
});

test("accepts a valid long signal and normalises it", () => {
  const r = parseIngest(longSignal(), NOW);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.instrument, "XAUUSD");
  assert.equal(r.value.confluence, 84);
  assert.deepEqual(r.value.strategies, ["ict", "snr"]);
  assert.equal(r.value.risk_reward, 3);
  assert.equal(r.value.min_tier, "basic");
});

test("accepts a valid short signal with TP2 and a matching R:R to TP2", () => {
  const r = parseIngest(longSignal({ direction: "short", entry: 1.085, stop: 1.087, target: 1.079, target2: 1.075, risk_reward: 5 }), NOW);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("rejects incoherent levels", () => {
  assert.equal(parseIngest(longSignal({ stop: 2420 }), NOW).ok, false);
  assert.equal(parseIngest(longSignal({ target: 2400 }), NOW).ok, false);
  assert.equal(parseIngest(longSignal({ direction: "short" }), NOW).ok, false);
  assert.equal(parseIngest(longSignal({ target2: 2420 }), NOW).ok, false);
});

test("rejects R:R that contradicts the levels", () => {
  const r = parseIngest(longSignal({ risk_reward: 9 }), NOW);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /risk_reward/);
});

test("rejects bad enums, ids, numbers, dates and oversize meta", () => {
  const bad = [
    { asset_class: "stocks" }, { session: "sydney" }, { timeframe: "H2" }, { min_tier: "vip" },
    { engine_id: "has space" }, { engine_id: "" }, { instrument: "X" }, { confluence: 101 },
    { confluence: "80" }, { entry: -1 }, { entry: Infinity }, { entry: null },
    { strategies: Array(13).fill("a") }, { strategies: ["Bad Id!"] }, { trend: Array(61).fill(1) },
    { published_at: "yesterday" }, { published_at: new Date(NOW + 3_600_000).toISOString() },
    { expires_at: new Date(NOW - 3_600_000).toISOString() },
    { meta: { blob: "x".repeat(5000) } }, { meta: [] },
  ];
  for (const over of bad) assert.equal(parseIngest(longSignal(over), NOW).ok, false, JSON.stringify(over).slice(0, 60));
  assert.equal(parseIngest(null, NOW).ok, false);
  assert.equal(parseIngest([], NOW).ok, false);
  assert.equal(parseIngest({ type: "other", engine_id: "a" }, NOW).ok, false);
});

test("ignores unknown extra fields instead of storing them", () => {
  const r = parseIngest(longSignal({ is_free_daily: true, status: "closed", id: "00000000-0000-0000-0000-000000000000" }), NOW);
  assert.equal(r.ok, true);
  assert.equal("is_free_daily" in r.value, false);
  assert.equal("status" in r.value, false);
  assert.equal("id" in r.value, false);
});

test("validates events", () => {
  const ev = (over = {}) => ({ type: "event", engine_id: "QT-1", event_id: "e1", event: "tp1", r: 1.5, price: 2420, ...over });
  assert.equal(parseIngest(ev(), NOW).ok, true);
  assert.equal(parseIngest(ev({ event: "published" }), NOW).ok, false);
  assert.equal(parseIngest(ev({ event: "nope" }), NOW).ok, false);
  assert.equal(parseIngest(ev({ event_id: "" }), NOW).ok, false);
  assert.equal(parseIngest(ev({ r: 99 }), NOW).ok, false);
  assert.equal(parseIngest(ev({ note: "x".repeat(281) }), NOW).ok, false);
  assert.equal(parseIngest(ev({ occurred_at: "soon" }), NOW).ok, false);
});
