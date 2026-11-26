# Setup

Use the one-command installer. The step-by-step version for beginners is in
[BEGINNER_GUIDE.md](./BEGINNER_GUIDE.md). Short version:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

or, if Node 22.18+ is already installed:

```powershell
npm install
npm run setup     # writes .env.local, installs the database, creates your admin
npm run dev       # http://localhost:3000
npm run deploy    # Vercel
```

## Database

`supabase/migrations/` holds every migration, in order (00 base tables and signup trigger, 01 rewards and
profile guards, 02 signals and tiers, 03 notifications, 04 ingest, 05 support / coach / competitions / stats,
99 grants). `npm run db:bundle` concatenates them into `supabase/all_migrations.sql`, which you can also paste
into the Supabase SQL editor. All migrations are idempotent and the installer applies them in one transaction.

## Tests

`npm test` runs the ingest, billing and coach unit tests, the installer tests (including a real Postgres
connection with rollback), and the database suite (RLS, tiers, signup trigger, missions, support, admin,
idempotent re-install).
