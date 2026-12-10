"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { PersonStatus } from "@/lib/presence/status";

/** "14:00" today, "pt. 18.12, 14:00" on another day */
export function formatStatusTime(iso: string, locale: string, now = Date.now()): string {
  const date = new Date(iso);
  const today = new Date(now);
  const sameDay = date.toDateString() === today.toDateString();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "numeric",
  }).format(date);
  return `${day}, ${time}`;
}

/**
 * Texts of a status: `availability` ("Nie przeszkadzać do 14:00"), `own`
 * ("📅 Na spotkaniu") and `line` (both, for a header under a name).
 */
export function useStatusText() {
  const t = useTranslations("presence");
  const locale = useLocale();

  const until = useCallback(
    (iso: string) => t("until", { time: formatStatusTime(iso, locale) }),
    [locale, t]
  );

  const at = useCallback(
    (iso: string) => t("at", { time: formatStatusTime(iso, locale) }),
    [locale, t]
  );

  const availability = useCallback(
    (status: PersonStatus) => {
      const label = t(`availability.${status.availability}`);
      return status.until && status.availability !== "offline"
        ? `${label} ${until(status.until)}`
        : label;
    },
    [t, until]
  );

  const own = useCallback(
    (status: PersonStatus) => [status.emoji, status.text].filter(Boolean).join(" ") || null,
    []
  );

  const line = useCallback(
    (status: PersonStatus) => {
      const ownText = own(status);
      const label = availability(status);
      return ownText ? t("statusLine", { availability: label, status: ownText }) : label;
    },
    [availability, own, t]
  );

  return { availability, own, line, until, at };
}
