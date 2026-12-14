/**
 * Which boards are offered, for how many players and how long a game.
 *
 * Findings from bot simulations (about 55,000 games, December 2026):
 * - A game lasts about 0.7 x the board's capacity in moves, whatever the
 *   number of players, so sizes are picked by moves per player.
 * - Turn order is fairest when the number of corners (the cheapest cells)
 *   divides by the number of players: square (4 corners) for 2 and 4,
 *   hexagon (6) for 2, 3 and 6, triangle (3) for 3. A triangle with 2
 *   players gives the first player 57-62% of wins; a square with 3 leaves
 *   the third at about 29%.
 */

import { generateBoard, type BoardGeometry, type BoardSpec } from "./topology";

/** Target moves per player: about 15, 22 and 30 */
export type GameLength = "short" | "standard" | "long";

export const GAME_LENGTHS: readonly GameLength[] = ["short", "standard", "long"];

/** Players offered in the MVP (the engine plays up to 8) */
export const CATALOG_MIN_PLAYERS = 2;
export const CATALOG_MAX_PLAYERS = 6;

/** Share of the capacity a game lasts, measured in simulations */
export const MOVES_PER_CAPACITY = 0.7;

const sq = (width: number, height = width): BoardSpec => ({ geometry: "square", width, height });
const hex = (side: number): BoardSpec => ({ geometry: "hexagon", side });
const tri = (side: number): BoardSpec => ({ geometry: "triangle", side });

type LengthBoards = Record<GameLength, BoardSpec[]>;

/**
 * Boards per player count and length, the recommended one first.
 * Player counts 7-8 are listed for later; the MVP offers 2-6.
 */
const CATALOG: Record<number, LengthBoards> = {
  2: { short: [sq(5), hex(3)], standard: [sq(5, 6)], long: [sq(6)] },
  3: { short: [hex(3), tri(6)], standard: [tri(7)], long: [tri(8), hex(4)] },
  4: { short: [sq(6)], standard: [sq(7)], long: [sq(8)] },
  5: { short: [sq(6, 7)], standard: [sq(7, 8)], long: [sq(8)] },
  6: { short: [hex(4)], standard: [sq(8)], long: [hex(5)] },
  7: { short: [sq(8)], standard: [sq(9)], long: [sq(10)] },
  8: { short: [sq(8)], standard: [sq(9)], long: [sq(10)] },
};

/** Boards offered for this many players and length, recommended first; empty when none */
export function catalogBoards(players: number, length: GameLength): BoardSpec[] {
  return CATALOG[players]?.[length] ?? [];
}

/** Geometries offered for this many players (any length) */
export function catalogGeometries(players: number): BoardGeometry[] {
  const boards = GAME_LENGTHS.flatMap((length) => catalogBoards(players, length));
  return [...new Set(boards.map((board) => board.geometry))];
}

/**
 * The board for a game about to start. `geometry` is the creator's choice;
 * when it is not offered for this many players (or "auto"), the recommended
 * board is used.
 */
export function pickBoard(
  players: number,
  length: GameLength,
  geometry: BoardGeometry | "auto" = "auto"
): BoardSpec | null {
  const boards = catalogBoards(players, length);
  if (boards.length === 0) return null;
  if (geometry !== "auto") {
    const exact = boards.find((board) => board.geometry === geometry);
    if (exact) return exact;
    // Same geometry from a neighbouring length beats switching geometry
    const nearby = GAME_LENGTHS.flatMap((l) => catalogBoards(players, l)).find(
      (board) => board.geometry === geometry
    );
    if (nearby) return nearby;
  }
  return boards[0] ?? null;
}

/** Expected moves per player on a board (simulation rule of thumb) */
export function expectedMovesPerPlayer(board: BoardSpec, players: number): number {
  return Math.round((MOVES_PER_CAPACITY * generateBoard(board).capacity) / players);
}
