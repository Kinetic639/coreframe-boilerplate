// Future occurrences of a repeating task, for the calendar.
//
// A repeating task is one row with a rule (planning_tasks.recurrence). The
// database makes the next copy only when the current one is completed
// (_planning_task_recurrence), so the copies after it do not exist yet. The
// calendar shows them anyway, computed here with the same rule the database
// uses (_planning_next_occurrence), so planning ahead sees the whole series.

import type { KanbanRecurrence } from "@/lib/types/kanban";
import { dateOnlyToZonedIso } from "@/lib/planning/calendar-dates";

/** No series draws more than this many occurrences into one range. */
const MAX_OCCURRENCES = 120;
/** Steps walked from an old anchor before giving up (a daily rule from years ago). */
const MAX_STEPS = 5000;

function parseDay(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDaysToDateOnly(ymd: string, days: number): string {
  const date = parseDay(ymd);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDay(date);
}

/** Whole days from one yyyy-MM-dd to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
}

function isoWeekday(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

/** The day after `from` that the rule lands on (mirrors _planning_next_occurrence). */
export function nextOccurrence(rule: KanbanRecurrence, from: string): string | null {
  const interval = Math.max(rule.interval ?? 1, 1);
  const start = parseDay(from);
  switch (rule.freq) {
    case "daily":
      return addDaysToDateOnly(from, interval);
    case "weekly": {
      const days = [...new Set(rule.weekdays ?? [])].sort((a, b) => a - b);
      if (!days.length) return addDaysToDateOnly(from, 7 * interval);
      // Later days of the same week first, then the first day of the week N weeks on.
      const weekStart = addDaysToDateOnly(from, -(isoWeekday(start) - 1));
      for (let offset = 1; offset <= 7 - isoWeekday(start); offset += 1) {
        const day = addDaysToDateOnly(from, offset);
        if (days.includes(isoWeekday(parseDay(day)))) return day;
      }
      return addDaysToDateOnly(weekStart, 7 * interval + (days[0] - 1));
    }
    case "monthly": {
      const monthday = rule.monthday ?? start.getUTCDate();
      const month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + interval, 1));
      const last = new Date(
        Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)
      ).getUTCDate();
      month.setUTCDate(Math.min(monthday, last));
      return formatDay(month);
    }
    case "yearly": {
      const year = start.getUTCFullYear() + interval;
      // Postgres moves 29 February to 28 February in a common year.
      const last = new Date(Date.UTC(year, start.getUTCMonth() + 1, 0)).getUTCDate();
      return formatDay(
        new Date(Date.UTC(year, start.getUTCMonth(), Math.min(start.getUTCDate(), last)))
      );
    }
    default:
      return null;
  }
}

/**
 * The days of the occurrences after the current one that fall in a range.
 * `after` is the later of the current occurrence's day and today: a task
 * completed late gets its next copy after today, never an overdue one.
 */
export function occurrenceDays(
  rule: KanbanRecurrence,
  anchor: string,
  after: string,
  rangeStart: string,
  rangeEnd: string
): string[] {
  const days: string[] = [];
  let current = anchor;
  for (let step = 0; step < MAX_STEPS && days.length < MAX_OCCURRENCES; step += 1) {
    const next = nextOccurrence(rule, current);
    if (!next || next <= current) break;
    if (next > rangeEnd || (rule.until && next > rule.until)) break;
    if (next > after && next >= rangeStart && !rule.skip?.includes(next)) days.push(next);
    current = next;
  }
  return days;
}

function zonedParts(iso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return {
    day: `${value("year")}-${value("month")}-${value("day")}`,
    hour: Number(value("hour")),
    minute: Number(value("minute")),
    second: Number(value("second")),
  };
}

/** The same wall-clock time `days` days later in a zone (keeps 9:00 across a DST change). */
export function shiftIsoByDays(iso: string, days: number, timeZone: string): string {
  const parts = zonedParts(iso, timeZone);
  return dateOnlyToZonedIso(addDaysToDateOnly(parts.day, days), timeZone, {
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  });
}

/** The day an ISO moment falls on in a zone. */
export function isoDayInTimeZone(iso: string, timeZone: string): string {
  return zonedParts(iso, timeZone).day;
}
