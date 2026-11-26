"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "./mockAuth";
import { fetchRawSignals, mergeSignals, subscribeSignals, type RawSignals } from "./signalService";
import type { Signal } from "./types";

const EMPTY: RawSignals = { full: [], teaser: [] };

/**
 * Live signal feed for the current viewer. Refetches when the session
 * changes (RLS output depends on it), on realtime changes, and refreshes
 * the "5m ago" labels every minute.
 */
export function useSignals(limit = 50): {
  signals: Signal[];
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const { user, isLoading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [raw, setRaw] = useState<RawSignals>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    setRaw(await fetchRawSignals(limit));
    setLoading(false);
  }, [limit]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    fetchRawSignals(limit).then((data) => {
      if (cancelled) return;
      setRaw(data);
      setLoading(false);
    });
    const unsubscribe = subscribeSignals(() => {
      fetchRawSignals(limit).then((data) => !cancelled && setRaw(data));
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authLoading, userId, limit]);

  useEffect(() => {
    const labels = setInterval(() => setNow(Date.now()), 60_000);
    // Teaser rows come from a view, which realtime does not cover.
    const poll = setInterval(() => void refresh(), 120_000);
    return () => {
      clearInterval(labels);
      clearInterval(poll);
    };
  }, [refresh]);

  const signals = useMemo(() => mergeSignals(raw, now), [raw, now]);
  return { signals, loading: loading || authLoading, refresh };
}
