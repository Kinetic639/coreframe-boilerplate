"use client";

import { useMemo } from "react";
import { useGames, useGamesAvailable } from "@/hooks/queries/games";
import { isDuel } from "@/lib/games/game-clock";
import type { GameSummary } from "@/lib/games/types";
import { useDuelStore } from "@/lib/stores/v2/duel-store";
import { useChat } from "@/components/v2/messages/chat-provider";

const SHOW_ENDED_MS = 10 * 60 * 1000;

/**
 * The duel of this conversation that its window shows: the latest one that
 * is waiting, running, or ended and not yet closed by me
 */
export function useDuel(conversationId: string): GameSummary | null {
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const games = useGames(available ? orgId : null).data;
  const dismissed = useDuelStore((s) => s.dismissed);
  return useMemo(() => {
    const mine = (games ?? []).filter(
      (game) =>
        game.conversationId === conversationId &&
        isDuel(game.config) &&
        !dismissed.includes(game.id) &&
        // An ended duel stays a while for its result; later only its line in the thread
        !(
          game.status === "finished" &&
          Date.now() - Date.parse(game.finishedAt ?? game.updatedAt) > SHOW_ENDED_MS
        ) &&
        game.players.some((p) => p.userId === meId)
    );
    mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return mine[0] ?? null;
  }, [conversationId, dismissed, games, meId]);
}

/** The thread item's key: also its data-message-id, to scroll to it */
export const duelItemKey = (gameId: string) => `duel:${gameId}`;

/** Scrolls the conversation's thread to the duel's board */
export function scrollToDuel(gameId: string, from?: HTMLElement | null) {
  const scope = from?.closest("section") ?? document;
  const el = scope.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(duelItemKey(gameId))}"]`
  );
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
}
