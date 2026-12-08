// What the planning calendar remembers and how its data is cached. Shared by
// the server page (which reads the cookie and the address and fills the cache
// before the first render) and the client (which keeps them up to date), so
// both build the same query keys.

import { addDays, addMonths, addWeeks, addYears } from "date-fns";
import { getVisibleRange } from "@/components/primitives/scheduler/scheduler-utils";
import { dateOnlyToLocalDate, dateToDateOnly, isDateOnly } from "@/lib/planning/calendar-dates";
import { isValidTimeZone } from "@/lib/date-time/time-zone";
import type { PlanningCalendarData } from "@/lib/types/planning-calendar";
import type { GetPlanningCalendarDataInput } from "@/lib/validations/planning-calendar";

export const CALENDAR_UI_COOKIE = "planning_calendar_ui";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Address parameters: `?widok=week&data=2026-12-07`. */
export const CALENDAR_VIEW_PARAM = "widok";
export const CALENDAR_DATE_PARAM = "data";

export const CALENDAR_VIEWS = ["year", "month", "week", "day", "list", "team"] as const;
export type PlanningCalendarView = (typeof CALENDAR_VIEWS)[number];

export const DEFAULT_UNSCHEDULED_LIMIT = 50;
/** The pool of items without a date does not depend on the visible days. */
const POOL_RANGE_DAY = "2000-01-01";

export function parseCalendarView(value: unknown): PlanningCalendarView | null {
  return typeof value === "string" && (CALENDAR_VIEWS as readonly string[]).includes(value)
    ? (value as PlanningCalendarView)
    : null;
}

export interface CalendarUiPrefs {
  view: PlanningCalendarView;
  /** The browser's IANA zone, so the server can ask for the same days as the browser. */
  timeZone: string | null;
  showWeekends: boolean;
  showWeekNumbers: boolean;
  showTaskPool: boolean;
  /** Filters kept between visits. */
  mineOnly: boolean;
  hideCompleted: boolean;
  /** The cookie names a view (someone chose one); not written back. */
  viewRemembered?: boolean;
}

export const DEFAULT_CALENDAR_UI_PREFS: CalendarUiPrefs = {
  view: "month",
  timeZone: null,
  showWeekends: true,
  showWeekNumbers: true,
  showTaskPool: true,
  mineOnly: false,
  hideCompleted: false,
};

export function parseCalendarUiPrefs(raw: string | undefined | null): CalendarUiPrefs {
  if (!raw) return DEFAULT_CALENDAR_UI_PREFS;
  try {
    const value = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    return {
      view: parseCalendarView(value.v) ?? DEFAULT_CALENDAR_UI_PREFS.view,
      viewRemembered: parseCalendarView(value.v) !== null,
      timeZone: typeof value.z === "string" && isValidTimeZone(value.z) ? value.z : null,
      showWeekends: value.w !== 0,
      showWeekNumbers: value.n !== 0,
      showTaskPool: value.p !== 0,
      mineOnly: value.m === 1,
      hideCompleted: value.h === 1,
    };
  } catch {
    return DEFAULT_CALENDAR_UI_PREFS;
  }
}

export function serializeCalendarUiPrefs(prefs: CalendarUiPrefs): string {
  return encodeURIComponent(
    JSON.stringify({
      v: prefs.view,
      z: prefs.timeZone ?? undefined,
      w: prefs.showWeekends ? 1 : 0,
      n: prefs.showWeekNumbers ? 1 : 0,
      p: prefs.showTaskPool ? 1 : 0,
      m: prefs.mineOnly ? 1 : undefined,
      h: prefs.hideCompleted ? 1 : undefined,
    })
  );
}

