/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import { chainReaction, createRng } from "@repo/games";
import { randomBot, type ChainReactionState } from "@repo/games/chain-reaction";
import {
  gameDefinition,
  planCommit,
  planStart,
  rematchSeats,
  type StoredGame,
  type StoredPlayer,
} from "../plan";
import { rateGame } from "../ratings";

const USERS = ["u-a", "u-b", "u-c"];

function lobby(overrides: Partial<StoredGame> = {}): { game: StoredGame; players: StoredPlayer[] } {
  return {
    game: {
      game_key: "chain-reaction",
      engine_version: 1,
      status: "lobby",
      config: { length: "short", geometry: "auto" },
      state: null,
      version: 0,
      seed: "seed-1",
      min_players: 2,
      max_players: 6,
      ...overrides,
    },
    players: USERS.map((user_id, i) => ({
      user_id,
      status: "joined",
      seat: null,
      place: null,
      joined_at: `2026-12-14T10:0${i}:00Z`,
    })),
  };
}

/** Applies a commit plan the way game_commit_move does */
function apply(
  game: StoredGame,
  players: StoredPlayer[],
  plan: NonNullable<ReturnType<typeof planCommit> & { ok: true }>["value"]
) {
  const next: StoredGame = {
    ...game,
    state: plan.state,
    version: game.version + 1,
    status: plan.finished ? "finished" : "active",
  };
  const nextPlayers = players.map((p) => {
    const change = plan.players.find((c) => c.user_id === p.user_id);
    return change ? { ...p, status: change.status, place: change.place } : p;
  });
  return { game: next, players: nextPlayers };
}

describe("gameDefinition", () => {
  it("knows registered games only", () => {
    expect(gameDefinition("chain-reaction")).toBe(chainReaction);
    expect(gameDefinition("toString")).toBeNull();
    expect(gameDefinition("nope")).toBeNull();
  });
});

describe("planStart", () => {
  const def = gameDefinition("chain-reaction")!;

  it("seats the joined players in an order fixed by the seed", () => {
    const { game, players } = lobby();
    const plan = planStart(def, game, players);
    expect(plan.ok).toBe(true);
    if (plan.ok === false) return;
    expect([...plan.value.seats].sort()).toEqual(USERS);
    expect(plan.value.turnUserIds).toEqual([plan.value.seats[0]]);
    expect((plan.value.state as ChainReactionState).seats).toHaveLength(3);
    const again = planStart(def, game, [...players].reverse());
    expect(again.ok && again.value.seats).toEqual(plan.value.seats);
  });

  it("refuses too few players, a started game, an old engine or bad settings", () => {
    const { game, players } = lobby();
    expect(planStart(def, game, players.slice(0, 1))).toEqual({ ok: false, error: "invalid" });
    expect(planStart(def, { ...game, status: "active" }, players)).toEqual({
      ok: false,
      error: "notActive",
    });
    expect(planStart(def, { ...game, engine_version: 99 }, players)).toEqual({
      ok: false,
      error: "outdated",
    });
    expect(planStart(def, { ...game, config: { length: "huge" } }, players)).toEqual({
      ok: false,
      error: "invalid",
    });
  });
});

describe("planCommit: a whole game", () => {
  const def = gameDefinition("chain-reaction")!;

  function started() {
    const { game, players } = lobby();
    const plan = planStart(def, game, players);
    if (plan.ok === false) throw new Error(plan.error);
    return {
      game: { ...game, status: "active", state: plan.value.state },
      players: players.map((p) => ({
        ...p,
        status: "active",
        seat: plan.value.seats.indexOf(p.user_id),
      })),
      seats: plan.value.seats,
    };
  }

  it("plays to the end with the turn, places and ratings the database expects", () => {
    let { game, players } = started();
    const { seats } = started();
    const rng = createRng(5);
    let finishedPlan = null;
    for (let i = 0; i < 2000 && game.status === "active"; i++) {
      const state = game.state as ChainReactionState;
      const user = seats[state.turn!]!;
      // Someone else trying to move is refused
      const other = seats.find(
        (u) => u !== user && players.find((p) => p.user_id === u)?.status === "active"
      )!;
      expect(
        planCommit(def, game, players, other, { kind: "move", move: { cell: 0 } })
      ).toMatchObject({
        ok: false,
      });
      const plan = planCommit(def, game, players, user, {
        kind: "move",
        move: { cell: randomBot(state, rng) },
      });
      if (plan.ok === false) throw new Error(plan.error);
      expect(plan.value.turnUserIds.length).toBe(plan.value.finished ? 0 : 1);
      ({ game, players } = apply(game, players, plan.value));
      if (plan.value.finished) finishedPlan = plan.value;
    }
    expect(game.status).toBe("finished");
    expect(finishedPlan?.placements?.flat().sort()).toEqual(USERS);
    expect(players.filter((p) => p.place === 1)).toHaveLength(1);
    expect(players.every((p) => p.place !== null)).toBe(true);

    const ratings = rateGame(finishedPlan!.placements!, []);
    expect(ratings).toHaveLength(3);
    const winner = ratings.find((r) => r.won)!;
    expect(winner.user_id).toBe(finishedPlan!.placements![0]![0]);
    expect(Math.max(...ratings.map((r) => r.mu))).toBe(winner.mu);
  });

  it("resigns out of turn and finishes when one player is left", () => {
    let { game, players } = started();
    const first = planCommit(def, game, players, "u-a", { kind: "resign" });
    if (first.ok === false) throw new Error(first.error);
    expect(first.value.players).toEqual([{ user_id: "u-a", status: "resigned", place: null }]);
    ({ game, players } = apply(game, players, first.value));
    const second = planCommit(def, game, players, "u-b", { kind: "forfeit" });
    if (second.ok === false) throw new Error(second.error);
    expect(second.value.finished).toBe(true);
    expect(second.value.placements).toEqual([["u-c"], ["u-b"], ["u-a"]]);
    expect(second.value.turnUserIds).toEqual([]);
  });

  it("refuses bad input and non-players", () => {
    const { game, players } = started();
    const user = started().seats[0]!;
    expect(planCommit(def, game, players, user, { kind: "move", move: { cell: "x" } })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(planCommit(def, game, players, user, { kind: "move", move: { cell: 999 } })).toEqual({
      ok: false,
      error: "illegal",
    });
    expect(planCommit(def, game, players, "stranger", { kind: "resign" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      planCommit(def, { ...game, status: "finished" }, players, user, { kind: "resign" })
    ).toEqual({
      ok: false,
      error: "notActive",
    });
  });
});

describe("rateGame", () => {
  it("moves ratings from the stored ones and shares a place", () => {
    const current = [{ user_id: "a", mu: 30, sigma: 5 }];
    const result = rateGame([["b"], ["a", "c"]], current);
    expect(result.map((r) => r.user_id)).toEqual(["b", "a", "c"]);
    expect(result[0]!.won).toBe(true);
    expect(result[1]!.mu).toBeLessThan(30);
    expect(rateGame([["a"]], [])).toEqual([]);
  });
});

describe("rematchSeats", () => {
  it("rotates returning players so the next one starts and adds newcomers at the end", () => {
    expect(rematchSeats(["a", "b", "c"], ["c", "a", "b"])).toEqual(["b", "c", "a"]);
    expect(rematchSeats(["a", "b", "c"], ["c", "d", "a"])).toEqual(["c", "a", "d"]);
    expect(rematchSeats([], ["x", "y"])).toEqual(["x", "y"]);
    expect(rematchSeats(["z"], ["x", "y"])).toEqual(["x", "y"]);
  });
});
