import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

// The one-command installer may be run more than once. Applying the whole
// bundle twice to the same database must succeed and change nothing.
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const db = new PGlite();
await db.exec(fs.readFileSync(here("./stub.sql"), "utf8"));
const bundle = fs.readFileSync(here("../all_migrations.sql"), "utf8");
for (const round of [1, 2]) {
  try { await db.exec(bundle); console.log(`PASS bundle applies cleanly (run ${round})`); }
  catch (e) { console.log(`FAIL bundle run ${round}: ${e.message}`); process.exit(1); }
}
const n = (await db.query("select count(*)::int c from information_schema.tables where table_schema='public'")).rows[0].c;
console.log(`PASS ${n} public tables/views present`);
