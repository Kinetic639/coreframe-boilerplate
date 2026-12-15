/**
 * The game clock of a duel (config.clockSeconds): each player has that much
 * time for the whole game, spent while it is their turn (a chess clock).
 * Whoever runs out loses. The server allows a little more, for the network.
 */
export const CLOCK_GRACE_MS = 2_000;

export function clockSecondsOf(config: unknown): number | null {
  if (typeof config !== "object" || config === null) return null;
  const value = (config as Record<string, unknown>).clockSeconds;
  return typeof value === "number" && value > 0 ? value : null;
}

/** A duel: two players in their own conversation, no lobby */
export function isDuel(config: unknown): boolean {
  return (
    typeof config === "object" &&
    config !== null &&
    (config as Record<string, unknown>).mode === "duel"
  );
}

export interface ClockMove {
  user_id: string | null;
  kind: string;
  created_at: string;
}

/** Time each player has used by the last move, and when the current turn began */
export interface GameClock {
  usedMs: Record<string, number>;
  /** The turn the clock runs for now, and since when */
  turnUserId: string | null;
  turnStartedAt: string;
}

/** The clock from the game's start and its moves (in order) */
export function clockFromMoves(
  startedAt: string,
  moves: ClockMove[],
  turnUserId: string | null
): GameClock {
  const usedMs: Record<string, number> = {};
  let previous = Date.parse(startedAt);
  let turnStartedAt = startedAt;
  for (const move of moves) {
    if (move.kind !== "move" || !move.user_id) continue;
    const at = Date.parse(move.created_at);
    usedMs[move.user_id] = (usedMs[move.user_id] ?? 0) + Math.max(at - previous, 0);
    previous = at;
    turnStartedAt = move.created_at;
  }
  return { usedMs, turnUserId, turnStartedAt };
}

/** Time left for `userId` at `now` (ms, never below 0) */
export function timeLeft(
  clock: GameClock,
  limitSeconds: number,
  userId: string,
  now: number
): number {
  let used = clock.usedMs[userId] ?? 0;
  if (clock.turnUserId === userId) used += Math.max(now - Date.parse(clock.turnStartedAt), 0);
  return Math.max(limitSeconds * 1000 - used, 0);
}

/**
 * The clock as the board shows it: a move shown ahead of the server
 * (optimisticAt) already stopped its player's time and started the next one's
 */
export function shownClock(
  clock: GameClock,
  turnUserId: string | null,
  optimisticAt: number | undefined
): GameClock {
  if (optimisticAt === undefined || turnUserId === clock.turnUserId || !clock.turnUserId) {
    return clock;
  }
  const spent = Math.max(optimisticAt - Date.parse(clock.turnStartedAt), 0);
  return {
    usedMs: {
      ...clock.usedMs,
      [clock.turnUserId]: (clock.usedMs[clock.turnUserId] ?? 0) + spent,
    },
    turnUserId,
    turnStartedAt: new Date(optimisticAt).toISOString(),
  };
}

/** "2:41" */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
