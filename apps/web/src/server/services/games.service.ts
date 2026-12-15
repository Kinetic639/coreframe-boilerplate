import {
  CLOCK_GRACE_MS,
  clockFromMoves,
  clockSecondsOf,
  isDuel,
  timeLeft,
  type ClockMove,
  type GameClock,
} from "@/lib/games/game-clock";
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  gameDefinition,
  planCommit,
  planStart,
  type PlayerAction,
  type StoredGame,
  type StoredPlayer,
} from "@/lib/games/plan";
import { rateGame, type StoredRating } from "@/lib/games/ratings";
import type { StatsGame } from "@/lib/games/stats";
import type {
  GameDetail,
  GameErrorCode,
  GameMoveRecord,
  GamePlayer,
  GameResult,
  GameSettings,
  GameSummary,
} from "@/lib/games/types";

/**
 * Hidden games. Lobby calls go through the signed-in user's client (the RPCs
 * check access themselves); starting and moving go through the service
 * client, because only the server may store a state: it is computed here by
 * the game's engine (@repo/games), never taken from the browser.
 * Migration: 20270130090000_games_foundation.sql.
 */

// The tables are newer than the generated Database types
type Client = SupabaseClient<any>;

interface PgError {
  code?: string;
  message?: string;
}

/** Postgres error → stable code for the client (no internal messages leak) */
export function gameErrorCode(error: PgError | null | undefined): GameErrorCode {
  const message = error?.message ?? "";
  if (message.includes("stale")) return "stale";
  if (message.includes("invite expired")) return "expired";
  if (message.includes("not your turn")) return "notYourTurn";
  if (message.includes("not active") || message.includes("not in lobby")) return "notActive";
  if (message.includes("game full")) return "full";
  if (message.includes("too soon")) return "tooSoon";
  if (message.includes("not found")) return "notFound";
  switch (error?.code) {
    case "42501":
    case "28000":
      return "forbidden";
    case "22023":
      return "invalid";
    case "54000":
      return "limit";
    case "40001":
      return "stale";
    case "55000":
      return "notActive";
    case "P0002":
      return "notFound";
    default:
      return "failed";
  }
}

type Row = Record<string, unknown>;

function mapPlayer(row: Row): GamePlayer {
  return {
    userId: row.user_id as string,
    status: row.status as GamePlayer["status"],
    seat: (row.seat as number | null) ?? null,
    place: (row.place as number | null) ?? null,
    invitedBy: (row.invited_by as string | null) ?? null,
    forfeitRequested: Boolean(row.forfeit_requested),
    joinedAt: (row.joined_at as string | null) ?? null,
    inviteExpiresAt: (row.invite_expires_at as string | null) ?? null,
    rematchRequestedAt: (row.rematch_requested_at as string | null) ?? null,
  };
}

