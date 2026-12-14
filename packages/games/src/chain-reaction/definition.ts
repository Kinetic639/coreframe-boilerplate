import type { GameDefinition } from "../core/types";
import {
  CATALOG_MAX_PLAYERS,
  CATALOG_MIN_PLAYERS,
  GAME_LENGTHS,
  pickBoard,
  type GameLength,
} from "./catalog";
import {
  createInitialState,
  outcome,
  playMove,
  resign,
  type ChainReactionEvent,
  type ChainReactionMove,
  type ChainReactionState,
} from "./rules";
import { parseBoardSpec, type BoardGeometry, type BoardSpec } from "./topology";

/** Settings chosen in the lobby; the board is picked at the start for the actual player count */
export interface ChainReactionConfig {
  length: GameLength;
  geometry: BoardGeometry | "auto";
  /** Set only for games started with a fixed board (tests, simulations, later custom games) */
  board?: BoardSpec;
}

const GEOMETRIES: ReadonlyArray<BoardGeometry | "auto"> = ["auto", "square", "hexagon", "triangle"];

export const chainReaction: GameDefinition<
  ChainReactionConfig,
  ChainReactionState,
  ChainReactionMove,
  ChainReactionEvent
> = {
  key: "chain-reaction",
  engineVersion: 1,
  minPlayers: CATALOG_MIN_PLAYERS,
  maxPlayers: CATALOG_MAX_PLAYERS,

  parseConfig(input) {
    if (typeof input !== "object" || input === null) return null;
    const raw = input as Record<string, unknown>;
    const length = GAME_LENGTHS.find((value) => value === raw.length);
    const geometry = GEOMETRIES.find((value) => value === (raw.geometry ?? "auto"));
    if (!length || !geometry) return null;
    if (raw.board === undefined) return { length, geometry };
    const board = parseBoardSpec(raw.board);
    return board ? { length, geometry, board } : null;
  },

  parseMove(input) {
    if (typeof input !== "object" || input === null) return null;
    const cell = (input as Record<string, unknown>).cell;
    return typeof cell === "number" && Number.isInteger(cell) && cell >= 0 ? { cell } : null;
  },

  init(config, playerCount) {
    const board = config.board ?? pickBoard(playerCount, config.length, config.geometry);
    if (!board) throw new Error(`No Chain Reaction board for ${playerCount} players`);
    return createInitialState(board, playerCount);
  },

  currentSeats(state) {
    return state.turn === null ? [] : [state.turn];
  },

  seatStates(state) {
    return [...state.seats];
  },

  play: playMove,
  resign,
  outcome,
};
