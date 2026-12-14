"use client";

import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import {
  useCancelGame,
  useDeclineGame,
  useInviteToGame,
  useJoinGame,
  useLeaveGameLobby,
  useStartGame,
} from "@/hooks/queries/games";
import { effectiveStatus, formatCountdown, isChallengeOpen } from "@/lib/games/challenges";
import { gameName } from "@/lib/games/names";
import { useGamesWindowStore } from "@/lib/stores/v2/games-window-store";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { GameChatToggle } from "./game-chat";
import { GameFooter, PrimaryButton, SecondaryButton, SeatDot } from "./game-ui";
import { gameSeats } from "./games-list-view";
import { useGameErrorToast } from "./use-game-error";
import { useGamePeople } from "./use-game-people";
import { useNow } from "./use-now";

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
  const invite = useInviteToGame();
  const closeWindow = useGamesWindowStore((s) => s.close);
  const onError = useGameErrorToast();
  const waiting = game.players.some((p) => p.status === "invited");
  const now = useNow(waiting);

  const me = game.players.find((p) => p.userId === meId);
  const host = game.createdBy === meId;
  const seats = gameSeats(game).filter((p) => effectiveStatus(p, now) !== "expired");
  // Answered "no" or let the challenge lapse: shown to the host, seats stay free
  const gone = game.players.filter((p) => {
    const status = effectiveStatus(p, now);
    return status === "declined" || status === "expired";
  });
  const joined = game.players.filter((p) => p.status === "joined");
  const myChallengeOpen = me ? isChallengeOpen(me, now) : false;
  const free = Math.max(game.maxPlayers - seats.length, 0);
  const busy =
    join.isPending ||
    decline.isPending ||
    leave.isPending ||
    cancel.isPending ||
    start.isPending ||
    invite.isPending;
  const length = LENGTHS.find((value) => value === game.config.length) ?? "standard";
  const act = (fn: () => Promise<unknown>) => () => void fn().catch(onError);

  const stateOf = (userId: string, status: string, expiresAt: string | null) => {
    if (userId === game.createdBy) return t("lobby.host");
    if (status !== "invited") return t("player.joined");
    return expiresAt
      ? t("lobby.waitingFor", { time: formatCountdown(Date.parse(expiresAt) - now) })
      : t("player.invited");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="lobby-view">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-[13px]">
        {!host && myChallengeOpen ? (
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
                {stateOf(player.userId, player.status, player.inviteExpiresAt)}
              </span>
            </li>
          ))}
          {host
            ? gone.map((player) => (
                <li
                  key={player.userId}
                  className="flex min-h-10 items-center gap-2.5 rounded-lg border border-dashed px-2.5 py-2 text-muted-foreground"
                  data-testid="lobby-gone"
                >
                  <span className="size-3.5 rounded-full border-2" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{fullName(player.userId)}</span>
                  <span className="text-[11px] text-destructive">
                    {effectiveStatus(player, now) === "declined"
                      ? t("lobby.declined")
                      : t("lobby.noAnswer")}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={act(() =>
                      invite.mutateAsync({ gameId: game.id, userIds: [player.userId] })
                    )}
                    className="h-7 rounded border px-2 text-[11px] text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    {t("lobby.reinvite")}
                  </button>
                </li>
              ))
            : null}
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
        {me?.status === "joined" ? <GameChatToggle gameId={game.id} /> : null}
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
        ) : myChallengeOpen && free > 0 ? (
          <>
            <SecondaryButton
              disabled={busy}
              // Declined: the challenge disappears for me completely
              onClick={act(async () => {
                await decline.mutateAsync({ gameId: game.id });
                closeWindow();
              })}
            >
              {t("game.decline")}
            </SecondaryButton>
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
          <span className="text-xs text-muted-foreground">
            {myChallengeOpen ? t("lobby.full") : t("lobby.closed")}
          </span>
        )}
      </GameFooter>
    </div>
  );
}
