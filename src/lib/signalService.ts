import { supabase } from "./supabaseClient";
import { mockSignals } from "./mockData";
import { timeAgo } from "./timeAgo";
import type { AssetClass, Session, Signal, SignalResult, SignalStatus } from "./types";

/**
 * Signals come from the QORETRADE engine via /api/signals/ingest and are
 * read here through Supabase. Row Level Security decides what each viewer
 * may see; this file never filters by tier itself.
 *
 *   signed-out / free  -> the free daily Gold signal in full + a delayed teaser
 *                         (no price levels) of everything else
 *   paid tiers         -> every signal their tier covers
 *
 * Set NEXT_PUBLIC_MOCK_SIGNALS=true to use the bundled sample signals for
 * local demos. It is never on by default.
 */

const USE_MOCK = process.env.NEXT_PUBLIC_MOCK_SIGNALS === "true";

export interface SignalRow {
  id: string;
  engine_id: string;
  instrument: string;
  asset_class: AssetClass;
  direction: "long" | "short";
  order_type: "market" | "limit" | "stop";
  confluence: number;
  session: Session;
  timeframe: string;
  strategies: string[];
  risk_reward: number | string;
  entry: number | string;
  stop: number | string;
  target: number | string;
  target2: number | string | null;
  trend: number[] | null;
  status: SignalStatus;
  result: SignalResult | null;
  realized_r: number | string | null;
  is_free_daily: boolean;
  published_at: string;
}

export type TeaserRow = Pick<
  SignalRow,
  | "id" | "instrument" | "asset_class" | "direction" | "confluence" | "session"
  | "timeframe" | "strategies" | "risk_reward" | "status" | "result" | "published_at"
> & { realized_r: number | string | null };

const num = (v: number | string | null | undefined): number => (v == null ? 0 : Number(v));

export function rowToSignal(row: SignalRow, now: number = Date.now()): Signal {
  return {
    id: row.id,
    uuid: row.id,
    engineId: row.engine_id,
    instrument: row.instrument,
    assetClass: row.asset_class,
    direction: row.direction,
    orderType: row.order_type,
    confluence: row.confluence,
    session: row.session,
    timeframe: row.timeframe,
    strategies: row.strategies ?? [],
    riskReward: num(row.risk_reward),
    entry: num(row.entry),
    stop: num(row.stop),
    target: num(row.target),
    target2: row.target2 == null ? undefined : num(row.target2),
    detectedAt: timeAgo(row.published_at, now),
    publishedAt: row.published_at,
    trend: row.trend ?? [],
    status: row.status,
    result: row.result ?? undefined,
    realizedR: row.realized_r == null ? undefined : num(row.realized_r),
    isFreeDaily: row.is_free_daily,
  };
}

export function teaserToSignal(row: TeaserRow, now: number = Date.now()): Signal {
  return {
    id: row.id,
    uuid: row.id,
    instrument: row.instrument,
    assetClass: row.asset_class,
    direction: row.direction,
    confluence: row.confluence,
    session: row.session,
    timeframe: row.timeframe,
    strategies: row.strategies ?? [],
    riskReward: num(row.risk_reward),
    entry: 0,
    stop: 0,
    target: 0,
    detectedAt: timeAgo(row.published_at, now),
    publishedAt: row.published_at,
    trend: [],
    status: row.status,
    result: row.result ?? undefined,
    realizedR: row.realized_r == null ? undefined : num(row.realized_r),
    locked: true,
  };
}

export interface RawSignals {
  full: SignalRow[];
  teaser: TeaserRow[];
}

export async function fetchRawSignals(limit = 50): Promise<RawSignals> {
  if (USE_MOCK) return { full: [], teaser: [] };

  const [full, teaser] = await Promise.all([
    supabase.from("signals").select("*").order("published_at", { ascending: false }).limit(limit),
    supabase
      .from("signals_teaser")
      .select("id, instrument, asset_class, direction, confluence, session, timeframe, strategies, risk_reward, status, result, realized_r, published_at")
      .order("published_at", { ascending: false })
      .limit(limit),
  ]);

  return {
    // Signed-out visitors get an RLS-filtered empty set, not an error.
    full: full.error ? [] : ((full.data ?? []) as SignalRow[]),
    teaser: teaser.error ? [] : ((teaser.data ?? []) as TeaserRow[]),
  };
}

/**
 * Full rows win; teaser rows fill in what the viewer's tier does not cover.
 * Newest first.
 */
export function mergeSignals(raw: RawSignals, now: number = Date.now()): Signal[] {
  if (USE_MOCK) return mockSignals;
  const owned = new Set(raw.full.map((r) => r.id));
  const merged = [
    ...raw.full.map((r) => rowToSignal(r, now)),
    ...raw.teaser.filter((t) => !owned.has(t.id)).map((t) => teaserToSignal(t, now)),
  ];
  return merged.sort(
    (a, b) => new Date(b.publishedAt ?? 0).getTime() - new Date(a.publishedAt ?? 0).getTime()
  );
}

const listeners = new Set<() => void>();
let sharedChannel: ReturnType<typeof supabase.channel> | null = null;

/**
 * Calls back whenever a signal the viewer can see changes. Many components on
 * one page may subscribe; they share a single realtime channel, which is closed
 * when the last one unsubscribes.
 */
export function subscribeSignals(onChange: () => void): () => void {
  if (USE_MOCK) return () => {};
  listeners.add(onChange);
  if (!sharedChannel) {
    sharedChannel = supabase
      .channel("signals-feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "signals" }, () => {
        listeners.forEach((fn) => fn());
      })
      .subscribe();
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && sharedChannel) {
      void supabase.removeChannel(sharedChannel);
      sharedChannel = null;
    }
  };
}

/** Gold = XAU* / GOLD* on the metals class. Mirrors is_gold() in SQL. */
export function isGoldSignal(s: Pick<Signal, "instrument" | "assetClass">): boolean {
  return s.assetClass === "metals" && /^(XAU|GOLD)/.test(s.instrument);
}

/** Admin: make `signalId` today's free-tier signal (Gold only). */
export async function setFreeDaily(signalId: string): Promise<string | null> {
  const { error } = await supabase.rpc("set_free_daily", { p_signal: signalId });
  return error ? error.message : null;
}

export const isMockSignals = USE_MOCK;
