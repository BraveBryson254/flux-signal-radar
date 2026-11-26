// One-command installer:  npm run setup
//   1. asks for your Supabase details (or reads them from .env.local / environment)
//   2. writes .env.local
//   3. installs the whole database (tables, security rules, functions) in one transaction
//   4. checks that signup creates a profile, creates your admin account
// Safe to run again: everything is idempotent and existing values are kept.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import {
  REQUIRED_KEYS, parseEnv, serializeEnv, generateSecret, checkSupabaseUrl, checkKey,
  checkDatabaseUrl, applyMigrations, checkSchema, promoteAdmin,
} from "./lib/setupCore.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env.local");
const args = new Set(process.argv.slice(2));
const nonInteractive = args.has("--yes") || !process.stdin.isTTY;
const say = (m = "") => console.log(m);
const step = (n, m) => say(`\n[${n}] ${m}`);

const existing = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, "utf8")) : {};
const values = { ...existing };
for (const k of Object.keys(process.env)) if (/^(NEXT_PUBLIC_|SUPABASE_|INGEST_|STRIPE_|ANTHROPIC_|DATABASE_URL)/.test(k)) values[k] = process.env[k];

const rl = nonInteractive ? null : readline.createInterface({ input: process.stdin, output: process.stdout });

async function ask({ key, label, help, check, optional = false, mask = false }) {
  for (;;) {
    const current = values[key];
    if (nonInteractive) {
      if (!current) {
        if (optional) return "";
        throw new Error(`${key} is required (set it in the environment or .env.local)`);
      }
      const r = check ? check(current) : { ok: true, value: current };
      if (!r.ok) throw new Error(`${key}: ${r.problem}`);
      return r.value;
    }
    if (help) say(`\n${help}`);
    const shown = current ? (mask ? `${current.slice(0, 4)}…(saved)` : current) : "";
    const answer = (await rl.question(`${label}${optional ? " (optional, Enter to skip)" : ""}${shown ? ` [Enter keeps: ${shown}]` : ""}: `)).trim();
    const value = answer || current || "";
    if (!value) {
      if (optional) return "";
      say("  This one is required.");
      continue;
    }
    const r = check ? check(value) : { ok: true, value };
    if (!r.ok) {
      say(`  ✗ ${r.problem}`);
      values[key] = "";
      continue;
    }
    return r.value;
  }
}

