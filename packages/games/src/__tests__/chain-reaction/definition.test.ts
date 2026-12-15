import { describe, expect, it } from "vitest";
import { chainReaction } from "../../chain-reaction/definition";
import { GAMES } from "../../index";

describe("chainReaction definition", () => {
  it("is registered under its key", () => {
    expect(GAMES["chain-reaction"]).toBe(chainReaction);
    expect(chainReaction.minPlayers).toBe(2);
    expect(chainReaction.maxPlayers).toBe(6);
  });

  it("parses valid settings", () => {
    expect(chainReaction.parseConfig({ length: "short" })).toEqual({
      length: "short",
      geometry: "auto",
    });
    expect(chainReaction.parseConfig({ length: "long", geometry: "hexagon" })).toEqual({
      length: "long",
      geometry: "hexagon",
    });
    expect(
      chainReaction.parseConfig({
        length: "standard",
        geometry: "auto",
        board: { geometry: "square", width: 4, height: 4 },
      })
    ).toEqual({
      length: "standard",
      geometry: "auto",
      board: { geometry: "square", width: 4, height: 4 },
    });
  });

  it("keeps a duel and its game time limit", () => {
    expect(
      chainReaction.parseConfig({
        length: "standard",
        geometry: "square",
        board: { geometry: "square", width: 6, height: 6 },
        mode: "duel",
        clockSeconds: 180,
      })
    ).toEqual({
      length: "standard",
      geometry: "square",
      board: { geometry: "square", width: 6, height: 6 },
      mode: "duel",
      clockSeconds: 180,
    });
    expect(chainReaction.parseConfig({ length: "short", mode: "arena" })).toBeNull();
    expect(chainReaction.parseConfig({ length: "short", clockSeconds: 7 })).toBeNull();
    expect(chainReaction.parseConfig({ length: "short", clockSeconds: null })).toEqual({
      length: "short",
      geometry: "auto",
    });
  });

  it("rejects invalid settings", () => {
    for (const input of [
      null,
      "standard",
      {},
      { length: "huge" },
      { length: "short", geometry: "circle" },
      { length: "short", board: { geometry: "square", width: 1, height: 1 } },
    ]) {
      expect(chainReaction.parseConfig(input)).toBeNull();
    }
  });

  it("parses moves", () => {
    expect(chainReaction.parseMove({ cell: 3 })).toEqual({ cell: 3 });
    expect(chainReaction.parseMove({ cell: 3, extra: true })).toEqual({ cell: 3 });
    for (const input of [null, 3, {}, { cell: -1 }, { cell: 1.5 }, { cell: "3" }]) {
      expect(chainReaction.parseMove(input)).toBeNull();
    }
  });

  it("starts on the catalog board for the player count", () => {
    const state = chainReaction.init({ length: "standard", geometry: "auto" }, 3);
    expect(state.board).toEqual({ geometry: "triangle", side: 7 });
    expect(state.seats).toEqual(["playing", "playing", "playing"]);
    expect(chainReaction.currentSeats(state)).toEqual([0]);
  });

  it("uses a fixed board when given", () => {
    const board = { geometry: "square", width: 3, height: 3 } as const;
    expect(chainReaction.init({ length: "short", geometry: "auto", board }, 2).board).toEqual(
      board
    );
  });

  it("throws when no board fits the player count", () => {
    expect(() => chainReaction.init({ length: "short", geometry: "auto" }, 1)).toThrow();
  });

  it("has no current seat once finished", () => {
    const state = chainReaction.init({ length: "short", geometry: "auto" }, 2);
    const result = chainReaction.resign(state, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(chainReaction.currentSeats(result.state)).toEqual([]);
    expect(chainReaction.seatStates(result.state)).toEqual(["playing", "resigned"]);
    expect(chainReaction.outcome(result.state)).toEqual({ finished: true, placements: [[0], [1]] });
  });
});
