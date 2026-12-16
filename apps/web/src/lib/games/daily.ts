/**
 * Łańcuch dnia (the daily Chain Reaction puzzle): days, weeks and the shapes
 * the games window shows. The puzzle itself lives in @repo/games
 * (chain-reaction/daily.ts); migration 20270204090000_games_daily_chain.sql.
 */

/** Puzzle key stored with every daily score */
export const DAILY_CHAIN_KEY = "chain-reaction";

/** A new puzzle starts at midnight in Poland, for everyone */
export const DAILY_TIME_ZONE = "Europe/Warsaw";

/** After midnight, an attempt started the day before still counts for that day */
export const DAILY_GRACE_MS = 10 * 60_000;

export type DailyPeriod = "day" | "week" | "all";

export interface DailyRankingRow {
  userId: string;
  score: number;
  /** Days with a result in the period */
  days: number;
  /** Best single day */
  best: number;
}

export interface DailyMine {
  score: number;
  moves: number[];
  attempts: number;
  longestChain: number;
  cleared: boolean;
}

export interface DailyOverview {
  /** Today's puzzle, "YYYY-MM-DD" */
  day: string;
  /** My best attempt today, if any */
  mine: DailyMine | null;
  ranking: DailyRankingRow[];
  period: DailyPeriod;
}

/** The calendar day ("YYYY-MM-DD") of a moment in Poland */
export function dailyDayAt(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DAILY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** "YYYY-MM-DD" plus whole days */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Days an attempt sent now may count for: today, and yesterday just after midnight */
export function acceptedDays(now: Date): string[] {
  const today = dailyDayAt(now);
  const before = dailyDayAt(new Date(now.getTime() - DAILY_GRACE_MS));
  return before === today ? [today] : [today, before];
}

/** First and last day of a ranking period that includes `day` (weeks start on Monday) */
export function periodRange(period: DailyPeriod, day: string): { from: string; to: string } {
  if (period === "day") return { from: day, to: day };
  if (period === "all") return { from: "2000-01-01", to: day };
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const monday = addDays(day, -((weekday + 6) % 7));
  return { from: monday, to: addDays(monday, 6) };
}
