/**
 * Personal game statistics, computed from finished games (no extra table).
 * A win among 2 players and among 6 are not alike, so next to the raw
 * count there is "wins above expectation": the sum of (won − 1 / players).
 */

export interface StatsGame {
  gameId: string;
  gameKey: string;
  finishedAt: string;
  /** Seated players with their final places (1 = winner) */
  players: Array<{ userId: string; place: number | null }>;
}

export interface HeadToHead {
  userId: string;
  /** Games where I finished above them */
  wins: number;
  losses: number;
}

export interface RecentGame {
  gameId: string;
  gameKey: string;
  finishedAt: string;
  place: number;
  players: number;
}

export interface GameStats {
  played: number;
  wins: number;
  /** Mean place, 1 = always first; null before any game */
  averagePlace: number | null;
  /** Σ (won − 1 / players), rounded to one decimal */
  aboveExpectation: number;
  headToHead: HeadToHead[];
  recent: RecentGame[];
}

export function computeStats(meId: string, games: StatsGame[], recentCount = 5): GameStats {
  let played = 0;
  let wins = 0;
  let placeSum = 0;
  let above = 0;
  const versus = new Map<string, HeadToHead>();
  const recent: RecentGame[] = [];

  const sorted = [...games].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  for (const game of sorted) {
    const seated = game.players.filter((p) => p.place !== null);
    const me = seated.find((p) => p.userId === meId);
    if (!me || me.place === null || seated.length < 2) continue;
    played += 1;
    placeSum += me.place;
    const won = me.place === 1;
    if (won) wins += 1;
    above += (won ? 1 : 0) - 1 / seated.length;
    for (const other of seated) {
      if (other.userId === meId || other.place === null || other.place === me.place) continue;
      const row = versus.get(other.userId) ?? { userId: other.userId, wins: 0, losses: 0 };
      if (me.place < other.place) row.wins += 1;
      else row.losses += 1;
      versus.set(other.userId, row);
    }
    if (recent.length < recentCount) {
      recent.push({
        gameId: game.gameId,
        gameKey: game.gameKey,
        finishedAt: game.finishedAt,
        place: me.place,
        players: seated.length,
      });
    }
  }

  return {
    played,
    wins,
    averagePlace: played > 0 ? Math.round((placeSum / played) * 10) / 10 : null,
    aboveExpectation: Math.round(above * 10) / 10,
    headToHead: [...versus.values()].sort(
      (a, b) => b.wins + b.losses - (a.wins + a.losses) || a.userId.localeCompare(b.userId)
    ),
    recent,
  };
}
