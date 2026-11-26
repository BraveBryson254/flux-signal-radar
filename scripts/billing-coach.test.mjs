// Unit tests for Stripe signature checks, plan mapping and coach input handling.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyStripeSignature, stateFromSubscription, tierForPrice } from "../src/server/stripe.ts";
import { parseTurns, fallbackReply, COACH_DAILY_LIMIT } from "../src/server/coach.ts";

const SECRET = "whsec_test_secret";
const NOW = Date.UTC(2026, 10, 25, 12, 0, 0);
const t = String(NOW / 1000);
const sig = (payload, ts = t, secret = SECRET) => `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex")}`;
const ENV = { STRIPE_PRICE_BASIC: "price_b", STRIPE_PRICE_PRO: "price_p", STRIPE_PRICE_ELITE: "price_e" };

test("stripe: accepts a valid signature", () => {
  const body = '{"id":"evt_1"}';
  assert.equal(verifyStripeSignature({ payload: body, header: sig(body), secret: SECRET, nowMs: NOW }).ok, true);
});
test("stripe: rejects a tampered body", () => {
  const r = verifyStripeSignature({ payload: '{"id":"evt_2"}', header: sig('{"id":"evt_1"}'), secret: SECRET, nowMs: NOW });
  assert.deepEqual(r, { ok: false, reason: "bad_signature" });
});
test("stripe: rejects the wrong secret", () => {
  const body = "{}";
  assert.equal(verifyStripeSignature({ payload: body, header: sig(body, t, "other"), secret: SECRET, nowMs: NOW }).ok, false);
});
test("stripe: rejects old timestamps (replay)", () => {
  const body = "{}";
  const old = String(NOW / 1000 - 3600);
  assert.equal(verifyStripeSignature({ payload: body, header: sig(body, old), secret: SECRET, nowMs: NOW }).reason, "stale_timestamp");
});
test("stripe: rejects missing or malformed headers", () => {
  assert.equal(verifyStripeSignature({ payload: "{}", header: null, secret: SECRET, nowMs: NOW }).reason, "missing_header");
  assert.equal(verifyStripeSignature({ payload: "{}", header: "garbage", secret: SECRET, nowMs: NOW }).reason, "malformed_header");
});
test("stripe: accepts when one of several v1 signatures matches (secret rotation)", () => {
  const body = "{}";
  const good = sig(body).split("v1=")[1];
  assert.equal(verifyStripeSignature({ payload: body, header: `t=${t},v1=${"0".repeat(64)},v1=${good}`, secret: SECRET, nowMs: NOW }).ok, true);
});

test("plans: price id maps to a tier", () => {
  assert.equal(tierForPrice("price_p", ENV), "pro");
  assert.equal(tierForPrice("price_x", ENV), null);
  assert.equal(tierForPrice(undefined, ENV), null);
});
const sub = (status, price = "price_e", extra = {}) => ({ id: "sub_1", customer: "cus_1", status, items: { data: [{ price: { id: price }, current_period_end: 1800000000 }] }, ...extra });
test("plans: active subscription grants its tier and reads the period end from the item", () => {
  const s = stateFromSubscription(sub("active"), ENV);
  assert.equal(s.tier, "elite");
  assert.equal(s.periodEnd, new Date(1800000000 * 1000).toISOString());
});
test("plans: past_due keeps access, canceled and unpaid do not", () => {
  assert.equal(stateFromSubscription(sub("past_due", "price_b"), ENV).tier, "basic");
  assert.equal(stateFromSubscription(sub("canceled"), ENV).tier, "free");
  assert.equal(stateFromSubscription(sub("unpaid"), ENV).tier, "free");
});
test("plans: unknown price never grants a tier", () => {
  assert.equal(stateFromSubscription(sub("active", "price_unknown"), ENV).tier, "free");
});
test("plans: cancel_at_period_end is passed through", () => {
  assert.equal(stateFromSubscription(sub("active", "price_b", { cancel_at_period_end: true }), ENV).cancelAtPeriodEnd, true);
});

test("coach: parseTurns validates and trims", () => {
  assert.equal(parseTurns("hi"), null);
  assert.equal(parseTurns([]), null);
  assert.equal(parseTurns([{ role: "system", content: "x" }]), null);
  assert.equal(parseTurns([{ role: "user", content: "   " }]), null);
  assert.equal(parseTurns([{ role: "user", content: "a" }, { role: "assistant", content: "b" }]), null, "must end on a user turn");
  const long = parseTurns([{ role: "user", content: "x".repeat(5000) }]);
  assert.equal(long[0].content.length, 2000);
});
test("coach: history is capped and starts on a user turn", () => {
  const msgs = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
  msgs.push({ role: "user", content: "last" });
  const t = parseTurns(msgs);
  assert.ok(t.length <= 12);
  assert.equal(t[0].role, "user");
  assert.equal(t.at(-1).content, "last");
});
test("coach: fallback answers and limits are sane", () => {
  assert.match(fallbackReply("what is a fair value gap"), /imbalance/);
  assert.ok(fallbackReply("anything").length > 20);
  assert.ok(COACH_DAILY_LIMIT.free < COACH_DAILY_LIMIT.basic && COACH_DAILY_LIMIT.basic < COACH_DAILY_LIMIT.elite);
});
