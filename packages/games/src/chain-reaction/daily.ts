/**
 * Łańcuch dnia: a one-player Chain Reaction puzzle. Every day has one board,
 * the same for everyone, made from the date: grey orbs (seat 1, who never
 * moves) are already on it, and the player has a fixed number of moves.
 * The player adds orbs as in the classic game (an empty cell or one of their
 * own); explosions turn the grey orbs they reach into the player's.
 *
 * Score, from the moves alone (the server replays them, so a score cannot be
 * made up):
 *  - every cell that explodes in wave k of a move is worth k points, so one
 *    long chain is worth far more than many small ones;
 *  - at the end, CELL_POINTS for every cell the player owns;
 *  - clearing every grey orb ends the puzzle early with CLEAR_BONUS plus
 *    SPARE_MOVE_POINTS for every move left.
 *
 * Reactions always settle: a puzzle holds fewer orbs than the board has
 * edges (chip-firing on a finite graph then stops), which the generator
 * keeps to; MAX_DAILY_WAVES is only a safety stop.
 */

import { createRng, randomInt, type Rng } from "../core/rng";
import { EMPTY, type ChainReactionEvent, type ChainReactionState } from "./rules";
import { generateBoard, type Board, type BoardSpec } from "./topology";

/** The player's seat; grey orbs are seat RIVAL */
export const PLAYER = 0;
export const RIVAL = 1;

export const DAILY_MOVES = 10;
export const CELL_POINTS = 1;
export const CLEAR_BONUS = 25;
export const SPARE_MOVE_POINTS = 10;
const MAX_DAILY_WAVES = 2_000;
/** Share of cells with grey orbs, and of those one orb short of exploding */
const FILL = 0.6;
const READY = 0.75;

/** Boards a day can have */
export const DAILY_BOARDS: readonly BoardSpec[] = [
  { geometry: "square", width: 6, height: 6 },
  { geometry: "square", width: 7, height: 7 },
  { geometry: "square", width: 8, height: 8 },
];

export interface DailyPuzzle {
  /** "YYYY-MM-DD" */
  day: string;
  board: BoardSpec;
  moves: number;
  /** Per cell: RIVAL or EMPTY */
  owners: number[];
  orbs: number[];
}

export interface DailyState {
  puzzle: DailyPuzzle;
  /** The board as the classic engine keeps it (for drawing and replays) */
  game: ChainReactionState;
  /** Cells played so far */
  moves: number[];
  /** Points from explosions so far */
  chainPoints: number;
  /** Longest reaction so far, in waves */
  longestChain: number;
  /** No moves left, or no grey orbs left */
  finished: boolean;
  cleared: boolean;
}

export interface DailyMoveResult {
  state: DailyState;
  events: ChainReactionEvent[];
  /** Points this move's explosions earned */
  points: number;
  waves: number;
}

