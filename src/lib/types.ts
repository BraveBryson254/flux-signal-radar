export type Direction = "long" | "short";

export type Session = "asian" | "london" | "new-york";

export type KnownStrategyId =
  | "smc"
  | "ict"
  | "wyckoff"
  | "snr"
  | "r-multiple"
  | "propfirm";

/** Known ids get a catalog entry in mockData.strategies; the engine may
 * emit others, which the UI renders as plain tags. */
export type StrategyId = KnownStrategyId | (string & {});

export type SignalStatus =
  | "pending"
  | "active"
  | "tp1"
  | "breakeven"
  | "tp2"
  | "closed"
  | "cancelled"
  | "expired";

export type SignalResult = "win" | "loss" | "breakeven";

export type AssetClass = "forex" | "metals" | "indices" | "crypto";

export interface Strategy {
  id: StrategyId;
  label: string;
  short: string;
  description: string;
}

export interface Signal {
  id: string;
  instrument: string;
  assetClass: AssetClass;
  direction: Direction;
  confluence: number; // 0-100
  session: Session;
  timeframe: string;
  strategies: StrategyId[];
  riskReward: number; // e.g. 2.4
  entry: number;
  stop: number;
  target: number;
  detectedAt: string; // ISO-ish label, e.g. "2m ago"
  trend: number[]; // recent normalized price points, oldest to newest, for the sparkline

  // ---- Fields populated by the live engine (all optional so mock data still fits)
  /** Primary key in the signals table. */
  uuid?: string;
  /** The engine's own id for this signal; the idempotency key. */
  engineId?: string;
  status?: SignalStatus;
  result?: SignalResult;
  /** Realized R once the trade has closed. */
  realizedR?: number;
  /** Second take-profit, when the engine defines one. */
  target2?: number;
  orderType?: "market" | "limit" | "stop";
  /** ISO timestamp; `detectedAt` is the human label derived from it. */
  publishedAt?: string;
  isFreeDaily?: boolean;
  /** True for delayed teaser rows: price levels are withheld by the database. */
  locked?: boolean;
}
