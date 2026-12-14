"use client";

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  generateBoard,
  type BoardCell,
  type BoardSpec,
  type ReplayFlight,
} from "@repo/games/chain-reaction";
import { NEUTRAL_COLOR, seatColor } from "@/lib/games/colors";

const SQRT3 = Math.sqrt(3);
const HEX_RADIUS = 1 / SQRT3;
const ORB_RADIUS = 0.13;
const PAD = 0.12;

/** Where 1–4 orbs sit inside a cell (offsets from its centre, in cell widths) */
const ORB_LAYOUT: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [],
  [[0, 0]],
  [
    [-0.13, 0],
    [0.13, 0],
  ],
  [
    [0, -0.12],
    [-0.13, 0.1],
    [0.13, 0.1],
  ],
  [
    [-0.13, -0.12],
    [0.13, -0.12],
    [-0.13, 0.12],
    [0.13, 0.12],
  ],
];

export interface BoardLabels {
  /** "Pole 3, 4: 2 kulki gracza Anna" */
  cell: (cell: BoardCell, orbs: number, owner: string | null) => string;
  board: string;
}

export interface ChainReactionBoardProps {
  spec: BoardSpec;
  owners: readonly number[];
  orbs: readonly number[];
  /** Seat whose turn it is (frame colour); null when finished */
  turnSeat: number | null;
  /** Cells I may play now; empty when it is not my turn */
  playable: ReadonlySet<number>;
  exploding?: readonly number[];
  /** The last placed orb (a small marker) */
  lastCell?: number | null;
  /** Orbs in the air, drawn moving from their cell to the neighbour */
  flights?: readonly ReplayFlight[];
  flightSeat?: number | null;
  flightMs?: number;
  /** Cells that just got orbs: their orbs pop in */
  landed?: readonly number[];
  /** Animation step; a new step replays the pop */
  step?: number;
  ownerName: (seat: number) => string;
  labels: BoardLabels;
  onPlay: (cell: number) => void;
}

function hexPoints(cell: BoardCell, scale: number): string {
  const r = HEX_RADIUS * scale;
  return Array.from({ length: 6 }, (_, k) => {
    const angle = ((-90 + 60 * k) * Math.PI) / 180;
    return `${(cell.x + r * Math.cos(angle)).toFixed(4)},${(cell.y + r * Math.sin(angle)).toFixed(4)}`;
  }).join(" ");
}

/** The closest cell from `from` in an arrow's direction */
function stepTo(cells: BoardCell[], from: BoardCell, dx: number, dy: number): BoardCell | null {
  let best: BoardCell | null = null;
  let bestScore = Infinity;
  for (const cell of cells) {
    const vx = cell.x - from.x;
    const vy = cell.y - from.y;
    const along = vx * dx + vy * dy;
    if (along <= 0.2) continue;
    const across = Math.abs(vx * dy - vy * dx);
    if (across > along * 1.2) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = cell;
    }
  }
  return best;
}

const canAnimate = (element: Element | null): element is SVGElement =>
  typeof (element as SVGElement | null)?.animate === "function";

/** One orb flying from a bursting cell to a neighbour */
function FlyingOrb({
  from,
  to,
  color,
  durationMs,
}: {
  from: BoardCell;
  to: BoardCell;
  color: string;
  durationMs: number;
}) {
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!canAnimate(element)) return;
    // SVG user units: one unit is one cell width
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const animation = element.animate(
      [
        { transform: "translate(0px, 0px) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.55}px) scale(1.15)`, opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(1)`, opacity: 1 },
      ],
      { duration: durationMs, easing: "cubic-bezier(0.3, 0, 0.2, 1)", fill: "forwards" }
    );
    return () => animation.cancel();
  }, [durationMs, from.x, from.y, to.x, to.y]);
  return (
    <g ref={ref} style={{ transformBox: "view-box", transformOrigin: `${from.x}px ${from.y}px` }}>
      <circle cx={from.x} cy={from.y} r={ORB_RADIUS} fill={color} />
      <circle
        cx={from.x - 0.04}
        cy={from.y - 0.04}
        r={ORB_RADIUS * 0.35}
        fill="#ffffff"
        fillOpacity={0.45}
      />
    </g>
  );
}

/** The orbs of a cell; they pop in when the cell just got one */
function CellOrbs({
  cell,
  count,
  color,
  pop,
  step,
}: {
  cell: BoardCell;
  count: number;
  color: string;
  pop: boolean;
  step: number;
}) {
  const ref = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!pop || !canAnimate(element)) return;
    const animation = element.animate(
      [{ transform: "scale(0.7)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }],
      { duration: 180, easing: "ease-out" }
    );
    return () => animation.cancel();
  }, [pop, step]);
  const layout = ORB_LAYOUT[Math.min(count, 4)] ?? [];
  return (
    <g ref={ref} style={{ transformBox: "view-box", transformOrigin: `${cell.x}px ${cell.y}px` }}>
      {layout.map(([dx, dy], index) => (
        <g key={index}>
          <circle cx={cell.x + dx} cy={cell.y + dy} r={ORB_RADIUS} fill={color} />
          <circle
            cx={cell.x + dx - 0.04}
            cy={cell.y + dy - 0.04}
            r={ORB_RADIUS * 0.35}
            fill="#ffffff"
            fillOpacity={0.45}
          />
        </g>
      ))}
    </g>
  );
}

/**
 * The Chain Reaction board as SVG, for every geometry: squares or hexagons
 * from the engine's topology, orbs in the owner's colour, cells about to
 * burst ringed, the last orb marked, bursting cells flashed. Cells are
 * buttons with arrow-key navigation (one tab stop for the whole board).
 */
