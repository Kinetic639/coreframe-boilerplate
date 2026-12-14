import { describe, expect, it } from "vitest";
import { createRng } from "../../core/rng";
import { randomBot } from "../../chain-reaction/bots";
import { parseEvents, replayFrames } from "../../chain-reaction/replay";
import { createInitialState, playMove, resign } from "../../chain-reaction/rules";
import type { BoardSpec } from "../../chain-reaction/topology";

const SPECS: BoardSpec[] = [
  { geometry: "square", width: 4, height: 4 },
  { geometry: "hexagon", side: 3 },
  { geometry: "triangle", side: 5 },
];

describe("replayFrames", () => {
  it("ends on the engine's state after every move of random games", () => {
    for (const [index, spec] of SPECS.entries()) {
      for (let game = 0; game < 30; game++) {
        const rng = createRng(index * 1000 + game);
        let state = createInitialState(spec, 2 + (game % 3));
        while (state.turn !== null) {
          const result = playMove(state, state.turn, { cell: randomBot(state, rng) });
          if (!result.ok) throw new Error(result.error);
          const frames = replayFrames(spec, state.owners, state.orbs, result.events);
          const last = frames[frames.length - 1]!;
          expect(last.owners).toEqual(result.state.owners);
          expect(last.orbs).toEqual(result.state.orbs);
          state = result.state;
        }
      }
    }
  });

  it("keeps every orb: in a cell or in the air", () => {
    const spec = SPECS[0]!;
    const rng = createRng(7);
    let state = createInitialState(spec, 2);
    let sawFlight = false;
    while (state.turn !== null) {
      const result = playMove(state, state.turn, { cell: randomBot(state, rng) });
      if (!result.ok) throw new Error(result.error);
      const frames = replayFrames(spec, state.owners, state.orbs, result.events);
      const total = (frame: (typeof frames)[number]) =>
        frame.orbs.reduce((sum, n) => sum + n, 0) + frame.flights.length;
      const before = state.orbs.reduce((sum, n) => sum + n, 0) + 1;
      for (const frame of frames) {
        expect(total(frame)).toBe(before);
        if (frame.flights.length > 0) {
          sawFlight = true;
          expect(frame.flightSeat).toBe(state.turn);
          for (const flight of frame.flights) expect(frame.exploding).toContain(flight.from);
        }
      }
      state = result.state;
    }
    expect(sawFlight).toBe(true);
  });

  it("shows a resignation as neutral orbs", () => {
    const spec = SPECS[0]!;
    let state = createInitialState(spec, 3);
    const moved = playMove(state, 0, { cell: 5 });
    if (!moved.ok) throw new Error(moved.error);
    state = moved.state;
    const result = resign(state, 0);
    if (!result.ok) throw new Error(result.error);
    const frames = replayFrames(spec, state.owners, state.orbs, result.events);
    expect(frames[frames.length - 1]!.owners).toEqual(result.state.owners);
  });

  it("parses stored events and drops junk", () => {
    expect(parseEvents(null)).toEqual([]);
    expect(parseEvents([{ type: "place", seat: 0, cell: 1 }, 3, null, {}])).toEqual([
      { type: "place", seat: 0, cell: 1 },
    ]);
  });
});
