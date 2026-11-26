import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

// Applies every migration to an in-memory Postgres (PGlite) with a Supabase-like
// auth stub, then checks RLS, tier gating, rewards and the ingest functions.
// Run: npm run test:db
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const db = new PGlite();
const dir = here("../migrations/") ;
await db.exec(fs.readFileSync(here("./stub.sql"), "utf8"));
for (const f of fs.readdirSync(dir).sort()) { await db.exec(fs.readFileSync(dir + f, "utf8")); console.log("applied", f); }

const U = { free:"00000000-0000-0000-0000-000000000001", basic:"00000000-0000-0000-0000-000000000002",
  trial:"00000000-0000-0000-0000-000000000003", admin:"00000000-0000-0000-0000-000000000004", nopref:"00000000-0000-0000-0000-000000000005" };
const mkUser = (id, email, name) => `insert into auth.users (id,email,raw_user_meta_data) values ('${id}','${email}','{"name":"${name}"}'::jsonb);`;
await db.exec(`
 ${mkUser(U.free,"f@x","Free")} ${mkUser(U.basic,"b@x","Basic")} ${mkUser(U.trial,"t@x","Trial")} ${mkUser(U.admin,"a@x","Admin")} ${mkUser(U.nopref,"n@x","NoPref")}
 update profiles set trial_ends_at = null where id in ('${U.free}','${U.basic}','${U.admin}','${U.nopref}');
 update profiles set tier='basic' where id in ('${U.basic}','${U.nopref}');
 update profiles set tier='elite', role='admin' where id='${U.admin}';
 delete from notifications;
 insert into notification_preferences values
 ('${U.basic}', '{"types":{"New signals":false,"Take profit hit":true,"Trade closed":true},"markets":{"Gold":true,"Forex":true}}'),
 ('${U.free}',  '{"types":{"New signals":true,"Take profit hit":true,"Trade closed":true},"markets":{"Gold":true,"Forex":true}}');
`);

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) pass++; else fail++;
  console.log((cond ? "PASS " : "FAIL ") + name + (cond ? "" : "  <-- " + extra));
};

async function as(role, uid, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid ?? ""}',false), set_config('request.jwt.claim.role','${role}',false); set role ${role};`);
  try { return { res: await db.query(sql, params) }; }
  catch (e) { return { err: e.message }; }
  finally { await db.exec("reset role"); }
}
const su = (sql) => db.query(sql);

// ---- profile hardening
for (const col of ["tier = 'elite'", "xp = 99999", "coins = 5", "level = 50", "role = 'admin'", "trial_ends_at = now()+interval '1 year'", "login_streak = 99", "claimed_mission_ids = '{m1,m2,m3}'"]) {
  const r = await as("authenticated", U.free, `update profiles set ${col} where id='${U.free}'`);
  ok(`client cannot set ${col}`, !!r.err && r.err.includes("server-managed"), r.err);
}
let r = await as("authenticated", U.free, `update profiles set name='Renamed' where id='${U.free}'`);
ok("client can still edit name", !r.err, r.err);

r = await as("authenticated", U.free, `select (touch_login()).login_streak as s`);
ok("touch_login works for client", !r.err && r.res.rows[0].s >= 1, r.err);

