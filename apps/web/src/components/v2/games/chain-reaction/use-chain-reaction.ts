"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  parseEvents,
  playMove,
  replayFrames,
  type ChainReactionState,
  type ReplayFrame,
} from "@repo/games/chain-reaction";
import type { GameDetail } from "@/lib/games/types";

/** Pause between animation steps (a placed orb, each wave of explosions) */
export const FRAME_MS = 170;
const MIN_FRAME_MS = 35;

/** Long chain reactions speed up: about two seconds at most for what is still queued */
export function frameDelay(queued: number): number {
  if (queued <= 12) return FRAME_MS;
  return Math.max(MIN_FRAME_MS, Math.round((FRAME_MS * 12) / queued));
}

export interface ShownBoard {
  owners: number[];
  orbs: number[];
  exploding: number[];
  lastCell: number | null;
}

function asState(state: unknown): ChainReactionState | null {
  if (typeof state !== "object" || state === null) return null;
  const s = state as Partial<ChainReactionState>;
  return Array.isArray(s.owners) && Array.isArray(s.orbs) && s.board
    ? (s as ChainReactionState)
    : null;
}

function lastPlaced(frames: ReplayFrame[]): number | null {
  for (let i = frames.length - 1; i >= 0; i--) {
    const placed = frames[i]?.placed;
    if (placed !== null && placed !== undefined) return placed;
  }
  return null;
}

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/**
 * What the board shows: the server's state, reached through animation frames.
 * Other players' moves are replayed from the events stored with them; my own
 * move animates at once from the engine (the server then confirms the same
 * state). A refused move snaps back to the server's state.
 */
export function useChainReaction(detail: GameDetail | undefined) {
  const state = asState(detail?.state);
  const [shown, setShown] = useState<ShownBoard | null>(null);
  const shownVersion = useRef<{ id: string; version: number } | null>(null);
  const queue = useRef<ReplayFrame[]>([]);
  const finalRef = useRef<ShownBoard | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [animating, setAnimating] = useState(false);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const run = useCallback(() => {
    const next = queue.current.shift();
    if (!next) {
      if (finalRef.current) setShown(finalRef.current);
      setAnimating(false);
      timer.current = null;
      return;
    }
    setShown((current) => ({
      owners: next.owners,
      orbs: next.orbs,
      exploding: next.exploding,
      lastCell: next.placed ?? current?.lastCell ?? null,
    }));
    timer.current = setTimeout(run, frameDelay(queue.current.length + 1));
  }, []);

  const animate = useCallback(
    (frames: ReplayFrame[], final: ShownBoard) => {
      finalRef.current = final;
      if (reducedMotion() || frames.length === 0) {
        stop();
        queue.current = [];
        setShown(final);
        setAnimating(false);
        return;
      }
      queue.current.push(...frames);
      if (!timer.current) {
        setAnimating(true);
        run();
      }
    },
    [run]
  );

  useEffect(() => stop, []);

  // A new version from the server
  useEffect(() => {
    if (!detail || !state) return;
    const seen = shownVersion.current;
    const final: ShownBoard = {
      owners: [...state.owners],
      orbs: [...state.orbs],
      exploding: [],
      lastCell: null,
    };
    if (!seen || seen.id !== detail.id || detail.version < seen.version) {
      shownVersion.current = { id: detail.id, version: detail.version };
      stop();
      queue.current = [];
      const lastMove = detail.moves?.[detail.moves.length - 1];
      const lastEvents = lastMove ? parseEvents(lastMove.events) : [];
      const place = lastEvents.find((event) => event.type === "place");
      setShown({ ...final, lastCell: place && place.type === "place" ? place.cell : null });
      return;
    }
    if (detail.version === seen.version) {
      // My own move confirmed (or nothing new): keep what is shown, end on the server's state
      finalRef.current = { ...final, lastCell: finalRef.current?.lastCell ?? null };
      if (!timer.current)
        setShown((current) => ({ ...final, lastCell: current?.lastCell ?? null }));
      return;
    }
    const moves = (detail.moves ?? []).filter((m) => m.moveNo > seen.version);
    shownVersion.current = { id: detail.id, version: detail.version };
    const contiguous = moves.length === detail.version - seen.version;
    const base = finalRef.current ?? shown;
    if (!contiguous || !base) {
      stop();
      queue.current = [];
      setShown(final);
      return;
    }
    let owners = base.owners;
    let orbs = base.orbs;
    const frames: ReplayFrame[] = [];
    for (const move of moves) {
      const steps = replayFrames(state.board, owners, orbs, parseEvents(move.events));
      const last = steps[steps.length - 1];
      if (last) ({ owners, orbs } = last);
      frames.push(...steps);
    }
    animate(frames, { ...final, lastCell: lastPlaced(frames) ?? base.lastCell });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, detail?.version, detail?.updatedAt]);

  /** Animates my move at once; returns false when the engine refuses it */
  const playLocally = useCallback(
    (seat: number, cell: number): boolean => {
      if (!detail || !state) return false;
      const result = playMove(state, seat, { cell });
      if (result.ok === false) return false;
      const frames = replayFrames(state.board, state.owners, state.orbs, result.events);
      shownVersion.current = { id: detail.id, version: detail.version + 1 };
      animate(frames, {
        owners: [...result.state.owners],
        orbs: [...result.state.orbs],
        exploding: [],
        lastCell: cell,
      });
      return true;
    },
    [animate, detail, state]
  );

  /** After a refused move: back to the server's state */
  const reset = useCallback(() => {
    if (!detail || !state) return;
    stop();
    queue.current = [];
    shownVersion.current = { id: detail.id, version: detail.version };
    setShown({ owners: [...state.owners], orbs: [...state.orbs], exploding: [], lastCell: null });
    setAnimating(false);
  }, [detail, state]);

  return { state, shown, animating, playLocally, reset };
}
