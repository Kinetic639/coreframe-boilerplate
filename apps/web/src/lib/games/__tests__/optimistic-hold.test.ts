import { describe, expect, it } from "vitest";
import { PEER_HOLD_MS, beginPendingMove, hasPendingMove, keepOptimistic } from "../optimistic-hold";
import type { GameDetail } from "../types";

function game(version: number, optimisticAt?: number): GameDetail {
  return { status: "active", version, optimisticAt } as GameDetail;
}

describe("keepOptimistic", () => {
  const now = 1_000_000;

  it("keeps a move shown ahead of an older answer", () => {
    expect(keepOptimistic(game(5, now - 100), game(4), { pendingMove: false, now })).toBe(true);
  });

  it("keeps my move for as long as the server has not answered", () => {
    const old = now - PEER_HOLD_MS * 3;
    expect(keepOptimistic(game(5, old), game(4), { pendingMove: true, now })).toBe(true);
    expect(keepOptimistic(game(5, old), game(4), { pendingMove: false, now })).toBe(false);
  });

  it("takes the server's answer once it has the move", () => {
    expect(keepOptimistic(game(5, now), game(5), { pendingMove: true, now })).toBe(false);
    expect(keepOptimistic(game(5, now), game(6), { pendingMove: true, now })).toBe(false);
  });

  it("takes the answer when nothing was shown ahead or the game ended", () => {
    expect(keepOptimistic(game(5), game(4), { pendingMove: true, now })).toBe(false);
    expect(keepOptimistic(undefined, game(4), { pendingMove: true, now })).toBe(false);
    const ended = { ...game(4), status: "cancelled" } as GameDetail;
    expect(keepOptimistic(game(5, now), ended, { pendingMove: true, now })).toBe(false);
  });
});

describe("pending moves", () => {
  it("counts moves until each one settles, once", () => {
    const first = beginPendingMove("g1");
    const second = beginPendingMove("g1");
    first();
    first();
    expect(hasPendingMove("g1")).toBe(true);
    second();
    expect(hasPendingMove("g1")).toBe(false);
    expect(hasPendingMove("g2")).toBe(false);
  });
});
