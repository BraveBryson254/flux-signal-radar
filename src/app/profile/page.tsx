"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import * as Icons from "lucide-react";
import { Flame, Coins, Share2 } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Reveal, Stagger, StaggerItem } from "@/components/motion/Motion";
import { fadeUp } from "@/lib/motionSystem";
import { useAuth } from "@/lib/mockAuth";
import { tierById, isTrialActive } from "@/lib/tiers";
import { computeTitles, activeTitle, type TitleFacts } from "@/lib/socialData";
import { fetchAcademyProgress } from "@/lib/academyProgressService";
import { fetchJournalEntries } from "@/lib/journalService";
import { fetchMyCompetitionEntries } from "@/lib/competitionsService";
import { openBillingPortal } from "@/lib/api";
import { generateShareCard } from "@/lib/shareCard";
import { Input } from "@/components/ui/Input";
import { useAchievements } from "@/lib/useAchievements";

function Icon({ name, size = 18, className = "" }: { name: string; size?: number; className?: string }) {
  const Cmp = (Icons[name as keyof typeof Icons] ?? Icons.Award) as React.ComponentType<{
    size?: number;
    className?: string;
  }>;
  return <Cmp size={size} className={className} />;
}

export default function ProfilePage() {
  const { user, isLoading, updateName, updatePassword, refreshUser } = useAuth();
  const [facts, setFacts] = useState<Omit<TitleFacts, "streak" | "level">>({ lessons: 0, goldTrades: 0, competitions: 0 });
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [pw, setPw] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const { achievements, loading: achievementsLoading } = useAchievements();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !user) router.push("/login");
  }, [isLoading, user, router]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    Promise.all([fetchAcademyProgress(userId), fetchJournalEntries(userId), fetchMyCompetitionEntries(userId)]).then(
      ([progress, journal, comps]) => {
        if (!alive) return;
        setFacts({
          lessons: Object.values(progress.lessonsByCourse).reduce((n, l) => n + l.length, 0),
          goldTrades: journal.filter((j) => /^(XAU|GOLD)/i.test(j.instrument)).length,
          competitions: comps.length,
        });
      }
    );
    return () => {
      alive = false;
    };
  }, [userId]);

  const earnedTitles = useMemo(
    () => computeTitles({ ...facts, streak: user?.loginStreak ?? 0, level: user?.level ?? 1 }),
    [facts, user?.loginStreak, user?.level]
  );

  if (isLoading || !user || achievementsLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="font-mono text-xs text-text-faint">LOADING...</p>
      </main>
    );
  }

  const title = activeTitle(earnedTitles);
  const unlockedAchievements = achievements.filter((a) => a.unlocked).length;
  const earnedTitleCount = earnedTitles.filter((t) => t.earned).length;

  const saveName = async () => {
    const { error } = await updateName(nameDraft);
    setNote(error ? { ok: false, text: error } : { ok: true, text: "Name updated." });
    if (!error) setEditing(false);
  };

  const savePassword = async () => {
    if (pw.length < 6) return setNote({ ok: false, text: "Password must be at least 6 characters." });
    const { error } = await updatePassword(pw);
    setNote(error ? { ok: false, text: error } : { ok: true, text: "Password changed." });
    if (!error) setPw("");
  };

  const share = () => {
    const url = generateShareCard({
      headline: user.name,
      subline: `${title.label} · Level ${user.level}`,
      statLabel: "XP",
      statValue: user.xp.toLocaleString(),
    });
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = "flux-profile.png";
    a.click();
  };

  const manageBilling = async () => {
    const err = await openBillingPortal();
    if (err) setNote({ ok: false, text: err });
  };

  const isPaying = user.paidTier !== "free";

  return (
    <main>
      <Header />
      <div className="mx-auto max-w-4xl px-6 pt-28 pb-20">
        {/* Identity header */}
        <Reveal>
          <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-panel to-panel-raised p-6">
            <div
              className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-20 blur-3xl"
              style={{ background: "var(--color-accent)" }}
            />
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-2xl border-2 border-accent bg-panel-raised font-display text-2xl font-semibold text-accent">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="flex-1">
                <h1 className="font-display text-2xl font-semibold text-text">{user.name}</h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-panel-raised px-2.5 py-1">
                    <Icon name={title.icon} size={12} className="text-accent" />
                    <span className="font-mono text-[11px] text-accent">{title.label}</span>
                  </span>
                  <span className="rounded-full bg-panel-raised px-2.5 py-1 font-mono text-[11px] text-text-muted">
                    {tierById(user.tier).name}
                    {isTrialActive(user.trialEndsAt) ? " (Trial)" : ""} · Level {user.level}
                  </span>
                </div>
              </div>
              <button onClick={share} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 font-body text-xs text-text-muted transition-colors hover:text-text">
                <Share2 size={13} /> Share
              </button>
            </div>

            {/* quick stats */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <QuickStat label="XP" value={user.xp.toLocaleString()} />
              <QuickStat label="Streak" value={`${user.loginStreak}d`} icon={<Flame size={13} className="text-accent" />} />
              <QuickStat label="Coins" value={user.coins.toString()} icon={<Coins size={13} className="text-bull" />} />
              <QuickStat label="Titles" value={`${earnedTitleCount}/${earnedTitles.length}`} />
            </div>
          </div>
        </Reveal>

        {/* Account */}
        <section className="mt-10 rounded-xl border border-border bg-panel p-5">
          <h2 className="mb-4 font-display text-lg font-semibold text-text">Account</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 font-mono text-[10px] tracking-widest text-text-faint">DISPLAY NAME</p>
              {editing ? (
                <div className="flex gap-2">
                  <Input value={nameDraft} maxLength={60} onChange={(e) => setNameDraft(e.target.value)} aria-label="Display name" />
                  <button onClick={saveName} className="shrink-0 rounded-lg bg-accent px-3 text-xs font-semibold text-bg">Save</button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setNameDraft(user.name);
                    setEditing(true);
                  }}
                  className="font-body text-sm text-text hover:text-accent"
                >
                  {user.name} · <span className="text-accent">Edit</span>
                </button>
              )}
              <p className="mt-2 font-body text-xs text-text-faint">{user.email}</p>
            </div>
            <div>
              <p className="mb-1.5 font-mono text-[10px] tracking-widest text-text-faint">CHANGE PASSWORD</p>
              <div className="flex gap-2">
                <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password" aria-label="New password" />
                <button onClick={savePassword} className="shrink-0 rounded-lg border border-border px-3 text-xs text-text-muted hover:text-text">Update</button>
              </div>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <span className="font-body text-sm text-text-muted">
              Plan: <span className="text-text">{tierById(user.paidTier).name}</span>
              {isTrialActive(user.trialEndsAt) && user.paidTier === "free" ? " (7-day trial active)" : ""}
            </span>
            {isPaying ? (
              <button onClick={manageBilling} className="rounded-lg border border-border px-3 py-1.5 font-body text-xs text-text-muted hover:text-text">
                Manage billing
              </button>
            ) : (
              <a href="/pricing" className="rounded-lg bg-accent px-3 py-1.5 font-body text-xs font-semibold text-bg">Upgrade</a>
            )}
            <button onClick={() => void refreshUser()} className="font-mono text-[11px] text-text-faint hover:text-text">Refresh</button>
          </div>
          {note && <p className={`mt-3 font-mono text-xs ${note.ok ? "text-bull" : "text-bear"}`}>{note.text}</p>}
        </section>

        {/* Earned titles */}
        <section className="mt-10">
          <h2 className="mb-1 font-display text-lg font-semibold text-text">Titles</h2>
          <p className="mb-5 font-body text-sm text-text-muted">
            Earned through what you do — not what you pay for.
          </p>
          <Stagger className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {earnedTitles.map((t) => (
              <StaggerItem key={t.id} variants={fadeUp}>
                <div
                  className="flex items-center gap-3 rounded-xl border p-4"
                  style={{
                    borderColor: t.earned ? "var(--color-accent)" : "var(--color-border)",
                    opacity: t.earned ? 1 : 0.5,
                  }}
                >
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg"
                    style={{ background: t.earned ? "rgba(157,78,221,0.15)" : "var(--color-panel-raised)" }}
                  >
                    <Icon name={t.icon} size={18} className={t.earned ? "text-accent" : "text-text-faint"} />
                  </div>
                  <div>
                    <p className="font-body text-sm font-semibold text-text">{t.label}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-text-faint">{t.requirement}</p>
                  </div>
                  {t.earned && (
                    <span className="ml-auto font-mono text-[10px] text-bull">EARNED</span>
                  )}
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </section>

        {/* Achievement summary */}
        <section className="mt-10">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-text">Achievements</h2>
            <a href="/achievements" className="font-mono text-xs text-accent hover:underline">
              View all ({unlockedAchievements}/{achievements.length})
            </a>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-6">
            {achievements.map((a) => (
              <div
                key={a.id}
                className="flex flex-col items-center gap-1.5 rounded-lg border border-border p-3 text-center"
                style={{ opacity: a.unlocked ? 1 : 0.4 }}
              >
                <Icon name={a.icon} size={18} className={a.unlocked ? "text-accent" : "text-text-faint"} />
                <span className="font-mono text-[9px] leading-tight text-text-muted">{a.label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <Footer />
    </main>
  );
}

function QuickStat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-bg/40 p-3">
      <p className="flex items-center gap-1 font-mono text-[10px] tracking-wide text-text-faint">
        {icon} {label.toUpperCase()}
      </p>
      <p className="mt-1 font-display text-lg font-semibold text-text">{value}</p>
    </div>
  );
}
