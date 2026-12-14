/**
 * Hidden games: player ratings with openskill (Plackett-Luce). Every player
 * is rated from their first finished game; the organization ranking shows
 * them only when an administrator turns it on.
 */

import { rate, rating } from "openskill";

export interface StoredRating {
  user_id: string;
  mu: number;
  sigma: number;
}

export interface RatingUpdate {
  user_id: string;
  mu: number;
  sigma: number;
  won: boolean;
}

/** New ratings after a game; `placements` = user ids by final place, best first */
export function rateGame(placements: string[][], current: StoredRating[]): RatingUpdate[] {
  const players = placements.flat();
  if (players.length < 2) return [];
  const byUser = new Map(current.map((r) => [r.user_id, r]));
  const teams = players.map((userId) => {
    const stored = byUser.get(userId);
    return [stored ? { mu: stored.mu, sigma: stored.sigma } : rating()];
  });
  const rank = placements.flatMap((group, index) => group.map(() => index + 1));
  const rated = rate(teams, { rank });
  return players.map((userId, i) => ({
    user_id: userId,
    mu: rated[i]![0]!.mu,
    sigma: rated[i]![0]!.sigma,
    won: rank[i] === 1,
  }));
}
