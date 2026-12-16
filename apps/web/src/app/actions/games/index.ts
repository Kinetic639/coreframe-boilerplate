"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createServiceClient } from "@/utils/supabase/service";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { GAMES_PLAY, ORG_UPDATE } from "@/lib/constants/permissions";
import { computeStats, type GameStats } from "@/lib/games/stats";
import { GamesService } from "@/server/services/games.service";
import { duelConfig } from "@/lib/games/duel";
import { GamesDailyService } from "@/server/services/games-daily.service";
import { dailyDayAt, type DailyMine, type DailyOverview } from "@/lib/games/daily";
import type {
  GameDetail,
  GameErrorCode,
  GameResult,
  GameSettings,
  GameSummary,
} from "@/lib/games/types";

/**
 * Hidden games (the games window). Every action needs the session, the active
 * organization and `games.play`; the database checks the rest (organization
 * switch, membership, turn, version).
 */

const uuid = z.string().uuid();

const createSchema = z.object({
  gameKey: z.string().min(1).max(40),
  config: z.record(z.string(), z.unknown()),
  conversationId: uuid.nullish(),
  invitees: z.array(uuid).max(15).optional(),
  clientId: uuid.nullish(),
  rematchOf: uuid.nullish(),
});
const gameSchema = z.object({ gameId: uuid });
const configSchema = z.object({ gameId: uuid, config: z.record(z.string(), z.unknown()) });
const getSchema = z.object({ gameId: uuid, sinceVersion: z.number().int().min(0).nullish() });
const inviteSchema = z.object({ gameId: uuid, userIds: z.array(uuid).min(1).max(15) });
const moveSchema = z.object({
  gameId: uuid,
  expectedVersion: z.number().int().min(0),
  move: z.record(z.string(), z.unknown()),
  clientId: uuid,
});
const resignSchema = z.object({
  gameId: uuid,
  expectedVersion: z.number().int().min(0),
  clientId: uuid,
});

async function getGamesContext() {
  const context = await loadDashboardContextV2();
  const orgId = context?.app.activeOrgId;
  const userId = context?.user.user?.id;
  if (!context || !orgId || !userId) return null;
  if (!checkPermission(context.user.permissionSnapshot, GAMES_PLAY)) return null;
  return { supabase: await createClient(), orgId, userId };
}

async function run<I, T>(
  schema: z.ZodType<I>,
  rawInput: unknown,
  scope: string,
  fn: (
    ctx: NonNullable<Awaited<ReturnType<typeof getGamesContext>>>,
    input: I
  ) => Promise<GameResult<T>>
): Promise<GameResult<T>> {
  try {
    const parsed = schema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "invalid" };
    const ctx = await getGamesContext();
    if (!ctx) return { success: false, error: "forbidden" };
    return await fn(ctx, parsed.data);
  } catch (error) {
    console.error(`[games.${scope}]`, error);
    return { success: false, error: "failed" as GameErrorCode };
  }
}

/** The organization's switches: the chat hides the games commands when games are off */
export async function getGamesSettingsAction(): Promise<GameResult<GameSettings>> {
  return run(z.undefined(), undefined, "settings", (ctx) =>
    GamesService.settings(ctx.supabase, ctx.orgId)
  );
}

/** My statistics in this organization (finished games only) */
export async function getGameStatsAction(): Promise<GameResult<GameStats>> {
  return run(z.undefined(), undefined, "stats", async (ctx) => {
    const games = await GamesService.statsGames(ctx.supabase, ctx.orgId, ctx.userId);
    if (games.success === false) return games;
    return { success: true, data: computeStats(ctx.userId, games.data) };
  });
}

const settingsSchema = z.object({ enabled: z.boolean(), rankingEnabled: z.boolean() });

/**
 * The organization's switches (Organizacja › Profil). Needs `org.update`,
 * not `games.play`: an administrator can turn games off without playing.
 */
export async function setGamesSettingsAction(rawInput: unknown): Promise<GameResult<GameSettings>> {
  try {
    const parsed = settingsSchema.safeParse(rawInput);
    if (!parsed.success) return { success: false, error: "invalid" };
    const context = await loadDashboardContextV2();
    const orgId = context?.app.activeOrgId;
    if (!context || !orgId) return { success: false, error: "forbidden" };
    if (!checkPermission(context.user.permissionSnapshot, ORG_UPDATE)) {
      return { success: false, error: "forbidden" };
    }
    return await GamesService.setSettings(await createClient(), orgId, {
      enabled: parsed.data.enabled === true,
      rankingEnabled: parsed.data.rankingEnabled === true,
    });
  } catch (error) {
    console.error("[games.settings]", error);
    return { success: false, error: "failed" };
  }
}

