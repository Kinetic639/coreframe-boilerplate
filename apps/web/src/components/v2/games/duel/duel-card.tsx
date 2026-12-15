"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Gamepad2, Loader2, Swords, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useCancelGame,
  useCreateDuel,
  useDeclineGame,
  useGame,
  useJoinGame,
  useResignGame,
} from "@/hooks/queries/games";
import { effectiveStatus, formatCountdown, isChallengeOpen } from "@/lib/games/challenges";
import { DUEL_CLOCK_SECONDS } from "@/lib/games/duel";
import { clockSecondsOf, formatClock, shownClock, timeLeft } from "@/lib/games/game-clock";
import { gameName } from "@/lib/games/names";
import { gamesKeys } from "@/lib/games/query-keys";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail, GameSummary } from "@/lib/games/types";
import { useDuelStore } from "@/lib/stores/v2/duel-store";
import { useChat } from "@/components/v2/messages/chat-provider";
import { ChainReactionBoard } from "../chain-reaction/board";
import { useChainReactionPlay } from "../chain-reaction/use-chain-reaction-play";
import { GameChannelProvider } from "../game-channel";
import { SeatDot } from "../game-ui";
import { useGameErrorToast } from "../use-game-error";
import { useGamePeople } from "../use-game-people";
import { useNow } from "../use-now";

const card =
  "mx-auto flex w-full max-w-[280px] flex-col gap-2 rounded-lg border border-primary/40 bg-background p-2.5 text-xs shadow-sm";
const button =
  "flex h-7 items-center justify-center gap-1 rounded px-2.5 text-[11px] font-medium disabled:opacity-50";
const primary = cn(button, "bg-primary font-semibold text-primary-foreground");
const secondary = cn(button, "border hover:bg-muted");

function CardTitle({ children, onClose }: { children: React.ReactNode; onClose?: () => void }) {
  const t = useTranslations("games.duel");
  return (
    <div className="flex items-center gap-1.5 font-semibold">
      <Swords className="size-3.5 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {onClose ? (
        <button
          type="button"
          aria-label={t("close")}
          title={t("close")}
          onClick={onClose}
          className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );
}

