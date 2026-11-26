import { supabaseAdmin } from "./supabaseAdmin";
import { effectiveTier, type Tier } from "../lib/tiers";

export interface AuthedUser {
  id: string;
  email: string;
  tier: Tier;
  paidTier: Tier;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

/**
 * Identifies the caller of an API route from `Authorization: Bearer <access token>`.
 * The token is verified by Supabase Auth; the profile is then read with the
 * service role, so the tier always comes from the database, never the request.
 */
export async function requireUser(request: Request): Promise<AuthedUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;

  const admin = supabaseAdmin();
  const { data: auth, error } = await admin.auth.getUser(token);
  if (error || !auth.user) return null;

  const { data: p } = await admin
    .from("profiles")
    .select("id,email,tier,trial_ends_at,stripe_customer_id,stripe_subscription_id")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (!p) return null;

  return {
    id: p.id,
    email: p.email ?? auth.user.email ?? "",
    tier: effectiveTier(p.tier as Tier, p.trial_ends_at),
    paidTier: p.tier as Tier,
    stripeCustomerId: p.stripe_customer_id,
    stripeSubscriptionId: p.stripe_subscription_id,
  };
}

export function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Public origin of the site, for redirect URLs. */
export function siteUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  return configured || new URL(request.url).origin;
}
