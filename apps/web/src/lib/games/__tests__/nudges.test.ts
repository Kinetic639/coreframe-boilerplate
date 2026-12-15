import { describe, expect, it, vi } from "vitest";
import { emitGameNudge, isGameNudge, onGameNudge } from "../nudges";

const nudge = {
  type: "nudge" as const,
  game_id: "g",
  game_key: "chain-reaction",
  from_user_id: "a",
};

describe("game nudges", () => {
  it("recognises a nudge and nothing else", () => {
    expect(isGameNudge(nudge)).toBe(true);
    expect(isGameNudge({ type: "game", game_id: "g" })).toBe(false);
    expect(isGameNudge(null)).toBe(false);
  });

  it("reaches listeners until they unsubscribe", () => {
    const listener = vi.fn();
    const off = onGameNudge(listener);
    emitGameNudge(nudge);
    off();
    emitGameNudge(nudge);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
