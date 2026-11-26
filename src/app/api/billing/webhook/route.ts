import { json } from "@/server/auth";
import { supabaseAdmin } from "@/server/supabaseAdmin";
import { stateFromSubscription, stripeApi, verifyStripeSignature, type StripeSubscription } from "@/server/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

async function applySubscription(sub: StripeSubscription): Promise<void> {
  const admin = supabaseAdmin();
  const state = stateFromSubscription(sub);

  let userId = sub.metadata?.user_id ?? null;
  if (!userId) {
    const { data } = await admin.from("profiles").select("id").eq("stripe_customer_id", sub.customer).maybeSingle();
    userId = data?.id ?? null;
  }
  if (!userId) throw new Error(`no user for subscription ${sub.id}`);

  const ended = state.tier === "free";
  const { error } = await admin
    .from("profiles")
    .update({
      tier: state.tier,
      stripe_customer_id: sub.customer,
      stripe_subscription_id: ended ? null : sub.id,
      subscription_status: state.status,
      current_period_end: state.periodEnd,
      cancel_at_period_end: state.cancelAtPeriodEnd,
    })
    .eq("id", userId);
  if (error) throw new Error(error.message);
}

/** POST /api/billing/webhook — Stripe -> site. Verified by signature, idempotent by event id. */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json(503, { error: "webhook_not_configured" });

  const raw = await request.text();
  const check = verifyStripeSignature({ payload: raw, header: request.headers.get("stripe-signature"), secret });
  if (!check.ok) return json(400, { error: check.reason });

  const event = JSON.parse(raw) as StripeEvent;
  const admin = supabaseAdmin();

  const { error: dup } = await admin.from("stripe_events").insert({ id: event.id, type: event.type });
  if (dup) {
    if (dup.code === "23505" || /duplicate key/i.test(dup.message)) return json(200, { ok: true, duplicate: true });
    return json(500, { error: "event_log_failed" });
  }

  try {
    const obj = event.data.object;
    if (event.type.startsWith("customer.subscription.")) {
      await applySubscription(obj as unknown as StripeSubscription);
    } else if (event.type === "checkout.session.completed" && obj.mode === "subscription" && typeof obj.subscription === "string") {
      // The subscription events normally arrive too; fetching here makes the upgrade instant.
      const sub = await stripeApi<StripeSubscription>(`subscriptions/${obj.subscription}`, {}, "GET");
      if (!sub.metadata?.user_id && typeof obj.client_reference_id === "string") {
        sub.metadata = { ...sub.metadata, user_id: obj.client_reference_id };
      }
      await applySubscription(sub);
    }
    return json(200, { ok: true });
  } catch (e) {
    // Forget the event so Stripe's retry is processed instead of skipped.
    await admin.from("stripe_events").delete().eq("id", event.id);
    console.error("[stripe] webhook failed:", event.type, e);
    return json(500, { error: "processing_failed" });
  }
}
