import { supabase } from "./supabaseClient";

/** fetch() to our own API routes with the signed-in user's access token attached. */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (data.session?.access_token) headers.set("Authorization", `Bearer ${data.session.access_token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(path, { ...init, headers });
}

/** Starts a Stripe Checkout for a tier and navigates to it. Returns an error message on failure. */
export async function startCheckout(tier: "basic" | "pro" | "elite"): Promise<string | null> {
  const res = await authedFetch("/api/billing/checkout", { method: "POST", body: JSON.stringify({ tier }) });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (res.ok && body.url) {
    window.location.assign(body.url);
    return null;
  }
  if (body.error === "billing_not_configured") return "Payments are not switched on yet. Contact support to upgrade.";
  if (body.error === "already_subscribed_use_portal") return "You already have a plan. Use Manage billing on your profile to change it.";
  return "Could not start checkout. Please try again.";
}

/** Opens the Stripe customer portal. Returns an error message on failure. */
export async function openBillingPortal(): Promise<string | null> {
  const res = await authedFetch("/api/billing/portal", { method: "POST" });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (res.ok && body.url) {
    window.location.assign(body.url);
    return null;
  }
  return body.error === "no_billing_account" ? "You have no paid plan yet." : "Could not open billing. Please try again.";
}
