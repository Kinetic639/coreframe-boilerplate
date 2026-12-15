"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { canPlace, orbsBySeat } from "@repo/games/chain-reaction";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import {
  useClaimGameWalkover,
  useNudgeGame,
  usePlayGameMove,
  useResignGame,
} from "@/hooks/queries/games";
import { applyPeerMove } from "@/lib/games/peer-move";
import { beginPendingMove } from "@/lib/games/optimistic-hold";
import { gamesKeys } from "@/lib/games/query-keys";
import { seatColor } from "@/lib/games/colors";
import type { GameDetail } from "@/lib/games/types";
import { GameChatToggle } from "../game-conversation";
import { useGameChannel } from "../game-channel";
import { GameFooter, SecondaryButton, SeatDot } from "../game-ui";
import { useGameErrorToast } from "../use-game-error";
import { useGamePeople } from "../use-game-people";
import { ChainReactionBoard } from "./board";
import { useNow } from "../use-now";
import { useChainReaction } from "./use-chain-reaction";

const FINAL_PAUSE_MS = 1500;
/** A turn this long without a move lets the others ask for a walkover (as the server) */
const WALKOVER_AFTER_MS = 24 * 60 * 60 * 1000;
/**
 * A move refused as stale waits for the previous move to be stored: the
 * player saw it at once, but the server may still be writing it
 */
const STALE_RETRY_MS = [300, 400, 600, 800, 1_000, 1_500, 2_000, 2_500];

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
  const { meId, shortName } = useGamePeople();
  const { state, shown, animating, playLocally, reset } = useChainReaction(game);
  const play = usePlayGameMove();
  const resign = useResignGame();
  const onError = useGameErrorToast();
  const [confirmResign, setConfirmResign] = useState(false);
  // A short look at the final board before the result
  useEffect(() => {
    if (!onFinished || animating) return;
    const id = setTimeout(onFinished, FINAL_PAUSE_MS);
    return () => clearTimeout(id);
  }, [animating, game.version, onFinished]);
  const channel = useGameChannel();
  const queryClient = useQueryClient();

  const bySeat = useMemo(() => {
    const seats = new Map<number, string>();
    for (const player of game.players)
      if (player.seat !== null) seats.set(player.seat, player.userId);
    return seats;
  }, [game.players]);
  const me = game.players.find((p) => p.userId === meId && p.seat !== null);
  const mySeat = me?.seat ?? null;
  const turnSeat = state?.turn ?? null;
  const myTurn = mySeat !== null && turnSeat === mySeat && me?.status === "active";
  const pending = play.isPending || animating;

  const playable = useMemo(() => {
    const cells = new Set<number>();
    if (!state || !myTurn || pending || mySeat === null) return cells;
    for (let cell = 0; cell < state.owners.length; cell++) {
      if (canPlace(state, mySeat, cell)) cells.add(cell);
    }
    return cells;
  }, [myTurn, mySeat, pending, state]);

  if (!state || !shown) return null;
  const totals = orbsBySeat({ ...state, owners: shown.owners, orbs: shown.orbs });
  const nameOfSeat = (seat: number) => shortName(bySeat.get(seat) ?? "");

  const onPlay = (cell: number) => {
    if (mySeat === null || !playLocally(mySeat, cell)) return;
    const version = game.version;
    // The others see the move at once; the server stores it meanwhile
    channel.sendMove({ version, seat: mySeat, cell });
    const next = applyPeerMove(game, { version, seat: mySeat, cell, userId: meId });
    if (next) queryClient.setQueryData(gamesKeys.game(game.id), next);
    const input = {
      gameId: game.id,
      expectedVersion: version,
      move: { cell },
      clientId: crypto.randomUUID(),
    };
    // Until the server answers, older reads must not undo the move on screen
    const settle = beginPendingMove(game.id);
    void (async () => {
      // The previous move may reach me before the server stored it: wait for it
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            await play.mutateAsync(input);
            return;
          } catch (error) {
            const stale = error instanceof Error && error.message === "stale";
            if (stale && attempt < STALE_RETRY_MS.length) {
              await new Promise((resolve) => setTimeout(resolve, STALE_RETRY_MS[attempt]));
              continue;
            }
            channel.sendRevert(version);
            settle();
            // Refused: show the server's board, not the move held on screen
            const key = gamesKeys.game(game.id);
            const cached = queryClient.getQueryData<GameDetail>(key);
            if (cached?.optimisticAt !== undefined) {
              queryClient.setQueryData(key, { ...cached, optimisticAt: undefined });
            }
            await queryClient.invalidateQueries({ queryKey: key });
            reset();
            onError(error);
            return;
          }
        }
      } finally {
        settle();
      }
    })();
  };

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
