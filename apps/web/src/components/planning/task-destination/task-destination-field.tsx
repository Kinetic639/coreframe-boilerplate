"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Building2, Globe2, Inbox, KanbanSquare, Lock, Users } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useCopyTargetBoards,
  useCopyTargetColumns,
} from "@/components/planning/task-editor/copy-card-dialog";
import { columnName } from "@/components/planning/task-editor/task-labels";
import type { KanbanBoardSummary } from "@/lib/types/kanban";
import { cn } from "@/utils";
import {
  INBOX_DESTINATION,
  decodeDestination,
  destinationAudience,
  encodeDestination,
  readRememberedDestination,
  usableDestination,
  type TaskDestination,
} from "./task-destination";

interface BranchOption {
  id: string;
  name: string;
}

/**
 * The destination of a new task and what the field needs to show it. It
 * starts from `initial` (where the form was opened), else the place last used
 * in this browser, else the inbox, the only place nobody else sees.
 */
export function useTaskDestination({
  orgId,
  activeBranchId,
  initial,
  preferBoard = false,
}: {
  orgId: string | null;
  activeBranchId: string | null;
  initial?: TaskDestination | null;
  /** Opened as "a card on a board": a board, even if another place was used last. */
  preferBoard?: boolean;
}) {
  const [destination, setDestination] = useState<TaskDestination>(
    () =>
      usableDestination(initial ?? null, { activeBranchId, boards: undefined }) ??
      usableDestination(readRememberedDestination(orgId), { activeBranchId, boards: undefined }) ??
      INBOX_DESTINATION
  );
  const boards = useCopyTargetBoards(orgId ?? "", Boolean(orgId));
  const boardId = destination.kind === "board" ? destination.boardId : null;
  const columns = useCopyTargetColumns(orgId ?? "", boardId, destination.kind === "board");
  const settled = useRef(false);

  // Once the boards are known: a board that is gone falls back to the inbox,
  // and "a card on a board" starts on a board.
  useEffect(() => {
    if (settled.current || !boards.data) return;
    settled.current = true;
    setDestination((current) => {
      const usable = usableDestination(current, { activeBranchId, boards: boards.data });
      if (preferBoard && usable?.kind !== "board" && boards.data[0]) {
        return { kind: "board", boardId: boards.data[0].id, columnId: null };
      }
      return usable ?? INBOX_DESTINATION;
    });
  }, [activeBranchId, boards.data, preferBoard]);

  // A board starts on its first column (or keeps the one it was opened with).
  useEffect(() => {
    const list = columns.data ?? [];
    if (!list.length) return;
    setDestination((current) =>
      current.kind === "board" && !list.some((column) => column.id === current.columnId)
        ? { ...current, columnId: list[0].id }
        : current
    );
  }, [columns.data]);

  const board =
    destination.kind === "board"
      ? (boards.data?.find((candidate) => candidate.id === destination.boardId) ?? null)
      : null;

  return { destination, setDestination, boards, columns, board };
}

type DestinationState = ReturnType<typeof useTaskDestination>;

const BOARD_ICON = { private: Lock, branch: Users, organization: Globe2 } as const;

