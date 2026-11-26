// Tests for the installer helpers, including a real Postgres wire connection
// (node-postgres -> PGlite socket server) running the full migration bundle.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import {
  parseEnv, serializeEnv, generateSecret, checkSupabaseUrl, checkKey, checkDatabaseUrl,
  applyMigrations, checkSchema, promoteAdmin, VERCEL_KEYS,
} from "./lib/setupCore.mjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

test("env: round-trips values and keeps unknown keys", () => {
  const values = { NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", DATABASE_URL: "postgresql://u:p@h:5432/postgres", CUSTOM_THING: "x y" };
  const parsed = parseEnv(serializeEnv(values));
  assert.deepEqual(parsed, values);
});
test("env: parser ignores comments and strips quotes", () => {
  assert.deepEqual(parseEnv('# hi\nA="1"\n\nB=\'2\'\nC=3=4\n'), { A: "1", B: "2", C: "3=4" });
});
test("env: Vercel never receives local-only secrets", () => {
  assert.ok(!VERCEL_KEYS.includes("DATABASE_URL"));
  assert.ok(!VERCEL_KEYS.includes("SUPABASE_ACCESS_TOKEN"));
  assert.ok(VERCEL_KEYS.includes("SUPABASE_SERVICE_ROLE_KEY"));
});
test("secret: 64 hex chars and unique", () => {
  const a = generateSecret(), b = generateSecret();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
});
test("supabase url: accepts a project URL, rejects mistakes", () => {
  assert.equal(checkSupabaseUrl("https://abcdefghijklmnopqrst.supabase.co/").ok, true);
  assert.equal(checkSupabaseUrl("https://abcdefghijklmnopqrst.supabase.co/").value, "https://abcdefghijklmnopqrst.supabase.co");
  assert.equal(checkSupabaseUrl("https://supabase.com/dashboard/project/abc").ok, false);
  assert.equal(checkSupabaseUrl("abcdefghijklmnopqrst.supabase.co").ok, false);
});
test("key: rejects short or spaced values", () => {
  assert.equal(checkKey("short", "Key").ok, false);
  assert.equal(checkKey("sb_publishable_" + "a".repeat(30), "Key").ok, true);
  assert.equal(checkKey("has space " + "a".repeat(30), "Key").ok, false);
});
test("database url: explains the common mistakes", () => {
  assert.match(checkDatabaseUrl("postgresql://postgres.abc:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:5432/postgres").problem, /YOUR-PASSWORD/);
  assert.match(checkDatabaseUrl("postgresql://postgres:pw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres").problem, /pooler/i);
  assert.equal(checkDatabaseUrl("not a url").ok, false);
  assert.equal(checkDatabaseUrl("mysql://a:b@c/d").ok, false);
  const good = checkDatabaseUrl("postgresql://postgres.abc:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres");
  assert.equal(good.ok, true);
  assert.equal(good.local, false);
  assert.equal(checkDatabaseUrl("postgresql://postgres:pw@localhost:5432/postgres").local, true);
});

test("installer: applies the full bundle over a real Postgres connection, twice, and verifies it", async () => {
  const db = new PGlite();
  await db.exec(fs.readFileSync(here("../supabase/tests/stub.sql"), "utf8"));
  const server = new PGLiteSocketServer({ db, port: 54555, host: "127.0.0.1" });
  await server.start();
  const client = new Client({ connectionString: "postgresql://postgres@127.0.0.1:54555/postgres", ssl: false });
  try {
    await client.connect();
    const sql = fs.readFileSync(here("../supabase/all_migrations.sql"), "utf8");
    await applyMigrations(client, sql);
    await applyMigrations(client, sql); // idempotent
    const report = await checkSchema(client);
    assert.deepEqual(report.missingTables, []);
    assert.deepEqual(report.missingFunctions, []);
    assert.equal(report.signupTrigger, true);

    // signup creates a profile through the trigger
    await client.query("insert into auth.users (id,email,raw_user_meta_data) values (gen_random_uuid(),'boss@example.com','{\"name\":\"Boss\"}')");
    const p = await client.query("select tier, role from public.profiles where email='boss@example.com'");
    assert.equal(p.rows[0].tier, "free");
    assert.equal(await promoteAdmin(client, "BOSS@example.com"), true, "email match is case-insensitive");
    assert.equal(await promoteAdmin(client, "nobody@example.com"), false);
    const a = await client.query("select tier, role from public.profiles where email='boss@example.com'");
    assert.deepEqual(a.rows[0], { tier: "elite", role: "admin" });
  } finally {
    await client.end().catch(() => {});
    await server.stop();
    await db.close();
  }
});

test("installer: a broken migration rolls everything back", async () => {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 54556, host: "127.0.0.1" });
  await server.start();
  const client = new Client({ connectionString: "postgresql://postgres@127.0.0.1:54556/postgres", ssl: false });
  try {
    await client.connect();
    await assert.rejects(applyMigrations(client, "create table public.keep_me(id int); select 1/0;"));
    const r = await client.query("select to_regclass('public.keep_me') as t");
    assert.equal(r.rows[0].t, null, "first statement must not survive a later failure");
  } finally {
    await client.end().catch(() => {});
    await server.stop();
    await db.close();
  }
});

import { parseDeployUrl, authConfigPatch } from "./lib/setupCore.mjs";
test("deploy: reads the production URL from Vercel output", () => {
  assert.equal(parseDeployUrl("Inspect: https://vercel.com/x/y\nhttps://flux-signal-radar.vercel.app\n"), "https://flux-signal-radar.vercel.app");
  assert.equal(parseDeployUrl("no urls here"), null);
});
test("deploy: Supabase redirect allow-list covers the site and localhost", () => {
  assert.deepEqual(authConfigPatch("https://flux.vercel.app/"), { site_url: "https://flux.vercel.app", uri_allow_list: "https://flux.vercel.app/**,http://localhost:3000/**" });
});
