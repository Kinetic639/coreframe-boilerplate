import type { GameDetail } from "./types";

/**
 * A move shown ahead of the server (mine, or one a player broadcast) must not
 * be undone by an answer read before the server stored it. Otherwise the board
 * jumps back (4 orbs → 3) and forward again once the move is stored.
 */

/** A move of another player: kept this long, unless that player reverts it */
export const PEER_HOLD_MS = 15_000;

/** Games with a move of mine still on its way to the server */
const pending = new Map<string, number>();

export function beginPendingMove(gameId: string): () => void {
  pending.set(gameId, (pending.get(gameId) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (pending.get(gameId) ?? 1) - 1;
    if (left > 0) pending.set(gameId, left);
    else pending.delete(gameId);
  };
}

export function hasPendingMove(gameId: string): boolean {
  return pending.has(gameId);
}

/** Which of the two to show: the board already shown or the server's answer */
export function keepOptimistic(
  previous: GameDetail | undefined,
  fetched: GameDetail,
  options: { pendingMove: boolean; now: number }
): boolean {
  if (previous?.optimisticAt === undefined) return false;
  if (fetched.version >= previous.version) return false;
  if (fetched.status !== "active") return false;
  return options.pendingMove || options.now - previous.optimisticAt < PEER_HOLD_MS;
}
