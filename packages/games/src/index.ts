/**
 * @repo/games — game rules for Ambra's hidden games. Pure TypeScript: no
 * database, no UI, no dependencies. See packages/games/CLAUDE.md.
 */
export * from "./core";
export { chainReaction } from "./chain-reaction";

import { chainReaction } from "./chain-reaction";

/** Every game the infrastructure can host, by key */
export const GAMES = {
  "chain-reaction": chainReaction,
} as const;

export type GameKey = keyof typeof GAMES;
