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
}

/**
 * The steps between two states, rebuilt from a move's events: the placed
 * orb, then one frame per wave of explosions, then a resignation's orbs
 * turning neutral. The last frame equals the engine's state after the move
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
  const push = (exploding: number[], placed: number | null) =>
    frames.push({ owners: [...o], orbs: [...n], exploding, placed });

  for (const event of events) {
    if (event.type === "place") {
      o[event.cell] = event.seat;
      n[event.cell] = (n[event.cell] ?? 0) + 1;
      push([], event.cell);
    } else if (event.type === "wave") {
      for (const cell of event.cells) {
        const remaining = (n[cell] ?? 0) - (cells[cell]?.criticalMass ?? 0);
        n[cell] = remaining;
        if (remaining === 0) o[cell] = EMPTY;
      }
      for (const cell of event.cells) {
        for (const neighbor of cells[cell]?.neighbors ?? []) {
          n[neighbor] = (n[neighbor] ?? 0) + 1;
          o[neighbor] = event.seat;
        }
      }
      push([...event.cells], null);
    } else if (event.type === "resigned") {
      for (let cell = 0; cell < o.length; cell++) if (o[cell] === event.seat) o[cell] = NEUTRAL;
      push([], null);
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
