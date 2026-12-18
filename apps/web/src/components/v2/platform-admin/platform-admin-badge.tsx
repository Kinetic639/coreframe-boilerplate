"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsPlatformAdmin } from "./platform-admins-context";

/**
 * The small Ambra badge of an Ambra administrator: the Ambra crystal filling
 * the whole badge, in the bottom-left corner of the avatar (the activity status
 * sits in the bottom-right one), as big as the status mark. Position it with
 * `className` (absolute, ring in the colour of the background: the badge takes
 * the same colour behind the crystal, so it reads as cut out of the avatar).
 * Give `size` in pixels, or size it with classes.
 */
export function AmbraAdminMark({
  size,
  className,
  tooltip = false,
}: {
  size?: number;
  className?: string;
  /** Name the badge in a tooltip ("Administrator Ambry") */
  tooltip?: boolean;
}) {
  const t = useTranslations("presence");
  const label = t("platformAdmin");
  const mark = (
    <span
      data-platform-admin=""
      role="img"
      aria-label={label}
      className={cn(
        "z-10 inline-flex shrink-0 items-center justify-center rounded-[2px]",
        backgroundFromRing(className),
        className
      )}
      style={size ? { width: size, height: size } : undefined}
    >
      {/* The whole Ambra logo (public/branding/ambra-crystal-floating.svg), cropped tight */}
      <svg viewBox="4 4 48 50" className="h-full w-full" aria-hidden focusable="false">
        <path d="M28 5 L5 53 L16 53 L28 29 Z" fill="#B45309" />
        <path d="M28 5 L51 53 L40 53 L28 29 Z" fill="#F59E0B" />
        <path d="M28 7.5 L22 20 L28 29 L34 20 Z" fill="#FBBF24" opacity="0.95" />
        <polyline
          points="14,34 28,51 42,34"
          stroke="#FCD34D"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          fill="none"
          opacity="0.9"
        />
      </svg>
    </span>
  );
  if (!tooltip) return mark;
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{mark}</TooltipTrigger>
        <TooltipContent className="px-2 py-1 text-xs">{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

const RING_BACKGROUNDS: Record<string, string> = {
  "ring-background": "bg-background",
  "ring-sidebar": "bg-sidebar",
  "ring-popover": "bg-popover",
  "ring-muted": "bg-muted",
  "ring-card": "bg-card",
};

/** Behind the crystal: the colour of the ring around the badge (the page) */
function backgroundFromRing(className?: string): string {
  const ring = className?.split(/\s+/).find((token) => token in RING_BACKGROUNDS);
  return ring ? RING_BACKGROUNDS[ring] : "bg-background";
}

/** The Ambra badge, shown only when this user is an Ambra administrator */
export function PlatformAdminBadge({
  userId,
  ...props
}: { userId: string | null | undefined } & React.ComponentProps<typeof AmbraAdminMark>) {
  const isAdmin = useIsPlatformAdmin(userId);
  if (!isAdmin) return null;
  return <AmbraAdminMark {...props} />;
}

/** Badge size for an avatar of `avatarSize` pixels: the size of its status mark */
export function adminBadgeSize(avatarSize: number): number {
  if (avatarSize >= 48) return 12;
  if (avatarSize >= 32) return 9;
  return 8;
}

/**
 * Classes of the badge on a round avatar of any size: bottom-left corner, about
 * a fifth of the avatar (between 8 and 20 px), like a status mark.
 */
export const ADMIN_BADGE_ON_AVATAR_CLASS =
  "absolute bottom-0 left-0 size-[22%] min-h-2 min-w-2 max-h-5 max-w-5 ring-2 ring-background";

/**
 * Puts the Ambra badge on an avatar that is drawn by hand (clipped, so the
 * badge cannot go inside it). Nothing changes for anyone else.
 */
export function WithPlatformAdminBadge({
  userId,
  children,
  className,
  badgeClassName,
}: {
  userId: string | null | undefined;
  children: React.ReactNode;
  className?: string;
  badgeClassName?: string;
}) {
  const isAdmin = useIsPlatformAdmin(userId);
  if (!isAdmin) return <>{children}</>;
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {children}
      <AmbraAdminMark tooltip className={cn(ADMIN_BADGE_ON_AVATAR_CLASS, badgeClassName)} />
    </span>
  );
}
