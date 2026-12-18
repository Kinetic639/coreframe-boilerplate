import { cn } from "@/lib/utils";
import type { Availability, PersonStatus } from "@/lib/presence/status";
import { StatusMark } from "@/components/v2/presence/status-mark";
import {
  PlatformAdminBadge,
  adminBadgeSize,
} from "@/components/v2/platform-admin/platform-admin-badge";

/**
 * Square chat avatar (compact style of the Start view): initials on a muted
 * square, a group in the accent tint, a photo when there is one, and the
 * person's activity status in the corner (available, away, do not disturb,
 * offline), and the Ambra badge of an Ambra administrator in the opposite
 * corner.
 */
export function ChatAvatar({
  initials,
  src,
  userId,
  group = false,
  status,
  size = 28,
  ringClassName = "ring-sidebar",
  statusTooltip = true,
  className,
}: {
  initials: string;
  src?: string | null;
  /** The person shown (Ambra badge for an Ambra administrator); none for groups */
  userId?: string | null;
  group?: boolean;
  /** Activity status of a person (named in a tooltip on the mark); none for groups */
  status?: Availability | PersonStatus;
  size?: 20 | 22 | 26 | 28 | 32 | 48;
  /** Name the status in a tooltip on the mark (off inside an element with its own tooltip) */
  statusTooltip?: boolean;
  /** Colour of the gap around the status mark (match the background) */
  ringClassName?: string;
  className?: string;
}) {
  const text = size <= 22 ? "text-[9px]" : size >= 48 ? "text-sm" : "text-[10px]";
  return (
    <span
      className={cn("relative inline-flex shrink-0", className)}
      style={{ width: size, height: size }}
      aria-hidden
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed storage URL, not optimisable
        <img src={src} alt="" className="h-full w-full rounded-md object-cover" />
      ) : (
        <span
          className={cn(
            "flex h-full w-full items-center justify-center rounded-md font-semibold",
            text,
            group ? "bg-primary/15 text-primary" : "bg-muted-foreground/15 text-foreground/80"
          )}
        >
          {initials}
        </span>
      )}
      {status ? (
        <StatusMark
          availability={typeof status === "string" ? status : status.availability}
          until={typeof status === "string" ? null : status.until}
          tooltip={statusTooltip}
          size={size >= 48 ? 12 : size >= 32 ? 9 : 8}
          className={cn("absolute -bottom-0.5 -right-0.5 ring-2", ringClassName)}
        />
      ) : null}
      {!group ? (
        <PlatformAdminBadge
          userId={userId}
          tooltip={statusTooltip}
          size={adminBadgeSize(size)}
          className={cn("absolute -bottom-0.5 -left-0.5 ring-2", ringClassName)}
        />
      ) : null}
    </span>
  );
}

/** Small count badge (unread) in the compact style: square-ish, never a pill */
export function ChatCountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-3.5 min-w-3.5 items-center justify-center rounded px-[3px] text-[9px] font-bold leading-none tabular-nums",
        "bg-amber-700 text-white",
        className
      )}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}
