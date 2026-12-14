import { describe, expect, it } from "vitest";
import {
  EMPTY,
  NEUTRAL,
  createInitialState,
  legalCells,
  outcome,
  playMove,
  resign,
  type ChainReactionState,
} from "../../chain-reaction/rules";
import type { BoardSpec } from "../../chain-reaction/topology";

/*
 * Square 3x3, cell ids:
 *   0 1 2
 *   3 4 5
 *   6 7 8
 * Corners explode at 2 orbs, edges at 3, the centre at 4.
 */
const SQUARE_3: BoardSpec = { geometry: "square", width: 3, height: 3 };

/** Plays moves for the seat whose turn it is; fails the test on a refusal */
function play(state: ChainReactionState, ...cells: number[]) {
  let current = state;
  let events: unknown[] = [];
  for (const cell of cells) {
    const result = playMove(current, current.turn as number, { cell });
    if (!result.ok) throw new Error(`move ${cell} refused: ${result.error}`);
    current = result.state;
    events = result.events;
  }
  return { state: current, events };
}

describe("placing orbs", () => {
  it("adds an orb to an empty or own cell and passes the turn", () => {
    const { state } = play(createInitialState(SQUARE_3, 2), 4, 0, 4);
    expect(state.orbs[4]).toBe(2);
    expect(state.owners[4]).toBe(0);
    expect(state.owners[0]).toBe(1);
    expect(state.turn).toBe(1);
    expect(state.moveCount).toBe(3);
  });

  it("refuses an opponent's cell, a cell off the board and a move out of turn", () => {
    const { state } = play(createInitialState(SQUARE_3, 2), 4);
    expect(playMove(state, 1, { cell: 4 })).toEqual({ ok: false, error: "illegal" });
    expect(playMove(state, 1, { cell: 9 })).toEqual({ ok: false, error: "illegal" });
    expect(playMove(state, 1, { cell: -1 })).toEqual({ ok: false, error: "illegal" });
    expect(playMove(state, 0, { cell: 0 })).toEqual({ ok: false, error: "not_your_turn" });
    expect(legalCells(state)).not.toContain(4);
    expect(legalCells(state)).toHaveLength(8);
  });

  it("never changes the state it was given", () => {
    const { state } = play(createInitialState(SQUARE_3, 2), 0, 8);
    const before = JSON.stringify(state);
    play(state, 0);
    expect(JSON.stringify(state)).toBe(before);
  });

  it("does not eliminate players who have not moved yet", () => {
    const { state, events } = play(createInitialState(SQUARE_3, 3), 4);
    expect(state.seats).toEqual(["playing", "playing", "playing"]);
    expect(events).toEqual([{ type: "place", seat: 0, cell: 4 }]);
  });
});

describe("explosions", () => {
  it("a corner at 2 orbs empties and gives one orb to each neighbour", () => {
    const { state, events } = play(createInitialState(SQUARE_3, 2), 0, 8, 0);
    expect(events).toEqual([
      { type: "place", seat: 0, cell: 0 },
      { type: "wave", seat: 0, cells: [0] },
    ]);
    expect(state.orbs.slice(0, 4)).toEqual([0, 1, 0, 1]);
    expect(state.owners[0]).toBe(EMPTY);
    expect(state.owners[1]).toBe(0);
    expect(state.owners[3]).toBe(0);
  });

  it("chains in waves: a corner sets off the edge next to it", () => {
    // P0: 0, 1 | P1: 8, 6, 8 (that corner explodes into 5 and 7) | P0: 0
    const { state, events } = play(createInitialState(SQUARE_3, 2), 0, 8, 1, 6, 1, 8, 0);
    expect(events).toEqual([
      { type: "place", seat: 0, cell: 0 },
      { type: "wave", seat: 0, cells: [0] },
      { type: "wave", seat: 0, cells: [1] },
    ]);
    expect(state.orbs).toEqual([1, 0, 1, 1, 1, 1, 1, 1, 0]);
    expect(state.owners.slice(0, 5)).toEqual([0, EMPTY, 0, 0, 0]);
    expect(state.orbs.reduce((a, b) => a + b, 0)).toBe(state.moveCount);
  });

  it("converts the opponent's orbs and ends the game mid-reaction", () => {
    const { state, events } = play(createInitialState(SQUARE_3, 2), 0, 1, 0);
    expect(events).toEqual([
      { type: "place", seat: 0, cell: 0 },
      { type: "wave", seat: 0, cells: [0] },
      { type: "eliminated", seats: [1] },
      { type: "finished", winner: 0 },
    ]);
    expect(state.orbs[1]).toBe(2);
    expect(state.owners[1]).toBe(0);
    expect(state.winner).toBe(0);
    expect(state.turn).toBeNull();
    expect(outcome(state)).toEqual({ finished: true, placements: [[0], [1]] });
    expect(playMove(state, 1, { cell: 5 })).toEqual({ ok: false, error: "finished" });
  });

  it("skips eliminated players in the turn order", () => {
    // 3 players; P0 takes P1's only cell while P2 keeps playing
    const start = createInitialState(SQUARE_3, 3);
    const { state, events } = play(start, 0, 1, 8, 0);
    expect(events).toContainEqual({ type: "eliminated", seats: [1] });
    expect(state.seats).toEqual(["playing", "eliminated", "playing"]);
    expect(state.turn).toBe(2);
    expect(playMove(state, 1, { cell: 5 })).toEqual({ ok: false, error: "out" });
  });
});

