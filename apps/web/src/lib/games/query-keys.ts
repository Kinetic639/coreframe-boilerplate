/** Query keys of the hidden games; ChatProvider invalidates them on the "game" event */
export const gamesKeys = {
  all: ["games"] as const,
  list: (orgId: string) => ["games", "list", orgId] as const,
  settings: (orgId: string) => ["games", "settings", orgId] as const,
  stats: (orgId: string) => ["games", "stats", orgId] as const,
  daily: (orgId: string, period: string) => ["games", "daily", orgId, period] as const,
  game: (gameId: string) => ["games", "game", gameId] as const,
};
