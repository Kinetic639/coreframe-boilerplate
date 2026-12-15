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
  /** "duel": two players in their own conversation, no lobby (a fixed 6 × 6 board) */
  mode?: "duel";
  /** Each player's time for the whole game (a chess clock); whoever runs out loses. Absent: no limit */
  clockSeconds?: number;
}

/** Game time limits per player a game can have */
export const CLOCK_SECONDS: readonly number[] = [60, 180, 300];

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
    const extra: Pick<ChainReactionConfig, "mode" | "clockSeconds"> = {};
    if (raw.mode !== undefined) {
      if (raw.mode !== "duel") return null;
      extra.mode = "duel";
    }
    if (raw.clockSeconds !== undefined && raw.clockSeconds !== null) {
      if (typeof raw.clockSeconds !== "number" || !CLOCK_SECONDS.includes(raw.clockSeconds)) {
        return null;
      }
      extra.clockSeconds = raw.clockSeconds;
    }
    if (raw.board === undefined) return { length, geometry, ...extra };
    const board = parseBoardSpec(raw.board);
    return board ? { length, geometry, board, ...extra } : null;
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
