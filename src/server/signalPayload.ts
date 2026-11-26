/**
 * Validation for the engine's webhook payloads. Pure, dependency-free.
 * See docs/SIGNAL_INGEST.md for the contract.
 */

export const ASSET_CLASSES = ["forex", "metals", "indices", "crypto"] as const;
export const SESSIONS = ["asian", "london", "new-york"] as const;
export const TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"] as const;
export const ORDER_TYPES = ["market", "limit", "stop"] as const;
export const MIN_TIERS = ["free", "basic", "pro", "elite"] as const;
export const EVENT_TYPES = ["entry", "activated", "tp1", "breakeven", "tp2", "closed", "cancelled"] as const;

export interface SignalPayload {
  type: "signal";
  engine_id: string;
  engine_version?: string;
  instrument: string;
  asset_class: (typeof ASSET_CLASSES)[number];
  direction: "long" | "short";
  order_type: (typeof ORDER_TYPES)[number];
  confluence: number;
  session: (typeof SESSIONS)[number];
  timeframe: (typeof TIMEFRAMES)[number];
  strategies: string[];
  risk_reward: number;
  entry: number;
  stop: number;
  target: number;
  target2?: number;
  trend: number[];
  min_tier: (typeof MIN_TIERS)[number];
  meta: Record<string, unknown>;
  published_at?: string;
  expires_at?: string;
}

export interface EventPayload {
  type: "event";
  engine_id: string;
  event_id: string;
  event: (typeof EVENT_TYPES)[number];
  price?: number;
  r?: number;
  note?: string;
  occurred_at?: string;
}

export type IngestPayload = SignalPayload | EventPayload;
export type ParseResult = { ok: true; value: IngestPayload } | { ok: false; errors: string[] };

const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const INSTRUMENT_RE = /^[A-Z0-9._-]{2,20}$/;
const STRATEGY_RE = /^[a-z0-9_-]{1,32}$/;
const MAX_FUTURE_MS = 5 * 60_000;
const MAX_META_BYTES = 4096;
const MAX_PRICE = 1e12;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function oneOf<T extends readonly string[]>(list: T, v: unknown): v is T[number] {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

function parseDate(v: unknown, field: string, errors: string[], allowFuture = false, nowMs = Date.now()): string | undefined {
  if (v === undefined || v === null) return undefined;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) {
    errors.push(`${field} must be an ISO-8601 timestamp`);
    return undefined;
  }
  if (!allowFuture && t > nowMs + MAX_FUTURE_MS) {
    errors.push(`${field} is in the future`);
    return undefined;
  }
  return new Date(t).toISOString();
}

function price(v: unknown, field: string, errors: string[]): number {
  if (!isNum(v) || v <= 0 || v >= MAX_PRICE) {
    errors.push(`${field} must be a positive number`);
    return NaN;
  }
  return v;
}

