/**
 * Chain Reaction bots: classic heuristics, no AI services. Used for tests and
 * balance simulations now, and later for playing against the computer.
 * Every bot is a pure function of the state and a seeded random source.
 */

import { pick, type Rng } from "../core/rng";
import { legalCells, orbsBySeat, playMove, type ChainReactionState } from "./rules";
import { generateBoard } from "./topology";

export type ChainReactionBot = (state: ChainReactionState, rng: Rng) => number;

/** Any legal cell */
export const randomBot: ChainReactionBot = (state, rng) => pick(rng, legalCells(state));

/** The move that leaves it the most orbs (a win first) */
export const greedyBot: ChainReactionBot = (state, rng) =>
  bestBy(state, rng, (after, seat) => {
    if (after.winner === seat) return Number.MAX_SAFE_INTEGER;
    const totals = orbsBySeat(after);
    const mine = totals[seat] ?? 0;
    const all = totals.reduce((sum, value) => sum + value, 0);
    return mine * 11 - all;
  });

/**
 * One move ahead with a position score: own cells next to an enemy cell about
 * to explode are a risk; safe corners, edges and own cells about to explode
 * are worth something; chains of own critical cells are worth more.
 * `noise` is the share of random moves (keeps simulated games varied).
 */
export function heuristicBot(noise = 0.05): ChainReactionBot {
  return (state, rng) => {
    if (rng() < noise) return randomBot(state, rng);
    return bestBy(state, rng, scorePosition);
  };
}

export function scorePosition(state: ChainReactionState, seat: number): number {
  if (state.winner === seat) return Number.MAX_SAFE_INTEGER;
  if (state.winner !== null || state.seats[seat] !== "playing") return Number.MIN_SAFE_INTEGER;
  const { cells } = generateBoard(state.board);
  const maxMass = Math.max(...cells.map((cell) => cell.criticalMass));
  const isCritical = (cell: number) =>
    (state.orbs[cell] ?? 0) === (cells[cell]?.criticalMass ?? 0) - 1;

  let score = 0;
  let mine = 0;
  let theirs = 0;
  cells.forEach((cell) => {
    const owner = state.owners[cell.id] ?? -1;
    if (owner !== seat) {
      if (owner >= 0) theirs += state.orbs[cell.id] ?? 0;
      return;
    }
    mine += state.orbs[cell.id] ?? 0;
    let threatened = false;
    for (const neighbor of cell.neighbors) {
      const other = state.owners[neighbor] ?? -1;
      if (other >= 0 && other !== seat && isCritical(neighbor)) {
        threatened = true;
        score -= maxMass + 1 - (cells[neighbor]?.criticalMass ?? 0);
      }
    }
    if (!threatened) {
      score += maxMass - cell.criticalMass;
      if (isCritical(cell.id)) score += 2;
    }
  });

  // Groups of own cells about to explode
  const seen = new Set<number>();
  for (const cell of cells) {
    if (seen.has(cell.id) || state.owners[cell.id] !== seat || !isCritical(cell.id)) continue;
    let size = 0;
    const stack = [cell.id];
    seen.add(cell.id);
    while (stack.length > 0) {
      const current = stack.pop() as number;
      size += 1;
      for (const neighbor of cells[current]?.neighbors ?? []) {
        if (!seen.has(neighbor) && state.owners[neighbor] === seat && isCritical(neighbor)) {
          seen.add(neighbor);
          stack.push(neighbor);
        }
      }
    }
    if (size > 1) score += 2 * size;
  }
  return score + mine - theirs / 2;
}

function bestBy(
  state: ChainReactionState,
  rng: Rng,
  score: (after: ChainReactionState, seat: number) => number
): number {
  const seat = state.turn;
  if (seat === null) throw new Error("The game is over");
  let best = Number.NEGATIVE_INFINITY;
  let choices: number[] = [];
  for (const cell of legalCells(state)) {
    const result = playMove(state, seat, { cell });
    if (!result.ok) continue;
    const value = score(result.state, seat);
    if (value > best) {
      best = value;
      choices = [cell];
    } else if (value === best) {
      choices.push(cell);
    }
  }
  return pick(rng, choices);
}