export function mapGameSummary(row: Row, players: Row[]): GameSummary {
  return {
    id: row.id as string,
    organizationId: row.organization_id as string,
    conversationId: (row.conversation_id as string | null) ?? null,
    gameKey: row.game_key as string,
    engineVersion: row.engine_version as number,
    status: row.status as GameSummary["status"],
    config: (row.config as Record<string, unknown>) ?? {},
    minPlayers: row.min_players as number,
    maxPlayers: row.max_players as number,
    version: row.version as number,
    turnUserIds: (row.turn_user_ids as string[]) ?? [],
    createdBy: row.created_by as string,
    rematchOf: (row.rematch_of as string | null) ?? null,
    chatConversationId: (row.chat_conversation_id as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    startedAt: (row.started_at as string | null) ?? null,
    finishedAt: (row.finished_at as string | null) ?? null,
    players: players.map(mapPlayer),
  };
}

function mapMove(row: Row): GameMoveRecord {
  return {
    moveNo: row.move_no as number,
    kind: row.kind as GameMoveRecord["kind"],
    seat: row.seat as number,
    userId: (row.user_id as string | null) ?? null,
    move: row.move ?? null,
    events: (row.events as unknown[]) ?? [],
    createdAt: row.created_at as string,
  };
}

/** Full rows for the engine, read with the service client */
async function loadForEngine(service: Client, gameId: string) {
  const [game, players] = await Promise.all([
    service.from("games").select("*").eq("id", gameId).maybeSingle(),
    service.from("game_players").select("*").eq("game_id", gameId),
  ]);
  if (game.error || players.error) return null;
  if (!game.data) return null;
  return {
    game: game.data as StoredGame & {
      id: string;
      organization_id: string;
      game_key: string;
      rematch_of: string | null;
    },
    players: (players.data ?? []) as StoredPlayer[],
  };
}

/** Seat order (user ids, seat 0 first) of the game a rematch follows; empty otherwise */
async function rematchOrder(service: Client, rematchOf: string | null): Promise<string[]> {
  if (!rematchOf) return [];
  const { data, error } = await service
    .from("game_players")
    .select("user_id, seat")
    .eq("game_id", rematchOf)
    .not("seat", "is", null)
    .order("seat");
  if (error) return [];
  return ((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id);
}

export interface CreateGameInput {
  gameKey: string;
  config: unknown;
  conversationId?: string | null;
  invitees?: string[];
  clientId?: string | null;
  rematchOf?: string | null;
  /** Fewer seats than the game allows (a duel: 2) */
  maxPlayers?: number;
}

const STATS_GAME_LIMIT = 300;
const IN_CHUNK = 100;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const GamesService = {
  /** My finished games in the organization, for the statistics (newest 300) */
  async statsGames(
    supabase: Client,
    orgId: string,
    userId: string
  ): Promise<GameResult<StatsGame[]>> {
    const mine = await supabase
      .from("game_players")
      .select("game_id")
      .eq("organization_id", orgId)
      .eq("user_id", userId)
      .not("place", "is", null);
    if (mine.error) return { success: false, error: gameErrorCode(mine.error) };
    const ids = ((mine.data ?? []) as Array<{ game_id: string }>).map((row) => row.game_id);
    if (ids.length === 0) return { success: true, data: [] };

    const games: Array<{ id: string; game_key: string; finished_at: string | null }> = [];
    for (const part of chunks(ids, IN_CHUNK)) {
      const { data, error } = await supabase
        .from("games")
        .select("id, game_key, finished_at")
        .in("id", part)
        .eq("status", "finished");
      if (error) return { success: false, error: gameErrorCode(error) };
      games.push(...((data ?? []) as typeof games));
    }
    const newest = games
      .filter((game) => game.finished_at)
      .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? ""))
      .slice(0, STATS_GAME_LIMIT);

    const players = new Map<string, Array<{ userId: string; place: number | null }>>();
    for (const part of chunks(
      newest.map((game) => game.id),
      IN_CHUNK
    )) {
      const { data, error } = await supabase
        .from("game_players")
        .select("game_id, user_id, place")
        .in("game_id", part)
        .not("seat", "is", null);
      if (error) return { success: false, error: gameErrorCode(error) };
      for (const row of (data ?? []) as Array<{
        game_id: string;
        user_id: string;
        place: number | null;
      }>) {
        const list = players.get(row.game_id) ?? [];
        list.push({ userId: row.user_id, place: row.place });
        players.set(row.game_id, list);
      }
    }
    return {
      success: true,
      data: newest.map((game) => ({
        gameId: game.id,
        gameKey: game.game_key,
        finishedAt: game.finished_at ?? "",
        players: players.get(game.id) ?? [],
      })),
    };
  },

  /** Organization switches (needs org.update; checked by game_settings_set) */
  async setSettings(
    supabase: Client,
    orgId: string,
    settings: GameSettings
  ): Promise<GameResult<GameSettings>> {
    const { data, error } = await supabase.rpc("game_settings_set", {
      p_org: orgId,
      p_enabled: settings.enabled,
      p_ranking_enabled: settings.rankingEnabled,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    const row = data as { enabled: boolean; ranking_enabled: boolean } | null;
    return {
      success: true,
      data: {
        enabled: row?.enabled ?? settings.enabled,
        rankingEnabled: row?.ranking_enabled ?? settings.rankingEnabled,
      },
    };
  },

  /** The organization's switches; a missing row means the defaults (games on, ranking off) */
  async settings(supabase: Client, orgId: string): Promise<GameResult<GameSettings>> {
    const { data, error } = await supabase
      .from("game_settings")
      .select("enabled, ranking_enabled")
      .eq("organization_id", orgId)
      .maybeSingle();
    if (error) return { success: false, error: gameErrorCode(error) };
    const row = data as { enabled: boolean; ranking_enabled: boolean } | null;
    return {
      success: true,
      data: { enabled: row?.enabled ?? true, rankingEnabled: row?.ranking_enabled ?? false },
    };
  },

  async list(supabase: Client, orgId: string): Promise<GameResult<GameSummary[]>> {
    const { data, error } = await supabase.rpc("game_list", { p_org: orgId, p_limit: 50 });
    if (error) return { success: false, error: gameErrorCode(error) };
    const rows = (data as Row[] | null) ?? [];
    return {
      success: true,
      data: rows.map((row) => mapGameSummary(row, (row.players as Row[]) ?? [])),
    };
  },

  async get(
    supabase: Client,
    gameId: string,
    sinceVersion: number | null
  ): Promise<GameResult<GameDetail>> {
    const { data, error } = await supabase.rpc("game_get", {
      p_game_id: gameId,
      p_since_version: sinceVersion,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    if (!data) return { success: false, error: "notFound" };
    const payload = data as { game: Row; players: Row[]; moves: Row[] | null };
    return {
      success: true,
      data: {
        ...mapGameSummary(payload.game, payload.players ?? []),
        state: payload.game.state ?? null,
        moves: payload.moves ? payload.moves.map(mapMove) : null,
      },
    };
  },

  async create(
    supabase: Client,
    orgId: string,
    input: CreateGameInput
  ): Promise<GameResult<GameSummary>> {
    const def = gameDefinition(input.gameKey);
    const config = def?.parseConfig(input.config);
    if (!def || !config) return { success: false, error: "invalid" };
    const { data, error } = await supabase.rpc("game_create", {
      p_org: orgId,
      p_game_key: def.key,
      p_engine_version: def.engineVersion,
      p_config: config,
      p_min_players: def.minPlayers,
      p_max_players: Math.max(
        def.minPlayers,
        Math.min(input.maxPlayers ?? def.maxPlayers, def.maxPlayers)
      ),
      p_conversation_id: input.conversationId ?? null,
      p_invitees: input.invitees ?? [],
      p_client_id: input.clientId ?? null,
      p_rematch_of: input.rematchOf ?? null,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: mapGameSummary(data as Row, []) };
  },

  /** The host changes the lobby's settings; the game's rules check them first */
  async setConfig(supabase: Client, gameId: string, input: unknown): Promise<GameResult<null>> {
    const { data: game, error: readError } = await supabase
      .from("games")
      .select("game_key")
      .eq("id", gameId)
      .maybeSingle();
    if (readError) return { success: false, error: gameErrorCode(readError) };
    if (!game) return { success: false, error: "notFound" };
    const config = gameDefinition(game.game_key as string)?.parseConfig(input);
    if (!config) return { success: false, error: "invalid" };
    const { error } = await supabase.rpc("game_set_config", {
      p_game_id: gameId,
      p_config: config,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  /** invite / join / decline / leave / cancel: the RPC checks everything */
  async lobby(
    supabase: Client,
    fn: "game_invite" | "game_join" | "game_decline" | "game_leave" | "game_cancel",
    args: Record<string, unknown>
  ): Promise<GameResult<null>> {
    const { error } = await supabase.rpc(fn, args);
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  /**
   * A game nobody moves in: nudge the player whose turn it is, or (after a
   * day without a move) put them out by walkover. The RPC checks who may.
   */
  async nudge(supabase: Client, gameId: string): Promise<GameResult<null>> {
    const { error } = await supabase.rpc("game_nudge", { p_game_id: gameId });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  /** In a room: ask the host for a rematch (popup for the host) */
  async requestRematch(supabase: Client, gameId: string): Promise<GameResult<null>> {
    const { error } = await supabase.rpc("game_request_rematch", { p_game_id: gameId });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  /** The host left the room without closing it: a player takes over */
  async takeHost(supabase: Client, gameId: string): Promise<GameResult<null>> {
    const { error } = await supabase.rpc("game_take_host", { p_game_id: gameId });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  async claimWalkover(
    supabase: Client,
    service: Client,
    gameId: string
  ): Promise<GameResult<null>> {
    const { error } = await supabase.rpc("game_claim_walkover", { p_game_id: gameId });
    if (error) return { success: false, error: gameErrorCode(error) };
    await GamesService.applyForfeits(service, gameId);
    return { success: true, data: null };
  },

  /** The creator starts the lobby: the engine builds the first state */
  async start(service: Client, userId: string, gameId: string): Promise<GameResult<null>> {
    const loaded = await loadForEngine(service, gameId);
    if (!loaded) return { success: false, error: "notFound" };
    const def = gameDefinition(loaded.game.game_key);
    if (!def) return { success: false, error: "outdated" };
    const previousSeats = await rematchOrder(service, loaded.game.rematch_of ?? null);
    const plan = planStart(def, loaded.game, loaded.players, previousSeats);
    if (plan.ok === false) return { success: false, error: plan.error };
    const { error } = await service.rpc("game_start", {
      p_user_id: userId,
      p_game_id: gameId,
      p_seats: plan.value.seats,
      p_state: plan.value.state,
      p_turn_user_ids: plan.value.turnUserIds,
    });
    if (error) return { success: false, error: gameErrorCode(error) };
    return { success: true, data: null };
  },

  /**
   * A move or a resignation of `userId`. Forfeits requested by the database
   * (a player left the organization) are applied first.
   */
  async act(
    service: Client,
    userId: string,
    gameId: string,
    expectedVersion: number,
    action: Exclude<PlayerAction, { kind: "forfeit" }>,
    clientId: string | null
  ): Promise<GameResult<{ version: number; duplicate: boolean }>> {
    await GamesService.applyTimeouts(service, gameId);
    await GamesService.applyForfeits(service, gameId);
    return commit(service, userId, gameId, expectedVersion, action, clientId);
  },

  /** A duel's game clock (time used by each player), or null without a time limit */
  async clock(service: Client, gameId: string): Promise<GameClock | null> {
    const { data: game } = await service
      .from("games")
      .select("status, config, started_at, turn_user_ids")
      .eq("id", gameId)
      .maybeSingle();
    if (!game || !game.started_at || clockSecondsOf(game.config) === null) return null;
    const { data: moves } = await service
      .from("game_moves")
      .select("user_id, kind, created_at")
      .eq("game_id", gameId)
      .order("move_no");
    const turn = game.status === "active" ? ((game.turn_user_ids as string[])[0] ?? null) : null;
    return clockFromMoves(game.started_at as string, (moves ?? []) as ClockMove[], turn);
  },

  /**
   * A player's game clock ran out: they forfeit (and lose the duel). Checked
   * on every read and move, so no job is needed.
   */
  async applyTimeouts(service: Client, gameId: string): Promise<GameClock | null> {
    const clock = await GamesService.clock(service, gameId);
    if (!clock?.turnUserId) return clock;
    const { data: game } = await service
      .from("games")
      .select("config")
      .eq("id", gameId)
      .maybeSingle();
    const limit = clockSecondsOf(game?.config);
    if (limit === null) return clock;
    const left = timeLeft(clock, limit, clock.turnUserId, Date.now() - CLOCK_GRACE_MS);
    if (left > 0) return clock;
    await service
      .from("game_players")
      .update({ forfeit_requested_at: new Date().toISOString() })
      .eq("game_id", gameId)
      .eq("user_id", clock.turnUserId)
      .eq("status", "active")
      .is("forfeit_requested_at", null);
    await GamesService.applyForfeits(service, gameId);
    return GamesService.clock(service, gameId);
  },

  /** A duel's challenge was accepted: it starts at once, as its host */
  async startDuel(service: Client, gameId: string): Promise<GameResult<null>> {
    const { data } = await service
      .from("games")
      .select("status, config, created_by")
      .eq("id", gameId)
      .maybeSingle();
    if (!data || data.status !== "lobby" || !isDuel(data.config))
      return { success: true, data: null };
    return GamesService.start(service, data.created_by as string, gameId);
  },

  /** Resigns, through the engine, every player whose access was taken away */
  async applyForfeits(service: Client, gameId: string): Promise<void> {
    for (let i = 0; i < 16; i++) {
      const loaded = await loadForEngine(service, gameId);
      if (!loaded || loaded.game.status !== "active") return;
      const gone = loaded.players.find((p) => p.status === "active" && p.forfeit_requested_at);
      if (!gone) return;
      const result = await commit(
        service,
        gone.user_id,
        gameId,
        loaded.game.version,
        { kind: "forfeit" },
        null,
        loaded
      );
      if (result.success === false && result.error !== "stale") return;
    }
  },
};

async function commit(
  service: Client,
  userId: string,
  gameId: string,
  expectedVersion: number,
  action: PlayerAction,
  clientId: string | null,
  preloaded?: Awaited<ReturnType<typeof loadForEngine>>
): Promise<GameResult<{ version: number; duplicate: boolean }>> {
  const loaded = preloaded ?? (await loadForEngine(service, gameId));
  if (!loaded) return { success: false, error: "notFound" };
  const { game, players } = loaded;
  if (game.version !== expectedVersion) {
    // A retried request whose first try went through
    if (clientId) {
      const { data } = await service
        .from("game_moves")
        .select("move_no")
        .eq("game_id", gameId)
        .eq("client_id", clientId)
        .maybeSingle();
      if (data) return { success: true, data: { version: game.version, duplicate: true } };
    }
    return { success: false, error: "stale" };
  }
  const def = gameDefinition(game.game_key);
  if (!def) return { success: false, error: "outdated" };
  const plan = planCommit(def, game, players, userId, action);
  if (plan.ok === false) return { success: false, error: plan.error };

  let ratings = null;
  if (plan.value.finished && plan.value.placements) {
    const { data } = await service
      .from("game_ratings")
      .select("user_id, mu, sigma")
      .eq("organization_id", game.organization_id)
      .eq("game_key", game.game_key)
      .in("user_id", plan.value.placements.flat());
    ratings = rateGame(plan.value.placements, (data ?? []) as StoredRating[]);
  }

  const { data, error } = await service.rpc("game_commit_move", {
    p_user_id: userId,
    p_game_id: gameId,
    p_expected_version: expectedVersion,
    p_kind: plan.value.kind,
    p_seat: plan.value.seat,
    p_move: plan.value.move,
    p_events: plan.value.events,
    p_client_id: clientId,
    p_state: plan.value.state,
    p_turn_user_ids: plan.value.turnUserIds,
    p_finished: plan.value.finished,
    p_players: plan.value.players,
    p_ratings: ratings,
  });
  if (error) return { success: false, error: gameErrorCode(error) };
  const result = data as { game: Row; duplicate: boolean };
  return {
    success: true,
    data: { version: result.game.version as number, duplicate: result.duplicate },
  };
}
