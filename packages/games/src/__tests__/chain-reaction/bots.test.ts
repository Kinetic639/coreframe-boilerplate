import { describe, expect, it } from "vitest";
import { createRng } from "../../core/rng";
import { greedyBot, heuristicBot, randomBot } from "../../chain-reaction/bots";
import { canPlace, createInitialState, playMove } from "../../chain-reaction/rules";
import { simulate } from "../../chain-reaction/simulate";
import type { BoardSpec } from "../../chain-reaction/topology";

const SQ3: BoardSpec = { geometry: "square", width: 3, height: 3 };
const SQ5: BoardSpec = { geometry: "square", width: 5, height: 5 };

describe("bots", () => {
  it("always pick a legal cell", () => {
    const rng = createRng(3);
    for (const bot of [randomBot, greedyBot, heuristicBot(0)]) {
      let state = createInitialState(SQ5, 3);
      while (state.turn !== null && state.moveCount < 500) {
        const cell = bot(state, rng);
        expect(canPlace(state, state.turn, cell)).toBe(true);
        const result = playMove(state, state.turn, { cell });
        if (!result.ok) throw new Error(result.error);
        state = result.state;
      }
      expect(state.winner).not.toBeNull();
    }
  });

  it("take a winning capture when there is one", () => {
    // P0 corner 0 (1 orb, critical), P1 at 1 with 1 orb: P0 playing 0 wins
    let state = createInitialState(SQ3, 2);
    for (const [seat, cell] of [
      [0, 0],
      [1, 1],
    ] as const) {
      const result = playMove(state, seat, { cell });
      if (!result.ok) throw new Error(result.error);
      state = result.state;
    }
    const rng = createRng(1);
    for (const bot of [greedyBot, heuristicBot(0)]) {
      const cell = bot(state, rng);
      const result = playMove(state, 0, { cell });
      expect(result.ok && result.state.winner).toBe(0);
    }
  });

  it("the heuristic bot beats the random bot most of the time", () => {
    const report = simulate({
      board: SQ5,
      players: 2,
      games: 100,
      bots: [heuristicBot(0), randomBot],
      seed: "duel",
    });
    expect(report.seatWinRate[0]!).toBeGreaterThan(0.8);
  });
});

describe("simulate", () => {
  it("reports consistent, reproducible numbers", () => {
    const options = { board: SQ5, players: 3, games: 50, bots: randomBot, seed: 42 };
    const report = simulate(options);
    expect(report.cells).toBe(25);
    expect(report.capacity).toBe(55);
    expect(report.seatWinRate.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    expect(report.movesP10).toBeLessThanOrEqual(report.movesP90);
    expect(report.movesPerPlayer).toBeCloseTo(report.movesMean / 3, 0);
    expect(simulate(options)).toEqual(report);
  });

  it("needs a bot for every seat", () => {
    expect(() =>
      simulate({ board: SQ5, players: 3, games: 1, bots: [randomBot, randomBot] })
    ).toThrow();
  });
});