export interface DailyScore {
  total: number;
  chainPoints: number;
  cellPoints: number;
  bonus: number;
  cells: number;
  longestChain: number;
  cleared: boolean;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `day` is a real calendar date written "YYYY-MM-DD" */
export function isDailyDay(day: string): boolean {
  const match = DAY.exec(day);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === day;
}

/** The day's puzzle; the same day always gives the same puzzle */
export function dailyPuzzle(day: string): DailyPuzzle {
  if (!isDailyDay(day)) throw new Error(`Invalid day: ${day}`);
  const rng = createRng(`ambra-daily-chain:${day}`);
  const spec = DAILY_BOARDS[randomInt(rng, DAILY_BOARDS.length)] as BoardSpec;
  const board = generateBoard(spec);
  return { day, board: spec, moves: DAILY_MOVES, ...fillBoard(board, rng) };
}

function fillBoard(board: Board, rng: Rng): Pick<DailyPuzzle, "owners" | "orbs"> {
  const edges = board.cells.reduce((sum, cell) => sum + cell.neighbors.length, 0) / 2;
  // Room for the player's orbs so the total stays below the number of edges
  let budget = edges - DAILY_MOVES - 1;
  const owners = board.cells.map(() => EMPTY);
  const orbs = board.cells.map(() => 0);
  // Visit cells in a random order so the budget does not favour the top rows
  const order = board.cells.map((cell) => cell.id);
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  for (const id of order) {
    const cell = board.cells[id];
    if (!cell || rng() >= FILL) continue;
    const most = cell.criticalMass - 1;
    // Mostly one short of exploding: those are what make chains
    const count = rng() < READY ? most : 1 + randomInt(rng, most);
    if (count > budget) continue;
    owners[id] = RIVAL;
    orbs[id] = count;
    budget -= count;
  }
  return { owners, orbs };
}

export function startDaily(puzzle: DailyPuzzle): DailyState {
  return {
    puzzle,
    game: {
      board: puzzle.board,
      owners: [...puzzle.owners],
      orbs: [...puzzle.orbs],
      seats: ["playing", "playing"],
      moved: [false, true],
      turn: PLAYER,
      moveCount: 0,
      outOrder: [],
      winner: null,
    },
    moves: [],
    chainPoints: 0,
    longestChain: 0,
    finished: false,
    cleared: false,
  };
}

/** Whether the player may add an orb to `cell` now */
export function canPlayDaily(state: DailyState, cell: number): boolean {
  if (state.finished) return false;
  const owner = state.game.owners[cell];
  return owner === EMPTY || owner === PLAYER;
}

/** Plays one move; null when it is not allowed */
export function playDailyMove(state: DailyState, cell: number): DailyMoveResult | null {
  const board = generateBoard(state.puzzle.board);
  if (!Number.isInteger(cell) || cell < 0 || cell >= board.cells.length) return null;
  if (!canPlayDaily(state, cell)) return null;

  const owners = [...state.game.owners];
  const orbs = [...state.game.orbs];
  const events: ChainReactionEvent[] = [{ type: "place", seat: PLAYER, cell }];
  owners[cell] = PLAYER;
  orbs[cell] = (orbs[cell] ?? 0) + 1;

  const critical = (id: number) => (orbs[id] ?? 0) >= (board.cells[id]?.criticalMass ?? Infinity);
  let wave = critical(cell) ? [cell] : [];
  let waves = 0;
  let points = 0;
  let cleared = false;
  while (wave.length > 0 && waves < MAX_DAILY_WAVES) {
    waves += 1;
    points += waves * wave.length;
    events.push({ type: "wave", seat: PLAYER, cells: wave });
    for (const id of wave) {
      const remaining = (orbs[id] ?? 0) - (board.cells[id]?.criticalMass ?? 0);
      orbs[id] = remaining;
      if (remaining === 0) owners[id] = EMPTY;
    }
    const touched = new Set<number>(wave);
    for (const id of wave) {
      for (const neighbor of board.cells[id]?.neighbors ?? []) {
        orbs[neighbor] = (orbs[neighbor] ?? 0) + 1;
        owners[neighbor] = PLAYER;
        touched.add(neighbor);
      }
    }
    if (!owners.includes(RIVAL)) {
      cleared = true;
      break;
    }
    wave = [...touched].filter(critical).sort((a, b) => a - b);
  }

  const moves = [...state.moves, cell];
  const finished = cleared || moves.length >= state.puzzle.moves;
  if (cleared) {
    events.push({ type: "eliminated", seats: [RIVAL] });
    events.push({ type: "finished", winner: PLAYER });
  }
  const game: ChainReactionState = {
    ...state.game,
    owners,
    orbs,
    moved: [true, true],
    moveCount: moves.length,
    seats: cleared ? ["playing", "eliminated"] : ["playing", "playing"],
    outOrder: cleared ? [[RIVAL]] : [],
    turn: finished ? null : PLAYER,
    winner: cleared ? PLAYER : null,
  };
  return {
    state: {
      ...state,
      game,
      moves,
      chainPoints: state.chainPoints + points,
      longestChain: Math.max(state.longestChain, waves),
      finished,
      cleared,
    },
    events,
    points,
    waves,
  };
}

/** The score so far (final once the state is finished) */
export function dailyScore(state: DailyState): DailyScore {
  const cells = state.game.owners.filter((owner) => owner === PLAYER).length;
  const cellPoints = cells * CELL_POINTS;
  const bonus = state.cleared
    ? CLEAR_BONUS + (state.puzzle.moves - state.moves.length) * SPARE_MOVE_POINTS
    : 0;
  return {
    total: state.chainPoints + cellPoints + bonus,
    chainPoints: state.chainPoints,
    cellPoints,
    bonus,
    cells,
    longestChain: state.longestChain,
    cleared: state.cleared,
  };
}

/**
 * Replays a whole attempt (what the server does with what a browser sends).
 * Null when a move is not allowed or the attempt is not finished.
 */
export function replayDaily(day: string, moves: readonly number[]): DailyState | null {
  if (!isDailyDay(day)) return null;
  let state = startDaily(dailyPuzzle(day));
  for (const cell of moves) {
    const result = playDailyMove(state, cell);
    if (!result) return null;
    state = result.state;
  }
  return state.finished ? state : null;
}