r = await as("authenticated", U.free, `select claim_reward('m1', 99999, 99999) as j`);
ok("mission reward ignores client amounts (20xp)", r.res?.rows[0].j.awarded_xp === 20 && r.res.rows[0].j.awarded_coins === 5, JSON.stringify(r));
r = await as("authenticated", U.free, `select claim_reward('m1', 99999, 99999) as j`);
ok("mission claim idempotent", r.res?.rows[0].j.awarded_xp === 0, JSON.stringify(r));
r = await as("authenticated", U.free, `select claim_reward('m99', 10, 1) as j`);
ok("unknown mission rejected", !!r.err, JSON.stringify(r));
r = await as("authenticated", U.free, `select claim_reward('w1', 10, 1) as j`);
ok("streak mission rejected below 5 days", !!r.err && r.err.includes("streak"), JSON.stringify(r));
r = await as("authenticated", U.free, `select claim_reward('game-1', 99999, 99999) as j`);
ok("game xp capped to 100", r.res?.rows[0].j.awarded_xp === 100 && r.res.rows[0].j.awarded_coins === 10, JSON.stringify(r));
let capHit = false, claims = 0;
for (let i = 2; i < 40; i++) { const x = await as("authenticated", U.free, `select claim_reward('game-${i}', 100, 0) as j`); if (x.err) { capHit = x.err.includes("daily"); break; } claims++; }
ok("daily game/lesson cap enforced (~2000xp)", capHit && claims >= 18 && claims <= 19, `claims=${claims}`);
const lv = await su(`select xp, level from profiles where id='${U.free}'`);
ok("level derived server-side", lv.rows[0].level === Math.floor(lv.rows[0].xp/250)+1, JSON.stringify(lv.rows[0]));
r = await as("anon", null, `select claim_reward('m2',1,1)`);
ok("anon cannot claim", !!r.err, JSON.stringify(r));

// ---- signals
const ins = (id, conf, extra="") => su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,strategies,risk_reward,entry,stop,target,published_at ${extra ? ","+extra.split("|")[0] : ""}) values ('${id}','XAUUSD','metals','long',${conf},'london','H1','{ict,snr}',3.1,2412.4,2406.8,2429.2, now()-interval '2 hours' ${extra ? ","+extra.split("|")[1] : ""}) returning is_free_daily`);
let a = await ins("e1", 70); ok("low-confluence signal is not free daily", a.rows[0].is_free_daily === false);
a = await ins("e2", 80); ok("first >=75 signal becomes free daily", a.rows[0].is_free_daily === true);
a = await ins("e3", 90); ok("second signal is not free daily", a.rows[0].is_free_daily === false);
let bad; try { await su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target) values ('bad','XAUUSD','metals','long',80,'london','H1',2,100,110,120)`); } catch (e) { bad = e.message; }
ok("long with stop above entry rejected", !!bad && bad.includes("signals_levels_long"), bad);
try { bad = undefined; await su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target) values ('bad2','EURUSD','forex','short',80,'london','H1',2,1.08,1.07,1.06)`); } catch (e) { bad = e.message; }
ok("short with stop below entry rejected", !!bad && bad.includes("signals_levels_short"), bad);
try { bad = undefined; await su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target) values ('e1','XAUUSD','metals','long',80,'london','H1',2,100,90,120)`); } catch (e) { bad = e.message; }
ok("duplicate engine_id rejected (idempotency key)", !!bad && bad.includes("unique"), bad);

