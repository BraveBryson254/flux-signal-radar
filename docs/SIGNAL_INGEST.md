# Signal ingest contract

The QORETRADE engine publishes signals to the site with one HTTPS endpoint:

    POST /api/signals/ingest        (Content-Type: application/json)

It is idempotent. Resending the same signal or event is safe and creates no
duplicates and no extra notifications, so the EA can retry freely.

## Authentication

Every request carries two headers:

| Header              | Value                                                        |
|---------------------|--------------------------------------------------------------|
| `X-Flux-Timestamp`  | Unix time in seconds (UTC), 10 digits                        |
| `X-Flux-Signature`  | hex `HMAC-SHA256(secret, timestamp + "." + rawBody)`         |

`rawBody` is the exact bytes sent. The timestamp must be within 5 minutes of
server time (use `TimeGMT()` on the EA, not broker time). The secret is
`INGEST_HMAC_SECRET`; keep it in the EA inputs / terminal only, never in a
repo. Any authentication failure returns `401 {"error":"unauthorized"}`.

In MT5, add the site origin under *Tools -> Options -> Expert Advisors ->
Allow WebRequest for listed URL*. `WebRequest` does not run in the Strategy
Tester, so ingestion is live-only.

## 1. Publish a signal

```json
{
  "type": "signal",
  "engine_id": "QT-XAUUSD-H1-20261124-1200",
  "engine_version": "S36",
  "instrument": "XAUUSD",
  "asset_class": "metals",
  "direction": "long",
  "order_type": "limit",
  "confluence": 84,
  "session": "london",
  "timeframe": "H1",
  "strategies": ["ict", "snr"],
  "entry": 2412.4,
  "stop": 2406.8,
  "target": 2429.2,
  "target2": 2440.0,
  "risk_reward": 3.0,
  "trend": [0.3, 0.35, 0.4, 0.5, 0.6],
  "min_tier": "basic",
  "published_at": "2026-11-24T12:00:00Z",
  "expires_at": "2026-11-24T16:00:00Z",
  "meta": { "regime": "trend", "grade": "A" }
}
```

| Field | Required | Rules |
|---|---|---|
| `engine_id` | yes | `[A-Za-z0-9._:-]{1,64}`. The idempotency key, unique per signal. |
| `instrument` | yes | `[A-Z0-9._-]{2,20}` (upper-cased). Use the plain name, not the broker suffix (`XAUUSD`, not `XAUUSD.m`). |
| `asset_class` | yes | `forex` `metals` `indices` `crypto` |
| `direction` | yes | `long` `short` |
| `order_type` | no | `market` (default) `limit` `stop` |
| `confluence` | yes | 0-100 (rounded to an integer) |
| `session` | yes | `asian` `london` `new-york` |
| `timeframe` | yes | `M1 M5 M15 M30 H1 H4 D1 W1` |
| `entry` `stop` `target` | yes | Positive numbers. Long: `stop < entry < target`. Short: reversed. |
| `target2` | no | Beyond `target` in the trade direction. |
| `risk_reward` | no | Derived to TP1 if omitted. If sent, must be within 25% of the R:R to TP1 or TP2. |
| `strategies` | no | Up to 12 ids, `[a-z0-9_-]{1,32}`. Known ids get a nice label; others show upper-cased. |
| `trend` | no | Up to 60 numbers for the sparkline, oldest first. |
| `min_tier` | no | `free` `basic` (default) `pro` `elite`. Lowest plan that sees the full signal. |
| `published_at` | no | ISO-8601, not in the future. Defaults to now. |
| `expires_at` | no | After `published_at`. Pending signals past this become `expired`. |
| `meta` | no | Free-form object, 4 KB max. Stored, not displayed yet. |
| `engine_version` | no | Up to 32 chars. |

Unknown fields are ignored. In particular a payload cannot set `status`,
`is_free_daily` or anything else the server owns.

Response: `200 {"ok":true,"created":true,"duplicate":false,"id":"<uuid>"}`.
A resend returns `created:false, duplicate:true`.

**Free daily signal (Gold only).** The first Gold signal each UTC day with
`confluence >= 75` becomes the free-tier signal. Gold means `asset_class:
"metals"` and an `instrument` starting `XAU` or `GOLD`. Other markets are never
free, whatever their confluence. Admins can swap it for another Gold signal from
`/admin`; the database rejects a non-Gold free signal.

## 2. Report a lifecycle event

```json
{
  "type": "event",
  "engine_id": "QT-XAUUSD-H1-20261124-1200",
  "event_id": "tp1-1",
  "event": "tp1",
  "price": 2429.2,
  "r": 1.5,
  "note": "Partial closed",
  "occurred_at": "2026-11-24T13:10:00Z"
}
```

`event` is one of `entry` `activated` `tp1` `breakeven` `tp2` `closed`
`cancelled` (`published` is created automatically with the signal). `event_id`
must be unique per event within a signal. Send `r` (realized R) on `closed`;
it sets `result` to `win` (> 0.05), `loss` (< -0.05) or `breakeven`.

Status only moves forward (`pending -> active -> tp1 -> breakeven -> tp2 ->
closed`) and `closed` / `cancelled` are final. A late or replayed event is
stored but cannot rewind the signal and does not notify users.

Responses: `200 {"ok":true,"applied":true,"status":"tp1"}`, or
`404 unknown_signal` if the signal was never sent (send the signal first).

## Errors

| Code | Meaning |
|---|---|
| 401 | Bad or missing signature, or timestamp outside the 5-minute window |
| 400 | Body is not JSON |
| 413 | Body over 32 KB |
| 422 | Validation failed; `details` lists every problem |
| 404 | Event for an unknown `engine_id` |
| 500 | Database error (safe to retry) |
| 503 | Server has no `INGEST_HMAC_SECRET` configured |

## Trying it

```bash
INGEST_URL=http://localhost:3000/api/signals/ingest \
INGEST_HMAC_SECRET=<your secret> \
node scripts/ingest-smoke.mjs
```
