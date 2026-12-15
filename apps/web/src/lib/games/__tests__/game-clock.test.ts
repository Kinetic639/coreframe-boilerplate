import { describe, expect, it } from "vitest";
import {
  clockFromMoves,
  clockSecondsOf,
  formatClock,
  isDuel,
  shownClock,
  timeLeft,
} from "../game-clock";

const T0 = Date.parse("2026-12-15T08:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

describe("game clock", () => {
  it("reads the limit and the duel mode from the config", () => {
    expect(clockSecondsOf({ clockSeconds: 180 })).toBe(180);
    expect(clockSecondsOf({})).toBeNull();
    expect(isDuel({ mode: "duel" })).toBe(true);
    expect(isDuel({ length: "short" })).toBe(false);
  });

  it("charges each move's time to its player", () => {
    const clock = clockFromMoves(
      at(0),
      [
        { user_id: "a", kind: "move", created_at: at(10) },
        { user_id: "b", kind: "move", created_at: at(25) },
        { user_id: "a", kind: "move", created_at: at(30) },
      ],
      "b"
    );
    expect(clock.usedMs).toEqual({ a: 15_000, b: 15_000 });
    expect(clock.turnStartedAt).toBe(at(30));
    // b is on turn: their clock runs
    expect(timeLeft(clock, 60, "b", T0 + 40_000)).toBe(35_000);
    expect(timeLeft(clock, 60, "a", T0 + 40_000)).toBe(45_000);
    expect(timeLeft(clock, 60, "b", T0 + 999_000)).toBe(0);
  });

  it("moves the clock on a move shown ahead of the server", () => {
    const clock = clockFromMoves(at(0), [], "a");
    const shown = shownClock(clock, "b", T0 + 12_000);
    expect(shown.usedMs).toEqual({ a: 12_000 });
    expect(shown.turnUserId).toBe("b");
    expect(shownClock(clock, "a", T0 + 12_000)).toBe(clock);
  });

  it("formats minutes and seconds", () => {
    expect(formatClock(180_000)).toBe("3:00");
    expect(formatClock(61_200)).toBe("1:02");
    expect(formatClock(0)).toBe("0:00");
  });
});
