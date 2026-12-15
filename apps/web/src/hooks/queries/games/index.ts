"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelGameAction,
  createGameAction,
  setGameConfigAction,
  declineGameAction,
  getGameAction,
  getGamesSettingsAction,
  getGameStatsAction,
  inviteToGameAction,
  joinGameAction,
  leaveGameLobbyAction,
  listGamesAction,
  playGameMoveAction,
  resignGameAction,
  startGameAction,
} from "@/app/actions/games";
import { gamesKeys } from "@/lib/games/query-keys";
import { GAMES_PLAY } from "@/lib/constants/permissions";
import { usePermissions } from "@/hooks/v2/use-permissions";
import type { GameDetail, GameResult, GameSettings, GameSummary } from "@/lib/games/types";
import type { GameStats } from "@/lib/games/stats";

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

export function useGames(orgId: string | null | undefined) {
  return useQuery({
    queryKey: gamesKeys.list(orgId ?? ""),
    queryFn: async (): Promise<GameSummary[]> => unwrap(await listGamesAction()),
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

/**
 * One game. A refetch asks for the moves after the version already shown
 * (`moves`), so the board can animate what other players did.
 */
/** How long a move applied ahead of the server outlives older answers */
const OPTIMISTIC_HOLD_MS = 5_000;

export function useGame(gameId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: gamesKeys.game(gameId ?? ""),
    queryFn: async (): Promise<GameDetail> => {
      const previous = queryClient.getQueryData<GameDetail>(gamesKeys.game(gameId ?? ""));
      const sinceVersion = previous?.status === "active" ? previous.version : null;
      const fetched = unwrap(await getGameAction({ gameId, sinceVersion }));
      // A move applied ahead of the server: an answer from before it was stored
      // must not undo it (a refused move is reverted by its player)
      if (
        previous?.optimisticAt !== undefined &&
        Date.now() - previous.optimisticAt < OPTIMISTIC_HOLD_MS &&
        fetched.version < previous.version
      ) {
        return previous;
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
export const useInviteToGame = () => useGameMutation(inviteToGameAction);
export const useSetGameConfig = () => useGameMutation(setGameConfigAction);
export const useJoinGame = () => useGameMutation(joinGameAction);
export const useDeclineGame = () => useGameMutation(declineGameAction);
export const useLeaveGameLobby = () => useGameMutation(leaveGameLobbyAction);
export const useCancelGame = () => useGameMutation(cancelGameAction);
export const useStartGame = () => useGameMutation(startGameAction);
/** A move refused as stale is retried by the board: no refetch in between */
export function usePlayGameMove() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: Parameters<typeof playGameMoveAction>[0]) =>
      unwrap(await playGameMoveAction(input)),
    onSettled: (_data, error) => {
      if (error instanceof Error && error.message === "stale") return;
      return queryClient.invalidateQueries({ queryKey: gamesKeys.all });
    },
  });
}
export const useResignGame = () => useGameMutation(resignGameAction);
