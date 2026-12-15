import { describe, expect, it } from "vitest";
import { chainReaction } from "@repo/games/chain-reaction";
import {
  BOARD_SHAPES,
  BOARD_SIZES,
  configFromSettings,
  settingsFromConfig,
} from "../chain-reaction-settings";

describe("Chain Reaction lobby settings", () => {
  it("round-trips every shape and size through a config the engine accepts", () => {
    for (const shape of BOARD_SHAPES) {
      for (const size of BOARD_SIZES) {
        const config = configFromSettings({ shape, size, length: "long" });
        expect(chainReaction.parseConfig(config)).not.toBeNull();
        const back = settingsFromConfig(config);
        expect(back.shape).toBe(shape);
        expect(back.length).toBe("long");
        if (shape !== "auto") expect(back.size).toBe(size);
      }
    }
  });

  it("falls back to automatic for older configs", () => {
    expect(settingsFromConfig({ length: "short", geometry: "auto" })).toEqual({
      shape: "auto",
      size: "medium",
      length: "short",
    });
    expect(settingsFromConfig({})).toMatchObject({ shape: "auto", length: "standard" });
  });

  it("builds a game for 2 to 6 players on every fixed board", () => {
    for (const shape of ["square", "hexagon", "triangle"] as const) {
      for (const size of BOARD_SIZES) {
        const config = chainReaction.parseConfig(
          configFromSettings({ shape, size, length: "standard" })
        );
        for (let players = 2; players <= 6; players++) {
          expect(() => chainReaction.init(config!, players)).not.toThrow();
        }
      }
    }
  });
});
