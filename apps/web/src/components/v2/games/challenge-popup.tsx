"use client";

import { useEffect, useMemo, useRef } from "react";
import { toast } from "react-toastify";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Gamepad2, Loader2 } from "lucide-react";
import { useDeclineGame, useGames, useGamesAvailable, useJoinGame } from "@/hooks/queries/games";
import { formatCountdown, incomingChallenges } from "@/lib/games/challenges";
import { gameName } from "@/lib/games/names";
import { gamesKeys } from "@/lib/games/query-keys";
import { onGameNudge } from "@/lib/games/nudges";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChatWindowsStore } from "@/lib/stores/v2/chat-windows-store";
import { isDuel } from "@/lib/games/game-clock";
import { useChat } from "@/components/v2/messages/chat-provider";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";
import { useNow } from "./use-now";

/**
 * Challenges waiting for my answer, as cards at the top of the screen:
 * "Anna wyzywa Cię: Chain Reaction · zostało 1:42" with Odrzuć / Przyjmij.
 * Nothing is written to any conversation; a card is gone once answered or
 * lapsed. Accepting opens the lobby.
 */
export function GameChallengePopup() {
  const { orgId, meId } = useChat();
  const available = useGamesAvailable(orgId);
  const games = useGames(available ? orgId : null).data;
  const queryClient = useQueryClient();

  const waiting = useMemo(
    () => (games ?? []).some((game) => game.status === "lobby" && game.createdBy !== meId),
    [games, meId]
  );
  const now = useNow(waiting);
  const challenges = available && games ? incomingChallenges(games, meId, now) : [];
  useNudgeToasts();

  // A lapsed one: refresh my games once, so the list and the bar forget it too
  const count = useRef(0);
  useEffect(() => {
    if (challenges.length < count.current) {
      void queryClient.invalidateQueries({ queryKey: gamesKeys.list(orgId) });
    }
    count.current = challenges.length;
  }, [challenges.length, orgId, queryClient]);

  if (challenges.length === 0) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-2 top-16 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-4 sm:items-end"
      data-testid="game-challenges"
    >
      {challenges.slice(0, 3).map(({ game, expiresAt }) => (
        <ChallengeCard
          key={game.id}
          gameId={game.id}
          gameKey={game.gameKey}
          host={game.createdBy}
          duelIn={isDuel(game.config) ? game.conversationId : null}
          left={expiresAt - now}
        />
      ))}
    </div>
  );
}

function ChallengeCard({
  gameId,
  gameKey,
  host,
  left,
  duelIn,
}: {
  gameId: string;
  gameKey: string;
  host: string;
  left: number;
  /** A duel: it plays in this conversation's window, not the games window */
  duelIn: string | null;
}) {
  const t = useTranslations("games.challenge");
  const join = useJoinGame();
  const decline = useDeclineGame();
  const openGames = useGamesWindowStore((s) => s.open);
  const openChat = useChatWindowsStore((s) => s.openWindow);
  const onError = useGameErrorToast();
  const { fullName } = useGamePeople();
  const busy = join.isPending || decline.isPending;

  return (
    <div
      role="status"
      className="pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-lg border border-primary/40 bg-background p-2.5 text-xs shadow-lg"
      data-testid="game-challenge"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
        <Gamepad2 className="size-4" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">
          {t(duelIn ? "receivedDuel" : "received", {
            name: fullName(host),
            game: gameName(gameKey),
          })}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {t("left", { time: formatCountdown(left) })}
        </span>
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => decline.mutateAsync({ gameId }).catch(onError)}
        className="h-8 shrink-0 rounded border px-2.5 text-[11px] hover:bg-muted disabled:opacity-50"
      >
        {t("decline")}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          join
            .mutateAsync({ gameId })
            .then(() => (duelIn ? openChat(duelIn) : openGames({ kind: "game", gameId })))
            .catch(onError)
        }
        className="flex h-8 shrink-0 items-center gap-1 rounded bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
      >
        {join.isPending ? <Loader2 className="size-3 animate-spin" /> : null}
        {t("accept")}
      </button>
    </div>
  );
}

/**
 * "Anna czeka na Twój ruch" when another player nudges me, "Anna prosi o
 * rewanż" in my room; a click opens the game
 */
function useNudgeToasts() {
  const t = useTranslations("games.nudge");
  const { fullName } = useGamePeople();
  const openGames = useGamesWindowStore((s) => s.open);
  const latest = useRef({ t, fullName, openGames });
  latest.current = { t, fullName, openGames };
  useEffect(
    () =>
      onGameNudge((event) => {
        const { t, fullName, openGames } = latest.current;
        toast.info(
          t(event.type === "rematch" ? "rematchReceived" : "received", {
            name: fullName(event.from_user_id),
            game: gameName(event.game_key),
          }),
          {
            toastId: `game-${event.type}-${event.game_id}-${event.from_user_id}`,
            onClick: () => openGames({ kind: "game", gameId: event.game_id }),
          }
        );
      }),
    []
  );
}
