"use client";

/**
 * REAL AUTH LAYER — backed by Supabase Auth + a `profiles` table.
 *
 * File path and export names (`useAuth`, `AuthProvider`, `MockUser`) are
 * kept stable on purpose: 28 files import from this exact path, and
 * renaming would touch every one of them for no functional benefit.
 * Everything below this line is real now — no more localStorage mock.
 */

import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";
import { effectiveTier, type Tier } from "./tiers";

export type { Tier };

export interface MockUser {
  id: string;
  email: string;
  name: string;
  /** Effective tier used for all feature gating — the better of paidTier
   * and any active trial. Every existing hasAccess() call site keeps
   * working unchanged, since this is what "tier" has always meant here. */
  tier: Tier;
  /** The tier actually paid for, independent of trial status. */
  paidTier: Tier;
  trialEndsAt: string | null;
  referralCode: string;
  /** Server-assigned. Used only to hide admin UI; real enforcement is RLS. */
  role: "user" | "admin";
  xp: number;
  level: number;
  coins: number;
  loginStreak: number;
  claimedMissionIds: string[];
}

interface ProfileRow {
  id: string;
  email: string;
  name: string;
  tier: Tier;
  xp: number;
  level: number;
  coins: number;
  login_streak: number;
  last_login_date: string;
  claimed_mission_ids: string[];
  trial_ends_at: string | null;
  referral_code: string;
  role: "user" | "admin" | null;
}

function rowToUser(row: ProfileRow): MockUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    tier: effectiveTier(row.tier, row.trial_ends_at),
    paidTier: row.tier,
    trialEndsAt: row.trial_ends_at,
    referralCode: row.referral_code,
    role: row.role === "admin" ? "admin" : "user",
    xp: row.xp,
    level: row.level,
    coins: row.coins,
    loginStreak: row.login_streak,
    claimedMissionIds: row.claimed_mission_ids ?? [],
  };
}

interface AuthContextValue {
  user: MockUser | null;
  isLoading: boolean;
  authError: string | null;
  login: (email: string, password: string) => Promise<{ error: string | null }>;
  signup: (
    email: string,
    password: string,
    name: string,
    referredByCode?: string
  ) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>;
  logout: () => Promise<void>;
  /** Sends a password-reset email that links to /reset-password. */
  requestPasswordReset: (email: string) => Promise<{ error: string | null }>;
  /** Sets a new password for the signed-in (or recovery-session) user. */
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  /** Changes the display name. Other profile columns are server-managed. */
  updateName: (name: string) => Promise<{ error: string | null }>;
  /** Re-reads the profile, e.g. after a Stripe checkout completes. */
  refreshUser: () => Promise<void>;
  claimMission: (id: string, xp: number, coins?: number) => Promise<ClaimResult>;
}

export interface ClaimResult {
  leveledUp: boolean;
  newLevel: number;
  /** What the server actually granted (may be less than requested, or 0). */
  awardedXp: number;
  awardedCoins: number;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MockUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
    if (error || !data) {
      // Signed in, but no profile row: the database installer has not been run
      // (or the signup trigger is missing). Say so instead of looking logged out.
      setAuthError("Your account has no profile yet. The database setup is incomplete.");
      setUser(null);
      return;
    }
    setAuthError(null);
    // The streak is advanced server-side (touch_login); the profile columns
    // are read-only for clients.
    const { data: touched } = await supabase.rpc("touch_login");
    setUser(rowToUser((touched as ProfileRow | null) ?? (data as ProfileRow)));
  }, []);

  const handleSession = useCallback(
    async (session: Session | null) => {
      if (!session?.user) {
        setUser(null);
        return;
      }
      await loadProfile(session.user.id);
    },
    [loadProfile]
  );

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      handleSession(data.session).finally(() => {
        if (mounted) setIsLoading(false);
      });
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      handleSession(session);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [handleSession]);

  const login = async (email: string, password: string) => {
    setAuthError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(error.message);
      return { error: error.message };
    }
    return { error: null };
  };

  const signup = async (email: string, password: string, name: string, referredByCode?: string) => {
    setAuthError(null);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name, referred_by_code: referredByCode ?? null } },
    });
    if (error) {
      setAuthError(error.message);
      return { error: error.message, needsEmailConfirmation: false };
    }
    // If email confirmation is required (default Supabase setting), no
    // session exists yet — the page should show a "check your email"
    // message rather than redirecting into a logged-out dashboard.
    const needsEmailConfirmation = !data.session;
    return { error: null, needsEmailConfirmation };
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  const requestPasswordReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error ? error.message : null };
  };

  const updatePassword = async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    return { error: error ? error.message : null };
  };

  const updateName = async (name: string) => {
    if (!user) return { error: "Not signed in" };
    const clean = name.trim().slice(0, 60);
    if (clean.length < 2) return { error: "Name must be at least 2 characters" };
    const { error } = await supabase.from("profiles").update({ name: clean }).eq("id", user.id);
    if (error) return { error: error.message };
    setUser({ ...user, name: clean });
    return { error: null };
  };

  const refreshUser = async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session?.user) await loadProfile(data.session.user.id);
  };

  const claimMission = async (id: string, xp: number, coins = 0): Promise<ClaimResult> => {
    const none: ClaimResult = {
      leveledUp: false,
      newLevel: user?.level ?? 1,
      awardedXp: 0,
      awardedCoins: 0,
    };
    if (!user || user.claimedMissionIds.includes(id)) return none;

    // Amounts are requested, not trusted: the database decides what is granted.
    const { data, error } = await supabase.rpc("claim_reward", {
      p_ref: id,
      p_xp: xp,
      p_coins: coins,
    });
    if (error || !data) return none;

    const r = data as {
      awarded_xp: number;
      awarded_coins: number;
      leveled_up: boolean;
      new_level: number;
      xp: number;
      level: number;
      coins: number;
      claimed_mission_ids: string[];
    };
    setUser({
      ...user,
      xp: r.xp,
      level: r.level,
      coins: r.coins,
      claimedMissionIds: r.claimed_mission_ids ?? user.claimedMissionIds,
    });
    return {
      leveledUp: r.leveled_up,
      newLevel: r.new_level,
      awardedXp: r.awarded_xp,
      awardedCoins: r.awarded_coins,
    };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        authError,
        login,
        signup,
        logout,
        requestPasswordReset,
        updatePassword,
        updateName,
        refreshUser,
        claimMission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
