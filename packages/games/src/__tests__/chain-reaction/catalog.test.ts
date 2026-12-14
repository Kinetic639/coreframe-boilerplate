import { describe, expect, it } from "vitest";
import {
  CATALOG_MAX_PLAYERS,
  CATALOG_MIN_PLAYERS,
  GAME_LENGTHS,
  catalogBoards,
  catalogGeometries,
  expectedMovesPerPlayer,
  pickBoard,
} from "../../chain-reaction/catalog";
import { generateBoard } from "../../chain-reaction/topology";

const PLAYERS = Array.from(
  { length: CATALOG_MAX_PLAYERS - CATALOG_MIN_PLAYERS + 1 },
  (_, i) => CATALOG_MIN_PLAYERS + i
);

describe("catalog", () => {
  it("offers a valid board for every player count and length", () => {
    for (const players of [...PLAYERS, 7, 8]) {
      for (const length of GAME_LENGTHS) {
        const boards = catalogBoards(players, length);
        expect(boards.length).toBeGreaterThan(0);
        for (const board of boards) expect(() => generateBoard(board)).not.toThrow();
      }
    }
  });

  it("has nothing outside the supported player counts", () => {
    expect(catalogBoards(1, "standard")).toEqual([]);
    expect(catalogBoards(9, "standard")).toEqual([]);
    expect(pickBoard(1, "short")).toBeNull();
  });

  it("does not offer triangles to 2 players or squares to 3", () => {
    expect(catalogGeometries(2)).not.toContain("triangle");
    expect(catalogGeometries(3)).not.toContain("square");
  });

  it("gets longer with each length", () => {
    for (const players of PLAYERS) {
      const moves = GAME_LENGTHS.map((length) =>
        expectedMovesPerPlayer(pickBoard(players, length)!, players)
      );
      expect(moves[0]!).toBeLessThanOrEqual(moves[1]!);
      expect(moves[1]!).toBeLessThanOrEqual(moves[2]!);
    }
  });

  it("standard games last roughly 15-30 moves per player", () => {
    for (const players of PLAYERS) {
      const moves = expectedMovesPerPlayer(pickBoard(players, "standard")!, players);
      expect(moves).toBeGreaterThanOrEqual(12);
      expect(moves).toBeLessThanOrEqual(30);
    }
  });

  describe("pickBoard", () => {
    it("returns the recommended board for auto", () => {
      expect(pickBoard(2, "short")).toEqual({ geometry: "square", width: 5, height: 5 });
      expect(pickBoard(3, "standard")).toEqual({ geometry: "triangle", side: 7 });
    });

    it("honours an offered geometry", () => {
      expect(pickBoard(2, "short", "hexagon")).toEqual({ geometry: "hexagon", side: 3 });
      expect(pickBoard(3, "long", "hexagon")).toEqual({ geometry: "hexagon", side: 4 });
    });

    it("keeps the geometry from another length before switching geometry", () => {
      expect(pickBoard(3, "standard", "hexagon")?.geometry).toBe("hexagon");
      expect(pickBoard(6, "standard", "hexagon")?.geometry).toBe("hexagon");
    });

    it("falls back to the recommended board for a geometry not offered", () => {
      expect(pickBoard(2, "standard", "triangle")).toEqual(pickBoard(2, "standard"));
    });
  });
});
