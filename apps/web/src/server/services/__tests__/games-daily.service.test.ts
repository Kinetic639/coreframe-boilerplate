import { describe, expect, it, vi } from "vitest";
import {
  canPlayDaily,
  dailyPuzzle,
  dailyScore,
  playDailyMove,
  startDaily,
} from "@repo/games/chain-reaction";

vi.mock("server-only", () => ({}));

import { GamesDailyService } from "../games-daily.service";

const NOW = new Date("2027-01-13T10:00:00Z");
const DAY = "2027-01-13";

function finishedMoves(day: string): { moves: number[]; total: number } {
  let state = startDaily(dailyPuzzle(day));
  while (!state.finished) {
    const cell = state.game.owners.findIndex((_, c) => canPlayDaily(state, c));
    state = playDailyMove(state, cell)!.state;
  }
  return { moves: state.moves, total: dailyScore(state).total };
}

function serviceStub() {
  const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
    data: {
      score: args.p_score,
      moves: args.p_moves,
      attempts: 1,
      details: args.p_details,
    },
    error: null,
  }));
  return { client: { rpc } as never, rpc };
}

describe("GamesDailyService.submit", () => {
  it("stores the score the engine computes from the moves", async () => {
    const { moves, total } = finishedMoves(DAY);
    const { client, rpc } = serviceStub();
    const result = await GamesDailyService.submit(client, "org", "user", DAY, moves, NOW);
    expect(result).toMatchObject({ success: true, data: { score: total } });
    expect(rpc).toHaveBeenCalledWith(
      "game_daily_submit",
      expect.objectContaining({ p_day: DAY, p_score: total, p_moves: moves, p_user_id: "user" })
    );
  });

  it("refuses an unfinished or illegal attempt", async () => {
    const { moves } = finishedMoves(DAY);
    const { client, rpc } = serviceStub();
    expect(
      await GamesDailyService.submit(client, "org", "user", DAY, moves.slice(0, 3), NOW)
    ).toEqual({ success: false, error: "invalid" });
    const grey = dailyPuzzle(DAY).owners.indexOf(1);
    expect(
      await GamesDailyService.submit(client, "org", "user", DAY, [grey, ...moves], NOW)
    ).toEqual({ success: false, error: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses another day's puzzle", async () => {
    const { moves } = finishedMoves("2027-01-10");
    const { client, rpc } = serviceStub();
    expect(await GamesDailyService.submit(client, "org", "user", "2027-01-10", moves, NOW)).toEqual(
      { success: false, error: "expired" }
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});
