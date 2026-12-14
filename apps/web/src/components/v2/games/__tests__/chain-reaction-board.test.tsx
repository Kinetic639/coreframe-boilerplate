import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { generateBoard, type BoardSpec } from "@repo/games/chain-reaction";
import { ChainReactionBoard } from "../chain-reaction/board";

const labels = {
  board: "board",
  cell: (cell: { id: number }, orbs: number, owner: string | null) =>
    `cell ${cell.id}: ${orbs} ${owner ?? "-"}`,
};

function setup(spec: BoardSpec, playable: number[] = []) {
  const board = generateBoard(spec);
  const owners = board.cells.map(() => -1);
  const orbs = board.cells.map(() => 0);
  owners[0] = 1;
  orbs[0] = 2;
  const onPlay = vi.fn();
  render(
    <ChainReactionBoard
      spec={spec}
      owners={owners}
      orbs={orbs}
      turnSeat={0}
      playable={new Set(playable)}
      lastCell={0}
      ownerName={(seat) => `P${seat}`}
      labels={labels}
      onPlay={onPlay}
    />
  );
  return { board, onPlay };
}

describe("ChainReactionBoard", () => {
  it.each<BoardSpec>([
    { geometry: "square", width: 7, height: 7 },
    { geometry: "hexagon", side: 4 },
    { geometry: "triangle", side: 7 },
  ])("draws every cell of %o with its orbs", (spec) => {
    const { board } = setup(spec);
    expect(screen.getAllByRole("button")).toHaveLength(board.cells.length);
    expect(screen.getByRole("button", { name: "cell 0: 2 P1" })).toBeTruthy();
  });

  it("plays only playable cells, by click or Enter, with one tab stop", () => {
    const { onPlay } = setup({ geometry: "square", width: 4, height: 4 }, [5]);
    const buttons = screen.getAllByRole("button");
    expect(buttons.filter((b) => b.getAttribute("tabindex") === "0")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "cell 1: 0 -" }));
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "cell 5: 0 -" }));
    expect(onPlay).toHaveBeenCalledWith(5);
    fireEvent.keyDown(screen.getByRole("button", { name: "cell 5: 0 -" }), { key: "Enter" });
    expect(onPlay).toHaveBeenCalledTimes(2);
  });

  it("moves the focus with the arrow keys", () => {
    setup({ geometry: "square", width: 4, height: 4 });
    const first = screen.getByRole("button", { name: "cell 0: 2 P1" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("data-cell")).toBe("1");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("data-cell")).toBe("5");
  });
});
