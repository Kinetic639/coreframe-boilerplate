import { format, isSameDay, subMilliseconds, type Locale } from "date-fns";
import type { ResourceConflict } from "@/lib/types/planning-resources";

/**
 * When a conflicting booking takes place, in the viewer's zone: "12 gru" for
 * an all-day one, "12 gru 08:00–10:30" for a timed one on one day.
 */
export function formatConflictTime(conflict: ResourceConflict, locale?: Locale): string {
  const start = new Date(conflict.startsAt);
  // The end is exclusive: an all-day booking ends at midnight after its last day.
  const end = new Date(conflict.endsAt);
  const options = locale ? { locale } : undefined;
  if (conflict.allDay) {
    const lastDay = subMilliseconds(end, 1);
    return isSameDay(start, lastDay)
      ? format(start, "d MMM", options)
      : `${format(start, "d MMM", options)}–${format(lastDay, "d MMM", options)}`;
  }
  if (isSameDay(start, end)) {
    return `${format(start, "d MMM HH:mm", options)}–${format(end, "HH:mm", options)}`;
  }
  return `${format(start, "d MMM HH:mm", options)}–${format(end, "d MMM HH:mm", options)}`;
}
