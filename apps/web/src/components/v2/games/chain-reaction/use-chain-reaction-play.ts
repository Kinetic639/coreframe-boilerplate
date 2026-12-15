"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { canPlace, orbsBySeat } from "@repo/games/chain-reaction";
import { usePlayGameMove } from "@/hooks/queries/games";
import { applyPeerMove } from "@/lib/games/peer-move";
import { beginPendingMove } from "@/lib/games/optimistic-hold";
import { gamesKeys } from "@/lib/games/query-keys";
import type { GameDetail } from "@/lib/games/types";
import { useGameChannel } from "../game-channel";
import { useGameErrorToast } from "../use-game-error";
import { useGamePeople } from "../use-game-people";
import { useChainReaction } from "./use-chain-reaction";

/**
 * A move refused as stale waits for the previous move to be stored: the
 * player saw it at once, but the server may still be writing it
 */
const STALE_RETRY_MS = [300, 400, 600, 800, 1_000, 1_500, 2_000, 2_500];

/**
 * Playing Chain Reaction: the board as shown (with animations), whose turn,
 * where I may play, and my move (sent to the others at once, stored by the
 * server meanwhile). Shared by the games window and the duel in a chat window.
 */
export function useChainReactionPlay(game: GameDetail) {
  const { meId, shortName } = useGamePeople();
  const { state, shown, animating, playLocally, reset } = useChainReaction(game);
  const play = usePlayGameMove();
  const onError = useGameErrorToast();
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

  const totals =
    state && shown ? orbsBySeat({ ...state, owners: shown.owners, orbs: shown.orbs }) : [];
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

  return {
    state,
    shown,
    animating,
    me,
    mySeat,
    turnSeat,
    myTurn,
    playable,
    totals,
    bySeat,
    nameOfSeat,
    onPlay,
  };
}
