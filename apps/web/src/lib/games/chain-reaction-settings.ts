import type { BoardSpec } from "@repo/games/chain-reaction";

/**
 * Chain Reaction settings the host picks in the lobby: a board shape and
 * size, or "Automatycznie" (the board that suits the number of players and
 * the chosen length, picked at the start).
 */
export type BoardShape = "auto" | "square" | "hexagon" | "triangle";
export type BoardSize = "small" | "medium" | "large";
export type GameLengthSetting = "short" | "standard" | "long";

export const BOARD_SHAPES: readonly BoardShape[] = ["auto", "square", "hexagon", "triangle"];
export const BOARD_SIZES: readonly BoardSize[] = ["small", "medium", "large"];
export const GAME_LENGTH_SETTINGS: readonly GameLengthSetting[] = ["short", "standard", "long"];

const BOARDS: Record<Exclude<BoardShape, "auto">, Record<BoardSize, BoardSpec>> = {
  square: {
    small: { geometry: "square", width: 5, height: 5 },
    medium: { geometry: "square", width: 7, height: 7 },
    large: { geometry: "square", width: 9, height: 9 },
  },
  hexagon: {
    small: { geometry: "hexagon", side: 3 },
    medium: { geometry: "hexagon", side: 4 },
    large: { geometry: "hexagon", side: 5 },
  },
  triangle: {
    small: { geometry: "triangle", side: 6 },
    medium: { geometry: "triangle", side: 8 },
    large: { geometry: "triangle", side: 10 },
  },
};

export interface ChainReactionSettings {
  shape: BoardShape;
  size: BoardSize;
  length: GameLengthSetting;
}

export function boardFor(shape: Exclude<BoardShape, "auto">, size: BoardSize): BoardSpec {
  return BOARDS[shape][size];
}

/** The settings a game's config stands for (unknown values fall back to the defaults) */
export function settingsFromConfig(config: Record<string, unknown>): ChainReactionSettings {
  const length = GAME_LENGTH_SETTINGS.find((value) => value === config.length) ?? "standard";
  const board = config.board as BoardSpec | undefined;
  if (board && typeof board === "object") {
    for (const shape of ["square", "hexagon", "triangle"] as const) {
      for (const size of BOARD_SIZES) {
        if (JSON.stringify(BOARDS[shape][size]) === JSON.stringify(board)) {
          return { shape, size, length };
        }
      }
    }
  }
  return { shape: "auto", size: "medium", length };
}

/** The config to store for these settings */
export function configFromSettings(settings: ChainReactionSettings): Record<string, unknown> {
  if (settings.shape === "auto") return { length: settings.length, geometry: "auto" };
  return {
    length: settings.length,
    geometry: settings.shape,
    board: boardFor(settings.shape, settings.size),
  };
}

/** "7 × 7", "bok 4" */
export function boardDimensions(board: BoardSpec): string {
  return board.geometry === "square" ? `${board.width} × ${board.height}` : `${board.side}`;
}
