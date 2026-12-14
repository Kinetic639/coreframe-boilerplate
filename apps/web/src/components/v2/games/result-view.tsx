"use client";

import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCreateGame } from "@/hooks/queries/games";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { GameFooter, PrimaryButton, SecondaryButton, SeatDot } from "./game-ui";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";

/** Places, the winner, and a rematch with the same people */
export function ResultView({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const { meId, fullName } = useGamePeople();
  const open = useGamesWindowStore((s) => s.open);
  const create = useCreateGame();
  const onError = useGameErrorToast();

  const seated = game.players
    .filter((p) => p.seat !== null)
    .sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || (a.seat ?? 0) - (b.seat ?? 0));
  const winner = seated.find((p) => p.place === 1);
  const moveCount =
    typeof game.state === "object" && game.state !== null
      ? ((game.state as { moveCount?: number }).moveCount ?? 0)
      : 0;
  const playedMine = seated.some((p) => p.userId === meId);

  const rematch = async () => {
    try {
      const next = await create.mutateAsync({
        gameKey: game.gameKey,
        config: game.config,
        conversationId: game.conversationId,
        invitees: seated.map((p) => p.userId).filter((id) => id !== meId),
        rematchOf: game.id,
        clientId: crypto.randomUUID(),
      });
      open({ kind: "game", gameId: next.id });
    } catch (error) {
      onError(error);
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
        {playedMine ? (
          <p className="rounded-lg bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
            {t("result.rematchHint")}
          </p>
        ) : null}
      </div>
      <GameFooter>
        <SecondaryButton onClick={() => open({ kind: "list" })}>
          {t("result.toList")}
        </SecondaryButton>
        {playedMine ? (
          <PrimaryButton
            className="flex-1"
            disabled={create.isPending}
            onClick={() => void rematch()}
          >
            {create.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t("result.rematch")}
          </PrimaryButton>
        ) : null}
      </GameFooter>
    </div>
  );
}
