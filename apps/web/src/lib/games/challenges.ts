import type { GamePlayer, GameSummary } from "./types";

/**
 * Challenges: "/gra" invites people for a short time. The conversation's
 * window shows the challenge while it waits; nothing is written to the chat.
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

export interface OpenChallenge {
  game: GameSummary;
  /** I was challenged, or I sent it and someone has not answered yet */
  role: "invited" | "host";
  /** When the challenge lapses (ms); the latest invitation for the host */
  expiresAt: number;
}

/** The newest open challenge in a conversation, for me; null when none waits */
export function openChallenge(
  games: readonly GameSummary[],
  conversationId: string,
  meId: string,
  now: number
): OpenChallenge | null {
  for (const game of [...games].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (game.status !== "lobby" || game.conversationId !== conversationId) continue;
    if (game.createdBy === meId) {
      const waiting = game.players.filter((p) => isChallengeOpen(p, now));
      if (waiting.length === 0) continue;
      const expiresAt = Math.max(
        ...waiting.map((p) => (p.inviteExpiresAt ? Date.parse(p.inviteExpiresAt) : now))
      );
      return { game, role: "host", expiresAt };
    }
    const me = game.players.find((p) => p.userId === meId);
    if (me && isChallengeOpen(me, now)) {
      const expiresAt = me.inviteExpiresAt ? Date.parse(me.inviteExpiresAt) : now;
      return { game, role: "invited", expiresAt };
    }
  }
  return null;
}

/** "1:42" */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
