/**
 * Board geometry for Chain Reaction. A board is a graph: cells, their
 * neighbours and a critical mass equal to the number of neighbours. The rules
 * only ever see the graph, so one engine plays every geometry.
 *
 * Boards are generated from their spec (never stored with a game) and are the
 * same every time: cell ids go row by row, top to bottom, left to right.
 */

export type BoardGeometry = "square" | "hexagon" | "triangle";

export type BoardSpec =
  | { geometry: "square"; width: number; height: number }
  /** A large hexagon of small hexagons, `side` cells along each edge */
  | { geometry: "hexagon"; side: number }
  /** A triangle of small hexagons, `side` cells along each edge */
  | { geometry: "triangle"; side: number };

export interface BoardCell {
  id: number;
  /** Row from the top and position in that row (for labels and keyboard) */
  row: number;
  col: number;
  /** Centre for drawing, in units of one cell's width (see Board.width/height) */
  x: number;
  y: number;
  /** Neighbour ids, ascending */
  neighbors: number[];
  /** Orbs at which the cell explodes = number of neighbours */
  criticalMass: number;
}

export interface Board {
  spec: BoardSpec;
  cells: BoardCell[];
  /** Orbs the board holds without any explosion: sum of (critical mass - 1) */
  capacity: number;
  /** Drawing area that holds every cell, in the same units as BoardCell.x/y */
  width: number;
  height: number;
}

/** Sizes the engine accepts (the catalog offers fewer) */
export const BOARD_LIMITS = {
  square: { min: 3, max: 12 },
  hexagon: { min: 2, max: 7 },
  triangle: { min: 3, max: 14 },
} as const;

const SQRT3 = Math.sqrt(3);
/** Pointy-top hexagon one unit wide: centre to corner */
const HEX_RADIUS = 1 / SQRT3;

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Checks a spec coming from outside (client, database); null when invalid */
export function parseBoardSpec(input: unknown): BoardSpec | null {
  if (typeof input !== "object" || input === null) return null;
  const spec = input as Record<string, unknown>;
  if (spec.geometry === "square") {
    const { min, max } = BOARD_LIMITS.square;
    return isWhole(spec.width, min, max) && isWhole(spec.height, min, max)
      ? { geometry: "square", width: spec.width, height: spec.height }
      : null;
  }
  if (spec.geometry === "hexagon" || spec.geometry === "triangle") {
    const { min, max } = BOARD_LIMITS[spec.geometry];
    return isWhole(spec.side, min, max) ? { geometry: spec.geometry, side: spec.side } : null;
  }
  return null;
}

/** Short stable key, e.g. "square-6x6", "hexagon-4" */
export function boardKey(spec: BoardSpec): string {
  return spec.geometry === "square"
    ? `square-${spec.width}x${spec.height}`
    : `${spec.geometry}-${spec.side}`;
}

const cache = new Map<string, Board>();

/** The board for a spec (memoized; treat the result as read-only) */
export function generateBoard(spec: BoardSpec): Board {
  const key = boardKey(spec);
  const cached = cache.get(key);
  if (cached) return cached;
  if (!parseBoardSpec(spec)) throw new Error(`Invalid board spec: ${JSON.stringify(spec)}`);
  const board =
    spec.geometry === "square" ? squareBoard(spec.width, spec.height, spec) : hexBoard(spec);
  cache.set(key, board);
  return board;
}

function squareBoard(width: number, height: number, spec: BoardSpec): Board {
  const id = (col: number, row: number) => row * width + col;
  const cells: BoardCell[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const neighbors: number[] = [];
      if (row > 0) neighbors.push(id(col, row - 1));
      if (col > 0) neighbors.push(id(col - 1, row));
      if (col < width - 1) neighbors.push(id(col + 1, row));
      if (row < height - 1) neighbors.push(id(col, row + 1));
      cells.push({
        id: id(col, row),
        row,
        col,
        x: col + 0.5,
        y: row + 0.5,
        neighbors,
        criticalMass: neighbors.length,
      });
    }
  }
  return finish(spec, cells, width, height);
}

/** Axial directions of a hexagon's six neighbours */
const HEX_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

function hexBoard(spec: Extract<BoardSpec, { side: number }>): Board {
  // Axial coordinates (q, r), row by row (r), left to right (q)
  const coords: Array<[number, number]> = [];
  if (spec.geometry === "hexagon") {
    const radius = spec.side - 1;
    for (let r = -radius; r <= radius; r++) {
      for (let q = Math.max(-radius, -r - radius); q <= Math.min(radius, -r + radius); q++) {
        coords.push([q, r]);
      }
    }
  } else {
    for (let r = 0; r < spec.side; r++) {
      for (let q = 0; q < spec.side - r; q++) coords.push([q, r]);
    }
  }

  const index = new Map(coords.map(([q, r], i) => [`${q},${r}`, i]));
  const firstRow = coords[0]?.[1] ?? 0;
  const rowStart = new Map<number, number>();
  coords.forEach(([q, r]) => {
    if (!rowStart.has(r)) rowStart.set(r, q);
  });

  const raw = coords.map(([q, r], id) => {
    const neighbors = HEX_DIRECTIONS.map(([dq, dr]) => index.get(`${q + dq},${r + dr}`))
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b);
    return {
      id,
      row: r - firstRow,
      col: q - (rowStart.get(r) ?? 0),
      x: q + r / 2,
      y: (r * 3 * HEX_RADIUS) / 2,
      neighbors,
      criticalMass: neighbors.length,
    };
  });

  // Shift so the drawing starts at (0, 0) with a whole hexagon around each centre
  const minX = Math.min(...raw.map((c) => c.x)) - 0.5;
  const maxX = Math.max(...raw.map((c) => c.x)) + 0.5;
  const minY = Math.min(...raw.map((c) => c.y)) - HEX_RADIUS;
  const maxY = Math.max(...raw.map((c) => c.y)) + HEX_RADIUS;
  const cells = raw.map((c) => ({ ...c, x: round(c.x - minX), y: round(c.y - minY) }));
  return finish(spec, cells, round(maxX - minX), round(maxY - minY));
}

function finish(spec: BoardSpec, cells: BoardCell[], width: number, height: number): Board {
  const capacity = cells.reduce((sum, cell) => sum + cell.criticalMass - 1, 0);
  return { spec, cells, capacity, width, height };
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;
