/**
 * Chain Reaction rules (classic): a player adds one orb to an empty cell or to
 * a cell of their own. A cell holding as many orbs as it has neighbours
 * explodes: it loses that many orbs, each neighbour gets one and becomes the
 * mover's. Explosions can set off more explosions.
 *
 * Explosions resolve in waves: every critical cell of a wave explodes at once,
 * then the next wave is computed. All explosions of a move belong to the
 * mover, so the final board does not depend on this order (the model is
 * abelian); waves only make the animation unambiguous.
 *
 * A player with no orbs is out, but only once every player has moved at least
 * once. The end is checked after every wave, so a reaction that would never
 * settle stops as soon as one player owns everything. A player may resign at
 * any time: their orbs stay as neutral cells nobody can add to.
 */

import type { GameErrorCode, GameOutcome, GameResult, Seat } from "../core/types";
import { generateBoard, type Board, type BoardSpec } from "./topology";

/** Owner value of an empty cell */
export const EMPTY = -1;
/** Owner value of orbs left by a player who resigned */
export const NEUTRAL = -2;
/** Safety stop; never reached in simulations (longest seen: about 100 waves) */
export const MAX_WAVES = 10_000;

export type SeatStatus = "playing" | "eliminated" | "resigned";

export interface ChainReactionState {
  board: BoardSpec;
  /** Per cell: seat, EMPTY or NEUTRAL */
  owners: number[];
  /** Per cell: orbs */
  orbs: number[];
  /** Per seat */
  seats: SeatStatus[];
  /** Per seat: has made at least one move (elimination waits for everyone) */
  moved: boolean[];
  /** Seat to move; null once the game is over */
  turn: Seat | null;
  /** Moves made so far */
  moveCount: number;
  /** Seats in the order they went out; seats in one group went out together */
  outOrder: Seat[][];
  winner: Seat | null;
}

export interface ChainReactionMove {
  cell: number;
}

export type ChainReactionEvent =
  | { type: "place"; seat: Seat; cell: number }
  /** Cells exploding together; neighbours and owners follow from the board */
  | { type: "wave"; seat: Seat; cells: number[] }
  | { type: "eliminated"; seats: Seat[] }
  | { type: "resigned"; seat: Seat }
  | { type: "finished"; winner: Seat };

type Result = GameResult<ChainReactionState, ChainReactionEvent>;

export function createInitialState(board: BoardSpec, playerCount: number): ChainReactionState {
  if (!Number.isInteger(playerCount) || playerCount < 2) {
    throw new Error("Chain Reaction needs at least 2 players");
  }
  const { cells } = generateBoard(board);
  return {
    board,
    owners: cells.map(() => EMPTY),
    orbs: cells.map(() => 0),
    seats: Array.from({ length: playerCount }, () => "playing" as const),
    moved: Array.from({ length: playerCount }, () => false),
    turn: 0,
    moveCount: 0,
    outOrder: [],
    winner: null,
  };
}

/** Whether `seat` may add an orb to `cell` (ignores whose turn it is) */
export function canPlace(state: ChainReactionState, seat: Seat, cell: number): boolean {
  const owner = state.owners[cell];
  return owner === EMPTY || owner === seat;
}

/** Cells the seat to move may play; empty when the game is over */
export function legalCells(state: ChainReactionState): number[] {
  if (state.turn === null) return [];
  const seat = state.turn;
  const result: number[] = [];
  for (let cell = 0; cell < state.owners.length; cell++) {
    if (canPlace(state, seat, cell)) result.push(cell);
  }
  return result;
}

/** Orbs per seat */
export function orbsBySeat(state: ChainReactionState): number[] {
  const totals = state.seats.map(() => 0);
  state.owners.forEach((owner, cell) => {
    if (owner >= 0) totals[owner] = (totals[owner] ?? 0) + (state.orbs[cell] ?? 0);
  });
  return totals;
}

export function playMove(state: ChainReactionState, seat: Seat, move: ChainReactionMove): Result {
  const refusal = checkTurn(state, seat);
  if (refusal) return { ok: false, error: refusal };
  const board = generateBoard(state.board);
  if (!Number.isInteger(move.cell) || move.cell < 0 || move.cell >= board.cells.length) {
    return { ok: false, error: "illegal" };
  }
  if (!canPlace(state, seat, move.cell)) return { ok: false, error: "illegal" };

  const next = copyState(state);
  const events: ChainReactionEvent[] = [{ type: "place", seat, cell: move.cell }];
  next.owners[move.cell] = seat;
  next.orbs[move.cell] = (next.orbs[move.cell] ?? 0) + 1;
  next.moved[seat] = true;
  next.moveCount += 1;

  resolveReaction(next, board, seat, events);
  if (next.winner === null) {
    settleOut(next, events);
    if (next.winner === null) next.turn = nextSeat(next, seat);
  }
  return { ok: true, state: next, events };
}

