import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRng, randomInt } from "../../core/rng";
import { randomBot } from "../../chain-reaction/bots";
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
import { generateBoard, type BoardSpec } from "../../chain-reaction/topology";

type Action = { kind: "move"; seat: number; cell: number } | { kind: "resign"; seat: number };

const boardArb: fc.Arbitrary<BoardSpec> = fc.oneof(
  fc.record({
    geometry: fc.constant("square" as const),
    width: fc.integer({ min: 3, max: 6 }),
    height: fc.integer({ min: 3, max: 6 }),
  }),
  fc.record({ geometry: fc.constant("hexagon" as const), side: fc.integer({ min: 2, max: 4 }) }),
  fc.record({ geometry: fc.constant("triangle" as const), side: fc.integer({ min: 3, max: 7 }) })
);

/** Plays a random game (with the odd resignation) and records every action */
function randomGame(board: BoardSpec, players: number, seed: number, resignRate: number) {
  const rng = createRng(seed);
  let state = createInitialState(board, players);
  const states: ChainReactionState[] = [state];
  const actions: Action[] = [];
  const limit = generateBoard(board).capacity * 10;
  while (state.turn !== null && state.moveCount < limit) {
    let action: Action;
    if (rng() < resignRate) {
      const playing = state.seats.flatMap((s, seat) => (s === "playing" ? [seat] : []));
      action = { kind: "resign", seat: playing[randomInt(rng, playing.length)]! };
    } else {
      action = { kind: "move", seat: state.turn, cell: randomBot(state, rng) };
    }
    const result =
      action.kind === "move"
        ? playMove(state, action.seat, { cell: action.cell })
        : resign(state, action.seat);
    if (!result.ok) throw new Error(`Refused ${JSON.stringify(action)}: ${result.error}`);
    actions.push(action);
    state = result.state;
    states.push(state);
  }
  return { state, states, actions };
}

function checkInvariants(state: ChainReactionState) {
  const board = generateBoard(state.board);
  const total = state.orbs.reduce((sum, n) => sum + n, 0);
  expect(total).toBe(state.moveCount);
  // Plain checks per cell: an expect() per cell makes the property runs slow
  state.owners.forEach((owner, cell) => {
    const orbs = state.orbs[cell]!;
    const ownerOk = owner === EMPTY || owner === NEUTRAL || state.seats[owner] !== undefined;
    // A board in play is stable; a finished one may stop mid-reaction
    const stable = state.winner !== null || orbs < board.cells[cell]!.criticalMass;
    if (orbs < 0 || (owner === EMPTY) !== (orbs === 0) || !ownerOk || !stable) {
      throw new Error(`Bad cell ${cell}: owner ${owner}, orbs ${orbs}, move ${state.moveCount}`);
    }
  });
  const playing = state.seats.filter((s) => s === "playing").length;
  if (state.winner === null) {
    expect(playing).toBeGreaterThanOrEqual(2);
    expect(state.seats[state.turn!]).toBe("playing");
    expect(legalCells(state).length).toBeGreaterThan(0);
  } else {
    expect(state.turn).toBeNull();
    expect(playing).toBe(1);
    expect(state.seats[state.winner]).toBe("playing");
    const placements = outcome(state)
      .placements.flat()
      .sort((a, b) => a - b);
    expect(placements).toEqual(state.seats.map((_, seat) => seat));
  }
  // Nobody is eliminated before their first move
  state.seats.forEach((s, seat) => {
    if (s === "eliminated") expect(state.moved[seat]).toBe(true);
    if (s !== "playing") expect(state.outOrder.flat()).toContain(seat);
  });
}

describe("random games keep the invariants", () => {
  it("after every move and resignation", () => {
    fc.assert(
      fc.property(
        boardArb,
        fc.integer({ min: 2, max: 6 }),
        fc.integer(),
        fc.constantFrom(0, 0.02),
        (board, players, seed, resignRate) => {
          const { states } = randomGame(board, players, seed, resignRate);
          for (const state of states) checkInvariants(state);
        }
      ),
      { numRuns: 200 }
    );
  }, 60_000);

  it("replaying the same actions gives the same states", () => {
    fc.assert(
      fc.property(
        boardArb,
        fc.integer({ min: 2, max: 4 }),
        fc.integer(),
        (board, players, seed) => {
          const { states, actions } = randomGame(board, players, seed, 0.02);
          let state = createInitialState(board, players);
          actions.forEach((action, i) => {
            const result =
              action.kind === "move"
                ? playMove(state, action.seat, { cell: action.cell })
                : resign(state, action.seat);
            if (!result.ok) throw new Error(result.error);
            state = result.state;
            expect(state).toEqual(states[i + 1]);
          });
        }
      ),
      { numRuns: 100 }
    );
  }, 60_000);

  it("never changes the state it was given", () => {
    fc.assert(
      fc.property(boardArb, fc.integer(), (board, seed) => {
        const { states, actions } = randomGame(board, 3, seed, 0.02);
        const snapshot = JSON.stringify(states);
        actions.forEach((action, i) => {
          const before = states[i]!;
          if (action.kind === "move") playMove(before, action.seat, { cell: action.cell });
          else resign(before, action.seat);
        });
        expect(JSON.stringify(states)).toBe(snapshot);
      }),
      { numRuns: 50 }
    );
  }, 60_000);
});

describe("bulk random games", () => {
  it("10,000 games on catalog-sized boards all finish", () => {
    const boards: BoardSpec[] = [
      { geometry: "square", width: 5, height: 5 },
      { geometry: "square", width: 6, height: 6 },
      { geometry: "hexagon", side: 3 },
      { geometry: "triangle", side: 7 },
    ];
    let finished = 0;
    for (let i = 0; i < 10_000; i++) {
      const board = boards[i % boards.length]!;
      const players = 2 + (i % 5);
      const { state } = randomGame(board, players, i, 0);
      if (state.winner !== null) finished++;
    }
    expect(finished).toBe(10_000);
  }, 120_000);
});
