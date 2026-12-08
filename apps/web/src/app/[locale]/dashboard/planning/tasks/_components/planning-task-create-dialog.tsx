"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PlanningTaskDetail } from "@/server/services/planning-tasks.service";
import type { PlanningPriorityBadgeConfig } from "@/components/planning/planning-task-priority-badge";
import type { TaskPriority } from "@/lib/validations/planning";
import type { TaskDueFields } from "@/lib/planning/task-due";
import { PlanningTaskCreateForm, type Placement } from "./planning-task-create-form";

interface Member {
  user_id: string;
  name: string | null;
  email: string | null;
}

interface BranchOption {
  id: string;
  name: string;
}

interface PlanningTaskCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: Member[];
  branches: BranchOption[];
  activeBranchId: string | null;
  currentUserId: string;
  canAssign: boolean;
  onCreated: (task: PlanningTaskDetail, due: TaskDueFields) => void;
  priorityConfigs: Record<string, PlanningPriorityBadgeConfig> | null;
  initialDueAt?: string;
  initialDueTime?: string | null;
  initialTitle?: string;
  initialAssignee?: string | null;
  initialPriority?: TaskPriority;
  initialPlacement?: Placement;
  initialBoardId?: string | null;
  initialColumnId?: string | null;
}

export function PlanningTaskCreateDialog({
  open,
  onOpenChange,
  members,
  branches,
  activeBranchId,
  currentUserId,
  canAssign,
  onCreated,
  priorityConfigs,
  initialDueAt,
  initialDueTime,
  initialTitle,
  initialAssignee,
  initialPriority,
  initialPlacement,
  initialBoardId,
  initialColumnId,
}: PlanningTaskCreateDialogProps) {
  const t = useTranslations("modules.planning.tasks");
  const [submitting, setSubmitting] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        if (!next) onOpenChange(false);
      }}
    >
      {/* Full screen on a phone (fields scroll, buttons stay at the bottom); a window elsewhere. */}
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:h-auto sm:max-h-[90dvh] sm:max-w-[560px] sm:rounded-lg sm:border">
        <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12 text-left sm:px-6">
          <DialogTitle>{t("createTask")}</DialogTitle>
        </DialogHeader>

        <PlanningTaskCreateForm
          members={members}
          branches={branches}
          activeBranchId={activeBranchId}
          currentUserId={currentUserId}
          canAssign={canAssign}
          priorityConfigs={priorityConfigs}
          initialDueAt={initialDueAt}
          initialDueTime={initialDueTime}
          initialTitle={initialTitle}
          initialAssignee={initialAssignee}
          initialPriority={initialPriority}
          initialPlacement={initialPlacement}
          initialBoardId={initialBoardId}
          initialColumnId={initialColumnId}
          onSubmittingChange={setSubmitting}
          onCancel={() => {
            if (!submitting) onOpenChange(false);
          }}
          onCreated={(task, due) => {
            onOpenChange(false);
            onCreated(task, due);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