export function resign(state: ChainReactionState, seat: Seat): Result {
  if (state.winner !== null) return { ok: false, error: "finished" };
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats.length) {
    return { ok: false, error: "illegal" };
  }
  if (state.seats[seat] !== "playing") return { ok: false, error: "out" };

  const next = copyState(state);
  const events: ChainReactionEvent[] = [{ type: "resigned", seat }];
  next.seats[seat] = "resigned";
  next.outOrder.push([seat]);
  next.owners = next.owners.map((owner) => (owner === seat ? NEUTRAL : owner));

  const playing = playingSeats(next);
  if (playing.length === 1) {
    finishGame(next, playing[0] as Seat, events);
  } else if (next.turn === seat) {
    next.turn = nextSeat(next, seat);
  }
  return { ok: true, state: next, events };
}

export function outcome(state: ChainReactionState): GameOutcome {
  if (state.winner === null) return { finished: false, placements: [] };
  return { finished: true, placements: [[state.winner], ...[...state.outOrder].reverse()] };
}

function checkTurn(state: ChainReactionState, seat: Seat): GameErrorCode | null {
  if (state.winner !== null || state.turn === null) return "finished";
  if (state.seats[seat] !== "playing") return "out";
  if (state.turn !== seat) return "not_your_turn";
  return null;
}

function resolveReaction(
  state: ChainReactionState,
  board: Board,
  seat: Seat,
  events: ChainReactionEvent[]
): void {
  const critical = (cell: number) =>
    (state.orbs[cell] ?? 0) >= (board.cells[cell]?.criticalMass ?? Infinity);
  let wave = critical(lastPlaced(events)) ? [lastPlaced(events)] : [];
  let waves = 0;

  while (wave.length > 0) {
    waves += 1;
    events.push({ type: "wave", seat, cells: wave });
    for (const cell of wave) {
      const remaining = (state.orbs[cell] ?? 0) - (board.cells[cell]?.criticalMass ?? 0);
      state.orbs[cell] = remaining;
      if (remaining === 0) state.owners[cell] = EMPTY;
    }
    const touched = new Set<number>();
    for (const cell of wave) {
      for (const neighbor of board.cells[cell]?.neighbors ?? []) {
        state.orbs[neighbor] = (state.orbs[neighbor] ?? 0) + 1;
        state.owners[neighbor] = seat;
        touched.add(neighbor);
      }
      // A cell that held more than its critical mass keeps orbs and stays the mover's
      touched.add(cell);
    }

    settleOut(state, events);
    if (state.winner !== null) return;
    if (waves >= MAX_WAVES) {
      // Cannot happen with the end checked every wave; the mover would own everything
      finishGame(state, seat, events);
      return;
    }
    wave = [...touched].filter(critical).sort((a, b) => a - b);
  }
}

function lastPlaced(events: ChainReactionEvent[]): number {
  const place = events.find((event) => event.type === "place");
  return place && place.type === "place" ? place.cell : -1;
}

/** Puts out playing seats with no orbs (after the first round) and ends the game when one is left */
function settleOut(state: ChainReactionState, events: ChainReactionEvent[]): void {
  const firstRoundDone = state.seats.every(
    (status, seat) => status !== "playing" || state.moved[seat]
  );
  if (!firstRoundDone) return;
  const totals = orbsBySeat(state);
  const goneOut = state.seats
    .map((status, seat) => (status === "playing" && totals[seat] === 0 ? seat : -1))
    .filter((seat) => seat >= 0);
  if (goneOut.length > 0) {
    for (const seat of goneOut) state.seats[seat] = "eliminated";
    state.outOrder.push(goneOut);
    events.push({ type: "eliminated", seats: goneOut });
  }
  const playing = playingSeats(state);
  if (playing.length === 1) finishGame(state, playing[0] as Seat, events);
}

function finishGame(state: ChainReactionState, winner: Seat, events: ChainReactionEvent[]): void {
  // Anyone still playing besides the winner (only via the safety stop) goes out last
  const others = playingSeats(state).filter((seat) => seat !== winner);
  if (others.length > 0) {
    for (const seat of others) state.seats[seat] = "eliminated";
    state.outOrder.push(others);
    events.push({ type: "eliminated", seats: others });
  }
  state.winner = winner;
  state.turn = null;
  events.push({ type: "finished", winner });
}

function playingSeats(state: ChainReactionState): Seat[] {
  return state.seats
    .map((status, seat) => (status === "playing" ? seat : -1))
    .filter((s) => s >= 0);
}

function nextSeat(state: ChainReactionState, from: Seat): Seat | null {
  const count = state.seats.length;
  for (let step = 1; step <= count; step++) {
    const seat = (from + step) % count;
    if (state.seats[seat] === "playing") return seat;
  }
  return null;
}

function copyState(state: ChainReactionState): ChainReactionState {
  return {
    ...state,
    owners: [...state.owners],
    orbs: [...state.orbs],
    seats: [...state.seats],
    moved: [...state.moved],
    outOrder: state.outOrder.map((group) => [...group]),
  };
}
