import { playMove, type ChainReactionState } from "@repo/games/chain-reaction";
import type { GameDetail } from "./types";

/**
 * A move a player sends to the others on the game channel the moment they
 * play, before the server has stored it. The others apply it with the same
 * engine, so the board moves at once; the server's answer then confirms the
 * same version (or replaces it, if the move was refused).
 */
export interface PeerMove {
  /** The version the move was played on */
  version: number;
  seat: number;
  cell: number;
  userId: string;
}

export function isPeerMove(value: unknown): value is PeerMove {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Number.isInteger(v.version) &&
    Number.isInteger(v.seat) &&
    Number.isInteger(v.cell) &&
    typeof v.userId === "string"
  );
}

function asState(state: unknown): ChainReactionState | null {
  if (typeof state !== "object" || state === null) return null;
  const s = state as Partial<ChainReactionState>;
  return Array.isArray(s.owners) && Array.isArray(s.orbs) && s.board
    ? (s as ChainReactionState)
    : null;
}

/**
 * The game after a peer's move, with the move and its events for the
 * animation; null when it does not fit what is cached (another version,
 * someone else's seat, a move the engine refuses).
 */
export function applyPeerMove(
  detail: GameDetail,
  move: PeerMove,
  now = new Date()
): GameDetail | null {
  if (detail.status !== "active" || detail.version !== move.version) return null;
  if (detail.gameKey !== "chain-reaction") return null;
  const state = asState(detail.state);
  if (!state) return null;
  const player = detail.players.find((p) => p.seat === move.seat);
  if (!player || player.userId !== move.userId) return null;
  const result = playMove(state, move.seat, { cell: move.cell });
  if (result.ok === false) return null;
  const next = result.state;
  const turnUser =
    next.turn === null ? null : detail.players.find((p) => p.seat === next.turn)?.userId;
  return {
    ...detail,
    state: next,
    version: detail.version + 1,
    turnUserIds: turnUser ? [turnUser] : [],
    optimisticAt: now.getTime(),
    moves: [
      {
        moveNo: detail.version + 1,
        kind: "move",
        seat: move.seat,
        userId: move.userId,
        move: { cell: move.cell },
        events: result.events,
        createdAt: now.toISOString(),
      },
    ],
  };
}
