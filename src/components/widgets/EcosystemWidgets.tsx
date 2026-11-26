"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { ArrowRight, Trophy } from "lucide-react";
import Widget from "./Widget";
import SignalCard from "../SignalCard";
import Leaderboard from "../Leaderboard";
import { useSignals } from "@/lib/useSignals";
import { useAuth } from "@/lib/mockAuth";
import { fetchArenaLeaderboard, ArenaLeaderRow } from "@/lib/arenaScoresService";
import { fetchEntrantCount, fetchCompetitionLeaderboard } from "@/lib/competitionsService";
import {
  nextLearningStep,
  summarizeOutlook,
  timeAgoIso,
  useAcademyProgress,
  useActiveInstruments,
  useCompetitions,
  useRecentActivity,
} from "@/lib/liveData";

export function WelcomeWidget({ name, index }: { name: string; index: number }) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <Widget index={index} className="bg-gradient-to-br from-panel to-panel-raised">
      <p className="font-mono text-xs tracking-widest text-accent">{greeting.toUpperCase()}</p>
      <h2 className="mt-2 font-display text-2xl font-semibold text-text">{name}</h2>
      <p className="mt-1 font-body text-sm text-text-muted">
        London and New York are both live. Here&apos;s your command center.
      </p>
    </Widget>
  );
}

export function DailySignalWidget({ index }: { index: number }) {
  const { signals, loading } = useSignals(10);
  const signal = signals.find((s) => s.isFreeDaily) ?? signals.find((s) => !s.locked);
  return (
    <Widget
      title="Today's free Gold signal"
      index={index}
      action={
        <Link href="/feed" className="font-mono text-xs text-accent hover:underline">
          Full feed
        </Link>
      }
    >
      {signal ? (
        <SignalCard signal={signal} index={0} />
      ) : (
        <p className="font-body text-sm text-text-muted">
          {loading ? "Loading…" : "Today's free Gold signal hasn't been published yet."}
        </p>
      )}
    </Widget>
  );
}

export function MarketOutlookWidget({ index }: { index: number }) {
  const { signals } = useSignals(40);
  const marketOutlook = summarizeOutlook(signals);
  return (
    <Widget title="Daily market outlook" index={index}>
      <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-panel-raised px-2.5 py-1">
        <span className="h-1.5 w-1.5 rounded-full bg-accent" />
        <span className="font-mono text-xs text-accent">{marketOutlook.sentiment}</span>
      </div>
      <p className="font-body text-sm text-text-muted">{marketOutlook.headline}</p>
      <div className="mt-4 space-y-2">
        {marketOutlook.bias.length === 0 && (
          <p className="font-body text-xs text-text-faint">Updates as signals arrive.</p>
        )}
        {marketOutlook.bias.map((b) => (
          <div key={b.market} className="flex items-center justify-between font-mono text-xs">
            <span className="text-text">{b.market}</span>
            <span className="text-text-faint">{b.note}</span>
            <span
              style={{
                color:
                  b.bias === "Bullish"
                    ? "var(--color-bull)"
                    : b.bias === "Bearish"
                    ? "var(--color-bear)"
                    : "var(--color-neutral)",
              }}
            >
              {b.bias}
            </span>
          </div>
        ))}
      </div>
    </Widget>
  );
}

const SESSIONS = [
  { name: "Sydney", startUtc: 22, endUtc: 7 },
  { name: "Tokyo", startUtc: 0, endUtc: 9 },
  { name: "London", startUtc: 7, endUtc: 16 },
  { name: "New York", startUtc: 12, endUtc: 21 },
];

function isSessionOpen(startUtc: number, endUtc: number, nowUtcHour: number): boolean {
  if (startUtc < endUtc) return nowUtcHour >= startUtc && nowUtcHour < endUtc;
  // Session wraps past midnight UTC (e.g. Sydney 22:00-07:00).
  return nowUtcHour >= startUtc || nowUtcHour < endUtc;
}

export function MarketSessionsWidget({ index }: { index: number }) {
  const [nowHour, setNowHour] = useState<number | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowHour(new Date().getUTCHours());
    const id = setInterval(() => setNowHour(new Date().getUTCHours()), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <Widget title="Market sessions" index={index}>
      <div className="grid grid-cols-2 gap-2">
        {SESSIONS.map((s) => {
          const open = nowHour !== null && isSessionOpen(s.startUtc, s.endUtc, nowHour);
          return (
            <div
              key={s.name}
              className="flex items-center justify-between rounded-lg border border-border px-3 py-2"
            >
              <span className="font-body text-sm text-text">{s.name}</span>
              <span
                className="font-mono text-[10px]"
                style={{ color: open ? "var(--color-bull)" : "var(--color-text-faint)" }}
              >
                {open ? "OPEN" : "closed"}
              </span>
            </div>
          );
        })}
      </div>
    </Widget>
  );
}

export function TrendingWidget({ index }: { index: number }) {
  const { signals } = useSignals(40);
  const ranked = useActiveInstruments(signals);
  return (
    <Widget title="Most active instruments" index={index}>
      {ranked.length === 0 ? (
        <p className="font-body text-sm text-text-muted">No signals yet. Instruments appear as the engine finds setups.</p>
      ) : (
        <div className="space-y-2">
          {ranked.map(([symbol, count]) => (
            <div key={symbol} className="flex items-center justify-between">
              <span className="font-mono text-sm text-text">{symbol}</span>
              <span className="font-mono text-xs text-text-muted">
                {count} signal{count === 1 ? "" : "s"}
              </span>
            </div>
          ))}
        </div>
      )}
    </Widget>
  );
}