/** The organization's switches for the settings page (any member may read them) */
export async function getGamesSettingsForAdminAction(): Promise<GameResult<GameSettings>> {
  try {
    const context = await loadDashboardContextV2();
    const orgId = context?.app.activeOrgId;
    if (!context || !orgId) return { success: false, error: "forbidden" };
    return await GamesService.settings(await createClient(), orgId);
  } catch (error) {
    console.error("[games.settings]", error);
    return { success: false, error: "failed" };
  }
}

export async function listGamesAction(): Promise<GameResult<GameSummary[]>> {
  return run(z.undefined(), undefined, "list", (ctx) => GamesService.list(ctx.supabase, ctx.orgId));
}

/**
 * One game; with `sinceVersion` also the moves after it. Forfeits requested by
 * the database are applied first, so nobody waits on a player who left.
 */
export async function getGameAction(rawInput: unknown): Promise<GameResult<GameDetail>> {
  return run(getSchema, rawInput, "get", async (ctx, input) => {
    const service = createServiceClient({ actorUserId: ctx.userId });
    // A game clock ran out: the server settles it on the next read
    let clock = await GamesService.applyTimeouts(service, input.gameId);
    let game = await GamesService.get(ctx.supabase, input.gameId, input.sinceVersion ?? null);
    if (game.success === false) return game;
    if (game.data.players.some((p) => p.forfeitRequested && p.status === "active")) {
      await GamesService.applyForfeits(service, input.gameId);
      clock = await GamesService.clock(service, input.gameId);
      game = await GamesService.get(ctx.supabase, input.gameId, input.sinceVersion ?? null);
      if (game.success === false) return game;
    }
    return { success: true, data: { ...game.data, clock } };
  });
}

export async function createGameAction(rawInput: unknown): Promise<GameResult<GameSummary>> {
  return run(createSchema, rawInput, "create", (ctx, input) =>
    GamesService.create(ctx.supabase, ctx.orgId, {
      gameKey: input.gameKey as string,
      config: input.config,
      conversationId: input.conversationId,
      invitees: input.invitees,
      clientId: input.clientId,
      rematchOf: input.rematchOf,
    })
  );
}

export async function setGameConfigAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(configSchema, rawInput, "config", (ctx, input) =>
    GamesService.setConfig(ctx.supabase, input.gameId, input.config)
  );
}

export async function inviteToGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(inviteSchema, rawInput, "invite", (ctx, input) =>
    GamesService.lobby(ctx.supabase, "game_invite", {
      p_game_id: input.gameId,
      p_user_ids: input.userIds,
    })
  );
}

export async function joinGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "join", async (ctx, input) => {
    const joined = await GamesService.lobby(ctx.supabase, "game_join", { p_game_id: input.gameId });
    if (joined.success === false) return joined;
    // A duel has no lobby: accepting starts it
    return GamesService.startDuel(createServiceClient({ actorUserId: ctx.userId }), input.gameId);
  });
}

const duelSchema = z.object({
  conversationId: uuid,
  clockSeconds: z.number().int().positive().nullable(),
  clientId: uuid,
});

/**
 * "/pojedynek" in a conversation of two: Chain Reaction on a 6 × 6 board,
 * the other person is challenged, and it starts when they accept
 */
export async function createDuelAction(rawInput: unknown): Promise<GameResult<GameSummary>> {
  return run(duelSchema, rawInput, "duel", async (ctx, input) => {
    const { data: members, error } = await ctx.supabase
      .from("chat_members")
      .select("user_id")
      .eq("conversation_id", input.conversationId)
      .is("left_at", null);
    if (error) return { success: false, error: "failed" };
    const ids = (members ?? []).map((m) => m.user_id as string);
    const opponent = ids.find((id) => id !== ctx.userId);
    if (ids.length !== 2 || !ids.includes(ctx.userId) || !opponent) {
      return { success: false, error: "invalid" };
    }
    return GamesService.create(ctx.supabase, ctx.orgId, {
      gameKey: "chain-reaction",
      config: duelConfig(input.clockSeconds),
      conversationId: input.conversationId,
      invitees: [opponent],
      clientId: input.clientId,
      maxPlayers: 2,
    });
  });
}