/** "/pojedynek": the game and the time limit, then the challenge goes out */
export function DuelSetup({ conversationId }: { conversationId: string }) {
  const t = useTranslations("games.duel");
  const closeSetup = useDuelStore((s) => s.closeSetup);
  const create = useCreateDuel();
  const onError = useGameErrorToast();
  const [clock, setClock] = useState<number | null>(DUEL_CLOCK_SECONDS);

  const send = () =>
    create
      .mutateAsync({ conversationId, clockSeconds: clock, clientId: crypto.randomUUID() })
      .then(closeSetup)
      .catch(onError);

  return (
    <div className={card} data-testid="duel-setup">
      <CardTitle onClose={closeSetup}>{t("title")}</CardTitle>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-[11px] text-muted-foreground">{t("game")}</legend>
        <span className="flex h-8 items-center gap-1.5 rounded-md border-2 border-primary bg-primary/10 px-2 font-semibold">
          <Gamepad2 className="size-3.5" aria-hidden />
          {gameName("chain-reaction")} · 6 × 6
        </span>
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-[11px] text-muted-foreground">{t("timeLimit")}</legend>
        <div className="flex gap-1.5">
          {[DUEL_CLOCK_SECONDS, null].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={clock === value}
              onClick={() => setClock(value)}
              className={cn(
                "h-8 flex-1 rounded-md border px-2",
                clock === value
                  ? "border-2 border-primary bg-primary/10 font-semibold"
                  : "hover:bg-muted"
              )}
            >
              {value === null ? t("noLimit") : t("clock", { minutes: value / 60 })}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end gap-1.5">
        <button type="button" className={secondary} onClick={closeSetup}>
          {t("cancel")}
        </button>
        <button type="button" className={primary} disabled={create.isPending} onClick={send}>
          {create.isPending ? <Loader2 className="size-3 animate-spin" /> : null}
          {t("challenge")}
        </button>
      </div>
    </div>
  );
}

/** "3 min na gracza" / "bez limitu czasu" */
function useLimitText(config: Record<string, unknown>) {
  const t = useTranslations("games.duel");
  const seconds = clockSecondsOf(config);
  return seconds === null ? t("noLimit") : t("clock", { minutes: seconds / 60 });
}

/** The duel in the thread: the challenge, then the board, then the result */
export function DuelCard({ duel }: { duel: GameSummary }) {
  if (duel.status === "lobby") return <DuelChallenge duel={duel} />;
  return (
    <GameChannelProvider gameId={duel.status === "active" ? duel.id : null}>
      <DuelBoard gameId={duel.id} />
    </GameChannelProvider>
  );
}

function DuelChallenge({ duel }: { duel: GameSummary }) {
  const t = useTranslations("games.duel");
  const { meId, fullName } = useGamePeople();
  const join = useJoinGame();
  const decline = useDeclineGame();
  const cancel = useCancelGame();
  const dismiss = useDuelStore((s) => s.dismiss);
  const onError = useGameErrorToast();
  const limit = useLimitText(duel.config);
  const opponent = duel.players.find((p) => p.userId !== duel.createdBy);
  const host = duel.createdBy === meId;
  const now = useNow(opponent?.status === "invited");
  const busy = join.isPending || decline.isPending || cancel.isPending;
  const left = opponent?.inviteExpiresAt ? Date.parse(opponent.inviteExpiresAt) - now : 0;

  if (!opponent) return null;
  const status = effectiveStatus(opponent, now);

  if (host) {
    const close = () => {
      dismiss(duel.id);
      cancel.mutateAsync({ gameId: duel.id }).catch(onError);
    };
    return (
      <div className={card} data-testid="duel-challenge">
        <CardTitle onClose={close}>{t("title")}</CardTitle>
        <p className="text-muted-foreground">
          {gameName(duel.gameKey)} · 6 × 6 · {limit}
        </p>
        {status === "invited" ? (
          <p>
            {t("sent", { name: fullName(opponent.userId) })}{" "}
            <span className="font-mono tabular-nums text-muted-foreground">
              {formatCountdown(left)}
            </span>
          </p>
        ) : status === "joined" ? (
          <p className="flex items-center gap-1.5">
            <Loader2 className="size-3 animate-spin" />
            {t("starting")}
          </p>
        ) : (
          <p className="text-destructive">
            {status === "declined"
              ? t("declined", { name: fullName(opponent.userId) })
              : t("noAnswer", { name: fullName(opponent.userId) })}
          </p>
        )}
        <div className="flex justify-end">
          <button type="button" className={secondary} disabled={busy} onClick={close}>
            {status === "invited" ? t("withdraw") : t("close")}
          </button>
        </div>
      </div>
    );
  }

  const me = duel.players.find((p) => p.userId === meId);
  if (!me || (!isChallengeOpen(me, now) && me.status !== "joined")) return null;
  return (
    <div className={card} data-testid="duel-challenge">
      <CardTitle>{t("received", { name: fullName(duel.createdBy) })}</CardTitle>
      <p className="text-muted-foreground">
        {gameName(duel.gameKey)} · 6 × 6 · {limit}
      </p>
      {me.status === "joined" ? (
        <p className="flex items-center gap-1.5">
          <Loader2 className="size-3 animate-spin" />
          {t("starting")}
        </p>
      ) : (
        <div className="flex items-center gap-1.5">
          <span className="flex-1 font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatCountdown(Date.parse(me.inviteExpiresAt ?? "") - now)}
          </span>
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => decline.mutateAsync({ gameId: duel.id }).catch(onError)}
          >
            {t("decline")}
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() => join.mutateAsync({ gameId: duel.id }).catch(onError)}
          >
            {join.isPending ? <Loader2 className="size-3 animate-spin" /> : null}
            {t("accept")}
          </button>
        </div>
      )}
    </div>
  );
}

function DuelBoard({ gameId }: { gameId: string }) {
  const game = useGame(gameId).data;
  if (!game || game.status === "lobby") return null;
  return <DuelBoardView game={game} />;
}

