# Database

Migrations are plain SQL, applied in filename order. Run them in the Supabase
SQL editor, or with the Supabase CLI (`supabase db push`).

| File | What it does |
|---|---|
| `…01_profile_hardening.sql` | Adds `profiles.role`; blocks browser writes to `tier`, `role`, `xp`, `level`, `coins`, `claimed_mission_ids`, `login_streak`, `trial_ends_at`, `referral_code`; adds `touch_login()` and `claim_reward()` (server-side rewards with caps) |
| `…02_signals.sql` | `signals` + `signal_events`, tier-gated RLS, Gold-only free-daily picker, delayed public teaser view, realtime publication, `journal_entries.signal_id` |
| `…03_signal_notifications.sql` | Fan-out of lifecycle events into `notifications`, honoring each user's preferences and tier |
| `…04_signal_ingest.sql` | `ingest_signal()`, `apply_signal_event()`, `expire_stale_signals()` (service role only) |

## Before you apply

These migrations were written without access to your live schema, and assume:

- `profiles.claimed_mission_ids` is `text[]`; `last_login_date` is `date` or `text`.
- `notifications.trade_id` is `text` (not `uuid`) and `notifications.type` accepts `'signal'`.
- `journal_entries`, `notifications`, `notification_preferences`, `profiles` exist as the app already uses them.

Check with `\d profiles` etc. first. Apply to a staging project before production.

## After you apply

1. Promote yourself: `update profiles set role = 'admin' where id = (select id from auth.users where email = 'you@example.com');`
2. Schedule expiry (optional): `select cron.schedule('expire-signals','*/5 * * * *','select public.expire_stale_signals()');`
3. Set `SUPABASE_SERVICE_ROLE_KEY` and `INGEST_HMAC_SECRET` (see `.env.local.example`).
4. `node scripts/ingest-smoke.mjs` should print four `OK` lines.

## Tests

```bash
npm run test:db       # applies every migration to in-memory Postgres (PGlite) and checks RLS, rewards, ingest
npm run test:ingest   # HMAC + payload validation
```

The DB tests stub Supabase's `auth` schema; they prove the SQL logic, not your
live project's settings.

## Known limits

- `claim_reward` caps what a client can claim, but cannot prove a game was
  actually played. Moving game results to a trusted server path is a follow-up.
- Notification fan-out is synchronous (fine for hundreds to low thousands of
  users); move it to a queue beyond that.
