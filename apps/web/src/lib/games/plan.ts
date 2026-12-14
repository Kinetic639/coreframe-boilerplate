/**
 * Hidden games: turns the engine's answer into what the database stores.
 * Pure (no Supabase): the games service loads the rows, asks these functions
 * what to commit, and calls game_start / game_commit_move with the result.
 * Works for every game through the GameDefinition contract.
 */

import {
  GAMES,
  createRng,
  shuffle,
  type GameDefinition,
  type GameErrorCode as EngineErrorCode,
  type Seat,
  type SeatState,
} from "@repo/games";
import type { GameErrorCode, GamePlayerStatus } from "./types";

/** Any registered game; methods are checked by each game's own definition */
export type AnyGameDefinition = GameDefinition<unknown, unknown, unknown, unknown>;

export function gameDefinition(gameKey: string): AnyGameDefinition | null {
  const games = GAMES as Record<string, AnyGameDefinition | undefined>;
  return Object.prototype.hasOwnProperty.call(games, gameKey) ? (games[gameKey] ?? null) : null;
}

/** The columns of games the planner needs (service read, with the seed) */
export interface StoredGame {
  game_key: string;
  engine_version: number;
  status: string;
  config: unknown;
  state: unknown;
  version: number;
  seed: string;
  min_players: number;
  max_players: number;
}

export interface StoredPlayer {
  user_id: string;
  status: string;
  seat: number | null;
  place: number | null;
  joined_at: string | null;
  forfeit_requested_at?: string | null;
}

export type Plan<T> = { ok: true; value: T } | { ok: false; error: GameErrorCode };

export interface StartPlan {
  /** Joined players in seat order */
  seats: string[];
  state: unknown;
  turnUserIds: string[];
}

/**
 * Seats the joined players in a random order fixed by the game's seed. A
 * rematch passes the previous game's seat order (user ids, seat 0 first):
 * returning players keep their order shifted by one, so a different person
 * starts; newcomers join at the end in random order.
 */
export function planStart(
  def: AnyGameDefinition,
  game: StoredGame,
  players: StoredPlayer[],
  previousSeats: string[] = []
): Plan<StartPlan> {
  if (game.status !== "lobby") return { ok: false, error: "notActive" };
  if (game.engine_version !== def.engineVersion) return { ok: false, error: "outdated" };
  const config = def.parseConfig(game.config);
  if (!config) return { ok: false, error: "invalid" };
  const joined = players
    .filter((p) => p.status === "joined")
    .sort(
      (a, b) =>
        (a.joined_at ?? "").localeCompare(b.joined_at ?? "") || a.user_id.localeCompare(b.user_id)
    );
  const count = joined.length;
  if (
    count < Math.max(2, def.minPlayers, game.min_players) ||
    count > Math.min(def.maxPlayers, game.max_players)
  ) {
    return { ok: false, error: "invalid" };
  }
  const shuffled = shuffle(createRng(game.seed), joined).map((p) => p.user_id);
  const seats = rematchSeats(previousSeats, shuffled);
  let state: unknown;
  try {
    state = def.init(config, count);
  } catch {
    return { ok: false, error: "invalid" };
  }
  return {
    ok: true,
    value: { seats, state, turnUserIds: def.currentSeats(state).map((s) => seats[s]!) },
  };
}

export type PlayerAction =
  | { kind: "move"; move: unknown }
  | { kind: "resign" }
  | { kind: "forfeit" };

export interface PlayerChange {
  user_id: string;
  status: Extract<GamePlayerStatus, "active" | "eliminated" | "resigned">;
  place: number | null;
}

export interface CommitPlan {
  kind: PlayerAction["kind"];
  seat: Seat;
  move: unknown;
  events: unknown[];
  state: unknown;
  turnUserIds: string[];
  finished: boolean;
  players: PlayerChange[];
  /** Final places, best first; seats of one group share the place. Set when finished. */
  placements: string[][] | null;
}

const SEAT_STATUS: Record<SeatState, PlayerChange["status"]> = {
  playing: "active",
  eliminated: "eliminated",
  resigned: "resigned",
};

const ENGINE_ERRORS: Record<EngineErrorCode, GameErrorCode> = {
  finished: "notActive",
  not_your_turn: "notYourTurn",
  out: "forbidden",
  illegal: "illegal",
};

/** What one move, resignation or forfeit of `userId` changes */
export function planCommit(
  def: AnyGameDefinition,
  game: StoredGame,
  players: StoredPlayer[],
  userId: string,
  action: PlayerAction
): Plan<CommitPlan> {
  if (game.status !== "active" || game.state == null) return { ok: false, error: "notActive" };
  if (game.engine_version !== def.engineVersion) return { ok: false, error: "outdated" };
  const seated = players.filter((p) => p.seat !== null);
  const me = seated.find((p) => p.user_id === userId);
  if (!me || me.seat === null) return { ok: false, error: "forbidden" };
  const userBySeat = new Map(seated.map((p) => [p.seat as number, p.user_id]));

  let move: unknown = null;
  if (action.kind === "move") {
    move = def.parseMove(action.move);
    if (move === null) return { ok: false, error: "invalid" };
  }
  const result =
    action.kind === "move" ? def.play(game.state, me.seat, move) : def.resign(game.state, me.seat);
  if (result.ok === false) return { ok: false, error: ENGINE_ERRORS[result.error] };

  const outcome = def.outcome(result.state);
  const placeBySeat = new Map<number, number>();
  outcome.placements.forEach((group, index) =>
    group.forEach((seat) => placeBySeat.set(seat, index + 1))
  );

  const changes: PlayerChange[] = [];
  def.seatStates(result.state).forEach((seatState, seat) => {
    const player = seated.find((p) => p.seat === seat);
    if (!player) return;
    const status = SEAT_STATUS[seatState];
    const place = placeBySeat.get(seat) ?? null;
    if (status !== player.status || place !== player.place) {
      changes.push({ user_id: player.user_id, status, place });
    }
  });

  return {
    ok: true,
    value: {
      kind: action.kind,
      seat: me.seat,
      move,
      events: result.events as unknown[],
      state: result.state,
      turnUserIds: def.currentSeats(result.state).map((s) => userBySeat.get(s)!),
      finished: outcome.finished,
      players: changes,
      placements: outcome.finished
        ? outcome.placements.map((group) => group.map((s) => userBySeat.get(s)!))
        : null,
    },
  };
}

/** Rotation for a rematch: see planStart */
export function rematchSeats(previousSeats: string[], shuffled: string[]): string[] {
  const present = new Set(shuffled);
  const returning = previousSeats.filter((id) => present.has(id));
  if (returning.length === 0) return shuffled;
  const rotated = [...returning.slice(1), returning[0]!];
  const known = new Set(rotated);
  return [...rotated, ...shuffled.filter((id) => !known.has(id))];
}