export function LearningProgressWidget({ index }: { index: number }) {
  const progress = useAcademyProgress();
  const step = nextLearningStep(progress);
  const learningProgress = {
    currentCourse: step.course.title,
    lessonsDone: step.lessonsDone,
    lessonsTotal: step.lessonsTotal,
    nextLesson: step.next?.title ?? "Course complete",
  };
  const pct = (learningProgress.lessonsDone / learningProgress.lessonsTotal) * 100;
  return (
    <Widget
      title="Continue learning"
      index={index}
      action={
        <Link href="/academy" className="font-mono text-xs text-accent hover:underline">
          Academy
        </Link>
      }
    >
      <p className="font-body text-sm text-text">{learningProgress.currentCourse}</p>
      <div className="mt-3 flex items-center justify-between font-mono text-xs text-text-faint">
        <span>
          {learningProgress.lessonsDone}/{learningProgress.lessonsTotal} lessons
        </span>
        <span>{Math.round(pct)}%</span>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-panel-raised">
        <motion.div
          className="h-full rounded-full bg-accent"
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.7 }}
        />
      </div>
      <Link
        href="/academy"
        className="group mt-4 flex items-center gap-1.5 font-body text-sm font-medium text-accent"
      >
        Next: {learningProgress.nextLesson}
        <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" />
      </Link>
    </Widget>
  );
}

export function CompetitionWidget({ index }: { index: number }) {
  const { user } = useAuth();
  const [entrants, setEntrants] = useState<number | null>(null);
  const [yourRank, setYourRank] = useState<number | null>(null);
  const list = useCompetitions();
  const featured = list?.find((c) => c.status === "live") ?? list?.[0] ?? null;
  const featuredId = featured?.id;

  useEffect(() => {
    if (!featuredId) return;
    fetchEntrantCount(featuredId).then(setEntrants);
    fetchCompetitionLeaderboard(featuredId, 100).then((board) => {
      if (!user) return;
      const idx = board.findIndex((e) => e.userId === user.id);
      setYourRank(idx >= 0 ? idx + 1 : null);
    });
  }, [user, featuredId]);

  if (!featured) {
    return (
      <Widget title="Live competition" index={index}>
        <p className="font-body text-sm text-text-muted">{list ? "No competition is running right now." : "Loading..."}</p>
      </Widget>
    );
  }

  return (
    <Widget
      title="Live competition"
      index={index}
      action={
        <Link href="/competitions" className="font-mono text-xs text-accent hover:underline">
          Lobby
        </Link>
      }
    >
      <div className="flex items-center gap-2">
        <Trophy size={16} className="text-accent" />
        <span className="font-display text-base font-semibold text-text">{featured.name}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs">
        <div>
          <p className="text-text-faint">{featured.status === "live" ? "Ends in" : "Starts in"}</p>
          <p className="mt-0.5 text-text">{featured.status === "live" ? featured.endsInHours : featured.startsInHours}h</p>
        </div>
        <div>
          <p className="text-text-faint">Entrants</p>
          <p className="mt-0.5 text-text">{entrants ?? "..."}</p>
        </div>
        <div>
          <p className="text-text-faint">Your rank</p>
          <p className="mt-0.5 text-accent">{yourRank ? `#${yourRank}` : "Unranked"}</p>
        </div>
      </div>
    </Widget>
  );
}

export function LeaderboardWidget({ index }: { index: number }) {
  const { user } = useAuth();
  const [rows, setRows] = useState<ArenaLeaderRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchArenaLeaderboard(10).then((data) => {
      setRows(data);
      setLoading(false);
    });
  }, []);

  return (
    <Widget
      title="Arena leaderboard"
      index={index}
      action={<span className="font-mono text-xs text-text-faint">All time</span>}
    >
      {loading ? (
        <p className="font-mono text-xs text-text-faint">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="font-body text-sm text-text-muted">No scores yet — be the first to play.</p>
      ) : (
        <Leaderboard
          rows={rows.map((e, i) => ({
            rank: i + 1,
            name: e.name,
            value: `${e.points.toLocaleString()} pts`,
            you: e.userId === user?.id,
          }))}
        />
      )}
    </Widget>
  );
}

export function RecentActivityWidget({ index }: { index: number }) {
  const rows = useRecentActivity(5);
  return (
    <Widget title="Recent activity" index={index}>
      {rows.length === 0 ? (
        <p className="font-body text-sm text-text-muted">Nothing yet. Claim a mission or finish a lesson to see it here.</p>
      ) : (
        <div className="divide-y divide-border">
          {rows.map((a) => (
            <div key={a.id} className="flex items-center justify-between py-2.5">
              <span className="font-body text-sm text-text-muted">{a.label}</span>
              <span className="whitespace-nowrap font-mono text-xs text-text-faint">{timeAgoIso(a.at)}</span>
            </div>
          ))}
        </div>
      )}
    </Widget>
  );
}
