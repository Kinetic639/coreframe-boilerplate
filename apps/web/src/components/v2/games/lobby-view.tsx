"use client";

import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import {
  useCancelGame,
  useDeclineGame,
  useJoinGame,
  useLeaveGameLobby,
  useStartGame,
} from "@/hooks/queries/games";
import { gameName } from "@/lib/games/names";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { GameFooter, PrimaryButton, SecondaryButton, SeatDot } from "./game-ui";
import { gameSeats } from "./games-list-view";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";

const LENGTHS = ["short", "standard", "long"] as const;

/** Who is in, the settings, and join / decline / start / cancel / leave */
export function LobbyView({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const { meId, fullName } = useGamePeople();
  const join = useJoinGame();
  const decline = useDeclineGame();
  const leave = useLeaveGameLobby();
  const cancel = useCancelGame();
  const start = useStartGame();
  const onError = useGameErrorToast();

  const me = game.players.find((p) => p.userId === meId);
  const host = game.createdBy === meId;
  const seats = gameSeats(game);
  const joined = game.players.filter((p) => p.status === "joined");
  const free = Math.max(game.maxPlayers - seats.length, 0);
  const busy =
    join.isPending || decline.isPending || leave.isPending || cancel.isPending || start.isPending;
  const length = LENGTHS.find((value) => value === game.config.length) ?? "standard";
  const act = (fn: () => Promise<unknown>) => () => void fn().catch(onError);

  const stateOf = (userId: string, status: string) => {
    if (userId === game.createdBy) return t("lobby.host");
    return status === "invited" ? t("player.invited") : t("player.joined");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="lobby-view">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[13px]">
        {!host && me?.status !== "joined" ? (
          <p className="rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs leading-relaxed">
            {t("lobby.invite", { name: fullName(game.createdBy), game: gameName(game.gameKey) })}{" "}
            {t("new.chainReaction")}
          </p>
        ) : null}
        <h3 className="font-semibold">
          {t("lobby.players", { count: seats.length, max: game.maxPlayers })}
        </h3>
        <ul className="flex flex-col gap-1.5">
          {seats.map((player, index) => (
            <li
              key={player.userId}
              className="flex min-h-10 items-center gap-2.5 rounded-lg border px-2.5 py-2"
            >
              <SeatDot color={seatColor(index)} size={14} />
              <span className="min-w-0 flex-1 truncate font-medium">{fullName(player.userId)}</span>
              <span
                className={
                  player.status === "invited"
                    ? "text-[11px] text-amber-700 dark:text-amber-400"
                    : "text-[11px] text-emerald-700 dark:text-emerald-400"
                }
              >
                {stateOf(player.userId, player.status)}
              </span>
            </li>
          ))}
          {free > 0 ? (
            <li className="flex min-h-10 items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 text-muted-foreground">
              <span className="size-3.5 rounded-full border-2 border-dashed" aria-hidden />
              {t("lobby.free", { count: free })}
            </li>
          ) : null}
        </ul>
        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {t("new.length")}: <b className="text-foreground">{t(`length.${length}`)}</b>
          </span>
          <span>{t("lobby.boardAtStart")}</span>
        </div>
        {host && joined.length < game.minPlayers ? (
          <p className="text-xs text-muted-foreground">{t("lobby.waitingForPlayers")}</p>
        ) : null}
      </div>
      <GameFooter>
        {host ? (
          <>
            <SecondaryButton
              disabled={busy}
              onClick={act(() => cancel.mutateAsync({ gameId: game.id }))}
            >
              {t("game.cancel")}
            </SecondaryButton>
            <PrimaryButton
              className="flex-1"
              disabled={busy || joined.length < game.minPlayers}
              onClick={act(() => start.mutateAsync({ gameId: game.id }))}
            >
              {start.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("lobby.start", { count: joined.length })}
            </PrimaryButton>
          </>
        ) : me?.status === "joined" ? (
          <>
            <span className="flex-1 text-xs text-muted-foreground">
              {t("lobby.waitingForHost")}
            </span>
            <SecondaryButton
              disabled={busy}
              onClick={act(() => leave.mutateAsync({ gameId: game.id }))}
            >
              {t("game.leave")}
            </SecondaryButton>
          </>
        ) : free > 0 || me?.status === "invited" ? (
          <>
            {me?.status === "invited" ? (
              <SecondaryButton
                disabled={busy}
                onClick={act(() => decline.mutateAsync({ gameId: game.id }))}
              >
                {t("game.decline")}
              </SecondaryButton>
            ) : null}
            <PrimaryButton
              className="flex-1"
              disabled={busy}
              onClick={act(() => join.mutateAsync({ gameId: game.id }))}
            >
              {join.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("lobby.join")}
            </PrimaryButton>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">{t("lobby.full")}</span>
        )}
      </GameFooter>
    </div>
  );
}
