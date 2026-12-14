"use client";

import { useEffect, useMemo, useRef } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Gamepad2, Loader2 } from "lucide-react";
import { useDeclineGame, useGames, useGamesAvailable, useJoinGame } from "@/hooks/queries/games";
import { formatCountdown, isChallengeOpen, openChallenge } from "@/lib/games/challenges";
import { gameName } from "@/lib/games/names";
import { gamesKeys } from "@/lib/games/query-keys";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";
import { useNow } from "./use-now";

/**
 * A challenge in a conversation's window, above the message box: "Anna
 * wyzywa Cię na Chain Reaction · 1:42" with Odrzuć / Przyjmij, or for the
 * host "Wyzwanie wysłane". Nothing is written to the conversation: it shows
 * only while the challenge waits and is gone once answered or lapsed.
 */
export function GameChallengeStrip({ conversationId }: { conversationId: string }) {
  const t = useTranslations("games.challenge");
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const games = useGames(available ? orgId : null).data;
  const queryClient = useQueryClient();
  const join = useJoinGame();
  const decline = useDeclineGame();
  const openGames = useGamesWindowStore((s) => s.open);
  const onError = useGameErrorToast();
  const { fullName } = useGamePeople();

  const anyWaiting = useMemo(
    () =>
      (games ?? []).some(
        (game) =>
          game.status === "lobby" &&
          game.conversationId === conversationId &&
          game.players.some((p) => p.status === "invited")
      ),
    [conversationId, games]
  );
  const now = useNow(anyWaiting);
  const challenge = games && available ? openChallenge(games, conversationId, meId, now) : null;

  // Lapsed: refresh my games once, so the list and the bar forget it too
  const shownId = useRef<string | null>(null);
  useEffect(() => {
    if (challenge) {
      shownId.current = challenge.game.id;
      return;
    }
    if (shownId.current) {
      shownId.current = null;
      void queryClient.invalidateQueries({ queryKey: gamesKeys.list(orgId) });
    }
  }, [challenge, orgId, queryClient]);

  if (!challenge) return null;
  const { game, role } = challenge;
  const left = formatCountdown(challenge.expiresAt - now);
  const name = gameName(game.gameKey);
  const busy = join.isPending || decline.isPending;
  const waitingCount = game.players.filter((p) => isChallengeOpen(p, now)).length;

  return (
    <div
      className="mx-2 mb-1.5 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 p-2 text-xs"
      role="status"
      data-testid="game-challenge"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/20 text-primary">
        <Gamepad2 className="size-4" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          {role === "invited"
            ? t("received", { name: fullName(game.createdBy), game: name })
            : t("sent", { game: name, count: waitingCount })}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {t("left", { time: left })}
        </span>
      </span>
      {role === "invited" ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => decline.mutateAsync({ gameId: game.id }).catch(onError)}
            className="h-7 shrink-0 rounded border bg-background px-2 text-[11px] hover:bg-muted disabled:opacity-50"
          >
            {t("decline")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              join
                .mutateAsync({ gameId: game.id })
                .then(() => openGames({ kind: "game", gameId: game.id }))
                .catch(onError)
            }
            className="flex h-7 shrink-0 items-center gap-1 rounded bg-primary px-2 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
          >
            {join.isPending ? <Loader2 className="size-3 animate-spin" /> : null}
            {t("accept")}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => openGames({ kind: "game", gameId: game.id })}
          className="h-7 shrink-0 rounded border bg-background px-2 text-[11px] hover:bg-muted"
        >
          {t("lobby")}
        </button>
      )}
    </div>
  );
}

/**
 * A challenge that reaches me opens its conversation's window (once per
 * challenge), so it is seen while it waits. Not in "Nie przeszkadzać" and not
 * on the Messages page, which shows the conversation itself.
 */
export function useOpenChallengeWindows({
  enabled,
  open,
}: {
  enabled: boolean;
  open: (conversationId: string) => void;
}) {
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const games = useGames(available ? orgId : null).data;
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (!games) return;
    const now = Date.now();
    for (const game of games) {
      if (game.status !== "lobby" || !game.conversationId || seen.current.has(game.id)) continue;
      const me = game.players.find((p) => p.userId === meId);
      if (!me || !isChallengeOpen(me, now)) continue;
      seen.current.add(game.id);
      if (enabled) open(game.conversationId);
    }
  }, [enabled, games, meId, open]);
}
