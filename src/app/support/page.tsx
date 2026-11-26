"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, LifeBuoy, CheckCircle2 } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Field, Input, Select, Textarea } from "@/components/ui/Input";
import { useAuth } from "@/lib/mockAuth";
import { supabase } from "@/lib/supabaseClient";

interface Ticket {
  id: string;
  category: string;
  subject: string;
  message: string;
  status: "open" | "answered" | "closed";
  admin_reply: string | null;
  created_at: string;
}

const CATEGORIES = [
  { id: "general", label: "General question" },
  { id: "billing", label: "Billing" },
  { id: "signals", label: "Signals" },
  { id: "account", label: "My account" },
  { id: "bug", label: "Report a bug" },
];

export default function SupportPage() {
  const { user, isLoading } = useAuth();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [category, setCategory] = useState("general");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("support_tickets")
      .select("id,category,subject,message,status,admin_reply,created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    setTickets((data as Ticket[] | null) ?? []);
  }, [user]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError("");
    setBusy(true);
    const { error: err } = await supabase
      .from("support_tickets")
      .insert({ user_id: user.id, category, subject: subject.trim(), message: message.trim() });
    setBusy(false);
    if (err) {
      setError(err.message.includes("limit") ? "You have reached today's limit of 5 tickets. Please try again tomorrow." : err.message);
      return;
    }
    setSubject("");
    setMessage("");
    setSent(true);
    void load();
  };

  return (
    <main>
      <Header />
      <div className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-panel-raised">
            <LifeBuoy size={18} className="text-accent" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold text-text">Support</h1>
            <p className="font-body text-sm text-text-muted">Send us a message and we will reply here and by email.</p>
          </div>
        </div>

        {isLoading ? null : !user ? (
          <div className="rounded-xl border border-border bg-panel p-6 font-body text-sm text-text-muted">
            <Link href="/login" className="text-accent hover:underline">Log in</Link> to open a support ticket and track replies.
          </div>
        ) : (
          <>
            <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-panel p-6">
              <Field label="Topic">
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Subject">
                <Input required minLength={3} maxLength={140} value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
              <Field label="Message">
                <Textarea required minLength={5} maxLength={4000} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
              {error && <p className="font-mono text-xs text-bear">{error}</p>}
              {sent && !error && (
                <p className="flex items-center gap-2 font-mono text-xs text-bull">
                  <CheckCircle2 size={14} /> Ticket sent. We will reply below.
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 font-body text-sm font-semibold text-bg disabled:opacity-70"
              >
                {busy && <Loader2 size={15} className="animate-spin" />}
                Send ticket
              </button>
            </form>

            <h2 className="mt-10 mb-3 font-mono text-xs tracking-widest text-text-faint">YOUR TICKETS</h2>
            {tickets.length === 0 ? (
              <p className="font-body text-sm text-text-muted">No tickets yet.</p>
            ) : (
              <ul className="space-y-3">
                {tickets.map((t) => (
                  <li key={t.id} className="rounded-xl border border-border bg-panel p-4">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-display text-sm font-semibold text-text">{t.subject}</p>
                      <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase text-text-muted">{t.status}</span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap font-body text-sm text-text-muted">{t.message}</p>
                    {t.admin_reply && (
                      <div className="mt-3 rounded-lg bg-panel-raised p-3">
                        <p className="font-mono text-[10px] tracking-widest text-accent">REPLY FROM SUPPORT</p>
                        <p className="mt-1 whitespace-pre-wrap font-body text-sm text-text">{t.admin_reply}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <Footer />
    </main>
  );
}
