import { createHmac, timingSafeEqual } from "node:crypto";
import type { Tier } from "../lib/tiers";

/**
 * Minimal Stripe client: plain fetch plus webhook signature verification.
 * No SDK, so there is nothing extra to install or keep up to date.
 */

export const STRIPE_TOLERANCE_SECONDS = 300;

/** Verifies a `Stripe-Signature` header (t=...,v1=...) against the raw body. */
export function verifyStripeSignature(opts: {
  payload: string;
  header: string | null;
  secret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}): { ok: true } | { ok: false; reason: string } {
  const { payload, header, secret, nowMs = Date.now(), toleranceSeconds = STRIPE_TOLERANCE_SECONDS } = opts;
  if (!header) return { ok: false, reason: "missing_header" };

  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=");
    if (k === "t") timestamp = v ?? "";
    else if (k === "v1" && v) signatures.push(v);
  }
  if (!/^\d+$/.test(timestamp) || signatures.length === 0) return { ok: false, reason: "malformed_header" };
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > toleranceSeconds) return { ok: false, reason: "stale_timestamp" };

  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest();
  const match = signatures.some((sig) => {
    if (!/^[0-9a-f]{64}$/i.test(sig)) return false;
    const given = Buffer.from(sig, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return match ? { ok: true } : { ok: false, reason: "bad_signature" };
}

type PaidTier = Exclude<Tier, "free">;

export function priceIds(env: NodeJS.ProcessEnv = process.env): Record<PaidTier, string | undefined> {
  return { basic: env.STRIPE_PRICE_BASIC, pro: env.STRIPE_PRICE_PRO, elite: env.STRIPE_PRICE_ELITE };
}

export function tierForPrice(priceId: string | undefined, env: NodeJS.ProcessEnv = process.env): PaidTier | null {
  if (!priceId) return null;
  const ids = priceIds(env);
  return (Object.keys(ids) as PaidTier[]).find((t) => ids[t] === priceId) ?? null;
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data: { price?: { id: string }; current_period_end?: number }[] };
}

export interface SubscriptionState {
  tier: Tier;
  status: string;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

/** Statuses that keep paid access. past_due keeps it while Stripe retries the card. */
const ENTITLED = new Set(["active", "trialing", "past_due"]);

export function stateFromSubscription(sub: StripeSubscription, env: NodeJS.ProcessEnv = process.env): SubscriptionState {
  const item = sub.items?.data?.[0];
  const paid = tierForPrice(item?.price?.id, env);
  const end = sub.current_period_end ?? item?.current_period_end;
  return {
    tier: paid && ENTITLED.has(sub.status) ? paid : "free",
    status: sub.status,
    periodEnd: end ? new Date(end * 1000).toISOString() : null,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
  };
}

/** Calls the Stripe REST API with a form-encoded body (Stripe's format). */
export async function stripeApi<T>(path: string, params: Record<string, string> = {}, method = "POST"): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: method === "GET" ? undefined : new URLSearchParams(params).toString(),
  });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe error ${res.status}`);
  return body;
}

export function billingConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const ids = priceIds(env);
  return Boolean(env.STRIPE_SECRET_KEY && ids.basic && ids.pro && ids.elite);
}
