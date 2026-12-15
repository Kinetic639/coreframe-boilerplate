"use client";

import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGames, useRequestRematch } from "@/hooks/queries/games";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { GameFooter, PrimaryButton, SecondaryButton, SeatDot } from "./game-ui";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";

/**
 * Places and the winner. The players are back in the room (the lobby the
 * server reopened with the same host, settings and chat): "Rewanż" takes me
 * there, and asks the host for a rematch when I am not the host.
 */
export function ResultView({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const { meId, fullName } = useGamePeople();
  const { orgId } = useChat();
  const open = useGamesWindowStore((s) => s.open);
  const games = useGames(orgId).data;
  const request = useRequestRematch();
  const onError = useGameErrorToast();
  const room = games?.find(
    (g) =>
      g.rematchOf === game.id &&
      g.status === "lobby" &&
      g.players.some((p) => p.userId === meId && p.status === "joined")
  );

  const seated = game.players
    .filter((p) => p.seat !== null)
    .sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || (a.seat ?? 0) - (b.seat ?? 0));
  const winner = seated.find((p) => p.place === 1);
  const moveCount =
    typeof game.state === "object" && game.state !== null
      ? ((game.state as { moveCount?: number }).moveCount ?? 0)
      : 0;

  const rematch = () => {
    if (!room) return;
    open({ kind: "game", gameId: room.id });
    if (room.createdBy !== meId) {
      request.mutateAsync({ gameId: room.id }).catch(onError);
    }
  };

  const note = (status: string) =>
    status === "resigned" ? t("result.resigned") : status === "eliminated" ? t("result.out") : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="result-view">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[13px]">
        {winner ? (
          <div className="flex flex-col items-center gap-1.5 py-3 text-center">
            <SeatDot color={seatColor(winner.seat)} size={52} />
            <p className="text-lg font-bold">
              {winner.userId === meId
                ? t("result.youWon")
                : t("result.winner", { name: fullName(winner.userId) })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("result.moves", { count: moveCount })}
            </p>
          </div>
        ) : null}
        <ol className="flex flex-col gap-1.5">
          {seated.map((player) => (
            <li
              key={player.userId}
              className={cn(
                "flex min-h-11 items-center gap-2.5 rounded-lg border px-2.5 py-2",
                player.place === 1 && "border-2"
              )}
              style={player.place === 1 ? { borderColor: seatColor(player.seat) } : undefined}
            >
              <b className="w-6 text-[15px]">{player.place ?? "–"}.</b>
              <SeatDot color={seatColor(player.seat)} size={14} />
              <span className="min-w-0 flex-1 truncate font-medium">{fullName(player.userId)}</span>
              <span className="text-xs text-muted-foreground">
                {player.place === 1 ? t("result.won") : note(player.status)}
              </span>
            </li>
          ))}
        </ol>
        {room ? (
          <p className="rounded-lg bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
            {t("result.rematchHint")}
          </p>
        ) : null}
      </div>
      <GameFooter>
        <SecondaryButton onClick={() => open({ kind: "list" })}>
          {t("result.toList")}
        </SecondaryButton>
        {room ? (
          <PrimaryButton className="flex-1" disabled={request.isPending} onClick={rematch}>
            {request.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {room.createdBy === meId ? t("result.backToLobby") : t("result.rematch")}
          </PrimaryButton>
        ) : null}
      </GameFooter>
    </div>
  );
}