const count = async (role, uid, tbl="signals") => (await as(role, uid, `select count(*)::int c from ${tbl}`));
r = await count("authenticated", U.free);  ok("free user sees only the free daily signal", r.res?.rows[0].c === 1, JSON.stringify(r));
r = await count("authenticated", U.basic); ok("basic user sees all signals", r.res?.rows[0].c === 3, JSON.stringify(r));
r = await count("authenticated", U.trial); ok("trial user (free+trial) sees all signals", r.res?.rows[0].c === 3, JSON.stringify(r));
r = await count("authenticated", U.admin); ok("admin sees all signals", r.res?.rows[0].c === 3, JSON.stringify(r));
r = await count("anon", null);             ok("anon cannot read signals", !!r.err || r.res.rows[0].c === 0, JSON.stringify(r));
r = await as("anon", null, `select * from signals_teaser`);
ok("anon teaser view works, no price levels", !r.err && r.res.rows.length === 3 && !("entry" in r.res.rows[0]) && !("stop" in r.res.rows[0]), JSON.stringify(r).slice(0,200));
r = await as("authenticated", U.free, `insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target) values ('x','XAUUSD','metals','long',80,'london','H1',2,100,90,120)`);
ok("client cannot insert signals", !!r.err);
r = await as("authenticated", U.basic, `update signals set entry = 1`);
ok("client cannot edit price levels", !!r.err);
r = await as("authenticated", U.basic, `update signals set is_free_daily = true where engine_id='e3' returning id`);
ok("non-admin routing update affects 0 rows", !r.err && r.res.rows.length === 0, JSON.stringify(r));
r = await as("authenticated", U.admin, `update signals set min_tier='pro' where engine_id='e3' returning id`);
ok("admin can change min_tier", !r.err && r.res.rows.length === 1, JSON.stringify(r));
r = await as("authenticated", U.basic, `select count(*)::int c from signals`);
ok("raising min_tier hides signal from basic", r.res?.rows[0].c === 2, JSON.stringify(r));
const e3 = (await su(`select id from signals where engine_id='e3'`)).rows[0].id;
const e1 = (await su(`select id from signals where engine_id='e1'`)).rows[0].id;
r = await as("authenticated", U.basic, `select set_free_daily('${e1}')`); ok("non-admin set_free_daily rejected", !!r.err);
r = await as("authenticated", U.admin, `select set_free_daily('${e1}')`); ok("admin set_free_daily works", !r.err, r.err);
r = await as("authenticated", U.free, `select engine_id from signals`);
ok("free daily override moved to e1", r.res?.rows.length === 1 && r.res.rows[0].engine_id === "e1", JSON.stringify(r));
await su(`update signals set min_tier='basic' where engine_id='e3'`);

