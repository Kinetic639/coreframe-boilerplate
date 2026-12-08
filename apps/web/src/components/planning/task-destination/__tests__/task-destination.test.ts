import { beforeEach, describe, expect, it } from "vitest";
import type { KanbanBoardSummary } from "@/lib/types/kanban";
import {
  decodeDestination,
  destinationAudience,
  destinationToTaskInput,
  encodeDestination,
  readRememberedDestination,
  rememberDestination,
  usableDestination,
  type TaskDestination,
} from "../task-destination";

const board = (overrides: Partial<KanbanBoardSummary> = {}) =>
  ({
    id: "b1",
    title: "Wdrożenia",
    visibility: "private",
    branch_id: null,
    ...overrides,
  }) as KanbanBoardSummary;

const branchName = (id: string | null) => (id === "br1" ? "Gdańsk" : null);

describe("task destination", () => {
  beforeEach(() => window.localStorage.clear());

  it("round-trips through its string form", () => {
    const all: TaskDestination[] = [
      { kind: "inbox" },
      { kind: "list", scope: "branch" },
      { kind: "list", scope: "organization" },
      { kind: "board", boardId: "b1", columnId: null },
    ];
    for (const destination of all) {
      expect(decodeDestination(encodeDestination(destination))).toEqual(destination);
    }
    expect(decodeDestination("board:")).toBeNull();
    expect(decodeDestination("nonsense")).toBeNull();
  });

  it("maps each place to the task's fields", () => {
    expect(destinationToTaskInput({ kind: "inbox" }, "br1")).toEqual({
      branch_id: null,
      column_id: null,
      is_inbox: true,
    });
    expect(destinationToTaskInput({ kind: "list", scope: "branch" }, "br1")).toEqual({
      branch_id: "br1",
      column_id: null,
      is_inbox: false,
    });
    expect(destinationToTaskInput({ kind: "list", scope: "organization" }, "br1")).toEqual({
      branch_id: null,
      column_id: null,
      is_inbox: false,
    });
    expect(destinationToTaskInput({ kind: "board", boardId: "b1", columnId: "c1" }, "br1")).toEqual(
      { branch_id: null, column_id: "c1", is_inbox: false }
    );
  });

  it("drops a branch list without an active branch and a board that is gone", () => {
    expect(
      usableDestination({ kind: "list", scope: "branch" }, { activeBranchId: null, boards: [] })
    ).toBeNull();
    expect(
      usableDestination(
        { kind: "board", boardId: "gone", columnId: null },
        { activeBranchId: "br1", boards: [board()] }
      )
    ).toBeNull();
    // Boards not loaded yet: the board is kept until they are.
    expect(
      usableDestination(
        { kind: "board", boardId: "b1", columnId: null },
        { activeBranchId: "br1", boards: undefined }
      )
    ).not.toBeNull();
  });

  it("says who will see the task", () => {
    const context = { activeBranchName: "Gdańsk", branchName };
    expect(destinationAudience({ kind: "inbox" }, context)).toEqual({ key: "inbox" });
    expect(destinationAudience({ kind: "list", scope: "branch" }, context)).toEqual({
      key: "branch",
      branch: "Gdańsk",
    });
    expect(destinationAudience({ kind: "list", scope: "organization" }, context)).toEqual({
      key: "organization",
    });
    const onBoard = { kind: "board", boardId: "b1", columnId: null } as const;
    expect(destinationAudience(onBoard, { ...context, board: board() })).toEqual({
      key: "boardPrivate",
      board: "Wdrożenia",
    });
    expect(
      destinationAudience(onBoard, {
        ...context,
        board: board({ visibility: "branch", branch_id: "br1" }),
      })
    ).toEqual({ key: "boardBranch", board: "Wdrożenia", branch: "Gdańsk" });
    expect(
      destinationAudience(onBoard, { ...context, board: board({ visibility: "organization" }) })
    ).toEqual({ key: "boardOrganization", board: "Wdrożenia" });
  });

  it("remembers the last place per organization", () => {
    expect(readRememberedDestination("org1")).toBeNull();
    rememberDestination("org1", { kind: "list", scope: "organization" });
    expect(readRememberedDestination("org1")).toEqual({ kind: "list", scope: "organization" });
    expect(readRememberedDestination("org2")).toBeNull();
  });
});
