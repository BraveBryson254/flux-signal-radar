import type { Tier } from "../lib/tiers";

/** Messages a user may send to the coach per UTC day, by effective tier. */
export const COACH_DAILY_LIMIT: Record<Tier, number> = { free: 5, basic: 25, pro: 60, elite: 150 };

export const COACH_MAX_MESSAGES = 12;
export const COACH_MAX_CHARS = 2000;

export interface CoachTurn {
  role: "user" | "assistant";
  content: string;
}

/** Validates and trims the chat history sent by the browser. */
export function parseTurns(input: unknown): CoachTurn[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const turns: CoachTurn[] = [];
  for (const t of input.slice(-COACH_MAX_MESSAGES)) {
    if (!t || typeof t !== "object") return null;
    const { role, content } = t as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim().slice(0, COACH_MAX_CHARS);
    if (!text) return null;
    turns.push({ role, content: text });
  }
  // Anthropic requires the conversation to start with, and end on, a user turn.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns.length && turns[turns.length - 1].role === "user" ? turns : null;
}

export const COACH_SYSTEM = [
  "You are the Flux AI Trading Coach inside the Flux Signal Radar web app.",
  "You teach trading concepts (market structure, liquidity, SMC/ICT, risk and position sizing, journaling, psychology) and review trades the user describes.",
  "Be concise: at most about 180 words, plain language, short paragraphs.",
  "Never promise profits, never tell the user to take a specific live trade, and never claim to know where price will go.",
  "Stress fixed small risk per trade. If asked for financial advice, say you give education, not personal advice.",
  "If the user pastes details of a trade, assess: higher-timeframe context, entry reason, stop placement, risk-to-reward, and execution against plan.",
].join(" ");

/** Offline answers used only when no ANTHROPIC_API_KEY is configured. */
export function fallbackReply(input: string): string {
  const q = input.toLowerCase();
  if (q.includes("fair value gap") || q.includes("fvg")) {
    return "A fair value gap is an imbalance left when price moves so fast that it skips a range of prices: a gap between the wick of one candle and the wick two candles later. Traders watch them as areas price may revisit. Treat them as points of interest, not guaranteed reversals.";
  }
  if (q.includes("stop") && (q.includes("sweep") || q.includes("hunt"))) {
    return "If price hit your stop and then reversed, the stop was probably resting at an obvious level where many others placed theirs. Place stops where structure protects them, not at the level everyone can see.";
  }
  if (q.includes("siz") || q.includes("risk")) {
    return "Risk a small, fixed fraction of the account per trade, commonly 0.5 to 1 percent. On gold the stop is usually wider, so shrink the position size to keep the money at risk constant.";
  }
  if (q.includes("consisten")) {
    return "Consistency is process, not feeling: same setup, same risk, same execution, then measure how often you followed the plan. Journal whether it was a good trade, separately from whether it won.";
  }
  return "Anchor each decision to higher-timeframe structure, keep risk fixed and small, and judge trades on process rather than outcome. (The live AI coach is not connected on this server yet, so this is a general answer.)";
}

/** Calls the Anthropic Messages API. Returns null when no key is configured. */
export async function askClaude(turns: CoachTurn[], env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const key = env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      max_tokens: 500,
      system: COACH_SYSTEM,
      messages: turns,
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}`);
  const data = (await res.json()) as { content?: { type: string; text?: string }[] };
  const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  if (!text) throw new Error("empty model reply");
  return text;
}
