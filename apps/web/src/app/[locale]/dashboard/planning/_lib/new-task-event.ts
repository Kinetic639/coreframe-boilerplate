import {
  PLANNING_TASKS_SOURCE_ID,
  TIMED_DEADLINE_MINUTES,
} from "@/lib/constants/planning-calendar";
import type { EventCategory } from "@/components/primitives/scheduler";
import type { CalendarEventDTO } from "@/lib/types/planning-calendar";

/** The new task's fields the calendar draws (what was sent, plus the saved number). */
export interface NewTaskFields {
  id: string;
  title: string;
  due_at?: string | null;
  due_date?: string | null;
  due_has_time?: boolean;
  priority?: string;
  assigned_to?: string | null;
  task_number?: string | null;
}

/**
 * A task that was just created, as the calendar draws it, so it appears at
 * once instead of after the next load. Mirrors the server's deadline rules
 * (a time: drawn at it; a day only: all day). Null without a deadline.
 */
export function newTaskCalendarEvent(
  task: NewTaskFields,
  source: { color?: string; category: EventCategory },
  optimistic: boolean
): CalendarEventDTO | null {
  if (!task.due_at && !task.due_date) return null;
  const common = {
    id: `planning_task:${task.id}`,
    title: task.title,
    color: source.color,
    category: source.category,
    calendarSourceId: PLANNING_TASKS_SOURCE_ID,
    sourceModule: "planning" as const,
    sourceType: "planning_task" as const,
    sourceId: task.id,
    displayMode: "deadline" as const,
  };
  const metadata = {
    status: "open",
    priority: task.priority ?? "normal",
    assignedTo: task.assigned_to ?? null,
    taskNumber: task.task_number ?? null,
    optimistic,
  };
  if (task.due_has_time && task.due_at) {
    const end = new Date(new Date(task.due_at).getTime() + TIMED_DEADLINE_MINUTES * 60_000);
    return {
      ...common,
      dueDate: task.due_date ?? undefined,
      startAt: task.due_at,
      endAt: end.toISOString(),
      allDay: false,
      metadata: { ...metadata, dueAt: task.due_at, dueHasTime: true },
    };
  }
  const day = task.due_date ?? (task.due_at ? task.due_at.slice(0, 10) : undefined);
  return { ...common, dueDate: day, allDay: true, metadata };
}
