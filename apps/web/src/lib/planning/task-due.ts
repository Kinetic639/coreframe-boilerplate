import type { CreateTaskInput } from "@/lib/validations/planning";

/**
 * The deadline fields a new task sends: the day as the person sees it, plus
 * the moment. Without a time the deadline is stored at noon of that day (like
 * the calendar's other date writes), so no time zone moves it to another day.
 */
export type TaskDueFields = Pick<CreateTaskInput, "due_at" | "due_date" | "due_has_time">;

export function taskDueFields(date: string, time: string | null): TaskDueFields {
  const [year, month, day] = date.split("-").map(Number);
  if (time) {
    const [hour, minute] = time.split(":").map(Number);
    return {
      due_at: new Date(year, month - 1, day, hour, minute).toISOString(),
      due_date: date,
      due_has_time: true,
    };
  }
  return {
    due_at: new Date(year, month - 1, day, 12, 0).toISOString(),
    due_date: date,
    due_has_time: false,
  };
}
