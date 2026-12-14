import type { QueryClient } from "@tanstack/react-query";
import { gamesKeys } from "./query-keys";
import type { GameSummary } from "./types";

/**
 * Whether a conversation is a lobby's chat, from the games the app has
 * loaded. Lobby chats live in the games window: their messages open no chat
 * window, make no sound and never reach the conversation list.
 */
export function isGameChat(queryClient: QueryClient, conversationId: string): boolean {
  for (const [, data] of queryClient.getQueriesData<GameSummary | GameSummary[]>({
    queryKey: gamesKeys.all,
  })) {
    const games = Array.isArray(data) ? data : data ? [data] : [];
    if (games.some((game) => game?.chatConversationId === conversationId)) return true;
  }
  return false;
}
