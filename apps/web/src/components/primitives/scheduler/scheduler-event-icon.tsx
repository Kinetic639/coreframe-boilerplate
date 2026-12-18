"use client";

import { NOTE_ICONS } from "@/components/planning/notes/note-icons";
import { cn } from "@/utils";

/**
 * The icon a task chose (its look), drawn before an event's title. On a
 * coloured chip it takes the text colour; `colored` uses the task's own colour.
 */
export function SchedulerEventIcon({
  metadata,
  colored = false,
  className,
}: {
  metadata?: Record<string, unknown>;
  colored?: boolean;
  className?: string;
}) {
  const name = typeof metadata?.lookIcon === "string" ? metadata.lookIcon : null;
  const color = typeof metadata?.lookColor === "string" ? metadata.lookColor : null;
  if (!name && !color) return null;
  const Icon = NOTE_ICONS[name ?? "CheckSquare"] ?? NOTE_ICONS.CheckSquare;
  if (!Icon) return null;
  return (
    <Icon
      aria-hidden
      className={cn("mr-1 inline-block size-3 shrink-0 align-[-2px]", className)}
      style={colored && color ? { color } : undefined}
    />
  );
}