export function ChainReactionBoard({
  spec,
  owners,
  orbs,
  turnSeat,
  playable,
  exploding = [],
  lastCell = null,
  flights = [],
  flightSeat = null,
  flightMs = 0,
  landed = [],
  step = 0,
  ownerName,
  labels,
  onPlay,
}: ChainReactionBoardProps) {
  const board = useMemo(() => generateBoard(spec), [spec]);
  const square = spec.geometry === "square";
  const [focusId, setFocusId] = useState(0);
  const burst = useMemo(() => new Set(exploding), [exploding]);
  const popped = useMemo(() => new Set(landed), [landed]);
  const frame = turnSeat === null ? NEUTRAL_COLOR : seatColor(turnSeat);

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, cell: BoardCell) => {
    const dirs: Record<string, [number, number]> = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowDown: [0, 1],
      ArrowUp: [0, -1],
    };
    const dir = dirs[event.key];
    if (dir) {
      event.preventDefault();
      const next = stepTo(board.cells, cell, dir[0], dir[1]);
      if (next) {
        setFocusId(next.id);
        const svg = event.currentTarget.ownerSVGElement;
        svg?.querySelector<SVGGElement>(`[data-cell="${next.id}"]`)?.focus();
      }
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && playable.has(cell.id)) {
      event.preventDefault();
      onPlay(cell.id);
    }
  };

  return (
    <svg
      role="group"
      aria-label={labels.board}
      viewBox={`${-PAD} ${-PAD} ${board.width + PAD * 2} ${board.height + PAD * 2}`}
      className="block size-full select-none"
      style={{ touchAction: "manipulation" }}
      data-testid="chain-reaction-board"
    >
      <rect
        x={-PAD / 2}
        y={-PAD / 2}
        width={board.width + PAD}
        height={board.height + PAD}
        rx={0.18}
        fill={frame}
        fillOpacity={0.1}
        stroke={frame}
        strokeWidth={0.05}
        className="transition-[stroke,fill] duration-300"
      />
      {board.cells.map((cell) => {
        const count = orbs[cell.id] ?? 0;
        const owner = owners[cell.id] ?? -1;
        const color = owner === -2 ? NEUTRAL_COLOR : seatColor(owner);
        const canPlay = playable.has(cell.id);
        const critical = count > 0 && count === cell.criticalMass - 1;
        const ownerLabel = count > 0 ? (owner === -2 ? null : ownerName(owner)) : null;
        return (
          <g
            key={cell.id}
            data-cell={cell.id}
            role="button"
            tabIndex={focusId === cell.id ? 0 : -1}
            aria-disabled={!canPlay}
            aria-label={labels.cell(cell, count, ownerLabel)}
            onFocus={() => setFocusId(cell.id)}
            onClick={() => canPlay && onPlay(cell.id)}
            onKeyDown={(event) => onKeyDown(event, cell)}
            className={canPlay ? "cursor-pointer outline-none" : "outline-none"}
          >
            {square ? (
              <rect
                x={cell.x - 0.46}
                y={cell.y - 0.46}
                width={0.92}
                height={0.92}
                rx={0.12}
                className="fill-background stroke-border transition-colors [g:focus-visible>&]:stroke-foreground [g:hover>&]:fill-muted"
                strokeWidth={0.03}
              />
            ) : (
              <polygon
                points={hexPoints(cell, 0.94)}
                className="fill-background stroke-border transition-colors [g:focus-visible>&]:stroke-foreground [g:hover>&]:fill-muted"
                strokeWidth={0.03}
              />
            )}
            {critical ? (
              square ? (
                <rect
                  x={cell.x - 0.42}
                  y={cell.y - 0.42}
                  width={0.84}
                  height={0.84}
                  rx={0.1}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={0.05}
                  strokeOpacity={0.8}
                />
              ) : (
                <polygon
                  points={hexPoints(cell, 0.84)}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={0.05}
                  strokeOpacity={0.8}
                />
              )
            ) : null}
            {burst.has(cell.id) ? (
              <circle
                cx={cell.x}
                cy={cell.y}
                r={0.42}
                fill={flightSeat === null ? color : seatColor(flightSeat)}
                fillOpacity={0.35}
                className="motion-safe:animate-ping"
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
              />
            ) : null}
            <CellOrbs
              cell={cell}
              count={count}
              color={color}
              pop={popped.has(cell.id)}
              step={step}
            />
            {count > 4 ? (
              <text
                x={cell.x}
                y={cell.y + 0.36}
                textAnchor="middle"
                fontSize={0.2}
                fontWeight={700}
                className="fill-foreground"
              >
                {count}
              </text>
            ) : null}
            {lastCell === cell.id ? (
              <circle
                cx={cell.x + (square ? 0.32 : 0.24)}
                cy={cell.y - (square ? 0.32 : 0.3)}
                r={0.05}
                className="fill-foreground"
              />
            ) : null}
          </g>
        );
      })}
      {flights.length > 0 && flightSeat !== null ? (
        <g pointerEvents="none" aria-hidden data-testid="orb-flights">
          {flights.map((flight, index) => {
            const from = board.cells[flight.from];
            const to = board.cells[flight.to];
            if (!from || !to) return null;
            return (
              <FlyingOrb
                key={`${step}-${index}`}
                from={from}
                to={to}
                color={seatColor(flightSeat)}
                durationMs={flightMs}
              />
            );
          })}
        </g>
      ) : null}
    </svg>
  );
}
