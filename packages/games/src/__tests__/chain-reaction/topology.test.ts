import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BOARD_LIMITS,
  boardKey,
  generateBoard,
  parseBoardSpec,
  type Board,
  type BoardSpec,
} from "../../chain-reaction/topology";

const massCounts = (board: Board) => {
  const counts = new Map<number, number>();
  for (const cell of board.cells)
    counts.set(cell.criticalMass, (counts.get(cell.criticalMass) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a - b));
};

const specArbitrary: fc.Arbitrary<BoardSpec> = fc.oneof(
  fc.record({
    geometry: fc.constant("square" as const),
    width: fc.integer(BOARD_LIMITS.square),
    height: fc.integer(BOARD_LIMITS.square),
  }),
  fc.record({ geometry: fc.constant("hexagon" as const), side: fc.integer(BOARD_LIMITS.hexagon) }),
  fc.record({ geometry: fc.constant("triangle" as const), side: fc.integer(BOARD_LIMITS.triangle) })
);

describe("square board", () => {
  it("6x6: 4 corners, 16 edges, 16 inner cells, capacity 84", () => {
    const board = generateBoard({ geometry: "square", width: 6, height: 6 });
    expect(board.cells).toHaveLength(36);
    expect(massCounts(board)).toEqual({ 2: 4, 3: 16, 4: 16 });
    expect(board.capacity).toBe(84);
    expect(board.width).toBe(6);
    expect(board.height).toBe(6);
  });

  it("numbers cells row by row with orthogonal neighbours only", () => {
    const board = generateBoard({ geometry: "square", width: 4, height: 3 });
    expect(board.cells.slice(0, 6).map((c) => [c.row, c.col])).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 0],
      [1, 1],
    ]);
    expect(board.cells[1]?.neighbors).toEqual([0, 2, 5]);
    expect(board.cells[5]?.neighbors).toEqual([1, 4, 6, 9]);
    expect(board.cells[0]?.neighbors).toEqual([1, 4]);
  });
});

describe("hexagon board", () => {
  it("side 4: 37 cells, 6 corners of 3, 12 edges of 4, 19 inner of 6, capacity 143", () => {
    const board = generateBoard({ geometry: "hexagon", side: 4 });
    expect(board.cells).toHaveLength(37);
    expect(massCounts(board)).toEqual({ 3: 6, 4: 12, 6: 19 });
    expect(board.capacity).toBe(143);
  });

  it("side 3 has 19 cells in rows of 3, 4, 5, 4, 3", () => {
    const board = generateBoard({ geometry: "hexagon", side: 3 });
    const rows = new Map<number, number>();
    for (const cell of board.cells) rows.set(cell.row, (rows.get(cell.row) ?? 0) + 1);
    expect([...rows.values()]).toEqual([3, 4, 5, 4, 3]);
  });
});

describe("triangle board", () => {
  it("side 7: 28 cells, 3 corners of 2, 15 edges of 4, 10 inner of 6, capacity 98", () => {
    const board = generateBoard({ geometry: "triangle", side: 7 });
    expect(board.cells).toHaveLength(28);
    expect(massCounts(board)).toEqual({ 2: 3, 4: 15, 6: 10 });
    expect(board.capacity).toBe(98);
  });
});

describe("every board", () => {
  it("is a connected graph with symmetric neighbours and critical mass = neighbours >= 2", () => {
    fc.assert(
      fc.property(specArbitrary, (spec) => {
        const board = generateBoard(spec);
        for (const cell of board.cells) {
          expect(cell.criticalMass).toBe(cell.neighbors.length);
          expect(cell.criticalMass).toBeGreaterThanOrEqual(2);
          expect(new Set(cell.neighbors).size).toBe(cell.neighbors.length);
          expect(cell.neighbors).not.toContain(cell.id);
          expect([...cell.neighbors].sort((a, b) => a - b)).toEqual(cell.neighbors);
          for (const neighbor of cell.neighbors) {
            expect(board.cells[neighbor]?.neighbors).toContain(cell.id);
          }
          expect(cell.x).toBeGreaterThan(0);
          expect(cell.y).toBeGreaterThan(0);
          expect(cell.x).toBeLessThan(board.width);
          expect(cell.y).toBeLessThan(board.height);
        }
        const seen = new Set([0]);
        const stack = [0];
        while (stack.length > 0) {
          for (const next of board.cells[stack.pop() as number]?.neighbors ?? []) {
            if (!seen.has(next)) {
              seen.add(next);
              stack.push(next);
            }
          }
        }
        expect(seen.size).toBe(board.cells.length);
      }),
      { numRuns: 200 }
    );
  });

  it("is generated the same way every time", () => {
    const spec: BoardSpec = { geometry: "triangle", side: 9 };
    expect(JSON.stringify(generateBoard(spec))).toBe(JSON.stringify(generateBoard({ ...spec })));
  });
});

describe("parseBoardSpec / boardKey", () => {
  it("accepts valid specs and rejects everything else", () => {
    expect(parseBoardSpec({ geometry: "square", width: 6, height: 7 })).toEqual({
      geometry: "square",
      width: 6,
      height: 7,
    });
    expect(parseBoardSpec({ geometry: "hexagon", side: 4, extra: 1 })).toEqual({
      geometry: "hexagon",
      side: 4,
    });
    expect(parseBoardSpec({ geometry: "square", width: 2, height: 6 })).toBeNull();
    expect(parseBoardSpec({ geometry: "hexagon", side: 4.5 })).toBeNull();
    expect(parseBoardSpec({ geometry: "triangle", side: 99 })).toBeNull();
    expect(parseBoardSpec({ geometry: "circle", side: 4 })).toBeNull();
    expect(parseBoardSpec(null)).toBeNull();
    expect(() => generateBoard({ geometry: "hexagon", side: 1 })).toThrow();
  });

  it("gives stable keys", () => {
    expect(boardKey({ geometry: "square", width: 5, height: 6 })).toBe("square-5x6");
    expect(boardKey({ geometry: "hexagon", side: 3 })).toBe("hexagon-3");
  });
});
