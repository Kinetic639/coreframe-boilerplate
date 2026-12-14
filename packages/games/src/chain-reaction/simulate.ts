/**
 * Balance simulation: bots play many games on one board and the result says
 * how often each seat wins, how long games last and how long reactions get.
 */

import { createRng } from "../core/rng";
import type { ChainReactionBot } from "./bots";
import { createInitialState, playMove } from "./rules";
import { generateBoard, type BoardSpec } from "./topology";

export interface SimulationOptions {
  board: BoardSpec;
  players: number;
  games: number;
  /** One bot for everyone, or one per seat */
  bots: ChainReactionBot | ChainReactionBot[];
  seed?: number | string;
}

export interface SimulationReport {
  board: BoardSpec;
  cells: number;
  capacity: number;
  players: number;
  games: number;
  /** Share of wins per seat (seat 0 moves first) */
  seatWinRate: number[];
  movesMean: number;
  movesPerPlayer: number;
  movesP10: number;
  movesP90: number;
  /** Longest reaction seen in one move */
  maxWaves: number;
  maxExplosions: number;
}

export function simulate(options: SimulationOptions): SimulationReport {
  const { board, players, games } = options;
  const rng = createRng(options.seed ?? 1);
  const botFor = (seat: number): ChainReactionBot => {
    const { bots } = options;
    const bot = Array.isArray(bots) ? bots[seat] : bots;
    if (!bot) throw new Error(`No bot for seat ${seat}`);
    return bot;
  };
  const wins = Array.from({ length: players }, () => 0);
  const lengths: number[] = [];
  let maxWaves = 0;
  let maxExplosions = 0;
  const moveLimit = generateBoard(board).capacity * 10;

  for (let game = 0; game < games; game++) {
    let state = createInitialState(board, players);
    while (state.turn !== null && state.moveCount < moveLimit) {
      const seat = state.turn;
      const result = playMove(state, seat, { cell: botFor(seat)(state, rng) });
      if (result.ok === false) throw new Error(`Bot made an illegal move: ${result.error}`);
      let waves = 0;
      let explosions = 0;
      for (const event of result.events) {
        if (event.type === "wave") {
          waves += 1;
          explosions += event.cells.length;
        }
      }
      maxWaves = Math.max(maxWaves, waves);
      maxExplosions = Math.max(maxExplosions, explosions);
      state = result.state;
    }
    if (state.winner !== null) wins[state.winner] = (wins[state.winner] ?? 0) + 1;
    lengths.push(state.moveCount);
  }

  lengths.sort((a, b) => a - b);
  const mean = lengths.reduce((sum, value) => sum + value, 0) / Math.max(1, games);
  const at = (share: number) =>
    lengths[Math.min(lengths.length - 1, Math.floor(games * share))] ?? 0;
  const { cells, capacity } = generateBoard(board);
  return {
    board,
    cells: cells.length,
    capacity,
    players,
    games,
    seatWinRate: wins.map((count) => Math.round((count / Math.max(1, games)) * 1000) / 1000),
    movesMean: Math.round(mean * 10) / 10,
    movesPerPlayer: Math.round((mean / players) * 10) / 10,
    movesP10: at(0.1),
    movesP90: at(0.9),
    maxWaves,
    maxExplosions,
  };
}
