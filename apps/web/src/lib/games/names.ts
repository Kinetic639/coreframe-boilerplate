/** Display names of the hidden games (the same in every language) */
export const GAME_NAMES: Record<string, string> = {
  "chain-reaction": "Chain Reaction",
};

export function gameName(gameKey: string): string {
  return GAME_NAMES[gameKey] ?? gameKey;
}
