"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { PlanningTaskCreateDialog } from "@/app/[locale]/dashboard/planning/tasks/_components/planning-task-create-dialog";
import type { TaskDestination } from "@/components/planning/task-destination/task-destination";
import type { PlanningTaskDetail } from "@/server/services/planning-tasks.service";
import { planningRead } from "@/lib/planning/read";
import { useAppStoreV2 } from "@/lib/stores/v2/app-store";
import { useUserStoreV2 } from "@/lib/stores/v2/user-store";

/** What the full task form starts with, from wherever it was opened. */
export interface TaskCreateRequest {
  /** The place it was opened from (a board column); none: the last place used. */
  destination?: TaskDestination | null;
  /** "A card on a board": starts on a board. */
  preferBoard?: boolean;
  title?: string;
}

export const TASK_CREATE_CONTEXT_KEY = ["planning", "taskCreateContext"] as const;

/**
 * The task list's full "new task" form, for places that have not loaded the
 * people and priority labels themselves (the header's "+" menu, a board).
 * They are fetched once when the form first opens.
 */
export function TaskCreateLauncher({
  request,
  onClose,
  onCreated,
}: {
  request: TaskCreateRequest | null;
  onClose: () => void;
  onCreated: (task: PlanningTaskDetail) => void;
}) {
  const currentUserId = useUserStoreV2((s) => s.user?.id ?? "");
  const activeBranchId = useAppStoreV2((s) => s.activeBranchId);
  const accessibleBranches = useAppStoreV2((s) => s.accessibleBranches);
  const context = useQuery({
    queryKey: TASK_CREATE_CONTEXT_KEY,
    queryFn: async () => {
      const result = await planningRead("taskCreateContext");
      if (!result.success) throw new Error("error" in result ? result.error : "Failed to load");
      return result.data;
    },
    enabled: request !== null,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (request !== null && context.error) {
      toast.error(context.error.message);
      onClose();
    }
  }, [context.error, onClose, request]);

  if (request === null || !context.data) return null;

  return (
    <PlanningTaskCreateDialog
      open
      onOpenChange={(open) => !open && onClose()}
      members={context.data.members}
      branches={accessibleBranches.map((branch) => ({ id: branch.id, name: branch.name }))}
      activeBranchId={activeBranchId}
      currentUserId={currentUserId}
      canAssign={context.data.canAssign}
      priorityConfigs={context.data.priorityConfigs}
      initialTitle={request.title}
      initialDestination={request.destination}
      preferBoard={request.preferBoard}
      onCreated={(task) => {
        onClose();
        onCreated(task);
      }}
    />
  );
}
