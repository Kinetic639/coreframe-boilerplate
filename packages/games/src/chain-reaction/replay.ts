import { EMPTY, NEUTRAL, type ChainReactionEvent } from "./rules";
import { generateBoard, type BoardSpec } from "./topology";

/** What the board shows at one step of an animation */
export interface ReplayFrame {
  owners: number[];
  orbs: number[];
  /** Cells that burst in this step (empty for a placed orb or a resignation) */
  exploding: number[];
  /** Cell that got an orb from the player in this step */
  placed: number | null;
  /**
   * Orbs in the air: a bursting cell sends one orb to each neighbour. Set on
   * the step where the orbs have left their cells and not yet landed; the
   * next step shows them landed.
   */
  flights: ReplayFlight[];
  /** Seat whose orbs fly (colour of the flights); null without flights */
  flightSeat: number | null;
  /** Cells that just got orbs (a landing or the placed orb) */
  landed: number[];
}

/** One orb flying from a bursting cell to a neighbour */
export interface ReplayFlight {
  from: number;
  to: number;
}

/**
 * The steps between two states, rebuilt from a move's events: the placed
 * orb, then two frames per wave of explosions (orbs in the air, orbs
 * landed), then a resignation's orbs turning neutral. The last frame equals the engine's state after the move
 * (tested), so a client can animate other players' moves from what the
 * server stored, without the moves being played again.
 */
export function replayFrames(
  board: BoardSpec,
  owners: readonly number[],
  orbs: readonly number[],
  events: readonly ChainReactionEvent[]
): ReplayFrame[] {
  const cells = generateBoard(board).cells;
  const o = [...owners];
  const n = [...orbs];
  const frames: ReplayFrame[] = [];
  const push = (frame: Partial<ReplayFrame>) =>
    frames.push({
      owners: [...o],
      orbs: [...n],
      exploding: [],
      placed: null,
      flights: [],
      flightSeat: null,
      landed: [],
      ...frame,
    });

  for (const event of events) {
    if (event.type === "place") {
      o[event.cell] = event.seat;
      n[event.cell] = (n[event.cell] ?? 0) + 1;
      push({ placed: event.cell, landed: [event.cell] });
    } else if (event.type === "wave") {
      for (const cell of event.cells) {
        const remaining = (n[cell] ?? 0) - (cells[cell]?.criticalMass ?? 0);
        n[cell] = remaining;
        if (remaining === 0) o[cell] = EMPTY;
      }
      const flights: ReplayFlight[] = [];
      for (const cell of event.cells) {
        for (const neighbor of cells[cell]?.neighbors ?? [])
          flights.push({ from: cell, to: neighbor });
      }
      // Orbs in the air: they left the bursting cells and have not landed yet
      push({ exploding: [...event.cells], flights, flightSeat: event.seat });
      for (const flight of flights) {
        n[flight.to] = (n[flight.to] ?? 0) + 1;
        o[flight.to] = event.seat;
      }
      push({ landed: [...new Set(flights.map((flight) => flight.to))] });
    } else if (event.type === "resigned") {
      for (let cell = 0; cell < o.length; cell++) if (o[cell] === event.seat) o[cell] = NEUTRAL;
      push({});
    }
  }
  return frames;
}

/** Parses events stored with a move (database JSON); unknown entries are dropped */
export function parseEvents(input: unknown): ChainReactionEvent[] {
  if (!Array.isArray(input)) return [];
  return input.filter(
    (event): event is ChainReactionEvent =>
      typeof event === "object" &&
      event !== null &&
      typeof (event as { type?: unknown }).type === "string"
  );
}
