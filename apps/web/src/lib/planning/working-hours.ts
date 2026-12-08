/** The organization's working time as stored in planning_settings.working_hours. */
export interface PlanningWorkingHours {
  /** Weekdays, 0 = Sunday … 6 = Saturday (as Date.getDay). */
  days: number[];
  /** "HH:mm" */
  start: string;
  /** "HH:mm" ("24:00" for the end of the day) */
  end: string;
}

export const DEFAULT_WORKING_HOURS: PlanningWorkingHours = {
  days: [1, 2, 3, 4, 5],
  start: "08:00",
  end: "16:00",
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Working hours read from stored JSON; the default when it is missing or broken. */
export function parseWorkingHours(value: unknown): PlanningWorkingHours {
  if (!value || typeof value !== "object") return DEFAULT_WORKING_HOURS;
  const raw = value as Record<string, unknown>;
  const days = Array.isArray(raw.days)
    ? [
        ...new Set(
          raw.days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6)
        ),
      ].sort()
    : null;
  const start = typeof raw.start === "string" && TIME_RE.test(raw.start) ? raw.start : null;
  const end = typeof raw.end === "string" && TIME_RE.test(raw.end) ? raw.end : null;
  if (!days || !start || !end || timeToMinutes(start) >= timeToMinutes(end)) {
    return DEFAULT_WORKING_HOURS;
  }
  return { days, start, end };
}

/** The working time in minutes, as the scheduler draws it. */
export function workingHoursToMinutes(hours: PlanningWorkingHours) {
  return {
    days: hours.days,
    startMinutes: timeToMinutes(hours.start),
    endMinutes: timeToMinutes(hours.end),
  };
}

/** Hours of one working day (the team view's capacity). */
export function dailyWorkingHours(hours: PlanningWorkingHours): number {
  return (timeToMinutes(hours.end) - timeToMinutes(hours.start)) / 60;
}