/** "Dodaj do": one choice for where the task goes and so who sees it. */
export function TaskDestinationField({
  state,
  branches,
  activeBranchId,
  disabled,
  error,
  compact = false,
}: {
  state: DestinationState;
  branches: BranchOption[];
  activeBranchId: string | null;
  disabled?: boolean;
  error?: string | null;
  /** The calendar's quick window: label beside the field, smaller controls. */
  compact?: boolean;
}) {
  const t = useTranslations("modules.planning.tasks.destination");
  const tPlanning = useTranslations("modules.planning");
  const { destination, setDestination, boards, columns } = state;
  const activeBranch = branches.find((branch) => branch.id === activeBranchId) ?? null;
  const boardList: KanbanBoardSummary[] = boards.data ?? [];
  const height = compact ? "h-9" : "h-10";

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="task-destination">{t("label")}</Label>
      <div className={cn("grid gap-2", destination.kind === "board" && "sm:grid-cols-2")}>
        <Select
          value={encodeDestination(destination)}
          onValueChange={(value) => {
            const next = decodeDestination(value);
            if (next) setDestination(next);
          }}
          disabled={disabled}
        >
          <SelectTrigger id="task-destination" className={height}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>{t("groupMe")}</SelectLabel>
              <SelectItem value="inbox">
                <span className="flex items-center gap-2">
                  <Inbox className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {t("inbox")}
                </span>
              </SelectItem>
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>{t("groupList")}</SelectLabel>
              {activeBranch ? (
                <SelectItem value="list:branch">
                  <span className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    {t("listBranch", { branch: activeBranch.name })}
                  </span>
                </SelectItem>
              ) : null}
              <SelectItem value="list:organization">
                <span className="flex items-center gap-2">
                  <Globe2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {t("listOrganization")}
                </span>
              </SelectItem>
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>{t("groupBoards")}</SelectLabel>
              {boards.isLoading ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("loadingBoards")}</p>
              ) : boardList.length === 0 ? (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("noBoards")}</p>
              ) : (
                boardList.map((board) => {
                  const Icon = BOARD_ICON[board.visibility] ?? KanbanSquare;
                  return (
                    <SelectItem key={board.id} value={`board:${board.id}`}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{board.title}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t(`boardVisibility.${board.visibility}`)}
                        </span>
                      </span>
                    </SelectItem>
                  );
                })
              )}
            </SelectGroup>
          </SelectContent>
        </Select>
        {destination.kind === "board" ? (
          <Select
            value={destination.columnId ?? ""}
            onValueChange={(columnId) => setDestination({ ...destination, columnId })}
            disabled={disabled || columns.isLoading}
          >
            <SelectTrigger className={height} aria-label={t("column")}>
              <SelectValue placeholder={columns.isLoading ? t("loadingColumns") : t("column")} />
            </SelectTrigger>
            <SelectContent>
              {(columns.data ?? []).map((column) => (
                <SelectItem key={column.id} value={column.id}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: column.color ?? "#64748b" }}
                    />
                    <span className="truncate">{columnName(tPlanning, column)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      <TaskAudienceLine state={state} branches={branches} activeBranchId={activeBranchId} />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

/** "Widzą: …": who will see the task where it is going. */
export function TaskAudienceLine({
  state,
  branches,
  activeBranchId,
}: {
  state: Pick<DestinationState, "destination" | "board">;
  branches: BranchOption[];
  activeBranchId: string | null;
}) {
  const t = useTranslations("modules.planning.tasks.destination");
  const audience = useMemo(
    () =>
      destinationAudience(state.destination, {
        activeBranchName: branches.find((branch) => branch.id === activeBranchId)?.name ?? null,
        board: state.board,
        branchName: (branchId) => branches.find((branch) => branch.id === branchId)?.name ?? null,
      }),
    [activeBranchId, branches, state.board, state.destination]
  );
  if (!audience) return null;
  const { key, ...values } = audience;
  const wide = key === "organization" || key === "boardOrganization";
  const Icon = key === "inbox" || key === "boardPrivate" ? Lock : wide ? Globe2 : Users;
  return (
    <p
      data-testid="task-audience"
      className={cn(
        "flex items-start gap-1.5 text-xs",
        wide ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
      )}
    >
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{t(`audience.${key}`, values)}</span>
    </p>
  );
}

/** Shown when the task goes to the author's inbox but is assigned to someone else. */
export function InboxAssigneeWarning({ assigneeName }: { assigneeName: string }) {
  const t = useTranslations("modules.planning.tasks.destination");
  return (
    <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{t("inboxAssigneeWarning", { name: assigneeName })}</span>
    </p>
  );
}
