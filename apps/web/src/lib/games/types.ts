import type { GameClock } from "./game-clock";
/**
 * Hidden games: types shared by the server and the games window.
 * Rows come from the generic tables of migration 20270130090000_games_foundation.sql;
 * the rules of each game live in @repo/games.
 */

export type GameStatus = "lobby" | "active" | "finished" | "cancelled";

export type GamePlayerStatus =
  | "invited"
  | "joined"
  | "declined"
  | "left"
  | "expired"
  | "active"
  | "eliminated"
  | "resigned";

export interface GamePlayer {
  userId: string;
  status: GamePlayerStatus;
  /** Place in the turn order, from the start; null in the lobby */
  seat: number | null;
  /** Final place, 1 = winner */
  place: number | null;
  invitedBy: string | null;
  /** Lost access; the server resigns the player on the next read */
  forfeitRequested: boolean;
  joinedAt: string | null;
  /** An open challenge lapses then (only while invited) */
  inviteExpiresAt: string | null;
  /** Asked the host for a rematch (in a lobby, until the game starts) */
  rematchRequestedAt: string | null;
}

export interface GameSummary {
  id: string;
  organizationId: string;
  conversationId: string | null;
  gameKey: string;
  engineVersion: number;
  status: GameStatus;
  config: Record<string, unknown>;
  minPlayers: number;
  maxPlayers: number;
  version: number;
  turnUserIds: string[];
  createdBy: string;
  rematchOf: string | null;
  /** The lobby's own chat (hidden from the conversation list); null for older games */
  chatConversationId: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  players: GamePlayer[];
}

export interface GameMoveRecord {
  moveNo: number;
  kind: "move" | "resign" | "forfeit";
  seat: number;
  userId: string | null;
  move: unknown;
  /** Engine events, for animation */
  events: unknown[];
  createdAt: string;
}

export interface GameDetail extends GameSummary {
  /** Engine state; null in the lobby */
  state: unknown;
  /** Moves after the version the client asked from, oldest first */
  moves: GameMoveRecord[] | null;
  /** Set when the app applied a move before the server stored it (ms) */
  optimisticAt?: number;
  /** A duel's game clock (time used per player); null without a time limit */
  clock?: GameClock | null;
}

/** Realtime event "game" on user:<id>:inbox (no state: clients refetch) */
/** The player whose turn it is was nudged by another player */
export interface GameNudgeEvent {
  /** nudge: my turn; rematch: a player in my room asks for a rematch */
  type: "nudge" | "rematch";
  game_id: string;
  game_key: string;
  from_user_id: string;
}

export interface GameInboxEvent {
  type: "game";
  game_id: string;
  conversation_id: string | null;
  game_key: string;
  status: GameStatus;
  version: number;
  turn_user_ids: string[];
  updated_at: string;
}

export type GameErrorCode =
  | "forbidden"
  | "invalid"
  | "notFound"
  | "notActive"
  | "notYourTurn"
  | "illegal"
  | "stale"
  | "full"
  | "limit"
  | "outdated"
  | "expired"
  | "tooSoon"
  | "failed";

export type GameResult<T> = { success: true; data: T } | { success: false; error: GameErrorCode };

/** Per-organization switches (game_settings) */
export interface GameSettings {
  /** Kill switch: off hides the commands and closes every lobby to new players */
  enabled: boolean;
  rankingEnabled: boolean;
}