describe("resigning", () => {
  it("leaves the orbs as neutral cells nobody can add to", () => {
    const { state } = play(createInitialState(SQUARE_3, 3), 0, 8, 4);
    const result = resign(state, 1);
    if (!result.ok) throw new Error(result.error);
    expect(result.events).toEqual([{ type: "resigned", seat: 1 }]);
    expect(result.state.owners[8]).toBe(NEUTRAL);
    expect(result.state.orbs[8]).toBe(1);
    expect(result.state.turn).toBe(0);
    expect(playMove(result.state, 0, { cell: 8 })).toEqual({ ok: false, error: "illegal" });
    // The turn then skips the seat that resigned
    expect(play(result.state, 3).state.turn).toBe(2);
  });

  it("passes the turn when the player to move resigns", () => {
    const { state } = play(createInitialState(SQUARE_3, 3), 0, 8, 4);
    const result = resign(state, 0);
    if (!result.ok) throw new Error(result.error);
    expect(result.state.turn).toBe(1);
  });

  it("ends the game when one player is left, with places in reverse order of leaving", () => {
    const { state } = play(createInitialState(SQUARE_3, 3), 0, 8, 4);
    const first = resign(state, 1);
    if (!first.ok) throw new Error(first.error);
    const second = resign(first.state, 2);
    if (!second.ok) throw new Error(second.error);
    expect(second.events).toEqual([
      { type: "resigned", seat: 2 },
      { type: "finished", winner: 0 },
    ]);
    expect(outcome(second.state)).toEqual({ finished: true, placements: [[0], [2], [1]] });
    expect(resign(second.state, 0)).toEqual({ ok: false, error: "finished" });
  });

  it("refuses a seat that is already out or does not exist", () => {
    const { state } = play(createInitialState(SQUARE_3, 3), 0, 8, 4);
    const first = resign(state, 1);
    if (!first.ok) throw new Error(first.error);
    expect(resign(first.state, 1)).toEqual({ ok: false, error: "out" });
    expect(resign(first.state, 7)).toEqual({ ok: false, error: "illegal" });
  });

  it("a neutral cell can still be captured by an explosion", () => {
    const { state } = play(createInitialState(SQUARE_3, 3), 0, 1, 8);
    const resigned = resign(state, 1);
    if (!resigned.ok) throw new Error(resigned.error);
    const { state: after } = play(resigned.state, 0);
    expect(after.owners[1]).toBe(0);
    expect(after.orbs[1]).toBe(2);
  });
});

describe("outcome", () => {
  it("is open until the game ends", () => {
    expect(outcome(createInitialState(SQUARE_3, 2))).toEqual({ finished: false, placements: [] });
  });

  it("needs at least two players", () => {
    expect(() => createInitialState(SQUARE_3, 1)).toThrow();
  });
});
