// Pure helpers for the installer. No prompts, no network: easy to unit test.
import { randomBytes } from "node:crypto";

export const REQUIRED_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "INGEST_HMAC_SECRET",
];

/** Keys that are pushed to Vercel. Local-only secrets (DATABASE_URL, tokens) are never sent. */
export const VERCEL_KEYS = [
  ...REQUIRED_KEYS,
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PRICE_BASIC",
  "STRIPE_PRICE_PRO",
  "STRIPE_PRICE_ELITE",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "NEXT_PUBLIC_COMPANY_NAME",
  "NEXT_PUBLIC_SUPPORT_EMAIL",
];

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

export function serializeEnv(values) {
  const groups = [
    ["Supabase (browser-safe URL and publishable key)", ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]],
    ["Server-only secrets. Never commit, never prefix with NEXT_PUBLIC_", ["SUPABASE_SERVICE_ROLE_KEY", "INGEST_HMAC_SECRET"]],
    ["Installer only (not sent to Vercel)", ["DATABASE_URL", "SUPABASE_ACCESS_TOKEN"]],
    ["Billing (optional)", ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_BASIC", "STRIPE_PRICE_PRO", "STRIPE_PRICE_ELITE"]],
    ["AI coach (optional)", ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"]],
    ["Branding (optional)", ["NEXT_PUBLIC_COMPANY_NAME", "NEXT_PUBLIC_SUPPORT_EMAIL"]],
  ];
  const known = new Set(groups.flatMap(([, keys]) => keys));
  const lines = ["# Written by `npm run setup`. This file is gitignored.", ""];
  for (const [title, keys] of groups) {
    const present = keys.filter((k) => values[k]);
    if (!present.length) continue;
    lines.push(`# ${title}`, ...present.map((k) => `${k}=${values[k]}`), "");
  }
  const extra = Object.keys(values).filter((k) => !known.has(k) && values[k]);
  if (extra.length) lines.push("# Other", ...extra.map((k) => `${k}=${values[k]}`), "");
  return lines.join("\n");
}

export function generateSecret(bytes = 32) {
  return randomBytes(bytes).toString("hex");
}

/** Returns { ok, value, problem }. */
export function checkSupabaseUrl(input) {
  const value = (input ?? "").trim().replace(/\/+$/, "");
  const m = /^https:\/\/([a-z0-9]{15,30})\.supabase\.co$/.exec(value);
  if (!m) return { ok: false, value, problem: "It should look like https://abcdefghijklmnop.supabase.co" };
  return { ok: true, value, ref: m[1] };
}

export function checkKey(input, label) {
  const value = (input ?? "").trim();
  if (value.length < 20 || /\s/.test(value)) return { ok: false, value, problem: `${label} looks wrong (too short or contains spaces)` };
  return { ok: true, value };
}

/** Validates a Postgres connection string and explains the common mistakes. */
export function checkDatabaseUrl(input) {
  const value = (input ?? "").trim();
  if (value.includes("[YOUR-PASSWORD]") || value.includes("YOUR-PASSWORD")) {
    return { ok: false, value, problem: "Replace [YOUR-PASSWORD] with your real database password." };
  }
  let u;
  try {
    u = new URL(value);
  } catch {
    return {
      ok: false,
      value,
      problem: "Not a valid connection string. If your password contains @ : / # ? or %, ask Supabase to reset it to letters and numbers only.",
    };
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return { ok: false, value, problem: "It must start with postgresql://" };
  if (/^db\.[a-z0-9]+\.supabase\.co$/.test(u.hostname)) {
    return {
      ok: false,
      value,
      problem: "That is the direct connection, which does not work on most home networks (IPv6 only). Use the Session pooler string instead (host contains 'pooler.supabase.com').",
    };
  }
  return { ok: true, value, host: u.hostname, local: ["localhost", "127.0.0.1", "::1"].includes(u.hostname) };
}

/**
 * Runs the whole bundle as one multi-statement simple query, i.e. one
 * transaction: either everything is applied or nothing is.
 */
export async function applyMigrations(client, sql) {
  await client.query(sql);
}

export const EXPECTED_TABLES = [
  "profiles", "signals", "signal_events", "notifications", "journal_entries", "academy_progress",
  "reward_claims", "support_tickets", "competitions", "community_posts", "arena_scores", "stripe_events",
];

export const EXPECTED_FUNCTIONS = [
  "handle_new_user", "claim_reward", "touch_login", "my_mission_status", "ingest_signal",
  "apply_signal_event", "admin_stats", "coach_take", "ensure_competitions",
];

/** Reports which expected tables/functions are missing from the public schema. */
export async function checkSchema(client) {
  const t = await client.query("select table_name from information_schema.tables where table_schema='public'");
  const f = await client.query("select routine_name from information_schema.routines where routine_schema='public'");
  const tables = new Set(t.rows.map((r) => r.table_name));
  const fns = new Set(f.rows.map((r) => r.routine_name));
  const trig = await client.query(
    "select 1 from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='auth' and c.relname='users' and tg.tgname='on_auth_user_created'"
  );
  return {
    missingTables: EXPECTED_TABLES.filter((x) => !tables.has(x)),
    missingFunctions: EXPECTED_FUNCTIONS.filter((x) => !fns.has(x)),
    signupTrigger: trig.rowCount > 0,
  };
}

/** Makes an existing account an admin. Returns true if the account exists. */
export async function promoteAdmin(client, email) {
  const r = await client.query("update public.profiles set role='admin', tier='elite' where lower(email)=lower($1) returning id", [email]);
  return r.rowCount > 0;
}

/** The deployment URL is the last https://… token Vercel prints on stdout. */
export function parseDeployUrl(stdout) {
  const urls = (stdout.match(/https:\/\/[^\s]+/g) ?? []).map((u) => u.replace(/[.,]+$/, ""));
  return urls.at(-1) ?? null;
}

/** Body for the Supabase Management API call that sets login redirect URLs. */
export function authConfigPatch(siteUrl, extraLocal = "http://localhost:3000") {
  const site = siteUrl.replace(/\/+$/, "");
  return { site_url: site, uri_allow_list: [`${site}/**`, `${extraLocal}/**`].join(",") };
}