/** Browser only: writes the preferences back to the cookie. */
export function writeCalendarUiPrefs(prefs: CalendarUiPrefs) {
  document.cookie = `${CALENDAR_UI_COOKIE}=${serializeCalendarUiPrefs(prefs)}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
}

/** Today's date (yyyy-MM-dd) in a zone. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as yyyy-MM-dd.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The view and date the calendar opens on: the address first, then the cookie, then today. */
export function resolveInitialCalendarState(input: {
  view?: string | null;
  date?: string | null;
  prefs: CalendarUiPrefs;
  today: string;
}): { view: PlanningCalendarView; date: string } {
  return {
    view: parseCalendarView(input.view) ?? input.prefs.view,
    date: input.date && isDateOnly(input.date) ? input.date : input.today,
  };
}

export interface CalendarRange {
  rangeStart: string;
  rangeEnd: string;
}

/** The days a view shows around a date, as the data request asks for them. */
export function rangeForView(view: PlanningCalendarView, date: string): CalendarRange {
  const range = getVisibleRange(view, dateOnlyToLocalDate(date));
  return { rangeStart: dateToDateOnly(range.start), rangeEnd: dateToDateOnly(range.end) };
}

/** The date one step back or forward in a view (what the arrows go to). */
export function stepCalendarDate(view: PlanningCalendarView, date: string, step: 1 | -1): string {
  const day = dateOnlyToLocalDate(date);
  switch (view) {
    case "year":
      return dateToDateOnly(addYears(day, step));
    case "week":
    case "team":
      return dateToDateOnly(addWeeks(day, step));
    case "day":
      return dateToDateOnly(addDays(day, step));
    default:
      return dateToDateOnly(addMonths(day, step));
  }
}

export const planningCalendarKeys = {
  all: ["planning-calendar"] as const,
  events: () => [...planningCalendarKeys.all, "events"] as const,
  range: (range: CalendarRange, timeZone: string) =>
    [...planningCalendarKeys.events(), range.rangeStart, range.rangeEnd, timeZone] as const,
  pool: () => [...planningCalendarKeys.all, "pool"] as const,
  resources: () => [...planningCalendarKeys.all, "resources"] as const,
  absences: (range: CalendarRange) =>
    [...planningCalendarKeys.all, "absences", range.rangeStart, range.rangeEnd] as const,
  poolPage: (limit: number, search: string) =>
    [...planningCalendarKeys.pool(), limit, search] as const,
};

/** The visible days of a cached events query, or null for the pool. */
export function rangeFromQueryKey(queryKey: readonly unknown[]): CalendarRange | null {
  if (
    queryKey[0] !== planningCalendarKeys.all[0] ||
    queryKey[1] !== "events" ||
    typeof queryKey[2] !== "string" ||
    typeof queryKey[3] !== "string"
  ) {
    return null;
  }
  return { rangeStart: queryKey[2], rangeEnd: queryKey[3] };
}

/**
 * The cached calendar data (events per range, and the "Bez terminu" pool),
 * without the other queries under the same prefix (resources, absences),
 * which hold other shapes. Every cache write that reads `events` uses this.
 */
export function isCalendarDataQueryKey(queryKey: readonly unknown[]): boolean {
  return (
    queryKey[0] === planningCalendarKeys.all[0] &&
    (queryKey[1] === "events" || queryKey[1] === "pool")
  );
}

export const calendarDataQueries = {
  queryKey: planningCalendarKeys.all,
  predicate: (query: { queryKey: readonly unknown[] }) => isCalendarDataQueryKey(query.queryKey),
};

export function isPoolQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === planningCalendarKeys.all[0] && queryKey[1] === "pool";
}

export function eventsQueryInput(
  range: CalendarRange,
  timeZone: string
): GetPlanningCalendarDataInput {
  return {
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    includeUnscheduled: false,
    includeScheduled: true,
    unscheduledLimit: 0,
    timeZone,
  };
}

export function poolQueryInput(limit: number, search: string): GetPlanningCalendarDataInput {
  return {
    rangeStart: POOL_RANGE_DAY,
    rangeEnd: POOL_RANGE_DAY,
    includeUnscheduled: true,
    includeScheduled: false,
    unscheduledLimit: limit,
    unscheduledSearch: search || undefined,
  };
}

/**
 * Splits one combined read (events and pool) into the two cache entries the
 * client keeps, so the server can fill both with a single request.
 */
export function splitCalendarData(data: PlanningCalendarData): {
  events: PlanningCalendarData;
  pool: PlanningCalendarData;
} {
  return {
    events: { ...data, unscheduled: [], hasMoreUnscheduled: false },
    pool: { ...data, events: [] },
  };
}

export interface CalendarFilters {
  /** Only tasks assigned to the viewer. */
  mineOnly: boolean;
  /** Only tasks assigned to this person (ignored with mineOnly). */
  assignee: string | null;
  /** Only these priorities; empty = all. */
  priorities: string[];
  hideCompleted: boolean;
}

export const NO_CALENDAR_FILTERS: CalendarFilters = {
  mineOnly: false,
  assignee: null,
  priorities: [],
  hideCompleted: false,
};

const DONE_STATUSES = new Set(["completed", "cancelled", "closed", "resolved"]);
const TASK_SOURCE_TYPES = new Set(["planning_task", "kanban_card"]);

export function activeCalendarFilterCount(filters: CalendarFilters): number {
  return (
    (filters.mineOnly || filters.assignee ? 1 : 0) +
    (filters.priorities.length ? 1 : 0) +
    (filters.hideCompleted ? 1 : 0)
  );
}

/**
 * Whether an item shows under the filters. A person filter applies to tasks
 * and board cards (the items with an assignee); a priority filter to items
 * that have a priority; calendar events always show.
 */
export function matchesCalendarFilters(
  item: { sourceType?: string; metadata?: Record<string, unknown> | null },
  filters: CalendarFilters,
  viewerId: string
): boolean {
  const metadata = item.metadata ?? {};
  if (item.sourceType === "native_event") return true;
  if (filters.hideCompleted && DONE_STATUSES.has(String(metadata.status ?? ""))) return false;
  const person = filters.mineOnly ? viewerId : filters.assignee;
  if (person && TASK_SOURCE_TYPES.has(item.sourceType ?? "") && metadata.assignedTo !== person) {
    return false;
  }
  if (
    filters.priorities.length &&
    typeof metadata.priority === "string" &&
    !filters.priorities.includes(metadata.priority)
  ) {
    return false;
  }
  return true;
}

/** Lower case without Polish (and other) diacritics, for forgiving search. */
function foldForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase();
}

const SEARCHABLE_METADATA_KEYS = [
  "taskNumber",
  "ticketNumber",
  "poNumber",
  "countNumber",
  "supplierName",
  "resourceName",
  "label",
] as const;

/**
 * Whether an item matches the calendar search: every word of the query must
 * appear in its title or its number (task, ticket, order, count) or supplier.
 */
export function matchesCalendarSearch(
  item: { title: string; metadata?: Record<string, unknown> | null },
  query: string
): boolean {
  const words = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const metadata = item.metadata ?? {};
  const haystack = foldForSearch(
    [
      item.title,
      ...SEARCHABLE_METADATA_KEYS.map((key) => metadata[key]).filter(
        (value) => typeof value === "string" || typeof value === "number"
      ),
    ].join(" ")
  );
  return words.every((word) => haystack.includes(word));
}
