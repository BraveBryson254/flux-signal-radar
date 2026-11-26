import { requireUser, json } from "@/server/auth";
import { supabaseAdmin } from "@/server/supabaseAdmin";
import { askClaude, COACH_DAILY_LIMIT, fallbackReply, parseTurns } from "@/server/coach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { messages: [{role, content}] } -> { reply, live, remaining } */
export async function POST(request: Request): Promise<Response> {
  const user = await requireUser(request);
  if (!user) return json(401, { error: "unauthorized" });

  const body = (await request.json().catch(() => null)) as { messages?: unknown } | null;
  const turns = parseTurns(body?.messages);
  if (!turns) return json(400, { error: "invalid_messages" });

  const limit = COACH_DAILY_LIMIT[user.tier];
  const { data: used, error } = await supabaseAdmin().rpc("coach_take", { p_user: user.id, p_limit: limit });
  if (error) {
    console.error("[coach] usage counter failed:", error.message);
    return json(500, { error: "usage_check_failed" });
  }
  if (used === -1) return json(429, { error: "daily_limit", limit });

  const last = turns[turns.length - 1].content;
  try {
    const reply = await askClaude(turns);
    return json(200, { reply: reply ?? fallbackReply(last), live: reply !== null, remaining: limit - (used as number) });
  } catch (e) {
    console.error("[coach] model call failed:", e);
    return json(200, { reply: fallbackReply(last), live: false, remaining: limit - (used as number) });
  }
}
