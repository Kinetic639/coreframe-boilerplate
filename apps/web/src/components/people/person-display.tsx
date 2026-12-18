"use client";

import { useTranslations } from "next-intl";
import { MemberAvatar, useMemberProfiles } from "@/components/planning/member-avatar";
import { UserAvatarGroup } from "@/components/primitives/avatar/user-avatar-group";
import { cn } from "@/utils";
import type { PersonOption } from "./people";
import { NobodyAvatar } from "./person-picker";

/**
 * One person as shown in lists and cards: avatar (with the profile on hover)
 * and name, or an empty circle and "Unassigned".
 */
export function PersonBadge({
  userId,
  name,
  email,
  avatarUrl,
  unassignedLabel,
  showName = true,
  className,
  avatarClassName,
  popoverSide = "top",
}: {
  userId: string | null | undefined;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  unassignedLabel?: string;
  /** false shows the avatar alone (small cards). */
  showName?: boolean;
  className?: string;
  avatarClassName?: string;
  popoverSide?: "top" | "bottom" | "left" | "right";
}) {
  const t = useTranslations("components.people");
  if (!userId) {
    return (
      <span
        className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}
        title={showName ? undefined : (unassignedLabel ?? t("unassigned"))}
      >
        <NobodyAvatar className={cn("h-6 w-6", avatarClassName)} />
        {showName ? <span className="truncate">{unassignedLabel ?? t("unassigned")}</span> : null}
      </span>
    );
  }
  const label = name || email || t("formerMember");
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <MemberAvatar
        userId={userId}
        name={name}
        email={email}
        src={avatarUrl}
        className={avatarClassName}
        popoverSide={popoverSide}
      />
      {showName ? (
        <span className="truncate" title={label}>
          {label}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Several people: up to `max` overlapping avatars and "+N". With `interactive`
 * each avatar shows its profile on hover and "+N" lists the rest.
 */
export function PeopleStack({
  people,
  max = 3,
  size = "sm",
  interactive = true,
  empty,
  className,
  popoverSide = "top",
}: {
  people: PersonOption[];
  max?: number;
  size?: "sm" | "default";
  interactive?: boolean;
  /** Shown when there is nobody (nothing by default). */
  empty?: React.ReactNode;
  className?: string;
  popoverSide?: "top" | "bottom" | "left" | "right";
}) {
  const t = useTranslations("components.people");
  const profiles = useMemberProfiles();
  if (!people.length) return empty ? <>{empty}</> : null;

  if (interactive) {
    return (
      <UserAvatarGroup
        className={className}
        size={size}
        max={max}
        popoverSide={popoverSide}
        overflowLabel={t("showAll", { count: people.length })}
        users={people.map((person) => {
          const profile = profiles.get(person.user_id);
          const fullName = profile?.display_name ?? person.name ?? null;
          return {
            id: person.user_id,
            userId: person.user_id,
            src: profile?.avatar_url ?? person.avatar_url ?? undefined,
            fullName,
            email: profile?.email ?? person.email,
            fallback: fullName ?? person.email ?? undefined,
            profileHref: profile?.profile_href,
          };
        })}
      />
    );
  }

  const visible = people.slice(0, max);
  const rest = people.length - visible.length;
  const box = size === "sm" ? "h-6 w-6" : "h-8 w-8";
  return (
    <span className={cn("flex shrink-0 items-center", className)} aria-hidden="true">
      {visible.map((person, index) => (
        <MemberAvatar
          key={person.user_id}
          userId={person.user_id}
          name={person.name}
          email={person.email}
          src={person.avatar_url}
          className={cn(box, "ring-2 ring-background", index > 0 && "-ml-2")}
          fallbackClassName="text-[9px]"
          disabledPopover
        />
      ))}
      {rest > 0 ? (
        <span
          className={cn(
            box,
            "-ml-2 flex items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background"
          )}
        >
          +{rest}
        </span>
      ) : null}
    </span>
  );
}
