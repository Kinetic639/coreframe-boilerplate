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
 * Texts of a status: `availability` ("Nie przeszkadzać do 14:00", only in the
 * tooltip of the status mark and in one's own menu) and `own` ("📅 Na
 * spotkaniu", the only status text shown next to a name).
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

  return { availability, own, until, at };
}
