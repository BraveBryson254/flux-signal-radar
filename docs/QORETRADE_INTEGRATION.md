# QORETRADE AI -> Flux Signal Radar (EA side)

The EA files live in the separate `qoretrade-ea-flux-bridge.zip`, NOT in this
website repo (keep your EA source out of GitHub/Vercel).

## What the bridge does

It reports what the EA already did. It never changes an order, gate or size.

| EA moment | Hook | Flux call |
|---|---|---|
| A position is filled | `QoreFluxOnTradeOpened(ticket)` (EventLogger.mqh, beside the Telegram hook) | `signal` + `entry` event |
| A partial close | `QoreFluxOnExit(..., stillOpen=true)` (OnTradeTransaction, beside the Telegram hook) | 1st partial = `tp1`, 2nd = `tp2`, plus one `breakeven` once the SL reaches entry |
| Final close | `QoreFluxOnExit(..., stillOpen=false)` | `closed` with realised R |
| Every 250 ms | `QoreFluxOnTimer()` (OnTimer in MAGuardian.mqh) | sends the outbox |

Messages are appended to `MQL5\Files\QoreFlux\outbox_<login>_<symbol>.jsonl`
(terminal common folder) and sent from OnTimer, oldest first. A slow network
never delays trade handling; a restart or outage loses nothing.

## Field mapping

| Flux field | Source |
|---|---|
| `engine_id` | `QT-<symbol without suffix>-<account login>-<position ticket>` |
| `instrument` | broker symbol without `.m` / `.std` / `.ecn` |
| `asset_class` | by symbol: XAU/XAG -> metals, BTC/ETH -> crypto, US30/US100/NAS/DAX/WTI/OIL -> indices, else forex |
| `direction`, `entry`, `stop` | position open price and SL |
| `target` (TP1) | entry +/- `InpPartialRR` x risk (the EA's partial level), or the TP if no partial |
| `target2` | the position's TP (final target) when it is beyond TP1 |
| `risk_reward` | R to the final target |
| `confluence` | `compositeScore` from the EA's entry context (0-100); 50 and `meta.unscored=true` if the EA has none |
| `session` | EA session name, else GMT hour |
| `strategies` | from the context strategy name: snr, ict, fib, trendpb, wyckoff, alchemist, else a cleaned id |
| `order_type` | market / limit / stop from the opening order |

## Rules worth knowing

- Only filled positions are published (not "ideas" or briefing levels).
- If SL or TP is not attached yet, the bridge retries for 90 seconds, then skips.
- Free Gold slot: automatic. The database marks the first Gold (`XAU*`/`GOLD*`)
  signal of each UTC day with confluence >= 75 as the free signal. Silver is not Gold.
- `WebRequest` does not run in the Strategy Tester; the bridge disables itself there.
- Status never goes backwards, so retries and replays are safe.

## Status of the code

Statically checked and the payloads were tested against the real ingest route
(signal, entry, tp1, breakeven, closed, replay, bad secret, free-Gold rule).
It has NOT been compiled in MetaEditor here. Compile it (F7) and send me any
error text.
