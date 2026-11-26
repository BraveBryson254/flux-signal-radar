/**
 * Platform-defined social content. Competitions live in the database
 * (see useCompetitions); rooms below are fixed definitions. Real per-user
 * activity (joins, leaderboards, posts, likes, member/message counts,
 * top learners) lives in competitionsService.ts and communityService.ts.
 */

export interface Competition {
  id: string;
  name: string;
  status: "live" | "upcoming" | "ended";
  endsInHours?: number;
  startsInHours?: number;
  entrants: number; // fallback shown only before the real count loads
  prize: string;
  type: "Weekly" | "Monthly" | "Seasonal";
}

// ---- Earned identity titles ---------------------------------------------

export interface EarnedTitle {
  id: string;
  label: string;
  requirement: string;
  icon: string;
  earned: boolean;
}

/** What a title is judged against. All of it comes from the user's real rows. */
export interface TitleFacts {
  lessons: number;
  goldTrades: number;
  competitions: number;
  streak: number;
  level: number;
}

const titleRules: { id: string; label: string; requirement: string; icon: string; met: (f: TitleFacts) => boolean }[] = [
  { id: "t1", label: "Market Explorer", requirement: "Complete your first lesson", icon: "Compass", met: (f) => f.lessons >= 1 },
  { id: "t2", label: "Risk Guardian", requirement: "Complete 10 lessons", icon: "Shield", met: (f) => f.lessons >= 10 },
  { id: "t3", label: "Gold Specialist", requirement: "Log 10 XAUUSD trades", icon: "Gem", met: (f) => f.goldTrades >= 10 },
  { id: "t4", label: "Forex Strategist", requirement: "Join a competition", icon: "TrendingUp", met: (f) => f.competitions >= 1 },
  { id: "t5", label: "Consistency Champion", requirement: "Reach a 30-day streak", icon: "Flame", met: (f) => f.streak >= 30 },
  { id: "t6", label: "Competition Regular", requirement: "Join 3 competitions", icon: "Medal", met: (f) => f.competitions >= 3 },
  { id: "t7", label: "Master Analyst", requirement: "Reach Level 20", icon: "Brain", met: (f) => f.level >= 20 },
  { id: "t8", label: "Institutional Trader", requirement: "Complete 40 lessons", icon: "Building2", met: (f) => f.lessons >= 40 },
];

export function computeTitles(facts: TitleFacts): EarnedTitle[] {
  return titleRules.map(({ met, ...t }) => ({ ...t, earned: met(facts) }));
}

/** The most recently unlocked title, or the first one while nothing is earned. */
export function activeTitle(titles: EarnedTitle[]): EarnedTitle {
  const earned = titles.filter((t) => t.earned);
  return earned[earned.length - 1] ?? titles[0];
}

// ---- Community rooms — structure only, real posts/presence are separate --

export interface CommunityRoom {
  id: string;
  name: string;
  topic: string;
  icon: string;
}

export const communityRooms: CommunityRoom[] = [
  { id: "r1", name: "General Chat", topic: "Open floor for all traders", icon: "MessageSquare" },
  { id: "r2", name: "Gold Room", topic: "XAUUSD setups & discussion", icon: "Gem" },
  { id: "r3", name: "Prop Firm Support", topic: "Passing & managing funded accounts", icon: "Building2" },
  { id: "r4", name: "SMC Study Group", topic: "Smart Money Concepts deep dives", icon: "BookOpen" },
  { id: "r5", name: "Mentorship Lounge", topic: "Pro & Elite mentorship", icon: "GraduationCap" },
];
