/** A duel's settings: Chain Reaction on a 6 × 6 square, with or without a game clock */
export const DUEL_CLOCK_SECONDS = 180;

export function duelConfig(clockSeconds: number | null): Record<string, unknown> {
  return {
    mode: "duel",
    length: "standard",
    geometry: "square",
    board: { geometry: "square", width: 6, height: 6 },
    ...(clockSeconds ? { clockSeconds } : {}),
  };
}
