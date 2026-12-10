import { cn } from "@/lib/utils";
import type { Availability } from "@/lib/presence/status";

/**
 * The small square of an activity status (colour + shape, so it reads without
 * colour too): filled green = available, amber with a hole = away, red with a
 * bar = do not disturb, grey outline = offline.
 */
export function StatusMark({
  availability,
  size = 8,
  className,
}: {
  availability: Availability;
  size?: number;
  className?: string;
}) {
  return (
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
}