export function parseIngest(body: unknown, nowMs: number = Date.now()): ParseResult {
  if (!isObj(body)) return { ok: false, errors: ["body must be a JSON object"] };
  const errors: string[] = [];

  if (typeof body.engine_id !== "string" || !ID_RE.test(body.engine_id)) {
    errors.push("engine_id must match [A-Za-z0-9._:-]{1,64}");
  }
  const engine_id = String(body.engine_id);

  if (body.type === "event") {
    if (typeof body.event_id !== "string" || !ID_RE.test(body.event_id)) {
      errors.push("event_id must match [A-Za-z0-9._:-]{1,64}");
    }
    if (!oneOf(EVENT_TYPES, body.event)) errors.push(`event must be one of ${EVENT_TYPES.join(", ")}`);
    if (body.price !== undefined && body.price !== null && (!isNum(body.price) || body.price <= 0 || body.price >= MAX_PRICE)) {
      errors.push("price must be a positive number");
    }
    if (body.r !== undefined && body.r !== null && (!isNum(body.r) || Math.abs(body.r) > 50)) {
      errors.push("r must be a number between -50 and 50");
    }
    if (body.note !== undefined && body.note !== null && (typeof body.note !== "string" || body.note.length > 280)) {
      errors.push("note must be a string of at most 280 characters");
    }
    const occurred_at = parseDate(body.occurred_at, "occurred_at", errors, false, nowMs);
    if (errors.length) return { ok: false, errors };
    return {
      ok: true,
      value: {
        type: "event",
        engine_id,
        event_id: body.event_id as string,
        event: body.event as EventPayload["event"],
        price: isNum(body.price) ? body.price : undefined,
        r: isNum(body.r) ? body.r : undefined,
        note: typeof body.note === "string" ? body.note : undefined,
        occurred_at,
      },
    };
  }

  if (body.type !== "signal") {
    return { ok: false, errors: ['type must be "signal" or "event"', ...errors] };
  }

  const instrument = typeof body.instrument === "string" ? body.instrument.toUpperCase() : "";
  if (!INSTRUMENT_RE.test(instrument)) errors.push("instrument must match [A-Z0-9._-]{2,20}");
  if (!oneOf(ASSET_CLASSES, body.asset_class)) errors.push(`asset_class must be one of ${ASSET_CLASSES.join(", ")}`);
  if (body.direction !== "long" && body.direction !== "short") errors.push('direction must be "long" or "short"');
  const order_type = body.order_type === undefined ? "market" : body.order_type;
  if (!oneOf(ORDER_TYPES, order_type)) errors.push(`order_type must be one of ${ORDER_TYPES.join(", ")}`);
  if (!isNum(body.confluence) || body.confluence < 0 || body.confluence > 100) {
    errors.push("confluence must be a number between 0 and 100");
  }
  if (!oneOf(SESSIONS, body.session)) errors.push(`session must be one of ${SESSIONS.join(", ")}`);
  if (!oneOf(TIMEFRAMES, body.timeframe)) errors.push(`timeframe must be one of ${TIMEFRAMES.join(", ")}`);
  const min_tier = body.min_tier === undefined ? "basic" : body.min_tier;
  if (!oneOf(MIN_TIERS, min_tier)) errors.push(`min_tier must be one of ${MIN_TIERS.join(", ")}`);
  if (body.engine_version !== undefined && body.engine_version !== null &&
      (typeof body.engine_version !== "string" || body.engine_version.length > 32)) {
    errors.push("engine_version must be a string of at most 32 characters");
  }

  let strategies: string[] = [];
  if (body.strategies !== undefined) {
    if (!Array.isArray(body.strategies) || body.strategies.length > 12) {
      errors.push("strategies must be an array of at most 12 ids");
    } else {
      strategies = body.strategies.map((s) => (typeof s === "string" ? s.toLowerCase() : ""));
      if (strategies.some((s) => !STRATEGY_RE.test(s))) errors.push("strategies ids must match [a-z0-9_-]{1,32}");
    }
  }

  let trend: number[] = [];
  if (body.trend !== undefined) {
    if (!Array.isArray(body.trend) || body.trend.length > 60 || !body.trend.every(isNum)) {
      errors.push("trend must be an array of at most 60 finite numbers");
    } else {
      trend = body.trend as number[];
    }
  }

  let meta: Record<string, unknown> = {};
  if (body.meta !== undefined) {
    if (!isObj(body.meta) || Buffer.byteLength(JSON.stringify(body.meta)) > MAX_META_BYTES) {
      errors.push(`meta must be an object of at most ${MAX_META_BYTES} bytes`);
    } else {
      meta = body.meta;
    }
  }

  const entry = price(body.entry, "entry", errors);
  const stop = price(body.stop, "stop", errors);
  const target = price(body.target, "target", errors);
  let target2: number | undefined;
  if (body.target2 !== undefined && body.target2 !== null) target2 = price(body.target2, "target2", errors);

  // Level coherence, mirrored by CHECK constraints in the database.
  if (!errors.length) {
    if (body.direction === "long") {
      if (!(stop < entry && entry < target)) errors.push("long requires stop < entry < target");
      if (target2 !== undefined && !(target2 > target)) errors.push("long requires target2 > target");
    } else {
      if (!(stop > entry && entry > target)) errors.push("short requires stop > entry > target");
      if (target2 !== undefined && !(target2 < target)) errors.push("short requires target2 < target");
    }
  }

  // R:R may be omitted (derived to TP1). If given it must match TP1 or TP2 within 25%.
  let risk_reward = NaN;
  if (!errors.length) {
    const risk = Math.abs(entry - stop);
    const rrTp1 = Math.abs(target - entry) / risk;
    const rrTp2 = target2 !== undefined ? Math.abs(target2 - entry) / risk : undefined;
    if (body.risk_reward === undefined || body.risk_reward === null) {
      risk_reward = Number(rrTp1.toFixed(2));
    } else if (!isNum(body.risk_reward) || body.risk_reward <= 0 || body.risk_reward > 100) {
      errors.push("risk_reward must be a number between 0 and 100");
    } else {
      const given = body.risk_reward;
      const close = (rr: number) => Math.abs(given - rr) / rr <= 0.25;
      if (!close(rrTp1) && !(rrTp2 !== undefined && close(rrTp2))) {
        errors.push(`risk_reward ${given} does not match the price levels (TP1 gives ${rrTp1.toFixed(2)}${rrTp2 !== undefined ? `, TP2 gives ${rrTp2.toFixed(2)}` : ""})`);
      }
      risk_reward = given;
    }
  }

  const published_at = parseDate(body.published_at, "published_at", errors, false, nowMs);
  const expires_at = parseDate(body.expires_at, "expires_at", errors, true, nowMs);
  if (published_at && expires_at && Date.parse(expires_at) <= Date.parse(published_at)) {
    errors.push("expires_at must be after published_at");
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    value: {
      type: "signal",
      engine_id,
      engine_version: typeof body.engine_version === "string" ? body.engine_version : undefined,
      instrument,
      asset_class: body.asset_class as SignalPayload["asset_class"],
      direction: body.direction as SignalPayload["direction"],
      order_type: order_type as SignalPayload["order_type"],
      confluence: Math.round(body.confluence as number),
      session: body.session as SignalPayload["session"],
      timeframe: body.timeframe as SignalPayload["timeframe"],
      strategies,
      risk_reward,
      entry,
      stop,
      target,
      target2,
      trend,
      min_tier: min_tier as SignalPayload["min_tier"],
      meta,
      published_at,
      expires_at,
    },
  };
}
