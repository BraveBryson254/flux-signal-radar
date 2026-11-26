import { Tier } from "./mockAuth";

/**
 * Static definitions only: mission wording and XP, badge catalog and tier
 * widget layout. Anything that depends on what a user has done (mission
 * progress, learning progress, activity, outlook) is computed in liveData.ts.
 */

export interface Mission {
  id: string;
  label: string;
  xp: number;
  done: boolean;
}

export const dailyMissions: Mission[] = [
  { id: "m1", label: "Check today's signal", xp: 20, done: false },
  { id: "m2", label: "Read one Academy lesson", xp: 30, done: false },
  { id: "m3", label: "Log a trade in your journal", xp: 40, done: false },
  { id: "m4", label: "Play one trading game", xp: 25, done: false },
];

export const weeklyMissions: Mission[] = [
  { id: "w1", label: "Maintain a 5-day login streak", xp: 100, done: false },
  { id: "w2", label: "Complete 3 lessons this week", xp: 150, done: false },
  { id: "w3", label: "Enter the weekly competition", xp: 120, done: false },
];

export interface Achievement {
  id: string;
  label: string;
  icon: string; // lucide icon name
  unlocked: boolean;
}

export const achievements: Achievement[] = [
  { id: "a1", label: "Arena Debut", icon: "Radar", unlocked: true },
  { id: "a2", label: "3-Day Streak", icon: "Flame", unlocked: true },
  { id: "a3", label: "First Journal Entry", icon: "BookOpen", unlocked: true },
  { id: "a4", label: "Academy Graduate", icon: "GraduationCap", unlocked: false },
  { id: "a5", label: "Competitor", icon: "Trophy", unlocked: false },
  { id: "a6", label: "Sharp Shooter", icon: "Target", unlocked: false },
];


export const marketSessions = [
  { name: "Sydney", open: false },
  { name: "Tokyo", open: false },
  { name: "London", open: true },
  { name: "New York", open: true },
];






// Widgets shown per tier are additive — higher tiers see everything
// lower tiers see, plus their own. This maps a widget id to the
// minimum tier required to see it.
export const widgetMinTier: Record<string, Tier> = {
  welcome: "free",
  dailySignal: "free",
  marketOutlook: "free",
  missions: "free",
  streak: "free",
  xpLevel: "free",
  achievements: "free",
  leaderboard: "free",
  marketSessions: "free",
  learningProgress: "free",
  recentActivity: "free",
  competition: "free",
  trendingAssets: "basic",
  watchlist: "basic",
  performanceAnalytics: "basic",
  multiMarket: "pro",
  riskAnalytics: "pro",
  aiLab: "elite",
  orderFlow: "elite",
};
