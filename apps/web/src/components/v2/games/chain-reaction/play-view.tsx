"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useClaimGameWalkover, useNudgeGame, useResignGame } from "@/hooks/queries/games";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { GameChatToggle } from "../game-conversation";
import { GameFooter, SecondaryButton, SeatDot } from "../game-ui";
import { useGameErrorToast } from "../use-game-error";
import { ChainReactionBoard } from "./board";
import { useNow } from "../use-now";
import { useChainReactionPlay } from "./use-chain-reaction-play";

const FINAL_PAUSE_MS = 1500;
/** A turn this long without a move lets the others ask for a walkover (as the server) */
const WALKOVER_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * A running game: players with their orbs, whose turn, the board and
 * "Poddaj się". Non-players see the same board read-only.
 */
export function ChainReactionPlayView({
  game,
  onFinished,
}: {
  game: GameDetail;
  /** The game has ended: called once the last move has played out on the board */
  onFinished?: () => void;
}) {
  const t = useTranslations("games");
  const {
    state,
    shown,
    animating,
    me,
    mySeat,
    turnSeat,
    myTurn,
    playable,
    totals,
    nameOfSeat,
    onPlay,
  } = useChainReactionPlay(game);
  const resign = useResignGame();
  const onError = useGameErrorToast();
  const [confirmResign, setConfirmResign] = useState(false);
  // A short look at the final board before the result
  useEffect(() => {
    if (!onFinished || animating) return;
    const id = setTimeout(onFinished, FINAL_PAUSE_MS);
    return () => clearTimeout(id);
  }, [animating, game.version, onFinished]);

  if (!state || !shown) return null;

  const onResign = () => {
    setConfirmResign(false);
    resign
      .mutateAsync({
        gameId: game.id,
        expectedVersion: game.version,
        clientId: crypto.randomUUID(),
      })
      .catch(onError);
  };

  const turnText =
    turnSeat === null
      ? ""
      : myTurn
        ? t("play.yourTurn")
        : t("play.turnOf", { name: nameOfSeat(turnSeat) });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="play-view">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3.5 py-2">
        {state.seats.map((status, seat) => {
          const out = status !== "playing";
          const active = seat === turnSeat;
          return (
            <span
              key={seat}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs",
                out && "text-muted-foreground line-through opacity-70"
              )}
              style={
                active
                  ? {
                      borderColor: seatColor(seat),
                      borderWidth: 2,
                      background: `${seatColor(seat)}1a`,
                    }
                  : undefined
              }
              title={
                out ? t(`player.${status === "resigned" ? "resigned" : "eliminated"}`) : undefined
              }
            >
              <SeatDot color={seatColor(seat)} size={10} />
              <span className={active ? "font-semibold" : undefined}>
                {nameOfSeat(seat)} · {totals[seat] ?? 0}
              </span>
            </span>
          );
        })}
        <span
          className={cn(
            "ml-auto text-xs font-semibold",
            myTurn ? "text-foreground" : "text-muted-foreground"
          )}
          aria-live="polite"
        >
          {turnText}
        </span>
      </div>
      {me?.status === "active" && !myTurn && turnSeat !== null ? (
        <WaitingBar key={game.version} game={game} name={nameOfSeat(turnSeat)} />
      ) : null}
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <div className="aspect-square h-full max-h-full w-full max-w-full">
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
            onPlay={onPlay}
          />
        </div>
      </div>
      <GameFooter>
        <GameChatToggle gameId={game.id} conversationId={game.chatConversationId} />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {mySeat === null ? t("play.watching") : t("play.move", { count: state.moveCount })}
        </span>
        {me && me.status === "active" ? (
          confirmResign ? (
            <>
              <span className="text-xs">{t("play.resignConfirm")}</span>
              <SecondaryButton className="h-9" onClick={() => setConfirmResign(false)}>
                {t("play.no")}
              </SecondaryButton>
              <SecondaryButton
                className="h-9 border-destructive/50 text-destructive"
                disabled={resign.isPending}
                onClick={onResign}
              >
                {t("play.resign")}
              </SecondaryButton>
            </>
          ) : (
            <SecondaryButton className="h-9" onClick={() => setConfirmResign(true)}>
              {t("play.resign")}
            </SecondaryButton>
          )
        ) : null}
      </GameFooter>
    </div>
  );
}

/**
 * Waiting for someone else: nudge them (a popup on their screen, at most
 * every 5 minutes), and after a day without a move end their game by walkover
 */
function WaitingBar({ game, name }: { game: GameDetail; name: string }) {
  const t = useTranslations("games.nudge");
  const nudge = useNudgeGame();
  const walkover = useClaimGameWalkover();
  const onError = useGameErrorToast();
  const [nudged, setNudged] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const now = useNow(true, 60_000);
  const idle = now - Date.parse(game.updatedAt) >= WALKOVER_AFTER_MS;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-3.5 py-1.5 text-xs">
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {confirm ? t("walkoverConfirm", { name }) : t("waiting", { name })}
      </span>
      {confirm ? (
        <>
          <SecondaryButton className="h-7 text-[11px]" onClick={() => setConfirm(false)}>
            {t("no")}
          </SecondaryButton>
          <SecondaryButton
            className="h-7 border-destructive/50 text-[11px] text-destructive"
            disabled={walkover.isPending}
            onClick={() => {
              setConfirm(false);
              walkover.mutateAsync({ gameId: game.id }).catch(onError);
            }}
          >
            {t("walkover")}
          </SecondaryButton>
        </>
      ) : (
        <>
          {idle ? (
            <SecondaryButton className="h-7 text-[11px]" onClick={() => setConfirm(true)}>
              {t("walkover")}
            </SecondaryButton>
          ) : null}
          <SecondaryButton
            className="h-7 text-[11px]"
            disabled={nudge.isPending || nudged}
            onClick={() =>
              nudge
                .mutateAsync({ gameId: game.id })
                .then(() => setNudged(true))
                .catch(onError)
            }
          >
            {nudged ? t("sent") : t("send")}
          </SecondaryButton>
        </>
      )}
    </div>
  );
}