// ---- fan-out
await su(`delete from notifications`);
await su(`insert into signal_events (signal_id,type,engine_event_id) values ('${e1}','published','p1')`);
const n = async (uid) => (await su(`select count(*)::int c from notifications where user_id='${uid}'`)).rows[0].c;
ok("free user notified for free-daily signal", (await n(U.free)) === 1, await n(U.free));
ok("basic user with 'New signals' off is not notified", (await n(U.basic)) === 0, await n(U.basic));
ok("basic user w/o prefs row gets default notification", (await n(U.nopref)) === 1, await n(U.nopref));
ok("trial user (no prefs) notified", (await n(U.trial)) === 1, await n(U.trial));
await su(`insert into signal_events (signal_id,type,r,engine_event_id) values ('${e3}','closed',2.4,'c1')`);
ok("free user NOT notified for paid signal", (await n(U.free)) === 1, await n(U.free));
ok("basic user (prefs: closed on) notified on close", (await n(U.basic)) === 1, await n(U.basic));
const body = (await su(`select title, body, stage, trade_id from notifications where user_id='${U.basic}'`)).rows[0];
ok("notification content correct", body.title === "XAUUSD closed" && body.body === "Result 2.40R" && body.stage === "closed" && body.trade_id === e3, JSON.stringify(body));
await su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target) values ('nas','NAS100','indices','long',80,'new-york','H1',2,19800,19700,20000)`);
const nas = (await su(`select id from signals where engine_id='nas'`)).rows[0].id;
const before = await n(U.nopref);
await su(`insert into signal_events (signal_id,type,engine_event_id) values ('${nas}','published','n1')`);
ok("NAS100 off by default for users without prefs", (await n(U.nopref)) === before, `${before} -> ${await n(U.nopref)}`);
try { bad = undefined; await su(`insert into signal_events (signal_id,type,engine_event_id) values ('${e1}','published','p1')`); } catch (e) { bad = e.message; }
ok("duplicate event rejected", !!bad);
r = await as("authenticated", U.free, `select count(*)::int c from signal_events`);
ok("events follow signal visibility for free user", r.res?.rows[0].c === 1, JSON.stringify(r));

// ---- notification failures must never block ingestion
await su(`alter table notifications add constraint notif_stage_chk check (stage in ('published','entry','activated','tp1','breakeven','tp2','closed'))`);
await as("service_role", null, `select ingest_signal('${JSON.stringify({ engine_id:"canc1", instrument:"XAUUSD", asset_class:"metals", direction:"long", confluence:80, session:"london", timeframe:"H1", risk_reward:2, entry:100, stop:90, target:120, published_at:new Date(Date.now()-3*86400e3).toISOString() })}'::jsonb)`);
r = await as("service_role", null, `select apply_signal_event('canc1','cancelled','c1') j`);
ok("cancelled event is applied (stage constraint does not break it)", r.res?.rows[0].j.applied === true && r.res.rows[0].j.status === "cancelled", JSON.stringify(r));
const cn = (await su(`select stage from notifications where trade_id = (select id::text from signals where engine_id='canc1') order by created_at desc limit 1`)).rows[0];
ok("cancelled is shown to users as stage 'closed'", cn?.stage === "closed", JSON.stringify(cn));
await su(`alter table notifications add constraint notif_title_chk check (length(title) < 3) not valid`);
r = await as("service_role", null, `select ingest_signal('${JSON.stringify({ engine_id:"canc2", instrument:"EURUSD", asset_class:"forex", direction:"long", confluence:50, session:"london", timeframe:"H1", risk_reward:2, entry:100, stop:90, target:120, published_at:new Date(Date.now()-3*86400e3).toISOString() })}'::jsonb) j`);
ok("ingest still succeeds when notification insert is rejected by the database", r.res?.rows[0].j.created === true, JSON.stringify(r));
await su(`alter table notifications drop constraint notif_title_chk`);
await su(`alter table notifications drop constraint notif_stage_chk`);
await su(`delete from signals where engine_id like 'canc%'`);

// ---- free signal is Gold only
const dayAgo = (n) => `now() - interval '${n} days'`;
const mk = (id, inst, cls, conf, days) => su(`insert into signals (engine_id,instrument,asset_class,direction,confluence,session,timeframe,risk_reward,entry,stop,target,published_at) values ('${id}','${inst}','${cls}','long',${conf},'london','H1',2,100,90,120,${dayAgo(days)}) returning id, is_free_daily`);
let g = await mk("gold-eur", "EURUSD", "forex", 95, 3); ok("high-confluence non-gold signal is never auto-picked as free", g.rows[0].is_free_daily === false);
g = await mk("gold-nas", "NAS100", "indices", 99, 3); ok("indices signal is not auto-picked either", g.rows[0].is_free_daily === false);
g = await mk("gold-xau-low", "XAUUSD", "metals", 60, 3); ok("gold below 75% confluence is not picked", g.rows[0].is_free_daily === false);
g = await mk("gold-xau", "XAUUSD", "metals", 80, 3); ok("first gold >=75 that day becomes the free signal despite earlier non-gold", g.rows[0].is_free_daily === true);
g = await mk("gold-alt", "GOLD", "metals", 85, 3); ok("a second gold signal the same day is not free", g.rows[0].is_free_daily === false);
const altId = g.rows[0].id;
const eurId = (await su(`select id from signals where engine_id='gold-eur'`)).rows[0].id;
let gerr; try { await su(`update signals set is_free_daily = true where id='${eurId}'`); } catch (e) { gerr = e.message; }
ok("DB constraint refuses a non-gold free signal even for superusers/service role", !!gerr && gerr.includes("signals_free_is_gold"), gerr);
r = await as("authenticated", U.admin, `select set_free_daily('${eurId}')`);
ok("admin cannot make a non-gold signal the free signal", !!r.err && r.err.includes("Gold"), JSON.stringify(r));
r = await as("authenticated", U.admin, `select set_free_daily('${altId}')`);
ok("admin can swap the free signal to another gold signal", !r.err, r.err);
const frees = (await su(`select engine_id from signals where is_free_daily and published_at < now() - interval '2 days'`)).rows.map((x) => x.engine_id);
ok("exactly one free signal that day after the swap, and it is the new one", frees.length === 1 && frees[0] === "gold-alt", JSON.stringify(frees));
r = await as("authenticated", U.free, `select engine_id from signals where published_at < now() - interval '2 days'`);
ok("free user sees only the gold free signal from that day", r.res?.rows.length === 1 && r.res.rows[0].engine_id === "gold-alt", JSON.stringify(r));
await su(`delete from signals where engine_id like 'gold-%'`);

// ---- ingest functions (service role only)
const payload = (id, extra={}) => JSON.stringify({ engine_id:id, engine_version:"S36", instrument:"EURUSD", asset_class:"forex", direction:"short", order_type:"limit",
  confluence:88, session:"new-york", timeframe:"M15", strategies:["ict","snr"], risk_reward:3.2, entry:1.0850, stop:1.0870, target:1.0786, target2:1.0750, trend:[0.5,0.4,0.3],
  min_tier:"basic", published_at:new Date(Date.now()-7200e3).toISOString(), ...extra });
r = await as("authenticated", U.admin, `select ingest_signal('${payload("ing1")}'::jsonb)`);
ok("authenticated (even admin) cannot call ingest_signal", !!r.err, JSON.stringify(r));
r = await as("service_role", null, `select ingest_signal('${payload("ing1")}'::jsonb) j`);
ok("service_role ingest creates signal", r.res?.rows[0].j.created === true, JSON.stringify(r));
const ingId = r.res?.rows[0].j.id;
r = await as("service_role", null, `select ingest_signal('${payload("ing1")}'::jsonb) j`);
ok("replayed ingest is idempotent", r.res?.rows[0].j.created === false && r.res.rows[0].j.id === ingId, JSON.stringify(r));
const ev = (await su(`select count(*)::int c from signal_events where signal_id='${ingId}'`)).rows[0].c;
ok("exactly one published event after replay", ev === 1, ev);
const row = (await su(`select strategies, trend, target2, status, order_type from signals where id='${ingId}'`)).rows[0];
ok("arrays/fields stored correctly", row.strategies.join() === "ict,snr" && row.trend.length === 3 && Number(row.target2) === 1.075 && row.status === "pending" && row.order_type === "limit", JSON.stringify(row));
const apply = async (ev, id, rr=null, p=null) => (await as("service_role", null, `select apply_signal_event('ing1','${ev}','${id}', ${p}, ${rr}, 'n') j`));
r = await apply("entry","x1"); ok("entry -> active", r.res?.rows[0].j.status === "active", JSON.stringify(r));
r = await apply("entry","x1"); ok("duplicate event not re-applied", r.res?.rows[0].j.reason === "duplicate", JSON.stringify(r));
r = await apply("tp1","x2",1.5); ok("tp1 -> tp1", r.res?.rows[0].j.status === "tp1", JSON.stringify(r));
r = await apply("activated","x3"); ok("late 'activated' cannot rewind status", r.res?.rows[0].j.status === "tp1", JSON.stringify(r));
r = await apply("closed","x4",2.4); ok("closed -> closed", r.res?.rows[0].j.status === "closed", JSON.stringify(r));
const fin = (await su(`select status,result,realized_r,closed_at is not null as c from signals where id='${ingId}'`)).rows[0];
ok("close sets result=win, R=2.4, closed_at", fin.result === "win" && Number(fin.realized_r) === 2.4 && fin.c, JSON.stringify(fin));
r = await apply("tp2","x5"); ok("event after close cannot reopen", r.res?.rows[0].j.status === "closed", JSON.stringify(r));
r = await as("service_role", null, `select apply_signal_event('nope','entry','z') j`); ok("unknown signal reported", r.res?.rows[0].j.reason === "unknown_signal", JSON.stringify(r));
await as("service_role", null, `select ingest_signal('${payload("ing2")}'::jsonb)`);
await as("service_role", null, `select apply_signal_event('ing2','closed','c',null,-1.0,'sl')`);
await as("service_role", null, `select ingest_signal('${payload("ing3")}'::jsonb)`);
await as("service_role", null, `select apply_signal_event('ing3','closed','c',null,0.0,'be')`);
const res = (await su(`select engine_id,result from signals where engine_id in ('ing2','ing3') order by engine_id`)).rows;
ok("R=-1 -> loss, R=0 -> breakeven", res[0].result === "loss" && res[1].result === "breakeven", JSON.stringify(res));
await as("service_role", null, `select ingest_signal('${payload("ing4", {expires_at:new Date(Date.now()-60e3).toISOString()})}'::jsonb)`);
r = await as("service_role", null, `select expire_stale_signals() n`);
ok("expire_stale_signals expires pending past expiry", r.res?.rows[0].n === 1, JSON.stringify(r));
const nn = (await su(`select count(*)::int c from notifications where user_id='${U.free}' and trade_id='${ingId}'`)).rows[0].c;
ok("free user gets no notifications for a paid ingested signal", nn === 0, nn);
const nb = (await su(`select count(*)::int c from notifications where user_id='${U.nopref}' and trade_id='${ingId}'`)).rows[0].c;
ok("entitled user is notified: published + entry + tp1 + closed", nb === 4, nb);

// ---- base schema: signup trigger, referrals, community, support, billing, admin
const NU = "00000000-0000-0000-0000-0000000000a1", NR = "00000000-0000-0000-0000-0000000000a2";
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${NU}','new@x.com','{"name":"  Newbie  "}'::jsonb);`);
let np = (await su(`select * from profiles where id='${NU}'`)).rows[0];
ok("signup trigger creates a profile", !!np && np.name === "Newbie" && np.tier === "free" && np.login_streak === 1, JSON.stringify(np));
ok("new profile gets a 7-day trial and a referral code", np?.trial_ends_at > new Date(Date.now() + 6 * 864e5) && /^[A-Z0-9]{6,}$/.test(np?.referral_code ?? ""), JSON.stringify(np));
ok("signup sends a welcome notification", (await su(`select count(*)::int c from notifications where user_id='${NU}'`)).rows[0].c === 1);
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('${NR}','ref@x.com',jsonb_build_object('name','Ref','referred_by_code','${np.referral_code}'));`);
ok("referral code is attributed", (await su(`select referred_by_code from profiles where id='${NR}'`)).rows[0].referred_by_code === np.referral_code);
await db.exec(`insert into auth.users (id,email,raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a3','bad@x.com','{"referred_by_code":"NOPE999"}'::jsonb);`);
ok("unknown referral code is dropped", (await su(`select referred_by_code from profiles where id='00000000-0000-0000-0000-0000000000a3'`)).rows[0].referred_by_code === null);
ok("name falls back to the email prefix", (await su(`select name from profiles where id='00000000-0000-0000-0000-0000000000a3'`)).rows[0].name === "bad");

for (const col of ["referred_by_code = 'X'", "stripe_customer_id = 'cus_1'", "subscription_status = 'active'", "cancel_at_period_end = true"]) {
  r = await as("authenticated", NU, `update profiles set ${col} where id='${NU}'`);
  ok(`client cannot set ${col}`, !!r.err && r.err.includes("server-managed"), r.err);
}
r = await as("authenticated", U.free, `select id from profiles where id='${NU}'`);
ok("a user cannot read another user's profile", r.res?.rows.length === 0, JSON.stringify(r));

// missions are checked against real activity and reset per period
r = await as("authenticated", NU, `select claim_reward('m3', 1, 1) as j`);
ok("mission cannot be claimed before it is done", !!r.err && r.err.includes("not complete"), JSON.stringify(r));
r = await as("authenticated", NU, `insert into journal_entries (user_id, instrument, direction, outcome, r_multiple) values ('${NU}','XAUUSD','long','win',2)`);
ok("user can log a journal trade", !r.err, r.err);
r = await as("authenticated", NU, `select claim_reward('m3', 1, 1) as j`);
ok("journal mission completes from a real entry", r.res?.rows[0].j.awarded_xp === 40, JSON.stringify(r));
r = await as("authenticated", NU, `select my_mission_status() as j`);
ok("my_mission_status reports login mission done", r.res?.rows[0].j.done.m1 === true, JSON.stringify(r));
r = await as("authenticated", NU, `select claim_reward('m1',0,0) as j`);
ok("daily mission claim awards xp", r.res?.rows[0].j.awarded_xp === 20 && r.res.rows[0].j.claimed_mission_ids.includes("m1"), JSON.stringify(r));
await db.exec(`update reward_claims set ref = 'm1@2000-01-01' where user_id='${NU}' and ref like 'm1@%'`);
r = await as("authenticated", NU, `select claim_reward('m1',0,0) as j`);
ok("daily mission can be claimed again on a new day", r.res?.rows[0].j.awarded_xp === 20, JSON.stringify(r));

// support tickets
r = await as("authenticated", NU, `insert into support_tickets (user_id,subject,message,status,admin_reply) values ('${NU}','Help me','Please assist','closed','fake') returning status, admin_reply, email`);
ok("ticket insert forces open status and records email", r.res?.rows[0].status === "open" && r.res.rows[0].admin_reply === null && r.res.rows[0].email === "new@x.com", JSON.stringify(r));
r = await as("authenticated", U.free, `select id from support_tickets`);
ok("users cannot read other users' tickets", r.res?.rows.length === 0, JSON.stringify(r));
r = await as("authenticated", U.admin, `select id from support_tickets`);
ok("admin can read all tickets", r.res?.rows.length === 1, JSON.stringify(r));
r = await as("authenticated", NU, `update support_tickets set admin_reply='x' where user_id='${NU}'`);
ok("non-admin cannot reply to tickets", r.res?.rowCount === 0 || !!r.err, JSON.stringify(r));
r = await as("authenticated", U.admin, `update support_tickets set admin_reply='On it', status='answered', replied_at=now() where user_id='${NU}' returning status`);
ok("admin can answer a ticket", r.res?.rows[0]?.status === "answered", JSON.stringify(r));
let lim; for (let i = 0; i < 6; i++) lim = await as("authenticated", NU, `insert into support_tickets (user_id,subject,message) values ('${NU}','Again ${i}','More text')`);
ok("ticket daily limit is enforced", !!lim.err && lim.err.includes("limit"), JSON.stringify(lim));

// billing, coach, admin
r = await as("authenticated", NU, `select * from stripe_events`);
ok("clients cannot read stripe_events", !!r.err || r.res.rows.length === 0, JSON.stringify(r));
r = await as("authenticated", NU, `select coach_take('${NU}', 3)`);
ok("coach_take is server only", !!r.err, JSON.stringify(r));
const take = async () => (await as("service_role", null, `select coach_take('${NU}', 2) n`)).res?.rows[0].n;
ok("coach_take counts then blocks at the limit", (await take()) === 1 && (await take()) === 2 && (await take()) === -1);
r = await as("authenticated", NU, `select admin_stats() j`);
ok("admin_stats rejects non-admins", !!r.err, JSON.stringify(r));
r = await as("authenticated", U.admin, `select admin_stats() j`);
ok("admin_stats works for admins", r.res?.rows[0].j.users >= 5 && r.res.rows[0].j.open_tickets >= 1, JSON.stringify(r));

// competitions and track record
r = await as("anon", null, `select count(*)::int c from competitions`);
ok("competitions are public and auto-created", r.res?.rows[0].c >= 3, JSON.stringify(r));
r = await as("authenticated", NU, `insert into competitions (id,name,type,starts_at,ends_at) values ('x','X','Weekly',now(),now()+interval '1 day')`);
ok("clients cannot create competitions", !!r.err, JSON.stringify(r));
r = await as("anon", null, `select closed_count, win_rate from signal_stats`);
ok("signal_stats is public and aggregate-only", !r.err && r.res.rows.length === 1, JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
