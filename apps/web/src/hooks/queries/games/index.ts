"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelGameAction,
  createGameAction,
  declineGameAction,
  getGameAction,
  inviteToGameAction,
  joinGameAction,
  leaveGameLobbyAction,
  listGamesAction,
  playGameMoveAction,
  resignGameAction,
  startGameAction,
} from "@/app/actions/games";
import { gamesKeys } from "@/lib/games/query-keys";
import type { GameDetail, GameResult, GameSummary } from "@/lib/games/types";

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

export function useGames(orgId: string | null | undefined) {
  return useQuery({
    queryKey: gamesKeys.list(orgId ?? ""),
    queryFn: async (): Promise<GameSummary[]> => unwrap(await listGamesAction()),
    enabled: !!orgId,
    staleTime: 30_000,
  });
}

export function useGame(gameId: string | null | undefined) {
  return useQuery({
    queryKey: gamesKeys.game(gameId ?? ""),
    queryFn: async (): Promise<GameDetail> => unwrap(await getGameAction({ gameId })),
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
export const useJoinGame = () => useGameMutation(joinGameAction);
export const useDeclineGame = () => useGameMutation(declineGameAction);
export const useLeaveGameLobby = () => useGameMutation(leaveGameLobbyAction);
export const useCancelGame = () => useGameMutation(cancelGameAction);
export const useStartGame = () => useGameMutation(startGameAction);
export const usePlayGameMove = () => useGameMutation(playGameMoveAction);
export const useResignGame = () => useGameMutation(resignGameAction);
