"use client";

import { useEffect, useState } from "react";
import { addDays, isSameDay, startOfDay } from "date-fns";

/**
 * Today's date (local start of day) that moves on at midnight and when the
 * tab comes back from the background, so a calendar left open overnight does
 * not keep showing yesterday as today.
 */
export function useToday(): Date {
  const [today, setToday] = useState(() => startOfDay(new Date()));

  useEffect(() => {
    const refresh = () =>
      setToday((current) => {
        const now = startOfDay(new Date());
        return isSameDay(current, now) ? current : now;
      });

    const msToMidnight = addDays(startOfDay(new Date()), 1).getTime() - Date.now() + 1000;
    const timer = window.setTimeout(refresh, msToMidnight);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [today]);

  return today;
}
