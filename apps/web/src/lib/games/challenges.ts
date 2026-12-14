import type { GamePlayer, GameSummary } from "./types";

/**
 * Challenges: the host of a lobby invites people for a short time. The
 * invited see a card with a countdown while it waits; nothing is written to
 * any conversation.
 */

/** An invitation still waiting for an answer at `now` */
export function isChallengeOpen(player: GamePlayer, now: number): boolean {
  if (player.status !== "invited") return false;
  if (!player.inviteExpiresAt) return true;
  return Date.parse(player.inviteExpiresAt) > now;
}

/** What a lobby shows for a player: a lapsed invitation reads as expired */
export function effectiveStatus(player: GamePlayer, now: number): GamePlayer["status"] {
  return player.status === "invited" && !isChallengeOpen(player, now) ? "expired" : player.status;
}

export interface IncomingChallenge {
  game: GameSummary;
  /** When the challenge lapses (ms) */
  expiresAt: number;
}

/** Challenges waiting for my answer, newest first */
export function incomingChallenges(
  games: readonly GameSummary[],
  meId: string,
  now: number
): IncomingChallenge[] {
  const out: IncomingChallenge[] = [];
  for (const game of games) {
    if (game.status !== "lobby" || game.createdBy === meId) continue;
    const me = game.players.find((p) => p.userId === meId);
    if (!me || !isChallengeOpen(me, now)) continue;
    out.push({ game, expiresAt: me.inviteExpiresAt ? Date.parse(me.inviteExpiresAt) : now });
  }
  return out.sort((a, b) => b.game.updatedAt.localeCompare(a.game.updatedAt));
}

/** "1:42" */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
