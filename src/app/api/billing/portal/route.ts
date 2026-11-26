import { requireUser, json, siteUrl } from "@/server/auth";
import { billingConfigured, stripeApi } from "@/server/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST -> { url } of the Stripe customer portal (change plan, cancel, update card). */
export async function POST(request: Request): Promise<Response> {
  if (!billingConfigured()) return json(503, { error: "billing_not_configured" });

  const user = await requireUser(request);
  if (!user) return json(401, { error: "unauthorized" });
  if (!user.stripeCustomerId) return json(404, { error: "no_billing_account" });

  try {
    const session = await stripeApi<{ url: string }>("billing_portal/sessions", {
      customer: user.stripeCustomerId,
      return_url: `${siteUrl(request)}/profile`,
    });
    return json(200, { url: session.url });
  } catch (e) {
    console.error("[billing] portal failed:", e);
    return json(502, { error: "portal_failed" });
  }
}