function DuelBoardView({ game }: { game: GameDetail }) {
  const t = useTranslations("games");
  const td = useTranslations("games.duel");
  const { meId } = useChat();
  const queryClient = useQueryClient();
  const dismiss = useDuelStore((s) => s.dismiss);
  const resign = useResignGame();
  const rematch = useCreateDuel();
  const onError = useGameErrorToast();
  const [confirmResign, setConfirmResign] = useState(false);
  const play = useChainReactionPlay(game);
  const { state, shown, animating, me, turnSeat, myTurn, playable, totals, bySeat, nameOfSeat } =
    play;

  // The game clock (a duel with a time limit)
  const limit = clockSecondsOf(game.config);
  const running = game.status === "active" && limit !== null && !!game.clock;
  const now = useNow(running, 250);
  const turnUserId = turnSeat !== null ? (bySeat.get(turnSeat) ?? null) : null;
  const clock =
    limit !== null && game.clock ? shownClock(game.clock, turnUserId, game.optimisticAt) : null;
  const leftOf = (userId: string) =>
    clock && limit !== null ? timeLeft(clock, limit, userId, now) : null;
  // Someone ran out: the server settles it on the next read
  const askedFor = useRef<string | null>(null);
  const outOfTime = running && turnUserId !== null && leftOf(turnUserId) === 0;
  useEffect(() => {
    if (!outOfTime || askedFor.current === `${game.id}:${game.version}`) return;
    askedFor.current = `${game.id}:${game.version}`;
    const id = setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: gamesKeys.game(game.id) }),
      2_500
    );
    return () => clearTimeout(id);
  }, [game.id, game.version, outOfTime, queryClient]);

  if (!state || !shown) return null;
  const finished = game.status === "finished" && !animating;
  const winner = game.players.find((p) => p.place === 1);
  const seats = [...bySeat.entries()].sort(([a], [b]) => a - b);
  const opponent = game.players.find((p) => p.userId !== meId);

  return (
    <div className={cn(card, "max-w-[290px] gap-1.5 p-2")} data-testid="duel-board">
      <div className="flex items-center gap-1">
        {seats.map(([seat, userId]) => {
          const active = seat === turnSeat && game.status === "active";
          const left = leftOf(userId);
          return (
            <span
              key={seat}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px]",
                active && "font-semibold"
              )}
              style={active ? { borderColor: seatColor(seat), borderWidth: 2 } : undefined}
            >
              <SeatDot color={seatColor(seat)} size={9} />
              <span className="min-w-0 flex-1 truncate">
                {nameOfSeat(seat)} · {totals[seat] ?? 0}
              </span>
              {left !== null ? (
                <span
                  className={cn(
                    "font-mono tabular-nums",
                    left < 20_000 && active ? "text-destructive" : "text-muted-foreground"
                  )}
                >
                  {formatClock(left)}
                </span>
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="relative aspect-square w-full">
        <ChainReactionBoard
          spec={state.board}
          owners={shown.owners}
          orbs={shown.orbs}
          turnSeat={turnSeat}
          playable={playable}
          exploding={shown.exploding}
          lastCell={shown.lastCell}
          flights={shown.flights}
          flightSeat={shown.flightSeat}
          flightMs={shown.flightMs}
          landed={shown.landed}
          step={shown.step}
          ownerName={nameOfSeat}
          labels={{
            board: t("play.board"),
            cell: (cell, orbs, owner) =>
              orbs === 0
                ? t("play.cellEmpty", { row: cell.row + 1, col: cell.col + 1 })
                : owner
                  ? t("play.cell", { row: cell.row + 1, col: cell.col + 1, orbs, owner })
                  : t("play.cellNeutral", { row: cell.row + 1, col: cell.col + 1, orbs }),
          }}
          onPlay={play.onPlay}
        />
        {finished ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md bg-background/85 text-center">
            <p className="text-sm font-bold">
              {winner?.userId === meId
                ? t("result.youWon")
                : winner
                  ? t("result.winner", { name: nameOfSeat(winner.seat ?? 0) })
                  : td("ended")}
            </p>
            <div className="flex gap-1.5">
              <button type="button" className={secondary} onClick={() => dismiss(game.id)}>
                {td("close")}
              </button>
              {opponent && game.conversationId ? (
                <button
                  type="button"
                  className={primary}
                  disabled={rematch.isPending}
                  onClick={() =>
                    rematch
                      .mutateAsync({
                        conversationId: game.conversationId as string,
                        clockSeconds: limit,
                        clientId: crypto.randomUUID(),
                      })
                      .then(() => dismiss(game.id))
                      .catch(onError)
                  }
                >
                  {t("result.rematch")}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {game.status === "active" ? (
        <div className="flex items-center gap-1.5 text-[11px]">
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              myTurn ? "font-semibold text-primary" : "text-muted-foreground"
            )}
          >
            {myTurn
              ? td("yourTurn")
              : turnSeat !== null
                ? t("play.turnOf", { name: nameOfSeat(turnSeat) })
                : ""}
          </span>
          {me?.status === "active" ? (
            confirmResign ? (
              <>
                <button type="button" className={secondary} onClick={() => setConfirmResign(false)}>
                  {t("play.no")}
                </button>
                <button
                  type="button"
                  className={cn(secondary, "border-destructive/50 text-destructive")}
                  disabled={resign.isPending}
                  onClick={() => {
                    setConfirmResign(false);
                    resign
                      .mutateAsync({
                        gameId: game.id,
                        expectedVersion: game.version,
                        clientId: crypto.randomUUID(),
                      })
                      .catch(onError);
                  }}
                >
                  {t("play.resign")}
                </button>
              </>
            ) : (
              <button type="button" className={secondary} onClick={() => setConfirmResign(true)}>
                {t("play.resign")}
              </button>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
