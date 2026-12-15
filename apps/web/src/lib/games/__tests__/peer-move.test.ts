import { describe, expect, it } from "vitest";
import { createInitialState } from "@repo/games/chain-reaction";
import { applyPeerMove, isPeerMove } from "../peer-move";
import type { GameDetail } from "../types";

function detail(): GameDetail {
  const state = createInitialState({ geometry: "square", width: 4, height: 4 }, 2);
  return {
    id: "g",
    organizationId: "o",
    conversationId: null,
    gameKey: "chain-reaction",
    engineVersion: 1,
    status: "active",
    config: {},
    minPlayers: 2,
    maxPlayers: 6,
    version: 3,
    turnUserIds: ["a"],
    createdBy: "a",
    rematchOf: null,
    chatConversationId: null,
    createdAt: "",
    updatedAt: "",
    startedAt: "",
    finishedAt: null,
    players: ["a", "b"].map((userId, seat) => ({
      userId,
      status: "active" as const,
      seat,
      place: null,
      invitedBy: null,
      forfeitRequested: false,
      joinedAt: null,
      inviteExpiresAt: null,
      rematchRequestedAt: null,
    })),
    state,
    moves: null,
  };
}

describe("applyPeerMove", () => {
  it("plays the move on the cached game and passes the turn", () => {
    const next = applyPeerMove(detail(), { version: 3, seat: 0, cell: 5, userId: "a" });
    expect(next?.version).toBe(4);
    expect(next?.turnUserIds).toEqual(["b"]);
    expect(next?.moves?.[0]).toMatchObject({ moveNo: 4, seat: 0 });
    expect((next?.state as { orbs: number[] }).orbs[5]).toBe(1);
  });

  it("ignores moves that do not fit", () => {
    const d = detail();
    expect(applyPeerMove(d, { version: 2, seat: 0, cell: 5, userId: "a" })).toBeNull();
    expect(applyPeerMove(d, { version: 3, seat: 1, cell: 5, userId: "b" })).toBeNull();
    expect(applyPeerMove(d, { version: 3, seat: 0, cell: 5, userId: "b" })).toBeNull();
    expect(
      applyPeerMove({ ...d, status: "finished" }, { version: 3, seat: 0, cell: 5, userId: "a" })
    ).toBeNull();
  });

  it("checks the payload's shape", () => {
    expect(isPeerMove({ version: 1, seat: 0, cell: 2, userId: "a" })).toBe(true);
    expect(isPeerMove({ version: "1", seat: 0, cell: 2, userId: "a" })).toBe(false);
    expect(isPeerMove(null)).toBe(false);
  });
});
