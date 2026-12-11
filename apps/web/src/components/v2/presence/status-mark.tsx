"use client";

import { cn } from "@/lib/utils";
import { OFFLINE_STATUS, type Availability } from "@/lib/presence/status";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useStatusText } from "./use-status-text";

/**
 * The small square of an activity status (colour + shape, so it reads without
 * colour too): filled green = available, amber with a hole = away, red with a
 * bar = do not disturb, grey outline = offline. With `tooltip`, hovering the
 * square names the status ("Nie przeszkadzać do 14:00"): the name is never
 * written next to it.
 */
export function StatusMark({
  availability,
  size = 8,
  className,
  tooltip = false,
  until = null,
}: {
  availability: Availability;
  size?: number;
  className?: string;
  tooltip?: boolean;
  /** End of the hand-set status, shown in the tooltip */
  until?: string | null;
}) {
  const mark = (
    <span
      data-status={availability}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[2px]",
        availability === "available" && "bg-emerald-600",
        availability === "away" && "bg-amber-600",
        availability === "dnd" && "bg-red-600",
        availability === "offline" && "border-[1.5px] border-muted-foreground/60 bg-background",
        className
      )}
      style={{ width: size, height: size }}
      aria-hidden
    >
      {availability === "away" ? (
        <span
          className="rounded-[1px] bg-background"
          style={{ width: size * 0.4, height: size * 0.4 }}
        />
      ) : availability === "dnd" ? (
        <span
          className="rounded-full bg-white"
          style={{ width: size * 0.6, height: Math.max(1.5, size * 0.17) }}
        />
      ) : null}
    </span>
  );
  if (!tooltip) return mark;
  return <StatusTooltip availability={availability} until={until} mark={mark} />;
}

function StatusTooltip({
  availability,
  until,
  mark,
}: {
  availability: Availability;
  until: string | null;
  mark: React.ReactElement;
}) {
  const statusText = useStatusText();
  const label = statusText.availability({ ...OFFLINE_STATUS, availability, until });
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{mark}</TooltipTrigger>
        <TooltipContent className="px-2 py-1 text-xs">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
