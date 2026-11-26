import { requireUser, json, siteUrl } from "@/server/auth";
import { supabaseAdmin } from "@/server/supabaseAdmin";
import { billingConfigured, priceIds, stripeApi } from "@/server/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { tier: "basic" | "pro" | "elite" } -> { url } of a Stripe Checkout page. */
export async function POST(request: Request): Promise<Response> {
  if (!billingConfigured()) return json(503, { error: "billing_not_configured" });

  const user = await requireUser(request);
  if (!user) return json(401, { error: "unauthorized" });

  const body = (await request.json().catch(() => null)) as { tier?: string } | null;
  const tier = body?.tier;
  if (tier !== "basic" && tier !== "pro" && tier !== "elite") return json(400, { error: "invalid_tier" });
  if (user.stripeSubscriptionId && user.paidTier !== "free") return json(409, { error: "already_subscribed_use_portal" });

  try {
    let customer = user.stripeCustomerId;
    if (!customer) {
      const created = await stripeApi<{ id: string }>("customers", {
        email: user.email,
        "metadata[user_id]": user.id,
      });
      customer = created.id;
      await supabaseAdmin().from("profiles").update({ stripe_customer_id: customer }).eq("id", user.id);
    }

    const origin = siteUrl(request);
    const session = await stripeApi<{ url: string }>("checkout/sessions", {
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      "line_items[0][price]": priceIds()[tier] as string,
      "line_items[0][quantity]": "1",
      "subscription_data[metadata][user_id]": user.id,
      allow_promotion_codes: "true",
      success_url: `${origin}/dashboard?upgraded=1`,
      cancel_url: `${origin}/pricing`,
    });
    return json(200, { url: session.url });
  } catch (e) {
    console.error("[billing] checkout failed:", e);
    return json(502, { error: "checkout_failed" });
  }
}
