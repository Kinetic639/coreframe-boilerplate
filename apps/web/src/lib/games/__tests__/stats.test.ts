/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { computeStats, type StatsGame } from "../stats";

const game = (id: string, at: string, places: Record<string, number | null>): StatsGame => ({
  gameId: id,
  gameKey: "chain-reaction",
  finishedAt: at,
  players: Object.entries(places).map(([userId, place]) => ({ userId, place })),
});

describe("computeStats", () => {
  it("is empty before any game", () => {
    expect(computeStats("me", [])).toEqual({
      played: 0,
      wins: 0,
      averagePlace: null,
      aboveExpectation: 0,
      headToHead: [],
      recent: [],
    });
  });

  it("counts wins, places, expectation and head-to-head", () => {
    const stats = computeStats("me", [
      game("g1", "2026-12-01", { me: 1, anna: 2 }),
      game("g2", "2026-12-02", { me: 2, anna: 1, marek: 3 }),
      game("g3", "2026-12-03", { me: 1, anna: 3, marek: 2, ewa: 4, jan: 5, ola: 6 }),
      game("g4", "2026-12-04", { anna: 1, marek: 2 }),
    ]);
    expect(stats.played).toBe(3);
    expect(stats.wins).toBe(2);
    expect(stats.averagePlace).toBe(1.3);
    // (1 − 1/2) + (0 − 1/3) + (1 − 1/6) = 1.0
    expect(stats.aboveExpectation).toBe(1);
    expect(stats.headToHead[0]).toEqual({ userId: "anna", wins: 2, losses: 1 });
    expect(stats.headToHead.find((h) => h.userId === "marek")).toEqual({
      userId: "marek",
      wins: 2,
      losses: 0,
    });
    expect(stats.recent.map((r) => r.gameId)).toEqual(["g3", "g2", "g1"]);
    expect(stats.recent[0]).toMatchObject({ place: 1, players: 6 });
  });

  it("ignores games without a place for me", () => {
    expect(computeStats("me", [game("g1", "2026-12-01", { me: null, anna: 1 })]).played).toBe(0);
  });
});
