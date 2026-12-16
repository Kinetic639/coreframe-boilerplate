import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CELL_POINTS,
  CLEAR_BONUS,
  DAILY_MOVES,
  SPARE_MOVE_POINTS,
  canPlayDaily,
  dailyPuzzle,
  dailyScore,
  isDailyDay,
  playDailyMove,
  replayDaily,
  startDaily,
  type DailyPuzzle,
  type DailyState,
} from "../../chain-reaction/daily";
import { replayFrames } from "../../chain-reaction/replay";
import { EMPTY } from "../../chain-reaction/rules";
import { generateBoard } from "../../chain-reaction/topology";

const legal = (state: DailyState) =>
  state.game.owners.map((_, cell) => cell).filter((cell) => canPlayDaily(state, cell));

/** A 3 × 3 puzzle made by hand: grey orbs one short of exploding along the top row */
function handPuzzle(): DailyPuzzle {
  const owners = Array(9).fill(EMPTY);
  const orbs = Array(9).fill(0);
  for (const [cell, count] of [
    [1, 2],
    [2, 1],
    [5, 1],
  ] as const) {
    owners[cell] = 1;
    orbs[cell] = count;
  }
  return {
    day: "2027-01-01",
    board: { geometry: "square", width: 3, height: 3 },
    moves: 3,
    owners,
    orbs,
  };
}

describe("isDailyDay", () => {
  it("accepts real dates only", () => {
    expect(isDailyDay("2027-02-28")).toBe(true);
    expect(isDailyDay("2027-02-29")).toBe(false);
    expect(isDailyDay("2027-2-1")).toBe(false);
    expect(isDailyDay("x")).toBe(false);
  });
});

describe("dailyPuzzle", () => {
  it("is the same for the same day and differs between days", () => {
    expect(dailyPuzzle("2027-01-05")).toEqual(dailyPuzzle("2027-01-05"));
    expect(dailyPuzzle("2027-01-05")).not.toEqual(dailyPuzzle("2027-01-06"));
  });

  it("keeps fewer orbs than edges, no cell critical, and room to play", () => {
    for (let d = 1; d <= 60; d++) {
      const day = new Date(Date.UTC(2027, 0, d)).toISOString().slice(0, 10);
      const puzzle = dailyPuzzle(day);
      const board = generateBoard(puzzle.board);
      const edges = board.cells.reduce((sum, c) => sum + c.neighbors.length, 0) / 2;
      const total = puzzle.orbs.reduce((a, b) => a + b, 0);
      expect(total + DAILY_MOVES).toBeLessThan(edges);
      board.cells.forEach((cell) => {
        expect(puzzle.orbs[cell.id]).toBeLessThan(cell.criticalMass);
        expect(puzzle.orbs[cell.id] === 0).toBe(puzzle.owners[cell.id] === EMPTY);
      });
      expect(puzzle.owners.filter((o) => o === EMPTY).length).toBeGreaterThan(DAILY_MOVES);
      expect(puzzle.owners.includes(1)).toBe(true);
    }
  });
});

describe("playDailyMove", () => {
  it("scores waves by their number and finishes on clearing the board", () => {
    let state = startDaily(handPuzzle());
    // Corner 0 (critical mass 2): first orb, no explosion
    let result = playDailyMove(state, 0)!;
    expect(result.points).toBe(0);
    state = result.state;
    // Second orb: 0 explodes (wave 1), 1 explodes (wave 2), 2 explodes (wave 3), then 5
    result = playDailyMove(state, 0)!;
    expect(result.waves).toBeGreaterThanOrEqual(3);
    state = result.state;
    expect(state.game.owners.includes(1)).toBe(false);
    expect(state.finished).toBe(true);
    expect(state.cleared).toBe(true);
    expect(state.game.winner).toBe(0);
    const score = dailyScore(state);
    expect(score.bonus).toBe(CLEAR_BONUS + SPARE_MOVE_POINTS);
    expect(score.cellPoints).toBe(score.cells * CELL_POINTS);
    expect(score.total).toBe(score.chainPoints + score.cellPoints + score.bonus);
    expect(playDailyMove(state, 3)).toBeNull();
  });

  it("refuses grey cells and cells off the board", () => {
    const state = startDaily(handPuzzle());
    expect(playDailyMove(state, 1)).toBeNull();
    expect(playDailyMove(state, 9)).toBeNull();
    expect(playDailyMove(state, -1)).toBeNull();
    expect(playDailyMove(state, 0.5)).toBeNull();
  });

  it("does not change its input", () => {
    const state = startDaily(handPuzzle());
    const copy = structuredClone(state);
    playDailyMove(state, 0);
    playDailyMove(playDailyMove(state, 0)!.state, 0);
    expect(state).toEqual(copy);
  });
});

describe("replayDaily", () => {
  it("needs a whole, legal attempt", () => {
    const day = "2027-03-10";
    let state = startDaily(dailyPuzzle(day));
    while (!state.finished) state = playDailyMove(state, legal(state)[0]!)!.state;
    expect(replayDaily(day, state.moves)).toEqual(state);
    expect(replayDaily(day, state.moves.slice(0, -1))).toBeNull();
    expect(replayDaily(day, [...state.moves, legal(startDaily(dailyPuzzle(day)))[0]!])).toBeNull();
    expect(replayDaily("2027-13-01", state.moves)).toBeNull();
  });

  it("random attempts: replay frames match the state and the score adds up", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.array(fc.nat(), { minLength: DAILY_MOVES, maxLength: DAILY_MOVES }),
        (offset, picks) => {
          const day = new Date(Date.UTC(2027, 0, 1 + offset)).toISOString().slice(0, 10);
          let state = startDaily(dailyPuzzle(day));
          for (const pick of picks) {
            if (state.finished) break;
            const cells = legal(state);
            const before = state.game;
            const result = playDailyMove(state, cells[pick % cells.length]!)!;
            const frames = replayFrames(before.board, before.owners, before.orbs, result.events);
            const last = frames[frames.length - 1]!;
            expect(last.owners).toEqual(result.state.game.owners);
            expect(last.orbs).toEqual(result.state.game.orbs);
            state = result.state;
          }
          expect(state.finished).toBe(true);
          const score = dailyScore(state);
          expect(score.total).toBe(score.chainPoints + score.cellPoints + score.bonus);
          expect(replayDaily(day, state.moves)).toEqual(state);
        }
      ),
      { numRuns: 150 }
    );
  });
});
