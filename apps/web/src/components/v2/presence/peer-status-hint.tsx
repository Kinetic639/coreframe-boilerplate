"use client";

import { BellOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { usePersonStatus } from "./presence-provider";
import { useStatusText } from "./use-status-text";

/**
 * One line above the message box of a direct conversation: the other person
 * has notifications paused ("Nie przeszkadzać"), or has an own status (e.g. on
 * vacation). Nothing otherwise.
 */
export function PeerStatusHint({
  userId,
  name,
  className,
}: {
  userId: string | null | undefined;
  name: string;
  className?: string;
}) {
  const t = useTranslations("presence.hint");
  const status = usePersonStatus(userId);
  const text = useStatusText();
  const own = text.own(status);
  const firstName = name.split(" ")[0] || name;

  if (status.availability === "dnd" && status.until) {
    return (
      <p
        className={cn(
          "flex items-start gap-1.5 rounded px-2 py-1 text-[11px] leading-[15px]",
          "bg-red-500/10 text-red-800 dark:text-red-300",
          className
        )}
        data-testid="peer-status-hint"
      >
        <BellOff className="mt-px size-3 shrink-0" aria-hidden />
        <span>
          {t("dnd", { name: firstName, until: text.until(status.until) })}
          {own ? ` · ${own}` : ""}
        </span>
      </p>
    );
  }
  if (own) {
    return (
      <p
        className={cn(
          "truncate rounded bg-muted px-2 py-1 text-[11px] text-muted-foreground",
          className
        )}
        data-testid="peer-status-hint"
      >
        {t("status", { name: firstName, status: own })}
      </p>
    );
  }
  return null;
}
