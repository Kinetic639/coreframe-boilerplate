/** Query keys of the hidden games; ChatProvider invalidates them on the "game" event */
export const gamesKeys = {
  all: ["games"] as const,
  list: (orgId: string) => ["games", "list", orgId] as const,
  game: (gameId: string) => ["games", "game", gameId] as const,
};
