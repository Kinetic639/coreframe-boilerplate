import { describe, expect, it } from "vitest";
import {
  effectiveStatus,
  formatCountdown,
  incomingChallenges,
  isChallengeOpen,
} from "../challenges";
import type { GamePlayer, GameSummary } from "../types";

const NOW = Date.parse("2026-12-14T17:00:00Z");
const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();

function player(userId: string, status: GamePlayer["status"], expiresIn?: number): GamePlayer {
  return {
    userId,
    status,
    seat: null,
    place: null,
    invitedBy: null,
    forfeitRequested: false,
    joinedAt: null,
    inviteExpiresAt: expiresIn === undefined ? null : at(expiresIn),
    rematchRequestedAt: null,
  };
}

function game(id: string, players: GamePlayer[], extra: Partial<GameSummary> = {}): GameSummary {
  return {
    id,
    organizationId: "o",
    conversationId: "c1",
    gameKey: "chain-reaction",
    engineVersion: 1,
    status: "lobby",
    config: {},
    minPlayers: 2,
    maxPlayers: 6,
    version: 0,
    turnUserIds: [],
    createdBy: "host",
    rematchOf: null,
    chatConversationId: null,
    createdAt: at(-10),
    updatedAt: at(-10),
    startedAt: null,
    finishedAt: null,
    players,
    ...extra,
  };
}

describe("challenges", () => {
  it("lapses an invitation at its deadline", () => {
    expect(isChallengeOpen(player("a", "invited", 30), NOW)).toBe(true);
    expect(isChallengeOpen(player("a", "invited", 0), NOW)).toBe(false);
    expect(effectiveStatus(player("a", "invited", -1), NOW)).toBe("expired");
    expect(effectiveStatus(player("a", "joined"), NOW)).toBe("joined");
  });

  it("shows the invited person their open challenges", () => {
    const g = game("g1", [player("host", "joined"), player("me", "invited", 90)]);
    expect(incomingChallenges([g], "me", NOW)).toHaveLength(1);
    expect(incomingChallenges([g], "me", NOW)[0]?.expiresAt).toBe(NOW + 90_000);
    expect(incomingChallenges([g], "host", NOW)).toEqual([]);
  });

  it("hides it once answered, lapsed or started", () => {
    const declined = game("g1", [player("host", "joined"), player("me", "declined")]);
    const lapsed = game("g2", [player("host", "joined"), player("me", "invited", -5)]);
    const started = game("g3", [player("me", "invited", 60)], { status: "active" });
    expect(incomingChallenges([declined, lapsed, started], "me", NOW)).toEqual([]);
  });

  it("formats the countdown", () => {
    expect(formatCountdown(102_000)).toBe("1:42");
    expect(formatCountdown(500)).toBe("0:01");
    expect(formatCountdown(-1)).toBe("0:00");
  });
});
