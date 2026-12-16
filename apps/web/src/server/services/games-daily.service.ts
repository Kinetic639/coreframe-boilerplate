import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { dailyScore, replayDaily } from "@repo/games/chain-reaction";
import {
  DAILY_CHAIN_KEY,
  acceptedDays,
  periodRange,
  type DailyMine,
  type DailyPeriod,
  type DailyRankingRow,
} from "@/lib/games/daily";
import type { GameResult } from "@/lib/games/types";
import { gameErrorCode } from "./games.service";

/**
 * Łańcuch dnia: results and rankings. An attempt arrives as moves only; the
 * engine replays them here and the score it computes is what gets stored
 * (game_daily_submit, service client). Migration 20270204090000_games_daily_chain.sql.
 */

// The table is newer than the generated Database types
type Client = SupabaseClient<any>;
type Row = Record<string, unknown>;

function mapMine(row: Row): DailyMine {
  const details = (row.details as Record<string, unknown> | null) ?? {};
  return {
    score: row.score as number,
    moves: (row.moves as number[]) ?? [],
    attempts: row.attempts as number,
    longestChain: Number(details.longestChain ?? 0),
    cleared: details.cleared === true,
  };
}

export const GamesDailyService = {
  /** Replays and stores an attempt; returns my best for that day */
  async submit(
    service: Client,
    orgId: string,
    userId: string,
    day: string,
    moves: number[],
    now: Date = new Date()
  ): Promise<GameResult<{ score: number; best: DailyMine }>> {
    if (!acceptedDays(now).includes(day)) return { success: false, error: "expired" };
    const state = replayDaily(day, moves);
    if (!state) return { success: false, error: "invalid" };
    const score = dailyScore(state);
    const { data, error } = await service.rpc("game_daily_submit", {
      p_org: orgId,
      p_user_id: userId,
      p_puzzle_key: DAILY_CHAIN_KEY,
      p_day: day,
      p_score: score.total,
      p_moves: state.moves,
      p_details: { longestChain: score.longestChain, cleared: score.cleared, cells: score.cells },
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: { score: score.total, best: mapMine(data as Row) } };
  },

  /** My best attempt on a day (my own row; RLS shows nobody else's moves) */
  async mine(supabase: Client, orgId: string, userId: string, day: string) {
    const { data, error } = await supabase
      .from("game_daily_scores")
      .select("score, moves, attempts, details")
      .eq("organization_id", orgId)
      .eq("puzzle_key", DAILY_CHAIN_KEY)
      .eq("day", day)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { success: false as const, error: gameErrorCode(error) };
    return { success: true as const, data: data ? mapMine(data as Row) : null };
  },

  async ranking(
    supabase: Client,
    orgId: string,
    period: DailyPeriod,
    day: string
  ): Promise<GameResult<DailyRankingRow[]>> {
    const { from, to } = periodRange(period, day);
    const { data, error } = await supabase.rpc("game_daily_ranking", {
      p_org: orgId,
      p_puzzle_key: DAILY_CHAIN_KEY,
      p_from: from,
      p_to: to,
      p_limit: 50,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    return {
      success: true,
      data: ((data as Row[] | null) ?? []).map((row) => ({
        userId: row.user_id as string,
        score: Number(row.score),
        days: row.days as number,
        best: row.best as number,
      })),
    };
  },
};
