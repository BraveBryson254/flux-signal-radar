"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabaseClient";
import { useAuth } from "./mockAuth";
import { fetchAcademyProgress, type AcademyProgress } from "./academyProgressService";
import { courses } from "./educationData";
import type { Competition } from "./socialData";
import type { Signal } from "./types";

/** Server-computed mission state for the signed-in user (see my_mission_status). */
export function useMissionStatus() {
  const { user } = useAuth();
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [claimed, setClaimed] = useState<string[]>([]);
  const userId = user?.id;
  const claimedKey = user?.claimedMissionIds.join(",");

  const refresh = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase.rpc("my_mission_status");
    const r = data as { done?: Record<string, boolean>; claimed?: string[] } | null;
    setDone(r?.done ?? {});
    setClaimed(r?.claimed ?? []);
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh, claimedKey]);

  return { done, claimed, refresh };
}

/** The user's real academy progress. */
export function useAcademyProgress() {
  const { user } = useAuth();
  const [progress, setProgress] = useState<AcademyProgress | null>(null);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    fetchAcademyProgress(userId).then((p) => alive && setProgress(p));
    return () => {
      alive = false;
    };
  }, [userId]);
  return progress;
}

/** First unfinished lesson of the course the user is furthest into, or of the first course. */
export function nextLearningStep(progress: AcademyProgress | null) {
  const done = (courseId: string) => progress?.lessonsByCourse[courseId] ?? [];
  const started = courses
    .filter((c) => done(c.id).length > 0 && done(c.id).length < c.lessons.length)
    .sort((a, b) => done(b.id).length - done(a.id).length)[0];
  const course = started ?? courses.find((c) => done(c.id).length < c.lessons.length) ?? courses[0];
  const finished = new Set(done(course.id));
  const next = course.lessons.find((l) => !finished.has(l.id)) ?? null;
  return { course, lessonsDone: finished.size, lessonsTotal: course.lessons.length, next };
}

export interface ActivityRow {
  id: string;
  label: string;
  at: string;
}

/** The user's recent reward claims, newest first. */
export function useRecentActivity(limit = 5) {
  const { user } = useAuth();
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    supabase
      .from("reward_claims")
      .select("id,ref,kind,xp,coins,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .then(({ data }) => {
        if (!alive) return;
        setRows(
          (data ?? []).map((r: { id: number; ref: string; kind: string; xp: number; coins: number; created_at: string }) => ({
            id: String(r.id),
            label: `Earned ${r.xp} XP${r.coins ? ` and ${r.coins} coins` : ""} (${describeRef(r.ref, r.kind)})`,
            at: r.created_at,
          }))
        );
      });
    return () => {
      alive = false;
    };
  }, [userId, limit]);
  return rows;
}

function describeRef(ref: string, kind: string): string {
  if (kind === "lesson") return "lesson";
  if (kind === "game") return "trading game";
  return `mission ${ref.split("@")[0]}`;
}

export function timeAgoIso(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

interface CompetitionRow {
  id: string;
  name: string;
  type: Competition["type"];
  prize: string;
  starts_at: string;
  ends_at: string;
}

export function competitionFromRow(r: CompetitionRow, now = Date.now()): Competition {
  const start = new Date(r.starts_at).getTime();
  const end = new Date(r.ends_at).getTime();
  const hours = (ms: number) => Math.max(1, Math.ceil(ms / 3_600_000));
  const status: Competition["status"] = now >= end ? "ended" : now >= start ? "live" : "upcoming";
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    prize: r.prize,
    status,
    entrants: 0,
    endsInHours: status === "live" ? hours(end - now) : undefined,
    startsInHours: status === "upcoming" ? hours(start - now) : undefined,
  };
}

/** Real competitions from the database (live first, then upcoming, ended hidden). */
export function useCompetitions() {
  const [list, setList] = useState<Competition[] | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      await supabase.rpc("ensure_competitions"); // rolls this week's / month's events forward
      const { data } = await supabase.from("competitions").select("*").order("ends_at", { ascending: true });
      if (!alive) return;
      const now = Date.now();
      const order = { live: 0, upcoming: 1, ended: 2 } as const;
      setList(
        ((data as CompetitionRow[] | null) ?? [])
          .map((r) => competitionFromRow(r, now))
          .filter((c) => c.status !== "ended")
          .sort((a, b) => order[a.status] - order[b.status])
      );
    })();
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

export interface BiasRow {
  market: string;
  bias: "Bullish" | "Bearish" | "Mixed";
  note: string;
}

/** Daily outlook derived from the signals this user can see (last 24 hours). */
export function summarizeOutlook(signals: Signal[]) {
  const since = Date.now() - 24 * 3_600_000;
  const live = signals.filter(
    (s) =>
      !s.locked &&
      s.status !== "closed" &&
      s.status !== "expired" &&
      s.status !== "cancelled" &&
      (!s.publishedAt || new Date(s.publishedAt).getTime() >= since)
  );
  const by = new Map<string, { long: number; short: number }>();
  for (const s of live) {
    const e = by.get(s.instrument) ?? { long: 0, short: 0 };
    if (s.direction === "long") e.long++;
    else e.short++;
    by.set(s.instrument, e);
  }
  const bias: BiasRow[] = [...by.entries()].map(([market, e]) => ({
    market,
    bias: e.long > e.short ? "Bullish" : e.short > e.long ? "Bearish" : "Mixed",
    note: `${e.long} long, ${e.short} short`,
  }));
  const longs = live.filter((s) => s.direction === "long").length;
  const shorts = live.length - longs;
  const sentiment = live.length === 0 ? "No data" : longs > shorts ? "Long-leaning" : shorts > longs ? "Short-leaning" : "Balanced";
  const headline =
    live.length === 0
      ? "No open signals right now. The next setup will appear in your feed."
      : `${live.length} open signal${live.length === 1 ? "" : "s"}: ${longs} long, ${shorts} short.`;
  return { sentiment, headline, bias };
}

/** Instruments ranked by how many open signals they have right now. */
export function useActiveInstruments(signals: Signal[]) {
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of signals) {
      if (s.locked) continue;
      counts.set(s.instrument, (counts.get(s.instrument) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [signals]);
}
