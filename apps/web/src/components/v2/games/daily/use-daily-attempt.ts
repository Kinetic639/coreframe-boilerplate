"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DAILY_RIVAL,
  NEUTRAL,
  dailyPuzzle,
  dailyScore,
  playDailyMove,
  replayDaily,
  replayFrames,
  startDaily,
  type DailyState,
  type ReplayFrame,
} from "@repo/games/chain-reaction";
import { frameDelay, type ShownBoard } from "../chain-reaction/use-chain-reaction";

/** Grey orbs show in the neutral colour */
const shownOwners = (owners: readonly number[]) =>
  owners.map((owner) => (owner === DAILY_RIVAL ? NEUTRAL : owner));

const still = (state: DailyState, lastCell: number | null, step = 0): ShownBoard => ({
  owners: shownOwners(state.game.owners),
  orbs: [...state.game.orbs],
  exploding: [],
  lastCell,
  flights: [],
  flightSeat: null,
  flightMs: 0,
  landed: [],
  step,
});

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

const storageKey = (orgId: string, day: string) => `ambra:daily-chain:${orgId}:${day}`;

/** Moves of an attempt left unfinished on this device (a reload keeps it) */
function savedMoves(orgId: string, day: string): number[] {
  try {
    const raw = window.localStorage.getItem(storageKey(orgId, day));
    const moves = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(moves) && moves.every((m) => Number.isInteger(m)) ? moves : [];
  } catch {
    return [];
  }
}

function saveMoves(orgId: string, day: string, moves: number[]) {
  try {
    if (moves.length === 0) window.localStorage.removeItem(storageKey(orgId, day));
    else window.localStorage.setItem(storageKey(orgId, day), JSON.stringify(moves));
  } catch {
    // Private mode or full storage: the attempt simply does not survive a reload
  }
}

/** Rebuilds an attempt from moves; stops at the first move that does not fit */
function resume(day: string, moves: number[]): DailyState {
  let state = startDaily(dailyPuzzle(day));
  for (const cell of moves) {
    const result = playDailyMove(state, cell);
    if (!result || result.state.finished) break;
    state = result.state;
  }
  return state;
}

export interface LastMove {
  points: number;
  waves: number;
  /** Grows with every move, to replay the "+points" badge */
  key: number;
}

/**
 * One attempt at the day's puzzle, played in the browser with the engine;
 * the finished attempt goes to the server, which replays it. The board
 * animates every chain reaction the same way as in a game.
 */
export function useDailyAttempt(
  orgId: string,
  day: string,
  /** A move finished the attempt (not called for a stored attempt shown again) */
  onFinished: (state: DailyState) => void
) {
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });
  const [state, setState] = useState<DailyState>(() => resume(day, savedMoves(orgId, day)));
  const [shown, setShown] = useState<ShownBoard>(() => still(state, null));
  const [animating, setAnimating] = useState(false);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const queue = useRef<ReplayFrame[]>([]);
  const finalRef = useRef<ShownBoard | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  // A new day (the window stayed open past midnight): a new puzzle
  useEffect(() => {
    if (state.puzzle.day === day) return;
    stop();
    queue.current = [];
    const next = resume(day, savedMoves(orgId, day));
    setState(next);
    setShown(still(next, null));
    setAnimating(false);
    setLastMove(null);
  }, [day, orgId, state.puzzle.day]);

  const run = useCallback(() => {
    const next = queue.current.shift();
    if (!next) {
      const final = finalRef.current;
      if (final) setShown((current) => ({ ...final, step: current.step + 1 }));
      setAnimating(false);
      timer.current = null;
      return;
    }
    const delay = frameDelay(next, queue.current.length + 1);
    setShown((current) => ({
      owners: shownOwners(next.owners),
      orbs: next.orbs,
      exploding: next.exploding,
      lastCell: next.placed ?? current.lastCell,
      flights: next.flights,
      flightSeat: next.flightSeat,
      flightMs: delay,
      landed: next.landed,
      step: current.step + 1,
    }));
    timer.current = setTimeout(run, delay);
  }, []);

  const play = useCallback(
    (cell: number): boolean => {
      if (animating) return false;
      const result = playDailyMove(state, cell);
      if (!result) return false;
      const before = state.game;
      const frames = replayFrames(before.board, before.owners, before.orbs, result.events);
      setState(result.state);
      saveMoves(orgId, day, result.state.finished ? [] : result.state.moves);
      if (result.state.finished) onFinishedRef.current(result.state);
      setLastMove((current) => ({
        points: result.points,
        waves: result.waves,
        key: (current?.key ?? 0) + 1,
      }));
      const final = still(result.state, cell);
      finalRef.current = final;
      if (reducedMotion() || frames.length === 0) {
        setShown((current) => ({ ...final, step: current.step + 1 }));
        return true;
      }
      queue.current.push(...frames);
      if (!timer.current) {
        setAnimating(true);
        run();
      }
      return true;
    },
    [animating, day, orgId, run, state]
  );

  /** Starts the puzzle again from the beginning */
  const restart = useCallback(() => {
    stop();
    queue.current = [];
    const fresh = startDaily(dailyPuzzle(day));
    saveMoves(orgId, day, []);
    setState(fresh);
    setShown((current) => ({ ...still(fresh, null), step: current.step + 1 }));
    setAnimating(false);
    setLastMove(null);
  }, [day, orgId]);

  /** Shows a stored attempt (my best) on the board, already played */
  const showMoves = useCallback(
    (moves: number[]) => {
      const replayed = replayDaily(day, moves);
      if (!replayed) return;
      stop();
      queue.current = [];
      setState(replayed);
      setShown((current) => ({ ...still(replayed, moves.at(-1) ?? null), step: current.step + 1 }));
      setAnimating(false);
      setLastMove(null);
    },
    [day]
  );

  const playable = useMemo(() => {
    const cells = new Set<number>();
    if (state.finished || animating) return cells;
    state.game.owners.forEach((owner, cell) => {
      if (owner === -1 || owner === 0) cells.add(cell);
    });
    return cells;
  }, [animating, state]);

  const score = useMemo(() => dailyScore(state), [state]);

  return { state, shown, animating, playable, score, lastMove, play, restart, showMoves };
}
