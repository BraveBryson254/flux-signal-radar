# Flux Signal Radar

Trading-signal platform: Next.js 16, Supabase (Postgres, Auth, RLS), Vercel. Signals come from the
QORETRADE AI MT5 EA through a signed webhook. Tiers: Free (one Gold signal a day), Basic, Pro, Elite.

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1     # Windows: everything, start to finish
```

Or: `npm install && npm run setup && npm run dev`, then `npm run deploy`.

- Beginner walkthrough: [docs/BEGINNER_GUIDE.md](docs/BEGINNER_GUIDE.md)
- Webhook contract: [docs/SIGNAL_INGEST.md](docs/SIGNAL_INGEST.md)
- EA integration: [docs/QORETRADE_INTEGRATION.md](docs/QORETRADE_INTEGRATION.md)
- Setup reference: [docs/SETUP.md](docs/SETUP.md)

What is real (backed by the database, enforced by Row Level Security): accounts and login (with password reset),
tiered signals, journal, academy progress, server-verified missions and rewards, community, competitions with real
dates, support tickets with admin replies, Stripe subscriptions, AI coach with per-tier daily limits, admin statistics.

`npm test` runs every automated check. `AGENTS.md` notes that Next.js 16 differs from older versions.
