"use server";

import { z } from "zod";
import { createClient } from "@/utils/supabase/server";
import { createServiceClient } from "@/utils/supabase/service";
import { loadDashboardContextV2 } from "@/server/loaders/v2/load-dashboard-context.v2";
import { checkPermission } from "@/lib/utils/permissions";
import { GAMES_PLAY } from "@/lib/constants/permissions";
import { GamesService } from "@/server/services/games.service";
import { gameName } from "@/lib/games/names";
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

export async function listGamesAction(): Promise<GameResult<GameSummary[]>> {
  return run(z.undefined(), undefined, "list", (ctx) => GamesService.list(ctx.supabase, ctx.orgId));
}

/**
 * One game; with `sinceVersion` also the moves after it. Forfeits requested by
 * the database are applied first, so nobody waits on a player who left.
 */
export async function getGameAction(rawInput: unknown): Promise<GameResult<GameDetail>> {
  return run(getSchema, rawInput, "get", async (ctx, input) => {
    const first = await GamesService.get(ctx.supabase, input.gameId, input.sinceVersion ?? null);
    if (first.success === false) return first;
    if (!first.data.players.some((p) => p.forfeitRequested && p.status === "active")) return first;
    await GamesService.applyForfeits(
      createServiceClient({ actorUserId: ctx.userId }),
      input.gameId
    );
    return GamesService.get(ctx.supabase, input.gameId, input.sinceVersion ?? null);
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
      inviteText: `Zaproszenie do gry ${gameName(input.gameKey as string)}`,
    })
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
  return run(gameSchema, rawInput, "join", (ctx, input) =>
    GamesService.lobby(ctx.supabase, "game_join", { p_game_id: input.gameId })
  );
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
