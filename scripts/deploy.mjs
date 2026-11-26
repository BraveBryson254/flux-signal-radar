// One-command deploy to Vercel:  npm run deploy
// Pushes the safe variables from .env.local to Vercel, deploys to production,
// and (if SUPABASE_ACCESS_TOKEN is set) points Supabase login emails at the new site.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseEnv, VERCEL_KEYS, parseDeployUrl, authConfigPatch, checkSupabaseUrl } from "./lib/setupCore.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env.local");
const win = process.platform === "win32";
const say = (m = "") => console.log(m);

function vercel(args, opts = {}) {
  return spawnSync("npx", ["--yes", "vercel@latest", ...args], { cwd: root, shell: win, encoding: "utf8", ...opts });
}

function fail(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(envPath)) fail("No .env.local found. Run `npm run setup` first.");
const env = parseEnv(fs.readFileSync(envPath, "utf8"));
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY", "INGEST_HMAC_SECRET"]) {
  if (!env[k]) fail(`${k} is missing from .env.local. Run \`npm run setup\` first.`);
}

say("[1] Checking your Vercel login");
if (vercel(["whoami"], { stdio: ["inherit", "pipe", "pipe"] }).status !== 0) {
  say("  Not logged in. A browser window will open: sign in, then come back here.");
  if (vercel(["login"], { stdio: "inherit" }).status !== 0) fail("Vercel login did not complete.");
}

say("[2] Linking the project");
if (vercel(["link", "--yes", "--project", "flux-signal-radar"], { stdio: "inherit" }).status !== 0) fail("Could not link a Vercel project.");

say("[3] Sending environment variables");
for (const key of VERCEL_KEYS) {
  if (!env[key]) continue;
  vercel(["env", "rm", key, "production", "--yes"], { stdio: "ignore" }); // ignore "not found"
  const r = vercel(["env", "add", key, "production"], { input: env[key], stdio: ["pipe", "ignore", "pipe"] });
  say(`  ${r.status === 0 ? "✓" : "✗"} ${key}`);
  if (r.status !== 0) fail(`Could not set ${key}: ${(r.stderr || "").trim()}`);
}

say("[4] Building and deploying (this takes a minute or two)");
const dep = vercel(["deploy", "--prod", "--yes"], { stdio: ["inherit", "pipe", "inherit"] });
if (dep.status !== 0) fail("Deployment failed. The messages above say why.");
const url = parseDeployUrl(dep.stdout);
if (!url) fail("Deployed, but could not read the site address. Open your Vercel dashboard to find it.");
say(`\n  Live at: ${url}`);

say("[5] Telling Supabase where the site lives (needed for email links)");
const ref = checkSupabaseUrl(env.NEXT_PUBLIC_SUPABASE_URL).ref;
if (env.SUPABASE_ACCESS_TOKEN && ref) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(authConfigPatch(url)),
  }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
  say(res.ok ? "  ✓ Supabase redirect URLs updated." : `  ✗ Could not update automatically (${res.status}). Do it by hand, see below.`);
  if (!res.ok) manual();
} else {
  manual();
}

function manual() {
  say("  In Supabase: Authentication -> URL Configuration:");
  say(`    Site URL:       ${url}`);
  say(`    Redirect URLs:  ${url}/**   and   http://localhost:3000/**`);
}

say("\nFinished. Your EA webhook URL is:");
say(`  ${url}/api/signals/ingest`);
if (env.STRIPE_SECRET_KEY) {
  say("\nStripe: add a webhook endpoint in the Stripe dashboard:");
  say(`  URL:    ${url}/api/billing/webhook`);
  say("  Events: checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted");
  say("  Then put its signing secret (whsec_…) in .env.local as STRIPE_WEBHOOK_SECRET and run `npm run deploy` again.");
}
