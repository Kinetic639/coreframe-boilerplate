"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TASK_PRIORITIES } from "@/lib/validations/planning";
import type { CreateTaskInput } from "@/lib/validations/planning";
import { taskDueFields } from "@/lib/planning/task-due";

export interface QuickTaskDraft {
  /** The day (and, unless allDay, the time) that was clicked. */
  start: Date;
  allDay: boolean;
}

interface Member {
  user_id: string;
  name: string | null;
  email: string | null;
}

type Priority = (typeof TASK_PRIORITIES)[number];

/** What a task created from the calendar sends (shared with the full task form). */
export const quickTaskDueFields = taskDueFields;

interface CalendarQuickTaskDialogProps {
  draft: QuickTaskDraft | null;
  members: Member[];
  currentUserId: string;
  canAssign: boolean;
  /** Shown when native calendars exist: switches to creating a calendar event instead. */
  canCreateEvent: boolean;
  isSaving: boolean;
  onClose: () => void;
  onSwitchToEvent: (draft: QuickTaskDraft) => void;
  onCreate: (input: CreateTaskInput) => void;
  /** Opens the full task form with what was typed here; nothing is saved yet. */
  onMoreOptions: (prefill: QuickTaskPrefill) => void;
}

/** What the quick window hands to the full task form. */
export interface QuickTaskPrefill {
  title: string;
  date: string;
  time: string | null;
  assignee: string | null;
  priority: Priority;
}

/**
 * Creating a task straight from a day or a time slot in the calendar: a title,
 * the day (and time), who does it and the priority. "More options" opens the
 * same full form as the task list, filled in with what was typed here.
 */
export function CalendarQuickTaskDialog({
  draft,
  members,
  currentUserId,
  canAssign,
  canCreateEvent,
  isSaving,
  onClose,
  onSwitchToEvent,
  onCreate,
  onMoreOptions,
}: CalendarQuickTaskDialogProps) {
  const t = useTranslations("modules.planning.calendar");
  const tTasks = useTranslations("modules.planning.tasks");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [hasTime, setHasTime] = useState(false);
  const [time, setTime] = useState("09:00");
  const [assignee, setAssignee] = useState<string>(currentUserId);
  const [priority, setPriority] = useState<Priority>("normal");

  useEffect(() => {
    if (!draft) return;
    setTitle("");
    setDate(format(draft.start, "yyyy-MM-dd"));
    setHasTime(!draft.allDay);
    setTime(draft.allDay ? "09:00" : format(draft.start, "HH:mm"));
    setAssignee(currentUserId);
    setPriority("normal");
  }, [draft, currentUserId]);

  const canSubmit = Boolean(title.trim() && date) && !isSaving;

  const submit = () => {
    if (!canSubmit) return;
    onCreate({
      title: title.trim(),
      priority,
      assigned_to: assignee === "none" ? null : assignee,
      ...quickTaskDueFields(date, hasTime ? time : null),
    });
  };

  const people = canAssign ? members : members.filter((m) => m.user_id === currentUserId);

  return (
    <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="sr-only">{t("newTask")}</DialogTitle>
          <Tabs
            value="task"
            onValueChange={(value) => value === "event" && draft && onSwitchToEvent(draft)}
          >
            <TabsList>
              <TabsTrigger value="task">{t("kindTask")}</TabsTrigger>
              {canCreateEvent && <TabsTrigger value="event">{t("kindEvent")}</TabsTrigger>}
            </TabsList>
          </Tabs>
        </DialogHeader>

        <form
          className="grid gap-4 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="quick-task-title">{tTasks("title")}</Label>
            <Input
              id="quick-task-title"
              autoFocus
              value={title}
              maxLength={500}
              placeholder={tTasks("titlePlaceholder")}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="grid gap-2">
              <Label htmlFor="quick-task-date">{tTasks("dueDate")}</Label>
              <Input
                id="quick-task-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            {hasTime ? (
              <div className="grid gap-2">
                <Label htmlFor="quick-task-time">{t("time")}</Label>
                <Input
                  id="quick-task-time"
                  type="time"
                  value={time}
                  onChange={(event) => setTime(event.target.value)}
                />
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Switch id="quick-task-has-time" checked={hasTime} onCheckedChange={setHasTime} />
            <Label htmlFor="quick-task-has-time" className="font-normal">
              {t("atTime")}
            </Label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="quick-task-assignee">{tTasks("assignee")}</Label>
              <Select value={assignee} onValueChange={setAssignee}>
                <SelectTrigger id="quick-task-assignee">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{tTasks("unassigned")}</SelectItem>
                  {people.map((member) => (
                    <SelectItem key={member.user_id} value={member.user_id}>
                      {member.name ?? member.email ?? member.user_id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="quick-task-priority">{tTasks("priority")}</Label>
              <Select value={priority} onValueChange={(value) => setPriority(value as Priority)}>
                <SelectTrigger id="quick-task-priority">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_PRIORITIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {tTasks(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              disabled={isSaving}
              onClick={() =>
                onMoreOptions({
                  title: title.trim(),
                  date,
                  time: date && hasTime ? time : null,
                  assignee: assignee === "none" ? null : assignee,
                  priority,
                })
              }
            >
              {t("moreOptions")}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                {isSaving ? t("saving") : t("createTask")}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
