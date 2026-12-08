import type { KanbanBoardSummary } from "@/lib/types/kanban";
import type { CreateTaskInput } from "@/lib/validations/planning";

/**
 * Where a new task goes, which is also who sees it: the author's inbox (only
 * them), the task list of the active branch or of the whole organization, or
 * a board column (the board's own visibility).
 */
export type TaskDestination =
  | { kind: "inbox" }
  | { kind: "list"; scope: "branch" | "organization" }
  | { kind: "board"; boardId: string; columnId: string | null };

export const INBOX_DESTINATION: TaskDestination = { kind: "inbox" };

/** One string per destination, for a select's value and for remembering it. */
export function encodeDestination(destination: TaskDestination): string {
  switch (destination.kind) {
    case "inbox":
      return "inbox";
    case "list":
      return `list:${destination.scope}`;
    case "board":
      return `board:${destination.boardId}`;
  }
}

export function decodeDestination(value: string | null | undefined): TaskDestination | null {
  if (!value) return null;
  if (value === "inbox") return INBOX_DESTINATION;
  if (value === "list:branch") return { kind: "list", scope: "branch" };
  if (value === "list:organization") return { kind: "list", scope: "organization" };
  if (value.startsWith("board:") && value.length > 6) {
    return { kind: "board", boardId: value.slice(6), columnId: null };
  }
  return null;
}

/**
 * A destination that can be used now: a branch list needs an active branch,
 * a board must be one the person can add to (once the boards are known).
 */
export function usableDestination(
  destination: TaskDestination | null,
  options: { activeBranchId: string | null; boards: KanbanBoardSummary[] | undefined }
): TaskDestination | null {
  if (!destination) return null;
  if (destination.kind === "list" && destination.scope === "branch" && !options.activeBranchId) {
    return null;
  }
  if (
    destination.kind === "board" &&
    options.boards &&
    !options.boards.some((board) => board.id === destination.boardId)
  ) {
    return null;
  }
  return destination;
}

/** The task fields that place it. */
export function destinationToTaskInput(
  destination: TaskDestination,
  activeBranchId: string | null
): Pick<CreateTaskInput, "branch_id" | "column_id" | "is_inbox"> {
  switch (destination.kind) {
    case "inbox":
      return { branch_id: null, column_id: null, is_inbox: true };
    case "list":
      return {
        branch_id: destination.scope === "branch" ? activeBranchId : null,
        column_id: null,
        is_inbox: false,
      };
    case "board":
      // The board decides who sees its cards; the card itself has no branch.
      return { branch_id: null, column_id: destination.columnId, is_inbox: false };
  }
}

/** Who sees a task in this destination (the keys under tasks.destination.audience). */
export type TaskAudience =
  | { key: "inbox" }
  | { key: "branch"; branch: string }
  | { key: "organization" }
  | { key: "boardPrivate"; board: string }
  | { key: "boardBranch"; board: string; branch: string }
  | { key: "boardOrganization"; board: string };

export function destinationAudience(
  destination: TaskDestination,
  context: {
    activeBranchName: string | null;
    board?: Pick<KanbanBoardSummary, "title" | "visibility" | "branch_id"> | null;
    branchName: (branchId: string | null) => string | null;
  }
): TaskAudience | null {
  if (destination.kind === "inbox") return { key: "inbox" };
  if (destination.kind === "list") {
    return destination.scope === "branch"
      ? { key: "branch", branch: context.activeBranchName ?? "" }
      : { key: "organization" };
  }
  const board = context.board;
  if (!board) return null;
  if (board.visibility === "organization") {
    return { key: "boardOrganization", board: board.title };
  }
  if (board.visibility === "branch") {
    return {
      key: "boardBranch",
      board: board.title,
      branch: context.branchName(board.branch_id) ?? "",
    };
  }
  return { key: "boardPrivate", board: board.title };
}

/** Remembered per organization in this browser (the last place a task was added to). */
const storageKey = (orgId: string) => `ambra:task-destination:${orgId}`;

export function readRememberedDestination(orgId: string | null): TaskDestination | null {
  if (!orgId || typeof window === "undefined") return null;
  try {
    return decodeDestination(window.localStorage.getItem(storageKey(orgId)));
  } catch {
    return null;
  }
}

export function rememberDestination(orgId: string | null, destination: TaskDestination) {
  if (!orgId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(orgId), encodeDestination(destination));
  } catch {
    // Private mode or a full storage: the next form starts from the inbox.
  }
}
