"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelGameAction,
  claimGameWalkoverAction,
  nudgeGameAction,
  requestGameRematchAction,
  takeGameHostAction,
  createDuelAction,
  createGameAction,
  setGameConfigAction,
  declineGameAction,
  getGamesSettingsAction,
  getGameStatsAction,
  getDailyChainAction,
  submitDailyChainAction,
  inviteToGameAction,
  joinGameAction,
  leaveGameLobbyAction,
  startGameAction,
} from "@/app/actions/games";
import { gamesKeys } from "@/lib/games/query-keys";
import { GAMES_PLAY } from "@/lib/constants/permissions";
import { usePermissions } from "@/hooks/v2/use-permissions";
import type { GameDetail, GameResult, GameSettings, GameSummary } from "@/lib/games/types";
import type { GameStats } from "@/lib/games/stats";
import type { DailyOverview, DailyPeriod } from "@/lib/games/daily";
import { hasPendingMove, keepOptimistic } from "@/lib/games/optimistic-hold";
import { appRead } from "@/lib/read";
import type { GameMoveRouteName, GameMoveRoutes } from "@/server/games/move-routes";

export { gamesKeys };

/**
 * Hidden games: queries for the games window. The "game" event on the inbox
 * channel (ChatProvider) invalidates these keys, so lists and boards follow
 * other players' moves without polling.
 */

class GameActionError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type MoveInput = Record<string, unknown>;

/**
 * Moves go to a route (/api/games/<name>), not a Server Action: actions run
 * one at a time per page, so a move used to wait behind other work.
 */
async function postGameMove<K extends GameMoveRouteName>(
  name: K,
  input: Record<string, unknown>
): Promise<Awaited<ReturnType<GameMoveRoutes[K]>>> {
  try {
    const response = await fetch(`/api/games/${name}`, {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([input]),
      signal: AbortSignal.timeout(30_000),
    });
    return (await response.json()) as Awaited<ReturnType<GameMoveRoutes[K]>>;
  } catch {
    return { success: false, error: "failed" } as Awaited<ReturnType<GameMoveRoutes[K]>>;
  }
}

function unwrap<T>(result: GameResult<T>): T {
  if (result.success === false) throw new GameActionError(result.error);
  return result.data;
}

/**
 * Whether this person can play in this organization: `games.play` and the
 * organization's switch. While the switch loads, games count as off (the
 * commands and the games icon appear a moment later instead of flickering).
 */
export function useGamesAvailable(orgId: string | null | undefined): boolean {
  const { can } = usePermissions();
  const allowed = !!orgId && can(GAMES_PLAY);
  const settings = useQuery({
    queryKey: gamesKeys.settings(orgId ?? ""),
    queryFn: async (): Promise<GameSettings> => unwrap(await getGamesSettingsAction()),
    enabled: allowed,
    staleTime: 5 * 60_000,
  });
  return allowed && settings.data?.enabled === true;
}

export function useGameStats(orgId: string | null | undefined) {
  return useQuery({
    queryKey: gamesKeys.stats(orgId ?? ""),
    queryFn: async (): Promise<GameStats> => unwrap(await getGameStatsAction()),
    enabled: !!orgId,
    staleTime: 60_000,
  });
}

/** Łańcuch dnia: today's day, my best attempt and the ranking for a period */
export function useDailyChain(orgId: string | null | undefined, period: DailyPeriod) {
  return useQuery({
    queryKey: gamesKeys.daily(orgId ?? "", period),
    queryFn: async (): Promise<DailyOverview> => unwrap(await getDailyChainAction({ period })),
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

export function useSubmitDailyChain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { day: string; moves: number[] }) =>
      unwrap(await submitDailyChainAction(input)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["games", "daily"] }),
  });
}

export function useGames(orgId: string | null | undefined) {
  return useQuery({
    queryKey: gamesKeys.list(orgId ?? ""),
    queryFn: async (): Promise<GameSummary[]> => unwrap(await appRead("games")),
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

/**
 * One game. A refetch asks for the moves after the version already shown
 * (`moves`), so the board can animate what other players did.
 */
export function useGame(gameId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: gamesKeys.game(gameId ?? ""),
    queryFn: async (): Promise<GameDetail> => {
      const previous = queryClient.getQueryData<GameDetail>(gamesKeys.game(gameId ?? ""));
      const sinceVersion = previous?.status === "active" ? previous.version : null;
      const fetched = unwrap(await appRead("game", { gameId, sinceVersion }));
      // A move applied ahead of the server: an answer from before it was stored
      // must not undo it (a refused move is reverted by its player)
      const pendingMove = hasPendingMove(gameId ?? "");
      if (keepOptimistic(previous, fetched, { pendingMove, now: Date.now() })) {
        return previous as GameDetail;
      }
      return fetched;
    },
    enabled: !!gameId,
    staleTime: 10_000,
  });
}

function useGameMutation<I, T>(action: (input: I) => Promise<GameResult<T>>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: I) => unwrap(await action(input)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: gamesKeys.all }),
  });
}

export const useCreateGame = () => useGameMutation(createGameAction);
export const useCreateDuel = () => useGameMutation(createDuelAction);
export const useInviteToGame = () => useGameMutation(inviteToGameAction);
export const useSetGameConfig = () => useGameMutation(setGameConfigAction);
export const useJoinGame = () => useGameMutation(joinGameAction);
export const useDeclineGame = () => useGameMutation(declineGameAction);
export const useLeaveGameLobby = () => useGameMutation(leaveGameLobbyAction);
export const useCancelGame = () => useGameMutation(cancelGameAction);
export const useStartGame = () => useGameMutation(startGameAction);
export const useNudgeGame = () => useGameMutation(nudgeGameAction);
export const useRequestRematch = () => useGameMutation(requestGameRematchAction);
export const useTakeGameHost = () => useGameMutation(takeGameHostAction);
export const useClaimGameWalkover = () => useGameMutation(claimGameWalkoverAction);
/** A move refused as stale is retried by the board: no refetch in between */
export function usePlayGameMove() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MoveInput) => unwrap(await postGameMove("move", input)),
    onSettled: (_data, error) => {
      if (error instanceof Error && error.message === "stale") return;
      return queryClient.invalidateQueries({ queryKey: gamesKeys.all });
    },
  });
}
export const useResignGame = () =>
  useGameMutation((input: MoveInput) => postGameMove("resign", input));