async function main() {
  say("Flux Signal Radar setup");
  say("=======================");
  say("You need a free Supabase project. In Supabase: Project Settings -> API for the URL and keys,");
  say("and the green Connect button -> 'Session pooler' for the database string.");

  step(1, "Supabase details");
  const url = await ask({ key: "NEXT_PUBLIC_SUPABASE_URL", label: "Project URL", help: "Project Settings -> API -> Project URL", check: checkSupabaseUrl });
  values.NEXT_PUBLIC_SUPABASE_URL = url;
  values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = await ask({
    key: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", label: "Publishable key (starts sb_publishable_ or eyJ…)",
    help: "Project Settings -> API Keys -> Publishable key (the legacy 'anon' key also works)", check: (v) => checkKey(v, "Publishable key"), mask: true,
  });
  values.SUPABASE_SERVICE_ROLE_KEY = await ask({
    key: "SUPABASE_SERVICE_ROLE_KEY", label: "Secret key (starts sb_secret_ or eyJ…)",
    help: "Same page -> Secret key (the legacy 'service_role' key also works). Keep this private.", check: (v) => checkKey(v, "Secret key"), mask: true,
  });
  values.DATABASE_URL = await ask({
    key: "DATABASE_URL", label: "Database connection string (Session pooler)",
    help: "Click Connect at the top of Supabase -> 'Session pooler' -> copy the URI and put your database password in place of [YOUR-PASSWORD].",
    check: checkDatabaseUrl, mask: true,
  });
  if (!values.INGEST_HMAC_SECRET || values.INGEST_HMAC_SECRET.length < 32) {
    values.INGEST_HMAC_SECRET = generateSecret();
    say("\nGenerated a new INGEST_HMAC_SECRET (the shared secret between your EA and the website).");
  }

  step(2, "Optional extras (press Enter to skip any of them)");
  values.STRIPE_SECRET_KEY = await ask({ key: "STRIPE_SECRET_KEY", label: "Stripe secret key (sk_live_… or sk_test_…)", optional: true, mask: true });
  if (values.STRIPE_SECRET_KEY) {
    for (const [k, l] of [["STRIPE_PRICE_BASIC", "Stripe price id for Basic (price_…)"], ["STRIPE_PRICE_PRO", "Stripe price id for Pro"], ["STRIPE_PRICE_ELITE", "Stripe price id for Elite"]]) {
      values[k] = await ask({ key: k, label: l, optional: true });
    }
  }
  values.ANTHROPIC_API_KEY = await ask({ key: "ANTHROPIC_API_KEY", label: "Anthropic API key for the AI coach", optional: true, mask: true });
  const adminEmail = await ask({ key: "FLUX_ADMIN_EMAIL", label: "Your admin email (this account becomes admin)", optional: true });
  const adminPassword = adminEmail ? await ask({ key: "FLUX_ADMIN_PASSWORD", label: "Admin password (min 8 characters, only used if the account must be created)", optional: true, mask: true }) : "";

  step(3, "Writing .env.local");
  const toWrite = { ...values };
  delete toWrite.FLUX_ADMIN_EMAIL;
  delete toWrite.FLUX_ADMIN_PASSWORD;
  fs.writeFileSync(envPath, serializeEnv(toWrite), { mode: 0o600 });
  for (const k of REQUIRED_KEYS) if (!toWrite[k]) throw new Error(`${k} is missing`);
  say("  .env.local saved.");

  step(4, "Installing the database");
  spawnSync(process.execPath, [path.join(root, "scripts/bundle-migrations.mjs")], { stdio: "ignore" });
  const bundle = fs.readFileSync(path.join(root, "supabase/all_migrations.sql"), "utf8");
  const require = createRequire(import.meta.url);
  const { Client } = require("pg");
  const db = checkDatabaseUrl(values.DATABASE_URL);
  const client = new Client({ connectionString: values.DATABASE_URL, ssl: db.local ? false : { rejectUnauthorized: false } });
  try {
    await client.connect();
  } catch (e) {
    throw new Error(`Could not connect to the database: ${e.message}\n  Check the password and that you used the Session pooler string.`);
  }
  try {
    await applyMigrations(client, bundle);
    say("  All migrations applied.");
    const report = await checkSchema(client);
    if (report.missingTables.length || report.missingFunctions.length) {
      throw new Error(`Schema check failed. Missing tables: ${report.missingTables.join(", ") || "none"}; missing functions: ${report.missingFunctions.join(", ") || "none"}`);
    }
    if (!report.signupTrigger) say("  ⚠ The signup trigger was not found on auth.users. New accounts will have no profile.");
    else say("  Schema check passed (tables, functions and the signup trigger are in place).");

    step(5, "Checking that signup creates a profile");
    const { createClient } = await import("@supabase/supabase-js");
    const admin = createClient(url, values.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const probeEmail = `setup-check-${Date.now()}@example.com`;
    const created = await admin.auth.admin.createUser({ email: probeEmail, password: generateSecret(12), email_confirm: true, user_metadata: { name: "Setup Check" } });
    if (created.error) throw new Error(`Supabase rejected the keys: ${created.error.message}`);
    const probeId = created.data.user.id;
    const prof = await client.query("select tier, trial_ends_at from public.profiles where id=$1", [probeId]);
    await admin.auth.admin.deleteUser(probeId);
    if (prof.rowCount !== 1) throw new Error("Signup did not create a profile. The database install is incomplete.");
    say(`  OK: a new account got a profile on the '${prof.rows[0].tier}' tier with a trial.`);

    if (adminEmail) {
      step(6, `Admin account for ${adminEmail}`);
      let found = await promoteAdmin(client, adminEmail);
      if (!found) {
        if (adminPassword.length < 8) throw new Error("That email has no account yet. Provide FLUX_ADMIN_PASSWORD (8+ characters) so setup can create it, or sign up on the site first and run setup again.");
        const made = await admin.auth.admin.createUser({ email: adminEmail, password: adminPassword, email_confirm: true, user_metadata: { name: "Admin" } });
        if (made.error) throw new Error(`Could not create the admin account: ${made.error.message}`);
        found = await promoteAdmin(client, adminEmail);
      }
      say(found ? "  Admin account ready. Log in with that email on /login." : "  ⚠ Could not promote the admin account.");
    }
  } finally {
    await client.end();
  }

  say("\nDone. Next:");
  say("  npm run dev       open http://localhost:3000 and sign up");
  say("  npm run deploy    publish to Vercel (needs a free Vercel account)");
  say(`\nYour EA needs this URL and secret (Inputs -> Flux bridge):`);
  say(`  INGEST_HMAC_SECRET = ${values.INGEST_HMAC_SECRET}`);
}

main()
  .catch((e) => {
    console.error(`\n✗ ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
