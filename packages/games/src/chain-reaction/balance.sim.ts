/**
 * Balance simulation, not part of `test`. Prints one report per catalog board.
 *
 *   pnpm --filter @repo/games simulate
 *   SIM="games=2000 bot=heuristic players=3" pnpm --filter @repo/games simulate
 *
 * Options in SIM: games (per board, default 500), bot (random|greedy|heuristic,
 * default heuristic), players (one count; default 2-6), seed.
 */

import { it } from "vitest";
import { greedyBot, heuristicBot, randomBot, type ChainReactionBot } from "./bots";
import {
  CATALOG_MAX_PLAYERS,
  CATALOG_MIN_PLAYERS,
  GAME_LENGTHS,
  catalogBoards,
  expectedMovesPerPlayer,
} from "./catalog";
import { simulate } from "./simulate";
import { boardKey } from "./topology";

// The package has no Node types (it runs in browsers too), so read the variable untyped
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const options: Record<string, string> = Object.fromEntries(
  (env?.["SIM"] ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((pair: string) => pair.split("=") as [string, string])
);

const BOTS: Record<string, ChainReactionBot> = {
  random: randomBot,
  greedy: greedyBot,
  heuristic: heuristicBot(),
};

it("simulates the catalog boards", () => {
  const games = Number(options.games ?? 500);
  const bot = BOTS[options.bot ?? "heuristic"];
  if (!bot) throw new Error(`Unknown bot: ${options.bot}`);
  const counts = options.players
    ? [Number(options.players)]
    : Array.from(
        { length: CATALOG_MAX_PLAYERS - CATALOG_MIN_PLAYERS + 1 },
        (_, i) => CATALOG_MIN_PLAYERS + i
      );

  const rows = [];
  for (const players of counts) {
    for (const length of GAME_LENGTHS) {
      for (const board of catalogBoards(players, length)) {
        const report = simulate({ board, players, games, bots: bot, seed: options.seed ?? 1 });
        rows.push({
          players,
          length,
          board: boardKey(board),
          expected: expectedMovesPerPlayer(board, players),
          movesPerPlayer: report.movesPerPlayer,
          p10: report.movesP10,
          p90: report.movesP90,
          seatWins: report.seatWinRate.join(" "),
          maxWaves: report.maxWaves,
        });
      }
    }
  }
  console.table(rows);
});