export async function declineGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "decline", (ctx, input) =>
    GamesService.lobby(ctx.supabase, "game_decline", { p_game_id: input.gameId })
  );
}

export async function leaveGameLobbyAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "leave", (ctx, input) =>
    GamesService.lobby(ctx.supabase, "game_leave", { p_game_id: input.gameId })
  );
}

export async function cancelGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "cancel", (ctx, input) =>
    GamesService.lobby(ctx.supabase, "game_cancel", { p_game_id: input.gameId })
  );
}

export async function startGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "start", (ctx, input) =>
    GamesService.start(createServiceClient({ actorUserId: ctx.userId }), ctx.userId, input.gameId)
  );
}

/** Reminds the player whose turn it is (at most every 5 minutes) */
export async function nudgeGameAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "nudge", (ctx, input) =>
    GamesService.nudge(ctx.supabase, input.gameId)
  );
}

/** In a room after a game: ask the host for a rematch */
export async function requestGameRematchAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "rematch", (ctx, input) =>
    GamesService.requestRematch(ctx.supabase, input.gameId)
  );
}

/** The host abandoned the room: I take over */
export async function takeGameHostAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "takeHost", (ctx, input) =>
    GamesService.takeHost(ctx.supabase, input.gameId)
  );
}

/** After 24 hours without a move: the absent player is out (walkover) */
export async function claimGameWalkoverAction(rawInput: unknown): Promise<GameResult<null>> {
  return run(gameSchema, rawInput, "walkover", (ctx, input) =>
    GamesService.claimWalkover(
      ctx.supabase,
      createServiceClient({ actorUserId: ctx.userId }),
      input.gameId
    )
  );
}

export async function playGameMoveAction(
  rawInput: unknown
): Promise<GameResult<{ version: number; duplicate: boolean }>> {
  return run(moveSchema, rawInput, "move", (ctx, input) =>
    GamesService.act(
      createServiceClient({ actorUserId: ctx.userId }),
      ctx.userId,
      input.gameId,
      input.expectedVersion,
      { kind: "move", move: input.move },
      input.clientId
    )
  );
}

export async function resignGameAction(
  rawInput: unknown
): Promise<GameResult<{ version: number; duplicate: boolean }>> {
  return run(resignSchema, rawInput, "resign", (ctx, input) =>
    GamesService.act(
      createServiceClient({ actorUserId: ctx.userId }),
      ctx.userId,
      input.gameId,
      input.expectedVersion,
      { kind: "resign" },
      input.clientId
    )
  );
}

const dailyOverviewSchema = z.object({ period: z.enum(["day", "week", "all"]) });
const dailySubmitSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  moves: z.array(z.number().int().min(0).max(400)).min(1).max(50),
});

/** Łańcuch dnia: today's puzzle day, my best attempt and the ranking for a period */
export async function getDailyChainAction(rawInput: unknown): Promise<GameResult<DailyOverview>> {
  return run(dailyOverviewSchema, rawInput, "daily", async (ctx, input) => {
    const day = dailyDayAt(new Date());
    const [mine, ranking] = await Promise.all([
      GamesDailyService.mine(ctx.supabase, ctx.orgId, ctx.userId, day),
      GamesDailyService.ranking(ctx.supabase, ctx.orgId, input.period, day),
    ]);
    if (mine.success === false) return mine;
    if (ranking.success === false) return ranking;
    return {
      success: true,
      data: { day, mine: mine.data, ranking: ranking.data, period: input.period },
    };
  });
}

/** Łańcuch dnia: a finished attempt (moves only; the server replays and scores it) */
export async function submitDailyChainAction(
  rawInput: unknown
): Promise<GameResult<{ score: number; best: DailyMine }>> {
  return run(dailySubmitSchema, rawInput, "dailySubmit", (ctx, input) =>
    GamesDailyService.submit(
      createServiceClient({ actorUserId: ctx.userId }),
      ctx.orgId,
      ctx.userId,
      input.day,
      input.moves
    )
  );
}
