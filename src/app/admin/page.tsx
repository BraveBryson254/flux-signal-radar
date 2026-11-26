"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { useAuth } from "@/lib/mockAuth";
import { useSignals } from "@/lib/useSignals";
import { isGoldSignal, setFreeDaily } from "@/lib/signalService";
import { tiers } from "@/lib/tiers";
import { supabase } from "@/lib/supabaseClient";

interface AdminStats {
  users: number;
  signups_7d: number;
  active_trials: number;
  tiers: Record<"free" | "basic" | "pro" | "elite", number>;
  mrr: number;
  open_tickets: number;
  signals_total: number;
  signals_active: number;
}

interface AdminTicket {
  id: string;
  email: string | null;
  category: string;
  subject: string;
  message: string;
  status: "open" | "answered" | "closed";
  admin_reply: string | null;
  created_at: string;
}

export default function AdminPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const { signals, refresh } = useSignals(20);
  const [message, setMessage] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [replies, setReplies] = useState<Record<string, string>>({});

  // UI gate only. The database is what enforces admin-only writes (RLS +
  // set_free_daily checks profiles.role), so this just avoids showing the
  // page to people who cannot use it.
  const isAdmin = user?.role === "admin";
  useEffect(() => {
    if (!isLoading && !isAdmin) router.replace(user ? "/dashboard" : "/login");
  }, [isLoading, isAdmin, user, router]);

  const loadAdmin = useCallback(async () => {
    const [{ data: st }, { data: tk }] = await Promise.all([
      supabase.rpc("admin_stats"),
      supabase
        .from("support_tickets")
        .select("id,email,category,subject,message,status,admin_reply,created_at")
        .order("created_at", { ascending: false })
        .limit(30),
    ]);
    setStats((st as AdminStats | null) ?? null);
    setTickets((tk as AdminTicket[] | null) ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAdmin) void loadAdmin();
  }, [isAdmin, loadAdmin]);

  const reply = async (id: string) => {
    const text = (replies[id] ?? "").trim();
    if (!text) return;
    const { error } = await supabase
      .from("support_tickets")
      .update({ admin_reply: text, status: "answered", replied_at: new Date().toISOString() })
      .eq("id", id);
    setMessage(error ? error.message : "Reply sent.");
    if (!error) {
      setReplies((r) => ({ ...r, [id]: "" }));
      await loadAdmin();
    }
  };

  if (isLoading || !isAdmin) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="font-mono text-xs text-text-faint">LOADING...</p>
      </main>
    );
  }

  const unlocked = signals.filter((s) => !s.locked);
  const todaysFreeSignal = unlocked.find((s) => s.isFreeDaily);

  const makeFree = async (uuid: string) => {
    const err = await setFreeDaily(uuid);
    setMessage(err ?? "Free-tier signal updated.");
    if (!err) await refresh();
  };

  return (
    <main>
      <Header />
      <div className="mx-auto max-w-6xl px-6 pt-28 pb-20">
        <h1 className="mb-1 font-display text-2xl font-semibold text-text">Admin</h1>
        <p className="mb-10 font-mono text-xs text-text-faint">
          Internal view. Numbers come straight from the database.
        </p>

        {/* Top stats — all computed in the database (admin_stats) */}
        <div className="mb-10 grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="Total users" value={stats ? stats.users.toLocaleString() : "…"} />
          <StatCard label="MRR (active subs)" value={stats ? `$${stats.mrr.toLocaleString()}` : "…"} />
          <StatCard label="Signups, last 7 days" value={stats ? stats.signups_7d.toString() : "…"} />
          <StatCard label="Open support tickets" value={stats ? stats.open_tickets.toString() : "…"} />
        </div>

        <section className="mb-10">
          <h2 className="mb-4 font-display text-lg font-semibold text-text">Users by tier</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {tiers.map((t, i) => (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className="rounded-lg border border-border bg-panel p-5"
              >
                <p className="font-mono text-xs text-text-faint">{t.name.toUpperCase()}</p>
                <p className="mt-2 font-display text-2xl font-semibold text-text">{stats ? stats.tiers[t.id] : "…"}</p>
                {t.id === "free" && stats && (
                  <p className="mt-1 font-mono text-xs text-text-muted">{stats.active_trials} on a trial</p>
                )}
              </motion.div>
            ))}
          </div>
        </section>

        {/* Signals — live data. One Gold signal per UTC day is the free-tier
            signal; the database auto-picks the first Gold one at 75%+ confluence. */}
        <section className="mb-10">
          <h2 className="mb-4 font-display text-lg font-semibold text-text">Signals</h2>
          <div className="mb-3 rounded-lg border border-border bg-panel p-5">
            <p className="font-mono text-xs text-text-faint">TODAY&apos;S FREE-TIER SIGNAL (GOLD)</p>
            <p className="mt-2 font-display text-lg font-semibold text-text">
              {todaysFreeSignal
                ? `${todaysFreeSignal.instrument} — ${todaysFreeSignal.direction.toUpperCase()}`
                : "No Gold signal selected yet"}
            </p>
            {todaysFreeSignal && (
              <p className="font-mono text-xs text-text-faint">
                Confluence {todaysFreeSignal.confluence}% · {todaysFreeSignal.detectedAt}
              </p>
            )}
            {message && <p className="mt-2 font-mono text-xs text-accent">{message}</p>}
          </div>
          <div className="divide-y divide-border rounded-lg border border-border bg-panel">
            {unlocked.length === 0 && (
              <p className="px-5 py-4 font-body text-sm text-text-muted">No signals ingested yet.</p>
            )}
            {unlocked.map((sig) => (
              <div key={sig.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="font-body text-sm text-text">
                    {sig.instrument} {sig.direction.toUpperCase()} · {sig.timeframe} · {sig.confluence}%
                  </p>
                  <p className="font-mono text-xs text-text-faint">
                    {sig.status ?? "—"} · {sig.detectedAt}
                    {sig.isFreeDaily ? " · FREE" : ""}
                  </p>
                </div>
                {!sig.isFreeDaily && sig.uuid && isGoldSignal(sig) && (
                  <button
                    onClick={() => makeFree(sig.uuid!)}
                    className="shrink-0 rounded-lg border border-border px-3 py-1.5 font-body text-xs text-text-muted transition-colors hover:border-text-faint"
                  >
                    Make free Gold signal
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Support inbox */}
        <section>
          <h2 className="mb-4 font-display text-lg font-semibold text-text">Support inbox</h2>
          <div className="divide-y divide-border rounded-lg border border-border bg-panel">
            {tickets.length === 0 && <p className="px-5 py-4 font-body text-sm text-text-muted">No tickets yet.</p>}
            {tickets.map((t) => (
              <div key={t.id} className="px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-body text-sm font-semibold text-text">{t.subject}</p>
                  <span className="font-mono text-[10px] uppercase text-text-faint">{t.status}</span>
                </div>
                <p className="font-mono text-xs text-text-faint">{t.email} · {t.category} · {new Date(t.created_at).toLocaleString()}</p>
                <p className="mt-2 whitespace-pre-wrap font-body text-sm text-text-muted">{t.message}</p>
                {t.admin_reply ? (
                  <p className="mt-2 rounded bg-panel-raised p-2 font-body text-sm text-text">{t.admin_reply}</p>
                ) : (
                  <div className="mt-3 flex gap-2">
                    <input
                      value={replies[t.id] ?? ""}
                      onChange={(e) => setReplies((r) => ({ ...r, [t.id]: e.target.value }))}
                      placeholder="Write a reply…"
                      className="w-full rounded-lg border border-border bg-panel-raised px-3 py-2 font-body text-sm text-text outline-none focus:border-accent"
                    />
                    <button onClick={() => reply(t.id)} className="shrink-0 rounded-lg bg-accent px-3 py-2 font-body text-xs font-semibold text-bg">
                      Reply
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      <Footer />
    </main>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel p-5">
      <p className="font-mono text-xs text-text-faint">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold text-text">{value}</p>
    </div>
  );
}
